/**
 * Checks for the roadside rules: Space Patrol (src/flight/patrol.ts) and
 * leaving and rejoining the highway (src/flight/manoeuvre.ts). Everything is
 * flown on a test clock, so nothing here takes real minutes.
 *
 * Run alone with `node --import tsx scripts/verify-stops.ts`. Add `--long` to
 * try every route, more traffic and finer steps; the default is a sample.
 */
import { pathToFileURL } from 'node:url'
import { PLANETS, fuelCostBetween } from '../src/data/gameData'
import {
  CRUISE_LIMIT,
  LANE_WIDTH,
  MAX_CATCH_UP_MS,
  TICK_MS,
  addStop,
  advanceFlight,
  createFlight,
  planFlight,
  restoreFlight,
  segmentAt,
  type FlightRoute,
  type FlightState,
} from '../src/flight'
import {
  EXIT_APPROACH,
  MERGE_GAP,
  MERGE_LENGTH,
  MERGE_WAIT_MAX_MS,
  SHIP_HALF_LENGTH,
  SHIP_HALF_WIDTH,
  SLIP_LENGTH,
  advanceRoadside,
  bookStop,
  cancelExit,
  createRoadside,
  hullIsClear,
  isManoeuvreStop,
  laneIsClear,
  leaveBerth,
  manoeuvreStopId,
  readRoadside,
  requestExit,
  restoreRoadside,
  roomToStop,
  type LaneNeighbour,
  type ManoeuvreStage,
  type RoadsideEvent,
  type RoadsideInput,
  type RoadsideState,
} from '../src/flight/manoeuvre'
import {
  FINE_MAX,
  FINE_MIN,
  OFFENCE_COOLDOWN_MS,
  PATROL_RANGE,
  WITNESS_MS,
  affordableFine,
  cheapestFuelOut,
  createPatrolState,
  fineFor,
  placePatrols,
  restorePatrolState,
  settleOffence,
  watchSpeed,
  type Patrol,
  type PatrolState,
} from '../src/flight/patrol'
import { createNewGame } from '../src/services/gameService'
import { bookJourney, journeyRoute } from '../src/services/journeyService'
import { arrive, canTravel } from '../src/services/travelService'
import type { GameState } from '../src/types/game'

type Check = (cond: boolean, label: string) => void

const HOUR = 60 * 60 * 1000
const FLAT_OUT = 400
const RICH = { credits: 1_000, fuelReserve: 12 }

const routeOf = (fromId: string, toId: string): FlightRoute => {
  const plan = planFlight(fromId, toId)
  if (!plan.ok) throw new Error(plan.reason)
  return plan.route
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)

const patrolAt = (id: string, distance: number): Patrol => ({
  id,
  distance,
  from: distance - PATROL_RANGE,
  to: distance + PATROL_RANGE,
})

/** A small seeded generator, so "irregular" is the same irregular every run. */
function seeded(seed: number): () => number {
  let x = seed >>> 0
  return () => {
    x = (Math.imul(x, 1664525) + 1013904223) >>> 0
    return x / 0x100000000
  }
}

/** A ship with its roadside: what an integration has to keep and save. */
interface Ship {
  flight: FlightState
  side: RoadsideState
  control: 'autopilot' | 'manual'
}

const launch = (route: FlightRoute, control: Ship['control'] = 'autopilot'): Ship => ({
  flight: createFlight(route),
  side: createRoadside(),
  control,
})

/** Writes a ship out as text and reads it back the way a load does. */
function reload(route: FlightRoute, ship: Ship): Ship {
  const saved = JSON.parse(JSON.stringify(ship)) as Ship
  const flight = restoreFlight(route, saved.flight, route.length)
  const back = restoreRoadside(route, flight, saved.side)
  return { flight: back.flight, side: back.roadside, control: saved.control }
}

interface Trip {
  ship: Ship
  events: RoadsideEvent[]
  charged: number
  stages: ManoeuvreStage[]
  /** The invariants every trip has to keep. */
  reversed: boolean
  stoppedInLane: boolean
  brakedTooHard: boolean
}

interface TripOptions {
  stepMs?: number | ((i: number) => number)
  input?: Partial<RoadsideInput>
  before?: (ship: Ship, i: number) => Ship
  until?: (ship: Ship) => boolean
  maxSteps?: number
}

function travel(route: FlightRoute, patrols: readonly Patrol[], start: Ship, options: TripOptions = {}): Trip {
  const { stepMs = 100, input, before, until, maxSteps = 20_000 } = options
  const trip: Trip = {
    ship: start,
    events: [],
    charged: 0,
    stages: [],
    reversed: false,
    stoppedInLane: false,
    brakedTooHard: false,
  }
  let credits = input?.wallet?.credits ?? RICH.credits
  const fuelReserve = input?.wallet?.fuelReserve ?? RICH.fuelReserve
  for (let i = 0; i < maxSteps && !trip.ship.flight.docked; i++) {
    const was = before ? before(trip.ship, i) : trip.ship
    if (until?.(was)) {
      trip.ship = was
      break
    }
    const step = advanceRoadside(route, patrols, was.flight, was.side, typeof stepMs === 'number' ? stepMs : stepMs(i), {
      ...input,
      control: was.control,
      wallet: { credits, fuelReserve },
    })
    credits -= step.charged
    trip.charged += step.charged
    trip.events.push(...step.events)
    for (const e of step.events) if (e.type === 'manoeuvre' && e.stage !== 'done') trip.stages.push(e.stage)
    trip.ship = { flight: step.flight, side: step.roadside, control: step.control }
    const { flight } = step
    if (flight.distance < was.flight.distance) trip.reversed = true
    if (flight.holdingStopId !== null && !hullIsClear(route, flight)) trip.stoppedInLane = true
    const stop = flight.stops.find((s) => !s.cleared)
    if (stop && flight.speed ** 2 > 2 * 60 * (stop.distance - was.flight.distance) + 1) trip.brakedTooHard = true
  }
  return trip
}

const count = (events: RoadsideEvent[], type: RoadsideEvent['type']): number =>
  events.filter((e) => e.type === type).length

const sound = (trip: Trip): boolean => !trip.reversed && !trip.stoppedInLane && !trip.brakedTooHard

const PULL_OVER = 'lining-up leaving holding waiting merging settling'

