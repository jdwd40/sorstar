import { Group, Mesh, MeshBasicMaterial, PlaneGeometry, RepeatWrapping, type Texture } from 'three'
import { laneCentre, type FlightRoute, type TrafficVehicle } from '../../../flight'
import type { PlanetStyle } from '../../ui/planetStyle'
import { smooth } from './roadShape'
import { sequence, type Kit } from './kit'
import type { BayLook } from './worlds/look'

/**
 * The docking bay round the berth: a lit shed the ship drives into, with doors
 * that open as it comes. Measured like the rest of the port, from the berth,
 * with +z the way the ship comes in. It stands between the slow lane and the
 * apron, so it can be no wider than this below the height of the traffic.
 */
export const BAY = { mouth: 112, end: -52, inside: 14.6, outside: 15.6, floor: -3.86, foot: -9, roof: 24 } as const
/** The wall repeats at this length, with a rib between. */
export const STEP = 16.4
export const RIBS: readonly number[] = Array.from({ length: 9 }, (_, i) => BAY.end + STEP * (i + 1))

/** Metres left to the berth when the doors start to open, and when they stand open. */
const OPENING = [620, 330] as const
/** On the way out they are opening as the ship is let go, and are up long before it is there. */
const LEAVING_MS = 2600

/** How far open the doors are, 0 to 1. `past` is metres past the berth. */
export function doorsOpen(arriving: boolean, past: number, elapsedMs: number, calm: boolean): number {
  if (calm) return 1
  if (arriving) return smooth(-OPENING[0], -OPENING[1], past)
  return Math.max(smooth(0, LEAVING_MS, elapsedMs), smooth(0, 50, past))
}

export interface Bay {
  model: Group
  /** 0 shut, 1 open. */
  setDoors(open: number): void
  /** What is behind the doors: most of a port, and nothing to see of it from outside with them shut. */
  readonly inside: Group
}

const HIGH = BAY.roof - BAY.floor
const LEAF = HIGH / 2

/** Each port keeps the ship its own berth, 2 to 19. */
const berthOf = (name: string): number => 2 + ([...name].reduce((sum, letter) => sum * 7 + letter.charCodeAt(0), 0) % 18)

/**
 * Whether a vehicle has driven into the bay ahead of the ship, and so is out of
 * sight. Journeys begun before there was a bay can have traffic that runs on
 * down the port's slip, through where its end wall now stands.
 */
export function goneInside(route: FlightRoute, v: Pick<TrafficVehicle, 'distance' | 'lateral' | 'length' | 'opposing'>): boolean {
  const past = v.distance - route.length
  return !v.opposing && past - v.length / 2 > -BAY.mouth && Math.abs(v.lateral - laneCentre(route.road, route.road.slip)) < BAY.inside
}

