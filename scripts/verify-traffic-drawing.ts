/**
 * Checks for how the traffic (#45) and the road conditions (#46) of a keep-left
 * road are drawn that need no browser: every design is the size the flight
 * model says, everyone in sight is drawn at any quality setting, and nothing
 * put on the road for an event stands where a ship flies.
 */
import { Box3, Group, InstancedMesh, Matrix4, Mesh, Vector3, type Material, type Object3D } from 'three'
import { blinkAt } from '../src/components/flight/blink'
import type { Lifted } from '../src/components/flight/recoveryScene'
import { boardsOf, closureText, conesOf, mergeSide, passable, warningText } from '../src/components/flight/hazards'
import { RoadHazards } from '../src/components/flight/highway/roadHazards'
import { createRoadPath } from '../src/components/flight/highway/roadPath'
import { roadShape } from '../src/components/flight/highway/roadShape'
import { KEEL, LAYERS, buildUnit } from '../src/components/flight/highway/vehicleShapes'
import { LARGER, enlarged } from '../src/components/flight/highway/modelFleet'
import { Fleet, type Place } from '../src/components/flight/highway/vehicles'
import {
  HighwayDirector,
  LARGEST_HULL,
  SMALL_FAST,
  VEHICLE_MODELS,
  advanceFlight,
  createFlight,
  fastLane,
  laneCentre,
  modelLength,
  planFlight,
  readFlight,
  routeConditions,
  shutLanes,
  standardMsAtDistance,
  unitsOf,
  type FlightRoute,
  type RoadEventKind,
  type TrafficVehicle,
} from '../src/flight'

type Check = (cond: boolean, label: string) => void

const road = (from: string, to: string): FlightRoute => {
  const plan = planFlight(from, to, 'keep-left')
  if (!plan.ok) throw new Error(plan.reason)
  return plan.route
}

/** A straight road down -z. */
const place: Place = (object, distance, lateral, height, way = 'on') => {
  object.position.set(lateral, height, -distance)
  object.rotation.set(0, way === 'back' ? Math.PI : way === 'left' ? Math.PI / 2 : way === 'right' ? -Math.PI / 2 : 0, 0)
}

