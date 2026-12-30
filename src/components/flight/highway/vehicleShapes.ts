import { BoxGeometry, BufferAttribute, ConeGeometry, CylinderGeometry, SphereGeometry, type BufferGeometry } from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { VEHICLE_MODELS, isSmallFast, type SmallFast, type UnitSize, type VehicleModelId } from '../../../flight'
import { tint } from './kit'

/**
 * The shape of every vehicle in `VEHICLE_MODELS`, one per rigid part, exactly
 * the size the flight model says that part is. Nose to -z.
 *
 * Each is welded into four layers: `hull` and `stripe` take the owner's two
 * colours, `fixed` keeps its own and `lamp` is lit. `near` holds what can only
 * be made out close by - seams, ribs, hinges, couplings - in the same layers.
 * It is laid over the shape and never replaces any of it, so nothing changes
 * its outline as it comes nearer.
 */
export type Layer = 'hull' | 'stripe' | 'fixed' | 'lamp'
export const LAYERS: readonly Layer[] = ['hull', 'stripe', 'fixed', 'lamp']

/** Where the owner's name goes: a flat panel down each side, and one across the stern. All from the part's middle. */
export interface NamePanel {
  side: { y: number; z: number; height: number; length: number }
  stern: { y: number; height: number; width: number }
}

/** A lamp or an engine on the stern: its middle, measured like the panels, and its size. */
export interface SternPart {
  x: number
  y: number
  width: number
  height: number
}

export interface UnitShape {
  size: UnitSize
  layers: Partial<Record<Layer, BufferGeometry>>
  near: Partial<Record<Layer, BufferGeometry>>
  panel: NamePanel
  /** Where the brake lamps light up: a cluster at each side, then the bar between them. */
  brakes: readonly SternPart[]
  /** The engines, if this part has any, and the colour they burn. */
  jets: readonly SternPart[]
  burn: string
  /** Where its headlights shine from, on the nose, and their colour. */
  heads: readonly { x: number; y: number }[]
  beam: string
}

/** The underside of everything on the road, in metres from the ship's own line. The road itself is at -4.2. */
export const KEEL = -3.6

const DARK = '#1e293b'
const STEEL = '#64748b'
export const GLASS = '#0b1b33'
const WINDOW = '#fef3c7'
const HEAD = '#f8fafc'
/** A tail lamp when nobody is braking. The brakes are drawn over it, and are far brighter. */
const TAIL = '#a11616'
const WIDTH_LAMP = '#f59e0b'
const SOOT = '#0b1120'
/** Each builder's engines burn their own colour: a maker's mark that shows from behind. */
const EXHAUST: Record<string, string> = {
  Pell: '#7dd3fc',
  Aurel: '#fcd9a0',
  Nexa: '#5eead4',
  Kestrel: '#93c5fd',
  Halden: '#67e8f9',
  Korr: '#fb923c',
  Verdan: '#86efac',
  Vorg: '#f87171',
}

type At = [x: number, y: number, z: number]

/** Collects parts. Heights are measured up from the keel. */
class Builder {
  private readonly pieces: Record<Layer, BufferGeometry[]> = { hull: [], stripe: [], fixed: [], lamp: [] }
  private fine: Builder | null = null

  /** For what is only drawn close by. */
  get near(): Builder {
    return (this.fine ??= new Builder())
  }

  private put(layer: Layer, geometry: BufferGeometry, [x, y, z]: At, color: string): void {
    const piece = geometry.index ? geometry.toNonIndexed() : geometry
    if (piece !== geometry) geometry.dispose()
    piece.translate(x, y + KEEL, z)
    piece.deleteAttribute('uv')
    const tone = tint(color)
    const colors = new Float32Array(piece.getAttribute('position').count * 3)
    for (let i = 0; i < colors.length; i++) colors[i] = tone[i % 3]
    piece.setAttribute('color', new BufferAttribute(colors, 3))
    this.pieces[layer].push(piece)
  }

  /** A box, `at` being the middle of its foot. `nose` draws its front end in to that share of its width and height. */
  box(layer: Layer, at: At, [w, h, l]: [number, number, number], color = '#ffffff', nose = 1): this {
    const geometry = new BoxGeometry(w, h, l)
    if (nose !== 1) {
      const points = geometry.getAttribute('position')
      for (let i = 0; i < points.count; i++) {
        if (points.getZ(i) > 0) continue
        points.setX(i, points.getX(i) * nose)
        if (points.getY(i) > 0) points.setY(i, h * (nose - 0.5))
      }
      geometry.computeVertexNormals()
    }
    this.put(layer, geometry, [at[0], at[1] + h / 2, at[2]], color)
    return this
  }

  /** A cabin: a box whose top is drawn in to `top` of its width, and by `front` and `back` metres at its ends. */
  cabin(layer: Layer, at: At, [w, h, l]: [number, number, number], [top, front, back]: [number, number, number], color = '#ffffff'): this {
    const geometry = new BoxGeometry(w, h, l)
    const points = geometry.getAttribute('position')
    for (let i = 0; i < points.count; i++) {
      if (points.getY(i) < 0) continue
      points.setX(i, points.getX(i) * top)
      points.setZ(i, points.getZ(i) + (points.getZ(i) < 0 ? front : -back))
    }
    geometry.computeVertexNormals()
    this.put(layer, geometry, [at[0], at[1] + h / 2, at[2]], color)
    return this
  }

  /** A round tank lying along the road, `at` being its middle. */
  tube(layer: Layer, at: At, radius: number, length: number, color = '#ffffff', tall = radius): this {
    const geometry = new CylinderGeometry(1, 1, length, 14).rotateX(Math.PI / 2).scale(radius, tall, 1)
    this.put(layer, geometry, at, color)
    return this
  }

  /** A round plate standing on edge along the road, as a wheel does. */
  disc(layer: Layer, at: At, radius: number, thick: number, color = '#ffffff'): this {
    this.put(layer, new CylinderGeometry(radius, radius, thick, 10).rotateZ(Math.PI / 2), at, color)
    return this
  }

  /** A pointed nose. */
  point(layer: Layer, at: At, radius: number, length: number, color = '#ffffff', tall = radius): this {
    this.put(layer, new ConeGeometry(1, length, 12).rotateX(-Math.PI / 2).scale(radius, tall, 1), at, color)
    return this
  }

  ball(layer: Layer, at: At, radius: number, color = '#ffffff', long = radius, round = 12): this {
    this.put(layer, new SphereGeometry(1, round, Math.round((round * 2) / 3)).scale(radius, radius, long), at, color)
    return this
  }

  /** Everything collected so far, welded together layer by layer. */
  weld(): UnitShape['layers'] {
    const layers: UnitShape['layers'] = {}
    for (const layer of LAYERS) {
      const pieces = this.pieces[layer]
      if (pieces.length === 0) continue
      const merged = mergeGeometries(pieces)
      pieces.forEach((piece) => piece.dispose())
      if (merged) layers[layer] = merged
    }
    return layers
  }
}

/** What stands on a stern, by the kind of vehicle. Heavy ones are framed and stacked; light ones have one low bar of lamps. */
type Stern = 'heavy' | 'light' | 'coach' | 'bare'

interface SternPlan {
  lamps: SternPart[]
  jets: SternPart[]
}

/**
 * The small fast ones each have lamps of their own, as different from behind as
 * they are from the side: one lamp, one long line, a lamp under each end of a
 * wing, two tall pillars.
 */
const SMALL_STERNS: Readonly<Record<SmallFast, (size: UnitSize) => SternPlan>> = {
  'space-bike': ({ width: w, height: h }) => ({
    lamps: [{ x: 0, y: h * 0.52, width: w * 0.42, height: h * 0.12 }],
    jets: [{ x: 0, y: h * 0.27, width: w * 0.3, height: h * 0.2 }],
  }),
  'sports-car': ({ width: w, height: h }) => ({
    lamps: [
      { x: -w * 0.36, y: h * 0.52, width: w * 0.2, height: h * 0.13 },
      { x: w * 0.36, y: h * 0.52, width: w * 0.2, height: h * 0.13 },
      { x: 0, y: h * 0.52, width: w * 0.54, height: h * 0.07 },
    ],
    jets: [-1, 1].map((side) => ({ x: side * w * 0.12, y: h * 0.24, width: w * 0.16, height: h * 0.2 })),
  }),
  racer: ({ width: w, height: h }) => ({
    lamps: [
      { x: -w * 0.45, y: h * 0.72, width: w * 0.07, height: h * 0.3 },
      { x: w * 0.45, y: h * 0.72, width: w * 0.07, height: h * 0.3 },
      { x: 0, y: h * 0.56, width: w * 0.1, height: h * 0.1 },
    ],
    jets: [{ x: 0, y: h * 0.34, width: w * 0.2, height: h * 0.32 }],
  }),
  'express-van': ({ width: w, height: h }) => ({
    lamps: [
      { x: -w * 0.44, y: h * 0.62, width: w * 0.09, height: h * 0.42 },
      { x: w * 0.44, y: h * 0.62, width: w * 0.09, height: h * 0.42 },
      { x: 0, y: h * 0.95, width: w * 0.4, height: h * 0.05 },
    ],
    jets: [-1, 1].map((side) => ({ x: side * w * 0.28, y: h * 0.13, width: w * 0.2, height: h * 0.1 })),
  }),
}

