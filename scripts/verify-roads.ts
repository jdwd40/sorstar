/**
 * Checks for keep-left roads (#44): the road description in src/flight/road.ts,
 * the planner in roadPlan.ts, and traffic, the autopilot, pull-overs and patrols
 * flying on roads of any width. Run as part of `npm run verify`.
 *
 * Every keep-left road is built with `planFlight(from, to, 'keep-left')`. The
 * first roads are checked everywhere else, and here only for being unchanged.
 */
import { PLANETS } from '../src/data/gameData'
import {
  CONTACT_HEIGHT,
  HULL_WIDTH,
  HighwayDirector,
  LARGEST_HULL,
  MAX_THROUGH_LANES,
  MIN_THROUGH_LANES,
  PATROL_RANGE,
  ROAD_CLEARANCE,
  SHIP_LENGTH,
  STATION_PLANS,
  advanceFlight,
  advanceRoadside,
  askOfTraffic,
  carriageway,
  createFlight,
  createRoadside,
  crossingAt,
  defaultLaneAt,
  fastLane,
  heightAt,
  hullIsClear,
  laneCentre,
  laneNeighbours,
  laneOpen,
  leaveBerth,
  outerLane,
  placePatrols,
  planFlight,
  readFlight,
  readRoadside,
  requestExit,
  restoreFlight,
  roomToStop,
  sameLevel,
  sectionAt,
  shoulderToStop,
  slipLateral,
  watchSpeed,
  createPatrolState,
  type FlightReadout,
  type FlightRoute,
  type RoadFeature,
  type RoadsideState,
  type TrafficVehicle,
} from '../src/flight'
import { steerOn, takeHelm } from '../src/flight/manual'
import { createNewGame } from '../src/services/gameService'
import { bookJourney, cleanJourney, journeyRoute, syncJourney } from '../src/services/journeyService'

type Check = (condition: boolean, label: string) => void

const NOW = 1_700_000_000_000

const road = (from: string, to: string): FlightRoute => {
  const plan = planFlight(from, to, 'keep-left')
  if (!plan.ok) throw new Error(plan.reason)
  return plan.route
}

interface Flown {
  docked: boolean
  late: number
  /** Frames with a hull on the ship's own level overlapping the ship's. */
  hits: number
  /** Frames with a hull directly over or under the ship's, on another level. */
  stacked: number
  nudges: number
  overLimit: number
  /** Frames the ship, or a vehicle, was in a lane that is not open where it was. */
  shipOffLane: number
  trafficOffLane: number
  /** The least clear road between oncoming traffic and the ship's carriageway, in metres. */
  oncomingClear: number
  /** Oncoming vehicles drawn inside a tunnel, where a wall divides the carriageways. */
  seenInTunnel: number
  peakLive: number
  /** Frames on which two vehicles in sight had the same id. */
  sharedIds: number
  stillMs: number
  lanes: Set<number>
}

