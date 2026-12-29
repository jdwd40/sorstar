import { Group, Mesh, MeshLambertMaterial, SphereGeometry, TorusGeometry, Vector3 } from 'three'
import type { Kit } from '../../../flight/highway/kit'
import type { PlanetStyle } from '../../../ui/planetStyle'
import { airRim, nightLit } from '../globe'
import type { OrbitWorld } from '../world'

const SUN = [-0.72, 0.42, 0.62] as const
/** The wheel goes round above the equator, a little tilted, in this many seconds. */
const WHEEL_LAP = 260
const WHEEL_OUT = 13.6
/** How long a carrier is on its way out before it is lost to sight. */
const PASSAGE = 34
/**
 * The relay goes round three times to the wheel's one. An odd number, started
 * from the right place, keeps it well away whenever their paths cross.
 */
const RELAY_START = 1.04

/** Where the wheel is on its way round. */
function wheelAt(at: number, into: Vector3): Vector3 {
  const round = 0.62 + (at / WHEEL_LAP) * Math.PI * 2
  return into.set(Math.sin(round) * WHEEL_OUT, 3.4 * Math.cos(round - 0.9), Math.cos(round) * WHEEL_OUT)
}

/** The lie of the land, the same for every map. */
const LAND = /* glsl */ `
  struct Lie {
    float land;    // above 0 is land, up to about 0.6
    float hills;   // 0 to 1
    float river;   // rivers run where this is near 0
    float fertile; // near water, away from hills and ice
  };
  Lie survey(vec3 p) {
    Lie l;
    vec3 bend = vec3(fbm(p * 1.7 + 4.0, 3), fbm(p * 1.7 + 31.0, 3), fbm(p * 1.7 + 57.0, 3));
    l.land = fbm(p * 1.55 + bend * 0.75 + 9.2, 8) + 0.045;
    l.river = abs(noise(p * 4.2 + fbm(p * 7.0, 3) * 0.9 + 20.0));
    l.hills = smoothstep(0.62, 0.86, ridges(p * 2.6 + 2.0, 6)) * smoothstep(0.05, 0.2, l.land);
    float wet = max(smoothstep(0.3, 0.04, l.land), smoothstep(0.3, 0.05, l.river));
    l.fertile = wet * smoothstep(0.004, 0.02, l.land) * (1.0 - l.hills) * smoothstep(0.88, 0.74, abs(p.y));
    return l;
  }
`

