/**
 * Checks for the 3D highway that need no browser: the shape of the road, and
 * that nothing a port is built of stands where the ship or its camera flies.
 * Run as part of `npm run verify`.
 */
import { DoubleSide, Group, InstancedMesh, Matrix4, Mesh, Ray, Raycaster, Vector3, type BufferGeometry, type Material } from 'three'
import { BAY, doorsOpen } from '../src/components/flight/highway/bay'
import { buildPort } from '../src/components/flight/highway/ports'
import { worldsWithLooks } from '../src/components/flight/highway/worlds'
import { STAGE_PROPS } from '../src/components/flight/highway/stages'
import { Kit } from '../src/components/flight/highway/kit'
import { createRoadPath, type RoadPoint } from '../src/components/flight/highway/roadPath'
import { ONCOMING_LATERAL } from '../src/components/flight/highway/roadShape'
import { PLANETS, PLANET_MAP } from '../src/data/gameData'
import { planFlight, standardMsAtDistance, type FlightRoute } from '../src/flight'

type Check = (cond: boolean, label: string) => void

const gap = (a: RoadPoint, b: RoadPoint) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)

function routeOf(from: string, to: string): FlightRoute {
  const plan = planFlight(from, to)
  if (!plan.ok) throw new Error(plan.reason)
  return plan.route
}

export function verifyHighway(check: Check): void {
  let smooth = true
  let straight = true
  let shared = true
  for (const from of PLANETS) {
    for (const to of PLANETS) {
      if (from.id === to.id) continue
      const route = routeOf(from.id, to.id)
      const path = createRoadPath(route)
      const back = createRoadPath(routeOf(to.id, from.id))
      for (let s = -100; s < route.length + 100; s += 25) {
        const step = gap(path.at(s), path.at(s + 25))
        // Evenly spaced points, and no bend tighter than a 700 m circle.
        if (Math.abs(step - 25) > 0.05 || Math.abs(path.bend(s)) > 1 / 700) smooth = false
      }
      for (const s of [0, 600, 1290, route.length - 1290, route.length]) {
        if (Math.abs(path.at(s).heading) > 1e-9 || Math.abs(path.at(s).pitch) > 1e-9) straight = false
      }
      // The same stretch of road turns the same way by the same amount from
      // either end. Roads of slightly different length would show here.
      const middle = path.length / 2
      if (Math.abs(path.at(middle + 700).heading - back.at(middle - 700).heading) > 1e-3) shared = false
    }
  }
  check(smooth, 'highway: every road is continuous, with no tight bends')
  check(straight, 'highway: every road is straight and level for its first and last 1,290 m')
  check(shared, 'highway: both directions fly the same bends')

  const route = routeOf('eden', 'ironreach')
  const path = createRoadPath(route)
  const wide = (s: number) => path.edges(s).map(Math.round).join()
  check(
    route.segments.every(({ start, end, laneCentres }) => {
      const [left, right] = path.edges((start + end) / 2)
      return left <= laneCentres[0] - 15 && right >= laneCentres[laneCentres.length - 1] + 15
    }) && wide(-200) === '-45,45' && wide(route.length + 200) === '-45,45',
    'highway: every lane has road under it, and the through lanes run on past both ports',
  )
  let step = 0
  for (let s = -300; s < route.length + 300; s++) {
    step = Math.max(step, ...path.edges(s + 1).map((edge, i) => Math.abs(edge - path.edges(s)[i])))
  }
  check(step < 4, `highway: the road widens and narrows without a step (${step.toFixed(1)} m per metre at most)`)

  check(
    PLANETS.every(({ id }) => worldsWithLooks.includes(id)),
    'highway: every world has a port of its own',
  )

  // Kit draws its textures on a canvas. Only the shapes matter here.
  Object.assign(globalThis, { document: { createElement: () => ({ getContext: () => null }) } })
  const kit = new Kit()
  const at = new Vector3()
  let [shut, stood] = [0, 0]
  let [hidden, housed] = [true, true]
  for (const { id } of PLANETS) {
    for (const arriving of [true, false]) {
      const port = new Group()
      const { model, life } = buildPort(kit, PLANET_MAP[id], arriving)
      port.add(model)
      stood = Math.max(stood, shown(port))
      hidden &&= !life.near(5000)
      const afar = shown(port)
      shut = Math.max(shut, afar)
      life.near(0)
      life.group.visible = false
      life.update(0, false)
      // The doors count for a few by themselves; the plainest inside there is takes 5,000.
      housed &&= shown(port) > afar + 4000
      life.group.visible = true
      life.update(0, true)
      port.traverse((part) => {
        if (part instanceof Mesh) (part.material as Material).side = DoubleSide
      })
      port.updateMatrixWorld(true)
      const solid = triangles(port)
      // -z is down the road and x is measured from the slip. An arriving ship
      // comes from +z and stops at 0 with its camera behind it. A leaving one
      // starts at 0. Everyone else goes straight past.
      const slip = 60
      const ways: [string, number, number, number, number, number, number][] = [
        ['ship and its camera', -12, 12, -2.5, 14, arriving ? 1300 : 46, arriving ? -10 : -1300],
        ['through lanes', -45 - slip, 43 - slip, -3, 24, 1300, -1300],
        ['oncoming road', ONCOMING_LATERAL - 45 - slip, ONCOMING_LATERAL + 45 - slip, 5, 32, 1300, -1300],
      ]
      if (arriving) ways.push(['apron', 80 - slip, 104 - slip, -3, 22, 400, -61])
      for (const [way, left, right, low, high, from, to] of ways) {
        // Only what reaches into this way at all: a port is tens of thousands of triangles.
        const near = solid.filter((t) => {
          const [xs, ys, zs] = [t.map((p) => p.x), t.map((p) => p.y), t.map((p) => p.z)]
          return Math.max(...xs) >= left && Math.min(...xs) <= right && Math.max(...ys) >= low && Math.min(...ys) <= high && Math.max(...zs) >= to && Math.min(...zs) <= from
        })
        let hits = 0
        for (let x = left; x <= right; x += 1) {
          for (let y = low; y <= high; y += 1) {
            const ray = new Ray(new Vector3(x, y, from), new Vector3(0, 0, -1))
            if (near.some(([a, b, c]) => (ray.intersectTriangle(a, b, c, false, at)?.z ?? -Infinity) >= to)) hits++
          }
        }
        check(hits === 0, `highway: ${id}, ${arriving ? 'arriving' : 'leaving'}: ${way} clear (${hits} blocked)`)
      }
      // The same way in with the doors shut, and what shuts it off beyond the berth.
      const meets = (from: number, to: number) =>
        [-10, 0, 10].every((x) => [0, 6, 13].every((y) => new Raycaster(new Vector3(x, y, from), new Vector3(0, 0, Math.sign(to - from)), 0, Math.abs(to - from)).intersectObject(port, true).length > 0))
      const way = arriving ? 1 : -1
      check(meets(0, way * (BAY.end - 4)), `highway: ${id}, ${arriving ? 'arriving' : 'leaving'}: the bay is closed behind the berth`)
      check([-1, 1].every((side) => new Raycaster(new Vector3(0, 12, way * 40), new Vector3(side, 0, 0), 0, 17).intersectObject(port, true).length > 0), `highway: ${id}, ${arriving ? 'arriving' : 'leaving'}: the bay has walls`)
      life.update(0, false, arriving ? -2000 : 0, false)
      port.updateMatrixWorld(true)
      check(meets(way * 200, way * 60), `highway: ${id}, ${arriving ? 'arriving' : 'leaving'}: its doors shut it off`)
    }
  }
  check(hidden && shut < 30_000 && stood < 46_000, `highway: no port takes more than ${shut} triangles from afar, or ${stood} in its bay`)
  check(housed, 'highway: a ship standing in its bay has the inside of it all round, from the first moment')
  verifyDoors(check)
  for (const [kind, prop] of Object.entries(STAGE_PROPS)) {
    const parts = new Group()
    prop.build(kit, parts)
    parts.traverse((part) => {
      if (part instanceof Mesh) (part.material as Material).side = DoubleSide
    })
    parts.updateMatrixWorld(true)
    let hits = 0
    for (const [left, right, low, high] of [[-45, 220, -3, 40], [ONCOMING_LATERAL - 45, ONCOMING_LATERAL + 45, 5, 48]]) {
      for (let x = left; x <= right; x += 5) {
        for (let y = low; y <= high; y += 3) {
          if (new Raycaster(new Vector3(x, y, 3000), new Vector3(0, 0, -1), 0, 6000).intersectObject(parts, true).length > 0) hits++
        }
      }
    }
    check(hits === 0, `highway: a ${kind} stretch leaves both roads and the exits clear (${hits} blocked)`)
  }
  kit.dispose()
}

