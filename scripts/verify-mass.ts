/**
 * Cargo mass, how a loaded ship handles, and the fifty small steps (#41).
 * Run as part of `npm run verify`.
 */
import { CARGO_UPGRADES, COMMODITIES, ENGINE_UPGRADES } from '../src/data/gameData'
import { MOST_LOST, UNLADEN, fastLane, handlingFor, isManoeuvreStop, laneCentre, type FlightInput } from '../src/flight'
import { createNewGame, netWorth } from '../src/services/gameService'
import { bookJourney, journeyRoute, syncJourney } from '../src/services/journeyService'
import { buyCommodity, sellCommodity } from '../src/services/marketService'
import { NOTHING_HELD, canFlyManually, press, steerOn } from '../src/flight/manual'
import { flightHandling, loadedShip } from '../src/services/massService'
import { buyStep, stepOffer } from '../src/services/playerService'
import { MAX_STEP, costToStep, holdCapacity, withStep, type SteppedPart } from '../src/services/shipService'
import { berthOf, leaveStation, requestStation, stationsOn } from '../src/services/stationService'
import { settleContracts } from '../src/services/contractService'
import type { CommodityId, GameState, Rules } from '../src/types/game'
import { Highway } from './verify-manual'

type Check = (cond: boolean, label: string) => void

const START = 1_700_000_000_000
const TICK = 20

const laden = (load: Partial<Record<CommodityId, number>>, over: Partial<GameState> = {}): GameState => {
  const game = createNewGame()
  return { ...game, ...over, cargo: { ...game.cargo, ...load } }
}

/** A flight on the open road, flown straight through the game with nothing else about. */
class Run {
  now = START
  constructor(
    public state: GameState,
    rules: Rules = 'chill',
    to = 'telos',
  ) {
    const booked = bookJourney(state, to, START, rules)
    if (booked.error) throw new Error(booked.error)
    this.state = booked.state
    this.until(() => this.flight.distance > journeyRoute(this.state.journey!).profile[2].startDistance + 500, {}, false)
    this.state = { ...this.state, journey: { ...this.state.journey!, control: 'manual' } }
  }
  get flight() {
    return this.state.journey!.flight
  }
  /** Flies until something is so, and says how long and how far that took. */
  until(done: () => boolean, input: FlightInput, byHand = true): { ms: number; metres: number } {
    const [from, at] = [this.now, this.flight.distance]
    while (!done()) {
      if (this.now - from > 120_000) throw new Error('it never happened')
      this.now += TICK
      this.state = syncJourney(this.state, this.now, byHand ? { lane: this.flight.lane, ...input } : input).state
    }
    return { ms: this.now - from, metres: this.flight.distance - at }
  }
}

function measure(state: GameState, rules: Rules = 'chill') {
  const run = new Run(state, rules)
  // One lane over, whichever lanes this road has: the next faster one, or the slower one from the fastest.
  const { road } = journeyRoute(run.state.journey!)
  const lane = run.flight.lane > fastLane(road, run.flight.distance) ? run.flight.lane - 1 : run.flight.lane + 1
  const across = run.until(() => run.flight.lateral === laneCentre(road, lane), { lane, cruiseSpeed: 240 }).ms
  run.until(() => run.flight.speed === 240, { cruiseSpeed: 240 })
  const stopping = run.until(() => run.flight.speed === 0, { speedCap: 0 }).metres
  const toCruise = run.until(() => run.flight.speed >= 239.9, { cruiseSpeed: 240 }).ms
  const toTop = run.until(() => run.flight.speed >= 299.9, { cruiseSpeed: 1_000 }).ms
  run.until(() => run.now % 10_000 === 0, { cruiseSpeed: 1_000 })
  return { toCruise, toTop, stopping, across, top: run.flight.speed }
}

export async function verifyMass(check: Check): Promise<void> {
  verifyHandling(check)
  verifyLoadedFlight(check)
  verifyBuying(check)
}

