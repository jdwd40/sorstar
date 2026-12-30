import {
  AdditiveBlending,
  Color,
  CylinderGeometry,
  EdgesGeometry,
  ExtrudeGeometry,
  Group,
  InstancedMesh,
  LineBasicMaterial,
  LineSegments,
  Matrix4,
  MeshLambertMaterial,
  Shape,
  Sprite,
  SpriteMaterial,
  TorusGeometry,
  type BufferGeometry,
  type Material,
  type Object3D,
} from 'three'
import type { Kit } from '../flight/highway/kit'
import { CRATE_TONE, DECK, KEEL, barrels, extras, rigOf, type Bay, type Box, type PartId, type ShipLook, type Slab, type Spot } from './hulls'

/** Which piece of the truck a group of parts belongs to. */
export type Piece = PartId | 'body'
export const PIECES: readonly Piece[] = ['body', 'engine', 'cargo', 'nav']

/** The loose parts of one unit, the cab or a box of the trailer, not yet welded. All measured from the middle of the truck. */
export type Pieces = Record<Piece, Group>

const DARK = '#334155'
const STEEL = '#64748b'
const FRAME = '#cbd5e1'
const FLAME = '#67e8f9'
const TAIL = '#ef4444'

const pieces = (): Pieces => ({ body: new Group(), engine: new Group(), cargo: new Group(), nav: new Group() })

/** A round part lying along the truck. */
function lying(kit: Kit, parent: Object3D, material: Material, at: Spot, radius: number, length: number): void {
  kit.add(parent, kit.tube, material, at, [radius, length, radius]).rotation.x = Math.PI / 2
}

/** A slab cut out along its side view, its long edges taken off so that they catch the light. */
function slab(kit: Kit, parent: Object3D, { points, wide, x = 0, tone, lit }: Slab, front: number, material?: Material): void {
  // Drawn facing along x, with the side view's z to the left: turned a quarter, that is towards the back.
  const shape = new Shape()
  points.forEach(([z, y], i) => (i === 0 ? shape.moveTo(-z, y) : shape.lineTo(-z, y)))
  const edge = lit || material ? 0 : Math.min(0.28, wide / 6)
  const geometry = kit.own(
    new ExtrudeGeometry(shape, {
      depth: wide - 2 * edge,
      bevelEnabled: edge > 0,
      bevelThickness: edge,
      bevelSize: edge,
      bevelOffset: -edge,
      bevelSegments: 1,
    }),
  )
  geometry.translate(-front, 0, -wide / 2 + edge).rotateY(Math.PI / 2)
  const paint = material ?? (lit ? kit.light(tone, true) : kit.paint(tone, true))
  for (const side of x ? [-x, x] : [0]) kit.add(parent, geometry, paint, [side, 0, 0], [1, 1, 1])
}

/** The twelve edges of a box, as bars. */
function cage(kit: Kit, parent: Object3D, material: Material, [x, y, z]: Spot, [w, h, d]: Spot, t = 0.09): void {
  for (const a of [-1, 1]) {
    for (const b of [-1, 1]) {
      kit.add(parent, kit.box, material, [x, y + (a * h) / 2, z + (b * d) / 2], [w + t, t, t])
      kit.add(parent, kit.box, material, [x + (a * w) / 2, y, z + (b * d) / 2], [t, h + t, t])
      kit.add(parent, kit.box, material, [x + (a * w) / 2, y + (b * h) / 2, z], [t, t, d + t])
    }
  }
}

