import type { Cargo, CommodityId, HullId, Ship } from '../../types/game'
import { COMMODITIES } from '../../data/gameData'

/**
 * What a ship is made of, as plain data: the hangar, the chase view and the
 * drawn side view all build from this, so they always show the same ship.
 * Nothing here may import three.js: it is loaded with the page.
 *
 * Metres from the middle of the ship: x to its right, y up, z towards the
 * engines (the nose points to -z).
 */
export type Spot = readonly [x: number, y: number, z: number]

/** The parts a player can pick out. */
export type PartId = 'engine' | 'cargo' | 'nav'
export const PART_IDS: readonly PartId[] = ['engine', 'cargo', 'nav']

/** A place something can be fitted. `size` is the room it has there. */
export interface Socket {
  kind: 'engine' | 'booster' | 'pod' | 'nav' | 'shield' | 'reserve'
  at: Spot
  size: Spot
  /** The stage of its part, 0 to 5, from which it is filled. */
  from: number
}

export type { HullId }

export interface Hull {
  id: HullId
  /** Outside measurements with everything fitted, half to each side of the middle. */
  size: Spot
  /** The body seen from its right side, as [z, y] points. */
  profile: readonly (readonly [z: number, y: number])[]
  sockets: readonly Socket[]
}

/** The same thing on both sides. */
const pair = (kind: Socket['kind'], [x, y, z]: Spot, size: Spot, from: number): Socket[] =>
  [-1, 1].map((side) => ({ kind, at: [side * x, y, z], size, from }))

const ROWS = [3.2, 0.4, -2.4]

const STARHOPPER: Hull = {
    id: 'starhopper',
    size: [15.2, 8.2, 17.5],
    profile: [
      [-8.4, -0.3], [-4.5, 1.2], [-4.1, 1.6], [-2.3, 1.6], [-2, 1.2], [4.5, 1.2], [4.5, -1.2], [-4.5, -1.2],
    ],
    sockets: [
      ...pair('engine', [5.6, 0.1, 4], [3.1, 3.1, 6.8], 0),
      ...pair('booster', [4.25, 1.25, 4.4], [1.2, 1.2, 3.6], 4),
      // In the order they are filled: slung on the sides, under the belly, then below and above the sides.
      ...ROWS.flatMap((z) => pair('pod', [2.7, -0.4, z], [1.8, 1.8, 2.4], 0)),
      ...ROWS.map((z): Socket => ({ kind: 'pod', at: [0, -2.1, z], size: [3.4, 1.7, 2.4], from: 1 })),
      ...pair('pod', [2.7, -2.2, ROWS[0]], [1.8, 1.6, 2.4], 2),
      ...ROWS.slice(1).flatMap((z) => pair('pod', [2.7, -2.2, z], [1.8, 1.6, 2.4], 3)),
      ...ROWS.slice(0, 2).flatMap((z) => pair('pod', [2.7, 1.5, z], [1.8, 1.8, 2.4], 4)),
      ...pair('pod', [2.7, 1.5, ROWS[2]], [1.8, 1.8, 2.4], 5),
      { kind: 'nav', at: [0, 1.6, -0.7], size: [2.4, 2.2, 2.4], from: 0 },
      ...pair('shield', [3.75, -0.4, -2], [0.2, 3.4, 5], 0),
      { kind: 'reserve', at: [0, -0.1, 5.4], size: [2, 2, 1.8], from: 0 },
    ],
}

/** The same places on a hull built to other proportions. */
function scaled(id: HullId, [sx, sy, sz]: Spot, profile: Hull['profile']): Hull {
  const by = ([x, y, z]: Spot): Spot => [x * sx, y * sy, z * sz]
  return {
    id,
    size: by(STARHOPPER.size),
    profile,
    sockets: STARHOPPER.sockets.map((socket) => ({ ...socket, at: by(socket.at), size: by(socket.size) })),
  }
}

