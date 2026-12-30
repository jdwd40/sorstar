import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  Color,
  DoubleSide,
  Euler,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  Points,
  PointsMaterial,
  Quaternion,
  Vector3,
} from 'three'
import { MERGE_LENGTH, SLIP_LENGTH, laneCentre, type FlightRoute, type RoadSection } from '../../../flight'
import { hashString } from '../../../utils/hash'
import { sequence, tint, type Kit } from './kit'
import { arrowsOn } from './roadMarks'
import type { SkyLight } from './horizon'
import { OTHER_ROAD, OWN_ROAD, PLAIN, VERGE, groundAttributes, groundChanged, roadSurface, type Ground, type RoadSurface } from './roadSurface'
import type { RoadPath, RoadPoint } from './roadPath'
import { SHOULDER_WIDTH, smooth } from './roadShape'
import { setVeil, veiled } from './veil'
import type { Scatter } from './worlds/look'

/** Metres of road in one section, and how many are laid at a time. */
export const SECTION = 480
const AHEAD = 6
const BEHIND = 5
const COUNT = AHEAD + BEHIND + 1

/**
 * The road itself: plates of slate with dark gaps between them, so that lanes
 * can be told apart from the sky and from each other at a glance. Darker in a
 * tunnel, where the lamps are what lights it.
 */
export const SURFACE = { gap: '#152236', plate: '#253a54', boredGap: '#111b2b', other: '#282f40' }

/** Steps along the road in one section. A keep-left road changes width often, and needs them closer. */
const RIBBON_STEPS = 16
const KEEP_LEFT_STEPS = 40
const LIGHT_GAP = 120
const DASH_GAP = 40
const SCATTER = 10

/** Steps along a tunnel's walls in one section, and points round them. */
const BORE_STEPS = 24
/** Where a tunnel's walls stop being upright, and how high the crown is, above the ship's keel line. */
const BORE_WALL = 27
const BORE_CROWN = 46
const BORE_ARC = 6
/** Metres a tunnel's wall stands off the lanes. */
export const BORE_MARGIN = 4
/** From one tunnel lamp to the next. */
export const LAMP_GAP = 40
/** A guard rail stands this far outside the road, from this high to this high. */
const RAIL_OUT = 2.4
const RAIL = [-3.2, -1.5] as const
/** On the slow side it is only a kerb, under the keel of any ship told to pull over there. */
const KERB = [-4, -3.4] as const
/** No rail this near a crossing that slip roads run to, nor beside a stop on the way in or out of it. */
const RAMP_ROOM = 960
/** A road that has climbed this far above its usual level shows the keel it is built on. */
const KEEL_HEIGHT = 5

/** The walls and roof of a tunnel over a road with these edges, from the left foot round to the right. */
export function borePoints([left, right]: [number, number]): [number, number][] {
  const middle = (left + right) / 2
  const half = (right - left) / 2 + BORE_MARGIN
  // From the road's own edge, so there is no gap to see out by.
  const points: [number, number][] = [
    [left, -4.2],
    [middle - half, -4.2],
  ]
  for (let i = 0; i <= BORE_ARC; i++) {
    const turn = Math.PI * (1 - i / BORE_ARC)
    points.push([middle + Math.cos(turn) * half, BORE_WALL + Math.sin(turn) * (BORE_CROWN - BORE_WALL)])
  }
  return [...points, [middle + half, -4.2], [right, -4.2]]
}

/** The line along the edge lies a little above the road, and laps over it, or there would be a slit to see out by. */
const EDGE_LAP = 0.3

/** The colour of the road's edge says what kind of road it is before any sign does. */
const EDGE_TONES: Partial<Record<RoadSection['feature'], string>> = {
  frontier: '#a87b3a',
  trunk: '#67e8f9',
  narrowing: '#fbbf24',
  tunnel: '#fde68a',
}

/** Something along the side of the road. */
interface Edging {
  x: number
  stands: boolean
}

interface Strip {
  color(distance: number): [number, number, number]
  /** Left and right edge at a distance along the road. */
  edges: (distance: number) => [number, number]
  height: number
  /** What it is made of. Nothing but its colour, if left out. */
  kind?: number
  /** How much higher its right edge is than its left, for something that stands up. 0 where there is a gap in it. */
  rise?: (distance: number) => number
}