/** A box of the trailer: a deck and an open frame, so that what is aboard is seen from every side. */
function trailerBox(kit: Kit, parts: Group, { at, size, hitch }: Box, look: ShipLook, tone: string, open: boolean): void {
  const [w, h, d] = size
  const [, y, z] = at
  const frame = kit.paint(FRAME, true)
  const dark = kit.paint(DARK, true)
  const trim = kit.paint(tone, true)
  const [front, back] = [z - d / 2, z + d / 2]
  kit.add(parts, kit.box, dark, [0, DECK - 0.15, z], [w, 0.3, d])
  cage(kit, parts, frame, [0, y, z], [w - 0.24, h, d - 0.24], 0.26)
  // A rib for every few metres, and one more with each level of the hold.
  const ribs = Math.max(1, Math.round(d / 5)) + look.cargoStage
  for (let i = 1; i <= ribs; i++) {
    const rib = front + (d * i) / (ribs + 1)
    for (const side of [-1, 1]) kit.add(parts, kit.box, frame, [side * (w / 2 - 0.08), y, rib], [0.12, h, 0.2])
    kit.add(parts, kit.box, frame, [0, DECK + h, rib], [w, 0.12, 0.2])
  }
  // The headboard, the bar it is towed by, and the skirts in the cab's own colour.
  kit.add(parts, kit.box, trim, [0, y, front + 0.12], [w - 0.3, h - 0.2, 0.2])
  kit.add(parts, kit.box, kit.paint(STEEL, true), [0, DECK - 0.45, (hitch + front) / 2], [1, 0.4, front - hitch + 1.2])
  if (!open) for (const side of [-1, 1]) kit.add(parts, kit.box, trim, [side * (w / 2 - 0.05), DECK - 0.35, z], [0.24, 0.9, d])
  // What it rides on: a lit pad under each end.
  for (const end of [front + d * 0.2, back - d * 0.18]) {
    kit.add(parts, kit.box, dark, [0, KEEL + 0.65, end], [w - 1, 0.9, d * 0.2])
    kit.add(parts, kit.box, kit.light(FLAME, true), [0, KEEL + 0.14, end], [w - 1.6, 0.16, d * 0.16])
  }
  // The stern: a lamp at each corner and a bar of them below.
  for (const side of [-1, 1]) {
    kit.add(parts, kit.box, kit.light(TAIL, true), [side * (w / 2 - 0.6), DECK - 0.35, back + 0.06], [1, 0.5, 0.16])
    kit.add(parts, kit.box, kit.light('#fbbf24', true), [side * (w / 2 - 0.2), DECK + h, back + 0.02], [0.35, 0.3, 0.2])
  }
  kit.add(parts, kit.box, trim, [0, DECK - 0.35, back], [w - 2.4, 0.6, 0.2])
}

function buildTrailer(kit: Kit, look: ShipLook, box: Box, index: number, open: boolean): Pieces {
  const all = pieces()
  const { cab } = rigOf(look)
  trailerBox(kit, all.cargo, box, look, cab.tone, open)
  const { reserve, shield } = extras(look)
  for (const plate of shield) {
    if (Math.abs(plate.at[2] - box.at[2]) < 0.01) kit.add(all.cargo, kit.box, kit.paint(cab.trim, true), plate.at, plate.size)
  }
  if (reserve && index === 0) kit.add(all.engine, kit.box, kit.paint('#fbbf24', true), reserve.at, reserve.size)
  return all
}

function buildNav(kit: Kit, parts: Group, look: ShipLook): void {
  const steel = kit.paint(STEEL, true)
  const [x, y, z] = extras(look).nav
  // The mount is there from the start, waiting.
  kit.add(parts, kit.tube, steel, [x, y + 0.08, z], [0.65, 0.18, 0.65])
  if (!look.nav) return
  kit.add(parts, kit.tube, steel, [x, y + 0.6, z], [0.14, 1, 0.14])
  kit.add(parts, kit.cone, kit.paint(FRAME, true), [x, y + 1.3, z - 0.2], [1.15, 0.6, 1.15]).rotation.x = Math.PI / 2 + 0.5
  kit.add(parts, kit.bead, kit.light('#6ee7b7', true), [x, y + 1.5, z - 0.75], [0.2, 0.2, 0.2])
}

/** What holds the engines clear of the cab. */
function pylons(kit: Kit, parts: Group, look: ShipLook): void {
  const { width } = rigOf(look).cab
  for (const { at: [x, y, z], radius } of barrels(look).slice(0, 2)) {
    const inner = Math.sign(x) * (width / 2 - 0.5)
    kit.add(parts, kit.box, kit.paint(STEEL, true), [(x + inner) / 2, y, z - 0.4], [Math.abs(x - inner), Math.min(0.7, radius), 1.8])
  }
}