export function verifyStops(check: Check, long = false): void {
  const eden = routeOf('eden', 'ironreach')
  const everyRoute = PLANETS.flatMap((a) => PLANETS.filter((b) => b !== a).map((b) => routeOf(a.id, b.id)))
  const routes = long ? everyRoute : everyRoute.filter((_, i) => i % 10 === 0)
  // The longest road there is, or a shorter one that still has two exits.
  const road = long ? routeOf('nextera', 'telos') : everyRoute.find((r) => r.distanceLy === 7)!

  verifyWatching(check)
  verifyFines(check)

  // --- Where patrols sit ---------------------------------------------------
  {
    let placed = 0
    let empty = 0
    let sorted = true
    let inside = true
    let stable = true
    let enough = true
    for (const route of everyRoute) {
      const open = route.profile[2]
      for (let seed = 0; seed < 40; seed++) {
        const patrols = placePatrols(route, seed * 7919)
        placed += patrols.length
        if (patrols.length === 0) empty++
        if (!same(patrols, placePatrols(JSON.parse(JSON.stringify(route)), seed * 7919))) stable = false
        patrols.forEach((p, i) => {
          if (i > 0 && p.distance <= patrols[i - 1].distance) sorted = false
          if (p.from < open.startDistance || p.to > open.endDistance) inside = false
          // Long enough in view for the slowest speeder to be witnessed.
          if ((p.to - p.from) / (CRUISE_LIMIT * 1.2) < WITNESS_MS / 1000) enough = false
        })
      }
    }
    check(stable && sorted, 'stops: patrols are drawn from the journey seed alone, in order along the road')
    check(inside && enough, 'stops: every patrol watches open cruise only, and sees enough of it to witness an offence')
    check(
      placed > 0 && empty > 0 && !same(placePatrols(road, 1), placePatrols(road, 2)),
      `stops: patrols vary by journey (${(placed / (72 * 40)).toFixed(1)} on average, none on ${Math.round((100 * empty) / (72 * 40))}%)`,
    )
  }

  // --- The autopilot, everywhere -------------------------------------------
  {
    let fined = 0
    let quiet = 0
    let unchanged = 0
    const began = performance.now()
    for (const route of routes) {
      const patrols = placePatrols(route, route.length)
      const everywhere = [...patrols, patrolAt('extra', route.profile[2].startDistance + PATROL_RANGE)]
      const trip = travel(route, everywhere, launch(route), { stepMs: MAX_CATCH_UP_MS })
      fined += count(trip.events, 'offence') + trip.charged
      if (trip.events.every((e) => e.type === 'phase' || e.type === 'docked')) quiet++
      if (same(trip.ship.flight, advanceFlight(route, createFlight(route), MAX_CATCH_UP_MS).state)) unchanged++
    }
    const perTrip = (performance.now() - began) / routes.length
    check(fined === 0, `stops: autopilot past patrols earns no fine and no offence (${routes.length} journeys)`)
    check(
      quiet === routes.length,
      `stops: passing every exit hands-free opens nothing, books nothing and reports nothing (${quiet} journeys)`,
    )
    check(
      unchanged === routes.length,
      `stops: with nothing to do, the flight is exactly the one advanceFlight gives (${unchanged}/${routes.length}, ${perTrip.toFixed(0)} ms each)`,
    )
    const legal = travel(eden, [patrolAt('p', 6_000)], launch(eden, 'manual'), {
      input: { pilot: { cruiseSpeed: CRUISE_LIMIT } },
    })
    check(
      count(legal.events, 'speed-warning') === 0 && legal.charged === 0 && legal.ship.control === 'manual',
      'stops: flying by hand at the limit straight past a patrol is routine',
    )
    const tempted = travel(eden, [patrolAt('p', 6_000)], launch(eden), {
      input: { pilot: { cruiseSpeed: FLAT_OUT }, autopilot: { cruiseSpeed: FLAT_OUT } },
    })
    check(count(tempted.events, 'offence') === 0, 'stops: a speeding request left over on autopilot is held to the limit')
  }

  // --- One pull-over, start to finish --------------------------------------
  const near = [patrolAt('p', 3_500)]
  const fast = { pilot: { cruiseSpeed: FLAT_OUT } }
  const pulled = travel(road, near, launch(road, 'manual'), { input: fast })
  {
    const receipt = pulled.ship.side.patrol.receipts[0]
    check(
      count(pulled.events, 'offence') === 1 &&
        count(pulled.events, 'fine') === 1 &&
        count(pulled.events, 'stop-reached') === 1 &&
        count(pulled.events, 'docked') === 1 &&
        pulled.stages.join(' ') === PULL_OVER,
      `stops: a sustained, observed offence brings one stop (${pulled.stages.join(', ')}) and one dock`,
    )
    check(
      receipt?.charged === 25 && receipt.assessed === 25 && receipt.speedLimit === 300 && receipt.speed === 360 && receipt.at === 'roadside',
      'stops: the receipt gives the measured speed, the limit and the fine (360 in a 300, 25 cr)',
    )
    check(
      pulled.events.findIndex((e) => e.type === 'speed-warning') >= 0 &&
        pulled.events.findIndex((e) => e.type === 'speed-warning') < pulled.events.findIndex((e) => e.type === 'offence'),
      'stops: the warning always comes before the offence',
    )
    check(sound(pulled), 'stops: the ship rests with its whole hull off the lanes, brakes within limits and never backs up')
    check(pulled.ship.control === 'autopilot', 'stops: the patrol hands the ship back on autopilot')
    const rest = pulled.ship.flight.stops[0]
    check(
      pulled.ship.flight.stops.length === 1 && rest.cleared && isManoeuvreStop(rest.id),
      'stops: the escort leaves one cleared stop behind it',
    )
  }

  // --- A slowed-down driver, and one who switches back too late -------------
  {
    const warned = travel(road, near, launch(road, 'manual'), {
      stepMs: 50,
      before: (ship) => {
        const seen = readRoadside(road, near, ship.flight, ship.side).warning
        return seen && seen.remainingMs <= 1_000 ? { ...ship, control: 'autopilot' } : ship
      },
      input: fast,
    })
    check(
      count(warned.events, 'speed-warning') === 1 && count(warned.events, 'offence') === 0 && warned.charged === 0,
      'stops: handing over with a second of the warning left costs nothing',
    )
    const obeyed = travel(road, near, launch(road, 'manual'), {
      stepMs: 50,
      until: (ship) => (readRoadside(road, near, ship.flight, ship.side).warning?.remainingMs ?? 9_999) <= 1_500,
      input: fast,
    })
    const slowed = travel(road, near, obeyed.ship, { input: { pilot: { cruiseSpeed: CRUISE_LIMIT } } })
    check(
      count(slowed.events, 'offence') === 0 && slowed.ship.control === 'manual',
      'stops: easing off halfway through the warning is enough to stay out of trouble',
    )
    const caught = travel(road, near, launch(road, 'manual'), {
      input: fast,
      until: (ship) => ship.side.patrol.offence !== null,
    })
    check(caught.ship.control === 'autopilot', 'stops: a confirmed offence takes the controls at once')
    const switches = (['autopilot', 'manual'] as const).map((control) =>
      travel(road, near, { ...caught.ship, control }, { input: fast, before: (s) => ({ ...s, control }), maxSteps: 400 }),
    )
    check(
      switches.every((t) => count(t.events, 'stop-reached') === 1 && count(t.events, 'fine') === 1),
      'stops: switching mode after a confirmed offence serves exactly one stop either way',
    )
  }

  // --- Slicing, reloading, suspending --------------------------------------
  {
    const random = seeded(5)
    const slices: [string, TripOptions['stepMs']][] = [
      ['60 fps', 1000 / 60],
      ['irregular steps', () => random() * 700],
      ['one call', MAX_CATCH_UP_MS],
    ]
    for (const [label, stepMs] of slices) {
      const again = travel(road, near, launch(road, 'manual'), { stepMs, input: fast, maxSteps: 100_000 })
      const a = again.ship.flight
      const b = pulled.ship.flight
      check(
        same(again.ship.side, pulled.ship.side) &&
          again.charged === 25 &&
          Math.abs(a.elapsedMs - b.elapsedMs) <= TICK_MS &&
          a.standardMs === b.standardMs,
        `stops: the same pull-over whatever the time slices (${label})`,
      )
    }

    const reloaded = travel(road, near, launch(road, 'manual'), { input: fast, before: (ship) => reload(road, ship) })
    check(
      same(reloaded.ship, pulled.ship) && same(reloaded.events, pulled.events),
      'stops: saving and loading at every tenth of a second, at every stage, changes nothing at all',
    )

    // Close the tab at one moment in each stage; come back a day later.
    const stages: ManoeuvreStage[] = ['lining-up', 'leaving', 'holding', 'waiting', 'merging', 'settling']
    const fair: ManoeuvreStage[] = []
    for (const stage of stages) {
      const paused = travel(road, near, launch(road, 'manual'), {
        stepMs: TICK_MS,
        input: fast,
        until: (s) => s.side.manoeuvre?.stage === stage,
      })
      if (paused.ship.side.manoeuvre?.stage !== stage) continue
      const later = travel(road, near, reload(road, paused.ship), { stepMs: 24 * HOUR })
      const total = paused.charged + later.charged
      const fines = count(paused.events, 'fine') + count(later.events, 'fine')
      const reached = count(paused.events, 'stop-reached') + count(later.events, 'stop-reached')
      if (later.ship.flight.docked && total === 25 && fines === 1 && reached === 1) fair.push(stage)
    }
    check(
      fair.length === stages.length,
      `stops: closing the tab for a day at any stage still ends docked, with one stop and one fine (${fair.join(', ')})`,
    )
    const again = advanceRoadside(road, near, pulled.ship.flight, pulled.ship.side, HOUR, { control: 'manual', wallet: RICH })
    check(again.events.length === 0 && again.charged === 0, 'stops: nothing more happens after docking')
    const held = travel(road, near, launch(road, 'manual'), { input: fast, until: (s) => s.flight.holdingStopId !== null })
    const paused = advanceRoadside(road, near, held.ship.flight, held.ship.side, HOUR, {
      control: 'autopilot',
      paused: true,
      wallet: RICH,
    })
    check(
      same(paused.flight, held.ship.flight) && same(paused.roadside, held.ship.side) && paused.simulatedMs === 0,
      'stops: an explicit pause freezes a stop too',
    )
  }

  // --- Near the destination ------------------------------------------------
  {
    const open = eden.profile[2]
    const late = [patrolAt('p', open.endDistance - PATROL_RANGE)]
    const trip = travel(eden, late, launch(eden, 'manual'), { input: fast })
    const receipt = trip.ship.side.patrol.receipts[0]
    check(
      count(trip.events, 'offence') === 1 &&
        count(trip.events, 'stop-reached') === 0 &&
        trip.stages.join(' ') === 'lining-up to-port' &&
        receipt?.at === 'port' &&
        trip.charged === 25 &&
        count(trip.events, 'docked') === 1,
      'stops: caught with no road left to stop on, the ship is seen to port and fined there, once',
    )
    const seen = travel(eden, late, launch(eden, 'manual'), { input: fast, until: (s) => s.side.patrol.offence !== null })
    const hidden = travel(eden, late, reload(eden, seen.ship), { stepMs: 24 * HOUR })
    check(hidden.charged === 25 && hidden.ship.flight.docked, 'stops: a reload on the way to port does not lose that fine')

    // Wherever on the shortest road it happens, there is one fine and one dock.
    const short = routeOf('ironreach', 'straton')
    let good = 0
    let roadside = 0
    let tried = 0
    for (let at = short.profile[2].startDistance + 400; at < short.profile[2].endDistance; at += long ? 150 : 500) {
      const t = travel(short, [patrolAt('p', at)], launch(short, 'manual'), { input: fast })
      if (count(t.events, 'offence') === 0) continue
      tried++
      roadside += count(t.events, 'stop-reached')
      const fines = count(t.events, 'fine')
      if (fines === count(t.events, 'offence') && fines === 1 && sound(t) && count(t.events, 'docked') === 1) good++
    }
    check(
      good === tried && roadside > 0 && roadside < tried,
      `stops: wherever the patrol sits on the shortest road, one offence is one fine (${good}/${tried}, ${roadside} at the roadside)`,
    )
  }

  // --- Low funds, flown ----------------------------------------------------
  {
    const broke = travel(road, near, launch(road, 'manual'), { input: { ...fast, wallet: { credits: 20, fuelReserve: 12 } } })
    const receipt = broke.ship.side.patrol.receipts[0]
    check(
      broke.charged === 0 && receipt?.charged === 0 && receipt.assessed === 25 && count(broke.events, 'stop-reached') === 1,
      'stops: a pilot who could not then afford to leave port is stopped and warned, not charged',
    )
  }

  // --- Two offences in one flight ------------------------------------------
  {
    const everywhere = [6_000, 20_000, 26_000, 60_000].map((d, i) => patrolAt(`p${i}`, d))
    const twice = travel(road, everywhere, launch(road, 'manual'), {
      input: fast,
      before: (s) => (s.side.manoeuvre ? s : { ...s, control: 'manual' }),
    })
    const ids = twice.ship.side.patrol.receipts.map((r) => `${r.offenceId}/${r.patrolId}`)
    check(
      ids.length >= 2 && new Set(ids).size === ids.length && twice.charged === 25 * ids.length && sound(twice),
      `stops: a repeat offender is stopped again, under a new number each time (${ids.join(', ')})`,
    )
  }

  verifyBerth(check, everyRoute, routes, road, long)
  verifyPriority(check, road)
  verifyGaps(check, road, long)
  verifyDamage(check, road)
  verifyWithSave(check)
}

