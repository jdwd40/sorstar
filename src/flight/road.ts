import { LANE_WIDTH } from './constants'

/**
 * The road itself: how many lanes, which side things are on, what level it is
 * at, what crosses it. One description for the flight model, the traffic, the
 * roadside and every view, so that a sign, a lane line and a hull's clearance
 * can never disagree.
 *
 * Two sets of rules build a road. `v7` is the highway as first shipped: three
 * lanes, slips on the right, the same everywhere. `keep-left` is the road of
 * the expansion: two to ten through lanes counting both directions, slower
 * traffic and slip roads on the left, passing on the right, with levels,
 * tunnels and crossings. A journey flies the road of the rules it was booked
 * under from departure to dock.
 *
 * ## Lanes
 *
 * A lane has a number that means one place across the road for the whole trip.
 * Numbers run outward: a higher number is a slower lane, further from the
 * median. `road.slow` is the slowest through lane and is always there. The
 * through lanes of a section are `road.slow`, `road.slow - 1`, ... down to
 * `fastLane(road, distance)`; a wider road has more of them towards the
 * median. `road.slip` is the lane outside the slow lane where a section has
 * one (an acceleration lane, an exit lane, a port slip), and `road.apron` is
 * the berth apron outside that beside a port.
 *
 * ## Across and up
 *
 * `lateral` is metres across the road, positive to the right of the direction
 * of travel. `laneCentre` gives a lane's. `height` is metres above the road's
 * datum; `level` is which deck a thing is on. Two things can touch only when
 * they are on the same level: see `sameLevel`.
 */

export type RoadRules = 'v7' | 'keep-left'

/** What a section is, for whoever dresses it. The numbers that matter are in the section itself. */
export type RoadFeature = 'port' | 'open' | 'widening' | 'narrowing' | 'interchange' | 'tunnel' | 'frontier' | 'trunk'

/** What lies outside the slow lane along a section. */
export type RoadSlip =
  | 'none'
  /** A lane joining traffic gets up to speed in. It ends at the section's end. */
  | 'acceleration'
  /** A lane leaving traffic moves into. It begins at the section's start. */
  | 'exit'
  /** The slip road beside a port, with the berth apron outside it. */
  | 'port'

/** One stretch of road with the same shape from end to end, in metres from the departure berth. */
export interface RoadSection {
  start: number
  end: number
  feature: RoadFeature
  /** Through lanes counting both directions, 2 to 10. Always even: the two carriageways match. */
  throughLanes: number
  /** Through lanes on the ship's own carriageway: half of `throughLanes`. */
  lanes: number
  slip: RoadSlip
  /** Whether there is a hard shoulder outside the outermost lane. A tunnel has none. */
  shoulder: boolean
  /** Metres between the two carriageways' nearest lane edges. */
  median: number
  /** The deck this stretch is on: 0 for the main road, 1 above it, -1 below. */
  level: number
  /** Metres above the datum at the start and at the end. They differ on a ramp. */
  height: [number, number]
  /** Enclosed by rock. No shoulder, no slip, no stopping, and the other carriageway is out of sight. */
  tunnel: boolean
  /**
   * Through lanes shut for now, counted in from the slow side and from the fast
   * side: roadworks, a breakdown, an incident (#46). Left out on a road as
   * planned. The lanes are still there, and still drawn; nothing is routed
   * down them. At least one stays open.
   */
  shut?: [number, number]
}

/** Another road passing over or under this one. Its traffic is on its own level. */
export interface RoadCrossing {
  id: string
  /** Where its centre line crosses, in metres from the departure berth. */
  distance: number
  /** `over`: it is a bridge above the ship. `under`: the ship is on the bridge. */
  kind: 'over' | 'under'
  level: number
  /** Metres above the datum of its deck. */
  height: number
  /** Clear metres between the lower deck and the underside of the upper one. */
  clearance: number
  /** How wide its deck is, along the ship's road. */
  width: number
  /** Lanes on it, counting both of its directions. */
  lanes: number
}

