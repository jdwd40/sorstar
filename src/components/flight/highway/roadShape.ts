import {
  LANE_WIDTH,
  heightAt,
  laneCentre,
  opposingCentre,
  sectionAt,
  segmentAt,
  type FlightRoute,
  type RoadSection,
  type TrafficVehicle,
} from '../../../flight'

/**
 * How wide the road is drawn, all along it: the flight model's sections with
 * their steps smoothed into tapers. Both views use it. No renderer in here.
 *
 * Laterals are metres right of the route's own zero, as in the flight model.
 */
export interface RoadShape {
  /** -1 when slips and berths lie to the left (keep left), +1 when to the right. */
  outward: 1 | -1
  /** Left and right edge of the ship's carriageway, with any slip and apron beside it. */
  own(distance: number): [number, number]
  /** The same for the road coming the other way, and how far above the ship's it is. */
  other(distance: number): [number, number]
  otherHeight: number
  /** Width of the hard shoulder outside the slow side, or 0. */
  shoulder(distance: number): number
  /** Laterals of the lines between lanes, on each road. */
  lines(distance: number): number[]
  otherLines(distance: number): number[]
  /** Where an oncoming vehicle is drawn: in its own lane, wherever the taper has put it. */
  oncoming(vehicle: Pick<TrafficVehicle, 'distance' | 'lateral'>): number
  /** Metres above the datum. */
  height(distance: number): number
  /** The section, for what it is dressed as. */
  section(distance: number): RoadSection
}

export const smooth = (low: number, high: number, v: number): number => {
  const t = Math.min(1, Math.max(0, (v - low) / (high - low)))
  return t * t * (3 - 2 * t)
}

/** The first road changes width over this far either side of where its lanes change. */
const FIRST_TAPER = 60
/** Its apron, a lane wide: how far before the docking stretch it opens. */
const FIRST_APRON_LEAD = 230
/** The slip and apron end this far past a berth. The through lanes carry on. */
const SLIP_END = 62

/** Centre of the first road's oncoming side, metres to the left, half its width, and how high it runs. */
export const ONCOMING_LATERAL = -130
export const ONCOMING_HEIGHT = 8
const ONCOMING_HALF = 45

/** A lane is whole for as long as it is open, and tapers over this much of the narrower road beyond. */
export const TAPER = 320
const SLIP_TAPER = 160
export const SHOULDER_WIDTH = 12

export function roadShape(route: FlightRoute): RoadShape {
  return route.rules === 'v7' ? firstShape(route) : keepLeftShape(route)
}

function firstShape(route: FlightRoute): RoadShape {
  const { length } = route
  const edgesOf = (distance: number): [number, number] => {
    const { laneCentres } = segmentAt(route, distance)
    return [laneCentres[0] - LANE_WIDTH / 2, laneCentres[laneCentres.length - 1] + LANE_WIDTH / 2]
  }
  const lanesAt = (distance: number): [number, number] => {
    for (const { end } of route.segments) {
      if (end >= length || Math.abs(distance - end) > FIRST_TAPER) continue
      const before = edgesOf(end - 1)
      const after = edgesOf(end + 1)
      const t = smooth(end - FIRST_TAPER, end + FIRST_TAPER, distance)
      return [before[0] + (after[0] - before[0]) * t, before[1] + (after[1] - before[1]) * t]
    }
    return edgesOf(distance)
  }
  const apronAt = route.segments[route.segments.length - 1].start - FIRST_APRON_LEAD
  const through = segmentAt(route, length / 2).laneCentres
  const inner = through[through.length - 1] + LANE_WIDTH / 2
  const own = (distance: number): [number, number] => {
    const [left, right] = lanesAt(distance)
    const past = Math.max(-distance, distance - length)
    const apron = LANE_WIDTH * smooth(apronAt - FIRST_TAPER, apronAt, distance)
    return [left, right + apron + (inner - right - apron) * smooth(SLIP_END, SLIP_END + 26, past)]
  }
  const nearest = opposingCentre(route.road, length / 2, 0)
  return {
    outward: 1,
    own,
    other: () => [ONCOMING_LATERAL - ONCOMING_HALF, ONCOMING_LATERAL + ONCOMING_HALF],
    otherHeight: ONCOMING_HEIGHT,
    shoulder: () => 0,
    lines: (distance) => {
      const { laneCentres } = segmentAt(route, distance)
      const [left, right] = own(distance)
      return laneCentres
        .slice(1)
        .map((centre, i) => (laneCentres[i] + centre) / 2)
        .filter((line) => line > left + 12 && line < right - 12)
    },
    otherLines: () => [ONCOMING_LATERAL - 15, ONCOMING_LATERAL + 15],
    // The simulation counts oncoming lanes out from a wide median. This road is
    // drawn nearer in, so they take its lanes in the same order.
    oncoming: ({ lateral }) => ONCOMING_LATERAL + (1 - Math.round((nearest - lateral) / LANE_WIDTH)) * LANE_WIDTH,
    height: () => 0,
    section: (distance) => sectionAt(route.road, distance),
  }
}

function keepLeftShape(route: FlightRoute): RoadShape {
  const { road, length } = route
  const { sections, outward, laneWidth } = road
  /** A figure of the section here, or a bigger one of a section nearby, less and less with distance from it. */
  const near = (distance: number, reach: number, read: (section: RoadSection) => number): number => {
    const here = read(sectionAt(road, distance))
    let most = here
    for (const section of sections) {
      const away = Math.max(section.start - distance, distance - section.end)
      if (away > 0 && away < reach) most = Math.max(most, here + (read(section) - here) * (1 - smooth(0, reach, away)))
    }
    return most
  }
  const lanes = (distance: number) => near(distance, TAPER, (section) => section.lanes)
  const slips = (distance: number) => {
    const past = Math.max(-distance, distance - length)
    const wide = near(distance, SLIP_TAPER, (section) => (section.slip === 'none' ? 0 : section.slip === 'port' ? 2 : 1))
    return wide * (1 - smooth(SLIP_END, SLIP_END + 26, past))
  }
  const slowEdge = laneCentre(road, road.slow) + (outward * laneWidth) / 2
  const inner = (distance: number) => slowEdge - outward * laneWidth * lanes(distance)
  const between = (a: number, b: number): [number, number] => (a < b ? [a, b] : [b, a])
  const far = (distance: number) => inner(distance) - outward * sectionAt(road, distance).median
  return {
    outward,
    own: (distance) => between(inner(distance), slowEdge + outward * laneWidth * slips(distance)),
    other: (distance) => between(far(distance), far(distance) - outward * laneWidth * lanes(distance)),
    otherHeight: 0,
    shoulder: (distance) => SHOULDER_WIDTH * (1 - near(distance, 40, (section) => (section.shoulder ? 0 : 1))),
    lines: (distance) => {
      const found: number[] = []
      for (let i = 1; i < lanes(distance) - 0.6; i++) found.push(slowEdge - outward * laneWidth * i)
      for (let i = 0; i < slips(distance) - 0.6; i++) found.push(slowEdge + outward * laneWidth * i)
      return found
    },
    otherLines: (distance) => {
      const found: number[] = []
      for (let i = 1; i < lanes(distance) - 0.6; i++) found.push(far(distance) - outward * laneWidth * i)
      return found
    },
    oncoming: ({ distance, lateral }) => {
      const lane = Math.round((opposingCentre(road, distance, 0) - lateral) * outward / laneWidth)
      return far(distance) - outward * laneWidth * (lane + 0.5)
    },
    height: (distance) => heightAt(road, distance),
    section: (distance) => sectionAt(road, distance),
  }
}
