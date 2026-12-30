import {
  BufferAttribute,
  BufferGeometry,
  DoubleSide,
  Group,
  type Material,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  Object3D,
  PlaneGeometry,
  Vector3,
} from 'three'
import { PLANET_MAP } from '../../../data/gameData'
import { heightAt, highwayFor, laneCentre, sectionAt, type FlightRoute, type RoadCrossing, type RoadSign } from '../../../flight'
import { DARK, Girders } from './girders'
import { sequence, tint, type Kit } from './kit'
import type { RoadPath } from './roadPath'
import { BORE_MARGIN, SURFACE, borePoints } from './roadSections'
import { SHOULDER_WIDTH } from './roadShape'
import { VEILED, setVeil, veiled } from './veil'

/**
 * The big things built on a keep-left road: rock faces at the ends of a
 * tunnel, other roads over and under this one with the slip roads between
 * them, and the boards that say what is coming. Each is a landmark: a model at
 * one distance, measured right of the route's zero.
 */
export interface RoadWork {
  distance: number
  model: Object3D
  range: number
  /** Told how far ahead it is, or behind if less than 0, before each picture it is in. */
  approach?: (ahead: number) => void
}

/** How far out to each side a crossing road is built. Its traffic goes to 900 m. */
const REACH = 1100
/** A slip road leaves its own lane this far from the crossing, and meets the other road this far to the left. */
const RAMP_FROM = 900
const RAMP_OUT = 260
const RAMP_HALF = 11

export function roadWorks(kit: Kit, route: FlightRoute, path: RoadPath): RoadWork[] {
  if (route.rules !== 'keep-left') return []
  const works: RoadWork[] = []
  for (const { tunnel, start, end } of route.road.sections) {
    if (!tunnel) continue
    works.push({ distance: start, ...portal(kit, path, start, 1), range: VEILED })
    works.push({ distance: end, ...portal(kit, path, end, -1), range: VEILED })
  }
  for (const crossing of route.road.crossings) {
    works.push({ distance: crossing.distance, model: crossingRoad(kit, route, path, crossing), range: 4200 })
  }
  return [...works, ...boards(kit, route, path)]
}

/** The far end of a tunnel is drawn from here on. */
const WAY_OUT = 1600

/**
 * The end of a tunnel: a rock face with a lit mouth for each road. `facing` 1
 * is met first, -1 on the way out. Many a road has its world right behind one,
 * so it is veiled by the air and not painted with it.
 */
