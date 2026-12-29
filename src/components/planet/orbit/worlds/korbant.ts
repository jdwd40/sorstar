import { Color, Float32BufferAttribute, Group, Matrix4, Mesh, MeshLambertMaterial, SphereGeometry, TorusGeometry, Vector3 } from 'three'
import type { Kit } from '../../../flight/highway/kit'
import type { PlanetStyle } from '../../../ui/planetStyle'
import { airRim, lampGlow, nightLit } from '../globe'
import { noise3 } from '../noise'
import type { OrbitWorld } from '../world'

const SUN = [0.78, 0.4, 0.5] as const
const STILL = 20
/** The railway goes right round the world in one circle, through the arch. */
const ARCH = new Vector3(-0.2, 0.86, 0.47).normalize()
const ACROSS = new Vector3().crossVectors(ARCH, new Vector3(0.42, -0.25, 0.87)).normalize()
const RAIL = 10.16
const TRAINS = 3
const WAGONS = 15
/** Seconds for a train to go all the way round. */
const LAP = 300

const vec3 = ({ x, y, z }: Vector3) => `vec3(${x.toFixed(5)}, ${y.toFixed(5)}, ${z.toFixed(5)})`

const LAND = /* glsl */ `
  // 1 on the plateau, down to 0 on the floor of the deepest canyons. The railway keeps to high ground.
  float ground(vec3 p) {
    vec3 q = p + 0.2 * vec3(fbm(p * 2.1 + 3.0, 5), fbm(p * 2.1 + 19.0, 5), fbm(p * 2.1 + 37.0, 5));
    float great = smoothstep(0.012, 0.15, abs(noise(q * vec3(1.3, 2.1, 1.3) + 5.0)));
    float side = smoothstep(0.0, 0.17, abs(noise(q * 4.3 + 11.0)));
    float h = great * mix(0.5, 1.0, side) + 0.05 * fbm(p * 11.0, 4);
    return mix(1.0, h, smoothstep(0.025, 0.07, abs(dot(p, ${vec3(ACROSS)}))));
  }
  // Strips laid side by side across the plateau, here and there: how much of a strip mine, and which strip.
  vec2 strips(vec3 p) {
    vec2 field = cells(p * 5.0 + 2.0);
    float turn = field.y * 6.283;
    float along = dot(p, normalize(vec3(cos(turn), 0.4 * sin(turn * 3.0), sin(turn))));
    return vec2(step(0.7, field.y) * smoothstep(0.1, 0.14, field.x) * smoothstep(0.88, 0.95, ground(p)), fract(along * 38.0));
  }
`

const GROUND = /* glsl */ `
  ${LAND}
  vec4 paint(vec3 p) {
    float h = ground(p), rough = fbm(p * 16.0, 5);
    // The canyon walls show the layers they are cut through.
    float bed = h * 9.0 + 0.5 * rough;
    vec3 roll = scatter(vec3(floor(bed), 3.0, 8.0));
    vec3 wall = roll.x < 0.4 ? vec3(0.2, 0.04, 0.009) : roll.x < 0.75 ? vec3(0.46, 0.125, 0.025) : vec3(0.72, 0.33, 0.11);
    vec3 top = mix(vec3(0.33, 0.085, 0.018), vec3(0.62, 0.2, 0.045), smoothstep(-0.4, 0.4, fbm(p * 4.0 + 9.0, 6) + 0.4 * rough));
    vec3 c = mix(wall * (0.8 + 0.4 * fract(bed)), top, smoothstep(0.86, 0.94, h));
    c = mix(c, vec3(0.085, 0.018, 0.006), smoothstep(0.3, 0.04, h) * 0.85);
    vec2 mine = strips(p);
    c = mix(c, mix(vec3(0.16, 0.045, 0.018), vec3(0.8, 0.42, 0.17), step(0.45, mine.y)), mine.x * 0.8);
    return vec4(c, 1.0);
  }
`

const RELIEF = /* glsl */ `
  ${LAND}
  vec4 paint(vec3 p) {
    float h = ground(p), bed = h * 6.0;
    vec2 mine = strips(p);
    h = mix(h, (floor(bed) + smoothstep(0.35, 0.65, fract(bed))) / 6.0, 0.7) + 0.05 * ridges(p * 10.0, 5);
    h -= mine.x * 0.1 * step(0.45, mine.y);
    return vec4(vec3(h * 0.85), 1.0);
  }
`

