import { BufferAttribute, type BufferGeometry, Group, Matrix4, Mesh, MeshBasicMaterial, MeshLambertMaterial, Object3D, type Material } from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import {
  WORKS_EDITION,
  editionOf,
  eventsNow,
  laneCentre,
  offRoad,
  opposingCentre,
  scenesStanding,
  sectionAt,
  shutLanes,
  type FlightRoute,
  type Road,
  type RoadEvent,
  type RoadsideScene,
  type RouteConditions,
} from '../../../flight'
import { hashString } from '../../../utils/hash'
import { Kit } from './kit'
import type { RoadPath } from './roadPath'
import type { Place } from './vehicles'

/**
 * What stands round a roadside scene (#158): cones, a warning triangle, work
 * lights, people in suits, their tools, and the sparks where they are welding.
 * The vehicles are traffic's (`sceneCast`) and are drawn with the rest of it.
 *
 * None of it is in a lane, and none of it decides anything. A scene goes the
 * moment the flight model says the ship needs the shoulder there.
 */

const RANGE = 2800
/** The road's surface, in a model's own metres. */
const GROUND = -4

export type PropKind = 'cone' | 'triangle' | 'tower' | 'crew' | 'welder' | 'sparks' | 'crates' | 'ramp' | 'patch' | 'board'

export interface SceneProp {
  kind: PropKind
  /** Route metres. */
  distance: number
  /** Metres outside the edge of the slow lane, on the scene's own side of the road. Never less than 2. */
  out: number
  /** Which of a kind's looks it has. */
  nth: number
}

/**
 * Where everything in a scene stands, the same each time it is asked. Cones keep to a line just outside
 * the lane's edge; everything else is further out than that.
 */
export function sceneProps(scene: RoadsideScene, seed: number): SceneProp[] {
  const d0 = scene.start
  const props: SceneProp[] = []
  const add = (kind: PropKind, along: number, out: number, nth = 0) => props.push({ kind, distance: d0 + along, out, nth })
  const pick = (what: string, among: number): number => hashString(`props:${seed}:${scene.id}:${what}`) % among
  /** A slanting row that closes the shoulder off, then a line along the lane's edge. */
  const cones = (from: number, to: number) => {
    for (let i = 0; i < 4; i++) add('cone', from + i * 9, 11 - i * 2.8)
    for (let along = from + 40; along <= to; along += 28) add('cone', along, 2.6)
  }
  switch (scene.kind) {
    case 'stranded':
      add('triangle', 6, 8)
      cones(14, 196)
      // The driver, out of the cab and behind the truck, with the kit out.
      add('crew', 36, 12, pick('driver', 4))
      add('crates', 30, 19, pick('kit', 2))
      if (pick('mate', 2)) add('crew', 186, 16, pick('mate-look', 4))
      break
    case 'recovery':
      add('triangle', 4, 8)
      cones(12, 236)
      add('tower', 40, 27)
      // Up the ramp and onto the deck: the truck's rear is at 105.
      add('ramp', 94, 12.5)
      add('crew', 96, 27, 1)
      add('crew', 60, 26, 2)
      add('crates', 190, 22, 1)
      add('crew', 200, 14, pick('driver', 4))
      break
    case 'crew':
      add('board', 8, 9)
      cones(18, 232)
      add('crates', 100, 9, 0)
      add('tower', 128, 8)
      add('welder', 150, 12.2)
      add('sparks', 150, 14.6)
      add('crew', 166, 10, 0)
      add('crew', 118, 12, 3)
      add('tower', 205, 8)
      add('welder', 198, 12.2, 1)
      add('sparks', 198, 14.6, 1)
      add('crates', 222, 9, 1)
      break
    case 'far-works':
      cones(120, 400)
      add('board', 400, 9)
      add('patch', 185, 8)
      add('patch', 265, 8)
      add('tower', 150, 12)
      add('tower', 225, 12)
      add('tower', 300, 12)
      add('welder', 190, 9)
      add('sparks', 190, 6.6)
      add('welder', 268, 9, 1)
      add('sparks', 268, 6.6, 1)
      add('crew', 160, 11, 0)
      add('crew', 240, 13, 1)
      add('crew', 290, 10, 2)
      add('crates', 215, 13, 0)
      break
  }
  return props
}

