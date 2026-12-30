import type { Debt, FuelStop, GameState, Journey, VoyageFuel } from '../types/game'
import { PLANET_MAP, withLog } from '../data/gameData'
import { burnAt, endRescue, lastCall, towToBerth, type FlightRoute } from '../flight'
import {
  STOP_MARGIN_UNITS,
  cheapestWayOut,
  depotPrice,
  fuelBill,
  fuelOf,
  perMetre,
  portPrice,
  rangeOf,
  readFuel,
  refuelStops,
  stopsReserved,
  stopsToCome,
  withFuel,
} from './fuelService'
import { journeyRoute } from './journeyService'
import { ledgerId, settle } from './ledgerService'
import { flightHandling } from './massService'
import { stationsOn, type Station } from './stationService'

/**
 * Running low, and running dry (#51). First the warning, with what slowing down
 * would do and what a stop would cost. Then, on the shoulder with an empty tank,
 * three ways on: fuel brought out, a tow to a depot further along, or the
 * ship's own reserve.
 *
 * None of this is crash recovery. The trip goes on to where it was going, on
 * the day it was due. Nobody without money is left there: what cannot be paid
 * now is billed at port.
 */

type Change = { state: GameState; error?: string }

// --- Before it happens ------------------------------------------------------------

export interface FuelOutlook {
  /** Light years on what is aboard: at the speed being flown, at cruise, and what is left of the trip. */
  atSpeed: number
  atCruise: number
  toGo: number
  /** Whether what is aboard, with the stops already approved, gets there. */
  makesItAtSpeed: boolean
  makesItAtCruise: boolean
  /** Left on docking if the ship slows to cruise, or is handed back, now. */
  arrival: number
  /**
   * `slow-down`: it only gets there at cruise. `take-stop`: it no longer does,
   * and `stop` is the last that is still in reach. `will-run-dry`: nor is any.
   */
  warning: 'slow-down' | 'take-stop' | 'will-run-dry' | null
  /** The revised plan, to be approved before it costs anything. */
  stop: (FuelStop & { distanceAhead: number; affordable: boolean }) | null
}

/** What the fuel aboard is good for, for a ship flying at `pace`. Null with no metered flight under way. */
export function fuelOutlook(state: GameState, pace = 1): FuelOutlook | null {
  const { journey } = state
  if (!journey || journey.rules !== 'chill') return null
  const route = journeyRoute(journey)
  const { distance } = journey.flight
  const fuel = fuelOf(state, journey)
  const gauge = readFuel(fuel, route, state.ship, distance)
  const burn = burnAt(pace)
  const lyPerUnit = rangeOf(1, state.ship)
  const next = target(fuel, route, distance)
  const need = (next.at - distance) * perMetre(fuel, route)
  const makesItAtCruise = gauge.arrival >= -1e-6 && gauge.aboard + 1e-6 >= need
  // What speed burns on the way to a stop is missing after it: the plan fills up by so many units, not to so many.
  const makesItAtSpeed = makesItAtCruise && Math.min(gauge.aboard - need, gauge.arrival) + 1e-6 >= need * (burn - 1)
  const stop = makesItAtCruise ? null : nextStop(state, journey, route, fuel)
  return {
    atSpeed: (gauge.aboard / burn) * lyPerUnit,
    atCruise: gauge.aboard * lyPerUnit,
    toGo: gauge.needed * lyPerUnit,
    makesItAtSpeed,
    makesItAtCruise,
    arrival: gauge.arrival,
    warning: makesItAtSpeed ? null : makesItAtCruise ? 'slow-down' : stop ? 'take-stop' : 'will-run-dry',
    stop,
  }
}

/** Where the ship has to get to on what it has: the next stop approved, or the port. */
function target(fuel: VoyageFuel, route: FlightRoute, distance: number): { at: number; port: boolean } {
  const berths = stopsToCome(fuel, route, distance).map((s) => s.berth).filter((berth) => berth > distance + 1)
  return berths.length > 0 ? { at: Math.min(...berths), port: false } : { at: route.length, port: true }
}

/** The stop that would put a hopeless plan right, if the ship can still make its exit. */
function nextStop(state: GameState, journey: Journey, route: FlightRoute, fuel: VoyageFuel): FuelOutlook['stop'] {
  const { flight } = journey
  const { aboard } = readFuel(fuel, route, state.ship, flight.distance)
  const plan = refuelStops(route, state.ship, fuel.need, aboard, flight.distance)
  const first = plan?.[0]
  const exit = first && route.exits.find((e) => e.id === first.exitId)
  if (!first || !exit || flight.distance > lastCall(route, { ...flight, handling: flightHandling(state) }, exit)) return null
  return { ...first, distanceAhead: exit.distance - flight.distance, affordable: first.cost <= state.credits }
}

