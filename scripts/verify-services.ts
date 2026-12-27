/**
 * Checks for the roadside services: prepaid propulsion fuel and engine
 * condition. Run alone with `node --import tsx scripts/verify-services.ts`.
 *
 * The rules are plain functions that no part of the game calls yet, so a small
 * stand-in save below joins them to the real trading, travel and flight code
 * the way the game will. Nothing here is a copy of a rule: a check that needs a
 * price, a tank or an acceleration asks the service for it.
 */
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createNewGame } from '../src/services/gameService'
import { buyCommodity, sellCommodity } from '../src/services/marketService'
import { arrive, travelCost } from '../src/services/travelService'
import { generateContract } from '../src/services/contractService'
import { buyUpgrade } from '../src/services/playerService'
import { journeyRoute } from '../src/services/journeyService'
import {
  FUEL_PACK_PRICE,
  FUEL_PACK_UNITS,
  TANK_CAPACITY,
  bookTripFuel,
  buyFuelPack,
  cleanReservedUnits,
  cleanStoredUnits,
  committedUnits,
  quoteFuelPack,
  quoteTripFuel,
  readTank,
  routeFuelUnits,
  summariseTripFuel,
  type DepotVisit,
  type FlightFuel,
  type FuelReceipt,
} from '../src/services/propulsionService'
import {
  FULL_CONDITION,
  STRAIN_GRACE_MS,
  cleanCondition,
  cleanStrainMs,
  conditionPercent,
  engineLoad,
  overtakingMultiplier,
  paceGain,
  payForRepair,
  quoteRepair,
  repairCost,
  wearEngine,
  type EngineWear,
  type GarageVisit,
  type RepairReceipt,
} from '../src/services/engineConditionService'
import { ENGINE_UPGRADES, PLANETS, PLANET_MAP, distanceBetween, fuelCostBetween } from '../src/data/gameData'
import {
  CRUISE_SPEED,
  MAX_PACE,
  PACE_GAIN_PER_SECOND,
  TICK_MS,
  addStop,
  advanceFlight,
  createFlight,
  readFlight,
  type FlightRoute,
  type FlightState,
} from '../src/flight'
import type { CommodityId, GameState } from '../src/types/game'

type Check = (cond: boolean, label: string) => void

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)
const copy = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T
const near = (a: number, b: number, by = 1e-6): boolean => Math.abs(a - b) <= by

function must<T extends { ok: boolean }>(result: T): Extract<T, { ok: true }> {
  if (!result.ok) throw new Error(`Expected this to be allowed: ${JSON.stringify(result)}`)
  return result as Extract<T, { ok: true }>
}

const refused = (result: { ok: boolean; reason?: string }): string => (result.ok ? '' : (result.reason ?? ''))

// --- The stand-in save -----------------------------------------------------

/** A save with the new fields beside it, as they will be once wired in. */
interface Save {
  game: GameState
  stored: number
  condition: number
  flight: (FlightFuel & { id: string; toId: string; days: number; progress: number }) | null
  fuelReceipts: FuelReceipt[]
  repairReceipts: RepairReceipt[]
}

const newSave = (credits?: number): Save => {
  const game = createNewGame()
  return {
    game: credits === undefined ? game : { ...game, credits },
    stored: 0,
    condition: FULL_CONDITION,
    flight: null,
    fuelReceipts: [],
    repairReceipts: [],
  }
}

function depart(save: Save, toId: string): Save {
  const { game } = save
  const booking = must(
    bookTripFuel({
      fromId: game.planetId,
      toId,
      engineLevel: game.ship.engineLevel,
      stored: save.stored,
      credits: game.credits,
    }),
  )
  const trip = game.stats.tripsMade
  return {
    ...save,
    game: { ...game, credits: booking.credits, stats: { ...game.stats, tripsMade: trip + 1 } },
    stored: booking.stored,
    flight: {
      ...booking.flight,
      id: `${game.planetId}>${toId}#${trip}`,
      toId,
      days: distanceBetween(PLANET_MAP[game.planetId], PLANET_MAP[toId]),
      progress: 0,
    },
    fuelReceipts: [],
    repairReceipts: [],
  }
}

/** Resting at the first services on the road, wherever that exit really is. */
function atServices(save: Save): Save {
  const flight = save.flight!
  const route = journeyRoute({ originPlanetId: save.game.planetId, destinationPlanetId: flight.toId })
  return { ...save, flight: { ...flight, progress: route.exits[0].distance / route.length } }
}

const depot = (save: Save): DepotVisit => ({
  credits: save.game.credits,
  stored: save.stored,
  reserved: save.flight!.reserved,
  progress: save.flight!.progress,
  visitId: `${save.flight!.id}/exit-1`,
  packsBought: save.fuelReceipts.length,
})