function portal(kit: Kit, path: RoadPath, distance: number, facing: 1 | -1): Pick<RoadWork, 'model' | 'approach'> {
  const model = new Group()
  // A little way in, where the road is already as wide as the tunnel.
  const edges = path.edges(distance + facing)
  const [from, to] = path.shape.other(distance)
  const mouth = borePoints(edges)
  // Closed under the road, so that nothing shows through below it.
  const loop: [number, number][] = [...mouth, [edges[1], -14], [edges[0], -14]]
  const middle = (edges[0] + to) / 2
  const random = sequence(Math.round(distance))
  const reach = (to - edges[0]) / 2 + 90
  const rings: Vector3[][] = [loop.map(([x, y]) => new Vector3(x, y, 0))]
  for (const [size, back] of [[1, 0], [1.25, 130], [1.2, 420]]) {
    rings.push(
      loop.map(([x, y]) => {
        const turn = Math.atan2(y - 14, x - (edges[0] + edges[1]) / 2)
        const bulk = reach * size * (0.85 + random() * 0.3)
        return new Vector3(middle + Math.cos(turn) * bulk, 14 + Math.sin(turn) * bulk * 0.85, -facing * (back + random() * 24))
      }),
    )
  }
  const at: number[] = []
  for (let r = 0; r + 1 < rings.length; r++) {
    for (let i = 0; i < loop.length; i++) {
      const j = (i + 1) % loop.length
      for (const p of [rings[r][i], rings[r][j], rings[r + 1][i], rings[r][j], rings[r + 1][j], rings[r + 1][i]]) at.push(p.x, p.y, p.z)
    }
  }
  const rock = kit.own(new BufferGeometry())
  rock.setAttribute('position', new BufferAttribute(new Float32Array(at), 3))
  rock.computeVertexNormals()
  model.add(new Mesh(rock, kit.own(new MeshLambertMaterial({ color: '#8b7a6e', flatShading: true, side: DoubleSide }))))

  const parts = new Group()
  const lamp = kit.light('#fde68a')
  const steel = kit.paint('#57534e')
  // The frame of the mouth, and lamps along it.
  for (let i = 0; i + 1 < mouth.length; i++) {
    const [ax, ay] = mouth[i]
    const [bx, by] = mouth[i + 1]
    const [dx, dy] = [bx - ax, by - ay]
    const long = Math.hypot(dx, dy)
    const [nx, ny] = [-dy / long, dx / long]
    for (const [out, thick, depth, paint] of [[3, 5, 10, steel], [1, 0.8, 11, lamp]] as const) {
      kit.add(parts, kit.box, paint, [(ax + bx) / 2 + nx * out, (ay + by) / 2 + ny * out, 0], [long + 2, thick, depth]).rotation.z =
        Math.atan2(dy, dx)
    }
  }
  // The other road goes into a bore of its own, which is dark from here.
  const top = path.shape.otherHeight + 34
  const wide = to - from + 2 * BORE_MARGIN
  kit.add(parts, kit.box, kit.light('#05060c'), [(from + to) / 2, top / 2 - 3, 0], [wide, top + 6, 56])
  for (const x of [from - BORE_MARGIN - 1.5, to + BORE_MARGIN + 1.5]) kit.add(parts, kit.box, steel, [x, top / 2 - 3, 0], [4, top + 6, 60])
  kit.add(parts, kit.box, steel, [(from + to) / 2, top + 1, 0], [wide + 7, 4, 60])
  kit.add(parts, kit.box, kit.light('#fb923c'), [(from + to) / 2, top - 1.6, facing * 29], [wide, 0.8, 1])
  model.add(...kit.bake(parts).children)
  const materials: Material[] = []
  model.traverse((part) => {
    if (!(part instanceof Mesh)) return
    const shared = part.material as MeshLambertMaterial | MeshBasicMaterial
    const own = kit.own(veiled(shared.clone()))
    own.onBeforeCompile = shared.onBeforeCompile
    own.customProgramCacheKey = shared.customProgramCacheKey
    own.fog = false
    part.material = own
    materials.push(own)
  })
  return {
    model,
    approach(ahead) {
      // The way out is behind the way in until the ship is well inside, and is looked back at from further off.
      model.visible = facing > 0 || ahead < WAY_OUT
      for (const material of materials) setVeil(material, Math.abs(ahead))
    },
  }
}

