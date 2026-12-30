import type { FuelStop, GameState, Journey, Ship, VoyageFuel } from '../types/game'
import { PLANETS, PLANET_MAP, distanceBetween } from '../data/gameData'
import { cabOf, trailerOf } from '../data/rigs'
import type { FlightRoute } from '../flight'
import { journeyRoute } from './journeyService'
import { engineSpec } from './shipService'
import { stationsOn, type Station } from './stationService'

/**
 * Metered propulsion fuel, for flights on the expansion's rules.
 *
 * One tank, filled at whatever the place charges, and emptied by the road. At
 * the autopilot's cruise a trip takes what the engine needs per light year and
 * not a drop more, however long it queues or waits. Faster than that every metre
 * costs more, by the square of the speed.
 *
 * What is aboard in flight is worked out, not counted down: fuel loaded, less
 * the share of the road behind, less the extra burned by flying fast. So frames,
 * reloads and a spell on an older build cannot add up to a different answer.
 *
 * Fractions are kept. Fuel is sold in whole units for whole credits, and only a
 * bill or a gauge is ever rounded. The traded Fuel in the hold, its price and
 * its shortages have nothing to do with any of this.
 *
 * Flights on the old rules never come here: see `propulsionService`.
 */

/** Credits a unit at each port, the same on every visit. */
export const PORT_FUEL_PRICE: Readonly<Record<string, number>> = {
  eden: 1,
  ironreach: 0.8,
  vorgon: 0.9,
  korbant: 1,
  telos: 1.1,
  nextera: 1.2,
  straton: 1.3,
  drax: 1.4,
  aurelia: 1.5,
}
const USUAL_PRICE = 1

/** A roadside depot undercuts the two ports it stands between. */
export const DEPOT_SHARE = 0.9
/** Depots that charge something else, by station name. */
export const DEPOT_FUEL_PRICE: Readonly<Record<string, number>> = {}

const tenths = (v: number): number => Math.round(v * 10) / 10

export const portPrice = (planetId: string): number => PORT_FUEL_PRICE[planetId] ?? USUAL_PRICE

export const depotPrice = (route: Pick<FlightRoute, 'fromId' | 'toId'>, station: Pick<Station, 'name'>): number =>
  DEPOT_FUEL_PRICE[station.name] ?? tenths(((portPrice(route.fromId) + portPrice(route.toId)) / 2) * DEPOT_SHARE)

/** Slack for shares of a road that do not come out whole in binary. */
const ROUNDING = 1e-6

/** Whole credits for whole units. */
export const fuelBill = (units: number, price: number): number =>
  units <= 0 ? 0 : Math.max(1, Math.ceil(units * price - ROUNDING))

// --- The tank ------------------------------------------------------------------

/** What the cab and trailer hold between them. */
export const tankCapacity = (ship: Pick<Ship, 'tankUnits' | 'cab' | 'trailer'>): number =>
  typeof ship.tankUnits === 'number' && ship.tankUnits >= 1 ? Math.floor(ship.tankUnits) : cabOf(ship).tank + trailerOf(ship).tank

const clamp = (v: number, low: number, high: number): number => Math.min(high, Math.max(low, v))

/** Units aboard a docked ship, fraction and all. */
export const tankOf = (ship: Pick<Ship, 'propulsionUnits' | 'fuelPart'>): number =>
  ship.propulsionUnits + cleanFuelPart(ship.fuelPart)

/** The part of a unit read from a save. */
export const cleanFuelPart = (raw: unknown): number =>
  typeof raw === 'number' && Number.isFinite(raw) && raw >= 0 && raw < 1 ? raw : 0

/**
 * The ship with this much aboard, up to what it holds. Whole units stay in the
 * field an older build reads; the fraction goes beside it. Also the way to move
 * what is left from one ship to another.
 */
export function withTank(ship: Ship, units: number): Ship {
  const aboard = clamp(Number.isFinite(units) ? units : 0, 0, tankCapacity(ship))
  const whole = Math.floor(aboard + ROUNDING)
  return { ...ship, propulsionUnits: whole, fuelPart: Math.max(0, aboard - whole) }
}

// --- What a trip takes ------------------------------------------------------------

