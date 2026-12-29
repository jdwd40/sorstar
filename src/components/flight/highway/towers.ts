import {
  BoxGeometry,
  Color,
  CylinderGeometry,
  DynamicDrawUsage,
  Euler,
  Group,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  Quaternion,
  ShaderMaterial,
  SphereGeometry,
  Vector3,
  type BufferGeometry,
} from 'three'
import { MERGE_LENGTH, SLIP_LENGTH, fastLane, laneCentre, type FlightRoute } from '../../../flight'
import { hashString } from '../../../utils/hash'
import { SKY_GLSL, type SkyLight } from './horizon'
import { sequence, type Kit } from './kit'
import type { RoadPath, RoadPoint } from './roadPath'
import { smooth } from './roadShape'
import { chooseBuild, raise, townOf, type Part, type Town } from './skylines'
import { CROSSING_ROOM, stageSpots } from './stages'
import { worldLook } from './worlds'

/**
 * The towns beside the highway: blocks of buildings on decks that stand on
 * piers going down out of sight. Closest together near a port, fewer and lower
 * with distance from it, and now and then a small group on the open road.
 *
 * Where they stand is worked out once, from the route alone. What is near the
 * ship is drawn in five calls at most: one for each shape there is, and one each for the
 * plainer rounds and domes that do further off.
 */

/** The nearest a block comes to the edge of a road, clear of patrols, cameras and pull-overs. */
export const ROADSIDE = 58
/** Beside a port its own yards come first: this far from the slip on that side, and from the far road on the other. */
const PORT_LONG = 1400
const PORT_ROOM = { slip: 500, far: 350 }
/** Past the port and the town that belongs to it, the road goes on between towers to here. */
const BEYOND = { from: 1080, to: 2700 }
/** Beside the way in and out of a service stop. */
const STOP_ROOM = 250
const TUNNEL_ROOM = 150

/** Rows back from the road: how far off its edge, how deep, how tall against the town's tallest, and how often one is there. */
const ROWS = [
  { gap: 58, spread: 34, deep: 78, tall: 0.6, share: 0.9 },
  { gap: 206, spread: 60, deep: 128, tall: 0.88, share: 0.95 },
  { gap: 430, spread: 190, deep: 140, tall: 1.08, share: 0.6 },
] as const
/** From the start of one block to the start of the next in its row. */
const PITCH = 262
const PLOT = 66
/** The deck's top is about this far under the road, and its piers go this much further down. */
const DECK = -13
const PIER = 460

/** How far ahead a tower is drawn, and how much of it the air hides. It is quite gone before it is this far off. */
const REACH = 4200
const AIR = 0.00052
/** The same where detail is dear. */
const THIN_REACH = 2700
const THIN_AIR = 0.00082
const BEHIND = 2000
/** Aerials, sills and beacons are too small to see further off than this, and have faded before it. */
const FINE = 1500
/** Rounds and domes have fewer sides from here on, where nobody can count them. */
const PLAIN = 1000
const THIN_PLAIN = 500
/** Unless there are no more of them than this, which is not worth a draw call to save. */
const FEW = 24
/** What is drawn is chosen again each time the ship has gone this far. */
const STEP = 200

export interface Block {
  /** Along the route, and right of its zero. */
  distance: number
  lateral: number
  /** Its deck: along the road, across it, and how high it is against the road there. */
  long: number
  deep: number
  height: number
  parts: Part[]
  /** Stays when detail is dear. */
  keep: boolean
}

/** A world an arriving ship has ahead of it, where the scene hangs it. */
interface Ahead {
  at: Vector3
  radius: number
  /** How much of its half width must be left clear, from the middle out. */
  clear: number
}

/**
 * A world that stands clear of the road is left clear altogether. One that is
 * only a limb along the horizon keeps its middle, and may have a skyline up
 * against its ends.
 */
const LIMB = 0.8

export function worldAhead(route: FlightRoute, path: RoadPath): Ahead {
  const [x, y, z, radius] = worldLook(route.toId).sky.arriving
  const p = path.offset(route.length - z, laneCentre(route.road, route.road.slip) + (route.rules === 'keep-left' ? -x : x), y, route.length)
  return { at: new Vector3(p.x, p.y, p.z), radius, clear: -y > radius * LIMB ? 0.5 : 1.08 }
}

