import {
  BoxGeometry,
  Color,
  BufferAttribute,
  CylinderGeometry,
  DoubleSide,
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
  BufferGeometry,
} from 'three'
import { MERGE_LENGTH, SLIP_LENGTH, fastLane, laneCentre, type FlightRoute } from '../../../flight'
import { hashString } from '../../../utils/hash'
import { SKY_GLSL, type SkyLight } from './horizon'
import { sequence, type Kit } from './kit'
import type { RoadPath, RoadPoint } from './roadPath'
import { smooth } from './roadShape'
import { STEEL, chooseBuild, raise, townOf, type Part, type Town } from './skylines'
import { CROSSING_ROOM, stageSpots } from './stages'
import { worldLook } from './worlds'

/**
 * The stations beside the highway. They hang in space close by it for the sake
 * of the road, as far down as up, in groups of up to four tied together. Closest
 * together near a port, fewer and shorter with distance from it, and now and
 * then a small group on the open road.
 *
 * Where they hang is worked out once, from the route alone. What is near the
 * ship is drawn in seven calls at most: one for each shape there is, and one each
 * for the plainer rounds, domes and rings that do further off.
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
  { gap: 58, spread: 34, deep: 78, tall: 0.6, share: 0.76 },
  { gap: 206, spread: 60, deep: 128, tall: 0.88, share: 0.74 },
  { gap: 430, spread: 190, deep: 140, tall: 1.08, share: 0.42 },
] as const
/** From the start of one block to the start of the next in its row. */
const PITCH = 262
/** No station has less than this from its middle to either end. */
const LEAST = { up: 44, down: 38 }
/** One hung high has its lower end this far above the road, and is short enough to be seen whole from it. */
const HIGH = { from: 16, spread: 46, tall: 250 }
/** Half a second of light in every so many. */
const BEAT_MS = 2600

/** How far ahead a tower is drawn, and how much of it the air hides. It is quite gone before it is this far off. */
const REACH = 3400
const AIR = 0.00052
/** From this far off nothing may come before the world ahead, though the air hides it sooner. */
const WATCHED = 4200
/** The same where detail is dear. */
const THIN_REACH = 2700
const THIN_AIR = 0.00082
const BEHIND = 2000
/** Aerials, sills and beacons are too small to see further off than this, and have faded before it. */
const FINE = 1500
/** Rounds and domes have fewer sides from here on, where nobody can count them. */
const PLAIN = 600
const THIN_PLAIN = 500
/** Unless there are no more of them than this, which is not worth a draw call to save. */
const FEW = 24
/** What is drawn is chosen again each time the ship has gone this far. */
const STEP = 200

