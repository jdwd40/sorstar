import { Color, Group, InstancedMesh, Mesh, MeshBasicMaterial, Object3D, PlaneGeometry, type BufferGeometry, type Material } from 'three'
import type { FlightReadout, FlightRoute } from '../../../flight'
import type { Station } from '../../../services/stationService'
import {
  NEAREST,
  YARD,
  approachSigns,
  berthLateral,
  crewAt,
  structuresAt,
  type ApproachSign,
  type Structure,
  type StructureKind,
} from '../yard'
import { DARK, Girders } from './girders'
import { sequence, type Kit } from './kit'
import type { RoadPath } from './roadPath'
import { boardHeight, boardPlaces, gantry, signSpots } from './roadWorks'
import type { Place } from './vehicles'

/**
 * A service stop on a keep-left road in 3D, from the plan both views share:
 * the yard with its buildings, the crew at work, and the boards on the way to
 * it. The ships parked there are drawn with the rest of the traffic.
 */

/** The deck of the yard, level with the road. The cradle under the berth is lower, clear of any hull. */
const GROUND = -4.2
const BERTH_DECK = -9
/** How far out the deck goes: past the row where ships are laid up. The buildings are beyond it, with nothing under them but themselves. */
const LANE_OUT = 73
/** Where the flood lamps stand along it. */
const LIT = [-YARD.along + 20, 0, YARD.along - 20]
/** The stop's own spine, out behind the buildings, and where it is along the yard. */
const SPINE = 138
const SPINE_ALONG = 46
/** A building's hull goes this far under the deck. */
const BELLY = 15
const CREW = 3
/** Lamps that change: a strobe down each side of the berth, one over every pump and the light of a welder's torch. */
const LIVE = 24
const GREEN = new Color('#6ee7b7')
const AMBER = new Color('#fbbf24')
const ARC = new Color('#dbeafe')
const RANGE = 1600

const NAME: Partial<Record<StructureKind, [text: string, tone: string]>> = {
  shop: ['SHOP', '#f0abfc'],
  garage: ['GARAGE', '#fdba74'],
  freight: ['FREIGHT', '#93c5fd'],
}

export interface YardPart {
  model: Object3D
  distance: number
  lateral: number
}

/** The boards on the way to a stop, and where each of them stands. */
export const approachPlaces = (route: FlightRoute, station: Station) => boardPlaces(route, approachSigns(route, station), signSpots(route))

export class StationYard {
  readonly parts: YardPart[] = []
  readonly crew = new Group()
  private readonly drones: InstancedMesh[]
  private readonly live: InstancedMesh
  private readonly plan: Structure[]
  private readonly tone = new Color()
  private readonly scratch = new Object3D()
  private readonly lateral: number
  private readonly outward: number

  constructor(private readonly kit: Kit, route: FlightRoute, private readonly station: Station, path?: RoadPath) {
    this.lateral = berthLateral(route)
    this.outward = route.road.outward
    this.plan = structuresAt(station)
    const signs = approachSigns(route, station)
    this.parts.push({ model: this.build(signs[0]?.price ?? null), distance: station.berthDistance, lateral: this.lateral })
    if (path) {
      for (const { board: sign, at } of approachPlaces(route, station)) {
        const model = gantry(kit, path, at)
        const [left, right] = path.edges(at)
        const face = this.board(sign)
        face.position.set((left + right) / 2, boardHeight(route, at), 1.7)
        model.add(face)
        this.parts.push({ model, distance: at, lateral: 0 })
      }
    }
    const drone = new Group()
    kit.add(drone, kit.box, kit.paint('#fbbf24'), [0, 0, 0], [2.2, 1, 2.2])
    kit.add(drone, kit.box, kit.paint('#334155'), [0, -1.2, 0], [0.5, 1.6, 0.5])
    for (const x of [-1.6, 1.6]) kit.add(drone, kit.box, kit.light('#67e8f9'), [x, 0.2, 0], [0.9, 0.3, 1.6])
    this.drones = kit.bake(drone).children.map((part) => {
      const { geometry, material } = part as Mesh<BufferGeometry, Material>
      const mesh = kit.own(new InstancedMesh(geometry, material, CREW))
      mesh.count = 0
      mesh.frustumCulled = false
      this.crew.add(mesh)
      return mesh
    })
    this.live = kit.own(new InstancedMesh(kit.box, kit.own(new MeshBasicMaterial()), LIVE))
    this.live.setColorAt(0, GREEN)
    this.live.count = 0
    this.live.frustumCulled = false
    this.crew.add(this.live)
  }