/** Flies a road hands-free on a test clock, the way the flight deck does each frame. */
function fly(
  route: FlightRoute,
  seed: number,
  frameMs: number,
  hull: { length: number; width: number } = { length: SHIP_LENGTH, width: HULL_WIDTH },
): Flown {
  const director = new HighwayDirector(route, seed, { hull })
  let flight = createFlight(route)
  director.follow(readFlight(route, flight))
  const out: Flown = {
    docked: false,
    late: 0,
    hits: 0,
    stacked: 0,
    nudges: 0,
    overLimit: 0,
    shipOffLane: 0,
    trafficOffLane: 0,
    oncomingClear: Infinity,
    seenInTunnel: 0,
    peakLive: 0,
    sharedIds: 0,
    stillMs: 0,
    lanes: new Set(),
  }
  let still = 0
  while (!flight.docked && flight.elapsedMs < route.scheduledMs * 2) {
    const input = director.input()
    flight = advanceFlight(route, flight, frameMs, input).state
    const now = readFlight(route, flight, input)
    out.lanes.add(now.lane)
    if (!laneOpen(route.road, now.lane, now.distance)) out.shipOffLane++
    if (now.speed > now.speedLimit + 0.01) out.overLimit++
    still = now.speed < 0.5 && flight.elapsedMs > 3000 && now.phase !== 'docking' ? still + frameMs : 0
    out.stillMs = Math.max(out.stillMs, still)
    const vehicles = director.follow(now)
    out.peakLive = Math.max(out.peakLive, director.traffic!.live.length)
    if (new Set(vehicles.map((v) => v.id)).size !== vehicles.length) out.sharedIds++
    for (const v of vehicles) {
      const across = Math.abs(v.lateral - now.lateral) < (hull.width + HULL_WIDTH) / 2
      const along = Math.abs(v.distance - now.distance) < (v.length + hull.length) / 2
      if (across && along) {
        if (sameLevel(v, now)) out.hits++
        else out.stacked++
      }
      if (v.opposing) {
        // Keeping left, oncoming traffic is to the right, beyond the median.
        const [, edge] = carriageway(route.road, v.distance)
        out.oncomingClear = Math.min(out.oncomingClear, v.lateral - HULL_WIDTH / 2 - edge)
        if (sectionAt(route.road, v.distance).tunnel) out.seenInTunnel++
        // On the ship's own side of the road at all, wherever it is: that is a head-on.
        if (v.lateral - HULL_WIDTH / 2 < edge) out.hits++
      } else if (v.lane !== null && v.lane !== route.road.apron) {
        // A vehicle sliding out of a lane that has just ended is still leaving it; one settled in it is not.
        const settled = Math.abs(v.lateral - laneCentre(route.road, v.lane)) < 1
        if (settled && !laneOpen(route.road, v.lane, v.distance)) out.trafficOffLane++
      }
    }
  }
  out.docked = flight.docked
  out.late = (flight.elapsedMs - route.scheduledMs) / 1000
  out.nudges = director.traffic!.nudges
  return out
}

const clean = (f: Flown): boolean =>
  f.docked && f.sharedIds === 0 && f.hits === 0 && f.nudges === 0 && f.overLimit === 0 && f.shipOffLane === 0 && f.trafficOffLane === 0

/** Flies to a stop and away again with the roadside in charge, the way a journey does. */
function flyRoadside(
  route: FlightRoute,
  seed: number,
  plan: { exitId?: string; speedFor?: [number, number] },
): {
  docked: boolean
  rested: boolean
  restLateral: number
  restClear: boolean
  restDistance: number
  hits: number
  nudges: number
  fines: number
  stages: string[]
  late: number
} {
  const director = new HighwayDirector(route, seed)
  const patrols = placePatrols(route, seed)
  let flight = createFlight(route)
  let side: RoadsideState = createRoadside()
  let control: 'autopilot' | 'manual' = 'autopilot'
  let helm = takeHelm({ ...readFlight(route, flight), speed: 0 })
  const read = (): FlightReadout => ({ ...readFlight(route, flight), roadside: readRoadside(route, patrols, flight, side) })
  let vehicles: TrafficVehicle[] = director.follow(read())
  const out = {
    docked: false,
    rested: false,
    restLateral: 0,
    restClear: false,
    restDistance: 0,
    hits: 0,
    nudges: 0,
    fines: 0,
    stages: [] as string[],
    late: 0,
  }
  if (plan.exitId) {
    const asked = requestExit(route, flight, side, plan.exitId)
    if (asked.ok) side = asked.roadside
  }
  let restedMs = 0
  while (!flight.docked && flight.elapsedMs < route.scheduledMs * 2 + 400_000) {
    const speeding = plan.speedFor && flight.distance >= plan.speedFor[0] && flight.distance <= plan.speedFor[1]
    if (speeding && control === 'autopilot' && !side.manoeuvre) {
      control = 'manual'
      helm = takeHelm(readFlight(route, flight))
    }
    const step = advanceRoadside(route, patrols, flight, side, 50, {
      control,
      autopilot: director.input(),
      pilot: speeding ? { cruiseSpeed: 360, lane: helm.lane } : { lane: helm.lane },
      neighbours: laneNeighbours(vehicles, route.road),
      wallet: { credits: 10_000, fuelReserve: 0 },
    })
    flight = step.flight
    side = step.roadside
    control = step.control
    for (const event of step.events) {
      if (event.type === 'fine') out.fines++
      if (event.type === 'manoeuvre') out.stages.push(`${event.owner}:${event.stage}`)
    }
    const now = read()
    vehicles = director.follow(now, askOfTraffic(now))
    const m = side.manoeuvre
    if (m && (m.stage === 'holding' || m.stage === 'waiting')) {
      if (!out.rested) {
        out.rested = true
        out.restLateral = flight.lateral
        out.restClear = hullIsClear(route, flight)
        out.restDistance = flight.distance
      }
      restedMs += 50
      if (m.owner === 'service' && restedMs > 3000 && !m.leave) {
        const leaving = leaveBerth(side)
        if (leaving.ok) side = leaving.roadside
      }
    }
    if (!now.roadside?.hullClear) {
      for (const v of vehicles) {
        if (v.lane === null || !sameLevel(v, now)) continue
        if (Math.abs(v.lateral - flight.lateral) < HULL_WIDTH && Math.abs(v.distance - flight.distance) < (v.length + SHIP_LENGTH) / 2) out.hits++
      }
    }
  }
  out.docked = flight.docked
  out.nudges = director.traffic!.nudges
  out.late = (flight.elapsedMs - route.scheduledMs) / 1000
  return out
}

