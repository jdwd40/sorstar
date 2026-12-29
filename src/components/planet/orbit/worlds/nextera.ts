import { Color, DoubleSide, Group, LatheGeometry, Mesh, MeshBasicMaterial, MeshLambertMaterial, SphereGeometry, TorusGeometry, Vector2, Vector3 } from 'three'
import type { Kit } from '../../../flight/highway/kit'
import type { PlanetStyle } from '../../../ui/planetStyle'
import { airRim, lampGlow, nightLit } from '../globe'
import type { OrbitWorld } from '../world'

const SUN = [-0.62, 0.42, 0.66] as const
const STILL = 20
/** Arrays and gantry share one leaning circle, evenly spaced, and go round it together. */
const OUT = 14
const LEAN = 0.3
const LAP = 480
const PLACES = 13
/** The gantry takes up this many places. */
const GANTRY = 2
/** Which place in the line of arrays the great dish has. */
const DISH = 3
/** Seconds for the test signal to pass once round the arrays, one array at a time. */
const SIGNAL = 32

/** Which way every array is turned: to the sun, near enough, and always the same. */
const FACING = [-0.5, 0.3, 0.81] as const

const LAND = /* glsl */ `
  const float PI = 3.141592654;
  float shore(vec3 p) { return fbm(p * 1.5 + 0.5 * fbm(p * 2.6 + 11.0, 3) + 23.0, 8) + 0.02; }
  float ice(vec3 p) { return smoothstep(0.88, 0.91, abs(p.y) + 0.07 * fbm(p * 7.0, 4)); }
  // How near a line of the survey grid, 15 degrees apart, in radians.
  float survey(vec3 p) {
    float round = atan(p.z, p.x), up = asin(clamp(p.y, -1.0, 1.0)), step_ = PI / 12.0;
    float a = abs(fract(round / step_ + 0.5) - 0.5) * step_ * cos(up);
    float b = abs(fract(up / step_ + 0.5) - 0.5) * step_;
    return abs(up) > 1.25 ? b : min(a, b);
  }
  struct Plot { vec2 at; vec3 roll; float built; };
  // The land is laid out in squares, row by row, each row with a whole number of them.
  Plot plot(vec3 p, float rows) {
    float up = asin(clamp(p.y, -1.0, 1.0)) / PI + 0.5, row = floor(up * rows);
    float many = max(4.0, floor(2.0 * rows * cos(((row + 0.5) / rows - 0.5) * PI)));
    float along = (atan(p.z, p.x) / (2.0 * PI) + 0.5) * many;
    float own = mod(floor(along), many);
    Plot q;
    q.at = vec2(fract(along), fract(up * rows));
    q.roll = scatter(vec3(own, row, 7.0));
    q.built = smoothstep(0.02, 0.2, noise(p * 3.1 + 50.0) + 0.05);
    return q;
  }
`

const GROUND = /* glsl */ `
  ${LAND}
  vec4 paint(vec3 p) {
    float l = shore(p), dry = smoothstep(0.0, 0.006, l);
    vec3 sea = mix(vec3(0.02, 0.2, 0.52), vec3(0.006, 0.055, 0.24), smoothstep(0.0, -0.22, l));
    sea = mix(sea, vec3(0.08, 0.46, 0.72), smoothstep(-0.025, 0.0, l) * 0.8);
    float rough = fbm(p * 12.0, 5);
    vec3 c = mix(vec3(0.03, 0.15, 0.33), vec3(0.2, 0.44, 0.66), smoothstep(-0.35, 0.4, rough + 0.7 * l));
    // Laboratories in white, arrays in blue, and open ground between them.
    Plot q = plot(p, 38.0);
    vec2 in_ = step(vec2(0.1), q.at) * step(q.at, vec2(0.9));
    float inside = in_.x * in_.y;
    vec3 roofs = vec3(0.8, 0.88, 0.92) * (0.75 + 0.25 * step(0.5, fract(q.at.x * 3.0)));
    vec3 panels = mix(vec3(0.012, 0.13, 0.48), vec3(0.05, 0.42, 0.8), step(0.62, fract(q.at.y * 5.0)));
    vec3 built = q.roll.x < 0.3 ? roofs : q.roll.x < 0.78 ? panels : c;
    c = mix(c, mix(vec3(0.13, 0.34, 0.54), built, inside), step(0.5, q.built));
    c = mix(sea, c, dry);
    c = mix(c, vec3(0.8, 0.88, 0.92), ice(p));
    return vec4(mix(c, vec3(0.2, 0.75, 0.9), 0.4 * smoothstep(0.007, 0.003, survey(p))), 1.0);
  }
`