/** One stretch of road. Its buffers are written again each time it is moved up to the front. */
interface Section {
  index: number
  model: Group
  origin: RoadPoint
  ribbon: BufferGeometry
  /** Says where on the road a point of the ribbon is. */
  lie: (slot: number, ground: Ground) => void
  lights: BufferGeometry
  boxes: InstancedMesh
  bore: Mesh | null
  rocks: InstancedMesh
  pods: InstancedMesh
}

/**
 * The road near the ship: a fixed handful of sections, each moved from behind
 * to the front as the ship passes. Every section keeps its points relative to
 * its own start, so the numbers the GPU sees stay small 15 km down the road.
 * They come and go beyond the fog, ahead and behind.
 */
export class RoadSections {
  readonly model = new Group()
  private readonly sections: Section[] = []
  private readonly strips: Strip[]
  private readonly seed: number
  private readonly steps: number
  private readonly surface: RoadSurface
  /** The rock inside tunnels. */
  private readonly walls: MeshBasicMaterial

  constructor(
    kit: Kit,
    private readonly route: FlightRoute,
    private readonly path: RoadPath,
    private readonly scatterAt: { from: Scatter; to: Scatter },
    private readonly tones: { from: string; to: string },
    sky: SkyLight,
    /** Whether something else stands there: how far along, how far across, and how much room is wanted. */
    private readonly taken: (distance: number, lateral: number, size: number) => boolean = () => false,
  ) {
    this.seed = hashString(`scatter:${route.id}`)
    const { shape } = path
    const plain = (color: string): Strip['color'] => {
      const tone = tint(color)
      return () => tone
    }
    const keepLeft = route.rules === 'keep-left'
    const [slab, bored] = [tint(SURFACE.gap), tint(SURFACE.boredGap)]
    const inTunnel = (s: number) => keepLeft && shape.section(s).tunnel
    const road = (kind: number, edges: Strip['edges'], height: number, edge: Strip['color'], base: Strip['color']): Strip[] => [
      { color: base, edges, height, kind },
      { color: edge, edges: (s) => [edges(s)[0] - 1.2, edges(s)[0] + EDGE_LAP], height: height + 0.1 },
      { color: edge, edges: (s) => [edges(s)[1] - EDGE_LAP, edges(s)[1] + 1.2], height: height + 0.1 },
    ]
    this.steps = keepLeft ? KEEP_LEFT_STEPS : RIBBON_STEPS
    const usual = tint('#818cf8')
    const edgeTones = new Map(Object.entries(EDGE_TONES).map(([feature, tone]) => [feature, tint(tone)]))
    this.strips = [
      ...road(OWN_ROAD, shape.own, -4, keepLeft ? (s) => edgeTones.get(shape.section(s).feature) ?? usual : plain('#818cf8'), (s) => (inTunnel(s) ? bored : slab)),
      ...road(OTHER_ROAD, shape.other, shape.otherHeight - 4, plain('#be7a5a'), plain(SURFACE.other)),
    ]
    if (keepLeft) {
      // Hard shoulders, on the left of either direction.
      this.strips.push(
        { kind: VERGE, color: plain('#2d3e53'), edges: (s) => [shape.own(s)[0] - 1.2 - shape.shoulder(s), shape.own(s)[0] - 1.2], height: -4 },
        {
          kind: VERGE,
          color: plain('#34343f'),
          edges: (s) => [shape.other(s)[1] + 1.2, shape.other(s)[1] + 1.2 + shape.shoulder(s)],
          height: shape.otherHeight - 4,
        },
      )
      // Guard rails, with a line of light along the top of each.
      const steel = plain('#3a4c69')
      const dimmed = new Map([...edgeTones].map(([feature, tone]) => [feature, tone.map((c) => c * 0.55) as [number, number, number]]))
      const quiet = tint('#5b9cc0')
      const line: Strip['color'] = (s) => dimmed.get(shape.section(s).feature) ?? quiet
      for (const [at, [foot, top]] of [
        [this.kerb, KERB],
        [this.rightRail, RAIL],
        [this.farRail, RAIL],
      ] as const) {
        const edges = (s: number): [number, number] => [at(s).x, at(s).x]
        this.strips.push(
          { color: steel, edges, height: foot, rise: (s) => (at(s).stands ? top - foot : 0) },
          { color: line, edges, height: top, rise: (s) => (at(s).stands ? 0.32 : 0) },
        )
      }
    }

    this.surface = roadSurface(kit, sky)
    const surface = this.surface.material
    this.walls = kit.own(veiled(new MeshBasicMaterial({ vertexColors: true, side: DoubleSide })))
    const glow = kit.own(
      new PointsMaterial({
        map: kit.glow,
        size: 9,
        vertexColors: true,
        transparent: true,
        blending: AdditiveBlending,
        depthWrite: false,
      }),
    )
    const lit = kit.own(new MeshBasicMaterial())
    const stone = kit.paint('#ffffff')
    const lightSlots = Math.ceil(SECTION / LIGHT_GAP) * 4
    const boxSlots = keepLeft ? 400 : lightSlots
    const tunnels = route.road.sections.some((section) => section.tunnel)
    const around = borePoints([0, 1]).length
    const boreIndex: number[] = []
    for (let i = 0; i < BORE_STEPS; i++) {
      for (let k = 0; k < around - 1; k++) {
        const a = i * around + k
        boreIndex.push(a, a + 1, a + around, a + 1, a + around + 1, a + around)
      }
    }
    const vertices = this.strips.length * (this.steps + 1) * 2

    const index: number[] = []
    for (let strip = 0; strip < this.strips.length; strip++) {
      const base = strip * (this.steps + 1) * 2
      for (let i = 0; i < this.steps; i++) {
        const a = base + i * 2
        index.push(a, a + 1, a + 2, a + 1, a + 3, a + 2)
      }
    }

    for (let i = 0; i < COUNT; i++) {
      const buffer = (slots: number) => {
        const geometry = kit.own(new BufferGeometry())
        geometry.setAttribute('position', new BufferAttribute(new Float32Array(slots * 3), 3))
        geometry.setAttribute('color', new BufferAttribute(new Float32Array(slots * 3), 3))
        return geometry
      }
      const ribbon = buffer(vertices)
      ribbon.setIndex(index)
      const lie = groundAttributes(ribbon, vertices)
      const lights = buffer(lightSlots)
      const boxes = kit.own(new InstancedMesh(kit.box, lit, boxSlots))
      const rocks = kit.own(new InstancedMesh(kit.rock, stone, SCATTER))
      const pods = kit.own(new InstancedMesh(kit.tube, lit, SCATTER))
      const model = new Group()
      model.add(new Mesh(ribbon, surface), new Points(lights, glow), boxes, rocks, pods)
      let bore: Mesh | null = null
      if (tunnels) {
        const walls = buffer((BORE_STEPS + 1) * around)
        walls.setIndex(boreIndex)
        bore = new Mesh(walls, this.walls)
        model.add(bore)
      }
      // Always near the ship, and their bounds change under them.
      for (const part of model.children) part.frustumCulled = false
      this.model.add(model)
      this.sections.push({ index: NaN, model, origin: path.at(0), ribbon, lie, lights, boxes, bore, rocks, pods })
    }
  }