export interface Block {
  /** Along the route, and right of its zero. */
  distance: number
  lateral: number
  /** The room it takes: along the road and across it. Heights are from the road there. */
  long: number
  deep: number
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
    const middle = path.offset(s, lateral, 0)
    const level = path.at(s).y
    const [cos, sin] = [Math.cos(middle.heading), Math.sin(middle.heading)]
    // Everywhere it is seen from on the way in.
    const looks = eyes.filter(({ distance }) => s - distance > 40 && s - distance < WATCHED).map(({ sight }) => sight)
    const parts: Part[] = []
    const hung: Hung[] = []
    const many = Math.max(1, Math.round((long / 92) * (0.75 + 0.2 * town.close)))
    const reach = Math.min(long / many, deep * (row === 0 ? 0.96 : 0.66)) / 2 - 1
    for (let i = 0; i < many; i++) {
      const own = sequence(Math.floor(random() * 1e9))
      const bare = random() > 0.92
      const z = ((i + 0.5) / many - 0.5) * long
      const x = (deep / 2 - reach) * (own() * 2 - 1)
      if (bare) continue
      const build = chooseBuild(town, own)
      const full = town.tall * tall * scale * (0.6 + 0.5 * own()) * (own() < 0.08 ? 1.25 : 1)
      const way = own()
      const turn = (own() - 0.5) * 0.7
      const seed = own() * 1e9
      const foot = { x: middle.x + cos * x - sin * z, y: level, z: middle.z + sin * x + cos * z }
      let room = Infinity
      for (const sight of looks) room = Math.min(room, headroom(sight, foot, reach * 2.1))
      // Shorter and lower, where it would come before the world the ship is on its way to.
      for (const share of [1, 0.75, 0.55, 0.4]) {
        const high = way < 0.42
        const size = Math.max(LEAST.up + LEAST.down, (high ? Math.min(full, HIGH.tall) : full) * share)
        const up = Math.max(LEAST.up, size * 0.56)
        const down = Math.max(LEAST.down, size - up)
        // High enough to see both its ends, or with the road passing it somewhere about the waist.
        const at = high ? down + HIGH.from + own() * HIGH.spread : (way - 0.66) * size * 0.5
        if (at + up > room) continue
        parts.push(...raise(build, town, { reach, up, down }, sequence(Math.floor(seed))).map((part) => moved(part, x, at, z, turn)))
        hung.push({ x, z, at, up, down, reach })
        break
      }
    }
    if (hung.length === 0) return
    parts.push(...ties(hung, town), ...(row === 0 ? arm(hung, side, deep, town) : []))
    blocks.push({ distance: s, lateral, long, deep, parts, keep })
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
          if (chance > ROWS[row].share * (0.35 + 0.65 * town.close) * thick ** 1.4) continue
          if (quiet(s) && d > core) continue
          // The port's own yards, and the town behind them.
          if (d < 90 && d > -BEYOND.from - 120) continue
          const long = 150 + own() * 74
          lay(own, town, s, hand(side), row, long, 0.62 + 0.38 * thick, row === 0 ? chance < 0.25 : chance < 0.12)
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

/** Where one station of a block hangs, from the middle of the block and the height of the road. */
interface Hung {
  x: number
  z: number
  at: number
  up: number
  down: number
  reach: number
}

/** A part of a station, once that hangs in its place and is turned a little from square. */
function moved(part: Part, x: number, y: number, z: number, turn: number): Part {
  const [px, py, pz] = part.at
  const [cos, sin] = [Math.cos(turn), Math.sin(turn)]
  return { ...part, at: [x + cos * px + sin * pz, y + py, z - sin * px + cos * pz], turn: (part.turn ?? 0) + turn }
}

/** What holds neighbours together: bracing from spine to spine, with a way through it for people. */
function ties(hung: readonly Hung[], town: Town): Part[] {
  const parts: Part[] = []
  for (const [i, b] of hung.entries()) {
    const a = hung[i - 1]
    if (!a) continue
    const low = Math.max(a.at - a.down * 0.55, b.at - b.down * 0.55)
    const high = Math.min(a.at + a.up * 0.7, b.at + b.up * 0.7)
    if (high - low < 12) continue
    const [dx, dz] = [b.x - a.x, b.z - a.z]
    const long = Math.hypot(dx, dz)
    const turn = Math.atan2(dx, dz)
    const [x, z] = [(a.x + b.x) / 2, (a.z + b.z) / 2]
    for (const share of high - low > 90 ? [0.2, 0.74] : [0.5]) {
      const y = low + (high - low) * share
      parts.push({ shape: 'box', at: [x, y, z], size: [8, 8, long], kind: 'truss', color: '#8796ac', turn })
      parts.push({ shape: 'box', at: [x, y + 2.4, z], size: [3.4, 3.2, long], kind: share === 0.2 ? 'steel' : 'wall', color: STEEL, turn, when: 'near' })
      parts.push({ shape: 'box', at: [x, y - 1.4, z], size: [1.2, 1.2, long * 0.9], kind: 'lamp', color: town.lamp, turn, fine: true })
    }
  }
  return parts
}

/** An arm toward the road, lit at the end, from the first station that is there at that height. */
function arm(hung: readonly Hung[], side: number, deep: number, town: Town): Part[] {
  // One hung high has nothing down there to reach out with.
  const from = hung.find(({ at, up, down }) => at - down * 0.5 < 14 && at + up * 0.6 > 14)
  if (!from) return []
  const end = (-side * deep) / 2
  const long = Math.abs(end - from.x)
  const middle = (end + from.x) / 2
  const head = end + side * 4
  return [
    { shape: 'box', at: [middle, 10, from.z], size: [long, 8, 8], kind: 'truss', color: '#8796ac' },
    { shape: 'box', at: [middle, 12.4, from.z], size: [long, 3.2, 3.2], kind: 'steel', color: STEEL, when: 'near' },
    { shape: 'box', at: [head, 7, from.z], size: [8, 14, 15], kind: 'steel', color: '#2c3748' },
    { shape: 'box', at: [head, 13, from.z], size: [8.4, 2, 15.4], kind: 'lamp', color: town.lamp },
    { shape: 'box', at: [head, 21, from.z], size: [2.4, 2.4, 2.4], kind: 'beacon', color: '#ff4d4d', fine: true },
  ]
}

const SHAPES = ['box', 'round', 'dome', 'ring'] as const
type Form = Part['shape'] | 'plain round' | 'plain dome' | 'plain ring'
const FORMS: readonly Form[] = [...SHAPES, 'plain round', 'plain dome', 'plain ring']
const PLAINER: Record<Part['shape'], Form> = { box: 'box', round: 'plain round', dome: 'plain dome', ring: 'plain ring' }
const KINDS = { wall: 0, steel: 1, lamp: 2, truss: 3, panel: 4, beacon: 5 } as const
/** Numbers for one piece besides its matrix: its colour and taper; its kind, how many windows are lit (below nothing if it is fine), a seed and how many of its floors have windows, and two more for the second town. */
const EXTRA = 4

interface Laid {
  block: Block
  /** Its middle at the height of the road, on the scene's axes. */
  at: Vector3
  pieces: Record<Part['shape'], { fine: boolean; when: Part['when']; matrix: Float32Array; tint: Float32Array; look: Float32Array }[]>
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
    this.laid = this.blocks.map((block) => lay(block, path, ends, block.distance < route.length / 2 ? 0 : 1))
    this.material = kit.own(
      new ShaderMaterial({
        side: DoubleSide,
        uniforms: { ...sky, air: { value: AIR }, beat: { value: 0 }, rims: { value: ends.map((town) => new Color(town.lamp)) }, sunward: { value: new Vector3(-0.7, 0.6, 0.55).normalize() } },
        vertexShader: VERTEX,
        fragmentShader: FRAGMENT,
      }),
    )
    const round = (sides: number) => trimmed(new CylinderGeometry(0.5, 0.5, 1, sides, 1)).translate(0, 0.5, 0)
    const dome = (sides: number, rings: number) => new SphereGeometry(0.5, sides, rings, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 2, 1)
    const geometry: Record<Form, () => BufferGeometry> = {
      box: () => new BoxGeometry(1, 1, 1).translate(0, 0.5, 0),
      round: () => round(10),
      dome: () => dome(14, 3),
      ring: () => hoop(20, 4),
      'plain round': () => round(6),
      'plain dome': () => dome(8, 2),
      'plain ring': () => hoop(10, 2),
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
      ring: mesh('ring', 'ring'),
      'plain round': mesh('plain round', 'round'),
      'plain dome': mesh('plain dome', 'dome'),
      'plain ring': mesh('plain ring', 'ring'),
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

  /**
   * Puts them round the ship, with `centre` at the scene's origin. What is behind it is drawn only for a
   * view that is `turned`. Their beacons come and go with `elapsedMs`, or stay lit without it.
   */
  update(distance: number, centre: RoadPoint, turned: boolean, thin: boolean, elapsedMs?: number): void {
    this.material.uniforms.beat.value = elapsedMs === undefined ? -1 : (elapsedMs % (BEAT_MS * 64)) / BEAT_MS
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
    // What is behind has no say in how the towns ahead look, and is plain itself from there on.
    const past = (block: Block) => block.distance < distance
    const many = shown.reduce((sum, { block, pieces }) => sum + (far(block) && !past(block) ? pieces.round.length + pieces.dome.length + pieces.ring.length : 0), 0) > FEW
    const count: Record<Form, number> = { box: 0, round: 0, dome: 0, ring: 0, 'plain round': 0, 'plain dome': 0, 'plain ring': 0 }
    for (const { block, at, pieces } of shown) {
      const near = !thin && Math.abs(block.distance - distance) < FINE
      const plain = far(block) && (many || past(block))
      for (const shape of SHAPES) {
        const form = plain ? PLAINER[shape] : shape
        const mesh = this.meshes[form]
        const matrices = mesh.instanceMatrix.array
        const tints = mesh.geometry.getAttribute('tint').array as Float32Array
        const looks = mesh.geometry.getAttribute('look').array as Float32Array
        for (const { fine, when, matrix, tint, look } of pieces[shape]) {
          if ((fine && !near) || when === (plain ? 'near' : 'far')) continue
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

/** A cylinder whose ends are cut into as few triangles as they can be, without a point in the middle. */
function trimmed(cylinder: CylinderGeometry): BufferGeometry {
  const [wall, ...ends] = cylinder.groups
  const all = Array.from(cylinder.index!.array)
  const index = all.slice(0, wall.count)
  for (const { start, count } of ends) {
    // Each triangle of an end is two points on its rim and the middle: fan them from the first of those points instead.
    const rim = Array.from({ length: count / 3 }, (_, i) => all.slice(start + i * 3, start + i * 3 + 2))
    const first = rim[0].reduce((a, b) => Math.min(a, b))
    for (const [a, b] of rim) if (a !== first && b !== first && Math.max(a, b) !== first + rim.length) index.push(a, b, first)
  }
  cylinder.setIndex(index)
  cylinder.clearGroups()
  return cylinder
}

/** A hoop lying level, one across and one high, with flat faces: out and in, and for four of them up and down too. */
function hoop(sides: number, show: 2 | 4): BufferGeometry {
  const [out, in_] = [0.5, 0.41]
  const faces = ([[out, 0, out, 1, 1, 0], [in_, 1, in_, 0, -1, 0], [out, 1, in_, 1, 0, 1], [in_, 0, out, 0, 0, -1]] as const).slice(0, show)
  const [position, normal, uv, index]: number[][] = [[], [], [], []]
  for (const [r0, y0, r1, y1, away, up] of faces) {
    const first = position.length / 3
    for (let i = 0; i <= sides; i++) {
      const [x, z] = [Math.sin((i / sides) * Math.PI * 2), Math.cos((i / sides) * Math.PI * 2)]
      position.push(x * r0, y0, z * r0, x * r1, y1, z * r1)
      for (let k = 0; k < 2; k++) normal.push(x * away, up, z * away)
      uv.push(i / sides, 0, i / sides, 1)
      const at = first + i * 2
      if (i < sides) index.push(at, at + 2, at + 1, at + 1, at + 2, at + 3)
    }
  }
  const made = new BufferGeometry()
  made.setAttribute('position', new BufferAttribute(new Float32Array(position), 3))
  made.setAttribute('normal', new BufferAttribute(new Float32Array(normal), 3))
  made.setAttribute('uv', new BufferAttribute(new Float32Array(uv), 2))
  return made.setIndex(index)
}

/** Works out the numbers of every piece of a block, measured from its middle at the height of the road. */
function lay(block: Block, path: RoadPath, ends: readonly Town[], end: 0 | 1): Laid {
  const town = ends[end]
  const { heading, x, z } = path.offset(block.distance, block.lateral, 0)
  const at = new Vector3(x, path.at(block.distance).y, z)
  const turned = new Quaternion().setFromEuler(new Euler(0, -heading, 0))
  const pieces: Laid['pieces'] = { box: [], round: [], dome: [], ring: [] }
  const glow = new Color(town.glow)
  const seed = sequence(Math.round(block.distance * 7 + block.lateral))
  for (const part of block.parts) {
    // It leans first, and then is turned.
    const own = new Quaternion().setFromEuler(new Euler(part.lean?.[1] ?? 0, part.turn ?? 0, part.lean?.[0] ?? 0, 'YXZ'))
    const matrix = new Matrix4().compose(new Vector3(...part.at).applyQuaternion(turned), turned.clone().multiply(own), new Vector3(...part.size))
    const color = new Color(part.color)
    // How cool the light in its windows is goes with the town.
    const warm = glow.r - glow.b
    pieces[part.shape].push({
      fine: part.fine ?? false,
      when: part.when,
      matrix: new Float32Array(matrix.elements),
      // Below nothing for what is round, whose windows go all the way about it.
      tint: new Float32Array([color.r, color.g, color.b, (part.taper ?? 1) * (part.shape === 'box' ? 1 : -1)]),
      look: new Float32Array([KINDS[part.kind] + Math.min(0.9, Math.max(0, warm)), part.fine ? -1 : town.lit * (0.6 + 0.8 * seed()), seed() * 97, town.glass + end * 2]),
    })
  }
  return { block, at, pieces }
}

const VERTEX = `
  attribute vec4 tint; attribute vec4 look;
  varying vec3 vWay; varying vec3 vOut; varying vec2 vCell; varying float vUp; varying float vTop;
  flat varying vec3 vTint; flat varying vec4 vLook;
  void main() {
    vec3 at = position;
    at.xz *= mix(1.0, abs(tint.w), position.y);
    vec3 size = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));
    vec4 place = modelMatrix * instanceMatrix * vec4(at, 1.0);
    vWay = place.xyz - cameraPosition;
    vOut = mat3(modelMatrix) * mat3(instanceMatrix) * (normal / (size * size));
    float kind = floor(look.x);
    vUp = normal.y;
    vTop = (1.0 - position.y) * size.y;
    vec3 side = abs(normal);
    if (kind == 3.0) {
      // Along the longest side in bays about as long as it is wide, and across it from edge to edge. The ends are open.
      vec3 p = position + vec3(0.5, 0.0, 0.5);
      vec3 run = size.y >= max(size.x, size.z) ? vec3(0.0, 1.0, 0.0) : size.x > size.z ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 0.0, 1.0);
      vec3 across = vec3(1.0) - run - side;
      float bay = max(4.0, dot(size, max(across, 0.0)));
      vCell = vec2(dot(p, run) * max(1.0, floor(dot(size, run) / bay + 0.5)), dot(side, run) > 0.5 ? -9.0 : dot(p, max(across, 0.0)));
    } else if (kind == 4.0) {
      vec2 face = side.x > 0.5 ? vec2(size.z, size.y) : vec2(size.x, size.y);
      vCell = uv * max(vec2(1.0), floor(face / 6.5 + 0.5));
    } else {
      // Whole windows across each face, and whole floors up it.
      float round_ = tint.w < 0.0 ? 3.1416 * size.x : side.x > 0.5 ? size.z : size.x;
      float wide = 4.4 + 2.4 * fract(look.z);
      vCell = vec2(uv.x, position.y) * max(vec2(1.0), floor(vec2(round_ / wide, size.y / 5.6) + 0.5));
    }
    vTint = tint.rgb;
    vLook = look;
    gl_Position = projectionMatrix * viewMatrix * place;
  }`

const FRAGMENT = `
  uniform float air; uniform float beat; uniform vec3 rims[2]; uniform vec3 sunward;
  varying vec3 vWay; varying vec3 vOut; varying vec2 vCell; varying float vUp; varying float vTop;
  flat varying vec3 vTint; flat varying vec4 vLook;
  ${SKY_GLSL}
  float chance(vec2 at) { return fract(sin(dot(mod(at, 289.0), vec2(12.9898, 78.233))) * 43758.5453); }
  void main() {
    float kind = floor(vLook.x);
    // Only bracing and dishes are ever seen from the inside.
    if (!gl_FrontFacing && kind != 3.0 && kind != 1.0) discard;
    float far = length(vWay);
    vec3 way = vWay / far;
    vec3 behind = skyAt(way);
    vec3 out_ = normalize(vOut) * (gl_FrontFacing ? 1.0 : -1.0);
    vec2 blur = max(fwidth(vCell), 0.001);
    float fine = max(blur.x, blur.y);
    // A lit side and a dark one, and what the sky and the lamps below give back.
    vec3 color = vTint * (0.2 + 0.66 * max(0.0, dot(out_, sunward)) + 0.1 * abs(out_.y)) + haze * 0.12;
    float open = 0.0;
    if (kind == 2.0) color = vTint;
    else if (kind == 5.0) {
      float turn = fract(beat + vLook.z);
      color = vTint * (beat < 0.0 ? 1.0 : 0.25 + 0.95 * smoothstep(0.0, 0.12, turn) * (1.0 - smoothstep(0.3, 0.5, turn)));
    } else if (kind == 3.0) {
      if (vCell.y < -0.5) discard;
      // Two rails, a strut to each bay, and a brace corner to corner, one way and then the other.
      vec2 in_ = vec2(fract(vCell.x), vCell.y);
      float lean = mod(floor(vCell.x), 2.0) < 0.5 ? in_.x : 1.0 - in_.x;
      float gap = min(min(in_.y, 1.0 - in_.y) - 0.1, min(min(in_.x, 1.0 - in_.x) - 0.045, abs(lean - in_.y) * 0.7071 - 0.055));
      float seen = 1.0 - smoothstep(-0.5 * fine, 0.5 * fine, gap);
      // Too far off to tell bar from gap, it is a thinner colour instead.
      float lost_ = smoothstep(0.22, 0.6, fine);
      if (seen < mix(0.5, -1.0, lost_)) discard;
      open = 0.52 * lost_;
    } else if (kind == 4.0) {
      vec2 in_ = abs(fract(vCell) - 0.5);
      float edge = 1.0 - smoothstep(0.5, 1.2, fine);
      color = vTint * (0.42 + 0.5 * abs(dot(out_, sunward)) + 0.3 * pow(1.0 - abs(dot(out_, way)), 2.0));
      color *= 1.0 + edge * ((chance(floor(vCell) + vLook.z) - 0.5) * 0.3 + 0.75 * smoothstep(0.43 - fine, 0.45 + fine * 0.5, max(in_.x, in_.y)));
    } else if (kind == 0.0 && abs(vUp) < 0.75) {
      vec2 at = floor(vCell);
      vec2 in_ = fract(vCell);
      // Whole bands of it on a world of glass, and ports in a row anywhere else.
      vec2 rim = vec2(mod(vLook.w, 2.0) > 0.7 ? 0.03 : 0.15, 0.28);
      vec2 pane = smoothstep(rim - blur, rim + blur, in_) * (1.0 - smoothstep(1.0 - rim - blur, 1.0 - rim + blur, in_));
      float floor_ = chance(vec2(at.y, vLook.z));
      float glassy = mod(vLook.w, 2.0);
      // Most floors of a station have no windows at all, unless it is a world of glass.
      float glazed = mix(step(floor_, glassy), glassy, smoothstep(0.7, 1.6, blur.y));
      float glass = glazed * mix(pane.x * pane.y, 0.33, smoothstep(0.4, 1.0, fine));
      float share = clamp(vLook.y * (floor_ < 0.14 ? 1.9 : 1.0), 0.0, 1.0);
      float on = mix(step(chance(at + vLook.z), share), share, smoothstep(0.7, 1.6, fine));
      float warm = fract(vLook.x) + (chance(at.yx + vLook.z * 1.7) - 0.5) * 0.4;
      // Plates of hull, no two quite alike, with a seam above and below each row and here and there between.
      float close = 1.0 - smoothstep(0.12, 0.5, fine);
      vec2 plate = vec2(floor(vCell.x / 3.0 + floor_ * 3.0), at.y);
      float seam = max(1.0 - smoothstep(0.02, 0.05 + blur.y, in_.y), 1.0 - smoothstep(0.012, 0.03 + blur.x * 0.34, fract(vCell.x / 3.0 + floor_ * 3.0)));
      color *= 1.0 + close * ((chance(plate + vLook.z) - 0.5) * 0.3 - 0.4 * seam);
      vec3 lamp = mix(vec3(0.62, 0.86, 1.0), vec3(1.0, 0.66, 0.28), clamp(0.25 + warm, 0.0, 1.0)) * (0.55 + 0.45 * chance(at + 3.0));
      color = mix(color, color * 0.4 + behind * 0.2, glass * 0.85);
      color += lamp * glass * on;
      // Its top edge is lit all the way round, and stays about a pixel wide until it is lost.
      float thick = max(1.5, 0.9 * fwidth(vTop));
      color = mix(color, vLook.w < 2.0 ? rims[0] : rims[1], (1.0 - smoothstep(thick * 0.8, thick * 1.2, vTop)) * clamp(3.0 / thick - 0.2, 0.0, 1.0));
    }
    float lost = 1.0 - exp(-pow(far * air * (kind == 2.0 || kind == 5.0 ? 0.86 : 1.0), 2.0));
    color = mix(color, behind, max(lost, open));
    float gone = smoothstep(0.84, 0.955, lost);
    if (vLook.y < 0.0) gone = max(gone, smoothstep(${(FINE * 0.55).toFixed(1)}, ${(FINE - STEP - 60).toFixed(1)}, far));
    if (gone > 0.0 && gone >= fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))))) discard;
    gl_FragColor = vec4(color, 1.0);
    #include <colorspace_fragment>
  }`
