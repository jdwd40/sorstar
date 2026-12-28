import {
  AdditiveBlending,
  EdgesGeometry,
  Group,
  LineBasicMaterial,
  LineSegments,
  Sprite,
  SpriteMaterial,
  TorusGeometry,
  type BufferGeometry,
  type Material,
  type Object3D,
} from 'three'
import type { Kit } from '../flight/highway/kit'
import { HULL_SCALE, engineSize, fitted, type HullId, type PartId, type ShipLook, type Spot } from './hulls'

/** Which piece of the ship a group of parts belongs to. */
export type Piece = PartId | 'body'

/** The loose parts of a ship, not yet welded. */
export type Pieces = Record<Piece, Group>

const HULL = '#c7d2fe'
const TRIM = '#6366f1'
const DARK = '#334155'
const STEEL = '#64748b'
const FLAME = '#67e8f9'

const pieces = (): Pieces => ({ body: new Group(), engine: new Group(), cargo: new Group(), nav: new Group() })

/** A round part lying along the ship. */
function lying(kit: Kit, parent: Object3D, material: Material, at: Spot, radius: number, length: number) {
  const part = kit.add(parent, kit.tube, material, at, [radius, length, radius])
  part.rotation.x = Math.PI / 2
  return part
}

/** The bodies a ship can have, each drawn whole and with its side open. */
interface Body {
  closed(kit: Kit, parts: Group): void
  open(kit: Kit, parts: Group): void
}

// A blunt-nosed freighter with a blue spine, stub wings and a tail fin.
const STARHOPPER: Body = {
    closed(kit, parts) {
      const hull = kit.paint(HULL, true)
      const trim = kit.paint(TRIM, true)
      kit.add(parts, kit.box, hull, [0, 0, 0], [3.4, 2.4, 9])
      kit.add(parts, kit.cone, hull, [0, -0.1, -6.4], [1.9, 4, 1.3]).rotation.x = -Math.PI / 2
      kit.add(parts, kit.box, kit.light('#a5f3fc', true), [0, 1.25, -3.2], [1.9, 0.7, 1.9])
      kit.add(parts, kit.box, trim, [0, 1.35, 1.2], [1, 0.5, 6])
      starhopperWings(kit, parts)
    },
    open(kit, parts) {
      const glass = kit.glass(HULL, 0.13)
      const frame = kit.paint(HULL, true)
      const trim = kit.paint(TRIM, true)
      kit.add(parts, kit.box, glass, [0, 0, 0], [3.4, 2.4, 9])
      cage(kit, parts, frame, [0, 0, 0], [3.4, 2.4, 9])
      for (const z of [-2.1, 1.7]) cage(kit, parts, frame, [0, 0, z], [3.4, 2.4, 0.09])
      kit.add(parts, kit.cone, glass, [0, -0.1, -6.4], [1.9, 4, 1.3]).rotation.x = -Math.PI / 2
      kit.add(parts, kit.box, kit.paint(DARK, true), [0, -1.12, 0], [3.3, 0.12, 8.9])
      // The cockpit: a seat, a desk and its lit screens.
      kit.add(parts, kit.box, trim, [0, -0.6, -2.9], [0.9, 0.3, 0.9])
      kit.add(parts, kit.box, trim, [0, -0.1, -2.5], [0.9, 1.1, 0.2])
      kit.add(parts, kit.box, kit.paint(STEEL, true), [0, -0.5, -4], [2.4, 0.9, 0.5])
      kit.add(parts, kit.box, kit.light('#a5f3fc', true), [0, 0.15, -4.05], [2, 0.5, 0.1])
      // The cabin: a bunk and a locker.
      kit.add(parts, kit.box, kit.paint('#f59e0b', true), [-1, -0.7, -0.6], [1, 0.35, 2])
      kit.add(parts, kit.box, kit.paint(STEEL, true), [1.2, -0.3, -0.9], [0.7, 1.5, 1.1])
      starhopperWings(kit, parts)
    }
}

/** The Starhopper's frame drawn to other proportions, with what sets the hull apart added. */
function reshaped(id: HullId, extras: (kit: Kit, parts: Group) => void): Body {
  const draw = (how: keyof Body) => (kit: Kit, parts: Group) => {
    const frame = new Group()
    STARHOPPER[how](kit, frame)
    frame.scale.set(...HULL_SCALE[id])
    parts.add(frame)
    extras(kit, parts)
  }
  return { closed: draw('closed'), open: draw('open') }
}

