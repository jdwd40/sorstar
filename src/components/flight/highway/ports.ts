import {
  AdditiveBlending,
  BackSide,
  Color,
  DoubleSide,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  RingGeometry,
  ShaderMaterial,
  SphereGeometry,
  TorusGeometry,
  type Texture,
} from 'three'
import type { Planet } from '../../../types/game'
import { planetStyle, type PlanetStyle } from '../../ui/planetStyle'
import { sequence, type Kit } from './kit'

/**
 * A port and the world it orbits, with the berth at the origin and the station
 * beyond it, towards -z: the way an arriving ship faces. A ship leaving sees
 * the same port turned about.
 *
 * The berth is a slip off the right of a highway that carries on past it, so
 * nothing may stand to the left of the slip where the through lanes and the
 * oncoming road run, nor on the apron to its right where others queue.
 * `verify-highway` flies all of those ways through it.
 */
export interface Port {
  model: Group
  /** What drifts past beside the road near this port. */
  scatter: 'farm' | 'rock'
}

/** Where a world hangs: across, up, and beyond the berth, with its radius. */
interface Sky {
  arriving: readonly [number, number, number, number]
  leaving: readonly [number, number, number, number]
}

const FARM_SKY: Sky = {
  // A broad green horizon under the farms.
  arriving: [2600, -4700, -9500, 5600],
  leaving: [-6200, -2600, 6500, 3600],
}
const ORE_SKY: Sky = {
  // A small dark world high on the left, its ring across the lanes.
  arriving: [-2500, 1500, -9000, 1900],
  leaving: [5200, 900, 7000, 1700],
}

export function buildPort(kit: Kit, planet: Planet, arriving: boolean): Port {
  const style = planetStyle(planet)
  const ore = style.texture === 'rock' || style.texture === 'crater' || style.texture === 'pipes'
  const model = new Group()

  const station = new Group()
  buildBerth(kit, station, style)
  if (ore) buildOreDocks(kit, station, style)
  else buildFarms(kit, station, style)
  // Turned end for end, not around: the through lanes stay on the left. Every
  // part is the same shape back to front.
  if (!arriving) for (const part of station.children) part.position.z *= -1
  model.add(kit.bake(station))

  const [x, y, z, radius] = (ore ? ORE_SKY : FARM_SKY)[arriving ? 'arriving' : 'leaving']
  const world = buildWorld(kit, style, radius)
  // Leaving, "beyond the berth" is behind the ship; these are given ahead of it.
  world.position.set(x, y, arriving ? z : -z)
  model.add(world)
  return { model, scatter: ore ? 'rock' : 'farm' }
}

/** The docking cradle: an open-topped slip with lights that run in to the berth. */
function buildBerth(kit: Kit, station: Group, style: PlanetStyle): void {
  const steel = kit.paint('#475569', true)
  const lamp = kit.light(style.rim, true)
  kit.add(station, kit.box, steel, [0, -8, 0], [33, 2, 110])
  for (const side of [-1, 1]) {
    kit.add(station, kit.box, steel, [side * 16.2, -3.5, 0], [1.6, 8, 90])
    for (let z = -40; z <= 40; z += 16) kit.add(station, kit.box, lamp, [side * 15.2, -0.6, z], [0.5, 0.8, 5])
    // Lead-in lights, set in the edge of the lane.
    for (let z = 80; z <= 400; z += 40) kit.add(station, kit.box, lamp, [side * 15, -3.7, z], [1.2, 0.5, 6])
  }
  // The arch the ship stops short of, and the hall behind it.
  for (const side of [-1, 1]) kit.add(station, kit.box, steel, [side * 16, 11, -70], [2, 42, 6])
  kit.add(station, kit.box, steel, [0, 34, -70], [34, 5, 6])
  kit.add(station, kit.box, lamp, [0, 31, -66.8], [30, 1, 0.6])
  kit.add(station, kit.box, kit.paint('#1e293b', true), [44, 10, -130], [116, 64, 80])
  for (let x = 34; x <= 94; x += 15) kit.add(station, kit.box, lamp, [x, 26, -89.6], [7, 3, 0.6])
  // Its doors: ribbed, with a lit frame.
  kit.add(station, kit.box, lamp, [0, 6, -89.8], [27, 25, 0.6])
  kit.add(station, kit.box, steel, [0, 6, -89.4], [25, 23, 0.8])
  for (let y = -3; y <= 15; y += 4.5) kit.add(station, kit.box, kit.paint('#1e293b', true), [0, y, -88.9], [23, 1, 0.6])
}

