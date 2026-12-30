import { BufferGeometry, CylinderGeometry, Float32BufferAttribute, Group, Quaternion, TorusGeometry, Vector3, type Material, type Mesh, type Object3D } from 'three'
import type { Kit } from './kit'

/**
 * What everything beside the road that is not a tower is held together by.
 * There is no ground out here: a structure is a spine with things on it, and it
 * goes down past the road as well as up and is finished at both ends.
 *
 * Few triangles, and no more materials than plain paint and plain light, so that
 * `Kit.bake` welds all of it to whatever it belongs to.
 */

export const STEEL = '#3d4a5f'
export const DARK = '#2c3748'
export const PALE = '#8796ac'
/** At the tips, on every world. */
export const BEACON = '#ff4d4d'
const CELLS = '#24457e'

type At = readonly [x: number, y: number, z: number]
const UP = new Vector3(0, 1, 0)
/** Sides of anything round. */
const SIDES = 8

export const FINE = 'fine'
/**
 * Takes the bracing, the tanks and the ends of the masts out of `parts`, for
 * whoever wants to leave them out from far off. What stays has the same shape:
 * there is a pipe inside every truss.
 */
export function fineOf(parts: Object3D): Group {
  parts.updateMatrixWorld(true)
  const fine = new Group()
  const found: Object3D[] = []
  parts.traverse((part) => void (part.name === FINE && found.push(part)))
  for (const part of found) fine.attach(part)
  return fine
}

export class Girders {
  /** Everything here is measured from this. A port may turn it end for end by moving it, so keep to shapes that are the same back to front. */
  readonly group = new Group()
  private readonly cache = new Map<string, BufferGeometry>()

  /** `far` things are not dimmed by distance, as in `Kit`. */
  constructor(
    private readonly kit: Kit,
    parent: Object3D,
    at: At,
    private readonly far = false,
    private readonly steel: Material = kit.paint(STEEL, far),
  ) {
    this.group.position.set(...at)
    parent.add(this.group)
  }

  private paint(tone: string): Material {
    return this.kit.paint(tone, this.far)
  }

  private shape(key: string, make: () => BufferGeometry): BufferGeometry {
    let shape = this.cache.get(key)
    if (!shape) {
      shape = this.kit.own(make())
      this.cache.set(key, shape)
    }
    return shape
  }

  box(at: At, size: At, material: Material = this.steel): void {
    this.kit.add(this.group, this.kit.box, material, at, size)
  }

  /** Open bracing from one point to another: four thin chords and a zigzag on every side. */
  truss(from: At, to: At, wide: number, material: Material = this.steel, bays = 0): void {
    const [a, b] = [new Vector3(...from), new Vector3(...to)]
    const long = a.distanceTo(b)
    const mesh = this.kit.add(this.group, this.kit.own(bracing(long, wide, bays || Math.max(2, Math.round(long / wide / 2.1)))), material, [0, 0, 0], [1, 1, 1])
    mesh.position.copy(a).add(b).multiplyScalar(0.5)
    mesh.quaternion.copy(new Quaternion().setFromUnitVectors(UP, b.sub(a).normalize()))
    mesh.name = FINE
    this.bar(from, to, wide * 0.3, this.paint(DARK))
  }

  /** A stay or an aerial: one thin bar from point to point. */
  stay(from: At, to: At, thick: number, material: Material = this.steel): void {
    this.bar(from, to, thick, material).name = FINE
  }

  private bar(from: At, to: At, thick: number, material: Material): Mesh {
    const [a, b] = [new Vector3(...from), new Vector3(...to)]
    const mesh = this.kit.add(this.group, this.kit.box, material, [0, 0, 0], [thick, a.distanceTo(b), thick])
    mesh.position.copy(a).add(b).multiplyScalar(0.5)
    mesh.quaternion.copy(new Quaternion().setFromUnitVectors(UP, b.sub(a).normalize()))
    return mesh
  }

