import { PLANETS, PLANET_MAP, distanceBetween } from '../data/gameData'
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
  END_STAGE_MS,
  EXIT_SPACING_MS,
  LANE_WIDTH,
  MAX_PACE,
  MAX_SCHEDULED_LY,
  MERGE_MS,
  MIN_SCHEDULED_LY,
  SCHEDULE_SECONDS,
  SIGN_LEAD_MS,
  STAGE_MS,
} from './constants'
import { laneCentre, sectionAt, v7Road, type Road, type RoadRules } from './road'
import { ROAD_SIGN_LEAD, planKeepLeftRoad } from './roadPlan'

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

/** Signs about the road itself, kept apart from the three kinds above so nothing that reads those has to change. */
export type RoadSign =
  /** The number of through lanes on the ship's side changes. `ends` is the lane that stops, if one does; move `merge`. */
  | { kind: 'lanes'; distance: number; appliesAt: number; lanes: number; ends: number | null; merge: 'left' | 'right' | null }
  /**
   * Which lanes go where at an interchange. `through` lanes carry on to `planetId`,
   * the ship's destination; `exit` is the lane that leaves, for somewhere else.
   */
  | { kind: 'direction'; distance: number; appliesAt: number; planetId: string; through: number[]; exit: number | null }
  | { kind: 'tunnel'; distance: number; appliesAt: number; length: number }
  /** A bridge ahead, or the ship's own road climbing over one. `clearance` is the room under the upper deck. */
  | { kind: 'crossing'; distance: number; appliesAt: number; over: boolean; clearance: number }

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

/**
 * What a stretch of open cruise is for. A long road is a run of these, each
 * with its own traffic and its own view, so ten minutes is not ninety seconds
 * played seven times.
 */
export type StageKind = 'departure' | 'wave' | 'quiet' | 'interchange' | 'service' | 'patrol' | 'reveal'

/** One stretch of open cruise, measured in metres from the departure berth. */
export interface RouteStage {
  kind: StageKind
  start: number
  end: number
}

/** One direction of one journey. Plain data: safe to store, send or compare. */
export interface FlightRoute {
  /**
   * `from>to`, whatever the road's rules: the two roads between a pair are the same length on the same
   * timetable, so a flight's distance means the same place on either, and a build that knows only the
   * first roads can carry a keep-left flight on. `rules` says which road this is.
   */
  id: string
  /** The rules this road was built under. A journey keeps them from departure to dock. */
  rules: RoadRules
  /** Lanes, sides, levels and crossings. Everything that needs to know where a lane is reads it here. */
  road: Road
  fromId: string
  toId: string
  /** Map distance, exactly as the calendar and the fuel bill see it. */
  distanceLy: number
  /** Standard autopilot time, departure to docked. */
  scheduledMs: number
  /**
   * What the timetable holds on open road, in m/s, where that is not `CRUISE_SPEED`: a ship with a
   * better engine flies the same road on a shorter timetable. See `withCruise`.
   */
  cruiseSpeed?: number
  /** Road length in metres. */
  length: number
  segments: RouteSegment[]
  profile: ProfilePiece[]
  signs: RouteSign[]
  /** Lane changes, tunnels, crossings and directions, in the order they are passed. Empty on the first roads. */
  roadSigns: RoadSign[]
  exits: RouteExit[]
  /**
   * The open cruise as a run of stages, in the order they are flown. The return
   * trip crosses the same stretches the other way, except that the first is
   * always leaving the origin and the last always the destination coming into view.
   */
  stages: RouteStage[]
  /**
   * Which edition of the road's traffic and events a journey on it meets; absent means the first.
   * The road itself is the same in every edition: same id, length, timetable, exits and seeds.
   * See `ROAD_EDITION`.
   */
  edition?: number
}

/**
 * The edition a journey booked today sets out on. A journey keeps the one it left with to its dock
 * (`Journey.edition`), so a flight saved before an update meets the same vehicles and the same
 * things in the way after it. Anything that would change what a seed puts on the road asks
 * `editionOf(route)` and keeps its old answer for the older editions.
 *
 * 1: the roads as first built. 2: more kinds of vehicle (#157). 3: more breakdowns and roadworks,
 * scenes beside the road, and port traffic that keeps out of a full apron (#158). 4: short roads
 * get their share of both (#166). 5: fast small traffic coming up from behind, and drivers who need
 * time to see a truck that pulls out in front of them (#204).
 */
export const ROAD_EDITION = 5

/** The edition of a route's traffic and events: 1 unless the journey says otherwise. Always 1 on the first roads. */
export const editionOf = (route: Pick<FlightRoute, 'edition' | 'rules'>): number => (route.rules === 'v7' ? 1 : (route.edition ?? 1))

/** The parts of every trip that are not open cruise. */
const FIXED_MS = DEPARTURE_MS + MERGE_MS + CRUISE_BRAKE_MS + APPROACH_HOLD_MS + APPROACH_BRAKE_MS + DOCKING_MS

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

/** How many signed exits a road with this scheduled time has. */
export function exitCountFor(scheduledMs: number): number {
  return Math.max(1, Math.round((scheduledMs - FIXED_MS) / EXIT_SPACING_MS))
}