/** Tail lamps, brakes and engines across a stern. `y` here is up from the keel. */
function sternPlan(kind: Stern, { width: w, height: h }: UnitSize, engines: boolean): SternPlan {
  if (kind === 'light') {
    // One low bar with its ends brighter: nothing heavy looks like it.
    const lamp = { y: h * 0.4, width: w * 0.24, height: Math.max(0.5, h * 0.11) }
    return {
      lamps: [
        { x: -w * 0.34, ...lamp },
        { x: w * 0.34, ...lamp },
        { x: 0, y: h * 0.4, width: w * 0.44, height: Math.max(0.24, h * 0.05) },
      ],
      jets: engines ? [-1, 1].map((side) => ({ x: side * w * 0.2, y: h * 0.17, width: w * 0.2, height: h * 0.11 })) : [],
    }
  }
  const post = w * 0.13
  const x = w / 2 - post / 2 - 0.1
  const y = kind === 'heavy' ? h * 0.25 : h * 0.3
  return {
    lamps: [
      { x: -x, y, width: post, height: h * 0.1 },
      { x, y, width: post, height: h * 0.1 },
      { x: 0, y, width: w * 0.52, height: Math.max(0.4, h * 0.035) },
    ],
    jets: engines
      ? kind === 'heavy'
        ? [-1, 1].map((side) => ({ x: side * x * 0.98, y: h * 0.13, width: post * 1.05, height: h * 0.09 }))
        : [{ x: 0, y: h * 0.13, width: w * 0.5, height: h * 0.1 }]
      : [],
  }
}

/** The part of a stern that tells one kind of vehicle from another, at any distance; and what fills it in close by. */
function stern(b: Builder, kind: Stern, size: UnitSize, plan: SternPlan, tone: string, top: number): void {
  const { width: w, height: h, length: l } = size
  const back = l / 2
  const { near } = b
  for (const { x, y, width, height } of plan.lamps) {
    b.box('lamp', [x, y - height / 2, back - 0.09], [width, height, 0.24], TAIL)
    // A dark surround, so that a lamp stands out from a red hull as well as a black one.
    b.box('fixed', [x, y - height / 2 - 0.16, back - 0.16], [width + 0.3, height + 0.32, 0.22], SOOT)
  }
  for (const { x, y, width, height } of plan.jets) {
    b.box('fixed', [x, y - height / 2 - 0.2, back - 0.18], [width + 0.4, height + 0.4, 0.3], SOOT)
    near.box('fixed', [x, y + height / 2 + 0.2, back - 0.05], [width + 0.5, 0.18, 0.3], STEEL)
  }
  if (kind === 'bare') return
  if (kind === 'light') {
    // A plate, a lip under the lamps and a line round the boot.
    near.box('fixed', [0, h * 0.24, back - 0.03], [w * 0.22, h * 0.09, 0.12], '#cbd5e1')
    near.box('fixed', [0, h * 0.06, back - 0.1], [w * 0.8, h * 0.05, 0.4], SOOT)
    near.box('hull', [0, h * 0.5, back - 0.12], [w * 0.8, h * 0.025, 0.2], '#8b8b8b')
    return
  }
  const post = w * 0.13
  const x = w / 2 - post / 2 - 0.1
  // Its engine posts, either side of the doors, and the bumper across the foot of them.
  if (kind === 'heavy') {
    for (const side of [-1, 1]) b.box('fixed', [side * x, h * 0.06, back - 0.3], [post, h * 0.52, 0.44], SOOT)
    b.box('fixed', [0, h * 0.05, back - 0.3], [w * 0.98, h * 0.045, 0.5], STEEL)
    for (const side of [-1, 1]) {
      for (let i = 0; i < 5; i++) near.box('fixed', [side * x, h * (0.35 + i * 0.045), back - 0.07], [post * 0.76, h * 0.016, 0.16], '#7c8ba1')
      // What a trailer hangs on, lit a little in its maker's colour.
      if (plan.jets.length === 0) near.box('lamp', [side * x, h * 0.12, back - 0.05], [post * 0.7, h * 0.035, 0.14], tone)
      near.box('fixed', [side * w * 0.36, 0, back - 0.5], [w * 0.16, h * 0.06, 0.16], SOOT)
    }
    // Red and white along the bumper, as on anything long.
    for (let i = 0; i < 8; i++) {
      near.box('fixed', [(i - 3.5) * w * 0.085, h * 0.055, back - 0.02], [w * 0.085, h * 0.034, 0.1], i % 2 ? '#e2e8f0' : '#dc2626')
    }
    near.box('fixed', [0, h * 0.13, back - 0.04], [w * 0.16, h * 0.05, 0.1], '#cbd5e1')
  } else {
    // Louvres over a coach's engine.
    for (let i = 0; i < 4; i++) near.box('fixed', [0, h * (0.2 + i * 0.022), back - 0.02], [w * 0.5, h * 0.01, 0.1], '#7c8ba1')
  }
  // Width lamps along the top edge.
  for (const side of [-0.42, -0.08, 0, 0.08, 0.42]) near.box('lamp', [side * w, h * (top - 0.05), back - 0.62], [w * 0.05, h * 0.022, 0.56], WIDTH_LAMP)
}

/** Pressed ribs on the wall across the back between two heights, with hinges and a pair of locking bars. */
function doors(b: Builder, { width: w, height: h }: UnitSize, back: number, from: number, to: number, leaves: number): void {
  const wide = w * 0.72
  const tall = h * (to - from)
  const leaf = wide / leaves
  for (let i = 0; i < leaves; i++) {
    const x = (i - (leaves - 1) / 2) * leaf
    for (let k = -1.5; k <= 1.5; k++) b.near.box('hull', [x + k * leaf * 0.2, h * from + tall * 0.05, back + 0.05], [leaf * 0.07, tall * 0.9, 0.12], '#7a7a7a')
    for (const side of [-1, 1]) {
      b.near.box('fixed', [x + side * leaf * 0.47, h * from, back + 0.08], [leaf * 0.05, tall, 0.18], '#0f172a')
      b.near.box('fixed', [x + side * leaf * 0.4, h * from + tall * 0.12, back + 0.12], [leaf * 0.035, tall * 0.76, 0.16], '#cbd5e1')
    }
  }
  for (const y of [from, to]) b.near.box('fixed', [0, h * y - 0.12, back + 0.08], [wide + 0.5, 0.26, 0.22], '#0f172a')
}

/** Upright ribs down both sides, in the hull's own colour a shade darker, and small lamps along the sill. */
function ribs(b: Builder, { width: w, height: h }: UnitSize, from: number, to: number, [low, high]: [number, number], step: number, layer: Layer = 'hull', tone = '#808080'): void {
  const count = Math.max(1, Math.round((to - from) / step))
  for (let i = 0; i < count; i++) {
    const z = from + ((i + 0.5) / count) * (to - from)
    for (const side of [-1, 1]) b.near.box(layer, [side * (w / 2 + 0.01), h * low, z], [0.12, h * (high - low), step * 0.16], tone)
  }
  sill(b, w, h, from, to)
}

const sill = (b: Builder, w: number, h: number, from: number, to: number): void => {
  const lamps = Math.max(1, Math.round((to - from) / 14))
  for (let i = 0; i < lamps; i++) {
    const z = from + ((i + 0.5) / lamps) * (to - from)
    for (const side of [-1, 1]) b.near.box('lamp', [side * (w / 2 + 0.02), h * 0.17, z], [0.16, 0.36, 0.9], WIDTH_LAMP)
  }
}

/** Standing a little proud of the nose: level with it, the two would flicker through each other. */
const headlamps = (b: Builder, { width: w, height: h, length: l }: UnitSize): void => {
  for (const x of [-1, 1]) b.box('lamp', [x * w * 0.3, h * 0.18, -l / 2 + 0.05], [w * 0.16, h * 0.09, 0.3], HEAD)
}

/** The front of anything that hauls: a chassis, a cab with a raked screen, and lamps. Returns where the load can begin. */
function cab(b: Builder, size: UnitSize, long: number, tall = 0.9): number {
  const { width: w, height: h, length: l } = size
  const z = -l / 2 + long / 2
  b.box('hull', [0, h * 0.12, z], [w * 0.92, h * tall - h * 0.12, long], '#ffffff', 0.86)
  b.box('fixed', [0, h * (tall - 0.36), z - long * 0.36], [w * 0.8, h * 0.2, long * 0.29], GLASS)
  b.box('stripe', [0, h * 0.24, z + long * 0.12], [w * 0.95, h * 0.1, long * 0.7])
  headlamps(b, size)
  // Steps, a grille, a deflector over the screen and the lamps on it.
  for (const side of [-1, 1]) {
    b.near.box('fixed', [side * w * 0.47, h * 0.13, z + long * 0.3], [0.5, h * 0.05, long * 0.3], STEEL)
    b.near.box('fixed', [side * w * 0.45, h * (tall - 0.34), z + long * 0.06], [0.24, h * 0.16, long * 0.22], GLASS)
    b.near.box('lamp', [side * w * 0.3, h * tall - 0.1, z + long * 0.2], [w * 0.06, 0.24, 0.5], WIDTH_LAMP)
  }
  for (let i = 0; i < 4; i++) b.near.box('fixed', [0, h * (0.2 + i * 0.035), -l / 2 + 0.06], [w * 0.34, h * 0.014, 0.16], STEEL)
  return -l / 2 + long + 1
}

