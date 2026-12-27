import type { GameState, Journey } from '../types/game'
import {
  SLIP_LENGTH,
  advanceRoadside,
  cancelExit,
  createFlight,
  createRoadside,
  leaveBerth,
  manoeuvreStopId,
  requestExit,
  type FlightRoute,
  type RouteExit,
} from '../flight'
import { journeyRoute } from './journeyService'

/**
 * The service stops along the highways.
 *
 * Where a stop can be is the route's business: its exits. What is built at one
 * is written here, once per pair of worlds, so a stop is the same place with
 * the same counters in both directions. An exit with nothing at it is not
 * offered. Nothing here is saved: a flight remembers only the exit it asked for
 * and the berth it rests at.
 */

export type StationService = 'fuel' | 'garage'

export const SERVICE_NAME: Record<StationService, string> = {
  fuel: 'Fuel depot',
  garage: 'Garage',
}

interface StationPlan {
  name: string
  services: readonly StationService[]
  /** Which exit it is at, counted from 1, coming from the first world named in the key. */
  exit: number
}

/** Keyed `a|b`, whichever way round reads best. More roads and more stops are more lines. */
const STATIONS: Readonly<Record<string, readonly StationPlan[]>> = {
  'eden|ironreach': [{ name: 'Halfway Orbital', services: ['fuel', 'garage'], exit: 1 }],
}

export interface Station {
  exitId: string
  name: string
  services: readonly StationService[]
  exit: RouteExit
  /** Where a visiting ship rests, in route metres. */
  berthDistance: number
}

/** The stops on this road, in the order the ship comes to them. */
export function stationsOn(route: FlightRoute): Station[] {
  const there = STATIONS[`${route.fromId}|${route.toId}`]
  const plans = there ?? STATIONS[`${route.toId}|${route.fromId}`] ?? []
  return plans
    .flatMap(({ name, services, exit: number }) => {
      const exit = route.exits[there ? number - 1 : route.exits.length - number]
      return exit ? [{ exitId: exit.id, name, services, exit, berthDistance: exit.distance + SLIP_LENGTH }] : []
    })
    .sort((a, b) => a.exit.distance - b.exit.distance)
}

export const stationAt = (route: FlightRoute, exitId: string | null): Station | undefined =>
  stationsOn(route).find((station) => station.exitId === exitId)

const detours = new Map<string, number>()

/** What calling there adds to a flight on autopilot, in ms, for a ship that leaves the berth at once. */
export function detourMs(route: FlightRoute, exitId: string): number {
  const key = `${route.id}/${exitId}`
  let extra = detours.get(key)
  if (extra === undefined) {
    let flight = createFlight(route)
    let roadside = { ...createRoadside(), request: exitId as string | null }
    const input = { control: 'autopilot' as const, wallet: { credits: 0, fuelReserve: 0 } }
    // Twice the timetable is far more than any stop needs.
    for (let ms = 0; ms < route.scheduledMs * 2 && !flight.docked; ms += 1_000) {
      const left = leaveBerth(roadside)
      const step = advanceRoadside(route, [], flight, left.ok ? left.roadside : roadside, 1_000, input)
      flight = step.flight
      roadside = step.roadside
    }
    extra = Math.max(0, flight.elapsedMs - route.scheduledMs)
    detours.set(key, extra)
  }
  return extra
}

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

/** Asks to call at a stop still ahead. The ship takes the exit by itself, whoever is flying. */
export function requestStation(state: GameState, exitId: string): Change {
  return change(state, (journey) => {
    const route = journeyRoute(journey)
    if (!stationAt(route, exitId)) return { ok: false, reason: 'There is no stop at that exit.' }
    return requestExit(route, journey.flight, journey.roadside, exitId)
  })
}

/** Flies on after all. Possible until the ship is on the slip road. */
export const cancelStation = (state: GameState): Change => change(state, ({ roadside }) => cancelExit(roadside))

/** Leaves the berth, for nothing. The ship goes as soon as there is a gap. */
export const leaveStation = (state: GameState): Change => change(state, ({ roadside }) => leaveBerth(roadside))
