import { Group, Mesh, SphereGeometry } from 'three'
import { airRim, nightLit } from '../../globe'
import type { OrbitWorld } from '../../world'

const SUN = [-0.8, 0.35, 0.6] as const

/** A plain planet with air, town lights, a cloud layer and a satellite. For testing the viewer; not in the game. */
const sphere: OrbitWorld = {
  describe: 'A test planet with a satellite going round it.',
  framing: { fit: [15, 12], yaw: 0, pitch: 0.18 },
  sun: SUN,
  stillAt: 4,
  build({ kit, style, detail, paint }) {
    const fine = detail === 'full'
    const group = new Group()
    const ground = paint({
      width: 2048,
      color: true,
      glsl: /* glsl */ `
        vec4 paint(vec3 p) {
          float land = fbm(p * 1.8 + 3.0, 7);
          vec3 c = mix(vec3(0.01, 0.06, 0.12), vec3(0.03, 0.2, 0.06), smoothstep(0.0, 0.02, land));
          return vec4(mix(c, vec3(0.3, 0.28, 0.2), smoothstep(0.2, 0.4, land)), 1.0);
        }`,
    })
    const lights = paint({
      width: 2048,
      color: true,
      glsl: /* glsl */ `
        vec4 paint(vec3 p) {
          float land = smoothstep(0.0, 0.05, fbm(p * 1.8 + 3.0, 7));
          float towns = smoothstep(0.35, 0.6, noise(p * 40.0)) * smoothstep(0.0, 0.3, noise(p * 5.0));
          return vec4(vec3(1.0, 0.7, 0.35) * towns * land, 1.0);
        }`,
    })
    const cover = paint({
      width: 1024,
      glsl: /* glsl */ `
        vec4 paint(vec3 p) {
          return vec4(vec3(smoothstep(0.0, 0.35, fbm(p * vec3(2.0, 4.0, 2.0) + fbm(p * 3.0, 4), 6))), 1.0);
        }`,
    })
    const ball = kit.own(new SphereGeometry(10, fine ? 96 : 48, fine ? 64 : 32))
    const body = new Mesh(ball, nightLit(kit, { map: ground, emissive: '#ffffff', emissiveMap: lights }))
    const clouds = new Mesh(ball, nightLit(kit, { alphaMap: cover, transparent: true, depthWrite: false }))
    clouds.scale.setScalar(1.012)
    body.receiveShadow = true

    const satellite = new Group()
    kit.add(satellite, kit.box, kit.paint('#e2e8f0'), [0, 0, 0], [0.5, 0.5, 0.8])
    for (const side of [-1, 1]) kit.add(satellite, kit.box, kit.paint('#3b82f6'), [side * 1.1, 0, 0], [1.4, 0.05, 0.6])
    satellite.traverse((part) => void (part.castShadow = true))
    group.add(body, clouds, satellite, airRim(kit, 10, style.rim, SUN))

    return {
      group,
      pose(at) {
        body.rotation.y = at * 0.02
        clouds.rotation.y = at * 0.026
        const round = at * 0.25
        satellite.position.set(Math.sin(round) * 13, Math.sin(round) * 2, Math.cos(round) * 13)
        satellite.rotation.y = round
      },
    }
  },
}

export default sphere