const chassis = (b: Builder, { width: w, height: h, length: l }: UnitSize): void => {
  b.box('fixed', [0, 0, 0], [w * 0.6, h * 0.16, l - 0.6], DARK)
}

/** The bar a trailer is drawn by, reaching to the part ahead. */
const drawbar = (b: Builder, { width: w, length: l }: UnitSize, hitch: number): void => {
  const front = -l / 2
  b.box('fixed', [0, 1.2, front - hitch / 2], [1.4, 1, hitch + 0.6], STEEL)
  // The arms that swing with it, the plate it turns on, and the lines across the gap.
  for (const side of [-1, 1]) {
    b.near.box('fixed', [side * 1.5, 1.3, front - hitch * 0.24], [0.5, 0.7, hitch * 0.56], '#94a3b8')
    b.near.box('fixed', [side * w * 0.18, 4.4, front - hitch / 2], [0.3, 0.3, hitch + 0.2], side < 0 ? '#dc2626' : '#2563eb')
  }
  b.near.box('fixed', [0, 0.9, front - 0.2], [w * 0.36, 1.7, 0.5], DARK)
}

const sidePanel = (size: UnitSize, y: number, height: number, z = 0, length = size.length * 0.6): NamePanel => ({
  side: { y: size.height * y + KEEL, z, height: size.height * height, length },
  stern: { y: size.height * 0.62 + KEEL, height: size.height * 0.24, width: size.width * 0.8 },
})

type Design = (b: Builder, size: UnitSize) => NamePanel

/** A trailer body, or the load of a rigid truck between two points along it. */
const loads = {
  ore(b: Builder, size: UnitSize, from: number, to: number, bays: number): void {
    const { width: w, height: h } = size
    const bay = (to - from) / bays
    for (let i = 0; i < bays; i++) {
      const z = from + bay * (i + 0.5)
      b.box('hull', [0, h * 0.16, z], [w, h * 0.62, bay - 1.2])
      b.box('stripe', [0, h * 0.68, z], [w, h * 0.08, bay - 1.1])
      b.ball('fixed', [0, h * 0.76, z], h * 0.24, i % 2 ? '#7c4a2d' : '#8f6b4f', bay * 0.38)
      ribs(b, size, z - bay / 2 + 1, z + bay / 2 - 1, [0.17, 0.68], bay / 5)
    }
    // A tailgate: a frame, three posts and a chute.
    const back = to - 0.6
    for (const x of [-0.27, 0, 0.27]) b.near.box('hull', [x * w, h * 0.18, back + 0.06], [w * 0.035, h * 0.48, 0.2], '#777777')
    b.near.box('hull', [0, h * 0.42, back + 0.04], [w * 0.7, h * 0.03, 0.16], '#777777')
    b.near.box('fixed', [0, h * 0.2, back + 0.1], [w * 0.24, h * 0.12, 0.24], '#0f172a')
  },
  containers(b: Builder, size: UnitSize, from: number, to: number, bays: number): void {
    const { width: w, height: h } = size
    const bay = (to - from) / bays
    const paint = ['#0e7490', '#b45309', '#475569', '#4d7c0f']
    for (let i = 0; i < bays; i++) {
      const z = from + bay * (i + 0.5)
      b.box(i === 0 ? 'hull' : 'fixed', [0, h * 0.16, z], [w, h * 0.42, bay - 0.8], paint[i % 4])
      b.box(i === 0 ? 'fixed' : 'hull', [0, h * 0.59, z], [w, h * 0.41, bay - 0.8], paint[(i + 2) % 4])
      for (const [low, high] of [[0.18, 0.55], [0.62, 0.97]] as const) {
        for (let k = 0; k < 6; k++) {
          for (const side of [-1, 1]) {
            b.near.box('fixed', [side * (w / 2 + 0.01), h * low, z + ((k + 0.5) / 6 - 0.5) * (bay - 1.6)], [0.1, h * (high - low), 0.34], '#1e293b')
          }
        }
      }
    }
    sill(b, w, h, from, to)
    // Two boxes, one on the other, each with its own pair of doors.
    doors(b, size, to - 0.4, 0.2, 0.56, 2)
    doors(b, size, to - 0.4, 0.61, 0.98, 2)
  },
  box(b: Builder, size: UnitSize, from: number, to: number): void {
    const { width: w, height: h } = size
    doors(b, size, to, 0.2, 0.93, 3)
    ribs(b, size, from + 1, to - 1, [0.32, 0.97], 6)
    b.near.box('fixed', [0, h * 0.975, (from + to) / 2], [w * 0.98, h * 0.02, to - from - 0.6], '#cbd5e1')
    b.box('hull', [0, h * 0.14, (from + to) / 2], [w, h * 0.86, to - from])
    b.box('stripe', [0, h * 0.2, (from + to) / 2], [w + 0.16, h * 0.1, to - from - 1])
  },
  tank(b: Builder, { width: w, height: h }: UnitSize, from: number, to: number, bays: number): void {
    const bay = (to - from) / bays
    const r = h * 0.42
    for (let i = 0; i < bays; i++) {
      const z = from + bay * (i + 0.5)
      b.tube('hull', [0, h * 0.58, z], w / 2, bay - 3, '#ffffff', r)
      b.tube('stripe', [0, h * 0.58, z], w / 2 + 0.06, 1.8, '#ffffff', r + 0.06)
      b.tube('fixed', [0, h * 0.58, z], w * 0.4, bay - 1, STEEL, r * 0.8)
      for (const at of [-0.36, 0.36]) b.near.tube('fixed', [0, h * 0.58, z + at * (bay - 3)], w / 2 + 0.05, 0.5, '#94a3b8', r + 0.05)
    }
    sill(b, w, h, from, to)
    // The end of a tank is a ring of bolts, a ladder and a valve chest.
    const back = to - 0.5
    b.near.tube('fixed', [0, h * 0.58, back + 0.05], w * 0.33, 0.16, '#334155', r * 0.66)
    b.near.tube('fixed', [0, h * 0.58, back + 0.1], w * 0.3, 0.16, '#94a3b8', r * 0.6)
    for (const x of [-0.05, 0.05]) b.near.box('fixed', [x * w, h * 0.2, back + 0.2], [0.24, h * 0.76, 0.2], '#e2e8f0')
    for (let i = 0; i < 6; i++) b.near.box('fixed', [0, h * (0.26 + i * 0.12), back + 0.2], [w * 0.1, 0.2, 0.2], '#e2e8f0')
    b.near.box('fixed', [w * 0.26, h * 0.2, back + 0.14], [w * 0.16, h * 0.14, 0.3], '#475569')
    // A warning diamond, square on.
    b.near.box('fixed', [-w * 0.26, h * 0.22, back + 0.16], [w * 0.11, h * 0.1, 0.12], '#fde047')
  },
} as const

const hauler =
  (load: (b: Builder, size: UnitSize, from: number, to: number) => void, cabLong = 14, panel = [0.5, 0.26]): Design =>
  (b, size) => {
    chassis(b, size)
    const from = cab(b, size, cabLong)
    const to = size.length / 2 - 0.5
    load(b, size, from, to)
    return sidePanel(size, panel[0], panel[1], (from + to) / 2, (to - from) * 0.7)
  }

/** The powered unit of a road train: all cab, with its engines showing behind. */
const tractor: Design = (b, size) => {
  const { width: w, height: h, length: l } = size
  chassis(b, size)
  const from = cab(b, size, l * 0.62, 1)
  b.box('fixed', [0, h * 0.14, (from + l / 2) / 2], [w, h * 0.3, l / 2 - from], STEEL)
  for (const x of [-1, 1]) b.tube('fixed', [x * w * 0.36, h * 0.6, l * 0.26], w * 0.08, l * 0.3, DARK)
  return sidePanel(size, 0.5, 0.2, -l * 0.18, l * 0.5)
}

