import { CRUISE_SPEED, LANE_WIDTH, MAX_PACE, MIN_PACE } from './constants'
import { UNLADEN } from './handling'
import type { FlightInput, FlightReadout, FlightState } from './progress'
import { fastLane, laneEnd, laneOpen, outerLane, type Road } from './road'
import { reachesLane } from './vehicles'
import { cruiseOf, segmentAt, standardMsAtDistance, type FlightRoute } from './route'
import { COMFORT_BRAKING, HULL_WIDTH, SHIP_LENGTH, STANDSTILL_GAP, safeSpeed, type TrafficVehicle } from './traffic'

/**
 * Hand flying: what a pilot presses, turned into what the flight model is asked
 * for. Pure, like the rest of this folder: no keyboard, no screen, no clock.
 *
 * A pilot chooses a speed and a lane. The road does the rest: height, following
 * the highway, and sliding between lane centres. Two things are done for the
 * pilot and cannot be switched off. The ship will not enter a lane without a
 * gap, and it eases off behind a slower ship rather than running into it.
 */

/** What an engine gives a pilot. See ENGINE_UPGRADES. */
export interface EngineHandling {
  /** m/s² */
  acceleration: number
  /** m/s in open cruise */
  topSpeed: number
  /** m/s the road's timetable holds, where that is not the standard speed. See `withCruise`. */
  cruise?: number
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

/** Two hulls share a lane while their centres are closer than this across it. */
const HULL_REACH = LANE_WIDTH - HULL_WIDTH / 2 + 2
/**
 * Braking the assistance allows itself: harder than the autopilot, which would
 * start easing off well over a kilometre back, and half what the ship can do.
 */
const ASSIST_BRAKING = 60
const ASSIST_REACTION_S = 0.3
/** How soon a ship coming up behind in the next lane can be expected to slow, as comfortably as any traffic does. */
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

/** A key press as the helm needs to know it. */
export interface KeyPress {
  /** `KeyboardEvent.code`. */
  code: string
  /** The key is auto-repeating: it has been down a while. */
  repeat: boolean
  /** Ctrl, Alt or the command key is down with it. */
  modified: boolean
  /** The focus is in a form field, a slider, a menu or a dialog that uses these keys itself. */
  typing: boolean
  /** The focus is on a button or link, which Space presses. */
  onButton: boolean
}

/** What a key does at the helm. `swallow` keeps the page from scrolling with it. */
export type KeyMeaning =
  | { kind: 'none' }
  /** A held key repeating: nothing more happens, and the page still does not scroll. */
  | { kind: 'held' }
  | { kind: 'give-back' }
  /** `take`: the autopilot has the ship, and this press takes it first. */
  | { kind: 'press'; action: PilotAction; take: boolean }

/**
 * One key, one meaning (#50). Any arrow or WASD key flies the ship, taking it
 * from the autopilot first where a pilot may have it. Space gives it back. A
 * key held down is one press however long it is held. Keys a form field, menu
 * or focused button wants are left alone. `oneKey` is false on a journey booked
 * on the first rules, where none of this applies.
 */
export function helmKey(key: KeyPress, manual: boolean, canTake: boolean, oneKey = true): KeyMeaning {
  if (key.modified || key.typing) return { kind: 'none' }
  // The first roads keep the helm they had: the switch takes the ship, and the keys fly it once taken.
  if (!oneKey && (!manual || key.code === 'Space')) return { kind: 'none' }
  if (key.code === 'Space') {
    if (!manual || key.onButton) return { kind: 'none' }
    return key.repeat ? { kind: 'held' } : { kind: 'give-back' }
  }
  const action = PILOT_KEYS[key.code]
  if (!action || (!manual && !canTake)) return { kind: 'none' }
  return key.repeat ? { kind: 'held' } : { kind: 'press', action, take: !manual }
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
  /** How long since the pilot last touched anything, in ms. Absent is none. */
  idleMs?: number
}

type ShipNow = Pick<FlightReadout, 'distance' | 'speed' | 'lane' | 'lateral' | 'handling'>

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

/**
 * The same press on any road: left and right mean the pilot's own left and
 * right, whichever side the slow lanes are on, and the lanes on offer are the
 * ones open where the ship is. Use this in place of `steer`.
 */
export function steerOn(helm: Helm, to: 'left' | 'right', route: FlightRoute, distance: number): Helm {
  const { road } = route
  // Lane numbers run outward, and outward is to the right only on the first roads.
  const lane = helm.lane + (to === 'right' ? 1 : -1) * road.outward
  if (lane < fastLane(road, distance) || lane > outerLane(road, distance)) {
    return { ...helm, edge: to, edgeMs: EDGE_NOTICE_MS, idleMs: 0 }
  }
  return { ...helm, lane, edge: null, edgeMs: 0, idleMs: 0 }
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
 * Whether a press may take the ship from the autopilot now (#50). Not while
 * paused, docked or waiting at a stop, and never from a manoeuvre that owns the
 * ship: a visit to a berth, a tow, a pull-over for the patrol. So no stray key
 * cancels any of those.
 */
export function mayTakeHelm(
  route: FlightRoute,
  now: Pick<FlightReadout, 'distance' | 'docked' | 'holdingStopId' | 'roadside'>,
  paused: boolean,
): boolean {
  if (paused || now.docked || now.holdingStopId !== null || now.roadside?.owned === true) return false
  return canFlyManually(route, now.distance)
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
    cruiseSpeed: Math.min(input.cruiseSpeed ?? engine.cruise ?? CRUISE_SPEED, engine.topSpeed),
    paceGain: engine.acceleration / (engine.cruise ?? CRUISE_SPEED),
  }
}

/** How far over the posted limit the ship is, in m/s, or 0. */
export function overLimit(readout: Pick<FlightReadout, 'speed' | 'speedLimit'>): number {
  const over = readout.speed - readout.speedLimit
  return over > 0.5 ? over : 0
}

// --- Gaps ----------------------------------------------------------------------

const inLane = (v: TrafficVehicle, lane: number, centres: readonly number[]): boolean =>
  !v.opposing && v.lane !== null && (v.lane === lane || reachesLane(v, centres[lane], HULL_REACH))

/** Clear road between the ship's hull and another's. Negative when they are alongside. */
const gapTo = (ship: ShipNow, v: TrafficVehicle): number =>
  Math.abs(v.distance - ship.distance) - (v.length + SHIP_LENGTH) / 2 - STANDSTILL_GAP

/** Whether the ship can move into `lane` now without crowding whoever is there. */
export function gapInLane(
  ship: ShipNow,
  neighbours: readonly TrafficVehicle[],
  lane: number,
  centres: readonly number[],
): boolean {
  const { braking } = ship.handling ?? UNLADEN
  return neighbours.every((v) => {
    if (!inLane(v, lane, centres)) return true
    const gap = gapTo(ship, v)
    if (gap < 0) return false
    return v.distance >= ship.distance
      ? ship.speed <= safeSpeed(gap, v.speed, ASSIST_REACTION_S, ASSIST_BRAKING * braking)
      : v.speed <= safeSpeed(gap, ship.speed, YIELD_REACTION_S, COMFORT_BRAKING)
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
  /** Somebody is beside the ship or coming up fast in the next lane on that side: the pilot's own left and right. */
  blindSpot: { left: boolean; right: boolean }
  /** How fast the gap to the one ahead is closing, in m/s, once that is soon enough to matter; else null. */
  closing: number | null
  /** How far to where the lane the ship is in ends or is shut, in metres, once it is near enough to say; else null. */
  laneEnds: number | null
  /** Nothing has been touched for as long as the pilot allows: the autopilot should have the ship back. */
  handBack: boolean
}

/** What the flight deck knows that the route does not. */
export interface PilotOptions {
  /** The road as it is now, with any lanes that are shut. Left out, the road as planned. */
  road?: Road
  /**
   * Crashes are on (#53). A press is then the pilot's own business: a lane
   * change goes without a gap and holding "faster" closes on the one ahead.
   * With hands off both kinds of help stay. Road edges and lanes that end or
   * are shut stay shut either way.
   */
  mayTouch?: boolean
  /** Hand the ship back after this long with nothing touched. Null or left out: never. */
  idleLimitMs?: number | null
}

/** A warning is given for a lane that ends this near, and for a gap that will close within this many seconds. */
export const LANE_END_WARNING = 1_500
export const CLOSING_WARNING_S = 6
/**
 * Beside the ship, or within this many metres of being so end to end, counts as in the blind spot.
 * Until #203 one coming up fast lit the lamp three seconds early; that is what the mirror is for now.
 */
export const BLIND_SPOT_M = 5

/**
 * One moment at the controls. `neighbours` is everything nearby; an empty list
 * is an empty road.
 */
export function flyByHand(
  route: FlightRoute,
  helm: Helm,
  held: HeldControls,
  ship: ShipNow,
  neighbours: readonly TrafficVehicle[],
  elapsedMs: number,
  options: PilotOptions = {},
): PilotStep {
  const seconds = Math.max(0, elapsedMs) / 1000
  const { laneCentres, speedLimit } = segmentAt(route, ship.distance)
  const road = options.road ?? route.road
  const first = fastLane(road, ship.distance)
  const outer = outerLane(road, ship.distance)
  const { braking } = ship.handling ?? UNLADEN
  const touching = held.size > 0

  // Speed. Letting go always leaves the ship at the speed it has reached.
  let speed = helm.speed
  let asked: number
  if (pressing(held, 'slower')) {
    speed = clamp(Math.min(speed, ship.speed) - PILOT_BRAKING * braking * seconds, SLOWEST, FASTEST)
    asked = speed
  } else if (pressing(held, 'faster')) {
    speed = clamp(ship.speed, SLOWEST, FASTEST)
    asked = FASTEST
  } else {
    if (helm.speedHold) {
      if (Math.abs(speed - speedLimit) <= LIMIT_SNAP) speed = speedLimit
    } else if (speed > cruiseOf(route)) {
      // Left alone, the ship coasts down to the speed its engine cruises at.
      speed = Math.max(cruiseOf(route), speed - PILOT_COASTING * seconds)
    }
    asked = speed
  }

  // Lane. One at a time, and only into a gap. A change can be called off while
  // the hull is still partly in the lane it is leaving.
  // The lanes on offer are the ones open where the ship is. A ship already in a lane that has shut
  // around it - handed over there - is left in it to drive out.
  const here = ship.lane >= first && ship.lane <= outer
  const wanted = here ? clamp(helm.lane, first, outer) : helm.lane
  const across = (lane: number) => Math.abs(ship.lateral - laneCentres[lane])
  let lane = ship.lane
  let signal: number | null = null
  if (wanted !== lane) {
    const next = lane + Math.sign(wanted - lane)
    if (across(lane) < 1 || across(next) < HULL_REACH) {
      // With crashes on the pilot asked for it and gets it: the warning has been given.
      if (options.mayTouch || gapInLane(ship, neighbours, next, laneCentres)) lane = next
      else signal = next
    }
  }

  // Stay behind whatever is ahead, in every lane the hull is in or entering.
  let cap = Infinity
  let closing: number | null = null
  const occupies = (i: number) => i === lane || across(i) < HULL_REACH
  for (const v of neighbours) {
    if (v.distance <= ship.distance) continue
    const ahead = laneCentres.some((_, i) => occupies(i) && inLane(v, i, laneCentres))
    if (!ahead) continue
    cap = Math.min(cap, safeSpeed(gapTo(ship, v), v.speed, ASSIST_REACTION_S, ASSIST_BRAKING * braking))
    const rate = ship.speed - v.speed
    if (rate > 1 && gapTo(ship, v) + STANDSTILL_GAP < rate * CLOSING_WARNING_S) closing = Math.max(closing ?? 0, rate)
  }
  // Holding "faster" with crashes on, the one ahead is the pilot's to judge.
  if (options.mayTouch && pressing(held, 'faster')) cap = Infinity

  // A lane that ends or is shut ahead is road that is not there: the ship stops short of it, as any
  // vehicle does, and waits to be steered into a gap. Nothing overrules this.
  let laneEnds: number | null = null
  for (let i = 0; i < laneCentres.length; i++) {
    if (!occupies(i) || i > road.slow || !laneOpen(road, i, ship.distance)) continue
    const run = laneEnd(road, i, ship.distance) - ship.distance
    if (!Number.isFinite(run)) continue
    if (run < LANE_END_WARNING) laneEnds = Math.min(laneEnds ?? Infinity, Math.max(0, run))
    cap = Math.min(cap, safeSpeed(run - SHIP_LENGTH / 2 - STANDSTILL_GAP, 0, ASSIST_REACTION_S, ASSIST_BRAKING * braking))
  }

  // Either side: somebody alongside, or about to be.
  const beside = (to: 1 | -1): boolean => {
    // From the lane the hull is in, not the one just asked for.
    const next = ship.lane + to
    if (next < first || next > outer) return false
    return neighbours.some((v) => {
      if (!inLane(v, next, laneCentres)) return false
      // Alongside, or within a few metres of it. One coming up fast from further back is for the mirror (#203).
      return gapTo(ship, v) + STANDSTILL_GAP < BLIND_SPOT_M
    })
  }
  const outward = beside(1)
  const inward = beside(-1)

  const input: FlightInput = { cruiseSpeed: asked, lane }
  if (cap < FASTEST) input.speedCap = cap
  const edgeMs = Math.max(0, helm.edgeMs - elapsedMs)
  const idleMs = touching ? 0 : (helm.idleMs ?? 0) + Math.max(0, elapsedMs)
  return {
    helm: { ...helm, speed, lane: wanted, edge: edgeMs > 0 ? helm.edge : null, edgeMs, idleMs },
    input,
    signal,
    easing: cap < asked && cap < ship.speed + 1,
    // Lane numbers run outward, and outward is to the pilot's right only on the first roads.
    blindSpot: road.outward > 0 ? { left: inward, right: outward } : { left: outward, right: inward },
    closing,
    laneEnds,
    handBack: options.idleLimitMs != null && idleMs >= options.idleLimitMs,
  }
}