  /** A drum from one height to another, `low` across at its foot and `high` at its top (both radii). `along` lays it down the road. */
  drum([x, z]: readonly [number, number], from: number, to: number, low: number, high: number, material: Material = this.steel, open = false): Mesh {
    const wide = Math.max(low, high)
    const geometry = this.shape(`d${(low / wide).toFixed(2)}:${(high / wide).toFixed(2)}${open}`, () => new CylinderGeometry(high / wide, low / wide, 1, SIDES, 1, open))
    return this.kit.add(this.group, geometry, material, [x, (from + to) / 2, z], [wide, to - from, wide])
  }

  /**
   * How a structure ends: two steps in, then a mast with a red light at its tip.
   * `way` is -1 for the lower end.
   */
  tip([x, z]: readonly [number, number], from: number, wide: number, long: number, way: 1 | -1 = -1, material: Material = this.steel): void {
    const step = (a: number, b: number, near: number, far: number, tone: Material) => {
      const [p, q] = [from + way * long * a, from + way * long * b]
      return way > 0 ? this.drum([x, z], p, q, wide * near, wide * far, tone, true) : this.drum([x, z], q, p, wide * far, wide * near, tone, true)
    }
    step(0, 0.34, 1, 0.42, material)
    step(0.34, 0.6, 0.42, 0.16, this.paint(DARK)).name = FINE
    const mast = Math.min(2.4, Math.max(0.8, wide * 0.09))
    this.box([x, from + way * long * 0.78, z], [mast, long * 0.44, mast], this.paint(PALE))
    this.beacon([x, from + way * long, z], Math.max(1.8, mast * 1.5))
  }

  beacon(at: At, size = 2.4): void {
    this.kit.add(this.group, this.kit.box, this.kit.light(BEACON, this.far), at, [size, size, size]).name = FINE
  }

  /** A hoop lying level, with two spokes through it. */
  ring(at: At, radius: number, thick: number, material: Material = this.steel, spokes = true, upright = false): void {
    const [x, y, z] = at
    const geometry = this.shape(`r${(thick / radius).toFixed(3)}`, () => new TorusGeometry(1, thick / radius, 4, 16))
    const hoop = this.kit.add(this.group, geometry, material, at, [radius, radius, radius])
    if (!upright) hoop.rotation.x = Math.PI / 2
    if (!spokes) return
    this.box([x, y, z], [radius * 2, thick * 0.8, thick * 0.8], material)
    this.box([x, y, z], upright ? [thick * 0.8, radius * 2, thick * 0.8] : [thick * 0.8, thick * 0.8, radius * 2], material)
  }

  /** A sheet of cells turned to the sun, `across` metres each way from its boom. */
  wings([x, y, z]: At, reach: number, high: number, long: number): void {
    this.box([x, y, z], [reach * 2, 1.2, 1.2], this.paint(PALE))
    for (const side of [-1, 1]) {
      const [near, wide] = [reach * 0.24, reach * 0.76]
      const middle = x + side * (near + wide / 2)
      this.box([middle, y, z], [wide, high, long], this.paint(CELLS))
      for (const share of [-0.25, 0.25]) this.box([middle + share * wide, y, z], [0.7, high + 0.4, long + 0.5], this.paint(PALE))
    }
  }

  /**
   * A pressure hull `size` across, high and long with its corners cut off, by
   * `cut` metres above and `under` below. Its middle is at `at`.
   */
  hull(at: At, [w, h, l]: At, material: Material, cut: number, under = cut): void {
    const geometry = this.shape(`h${w}:${h}:${l}:${cut}:${under}`, () => prism(w, h, l, cut, under))
    this.kit.add(this.group, geometry, material, at, [1, 1, 1])
  }

  /** A tank with rounded ends lying down the road, or `upright`. */
  tank([x, y, z]: At, radius: number, long: number, material: Material, upright = false): void {
    const end = radius * 0.5
    const lie = new Group()
    lie.name = FINE
    lie.position.set(x, y, z)
    if (!upright) lie.rotation.x = Math.PI / 2
    this.group.add(lie)
    const part = (from: number, to: number, low: number, high: number, open = false) => {
      const wide = Math.max(low, high)
      const geometry = this.shape(`t${low / wide}:${high / wide}${open}`, () => new CylinderGeometry(high / wide, low / wide, 1, SIDES, 1, open))
      this.kit.add(lie, geometry, material, [0, (from + to) / 2, 0], [wide, to - from, wide])
    }
    const half = long / 2
    part(-half + end, half - end, radius, radius, true)
    part(half - end, half, radius, radius * 0.5)
    part(-half, -half + end, radius * 0.5, radius)
  }
}