export interface Road {
  rules: RoadRules
  /** +1 when slower lanes, slips and berths lie to the right (v7); -1 when they lie to the left (keep left). */
  outward: 1 | -1
  laneWidth: number
  /** Lane numbers. See the note on lanes above. */
  slow: number
  slip: number
  apron: number
  /** Lateral of the slow lane's centre. Every other lane is a whole number of lane widths from it. */
  slowCentre: number
  /** In order, with no gaps, from 0 to the route's length. */
  sections: RoadSection[]
  crossings: RoadCrossing[]
}

/** The largest hull any road, bridge, tunnel or berth has to take, in metres. Ships for sale stay inside it. */
export const LARGEST_HULL = { length: 90, width: 26, height: 18 } as const

/** Clear height under every bridge and inside every tunnel. */
export const ROAD_CLEARANCE = 30
/** How far apart two decks are. */
export const LEVEL_HEIGHT = 45
/** Things further apart than this in height cannot touch or see each other, whatever their levels say. */
export const CONTACT_HEIGHT = 20

export const MIN_THROUGH_LANES = 2
export const MAX_THROUGH_LANES = 10

/** The road as first shipped: three lanes each way throughout, a slip beside each port. */
export function v7Road(length: number, cruiseStart = 0, approachStart = length): Road {
  const section = (start: number, end: number, port: boolean): RoadSection => ({
    start,
    end,
    feature: port ? 'port' : 'open',
    throughLanes: 6,
    lanes: 3,
    slip: port ? 'port' : 'none',
    shoulder: true,
    median: 90,
    level: 0,
    height: [0, 0],
    tunnel: false,
  })
  return {
    rules: 'v7',
    outward: 1,
    laneWidth: LANE_WIDTH,
    slow: 2,
    slip: 3,
    apron: 4,
    slowCentre: LANE_WIDTH,
    sections: [
      section(0, cruiseStart, true),
      section(cruiseStart, approachStart, false),
      section(approachStart, length, true),
    ].filter((s) => s.end > s.start),
    crossings: [],
  }
}

/** The first road's lanes, for a caller that only needs to know where a lane is and has no route to hand. */
export const FIRST_ROAD: Road = v7Road(1)

/** The section a distance falls in. The far end belongs to the last one. */
export function sectionAt(road: Road, distance: number): RoadSection {
  for (const section of road.sections) if (distance < section.end) return section
  return road.sections[road.sections.length - 1]
}

/** Lateral of a lane's centre. Defined for every lane number, open here or not. */
export function laneCentre(road: Road, lane: number): number {
  return road.slowCentre + (lane - road.slow) * road.laneWidth * road.outward
}

/** The fastest through lane at a distance: the one nearest the median. */
export function fastLane(road: Road, distance: number): number {
  const section = sectionAt(road, distance)
  return road.slow - (section.lanes - 1) + (section.shut?.[1] ?? 0)
}

/** The outermost lane a ship may be flown in at a distance: the slip where there is one, else the slow lane. */
export function outerLane(road: Road, distance: number): number {
  const section = sectionAt(road, distance)
  return section.slip === 'none' ? road.slow - (section.shut?.[0] ?? 0) : road.slip
}

/** How many through lanes are open at a place: all of them, less any that are shut. */
export function openLanes(road: Road, distance: number): number {
  const section = sectionAt(road, distance)
  return section.lanes - (section.shut?.[0] ?? 0) - (section.shut?.[1] ?? 0)
}

/** Whether a lane is open all the way between two places. */
export function laneOpenBetween(road: Road, lane: number, from: number, to: number): boolean {
  return laneOpen(road, lane, from) && laneEnd(road, lane, from) >= to
}

/** The fastest through lane that is open all the way between two places. */
export function fastLaneBetween(road: Road, from: number, to: number): number {
  let lane = -Infinity
  for (const section of road.sections) {
    if (section.end <= from || section.start > to) continue
    lane = Math.max(lane, road.slow - (section.lanes - 1) + (section.shut?.[1] ?? 0))
  }
  return lane
}