/** Another road, right across this one, on its own level. */
function crossingRoad(kit: Kit, route: FlightRoute, path: RoadPath, crossing: RoadCrossing): Group {
  const { distance, width, lanes, kind } = crossing
  const { road } = route
  const model = new Group()
  const parts = new Group()
  // From here the ship is at height 0, and a road's surface is 4 m under its traffic.
  const surface = crossing.height - heightAt(road, distance) - 4
  const deck = kit.paint('#2b3b52')
  const steel = kit.paint('#475569')
  kit.add(parts, kit.box, deck, [0, surface - 3, 0], [2 * REACH, 6, width])
  for (const side of [-1, 1]) {
    kit.add(parts, kit.box, kit.light('#a5b4fc'), [0, surface + 0.6, side * (width / 2 - 1)], [2 * REACH, 1.2, 1.2])
    // Its hard shoulder is 20 m; the lanes begin inside it.
    kit.add(parts, kit.box, kit.light('#475569'), [0, surface + 0.1, side * (width / 2 - 20)], [2 * REACH, 0.2, 0.8])
  }
  for (let lane = 1; lane < lanes; lane++) {
    const z = (lane - lanes / 2) * road.laneWidth
    const middle = lane === lanes / 2
    kit.add(parts, kit.box, kit.light(middle ? '#fbbf24' : '#475569'), [0, surface + 0.1, z], [2 * REACH, 0.2, middle ? 1.6 : 0.6])
  }
  if (kind === 'over') {
    // Girders down to the clearance on the signs, and a lit edge to see it coming by. It hangs from masts; nothing holds it from below.
    const under = crossing.clearance - 4
    const depth = surface - under
    for (const side of [-1, 1]) {
      kit.add(parts, kit.box, steel, [0, under + depth / 2, side * (width / 2 - 3)], [2 * REACH, depth, 4])
      kit.add(parts, kit.box, kit.light('#fde047'), [0, under + 1.5, side * (width / 2 - 0.8)], [300, 1.4, 0.6])
    }
    const [left, right] = path.edges(distance)
    const [from, to] = path.shape.other(distance)
    // Lamps between the girders, over each road, for whoever is passing below.
    for (const x of [(left * 3 + right) / 4, (left + right * 3) / 4, (from * 3 + to) / 4, (from + to * 3) / 4]) {
      for (let z = -width / 2 + 16; z <= width / 2 - 16; z += 22) kit.add(parts, kit.box, kit.light('#fff3c4'), [x, surface - 6.4, z], [5, 0.5, 9])
    }
    // Ribs across it, underneath, where no road passes below.
    for (const x of [-460, -700, to + 260, to + 520]) kit.add(parts, kit.box, steel, [x, under - 2, 0], [9, 5, width - 10])
  }
  hang(kit, parts, path, crossing, surface)
  model.add(...kit.bake(parts).children)
  const slips = road.sections.filter((s) => Math.abs((s.start + s.end) / 2 - distance) < 2000)
  if (slips.some((s) => s.slip === 'exit')) model.add(ramp(kit, route, path, crossing, -1))
  if (slips.some((s) => s.slip === 'acceleration')) model.add(ramp(kit, route, path, crossing, 1))
  return model
}

/**
 * What a crossing road hangs from: a mast on each side of it at either hand of
 * this one, well outside both carriageways, with stays down to the edges of its
 * deck. Each goes on below as far as it does above, to a tip of its own. Where
 * the other road is the lower one, no stay may lean over this one.
 */
function hang(kit: Kit, parts: Group, path: RoadPath, { distance, width, kind }: RoadCrossing, surface: number): void {
  const [left] = path.edges(distance)
  const [, to] = path.shape.other(distance)
  const beyond = SHOULDER_WIDTH + 34
  const trim = kit.light('#fde047')
  for (const [x, out, high] of [[left - beyond, -1, 118], [to + beyond, 1, 118], [-640, -1, 90], [to + 440, 1, 90]] as const) {
    for (const side of [-1, 1]) {
      const mast = new Girders(kit, parts, [x, surface, side * (width / 2 + 9)])
      mast.truss([0, -100, 0], [0, high, 0], 11, undefined, 8)
      mast.drum([0, 0], -62, -36, 10, 16, kit.paint(DARK))
      mast.drum([0, 0], -50, -47.6, 13, 13.6, trim, true)
      mast.tip([0, 0], high, 7, 28, 1)
      mast.tip([0, 0], -100, 11, 60)
      mast.box([0, -6, -side * 5], [14, 6, 12])
      for (const reach of [-170, -105, 105, 170]) if (kind === 'over' || Math.abs(x) > 400 || reach * out > 0) mast.stay([0, high - 6, 0], [reach, 0, -side * 7], 1.3)
    }
    // Tied to the one across the deck from it, high over the traffic there.
    const tie = new Girders(kit, parts, [x, surface + high - 14, 0])
    tie.truss([0, 0, -width / 2 - 6], [0, 0, width / 2 + 6], 7)
    tie.beacon([out * 5, 0, 0], 2.4)
  }
}

