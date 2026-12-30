import {
  CRUISE_SPEED,
  HOLD_UP_MS,
  LATERAL_SPEED,
  MAX_CATCH_UP_MS,
  MAX_PACE,
  MIN_PACE,
  PACE_EASE_PER_SECOND,
  PACE_GAIN_PER_SECOND,
  PACE_SHED_PER_SECOND,
  STOP_BRAKING,
  TICK_MS,
} from './constants'
import { UNLADEN, type Handling } from './handling'
import type { RoadsideReadout } from './manoeuvre'
import type { CrashScene } from './recovery'
import {
  cruiseOf,
  distanceAtStandardMs,
  defaultLaneAt,
  segmentAt,
  standardMsAtDistance,
  standardSpeedAtMs,
  type FlightPhase,
  type FlightRoute,
} from './route'
import { fastLane, heightAt, outerLane, sectionAt } from './road'

/**
 * A place the ship has to come to rest before it may carry on: a patrol stop,
 * a booked service. Nothing in this module adds one on its own.
 */
export interface FlightStop {
  id: string
  distance: number
  /** When the standard profile reaches it. Kept so a stop is hit exactly. */
  atMs: number
  cleared: boolean
}

/**
 * A flight in progress. Plain JSON: it can be saved mid-trip and picked up
 * later with nothing else to restore. There is no clock in here; time only
 * moves when advanceFlight is given some.
 */
export interface FlightState {
  routeId: string
  /** Real milliseconds simulated so far, including time held at a stop. */
  elapsedMs: number
  /** How far along the standard timetable the ship is. Equal to elapsedMs on autopilot. */
  standardMs: number
  /** Time handed in that did not yet fill a whole tick. */
  carryMs: number
  /** Metres from the departure berth. */
  distance: number
  /** Metres per second right now. */
  speed: number
  /** Speed as a multiple of the standard profile here. 1 is the timetable. */
  pace: number
  /** The lane the ship is in or moving to, as an index into the segment's lanes. */
  lane: number
  /** Lateral offset in metres. Eases towards the lane centre. */
  lateral: number
  stops: FlightStop[]
  /** The stop the ship is resting at, if any. */
  holdingStopId: string | null
  docked: boolean
  /** Metres' worth of fuel burned beyond cruise. Counted on a flight that starts with a number here. */
  effort?: number
}

/** What the pilot, the autopilot or the traffic asks for this step. */
export interface FlightInput {
  /**
   * The speed to hold in open cruise, in m/s. Left out, the ship flies the
   * standard profile. Other phases scale by the same proportion, up to what
   * each allows.
   */
  cruiseSpeed?: number
  /** A hard ceiling in m/s, for a slower ship ahead. */
  speedCap?: number
  /** The lane wanted. Left out, the autopilot's lane for this stretch. */
  lane?: number
  /** How quickly pace builds, per second. Left out, the standard ship's. */
  paceGain?: number
  /**
   * Come down to the speed asked for gently, at `PACE_EASE_PER_SECOND`, where
   * nothing but that speed asks for less. A `speedCap` is still braked for in
   * full. The keep-left autopilot asks for this, so taking the ship back from
   * a pilot at speed is not a jolt.
   */
  easeDown?: boolean
  /** What the load leaves of acceleration, braking and sliding. Left out, all of it. */
  handling?: Handling
  /**
   * How high `effort` may go. Near it the ship eases back to cruise, so what
   * fuel is left is always enough. Left out, nothing holds the ship back.
   */
  effortLimit?: number
  /** An explicit pause. No time passes at all. */
  paused?: boolean
  /** Lets the ship leave the named stop. Naming one stop never clears another. */
  releaseStopId?: string
}

export type FlightEvent =
  | { type: 'phase'; phase: FlightPhase }
  | { type: 'stop-reached'; stopId: string }
  | { type: 'stop-cleared'; stopId: string }
  | { type: 'docked' }

export interface FlightStep {
  state: FlightState
  /** What happened during this step, in order. Docking is reported once, ever. */
  events: FlightEvent[]
  /** Milliseconds of the time handed in that were used. */
  simulatedMs: number
  /** Milliseconds thrown away: past the catch-up bound, or after docking. */
  discardedMs: number
}

