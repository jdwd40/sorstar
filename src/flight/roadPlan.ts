import { CRUISE_SPEED, LANE_WIDTH, SIGN_LEAD_MS } from './constants'
import {
  LEVEL_HEIGHT,
  MAX_THROUGH_LANES,
  ROAD_CLEARANCE,
  type Road,
  type RoadCrossing,
  type RoadFeature,
  type RoadSection,
  type RoadSlip,
} from './road'
import type { ProfilePiece, RouteSegment, RouteStage } from './route'

/**
 * Lays out a keep-left road between two worlds. Like the traffic, a road is
 * not drawn by hand: it comes from how big each port is and from the stages
 * the open cruise is already cut into, so all 72 directions get a road of
 * their own and a return trip passes the same places in reverse.
 */

/**
 * Through lanes each way on the roads beside a world. Drax-7 is a two-lane
 * frontier road, one lane each way; Straton Core's ten-lane trunk is the widest
 * there is. A world this table does not know gets an ordinary four-lane road.
 */
export const WORLD_LANES: Readonly<Record<string, number>> = {
  eden: 2,
  ironreach: 3,
  straton: 5,
  nextera: 3,
  aurelia: 4,
  korbant: 2,
  vorgon: 3,
  drax: 1,
  telos: 2,
}
export const worldLanes = (planetId: string): number => WORLD_LANES[planetId] ?? 2

/** Worlds whose roads run through rock: a quiet stretch near one is an asteroid tunnel. */
const ROCKY = new Set(['ironreach', 'korbant', 'vorgon', 'drax'])

/** Keep-left lane numbers: five through lanes at most, 0 to 4, then the slip and the apron. */
export const KEEP_LEFT = { slow: 4, slip: 5, apron: 6 } as const

/** How much road a lane takes to end or begin, and to climb or drop a level. */
export const TAPER_LENGTH = 600
export const RAMP_LENGTH = 900
/** The slip lanes each side of an interchange. */
export const SLIP_LANE_LENGTH = 800
/** How wide the deck of a crossing road is, for each of its lanes. */
const CROSSING_LANE = LANE_WIDTH
/** Central reservation, in metres, on an open road and in a tunnel's dividing wall. */
export const MEDIAN = 60

export interface RoadPlanInput {
  fromId: string
  toId: string
  length: number
  segments: RouteSegment[]
  profile: ProfilePiece[]
  stages: RouteStage[]
  /** Places a ship may be asked to leave the road. A tunnel and a slip lane keep clear of them. */
  exits: { distance: number; signDistance: number }[]
  /** A number that is the same for both directions of a road. */
  pair: number
}

interface Stretch {
  start: number
  end: number
  lanes: number
  feature: RoadFeature
  slip: RoadSlip
  tunnel: boolean
  height: [number, number]
  level: number
}

