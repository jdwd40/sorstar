import { Group, type Object3D } from 'three'
import { LANE_WIDTH, type FlightRoute, type StageKind } from '../../../flight'
import { sequence, type Kit } from './kit'
import { keepLeftAcross, reshape } from './reshape'
import { roadShape, type RoadShape } from './roadShape'

/** One piece of a stage's scenery, repeated along it. */
interface StageProp {
  build(kit: Kit, parts: Group): void
  /** Metres from one to the next, and how far off it is first drawn. */
  gap: number
  range: number
  /** How far it reaches along the road each way, and out from the edge of it. */
  half: number
  out: number
}

/** The first road's slip, right of its middle lane. */
const FIRST_SLIP = 60
/** Nothing else is built this near a real crossing, which has slip roads and a long deck. */
export const CROSSING_ROOM = 1400

/**
 * What stands along the open road, by the kind of stretch it is. Departures and
 * reveals have none: there the ports and their worlds are the view.
 *
 * Measured from the centre of the outbound road. Clear of every lane on both
 * roads, and nothing between 45 and 220 m to the right, where the exits, the
 * pull-overs and the service stops are. `verify-highway` checks it. A keep-left
 * road has the mirror image, fitted to its lanes.
 */
export const STAGE_PROPS: Partial<Record<StageKind, StageProp>> = {
  // Lit pylons with bright boards: the busy stretch.
  wave: {
    gap: 900,
    range: 3600,
    half: 20,
    out: 380,
    build(kit, parts) {
      const steel = kit.paint('#475569')
      const board = kit.light('#f472b6')
      const edge = kit.light('#fde68a')
      for (const [x, y] of [[-290, 60], [250, 76]] as const) {
        kit.add(parts, kit.box, steel, [x, y - 70, 0], [7, 190, 7])
        for (let i = 0; i < 3; i++) {
          kit.add(parts, kit.box, i % 2 ? edge : board, [x, y - i * 26, 5], [84 - i * 18, 15, 3])
        }
        kit.add(parts, kit.box, edge, [x, y + 30, 0], [3, 10, 3])
      }
    },
  },
  // Nothing built at all: a great cloud, a long way off, on each hand.
  quiet: {
    gap: 10_600,
    range: 16_000,
    half: 0,
    out: 0,
    build(kit, parts) {
      const random = sequence(77)
      for (let i = 0; i < 16; i++) {
        const right = i % 2 === 0
        const x = right ? 3600 + random() * 3000 : -3800 - random() * 3400
        const size = 2600 + random() * 2600
        kit.haze(parts, right ? '#7c3aed' : '#0e7490', 0.34, [x, -300 + random() * 2400, -2600 + random() * 5200], [size, size * 0.7])
      }
      for (let i = 0; i < 5; i++) kit.haze(parts, '#fde68a', 0.5, [4200 + random() * 1600, 500 + random() * 900, -500], [420, 420])
    },
  },
  // Other highways, over and under this one.
  interchange: {
    gap: 1500,
    range: 5200,
    half: 980,
    out: 2000,
    build(kit, parts) {
      const deck = kit.paint('#334155', true)
      const pier = kit.paint('#475569')
      const white = kit.light('#a5b4fc', true)
      const warm = kit.light('#fb923c', true)
      for (const [y, z, turn, edge] of [[78, 0, 0.32, white], [128, -260, -0.42, warm], [-86, 240, 0.7, white]] as const) {
        kit.add(parts, kit.box, deck, [-30, y, z], [1900, 7, 70]).rotation.y = turn
        for (const side of [-34, 34]) {
          const line = kit.add(parts, kit.box, edge, [-30 + Math.sin(turn) * side, y + 4, z + Math.cos(turn) * side], [1900, 2, 2])
          line.rotation.y = turn
        }
      }
      for (const x of [-300, 260]) kit.add(parts, kit.box, pier, [x, -10, -Math.tan(0.32) * (x + 30)], [16, 172, 16])
    },
  },
  // Stacks of cargo and round tanks: somebody works here.
  service: {
    gap: 1300,
    range: 3600,
    half: 250,
    out: 420,
    build(kit, parts) {
      const random = sequence(12)
      const colors = ['#0ea5e9', '#f59e0b', '#94a3b8', '#22c55e'].map((color) => kit.paint(color))
      const lamp = kit.light('#fde68a')
      kit.add(parts, kit.box, kit.paint('#334155'), [-330, -44, 0], [130, 8, 330])
      for (let i = 0; i < 18; i++) {
        kit.add(parts, kit.box, colors[Math.floor(random() * 4)], [-370 + (i % 3) * 34, -30 + Math.floor(random() * 3) * 20, -130 + Math.floor(i / 3) * 52], [30, 20, 48])
      }
      for (const z of [-100, 0, 100]) {
        kit.add(parts, kit.ball, colors[2], [280, -18, z], [32, 32, 32])
        kit.add(parts, kit.box, lamp, [280, 17, z], [5, 3, 5])
      }
    },
  },
  // Watch posts in blue and white, close together.
  patrol: {
    gap: 700,
    range: 3600,
    half: 30,
    out: 330,
    build(kit, parts) {
      const white = kit.paint('#e2e8f0')
      const blue = kit.light('#3b82f6')
      const red = kit.light('#ef4444')
      for (const x of [-285, 270]) {
        kit.add(parts, kit.box, white, [x, 0, 0], [9, 110, 9])
        for (const y of [-20, 10, 40]) kit.add(parts, kit.box, blue, [x, y, 0], [10, 9, 10])
        kit.add(parts, kit.box, white, [x, 58, 0], [30, 9, 24])
        kit.add(parts, kit.box, blue, [x - 8, 66, 0], [12, 6, 12])
        kit.add(parts, kit.box, red, [x + 8, 66, 0], [12, 6, 12])
        kit.haze(parts, '#3b82f6', 0.55, [x, 68, 0], [90, 60])
      }
    },
  },
}