/** Red is the height, green how rough: water shines, ground does not. */
const RELIEF = /* glsl */ `
  ${LAND}
  vec4 paint(vec3 p) {
    float dry = smoothstep(0.0, 0.006, shore(p));
    return vec4(mix(dry * (0.2 + 0.3 * ridges(p * 6.0, 5)), 0.4, ice(p)), mix(0.5, 1.0, max(dry, ice(p))), 0.0, 1.0);
  }
`

/** By night: the survey grid, and laboratories that never close. */
const LIGHTS = /* glsl */ `
  ${LAND}
  vec4 paint(vec3 p) {
    float dry = smoothstep(0.0, 0.006, shore(p));
    Plot q = plot(p, 38.0);
    vec2 edge = min(q.at, 1.0 - q.at);
    float streets = smoothstep(0.14, 0.05, min(edge.x, edge.y)) * step(0.5, q.built) * 0.35;
    float labs = step(q.roll.x, 0.3) * step(0.5, q.built) * step(0.18, min(edge.x, edge.y)) * (0.4 + 0.8 * q.roll.y);
    float grid = smoothstep(0.007, 0.002, survey(p)) * 0.28;
    vec3 c = vec3(0.25, 0.8, 1.0) * grid + dry * (vec3(0.3, 0.75, 1.0) * streets + mix(vec3(0.55, 0.9, 1.0), vec3(1.0, 0.95, 0.85), q.roll.z) * labs);
    return vec4(c * 1.3, 1.0);
  }
`

/** Thin, combed weather. */
const WEATHER = /* glsl */ `
  vec4 paint(vec3 p) {
    vec3 q = p * vec3(2.0, 4.6, 2.0);
    float cover = fbm(q + 1.4 * fbm(q * 0.8 + 5.0, 4) + 60.0, 7);
    return vec4(vec3(0.6 * smoothstep(0.16, 0.62, cover)), 1.0);
  }
`

/** Nextera: a blue world laid out in squares, circled by research arrays that all face one way. */
const nextera: OrbitWorld = {
  describe:
    'Nextera from orbit: a bright blue world ruled into squares by its laboratories and survey lines. A circle of blue research arrays goes round it, all turned the same way, with a great dish and a white gantry of square frames among them.',
  framing: { fit: [17.2, 11.8], yaw: 0, pitch: 0.3 },
  sun: SUN,
  stillAt: STILL,
  build({ kit, style, detail, paint }) {
    const fine = detail === 'full'
    const group = new Group()
    const ball = kit.own(new SphereGeometry(10, fine ? 128 : 64, fine ? 80 : 40))
    const relief = paint({ width: 1024, glsl: RELIEF })
    const body = new Mesh(
      ball,
      nightLit(kit, {
        map: paint({ width: 1024, glsl: GROUND, color: true }),
        bumpMap: relief,
        bumpScale: 1.6,
        roughnessMap: relief,
        emissive: '#ffffff',
        emissiveMap: paint({ width: 1024, glsl: LIGHTS, color: true }),
      }),
    )
    const clouds = new Mesh(ball, nightLit(kit, { alphaMap: paint({ width: 1024, glsl: WEATHER }), transparent: true, depthWrite: false }))
    clouds.scale.setScalar(1.012)
    group.add(body, clouds, airRim(kit, 10, style.rim, SUN, 0.3))

    const facing = new Vector3(...FACING)
    const arrays = Array.from({ length: PLACES - GANTRY }, (_, i) => (i === DISH ? greatDish(kit) : researchArray(kit)))
    for (const { whole } of arrays) {
      whole.lookAt(facing)
    }
    const gantry = squareGantry(kit, style)
    gantry.whole.name = 'gantry'
    group.add(...arrays.map(({ whole }) => whole), gantry.whole)

    /** Where a place on the circle is by now. */
    const put = (thing: Group, slot: number, at: number) => {
      const round = 0.62 + (slot / PLACES) * Math.PI * 2 - ((at - STILL) / LAP) * Math.PI * 2
      const [x, z] = [Math.cos(round) * OUT, Math.sin(round) * OUT]
      thing.position.set(x * Math.cos(LEAN), x * Math.sin(LEAN), z)
    }
    const [calm, bright] = [new Color(style.rim).multiplyScalar(0.8), new Color('#ffffff')]

    return {
      group,
      pose(at) {
        body.rotation.y = (at - STILL) * 0.012
        clouds.rotation.y = (at - STILL) * 0.016
        put(gantry.whole, 0, at)
        gantry.pod.position.z = 2.3 * Math.sin(at * 0.16)
        arrays.forEach(({ whole, edge }, i) => {
          put(whole, (GANTRY + 1) / 2 + i, at)
          // How long since the signal passed this one.
          const since = (((at / SIGNAL - i / arrays.length) % 1) + 1) % 1
          edge.color.lerpColors(calm, bright, Math.exp(-since * 9) * Math.min(1, since * 60))
        })
      },
    }
  },
}

