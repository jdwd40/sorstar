/**
 * Fuel stops approved with a trip, and the other counters of a service stop (#48).
 * Run as part of `npm run verify`.
 */
import { PLANETS } from '../src/data/gameData'
import { PUMP_MS, isManoeuvreStop, manoeuvreStopId, routeConditions } from '../src/flight'
import { canFlyManually, NOTHING_HELD, press, steerOn } from '../src/flight/manual'
import { SPECIAL_MS, buyCounterOffer, counterOffers, type CounterKind } from '../src/services/counterService'
import { fuelOutlook } from '../src/services/fuelRescueService'
import { routeNeed, tankOf, tripPlan } from '../src/services/fuelService'
import { balanceSheet, createNewGame } from '../src/services/gameService'
import { bookJourney, journeyRoute, syncJourney } from '../src/services/journeyService'
import { migrate } from '../src/services/migrate'
import { PLANNED_STOP_MS } from '../src/services/pumpService'
import { buyFuel, fuelOffer, repairEngine, repairOffer } from '../src/services/serviceStop'
import { MAX_STEP, withStep } from '../src/services/shipService'
import { berthOf, cancelStation, leaveStation, requestStation, stationsOn } from '../src/services/stationService'
import type { TravelResult } from '../src/services/travelService'
import type { GameState } from '../src/types/game'
import { Highway } from './verify-manual'

type Check = (cond: boolean, label: string) => void

const START = 1_700_000_000_000
const near = (a: number, b: number) => Math.abs(a - b) < 1e-6
const copy = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T
const reload = (s: GameState): GameState => migrate(copy(s))

/** A ship whose tank holds only this share of the trip. */
function lowRange(from: string, to: string, share = 0.7, over: Partial<GameState> = {}): GameState {
  const game = createNewGame()
  const ship = { ...game.ship, ...over.ship }
  return { ...game, planetId: from, ...over, ship: { ...ship, tankUnits: Math.ceil(routeNeed(from, to, ship) * share) } }
}

const book = (state: GameState, to: string): GameState => {
  const { state: booked, error } = bookJourney(state, to, START, 'chill')
  if (error) throw new Error(error)
  return booked
}

interface Flown {
  state: GameState
  arrival: TravelResult
  ms: number
}

function fly(booked: GameState, frame = 50, each?: (s: GameState, now: number) => GameState): Flown {
  let state = booked
  for (let now = START + frame; now < START + 3_600_000; now += frame) {
    const sync = syncJourney(state, now)
    state = sync.state
    if (sync.arrival) return { state, arrival: sync.arrival, ms: now - START }
    if (each) state = each(state, now)
  }
  throw new Error('it never docked')
}

// Fines are receipts too (#52), and are counted as the harness sees them.
const spent = (s: GameState): number => -s.ledger.entries.reduce((sum, e) => sum + (e.kind === 'fine' ? 0 : e.amount), 0)
const pumped = (s: GameState): number => s.ledger.entries.filter((e) => e.id.includes('/planned-fuel#')).length

/** Bought, burned and left agree, and the credits with the receipts. */
function balances(before: GameState, { state, arrival }: Flown): boolean {
  const f = arrival.fuel!
  return (
    near(f.metered!.start + f.metered!.boughtAtPort + f.depotUnits - f.used, f.carriedForward) &&
    near(tankOf(state.ship), f.carriedForward) &&
    before.credits - state.credits === spent(state) - spent(before)
  )
}

export function verifyPumps(check: Check): void {
  verifyPlanned(check)
  verifyBusy(check)
  verifyPriority(check)
  verifyVisits(check)
}