/** Eden: a great wheel of greenhouses above the port, and sunlit fields down both sides of the approach. */
function buildFarms(kit: Kit, station: Group, style: PlanetStyle): void {
  const frame = kit.paint('#e2e8f0', true)
  const leaf = kit.light(style.core, true)
  const bright = kit.light(style.rim, true)
  kit.add(station, kit.own(new TorusGeometry(150, 9, 8, 48)), frame, [40, 205, -200], [1, 1, 1])
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2
    kit.add(station, kit.ball, i % 2 ? leaf : bright, [40 + Math.cos(a) * 150, 205 + Math.sin(a) * 150, -200], [22, 22, 22])
  }
  for (const a of [0, Math.PI / 3, (2 * Math.PI) / 3]) {
    kit.add(station, kit.box, frame, [40, 205, -200], [300, 4, 4]).rotation.z = a
  }
  // Greenhouses beyond the apron.
  for (let i = 0; i < 8; i++) {
    const z = -60 + i * 26
    kit.add(station, kit.box, frame, [64, -3, z], [24, 6, 23])
    kit.add(station, kit.ball, i % 2 ? leaf : bright, [64, 0, z], [10.5, 11, 10.5])
  }
  for (const side of [-1, 1]) {
    for (let i = 0; i < 6; i++) {
      const x = side * (side < 0 ? 330 : 215) + side * (i % 2) * 150
      const y = -40 + (i % 3) * 26
      const z = 120 + i * 230
      kit.add(station, kit.box, frame, [x, y, z], [130, 5, 190])
      for (const row of [-42, -14, 14, 42]) kit.add(station, kit.box, row > 0 ? bright : leaf, [x + row, y + 5, z], [18, 7, 170])
    }
  }
}

/** Ironreach: ring docks the whole highway runs through, and ore gantries with amber lamps. */
function buildOreDocks(kit: Kit, station: Group, style: PlanetStyle): void {
  const iron = kit.paint(style.shade, true)
  const rust = kit.paint(style.core, true)
  const lamp = kit.light(style.rim, true)
  for (const [radius, z] of [[128, -190], [262, -270], [330, -350]] as const) {
    kit.add(station, kit.own(new TorusGeometry(radius, 7, 6, 40)), rust, [0, 20, z], [1, 1, 1])
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2
      kit.add(station, kit.box, lamp, [Math.cos(a) * radius, 20 + Math.sin(a) * radius, z + 9], [9, 9, 3])
    }
  }
  const random = sequence(7)
  // Hoppers heaped with ore beyond the apron.
  for (let i = 0; i < 8; i++) {
    const z = -60 + i * 26
    kit.add(station, kit.box, rust, [64, -2, z], [22, 10, 22])
    const heap = kit.add(station, kit.rock, iron, [64, 4, z], [11, 10, 11])
    heap.rotation.y = random() * 3
    kit.add(station, kit.box, lamp, [52.6, 1, z], [0.8, 2, 8])
  }
  for (const side of [-1, 1]) {
    for (let i = 0; i < 6; i++) {
      const x = side * (side < 0 ? 275 : 215)
      const z = 110 + i * 210
      const tall = 90 + random() * 70
      // A tower, a jib over the ore, a lamp at each end and the ore itself.
      for (const leg of [-9, 9]) kit.add(station, kit.box, iron, [x + leg, tall / 2 - 40, z], [4, tall, 4])
      for (let y = -30; y < tall - 50; y += 22) kit.add(station, kit.box, iron, [x, y, z], [20, 2.5, 3])
      kit.add(station, kit.box, rust, [x + side * 38, tall - 40, z], [120, 5, 6])
      kit.add(station, kit.box, lamp, [x - side * 20, tall - 45, z], [5, 5, 5])
      kit.add(station, kit.box, lamp, [x + side * 96, tall - 45, z], [5, 5, 5])
      const ore = kit.add(station, kit.rock, iron, [x + side * 80, tall - 110, z], [30, 24, 34])
      ore.rotation.set(random() * 3, random() * 3, 0)
    }
  }
}

