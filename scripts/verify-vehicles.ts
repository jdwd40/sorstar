/**
 * Checks for the vehicles on keep-left roads (#45): the designs in
 * src/flight/vehicles.ts, who runs them, which world sends which, and road
 * trains whose trailers follow them. Run as part of `npm run verify`.
 */
import { PLANETS } from '../src/data/gameData'
import {
  FLEETS,
  HULL_WIDTH,
  HighwayDirector,
  LIVERIES,
  ROAD_CLEARANCE,
  ROAD_EDITION,
  SHIP_LENGTH,
  VEHICLE_KINDS,
  VEHICLE_MODELS,
  WORLD_LIVERIES,
  advanceFlight,
  createFlight,
  laneCentre,
  laneNeighbours,
  modelHeight,
  modelLength,
  modelWidth,
  pickConvoyModel,
  pickLivery,
  pickModel,
  pickSmallFast,
  fleetAgeOf,
  isSmallFast,
  SMALL_FAST,
  SMALL_FAST_EDITION,
  planFlight,
  readFlight,
  sameLevel,
  sectionAt,
  trackTrailers,
  trailerSwing,
  unitsOf,
  type FlightRoute,
  type TrafficDensity,
  type TrafficVehicle,
  routeConditions,
  type VehicleClass,
  type VehicleModel,
  type VehicleModelId,
} from '../src/flight'

type Check = (condition: boolean, label: string) => void

const MODELS = Object.values(VEHICLE_MODELS) as VehicleModel[]
const road = (from: string, to: string): FlightRoute => {
  // A journey booked today: it meets the second fleet (#157).
  const plan = planFlight(from, to, 'keep-left')
  if (!plan.ok) throw new Error(plan.reason)
  return { ...plan.route, edition: ROAD_EDITION }
}

/** Near enough to the ship that a pilot is looking at it. */
const NEARBY = 1000

interface Watched {
  docked: boolean
  /** id -> what it was first seen as. */
  identity: Map<number, string>
  /** Vehicles whose design, owner or size changed while in sight. */
  changed: number
  undressed: number
  /** Frames any part of any vehicle on the ship's level overlapped the ship's hull. */
  contacts: number
  /** The least clear road between the ship and a trailer in a lane the ship was in. */
  trailerGap: number
  /** Vehicles on the ship's carriageway that came into being, or ceased to be, close to the ship on open road. */
  popped: number
  vanished: number
  /** Adjacent parts of a train further out of line than a hitch allows, or not where the design puts them. */
  separated: number
  /** Frames a trailer was over a lane that the gap-finder was not told about. */
  falseClear: number
  trainLaneChanges: number
  /** Moments a car-sized vehicle drew past a road train close to the ship. */
  shuttlePasses: number
  /** Convoys seen: id -> the designs in it. */
  convoys: Map<number, Set<string>>
  convoySizes: Map<number, Set<number>>
  tugs: number
  classes: Set<VehicleClass>
  models: Map<VehicleModelId, number>
  peakPublished: number
  peakLive: number
  nudges: number
  late: number
}