/** The slip road from the exit lane to the crossing road (`way` -1), or from it to the joining lane (1). */
function ramp(kit: Kit, route: FlightRoute, path: RoadPath, crossing: RoadCrossing, way: 1 | -1): Mesh {
  const { road } = route
  const steps = 24
  const frame = new Object3D()
  const zero = path.at(crossing.distance)
  frame.position.set(zero.x, zero.y, zero.z)
  frame.rotation.set(zero.pitch, -zero.heading, 0, 'YXZ')
  frame.updateMatrixWorld(true)
  const slip = laneCentre(road, road.slip)
  const at: number[] = []
  const color: number[] = []
  const index: number[] = []
  const strips: [number, number, number, [number, number, number]][] = [
    [-RAMP_HALF, RAMP_HALF, -4.3, tint(SURFACE.plate)],
    [-RAMP_HALF - 1, -RAMP_HALF, -4.1, [0.95, 0.75, 0.1]],
    [RAMP_HALF, RAMP_HALF + 1, -4.1, [0.95, 0.75, 0.1]],
  ]
  for (const [left, right, height, tone] of strips) {
    for (let i = 0; i <= steps; i++) {
      const t = i / steps
      const s = crossing.distance + way * (RAMP_FROM + (crossing.width / 2 - RAMP_FROM) * t)
      const ease = t * t * (3 - 2 * t)
      // From the slip lane at the ship road's own height to the other road at its height.
      const own = heightAt(road, crossing.distance + way * RAMP_FROM)
      const up = own + (crossing.height - own) * ease - heightAt(road, s)
      const centre = slip - (RAMP_OUT + slip) * t * t
      for (const side of [left, right]) {
        const p = path.offset(s, centre + side, up + height)
        const local = frame.worldToLocal(new Vector3(p.x, p.y, p.z))
        at.push(local.x, local.y, local.z)
        color.push(...tone)
      }
      if (i < steps) {
        const a = at.length / 3 - 2
        index.push(a, a + 1, a + 2, a + 1, a + 3, a + 2)
      }
    }
  }
  const geometry = kit.own(new BufferGeometry())
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(at), 3))
  geometry.setAttribute('color', new BufferAttribute(new Float32Array(color), 3))
  geometry.setIndex(index)
  return new Mesh(geometry, kit.own(new MeshBasicMaterial({ vertexColors: true, side: DoubleSide })))
}

const PLATE = '#0b1026'
const AMBER = '#fde047'
const GREEN = '#6ee7b7'
const WHITE = '#e0e7ff'

type Paint = (g: CanvasRenderingContext2D, width: number, height: number) => void

/** An arrow with its foot at x, bent to the left by `bend` pixels at the tip. `down` points at the lane below. */
function arrow(g: CanvasRenderingContext2D, x: number, foot: number, tip: number, bend = 0): void {
  const up = Math.sign(tip - foot)
  g.lineWidth = 12
  g.beginPath()
  g.moveTo(x, foot)
  g.lineTo(x, foot + (tip - foot) * 0.4)
  g.lineTo(x - bend, tip)
  g.stroke()
  const lean = Math.atan2(-bend, Math.abs(tip - foot) * 0.6)
  g.beginPath()
  for (const side of [-1, 1]) {
    const turn = lean + side * 0.7
    g.moveTo(x - bend, tip)
    g.lineTo(x - bend - Math.sin(turn) * 26, tip - up * Math.cos(turn) * 26)
  }
  g.stroke()
}