/** How many triangles are on show. */
function shown(model: Group): number {
  let count = 0
  model.traverseVisible((part) => {
    if (part instanceof Mesh) count += (((part.geometry as BufferGeometry).index ?? (part.geometry as BufferGeometry).getAttribute('position')).count / 3) * (part instanceof InstancedMesh ? part.count : 1)
  })
  return count
}

/** Every triangle that is on show, where it stands. */
function triangles(model: Group): Vector3[][] {
  const all: Vector3[][] = []
  const copy = new Matrix4()
  model.traverseVisible((part) => {
    if (!(part instanceof Mesh)) return
    const copies = part instanceof InstancedMesh ? Array.from({ length: part.count }, (_, i) => (part.getMatrixAt(i, copy), copy.clone().premultiply(part.matrixWorld))) : [part.matrixWorld]
    const points = (part.geometry as BufferGeometry).getAttribute('position')
    const index = (part.geometry as BufferGeometry).index
    for (const place of copies) {
      const corner = (i: number) => new Vector3().fromBufferAttribute(points, index ? index.getX(i) : i).applyMatrix4(place)
      for (let i = 0; i + 2 < (index?.count ?? points.count); i += 3) all.push([corner(i), corner(i + 1), corner(i + 2)])
    }
  })
  return all
}

/** The doors are out of the way well before the ship is, and nobody else drives through the walls. */
function verifyDoors(check: Check): void {
  const from = PLANETS[0].id
  for (const rules of ['v7', 'keep-left'] as const) {
    const plan = planFlight(from, PLANETS[1].id, rules)
    if (!plan.ok) throw new Error(plan.reason)
    const { route } = plan
    check(doorsOpen(true, -700, 0, false) === 0 && doorsOpen(true, -BAY.mouth - 200, 0, false) === 1, `highway: ${rules}: the doors open while the ship is on its way in, 200 m before it is there`)
    const noseOut = standardMsAtDistance(route, BAY.mouth - 40)
    check(doorsOpen(false, 0, 0, false) === 0 && doorsOpen(false, BAY.mouth - 40, noseOut, false) === 1, `highway: ${rules}: and are up before a ship leaving reaches them`)
    check(doorsOpen(true, -5000, 0, true) === 1 && doorsOpen(false, 0, 0, true) === 1, `highway: ${rules}: with less motion they stand open`)
  }
}