type Spot = Pick<RoadPoint, 'x' | 'y' | 'z'>

/** The world ahead as seen from one place on the road, in radians: round from straight ahead of the scene, up from level, and half across. */
export interface Sight {
  eye: Spot
  round: number
  up: number
  half: number
  limb: boolean
}

export function sightOf({ at, radius, clear }: Ahead, eye: Spot): Sight {
  const flat = Math.hypot(at.x - eye.x, at.z - eye.z)
  const up = Math.atan2(at.y - eye.y, flat)
  const size = Math.asin(Math.min(1, radius / Math.hypot(flat, at.y - eye.y)))
  const limb = clear < 1
  // A limb is as wide as what shows of it above the road.
  const half = (limb ? Math.sqrt(Math.max(0, size * size - up * up)) : size) * clear
  return { eye, round: Math.atan2(at.x - eye.x, eye.z - at.z), up, half, limb }
}

/** How high something this wide may stand at `foot` before it comes in front of the world. */
export function headroom({ eye, round, up, half, limb }: Sight, foot: Spot, wide: number): number {
  const [x, z] = [foot.x - eye.x, foot.z - eye.z]
  const flat = Math.hypot(x, z)
  const side = Math.max(0, Math.abs(Math.atan2(x, -z) - round) - Math.atan2(wide / 2, flat))
  if (side >= half) return Infinity
  return limb ? -Infinity : eye.y + Math.tan(up - Math.sqrt(half * half - side * side)) * flat - foot.y
}