/**
 * Where the scenery of every stage goes. Pieces are spread evenly from the
 * middle of a stage, so the return trip passes the same ones.
 */
export function stageScenery(kit: Kit, route: FlightRoute): { distance: number; model: Object3D; range: number }[] {
  const built = new Map<string, Group>()
  const keepLeft = route.rules === 'keep-left'
  const shape = roadShape(route)
  const modelOf = (kind: StageKind, prop: StageProp, distance: number): Group => {
    const lanes = keepLeft ? shape.section(distance).lanes : 0
    const key = `${kind}${lanes}`
    if (!built.has(key)) {
      const parts = new Group()
      prop.build(kit, parts)
      const model = kit.bake(parts)
      if (keepLeft) {
        // From the middle lane, where these are measured from, to the slip and back to the slow lane.
        const across = keepLeftAcross(lanes)
        reshape(model, (x) => across(x - FIRST_SLIP) - LANE_WIDTH)
      }
      built.set(key, model)
    }
    return built.get(key)!
  }
  return spots(route, shape).map(({ kind, prop, distance }) => ({
    // Copies share their geometry and materials, which the kit frees once.
    distance,
    model: modelOf(kind, prop, distance).clone(),
    range: prop.range,
  }))
}

/** Where each piece is, and how much room it takes beside the road. */
export const stageSpots = (route: FlightRoute): { distance: number; half: number; out: number }[] =>
  spots(route, roadShape(route)).map(({ prop: { half, out }, distance }) => ({ distance, half, out }))

function spots(route: FlightRoute, shape: RoadShape): { kind: StageKind; prop: StageProp; distance: number }[] {
  const { crossings } = route.road
  /** Room for a real crossing with its slip roads, and nothing sticking out of a tunnel's rock. */
  const free = (kind: StageKind, distance: number) =>
    !shape.section(distance).tunnel &&
    (kind !== 'interchange' || crossings.every((crossing) => Math.abs(crossing.distance - distance) > CROSSING_ROOM))
  return route.stages.flatMap(({ kind, start, end }) => {
    const prop = STAGE_PROPS[kind]
    if (!prop) return []
    const count = Math.max(1, Math.floor((end - start) / prop.gap))
    const first = (start + end - (count - 1) * prop.gap) / 2
    return Array.from({ length: count }, (_, i) => first + i * prop.gap)
      .filter((distance) => route.rules !== 'keep-left' || free(kind, distance))
      .map((distance) => ({ kind, prop, distance }))
  })
}
