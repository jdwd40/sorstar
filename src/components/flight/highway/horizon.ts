import {
  AlwaysDepth,
  BackSide,
  Color,
  CustomBlending,
  CylinderGeometry,
  Group,
  LinearMipmapLinearFilter,
  Mesh,
  NoColorSpace,
  OneFactor,
  OneMinusSrcAlphaFactor,
  RepeatWrapping,
  ShaderMaterial,
  SphereGeometry,
  type Vector3,
} from 'three'
import type { FlightRoute } from '../../../flight'
import { PLANET_MAP } from '../../../data/gameData'
import { planetStyle } from '../../ui/planetStyle'
import type { Kit } from './kit'
import { smooth, type RoadShape } from './roadShape'
import { FOOT, STRIP, paintSkyline } from './skylines'

/**
 * The air over the road and the towns along the edge of the world: brighter and
 * taller toward a port, thin and dark on a frontier road or a quiet stretch.
 *
 * It goes with the camera, so nothing here comes nearer, and it costs three
 * draw calls. It is drawn before everything but the worlds, which hang behind it.
 */

/** Beyond the furthest scenery, and nearer than any world: see `WORLD_RANGE`. */
export const SKYLINE_RANGE = 10_000
/** Radians from the horizon to the top of the strip, for a town at its port. */
const TALL = 0.23
/** How many times the strip goes round. */
const ROUND = 3
/** Drawn in this order, before the road. */
export const ORDER = { air: -4, world: -3, skyline: -2 } as const

export const NIGHT = new Color('#060a1c')
const BELOW = new Color('#050815')
const AIR = new Color('#265676')
/** How much of a world's own colour is in the air near it. */
const OWN_AIR = 0.06
/** Of the light there is at a port, how much is left on open road, and on a quiet one. */
const OPEN = 0.62
const QUIET = 0.34
/** The same for how tall a town stands. */
const LOW = 0.34
const STEP = 120

export interface Mood {
  /** How bright the air is, 0 to 1. */
  light: number
  /** How tall the towns of the departure and of the arrival stand, 0 to 1. */
  from: number
  to: number
}

/** What the horizon is like at each point of a route. Worked out once: it never depends on time. */
export function moodOf(route: FlightRoute, shape: Pick<RoadShape, 'section'>): (distance: number) => Mood {
  const { length } = route
  const count = Math.ceil(length / STEP) + 1
  const busy = Array.from({ length: count }, (_, i) => {
    const s = Math.min(length, i * STEP)
    const still = shape.section(s).feature === 'frontier' || route.stages.some((stage) => stage.kind === 'quiet' && s >= stage.start && s < stage.end)
    return still ? 0 : 1
  })
  // Eased over a kilometre and more each way, so that no change is seen to happen.
  const reach = 12
  const eased = busy.map((_, i) => {
    let sum = 0
    for (let k = -reach; k <= reach; k++) sum += busy[Math.min(count - 1, Math.max(0, i + k))]
    return sum / (2 * reach + 1)
  })
  return (distance) => {
    const at = Math.min(count - 1.001, Math.max(0, distance / STEP))
    const i = Math.floor(at)
    const bustle = eased[i] + (eased[Math.min(count - 1, i + 1)] - eased[i]) * (at - i)
    const share = Math.min(1, Math.max(0, distance / length))
    const leaving = 1 - smooth(0, Math.min(0.5, 9000 / length), share)
    const arriving = smooth(Math.max(0.35, 1 - 14_000 / length), 1, share)
    const port = Math.max(leaving, arriving)
    const calm = QUIET + (OPEN - QUIET) * bustle
    return {
      light: calm + (1 - calm) * port,
      from: leaving,
      to: (LOW * (0.45 + 0.55 * bustle)) * (1 - arriving) * smooth(0, 0.3, share) + arriving,
    }
  }
}

export class Horizon {
  readonly group = new Group()
  /** The colour far things fade into. The scene's fog takes it. */
  readonly haze = new Color()
  private readonly airs: readonly [Color, Color]
  /** Of the departure, then of the arrival. */
  private readonly towns: readonly Mesh<CylinderGeometry, ShaderMaterial>[]
  private readonly mood: (distance: number) => Mood
  private readonly sky: Mesh