/** The truck as it is seen from outside, the cab first and then each box of the trailer. */
export function closedShip(kit: Kit, look: ShipLook): Pieces[] {
  const { cab, front, boxes } = rigOf(look)
  const all = pieces()
  for (const part of cab.slabs) slab(kit, all.body, part, front)
  const shell = kit.paint(FRAME, true)
  const band = kit.paint(cab.tone, true)
  const steel = kit.paint(STEEL, true)
  // Open at its ends, which nobody sees, for half the triangles.
  const hoop = kit.own(new CylinderGeometry(1, 1, 1, 16, 1, true))
  pylons(kit, all.engine, look)
  for (const { at, radius, length } of barrels(look)) {
    const [x, y, z] = at
    lying(kit, all.engine, shell, at, radius, length)
    lying(kit, all.engine, kit.light(FLAME, true), [x, y, z + length / 2 + 0.05], radius * 0.76, 0.12)
    // Each level adds a band, and from the second an intake cone.
    if (radius < 0.9) continue
    for (let i = 0; i < look.engineStage; i++) {
      kit.add(all.engine, hoop, band, [x, y, z + length / 2 - 0.5 - i * 0.75], [radius + 0.1, 0.28, radius + 0.1]).rotation.x = Math.PI / 2
    }
    if (look.engineStage >= 2) {
      kit.add(all.engine, kit.cone, steel, [x, y, z - length / 2 - 0.5], [radius * 0.7, 1.1, radius * 0.7]).rotation.x = -Math.PI / 2
    }
  }
  buildNav(kit, all.nav, look)
  return [all, ...boxes.map((box, i) => buildTrailer(kit, look, box, i, false))]
}

/** The truck with its sides off: glass where the cab's walls were, and the works inside. */
export function openShip(kit: Kit, look: ShipLook): Pieces[] {
  const { cab, front, boxes } = rigOf(look)
  const all = pieces()
  // The biggest slab is the cab itself. Its frame and its lamps stay.
  const body = cab.slabs[2]
  slab(kit, all.body, body, front, kit.glass(cab.tone, 0.2))
  for (const part of [...cab.slabs.slice(0, 2), ...cab.slabs.slice(3).filter(({ wide }) => wide < cab.width - 1)]) slab(kit, all.body, part, front)
  const [nose, tail] = [front + 1, front + Math.max(...body.points.map(([z]) => z))]
  const steel = kit.paint(STEEL, true)
  const seat = tail - (look.cab === 'meridian' ? 5.4 : 3.2)
  // The driver's seat, the desk and its lit screens, and behind them a bunk and a locker.
  kit.add(all.body, kit.box, kit.paint(cab.trim, true), [-1, -1.6, seat], [1, 0.3, 1])
  kit.add(all.body, kit.box, kit.paint(cab.trim, true), [-1, -0.9, seat + 0.5], [1, 1.4, 0.2])
  kit.add(all.body, kit.box, steel, [0, -1.6, seat - 1.5], [cab.width - 1.2, 0.9, 0.6])
  kit.add(all.body, kit.box, kit.light('#a5f3fc', true), [-1, -0.8, seat - 1.4], [1.8, 0.6, 0.1])
  kit.add(all.body, kit.box, kit.paint('#f59e0b', true), [0.6, -1.7, tail - 1], [cab.width - 2.6, 0.4, 1.4])
  kit.add(all.body, kit.box, steel, [1.6, -1.2, (nose + tail) / 2 + 0.4], [0.8, 1.5, 0.8])

  const shell = kit.paint(FRAME, true)
  const core = kit.light(FLAME, true)
  const hoop = kit.own(new TorusGeometry(1, 0.05, 5, 24))
  pylons(kit, all.engine, look)
  for (const { at, radius, length } of barrels(look)) {
    const [x, y, z] = at
    lying(kit, all.engine, kit.glass(FRAME, 0.13), at, radius, length)
    for (const end of [-0.5, 0, 0.5]) kit.add(all.engine, hoop, shell, [x, y, z + end * length], [radius, radius, 2])
    // A burner down the middle, with a fan at the front and one behind it.
    lying(kit, all.engine, core, [x, y, z + length * 0.12], radius * 0.3, length * 0.7)
    for (const spot of [-0.4, -0.28, -0.16]) lying(kit, all.engine, steel, [x, y, z + spot * length], radius * 0.82, 0.14)
  }
  buildNav(kit, all.nav, look)
  // The computer under the mount: dark until there is something for it to run.
  const [x, , z] = extras(look).nav
  kit.add(all.nav, kit.box, kit.paint(cab.trim, true), [x, 0.5, z], [1.3, 1, 0.8])
  kit.add(all.nav, kit.box, look.nav ? kit.light('#6ee7b7', true) : kit.paint(DARK, true), [x, 0.5, z + 0.42], [1, 0.6, 0.06])
  return [all, ...boxes.map((box, i) => buildTrailer(kit, look, box, i, true))]
}

