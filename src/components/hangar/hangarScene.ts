import {
  Color,
  DirectionalLight,
  Group,
  HemisphereLight,
  InstancedMesh,
  Matrix4,
  MeshBasicMaterial,
  MeshLambertMaterial,
  PerspectiveCamera,
  PointLight,
  Quaternion,
  Raycaster,
  Scene,
  Vector2,
  Vector3,
  WebGLRenderer,
  type Object3D,
} from 'three'
import type { Planet } from '../../types/game'
import { Kit, sequence } from '../flight/highway/kit'
import { planetStyle, type PlanetStyle } from '../ui/planetStyle'
import { CRATE_TONE, PART_IDS, type Bay, type PartId, type ShipLook } from './hulls'
import { closedShip, openShip, outline, type Piece } from './shipModel'

/** Three-quarters on, nose towards the front left. */
const START = { yaw: 2.25, pitch: 0.26, zoom: 1 }
const DECK = -4.6
const VIEW = 36
const PICKED = '#fde047'

interface Moving {
  /** Seconds since the bay opened. */
  move(at: number): void
}

/**
 * The bay and the ship in it. Turning the view turns the ship, on its
 * turntable, so the bay needs only the wall behind it.
 *
 * It is told what to show and never changes the game. Draw it only when
 * something has moved: `draw` says nothing about when.
 */
export class HangarScene {
  private readonly renderer: WebGLRenderer
  private readonly scene = new Scene()
  private readonly camera = new PerspectiveCamera(VIEW, 1, 0.5, 400)
  private readonly kit = new Kit()
  private readonly table = new Group()
  private readonly moving: Moving[] = []
  /** The ship has its own parts box, thrown away whole when the ship changes. */
  private ship: { kit: Kit; model: Group; views: Record<'closed' | 'open', Record<Piece, Object3D>>; marks: Object3D[] } | null = null
  private crates: Object3D | null = null
  private look = { ...START }
  private cutaway = false
  private picked: PartId | null = null

  constructor(canvas: HTMLCanvasElement, planet: Planet | undefined) {
    // First, so a device without WebGL throws before anything needs freeing.
    this.renderer = new WebGLRenderer({ canvas, antialias: true, powerPreference: 'low-power' })
    const { scene, kit } = this
    const style = planetStyle(planet)
    scene.background = new Color('#070b18')
    scene.add(new HemisphereLight('#c7d2fe', '#292524', 1.3))
    const key = new DirectionalLight('#fff1d6', 2.2)
    key.position.set(-0.6, 0.9, 0.8)
    // The world's own light, coming in at the door.
    const outside = new DirectionalLight(style.rim, 0.9)
    outside.position.set(0.4, 0.3, -1)
    scene.add(key, outside)
    for (const x of [-15, 15]) {
      const lamp = new PointLight('#fbbf24', 160, 30)
      lamp.position.set(x, 4, 6)
      scene.add(lamp)
    }
    scene.add(kit.bake(bay(kit, style)), this.table)
    // The cradle turns with the ship.
    const cradle = new Group()
    const steel = kit.paint('#94a3b8', true)
    for (const z of [-3.9, 1.8]) {
      for (const side of [-1, 1]) kit.add(cradle, kit.box, steel, [side * 1.5, -2.7, z], [0.3, 3.6, 0.3])
      kit.add(cradle, kit.box, steel, [0, -1.25, z], [3.4, 0.2, 0.4])
      kit.add(cradle, kit.box, steel, [0, DECK + 0.4, z], [4.6, 0.3, 0.7])
    }
    this.table.add(kit.bake(cradle))
    this.moving.push(...machinery(kit, scene, style), ...crew(kit, scene))
    this.animate(0)
  }

  /** Puts a ship on the turntable in place of the last one. */
  setShip(look: ShipLook, bays: readonly Bay[]): void {
    this.dropShip()
    const kit = new Kit()
    const model = new Group()
    const weld = (loose: Record<Piece, Group>): Record<Piece, Object3D> => {
      const piece = (name: Piece) => {
        const welded = kit.bake(loose[name])
        model.add(welded)
        return welded
      }
      return { body: piece('body'), engine: piece('engine'), cargo: piece('cargo'), nav: piece('nav') }
    }
    this.ship = { kit, model, views: { closed: weld(closedShip(kit, look)), open: weld(openShip(kit, look)) }, marks: [] }
    this.crates = crates(kit, bays)
    model.add(this.crates)
    this.table.add(model)
    this.refresh()
  }

  setCutaway(open: boolean): void {
    this.cutaway = open
    this.refresh()
  }