/** Every block along a route, from its first metre to its last. */
export function townBlocks(route: FlightRoute, path: RoadPath): Block[] {
  const { length, road } = route
  const { shape } = path
  // Both directions pass the same towns, met in the opposite order and on the other hand.
  const [first, second] = [route.fromId, route.toId].sort()
  const reversed = first !== route.fromId
  const seed = hashString(`towers:${first}:${second}`)
  const world = worldAhead(route, path)
  // Where an arriving ship may be: in the lane at either side of the road.
  const eyes: { distance: number; sight: Sight }[] = []
  for (let s = Math.max(0, length - 15_000); s < length; s += 120) {
    for (const lane of [road.slow, fastLane(road, s)]) eyes.push({ distance: s, sight: sightOf(world, path.offset(s, laneCentre(road, lane), 2)) })
  }
  const props = stageSpots(route)
  const blocks: Block[] = []

  const quiet = (s: number) =>
    shape.section(s).feature === 'frontier' || route.stages.some((stage) => stage.kind === 'quiet' && s >= stage.start && s < stage.end)
  const free = (s: number, long: number, gap: number) =>
    s - long / 2 > -BEYOND.to &&
    s + long / 2 < length + BEYOND.to &&
    !road.sections.some((section) => section.tunnel && s + long / 2 > section.start - TUNNEL_ROOM && s - long / 2 < section.end + TUNNEL_ROOM) &&
    !road.crossings.some((crossing) => Math.abs(crossing.distance - s) < CROSSING_ROOM + long / 2) &&
    !props.some((prop) => gap < prop.out && Math.abs(prop.distance - s) < prop.half + long / 2 + 20)

  /** Lays one block, if there is room for it. `side` is -1 for the left. */
  const lay = (random: () => number, town: Town, s: number, side: number, row: number, long: number, scale: number, keep: boolean) => {
    const { gap: near, spread, deep: usual, tall } = ROWS[row]
    const port = Math.min(s, length - s)
    const deep = usual * (0.85 + random() * 0.3)
    let gap = near + random() * spread
    // The middle of the slip is what a port is measured from.
    const slipSide = side === shape.outward
    if (port < PORT_LONG + long / 2) {
      if (row === 0) return
      if (port > -BEYOND.from) gap += (slipSide ? PORT_ROOM.slip : PORT_ROOM.far) - ROWS[1].gap
    }
    if (slipSide && route.exits.some((exit) => s + long / 2 > exit.distance - 200 && s - long / 2 < exit.distance + SLIP_LENGTH + MERGE_LENGTH + 100)) gap = Math.max(gap, STOP_ROOM)
    if (!free(s, long, gap)) return
    // From the widest the road gets beside it.
    let edge = -Infinity
    for (let t = s - long / 2; t <= s + long / 2 + 1; t += long / 4) {
      const ends = [...shape.own(t), ...shape.other(t)]
      const shoulder = shape.shoulder(t)
      edge = Math.max(edge, (side < 0 ? -Math.min(...ends) : Math.max(...ends)) + shoulder)
    }
    const lateral = side * (edge + gap + deep / 2)
    if (blocks.some((other) => Math.abs(other.distance - s) < (other.long + long) / 2 + 12 && Math.abs(other.lateral - lateral) < (other.deep + deep) / 2 + 12)) return
    const height = DECK - random() * 9
    const middle = path.offset(s, lateral, 0)
    const parts = deck(long, deep, side, town, random)
    const [across, down] = [Math.max(1, Math.round(deep / PLOT)), Math.max(1, Math.round(long / PLOT))]
    const [cos, sin] = [Math.cos(middle.heading), Math.sin(middle.heading)]
    // Everywhere it is seen from on the way in.
    const looks = eyes.filter(({ distance }) => s - distance > 40 && s - distance < REACH).map(({ sight }) => sight)
    let built = 0
    for (let i = 0; i < across; i++) {
      for (let k = 0; k < down; k++) {
        const plot = Math.min(deep / across, long / down)
        const x = ((i + 0.5) / across - 0.5) * deep
        const z = ((k + 0.5) / down - 0.5) * long
        const chance = random()
        const build = chooseBuild(town, random)
        const high = town.tall * tall * scale * (0.42 + 0.58 * random()) * (random() < 0.08 ? 1.25 : 1)
        const own = Math.floor(random() * 1e9)
        if (chance > 0.88) continue
        // Lower, where it would stand in front of the world the ship is coming to.
        const foot = { x: middle.x + cos * x - sin * z, y: path.at(s).y + height, z: middle.z + sin * x + cos * z }
        let room = Infinity
        for (const sight of looks) room = Math.min(room, headroom(sight, foot, plot * 1.2))
        if (room < 18) continue
        let made: Part[] = []
        for (const share of [1, 0.7, 0.48, 0.32, 0.2]) {
          made = raise(build, town, plot * 0.94, Math.max(18, high * share), sequence(own))
          if (made.every((part) => part.at[1] + part.size[1] < room)) break
          made = []
        }
        if (made.length === 0) continue
        for (const part of made) parts.push({ ...part, at: [part.at[0] + x, part.at[1], part.at[2] + z] })
        built++
      }
    }
    if (built > 0) blocks.push({ distance: s, lateral, long, deep, height, parts, keep })
  }

  const place = (c: number) => (reversed ? length - c : c)
  const hand = (side: number) => (reversed ? -side : side)
  // The town at each end, thinning out along the road from it.
  for (const [end, id] of [first, second].entries()) {
    const town = townOf(id)
    const core = Math.min(4600, length * 0.3)
    const out = Math.min(12_500, length * 0.44)
    for (const side of [-1, 1]) {
      for (const row of ROWS.keys()) {
        const random = sequence(seed + end * 7919 + row * 613 + (side + 1) * 101)
        for (let d = -BEYOND.to + 200 + row * 80; d < out; d += PITCH * (0.94 + random() * 0.12)) {
          const own = sequence(Math.floor(random() * 1e9))
          const chance = own()
          const thick = 1 - smooth(core, out, d)
          const c = end === 0 ? d : length - d
          const s = place(c)
          if (chance > ROWS[row].share * (0.35 + 0.65 * town.close) * thick) continue
          if (quiet(s) && d > core) continue
          // The port's own yards, and the town behind them.
          if (d < 90 && d > -BEYOND.from - 120) continue
          const long = 150 + own() * 74
          lay(own, town, s, hand(side), row, long, 0.62 + 0.38 * thick, row === 0 ? chance < 0.36 : chance < 0.24)
        }
      }
    }
  }
  // Out on the open road, a few buildings on their own.
  const random = sequence(seed + 31)
  for (let c = Math.min(12_500, length * 0.44) + 2500; c < length - 13_500; c += 6500 + random() * 6000) {
    const own = sequence(Math.floor(random() * 1e9))
    const s = place(c)
    if (quiet(s)) continue
    const town = townOf(c < length / 2 ? first : second)
    const side = hand(own() < 0.5 ? -1 : 1)
    const some = 1 + Math.floor(own() * 2.4)
    for (let i = 0; i < some; i++) lay(own, town, s + (reversed ? -1 : 1) * i * 240, side, i === 1 ? 1 : 0, 130 + own() * 60, 0.5, i === 0)
  }
  return blocks
}

