/**
 * Checks for the autopilot cruise a cab, its engine and its load give (#178). Run as
 * part of `npm run verify`, or alone: `npx tsx scripts/verify-cruise.ts`.
 */
import { pathToFileURL } from 'node:url'
import { PLANETS } from '../src/data/gameData'
import { CABS, SLOWEST_CRUISE as SLOWEST_LOADED, cruiseAt } from '../src/data/rigs'
import {
  CRUISE_LIMIT,
  CRUISE_SPEED,
  KEEP_LEFT_PASS_MARGIN,
  KEEP_LEFT_SPEED,
  NO_PASS_BEFORE_STOP,
  SLOWEST_CRUISE,
  SLOWEST_HAULER,
  TICK_MS,
  advanceFlight,
  closuresNow,
  createFlight,
  cruiseOf,
  distanceAtStandardMs,
  outerThroughBetween,
  planFlight,
  readFlight,
  routeConditions,
  sectionAt,
  segmentAt,
  standardMsAtDistance,
  withClosures,
  withCruise,
} from '../src/flight'
import { createNewGame } from '../src/services/gameService'
import { tripPlan } from '../src/services/fuelService'
import { bookJourney, cruiseFor, journeyRoute, routeFrom, syncJourney } from '../src/services/journeyService'
import { migrate } from '../src/services/migrate'
import { loadedShip } from '../src/services/massService'
import { MAX_STEP, engineSpec, withStep } from '../src/services/shipService'
import type { CabId, GameState, TrailerId } from '../src/types/game'

type Check = (cond: boolean, label: string) => void

const START = 1_700_000_000_000
const reload = (s: GameState): GameState => migrate(JSON.parse(JSON.stringify(s)) as GameState)

interface Rig {
  cab?: CabId
  trailer?: TrailerId
  /** Bays of metals aboard: 3 t each. */
  metals?: number
  hold?: number
}

/** A trader docked at `from` with the engine at `step` and money for any fuel. */
function trader(from: string, step: number, seed = 1, rig: Rig = {}): GameState {
  const game = createNewGame()
  let ship = withStep(game.ship, 'engine', step)
  if (rig.hold !== undefined) ship = withStep(ship, 'cargo', rig.hold)
  ship = { ...ship, ...(rig.cab ? { cab: rig.cab } : {}), ...(rig.trailer ? { trailer: rig.trailer } : {}) }
  return {
    ...game,
    credits: 50_000,
    day: seed,
    planetId: from,
    ship,
    cargo: { ...game.cargo, metals: rig.metals ?? 0 },
    stats: { ...game.stats, tripsMade: seed },
  }
}

interface Flown {
  state: GameState
  ms: number
  fines: number
  top: number
  over: number
  /** Seconds out of the left lane on open road, and how many of them were somewhere it must not pass. */
  out: number
  wrong: number
}

/** Flies a booked journey with nobody watching, a look a second. */
function fly(booked: GameState): Flown {
  let state = booked
  let now = START
  let fines = 0
  let top = 0
  let over = 0
  let out = 0
  let wrong = 0
  const route = journeyRoute(booked.journey!)
  const conditions = routeConditions(route, booked.journey!.seed)
  while (state.journey && now < START + 3_600_000) {
    now += 1_000
    const sync = syncJourney(state, now)
    fines += sync.events.filter((e) => e.type === 'fine').length
    const r = sync.readout
    if (r) {
      top = Math.max(top, r.speed)
      over = Math.max(over, r.speed - r.speedLimit)
      const road = withClosures(route.road, closuresNow(conditions.events, r.elapsedMs, r.distance))
      const here = sectionAt(road, r.distance)
      // Out passing: inside the outermost lane that is open, on open road, with nothing else steering.
      if (r.phase === 'cruise' && !r.roadside?.owned && r.lane < outerThroughBetween(road, r.distance - 2_500, r.distance + 2_500)) {
        out++
        if (process.env.CRUISE_DEBUG && (booked.journey!.cruise ?? 240) <= 240) console.log('out', booked.journey!.id, booked.journey!.cruise, Math.round(r.distance), r.lane, road.slow, here.feature, here.lanes, here.shut)
        const stop = r.roadside?.exit
        if (here.shut || here.feature === 'narrowing' || here.feature === 'interchange' || (r.roadside?.patrolAhead && r.distance >= r.roadside.patrolAhead.patrol.from - 300) || (stop?.requested && stop.distanceAhead < NO_PASS_BEFORE_STOP - 2_500)) {
          wrong++
          if (process.env.CRUISE_DEBUG) console.log('wrong', booked.journey!.id, booked.journey!.cruise, Math.round(r.distance), r.lane, here.feature, here.shut, !!r.roadside?.patrolAhead, stop?.requested, stop?.distanceAhead)
        }
      }
    }
    state = sync.state
  }
  return { state, ms: now - START, fines, top, over, out, wrong }
}

