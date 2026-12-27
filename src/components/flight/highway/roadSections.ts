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
import { segmentAt, type FlightRoute } from '../../../flight'
import { hashString } from '../../../utils/hash'
import { sequence, tint, type Kit } from './kit'
import { ONCOMING_HEIGHT, ONCOMING_LATERAL, type RoadPath, type RoadPoint } from './roadPath'
import type { Scatter } from './worlds/look'

/** Metres of road in one section, and how many are laid at a time. */
export const SECTION = 480
const AHEAD = 6
const BEHIND = 5
const COUNT = AHEAD + BEHIND + 1

const RIBBON_STEPS = 16
const LIGHT_GAP = 120
const DASH_GAP = 40
const SCATTER = 10

const ONCOMING_HALF = 45

interface Strip {
  color: [number, number, number]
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

  constructor(
    kit: Kit,
    private readonly route: FlightRoute,
    private readonly path: RoadPath,
    private readonly scatterAt: { from: Scatter; to: Scatter },
    private readonly tones: { from: string; to: string },
  ) {
    this.seed = hashString(`scatter:${route.id}`)
    const road = (edges: (s: number) => [number, number], height: number, edge: string): Strip[] => [
      { color: tint('#0c1130'), edges, height },
      { color: tint(edge), edges: (s) => [edges(s)[0] - 1.2, edges(s)[0]], height: height + 0.1 },
      { color: tint(edge), edges: (s) => [edges(s)[1], edges(s)[1] + 1.2], height: height + 0.1 },
    ]
    this.strips = [
      ...road(path.edges, -4, '#818cf8'),
      ...road(() => [ONCOMING_LATERAL - ONCOMING_HALF, ONCOMING_LATERAL + ONCOMING_HALF], ONCOMING_HEIGHT - 4, '#be7a5a'),
    ]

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
    const boxSlots = Math.ceil(SECTION / DASH_GAP) * 6 + lightSlots
    const vertices = this.strips.length * (RIBBON_STEPS + 1) * 2

    const index: number[] = []
    for (let strip = 0; strip < this.strips.length; strip++) {
      const base = strip * (RIBBON_STEPS + 1) * 2
      for (let i = 0; i < RIBBON_STEPS; i++) {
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
      // Always near the ship, and their bounds change under them.
      for (const part of model.children) part.frustumCulled = false
      this.model.add(model)
      this.sections.push({ index: NaN, model, origin: path.at(0), ribbon, lights, boxes, rocks, pods })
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
      for (let i = 0; i <= RIBBON_STEPS; i++) {
        const s = start + (i / RIBBON_STEPS) * SECTION
        for (const lateral of strip.edges(s)) {
          const p = put(s, lateral, strip.height)
          at.setXYZ(v, p.x, p.y, p.z)
          color.setXYZ(v, ...strip.color)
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
    const addBox = (s: number, lateral: number, height: number, [w, h, d]: number[], paint: string) => {
      const { heading, pitch } = path.at(s)
      turn.setFromEuler(new Euler(pitch, -heading, 0, 'YXZ'))
      section.boxes.setMatrixAt(box, matrix.compose(put(s, lateral, height), turn, size.set(w, h, d)))
      section.boxes.setColorAt(box, tone.set(paint))
      box++
    }

    // Seams across the road, close enough together to feel the speed by, and
    // lane dashes: between the lanes there are, wherever there are two or more.
    for (let s = start; s < start + SECTION; s += DASH_GAP) {
      const { laneCentres } = segmentAt(route, s)
      const [left, right] = path.edges(s)
      addBox(s, (left + right) / 2, -3.95, [right - left, 0.1, 1.4], '#1f2756')
      for (let lane = 1; lane < laneCentres.length; lane++) {
        const between = (laneCentres[lane - 1] + laneCentres[lane]) / 2
        if (between > left + 12 && between < right - 12) addBox(s, between, -3.8, [0.7, 0.1, 14], '#a5b4fc')
      }
      for (const lane of [-15, 15]) {
        addBox(s, ONCOMING_LATERAL + lane, ONCOMING_HEIGHT - 3.8, [0.7, 0.1, 14], '#8a6456')
      }
    }

    // Marker lights: posts on both roads, blue-white outbound and warm oncoming.
    const spots = section.lights.getAttribute('position')
    const glows = section.lights.getAttribute('color')
    let spot = 0
    for (let s = start; s < start + SECTION; s += LIGHT_GAP) {
      const [left, right] = path.edges(s)
      const pairs: [number, number, string][] = [
        [left - 4, 0, '#67e8f9'],
        [right + 4, 0, '#67e8f9'],
        [ONCOMING_LATERAL - 49, ONCOMING_HEIGHT, '#fb923c'],
        [ONCOMING_LATERAL + 49, ONCOMING_HEIGHT, '#fb923c'],
      ]
      for (const [lateral, height, paint] of pairs) {
        addBox(s, lateral, height - 1, [0.8, 7, 0.8], '#334155')
        const p = put(s, lateral, height + 3)
        spots.setXYZ(spot, p.x, p.y, p.z)
        glows.setXYZ(spot, ...tint(paint))
        spot++
      }
    }
    spots.needsUpdate = true
    glows.needsUpdate = true
    section.lights.setDrawRange(0, spot)
    section.boxes.count = box
    section.boxes.instanceMatrix.needsUpdate = true
    if (section.boxes.instanceColor) section.boxes.instanceColor.needsUpdate = true

    this.strew(section, start, put)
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
      const lateral = right ? 170 + random() * 400 : -280 - random() * 420
      const at = put(start + random() * SECTION, lateral, -120 + random() * 220)
      const bulk = 7 + random() * 20
      if (kind === 'rock') {
        turn.setFromEuler(new Euler(random() * 6, random() * 6, 0))
        size.set(bulk, bulk * (0.6 + random() * 0.4), bulk * (0.7 + random() * 0.6))
      } else {
        turn.setFromEuler(new Euler(Math.PI / 2, 0, random()))
        size.set(bulk * 0.35, bulk * 1.7, bulk * 0.35)
      }
      strewn.setMatrixAt(i, matrix.compose(at, turn, size))
      strewn.setColorAt(i, paint)
    }
    strewn.count = count
    strewn.instanceMatrix.needsUpdate = true
    if (strewn.instanceColor) strewn.instanceColor.needsUpdate = true
  }
}
