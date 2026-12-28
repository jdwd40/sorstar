/**
 * Cameras, radar and road rules (#52), on keep-left roads only. The first road
 * has its speed patrols and nothing here.
 *
 * Keep left, pass right. A camera or a radar reads speed, at one line across
 * the road, and posts a receipt. A patrol can also see how a ship is driven:
 * passing too close, weaving, and overtaking on the left. Nothing is an offence
 * unless somebody able to see it did, and nothing the autopilot does ever is.
 * Pure: the same road and seed give the same cameras.
 */
import { hashString } from '../utils/hash'
import { laneCentre, laneOpenBetween, sectionAt, sightLine, type Road } from './road'
import type { FlightRoute } from './route'

export type OffenceKind = 'speed' | 'clearance' | 'weaving' | 'passed-left'
export type Observer = 'patrol' | 'camera' | 'radar'

/** How far over the limit a camera and a radar take notice. Patrols use `SPEEDING_TOLERANCE`. */
export const CAMERA_TOLERANCE = 0.1
export const RADAR_TOLERANCE = 0.08
/** How far ahead of a camera its warning sign stands, in metres. */
export const CAMERA_WARNING = 1_500

/** Metres of clear space wanted beside a ship being passed. */
export const MIN_CLEARANCE = 6
/** m/s faster than the other ship before a pass is judged at all. */
export const PASSING_SPEED = 15
/** This many lane changes inside the window, with traffic about, is weaving. */
export const WEAVE_CHANGES = 3
export const WEAVE_WINDOW_MS = 12_000
export const WEAVE_TRAFFIC_M = 150
/** A look older than this says nothing about what has happened since. */
const STALE_MS = 2_500
/** Moving left this recently before getting past is passing on the left on purpose. */
export const LEFT_MOVE_MS = 20_000
/** A lane that ends or is shut this soon has to be left: a mandatory diversion. */
export const DIVERSION_M = 1_500
/** A ship this close behind and gaining by this much is being made way for. */
export const YIELD_BEHIND_M = 200
export const YIELD_CLOSING = 5
/**
 * Traffic slower than this share of the limit is a queue: the left may run past
 * it. A ship that slow is in one, or standing in it, and changing lanes there is
 * not weaving.
 */
export const QUEUE_SHARE = 0.6
export const FLAT_FINE: Readonly<Record<Exclude<OffenceKind, 'speed'>, number>> = { clearance: 15, weaving: 10, 'passed-left': 10 }

/** Half the ship's width, and half a usual hauler's. */
const SHIP_HALF = 10
const OTHER_HALF = 5
const SHIP_LENGTH_M = 40
/** The first of the slip lanes: nothing on or beside them is judged. */
const SLIP = 5

export interface Camera {
  id: string
  kind: 'camera' | 'radar'
  /** The line it reads, in route metres. */
  distance: number
  level: number
}

/** A fixed camera's sign. A radar has none. */
export interface CameraSign {
  distance: number
  cameraAt: number
}

/** Spacing of the places a camera or radar may be, in metres, and how often one is there. */
const CAMERA_EVERY = 45_000
const CAMERA_PERCENT = 45
const RADAR_PERCENT = 30

/** The cameras and radars on a journey. Plenty of road has neither, and none is in a tunnel. */
export function placeCameras(route: FlightRoute, seed: number): Camera[] {
  if (route.rules === 'v7') return []
  const open = route.profile[2]
  const out: Camera[] = []
  const span = open.endDistance - open.startDistance
  const slots = Math.max(1, Math.round(span / CAMERA_EVERY))
  for (const [kind, percent] of [['camera', CAMERA_PERCENT], ['radar', RADAR_PERCENT]] as const) {
    for (let i = 0; i < slots; i++) {
      const key = `${kind}@${route.id}@${seed}~${i}`
      if (hashString(`${key}:here`) % 100 >= percent) continue
      const distance = Math.round(open.startDistance + ((i + (hashString(`${key}:where`) % 1000) / 1000) * span) / slots)
      const [from, to] = sightLine(route.road, distance)
      const section = sectionAt(route.road, distance)
      if (section.tunnel || distance < from || distance > to) continue
      out.push({ id: `${kind}-${i + 1}`, kind, distance, level: section.level })
    }
  }
  return out.sort((a, b) => a.distance - b.distance)
}

export const cameraSigns = (cameras: readonly Camera[]): CameraSign[] =>
  cameras.filter((c) => c.kind === 'camera').map((c) => ({ distance: Math.max(0, c.distance - CAMERA_WARNING), cameraAt: c.distance }))