  /** The kerb outside the slow side, and the rails down the middle and beyond the other road: how far across, and whether there is one here. */
  private readonly kerb = (s: number): Edging => {
    const { shape } = this.path
    const { slip, tunnel } = shape.section(s)
    const stands = !tunnel && slip === 'none' && this.between(s) && !this.open(s)
    return { x: shape.own(s)[0] - 1.2 - shape.shoulder(s) - RAIL_OUT, stands }
  }
  private readonly rightRail = (s: number): Edging => {
    const { shape } = this.path
    const { tunnel, feature } = shape.section(s)
    // A trunk road has a wall there.
    return { x: shape.own(s)[1] + RAIL_OUT, stands: !tunnel && feature !== 'trunk' }
  }
  private readonly farRail = (s: number): Edging => {
    const { shape } = this.path
    const stands = !shape.section(s).tunnel && this.between(s) && this.route.road.crossings.every((c) => Math.abs(c.distance - s) >= RAMP_ROOM)
    return { x: shape.other(s)[1] + 1.2 + shape.shoulder(s) + RAIL_OUT, stands }
  }
  /** Between the ports, and not past either of them. */
  private readonly between = (s: number): boolean => s > 0 && s < this.route.length

  /** Whether the slow side is open here, for a slip road to a stop or to a crossing. */
  private open(s: number): boolean {
    const { route } = this
    return (
      route.exits.some(({ distance }) => s > distance - 40 && s < distance + SLIP_LENGTH + MERGE_LENGTH + 40) ||
      route.road.crossings.some(({ distance }) => Math.abs(distance - s) < RAMP_ROOM)
    )
  }

