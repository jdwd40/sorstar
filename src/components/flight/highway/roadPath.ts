import { LANE_WIDTH, segmentAt, type FlightRoute } from '../../../flight'
import { hashString } from '../../../utils/hash'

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
/** A road changes width over this far either side of where its lanes change. */
const TAPER = 60
/** The apron beside the destination slip, a lane wide: how far before the docking stretch it opens. */
const APRON_LEAD = 230
/** The slip and apron end this far past the berth. The through lanes carry on. */
const SLIP_END = 62

/** Centre of the road going the other way, metres to the left, and how high it runs. */
export const ONCOMING_LATERAL = -130
export const ONCOMING_HEIGHT = 8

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
  /** A point beside the centre line, square to the road. */
  offset(distance: number, lateral: number, height: number): RoadPoint
  /**
   * Left and right edge of the outbound road, tapering where lanes start and
   * end. The road does not stop at a port: past the slip its through lanes go on.
   */
  edges(distance: number): [number, number]
  /** How hard the road bends here, in radians per metre. */
  bend(distance: number): number
}

export const smooth = (low: number, high: number, v: number): number => {
  const t = Math.min(1, Math.max(0, (v - low) / (high - low)))
  return t * t * (3 - 2 * t)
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
  const shape = (s: number) => {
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
    const { heading, pitch } = shape(i * STEP)
    points.push({ x, y, z, heading, pitch })
    const mid = shape((i + 0.5) * STEP)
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

  const edgesOf = (distance: number): [number, number] => {
    const { laneCentres } = segmentAt(route, distance)
    return [laneCentres[0] - LANE_WIDTH / 2, laneCentres[laneCentres.length - 1] + LANE_WIDTH / 2]
  }

  const lanesAt = (distance: number): [number, number] => {
    for (const { end } of route.segments) {
      if (end >= length || Math.abs(distance - end) > TAPER) continue
      const before = edgesOf(end - 1)
      const after = edgesOf(end + 1)
      const t = smooth(end - TAPER, end + TAPER, distance)
      return [before[0] + (after[0] - before[0]) * t, before[1] + (after[1] - before[1]) * t]
    }
    return edgesOf(distance)
  }
  const apronAt = route.segments[route.segments.length - 1].start - APRON_LEAD

  return {
    length,
    at,
    offset: (distance, lateral, height) => aside(at(distance), lateral, height),
    edges: (distance) => {
      const [left, right] = lanesAt(distance)
      const past = Math.max(-distance, distance - length)
      const through = segmentAt(route, length / 2).laneCentres
      const inner = through[through.length - 1] + LANE_WIDTH / 2
      const apron = LANE_WIDTH * smooth(apronAt - TAPER, apronAt, distance)
      return [left, right + apron + (inner - right - apron) * smooth(SLIP_END, SLIP_END + 26, past)]
    },
    bend: (distance) => (at(distance + STEP).heading - at(distance - STEP).heading) / (2 * STEP),
  }
}