const bus =
  (round: boolean): Design =>
  (b, size) => {
    const { width: w, height: h, length: l } = size
    if (round) {
      const nose = Math.min(16, l * 0.2)
      b.tube('hull', [0, h / 2, nose / 2], w / 2, l - nose, '#ffffff', h / 2)
      b.point('hull', [0, h / 2, -l / 2 + nose / 2], w / 2, nose, '#ffffff', h / 2)
      b.box('stripe', [0, h * 0.86, l * 0.4], [w * 0.06, h * 0.14, l * 0.16])
    } else {
      b.box('hull', [0, 0, l * 0.06], [w, h * 0.94, l * 0.88])
      b.box('hull', [0, 0, -l * 0.44], [w, h * 0.94, l * 0.12], '#ffffff', 0.82)
      b.box('fixed', [0, h * 0.5, -l * 0.46], [w * 0.8, h * 0.24, l * 0.06], GLASS)
      b.box('fixed', [0, h * 0.94, l * 0.1], [w * 0.5, h * 0.06, l * 0.4], STEEL)
    }
    const long = l * (round ? 0.6 : 0.74)
    const panes = Math.max(4, Math.round(long / 6))
    for (let i = 0; i < panes; i++) {
      b.box('lamp', [0, h * 0.56, l * 0.08 + ((i + 0.5) / panes - 0.5) * long], [w + 0.1, h * 0.15, (long / panes) * 0.66], WINDOW)
    }
    b.box('stripe', [0, h * 0.4, l * 0.08], [w + 0.08, h * 0.08, long])
    // A lit window across the back, over the engine.
    b.box('fixed', [0, h * 0.52, l / 2 - 0.12], [w * 0.7, h * 0.24, 0.3], GLASS)
    for (const x of [-1, 0, 1]) b.box('lamp', [x * w * 0.22, h * 0.55, l / 2 - 0.03], [w * 0.19, h * 0.17, 0.24], WINDOW)
    for (const x of [-1, 1]) {
      for (const z of [-0.24, 0.2]) b.near.box('fixed', [x * (w / 2 + 0.03), h * 0.12, z * l], [0.12, h * 0.6, 1.4], SOOT)
    }
    sill(b, w, h, -l * 0.3, l * 0.44)
    if (!round) headlamps(b, size)
    return { ...sidePanel(size, 0.24, 0.18, l * 0.08, long * 0.8), stern: { y: h * 0.84 + KEEL, height: h * 0.12, width: w * (round ? 0.5 : 0.7) } }
  }

/** Car-sized: a low wide body and a cabin drawn in at the top, with glass at the back. `sharp` is how far its nose is drawn in. */
const car =
  (sharp: number, cabin: number, fins: boolean): Design =>
  (b, size) => {
    const { width: w, height: h, length: l } = size
    b.box('fixed', [0, 0, l * 0.04], [w * 0.8, h * 0.14, l * 0.84], SOOT)
    b.box('hull', [0, h * 0.08, -l * 0.26], [w * 0.92, h * 0.46, l * 0.48], '#ffffff', sharp)
    b.box('hull', [0, h * 0.08, l * 0.23], [w * 0.92, h * 0.46, l * 0.5])
    const long = l * (cabin + 0.16)
    const tall = h * (fins ? 0.36 : 0.46)
    b.cabin('fixed', [0, h * 0.53, l * 0.1], [w * 0.8, tall, long], [0.72, long * 0.34, long * 0.26], GLASS)
    b.box('hull', [0, h * 0.53 + tall - h * 0.05, l * 0.1 + long * 0.04], [w * 0.58, h * 0.06, long * 0.42])
    b.box('stripe', [0, h * 0.14, l * 0.2], [w, h * 0.13, l * 0.34])
    if (fins) {
      for (const x of [-1, 1]) b.box('stripe', [x * w * 0.41, h * 0.5, l * 0.38], [w * 0.05, h * 0.42, l * 0.18])
      b.box('stripe', [0, h * 0.86, l * 0.41], [w * 0.86, h * 0.07, l * 0.1])
    }
    // Pillars, a shut line for the doors and handles.
    for (const x of [-1, 1]) {
      b.near.box('fixed', [x * w * 0.461, h * 0.2, l * 0.02], [0.08, h * 0.32, 0.12], SOOT)
      b.near.box('fixed', [x * w * 0.463, h * 0.44, l * 0.1], [0.1, h * 0.04, l * 0.06], '#cbd5e1')
      b.near.box('lamp', [x * w * 0.47, h * 0.3, -l * 0.3], [0.12, h * 0.05, l * 0.05], WIDTH_LAMP)
    }
    headlamps(b, size)
    return sidePanel(size, 0.34, 0.2, l * 0.2, l * 0.4)
  }

const slab: Design = (b, size) => {
  const { width: w, height: h, length: l } = size
  chassis(b, size)
  // Angled plates, a hatch every so often and a turret: nothing else looks like it.
  b.box('hull', [0, h * 0.1, -l * 0.4], [w, h * 0.7, l * 0.2], '#ffffff', 0.6)
  b.box('hull', [0, h * 0.1, l * 0.1], [w, h * 0.7, l * 0.8])
  b.box('stripe', [0, h * 0.66, l * 0.1], [w * 0.8, h * 0.18, l * 0.72])
  for (const z of [-0.2, 0.05, 0.3]) b.box('fixed', [0, h * 0.2, z * l], [w + 0.1, h * 0.4, l * 0.05], '#2f362b')
  b.tube('fixed', [0, h * 0.88, -l * 0.12], w * 0.05, l * 0.24, '#2f362b')
  b.box('fixed', [0, h * 0.82, 0], [w * 0.4, h * 0.18, l * 0.1], '#39422f')
  headlamps(b, size)
  return sidePanel(size, 0.42, 0.2, l * 0.18, l * 0.18)
}

/** Two open decks of small cars between posts. */
const carTransporter: Design = (b, size) => {
  const { width: w, height: h, length: l } = size
  chassis(b, size)
  const from = cab(b, size, 12, 0.72)
  const to = l / 2 - 0.6
  const long = to - from
  const mid = (from + to) / 2
  for (const y of [0.18, 0.57]) b.box('stripe', [0, h * y, mid], [w, h * 0.04, long])
  for (const side of [-1, 1]) {
    for (let i = 0; i < 4; i++) b.box('hull', [side * w * 0.47, h * 0.18, from + 0.8 + (i * (long - 1.6)) / 3], [w * 0.05, h * 0.62, 1.2])
    b.box('hull', [side * w * 0.47, h * 0.8, mid], [w * 0.05, h * 0.05, long])
    // The ramps, stowed up the back.
    b.box('fixed', [side * w * 0.3, h * 0.18, to - 0.2], [w * 0.1, h * 0.1, 0.8], STEEL)
  }
  const bay = long / 3
  const paints = ['#ef4444', '#facc15', '#22d3ee', '#a855f7', '#f8fafc', '#22c55e']
  for (let deck = 0; deck < 2; deck++) {
    for (let i = 0; i < 3; i++) {
      const z = from + bay * (i + 0.5)
      const y = h * (deck ? 0.61 : 0.22)
      const tone = paints[deck * 3 + i]
      b.box('fixed', [0, y + h * 0.03, z], [w * 0.74, h * 0.13, bay * 0.82], tone)
      b.cabin('fixed', [0, y + h * 0.16, z + bay * 0.06], [w * 0.62, h * 0.12, bay * 0.46], [0.74, bay * 0.1, bay * 0.08], GLASS)
      b.box('fixed', [0, y + h * 0.27, z + bay * 0.08], [w * 0.42, h * 0.025, bay * 0.22], tone)
    }
  }
  sill(b, w, h, from, to)
  // The name goes along the top rail, clear of the cars.
  return { ...sidePanel(size, 0.46, 0.16, mid, long * 0.6), stern: { y: h * 0.86 + KEEL, height: h * 0.1, width: w * 0.62 } }
}

/** A short truck under an open bin that flares to the top, heaped. */
const tipper: Design = (b, size) => {
  const { width: w, height: h, length: l } = size
  chassis(b, size)
  const from = cab(b, size, 13, 0.88)
  const to = l / 2 - 0.5
  const long = to - from - 4
  const mid = (from + to) / 2
  b.cabin('hull', [0, h * 0.26, mid], [w * 0.64, h * 0.52, long], [1.52, -1.8, -1.8])
  b.box('stripe', [0, h * 0.77, mid], [w, h * 0.07, long + 3.8])
  b.box('fixed', [0, h * 0.16, mid], [w * 0.5, h * 0.1, long], STEEL)
  b.ball('fixed', [0, h * 0.77, mid], h * 0.23, '#8a5a38', long * 0.4)
  // The ram that tips it, and its mud flaps.
  b.box('fixed', [0, h * 0.16, from + 0.4], [w * 0.16, h * 0.66, 1], '#cbd5e1')
  for (const side of [-1, 1]) b.box('fixed', [side * w * 0.4, 0.2, to - 0.6], [w * 0.16, h * 0.2, 0.5], SOOT)
  sill(b, w, h, from, to)
  b.near.box('hull', [0, h * 0.5, mid + long / 2 + 1], [w * 0.6, h * 0.04, 0.3], '#777777')
  return sidePanel(size, 0.55, 0.2, mid, long * 0.7)
}

/** Two tanks side by side: two circles from behind. */
const twinTanker: Design = (b, size) => {
  const { width: w, height: h, length: l } = size
  chassis(b, size)
  const from = cab(b, size, 15, 0.82)
  const to = l / 2 - 0.5
  const long = to - from
  const mid = (from + to) / 2
  const r = w * 0.245
  for (const side of [-1, 1]) {
    const x = side * w * 0.25
    b.tube('hull', [x, h * 0.55, mid], r, long - 1, '#ffffff', h * 0.3)
    for (const z of [0.18, 0.5, 0.82]) b.tube('stripe', [x, h * 0.55, from + long * z], r + 0.08, 2.4, '#ffffff', h * 0.3 + 0.08)
    b.tube('fixed', [x, h * 0.55, to - 0.4], r * 0.62, 0.5, '#334155', h * 0.19)
    b.near.tube('fixed', [x, h * 0.55, to - 0.1], r * 0.4, 0.2, '#cbd5e1', h * 0.12)
    // A rail along the top of each.
    b.box('fixed', [side * w * 0.1, h * 0.82, mid], [0.5, h * 0.18, long * 0.8], STEEL)
  }
  b.box('fixed', [0, h * 0.16, mid], [w * 0.3, h * 0.3, long - 2], DARK)
  sill(b, w * 0.98, h, from, to)
  return { ...sidePanel(size, 0.55, 0.2, mid, long * 0.6), stern: { y: h * 0.2 + KEEL, height: h * 0.12, width: w * 0.5 } }
}