  /**
   * Lays the road around `distance`, with `centre` at the scene's origin. What
   * is well behind the ship is drawn only for a view that is `turned`.
   */
  update(distance: number, centre: RoadPoint, turned: boolean): void {
    // Seen from outside, a tunnel's walls come and go with the rock they are in. From inside they are whole, however far on.
    let away = Infinity
    for (const { tunnel, start, end } of this.route.road.sections) if (tunnel) away = Math.min(away, Math.max(start - distance, distance - end, 0))
    setVeil(this.walls, away)
    const first = Math.floor(distance / SECTION) - BEHIND
    for (let index = first; index < first + COUNT; index++) {
      const section = this.sections[((index % COUNT) + COUNT) % COUNT]
      if (section.index !== index) this.lay(section, index)
    }
    for (const { index, model, origin } of this.sections) {
      model.visible = turned || index >= first + BEHIND - 1
      model.position.set(origin.x - centre.x, origin.y - centre.y, origin.z - centre.z)
    }
  }

  /** What the surface has to know about a place on the road: which carriageway it is, where its lamps are and how dark it is there. */
  private ground(kind: number, s: number, along: number): Omit<Ground, 'lateral'> {
    const { path, route } = this
    const { shape } = path
    const { heading, pitch } = path.at(s)
    const keepLeft = route.rules === 'keep-left'
    const { tunnel, feature } = shape.section(s)
    const other = kind === OTHER_ROAD
    const [left, right] = other ? shape.other(s) : shape.own(s)
    const out = keepLeft ? shape.shoulder(s) : 0
    const near = laneCentre(route.road, route.road.slow) + 15
    // Lanes of the other road are counted from the side nearest this one, which moves with the median.
    const line = other ? (shape.outward < 0 ? left : right) : near
    let shade = 0
    for (const { distance, width, kind: way } of keepLeft && kind !== PLAIN ? route.road.crossings : []) {
      if (way === 'over') shade = Math.max(shade, 1 - smooth(width / 2 - 8, width / 2 + 10, Math.abs(s - distance)))
    }
    return {
      kind, along, left, right, line,
      // The first road is wider beside its berths, but has no lane there.
      last: keepLeft || other ? 1e4 : near,
      heading, pitch, shade,
      lamps: tunnel ? (other ? 0 : 40) : feature === 'frontier' ? 240 : LIGHT_GAP,
      lampLeft: tunnel ? left - 2 : left - 4 - (other ? 0 : out),
      lampRight: tunnel ? right + 2 : right + 4 + (other ? out : 0),
    }
  }

  /** Leaves out what only shows close by, where detail is dear. */
  setFine(fine: boolean): void {
    this.surface.setFine(fine)
  }

