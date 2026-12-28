/**
 * Checks for the 3D highway that need no browser: the shape of the road, and
 * that nothing a port is built of stands where the ship or its camera flies.
 * Run as part of `npm run verify`.
 */
import { DoubleSide, Group, Mesh, Raycaster, Vector3, type Material } from 'three'
import { buildPort } from '../src/components/flight/highway/ports'
import { worldsWithLooks } from '../src/components/flight/highway/worlds'
import { STAGE_PROPS } from '../src/components/flight/highway/stages'
import { Kit } from '../src/components/flight/highway/kit'
import { createRoadPath, type RoadPoint } from '../src/components/flight/highway/roadPath'
import { ONCOMING_LATERAL } from '../src/components/flight/highway/roadShape'
import { PLANETS, PLANET_MAP } from '../src/data/gameData'
import { planFlight, type FlightRoute } from '../src/flight'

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
  for (const { id } of PLANETS) {
    for (const arriving of [true, false]) {
      const port = new Group()
      port.add(buildPort(kit, PLANET_MAP[id], arriving).model)
      port.traverse((part) => {
        if (part instanceof Mesh) (part.material as Material).side = DoubleSide
      })
      port.updateMatrixWorld(true)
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
        let hits = 0
        for (let x = left; x <= right; x += 3) {
          for (let y = low; y <= high; y += 1.5) {
            const ray = new Raycaster(new Vector3(x, y, from), new Vector3(0, 0, -1), 0, from - to)
            if (ray.intersectObject(port, true).length > 0) hits++
          }
        }
        check(hits === 0, `highway: ${id}, ${arriving ? 'arriving' : 'leaving'}: ${way} clear (${hits} blocked)`)
      }
    }
  }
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