/** What a block stands on: a deck with a lit edge toward the road, on piers. */
function deck(long: number, deep: number, side: number, town: Town, random: () => number): Part[] {
  const parts: Part[] = []
  const steel = '#3d4a5f'
  parts.push({ shape: 'box', at: [0, -8, 0], size: [deep, 8, long], kind: 'steel', color: steel })
  parts.push({ shape: 'box', at: [0, -15, 0], size: [deep * 0.8, 7, long * 0.86], kind: 'steel', color: '#2c3748' })
  // Toward the road, and across each end.
  parts.push({ shape: 'box', at: [(-side * deep) / 2, -2.6, 0], size: [1, 1.5, long * 0.98], kind: 'lamp', color: town.lamp })
  for (const end of [-0.5, 0.5]) parts.push({ shape: 'box', at: [0, -2.6, end * long], size: [deep * 0.98, 1.1, 1], kind: 'lamp', color: town.lamp, fine: true })
  const legs = long > 180 ? 3 : 2
  for (let i = 0; i < legs; i++) {
    const z = ((i + 0.5) / legs - 0.5) * long * 0.92
    for (const x of deep > 100 ? [-0.3, 0.3] : [0]) {
      const wide = 13 + random() * 6
      parts.push({ shape: 'box', at: [x * deep, -PIER, z], size: [wide, PIER - 14, wide], kind: 'steel', color: steel })
    }
  }
  parts.push({ shape: 'box', at: [0, -92, 0], size: [deep > 100 ? deep * 0.66 : 9, 7, long * 0.7], kind: 'steel', color: steel, fine: true })
  return parts
}

const SHAPES = ['box', 'round', 'dome'] as const
type Form = Part['shape'] | 'plain round' | 'plain dome'
const FORMS: readonly Form[] = [...SHAPES, 'plain round', 'plain dome']
const PLAINER: Record<Part['shape'], Form> = { box: 'box', round: 'plain round', dome: 'plain dome' }
const KINDS = { wall: 0, steel: 1, lamp: 2 } as const
/** Numbers for one piece besides its matrix: its colour and taper; its kind, how many windows are lit (below nothing if it is fine), a seed and how high its foot is. */
const EXTRA = 4

interface Laid {
  block: Block
  /** The middle of its deck, on the scene's axes. */
  at: Vector3
  pieces: Record<Part['shape'], { fine: boolean; matrix: Float32Array; tint: Float32Array; look: Float32Array }[]>
}

export class Towers {
  readonly group = new Group()
  readonly blocks: readonly Block[]
  private readonly laid: Laid[]
  private readonly meshes: Record<Form, InstancedMesh>
  private readonly material: ShaderMaterial
  private readonly origin = new Vector3()
  private chosen = ''

