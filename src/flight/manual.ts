import { CRUISE_SPEED, MAX_PACE, MIN_PACE } from './constants'
import type { FlightInput, FlightReadout, FlightState } from './progress'
import { segmentAt, standardMsAtDistance, type FlightRoute } from './route'

/**
 * Hand flying: what a pilot presses, turned into what the flight model is asked
 * for. Pure, like the rest of this folder: no keyboard, no screen, no clock.
 *
 * A pilot chooses a speed and a lane. The road does the rest: height, following
 * the highway, and sliding between lane centres. Two things are done for the
 * pilot and cannot be switched off. The ship will not enter a lane without a
 * gap, and it eases off behind a slower ship rather than running into it.
 */

/** Everything nearby, as traffic publishes it. Positions share the ship's axis. */
export interface Neighbour {
  id: number
  kind: string
  /** Metres from the departure berth to the vehicle's middle. */
  distance: number
  lateral: number
  /** Null for anything off the ship's carriageway. */
  lane: number | null
  speed: number
  length: number
  opposing: boolean
  braking: boolean
}

/** What an engine gives a pilot. See ENGINE_UPGRADES. */
export interface EngineHandling {
  /** m/s² */
  acceleration: number
  /** m/s in open cruise */
  topSpeed: number
}

/** The autopilot takes the ship back this far before the approach, in metres. */
export const HAND_BACK_RUN = 1_500
/** How hard "slower" brakes, and how gently the ship coasts, in m/s². */
export const PILOT_BRAKING = 60
export const PILOT_COASTING = 12
/** Letting go this close to the limit, in m/s, holds the limit. */
export const LIMIT_SNAP = 8
/** How long to say that a lane change ran out of road. */
const EDGE_NOTICE_MS = 1_500

const SHIP_LENGTH = 40
/** Clear road kept to the ship ahead at rest, and between hulls when changing lane. */
const STANDSTILL_GAP = 30
/** Two hulls share a lane while their centres are closer than this across it. */
const HULL_REACH = 22
/** Braking the assistance allows itself. The ship can do twice this. */
const ASSIST_BRAKING = 60
const ASSIST_REACTION_S = 0.3
/** What a ship coming up behind in the next lane can be asked for. */
const YIELD_BRAKING = 20
const YIELD_REACTION_S = 0.9

const clamp = (v: number, low: number, high: number): number => Math.min(high, Math.max(low, v))

const SLOWEST = MIN_PACE * CRUISE_SPEED
const FASTEST = MAX_PACE.cruise * CRUISE_SPEED

// --- Controls ----------------------------------------------------------------

export type Hold = 'faster' | 'slower'
export type PilotAction = Hold | 'left' | 'right'

/** The keys that fly the ship, by `KeyboardEvent.code` so the layout does not matter. */
export const PILOT_KEYS: Readonly<Record<string, PilotAction>> = {
  KeyW: 'faster',
  ArrowUp: 'faster',
  KeyS: 'slower',
  ArrowDown: 'slower',
  KeyA: 'left',
  ArrowLeft: 'left',
  KeyD: 'right',
  ArrowRight: 'right',
}

/**
 * What is being held down, by what: a key, a finger, a focused button. Letting
 * go of one never lets go of another. An empty map is hands off.
 */
export type HeldControls = ReadonlyMap<string, Hold>

export const NOTHING_HELD: HeldControls = new Map()

export const press = (held: HeldControls, source: string, hold: Hold): HeldControls => new Map(held).set(source, hold)

export function release(held: HeldControls, source: string): HeldControls {
  if (!held.has(source)) return held
  const next = new Map(held)
  next.delete(source)
  return next
}

function pressing(held: HeldControls, hold: Hold): boolean {
  for (const each of held.values()) if (each === hold) return true
  return false
}