/** A tilted face ruled into cells, on a white yoke. It faces +z. The ruling lights up by itself. */
function researchArray(kit: Kit): { whole: Group; edge: MeshBasicMaterial } {
  const parts = new Group()
  const white = kit.paint('#f1f5f9')
  const edge = kit.own(new MeshBasicMaterial())
  kit.add(parts, kit.box, kit.paint('#1a66ad'), [0, 0, 0], [2.5, 1.56, 0.06])
  for (const x of [-1.25, -0.42, 0.42, 1.25]) kit.add(parts, kit.box, edge, [x, 0, 0.01], [0.07, 1.63, 0.08])
  for (const y of [-0.78, 0, 0.78]) kit.add(parts, kit.box, edge, [0, y, 0.01], [2.57, 0.07, 0.08])
  kit.add(parts, kit.box, white, [0, 0, -0.14], [0.2, 1.2, 0.2])
  kit.add(parts, kit.box, white, [0, 0, -0.3], [0.34, 0.34, 0.3])
  const whole = kit.bake(parts)
  whole.name = 'array'
  return { whole, edge }
}

/** The dish past the berth on the way in, turned as the arrays are. Its rim lights up as they do. */
function greatDish(kit: Kit): { whole: Group; edge: MeshBasicMaterial } {
  const parts = new Group()
  const white = kit.paint('#f1f5f9')
  const edge = kit.own(new MeshBasicMaterial())
  const curve = [0, 0.4, 0.8, 1.2, 1.55].map((out) => new Vector2(out, 0.24 * out * out))
  const bowl = kit.own(new LatheGeometry(curve, 32))
  kit.add(parts, bowl, kit.own(new MeshLambertMaterial({ color: '#dbe7f0', side: DoubleSide })), [0, 0, 0], [1, 1, 1]).rotation.x = Math.PI / 2
  kit.add(parts, kit.own(new TorusGeometry(1.55, 0.05, 6, 40)), edge, [0, 0, 0.58], [1, 1, 1])
  for (let i = 0; i < 3; i++) {
    const strut = new Group()
    strut.rotation.z = (i / 3) * Math.PI * 2
    kit.add(strut, kit.box, white, [0, 0.6, 0.94], [0.05, 0.05, 1.42]).rotation.x = 1.02
    parts.add(strut)
  }
  kit.add(parts, kit.ball, edge, [0, 0, 1.3], [0.17, 0.17, 0.17])
  kit.add(parts, kit.box, white, [0, 0, -0.3], [0.4, 0.4, 0.6])
  const whole = kit.bake(parts)
  whole.name = 'dish'
  return { whole, edge }
}

/** The gantries over the road on the way in, one behind another: thin white squares, all alike, and a pod going through. */
function squareGantry(kit: Kit, style: PlanetStyle): { whole: Group; pod: Group } {
  const parts = new Group()
  const white = kit.paint('#f1f5f9')
  const line = kit.light(style.rim)
  const half = 1.55
  const corners: [number, number, number][] = []
  for (let i = 0; i < 4; i++) {
    const z = (i - 1.5) * 1.25
    for (const side of [-1, 1]) {
      kit.add(parts, kit.box, white, [side * half, 0, z], [0.24, half * 2 + 0.24, 0.24])
      kit.add(parts, kit.box, white, [0, side * half, z], [half * 2 + 0.24, 0.24, 0.24])
      kit.add(parts, kit.box, line, [side * (half - 0.14), 0, z], [0.04, half * 2 - 0.3, 0.1])
      kit.add(parts, kit.box, line, [0, side * (half - 0.14), z], [half * 2 - 0.3, 0.04, 0.1])
    }
  }
  for (const x of [-1, 1]) for (const y of [-1, 1]) {
    kit.add(parts, kit.box, white, [x * half, y * half, 0], [0.13, 0.13, 3.75])
    corners.push([x * half, y * half, 1.95])
  }
  const pod = new Group()
  const hull = new Group()
  kit.add(hull, kit.box, white, [0, 0, 0], [0.5, 0.34, 0.8])
  kit.add(hull, kit.box, line, [0, 0.02, 0], [0.52, 0.08, 0.82])
  pod.add(kit.bake(hull))
  const whole = new Group()
  whole.add(kit.bake(parts), lampGlow(kit, style.rim, 0.9, corners), pod)
  // Seen from a corner, so the squares show one behind another.
  whole.rotation.set(0.12, -0.62, 0)
  return { whole, pod }
}

export default nextera
