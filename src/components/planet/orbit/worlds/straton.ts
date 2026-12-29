import { Group, InstancedMesh, Matrix4, Mesh, Quaternion, SphereGeometry, TorusGeometry, Vector3, type Material } from 'three'
import type { Kit } from '../../../flight/highway/kit'
import { airRim, nightLit } from '../globe'
import type { OrbitWorld } from '../world'

/** Behind the city and to the left, so that most of what is seen is its night. */
const SUN = [-0.8, 0.36, -0.52] as const
const DISTRICTS = 11
/** The crossings are held this far from the middle of the world, a level apart. */
const LOWEST = 10.75
const LEVEL = 0.2

/** The middle of each district, spread evenly over the ball but not in rows. */
function districts(random: () => number): Vector3[] {
  return Array.from({ length: DISTRICTS }, (_, i) => {
    const up = 1 - ((i + 0.5) / DISTRICTS) * 2
    const round = i * 2.39996 + random() * 0.35
    const wide = Math.sqrt(1 - up * up)
    return new Vector3(Math.cos(round) * wide, up, Math.sin(round) * wide).normalize()
  })
}

/** A district is laid out in rings and spokes round its middle; wide avenues run where two meet. */
const PLAN = /* glsl */ `
  uniform vec3 middles[${DISTRICTS}];
  struct Plan {
    float out_;    // from the middle of the district
    float border;  // to the next district
    vec2 block;    // which ring, which spoke
    vec2 edge;     // to the nearest street of each kind
  };
  Plan survey(vec3 p) {
    Plan c;
    // Nothing this old was laid out quite straight, but for the middle of town.
    float away = 9.0;
    for (int i = 0; i < ${DISTRICTS}; i++) away = min(away, distance(p, middles[i]));
    p = normalize(p + 0.09 * smoothstep(0.05, 0.4, away) * vec3(noise(p * 3.0), noise(p * 3.0 + 20.0), noise(p * 3.0 + 40.0)));
    float near = 9.0, next = 9.0;
    vec3 middle = middles[0];
    float which = 0.0;
    for (int i = 0; i < ${DISTRICTS}; i++) {
      float d = distance(p, middles[i]);
      if (d < near) { next = near; near = d; middle = middles[i]; which = float(i); }
      else if (d < next) next = d;
    }
    c.out_ = near;
    c.border = next - near;
    vec3 a = normalize(cross(middle, vec3(0.31, 0.2, 0.93)));
    float round = atan(dot(p, cross(middle, a)), dot(p, a)) / 6.283185 + 0.5;
    float spokes = near < 0.09 ? 16.0 : near < 0.19 ? 32.0 : near < 0.38 ? 64.0 : 128.0;
    vec2 at = vec2(near * 36.0, round * spokes);
    c.block = floor(at) + vec2(which * 60.0, 0.0);
    vec2 in_ = 0.5 - abs(fract(at) - 0.5);
    c.edge = vec2(in_.x / 36.0, in_.y * 6.283185 * near / spokes);
    return c;
  }
  // Dark gaps: reservoirs and parks.
  float built(vec3 p) { return smoothstep(-0.3, -0.12, fbm(p * 3.1 + 8.0, 4)); }
`

const ROOFS = /* glsl */ `
  ${PLAN}
  vec4 paint(vec3 p) {
    Plan c = survey(p);
    vec3 roll = scatter(vec3(c.block, 3.0));
    vec3 roof = mix(vec3(0.05, 0.055, 0.24), vec3(0.12, 0.14, 0.5), roll.x);
    if (roll.y > 0.93) roof = vec3(0.32, 0.36, 0.7);
    roof *= 0.8 + 0.4 * noise(p * 60.0);
    float street = smoothstep(0.002, 0.007, min(c.edge.x, c.edge.y));
    vec3 tone = mix(vec3(0.02, 0.02, 0.08), roof, street);
    tone = mix(vec3(0.015, 0.05, 0.12), tone, built(p));
    return vec4(mix(vec3(0.2, 0.24, 0.55), tone, smoothstep(0.004, 0.012, c.border)), 1.0);
  }
`