// --- The rule itself, one tick at a time -------------------------------------

function verifyWatching(check: Check): void {
  const post = patrolAt('a', 5_000)
  const other = patrolAt('b', 5_500)
  /** Drives a speed trace past patrols that never moves out of the first one's view. */
  const observe = (
    patrols: Patrol[],
    ms: number,
    at: (ms: number) => { speed: number; speedLimit?: number; distance?: number; manual?: boolean },
    from: PatrolState = createPatrolState(),
  ): { state: PatrolState; offenceAt: number | null } => {
    let state = from
    let offenceAt: number | null = null
    for (let t = TICK_MS; t <= ms; t += TICK_MS) {
      const before = state.offences
      state = watchSpeed(state, patrols, { manual: true, distance: 5_000, speedLimit: 300, ...at(t) })
      if (state.offences > before) offenceAt ??= t
    }
    return { state, offenceAt }
  }

  check(
    observe([post], 20_000, () => ({ speed: 300 })).offenceAt === null &&
      observe([post], 20_000, () => ({ speed: 315 })).offenceAt === null &&
      observe([post], 20_000, () => ({ speed: 126, speedLimit: 120 })).offenceAt === null,
    'stops: at the limit, or exactly 5% over it, is legal however long it lasts',
  )
  check(
    observe([post], 20_000, () => ({ speed: 315.01 })).offenceAt === WITNESS_MS,
    'stops: just past 5% over is an offence after exactly three seconds',
  )
  check(
    observe([post], 60_000, (t) => ({ speed: t % 3_000 === 0 ? 310 : 360 })).offenceAt === null,
    'stops: short overshoots never add up: each return to a legal speed starts the count again',
  )
  const falling = (slowBy: number) =>
    observe([post], 10_000, (t) => ({ speed: Math.max(120, 300 - slowBy * (t / 1000)), speedLimit: t < 1_000 ? 300 : 120 }))
  check(
    falling(60).offenceAt === null && falling(10).offenceAt === 1_000 + WITNESS_MS - TICK_MS,
    'stops: a limit that falls leaves time to brake for it, and catches a ship that does not',
  )
  check(
    observe([post], 60_000, (t) => ({ speed: 360, distance: t <= 2_990 ? 6_000 : 6_001 })).offenceAt === null &&
      observe([], 60_000, () => ({ speed: 360 })).offenceAt === null,
    'stops: nobody watching, or a patrol left behind in time, is no offence',
  )
  check(
    observe([post], 60_000, () => ({ speed: 360, manual: false })).offenceAt === null &&
      observe([post], 60_000, (t) => ({ speed: 360, manual: t % 3_000 !== 0 })).offenceAt === null,
    'stops: the autopilot cannot offend, and handing over in time clears the count',
  )
  const both = observe([post, other], 60_000, () => ({ speed: 360 }))
  const staggered = observe([post, other], 4_000, (t) => ({ speed: 360, distance: 4_300 + t * 0.36 }))
  check(
    both.state.offences === 1 && both.state.offence?.patrolId === 'a' && staggered.state.offences === 1,
    'stops: two patrols watching one offence make one offence',
  )
  const relay = observe([patrolAt('a', 1_000), patrolAt('b', 3_010)], 5_000, (t) => ({
    speed: 360,
    distance: 1_100 + t * 0.36,
  }))
  check(relay.offenceAt === null, 'stops: two patrols cannot pool two short sightings into one offence')
  const confirmed = both.state
  check(
    same(observe([post], 5_000, () => ({ speed: 100, manual: false }), confirmed).state, confirmed),
    'stops: slowing down or handing over cannot take back a confirmed offence',
  )

  const settled = settleOffence(confirmed, RICH, 'roadside').state
  const defiant = observe([post], OFFENCE_COOLDOWN_MS * 3, () => ({ speed: 360 }), settled)
  check(defiant.state.offences === 1, 'stops: without a return to a legal speed there is no second offence')
  const complied = observe([post], TICK_MS, () => ({ speed: 300 }), settled).state
  check(
    observe([post], OFFENCE_COOLDOWN_MS * 3, () => ({ speed: 360 }), complied).offenceAt === OFFENCE_COOLDOWN_MS - 2 * TICK_MS + WITNESS_MS,
    'stops: after complying, another offence has to wait out the cooldown and be witnessed afresh',
  )
}

