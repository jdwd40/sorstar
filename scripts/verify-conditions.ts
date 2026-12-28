/**
 * Checks for traffic and road conditions on keep-left roads (#46): demand by
 * the hour, drivers who differ, lanes shut by roadworks, breakdowns, incidents
 * and closures, queues, and what all of it costs a journey.
 *
 * Every flight here is flown through the real flight model and traffic. The
 * numbers in the labels are measured, not asserted from the code.
 */
import { PLANETS } from '../src/data/gameData'
import {
  EVENT_WARNING,
  HULL_WIDTH,
  HighwayDirector,
  SHIP_LENGTH,
  advanceFlight,
  createFlight,
  departureHour,
  eventAhead,
  eventsNow,
  fastLane,
  laneOpen,
  liveEtaMs,
  localHour,
  openLanes,
  outerLane,
  planFlight,
  readFlight,
  routeConditions,
  sameLevel,
  sectionAt,
  shutLanes,
  standardMsAtDistance,
  withClosures,
  worldDemand,
  type ConditionOptions,
  type FlightRoute,
  type RoadEvent,
  type TrafficDensity,
  type TrafficVehicle,
} from '../src/flight'
import { canFlyManually, steerOn } from '../src/flight/manual'
import { flightHandling } from '../src/services/massService'
import { berthOf, leaveStation, requestStation, stationsOn } from '../src/services/stationService'
import { Highway } from './verify-manual'

type Check = (condition: boolean, label: string) => void

const road = (from: string, to: string, rules: 'keep-left' | 'v7' = 'keep-left'): FlightRoute => {
  const plan = planFlight(from, to, rules)
  if (!plan.ok) throw new Error(plan.reason)
  return plan.route
}

/** Slower than this on the open road and the ship is in a queue: the slowest hauler cruises at 205 m/s on a keep-left road. */
const QUEUE_SPEED = 190

interface Flown {
  docked: boolean
  /** Seconds behind the timetable at the dock. */
  late: number
  seconds: number
  hits: number
  nudges: number
  careless: number
  /** The longest the ship stood still on the open road, in seconds. */
  stood: number
  /** Seconds spent on the open road slower than any vehicle cruises: a queue. */
  queued: number
  /** The least road left before a shut lane when the ship left it, in metres. Infinity if it was never in one. */
  leftWith: number
  /** Whether the ship was ever in a shut lane inside the shut stretch. */
  inShut: boolean
  /** Vehicles seen leaving a lane that was shut ahead of them, between the first board and the closure. */
  merges: number
  /** Of those, the ones that had their indicator on before they moved. */
  signalled: number
  /** Vehicles parked at the head of a shut lane. */
  parked: Set<string>
  /** The longest stretch with nobody within 600 m ahead or behind on the ship's carriageway but the one hauler it is following, in metres. */
  quiet: number
  /** Everything seen on the ship's carriageway, by id. */
  seen: Set<number>
  tempers: Set<string>
  /** Every courier seen. */
  couriers: Set<number>
  /** The most couriers within 700 m of each other. */
  wave: number
  /** Freight seen inside a congestion event's stretch. */
  freight: Set<number>
  /** The worst the live estimate was out over the second half of the trip, against when the ship in fact docked, in seconds. */
  etaError: number
  /** Where a warning was first showing for each event, in metres before its start. */
  warned: number[]
}

