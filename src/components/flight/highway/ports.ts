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
  Vector3,
  type Texture,
} from 'three'
import type { Planet } from '../../../types/game'
import { planetStyle, type PlanetStyle } from '../../ui/planetStyle'
import { FINE, Girders, fineOf } from './girders'
import { sequence, type Kit } from './kit'
import { BAY, buildBay } from './bay'
import { CRANE, CRANES, PortLife } from './portLife'
import { keepLeftAcross, reshape } from './reshape'
import { worldLook } from './worlds'
import type { Scatter } from './worlds/look'

/**
 * A port and the world it orbits, with the berth at the origin and the station
 * beyond it, towards -z: the way an arriving ship faces. A ship leaving sees
 * the same port turned about.
 *
 * The berth is a slip off the right of a highway that carries on past it, so
 * nothing may stand to the left of the slip where the through lanes and the
 * oncoming road run, nor on the apron to its right where others queue.
 * `verify-highway` flies all of those ways through it. On a keep-left road the
 * whole port is its mirror image, fitted to the lanes there.
 */
export interface Port {
  model: Group
  /** The world itself, and where it hangs as seen from the berth. */
  world: Group
  hangs: Vector3
  /** What drifts past beside the road near this port. */
  scatter: Scatter
  /** What moves there. Its group is part of the model. */
  life: PortLife
}

/** `keepLeft` is the number of through lanes each way beside the port, on a keep-left road. */
export function buildPort(kit: Kit, planet: Planet, arriving: boolean, keepLeft?: number): Port {
  const style = planetStyle(planet)
  const look = worldLook(planet.id)
  const model = new Group()

  const station = new Group()
  buildLeadIn(kit, station, style)
  if (look.hall ?? true) buildHall(kit, station, style)
  buildYard(kit, station)
  buildTown(kit, station, style, planet.id.length * 7 + planet.name.length)
  look.build(kit, station, style)
  // Turned end for end, not around: the through lanes stay on the left. Every
  // part is the same shape back to front.
  if (!arriving) for (const part of station.children) part.position.z *= -1
  const fitted = (baked: Group) => (keepLeft ? reshape(baked, keepLeftAcross(keepLeft)) : baked)
  const fine = fitted(kit.bake(fineOf(station)))
  model.add(fitted(kit.bake(station)), fine)

  // The same on either side, so it needs no fitting to the road.
  const bay = buildBay(kit, planet.name, style, look.bay, arriving)
  model.add(bay.model)

  const life = new PortLife(kit, style.rim, keepLeft ? keepLeftAcross(keepLeft) : (x) => x, arriving ? 1 : -1, look.hall ?? true, bay, fine)
  model.add(life.group)

  const [x, y, z, radius] = look.sky[arriving ? 'arriving' : 'leaving']
  const world = buildWorld(kit, style, radius)
  // Leaving, "beyond the berth" is behind the ship; these are given ahead of it.
  return { model, world, hangs: new Vector3(keepLeft ? -x : x, y, arriving ? z : -z), scatter: look.scatter, life }
}

/** Lights that run in to the mouth of the bay, set in the edge of the lane. */
function buildLeadIn(kit: Kit, station: Group, style: PlanetStyle): void {
  const lamp = kit.light(style.rim, true)
  for (const side of [-1, 1]) {
    for (let z = BAY.mouth + 28; z <= 420; z += 40) kit.add(station, kit.box, lamp, [side * 15, -3.7, z], [1.2, 0.5, 6])
  }
}