const garage = (save: Save): GarageVisit => ({
  credits: save.game.credits,
  condition: save.condition,
  visitId: `${save.flight!.id}/exit-1`,
  repairsDone: save.repairReceipts.length,
})

/** Presses "buy" on an offer. A refusal leaves the save alone, as `act` does. */
function pressBuy(save: Save, offerId: string): Save {
  const bought = buyFuelPack(depot(save), offerId)
  if (!bought.ok) return save
  return {
    ...save,
    game: { ...save.game, credits: bought.credits },
    stored: bought.stored,
    fuelReceipts: [...save.fuelReceipts, bought.receipt],
  }
}

function pressRepair(save: Save, offerId: string): Save {
  const done = payForRepair(garage(save), offerId)
  if (!done.ok) return save
  return {
    ...save,
    game: { ...save.game, credits: done.credits },
    condition: done.condition,
    repairReceipts: [...save.repairReceipts, done.receipt],
  }
}

function dock(save: Save): Save {
  const { toId, days } = save.flight!
  return { ...save, game: arrive(save.game, toId, days), flight: null }
}

function trade(save: Save, action: 'buy' | 'sell', id: CommodityId, qty: number): Save {
  const result = (action === 'buy' ? buyCommodity : sellCommodity)(save.game, id, qty)
  if (result.error) throw new Error(result.error)
  return { ...save, game: result.state }
}

/** What a browser reload leaves: the JSON, with the new fields made safe. */
function reload(save: Save): Save {
  const raw = copy(save)
  return {
    ...raw,
    stored: cleanStoredUnits(raw.stored),
    condition: cleanCondition(raw.condition),
    flight: raw.flight && { ...raw.flight, reserved: cleanReservedUnits(raw.flight.reserved, raw.flight.paid) },
  }
}

// --- Prepaid fuel ----------------------------------------------------------