/** Units from one port to another at cruise, fraction and all. */
export function routeNeed(fromId: string, toId: string, ship: Ship): number {
  const [from, to] = [PLANET_MAP[fromId], PLANET_MAP[toId]]
  return !from || !to || from.id === to.id ? 0 : distanceBetween(from, to) * engineSpec(ship).fuelPerLy
}

/** Light years this much fuel is good for at cruise. */
export const rangeOf = (units: number, ship: Ship): number => units / engineSpec(ship).fuelPerLy

/** How much to leave with: enough to arrive, some over for flying faster, or all the tank takes. */
export type FuelChoice = 'enough' | 'spare' | 'full'
/** What "some over" is, as a share of the trip. */
export const SPARE_SHARE = 0.25
/** Aboard on reaching a planned stop, at the least. */
export const STOP_MARGIN_UNITS = 1

export interface TripPlan {
  choice: FuelChoice
  /** Units to the destination at cruise. */
  need: number
  /** Aboard before buying anything. */
  aboard: number
  capacity: number
  /** Credits a unit here. */
  price: number
  /** Whole units bought here, and what they cost. This is all that is charged at departure. */
  buy: number
  cashDue: number
  /** Stops the trip cannot do without, in order. Their cost is set aside, and charged only when the fuel is pumped. */
  stops: FuelStop[]
  reserved: number
  /** `cashDue` and `reserved`: what the player needs in hand. */
  total: number
  /** What will be left on docking, if it is flown at cruise. */
  arrival: number
  /** Light years on what is aboard after buying. */
  range: number
  /** Credits missing, if any. */
  short: number
  /** Why it cannot be booked, in words for the player. Null when it can. */
  refusal: string | null
}

export interface PlanInput {
  route: FlightRoute
  ship: Ship
  /** Units in the tank. */
  aboard: number
  credits: number
  choice?: FuelChoice
}

/**
 * The fuel for a trip: what to buy here, and where to stop if one tank will not
 * do. Without a choice it is the comfortable one, or just enough if that is all
 * the player can pay for. The plan is the quote and the bill both.
 */
export function planTrip(input: PlanInput): TripPlan {
  if (input.choice) return planFor(input, input.choice)
  const spare = planFor(input, 'spare')
  return spare.refusal ? planFor(input, 'enough') : spare
}

function planFor({ route, ship, aboard, credits }: PlanInput, choice: FuelChoice): TripPlan {
  const need = routeNeed(route.fromId, route.toId, ship)
  const capacity = tankCapacity(ship)
  const price = portPrice(route.fromId)
  const room = Math.max(0, Math.floor(capacity - aboard + ROUNDING))
  const must = Math.max(0, Math.ceil(need - aboard - ROUNDING))
  const oneTank = must <= room
  const wanted = Math.max(must, Math.ceil(need * (1 + SPARE_SHARE) - aboard - ROUNDING))
  const buy = !oneTank || choice === 'full' ? room : choice === 'spare' ? Math.min(room, wanted) : must

  const stops = oneTank ? [] : refuelStops(route, ship, need, aboard + buy)
  const cashDue = fuelBill(buy, price)
  const reserved = stops?.reduce((sum, s) => sum + s.cost, 0) ?? 0
  const total = cashDue + reserved
  const short = Math.max(0, total - credits)
  let refusal: string | null = null
  if (need <= 0) refusal = 'Invalid destination.'
  else if (!stops) refusal = `Too far for this truck. A full tank is good for ${Math.floor(rangeOf(capacity, ship))} ly, and no depot is near enough.`
  else if (short > 0) refusal = `Not enough credits for fuel (${total} cr).`
  return {
    choice,
    need,
    aboard,
    capacity,
    price,
    buy,
    cashDue,
    stops: stops ?? [],
    reserved,
    total,
    arrival: Math.max(0, aboard + buy + (stops ?? []).reduce((sum, s) => sum + s.units, 0) - need),
    range: rangeOf(aboard + buy, ship),
    short,
    refusal,
  }
}

/** The fuel for a trip from where the ship is docked. */
export const tripPlan = (state: GameState, destId: string, choice?: FuelChoice): TripPlan =>
  planTrip({
    route: journeyRoute({ originPlanetId: state.planetId, destinationPlanetId: destId, rules: 'chill' }),
    ship: state.ship,
    aboard: tankOf(state.ship),
    credits: state.credits,
    choice,
  })

