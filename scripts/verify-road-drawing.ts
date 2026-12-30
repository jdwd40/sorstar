/**
 * Checks for how a keep-left road is drawn that need no browser: that the road
 * is under every lane, that both carriageways stay apart, and that the largest
 * ship clears every port, bridge, tunnel and sign on all 72 directions. Run as
 * part of `npm run verify`.
 */
import { Box3, Color, Euler, Group, InstancedMesh, type Material, Matrix4, Mesh, type MeshBasicMaterial, Object3D, Triangle, Vector3 } from 'three'
import { Horizon, NIGHT, lightOf } from '../src/components/flight/highway/horizon'
import { Kit } from '../src/components/flight/highway/kit'
import { buildPort } from '../src/components/flight/highway/ports'
import { arrowsOn } from '../src/components/flight/highway/roadMarks'
import { createRoadPath } from '../src/components/flight/highway/roadPath'
import { RoadSections, SECTION, SURFACE } from '../src/components/flight/highway/roadSections'
import { OTHER_ROAD, OWN_ROAD } from '../src/components/flight/highway/roadSurface'
import { hazardBoards } from '../src/components/flight/highway/roadHazards'
import { roadWorks, routeBoards, routeBoardSpots, type RoadWork } from '../src/components/flight/highway/roadWorks'
import { safetyBoards } from '../src/components/flight/highway/safetyBoards'
import { approachPlaces } from '../src/components/flight/highway/stationYard'
import { townsWithTowers, type Part } from '../src/components/flight/highway/skylines'
import { stageScenery } from '../src/components/flight/highway/stages'
import { ROADSIDE, Towers, headroom, sightOf, townBlocks, worldAhead } from '../src/components/flight/highway/towers'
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
type Spot = { x: number; y: number; z: number }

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
  let painted = 0
  let pops = 0
  const solid = new Set<Material>()
  let boards = 0
  const seen = new Set<string>()
  for (const route of routes) {
    const { road } = route
    const path = createRoadPath(route)
    const lanesAt = (s: number): [number, number] => [
      laneCentre(road, outerLane(road, s)) - HALF,
      laneCentre(road, fastLane(road, s)) + HALF,
    ]
    for (const { distance, model, range, approach } of [...roadWorks(kit, route, path), ...routeBoards(kit, route, path, [])] as RoadWork[]) {
      const crossing = road.crossings.find((c) => c.distance === distance)
      const mouth = road.sections.some((s) => s.tunnel && (s.start === distance || s.end === distance))
      if (crossing) bridges++
      else if (mouth) mouths++
      else boards++
      const skins: Material[] = []
      model.traverse((part) => part instanceof Mesh && skins.push(part.material as Material))
      if (!mouth) for (const skin of skins) solid.add(skin)
      else {
        // The air must not colour them, nor may they be there all at once, from ahead or looking back.
        for (const skin of skins) if ((skin as MeshBasicMaterial).fog || solid.has(skin)) painted++
        for (const side of [1, -1]) {
          let before = 0
          for (let away = range; away >= 0; away -= 20) {
            approach?.(away * side)
            for (const skin of skins) if (Math.abs(skin.opacity - before) > 0.03 || (skin.opacity < 1 && !skin.transparent)) pops++
            before = skins[0].opacity
          }
          if (before !== 1) pops++
        }
      }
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
  check(
    mouths > 0 && painted === 0 && pops === 0,
    `road drawing: ${mouths} tunnel mouths come out of the air by letting through what is behind them, a little at a time (${painted}, ${pops})`,
  )
  check(crossingHits === 0, `road drawing: nothing stands in a crossing road's own lanes (${crossingHits} blocked)`)
  check(props === 0, `road drawing: roadside scenery leaves both roads and the berths clear (${props} blocked)`)

  // The keel under a flyover, and a tunnel's roof, are laid with the road.
  const over = routes.find((route) => route.road.crossings.some((c) => c.kind === 'under'))!
  const deepest = over.road.crossings.find((c) => c.kind === 'under')!
  const bored = routes.find((route) => route.road.sections.some((s) => s.tunnel && s.lanes > 1))!
  const bore = bored.road.sections.find((s) => s.tunnel && s.lanes > 1)!
  const laid = (route: FlightRoute, at: number): Object3D => {
    const path = createRoadPath(route)
    const sections = new RoadSections(kit, route, path, { from: 'rock', to: 'rock' }, { from: '#ffffff', to: '#ffffff' }, new Horizon(kit, route, path.shape).sky)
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
  check(struck === 0, `road drawing: traffic passes under a flyover clear of its keel and masts (${struck} blocked)`)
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
    const light = lightOf(route, createRoadPath(route).shape)
    if (light(0) < 0.99 || light(route.length) < 0.99 || light(route.length / 2) > 0.95) moods++
    for (let s = 0; s < route.length; s += 25) if (Math.abs(light(s) - light(s + 25)) > 0.02) jumps++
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
    moods === 0 && jumps === 0,
    `road drawing: the air is brightest at a port, and never jumps (${moods}, ${jumps})`,
  )
  check(unnamed === 0 && crowded === 0, `road drawing: ${names} boards name the road over 60 flights of every route, clear of every other sign (${unnamed}, ${crowded})`)
  check(
    warnings > 1000 && moved === 0 && early / warnings < 0.05 && furthest <= 180,
    `road drawing: no board that only names the road moves another: the last one before each of ${warnings} hazards stands as far off as it says (${moved} moved; ${early} first warnings; stops by up to ${furthest} m)`,
  )

  verifyMarkings(check, kit, routes)
  verifyTowers(check, kit, routes)
  verifyBesideScenery(check, kit, routes)

  const first = planFlight('eden', 'ironreach')
  check(
    first.ok && roadWorks(kit, first.route, createRoadPath(first.route)).length === 0 && arrowsOn(first.route, 0, 1e6).length === 0,
    'road drawing: the first road has none of this',
  )
  kit.dispose()
}

/** The towns beside the road: clear of everything on it and near it, and of the world ahead, on every direction there is. */
function verifyTowers(check: Check, kit: Kit, keepLeft: readonly FlightRoute[]): void {
  const old = planFlight('eden', 'ironreach')
  const routes = old.ok ? [...keepLeft, old.route] : keepLeft
  /** Further off than this the air has all but hidden a tower. */
  const SEEN = 4000
  let near = Infinity
  let stops = 0
  let holes = 0
  let hidden = 0
  let looked = 0
  let thinning = 0
  let empty = Infinity
  let overlaps = 0
  let ports = 0
  let most = 0
  let fewest = 0
  let turnedMost = 0
  let calls = 0
  let blocks = 0
  let outside = 0
  let lone = 0
  let heaviest = 0
  let whole = 0
  let through = 0
  const portsOf = new Map<string, Object3D>()
  for (const route of routes) {
    const { road, length } = route
    const path = createRoadPath(route)
    const { shape } = path
    const towers = new Towers(kit, route, path, new Horizon(kit, route, shape).sky)
    calls = Math.max(calls, towers.group.children.length)
    blocks += towers.blocks.length
    const world = worldAhead(route, path)
    for (const block of towers.blocks) {
      const at = path.offset(block.distance, block.lateral, 0)
      const [cos, sin] = [Math.cos(at.heading), Math.sin(at.heading)]
      const pieces = block.parts.map(extent)
      // Its footprint, arms and all, against the road as it bends past.
      const wide = Math.max(...pieces.map(({ x }) => Math.max(-x[0], x[1])))
      const long = Math.max(...pieces.map(({ z }) => Math.max(-z[0], z[1])))
      if (wide > block.deep / 2 + 1 || long > block.long / 2 + 1) outside++
      // Nothing under any of it, so each end is a tip, with a light: as many below the middle as above.
      const [low, high] = [Math.min(...pieces.map(({ y }) => y[0])), Math.max(...pieces.map(({ y }) => y[1]))]
      const tips = block.parts.filter((part) => part.kind === 'beacon' || part.kind === 'lamp').map((part) => part.at[1] + part.size[1] / 2)
      if (!tips.some((y) => y < low + 6) || !tips.some((y) => y > high - 6)) lone++
      if (low > 0) whole++
      else if (low < -30 && high > 30) through++
      for (const x of [-wide, 0, wide]) {
        for (const z of [-long, 0, long]) {
          const corner = { x: at.x + cos * x - sin * z, z: at.z + sin * x + cos * z }
          for (let s = block.distance - 900; s <= block.distance + 900; s += 60) {
            const p = path.at(s)
            const [dx, dz] = [corner.x - p.x, corner.z - p.z]
            const along = dx * Math.sin(p.heading) - dz * Math.cos(p.heading)
            if (Math.abs(along) > 31) continue
            const lateral = dx * Math.cos(p.heading) + dz * Math.sin(p.heading)
            const edges = [...shape.own(s), ...shape.other(s)]
            near = Math.min(near, Math.max(Math.min(...edges) - lateral, lateral - Math.max(...edges)))
          }
        }
      }
      const [from, to] = [block.distance - block.long / 2, block.distance + block.long / 2]
      const beside = block.lateral * shape.outward > 0
      if (beside && route.exits.some((exit) => to > exit.distance - 100 && from < exit.distance + 2300) && Math.abs(block.lateral) - block.deep / 2 < 235) stops++
      if (road.sections.some((section) => section.tunnel && to > section.start && from < section.end)) holes++
      if (road.crossings.some((crossing) => Math.abs(crossing.distance - block.distance) < 1300)) holes++
      // From the lanes at either side of the road, all the way in.
      for (const part of pieces) {
        const [x, z] = [(part.x[0] + part.x[1]) / 2, (part.z[0] + part.z[1]) / 2]
        const across = Math.max(part.x[1] - part.x[0], part.z[1] - part.z[0])
        const [low, top] = part.y
        const foot = { x: at.x + cos * x - sin * z, y: path.at(block.distance).y, z: at.z + sin * x + cos * z }
        for (let s = Math.max(0, length - 15_000, block.distance - SEEN); s < Math.min(length, block.distance - 60); s += 230) {
          for (const lane of [road.slow, fastLane(road, s)]) {
            looked++
            const eye = path.offset(s, laneCentre(road, lane), 2)
            // Only the middle of a limb along the horizon is kept clear.
            if (world.clear < 1) hidden += Number(top > headroom(sightOf({ ...world, clear: 0.4 }, eye), foot, across))
            else {
              for (const side of [-0.5, 0.5]) {
                for (const up of [low, top]) if (strikes(world, eye, foot, side * across, up)) hidden++
              }
            }
          }
        }
      }
    }
    // A town at each end, and long stretches of nothing on any road of some length.
    const inside = (a: number, b: number) => towers.blocks.filter((block) => Math.min(block.distance, length - block.distance) >= a && Math.min(block.distance, length - block.distance) < b).length
    if (length > 40_000 && !(inside(1400, 4400) > 2 * inside(8000, 11_000))) thinning++
    if (length > 40_000) {
      const stands = [...towers.blocks.map((block) => block.distance), length].filter((s) => s > 0).sort((a, b) => a - b)
      empty = Math.min(empty, Math.max(...stands.slice(1).map((s, i) => s - stands[i])))
    }
    for (const [i, a] of towers.blocks.entries()) {
      for (const b of towers.blocks.slice(i + 1)) {
        if (Math.abs(a.distance - b.distance) < (a.long + b.long) / 2 - 1 && Math.abs(a.lateral - b.lateral) < (a.deep + b.deep) / 2 - 1) overlaps++
      }
    }
    // What is drawn at once, with all of the detail and with little of it.
    const shown = (turned: boolean, thin: boolean) => {
      let count = 0
      for (let s = 0; s <= length; s += 400) {
        towers.update(s, path.at(s), turned, thin)
        const meshes = towers.group.children as InstancedMesh[]
        count = Math.max(count, meshes.reduce((sum, mesh) => sum + mesh.count, 0))
        if (!turned && !thin) heaviest = Math.max(heaviest, meshes.reduce((sum, mesh) => sum + (mesh.count * mesh.geometry.index!.count) / 3, 0))
        if (meshes.some((mesh) => mesh.count > mesh.instanceMatrix.count)) count = Infinity
      }
      return count
    }
    const [ahead, round, thin] = [shown(false, false), shown(true, false), shown(false, true)]
    most = Math.max(most, ahead)
    turnedMost = Math.max(turnedMost, round)
    fewest = Math.max(fewest, thin)
    // Against the port itself, whose yards reach well out from the road.
    if (route.rules !== 'keep-left') continue
    for (const [id, arriving] of [[route.fromId, false], [route.toId, true]] as const) {
      const key = `${id}${arriving}`
      if (!portsOf.has(key)) portsOf.set(key, buildPort(kit, PLANET_MAP[id], arriving, worldLanes(id)).model)
      const model = portsOf.get(key)!
      const slip = laneCentre(road, road.slip)
      for (const block of towers.blocks) {
        const z = (arriving ? length : 0) - block.distance
        if (Math.abs(z) > 1800) continue
        const middle = block.lateral - slip
        ports += solid(model, [middle - block.deep / 2, middle + block.deep / 2], z + block.long / 2, z - block.long / 2)
      }
    }
  }
  check(
    PLANETS.every(({ id }) => townsWithTowers.includes(id)) && thinning === 0 && empty > 4000,
    `road towers: every world has its own, ${blocks} blocks on ${routes.length} roads, thickest by the ports, with at least ${(empty / 1000).toFixed(1)} km of nothing on every long road (${thinning})`,
  )
  check(near >= ROADSIDE - 12, `road towers: none comes within ${Math.floor(near)} m of a lane or a shoulder on either road, however it bends`)
  check(stops === 0 && holes === 0, `road towers: none stands in a service stop, a tunnel or a crossing (${stops}, ${holes})`)
  check(ports === 0 && overlaps === 0, `road towers: none stands in a port, or in another block (${ports}, ${overlaps})`)
  check(hidden === 0, `road towers: none comes before the world ahead, from ${looked} looks at it on the way in (${hidden})`)
  check(outside === 0 && lone === 0, `road towers: every one keeps to its own room and ends in a light above and below (${outside}, ${lone})`)
  check(whole > blocks * 0.05 && through > blocks * 0.4, `road towers: of ${blocks} groups ${whole} hang clear above the road from tip to tip, and the road passes ${through} part way up`)
  check(calls === 7 && most < 3000 && turnedMost < 3800 && fewest < 1000 && heaviest < 48_000, `road towers: ${calls} draw calls, ${most} pieces and ${heaviest} triangles at the most looking ahead, ${turnedMost} looking about and ${fewest} with low detail`)
}

/** How far one piece of a station reaches each way, leaning and turned as it is. */
function extent(part: Part): Record<'x' | 'y' | 'z', [number, number]> {
  const turned = new Euler(part.lean?.[1] ?? 0, part.turn ?? 0, part.lean?.[0] ?? 0, 'YXZ')
  const box = new Box3()
  const corners = part.shape === 'box' ? [[-0.5, -0.5], [-0.5, 0.5], [0.5, -0.5], [0.5, 0.5]] : Array.from({ length: 16 }, (_, i) => [Math.sin((i * Math.PI) / 8) / 2, Math.cos((i * Math.PI) / 8) / 2])
  for (const [x, z] of corners) {
    for (const y of [0, 1]) {
      const wide = y === 1 ? (part.taper ?? 1) : 1
      box.expandByPoint(new Vector3(x * part.size[0] * wide, y * part.size[1], z * part.size[2] * wide).applyEuler(turned))
    }
  }
  const [x, y, z] = part.at
  return { x: [x + box.min.x, x + box.max.x], y: [y + box.min.y, y + box.max.y], z: [z + box.min.z, z + box.max.z] }
}

/** Whether a look past a point on something, so far to its side and so high up it, ends on the world. */
function strikes(world: { at: Vector3; radius: number }, eye: Spot, foot: Spot, side: number, up: number): boolean {
  const flat = Math.hypot(foot.x - eye.x, foot.z - eye.z)
  const x = foot.x - eye.x - ((foot.z - eye.z) / flat) * side
  const y = foot.y + up - eye.y
  const z = foot.z - eye.z + ((foot.x - eye.x) / flat) * side
  const [wx, wy, wz] = [world.at.x - eye.x, world.at.y - eye.y, world.at.z - eye.z]
  // How near the look passes to the middle of it.
  return Math.hypot(y * wz - z * wy, z * wx - x * wz, x * wy - y * wx) / Math.hypot(x, y, z) < world.radius
}

/** Triangles of a port's solid parts inside an upright box, whatever its height. Sheets of light do not count. */
function solid(model: Object3D, across: [number, number], from: number, to: number): number {
  let hits = 0
  for (const part of model.children) {
    if (part instanceof Mesh && !(part.material as { transparent?: boolean }).transparent) hits += blocked(part, across, [-900, 1200], from, to)
  }
  return hits
}

/**
 * The road's surface draws its own lines, from what each point of the ribbon
 * says of itself. They must be the lines the lanes are really between.
 */
function verifyMarkings(check: Check, kit: Kit, routes: FlightRoute[]): void {
  const old = planFlight('eden', 'ironreach', 'v7')
  let looked = 0
  let wrong = 0
  let lamps = 0
  for (const route of old.ok ? [...routes, old.route] : routes) {
    const path = createRoadPath(route)
    const { shape } = path
    const sections = new RoadSections(kit, route, path, { from: 'none', to: 'none' }, { from: '#ffffff', to: '#ffffff' }, new Horizon(kit, route, shape).sky)
    for (let at = 0; at < route.length; at += SECTION * 9) {
      sections.update(at, path.at(at), true)
      for (const { index, ribbon } of sections['sections']) {
        const [ground, bounds, lamplight] = ['ground', 'bounds', 'lamplight'].map((name) => ribbon.getAttribute(name))
        for (let v = 0; v < ground.count; v += 2) {
          const kind = ground.getX(v)
          if (kind !== OWN_ROAD && kind !== OTHER_ROAD) continue
          const s = index * SECTION + ground.getZ(v)
          const [left, right, from, last] = [bounds.getX(v), bounds.getY(v), bounds.getZ(v), bounds.getW(v)]
          const drawn: number[] = []
          for (let line = from + Math.ceil((left + 18 - from) / 30 - 1e-4) * 30; line <= Math.min(last, right - 18) + 1e-3; line += 30) drawn.push(line)
          const meant = (kind === OWN_ROAD ? shape.lines(s) : shape.otherLines(s)).toSorted((a, b) => a - b)
          // Within a metre of where a lane begins or ends, either answer is right.
          const near = [...drawn, ...meant].some((line) => Math.min(Math.abs(line - left - 18), Math.abs(right - 18 - line)) < 1)
          looked++
          if (!near && (drawn.length !== meant.length || drawn.some((line, i) => Math.abs(line - meant[i]) > 0.05))) wrong++
          if (kind === OWN_ROAD && (lamplight.getX(v) === 40) !== shape.section(s).tunnel) lamps++
        }
      }
    }
  }
  check(looked > 50_000 && wrong === 0, `road surface: the lines painted are the lines between lanes, on both roads, at ${looked} places (${wrong} wrong)`)
  check(lamps === 0, `road surface: tunnel lamps shine in tunnels and nowhere else (${lamps})`)
}

/** The towers against the scenery of the open road, as both are built and turned, on the new roads and the old. */
function verifyBesideScenery(check: Check, kit: Kit, keepLeft: readonly FlightRoute[]): void {
  const old = keepLeft.flatMap(({ fromId, toId }) => {
    const plan = planFlight(fromId, toId)
    return plan.ok ? [plan.route] : []
  })
  let pairs = 0
  let struck = 0
  for (const route of [...keepLeft, ...old]) {
    const path = createRoadPath(route)
    const scenery = stageScenery(kit, route).filter(({ range }) => range < 10_000)
    for (const block of townBlocks(route, path)) {
      const at = path.offset(block.distance, block.lateral, 0)
      for (const { distance, model } of scenery) {
        if (Math.abs(distance - block.distance) > 1200 + block.long / 2) continue
        pairs++
        const there = path.at(distance)
        const stood = new Group().add(model)
        stood.position.set(there.x - at.x, there.y - at.y, there.z - at.z)
        stood.rotation.set(there.pitch, -there.heading, 0, 'YXZ')
        const turned = new Group().add(stood)
        turned.rotation.y = at.heading
        struck += blocked(turned, [-block.deep / 2, block.deep / 2], [-900, 1200], block.long / 2, -block.long / 2)
      }
    }
  }
  check(pairs > 100 && struck === 0, `road towers: none touches the scenery of the open road, of ${pairs} near some on ${keepLeft.length + old.length} roads (${struck})`)
}
