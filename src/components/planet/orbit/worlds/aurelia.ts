import { Group, Mesh, SphereGeometry, TorusGeometry } from 'three'
import type { Kit } from '../../../flight/highway/kit'
import type { PlanetStyle } from '../../../ui/planetStyle'
import { airRim, lampGlow, nightLit, rings } from '../globe'
import type { OrbitWorld } from '../world'

const SUN = [0.66, 0.44, 0.6] as const
const STILL = 20
const INNER = 12.3
const OUTER = 16.8
/** The crown goes round above the rings, clear of them and of the air: this far out, this far up, in this many seconds. */
const CROWN = { out: 12.4, up: 5.4, lap: 420 }
/** The liners' lanes, one of them under the rings. None comes near the crown's. */
const LANES = [
  { out: 16, up: 2.2, lap: 230, start: 0.55 },
  { out: 16, up: 2.2, lap: 230, start: 3.9 },
  { out: 13.6, up: -3, lap: -290, start: 1.75 },
] as const

/** Bands of cloud, each with its own number, and the storms that bend them. */
const SKY = /* glsl */ `
  // Storms: where, and how wide.
  const vec4 STORMS[5] = vec4[5](
    vec4(0.34, -0.33, 0.88, 0.3), vec4(-0.52, 0.36, 0.77, 0.17), vec4(-0.9, -0.3, -0.3, 0.24),
    vec4(0.55, 0.4, -0.73, 0.2), vec4(0.85, 0.12, 0.45, 0.11));
  struct Sky { float y; float eye; float swirl; };
  Sky look(vec3 p) {
    Sky s = Sky(p.y, 0.0, 0.0);
    for (int i = 0; i < 5; i++) {
      vec3 c = normalize(STORMS[i].xyz);
      vec2 at = vec2(dot(p - c, normalize(cross(vec3(0, 1, 0), c))), (p.y - c.y) * 1.75) / STORMS[i].w;
      float d = length(at);
      if (dot(p, c) < 0.0 || d > 3.0) continue;
      // The bands part to go round.
      s.y += sign(at.y) * -0.07 * STORMS[i].w / 0.3 * exp(-d * d * 0.7) * smoothstep(0.0, 0.5, abs(at.y));
      float in_ = smoothstep(1.0, 0.82, d + 0.08 * noise(p * 14.0));
      float turn = atan(at.y, at.x) + 5.0 * d;
      s.swirl = mix(s.swirl, 0.5 + 0.6 * fbm(vec3(d * 7.0, cos(turn) * 1.1, sin(turn) * 1.1) + c * 5.0, 5) + 0.35 * (d - 0.5), in_);
      s.eye = max(s.eye, in_);
    }
    s.y += 0.035 * fbm(p * vec3(2.2, 5.0, 2.2) + 7.0, 4) + 0.02 * fbm(p * vec3(7.0, 16.0, 7.0), 4);
    return s;
  }
`

const CLOUDS = /* glsl */ `
  ${SKY}
  vec4 paint(vec3 p) {
    Sky s = look(p);
    float wide = noise(vec3(1.7, s.y * 5.2, 4.1)) + 0.5 * noise(vec3(8.2, s.y * 13.0, 2.0));
    float fine = fbm(vec3(p.x * 2.4, s.y * 34.0, p.z * 2.4), 5);
    vec3 gold = mix(vec3(0.27, 0.115, 0.012), vec3(0.58, 0.31, 0.04), smoothstep(-0.35, 0.35, fine));
    vec3 cream = vec3(0.68, 0.47, 0.17);
    vec3 violet = mix(vec3(0.075, 0.022, 0.17), vec3(0.22, 0.085, 0.4), smoothstep(-0.35, 0.35, fine));
    vec3 c = mix(gold, cream, smoothstep(0.16, 0.5, wide + 0.4 * fine) * 0.85);
    c = mix(c, violet, smoothstep(-0.03, -0.17, wide + 0.16 * fine));
    c = mix(c, violet * 0.8, smoothstep(0.76, 0.93, abs(p.y) + 0.08 * fine));
    vec3 storm = mix(vec3(0.06, 0.016, 0.15), vec3(0.42, 0.22, 0.56), smoothstep(0.2, 0.85, s.swirl));
    return vec4(mix(c, storm, s.eye), 1.0);
  }
`