/** What the instruments and the view read. All derived; nothing here is stored. */
export interface FlightReadout {
  /** Whether a pilot had the ship at the end of the step, by the save's account. Left out, nobody has said. */
  byHand?: boolean
  /** 0 at the berth, 1 docked. */
  progress: number
  distance: number
  remainingDistance: number
  phase: FlightPhase | 'docked'
  speed: number
  speedLimit: number
  /** The next different limit ahead, and how far away it starts. */
  upcomingLimit: { speedLimit: number; atDistance: number; distanceAhead: number } | null
  lane: number
  lateral: number
  /** Real time left if the ship holds what the input asks for. Exact on autopilot. */
  remainingMs: number
  /** Time left on the standard timetable from here. */
  standardRemainingMs: number
  /** Real milliseconds flown so far, including time held at a stop. */
  elapsedMs: number
  /** How far behind the timetable the ship is. Negative when ahead of it. */
  delayMs: number
  /** The deck the ship is on and the road's height there, in metres above the datum. */
  level: number
  height: number
  holdingStopId: string | null
  docked: boolean
  /** How the ship handles with the load it has. Left out, as if empty. */
  handling?: Handling
  /** Metered fuel, on a flight that has it. Filled in as the roadside is. */
  fuel?: FuelGauge
  /** Patrols and stops. Filled in when the flight is read as part of a journey. */
  roadside?: RoadsideReadout
  /** Set from a collision on: the ship is standing on the road, waiting for its tow. */
  crash?: CrashScene
}

/** Metered fuel, in units, fractions and all. See `readFuel`. */
export interface FuelGauge {
  /** Metres' worth burned by flying fast, and metres covered on nothing. See `VoyageFuel`. */
  effort: number
  coasted: number
  aboard: number
  /** To the dock from here, at cruise. */
  needed: number
  /** Left on docking, at cruise from here on. */
  arrival: number
  slack: number
  burned: number
  extra: number
  range: number
  capacity: number
  room: number
}

/** A ship at the departure berth, about to leave. */
export function createFlight(route: FlightRoute): FlightState {
  const first = route.segments[0]
  return {
    routeId: route.id,
    elapsedMs: 0,
    standardMs: 0,
    carryMs: 0,
    distance: 0,
    speed: 0,
    pace: 1,
    lane: first.defaultLane,
    lateral: first.laneCentres[first.defaultLane],
    stops: [],
    holdingStopId: null,
    docked: false,
  }
}

/**
 * Books a required stop somewhere ahead of the ship. Refused if it is behind
 * the ship, off the road, or already booked.
 */
export function addStop(
  route: FlightRoute,
  state: FlightState,
  stop: { id: string; distance: number },
): { ok: true; state: FlightState } | { ok: false; reason: string } {
  if (state.routeId !== route.id) return { ok: false, reason: 'That flight is on another route.' }
  if (state.docked) return { ok: false, reason: 'Already docked.' }
  if (state.stops.some((s) => s.id === stop.id)) return { ok: false, reason: 'Stop already booked.' }
  if (!(stop.distance > state.distance) || !(stop.distance < route.length)) {
    return { ok: false, reason: 'A stop has to be on the road ahead.' }
  }
  const booked: FlightStop = {
    id: stop.id,
    distance: stop.distance,
    atMs: standardMsAtDistance(route, stop.distance),
    cleared: false,
  }
  const stops = [...state.stops, booked].sort((a, b) => a.distance - b.distance)
  return { ok: true, state: { ...state, stops } }
}

const clamp = (value: number, low: number, high: number): number =>
  Math.min(high, Math.max(low, value))

/** `cruise` is what pace 1 holds on this road's open stretch: the standard speed, or a better engine's. */
function wantedPace(input: FlightInput, maxPace: number, cruise: number): number {
  if (input.cruiseSpeed === undefined || !Number.isFinite(input.cruiseSpeed)) return Math.min(1, maxPace)
  return clamp(input.cruiseSpeed / cruise, Math.min(MIN_PACE, maxPace), maxPace)
}

/** Fuel a metre takes at this pace, as a multiple of cruise. Going slower saves nothing. */
export const burnAt = (pace: number): number => Math.max(1, pace) ** 2

/** Effort still to be spent easing back to cruise from this pace, at worst. */
const effortToEase = (pace: number, shedPerSecond: number, cruise: number): number =>
  pace <= 1 ? 0 : (cruise * (pace * pace - 1) ** 2) / (4 * shedPerSecond)

/**
 * A ceiling this near what the autopilot wants anyway is for something far ahead: speed above cruise is
 * let go of gently on the way down to it, as with nothing ahead at all. A quicker truck handed back at
 * the limit meets this, with a hauler half a kilometre on. The standard ship is left as it always was.
 */