/** Every full bay as a crate in its good's own colour. Null for an empty box. */
export function crates(kit: Kit, bays: readonly Bay[]): InstancedMesh | null {
  const full = bays.filter(({ holds }) => holds)
  if (full.length === 0) return null
  const mesh = kit.own(new InstancedMesh(kit.box, kit.own(new MeshLambertMaterial({ fog: false })), full.length))
  const at = new Matrix4()
  full.forEach(({ at: [x, y, z], size: [w, h, d], holds }, i) => {
    mesh.setMatrixAt(i, at.makeScale(w * 0.9, h * 0.9, d * 0.92).setPosition(x, y - h * 0.05, z))
    mesh.setColorAt(i, new Color(CRATE_TONE[holds!]))
  })
  mesh.computeBoundingSphere()
  return mesh
}

/** How far the cab and each box of the trailer are turned from the truck's own line, in radians, left being positive. */
export type Bends = readonly number[]

export interface ShipModel {
  model: Group
  /** 0 idle, 1 at cruising speed. */
  setThrust(thrust: number): void
  /** Each unit swings about its hitch, and takes with it those behind. */
  setBends(bends: Bends): void
  /** What is aboard, drawn on the trailer. */
  setLoad(bays: readonly Bay[]): void
}

/** The truck to drive: each unit welded together, hitched to the one ahead, with flames. */
export function buildShip(kit: Kit, look: ShipLook): ShipModel {
  const { cab, front, boxes } = rigOf(look)
  const model = new Group()
  // The cab turns about its own middle; a box about the hitch at the back of whatever pulls it.
  const pivots = [front + cab.length / 2, ...boxes.map(({ hitch }) => hitch)]
  const units = closedShip(kit, look).map((loose, i) => {
    const parts = new Group()
    parts.add(...PIECES.map((name) => loose[name]))
    const welded = kit.bake(parts)
    welded.position.z = -pivots[i]
    const unit = new Group()
    unit.position.z = pivots[i]
    unit.add(welded)
    model.add(unit)
    return unit
  })
  const flame = kit.own(
    new SpriteMaterial({ map: kit.glow, color: FLAME, blending: AdditiveBlending, depthWrite: false, fog: false }),
  )
  const flames = barrels(look).map(({ at: [x, y, z], radius, length }) => {
    const sprite = new Sprite(flame)
    sprite.position.set(x, y, z + length / 2 + 0.8 * radius)
    units[0].children[0].add(sprite)
    return { sprite, girth: radius / 1.05 }
  })
  let aboard: InstancedMesh[] = []
  return {
    model,
    setThrust(thrust) {
      for (const { sprite, girth } of flames) sprite.scale.setScalar((2.2 + 3.2 * thrust) * girth)
    },
    setBends(bends) {
      let [x, z] = [0, pivots[0]]
      units.forEach((unit, i) => {
        const turn = bends[i] ?? 0
        unit.position.set(x, 0, z)
        unit.rotation.y = turn
        const next = pivots[i + 1]
        if (next === undefined) return
        x += Math.sin(turn) * (next - pivots[i])
        z += Math.cos(turn) * (next - pivots[i])
      })
    },
    setLoad(bays) {
      for (const mesh of aboard) {
        mesh.removeFromParent()
        mesh.dispose()
      }
      aboard = []
      boxes.forEach((_, i) => {
        const mesh = crates(kit, bays.filter(({ box }) => box === i))
        if (!mesh) return
        units[i + 1].children[0].add(mesh)
        aboard.push(mesh)
      })
    },
  }
}

/** Bright lines along every hard edge of a welded piece, to pick it out. */
export function outline(kit: Kit, piece: Object3D, color: string): Group {
  const lines = new Group()
  const material = kit.own(new LineBasicMaterial({ color, transparent: true, depthTest: false }))
  piece.traverse((part) => {
    const { geometry } = part as { geometry?: BufferGeometry }
    if (geometry) lines.add(new LineSegments(kit.own(new EdgesGeometry(geometry, 40)), material))
  })
  lines.renderOrder = 2
  return lines
}