/** Flies a keep-left road hands-free and watches everything that is published about its traffic. */
function watch(route: FlightRoute, seed: number, frameMs: number, density?: TrafficDensity): Watched {
  const director = new HighwayDirector(route, seed, density ? { density } : {})
  let flight = createFlight(route)
  const out: Watched = {
    docked: false,
    identity: new Map(),
    changed: 0,
    undressed: 0,
    contacts: 0,
    trailerGap: Infinity,
    popped: 0,
    vanished: 0,
    separated: 0,
    falseClear: 0,
    trainLaneChanges: 0,
    shuttlePasses: 0,
    convoys: new Map(),
    convoySizes: new Map(),
    tugs: 0,
    classes: new Set(),
    models: new Map(),
    peakPublished: 0,
    peakLive: 0,
    nudges: 0,
    late: 0,
  }
  let before = new Map<number, TrafficVehicle>()
  let last = readFlight(route, flight)
  director.follow(last)
  const swinging = new Set<number>()
  const behindTrain = new Map<string, boolean>()
  const { road: r } = route
  // Open road: clear of the ports, where ships dock and leave, and of slip lanes, where they join and exit.
  const open = (d: number): boolean => {
    const section = sectionAt(r, d)
    return section.slip === 'none' && d > route.profile[2].startDistance + 500 && d < route.profile[2].endDistance - 500
  }
  let frame = 0
  while (!flight.docked && flight.elapsedMs < route.scheduledMs * 2) {
    const input = director.input()
    flight = advanceFlight(route, flight, frameMs, input).state
    const now = readFlight(route, flight, input)
    const vehicles = director.follow(now)
    out.peakPublished = Math.max(out.peakPublished, vehicles.length)
    out.peakLive = Math.max(out.peakLive, director.traffic!.live.length)
    const seen = new Map<number, TrafficVehicle>()
    const neighbours = laneNeighbours(vehicles, r)
    for (const v of vehicles) {
      seen.set(v.id, v)
      if (!v.model || !v.livery || !v.width || !v.tall || !LIVERIES[v.livery]) {
        out.undressed++
        continue
      }
      const design = VEHICLE_MODELS[v.model]
      const is = `${v.model}|${v.livery}|${v.kind}|${v.length}|${v.width}|${v.convoy ?? ''}|${v.units?.length ?? 0}`
      const was = out.identity.get(v.id)
      if (was === undefined) {
        out.identity.set(v.id, is)
        out.models.set(v.model, (out.models.get(v.model) ?? 0) + 1)
        out.classes.add(design.class)
      } else if (was !== is) out.changed++
      if (design.kind !== v.kind || v.length !== modelLength(design)) out.changed++
      if (design.class === 'tug' && Math.abs(v.distance - now.distance) < NEARBY) out.tugs++
      if (v.convoy !== undefined) {
        if (!out.convoys.has(v.convoy)) out.convoys.set(v.convoy, new Set())
        out.convoys.get(v.convoy)!.add(v.model)
        if (!out.convoySizes.has(v.convoy)) out.convoySizes.set(v.convoy, new Set())
        out.convoySizes.get(v.convoy)!.add(v.id)
      }
      // Its parts: where the design puts them along it, and never further out of line than a hitch allows.
      const parts = v.units ?? [{ offset: 0, lateral: v.lateral, length: v.length, width: v.width, height: v.tall }]
      if (v.units) {
        const planned = unitsOf(design, 0)
        v.units.forEach((unit, i) => {
          if (Math.abs(unit.offset - planned[i].offset) > 1e-9) out.separated++
          if (i > 0 && Math.abs(unit.lateral - v.units![i - 1].lateral) > 14) out.separated++
        })
        if (v.units[0].lateral !== v.lateral) out.separated++
        if (trailerSwing(v.units) > 1 && v.lane !== null) {
          if (!swinging.has(v.id)) out.trainLaneChanges++
          swinging.add(v.id)
          // A trailer hanging over a lane has to be known to whoever is looking for a gap in it.
          for (const unit of v.units) {
            for (let lane = 0; lane <= r.apron; lane++) {
              if (lane === v.lane || Math.abs(unit.lateral - laneCentre(r, lane)) >= (r.laneWidth - unit.width) / 2 + 10) continue
              if (!neighbours.some((n) => n.lane === lane && n.distance === v.distance && n.length === v.length)) out.falseClear++
            }
          }
        } else swinging.delete(v.id)
      }
      if (v.lane === null && v.across === undefined && !v.opposing) continue
      if (!sameLevel(v, now)) continue
      for (const part of parts) {
        const across = Math.abs(part.lateral - now.lateral) - (part.width + HULL_WIDTH) / 2
        const along = Math.abs(v.distance + part.offset - now.distance) - (part.length + SHIP_LENGTH) / 2
        if (across < 0 && along < 0) out.contacts++
        if (v.units && part !== parts[0] && across < 0) out.trailerGap = Math.min(out.trailerGap, along)
      }
      // A small one drawing past a train, close enough to watch.
      if (design.trailers.length >= 2 && v.lane !== null && Math.abs(v.distance - now.distance) < NEARBY) {
        for (const car of vehicles) {
          if (car.lane === null || car.lane === v.lane || !car.model || VEHICLE_MODELS[car.model].class !== 'car') continue
          const key = `${car.id}>${v.id}`
          const behind = car.distance < v.distance
          if (behindTrain.get(key) === true && !behind) out.shuttlePasses++
          behindTrain.set(key, behind)
        }
      }
    }
    // Nothing on the ship's road comes from nowhere or goes nowhere in front of the pilot.
    if (frame > 0) {
      for (const v of vehicles) {
        if (v.lane === null || before.has(v.id)) continue
        if (Math.abs(v.distance - now.distance) < NEARBY && open(v.distance)) out.popped++
      }
      for (const v of before.values()) {
        if (v.lane === null || seen.has(v.id)) continue
        if (Math.abs(v.distance - last.distance) < NEARBY && open(v.distance)) out.vanished++
      }
    }
    before = seen
    last = now
    frame++
  }
  out.docked = flight.docked
  out.nudges = director.traffic!.nudges
  out.late = (flight.elapsedMs - route.scheduledMs) / 1000
  return out
}

