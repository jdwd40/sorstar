/**
 * Checks for highway traffic and the autopilot in src/flight/traffic.ts. Run as
 * part of `npm run verify`. Flights are flown on a test clock with the same
 * three calls the flight deck makes each frame, so what is measured here is
 * what the game does.
 */
import { PLANETS } from '../src/data/gameData'
import { createNewGame } from '../src/services/gameService'
import { bookJourney, syncJourney } from '../src/services/journeyService'
import { hashString } from '../src/utils/hash'
import {
  CRUISE_LIMIT,
  HOLD_UP_MS,
  HULL_WIDTH,
  HighwayDirector,
  MAX_LIVE_VEHICLES,
  OPPOSING_LATERAL,
  RESUME_CLEAR,
  SHIP_LENGTH,
  STANDSTILL_GAP,
  TRAFFIC_AHEAD,
  TRAFFIC_BEHIND,
  TRAFFIC_EDGE,
  advanceFlight,
  createFlight,
  densityFor,
  planFlight,
  readFlight,
  standardMsAtDistance,
  type FlightReadout,
  type FlightRoute,
  type FlightState,
  type TrafficOptions,
  type TrafficVehicle,
  type VehicleKind,
} from '../src/flight'

type Check = (cond: boolean, label: string) => void

const routeOf = (fromId: string, toId: string): FlightRoute => {
  const plan = planFlight(fromId, toId)
  if (!plan.ok) throw new Error(`no route ${fromId} to ${toId}: ${plan.reason}`)
  return plan.route
}

function seeded(seed: number): () => number {
  let x = seed >>> 0
  return () => {
    x = (Math.imul(x, 1664525) + 1013904223) >>> 0
    return x / 0x100000000
  }
}

/** Clear road between two hulls end to end, or negative if they overlap. */
const clearance = (a: { distance: number; length: number }, b: { distance: number; length: number }): number =>
  Math.abs(a.distance - b.distance) - (a.length + b.length) / 2

interface Run {
  flight: FlightState
  director: HighwayDirector
  frames: number
  /** Seconds late against the timetable. */
  late: number
  /** Frames in which a hull overlapped the ship's, or another's. */
  shipHits: number
  trafficHits: number
  /** The least clear road to anything sharing the ship's lane. */
  minGap: number
  nudges: number
  /** Frames flown above the limit, and the fastest cruise speed the autopilot asked for. */
  overLimit: number
  maxAsked: number
  maxLive: number
  maxDrawn: number
  /** The nearest to the ship that anything first appeared, once the flight was under way. */
  nearestArrival: number
  /** Ids of each kind seen passing the ship, and of each kind the ship passed. */
  passedBy: Set<number>
  overtaken: Set<number>
  kinds: Set<VehicleKind>
  /** The most bulk carriers seen in the slow lane at once, within a kilometre ahead. */
  convoy: number
  /** The ship's lane changes, as "from>to" in order. */
  lanes: string[]
  /** The least clear road to traffic in the slow lane at the moment the ship joined it. */
  mergeGap: number
  /** Vehicles seen leaving the slip for the highway. */
  rampMerges: number
  /** The most ships seen on the slip or the apron ahead of the ship on approach. */
  queue: number
  /** Share of frames with nothing on the ship's carriageway within 500 m. */
  openRoad: number
  oncomingTooClose: boolean
  oncomingSeen: number
  docks: number
}

interface Hooks {
  /** Called each frame before the ship moves. Return false to fly this frame without the director. */
  frame?: (i: number, run: Run, readout: FlightReadout) => void
  /** Frames to fly without traffic, as a hidden tab does: [from, to). */
  hidden?: [number, number]
  /** Called on the first frame after `hidden`. */
  resumed?: (vehicles: TrafficVehicle[], readout: FlightReadout) => void
  maxFrames?: number
}

