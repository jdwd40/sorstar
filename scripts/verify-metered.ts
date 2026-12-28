/**
 * Metered propulsion fuel and local prices (#47).
 * Run as part of `npm run verify`.
 */
import { PLANETS } from '../src/data/gameData'
import { advanceRoadside, createFlight, createRoadside, type FlightInput } from '../src/flight'
import {
  DEPOT_SHARE,
  depotPrice,
  effortLimit,
  fuelBill,
  fuelOf,
  planTrip,
  portPrice,
  rangeOf,
  readFuel,
  routeNeed,
  tankCapacity,
  tankOf,
  tripPlan,
  withTank,
  type FuelChoice,
} from '../src/services/fuelService'
import { createNewGame } from '../src/services/gameService'
import { bookJourney, journeyRoute, syncJourney } from '../src/services/journeyService'
import { migrate } from '../src/services/migrate'
import { buyFuel, fuelOffer, shipTank } from '../src/services/serviceStop'
import { withStep } from '../src/services/shipService'
import { berthOf, leaveStation, requestStation, stationsOn } from '../src/services/stationService'
import { canTravel, tripFuel, type TravelResult } from '../src/services/travelService'
import type { GameState } from '../src/types/game'

type Check = (cond: boolean, label: string) => void

const START = 1_700_000_000_000
const FAST: FlightInput = { cruiseSpeed: 1_000 }
/** Spare units below which the careful pilot of these checks eases back to cruise. Running dry is verify-rescue's. */
const EASE_AT = 1
const near = (a: number, b: number, slack = 1e-6) => Math.abs(a - b) <= slack
const copy = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T

const career = (over: Partial<GameState> = {}, units = 0): GameState => {
  const game = createNewGame()
  return { ...game, ...over, ship: withTank(over.ship ?? game.ship, units) }
}

interface Flown {
  state: GameState
  arrival: TravelResult
  ms: number
  /** The least aboard at any time. */
  lowest: number
}

/** Flies a booked trip to the dock. `frames` are the lengths of the steps, taken in turn. */
function fly(booked: GameState, opts: { byHand?: boolean; frames?: number[]; reload?: boolean; at?: (s: GameState, now: number) => GameState } = {}): Flown {
  const { byHand = false, frames = [50], reload = false, at } = opts
  let state = booked
  let now = START
  let lowest = Infinity
  let spare = Infinity
  for (let i = 0; i < 400_000; i++) {
    now += frames[i % frames.length]
    if (byHand && state.journey && state.journey.control !== 'manual' && !state.journey.roadside.manoeuvre) {
      state = { ...state, journey: { ...state.journey, control: 'manual' } }
    }
    const lane = state.journey!.flight.lane
    const sync = syncJourney(state, now, byHand ? { ...(spare > EASE_AT ? FAST : { cruiseSpeed: 240 }), lane } : {})
    state = sync.state
    // The gauge stops at empty, so an overdraw has to be looked for underneath it.
    const fuel = state.voyage?.fuel
    if (fuel && state.journey && fuel.effort > effortLimit(fuel, journeyRoute(state.journey), state.journey.flight.distance)) {
      throw new Error('more fuel was burned than the trip could spare')
    }
    spare = sync.readout?.fuel?.slack ?? spare
    if (sync.readout?.fuel) lowest = Math.min(lowest, sync.readout.fuel.aboard)
    if (sync.arrival) return { state, arrival: sync.arrival, ms: now - START, lowest }
    if (reload && i % 40 === 0) state = migrate(copy(state))
    if (at) state = at(state, now)
  }
  throw new Error('it never docked')
}

const book = (state: GameState, to: string, choice?: FuelChoice): GameState => {
  const { state: booked, error } = bookJourney(state, to, START, 'chill', choice)
  if (error) throw new Error(error)
  return booked
}

/** Bought, burned and left agree with the tank and with the cash. */
function balances(before: GameState, flown: Flown): boolean {
  const f = flown.arrival.fuel!
  const known = new Set(before.ledger.entries.map((e) => e.id))
  const entries = flown.state.ledger.entries.filter((e) => !known.has(e.id) && e.units !== undefined)
  const bought = f.metered!.boughtAtPort + f.depotUnits
  return (
    near(f.metered!.start, tankOf(before.ship)) &&
    near(f.metered!.start + bought - f.used, f.carriedForward) &&
    near(tankOf(flown.state.ship), f.carriedForward) &&
    before.credits - flown.state.credits === f.cashSpent &&
    entries.reduce((sum, e) => sum + e.units!, 0) === bought &&
    entries.reduce((sum, e) => sum - e.amount, 0) === f.cashSpent
  )
}

