import { PLANET_MAP, distanceBetween } from '../data/gameData'
import {
  APPROACH_BRAKE_MS,
  APPROACH_HOLD_MS,
  APPROACH_LIMIT,
  APPROACH_SPEED,
  CRUISE_BRAKE_MS,
  CRUISE_LIMIT,
  CRUISE_SPEED,
  DEPARTURE_LIMIT,
  DEPARTURE_MS,
  DEPARTURE_SPEED,
  DOCKING_LIMIT,
  DOCKING_MS,
  DOCKING_SPEED,
  EXIT_SPACING_MS,
  LANE_WIDTH,
  MAX_PACE,
  MAX_SCHEDULED_LY,
  MERGE_MS,
  MIN_SCHEDULED_LY,
  SCHEDULE_SECONDS,
  SIGN_LEAD_MS,
} from './constants'

/** The five stretches of a journey, in the order they are flown. */
export type FlightPhase = 'departure' | 'merge' | 'cruise' | 'approach' | 'docking'

/** One stretch of road, measured in metres from the departure berth. */
export interface RouteSegment {
  phase: FlightPhase
  start: number
  end: number
  speedLimit: number
  /** Lateral offset of each lane centre in metres, left to right. */
  laneCentres: number[]
  /** The lane the autopilot keeps to. */
  defaultLane: number
  /** The most pace a pilot can ask for here. See MAX_PACE. */
  maxPace: number
}

/**
 * One constant-acceleration piece of the standard profile. Together the pieces
 * say where a ship on the timetable is at every millisecond, and how fast.
 */
export interface ProfilePiece {
  phase: FlightPhase
  startMs: number
  endMs: number
  startDistance: number
  endDistance: number
  startSpeed: number
  endSpeed: number
}

export type RouteSign =
  | { kind: 'limit'; distance: number; appliesAt: number; speedLimit: number }
  | { kind: 'exit'; distance: number; appliesAt: number; exitId: string }
  | { kind: 'port'; distance: number; appliesAt: number; planetId: string }

/** A place a slip road can leave the highway. Nothing is built there yet. */
export interface RouteExit {
  id: string
  /** Where the slip road leaves. */
  distance: number
  /** Where its advance sign stands. */
  signDistance: number
  /** The lane the slip road leaves from. */
  lane: number
}

/** One direction of one journey. Plain data: safe to store, send or compare. */
export interface FlightRoute {
  id: string
  fromId: string
  toId: string
  /** Map distance, exactly as the calendar and the fuel bill see it. */
  distanceLy: number
  /** Standard autopilot time, departure to docked. */
  scheduledMs: number
  /** Road length in metres. */
  length: number
  segments: RouteSegment[]
  profile: ProfilePiece[]
  signs: RouteSign[]
  exits: RouteExit[]
}

export type FlightRoutePlan = { ok: true; route: FlightRoute } | { ok: false; reason: string }

/**
 * Scheduled seconds for a map distance. Distances outside the timetable take
 * the nearest timing it has, so a future 12 ly route flies as a 9 ly one
 * rather than failing.
 */
export function scheduledSeconds(distanceLy: number): number {
  const ly = Number.isFinite(distanceLy) ? Math.round(distanceLy) : MIN_SCHEDULED_LY
  return SCHEDULE_SECONDS[Math.min(MAX_SCHEDULED_LY, Math.max(MIN_SCHEDULED_LY, ly))]
}

/**
 * Lane centres, the same everywhere so a lane number means one place across
 * the road: 0 is the passing lane, 1 the cruising lane, 2 the slow lane. Lane 3
 * is the port slip, which exists only beside a port: the ship leaves a berth
 * along it, joins the highway from it, and leaves the highway onto it to dock.
 */
const lanes = (count: number): number[] => Array.from({ length: count }, (_, i) => (i - 1) * LANE_WIDTH)

/**
 * Plans the highway from one planet to another. Rejects a destination that is
 * missing, unknown, or the planet the ship is already at.
 */