const GROUND = /* glsl */ `
  ${LAND}
  // Strips of crops, each cell of the patchwork laid out its own way.
  vec3 fields(vec3 p) {
    vec2 big = cells(p * 9.0);
    float turn = big.y * 6.283;
    vec3 a = normalize(cross(p, vec3(sin(turn), cos(turn), 0.3)));
    vec2 at = vec2(dot(p, a) * 46.0, dot(p, cross(p, a)) * 26.0);
    vec3 plot = vec3(floor(at), floor(big.y * 97.0));
    vec3 roll = scatter(plot);
    vec3 tone = roll.x < 0.36 ? vec3(0.07, 0.3, 0.045) : roll.x < 0.62 ? vec3(0.2, 0.42, 0.07) : roll.x < 0.82 ? vec3(0.6, 0.5, 0.13) : vec3(0.04, 0.2, 0.08);
    vec2 edge = abs(fract(at) - 0.5);
    float hedge = smoothstep(0.5, 0.42, edge.x) * smoothstep(0.5, 0.45, edge.y);
    return tone * (0.75 + 0.5 * roll.y) * mix(0.5, 1.0, hedge) * mix(0.5, 1.0, smoothstep(0.0, 0.06, big.x));
  }
  vec4 paint(vec3 p) {
    Lie l = survey(p);
    float cold = abs(p.y) + 0.06 * fbm(p * 6.0, 4);
    vec3 sea = mix(vec3(0.02, 0.2, 0.25), vec3(0.006, 0.06, 0.14), smoothstep(0.0, -0.14, l.land));
    sea = mix(sea, vec3(0.08, 0.4, 0.36), smoothstep(-0.02, 0.0, l.land) * 0.7);
    float patchy = fbm(p * 14.0, 4);
    vec3 ground = mix(vec3(0.025, 0.15, 0.05), vec3(0.09, 0.25, 0.06), smoothstep(-0.3, 0.3, patchy));
    ground = mix(ground, vec3(0.3, 0.29, 0.12), smoothstep(0.24, 0.42, l.land + 0.12 * patchy));
    float farmed = smoothstep(0.2, 0.32, l.fertile + 0.22 * noise(p * 6.0));
    if (farmed > 0.0) ground = mix(ground, fields(p), farmed);
    ground = mix(ground, mix(vec3(0.17, 0.15, 0.09), vec3(0.4, 0.37, 0.3), smoothstep(0.2, 0.9, l.hills)), smoothstep(0.02, 0.35, l.hills));
    ground = mix(ground, vec3(0.8, 0.85, 0.86), smoothstep(0.93, 1.0, l.hills) * 0.8);
    // Rivers widen into deltas as they come down to the sea.
    float width = mix(0.014, 0.05, smoothstep(0.09, 0.005, l.land));
    ground = mix(ground, vec3(0.02, 0.22, 0.25), smoothstep(width, width * 0.5, l.river) * smoothstep(0.2, 0.14, l.land) * (1.0 - l.hills));
    vec3 c = mix(sea, ground, smoothstep(0.0, 0.006, l.land));
    return vec4(mix(c, vec3(0.78, 0.86, 0.88), smoothstep(0.92, 0.95, cold)), 1.0);
  }
`

/** Red is the height, green how rough: water shines, ground does not. */
const RELIEF = /* glsl */ `
  ${LAND}
  vec4 paint(vec3 p) {
    Lie l = survey(p);
    float dry = smoothstep(0.0, 0.006, l.land);
    return vec4(dry * (0.1 + 0.25 * clamp(l.land, 0.0, 0.5) + 0.6 * l.hills * ridges(p * 5.0 + 2.0, 6)), mix(0.45, 1.0, dry), 0.0, 1.0);
  }
`

/** Towns along the coasts and rivers, with roads between them. */
const TOWNS = /* glsl */ `
  ${LAND}
  vec4 paint(vec3 p) {
    float lived = smoothstep(0.12, 0.5, survey(p).fertile);
    float region = smoothstep(0.0, 0.45, noise(p * 3.6 + 70.0));
    float town = smoothstep(0.34, 0.8, noise(p * 40.0)) * 1.5 + 0.6 * smoothstep(0.42, 0.75, noise(p * 95.0));
    float road = smoothstep(0.03, 0.0, cells(p * 9.0).x) * 0.12;
    return vec4(mix(vec3(1.0, 0.62, 0.25), vec3(1.0, 0.86, 0.6), town) * 1.8 * (town + road) * lived * (0.08 + region), 1.0);
  }
`

/** Weather in bands, with streaks pulled out along them. */
const WEATHER = /* glsl */ `
  vec4 paint(vec3 p) {
    vec3 q = p * vec3(1.6, 3.4, 1.6);
    vec3 bend = vec3(fbm(q + 3.0, 3), fbm(q + 19.0, 3), fbm(q + 41.0, 3));
    float cover = fbm(q * 1.3 + bend * 1.5, 7);
    float belt = 0.09 * cos(p.y * 9.0);
    return vec4(vec3(0.92 * smoothstep(0.05, 0.45, cover + belt)), 1.0);
  }
`

