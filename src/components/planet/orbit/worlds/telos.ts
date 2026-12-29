import { Group, Mesh, MeshLambertMaterial, SphereGeometry, TorusGeometry } from 'three'
import type { Kit } from '../../../flight/highway/kit'
import type { PlanetStyle } from '../../../ui/planetStyle'
import { airRim, nightLit } from '../globe'
import type { OrbitWorld } from '../world'

const SUN = [-0.55, 0.5, 0.72] as const
/** The pens go round together on one tilted ring, so they never meet. */
const PENS = 6
const PENS_OUT = 13.3
const LAP = 300
/** How long a boat takes from one pen to the next and back, with its stops. */
const ERRAND = 64

/** Sea floor, islands and pens, the same for every map. */
const SEA = /* glsl */ `
  struct Sea {
    float floor_;  // above 0 is land
    float pen;     // the hoop of a fishery pen
    float inside;  // the water it holds
  };
  Sea survey(vec3 p) {
    Sea s;
    vec3 bend = vec3(fbm(p * 2.1 + 5.0, 3), fbm(p * 2.1 + 23.0, 3), fbm(p * 2.1 + 47.0, 3));
    // Islands lie in long chains, with lagoons in them.
    float chain = 1.0 - abs(noise(p * 1.5 + bend * 0.9 + 3.0)) * 2.0;
    s.floor_ = 0.5 * chain + 0.95 * fbm(p * 5.2 + 12.0, 6) - 0.55;
    s.pen = 0.0;
    s.inside = 0.0;
    // Pens in the shallows: rings of a size, in shoals.
    vec3 q = p * 14.0, home = floor(q);
    float shoal = smoothstep(0.12, 0.3, noise(p * 3.1 + 61.0)) * smoothstep(-0.03, -0.07, s.floor_) * smoothstep(-0.5, -0.3, s.floor_);
    if (shoal <= 0.0) return s;
    for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++) for (int z = -1; z <= 1; z++) {
      vec3 c = home + vec3(x, y, z);
      vec3 middle = c + 0.3 + 0.4 * scatter(c);
      // Only those near the surface, set right on it.
      if (abs(length(middle) - 14.0) > 0.36) continue;
      middle = normalize(middle) * 14.0;
      float d = distance(q, middle), wide = 0.27 + 0.08 * scatter(c + 9.0).x;
      s.pen = max(s.pen, smoothstep(0.085, 0.04, abs(d - wide)));
      s.inside = max(s.inside, smoothstep(wide, wide - 0.05, d));
    }
    s.pen *= shoal;
    s.inside *= shoal;
    return s;
  }
`

const WATER = /* glsl */ `
  ${SEA}
  vec4 paint(vec3 p) {
    Sea s = survey(p);
    vec3 c = mix(vec3(0.012, 0.27, 0.3), vec3(0.004, 0.09, 0.16), smoothstep(-0.25, -0.85, s.floor_ + 0.2 * fbm(p * 4.0 + 80.0, 4)));
    c = mix(c, vec3(0.06, 0.56, 0.5), smoothstep(-0.22, -0.03, s.floor_));
    c = mix(c, vec3(0.36, 0.86, 0.74), smoothstep(-0.05, 0.0, s.floor_));
    c = mix(c, vec3(0.14, 0.78, 0.66), s.inside * 0.75);
    c = mix(c, vec3(0.85, 0.95, 0.92), s.pen);
    // Sand, then orchards.
    vec3 land = mix(vec3(0.72, 0.62, 0.4), vec3(0.05, 0.25, 0.08) * (0.7 + 0.8 * smoothstep(-0.2, 0.4, noise(p * 70.0))), smoothstep(0.015, 0.05, s.floor_));
    c = mix(c, land, smoothstep(0.0, 0.01, s.floor_));
    float cold = abs(p.y) + 0.05 * fbm(p * 7.0, 4);
    return vec4(mix(c, vec3(0.75, 0.88, 0.88), smoothstep(0.945, 0.965, cold)), 1.0);
  }
`