const STREETS = /* glsl */ `
  ${PLAN}
  vec4 paint(vec3 p) {
    Plan c = survey(p);
    vec3 roll = scatter(vec3(c.block, 11.0));
    float busy = built(p) * (0.08 + 0.92 * smoothstep(-0.12, 0.3, fbm(p * 5.0 + 40.0, 4)));
    float heart = exp(-c.out_ * 5.5);
    float ring = smoothstep(0.0036, 0.0006, c.edge.x) * (mod(c.block.x, 5.0) < 1.0 ? 1.0 : 0.12);
    float spoke = smoothstep(0.0036, 0.0006, c.edge.y) * (mod(c.block.y, 4.0) < 1.0 ? 0.9 : 0.1);
    // Windows: whole blocks are lit or not, and speckled within.
    float windows = 0.03 + step(0.25, roll.x) * 3.2 * smoothstep(0.25, 0.6, noise(p * 150.0));
    vec3 cool = mix(vec3(0.22, 0.3, 1.0), vec3(0.75, 0.82, 1.0), roll.y * roll.y);
    vec3 tone = roll.z > 0.86 ? vec3(1.0, 0.55, 0.28) : roll.z < 0.07 ? vec3(0.95, 0.3, 0.75) : cool;
    vec3 light = tone * windows * (0.35 + 2.4 * heart) + vec3(0.5, 0.58, 1.0) * max(ring, spoke) * (0.6 + 3.0 * heart);
    // The glow over a downtown, which is what is left of it from far off.
    light += vec3(0.2, 0.24, 1.0) * (0.05 + 0.75 * heart);
    light *= busy;
    // The avenues between districts, and the bright square in the middle of each.
    light += vec3(0.85, 0.88, 1.0) * smoothstep(0.009, 0.002, c.border) * busy * 0.8;
    light += vec3(0.8, 0.85, 1.0) * smoothstep(0.045, 0.0, c.out_) * 1.5;
    return vec4(light, 1.0);
  }
`

/** One crossing: a deck from one district's great tower to another's, always at the same height. */
interface Crossing {
  from: number
  to: number
  /** Its own directions: along the start, on towards the end, and square to both. */
  start: Vector3
  on: Vector3
  square: Vector3
  long: number
  out: number
}

function crossings(middles: Vector3[]): Crossing[] {
  const all: Crossing[] = []
  middles.forEach((start, from) =>
    middles.slice(from + 1).forEach((end, i) => {
      const long = start.angleTo(end)
      if (long > 1.24) return
      const square = new Vector3().crossVectors(start, end).normalize()
      // Not all at one height. None is long enough to meet another but at a tower.
      all.push({ from, to: from + 1 + i, start, on: new Vector3().crossVectors(square, start), square, long, out: LOWEST + (all.length % 6) * LEVEL })
    }),
  )
  return all
}

/** Straton Core: a city in layers all the way round the world, seen from its night side. */
const straton: OrbitWorld = {
  describe:
    'Straton Core from orbit: a world that is all city, mostly in night. Lit streets run in rings and spokes, towers stand up along its edge, and traffic crosses between them on raised roads.',
  framing: { fit: [12.9, 12.9], yaw: 0, pitch: 0.24 },
  sun: SUN,
  stillAt: 30,
  build({ kit, style, detail, random, paint }) {
    const fine = detail === 'full'
    const group = new Group()
    const world = new Group()
    group.add(world)
    const middles = districts(random)
    const uniforms = { middles: { value: middles } }
    world.add(
      new Mesh(
        kit.own(new SphereGeometry(10, fine ? 128 : 64, fine ? 80 : 40)),
        nightLit(kit, {
          map: paint({ width: 1024, glsl: ROOFS, uniforms, color: true }),
          emissive: '#ffffff',
          emissiveIntensity: 1.5,
          emissiveMap: paint({ width: 2048, glsl: STREETS, uniforms, color: true }),
        }),
      ),
    )
    group.add(airRim(kit, 10, style.rim, SUN, 0.6))
    // The city's own light in its air, on the side the sun does not reach.
    group.add(airRim(kit, 10, style.core, [-SUN[0], -SUN[1], -SUN[2]], 0.13))

    const roads = crossings(middles)
    const towers = raiseTowers(kit, [style.shade, style.night, style.detail, style.rim], middles, roads, fine, random)
    towers.name = 'towers'
    const decks = new Group()
    for (const road of roads) layCrossing(kit, decks, [style.shade, style.rim], road, fine)
    world.add(towers, kit.bake(decks))

    // Traffic: lights in both directions on every crossing.
    const cars = roads.flatMap((road) =>
      Array.from({ length: Math.round(road.long * (fine ? 13 : 8)) }, (_, i) => ({
        road,
        way: i % 2 ? 1 : -1,
        first: random(),
        pace: 0.028 + (i % 2) * 0.006,
      })),
    )
    const traffic = kit.own(new InstancedMesh(kit.rock, kit.light('#ffffff'), cars.length))
    traffic.frustumCulled = false
    const amber = kit.own(new InstancedMesh(kit.rock, kit.light('#fdba74'), cars.length))
    amber.frustumCulled = false
    world.add(traffic, amber)
    // For the checks: where the crossings run.
    towers.userData = { roads }
    const place = new Matrix4()
    const spot = new Vector3()
    const none = new Matrix4().makeScale(0, 0, 0)

    return {
      group,
      pose(at) {
        world.rotation.y = at * 0.011
        cars.forEach(({ road, way, first, pace }, i) => {
          const gone = (first + (at * pace) / road.long) % 1
          const along = 0.04 + (way > 0 ? gone : 1 - gone) * (road.long - 0.08)
          spot.copy(road.start).multiplyScalar(Math.cos(along)).addScaledVector(road.on, Math.sin(along)).multiplyScalar(road.out + 0.09)
          spot.addScaledVector(road.square, way * 0.07)
          place.makeScale(0.05, 0.05, 0.05).setPosition(spot)
          traffic.setMatrixAt(i, way > 0 ? place : none)
          amber.setMatrixAt(i, way > 0 ? none : place)
        })
        traffic.instanceMatrix.needsUpdate = true
        amber.instanceMatrix.needsUpdate = true
      },
    }
  },
}

