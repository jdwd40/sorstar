import { BoxGeometry, Group, InstancedMesh, Matrix4, Object3D, Vector3, type BufferGeometry, type Material } from 'three'
import { VEHICLE_KINDS, type VehicleKind } from '../../../flight'
import type { Lifted } from '../recoveryScene'
import { Kit } from './kit'
import { DETAIL, LOW_DETAIL, ModelFleet } from './modelFleet'
import type { RoadShape } from './roadShape'

/**
 * Everyone else on the road. One instanced mesh per kind and paint, so a full
 * road costs a few dozen draw calls, and nothing is made while flying. The
 * first road's five plain silhouettes are here; the designs of a keep-left road
 * are in `modelFleet.ts`.
 */

/** Room for every live vehicle and the oncoming road besides, of any one kind. */
export const FLEET_CAPACITY = 80

/** Widest and tallest reach of each model from its centre line, in metres. Lanes are 30 apart. */
export const VEHICLE_SIZE: Record<VehicleKind, { width: number; height: number }> = {
  bulk: { width: 17, height: 11 },
  freighter: { width: 13, height: 9 },
  liner: { width: 12, height: 8 },
  courier: { width: 8, height: 3 },
  tug: { width: 11, height: 7 },
}

/** Which way something faces: along the ship's road, back along the other one, or across both on a crossing road. */
export type Way = 'on' | 'back' | 'left' | 'right'

/** Puts something on the road. `HighwayScene.place`. */
export type Place = (object: Object3D, distance: number, lateral: number, height: number, way?: Way) => void

type Add = (material: Material, at: [number, number, number], size: [number, number, number]) => void

/**
 * The five silhouettes, nose to -z and exactly as long as the simulation says:
 * an ore hauler is a row of open hoppers, a freighter a stack of containers, a
 * liner a long lit tube, a courier a dart and a tug a stubby pusher.
 */
function build(kit: Kit, kind: VehicleKind): Group {
  const length = VEHICLE_KINDS[kind].length
  const half = length / 2
  const parts = new Group()
  const box: Add = (material, at, size) => void kit.add(parts, kit.box, material, at, size)
  const dark = kit.paint('#334155')
  const glow = kit.light('#67e8f9')
  if (kind === 'bulk') {
    const rust = kit.paint('#b45309')
    box(dark, [0, -2, 0], [5, 3, length - 4])
    for (let i = 0; i < 4; i++) box(rust, [0, 2, -half + 26 + i * 24], [17, 9, 19])
    box(kit.paint('#f59e0b'), [0, 2, -half + 8], [11, 10, 16])
    box(kit.light('#fde68a'), [0, 5, -half], [7, 2, 1])
    for (const x of [-5, 5]) box(kit.light('#fb923c'), [x, -1, half - 1], [4, 4, 2])
  } else if (kind === 'freighter') {
    const body = kit.paint('#94a3b8')
    box(body, [0, -2, 0], [7, 3, length - 2])
    const cargo = [kit.paint('#0e7490'), kit.paint('#64748b'), kit.paint('#7c2d12')]
    for (let i = 0; i < 3; i++) box(cargo[i], [0, 3, -half + 28 + i * 17], [13, 8, 14])
    box(body, [0, 3, -half + 9], [9, 9, 18])
    box(kit.light('#e0f2fe'), [0, 6, -half], [6, 1.5, 1])
    for (const x of [-3.5, 3.5]) box(glow, [x, -2, half - 0.5], [3, 3, 1])
  } else if (kind === 'liner') {
    const white = kit.paint('#f1f5f9')
    const hull = kit.add(parts, kit.tube, white, [0, 0, 5], [6, length - 10, 6])
    hull.rotation.x = Math.PI / 2
    const nose = kit.add(parts, kit.cone, white, [0, 0, -half + 7.5], [6, 15, 6])
    nose.rotation.x = -Math.PI / 2
    for (const x of [-5.8, 5.8]) box(kit.light('#fef08a'), [x, 1, 5], [0.4, 1.4, length - 30])
    box(kit.paint('#6366f1'), [0, 5.5, half - 12], [1, 5, 14])
    for (const x of [-3, 3]) box(glow, [x, 0, half - 0.5], [3, 3, 1])
  } else if (kind === 'courier') {
    const cyan = kit.paint('#22d3ee')
    const nose = kit.add(parts, kit.cone, cyan, [0, 0, -4], [2.4, length - 8, 1.6])
    nose.rotation.x = -Math.PI / 2
    box(cyan, [0, -0.2, 8], [8, 0.5, 6])
    box(dark, [0, 0, 12], [3.4, 2.2, 6])
    box(cyan, [0, 1.5, 12], [0.4, 3, 4])
    box(glow, [0, 0, half - 0.25], [2.4, 1.6, 0.5])
  } else {
    const green = kit.paint('#16a34a')
    box(green, [0, 0, 2], [9, 8, 15])
    box(dark, [0, -1, -half + 4], [11, 5, 8])
    box(kit.light('#86efac'), [0, 5.5, 2], [3, 2, 3])
    for (const x of [-3, 3]) box(glow, [x, 0, half - 3], [2.5, 2.5, 1])
  }
  return kit.bake(parts)
}

