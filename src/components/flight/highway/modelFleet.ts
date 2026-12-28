import {
  BoxGeometry,
  Color,
  DynamicDrawUsage,
  Group,
  InstancedMesh,
  Matrix4,
  MeshBasicMaterial,
  MeshLambertMaterial,
  Object3D,
  PlaneGeometry,
  Vector3,
  type BufferGeometry,
  type Material,
  type Texture,
} from 'three'
import { LIVERIES, VEHICLE_MODELS, type TrafficVehicle, type VehicleModelId } from '../../../flight'
import type { Lifted } from '../recoveryScene'
import type { Kit } from './kit'
import type { RoadShape } from './roadShape'
import { KEEL, LAYERS, buildUnit, type Layer, type UnitShape } from './vehicleShapes'
import type { Place, Way } from './vehicles'

/**
 * The vehicles of a keep-left road: each its own design, in its owner's
 * colours, every trailer where the flight model has it.
 *
 * Detail goes with distance. Close by a vehicle is all there, name and all;
 * past `detail` it is a box in the right colour and size; past `HAZE` it is
 * lost in the fog. Its lamps, and what its indicators say, are drawn at every
 * distance and every setting.
 */

/** Nothing can be made out through the fog further off than this. */
const HAZE = 2700
/** Full shapes to here, as a rule, and names to a shorter distance. */
export const DETAIL = 1300
export const LOW_DETAIL = 650
const NAMES = 0.35

/** Vehicles of one design at a time. Trailers get as much for each one pulled. */
const ROOM = 64
const LAMPS = 900
const PLATES = 220

const AMBER = new Color('#ffb020')
const RED = new Color('#ff3b30')
const BEACON: Record<string, [Color, Color]> = {
  amber: [new Color('#ffb020'), new Color('#ffb020')],
  blue: [new Color('#3b82f6'), new Color('#ef4444')],
  red: [new Color('#ef4444'), new Color('#f8fafc')],
}
const DIM = 0.22

interface Drawn {
  shape: UnitShape
  meshes: [Layer, InstancedMesh][]
  used: number
}

/** The names, one under another on a single texture. */
const ROW = { width: 512, height: 64 }

export class ModelFleet {
  readonly group = new Group()
  private readonly units = new Map<string, Drawn>()
  private readonly far: InstancedMesh
  private readonly lamps: InstancedMesh
  private readonly plates = new Map<string, InstancedMesh>()
  private readonly paints = new Map<string, [Color, Color]>()
  private readonly materials: Record<Layer, Material>
  private readonly scratch = new Object3D()
  private readonly part = new Object3D()
  private readonly matrix = new Matrix4()
  private readonly inverse = new Matrix4()
  private readonly eye = new Vector3()
  private readonly tone = new Color()
  private lit = 0
  private boxes = 0
  detail = DETAIL

  constructor(
    private readonly kit: Kit,
    private readonly shape: Pick<RoadShape, 'oncoming'>,
  ) {
    const painted = kit.own(new MeshLambertMaterial({ flatShading: true, vertexColors: true }))
    const glowing = kit.own(new MeshBasicMaterial({ vertexColors: true }))
    this.materials = { hull: painted, stripe: painted, fixed: painted, lamp: glowing }
    const cube = kit.own(new BoxGeometry(1, 1, 1))
    this.far = this.instanced(cube, kit.own(new MeshLambertMaterial({ flatShading: true })), 256, true)
    this.lamps = this.instanced(cube, kit.own(new MeshBasicMaterial()), LAMPS, true)
    for (const { id, paint } of Object.values(LIVERIES)) this.paints.set(id, [new Color(paint[0]), new Color(paint[1])])
    this.paintNames()
    for (const model of Object.values(VEHICLE_MODELS)) {
      this.unit(model.id, false)
      if (model.trailers.length > 0) this.unit(model.id, true)
    }
  }

  private instanced(geometry: BufferGeometry, material: Material, room: number, coloured: boolean): InstancedMesh {
    const mesh = this.kit.own(new InstancedMesh(geometry, material, room))
    mesh.instanceMatrix.setUsage(DynamicDrawUsage)
    // Made now, so that the shader is ready for it before the first vehicle comes along.
    if (coloured) mesh.setColorAt(0, AMBER)
    mesh.count = 0
    mesh.visible = false
    mesh.frustumCulled = false
    this.group.add(mesh)
    return mesh
  }

  private unit(id: VehicleModelId, trailer: boolean): void {
    const shape = buildUnit(id, trailer)
    const room = ROOM * (trailer ? VEHICLE_MODELS[id].trailers.length : 1)
    const meshes = LAYERS.flatMap((layer): [Layer, InstancedMesh][] => {
      const geometry = shape.layers[layer]
      return geometry
        ? [[layer, this.instanced(this.kit.own(geometry), this.materials[layer], room, layer === 'hull' || layer === 'stripe')]]
        : []
    })
    this.units.set(trailer ? `${id}+` : id, { shape, meshes, used: 0 })
  }