/** The keep-left road for one direction of one journey. */
export function planKeepLeftRoad(input: RoadPlanInput): Road {
  const { fromId, toId, length, segments, stages } = input
  const from = worldLanes(fromId)
  const to = worldLanes(toId)
  const mergeEnd = segments.find((segment) => segment.phase === 'cruise')!.start
  const approachStart = segments.find((segment) => segment.phase === 'approach')!.start
  const half = (stages[0].start + stages[stages.length - 1].end) / 2
  const stretches: Stretch[] = []
  const add = (start: number, end: number, lanes: number, feature: RoadFeature, more: Partial<Stretch> = {}) => {
    if (end - start < 1) return
    stretches.push({ start, end, lanes, feature, slip: 'none', tunnel: false, height: [0, 0], level: 0, ...more })
  }
  const named = (lanes: number): RoadFeature => (lanes === 1 ? 'frontier' : lanes * 2 >= MAX_THROUGH_LANES ? 'trunk' : 'open')
  // An exit needs its sign, its slip road, its berth and the way back out all on open road with a shoulder.
  const clearOfExits = (start: number, end: number): boolean =>
    input.exits.every((exit) => exit.distance + 2_400 < start || Math.min(exit.signDistance, exit.distance - 2_000) > end)

  // Beside the origin port: its lanes, with the slip the ship leaves along.
  add(0, mergeEnd, from, 'port', { slip: 'port' })
  add(mergeEnd, stages[0].start, from, named(from))

  const crossings: RoadCrossing[] = []
  stages.forEach((stage, i) => {
    const mid = (stage.start + stage.end) / 2
    const near = mid < half ? from : to
    if (stage.kind === 'departure' || stage.kind === 'reveal') {
      // Leaving a rocky world, or coming up on one, the road goes through an
      // asteroid first: on the side away from the port, so the port itself is in the open.
      const leaving = stage.kind === 'departure'
      const lanes = leaving ? from : to
      const run = stage.end - stage.start
      const bore = Math.max(800, run * 0.3)
      const a = leaving ? stage.end - 200 - bore : stage.start + 200
      const rocky = ROCKY.has(leaving ? fromId : toId) && run >= 2_000 && clearOfExits(a, a + bore)
      // A road with a quiet stage has its tunnel there instead.
      if (!rocky || stages.some((other) => other.kind === 'quiet')) return add(stage.start, stage.end, lanes, named(lanes))
      add(stage.start, a, lanes, named(lanes))
      add(a, a + bore, lanes, 'tunnel', { tunnel: true })
      return add(a + bore, stage.end, lanes, named(lanes))
    }
    if (stage.kind === 'quiet') {
      // The road thins out between ports: a lane fewer than the smaller of them, never less than one.
      const lanes = Math.max(1, Math.min(from, to) - 1)
      const bore = (stage.end - stage.start) * 0.4
      const tunnel = (ROCKY.has(fromId) || ROCKY.has(toId)) && clearOfExits(mid - bore / 2, mid + bore / 2)
      if (!tunnel) return add(stage.start, stage.end, lanes, named(lanes))
      add(stage.start, mid - bore / 2, lanes, named(lanes))
      add(mid - bore / 2, mid + bore / 2, lanes, 'tunnel', { tunnel: true })
      return add(mid + bore / 2, stage.end, lanes, named(lanes))
    }
    if (stage.kind === 'interchange') {
      // A lane more than the road has nearby, an exit lane before the crossing and a joining lane after it.
      const lanes = Math.min(MAX_THROUGH_LANES / 2, near + 1)
      const room = stage.end - stage.start >= 2 * (SLIP_LANE_LENGTH + RAMP_LENGTH) + 400
      const slips = room && clearOfExits(mid - SLIP_LANE_LENGTH - RAMP_LENGTH, mid + SLIP_LANE_LENGTH + RAMP_LENGTH)
      // On every other road the ship's own road is the one that climbs over.
      const flyover = room && (input.pair >> 2) % 2 === 1
      const crossingLanes = 2 + 2 * (input.pair % 3)
      crossings.push({
        id: `crossing-${i}`,
        distance: mid,
        kind: flyover ? 'under' : 'over',
        level: flyover ? 0 : 1,
        height: flyover ? 0 : LEVEL_HEIGHT,
        clearance: ROAD_CLEARANCE,
        width: crossingLanes * CROSSING_LANE + 40,
        lanes: crossingLanes,
      })
      if (!room) return add(stage.start, stage.end, lanes, 'interchange')
      const top: [number, number] = flyover ? [LEVEL_HEIGHT, LEVEL_HEIGHT] : [0, 0]
      const level = flyover ? 1 : 0
      const a = mid - SLIP_LANE_LENGTH - RAMP_LENGTH
      const b = mid + SLIP_LANE_LENGTH + RAMP_LENGTH
      add(stage.start, a, lanes, 'interchange')
      add(a, a + SLIP_LANE_LENGTH, lanes, 'interchange', { slip: slips ? 'exit' : 'none' })
      add(a + SLIP_LANE_LENGTH, mid - 200, lanes, 'interchange', { height: [0, top[0]] })
      add(mid - 200, mid + 200, lanes, 'interchange', { height: top, level })
      add(mid + 200, b - SLIP_LANE_LENGTH, lanes, 'interchange', { height: [top[0], 0] })
      add(b - SLIP_LANE_LENGTH, b, lanes, 'interchange', { slip: slips ? 'acceleration' : 'none' })
      return add(b, stage.end, lanes, 'interchange')
    }
    add(stage.start, stage.end, near, named(near))
  })

  // The brake into the approach is still open road; the port's slip begins with its speed limit.
  add(stages[stages.length - 1].end, approachStart, to, named(to))
  add(approachStart, length, to, 'port', { slip: 'port' })

  // Where the number of lanes changes, the last stretch before a loss and the
  // first after a gain are marked, so a view can taper the road and paint arrows.
  const sections: RoadSection[] = []
  const push = (s: Stretch, start: number, end: number, feature: RoadFeature) => {
    if (end - start < 1) return
    const last = sections[sections.length - 1]
    // One stretch, not two, where nothing changes between them.
    if (
      last &&
      last.feature === feature &&
      last.lanes === s.lanes &&
      last.slip === s.slip &&
      last.tunnel === s.tunnel &&
      last.level === s.level &&
      last.height[1] === s.height[0] &&
      last.height[0] === last.height[1] &&
      s.height[0] === s.height[1]
    ) {
      last.end = end
      return
    }
    sections.push({
      start,
      end,
      feature,
      throughLanes: s.lanes * 2,
      lanes: s.lanes,
      slip: s.slip,
      shoulder: !s.tunnel,
      median: MEDIAN,
      level: s.level,
      height: s.height,
      tunnel: s.tunnel,
    })
  }
  stretches.forEach((s, i) => {
    const before = stretches[i - 1]
    const after = stretches[i + 1]
    const plain = s.slip === 'none' && !s.tunnel && s.level === 0 && s.height[0] === 0 && s.height[1] === 0
    const gains = plain && before !== undefined && before.lanes < s.lanes
    const loses = plain && after !== undefined && after.lanes < s.lanes
    const taper = Math.min(TAPER_LENGTH, (s.end - s.start) / 3)
    const a = gains ? s.start + taper : s.start
    const b = loses ? s.end - taper : s.end
    if (gains) push(s, s.start, a, 'widening')
    push(s, a, b, s.feature)
    if (loses) push(s, b, s.end, 'narrowing')
  })
  // Close any gap rounding has left, so the sections tile the road exactly.
  sections.forEach((section, i) => {
    section.start = i === 0 ? 0 : sections[i - 1].end
  })
  sections[sections.length - 1].end = length

  return {
    rules: 'keep-left',
    outward: -1,
    laneWidth: LANE_WIDTH,
    slow: KEEP_LEFT.slow,
    slip: KEEP_LEFT.slip,
    apron: KEEP_LEFT.apron,
    slowCentre: 0,
    sections,
    crossings,
  }
}

/** How far ahead of a change a sign for it stands, at cruising speed. */
export const ROAD_SIGN_LEAD = (CRUISE_SPEED * SIGN_LEAD_MS) / 1000
