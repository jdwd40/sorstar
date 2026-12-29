import { Group, Mesh, SphereGeometry } from 'three'
import type { Kit } from '../../../flight/highway/kit'
import type { PlanetStyle } from '../../../ui/planetStyle'
import { airRim, lampGlow, nightLit, rings } from '../globe'
import type { OrbitWorld } from '../world'

const SUN = [0.88, 0.36, 0.24] as const
const STILL = 24
const INNER = 12.8
const OUTER = 15.6
/** The yard goes round above the rings and clear of the smog. */
const YARD = { out: 12.2, up: 6, lap: 520 }
const ASKEW = -0.75
/** Seconds between pours, and how long the metal takes to run out. It cools until the next one. */
const POUR = 48
const RUN = 5

/** The foundries: where the crucible stands, as seen at the still moment, and how large the works round it are. */
const WORKS = /* glsl */ `
  const vec4 WORKS[7] = vec4[7](
    vec4(-0.6, 0.2, 0.78, 0.22), vec4(-0.86, -0.28, 0.42, 0.13), vec4(-0.36, -0.56, 0.72, 0.12),
    vec4(-0.6, -0.1, -0.8, 0.21), vec4(0.35, 0.3, -0.88, 0.17), vec4(0.92, -0.18, -0.33, 0.2), vec4(0.6, 0.42, 0.66, 0.12));
  // Red is the molten metal, green the works it stands in, blue its glow on the smoke.
  vec3 works(vec3 p) {
    vec3 sum = vec3(0.0);
    for (int i = 0; i < 7; i++) {
      vec3 c = normalize(WORKS[i].xyz), e = normalize(cross(vec3(0, 1, 0), c));
      if (dot(p, c) < 0.6) continue;
      vec2 at = vec2(dot(p, e), dot(p, cross(c, e))) / WORKS[i].w;
      float d = length(at), px = 0.015;
      sum.z = max(sum.z, exp(-d * d * 2.2));
      // The crucible, open to the sky.
      float hot = smoothstep(0.15, 0.13, d);
      // Runners straight out of it to four casting floors, and the moulds lying in rows on each.
      vec2 a = abs(at);
      bool wide = a.x > a.y;
      vec2 q = wide ? vec2(a.x, at.y) : vec2(a.y, at.x);
      hot = max(hot, smoothstep(0.03, 0.03 - px, abs(q.y)) * step(q.x, 0.92));
      vec2 mould = vec2((q.x - 0.4) / 0.11, (abs(q.y) - 0.05) / 0.3);
      if (mould.x > 0.0 && mould.x < 5.0 && mould.y > 0.0 && mould.y < 1.0)
        hot = max(hot, step(0.32, fract(mould.x)) * 0.62 * (1.0 - 0.55 * mould.y));
      sum.x = max(sum.x, hot);
      sum.y = max(sum.y, smoothstep(1.1, 0.9, d));
    }
    return sum;
  }
`

const GROUND = /* glsl */ `
  ${WORKS}
  vec4 paint(vec3 p) {
    vec3 w = works(p);
    // Old plate over old rock, each sheet with its own soot.
    vec2 big = cells(p * 5.0), small = cells(p * 15.0 + 3.0);
    float soot = fbm(p * 5.0, 6);
    vec3 c = mix(vec3(0.03, 0.034, 0.042), vec3(0.17, 0.18, 0.2), clamp(0.45 + 0.5 * big.y - 0.3 + soot, 0.0, 1.0));
    c *= 0.72 + 0.5 * small.y;
    c *= mix(0.35, 1.0, smoothstep(0.0, 0.05, big.x)) * mix(0.65, 1.0, smoothstep(0.0, 0.07, small.x));
    c = mix(c, vec3(0.13, 0.07, 0.035), 0.45 * smoothstep(0.1, 0.45, fbm(p * 3.4 + 30.0, 6)));
    c = mix(c, vec3(0.018, 0.019, 0.023), w.y * 0.85);
    return vec4(mix(c, vec3(1.0, 0.3, 0.05), w.x), 1.0);
  }
`

