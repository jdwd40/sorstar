import {
  AdditiveBlending,
  BoxGeometry,
  BufferAttribute,
  Color,
  CylinderGeometry,
  DoubleSide,
  DynamicDrawUsage,
  Group,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  MeshBasicMaterial,
  MeshLambertMaterial,
  Object3D,
  PlaneGeometry,
  Vector3,
  type BufferGeometry,
  type IUniform,
  type Material,
  type Texture,
} from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { LIVERIES, SMALL_FAST, VEHICLE_MODELS, isSmallFast, type TrafficVehicle, type VehicleModelId } from '../../../flight'
import type { Lifted } from '../recoveryScene'
import { tint, type Kit } from './kit'
import type { RoadShape } from './roadShape'
import { GLASS, KEEL, LAYERS, buildUnit, type UnitShape } from './vehicleShapes'
import type { Place, Way } from './vehicles'
import { AIR } from './veil'

/**
 * The vehicles of a keep-left road: each its own design, in its owner's
 * colours, every trailer where the flight model has it.
 *
 * Detail goes with distance. Close by a vehicle is all there, seams, hinges,
 * name and all; past `detail` it is a box in the right colour and size; past
 * `HAZE` it is lost in the fog. Its lamps, and what its indicators say, are
 * drawn at every distance and every setting.
 *
 * One design is one draw call however many of it there are and whoever owns
 * them, and one more for the fine parts of any that are close. The cars and the
 * small fast ones are light enough to share one: see `SHARED`.
 */

/** Nothing can be made out through the fog further off than this. */
const HAZE = 2700
/** Full shapes to here, as a rule, and names to a shorter distance. */
const DETAIL = 1300
const LOW_DETAIL = 650
const NAMES = 0.35
/** Seams, ribs and hinges, as a share of the same: they are finer than a pixel further off. */
const FINE = 0.26
/** Once something is drawn in full it stays so until it is this much further off, so nothing flickers at the line. */
const LINGER = 1.12
/** Lamps are drawn larger than life from here on, so that a brake or an indicator still shows half a mile away. */
const LAMP_REACH = 320
const LAMP_GROWTH = 2.6
/**
 * A vehicle some way ahead is drawn wider and taller than it is, by up to half,
 * and never wider than its own lane: at the distance the autopilot keeps, a
 * hauler would otherwise be a speck. Its length, its place and the gap to it
 * are always the true ones, and close by so is its size.
 */
export const LARGER = { from: 70, to: 170, most: 1.5, room: 28 } as const
export function enlarged(away: number, width: number): number {
  const most = Math.max(1, Math.min(LARGER.most, LARGER.room / width))
  return 1 + (most - 1) * Math.min(1, Math.max(0, (away - LARGER.from) / (LARGER.to - LARGER.from)))
}
/** The dark under a vehicle, just over the road's own markings. */
const SHADE = KEEL - 0.12
const SHADE_RANGE = 800

/**
 * Designs welded into a single mesh, so that however many of them are about they
 * are one draw call between them. Each point knows which design it belongs to,
 * each vehicle which it is, and the points of the others fold up to nothing.
 */
const SHARED: readonly VehicleModelId[] = ['runabout', 'coupe', 'space-car', ...SMALL_FAST]
const SHARED_ROOM = 128

/**
 * Headlights, seen from in front: by whoever looks back, or in a mirror. The
 * light carries further through the air than the vehicle does, and hardly gets
 * smaller with distance, so that it is there well before there is a shape.
 * The small fast ones have warmer and larger ones: the one to look out for is
 * told from the white lights of everyone else, and grows as it comes.
 */
const WARM = new Color('#ffc04d')
const BEAM = { reach: 1100, small: 2200, size: 3, near: 5, spread: 0.013, air: 0.45, flash: 1.8, between: 0.3 } as const

/** Vehicles of one design at a time. Trailers get as much for each one pulled. */
const ROOM = 64
const LAMPS = 900
const PLATES = 220