  /** x runs right and z back along the road, from a ship resting in the berth. */
  private build(price: string | null): Group {
    const { kit, outward, station } = this
    const parts = new Group()
    const structures = structuresAt(station)
    const frame = new Girders(kit, parts, [0, 0, 0])
    this.hold(frame, structures)
    // The lane past the pumps and the row beside it: the one deck there is, open to the sky at either hand.
    const [lane, deep] = [(NEAREST + LANE_OUT) / 2, LANE_OUT - NEAREST]
    kit.add(parts, kit.box, kit.paint('#3a4b63'), [outward * lane, GROUND - 0.8, 0], [deep, 1.6, YARD.along * 2])
    kit.add(parts, kit.box, kit.light('#6ee7b7'), [outward * (NEAREST - 0.1), GROUND - 1.1, 0], [0.4, 0.5, YARD.along * 2])
    // Bays, painted on it: the pump lane, then the row where ships are laid up.
    const paint = kit.light('#94a3b8')
    for (const out of [23.5, 44.5, 69.5]) kit.add(parts, kit.box, paint, [outward * out, GROUND + 0.06, 0], [0.5, 0.12, 330])
    for (let z = -150; z <= 150; z += 60) kit.add(parts, kit.box, paint, [outward * 57, GROUND + 0.06, z], [24, 0.12, 0.5])
    for (const z of LIT) {
      // What each mast lights: the deck is paler there.
      kit.add(parts, kit.box, kit.light('#2f3d57'), [outward * 56, GROUND + 0.03, z], [28, 0.06, 64])
      kit.add(parts, kit.box, kit.light('#3b4c6b'), [outward * 60, GROUND + 0.05, z], [20, 0.06, 38])
    }
    for (const structure of structures) this.raise(parts, structure)
    const model = kit.bake(parts)
    // Lettering is hung last: it reads the right way round whichever side the yard is on.
    for (const { kind, out, along, length, to, width } of structures) {
      const name = NAME[kind]
      if (name) model.add(this.lettering(name[0], name[1], Math.min(width - 4, 30), [outward * out, GROUND + to + 4.5, -along + length / 2 + 0.6]))
    }
    const canopy = structures.find(({ kind }) => kind === 'canopy')
    if (canopy && price) {
      model.add(this.lettering(`FUEL ${price}`, '#6ee7b7', 22, [outward * canopy.out, GROUND + canopy.to + 4, -canopy.along + canopy.length / 2 + 0.6]))
    }
    return model
  }