export interface EventProp {
  kind: PropKind
  distance: number
  /** Metres across the road, inside a shut lane. */
  lateral: number
  nth: number
}

/**
 * What stands inside the shut lanes of something in the way, besides the cones, the arrow board and
 * the vehicles it always had: work lights, a crew, their tools, a weld. All of it at least four metres
 * inside the lane's own edges, so nothing reaches into a lane that is open.
 */
export function eventProps({ road }: FlightRoute, event: RoadEvent, seed: number): EventProp[] {
  const lanes = shutLanes(road, event)
  if (lanes.length === 0) return []
  const props: EventProp[] = []
  const pick = (what: string, among: number): number => hashString(`props:${seed}:${event.id}:${what}`) % among
  // The lane furthest from the traffic going by, and the side of it that is.
  const centres = lanes.map((lane) => laneCentre(road, lane))
  const open = event.shut[0] > 0 ? -road.outward : road.outward
  const lane = open > 0 ? Math.min(...centres) : Math.max(...centres)
  const add = (kind: PropKind, along: number, across: number, nth = 0) => {
    if (event.start + along < event.end - 30) props.push({ kind, distance: event.start + along, lateral: lane - open * across, nth })
  }
  switch (event.kind) {
    case 'roadworks':
      // Round each dig (`RoadHazards.dig`: every 180 m from 160): lamps, two or three people, and a weld at every other one.
      for (let at = 160, n = 0; at < event.end - event.start - 40; at += 180, n++) {
        add('tower', at - 52, 11)
        add('crew', at - 44, 3, pick(`a${n}`, 4))
        add('crew', at + 46, -4, pick(`b${n}`, 4))
        add('crates', at - 60, -2, n)
        if (n % 2 === 0) {
          add('welder', at + 52, 6, n)
          add('sparks', at + 52, 8.6, n)
        }
      }
      break
    case 'closure':
      for (let at = 150, n = 0; at < event.end - event.start - 60; at += 260, n++) {
        add('tower', at, 11)
        add('crew', at + 14, 4, pick(`a${n}`, 4))
        add('welder', at + 40, 2, n)
        add('sparks', at + 40, 4.6, n)
        add('crates', at + 26, -5, n)
        add('crew', at + 70, -3, pick(`b${n}`, 4))
      }
      break
    case 'breakdown':
      // Behind the vehicle: a triangle, and whoever was in it.
      add('triangle', 4, 6)
      add('crew', 22, 10, pick('driver', 4))
      add('crates', 24, -8, pick('kit', 2))
      break
    case 'incident':
      // Beyond the patrol and the rescue tender (30 to about 110): lamps on it, and the crews.
      add('tower', 122, 10)
      add('crew', 132, 2, 0)
      add('crew', 146, -6, 2)
      add('crates', 138, 8, 1)
      add('crew', 170, 4, 1)
      break
  }
  return props
}

/** Lateral of a place `out` metres outside the slow lane's edge, on the ship's side or the other carriageway's. */
export function besideRoad(road: Road, distance: number, out: number, far: boolean): number {
  const edge = road.laneWidth / 2 + out
  if (!far) return laneCentre(road, road.slow) + edge * road.outward
  return opposingCentre(road, distance, sectionAt(road, distance).lanes - 1) - edge * road.outward
}

/** One scene, welded: what stands still, what flashes, and each weld's sparks. */
interface Staged {
  /** One of the two: a scene beside the road, or the dressing of something in the way. */
  scene?: RoadsideScene
  event?: RoadEvent
  start: number
  end: number
  far: boolean
  /** Where the whole of it hangs from, at its start. */
  lateral: number
  model: Group
  flash: Object3D
  sparks: { model: Object3D; nth: number }[]
}

const SUITS = ['#f97316', '#facc15', '#fb923c', '#a3e635']
const ANCHOR_OUT = 10