/** The least it takes to leave a port with this much aboard. What a fine must leave the player. */
export function cheapestWayOut(planetId: string, ship: Ship, aboard: number): number {
  const units = PLANETS.filter((p) => p.id !== planetId).map((p) => Math.ceil(routeNeed(planetId, p.id, ship) - aboard - ROUNDING))
  return fuelBill(Math.min(...units), portPrice(planetId))
}

/** The fewest stops that get there: each time, the furthest depot in reach. Null if there is a gap no tank covers. */
export function refuelStops(
  route: FlightRoute,
  ship: Ship,
  need: number,
  aboard: number,
  from = 0,
): FuelStop[] | null {
  const capacity = tankCapacity(ship)
  const depots = stationsOn(route).filter((s) => s.services.includes('fuel') && s.exit.distance > from)
  const share = (distance: number) => (need * distance) / route.length
  const stops: FuelStop[] = []
  let [at, tank] = [from, aboard]
  while (tank + ROUNDING < share(route.length - at)) {
    const reachable = depots.filter((d) => d.berthDistance > at && share(d.berthDistance - at) + STOP_MARGIN_UNITS <= tank + ROUNDING)
    const next = reachable[reachable.length - 1]
    if (!next) return null
    tank -= share(next.berthDistance - at)
    at = next.berthDistance
    const room = Math.floor(capacity - tank + ROUNDING)
    const units = Math.min(room, Math.ceil(share(route.length - at) + STOP_MARGIN_UNITS - tank - ROUNDING))
    if (units <= 0) return null
    const price = depotPrice(route, next)
    stops.push({ exitId: next.exitId, name: next.name, units, price, cost: fuelBill(units, price) })
    tank += units
  }
  return stops
}

// --- In flight --------------------------------------------------------------------

export interface FuelReading {
  /** As in the record. */
  effort: number
  coasted: number
  /** Units aboard. */
  aboard: number
  /** Units from here to the destination at cruise. */
  needed: number
  /** Units left on docking, if the rest is flown at cruise and the planned stops are made. */
  arrival: number
  /** What can be burned by flying fast before the ship has to save fuel. */
  slack: number
  /** Units burned so far, and how much of that was for speed. */
  burned: number
  extra: number
  /** Light years at cruise. */
  range: number
  capacity: number
  /** Whole units that will go in. */
  room: number
}

/** The fuel record of the flight under way. One without a record, or a damaged one, holds what the old rules would say it does. */
export function fuelOf(state: GameState, journey: Journey): VoyageFuel {
  const saved = state.voyage?.tripId === journey.id ? state.voyage.fuel : undefined
  if (saved) {
    // An older build sells fuel into the spare it knows about. It counts here too.
    const sold = Math.max(0, state.ship.propulsionUnits - saved.spare)
    return sold > 0 ? { ...saved, filled: saved.filled + sold, spare: state.ship.propulsionUnits } : saved
  }
  const need = routeNeed(journey.originPlanetId, journey.destinationPlanetId, state.ship)
  return { need, filled: need + tankOf(state.ship), effort: 0, spare: state.ship.propulsionUnits, stops: [] }
}

/** Units burned by a metre of road at cruise. */
export const perMetre = (fuel: Pick<VoyageFuel, 'need'>, route: Pick<FlightRoute, 'length'>): number =>
  fuel.need / route.length

export function readFuel(fuel: VoyageFuel, route: FlightRoute, ship: Ship, distance: number): FuelReading {
  const rate = perMetre(fuel, route)
  const extra = fuel.effort * rate
  const burned = Math.min(fuel.filled, Math.max(0, (distance - (fuel.coasted ?? 0)) * rate + extra))
  const aboard = fuel.filled - burned
  const needed = Math.max(0, (route.length - distance) * rate)
  const planned = stopsToCome(fuel, route, distance).reduce((sum, s) => sum + s.units, 0)
  const capacity = tankCapacity(ship)
  return {
    effort: fuel.effort,
    coasted: fuel.coasted ?? 0,
    aboard,
    needed,
    arrival: aboard + planned - needed,
    slack: Math.max(0, effortLimit(fuel, route, distance) - fuel.effort) * rate,
    burned,
    extra,
    range: rangeOf(aboard, ship),
    capacity,
    room: Math.max(0, Math.floor(capacity - aboard + ROUNDING)),
  }
}

