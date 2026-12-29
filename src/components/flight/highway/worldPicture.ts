import {
  CanvasTexture,
  CustomBlending,
  LinearFilter,
  Material,
  Mesh,
  NoColorSpace,
  OneFactor,
  OneMinusSrcAlphaFactor,
  ShaderMaterial,
  type Color,
  type Group,
  type Vector3,
  type WebGLRenderer,
} from 'three'
import { ORBIT_WORLDS } from '../../planet/orbit/worlds'
import type { PlanetStyle } from '../../ui/planetStyle'
import { ORDER } from './horizon'
import type { Kit } from './kit'

/** Pixels each way. A world is about 500 across at its largest in a desktop cab. */
const SIZE = 1024
/** How long the picture takes to come up over the plain ball. */
const FADE_MS = 1500
/** Seen from no nearer than this many times its radius, or what circles it would be behind the eye. */
const NEAREST = 2.8
/** Radians to lean over. Upright, Eden would show little above the horizon but its ice cap. */
const LEANS: Record<string, number> = { eden: 1.1 }

/**
 * A world in the sky of the road, as it is from orbit: one picture of the
 * model the planet view draws, taken once while the flight goes on and hung
 * where the plain ball was. It costs two triangles. Until it is ready, or if it
 * cannot be had, the ball stays.
 */
export class WorldPicture {
  private readonly parts: { material: Material; tone: Color | null; opacity: number }[] = []
  private sheet: Mesh<Kit['sheet'], ShaderMaterial> | null = null
  /** Half the picture's width at the distance of the world, for a world of radius 1 seen as it was taken. */
  private spread = 0
  private since = NaN
  private closed = false
  private giveUp: (() => void) | null = null

  constructor(
    private readonly kit: Kit,
    private readonly id: string,
    private readonly style: PlanetStyle,
    private readonly world: Group,
    private readonly hangs: Vector3,
    private readonly radius: number,
  ) {}

  async take(renderer: WebGLRenderer): Promise<void> {
    const load = ORBIT_WORLDS[this.id]
    if (!load || this.closed) return
    const canvas = document.createElement('canvas')
    // It may be back by the time the world is drawn, without the maps it had.
    let lost = false
    canvas.addEventListener('webglcontextlost', () => (lost = true))
    try {
      const [{ OrbitScene }, { default: orbit }] = await Promise.all([import('../../planet/orbit/orbitScene'), load()])
      if (this.closed) return
      // As the planet view has it: smaller maps for a phone, which shows no more of them than that.
      const scene = new OrbitScene(canvas, orbit, this.style, window.matchMedia('(pointer: coarse)').matches ? 'low' : 'full')
      this.giveUp = () => scene.dispose()
      try {
        await scene.prepare()
        if (this.closed || lost) return
        const far = this.hangs.length() / this.radius
        const away = Math.max(NEAREST, far)
        // From above, if it hangs low; otherwise from where it is best seen.
        const half = scene.portrait(SIZE, away, Math.max(orbit.framing.pitch, Math.asin(-this.hangs.y / this.hangs.length())), LEANS[this.id])
        this.spread = half * Math.sqrt(away * away - 1)
        const texture = this.kit.own(new CanvasTexture(canvas))
        texture.colorSpace = NoColorSpace
        texture.generateMipmaps = false
        texture.minFilter = LinearFilter
        // Sent to the graphics chip now, for its canvas is about to go.
        renderer.initTexture(texture)
        this.hang(texture)
      } finally {
        this.giveUp?.()
        this.giveUp = null
      }
    } catch {
      // No second context, or a shader this device cannot draw: the ball is enough.
    }
  }

  private hang(texture: CanvasTexture): void {
    this.world.traverse((part) => {
      if (!(part instanceof Mesh)) return
      const material = part.material as Material
      const tone = material instanceof ShaderMaterial ? (material.uniforms.tone.value as Color) : null
      if (material.transparent) this.parts.push({ material, tone: tone && tone.clone(), opacity: material.opacity })
    })
    const material = this.kit.own(
      new ShaderMaterial({
        uniforms: { picture: { value: texture }, shown: { value: 0 } },
        vertexShader: 'varying vec2 at; void main() { at = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
        // Both halves are as a screen shows them, and so is what they are laid over.
        fragmentShader: `
          uniform sampler2D picture; uniform float shown; varying vec2 at;
          void main() {
            vec2 spot = vec2(clamp(at.x, 0.002, 0.998) * 0.5, at.y);
            vec3 dark = texture2D(picture, spot).rgb;
            vec3 through = texture2D(picture, spot + vec2(0.5, 0.0)).rgb - dark;
            float solid = 1.0 - clamp(max(through.r, max(through.g, through.b)), 0.0, 1.0);
            gl_FragColor = vec4(dark, solid) * shown;
          }`,
        transparent: true,
        premultipliedAlpha: true,
        blending: CustomBlending,
        blendSrc: OneFactor,
        blendDst: OneMinusSrcAlphaFactor,
        depthWrite: false,
      }),
    )
    this.sheet = new Mesh(this.kit.sheet, material)
    this.sheet.renderOrder = ORDER.world
    this.world.add(this.sheet)
    this.since = -1
  }

  /** Brings the picture up over the ball. True while there is more to do. */
  appear(at: number): boolean {
    const { sheet, since } = this
    if (!sheet || Number.isNaN(since)) return false
    if (since < 0) this.since = at
    const shown = Math.min(1, (at - this.since) / FADE_MS)
    sheet.material.uniforms.shown.value = shown
    for (const { material, tone, opacity } of this.parts) {
      material.opacity = opacity * (1 - shown)
      if (tone) ((material as ShaderMaterial).uniforms.tone.value as Color).copy(tone).multiplyScalar(1 - shown)
    }
    if (shown === 1) {
      for (const part of this.world.children) part.visible = part === sheet
      this.since = NaN
    }
    return true
  }

  /** Turns it square to the eye, and as large as the world would be from there. */
  face(eye: Vector3): void {
    const { sheet, world, radius } = this
    if (!sheet) return
    const far = world.position.distanceTo(eye) / (radius * world.scale.x)
    sheet.scale.setScalar((2 * this.spread * radius * far) / Math.sqrt(Math.max(0.05, far * far - 1)))
    sheet.lookAt(eye)
  }

  close(): void {
    this.closed = true
    this.giveUp?.()
    this.giveUp = null
  }
}