export function verifyRoads(check: Check): void {
  const pairs: [string, string][] = []
  for (const from of PLANETS) for (const to of PLANETS) if (from !== to) pairs.push([from.id, to.id])
  const roads = pairs.map(([from, to]) => road(from, to))

  // --- The first roads are the roads they were ----------------------------
  {
    let same = 0
    for (const [from, to] of pairs) {
      const plan = planFlight(from, to)
      const named = planFlight(from, to, 'v7')
      if (!plan.ok || !named.ok) continue
      const r = plan.route
      const three = r.road.sections.every((s) => s.lanes === 3 && s.level === 0 && !s.tunnel)
      const lanes = [0, 1, 2, 3, 4].every((lane) => laneCentre(r.road, lane) === (lane - 1) * 30)
      if (
        r.rules === 'v7' &&
        r.id === `${from}>${to}` &&
        JSON.stringify(r) === JSON.stringify(named.route) &&
        three &&
        lanes &&
        r.road.outward === 1 &&
        r.road.crossings.length === 0 &&
        r.roadSigns.length === 0 &&
        r.segments.every((s) => s.laneCentres.every((c, lane) => c === laneCentre(r.road, lane)))
      ) {
        same++
      }
    }
    check(same === 72, `roads: the first rules still give the first road (${same}/72 unchanged: three lanes, slips to the right, no levels)`)

    // A journey flies the road of the rules it was booked under, through a save and back.
    const start = createNewGame()
    const classic = bookJourney(start, 'ironreach', NOW).state
    const chill = bookJourney(start, 'ironreach', NOW, 'chill').state
    let flying = chill
    for (let ms = 100; ms <= 40_000; ms += 100) flying = syncJourney(flying, NOW + ms, {}).state
    const reloaded = cleanJourney(JSON.parse(JSON.stringify(flying.journey)), flying)
    const there = flying.journey!.flight
    check(
      journeyRoute(classic.journey!).rules === 'v7' &&
        journeyRoute(chill.journey!).rules === 'keep-left' &&
        there.distance > 3000 &&
        !!reloaded &&
        journeyRoute(reloaded).rules === 'keep-left' &&
        JSON.stringify(reloaded.flight) === JSON.stringify(there),
      `roads: a flight booked under the old rules keeps the first road and one under the new rules a keep-left road, the same after a reload ${Math.round(there.distance)} m along`,
    )
    // The two roads are the same length on the same timetable, so a flight carried from one to the
    // other (a build that knows only the first roads, a flight booked before these roads) keeps its place.
    const kept = road('eden', 'ironreach')
    const v7 = planFlight('eden', 'ironreach')
    const flown = v7.ok ? advanceFlight(v7.route, createFlight(v7.route), 30_000, {}).state : null
    const carried = flown ? restoreFlight(kept, JSON.parse(JSON.stringify(flown)), v7.ok ? v7.route.length : 0) : null
    const back = carried && v7.ok ? restoreFlight(v7.route, JSON.parse(JSON.stringify(carried)), kept.length) : null
    let timetable = 0
    for (const r of roads) {
      const first = planFlight(r.fromId, r.toId)
      if (first.ok && first.route.length === r.length && first.route.scheduledMs === r.scheduledMs && JSON.stringify(first.route.profile) === JSON.stringify(r.profile) && first.route.id === r.id) timetable++
    }
    check(
      !!flown && !!carried && !!back && timetable === 72 &&
        carried.distance === flown.distance && carried.standardMs === flown.standardMs && carried.elapsedMs === flown.elapsedMs &&
        back.distance === flown.distance && back.standardMs === flown.standardMs &&
        laneOpen(kept.road, readFlight(kept, carried).lane, carried.distance),
      `roads: both roads between a pair keep one length and one timetable (${timetable}/72), so a first-road flight ${Math.round(flown?.distance ?? 0)} m along keeps its place and its time on the keep-left road, and back`,
    )
  }

  // --- Every road is whole -------------------------------------------------
  {
    let whole = 0
    let lanesOk = 0
    let level = 0
    let signed = 0
    let widest = 0
    let narrowest = Infinity
    for (const r of roads) {
      const s = r.road.sections
      const tiles = s[0].start === 0 && s[s.length - 1].end === r.length && s.every((x, i) => x.end > x.start && (i === 0 || x.start === s[i - 1].end))
      if (tiles) whole++
      const counts = s.every(
        (x) =>
          x.throughLanes === x.lanes * 2 &&
          x.throughLanes >= MIN_THROUGH_LANES &&
          x.throughLanes <= MAX_THROUGH_LANES &&
          // A tunnel has no shoulder and nothing joins or leaves inside it.
          (!x.tunnel || (!x.shoulder && x.slip === 'none')),
      )
      const ports = s[0].slip === 'port' && s[s.length - 1].slip === 'port'
      if (counts && ports && r.road.outward === -1) lanesOk++
      for (const x of s) {
        widest = Math.max(widest, x.throughLanes)
        narrowest = Math.min(narrowest, x.throughLanes)
      }
      // The surface is continuous: each stretch starts at the height the last one ended at.
      const joined = s.every((x, i) => i === 0 || x.height[0] === s[i - 1].height[1])
      const flatEnds = s[0].height[0] === 0 && s[s.length - 1].height[1] === 0
      if (joined && flatEnds) level++
      // Every change in the number of lanes, every tunnel and every crossing has its sign, ahead of it.
      const changes = s.filter((x, i) => i > 0 && x.lanes !== s[i - 1].lanes).length
      const tunnels = s.filter((x, i) => x.tunnel && !s[i - 1].tunnel).length
      const signs = r.roadSigns
      const ok =
        signs.filter((x) => x.kind === 'lanes').length === changes &&
        signs.filter((x) => x.kind === 'tunnel').length === tunnels &&
        signs.filter((x) => x.kind === 'crossing').length === r.road.crossings.length &&
        signs.every((x) => x.distance <= x.appliesAt) &&
        signs.every((x) => x.kind !== 'lanes' || x.ends === null || x.merge === 'left')
      if (ok) signed++
    }
    check(
      whole === 72 && lanesOk === 72,
      `roads: all 72 keep-left roads run unbroken from berth to berth with ${narrowest} to ${widest} through lanes, a slip beside each port and slips on the left (${whole}/72, ${lanesOk}/72)`,
    )
    check(level === 72, `roads: every road's surface is continuous through its ramps and level at both ports (${level}/72)`)
    check(signed === 72, `roads: every lane gained or lost, tunnel and crossing is signed ahead, and a lane that ends says merge left (${signed}/72)`)
  }

  // --- What the issue asks to see, in both directions ---------------------
  {
    const has = (r: FlightRoute, what: string): boolean => {
      const s = r.road.sections
      if (what === 'two') return s.some((x) => x.throughLanes === 2)
      if (what === 'ten') return s.some((x) => x.throughLanes === 10)
      if (what === 'over' || what === 'under') return r.road.crossings.some((c) => c.kind === what)
      return s.some((x) => x.feature === (what as RoadFeature))
    }
    const wanted = ['two', 'ten', 'narrowing', 'widening', 'interchange', 'tunnel', 'over', 'under']
    const both: Record<string, number> = {}
    const example: Record<string, string> = {}
    for (const what of wanted) {
      both[what] = 0
      for (const [from, to] of pairs) {
        if (from < to && has(road(from, to), what) && has(road(to, from), what)) {
          both[what]++
          example[what] ??= `${from}-${to}`
        }
      }
    }
    check(
      wanted.every((what) => both[what] > 0),
      `roads: in both directions there is a two-lane frontier road (${both.two} roads, ${example.two}), a ten-lane trunk (${both.ten}, ${example.ten}), narrowing (${both.narrowing}), an interchange (${both.interchange}, ${example.interchange}), an asteroid tunnel (${both.tunnel}, ${example.tunnel}), a bridge over the ship (${both.over}, ${example.over}) and the ship's road over another (${both.under}, ${example.under})`,
    )
  }

  // --- All 72 flown --------------------------------------------------------
  let peak = 0
  {
    let ok = 0
    let total = 0
    let worst = 0
    let worstId = ''
    let worstShare = 0
    let oncoming = Infinity
    let stacked = 0
    let inTunnel = 0
    let still = 0
    const bad: string[] = []
    roads.forEach((r, i) => {
      const f = fly(r, (i + 1) * 2654435761, 200)
      if (clean(f)) ok++
      else bad.push(r.id)
      total += f.late
      if (f.late > worst) {
        worst = f.late
        worstId = r.id
      }
      worstShare = Math.max(worstShare, f.late / (r.scheduledMs / 1000))
      oncoming = Math.min(oncoming, f.oncomingClear)
      stacked += f.stacked
      inTunnel += f.seenInTunnel
      still = Math.max(still, f.stillMs)
      peak = Math.max(peak, f.peakLive)
    })
    check(
      ok === 72,
      `roads: all 72 keep-left directions dock hands-free at 5 fps with no contact, nothing shoved, no speeding, no two vehicles sharing an id and nobody in a lane that is not there (${ok}/72${bad.length ? `; not ${bad.slice(0, 4).join(', ')}` : ''})`,
    )
    check(
      // The autopilot keeps left and follows (#49): behind the slowest hauler all the way it takes 60% longer.
      worstShare <= 0.9 && still <= 2000,
      `roads: on them keeping left behind slower traffic adds ${(total / 72).toFixed(2)} s on average and ${worst.toFixed(2)} s at worst (${worstId}), ${(worstShare * 100).toFixed(1)}% of a trip at most; never at rest for more than ${(still / 1000).toFixed(1)} s`,
    )
    check(
      oncoming >= 30 && inTunnel === 0,
      `roads: oncoming traffic is never on the ship's carriageway: ${oncoming.toFixed(0)} m of median clear at the least, and out of sight in a tunnel (${inTunnel} seen)`,
    )
    check(stacked > 0, `roads: traffic on a crossing road passes directly over or under the ship without touching it (${stacked} frames on another level)`)
  }

  // --- Under the bridge, over the bridge -----------------------------------
  {
    const under = roads.find((r) => r.road.crossings.some((c) => c.kind === 'over'))!
    const over = roads.find((r) => r.road.crossings.some((c) => c.kind === 'under'))!
    const cross = (r: FlightRoute) => {
      const crossing = r.road.crossings[0]
      const director = new HighwayDirector(r, 77, { density: 'busy' })
      const flight = createFlight(r)
      let above = 0
      let touched = 0
      let level = 0
      let height = 0
      for (let ms = 0; ms < 20_000; ms += 100) {
        // Held at the crossing, with the clock running, to watch what goes by.
        const now = { ...readFlight(r, { ...flight, distance: crossing.distance, elapsedMs: ms }), speed: 0 }
        level = now.level
        height = now.height
        for (const v of director.follow(now)) {
          if (v.across === undefined) continue
          if (Math.abs(v.lateral - now.lateral) < 20 && Math.abs(v.distance - now.distance) < 60) {
            above++
            if (sameLevel(v, now)) touched++
          }
        }
      }
      return { crossing, above, touched, level, height }
    }
    const a = cross(under)
    const b = cross(over)
    check(
      a.above > 0 && a.touched === 0 && a.level === 0 && a.crossing.height - a.height >= ROAD_CLEARANCE,
      `roads: on ${under.id} the ship passes under a bridge while traffic crosses above it (${a.above} vehicles overhead in 20 s, ${a.touched} on its level, deck ${a.crossing.height - a.height} m up)`,
    )
    check(
      b.above > 0 && b.touched === 0 && b.level === 1 && b.height - b.crossing.height >= ROAD_CLEARANCE,
      `roads: on ${over.id} the ship's road climbs to the upper level and traffic crosses below (${b.above} vehicles under it, ${b.touched} on its level, ${b.height - b.crossing.height} m down)`,
    )

    // The largest hull: under every bridge, through every tunnel, in every lane.
    let fits = 0
    for (const r of roads) {
      const headroom = r.road.crossings.every((c) => c.clearance - LARGEST_HULL.height >= 10 && Math.abs(c.height - heightAt(r.road, c.distance)) >= c.clearance)
      const lane = r.road.laneWidth - LARGEST_HULL.width >= 4
      if (headroom && lane && ROAD_CLEARANCE - LARGEST_HULL.height >= 10 && CONTACT_HEIGHT >= LARGEST_HULL.height) fits++
    }
    check(
      fits === 72,
      `roads: the largest hull (${LARGEST_HULL.length} x ${LARGEST_HULL.width} x ${LARGEST_HULL.height} m) has ${ROAD_CLEARANCE - LARGEST_HULL.height} m of headroom under every bridge and in every tunnel and ${30 - LARGEST_HULL.width} m to spare in a lane (${fits}/72)`,
    )
    // And flown: out of every port and into every port, and under and over a bridge, with that hull.
    const hull = { length: LARGEST_HULL.length, width: LARGEST_HULL.width }
    let ports = 0
    const flownFrom = new Set<string>()
    const flownTo = new Set<string>()
    let largeOk = 0
    let flown = 0
    for (const r of roads) {
      const needed = !flownFrom.has(r.fromId) || !flownTo.has(r.toId) || r === under || r === over
      if (!needed) continue
      const f = fly(r, 4242 + flown, 100, hull)
      flown++
      if (clean(f)) {
        largeOk++
        flownFrom.add(r.fromId)
        flownTo.add(r.toId)
      }
    }
    ports = Math.min(flownFrom.size, flownTo.size)
    check(
      largeOk === flown && ports === PLANETS.length,
      `roads: the largest hull leaves and enters all ${ports} ports and passes under and over a bridge without touching anything (${largeOk}/${flown} flights clean)`,
    )
  }

  // --- Lanes, sides and the autopilot --------------------------------------
  {
    const narrow = road('straton', 'drax')
    const f = fly(narrow, 31, 1000 / 60)
    const frontier = narrow.road.sections.find((s) => s.lanes === 1)!
    check(
      clean(f) && f.lanes.has(narrow.road.slow) && f.lanes.has(narrow.road.slip) && defaultLaneAt(narrow, (frontier.start + frontier.end) / 2) === narrow.road.slow,
      `roads: from the ten-lane trunk at Straton to the two-lane road at Drax the ship moves over before its lane ends and docks (${f.late.toFixed(2)} s late, lanes used ${[...f.lanes].sort().join(' ')})`,
    )
    // Left is left: keeping left, the slip and the shoulder are to the left and passing is to the right.
    const r = road('nextera', 'telos')
    const at = r.segments.find((s) => s.phase === 'cruise')!.start + 5000
    const slow = laneCentre(r.road, r.road.slow)
    const helm = { ...takeHelm({ ...readFlight(r, createFlight(r)), distance: at, speed: 200 }), lane: r.road.slow - 1 }
    const right = steerOn(helm, 'right', r, at)
    const left = steerOn(helm, 'left', r, at)
    const offEdge = steerOn({ ...helm, lane: r.road.slow }, 'left', r, at)
    check(
      laneCentre(r.road, r.road.slip) < slow &&
        laneCentre(r.road, r.road.slow - 1) > slow &&
        laneCentre(r.road, right.lane) > laneCentre(r.road, helm.lane) &&
        laneCentre(r.road, left.lane) < laneCentre(r.road, helm.lane) &&
        offEdge.edge === 'left' &&
        slipLateral(r, 'patrol', at + 1000, at + 1000, false) < slow &&
        carriageway(r.road, at)[0] < carriageway(r.road, at)[1],
      'roads: left is left: the slip, the shoulder and slower lanes are to the left, faster lanes and oncoming traffic to the right, and a press of right steers right',
    )
    check(
      fastLane(r.road, at) === r.road.slow - (sectionAt(r.road, at).lanes - 1) && outerLane(r.road, at) === r.road.slow && crossingAt(r.road, r.road.crossings[0].distance) === r.road.crossings[0],
      'roads: the lanes open at a place follow from how wide the road is there',
    )
  }

  // --- Stops: berths clear of the lanes, exits that can be reached ---------
  {
    let exits = 0
    let reachable = 0
    let clearBerths = 0
    for (const r of roads) {
      const plan = STATION_PLANS[`${r.fromId}|${r.toId}`] ?? STATION_PLANS[`${r.toId}|${r.fromId}`] ?? []
      const there = STATION_PLANS[`${r.fromId}|${r.toId}`] !== undefined
      for (const stop of plan) {
        const exit = r.exits[there ? stop.exit - 1 : r.exits.length - stop.exit]
        if (!exit) continue
        exits++
        const sign = r.signs.find((s) => s.kind === 'exit' && s.exitId === exit.id)
        // Reached from the slow lane, which runs unbroken to it, with shoulder for the slip road, the berth and the way back.
        if (
          roomToStop(r, exit.distance) &&
          shoulderToStop(r, exit.distance) &&
          exit.lane === r.road.slow &&
          laneOpen(r.road, exit.lane, exit.distance) &&
          sign !== undefined &&
          sign.distance < exit.distance &&
          !sectionAt(r.road, exit.distance).tunnel
        ) {
          reachable++
        }
        // At rest, the widest hull is wholly outside the outermost lane, on the left.
        const rest = exit.distance + 1000
        const offset = (laneCentre(r.road, outerLane(r.road, rest)) - slipLateral(r, 'service', rest, rest, false)) * 1
        const shoulder = laneCentre(r.road, outerLane(r.road, rest)) - slipLateral(r, 'patrol', rest, rest, false)
        if (offset - LARGEST_HULL.width / 2 >= 15 && shoulder - LARGEST_HULL.width / 2 >= 15) clearBerths++
      }
    }
    check(
      exits === 66 && reachable === exits,
      `roads: every service exit on the 72 directions can be reached: from the slow lane, signed ahead, on open road with a shoulder (${reachable}/${exits})`,
    )
    check(
      clearBerths === exits,
      `roads: at a service berth and on the patrol's shoulder the widest hull is wholly off the lanes, to the left (${clearBerths}/${exits})`,
    )

    // Flown: a service stop and a patrol stop on a keep-left road.
    const r = road('nextera', 'telos')
    const stop = (STATION_PLANS['nextera|telos'] ?? STATION_PLANS['telos|nextera'])[0]
    const exit = r.exits[STATION_PLANS['nextera|telos'] ? stop.exit - 1 : r.exits.length - stop.exit]
    const service = flyRoadside(r, 5, { exitId: exit.id })
    check(
      service.docked && service.rested && service.restClear && service.restLateral < laneCentre(r.road, r.road.slow) - 15 && service.hits === 0 && service.nudges === 0,
      `roads: a service stop on a keep-left road: off to the left at ${exit.id}, at rest ${Math.abs(service.restLateral).toFixed(0)} m left of the slow lane with the hull clear, back on and docked (${service.stages.join(' ')})`,
    )
    const patrols = placePatrols(r, 5)
    const beat = patrols[0]
    // Up to speed before the patrol can see it, whatever is on the road ahead: what it does unseen is nobody's business.
    const fined = beat ? flyRoadside(r, 5, { speedFor: [beat.from - 1500, beat.to] }) : null
    check(
      !!fined && fined.docked && fined.fines === 1 && fined.rested && fined.restClear && fined.restLateral < laneCentre(r.road, r.road.slow) - 15 && fined.hits === 0,
      `roads: a patrol pull-over on a keep-left road: onto the left shoulder with the hull clear, one fine, and on to dock (${fined?.stages.join(' ')})`,
    )
  }

  // --- Patrols see only their own level ------------------------------------
  {
    let placed = 0
    let onShoulder = 0
    let sightOk = 0
    for (const r of roads) {
      for (const p of placePatrols(r, 9)) {
        placed++
        const here = sectionAt(r.road, p.distance)
        if (here.shoulder && !here.tunnel && here.slip === 'none') onShoulder++
        // Nothing in its range is in a tunnel it is outside of, or on another level.
        let ok = true
        for (let d = p.from; d <= p.to; d += 50) {
          const s = sectionAt(r.road, d)
          if (s.tunnel !== here.tunnel || !sameLevel({ level: s.level, height: heightAt(r.road, d) }, { level: p.level, height: p.height })) ok = false
        }
        if (ok) sightOk++
      }
    }
    check(
      placed > 72 && onShoulder === placed && sightOk === placed,
      `roads: every patrol stands on a hard shoulder and watches only road it can see: none into a tunnel or onto another level (${placed} patrols on 72 roads)`,
    )
    // A patrol whose reach is cut short by a tunnel mouth or a ramp: speeding
    // just inside its range is seen, speeding just beyond the cut is not.
    let cut: { id: string; seenInside: number; seenBeyond: number; what: string } | null = null
    for (let seed = 1; seed <= 60 && !cut; seed++) {
      for (const r of roads) {
        const open = r.profile[2]
        const p = placePatrols(r, seed).find((x) => x.to < x.distance + PATROL_RANGE - 1 && x.to < open.endDistance - 1)
        if (!p) continue
        const speeding = (distance: number) =>
          watchSpeed(createPatrolState(), [p], { manual: true, distance, speed: 360, speedLimit: 300 }).watches.length
        const beyond = sectionAt(r.road, p.to + 60)
        cut = {
          id: r.id,
          seenInside: speeding(p.to - 60),
          seenBeyond: speeding(p.to + 60),
          what: beyond.tunnel ? 'a tunnel' : 'another level',
        }
        break
      }
    }
    check(
      cut !== null && cut.seenInside === 1 && cut.seenBeyond === 0,
      `roads: a ship speeding 60 m short of where a patrol's view ends is seen and 60 m into ${cut?.what} beyond it is not (${cut?.id})`,
    )
  }

  check(peak <= 48, `roads: cost is bounded on the widest roads: ${peak} vehicles simulated at most`)
}