/** Flies a road on the autopilot and watches what the traffic does. */
export function fly(
  route: FlightRoute,
  seed: number,
  options: { density?: TrafficDensity; conditions?: ConditionOptions } = {},
  frameMs = 100,
): Flown {
  const director = new HighwayDirector(route, seed, options)
  const events = director.conditions.events
  let flight = createFlight(route)
  let vehicles = director.follow(readFlight(route, flight))
  const open = route.profile[2]
  const out: Flown = {
    docked: false, late: 0, seconds: 0, hits: 0, nudges: 0, careless: 0, stood: 0, queued: 0, leftWith: Infinity,
    inShut: false, merges: 0, signalled: 0, parked: new Set(), quiet: 0, seen: new Set(), tempers: new Set(), couriers: new Set(), wave: 0,
    freight: new Set(), etaError: 0, warned: events.map(() => NaN),
  }
  const lanes = new Map<number, { lane: number; indicated: boolean }>()
  const estimates: [number, number][] = []
  let still = 0
  let quietFrom: number | null = null
  let wasLane = flight.lane
  while (!flight.docked && flight.elapsedMs < route.scheduledMs * 2 + 60_000) {
    const input = director.input()
    flight = advanceFlight(route, flight, frameMs, input).state
    const now = readFlight(route, flight, input)
    vehicles = director.follow(now)
    const effective = director.traffic!.road!
    const onOpen = now.distance > open.startDistance && now.distance < open.endDistance
    still = onOpen && now.speed < 0.5 ? still + frameMs : 0
    out.stood = Math.max(out.stood, still / 1000)
    if (onOpen && now.speed < QUEUE_SPEED) out.queued += frameMs / 1000
    if (Math.floor(flight.elapsedMs / 1000) !== Math.floor((flight.elapsedMs - frameMs) / 1000)) {
      estimates.push([flight.elapsedMs, liveEtaMs(now, director.conditions)])
    }
    // The ship and the shut lanes.
    const live = eventsNow(events, flight.elapsedMs)
    events.forEach((event, i) => {
      if (Number.isNaN(out.warned[i]) && eventAhead(events, now.distance, flight.elapsedMs) === event) out.warned[i] = event.start - now.distance
    })
    for (const event of live) {
      const shut = shutLanes(route.road, event)
      if (shut.includes(now.lane) && now.distance >= event.start && now.distance <= event.end) out.inShut = true
      if (shut.includes(wasLane) && !shut.includes(now.lane) && now.distance < event.start) {
        out.leftWith = Math.min(out.leftWith, event.start - now.distance)
      }
    }
    wasLane = now.lane
    // Everyone else.
    let near = 0
    const couriers: number[] = []
    for (const v of vehicles) {
      if (v.parked) {
        out.parked.add(`${v.event}:${v.lane}:${v.model}`)
      }
      if (v.lane === null || v.opposing || !sameLevel(v, now)) continue
      if (Math.abs(v.lateral - now.lateral) < HULL_WIDTH && Math.abs(v.distance - now.distance) < (v.length + SHIP_LENGTH) / 2) out.hits++
      if (v.parked) continue
      if (v.lane > effective.slip) continue
      if (Math.abs(v.distance - now.distance) < 600) near++
      out.seen.add(v.id)
      if (v.temper) out.tempers.add(v.temper)
      if (v.kind === 'courier') {
        couriers.push(v.distance)
        out.couriers.add(v.id)
      }
      const before = lanes.get(v.id)
      if (before && before.lane !== v.lane) {
        for (const event of live) {
          if (shutLanes(route.road, event).includes(before.lane) && v.distance >= event.warnAt - 600 && v.distance <= event.start) {
            out.merges++
            if (before.indicated) out.signalled++
          }
        }
      }
      lanes.set(v.id, { lane: v.lane, indicated: v.indicating != null })
      for (const event of events) {
        if (event.kind === 'congestion' && v.distance >= event.start && v.distance <= event.end && (v.kind === 'bulk' || v.kind === 'freighter')) {
          out.freight.add(v.id)
        }
      }
    }
    couriers.sort((a, b) => a - b)
    for (let i = 0; i < couriers.length; i++) {
      let n = 1
      while (i + n < couriers.length && couriers[i + n] - couriers[i] < 700) n++
      out.wave = Math.max(out.wave, n)
    }
    if (onOpen && near <= 1) {
      quietFrom ??= now.distance
      out.quiet = Math.max(out.quiet, now.distance - quietFrom)
    } else quietFrom = null
  }
  out.docked = flight.docked
  out.seconds = flight.elapsedMs / 1000
  out.late = (flight.elapsedMs - route.scheduledMs) / 1000
  out.nudges = director.traffic!.nudges
  out.careless = director.traffic!.careless ?? 0
  // The estimate cannot know at the berth who it will be following; by half way it has seen the road.
  for (const [at, eta] of estimates) if (at >= flight.elapsedMs / 2) out.etaError = Math.max(out.etaError, Math.abs(at + eta - flight.elapsedMs) / 1000)
  return out
}