/** The hall behind the bay, and the way through to it. */
function buildHall(kit: Kit, station: Group, style: PlanetStyle): void {
  const steel = kit.paint('#475569', true)
  const lamp = kit.light(style.rim, true)
  kit.add(station, kit.box, kit.paint('#1e293b', true), [44, 10, -130], [116, 64, 80])
  kit.add(station, kit.box, kit.paint('#273244', true), [0, 6, -72], [28, 30, 37])
  for (let x = 34; x <= 94; x += 15) kit.add(station, kit.box, lamp, [x, 26, -89.6], [7, 3, 0.6])
  // Offices over the hall, some of them still at work, and the plant on its roof.
  const window = kit.light('#fde68a', true)
  const dark = kit.light('#33415c', true)
  for (const y of [34, 18, 10, 2]) {
    for (let x = 22; x <= 98; x += 7.6) kit.add(station, kit.box, (x * 7 + y * 3) % 5 < 2 ? window : dark, [x, y, -89.7], [4.4, 2.2, 0.6])
  }
  kit.add(station, kit.box, steel, [44, 42.8, -130], [118, 1.6, 82])
  for (const [x, w] of [[2, 14], [36, 22], [78, 12]] as const) kit.add(station, kit.box, steel, [x, 47, -124], [w, 8, 26])
  // And what it is the top of: a body that narrows to a mast far below, with tanks round it.
  const under = new Girders(kit, station, [44, 0, -130], true, steel)
  under.drum([0, 0], -64, -22, 34, 52, kit.paint('#273244', true))
  under.drum([0, 0], -52, -48, 42, 43, lamp, true)
  for (const side of [-1, 1]) under.tank([side * 52, -44, 0], 10, 52, steel, true)
  under.tip([0, 0], -64, 34, 130)
}

/** The working side of the port, across the apron from the berth: the frames of its cranes, and the stack they feed. */
function buildYard(kit: Kit, station: Group): void {
  const frame = kit.paint('#7c8ba1', true)
  const lamp = kit.light('#fbbf24', true)
  const { near, far, beam } = CRANE
  for (const z of CRANES) {
    for (const x of [near, far]) {
      const leg = new Girders(kit, station, [x, 0, z], true, frame)
      leg.truss([0, -30, 0], [0, beam, 0], 9)
      leg.tip([0, 0], -30, 7, 44)
      kit.add(station, kit.box, frame, [x, 12, z], [1.8, 1.8, 16])
      kit.add(station, kit.box, lamp, [x, 2, z], [3, 1.2, 18.6])
    }
    for (const rail of [-5, 5]) kit.add(station, kit.box, frame, [(near + far) / 2, beam + 1, z + rail], [far - near + 22, 2.6, 1.6])
  }
  // A narrow deck for the carts, on trusses with nothing under them.
  kit.add(station, kit.box, kit.paint('#273244', true), [85, -4.4, 194], [17, 1.6, 236])
  const yard = new Girders(kit, station, [0, 0, 194], true, frame)
  for (const x of [near, 106]) yard.truss([x, -10, -118], [x, -10, 118], 8, undefined, 10)
  for (const z of [-116, 0, 116]) yard.truss([near, -10, z], [far, -10, z], 5)
  yard.box([106, -5.4, 0], [11, 1, 226])
  const tones = ['#0e7490', '#b45309', '#475569', '#4d7c0f'].map((tone) => kit.paint(tone, true))
  const random = sequence(23)
  for (let i = 0; i < 9; i++) {
    const high = 1 + Math.floor(random() * 3)
    for (let k = 0; k < high; k++) kit.add(station, kit.box, tones[Math.floor(random() * 4)], [106, -1.4 + k * 7.2, 100 + i * 23.5], [9, 7, 20])
  }
}

/** More of it beyond the port, low against the sky: dark stations hanging at every height, with a few floors lit. */
function buildTown(kit: Kit, station: Group, style: PlanetStyle, seed: number): void {
  const random = sequence(seed)
  const walls = [kit.light('#1b3048', true), kit.light('#243d58', true)]
  const floors = [kit.light('#a98f4d', true), kit.light('#4a5f86', true), kit.light(style.rim, true)]
  for (let i = 0; i < 26; i++) {
    const right = i % 2 === 0
    const x = right ? 190 + random() * 720 : -330 - random() * 760
    const z = -420 - random() * 520
    const wide = 26 + random() * 44
    const top = 24 + random() * random() * 150
    const wall = walls[i % 4 === 0 ? 1 : 0]
    const foot = -26 - (i % 5) * 9
    const body = new Girders(kit, station, [x, 0, z], true)
    body.drum([0, 0], foot, top, wide * 0.62, wide * 0.62, wall)
    body.drum([0, 0], foot - wide * 1.1, foot, wide * 0.1, wide * 0.62, wall, true).name = FINE
    body.box([0, (foot + top) / 2 - wide * 0.7, 0], [2, top - foot + wide * 2.6, 2], wall)
    if (i % 6 === 0) body.ring([0, top * 0.5, 0], wide * 1.15, wide * 0.1, wall)
    const lit = 2 + Math.floor(random() * 3)
    for (let k = 0; k < lit; k++) {
      const share = 0.3 + random() * 0.6
      kit.add(station, kit.box, floors[random() < 0.12 ? 2 : k % 2], [x + (random() - 0.5) * wide * (1 - share), top * (0.15 + random() * 0.8), z], [wide * share, 1.8, wide * 1.2])
    }
  }
}

