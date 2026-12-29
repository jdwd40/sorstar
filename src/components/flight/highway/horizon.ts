import { BackSide, Color, Group, Mesh, ShaderMaterial, SphereGeometry, type Vector3 } from 'three'
import type { FlightRoute } from '../../../flight'
import { PLANET_MAP } from '../../../data/gameData'
import { planetStyle } from '../../ui/planetStyle'
import type { Kit } from './kit'
import { smooth, type RoadShape } from './roadShape'

/**
 * The air over the road: brighter toward a port, thin and dark on a frontier
 * road or a quiet stretch. The towns are not here: they stand beside the road,
 * in `towers.ts`.
 *
 * It goes with the camera, so it never comes nearer, and it is one draw call.
 * It is drawn before everything but the worlds, which hang behind it all.
 */

/** Drawn in this order, before the road. */
export const ORDER = { air: -4, world: -3 } as const

export const NIGHT = new Color('#060a1c')
const BELOW = new Color('#050815')
const AIR = new Color('#265676')
/** How much of a world's own colour is in the air near it. */
const OWN_AIR = 0.06
/** Of the light there is at a port, how much is left on open road, and on a quiet one. */
const OPEN = 0.62
const QUIET = 0.34
const STEP = 120

/** What the sky is made from, for whatever has to fade into it. */
export interface SkyLight {
  haze: { value: Color }
  night: { value: Color }
  below: { value: Color }
  // For three.js, which takes any others beside them.
  [name: string]: { value: Color }
}

/** The colour of the sky in a direction, in a shader that has a `SkyLight` for uniforms. */
export const SKY_GLSL = `
  uniform vec3 haze; uniform vec3 night; uniform vec3 below;
  vec3 skyAt(vec3 way) { return way.y > 0.0 ? mix(night, haze, exp(-way.y * 6.5)) : mix(below, haze, exp(way.y * 11.0)); }`

/** How bright the air is at each point of a route, 0 to 1. Worked out once: it never depends on time. */
export function lightOf(route: FlightRoute, shape: Pick<RoadShape, 'section'>): (distance: number) => number {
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
    return calm + (1 - calm) * port
  }
}

export class Horizon {
  readonly group = new Group()
  /** The colour far things fade into. The scene's fog takes it. */
  readonly haze = new Color()
  /** The same sky, for shaders of other things. */
  readonly sky: SkyLight
  private readonly airs: readonly [Color, Color]
  private readonly light: (distance: number) => number

  constructor(kit: Kit, private readonly route: FlightRoute, shape: Pick<RoadShape, 'section'>) {
    this.light = lightOf(route, shape)
    const airOf = (id: string) => AIR.clone().lerp(new Color(planetStyle(PLANET_MAP[id]).rim), OWN_AIR)
    this.airs = [airOf(route.fromId), airOf(route.toId)]
    this.sky = { haze: { value: this.haze }, night: { value: NIGHT }, below: { value: BELOW } }

    const air = kit.own(
      new ShaderMaterial({
        uniforms: this.sky,
        vertexShader: `
          varying vec3 vWay;
          void main() { vWay = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
        fragmentShader: `
          varying vec3 vWay;
          ${SKY_GLSL}
          void main() {
            gl_FragColor = vec4(skyAt(normalize(vWay)), 1.0);
            #include <colorspace_fragment>
          }`,
        side: BackSide,
        depthTest: false,
        depthWrite: false,
      }),
    )
    const dome = new Mesh(kit.own(new SphereGeometry(100, 24, 16)), air)
    dome.renderOrder = ORDER.air
    dome.frustumCulled = false
    this.group.add(dome)
    this.update(0)
  }

  /** Sets the air for a place on the road. `camera` is where all of it is seen from. */
  update(distance: number, camera?: Vector3): void {
    if (camera) this.group.position.copy(camera)
    const light = this.light(distance)
    const share = smooth(0.2, 0.8, distance / this.route.length)
    this.haze.copy(this.airs[0]).lerp(this.airs[1], share).multiplyScalar(light).lerp(NIGHT, (1 - light) * 0.5)
  }
}
