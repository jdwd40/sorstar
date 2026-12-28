import { fastLane, sectionAt, type FlightRoute, type RoadSection } from '../../../flight'

/**
 * Arrows painted on the road, from the same sections the traffic obeys. Both
 * views draw them. No renderer in here.
 */
export interface RoadArrow {
  distance: number
  lane: number
  /** Radians to the left. 0 is straight on. */
  turn: number
}

const MERGE_GAP = 120
const EXIT_GAP = 160
const TURN = 0.55
/** Lanes are pointed out to the pilot from this far before an exit lane opens. */
const APPROACH = 960

const cache = new WeakMap<FlightRoute, RoadArrow[]>()

/** The arrows between two distances. The first roads have none. */
export function arrowsOn(route: FlightRoute, from: number, to: number): RoadArrow[] {
  let all = cache.get(route)
  if (!all) cache.set(route, (all = route.rules === 'keep-left' ? arrows(route) : []))
  return all.filter(({ distance }) => distance >= from && distance < to)
}

function arrows(route: FlightRoute): RoadArrow[] {
  const { road } = route
  const found: RoadArrow[] = []
  const add = (from: number, to: number, gap: number, lanes: number[], turn: number) => {
    for (let distance = from; distance < to; distance += gap) {
      for (const lane of lanes) found.push({ distance, lane, turn })
    }
  }
  const through = (section: RoadSection) => Array.from({ length: section.lanes }, (_, i) => road.slow - i)
  road.sections.forEach((section, i) => {
    const next = road.sections[i + 1]
    if (next && next.lanes < section.lanes) {
      // Into the lane beside it on the left, from every lane that is about to end.
      const kept = road.slow - next.lanes
      add(Math.max(section.start, section.end - 600) + 40, section.end - 20, MERGE_GAP, through(section).filter((lane) => lane <= kept), TURN)
    }
    if (section.slip === 'exit') {
      const before = Math.max(0, section.start - APPROACH)
      if (fastLane(road, before) === fastLane(road, section.start) && !sectionAt(road, before).tunnel) {
        add(before, section.start, APPROACH / 3, through(section), 0)
      }
      add(section.start + 60, section.end, EXIT_GAP, [road.slip], TURN)
      add(section.start + 60, section.end, EXIT_GAP * 2, through(section), 0)
    }
    // A joining lane points back into the road.
    if (section.slip === 'acceleration') add(section.start + 200, section.end - 20, EXIT_GAP, [road.slip], -TURN)
  })
  return found.sort((a, b) => a.distance - b.distance)
}
