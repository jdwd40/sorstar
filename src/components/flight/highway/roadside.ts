import { BoxGeometry, Group, InstancedMesh, Mesh, MeshBasicMaterial, Object3D, PlaneGeometry, Vector3 } from 'three'
import {
  BERTH_OFFSET,
  MERGE_LENGTH,
  SHOULDER_OFFSET,
  SLIP_LENGTH,
  laneCentre,
  slipLateral,
  type FlightReadout,
  type FlightRoute,
  type Patrol,
} from '../../../flight'
import type { Station } from '../../../services/stationService'
import { DARK, Girders } from './girders'
import { Kit } from './kit'
import type { RoadPath } from './roadPath'
import { StationYard } from './stationYard'
import type { Place } from './vehicles'

/**
 * Space Patrol and the service stops. All of it comes from the same route and
 * patrols the rules use. It is scenery: the instruments say it all in words.
 * Speed limit gantries are not here; the road already has one for every limit.
 */

/** Further off than this, a thing is lost in the haze. */
const RANGE = 3200
/** A patrol sits outside the shoulder it stops ships on, and its escort behind them. */
const POST_OFFSET = SHOULDER_OFFSET + 16
export const ESCORT_BEHIND = 70
const SIGN_OFFSET = 38
/** Laterals of the things beside the road: so far outside its slow lane, on whichever side that is. */
export function roadsideLaterals({ road }: FlightRoute): { post: number; berth: number; sign: number } {
  const beside = (offset: number) => laneCentre(road, road.slow) + road.outward * offset
  // A visiting ship rests in the middle of the berth.
  return { post: beside(POST_OFFSET), berth: beside(BERTH_OFFSET), sign: beside(SIGN_OFFSET) }
}
/** Lamps down each side of a slip road, this far apart, and this far out from its middle. */
const LAMP_GAP = 50
const LAMP_SIDE = 14

interface Spot {
  model: Object3D
  distance: number
  lateral: number
}

function cruiser(kit: Kit): Group {
  const parts = new Group()
  const white = kit.paint('#f8fafc')
  const nose = kit.add(parts, kit.cone, white, [0, 0, -7], [3, 8, 1.8])
  nose.rotation.x = -Math.PI / 2
  kit.add(parts, kit.box, white, [0, 0, 2], [6, 3, 10])
  kit.add(parts, kit.box, kit.paint('#0ea5e9'), [0, -0.2, 3], [11, 0.6, 5])
  kit.add(parts, kit.box, kit.light('#ef4444'), [-1.6, 2.1, 1], [2.4, 1.2, 2])
  kit.add(parts, kit.box, kit.light('#3b82f6'), [1.6, 2.1, 1], [2.4, 1.2, 2])
  for (const x of [-2, 2]) kit.add(parts, kit.box, kit.light('#67e8f9'), [x, 0, 7.2], [1.6, 1.6, 0.6])
  return kit.bake(parts)
}

/**
 * The stop, built round a ship resting at the origin: an open cradle under it,
 * then ahead and on the far side from the road the garage's hangar and beyond it
 * the depot's tanks, all of it hung from one spine. Nothing is above the ship or
 * behind it, where the camera sits.
 */
export function buildStation(kit: Kit, services: Station['services']): Group {
  const parts = new Group()
  const frame = new Girders(kit, parts, [0, 0, 0])
  const lamp = kit.light('#6ee7b7')
  const dark = kit.paint(DARK)
  for (const x of [-18, 18]) frame.box([x, -10, -30], [2.6, 1.6, 220])
  frame.box([0, -9.8, -30], [7, 0.6, 216], kit.paint('#3a4b63'))
  for (let z = -138; z <= 78; z += 24) frame.box([0, -10.6, z], [36, 1.2, 2.4])
  frame.truss([0, -15, -138], [0, -15, 78], 7)
  frame.truss([58, -15, -138], [58, -15, 50], 9)
  for (const z of [-109, -42, 30]) frame.truss([-16, -15, z], [84, -15, z], 7)
  for (const z of [-130, -80, -30, 20, 70]) frame.box([-18, -8.8, z], [2, 0.8, 8], lamp)
  // The spine, beyond everything a ship comes near.
  frame.truss([84, -120, -42], [84, 58, -42], 11)
  frame.drum([84, -42], -36, -8, 13, 18, kit.paint('#64748b'))
  frame.drum([84, -42], -9.4, -6.8, 18.6, 18.6, kit.light('#fde68a'), true)
  frame.ring([84, -68, -42], 36, 5, kit.paint('#7c8ba1'))
  frame.wings([84, 42, -42], 40, 12, 0.8)
  frame.tip([84, -42], 58, 6, 24, 1)
  frame.tip([84, -42], -120, 13, 60)
  if (services.includes('fuel')) {
    for (const z of [-124, -94]) {
      kit.add(parts, kit.ball, kit.paint('#fcd34d'), [46, 4, z], [13, 13, 13])
      frame.drum([46, z], -16, -6, 4, 7, dark)
    }
    kit.add(parts, kit.box, kit.paint('#94a3b8'), [25, -7.5, -109], [34, 1.5, 1.5])
    frame.tip([46, -109], -18, 9, 44)
  }
  if (services.includes('garage')) {
    frame.hull([46, 4, -42], [24, 36, 56], kit.paint('#64748b'), 6)
    for (const z of [-68, -42, -16]) frame.hull([46, 4, z], [25.4, 37.4, 2], kit.paint('#cbd5e1'), 6)
    // The open bay faces the berth.
    kit.add(parts, kit.box, kit.paint('#0f172a'), [33.6, 0, -42], [0.6, 17, 36])
    kit.add(parts, kit.box, kit.light('#fde68a'), [33.2, 10, -42], [0.6, 1.4, 36])
  }
  return kit.bake(parts)
}