export const cameraTolerance = (kind: Camera['kind']): number => (kind === 'camera' ? CAMERA_TOLERANCE : RADAR_TOLERANCE)

/** What is remembered between ticks. Not saved: a reload forgets in the pilot's favour. */
export interface DriveTrack {
  lane: number
  /** Flight time of recent lane changes, oldest first, and of the last one to the left. */
  changes: number[]
  leftAt: number | null
  /** Flight time it was last looked at. After a gap nothing before it counts. */
  seenMs?: number
}

export interface Seen {
  manual: boolean
  elapsedMs: number
  distance: number
  /** How far the ship was at the tick before. */
  before: number
  speed: number
  speedLimit: number
  lane: number
  lateral: number
  neighbours: readonly { lane: number; distance: number; speed: number; length?: number }[]
  /** Works, closures and incidents, where lanes are being left and rejoined. */
  excused: readonly (readonly [from: number, to: number])[]
}

export interface Breach {
  kind: Exclude<OffenceKind, 'speed'>
  /** Metres between hulls, for a close pass. */
  gap?: number
}

/** Standing or crawling: under the speed at which traffic counts as a queue. */
const queueing = (now: Pick<Seen, 'speed' | 'speedLimit'>): boolean => now.speed < now.speedLimit * QUEUE_SHARE

export function follow(track: DriveTrack | undefined, now: Seen, road: Road): DriveTrack {
  const fresh = track && now.elapsedMs - (track.seenMs ?? now.elapsedMs) < STALE_MS ? track : undefined
  const before = fresh ?? { lane: now.lane, changes: [], leftAt: null }
  const changes = before.changes.filter((at) => now.elapsedMs - at < WEAVE_WINDOW_MS)
  if (now.lane === before.lane) return { ...before, changes, seenMs: now.elapsedMs }
  // A change the road or the traffic asked for counts towards nothing: the lane
  // left behind is about to end or shut, or the pilot moved left out of the way.
  const diverted = !laneOpenBetween(road, before.lane, now.distance, now.distance + DIVERSION_M)
  const yielded =
    now.lane > before.lane &&
    now.neighbours.some((n) => n.lane === before.lane && n.distance < now.distance && now.distance - n.distance < YIELD_BEHIND_M && n.speed > now.speed + YIELD_CLOSING)
  if (diverted || yielded) return { lane: now.lane, changes, leftAt: null, seenMs: now.elapsedMs }
  // Keep-left: the lane id rises towards the slow side, which is the pilot's left.
  return {
    lane: now.lane,
    // A change made in a queue is not one to count: it is forgotten with the rest when the queue moves off.
    changes: now.manual ? (queueing(now) ? changes : [...changes, now.elapsedMs]) : [],
    leftAt: now.manual && now.lane > before.lane ? now.elapsedMs : before.leftAt,
    seenMs: now.elapsedMs,
  }
}

/** What a patrol watching this moment would see done wrong, if anything. */
export function breach(route: FlightRoute, track: DriveTrack, now: Seen): Breach | null {
  if (!now.manual || route.rules === 'v7' || now.lane >= SLIP) return null
  if (now.excused.some(([from, to]) => now.distance >= from && now.distance <= to)) return null
  const near = now.neighbours.filter((n) => n.lane < SLIP)
  const reach = (n: Seen['neighbours'][number]) => (SHIP_LENGTH_M + (n.length ?? SHIP_LENGTH_M)) / 2
  for (const n of near) {
    const across = laneCentre(route.road, n.lane) - now.lateral
    const rel = n.distance - now.distance
    const closing = now.speed - n.speed
    if (closing < PASSING_SPEED) continue
    const gap = Math.abs(across) - SHIP_HALF - OTHER_HALF
    // Overlapping would be a collision, which is another matter.
    if (Math.abs(rel) < reach(n) && gap >= 0 && gap < MIN_CLEARANCE) return { kind: 'clearance', gap: Math.round(gap * 10) / 10 }
    // Drawing level from behind this tick, with the other ship on the right.
    const passed = rel <= 0 && n.distance - now.before > 0
    const onItsLeft = across > (SHIP_HALF + OTHER_HALF)
    const queue = n.speed < now.speedLimit * QUEUE_SHARE
    if (passed && onItsLeft && !queue && track.leftAt !== null && now.elapsedMs - track.leftAt < LEFT_MOVE_MS) {
      return { kind: 'passed-left' }
    }
  }
  if (!queueing(now) && track.changes.length >= WEAVE_CHANGES && near.some((n) => Math.abs(n.distance - now.distance) < WEAVE_TRAFFIC_M)) {
    return { kind: 'weaving' }
  }
  return null
}