export function buildBay(kit: Kit, name: string, style: PlanetStyle, look: BayLook, arriving: boolean): Bay {
  const model = new Group()
  const inside = new Group()
  model.add(inside)
  const shed = new Group()
  const parts = new Group()
  const long = BAY.mouth - BAY.end
  const middle = (BAY.mouth + BAY.end) / 2
  const shell = kit.paint(look.shell, true)
  const rib = kit.paint(look.rib, true)
  const trim = kit.light(look.trim ?? style.rim, true)
  const white = kit.light('#fff7e0', true)
  const dark = kit.paint('#111827', true)

  // The shell, seen from the road.
  for (const side of [-1, 1]) {
    kit.add(shed, kit.box, shell, [side * (BAY.outside - 0.4), (BAY.roof + BAY.foot) / 2, middle], [0.8, BAY.roof - BAY.foot, long])
    for (const z of RIBS) kit.add(shed, kit.box, rib, [side * (BAY.outside - 0.1), (BAY.roof + BAY.foot) / 2, z], [0.3, BAY.roof - BAY.foot, 1.6])
    kit.add(shed, kit.box, trim, [side * (BAY.outside + 0.02), 13, middle], [0.12, 0.7, long])
  }
  if (!look.open) {
    kit.add(shed, kit.box, shell, [0, BAY.roof + 1, middle], [BAY.outside * 2, 1.4, long])
    for (const z of RIBS) kit.add(shed, kit.box, rib, [0, BAY.roof + 2, z], [BAY.outside * 2, 0.8, 1.6])
  }
  kit.add(shed, kit.box, shell, [0, (BAY.roof + BAY.foot) / 2, BAY.end - 1], [BAY.outside * 2, BAY.roof - BAY.foot, 1.6])

  // Inside: ribs up the walls and across, a gallery down each side, and light.
  for (const z of RIBS) {
    for (const side of [-1, 1]) {
      kit.add(parts, kit.box, rib, [side * (BAY.inside - 0.5), HIGH / 2 + BAY.floor, z], [1, HIGH, 1.2])
      kit.add(parts, kit.box, trim, [side * (BAY.inside - 1.05), 2.2, z], [0.12, 7, 0.4])
      kit.add(parts, kit.box, rib, [side * 11.6, 20.4, z], [0.9, 8.6, 1]).rotation.z = side * 0.86
    }
    kit.add(parts, kit.box, rib, [0, 22.4, z], [BAY.inside * 2, 1.3, 1.2])
    if (!look.open || Math.round(z / STEP) % 2 === 0) {
      for (const x of [-5.5, 5.5]) {
        kit.add(parts, kit.box, dark, [x, 21.7, z - STEP / 2], [2.2, 0.7, 10])
        kit.add(parts, kit.box, white, [x, 21.3, z - STEP / 2], [1.5, 0.2, 9.4])
      }
    }
  }
  const random = sequence(name.length * 13 + name.charCodeAt(0))
  for (const side of [-1, 1]) {
    kit.add(parts, kit.box, rib, [side * 13.85, 7.4, middle], [1.5, 0.4, long - 2])
    kit.add(parts, kit.box, trim, [side * 13.04, 7.4, middle], [0.1, 0.34, long - 2])
    kit.add(parts, kit.box, rib, [side * 13.1, 9.1, middle], [0.12, 0.14, long - 2])
    for (let z = BAY.end + 4; z < BAY.mouth - 2; z += 4.1) kit.add(parts, kit.box, rib, [side * 13.1, 8.3, z], [0.12, 1.5, 0.12])
    // Whoever is on shift, which is what shows how big it all is.
    for (let i = 0; i < 6; i++) crew(kit, parts, side * 13.8, 7.6, BAY.end + 8 + (i + random() * 0.8) * 26, i % 3 === 0 ? '#f8fafc' : '#f97316')
  }
  look.dress?.(kit, parts, style)
  inside.add(kit.bake(parts))

  // Its painted faces, with the light of the lamps already on them.
  const face = (parent: Group, map: Texture, w: number, h: number, repeat = 1): Mesh => {
    const sheet = kit.own(new PlaneGeometry(w, h))
    if (repeat !== 1) {
      map.wrapS = RepeatWrapping
      const uv = sheet.getAttribute('uv')
      for (let i = 0; i < uv.count; i++) uv.setX(i, uv.getX(i) * repeat)
    }
    const mesh = new Mesh(sheet, kit.own(new MeshBasicMaterial({ map, fog: false })))
    parent.add(mesh)
    return mesh
  }
  const steps = long / STEP
  const panels = paintWall(kit, look, trim.color.getStyle())
  for (const side of [-1, 1]) {
    const wall = face(inside, panels, long, HIGH, steps)
    wall.position.set(side * BAY.inside, BAY.floor + HIGH / 2, middle)
    wall.rotation.y = (-side * Math.PI) / 2
  }
  const floor = face(inside, paintFloor(kit, look, trim.color.getStyle(), arriving), long, BAY.inside * 2, steps)
  floor.position.set(0, BAY.floor, middle)
  floor.rotation.set(-Math.PI / 2, 0, Math.PI / 2)
  if (!look.open) {
    const ceiling = face(inside, paintCeiling(kit, look), long, BAY.inside * 2, steps)
    ceiling.position.set(0, BAY.roof - 0.2, middle)
    ceiling.rotation.set(Math.PI / 2, 0, Math.PI / 2)
  }
  const back = face(inside, paintEnd(kit, look, name, trim.color.getStyle()), BAY.inside * 2, HIGH)
  back.position.set(0, BAY.floor + HIGH / 2, BAY.end + 0.2)

  // The front: a gatehouse over the mouth, which the upper door goes up into.
  kit.add(shed, kit.box, shell, [0, 34.4, BAY.mouth + 1.6], [44, 19, 1.4])
  kit.add(shed, kit.box, shell, [0, 34.4, BAY.mouth - 2.4], [44, 19, 1.4])
  kit.add(shed, kit.box, rib, [0, 44.4, BAY.mouth - 0.4], [46, 1.6, 7])
  for (const side of [-1, 1]) {
    kit.add(shed, kit.box, shell, [side * 21.4, 34.4, BAY.mouth - 0.4], [1.2, 19, 5])
    kit.add(shed, kit.box, rib, [side * (BAY.outside - 0.6), 8, BAY.mouth + 0.6], [1.2, 34, 3.4])
    kit.add(shed, kit.box, trim, [side * (BAY.inside - 0.1), 10, BAY.mouth + 2.4], [0.5, 28, 0.3])
    kit.add(shed, kit.box, white, [side * 18.4, 26.4, BAY.mouth + 3], [4, 1, 1.6])
    kit.add(shed, kit.box, rib, [side * 18.6, 24.9, BAY.mouth - 0.4], [5.4, 0.6, 5])
  }
  kit.add(shed, kit.box, trim, [0, 24.6, BAY.mouth + 2.4], [BAY.inside * 2, 0.7, 0.3])
  model.add(kit.bake(shed))
  const board = face(model, paintName(kit, name, trim.color.getStyle()), 38, 9.5)
  board.position.set(0, 36, BAY.mouth + 2.4)

  // Two leaves: one goes up behind the name, the other down under the road.
  const leaves = [1, 0].map((upper) => {
    const map = paintDoor(kit, look, trim.color.getStyle(), upper === 1)
    const leaf = new Group()
    for (const [z, turn] of [[0.5, 0], [-0.5, Math.PI]]) {
      const side = face(leaf, map, BAY.inside * 2, LEAF)
      side.position.z = z
      side.rotation.y = turn
    }
    model.add(leaf)
    return leaf
  })
  // Turned about for a ship that is leaving, so that its mouth is ahead.
  if (!arriving) model.rotation.y = Math.PI

  const setDoors = (open: number) => {
    leaves[0].position.set(0, BAY.roof - LEAF / 2 + open * (LEAF + 0.6), BAY.mouth)
    leaves[1].position.set(0, BAY.floor + LEAF / 2 - open * (LEAF + 0.6), BAY.mouth)
    leaves[1].visible = open < 1
  }
  setDoors(0)
  return { model, inside, setDoors }
}