function verifyFines(check: Check): void {
  const speeds = [315.1, 320, 330, 340, 350, 360, 500]
  const fines = speeds.map((s) => fineFor(s, 300))
  check(
    fines[0] === FINE_MIN && fines[5] === FINE_MAX && fines[6] === FINE_MAX && fines.every((f, i) => i === 0 || f >= fines[i - 1]),
    `stops: the fine rises with the excess, ${fines.slice(0, 6).join(', ')} cr at ${speeds.slice(0, 6).map((s) => `${Math.round((s / 3 - 100) * 10) / 10}%`).join(', ')} over`,
  )
  check(
    affordableFine(25, { credits: 10, fuelReserve: 0 }) === 10 &&
      affordableFine(25, { credits: 0, fuelReserve: 0 }) === 0 &&
      affordableFine(25, { credits: 37, fuelReserve: 12 }) === 25 &&
      affordableFine(25, { credits: 36, fuelReserve: 12 }) === 0 &&
      affordableFine(5, { credits: 8, fuelReserve: 12 }) === 0,
    'stops: a fine never exceeds the cash there is, and is waived where paying it would strand the ship',
  )
  let affordable = 0
  for (const planet of PLANETS) {
    for (let engine = 0; engine <= 3; engine++) {
      const least = cheapestFuelOut(planet.id, engine, 0)
      if (least > 0 && PLANETS.some((p) => p !== planet && fuelCostBetween(planet.id, p.id, engine) === least)) affordable++
    }
  }
  check(affordable === PLANETS.length * 4, 'stops: the fuel held back is the cheapest real way out of the destination')

  const offence = { id: 'offence-1', patrolId: 'a', speed: 345, speedLimit: 300, distance: 1 }
  const open: PatrolState = { ...createPatrolState(), offence, offences: 1, mustComply: true }
  const first = settleOffence(open, RICH, 'roadside')
  const second = settleOffence(JSON.parse(JSON.stringify(first.state)), RICH, 'roadside')
  check(
    first.receipt?.charged === 18 && second.receipt === null && second.state.receipts.length === 1,
    'stops: an offence is billed once, however often it is asked for',
  )
  check(
    same(restorePatrolState(JSON.parse(JSON.stringify(open))), open) &&
      same(restorePatrolState(JSON.parse(JSON.stringify(first.state))), first.state) &&
      restorePatrolState({ ...first.state, offence }).offence === null,
    'stops: patrol state survives a save, and an offence with a receipt cannot come back',
  )
}

// --- Service exits and berths -------------------------------------------------

