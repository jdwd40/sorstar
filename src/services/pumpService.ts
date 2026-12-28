import type { FuelStop, GameState, Journey, VoyageFuel } from '../types/game'
import { withLog } from '../data/gameData'
import { PUMP_MS, manoeuvreStopId, type FlightRoute, type FlightState } from '../flight'
import { fuelBill, glided, readFuel, refuelStops, tankCapacity } from './fuelService'
import { ledgerId, settle } from './ledgerService'
import { DETOUR_MS, stationsOn } from './stationService'

/**
 * The fuel stops approved with a trip, carried out.
 *
 * The ship takes each exit by itself (`RoadsideInput.itinerary`). What happens
 * at the pump is worked out from where the ship has been, not from an event, so
 * a reload, a page hidden for the whole visit or an older build in between
 * cannot lose the fuel or charge for it twice.
 */

/** What a planned stop adds to a trip, for a ship nobody asks to stay. */
export const PLANNED_STOP_MS = DETOUR_MS + PUMP_MS

/** How many fuel stops are still to come. */
export const stopsLeft = (fuel: VoyageFuel): number => fuel.stops.filter((s) => !s.done).length

/** The exits the ship takes by itself. One already behind it stays on the list, so the ship knows to leave when it has filled up. */
export const itineraryOf = (fuel: VoyageFuel, route: FlightRoute, distance: number): string[] =>
  fuel.stops
    .filter((s) => !s.done || route.exits.some((e) => e.id === s.exitId && e.distance <= distance))
    .map((s) => s.exitId)

const berthId = (exitId: string): string => manoeuvreStopId({ owner: 'service', refId: exitId })

/** Whether the approved plan needs this exit. */
export const isPlanned = (state: GameState, exitId: string): boolean =>
  state.voyage?.fuel?.stops.some((s) => s.exitId === exitId && !s.done) ?? false

/** Pays for and pumps whatever the ship has reached, and puts the plan right if a stop was missed. */
export function servePlan(
  state: GameState,
  journey: Journey,
  route: FlightRoute,
  flight: FlightState,
  before: VoyageFuel,
): { state: GameState; fuel: VoyageFuel } {
  let next = state
  let fuel = before
  const stations = stationsOn(route)
  const finish = (exitId: string, filled = fuel.filled) => {
    fuel = { ...fuel, filled, stops: fuel.stops.map((s) => (s.exitId === exitId ? { ...s, done: true } : s)) }
  }

  let missed = false
  for (const stop of before.stops) {
    if (stop.done) continue
    const station = stations.find((s) => s.exitId === stop.exitId)
    const visit = flight.stops.find((s) => s.id === berthId(stop.exitId))
    if (!station || (!visit && flight.distance > station.berthDistance)) {
      finish(stop.exitId)
      missed = true
      continue
    }
    if (!visit || (flight.holdingStopId !== visit.id && !visit.cleared)) continue
    fuel = glided(fuel, route, station.berthDistance)
    const served = pump(next, journey, route, fuel, stop, station.berthDistance)
    next = served.state
    finish(stop.exitId, fuel.filled + served.units)
  }

  // Fuel bought on the way can make a later stop needless; a missed one may need another.
  const gauge = readFuel({ ...fuel, stops: [] }, route, next.ship, flight.distance)
  if (gauge.arrival >= 0) {
    if (fuel.stops.some((s) => !s.done) && missed === false && fuel.filled > before.filled) {
      fuel = { ...fuel, stops: fuel.stops.map((s) => ({ ...s, done: true })) }
    }
  } else if (missed) {
    const again = refuelStops(route, next.ship, fuel.need, gauge.aboard, flight.distance)
    if (again && again.reduce((sum, s) => sum + s.cost, 0) <= next.credits) {
      fuel = { ...fuel, stops: [...fuel.stops.filter((s) => s.done), ...again] }
    }
  }
  return { state: next, fuel }
}

/** One approved fill. The money was set aside at booking; if some of it is gone all the same, the ship still gets its fuel. */
function pump(
  state: GameState,
  journey: Journey,
  route: FlightRoute,
  fuel: VoyageFuel,
  stop: FuelStop,
  berth: number,
): { state: GameState; units: number } {
  const { aboard } = readFuel(fuel, route, state.ship, berth)
  const units = Math.min(stop.units, Math.floor(tankCapacity(state.ship) - aboard + 1e-6))
  const cost = Math.min(fuelBill(units, stop.price), Math.max(0, state.credits))
  if (units <= 0) return { state, units: 0 }
  const paid = settle(state, {
    id: ledgerId.purchase(journey.id, berthId(stop.exitId), 'planned-fuel', 1),
    kind: 'travel',
    amount: -cost,
    text: `Fuel at ${stop.name}`,
    tripId: journey.id,
    units,
    price: stop.price,
  })
  // Already settled means the record of it was lost, not the fuel.
  if (!paid.applied) return { state, units }
  return { state: withLog(paid.state, '⛽', `Pumped ${units} units at ${stop.name} for ${cost} cr, as planned.`), units }
}
