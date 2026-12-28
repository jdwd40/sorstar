/**
 * Checks for the other vehicles in the 3D highway that need no browser: each is
 * drawn where the simulation has it, fits its lane, and is freed with the view.
 * Run as part of `npm run verify`.
 */
import { Box3, InstancedMesh, Matrix4, Object3D, Vector3 } from 'three'
import { Roadside, buildStation, roadsideLaterals } from '../src/components/flight/highway/roadside'
import { roadShape } from '../src/components/flight/highway/roadShape'
import { Kit } from '../src/components/flight/highway/kit'
import { createRoadPath } from '../src/components/flight/highway/roadPath'
import { stationsOn } from '../src/services/stationService'
import { FLEET_CAPACITY, Fleet, VEHICLE_SIZE, type Place } from '../src/components/flight/highway/vehicles'
import {
  LANE_WIDTH,
  SHIP_HALF_WIDTH,
  VEHICLE_KINDS,
  createFlight,
  placePatrols,
  planFlight,
  readFlight,
  type RoadRules,
  type TrafficVehicle,
  type VehicleKind,
} from '../src/flight'

type Check = (cond: boolean, label: string) => void

const KINDS = Object.keys(VEHICLE_KINDS) as VehicleKind[]

const vehicle = (kind: VehicleKind, id: number, distance: number, lateral: number, opposing = false): TrafficVehicle => ({
  id,
  kind,
  distance,
  lateral,
  lane: opposing ? null : 1,
  speed: opposing ? -200 : 180,
  length: VEHICLE_KINDS[kind].length,
  opposing,
  braking: false,
})

export function verifyRoadUsers(check: Check): void {
  Object.assign(globalThis, { document: { createElement: () => ({ getContext: () => null }) } })
  const placed: { distance: number; lateral: number; oncoming: boolean }[] = []
  // A straight road down -z, the oncoming one centred 130 m to the left.
  const place: Place = (object: Object3D, distance, lateral, height, way = 'on') => {
    const oncoming = way === 'back'
    placed.push({ distance, lateral, oncoming })
    object.position.set(lateral, height, -distance)
    object.rotation.set(0, oncoming ? Math.PI : 0, 0)
  }
  const first = planFlight('eden', 'ironreach')
  if (!first.ok) return check(false, first.reason)
  const fleet = new Fleet(roadShape(first.route))
  const meshes = fleet.group.children as InstancedMesh[]
  const far = new Vector3(0, 500, 0)

  let fits = true
  for (const kind of KINDS) {
    fleet.update([vehicle(kind, 1, 0, 0)], far, place)
    const box = new Box3()
    for (const mesh of meshes) {
      if (mesh.count === 0) continue
      mesh.geometry.computeBoundingBox()
      box.union(mesh.geometry.boundingBox!)
    }
    const { width, height } = VEHICLE_SIZE[kind]
    const half = VEHICLE_KINDS[kind].length / 2
    if (
      Math.max(box.max.x, -box.min.x) > width / 2 + 0.01 ||
      Math.max(box.max.y, -box.min.y) > height + 0.01 ||
      Math.max(box.max.z, -box.min.z) > half + 0.51 ||
      box.max.z - box.min.z < half * 1.8 ||
      width >= LANE_WIDTH
    ) {
      fits = false
      console.log(`  ${kind}`, box.min, box.max)
    }
  }
  check(fits, 'road users: every model fills its simulated length and stays within its lane')

  placed.length = 0
  fleet.update(
    [vehicle('bulk', 1, 900, 30), vehicle('liner', 2, 800, -150, true), vehicle('liner', 3, 700, -210, true)],
    far,
    place,
  )
  check(
    placed[0].distance === 900 && placed[0].lateral === 30 && !placed[0].oncoming,
    'road users: a vehicle is drawn exactly where the simulation has it',
  )
  check(
    placed[1].oncoming && placed[1].lateral === -100 && placed[2].lateral === -160 && placed[2].distance === 700,
    'road users: oncoming lanes keep their order on the drawn road',
  )

  const at = new Matrix4()
  const bulk = vehicle('bulk', 1, 100, 0)
  fleet.update([bulk], new Vector3(0, 8, -100), place)
  check(fleet.drawn('bulk') === 0, 'road users: a vehicle the camera is inside is left out')
  fleet.update([bulk], new Vector3(0, 40, -100), place)
  check(fleet.drawn('bulk') === 1, 'road users: ... and drawn again once it is clear')
  meshes.find((mesh) => mesh.count === 1)!.getMatrixAt(0, at)
  check(at.elements[14] === -100, 'road users: the instance sits at the vehicle')

  const braking = () => meshes[meshes.length - 1].count
  fleet.update([bulk], far, place)
  const quiet = braking()
  fleet.update([{ ...bulk, braking: true }], far, place)
  check(quiet === 0 && braking() === 1, 'road users: a slowing vehicle shows a brake light')

  const crowd = Array.from({ length: FLEET_CAPACITY + 20 }, (_, i) => vehicle('courier', i, i * 40, 0))
  fleet.update(crowd, far, place)
  check(fleet.drawn('courier') === FLEET_CAPACITY, 'road users: instances are capped')
  fleet.update([], far, place)
  check(meshes.every((mesh) => mesh.count === 0), 'road users: an empty road draws nothing')

  const owned = new Set<{ addEventListener(type: 'dispose', listener: () => void): void }>()
  for (const mesh of meshes) {
    owned.add(mesh as never)
    owned.add(mesh.geometry as never)
    owned.add(mesh.material as never)
  }
  let freed = 0
  for (const resource of owned) resource.addEventListener('dispose', () => freed++)
  const parent = new Object3D()
  parent.add(fleet.group)
  fleet.dispose()
  check(freed === owned.size && parent.children.length === 0, `road users: everything is freed (${freed} of ${owned.size})`)

  verifyRoadside(check, place, placed, 'v7')
  verifyRoadside(check, place, placed, 'keep-left')
}

