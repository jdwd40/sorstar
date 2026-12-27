/**
 * Checks for the highway flight model in src/flight. Run as part of
 * `npm run verify`. Every flight here is flown on a test clock: time is handed
 * to the model as a number, so ten-minute trips are checked in milliseconds.
 */
import { createNewGame } from '../src/services/gameService'
import { contractRoute, generateContract } from '../src/services/contractService'
import { PLANETS, distanceBetween, fuelCostBetween } from '../src/data/gameData'
import type { Contract } from '../src/types/game'
import {
  CRUISE_LIMIT,
  CRUISE_SPEED,
  MAX_CATCH_UP_MS,
  SCHEDULE_SECONDS,
  TICK_MS,
  addStop,
  advanceFlight,
  createFlight,
  planFlight,
  readFlight,
  scheduledSeconds,
  segmentAt,
  standardMsAtDistance,
  standardSpeedAtMs,
  type FlightEvent,
  type FlightInput,
  type FlightRoute,
  type FlightState,
} from '../src/flight'

type Check = (cond: boolean, label: string) => void

/**
 * Map distance in ly between every pair of planets, in PLANETS order, as it
 * stood on main at 320830d before this model existed. A row per planet.
 */
const DISTANCES_AT_320830D = [
  '064543356',
  '605358426',
  '450676339',
  '536037444',
  '457306462',
  '386760577',
  '343445026',
  '523467208',
  '669427680',
]

const routeOf = (fromId: string, toId: string): FlightRoute => {
  const plan = planFlight(fromId, toId)
  if (!plan.ok) throw new Error(`no route ${fromId} to ${toId}: ${plan.reason}`)
  return plan.route
}

interface Flown {
  state: FlightState
  events: FlightEvent[]
  steps: number
  /** True if the ship ever went backwards, left the road, or broke a limit. */
  wentBackwards: boolean
  overLimit: boolean
}

/** Flies until docked, or until the steps run out. `stepMs` supplies each step. */
function fly(
  route: FlightRoute,
  start: FlightState,
  stepMs: (i: number) => number,
  input: FlightInput = {},
  maxSteps = 500_000,
): Flown {
  let state = start
  const events: FlightEvent[] = []
  let steps = 0
  let wentBackwards = false
  let overLimit = false
  while (!state.docked && steps < maxSteps) {
    const step = advanceFlight(route, state, stepMs(steps), input)
    if (step.state.distance < state.distance || step.state.distance > route.length) wentBackwards = true
    if (step.state.speed > segmentAt(route, step.state.distance).speedLimit + 1e-9) overLimit = true
    state = step.state
    events.push(...step.events)
    steps++
  }
  return { state, events, steps, wentBackwards, overLimit }
}

/** A small seeded generator, so "irregular" is the same irregular every run. */
function seeded(seed: number): () => number {
  let x = seed >>> 0
  return () => {
    x = (Math.imul(x, 1664525) + 1013904223) >>> 0
    return x / 0x100000000
  }
}

const docks = (events: FlightEvent[]): number => events.filter((e) => e.type === 'docked').length