export function planFlight(
  fromId: string | null | undefined,
  toId: string | null | undefined,
): FlightRoutePlan {
  const from = fromId ? PLANET_MAP[fromId] : undefined
  const to = toId ? PLANET_MAP[toId] : undefined
  if (!from) return { ok: false, reason: 'Unknown origin.' }
  if (!to) return { ok: false, reason: 'Unknown destination.' }
  if (from.id === to.id) return { ok: false, reason: 'Already docked here.' }

  const distanceLy = distanceBetween(from, to)
  const scheduledMs = scheduledSeconds(distanceLy) * 1000
  const fixedMs =
    DEPARTURE_MS + MERGE_MS + CRUISE_BRAKE_MS + APPROACH_HOLD_MS + APPROACH_BRAKE_MS + DOCKING_MS
  const cruiseMs = scheduledMs - fixedMs

  // The standard profile, written in time so its length is the schedule by
  // construction. Distances fall out of it; nothing is tuned to fit.
  const steps: [FlightPhase, number, number, number][] = [
    ['departure', DEPARTURE_MS, 0, DEPARTURE_SPEED],
    ['merge', MERGE_MS, DEPARTURE_SPEED, CRUISE_SPEED],
    ['cruise', cruiseMs, CRUISE_SPEED, CRUISE_SPEED],
    ['cruise', CRUISE_BRAKE_MS, CRUISE_SPEED, APPROACH_SPEED],
    ['approach', APPROACH_HOLD_MS, APPROACH_SPEED, APPROACH_SPEED],
    ['approach', APPROACH_BRAKE_MS, APPROACH_SPEED, DOCKING_SPEED],
    ['docking', DOCKING_MS, DOCKING_SPEED, 0],
  ]
  const profile: ProfilePiece[] = []
  let ms = 0
  let metres = 0
  for (const [phase, duration, startSpeed, endSpeed] of steps) {
    const run = ((startSpeed + endSpeed) / 2) * (duration / 1000)
    profile.push({
      phase,
      startMs: ms,
      endMs: ms + duration,
      startDistance: metres,
      endDistance: metres + run,
      startSpeed,
      endSpeed,
    })
    ms += duration
    metres += run
  }
  const length = metres

  const shape: Record<FlightPhase, Pick<RouteSegment, 'speedLimit' | 'laneCentres' | 'defaultLane'>> = {
    departure: { speedLimit: DEPARTURE_LIMIT, laneCentres: lanes(4), defaultLane: 3 },
    merge: { speedLimit: CRUISE_LIMIT, laneCentres: lanes(4), defaultLane: 2 },
    cruise: { speedLimit: CRUISE_LIMIT, laneCentres: lanes(3), defaultLane: 1 },
    approach: { speedLimit: APPROACH_LIMIT, laneCentres: lanes(4), defaultLane: 3 },
    docking: { speedLimit: DOCKING_LIMIT, laneCentres: lanes(4), defaultLane: 3 },
  }
  const segments: RouteSegment[] = []
  for (const piece of profile) {
    const last = segments[segments.length - 1]
    if (last && last.phase === piece.phase) {
      last.end = piece.endDistance
    } else {
      segments.push({
        phase: piece.phase,
        start: piece.startDistance,
        end: piece.endDistance,
        ...shape[piece.phase],
        maxPace: MAX_PACE[piece.phase],
      })
    }
  }

  // Exits sit evenly along the open cruise of this direction. The way back has
  // its own: arriving takes more road than leaving, so the two do not line up.
  const open = profile[2]
  const exitCount = Math.max(1, Math.round(cruiseMs / EXIT_SPACING_MS))
  const signLead = (CRUISE_SPEED * SIGN_LEAD_MS) / 1000
  const exits: RouteExit[] = Array.from({ length: exitCount }, (_, i) => {
    const distance =
      open.startDistance + ((i + 0.5) / exitCount) * (open.endDistance - open.startDistance)
    return {
      id: `exit-${i + 1}`,
      distance,
      signDistance: Math.max(open.startDistance, distance - signLead),
      lane: shape.cruise.laneCentres.length - 1,
    }
  })

  const signs: RouteSign[] = exits.map((exit) => ({
    kind: 'exit',
    distance: exit.signDistance,
    appliesAt: exit.distance,
    exitId: exit.id,
  }))
  const route: FlightRoute = {
    id: `${from.id}>${to.id}`,
    fromId: from.id,
    toId: to.id,
    distanceLy,
    scheduledMs,
    length,
    segments,
    profile,
    signs,
    exits,
  }
  // A limit sign stands ahead of every change of limit, far enough back that a
  // ship on the timetable passes it before it has to start slowing.
  for (let i = 1; i < segments.length; i++) {
    const segment = segments[i]
    if (segment.speedLimit === segments[i - 1].speedLimit) continue
    const boundaryMs = standardMsAtDistance(route, segment.start)
    signs.push({
      kind: 'limit',
      distance: distanceAtStandardMs(route, Math.max(0, boundaryMs - SIGN_LEAD_MS)),
      appliesAt: segment.start,
      speedLimit: segment.speedLimit,
    })
  }
  // The port is named where the restricted approach begins. The view is free
  // to make it recognisable earlier; this is where its name may appear.
  const approach = segments.find((segment) => segment.phase === 'approach')!
  signs.push({ kind: 'port', distance: approach.start, appliesAt: length, planetId: to.id })
  signs.sort((a, b) => a.distance - b.distance)
  return { ok: true, route }
}

function pieceAtMs(route: FlightRoute, ms: number): ProfilePiece {
  for (const piece of route.profile) if (ms < piece.endMs) return piece
  return route.profile[route.profile.length - 1]
}

const acceleration = (piece: ProfilePiece): number =>
  ((piece.endSpeed - piece.startSpeed) * 1000) / (piece.endMs - piece.startMs)

/** Where a ship on the standard profile is after this many milliseconds. */
export function distanceAtStandardMs(route: FlightRoute, ms: number): number {
  if (ms <= 0) return 0
  if (ms >= route.scheduledMs) return route.length
  const piece = pieceAtMs(route, ms)
  const t = (ms - piece.startMs) / 1000
  return piece.startDistance + piece.startSpeed * t + 0.5 * acceleration(piece) * t * t
}

/** How fast a ship on the standard profile is flying at that moment. */
export function standardSpeedAtMs(route: FlightRoute, ms: number): number {
  if (ms <= 0 || ms >= route.scheduledMs) return 0
  const piece = pieceAtMs(route, ms)
  return piece.startSpeed + (acceleration(piece) * (ms - piece.startMs)) / 1000
}

/** The inverse of distanceAtStandardMs: when the timetable reaches a distance. */
export function standardMsAtDistance(route: FlightRoute, distance: number): number {
  if (distance <= 0) return 0
  if (distance >= route.length) return route.scheduledMs
  const piece = route.profile.find((p) => distance < p.endDistance) ?? route.profile[route.profile.length - 1]
  const run = distance - piece.startDistance
  const a = acceleration(piece)
  const t =
    a === 0
      ? run / piece.startSpeed
      : (Math.sqrt(Math.max(0, piece.startSpeed * piece.startSpeed + 2 * a * run)) - piece.startSpeed) / a
  return Math.min(piece.endMs, piece.startMs + t * 1000)
}

/** The stretch of road a distance falls in. The far end belongs to docking. */
export function segmentAt(route: FlightRoute, distance: number): RouteSegment {
  for (const segment of route.segments) if (distance < segment.end) return segment
  return route.segments[route.segments.length - 1]
}
