import {
  AmbientLight,
  BufferGeometry,
  Color,
  DirectionalLight,
  Float32BufferAttribute,
  LinearFilter,
  LinearMipmapLinearFilter,
  Mesh,
  NoColorSpace,
  OrthographicCamera,
  PerspectiveCamera,
  Points,
  PointsMaterial,
  RepeatWrapping,
  SRGBColorSpace,
  Scene,
  ShaderMaterial,
  Vector3,
  WebGLRenderTarget,
  WebGLRenderer,
  type Texture,
} from 'three'
import { Kit, sequence } from '../../flight/highway/kit'
import type { PlanetStyle } from '../../ui/planetStyle'
import { NOISE } from './noise'
import type { Framing, OrbitContext, OrbitModel, OrbitWorld, PaintedMap } from './world'

export const LENS = 30
/** The radius a world's body is made to, or near it. */
const BODY = 10
/** Rows of a map painted at a time. */
const STRIP = 64

interface Unpainted {
  target: WebGLRenderTarget
  brush: ShaderMaterial
}

/** As far over the poles as the player can look. */
const TILT = 1.3

/** Stands the camera off as far as it takes to fit the world in, whatever the picture's shape. */
export function aimCamera(camera: PerspectiveCamera, { fit: [wide, high] }: Framing, { yaw, pitch }: { yaw: number; pitch: number }): void {
  const half = Math.tan((camera.fov * Math.PI) / 360)
  const back = Math.max(wide / (half * camera.aspect), high / half)
  camera.position.set(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch)).multiplyScalar(back)
  camera.lookAt(0, 0, 0)
}

/**
 * One world, its sun and its stars. It is told where to look and what time it
 * is; it draws only when asked, and never changes the game.
 */
export class OrbitScene {
  private readonly renderer: WebGLRenderer
  private readonly scene = new Scene()
  private readonly camera = new PerspectiveCamera(LENS, 1, 1, 1000)
  private readonly kit = new Kit()
  private readonly sun = new DirectionalLight('#fff7ea', 3.5)
  private readonly world: OrbitWorld
  private readonly model: OrbitModel
  private readonly look: { yaw: number; pitch: number }
  private readonly goal: { yaw: number; pitch: number }
  private readonly low: boolean
  private readonly unpainted: Unpainted[] = []
  private sharpness = 1
  private closed = false

  constructor(canvas: HTMLCanvasElement, world: OrbitWorld, style: PlanetStyle, detail: OrbitContext['detail']) {
    // First, so a device without WebGL throws before anything needs freeing.
    this.renderer = new WebGLRenderer({ canvas, antialias: true, powerPreference: 'low-power' })
    const { renderer, scene, kit, sun } = this
    // A world that cannot be drawn is not shown as a black ball.
    renderer.debug.onShaderError = (gl, program) => {
      throw new Error(`Orbit shader: ${gl.getProgramInfoLog(program)}`)
    }
    this.world = world
    this.low = detail === 'low'
    this.look = { yaw: world.framing.yaw, pitch: world.framing.pitch }
    this.goal = { ...this.look }
    try {
      scene.background = new Color('#050814')
      // The sun is the first light in the scene: `nightLit` depends on it.
      sun.position.set(...world.sun).normalize().multiplyScalar(100)
      scene.add(sun, new AmbientLight('#9db4e0', 0.14), stars(kit))
      if (!this.low) {
        const reach = Math.hypot(...world.framing.fit)
        renderer.shadowMap.enabled = true
        sun.castShadow = true
        sun.shadow.mapSize.set(2048, 2048)
        sun.shadow.bias = -0.0005
        sun.shadow.normalBias = 0.05
        Object.assign(sun.shadow.camera, { left: -reach, right: reach, top: reach, bottom: -reach, near: 100 - reach * 1.5, far: 100 + reach * 1.5 })
      }
      this.model = world.build({ kit, style, detail, random: sequence(29), paint: (map) => this.paint(map) })
      scene.add(this.model.group)
      this.model.pose(world.stillAt)
    } catch (err) {
      this.dispose()
      throw err
    }
  }