function verifyBerth(
  check: Check,
  everyRoute: FlightRoute[],
  routes: FlightRoute[],
  long: FlightRoute,
  thorough: boolean,
): void {
  check(
    everyRoute.every((r) => r.exits.length > 0 && r.exits.every((e) => roomToStop(r, e.distance) && e.distance - EXIT_APPROACH > r.profile[2].startDistance)),
    `stops: every exit has room to approach, stop and merge inside open cruise (${everyRoute.length} journeys)`,
  )

  let visited = 0
  for (const route of routes) {
    const exit = route.exits[route.exits.length - 1]
    const ok = (['autopilot', 'manual'] as const).every((control) => {
      const start = launch(route, control)
      const asked = requestExit(route, start.flight, start.side, exit.id)
      if (!asked.ok) return false
      const flown = { pilot: { cruiseSpeed: CRUISE_LIMIT } }
      const parked = travel(route, [], { ...start, side: asked.roadside }, { stepMs: 400, input: flown, until: (s) => s.side.manoeuvre?.stage === 'holding' })
      const at = parked.ship
      if (!sound(parked) || Math.abs(at.flight.distance - (exit.distance + SLIP_LENGTH)) > 1e-9) return false
      const waited = travel(route, [], reload(route, at), { stepMs: 7 * 24 * HOUR, maxSteps: 3 })
      if (!same({ ...waited.ship.flight, elapsedMs: 0 }, { ...at.flight, elapsedMs: 0 }) || waited.events.length > 0) return false
      const left = leaveBerth(waited.ship.side)
      if (!left.ok) return false
      const home = travel(route, [], { ...waited.ship, side: left.roadside, control: 'manual' }, { stepMs: 400, input: flown })
      return (
        [...parked.stages, ...home.stages].join(' ') === PULL_OVER &&
        sound(home) &&
        home.ship.flight.docked &&
        parked.charged + home.charged === 0 &&
        count(home.events, 'docked') === 1
      )
    })
    if (ok) visited++
  }
  check(
    visited === routes.length,
    `stops: enter, stay a week, buy nothing, leave and dock, from both control modes, on ${visited}/${routes.length} journeys, for free`,
  )

  const exit = long.exits[1]
  const start = launch(long)
  const asked = requestExit(long, start.flight, start.side, exit.id)
  const side = asked.ok ? asked.roadside : start.side
  const parked = travel(long, [], { ...start, side }, { until: (s) => s.side.manoeuvre?.stage === 'holding' })
  const seen = readRoadside(long, [], parked.ship.flight, parked.ship.side)
  check(
    seen.atBerth && seen.hullClear && seen.owned && parked.ship.flight.speed === 0 && !seen.radioAllowed,
    'stops: the readout alone says the ship is berthed, clear of the lanes and free to leave',
  )
  {
    // Every tenth of a second of a visit, saved and loaded.
    const visit = (before?: (s: Ship) => Ship) =>
      travel(long, [], { ...start, side }, {
        before: (s) => {
          const back = before ? before(s) : s
          const left = (back.side.manoeuvre?.stage === 'holding' && back.side.manoeuvre.stageMs >= 5_000) ? leaveBerth(back.side) : null
          return left?.ok ? { ...back, side: left.roadside } : back
        },
      })
    const plain = visit()
    const saved = visit((s) => reload(long, s))
    check(
      same(plain.ship, saved.ship) && same(plain.events, saved.events) && count(plain.events, 'stop-reached') === 1 && plain.ship.flight.docked,
      'stops: a service visit reloaded at every step books one stop and ends in the same place',
    )
  }
  {
    const outside = travel(long, [], { ...start, side }, { until: (s) => s.side.manoeuvre?.stage === 'merging' && !hullIsClear(long, s.flight) })
    check(outside.ship.flight.docked === false && outside.ship.side.manoeuvre?.stage === 'holding', 'stops: a berth never lets a ship go that did not ask')
    const left = leaveBerth(parked.ship.side)
    const merging = travel(long, [], { ...parked.ship, side: left.ok ? left.roadside : parked.ship.side }, { until: (s) => s.side.manoeuvre === null })
    const gained = merging.ship.flight.distance - parked.ship.flight.distance
    check(
      gained >= MERGE_LENGTH && gained < MERGE_LENGTH + 400 && merging.ship.control === 'autopilot' && merging.ship.flight.lane === 1,
      `stops: the ship rejoins from where it stopped, ${Math.round(gained)} m on, in the autopilot's lane`,
    )
    const taken = travel(long, [], { ...parked.ship, side: left.ok ? left.roadside : parked.ship.side }, {
      input: { pilot: { cruiseSpeed: CRUISE_LIMIT, lane: 2 } },
      before: (s) => ({ ...s, control: 'manual' }),
      until: (s) => s.side.manoeuvre === null,
    })
    check(
      taken.ship.control === 'manual' && taken.stages.join(' ') === 'waiting merging settling' && taken.ship.flight.lane === 2,
      'stops: a pilot asking for the controls all along gets them once the merge is over, not before',
    )
    const direct = advanceFlight(long, createFlight(long), MAX_CATCH_UP_MS).state.elapsedMs
    const home = travel(long, [], merging.ship)
    const cost = parked.ship.flight.elapsedMs + (home.ship.flight.elapsedMs - parked.ship.flight.elapsedMs) - direct
    check(cost > 5_000 && cost < 15_000, `stops: stopping and leaving at once costs ${(cost / 1000).toFixed(1)} s, and no free distance`)
  }

  // --- Missing it, changing one's mind, asking too late ---
  {
    const at = (distance: number) =>
      travel(long, [], launch(long), { stepMs: TICK_MS, maxSteps: 200_000, until: (s) => s.flight.distance >= distance }).ship
    const tooLate = at(exit.distance - 300)
    const refused = requestExit(long, tooLate.flight, tooLate.side, exit.id)
    const behind = at(exit.distance + 300)
    check(
      !refused.ok && !requestExit(long, behind.flight, behind.side, exit.id).ok && !requestExit(long, behind.flight, behind.side, 'exit-99').ok,
      'stops: an exit too close, behind the ship or not on the road is refused with a reason',
    )
    const early = at(exit.distance - 3_000)
    const wanted = requestExit(long, early.flight, early.side, exit.id)
    const wantedSide = wanted.ok ? wanted.roadside : early.side
    const lining = travel(long, [], { ...early, side: wantedSide }, { until: (s) => s.side.manoeuvre?.stage === 'lining-up' && s.flight.lane === 2 })
    const cancelled = cancelExit(lining.ship.side)
    const on = travel(long, [], { ...lining.ship, side: cancelled.ok ? cancelled.roadside : lining.ship.side })
    check(
      cancelled.ok && count(on.events, 'stop-reached') === 0 && on.stages.join(' ') === 'settling' && on.ship.flight.docked,
      'stops: a request can be cancelled up to the slip road, and the ship drifts back to its lane',
    )
    // Somebody sits in the outer lane beside the ship all the way.
    const blocked = travel(long, [], { ...early, side: wantedSide }, {
      input: { neighbours: (f) => [{ lane: 2, distance: f.distance, speed: f.speed }] },
    })
    check(
      count(blocked.events, 'exit-missed') === 1 && count(blocked.events, 'stop-reached') === 0 && blocked.ship.flight.docked && sound(blocked) && blocked.ship.side.request === null,
      'stops: an exit that cannot be reached safely is missed without fuss, and never gone back for',
    )
  }

  // --- Never inside braking distance ---
  {
    const cruising = travel(long, [], launch(long, 'manual'), { input: { pilot: { cruiseSpeed: FLAT_OUT } }, until: (s) => s.flight.distance > 8_000 }).ship.flight
    const close = { id: 'x', distance: cruising.distance + 200 }
    check(
      addStop(long, cruising, close).ok && !bookStop(long, cruising, close).ok && !bookStop(long, cruising, { id: 'x', distance: cruising.distance + 1_080 }).ok && bookStop(long, cruising, { id: 'x', distance: cruising.distance + 1_140 }).ok,
      `stops: at ${Math.round(cruising.speed)} m/s a stop within ${Math.round(cruising.speed ** 2 / 120)} m is refused, where addStop alone would take it`,
    )
    const racing = { pilot: { cruiseSpeed: FLAT_OUT, lane: 0 } }
    const upTo = (from: Ship, ahead: number) =>
      travel(long, [], from, { stepMs: 20, input: racing, until: (s) => s.flight.distance >= exit.distance - ahead }).ship
    let ship = upTo(launch(long, 'manual'), 4_000)
    let safe = 0
    let taken = 0
    const asks = thorough ? 61 : 16
    for (let ahead = 4_000; ahead >= 400; ahead -= 3_600 / (asks - 1)) {
      ship = upTo(ship, ahead)
      const late = requestExit(long, ship.flight, ship.side, exit.id)
      if (!late.ok) {
        safe++
        continue
      }
      const trip = travel(long, [], { ...ship, side: late.roadside }, { stepMs: 20, input: racing, until: (s) => s.side.manoeuvre?.stage === 'holding' || (s.side.request === null && s.side.manoeuvre === null) })
      taken += count(trip.events, 'stop-reached')
      if (sound(trip) && count(trip.events, 'stop-reached') + count(trip.events, 'exit-missed') === 1) safe++
    }
    check(safe === asks && taken > asks / 2 && taken < asks, `stops: flat out in the far lane, asking ever later ends in a clean stop or a clean miss (${taken} taken of ${asks})`)
  }
}