  /**
   * What the stop hangs from. A long truss runs behind the lane with the
   * buildings plugged into it, each with its own body going down to a tip; a
   * spine stands beyond them, and an open cradle reaches in under the berth.
   */
  private hold(frame: Girders, structures: readonly Structure[]): void {
    const { kit, outward } = this
    const dark = kit.paint(DARK)
    const x = (out: number) => outward * out
    const [back, under] = [YARD.out - 4, GROUND - 10]
    frame.truss([x(back), under, -YARD.along], [x(back), under, YARD.along], 9, undefined, 24)
    frame.truss([x(34), under - 1, -YARD.along + 24], [x(34), under - 1, YARD.along - 24], 11, undefined, 22)
    for (const z of [-150, -40, 60, 170]) frame.truss([x(34), under - 1, z], [x(SPINE), under - 1, z], 7)

    // The spine: tanks and a wheel of quarters below the road, a dish and sails above it.
    const z = SPINE_ALONG
    frame.truss([x(SPINE), -120, z], [x(SPINE), 62, z], 11)
    frame.drum([x(SPINE), z], -112, 40, 3.4, 3.4, dark, true)
    frame.drum([x(SPINE), z], -34, -14, 15, 19, kit.paint('#64748b'))
    frame.drum([x(SPINE), z], -14, 8, 19, 14, kit.paint('#7c8ba1'))
    frame.drum([x(SPINE), z], -15.4, -12.6, 19.6, 19.6, kit.light('#fde68a'), true)
    frame.ring([x(SPINE), -68, z], 40, 5.5, kit.paint('#7c8ba1'))
    frame.wings([x(SPINE), 44, z], 44, 13, 0.8)
    frame.tip([x(SPINE), z], 62, 6, 26, 1)
    frame.tip([x(SPINE), z], -120, 13, 62)
    for (const [i, side] of [-1, 1].entries()) frame.tank([x(SPINE) + side * 11, -98, z], 6.5, 30, kit.paint(i ? '#94a3b8' : '#fcd34d'), true)

    // Each building goes down as well as up.
    for (const { kind, out, along, width, length } of structures) {
      if (kind === 'portal') {
        // The lift that everything coming out of a ramp has come up by.
        frame.drum([x(out), -along], GROUND - 34, GROUND - 1.6, 9, 15, dark)
        frame.tip([x(out), -along], GROUND - 34, 9, 30)
      } else if (kind === 'shop' || kind === 'garage' || kind === 'freight') {
        const wide = Math.min(width, length) * 0.42
        frame.drum([x(out), -along], GROUND - 34, GROUND - 14, wide * 0.7, wide, dark)
        frame.tip([x(out), -along], GROUND - 34, wide * 0.7, kind === 'garage' ? 62 : 40)
      }
    }
    // Flood lamps, on masts that carry on down from the truss.
    for (const at of LIT) {
      frame.truss([x(back), under, at], [x(back), GROUND + 38, at], 2.6, undefined, 9)
      frame.box([x(back - 5), GROUND + 39, at], [13, 0.8, 1.6])
      frame.box([x(back - 6), GROUND + 38.2, at], [10, 0.8, 3], kit.light('#e0f2fe'))
      frame.tip([x(back), at], under - 4, 4.5, 26)
    }

    // The cradle a ship rests over: two rails, ribs between them and a walkway, with space showing through.
    for (const out of [-18, 14]) frame.box([x(out), BERTH_DECK - 0.8, 0], [2.6, 1.6, 200])
    frame.box([x(-2), BERTH_DECK - 0.6, 0], [7, 0.6, 196], kit.paint('#3a4b63'))
    for (let at = -96; at <= 96; at += 24) frame.box([x(-2), BERTH_DECK - 1.3, at], [34, 1.2, 2.4])
    for (const at of [-72, 0, 72]) frame.truss([x(-16), BERTH_DECK - 5, at], [x(34), BERTH_DECK - 5, at], 6)
    frame.truss([x(-2), BERTH_DECK - 6, -98], [x(-2), BERTH_DECK - 6, 98], 7)
    for (const at of [-98, 98]) frame.beacon([x(-2), BERTH_DECK - 6, at], 2)
    const line = kit.light('#6ee7b7')
    for (let at = -80; at <= 80; at += 40) for (const out of [-18, 14]) frame.box([x(out), BERTH_DECK + 0.4, at], [1.6, 0.8, 8], line)
  }