/** Great open-ended pipes, three with two nested on them, between stakes. */
const pipeCarrier: Design = (b, size) => {
  const { width: w, height: h, length: l } = size
  chassis(b, size)
  const from = cab(b, size, 16, 0.86)
  const to = l / 2 - 0.4
  const long = to - from
  const mid = (from + to) / 2
  b.box('hull', [0, h * 0.14, mid], [w, h * 0.08, long])
  const r = w * 0.155
  const stack: [number, number][] = [[-2, 0], [0, 0], [2, 0], [-1, 1], [1, 1]]
  for (const [across, up] of stack) {
    const x = across * r * 1.02
    const y = h * 0.22 + r + up * r * 1.74
    b.tube('fixed', [x, y, mid], r, long - 2, up ? '#9ca3af' : '#b08968')
    b.tube('fixed', [x, y, to - 0.9], r * 0.68, 0.4, SOOT)
  }
  for (const side of [-1, 1]) {
    for (let i = 0; i < 4; i++) b.box('stripe', [side * w * 0.485, h * 0.2, from + 2 + (i * (long - 5)) / 3], [w * 0.04, h * 0.62, 1.4])
  }
  sill(b, w, h, from, to)
  return { ...sidePanel(size, 0.18, 0.12, mid, long * 0.5), stern: { y: h * 0.17 + KEEL, height: h * 0.1, width: w * 0.5 } }
}

/** A bonnet out in front, a tall sleeper cab and two stacks. */
const longNose: Design = (b, size) => {
  const { width: w, height: h, length: l } = size
  chassis(b, size)
  const front = -l / 2
  b.box('hull', [0, h * 0.14, front + 7.5], [w * 0.62, h * 0.34, 13], '#ffffff', 0.9)
  b.box('stripe', [0, h * 0.48, front + 8], [w * 0.14, h * 0.035, 11])
  b.box('fixed', [0, h * 0.16, front + 0.9], [w * 0.4, h * 0.3, 0.4], '#cbd5e1')
  for (const side of [-1, 1]) {
    b.box('stripe', [side * w * 0.4, h * 0.14, front + 6], [w * 0.19, h * 0.2, 7])
    b.box('fixed', [side * w * 0.42, h * 0.3, front + 25], [w * 0.07, h * 0.7, 1.4], '#cbd5e1')
  }
  b.box('hull', [0, h * 0.14, front + 19], [w * 0.88, h * 0.76, 10])
  b.box('hull', [0, h * 0.9, front + 20], [w * 0.7, h * 0.08, 7])
  b.box('fixed', [0, h * 0.58, front + 13.9], [w * 0.76, h * 0.22, 0.4], GLASS)
  b.box('stripe', [0, h * 0.36, front + 19], [w * 0.9, h * 0.08, 10.2])
  b.box('fixed', [0, h * 0.14, l / 2 - 5], [w, h * 0.2, 9], STEEL)
  for (let i = 0; i < 4; i++) b.near.box('fixed', [0, h * (0.2 + i * 0.06), front + 0.6], [w * 0.36, h * 0.018, 0.2], DARK)
  headlamps(b, size)
  return sidePanel(size, 0.58, 0.18, front + 19, 8)
}

/** A soft-sided body under a rounded roof, strapped down. */
const curtainSider: Design = (b, size) => {
  const { width: w, height: h, length: l } = size
  chassis(b, size)
  const from = cab(b, size, 13, 0.8)
  const to = l / 2 - 0.5
  const long = to - from
  const mid = (from + to) / 2
  b.box('hull', [0, h * 0.14, mid], [w, h * 0.68, long])
  b.tube('stripe', [0, h * 0.8, mid], w / 2, long, '#ffffff', h * 0.2)
  for (let i = 0; i < 6; i++) {
    const z = from + ((i + 0.5) / 6) * long
    for (const side of [-1, 1]) b.box('fixed', [side * (w / 2 + 0.01), h * 0.16, z], [0.14, h * 0.62, 0.9], DARK)
  }
  b.box('fixed', [0, h * 0.34, to - 0.1], [w * 0.08, h * 0.44, 0.3], DARK)
  doors(b, size, to, 0.2, 0.78, 2)
  return sidePanel(size, 0.48, 0.24, mid, long * 0.7)
}

/** A snub cab and a tall square box, for town. */
const cityTruck: Design = (b, size) => {
  const { width: w, height: h, length: l } = size
  chassis(b, size)
  const from = cab(b, size, 6.5, 0.7)
  const to = l / 2 - 0.3
  const mid = (from + to) / 2
  b.box('hull', [0, h * 0.2, mid], [w, h * 0.8, to - from])
  b.box('stripe', [0, h * 0.46, mid], [w + 0.14, h * 0.14, to - from - 0.8])
  // A roller door.
  b.box('fixed', [0, h * 0.24, to + 0.05], [w * 0.7, h * 0.66, 0.14], '#94a3b8')
  for (let i = 1; i < 6; i++) b.near.box('fixed', [0, h * (0.24 + i * 0.11), to + 0.14], [w * 0.7, h * 0.012, 0.08], '#475569')
  sill(b, w, h, from, to)
  return sidePanel(size, 0.74, 0.2, mid, (to - from) * 0.8)
}

/** A bonnet, a small cab and an open bed with a load strapped in it. */
const pickup: Design = (b, size) => {
  const { width: w, height: h, length: l } = size
  b.box('fixed', [0, 0, 0], [w * 0.7, h * 0.18, l - 0.6], SOOT)
  b.box('hull', [0, h * 0.14, -l * 0.34], [w * 0.92, h * 0.38, l * 0.31], '#ffffff', 0.8)
  b.cabin('hull', [0, h * 0.14, -l * 0.07], [w * 0.94, h * 0.84, l * 0.25], [0.8, l * 0.07, 0.2])
  b.box('fixed', [0, h * 0.58, -l * 0.07], [w * 0.84, h * 0.24, l * 0.15], GLASS)
  b.box('hull', [0, h * 0.14, l * 0.27], [w, h * 0.14, l * 0.45])
  for (const side of [-1, 1]) b.box('hull', [side * w * 0.47, h * 0.28, l * 0.27], [w * 0.07, h * 0.3, l * 0.45])
  b.box('stripe', [0, h * 0.28, l * 0.485], [w * 0.9, h * 0.22, l * 0.02])
  b.box('stripe', [0, h * 0.2, -l * 0.14], [w + 0.1, h * 0.1, l * 0.4])
  b.box('fixed', [-w * 0.14, h * 0.28, l * 0.22], [w * 0.42, h * 0.38, l * 0.18], '#a16207')
  b.box('fixed', [w * 0.2, h * 0.28, l * 0.36], [w * 0.28, h * 0.26, l * 0.12], '#0f766e')
  headlamps(b, size)
  return { ...sidePanel(size, 0.4, 0.14, -l * 0.07, l * 0.2), stern: { y: h * 0.19 + KEEL, height: h * 0.14, width: w * 0.5 } }
}

/** One seat under a bubble, on a little egg of a hull with stubby fins. */
const spaceCar: Design = (b, size) => {
  const { width: w, height: h, length: l } = size
  b.tube('hull', [0, h * 0.32, l * 0.08], w * 0.36, l * 0.62, '#ffffff', h * 0.24)
  b.point('hull', [0, h * 0.32, -l * 0.36], w * 0.36, l * 0.27, '#ffffff', h * 0.24)
  b.ball('fixed', [0, h * 0.62, -l * 0.04], w * 0.3, '#a5e8ff', l * 0.22)
  // The pilot's helmet, just showing through the top of the bubble.
  b.ball('fixed', [0, h * 0.86, l * 0.02], w * 0.11, '#f8fafc')
  // A headrest fairing running back into a small fin.
  b.cabin('stripe', [0, h * 0.5, l * 0.25], [w * 0.34, h * 0.24, l * 0.32], [0.5, l * 0.1, l * 0.04])
  b.box('stripe', [0, h * 0.64, l * 0.38], [w * 0.06, h * 0.22, l * 0.12])
  for (const side of [-1, 1]) {
    b.box('stripe', [side * w * 0.42, h * 0.2, l * 0.2], [w * 0.16, h * 0.12, l * 0.34])
    b.box('fixed', [side * w * 0.3, h * 0.06, l * 0.3], [w * 0.16, h * 0.2, l * 0.2], SOOT)
  }
  b.box('fixed', [0, 0, l * 0.08], [w * 0.3, h * 0.12, l * 0.5], SOOT)
  for (const side of [-1, 1]) b.box('lamp', [side * w * 0.14, h * 0.24, -l * 0.36], [w * 0.14, h * 0.1, 0.5], HEAD)
  return { ...sidePanel(size, 0.34, 0.14, l * 0.1, l * 0.35), stern: { y: h * 0.2 + KEEL, height: h * 0.12, width: w * 0.36 } }
}