export function verifyMetered(check: Check): void {
  verifyPlans(check)
  verifySpeed(check)
  verifyPlaces(check)
  verifyEdges(check)
}

function verifyPlans(check: Check): void {
  const pairs = PLANETS.flatMap((a) => PLANETS.filter((b) => b.id !== a.id).map((b) => [a.id, b.id] as const))
  let bookable = 0
  let sound = 0
  for (const [from, to] of pairs) {
    const plan = tripPlan(career({ planetId: from, credits: 1_000 }), to)
    if (!plan.refusal && plan.stops.length === 0) bookable++
    if (plan.aboard + plan.buy <= plan.capacity && plan.arrival >= 0 && plan.cashDue === fuelBill(plan.buy, portPrice(from))) sound++
  }
  check(
    bookable === pairs.length && sound === pairs.length,
    `fuel: a new ship reaches every world from every other on one tank (${bookable}/${pairs.length}), and no plan overfills it or falls short`,
  )

  const spread = PLANETS.map((p) => portPrice(p.id))
  const road = journeyRoute({ originPlanetId: 'eden', destinationPlanetId: 'aurelia', rules: 'chill' })
  const back = journeyRoute({ originPlanetId: 'aurelia', destinationPlanetId: 'eden', rules: 'chill' })
  const depot = stationsOn(road)[0]
  const cheaper = depotPrice(road, depot) < (portPrice('eden') + portPrice('aurelia')) / 2
  check(
    new Set(spread).size >= 5 && Math.min(...spread) > 0 && cheaper && DEPOT_SHARE < 1 && depotPrice(back, depot) === depotPrice(road, depot),
    `fuel: ports charge ${Math.min(...spread)} to ${Math.max(...spread)} cr a unit, and a depot costs the same in both directions`,
  )

  // A hull that cannot do it in one go has its stops worked out beforehand.
  const small = { ...createNewGame().ship, tankUnits: 1 }
  let planned = 0
  let safe = 0
  for (const [from, to] of pairs) {
    const route = journeyRoute({ originPlanetId: from, destinationPlanetId: to, rules: 'chill' })
    const need = routeNeed(from, to, small)
    const ship = { ...small, tankUnits: Math.ceil(need * 0.7) }
    const plan = planTrip({ route, ship, aboard: 0, credits: 1_000 })
    if (plan.refusal || plan.stops.length === 0) continue
    planned++
    let tank = plan.buy
    let at = 0
    let ok = plan.total === plan.cashDue + plan.reserved
    for (const stop of plan.stops) {
      const berth = stationsOn(route).find((s) => s.exitId === stop.exitId)!.berthDistance
      tank -= (need * (berth - at)) / route.length
      ok &&= tank >= 1 - 1e-6 && tank + stop.units <= tankCapacity(ship) + 1e-6
      tank += stop.units
      at = berth
    }
    tank -= (need * (route.length - at)) / route.length
    if (ok && tank >= 0 && near(tank, plan.arrival)) safe++
  }
  check(
    planned > 10 && safe === planned,
    `fuel: a ship with too small a tank is given stops it can reach, with a unit in hand at each (${safe}/${planned} trips)`,
  )
}