/** Towers over the whole city, tallest near the middle of a district, with a great one there that holds the crossings up. */
function raiseTowers(
  kit: Kit,
  [shade, night, window, strip]: string[],
  middles: Vector3[],
  roads: Crossing[],
  fine: boolean,
  random: () => number,
): Group {
  const walls = [kit.paint(shade), kit.paint(night)]
  const lit = [kit.light(window), kit.light(strip)]
  const up = new Vector3(0, 1, 0)
  // Some thousands of boxes, all copies of one: far quicker to set up than to `bake`.
  const boxes = new Map<Material, Matrix4[]>()
  const [lean, spin, at] = [new Quaternion(), new Quaternion(), new Vector3()]
  /** A box on the tower that stands along `lean`, its middle `high` from the middle of the world. */
  const box = (material: Material, high: number, wide: number, tall: number) => {
    const place = new Matrix4().compose(at.set(0, high, 0).applyQuaternion(lean), lean, new Vector3(wide, tall, wide))
    const same = boxes.get(material)
    if (same) same.push(place)
    else boxes.set(material, [place])
  }

  const tower = (way: Vector3, wide: number, tall: number, turn: number) => {
    lean.setFromUnitVectors(up, way).multiply(spin.setFromAxisAngle(up, turn))
    box(walls[random() < 0.6 ? 0 : 1], 9.9 + tall / 2, wide, tall + 0.2)
    const step = fine ? 0.17 : 0.26
    for (let y = 10.14; y < 10 + tall - 0.05; y += step * (0.8 + random() * 0.5)) {
      box(lit[random() < 0.7 ? 0 : 1], y, wide + 0.02, fine ? 0.045 : 0.07)
    }
    box(lit[1], 10 + tall + 0.12, 0.035, 0.24)
  }

  middles.forEach((way, i) => {
    const held = roads.filter((road) => road.from === i || road.to === i).map((road) => road.out)
    tower(way, 0.46, Math.max(1, ...held.map((out) => out - 10 + 0.25)), i)
  })

  const way = new Vector3()
  const count = fine ? 330 : 170
  for (let i = 0; i < count; i++) {
    const height = 1 - ((i + 0.5) / count) * 2
    const round = i * 2.39996 + random() * 0.5
    const wide = Math.sqrt(1 - height * height)
    way.set(Math.cos(round) * wide, height, Math.sin(round) * wide)
    // Most crowd in towards the middle of the nearest district.
    const middle = middles.reduce((best, one) => (one.dot(way) > best.dot(way) ? one : best))
    way.lerp(middle, random() * 0.72).normalize()
    const away = way.angleTo(middle)
    if (away < 0.075) continue
    let tall = 0.22 + 1.15 * Math.exp(-away * 3.4) * (0.45 + 0.55 * random()) + 0.2 * random()
    // Under a crossing, no higher than leaves it clear.
    for (const road of roads) {
      const along = Math.atan2(way.dot(road.on), way.dot(road.start))
      if (Math.abs(way.dot(road.square)) < 0.05 && along > -0.05 && along < road.long + 0.05) tall = Math.min(tall, road.out - 10 - 0.42)
    }
    tower(way, 0.2 + random() * 0.17, tall, random() * 3)
  }

  const towers = new Group()
  for (const [material, places] of boxes) {
    const copies = kit.own(new InstancedMesh(kit.box, material, places.length))
    places.forEach((place, i) => copies.setMatrixAt(i, place))
    towers.add(copies)
  }
  return towers
}

/** A deck between two great towers, lit along both edges. */
function layCrossing(kit: Kit, city: Group, [deck, strip]: string[], road: Crossing, fine: boolean): void {
  const lie = new Group()
  lie.quaternion.setFromRotationMatrix(new Matrix4().makeBasis(road.start, road.on, road.square))
  city.add(lie)
  const steps = Math.round(road.long * (fine ? 40 : 20))
  kit.add(lie, kit.own(new TorusGeometry(road.out, 0.045, 4, steps, road.long)), kit.paint(deck), [0, 0, 0], [1, 1, 3.4])
  const edge = kit.own(new TorusGeometry(road.out + 0.02, 0.03, 4, steps, road.long))
  for (const side of [-1, 1]) kit.add(lie, edge, kit.light(strip), [0, 0, side * 0.15], [1, 1, 1])
}

export default straton
