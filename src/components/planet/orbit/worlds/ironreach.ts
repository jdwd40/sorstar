import { AdditiveBlending, BufferGeometry, Color, Float32BufferAttribute, Group, Mesh, MeshBasicMaterial, Points, PointsMaterial, TorusGeometry, Vector3 } from 'three'
import { nightLit, unevenBall } from '../globe'
import { noise3 } from '../noise'
import type { OrbitWorld } from '../world'

/** Radius of the loading ring. The rock reaches about 11 at its longest, so the ring clears it all the way round. */
const RING = 14
/** The barge's lane, outside the tip of every gantry jib. */
const LANE = 17.3
/** Seconds for the barge to go once round. */
const LAP = 260
/** Seconds between shift changes, and when in each the three flashes come. */
const SHIFT = 48
const FLASHES = [5, 7.6, 10.2] as const
const FLASH_S = 1.8
/** Seconds for the loading lights to travel one lamp group along. */
const CHASE_S = 2.6
const LAMP_GROUPS = 4

type Spot = readonly [x: number, y: number, z: number, radius: number]

const unit = (x: number, y: number, z: number): [number, number, number] => {
  const long = Math.hypot(x, y, z) || 1
  return [x / long, y / long, z / long]
}
const angle = (a: readonly number[], x: number, y: number, z: number): number => Math.acos(Math.min(1, Math.max(-1, a[0] * x + a[1] * y + a[2] * z)))
const smooth = (from: number, to: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - from) / (to - from)))
  return t * t * (3 - 2 * t)
}
const glsl = (n: number): string => (Number.isInteger(n) ? `${n}.0` : n.toFixed(5))
const vec3 = (v: readonly number[]): string => `vec3(${glsl(v[0])}, ${glsl(v[1])}, ${glsl(v[2])})`
const list = (kind: string, name: string, items: readonly string[]): string => `const ${kind} ${name}[${items.length}] = ${kind}[${items.length}](${items.join(', ')});`
const tone = (hex: string): string => vec3(new Color(hex).toArray())

/** How many benches a mine cut steps down by, and how deep it goes. */
const BENCHES = 4
const CUT_DEPTH = 1.25
/** A cut is this much of its size along the seam, and this much across it. */
const LONG = 1.45
const ACROSS = 0.78

/**
 * Ironreach Colony from orbit: a dark, airless rock with open-cast mines cut
 * into it, and the loading ring the first miners bolted on before they built
 * anywhere to sleep. Nothing here reads or changes the game: it is a picture.
 */