function verifySpeed(check: Check): void {
  const game = career({ credits: 1_000 })
  const cruise = fly(book(game, 'telos', 'full'))
  const fast = fly(book(game, 'telos', 'full'), { byHand: true })
  check(
    fast.ms < cruise.ms && fast.arrival.fuel!.used > cruise.arrival.fuel!.used * 1.2 &&
      near(cruise.arrival.fuel!.used, routeNeed('eden', 'telos', game.ship)) &&
      balances(game, cruise) && balances(game, fast),
    `fuel: by hand and flat out the ship docks in ${Math.round(fast.ms / 1000)} s on ${fast.arrival.fuel!.used.toFixed(1)} units, at cruise in ${Math.round(cruise.ms / 1000)} s on ${cruise.arrival.fuel!.used.toFixed(1)}`,
  )

  const runs = [[16], [33, 50, 7], [100]].map((frames) => fly(book(game, 'telos', 'full'), { byHand: true, frames }))
  const again = fly(book(game, 'telos', 'full'), { byHand: true, reload: true })
  check(
    [...runs, again].every((r) => near(r.arrival.fuel!.used, fast.arrival.fuel!.used, 0.02) && balances(game, r)),
    `fuel: the frame rate and reloading change nothing (${[...runs, again].map((r) => r.arrival.fuel!.used.toFixed(3)).join(', ')} units)`,
  )

  // Half way, then the page is hidden for the rest, and a pause before that.
  let state = book(game, 'telos', 'full')
  let now = START
  while (state.journey!.flight.distance < journeyRoute(state.journey!).length / 2) {
    now += 50
    state = syncJourney(state, now).state
  }
  const held = { ...state, journey: { ...state.journey!, paused: true } }
  const waited = syncJourney(held, now + 3_600_000).state
  const still = shipTank(waited).aboard === shipTank(state).aboard
  const resumed = { ...waited, journey: { ...waited.journey!, paused: false } }
  const hidden = syncJourney(resumed, now + 7_200_000)
  check(
    still && hidden.arrival !== undefined && hidden.arrival !== null && near(hidden.arrival.fuel!.used, cruise.arrival.fuel!.used),
    'fuel: a paused ship burns nothing, and one flown with the page hidden burns the same as one watched',
  )

  // Flown straight, without the game around it: the hold on speed is a rule that can be let go of.
  const road = journeyRoute({ originPlanetId: 'eden', destinationPlanetId: 'telos', rules: 'chill' })
  const effortBy = (control: 'manual' | 'autopilot', mayRunDry: boolean) =>
    advanceRoadside(road, [], { ...createFlight(road), effort: 0 }, createRoadside(), 200_000, {
      control,
      pilot: FAST,
      autopilot: FAST,
      effortLimit: 1_000,
      mayRunDry,
      wallet: { credits: 0, fuelReserve: 0 },
    }).flight.effort!
  check(
    effortBy('manual', false) <= 1_000 && effortBy('manual', true) > 5_000 && effortBy('autopilot', true) <= 1_000,
    'fuel: a pilot can be let fly the tank dry, and the autopilot never is',
  )

  const tight = fly(book(game, 'telos', 'enough'), { byHand: true })
  const some = fly(book(game, 'telos', 'spare'), { byHand: true })
  const loaded = { ...game, cargo: { ...game.cargo, metals: 100 }, ship: { ...game.ship, engineLevel: 5, engineStep: 50 } }
  const heavy = fly(book(loaded, 'telos', 'spare'), { byHand: true, frames: [100] })
  check(
    tight.lowest >= 0 && some.lowest >= 0 && tight.arrival.fuel!.carriedForward >= 0 && some.arrival.fuel!.carriedForward >= 0 &&
      some.arrival.fuel!.metered!.extra > 1 && balances(game, tight) && balances(game, some) && balances(loaded, heavy) && tight.ms > some.ms,
    `fuel: flat out while there is fuel to spare, then at cruise, the ship docks on what was bought (${tight.arrival.fuel!.carriedForward.toFixed(2)} and ${some.arrival.fuel!.carriedForward.toFixed(2)} units left)`,
  )
}

function verifyPlaces(check: Check): void {
  const start = career({ credits: 1_000, planetId: 'ironreach' }, 0.4)
  const prices: number[] = []
  const buyAt = (s: GameState, depot: string): GameState => {
    const journey = s.journey!
    const berth = berthOf(journey)
    if (!berth) return s
    const stopId = journey.flight.holdingStopId!
    const offer = fuelOffer(s, stopId)!
    prices.push(offer.price!)
    const once = buyFuel(s, stopId, offer.id)
    const twice = buyFuel(once.state, stopId, offer.id)
    if (once.error || !twice.error || twice.state !== once.state) throw new Error(`a purchase at ${depot} went wrong: ${once.error}`)
    return leaveStation(migrate(copy(once.state))).state
  }
  const trip = (from: GameState, to: string): Flown => {
    const booked = book(from, to, 'enough')
    const depot = stationsOn(journeyRoute(booked.journey!))[0]
    const asked = requestStation(booked, depot.exitId)
    if (asked.error) throw new Error(asked.error)
    return fly(asked.state, { at: (s) => buyAt(s, depot.name) })
  }
  const out = trip(start, 'aurelia')
  const back = trip(out.state, 'ironreach')
  const again = trip(back.state, 'aurelia')
  check(
    [balances(start, out), balances(out.state, back), balances(back.state, again)].every(Boolean) &&
      out.arrival.fuel!.depotUnits > 0 && new Set(prices).size === 1 && prices.length === 3,
    `fuel: three trips with a depot stop each reconcile to the unit and the credit (${prices.join(', ')} cr a unit there every time)`,
  )

  const calm = tripPlan(career(), 'aurelia')
  const markets = copy(createNewGame().markets)
  for (const id of Object.keys(markets)) markets[id].fuel = { ...markets[id].fuel, price: 999, stock: 0 }
  const upset = career({ markets, cargo: { ...createNewGame().cargo, fuel: 20 } })
  const same = tripPlan(upset, 'aurelia')
  check(
    JSON.stringify(calm) === JSON.stringify(same) && tankOf(book(upset, 'aurelia').ship) >= 0 && book(upset, 'aurelia').cargo.fuel === 20,
    'fuel: the market price of Fuel and a hold full of it change neither the price nor the tank',
  )
}