  constructor(kit: Kit, route: FlightRoute, private readonly path: RoadPath, sky: SkyLight) {
    this.blocks = townBlocks(route, path)
    const ends = [townOf(route.fromId), townOf(route.toId)]
    this.laid = this.blocks.map((block) => lay(block, path, ends[block.distance < route.length / 2 ? 0 : 1]))
    this.material = kit.own(
      new ShaderMaterial({
        uniforms: { ...sky, air: { value: AIR }, sunward: { value: new Vector3(-0.7, 0.6, 0.55).normalize() } },
        vertexShader: VERTEX,
        fragmentShader: FRAGMENT,
      }),
    )
    const round = (sides: number) => standing(new CylinderGeometry(0.5, 0.5, 1, sides, 1)).translate(0, 0.5, 0)
    const dome = (sides: number, rings: number) => new SphereGeometry(0.5, sides, rings, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 2, 1)
    const geometry: Record<Form, () => BufferGeometry> = {
      box: () => new BoxGeometry(1, 1, 1).translate(0, 0.5, 0),
      round: () => round(14),
      dome: () => dome(16, 6),
      'plain round': () => round(9),
      'plain dome': () => dome(10, 3),
    }
    const mesh = (name: Form, shape: Part['shape']) => {
      const room = this.most(shape)
      const form = kit.own(geometry[name]())
      for (const extra of ['tint', 'look']) form.setAttribute(extra, new InstancedBufferAttribute(new Float32Array(room * EXTRA), EXTRA).setUsage(DynamicDrawUsage))
      const made = kit.own(new InstancedMesh(form, this.material, room))
      made.instanceMatrix.setUsage(DynamicDrawUsage)
      made.count = 0
      made.frustumCulled = false
      this.group.add(made)
      return made
    }
    this.meshes = {
      box: mesh('box', 'box'),
      round: mesh('round', 'round'),
      dome: mesh('dome', 'dome'),
      'plain round': mesh('plain round', 'round'),
      'plain dome': mesh('plain dome', 'dome'),
    }
  }

  /** The most of one shape that is ever drawn at once. */
  private most(shape: Part['shape']): number {
    const { laid } = this
    let most = 1
    let count = 0
    let last = 0
    // Blocks in order along the road, and a window as long as all that can be drawn.
    const order = [...laid].sort((a, b) => a.block.distance - b.block.distance)
    for (const [i, { block, pieces }] of order.entries()) {
      count += pieces[shape].length
      while (block.distance - order[last].block.distance > REACH + BEHIND + 2 * STEP) count -= order[last++].pieces[shape].length
      if (i >= last) most = Math.max(most, count)
    }
    return most
  }

  /** Whether something this big beside the road would be in among the buildings. */
  readonly takes = (distance: number, lateral: number, size: number): boolean =>
    this.blocks.some((block) => Math.abs(block.distance - distance) < block.long / 2 + size && Math.abs(block.lateral - lateral) < block.deep / 2 + size)

  /** Puts them round the ship, with `centre` at the scene's origin. What is behind it is drawn only for a view that is `turned`. */
  update(distance: number, centre: RoadPoint, turned: boolean, thin: boolean): void {
    const step = Math.floor(distance / STEP)
    const key = `${step}${turned}${thin}`
    if (key !== this.chosen) {
      this.chosen = key
      this.choose(step * STEP, turned, thin)
    }
    this.group.position.set(this.origin.x - centre.x, this.origin.y - centre.y, this.origin.z - centre.z)
  }

  private choose(distance: number, turned: boolean, thin: boolean): void {
    this.material.uniforms.air.value = thin ? THIN_AIR : AIR
    // Near the ship, so that the numbers the GPU sees stay small far down the road.
    const { x, y, z } = this.path.at(distance)
    this.origin.set(x, y, z)
    const from = distance - (turned ? BEHIND : STEP)
    const to = distance + (thin ? THIN_REACH : REACH) + STEP
    const shown = this.laid.filter(({ block }) => block.distance >= from && block.distance <= to && (!thin || block.keep))
    const plainFrom = thin ? THIN_PLAIN : PLAIN
    const far = (block: Block) => Math.abs(block.distance - distance) > plainFrom
    const many = shown.reduce((sum, { block, pieces }) => sum + (far(block) ? pieces.round.length + pieces.dome.length : 0), 0) > FEW
    const count: Record<Form, number> = { box: 0, round: 0, dome: 0, 'plain round': 0, 'plain dome': 0 }
    for (const { block, at, pieces } of shown) {
      const near = !thin && Math.abs(block.distance - distance) < FINE
      const plain = many && far(block)
      for (const shape of SHAPES) {
        const form = plain ? PLAINER[shape] : shape
        const mesh = this.meshes[form]
        const matrices = mesh.instanceMatrix.array
        const tints = mesh.geometry.getAttribute('tint').array as Float32Array
        const looks = mesh.geometry.getAttribute('look').array as Float32Array
        for (const { fine, matrix, tint, look } of pieces[shape]) {
          if (fine && !near) continue
          const i = count[form]++
          matrices.set(matrix, i * 16)
          matrices[i * 16 + 12] += at.x - x
          matrices[i * 16 + 13] += at.y - y
          matrices[i * 16 + 14] += at.z - z
          tints.set(tint, i * EXTRA)
          looks.set(look, i * EXTRA)
        }
      }
    }
    for (const form of FORMS) {
      const mesh = this.meshes[form]
      mesh.count = count[form]
      mesh.visible = mesh.count > 0
      for (const [attribute, size] of [
        [mesh.instanceMatrix, 16],
        [mesh.geometry.getAttribute('tint') as InstancedBufferAttribute, EXTRA],
        [mesh.geometry.getAttribute('look') as InstancedBufferAttribute, EXTRA],
      ] as const) {
        attribute.clearUpdateRanges()
        attribute.addUpdateRange(0, mesh.count * size)
        attribute.needsUpdate = true
      }
    }
  }
}