/** Height, in red: sheets of plate at their own levels, and seams between them. */
const RELIEF = /* glsl */ `
  vec4 paint(vec3 p) {
    vec2 big = cells(p * 5.0), small = cells(p * 15.0 + 3.0);
    float h = 0.45 * big.y * smoothstep(0.0, 0.05, big.x) + 0.3 * small.y * smoothstep(0.0, 0.07, small.x) + 0.2 * ridges(p * 9.0, 5);
    return vec4(h, h, h, 1.0);
  }
`

/** What burns by night: the pours, and the furnaces along the seams. */
const FIRES = /* glsl */ `
  ${WORKS}
  vec4 paint(vec3 p) {
    vec3 w = works(p);
    vec3 c = mix(vec3(1.0, 0.12, 0.01), vec3(1.0, 0.62, 0.22), w.x * w.x) * w.x * 1.7;
    c += vec3(1.0, 0.2, 0.02) * w.z * 0.2;
    float seam = smoothstep(0.05, 0.0, cells(p * 5.0).x);
    float yard = smoothstep(-0.05, 0.35, noise(p * 3.0 + 8.0));
    float fires = smoothstep(0.42, 0.75, noise(p * 46.0)) * yard + 0.5 * seam * smoothstep(0.1, 0.5, noise(p * 60.0));
    return vec4(c + vec3(1.0, 0.42, 0.1) * fires * 1.5 * (1.0 - w.y), 1.0);
  }
`

/** Smoke, drawn out in long rags and thin over the works. */
const SMOG = /* glsl */ `
  ${WORKS}
  vec4 paint(vec3 p) {
    vec3 q = p * vec3(1.5, 4.2, 1.5);
    float cover = fbm(q + 1.7 * vec3(fbm(q + 3.0, 4), fbm(q + 21.0, 4), fbm(q + 44.0, 4)), 7);
    return vec4(vec3(0.72 * smoothstep(-0.12, 0.42, cover) * (1.0 - 0.75 * works(p).y)), 1.0);
  }
`

/** Slag in thin grey rings, thick in some places and nearly gone in others. */
const SLAG = /* glsl */ `
  vec4 ring(vec3 p) {
    float r = length(p);
    float lane = noise(vec3(r * 4.3, 1.0, 3.0)) + 0.7 * noise(vec3(r * 13.0, 4.0, 1.0));
    vec3 q = vec3(p.x, p.z, r * 3.0) * 1.4;
    float grit = 0.6 * noise(q * 2.0) + 0.8 * noise(q * 7.0);
    float solid = clamp(0.36 + 0.55 * lane + 0.5 * grit, 0.0, 0.92);
    return vec4(mix(vec3(0.1, 0.105, 0.12), vec3(0.42, 0.45, 0.5), clamp(0.5 + 0.6 * grit, 0.0, 1.0)), solid);
  }
`

/** Vorgon Foundry: grey plate and smog in rings of slag, molten metal running on its dark side. */
const vorgon: OrbitWorld = {
  describe:
    'Vorgon Foundry from orbit: a grey, plated world under rags of smog, inside rings of slag. Molten metal runs out over the casting floors on its dark side, and a truss yard with its furnaces alight hangs above.',
  framing: { fit: [17.2, 11.8], yaw: 0, pitch: 0.2 },
  sun: SUN,
  stillAt: STILL,
  build({ kit, style, detail, paint }) {
    const fine = detail === 'full'
    const tilt = ((style.ringTilt ?? 14) * -Math.PI) / 180
    const group = new Group()
    const ball = kit.own(new SphereGeometry(10, fine ? 128 : 64, fine ? 80 : 40))
    const ground = nightLit(kit, {
      map: paint({ width: 1024, glsl: GROUND, color: true }),
      bumpMap: paint({ width: 1024, glsl: RELIEF }),
      bumpScale: 3,
      emissive: '#ffffff',
      emissiveMap: paint({ width: 1024, glsl: FIRES, color: true }),
    })
    const body = new Mesh(ball, ground)
    const smog = new Mesh(ball, nightLit(kit, { color: '#85868a', alphaMap: paint({ width: 1024, glsl: SMOG }), transparent: true, depthWrite: false }))
    smog.scale.setScalar(1.014)
    group.add(body, smog, airRim(kit, 10, style.rim, SUN, 0.1), rings(kit, 10, { inner: INNER, outer: OUTER, tilt, sun: SUN, glsl: SLAG }))

    const lanes = new Group()
    lanes.rotation.z = tilt
    group.add(lanes)
    const yard = trussYard(kit, style)
    yard.name = 'yard'
    yard.scale.setScalar(1.15)
    lanes.add(yard)

    return {
      group,
      pose(at) {
        body.rotation.y = (at - STILL) * 0.006
        smog.rotation.y = (at - STILL) * 0.0085
        // White hot as it runs out, then slowly duller.
        const since = (((at - STILL + RUN) % POUR) + POUR) % POUR
        const heat = since < RUN ? (since / RUN) ** 2 : Math.exp(-(since - RUN) / 16)
        ground.emissiveIntensity = 0.65 + 0.85 * heat
        const round = 0.66 - ((at - STILL) / YARD.lap) * Math.PI * 2
        yard.position.set(Math.cos(round) * YARD.out, YARD.up, Math.sin(round) * YARD.out)
        // Askew to its lane, crucible outwards, so it is seen from the side where the player starts.
        yard.rotation.y = -round + Math.PI / 2 + ASKEW
      },
    }
  },
}