function verifyEdges(check: Check): void {
  // Fined with little in the bank, then flown fast until nothing is spare.
  let poor = book(career({ credits: 1_000, planetId: 'straton' }), 'telos', 'spare')
  let checkpoint = START
  while (poor.journey!.flight.distance < journeyRoute(poor.journey!).length * 0.2) poor = syncJourney(poor, (checkpoint += 50)).state
  const at = { ...poor.journey!, checkpointAt: START }
  const offence = { id: 'offence-1', patrolId: 'p', speed: 345, speedLimit: 300, distance: 0 }
  poor = {
    ...poor,
    credits: 17,
    journey: { ...at, roadside: { ...at.roadside, patrol: { ...at.roadside.patrol, offence, offences: 1 } } },
  }
  const fined = fly(poor, { byHand: true })
  const wayOut = PLANETS.filter((p) => p.id !== 'telos').some((p) => canTravel(fined.state, p.id, 'chill').ok)
  check(
    wayOut && fined.arrival.fines!.length > 0,
    `fuel: a fine leaves enough to fly on, whatever the pilot burns afterwards (${fined.state.credits} cr and ${tankOf(fined.state.ship).toFixed(1)} units on docking)`,
  )

  const full = career({ credits: 100 }, 60)
  const plan = tripPlan(full, 'telos', 'full')
  const flown = fly(book(full, 'telos', 'full'))
  check(
    plan.buy === 0 && plan.cashDue === 0 && balances(full, flown) && flown.state.credits === 100,
    'fuel: a full tank is not topped up or charged for, and the trip comes out of it',
  )

  // 7 steps up the engine makes for a rate that is no round number.
  const odd = { ...createNewGame().ship, ...withStep(createNewGame().ship, 'engine', 7) }
  const nearly = career({ credits: 100, ship: odd }, 0.35)
  const away = fly(book(nearly, 'telos', 'enough'))
  check(
    balances(nearly, away) && away.arrival.fuel!.carriedForward >= 0 && away.arrival.fuel!.carriedForward < 1 && rangeOf(60, odd) > rangeOf(60, createNewGame().ship),
    `fuel: from ${0.35} units, with an engine that burns ${(routeNeed('eden', 'telos', odd)).toFixed(3)} on the way, the ship docks with ${away.arrival.fuel!.carriedForward.toFixed(3)}`,
  )

  const broke = career({ credits: 1 })
  const refused = bookJourney(broke, 'telos', START, 'chill')
  const quote = tripFuel(broke, 'telos', 'chill')
  check(
    refused.error !== undefined && refused.state === broke && !canTravel(broke, 'telos', 'chill').ok && quote.cashDue > 1,
    `fuel: a trip that cannot be paid for is refused and changes nothing (${refused.error})`,
  )

  const booked = book(career({ credits: 100 }), 'telos')
  const twice = bookJourney(booked, 'telos', START, 'chill')
  check(twice.error !== undefined && twice.state.credits === booked.credits, 'fuel: a trip under way is not charged for again')

  const moved = withTank({ ...createNewGame().ship, tankUnits: 20 }, 35.5)
  check(
    tankOf(moved) === 20 && tankOf(withTank(createNewGame().ship, 35.5)) === 35.5 && tankOf(withTank(createNewGame().ship, -3)) === 0,
    'fuel: what is left moves to another ship, up to what that one holds, and a tank is never below empty',
  )

  // The old rules, and a new-rules flight whose fuel record is damaged or was sold into by an older build.
  const classic = bookJourney(career({ credits: 100 }), 'telos', START)
  const old = fly(classic.state, { byHand: true })
  const paid = 100 - classic.state.credits
  const bad = migrate({ ...copy(booked), voyage: { ...booked.voyage!, fuel: { need: 'x' } } as never })
  const sold = { ...booked, ship: { ...booked.ship, propulsionUnits: booked.ship.propulsionUnits + 10 } }
  const [was, now] = [booked, sold].map((s) => readFuel(fuelOf(s, s.journey!), journeyRoute(s.journey!), s.ship, 0).aboard)
  check(
    old.state.credits <= 100 - paid && old.arrival.fuel!.metered === undefined && classic.state.voyage === null &&
      fly(bad).arrival.fuel!.carriedForward >= 0 && near(now - was, 10),
    'fuel: a trip on the old rules keeps its fixed bill at any speed, a damaged record still docks, and fuel an older build sold is counted',
  )
}