function verifyPlanned(check: Check): void {
  const start = lowRange('eden', 'telos')
  const plan = tripPlan(start, 'telos')
  const flown = fly(book(start, 'telos'))
  check(
    plan.stops.length === 1 && start.credits - flown.state.credits === plan.total && balances(start, flown) &&
      flown.arrival.fuel!.depotUnits === plan.stops[0].units && near(flown.arrival.fuel!.carriedForward, plan.arrival) &&
      flown.state.voyage === null,
    `pumps: with nobody touching anything, a ship with a ${start.ship.tankUnits} unit tank fills up at ${plan.stops[0]?.name} and docks at Telos for the ${plan.total} cr quoted, ${flown.arrival.fuel!.carriedForward.toFixed(2)} units left`,
  )

  const booked = book(start, 'telos')
  const poor = bookJourney({ ...start, credits: plan.total - 1 }, 'telos', START, 'chill')
  check(
    balanceSheet(booked).reserved === plan.reserved && booked.credits === start.credits - plan.cashDue &&
      balanceSheet(booked).available === start.credits - plan.total && poor.error !== undefined,
    `pumps: the ${plan.reserved} cr for the stop are set aside and not yet charged, and a trip that cannot cover them is refused`,
  )

  const hidden = syncJourney(booked, START + 20 * 60_000)
  const direct = syncJourney(book({ ...start, ship: { ...start.ship, tankUnits: 60 } }, 'telos'), START + 20 * 60_000)
  const extra = flown.ms - journeyRoute(booked.journey!).scheduledMs
  const worstS = routeConditions(journeyRoute(booked.journey!), booked.journey!.seed).delayS[1]
  check(
    hidden.arrival !== undefined && hidden.state.credits === flown.state.credits && near(tankOf(hidden.state.ship), tankOf(flown.state.ship)) &&
      pumped(hidden.state) === 1 && pumped(direct.state) === 0 && extra >= 0 && extra <= PLANNED_STOP_MS + worstS * 1000,
    // Time nobody watches is flown through traffic now (#49), so the trip is no longer the timetable plus the stop to the second:
    // the ship is behind a hauler before and after it, and catches the same one up again. Measured: 325.5 s with the stop, 325.1 s without.
    `pumps: with the page hidden the whole way the stop is made and paid for the same, and the trip is ${(extra / 1000).toFixed(1)} s over the timetable: inside the ${(PLANNED_STOP_MS / 1000).toFixed(1)} s stop and the ${worstS} s the board allowed for traffic`,
  )

  // Saved and loaded at every point of the visit, one at a time and all together.
  const stages = new Set<string>()
  const every = fly(booked, 50, (s) => {
    stages.add(s.journey?.roadside.manoeuvre?.stage ?? 'road')
    return reload(s)
  })
  check(
    ['lining-up', 'leaving', 'holding', 'waiting', 'merging'].every((s) => stages.has(s)) && pumped(every.state) === 1 &&
      every.state.credits === flown.state.credits && near(tankOf(every.state.ship), tankOf(flown.state.ship)),
    `pumps: reloaded 20 times a second, on the exit, at the pump, after paying and in the merge, it pays once (${[...stages].join(', ')})`,
  )

  let trips = 0
  let good = 0
  for (const a of PLANETS) {
    for (const b of PLANETS) {
      if (a === b) continue
      const from = lowRange(a.id, b.id, 0.8)
      const quote = tripPlan(from, b.id)
      if (quote.refusal || quote.stops.length === 0) continue
      trips++
      const done = fly(book(from, b.id), 1_000)
      if (balances(from, done) && from.credits - done.state.credits === quote.total && done.arrival.fuel!.carriedForward >= 0) good++
    }
  }
  check(trips >= 40 && good === trips, `pumps: every trip that needs a stop makes it, at the price quoted (${good}/${trips})`)

  // The money was approved but is not there: spent under an older build.
  const robbed = fly({ ...booked, credits: 3 })
  check(
    robbed.state.credits === 0 && robbed.arrival.fuel!.carriedForward >= 0 && robbed.arrival.fuel!.depotUnits === plan.stops[0].units,
    'pumps: if the money set aside has gone, the ship is filled for what there is and still docks',
  )
}

/** Other people on the road, and a pilot who leaves it late. */
function verifyBusy(check: Check): void {
  let clean = 0
  let flights = 0
  let closest = Infinity
  let waited = 0
  const legs = [['eden', 'telos'], ['telos', 'eden'], ['straton', 'vorgon'], ['drax', 'korbant'], ['nextera', 'aurelia'], ['korbant', 'telos']] as const
  for (const byHand of [false, true]) {
    legs.forEach(([from, to], i) => {
      flights++
      const h = new Highway(from, to, 1 + i, i, 5, { density: 'busy' }, 'chill')
      const game = lowRange(from, to, 0.8, {
        day: 1 + i,
        stats: { ...createNewGame().stats, tripsMade: i },
        ship: withStep(createNewGame().ship, 'engine', MAX_STEP),
      })
      h.state = book(game, to)
      h.slide = 120
      const before = game.credits
      let docked: GameState | null = null
      for (let n = 0; n < 12_000 && h.state.journey; n++) {
        const { journey } = h.state
        if (byHand && !h.helm && !journey.roadside.manoeuvre && canFlyManually(h.road, h.flight.distance)) h.control('manual')
        if (h.helm) {
          // As fast as the plan's fuel allows: what comes of more is in verify-rescue.
          const low = fuelOutlook(h.state, h.flight.pace)!.warning !== null
          h.held = press(NOTHING_HELD, low ? 'KeyS' : 'KeyW', low ? 'slower' : 'faster')
          // Where the fast lane is about to end even this pilot moves back in (#50): the lane end is a wall now, not a shove.
          if (h.pilot?.laneEnds != null) h.helm = steerOn(h.helm, 'left', h.road, h.flight.distance)
          else if (n % 40 === 0) h.helm = steerOn(h.helm, 'right', h.road, h.flight.distance)
        }
        h.step(100)
        if (h.state.journey?.roadside.manoeuvre?.stage === 'waiting') waited++
        if (h.state.journey && n % 50 === 0) h.state = reload(h.state)
        docked = h.state
      }
      closest = Math.min(closest, h.closest)
      const once = docked !== null && !docked.journey && pumped(docked) === 1
      const paid = docked !== null && before - docked.credits === spent(docked) + h.fined
      if (once && paid && h.overlaps === 0 && h.jumps === 0) clean++
    })
  }
  check(
    clean === flights,
    `pumps: in busy traffic, reloaded as it goes, on autopilot and as fast as its fuel allows in the fast lane by hand, the stop is never missed and nothing is touched (${clean}/${flights}, nearest ${Math.round(closest)} m, ${(waited / 10 / flights).toFixed(1)} s waiting to merge)`,
  )
}