/** Boards for everything the road itself is about to do. */
function boards(kit: Kit, route: FlightRoute, path: RoadPath): RoadWork[] {
  const { road } = route
  const found: RoadWork[] = []
  const board = (width: number, height: number, tone: string, paint: Paint): Mesh => {
    const [w, h] = [Math.round(width * 10), Math.round(height * 10)]
    const map = kit.draw(w, h, (g) => {
      g.fillStyle = PLATE
      g.fillRect(0, 0, w, h)
      g.strokeStyle = g.fillStyle = tone
      g.lineWidth = 8
      g.strokeRect(6, 6, w - 12, h - 12)
      g.textAlign = 'center'
      g.lineCap = g.lineJoin = 'round'
      paint(g, w, h)
    })
    return new Mesh(kit.own(new PlaneGeometry(width, height)), kit.own(new MeshBasicMaterial({ map })))
  }
  const words = (g: CanvasRenderingContext2D, text: string, size: number, x: number, y: number, wide: number) => {
    g.font = `800 ${size}px system-ui, sans-serif`
    g.fillText(text, x, y, wide)
  }
  const stand = (distance: number, faces: [Mesh, number][]) => {
    // Never two on top of each other, nor one under a bridge or in a tunnel's mouth.
    const at = clearSpot(route, distance, found.map((work) => work.distance))
    const model = gantry(kit, path, at)
    const y = boardHeight(route, at)
    for (const [face, x] of faces) {
      face.position.set(x, y, 1.7)
      model.add(face)
    }
    found.push({ distance: at, model, range: 2600 })
  }
  const middleAt = (distance: number) => {
    const [left, right] = path.edges(distance)
    return (left + right) / 2
  }

  const show = (sign: RoadSign) => {
    const x = middleAt(sign.distance)
    if (sign.kind === 'lanes') {
      const before = sectionAt(road, sign.appliesAt - 1).lanes
      const most = Math.max(before, sign.lanes)
      const wide = Math.max(44, most * 11 + 12)
      const closing = sign.ends !== null
      const paint: Paint = (g, w) => {
        words(g, closing ? 'MERGE LEFT' : `${sign.lanes} LANES`, 42, w / 2, 54, w - 40)
        for (let i = 0; i < most; i++) {
          // The slow lane is on the left, as it is on the road.
          const at = w / 2 + (i - (most - 1) / 2) * 100
          const changes = i >= Math.min(before, sign.lanes)
          g.strokeStyle = changes && closing ? AMBER : WHITE
          arrow(g, changes && !closing ? at - 60 : at, 190, 80, changes ? (closing ? 60 : -60) : 0)
        }
      }
      stand(sign.distance, [[board(wide, 20, closing ? AMBER : WHITE, paint), x]])
      // Once more where the lane begins to run out.
      if (closing) stand(sign.appliesAt - 640, [[board(wide, 20, AMBER, paint), middleAt(sign.appliesAt - 640)]])
    } else if (sign.kind === 'direction') {
      const name = PLANET_MAP[sign.planetId].name.toUpperCase()
      const lanes = sign.through.map((lane) => laneCentre(road, lane)).sort((a, b) => a - b)
      const wide = lanes.length * road.laneWidth - 3
      const centre = (lanes[0] + lanes[lanes.length - 1]) / 2
      const ahead = () =>
        board(wide, 18, WHITE, (g, w) => {
          words(g, name, 62, w / 2, 74, w - 40)
          for (const lane of lanes) arrow(g, w / 2 + (lane - centre) * 10, 92, 160)
        })
      const away = () =>
        board(25, 18, GREEN, (g, w) => {
          words(g, 'EXIT', 56, w / 2, 66, w - 30)
          arrow(g, w / 2 + 34, 165, 88, 62)
        })
      const slip = laneCentre(road, road.slip)
      const both = (): [Mesh, number][] =>
        sign.exit === null
          ? [[ahead(), centre]]
          : [
              [ahead(), centre],
              [away(), slip],
            ]
      stand(sign.distance, both())
      // Again over the lanes themselves, just as the exit lane opens.
      stand(sign.appliesAt + 40, both())
    } else if (sign.kind === 'tunnel') {
      stand(sign.distance, [[board(48, 18, AMBER, (g, w) => {
        words(g, 'TUNNEL', 76, w / 2, 86, w - 40)
        words(g, `${(sign.length / 1000).toFixed(1)} KM  NO STOPPING`, 40, w / 2, 146, w - 40)
      }), x]])
    } else {
      stand(sign.distance, [[board(48, 18, WHITE, (g, w) => {
        words(g, sign.over ? 'BRIDGE AHEAD' : 'FLYOVER AHEAD', 58, w / 2, 82, w - 40)
        words(g, sign.over ? `CLEARANCE ${sign.clearance} M` : 'ROAD CLIMBS', 40, w / 2, 144, w - 40)
      }), x]])
    }
  }
  route.roadSigns.forEach(show)
  return found
}

