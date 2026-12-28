/**
 * Checks for how a keep-left road is drawn that need no browser: that the road
 * is under every lane, that both carriageways stay apart, and that the largest
 * ship clears every port, bridge, tunnel and sign on all 72 directions. Run as
 * part of `npm run verify`.
 */
import { Box3, Color, Group, InstancedMesh, Matrix4, Mesh, Object3D, Triangle, Vector3 } from 'three'
import { NIGHT, moodOf } from '../src/components/flight/highway/horizon'
import { Kit } from '../src/components/flight/highway/kit'
import { buildPort } from '../src/components/flight/highway/ports'
import { arrowsOn } from '../src/components/flight/highway/roadMarks'
import { createRoadPath } from '../src/components/flight/highway/roadPath'
import { RoadSections, SURFACE } from '../src/components/flight/highway/roadSections'
import { hazardBoards } from '../src/components/flight/highway/roadHazards'
import { roadWorks, routeBoards, routeBoardSpots } from '../src/components/flight/highway/roadWorks'
import { safetyBoards } from '../src/components/flight/highway/safetyBoards'
import { approachPlaces } from '../src/components/flight/highway/stationYard'
import { townsWithSkylines } from '../src/components/flight/highway/skylines'
import { stageScenery } from '../src/components/flight/highway/stages'
import { PLANETS, PLANET_MAP } from '../src/data/gameData'
import {
  LARGEST_HULL,
  SHOULDER_OFFSET,
  fastLane,
  laneCentre,
  laneOpen,
  opposingCentre,
  outerLane,
  planFlight,
  routeConditions,
  worldLanes,
  type FlightRoute,
} from '../src/flight'
import { journeyEnforcement } from '../src/services/patrolService'
import { stationsOn } from '../src/services/stationService'

type Check = (cond: boolean, label: string) => void

/** Half the largest hull. In the lane beside a berth it passes its wall with nothing to spare, which is clear. */
const HALF = LARGEST_HULL.width / 2 - 0.05
/** The largest hull's keel and top, riding as low and as high as it does. */
const LOW = -3
const HIGH = LARGEST_HULL.height / 2 + 3

/** How many triangles of a model reach into a box. z runs back along the road, from `to` up to `from`. */
function blocked(object: Object3D, [left, right]: [number, number], [low, high]: [number, number], from: number, to: number): number {
  const room = new Box3(new Vector3(left, low, to), new Vector3(right, high, from))
  const piece = new Triangle()
  const matrix = new Matrix4()
  const instance = new Matrix4()
  let hits = 0
  object.updateMatrixWorld(true)
  object.traverse((part) => {
    if (!(part instanceof Mesh) || !part.visible) return
    const at = part.geometry.getAttribute('position')
    const index = part.geometry.getIndex()
    const copies = part instanceof InstancedMesh ? part.count : 1
    for (let copy = 0; copy < copies; copy++) {
      matrix.copy(part.matrixWorld)
      if (part instanceof InstancedMesh) {
        part.getMatrixAt(copy, instance)
        matrix.multiply(instance)
      }
      for (let i = 0; i + 2 < (index ?? at).count; i += 3) {
        const corners = [piece.a, piece.b, piece.c]
        corners.forEach((corner, k) => corner.fromBufferAttribute(at, index ? index.getX(i + k) : i + k).applyMatrix4(matrix))
        if (room.intersectsTriangle(piece)) hits++
      }
    }
  })
  return hits
}