const PANE = tint(GLASS)
const AMBER = new Color('#ffb020')
const RED = new Color('#ff3b30')
const BEACON: Record<string, [Color, Color]> = {
  amber: [new Color('#ffb020'), new Color('#ffb020')],
  blue: [new Color('#3b82f6'), new Color('#ef4444')],
  red: [new Color('#ef4444'), new Color('#f8fafc')],
}
const DIM = 0.22
/** How bright the light round a lamp is, against the lamp itself. */
const HALO = 0.5
const HALOS = 400
/** Exhausts glow to here. */
const GLOWS = 420

/** Every vehicle of one design, welded into one mesh that takes two colours for each. */
interface Painted {
  mesh: InstancedMesh
  hull: InstancedBufferAttribute
  /** With which of the designs in the mesh it is as a fourth number. */
  stripe: InstancedBufferAttribute
  used: number
  room: number
}

interface Drawn {
  shape: UnitShape
  body: Painted
  near: Painted | null
  /** Its place among the designs that share its mesh. */
  which: number
}

/**
 * Paint for a welded vehicle: `coat` says whose colour a point takes. 0 is the
 * owner's hull colour, 1 their stripe, 2 its own, 3 its own and lit, and 4 is
 * the glass of a cab with somebody in it. Eight more for each design before it
 * in a mesh that several share. Close by, the bodywork has panels,
 * and dirt towards the road, unless `finely` is 0.
 */