  /** Picks out a part, or none. */
  select(part: PartId | null): void {
    this.picked = part
    this.refresh()
  }

  private refresh(): void {
    const { ship, cutaway, picked } = this
    if (!ship) return
    for (const [name, view] of Object.entries(ship.views)) {
      for (const piece of Object.values(view)) piece.visible = (name === 'open') === cutaway
    }
    if (this.crates) this.crates.visible = cutaway
    for (const mark of ship.marks) mark.visible = false
    if (!picked) return
    const name = `${picked}${cutaway}`
    let mark = ship.marks.find((made) => made.name === name)
    if (!mark) {
      mark = outline(ship.kit, ship.views[cutaway ? 'open' : 'closed'][picked], PICKED)
      mark.name = name
      ship.marks.push(mark)
      ship.model.add(mark)
    }
    mark.visible = true
  }

  /** The part under a point, given from -1 to 1 across and up the picture. */
  partAt(x: number, y: number): PartId | null {
    if (!this.ship) return null
    this.aim()
    this.scene.updateMatrixWorld()
    const ray = new Raycaster()
    ray.setFromCamera(new Vector2(x, y), this.camera)
    const view = this.ship.views[this.cutaway ? 'open' : 'closed']
    let nearest: { part: PartId | null; distance: number } = { part: null, distance: Infinity }
    for (const part of [...PART_IDS, 'body'] as const) {
      // Through the open side, the body is only in the way.
      if (part === 'body' && this.cutaway) continue
      const hit = ray.intersectObject(view[part], true)[0]
      if (hit && hit.distance < nearest.distance) nearest = { part: part === 'body' ? null : part, distance: hit.distance }
    }
    return nearest.part
  }

  /** Radians round and up. */
  turn(yaw: number, pitch: number): void {
    this.look.yaw += yaw
    this.look.pitch = Math.min(1.1, Math.max(0.02, this.look.pitch + pitch))
  }

  zoom(times: number): void {
    this.look.zoom = Math.min(2.4, Math.max(0.75, this.look.zoom * times))
  }

  reset(): void {
    this.look = { ...START }
  }

  resize(width: number, height: number): void {
    if (width < 1 || height < 1) return
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5))
    this.renderer.setSize(width, height, false)
    this.camera.aspect = width / height
    this.camera.updateProjectionMatrix()
  }

  private aim(): void {
    const { yaw, pitch, zoom } = this.look
    // Far enough back for the whole ship, whatever the shape of the picture.
    const half = Math.tan((VIEW * Math.PI) / 360)
    const back = Math.max(9.8 / (half * this.camera.aspect), 5.3 / half) / zoom + 3
    this.camera.position.set(0, Math.sin(pitch) * back, Math.cos(pitch) * back)
    this.camera.lookAt(0, -0.4, 0)
    this.camera.updateMatrixWorld()
    this.table.rotation.y = yaw
  }

  /** Moves the crew and the machines on to a moment, in seconds. */
  animate(at: number): void {
    for (const thing of this.moving) thing.move(at)
  }

  async prepare(): Promise<void> {
    await this.renderer.compileAsync(this.scene, this.camera)
  }

  draw(): void {
    this.aim()
    this.renderer.render(this.scene, this.camera)
  }

  private dropShip(): void {
    if (!this.ship) return
    this.table.remove(this.ship.model)
    this.ship.kit.dispose()
    this.ship = null
    this.crates = null
  }

  dispose(): void {
    this.dropShip()
    this.kit.dispose()
    this.scene.clear()
    this.renderer.dispose()
    this.renderer.forceContextLoss()
  }
}

/** A crate in every full bay, and a pad in every empty one. */
function crates(kit: Kit, bays: readonly Bay[]): Group {
  const all = new Group()
  const at = new Matrix4()
  const flat = new Quaternion()
  const place = new Vector3()
  const size = new Vector3()
  const add = (some: readonly Bay[], material: MeshLambertMaterial | MeshBasicMaterial, shape: (bay: Bay) => void) => {
    if (some.length === 0) return
    const mesh = kit.own(new InstancedMesh(kit.box, material, some.length))
    some.forEach((bay, i) => {
      shape(bay)
      mesh.setMatrixAt(i, at.compose(place, flat, size))
      if (bay.holds) mesh.setColorAt(i, new Color(CRATE_TONE[bay.holds]))
    })
    all.add(mesh)
  }
  add(bays.filter((bay) => bay.holds), kit.own(new MeshLambertMaterial({ flatShading: true })), (bay) => {
    place.set(...bay.at)
    size.set(...bay.size).multiplyScalar(0.86)
  })
  add(bays.filter((bay) => !bay.holds), kit.own(new MeshBasicMaterial({ color: '#475569' })), (bay) => {
    place.set(bay.at[0], bay.at[1] - bay.size[1] / 2 + 0.12, bay.at[2])
    size.set(bay.size[0] * 0.8, 0.05, bay.size[2] * 0.8)
  })
  return all
}