/** A patrol with something to say just as the exit comes up: one of them at a time has the ship. */
function verifyPriority(check: Check): void {
  let sound = 0
  let cases = 0
  for (const ahead of [1_200, 3_000, 5_000, 6_900]) {
    cases++
    const start = lowRange('eden', 'telos')
    let state = book(start, 'telos')
    const route = journeyRoute(state.journey!)
    const exit = route.exits[0]
    let now = START
    while (state.journey!.flight.distance < exit.distance - ahead) state = syncJourney(state, (now += 50)).state
    const { journey } = state
    const offence = { id: 'offence-1', patrolId: 'p', speed: 345, speedLimit: 300, distance: journey!.flight.distance }
    state = { ...state, journey: { ...journey!, roadside: { ...journey!.roadside, patrol: { ...journey!.roadside.patrol, offence, offences: 1 } } } }
    const owners: string[] = []
    let fines = 0
    let arrival: TravelResult | undefined
    while (!arrival && now < START + 1_800_000) {
      const sync = syncJourney(state, (now += 50))
      state = reload(sync.state)
      fines += sync.events.filter((e) => e.type === 'fine').length
      const m = state.journey?.roadside.manoeuvre
      if (m && m.stage === 'holding' && owners[owners.length - 1] !== m.owner) owners.push(m.owner)
      arrival = sync.arrival
    }
    if (arrival && owners.join() === (ahead < 6_200 ? 'service,patrol' : 'patrol,service') && fines === 1 && pumped(state) === 1) sound++
  }
  check(sound === cases, `pumps: a patrol stop due just before a planned exit waits until the ship has filled up, one with room to spare goes first, and each happens once (${sound}/${cases})`)
}