const BODIES: Record<HullId, Body> = {
  starhopper: STARHOPPER,
  kite: reshaped('kite', (kit, parts) => {
    kit.add(parts, kit.cone, kit.paint(TRIM, true), [0, 0, -10], [0.6, 3.4, 0.5]).rotation.x = -Math.PI / 2
    for (const side of [-1, 1]) kit.add(parts, kit.box, kit.paint(HULL, true), [side * 3.4, 0, 5.4], [3.4, 0.2, 2]).rotation.y = side * -0.7
  }),
  atlas: reshaped('atlas', (kit, parts) => {
    kit.add(parts, kit.box, kit.paint(HULL, true), [0, 3, -8], [3.6, 2, 3])
    kit.add(parts, kit.box, kit.light('#a5f3fc', true), [0, 3.4, -9.55], [3, 0.6, 0.15])
    for (const z of [-4, 1, 6]) kit.add(parts, kit.box, kit.paint(TRIM, true), [0, 1.8, z], [4.6, 0.4, 0.7])
  }),
}

function starhopperWings(kit: Kit, parts: Group): void {
  const trim = kit.paint(TRIM, true)
  for (const side of [-1, 1]) {
    kit.add(parts, kit.box, trim, [side * 5, 0.1, 2.6], [4.4, 0.3, 2.8]).rotation.y = side * -0.35
  }
  kit.add(parts, kit.box, trim, [0, 2.6, 4], [0.3, 2.6, 2.2])
  kit.add(parts, kit.box, kit.light('#fb7185', true), [-7.3, 0.2, 2.9], [0.3, 0.3, 0.6])
  kit.add(parts, kit.box, kit.light('#4ade80', true), [7.3, 0.2, 2.9], [0.3, 0.3, 0.6])
}

/** The twelve edges of a box, as thin bars. */
function cage(kit: Kit, parent: Object3D, material: Material, [x, y, z]: Spot, [w, h, d]: Spot): void {
  const t = 0.09
  for (const a of [-1, 1]) {
    for (const b of [-1, 1]) {
      kit.add(parent, kit.box, material, [x, y + (a * h) / 2, z + (b * d) / 2], [w + t, t, t])
      kit.add(parent, kit.box, material, [x + (a * w) / 2, y, z + (b * d) / 2], [t, h + t, t])
      kit.add(parent, kit.box, material, [x + (a * w) / 2, y + (b * h) / 2, z], [t, t, d + t])
    }
  }
}

interface Barrel {
  at: Spot
  radius: number
  length: number
}

/** Every engine on the ship, big ones first. The front stays put as they grow back. */
function barrels(look: ShipLook): Barrel[] {
  const { radius, length } = engineSize(look.engineStage)
  return [
    ...fitted(look, 'engine').map(({ at: [x, y, z] }) => ({ at: [x, y, z - 2.4 + length / 2] as Spot, radius, length })),
    ...fitted(look, 'booster').map(({ at }) => ({ at, radius: 0.5, length: 3.4 })),
  ]
}

/** The ship as it is seen from outside. */
export function closedShip(kit: Kit, look: ShipLook): Pieces {
  const all = pieces()
  BODIES[look.hull].closed(kit, all.body)

  const hull = kit.paint(HULL, true)
  const trim = kit.paint(TRIM, true)
  const steel = kit.paint(STEEL, true)
  for (const { at, radius, length } of barrels(look)) {
    const [x, y, z] = at
    lying(kit, all.engine, hull, at, radius, length)
    lying(kit, all.engine, kit.light(FLAME, true), [x, y, z + length / 2 + 0.05], radius * 0.76, 0.12)
    // Each level adds a band, and from the second an intake cone.
    if (radius < 1) continue
    for (let i = 0; i < look.engineStage; i++) {
      lying(kit, all.engine, trim, [x, y, z + length / 2 - 0.5 - i * 0.8], radius + 0.1, 0.28)
    }
    if (look.engineStage >= 2) {
      kit.add(all.engine, kit.cone, steel, [x, y, z - length / 2 - 0.6], [radius * 0.7, 1.3, radius * 0.7]).rotation.x = -Math.PI / 2
    }
  }

  const dark = kit.paint(DARK, true)
  for (const { at, size, from } of fitted(look, 'pod')) {
    kit.add(all.cargo, kit.box, dark, at, size)
    // Pods bought later carry a stripe, so a bigger hold is seen from behind too.
    if (from > 0) kit.add(all.cargo, kit.box, trim, at, [size[0] + 0.06, 0.25, size[2] + 0.06])
  }

  buildExtras(kit, all, look)
  buildNav(kit, all.nav, look)
  return all
}