/** The board on a post at the roadside that announces a stop. */
function signBoard(kit: Kit, name: string): Group {
  const texture = kit.draw(512, 160, (g) => {
    g.fillStyle = '#065f46'
    g.fillRect(0, 0, 512, 160)
    g.strokeStyle = '#a7f3d0'
    g.lineWidth = 8
    g.strokeRect(8, 8, 496, 144)
    g.fillStyle = '#ffffff'
    g.textAlign = 'center'
    g.font = '600 34px system-ui, sans-serif'
    g.fillText('SERVICES  KEEP RIGHT', 256, 56)
    g.font = '800 56px system-ui, sans-serif'
    g.fillText(name.toUpperCase(), 256, 124, 470)
  })
  const post = new Group()
  kit.add(post, kit.box, kit.paint('#475569'), [0, 4, 0], [1.4, 18, 1.4])
  const model = kit.bake(post)
  const face = new Mesh(kit.own(new PlaneGeometry(30, 9.4)), kit.own(new MeshBasicMaterial({ map: texture })))
  face.position.set(0, 17, 0.8)
  model.add(face)
  return model
}

export class Roadside {
  readonly group = new Group()
  private readonly kit = new Kit(true)
  private readonly spots: Spot[] = []
  private readonly escort: Group
  /** One lamp each, along both edges of every slip road. */
  private readonly lampsAt: { distance: number; lateral: number }[] = []
  private readonly lamps: InstancedMesh
  private readonly scratch = new Object3D()

  private readonly yards: StationYard[] = []

  /** `path` is only needed for a keep-left road, whose stops have boards over it. */
  constructor(route: FlightRoute, patrols: readonly Patrol[], stations: readonly Station[], path?: RoadPath) {
    const { kit } = this
    const { road } = route
    const at = roadsideLaterals(route)
    const post = cruiser(kit)
    for (const patrol of patrols) this.spot(post.clone(), patrol.distance, at.post)
    this.escort = post.clone()
    this.group.add(this.escort)

    for (const station of stations) {
      if (route.rules === 'keep-left') {
        const yard = new StationYard(kit, route, station, path)
        this.yards.push(yard)
        this.group.add(yard.crew)
        for (const { model, distance, lateral } of yard.parts) this.spot(model, distance, lateral)
      } else {
        this.spot(signBoard(kit, station.name), station.exit.signDistance, at.sign)
        this.spot(buildStation(kit, station.services), station.berthDistance, at.berth)
      }
      const rest = station.berthDistance
      for (let d = rest - SLIP_LENGTH; d <= rest + MERGE_LENGTH; d += LAMP_GAP) {
        const centre = slipLateral(route, 'service', rest, d, d > rest)
        for (const side of [-LAMP_SIDE, LAMP_SIDE]) {
          // The inner row starts once the slip has drawn clear of the lane.
          if ((centre + side - laneCentre(road, road.slow)) * road.outward > 18) this.lampsAt.push({ distance: d, lateral: centre + side })
        }
      }
    }
    this.lamps = kit.own(
      new InstancedMesh(kit.own(new BoxGeometry(1.2, 1.2, 5)), kit.light('#6ee7b7'), Math.max(1, this.lampsAt.length)),
    )
    this.lamps.count = 0
    this.lamps.frustumCulled = false
    this.group.add(this.lamps)
  }

  private spot(model: Object3D, distance: number, lateral: number): void {
    this.spots.push({ model, distance, lateral })
    this.group.add(model)
  }

  /** A slow device goes without the panels of the stations. */
  setDetail(full: boolean): void {
    this.kit.setFine(full)
  }

  /** `still` is for whoever asked for less movement: nothing flashes. */
  update(now: FlightReadout, camera: Vector3, place: Place, still = false): void {
    for (const { model, distance, lateral } of this.spots) {
      model.visible = Math.abs(distance - now.distance) < RANGE
      if (model.visible) place(model, distance, lateral, 0)
    }
    const stage = now.roadside?.owner === 'patrol' ? now.roadside.stage : null
    this.escort.visible = stage !== null && stage !== 'settling' && stage !== 'merging'
    if (this.escort.visible) {
      place(this.escort, now.distance - ESCORT_BEHIND, now.lateral, 0)
      // Looking back from just behind the ship, the camera must not end up inside it.
      if (this.escort.position.distanceTo(camera) < 14) this.escort.visible = false
    }
    for (const yard of this.yards) yard.update(now, place, still)
    let count = 0
    for (const { distance, lateral } of this.lampsAt) {
      if (Math.abs(distance - now.distance) >= RANGE) continue
      place(this.scratch, distance, lateral, -3)
      this.scratch.updateMatrix()
      this.lamps.setMatrixAt(count++, this.scratch.matrix)
    }
    this.lamps.count = count
    this.lamps.instanceMatrix.needsUpdate = true
  }

  dispose(): void {
    this.group.removeFromParent()
    this.group.clear()
    this.kit.dispose()
  }
}