/**
 * Which exit a road's service stop is at, counted from 1 from either end, or
 * null if the road has none: the one nearest the middle, on roads of three
 * light years or more.
 */
export function stationExitNumber(distanceLy: number, exitCount: number): number | null {
  return distanceLy < 3 ? null : Math.ceil(exitCount / 2)
}

/** A repeatable number from the two worlds a road joins, the same in both directions. */
function pairNumber(a: string, b: string): number {
  const key = a < b ? `${a}|${b}` : `${b}|${a}`
  let h = 0
  for (let i = 0; i < key.length; i++) h = (Math.imul(h, 31) + key.charCodeAt(i)) >>> 0
  return h
}

const MIDDLE_STAGES: StageKind[] = ['wave', 'quiet', 'interchange', 'patrol']

/**
 * Lays the open cruise out as stages. Each end is a stretch beside a port,
 * `END_STAGE_MS` long or a fifth of the cruise if that is less. The middle is
 * cut into stretches of about `STAGE_MS`: the one holding the service stop is
 * for that, and the rest take turns at traffic, quiet, an interchange and a
 * patrol stretch, starting from a different one on each road. The layout is the
 * same from either end, so a return trip passes the same places in reverse.
 */
function layStages(
  fromId: string,
  toId: string,
  distanceLy: number,
  cruiseMs: number,
  exitCount: number,
  start: number,
  end: number,
): RouteStage[] {
  const endMs = Math.min(END_STAGE_MS, cruiseMs * 0.2)
  const middleMs = cruiseMs - 2 * endMs
  let count = Math.max(1, Math.round(middleMs / STAGE_MS))
  // Worked out from the world `PLANETS` lists first, then turned round for the
  // trip back. Exits are spaced evenly, so the stop falls in the same stretch.
  const station = stationExitNumber(distanceLy, exitCount)
  // How far through the middle the stop is, from 0 to 1.
  const through = station === null ? 0 : (((station - 0.5) / exitCount) * cruiseMs - endMs) / middleMs
  // A stop must lie inside a stage, not on the line between two: one more stage moves the lines.
  const line = Math.round(through * count)
  if (station !== null && Math.abs(through * count - line) < 0.05 && line > 0 && line < count) count++
  const serviceAt = station === null ? -1 : Math.min(count - 1, Math.max(0, Math.floor(through * count)))
  const first = pairNumber(fromId, toId) % MIDDLE_STAGES.length
  const kinds: StageKind[] = []
  let turn = 0
  for (let place = 0; place < count; place++) {
    kinds.push(place === serviceAt ? 'service' : MIDDLE_STAGES[(first + turn++) % MIDDLE_STAGES.length])
  }
  const order = (id: string): number => PLANETS.findIndex((planet) => planet.id === id)
  if (order(fromId) > order(toId)) kinds.reverse()
  const metres = (ms: number): number => start + ((end - start) * ms) / cruiseMs
  const stages: RouteStage[] = [{ kind: 'departure', start, end: metres(endMs) }]
  for (let i = 0; i < count; i++) {
    stages.push({
      kind: kinds[i],
      start: metres(endMs + (middleMs * i) / count),
      end: metres(endMs + (middleMs * (i + 1)) / count),
    })
  }
  stages.push({ kind: 'reveal', start: metres(cruiseMs - endMs), end })
  return stages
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
  rules: RoadRules = 'v7',
): FlightRoutePlan {
  const from = fromId ? PLANET_MAP[fromId] : undefined
  const to = toId ? PLANET_MAP[toId] : undefined
  if (!from) return { ok: false, reason: 'Unknown origin.' }
  if (!to) return { ok: false, reason: 'Unknown destination.' }
  if (from.id === to.id) return { ok: false, reason: 'Already docked here.' }

  const distanceLy = distanceBetween(from, to)
  const scheduledMs = scheduledSeconds(distanceLy) * 1000
  const cruiseMs = scheduledMs - FIXED_MS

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
  const exitCount = exitCountFor(scheduledMs)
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
  const stages = layStages(from.id, to.id, distanceLy, cruiseMs, exitCount, open.startDistance, open.endDistance)
  const road =
    rules === 'keep-left'
      ? planKeepLeftRoad({
          fromId: from.id,
          toId: to.id,
          length,
          segments,
          profile,
          stages,
          exits,
          pair: pairNumber(from.id, to.id),
        })
      : v7Road(
          length,
          segments.find((segment) => segment.phase === 'cruise')!.start,
          segments.find((segment) => segment.phase === 'approach')!.start,
        )
  if (rules === 'keep-left') {
    // The same five stretches, on the new road's lanes: out along the port slip,
    // across into the slow lane, and the cruising lane wherever the road has one.
    // `defaultLaneAt` is what the autopilot keeps to; this is the stretch's usual.
    const centres = Array.from({ length: road.apron + 1 }, (_, lane) => laneCentre(road, lane))
    for (const segment of segments) {
      segment.laneCentres = centres
      segment.defaultLane =
        segment.phase === 'merge' ? road.slow : segment.phase === 'cruise' ? Math.max(0, road.slow - 1) : road.slip
    }
    for (const exit of exits) exit.lane = road.slow
  }
  const route: FlightRoute = {
    id: `${from.id}>${to.id}`,
    rules,
    road,
    fromId: from.id,
    toId: to.id,
    distanceLy,
    scheduledMs,
    length,
    segments,
    profile,
    signs,
    roadSigns: [],
    exits,
    stages,
  }
  const roadSigns = route.roadSigns
  // The road's own signs: a change in the number of lanes, a tunnel, a crossing, and which lanes go on at an interchange.
  road.sections.forEach((section, i) => {
    const before = road.sections[i - 1]
    if (!before) return
    const sign = Math.max(0, section.start - ROAD_SIGN_LEAD)
    if (before.lanes !== section.lanes) {
      const loses = section.lanes < before.lanes
      roadSigns.push({
        kind: 'lanes',
        distance: sign,
        appliesAt: section.start,
        lanes: section.lanes,
        // The lane nearest the median is the one that ends; its traffic moves outward.
        ends: loses ? road.slow - (before.lanes - 1) : null,
        merge: loses ? (road.outward === -1 ? 'left' : 'right') : null,
      })
    }
    if (section.tunnel && !before.tunnel) {
      roadSigns.push({ kind: 'tunnel', distance: sign, appliesAt: section.start, length: section.end - section.start })
    }
    if (section.slip === 'exit') {
      roadSigns.push({
        kind: 'direction',
        distance: sign,
        appliesAt: section.start,
        planetId: to.id,
        through: Array.from({ length: section.lanes }, (_, n) => road.slow - n),
        exit: road.slip,
      })
    }
  })
  for (const crossing of road.crossings) {
    roadSigns.push({
      kind: 'crossing',
      distance: Math.max(0, crossing.distance - ROAD_SIGN_LEAD),
      appliesAt: crossing.distance,
      over: crossing.kind === 'over',
      clearance: crossing.clearance,
    })
  }
  roadSigns.sort((a, b) => a.distance - b.distance)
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

/** No timetable is slower than this on open road, in m/s, however heavy the load. */
export const SLOWEST_CRUISE = 200

/** The speed a ship on this timetable holds on open road. Pace 1 is this. */
export const cruiseOf = (route: Pick<FlightRoute, 'cruiseSpeed'>): number => route.cruiseSpeed ?? CRUISE_SPEED

const faster = new Map<string, FlightRoute>()

/**
 * The same road on the timetable of a ship that cruises at `speed` (#178): faster than the standard
 * ship with a better cab or engine, slower with more behind it than the cab pulls.
 *
 * Only the clock changes. Every distance is where it was - lanes, exits, signs, stages, stations, the
 * length - so the traffic, the depots and the fuel a light year are the ones the standard ship meets.
 * The merge ends at the new speed, the open road is held at it, and the ship comes down from it over
 * the same stretch before the approach; the port's own parts are flown as they always were. Pace 1 is
 * this timetable, so effort is counted from this speed and the posted limit is still 300 m/s.
 */
export function withCruise(route: FlightRoute, speed: number | undefined): FlightRoute {
  if (speed === undefined || !Number.isFinite(speed)) return route
  const cruise = Math.min(CRUISE_LIMIT, Math.max(SLOWEST_CRUISE, speed))
  if (cruise === cruiseOf(route)) return route
  // By edition too: the same road in another edition meets other traffic and events.
  const key = `${route.id}@${route.rules}#${editionOf(route)}@${cruise}`
  const known = faster.get(key)
  if (known) return known
  const profile: ProfilePiece[] = []
  let ms = 0
  route.profile.forEach((piece, i) => {
    // 1 is the merge, 2 the open road, 3 the run down to the approach. See `planFlight`.
    const startSpeed = i === 2 || i === 3 ? cruise : piece.startSpeed
    const endSpeed = i === 1 || i === 2 ? cruise : piece.endSpeed
    const duration = ((piece.endDistance - piece.startDistance) / ((startSpeed + endSpeed) / 2)) * 1000
    profile.push({ ...piece, startMs: ms, endMs: ms + duration, startSpeed, endSpeed })
    ms += duration
  })
  const made: FlightRoute = { ...route, profile, scheduledMs: ms, cruiseSpeed: cruise }
  faster.set(key, made)
  return made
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

/**
 * The lane the autopilot keeps to at a distance. On the first roads that is the
 * stretch's own. On a keep-left road the cruising lane depends on how wide the
 * road is there: the lane inside the slow lane, or the slow lane itself where
 * there is only one each way.
 */
export function defaultLaneAt(route: FlightRoute, distance: number): number {
  const segment = segmentAt(route, distance)
  if (route.rules !== 'keep-left' || segment.phase !== 'cruise') return segment.defaultLane
  return sectionAt(route.road, distance).lanes >= 2 ? route.road.slow - 1 : route.road.slow
}

/** The stretch of road a distance falls in. The far end belongs to docking. */
export function segmentAt(route: FlightRoute, distance: number): RouteSegment {
  for (const segment of route.segments) if (distance < segment.end) return segment
  return route.segments[route.segments.length - 1]
}