/** Eden Prime: fields and river towns under drifting weather, and the greenhouse wheel seen on the way in. */
const eden: OrbitWorld = {
  describe:
    'Eden Prime from orbit: a green world of patchwork fields, blue-green seas and drifting cloud. A spoked wheel of lit greenhouses turns above it, and town lights show on its night side.',
  framing: { fit: [18.1, 11.8], yaw: 0, pitch: 0.2 },
  sun: SUN,
  stillAt: 30,
  build({ kit, style, detail, random, paint }) {
    const fine = detail === 'full'
    const group = new Group()
    const ball = kit.own(new SphereGeometry(10, fine ? 128 : 64, fine ? 80 : 40))
    const relief = paint({ width: 1024, glsl: RELIEF })
    const body = new Mesh(
      ball,
      nightLit(kit, {
        map: paint({ width: 2048, glsl: GROUND, color: true }),
        bumpMap: relief,
        bumpScale: 5,
        roughnessMap: relief,
        emissive: '#ffffff',
        emissiveMap: paint({ width: 1024, glsl: TOWNS, color: true }),
      }),
    )
    const clouds = new Mesh(ball, nightLit(kit, { alphaMap: paint({ width: 1024, glsl: WEATHER }), transparent: true, depthWrite: false }))
    clouds.scale.setScalar(1.014)
    group.add(body, clouds, airRim(kit, 10, style.rim, SUN, 0.5))

    const wheel = greenhouseWheel(kit, style, fine)
    const relay = relaySatellite(kit)
    wheel.whole.name = 'wheel'
    relay.whole.name = 'relay'
    group.add(wheel.whole, relay.whole)

    const passing = new Group()
    passing.name = 'passing'
    group.add(passing)
    const carrier = produceCarrier(kit, style)
    passing.add(carrier)
    // When carriers leave, and how steeply. Uneven, so no pattern shows; the list comes round after an hour or so.
    const leaves: { at: number; climb: number }[] = []
    let next = 22
    for (let i = 0; i < 48; i++) {
      leaves.push({ at: next, climb: 0.35 + random() * 0.9 })
      next += PASSAGE + 12 + random() * 70
    }
    const [from, out, way, ahead] = Array.from({ length: 4 }, () => new Vector3())
    const axle = new Vector3(0, 0, 1).applyEuler(wheel.whole.rotation)
    /** Puts a carrier `far` along its way: straight out of the hub, clear of the rim, then off round the planet. */
    const along = (far: number, into: Vector3) =>
      into.copy(from).addScaledVector(out, 1.8 * (1 - Math.exp(-far / 1.2))).addScaledVector(way, (far * far) / (far + 4))

    return {
      group,
      pose(at) {
        body.rotation.y = 0.4 + at * 0.012
        clouds.rotation.y = at * 0.0165
        wheelAt(at, wheel.whole.position)
        wheel.turning.rotation.z = at * 0.09

        const round = RELAY_START + (at / WHEEL_LAP) * Math.PI * 6
        relay.whole.position.set(Math.cos(round) * 11.6, Math.sin(round) * 9.4, Math.sin(round) * 7)
        relay.whole.rotation.set(0.4, round, 0.2)
        relay.lamp.visible = at % 2.6 < 0.35

        const now = at % next
        const trip = leaves.find((one) => now >= one.at && now < one.at + PASSAGE)
        carrier.visible = trip !== undefined
        if (!trip) return
        const flown = now - trip.at
        wheelAt(at - flown, from)
        // Each part of the way leads off from the planet or along it, never in, and none towards the player.
        out.copy(axle).multiplyScalar(axle.dot(from) < 0 ? -1 : 1)
        way.set(from.z, 0, -from.x).normalize()
        if (way.z > 0) way.negate()
        way.y = from.y < 0 ? -trip.climb : trip.climb
        // Nor back through the wheel.
        way.addScaledVector(out, Math.max(0, -way.dot(out))).normalize()
        // It sets off with the wheel's own speed, so the wheel does not run into it.
        from.copy(wheel.whole.position)
        const far = 0.12 * flown + 0.035 * flown * flown
        along(far, carrier.position)
        carrier.lookAt(along(far + 0.1, ahead))
      },
    }
  },
}

