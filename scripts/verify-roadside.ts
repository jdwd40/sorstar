/**
 * Checks for the edition of the road that #158 begins (`WORKS_EDITION`): the marker that keeps a
 * journey on the road it set out on, lanes-shut events on about half of trips,
 * and the scenes beside the road that shut nothing and cost nothing.
 *
 * Run as part of `npm run verify`, or alone: `npx tsx scripts/verify-roadside.ts`.
 * The numbers in the labels are measured.
 */
import { pathToFileURL } from 'node:url'
import { PLANETS } from '../src/data/gameData'
import { besideRoad, eventProps, sceneProps } from '../src/components/flight/highway/roadsideScenes'
import {
  EVENT_WARNING,
  HighwayDirector,
  MERGE_LENGTH,
  MOST_SCENES,
  MOST_SHUT_EVENTS,
  ROAD_EDITION,
  SHORT_EDITION,
  SLIP_LENGTH,
  WORKS_EDITION,
  advanceFlight,
  advanceRoadside,
  askOfTraffic,
  closuresNow,
  createFlight,
  createRoadside,
  crossingAt,
  editionOf,
  eventsNow,
  laneCentre,
  laneNeighbours,
  offRoad,
  placeCameras,
  placePatrols,
  planFlight,
  readFlight,
  readRoadside,
  routeConditions,
  sceneSpans,
  scenesStanding,
  sectionAt,
  shutLanes,
  type FlightReadout,
  type FlightRoute,
  type RoadEvent,
  type RoadsideScene,
  type SceneKind,
} from '../src/flight'
import { createNewGame } from '../src/services/gameService'
import { bookJourney, cleanJourney, cleanVoyage, journeyRoute } from '../src/services/journeyService'
import { hashString } from '../src/utils/hash'

type Check = (cond: boolean, label: string) => void

const road = (from: string, to: string, edition = ROAD_EDITION): FlightRoute => {
  const plan = planFlight(from, to, 'keep-left')
  if (!plan.ok) throw new Error(plan.reason)
  return edition > 1 ? { ...plan.route, edition } : plan.route
}

const pairs: [string, string][] = PLANETS.flatMap((a) => PLANETS.filter((b) => b.id !== a.id).map((b): [string, string] => [a.id, b.id]))

/** What every journey of the first edition met before there was a second: all 72 roads, 25 seeds each. */
const FIRST_EDITION = 1445502025

function firstEditionDigest(): number {
  let text = ''
  for (const [from, to] of pairs) {
    const route = road(from, to, 1)
    for (let seed = 1; seed <= 25; seed++) {
      const c = routeConditions(route, seed * 7919)
      text += JSON.stringify([c.events, c.delayS, c.usualDelayS, c.headline])
    }
  }
  return hashString(text)
}

interface Flown {
  docked: boolean
  ms: number
  hits: number
  nudges: number
  /** The least clear air between the ship's side and anything standing beside the road, in metres. */
  nearest: number
  parked: number
}

/** Flies a journey on the autopilot. `scenes: false` takes the scenes away and leaves everything else. */
function fly(route: FlightRoute, seed: number, scenes = true): Flown {
  const director = new HighwayDirector(route, seed, scenes ? {} : { conditions: { scenes: [] } })
  let flight = createFlight(route)
  let vehicles = director.follow(readFlight(route, flight))
  const out: Flown = { docked: false, ms: 0, hits: 0, nudges: 0, nearest: Infinity, parked: 0 }
  const seen = new Set<number>()
  while (!flight.docked && flight.elapsedMs < route.scheduledMs * 2 + 400_000) {
    const input = director.input()
    flight = advanceFlight(route, flight, 100, input).state
    const now = readFlight(route, flight, input)
    vehicles = director.follow(now)
    for (const v of vehicles) {
      if (v.opposing) continue
      const along = Math.abs(v.distance - now.distance) < (v.length + 60) / 2
      const side = Math.abs(v.lateral - now.lateral) - ((v.width ?? 20) + 26) / 2
      if (v.lane === null && v.parked && v.event && along) {
        out.nearest = Math.min(out.nearest, side)
        seen.add(v.id)
      }
      if (v.lane !== null && along && side < -6) out.hits++
    }
  }
  out.docked = flight.docked
  out.ms = flight.elapsedMs
  out.nudges = director.traffic!.nudges
  out.parked = seen.size
  return out
}