/** Shield plates go with the hold, the reserve tank with the engines. */
function buildExtras(kit: Kit, all: Pieces, look: ShipLook): void {
  const trim = kit.paint(TRIM, true)
  for (const { at, size } of fitted(look, 'shield')) kit.add(all.cargo, kit.box, trim, at, size)
  for (const { at, size } of fitted(look, 'reserve')) kit.add(all.engine, kit.box, kit.paint('#fbbf24', true), at, size)
}

/** The ship with its sides off: frames where the walls were, and the works inside. */
export function openShip(kit: Kit, look: ShipLook): Pieces {
  const all = pieces()
  BODIES[look.hull].open(kit, all.body)

  const hull = kit.paint(HULL, true)
  const steel = kit.paint(STEEL, true)
  const core = kit.light(FLAME, true)
  const hoop = kit.own(new TorusGeometry(1, 0.05, 5, 24))
  for (const { at, radius, length } of barrels(look)) {
    const [x, y, z] = at
    lying(kit, all.engine, kit.glass(HULL, 0.13), at, radius, length)
    for (const end of [-0.5, 0, 0.5]) kit.add(all.engine, hoop, hull, [x, y, z + end * length], [radius, radius, 2])
    // A burner down the middle, with a fan at the front and one behind it.
    lying(kit, all.engine, core, [x, y, z + length * 0.12], radius * 0.3, length * 0.7)
    for (const spot of [-0.4, -0.28, -0.16]) lying(kit, all.engine, steel, [x, y, z + spot * length], radius * 0.82, 0.14)
  }
  // The reactor, and the feeds out to the engines.
  kit.add(all.engine, kit.tube, core, [0, 0, 3], [0.6, 1.7, 0.6])
  for (const y of [-0.8, 0.8]) kit.add(all.engine, kit.tube, steel, [0, y, 3], [0.95, 0.3, 0.95])
  for (const side of [-1, 1]) kit.add(all.engine, kit.box, core, [side * 3.2, 0.3, 3], [4.6, 0.12, 0.12])

  const dark = kit.paint(DARK, true)
  const rail = kit.paint('#94a3b8', true)
  for (const { at, size } of fitted(look, 'pod')) {
    cage(kit, all.cargo, rail, at, size)
    kit.add(all.cargo, kit.box, dark, [at[0], at[1] - size[1] / 2 + 0.05, at[2]], [size[0], 0.1, size[2]])
  }

  buildExtras(kit, all, look)
  buildNav(kit, all.nav, look)
  // The computer under the mount: dark until there is something for it to run.
  kit.add(all.nav, kit.box, kit.paint(TRIM, true), [0, 0.2, -1.2], [1.3, 1.5, 0.8])
  kit.add(all.nav, kit.box, look.nav ? kit.light('#6ee7b7', true) : kit.paint(DARK, true), [0, 0.4, -0.78], [1, 0.7, 0.06])
  return all
}

function buildNav(kit: Kit, parts: Group, look: ShipLook): void {
  const steel = kit.paint(STEEL, true)
  for (const { at } of fitted(look, 'nav')) {
    const [x, y, z] = at
    // The mount is there from the start, waiting.
    kit.add(parts, kit.tube, steel, [x, y + 0.08, z], [0.65, 0.18, 0.65])
    if (!look.nav) continue
    kit.add(parts, kit.tube, steel, [x, y + 0.6, z], [0.14, 1, 0.14])
    kit.add(parts, kit.cone, kit.paint(HULL, true), [x, y + 1.3, z - 0.2], [1.15, 0.6, 1.15]).rotation.x = Math.PI / 2 + 0.5
    kit.add(parts, kit.ball, kit.light('#6ee7b7', true), [x, y + 1.5, z - 0.75], [0.2, 0.2, 0.2])
  }
}

export interface ShipModel {
  model: Group
  /** 0 idle, 1 at cruising speed. */
  setThrust(thrust: number): void
}

/** The ship to fly: welded together, with flames. */
export function buildShip(kit: Kit, look: ShipLook): ShipModel {
  const parts = new Group()
  parts.add(...Object.values(closedShip(kit, look)))
  const model = kit.bake(parts)
  const flame = kit.own(
    new SpriteMaterial({ map: kit.glow, color: FLAME, blending: AdditiveBlending, depthWrite: false, fog: false }),
  )
  const flames = barrels(look).map(({ at: [x, y, z], radius, length }) => {
    const sprite = new Sprite(flame)
    sprite.position.set(x, y, z + length / 2 + 0.8 * radius)
    model.add(sprite)
    return { sprite, girth: radius / 1.05 }
  })
  return {
    model,
    setThrust(thrust) {
      for (const { sprite, girth } of flames) sprite.scale.setScalar((2.2 + 3.2 * thrust) * girth)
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