export class RoadsideScenes {
  readonly group = new Group()
  private readonly kit = new Kit()
  private readonly staged: Staged[] = []
  private readonly gone = new Set<string>()
  /** The two surfaces everything is welded into: painted and lit. The colours are in the geometry. */
  private readonly paint = this.kit.own(new MeshLambertMaterial({ vertexColors: true, flatShading: true }))
  private readonly glow = this.kit.own(new MeshBasicMaterial({ vertexColors: true }))

  constructor(
    private readonly route: FlightRoute,
    private readonly path: RoadPath,
    private readonly conditions: Pick<RouteConditions, 'scenes' | 'events'>,
    seed: number,
  ) {
    for (const scene of conditions.scenes) {
      const far = scene.side === 'far'
      const props = sceneProps(scene, seed).map((prop) => ({ ...prop, lateral: besideRoad(route.road, prop.distance, prop.out, far) }))
      this.stage({ scene, start: scene.start, end: scene.end, far, lateral: besideRoad(route.road, scene.start, ANCHOR_OUT, far) }, props)
    }
    // A journey of the first edition keeps its works as bare as it set out with.
    for (const event of editionOf(route) >= WORKS_EDITION ? conditions.events : []) {
      const props = eventProps(route, event, seed)
      if (props.length > 0) this.stage({ event, start: event.start, end: event.end, far: false, lateral: props[0].lateral }, props)
    }
  }

  /** Welds one scene's parts into a model that hangs from its start. */
  private stage(what: Pick<Staged, 'scene' | 'event' | 'start' | 'end' | 'far' | 'lateral'>, props: readonly EventProp[]): void {
    const { far } = what
    const home = this.pose(what.start, what.lateral, far).invert()
    const still = new Group()
    const flash = new Group()
    const sparks: Staged['sparks'] = []
    /** Hangs a part where the road is at its own place, so a long scene follows a bend. */
    const hang = (parent: Group, part: Object3D, { distance, lateral }: EventProp): Object3D => {
      part.matrixAutoUpdate = false
      part.matrix.copy(home).multiply(this.pose(distance, lateral, far))
      parent.add(part)
      return part
    }
    props.forEach((prop, i) => {
      if (prop.kind === 'cone') {
        hang(still, this.cone(), prop)
        // Every other cone has a lamp.
        if (i % 2 === 0) hang(flash, this.lamp(), prop)
        return
      }
      hang(still, this.build(prop.kind, prop.nth), prop)
      if (prop.kind === 'triangle' || prop.kind === 'board') hang(flash, this.lit(prop.kind), prop)
      if (prop.kind === 'sparks') {
        const fly = new Group()
        fly.add(this.fuse(this.flying()))
        sparks.push({ model: hang(new Group(), fly, prop), nth: i + Math.round(prop.distance) })
      }
    })
    const model = new Group()
    const lit = this.fuse(flash)
    model.add(this.fuse(still), lit)
    for (const spark of sparks) {
      // Its place is in its matrix; what flickers is the model inside it.
      model.add(spark.model)
      spark.model = spark.model.children[0]
    }
    model.traverse((part) => (part.frustumCulled = false))
    model.visible = false
    this.staged.push({ ...what, model, flash: lit, sparks })
    this.group.add(model)
  }

  /** How many scenes there are to draw. */
  get count(): number {
    return this.conditions.scenes.length
  }