// --- One owner at a time --------------------------------------------------------

function verifyPriority(check: Check, long: FlightRoute): void {
  const exit = long.exits[0]
  const fast = { pilot: { cruiseSpeed: FLAT_OUT } }
  const run = (patrolBefore: number) => {
    const patrols = [patrolAt('p', exit.distance - patrolBefore)]
    const start = launch(long, 'manual')
    const asked = requestExit(long, start.flight, start.side, exit.id)
    return travel(long, patrols, { ...start, side: asked.ok ? asked.roadside : start.side }, {
      input: fast,
      until: (s) => s.side.manoeuvre?.owner === 'service' && s.side.manoeuvre.stage === 'holding',
    })
  }
  const owners = (trip: Trip): string =>
    trip.events.flatMap((e) => (e.type === 'manoeuvre' && (e.stage === 'lining-up' || e.stage === 'done') ? [`${e.owner} ${e.stage}`] : [])).join(', ')

  const roomy = run(9_000)
  check(
    owners(roomy) === 'patrol lining-up, patrol done, service lining-up' && roomy.charged === 25 && !roomy.ship.flight.docked,
    'stops: a patrol comes before a requested exit, which is still served if it is still ahead',
  )
  const tight = run(3_000)
  check(
    owners(tight) === 'patrol lining-up, patrol done' && count(tight.events, 'exit-missed') === 1 && count(tight.events, 'stop-reached') === 1 && tight.ship.flight.docked,
    'stops: an exit that goes by during the escort is missed, not doubled up',
  )
  const radioDuring = (trip: Trip, patrols: Patrol[]) => readRoadside(long, patrols, trip.ship.flight, trip.ship.side).radioAllowed
  const start = launch(long)
  const far = requestExit(long, start.flight, start.side, exit.id)
  const farSide = far.ok ? far.roadside : start.side
  const close = travel(long, [], { ...start, side: farSide }, { until: (s) => s.flight.distance > exit.distance - 2_500 })
  const pulled = travel(long, [patrolAt('p', 3_500)], launch(long, 'manual'), { input: fast, until: (s) => s.side.manoeuvre !== null })
  check(
    readRoadside(long, [], start.flight, farSide).radioAllowed && !radioDuring(close, []) && !radioDuring(pulled, []),
    'stops: the radio stays quiet for a patrol and for an exit coming up, and not before',
  )
  const seen = readRoadside(long, [], close.ship.flight, close.ship.side).exit
  check(
    seen?.requested === true && seen.exitId === exit.id && Math.abs(seen.distanceAhead - (exit.distance - close.ship.flight.distance)) < 1e-9 && seen.standardMsAhead > 0,
    'stops: a requested exit counts down in metres and seconds',
  )
}

// --- Traffic ---------------------------------------------------------------------