/** Someone standing about, in a coat that can be seen. */
function crew(kit: Kit, parts: Group, x: number, y: number, z: number, coat: string): void {
  kit.add(parts, kit.box, kit.paint('#1f2937', true), [x, y + 0.45, z], [0.45, 0.9, 0.5])
  kit.add(parts, kit.box, kit.light(coat, true), [x, y + 1.25, z], [0.55, 0.75, 0.75])
  kit.add(parts, kit.bead, kit.paint('#e8c39e', true), [x, y + 1.85, z], [0.26, 0.28, 0.26])
}

type Pen = CanvasRenderingContext2D

function glow(g: Pen, x: number, y: number, radius: number, color: string, alpha: number): void {
  const fade = g.createRadialGradient(x, y, 0, x, y, radius)
  fade.addColorStop(0, color)
  fade.addColorStop(1, 'rgba(0,0,0,0)')
  g.globalAlpha = alpha
  g.fillStyle = fade
  g.fillRect(x - radius, y - radius, radius * 2, radius * 2)
  g.globalAlpha = 1
}

function shade(g: Pen, x: number, y: number, w: number, h: number, alpha: number): void {
  g.globalAlpha = alpha
  g.fillStyle = '#000000'
  g.fillRect(x, y, w, h)
  g.globalAlpha = 1
}