const MILD_CAP = 0.9

/** One tick. Mutates the working copy advanceFlight made. */
function tick(route: FlightRoute, s: FlightState, input: FlightInput, events: FlightEvent[]): void {
  const dt = TICK_MS / 1000
  const { acceleration, braking, slide: sliding } = input.handling ?? UNLADEN
  const before = segmentAt(route, s.distance)
  const standardSpeed = standardSpeedAtMs(route, s.standardMs)

  const cruise = cruiseOf(route)
  let target = wantedPace(input, before.maxPace, cruise)
  const uncapped = target
  if (input.speedCap !== undefined && Number.isFinite(input.speedCap) && standardSpeed > 0) {
    target = Math.min(target, Math.max(0, input.speedCap) / standardSpeed)
  }
  const shed = PACE_SHED_PER_SECOND * braking
  if (input.effortLimit !== undefined && target > 1) {
    // Allowing for this tick and the next, at the pace it could reach by then.
    const soon = Math.max(1, s.pace) + 2 * (input.paceGain ?? PACE_GAIN_PER_SECOND) * dt
    const left = input.effortLimit - (s.effort ?? 0) - 2 * (burnAt(soon) - 1) * soon * cruise * dt
    if (left <= effortToEase(soon, shed, cruise)) target = 1
  }
  s.pace =
    s.pace < target
      ? Math.min(target, s.pace + (input.paceGain ?? PACE_GAIN_PER_SECOND) * acceleration * dt)
      : Math.max(target, s.pace - (input.easeDown && s.pace > 1 && (target === uncapped || (cruise !== CRUISE_SPEED && target >= MILD_CAP * uncapped)) ? Math.min(shed, PACE_EASE_PER_SECOND) : shed) * dt)

  // The ship moves along the standard profile at `pace` times its rate, so it
  // slows where the profile slows and stops where the profile stops. Flying
  // faster shortens the trip; it cannot carry the ship past the port.
  let stepMs = s.pace * TICK_MS
  const wasAt = s.distance
  const stop = s.stops.find((candidate) => !candidate.cleared)
  let reached = false
  if (stop) {
    const gap = stop.distance - s.distance
    const allowed = Math.sqrt(2 * STOP_BRAKING * braking * Math.max(0, gap))
    if (standardSpeed > 0 && s.pace * standardSpeed > allowed) {
      stepMs = (allowed / standardSpeed) * TICK_MS
    }
    reached = gap < 0.01 || s.standardMs + stepMs >= stop.atMs
  }

  if (stop && reached) {
    s.standardMs = stop.atMs
    s.distance = stop.distance
    s.speed = 0
    s.pace = 0
    s.holdingStopId = stop.id
    events.push({ type: 'stop-reached', stopId: stop.id })
  } else {
    s.standardMs = Math.min(route.scheduledMs, s.standardMs + stepMs)
    s.distance = distanceAtStandardMs(route, s.standardMs)
    s.speed = (stepMs / TICK_MS) * standardSpeedAtMs(route, s.standardMs)
  }
  if (s.effort !== undefined) {
    s.effort += (s.distance - wasAt) * (burnAt(stepMs / TICK_MS) - 1)
  }

  const after = segmentAt(route, s.distance)
  if (after.phase !== before.phase) events.push({ type: 'phase', phase: after.phase })

  const asked = input.lane === undefined || !Number.isFinite(input.lane) ? undefined : Math.round(input.lane)
  if (route.rules === 'keep-left') {
    // The lanes that are open depend on how wide the road is here. A ship in
    // one that has ended is in the nearest that has not.
    s.lane = clamp(asked ?? defaultLaneAt(route, s.distance), fastLane(route.road, s.distance), outerLane(route.road, s.distance))
  } else {
    s.lane = clamp(asked ?? after.defaultLane, 0, after.laneCentres.length - 1)
  }
  const centre = after.laneCentres[s.lane]
  const slide = LATERAL_SPEED * sliding * dt
  s.lateral = Math.abs(centre - s.lateral) <= slide ? centre : s.lateral + Math.sign(centre - s.lateral) * slide

  if (s.standardMs >= route.scheduledMs) {
    s.distance = route.length
    s.speed = 0
    s.docked = true
    events.push({ type: 'docked' })
  }
}