  constructor(kit: Kit, private readonly route: FlightRoute, shape: Pick<RoadShape, 'section'>) {
    this.mood = moodOf(route, shape)
    const ends = [route.fromId, route.toId].map((id) => ({ id, style: planetStyle(PLANET_MAP[id]) }))
    const airOf = (rim: string) => AIR.clone().lerp(new Color(rim), OWN_AIR)
    this.airs = [airOf(ends[0].style.rim), airOf(ends[1].style.rim)]
    const haze = { value: this.haze }

    const air = kit.own(
      new ShaderMaterial({
        uniforms: { haze, night: { value: NIGHT }, below: { value: BELOW } },
        vertexShader: `
          varying vec3 vWay;
          void main() { vWay = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
        fragmentShader: `
          uniform vec3 haze; uniform vec3 night; uniform vec3 below; varying vec3 vWay;
          void main() {
            float up = normalize(vWay).y;
            gl_FragColor = vec4(up > 0.0 ? mix(night, haze, exp(-up * 6.5)) : mix(below, haze, exp(up * 11.0)), 1.0);
            #include <colorspace_fragment>
          }`,
        side: BackSide,
        depthTest: false,
        depthWrite: false,
      }),
    )
    this.sky = new Mesh(kit.own(new SphereGeometry(100, 24, 16)), air)
    this.sky.renderOrder = ORDER.air

    // Its foot is below the horizon by its own share, so growing it leaves the horizon where it is.
    const high = Math.tan(TALL) * SKYLINE_RANGE
    const wall = kit.own(new CylinderGeometry(SKYLINE_RANGE, SKYLINE_RANGE, high / (1 - FOOT), 72, 1, true))
    wall.translate(0, high / (1 - FOOT) / 2 - (high * FOOT) / (1 - FOOT), 0)
    this.towns = ends.map(({ id, style }) => {
      const strip = kit.draw(STRIP.width, STRIP.height, (g) => paintSkyline(g, id))
      strip.wrapS = RepeatWrapping
      strip.colorSpace = NoColorSpace
      strip.anisotropy = 4
      strip.minFilter = LinearMipmapLinearFilter
      const material = kit.own(
        new ShaderMaterial({
          uniforms: { haze, strip: { value: strip }, rim: { value: new Color(style.rim) }, shown: { value: 1 } },
          vertexShader: `
            varying vec2 vUv;
            void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
          fragmentShader: `
            uniform sampler2D strip; uniform vec3 haze; uniform vec3 rim; uniform float shown; varying vec2 vUv;
            void main() {
              vec4 seen = texture2D(strip, vec2(vUv.x * ${ROUND.toFixed(1)}, vUv.y));
              float up = (vUv.y - ${FOOT}) / ${(1 - FOOT).toFixed(2)};
              float there = seen.a * smoothstep(-0.16, -0.02, up) * shown;
              if (there < 0.03) discard;
              // Nearer walls are darker, and every one of them stands in the haze.
              vec3 wall = haze * mix(0.8, 0.42, seen.r) * mix(1.0, 0.82, up);
              wall = mix(haze * 0.96, wall, smoothstep(-0.06, 0.2, up));
              vec3 lamps = vec3(1.0, 0.72, 0.32) * seen.g * 0.62 + rim * seen.b * 0.7;
              gl_FragColor = vec4(wall + lamps * (0.45 + 0.55 * seen.r), there);
              #include <colorspace_fragment>
            }`,
          side: BackSide,
          // Drawn with what is solid, before the road, and over any world whatever its distance;
          // it then hides the stars and the rings of a world that are drawn later.
          blending: CustomBlending,
          // The picture stays solid at their soft edges, or the page behind would show through.
          blendSrcAlpha: OneFactor,
          blendDstAlpha: OneMinusSrcAlphaFactor,
          depthFunc: AlwaysDepth,
        }),
      )
      const town = new Mesh(wall, material)
      town.renderOrder = ORDER.skyline
      return town
    })
    this.group.add(this.sky, ...this.towns)
    for (const part of this.group.children) part.frustumCulled = false
    this.update(0)
  }

  /** Sets the air and the towns for a place on the road. `camera` is where all of it is seen from. */
  update(distance: number, camera?: Vector3): void {
    if (camera) this.group.position.copy(camera)
    const { light, from, to } = this.mood(distance)
    const share = smooth(0.2, 0.8, distance / this.route.length)
    this.haze.copy(this.airs[0]).lerp(this.airs[1], share).multiplyScalar(light).lerp(NIGHT, (1 - light) * 0.5)
    for (const [i, tall] of [from, to].entries()) {
      const town = this.towns[i]
      town.visible = tall > 0.02
      town.scale.y = Math.max(0.02, tall)
      town.material.uniforms.shown.value = Math.min(1, tall * 6)
    }
  }
}
