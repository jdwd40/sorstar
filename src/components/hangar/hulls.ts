import type { CabId, Cargo, CommodityId, Ship, TrailerId } from '../../types/game'
import { COMMODITIES } from '../../data/gameData'
import { STARTER_CAB, STARTER_TRAILER } from '../../data/rigs'

/**
 * What a truck is made of, as plain data: the hangar, the chase view and the
 * drawn side view all build from this, so they always show the same truck.
 * Nothing here may import three.js: it is loaded with the page.
 *
 * Metres from the middle of the whole truck: x to its right, y up, z towards
 * the back (the cab's nose points to -z). The road is at -4.2.
 */
export type Spot = readonly [x: number, y: number, z: number]
/** A point of a side view, seen from the right. */
export type Point = readonly [z: number, y: number]

export const CAB_IDS: readonly CabId[] = ['hopper', 'kite', 'atlas', 'meridian']
export const TRAILER_IDS: readonly TrailerId[] = ['box', 'long', 'double']

/** The parts a player can pick out. */
export type PartId = 'engine' | 'cargo' | 'nav'
export const PART_IDS: readonly PartId[] = ['engine', 'cargo', 'nav']

/** What a truck looks like. Its shape changes every ten upgrade steps, which is one level. */
export interface ShipLook {
  cab: CabId
  trailer: TrailerId
  /** 0 to 5. */
  engineStage: number
  /** 0 to 5. */
  cargoStage: number
  nav: boolean
  /** Plates along the skirts, and the reserve tank under the deck. */
  shield?: boolean
  reserve?: boolean
}

export const STARTER_LOOK: ShipLook = { cab: STARTER_CAB, trailer: STARTER_TRAILER, engineStage: 0, cargoStage: 0, nav: false }

/** The room the road, the traffic and the docks allow for: half to each side of the middle. */
export const ROOM: Spot = [20, 18, 40]
/** The underside of everything on the road, and the floor of a trailer's load. */
export const KEEL = -3.6
export const DECK = -2.2

/** A slab of the cab: a side view, `wide` across, or one on each side at `x`. */
export interface Slab {
  points: readonly Point[]
  wide: number
  x?: number
  tone: string
  lit?: boolean
}

interface CabShape {
  length: number
  width: number
  tone: string
  trim: string
  /** Front to back from the nose, which is at 0. The bigger ones first. */
  slabs: readonly Slab[]
  /** The back of each engine, and its height. */
  engine: Point
  /** Where the array stands. */
  roof: Point
}

const GLASS = '#a5f3fc'
const LAMP = '#fef3c7'
const DARK = '#334155'
const STEEL = '#94a3b8'
const MARKER = '#fb923c'

const block = (z: number, y: number, long: number, high: number): Point[] => [[z, y], [z + long, y], [z + long, y + high], [z, y + high]]
/** The frame behind and under a cab, with the plate the trailer hangs on. */
const chassis = (length: number, wide: number): Slab[] => [
  { points: block(0.8, KEEL + 0.1, length - 0.8, 1), wide: wide - 1, tone: DARK },
  { points: block(length - 1.6, KEEL + 1, 1.9, 0.5), wide: 2.4, tone: STEEL },
]