/** The outermost through lane that is open all the way between two places. */
export function outerThroughBetween(road: Road, from: number, to: number): number {
  let lane = Infinity
  for (const section of road.sections) {
    if (section.end <= from || section.start > to) continue
    lane = Math.min(lane, road.slow - (section.shut?.[0] ?? 0))
  }
  return lane
}

/**
 * The through lane to be in from here to there, given the one that would
 * otherwise be chosen: that lane if it is open all the way, else the nearest
 * one that is. Where no lane runs the whole way (one is shut and then another
 * ends) it is the one, of those open here, that runs furthest.
 */
export function steadyLane(road: Road, lane: number, from: number, to: number): number {
  const fastest = fastLaneBetween(road, from, to)
  const outer = outerThroughBetween(road, from, to)
  if (fastest <= outer) return Math.min(outer, Math.max(fastest, lane))
  let best = lane
  let furthest = -Infinity
  for (let candidate = fastLane(road, from); candidate <= road.slow; candidate++) {
    if (!laneOpen(road, candidate, from)) continue
    const end = laneEnd(road, candidate, from)
    if (end > furthest || (end === furthest && Math.abs(candidate - lane) < Math.abs(best - lane))) {
      furthest = end
      best = candidate
    }
  }
  return best
}

/** One stretch of lanes shut: how many from the slow side and how many from the fast side. */
export interface LaneClosure {
  start: number
  end: number
  shut: [number, number]
}

/**
 * The road with some lanes shut for now. The plan is not changed: sections are
 * split where a closure begins and ends, and the part inside loses those lanes
 * and its shoulder. A closure is cut back to leave one lane open, and is
 * ignored where there is a slip lane, a tunnel or a ramp.
 */
export function withClosures(road: Road, closures: readonly LaneClosure[]): Road {
  if (closures.length === 0) return road
  let sections = road.sections
  for (const closure of closures) {
    const next: RoadSection[] = []
    for (const section of sections) {
      const from = Math.max(section.start, closure.start)
      const to = Math.min(section.end, closure.end)
      const plain = section.slip === 'none' && !section.tunnel && section.height[0] === section.height[1]
      if (to <= from || !plain) {
        next.push(section)
        continue
      }
      const had = section.shut ?? [0, 0]
      let left = Math.max(had[0], closure.shut[0])
      let right = Math.max(had[1], closure.shut[1])
      while (left + right > section.lanes - 1) {
        if (right > 0) right--
        else left--
      }
      if (from > section.start) next.push({ ...section, end: from })
      next.push({ ...section, start: from, end: to, shut: [left, right], shoulder: false })
      if (to < section.end) next.push({ ...section, start: to })
    }
    sections = next
  }
  return { ...road, sections }
}

/** Whether a lane can be flown in at a distance. The apron never can: it is for berthing traffic. */
export function laneOpen(road: Road, lane: number, distance: number): boolean {
  return Number.isInteger(lane) && lane >= fastLane(road, distance) && lane <= outerLane(road, distance)
}

/**
 * Where a through lane next comes to an end ahead of a distance, or Infinity
 * if it runs to the port. A lane ends where the road narrows.
 */
export function laneEnd(road: Road, lane: number, distance: number): number {
  for (const section of road.sections) {
    if (section.end <= distance) continue
    if (lane < road.slow - (section.lanes - 1) + (section.shut?.[1] ?? 0)) return Math.max(distance, section.start)
    if (lane <= road.slow && lane > road.slow - (section.shut?.[0] ?? 0)) return Math.max(distance, section.start)
  }
  return Infinity
}

/**
 * Where the slip lane a vehicle is in runs out ahead of a distance: the end of
 * the stretch of slip it is on, or Infinity beside the destination port, where
 * the slip leads to the berths.
 */
export function slipEnd(road: Road, distance: number): number {
  let i = road.sections.findIndex((section) => distance < section.end)
  if (i < 0 || road.sections[i].slip === 'none') return distance
  while (i + 1 < road.sections.length && road.sections[i + 1].slip !== 'none') i++
  return i === road.sections.length - 1 ? Infinity : road.sections[i].end
}