export function verifyVehicles(check: Check): void {
  // --- The designs ---------------------------------------------------------
  {
    const fits = MODELS.every(
      (m) =>
        modelLength(m) <= VEHICLE_KINDS[m.kind].length &&
        modelWidth(m) <= 28 &&
        modelHeight(m) <= ROAD_CLEARANCE - 10 &&
        m.body.length > 0 &&
        (m.trailers.length === 0 || m.hitch > 0),
    )
    const longest = MODELS.reduce((a, b) => (modelLength(a) >= modelLength(b) ? a : b))
    const widest = MODELS.reduce((a, b) => (modelWidth(a) >= modelWidth(b) ? a : b))
    check(
      fits,
      `vehicles: none of the ${MODELS.length} designs is longer than the kind that flies it, wider than a lane or too tall for a bridge (longest ${longest.name} ${modelLength(longest)} m, widest ${widest.name} ${modelWidth(widest)} m)`,
    )
    const of = (cls: VehicleClass) => MODELS.filter((m) => m.class === cls)
    const cars = of('car')
    const heavy = MODELS.filter((m) => m.kind === 'bulk' || (m.kind === 'freighter' && modelLength(m) >= 60))
    const oreTrain = MODELS.filter((m) => m.cargo === 'ore' && m.trailers.length >= 2)
    const wanted: VehicleClass[] = ['tanker', 'passenger', 'oversize', 'military', 'yacht', 'police', 'rescue', 'maintenance', 'tug']
    check(
      cars.length >= 3 && cars.every((m) => modelLength(m) <= 18) && heavy.length >= 6 && oreTrain.length >= 1 && wanted.every((c) => of(c).length > 0),
      `vehicles: ${cars.length} car-sized designs (${cars.map((m) => `${m.name} ${modelLength(m)} m`).join(', ')}), ${heavy.length} heavy trucks, an ore train of a tractor and ${oreTrain[0]?.trailers.length} trailers, and tankers, passenger ships, oversize loads, the military, yachts, police, rescue, maintenance and tugs`,
    )
    const shapes = new Set(MODELS.map((m) => `${m.class}|${modelLength(m)}|${modelWidth(m)}|${m.trailers.length}`))
    check(shapes.size === MODELS.length, `vehicles: no two designs share a class, a length, a width and a trailer count (${shapes.size} silhouettes)`)
  }

  // --- Whose they are -------------------------------------------------------
  {
    const worlds = PLANETS.map((p) => p.id)
    const named = worlds.every((w) => (WORLD_LIVERIES[w]?.length ?? 0) >= 2 && FLEETS[w] !== undefined)
    const paints = new Set(Object.values(LIVERIES).map((l) => l.paint.join('/')))
    let own = 0
    let total = 0
    for (const w of worlds) {
      for (let i = 0; i < 200; i++) {
        const m = pickModel(i % 2 ? 'freighter' : 'liner', w, `t:${w}:${i}`)
        const l = LIVERIES[pickLivery(m, w, `t:${w}:${i}`)]
        total++
        if (l.world === w || l.world === null) own++
      }
    }
    check(
      named && paints.size === Object.keys(LIVERIES).length && own === total,
      `vehicles: all nine worlds have their own carriers (${Object.keys(LIVERIES).length} liveries, no two painted alike) and a vehicle wears its own world's or a service's`,
    )
    // What each world is known for shows in what it sends.
    const share = (world: string, kinds: readonly ('bulk' | 'freighter' | 'liner' | 'courier')[], is: (m: VehicleModel) => boolean) => {
      let hit = 0
      const n = 600
      for (let i = 0; i < n; i++) if (is(VEHICLE_MODELS[pickModel(kinds[i % kinds.length], world, `w:${i}`)])) hit++
      return hit / n
    }
    const commuter = (m: VehicleModel) => m.class === 'car' || m.id === 'commuter-bus'
    const oreTrain = (m: VehicleModel) => m.cargo === 'ore' && m.trailers.length > 0
    const light = (m: VehicleModel) => modelLength(m) <= 30
    const straton = share('straton', ['courier', 'liner'], commuter)
    const ironreach = share('ironreach', ['bulk'], oreTrain)
    const drax = share('drax', ['freighter', 'courier'], light)
    const others = (world: string, kinds: readonly ('bulk' | 'freighter' | 'liner' | 'courier')[], is: (m: VehicleModel) => boolean) =>
      Math.max(...worlds.filter((w) => w !== world && w !== 'korbant').map((w) => share(w, kinds, is)))
    check(
      straton > 0.6 && straton > others('straton', ['courier', 'liner'], commuter) &&
        ironreach > 0.6 && ironreach > others('ironreach', ['bulk'], oreTrain) &&
        drax > 0.7 && drax > others('drax', ['freighter', 'courier'], light),
      `vehicles: commuters round Straton (${Math.round(straton * 100)}% of its quick and passenger traffic), ore trains round Ironreach (${Math.round(ironreach * 100)}% of its bulk), light local traffic at Drax-7 (${Math.round(drax * 100)}% of its freight and couriers under 30 m): more than anywhere else`,
    )
    const military = worlds.map((w) => {
      let n = 0
      for (let i = 0; i < 400; i++) if (VEHICLE_MODELS[pickConvoyModel('freighter', w, `c:${i}`)].class === 'military') n++
      return n / 400
    })
    check(
      pickModel('bulk', 'ironreach', 'same') === pickModel('bulk', 'ironreach', 'same') &&
        pickLivery('van', 'drax', 'same') === pickLivery('van', 'drax', 'same') &&
        Math.max(...military) > 0.4 && Math.min(...military) === 0,
      `vehicles: the same vehicle is always the same design in the same colours; military convoys are common at the frontier (${Math.round(Math.max(...military) * 100)}%) and unknown at Straton and Aurelia`,
    )
  }

  // --- The second fleet (#157) ------------------------------------------------
  {
    const added = MODELS.filter((m) => m.since === 2)
    const trucks = added.filter((m) => m.class === 'truck' || m.class === 'road-train' || m.class === 'tanker')
    const single = VEHICLE_MODELS['space-car']
    check(
      trucks.length >= 6 && single.class === 'car' && MODELS.every((m) => m === single || m.since === 3 || modelLength(m) > modelLength(single)),
      `vehicles: ${trucks.length} more truck designs, and a space car of ${modelLength(single)} m, smaller than anything else in the first two fleets`,
    )
    const kinds = ['bulk', 'freighter', 'liner', 'courier'] as const
    let before = 0
    for (const w of PLANETS.map((p) => p.id)) {
      for (let i = 0; i < 400; i++) {
        const key = `old:${w}:${i}`
        const m = pickModel(kinds[i % 4], w, key)
        if (VEHICLE_MODELS[m].since !== 1) before++
        const l = pickLivery(m, w, key)
        if (LIVERIES[l].world === w ? !WORLD_LIVERIES[w].some((x) => x.id === l) : LIVERIES[l].world !== null || /^(own|car)-/.test(l)) before++
      }
    }
    check(before === 0, `vehicles: a journey saved before the second fleet meets none of its designs or carriers (${before} strays)`)
  }

  // --- The small fast ones (#205) -----------------------------------------------
  {
    const added = MODELS.filter((m) => m.since === 3)
    check(
      added.length === SMALL_FAST.length && added.every((m) => isSmallFast(m.id) && m.kind === 'courier' && modelLength(m) <= 17 && modelWidth(m) <= 9 && m.trailers.length === 0),
      `vehicles: ${added.map((m) => `${m.name} ${modelLength(m)} by ${modelWidth(m)} m`).join(', ')}: all fly as couriers`,
    )
    let early = 0
    let small = 0
    let couriers = 0
    const got = new Set<string>()
    for (const w of PLANETS.map((p) => p.id)) {
      for (let i = 0; i < 400; i++) {
        const key = `small:${w}:${i}`
        for (const age of [1, 2] as const) if (isSmallFast(pickModel('courier', w, key, age))) early++
        couriers++
        if (isSmallFast(pickModel('courier', w, key, 3))) small++
        const one = pickSmallFast(w, key)
        if (one === pickSmallFast(w, key) && LIVERIES[pickLivery(one, w, key, 3)]) got.add(`${w}:${one}`)
      }
    }
    check(
      early === 0 && small / couriers > 0.3 && small / couriers < 0.6 && got.size === SMALL_FAST.length * PLANETS.length &&
        fleetAgeOf(1) === 1 && fleetAgeOf(SMALL_FAST_EDITION - 1) === 2 && fleetAgeOf(SMALL_FAST_EDITION) === 3,
      `vehicles: they are ${Math.round((small / couriers) * 100)}% of the couriers from road edition ${SMALL_FAST_EDITION}, every world sends all four, and no earlier journey meets one (${early})`,
    )
  }

  // --- Trailers ---------------------------------------------------------------
  {
    const train = VEHICLE_MODELS['ore-train']
    const follow = (fps: number, speed: number) => {
      const units = unitsOf(train, 0)
      let lateral = 0
      let worstLink = 0
      let overshoot = 0
      let settled = -1
      const dt = 1 / fps
      for (let t = 0; t < 6; t += dt) {
        lateral = Math.min(30, lateral + 40 * dt)
        trackTrailers(units, lateral, speed * dt)
        for (let i = 1; i < units.length; i++) {
          worstLink = Math.max(worstLink, Math.abs(units[i].lateral - units[i - 1].lateral))
          overshoot = Math.max(overshoot, units[i].lateral - 30, -units[i].lateral)
        }
        if (settled < 0 && trailerSwing(units) < 0.5) settled = t
      }
      return { units, worstLink, overshoot, settled, last: units[units.length - 1].lateral }
    }
    const slow = follow(5, 150)
    const smooth = follow(60, 150)
    const parked = follow(60, 0)
    check(
      slow.last === 30 && smooth.last === 30 && slow.overshoot <= 0 && smooth.overshoot <= 0 &&
        smooth.worstLink < 12 && slow.worstLink < 14 && Math.abs(slow.settled - smooth.settled) < 0.5 &&
        parked.last === 0,
      `vehicles: an ore train's three trailers follow it across a lane one after another and end in line (never more than ${smooth.worstLink.toFixed(1)} m between neighbours, in line ${smooth.settled.toFixed(1)} s after it starts, the same at 5 and 60 frames a second), and a stopped train's trailers stay put`,
    )
    const laid = unitsOf(train, 0)
    const gaps = laid.slice(1).map((u, i) => laid[i].offset - laid[i].length / 2 - (u.offset + u.length / 2))
    check(
      gaps.every((g) => Math.abs(g - train.hitch) < 1e-9) &&
        Math.abs(laid[0].offset + laid[0].length / 2 - modelLength(train) / 2) < 1e-9 &&
        Math.abs(laid[laid.length - 1].offset - laid[laid.length - 1].length / 2 + modelLength(train) / 2) < 1e-9,
      `vehicles: a train's parts fill its length exactly, ${train.hitch} m apart, so its length reaches the back of the last trailer`,
    )
  }

  // --- On the road: all 72 directions -----------------------------------------
  const pairs: [string, string][] = []
  for (const from of PLANETS) for (const to of PLANETS) if (from !== to) pairs.push([from.id, to.id])
  {
    const sum = {
      docked: 0, undressed: 0, changed: 0, contacts: 0, popped: 0, vanished: 0, separated: 0, falseClear: 0,
      trainLaneChanges: 0, shuttlePasses: 0, tugs: 0, nudges: 0, seen: 0, convoys: 0, mixed: 0, military: 0,
    }
    let trailerGap = Infinity
    let peak = 0
    let peakLive = 0
    let peakRoad = ''
    let worstLate = 0
    const classes = new Set<VehicleClass>()
    const models = new Set<VehicleModelId>()
    const tally = new Map<VehicleModelId, number>()
    const perWorld = new Map<string, Map<VehicleModelId, number>>()
    pairs.forEach(([from, to], i) => {
      const w = watch(road(from, to), (i + 1) * 40503 + 7, 100, i % 3 === 0 ? 'busy' : undefined)
      // Roadworks and the like cost what the board said before the trip (#46); late is anything beyond that.
      w.late -= routeConditions(road(from, to), (i + 1) * 40503 + 7).delayS[1]
      if (w.docked) sum.docked++
      for (const key of ['undressed', 'changed', 'contacts', 'popped', 'vanished', 'separated', 'falseClear', 'trainLaneChanges', 'shuttlePasses', 'tugs', 'nudges'] as const) {
        sum[key] += w[key]
      }
      sum.seen += w.identity.size
      trailerGap = Math.min(trailerGap, w.trailerGap)
      worstLate = Math.max(worstLate, w.late)
      if (w.peakPublished > peak) {
        peak = w.peakPublished
        peakRoad = `${from}>${to}`
      }
      peakLive = Math.max(peakLive, w.peakLive)
      for (const c of w.classes) classes.add(c)
      for (const [m, n] of w.models) {
        models.add(m)
        tally.set(m, (tally.get(m) ?? 0) + n)
        for (const world of [from, to]) {
          if (!perWorld.has(world)) perWorld.set(world, new Map())
          perWorld.get(world)!.set(m, (perWorld.get(world)!.get(m) ?? 0) + n)
        }
      }
      for (const [id, designs] of w.convoys) {
        if (w.convoySizes.get(id)!.size >= 3) sum.convoys++
        if (designs.size > 1) sum.mixed++
        if ([...designs].some((d) => VEHICLE_MODELS[d as VehicleModelId].class === 'military')) sum.military++
      }
    })
    check(
      sum.docked === 72 && sum.undressed === 0 && sum.changed === 0,
      `vehicles: on all 72 keep-left directions every vehicle in sight has a design, a carrier and a size, and keeps them (${sum.seen} vehicles, ${models.size} of ${MODELS.length} designs, ${classes.size} classes seen)`,
    )
    check(
      sum.contacts === 0 && sum.nudges === 0 && worstLate <= 0 && trailerGap > 0,
      `vehicles: the autopilot touches no part of anything, trailers included, and is never closer than ${trailerGap.toFixed(0)} m behind or ahead of a trailer in its lane (${sum.contacts} contacts, ${worstLate.toFixed(2)} s over what the board said at worst)`,
    )
    check(
      sum.separated === 0 && sum.falseClear === 0 && sum.trainLaneChanges > 0,
      `vehicles: ${sum.trainLaneChanges} road trains changed lane in sight with no trailer leaving its train, and every lane a trailer was still over was reported as taken (${sum.falseClear} false clear gaps)`,
    )
    const count = (is: (m: VehicleModel) => boolean) => [...tally].reduce((n, [id, seen]) => n + (is(VEHICLE_MODELS[id]) ? seen : 0), 0)
    const all = count(() => true)
    const trucks = count((m) => ['truck', 'road-train', 'tanker', 'oversize', 'van'].includes(m.class)) / all
    const cars = count((m) => m.class === 'car') / all
    const singles = count((m) => m.id === 'space-car') / all
    check(
      trucks > 0.73 && trucks < 0.85 && cars > 0.07 && cars < 0.13 && singles > 0.01 && singles < 0.05,
      `vehicles: of everything met, ${Math.round(trucks * 100)}% are trucks, ${Math.round(cars * 100)}% small space cars and ${(singles * 100).toFixed(1)}% the single-seater`,
    )
    check(
      sum.popped === 0 && sum.vanished === 0,
      `vehicles: nothing on the ship's road appears or disappears within ${NEARBY} m of the ship on open road (${sum.popped} appeared, ${sum.vanished} vanished)`,
    )
    check(
      sum.shuttlePasses > 0 && sum.tugs > 0 && sum.convoys > 0 && sum.mixed === 0 && sum.military > 0,
      `vehicles: seen on the way: a car-sized vehicle drawing past a multi-trailer truck ${sum.shuttlePasses} times, port tugs at work near the berths, ${sum.convoys} convoys of three or more of one design, ${sum.military} of them military`,
    )
    check(
      peak <= 80 && peakLive <= 48,
      `vehicles: the busiest moment has ${peak} vehicles in sight (${peakRoad}), ${peakLive} of them simulated; the rest are oncoming, crossing or port traffic that costs a few sums each`,
    )
  }

  // --- The same traffic whatever is drawing it ---------------------------------
  {
    const r = road('straton', 'ironreach')
    const a = watch(r, 20261228, 1000 / 60, 'busy')
    const b = watch(r, 20261228, 1000 / 60, 'busy')
    const slow = watch(r, 20261228, 200, 'busy')
    let shared = 0
    let alike = 0
    for (const [id, is] of slow.identity) {
      if (!a.identity.has(id)) continue
      shared++
      if (a.identity.get(id) === is) alike++
    }
    const same = a.identity.size === b.identity.size && [...a.identity].every(([id, is]) => b.identity.get(id) === is)
    check(
      same && a.peakPublished === b.peakPublished && shared >= 0.9 * Math.max(a.identity.size, slow.identity.size) && alike === shared,
      `vehicles: the same seed gives the same traffic: identical twice over at 60 frames a second, and at 5 frames a second ${shared} of ${slow.identity.size} vehicles are the ones seen at 60, each the same design in the same colours`,
    )
    // The first roads know nothing of any of this.
    const first = planFlight('straton', 'ironreach')
    let plain = true
    if (first.ok) {
      const director = new HighwayDirector(first.route, 20261228, { density: 'busy' })
      let flight = createFlight(first.route)
      director.follow(readFlight(first.route, flight))
      for (let i = 0; i < 600 && !flight.docked; i++) {
        const input = director.input()
        flight = advanceFlight(first.route, flight, 200, input).state
        for (const v of director.follow(readFlight(first.route, flight, input))) {
          if (v.model || v.livery || v.units || v.width || v.convoy !== undefined || v.length !== VEHICLE_KINDS[v.kind].length) plain = false
        }
      }
    }
    check(plain, 'vehicles: traffic on the first roads is what it was: five kinds, no designs, no trailers')
  }
}
