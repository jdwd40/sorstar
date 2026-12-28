import type { GameState, Journey } from '../types/game'
import {
  SLIP_LENGTH,
  STATION_PLANS,
  cancelExit,
  leaveBerth,
  manoeuvreStopId,
  requestExit,
  type FlightRoute,
  type RouteExit,
  type StationService,
} from '../flight'
import { journeyRoute } from './journeyService'
import { flightHandling } from './massService'

/**
 * The service stops along the highways.
 *
 * Where a stop can be is the route's business: its exits. What is built at one
 * is written once per pair of worlds, in `STATION_PLANS`, so a stop is the same
 * place with the same counters in both directions. An exit with nothing at it is not
 * offered. Nothing here is saved: a flight remembers only the exit it asked for
 * and the berth it rests at.
 */

export type { StationService }

export const SERVICE_NAME: Record<StationService, string> = {
  fuel: 'Fuel depot',
  garage: 'Garage',
  shop: 'Shop',
  freight: 'Freight board',
}

export interface Station {
  exitId: string
  name: string
  services: readonly StationService[]
  exit: RouteExit
  /** Where a visiting ship rests, in route metres. */
  berthDistance: number
}

/** What every stop has besides, on the expansion's roads. */
const ALSO_THERE: readonly StationService[] = ['shop', 'freight']

/** The stops on this road, in the order the ship comes to them. */
export function stationsOn(route: FlightRoute): Station[] {
  const there = STATION_PLANS[`${route.fromId}|${route.toId}`]
  const keepLeft = route.rules === 'keep-left'
  const plans = there ?? STATION_PLANS[`${route.toId}|${route.fromId}`] ?? []
  return plans
    .flatMap(({ name, services, exit: number }) => {
      const exit = route.exits[there ? number - 1 : route.exits.length - number]
      return exit ? [{ exitId: exit.id, name, services: keepLeft ? [...services, ...ALSO_THERE] : services, exit, berthDistance: exit.distance + SLIP_LENGTH }] : []
    })
    .sort((a, b) => a.exit.distance - b.exit.distance)
}

export const stationAt = (route: FlightRoute, exitId: string | null): Station | undefined =>
  stationsOn(route).find((station) => station.exitId === exitId)

/**
 * What calling at a stop adds to a flight on autopilot, for a ship that leaves
 * the berth at once. Every slip road has the same shape, so it is the same at
 * every stop; `verify-stations` flies all of them to hold it to that.
 */
export const DETOUR_MS = 7_300

export interface Berth {
  station: Station
  /** The flight's own name for this stop: what a purchase is made against. */
  stopId: string
}

/** The berth the ship is resting at, open for business; null on the way in, on the way out and anywhere else. */
export function berthOf(journey: Journey | null): Berth | null {
  const m = journey?.roadside.manoeuvre
  if (!journey || m?.owner !== 'service' || m.stage !== 'holding' || m.leave) return null
  const stopId = manoeuvreStopId(m)
  const station = stationAt(journeyRoute(journey), m.refId)
  return station && journey.flight.holdingStopId === stopId ? { station, stopId } : null
}

/** Whether this service can be bought at this stop right now. For a purchase to check before it takes any money. */
export function stopSells(journey: Journey | null, stopId: string, service: StationService): boolean {
  const berth = berthOf(journey)
  return berth?.stopId === stopId && berth.station.services.includes(service)
}

type Change = { state: GameState; error?: string }

/** Applies an answer from the roadside rules to the flight in the save. */
function change(state: GameState, ask: (journey: Journey) => ReturnType<typeof cancelExit>): Change {
  const { journey } = state
  if (!journey) return { state, error: 'There is no flight under way.' }
  const answer = ask(journey)
  if (!answer.ok) return { state, error: answer.reason }
  return { state: { ...state, journey: { ...journey, roadside: answer.roadside } } }
}

/** Whether the player stays at a stop the plan makes anyway. Null if the plan makes no such stop. */
function planToStay(state: GameState, exitId: string | null, stay: boolean): Change | null {
  const { journey, voyage } = state
  const fuel = voyage?.fuel
  if (!journey || !voyage || !fuel?.stops.some((s) => s.exitId === exitId && !s.done)) return null
  return { state: { ...state, voyage: { ...voyage, fuel: { ...fuel, stay } } } }
}

/**
 * Asks to call at a stop still ahead. The ship takes the exit by itself, whoever
 * is flying. At a stop the fuel plan makes anyway, it asks to stay there.
 */
export function requestStation(state: GameState, exitId: string): Change {
  return (
    planToStay(state, exitId, true) ??
    change(state, (journey) => {
      const route = journeyRoute(journey)
      if (!stationAt(route, exitId)) return { ok: false, reason: 'There is no stop at that exit.' }
      return requestExit(route, journey.flight, journey.roadside, exitId, flightHandling(state))
    })
  )
}

const nextPlanned = (state: GameState): string | null => state.voyage?.fuel?.stops.find((s) => !s.done)?.exitId ?? null

/** Flies on after all. Possible until the ship is on the slip road. A stop needed for fuel is still made, and left at once. */
export const cancelStation = (state: GameState): Change =>
  planToStay(state, state.journey?.roadside.request ?? nextPlanned(state), false) ?? change(state, ({ roadside }) => cancelExit(roadside))

/** Leaves the berth, for nothing. The ship goes as soon as there is a gap. Asking to stay was for this stop, not the next. */
export function leaveStation(state: GameState): Change {
  const left = change(state, ({ roadside }) => leaveBerth(roadside))
  const { voyage } = left.state
  if (left.error || !voyage?.fuel?.stay) return left
  return { state: { ...left.state, voyage: { ...voyage, fuel: { ...voyage.fuel, stay: false } } } }
}