  /** Makes the map, blank for now: `prepare` paints it. */
  private paint({ width, glsl, uniforms, color }: PaintedMap): Texture {
    const { renderer, kit } = this
    const across = Math.min(this.low ? width / 2 : width, renderer.capabilities.maxTextureSize)
    const target = kit.own(
      new WebGLRenderTarget(across, across / 2, {
        depthBuffer: false,
        generateMipmaps: true,
        magFilter: LinearFilter,
        minFilter: LinearMipmapLinearFilter,
        wrapS: RepeatWrapping,
        anisotropy: Math.min(4, renderer.capabilities.getMaxAnisotropy()),
        colorSpace: color ? SRGBColorSpace : NoColorSpace,
      }),
    )
    const brush = kit.own(
      new ShaderMaterial({
        uniforms: uniforms ?? {},
        depthTest: false,
        vertexShader: 'varying vec2 spot; void main() { spot = uv; gl_Position = vec4(position.xy * 2.0, 0.0, 1.0); }',
        // The point on the ball that three.js's SphereGeometry gives this uv.
        fragmentShader: `precision highp float; precision highp int; varying vec2 spot;
          ${NOISE}
          ${glsl}
          void main() {
            float round = spot.x * 6.283185307, down = (1.0 - spot.y) * 3.141592654;
            gl_FragColor = paint(vec3(-cos(round) * sin(down), cos(down), sin(round) * sin(down)));
          }`,
      }),
    )
    this.unpainted.push({ target, brush })
    return target.texture
  }

  /**
   * Paints one map a strip at a time, waiting for the graphics chip after each,
   * so the rest of the page is never held up behind a big one.
   */
  private async fill({ target, brush }: Unpainted): Promise<void> {
    const { renderer } = this
    const sheet = new Mesh(this.kit.sheet, brush)
    sheet.frustumCulled = false
    const eye = new OrthographicCamera()
    /** Does some work on the map, leaving the renderer as it was. */
    const on = <T>(work: () => T): T => {
      renderer.setRenderTarget(target)
      renderer.autoClear = false
      try {
        return work()
      } finally {
        renderer.setRenderTarget(null)
        renderer.autoClear = true
      }
    }
    await on(() => renderer.compileAsync(sheet, eye))
    target.scissorTest = true
    for (let from = 0; from < target.height && !this.over(); from += STRIP) {
      target.scissor.set(0, from, target.width, STRIP)
      // The smaller copies are made once, from the finished map.
      target.texture.generateMipmaps = from + STRIP >= target.height
      on(() => renderer.render(sheet, eye))
      await this.settled()
    }
  }

  /** Closed, or the graphics context gone: there is nothing left to draw with. */
  private over(): boolean {
    return this.closed || this.renderer.getContext().isContextLost()
  }