/** Puts the stop the player was shown into the plan. It is paid for at the pump, like any other. */
export function approveStop(state: GameState, shown: Pick<FuelStop, 'exitId' | 'units' | 'cost'>): Change {
  const stop = fuelOutlook(state)?.stop
  if (!stop || stop.exitId !== shown.exitId) return { state, error: 'That stop is no longer in reach.' }
  if (stop.units !== shown.units || stop.cost !== shown.cost) return { state, error: 'That price has changed. Please look again.' }
  if (!stop.affordable) return { state, error: `Not enough credits (${stop.cost} cr).` }
  const journey = state.journey!
  const fuel = fuelOf(state, journey)
  const { exitId, name, units, price, cost } = stop
  const stops = [...fuel.stops.filter((s) => s.done && s.exitId !== exitId), { exitId, name, units, price, cost }]
  return {
    state: withLog(
      withFuel(state, { ...fuel, stops }, journeyRoute(journey), journey.flight.distance),
      '⛽',
      `Fuel stop added at ${name}: ${units} units for ${cost} cr.`,
    ),
  }
}

// --- On the shoulder ----------------------------------------------------------------

/** Bringing fuel out: a call-out, and this much over the dearer of the two ports' prices. */
export const DELIVERY_FEE = 60
export const DELIVERY_MARKUP = 1.5
/** Towing on to a depot: a hook-up, and so much a light-year, a part of one counting whole. The fuel is at the depot's price. */
export const TOW_FEE = 40
export const TOW_LY_FEE = 10
/** Flight time a tow is counted as. Nothing on the road was watched meanwhile. */
export const TOW_MS = 20_000

export type RescueKind = 'delivery' | 'tow' | 'reserve'

export interface RescueOffer {
  kind: RescueKind
  title: string
  /** Where the fuel goes in. */
  where: string
  /** Real time until the ship can go, in ms. */
  waitMs: number
  units: number
  /** For all of it, and how much of that is asked for now and how much is billed at port. */
  price: number
  payNow: number
  owed: number
  /** Light years at cruise on what will be aboard, and whether that is enough for the next stop or the port. */
  range: number
  enough: boolean
  /** Why it is not to be had. At least one always is. */
  refusal: string | null
  exitId: string | null
}

/** Whether the ship is standing dry with nothing chosen yet. */
export const isDry = ({ journey }: Pick<GameState, 'journey'>): boolean => {
  const m = journey?.roadside.manoeuvre
  return m?.owner === 'fuel' && m.stage === 'holding' && !m.leave
}

/** The ways on from here, always the same three in the same order. Empty if the ship is not standing dry. */
export function rescueOffers(state: GameState): RescueOffer[] {
  const { journey, ship } = state
  if (!journey || !isDry(state)) return []
  const route = journeyRoute(journey)
  const { distance } = journey.flight
  const fuel = fuelOf(state, journey)
  const rate = perMetre(fuel, route)
  const { aboard, room } = readFuel(fuel, route, ship, distance)
  // The fare out of the port ahead is left to the player, as after a crash.
  const spare = Math.max(0, state.credits - stopsReserved(fuel) - cheapestWayOut(journey.destinationPlanetId, ship, STOP_MARGIN_UNITS))

  const offer = (kind: RescueKind, title: string, where: string, from: number, units: number, price: number, refusal: string | null, exitId: string | null = null): RescueOffer => {
    const payNow = Math.min(price, spare)
    const tank = aboard + units
    return {
      kind, title, where, units, price, payNow, owed: price - payNow, refusal, exitId,
      waitMs: 6_000,
      range: rangeOf(tank, ship),
      enough: tank + 1e-6 >= (target(fuel, route, from).at - from) * rate,
    }
  }
  /** Enough from here to the next stop or the port with a little over, or all that goes in. */
  const wanted = (from: number, most: number) =>
    Math.max(1, Math.min(most, Math.ceil((target(fuel, route, from).at - from) * rate + STOP_MARGIN_UNITS - aboard - 1e-6)))

  const brought = wanted(distance, room)
  const outPrice = Math.max(portPrice(route.fromId), portPrice(route.toId)) * DELIVERY_MARKUP
  const depot = depotAhead(route, distance)
  const filled = depot ? wanted(depot.berthDistance, room) : 0
  const ly = depot ? Math.max(1, Math.ceil(((depot.berthDistance - distance) / route.length) * route.distanceLy)) : 0
  const held = Math.min(room, ship.reserveUnits ?? 0)
  return [
    offer('delivery', 'Fuel brought to you', 'Here, on the shoulder', distance, brought, DELIVERY_FEE + fuelBill(brought, outPrice), null),
    offer(
      'tow', depot ? `Tow to ${depot.name}` : 'Tow to a depot', depot ? `At ${depot.name}, ${ly} ly on` : 'No depot ahead',
      depot?.berthDistance ?? distance, filled,
      depot ? TOW_FEE + TOW_LY_FEE * ly + fuelBill(filled, depotPrice(route, depot)) : 0,
      depot ? null : 'There is no fuel depot between here and port.', depot?.exitId ?? null,
    ),
    offer(
      'reserve', 'Your emergency reserve', 'From your own tank', distance, held, 0,
      ship.reserveUnits === undefined ? 'Not fitted. Truck shops sell one.' : held <= 0 ? 'Already spent. Refill it at a truck shop.' : null,
    ),
  ]
}