/** Harbours on the islands and a lamp-lit hoop round every pen. */
const LAMPS = /* glsl */ `
  ${SEA}
  vec4 paint(vec3 p) {
    Sea s = survey(p);
    float shore = smoothstep(0.0, 0.015, s.floor_) * smoothstep(0.12, 0.03, s.floor_);
    float town = smoothstep(0.1, 0.6, noise(p * 55.0)) * smoothstep(-0.1, 0.35, noise(p * 4.0 + 33.0));
    vec3 light = vec3(1.0, 0.72, 0.4) * shore * town * 2.2;
    light += vec3(1.0, 0.5, 0.18) * s.pen * smoothstep(0.0, 0.4, noise(p * 80.0)) * 1.5;
    return vec4(light + vec3(0.02, 0.3, 0.27) * s.inside * 0.5, 1.0);
  }
`

/** Streams of cloud drawn out along the winds, curling where two winds rub. */
const STREAMS = /* glsl */ `
  vec4 paint(vec3 p) {
    float wind = sin(p.y * 10.0 + 0.7 * noise(p * 1.4 + 6.0));
    vec3 bend = vec3(fbm(p * 2.4 + 3.0, 3), fbm(p * 2.4 + 19.0, 3), fbm(p * 2.4 + 41.0, 3));
    vec3 q = p + bend * vec3(0.4, 0.16, 0.4);
    float stream = fbm(vec3(q.x * 1.5, q.y * 8.0, q.z * 1.5), 6);
    float wisps = fbm(vec3(q.x * 3.0, q.y * 30.0, q.z * 3.0) + 9.0, 5);
    float cover = stream + 0.55 * wisps + 0.13 * wind;
    return vec4(vec3(0.95 * smoothstep(0.03, 0.42, cover)), 1.0);
  }
`

/** Telos: an ocean under long streams of cloud, with the fishery pens seen on the way in going round it. */
const telos: OrbitWorld = {
  describe:
    'Telos from orbit: a turquoise ocean world with chains of small islands under long streams of cloud. Round fishery pens ringed with orange floats, each under a tent of nets, circle it with boats going between them.',
  framing: { fit: [17.6, 11.9], yaw: 0, pitch: 0.2 },
  sun: SUN,
  stillAt: 30,
  build({ kit, style, detail, paint }) {
    const fine = detail === 'full'
    const group = new Group()
    const ball = kit.own(new SphereGeometry(10, fine ? 128 : 64, fine ? 80 : 40))
    const body = new Mesh(
      ball,
      nightLit(kit, {
        map: paint({ width: 2048, glsl: WATER, color: true }),
        roughness: 0.42,
        emissive: '#ffffff',
        emissiveMap: paint({ width: 1024, glsl: LAMPS, color: true }),
      }),
    )
    const clouds = new Mesh(ball, nightLit(kit, { alphaMap: paint({ width: 1024, glsl: STREAMS }), transparent: true, depthWrite: false }))
    clouds.scale.setScalar(1.014)
    group.add(body, clouds, airRim(kit, 10, style.rim, SUN, 0.55))

    // The ring leans, so pens in front pass low over the sea and those behind stand clear above it.
    const ring = new Group()
    ring.rotation.set(0.2, 0, -0.3)
    const fishery = new Group()
    ring.add(fishery)
    group.add(ring)
    const pens = [0, 1].map((kind) => fishingPen(kit, style, fine, kind))
    for (let i = 0; i < PENS; i++) {
      const round = (i / PENS) * Math.PI * 2
      const pen = pens[i % 2].clone()
      pen.position.set(Math.sin(round) * PENS_OUT, 0, Math.cos(round) * PENS_OUT)
      pen.scale.setScalar(i % 2 ? 0.72 : 1)
      pen.name = 'pen'
      fishery.add(pen)
    }
    const boat = catchBoat(kit, style)
    const boats = Array.from({ length: PENS }, () => {
      const one = boat.clone()
      one.name = 'boat'
      fishery.add(one)
      return one
    })

    return {
      group,
      pose(at) {
        body.rotation.y = 0.2 + at * 0.012
        clouds.rotation.y = at * 0.018
        fishery.rotation.y = 0.42 + (at / LAP) * Math.PI * 2
        boats.forEach((one, i) => {
          // Out, a stop, back, a stop. It turns round while it waits.
          const now = (at / ERRAND + i * 0.37) % 1
          const [half, back] = now < 0.5 ? [now * 2, 0] : [now * 2 - 1, 1]
          const gone = Math.min(1, Math.max(0, (half - 0.15) / 0.85))
          const eased = gone * gone * (3 - 2 * gone)
          const share = back ? 1 - eased : eased
          const lap = (Math.PI * 2) / PENS
          const round = (i + 0.24 + share * 0.52) * lap
          one.position.set(Math.sin(round) * PENS_OUT, 0, Math.cos(round) * PENS_OUT)
          const turn = Math.min(1, half / 0.15) * Math.PI
          one.rotation.y = round + Math.PI / 2 + (back ? 0 : Math.PI) + turn
        })
      },
    }
  },
}

