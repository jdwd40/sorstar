/**
 * Checks for the whole highway network: every one of the 72 directed journeys
 * between the nine worlds, built from the per-world data in
 * src/flight/network.ts. Run as part of `npm run verify`. The hands-free flight
 * of all 72 through traffic is in verify-traffic.ts; this file checks the roads
 * themselves, their stages and stops, and that each world's traffic is its own.
 */
import { PLANETS } from '../src/data/gameData'
import { createNewGame } from '../src/services/gameService'
import { bookJourney, journeyRoute, syncJourney } from '../src/services/journeyService'
import { stationsOn } from '../src/services/stationService'
import {
  HIGHWAYS,
  HighwayDirector,
  highwayFor,
  PORTS,
  STATION_PLANS,
  createFlight,
  placePatrols,
  planFlight,
  portProfile,
  readFlight,
  stageAt,
  standardMsAtDistance,
  standardSpeedAtMs,
  type FlightRoute,
  type RoadKind,
  type StageKind,
} from '../src/flight'
import type { GameState } from '../src/types/game'

type Check = (condition: boolean, label: string) => void

const routeOf = (from: string, to: string): FlightRoute => {
  const plan = planFlight(from, to)
  if (!plan.ok) throw new Error(plan.reason)
  return plan.route
}

/** How far along the open cruise a place is, from 0 to 1. */
const along = (route: FlightRoute, distance: number): number =>
  (distance - route.profile[2].startDistance) / (route.profile[2].endDistance - route.profile[2].startDistance)

const seconds = (route: FlightRoute, from: number, to: number): number =>
  (standardMsAtDistance(route, to) - standardMsAtDistance(route, from)) / 1000

/** The plan for the road between two worlds, whichever way round it is keyed. */
const planFor = (a: string, b: string) => STATION_PLANS[`${a}|${b}`] ?? STATION_PLANS[`${b}|${a}`] ?? []

/** The exit a road's stop is at, flying this way, as the game itself finds it. */
const stationExit = (route: FlightRoute) => stationsOn(route)[0]?.exit

type Counts = Record<RoadKind, number> & { meetings: number; km: number }
const noCounts = (): Counts => ({ bulk: 0, freighter: 0, liner: 0, courier: 0, meetings: 0, km: 0 })
const KINDS: RoadKind[] = ['bulk', 'freighter', 'liner', 'courier']

/**
 * What a journey's seed puts on the road near each end: ships by kind, and how
 * many separate meetings they make. Ships met within 1,500 m of each other, a
 * convoy or a pair, are one meeting.
 */
function tally(route: FlightRoute, seed: number, into: Map<string, Counts>): void {
  const director = new HighwayDirector(route, seed)
  director.follow(readFlight(route, createFlight(route)))
  const met = new Map<string, number[]>()
  // Each world's half of the open road, so that long roads and short ones compare.
  const half = (route.profile[2].endDistance - route.profile[2].startDistance) / 2000
  for (const home of [route.fromId, route.toId]) {
    const counts = into.get(home) ?? noCounts()
    counts.km += half
    into.set(home, counts)
  }
  for (const rail of director.traffic!.rails) {
    if (rail.bound !== 'through' || rail.home === null || rail.kind === 'tug') continue
    const counts = into.get(rail.home) ?? noCounts()
    counts[rail.kind]++
    into.set(rail.home, counts)
    const at = metAt(route, rail.p0, rail.v)
    if (at !== undefined) met.set(rail.home, [...(met.get(rail.home) ?? []), at])
  }
  for (const [home, places] of met) {
    places.sort((a, b) => a - b)
    into.get(home)!.meetings += places.filter((place, i) => i === 0 || place - places[i - 1] > 1500).length
  }
}