/** The floor, the wall and its door, and the world outside. */
function bay(kit: Kit, style: PlanetStyle): Group {
  const parts = new Group()
  const floor = kit.paint('#1e293b', true)
  const wall = kit.paint('#273449', true)
  const rib = kit.paint('#3b4a63', true)
  const glow = kit.light(style.rim, true)
  const amber = kit.light('#f59e0b', true)

  kit.add(parts, kit.box, floor, [0, DECK - 0.5, 4], [90, 1, 56])
  kit.add(parts, kit.tube, rib, [0, DECK + 0.05, 0], [11, 0.3, 11])
  kit.add(parts, kit.tube, kit.paint('#26324a', true), [0, DECK + 0.12, 0], [10.4, 0.3, 10.4])
  for (let i = 0; i < 24; i++) {
    const round = (i / 24) * Math.PI * 2
    const mark = kit.add(parts, kit.box, i % 2 ? amber : glow, [Math.sin(round) * 11.8, DECK + 0.03, Math.cos(round) * 11.8], [1.5, 0.06, 0.3])
    mark.rotation.y = round
  }

  // The door stands open on the world, between two ribbed walls.
  for (const side of [-1, 1]) {
    kit.add(parts, kit.box, wall, [side * 30, 5, -18], [32, 22, 1])
    for (let i = 0; i < 6; i++) kit.add(parts, kit.box, rib, [side * (16 + i * 5), 5, -17.2], [0.9, 22, 1])
    kit.add(parts, kit.box, glow, [side * 14.6, 4, -17], [0.35, 17, 0.4])
    kit.add(parts, kit.box, kit.light(style.core, true), [side * 27, 7.5, -16.6], [16, 1.2, 0.2])
  }
  kit.add(parts, kit.box, wall, [0, 16, -18], [92, 8, 1.2])
  kit.add(parts, kit.box, amber, [0, 12, -17.2], [28, 0.3, 0.3])
  const world = kit.own(new MeshLambertMaterial({ color: style.core, emissive: style.night, fog: false }))
  kit.add(parts, kit.ball, world, [13, 0, -92], [34, 34, 34])
  const random = sequence(21)
  for (let i = 0; i < 70; i++) {
    kit.add(parts, kit.box, kit.light('#cbd5f5', true), [random() * 110 - 60, random() * 60 - 24, -140], [0.35, 0.35, 0.35])
  }

  // Stores by the walls.
  const tones = ['#0ea5e9', '#f59e0b', '#94a3b8', style.core].map((color) => kit.paint(color, true))
  for (const side of [-1, 1]) {
    for (let i = 0; i < 7; i++) {
      kit.add(parts, kit.box, tones[Math.floor(random() * 4)], [side * (18 + (i % 3) * 3), DECK + 1.2 + Math.floor(i / 3) * 2.4, -12 + (i % 2)], [2.6, 2.2, 2.6])
    }
    // Work lights on their stands.
    kit.add(parts, kit.box, rib, [side * 14, DECK + 3, 5], [0.25, 6, 0.25])
    kit.add(parts, kit.box, kit.light('#fef3c7', true), [side * 13.8, DECK + 6, 5], [1.8, 1, 0.5])
    kit.haze(parts, '#fbbf24', 0.5, [side * 13.7, DECK + 6, 5.4], [6, 5])
  }
  // The rail the crane runs on.
  for (const z of [-9, -7.6]) kit.add(parts, kit.box, rib, [0, 10.4, z], [70, 0.5, 0.4])
  return parts
}

