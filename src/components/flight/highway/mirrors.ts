import {
  FramebufferTexture,
  LinearFilter,
  Mesh,
  OrthographicCamera,
  PerspectiveCamera,
  PlaneGeometry,
  Scene,
  ShaderMaterial,
  Vector2,
  type Camera,
  type WebGLRenderer,
} from 'three'
import type { MirrorSpot } from './mirrorSpots'

/** Room round the picture for its housing, in CSS pixels, and how round its corners are. */
const FRAME = 7
const ROUND = 13
/** The two struts that hold a door mirror to the cab: how far down it each is, and how thick. */
const STRUTS = [0.24, 0.72]
const STRUT = 7

/** One picture of the road behind, turned about left to right as a mirror does. */
interface Glass {
  spot: MirrorSpot
  camera: PerspectiveCamera
  picture: FramebufferTexture
  pane: Mesh<PlaneGeometry, ShaderMaterial>
  arms: Mesh[]
  /** Its size in the canvas's own pixels. */
  wide: number
  high: number
}

/** How much of the road each takes in, across, in degrees. */
const ACROSS = { left: 33, right: 33, middle: 38 }

/**
 * The mirrors. Each is drawn small in a corner of the canvas before the road
 * ahead is, copied off, and laid over the finished picture. That way it needs
 * no shaders of its own beyond the pane's, and can be kept for a frame or more.
 */
export class Mirrors {
  private readonly over = new Scene()
  private readonly flat = new OrthographicCamera(0, 1, 1, 0, -1, 1)
  private readonly sheet = new PlaneGeometry(1, 1)
  private readonly corner = new Vector2()
  private readonly steel = new ShaderMaterial({
    vertexShader: 'varying vec2 at; void main() { at = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: 'varying vec2 at; void main() { gl_FragColor = vec4(mix(vec3(0.05, 0.08, 0.12), vec3(0.3, 0.38, 0.49), at.y * at.y), 1.0); }',
    depthTest: false,
    depthWrite: false,
  })
  private glasses: Glass[] = []
  /** Kept here, for the panes are made again whenever the glass changes. */
  private lit = { left: false, right: false }
  private turn = 0
  private fresh = true

  get count(): number {
    return this.glasses.length
  }

  /** Hangs them where they are told, on glass this many CSS pixels across. */
  fit(spots: readonly MirrorSpot[], width: number, height: number, ratio: number): void {
    this.clear()
    this.flat.right = width
    this.flat.top = height
    this.flat.updateProjectionMatrix()
    for (const spot of spots) {
      const [wide, high] = [Math.max(1, Math.floor(spot.width * ratio)), Math.max(1, Math.floor(spot.height * ratio))]
      const camera = new PerspectiveCamera(1, spot.width / spot.height, 0.5, 45_000)
      camera.fov = (Math.atan(Math.tan((ACROSS[spot.side] * Math.PI) / 360) / camera.aspect) * 360) / Math.PI
      camera.updateProjectionMatrix()
      const picture = new FramebufferTexture(wide, high)
      picture.minFilter = picture.magFilter = LinearFilter
      const pane = new Mesh(
        this.sheet,
        new ShaderMaterial({
          uniforms: { picture: { value: picture }, size: { value: new Vector2(spot.width + FRAME * 2, spot.height + FRAME * 2) }, lamp: { value: 0 } },
          vertexShader: 'varying vec2 at; void main() { at = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
          // The picture is as the screen shows it already.
          fragmentShader: `
            uniform sampler2D picture; uniform vec2 size; uniform float lamp; varying vec2 at;
            void main() {
              vec2 from = abs(at - 0.5) * size - (size * 0.5 - ${ROUND.toFixed(1)});
              float edge = length(max(from, 0.0)) + min(max(from.x, from.y), 0.0) - ${ROUND.toFixed(1)};
              if (edge > 0.0) discard;
              vec2 spot = (at - 0.5) * size / (size - ${(FRAME * 2).toFixed(1)}) + 0.5;
              vec3 seen = texture2D(picture, vec2(1.0 - spot.x, spot.y)).rgb;
              // The cab's own steel, lit from above, with a dark lip round the glass. The lamp is the rim of the glass.
              vec3 shell = mix(vec3(0.075, 0.11, 0.17), vec3(0.24, 0.31, 0.41), at.y * at.y) + 0.16 * smoothstep(-1.6, -0.4, edge) * at.y;
              float lip = smoothstep(-${FRAME.toFixed(1)} - 1.5, -${FRAME.toFixed(1)} + 0.5, edge);
              vec3 color = mix(seen, mix(vec3(0.02, 0.03, 0.05), vec3(1.0, 0.72, 0.1), lamp), lip);
              gl_FragColor = vec4(mix(color, shell, smoothstep(-${FRAME.toFixed(1)} + 1.5 + lamp * 2.0, -${FRAME.toFixed(1)} + 2.5 + lamp * 2.0, edge)), 1.0);
            }`,
          depthTest: false,
          depthWrite: false,
        }),
      )
      pane.scale.set(spot.width + FRAME * 2, spot.height + FRAME * 2, 1)
      pane.position.set(spot.x + spot.width / 2, height - spot.y - spot.height / 2, 0)
      pane.renderOrder = 1
      const arms = spot.side === 'middle' ? [] : STRUTS.map((down) => this.strut(spot, down, width, height))
      this.over.add(pane, ...arms)
      this.glasses.push({ spot, camera, picture, pane, arms, wide, high })
    }
    this.light(this.lit.left, this.lit.right)
  }