/** A cylinder without the end it stands on, which nothing ever sees. */
function standing(cylinder: CylinderGeometry): BufferGeometry {
  const foot = cylinder.groups[2]
  const index = Array.from(cylinder.index!.array)
  cylinder.setIndex(index.slice(0, foot.start))
  cylinder.clearGroups()
  return cylinder
}

/** Works out the numbers of every piece of a block, measured from the middle of its deck. */
function lay(block: Block, path: RoadPath, town: Town): Laid {
  const { heading, x, y, z } = path.offset(block.distance, block.lateral, 0)
  const level = path.at(block.distance).y
  const at = new Vector3(x, level + block.height, z)
  void y
  const turned = new Quaternion().setFromEuler(new Euler(0, -heading, 0))
  const pieces: Laid['pieces'] = { box: [], round: [], dome: [] }
  const glow = new Color(town.glow)
  const seed = sequence(Math.round(block.distance * 7 + block.lateral))
  for (const part of block.parts) {
    const own = new Quaternion().setFromEuler(new Euler(part.lean?.[1] ?? 0, 0, part.lean?.[0] ?? 0))
    const matrix = new Matrix4().compose(new Vector3(...part.at).applyQuaternion(turned), turned.clone().multiply(own), new Vector3(...part.size))
    const color = new Color(part.color)
    // How cool the light in its windows is goes with the town.
    const warm = glow.r - glow.b
    pieces[part.shape].push({
      fine: part.fine ?? false,
      matrix: new Float32Array(matrix.elements),
      // Below nothing for what is round, whose windows go all the way about it.
      tint: new Float32Array([color.r, color.g, color.b, (part.taper ?? 1) * (part.shape === 'box' ? 1 : -1)]),
      look: new Float32Array([KINDS[part.kind] + Math.min(0.9, Math.max(0, warm)), part.fine ? -1 : town.lit * (0.6 + 0.8 * seed()), seed() * 97, part.at[1] + block.height]),
    })
  }
  return { block, at, pieces }
}

const VERTEX = `
  attribute vec4 tint; attribute vec4 look;
  varying vec3 vWay; varying vec3 vOut; varying vec2 vCell; varying float vHigh;
  flat varying vec3 vTint; flat varying vec3 vLook;
  void main() {
    vec3 at = position;
    at.xz *= mix(1.0, abs(tint.w), position.y);
    vec3 size = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));
    vec4 place = modelMatrix * instanceMatrix * vec4(at, 1.0);
    vWay = place.xyz - cameraPosition;
    vOut = mat3(modelMatrix) * mat3(instanceMatrix) * (normal / (size * size));
    // Whole windows across each face, and whole floors up it.
    float across = tint.w < 0.0 ? 3.1416 * size.x : abs(normal.x) > 0.5 ? size.z : size.x;
    float wide = 5.4 + 2.2 * fract(look.z);
    vec2 cells = max(vec2(1.0), floor(vec2(across / wide, size.y / 6.4) + 0.5));
    vCell = vec2(uv.x, position.y) * cells;
    vHigh = look.w + position.y * size.y;
    vTint = tint.rgb;
    vLook = look.xyz;
    gl_Position = projectionMatrix * viewMatrix * place;
  }`