const depotAhead = (route: FlightRoute, distance: number): Station | undefined =>
  stationsOn(route).find((s) => s.services.includes('fuel') && s.exit.distance > distance)

/** Takes one of the offers, as it was shown. One for each time the tank runs dry. */
export function takeRescue(state: GameState, shown: Pick<RescueOffer, 'kind' | 'units' | 'price' | 'payNow'>): Change {
  const offer = rescueOffers(state).find((o) => o.kind === shown.kind)
  if (!offer) return { state, error: 'Your truck is not waiting for fuel.' }
  if (offer.refusal) return { state, error: offer.refusal }
  if (offer.units !== shown.units || offer.price !== shown.price || offer.payNow !== shown.payNow) {
    return { state, error: 'That offer has changed. Please look again.' }
  }
  const journey = state.journey!
  const route = journeyRoute(journey)
  const { flight } = journey
  const id = ledgerId.purchase(journey.id, `fuel:${journey.roadside.manoeuvre!.refId}`, 'rescue', 1)
  const text = offer.kind === 'reserve' ? `Emergency reserve used, ${offer.units} units` : `${offer.title}, ${offer.units} units`

  const change = (paid: GameState): GameState => {
    const fuel = fuelOf(paid, journey)
    let next = { ...fuel, filled: fuel.filled + offer.units }
    let moved = { flight, roadside: journey.roadside }
    if (offer.kind === 'tow') {
      const exit = route.exits.find((e) => e.id === offer.exitId)!
      const towed = towToBerth(route, flight, journey.roadside, exit, TOW_MS)
      next = {
        ...next,
        coasted: (fuel.coasted ?? 0) + towed.flight.distance - flight.distance,
        // It has been to this depot now, whether it was going to or not.
        stops: fuel.stops.map((s) => (s.exitId === offer.exitId ? { ...s, done: true } : s)),
      }
      moved = towed
    } else {
      const go = endRescue(journey.roadside)
      if (go.ok) moved = { flight, roadside: go.roadside }
    }
    const debts: Debt[] = offer.owed > 0
      ? [...paid.debts, { id, kind: 'bill', lender: 'Highway fuel rescue', owed: offer.owed, day: paid.day }]
      : paid.debts
    const ship = offer.kind === 'reserve' ? { ...paid.ship, reserveUnits: (paid.ship.reserveUnits ?? 0) - offer.units } : paid.ship
    return withFuel({ ...paid, ship, debts, journey: { ...journey, ...moved } }, next, route, moved.flight.distance)
  }
  const settled = settle(
    state,
    { id, kind: 'travel', amount: -offer.payNow, text, tripId: journey.id, units: offer.units, ...(offer.price > 0 ? { price: Math.round((offer.price / offer.units) * 10) / 10 } : {}) },
    change,
  )
  if (!settled.applied) return { state, error: settled.error ?? 'That has already been done.' }
  const owing = offer.owed > 0 ? `, ${offer.owed} cr to pay at port` : ''
  return { state: withLog(settled.state, '⛽', `Out of fuel on the way to ${PLANET_MAP[journey.destinationPlanetId].name}. ${text}: ${offer.payNow} cr${owing}.`) }
}