  private raise(parts: Group, { kind, out, along, width, length, from, to }: Structure): void {
    const { kit, outward } = this
    const [x, z] = [outward * out, -along]
    const inner = x - (outward * width) / 2
    const box = (material: Material, at: [number, number, number], size: [number, number, number]) => void kit.add(parts, kit.box, material, at, size)
    const block = (tone: string) => box(kit.paint(tone), [x, GROUND + (from + to) / 2, z], [width, to - from, length])
    if (kind === 'pump') {
      box(kit.paint('#475569'), [x, GROUND + 0.4, z], [width, 0.8, length])
      for (const side of [-4, 4]) {
        box(kit.paint('#f8fafc'), [x, GROUND + to / 2, z + side], [2.6, to, 3])
        box(kit.light('#6ee7b7'), [x, GROUND + to * 0.72, z + side], [2.8, 1.6, 2])
      }
    } else if (kind === 'canopy') {
      block('#0f766e')
      box(kit.light('#d1fae5'), [x, GROUND + from - 0.2, z], [width - 6, 0.4, length - 8])
      box(kit.light('#6ee7b7'), [x, GROUND + to + 0.2, z], [width + 0.6, 0.6, length + 0.6])
      box(kit.light('#33506a'), [x, GROUND + 0.08, z], [width - 2, 0.06, length - 2])
      for (const side of [-1, 1]) for (const end of [-1, 1]) {
        box(kit.paint('#94a3b8'), [x + side * (width / 2 - 0.8), GROUND + from / 2, z + end * (length / 2 - 2)], [1.2, from, 1.2])
      }
    } else if (kind === 'tank') {
      const tank = new Girders(kit, parts, [x, GROUND, z])
      tank.tank([0, to / 2 - 9, 0], width / 2 - 1, to + 18, kit.paint('#fcd34d'), true)
      for (const up of [-6, to - 8]) tank.drum([0, 0], up, up + 2.4, width / 2 - 0.4, width / 2 - 0.4, kit.paint('#0f766e'))
      tank.truss([outward * -width * 0.4, -13, 0], [outward * 28, -13, 0], 5)
    } else if (kind === 'portal') {
      // A covered ramp: two walls, a roof, and dark inside.
      for (const side of [-1, 1]) box(kit.paint('#334155'), [x + side * (width / 2 - 0.6), GROUND + to / 2, z], [1.2, to, length])
      box(kit.paint('#334155'), [x, GROUND + to - 1, z], [width, 2, length])
      box(kit.paint('#020617'), [x, GROUND + to / 2 - 1, z - Math.sign(along) * (length / 2 - 1)], [width - 2, to - 2, 1])
      box(kit.light('#fbbf24'), [x, GROUND + to + 0.4, z + (Math.sign(along) * length) / 2], [width, 0.8, 0.8])
    } else {
      // A pressure hull, its lower half below the deck, with a frame round it every so often.
      const body = new Girders(kit, parts, [x, GROUND + (to - BELLY) / 2, z])
      const cut = kind === 'garage' ? 7 : 3.4
      body.hull([0, 0, 0], [width, to + BELLY, length], kit.paint(kind === 'garage' ? '#7c5a3a' : kind === 'shop' ? '#5b3f73' : '#334e74'), cut, 8)
      for (const end of [-1, -0.36, 0.36, 1]) body.hull([0, 0, end * (length / 2 - 1.6)], [width + 1.4, to + BELLY + 1.4, 1.8], kit.paint('#cbd5e1'), cut, 8)
      // What it breathes and hears by.
      for (const side of [-0.24, 0.12]) body.tank([side * width, (to + BELLY) / 2 + 1.6, -length * 0.1], 2.4, length * 0.42, kit.paint('#94a3b8'))
      body.stay([outward * width * 0.32, (to + BELLY) / 2, length * 0.3], [outward * width * 0.32, (to + BELLY) / 2 + 17, length * 0.3], 0.7)
      body.beacon([outward * width * 0.32, (to + BELLY) / 2 + 17.6, length * 0.3], 1.4)
      const face = inner - outward * 0.3
      if (kind === 'garage') {
        box(kit.paint('#0b1220'), [face, GROUND + 10, z], [0.6, 20, length * 0.7])
        box(kit.light('#fde68a'), [face, GROUND + 21, z], [0.8, 1.2, length * 0.7])
        // Two lit bays inside, a rack between them and hazard paint on the sill.
        for (const side of [-1, 1]) box(kit.light('#7a5b2a'), [face - outward * 0.2, GROUND + 9, z + side * length * 0.17], [0.6, 15, length * 0.24])
        box(kit.paint('#94a3b8'), [face - outward * 0.4, GROUND + 7, z], [0.6, 14, 1.4])
        for (let i = 0; i < 8; i++) box(kit.light(i % 2 ? '#1f2937' : '#fbbf24'), [face - outward * 0.3, GROUND + 0.6, z + ((i + 0.5) / 8 - 0.5) * length * 0.7], [0.8, 1.2, length * 0.0875])
      } else if (kind === 'shop') {
        for (let i = -2; i <= 2; i++) box(kit.light('#fef3c7'), [face, GROUND + 7, z + i * 8.4], [0.6, 7, 6.4])
        for (const side of [-1, 1]) box(kit.light('#fef3c7'), [x + side * 9, GROUND + 7, z + length / 2 + 0.3], [12, 6, 0.6])
      } else {
        for (const [i, tone] of ['#b45309', '#0e7490', '#4d7c0f'].entries()) {
          box(kit.paint(tone), [inner - outward * 0.3, GROUND + 6, z + (i - 1) * 20], [0.8, 11, 14])
        }
      }
    }
  }

  private lettering(text: string, tone: string, wide: number, at: [number, number, number]): Mesh {
    const { kit } = this
    const map = kit.draw(512, 128, (g) => {
      g.fillStyle = '#0b1026'
      g.fillRect(0, 0, 512, 128)
      g.strokeStyle = g.fillStyle = tone
      g.lineWidth = 8
      g.strokeRect(6, 6, 500, 116)
      g.textAlign = 'center'
      g.textBaseline = 'middle'
      g.font = '800 72px system-ui, sans-serif'
      g.fillText(text, 256, 68, 470)
    })
    const mesh = new Mesh(kit.own(new PlaneGeometry(wide, wide / 4)), kit.own(new MeshBasicMaterial({ map })))
    mesh.position.set(...at)
    return mesh
  }