  /**
   * Welds parts that never move apart into as few meshes as there are kinds of surface: everything
   * painted into one, everything lit into another, each carrying its colours in its corners. A crew
   * of twenty colours then costs two draw calls, not twenty. Hazes keep their own material.
   */
  private fuse(parts: Object3D): Group {
    parts.updateMatrixWorld(true)
    const painted: BufferGeometry[] = []
    const lit: BufferGeometry[] = []
    const other = new Map<Material, BufferGeometry[]>()
    parts.traverse((part) => {
      if (!(part instanceof Mesh)) return
      const source = part.geometry as BufferGeometry
      const piece = (source.index ? source.toNonIndexed() : source.clone()).applyMatrix4(part.matrixWorld)
      const material = part.material as Material
      const plain = (material instanceof MeshLambertMaterial || material instanceof MeshBasicMaterial) && !material.map && !material.transparent
      if (!plain) {
        other.set(material, [...(other.get(material) ?? []), piece])
        return
      }
      const { r, g, b } = material.color
      const corners = piece.getAttribute('position').count
      const colours = new Float32Array(corners * 3)
      for (let i = 0; i < corners; i++) colours.set([r, g, b], i * 3)
      piece.setAttribute('color', new BufferAttribute(colours, 3))
      ;(material instanceof MeshLambertMaterial ? painted : lit).push(piece)
    })
    const welded = new Group()
    const add = (pieces: BufferGeometry[], material: Material) => {
      const merged = pieces.length > 0 ? mergeGeometries(pieces) : null
      if (merged) welded.add(new Mesh(this.kit.own(merged), material))
      for (const piece of pieces) piece.dispose()
    }
    add(painted, this.paint)
    add(lit, this.glow)
    for (const [material, pieces] of other) add(pieces, material)
    return welded
  }

  /** Where a thing beside the road stands and which way it faces, as `HighwayScene.place` has it. */
  private pose(distance: number, lateral: number, far: boolean): Matrix4 {
    const p = this.path.offset(distance, lateral, far ? this.path.shape.otherHeight : 0)
    const at = new Object3D()
    at.position.set(p.x, p.y, p.z)
    at.rotation.set(far ? -p.pitch : p.pitch, (far ? Math.PI : 0) - p.heading, 0, 'YXZ')
    at.updateMatrix()
    return at.matrix.clone()
  }

  private cone(): Group {
    const { kit } = this
    const parts = new Group()
    kit.add(parts, kit.cone, kit.paint('#f97316'), [0, GROUND + 1.5, 0], [1.1, 3.4, 1.1])
    kit.add(parts, kit.box, kit.paint('#f8fafc'), [0, GROUND + 1.3, 0], [1.5, 0.6, 1.5])
    kit.add(parts, kit.box, kit.paint('#7c2d12'), [0, GROUND - 0.1, 0], [2.6, 0.4, 2.6])
    return parts
  }

  private lamp(): Group {
    const parts = new Group()
    this.kit.add(parts, this.kit.box, this.kit.light('#fbbf24'), [0, GROUND + 3.5, 0], [1, 1, 1])
    return parts
  }

  private build(kind: PropKind, nth: number): Group {
    switch (kind) {
      case 'crew':
        return this.person(nth, nth % 2 ? 'reach' : 'stand')
      case 'welder':
        return this.person(nth + 1, 'kneel')
      case 'tower':
        return this.tower()
      case 'triangle':
        return this.stand(3.2)
      case 'board':
        return this.arrowless()
      case 'sparks':
        return this.weld()
      case 'crates':
        return this.crates(nth)
      case 'ramp':
        return this.ramp()
      case 'patch':
        return this.patch()
      default:
        return new Group()
    }
  }