function vehiclePaint(finely: IUniform<number>): MeshLambertMaterial {
  const material = new MeshLambertMaterial({ flatShading: true, vertexColors: true })
  material.onBeforeCompile = (shader) => {
    shader.uniforms.finely = finely
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', 'attribute float coat; attribute vec3 hullPaint; attribute vec4 stripePaint; varying float vLit; varying vec3 vBody;\n#include <common>')
      .replace(
        '#include <color_vertex>',
        `#include <color_vertex>
        float which = floor(coat / 8.0 + 0.01);
        vLit = coat - which * 8.0;
        if (vLit < 0.5) vColor.rgb *= hullPaint; else if (vLit < 1.5) vColor.rgb *= stripePaint.rgb;
        vBody = position;`,
      )
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n        if (abs(which - stripePaint.w) > 0.5) transformed = vec3(0.0);')
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', 'uniform float finely; varying float vLit; varying vec3 vBody;\n#include <common>')
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        if (vLit > 3.5) {
          // Light from the instruments below, and from a lamp in the roof.
          float up = fract((vBody.y - ${KEEL.toFixed(1)}) * 0.45);
          totalEmissiveRadiance += vec3(0.32, 0.17, 0.06) * (0.25 + 0.75 * up) + vec3(0.02, 0.1, 0.13) * (1.0 - up);
        } else if (vLit > 2.5) {
          totalEmissiveRadiance += diffuseColor.rgb;
          diffuseColor.rgb = vec3(0.0);
        } else if (finely > 0.5) {
          vec3 facing = abs(cross(dFdx(vBody), dFdy(vBody)));
          vec2 on = facing.y >= facing.x && facing.y >= facing.z ? vBody.xz : facing.x > facing.z ? vBody.zy : vBody.xy;
          vec2 pixel = max(fwidth(on), vec2(0.0005));
          float near = 1.0 - smoothstep(0.08, 0.32, max(pixel.x, pixel.y));
          if (near > 0.0) {
            vec2 size = vec2(3.2, 2.3);
            vec2 which = floor(on / size);
            vec2 away = (0.5 - abs(fract(on / size) - 0.5)) * size;
            vec2 seam = clamp((0.035 + pixel * 0.5 - away) / pixel, 0.0, 1.0) * min(vec2(1.0), 0.07 / pixel);
            float roll = fract(sin(dot(mod(which, 289.0), vec2(12.9898, 78.233))) * 43758.5453);
            float dirt = exp(-max(0.0, vBody.y - ${KEEL.toFixed(1)}) * 0.55) * (0.6 + 0.4 * sin(on.x * 1.9 + 2.0 * sin(on.x * 0.7)));
            diffuseColor.rgb *= 1.0 + near * ((roll - 0.5) * 0.12 - 0.34 * max(seam.x, seam.y));
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.045, 0.04, 0.035), near * 0.55 * dirt);
          }
        }`,
      )
  }
  material.customProgramCacheKey = () => 'vehicle-paint'
  return material
}

/** One geometry from the layers of a shape. The layers themselves are used up. `which` is its place in a shared mesh. */
function weld(layers: UnitShape['layers'], which = 0): BufferGeometry | null {
  const pieces = LAYERS.flatMap((layer, coat) => {
    const geometry = layers[layer]
    if (!geometry) return []
    const own = geometry.getAttribute('color')
    const coats = Float32Array.from({ length: own.count }, (_, i) => (layer === 'fixed' && PANE.every((c, k) => Math.abs(own.getComponent(i, k) - c) < 1e-4) ? 4 : coat) + which * 8)
    geometry.setAttribute('coat', new BufferAttribute(coats, 1))
    return [geometry]
  })
  const merged = pieces.length > 0 ? mergeGeometries(pieces) : null
  pieces.forEach((piece) => piece.dispose())
  return merged
}

/** The names, one under another on a single texture. */
// Small enough that every carrier's row fits a phone's 2048-pixel texture.
const ROW = { width: 384, height: 46 }

export class ModelFleet {
  readonly group = new Group()
  private readonly units = new Map<string, Drawn>()
  private readonly bodies = new Set<Painted>()
  private readonly nears = new Set<Painted>()
  private readonly far: InstancedMesh
  private readonly lamps: InstancedMesh
  private readonly plates = new Map<string, InstancedMesh>()
  private readonly paints = new Map<string, [Color, Color]>()
  private readonly finely: IUniform<number> = { value: 1 }
  private readonly paint = vehiclePaint(this.finely)
  private readonly jets: InstancedMesh
  private readonly halos: InstancedMesh
  private readonly shades: InstancedMesh
  private readonly scratch = new Object3D()
  private readonly part = new Object3D()
  private readonly matrix = new Matrix4()
  private readonly inverse = new Matrix4()
  private readonly eye = new Vector3()
  private readonly tone = new Color()
  private readonly burns = new Map<string, Color>()
  private lit = 0
  private boxes = 0
  private burning = 0
  private glowing = 0
  private shaded = 0
  /** Which parts were drawn in full, and finely, in the last picture and in this one. */
  private kept = { full: new Set<number>(), fine: new Set<number>() }
  private keeping = { full: new Set<number>(), fine: new Set<number>() }
  detail = DETAIL
  /** The soft light round lamps is the first thing a slow device does without. */
  private glow = true

  constructor(
    private readonly kit: Kit,
    private readonly shape: Pick<RoadShape, 'oncoming'>,
  ) {
    kit.own(this.paint)
    const cube = kit.own(new BoxGeometry(1, 1, 1))
    this.far = this.instanced(cube, kit.own(new MeshLambertMaterial({ flatShading: true })), 256, true)
    this.lamps = this.instanced(cube, kit.own(new MeshBasicMaterial()), LAMPS, true)
    this.jets = this.instanced(kit.own(new CylinderGeometry(0.5, 0.5, 1, 12).rotateX(Math.PI / 2)), kit.own(new MeshBasicMaterial()), 256, true)
    this.shades = this.instanced(kit.own(new PlaneGeometry(1, 1).rotateX(-Math.PI / 2)), kit.light('#04060f'), 256, false)
    const soft = { map: kit.glow, transparent: true, blending: AdditiveBlending, depthWrite: false, side: DoubleSide, fog: false }
    this.halos = this.instanced(kit.sheet, kit.own(new MeshBasicMaterial(soft)), HALOS, true)
    for (const { id, paint } of Object.values(LIVERIES)) this.paints.set(id, [new Color(paint[0]), new Color(paint[1])])
    this.paintNames()
    this.share(SHARED)
    for (const model of Object.values(VEHICLE_MODELS)) {
      if (SHARED.includes(model.id)) continue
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
    const near = weld(shape.near)
    this.keep(trailer ? `${id}+` : id, shape, this.painted(weld(shape.layers)!, room, this.bodies), near && this.painted(near, room, this.nears), 0)
  }

  /** Several rigid designs in one mesh. */
  private share(ids: readonly VehicleModelId[]): void {
    const shapes = ids.map((id) => buildUnit(id, false))
    const together = (of: 'layers' | 'near', into: Set<Painted>): Painted => {
      const pieces = shapes.flatMap((shape, which) => weld(shape[of], which) ?? [])
      const merged = mergeGeometries(pieces)
      pieces.forEach((piece) => piece.dispose())
      return this.painted(merged, SHARED_ROOM, into)
    }
    const [body, near] = [together('layers', this.bodies), together('near', this.nears)]
    ids.forEach((id, which) => this.keep(id, shapes[which], body, near, which))
  }

  private painted(geometry: BufferGeometry, room: number, into: Set<Painted>): Painted {
    const coat = (name: string, size: number) => {
      const attribute = new InstancedBufferAttribute(new Float32Array(room * size), size)
      attribute.setUsage(DynamicDrawUsage)
      geometry.setAttribute(name, attribute)
      return attribute
    }
    const [hull, stripe] = [coat('hullPaint', 3), coat('stripePaint', 4)]
    const made = { mesh: this.instanced(this.kit.own(geometry), this.paint, room, false), hull, stripe, used: 0, room }
    into.add(made)
    return made
  }

  private keep(key: string, shape: UnitShape, body: Painted, near: Painted | null, which: number): void {
    this.units.set(key, { shape, body, near, which })
    for (const tone of [shape.burn, shape.beam]) if (!this.burns.has(tone)) this.burns.set(tone, new Color(tone))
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
        g.fillRect(0, top, 10, ROW.height)
        g.fillRect(ROW.width - 10, top, 10, ROW.height)
        g.font = '800 32px system-ui, sans-serif'
        g.fillText(name.toUpperCase(), ROW.width / 2, top + ROW.height / 2 + 2, ROW.width - 36)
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

  /** The light in the air round a lamp, square to the road. It thins out with distance as the fog does. */
  private halo(color: Color, share: number, x: number, y: number, z: number, size: number, away: number): void {
    if (!this.glow || this.glowing >= HALOS || away > this.detail) return
    this.halos.setMatrixAt(this.glowing, this.at(x, y, z, size, size, 1))
    this.halos.setColorAt(this.glowing++, this.tone.copy(color).multiplyScalar(share * HALO * Math.exp(-((away * AIR) ** 2))))
  }

  private put(painted: Painted, which: number, [hull, stripe]: [Color, Color]): boolean {
    if (painted.used >= painted.room) return false
    painted.mesh.setMatrixAt(painted.used, this.scratch.matrix)
    hull.toArray(painted.hull.array, painted.used * 3)
    stripe.toArray(painted.stripe.array, painted.used * 4)
    painted.stripe.array[painted.used * 4 + 3] = which
    painted.used++
    return true
  }

  /** A slow device goes without distant shapes, the light round lamps, and panels and dirt. */
  setDetail(full: boolean): void {
    this.detail = full ? DETAIL : LOW_DETAIL
    this.glow = full
    this.finely.value = full ? 1 : 0
  }

  begin(): void {
    for (const painted of this.bodies) painted.used = 0
    for (const painted of this.nears) painted.used = 0
    for (const plate of this.plates.values()) plate.count = 0
    this.lit = this.boxes = this.burning = this.glowing = this.shaded = 0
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
    if (way === 'on' && !vehicle.parked) {
      const share = enlarged(away, width)
      // From the road up, so that it still stands on it.
      scratch.translateY(KEEL * (1 - share))
      scratch.scale.set(share, share, 1)
      scratch.updateMatrix()
    }

    const drawn = this.units.get(i === 0 ? id : `${id}+`)!
    const paint = this.paints.get(vehicle.livery ?? '') ?? this.paints.get('highways')!
    const key = vehicle.id * 8 + i
    const within = (reach: number, before: Set<number>, now: Set<number>): boolean => {
      if (away >= (before.has(key) ? reach * LINGER : reach)) return false
      now.add(key)
      return true
    }
    const { shape } = drawn
    if (within(this.detail, this.kept.full, this.keeping.full) && this.put(drawn.body, drawn.which, paint)) {
      if (drawn.near && within(this.detail * FINE, this.kept.fine, this.keeping.fine)) this.put(drawn.near, drawn.which, paint)
      if (away < this.detail * NAMES) this.name(vehicle, shape, width, length)
      this.burn(vehicle, shape, length, away)
    } else if (this.boxes < 256) {
      this.far.setMatrixAt(this.boxes, this.at(0, KEEL + height * 0.46, 0, width * 0.94, height * 0.92, length))
      this.far.setColorAt(this.boxes++, paint[0])
    }
    if (away < SHADE_RANGE && this.shaded < 256) {
      // On the road, however high the vehicle itself has been lifted.
      this.shades.setMatrixAt(this.shaded++, this.at(0, SHADE - (way === 'on' ? (vehicle.lift ?? 0) : 0), 0, width * 1.06, 1, length * 1.01))
    }
    if (i === 0 && way === 'on' && !vehicle.parked) this.beams(vehicle, shape, length, isSmallFast(id), blink, away)
    this.signals(vehicle, i === 0, i === count - 1, shape, width, height, length, VEHICLE_MODELS[id].beacon, blink, away)
    return true
  }

  /** Engines burn as hard as the vehicle is being driven: low while it brakes, barely lit when it is parked. */
  private burn(vehicle: TrafficVehicle, { jets, burn }: UnitShape, length: number, away: number): void {
    const effort = vehicle.parked ? 0.12 : vehicle.braking ? 0.3 : 0.5 + 0.5 * Math.min(1, Math.abs(vehicle.across ?? vehicle.speed) / 240)
    for (const { x, y, width, height } of jets) {
      if (this.burning >= 256) return
      this.jets.setMatrixAt(this.burning, this.at(x, y, length / 2 - 0.02, width, height, 0.24))
      this.jets.setColorAt(this.burning++, this.tone.copy(this.burns.get(burn)!).multiplyScalar(effort))
      // Not so far off that a line of traffic would fill the air with it.
      if (away < GLOWS) this.halo(this.burns.get(burn)!, effort * (1 - away / GLOWS), x, y, length / 2 + 0.6, Math.max(width, height) * 2.4, away)
    }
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

  /** Headlights, for a camera in front of them. A driver who has been cut up flashes them. */
  private beams(vehicle: Lifted, { heads, beam }: UnitShape, length: number, small: boolean, blink: boolean, away: number): void {
    if (away > (small ? BEAM.small : BEAM.reach)) return
    // `eye` is the camera from the vehicle's middle, and its nose is to -z.
    const ahead = -this.eye.z - length / 2
    // The chase camera is well behind the ship, so one that is beside it flashes whichever side it is seen from: a mirror sees its front.
    const seen = vehicle.cutUp ? 1 : Math.min(1, Math.max(0, ahead / Math.max(1, away) - 0.15) * 2)
    if (seen <= 0) return
    const flash = vehicle.cutUp ? (blink ? BEAM.flash : BEAM.between) : 1
    // Not close to, where the shape says it all and the light would hide it.
    const near = small ? BEAM.near * Math.min(1, away / 150) : 0
    const size = (BEAM.size + near + away * BEAM.spread) * (small ? 1 : 0.8) * Math.max(0.8, flash)
    const share = seen * Math.min(1.6, flash) * (small ? 1.2 : 0.6) * Math.exp(-((away * AIR * BEAM.air) ** 2))
    const tone = small ? WARM : this.burns.get(beam)!
    for (const { x, y } of heads) {
      if (this.glowing >= HALOS) return
      // Lifted a little as it spreads, or the road would cut the foot off it.
      this.halos.setMatrixAt(this.glowing, this.at(x, y + away * BEAM.spread * 0.3, -length / 2 - 0.5, size, size, 1))
      this.halos.setColorAt(this.glowing++, this.tone.copy(tone).multiplyScalar(share))
      if (vehicle.cutUp && blink) this.lamp(this.burns.get(beam)!, 1, x, y, -length / 2 - 0.2, 1.1, 0.8, 0.3)
    }
  }

  /** Brakes and indicators on the last part, beacons on the first. The part of a vehicle nobody can do without. */
  private signals(
    vehicle: TrafficVehicle,
    first: boolean,
    last: boolean,
    { brakes }: UnitShape,
    w: number,
    h: number,
    l: number,
    beacon: string,
    blink: boolean,
    away: number,
  ): void {
    const grown = Math.min(LAMP_GROWTH, Math.max(1, away / LAMP_REACH))
    if (vehicle.braking && last) {
      brakes.forEach(({ x, y, width, height }, k) => {
        // The bar between the clusters reaches as far as they do; it is only made taller.
        this.lamp(RED, 1, x, y, l / 2 + 0.2, k < 2 ? width * 1.1 : width, height * 1.3 * grown, 0.5)
        if (k < 2) this.halo(RED, 1, x, y, l / 2 + 0.7, Math.max(3, width * 3.4) * grown, away)
      })
    }
    const hazard = vehicle.parked && beacon === 'none'
    const { indicating } = vehicle
    if ((indicating || hazard) && (first || last)) {
      const size = Math.min(2.6, Math.max(1.3, w * 0.16)) * Math.sqrt(grown)
      for (const side of [-1, 1]) {
        if (!hazard && (indicating === 'left' ? -1 : 1) !== side) continue
        for (const end of [-1, 1]) {
          if (end < 0 ? !first : !last) continue
          const [x, y] = [side * (w / 2 + 0.2), KEEL + h * 0.42]
          this.lamp(AMBER, blink ? 1 : DIM, x, y, end * (l / 2 - 0.4), size, size, 1.6)
          if (blink) this.halo(AMBER, 1, x, y, end * (l / 2 + 0.7), size * 3.4, away)
        }
      }
    }
    if (first && beacon !== 'none') {
      const size = Math.max(1, w * 0.12)
      const z = -l * 0.28
      BEACON[beacon].forEach((tone, k) => {
        const [on, x, y] = [blink === (k === 0), (k ? 1 : -1) * w * 0.2, KEEL + h + size * 0.3]
        this.lamp(tone, on ? 1 : DIM, x, y, z, size * 1.5, size * 0.7, size)
        if (on) this.halo(tone, 1, x, y, z + size, size * 6, away)
      })
    }
  }

  end(): void {
    for (const painted of this.bodies) coats(painted)
    for (const painted of this.nears) coats(painted)
    for (const plate of this.plates.values()) flush(plate, plate.count)
    flush(this.far, this.boxes)
    flush(this.lamps, this.lit)
    flush(this.jets, this.burning)
    flush(this.halos, this.glowing)
    flush(this.shades, this.shaded)
    ;[this.kept, this.keeping] = [this.keeping, this.kept]
    this.keeping.full.clear()
    this.keeping.fine.clear()
  }

  /** What was drawn last, for the checks. `fine` are the shapes that had their seams and hinges on. */
  counts(): { shapes: number; fine: number; boxes: number; lamps: number; halos: number; jets: number } {
    let shapes = 0
    let fine = 0
    for (const { used } of this.bodies) shapes += used
    for (const { used } of this.nears) fine += used
    return { shapes, fine, boxes: this.boxes, lamps: this.lit, halos: this.glowing, jets: this.burning }
  }
}

function coats({ mesh, hull, stripe, used }: Painted): void {
  flush(mesh, used)
  if (used === 0) return
  for (const coat of [hull, stripe]) {
    coat.clearUpdateRanges()
    coat.addUpdateRange(0, used * coat.itemSize)
    coat.needsUpdate = true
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