/**
 * Whether a ship can pull off the road and stop anywhere between two
 * distances: a hard shoulder all the way, no slip lane to cross, no tunnel,
 * and the road level, so the berth and the way back are on the ship's own deck.
 */
export function canStopBetween(road: Road, from: number, to: number): boolean {
  return road.sections.every(
    (section) =>
      section.end <= from ||
      section.start >= to ||
      (section.shoulder && section.slip === 'none' && !section.tunnel && section.height[0] === section.height[1]),
  )
}

/**
 * The stretch of road around a place from which that place can be seen: back
 * and forward until the road goes into or out of a tunnel, or onto another
 * level. A patrol watches no further than this.
 */
export function sightLine(road: Road, distance: number): [number, number] {
  const at = road.sections.findIndex((section) => distance < section.end)
  if (at < 0) return [distance, distance]
  const here = road.sections[at]
  const visible = (section: RoadSection): boolean =>
    section.tunnel === here.tunnel &&
    section.level === here.level &&
    Math.abs(section.height[0] - here.height[0]) < CONTACT_HEIGHT &&
    Math.abs(section.height[1] - here.height[0]) < CONTACT_HEIGHT
  let first = at
  let last = at
  while (first > 0 && visible(road.sections[first - 1])) first--
  while (last + 1 < road.sections.length && visible(road.sections[last + 1])) last++
  return [road.sections[first].start, road.sections[last].end]
}

/** The most through lanes the ship's carriageway has anywhere on this road. */
export function widestLanes(road: Road): number {
  return road.sections.reduce((most, section) => Math.max(most, section.lanes), 1)
}

/** Lateral of the left and right edges of the ship's own carriageway: through lanes and any slip, not the shoulder. */
export function carriageway(road: Road, distance: number): [number, number] {
  const half = road.laneWidth / 2
  const a = laneCentre(road, fastLane(road, distance)) - half * road.outward
  const b = laneCentre(road, outerLane(road, distance)) + half * road.outward
  return a < b ? [a, b] : [b, a]
}

/**
 * Lateral of the centre of an oncoming lane. `index` counts from the median
 * outward, so 0 is the other carriageway's fastest lane. Oncoming traffic is
 * always across the median: it has no lane on the ship's side.
 */
export function opposingCentre(road: Road, distance: number, index: number): number {
  const section = sectionAt(road, distance)
  const inner = laneCentre(road, road.slow - (section.lanes - 1)) - (road.laneWidth / 2) * road.outward
  return inner - (section.median + (index + 0.5) * road.laneWidth) * road.outward
}

/** Metres above the datum of the road surface at a distance. */
export function heightAt(road: Road, distance: number): number {
  const section = sectionAt(road, distance)
  const run = section.end - section.start
  const t = run <= 0 ? 0 : Math.min(1, Math.max(0, (distance - section.start) / run))
  // Eased, so a ramp meets the level road without a kink.
  const eased = t * t * (3 - 2 * t)
  return section.height[0] + (section.height[1] - section.height[0]) * eased
}

/** Anything with a place in height. `level` is the deck; `height` is metres above the datum. */
export interface Levelled {
  level?: number
  height?: number
}

/**
 * Whether two things share a surface closely enough to touch, block or see
 * each other. Different decks never do; nor do two things on one ramp that are
 * further apart in height than a hull is tall.
 */
export function sameLevel(a: Levelled, b: Levelled): boolean {
  return (a.level ?? 0) === (b.level ?? 0) && Math.abs((a.height ?? 0) - (b.height ?? 0)) < CONTACT_HEIGHT
}

/** The crossing a hull at this distance is under or over, if any. */
export function crossingAt(road: Road, distance: number, halfLength = 0): RoadCrossing | undefined {
  return road.crossings.find((crossing) => Math.abs(distance - crossing.distance) <= crossing.width / 2 + halfLength)
}
