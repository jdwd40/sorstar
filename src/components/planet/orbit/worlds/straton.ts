import { Group, InstancedMesh, Matrix4, Mesh, MeshBasicMaterial, Quaternion, SphereGeometry, TorusGeometry, Vector3, type Material } from 'three'
import type { Kit } from '../../../flight/highway/kit'
import type { PlanetStyle } from '../../../ui/planetStyle'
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
    vec2 street;   // which streets those are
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
    c.street = floor(at + 0.5);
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

/** `thick` is how wide a main street is drawn; the side streets are left out where they would only shimmer. */
const streets = (thick: number, sides: boolean) => /* glsl */ `
  ${PLAN}
  vec4 paint(vec3 p) {
    Plan c = survey(p);
    vec3 roll = scatter(vec3(c.block, 11.0));
    float busy = built(p) * (0.08 + 0.92 * smoothstep(-0.12, 0.3, fbm(p * 5.0 + 40.0, 4)));
    float heart = exp(-c.out_ * 5.5);
    vec2 line = smoothstep(${thick.toFixed(4)}, ${(thick * 0.25).toFixed(4)}, c.edge);
    // Every fifth ring and every fourth spoke is a main street: amber round, pink or white out.
    float ring = line.x * (mod(c.street.x, 5.0) < 1.0 ? 1.0 : 0.0);
    float spoke = line.y * (mod(c.street.y, 4.0) < 1.0 ? 1.0 : 0.0);
    vec3 out_ = scatter(vec3(floor(c.street.y / 4.0 + 0.5), 5.0, 2.0)).x < 0.45 ? vec3(1.0, 0.26, 0.6) : vec3(0.75, 0.8, 1.0);
    vec3 light = max(vec3(1.0, 0.56, 0.2) * ring, out_ * spoke) * (${sides ? '0.9' : '0.45'} + 3.2 * heart);
    ${sides ? 'light += vec3(0.4, 0.48, 1.0) * max(line.x, line.y) * (0.08 + 0.4 * heart);' : ''}
    // Windows, speckled within each block.
    vec3 tone = roll.z > 0.8 ? vec3(1.0, 0.6, 0.3) : mix(vec3(0.22, 0.3, 1.0), vec3(0.75, 0.82, 1.0), roll.y * roll.y);
    light += tone * step(0.25, roll.x) * ${sides ? '3.0' : '1.6'} * smoothstep(0.25, 0.6, noise(p * ${sides ? '110.0' : '60.0'})) * (0.3 + 2.0 * heart);
    // The glow over a downtown, which is what is left of it from far off.
    light += vec3(0.2, 0.24, 1.0) * (0.05 + 0.75 * heart);
    light *= busy;
    // The avenues between districts, and the bright square in the middle of each.
    light += vec3(0.6, 0.64, 1.0) * smoothstep(${(thick * 1.6).toFixed(4)}, ${(thick * 0.4).toFixed(4)}, c.border) * busy * 0.6;
    light += vec3(1.0, 0.86, 0.7) * smoothstep(0.05, 0.0, c.out_) * 1.5;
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
          emissiveMap: paint({ width: 1024, glsl: fine ? streets(0.0065, true) : streets(0.01, false), uniforms, color: true }),
        }),
      ),
    )
    group.add(airRim(kit, 10, style.rim, SUN, 0.6))
    // The city's own light in its air, on the side the sun does not reach.
    group.add(airRim(kit, 10, style.core, [-SUN[0], -SUN[1], -SUN[2]], 0.13))

    const roads = crossings(middles)
    const towers = raiseTowers(kit, style, middles, roads, random)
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

/** A wall of windows, most of them lit. Seen from far off it is one warm or cool glow. */
function windows(kit: Kit, style: PlanetStyle, random: () => number, warm: boolean): MeshBasicMaterial {
  const lit = warm ? ['#ffd9a0', '#ffb866', '#fff1d6', '#ff9ec4'] : ['#ffffff', style.detail, style.rim, '#ffd9a0']
  const map = kit.draw(64, 128, (g) => {
    g.fillStyle = style.night
    g.fillRect(0, 0, 64, 128)
    for (let floor = 0; floor < 10; floor++) {
      for (let i = 0; i < 4; i++) {
        g.fillStyle = random() < 0.72 ? lit[Math.floor(random() * lit.length)] : style.shade
        g.fillRect(4 + i * 15, 4 + floor * 12.4, 10, 5.5)
      }
    }
  })
  return kit.own(new MeshBasicMaterial({ map }))
}

/** Every other district has a cluster of towers, and each a great one in the middle that holds the crossings up. */
function raiseTowers(kit: Kit, style: PlanetStyle, middles: Vector3[], roads: Crossing[], random: () => number): Group {
  const walls = [windows(kit, style, random, true), windows(kit, style, random, false)]
  const roof = kit.light(style.shade)
  const beacon = kit.light(style.rim)
  const up = new Vector3(0, 1, 0)
  // All copies of one box: far quicker to set up than to `bake`.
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
    const wall = walls[random() < 0.5 ? 0 : 1]
    // Tall ones step in on the way up.
    const step = tall > 0.9 ? tall * 0.62 : tall
    box(wall, 9.9 + step / 2, wide, step + 0.2)
    if (step < tall) box(wall, 10 + (step + tall) / 2, wide * 0.66, tall - step)
    box(roof, 10 + tall + 0.02, step < tall ? wide * 0.7 : wide * 1.04, 0.05)
    if (step < tall) {
      box(roof, 10 + step + 0.02, wide * 1.04, 0.05)
      box(beacon, 10 + tall + 0.12, 0.05, 0.2)
    }
  }

  const way = new Vector3()
  middles.forEach((middle, i) => {
    const held = roads.filter((road) => road.from === i || road.to === i).map((road) => road.out)
    tower(middle, 0.5, Math.max(1, ...held.map((out) => out - 10 + 0.3)), i)
    if (i % 2 === 0) return
    const aside = new Vector3().crossVectors(middle, up).normalize()
    const beside = new Vector3().crossVectors(middle, aside)
    for (let n = 1; n <= 26; n++) {
      const away = 0.052 * Math.sqrt(n) + 0.03
      const round = n * 2.39996 + i
      way.copy(middle).addScaledVector(aside, Math.cos(round) * away).addScaledVector(beside, Math.sin(round) * away).normalize()
      // None under a crossing or right beside one.
      const under = roads.some((road) => {
        const along = Math.atan2(way.dot(road.on), way.dot(road.start))
        return Math.abs(way.dot(road.square)) < 0.062 && along > -0.06 && along < road.long + 0.06
      })
      if (!under) tower(way, 0.34 + random() * 0.2, 0.45 + 1.7 * Math.exp(-away * 5) * (0.5 + 0.5 * random()), round)
    }
  })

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