/** Flies a route through traffic until docked. `frameMs` supplies each frame's length. */
function flyThrough(
  route: FlightRoute,
  seed: number,
  options: TrafficOptions,
  frameMs: (i: number) => number,
  hooks: Hooks = {},
): Run {
  const director = new HighwayDirector(route, seed, options)
  let flight = createFlight(route)
  let readout = readFlight(route, flight)
  let vehicles = director.follow(readout)
  const run: Run = {
    flight,
    director,
    frames: 0,
    late: 0,
    shipHits: 0,
    trafficHits: 0,
    minGap: Infinity,
    nudges: 0,
    overLimit: 0,
    maxAsked: 0,
    maxLive: 0,
    maxDrawn: 0,
    nearestArrival: Infinity,
    passedBy: new Set(),
    overtaken: new Set(),
    kinds: new Set(),
    convoy: 0,
    lanes: [],
    mergeGap: Infinity,
    rampMerges: 0,
    queue: 0,
    openRoad: 0,
    oncomingTooClose: false,
    oncomingSeen: 0,
    docks: 0,
  }
  let known = new Map<number, { rel: number; lane: number | null }>()
  for (const v of vehicles) known.set(v.id, { rel: v.distance - readout.distance, lane: v.lane })
  let open = 0
  const limit = hooks.maxFrames ?? 400_000

  while (!flight.docked && run.frames < limit) {
    const i = run.frames
    hooks.frame?.(i, run, readout)
    const hidden = hooks.hidden !== undefined && i >= hooks.hidden[0] && i < hooks.hidden[1]
    const input = hidden ? {} : director.input()
    run.maxAsked = Math.max(run.maxAsked, input.cruiseSpeed ?? 0)
    const laneBefore = flight.lane
    const step = advanceFlight(route, flight, frameMs(i), input)
    flight = step.state
    run.docks += step.events.filter((e) => e.type === 'docked').length
    readout = readFlight(route, flight, input)
    run.frames++
    if (readout.speed > readout.speedLimit + 1e-6) run.overLimit++
    if (hidden) continue

    const rebuilt = hooks.hidden !== undefined && i === hooks.hidden[1]
    vehicles = director.follow(readout)
    if (rebuilt) hooks.resumed?.(vehicles, readout)
    const traffic = director.traffic!
    run.maxLive = Math.max(run.maxLive, traffic.live.length)
    run.maxDrawn = Math.max(run.maxDrawn, vehicles.length)
    const ship = { distance: readout.distance, length: SHIP_LENGTH }

    if (flight.lane !== laneBefore) {
      run.lanes.push(`${laneBefore}>${flight.lane}`)
      if (laneBefore === 3 && flight.lane === 2) {
        for (const v of vehicles) if (v.lane === 2) run.mergeGap = Math.min(run.mergeGap, clearance(v, ship))
      }
    }

    const seen = new Map<number, { rel: number; lane: number | null }>()
    let near = false
    let convoy = 0
    let queue = 0
    for (const v of vehicles) {
      const rel = v.distance - readout.distance
      seen.set(v.id, { rel, lane: v.lane })
      run.kinds.add(v.kind)
      if (v.opposing) {
        run.oncomingSeen++
        if (v.lateral > OPPOSING_LATERAL || v.lane !== null || v.speed >= 0) run.oncomingTooClose = true
        continue
      }
      if (v.lane === null) continue
      const before = known.get(v.id)
      if (!before) {
        if (!rebuilt) run.nearestArrival = Math.min(run.nearestArrival, Math.abs(rel))
      } else {
        if (before.rel < 0 && rel >= 0) run.passedBy.add(v.id)
        if (before.rel > 0 && rel <= 0) run.overtaken.add(v.id)
        if (before.lane === 3 && v.lane === 2) run.rampMerges++
      }
      if (Math.abs(v.lateral - readout.lateral) < HULL_WIDTH) {
        const gap = clearance(v, ship)
        run.minGap = Math.min(run.minGap, gap)
        if (gap < 0) run.shipHits++
      }
      if (Math.abs(rel) < 500) near = true
      if ((v.kind === 'bulk' || v.kind === 'freighter') && v.lane === 2 && rel > 0 && rel < 1000) convoy++
      if ((v.lane === 3 || v.lane === 4) && rel > 0 && readout.phase === 'approach') queue++
    }
    known = seen
    run.convoy = Math.max(run.convoy, convoy)
    run.queue = Math.max(run.queue, queue)
    if (!near) open++

    const live = traffic.live
    for (let a = 0; a < live.length; a++) {
      for (let b = a + 1; b < live.length; b++) {
        if (Math.abs(live[a].lateral - live[b].lateral) < HULL_WIDTH && clearance(live[a], live[b]) < 0) run.trafficHits++
      }
    }
  }
  run.flight = flight
  run.nudges = director.traffic?.nudges ?? 0
  run.late = (flight.elapsedMs - route.scheduledMs) / 1000
  run.openRoad = open / Math.max(1, run.frames)
  return run
}