/** The wheel over the port on the way in: a white rim and spokes, and bays of growing green round it. */
function greenhouseWheel(kit: Kit, style: PlanetStyle, fine: boolean): { whole: Group; turning: Group } {
  const white = kit.paint('#e2e8f0')
  const grey = kit.paint('#94a3b8')
  // Lit from inside, so they show on the dark side too.
  const bays = [style.core, style.rim].map((color) => kit.own(new MeshLambertMaterial({ color, emissive: color, emissiveIntensity: 0.45 })))
  const parts = new Group()
  const across = 2.7
  kit.add(parts, kit.own(new TorusGeometry(across, 0.15, fine ? 10 : 6, fine ? 72 : 36)), white, [0, 0, 0], [1, 1, 1])
  kit.add(parts, kit.own(new TorusGeometry(across * 0.62, 0.05, 6, fine ? 48 : 24)), grey, [0, 0, 0], [1, 1, 1])
  for (let i = 0; i < 12; i++) {
    const round = (i / 12) * Math.PI * 2
    const [x, y] = [Math.cos(round), Math.sin(round)]
    // A house of glass on the rim, lit by what grows in it, and the band that holds it.
    kit.add(parts, kit.ball, bays[i % 2], [x * across, y * across, 0], [0.36, 0.5, 0.42]).rotation.z = round
    if (fine) kit.add(parts, kit.box, white, [x * across, y * across, 0], [0.76, 0.07, 0.88]).rotation.z = round
  }
  for (let i = 0; i < 3; i++) kit.add(parts, kit.box, white, [0, 0, 0], [across * 2, 0.13, 0.13]).rotation.z = (i / 3) * Math.PI
  const turning = kit.bake(parts)

  // The hub keeps still, with the dock the carriers leave from.
  const still = new Group()
  kit.add(still, kit.tube, grey, [0, 0, 0], [0.32, 0.9, 0.32]).rotation.x = Math.PI / 2
  kit.add(still, kit.tube, white, [0, 0, 0.62], [0.2, 0.5, 0.2]).rotation.x = Math.PI / 2
  kit.add(still, kit.box, kit.light('#fef3c7'), [0, 0, 0.9], [0.22, 0.22, 0.06])

  const whole = new Group()
  whole.add(turning, kit.bake(still))
  // Always three-quarters on to where the player starts.
  whole.rotation.set(-0.28, 0.62, 0)
  return { whole, turning }
}

function relaySatellite(kit: Kit): { whole: Group; lamp: Mesh } {
  const parts = new Group()
  const steel = kit.paint('#cbd5e1')
  kit.add(parts, kit.box, steel, [0, 0, 0], [0.26, 0.26, 0.42])
  kit.add(parts, kit.cone, steel, [0, 0.3, 0], [0.24, 0.16, 0.24]).rotation.x = Math.PI
  for (const side of [-1, 1]) {
    kit.add(parts, kit.box, kit.paint('#2563eb'), [side * 0.62, 0, 0], [0.8, 0.03, 0.34])
    kit.add(parts, kit.box, steel, [side * 0.18, 0, 0], [0.2, 0.04, 0.04])
  }
  const whole = new Group()
  whole.add(kit.bake(parts))
  const lamp = kit.add(whole, kit.ball, kit.light('#fca5a5'), [0, -0.18, 0], [0.07, 0.07, 0.07])
  return { whole, lamp }
}

/** Three green holds on a spine, engine first in the way it does not go. */
function produceCarrier(kit: Kit, style: PlanetStyle): Group {
  const parts = new Group()
  const white = kit.paint('#e2e8f0')
  kit.add(parts, kit.box, white, [0, 0, 0], [0.08, 0.08, 1.1])
  kit.add(parts, kit.box, white, [0, 0.02, 0.58], [0.2, 0.18, 0.22])
  for (const z of [-0.3, 0, 0.3]) kit.add(parts, kit.tube, kit.paint(style.core), [0, 0, z], [0.13, 0.25, 0.13]).rotation.x = Math.PI / 2
  kit.add(parts, kit.box, kit.light('#a7f3d0'), [0, 0, -0.6], [0.14, 0.1, 0.05])
  kit.haze(parts, '#a7f3d0', 0.8, [0, 0, -0.66], [0.7, 0.7])
  return kit.bake(parts)
}

export default eden