  /** When the graphics chip has done all it has been given. */
  private async settled(): Promise<void> {
    const gl = this.renderer.getContext() as WebGL2RenderingContext
    const mark = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0)
    gl.flush()
    do await new Promise((done) => setTimeout(done))
    while (mark && !this.over() && gl.clientWaitSync(mark, 0, 0) === gl.TIMEOUT_EXPIRED)
    gl.deleteSync(mark)
  }

  /** Radians round and up. The view glides there: see `glide`. */
  turn(yaw: number, pitch: number): void {
    this.goal.yaw += yaw
    this.goal.pitch = Math.min(TILT, Math.max(-TILT, this.goal.pitch + pitch))
  }

  /** Back to where the view started, the short way round. */
  reset(): void {
    const { yaw, pitch } = this.world.framing
    const lap = Math.PI * 2
    this.goal.yaw = yaw + Math.round((this.look.yaw - yaw) / lap) * lap
    this.goal.pitch = pitch
  }

  /** Moves the view on by some seconds, and is true while it has further to go. */
  glide(seconds: number): boolean {
    const { look, goal } = this
    const left = Math.hypot(goal.yaw - look.yaw, goal.pitch - look.pitch)
    const share = left < 0.001 ? 1 : 1 - Math.exp(-seconds * 12)
    look.yaw += (goal.yaw - look.yaw) * share
    look.pitch += (goal.pitch - look.pitch) * share
    return share < 1
  }

  pose(at: number): void {
    this.model.pose(at)
  }

  /** For a device that cannot keep up: a coarser picture without shadows. */
  soften(): void {
    this.sharpness = 2 / 3
    this.sun.castShadow = false
  }

  resize(width: number, height: number): void {
    if (width < 1 || height < 1) return
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, this.low ? 1.5 : 2) * this.sharpness)
    this.renderer.setSize(width, height, false)
    this.camera.aspect = width / height
    this.camera.updateProjectionMatrix()
  }

  private aim(): void {
    aimCamera(this.camera, this.world.framing, this.look)
  }

  /** Everything slow, done while something else is on show. */
  async prepare(): Promise<void> {
    for (const map of this.unpainted.splice(0)) {
      if (this.over()) return
      await this.fill(map)
    }
    if (this.over()) return
    this.aim()
    await this.renderer.compileAsync(this.scene, this.camera)
  }

  draw(): void {
    this.aim()
    this.renderer.render(this.scene, this.camera)
  }

  /**
   * Draws the world by itself, to hang in the sky of another picture: on black
   * in the left half of the canvas and on white in the right. What differs
   * between them is what shows through. It is seen from `away` times its radius,
   * and from `pitch` above its equator, with the head leant over by `roll`. Returns half the width of the picture,
   * over how far off the middle of the world is. Throws if there is none, the
   * graphics chip having been lost: a blank canvas would pass for a black world.
   */
  portrait(size: number, away: number, pitch: number, roll = 0): number {
    if (this.over()) throw new Error('No graphics to draw the world with')
    const { renderer, scene, camera, world } = this
    const [wide, high] = world.framing.fit
    // What reaches out towards the eye looks larger than what is as far off as the middle.
    const reach = Math.max(wide, high) / BODY
    const half = Math.max(1.1 / Math.sqrt(away * away - 1.21), reach / Math.max(1, away - reach * 0.3))
    renderer.setPixelRatio(1)
    renderer.setSize(size * 2, size, false)
    camera.fov = (Math.atan(half) * 360) / Math.PI
    camera.aspect = 1
    camera.updateProjectionMatrix()
    const { yaw } = world.framing
    camera.position.set(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch)).multiplyScalar(away * BODY)
    camera.lookAt(0, 0, 0)
    camera.rotateZ(roll)
    scene.getObjectsByProperty('isPoints', true).forEach((points) => (points.visible = points.parent !== scene))
    const passing = scene.getObjectByName('passing')
    if (passing) passing.visible = false
    renderer.setScissorTest(true)
    ;['#000000', '#ffffff'].forEach((behind, i) => {
      scene.background = new Color(behind)
      renderer.setViewport(i * size, 0, size, size)
      renderer.setScissor(i * size, 0, size, size)
      renderer.render(scene, camera)
    })
    renderer.setScissorTest(false)
    if (this.over()) throw new Error('The graphics went while the world was being drawn')
    return half
  }

  dispose(): void {
    this.closed = true
    this.kit.dispose()
    this.sun.dispose()
    this.scene.clear()
    this.renderer.dispose()
    this.renderer.forceContextLoss()
  }
}

function stars(kit: Kit): Points {
  const random = sequence(83)
  const places: number[] = []
  const tones: number[] = []
  const at = new Vector3()
  for (let i = 0; i < 900; i++) {
    const up = random() * 2 - 1
    const round = random() * Math.PI * 2
    at.set(Math.cos(round) * Math.sqrt(1 - up * up), up, Math.sin(round) * Math.sqrt(1 - up * up)).multiplyScalar(500)
    places.push(...at.toArray())
    const bright = 0.15 + 0.6 * random() ** 3
    tones.push(bright, bright, bright * (0.9 + 0.3 * random()))
  }
  const sky = kit.own(new BufferGeometry())
  sky.setAttribute('position', new Float32BufferAttribute(places, 3))
  sky.setAttribute('color', new Float32BufferAttribute(tones, 3))
  return new Points(sky, kit.own(new PointsMaterial({ size: 1.6, sizeAttenuation: false, vertexColors: true, depthWrite: false })))
}