function verifyFuel(check: Check): void {
  // Every road, every engine, nothing stored: today's bill to the credit.
  const game = createNewGame()
  let sameBill = true
  let sameBooking = true
  let fits = true
  let longest = 0
  for (const from of PLANETS) {
    for (const to of PLANETS) {
      if (from.id === to.id) continue
      for (const { level } of ENGINE_UPGRADES) {
        const at = { ...game, planetId: from.id, ship: { ...game.ship, engineLevel: level } }
        const today = travelCost(at, to.id)
        const trip = { fromId: from.id, toId: to.id, engineLevel: level, stored: 0 }
        const quote = quoteTripFuel(trip)
        if (quote.cashDue !== today || quote.required !== today || quote.standardCost !== today) sameBill = false
        const exact = bookTripFuel({ ...trip, credits: today })
        const short = bookTripFuel({ ...trip, credits: today - 1 })
        if (!exact.ok || exact.credits !== 0 || refused(short) !== `Not enough credits for fuel (${today} cr).`) {
          sameBooking = false
        }
        if (quote.required > TANK_CAPACITY) fits = false
        longest = Math.max(longest, quote.required)
      }
    }
  }
  check(sameBill, 'services: with no stored fuel all 72 trips at all 6 engine levels cost what they cost today')
  check(sameBooking, 'services: ... exact funds pay the bill to 0 cr, and one credit less is refused in the same words')
  check(fits, `services: the thirstiest trip (${longest} units) fits in the ${TANK_CAPACITY}-unit tank`)
  check(
    quoteTripFuel({ fromId: 'eden', toId: 'ironreach', engineLevel: 0, stored: 0 }).cashDue === 18,
    'services: Eden to Ironreach still costs a starter 18 cr',
  )

  // 1.5 units per ly: half units are rounded once, for the trip, not per ly or at the till.
  const byDistance = new Map<number, [string, string]>()
  for (const a of PLANETS) for (const b of PLANETS) if (a !== b) byDistance.set(distanceBetween(a, b), [a.id, b.id])
  const topTier = [2, 3, 4, 5, 6, 7, 8, 9].map((ly) => {
    const [from, to] = byDistance.get(ly)!
    return routeFuelUnits(from, to, 5)
  })
  check(same(topTier, [3, 5, 6, 8, 9, 11, 12, 14]), `services: level 5 burns whole units over 2-9 ly (${topTier.join(', ')})`)
  const [threeFrom, threeTo] = byDistance.get(3)!
  const partTank = [0, 1, 4, 5, 6].map((stored) => {
    const q = quoteTripFuel({ fromId: threeFrom, toId: threeTo, engineLevel: 5, stored })
    return [q.fromTank, q.cashDue, q.storedAfter]
  })
  check(
    same(partTank, [[0, 5, 0], [1, 4, 0], [4, 1, 0], [5, 0, 0], [5, 0, 1]]),
    'services: ... and a part-filled tank takes exactly its units off that rounded bill',
  )

  // The issue's worked example, on the real first route.
  let trip = depart(newSave(), 'ironreach')
  const start = newSave().game.credits
  check(start - trip.game.credits === 18 && trip.stored === 0, 'services: the starter flight costs 18 cr at departure')
  trip = atServices(trip)
  const before = trip
  const unquoted = copy(trip)
  const offer = quoteFuelPack(depot(trip))
  check(
    offer.units === 10 && offer.cost === 9 && offer.refusal === null && offer.storedAfter === 10,
    'services: the depot offers 10 units for 9 cr',
  )
  trip = pressBuy(trip, offer.id)
  const receipts = trip.fuelReceipts
  const flight = trip.flight!
  const summary = summariseTripFuel(flight, receipts, trip.stored)
  check(
    before.game.credits - trip.game.credits === 9 &&
      same(receipts, [{ kind: 'fuel', id: offer.id, units: 10, cost: 9 }]) &&
      start - trip.game.credits === summary.cashSpent,
    'services: ... takes 9 cr, and the receipts add up to every credit that left the account',
  )
  check(
    same(summary, {
      used: 18,
      usedCost: 18,
      fromTank: 0,
      paidAtDeparture: 18,
      depotUnits: 10,
      depotCost: 9,
      cashSpent: 27,
      carriedForward: 10,
    }),
    'services: ... and the arrival lines keep the fuel used apart from the cash paid and the fuel carried on',
  )
  const landed = dock(trip)
  check(landed.game.credits === trip.game.credits, 'services: docking charges nothing more for the first flight')
  const back = depart(landed, 'eden')
  const homeQuote = quoteTripFuel({ fromId: 'ironreach', toId: 'eden', engineLevel: 0, stored: landed.stored })
  check(
    homeQuote.cashDue === 8 && homeQuote.fromTank === 10 && homeQuote.standardCost === 18 && back.stored === 0,
    'services: the return trip is quoted at 8 cr due for 18 units, 10 of them from the tank',
  )
  check(
    start - back.game.credits === 35 && landed.game.credits - back.game.credits === homeQuote.cashDue,
    `services: 18 + 9 + 8 = ${start - back.game.credits} cr over the two legs, not 36`,
  )
  const homeSummary = summariseTripFuel(back.flight!, back.fuelReceipts, back.stored)
  check(
    homeSummary.fromTank === 10 && homeSummary.cashSpent === 8 && homeSummary.usedCost === 18,
    'services: ... and the second receipt charges 8 cr, with no part of the depot bill on it again',
  )

  // Burning the reserve.
  const burn = Array.from({ length: 1001 }, (_, i) => committedUnits(18, i / 1000))
  check(
    burn[0] === 18 && burn[500] === 9 && burn[1000] === 0 && burn.every((u, i) => i === 0 || u <= burn[i - 1]),
    'services: the reserve burns down from 18 to 0 with progress and never goes back up',
  )
  check(
    burn.slice(0, 1000).every((u, i) => u >= 18 * (1 - i / 1000) - 1e-6 && u > 0),
    'services: ... and always holds at least what the rest of the road needs',
  )
  check(
    committedUnits(18, Number.NaN) === 18 && committedUnits(18, 7) === 0 && committedUnits(18, -1) === 18,
    'services: a progress that makes no sense never leaves the ship short',
  )
  const route = journeyRoute({ originPlanetId: 'eden', destinationPlanetId: 'ironreach' })
  const gentle = fly(route, FULL_CONDITION, () => 1)
  const flatOut = fly(route, FULL_CONDITION, () => MAX_PACE.cruise)
  const halfway = (run: Run) => run.trace.find((p) => p.progress >= 0.5)!.progress
  check(
    flatOut.docked &&
      gentle.docked &&
      flatOut.ms < gentle.ms - 5_000 &&
      committedUnits(18, halfway(flatOut)) === committedUnits(18, halfway(gentle)) &&
      [flatOut, gentle].every((run) => committedUnits(18, run.trace[run.trace.length - 1].progress) === 0),
    'services: a flat-out flight is at the same fuel at the same place as the autopilot, and both dock on the reserve',
  )

  // Tank space.
  const visit = (over: Partial<DepotVisit>): DepotVisit => ({
    credits: 1000,
    stored: 0,
    reserved: 0,
    progress: 0,
    visitId: 'v',
    packsBought: 0,
    ...over,
  })
  const tryBuy = (over: Partial<DepotVisit>) => {
    const v = visit(over)
    return buyFuelPack(v, quoteFuelPack(v).id)
  }
  const full = quoteFuelPack(visit({ stored: 42, reserved: 18 }))
  check(
    full.tank.freeSpace === 0 && full.refusal === 'The tank is full.' && !tryBuy({ stored: 42, reserved: 18 }).ok,
    'services: 42 units stored and 18 committed is a full tank, and a full tank buys nothing',
  )
  check(
    tryBuy({ stored: 42, reserved: 18, progress: 0.5 }).ok === false &&
      refused(tryBuy({ stored: 42, reserved: 18, progress: 0.5 })).includes('9 of 10') &&
      must(tryBuy({ stored: 41, reserved: 18, progress: 0.5 })).stored === 51,
    'services: 9 units of space refuses a 10-unit pack and says so; 10 units takes it and fills the tank exactly',
  )
  check(
    must(tryBuy({ stored: 50 })).stored === TANK_CAPACITY && !tryBuy({ stored: 51 }).ok,
    'services: with nothing committed the limit is 60 stored units',
  )
  // Filling up at every stage of a trip, over and over, on every reserve there is.
  let withinTank = true
  for (let reserved = 1; reserved <= longest; reserved++) {
    for (let step = 0; step <= 20; step++) {
      let v = visit({ reserved, progress: step / 20 })
      for (let packs = 0; packs < 10; packs++) {
        const bought = buyFuelPack(v, quoteFuelPack(v).id)
        if (!bought.ok) break
        v = { ...v, credits: bought.credits, stored: bought.stored, packsBought: v.packsBought + 1 }
      }
      const tank = readTank(v)
      if (tank.aboard > TANK_CAPACITY || tank.freeSpace >= FUEL_PACK_UNITS) withinTank = false
      if (1000 - v.credits !== v.packsBought * FUEL_PACK_PRICE) withinTank = false
    }
  }
  check(withinTank, 'services: buying until refused, anywhere on any trip, never overfills the tank or misses a pack that fits')

  // Funds.
  check(must(tryBuy({ credits: 9 })).credits === 0, 'services: exactly 9 cr buys a pack and leaves 0')
  check(
    refused(tryBuy({ credits: 8 })) === 'Not enough credits (9 cr required).',
    'services: 8 cr does not, and says what is needed',
  )
  const broke = atServices(depart(newSave(18), 'ironreach'))
  const brokeAfter = pressBuy(broke, quoteFuelPack(depot(broke)).id)
  check(
    broke.game.credits === 0 && same(brokeAfter, broke) && dock(brokeAfter).game.planetId === 'ironreach',
    'services: a player who spent the last credit on departure is refused at the depot and still docks',
  )

  check(
    same(before, unquoted) && same(quoteFuelPack(depot(before)), offer),
    'services: looking at an offer and leaving charges nothing, however often',
  )

  // Double taps and reloads.
  const twice = pressBuy(pressBuy(before, offer.id), offer.id)
  check(
    twice.game.credits === before.game.credits - 9 && twice.stored === 10 && twice.fuelReceipts.length === 1,
    'services: a double tap on the same offer pays once',
  )
  const reloaded = reload(twice)
  check(same(reloaded, twice), 'services: a confirmed purchase comes back from a save exactly as it was')
  check(
    same(pressBuy(reloaded, offer.id), reloaded),
    'services: ... and the tap that paid for it cannot be replayed after the reload',
  )
  const lost = pressBuy(reload(before), offer.id)
  check(same(lost, pressBuy(before, offer.id)), 'services: a reload from before the payment can still buy it, once')
  const second = pressBuy(reloaded, quoteFuelPack(depot(reloaded)).id)
  check(
    second.stored === 20 && second.game.credits === before.game.credits - 18 && second.fuelReceipts[1].id !== offer.id,
    'services: a second pack, asked for again, is a second purchase with its own receipt',
  )
  check(
    !buyFuelPack({ ...depot(before), visitId: 'another-stop' }, offer.id).ok,
    'services: an offer from one stop is no good at another',
  )

  // An engine upgrade between legs.
  const rich = { ...landed, game: { ...landed.game, credits: 5_000 } }
  const upgraded = { ...rich, game: buyUpgrade(rich.game, 'engine').state }
  const thrifty = quoteTripFuel({ fromId: 'ironreach', toId: 'eden', engineLevel: 1, stored: upgraded.stored })
  check(
    upgraded.stored === 10 && thrifty.required === 15 && thrifty.fromTank === 10 && thrifty.cashDue === 5,
    'services: after an engine upgrade the next leg needs 15 units, and the 10 stored still count one for one',
  )
  const topEngine = { ...landed, game: { ...landed.game, ship: { ...landed.game.ship, engineLevel: 5 } } }
  const free = depart(topEngine, 'eden')
  check(
    free.game.credits === topEngine.game.credits && free.stored === 5 && free.flight!.reserved === 5,
    'services: ... at level 5 the tank covers the whole trip: nothing to pay, and 5 units carry on',
  )
  const penniless = bookTripFuel({ fromId: 'ironreach', toId: 'eden', engineLevel: 5, stored: 10, credits: 0 })
  check(penniless.ok, 'services: a trip the tank covers can be flown with no credits at all')

  // The commodity named Fuel is cargo.
  const hauler = trade(newSave(), 'buy', 'fuel', 12)
  const haulerFlight = atServices(depart(hauler, 'ironreach'))
  check(
    hauler.game.cargo.fuel === 12 &&
      hauler.game.credits - haulerFlight.game.credits === 18 &&
      same(quoteFuelPack(depot(haulerFlight)).tank, offer.tank),
    'services: 12 units of market Fuel in the hold change neither the bill nor the tank space',
  )
  const topped = pressBuy(haulerFlight, quoteFuelPack(depot(haulerFlight)).id)
  check(
    same({ ...topped.game, credits: 0 }, { ...haulerFlight.game, credits: 0 }),
    'services: a top-up changes credits and nothing else: hold, cost basis, trading profit and contracts stay put',
  )

  // Contract fees are priced on the standard route cost.
  const board = (g: GameState) => PLANETS.map((p) => [0, 1, 2].map((slot) => generateContract(g, p.id, 5, slot)))
  let fees = true
  for (const { level } of ENGINE_UPGRADES) {
    const g = { ...game, ship: { ...game.ship, engineLevel: level } }
    for (const to of PLANETS) {
      if (to.id === g.planetId) continue
      const q = quoteTripFuel({ fromId: g.planetId, toId: to.id, engineLevel: level, stored: TANK_CAPACITY })
      if (q.standardCost !== fuelCostBetween(g.planetId, to.id, level) || q.cashDue !== 0) fees = false
    }
  }
  check(
    fees && same(board(topped.game), board(haulerFlight.game)),
    'services: a full tank leaves the standard route cost, and so every delivery fee, where it was',
  )

  // Epic baseline, with and without a stop at the depot.
  const roundTrip = (stop: boolean): Save => {
    let s = trade(newSave(), 'buy', 'food', 12)
    s = atServices(depart(s, 'ironreach'))
    if (stop) s = pressBuy(s, quoteFuelPack(depot(s)).id)
    s = trade(trade(dock(s), 'sell', 'food', 12), 'buy', 'metals', 12)
    return trade(dock(depart(s, 'eden')), 'sell', 'metals', 12)
  }
  const tradingSide = (g: GameState) => ({ ...g, credits: 0, createdAt: 0, updatedAt: 0 })
  const plain = roundTrip(false)
  const stopped = roundTrip(true)
  check(
    plain.game.credits === 1_603 && plain.game.stats.tradingProfit === 439 && plain.game.day === 7,
    `services: with no depot visit the first round trip still ends at 1,603 cr with 439 cr of trading profit (${plain.game.credits}, ${plain.game.stats.tradingProfit})`,
  )
  check(
    stopped.game.credits === 1_604 && same(tradingSide(stopped.game), tradingSide(plain.game)),
    'services: with one top-up it ends 1 cr better off, and is otherwise the same game',
  )

  // Old and damaged saves.
  check(
    [undefined, null, 'x', Number.NaN, -3].every((v) => cleanStoredUnits(v) === 0) &&
      cleanStoredUnits(12.7) === 12 &&
      cleanStoredUnits(999) === TANK_CAPACITY,
    'services: an old save starts with no prepaid fuel, and a damaged amount is made safe',
  )
  check(
    cleanReservedUnits(undefined, 18) === 18 && cleanReservedUnits(18, 8) === 18 && cleanReservedUnits(3, 18) === 18,
    'services: a flight booked before the tank existed reserved what it paid for, and never less',
  )
}