/** Triangles, each with the way it faces. */
class Mould {
  private readonly at: number[] = []
  private readonly normal: number[] = []

  quad(a: Vector3, b: Vector3, c: Vector3, d: Vector3, both = false): void {
    const face = new Vector3().subVectors(b, a).cross(new Vector3().subVectors(c, a)).normalize()
    for (const p of [a, b, c, a, c, d]) this.put(p, face)
    if (!both) return
    face.negate()
    for (const p of [a, c, b, a, d, c]) this.put(p, face)
  }

  private put(p: Vector3, n: Vector3): void {
    this.at.push(p.x, p.y, p.z)
    this.normal.push(n.x, n.y, n.z)
  }

  done(): BufferGeometry {
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new Float32BufferAttribute(this.at, 3))
    geometry.setAttribute('normal', new Float32BufferAttribute(this.normal, 3))
    // Welded with boxes, which have a place on a picture as well.
    geometry.setAttribute('uv', new Float32BufferAttribute(new Float32Array((this.at.length / 3) * 2), 2))
    return geometry
  }
}

/** Standing up, its middle at the origin. */
function bracing(long: number, wide: number, bays: number): BufferGeometry {
  const mould = new Mould()
  const [half, thick] = [wide / 2, Math.max(0.5, wide * 0.11)]
  const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const
  const p = (x: number, y: number, z: number) => new Vector3(x, y, z)
  for (const [i, [x, z]] of corners.entries()) {
    const [cx, cz] = [x * (half - thick / 2), z * (half - thick / 2)]
    for (const [j, [ax, az]] of corners.entries()) {
      const [bx, bz] = corners[(j + 1) % 4]
      const t = thick / 2
      mould.quad(p(cx + bx * t, -long / 2, cz + bz * t), p(cx + ax * t, -long / 2, cz + az * t), p(cx + ax * t, long / 2, cz + az * t), p(cx + bx * t, long / 2, cz + bz * t))
    }
    // The side from this corner to the next: one strip a bay, leaning the other way each time.
    const [nx, nz] = corners[(i + 1) % 4]
    for (let k = 0; k < bays; k++) {
      const [low, high] = [-long / 2 + (k / bays) * long, -long / 2 + ((k + 1) / bays) * long]
      const [from, to] = k % 2 ? [[nx, nz], [x, z]] : [[x, z], [nx, nz]]
      const inset = half - thick * 0.4
      const up = thick * 0.75
      mould.quad(
        p(from[0] * inset, low - up / 2, from[1] * inset),
        p(to[0] * inset, high - up / 2, to[1] * inset),
        p(to[0] * inset, high + up / 2, to[1] * inset),
        p(from[0] * inset, low + up / 2, from[1] * inset),
        true,
      )
    }
  }
  return mould.done()
}

/** A long body down the road with its corners cut off, `cut` above and `under` below. */
function prism(w: number, h: number, l: number, cut: number, under: number): BufferGeometry {
  const mould = new Mould()
  const [x, y, z] = [w / 2, h / 2, l / 2]
  const outline = [
    [x, -y + under], [x, y - cut], [x - cut, y], [-x + cut, y], [-x, y - cut], [-x, -y + under], [-x + under, -y], [x - under, -y],
  ].map(([a, b]) => [a, b] as const)
  const p = ([a, b]: readonly [number, number], at: number) => new Vector3(a, b, at)
  outline.forEach((one, i) => {
    const two = outline[(i + 1) % outline.length]
    mould.quad(p(one, z), p(one, -z), p(two, -z), p(two, z))
  })
  for (const end of [1, -1]) {
    const ring = end > 0 ? outline : [...outline].reverse()
    for (let i = 1; i < 6; i += 2) mould.quad(p(ring[0], end * z), p(ring[i], end * z), p(ring[i + 1], end * z), p(ring[(i + 2) % 8], end * z))
  }
  return mould.done()
}