/** The capital by night: terraces of light strung along the bands. */
const LIGHTS = /* glsl */ `
  ${SKY}
  vec4 paint(vec3 p) {
    Sky s = look(p);
    float row = s.y * 15.0;
    float terrace = smoothstep(0.16, 0.0, abs(fract(row) - 0.5)) * smoothstep(-0.05, 0.3, noise(vec3(p.x * 2.2, floor(row) * 3.7, p.z * 2.2)));
    float lamps = smoothstep(0.1, 0.6, noise(p * 85.0)) + 0.25;
    float town = smoothstep(0.25, 0.6, noise(p * 5.0 + 40.0)) * smoothstep(0.3, 0.7, noise(p * 60.0));
    float lit = (terrace * lamps + town * 1.4) * (1.0 - s.eye) * smoothstep(0.9, 0.7, abs(p.y));
    return vec4(mix(vec3(1.0, 0.66, 0.2), vec3(0.85, 0.62, 1.0), smoothstep(0.1, 0.4, noise(p * 6.0))) * lit * 1.6, 1.0);
  }
`

/** Broad gold rings, with dark gaps between them. */
const GOLD = /* glsl */ `
  vec4 ring(vec3 p) {
    float r = length(p);
    float grain = noise(vec3(r * 3.1, 2.0, 0.0)) + 0.6 * noise(vec3(r * 11.0, 5.0, 0.0)) + 0.4 * noise(vec3(r * 31.0, 9.0, 0.0));
    float gap = smoothstep(0.0, 0.1, abs(r - 14.75) - 0.12) * smoothstep(0.0, 0.05, abs(r - 16.15) - 0.03);
    vec3 c = mix(vec3(0.5, 0.27, 0.05), vec3(0.98, 0.72, 0.27), clamp(0.5 + grain * 0.7, 0.0, 1.0));
    return vec4(c, clamp(0.66 + 0.5 * grain, 0.12, 0.95) * mix(0.06, 1.0, gap));
  }
`

/** Aurelia Prime: the gold and violet capital in its rings, and the crown its liners sail for. */
const aurelia: OrbitWorld = {
  describe:
    'Aurelia Prime from orbit: a world banded in gold and violet cloud, inside broad gold rings. A level gold crown set with white spires hangs above them, and white liners pass on their way round.',
  framing: { fit: [17.8, 11.8], yaw: 0, pitch: 0.24 },
  sun: SUN,
  stillAt: STILL,
  build({ kit, style, detail, paint }) {
    const fine = detail === 'full'
    const tilt = ((style.ringTilt ?? -18) * -Math.PI) / 180
    const group = new Group()
    const body = new Mesh(
      kit.own(new SphereGeometry(10, fine ? 128 : 64, fine ? 80 : 40)),
      nightLit(kit, {
        map: paint({ width: 1024, glsl: CLOUDS, color: true }),
        emissive: '#ffffff',
        emissiveMap: paint({ width: 1024, glsl: LIGHTS, color: true }),
      }),
    )
    group.add(body, airRim(kit, 10, style.rim, SUN, 0.28), rings(kit, 10, { inner: INNER, outer: OUTER, tilt, sun: SUN, glsl: GOLD }))

    // What goes round above and below the rings leans as they do.
    const lanes = new Group()
    lanes.rotation.z = tilt
    group.add(lanes)
    const crown = crownStation(kit, style, fine)
    crown.name = 'crown'
    crown.scale.setScalar(1.1)
    // Level, though its lane leans.
    const level = new Group()
    level.rotation.z = -tilt
    level.add(crown)
    lanes.add(level)
    const liner = whiteLiner(kit, style)
    const liners = LANES.map(() => liner.clone())
    lanes.add(...liners)

    return {
      group,
      pose(at) {
        body.rotation.y = (at - STILL) * 0.014
        const round = 2.75 - ((at - STILL) / CROWN.lap) * Math.PI * 2
        level.position.set(Math.cos(round) * CROWN.out, CROWN.up, Math.sin(round) * CROWN.out)
        crown.rotation.y = at * 0.03
        LANES.forEach(({ out, up, lap, start }, i) => {
          const along = start - ((at - STILL) / lap) * Math.PI * 2
          liners[i].position.set(Math.cos(along) * out, up, Math.sin(along) * out)
          // Bow first, whichever way its lane goes.
          liners[i].rotation.y = -along + (lap > 0 ? Math.PI : 0)
        })
      },
    }
  },
}

