import { Color, Group, Mesh, MeshBasicMaterial, SphereGeometry, type PointsMaterial } from 'three'
import type { Kit } from '../../../flight/highway/kit'
import type { PlanetStyle } from '../../../ui/planetStyle'
import { airRim, lampGlow, nightLit } from '../globe'
import type { OrbitWorld } from '../world'

/** From the side and a little behind: half the world is always in the dark. */
const SUN = [-0.9, 0.36, 0.06] as const
const STILL = 21
const OUT = 13
const LEAN = -0.24
const LAP = 540
const BEACONS = 11
/** Radians between beacons, and from the berth to the first. */
const APART = 0.2
/** Seconds for the wink to run down the chain to the berth, and then the wait for the next. */
const RUN = 7
const WAIT = 4

const DUST = /* glsl */ `
  // Dust lies in long drifts, combed by a wind that never drops.
  float drift(vec3 p) {
    vec3 q = p + 0.16 * vec3(fbm(p * 1.8 + 2.0, 4), fbm(p * 1.8 + 13.0, 4), fbm(p * 1.8 + 29.0, 4));
    return fbm(q * vec3(1.4, 7.5, 1.4) + 6.0, 7);
  }
  // Old, shallow, half-buried craters: the floor below 0, the rim above.
  float crater(vec3 p) {
    float sum = 0.0;
    for (int k = 0; k < 2; k++) {
      float size = k == 0 ? 2.6 : 6.0;
      vec3 i = floor(p * size);
      for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++) for (int z = -1; z <= 1; z++) {
        vec3 c = i + vec3(x, y, z), r = scatter(c + 71.0 * float(k));
        if (r.x > 0.24) continue;
        float d = distance(p * size, c + 0.25 + 0.5 * r) / (0.2 + 0.25 * r.y);
        sum += (smoothstep(1.35, 1.0, d) * smoothstep(0.7, 1.0, d) * 0.7 - smoothstep(0.95, 0.55, d) * 0.5) * (0.4 + 0.6 * r.z);
      }
    }
    return sum;
  }
`

const GROUND = /* glsl */ `
  ${DUST}
  vec4 paint(vec3 p) {
    float d = drift(p), pits = crater(p);
    vec3 c = mix(vec3(0.2, 0.026, 0.017), vec3(0.5, 0.1, 0.062), smoothstep(-0.3, 0.25, d));
    c = mix(c, vec3(0.74, 0.27, 0.19), smoothstep(0.1, 0.45, d) * 0.8);
    c = mix(c, vec3(0.1, 0.018, 0.016), 0.65 * smoothstep(0.12, 0.42, fbm(p * 1.3 + 51.0, 5)));
    return vec4(c * (1.0 + 0.5 * pits), 1.0);
  }
`

const RELIEF = /* glsl */ `
  ${DUST}
  vec4 paint(vec3 p) { return vec4(vec3(0.5 + 0.25 * drift(p) + 0.3 * crater(p) + 0.04 * noise(p * vec3(30.0, 70.0, 30.0))), 1.0); }
`

/** Hardly anybody: a few lamps, a long way apart. */
const LAMPS = /* glsl */ `
  vec4 paint(vec3 p) {
    vec3 i = floor(p * 9.0), r = scatter(i);
    float d = distance(p * 9.0, i + 0.3 + 0.4 * r);
    return vec4(vec3(1.0, 0.5, 0.3) * step(r.z, 0.11) * smoothstep(0.11, 0.03, d) * 1.5, 1.0);
  }
`

/** Storms, lifted off the ground and drawn out. */
const STORMS = /* glsl */ `
  vec4 paint(vec3 p) {
    vec3 q = p * vec3(1.1, 3.0, 1.1);
    float cover = fbm(q + 1.9 * vec3(fbm(q + 5.0, 4), 0.4 * fbm(q + 23.0, 4), fbm(q + 47.0, 4)), 7);
    return vec4(vec3(0.85 * smoothstep(0.02, 0.5, cover)), 1.0);
  }
`