  /** Every carrier's name, each on a plate that shows its own row of one texture. */
  private paintNames(): void {
    const liveries = Object.values(LIVERIES)
    const map: Texture = this.kit.draw(ROW.width, ROW.height * liveries.length, (g) => {
      g.textAlign = 'center'
      g.textBaseline = 'middle'
      liveries.forEach(({ name, paint: [hull, stripe] }, i) => {
        const top = i * ROW.height
        g.fillStyle = hull
        g.fillRect(0, top, ROW.width, ROW.height)
        g.fillStyle = stripe
        g.fillRect(0, top, 14, ROW.height)
        g.fillRect(ROW.width - 14, top, 14, ROW.height)
        g.font = '800 44px system-ui, sans-serif'
        g.fillText(name.toUpperCase(), ROW.width / 2, top + ROW.height / 2 + 3, ROW.width - 48)
      })
    })
    const material = this.kit.own(new MeshLambertMaterial({ map }))
    liveries.forEach(({ id }, i) => {
      const plate = this.kit.own(new PlaneGeometry(1, 1))
      const uv = plate.getAttribute('uv')
      for (let p = 0; p < uv.count; p++) uv.setY(p, 1 - (i + 1 - uv.getY(p)) / liveries.length)
      this.plates.set(id, this.instanced(plate, material, PLATES, false))
    })
  }

  /** Turns something the vehicle carries into a place in the scene. */
  private at(x: number, y: number, z: number, w: number, h: number, l: number, turn = 0): Matrix4 {
    const { part, scratch } = this
    part.position.set(x, y, z)
    part.rotation.set(0, turn, 0)
    part.scale.set(w, h, l)
    part.updateMatrix()
    return this.matrix.multiplyMatrices(scratch.matrix, part.matrix)
  }

  private lamp(color: Color, share: number, x: number, y: number, z: number, w: number, h: number, l: number): void {
    if (this.lit >= LAMPS) return
    this.lamps.setMatrixAt(this.lit, this.at(x, y, z, w, h, l))
    this.lamps.setColorAt(this.lit++, this.tone.copy(color).multiplyScalar(share))
  }

  begin(): void {
    for (const unit of this.units.values()) unit.used = 0
    for (const plate of this.plates.values()) plate.count = 0
    this.lit = 0
    this.boxes = 0
  }

  /** `blink` is which half of its beat a flashing lamp is in. False if the camera is inside every part of it. */
  draw(vehicle: Lifted, camera: Vector3, place: Place, blink: boolean): boolean {
    const model = VEHICLE_MODELS[vehicle.model!]
    const way: Way = vehicle.opposing ? 'back' : vehicle.across ? (vehicle.across > 0 ? 'right' : 'left') : 'on'
    const parts = vehicle.units
    const count = parts?.length ?? 1
    let seen = false
    for (let i = 0; i < count; i++) {
      const size = parts ? parts[i] : model.body
      const offset = parts ? parts[i].offset : 0
      const across = parts ? parts[i].lateral : vehicle.lateral
      if (this.drawPart(vehicle, model.id, i, count, size, offset, across, way, camera, place, blink)) seen = true
    }
    return seen
  }

  private drawPart(
    vehicle: Lifted,
    id: VehicleModelId,
    i: number,
    count: number,
    { length, width, height }: { length: number; width: number; height: number },
    offset: number,
    lateral: number,
    way: Way,
    camera: Vector3,
    place: Place,
    blink: boolean,
  ): boolean {
    const { scratch, eye } = this
    if (way === 'back') {
      const distance = vehicle.distance - offset
      place(scratch, distance, this.shape.oncoming({ distance, lateral }), 0, way)
    } else if (way === 'on') place(scratch, vehicle.distance + offset, lateral, vehicle.lift ?? 0)
    // On a crossing road a vehicle's length lies across this one.
    else place(scratch, vehicle.distance, vehicle.lateral + (way === 'right' ? offset : -offset), 0, way)
    const ahead = i > 0 && way === 'on' ? vehicle.units?.[i - 1] : undefined
    // A trailer points at whatever pulls it.
    if (ahead) scratch.rotateY(-Math.atan2(ahead.lateral - lateral, ahead.offset - offset))
    scratch.scale.set(1, 1, 1)
    scratch.updateMatrix()

    const away = scratch.position.distanceTo(camera)
    if (away > HAZE) return true
    eye.copy(camera).applyMatrix4(this.inverse.copy(scratch.matrix).invert())
    if (Math.abs(eye.x) < width / 2 + 3 && eye.y > KEEL - 3 && eye.y < KEEL + height + 3 && Math.abs(eye.z) < length / 2 + 4) return false

    const drawn = this.units.get(i === 0 ? id : `${id}+`)!
    const paint = this.paints.get(vehicle.livery ?? '') ?? this.paints.get('highways')!
    const room = ROOM * (i === 0 ? 1 : count - 1)
    if (away < this.detail && drawn.used < room) {
      for (const [layer, mesh] of drawn.meshes) {
        mesh.setMatrixAt(drawn.used, scratch.matrix)
        if (layer === 'hull' || layer === 'stripe') mesh.setColorAt(drawn.used, paint[layer === 'hull' ? 0 : 1])
      }
      drawn.used++
      if (away < this.detail * NAMES) this.name(vehicle, drawn.shape, width, length)
    } else if (this.boxes < 256) {
      this.far.setMatrixAt(this.boxes, this.at(0, KEEL + height * 0.46, 0, width * 0.94, height * 0.92, length))
      this.far.setColorAt(this.boxes++, paint[0])
    }
    this.signals(vehicle, i === 0, i === count - 1, width, height, length, VEHICLE_MODELS[id].beacon, blink)
    return true
  }