export const CABS: Record<CabId, CabShape> = {
  // A plain day cab: short, square and yellow.
  hopper: {
    length: 8.4,
    width: 5.8,
    tone: '#f2b63c',
    trim: '#1f2937',
    slabs: [
      ...chassis(8.4, 5.8),
      { points: [[0.3, -2.9], [0.3, -0.3], [1.5, 2], [2.1, 2.4], [6.2, 2.4], [6.2, -2.9]], wide: 5.8, tone: '#f2b63c' },
      { points: [[0.12, -0.2], [1.25, 1.95], [1.7, 1.95], [0.6, -0.2]], wide: 5, tone: GLASS, lit: true },
      { points: [[1.6, 0], [2.4, 1.7], [4.3, 1.7], [4.3, 0]], wide: 5.94, tone: GLASS, lit: true },
      { points: block(0.1, -1.3, 6.2, 0.4), wide: 5.96, tone: '#1f2937' },
      { points: block(0, -3.1, 0.8, 0.9), wide: 6.2, tone: STEEL },
      { points: block(-0.05, -2, 0.5, 0.6), wide: 1, x: 2, tone: LAMP, lit: true },
    ],
    engine: [8.2, -1.2],
    roof: [4.4, 2.4],
  },
  // A long nose, a low roof and a tail: the quick one.
  kite: {
    length: 10.6,
    width: 5,
    tone: '#38a3e8',
    trim: '#f8fafc',
    slabs: [
      ...chassis(10.6, 5),
      { points: [[0, -2.8], [0.2, -1.7], [4, -0.3], [5.7, 1.6], [6.6, 1.9], [8.4, 1.9], [8.4, -2.8]], wide: 5, tone: '#38a3e8' },
      { points: [[3.9, -0.25], [5.45, 1.6], [6, 1.6], [4.5, -0.25]], wide: 4.3, tone: GLASS, lit: true },
      { points: [[5, -0.2], [6.3, 1.3], [7.6, 1.3], [7.6, -0.2]], wide: 5.14, tone: GLASS, lit: true },
      { points: [[0.3, -1.95], [8.45, -0.95], [8.45, -1.45], [0.3, -2.3]], wide: 5.16, tone: '#f8fafc' },
      { points: [[6.6, 1.8], [8.6, 3.5], [9, 3.5], [8.4, 1.8]], wide: 0.4, x: 2.1, tone: '#f8fafc' },
      { points: block(8.3, 3.3, 0.9, 0.25), wide: 5, tone: '#f8fafc' },
      { points: [[-0.05, -2.5], [0.1, -1.9], [0.9, -1.6], [0.9, -2.5]], wide: 0.9, x: 1.7, tone: LAMP, lit: true },
    ],
    engine: [10.4, -1.3],
    roof: [7.2, 1.9],
  },
  // Flat-faced and as tall as its load, with a stack at each side.
  atlas: {
    length: 9.6,
    width: 6.9,
    tone: '#d9502e',
    trim: '#f5d08a',
    slabs: [
      ...chassis(9.6, 6.9),
      { points: [[0.2, -3], [0.2, 3.7], [0.9, 4.5], [6.6, 4.5], [6.6, -3]], wide: 6.9, tone: '#d9502e' },
      { points: block(0, 1.3, 0.5, 2), wide: 6.1, tone: GLASS, lit: true },
      { points: block(1.3, 1.3, 2, 1.8), wide: 7.04, tone: GLASS, lit: true },
      { points: block(0, -2, 0.5, 2.6), wide: 4, tone: '#1f2937' },
      ...[-1.6, -0.9, -0.2].map((y): Slab => ({ points: block(-0.1, y, 0.4, 0.22), wide: 4.2, tone: STEEL })),
      { points: block(-0.3, -3.3, 1.2, 1), wide: 7.3, tone: STEEL },
      { points: block(0.15, 0.7, 6.5, 0.4), wide: 7.06, tone: '#f5d08a' },
      { points: block(-0.05, -1.4, 0.5, 0.9), wide: 0.9, x: 2.8, tone: LAMP, lit: true },
      { points: block(7.1, -2.4, 1, 8), wide: 1, x: 2.7, tone: STEEL },
      { points: block(1, 4.4, 0.5, 0.4), wide: 0.8, x: 2.6, tone: MARKER, lit: true },
      { points: block(1, 4.4, 0.5, 0.4), wide: 1.2, tone: MARKER, lit: true },
    ],
    engine: [9.4, -1],
    roof: [4.4, 4.5],
  },
  // The big sleeper: a proud nose, a high bunk behind and gold along the side.
  meridian: {
    length: 11.8,
    width: 6.4,
    tone: '#5b46c9',
    trim: '#f6c945',
    slabs: [
      ...chassis(11.8, 6.4),
      { points: [[0, -2.9], [0.2, -0.4], [2.6, 0.1], [4, 2.7], [5, 4], [10.4, 4.3], [10.4, -2.9]], wide: 6.4, tone: '#5b46c9' },
      { points: [[2.5, 0.15], [3.8, 2.6], [4.3, 2.6], [3.1, 0.15]], wide: 5.5, tone: GLASS, lit: true },
      { points: [[3.4, 0.3], [4.5, 2.1], [6, 2.1], [6, 0.3]], wide: 6.54, tone: GLASS, lit: true },
      { points: block(7.2, 1.3, 2.2, 1), wide: 6.54, tone: '#fde68a', lit: true },
      { points: [[0.2, -1.2], [2.6, -0.65], [10.45, -0.65], [10.45, -1.05], [2.6, -1.05], [0.2, -1.6]], wide: 6.56, tone: '#f6c945' },
      { points: block(-0.05, -2.4, 0.5, 1.6), wide: 3, tone: '#e2e8f0' },
      { points: block(-0.3, -3.2, 1.1, 0.8), wide: 6.8, tone: '#e2e8f0' },
      { points: block(-0.05, -2, 0.6, 0.8), wide: 1, x: 2.4, tone: LAMP, lit: true },
      ...[0, 1.3, 2.6].map((x): Slab => ({ points: block(4.9, 3.95, 0.5, 0.35), wide: 0.6, ...(x ? { x } : {}), tone: MARKER, lit: true })),
    ],
    engine: [11.5, -1.1],
    roof: [7.6, 4.15],
  },
}