function verifyHandling(check: Check): void {
  const empty = measure(laden({}))
  const food = measure(laden({ food: 12 }))
  const metals = measure(laden({ metals: 12 }))
  const line = (m: typeof empty) =>
    `${(m.toCruise / 1000).toFixed(1)} s to cruise, ${Math.round(m.stopping)} m to stop, ${(m.across / 1000).toFixed(2)} s across a lane`
  check(
    (['toCruise', 'toTop', 'stopping', 'across'] as const).every((k) => empty[k] < food[k] && food[k] < metals[k] && metals[k] < empty[k] * 2),
    `mass: empty ${line(empty)}; 12 Food ${line(food)}; 12 Metals ${line(metals)}`,
  )
  check(
    empty.top === food.top && food.top === metals.top && Math.abs(empty.top - 300) < 0.01,
    `mass: given the road, all three reach the same ${Math.round(metals.top)} m/s`,
  )
  const old = [laden({}), laden({ metals: 12 })].map((s) => measure(s, 'classic'))
  check(
    JSON.stringify(old[0]) === JSON.stringify(old[1]) && JSON.stringify(old[0]) === JSON.stringify(empty),
    'mass: on a flight booked under the old rules a load weighs nothing, and an empty ship flies as it always has',
  )
  const extreme = [0, 1e9, NaN, -5, Infinity].map(handlingFor)
  check(
    extreme.every((h) => (Object.keys(MOST_LOST) as (keyof typeof MOST_LOST)[]).every((k) => h[k] <= 1 && h[k] >= 1 - MOST_LOST[k] - 1e-9)) &&
      JSON.stringify(extreme[0]) === JSON.stringify(UNLADEN),
    'mass: no load, however absurd, takes away more than half of anything',
  )

  const full = laden({}, { credits: 5_000 })
  const bought = buyCommodity(full, 'metals', 12).state
  const sold = sellCommodity(bought, 'metals', 5).state
  const lost: GameState = { ...bought, cargo: { ...bought.cargo, metals: 2 } }
  check(
    loadedShip(bought).cargo === 36 && loadedShip(sold).cargo === 21 && loadedShip(lost).cargo === 6 &&
      loadedShip(lost).handling.braking > loadedShip(sold).handling.braking &&
      loadedShip(full).total === loadedShip(full).empty &&
      loadedShip({ ...bought, ship: withStep(bought.ship, 'cargo', 20) }).empty > loadedShip(bought).empty,
    'mass: it is what is aboard now: less after a sale or a loss, more with a bigger hold',
  )
}

/** Puts 12 Metals aboard a flight on the new rules. */
function load(h: Highway): void {
  const journey = h.state.journey!
  h.state = {
    ...h.state,
    cargo: { ...h.state.cargo, metals: 12 },
    // Fuel to fly hard on.
    ship: { ...h.state.ship, propulsionUnits: 60 },
    voyage: { tripId: journey.id, rules: 'chill' },
  }
  if (journey.rules !== 'chill') throw new Error('the flight is not on the new rules')
  if (flightHandling(h.state).braking > 0.8) throw new Error('the load is not felt')
}

/** The autopilot, a full hold of the heaviest goods, and other people on the road. */
function verifyLoadedFlight(check: Check): void {
  const flights = [
    ['eden', 'ironreach', 1, 0], ['ironreach', 'eden', 4, 1], ['eden', 'telos', 2, 3], ['straton', 'vorgon', 6, 2],
    ['drax', 'korbant', 9, 5], ['nextera', 'aurelia', 3, 7],
  ] as const
  let clean = 0
  let closest = Infinity
  let slowest = 0
  for (const [from, to, day, trips] of flights) {
    const h = new Highway(from, to, day, trips, 0, {}, 'chill')
    load(h)
    const start = h.now
    while (h.state.journey && h.now - start < 900_000) h.step(100)
    closest = Math.min(closest, h.closest)
    slowest = Math.max(slowest, (h.now - start) / h.road.scheduledMs)
    if (!h.state.journey && h.overlaps === 0 && h.jumps === 0 && h.closest > 0 && h.director.traffic!.nudges === 0) clean++
  }
  check(
    clean === flights.length && slowest < 1.25,
    `mass: with 12 Metals the autopilot docks without touching anyone (${clean}/${flights.length}, nearest ${Math.round(closest)} m, at worst ${Math.round(slowest * 100)}% of the timetable)`,
  )

  // By hand, flat out, swapping lanes every few seconds, past patrols that mind.
  let safe = 0
  let stops = 0
  let near = Infinity
  for (let i = 0; i < 8; i++) {
    const h = new Highway(i % 2 ? 'ironreach' : 'eden', i % 2 ? 'eden' : 'ironreach', 1 + i * 3, i, 5, { density: 'busy' }, 'chill')
    load(h)
    let stopped = false
    for (let n = 0; n < 9_000 && h.state.journey; n++) {
      if (!h.helm && !h.state.journey.roadside.manoeuvre && canFlyManually(h.road, h.flight.distance)) h.control('manual')
      if (h.helm) {
        h.held = press(NOTHING_HELD, 'KeyW', 'faster')
        if (n % 90 === 0) h.helm = steerOn(h.helm, n % 180 ? 'left' : 'right', h.road, h.flight.distance)
      }
      h.step(50)
      stopped ||= h.state.journey?.roadside.manoeuvre?.stage === 'holding'
    }
    if (stopped) stops++
    near = Math.min(near, h.closest)
    if (!h.state.journey && h.overlaps === 0 && h.director.traffic!.nudges === 0) safe++
  }
  check(
    safe === 8 && stops > 0,
    `mass: flown hard by hand with 12 Metals the ship is still kept off everyone else (${safe}/8, nearest ${Math.round(near)} m, ${stops} pulled over)`,
  )

  // Calling at a stop with the heaviest load there can be.
  const game = settleContracts(createNewGame())
  const heavy = { ...laden({ metals: 100 }, game), ship: withStep(game.ship, 'cargo', MAX_STEP) }
  let s = bookJourney({ ...heavy, cargo: { ...heavy.cargo, metals: 100 } }, 'ironreach', START, 'chill').state
  const [station] = stationsOn(journeyRoute(s.journey!))
  s = requestStation(s, station.exitId).state
  let now = START
  let fastestDrop = 0
  let called = false
  while (s.journey && now - START < 400_000) {
    const was = s.journey.flight
    now += TICK
    s = syncJourney(s, now).state
    const is = s.journey?.flight
    if (is && !(is.holdingStopId !== null && isManoeuvreStop(is.holdingStopId))) fastestDrop = Math.max(fastestDrop, was.speed - is.speed)
    if (s.journey && berthOf(s.journey)) {
      called = true
      s = leaveStation(s).state
    }
  }
  check(
    called && !s.journey && s.planetId === 'ironreach' && fastestDrop < 5,
    `mass: with 100 Metals the ship still makes its stop, brakes for it smoothly and docks (${Math.round((now - START) / 1000)} s)`,
  )
}