export function verifyTrafficDrawing(check: Check): void {
  Object.assign(globalThis, { document: { createElement: () => ({ getContext: () => null }) } })

  // --- Sizes ----------------------------------------------------------------------
  const wrong: string[] = []
  let parts = 0
  for (const model of Object.values(VEHICLE_MODELS)) {
    for (const trailer of model.trailers.length > 0 ? [false, true] : [false]) {
      const { size, layers, near, panel } = buildUnit(model.id, trailer)
      const box = new Box3()
      for (const layer of LAYERS) {
        const geometry = layers[layer]
        if (!geometry) continue
        geometry.computeBoundingBox()
        box.union(geometry.boundingBox!)
        geometry.dispose()
      }
      // The fine parts stay inside the same outline.
      const outline = box.clone().expandByScalar(0.3)
      for (const geometry of Object.values(near)) {
        geometry.computeBoundingBox()
        if (!outline.containsBox(geometry.boundingBox!)) wrong.push(`${model.id}${trailer ? '+' : ''} near ${JSON.stringify(geometry.boundingBox)}`)
        geometry.dispose()
      }
      const [half, front] = [size.length / 2, size.length / 2 + (trailer ? model.hitch + 0.5 : 0)]
      const slack = 0.16
      const fits =
        box.max.x <= size.width / 2 + slack && -box.min.x <= size.width / 2 + slack && box.max.x - box.min.x > size.width * 0.85 &&
        box.min.y >= KEEL - 0.01 && box.max.y <= KEEL + size.height + slack && box.max.y - box.min.y > size.height * 0.85 &&
        box.max.z <= half + slack && box.max.z > half - 1.2 && -box.min.z <= front + slack && -box.min.z > half - 1.2
      const named = panel.side.y + panel.side.height / 2 <= KEEL + size.height && Math.abs(panel.side.z) + panel.side.length / 2 <= half
      if (!fits || !named) wrong.push(`${model.id}${trailer ? '+' : ''} ${JSON.stringify([box.min, box.max])}`)
      parts++
    }
  }
  wrong.forEach((line) => console.log(`  ${line}`))
  check(wrong.length === 0, `traffic drawing: all ${parts} vehicle parts are drawn the size the flight model gives them`)

  // --- One of each, where the flight model has it -----------------------------------
  const route = road('ironreach', 'straton')
  const fleet = new Fleet(roadShape(route), true)
  const far = new Vector3(0, 60, 0)
  const make = (id: keyof typeof VEHICLE_MODELS, over: Partial<TrafficVehicle> = {}): TrafficVehicle => {
    const model = VEHICLE_MODELS[id]
    const lateral = over.lateral ?? 0
    return {
      id: 1, kind: model.kind, model: id, livery: 'ironreach-korr', distance: 300, lateral, lane: 4, speed: 100,
      length: modelLength(model), opposing: false, braking: false,
      ...(model.trailers.length > 0 ? { units: unitsOf(model, lateral) } : {}),
      ...over,
    }
  }
  /** Where every part of the last picture is, by what it is made of. */
  const drawnAt = (): Vector3[] => {
    const found = new Map<string, Vector3>()
    const matrix = new Matrix4()
    fleet.group.traverse((part: Object3D) => {
      if (!(part instanceof InstancedMesh) || part.count === 0) return
      // The glow round a lamp or an engine is light, not a part.
      if ((part.material as Material).transparent) return
      // Whole parts only: a plate, a lamp and a far box are scaled to fit.
      for (let i = 0; i < part.count; i++) {
        part.getMatrixAt(i, matrix)
        const at = new Vector3().setFromMatrixPosition(matrix)
        const [wide, high, long] = [0, 4, 8].map((k) => Math.hypot(matrix.elements[k], matrix.elements[k + 1], matrix.elements[k + 2]))
        if (Math.abs(long - 1) < 1e-6 && Math.abs(wide - high) < 1e-6) found.set(`${at.x.toFixed(2)},${at.z.toFixed(2)}`, at)
      }
    })
    return [...found.values()].sort((a, b) => a.z - b.z)
  }
  const train = make('ore-train')
  train.units!.forEach((unit, i) => (unit.lateral = -i * 8))
  fleet.update([train], far, place)
  const at = drawnAt()
  check(
    at.length === 4 && at.every((p, i) => Math.abs(p.z + 300 + train.units![i].offset) < 0.01 && Math.abs(p.x - train.units![i].lateral) < 0.01),
    'traffic drawing: a train part-way through a turn is drawn trailer by trailer, where the contact rules have each',
  )
  const lamps = (v: TrafficVehicle, blink = true) => {
    fleet.update([v], far, place, blink)
    return fleet.counts()!.lamps
  }
  check(
    lamps(make('van')) === 0 && lamps(make('van', { indicating: 'left' })) === 2 && lamps(make('ore-train', { indicating: 'right', braking: true })) === 5 &&
      lamps(make('van', { parked: true })) === 4 && lamps(make('patrol-cruiser')) === 2,
    'traffic drawing: indicators show at both ends on one side, brakes in two clusters and a bar at the stern, hazards all round, beacons on the roof',
  )
  fleet.update([make('ore-train')], new Vector3(0, 5, -300 - train.units![2].offset), place)
  check(fleet.counts()!.shapes === 3, 'traffic drawing: only the part the camera is inside is left out')
  check(blinkAt(0, false) && !blinkAt(400, false) && blinkAt(400, true), 'traffic drawing: lamps flash on the flight clock, and stay lit for reduced motion')

  // --- Larger than life, some way off -------------------------------------------------
  const widths = Object.values(VEHICLE_MODELS).flatMap((model) => [model.body.width, ...model.trailers.map((t) => t.width)])
  let [spills, shrinks, close] = [0, 0, 0]
  for (const width of widths) {
    let before = Infinity
    for (let away = 10; away < 1500; away += 5) {
      const share = enlarged(away, width)
      if (width * share > Math.max(width, LARGER.room) + 1e-9) spills++
      if (away <= LARGER.from && share !== 1) close++
      // What is nearer always looks larger, so a gap is never seen to open while it closes.
      if (share / away >= before) shrinks++
      before = share / away
    }
  }
  check(
    spills === 0 && shrinks === 0 && close === 0 && LARGER.room < 30 && enlarged(175, 18) > 1.4,
    `traffic drawing: a vehicle ahead is drawn larger at the autopilot's distance, never wider than its lane, true to size close by (${spills}, ${shrinks}, ${close})`,
  )

  // --- What is only drawn close by ---------------------------------------------------
  const at300 = (away: number, over: Partial<TrafficVehicle> = {}) => {
    fleet.update([make('box-hauler', { distance: away, ...over })], new Vector3(0, 0, 0), place)
    return fleet.counts()!
  }
  const fine = [200, 330, 345, 370, 400, 345, 330, 200].map((away) => at300(away).fine)
  check(fine.join() === '1,1,1,1,0,0,1,1', `traffic drawing: seams and hinges are laid over a vehicle as it nears, without flicker at the line (${fine})`)
  check(
    [200, 400, 1200].every((away) => at300(away).shapes === 1 && at300(away).boxes === 0 && at300(away).jets === 2) && at300(1500).boxes === 1,
    'traffic drawing: the shape under them is the same at any distance, and its engines burn',
  )
  const behind = (id: keyof typeof VEHICLE_MODELS) => buildUnit(id, false)
  const [heavy, light] = [behind('box-hauler'), behind('shuttle')]
  check(
    heavy.brakes.length === 3 && light.brakes.length === 3 && heavy.brakes[0].width / heavy.size.width < 0.16 && light.brakes[0].width / light.size.width > 0.2 &&
      Math.abs(heavy.jets[0].x) / heavy.size.width > 0.4 && Math.abs(light.jets[0].x) / light.size.width < 0.25,
    'traffic drawing: a hauler has its lamps and engines at its corners, a car one low bar with them inboard',
  )

  // --- The small fast ones (#205) ------------------------------------------------------
  /** Meshes of painted bodywork in the last picture: each is one drawing call. */
  const painted = () => {
    let n = 0
    fleet.group.traverse((part) => {
      if (part instanceof InstancedMesh && part.count > 0 && part.geometry.getAttribute('hullPaint')) n++
    })
    return n
  }
  const cars = [...SMALL_FAST, 'runabout', 'coupe', 'space-car'] as const
  fleet.update(cars.map((id, i) => make(id, { id: i + 1, distance: 100 + i * 20 })), new Vector3(0, 0, 0), place)
  check(
    fleet.counts()!.shapes === cars.length && painted() === 2,
    `traffic drawing: the ${cars.length} cars and small fast ones take two drawing calls between them, fine parts included, where the three cars alone took six (${painted()})`,
  )
  const looks = SMALL_FAST.map((id) => buildUnit(id, false))
  check(
    new Set(looks.map(({ brakes }) => brakes.map(({ x, y, width }) => [x, y, width].map((n) => n.toFixed(1))).join())).size === looks.length &&
      new Set(looks.map(({ heads, beam }) => `${heads.length} ${beam}`)).size === looks.length && looks[0].heads.length === 1,
    'traffic drawing: each small fast one has lamps of its own, front and back, and a bike has a single headlight',
  )
  const lights = (away: number, over: Partial<Lifted> = {}, blink = true) => {
    fleet.update([make('racer', { distance: -away, lane: 1, ...over })], new Vector3(0, 0, 0), place, blink)
    return fleet.counts()!.halos
  }
  const thin = [1500, 700, 60].map((away) => {
    fleet.setDetail(false)
    const seen = lights(away)
    fleet.setDetail(true)
    return seen
  })
  check(
    lights(1500) === 2 && fleet.counts()!.boxes === 1 && thin.join() === '2,2,2' && lights(2500) === 0 && lights(-200) === 1 && lights(60, { parked: true }, false) === lights(60) - 2,
    'traffic drawing: headlights show in a mirror 1.5 km back, while the vehicle is still a dot, at any quality; never from behind, and not on one that is parked',
  )
  const halo = (over: Partial<Lifted>, blink: boolean): number => {
    lights(500, over, blink)
    let widest = 0
    const matrix = new Matrix4()
    fleet.group.traverse((part) => {
      if (!(part instanceof InstancedMesh) || !(part.material as Material).transparent) return
      for (let i = 0; i < part.count; i++) {
        part.getMatrixAt(i, matrix)
        widest = Math.max(widest, Math.hypot(matrix.elements[0], matrix.elements[1], matrix.elements[2]))
      }
    })
    return widest
  }
  const [steady, on, off] = [halo({}, true), halo({ cutUp: true }, true), halo({ cutUp: true }, false)]
  check(on > steady * 1.5 && off < steady && steady === halo({}, false) && lights(-20, { cutUp: true }) === lights(-20) + 2, `traffic drawing: a driver who is cut up flashes them, on the beat of the indicators (${off.toFixed(0)}, ${on.toFixed(0)} against ${steady.toFixed(0)} m)`)

  // --- A busy hour, flown -------------------------------------------------------------
  const director = new HighwayDirector(route, 11, { density: 'busy', conditions: { hour: 8 } })
  let flight = createFlight(route)
  let vehicles = director.follow(readFlight(route, flight))
  let missing = 0
  let differs = 0
  let vanished = 0
  let torn = 0
  let peak = 0
  let most = 0
  let before = new Map<number, TrafficVehicle>()
  const camera = new Vector3()
  while (!flight.docked) {
    const input = director.input()
    flight = advanceFlight(route, flight, 100, input).state
    const now = readFlight(route, flight, input)
    vehicles = director.follow(now)
    const near = new Map<number, TrafficVehicle>()
    for (const v of vehicles) {
      if (v.lane === null || v.parked || Math.abs(v.distance - now.distance) > 1300) continue
      near.set(v.id, { ...v })
      v.units?.forEach((unit, i) => {
        const ahead = v.units![i - 1]
        if (ahead && Math.abs(ahead.offset - unit.offset - (ahead.length + unit.length) / 2 - VEHICLE_MODELS[v.model!].hitch) > 0.01) torn++
        // Further out of line than this and the drawbar would show daylight.
        if (ahead && Math.abs(ahead.lateral - unit.lateral) > 16) torn++
      })
    }
    // Between the ports, nobody within a kilometre comes from nowhere or goes there. A slip road is somewhere.
    const { slip } = roadShape(route).section(now.distance)
    if (slip === 'none' && now.distance > 4000 && now.remainingDistance > 5000) {
      for (const [id, v] of before) {
        const next = near.get(id)
        if (!next && Math.abs(v.distance - now.distance) < 1000 && roadShape(route).section(v.distance).slip === 'none') vanished++
        if (next && (Math.abs(next.distance - v.distance) > 40 || next.model !== v.model || next.livery !== v.livery)) vanished++
      }
    }
    before = near
    if (flight.elapsedMs % 1000 !== 0) continue
    camera.set(now.lateral, 12, -now.distance + 37)
    fleet.setDetail(true)
    fleet.update(vehicles, camera, place)
    const full = fleet.counts()!
    fleet.setDetail(false)
    fleet.update(vehicles, camera, place)
    const low = fleet.counts()!
    let expected = 0
    for (const v of vehicles) {
      for (const unit of v.units ?? [{ offset: 0, lateral: v.lateral, length: v.length }]) {
        const distance = v.distance + (v.opposing ? -unit.offset : v.across ? 0 : unit.offset)
        const lateral = v.opposing ? roadShape(route).oncoming({ distance, lateral: unit.lateral }) : v.across ? v.lateral + Math.sign(v.across) * unit.offset : unit.lateral
        if (Math.hypot(lateral - camera.x, camera.y, distance + camera.z) <= 2700) expected++
      }
    }
    // The one the camera is in is the only one ever left out.
    if (expected - full.shapes - full.boxes > 1 || full.shapes + full.boxes > expected) missing++
    if (full.shapes + full.boxes !== low.shapes + low.boxes || full.lamps !== low.lamps) differs++
    peak = Math.max(peak, vehicles.length)
    most = Math.max(most, full.shapes + full.boxes)
  }
  check(missing === 0, `traffic drawing: everyone in sight is drawn through a whole busy journey (${peak} vehicles and ${most} parts at the most)`)
  check(differs === 0, 'traffic drawing: the lower quality setting draws the same vehicles and the same signals')
  check(vanished === 0, `traffic drawing: nobody within 1 km appears, vanishes or changes on open road (${vanished})`)
  check(torn === 0, `traffic drawing: no trailer comes away from what pulls it (${torn})`)

  let owned = 0
  let freed = 0
  const count = new Set<unknown>()
  fleet.group.traverse((part) => {
    if (!(part instanceof Mesh)) return
    for (const thing of [part, part.geometry, part.material] as { addEventListener(type: 'dispose', then: () => void): void }[]) {
      if (count.has(thing)) continue
      count.add(thing)
      owned++
      thing.addEventListener('dispose', () => freed++)
    }
  })
  fleet.dispose()
  check(freed === owned, `traffic drawing: everything is freed (${freed} of ${owned})`)

  // --- What an event puts on the road -------------------------------------------------
  const half = LARGEST_HULL.width / 2 - 0.05
  let cones = 0
  let inTheWay = 0
  let boards = 0
  let badText = 0
  let placed = 0
  const kindsSeen = new Set<RoadEventKind>()
  const kinds: RoadEventKind[] = ['roadworks', 'breakdown', 'incident', 'closure', 'congestion']
  for (const [from, to] of [['nextera', 'telos'], ['ironreach', 'straton'], ['korbant', 'nextera'], ['vorgon', 'aurelia']]) {
    const here = road(from, to)
    const path = createRoadPath(here)
    for (const kind of kinds) {
      const conditions = routeConditions(here, 7, { events: [{ kind, at: here.length * 0.4 }] })
      const event = conditions.events[0]
      if (!event) continue
      placed++
      kindsSeen.add(kind)
      const shut = shutLanes(here.road, event)
      const open = Array.from({ length: here.road.slow - fastLane(here.road, event.start) + 1 }, (_, i) => here.road.slow - i).filter((lane) => !shut.includes(lane))
      for (const cone of conesOf(here, event)) {
        cones++
        if (cone.distance < event.start || cone.distance > event.end) inTheWay++
        if (open.some((lane) => Math.abs(cone.lateral - laneCentre(here.road, lane)) < half + 1.3)) inTheWay++
      }
      const side = mergeSide(event)
      // On a keep-left road a bigger lateral is further right.
      const toOpen = shut.length > 0 && laneCentre(here.road, open[0]) > laneCentre(here.road, shut[0]) ? 'right' : 'left'
      if (shut.length > 0 ? side !== toOpen || !warningText(event, event.warnAt).includes(`move ${side}`) : side !== null) badText++
      if (!passable(here, event) || (shut.length > 0) !== /closed/.test(closureText(event))) badText++
      if (boardsOf(here, event)[0].distance !== event.warnAt) badText++
      const hazards = new RoadHazards(here, path, conditions)
      const lanesBox = new Box3()
      for (const [distance, elapsed] of [[event.warnAt, 0], [event.start, 0], [event.end, 0]] as const) {
        hazards.update(distance, elapsed, place, true)
        hazards.group.updateMatrixWorld(true)
        for (const model of hazards.group.children) {
          if (model instanceof InstancedMesh || !model.visible) continue
          boards++
          model.traverse((part) => {
            if (!(part instanceof Mesh)) return
            const points = part.geometry.getAttribute('position')
            const p = new Vector3()
            for (const lane of open) {
              const centre = laneCentre(here.road, lane)
              lanesBox.set(new Vector3(centre - half, -3, -1e9), new Vector3(centre + half, 25, 1e9))
              for (let i = 0; i < points.count; i++) if (lanesBox.containsPoint(p.fromBufferAttribute(points, i).applyMatrix4(part.matrixWorld))) inTheWay++
            }
          })
        }
      }
      if (event.clearsAtMs !== null) {
        hazards.update(event.start, event.clearsAtMs, place, true)
        if (hazards.group.children.some((child) => (child instanceof InstancedMesh ? child.count > 0 : child.visible))) badText++
      }
      if (event.clearsAtMs !== null && event.clearsAtMs <= standardMsAtDistance(here, event.end)) badText++
      hazards.dispose()
      if ((hazards.group as Group).children.length > 0) badText++
    }
  }
  check(kindsSeen.size === kinds.length && inTheWay === 0, `traffic drawing: ${cones} cones and ${boards} boards and works over ${placed} events leave the open lanes clear (${inTheWay} in the way)`)
  check(badText === 0, 'traffic drawing: boards and warnings point to the lane that is open, and go when it is cleared')
}