/** How each hull's proportions compare with the Starhopper's. All fit the 40 by 20 m the road allows for. */
export const HULL_SCALE: Record<HullId, Spot> = { starhopper: [1, 1, 1], kite: [0.75, 0.8, 1.25], atlas: [1.3, 1.4, 1.6] }

export const HULLS: Record<HullId, Hull> = {
  starhopper: STARHOPPER,
  // Long, low and needle-nosed.
  kite: scaled('kite', HULL_SCALE.kite, [[-11, -0.2], [-4.5, 0.9], [1, 1.1], [5.6, 0.9], [5.6, -0.9], [-5, -0.9]]),
  // Tall and square, with the bridge high at the front.
  atlas: scaled('atlas', HULL_SCALE.atlas, [[-13.4, -1.6], [-12, 2.24], [-9, 4], [-6.5, 4], [-6, 2.24], [7.2, 2.24], [7.2, -1.7], [-12, -1.7]]),
}

/** What a ship looks like. Its shape changes every ten upgrade steps, which is one level. */
export interface ShipLook {
  hull: HullId
  /** 0 to 5. */
  engineStage: number
  /** 0 to 5. */
  cargoStage: number
  nav: boolean
  /** Plates on the flanks, and the reserve tank at the stern. */
  shield?: boolean
  reserve?: boolean
}

export const STARTER_LOOK: ShipLook = { hull: 'starhopper', engineStage: 0, cargoStage: 0, nav: false }

const stage = (level: number) => Math.min(5, Math.max(0, Math.floor(level) || 0))

export function shipLook(ship: Pick<Ship, 'cargoLevel' | 'engineLevel' | 'navLevel' | 'shielding' | 'reserveUnits' | 'hull'>): ShipLook {
  return {
    hull: ship.hull && ship.hull in HULLS ? ship.hull : 'starhopper',
    engineStage: stage(ship.engineLevel),
    cargoStage: stage(ship.cargoLevel),
    nav: ship.navLevel >= 1,
    ...(ship.shielding ? { shield: true } : {}),
    ...(ship.reserveUnits === undefined ? {} : { reserve: true }),
  }
}

/** The places of one kind that this ship has something in. */
export function fitted(look: ShipLook, kind: Socket['kind']): Socket[] {
  if ((kind === 'shield' && !look.shield) || (kind === 'reserve' && !look.reserve)) return []
  const reached = kind === 'pod' ? look.cargoStage : kind === 'nav' ? 0 : look.engineStage
  return HULLS[look.hull].sockets.filter((socket) => socket.kind === kind && socket.from <= reached)
}

/** How far across and how long an engine is at a stage. */
export const engineSize = (engineStage: number) => ({ radius: 1.05 + engineStage * 0.09, length: 4.8 + engineStage * 0.36 })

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

/** One cargo bay: which pod it is in, where, and what is in it. */
export interface Bay {
  pod: number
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
 * between the pods. Cargo fills them in order, a good at a time.
 */
export function holdBays(look: ShipLook, capacity: number, cargo: Cargo): Bay[] {
  const pods = fitted(look, 'pod')
  const load = COMMODITIES.flatMap(({ id }) => Array.from({ length: cargo[id] }, () => id))
  const upTo = (pod: number) => Math.floor((pod * capacity) / pods.length)
  return pods.flatMap(({ at, size }, pod) => {
    const [nx, ny, nz] = grid(Math.ceil(capacity / pods.length), size)
    const cell: Spot = [size[0] / nx, size[1] / ny, size[2] / nz]
    return Array.from({ length: upTo(pod + 1) - upTo(pod) }, (_, i): Bay => {
      // Along the floor first, then up.
      const spot = [Math.floor(i / nz) % nx, Math.floor(i / (nz * nx)), i % nz]
      return {
        pod,
        at: [0, 1, 2].map((axis) => at[axis] - size[axis] / 2 + (spot[axis] + 0.5) * cell[axis]) as unknown as Spot,
        size: cell,
        holds: load[upTo(pod) + i] ?? null,
      }
    })
  })
}