function verifyGaps(check: Check, long: FlightRoute, thorough: boolean): void {
  const cruisePath = Array.from({ length: 31 }, (_, i) => ({ seconds: i / 10, distance: 1_000 + 24 * i, speed: 240 }))
  const clear = (v: Partial<LaneNeighbour>, yielding = false) =>
    laneIsClear(2, cruisePath, [{ lane: 2, distance: 1_000, speed: 240, ...v }], yielding)
  check(
    !clear({}) && clear({ lane: 1 }) && clear({ distance: 1_200 }) && clear({ distance: 800 }) && !clear({ distance: 1_040 }),
    'stops: a gap looks at the lane asked for, with room front and back',
  )
  check(
    !clear({ distance: 720, speed: 300 }) && !clear({ distance: 1_250, speed: 120 }) && clear({ distance: 720, speed: 300 }, true) && clear({ distance: Number.NaN }),
    'stops: a gap counts closing speed, and lets traffic behind brake only when it is asked to give way',
  )

  /**
   * Drivers who hold their lane and speed, brake for whatever is in front of
   * them, and treat a ship the readout says is on its way in as already there.
   */
  const drive = (seed: number, spacing: number, owner: 'patrol' | 'service') => {
    const random = seeded(seed)
    const cars: (LaneNeighbour & { wants: number; length: number })[] = []
    for (let lane = 0; lane < 3; lane++) {
      for (let d = -9_000 + random() * spacing; d < 22_000; d += spacing * (0.75 + random() * 0.5)) {
        const wants = 250 - lane * 20
        if (Math.abs(d) > 150) cars.push({ lane, distance: d, speed: wants, wants, length: 20 + random() * 40 })
      }
    }
    const exit = long.exits[0]
    let ship: Ship = travel(long, [], launch(long), { until: (s) => s.flight.distance > exit.distance - 4_000 }).ship
    for (const car of cars) car.distance += ship.flight.distance
    if (owner === 'service') {
      const asked = requestExit(long, ship.flight, ship.side, exit.id)
      if (asked.ok) ship = { ...ship, side: asked.roadside }
    } else {
      const offence = { id: 'offence-1', patrolId: 'p', speed: 360, speedLimit: 300, distance: ship.flight.distance }
      ship = { ...ship, side: { ...ship.side, patrol: { ...ship.side.patrol, offence, offences: 1, mustComply: true } } }
    }
    let closest = Infinity
    let waitedMs = 0
    let moving = true
    let done = false
    const dt = 0.05
    for (let i = 0; i < 4_000 && !done; i++) {
      if (i % 7 === 0) ship = reload(long, ship)
      if (ship.side.manoeuvre?.stage === 'holding') {
        const left = leaveBerth(ship.side)
        if (left.ok) ship = { ...ship, side: left.roadside }
      }
      if (ship.side.manoeuvre?.stage === 'waiting') waitedMs += dt * 1000
      const inLane = !hullIsClear(long, ship.flight)
      const { yieldLane } = readRoadside(long, [], ship.flight, ship.side)
      const centres = segmentAt(long, ship.flight.distance).laneCentres
      const over = (lane: number) => Math.abs(ship.flight.lateral - centres[lane]) < LANE_WIDTH / 2 + SHIP_HALF_WIDTH
      for (let lane = 0; lane < 3; lane++) {
        const queue = cars.filter((c) => c.lane === lane).sort((a, b) => b.distance - a.distance)
        let front: { distance: number; speed: number; half: number } | null = null
        let shipSeen = !((inLane && over(lane)) || yieldLane === lane)
        for (const car of queue) {
          if (!shipSeen && car.distance < ship.flight.distance) {
            shipSeen = true
            if (!front || ship.flight.distance < front.distance) front = { distance: ship.flight.distance, speed: ship.flight.speed, half: SHIP_HALF_LENGTH + (yieldLane === lane ? MERGE_GAP : 0) }
          }
          const room = front ? front.distance - front.half - car.distance - car.length / 2 - 12 : Infinity
          const slack = room - car.speed * 0.1
          const safe = !front ? Infinity : slack < 0 ? front.speed * 0.9 : Math.sqrt(front.speed ** 2 + 2 * 40 * slack)
          car.speed = Math.max(0, Math.max(car.speed - 60 * dt, Math.min(car.wants, safe, car.speed + 20 * dt)))
          front = { distance: car.distance, speed: car.speed, half: car.length / 2 }
        }
      }
      const cap = cars
        .filter((c) => c.lane === ship.flight.lane && c.distance > ship.flight.distance)
        .reduce((low, c) => {
          const room = c.distance - ship.flight.distance - c.length / 2 - SHIP_HALF_LENGTH - 30
          return Math.min(low, Math.sqrt(c.speed ** 2 + 2 * 40 * Math.max(0, room)))
        }, Infinity)
      const step = advanceRoadside(long, [], ship.flight, ship.side, dt * 1000, {
        control: ship.control,
        autopilot: { speedCap: cap },
        neighbours: cars,
        wallet: RICH,
      })
      ship = { flight: step.flight, side: step.roadside, control: step.control }
      for (const car of cars) car.distance += car.speed * dt
      if (ship.flight.holdingStopId && !hullIsClear(long, ship.flight)) moving = false
      for (const car of cars) {
        if (over(car.lane) && !hullIsClear(long, ship.flight)) {
          closest = Math.min(closest, Math.abs(car.distance - ship.flight.distance) - car.length / 2 - SHIP_HALF_LENGTH)
        }
      }
      done = ship.side.manoeuvre === null && ship.side.request === null && !ship.side.patrol.offence && i > 10
    }
    return { closest, waitedMs, moving, done, stopped: ship.flight.stops.length }
  }

  for (const [label, spacing] of [['busy', 500], ['nose to tail', 160]] as const) {
    const runs = (thorough ? [1, 2, 3, 4, 5, 6] : [1]).flatMap((seed) => (['patrol', 'service'] as const).map((owner) => drive(seed, spacing, owner)))
    const closest = Math.min(...runs.map((r) => r.closest))
    const waited = Math.max(...runs.map((r) => r.waitedMs))
    check(
      runs.every((r) => r.done && r.moving && r.stopped === 1) && closest > 0,
      `stops: in ${label} traffic, reloading throughout, every ship stops, rejoins and touches nobody (closest ${closest.toFixed(0)} m, longest wait ${(waited / 1000).toFixed(1)} s)`,
    )
  }

  // --- A gap that never comes ---
  const exit = long.exits[0]
  const start = launch(long)
  const asked = requestExit(long, start.flight, start.side, exit.id)
  const parked = travel(long, [], { ...start, side: asked.ok ? asked.roadside : start.side }, { until: (s) => s.side.manoeuvre?.stage === 'holding' })
  const left = leaveBerth(parked.ship.side)
  const ready = { ...parked.ship, side: left.ok ? left.roadside : parked.ship.side }
  const wall = (f: FlightState): LaneNeighbour[] => Array.from({ length: 40 }, (_, i) => ({ lane: 2, distance: f.distance - 200 + 60 * i, speed: 0 }))
  const stuck = travel(long, [], ready, { input: { neighbours: wall }, until: (s) => s.side.manoeuvre?.stage === 'merging' })
  const waited = stuck.ship.flight.elapsedMs - ready.flight.elapsedMs
  check(
    waited >= MERGE_WAIT_MAX_MS && waited <= MERGE_WAIT_MAX_MS + 500,
    `stops: a road that never opens holds a ship ${Math.round(waited / 1000)} s at most, never for good`,
  )
  const waiting = travel(long, [], ready, { input: { neighbours: wall }, maxSteps: 100 })
  const asks = readRoadside(long, [], waiting.ship.flight, waiting.ship.side)
  const away = travel(long, [], reload(long, waiting.ship), { stepMs: 24 * HOUR })
  check(
    asks.stage === 'waiting' && asks.yieldLane === null && asks.hullClear && away.ship.flight.docked && count(away.events, 'stop-reached') === 0,
    'stops: a ship waiting for a gap holds up nobody, and a hidden tab lets it go and dock',
  )
}

// --- Damaged and retuned saves ------------------------------------------------------