  /**
   * Someone in a pressure suit, about five and a half metres tall: on this road a cone is three and a
   * truck fifteen, and anything smaller could not be seen from a cab.
   */
  private person(look: number, pose: 'stand' | 'reach' | 'kneel'): Group {
    const { kit } = this
    const parts = new Group()
    const suit = kit.paint(SUITS[look % SUITS.length])
    const dark = kit.paint('#1f2937')
    const band = kit.light('#f8fafc')
    const kneel = pose === 'kneel'
    const hip = GROUND + (kneel ? 1.3 : 2.4)
    for (const x of [-0.55, 0.55]) {
      if (kneel) {
        kit.add(parts, kit.box, dark, [x, GROUND + 0.5, 0.7], [0.8, 0.8, 2.2])
        kit.add(parts, kit.box, dark, [x, GROUND + 0.9, -0.3], [0.8, 1.2, 0.8])
      } else kit.add(parts, kit.box, dark, [x, GROUND + 1.2, 0], [0.8, 2.4, 0.8])
      kit.add(parts, kit.box, dark, [x, GROUND + 0.25, -0.3], [0.9, 0.5, 1.5])
    }
    const upper = new Group()
    upper.position.set(0, hip, 0)
    upper.rotation.x = pose === 'stand' ? 0 : kneel ? -0.5 : -0.25
    parts.add(upper)
    kit.add(upper, kit.box, suit, [0, 1.1, 0], [2, 2.2, 1.2])
    kit.add(upper, kit.box, band, [0, 0.7, 0], [2.06, 0.34, 1.26])
    kit.add(upper, kit.box, band, [0, 1.7, 0], [2.06, 0.22, 1.26])
    // Air on the back, and a lamp on it that shows from behind.
    kit.add(upper, kit.box, kit.paint('#94a3b8'), [0, 1.2, 0.95], [1.4, 1.7, 0.7])
    kit.add(upper, kit.box, kit.light('#f87171'), [0, 1.9, 1.34], [0.5, 0.3, 0.1])
    for (const x of [-1.3, 1.3]) {
      const arm = kit.add(upper, kit.box, suit, [x, pose === 'stand' ? 1.1 : 1.5, pose === 'stand' ? 0 : -0.9], [0.6, pose === 'stand' ? 2 : 0.6, pose === 'stand' ? 0.6 : 2])
      arm.rotation.x = pose === 'reach' ? 0.3 : 0
      kit.add(upper, kit.box, dark, [x, pose === 'stand' ? 0 : 1.5 + (pose === 'reach' ? 0.3 : 0), pose === 'stand' ? 0 : -2], [0.66, 0.5, 0.66])
    }
    kit.add(upper, kit.bead, kit.paint('#f1f5f9'), [0, 2.95, 0], [0.82, 0.82, 0.82])
    kit.add(upper, kit.box, kit.light('#38bdf8'), [0, 3, -0.66], [1, 0.5, 0.3])
    if (pose !== 'stand') {
      // The tool in hand: a torch, or a bar with a lamp on it.
      kit.add(upper, kit.box, kit.paint('#475569'), [0, 1.5, -2.4], [0.4, 0.4, 1.6])
      kit.add(upper, kit.box, kit.light('#fde047'), [0, 1.5, -3.3], [0.3, 0.3, 0.3])
    }
    return parts
  }

  /** A mast on a trailer with its lamps turned on the work. */
  private tower(): Group {
    const { kit } = this
    const parts = new Group()
    kit.add(parts, kit.box, kit.paint('#eab308'), [0, GROUND + 1.2, 0], [3.4, 1.8, 6])
    kit.add(parts, kit.box, kit.paint('#1f2937'), [0, GROUND + 0.3, 0], [4.4, 0.5, 2])
    kit.add(parts, kit.box, kit.paint('#94a3b8'), [0, GROUND + 9.5, 0], [0.7, 15, 0.7])
    kit.add(parts, kit.box, kit.paint('#334155'), [0, GROUND + 17.4, 0], [7, 2.8, 1])
    for (const x of [-2.6, -0.9, 0.9, 2.6]) {
      for (const z of [-0.56, 0.56]) kit.add(parts, kit.box, kit.light('#fef9c3'), [x, GROUND + 17.4, z], [1.4, 2.2, 0.12])
    }
    kit.haze(parts, '#fef3c7', 0.5, [0, GROUND + 17.4, -0.7], [26, 20])
    kit.haze(parts, '#fef3c7', 0.5, [0, GROUND + 17.4, 0.7], [26, 20])
    // What it lights on the ground.
    const pool = new Group()
    pool.rotation.x = -Math.PI / 2
    pool.position.set(0, GROUND + 0.12, 0)
    kit.haze(pool, '#fde68a', 0.22, [0, 0, 0], [44, 70])
    parts.add(pool)
    return parts
  }