function verifyVisits(check: Check): void {
  // Flying past, with money for everything.
  const rich = { ...createNewGame(), credits: 50_000 }
  const past = fly(book(rich, 'telos'))
  check(
    past.state.ledger.entries.length === 1 && balances(rich, past) && past.arrival.fuel!.depotUnits === 0,
    'pumps: a ship that needs no stop flies by, and nothing is bought for it',
  )

  /** Calls at the stop and hands back the state at the counter. */
  const visit = (from: GameState, to: string): { state: GameState; now: number; stopId: string } => {
    let state = book(from, to)
    const [station] = stationsOn(journeyRoute(state.journey!))
    const asked = requestStation(state, station.exitId)
    if (asked.error) throw new Error(asked.error)
    state = asked.state
    for (let now = START; now < START + 900_000; now += 50) {
      state = syncJourney(state, now).state
      const berth = berthOf(state.journey)
      if (berth) return { state, now, stopId: berth.stopId }
    }
    throw new Error('it never got there')
  }

  const worn = { ...rich, ship: { ...rich.ship, engineCondition: 55 } }
  const at = visit(worn, 'telos')
  const kinds = new Set<CounterKind>(counterOffers(at.state, at.stopId).map((o) => o.kind))
  let shop = at.state
  const buy = (kind: CounterKind): boolean => {
    const offer = counterOffers(shop, at.stopId).find((o) => o.kind === kind)!
    const first = buyCounterOffer(shop, at.stopId, offer.id)
    const second = buyCounterOffer(reload(first.state), at.stopId, offer.id)
    const fine = !first.error && second.error !== undefined && shop.credits - first.state.credits === offer.cost
    shop = first.state
    return fine
  }
  const step = shop.ship.engineStep
  const kit = buy('kit') && shop.ship.engineCondition === 65
  const part = buy('part') && shop.ship.engineStep === step + 1
  const fix = repairOffer(shop, at.stopId)!
  shop = repairEngine(shop, at.stopId, fix.id).state
  const fuel = fuelOffer(shop, at.stopId)!
  shop = buyFuel(shop, at.stopId, fuel.id).state
  const waiting = syncJourney(shop, at.now + 3_600_000).state
  const held = berthOf(waiting.journey)?.stopId === at.stopId && waiting.credits === shop.credits
  const away = leaveStation(waiting).state
  const home = fly({ ...away, journey: { ...away.journey!, checkpointAt: START } })
  check(
    kit && part && shop.ship.engineCondition === 100 && held && balances(worn, home) && home.arrival.fuel!.depotUnits === fuel.units &&
      home.state.ship.engineStep === step + 1,
    `pumps: a visit with a care kit, a part, a service and fuel, bought once each after a reload, waits an hour and balances (${spent(home.state)} cr in ${home.state.ledger.entries.length} receipts; on offer ${[...kinds].join(', ')})`,
  )

  // Specials and notices turn up at some stops and not at others.
  let specials = 0
  let notices = 0
  let stops = 0
  let expired = true
  let jobs = true
  for (let trips = 0; trips < 12; trips++) {
    const there = visit({ ...worn, stats: { ...worn.stats, tripsMade: trips } }, trips % 2 ? 'telos' : 'aurelia')
    stops++
    const offers = counterOffers(there.state, there.stopId)
    const special = offers.find((o) => o.kind === 'special')
    if (special) {
      specials++
      const late = syncJourney(there.state, there.now + SPECIAL_MS + 100).state
      const refused = buyCounterOffer(late, there.stopId, special.id)
      const intime = buyCounterOffer(there.state, there.stopId, special.id)
      expired &&= refused.state === late && /ended/.test(refused.error ?? '') && !intime.error && intime.state.ship.engineCondition === 100 && special.cost < special.usual!
    }
    const notice = offers.find((o) => o.kind === 'freight')
    if (notice) {
      notices++
      const taken = buyCounterOffer(there.state, there.stopId, notice.id)
      const twice = buyCounterOffer(reload(taken.state), there.stopId, notice.id)
      const end = fly({ ...leaveStation(taken.state).state, journey: { ...leaveStation(taken.state).state.journey!, checkpointAt: START } }).state
      const contract = end.contracts.find((c) => c.id === notice.id)
      jobs &&=
        !taken.error && twice.error !== undefined && taken.state.credits === there.state.credits && contract?.status === 'accepted' &&
        contract.originPlanetId === end.planetId && contract.deadlineDay > end.day && contract.reward === notice.contract!.reward
    }
  }
  check(
    specials > 0 && specials < stops && expired,
    `pumps: ${specials} of ${stops} stops have a special, and it cannot be had once its minute is up`,
  )
  check(notices > 0 && notices < stops && jobs, `pumps: ${notices} of ${stops} stops have a freight notice, taken once and still good at the port`)

  // Staying at a stop the plan makes anyway.
  const low = lowRange('eden', 'telos', 0.7, { credits: 200 })
  const stay = visit(low, 'telos')
  const later = syncJourney(stay.state, stay.now + PUMP_MS * 10).state
  const reserved = tripPlan(low, 'telos')
  check(later.voyage?.fuel?.stay === true && leaveStation(later).state.voyage?.fuel?.stay === false, 'pumps: asking to stay is for one stop, and is over on leaving it')
  const gone = fly({ ...leaveStation(later).state, journey: { ...leaveStation(later).state.journey!, checkpointAt: START } })
  const unasked = cancelStation(requestStation(book(low, 'telos'), stationsOn(journeyRoute(stay.state.journey!))[0].exitId).state).state
  check(
    berthOf(later.journey) !== null && pumped(later) === 1 && low.credits - gone.state.credits === reserved.total && balances(low, gone) &&
      pumped(fly(unasked).state) === 1,
    'pumps: the player can stay at a planned stop, it is still paid for once, and changing their mind does not lose the fuel',
  )

  // What is set aside for a stop cannot be spent at another counter.
  const tight = visit({ ...low, credits: reserved.total + 1, ship: { ...low.ship, engineCondition: 10 } }, 'telos').state
  const before = { ...tight, voyage: { ...tight.voyage!, reserved: tight.credits } }
  const stopId = manoeuvreStopId({ owner: 'service', refId: stationsOn(journeyRoute(tight.journey!))[0].exitId })
  check(
    isManoeuvreStop(stopId) && counterOffers(before, stopId).filter((o) => o.kind !== 'freight').every((o) => o.refusal !== null) &&
      repairOffer(before, stopId)!.refusal !== null,
    'pumps: credits set aside for a planned stop cannot be spent at a counter',
  )
}
