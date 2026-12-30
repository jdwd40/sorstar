import { RECOVERY_MS, WRECK_ID, closureFor, crewAt, fastLane, heightAt, laneCentre, recoveryAt, slideAt, SLIDE_MS, type CrashScene, type FlightRoute, type RoadEvent, type TrafficVehicle } from '../../flight'
import { conesOf, type Cone } from './hazards'

/**
 * The picture after a collision (#54), for both views: the crews coming down,
 * the hazard lights, the lanes coned off and the tow. The bridge says all of
 * it in words, so none of this is needed to follow what happens.
 */

/** A vehicle and how far above the road to draw it. `cutUp`: its driver has just been pulled out on (#204). */
export type Lifted = TrafficVehicle & { lift?: number; cutUp?: boolean }

export interface CrashActor {
  vehicle: Lifted
  /** How far off the scene it still is, or is again: 0 is there, 1 is out of sight. */
  away: number
}

export interface CrashPicture {
  actors: CrashActor[]
  /** The recovery ship's line to the hull, once it is made fast. */
  towedBy: Lifted | null
  /** The other ship, if it stands between the two: the line goes over it. */
  over: TrafficVehicle | null
  /** Lanes shut round it from the moment the hazard lights are on. */
  coned: boolean
}

const RECOVERY_SHIP = 'maintenance-rig'
/** The others go up and away as the tow begins. */
const LIFT = 90
/** Where a crew comes in from: how high is out of sight. */
const HIGH = 60

/**
 * Everyone on the road, as drawn. `still` is for less motion: each crew is
 * simply there from its stage on, and stays.
 */
export function crashPicture(route: FlightRoute, crash: CrashScene, vehicles: readonly TrafficVehicle[], still: boolean): CrashPicture {
  const { stage, part } = recoveryAt(crash.ms)
  // Where each crew comes to rest, to tell how far it has yet to come.
  const now = crewAt(route, route.road, crash)
  const rest = crewAt(route, route.road, { ...crash, ms: RECOVERY_MS })
  let towedBy: Lifted | null = null
  const actors = vehicles.map((vehicle): CrashActor => {
    const [here, there] = [now, rest].map((crew) => crew.find((v) => v.id === vehicle.id))
    if (!here || !there) return { vehicle, away: 0 }
    const above = (here.height ?? 0) - (there.height ?? 0)
    const hauls = vehicle.model === RECOVERY_SHIP
    const leaving = stage === 'tow' && !hauls && !still ? LIFT * part * part : 0
    const drawn = { ...vehicle, lift: (vehicle.height ?? 0) - heightAt(route.road, vehicle.distance) - (still ? above : 0) + leaving }
    if (hauls && (still || above < 1)) towedBy = drawn
    return { vehicle: drawn, away: still ? 0 : Math.min(1, (above + leaving) / HIGH) }
  })
  const wreck = vehicles.find((v) => v.id === WRECK_ID)
  const over = wreck && wreck.distance > crash.distance && wreck.lane === crash.lane ? wreck : null
  return { actors, towedBy, over, coned: stage !== 'impact' }
}

/** Far enough round for the ship not to hide the one in front or beside it, and from the side for one that ran into the back of it. */
const ASIDE = [0.7, 0.4] as const
const SIDE_ON = [1.45, 0.2] as const
/** As far round as the walls of a tunnel leave room for, and how far from the ship its ends count. */
const IN_TUNNEL = [0.25, 0.1] as const
const TUNNEL_NEAR = 60
/** There, what is behind the ship shows only if the view looks down at the back of the trailer. */
const AT_THE_BACK = -12

/** How far to turn a view from behind the ship so that both vehicles are in it, and where along the road to look if not ahead. */
export function crashAngle(route: FlightRoute, { distance, lateral, speed, other }: CrashScene): readonly [yaw: number, pitch: number, ahead?: number] {
  // It slides on after the hit, and may come to rest in one.
  const rest = distance + slideAt(speed, SLIDE_MS)
  const tunnel = route.road.sections.some((s) => s.tunnel && s.start < rest + TUNNEL_NEAR && s.end > distance - TUNNEL_NEAR)
  const behind = other.distance + other.length / 2 <= distance
  if (!tunnel && !behind) return ASIDE
  const [yaw, pitch] = tunnel ? IN_TUNNEL : SIDE_ON
  // From over the road, not from beyond its edge, where a town or a wall may stand.
  const middle = (laneCentre(route.road, route.road.slow) + laneCentre(route.road, fastLane(route.road, distance))) / 2
  const turn = lateral >= middle ? yaw : -yaw
  return tunnel && behind ? [turn, pitch, AT_THE_BACK] : [turn, pitch]
}

/** The shut lanes as the roadworks code wants them. */
export function crashCones(route: FlightRoute, crash: CrashScene): { event: RoadEvent; cones: Cone[] } {
  const event = closureFor(route, crash)
  return { event, cones: conesOf(route, event) }
}

/** The truck's own hazard lights, from its middle: at each corner of the cab and the last box, given half its length. */
export const hazardLights = (half: number): [along: number, across: number][] => [[half - 2, 3.4], [half - 2, -3.4], [1 - half, 3.6], [1 - half, -3.6]]