/** What the pilot has settled on. Nothing in it depends on a key staying down. */
export interface Helm {
  /** The speed to keep with hands off, in m/s. */
  speed: number
  /** Keep that speed, or coast down to the ordinary cruise. */
  speedHold: boolean
  /** The lane wanted. The ship may still be waiting for a gap to reach it. */
  lane: number
  /** A lane change that had nowhere to go, and how much longer to say so. */
  edge: 'left' | 'right' | null
  edgeMs: number
}

type ShipNow = Pick<FlightReadout, 'distance' | 'speed' | 'lane' | 'lateral'>

/** Takes over at exactly the speed and lane the autopilot had. */
export function takeHelm(ship: ShipNow, speedHold = true): Helm {
  return { speed: clamp(ship.speed, SLOWEST, FASTEST), speedHold, lane: ship.lane, edge: null, edgeMs: 0 }
}

/**
 * One press of left or right: one lane over. Pressed again while waiting for a
 * gap it asks for the lane beyond; the other way, it calls the change off.
 */
export function steer(helm: Helm, to: 'left' | 'right', laneCount: number): Helm {
  const lane = helm.lane + (to === 'left' ? -1 : 1)
  if (lane < 0 || lane >= laneCount) return { ...helm, edge: to, edgeMs: EDGE_NOTICE_MS }
  return { ...helm, lane, edge: null, edgeMs: 0 }
}

// --- Where hand flying is allowed ---------------------------------------------

const openRoad = (route: FlightRoute): { start: number; end: number } => {
  const cruise = route.segments.find((segment) => segment.phase === 'cruise')
  return cruise ? { start: cruise.start, end: cruise.end - HAND_BACK_RUN } : { start: 0, end: 0 }
}

/** Open road only. Leaving port, the approach and docking belong to the autopilot. */
export function canFlyManually(route: FlightRoute, distance: number): boolean {
  const open = openRoad(route)
  return distance >= open.start && distance < open.end
}

/**
 * Real time left at the speed being flown, not the speed being asked for: that
 * speed as far as the pilot can take it, then the autopilot's own to the dock.
 */
export function timeLeftByHand(route: FlightRoute, flight: Pick<FlightState, 'standardMs' | 'pace' | 'docked'>): number {
  if (flight.docked) return 0
  const handBackMs = Math.max(flight.standardMs, standardMsAtDistance(route, openRoad(route).end))
  return (handBackMs - flight.standardMs) / Math.max(MIN_PACE, flight.pace) + route.scheduledMs - handBackMs
}

/** What this engine makes of what the pilot asked for. */
export function throughEngine(input: FlightInput, engine: EngineHandling): FlightInput {
  return {
    ...input,
    cruiseSpeed: Math.min(input.cruiseSpeed ?? CRUISE_SPEED, engine.topSpeed),
    paceGain: engine.acceleration / CRUISE_SPEED,
  }
}

/** How far over the posted limit the ship is, in m/s, or 0. */
export function overLimit(readout: Pick<FlightReadout, 'speed' | 'speedLimit'>): number {
  const over = readout.speed - readout.speedLimit
  return over > 0.5 ? over : 0
}

// --- Gaps ----------------------------------------------------------------------

/**
 * The fastest a follower may go and still stop short if the one ahead brakes
 * just as hard. `gap` is the road between them, less the standstill gap.
 */
function safeSpeed(gap: number, leadSpeed: number, reaction: number, braking: number): number {
  const k = braking * reaction
  return -k + Math.sqrt(k * k + leadSpeed * leadSpeed + 2 * braking * Math.max(0, gap))
}

const inLane = (v: Neighbour, lane: number, centres: readonly number[]): boolean =>
  !v.opposing && v.lane !== null && (v.lane === lane || Math.abs(v.lateral - centres[lane]) < HULL_REACH)

/** Clear road between the ship's hull and another's. Negative when they are alongside. */
const gapTo = (ship: ShipNow, v: Neighbour): number =>
  Math.abs(v.distance - ship.distance) - (v.length + SHIP_LENGTH) / 2 - STANDSTILL_GAP