export function verifyCruise(check: Check): void {
  // --- The curve -----------------------------------------------------------
  let rising = true
  let firstMost = true
  for (const cab of Object.values(CABS)) {
    const curve = Array.from({ length: MAX_STEP + 1 }, (_, step) => cruiseAt(cab, step))
    const rises = curve.map((v, i) => (i === 0 ? 0 : v - curve[i - 1]))
    rising &&= curve[0] === cab.cruise[0] && curve[MAX_STEP] === cab.cruise[1] && curve.every((v) => v <= CRUISE_LIMIT && v >= CRUISE_SPEED) && rises.slice(1).every((d) => d > 0 && d <= 2)
    firstMost &&= curve[10] - curve[0] > (curve[50] - curve[40]) * 3
  }
  check(rising, `cruise: every cab's speed rises with every engine step, never by more than 2 m/s a step, between the figures on its card and under the ${CRUISE_LIMIT} limit`)
  check(firstMost, 'cruise: the first ten engine steps give the most')
  const slowest = Math.min(...Object.values(KEEP_LEFT_SPEED))
  check(
    slowest === SLOWEST_HAULER && CRUISE_SPEED - slowest < KEEP_LEFT_PASS_MARGIN && Object.values(KEEP_LEFT_SPEED).every((v) => CABS.meridian.cruise[1] - v >= KEEP_LEFT_PASS_MARGIN) && CABS.kite.cruise[0] - slowest >= KEEP_LEFT_PASS_MARGIN,
    'cruise: the starter cab is not fast enough to pass anything on autopilot, a Kite passes bulk haulers from new, and the best passes every hauler',
  )

  // --- The load ------------------------------------------------------------
  const light = trader('nextera', 20, 1, { hold: 50, metals: 10 })
  const heavy = trader('nextera', 20, 1, { hold: 50, metals: 100 })
  const tractor = trader('nextera', 20, 1, { cab: 'atlas', trailer: 'double', hold: 50, metals: 200 })
  const worst = trader('nextera', 0, 1, { trailer: 'double', hold: 50, metals: 200 })
  check(
    SLOWEST_CRUISE === SLOWEST_LOADED && loadedShip(light).cruise === loadedShip(light).cruiseEmpty && loadedShip(heavy).cruise < loadedShip(heavy).cruiseEmpty &&
      loadedShip(tractor).cruise === loadedShip(tractor).cruiseEmpty && loadedShip(worst).cruise >= SLOWEST_CRUISE && loadedShip(worst).cruise >= 0.85 * CRUISE_SPEED - 1,
    `cruise: a load within the cab's pull costs nothing, one over it slows the cruise (a Hopper with 300 t of metals ${loadedShip(heavy).cruiseEmpty} to ${loadedShip(heavy).cruise} m/s), a heavy tractor pulls anything, and the worst there is holds ${loadedShip(worst).cruise} m/s`,
  )
  const quoteLight = routeFrom(light, 'telos', 'chill').scheduledMs
  const quoteHeavy = routeFrom(heavy, 'telos', 'chill').scheduledMs
  const bookedHeavy = bookJourney(heavy, 'telos', START, 'chill').state
  const bookedWorst = bookJourney(worst, 'telos', START, 'chill').state
  check(
    quoteHeavy > quoteLight && bookedHeavy.journey!.scheduledMs === quoteHeavy && bookedHeavy.journey!.cruise === loadedShip(heavy).cruise && bookedWorst.journey!.cruise === loadedShip(worst).cruise &&
      bookedWorst.journey!.scheduledMs > bookJourney(trader('nextera', 0), 'telos', START, 'chill').state.journey!.scheduledMs,
    `cruise: the quote is for the truck as loaded, and the booking flies it (${(quoteLight / 1000).toFixed(0)} s light, ${(quoteHeavy / 1000).toFixed(0)} s heavy; the overloaded starter ${(bookedWorst.journey!.scheduledMs / 1000).toFixed(0)} s)`,
  )
  const sold = reload({ ...syncJourney(bookedHeavy, START + 120_000).state, cargo: { ...heavy.cargo, metals: 0 } })
  check(sold.journey!.cruise === bookedHeavy.journey!.cruise && sold.journey!.scheduledMs === quoteHeavy, 'cruise: a load lost on the way does not change the timetable the trip was booked on')

  // --- The timetable -------------------------------------------------------
  let same = true
  let quicker = true
  let joined = true
  let inverse = true
  let roads = 0
  for (const from of PLANETS) {
    for (const to of PLANETS) {
      if (from.id === to.id) continue
      const plan = planFlight(from.id, to.id, 'keep-left')
      if (!plan.ok) throw new Error(plan.reason)
      const base = plan.route
      const fast = withCruise(base, 288)
      roads++
      same &&= fast.length === base.length && fast.road === base.road && fast.exits === base.exits && fast.stages === base.stages && fast.segments === base.segments
      same &&= fast.profile.every((p, i) => p.startDistance === base.profile[i].startDistance && p.endDistance === base.profile[i].endDistance && p.phase === base.profile[i].phase)
      same &&= [0, 4, 5, 6].every((i) => Math.abs(fast.profile[i].endMs - fast.profile[i].startMs - (base.profile[i].endMs - base.profile[i].startMs)) < 1e-6)
      quicker &&= fast.scheduledMs < base.scheduledMs && withCruise(base, 204).scheduledMs > base.scheduledMs && withCruise(base, 100).scheduledMs === withCruise(base, SLOWEST_CRUISE).scheduledMs && withCruise(base, 264).scheduledMs > fast.scheduledMs && withCruise(base, CRUISE_SPEED) === base && withCruise(base, undefined) === base
      // The same road in two editions is two roads, at any cruise.
      quicker &&= withCruise({ ...base, edition: 4 }, 270).edition === 4 && withCruise({ ...base, edition: 3 }, 270).edition === 3
      for (const p of fast.profile) {
        joined &&= Math.abs(distanceAtStandardMs(fast, p.endMs - 1e-6) - p.endDistance) < 0.01
        const mid = (p.startDistance + p.endDistance) / 2
        inverse &&= Math.abs(distanceAtStandardMs(fast, standardMsAtDistance(fast, mid)) - mid) < 0.01
      }
    }
  }
  check(roads === 72 && same, 'cruise: on all 72 roads the faster timetable is the same road: length, lanes, exits, stages and the port ends, to the metre and the millisecond')
  check(quicker && joined && inverse, 'cruise: it is shorter the faster the cruise, joins up at every change of speed, and the standard speed gives the standard road back')

  // An empty road, flown by the model alone: on time, at the cruise, inside every limit, on no extra fuel.
  let onTime = true
  let legal = true
  const notes: string[] = []
  for (const [from, to] of [['eden', 'ironreach'], ['nextera', 'telos'], ['drax', 'aurelia']] as const) {
    const plan = planFlight(from, to, 'keep-left')
    if (!plan.ok) throw new Error(plan.reason)
    for (const speed of [204, 258, 288, CRUISE_LIMIT]) {
      const route = withCruise(plan.route, speed)
      let flight = { ...createFlight(route), effort: 0 }
      let top = 0
      for (let ms = 0; !flight.docked && ms < 3_600_000; ms += 100) {
        flight = advanceFlight(route, flight, 100).state as typeof flight
        const now = readFlight(route, flight)
        top = Math.max(top, now.speed)
        legal &&= now.speed <= segmentAt(route, flight.distance).speedLimit + 1e-6
      }
      onTime &&= flight.docked && Math.abs(flight.elapsedMs - route.scheduledMs) <= TICK_MS && flight.effort === 0 && Math.abs(top - speed) < 1e-6
      if (speed === 288) notes.push(`${from} to ${to} ${(plan.route.scheduledMs / 1000).toFixed(0)} s to ${(route.scheduledMs / 1000).toFixed(0)} s`)
    }
  }
  check(onTime && legal, `cruise: alone on the road the ship docks on its own timetable, tops out at its cruise, breaks no limit in any phase and burns nothing extra (${notes.join(', ')})`)

  // --- Booking, quoting and saves -----------------------------------------
  const starter = bookJourney(trader('nextera', 0), 'telos', START, 'chill').state
  const mid = trader('nextera', 20)
  const booked = bookJourney(mid, 'telos', START, 'chill').state
  const classic = bookJourney(trader('nextera', 50), 'telos', START, 'classic').state
  check(
    starter.journey!.cruise === undefined && cruiseOf(journeyRoute(starter.journey!)) === CRUISE_SPEED && classic.journey!.cruise === undefined && journeyRoute(classic.journey!).rules === 'v7' &&
      journeyRoute(classic.journey!).scheduledMs === journeyRoute(starter.journey!).scheduledMs,
    'cruise: the starter engine and every flight on the old rules keep the standard timetable, and say nothing new in the save',
  )
  check(
    booked.journey!.cruise === loadedShip(mid).cruise && booked.journey!.scheduledMs === routeFrom(mid, 'telos', 'chill').scheduledMs && booked.journey!.scheduledMs < starter.journey!.scheduledMs &&
      cruiseFor(mid, 'chill') === 259 && cruiseFor(mid, 'classic') === undefined,
    `cruise: a booking records the cruise it leaves with, and is flown on the timetable that was quoted (${(booked.journey!.scheduledMs / 1000).toFixed(0)} s against ${(starter.journey!.scheduledMs / 1000).toFixed(0)} s)`,
  )
  const partWay = syncJourney(booked, START + 120_000).state
  const better = reload({ ...partWay, ship: withStep(partWay.ship, 'engine', 50) })
  const worse = reload({ ...partWay, ship: withStep(partWay.ship, 'engine', 0) })
  const noWord = { ...partWay.voyage!, cruise: undefined }
  const old = reload({ ...partWay, voyage: noWord, journey: { ...partWay.journey!, cruise: undefined } })
  // An older tab rebuilds the journey field by field and drops what it does not know; the voyage is handed on whole.
  const olderTab = reload({ ...partWay, journey: { ...partWay.journey!, cruise: undefined } })
  check(
    reload(partWay).journey!.cruise === 259 && better.journey!.cruise === 259 && worse.journey!.cruise === 259 &&
      Math.abs(better.journey!.flight.distance - partWay.journey!.flight.distance) < 1e-6 && better.journey!.scheduledMs === booked.journey!.scheduledMs,
    'cruise: a flight under way reloads with the cruise it left with, whatever the engine is now',
  )
  check(
    partWay.voyage!.cruise === 259 && olderTab.journey!.cruise === 259 && olderTab.journey!.scheduledMs === booked.journey!.scheduledMs,
    'cruise: the voyage carries it too, so a journey put back by an older tab without it keeps its timetable',
  )
  check(
    old.journey !== null && old.journey.cruise === undefined && cruiseOf(journeyRoute(old.journey)) === CRUISE_SPEED && Math.abs(old.journey.flight.distance - partWay.journey!.flight.distance) < 1 &&
      reload({ ...partWay, voyage: { ...noWord, cruise: 999 } }).journey!.cruise === CRUISE_LIMIT &&
      reload({ ...partWay, voyage: noWord, journey: { ...partWay.journey!, cruise: 'fast' as unknown as number } }).journey!.cruise === undefined,
    'cruise: a save from before this, with no cruise in it, carries on at the standard speed from the same place; a cruise that cannot be is brought inside the limit or ignored',
  )

  // Fuel: the same units for the trip whatever the cruise, so range and price are what the engine's own figure says.
  const frugal = { ...mid, ship: { ...mid.ship, engineStep: 0, engineLevel: 0 } }
  let fuelSame = true
  for (const to of ['telos', 'eden', 'drax', 'aurelia']) {
    const withCruiseNeed = tripPlan(mid, to)
    const perLy = engineSpec(mid.ship).fuelPerLy / engineSpec(frugal.ship).fuelPerLy
    fuelSame &&= Math.abs(withCruiseNeed.need - tripPlan(frugal, to).need * perLy) <= 1
  }
  check(fuelSame, 'cruise: a faster cruise asks for no more fuel: the units for a trip follow the engine\'s fuel a light year and nothing else')

  // --- Real flights, through the traffic -----------------------------------
  const rows: string[] = []
  let clean = true
  let docked = true
  let ordered = true
  let near = true
  let onPlan = true
  let out = 0
  let wrong = 0
  let plainOut = 0
  const rigs: Rig[] = [{}, { cab: 'kite' }, { cab: 'atlas', trailer: 'double' }, { cab: 'meridian', trailer: 'long' }]
  for (const [from, to, seed] of [['nextera', 'telos', 1], ['eden', 'ironreach', 2], ['korbant', 'aurelia', 3], ['telos', 'straton', 4], ['drax', 'nextera', 5]] as const) {
    const times: number[] = []
    for (const step of [0, 10, 20, 50]) {
      const rig = rigs[(seed + step / 10) % rigs.length]
      const start = bookJourney(trader(from, step, seed), to, START, 'chill').state
      const plan = tripPlan(trader(from, step, seed), to)
      const quoted = start.journey!.scheduledMs
      const flown = fly(start)
      times.push(flown.ms)
      out += flown.out
      wrong += flown.wrong
      if (step === 0) plainOut += flown.out
      clean &&= flown.fines === 0 && flown.over <= 0.5
      docked &&= flown.state.planetId === to && flown.state.journey === null
      near &&= flown.ms >= quoted - 1_000 && flown.ms <= quoted * 1.2
      // No stop was needed, so what was bought at the port is all that was paid, and the tank holds what the plan said.
      onPlan &&= plan.stops.length > 0 || Math.abs(flown.state.ship.propulsionUnits - plan.arrival) <= 1
      if (step === 50) rows.push(`${from} to ${to} ${(times[0] / 1000).toFixed(0)} s to ${(flown.ms / 1000).toFixed(0)} s, quoted ${(quoted / 1000).toFixed(0)} s`)
      // The same trip in another cab, loaded: it must be as clean.
      const other = fly(bookJourney(trader(from, step, seed + 10, { ...rig, hold: 30, metals: 40 }), to, START, 'chill').state)
      out += other.out
      wrong += other.wrong
      clean &&= other.fines === 0 && other.over <= 0.5
      docked &&= other.state.planetId === to && other.state.journey === null
    }
    ordered &&= times[3] < times[0] && times[1] <= times[0] + 2_000 && times[2] <= times[1] + 2_000 && times[3] <= times[2] + 2_000
  }
  // The slowest there is, caught by everything on the road.
  const crawl = fly(bookJourney(worst, 'telos', START, 'chill').state)
  check(clean && docked, 'cruise: through traffic, in every cab and at engine steps 0, 10, 20 and 50, the autopilot is never over a limit, is never fined and docks')
  check(crawl.fines === 0 && crawl.state.planetId === 'telos' && crawl.out === 0, `cruise: the overloaded starter, slower than every hauler, keeps left, is not fined and docks (${(crawl.ms / 1000).toFixed(0)} s)`)
  check(ordered && near, `cruise: a better engine gets there sooner through the same traffic, and within a fifth of its quote (${rows.join('; ')})`)
  check(onPlan, 'cruise: the fuel left on docking is what the plan said, at every step')
  check(out > 0 && plainOut === 0 && wrong === 0, `cruise: the quicker trucks were out passing for ${out} s in all, the starter never, and none of it in works, at a junction, where lanes go, at a patrol check or with their own stop coming up (${wrong} s)`)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let failures = 0
  verifyCruise((cond, label) => {
    console.log(`${cond ? 'PASS' : 'FAIL'} - ${label}`)
    if (!cond) failures++
  })
  process.exit(failures === 0 ? 0 : 1)
}