export function verifyNetwork(check: Check): void {
  const pairs: [string, string][] = []
  for (const from of PLANETS) for (const to of PLANETS) if (from !== to) pairs.push([from.id, to.id])
  const routes = pairs.map(([from, to]) => routeOf(from, to))

  // --- Every pair has a road, and the table knows every world --------------
  check(
    pairs.length === 72 && PLANETS.every((planet) => PORTS[planet.id] !== undefined) && Object.keys(PORTS).length === PLANETS.length,
    `network: all ${pairs.length} directed journeys plan a road, from ${Object.keys(PORTS).length} world entries`,
  )

  // --- Names --------------------------------------------------------------
  {
    const keys = new Set(routes.map((route) => [route.fromId, route.toId].sort().join('|')))
    const listed = Object.keys(HIGHWAYS)
    const all = Object.values(HIGHWAYS)
    const codes = new Set(all.map((highway) => highway.code))
    const names = new Set(all.map((highway) => highway.name))
    check(
      keys.size === 36 && listed.length === 36 && listed.every((key) => keys.has(key)) && codes.size === 36 && names.size === 36,
      `network: all ${keys.size} roads have an entry, with ${codes.size} different route numbers and ${names.size} different names`,
    )
    const both = routes.filter((route) => {
      const there = highwayFor(route.fromId, route.toId)
      return there === highwayFor(route.toId, route.fromId) && there === HIGHWAYS[[route.fromId, route.toId].sort().join('|')]
    }).length
    check(both === 72, `network: each road has one number and name in both directions (${both}/72)`)
    const pilot = highwayFor('ironreach', 'eden')
    check(
      pilot.code === 'H-07' && pilot.name === 'Amber Run' && highwayFor('eden', 'nowhere').name === 'Uncharted Road',
      `network: Eden Prime to Ironreach is ${pilot.code} ${pilot.name}, and an unlisted road still reads`,
    )
  }

  // --- Connected lanes ----------------------------------------------------
  {
    let whole = 0
    let joined = 0
    for (const route of routes) {
      const s = route.segments
      const covers = s[0].start === 0 && s[s.length - 1].end === route.length && s.every((seg, i) => i === 0 || seg.start === s[i - 1].end)
      if (covers) whole++
      // A lane number is one place across the road wherever it exists, and the
      // ship's lane on each stretch is still there on the next.
      let ok = true
      for (let i = 1; i < s.length; i++) {
        const before = s[i - 1]
        const after = s[i]
        const shared = Math.min(before.laneCentres.length, after.laneCentres.length)
        for (let lane = 0; lane < shared; lane++) if (before.laneCentres[lane] !== after.laneCentres[lane]) ok = false
        if (before.defaultLane >= after.laneCentres.length) ok = false
      }
      if (ok) joined++
    }
    check(
      whole === 72 && joined === 72,
      `network: lanes connect from berth to berth on every road (${whole}/72 unbroken, ${joined}/72 with every lane carried across each join)`,
    )
  }

  // --- Correct destination, possible docking --------------------------------
  {
    let arrived = 0
    let named = 0
    for (const route of routes) {
      const fresh = createNewGame()
      const start: GameState = {
        ...fresh,
        planetId: route.fromId,
        credits: 50_000,
      }
      const booked = bookJourney(start, route.toId, 1000)
      if (booked.error || !booked.state.journey) continue
      const same = journeyRoute(booked.state.journey)
      const port = same.signs.find((sign) => sign.kind === 'port')
      const last = same.segments[same.segments.length - 1]
      if (port?.planetId === route.toId && last.phase === 'docking' && last.end === same.length) named++
      const done = syncJourney(booked.state, 1000 + same.scheduledMs + 60_000)
      if (done.arrival && done.state.planetId === route.toId && done.state.journey === null) arrived++
    }
    check(
      arrived === 72 && named === 72,
      `network: every journey ends docked at the world it was booked to (${arrived}/72), and the road names that world on approach (${named}/72)`,
    )
  }

  // --- Visible speed changes and timing -----------------------------------
  {
    let signed = 0
    let changes = 0
    let onTime = 0
    for (const route of routes) {
      const s = route.segments
      let ok = true
      let seen = 0
      for (let i = 1; i < s.length; i++) {
        if (s[i].speedLimit === s[i - 1].speedLimit) continue
        seen++
        const sign = route.signs.find((x) => x.kind === 'limit' && x.appliesAt === s[i].start)
        if (!sign || sign.kind !== 'limit' || sign.speedLimit !== s[i].speedLimit || sign.distance >= s[i].start) ok = false
      }
      // The ship itself is seen to speed up and slow down: its speed on the
      // timetable differs by at least 50 m/s between neighbouring stretches.
      const mid = (i: number) => standardSpeedAtMs(route, standardMsAtDistance(route, (s[i].start + s[i].end) / 2))
      const cruise = s.findIndex((seg) => seg.phase === 'cruise')
      const approach = s.findIndex((seg) => seg.phase === 'approach')
      if (mid(cruise) - mid(0) < 50 || mid(cruise) - mid(approach) < 50) ok = false
      if (ok && seen >= 3) signed++
      changes = Math.max(changes, seen)
      const last = route.profile[route.profile.length - 1]
      if (last.endMs === route.scheduledMs && Math.abs(last.endDistance - route.length) < 0.001) onTime++
    }
    check(
      signed === 72 && onTime === 72,
      `network: every road signs each change of speed limit before it and the ship's speed shows it (${signed}/72, up to ${changes} changes), and each timetable ends at the berth (${onTime}/72)`,
    )
  }

  // --- Stages -------------------------------------------------------------
  {
    let whole = 0
    let framed = 0
    let mirrored = 0
    let longest = 0
    for (const route of routes) {
      const stages = route.stages
      const open = route.profile[2]
      const covers =
        stages.length >= 3 &&
        Math.abs(stages[0].start - open.startDistance) < 0.001 &&
        Math.abs(stages[stages.length - 1].end - open.endDistance) < 0.001 &&
        stages.every((stage, i) => stage.end > stage.start && (i === 0 || Math.abs(stage.start - stages[i - 1].end) < 0.001))
      if (covers) whole++
      if (stages[0].kind === 'departure' && stages[stages.length - 1].kind === 'reveal') framed++
      for (const stage of stages) longest = Math.max(longest, seconds(route, stage.start, stage.end))
      // The trip back crosses the same middle stretches in reverse, each as long as before.
      const back = routeOf(route.toId, route.fromId).stages
      const middle = stages.slice(1, -1)
      const returned = back.slice(1, -1).reverse()
      const same =
        middle.length === returned.length &&
        middle.every(
          (stage, i) =>
            stage.kind === returned[i].kind && Math.abs(stage.end - stage.start - (returned[i].end - returned[i].start)) < 0.001,
        )
      if (same) mirrored++
    }
    check(
      whole === 72 && framed === 72 && longest <= 120,
      `network: every open cruise is a run of stages with no gap, from leaving port to the destination coming into view (${whole}/72, ${framed}/72), none longer than ${longest.toFixed(0)} s`,
    )
    check(mirrored === 72, `network: a return trip passes the same stretches in reverse (${mirrored}/72)`)

    for (const [from, to] of [
      ['nextera', 'telos'],
      ['telos', 'nextera'],
    ]) {
      const route = routeOf(from, to)
      const kinds = route.stages.map((stage) => stage.kind)
      const lengths = route.stages.map((stage) => seconds(route, stage.start, stage.end))
      const need: StageKind[] = ['quiet', 'interchange', 'service', 'reveal']
      const changes = kinds.every((kind, i) => i === 0 || kind !== kinds[i - 1])
      check(
        route.scheduledMs === 600_000 &&
          need.every((kind) => kinds.includes(kind)) &&
          changes &&
          Math.min(...lengths) >= 60 &&
          Math.max(...lengths) <= 120 &&
          new Set(kinds).size >= 6,
        `network: ${from} to ${to} is ten minutes in ${kinds.length} different stages of ${Math.min(...lengths).toFixed(0)} to ${Math.max(...lengths).toFixed(0)} s (${kinds.join(', ')})`,
      )
    }
  }

  // --- Service stops ------------------------------------------------------
  {
    let planned = 0
    let none = 0
    let placed = 0
    let staged = 0
    let shared = 0
    let shortest = Infinity
    let longest = 0
    let apart = 0
    let unserved = 0
    const names = new Set<string>()
    for (const route of routes) {
      const plan = planFor(route.fromId, route.toId)
      const exit = stationExit(route)
      if (route.distanceLy < 3) {
        if (plan.length === 0) none++
        unserved = Math.max(unserved, route.scheduledMs / 1000)
        continue
      }
      if (plan.length === 1 && plan[0].services.includes('fuel') && plan[0].services.includes('garage') && exit) planned++
      if (!exit) continue
      names.add(plan[0].name)
      const before = seconds(route, 0, exit.distance)
      const after = seconds(route, exit.distance, route.length)
      shortest = Math.min(shortest, before, after)
      longest = Math.max(longest, before, after)
      if (exit.signDistance < exit.distance && exit.signDistance > 0) placed++
      if (stageAt(route, exit.distance)?.kind === 'service') staged++
      // The same stop from the other end: as far along the open road from there as it is short of the end from here.
      const back = routeOf(route.toId, route.fromId)
      const other = stationExit(back)
      if (other) {
        const gap = Math.abs(along(back, other.distance) - (1 - along(route, exit.distance)))
        apart = Math.max(apart, gap)
        if (gap <= 0.001) shared++
      }
    }
    const withStop = routes.filter((route) => route.distanceLy >= 3).length
    check(
      planned === withStop && none === 72 - withStop,
      `network: every road of 3 ly or more has one stop with fuel and a garage (${planned}/${withStop}); the ${none} two-light-year hops, ${unserved.toFixed(0)} s long, have none`,
    )
    check(
      placed === withStop && shortest >= 30 && longest <= 360,
      `network: stops are sensibly spaced: never less than ${shortest.toFixed(0)} s or more than ${longest.toFixed(0)} s from a port, each signed ahead (${placed}/${withStop})`,
    )
    check(
      staged === withStop && shared === withStop,
      `network: a stop sits in its road's service stage (${staged}/${withStop}) and is the same place from either end (${shared}/${withStop})`,
    )
    check(
      names.size === withStop / 2,
      `network: every stop has a name of its own (${names.size} names for ${withStop / 2} roads)`,
    )
  }

  // --- Each world's traffic is its own ------------------------------------
  {
    // Forty journeys to and from each world, over every other world in turn.
    const seen = new Map<string, Counts>()
    for (const planet of PLANETS) {
      const others = PLANETS.filter((other) => other !== planet)
      for (let n = 0; n < 40; n++) {
        const other = others[n % others.length]
        const route = n % 2 ? routeOf(planet.id, other.id) : routeOf(other.id, planet.id)
        const near = new Map<string, Counts>()
        tally(route, 7919 * (n + 1) + planet.id.length * 104_729, near)
        const counts = near.get(planet.id)
        if (!counts) continue
        const sum = seen.get(planet.id) ?? noCounts()
        for (const kind of KINDS) sum[kind] += counts[kind]
        sum.meetings += counts.meetings
        sum.km += counts.km
        seen.set(planet.id, sum)
      }
    }
    const top = (id: string): RoadKind => {
      const counts = seen.get(id)!
      return KINDS.reduce((a, b) => (counts[b] > counts[a] ? b : a))
    }
    const total = (id: string): number => KINDS.reduce((sum, kind) => sum + seen.get(id)![kind], 0)
    /** Per 100 km of that world's half of its roads. */
    const meetings = (id: string): number => (seen.get(id)!.meetings / seen.get(id)!.km) * 100
    const ships = (id: string): number => (total(id) / seen.get(id)!.km) * 100
    const share = (id: string, kind: RoadKind): number => seen.get(id)![kind] / total(id)
    const signature: [string, RoadKind][] = [
      ['eden', 'freighter'],
      ['ironreach', 'bulk'],
      ['nextera', 'courier'],
      ['aurelia', 'liner'],
      ['korbant', 'bulk'],
      ['vorgon', 'freighter'],
      ['telos', 'freighter'],
    ]
    const right = signature.filter(([id, kind]) => top(id) === kind)
    check(
      right.length === signature.length,
      `network: the commonest ship near a world is the one it is known for (${signature
        .map(([id, kind]) => `${id} ${top(id)} ${(share(id, kind) * 100).toFixed(0)}%`)
        .join(', ')})`,
    )
    const busiest = PLANETS.reduce((a, b) => (meetings(b.id) > meetings(a.id) ? b : a)).id
    const quietest = PLANETS.reduce((a, b) => (ships(b.id) < ships(a.id) ? b : a)).id
    const least = Math.min(...PLANETS.filter((planet) => planet.id !== 'drax').map((planet) => ships(planet.id)))
    const next = Math.max(...PLANETS.filter((planet) => planet.id !== 'straton').map((planet) => meetings(planet.id)))
    check(
      busiest === 'straton' && quietest === 'drax' && share('straton', 'liner') + share('straton', 'courier') > 0.5,
      `network: Straton's road is the busiest (${meetings('straton').toFixed(1)} meetings per 100 km against ${next.toFixed(1)} for the next busiest, ${((share('straton', 'liner') + share('straton', 'courier')) * 100).toFixed(0)}% of its ships liners and couriers) and Drax's the emptiest (${ships('drax').toFixed(1)} ships per 100 km against ${least.toFixed(1)} for the next emptiest)`,
    )
    check(
      seen.get('vorgon')!.liner === 0 && seen.get('drax')!.liner === 0,
      'network: no liners call at the Foundry or at Drax',
    )

    // Tugs, queues and what leaves the slip, read from a flight's own traffic.
    const beside = (route: FlightRoute, seed: number, atEnd: boolean) => {
      const director = new HighwayDirector(route, seed, { density: 'normal' })
      const flight = createFlight(route)
      const at = atEnd ? route.length - 600 : 0
      director.follow(readFlight(route, { ...flight, distance: at, standardMs: standardMsAtDistance(route, at) }))
      return director.traffic!
    }
    const tugs = (id: string): number => {
      const route = routeOf(id, id === 'eden' ? 'telos' : 'eden')
      return beside(route, 11, false).vehicles.filter((v) => v.kind === 'tug' && v.home === id).length
    }
    const tugSpeed = (id: string): number => {
      const route = routeOf(id, id === 'eden' ? 'telos' : 'eden')
      const all = beside(route, 11, false).vehicles.filter((v) => v.kind === 'tug')
      return all.reduce((sum, v) => sum + Math.abs(v.speed), 0) / Math.max(1, all.length)
    }
    check(
      tugs('drax') === 0 && tugs('ironreach') > tugs('eden') && tugSpeed('ironreach') < tugSpeed('eden') * 0.7,
      `network: Ironreach is thick with slow tugs (${tugs('ironreach')} at ${tugSpeed('ironreach').toFixed(0)} m/s against Eden's ${tugs('eden')} at ${tugSpeed('eden').toFixed(0)} m/s) and Drax has none`,
    )
    const queue = (id: string): number =>
      beside(routeOf(id === 'eden' ? 'telos' : 'eden', id), 11, true).rails.filter((rail) => rail.bound === 'port').length
    const ramp = (id: string): number => {
      let count = 0
      for (let seed = 1; seed <= 40; seed++) {
        count += beside(routeOf(id, id === 'eden' ? 'telos' : 'eden'), seed, false).rails.filter((rail) => rail.bound === 'ramp').length
      }
      return count
    }
    check(
      queue('drax') === 0 && queue('straton') > queue('eden') && ramp('drax') === 0 && ramp('eden') > 0,
      `network: Drax's berth is a lonely one: no queue (Straton ${queue('straton')}, Eden ${queue('eden')}) and nothing leaving ahead of you in 40 departures (Eden ${ramp('eden')})`,
    )

    // The same journey always meets the same traffic; another journey on the same road does not.
    const signatureOf = (route: FlightRoute, seed: number): string => {
      const director = new HighwayDirector(route, seed)
      director.follow(readFlight(route, createFlight(route)))
      return director.traffic!.rails.map((rail) => `${rail.kind}${rail.lane}@${Math.round(rail.p0)}`).join(' ')
    }
    const long = routeOf('nextera', 'telos')
    let different = 0
    for (let seed = 1; seed <= 20; seed++) if (signatureOf(long, seed) !== signatureOf(long, seed + 1)) different++
    check(
      signatureOf(long, 5) === signatureOf(long, 5) && different === 20,
      `network: one journey always meets the same traffic, and the next journey on the same road meets different traffic (${different}/20 differ)`,
    )

    // A stage decides what its stretch holds.
    let quietShips = 0
    let patrolCouriers = 0
    let waveShips = 0
    let waveLength = 0
    let quietLength = 0
    for (let seed = 1; seed <= 40; seed++) {
      for (const route of [long, routeOf('telos', 'nextera')]) {
        const director = new HighwayDirector(route, seed)
        director.follow(readFlight(route, createFlight(route)))
        for (const stage of route.stages) {
          if (seed === 1) {
            if (stage.kind === 'wave') waveLength += stage.end - stage.start
            if (stage.kind === 'quiet') quietLength += stage.end - stage.start
          }
        }
        for (const rail of director.traffic!.rails) {
          if (rail.bound !== 'through') continue
          const at = metAt(route, rail.p0, rail.v)
          const stage = at === undefined ? undefined : stageAt(route, at)?.kind
          if (stage === 'quiet') quietShips++
          if (stage === 'patrol' && rail.kind === 'courier') patrolCouriers++
          if (stage === 'wave') waveShips++
        }
      }
    }
    check(
      quietShips === 0 && patrolCouriers === 0 && waveShips > 100 && waveLength === quietLength,
      `network: on the long road a quiet stage is empty (${quietShips} ships in 80 journeys), a wave is not (${waveShips}), and no courier races through a patrol stretch (${patrolCouriers})`,
    )

    let beats = 0
    let watched = 0
    for (const route of routes) {
      for (const stage of route.stages.filter((s) => s.kind === 'patrol')) {
        beats++
        const always = Array.from({ length: 40 }, (_, seed) => placePatrols(route, seed * 7919)).every(
          (patrols) =>
            patrols.some((p) => p.distance >= stage.start && p.distance <= stage.end) &&
            // Never two watching one piece of road.
            patrols.every((p, i) => i === 0 || p.from >= patrols[i - 1].to - 1),
        )
        if (always) watched++
      }
    }
    check(beats > 0 && watched === beats, `network: every patrol stretch has a patrol in it on every journey (${watched}/${beats})`)
    check(portProfile('nowhere').mix.bulk > 0, 'network: a world the table does not know still gets ordinary traffic')
  }
}

/**
 * Where on the open cruise a ship on the timetable draws level with a vehicle
 * on the rail `p0 + v * t`. The ships laid behind the head of a convoy are met
 * sooner than it is, so each is counted where it is met.
 */
function metAt(route: FlightRoute, p0: number, v: number): number | undefined {
  const open = route.profile[2]
  let lo = open.startDistance
  let hi = open.endDistance
  const ahead = (distance: number): number => p0 + (v * standardMsAtDistance(route, distance)) / 1000 - distance
  if (ahead(lo) < 0 || ahead(hi) > 0) return undefined
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2
    if (ahead(mid) > 0) lo = mid
    else hi = mid
  }
  return lo
}
