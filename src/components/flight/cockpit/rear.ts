import { SHIP_LENGTH, VEHICLE_MODELS, fastLane, outerLane, segmentAt, type FlightReadout, type FlightRoute, type TrafficVehicle } from '../../../flight'

/** What is behind in one lane: the first that will come up beside the truck. */
export interface RearLane {
  lane: number
  /** Lanes to the driver's right of the truck's own; negative is left, 0 its own. */
  over: number
  /** Metres of clear road to it. 0 is beside the truck, null is nobody near. */
  gap: number | null
  /** How much faster than the truck it is, in m/s. Negative falls back. */
  gaining: number
  /** Seconds until it is beside the truck, or Infinity. */
  seconds: number
}

/** Half a lane: whoever is nearer than this to its middle is in it. */
const HALF_LANE = 15
/** Nobody further back than this is worth a word. */
const REACH = 1_200

/** The lanes open here, from the driver's left to right. */
export function rearLanes(route: FlightRoute, now: FlightReadout, traffic: readonly TrafficVehicle[]): RearLane[] {
  const { laneCentres } = segmentAt(route, now.distance)
  const { road } = route
  const lanes: RearLane[] = []
  for (let lane = fastLane(road, now.distance); lane <= outerLane(road, now.distance); lane++) {
    const seen: RearLane = { lane, over: (lane - now.lane) * road.outward, gap: null, gaining: 0, seconds: Infinity }
    for (const v of traffic) {
      if (v.opposing || v.across || Math.abs(v.lateral - laneCentres[lane]) > HALF_LANE) continue
      const back = now.distance - v.distance
      const reach = (SHIP_LENGTH + v.length) / 2
      if (back <= -reach || back - reach > REACH || (lane === now.lane && back <= 0)) continue
      const gap = Math.max(0, back - reach)
      const gaining = v.speed - now.speed
      const seconds = gap === 0 ? 0 : gaining > 1 ? gap / gaining : Infinity
      // The one that arrives first matters, then the nearest.
      if (seen.gap === null || seconds < seen.seconds || (seconds === seen.seconds && gap < seen.gap)) Object.assign(seen, { gap, gaining, seconds })
    }
    lanes.push(seen)
  }
  return lanes.sort((a, b) => a.over - b.over)
}

/** What the one alongside in the next lane is, by name. `hand` is 1 for the driver's right, -1 for the left. */
export function whoIsBeside(now: { distance: number; lateral: number }, traffic: readonly TrafficVehicle[], hand: 1 | -1): string {
  let nearest: TrafficVehicle | null = null
  const off = (v: TrafficVehicle) => Math.abs(v.distance - now.distance) - v.length / 2
  for (const v of traffic) {
    const across = (v.lateral - now.lateral) * hand
    if (v.opposing || v.across || across < HALF_LANE || across > HALF_LANE * 3) continue
    if (!nearest || off(v) < off(nearest)) nearest = v
  }
  return nearest?.model ? VEHICLE_MODELS[nearest.model].name : 'Someone'
}

/** Nearer than this, in seconds, pulling out in front of it is asking for it. */
export const SOON_S = 4

export function laneName(over: number): string {
  if (over === 0) return 'Your lane'
  const side = over < 0 ? 'left' : 'right'
  return Math.abs(over) === 1 ? `${side === 'left' ? 'Left' : 'Right'} lane` : `${Math.abs(over)} lanes ${side}`
}

/** The same where there is hardly room for it. */
export const laneTag = (over: number): string => (over === 0 ? 'Behind' : `${Math.abs(over) > 1 ? `${Math.abs(over)} ` : ''}${over < 0 ? 'Left' : 'Right'}`)