/** Towns on the ledges, strung along the canyons. */
const TOWNS = /* glsl */ `
  ${LAND}
  vec4 paint(vec3 p) {
    float h = ground(p);
    float ledge = smoothstep(0.42, 0.52, h) * smoothstep(0.86, 0.74, h);
    float lamps = smoothstep(0.2, 0.55, noise(p * 70.0)) * smoothstep(-0.15, 0.25, noise(p * 4.0 + 30.0));
    float mine = strips(p).x * smoothstep(0.35, 0.6, noise(p * 60.0));
    return vec4(vec3(1.0, 0.55, 0.2) * (ledge * lamps * 1.8 + mine), 1.0);
  }
`

/** Korbant Reach: a rust world cut open by canyons, a railway right round it, and a stone arch over the line. */
const korbant: OrbitWorld = {
  describe:
    'Korbant Reach from orbit: a rust-orange world split by deep, layered canyons and striped with mines. A great stone arch stands out from its rim, and long ore trains run beneath it on a railway that circles the planet.',
  framing: { fit: [13.4, 12.4], yaw: 0, pitch: 0.2 },
  sun: SUN,
  stillAt: STILL,
  build({ kit, style, detail, random, paint }) {
    const fine = detail === 'full'
    const group = new Group()
    // Everything stands on the ground, and turns with it.
    const world = new Group()
    group.add(world, airRim(kit, 10, style.rim, SUN, 0.2))
    const body = new Mesh(
      kit.own(new SphereGeometry(10, fine ? 128 : 64, fine ? 80 : 40)),
      nightLit(kit, {
        map: paint({ width: 1024, glsl: GROUND, color: true }),
        bumpMap: paint({ width: 1024, glsl: RELIEF }),
        bumpScale: 9,
        emissive: '#ffffff',
        emissiveMap: paint({ width: 1024, glsl: TOWNS, color: true }),
      }),
    )
    body.receiveShadow = true
    world.add(body)

    // Here the line runs round the x axis, with the arch at the top.
    const line = new Group()
    line.name = 'line'
    line.applyMatrix4(new Matrix4().makeBasis(ACROSS, ARCH, new Vector3().crossVectors(ACROSS, ARCH)))
    world.add(line)
    const steel = kit.paint('#64748b')
    for (const side of [-0.09, 0.09]) {
      const rail = kit.add(line, kit.own(new TorusGeometry(RAIL - 0.05, 0.035, 4, fine ? 160 : 96)), steel, [side, 0, 0], [1, 1, 1])
      rail.rotation.y = Math.PI / 2
    }
    const arch = stoneArch(kit, style, fine)
    arch.name = 'arch'
    line.add(arch)
    line.add(...loadingArms(kit, style, fine))
    const train = oreTrain(kit, style, random)
    const trains = Array.from({ length: TRAINS }, () => train.clone())
    line.add(...trains)
    line.traverse((part) => void (part instanceof Mesh && (part.castShadow = part.receiveShadow = true)))

    return {
      group,
      pose(at) {
        world.rotation.y = (at - STILL) * 0.009
        trains.forEach((one, i) => (one.rotation.x = 0.85 + (i / TRAINS + (at - STILL) / LAP) * Math.PI * 2))
      },
    }
  },
}