/** One step of wall, floor to roof: panels, a band in the port's colour, vents, and light from above. */
function paintWall(kit: Kit, look: BayLook, trim: string): Texture {
  return kit.draw(256, 512, (g) => {
    const random = sequence(look.wall.length + parseInt(look.wall.slice(1), 16))
    const across = [0, 86, 170, 256]
    const down = [0, 96, 190, 300, 372, 440, 512]
    g.fillStyle = look.wall
    g.fillRect(0, 0, 256, 512)
    for (let r = 0; r < 6; r++) {
      if (look.bands) {
        g.fillStyle = look.bands[r % look.bands.length]
        g.fillRect(0, down[r], 256, down[r + 1] - down[r])
      }
      for (let c = 0; c < 3; c++) {
        const [x, y, w, h] = [across[c], down[r], across[c + 1] - across[c], down[r + 1] - down[r]]
        shade(g, x, y, w, h, random() * 0.16)
        g.globalAlpha = 0.16
        g.fillStyle = '#ffffff'
        g.fillRect(x + 2, y + 2, w - 4, 2)
        shade(g, x, y + h - 3, w, 3, 0.45)
        shade(g, x + w - 3, y, 3, h, 0.4)
      }
    }
    // The band, with a paler line under it.
    g.fillStyle = trim
    g.fillRect(0, 312, 256, 30)
    g.globalAlpha = 0.5
    g.fillRect(0, 348, 256, 5)
    g.globalAlpha = 1
    // Louvres, a door for people and a locker or two.
    for (let y = 212; y < 282; y += 10) shade(g, 100, y, 56, 5, 0.5)
    shade(g, 18, 402, 40, 96, 0.55)
    g.fillStyle = '#fde68a'
    g.fillRect(24, 412, 28, 16)
    g.fillStyle = '#0f172a'
    g.fillRect(186, 420, 52, 60)
    g.fillStyle = trim
    g.fillRect(194, 430, 14, 6)
    g.fillStyle = '#f87171'
    g.fillRect(214, 430, 8, 6)
    // Black and yellow along the foot.
    for (let x = -16; x < 272; x += 32) {
      g.fillStyle = '#facc15'
      g.beginPath()
      g.moveTo(x, 512)
      g.lineTo(x + 16, 512)
      g.lineTo(x + 28, 500)
      g.lineTo(x + 12, 500)
      g.fill()
    }
    // Lamplight: bright under the roof, a pool between the ribs, dim behind the gallery.
    const fall = g.createLinearGradient(0, 0, 0, 512)
    fall.addColorStop(0, 'rgba(2,6,23,0.5)')
    fall.addColorStop(0.16, 'rgba(2,6,23,0.05)')
    fall.addColorStop(0.55, 'rgba(2,6,23,0.16)')
    fall.addColorStop(0.62, 'rgba(2,6,23,0.46)')
    fall.addColorStop(1, 'rgba(2,6,23,0.26)')
    g.fillStyle = fall
    g.fillRect(0, 0, 256, 512)
    glow(g, 128, 110, 150, '#fff3cf', 0.34)
    glow(g, 128, 512, 150, trim, 0.3)
    for (const x of [0, 226]) shade(g, x, 0, 30, 512, 0.22)
  })
}

/** One step of floor. Its left edge, as drawn, is the wall on the ship's own left. */
function paintFloor(kit: Kit, look: BayLook, trim: string, arriving: boolean): Texture {
  return kit.draw(256, 512, (g) => {
    g.fillStyle = look.floor ?? '#334155'
    g.fillRect(0, 0, 256, 512)
    const random = sequence(77)
    for (let y = 0; y < 512; y += 64) {
      for (let x = 0; x < 256; x += 128) {
        shade(g, x, y, 128, 64, random() * 0.18)
        shade(g, x, y, 128, 2, 0.4)
        shade(g, x, y, 2, 64, 0.4)
      }
    }
    // The lamps, as a polished floor gives them back.
    for (const y of [160, 352]) {
      glow(g, 128, y, 120, '#fff3cf', 0.5)
      g.globalAlpha = 0.28
      g.fillStyle = '#fff7e0'
      g.fillRect(46, y - 12, 164, 24)
      g.globalAlpha = 1
    }
    // Arrows the way the ship is going, and lines to keep between.
    g.fillStyle = '#facc15'
    g.fillRect(0, 74, 256, 7)
    g.fillRect(0, 431, 256, 7)
    g.fillStyle = trim
    g.globalAlpha = 0.85
    for (const x of [70, 110]) {
      g.beginPath()
      const at = (along: number, y: number) => g.lineTo(arriving ? 256 - x - along : x + along, y)
      at(0, 256)
      at(52, 204)
      at(74, 204)
      at(22, 256)
      at(74, 308)
      at(52, 308)
      g.fill()
    }
    g.globalAlpha = 1
    for (let x = 0; x < 256; x += 32) {
      g.fillStyle = '#facc15'
      g.fillRect(x, 0, 16, 14)
      g.fillRect(x, 498, 16, 14)
    }
    shade(g, 0, 0, 256, 60, 0.3)
    shade(g, 0, 452, 256, 60, 0.3)
  })
}

function paintCeiling(kit: Kit, look: BayLook): Texture {
  return kit.draw(128, 256, (g) => {
    g.fillStyle = look.shell
    g.fillRect(0, 0, 128, 256)
    shade(g, 0, 0, 128, 256, 0.55)
    for (let y = 0; y < 256; y += 32) shade(g, 0, y, 128, 3, 0.5)
    for (const y of [80, 176]) glow(g, 64, y, 60, '#fff3cf', 0.4)
  })
}