/**
 * How far flying fast may go: metres' worth of fuel beyond cruise that the ship
 * can spend and still make every planned stop and the dock, buying no more than
 * was approved. Taken from the plan rather than from a gauge, so it is the same
 * number however the flight is cut into frames.
 */
export function effortLimit(fuel: VoyageFuel, route: FlightRoute, distance: number): number {
  const rate = perMetre(fuel, route)
  let filled = fuel.filled + (fuel.coasted ?? 0) * rate
  let least = Infinity
  for (const { berth, units } of stopsToCome(fuel, route, distance)) {
    least = Math.min(least, filled / rate - berth)
    filled += units
  }
  return Math.max(0, Math.min(least, filled / rate - route.length))
}

/** How far along the road, `effort` included, the fuel put in so far is good for. */
export const tankMetres = (fuel: VoyageFuel, route: Pick<FlightRoute, 'length'>): number =>
  fuel.filled / perMetre(fuel, route) + (fuel.coasted ?? 0)

/** The same for each stop still to make, by exit. */
export const plannedFills = (fuel: VoyageFuel, route: Pick<FlightRoute, 'length'>): Record<string, number> =>
  Object.fromEntries(fuel.stops.filter((s) => !s.done).map((s) => [s.exitId, s.units / perMetre(fuel, route)]))

/** The record brought up to where the ship is: road covered since the tank ran dry was covered for nothing. */
export function glided(fuel: VoyageFuel, route: Pick<FlightRoute, 'length'>, distance: number): VoyageFuel {
  const over = distance + fuel.effort - tankMetres(fuel, route)
  return over > ROUNDING ? { ...fuel, coasted: (fuel.coasted ?? 0) + over } : fuel
}

/** The stops the plan still counts on. */
export function stopsToCome(fuel: VoyageFuel, route: FlightRoute, distance: number): { exitId: string; berth: number; units: number }[] {
  return fuel.stops.flatMap((plan) => {
    const berth = plan.done ? undefined : stationsOn(route).find((s) => s.exitId === plan.exitId)?.berthDistance
    return berth === undefined || berth < distance - 1 ? [] : [{ exitId: plan.exitId, berth, units: plan.units }]
  })
}

/** Credits still set aside for stops to come. */
export const stopsReserved = (fuel: VoyageFuel): number =>
  fuel.stops.reduce((sum, s) => sum + (s.done ? 0 : s.cost), 0)

/**
 * The save with this fuel record in it, for a ship this far along. The spare is
 * also left where an older build looks for it.
 */
export function withFuel(state: GameState, fuel: VoyageFuel, route: FlightRoute, distance: number): GameState {
  if (!state.voyage) return state
  // Only what is already aboard: an older build must not be told of fuel not yet bought.
  const { aboard, needed } = readFuel(fuel, route, state.ship, distance)
  const ship = withTank(state.ship, aboard - needed)
  const voyage = { ...state.voyage, fuel: { ...fuel, spare: ship.propulsionUnits } }
  const reserved = stopsReserved(fuel)
  if (reserved > 0) voyage.reserved = reserved
  else delete voyage.reserved
  return { ...state, ship, voyage }
}

/** A fuel record read from a save, or nothing if it cannot be trusted. */
export function cleanVoyageFuel(raw: unknown): VoyageFuel | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const { need, filled, effort, coasted, spare, stops, stay, ...later } = raw as Partial<Record<keyof VoyageFuel, unknown>>
  const amount = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0
  if (!amount(need) || need === 0 || !amount(filled)) return undefined
  return {
    ...later,
    need,
    filled,
    effort: amount(effort) ? effort : 0,
    ...(amount(coasted) && coasted > 0 ? { coasted } : {}),
    spare: amount(spare) ? spare : 0,
    ...(stay === true ? { stay } : {}),
    stops: (Array.isArray(stops) ? (stops as (Partial<FuelStop> | null)[]) : []).flatMap((s) =>
      s && typeof s.exitId === 'string' && amount(s.units) && amount(s.price) && amount(s.cost)
        ? [{ ...s, exitId: s.exitId, name: typeof s.name === 'string' ? s.name : 'Depot', units: s.units, price: s.price, cost: s.cost }]
        : [],
    ),
  }
}