/** A rider lying along a spine between two standing rings, with nothing round them. */
const spaceBike: Design = (b, size) => {
  const { width: w, height: h, length: l } = size
  // The rings it rides on: what makes it a bike from the side.
  for (const z of [-l * 0.29, l * 0.27]) {
    b.disc('fixed', [0, h * 0.3, z], h * 0.3, w * 0.24, SOOT)
    b.disc('lamp', [0, h * 0.3, z], h * 0.19, w * 0.25, '#38bdf8')
    b.disc('fixed', [0, h * 0.3, z], h * 0.12, w * 0.27, SOOT)
  }
  b.box('hull', [0, h * 0.34, 0], [w * 0.26, h * 0.16, l * 0.56])
  // A fairing over the front ring, its screen, and the bars either side.
  b.cabin('hull', [0, h * 0.4, -l * 0.3], [w * 0.5, h * 0.32, l * 0.34], [0.5, l * 0.12, l * 0.02])
  b.cabin('fixed', [0, h * 0.7, -l * 0.2], [w * 0.3, h * 0.14, l * 0.12], [0.5, l * 0.07, 0], '#a5e8ff')
  b.box('hull', [0, h * 0.42, -l * 0.46], [w * 0.36, h * 0.14, l * 0.06])
  b.box('fixed', [0, h * 0.64, -l * 0.16], [w * 0.94, h * 0.04, l * 0.04], STEEL)
  // The tail, kicked up, over the pipe the engine blows from.
  b.box('stripe', [0, h * 0.5, l * 0.32], [w * 0.36, h * 0.14, l * 0.32])
  b.tube('fixed', [0, h * 0.27, l * 0.42], w * 0.18, l * 0.14, SOOT, h * 0.13)
  for (const side of [-1, 1]) {
    b.box('stripe', [side * w * 0.3, h * 0.16, l * 0.02], [w * 0.2, h * 0.14, l * 0.3])
    b.box('fixed', [side * w * 0.45, h * 0.61, -l * 0.14], [w * 0.1, h * 0.09, l * 0.07], SOOT)
    // Legs, and arms to the bars.
    b.box('fixed', [side * w * 0.24, h * 0.3, l * 0.08], [w * 0.14, h * 0.24, l * 0.12], '#334155')
    b.box('fixed', [side * w * 0.32, h * 0.62, -l * 0.06], [w * 0.12, h * 0.1, l * 0.2], '#334155')
  }
  b.cabin('fixed', [0, h * 0.54, l * 0.07], [w * 0.46, h * 0.28, l * 0.26], [0.8, l * -0.05, l * 0.08], '#334155')
  b.ball('stripe', [0, h * 0.88, -l * 0.02], h * 0.12, '#ffffff', h * 0.14, 8)
  b.ball('fixed', [0, h * 0.88, -l * 0.045], h * 0.095, GLASS, h * 0.12, 8)
  b.box('lamp', [0, h * 0.44, -l / 2 + 0.06], [w * 0.26, h * 0.1, 0.12], HEAD)
  // No side to put a name on.
  return { side: { y: h * 0.42 + KEEL, z: 0, height: 0, length: 0 }, stern: { y: h * 0.42 + KEEL, height: h * 0.05, width: w * 0.24 } }
}

/** A blade: a nose down on the road, shoulders over the back, two stripes from end to end. */
const sportsCar: Design = (b, size) => {
  const { width: w, height: h, length: l } = size
  b.box('fixed', [0, 0, l * 0.02], [w * 0.86, h * 0.16, l * 0.9], SOOT)
  b.box('hull', [0, h * 0.1, -l * 0.27], [w * 0.98, h * 0.52, l * 0.46], '#ffffff', 0.62)
  b.box('hull', [0, h * 0.1, l * 0.22], [w * 0.98, h * 0.52, l * 0.52])
  // Haunches, open at the front for air.
  for (const side of [-1, 1]) {
    b.box('hull', [side * w * 0.4, h * 0.56, l * 0.26], [w * 0.18, h * 0.16, l * 0.4], '#ffffff', 0.5)
    b.box('fixed', [side * w * 0.485, h * 0.22, l * 0.02], [w * 0.05, h * 0.28, l * 0.13], SOOT)
    b.box('stripe', [side * w * 0.09, h * 0.6, l * 0.36], [w * 0.08, h * 0.05, l * 0.22])
    b.box('stripe', [side * w * 0.09, h * 0.94, l * 0.08], [w * 0.08, h * 0.06, l * 0.1])
    b.box('lamp', [side * w * 0.27, h * 0.24, -l / 2 + 0.06], [w * 0.14, h * 0.08, 0.3], HEAD)
    b.near.box('fixed', [side * w * 0.493, h * 0.16, l * 0.12], [0.06, h * 0.4, 0.1], SOOT)
    b.near.box('fixed', [side * w * 0.3, h * 0.12, l / 2 - 0.02], [w * 0.03, h * 0.16, 0.2], SOOT)
  }
  b.cabin('fixed', [0, h * 0.6, l * 0.06], [w * 0.7, h * 0.36, l * 0.46], [0.6, l * 0.2, l * 0.14], GLASS)
  b.box('hull', [0, h * 0.94, l * 0.08], [w * 0.4, h * 0.04, l * 0.1])
  for (let i = 0; i < 4; i++) b.near.box('fixed', [0, h * 0.63, l * (0.33 + i * 0.035)], [w * 0.44, h * 0.03, l * 0.014], SOOT)
  b.near.box('fixed', [0, h * 0.06, l / 2 - 0.1], [w * 0.8, h * 0.08, 0.3], SOOT)
  return { ...sidePanel(size, 0.4, 0.18, l * 0.28, l * 0.3), stern: { y: h * 0.36 + KEEL, height: h * 0.09, width: w * 0.3 } }
}

/** A needle slung between four pods, with a wing on its tail and another on its nose. */
const racer: Design = (b, size) => {
  const { width: w, height: h, length: l } = size
  b.point('hull', [0, h * 0.3, -l * 0.3], w * 0.13, l * 0.4, '#ffffff', h * 0.16)
  b.tube('hull', [0, h * 0.34, l * 0.14], w * 0.15, l * 0.5, '#ffffff', h * 0.2)
  b.tube('fixed', [0, h * 0.34, l * 0.44], w * 0.12, l * 0.11, SOOT, h * 0.18)
  // Side tanks, the pilot between them, and the scoop behind.
  for (const side of [-1, 1]) {
    b.box('stripe', [side * w * 0.2, h * 0.12, l * 0.1], [w * 0.16, h * 0.26, l * 0.3], '#ffffff', 0.8)
    for (const [z, r] of [[-l * 0.29, 0.25], [l * 0.31, 0.31]] as const) {
      b.disc('fixed', [side * w * 0.42, h * r, z], h * r, w * 0.14, SOOT)
      b.disc('stripe', [side * w * 0.425, h * r, z], h * r * 0.5, w * 0.146)
      b.box('fixed', [side * w * 0.24, h * r, z], [w * 0.26, h * 0.05, l * 0.03], STEEL)
    }
    b.box('stripe', [side * w * 0.485, h * 0.52, l * 0.44], [w * 0.03, h * 0.48, l * 0.11])
    b.box('lamp', [side * w * 0.3, h * 0.15, -l / 2 + 0.1], [w * 0.1, h * 0.08, 0.3], '#fde68a')
  }
  b.ball('fixed', [0, h * 0.54, -l * 0.03], h * 0.13, '#a5e8ff', l * 0.06, 8)
  b.ball('stripe', [0, h * 0.62, l * 0.01], h * 0.1, '#ffffff', h * 0.1, 8)
  b.cabin('hull', [0, h * 0.5, l * 0.16], [w * 0.13, h * 0.28, l * 0.26], [0.6, l * 0.04, l * 0.16])
  b.box('stripe', [0, h * 0.06, -l * 0.46], [w * 0.92, h * 0.05, l * 0.07])
  b.box('stripe', [0, h * 0.92, l * 0.44], [w * 0.97, h * 0.07, l * 0.1])
  b.box('fixed', [0, h * 0.5, l * 0.45], [w * 0.05, h * 0.42, l * 0.05], SOOT)
  b.near.box('fixed', [0, h * 0.8, l * 0.46], [w * 0.92, h * 0.03, l * 0.04], SOOT)
  for (let i = 0; i < 3; i++) b.near.box('fixed', [0, h * 0.52, l * (0.26 + i * 0.03)], [w * 0.2, h * 0.02, l * 0.012], SOOT)
  return { side: { y: h * 0.25 + KEEL, z: l * 0.1, height: 0, length: 0 }, stern: { y: h * 0.955 + KEEL, height: h * 0.06, width: w * 0.5 } }
}