/** Two worn legs and a bridge of layered stone, far too big to be true, standing over the railway. */
function stoneArch(kit: Kit, style: PlanetStyle, fine: boolean): Mesh {
  const shape = kit.own(new TorusGeometry(1.45, 0.46, fine ? 14 : 8, fine ? 56 : 28, Math.PI * 1.3))
  shape.rotateZ(-Math.PI * 0.15)
  const wear = noise3(7)
  const at = shape.getAttribute('position')
  const layers = [style.shade, style.core, '#8d4319', style.detail, style.core].map((color) => new Color(color))
  const tones: number[] = []
  for (let i = 0; i < at.count; i++) {
    const [x, y, z] = [at.getX(i), at.getY(i), at.getZ(i)]
    // Heavier towards the feet, and worn unevenly.
    const thick = 1 + 0.55 * Math.max(0, 0.7 - y) + 0.5 * wear(x * 1.3, y * 1.3, z * 1.3) + 0.3 * wear(x * 4, y * 4, z * 4)
    const out = Math.hypot(x, y) || 1
    const [mx, my] = [(x / out) * 1.45, (y / out) * 1.45]
    at.setXYZ(i, mx + (x - mx) * thick, (my + (y - my) * thick) * 1.3, z * thick * 1.15)
    const layer = Math.floor((at.getY(i) + 1.5) * 3.4 + 0.5 * wear(x * 2, 5, z * 2))
    tones.push(...layers[((layer % 5) + 5) % 5].toArray())
  }
  shape.setAttribute('color', new Float32BufferAttribute(tones, 3))
  shape.computeVertexNormals()
  const arch = new Mesh(shape, kit.own(new MeshLambertMaterial({ vertexColors: true, flatShading: true })))
  arch.position.y = 10.25
  return arch
}

/** Two sidings of arms reaching over the line, each with a lamp at its tip. */
function loadingArms(kit: Kit, style: PlanetStyle, fine: boolean): Group[] {
  const steel = kit.paint('#475569')
  const dark = kit.paint(style.shade)
  const lamp = kit.light(style.rim)
  return [1.5, 3.1, 4.7].map((middle) => {
    const siding = new Group()
    const lamps: [number, number, number][] = []
    for (let i = 0; i < 4; i++) {
      const arm = new Group()
      const round = middle + (i - 1.5) * 0.12
      const side = i % 2 ? 1 : -1
      arm.rotation.x = round
      kit.add(arm, kit.box, steel, [side * 0.55, 10.4, 0], [0.13, 1.1, 0.16])
      kit.add(arm, kit.box, steel, [side * 0.3, 10.98, 0], [0.85, 0.09, 0.12])
      kit.add(arm, kit.box, dark, [0, 10.86, 0], [0.16, 0.2, 0.2])
      if (fine) kit.add(arm, kit.box, dark, [side * 0.85, 10.12, 0], [0.4, 0.34, 0.42])
      kit.add(arm, kit.ball, lamp, [side * 0.55, 11.06, 0], [0.08, 0.08, 0.08])
      lamps.push([side * 0.55, 11.06 * Math.cos(round), 11.06 * Math.sin(round)])
      siding.add(arm)
    }
    const whole = new Group()
    whole.name = 'arms'
    whole.add(kit.bake(siding), lampGlow(kit, style.rim, 0.9, lamps))
    return whole
  })
}

/** An engine and its wagons heaped with ore, bent to the curve of the line and hauled towards +z. */
function oreTrain(kit: Kit, style: PlanetStyle, random: () => number): Group {
  const parts = new Group()
  const steel = kit.paint('#475569')
  const ores = [kit.paint(style.detail), kit.paint('#e2a765'), kit.paint(style.core)]
  for (let i = 0; i <= WAGONS; i++) {
    const car = new Group()
    car.rotation.x = -i * 0.052
    if (i === 0) {
      kit.add(car, kit.box, kit.paint('#cbd5e1'), [0, RAIL + 0.17, 0], [0.3, 0.3, 0.52])
      kit.add(car, kit.box, kit.paint(style.core), [0, RAIL + 0.36, -0.1], [0.26, 0.14, 0.26])
      kit.add(car, kit.box, kit.light('#fff1d6'), [0, RAIL + 0.18, 0.27], [0.18, 0.1, 0.03])
    } else {
      kit.add(car, kit.box, steel, [0, RAIL + 0.12, 0], [0.32, 0.2, 0.46])
      const heap = kit.add(car, kit.rock, ores[i % 3], [0, RAIL + 0.24, 0], [0.17, 0.15 + random() * 0.05, 0.22])
      heap.rotation.y = random() * 0.6
    }
    parts.add(car)
  }
  const whole = new Group()
  whole.name = 'train'
  whole.add(kit.bake(parts), lampGlow(kit, '#ffd9a0', 1, [[0, RAIL + 0.2, 0.32]]))
  return whole
}

export default korbant
