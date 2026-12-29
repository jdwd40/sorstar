import { Group, InstancedMesh, Mesh, MeshBasicMaterial, Object3D, PlaneGeometry } from 'three'
import { eventsNow, laneCentre, shutLanes, type FlightRoute, type RoadEvent, type RouteConditions } from '../../../flight'
import { boardsOf, conesOf, mergeSide, type Cone, type HazardBoard } from '../hazards'
import { Kit } from './kit'
import type { RoadPath } from './roadPath'
import { boardHeight, boardPlaces, gantry, signSpots } from './roadWorks'
import type { Place } from './vehicles'

/**
 * Roadworks, breakdowns, incidents and closures in 3D: their boards, cones and
 * arrow boards. Whatever is parked there is traffic, and drawn with it. All of
 * it goes when the flight model clears the event.
 */

const RANGE = 2800
const CONES = 240

interface Thing {
  event: RoadEvent
  distance: number
  lateral: number
  model: Object3D
}

/** The boards of these events, and where each of them stands. */
export const hazardBoards = (route: FlightRoute, events: readonly RoadEvent[]) =>
  boardPlaces(route, events.flatMap((event) => boardsOf(route, event).map((board) => ({ ...board, event }))), signSpots(route))

export class RoadHazards {
  readonly group = new Group()
  private readonly kit = new Kit()
  private readonly things: Thing[] = []
  private readonly rows: { event: RoadEvent; cones: Cone[] }[] = []
  private readonly cones: InstancedMesh[]
  private readonly lamps: InstancedMesh
  private readonly scratch = new Object3D()

  constructor(route: FlightRoute, path: RoadPath, private readonly conditions: Pick<RouteConditions, 'events'>) {
    const { kit } = this
    const { road } = route
    for (const { board, at } of hazardBoards(route, conditions.events)) {
      const model = gantry(kit, path, at)
      const [left, right] = path.edges(at)
      const face = this.face(board)
      face.position.set((left + right) / 2, boardHeight(route, at), 1.7)
      model.add(face)
      this.add(board.event, at, 0, model)
    }
    for (const event of conditions.events) {
      this.rows.push({ event, cones: conesOf(route, event) })
      const side = mergeSide(event)
      for (const lane of side ? shutLanes(road, event) : []) {
        const lateral = laneCentre(road, lane)
        this.add(event, event.start + 16, lateral, this.arrowBoard(side!))
        if (event.kind === 'roadworks') {
          for (let d = event.start + 160; d < event.end - 40; d += 180) this.add(event, d, lateral, this.dig(Math.round(d / 180)))
        }
      }
    }
    const parts = new Group()
    const cone = kit.add(parts, kit.cone, kit.paint('#f97316'), [0, 1.4, 0], [1.1, 3.4, 1.1])
    cone.rotation.set(0, 0, 0)
    kit.add(parts, kit.box, kit.paint('#f8fafc'), [0, 1.2, 0], [1.5, 0.6, 1.5])
    kit.add(parts, kit.box, kit.paint('#7c2d12'), [0, -0.2, 0], [2.6, 0.4, 2.6])
    const lamp = kit.light('#fbbf24')
    this.cones = kit.bake(parts).children.map((part) => this.instanced(part as Mesh))
    this.lamps = this.instanced(new Mesh(kit.box, lamp))
  }

  private instanced({ geometry, material }: Mesh): InstancedMesh {
    const mesh = this.kit.own(new InstancedMesh(geometry, material, CONES))
    mesh.count = 0
    mesh.frustumCulled = false
    this.group.add(mesh)
    return mesh
  }

  private add(event: RoadEvent, distance: number, lateral: number, model: Object3D): void {
    this.things.push({ event, distance, lateral, model })
    this.group.add(model)
  }