/** One smooth box from its raked screen to its tail, with arrows down its sides and a lit sign on the roof. */
const expressVan: Design = (b, size) => {
  const { width: w, height: h, length: l } = size
  b.box('fixed', [0, 0, 0], [w * 0.8, h * 0.1, l - 0.6], SOOT)
  b.box('hull', [0, h * 0.06, l * 0.14], [w * 0.98, h * 0.84, l * 0.7])
  // The screen carries on the line of the bonnet.
  b.box('hull', [0, h * 0.06, -l * 0.35], [w * 0.98, h * 0.34, l * 0.29], '#ffffff', 0.8)
  b.cabin('fixed', [0, h * 0.38, -l * 0.28], [w * 0.92, h * 0.5, l * 0.32], [0.86, l * 0.2, 0], GLASS)
  b.box('hull', [0, h * 0.87, -l * 0.12], [w * 0.78, h * 0.035, l * 0.18])
  // The sign: a fin of light that shows over anything it is behind.
  b.box('stripe', [0, h * 0.9, l * 0.02], [w * 0.6, h * 0.1, l * 0.12], '#ffffff', 0.8)
  b.box('lamp', [0, h * 0.915, l * 0.02 - l * 0.062], [w * 0.4, h * 0.05, 0.12], '#fde68a')
  b.box('stripe', [0, h * 0.08, l * 0.14], [w + 0.04, h * 0.1, l * 0.69])
  for (const side of [-1, 1]) {
    for (let i = 0; i < 3; i++) {
      const z = -l * 0.08 + i * l * 0.06
      b.box('stripe', [side * w * 0.492, h * 0.24, z], [w * 0.02, h * 0.2, l * 0.03])
      b.box('stripe', [side * w * 0.492, h * 0.44, z + l * 0.022], [w * 0.02, h * 0.2, l * 0.03])
      b.box('stripe', [side * w * 0.492, h * 0.64, z + l * 0.044], [w * 0.02, h * 0.16, l * 0.03])
    }
    b.box('lamp', [side * w * 0.36, h * 0.24, -l / 2 + 0.06], [w * 0.13, h * 0.12, 0.3], HEAD)
    b.near.box('fixed', [side * w * 0.02, h * 0.18, l / 2 - 0.02], [0.1, h * 0.66, 0.12], SOOT)
    b.near.box('fixed', [side * w * 0.08, h * 0.46, l / 2 + 0.02], [0.24, h * 0.06, 0.16], '#cbd5e1')
    b.near.box('fixed', [side * w * 0.493, h * 0.14, -l * 0.2], [0.08, h * 0.46, 0.12], SOOT)
  }
  b.box('fixed', [0, h * 0.62, l / 2 - 0.1], [w * 0.62, h * 0.16, 0.2], GLASS)
  b.box('fixed', [0, h * 0.9, l * 0.46], [w * 0.5, h * 0.1, l * 0.05], SOOT)
  return { ...sidePanel(size, 0.46, 0.26, l * 0.3, l * 0.32), stern: { y: h * 0.32 + KEEL, height: h * 0.16, width: w * 0.66 } }
}

const DESIGNS: Record<VehicleModelId, Design> = {
  'car-transporter': carTransporter,
  tipper,
  'twin-tanker': twinTanker,
  'pipe-carrier': pipeCarrier,
  'long-nose': longNose,
  'curtain-sider': curtainSider,
  'city-truck': cityTruck,
  pickup,
  'space-car': spaceCar,
  'space-bike': spaceBike,
  'sports-car': sportsCar,
  racer,
  'express-van': expressVan,
  runabout: car(0.7, 0.42, false),
  coupe: car(0.5, 0.36, true),
  shuttle: (b, size) => {
    const { width: w, height: h, length: l } = size
    // A people carrier: a car's shoulders, with a tall glazed cabin on them.
    b.box('fixed', [0, 0, l * 0.04], [w * 0.8, h * 0.12, l * 0.86], SOOT)
    b.box('hull', [0, h * 0.07, l * 0.12], [w, h * 0.45, l * 0.75])
    b.box('hull', [0, h * 0.07, -l * 0.37], [w, h * 0.45, l * 0.25], '#ffffff', 0.72)
    b.cabin('fixed', [0, h * 0.52, l * 0.08], [w * 0.92, h * 0.4, l * 0.8], [0.8, l * 0.2, l * 0.07], GLASS)
    b.box('hull', [0, h * 0.91, l * 0.13], [w * 0.74, h * 0.06, l * 0.52])
    for (const z of [-0.1, 0.1, 0.3]) b.box('lamp', [0, h * 0.58, z * l], [w * 0.92, h * 0.14, l * 0.13], WINDOW)
    b.box('stripe', [0, h * 0.3, l * 0.12], [w + 0.1, h * 0.09, l * 0.7])
    for (const x of [-1, 1]) {
      b.near.box('fixed', [x * w * 0.501, h * 0.1, l * 0.02], [0.08, h * 0.4, 0.14], SOOT)
      b.near.box('fixed', [x * w * 0.501, h * 0.1, l * 0.22], [0.08, h * 0.4, 0.14], SOOT)
      b.near.box('fixed', [x * w * 0.42, h * 0.94, l * 0.13], [0.2, h * 0.04, l * 0.44], '#cbd5e1')
    }
    headlamps(b, size)
    return { ...sidePanel(size, 0.2, 0.14, l * 0.12, l * 0.5), stern: { y: h * 0.62 + KEEL, height: h * 0.16, width: w * 0.5 } }
  },
  courier: (b, size) => {
    const { width: w, height: h, length: l } = size
    b.point('hull', [0, h * 0.4, -l * 0.3], w * 0.3, l * 0.4, '#ffffff', h * 0.34)
    b.box('hull', [0, h * 0.08, l * 0.16], [w * 0.6, h * 0.64, l * 0.56])
    b.box('stripe', [0, h * 0.3, l * 0.28], [w, h * 0.08, l * 0.3])
    b.box('stripe', [0, h * 0.7, l * 0.36], [w * 0.05, h * 0.3, l * 0.2])
    b.box('fixed', [0, h * 0.56, -l * 0.2], [w * 0.3, h * 0.22, l * 0.14], GLASS)
    for (const x of [-1, 1]) {
      b.box('fixed', [x * w * 0.4, h * 0.2, l * 0.4], [w * 0.14, h * 0.28, l * 0.2], SOOT)
      b.near.box('lamp', [x * w * 0.49, h * 0.32, l * 0.2], [0.2, 0.3, 0.8], WIDTH_LAMP)
    }
    return sidePanel(size, 0.52, 0.24, l * 0.16, l * 0.5)
  },
  'patrol-cruiser': car(0.55, 0.34, true),
  van: (b, size) => {
    const { width: w, height: h, length: l } = size
    b.box('hull', [0, 0, l * 0.12], [w, h, l * 0.76])
    b.box('hull', [0, 0, -l * 0.38], [w, h * 0.86, l * 0.24], '#ffffff', 0.72)
    b.box('fixed', [0, h * 0.46, -l * 0.36], [w * 0.84, h * 0.26, l * 0.18], GLASS)
    b.box('stripe', [0, h * 0.16, l * 0.12], [w + 0.1, h * 0.14, l * 0.74])
    // A pair of doors with a window in each.
    for (const x of [-1, 1]) b.box('fixed', [x * w * 0.2, h * 0.76, l / 2 - 0.03], [w * 0.3, h * 0.14, 0.14], GLASS)
    b.near.box('fixed', [0, h * 0.12, l / 2 + 0.01], [0.14, h * 0.82, 0.12], SOOT)
    for (const x of [-1, 1]) {
      b.near.box('fixed', [x * w * 0.46, h * 0.12, l / 2 + 0.01], [0.14, h * 0.82, 0.12], SOOT)
      b.near.box('fixed', [x * w * 0.05, h * 0.44, l / 2 + 0.03], [0.16, h * 0.08, 0.2], '#cbd5e1')
      b.near.box('fixed', [x * w * 0.501, h * 0.32, -l * 0.18], [0.08, h * 0.6, 0.14], SOOT)
      b.near.box('fixed', [x * w * 0.501, h * 0.32, l * 0.06], [0.08, h * 0.6, 0.14], SOOT)
    }
    headlamps(b, size)
    return sidePanel(size, 0.6, 0.28, l * 0.14, l * 0.64)
  },
  'box-hauler': hauler(loads.box, 14, [0.62, 0.28]),
  reefer: hauler((b, size, from, to) => {
    const { width: w, height: h } = size
    loads.box(b, size, from, to)
    // Ribs and a cooler on the front wall.
    for (let z = from + 6; z < to - 2; z += 8) b.box('stripe', [0, h * 0.32, z], [w + 0.1, h * 0.06, 5])
    b.box('fixed', [0, h * 0.5, from - 1], [w * 0.6, h * 0.36, 2], '#cbd5e1')
  }, 14, [0.66, 0.24]),
  'container-rig': tractor,
  flatbed: hauler((b, size, from, to) => {
    const { width: w, height: h } = size
    const long = to - from
    b.box('hull', [0, h * 0.16, (from + to) / 2], [w, h * 0.14, long])
    b.box('stripe', [0, h * 0.18, (from + to) / 2], [w + 0.1, h * 0.06, long])
    // Two machines, chained down.
    for (const [at, tone] of [[0.24, '#ca8a04'], [0.7, '#0f766e']] as const) {
      const z = from + long * at
      b.box('fixed', [0, h * 0.3, z], [w * 0.62, h * 0.4, long * 0.22], tone)
      b.box('fixed', [w * 0.1, h * 0.7, z - long * 0.04], [w * 0.3, h * 0.28, long * 0.1], tone)
      b.box('fixed', [0, h * 0.3, z], [w * 0.8, h * 0.14, long * 0.26], DARK)
    }
  }, 13, [0.21, 0.13]),
  'rescue-tender': hauler((b, size, from, to) => {
    const { width: w, height: h } = size
    const long = to - from
    b.box('hull', [0, h * 0.14, (from + to) / 2], [w, h * 0.66, long])
    b.box('stripe', [0, h * 0.34, (from + to) / 2], [w + 0.1, h * 0.16, long])
    b.box('fixed', [0, h * 0.86, (from + to) / 2], [w * 0.2, h * 0.08, long * 0.9], '#cbd5e1')
    b.box('fixed', [0, h * 0.8, to - 3], [w * 0.4, h * 0.1, 4], STEEL)
  }, 11, [0.64, 0.2]),
  'convoy-carrier': hauler((b, size, from, to) => {
    const { width: w, height: h } = size
    b.box('hull', [0, h * 0.14, (from + to) / 2], [w, h * 0.4, to - from])
    const bows = 6
    const bay = (to - from) / bows
    for (let i = 0; i < bows; i++) b.box('stripe', [0, h * 0.54, from + bay * (i + 0.5)], [w * 0.92, h * (i % 2 ? 0.4 : 0.46), bay])
  }, 13, [0.34, 0.2]),
  'bulk-carrier': hauler((b, size, from, to) => loads.ore(b, size, from, to, 4), 17, [0.44, 0.3]),
  'ore-train': tractor,
  'ore-double': tractor,
  tanker: hauler((b, size, from, to) => loads.tank(b, size, from, to, 3), 16, [0.58, 0.26]),
  'gas-train': tractor,
  'oversize-load': hauler((b, size, from, to) => {
    const { width: w, height: h } = size
    const long = to - from
    b.box('fixed', [0, h * 0.1, (from + to) / 2], [w * 0.8, h * 0.12, long], STEEL)
    // One great drum, wider than its trailer, and a striped board to say so.
    b.tube('fixed', [0, h * 0.6, (from + to) / 2], w / 2, long * 0.62, '#a8a29e', h * 0.4)
    for (const z of [0.24, 0.5, 0.76]) b.tube('stripe', [0, h * 0.6, from + long * z], w / 2, 3, '#ffffff', h * 0.4)
    for (let i = 0; i < 6; i++) b.box('fixed', [(i - 2.5) * (w / 6), h * 0.14, to - 0.4], [w / 6, h * 0.16, 0.8], i % 2 ? DARK : '#fbbf24')
  }, 16, [0.6, 0.2]),
  'maintenance-rig': hauler((b, size, from, to) => {
    const { width: w, height: h } = size
    const long = to - from
    b.box('hull', [0, h * 0.14, (from + to) / 2], [w, h * 0.34, long])
    for (let i = 0; i < 6; i++) b.box('fixed', [(i - 2.5) * (w / 6), h * 0.2, to - 0.1], [w / 6, h * 0.24, 0.6], i % 2 ? '#111827' : '#fde047')
    // A crane laid down for the road.
    b.box('fixed', [0, h * 0.48, from + 4], [w * 0.34, h * 0.4, 5], DARK)
    b.box('stripe', [0, h * 0.8, (from + to) / 2], [w * 0.14, h * 0.14, long * 0.86])
  }, 13, [0.34, 0.2]),
  'armoured-transport': slab,
  liner: bus(true),
  coach: bus(false),
  'commuter-bus': bus(false),
  yacht: (b, size) => {
    const { width: w, height: h, length: l } = size
    b.point('hull', [0, h * 0.34, -l * 0.26], w * 0.42, l * 0.48, '#ffffff', h * 0.32)
    b.tube('hull', [0, h * 0.34, l * 0.22], w * 0.42, l * 0.52, '#ffffff', h * 0.32)
    b.box('fixed', [0, h * 0.54, -l * 0.02], [w * 0.44, h * 0.2, l * 0.34], GLASS, 0.6)
    b.box('stripe', [0, h * 0.3, l * 0.16], [w, h * 0.06, l * 0.34], '#ffffff', 0.7)
    b.box('stripe', [0, h * 0.62, l * 0.38], [w * 0.05, h * 0.38, l * 0.16])
    b.box('lamp', [0, h * 0.36, 0], [w * 0.86, h * 0.05, l * 0.3], '#fde68a')
    return sidePanel(size, 0.44, 0.16, l * 0.24, l * 0.3)
  },
  tug: (b, size) => {
    const { width: w, height: h, length: l } = size
    b.box('hull', [0, 0, l * 0.06], [w * 0.9, h * 0.6, l * 0.84])
    b.box('fixed', [0, h * 0.1, -l / 2 + 1.5], [w, h * 0.4, 3], '#0f172a')
    b.box('hull', [0, h * 0.6, -l * 0.08], [w * 0.5, h * 0.4, l * 0.3])
    b.box('fixed', [0, h * 0.7, -l * 0.1], [w * 0.52, h * 0.16, l * 0.28], GLASS)
    b.box('stripe', [0, h * 0.34, l * 0.06], [w * 0.92, h * 0.12, l * 0.8])
    for (const x of [-1, 1]) b.tube('fixed', [x * w * 0.36, h * 0.6, l * 0.28], w * 0.12, l * 0.3, STEEL)
    return sidePanel(size, 0.2, 0.2, l * 0.1, l * 0.5)
  },
  'pilot-boat': car(0.6, 0.5, false),
}

