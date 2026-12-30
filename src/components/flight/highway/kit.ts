import {
  AdditiveBlending,
  BoxGeometry,
  BufferGeometry,
  CanvasTexture,
  Color,
  ConeGeometry,
  CylinderGeometry,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  IcosahedronGeometry,
  Material,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  PlaneGeometry,
  SRGBColorSpace,
  SphereGeometry,
  Texture,
  type Object3D,
} from 'three'
import { plate } from './plating'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'

/**
 * The parts everything on the highway is made from: one box, one cylinder and
 * so on, stretched to fit, and one material per colour. Whatever is made here,
 * or handed to `own`, is freed by `dispose`.
 */
export class Kit {
  private readonly owned = new Set<{ dispose(): void }>()
  private readonly materials = new Map<string, Material>()

  readonly box = this.own(new BoxGeometry(1, 1, 1))
  readonly tube = this.own(new CylinderGeometry(1, 1, 1, 16))
  readonly cone = this.own(new ConeGeometry(1, 1, 12))
  readonly ball = this.own(new SphereGeometry(1, 20, 14))
  /** The same for what looks no bigger than a head or a bulb, at a fifth of the triangles. */
  readonly bead = this.own(new SphereGeometry(1, 10, 6))
  /** And for a lantern close overhead, whose corners would show. */
  readonly lantern = this.own(new SphereGeometry(1, 18, 10))
  readonly sheet = this.own(new PlaneGeometry(1, 1))
  readonly rock = this.own(new IcosahedronGeometry(1, 0))
  /** A round soft light, for sprites and points. */
  readonly glow = this.own(softDot())

  /** Materials that are one plain colour, and which kind of each. */
  private readonly plain = new Map<Material, 'paint' | 'light'>()
  /** 1 while painted surfaces show their panels and seams. */
  private readonly plated = { value: 1 }

  /**
   * `built` for ports, stations and bridges: their painted surfaces are plated,
   * and `bake` welds all of their plain colours together, not each by itself.
   * `welded` for the welding without the plates.
   */
  constructor(
    private readonly built = false,
    private readonly welded = built,
  ) {}

  /** Leaves the plates out, where detail is dear. */
  setFine(fine: boolean): void {
    this.plated.value = fine ? 1 : 0
  }

  own<T extends { dispose(): void }>(resource: T): T {
    this.owned.add(resource)
    return resource
  }

  private cached<T extends Material>(key: string, make: () => T): T {
    let material = this.materials.get(key)
    if (!material) {
      material = this.own(make())
      this.materials.set(key, material)
    }
    return material as T
  }

  /** A painted surface. `far` things are not dimmed by distance. */
  paint(color: string, far = false): MeshLambertMaterial {
    return this.painted(`p${color}${far}`, { color, fog: !far })
  }

  private painted(key: string, look: { color?: string; fog: boolean; vertexColors?: boolean }): MeshLambertMaterial {
    return this.cached(key, () => {
      const material = new MeshLambertMaterial({ flatShading: true, ...look })
      this.plain.set(material, 'paint')
      return this.built ? plate(material, this.plated) : material
    })
  }

  /** A lit surface: the same brightness whatever the sun does. */
  light(color: string, far = false): MeshBasicMaterial {
    return this.lit(`l${color}${far}`, { color, fog: !far })
  }

  private lit(key: string, look: { color?: string; fog: boolean; vertexColors?: boolean }): MeshBasicMaterial {
    return this.cached(key, () => {
      const material = new MeshBasicMaterial(look)
      this.plain.set(material, 'light')
      return material
    })
  }

  /** The one material that welded parts of plain colours share, their colours being in the mesh. */
  private shared(material: Material): Material | null {
    const kind = this.welded && this.plain.get(material)
    if (!kind) return null
    const { fog } = material as MeshBasicMaterial
    return kind === 'paint' ? this.painted(`p*${fog}`, { fog, vertexColors: true }) : this.lit(`l*${fog}`, { fog, vertexColors: true })
  }