function verifyRoadside(check: Check, place: Place, placed: { distance: number; lateral: number }[], rules: RoadRules): void {
  const plan = planFlight('eden', 'ironreach', rules)
  if (!plan.ok) return check(false, plan.reason)
  const { route } = plan
  const on = `road users (${rules})`
  const beside = roadsideLaterals(route)
  check(
    [beside.post, beside.berth, beside.sign].every((lateral) => lateral * route.road.outward > 0) &&
      (rules === 'keep-left' || (beside.post === 82 && beside.berth === 120 && beside.sign === 68)),
    `${on}: patrols, stops and their signs are on the side ships pull over to`,
  )
  const stations = stationsOn(route)
  const patrols = placePatrols(route, 3)
  const side = new Roadside(route, patrols, stations, createRoadPath(route))
  const start = readFlight(route, createFlight(route))
  const far = new Vector3(0, 500, 0)

  placed.length = 0
  side.update({ ...start, distance: stations[0].berthDistance }, far, place)
  check(
    placed.some((p) => p.distance === stations[0].berthDistance && p.lateral === beside.berth) &&
      // A keep-left road's boards give way to its other gantries, never by much and never past the exit.
      placed.some((p) => p.distance <= stations[0].exit.signDistance && p.distance > stations[0].exit.signDistance - (rules === 'v7' ? 1 : 600)),
    `${on}: the service stop and its sign stand where the rules have them`,
  )
  side.update({ ...start, distance: patrols[0]?.distance ?? 0 }, far, place)
  check(
    patrols.every((patrol) =>
      Math.abs(patrol.distance - patrols[0].distance) >= 3200 ||
      placed.some((p) => p.distance === patrol.distance && p.lateral === beside.post),
    ),
    `${on}: patrols hold station beyond the shoulder`,
  )

  // Nothing of the stop reaches into the berth or the camera behind and above it.
  const kit = new Kit()
  const station = buildStation(kit, stations[0].services)
  station.updateMatrixWorld(true)
  const room = new Box3(new Vector3(-SHIP_HALF_WIDTH, -6, -25), new Vector3(SHIP_HALF_WIDTH, 20, 50))
  const blocked = station.children.some((mesh) => {
    const points = (mesh as InstancedMesh).geometry.getAttribute('position')
    const at = new Vector3()
    for (let i = 0; i < points.count; i++) if (room.containsPoint(at.fromBufferAttribute(points, i))) return true
    return false
  })
  check(!blocked, `${on}: the berth and its camera are clear of the stop`)
  kit.dispose()
  side.dispose()
  check(side.group.children.length === 0, `${on}: patrols and stops leave with the view`)
}