/** What the traffic publishes, reduced to what a reload has to give back. */
const picture = (vehicles: readonly TrafficVehicle[]): string =>
  vehicles
    .filter((v) => v.parked)
    .map((v) => `${v.id}:${v.model}:${v.lane}:${Math.round(v.distance)}`)
    .sort()
    .join(' ')

export function verifyConditions(check: Check): void {
  const pairs: [string, string][] = []
  for (const from of PLANETS) for (const to of PLANETS) if (from !== to) pairs.push([from.id, to.id])

  // --- The hour, and what it does to demand ---------------------------------------
  {
    const r = road('nextera', 'korbant')
    const hours = [0, 3, 8, 12, 18, 22].map((h) => worldDemand('nextera', h, 3))
    const same = pairs.every(([from, to], i) => {
      const route = road(from, to)
      const a = routeConditions(route, i * 977 + 3)
      const b = routeConditions(route, i * 977 + 3)
      return JSON.stringify(a) === JSON.stringify(b) && a.departureHour === departureHour(i * 977 + 3)
    })
    const spread = new Set(Array.from({ length: 200 }, (_, i) => Math.floor(departureHour(i * 7919 + 1))))
    check(
      same && spread.size >= 20 && Math.abs(localHour(11, 120_000) - ((departureHour(11) + 1) % 24)) < 1e-9,
      `conditions: the hour comes from the journey's seed and its own clock, nothing else: the same on every reading, ${spread.size} of 24 hours met over 200 journeys, an hour on for every two minutes flown`,
    )
    check(
      hours[2] > 1.3 && hours[4] > 1.3 && hours[1] < 0.62 && hours[3] > hours[1] && hours[3] < hours[2],
      `conditions: Nextera is busiest at the morning and evening peaks and quietest at night (${hours.map((h) => h.toFixed(2)).join(' / ')} at 0, 3, 8, 12, 18 and 22 h)`,
    )
    const farm = [3, 8, 12].map((h) => worldDemand('eden', h, 2))
    const yard = [3, 8, 12].map((h) => worldDemand('ironreach', h, 2))
    check(
      farm.join() !== yard.join() && worldDemand('nextera', 8, 5) !== worldDemand('nextera', 8, 2),
      `conditions: worlds keep different hours by what they do and how big they are, and a wide trunk road draws more than a back road (Eden ${farm.map((h) => h.toFixed(2)).join('/')}, Ironreach ${yard.map((h) => h.toFixed(2)).join('/')} at 3, 8 and 12 h)`,
    )
    // The same seed at night and at the peak: only the hour differs.
    const night = fly(r, 4242, { conditions: { hour: 3, events: [] } })
    const peak = fly(r, 4242, { conditions: { hour: 8, events: [] } })
    check(
      peak.seen.size > night.seen.size * 1.25 && night.docked && peak.docked,
      `conditions: one journey flown at 3 h and at 8 h meets ${night.seen.size} and ${peak.seen.size} vehicles`,
    )
    check(
      peak.wave >= 3 && peak.couriers.size >= night.couriers.size * 1.5,
      `conditions: at the peak the couriers come in waves (${peak.couriers.size} go by, ${peak.wave} of them together; ${night.couriers.size} at night)`,
    )
  }

  // --- Sparse and peak on the same road -----------------------------------------
  const r = road('nextera', 'korbant')
  const works = 28_000
  const sparse = fly(r, 9001, { density: 'sparse', conditions: { hour: 3, events: [] } })
  const peakEvents: ConditionOptions = {
    hour: 8,
    events: [{ kind: 'roadworks', at: works }],
  }
  const jamEvents: ConditionOptions = { hour: 8, events: [{ kind: 'congestion', at: 14_000 }] }
  const jam = fly(r, 9001, { density: 'busy', conditions: jamEvents })
  const jamConditions = routeConditions(r, 9001, jamEvents)
  const peak = fly(r, 9001, { density: 'busy', conditions: peakEvents })
  const peakConditions = routeConditions(r, 9001, peakEvents)
  const sparseConditions = routeConditions(r, 9001, { hour: 3, events: [] })
  {
    const roadworks = peakConditions.events.find((event) => event.kind === 'roadworks')
    const left = roadworks ? shutLanes(r.road, roadworks) : []
    check(
      !!roadworks && left.length === 1 && left[0] === r.road.slow && [...peak.parked].some((p) => p.includes('maintenance-rig')),
      `conditions: the peak fixture has roadworks in the left lane from ${Math.round((roadworks?.start ?? 0) / 100) / 10} to ${Math.round((roadworks?.end ?? 0) / 100) / 10} km, with a maintenance rig standing at the head of it`,
    )
    check(
      peak.merges >= 3 && peak.signalled === peak.merges && !peak.inShut && peak.leftWith > 200 && peak.leftWith < Infinity,
      `conditions: ${peak.merges} vehicles merge out of the shut lane, every one indicating first, and the autopilot is out of it with ${Math.round(peak.leftWith)} m to spare`,
    )
    check(
      peak.queued > 5 && peak.queued < 60 && peak.stood < 15 && sparse.queued === 0,
      `conditions: the peak has a brief queue (${peak.queued.toFixed(0)} s slower than any hauler cruises, ${peak.stood.toFixed(0)} s at a stand), the sparse road none`,
    )
    check(
      sparse.quiet > 3_000 && sparse.seen.size < peak.seen.size / 2,
      `conditions: the sparse road is genuinely quiet: ${(sparse.quiet / 1000).toFixed(1)} km with nobody within 600 m, ${sparse.seen.size} vehicles all trip against ${peak.seen.size}`,
    )
    check(
      jam.freight.size >= 4 && jam.docked && jam.hits + jam.nudges === 0 && jam.late <= jamConditions.delayS[1] && jam.late >= jamConditions.delayS[0],
      `conditions: congestion is a queue of heavy freight (${jam.freight.size} haulers in its ${((jamConditions.events[0].end - jamConditions.events[0].start) / 1000).toFixed(1)} km, announced ${Math.round(jam.warned[0])} m ahead, ${jam.late.toFixed(1)} s late against ${jamConditions.delayS.join(' to ')} s told)`,
    )
    check(
      sparse.docked && peak.docked && peak.seconds > sparse.seconds && peak.late <= peakConditions.delayS[1] && peak.late >= peakConditions.delayS[0] && sparse.late <= sparseConditions.delayS[1] &&
        sparse.hits + peak.hits + sparse.nudges + peak.nudges === 0,
      `conditions: journey times on the ${r.scheduledMs / 1000} s timetable: sparse ${sparse.seconds.toFixed(1)} s, peak ${peak.seconds.toFixed(1)} s; told beforehand ${sparseConditions.delayS.join(' to ')} s and ${peakConditions.delayS.join(' to ')} s late ("${peakConditions.headline}")`,
    )
    check(
      peak.warned.every((w) => w >= EVENT_WARNING - 60 && w <= EVENT_WARNING) && peak.etaError < 30 && sparse.etaError < 8,
      `conditions: the roadworks are announced ${peak.warned.map((w) => Math.round(w)).join(' and ')} m ahead, and the live estimate is from half way never more than ${peak.etaError.toFixed(0)} s out at the peak, ${sparse.etaError.toFixed(0)} s on the quiet road`,
    )
  }

  // --- Every road, as the seed gives it -------------------------------------------
  {
    let flown = 0
    let docked = 0
    let withEvents = 0
    let hits = 0
    let nudges = 0
    let careless = 0
    let worst = 0
    let worstOver = -Infinity
    let under = Infinity
    let stood = 0
    let inShut = 0
    let valid = 0
    let events = 0
    let clearOfExits = 0
    let clears = 0
    const kinds = new Map<string, number>()
    const tempers = new Set<string>()
    for (let round = 0; round < 2; round++) {
      pairs.forEach(([from, to], i) => {
        const route = road(from, to)
        const seed = (i + 1) * 40503 + 7 + round * 7919
        const conditions = routeConditions(route, seed)
        const f = fly(route, seed)
        flown++
        if (f.docked) docked++
        if (conditions.events.length) withEvents++
        hits += f.hits
        nudges += f.nudges
        careless += f.careless
        worst = Math.max(worst, f.late / (route.scheduledMs / 1000))
        under = Math.min(under, f.late - conditions.delayS[0])
        worstOver = Math.max(worstOver, f.late - conditions.delayS[1])
        stood = Math.max(stood, f.stood)
        if (f.inShut) inShut++
        for (const t of f.tempers) tempers.add(t)
        const cut = withClosures(route.road, conditions.events.filter((e) => e.shut[0] + e.shut[1] > 0))
        for (const event of conditions.events) {
          events++
          kinds.set(event.kind, (kinds.get(event.kind) ?? 0) + 1)
          let ok = event.warnAt === event.start - EVENT_WARNING
          for (let d = event.start; d <= event.end; d += 50) {
            if (openLanes(cut, d) < 1 || !laneOpen(cut, fastLane(cut, d), d) || outerLane(cut, d) < fastLane(cut, d)) ok = false
            if (sectionAt(route.road, d).slip !== 'none') ok = false
          }
          if (ok) valid++
          // No exit is shut, nor the line-up for one: an event ends 4 km short of any exit.
          if (route.exits.every((exit) => event.end <= exit.distance - 4000 || event.start - EVENT_WARNING >= exit.distance + 2400)) clearOfExits++
          if (event.kind === 'congestion') clears++
          else if (
            event.clearsAtMs !== null &&
            event.clearsAtMs >= standardMsAtDistance(route, event.end) + 44_999 &&
            event.clearsAtMs <= standardMsAtDistance(route, event.end) + 90_001 &&
            eventsNow([event], event.clearsAtMs).length === 0
          ) {
            clears++
          }
        }
      })
    }
    check(
      docked === flown && hits === 0 && nudges === 0 && careless === 0 && inShut === 0,
      `conditions: ${flown} journeys on the autopilot, ${withEvents} with something in the way: all dock, ${hits} contacts, ${nudges} vehicles shoved aside, ${careless} careless moves near it, never in a shut lane`,
    )
    check(
      worst < 0.9 && worstOver <= 0 && under >= -3 && stood < 15,
      `conditions: delays are bounded: ${(worst * 100).toFixed(0)}% over the timetable at worst, always inside what the board said beforehand (${(-worstOver).toFixed(0)} s to spare at the least), ${stood.toFixed(0)} s the longest stand`,
    )
    check(
      events > 20 && valid === events && clearOfExits === events && clears === events,
      `conditions: ${events} events (${[...kinds].map(([k, n]) => `${n} ${k}`).join(', ')}): each is signed ${EVENT_WARNING} m ahead, leaves a lane open all the way, keeps clear of every slip and exit, and whatever shuts a lane is cleared away 45 to 90 s after a ship on the timetable has passed`,
    )
    check(tempers.size === 3, `conditions: drivers differ: ${[...tempers].sort().join(', ')}, each with their own following distance, pull-away and indicator`)

    // The first roads have none of it.
    const old = road('eden', 'ironreach', 'v7')
    const director = new HighwayDirector(old, 77, { conditions: { events: [{ kind: 'closure', at: 6000 }] } })
    const seen = director.follow(readFlight(old, createFlight(old)))
    check(
      routeConditions(old, 77).events.length === 0 && director.conditions.events.length === 0 && director.traffic!.conditions === undefined &&
        seen.every((v) => v.temper === undefined && !v.parked),
      'conditions: a journey on the first roads has no events, no tempers and no hour: it is flown as it was booked',
    )
  }

  // --- A reload gives the same road back ------------------------------------------
  {
    const seed = [...Array(400).keys()].map((i) => i * 31 + 5).find((s) => routeConditions(r, s).events.some((e) => e.shut[0] + e.shut[1] > 0))!
    const whole = new HighwayDirector(r, seed)
    let flight = createFlight(r)
    let vehicles = whole.follow(readFlight(r, flight))
    const event = whole.conditions.events.find((e) => e.shut[0] + e.shut[1] > 0)!
    while (flight.distance < event.warnAt) {
      const input = whole.input()
      flight = advanceFlight(r, flight, 100, input).state
      vehicles = whole.follow(readFlight(r, flight, input))
    }
    // A new director, as after closing the tab and coming back: same seed, same flight.
    const again = new HighwayDirector(r, seed)
    const resumed = again.follow(readFlight(r, flight))
    const sameRoad = JSON.stringify(again.conditions) === JSON.stringify(whole.conditions) && picture(resumed) === picture(vehicles)
    let tooNear = 0
    for (const v of resumed) {
      if (v.lane === null || v.opposing || v.parked) continue
      if (Math.abs(v.distance - flight.distance) < (v.length + SHIP_LENGTH) / 2 + 30 && Math.abs(v.lateral - flight.lateral) < HULL_WIDTH) tooNear++
    }
    let hits = 0
    while (!flight.docked && flight.elapsedMs < r.scheduledMs * 2 + 60_000) {
      const input = again.input()
      flight = advanceFlight(r, flight, 100, input).state
      const now = readFlight(r, flight, input)
      for (const v of again.follow(now)) {
        if (v.lane === null || v.opposing || !sameLevel(v, now)) continue
        if (Math.abs(v.lateral - now.lateral) < HULL_WIDTH && Math.abs(v.distance - now.distance) < (v.length + SHIP_LENGTH) / 2) hits++
      }
    }
    check(
      sameRoad && picture(vehicles).length > 0 && tooNear === 0 && hits === 0 && again.traffic!.nudges === 0 && flight.docked,
      `conditions: reloading at the first board of a ${event.kind} gives the same ${event.kind}, the same vehicles standing at it and nobody put down within 30 m of the ship; it docks ${((flight.elapsedMs - r.scheduledMs) / 1000).toFixed(1)} s late`,
    )
  }

  // --- A loaded ship, heavy traffic, and an exit just beyond a closure ----------------
  {
    const results: string[] = []
    const days = new Set<number>()
    let clean = 0
    const runs = [
      { away: false, hand: false },
      { away: true, hand: false },
      { away: false, hand: true },
    ]
    for (const run of runs) {
      const probe = road('nextera', 'korbant')
      const [station] = stationsOn(probe)
      // As near the exit as an event may be: it ends where a ship starts lining up for the stop.
      const before: ConditionOptions = { hour: 8, events: [{ kind: 'closure', at: station.exit.distance - 5_300 }] }
      const h = new Highway('nextera', 'korbant', 3, 2, 5, { density: 'busy', conditions: before }, 'chill')
      h.state = { ...h.state, cargo: { ...h.state.cargo, metals: 12 } }
      const braking = flightHandling(h.state).braking
      const closure = h.director.conditions.events[0]
      const day = h.state.day
      h.state = requestStation(h.state, station.exitId).state
      const asked = h.state.journey?.roadside.request === station.exitId
      let berthed = false
      let resumedNear = Infinity
      let stood = 0
      let still = 0
      for (let n = 0; n < 12_000 && h.state.journey; n++) {
        const at = h.flight.distance
        if (run.hand && !h.helm && !h.state.journey.roadside.manoeuvre && at > closure.warnAt - 2500 && at < closure.end && canFlyManually(h.road, at)) {
          // A pilot who takes the controls and then does nothing at all.
          h.control('manual')
        }
        if (run.away && n === Math.round(closure.warnAt / 24)) {
          // The tab is left for twenty seconds in the middle of it.
          h.step(20_000, true)
          for (const v of h.vehicles) {
            if (v.lane === null || v.opposing || Math.abs(v.lateral - h.flight.lateral) >= HULL_WIDTH) continue
            resumedNear = Math.min(resumedNear, Math.abs(v.distance - h.flight.distance) - (v.length + SHIP_LENGTH) / 2)
          }
        }
        h.step(50)
        const journey = h.state.journey
        if (!journey) break
        still = journey.flight.speed < 0.5 && !journey.roadside.manoeuvre ? still + 50 : 0
        stood = Math.max(stood, still / 1000)
        if (berthOf(journey)) {
          berthed = true
          h.state = leaveStation(h.state).state
        }
      }
      const ok =
        closure?.kind === 'closure' &&
        closure.end <= station.exit.distance - 4000 &&
        closure.end > station.exit.distance - 4600 &&
        braking <= 0.8 &&
        asked &&
        berthed &&
        !h.state.journey &&
        h.state.planetId === 'korbant' &&
        h.state.day > day &&
        h.overlaps === 0 &&
        h.director.traffic!.nudges === 0 &&
        h.fined === 0 &&
        // A pilot who takes the controls behind a closure and does nothing waits for it to be cleared: 90 s at most.
        stood < (run.hand ? 120 : 30) &&
        (!run.away || resumedNear > 0)
      if (ok) clean++
      days.add(h.state.day)
      results.push(
        `${run.hand ? 'hands off the controls' : run.away ? 'tab left for 20 s' : 'autopilot'}: ${berthed ? 'berthed' : 'missed the stop'}, ${h.state.journey ? 'never docked' : 'docked'}, nearest ${Math.round(h.closest)} m, ${stood.toFixed(0)} s at a stand${run.away ? `, ${Math.round(resumedNear)} m clear on coming back` : ''}`,
      )
    }
    check(
      clean === runs.length && days.size === 1,
      `conditions: 12 Metals aboard, a busy peak, a closure ending 4 km before the booked stop: no deadlock, no contact, no fine, the same day of arrival each time (${results.join('; ')})`,
    )
  }

  // --- Passive traffic costs nothing ------------------------------------------------
  {
    let clean = 0
    let total = 0
    let withEvents = 0
    const trips: [string, string][] = [['eden', 'nextera'], ['nextera', 'korbant'], ['aurelia', 'straton'], ['vorgon', 'eden'], ['korbant', 'ironreach'], ['eden', 'ironreach']]
    trips.forEach(([from, to], i) => {
      for (const kind of ['roadworks', 'breakdown', 'incident', 'closure'] as const) {
        const probe = road(from, to)
        const open = probe.profile[2]
        const options = { density: 'busy' as const, conditions: { events: [{ kind, at: (open.startDistance + open.endDistance) / 2 }] } }
        const h = new Highway(from, to, 2 + i, i, 5, options, 'chill')
        // The same booking on an empty, open road: what the trip costs with nothing in the way.
        const plain = new Highway(from, to, 2 + i, i, 5, { density: 'sparse', conditions: { events: [] } }, 'chill')
        const before = h.state
        if (h.director.conditions.events.length) withEvents++
        for (let n = 0; n < 12_000 && h.state.journey; n++) h.step(100)
        for (let n = 0; n < 12_000 && plain.state.journey; n++) plain.step(100)
        total++
        if (
          !h.state.journey &&
          h.state.planetId === to &&
          h.state.day === plain.state.day &&
          h.state.day > before.day &&
          h.fined === 0 &&
          h.overlaps === 0 &&
          h.director.traffic!.nudges === 0 &&
          h.state.credits === plain.state.credits &&
          h.state.stats.tripsMade === plain.state.stats.tripsMade
        ) {
          clean++
        }
      }
    })
    check(
      clean === total && withEvents >= total - 4,
      `conditions: ${total} booked trips through roadworks, a breakdown, an incident and a closure in busy traffic (${withEvents} roads could take the event): each arrives where it was going on the same day and with the same credits as on an empty road, with no fine and no contact (${clean}/${total})`,
    )
  }

  // --- A blockage clears by itself, and careless drivers keep to pilots ---------------------
  {
    const request: ConditionOptions = { hour: 12, events: [{ kind: 'breakdown', at: 14_000 }] }
    const event: RoadEvent = routeConditions(r, 31, request).events[0]
    const h = new Highway('nextera', 'korbant', 3, 2, 5, { density: 'normal', conditions: request }, 'chill')
    // A pilot who takes the controls in the lane that is blocked, and then touches nothing.
    let took = false
    let waited = 0
    let waitedAt = 0
    for (let n = 0; n < 14_000 && h.state.journey; n++) {
      const at = h.flight.distance
      if (!took && at > event.warnAt - 3000 && canFlyManually(h.road, at)) {
        h.control('manual')
        if (h.flight.lane !== shutLanes(r.road, event)[0]) h.helm = steerOn(h.helm!, 'left', h.road, at)
        took = true
      }
      h.step(50)
      if (h.state.journey && h.state.journey.flight.speed < 0.5 && h.helm) {
        waited += 0.05
        waitedAt = h.state.journey.flight.distance
      }
    }
    check(
      took && !h.state.journey && h.overlaps === 0 && h.fined === 0 && event.clearsAtMs !== null && waited > 5 && waited < 90 && waitedAt <= event.start,
      `conditions: a pilot who stops behind a breakdown and does nothing is not stranded: it is cleared ${Math.round((event.clearsAtMs ?? 0) / 1000)} s into the flight, the lane opens and the ship goes on to dock (${waited.toFixed(0)} s waiting, nearest ${Math.round(h.closest)} m)`,
    )

    let careless = 0
    let auto = 0
    let overlaps = 0
    let nudged = 0
    let closest = Infinity
    for (let i = 0; i < 10; i++) {
      for (const hand of [true, false]) {
        const g = new Highway(i % 2 ? 'aurelia' : 'eden', i % 2 ? 'straton' : 'aurelia', 1 + i, i, 5, { density: 'busy', conditions: { hour: 8, events: [] } }, 'chill')
        for (let n = 0; n < 8_000 && g.state.journey; n++) {
          if (hand && !g.helm && !g.state.journey.roadside.manoeuvre && canFlyManually(g.road, g.flight.distance)) {
            g.control('manual')
            // Half of them move out a lane, past the haulers; the rest stay where the autopilot had them.
            if (i >= 5) g.helm = steerOn(g.helm!, 'right', g.road, g.flight.distance)
          }
          g.step(50)
        }
        if (hand) {
          careless += g.director.traffic!.careless ?? 0
          overlaps += g.overlaps
          nudged += g.director.traffic!.nudges
          closest = Math.min(closest, g.closest)
        } else auto += g.director.traffic!.careless ?? 0
      }
    }
    check(
      careless > 0 && careless <= 20 && auto === 0 && overlaps === 0 && nudged === 0,
      `conditions: with a pilot at the controls a driver now and then drifts into the lane ahead without indicating (${careless} times over 10 flights, nearest ${Math.round(closest)} m, no contact); around the autopilot, never (${auto})`,
    )
  }
}