function verifyBuying(check: Check): void {
  for (const part of ['engine', 'cargo'] as SteppedPart[]) {
    let s: GameState = { ...createNewGame(), credits: 200_000 }
    const start = s
    const bought: { to: number; cost: number }[] = []
    let useful = true
    while (stepOffer(s, part).refusal === null) {
      const offer = stepOffer(s, part)
      const poor = buyStep({ ...s, credits: offer.cost - 1 }, part, offer.to)
      const after = buyStep(s, part, offer.to)
      const again = buyStep(after.state, part, offer.to)
      useful &&=
        poor.error !== undefined && poor.state.ship === s.ship && poor.state.credits === offer.cost - 1 &&
        after.error === undefined && again.error !== undefined && again.state === after.state &&
        after.state.credits === s.credits - offer.cost && netWorth(after.state) === netWorth(s) &&
        (offer.engine
          ? offer.engine.next.fuelPerLy < offer.engine.now.fuelPerLy &&
            offer.engine.next.acceleration > offer.engine.now.acceleration &&
            offer.engine.next.topSpeed > offer.engine.now.topSpeed
          : Number.isInteger(offer.bays!.next) && offer.bays!.next > offer.bays!.now && holdCapacity(after.state.ship) === offer.bays!.next)
      s = after.state
      bought.push({ to: offer.to, cost: offer.cost })
    }
    const spent = start.credits - s.credits
    const tiers = part === 'engine' ? ENGINE_UPGRADES : CARGO_UPGRADES
    check(
      useful && spent === tiers.reduce((sum, t) => sum + t.cost, 0) && spent === costToStep(part, MAX_STEP) &&
        tiers.slice(1).every((t) => bought.some((b) => b.to === t.level * 10)) &&
        stepOffer(s, part).refusal === 'Already fully upgraded.',
      `mass: ${bought.length} ${part} purchases from ${bought[0].cost} to ${bought[bought.length - 1].cost} cr, each one better, each paid once, passing every old tier for the old price`,
    )
  }

  // The first run in the epic, out with food and home with metals.
  const profit = (() => {
    let s = buyCommodity(createNewGame(), 'food', 12).state
    for (const [to, sell, buy] of [['ironreach', 'food', 'metals'], ['eden', 'metals', null]] as const) {
      const booked = bookJourney(s, to, START, 'chill').state
      s = syncJourney(booked, START + 20 * 60_000).state
      s = sellCommodity(s, sell, 12).state
      if (buy) s = buyCommodity(s, buy, 12).state
    }
    return s
  })()
  const spare = profit.credits - createNewGame().credits
  const [engine, hold] = [stepOffer(profit, 'engine'), stepOffer(profit, 'cargo')]
  check(
    engine.cost <= spare && hold.cost <= spare && hold.bays!.next > hold.bays!.now,
    `mass: the first round trip leaves ${spare} cr over the starting money: enough for an engine step (${engine.cost} cr) or a bigger hold (${hold.cost} cr, ${hold.bays!.now} to ${hold.bays!.next} bays)`,
  )
  check(COMMODITIES.every(({ id }) => loadedShip(laden({ [id]: 1 })).cargo > 0), 'mass: everything that can be carried weighs something')
}
