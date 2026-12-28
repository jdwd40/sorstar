import { Group, Mesh, MeshBasicMaterial, Object3D, PlaneGeometry } from 'three'
import { laneCentre, sectionAt, type Camera, type FlightRoute } from '../../../flight'
import { RADAR_OFFSET, boardAway, cameraBoards } from '../cameraSpots'
import { Kit } from './kit'
import type { RoadPath } from './roadPath'
import { boardHeight, boardPlaces, gantry, signSpots } from './roadWorks'
import type { Place } from './vehicles'

/**
 * Speed cameras and radars in 3D. A camera is a gantry with a lens over every
 * lane and a line across the road where it reads; a radar is a box on legs
 * beside the shoulder, with no board to warn of it.
 */
const RANGE = 2800
const ROAD_TOP = -4.2

interface Thing {
  distance: number
  lateral: number
  model: Object3D
}

/** The boards that warn of these cameras, and where each of them stands. */
export const cameraBoardPlaces = (route: FlightRoute, cameras: readonly Camera[]) =>
  boardPlaces(route, cameraBoards(route, cameras), [...signSpots(route), ...cameras.map((camera) => camera.distance)])

export class SpeedCameras {
  readonly group = new Group()
  readonly things: Thing[] = []
  private readonly kit = new Kit()

  constructor(route: FlightRoute, path: RoadPath, cameras: readonly Camera[]) {
    const { kit } = this
    const { road } = route
    for (const { board, at } of cameraBoardPlaces(route, cameras)) {
      const model = gantry(kit, path, at)
      const [left, right] = path.edges(at)
      const face = this.face(boardAway(board, at), board.limit)
      face.position.set((left + right) / 2, boardHeight(route, at), 1.7)
      model.add(face)
      this.add(at, 0, model)
    }
    for (const { kind, distance } of cameras) {
      if (kind === 'radar') this.add(distance, laneCentre(road, road.slow) + road.outward * RADAR_OFFSET, this.radar())
      else this.add(distance, 0, this.camera(route, path, distance))
    }
  }

  private add(distance: number, lateral: number, model: Object3D): void {
    model.visible = false
    this.things.push({ distance, lateral, model })
    this.group.add(model)
  }

  private camera(route: FlightRoute, path: RoadPath, distance: number): Object3D {
    const { kit } = this
    const { road } = route
    const model = gantry(kit, path, distance)
    const parts = new Group()
    for (let lane = road.slow; lane > road.slow - sectionAt(road, distance).lanes; lane--) {
      const x = laneCentre(road, lane)
      kit.add(parts, kit.box, kit.paint('#facc15'), [x, 30, 1], [5, 5, 6])
      kit.add(parts, kit.box, kit.paint('#0b1220'), [x, 30, 4.2], [3.4, 3.4, 0.6])
      kit.add(parts, kit.box, kit.light('#f8fafc'), [x, 30, 4.6], [1.4, 1.4, 0.4])
    }
    const [left, right] = path.edges(distance)
    for (const z of [-3, 3]) kit.add(parts, kit.box, kit.light('#e2e8f0'), [(left + right) / 2, ROAD_TOP + 0.1, z], [right - left, 0.1, 1.2])
    model.add(kit.bake(parts))
    return model
  }

  private radar(): Object3D {
    const { kit } = this
    const parts = new Group()
    for (const x of [-2, 2]) kit.add(parts, kit.box, kit.paint('#64748b'), [x, -1.4, 0], [0.7, 6, 0.7])
    kit.add(parts, kit.box, kit.paint('#e2e8f0'), [0, 3.6, 0], [7, 5, 5])
    kit.add(parts, kit.box, kit.paint('#0b1220'), [0, 3.8, 2.6], [4.4, 3, 0.5])
    kit.add(parts, kit.box, kit.light('#fbbf24'), [0, 6.6, 0], [2, 0.9, 2])
    return kit.bake(parts)
  }

  private face(away: string, limit: number): Mesh {
    const map = this.kit.draw(560, 230, (g) => {
      g.fillStyle = '#1d4ed8'
      g.fillRect(0, 0, 560, 230)
      g.strokeStyle = g.fillStyle = '#ffffff'
      g.lineWidth = 8
      g.strokeRect(6, 6, 548, 218)
      g.textAlign = 'center'
      g.textBaseline = 'middle'
      g.font = '800 56px system-ui, sans-serif'
      g.fillText('SPEED CAMERA', 280, 62, 510)
      g.font = '700 58px system-ui, sans-serif'
      g.fillText(away, 180, 156, 260)
      // The limit, as on its own signs.
      g.beginPath()
      g.arc(420, 152, 58, 0, Math.PI * 2)
      g.fill()
      g.strokeStyle = '#f43f5e'
      g.lineWidth = 12
      g.stroke()
      g.fillStyle = '#020617'
      g.font = '800 46px system-ui, sans-serif'
      g.fillText(`${limit}`, 420, 154, 92)
    })
    return new Mesh(this.kit.own(new PlaneGeometry(56, 23)), this.kit.own(new MeshBasicMaterial({ map })))
  }

  update(distance: number, place: Place): void {
    for (const thing of this.things) {
      thing.model.visible = Math.abs(thing.distance - distance) < RANGE
      if (thing.model.visible) place(thing.model, thing.distance, thing.lateral, 0)
    }
  }

  dispose(): void {
    this.group.removeFromParent()
    this.group.clear()
    this.kit.dispose()
  }
}