  /** The legs of a warning triangle; the triangle itself flashes. */
  private stand(height: number): Group {
    const { kit } = this
    const parts = new Group()
    kit.add(parts, kit.box, kit.paint('#475569'), [0, GROUND + height / 2, 0], [0.4, height, 0.4])
    kit.add(parts, kit.box, kit.paint('#1f2937'), [0, GROUND + 0.2, 0], [3, 0.4, 3])
    return parts
  }

  /** A trailer board with a row of amber lamps: works here. */
  private arrowless(): Group {
    const { kit } = this
    const parts = new Group()
    kit.add(parts, kit.box, kit.paint('#111827'), [0, GROUND + 7.5, 0], [12, 6, 0.8])
    for (const x of [-4, 4]) kit.add(parts, kit.box, kit.paint('#475569'), [x, GROUND + 2.3, 0], [0.8, 4.6, 0.8])
    kit.add(parts, kit.box, kit.paint('#eab308'), [0, GROUND + 0.8, 0], [10, 1.2, 3.4])
    for (const x of [-4.2, -1.4, 1.4, 4.2]) kit.add(parts, kit.box, kit.light('#92400e'), [x, GROUND + 7.5, 0.5], [1.6, 1.6, 0.3])
    return parts
  }

  /** The lit half of a triangle or a board. */
  private lit(kind: PropKind): Group {
    const { kit } = this
    const parts = new Group()
    const amber = kit.light('#fbbf24')
    if (kind === 'triangle') {
      const y = GROUND + 4.6
      kit.add(parts, kit.box, amber, [0, y - 1.6, 0], [4.4, 0.5, 0.3])
      for (const side of [-1, 1]) {
        const bar = kit.add(parts, kit.box, amber, [side * 1.1, y + 0.3, 0], [0.5, 4.4, 0.3])
        bar.rotation.z = side * 0.52
      }
      kit.haze(parts, '#fbbf24', 0.45, [0, y, 0.4], [12, 12])
    } else {
      for (const x of [-4.2, -1.4, 1.4, 4.2]) kit.add(parts, kit.box, amber, [x, GROUND + 7.5, 0.6], [1.9, 1.9, 0.3])
      kit.haze(parts, '#fbbf24', 0.4, [0, GROUND + 7.5, 0.9], [24, 12])
    }
    return parts
  }

  /** The steady part of a weld: the white of the arc. */
  private weld(): Group {
    const { kit } = this
    const parts = new Group()
    kit.add(parts, kit.bead, kit.light('#e0f2fe'), [0, GROUND + 1.4, 0], [0.5, 0.5, 0.5])
    kit.haze(parts, '#bae6fd', 0.6, [0, GROUND + 1.6, 0], [9, 9])
    return parts
  }

  /** And the part that moves: sparks thrown off it. */
  private flying(): Group {
    const { kit } = this
    const parts = new Group()
    const hot = kit.light('#fde047')
    const hotter = kit.light('#fff7ed')
    for (let i = 0; i < 9; i++) {
      const a = i * 2.4
      const r = 0.8 + (i % 4) * 0.7
      kit.add(parts, kit.box, i % 3 ? hot : hotter, [Math.cos(a) * r, GROUND + 1.4 + Math.abs(Math.sin(a * 1.7)) * (0.6 + r), Math.sin(a) * r], [0.22, 0.22, 0.5])
    }
    kit.haze(parts, '#fde68a', 0.7, [0, GROUND + 1.8, 0], [16, 14])
    return parts
  }

  /** Tools left where they are wanted: cases, a cable drum, a generator with a lamp on it. */
  private crates(nth: number): Group {
    const { kit } = this
    const parts = new Group()
    kit.add(parts, kit.box, kit.paint('#b45309'), [-1.6, GROUND + 0.9, 0], [2.6, 1.8, 2])
    kit.add(parts, kit.box, kit.paint('#f8fafc'), [-1.6, GROUND + 1.9, 0], [2.7, 0.2, 2.1])
    kit.add(parts, kit.box, kit.paint('#334155'), [1.6, GROUND + 0.7, 0.6], [2, 1.4, 1.6])
    if (nth % 2) {
      const drum = kit.add(parts, kit.tube, kit.paint('#dc2626'), [2, GROUND + 1.3, -2.6], [1.3, 1.6, 1.3])
      drum.rotation.z = Math.PI / 2
      kit.add(parts, kit.box, kit.paint('#111827'), [-1, GROUND + 0.1, -2.6], [5, 0.16, 0.3])
    } else {
      kit.add(parts, kit.box, kit.paint('#eab308'), [1.4, GROUND + 1.1, -2.8], [2.8, 2.2, 2])
      kit.add(parts, kit.box, kit.light('#4ade80'), [0.4, GROUND + 1.8, -3.82], [0.4, 0.3, 0.1])
    }
    return parts
  }

