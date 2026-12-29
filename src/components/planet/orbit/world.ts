import type { Group, IUniform, Texture } from 'three'
import type { PlanetStyle } from '../../ui/planetStyle'
import type { Kit } from '../../flight/highway/kit'

/**
 * One world seen from orbit: a file each in `worlds/`, listed in
 * `worlds/index.ts`, with an `OrbitWorld` as its default export.
 *
 * The world sits at the origin with y up. Make its body about 10 across the
 * radius. The viewer owns the canvas, the camera, the sun, the stars, the
 * clock and the player's hands; a world says what is there and where it all is
 * at a given moment. `worlds/test/` has a planet and a rock to copy from.
 *
 * To throw a world away the viewer disposes `kit`. Anything a world makes with
 * `new` that has a `dispose` (geometry, material, texture, instanced mesh) must
 * go through `kit.own(...)`. There is nothing else to clean up: no timers, no
 * listeners, no animation frames of a world's own.
 */
export interface OrbitWorld {
  /** What the picture shows, for someone who cannot see it. One sentence. */
  describe: string
  framing: Framing
  /** Which way the sun is, from the world. It does not turn with the view. */
  sun: readonly [x: number, y: number, z: number]
  /** The moment, in seconds, shown when nothing may move, and where the clock starts. */
  stillAt: number
  build(ctx: OrbitContext): OrbitModel
}

export interface Framing {
  /** Half the width and half the height that must be in the picture, whatever its shape. */
  fit: readonly [width: number, height: number]
  /** Where the camera starts, in radians round the world and up from its equator. */
  yaw: number
  pitch: number
}

export interface OrbitContext {
  /** Makes and keeps the parts: boxes, tubes, paint and lights. `bake` welds parts that never move apart. */
  kit: Kit
  style: PlanetStyle
  /** `low` on phones and slow devices: fewer pieces, smaller maps, no shadows. */
  detail: 'full' | 'low'
  /** 0 to 1, the same numbers on every visit. Never use Math.random. */
  random: () => number
  /** Paints a map for a round body on the graphics chip. See `PaintedMap`. */
  paint(map: PaintedMap): Texture
}

/**
 * A map to wrap round a sphere, painted by a scrap of GLSL that is asked about
 * points on the sphere, so it has no seam and no pinched poles.
 */
export interface PaintedMap {
  /** Pixels round the equator, half as many from pole to pole. 1024 is plenty for most; `low` halves it. */
  width: number
  /**
   * GLSL holding `vec4 paint(vec3 p)`, where p is the point on a unit sphere.
   * From `noise.ts` it can use noise, fbm, ridges and cells.
   */
  glsl: string
  uniforms?: Record<string, IUniform>
  /** True for colours, which are given as linear light. False (the default) for heights and masks. */
  color?: boolean
}

export interface OrbitModel {
  /**
   * Everything in it must stay inside the picture at the starting view, but for
   * craft that come and go: put those in a group named `passing`.
   */
  group: Group
  /**
   * Puts everything that moves where it is at a moment, in seconds. Work it out
   * from `at` alone, never from the last call: the clock can be stopped,
   * restarted or asked for one moment only.
   */
  pose(at: number): void
}