  private name(vehicle: TrafficVehicle, { panel }: UnitShape, width: number, length: number): void {
    const plate = this.plates.get(vehicle.livery ?? '')
    if (!plate || plate.count + 3 > PLATES) return
    const { side, stern } = panel
    // Kept to the shape of the lettering.
    const long = Math.min(side.length, side.height * 8)
    const wide = Math.min(stern.width, stern.height * 8)
    for (const turn of [-1, 1]) {
      plate.setMatrixAt(plate.count++, this.at(turn * (width / 2 + 0.12), side.y, side.z, long, Math.min(side.height, long / 6), 1, (turn * Math.PI) / 2))
    }
    plate.setMatrixAt(plate.count++, this.at(0, stern.y, length / 2 + 0.05, wide, Math.min(stern.height, wide / 5), 1))
  }

  /** Brakes and indicators on the last part, beacons on the first. The part of a vehicle nobody can do without. */
  private signals(vehicle: TrafficVehicle, first: boolean, last: boolean, w: number, h: number, l: number, beacon: string, blink: boolean): void {
    if (vehicle.braking && last) this.lamp(RED, 1, 0, KEEL + h * 0.34, l / 2 + 0.3, w * 0.9, Math.max(0.7, h * 0.09), 0.5)
    const hazard = vehicle.parked && beacon === 'none'
    const { indicating } = vehicle
    if ((indicating || hazard) && (first || last)) {
      const size = Math.min(2.6, Math.max(1.3, w * 0.16))
      for (const side of [-1, 1]) {
        if (!hazard && (indicating === 'left' ? -1 : 1) !== side) continue
        for (const end of [-1, 1]) {
          if (end < 0 ? !first : !last) continue
          this.lamp(AMBER, blink ? 1 : DIM, side * (w / 2 + 0.2), KEEL + h * 0.42, end * (l / 2 - 0.4), size, size, 1.6)
        }
      }
    }
    if (first && beacon !== 'none') {
      const size = Math.max(1, w * 0.12)
      const z = -l * 0.28
      BEACON[beacon].forEach((tone, k) =>
        this.lamp(tone, blink === (k === 0) ? 1 : DIM, (k ? 1 : -1) * w * 0.2, KEEL + h + size * 0.3, z, size * 1.5, size * 0.7, size),
      )
    }
  }

  end(): void {
    for (const { meshes, used } of this.units.values()) for (const [, mesh] of meshes) flush(mesh, used)
    for (const plate of this.plates.values()) flush(plate, plate.count)
    flush(this.far, this.boxes)
    flush(this.lamps, this.lit)
  }

  /** What was drawn last, for the checks. */
  counts(): { shapes: number; boxes: number; lamps: number } {
    let shapes = 0
    for (const { used } of this.units.values()) shapes += used
    return { shapes, boxes: this.boxes, lamps: this.lit }
  }
}

function flush(mesh: InstancedMesh, count: number): void {
  mesh.count = count
  mesh.visible = count > 0
  if (count === 0) return
  // Only what is used goes to the graphics card.
  mesh.instanceMatrix.clearUpdateRanges()
  mesh.instanceMatrix.addUpdateRange(0, count * 16)
  mesh.instanceMatrix.needsUpdate = true
  if (mesh.instanceColor) {
    mesh.instanceColor.clearUpdateRanges()
    mesh.instanceColor.addUpdateRange(0, count * 3)
    mesh.instanceColor.needsUpdate = true
  }
}