const FRAGMENT = `
  uniform float air; uniform vec3 sunward;
  varying vec3 vWay; varying vec3 vOut; varying vec2 vCell; varying float vHigh;
  flat varying vec3 vTint; flat varying vec3 vLook;
  ${SKY_GLSL}
  float chance(vec2 at) { return fract(sin(dot(mod(at, 289.0), vec2(12.9898, 78.233))) * 43758.5453); }
  void main() {
    float far = length(vWay);
    vec3 way = vWay / far;
    vec3 behind = skyAt(way);
    float kind = floor(vLook.x);
    vec3 out_ = normalize(vOut);
    float sun = max(0.0, dot(out_, sunward));
    // A lit side and a dark one, and the light of the streets on the lowest floors.
    vec3 color = vTint * (0.16 + 0.62 * sun + 0.12 * max(0.0, out_.y)) + haze * 0.12;
    if (kind > 1.5) color = vTint;
    else if (kind < 0.5 && out_.y < 0.75) {
      vec2 at = floor(vCell);
      vec2 in_ = fract(vCell);
      vec2 blur = max(fwidth(vCell), 0.001);
      float fine = max(blur.x, blur.y);
      vec2 pane = smoothstep(vec2(0.16, 0.24) - blur, vec2(0.16, 0.24) + blur, in_) * (1.0 - smoothstep(vec2(0.84, 0.78) - blur, vec2(0.84, 0.78) + blur, in_));
      float glass = mix(pane.x * pane.y, 0.36, smoothstep(0.4, 1.0, fine));
      // Some floors are busy and some have gone home.
      float floor_ = chance(vec2(at.y, vLook.z));
      float share = clamp(vLook.y * (floor_ > 0.86 ? 1.9 : floor_ < 0.18 ? 0.25 : 1.0), 0.0, 1.0);
      float on = mix(step(chance(at + vLook.z), share), share, smoothstep(0.7, 1.6, fine));
      float warm = fract(vLook.x) + (chance(at.yx + vLook.z * 1.7) - 0.5) * 0.5;
      // The edges of its floors, its wall panels, and blinds at different heights.
      float close = 1.0 - smoothstep(0.12, 0.5, fine);
      color *= 1.0 + close * ((chance(at * 1.3 + 7.0) - 0.5) * 0.16 - 0.3 * (1.0 - smoothstep(0.03, 0.06 + blur.y, in_.y)));
      vec3 lamp = mix(vec3(0.62, 0.86, 1.0), vec3(1.0, 0.66, 0.28), clamp(0.25 + warm, 0.0, 1.0)) * (0.55 + 0.45 * chance(at + 3.0));
      lamp *= mix(1.0, (0.72 + 0.5 * in_.y) * (in_.y > 0.42 + 0.7 * chance(at + 11.0) ? 0.62 : 1.0), close);
      color = mix(color, color * 0.55 + behind * 0.16, glass * 0.8);
      color += lamp * glass * on;
    }
    if (kind < 1.5) color += vec3(0.32, 0.22, 0.12) * vTint * exp(-max(0.0, vHigh + 14.0) / 34.0) * step(-24.0, vHigh);
    float lost = 1.0 - exp(-pow(far * air * (kind > 1.5 ? 0.86 : 1.0), 2.0));
    // Below its deck everything goes down into the dark.
    float sunk = smoothstep(-24.0, -300.0, vHigh);
    color = mix(color, behind, max(lost, sunk));
    float gone = max(smoothstep(0.9, 0.985, lost), smoothstep(0.7, 1.0, sunk));
    if (vLook.y < 0.0) gone = max(gone, smoothstep(${(FINE * 0.55).toFixed(1)}, ${(FINE - STEP - 60).toFixed(1)}, far));
    if (gone > 0.0 && gone >= fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))))) discard;
    gl_FragColor = vec4(color, 1.0);
    #include <colorspace_fragment>
  }`