function buildWorld(kit: Kit, style: PlanetStyle, radius: number): Group {
  const world = new Group()
  const surface = kit.own(new MeshLambertMaterial({ map: surfaceOf(kit, style), fog: false }))
  const globe = new Mesh(kit.own(new SphereGeometry(radius, 64, 40)), surface)
  globe.rotation.y = 1.1
  world.add(globe)

  // The rim of air, brightest at the edge.
  const air = kit.own(
    new ShaderMaterial({
      uniforms: { tone: { value: new Color(style.rim) } },
      vertexShader: `
        varying vec3 vNormal; varying vec3 vEye;
        void main() {
          vec4 p = modelViewMatrix * vec4(position, 1.0);
          vNormal = normalize(normalMatrix * normal); vEye = normalize(p.xyz);
          gl_Position = projectionMatrix * p;
        }`,
      fragmentShader: `
        uniform vec3 tone; varying vec3 vNormal; varying vec3 vEye;
        void main() {
          float edge = clamp(dot(vNormal, vEye) * 2.6, 0.0, 1.0);
          gl_FragColor = vec4(tone, edge * edge * 0.55);
        }`,
      side: BackSide,
      transparent: true,
      blending: AdditiveBlending,
      depthWrite: false,
    }),
  )
  const halo = new Mesh(globe.geometry, air)
  halo.scale.setScalar(1.07)
  world.add(halo)

  if (style.ring) {
    const bands = kit.draw(256, 1, (g) => {
      const random = sequence(31)
      for (let x = 0; x < 256; x++) {
        g.fillStyle = style.ring!
        g.globalAlpha = (0.25 + 0.7 * random()) * Math.sin((x / 255) * Math.PI) ** 0.4
        g.fillRect(x, 0, 1, 1)
      }
    })
    const disc = kit.own(new RingGeometry(radius * 1.45, radius * 2.35, 96, 1))
    // Across the ring rather than around it.
    const uv = disc.getAttribute('uv')
    for (let i = 0; i < uv.count; i++) uv.setXY(i, i < uv.count / 2 ? 0 : 1, 0.5)
    const ring = new Mesh(
      disc,
      kit.own(new MeshBasicMaterial({ map: bands, side: DoubleSide, transparent: true, depthWrite: false, fog: false })),
    )
    ring.rotation.set(-Math.PI / 2 + 0.32, ((style.ringTilt ?? 0) * Math.PI) / 90, 0)
    world.add(ring)
  }
  return world
}

/** A painted surface in the world's own colours. */
function surfaceOf(kit: Kit, style: PlanetStyle): Texture {
  return kit.draw(512, 256, (g) => {
    const random = sequence(style.core.length + parseInt(style.core.slice(1), 16))
    g.fillStyle = style.core
    g.fillRect(0, 0, 512, 256)
    const blot = (color: string, alpha: number, wide: number, tall: number) => {
      g.fillStyle = color
      g.globalAlpha = alpha
      const x = random() * 512
      const y = 20 + random() * 216
      const w = wide * (0.4 + random())
      const h = tall * (0.4 + random())
      // Drawn again a width over, so the seam does not show.
      for (const shift of [-512, 0, 512]) {
        g.beginPath()
        g.ellipse(x + shift, y, w, h, 0, 0, Math.PI * 2)
        g.fill()
      }
    }
    const rocky = style.texture !== 'cloud' && style.texture !== 'swirl'
    for (let i = 0; i < 46; i++) blot(style.shade, 0.45, rocky ? 26 : 52, rocky ? 18 : 20)
    for (let i = 0; i < 20; i++) blot(style.night, 0.3, 20, 12)
    for (let i = 0; i < 40; i++) blot(style.detail, rocky ? 0.14 : 0.32, rocky ? 5 : 60, rocky ? 4 : 5)
  })
}