  /** Something to see through. */
  glass(color: string, opacity: number): MeshLambertMaterial {
    return this.cached(
      `g${color}${opacity}`,
      () => new MeshLambertMaterial({ color, opacity, transparent: true, depthWrite: false, side: DoubleSide, fog: false }),
    )
  }

  /** A soft light hanging in the air, square to the road. */
  haze(
    parent: Object3D,
    color: string,
    opacity: number,
    at: readonly [number, number, number],
    [w, h]: readonly [number, number],
  ): void {
    const air = this.cached(
      `h${color}${opacity}`,
      () =>
        new MeshBasicMaterial({
          map: this.glow,
          color,
          opacity,
          transparent: true,
          blending: AdditiveBlending,
          depthWrite: false,
          side: DoubleSide,
          fog: false,
        }),
    )
    this.add(parent, this.sheet, air, at, [w, h, 1])
  }

  /** Adds a stretched part to `parent`. */
  add(
    parent: Object3D,
    geometry: BufferGeometry,
    material: Material,
    [x, y, z]: readonly [number, number, number],
    [w, h, d]: readonly [number, number, number],
  ): Mesh {
    const mesh = new Mesh(geometry, material)
    mesh.position.set(x, y, z)
    mesh.scale.set(w, h, d)
    parent.add(mesh)
    return mesh
  }

  /**
   * Welds a group of parts that never move apart into one mesh per material, so
   * a port of two hundred girders costs a handful of draw calls.
   */
  bake(parts: Object3D): Group {
    parts.updateMatrixWorld(true)
    const byMaterial = new Map<Material, BufferGeometry[]>()
    parts.traverse((part) => {
      if (!(part instanceof Mesh)) return
      const source = part.geometry as BufferGeometry
      const piece = (source.index ? source.toNonIndexed() : source.clone()).applyMatrix4(part.matrixWorld)
      const own = part.material as Material
      const shared = this.shared(own)
      const material = shared ?? own
      if (shared) {
        const tone = (own as MeshBasicMaterial).color.toArray()
        const count = piece.getAttribute('position').count
        piece.setAttribute('color', new Float32BufferAttribute(Array.from({ length: count * 3 }, (_, i) => tone[i % 3]), 3))
      }
      byMaterial.set(material, [...(byMaterial.get(material) ?? []), piece])
    })
    const baked = new Group()
    for (const [material, pieces] of byMaterial) {
      const merged = mergeGeometries(pieces)
      if (merged) baked.add(new Mesh(this.own(merged), material))
    }
    return baked
  }

  /** A texture drawn with the 2D canvas. */
  draw(width: number, height: number, paint: (g: CanvasRenderingContext2D) => void): Texture {
    return this.own(drawn(width, height, paint))
  }

  dispose(): void {
    for (const resource of this.owned) resource.dispose()
    this.owned.clear()
    this.materials.clear()
    this.plain.clear()
  }
}

function drawn(width: number, height: number, paint: (g: CanvasRenderingContext2D) => void): Texture {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const g = canvas.getContext('2d')
  if (g) paint(g)
  const texture = new CanvasTexture(canvas)
  texture.colorSpace = SRGBColorSpace
  return texture
}

function softDot(): Texture {
  return drawn(64, 64, (g) => {
    const fade = g.createRadialGradient(32, 32, 0, 32, 32, 32)
    fade.addColorStop(0, 'rgba(255,255,255,1)')
    fade.addColorStop(0.2, 'rgba(255,255,255,0.75)')
    fade.addColorStop(1, 'rgba(255,255,255,0)')
    g.fillStyle = fade
    g.fillRect(0, 0, 64, 64)
  })
}

/** The same numbers every time for the same seed, 0 to 1. */
export function sequence(seed: number): () => number {
  let state = seed >>> 0 || 1
  return () => {
    state = (Math.imul(state ^ (state >>> 15), 0x2c1b3c6d) + 0x9e3779b9) >>> 0
    return ((state ^ (state >>> 13)) >>> 0) / 0x100000000
  }
}

export const tint = (color: string): [number, number, number] => new Color(color).toArray() as [number, number, number]