  private lay(section: Section, index: number): void {
    const { path, route } = this
    const start = index * SECTION
    const origin = path.at(start)
    section.index = index
    section.origin = origin
    const place = new Vector3()
    const put = (s: number, lateral: number, height: number): Vector3 => {
      const p = path.offset(s, lateral, height)
      return place.set(p.x - origin.x, p.y - origin.y, p.z - origin.z)
    }

    const at = section.ribbon.getAttribute('position')
    const color = section.ribbon.getAttribute('color')
    let v = 0
    for (const strip of this.strips) {
      const kind = strip.kind ?? PLAIN
      for (let i = 0; i <= this.steps; i++) {
        const along = (i / this.steps) * SECTION
        const s = start + along
        const [left, right] = strip.edges(s)
        const tone = strip.color(s)
        const ground = this.ground(kind, s, along)
        for (const [lateral, height] of [[left, strip.height], [right, strip.height + (strip.rise?.(s) ?? 0)]]) {
          const p = put(s, lateral, height)
          at.setXYZ(v, p.x, p.y, p.z)
          color.setXYZ(v, ...tone)
          section.lie(v, { ...ground, lateral })
          v++
        }
      }
    }
    groundChanged(section.ribbon)
    at.needsUpdate = true
    color.needsUpdate = true

    const matrix = new Matrix4()
    const turn = new Quaternion()
    const size = new Vector3()
    const tone = new Color()
    let box = 0
    const addBox = (s: number, lateral: number, height: number, [w, h, d]: number[], paint: string, yaw = 0) => {
      if (box >= section.boxes.instanceMatrix.count) return
      const { heading, pitch } = path.at(s)
      turn.setFromEuler(new Euler(pitch, yaw - heading, 0, 'YXZ'))
      section.boxes.setMatrixAt(box, matrix.compose(put(s, lateral, height), turn, size.set(w, h, d)))
      section.boxes.setColorAt(box, tone.set(paint))
      box++
    }

    const { shape } = path
    const { otherHeight } = shape
    const keepLeft = route.rules === 'keep-left'
    if (keepLeft) this.build(start, addBox)

    // Marker lights: posts on both roads, blue-white outbound and warm oncoming.
    const spots = section.lights.getAttribute('position')
    const glows = section.lights.getAttribute('color')
    let spot = 0
    const shine = (s: number, lateral: number, height: number, paint: string) => {
      const p = put(s, lateral, height)
      spots.setXYZ(spot, p.x, p.y, p.z)
      glows.setXYZ(spot, ...tint(paint))
      spot++
    }
    for (let s = start; s < start + SECTION; s += LIGHT_GAP) {
      const [left, right] = path.edges(s)
      const [from, to] = shape.other(s)
      const { feature, tunnel } = shape.section(s)
      if (tunnel) {
        // Its lamps are on the walls, and the other road is behind them.
        for (const lateral of [left - 2, right + 2]) shine(s, lateral, 22, '#fde68a')
        continue
      }
      // A frontier road is lit half as often.
      if (feature === 'frontier' && Math.round(s / LIGHT_GAP) % 2 !== 0) continue
      const out = keepLeft ? shape.shoulder(s) : 0
      const tone = feature === 'frontier' ? '#fbbf24' : '#67e8f9'
      const pairs: [number, number, string][] = [
        [left - 4 - out, 0, tone],
        [right + 4, 0, tone],
        [from - 4, otherHeight, '#fb923c'],
        [to + 4 + out, otherHeight, '#fb923c'],
      ]
      pairs.forEach(([lateral, height, paint], i) => {
        // On the shoulder a ship may be told to stop: its lamps are low enough to rest over.
        const low = i === 0 && out > 1
        addBox(s, lateral, height - (low ? 3.7 : 1), [0.8, low ? 1 : 7, 0.8], '#334155')
        shine(s, lateral, height + (low ? -3 : 3), paint)
      })
    }
    spots.needsUpdate = true
    glows.needsUpdate = true
    section.lights.setDrawRange(0, spot)
    section.boxes.count = box
    section.boxes.instanceMatrix.needsUpdate = true
    if (section.boxes.instanceColor) section.boxes.instanceColor.needsUpdate = true

    if (section.bore) this.enclose(section.bore, start, put)
    this.strew(section, start, put)
  }

