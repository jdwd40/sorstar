import { Group, Mesh, MeshBasicMaterial, Object3D, Vector3 } from 'three'
import type { FlightReadout, FlightRoute, RoadEvent } from '../../../flight'
import { HAZARD_LIGHTS, NOSE, type CrashPicture } from '../recoveryScene'
import { Kit } from './kit'
import { RoadHazards } from './roadHazards'
import type { RoadPath } from './roadPath'
import type { Place } from './vehicles'

const AHEAD = new Vector3(0, 0, 1)

/** What a collision adds to the 3D picture besides its ships: hazard lights, cones and the tow line. Made only when there is one. */
export class CrashLights {
  readonly group = new Group()
  private readonly kit = new Kit()
  private readonly lamps: Mesh[]
  private readonly line: Mesh
  private readonly ends = [new Object3D(), new Object3D()]
  private readonly way = new Vector3()
  private cones: RoadHazards | null = null

  constructor(private readonly route: FlightRoute, private readonly path: RoadPath) {
    const { kit } = this
    const amber = kit.own(new MeshBasicMaterial({ color: '#fbbf24' }))
    this.lamps = HAZARD_LIGHTS.map(() => new Mesh(kit.box, amber))
    for (const lamp of this.lamps) lamp.scale.set(1.5, 1.2, 1.5)
    this.line = new Mesh(kit.box, kit.own(new MeshBasicMaterial({ color: '#67e8f9' })))
    this.group.add(...this.lamps, this.line)
    this.group.visible = false
  }

  update(now: FlightReadout, picture: CrashPicture | null, event: () => RoadEvent, place: Place, blink: boolean): void {
    this.group.visible = picture !== null
    if (!picture) return
    HAZARD_LIGHTS.forEach(([along, across], i) => {
      this.lamps[i].visible = blink && picture.coned
      place(this.lamps[i], now.distance + along, now.lateral + across, 1.2)
    })
    if (picture.coned) {
      if (!this.cones) {
        this.cones = new RoadHazards(this.route, this.path, { events: [event()] })
        this.group.add(this.cones.group)
      }
      this.cones.update(now.distance, now.elapsedMs, place, blink)
    }
    const { towedBy } = picture
    this.line.visible = towedBy !== null
    if (!towedBy) return
    const [nose, stern] = this.ends
    place(nose, now.distance + NOSE, now.lateral, 0)
    place(stern, towedBy.distance - towedBy.length / 2, towedBy.lateral, towedBy.lift ?? 0)
    this.line.position.copy(nose.position).add(stern.position).multiplyScalar(0.5)
    this.line.quaternion.setFromUnitVectors(AHEAD, this.way.copy(stern.position).sub(nose.position).normalize())
    this.line.scale.set(0.6, 0.6, nose.position.distanceTo(stern.position))
  }

  dispose(): void {
    this.cones?.dispose()
    this.group.removeFromParent()
    this.kit.dispose()
  }
}
