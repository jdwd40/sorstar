import { Group, Mesh, MeshBasicMaterial, Object3D, Vector3 } from 'three'
import type { FlightReadout, FlightRoute, RoadEvent } from '../../../flight'
import { hazardLights, type CrashPicture } from '../recoveryScene'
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
  /** From the nose up over whatever stands between, and down to the recovery ship. */
  private readonly line: Mesh[]
  private readonly ends = [0, 1, 2, 3].map(() => new Object3D())
  private readonly way = new Vector3()
  private cones: RoadHazards | null = null

  private readonly corners: [along: number, across: number][]

  /** `half` is half the length of the player's truck. */
  constructor(
    private readonly route: FlightRoute,
    private readonly path: RoadPath,
    private readonly half: number,
  ) {
    const { kit } = this
    this.corners = hazardLights(half)
    const amber = kit.own(new MeshBasicMaterial({ color: '#fbbf24' }))
    this.lamps = this.corners.map(() => new Mesh(kit.box, amber))
    for (const lamp of this.lamps) lamp.scale.set(1.5, 1.2, 1.5)
    const cable = kit.own(new MeshBasicMaterial({ color: '#67e8f9' }))
    this.line = [0, 1, 2].map(() => new Mesh(kit.box, cable))
    this.group.add(...this.lamps, ...this.line)
    this.group.visible = false
  }

  update(now: FlightReadout, picture: CrashPicture | null, event: () => RoadEvent, place: Place, blink: boolean): void {
    this.group.visible = picture !== null
    if (!picture) return
    this.corners.forEach(([along, across], i) => {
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
    const { towedBy, over } = picture
    for (const part of this.line) part.visible = towedBy !== null
    if (!towedBy) return
    const [nose, near, far, stern] = this.ends
    const [from, to] = [now.distance + this.half, towedBy.distance - towedBy.length / 2]
    place(nose, from, now.lateral, 0)
    place(stern, to, towedBy.lateral, (towedBy.lift ?? 0) + 2)
    // Up the back of the other ship, along its roof and down again; or straight there.
    const third = (to - from) / 3
    const [up, down] = over ? [over.distance - over.length / 2 - 1, over.distance + over.length / 2 + 1] : [from + third, to - third]
    const roof = over ? (over.tall ?? 16) - 2 : 1
    place(near, up, now.lateral, roof)
    place(far, down, now.lateral, roof)
    this.line.forEach((part, i) => {
      const [a, b] = [this.ends[i].position, this.ends[i + 1].position]
      part.position.copy(a).add(b).multiplyScalar(0.5)
      part.quaternion.setFromUnitVectors(AHEAD, this.way.copy(b).sub(a).normalize())
      part.scale.set(0.7, 0.7, a.distanceTo(b))
    })
  }

  dispose(): void {
    this.cones?.dispose()
    this.group.removeFromParent()
    this.kit.dispose()
  }
}
