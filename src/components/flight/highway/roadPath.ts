import type { FlightRoute } from '../../../flight'
import { hashString } from '../../../utils/hash'
import { roadShape, smooth, type RoadShape } from './roadShape'

/**
 * Where the highway goes. The flight model knows a road only as a length; this
 * bends it through space, and is the one place that turns "14 km along, 15 m
 * right of centre" into a point. No renderer in here.
 *
 * Axes are three.js's: y is up and a thing facing down the road faces -z.
 */

/** Metres between stored points. Bends are kilometres long, so this is ample. */
const STEP = 10
/** The road is dead straight for this far at each end, for the port to line up on. */
const STRAIGHT = 1300
/** ...and eases into its bends over this much more. */
const EASE = 1600
export interface RoadPoint {
  x: number
  y: number
  z: number
  /** Radians. Positive turns right. */
  heading: number
  /** Radians. Positive climbs. */
  pitch: number
}

export interface RoadPath {
  length: number
  /** The centre line. Past either end it carries straight on. */
  at(distance: number): RoadPoint
  /**
   * A point beside the centre line, square to the road. Given `from`, square to
   * the road there instead, and straight on: for what crosses at that place.
   */
  offset(distance: number, lateral: number, height: number, from?: number): RoadPoint
  /** Its width, lanes and levels. The heights are already in the centre line. */
  shape: RoadShape
  /**
   * Left and right edge of the outbound road, tapering where lanes start and
   * end. The road does not stop at a port: past the slip its through lanes go on.
   */
  edges(distance: number): [number, number]
  /** How hard the road bends here, in radians per metre. */
  bend(distance: number): number
}

/** The offset of a point from its centre line, square to the road there. */
function aside(p: RoadPoint, lateral: number, height: number): RoadPoint {
  const { heading, pitch } = p
  return {
    x: p.x + Math.cos(heading) * lateral - Math.sin(heading) * Math.sin(pitch) * height,
    y: p.y + Math.cos(pitch) * height,
    z: p.z + Math.sin(heading) * lateral + Math.cos(heading) * Math.sin(pitch) * height,
    heading,
    pitch,
  }
}

export function createRoadPath(route: FlightRoute): RoadPath {
  const { length } = route
  // Both directions are the same road, so they share its bends, met in the
  // opposite order.
  const [first, second] = [route.fromId, route.toId].sort()
  const reversed = first !== route.fromId
  const seed = hashString(`road:${first}:${second}`)
  const phase = (seed % 628) / 100
  const shape = roadShape(route)
  const curve = (s: number) => {
    const d = reversed ? length - s : s
    const ease = smooth(STRAIGHT, STRAIGHT + EASE, d) * smooth(STRAIGHT, STRAIGHT + EASE, length - d)
    return {
      heading: ease * (0.42 * Math.sin(d / 900 + phase) + 0.16 * Math.sin(d / 430 + 2 * phase)),
      pitch: ease * 0.07 * Math.sin(d / 620 + phase) * (reversed ? -1 : 1),
    }
  }

  const count = Math.ceil(length / STEP) + 1
  const points: RoadPoint[] = []
  let x = 0
  let y = 0
  let z = 0
  for (let i = 0; i < count; i++) {
    const { heading, pitch } = curve(i * STEP)
    // A ramp is added to the road's own rise and fall.
    const lift = shape.height(i * STEP)
    const slope = Math.atan((shape.height((i + 0.5) * STEP) - shape.height((i - 0.5) * STEP)) / STEP)
    points.push({ x, y: y + lift, z, heading, pitch: pitch + slope })
    const mid = curve((i + 0.5) * STEP)
    x += Math.sin(mid.heading) * Math.cos(mid.pitch) * STEP
    y += Math.sin(mid.pitch) * STEP
    z -= Math.cos(mid.heading) * Math.cos(mid.pitch) * STEP
  }

  const at = (distance: number): RoadPoint => {
    const place = Math.min(count - 2, Math.max(0, Math.floor(distance / STEP)))
    const a = points[place]
    const b = points[place + 1]
    // Outside 0..1 past the ends, which is what carries the line straight on.
    const t = distance / STEP - place
    const mix = (from: number, to: number) => from + (to - from) * t
    return {
      x: mix(a.x, b.x),
      y: mix(a.y, b.y),
      z: mix(a.z, b.z),
      heading: mix(a.heading, b.heading),
      pitch: mix(a.pitch, b.pitch),
    }
  }

  return {
    length,
    at,
    offset: (distance, lateral, height, from = distance) => {
      const p = aside(at(from), lateral, height)
      const on = distance - from
      if (on === 0) return p
      const flat = Math.cos(p.pitch) * on
      return { ...p, x: p.x + Math.sin(p.heading) * flat, y: p.y + Math.sin(p.pitch) * on, z: p.z - Math.cos(p.heading) * flat }
    },
    shape,
    edges: shape.own,
    bend: (distance) => (at(distance + STEP).heading - at(distance - STEP).heading) / (2 * STEP),
  }
}