export function verifyRoadside(check: Check): void {
  // --- The marker ---------------------------------------------------------------
  {
    const game = createNewGame()
    const chill = bookJourney({ ...game, credits: 1e9 }, 'ironreach', 0, 'chill').state
    const classic = bookJourney({ ...game, credits: 1e9 }, 'ironreach', 0, 'classic').state
    const route = journeyRoute(chill.journey!)
    check(
      chill.journey?.edition === ROAD_EDITION && editionOf(route) === ROAD_EDITION && WORKS_EDITION <= ROAD_EDITION && classic.journey?.edition === undefined && editionOf(journeyRoute(classic.journey!)) === 1,
      `roadside: a journey booked today is marked with edition ${ROAD_EDITION} of the road and flies it; one on the first roads has no mark and stays on the first`,
    )
    const old = { ...chill.journey!, edition: undefined }
    const first = journeyRoute(old)
    check(
      first.id === route.id && first.length === route.length && first.scheduledMs === route.scheduledMs && first.exits.length === route.exits.length && editionOf(first) === 1,
      'roadside: the road is the same road in either edition: its id, length, timetable and exits',
    )
    // Through a save and back: the mark is kept, a save without one stays on the first, and nonsense is no mark.
    const reload = (edition: unknown) => {
      const saved = JSON.parse(JSON.stringify({ ...chill, voyage: { ...chill.voyage, edition } })) as typeof chill
      return cleanJourney(saved.journey, saved)
    }
    // An older build puts the journey back together without the mark; the voyage beside it still has it.
    const stripped = JSON.parse(JSON.stringify({ ...chill, journey: { ...chill.journey, edition: undefined } })) as typeof chill
    const throughOld = cleanJourney(stripped.journey, stripped)
    const kept = reload(ROAD_EDITION)
    const unmarked = reload(undefined)
    const odd = [reload('2'), reload(1.5), reload(-3), reload(null)]
    const later = reload(ROAD_EDITION + 5)
    check(
      kept?.edition === ROAD_EDITION && throughOld?.edition === ROAD_EDITION && chill.voyage?.edition === ROAD_EDITION && unmarked !== null && unmarked.edition === undefined && odd.every((j) => j !== null && j.edition === undefined) && later?.edition === ROAD_EDITION + 5 && cleanVoyage({ ...chill.voyage, edition: ROAD_EDITION + 5 }, chill.voyage!.tripId)?.edition === ROAD_EDITION + 5 && editionOf(journeyRoute(later!)) === ROAD_EDITION,
      'roadside: after a reload a journey keeps its mark, also when an older build has had the save and dropped it from the journey; a save from before the update has none and stays on the first edition, and so does one with nonsense for a mark; a mark from a later build is kept in the save and only the road drawn is lowered',
    )
    const before = routeConditions(journeyRoute(unmarked!), unmarked!.seed)
    const after = routeConditions(journeyRoute(kept!), kept!.seed)
    check(
      before.scenes.length === 0 && JSON.stringify(before.events) === JSON.stringify(routeConditions(road('eden', 'ironreach', 1), unmarked!.seed).events) && after.scenes.length >= 0,
      'roadside: a journey saved before the update meets exactly what it set out to meet, and nothing beside the road',
    )
    // Nothing is cleared away beside a ship that is running late: an event of the works edition stays
    // until the ship is well past it, and one of an older journey still goes by the clock alone.
    {
      const shutting = (edition: number) => {
        for (let seed = 1; seed < 400; seed++) {
          const events = routeConditions(road('telos', 'straton', edition), seed).events
          const event = events.find((e) => e.clearsAtMs !== null)
          if (event) return { events, event }
        }
        throw new Error('no event found')
      }
      const [now, old] = [shutting(WORKS_EDITION), shutting(1)]
      const late = now.event.clearsAtMs! + 1
      const stays = (at: number) => eventsNow(now.events, late, at).includes(now.event)
      check(
        stays(now.event.start - 500) && stays(now.event.end + 1000) && !stays(now.event.end + 1300) && !eventsNow(now.events, late).includes(now.event) && !eventsNow(now.events, late + 30_000, now.event.start - 500).includes(now.event) &&
          eventsNow(now.events, late - 2, now.event.end + 5000).includes(now.event) && !eventsNow(old.events, old.event.clearsAtMs! + 1, old.event.start).includes(old.event),
        'roadside: an event past its time stays in place for up to 30 s more, until the ship is 1,200 m beyond it, so nothing is taken off the road beside a late ship, and a pilot stopped behind it still sees it cleared; on an older journey it clears by the clock alone',
      )
    }
    // Short roads get their share from their own edition (#166), and nothing else moves.
    {
      const shutOn = (from: string, to: string, edition: number) => {
        const route = road(from, to, edition)
        const events: RoadEvent[] = []
        let trips = 0
        for (let seed = 1; seed <= 200; seed++) {
          const found = routeConditions(route, seed * 7919 + 13).events.filter((e) => e.shut[0] + e.shut[1] > 0)
          if (found.length > 0) trips++
          events.push(...found)
        }
        return { route, events, trips }
      }
      const first = shutOn('eden', 'ironreach', SHORT_EDITION)
      const open = first.route.profile[2]
      const safe = first.events.every((e) => {
        const clearOfExits = first.route.exits.every((exit) => e.end <= exit.distance - 4000 || e.warnAt >= exit.distance + 2400)
        let plain = true
        for (let d = e.warnAt; d <= e.end + 1500; d += 50) {
          const at = sectionAt(first.route.road, d)
          if (at.slip !== 'none' || at.tunnel || !at.shoulder || at.feature === 'narrowing' || at.lanes < sectionAt(first.route.road, e.start).lanes) plain = false
        }
        return clearOfExits && plain && e.warnAt === e.start - 1500 && e.warnAt >= open.startDistance + 300 && e.end <= open.endDistance - 3200 && e.end - e.start >= 200 && e.shut[0] + e.shut[1] < sectionAt(first.route.road, e.start).lanes
      })
      const before = shutOn('eden', 'ironreach', SHORT_EDITION - 1)
      const long = [3, 11, 42, 77].every(
        (seed) => JSON.stringify(routeConditions(road('telos', 'straton', SHORT_EDITION - 1), seed).events) === JSON.stringify(routeConditions(road('telos', 'straton', SHORT_EDITION), seed).events),
      )
      check(
        before.trips === 0 && first.trips >= 50 && first.trips <= 80 && safe && long,
        `roadside: Eden Prime to Ironreach Colony meets a lane shut on ${first.trips} of 200 trips (it was ${before.trips}), each with its full 1,500 m of warning, clear of the exit, the tunnel and the ports and leaving a lane open; a long road's events are what they were`,
      )
      let least = Infinity
      let none = ''
      for (const [from, to] of pairs) {
        const route = road(from, to, SHORT_EDITION)
        let scenes = 0
        for (let seed = 1; seed <= 100; seed++) scenes += routeConditions(route, seed * 7919 + 13).scenes.length
        if (scenes / 100 < least) {
          least = scenes / 100
          none = `${from} to ${to}`
        }
      }
      check(least >= 0.6, `roadside: every road has scenes beside it on a normal trip: the fewest is ${least.toFixed(1)} a trip, on ${none}`)
    }
    // A journey booked between two updates is on an edition of its own, and keeps the works of the one before.
    const between = [3, 11, 42, 77].every((seed) => {
      const [was, mid] = [routeConditions(road('telos', 'straton', 1), seed), routeConditions(road('telos', 'straton', WORKS_EDITION - 1), seed)]
      return JSON.stringify(was.events) === JSON.stringify(mid.events) && mid.scenes.length === 0 && routeConditions(road('telos', 'straton', WORKS_EDITION), seed).scenes.length > 0
    })
    check(between, `roadside: a journey booked on edition ${WORKS_EDITION - 1} meets the events of the first and nothing beside the road; one on edition ${WORKS_EDITION} has its scenes`)
    const digest = firstEditionDigest()
    check(digest === FIRST_EDITION, `roadside: on the first edition every road has the events, the delays and the headline it had before the update (72 roads, 25 seeds: ${digest})`)
  }

  // --- How often ------------------------------------------------------------------
  const all: { route: FlightRoute; seed: number; events: RoadEvent[]; scenes: RoadsideScene[] }[] = []
  for (const [from, to] of pairs) {
    const route = road(from, to)
    for (let n = 1; n <= 60; n++) {
      const seed = n * 7919 + hashString(`${from}>${to}`) % 1000
      const c = routeConditions(route, seed)
      all.push({ route, seed, events: c.events, scenes: c.scenes })
    }
  }
  {
    const shut = (events: RoadEvent[]) => events.filter((e) => e.shut[0] + e.shut[1] > 0).length
    const withOne = all.filter((t) => shut(t.events) > 0).length / all.length
    const most = Math.max(...all.map((t) => shut(t.events)))
    const old = pairs.flatMap(([from, to]) => {
      const route = road(from, to, 1)
      return Array.from({ length: 60 }, (_, n) => shut(routeConditions(route, (n + 1) * 7919 + hashString(`${from}>${to}`) % 1000).events))
    })
    const before = old.filter((n) => n > 0).length / old.length
    check(
      withOne >= 0.42 && withOne <= 0.58 && most <= MOST_SHUT_EVENTS && before < 0.3,
      `roadside: ${Math.round(withOne * 100)}% of journeys meet a lane shut (it was ${Math.round(before * 100)}%), and none meets more than ${most}`,
    )
    const long = all.filter((t) => t.route.profile[2].endDistance - t.route.profile[2].startDistance >= 15_000)
    const mean = (list: typeof all) => list.reduce((sum, t) => sum + t.scenes.length, 0) / list.length
    const none = long.filter((t) => t.scenes.length === 0).length / long.length
    const kinds = new Set(all.flatMap((t) => t.scenes.map((s) => s.kind)))
    check(
      mean(all) >= 3 && mean(long) >= 4 && none < 0.03 && kinds.size === 4 && Math.max(...all.map((t) => t.scenes.length)) <= MOST_SCENES,
      `roadside: a journey passes ${mean(all).toFixed(1)} scenes beside the road, ${mean(long).toFixed(1)} where there is 15 km of open road or more (${(none * 100).toFixed(1)}% of those pass none), of all four kinds, never more than ${MOST_SCENES}`,
    )
  }

  // --- Where ------------------------------------------------------------------------
  {
    const bad: string[] = []
    let scenes = 0
    let events = 0
    for (const { route, seed, events: evs, scenes: scs } of all) {
      const open = route.profile[2]
      const plain = (d: number): boolean => {
        const s = sectionAt(route.road, d)
        return s.slip === 'none' && !s.tunnel && s.shoulder && s.height[0] === s.height[1]
      }
      const patrols = placePatrols(route, seed)
      const cameras = placeCameras(route, seed)
      for (const s of scs) {
        scenes++
        const why: string[] = []
        if (s.start < open.startDistance || s.end > open.endDistance) why.push('port')
        for (let d = s.start; d <= s.end; d += 20) {
          if (!plain(d)) why.push('not plain road')
          if (crossingAt(route.road, d)) why.push('crossing')
        }
        // On a short road works across the median need only be past the station and its berth (#166).
        const across = s.side === 'far' && open.endDistance - open.startDistance < 20_000
        if (route.exits.some((e) => s.end > e.distance - 2500 && s.start < e.distance + (across ? 1000 : 2300))) why.push('exit')
        if (evs.some((e) => s.end > e.warnAt && s.start < e.end + 300)) why.push('event')
        if (!across && patrols.some((p) => Math.abs(p.distance - (s.start + s.end) / 2) < 500)) why.push('patrol')
        if (!across && cameras.some((c) => c.distance > s.start - 200 && c.distance < s.end + 200)) why.push('camera')
        if (scs.some((o) => o !== s && o.end > s.start - 1000 && o.start < s.end + 1000)) why.push('another scene')
        if (why.length) bad.push(`${route.id} ${seed} ${s.id}: ${[...new Set(why)].join(', ')}`)
      }
      for (const e of evs) {
        if (e.shut[0] + e.shut[1] === 0) continue
        events++
        const why: string[] = []
        if (e.warnAt !== e.start - EVENT_WARNING || e.warnAt < open.startDistance) why.push('warning')
        for (let d = e.warnAt; d <= e.end; d += 50) if (!plain(d)) why.push('not plain road')
        if (route.exits.some((x) => e.end > x.distance - 4000 && e.warnAt < x.distance + 2400)) why.push('exit')
        if (sectionAt(route.road, e.start).lanes - e.shut[0] - e.shut[1] < 1) why.push('nothing open')
        if (evs.some((o) => o !== e && o.end + 2000 > e.warnAt && o.warnAt < e.end + 2000)) why.push('another event')
        if (e.clearsAtMs === null) why.push('never clears')
        if (why.length) bad.push(`${route.id} ${seed} ${e.id}: ${[...new Set(why)].join(', ')}`)
      }
    }
    check(
      scenes > 10_000 && events > 2_000 && bad.length === 0,
      `roadside: ${scenes} scenes and ${events} lanes-shut events over ${all.length} journeys all stand on plain open road with a shoulder, clear of every exit and station, tunnel, port, crossing, patrol and camera and of each other; every event has its first board ${EVENT_WARNING} m before it, leaves a lane open and clears${bad.length ? `. ${bad.length} do not: ${bad.slice(0, 5).join('; ')}` : ''}`,
    )
  }

  // --- What stands there ----------------------------------------------------------
  {
    const route = road('telos', 'straton')
    const kinds: SceneKind[] = ['stranded', 'recovery', 'crew', 'far-works']
    const { scenes } = routeConditions(route, 7, { scenes: kinds.map((kind, i) => ({ kind, at: route.length * [0.2, 0.28, 0.36, 0.65][i] })) })
    const asked = { conditions: { scenes: kinds.map((kind, i) => ({ kind, at: route.length * [0.2, 0.28, 0.36, 0.65][i] })) } }
    const edge = laneCentre(route.road, route.road.slow) + (route.road.laneWidth / 2) * route.road.outward
    const bad: string[] = []
    let vehicles = 0
    let props = 0
    for (const scene of scenes) {
      const at = scene.start - 200
      const now = { ...readFlight(route, createFlight(route)), distance: at, lateral: laneCentre(route.road, route.road.slow), lane: route.road.slow, speed: 240, elapsedMs: 60_000 }
      const cast = new HighwayDirector(route, 7, asked).follow(now as FlightReadout).filter((v) => v.event === scene.id)
      vehicles += cast.length
      if (cast.length === 0) bad.push(`${scene.id}: nobody there`)
      for (const v of cast) {
        const far = scene.side === 'far'
        // Clear air between its side and the edge of the slow lane, on its own side of the road.
        const own = far ? besideRoad(route.road, v.distance, 0, true) : edge
        const clear = Math.abs(v.lateral - own) - (v.width ?? 0) / 2
        if (!v.parked || v.lane !== null || v.speed !== 0) bad.push(`${scene.id} ${v.model}: not parked off the lanes`)
        if (clear < 4.9 || (v.lateral - own) * (far ? -1 : 1) * route.road.outward < 0) bad.push(`${scene.id} ${v.model}: ${clear.toFixed(1)} m from the lane`)
        if (v.opposing !== far) bad.push(`${scene.id} ${v.model}: on the wrong carriageway`)
        if (v.distance - v.length / 2 < scene.start || v.distance + v.length / 2 > scene.end) bad.push(`${scene.id} ${v.model}: outside its scene`)
      }
      for (const prop of sceneProps(scene, 7)) {
        props++
        if (prop.out < 2 || prop.distance < scene.start || prop.distance > scene.end) bad.push(`${scene.id} ${prop.kind}: out ${prop.out}`)
      }
    }
    check(
      scenes.length === 4 && vehicles >= 6 && props > 60 && bad.length === 0,
      `roadside: each kind of scene has its vehicles parked off the lanes (${vehicles} over the four kinds, at least 5 m clear of the slow lane's edge, the far works across the median) and ${props} cones, lamps, people and tools, none nearer the lane than 2 m${bad.length ? `. ${bad.slice(0, 5).join('; ')}` : ''}`,
    )
    // The dressing of an event stays inside the lanes it shuts.
    const out: string[] = []
    let dressed = 0
    for (const kind of ['roadworks', 'breakdown', 'incident', 'closure'] as const) {
      const [event] = routeConditions(route, 7, { events: [{ kind, at: route.length * 0.4 }] }).events
      const centres = shutLanes(route.road, event).map((lane) => laneCentre(route.road, lane))
      for (const prop of eventProps(route, event, 7)) {
        dressed++
        const inside = centres.some((c) => Math.abs(prop.lateral - c) <= route.road.laneWidth / 2 - 4)
        if (!inside || prop.distance < event.start || prop.distance > event.end) out.push(`${kind} ${prop.kind}`)
      }
    }
    check(dressed >= 30 && out.length === 0, `roadside: the lamps, crews and tools at roadworks, a breakdown, an incident and a closure (${dressed}) all stand inside the lanes that are shut, at least 4 m from an open one${out.length ? `: ${out.join(', ')}` : ''}`)
  }

  // --- The shoulder is the player's first -----------------------------------------
  {
    const route = road('telos', 'straton')
    const { scenes, events } = routeConditions(route, 1)
    const near = scenes.find((s) => s.side === 'near')!
    const far = scenes.find((s) => s.side === 'far') ?? routeConditions(route, 2).scenes.find((s) => s.side === 'far')!
    const list = [near, far]
    const gone = new Set<string>()
    const passing = scenesStanding(list, events, { distance: near.start - 500, offRoad: false }, gone)
    const pulled = scenesStanding(list, events, { distance: near.start - 500, offRoad: true }, gone)
    const after = scenesStanding(list, events, { distance: near.end + 3000, offRoad: false }, gone)
    const crash = scenesStanding(list, [{ ...events[0], attended: true, warnAt: near.start - 100, start: near.start, end: near.end } as RoadEvent], { distance: 0, offRoad: false }, new Set())
    const slow = laneCentre(route.road, route.road.slow)
    check(
      passing.length === 2 && pulled.length === 1 && pulled[0] === far && after.length === 1 && crash.length === 1 && crash[0] === far &&
        !offRoad(route.road, { distance: near.start, lateral: slow }) && offRoad(route.road, { distance: near.start, lateral: slow + 10 * route.road.outward }) && !offRoad(route.road, { distance: near.start, lateral: slow - 36 * route.road.outward }),
      'roadside: a scene on the hard shoulder is taken away the moment the ship leaves its lanes for the shoulder within 2.6 km short of it, or a collision shuts the road there, and stays away; works across the median stay',
    )
    // A patrol never pulls a ship over across a scene: called just before one, it follows until the shoulder is clear.
    const bad: string[] = []
    let stops = 0
    for (const scene of scenes.filter((s) => s.side === 'near').slice(0, 4)) {
      for (const before of [3000, 2200, 1400, 600, 100]) {
        const rested = pulledOver(route, 1, scene.start - before)
        if (rested === null) continue
        stops++
        // From where it leaves its lane to where it is back in one.
        const [from, to] = [rested - SLIP_LENGTH, rested + MERGE_LENGTH]
        const across = scenes.find((s) => s.side === 'near' && s.end > from && s.start < to)
        if (across) bad.push(`called ${before} m before ${scene.id}: rested at ${Math.round(rested)}, across ${across.id}`)
      }
    }
    check(stops >= 12 && bad.length === 0, `roadside: called by a patrol from 3 km to 100 m short of a scene, ${stops} ships pull over, rest and rejoin without once crossing a scene${bad.length ? `. ${bad.join('; ')}` : ''}`)
  }

  // --- Costs nothing -----------------------------------------------------------------
  {
    const bad: string[] = []
    let flights = 0
    let passed = 0
    let nearest = Infinity
    for (const [from, to, seed] of [['telos', 'straton', 4], ['eden', 'ironreach', 11], ['nextera', 'telos', 3], ['aurelia', 'korbant', 9], ['drax', 'eden', 6], ['vorgon', 'korbant', 2]] as const) {
      const route = road(from, to)
      const withScenes = fly(route, seed)
      const without = fly(route, seed, false)
      flights++
      passed += withScenes.parked
      nearest = Math.min(nearest, withScenes.nearest)
      if (!withScenes.docked || withScenes.ms !== without.ms || withScenes.hits || withScenes.nudges) bad.push(`${from}>${to} ${seed}: ${JSON.stringify(withScenes)} against ${without.ms}`)
    }
    check(
      flights === 6 && passed >= 12 && nearest >= 7 && bad.length === 0,
      `roadside: ${flights} journeys on the autopilot dock at the very same moment with their scenes as without them, having passed ${passed} vehicles standing beside the road, none nearer the widest hull there is than ${nearest.toFixed(1)} m${bad.length ? `. ${bad.join('; ')}` : ''}`,
    )
  }
}