export function verifyFlight(check: Check): void {
  // --- Nothing the calendar or the fuel bill reads has moved ---------------
  const matrix = PLANETS.map((a) => PLANETS.map((b) => (a === b ? 0 : distanceBetween(a, b))).join(''))
  check(
    PLANETS.length === 9 && matrix.join(' ') === DISTANCES_AT_320830D.join(' '),
    'flight: all map distances are what they were before the flight model',
  )
  const game = createNewGame()
  const contractsBefore = JSON.stringify(
    PLANETS.map((p) => [0, 1, 2].map((slot) => generateContract(game, p.id, 1, slot))),
  )
  const gameBefore = JSON.stringify(game)

  // --- All 72 directed journeys -------------------------------------------
  const routes: FlightRoute[] = []
  let planned = 0
  let onTimetable = 0
  let wellFormed = 0
  let dockedOnTime = 0
  let mirrored = 0
  let contractDaysKept = 0
  for (const from of PLANETS) {
    for (const to of PLANETS) {
      if (from === to) continue
      const plan = planFlight(from.id, to.id)
      if (!plan.ok) continue
      planned++
      const route = plan.route
      routes.push(route)
      const ly = distanceBetween(from, to)
      if (route.distanceLy === ly && route.scheduledMs === SCHEDULE_SECONDS[ly] * 1000) onTimetable++

      const phases = route.segments.map((s) => s.phase).join(',')
      const contiguous = route.segments.every(
        (s, i) => s.start === (i === 0 ? 0 : route.segments[i - 1].end) && s.end > s.start,
      )
      const last = route.segments[route.segments.length - 1]
      const lanesOk = route.segments.every(
        (s) => s.laneCentres.length > 0 && s.defaultLane >= 0 && s.defaultLane < s.laneCentres.length,
      )
      // The standard profile is legal everywhere: sampled each tenth of a second.
      let legal = true
      for (let ms = 0; ms <= route.scheduledMs; ms += 100) {
        const piece = route.profile.find((p) => ms < p.endMs) ?? route.profile[route.profile.length - 1]
        const limit = route.segments.find((s) => s.phase === piece.phase)!.speedLimit
        if (standardSpeedAtMs(route, ms) > limit) legal = false
      }
      const cruise = route.segments.find((s) => s.phase === 'cruise')!
      const signsOk =
        route.signs.length > 0 &&
        route.signs.every((sign) => sign.distance >= 0 && sign.distance <= sign.appliesAt) &&
        route.signs.some((sign) => sign.kind === 'port' && sign.planetId === to.id) &&
        route.signs.filter((sign) => sign.kind === 'limit').length === 3
      const exitsOk =
        route.exits.length > 0 &&
        route.exits.every(
          (exit) =>
            exit.distance > cruise.start &&
            exit.distance < cruise.end &&
            exit.signDistance < exit.distance &&
            route.signs.some((sign) => sign.kind === 'exit' && sign.exitId === exit.id),
        )
      const plain = JSON.stringify(JSON.parse(JSON.stringify(route))) === JSON.stringify(route)
      if (
        phases === 'departure,merge,cruise,approach,docking' &&
        contiguous &&
        last.end === route.length &&
        lanesOk &&
        legal &&
        signsOk &&
        exitsOk &&
        plain
      ) {
        wellFormed++
      }

      // Hand the whole trip over in one go: it docks on the second, exactly.
      const whole = advanceFlight(route, createFlight(route), MAX_CATCH_UP_MS)
      if (
        whole.state.docked &&
        whole.state.elapsedMs === route.scheduledMs &&
        whole.state.distance === route.length &&
        docks(whole.events) === 1
      ) {
        dockedOnTime++
      }

      const back = planFlight(to.id, from.id)
      if (back.ok && back.route.scheduledMs === route.scheduledMs && back.route.length === route.length) {
        mirrored++
      }

      const contract = { originPlanetId: from.id, destinationPlanetId: to.id } as Contract
      const leg = contractRoute(contract, 0)
      if (leg.days === ly && leg.fuelCost === fuelCostBetween(from.id, to.id, 0)) contractDaysKept++
    }
  }
  check(planned === 72, `flight: all 72 directed journeys plan (${planned})`)
  check(onTimetable === 72, `flight: every journey takes its timetabled time for its map distance (${onTimetable}/72)`)
  check(
    wellFormed === 72,
    `flight: every journey has five phases, lanes, legal standard speeds, signs and exits as plain data (${wellFormed}/72)`,
  )
  check(dockedOnTime === 72, `flight: every journey docks once, exactly on its scheduled time (${dockedOnTime}/72)`)
  check(mirrored === 72, `flight: both directions agree on duration and length (${mirrored}/72)`)
  check(
    contractDaysKept === 72,
    `flight: contract days and fuel for every journey still come from map distance (${contractDaysKept}/72)`,
  )

  // --- Journeys that cannot be planned ------------------------------------
  check(
    PLANETS.every((p) => !planFlight(p.id, p.id).ok),
    'flight: a journey to the planet the ship is at is rejected, for all nine',
  )
  check(
    [undefined, null, '', 'nowhere'].every((to) => !planFlight('eden', to).ok) &&
      !planFlight(undefined, 'eden').ok &&
      !planFlight('nowhere', 'eden').ok,
    'flight: a missing or unknown destination or origin is rejected',
  )

  // --- The timetable ------------------------------------------------------
  check(
    [60, 90, 150, 210, 300, 390, 480, 600].every((s, i) => scheduledSeconds(i + 2) === s),
    'flight: 2 to 9 ly map to 60, 90, 150, 210, 300, 390, 480 and 600 seconds',
  )
  check(
    scheduledSeconds(1) === 60 && scheduledSeconds(0) === 60 && scheduledSeconds(10) === 600 && scheduledSeconds(40) === 600,
    'flight: distances outside 2 to 9 ly are clamped to the nearest timing',
  )

  // --- The three named trips, on every kind of clock ----------------------
  const named: [string, string, number][] = [
    ['ironreach', 'straton', 60],
    ['eden', 'ironreach', 90],
    ['nextera', 'telos', 600],
  ]
  for (const [fromId, toId, seconds] of named) {
    const route = routeOf(fromId, toId)
    const T = seconds * 1000
    const label = `${fromId} to ${toId}`
    check(route.scheduledMs === T, `flight: ${label} is scheduled for ${seconds} s`)

    for (const fps of [30, 60]) {
      const frame = 1000 / fps
      const run = fly(route, createFlight(route), () => frame)
      const wall = run.steps * frame
      check(
        run.state.docked &&
          run.state.elapsedMs === T &&
          wall >= T - 1e-6 &&
          wall < T + frame + TICK_MS &&
          docks(run.events) === 1 &&
          !run.wentBackwards &&
          !run.overLimit,
        `flight: ${label} docks at ${seconds} s at ${fps} fps (${run.steps} frames, ${(wall / 1000).toFixed(3)} s)`,
      )
    }

    // Irregular frames: whole milliseconds from 1 to 250, a different mix each
    // seed. At equal total time the state matches one flown in a single step.
    const random = seeded(seconds)
    const irregular = fly(route, createFlight(route), () => 1 + Math.floor(random() * 250))
    check(
      irregular.state.docked && irregular.state.elapsedMs === T && docks(irregular.events) === 1 && !irregular.wentBackwards,
      `flight: ${label} docks at ${seconds} s on irregular steps (${irregular.steps} steps)`,
    )
    const pick = seeded(seconds + 1)
    let chopped = createFlight(route)
    let total = 0
    while (total < T / 2) {
      const step = 1 + Math.floor(pick() * 250)
      chopped = advanceFlight(route, chopped, step).state
      total += step
    }
    const single = advanceFlight(route, createFlight(route), total).state
    check(
      JSON.stringify(chopped) === JSON.stringify(single) && !single.docked,
      `flight: ${label} is in the same state after ${total} ms however the time is sliced`,
    )

    // A long suspension: 20 s flown, then the tab is hidden for two hours.
    const twoHours = 2 * 60 * 60 * 1000
    const awake = fly(route, createFlight(route), () => 1000 / 60, {}, 1200)
    const resumed = advanceFlight(route, awake.state, twoHours)
    const after = advanceFlight(route, resumed.state, twoHours)
    check(
      !awake.state.docked &&
        resumed.state.docked &&
        resumed.state.elapsedMs === T &&
        resumed.state.distance === route.length &&
        docks(resumed.events) === 1 &&
        resumed.simulatedMs <= MAX_CATCH_UP_MS &&
        Math.abs(resumed.simulatedMs + resumed.discardedMs - twoHours) < 1e-6 &&
        after.state === resumed.state &&
        after.events.length === 0,
      `flight: ${label} is docked once at ${seconds} s after a two-hour suspension, and stays docked`,
    )

    // The readout on autopilot: phases in order, and time left that is exact.
    let state = createFlight(route)
    const seen: string[] = [readFlight(route, state).phase]
    let exactEta = true
    let progressOk = true
    let lastProgress = 0
    while (!state.docked) {
      state = advanceFlight(route, state, 500).state
      const read = readFlight(route, state)
      if (seen[seen.length - 1] !== read.phase) seen.push(read.phase)
      if (read.remainingMs !== T - state.elapsedMs) exactEta = false
      if (read.progress < lastProgress || read.progress > 1) progressOk = false
      lastProgress = read.progress
    }
    check(
      seen.join(',') === 'departure,merge,cruise,approach,docking,docked' && exactEta && progressOk && lastProgress === 1,
      `flight: ${label} reads out each phase in order, rising progress and an exact time remaining`,
    )
  }

  // --- The readout mid-flight ---------------------------------------------
  {
    const route = routeOf('eden', 'ironreach')
    const cruising = advanceFlight(route, createFlight(route), 30_000).state
    const read = readFlight(route, cruising)
    check(
      read.phase === 'cruise' &&
        read.speed === CRUISE_SPEED &&
        read.speedLimit === CRUISE_LIMIT &&
        read.upcomingLimit !== null &&
        read.upcomingLimit.speedLimit < read.speedLimit &&
        read.upcomingLimit.distanceAhead > 0 &&
        read.remainingMs === 60_000 &&
        read.standardRemainingMs === 60_000 &&
        read.progress > 0 &&
        read.progress < 1,
      'flight: mid-cruise the readout gives speed, current and upcoming limits, phase, progress and time left',
    )
    const moved = advanceFlight(route, cruising, 5_000, { lane: 2 }).state
    const clamped = advanceFlight(route, cruising, 5_000, { lane: 99 }).state
    const cruise = route.segments.find((s) => s.phase === 'cruise')!
    check(
      cruising.lane === cruise.defaultLane &&
        moved.lane === 2 &&
        moved.lateral === cruise.laneCentres[2] &&
        clamped.lane === 2 &&
        moved.distance === advanceFlight(route, cruising, 5_000).state.distance,
      'flight: a lane change slides to the chosen lane centre, is kept on the road, and costs no time',
    )
    const paused = advanceFlight(route, cruising, 60_000, { paused: true })
    check(
      paused.state === cruising && paused.simulatedMs === 0 && paused.discardedMs === 0,
      'flight: an explicit pause passes no time at all',
    )
    const saved = JSON.parse(JSON.stringify(cruising)) as FlightState
    check(
      JSON.stringify(advanceFlight(route, saved, 40_000)) === JSON.stringify(advanceFlight(route, cruising, 40_000)),
      'flight: a flight saved as JSON mid-trip resumes exactly as if it had never been saved',
    )
  }

  // --- Variable speed ------------------------------------------------------
  for (const [fromId, toId] of [
    ['eden', 'ironreach'],
    ['nextera', 'telos'],
  ]) {
    const route = routeOf(fromId, toId)
    const timeAt = (input: FlightInput) => fly(route, createFlight(route), () => 100, input)
    const slow = timeAt({ cruiseSpeed: 120 })
    const standard = timeAt({})
    const legal = timeAt({ cruiseSpeed: CRUISE_LIMIT })
    const speeding = timeAt({ cruiseSpeed: 1000 })
    const ms = [slow, standard, legal, speeding].map((run) => run.state.elapsedMs)
    check(
      ms[0] > ms[1] && ms[1] > ms[2] && ms[2] > ms[3] && ms[1] === route.scheduledMs,
      `flight: ${fromId} to ${toId} takes ${ms.map((m) => (m / 1000).toFixed(1)).join(' > ')} s as cruise speed rises`,
    )
    check(
      !legal.overLimit && !standard.overLimit && !slow.overLimit && speeding.overLimit,
      `flight: ${fromId} to ${toId} at the cruise limit never breaks a limit; only flying above it does`,
    )
    check(
      [slow, legal, speeding].every(
        (run) => run.state.docked && run.state.distance === route.length && docks(run.events) === 1 && !run.wentBackwards,
      ),
      `flight: ${fromId} to ${toId} docks once at the port at every speed, never past it`,
    )
    const estimate = readFlight(route, createFlight(route), { cruiseSpeed: CRUISE_LIMIT }).remainingMs
    check(
      estimate < route.scheduledMs && Math.abs(estimate - ms[2]) < 5_000,
      `flight: the quoted time for a faster cruise (${(estimate / 1000).toFixed(1)} s) is within 5 s of the flight`,
    )
    // Traffic: held to 150 m/s for a minute's worth of steps, then released.
    const blocked = fly(route, createFlight(route), () => 100, { speedCap: 150 }, 300)
    const cleared = fly(route, blocked.state, () => 100)
    check(
      cleared.state.docked && cleared.state.elapsedMs > route.scheduledMs && !blocked.overLimit,
      `flight: ${fromId} to ${toId} held up behind slower traffic arrives late, and still arrives`,
    )
  }

  // --- Required stops ------------------------------------------------------
  {
    const route = routeOf('nextera', 'telos')
    const first = route.exits[0].distance
    const second = route.exits[route.exits.length - 1].distance + 500
    const day = 24 * 60 * 60 * 1000
    let booking = addStop(route, createFlight(route), { id: 'patrol', distance: first })
    if (booking.ok) booking = addStop(route, booking.state, { id: 'depot', distance: second })
    check(booking.ok && booking.state.stops.length === 2, 'flight: two required stops can be booked ahead of the ship')
    if (booking.ok) {
      const events: FlightEvent[] = []
      // A whole day in one step does not carry the ship past the first stop.
      const one = advanceFlight(route, booking.state, day)
      events.push(...one.events)
      check(
        one.state.distance === first && one.state.holdingStopId === 'patrol' && one.state.speed === 0 && !one.state.docked,
        'flight: a day-long step halts at the first required stop, at rest, not beyond it',
      )
      const waited = advanceFlight(route, one.state, day)
      const wrong = advanceFlight(route, waited.state, day, { releaseStopId: 'depot' })
      events.push(...waited.events, ...wrong.events)
      check(
        waited.state.distance === first && wrong.state.distance === first && wrong.state.holdingStopId === 'patrol',
        'flight: the ship waits at a stop until that stop is released, and releasing another does nothing',
      )
      // Releasing the first, held down for a day, still does not skip the second.
      const two = advanceFlight(route, wrong.state, day, { releaseStopId: 'patrol' })
      events.push(...two.events)
      check(
        two.state.distance === second && two.state.holdingStopId === 'depot' && !two.state.docked,
        'flight: releasing one stop for a day-long step still halts at the next',
      )
      const done = advanceFlight(route, two.state, day, { releaseStopId: 'depot' })
      const again = advanceFlight(route, done.state, day, { releaseStopId: 'depot' })
      events.push(...done.events, ...again.events)
      const reached = events.filter((e) => e.type === 'stop-reached').map((e) => (e.type === 'stop-reached' ? e.stopId : ''))
      check(
        done.state.docked &&
          done.state.distance === route.length &&
          docks(events) === 1 &&
          reached.join(',') === 'patrol,depot' &&
          again.state === done.state,
        'flight: after both stops the ship docks once, having stopped at each exactly once',
      )
      // The same trip at 60 fps and speeding: braked to rest at each stop.
      let state = booking.state
      let frames = 0
      let overshot = false
      const stoppedAt: number[] = []
      while (!state.docked && frames < 200_000) {
        const step = advanceFlight(route, state, 1000 / 60, {
          cruiseSpeed: 1000,
          releaseStopId: frames % 600 === 0 ? (state.holdingStopId ?? undefined) : undefined,
        })
        for (const e of step.events) if (e.type === 'stop-reached') stoppedAt.push(step.state.distance)
        const next = step.state.stops.find((s) => !s.cleared)
        if (next && step.state.distance > next.distance) overshot = true
        state = step.state
        frames++
      }
      check(
        state.docked && !overshot && stoppedAt.length === 2 && stoppedAt[0] === first && stoppedAt[1] === second,
        'flight: a speeding ship at 60 fps comes to rest on each stop and never passes one unreleased',
      )
    }
    const midway = advanceFlight(route, createFlight(route), 100_000).state
    check(
      !addStop(route, midway, { id: 'behind', distance: midway.distance - 1 }).ok &&
        !addStop(route, midway, { id: 'off', distance: route.length }).ok &&
        !addStop(route, midway, { id: 'nan', distance: Number.NaN }).ok,
      'flight: a stop behind the ship or off the road is refused',
    )
    check(
      Math.abs(standardMsAtDistance(route, midway.distance) - 100_000) < 1e-6,
      'flight: distance and timetable time convert back and forth',
    )
  }

  // --- Bounded catch-up ----------------------------------------------------
  {
    const route = routeOf('nextera', 'telos')
    const cruising = advanceFlight(route, createFlight(route), 60_000).state
    const day = 24 * 60 * 60 * 1000
    const stuck = advanceFlight(route, cruising, day, { speedCap: 0 })
    check(
      stuck.simulatedMs === MAX_CATCH_UP_MS &&
        stuck.discardedMs === day - MAX_CATCH_UP_MS &&
        stuck.state.elapsedMs === 60_000 + MAX_CATCH_UP_MS &&
        !stuck.state.docked,
      'flight: one step never simulates more than the catch-up bound, and reports what it dropped',
    )
    const odd = [Number.NaN, -5_000, Number.POSITIVE_INFINITY, 0].map((ms) => advanceFlight(route, cruising, ms))
    check(
      odd.every((step) => JSON.stringify(step.state) === JSON.stringify(cruising)),
      'flight: a negative, zero or meaningless amount of time moves nothing',
    )
    const slowest = advanceFlight(route, createFlight(route), MAX_CATCH_UP_MS, { cruiseSpeed: 0 })
    check(
      slowest.state.docked && slowest.state.elapsedMs > route.scheduledMs,
      `flight: the slowest possible ten-minute trip (${(slowest.state.elapsedMs / 1000).toFixed(0)} s) still fits in one catch-up`,
    )
  }

  // --- Flying changed nothing else ----------------------------------------
  check(
    JSON.stringify(game) === gameBefore &&
      JSON.stringify(PLANETS.map((p) => [0, 1, 2].map((slot) => generateContract(game, p.id, 1, slot)))) ===
        contractsBefore &&
      fuelCostBetween('eden', 'ironreach', 0) === 18 &&
      distanceBetween(PLANETS[0], PLANETS[6]) === 3,
    'flight: planning and flying every route leaves the save, the contract board and the fuel bill untouched',
  )
}