const LIGHT: ReadonlySet<VehicleModelId> = new Set(['runabout', 'coupe', 'shuttle', 'courier', 'patrol-cruiser', 'van', 'yacht', 'pilot-boat', 'pickup', 'space-car'])
/** How high the back of it is, as a share of its height, for those that are not built up to the top there. */
const LOW_BACK: Partial<Record<VehicleModelId, number>> = {
  flatbed: 0.3, 'rescue-tender': 0.8, 'bulk-carrier': 0.76, tanker: 0.2, 'oversize-load': 0.3, 'maintenance-rig': 0.48, 'armoured-transport': 0.8, tug: 0.6,
  'car-transporter': 0.62, tipper: 0.8, 'twin-tanker': 0.2, 'pipe-carrier': 0.2, 'curtain-sider': 0.84,
}
const COACHES: ReadonlySet<VehicleModelId> = new Set(['liner', 'coach', 'commuter-bus'])

/** Headlights as shares of its width and height: one, a wide low pair, a close pair, a high pair. */
const HEADS: Readonly<Record<SmallFast, { at: readonly [number, number][]; beam: string }>> = {
  'space-bike': { at: [[0, 0.49]], beam: '#eaf4ff' },
  'sports-car': { at: [[-0.27, 0.28], [0.27, 0.28]], beam: '#cfe6ff' },
  racer: { at: [[-0.3, 0.19], [0.3, 0.19]], beam: '#ffe9a8' },
  'express-van': { at: [[-0.36, 0.3], [0.36, 0.3]], beam: '#ffffff' },
}
const HEADS_OF_REST = { at: [[-0.3, 0.225], [0.3, 0.225]], beam: '#fff4dc' } as const

/** One part of a design: 0 is what drives it, 1 and on what it pulls. Trailers of one design are all alike. */
export function buildUnit(id: VehicleModelId, trailer: boolean): UnitShape {
  const { body, trailers, hitch, cargo, maker } = VEHICLE_MODELS[id]
  const size = trailer ? trailers[0] : body
  const b = new Builder()
  let panel: NamePanel
  if (trailer) {
    const [from, to] = [-size.length / 2 + 0.3, size.length / 2 - 0.4]
    chassis(b, size)
    drawbar(b, size, hitch)
    if (cargo === 'ore') loads.ore(b, size, from, to, 2)
    else if (cargo === 'gas') loads.tank(b, size, from, to, 1)
    else if (cargo === 'produce') loads.box(b, size, from, to)
    else loads.containers(b, size, from, to, 3)
    panel = sidePanel(size, cargo === 'gas' ? 0.58 : cargo === 'produce' ? 0.62 : 0.46, 0.26, 0, size.length * 0.7)
  } else {
    panel = DESIGNS[id](b, size)
  }
  const small = isSmallFast(id)
  const kind: Stern = small ? 'bare' : LIGHT.has(id) ? 'light' : COACHES.has(id) ? 'coach' : 'heavy'
  const plan = small ? SMALL_STERNS[id](size) : sternPlan(kind, size, !trailer)
  const burn = EXHAUST[maker] ?? '#67e8f9'
  // A tractor has a low deck behind its cab, and an ore wagon is heaped in the middle.
  const top = trailer ? (cargo === 'ore' ? 0.76 : cargo === 'gas' ? 0.2 : 1) : trailers.length > 0 ? 0.44 : (LOW_BACK[id] ?? 1)
  stern(b, kind, size, plan, burn, top)
  const up = (part: SternPart): SternPart => ({ ...part, y: part.y + KEEL })
  const { at, beam } = small ? HEADS[id] : HEADS_OF_REST
  const heads = at.map(([x, y]) => ({ x: x * size.width, y: y * size.height + KEEL }))
  return { size, layers: b.weld(), near: b.near.weld(), panel, brakes: plan.lamps.map(up), jets: plan.jets.map(up), burn, heads, beam }
}