/** Drax-7: a red world of blown dust, one small berth, and the chain of beacons that leads to it. */
const drax: OrbitWorld = {
  describe:
    'Drax-7 from orbit: a dim red world under blown dust, half of it in darkness with only a few lamps. One small berth with a dome and a mast hangs beside it, at the end of a long chain of red beacons.',
  framing: { fit: [16.1, 11.7], yaw: 0, pitch: 0.22 },
  sun: SUN,
  stillAt: STILL,
  build({ kit, style, detail, paint }) {
    const fine = detail === 'full'
    const group = new Group()
    const ball = kit.own(new SphereGeometry(10, fine ? 128 : 64, fine ? 80 : 40))
    const body = new Mesh(
      ball,
      nightLit(kit, {
        map: paint({ width: 1024, glsl: GROUND, color: true }),
        bumpMap: paint({ width: 1024, glsl: RELIEF }),
        bumpScale: 5,
        emissive: '#ffffff',
        emissiveMap: paint({ width: 1024, glsl: LAMPS, color: true }),
      }),
    )
    const storms = new Mesh(ball, nightLit(kit, { color: '#d98a70', alphaMap: paint({ width: 1024, glsl: STORMS }), transparent: true, depthWrite: false }))
    storms.scale.setScalar(1.016)
    group.add(body, storms, airRim(kit, 10, style.rim, SUN, 0.42))

    // The chain and its berth go round together, the berth first.
    const lane = new Group()
    lane.rotation.z = LEAN
    const chain = new Group()
    lane.add(chain)
    group.add(lane)
    const berth = loneBerth(kit, style)
    berth.position.set(OUT, 0, 0)
    berth.rotation.y = 0.9
    berth.scale.setScalar(1.3)
    chain.add(berth)
    const lamps = Array.from({ length: BEACONS }, (_, i) => {
      const { whole, lamp, glow } = beacon(kit, style)
      const round = 0.4 + i * APART
      whole.position.set(Math.cos(round) * OUT, 0.02 * i * i, Math.sin(round) * OUT)
      chain.add(whole)
      return { lamp, glow }
    })
    const red = new Color(style.rim)
    const mast = berth.getObjectByName('mast') as Mesh

    return {
      group,
      pose(at) {
        body.rotation.y = (at - STILL) * 0.008
        storms.rotation.y = (at - STILL) * 0.0125
        chain.rotation.y = 0.2 + ((at - STILL) / LAP) * Math.PI * 2
        // The wink starts at the far end and runs in to the berth.
        const now = (((at - STILL + RUN * 0.55) % (RUN + WAIT)) + RUN + WAIT) % (RUN + WAIT)
        const head = BEACONS - (now / RUN) * (BEACONS + 1)
        lamps.forEach(({ lamp, glow }, i) => {
          const wink = Math.exp(-((i - head) ** 2) / 1.6)
          lamp.color.copy(red).multiplyScalar(0.6 + 0.9 * wink)
          glow.color.copy(red).multiplyScalar(0.5 + wink)
        })
        ;(mast.material as MeshBasicMaterial).color.copy(red).multiplyScalar(0.6 + 0.9 * Math.exp(-((head + 1) ** 2) / 1.6))
      },
    }
  },
}

/** One dome, one mast, one tank, one dish. */
function loneBerth(kit: Kit, style: PlanetStyle): Group {
  const parts = new Group()
  const steel = kit.paint('#94a3b8')
  const worn = kit.paint('#8a4638')
  const lamp = kit.light('#ffd2b0')
  kit.add(parts, kit.box, worn, [0, -0.12, 0], [1.5, 0.22, 2.6])
  kit.add(parts, kit.box, steel, [0, -0.3, 0], [0.5, 0.2, 3.1])
  kit.add(parts, kit.ball, steel, [0, 0, 0.45], [0.66, 0.62, 0.66])
  for (const side of [-1, 1]) kit.add(parts, kit.box, lamp, [side * 0.62, 0.17, 0.45], [0.08, 0.13, 0.36])
  kit.add(parts, kit.box, lamp, [0, 0.17, 1.06], [0.36, 0.13, 0.08])
  kit.add(parts, kit.tube, worn, [0.35, 0.28, -0.75], [0.26, 0.6, 0.26])
  kit.add(parts, kit.box, steel, [-0.4, 1.05, -0.7], [0.07, 2.2, 0.07])
  kit.add(parts, kit.cone, steel, [-0.4, 1.35, -0.7], [0.32, 0.22, 0.32]).rotation.z = 0.9
  const whole = new Group()
  whole.name = 'berth'
  const tip = kit.add(whole, kit.ball, kit.own(new MeshBasicMaterial()), [-0.4, 2.2, -0.7], [0.1, 0.1, 0.1])
  tip.name = 'mast'
  whole.add(kit.bake(parts), lampGlow(kit, style.rim, 1.3, [[-0.4, 2.2, -0.7]]))
  return whole
}

/** A lamp on a weighted pole. */
function beacon(kit: Kit, style: PlanetStyle): { whole: Group; lamp: MeshBasicMaterial; glow: PointsMaterial } {
  const parts = new Group()
  const lamp = kit.own(new MeshBasicMaterial())
  kit.add(parts, kit.box, kit.paint('#94a3b8'), [0, -0.38, 0], [0.06, 0.7, 0.06])
  kit.add(parts, kit.cone, kit.paint(style.shade), [0, -0.8, 0], [0.17, 0.28, 0.17]).rotation.z = Math.PI
  kit.add(parts, kit.ball, lamp, [0, 0, 0], [0.14, 0.14, 0.14])
  const glow = lampGlow(kit, style.rim, 1.7, [[0, 0, 0]], 0.75)
  const whole = new Group()
  whole.name = 'beacon'
  whole.add(kit.bake(parts), glow)
  return { whole, lamp, glow: glow.material as PointsMaterial }
}

export default drax