/** The crown over the port on the way in: gold hoops held level, and white spires standing through them. */
function crownStation(kit: Kit, style: PlanetStyle, fine: boolean): Group {
  const parts = new Group()
  const ivory = kit.paint('#f5f0ff')
  const gold = kit.paint(style.ring ?? style.core)
  const violet = kit.paint(style.shade)
  const shine = kit.light(style.detail)
  const across = 2.05
  for (const [radius, thick, y, metal] of [
    [across, 0.17, 0, gold],
    [across, 0.05, -0.24, shine],
    [across * 0.8, 0.06, 0.3, gold],
  ] as const) {
    kit.add(parts, kit.own(new TorusGeometry(radius, thick, fine ? 10 : 6, fine ? 64 : 32)), metal, [0, y, 0], [1, 1, 1]).rotation.x = Math.PI / 2
  }
  for (let i = 0; i < 3; i++) kit.add(parts, kit.box, gold, [0, 0, 0], [across * 2, 0.07, 0.09]).rotation.y = (i / 3) * Math.PI
  // The palace in the middle.
  kit.add(parts, kit.tube, ivory, [0, 0.12, 0], [0.62, 0.36, 0.62])
  kit.add(parts, kit.ball, violet, [0, 0.3, 0], [0.5, 0.42, 0.5])
  const tips: [number, number, number][] = []
  const spire = (x: number, z: number, top: number, foot: number, wide: number) => {
    kit.add(parts, kit.tube, ivory, [x, (top + foot) / 2, z], [wide, top - foot, wide])
    kit.add(parts, kit.cone, gold, [x, top + wide * 2.6, z], [wide * 1.05, wide * 5.2, wide * 1.05])
    kit.add(parts, kit.ball, shine, [x, top + wide * 5.2, z], [wide * 0.5, wide * 0.5, wide * 0.5])
    tips.push([x, top + wide * 5.2, z])
  }
  spire(0, 0, 1.0, 0.3, 0.1)
  for (let i = 0; i < 8; i++) {
    const round = (i / 8) * Math.PI * 2
    const tall = i % 2 === 0
    spire(Math.cos(round) * across, Math.sin(round) * across, tall ? 1.15 : 0.6, tall ? -0.95 : -0.6, tall ? 0.16 : 0.12)
  }
  const whole = new Group()
  whole.add(kit.bake(parts), lampGlow(kit, style.detail, 0.8, tips))
  return whole
}

/** A long white hull with a violet deck, gold trim and lines of lit windows. Its bow is towards +z. */
function whiteLiner(kit: Kit, style: PlanetStyle): Group {
  const parts = new Group()
  const ivory = kit.paint('#f5f0ff')
  const shine = kit.light(style.detail)
  kit.add(parts, kit.tube, ivory, [0, 0, 0], [0.17, 1.3, 0.14]).rotation.x = Math.PI / 2
  for (const end of [-1, 1]) kit.add(parts, kit.ball, ivory, [0, 0, end * 0.65], [0.17, 0.14, 0.42])
  kit.add(parts, kit.box, kit.paint(style.shade), [0, 0.16, -0.05], [0.18, 0.12, 0.85])
  kit.add(parts, kit.box, kit.paint(style.ring ?? style.core), [0, 0.235, -0.05], [0.21, 0.03, 0.92])
  for (const side of [-1, 1]) kit.add(parts, kit.box, shine, [side * 0.165, 0.03, 0], [0.02, 0.035, 1.15])
  kit.add(parts, kit.box, shine, [0, 0, -1.06], [0.12, 0.08, 0.04])
  const whole = new Group()
  whole.name = 'liner'
  whole.add(kit.bake(parts), lampGlow(kit, style.rim, 0.9, [[0, 0, -1.12]]))
  whole.scale.setScalar(1.35)
  return whole
}

export default aurelia