  /** What a keep-left road has besides its lanes: arrows, a barrier on a trunk road, tunnel lamps, and a keel under a flyover. */
  private build(
    start: number,
    addBox: (s: number, lateral: number, height: number, size: number[], paint: string, yaw?: number) => void,
  ): void {
    const { route } = this
    const { shape } = this.path
    const { road } = route
    for (const { distance, lane, turn } of arrowsOn(route, start, start + SECTION)) {
      const lateral = laneCentre(road, lane)
      const paint = turn === 0 ? '#e0e7ff' : '#fde047'
      // Turned to the left is a positive turn about the upright.
      addBox(distance, lateral, -3.75, [1.6, 0.1, 16], paint, turn)
      const [across, ahead] = [-Math.sin(turn), Math.cos(turn)]
      for (const side of [-1, 1]) {
        // Two short strokes back from the tip.
        const spread = turn + side * 0.7
        const tip = 8
        addBox(
          distance + ahead * tip - Math.cos(spread) * 3.2,
          lateral + across * tip + Math.sin(spread) * 3.2,
          -3.75,
          [1.6, 0.1, 7.5],
          paint,
          spread,
        )
      }
    }
    this.reflect(start, addBox)
    for (let s = start; s < start + SECTION; s += DASH_GAP) {
      const { feature, tunnel, throughLanes } = shape.section(s)
      const [left, right] = shape.own(s)
      const [from, to] = shape.other(s)
      if (tunnel) {
        for (const lateral of [left - 3, right + 3]) addBox(s, lateral, 22, [0.8, 1.2, 14], '#fde68a')
        // A rib overhead, close enough together to feel the speed by.
        addBox(s, (left + right) / 2, BORE_CROWN - 2.5, [(right - left) * 0.5, 1.2, 2], '#57534e')
        // Lamps under it, a lit kerb, and a green light over each way out on foot.
        for (const side of [-1, 1]) addBox(s, (left + right) / 2 + side * (right - left) * 0.16, BORE_CROWN - 3.4, [4.5, 0.5, 9], '#fff3c4')
        // All of it back against the wall, which the widest hull only just clears.
        for (const lateral of [left - 3.8, right + 3.8]) {
          addBox(s, lateral, 2, [0.5, 11, 1.6], '#4a423d')
          for (const on of [DASH_GAP / 4, (DASH_GAP * 3) / 4]) addBox(s + on, lateral, -2.9, [0.6, 0.7, 1.6], '#fbbf24')
        }
        if (Math.round(s / DASH_GAP) % 6 === 0) {
          addBox(s + 12, left - 3.8, 0.5, [0.5, 8, 5], '#14532d')
          addBox(s + 12, left - 3.8, 6, [0.6, 1.8, 6], '#34d399')
        }
        continue
      }
      const middle = (right + from) / 2
      if (feature === 'trunk') addBox(s, middle, -2, [2, 6, DASH_GAP - 2], '#475569')
      if (throughLanes >= 8 && Math.round(s / DASH_GAP) % 4 === 0) {
        // Tall masts down the middle, lighting both roads.
        addBox(s, middle, 24, [1.4, 58, 1.4], '#475569')
        addBox(s, middle, 53, [56, 1.4, 1.4], '#475569')
        for (const side of [-1, 1]) addBox(s, middle + side * 24, 51.8, [12, 0.8, 3], '#e0f2fe')
      }
      const lift = shape.height(s)
      if (lift < KEEL_HEIGHT) continue
      // A deck under each road, and a keel under that with masts hung from it, but not where another road goes through.
      addBox(s, (left - SHOULDER_WIDTH + right) / 2, -7.5, [right - left + SHOULDER_WIDTH, 5, DASH_GAP], '#1e293b')
      addBox(s, (from + to + SHOULDER_WIDTH) / 2, shape.otherHeight - 7.5, [to - from + SHOULDER_WIDTH, 5, DASH_GAP], '#1e293b')
      const clear = road.crossings.every((crossing) => Math.abs(crossing.distance - s) > crossing.width / 2 + 12)
      if (!clear) continue
      const keels = [(left + right) / 2, (from + to) / 2]
      for (const lateral of keels) addBox(s, lateral, -13, [14, 6, DASH_GAP], '#334155')
      if (Math.round(s / DASH_GAP) % 2 === 0) addBox(s, (left + to) / 2, -12, [to - left, 3, 5], '#334155')
      if (Math.round(s / DASH_GAP) % 5 !== 0) continue
      for (const lateral of keels) {
        // Each narrower than the one above it, to a red light at the end.
        addBox(s, lateral, -25, [22, 18, 22], '#2c3748')
        addBox(s, lateral, -24, [22.6, 1.6, 22.6], '#fde68a')
        addBox(s, lateral, -44, [12, 20, 12], '#3d4a5f')
        addBox(s, lateral, -68, [4, 28, 4], '#8796ac')
        addBox(s, lateral, -83, [3, 3, 3], '#ff4d4d')
      }
    }
  }