  /** The lanes as they will be: an arrow over each open one, a bar across each shut one. */
  private face({ title, note, lanes }: HazardBoard): Mesh {
    const [w, h] = [560, 230]
    const amber = '#fbbf24'
    const map = this.kit.draw(w, h, (g) => {
      g.fillStyle = '#111827'
      g.fillRect(0, 0, w, h)
      g.strokeStyle = g.fillStyle = amber
      g.lineWidth = 8
      g.strokeRect(6, 6, w - 12, h - 12)
      g.textAlign = 'center'
      g.font = '800 54px system-ui, sans-serif'
      g.fillText(title, w / 2, 62, w - 40)
      g.font = '700 38px system-ui, sans-serif'
      g.fillText(note, w / 2, 106, w - 40)
      g.lineWidth = 12
      g.lineCap = 'round'
      lanes.forEach((lane, i) => {
        const x = w / 2 + (i - (lanes.length - 1) / 2) * 84
        g.strokeStyle = lane === 'open' ? '#e0e7ff' : '#f87171'
        g.beginPath()
        g.moveTo(x, 206)
        g.lineTo(x, lane === 'open' ? 132 : 150)
        if (lane === 'open') {
          g.moveTo(x - 20, 154)
          g.lineTo(x, 132)
          g.lineTo(x + 20, 154)
        } else {
          g.moveTo(x - 26, 142)
          g.lineTo(x + 26, 142)
        }
        g.stroke()
      })
    })
    return new Mesh(this.kit.own(new PlaneGeometry(56, 23)), this.kit.own(new MeshBasicMaterial({ map })))
  }

  /** A lit arrow on a trailer at the head of a shut lane, pointing to the way past. */
  private arrowBoard(side: 'left' | 'right'): Object3D {
    const { kit } = this
    const parts = new Group()
    kit.add(parts, kit.box, kit.paint('#111827'), [0, 5.6, 0], [20, 9, 0.8])
    for (const x of [-6, 6]) kit.add(parts, kit.box, kit.paint('#475569'), [x, -1.2, 0], [1, 5, 1])
    const lamp = kit.light('#fde047')
    const way = side === 'right' ? 1 : -1
    for (let i = -5; i <= 5; i++) kit.add(parts, kit.box, lamp, [i * 1.4, 5.6, 0.6], [1, 1, 0.4])
    for (let i = 1; i <= 2; i++) for (const y of [-1, 1]) kit.add(parts, kit.box, lamp, [way * (7 - i * 1.4), 5.6 + y * i * 1.4, 0.6], [1, 1, 0.4])
    return kit.bake(parts)
  }

  /** Road being mended: a dark patch, and something left beside it. */
  private dig(nth: number): Object3D {
    const { kit } = this
    const parts = new Group()
    kit.add(parts, kit.box, kit.paint('#0c0a09'), [0, -4.1, 0], [20, 0.3, 70])
    for (const z of [-36, 36]) kit.add(parts, kit.box, kit.paint('#f97316'), [0, -2.4, z], [18, 1.6, 0.6])
    if (nth % 2) {
      // A roller.
      kit.add(parts, kit.box, kit.paint('#eab308'), [0, 0.6, 6], [8, 5, 13])
      const drum = kit.add(parts, kit.tube, kit.paint('#64748b'), [0, -1.6, -5], [2.4, 9, 2.4])
      drum.rotation.z = Math.PI / 2
    } else {
      for (let i = 0; i < 3; i++) kit.add(parts, kit.box, kit.paint(i % 2 ? '#64748b' : '#94a3b8'), [i * 4 - 4, -2.6, 4], [3.4, 2.6, 16])
    }
    return kit.bake(parts)
  }

  update(distance: number, elapsedMs: number, place: Place, blink: boolean): void {
    const standing = new Set(eventsNow(this.conditions.events, elapsedMs, distance))
    for (const thing of this.things) {
      thing.model.visible = standing.has(thing.event) && Math.abs(thing.distance - distance) < RANGE
      if (thing.model.visible) place(thing.model, thing.distance, thing.lateral, 0)
    }
    let count = 0
    let lit = 0
    for (const { event, cones } of this.rows) {
      if (!standing.has(event)) continue
      cones.forEach((cone, i) => {
        if (Math.abs(cone.distance - distance) > RANGE || count >= CONES) return
        place(this.scratch, cone.distance, cone.lateral, -3.9)
        this.scratch.scale.set(1, 1, 1)
        this.scratch.updateMatrix()
        for (const mesh of this.cones) mesh.setMatrixAt(count, this.scratch.matrix)
        count++
        // Every other cone has a lamp, and they take turns.
        if (i % 2 || (i % 4 === 0) !== blink) return
        this.scratch.translateY(3.4)
        this.scratch.updateMatrix()
        this.lamps.setMatrixAt(lit++, this.scratch.matrix)
      })
    }
    for (const mesh of this.cones) show(mesh, count)
    show(this.lamps, lit)
  }

  dispose(): void {
    this.group.removeFromParent()
    this.group.clear()
    this.kit.dispose()
  }
}

function show(mesh: InstancedMesh, count: number): void {
  mesh.count = count
  mesh.instanceMatrix.needsUpdate = true
}