/** Flies on the autopilot, is called by a patrol at `callAt`, and says where it came to rest; null if it never did. */
function pulledOver(route: FlightRoute, seed: number, callAt: number): number | null {
  const director = new HighwayDirector(route, seed)
  const { events, scenes } = director.conditions
  const closures = closuresNow(events, 0)
  const keepClear = sceneSpans(scenes)
  let flight = createFlight(route)
  let side = createRoadside()
  const read = (): FlightReadout => ({ ...readFlight(route, flight), roadside: readRoadside(route, [], flight, side, closures) })
  let vehicles = director.follow(read())
  let called = false
  let rested: number | null = null
  while (!flight.docked && flight.elapsedMs < route.scheduledMs * 2 + 400_000) {
    if (!called && flight.distance >= callAt) {
      called = true
      side = { ...side, patrol: { ...side.patrol, offence: { id: 'scene#1', patrolId: 'scene', distance: flight.distance, speed: 330, speedLimit: 300 } } }
    }
    const step = advanceRoadside(route, [], flight, side, 50, {
      control: 'autopilot',
      autopilot: director.input(),
      neighbours: laneNeighbours(vehicles, route.road),
      closures,
      keepClear,
      wallet: { credits: 10_000, fuelReserve: 0 },
    })
    flight = step.flight
    side = step.roadside
    const now = read()
    vehicles = director.follow(now, askOfTraffic(now))
    if (side.manoeuvre?.stage === 'holding' && rested === null) rested = flight.distance
    if (rested !== null && flight.distance > rested + MERGE_LENGTH + 500) break
  }
  return rested
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  let failed = 0
  verifyRoadside((cond, label) => {
    if (!cond) failed++
    console.log(`${cond ? '✓' : '✗ FAILED'} ${label}`)
  })
  process.exit(failed ? 1 : 0)
}
