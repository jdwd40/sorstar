import { advanceRoadside, askOfTraffic, laneNeighbours, readRoadside, type RoadsideEvent, type RoadsideInput, type RoadsideState, type RoadsideStep } from './manoeuvre'
import type { Patrol } from './patrol'
import { readFlight, type FlightReadout, type FlightState } from './progress'
import type { FlightRoute } from './route'
import { HighwayDirector, type TrafficOptions } from './traffic'

/**
 * A flight nobody is watching: a hidden tab, a sleeping phone, a reload.
 *
 * The time away is flown through the same traffic as the time on screen, by
 * the same autopilot, a tenth of a second at a time. So a ship left behind an
 * ore train is still behind it when its pilot comes back: looking away is not
 * a way past (#49). Nothing here is saved. The traffic is laid again from the
 * journey's seed, as it is whenever the flight deck opens.
 */

/** How much is flown between looks at the traffic. The flight deck looks every frame; this is as coarse as its slowest. */
export const UNATTENDED_STEP_MS = 100

/**
 * The most time away that is flown through traffic, as a multiple of the
 * timetable. Every flight has docked long before. One still waiting after that
 * is at rest off the road - at a berth, for its pilot - and the rest of the
 * time away passes it by without any traffic being simulated at all.
 */
const UNATTENDED_MOST = 4

/**
 * `advanceRoadside` for a stretch of time with no flight deck: the autopilot
 * has the ship, and traffic made here stands in for what the deck would have
 * passed in. `input.autopilot` and `input.neighbours` are ignored.
 */
export function advanceUnattended(
  route: FlightRoute,
  seed: number,
  patrols: readonly Patrol[],
  startFlight: FlightState,
  startRoadside: RoadsideState,
  elapsedMs: number,
  input: RoadsideInput,
  options: TrafficOptions = {},
): RoadsideStep {
  const offered = Number.isFinite(elapsedMs) && elapsedMs > 0 ? elapsedMs : 0
  if (offered === 0 || input.paused || startFlight.routeId !== route.id || startFlight.docked) {
    return advanceRoadside(route, patrols, startFlight, startRoadside, elapsedMs, { ...input, control: 'autopilot' })
  }
  const director = new HighwayDirector(route, seed, options)
  let flight = startFlight
  let roadside = startRoadside
  let control: RoadsideStep['control'] = 'autopilot'
  let charged = 0
  let simulatedMs = 0
  let discardedMs = 0
  const events: RoadsideEvent[] = []
  const read = (): FlightReadout => ({ ...readFlight(route, flight), roadside: readRoadside(route, patrols, flight, roadside, input.closures) })
  let now = read()
  let vehicles = director.follow(now, askOfTraffic(now))
  // A planned stop fills the tank the moment the ship is at rest there, and the next slice has to know.
  let { tankMetres } = input
  const take = (step: RoadsideStep): void => {
    const stopped = step.events.some((e) => e.type === 'manoeuvre' && e.owner === 'service' && e.stage === 'holding')
    if (stopped && tankMetres !== undefined) tankMetres += input.fills?.[step.roadside.manoeuvre?.refId ?? ''] ?? 0
    flight = step.flight
    roadside = step.roadside
    control = step.control
    charged += step.charged
    simulatedMs += step.simulatedMs
    discardedMs += step.discardedMs
    events.push(...step.events)
  }

  let left = offered
  let budget = route.scheduledMs * UNATTENDED_MOST
  while (left > 0 && budget > 0 && !flight.docked) {
    const slice = Math.min(UNATTENDED_STEP_MS, left)
    const asked = director.input()
    take(
      advanceRoadside(route, patrols, flight, roadside, slice, {
        ...input,
        tankMetres,
        control: 'autopilot',
        pilot: undefined,
        autopilot: { lane: asked.lane, speedCap: asked.speedCap, cruiseSpeed: asked.cruiseSpeed },
        neighbours: laneNeighbours(vehicles, route.road),
      }),
    )
    left -= slice
    budget -= slice
    now = read()
    vehicles = director.follow(now, askOfTraffic(now))
  }
  if (left > 0) {
    take(advanceRoadside(route, patrols, flight, roadside, left, { ...input, tankMetres, control: 'autopilot', pilot: undefined, autopilot: {}, neighbours: undefined }))
  }
  return { flight, roadside, control, charged, events, simulatedMs, discardedMs }
}