/** Between the cab and what it pulls, and between one box and the next. */
const GAP = 1.4

/** How each trailer grows with its hold: [boxes, length of each, more of it per level]. */
const TRAILERS: Record<TrailerId, readonly [boxes: number, long: number, more: number]> = {
  box: [1, 10.4, 1],
  long: [1, 16.4, 1.1],
  double: [2, 9.6, 0.45],
}
const TRAILER_WIDTH = 6.6

/** One box of the trailer: the room for its load, and the point it is towed from. */
export interface Box {
  at: Spot
  size: Spot
  hitch: number
}

/** Something fitted to the truck, and the middle of the room it has. */
export interface Socket {
  at: Spot
  size: Spot
}

/** Where everything on this truck is. */
export interface Rig {
  /** The nose, and the back of the last box. */
  front: number
  back: number
  length: number
  cab: CabShape
  boxes: readonly Box[]
}

export function rigOf(look: ShipLook): Rig {
  const cab = CABS[look.cab]
  const [count, long, more] = TRAILERS[look.trailer]
  const each = long + more * look.cargoStage
  const high = 3.4 + 0.45 * look.cargoStage
  const length = cab.length + count * (GAP + each)
  const front = -length / 2
  return {
    front,
    back: length / 2,
    length,
    cab,
    boxes: Array.from({ length: count }, (_, i): Box => {
      const start = front + cab.length + GAP + i * (each + GAP)
      return { at: [0, DECK + high / 2, start + each / 2], size: [TRAILER_WIDTH, high, each], hitch: start - GAP }
    }),
  }
}

const stage = (level: number) => Math.min(5, Math.max(0, Math.floor(level) || 0))

/** What a ship from before the trucks is drawn as, if one is still about. */
const FORMERLY: Record<string, readonly [CabId, TrailerId]> = { kite: ['kite', 'box'], atlas: ['atlas', 'double'] }

type LookOf = Pick<Ship, 'cargoLevel' | 'engineLevel' | 'navLevel' | 'shielding' | 'reserveUnits' | 'cab' | 'trailer'> & { hull?: string }

export function shipLook(ship: LookOf): ShipLook {
  const [cab, trailer] = FORMERLY[ship.hull ?? ''] ?? [STARTER_CAB, STARTER_TRAILER]
  return {
    cab: CAB_IDS.find((id) => id === ship.cab) ?? cab,
    trailer: TRAILER_IDS.find((id) => id === ship.trailer) ?? trailer,
    engineStage: stage(ship.engineLevel),
    cargoStage: stage(ship.cargoLevel),
    nav: ship.navLevel >= 1,
    ...(ship.shielding ? { shield: true } : {}),
    ...(ship.reserveUnits === undefined ? {} : { reserve: true }),
  }
}