  private board({ name, away, price, has }: ApproachSign): Mesh {
    const { kit } = this
    const map = kit.draw(640, 260, (g) => {
      g.fillStyle = '#065f46'
      g.fillRect(0, 0, 640, 260)
      g.strokeStyle = '#a7f3d0'
      g.fillStyle = '#ffffff'
      g.lineWidth = 8
      g.strokeRect(8, 8, 624, 244)
      g.textBaseline = 'middle'
      g.font = '800 54px system-ui, sans-serif'
      g.textAlign = 'left'
      g.fillText(name.toUpperCase(), 32, 54, 390)
      g.textAlign = 'right'
      g.fillText(away, 608, 54, 170)
      g.textAlign = 'center'
      if (price) {
        g.fillStyle = '#fde68a'
        g.font = '800 72px system-ui, sans-serif'
        g.fillText(`FUEL ${price}`, 320, 136, 580)
      }
      g.fillStyle = '#d1fae5'
      g.font = '700 38px system-ui, sans-serif'
      g.fillText(has, 320, 212, 580)
    })
    return new Mesh(kit.own(new PlaneGeometry(56, 22.75)), kit.own(new MeshBasicMaterial({ map })))
  }

  /** The lamps that change with the flight's clock. `still` keeps every one of them lit and steady. */
  private light(elapsedMs: number, still: boolean, place: Place): number {
    let count = 0
    const lamp = (out: number, along: number, height: number, [w, h, l]: readonly [number, number, number], tone: Color, share: number) => {
      if (count >= LIVE) return
      place(this.scratch, this.station.berthDistance + along, this.lateral + this.outward * out, height)
      this.scratch.scale.set(w, h, l)
      this.scratch.updateMatrix()
      this.live.setMatrixAt(count, this.scratch.matrix)
      this.live.setColorAt(count++, this.tone.copy(tone).multiplyScalar(share))
    }
    // Down both sides of the berth, towards where a ship comes to rest.
    for (let i = 0; i < 5; i++) {
      const phase = (((i / 5 - elapsedMs / 1400) % 1) + 1) % 1
      for (const out of [-18, 14]) lamp(out, -60 + i * 20, BERTH_DECK + 0.9, [1.2, 0.5, 4], GREEN, still ? 0.8 : phase > 0.75 ? 1 : 0.3)
    }
    this.plan.forEach(({ kind, out, along, width, to }, i) => {
      if (kind === 'pump') {
        const busy = still || Math.floor(elapsedMs / 900 + i * 1.7) % 3 !== 0
        lamp(out, along, GROUND + to + 0.6, [1.4, 0.9, 1.4], busy ? AMBER : GREEN, 1)
      } else if (kind === 'garage') {
        const spark = still ? 0.5 : sequence(Math.floor(elapsedMs / 70) + 11)() > 0.4 && Math.floor(elapsedMs / 3700) % 3 !== 2 ? 1 : 0.15
        lamp(out - width / 2 - 0.7, along + 7, GROUND + 3, [0.8, 1.2, 1.2], ARC, spark)
      }
    })
    this.scratch.scale.set(1, 1, 1)
    return count
  }

  update(now: FlightReadout, place: Place, still = false): void {
    const near = Math.abs(this.station.berthDistance - now.distance) < RANGE
    const spots = near ? crewAt(this.station, now.elapsedMs) : []
    spots.forEach(({ out, along, height }, i) => {
      place(this.scratch, this.station.berthDistance + along, this.lateral + this.outward * out, GROUND + height)
      this.scratch.updateMatrix()
      for (const mesh of this.drones) mesh.setMatrixAt(i, this.scratch.matrix)
    })
    for (const mesh of this.drones) {
      mesh.count = spots.length
      mesh.instanceMatrix.needsUpdate = true
    }
    this.live.count = near ? this.light(now.elapsedMs, still, place) : 0
    this.live.instanceMatrix.needsUpdate = true
    if (this.live.instanceColor) this.live.instanceColor.needsUpdate = true
  }
}