  /** From the housing to the edge of the glass, where the pillar covers the end of it. */
  private strut(spot: MirrorSpot, down: number, width: number, height: number): Mesh {
    const from = spot.side === 'left' ? 0 : spot.x + spot.width
    const long = spot.side === 'left' ? spot.x : width - from
    const arm = new Mesh(this.sheet, this.steel)
    arm.scale.set(long, STRUT, 1)
    arm.position.set(from + long / 2, height - spot.y - spot.height * down, 0)
    return arm
  }

  /** Lights the rim of the one on that side: somebody is right beside the truck. */
  light(left: boolean, right: boolean): void {
    this.lit = { left, right }
    for (const { spot, pane } of this.glasses) pane.material.uniforms.lamp.value = (spot.side === 'left' && left) || (spot.side === 'right' && right) ? 1 : 0
  }

  /** Draws the ones whose turn it is, each every so many frames. `aim` puts a camera where its mirror looks from. */
  look(renderer: WebGLRenderer, scene: Scene, every: number, aim: (camera: PerspectiveCamera, side: MirrorSpot['side']) => void): void {
    this.turn++
    const ratio = renderer.getPixelRatio()
    const due = this.glasses.filter((_, i) => this.fresh || (this.turn + i) % every === 0)
    this.fresh = false
    if (due.length === 0) return
    renderer.setScissorTest(true)
    for (const { spot, camera, picture, wide, high } of due) {
      aim(camera, spot.side)
      renderer.setViewport(0, 0, wide / ratio, high / ratio)
      renderer.setScissor(0, 0, wide / ratio, high / ratio)
      renderer.render(scene, camera)
      renderer.copyFramebufferToTexture(picture, this.corner)
    }
    renderer.setScissorTest(false)
    const { x, y } = renderer.getSize(new Vector2())
    renderer.setViewport(0, 0, x, y)
  }

  /** Lays them over the picture just drawn. */
  show(renderer: WebGLRenderer): void {
    if (this.glasses.length === 0) return
    renderer.autoClear = false
    renderer.render(this.over, this.flat as Camera)
    renderer.autoClear = true
  }

  private clear(): void {
    for (const { picture, pane, arms } of this.glasses) {
      picture.dispose()
      pane.material.dispose()
      pane.removeFromParent()
      for (const arm of arms) arm.removeFromParent()
    }
    this.glasses = []
    this.fresh = true
  }

  dispose(): void {
    this.clear()
    this.sheet.dispose()
    this.steel.dispose()
  }
}