/** From one route board to the next, and on a frontier road, where little is put up. */
const ROUTE_BOARD_GAP = 2400
const FRONTIER_BOARD_GAP = 5400
/** How far off a route board is drawn. Its letters cannot be made out from further. */
const ROUTE_BOARD_RANGE = 1700
/** No route board this near a sign that names the same place, or tells the pilot to do something. */
const ROUTE_BOARD_ROOM = 420

/**
 * Where the boards that only say which road this is stand: at even distances,
 * wherever there is nothing else to read, no exit and no bridge. They come last,
 * after `others`: no board that tells the pilot something ever moves for one.
 */
export function routeBoardSpots(route: FlightRoute, others: readonly number[]): number[] {
  if (route.rules !== 'keep-left') return []
  const { sections, crossings } = route.road
  const taken = [...signSpots(route), ...route.signs.map((sign) => sign.distance), ...others]
  const free = (at: number) => {
    const { tunnel, slip } = sectionAt(route.road, at)
    return (
      !tunnel &&
      slip === 'none' &&
      taken.every((other) => Math.abs(other - at) >= ROUTE_BOARD_ROOM) &&
      crossings.every((crossing) => Math.abs(crossing.distance - at) >= crossing.width / 2 + ROUTE_BOARD_ROOM) &&
      sections.every((s) => !s.tunnel || (Math.abs(s.start - at) >= ROUTE_BOARD_ROOM && Math.abs(s.end - at) >= ROUTE_BOARD_ROOM))
    )
  }
  const found: number[] = []
  let last = -Infinity
  for (let at = 1300; at < route.length - 1500; at += 100) {
    const gap = sectionAt(route.road, at).feature === 'frontier' ? FRONTIER_BOARD_GAP : ROUTE_BOARD_GAP
    if (at - last < gap || !free(at)) continue
    found.push(at)
    last = at
  }
  return found
}

/** The road's number, where it goes and an arrow, on one wide board over the lanes. All of them share one picture. */
export function routeBoards(kit: Kit, route: FlightRoute, path: RoadPath, others: readonly number[]): RoadWork[] {
  const spots = routeBoardSpots(route, others)
  if (spots.length === 0) return []
  const { code } = highwayFor(route.fromId, route.toId)
  // As the mock-up has it: the place, without what kind of place it is.
  const place = PLANET_MAP[route.toId].name.split(' ')[0].toUpperCase()
  const map = kit.draw(1024, 224, (g) => {
    g.fillStyle = '#0d3b3a'
    g.fillRect(0, 0, 1024, 224)
    g.strokeStyle = '#a7f3d0'
    g.lineWidth = 10
    g.strokeRect(12, 12, 1000, 200)
    g.textBaseline = 'middle'
    g.textAlign = 'left'
    g.fillStyle = '#fcd34d'
    g.font = '800 124px system-ui, sans-serif'
    g.fillText(code, 44, 120, 300)
    g.fillStyle = '#f0fdfa'
    g.font = '800 132px system-ui, sans-serif'
    g.fillText(place, 372, 120, 500)
    g.strokeStyle = '#f0fdfa'
    g.lineCap = g.lineJoin = 'round'
    g.lineWidth = 20
    g.beginPath()
    g.moveTo(942, 176)
    g.lineTo(942, 54)
    g.moveTo(900, 98)
    g.lineTo(942, 54)
    g.lineTo(984, 98)
    g.stroke()
  })
  const face = kit.own(new PlaneGeometry(1, 1))
  const paint = kit.own(new MeshBasicMaterial({ map }))
  return spots.map((distance) => {
    const model = gantry(kit, path, distance)
    const [left, right] = path.edges(distance)
    const wide = Math.min(76, right - left + 16)
    const panel = new Mesh(face, paint)
    panel.scale.set(wide, wide * (224 / 1024), 1)
    // From the slow side, where the autopilot keeps, so that a narrow screen has all of it;
    // its foot no lower than any other board's.
    panel.position.set(Math.min((left + right) / 2, left + wide / 2 - 8), 35 + panel.scale.y / 2, 1.7)
    model.add(panel)
    return { distance, model, range: ROUTE_BOARD_RANGE }
  })
}