// --- Flying ----------------------------------------------------------------

interface Run {
  ms: number
  docked: boolean
  topPace: number
  condition: number
  /** The hardest the engine worked. */
  load: number
  trace: { ms: number; progress: number; distance: number; standardMs: number }[]
}

/**
 * Flies the real flight model with an engine in the given condition.
 *
 * The model builds pace at the healthy rate, so a worn engine is flown by asking
 * for no more pace each tick than it could reach. `want` is the pace the pilot
 * holds the throttle at, by time.
 */
function fly(
  route: FlightRoute,
  condition: number,
  want: (ms: number) => number,
  { stopAt, wears = true }: { stopAt?: number; wears?: boolean } = {},
): Run {
  let state: FlightState = createFlight(route)
  if (stopAt !== undefined) {
    const stop = addStop(route, state, { id: 'garage', distance: route.length * stopAt })
    if (!stop.ok) throw new Error(stop.reason)
    state = stop.state
  }
  let wear: EngineWear = { condition, strainMs: 0 }
  let topPace = 0
  let hardest = 0
  let ms = 0
  const trace: Run['trace'] = []
  while (!state.docked && ms < 30 * 60_000) {
    const reach = state.pace + paceGain(PACE_GAIN_PER_SECOND, state.pace, wear.condition) * (TICK_MS / 1000)
    const step = advanceFlight(route, state, TICK_MS, {
      cruiseSpeed: Math.min(want(ms), Math.max(reach, state.pace)) * CRUISE_SPEED,
      releaseStopId: state.holdingStopId ?? undefined,
    })
    state = step.state
    ms += TICK_MS
    const load = engineLoad(state.pace, MAX_PACE.cruise)
    if (wears) wear = wearEngine(wear, load, TICK_MS)
    topPace = Math.max(topPace, state.pace)
    hardest = Math.max(hardest, load)
    trace.push({ ms, progress: readFlight(route, state).progress, distance: state.distance, standardMs: state.standardMs })
  }
  return { ms, docked: state.docked, topPace, condition: wear.condition, load: hardest, trace }
}