/** One heavy truss with three blast furnaces standing on it and a crucible slung at the end. It lies along x. */
function trussYard(kit: Kit, style: PlanetStyle): Group {
  const parts = new Group()
  const iron = kit.paint('#565f6b')
  const plate = kit.paint('#8b94a1')
  const soot = kit.paint('#3a424e')
  const lamp = kit.light(style.rim)
  const molten = kit.light('#ffd9a0')
  const long = 5.6
  for (const y of [-0.34, 0.34]) for (const z of [-0.34, 0.34]) kit.add(parts, kit.box, plate, [0, y, z], [long, 0.13, 0.13])
  const bays = 8
  for (let i = 0; i <= bays; i++) {
    const x = (i / bays - 0.5) * long
    for (const z of [-0.34, 0.34]) {
      kit.add(parts, kit.box, iron, [x, 0, z], [0.1, 0.7, 0.1])
      if (i < bays) kit.add(parts, kit.box, plate, [x + long / bays / 2, 0, z], [0.95, 0.07, 0.07]).rotation.z = i % 2 ? 0.78 : -0.78
    }
    kit.add(parts, kit.box, iron, [x, 0.34, 0], [0.1, 0.1, 0.7])
    kit.add(parts, kit.box, iron, [x, -0.34, 0], [0.1, 0.1, 0.7])
  }
  const fires: [number, number, number][] = []
  for (const [x, size] of [[-2.1, 0.9], [-0.7, 1.1], [0.7, 0.95]]) {
    kit.add(parts, kit.tube, soot, [x, 0.4 + 0.4 * size, 0], [0.42 * size, 0.8 * size, 0.42 * size])
    kit.add(parts, kit.cone, iron, [x, 0.4 + 1.05 * size, 0], [0.42 * size, 0.7 * size, 0.42 * size])
    kit.add(parts, kit.tube, soot, [x, 0.4 + 1.2 * size, 0], [0.17 * size, 0.75 * size, 0.17 * size])
    kit.add(parts, kit.tube, plate, [x, 0.4 + 0.78 * size, 0], [0.45 * size, 0.07, 0.45 * size])
    kit.add(parts, kit.tube, lamp, [x, 0.4 + 0.3 * size, 0], [0.435 * size, 0.12, 0.435 * size])
    kit.add(parts, kit.tube, molten, [x, 0.4 + 1.6 * size, 0], [0.13 * size, 0.06, 0.13 * size])
    fires.push([x, 0.4 + 1.7 * size, 0])
  }
  // The crucible, brim full.
  kit.add(parts, kit.tube, soot, [2.15, -0.95, 0], [0.55, 0.8, 0.55])
  kit.add(parts, kit.tube, plate, [2.15, -0.58, 0], [0.61, 0.11, 0.61])
  kit.add(parts, kit.tube, molten, [2.15, -0.53, 0], [0.5, 0.05, 0.5])
  for (const z of [-0.6, 0.6]) kit.add(parts, kit.box, iron, [2.15, -0.2, z], [0.13, 0.95, 0.1])
  const whole = new Group()
  whole.add(kit.bake(parts), lampGlow(kit, style.rim, 2, fires), lampGlow(kit, style.rim, 2.4, [[2.15, -0.45, 0]]))
  return whole
}

export default vorgon
