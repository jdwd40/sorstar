/**
 * Checks for how a service stop on a keep-left road (#48) is laid out and
 * drawn, that need no browser: the ship's way in and out, the live lanes and
 * every ship parked there stay clear of each other and of the buildings, and
 * the boards say what the pump charges.
 */
import { Box3, InstancedMesh, Mesh, Vector3 } from 'three'
import { Kit } from '../src/components/flight/highway/kit'
import { createRoadPath } from '../src/components/flight/highway/roadPath'
import { StationYard } from '../src/components/flight/highway/stationYard'
import { approachSigns, berthLateral, crewAt, structuresAt, yardVehicles, yardsNear } from '../src/components/flight/yard'
import { PLANETS } from '../src/data/gameData'
import {
  LARGEST_HULL,
  MERGE_LENGTH,
  SLIP_LENGTH,
  VEHICLE_MODELS,
  laneCentre,
  outerLane,
  planFlight,
  slipLateral,
  type FlightRoute,
  type TrafficVehicle,
} from '../src/flight'
import { depotPrice } from '../src/services/fuelService'
import { stationsOn, type Station } from '../src/services/stationService'
import { fmtPrice } from '../src/utils/format'

type Check = (cond: boolean, label: string) => void

/** A rectangle on the ground: along the road, then across it. */
type Ground = [number, number, number, number]
const over = (a: Ground, b: Ground): boolean => a[0] < b[1] && b[0] < a[1] && a[2] < b[3] && b[2] < a[3]
const hulls = (v: TrafficVehicle): Ground[] =>
  (v.units ?? [{ ...VEHICLE_MODELS[v.model!].body, offset: 0, lateral: v.lateral }]).map((u) => [
    v.distance + u.offset - u.length / 2, v.distance + u.offset + u.length / 2, u.lateral - u.width / 2, u.lateral + u.width / 2,
  ])

export function verifyYards(check: Check): void {
  Object.assign(globalThis, { document: { createElement: () => ({ getContext: () => null }) } })
  const stops: [FlightRoute, Station][] = []
  for (const from of PLANETS) for (const to of PLANETS) {
    const plan = from.id === to.id ? null : planFlight(from.id, to.id, 'keep-left')
    if (plan?.ok) for (const station of stationsOn(plan.route)) stops.push([plan.route, station])
  }
  const half = LARGEST_HULL.width / 2
  let struck = 0
  let touching = 0
  let popped = 0
  let wrongPrice = 0
  let late = 0
  let built = 0
  let parts = 0
  let seen = 0
  const kit = new Kit()
  for (const [route, station] of stops) {
    const { outward } = route.road
    const berth = berthLateral(route)
    const rest = station.berthDistance
    /** The ship's own way: the slip in, the berth, the slip out, and the live lanes beside them. */
    const way: Ground[] = []
    for (let d = rest - SLIP_LENGTH; d <= rest + MERGE_LENGTH; d += 10) {
      const at = slipLateral(route, 'service', rest, d, d > rest)
      const slow = laneCentre(route.road, outerLane(route.road, d))
      const inner = slow - outward * 15
      const outer = Math.abs(at - inner) > 15 + half ? at + outward * half : slow + outward * 15
      way.push([d - 5, d + 5, Math.min(inner, outer), Math.max(inner, outer)])
    }
    const buildings = structuresAt(station).filter((s) => s.kind !== 'canopy' && s.kind !== 'portal').map((s): Ground => {
      const lateral = berth + outward * s.out
      return [rest + s.along - s.length / 2, rest + s.along + s.length / 2, lateral - s.width / 2, lateral + s.width / 2]
    })
    const portals = structuresAt(station).filter((s) => s.kind === 'portal').map((s) => [rest + s.along - s.length / 2, rest + s.along + s.length / 2])
    if (buildings.some((b) => way.some((w) => over(b, w)))) struck++
    let before: TrafficVehicle | null = null
    for (let ms = 0; ms < 176_000; ms += 500) {
      const there = yardVehicles(route, station, ms)
      seen = Math.max(seen, there.length)
      const grounds = there.map(hulls)
      grounds.forEach((mine, i) => {
        if (mine.some((m) => way.some((w) => over(m, w)) || buildings.some((b) => over(m, b)))) touching++
        grounds.slice(i + 1).forEach((other) => { if (mine.some((m) => other.some((o) => over(m, o)))) touching++ })
      })
      // Whoever comes next does so out of sight, inside a ramp.
      const caller = there[0]
      if (before && (before.model !== caller.model || Math.abs(before.distance - caller.distance) > 60)) {
        for (const v of [before, caller]) {
          if (!portals.some(([a, b]) => v.distance - v.length / 2 > a - 1 && v.distance + v.length / 2 < b + 1)) popped++
        }
      }
      before = caller
    }
    const signs = approachSigns(route, station)
    if (signs.length === 0 || signs.some((s) => s.price !== fmtPrice(depotPrice(route, station)))) wrongPrice++
    if (signs.some((s) => station.exit.distance - s.distance < 900)) late++

    // One of each world's stops is enough to look at in 3D: they are all built from the same plan.
    if (built > 12 && stops.length > 12) continue
    built++
    const yard = new StationYard(kit, route, station, createRoadPath(route))
    const berthRoom = new Box3(new Vector3(-half, -6, -LARGEST_HULL.length / 2), new Vector3(half, 22, LARGEST_HULL.length / 2 + 10))
    // From the yard's side of the road to the far side of it, above the road.
    const lanes = new Box3(new Vector3(outward < 0 ? 77 : -400, -3, -1e6), new Vector3(outward < 0 ? 400 : -77, 25, 1e6))
    const point = new Vector3()
    yard.parts.forEach(({ model, distance, lateral }) => {
      const isYard = distance === rest && lateral === berth
      model.updateMatrixWorld(true)
      model.traverse((part) => {
        if (!(part instanceof Mesh) || part instanceof InstancedMesh) return
        parts++
        const at = part.geometry.getAttribute('position')
        for (let i = 0; i < at.count; i++) {
          point.fromBufferAttribute(at, i).applyMatrix4(part.matrixWorld)
          if (isYard && (berthRoom.containsPoint(point) || lanes.containsPoint(point))) struck++
          if (!isYard && point.y > -3 && point.y < 25 && Math.abs(point.x) < half) struck++
        }
      })
    })
  }
  kit.dispose()
  check(stops.length > 30 && struck === 0, `yards: ${stops.length} stops leave the slip road, the berth and the lanes clear for the largest hull (${struck} in the way)`)
  check(touching === 0 && seen === 5, `yards: ships and trailers parked or moving there never touch each other, a building or the ship's way (${touching})`)
  check(popped === 0, 'yards: whoever calls at the pumps comes and goes under cover, never out of nothing')
  check(wrongPrice === 0 && late === 0, 'yards: the boards give the price the pump charges, at least 900 m before the exit')
  const [route, station] = stops[0]
  const same = JSON.stringify(yardVehicles(route, station, 61_500)) === JSON.stringify(yardVehicles(route, station, 61_500))
  const needs = structuresAt({ services: ['fuel'] }).some((s) => s.kind === 'garage' || s.kind === 'shop')
  check(same && !needs && crewAt({ services: ['fuel'] }, 0).length === 0, 'yards: the same moment shows the same yard, with a building only for what is sold there')
  const old = planFlight(route.fromId, route.toId)
  check(old.ok && yardsNear(old.route, { distance: station.berthDistance, elapsedMs: 0 }).length === 0, 'yards: stops on the first roads are as they were')
}
