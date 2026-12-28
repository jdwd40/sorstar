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
import { laneCentre, type FlightRoute, type RoadSection } from '../../../flight'
import { hashString } from '../../../utils/hash'
import { sequence, tint, type Kit } from './kit'
import { arrowsOn } from './roadMarks'
import type { RoadPath, RoadPoint } from './roadPath'
import { SHOULDER_WIDTH } from './roadShape'
import type { Scatter } from './worlds/look'

/** Metres of road in one section, and how many are laid at a time. */
export const SECTION = 480
const AHEAD = 6
const BEHIND = 5
const COUNT = AHEAD + BEHIND + 1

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
/** A road this far off the ground stands on piers. */
const PIER_HEIGHT = 5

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

/** The colour of the road's edge says what kind of road it is before any sign does. */
const EDGE_TONES: Partial<Record<RoadSection['feature'], string>> = {
  frontier: '#a87b3a',
  trunk: '#67e8f9',
  narrowing: '#fbbf24',
  tunnel: '#fde68a',
}

interface Strip {
  color(distance: number): [number, number, number]
  /** Left and right edge at a distance along the road. */
  edges: (distance: number) => [number, number]
  height: number
}

/** One stretch of road. Its buffers are written again each time it is moved up to the front. */
interface Section {
  index: number
  model: Group
  origin: RoadPoint
  ribbon: BufferGeometry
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

  constructor(
    kit: Kit,
    private readonly route: FlightRoute,
    private readonly path: RoadPath,
    private readonly scatterAt: { from: Scatter; to: Scatter },
    private readonly tones: { from: string; to: string },
  ) {
    this.seed = hashString(`scatter:${route.id}`)
    const { shape } = path
    const plain = (color: string): Strip['color'] => {
      const tone = tint(color)
      return () => tone
    }
    const road = (edges: Strip['edges'], height: number, edge: Strip['color']): Strip[] => [
      { color: plain('#0c1130'), edges, height },
      { color: edge, edges: (s) => [edges(s)[0] - 1.2, edges(s)[0]], height: height + 0.1 },
      { color: edge, edges: (s) => [edges(s)[1], edges(s)[1] + 1.2], height: height + 0.1 },
    ]
    const keepLeft = route.rules === 'keep-left'
    this.steps = keepLeft ? KEEP_LEFT_STEPS : RIBBON_STEPS
    const usual = tint('#818cf8')
    const edgeTones = new Map(Object.entries(EDGE_TONES).map(([feature, tone]) => [feature, tint(tone)]))
    this.strips = [
      ...road(shape.own, -4, keepLeft ? (s) => edgeTones.get(shape.section(s).feature) ?? usual : plain('#818cf8')),
      ...road(shape.other, shape.otherHeight - 4, plain('#be7a5a')),
    ]
    if (keepLeft) {
      // Hard shoulders, on the left of either direction.
      this.strips.push(
        { color: plain('#1b2142'), edges: (s) => [shape.own(s)[0] - 1.2 - shape.shoulder(s), shape.own(s)[0] - 1.2], height: -4 },
        {
          color: plain('#2a1d2c'),
          edges: (s) => [shape.other(s)[1] + 1.2, shape.other(s)[1] + 1.2 + shape.shoulder(s)],
          height: shape.otherHeight - 4,
        },
      )
    }

    const surface = kit.own(new MeshBasicMaterial({ vertexColors: true, side: DoubleSide }))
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
    const boxSlots = keepLeft ? 360 : Math.ceil(SECTION / DASH_GAP) * 6 + lightSlots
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
        bore = new Mesh(walls, surface)
        model.add(bore)
      }
      // Always near the ship, and their bounds change under them.
      for (const part of model.children) part.frustumCulled = false
      this.model.add(model)
      this.sections.push({ index: NaN, model, origin: path.at(0), ribbon, lights, boxes, bore, rocks, pods })
    }
  }

  /**
   * Lays the road around `distance`, with `centre` at the scene's origin. What
   * is well behind the ship is drawn only for a view that is `turned`.
   */
  update(distance: number, centre: RoadPoint, turned: boolean): void {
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
      for (let i = 0; i <= this.steps; i++) {
        const s = start + (i / this.steps) * SECTION
        for (const lateral of strip.edges(s)) {
          const p = put(s, lateral, strip.height)
          at.setXYZ(v, p.x, p.y, p.z)
          color.setXYZ(v, ...strip.color(s))
          v++
        }
      }
    }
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

    // Seams across the road, close enough together to feel the speed by, and
    // lane dashes: between the lanes there are, wherever there are two or more.
    const { shape } = path
    const { otherHeight } = shape
    const keepLeft = route.rules === 'keep-left'
    for (let s = start; s < start + SECTION; s += DASH_GAP) {
      const [left, right] = path.edges(s)
      addBox(s, (left + right) / 2, -3.95, [right - left, 0.1, 1.4], '#1f2756')
      for (const line of shape.lines(s)) addBox(s, line, -3.8, [0.7, 0.1, 14], '#a5b4fc')
      for (const line of shape.otherLines(s)) addBox(s, line, otherHeight - 3.8, [0.7, 0.1, 14], '#8a6456')
    }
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
      for (const [lateral, height, paint] of pairs) {
        addBox(s, lateral, height - 1, [0.8, 7, 0.8], '#334155')
        shine(s, lateral, height + 3, paint)
      }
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

  /** What a keep-left road has besides its lanes: arrows, a barrier on a trunk road, tunnel lamps, and piers under a flyover. */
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
    for (let s = start; s < start + SECTION; s += DASH_GAP) {
      const { feature, tunnel, throughLanes } = shape.section(s)
      const [left, right] = shape.own(s)
      const [from, to] = shape.other(s)
      if (tunnel) {
        for (const lateral of [left - 3, right + 3]) addBox(s, lateral, 22, [0.8, 1.2, 14], '#fde68a')
        // A rib overhead, close enough together to feel the speed by.
        addBox(s, (left + right) / 2, BORE_CROWN - 2.5, [(right - left) * 0.5, 1.2, 2], '#57534e')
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
      if (lift < PIER_HEIGHT) continue
      // A deck under each road, and piers, but not where another road goes through.
      addBox(s, (left - SHOULDER_WIDTH + right) / 2, -7.5, [right - left + SHOULDER_WIDTH, 5, DASH_GAP], '#1e293b')
      addBox(s, (from + to + SHOULDER_WIDTH) / 2, shape.otherHeight - 7.5, [to - from + SHOULDER_WIDTH, 5, DASH_GAP], '#1e293b')
      const clear = road.crossings.every((crossing) => Math.abs(crossing.distance - s) > crossing.width / 2 + 12)
      if (clear && Math.round(s / DASH_GAP) % 2 === 0) {
        for (const lateral of [left, right, from, to]) addBox(s, lateral, -10 - lift / 2, [5, lift, 5], '#334155')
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
