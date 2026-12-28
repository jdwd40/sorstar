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
import { sequence, type Kit } from './kit'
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
}

/** `keepLeft` is the number of through lanes each way beside the port, on a keep-left road. */
export function buildPort(kit: Kit, planet: Planet, arriving: boolean, keepLeft?: number): Port {
  const style = planetStyle(planet)
  const look = worldLook(planet.id)
  const model = new Group()

  const station = new Group()
  buildBerth(kit, station, style, look.hall ?? true)
  look.build(kit, station, style)
  // Turned end for end, not around: the through lanes stay on the left. Every
  // part is the same shape back to front.
  if (!arriving) for (const part of station.children) part.position.z *= -1
  const baked = kit.bake(station)
  model.add(keepLeft ? reshape(baked, keepLeftAcross(keepLeft)) : baked)

  const [x, y, z, radius] = look.sky[arriving ? 'arriving' : 'leaving']
  const world = buildWorld(kit, style, radius)
  // Leaving, "beyond the berth" is behind the ship; these are given ahead of it.
  return { model, world, hangs: new Vector3(keepLeft ? -x : x, y, arriving ? z : -z), scatter: look.scatter }
}

/** The docking cradle: an open-topped slip with lights that run in to the berth. */
function buildBerth(kit: Kit, station: Group, style: PlanetStyle, hall: boolean): void {
  const steel = kit.paint('#475569', true)
  const lamp = kit.light(style.rim, true)
  kit.add(station, kit.box, steel, [0, -8, 0], [33, 2, 110])
  for (const side of [-1, 1]) {
    kit.add(station, kit.box, steel, [side * 16.2, -3.5, 0], [1.6, 8, 90])
    for (let z = -40; z <= 40; z += 16) kit.add(station, kit.box, lamp, [side * 15.2, -0.6, z], [0.5, 0.8, 5])
    // Lead-in lights, set in the edge of the lane.
    for (let z = 80; z <= 400; z += 40) kit.add(station, kit.box, lamp, [side * 15, -3.7, z], [1.2, 0.5, 6])
  }
  if (!hall) return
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