export class Fleet {
  readonly group = new Group()
  private readonly kit = new Kit()
  private readonly kinds = new Map<VehicleKind, InstancedMesh[]>()
  /** A red bar across the stern of anything slowing. */
  private readonly brakes: InstancedMesh
  private readonly scratch = new Object3D()
  private readonly inverse = new Matrix4()
  private readonly eye = new Vector3()
  /** Made only for a road whose traffic has designs. */
  private readonly models: ModelFleet | null

  constructor(private readonly shape: Pick<RoadShape, 'oncoming'>, dressed = false) {
    for (const kind of Object.keys(VEHICLE_KINDS) as VehicleKind[]) {
      const meshes = build(this.kit, kind).children.map((part) => {
        const { geometry, material } = part as InstancedMesh
        return this.instanced(geometry, material as Material, FLEET_CAPACITY)
      })
      this.kinds.set(kind, meshes)
    }
    this.models = dressed ? new ModelFleet(this.kit, shape) : null
    if (this.models) this.group.add(this.models.group)
    this.brakes = this.instanced(this.kit.own(new BoxGeometry(1, 1, 1)), this.kit.light('#ef4444'), FLEET_CAPACITY)
  }

  private instanced(geometry: BufferGeometry, material: Material, capacity: number): InstancedMesh {
    const mesh = this.kit.own(new InstancedMesh(geometry, material, capacity))
    mesh.count = 0
    // Spread along kilometres of road: there is no useful bounding sphere.
    mesh.frustumCulled = false
    this.group.add(mesh)
    return mesh
  }

  /**
   * Draws each vehicle where the simulation has it. One that the camera is
   * inside is left out: a hauler close behind would otherwise fill the screen
   * with its insides. `blink` is which half of its beat a flashing lamp is in.
   */
  update(vehicles: readonly Lifted[], camera: Vector3, place: Place, blink = true): void {
    this.models?.begin()
    const used = new Map<VehicleKind, number>()
    let braking = 0
    const { scratch } = this
    for (const vehicle of vehicles) {
      if (this.models && vehicle.model) {
        this.models.draw(vehicle, camera, place, blink)
        continue
      }
      const { kind } = vehicle
      const index = used.get(kind) ?? 0
      if (index >= FLEET_CAPACITY) continue
      if (vehicle.opposing) {
        place(scratch, vehicle.distance, this.shape.oncoming(vehicle), 0, 'back')
      } else if (vehicle.across) {
        place(scratch, vehicle.distance, vehicle.lateral, 0, vehicle.across > 0 ? 'right' : 'left')
      } else {
        place(scratch, vehicle.distance, vehicle.lateral, 0)
      }
      scratch.updateMatrix()
      const { width, height } = VEHICLE_SIZE[kind]
      this.eye.copy(camera).applyMatrix4(this.inverse.copy(scratch.matrix).invert())
      if (
        Math.abs(this.eye.x) < width / 2 + 3 &&
        Math.abs(this.eye.y) < height + 3 &&
        Math.abs(this.eye.z) < vehicle.length / 2 + 4
      ) {
        continue
      }
      for (const mesh of this.kinds.get(kind)!) mesh.setMatrixAt(index, scratch.matrix)
      used.set(kind, index + 1)
      if (vehicle.braking && braking < FLEET_CAPACITY) {
        scratch.translateZ(vehicle.length / 2 + 0.5)
        scratch.scale.set(width, 1.2, 0.6)
        scratch.updateMatrix()
        this.brakes.setMatrixAt(braking++, scratch.matrix)
        scratch.scale.set(1, 1, 1)
      }
    }
    for (const [kind, meshes] of this.kinds) for (const mesh of meshes) show(mesh, used.get(kind) ?? 0)
    show(this.brakes, braking)
    this.models?.end()
  }

  /** Distant shapes go first on a slow device. Nobody leaves the road for it, and nobody's signals do. */
  setDetail(full: boolean): void {
    if (!this.models) return
    this.models.detail = full ? DETAIL : LOW_DETAIL
    this.models.glow = full
  }

  /** What the designs came to last time, for the checks. */
  counts(): ReturnType<ModelFleet['counts']> | undefined {
    return this.models?.counts()
  }

  /** How many of a kind were drawn last. */
  drawn(kind: VehicleKind): number {
    return this.kinds.get(kind)![0].count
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