  /** Lit heads on the rails, spaced evenly: how near and how fast can be told from them, and from the studs in the road between. */
  private reflect(start: number, addBox: (s: number, lateral: number, height: number, size: number[], paint: string) => void): void {
    const { shape } = this.path
    for (let s = start + DASH_GAP / 2; s < start + SECTION; s += DASH_GAP) {
      const { feature, tunnel } = shape.section(s)
      // A frontier road has a third as many lit heads, and nobody lights the far side of it.
      if (tunnel || (feature === 'frontier' && Math.round((s - DASH_GAP / 2) / DASH_GAP) % 3 !== 0)) continue
      const head = feature === 'frontier' ? '#fbbf24' : '#67e8f9'
      const kerb = this.kerb(s)
      if (kerb.stands) addBox(s, kerb.x, -3.35, [0.8, 0.6, 3], head)
      for (const [rail, tone] of [
        [this.rightRail(s), head],
        [feature === 'frontier' ? null : this.farRail(s), '#fb923c'],
      ] as const) {
        if (!rail?.stands) continue
        const lateral = rail.x
        addBox(s, lateral, -2.4, [0.7, 3.4, 0.7], '#1e293b')
        addBox(s, lateral, -0.2, [0.8, 1.7, 0.8], tone)
      }
    }
  }

  /** The rock round the ship's road, for as much of this stretch as is in a tunnel. */
  private enclose(bore: Mesh, start: number, put: (s: number, lateral: number, height: number) => Vector3): void {
    const tunnel = this.route.road.sections.find((s) => s.tunnel && s.start < start + SECTION && s.end > start)
    bore.visible = tunnel !== undefined
    if (!tunnel) return
    const at = bore.geometry.getAttribute('position')
    const color = bore.geometry.getAttribute('color')
    const from = Math.max(start, tunnel.start)
    const to = Math.min(start + SECTION, tunnel.end)
    const tone = new Color()
    let v = 0
    for (let i = 0; i <= BORE_STEPS; i++) {
      const s = from + (i / BORE_STEPS) * (to - from)
      const random = sequence(this.seed + Math.round(s) * 131)
      for (const [lateral, height] of borePoints(this.path.edges(s))) {
        const p = put(s, lateral, height)
        at.setXYZ(v, p.x, p.y, p.z)
        // Lighter where the lamps are.
        tone.set('#6b5f58').multiplyScalar(0.3 + random() * 0.35 + (height > 15 && height < 30 ? 0.35 : 0))
        color.setXYZ(v, tone.r, tone.g, tone.b)
        v++
      }
    }
    at.needsUpdate = true
    color.needsUpdate = true
  }

  /** Rocks or lit greenhouses well clear of the road: thick near the ports, sparse between. */
  private strew(section: Section, start: number, put: (s: number, lateral: number, height: number) => Vector3): void {
    const { route } = this
    const random = sequence(this.seed + section.index * 977)
    const share = (start + SECTION / 2) / route.length
    const leaving = share < 0.5
    const kind = leaving ? this.scatterAt.from : this.scatterAt.to
    const paint = new Color(leaving ? this.tones.from : this.tones.to)
    const near = Math.abs(share - 0.5) * 2
    const count = kind !== 'none' && share > 0 && share < 1 ? Math.round(2 + near * near * (SCATTER - 2)) : 0
    const strewn = kind === 'rock' ? section.rocks : section.pods
    section.rocks.count = 0
    section.pods.count = 0
    const matrix = new Matrix4()
    const turn = new Quaternion()
    const size = new Vector3()
    for (let i = 0; i < count; i++) {
      const right = random() < 0.5
      let lateral = right ? 170 + random() * 400 : -280 - random() * 420
      const along = start + random() * SECTION
      if (route.rules === 'keep-left') {
        // As far off, from the road that is on that side here.
        const { shape } = this.path
        lateral = right ? lateral - 170 + shape.other(along)[1] + 50 : lateral + 280 - 200
        if (shape.section(along).tunnel || route.road.crossings.some((c) => Math.abs(c.distance - along) < 1100)) continue
      }
      const at = put(along, lateral, -120 + random() * 220)
      const bulk = 7 + random() * 20
      if (this.taken(along, lateral, bulk + 12)) continue
      if (kind === 'rock') {
        turn.setFromEuler(new Euler(random() * 6, random() * 6, 0))
        size.set(bulk, bulk * (0.6 + random() * 0.4), bulk * (0.7 + random() * 0.6))
      } else {
        turn.setFromEuler(new Euler(Math.PI / 2, 0, random()))
        size.set(bulk * 0.35, bulk * 1.7, bulk * 0.35)
      }
      strewn.setMatrixAt(strewn.count, matrix.compose(at, turn, size))
      strewn.setColorAt(strewn.count++, paint)
    }
    strewn.instanceMatrix.needsUpdate = true
    if (strewn.instanceColor) strewn.instanceColor.needsUpdate = true
  }
}