const FPS60 = () => 1000 / 60
const clean = (run: Run): boolean =>
  run.flight.docked && run.docks === 1 && run.shipHits === 0 && run.trafficHits === 0 && run.nudges === 0 && run.overLimit === 0

const kindOf = (run: Run, id: number): VehicleKind | undefined => run.director.traffic?.rails[id - 1]?.kind

export function verifyTraffic(check: Check): void {
  const pilot = routeOf('eden', 'ironreach')
  const back = routeOf('ironreach', 'eden')

  // --- The road itself -----------------------------------------------------
  check(
    pilot.segments.every((s) => s.laneCentres.every((centre, i) => centre === (i - 1) * 30)) &&
      pilot.segments.map((s) => s.laneCentres.length).join(',') === '4,4,3,4,4' &&
      pilot.segments[0].defaultLane === 3 &&
      pilot.segments[4].defaultLane === 3,
    'traffic: a lane number is the same place on every stretch, and the port slip is lane 3',
  )

  // --- Fixture: sparse. A courier goes by; long views of empty space ------
  {
    const run = flyThrough(pilot, 101, { density: 'sparse', blocks: ['quiet', 'courier'] }, FPS60)
    const couriers = [...run.passedBy].filter((id) => kindOf(run, id) === 'courier')
    check(clean(run), `traffic: sparse fixture docks hands-free with no contact (${run.late.toFixed(2)} s late)`)
    check(couriers.length >= 1, `traffic: sparse fixture shows a courier passing the ship (${couriers.length})`)
    check(
      run.openRoad > 0.25,
      `traffic: sparse fixture leaves the road clear within 500 m for ${(run.openRoad * 100).toFixed(0)}% of the flight`,
    )
  }

  // --- Fixture: busy. A slow convoy, a merge from the slip, a port queue ---
  {
    const options: TrafficOptions = { density: 'busy', blocks: ['convoy', 'single', 'quiet'], rampHauler: true, queue: 3 }
    const run = flyThrough(pilot, 202, options, FPS60)
    const bulk = [...run.overtaken].filter((id) => kindOf(run, id) === 'bulk' || kindOf(run, id) === 'freighter')
    check(clean(run), `traffic: busy fixture docks hands-free with no contact (${run.late.toFixed(2)} s late)`)
    check(
      run.convoy >= 3 && bulk.length >= 3,
      `traffic: busy fixture shows a slow convoy (${run.convoy} haulers together) and the ship passing it (${bulk.length} passed)`,
    )
    check(
      run.lanes[0] === '3>2' && run.mergeGap >= STANDSTILL_GAP && run.rampMerges >= 1,
      `traffic: busy fixture shows a safe merge: the ship joins from the slip with ${run.mergeGap.toFixed(0)} m clear, and a hauler merges ahead`,
    )
    check(run.queue >= 2, `traffic: busy fixture shows a port queue (${run.queue} ships on the slip ahead on approach)`)
    check(
      run.lanes.join(' ').endsWith('2>3') && run.flight.lane === 3,
      `traffic: the ship leaves the highway onto the slip to dock (${run.lanes.join(' ')})`,
    )
  }

  // --- Fixture: blocked lane. Both through lanes shut by slow ships -------
  {
    const run = flyThrough(pilot, 303, { density: 'busy', blocks: ['blocked'], rampHauler: false, queue: 1 }, FPS60)
    const viaPassing = run.lanes.filter((l) => l === '1>0').length
    check(clean(run), `traffic: blocked-lane fixture docks hands-free with no contact (${run.late.toFixed(2)} s late)`)
    check(
      viaPassing >= 1 && run.overtaken.size >= 4,
      `traffic: blocked-lane fixture is passed through the reserved lane (${viaPassing} passes, ${run.overtaken.size} ships overtaken)`,
    )
    check(run.late < 3, `traffic: a blocked lane costs ${run.late.toFixed(2)} s, not a queue`)
  }

  // --- Nothing appears beside the ship, or through it ---------------------
  {
    let nearest = Infinity
    let hits = 0
    let minGap = Infinity
    const kinds = new Set<VehicleKind>()
    let oncoming = 0
    let apart = true
    for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
      const run = flyThrough(seed % 2 ? pilot : back, seed, {}, FPS60)
      nearest = Math.min(nearest, run.nearestArrival)
      oncoming += run.oncomingSeen
      apart &&= !run.oncomingTooClose
      hits += run.shipHits + run.trafficHits + run.nudges
      minGap = Math.min(minGap, run.minGap)
      for (const kind of run.kinds) kinds.add(kind)
    }
    check(
      nearest >= Math.min(TRAFFIC_BEHIND, TRAFFIC_AHEAD) - TRAFFIC_EDGE - 50,
      `traffic: over eight seeded flights nothing appears closer than ${nearest.toFixed(0)} m to the ship`,
    )
    check(hits === 0 && minGap > 0, `traffic: nothing passes through the hull; the closest in the ship's lane is ${minGap.toFixed(0)} m`)
    check(
      ['bulk', 'freighter', 'liner', 'courier', 'tug'].every((kind) => kinds.has(kind as VehicleKind)),
      `traffic: carriers, freighters, liners, couriers and tugs all appear (${[...kinds].sort().join(', ')})`,
    )
    check(
      apart && oncoming > 0,
      `traffic: oncoming traffic stays across the median, ${-OPPOSING_LATERAL - 30} m clear of the nearest lane (${oncoming} sightings)`,
    )
    const densities = new Set(Array.from({ length: 60 }, (_, seed) => densityFor(seed + 1)))
    check(densities.size === 3, 'traffic: journey seeds give sparse, normal and busy roads')
  }

  // --- Hands-free timing against the timetable ----------------------------
  {
    const lates: number[] = []
    let allClean = true
    let maxAsked = 0
    for (let seed = 1; seed <= 6; seed++) {
      for (const route of [pilot, back]) {
        const run = flyThrough(route, seed * 7919, {}, FPS60)
        lates.push(run.late)
        allClean &&= clean(run)
        maxAsked = Math.max(maxAsked, run.maxAsked)
      }
    }
    const worst = Math.max(...lates)
    const mean = lates.reduce((a, b) => a + b, 0) / lates.length
    check(
      allClean && Math.min(...lates) >= 0,
      'traffic: 12 seeded pilot flights, both directions, dock without input, fines or contact',
    )
    check(
      worst <= 3,
      `traffic: Eden-Ironreach in both directions takes 90 s plus ${mean.toFixed(2)} s on average, ${worst.toFixed(2)} s at worst`,
    )
    check(maxAsked <= CRUISE_LIMIT, `traffic: the autopilot never asks for more than the limit (${maxAsked.toFixed(0)} m/s at most)`)

    // Every directed journey once, at 5 fps: quick to check, and the hardest rate to fly at.
    let flown = 0
    let cleanAll = 0
    let worstAll = 0
    let worstShare = 0
    let worstName = ''
    let total = 0
    let maxLive = 0
    let maxDrawn = 0
    let maxRails = 0
    for (const from of PLANETS) {
      for (const to of PLANETS) {
        if (from === to) continue
        const route = routeOf(from.id, to.id)
        const run = flyThrough(route, flown * 2654435761, {}, () => 200)
        flown++
        if (clean(run)) cleanAll++
        total += run.late
        maxLive = Math.max(maxLive, run.maxLive)
        maxDrawn = Math.max(maxDrawn, run.maxDrawn)
        maxRails = Math.max(maxRails, run.director.traffic!.rails.length)
        if (run.late > worstAll) {
          worstAll = run.late
          worstName = `${from.id} to ${to.id}`
        }
        worstShare = Math.max(worstShare, run.late / (route.scheduledMs / 1000))
      }
    }
    check(cleanAll === 72, `traffic: all 72 directed journeys dock hands-free at 5 fps without fines or contact (${cleanAll}/72)`)
    check(
      worstAll <= 6 && worstShare <= 0.05,
      `traffic: across all 72, traffic adds ${(total / flown).toFixed(2)} s on average and ${worstAll.toFixed(2)} s at worst (${worstName}), ${(worstShare * 100).toFixed(1)}% of a trip at most`,
    )
    check(
      maxLive <= MAX_LIVE_VEHICLES && maxDrawn <= MAX_LIVE_VEHICLES + 40 && maxRails <= 250,
      `traffic: cost is bounded: ${maxLive} vehicles simulated at most, ${maxDrawn} handed to the view, ${maxRails} planned for the longest road`,
    )
  }

  // --- Nothing waits for ever ----------------------------------------------
  {
    // The standstill from review: the ship at rest at the end of the origin
    // slip asking for the slow lane, and a hauler at rest alongside, 23 m back.
    const director = new HighwayDirector(pilot, 1, { blocks: ['quiet'], rampHauler: false, queue: 0 })
    const slipEnd = pilot.segments[2].start - 50
    let flight: FlightState = {
      ...createFlight(pilot),
      distance: slipEnd,
      standardMs: standardMsAtDistance(pilot, slipEnd),
      elapsedMs: 60_000,
      pace: 0,
      speed: 0,
    }
    director.follow(readFlight(pilot, flight))
    const traffic = director.traffic!
    traffic.live.length = 0
    traffic.rails.push({ kind: 'bulk', lane: 2, p0: 0, v: 0, bound: 'through', home: null, live: true, retired: false })
    traffic.live.push({
      id: traffic.rails.length,
      kind: 'bulk',
      distance: slipEnd - 23,
      lateral: 30,
      lane: 2,
      speed: 0,
      length: 120,
      opposing: false,
      braking: false,
      from: null,
      cruise: 150,
      bound: 'through',
      home: null,
    })
    let hits = 0
    for (let i = 0; i < 60 * 15 && flight.lane === 3; i++) {
      const input = director.input()
      flight = advanceFlight(pilot, flight, 1000 / 60, input).state
      for (const v of director.follow(readFlight(pilot, flight, input))) {
        if (v.lane !== null && Math.abs(v.lateral - flight.lateral) < HULL_WIDTH && clearance(v, { distance: flight.distance, length: SHIP_LENGTH }) < 0) hits++
      }
    }
    check(
      flight.lane === 2 && hits === 0 && director.traffic!.nudges === 0,
      `traffic: a ship and a hauler at rest side by side at the slip end sort themselves out (joined after ${((flight.elapsedMs - 60_000) / 1000).toFixed(1)} s)`,
    )

    // Every flight docks: 200 pilot flights seeded the way real journeys are.
    let docked = 0
    let worstLate = 0
    let worstStill = 0
    let contact = 0
    for (let n = 0; n < 100; n++) {
      for (const route of [pilot, back]) {
        const seed = hashString(`jrn@${route.fromId}>${route.toId}@${1 + ((n * 3) % 50)}#${n}`)
        let still = 0
        const run = flyThrough(route, seed, {}, () => 100, {
          maxFrames: 1800,
          frame: (_i, _run, readout) => {
            still = readout.speed < 0.5 && readout.elapsedMs > 3000 && readout.phase !== 'docking' ? still + 100 : 0
            worstStill = Math.max(worstStill, still)
          },
        })
        if (run.flight.docked) docked++
        worstLate = Math.max(worstLate, run.late)
        contact += run.shipHits + run.trafficHits + run.nudges + run.overLimit
      }
    }
    check(
      docked === 200 && contact === 0 && worstLate <= 5 && worstStill <= 2000,
      `traffic: 200 pilot flights on real journey seeds all dock (${docked}/200), ${worstLate.toFixed(2)} s late at worst, never at rest for more than ${(worstStill / 1000).toFixed(1)} s`,
    )
  }

  // --- Sudden braking ahead ------------------------------------------------
  {
    // The ship ahead stands on its brakes for four seconds, then gets going
    // again. Once in open cruise while the ship is following it closely, and
    // once on the slip, where there is no way round at all.
    const brakeCheck = (seed: number, options: TrafficOptions, where: 'cruise' | 'approach', within: number, crawl: number) => {
      let victim = -1
      let braked = 0
      let closest = Infinity
      const run = flyThrough(pilot, seed, options, FPS60, {
        frame: (_i, state, readout) => {
          const traffic = state.director.traffic!
          const ship = { distance: readout.distance, length: SHIP_LENGTH }
          if (victim < 0) {
            if (readout.phase !== where || readout.speed < 90) return
            const lead = traffic.live.find(
              (v) => v.lane === readout.lane && v.distance > readout.distance && clearance(v, ship) < within,
            )
            if (!lead) return
            victim = lead.id
          }
          const lead = traffic.live.find((v) => v.id === victim)
          if (!lead || braked >= 240) return
          braked++
          lead.speed = Math.max(crawl, lead.speed - 40 / 60)
          if (Math.abs(lead.lateral - readout.lateral) < HULL_WIDTH) closest = Math.min(closest, clearance(lead, ship))
        },
      })
      return { run, braked, closest }
    }
    // Following closely in cruise only happens when the passing lane is taken,
    // so the first seeded busy road where it does is the one used.
    let found: ReturnType<typeof brakeCheck> | null = null
    let foundSeed = 0
    for (let seed = 1; seed <= 60 && !found; seed++) {
      const tried = brakeCheck(seed, { density: 'busy' }, 'cruise', 260, 25)
      if (tried.braked >= 240 && tried.closest < 260) {
        found = tried
        foundSeed = seed
      }
    }
    check(
      found !== null && found.run.shipHits === 0 && found.run.trafficHits === 0 && found.run.nudges === 0 && found.closest > 0 && found.run.flight.docked,
      `traffic: a ship followed closely in cruise brakes at 40 m/s² to 25 m/s and is never touched (seed ${foundSeed}, ${found?.closest.toFixed(0)} m at the closest, ${found?.run.late.toFixed(1)} s lost)`,
    )
    const slip = brakeCheck(404, { density: 'busy', blocks: ['single', 'blocked'], queue: 3 }, 'approach', 600, 5)
    check(
      slip.braked >= 240 && slip.run.shipHits === 0 && slip.run.trafficHits === 0 && slip.run.nudges === 0 && slip.closest > 0 && slip.run.flight.docked,
      `traffic: a ship ahead on the slip braking at 40 m/s² to 5 m/s is never touched (${slip.closest.toFixed(0)} m at the closest, ${slip.run.late.toFixed(1)} s lost)`,
    )
  }

  // --- Parallel merges ------------------------------------------------------
  {
    // A hauler on the slip, a convoy drawing level on the highway, and the ship
    // leaving its berth behind both: all three want the slow lane at once.
    let worst = Infinity
    let merges = 0
    let cleanRuns = 0
    for (const seed of [11, 12, 13, 14, 15, 16]) {
      const run = flyThrough(seed % 2 ? pilot : back, seed, { density: 'busy', blocks: ['convoy', 'blocked'], rampHauler: true }, FPS60)
      worst = Math.min(worst, run.mergeGap)
      merges += run.rampMerges
      if (clean(run) && run.lanes[0] === '3>2') cleanRuns++
    }
    check(
      cleanRuns === 6 && merges >= 6 && worst >= STANDSTILL_GAP,
      `traffic: six launches into a merging hauler and a passing convoy all join safely (${worst.toFixed(0)} m clear at worst)`,
    )
  }

  // --- Hidden tab -----------------------------------------------------------
  {
    let nearestAfter = Infinity
    let countAfter = 0
    let laneAfter = -1
    const run = flyThrough(pilot, 505, { density: 'busy', blocks: ['blocked', 'convoy'] }, FPS60, {
      // 20 s watched, 25 s hidden and flown by the bare autopilot, then watched again.
      hidden: [1200, 2700],
      resumed: (vehicles, readout) => {
        laneAfter = readout.lane
        for (const v of vehicles) {
          if (v.lane === null) continue
          countAfter++
          nearestAfter = Math.min(nearestAfter, Math.abs(v.distance - readout.distance))
        }
      },
    })
    check(
      countAfter > 0 && nearestAfter >= RESUME_CLEAR,
      `traffic: after a hidden tab the road is rebuilt with nothing within ${nearestAfter.toFixed(0)} m of the ship (${countAfter} ships put back)`,
    )
    check(
      laneAfter >= 0 && clean(run) && run.minGap >= STANDSTILL_GAP - 1,
      `traffic: a safe gap is kept after resuming (${run.minGap.toFixed(0)} m at the closest) and the flight docks`,
    )
    // Rebuilding does not replay the gap: a ten-minute absence is one call.
    const long = routeOf('nextera', 'telos')
    const director = new HighwayDirector(long, 9, { density: 'busy' })
    let flight = createFlight(long)
    director.follow(readFlight(long, flight))
    flight = advanceFlight(long, flight, 5 * 60 * 1000).state
    const started = performance.now()
    const vehicles = director.follow(readFlight(long, flight))
    const took = performance.now() - started
    check(
      took < 50 && vehicles.length > 0 && director.traffic!.elapsedMs === flight.elapsedMs,
      `traffic: five minutes away are caught up in one step (${took.toFixed(1)} ms), not replayed`,
    )
  }

  // --- Heavy traffic at low frame rates ------------------------------------
  {
    const options: TrafficOptions = { density: 'busy', blocks: ['convoy', 'blocked', 'single', 'courier'], rampHauler: true, queue: 3 }
    const random = seeded(77)
    const rates: [string, (i: number) => number][] = [
      ['30 fps', () => 1000 / 30],
      ['10 fps', () => 100],
      ['5 fps', () => 200],
      ['frames of 16 to 400 ms', () => 16 + random() * 384],
    ]
    for (const [name, frame] of rates) {
      const run = flyThrough(pilot, 606, options, frame)
      check(
        clean(run) && run.minGap >= STANDSTILL_GAP - 1 && run.late <= 4,
        `traffic: heavy traffic at ${name}: no contact, ${run.minGap.toFixed(0)} m at the closest, ${run.late.toFixed(2)} s late`,
      )
    }
  }

  // --- The same seed is the same road --------------------------------------
  {
    const picture = (): string => {
      const director = new HighwayDirector(pilot, 4242)
      let flight = createFlight(pilot)
      let vehicles = director.follow(readFlight(pilot, flight))
      for (let i = 0; i < 1800; i++) {
        const input = director.input()
        flight = advanceFlight(pilot, flight, 1000 / 60, input).state
        vehicles = director.follow(readFlight(pilot, flight, input))
      }
      return JSON.stringify(vehicles)
    }
    const first = picture()
    check(first === picture() && first.length > 2, 'traffic: the same journey seed gives the same traffic, vehicle for vehicle')
    const director = new HighwayDirector(pilot, 4242)
    const vehicles = director.follow(readFlight(pilot, createFlight(pilot)))
    const ids = new Set(vehicles.map((v) => v.id))
    check(
      ids.size === vehicles.length &&
        vehicles.every(
          (v) =>
            Number.isFinite(v.distance) && Number.isFinite(v.lateral) && Number.isFinite(v.speed) && v.length > 0 && (v.opposing ? v.speed < 0 : true),
        ),
      'traffic: every vehicle handed to a view has a unique id, a place, a speed and a length',
    )
    check(
      JSON.stringify(JSON.parse(JSON.stringify(createFlight(pilot)))) === JSON.stringify(createFlight(pilot)) &&
        !('traffic' in createFlight(pilot)),
      'traffic: the saved flight holds no traffic; the journey seed is all it needs',
    )
  }

  // --- The journey service lets the autopilot steer, legally ---------------
  {
    const booked = bookJourney(createNewGame(), 'ironreach', 1_000_000)
    let state = booked.state
    let now = 1_000_000
    let over = false
    let lane = -1
    for (let i = 0; i < 60 * 40 && state.journey; i++) {
      now += 1000 / 60
      const sync = syncJourney(state, now, { lane: 0, cruiseSpeed: 9999 })
      state = sync.state
      if (sync.readout && sync.readout.speed > sync.readout.speedLimit + 1e-6) over = true
      if (sync.readout) lane = sync.readout.lane
    }
    check(
      !booked.error && lane === 0 && !over && state.journey?.control === 'autopilot',
      'traffic: on autopilot the journey takes the lane it is given and never a speed above the limit',
    )
  }

  // --- Other hands on the ship: a lane to make room in, and a hull off the road
  {
    // The ship flies 40 s, then something else takes it: it drops to `speed` in
    // `lane` with slow-lane traffic coming up behind. `ask` is what traffic is told.
    const taken = (ask: { yieldLane?: number | null; hullClear?: boolean }, lane: number, speed: number) => {
      const director = new HighwayDirector(pilot, 808, { density: 'busy', blocks: ['convoy'] })
      let flight = createFlight(pilot)
      let readout = readFlight(pilot, flight)
      director.follow(readout)
      while (flight.elapsedMs < 40_000) {
        const input = director.input()
        flight = advanceFlight(pilot, flight, 1000 / 60, input).state
        readout = readFlight(pilot, flight, input)
        director.follow(readout)
      }
      const behind = new Set(director.traffic!.live.filter((v) => v.lane === 2 && v.distance < readout.distance).map((v) => v.id))
      let passed = 0
      let passedLate = 0
      let gap = Infinity
      const ship = { ...readout, speed, lane, lateral: (lane - 1) * 30 }
      for (let i = 0; i < 60 * 25; i++) {
        ship.elapsedMs += 1000 / 60
        ship.distance += speed / 60
        const before = new Map(director.traffic!.live.map((v) => [v.id, v.distance - (ship.distance - speed / 60)]))
        gap = Infinity
        for (const v of director.follow(ship, ask)) {
          if (!behind.has(v.id)) continue
          if ((before.get(v.id) ?? 1) < 0 && v.distance >= ship.distance) {
            passed++
            if (i > 600) passedLate++
          }
          if (v.distance < ship.distance) gap = Math.min(gap, ship.distance - SHIP_LENGTH / 2 - (v.distance + v.length / 2))
        }
      }
      return { waiting: behind.size, passed, passedLate, gap }
    }
    const inTheWay = taken({}, 2, 0)
    const offRoad = taken({ hullClear: true }, 2, 0)
    const wanted = taken({ yieldLane: 2 }, 1, 100)
    const unasked = taken({ yieldLane: null }, 1, 100)
    check(
      inTheWay.waiting >= 2 && inTheWay.passed === 0 && inTheWay.gap >= 5,
      `traffic: ships coming up behind a stopped hull stop short of it (${inTheWay.gap.toFixed(0)} m, none of ${inTheWay.waiting} through)`,
    )
    check(
      offRoad.passed === offRoad.waiting,
      `traffic: a hull reported off the road is ignored, and traffic flies on past (${offRoad.passed} of ${offRoad.waiting})`,
    )
    check(
      wanted.passedLate === 0 && wanted.passed < wanted.waiting && wanted.gap > STANDSTILL_GAP && unasked.passed > wanted.passed,
      `traffic: traffic behind in a lane the ship has asked for drops back and holds ${wanted.gap.toFixed(0)} m off (${wanted.waiting - wanted.passed} of ${wanted.waiting} held; unasked, ${unasked.passed} go by)`,
    )
  }

  // --- Time left when held up ------------------------------------------------
  {
    const cruising = advanceFlight(pilot, createFlight(pilot), 30_000).state
    const free = readFlight(pilot, cruising).remainingMs
    const held = readFlight(pilot, cruising, { speedCap: 120 }).remainingMs
    const stopped = readFlight(pilot, cruising, { speedCap: 0 }).remainingMs
    check(
      free === 60_000 && held === free + HOLD_UP_MS / 2 && stopped === free + HOLD_UP_MS,
      `traffic: time left grows when traffic holds the ship up (${free / 1000} s free, ${held / 1000} s behind a ship at half speed)`,
    )
  }
}