  /** Two rails from the road up to a recovery truck's deck, and the line that pulls the casualty aboard. Nose to -z. */
  private ramp(): Group {
    const { kit } = this
    const parts = new Group()
    const [run, rise] = [24, 4.4]
    for (const x of [-4.4, 4.4]) {
      const rail = kit.add(parts, kit.box, kit.paint('#eab308'), [x, GROUND + rise / 2, 0], [2.2, 0.5, Math.hypot(run, rise)])
      rail.rotation.x = Math.atan2(rise, run)
      kit.add(parts, kit.box, kit.paint('#1f2937'), [x, GROUND + rise / 2, 0], [2.4, 0.3, 1])
    }
    const line = kit.add(parts, kit.box, kit.light('#e2e8f0'), [0, GROUND + rise + 1.2, -6], [0.18, 0.18, 34])
    line.rotation.x = 0.06
    return parts
  }

  /** Road taken up for mending, boarded at both ends. */
  private patch(): Group {
    const { kit } = this
    const parts = new Group()
    kit.add(parts, kit.box, kit.paint('#0c0a09'), [0, GROUND + 0.06, 0], [9, 0.2, 54])
    for (const z of [-28, 28]) {
      kit.add(parts, kit.box, kit.paint('#f97316'), [0, GROUND + 1.6, z], [9, 1.2, 0.5])
      kit.add(parts, kit.box, kit.paint('#f8fafc'), [0, GROUND + 1.6, z + 0.1], [3, 1.22, 0.5])
    }
    for (let i = 0; i < 3; i++) kit.add(parts, kit.box, kit.paint(i % 2 ? '#64748b' : '#94a3b8'), [i * 2.6 - 2.6, GROUND + 1, 8], [2.2, 2, 14])
    return parts
  }

  /**
   * `events` is whatever has shut the road because of the ship itself: a collision's own closure.
   * `still` is the pilot's wish for less motion: sparks then glow without flying.
   */
  update(
    now: { distance: number; lateral: number; elapsedMs: number },
    events: readonly RoadEvent[],
    place: Place,
    blink: boolean,
    still: boolean,
  ): void {
    const ship = { distance: now.distance, offRoad: offRoad(this.route.road, now) }
    const standing = new Set<RoadsideScene | RoadEvent>([
      ...scenesStanding(this.conditions.scenes, events, ship, this.gone),
      ...eventsNow(this.conditions.events, now.elapsedMs, now.distance),
    ])
    const beat = Math.floor(now.elapsedMs / 70)
    for (const { scene, event, start, end, far, lateral, model, flash, sparks } of this.staged) {
      model.visible = standing.has((scene ?? event)!) && end > now.distance - RANGE && start < now.distance + RANGE
      if (!model.visible) continue
      place(model, start, lateral, 0, far ? 'back' : 'on')
      flash.visible = blink
      for (const spark of sparks) {
        // A new throw of sparks every beat, and now and then none.
        const throwOf = hashString(`${spark.nth}:${beat}`) % 100
        spark.model.visible = still || throwOf > 22
        spark.model.rotation.y = still ? 0 : throwOf * 0.4
        const size = still ? 0.8 : 0.5 + (throwOf % 10) / 9
        spark.model.scale.set(size, size, size)
      }
    }
  }

  dispose(): void {
    this.group.removeFromParent()
    this.group.clear()
    this.kit.dispose()
  }
}