/** What the ship comes to a stop in front of: the port's name over a great ring, and the berth's number. */
function paintEnd(kit: Kit, look: BayLook, name: string, trim: string): Texture {
  return kit.draw(512, 512, (g) => {
    g.fillStyle = look.wall
    g.fillRect(0, 0, 512, 512)
    for (let x = 0; x < 512; x += 64) shade(g, x, 0, 3, 512, 0.35)
    for (let y = 0; y < 512; y += 64) shade(g, 0, y, 512, 3, 0.35)
    const fall = g.createLinearGradient(0, 0, 0, 512)
    fall.addColorStop(0, 'rgba(2,6,23,0.6)')
    fall.addColorStop(0.3, 'rgba(2,6,23,0.2)')
    fall.addColorStop(1, 'rgba(2,6,23,0.6)')
    g.fillStyle = fall
    g.fillRect(0, 0, 512, 512)
    glow(g, 256, 200, 260, '#fff3cf', 0.35)
    // A freight door, shut, in the middle of it.
    g.fillStyle = '#0b1220'
    g.fillRect(112, 236, 288, 276)
    g.fillStyle = '#2b3648'
    g.fillRect(124, 248, 264, 264)
    for (let y = 262; y < 512; y += 26) shade(g, 124, y, 264, 5, 0.45)
    shade(g, 253, 248, 6, 264, 0.6)
    g.strokeStyle = trim
    g.lineWidth = 6
    g.strokeRect(112, 236, 288, 290)
    g.textAlign = 'center'
    g.fillStyle = '#f8fafc'
    g.font = '800 104px system-ui, sans-serif'
    g.fillText(String(berthOf(name)).padStart(2, '0'), 256, 398)
    g.font = '700 30px system-ui, sans-serif'
    g.fillText('BERTH', 256, 306)
    // The name, on a lit board.
    g.fillStyle = '#060b18'
    g.fillRect(56, 128, 400, 76)
    g.strokeRect(56, 128, 400, 76)
    g.fillStyle = trim
    g.font = '800 48px system-ui, sans-serif'
    g.fillText(name.toUpperCase(), 256, 183, 372)
    for (const x of [24, 424]) {
      for (let y = 270; y < 470; y += 40) {
        g.fillStyle = (x + y) % 3 === 0 ? '#fde68a' : '#1e293b'
        g.fillRect(x, y, 64, 20)
      }
    }
  })
}

function paintName(kit: Kit, name: string, trim: string): Texture {
  return kit.draw(1024, 256, (g) => {
    g.fillStyle = '#060b18'
    g.fillRect(0, 0, 1024, 256)
    g.strokeStyle = trim
    g.lineWidth = 12
    g.strokeRect(10, 10, 1004, 236)
    g.textAlign = 'center'
    g.fillStyle = trim
    g.font = '800 132px system-ui, sans-serif'
    g.fillText(name.toUpperCase(), 512, 150, 940)
    g.fillStyle = '#e2e8f0'
    g.font = '600 48px system-ui, sans-serif'
    g.fillText('DOCKING BAY', 512, 218)
  })
}

/** One leaf of the doors. The two meet in a black and yellow edge. */
function paintDoor(kit: Kit, look: BayLook, trim: string, upper: boolean): Texture {
  return kit.draw(512, 256, (g) => {
    g.fillStyle = look.door ?? look.rib
    g.fillRect(0, 0, 512, 256)
    for (let x = 0; x < 512; x += 64) {
      shade(g, x, 0, 6, 256, 0.45)
      g.globalAlpha = 0.14
      g.fillStyle = '#ffffff'
      g.fillRect(x + 6, 0, 4, 256)
      g.globalAlpha = 1
    }
    const seam = upper ? 226 : 0
    g.fillStyle = '#111827'
    g.fillRect(0, seam, 512, 30)
    g.fillStyle = '#facc15'
    for (let x = -30; x < 540; x += 60) {
      g.beginPath()
      g.moveTo(x, seam + 30)
      g.lineTo(x + 30, seam + 30)
      g.lineTo(x + 60, seam)
      g.lineTo(x + 30, seam)
      g.fill()
    }
    // Half of the port's ring on each, whole when they are shut.
    g.strokeStyle = trim
    g.lineWidth = 16
    g.beginPath()
    g.arc(256, upper ? 256 : 0, 150, 0, Math.PI * 2)
    g.stroke()
    g.fillStyle = trim
    g.fillRect(20, upper ? 20 : 226, 472, 10)
  })
}