/** A crane going to and fro overhead, and an arm at work by the turntable. */
function machinery(kit: Kit, scene: Scene, style: PlanetStyle): Moving[] {
  const yellow = kit.paint('#eab308', true)
  const steel = kit.paint('#64748b', true)

  const trolley = new Group()
  kit.add(trolley, kit.box, yellow, [0, 9.8, -8.3], [3, 1, 2.4])
  const load = new Group()
  kit.add(load, kit.box, steel, [0, 5, 0], [0.12, 10, 0.12])
  kit.add(load, kit.box, kit.paint(style.core, true), [0, -0.9, 0], [2.4, 1.8, 2])
  trolley.add(load)
  scene.add(trolley)

  const base = new Group()
  base.position.set(-13.2, DECK, -3)
  kit.add(base, kit.tube, steel, [0, 0.5, 0], [1.1, 1, 1.1])
  const upper = new Group()
  upper.position.y = 1
  kit.add(upper, kit.box, yellow, [0, 2, 0], [0.7, 4, 0.7])
  const fore = new Group()
  fore.position.y = 4
  kit.add(fore, kit.box, yellow, [0, 1.4, 0], [0.5, 2.8, 0.5])
  kit.add(fore, kit.box, kit.light('#a5f3fc', true), [0, 2.9, 0], [0.3, 0.3, 0.3])
  upper.add(fore)
  base.add(upper)
  scene.add(base)

  const fan = new Group()
  fan.position.set(22, 7.5, -16.2)
  for (let i = 0; i < 4; i++) kit.add(fan, kit.box, steel, [0, 0, 0], [5, 0.7, 0.1]).rotation.z = (i * Math.PI) / 4
  scene.add(fan)

  return [
    {
      move(at) {
        trolley.position.x = 17 * Math.sin(at * 0.16)
        load.position.set(0, 3.4 + 1.2 * Math.sin(at * 0.37), -8.3)
      },
    },
    {
      move(at) {
        base.rotation.y = 0.5 * Math.sin(at * 0.5)
        upper.rotation.z = -0.35 - 0.2 * Math.sin(at * 0.7)
        fore.rotation.z = -1 - 0.35 * Math.sin(at * 0.9)
      },
    },
    { move: (at) => void (fan.rotation.z = at * 0.8) },
  ]
}

/** Three of the port's people: one on a round, one at a desk, one checking the ship. */
function crew(kit: Kit, scene: Scene): Moving[] {
  const person = (suit: string) => {
    const body = new Group()
    kit.add(body, kit.box, kit.paint(suit, true), [0, 1.25, 0], [0.62, 0.9, 0.4])
    kit.add(body, kit.box, kit.light('#fef9c3', true), [0, 1.3, 0], [0.65, 0.12, 0.43])
    kit.add(body, kit.ball, kit.paint('#f8fafc', true), [0, 2, 0], [0.27, 0.29, 0.27])
    const swing = (x: number, y: number, long: number, tone: string) => {
      const limb = new Group()
      limb.position.set(x, y, 0)
      kit.add(limb, kit.box, kit.paint(tone, true), [0, -long / 2, 0], [0.2, long, 0.22])
      body.add(limb)
      return limb
    }
    const legs = [swing(-0.17, 0.82, 0.82, '#1e3a5f'), swing(0.17, 0.82, 0.82, '#1e3a5f')]
    const arms = [swing(-0.43, 1.65, 0.75, suit), swing(0.43, 1.65, 0.75, suit)]
    scene.add(body)
    return { body, legs, arms }
  }

  const walker = person('#f97316')
  const clerk = person('#22c55e')
  clerk.body.position.set(12.6, DECK, 6.4)
  clerk.body.rotation.y = 1.1
  kit.add(scene, kit.box, kit.paint('#475569', true), [13.4, DECK + 0.6, 6.8], [0.8, 1.2, 1.6])
  kit.add(scene, kit.box, kit.light('#67e8f9', true), [13.4, DECK + 1.5, 6.8], [0.1, 0.7, 1.2])
  const checker = person('#f97316')
  checker.body.position.set(-11.6, DECK, 6)
  checker.body.rotation.y = 2.2

  return [
    {
      move(at) {
        // Along the back of the turntable and home again.
        const lap = (at * 0.045) % 2
        const out = lap < 1
        walker.body.position.set(-12 + 24 * (out ? lap : 2 - lap), DECK, -12.6)
        walker.body.rotation.y = out ? Math.PI / 2 : -Math.PI / 2
        const step = 0.5 * Math.sin(at * 5)
        walker.legs[0].rotation.x = walker.arms[1].rotation.x = step
        walker.legs[1].rotation.x = walker.arms[0].rotation.x = -step
      },
    },
    { move: (at) => void (clerk.arms[0].rotation.x = -1.2 + 0.15 * Math.sin(at * 3)) },
    {
      move(at) {
        // Points up at the ship, then looks at the list.
        checker.arms[1].rotation.x = -1.6 - 0.7 * Math.max(0, Math.sin(at * 0.6))
        checker.arms[0].rotation.x = -1.1
      },
    },
  ]
}