function buildWorld(kit: Kit, style: PlanetStyle, radius: number): Group {
  const world = new Group()
  const surface = kit.own(
    new MeshLambertMaterial({ map: surfaceOf(kit, style), emissive: '#ffffff', emissiveMap: citiesOf(kit, style), fog: false }),
  )
  const globe = new Mesh(kit.own(new SphereGeometry(radius, 52, 32)), surface)
  globe.rotation.y = TURNED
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
  // It fades to nothing before its outline, so nobody can count its sides.
  const halo = new Mesh(kit.own(new SphereGeometry(radius, 32, 20)), air)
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

/** The way round a globe is turned, and where the sun is: which half of it is in the dark. */
const TURNED = 1.1
const SUNWARD = new Vector3(-0.7, 0.6, 0.55).normalize()

/** The lights of towns, on the night side only. Black everywhere else, which adds nothing. */
function citiesOf(kit: Kit, style: PlanetStyle): Texture {
  return kit.draw(512, 256, (g) => {
    g.fillStyle = '#000000'
    g.fillRect(0, 0, 512, 256)
    const random = sequence(style.rim.length * 31 + parseInt(style.rim.slice(1), 16))
    const up = new Vector3(0, 1, 0)
    const out = new Vector3()
    for (let i = 0; i < 90; i++) {
      const [u, v] = [random(), 0.16 + random() * 0.68]
      const [round, down] = [u * Math.PI * 2, v * Math.PI]
      out.set(-Math.cos(round) * Math.sin(down), Math.cos(down), Math.sin(round) * Math.sin(down)).applyAxisAngle(up, TURNED)
      const dark = Math.min(1, Math.max(0, -out.dot(SUNWARD) * 3))
      const sprawl = 2 + random() * 6
      g.fillStyle = random() < 0.25 ? style.rim : '#fcd38a'
      for (let k = 0; k < 14; k++) {
        g.globalAlpha = dark * (0.25 + random() * 0.6)
        const far = random() * random() * sprawl
        const turn = random() * Math.PI * 2
        g.fillRect(u * 512 + Math.cos(turn) * far * 1.6, v * 256 + Math.sin(turn) * far, 1, 1)
      }
    }
  })
}

/** A painted surface in the world's own colours: its broad patches, then finer ones laid over them. */
function surfaceOf(kit: Kit, style: PlanetStyle): Texture {
  return kit.draw(1024, 512, (g) => {
    g.scale(2, 2)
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
    if (!rocky) {
      // Long streaks of cloud, thin enough to see the bands through.
      for (let i = 0; i < 70; i++) blot(i % 3 ? style.detail : style.shade, 0.16, 46, 1.4)
      return
    }
    // Craters: a dark floor and a rim that catches the light on the sunny side.
    for (let i = 0; i < 90; i++) {
      const x = random() * 512
      const y = 24 + random() * 208
      const r = 1 + random() * random() * 7
      for (const shift of [-512, 0, 512]) {
        g.globalAlpha = 0.34
        g.fillStyle = style.night
        g.beginPath()
        g.ellipse(x + shift, y, r * 1.2, r, 0, 0, Math.PI * 2)
        g.fill()
        g.globalAlpha = 0.3
        g.strokeStyle = style.detail
        g.lineWidth = Math.max(0.5, r * 0.16)
        g.beginPath()
        g.ellipse(x + shift, y, r * 1.2, r, 0, Math.PI * 0.1, Math.PI * 0.95)
        g.stroke()
      }
    }
    for (let i = 0; i < 160; i++) blot(i % 2 ? style.detail : style.night, 0.12, 3, 2)
  })
}