/** Bright water in a white hoop, orange floats round it, and nets hung from a mast. */
function fishingPen(kit: Kit, style: PlanetStyle, fine: boolean, kind: number): Group {
  const parts = new Group()
  // Lit a little from within, so the pens show on the dark side too.
  const glowing = (color: string, much: number) => kit.own(new MeshLambertMaterial({ color, emissive: color, emissiveIntensity: much }))
  const frame = glowing('#e6f4f1', 0.22)
  const water = glowing(style.core, 0.5)
  const foam = glowing(style.detail, 0.45)
  const cork = glowing('#fb923c', 0.6)
  const [wide, tall] = [1.75, kind ? 2.5 : 3]
  const hoop = kit.own(new TorusGeometry(1, 0.05, 6, fine ? 48 : 28))
  const thin = kit.own(new TorusGeometry(1, 0.03, 5, fine ? 40 : 20))
  kit.add(parts, kit.tube, water, [0, 0, 0], [wide, 0.14, wide])
  kit.add(parts, kit.tube, foam, [0, 0.03, 0], [wide * 0.6, 0.14, wide * 0.6])
  kit.add(parts, kit.tube, water, [0, 0.05, 0], [wide * 0.5, 0.14, wide * 0.5])
  kit.add(parts, hoop, frame, [0, 0.06, 0], [wide, wide, wide * 1.6]).rotation.x = Math.PI / 2
  const floats = kind ? 8 : 10
  for (let i = 0; i < floats; i++) {
    const round = (i / floats) * Math.PI * 2
    kit.add(parts, kit.ball, cork, [Math.cos(round) * wide, 0.14, Math.sin(round) * wide], [0.17, 0.17, 0.17])
  }
  kit.add(parts, kit.tube, frame, [0, tall / 2 - 0.2, 0], [0.06, tall + 0.4, 0.06])
  kit.add(parts, kit.ball, frame, [0, -0.45, 0], [0.2, 0.26, 0.2])
  kit.add(parts, kit.ball, cork, [0, tall + 0.05, 0], [0.16, 0.16, 0.16])
  // Nets: the lines they hang by and hoops to spread them.
  const lines = fine ? 12 : 8
  const lean = Math.atan2(wide, tall)
  for (let i = 0; i < lines; i++) {
    const side = new Group()
    side.rotation.y = (i / lines) * Math.PI * 2
    kit.add(side, kit.box, frame, [wide / 2, tall / 2, 0], [0.04, Math.hypot(wide, tall), 0.04]).rotation.z = lean
    parts.add(side)
  }
  for (const up of [0.3, 0.6]) {
    const r = wide * (1 - up)
    kit.add(parts, thin, frame, [0, tall * up, 0], [r, r, r]).rotation.x = Math.PI / 2
  }
  const pen = kit.bake(parts)
  kit.add(pen, kit.cone, kit.glass(style.detail, 0.13), [0, tall / 2, 0], [wide, tall, wide])
  return pen
}

/** A small boat: round green holds on a pale spine, as at the port. */
function catchBoat(kit: Kit, style: PlanetStyle): Group {
  const parts = new Group()
  const white = kit.paint('#e6f4f1')
  kit.add(parts, kit.box, white, [0, 0, 0], [0.09, 0.09, 0.8])
  kit.add(parts, kit.box, white, [0, 0.03, 0.44], [0.22, 0.18, 0.2])
  for (const z of [-0.24, 0, 0.24]) kit.add(parts, kit.ball, kit.paint(z ? style.detail : style.core), [0, 0.04, z], [0.15, 0.15, 0.13])
  kit.add(parts, kit.box, kit.light('#99f6e4'), [0, 0, -0.44], [0.14, 0.1, 0.05])
  return kit.bake(parts)
}

export default telos