/** Two boards nearer than this could not both be read. */
export const BOARD_ROOM = 170

/** Where each of these boards can stand, in turn, clear of the ones before it and of `taken`. */
export function boardPlaces<T extends { distance: number }>(route: FlightRoute, boards: readonly T[], taken: readonly number[]): { board: T; at: number }[] {
  const busy = [...taken]
  return boards.map((board) => {
    const at = clearSpot(route, board.distance, busy)
    busy.push(at)
    return { board, at }
  })
}

/** Where a gantry can stand: as asked, or a little sooner if another board, a bridge or a tunnel's mouth is there. */
export function clearSpot(route: FlightRoute, wanted: number, taken: readonly number[]): number {
  const { sections, crossings } = route.road
  const busy = (at: number) =>
    taken.some((other) => Math.abs(other - at) < BOARD_ROOM) ||
    route.signs.some((sign) => sign.distance > 0 && Math.abs(sign.distance - at) < BOARD_ROOM) ||
    crossings.some((crossing) => Math.abs(crossing.distance - at) < crossing.width / 2 + 60) ||
    sections.some((s) => s.tunnel && (Math.abs(s.start - at) < 70 || Math.abs(s.end - at) < 70))
  let at = wanted
  for (let tries = 0; busy(at) && tries < 12; tries++) at -= 90
  return Math.max(200, at)
}

/** Where the boards for the road's own lanes and exits stand, for anything else that wants a gantry. */
export const signSpots = (route: FlightRoute): number[] =>
  route.roadSigns.flatMap((sign) => [sign.distance, sign.appliesAt + 40, sign.appliesAt - 640])

/** The middle of a board: over the road, or tucked under a tunnel's roof. Its foot is never under 26 m. */
export const boardHeight = (route: FlightRoute, distance: number): number => (sectionAt(route.road, distance).tunnel ? 36 : 44)

/** Legs clear of the shoulder, and a beam. In a tunnel its roof does for both. */
export function gantry(kit: Kit, path: RoadPath, distance: number): Group {
  const parts = new Group()
  const steel = kit.paint('#475569')
  const { shape } = path
  const [left, right] = path.edges(distance)
  if (shape.section(distance).tunnel) {
    kit.add(parts, kit.box, steel, [(left + right) / 2, 45, 0], [3, 3, 3])
    return kit.bake(parts)
  }
  const legs = [left - 9 - shape.shoulder(distance), right + 9]
  const wide = legs[1] - legs[0]
  const middle = (legs[0] + legs[1]) / 2
  for (const [i, x] of legs.entries()) {
    const inward = i === 0 ? 1 : -1
    kit.add(parts, kit.box, steel, [x, 14, 0], [2.4, 40, 2.4])
    // A lit collar at the height of a cab, and a brace into the beam.
    kit.add(parts, kit.box, kit.light('#fbbf24'), [x, 2, 0], [2.7, 4, 2.7])
    kit.add(parts, kit.box, steel, [x + inward * 4, 29, 0], [1, 11, 1.4]).rotation.z = inward * -0.75
  }
  // A lattice beam: two rails and a zigzag between them.
  for (const y of [31.4, 36.6]) kit.add(parts, kit.box, steel, [middle, y, 0], [wide, 1.1, 1.6])
  const bays = Math.max(4, Math.round(wide / 9))
  const lean = Math.atan2(5.2, wide / bays)
  for (let i = 0; i < bays; i++) {
    const strut = kit.add(parts, kit.box, steel, [legs[0] + ((i + 0.5) / bays) * wide, 34, 0], [Math.hypot(5.2, wide / bays), 0.6, 0.8])
    strut.rotation.z = i % 2 ? -lean : lean
  }
  return kit.bake(parts)
}