function verifyDamage(check: Check, long: FlightRoute): void {
  const exit = long.exits[0]
  const start = launch(long)
  const asked = requestExit(long, start.flight, start.side, exit.id)
  const parked = travel(long, [], { ...start, side: asked.ok ? asked.roadside : start.side }, { until: (s) => s.side.manoeuvre?.stage === 'holding' }).ship
  const junk: unknown[] = [
    undefined,
    null,
    'x',
    [],
    { patrol: 4, manoeuvre: 'no', request: 9 },
    { manoeuvre: { owner: 'service', refId: 'exit-9', stage: 'merging', stageMs: Number.NaN } },
    { manoeuvre: { owner: 'patrol', refId: 'offence-1', stage: 'holding', stageMs: -4 } },
  ]
  const freed = junk.every((raw) => {
    const back = restoreRoadside(long, parked.flight, raw)
    const next = travel(long, [], { flight: back.flight, side: back.roadside, control: 'autopilot' }, { maxSteps: 3 }).ship
    const left = leaveBerth(next.side)
    return left.ok && travel(long, [], { ...next, side: left.roadside }, { stepMs: HOUR }).ship.flight.docked
  })
  check(freed, 'stops: a berthed save that lost its roadside record can still leave and dock')
  const cruising = travel(long, [], launch(long), { until: (s) => s.flight.distance > 9_000 }).ship
  check(
    junk.every((raw) => {
      const back = restoreRoadside(long, cruising.flight, raw)
      return back.roadside.manoeuvre === null && same(back.flight, cruising.flight)
    }),
    'stops: damaged roadside records never stop a ship that was simply flying',
  )

  // The road is 10% longer than when the flight was saved.
  const near = [patrolAt('p', 3_500)]
  let kept = 0
  const stages: ManoeuvreStage[] = ['lining-up', 'leaving', 'holding', 'waiting', 'merging', 'settling']
  for (const stage of stages) {
    const ship = travel(long, near, launch(long, 'manual'), { stepMs: 20, input: { pilot: { cruiseSpeed: FLAT_OUT } }, until: (s) => s.side.manoeuvre?.stage === stage })
    const flight = restoreFlight(long, JSON.parse(JSON.stringify(ship.ship.flight)), long.length / 1.1)
    const back = restoreRoadside(long, flight, JSON.parse(JSON.stringify(ship.ship.side)))
    const on = travel(long, near, { flight: back.flight, side: back.roadside, control: 'autopilot' })
    if (on.ship.flight.docked && ship.charged + on.charged === 25 && !on.stoppedInLane && !on.reversed) kept++
  }
  check(kept === stages.length, 'stops: a road retuned between save and load moves the stop with it, at every stage, with one fine')

  // Something else lets the ship out: the old Continue button, say.
  const loose = advanceFlight(long, parked.flight, 0, { releaseStopId: manoeuvreStopId({ owner: 'service', refId: exit.id }) }).state
  const on = travel(long, [], { ...parked, flight: loose })
  check(on.ship.flight.docked && on.stages[0] === 'merging', 'stops: a stop released from outside still merges and flies on')
}

// --- With the game's own save ---------------------------------------------------------

function verifyWithSave(check: Check): void {
  /** What journeyService.syncJourney has to do. The roadside sits beside the journey here. */
  const sync = (game: GameState, side: RoadsideState, patrols: Patrol[], ms: number, cruiseSpeed?: number) => {
    const journey = game.journey!
    const route = journeyRoute(journey)
    const step = advanceRoadside(route, patrols, journey.flight, side, ms, {
      control: journey.control,
      paused: journey.paused,
      pilot: { cruiseSpeed },
      wallet: { credits: game.credits, fuelReserve: cheapestFuelOut(journey.destinationPlanetId, game.ship.engineLevel, game.ship.propulsionUnits) },
    })
    const paid: GameState = {
      ...game,
      credits: game.credits - step.charged,
      journey: { ...journey, flight: step.flight, control: step.control },
    }
    const docked = step.flight.docked
    return {
      game: docked ? arrive({ ...paid, journey: null }, journey.destinationPlanetId, journey.gameDays) : paid,
      side: step.roadside,
    }
  }
  const fresh = createNewGame()
  const booked = bookJourney(fresh, 'ironreach', 1_000).state
  const route = journeyRoute(booked.journey!)
  const exit = route.exits[0]

  let game = booked
  const asked = requestExit(route, game.journey!.flight, createRoadside(), exit.id)
  let side = asked.ok ? asked.roadside : createRoadside()
  for (let i = 0; i < 2_000 && side.manoeuvre?.stage !== 'holding'; i++) ({ game, side } = sync(game, side, [], 50))
  ;({ game, side } = sync(game, side, [], 24 * HOUR))
  check(
    side.manoeuvre?.stage === 'holding' &&
      game.day === fresh.day &&
      game.planetId === 'eden' &&
      game.credits === booked.credits &&
      same(game.markets, booked.markets) &&
      same(game.contracts, booked.contracts) &&
      !canTravel(game, 'straton').ok,
    'stops: a berth advances no days, opens no market, charges nothing and offers no other journey',
  )
  const left = leaveBerth(side)
  if (left.ok) side = left.roadside
  ;({ game, side } = sync(game, side, [], HOUR))
  check(
    game.journey === null && game.planetId === 'ironreach' && game.day === fresh.day + 3 && game.credits === booked.credits && game.stats.tripsMade === booked.stats.tripsMade,
    'stops: after a visit the ship docks on its booked day, with the fuel and the trip counted once',
  )

  const speeding: GameState = { ...booked, journey: { ...booked.journey!, control: 'manual' } }
  const patrols = [patrolAt('p', route.profile[2].startDistance + PATROL_RANGE)]
  let caught = { game: speeding, side: createRoadside() }
  for (let i = 0; i < 5_000 && caught.game.journey; i++) caught = sync(caught.game, caught.side, patrols, 50, FLAT_OUT)
  const plain = sync(booked, createRoadside(), [], HOUR).game
  const receipts = caught.side.patrol.receipts
  check(
    receipts.length === 1 &&
      receipts[0].charged > 0 &&
      caught.game.credits === plain.credits - receipts[0].charged &&
      same({ ...caught.game, credits: 0, updatedAt: 0 }, { ...plain, credits: 0, updatedAt: 0 }),
    `stops: a fine takes its ${receipts[0]?.charged} cr once and changes nothing else in the save: not profit, cargo, contracts or days`,
  )
}

// --- On its own ------------------------------------------------------------------------

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let failed = 0
  verifyStops((cond, label) => {
    if (!cond) failed++
    console.log(`${cond ? 'ok  ' : 'FAIL'} ${label}`)
  }, process.argv.includes('--long'))
  if (failed > 0) {
    console.error(`${failed} check(s) failed`)
    process.exitCode = 1
  }
}