/** How far across and how long an engine is at a stage. */
export const engineSize = (engineStage: number) => ({ radius: 1 + engineStage * 0.08, length: 4.4 + engineStage * 0.36 })

export interface Barrel {
  at: Spot
  radius: number
  length: number
}

/** Every engine on the truck, the two big ones first. They stand clear of the trailer, and their burners stay put as they grow. */
export function barrels(look: ShipLook): Barrel[] {
  const { cab, front } = rigOf(look)
  const { radius, length } = engineSize(look.engineStage)
  const [back, y] = cab.engine
  const out = Math.max(cab.width, TRAILER_WIDTH) / 2 + 1.55
  const pair = (x: number, height: number, r: number, l: number): Barrel[] =>
    [-1, 1].map((side) => ({ at: [side * x, height, front + back - l / 2], radius: r, length: l }))
  return [...pair(out, y, radius, length), ...(look.engineStage >= 4 ? pair(out - 0.1, y + radius + 0.65, 0.5, 3.4) : [])]
}

/** The array's mount, the reserve tank and the shield plates, for whichever of them are fitted. */
export function extras(look: ShipLook): { nav: Spot; reserve?: Socket; shield: Socket[] } {
  const { cab, front, boxes } = rigOf(look)
  return {
    nav: [0, cab.roof[1], front + cab.roof[0]],
    ...(look.reserve ? { reserve: { at: [0, DECK - 0.75, boxes[0].at[2]], size: [3.6, 1.1, 4] } } : {}),
    shield: look.shield
      ? boxes.flatMap(({ at, size }) => [-1, 1].map((side): Socket => ({ at: [side * (size[0] / 2 + 0.25), DECK - 0.35, at[2]], size: [0.25, 1.7, size[2] - 1.2] })))
      : [],
  }
}

/** The crate colour of each good. */
export const CRATE_TONE: Record<CommodityId, string> = {
  food: '#84cc16',
  water: '#38bdf8',
  fuel: '#f97316',
  metals: '#94a3b8',
  electronics: '#2dd4bf',
  medicine: '#f8fafc',
  luxury: '#e879f9',
  crystals: '#a78bfa',
}

/** One cargo bay: which box it is in, where, and what is in it. */
export interface Bay {
  box: number
  at: Spot
  size: Spot
  holds: CommodityId | null
}

/** A grid of at least `count` cells, as near to cubes as it can be made. */
function grid(count: number, size: Spot): [number, number, number] {
  const cells: [number, number, number] = [1, 1, 1]
  while (cells[0] * cells[1] * cells[2] < count) {
    const lengths = cells.map((n, axis) => size[axis] / n)
    cells[lengths.indexOf(Math.max(...lengths))]++
  }
  return cells
}

/**
 * Every bay of the hold, one for each unit it can carry, shared out evenly
 * between the boxes. Cargo fills them in order from the front, a good at a time.
 */
export function holdBays(look: ShipLook, capacity: number, cargo: Cargo): Bay[] {
  const { boxes } = rigOf(look)
  const load = COMMODITIES.flatMap(({ id }) => Array.from({ length: cargo[id] }, () => id))
  const upTo = (box: number) => Math.floor((box * capacity) / boxes.length)
  return boxes.flatMap(({ at, size }, box) => {
    // Inside the frame.
    const room: Spot = [size[0] - 0.7, size[1] - 0.5, size[2] - 0.9]
    const [nx, ny, nz] = grid(Math.ceil(capacity / boxes.length), room)
    const cell: Spot = [room[0] / nx, room[1] / ny, room[2] / nz]
    return Array.from({ length: upTo(box + 1) - upTo(box) }, (_, i): Bay => {
      // Across the floor and up to the roof, then the next row back: a part load fills the front.
      const spot = [i % nx, Math.floor(i / nx) % ny, Math.floor(i / (nx * ny))]
      return {
        box,
        at: [0, 1, 2].map((axis) => at[axis] - room[axis] / 2 + (spot[axis] + 0.5) * cell[axis]) as unknown as Spot,
        size: cell,
        holds: load[upTo(box) + i] ?? null,
      }
    })
  })
}
