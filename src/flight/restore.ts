import { CRUISE_LIMIT, LANE_WIDTH, MAX_PACE, TICK_MS } from './constants'
import { createFlight, type FlightState, type FlightStop } from './progress'
import { fastLane, laneCentre } from './road'
import {
  defaultLaneAt,
  distanceAtStandardMs,
  segmentAt,
  standardMsAtDistance,
  standardSpeedAtMs,
  type FlightRoute,
} from './route'

/** How far to either side a saved hull can believably be: the lanes, and a lane beyond for the first roads' sake. */
function lateralBounds(route: FlightRoute, distance: number): [number, number] {
  if (route.rules === 'v7') return [-2 * LANE_WIDTH, 2 * LANE_WIDTH]
  const centres = [laneCentre(route.road, fastLane(route.road, distance)), laneCentre(route.road, route.road.apron)]
  return [Math.min(...centres) - LANE_WIDTH, Math.max(...centres) + LANE_WIDTH]
}

/** Metres of disagreement put down to rounding rather than to a changed road. */
const SAME_PLACE = 1e-3

const within = (v: unknown, low: number, high: number): v is number =>
  typeof v === 'number' && Number.isFinite(v) && v >= low && v <= high

/**
 * A flight read back from a save, made safe to fly on `route`.
 *
 * A saved flight holds both a distance and a place on the timetable. They agree
 * with each other only on the road they were flown on, so if the flight
 * constants are retuned between the save and the load, carrying both across
 * would jump the ship on its first tick. `savedLength` is how long the road was
 * when the flight was saved: the ship keeps its share of the road, and
 * everything else is worked out again from there. On an unchanged road a sound
 * flight comes back exactly as it was saved.
 *
 * Damage costs progress, never the trip: a flight whose position cannot be read
 * starts again from the berth.
 */
export function restoreFlight(route: FlightRoute, raw: unknown, savedLength: unknown): FlightState {
  const fresh = createFlight(route)
  if (!raw || typeof raw !== 'object') return fresh
  const saved = raw as Partial<Record<keyof FlightState, unknown>>
  if (saved.routeId !== route.id || !within(saved.distance, 0, Number.MAX_VALUE)) return fresh

  const scale = within(savedLength, 1, Number.MAX_VALUE) ? route.length / savedLength : 1
  let distance = Math.min(route.length, saved.distance * scale)
  let standardMs = standardMsAtDistance(route, distance)
  const intact =
    scale === 1 &&
    within(saved.standardMs, 0, route.scheduledMs) &&
    Math.abs(distanceAtStandardMs(route, saved.standardMs) - distance) < SAME_PLACE
  if (intact) standardMs = saved.standardMs as number

  const stops: FlightStop[] = []
  for (const entry of Array.isArray(saved.stops) ? (saved.stops as unknown[]) : []) {
    const stop = entry as Partial<FlightStop> | null
    if (!stop || typeof stop.id !== 'string' || !stop.id || stops.some((s) => s.id === stop.id)) continue
    if (typeof stop.distance !== 'number' || !(stop.distance > 0)) continue
    const at = stop.distance * scale
    if (!(at < route.length)) continue
    stops.push({
      id: stop.id,
      distance: at,
      atMs: standardMsAtDistance(route, at),
      cleared: stop.cleared === true,
    })
  }
  stops.sort((a, b) => a.distance - b.distance)

  const held = stops.find(
    (s) => s.id === saved.holdingStopId && !s.cleared && Math.abs(s.distance - distance) < 1,
  )
  if (held) {
    distance = held.distance
    standardMs = held.atMs
  }
  // A stop already behind the ship would pull it backwards to be served.
  for (const stop of stops) {
    if (stop !== held && stop.distance < distance - SAME_PLACE) stop.cleared = true
  }

  const docked = standardMs >= route.scheduledMs
  const segment = segmentAt(route, distance)
  // A lane that is not there, as on a flight carried over from the other road, becomes the one the autopilot keeps.
  const lane =
    route.rules === 'v7'
      ? within(saved.lane, 0, segment.laneCentres.length - 1)
        ? Math.round(saved.lane)
        : segment.defaultLane
      : within(saved.lane, fastLane(route.road, distance), route.road.apron)
        ? Math.round(saved.lane)
        : defaultLaneAt(route, distance)
  const pace = held ? 0 : within(saved.pace, 0, MAX_PACE.cruise) ? saved.pace : 1
  return {
    routeId: route.id,
    elapsedMs: within(saved.elapsedMs, 0, Number.MAX_SAFE_INTEGER) ? saved.elapsedMs : standardMs,
    standardMs,
    carryMs: within(saved.carryMs, 0, TICK_MS) && saved.carryMs < TICK_MS ? saved.carryMs : 0,
    distance: docked ? route.length : distance,
    speed:
      held || docked
        ? 0
        : intact && within(saved.speed, 0, CRUISE_LIMIT * MAX_PACE.cruise)
          ? saved.speed
          : pace * standardSpeedAtMs(route, standardMs),
    pace,
    lane,
    lateral: within(saved.lateral, ...lateralBounds(route, distance)) ? saved.lateral : segment.laneCentres[lane],
    stops,
    holdingStopId: held ? held.id : null,
    docked,
  }
}