const CRUISING = 20_000

/** Holds a pace for `ms` from open cruise, and the timetable otherwise. */
const pass = (pace: number, ms: number) => (at: number) => (at >= CRUISING && at < CRUISING + ms ? pace : 1)

/** Milliseconds of holding `pace` it takes to gain this many metres on the timetable. */
function timeToGain(route: FlightRoute, condition: number, pace: number, metres: number): number {
  const run = fly(route, condition, pass(pace, 60_000), { wears: false })
  const there = run.trace.find((p) => ((p.standardMs - p.ms) / 1000) * CRUISE_SPEED >= metres)
  return there ? there.ms - CRUISING : Number.POSITIVE_INFINITY
}

// --- Engine condition ------------------------------------------------------

function verifyCondition(check: Check): void {
  const road = (from: string, to: string) => journeyRoute({ originPlanetId: from, destinationPlanetId: to })
  const short = road('eden', 'ironreach')
  const long = road('nextera', 'telos')

  // Who wears an engine.
  let condition = FULL_CONDITION
  for (let trip = 0; trip < 10; trip++) condition = fly(short, condition, () => 1).condition
  const tenMinutes = fly(long, FULL_CONDITION, () => 1)
  check(
    condition === FULL_CONDITION && tenMinutes.condition === FULL_CONDITION && tenMinutes.load === 0,
    'services: ten ordinary autopilot trips and a ten-minute one put no load on the engine and no wear',
  )
  check(repairCost(condition) === 0, 'services: ... so there is nothing for a garage to charge for')
  const legalPass = fly(long, FULL_CONDITION, pass(MAX_PACE.merge, 15_000))
  const hardPass = fly(long, FULL_CONDITION, pass(MAX_PACE.cruise, 15_000))
  check(
    legalPass.load === 0.5 && legalPass.condition === FULL_CONDITION && hardPass.condition === FULL_CONDITION,
    'services: a 15-second pass, at the limit or flat out, needs no maintenance',
  )
  const spaced = fly(long, FULL_CONDITION, (ms) => (ms % 40_000 < 15_000 ? MAX_PACE.merge : 1))
  check(spaced.condition === FULL_CONDITION, 'services: ... nor do short passes all the way across the longest road')

  const sustained: number[] = []
  condition = FULL_CONDITION
  for (let i = 0; i < 6; i++) {
    condition = fly(long, condition, pass(MAX_PACE.cruise, 60_000)).condition
    sustained.push(condition)
  }
  const drops = sustained.map((c, i) => (i === 0 ? FULL_CONDITION : sustained[i - 1]) - c)
  check(
    drops.every((d) => d > 5 && d < 10),
    `services: six one-minute full-throttle runs wear it steadily, to ${sustained.map((c) => c.toFixed(1)).join(', ')}%`,
  )
  check(
    same(fly(long, FULL_CONDITION, pass(MAX_PACE.cruise, 60_000)), fly(long, FULL_CONDITION, pass(MAX_PACE.cruise, 60_000))),
    'services: ... and the same flying always gives the same wear',
  )

  // The wear rule on its own.
  const fresh: EngineWear = { condition: FULL_CONDITION, strainMs: 0 }
  const atGrace = wearEngine(fresh, 1, STRAIN_GRACE_MS)
  const past = wearEngine(fresh, 1, STRAIN_GRACE_MS + 10_000)
  check(
    atGrace.condition === FULL_CONDITION && near(past.condition, 98) && near(wearEngine(fresh, 0.5, STRAIN_GRACE_MS + 10_000).condition, 99),
    'services: past 20 seconds the engine loses 0.2 points a second flat out, and half that at the speed limit',
  )
  let sliced = fresh
  for (let i = 0; i < 6_000; i++) sliced = wearEngine(sliced, 0.8, 16)
  const whole = wearEngine(fresh, 0.8, 96_000)
  check(
    near(sliced.condition, whole.condition) && sliced.strainMs === whole.strainMs,
    'services: 6,000 frames and one long step wear the engine the same',
  )
  const rested = wearEngine(wearEngine(past, 0, STRAIN_GRACE_MS), 1, STRAIN_GRACE_MS)
  check(
    rested.condition === past.condition && wearEngine(past, 1, 1_000).condition < past.condition,
    'services: an equal rest wins the grace back, and without one the wear goes on at once',
  )
  check(
    wearEngine({ condition: 1, strainMs: STRAIN_GRACE_MS }, 1, 3_600_000).condition === 0 &&
      [Number.NaN, -5, 0].every((ms) => same(wearEngine(past, 1, ms), past)) &&
      wearEngine(past, Number.NaN, 1_000).condition === past.condition,
    'services: wear stops at 0%, and a meaningless time or load does nothing',
  )

  // What it costs in the passing lane, and what it cannot touch.
  const healthy = timeToGain(short, 100, MAX_PACE.merge, 150)
  const half = timeToGain(short, 50, MAX_PACE.merge, 150)
  const worst = timeToGain(short, 0, MAX_PACE.merge, 150)
  check(
    worst > half + 200 && half > healthy + 200 && Number.isFinite(worst),
    `services: a legal pass takes ${healthy / 1000} s in full condition, ${half / 1000} s at 50% and ${worst / 1000} s at 0%`,
  )
  check(
    overtakingMultiplier(100) === 1 && overtakingMultiplier(50) === 0.75 && overtakingMultiplier(0) === 0.5,
    'services: overtaking acceleration runs from all of it at 100% to half of it at 0%',
  )
  check(
    fly(short, 0, pass(MAX_PACE.cruise, 30_000)).topPace === MAX_PACE.cruise,
    'services: the worst engine still reaches the same top speed',
  )
  check(
    [0, 0.4, 0.99].every((pace) => paceGain(PACE_GAIN_PER_SECOND, pace, 0) === PACE_GAIN_PER_SECOND) &&
      paceGain(PACE_GAIN_PER_SECOND, 1, 0) === PACE_GAIN_PER_SECOND / 2,
    'services: getting back up to the timetable is never slowed, only going beyond it',
  )
  let handsFree = true
  for (const from of PLANETS) {
    for (const to of PLANETS) {
      if (from.id === to.id) continue
      const route = road(from.id, to.id)
      // The real autopilot, and the same trip flown through the worn engine's rules.
      const real = advanceFlight(route, createFlight(route), route.scheduledMs).state
      if (!real.docked) handsFree = false
      if (route.distanceLy <= 3) {
        const worn = fly(route, 0, () => 1)
        if (!worn.docked || worn.ms !== route.scheduledMs) handsFree = false
      }
    }
  }
  const wornLong = fly(long, 0, () => 1)
  check(
    handsFree && wornLong.docked && wornLong.ms === long.scheduledMs,
    'services: at 0% condition the autopilot still docks on the timetable, to the millisecond',
  )
  const calledIn = fly(short, 0, () => 1, { stopAt: 0.5 })
  const calledInNew = fly(short, 100, () => 1, { stopAt: 0.5 })
  check(
    calledIn.docked && calledIn.ms === calledInNew.ms,
    'services: ... and gets away from a stop exactly as fast as a new one',
  )

  // The bill.
  const bills = [100, 99.9, 95.01, 95, 94.9, 90, 50, 0].map(repairCost)
  check(same(bills, [0, 1, 1, 1, 2, 2, 10, 20]), `services: a credit per five missing points, rounded up (${bills.join(', ')})`)
  check(
    Array.from({ length: 10_001 }, (_, i) => i / 100).every(
      (c) => repairCost(c) === Math.ceil((100 - conditionPercent(c)) / 5) && (repairCost(c) === 0) === (conditionPercent(c) === 100),
    ),
    'services: ... and always the bill a player would work out from the percentage on show',
  )
  let dripped = 100
  for (let i = 0; i < 500; i++) dripped -= 0.01
  check(
    dripped !== 95 && conditionPercent(dripped) === 95 && repairCost(dripped) === 1,
    'services: five points worn off in hundredths are billed as five points',
  )

  // A visit to the garage.
  const visiting = (at: number, credits?: number): Save => ({
    ...atServices(depart(newSave(credits), 'ironreach')),
    condition: at,
  })
  const worn = visiting(62)
  const unquoted = copy(worn)
  const offer = quoteRepair(garage(worn))
  check(
    offer.cost === 8 &&
      offer.credits === 1_182 &&
      offer.conditionNow === 62 &&
      offer.conditionAfter === 100 &&
      near(offer.accelerationNow, 0.81) &&
      offer.accelerationAfter === 1 &&
      offer.refusal === null,
    'services: the quote shows the price, the funds, and the performance before and after',
  )
  check(
    same(worn, unquoted) && dock(worn).game.credits === 1_182 && dock(worn).condition === 62,
    'services: leaving without confirming costs nothing and repairs nothing',
  )
  const fixed = pressRepair(worn, offer.id)
  check(
    worn.game.credits - fixed.game.credits === 8 && same(fixed.repairReceipts, [
      { kind: 'repair', id: offer.id, cost: 8, conditionBefore: 62, conditionAfter: 100 },
    ]),
    'services: the receipt is for exactly the credits deducted',
  )
  check(
    same({ ...fixed.game, credits: 0 }, { ...worn.game, credits: 0 }) &&
      same(fixed.flight, worn.flight) &&
      fixed.stored === worn.stored,
    'services: a service restores condition only: engine level, fuel, hold, booked days and profit are untouched',
  )
  const tapped = pressRepair(fixed, offer.id)
  check(same(tapped, fixed), 'services: a double tap pays once')
  const back = reload(fixed)
  check(
    same(back, fixed) && same(pressRepair(back, offer.id), fixed),
    'services: a reload after paying keeps the repair and the receipt, and cannot pay again',
  )
  check(
    same(pressRepair(reload(worn), offer.id), fixed),
    'services: a reload from before the payment is unpaid and unrepaired, and can still pay once',
  )
  const wornAgain = { ...fixed, condition: 80 }
  check(
    same(pressRepair(wornAgain, offer.id), wornAgain) && !quoteRepair(garage(wornAgain)).refusal,
    'services: an offer already paid for is dead even if the engine has worn since; a new quote is not',
  )
  const wornPass = timeToGain(short, worn.condition, MAX_PACE.merge, 150)
  const fixedPass = timeToGain(short, fixed.condition, MAX_PACE.merge, 150)
  check(
    fixedPass === healthy && wornPass > fixedPass,
    `services: back on the road the same pass drops from ${wornPass / 1000} s to ${fixedPass / 1000} s`,
  )

  const sound = visiting(100)
  const nothing = quoteRepair(garage(sound))
  check(
    nothing.cost === 0 &&
      nothing.refusal === 'The engine is already in full condition.' &&
      same(pressRepair(sound, nothing.id), sound),
    'services: a healthy ship is told so and charged nothing',
  )
  const exact = visiting(62, 26)
  const poor = visiting(62, 25)
  const refusal = payForRepair(garage(poor), quoteRepair(garage(poor)).id)
  check(
    pressRepair(exact, quoteRepair(garage(exact)).id).game.credits === 0 &&
      refused(refusal) === 'Not enough credits (8 cr required).' &&
      same(pressRepair(poor, quoteRepair(garage(poor)).id), poor),
    'services: exact funds pay for the work, and one credit short is refused with nothing taken',
  )
  const skipped = dock(poor)
  check(
    skipped.game.planetId === 'ironreach' && skipped.game.credits === 7 && skipped.condition === 62,
    'services: a player who cannot pay skips the repair and docks as booked',
  )
  // Old and damaged saves.
  check(
    [undefined, null, 'x', Number.NaN].every((v) => cleanCondition(v) === 100) &&
      cleanCondition(-4) === 0 &&
      cleanCondition(140) === 100 &&
      cleanCondition(71.25) === 71.25,
    'services: an old save starts in full condition, and a damaged value is made safe',
  )
  check(
    [undefined, 'x', Number.NaN, -1].every((v) => cleanStrainMs(v) === 0) && cleanStrainMs(1e9) === STRAIN_GRACE_MS,
    'services: ... with a rested engine',
  )

  // Both services on one stop.
  const both = pressRepair(pressBuy(worn, quoteFuelPack(depot(worn)).id), offer.id)
  const spent = [...both.fuelReceipts, ...both.repairReceipts].reduce((sum, r) => sum + r.cost, 0)
  check(
    spent === 17 && both.flight!.paid + spent === newSave().game.credits - both.game.credits,
    'services: a stop at both counters itemises to the whole difference in the balance',
  )
}

export function verifyServices(check: Check): void {
  verifyFuel(check)
  verifyCondition(check)
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  let failures = 0
  verifyServices((cond, label) => {
    console.log(`${cond ? 'PASS' : 'FAIL'}  ${label}`)
    if (!cond) failures++
  })
  console.log(failures === 0 ? 'ALL CHECKS PASSED' : `${failures} CHECKS FAILED`)
  process.exit(failures === 0 ? 0 : 1)
}