export function verifyRoadDrawing(check: Check): void {
  Object.assign(globalThis, { document: { createElement: () => ({ getContext: () => null }) } })
  const routes: FlightRoute[] = []
  for (const from of PLANETS) {
    for (const to of PLANETS) {
      const plan = from.id === to.id ? null : planFlight(from.id, to.id, 'keep-left')
      if (plan?.ok) routes.push(plan.route)
    }
  }
  check(routes.length === 72, `road drawing: every direction has a road (${routes.length})`)

  let under = true
  let apart = Infinity
  let theirs = true
  let gentle = true
  let arrowsFit = true
  for (const route of routes) {
    const { road } = route
    const path = createRoadPath(route)
    const { shape } = path
    for (let s = 5; s < route.length; s += 60) {
      const [left, right] = shape.own(s)
      const [from, to] = shape.other(s)
      const fast = laneCentre(road, fastLane(road, s))
      const slow = laneCentre(road, outerLane(road, s))
      if (left > slow - 14.9 || right < fast + 14.9) under = false
      apart = Math.min(apart, from - right)
      for (let i = 0; i < shape.section(s).lanes; i++) {
        const at = shape.oncoming({ distance: s, lateral: opposingCentre(road, s, i) })
        if (at < from + 14.9 || at > to - 14.9) theirs = false
      }
      const [a, b] = [path.at(s), path.at(s + 60)]
      const step = Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)
      // A ramp is a little longer than the ground it covers, and no steeper than about one in twelve.
      if (step < 59.5 || step > 61.5 || Math.abs(a.pitch) > 0.17) gentle = false
    }
    for (const { distance, lane } of arrowsOn(route, 0, route.length)) if (!laneOpen(road, lane, distance)) arrowsFit = false
  }
  check(under, 'road drawing: there is road under every open lane on every route')
  check(apart > 55, `road drawing: the two carriageways never come within ${Math.floor(apart)} m of each other`)
  check(theirs, 'road drawing: oncoming traffic is drawn in its own lanes, across the median')
  check(gentle, 'road drawing: ramps join the road without a break')
  check(arrowsFit, 'road drawing: every arrow is painted in an open lane')

  const kit = new Kit()
  // Every port, for the largest hull in every lane it can be passed or entered by.
  let port = 0
  for (const { id } of PLANETS) {
    const lanes = worldLanes(id)
    const slip = 30
    const through: [number, number] = [slip - HALF, slip * lanes + HALF]
    const far = slip * lanes + 15 + 60
    for (const arriving of [true, false]) {
      const { model, life } = buildPort(kit, PLANET_MAP[id], arriving, lanes)
      let hits = blocked(model, through, [LOW, 24], 1300, -1300)
      hits += blocked(model, [far + 1, far + 30 * lanes - 1], [5, 30], 1300, -1300)
      hits += blocked(model, [-HALF, HALF], [LOW, HIGH], arriving ? 1300 : 45, arriving ? -45 : -1300)
      if (arriving) hits += blocked(model, [-30 - HALF, -30 + HALF], [LOW, HIGH], 400, -61)
      // And whatever its cranes and carts are doing.
      for (let ms = 0; ms < 40_000; ms += 1700) {
        life.update(ms, false)
        hits += blocked(life.group, through, [LOW, 24], 1300, -1300)
        hits += blocked(life.group, [-HALF, HALF], [LOW, HIGH], 1300, -1300)
        if (arriving) hits += blocked(life.group, [-30 - HALF, -30 + HALF], [LOW, HIGH], 400, -61)
      }
      port += hits
    }
  }
  check(port === 0, `road drawing: the largest hull clears every port, in every lane (${port} blocked)`)

  let works = 0
  let props = 0
  let crossingHits = 0
  let bridges = 0
  let mouths = 0
  let boards = 0
  const seen = new Set<string>()
  for (const route of routes) {
    const { road } = route
    const path = createRoadPath(route)
    const lanesAt = (s: number): [number, number] => [
      laneCentre(road, outerLane(road, s)) - HALF,
      laneCentre(road, fastLane(road, s)) + HALF,
    ]
    for (const { distance, model } of [...roadWorks(kit, route, path), ...routeBoards(kit, route, path, [])]) {
      const crossing = road.crossings.find((c) => c.distance === distance)
      const mouth = road.sections.some((s) => s.tunnel && (s.start === distance || s.end === distance))
      if (crossing) bridges++
      else if (mouth) mouths++
      else boards++
      // Near enough that the road is still straight.
      const hits = blocked(model, lanesAt(distance), [LOW, crossing || mouth ? 22 : 25], 200, -200)
      works += hits
      if (!mouth) {
        const [from, to] = path.shape.other(distance)
        works += blocked(model, [from + 2, to - 2], [LOW + 8, 20], 200, -200)
      }
      if (crossing) {
        // And the traffic on the crossing road itself, from one end of it to the other.
        const deck = crossing.height - path.shape.height(distance)
        const half = (crossing.lanes * road.laneWidth) / 2 - 3
        crossingHits += blocked(model, [-900, 900], [deck - 2.5, deck + 11], half, -half)
      }
    }
    for (const { distance, model } of stageScenery(kit, route)) {
      const { lanes } = path.shape.section(distance)
      const stage = route.stages.find((s) => distance >= s.start && distance <= s.end)!.kind
      const key = `${stage}${lanes}`
      if (seen.has(key)) continue
      seen.add(key)
      // Out as far as the furthest berth on the left, and all of both roads.
      props += blocked(model, [-190, path.shape.own(distance)[1]], [LOW, 40], 3000, -3000)
      const [from, to] = path.shape.other(distance)
      props += blocked(model, [from, to], [5, 46], 3000, -3000)
    }
  }
  check(works === 0, `road drawing: the largest hull clears ${bridges} crossings, ${mouths} tunnel mouths and ${boards} boards (${works} blocked)`)
  check(crossingHits === 0, `road drawing: nothing stands in a crossing road's own lanes (${crossingHits} blocked)`)
  check(props === 0, `road drawing: roadside scenery leaves both roads and the berths clear (${props} blocked)`)

  // Piers under a flyover, and a tunnel's roof, are laid with the road.
  const over = routes.find((route) => route.road.crossings.some((c) => c.kind === 'under'))!
  const deepest = over.road.crossings.find((c) => c.kind === 'under')!
  const bored = routes.find((route) => route.road.sections.some((s) => s.tunnel && s.lanes > 1))!
  const bore = bored.road.sections.find((s) => s.tunnel && s.lanes > 1)!
  const laid = (route: FlightRoute, at: number): Object3D => {
    const path = createRoadPath(route)
    const sections = new RoadSections(kit, route, path, { from: 'rock', to: 'rock' }, { from: '#ffffff', to: '#ffffff' })
    sections.update(at, path.at(at), true)
    const here = path.at(at)
    const frame = new Group().add(sections.model)
    // Turned so that the road here runs along -z.
    const turned = new Group().add(frame)
    turned.rotation.set(-here.pitch, 0, 0)
    frame.rotation.y = here.heading
    return turned
  }
  const deck = laid(over, deepest.distance)
  const lanesHalf = (deepest.lanes * 30) / 2 - 3
  const struck = blocked(deck, [-700, 700], [-47, -34], lanesHalf, -lanesHalf)
  check(struck === 0, `road drawing: traffic passes under a flyover between its piers (${struck} blocked)`)
  const middle = (bore.start + bore.end) / 2
  const inside = blocked(
    laid(bored, middle),
    [laneCentre(bored.road, bored.road.slow) - HALF, laneCentre(bored.road, fastLane(bored.road, middle)) + HALF],
    [LOW, 20],
    60,
    -60,
  )
  check(inside === 0, `road drawing: the largest hull clears the inside of a tunnel (${inside} blocked)`)

  // A ship stopped on the hard shoulder has nothing in front of its screen.
  const rest = laneCentre(over.road, over.road.slow) - SHOULDER_OFFSET
  let shoulder = 0
  let stops = 0
  for (const route of routes) {
    const { shape } = createRoadPath(route)
    // Somewhere straight, with a shoulder, on each.
    if (route.fromId > route.toId || shape.shoulder(1100) < 12) continue
    stops++
    shoulder += blocked(laid(route, 1100), [rest - HALF, rest + HALF], [LOW, HIGH], 100, -100)
  }
  check(stops > 5 && shoulder === 0, `road drawing: nothing stands on the hard shoulder where ships are told to stop (${stops} roads, ${shoulder} blocked)`)

  // --- The road itself, the towns beside it and the boards that name it ---------------
  const shine = (tone: string | Color) => {
    const { r, g, b } = new Color(tone)
    return 0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05
  }
  const [plate, line, dark] = [shine(SURFACE.plate), shine('#dbeafe'), shine(NIGHT)]
  check(
    plate / dark > 1.5 && line / plate > 7 && shine('#ff3b30') / plate > 2.5 && shine('#ffb020') / plate > 4.5,
    `road drawing: the road is lighter than space, and its markings, brakes and hazards stand out from it (${(plate / dark).toFixed(1)}, ${(line / plate).toFixed(1)})`,
  )
  let moods = 0
  let jumps = 0
  let unnamed = 0
  let crowded = 0
  let names = 0
  let warnings = 0
  let early = 0
  let moved = 0
  let furthest = 0
  for (const route of routes) {
    const mood = moodOf(route, createRoadPath(route).shape)
    const [start, middle, end] = [mood(0), mood(route.length / 2), mood(route.length)]
    if (start.from < 0.99 || end.to < 0.99 || end.light < 0.99 || middle.light >= end.light || middle.to >= end.to || end.from > 0.01) moods++
    for (let s = 0; s < route.length; s += 25) {
      const [a, b] = [mood(s), mood(s + 25)]
      if (Math.abs(a.light - b.light) > 0.02 || Math.abs(a.to - b.to) > 0.02 || Math.abs(a.from - b.from) > 0.02) jumps++
    }
    const stations = stationsOn(route)
    for (const station of stations) for (const { board, at } of approachPlaces(route, station)) furthest = Math.max(furthest, board.distance - at)
    for (let seed = 1; seed <= 60; seed++) {
      const { events } = routeConditions(route, seed)
      const safety = safetyBoards(route, { events, cameras: journeyEnforcement(route, { seed }).cameras, stations })
      const spots = routeBoardSpots(route, safety)
      names += spots.length
      if (spots.length === 0) unnamed++
      const others = [...route.roadSigns, ...route.signs].map((sign) => sign.distance).concat(safety)
      if (spots.some((at, i) => (i > 0 && at - spots[i - 1] < 2400) || others.some((other) => Math.abs(other - at) < 400))) crowded++
      // The last board before the works says how far off they are, so it stands where it was planned.
      for (const event of events) {
        warnings++
        const [first, last] = hazardBoards(route, events).filter(({ board }) => board.event === event)
        if (first.at !== first.board.distance) early++
        if (last.at !== last.board.distance) moved++
      }
    }
  }
  check(
    moods === 0 && jumps === 0 && PLANETS.every(({ id }) => townsWithSkylines.includes(id)),
    `road drawing: every world has a skyline that grows toward its port, and nothing on the horizon jumps (${moods}, ${jumps})`,
  )
  check(unnamed === 0 && crowded === 0, `road drawing: ${names} boards name the road over 60 flights of every route, clear of every other sign (${unnamed}, ${crowded})`)
  check(
    warnings > 1000 && moved === 0 && early / warnings < 0.05 && furthest <= 180,
    `road drawing: no board that only names the road moves another: the last one before each of ${warnings} hazards stands as far off as it says (${moved} moved; ${early} first warnings; stops by up to ${furthest} m)`,
  )

  const first = planFlight('eden', 'ironreach')
  check(
    first.ok && roadWorks(kit, first.route, createRoadPath(first.route)).length === 0 && arrowsOn(first.route, 0, 1e6).length === 0,
    'road drawing: the first road has none of this',
  )
  kit.dispose()
}