/** Whether the ship can move into `lane` now without crowding whoever is there. */
export function gapInLane(
  ship: ShipNow,
  neighbours: readonly Neighbour[],
  lane: number,
  centres: readonly number[],
): boolean {
  return neighbours.every((v) => {
    if (!inLane(v, lane, centres)) return true
    const gap = gapTo(ship, v)
    if (gap < 0) return false
    return v.distance >= ship.distance
      ? ship.speed <= safeSpeed(gap, v.speed, ASSIST_REACTION_S, ASSIST_BRAKING)
      : v.speed <= safeSpeed(gap, ship.speed, YIELD_REACTION_S, YIELD_BRAKING)
  })
}

// --- Flying --------------------------------------------------------------------

export interface PilotStep {
  helm: Helm
  input: FlightInput
  /** The lane the ship is waiting for a gap in. Traffic there can make room. */
  signal: number | null
  /** The assistance is holding the ship back from the one ahead. */
  easing: boolean
}

/**
 * One moment at the controls. `neighbours` is everything nearby; an empty list
 * is an empty road.
 */
export function flyByHand(
  route: FlightRoute,
  helm: Helm,
  held: HeldControls,
  ship: ShipNow,
  neighbours: readonly Neighbour[],
  elapsedMs: number,
): PilotStep {
  const seconds = Math.max(0, elapsedMs) / 1000
  const { laneCentres, speedLimit } = segmentAt(route, ship.distance)

  // Speed. Letting go always leaves the ship at the speed it has reached.
  let speed = helm.speed
  let asked: number
  if (pressing(held, 'slower')) {
    speed = clamp(Math.min(speed, ship.speed) - PILOT_BRAKING * seconds, SLOWEST, FASTEST)
    asked = speed
  } else if (pressing(held, 'faster')) {
    speed = clamp(ship.speed, SLOWEST, FASTEST)
    asked = FASTEST
  } else {
    if (helm.speedHold) {
      if (Math.abs(speed - speedLimit) <= LIMIT_SNAP) speed = speedLimit
    } else if (speed > CRUISE_SPEED) {
      speed = Math.max(CRUISE_SPEED, speed - PILOT_COASTING * seconds)
    }
    asked = speed
  }

  // Lane. One at a time, and only into a gap. A change can be called off while
  // the hull is still partly in the lane it is leaving.
  const wanted = clamp(helm.lane, 0, laneCentres.length - 1)
  const across = (lane: number) => Math.abs(ship.lateral - laneCentres[lane])
  let lane = clamp(ship.lane, 0, laneCentres.length - 1)
  let signal: number | null = null
  if (wanted !== lane) {
    const next = lane + Math.sign(wanted - lane)
    if (across(lane) < 1 || across(next) < HULL_REACH) {
      if (gapInLane(ship, neighbours, next, laneCentres)) lane = next
      else signal = next
    }
  }

  // Stay behind whatever is ahead, in every lane the hull is in or entering.
  let cap = Infinity
  for (const v of neighbours) {
    if (v.distance <= ship.distance) continue
    const ahead = laneCentres.some(
      (_, i) => (i === lane || across(i) < HULL_REACH) && inLane(v, i, laneCentres),
    )
    if (ahead) cap = Math.min(cap, safeSpeed(gapTo(ship, v), v.speed, ASSIST_REACTION_S, ASSIST_BRAKING))
  }

  const input: FlightInput = { cruiseSpeed: asked, lane }
  if (cap < FASTEST) input.speedCap = cap
  const edgeMs = Math.max(0, helm.edgeMs - elapsedMs)
  return {
    helm: { ...helm, speed, lane: wanted, edge: edgeMs > 0 ? helm.edge : null, edgeMs },
    input,
    signal,
    easing: cap < asked && cap < ship.speed + 1,
  }
}