const ironreach: OrbitWorld = {
  describe:
    'Ironreach Colony from orbit: a dark, cratered rock with stepped mine cuts and amber work lights, inside a ring of ore docks and gantries. A tug tows an ore barge slowly round it.',
  framing: { fit: [18.5, 9.5], yaw: 0.55, pitch: 0.2 },
  sun: [0.85, 0.42, 0.55],
  stillAt: 38,
  build({ kit, style, detail, random, paint }) {
    const full = detail === 'full'
    const tilt = ((style.ringTilt ?? -10) * Math.PI) / 180

    // --- Where things are on the rock -----------------------------------------
    const anywhere = (): [number, number, number] => unit(random() * 2 - 1, random() * 2 - 1, random() * 2 - 1)
    const craters: Spot[] = [
      // Two old impacts on the face the camera starts at, then wherever they fell.
      [...unit(-0.1, -0.3, 1), 0.3],
      [...unit(-0.85, -0.2, 0.3), 0.36],
      ...Array.from({ length: 24 }, (_, i) => [...anywhere(), i < 4 ? 0.28 + random() * 0.2 : 0.07 + random() * 0.16] as const),
    ]
    // The mines are cut where the camera starts, north and south of the ring, and one on the far side.
    const cuts: Spot[] = [
      [...unit(0.55, 0.52, 0.66), 0.3],
      [...unit(-0.62, 0.3, 0.72), 0.2],
      [...unit(0.9, -0.42, -0.2), 0.22],
      [...unit(-0.6, 0.45, -0.66), 0.26],
    ]
    // A cut follows its seam, so it is longer one way than the other. This is the long way, along the ground.
    const grain = cuts.map(([x, y, z]) => {
      const [a, b, c] = anywhere()
      const along = a * x + b * y + c * z
      return unit(a - x * along, b - y * along, c - z * along)
    })
    const cutEdge = cuts.map((cut) => Math.cos(cut[3] * LONG * 1.1))
    /** How far into cut `i` a place is: under 0 outside it, 1 at the middle. The same sum is painted, below. */
    const into = (i: number, x: number, y: number, z: number): number => {
      const [cx, cy, cz, r] = cuts[i]
      const facing = x * cx + y * cy + z * cz
      if (facing < cutEdge[i]) return -1
      const [qx, qy, qz] = [x - cx * facing, y - cy * facing, z - cz * facing]
      const long = qx * grain[i][0] + qy * grain[i][1] + qz * grain[i][2]
      const across = Math.sqrt(Math.max(0, qx * qx + qy * qy + qz * qz - long * long))
      return 1 - Math.hypot(long / (r * LONG), across / (r * ACROSS))
    }
    const towns: Spot[] = cuts.flatMap(([x, y, z, r], i) =>
      Array.from({ length: i === 0 ? 5 : 4 }, () => {
        const [a, b, c] = anywhere()
        return [...unit(x + a * r * 1.9, y + b * r * 1.9, z + c * r * 1.9), 0.06 + random() * 0.05] as const
      }),
    )
    // Where the ring is bolted on: three footings in the ring's own plane.
    const footings = [0.5, 0.5 + (Math.PI * 2) / 3, 0.5 + (Math.PI * 4) / 3]
    const onRing = (round: number): [number, number, number] => {
      const [x, z] = [Math.cos(round), Math.sin(round)]
      return [x * Math.cos(tilt), x * Math.sin(tilt), z]
    }
    // A service road is the short way over the rock between two places.
    const roads: [readonly number[], readonly number[]][] = [
      ...towns.map((town, i) => [town, cuts[Math.min(cuts.length - 1, i < 5 ? 0 : 1 + Math.floor((i - 5) / 4))]] as [Spot, Spot]),
      ...footings.map((round) => {
        const foot = onRing(round)
        const nearest = [...cuts].sort((a, b) => angle(a, ...foot) - angle(b, ...foot))[0]
        return [foot, nearest] as [readonly number[], Spot]
      }),
    ]

    // --- The rock ----------------------------------------------------------------
    const lump = noise3(11)
    const craterEdge = craters.map((crater) => Math.cos(crater[3] * 1.6))
    const reach = (x: number, y: number, z: number): number => {
      const long = 1 / Math.hypot(x / 1.22, y / 0.84, z / 0.98)
      // Bumps finer than these are left to the painted relief: this is asked three times for every corner.
      let r = long * (8.6 + 1.5 * lump(x * 1.4, y * 1.4, z * 1.4) + 0.55 * lump(x * 4.5, y * 4.5, z * 4.5))
      for (let i = 0; i < craters.length; i++) {
        const crater = craters[i]
        if (crater[0] * x + crater[1] * y + crater[2] * z < craterEdge[i]) continue
        const t = angle(crater, x, y, z) / crater[3]
        const deep = crater[3] * 2.4
        r += -deep * (1 - smooth(0.25, 1, t)) + deep * 0.28 * Math.exp(-(((t - 1.05) / 0.16) ** 2))
      }
      for (let i = 0; i < cuts.length; i++) {
        const deep = into(i, x, y, z)
        if (deep > 0) r -= (CUT_DEPTH * Math.ceil(deep * BENCHES)) / BENCHES
      }
      return r
    }
    const shape = unevenBall(kit, full ? 224 : 112, reach)

    const places = /* glsl */ `
      ${list('vec4', 'CRATERS', craters.map((c) => `vec4(${c.map(glsl).join(', ')})`))}
      ${list('vec4', 'CUTS', cuts.map((c) => `vec4(${c.map(glsl).join(', ')})`))}
      ${list('vec3', 'GRAIN', grain.map(vec3))}
      ${list('vec4', 'TOWNS', towns.map((c) => `vec4(${c.map(glsl).join(', ')})`))}
      ${list('vec3', 'ROAD_FROM', roads.map(([from]) => vec3(from)))}
      ${list('vec3', 'ROAD_TO', roads.map(([, to]) => vec3(to)))}
      float away(vec3 p, vec3 q) { return acos(clamp(dot(p, q), -1.0, 1.0)); }
      // How far into a mine cut p is: 0 outside, rising to 1 at the bottom. x is the nearest cut's.
      float cut(vec3 p) {
        float into = 0.0;
        for (int i = 0; i < ${cuts.length}; i++) {
          float facing = dot(p, CUTS[i].xyz);
          if (facing <= 0.0) continue;
          vec3 q = p - CUTS[i].xyz * facing;
          float along = dot(q, GRAIN[i]);
          float across = sqrt(max(0.0, dot(q, q) - along * along));
          into = max(into, 1.0 - length(vec2(along / (CUTS[i].w * ${glsl(LONG)}), across / (CUTS[i].w * ${glsl(ACROSS)}))));
        }
        return into;
      }`
    const surface = paint({
      width: 1024,
      color: true,
      glsl: /* glsl */ `
        ${places}
        vec4 paint(vec3 p) {
          vec3 rock = mix(${tone(style.shade)}, ${tone('#a08a6c')}, clamp(0.5 + 0.9 * fbm(p * 3.0, 5), 0.0, 1.0));
          rock *= 1.25 * (0.8 + 0.45 * fbm(p * 14.0 + 3.0, 4));
          // Old cracks in the rock, darker.
          rock *= 0.78 + 0.22 * smoothstep(0.0, 0.07, cells(p * 9.0).x);
          for (int i = 0; i < ${craters.length}; i++) {
            float t = away(p, CRATERS[i].xyz) / CRATERS[i].w;
            // A dark floor, a pale rim, and rays of thrown dust.
            rock *= mix(0.62, 1.0, smoothstep(0.3, 0.95, t));
            rock += 0.022 * exp(-pow((t - 1.05) / 0.14, 2.0)) * (0.5 + noise(p * 20.0));
          }
          // Seams of ore, bright where the rock is bare.
          float seam = smoothstep(0.76, 0.82, ridges(p * 3.0 + 5.0, 4)) * smoothstep(0.0, 0.3, noise(p * 1.7 + 9.0));
          rock = mix(rock, ${tone('#b5652a')}, 0.55 * seam);
          float into = cut(p);
          if (into > 0.0) {
            float bench = fract(into * ${glsl(BENCHES)});
            // Each bench is swept ground, its wall in shadow and its lip pale with dust. The seam shows in the walls.
            vec3 cutRock = mix(${tone('#b9a17c')}, ${tone('#c2742f')}, 0.75 * smoothstep(0.55, 0.85, ridges(p * 7.0, 3)));
            cutRock *= 0.8 + 0.25 * fbm(p * 40.0, 3);
            // The wall of each bench is at its low edge: dark. Its lip is pale with dust.
            cutRock *= 0.5 + 0.5 * smoothstep(0.0, 0.3, bench);
            cutRock += 0.06 * smoothstep(0.88, 1.0, bench);
            rock = mix(rock, cutRock, smoothstep(0.0, 0.04, into));
          }
          return vec4(rock, 1.0);
        }`,
    })
    const relief = paint({
      width: 1024,
      glsl: /* glsl */ `
        vec4 paint(vec3 p) {
          float high = 0.5 + 0.3 * fbm(p * 22.0, 5) + 0.12 * smoothstep(0.0, 0.05, cells(p * 9.0).x);
          // Small craters everywhere, too small to model.
          vec2 pock = cells(p * 26.0);
          high -= 0.25 * step(0.72, pock.y) * smoothstep(0.25, 0.5, pock.x);
          return vec4(vec3(high), 1.0);
        }`,
    })
    // Work lights: lamps on the mine benches, a few windows in each settlement, and the roads between.
    const lights = paint({
      width: 1024,
      glsl: /* glsl */ `
        ${places}
        vec4 paint(vec3 p) {
          float lit = 0.0;
          float lamps = smoothstep(0.3, 0.5, noise(p * 38.0));
          float into = cut(p);
          float bench = fract(into * ${glsl(BENCHES)});
          lit += step(0.001, into) * lamps * smoothstep(0.7, 0.9, bench) * 0.9;
          for (int i = 0; i < ${towns.length}; i++) {
            float t = away(p, TOWNS[i].xyz) / TOWNS[i].w;
            lit += smoothstep(1.0, 0.3, t) * smoothstep(0.18, 0.4, noise(p * 55.0 + float(i)));
          }
          for (int i = 0; i < ${roads.length}; i++) {
            vec3 a = ROAD_FROM[i], b = ROAD_TO[i];
            float span = dot(a, b);
            float off = abs(dot(p, normalize(cross(a, b))));
            float along = step(span, dot(p, a)) * step(span, dot(p, b));
            // Lamp posts along the road, not a painted line.
            lit += along * smoothstep(0.006, 0.002, off) * (0.12 + 0.8 * smoothstep(0.25, 0.5, noise(p * 30.0)));
          }
          // Prospectors' camps, a lamp or two each, anywhere on the rock.
          vec2 camp = cells(p * 34.0);
          lit += step(0.94, camp.y) * smoothstep(0.42, 0.6, camp.x) * 0.7;
          return vec4(vec3(min(lit, 1.0)), 1.0);
        }`,
    })
    const body = new Mesh(
      shape,
      nightLit(kit, { map: surface, bumpMap: relief, bumpScale: full ? 7 : 4, emissive: style.detail, emissiveMap: lights, emissiveIntensity: 2.4 }),
    )
    body.castShadow = body.receiveShadow = true

    // --- The ring -----------------------------------------------------------------
    const iron = kit.paint(style.shade)
    const rust = kit.paint('#7a4a22')
    const plate = kit.paint(style.core)
    const fixed = new Group()
    /** Adds a part at an angle round the ring: `out` from the middle, `up` from the ring's plane, long side along `out`. */
    const part = (parent: Group, material: Parameters<typeof kit.add>[2], round: number, out: number, up: number, size: readonly [number, number, number], shape: BufferGeometry = kit.box): Mesh => {
      const mesh = kit.add(parent, shape, material, [Math.cos(round) * out, up, Math.sin(round) * out], size)
      mesh.rotation.y = -round
      return mesh
    }
    const around = full ? 144 : 72
    for (const [radius, up, thick] of [[RING - 0.32, 0, 0.11], [RING + 0.32, 0, 0.11], [RING, 0.34, 0.07]] as const) {
      const rail = kit.add(fixed, kit.own(new TorusGeometry(radius, thick, 6, around)), rust, [0, up, 0], [1, 1, 1])
      rail.rotation.x = Math.PI / 2
    }
    const ties = full ? 120 : 48
    for (let i = 0; i < ties; i++) {
      const round = (i / ties) * Math.PI * 2
      part(fixed, iron, round, RING, 0, [0.7, 0.05, 0.07])
      if (full) part(fixed, iron, round, RING, 0.18, [0.05, 0.34, 0.05])
    }
    // Bolted to the rock: a strut from each footing out to the ring.
    for (const round of footings) {
      const ground = reach(...onRing(round)) - 0.4
      part(fixed, iron, round, (ground + RING) / 2, 0, [RING - ground, 0.16, 0.16])
      part(fixed, rust, round, ground + 0.5, 0, [0.9, 0.5, 0.7])
      for (let out = ground + 1.2; out < RING - 0.6; out += 0.9) part(fixed, iron, round, out, 0, [0.06, 0.4, 0.4])
    }

    // Lamps are in groups, so that the light can travel round the docks.
    const amber = new Color(style.rim)
    const glowing = (size: number) => ({
      material: kit.own(new MeshBasicMaterial({ color: amber })),
      parts: new Group(),
      // A soft glow round each lamp, so that the docks read as lit from far off and on a phone.
      glow: kit.own(new PointsMaterial({ map: kit.glow, color: amber, size, transparent: true, opacity: 0.55, blending: AdditiveBlending, depthWrite: false })),
      at: [] as number[],
    })
    const lampGroups = Array.from({ length: LAMP_GROUPS }, () => glowing(1.15))
    const beacon = glowing(1.9)
    let lampCount = 0
    const lamp = (round: number, out: number, up: number, size = 0.15): void => {
      const group = lampGroups[lampCount++ % LAMP_GROUPS]
      group.at.push(...part(group.parts, group.material, round, out, up, [size, size, size]).position.toArray())
    }

    // Four ore docks: a deck, hoppers heaped with ore, and gantries with their jibs out over the barge lane.
    const docks = [0.95, 2.45, 3.9, 5.5]
    docks.forEach((middle, d) => {
      const gantries = d === 0 ? 4 : 3
      const span = 0.13 * gantries
      for (let i = 0; i < (full ? 14 : 7); i++) {
        const round = middle - span + (i / ((full ? 14 : 7) - 1)) * span * 2
        part(fixed, plate, round, RING, -0.1, [1.5, 0.12, (span * 2 * RING) / (full ? 13 : 6) + 0.04])
      }
      for (let g = 0; g < gantries; g++) {
        const round = middle - span + ((g + 0.5) / gantries) * span * 2
        const tall = 1.0 + random() * 0.7
        for (const side of [-0.035, 0.035]) part(fixed, iron, round + side, RING + 0.45, tall / 2, [0.09, tall, 0.09])
        if (full) for (let up = 0.3; up < tall; up += 0.3) part(fixed, iron, round, RING + 0.45, up, [0.05, 0.04, 0.95])
        // The jib reaches out over the lane, with a counterweight behind.
        part(fixed, rust, round, RING + 1.0, tall, [2.4, 0.1, 0.14])
        part(fixed, iron, round, RING - 0.05, tall - 0.12, [0.3, 0.26, 0.3])
        // Ore on its way down to a hopper.
        part(fixed, iron, round, RING + 1.7, tall - 0.5, [0.04, 0.9, 0.04])
        const load = part(fixed, plate, round, RING + 1.7, tall - 1.0, [0.26, 0.22, 0.28], kit.rock)
        load.rotation.set(random() * 3, random() * 3, 0)
        part(fixed, rust, round, RING - 0.9, 0.12, [0.6, 0.34, 0.6])
        const heap = part(fixed, plate, round, RING - 0.9, 0.3, [0.3, 0.22, 0.3], kit.rock)
        heap.rotation.y = random() * 3
        // The oldest gantry, on the first dock, gives the shift signal. Every other one carries loading lights.
        if (d === 0 && g === 0) beacon.at.push(...part(beacon.parts, beacon.material, round, RING + 0.45, tall + 0.2, [0.3, 0.3, 0.3]).position.toArray())
        else lamp(round, RING + 0.45, tall + 0.12)
        lamp(round, RING + 2.15, tall - 0.12)
      }
    })
    // And a line of lamps all the way round, between the docks.
    const strung = full ? 72 : 36
    for (let i = 0; i < strung; i++) lamp((i / strung) * Math.PI * 2, RING + 0.5, -0.16, 0.12)

    const ring = kit.bake(fixed)
    ring.traverse((piece) => void (piece.castShadow = piece.receiveShadow = true))
    const ringPlane = new Group()
    ringPlane.rotation.z = tilt
    ringPlane.add(ring)
    for (const group of [...lampGroups, beacon]) {
      const glows = kit.own(new BufferGeometry())
      glows.setAttribute('position', new Float32BufferAttribute(group.at, 3))
      ringPlane.add(kit.bake(group.parts), new Points(glows, group.glow))
    }

    // --- The tug and its barge ----------------------------------------------------
    // Built facing +x, then carried round the lane.
    const tow = new Group()
    // Craft passing by may leave the picture; the checks know them by this name.
    tow.name = 'passing'
    const bargeParts = new Group()
    kit.add(bargeParts, kit.box, rust, [-1.0, 0, 0], [1.9, 0.36, 0.62])
    kit.add(bargeParts, kit.box, iron, [-1.0, -0.2, 0], [2.0, 0.08, 0.7])
    for (let i = 0; i < 4; i++) {
      const heap = kit.add(bargeParts, kit.rock, plate, [-1.7 + i * 0.46, 0.22, (random() - 0.5) * 0.1], [0.26, 0.2 + random() * 0.08, 0.28])
      heap.rotation.y = random() * 3
    }
    kit.add(bargeParts, kit.box, iron, [0.33, 0.02, 0], [0.66, 0.025, 0.025])
    kit.add(bargeParts, kit.box, plate, [0.95, 0, 0], [0.5, 0.3, 0.34])
    kit.add(bargeParts, kit.box, iron, [0.82, 0.2, 0], [0.2, 0.12, 0.24])
    kit.add(bargeParts, kit.tube, iron, [0.66, 0, 0], [0.11, 0.12, 0.11]).rotation.z = Math.PI / 2
    const barge = kit.bake(bargeParts)
    barge.traverse((piece) => void (piece.castShadow = piece.receiveShadow = true))
    const running = new Group()
    kit.add(running, kit.box, kit.light(style.rim), [1.18, 0.06, 0], [0.07, 0.07, 0.07])
    kit.add(running, kit.box, kit.light(style.rim), [-1.96, 0.06, 0.26], [0.06, 0.06, 0.06])
    kit.add(running, kit.box, kit.light(style.rim), [-1.96, 0.06, -0.26], [0.06, 0.06, 0.06])
    kit.add(running, kit.box, kit.light('#dbeafe'), [0.84, 0.28, 0], [0.1, 0.03, 0.16])
    tow.add(barge, kit.bake(running))
    tow.scale.setScalar(1.3)
    ringPlane.add(tow)

    const group = new Group()
    group.add(body, ringPlane)
    const dim = new Color()
    const place = new Vector3()
    return {
      group,
      pose(at) {
        // The ring is bolted to the rock: the two turn as one.
        group.rotation.y = at * 0.018
        // The loading lights travel slowly round the docks; no lamp ever goes dark.
        lampGroups.forEach(({ material, glow }, k) => {
          const turn = at / (CHASE_S * LAMP_GROUPS) - k / LAMP_GROUPS
          const near = Math.cos((turn - Math.floor(turn)) * Math.PI * 2)
          material.color.copy(dim.copy(amber).multiplyScalar(0.42 + 0.58 * Math.max(0, near) ** 2))
          glow.color.copy(dim)
        })
        // Shift change: three slow amber flashes from the oldest gantry.
        const within = ((at % SHIFT) + SHIFT) % SHIFT
        const flash = Math.max(...FLASHES.map((start) => Math.sin(Math.PI * Math.min(1, Math.max(0, (within - start) / FLASH_S))) ** 2))
        beacon.material.color.copy(dim.copy(amber).multiplyScalar(0.3 + 1.1 * flash))
        beacon.glow.color.copy(dim)
        // The tug goes the other way round from the turning of the rock, so it is seen to cross.
        const round = 2.2 - (at / LAP) * Math.PI * 2
        place.set(Math.cos(round) * LANE, 0.55, Math.sin(round) * LANE)
        tow.position.copy(place)
        tow.rotation.y = -round + Math.PI / 2
      },
    }
  },
}

export default ironreach