/**
 * Moves a flight on by `elapsedMs` of real time and returns the new state.
 * Pure: the same route, state, time and input always give the same answer, and
 * the state handed in is left alone.
 *
 * Time is spent in whole ticks, so how it is sliced does not matter: sixty
 * small steps and one large one end in the same place. A very long gap is
 * bounded by MAX_CATCH_UP_MS, stops dead at a required stop, and ends at the
 * dock. Once docked, nothing further happens.
 */
export function advanceFlight(
  route: FlightRoute,
  state: FlightState,
  elapsedMs: number,
  input: FlightInput = {},
): FlightStep {
  const offered = Number.isFinite(elapsedMs) && elapsedMs > 0 ? elapsedMs : 0
  if (state.routeId !== route.id || state.docked) {
    return { state, events: [], simulatedMs: 0, discardedMs: offered }
  }
  if (input.paused) return { state, events: [], simulatedMs: 0, discardedMs: 0 }

  const budget = Math.min(offered, MAX_CATCH_UP_MS)
  const next: FlightState = { ...state, stops: state.stops.map((stop) => ({ ...stop })) }
  const events: FlightEvent[] = []

  if (next.holdingStopId !== null && input.releaseStopId === next.holdingStopId) {
    const held = next.stops.find((stop) => stop.id === next.holdingStopId)
    if (held) held.cleared = true
    events.push({ type: 'stop-cleared', stopId: next.holdingStopId })
    next.holdingStopId = null
  }

  const total = next.carryMs + budget
  const ticks = Math.floor(total / TICK_MS)
  next.carryMs = total - ticks * TICK_MS
  let unused = 0
  for (let i = 0; i < ticks; i++) {
    if (next.holdingStopId !== null) {
      // Waiting at a stop takes real time but no work: count it and leave.
      next.elapsedMs += (ticks - i) * TICK_MS
      break
    }
    tick(route, next, input, events)
    next.elapsedMs += TICK_MS
    if (next.docked) {
      unused = (ticks - i - 1) * TICK_MS + next.carryMs
      next.carryMs = 0
      break
    }
  }
  return {
    state: next,
    events,
    simulatedMs: budget - unused,
    discardedMs: offered - budget + unused,
  }
}

/** Everything the instruments show, read from a route and a state. */
export function readFlight(route: FlightRoute, state: FlightState, input: FlightInput = {}): FlightReadout {
  const segment = segmentAt(route, state.distance)
  const ahead = route.segments.find(
    (candidate) => candidate.start > state.distance && candidate.speedLimit !== segment.speedLimit,
  )
  // Time left: each remaining piece of the timetable, at the pace asked for
  // where that phase allows it. It ignores stops and the moments spent
  // changing pace, so off the timetable it is an estimate.
  let remainingMs = 0
  for (const piece of route.profile) {
    const left = piece.endMs - Math.max(piece.startMs, state.standardMs)
    if (left > 0) remainingMs += left / wantedPace(input, MAX_PACE[piece.phase], cruiseOf(route))
  }
  // A slower ship ahead costs time too, but nobody follows one all the way to
  // the port. The estimate assumes the hold-up lasts HOLD_UP_MS more and no
  // longer, so it moves by seconds when traffic closes in, not by minutes.
  const standardSpeed = standardSpeedAtMs(route, state.standardMs)
  if (input.speedCap !== undefined && Number.isFinite(input.speedCap) && standardSpeed > 0 && !state.docked) {
    const wanted = wantedPace(input, segment.maxPace, cruiseOf(route))
    const held = Math.min(wanted, Math.max(0, input.speedCap) / standardSpeed)
    if (held < wanted) remainingMs += Math.min(HOLD_UP_MS, remainingMs) * (1 - held / wanted)
  }
  return {
    progress: state.docked ? 1 : state.distance / route.length,
    distance: state.distance,
    remainingDistance: route.length - state.distance,
    phase: state.docked ? 'docked' : segment.phase,
    speed: state.speed,
    speedLimit: segment.speedLimit,
    upcomingLimit: ahead
      ? { speedLimit: ahead.speedLimit, atDistance: ahead.start, distanceAhead: ahead.start - state.distance }
      : null,
    lane: state.lane,
    lateral: state.lateral,
    remainingMs: state.docked ? 0 : remainingMs,
    standardRemainingMs: route.scheduledMs - state.standardMs,
    elapsedMs: state.elapsedMs,
    delayMs: state.elapsedMs - state.standardMs,
    level: sectionAt(route.road, state.distance).level,
    height: heightAt(route.road, state.distance),
    holdingStopId: state.holdingStopId,
    docked: state.docked,
  }
}
