import { UNLADEN, type Handling } from './handling'
import {
  CRUISE_LIMIT,
  CRUISE_SPEED,
  LANE_WIDTH,
  LATERAL_SPEED,
  MAX_CATCH_UP_MS,
  MAX_PACE,
  STOP_BRAKING,
  TICK_MS,
} from './constants'
import {
  createPatrolState,
  patrolAhead,
  restorePatrolState,
  settleOffence,
  watchSpeed,
  WITNESS_MS,
  type FineReceipt,
  type Offence,
  type Patrol,
  type PatrolState,
  type Wallet,
} from './patrol'
import { breach, cameraTolerance, follow, type Camera, type Observer, type OffenceKind, type Seen } from './enforcement'
import {
  addStop,
  advanceFlight,
  burnAt,
  type FlightEvent,
  type FlightInput,
  type FlightState,
  type FlightStop,
} from './progress'
import { FIRST_ROAD, canStopBetween, laneCentre, outerLane, sectionAt, steadyLane, withClosures, type LaneClosure, type Road } from './road'
import { reachesLane, type VehicleUnit } from './vehicles'
import { defaultLaneAt, segmentAt, standardMsAtDistance, type FlightRoute, type RouteExit } from './route'

/**
 * Leaving the highway and getting back on it.
 *
 * One state machine for every reason a ship stops: a patrol escort, which lets
 * the ship go by itself, a service berth, which holds until the player leaves,
 * and a dry tank, which holds on the shoulder until there is fuel in it. `advanceRoadside` flies the ship with it, in place of advanceFlight.
 *
 *   lining-up  crossing to the outer lane, one gap at a time
 *   leaving    down the slip road, off the lanes, then braking to rest
 *   holding    at rest, the whole hull clear of the live lanes
 *   waiting    ready to go, looking for a gap
 *   merging    up to speed beside the road, then across into the outer lane
 *   settling   back to the autopilot's lane; the pilot may take over here
 *   to-port    no room left to stop: the patrol sees the ship to its dock
 *
 * The slip road is a shape on the road, not a movement in time: where the hull
 * is follows from how far along it the ship has got. So nothing about it needs
 * saving beyond the stop the flight already holds, and a reload cannot tear it.
 */

/** From the start of the slip road to rest. Longer than braking from any speed the autopilot flies. */
export const SLIP_LENGTH = 1_000
/** How much of the slip road moves the ship sideways. The rest is for braking, off the lanes. */
export const SLIP_SHIFT = 500
/** From rest to back in the outer lane. The last SLIP_SHIFT of it crosses into the lane. */
export const MERGE_LENGTH = 1_200

/** How far outside the outer lane's centre a stopped ship sits, in metres. */
export const SHOULDER_OFFSET = 36
export const BERTH_OFFSET = 90

/** The room the player's ship takes up, a little generously. */
export const SHIP_HALF_WIDTH = 10
export const SHIP_HALF_LENGTH = 20

/** Where the autopilot takes over for a requested exit, before the slip road. */
export const EXIT_APPROACH = 1_900
/** The same for a stop the trip cannot do without: room to come across from the furthest lane. */
export const PLANNED_APPROACH = 4_000
/** How long the autopilot rests at a planned stop: hose on, tank filled, hose off. */
export const PUMP_MS = 6_000
/** How long fuel takes to get aboard at the roadside once the player has chosen how. */
export const RESCUE_MS = 6_000
/** The fastest a ship glides with nothing in the tank, in m/s. */
export const GLIDE_SPEED = 160
/** How firmly a ship not yet in the slow lane holds back from a planned exit, in m/s². */
const HOLD_BACK = 20

/** Slack on top of braking distance before a stop may be booked. */
export const STOP_MARGIN = 50

/** Open road wanted between the end of a merge and lanes that are shut, to get out of them in good time. */
export const CLOSURE_ROOM = 1_500
/** How far ahead a ship changing lanes by itself looks for lanes that are shut. */
export const CLOSURE_LOOK = 2_500

/** The shortest time between the patrol's signal and leaving the road. */
export const PATROL_SIGNAL_MS = 2_500
/** How long the patrol keeps the ship. */
export const PATROL_HOLD_MS = 6_000

/** Clear road wanted between hulls, front and back. */
export const MERGE_GAP = 30
/** Assumed for a neighbour that does not give its length. */
export const NEIGHBOUR_LENGTH = 40
/** How hard traffic can be expected to brake, and how soon after being asked. */
export const YIELD_BRAKING = 30
export const YIELD_REACTION_S = 1
/**
 * After this long without a gap, traffic behind is counted on to give way: to a
 * ship at rest, and to one moving over in the lanes, which has less road to spare.
 */
export const YIELD_AFTER_MS = 6_000
export const CROSSING_YIELD_AFTER_MS = 2_000
/** Matching a lane before moving into it: how far ahead to look, how much to drop back, and the slowest to go. */
export const PACING_REACH = 200
export const PACING_EASE = 0.88
export const PACING_FLOOR = 150
export const PACING_BESIDE_FLOOR = 120
/** After this long the ship stops humouring the next lane and gets on with the trip in its own. */
export const PACING_MAX_MS = 15_000
/** The longest a ship waits for a gap. Past it, it goes: no trip can be stuck here. */
export const MERGE_WAIT_MAX_MS = 45_000
/** How often a gap is looked for. */
export const GAP_POLL_MS = 250

/** A radio offer keeps quiet when a requested exit is this near on the timetable. */
export const EXIT_QUIET_MS = 12_000

export type ManoeuvreOwner = 'patrol' | 'service' | 'fuel'
export type ManoeuvreStage =
  | 'lining-up'
  | 'leaving'
  | 'holding'
  | 'waiting'
  | 'merging'
  | 'settling'
  | 'to-port'

export interface Manoeuvre {
  owner: ManoeuvreOwner
  /** The offence or the exit it is for, or where the tank ran dry. */
  refId: string
  stage: ManoeuvreStage
  /** Time in this stage. */
  stageMs: number
  /** The player has asked to leave the berth, or has fuel on the way. */
  leave: boolean
}

/** Everything roadside that has to be saved with a flight. Plain JSON. */
export interface RoadsideState {
  patrol: PatrolState
  /** At most one: whatever this is, it has the ship. */
  manoeuvre: Manoeuvre | null
  /** The exit the player asked for, until the ship takes it or passes it. */
  request: string | null
}

/** Another vehicle on this road. `distance` is its middle, in route metres. */
export interface LaneNeighbour {
  lane: number
  distance: number
  speed: number
  length?: number
}

/**
 * Who is nearby. A list is a snapshot at the start of the step and is carried
 * forward at constant speed. A function is asked again with the ship as it is
 * at that moment; its `elapsedMs` is the clock to use. Leave it out when
 * nothing is simulating traffic, as in a catch-up.
 */
export type Neighbours = readonly LaneNeighbour[] | ((flight: FlightState) => readonly LaneNeighbour[])

export interface RoadsideInput {
  control: 'autopilot' | 'manual'
  /** An explicit pause. No time passes at all. */
  paused?: boolean
  /** What the pilot asks for, the ship ahead included. Read only while they have the ship. */
  pilot?: FlightInput
  /** What traffic asks of the autopilot. Its cruise speed is held to the limit. */
  autopilot?: FlightInput
  neighbours?: Neighbours
  /** What the load leaves of the ship's handling, whoever is flying it. */
  handling?: Handling
  /** See `FlightInput.effortLimit`. */
  effortLimit?: number
  /** The lanes shut on this trip. No ship is pulled over just before them, or put into them. */
  closures?: readonly LaneClosure[]
  /** Stretches of hard shoulder with something standing on them (#158). A patrol pulls no ship over across one. */
  keepClear?: readonly (readonly [number, number])[]
  /** Lets a pilot fly past `effortLimit`. The autopilot never does. */
  mayRunDry?: boolean
  /** Metres of road, `effort` included, that the fuel is good for. Past it the ship glides to the shoulder. */
  tankMetres?: number
  /** What each planned stop will add to that, by exit, from the moment the ship is at rest there. */
  fills?: Readonly<Record<string, number>>
  /**
   * Exits the approved trip cannot do without. The ship asks for each by itself,
   * slows down rather than miss one, and leaves the berth when the pump is done.
   * A patrol waits its turn: the ship is stopped once it is back on the road.
   */
  itinerary?: readonly string[]
  /** At a planned stop, wait for the player after all. */
  stay?: boolean
  /** Fixed cameras and radar, and the stretches where lane rules are not judged. Keep-left roads. See `enforcement`. */
  cameras?: readonly Camera[]
  excused?: Seen['excused']
  wallet: Wallet
}

export type RoadsideEvent =
  | FlightEvent
  | { type: 'speed-warning'; patrolId: string }
  | { type: 'offence'; offence: Offence }
  /** Take `receipt.charged` off the player's credits, once, in the same save. */
  | { type: 'fine'; receipt: FineReceipt }
  | { type: 'exit-missed'; exitId: string }
  | { type: 'manoeuvre'; owner: ManoeuvreOwner; stage: ManoeuvreStage | 'done' }

export interface RoadsideStep {
  flight: FlightState
  roadside: RoadsideState
  /** Who has the ship now. A manoeuvre always hands it back on autopilot. */
  control: 'autopilot' | 'manual'
  /** Total of the fines in `events`. */
  charged: number
  events: RoadsideEvent[]
  simulatedMs: number
  discardedMs: number
}

type Result = { ok: true; roadside: RoadsideState } | { ok: false; reason: string }

export function createRoadside(): RoadsideState {
  return { patrol: createPatrolState(), manoeuvre: null, request: null }
}

/** The flight stop a manoeuvre rests at. */
export const manoeuvreStopId = (m: Pick<Manoeuvre, 'owner' | 'refId'>): string => `${m.owner}:${m.refId}`

/** True for stops this module books and releases. Nothing else should release them. */
export const isManoeuvreStop = (stopId: string): boolean => /^(patrol|service|fuel):/.test(stopId)

/** Whether the ship is flying itself and the controls do nothing. */
export const shipIsOwned = (roadside: RoadsideState): boolean =>
  roadside.manoeuvre !== null && roadside.manoeuvre.stage !== 'settling'

// --- The shape of a stop ----------------------------------------------------

/** What it takes to come to rest from this speed. */
export const brakingDistance = (speed: number, { braking }: Handling = UNLADEN): number =>
  (speed * speed) / (2 * STOP_BRAKING * braking)

/**
 * addStop, but never inside braking distance. The flight model will accept a
 * stop just ahead of the ship and halt it there almost at once.
 */
export function bookStop(
  route: FlightRoute,
  flight: FlightState,
  stop: { id: string; distance: number },
  handling?: Handling,
): ReturnType<typeof addStop> {
  if (stop.distance - flight.distance < brakingDistance(flight.speed, handling) + STOP_MARGIN) {
    return { ok: false, reason: 'Too close to stop safely.' }
  }
  return addStop(route, flight, stop)
}

/** A stop needs open cruise from the slip road to the end of the merge. */
export function roomToStop(route: FlightRoute, slipStart: number): boolean {
  const open = route.profile[2]
  return slipStart >= open.startDistance && slipStart + SLIP_LENGTH + MERGE_LENGTH <= open.endDistance
}

/**
 * Whether the road itself lets a ship pull off at `slipStart`: shoulder all the
 * way from the slip road to the end of the merge, not in a tunnel, not across a
 * slip lane, not on a ramp. Always so on the first roads.
 */
export function shoulderToStop(route: FlightRoute, slipStart: number): boolean {
  return canStopBetween(route.road, slipStart, slipStart + SLIP_LENGTH + MERGE_LENGTH)
}

/** Whether today's works leave room to pull off at `slipStart`, merge back, and then get past them. */
const clearOfWorks = (closures: readonly LaneClosure[], slipStart: number): boolean =>
  closures.every((c) => c.end <= slipStart || c.start >= slipStart + SLIP_LENGTH + MERGE_LENGTH + CLOSURE_ROOM)

/**
 * Whether the shoulder is empty from where a ship leaves its lane at `slipStart` to where it is back in one.
 * Asked for a patrol's stop only. A dry tank stops where the fuel warning said it would, and whatever
 * stood on the shoulder there is taken away as the ship leaves its lane (`scenesStanding`).
 */
const clearOfScenes = (keepClear: readonly (readonly [number, number])[] | undefined, slipStart: number): boolean =>
  !keepClear || keepClear.every(([from, to]) => to <= slipStart - 300 || from >= slipStart + SLIP_LENGTH + MERGE_LENGTH + 300)

/** The lane to make for: `lane`, or the nearest to it that today's works leave open for long enough. */
function openLaneBy(road: Road, closures: readonly LaneClosure[], lane: number, distance: number): number {
  const to = distance + CLOSURE_LOOK
  if (lane > road.slow || !closures.some((c) => c.start < to && c.end > distance)) return lane
  return steadyLane(withClosures(road, closures), lane, distance, to)
}

const smooth = (x: number): number => {
  const t = Math.min(1, Math.max(0, x))
  return t * t * (3 - 2 * t)
}

/** Where the hull is on the way in (`merging` false) or out of a stop at `rest`. */
export function slipLateral(
  route: FlightRoute,
  owner: ManoeuvreOwner,
  rest: number,
  distance: number,
  merging: boolean,
): number {
  const { road } = route
  const offset = owner === 'service' ? BERTH_OFFSET : SHOULDER_OFFSET
  const share = merging
    ? 1 - smooth((distance - (rest + MERGE_LENGTH - SLIP_SHIFT)) / SLIP_SHIFT)
    : smooth((distance - (rest - SLIP_LENGTH)) / SLIP_SHIFT)
  // Outward of the outermost lane: to the right on the first roads, to the left where traffic keeps left.
  return laneCentre(road, outerLane(road, distance)) + offset * share * road.outward
}

/** Whether no part of the ship is over a live lane. */
export function hullIsClear(route: FlightRoute, flight: FlightState): boolean {
  const { road } = route
  const beyond = (flight.lateral - laneCentre(road, outerLane(road, flight.distance))) * road.outward
  return beyond - SHIP_HALF_WIDTH >= road.laneWidth / 2
}

const stopOf = (flight: FlightState, m: Manoeuvre): FlightStop | undefined =>
  flight.stops.find((stop) => stop.id === manoeuvreStopId(m))

/** Puts the ship where its manoeuvre says it is, off the lanes the flight model knows. */
function onSlip(route: FlightRoute, flight: FlightState, m: Manoeuvre): FlightState {
  const stop = stopOf(flight, m)
  if (!stop) return flight
  if (m.stage !== 'leaving' && m.stage !== 'holding' && m.stage !== 'waiting' && m.stage !== 'merging') return flight
  return {
    ...flight,
    lane: outerLane(route.road, flight.distance),
    lateral: slipLateral(route, m.owner, stop.distance, flight.distance, m.stage === 'merging'),
  }
}

// --- Gaps -------------------------------------------------------------------

/** A vehicle as traffic publishes it. Lane null is anything off the ship's carriageway. */
export interface RoadVehicle {
  lane: number | null
  lateral: number
  distance: number
  speed: number
  length: number
  opposing: boolean
  width?: number
  units?: readonly VehicleUnit[]
}

/** Two hulls share a lane while a centre is nearer than this to the lane's. */
const HULL_REACH = 22

/**
 * Published traffic as neighbours for a gap check. A vehicle sliding between
 * two lanes is in both.
 */
export function laneNeighbours(vehicles: readonly RoadVehicle[], road: Road = FIRST_ROAD): LaneNeighbour[] {
  const out: LaneNeighbour[] = []
  for (const vehicle of vehicles) {
    const { lane, lateral, distance, speed, length, opposing } = vehicle
    if (opposing || lane === null) continue
    const centre = laneCentre(road, lane)
    out.push({ lane, distance, speed, length })
    // Whichever part is furthest out of line says which other lane it is in: a trailer still following counts.
    const outOfLine = (vehicle.units ?? []).reduce(
      (worst, unit) => (Math.abs(unit.lateral - centre) > Math.abs(worst - centre) ? unit.lateral : worst),
      lateral,
    )
    const other = lane + Math.sign(outOfLine - centre) * road.outward
    if (other !== lane && reachesLane(vehicle, laneCentre(road, other), HULL_REACH)) {
      out.push({ lane: other, distance, speed, length })
    }
  }
  return out
}

/** The ship's own future: seconds from now, and where it will be. */
export interface PathPoint {
  seconds: number
  distance: number
  speed: number
}

/** Where a vehicle gets to at a constant speed, or braking once it has been asked to. */
function neighbourAt(vehicle: LaneNeighbour, seconds: number, braking: boolean): { distance: number; speed: number } {
  const { distance, speed } = vehicle
  if (!braking) return { distance: distance + speed * seconds, speed }
  const steady = Math.min(seconds, YIELD_REACTION_S)
  const slowing = Math.min(seconds - steady, speed / YIELD_BRAKING)
  return {
    distance: distance + speed * (steady + slowing) - 0.5 * YIELD_BRAKING * slowing * slowing,
    speed: speed - YIELD_BRAKING * slowing,
  }
}

function staysClear(vehicle: LaneNeighbour, path: readonly PathPoint[], braking: boolean): boolean {
  const room = roomFor(vehicle)
  let side = 0
  let gap = 0
  let closing = 0
  for (const ship of path) {
    const them = neighbourAt(vehicle, ship.seconds, braking)
    gap = them.distance - ship.distance
    if (Math.abs(gap) < room || (side !== 0 && Math.sign(gap) !== side)) return false
    side = Math.sign(gap)
    closing = side > 0 ? ship.speed - them.speed : them.speed - ship.speed
  }
  // Once the ship is in the lane, whoever is behind still has to be able to slow down.
  return closing <= 0 || Math.abs(gap) >= room + (closing * closing) / (2 * YIELD_BRAKING)
}

/**
 * Whether the ship can be in `lane` for the whole of `path` without anyone
 * coming near it. `yielding` allows that traffic behind will brake if it has to.
 */
export function laneIsClear(
  lane: number,
  path: readonly PathPoint[],
  neighbours: readonly LaneNeighbour[],
  yielding = false,
): boolean {
  return neighbours.every(
    (v) =>
      v.lane !== lane ||
      !Number.isFinite(v.distance) ||
      !Number.isFinite(v.speed) ||
      staysClear(v, path, false) ||
      (yielding && staysClear(v, path, true)),
  )
}

const roomFor = (vehicle: LaneNeighbour): number =>
  MERGE_GAP + SHIP_HALF_LENGTH + (vehicle.length ?? NEIGHBOUR_LENGTH) / 2

/**
 * The speed that lets a ship into a moving lane: that of whoever it would
 * follow there, or a little less if that is right beside it, to drop in
 * behind. Null when the lane ahead is open. Whoever is level or behind is the
 * one to give way: if both eased off, neither would ever get past the other.
 */
function pacing(flight: FlightState, lane: number, neighbours: readonly LaneNeighbour[]): number | null {
  let lead: LaneNeighbour | null = null
  for (const v of neighbours) {
    if (v.lane !== lane || !Number.isFinite(v.distance) || !Number.isFinite(v.speed)) continue
    const gap = v.distance - flight.distance
    if (gap > 0 && gap < PACING_REACH && (!lead || v.distance < lead.distance)) lead = v
  }
  if (!lead) return null
  const beside = lead.distance - flight.distance < roomFor(lead)
  // Beside the slowest hauler on the road the floor has to be under its speed, or the two fly level until the exit has gone by.
  return beside ? Math.max(PACING_BESIDE_FLOOR, lead.speed * PACING_EASE) : Math.max(PACING_FLOOR, lead.speed)
}

/** Flies a copy of the ship ahead on autopilot and notes where it goes. */
function foresee(
  route: FlightRoute,
  from: FlightState,
  input: FlightInput,
  until: (flight: FlightState, seconds: number) => boolean,
): { flight: FlightState; point: PathPoint }[] {
  const stepMs = 100
  const seen: { flight: FlightState; point: PathPoint }[] = []
  let flight = from
  for (let i = 0; i <= 300; i++) {
    const seconds = (i * stepMs) / 1000
    seen.push({ flight, point: { seconds, distance: flight.distance, speed: flight.speed } })
    if (flight.docked || until(flight, seconds)) break
    flight = advanceFlight(route, flight, stepMs, input).state
  }
  return seen
}

/** The part of a merge from `rest` where any of the hull is over the outer lane, and a second after it. */
function mergePath(
  route: FlightRoute,
  flight: FlightState,
  m: Manoeuvre,
  rest: number,
  handling: Handling | undefined,
): PathPoint[] {
  const released = advanceFlight(route, flight, 0, { releaseStopId: manoeuvreStopId(m) }).state
  const lane = outerLane(route.road, rest)
  const path = foresee(route, released, { lane, handling }, (f) => f.distance >= rest + MERGE_LENGTH)
    .filter(
      ({ flight: f }) =>
        !hullIsClear(route, { ...f, lateral: slipLateral(route, m.owner, rest, f.distance, true) }),
    )
    .map(({ point }) => point)
  const end = path[path.length - 1]
  if (end) path.push({ ...end, seconds: end.seconds + 1, distance: end.distance + end.speed })
  return path
}

// --- What the player can ask for --------------------------------------------

const exitOf = (route: FlightRoute, exitId: string | null): RouteExit | undefined =>
  route.exits.find((exit) => exit.id === exitId)

/** The last place a ship can still make an exit from: time to slow, find a gap and cross. */
export function lastCall(
  route: FlightRoute,
  flight: Pick<FlightState, 'lane' | 'speed'> & { handling?: Handling },
  exit: RouteExit,
): number {
  const { slide } = flight.handling ?? UNLADEN
  const crossing = (Math.max(0, outerLane(route.road, exit.distance) - flight.lane) * LANE_WIDTH) / (LATERAL_SPEED * slide)
  return exit.distance - flight.speed * (2 + crossing)
}

/**
 * Asks for an exit, from either control mode. Any exit still ahead will do.
 * Too late is a refusal and nothing more: the ship flies on.
 */
export function requestExit(
  route: FlightRoute,
  flight: FlightState,
  roadside: RoadsideState,
  exitId: string,
  handling?: Handling,
): Result {
  const exit = exitOf(route, exitId)
  const { manoeuvre } = roadside
  if (!exit || flight.routeId !== route.id) return { ok: false, reason: 'There is no such exit on this road.' }
  if (roadside.request === exitId) return { ok: true, roadside }
  if (manoeuvre?.stage === 'to-port') return { ok: false, reason: 'Your truck is already being seen to port.' }
  if (manoeuvre?.owner === 'service' && manoeuvre.stage !== 'settling') {
    return { ok: false, reason: 'You are already taking an exit.' }
  }
  if (flight.docked || flight.distance > lastCall(route, { ...flight, handling }, exit)) {
    return { ok: false, reason: 'It is too late to take that exit.' }
  }
  if (!roomToStop(route, exit.distance) || !shoulderToStop(route, exit.distance)) {
    return { ok: false, reason: 'That exit is closed.' }
  }
  return { ok: true, roadside: { ...roadside, request: exitId } }
}

/** Changes the player's mind, up to the slip road. */
export function cancelExit(roadside: RoadsideState): Result {
  if (roadside.request === null) return { ok: false, reason: 'No exit has been requested.' }
  return { ok: true, roadside: { ...roadside, request: null } }
}

/** There is fuel on the way to a ship standing dry: it goes on once that is aboard. */
export function endRescue(roadside: RoadsideState): Result {
  const m = roadside.manoeuvre
  if (m?.owner !== 'fuel' || m.stage !== 'holding' || m.leave) return { ok: false, reason: 'Your truck is not waiting for fuel.' }
  return { ok: true, roadside: { ...roadside, manoeuvre: { ...m, leave: true, stageMs: 0 } } }
}

/** A ship standing dry, set down at the berth of a stop further on. It leaves by itself when there is a gap. */
export function towToBerth(
  route: FlightRoute,
  flight: FlightState,
  roadside: RoadsideState,
  exit: RouteExit,
  tookMs: number,
): { flight: FlightState; roadside: RoadsideState } {
  const manoeuvre: Manoeuvre = { owner: 'service', refId: exit.id, stage: 'holding', stageMs: 0, leave: true }
  const id = manoeuvreStopId(manoeuvre)
  const distance = exit.distance + SLIP_LENGTH
  const atMs = standardMsAtDistance(route, distance)
  const stops = flight.stops.filter((s) => s.id !== flight.holdingStopId && s.id !== id)
  return {
    flight: onSlip(route, {
      ...flight,
      elapsedMs: flight.elapsedMs + tookMs,
      standardMs: atMs,
      distance,
      stops: [...stops, { id, distance, atMs, cleared: false }].sort((a, b) => a.distance - b.distance),
      holdingStopId: id,
      speed: 0,
      pace: 0,
    }, manoeuvre),
    roadside: { ...roadside, manoeuvre, request: null },
  }
}

/** Leaves the berth. Free, and always allowed. The ship goes when there is a gap. */
export function leaveBerth(roadside: RoadsideState): Result {
  const m = roadside.manoeuvre
  if (m?.owner !== 'service' || (m.stage !== 'holding' && m.stage !== 'waiting')) {
    return { ok: false, reason: 'Your truck is not at a berth.' }
  }
  return { ok: true, roadside: { ...roadside, manoeuvre: { ...m, leave: true } } }
}

// --- Flying it --------------------------------------------------------------

/** The furthest a ship can get in one tick, for looking ahead. */
const TICK_REACH = (CRUISE_SPEED * MAX_PACE.cruise * TICK_MS) / 1000

/** More than any ship covers in a tick, hand-flown and flat out: 500 m/s. */
const LINE_REACH = (500 * TICK_MS) / 1000

/** How many of the next `ticks` can be flown without looking at the roadside. `watching` is who could see a pilot speed. */
function calmTicks(
  route: FlightRoute,
  watching: readonly Patrol[],
  flight: FlightState,
  roadside: RoadsideState,
  ticks: number,
  /** The next planned exit, and whether the ship leaves a berth by itself. */
  planned: RouteExit | undefined,
  leaves: boolean,
  tankMetres: number | undefined,
): number {
  const { patrol, manoeuvre: m, request } = roadside
  if (patrol.offence || patrol.mustComply || patrol.watches.length > 0) return 1
  // A voluntary berth waits as long as the player likes.
  // So does a ship with no fuel.
  if (m) return m.owner !== 'patrol' && m.stage === 'holding' && !m.leave && !leaves ? ticks : 1
  let clear = Infinity
  const exit = exitOf(route, request)
  if (exit) clear = exit.distance - (exit === planned ? PLANNED_APPROACH : EXIT_APPROACH) - flight.distance
  if (tankMetres !== undefined) clear = Math.min(clear, (tankMetres - flight.distance - (flight.effort ?? 0)) / burnAt(MAX_PACE.cruise))
  for (const p of watching) if (flight.distance <= p.to) clear = Math.min(clear, p.from - flight.distance)
  return Math.min(ticks, Math.max(1, Math.floor(clear / TICK_REACH)))
}

/** The copy one call works on. */
interface Working extends RoadsideState {
  flight: FlightState
  manual: boolean
  charged: number
  events: RoadsideEvent[]
}

function enter(w: Working, owner: ManoeuvreOwner, refId: string, stage: ManoeuvreStage): void {
  w.manoeuvre = { owner, refId, stage, stageMs: 0, leave: false }
  if (stage !== 'settling') {
    w.manual = false
    if (w.patrol.watches.length > 0) w.patrol = { ...w.patrol, watches: [] }
  }
  w.events.push({ type: 'manoeuvre', owner, stage })
}

function finish(w: Working, m: Manoeuvre): void {
  w.manoeuvre = null
  w.events.push({ type: 'manoeuvre', owner: m.owner, stage: 'done' })
}

function settle(w: Working, wallet: Wallet, at: FineReceipt['at']): void {
  const { state, receipt } = settleOffence(w.patrol, { ...wallet, credits: wallet.credits - w.charged }, at)
  w.patrol = state
  if (!receipt) return
  w.charged += receipt.charged
  w.events.push({ type: 'fine', receipt })
}

/** Books the stop at `rest` and starts down the slip road, if that can still be done safely. */
function slipOff(route: FlightRoute, w: Working, m: Manoeuvre, rest: number, handling: Handling | undefined): boolean {
  const booked = bookStop(route, w.flight, { id: manoeuvreStopId(m), distance: rest }, handling)
  if (!booked.ok) return false
  w.flight = booked.state
  enter(w, m.owner, m.refId, 'leaving')
  return true
}

/** Who is around, `afterTicks` into the step. */
function nearby(input: RoadsideInput, flight: FlightState, afterTicks: number): readonly LaneNeighbour[] {
  const { neighbours } = input
  if (!neighbours) return []
  if (typeof neighbours === 'function') return neighbours(flight)
  const seconds = (afterTicks * TICK_MS) / 1000
  return neighbours.map((v) => ({ ...v, distance: v.distance + v.speed * seconds }))
}

/**
 * The rules of a keep-left road, after the speed patrols have had their look:
 * how the ship is being driven, and the cameras it has just passed. One
 * offence at a time, and a cooldown after each, so two observers never bill
 * the same thing twice.
 */
function judge(
  route: FlightRoute,
  w: Working,
  input: RoadsideInput,
  patrols: readonly Patrol[],
  cameras: readonly Camera[],
  cameFrom: number,
  speedLimit: number,
  tick: number,
): void {
  const { distance, speed, lane, lateral, elapsedMs } = w.flight
  const watcher = w.manual ? patrols.find((p) => distance >= p.from && distance <= p.to) : undefined
  const seen: Seen = {
    manual: w.manual,
    elapsedMs,
    distance,
    before: cameFrom,
    speed,
    speedLimit,
    lane,
    lateral,
    // Also at a lane change, watched or not, to tell whether the pilot was making way.
    neighbours: watcher || lane !== w.patrol.track?.lane ? nearby(input, w.flight, tick) : [],
    excused: input.excused ?? [],
  }
  const track = follow(w.patrol.track, seen, route.road)
  if (track !== w.patrol.track) w.patrol = { ...w.patrol, track }
  if (!w.manual || w.patrol.offence || w.patrol.cooldownMs > 0) return
  const record = (kind: OffenceKind, observer: Observer, by: string, gap?: number): void => {
    const offences = w.patrol.offences + 1
    const offence: Offence = { id: `offence-${offences}`, patrolId: by, kind, observer, speed, speedLimit, distance, lane, atMs: elapsedMs, ...(gap === undefined ? {} : { gap }) }
    w.patrol = { ...w.patrol, offences, offence, watches: [] }
  }
  const camera = cameras.find((c) => cameFrom < c.distance && distance >= c.distance)
  if (camera && speed > speedLimit * (1 + cameraTolerance(camera.kind))) {
    // Posted, not pulled over: the receipt is written at once.
    record('speed', camera.kind, camera.id)
    settle(w, input.wallet, camera.kind as 'camera' | 'radar')
    return
  }
  const wrong = watcher && breach(route, track, seen)
  if (wrong) {
    record(wrong.kind, 'patrol', watcher.id, wrong.gap)
    w.patrol = { ...w.patrol, mustComply: false }
  }
}

/**
 * advanceFlight with the roadside in it: patrols watching, exits being taken,
 * and the ship leaving and rejoining the lanes. Pure, and spent in the same
 * whole ticks, so slicing the time differently gives the same answer.
 *
 * Ownership is settled here and only here. A confirmed offence takes the ship
 * first; a requested exit waits for it, and is missed if it goes by meanwhile.
 * A radio offer never takes the ship at all: see `radioAllowed` in the readout.
 */
export function advanceRoadside(
  route: FlightRoute,
  patrols: readonly Patrol[],
  startFlight: FlightState,
  startRoadside: RoadsideState,
  elapsedMs: number,
  input: RoadsideInput,
): RoadsideStep {
  const offered = Number.isFinite(elapsedMs) && elapsedMs > 0 ? elapsedMs : 0
  const still = { flight: startFlight, roadside: startRoadside, control: input.control, charged: 0, events: [] }
  if (startFlight.routeId !== route.id || startFlight.docked) {
    return { ...still, simulatedMs: 0, discardedMs: offered }
  }
  if (input.paused) return { ...still, simulatedMs: 0, discardedMs: 0 }

  const budget = Math.min(offered, MAX_CATCH_UP_MS)
  const total = startFlight.carryMs + budget
  const ticks = Math.floor(total / TICK_MS)
  let carryMs = total - ticks * TICK_MS
  let unused = 0

  const w: Working = {
    flight: { ...startFlight, carryMs: 0 },
    patrol: startRoadside.patrol,
    manoeuvre: startRoadside.manoeuvre,
    request: startRoadside.request,
    manual: input.control === 'manual' && !shipIsOwned(startRoadside),
    charged: 0,
    events: [],
  }

  const { handling } = input
  let tank = input.tankMetres
  const closures = input.closures ?? []
  /** Whether the autopilot is flying through traffic, and so picks its own lane once it has the ship. */
  const steered = input.autopilot?.lane !== undefined

  const leaves = (m: Manoeuvre): boolean =>
    m.owner === 'service' && !input.stay && (input.itinerary ?? []).includes(m.refId)
  const itinerary = (input.itinerary ?? []).flatMap((id) => exitOf(route, id) ?? [])
  const cameras = input.cameras ?? []

  for (let i = 0; i < ticks; i++) {
    // --- Who has the ship ---
    // In order: a planned stop near enough to be missed, the patrol, any other exit.
    let m: Manoeuvre | null = w.manoeuvre
    const planned =
      itinerary.length === 0 || (m?.owner === 'service' && m.stage !== 'lining-up' && m.stage !== 'settling')
        ? undefined
        : itinerary.find((e) => e.distance > w.flight.distance || (m?.stage === 'lining-up' && e.id === m.refId))
    if (planned && w.request === null) w.request = planned.id
    const near = planned !== undefined && w.request === planned.id && planned.distance - w.flight.distance <= PLANNED_APPROACH
    // A pull-over begun now would still be going on when the exit came up.
    const pressing =
      planned !== undefined &&
      w.request === planned.id &&
      planned.distance - w.flight.distance <= PLANNED_APPROACH + SLIP_LENGTH + MERGE_LENGTH
    if (pressing && m?.owner === 'patrol' && m.stage === 'lining-up') {
      finish(w, m)
      m = null
    }
    if (near && (!m || m.stage === 'settling')) {
      if (m) finish(w, m)
      enter(w, 'service', planned.id, 'lining-up')
    } else if (w.patrol.offence && !pressing && (!m || m.stage === 'settling' || (m.owner === 'service' && m.stage === 'lining-up'))) {
      if (m) finish(w, m)
      enter(w, 'patrol', w.patrol.offence.id, 'lining-up')
    } else if (!m || m.stage === 'settling') {
      const exit = exitOf(route, w.request)
      if (exit && w.flight.distance >= exit.distance - EXIT_APPROACH && w.flight.distance <= lastCall(route, { ...w.flight, handling }, exit)) {
        if (m) finish(w, m)
        enter(w, 'service', exit.id, 'lining-up')
      } else if (
        // Near a stop the plan makes anyway, it glides on to that.
        !pressing &&
        tank !== undefined &&
        w.flight.distance < route.length &&
        w.flight.distance + (w.flight.effort ?? 0) >= tank
      ) {
        if (m) finish(w, m)
        enter(w, 'fuel', `dry@${Math.floor(w.flight.distance)}`, 'lining-up')
      }
    }
    m = w.manoeuvre
    const exit = exitOf(route, w.request)
    const taking = m?.owner === 'service' && m.stage === 'lining-up'
    const gone =
      !exit ||
      w.flight.distance >= exit.distance ||
      (exit !== planned && (!m || m.stage === 'settling') && w.flight.distance > lastCall(route, { ...w.flight, handling }, exit))
    if (w.request !== null && !taking && gone) {
      w.events.push({ type: 'exit-missed', exitId: w.request })
      w.request = null
    }

    // --- Where the manoeuvre has got to ---
    const { phase } = segmentAt(route, w.flight.distance)
    const defaultLane = defaultLaneAt(route, w.flight.distance)
    const outer = outerLane(route.road, w.flight.distance)
    const centred = w.flight.lateral === laneCentre(route.road, w.flight.lane)
    if (m) {
      const stop = stopOf(w.flight, m)
      const held = stop !== undefined && w.flight.holdingStopId === stop.id
      if (m.stage === 'lining-up') {
        const across = w.flight.lane === outer && centred
        if (m.owner !== 'service') {
          if (!roomToStop(route, w.flight.distance)) enter(w, m.owner, m.refId, 'to-port')
          // Where there is no shoulder here, the patrol follows until there is.
          else if (across && m.stageMs >= PATROL_SIGNAL_MS && shoulderToStop(route, w.flight.distance) && clearOfWorks(closures, w.flight.distance) && (m.owner !== 'patrol' || clearOfScenes(input.keepClear, w.flight.distance))) {
            slipOff(route, w, m, w.flight.distance + SLIP_LENGTH, handling)
          }
        } else if (!exit || exit.id !== m.refId) {
          enter(w, 'service', m.refId, 'settling')
        } else if (w.flight.distance >= exit.distance) {
          if (!across || !slipOff(route, w, m, exit.distance + SLIP_LENGTH, handling)) {
            w.events.push({ type: 'exit-missed', exitId: exit.id })
            enter(w, 'service', m.refId, 'settling')
          }
          w.request = null
        }
      } else if (m.stage === 'settling') {
        if (w.manual || steered || (w.flight.lane === defaultLane && centred)) finish(w, m)
      } else if (m.stage !== 'to-port') {
        // From here the flight's own stop is the truth. If something else let
        // the ship go, carry on from there rather than wait for ever.
        if (!stop || (stop.cleared && w.flight.distance >= stop.distance + MERGE_LENGTH)) {
          enter(w, m.owner, m.refId, 'settling')
        } else if (stop.cleared) {
          if (m.stage !== 'merging') enter(w, m.owner, m.refId, 'merging')
        } else if (held && m.stage === 'leaving') {
          enter(w, m.owner, m.refId, 'holding')
          if (tank !== undefined && m.owner === 'service') tank += input.fills?.[m.refId] ?? 0
          if (m.owner === 'patrol') settle(w, input.wallet, 'roadside')
        } else if (m.stage === 'holding') {
          const done =
            m.owner === 'service'
              ? m.leave || (leaves(m) && m.stageMs >= PUMP_MS)
              : m.owner === 'fuel'
                ? m.leave && m.stageMs >= RESCUE_MS
                : m.stageMs >= PATROL_HOLD_MS
          if (done) enter(w, m.owner, m.refId, 'waiting')
        } else if (held && m.stage === 'waiting' && m.stageMs % GAP_POLL_MS === 0) {
          const around = nearby(input, w.flight, i)
          if (
            around.length === 0 ||
            m.stageMs >= MERGE_WAIT_MAX_MS ||
            laneIsClear(outer, mergePath(route, w.flight, m, stop.distance, handling), around, m.stageMs >= YIELD_AFTER_MS)
          ) {
            const released = advanceFlight(route, w.flight, 0, { releaseStopId: stop.id })
            w.flight = released.state
            w.events.push(...released.events)
            enter(w, m.owner, m.refId, 'merging')
          }
        }
      }
    }
    m = w.manoeuvre as Manoeuvre | null

    // --- What to ask of the flight model ---
    // A manoeuvre flies the timetable, so its gaps can be worked out ahead. All
    // it takes from outside is a ceiling for the ship in front.
    // Bound for the port it has nowhere else to be, so the autopilot flies it.
    let ask: FlightInput = w.manual
      ? { ...input.pilot, paused: false }
      : m && !(m.stage === 'to-port' && steered)
        ? { speedCap: input.autopilot?.speedCap }
        : { ...input.autopilot, paused: false }
    if (!w.manual && m?.owner === 'fuel' && m.stage === 'lining-up') ask.speedCap = Math.min(ask.speedCap ?? Infinity, GLIDE_SPEED)
    ask.handling = handling
    // Handed a ship going faster than it cruises, the keep-left autopilot lets the speed fall away. Braking is for what is ahead.
    if (!w.manual && route.rules !== 'v7') ask.easeDown = true
    ask.effortLimit = w.manual && input.mayRunDry ? undefined : input.effortLimit
    if (!w.manual && ask.cruiseSpeed !== undefined) ask.cruiseSpeed = Math.min(CRUISE_LIMIT, ask.cruiseSpeed)
    if (i > 0 || (ask.releaseStopId !== undefined && isManoeuvreStop(ask.releaseStopId))) ask.releaseStopId = undefined

    // Stretches where nothing here can happen go to the flight model whole.
    let calm = calmTicks(route, w.manual ? patrols : [], w.flight, { patrol: w.patrol, manoeuvre: m, request: w.request }, ticks - i, planned, m !== null && leaves(m), tank)
    // A camera is one line across the road: it is not to be flown over inside one long step.
    const line = w.manual ? cameras.find((c) => c.distance > w.flight.distance) : undefined
    if (line) calm = Math.min(calm, Math.max(1, Math.floor((line.distance - w.flight.distance) / LINE_REACH)))
    if (calm > 1) {
      const step = advanceFlight(route, w.flight, calm * TICK_MS, ask)
      w.flight = m ? onSlip(route, step.state, m) : step.state
      w.events.push(...step.events)
      if (m) w.manoeuvre = { ...m, stageMs: m.stageMs + calm * TICK_MS }
      else if (w.patrol.cooldownMs > 0) {
        w.patrol = { ...w.patrol, cooldownMs: Math.max(0, w.patrol.cooldownMs - step.simulatedMs) }
      }
      i += calm - 1
      if (w.flight.docked) {
        if (w.request !== null) w.events.push({ type: 'exit-missed', exitId: w.request })
        w.request = null
        unused = step.discardedMs + (ticks - i - 1) * TICK_MS + carryMs
        carryMs = 0
        break
      }
      continue
    }

    if (m && (m.stage === 'lining-up' || m.stage === 'settling' || m.stage === 'to-port')) {
      const goal = openLaneBy(route.road, closures, m.stage === 'lining-up' ? outer : defaultLane, w.flight.distance)
      if (!w.manual && phase === 'cruise' && ask.lane === undefined) {
        const next = w.flight.lane + Math.sign(goal - w.flight.lane)
        let lane = w.flight.lane
        const around = next === lane ? [] : nearby(input, w.flight, i)
        const cap = m.stageMs < PACING_MAX_MS ? pacing(w.flight, next, around) : null
        if (cap !== null) ask.speedCap = Math.min(ask.speedCap ?? cap, cap)
        if (planned && m.stage === 'lining-up' && planned.id === m.refId && !(next === lane && centred)) {
          const room = Math.max(0, planned.distance - 4 * SHIP_HALF_LENGTH - w.flight.distance)
          ask.speedCap = Math.min(ask.speedCap ?? Infinity, Math.sqrt(2 * HOLD_BACK * room))
        }
        if (next !== lane && centred && m.stageMs % GAP_POLL_MS === 0) {
          const crossing = LANE_WIDTH / (LATERAL_SPEED * (handling ?? UNLADEN).slide) + 1
          const clear =
            around.length === 0 ||
            laneIsClear(
              next,
              foresee(route, w.flight, { ...ask, lane }, (_, s) => s >= crossing).map(({ point }) => point),
              around,
              m.stageMs >= CROSSING_YIELD_AFTER_MS,
            )
          if (clear) lane = next
        }
        ask = { ...ask, lane }
      }
    } else if (m) {
      // Off the lanes, the ship ahead in them is nobody's business. Coming back onto them it is: the
      // gap was judged before setting off, and whoever was to go by first may have eased off to let
      // the ship in and still be there.
      const stop = stopOf(w.flight, m)
      const movingIn = m.stage === 'merging' && stop !== undefined && w.flight.distance >= stop.distance + MERGE_LENGTH - SLIP_SHIFT
      let speedCap = m.stage === 'leaving' || movingIn ? ask.speedCap : undefined
      // A hull slow to pull away is passed on its way up to speed, and where the hull crosses is fixed
      // by the slip road. So all the way up it drops back behind whoever has just gone by.
      // The old roads are flown as they always were.
      if (!w.manual && route.rules !== 'v7' && m.stage === 'merging') {
        const pace = pacing(w.flight, outer, nearby(input, w.flight, i))
        if (pace !== null) speedCap = Math.min(speedCap ?? pace, pace)
      }
      ask = { ...ask, lane: outer, speedCap }
    }

    const cameFrom = w.flight.distance
    const step = advanceFlight(route, w.flight, TICK_MS, ask)
    w.flight = m ? onSlip(route, step.state, m) : step.state
    w.events.push(...step.events)
    if (m) w.manoeuvre = { ...m, stageMs: m.stageMs + TICK_MS }

    // --- Who saw it ---
    if (w.flight.docked) {
      if (w.patrol.offence) settle(w, input.wallet, 'port')
      if (w.request !== null) w.events.push({ type: 'exit-missed', exitId: w.request })
      if (m) finish(w, m)
      w.request = null
      unused = (ticks - i - 1) * TICK_MS + carryMs
      carryMs = 0
      break
    }
    if (!m || m.stage === 'settling') {
      const before = w.patrol
      const limit = segmentAt(route, w.flight.distance).speedLimit
      const keepLeft = route.rules !== 'v7'
      // Only a patrol on the ship's own level can see it.
      const level = keepLeft ? sectionAt(route.road, w.flight.distance).level : 0
      const inSight = keepLeft ? patrols.filter((p) => (p.level ?? level) === level) : patrols
      w.patrol = watchSpeed(w.patrol, inSight, {
        manual: w.manual,
        distance: w.flight.distance,
        speed: w.flight.speed,
        speedLimit: limit,
      })
      if (keepLeft) judge(route, w, input, inSight, cameras, cameFrom, limit, i)
      if (w.patrol.watches.length > 0 && before.watches.length === 0) {
        w.events.push({ type: 'speed-warning', patrolId: w.patrol.watches[0].patrolId })
      }
      if (w.patrol.offence && !before.offence) {
        w.events.push({ type: 'offence', offence: w.patrol.offence })
        // Confirmed is confirmed: the controls are the patrol's from this tick.
        if (m) finish(w, m)
        enter(w, 'patrol', w.patrol.offence.id, 'lining-up')
      }
    }
  }

  return {
    flight: { ...w.flight, carryMs },
    roadside: { patrol: w.patrol, manoeuvre: w.manoeuvre, request: w.request },
    control: w.manual ? 'manual' : 'autopilot',
    charged: w.charged,
    events: w.events,
    simulatedMs: budget - unused,
    discardedMs: offered - budget + unused,
  }
}

// --- What the instruments, the view and the traffic read --------------------

/** What is happening beside the road. All derived; nothing here is stored. */
export interface RoadsideReadout {
  owner: ManoeuvreOwner | null
  stage: ManoeuvreStage | null
  /** Whether take-control should be refused for now. */
  owned: boolean
  /** Whether no part of the hull is over a live lane. */
  hullClear: boolean
  /**
   * The lane the ship is moving into, or null. Traffic behind it there should
   * treat it as already in the lane and drop back until there is more than
   * MERGE_GAP between the hulls. A ship still waiting at rest asks nothing:
   * the traffic flows past it.
   */
  yieldLane: number | null
  /** Resting at a service berth: show its services and the free Leave action. */
  atBerth: boolean
  /** Standing dry on the shoulder, waiting for the player to choose how to get fuel. */
  outOfFuel: boolean
  /** How long until the patrol lets the ship go. */
  patrolReleaseMs: number | null
  /** The requested exit, or else the next one once its sign is up. */
  exit: { exitId: string; distanceAhead: number; standardMsAhead: number; requested: boolean; canRequest: boolean } | null
  /** A patrol near enough to announce. */
  patrolAhead: { patrol: Patrol; distanceAhead: number } | null
  /** Slow down: how long is left before this becomes an offence. */
  warning: { patrolId: string; remainingMs: number; speed: number; speedLimit: number } | null
  offence: Offence | null
  /** What came of the offence the ship is being held for. */
  receipt: FineReceipt | null
  receipts: FineReceipt[]
  /** A radio offer may be made. Patrols come first, then a requested exit, then the radio. */
  radioAllowed: boolean
}

export function readRoadside(
  route: FlightRoute,
  patrols: readonly Patrol[],
  flight: FlightState,
  roadside: RoadsideState,
  closures: readonly LaneClosure[] = [],
): RoadsideReadout {
  const { patrol, manoeuvre: m, request } = roadside
  const defaultLane = defaultLaneAt(route, flight.distance)
  const outer = outerLane(route.road, flight.distance)

  let yieldLane: number | null = null
  if (m?.stage === 'merging') yieldLane = outer
  else if (m && (m.stage === 'lining-up' || m.stage === 'settling')) {
    const goal = openLaneBy(route.road, closures, m.stage === 'lining-up' ? outer : defaultLane, flight.distance)
    const next = flight.lane + Math.sign(goal - flight.lane)
    if (next !== flight.lane) yieldLane = next
  }

  const ahead =
    exitOf(route, request) ??
    route.exits.find((e) => flight.distance >= e.signDistance && flight.distance < e.distance)
  const exit = ahead
    ? {
        exitId: ahead.id,
        distanceAhead: Math.max(0, ahead.distance - flight.distance),
        standardMsAhead: Math.max(0, standardMsAtDistance(route, ahead.distance) - flight.standardMs),
        requested: ahead.id === request,
        canRequest: ahead.id !== request && requestExit(route, flight, roadside, ahead.id).ok,
      }
    : null

  const near = patrolAhead(patrols, flight.distance)
  const watch = patrol.watches.reduce<PatrolState['watches'][number] | null>(
    (longest, w) => (!longest || w.ms > longest.ms ? w : longest),
    null,
  )
  return {
    owner: m?.owner ?? null,
    stage: m?.stage ?? null,
    owned: shipIsOwned(roadside),
    hullClear: hullIsClear(route, flight),
    yieldLane,
    atBerth: m?.owner === 'service' && m.stage === 'holding',
    outOfFuel: m?.owner === 'fuel' && m.stage === 'holding' && !m.leave,
    patrolReleaseMs:
      m?.owner === 'patrol' && m.stage === 'holding' ? Math.max(0, PATROL_HOLD_MS - m.stageMs) : null,
    exit,
    patrolAhead: near ? { patrol: near, distanceAhead: Math.max(0, near.distance - flight.distance) } : null,
    warning: watch
      ? {
          patrolId: watch.patrolId,
          remainingMs: WITNESS_MS - watch.ms,
          speed: watch.speed,
          speedLimit: watch.speedLimit,
        }
      : null,
    offence: patrol.offence,
    receipt: (m?.owner === 'patrol' && patrol.receipts.find((r) => r.offenceId === m.refId)) || null,
    receipts: patrol.receipts,
    radioAllowed:
      !shipIsOwned(roadside) &&
      !patrol.offence &&
      !(exit?.requested && exit.standardMsAhead <= EXIT_QUIET_MS),
  }
}

/**
 * What to tell traffic about the ship: the lane it must get into and whether it
 * is off the road. A stop speaks for the ship only while it has it. Otherwise
 * that is the pilot's `lane`, or undefined to let the autopilot's own request
 * stand. On the way to port the autopilot is the one flying.
 */
export function askOfTraffic(
  { roadside }: { roadside?: RoadsideReadout },
  lane?: number | null,
): { yieldLane?: number | null; hullClear?: boolean; manual?: boolean } {
  // A lane given here is a pilot's: only a pilot has one to give.
  if (!roadside?.owned || roadside.stage === 'to-port') return { yieldLane: lane, manual: lane !== undefined }
  return { yieldLane: roadside.yieldLane, hullClear: roadside.hullClear }
}

// --- Saves ------------------------------------------------------------------

const STAGES: readonly ManoeuvreStage[] = ['lining-up', 'settling', 'to-port', 'holding', 'waiting', 'leaving', 'merging']

/**
 * Roadside state read back from a save, for a flight restoreFlight has already
 * made safe. Returns the flight too, with the hull put back on the slip road:
 * the flight model knows only the lanes.
 *
 * The flight's own stops decide what stage a stop is at, so a save that lost
 * its manoeuvre still gets the ship out of the berth, and a road that has been
 * retuned moves the slip road along with the stop.
 */
export function restoreRoadside(
  route: FlightRoute,
  flight: FlightState,
  raw: unknown,
): { flight: FlightState; roadside: RoadsideState } {
  const saved = (raw && typeof raw === 'object' ? raw : {}) as Partial<Record<keyof RoadsideState, unknown>>
  const patrol = restorePatrolState(saved.patrol)
  // A build that knows nothing of patrols keeps the flight's stops and drops
  // the rest. So the stops say which offences have been served, whatever the
  // record says: none of them is billed again, and no number is used twice.
  for (const { id, cleared } of flight.stops) {
    const number = Number(/^patrol:offence-(\d+)$/.exec(id)?.[1] ?? 0)
    if (number > patrol.offences) patrol.offences = number
    if (cleared && patrol.offence && id === `patrol:${patrol.offence.id}`) patrol.offence = null
  }
  const wantedExit = typeof saved.request === 'string' ? exitOf(route, saved.request) : undefined
  const request = wantedExit && !flight.docked ? wantedExit.id : null

  const was = (saved.manoeuvre && typeof saved.manoeuvre === 'object' ? saved.manoeuvre : {}) as Partial<
    Record<keyof Manoeuvre, unknown>
  >
  const stage = STAGES.find((s) => s === was.stage)
  // Every timer is a whole number of ticks; one that is not would never be polled.
  const stageMs =
    typeof was.stageMs === 'number' && Number.isFinite(was.stageMs) && was.stageMs > 0
      ? Math.floor(was.stageMs / TICK_MS) * TICK_MS
      : 0

  let manoeuvre: Manoeuvre | null = null
  const stop = flight.stops.find(
    (s) => isManoeuvreStop(s.id) && (!s.cleared || (flight.distance >= s.distance && flight.distance < s.distance + MERGE_LENGTH)),
  )
  if (flight.docked) {
    manoeuvre = null
  } else if (stop) {
    const owner = stop.id.slice(0, stop.id.indexOf(':')) as ManoeuvreOwner
    const refId = stop.id.slice(owner.length + 1)
    const same = was.owner === owner && was.refId === refId
    let now: ManoeuvreStage = 'leaving'
    if (stop.cleared) now = 'merging'
    // A ship held but still "leaving" has yet to be billed: leave that to the next tick.
    else if (flight.holdingStopId === stop.id && same && (stage === 'holding' || stage === 'waiting')) now = stage
    manoeuvre = {
      owner,
      refId,
      stage: now,
      stageMs: same && stage === now ? stageMs : 0,
      leave: same && was.leave === true,
    }
  } else if (typeof was.refId === 'string' && (was.owner === 'patrol' || was.owner === 'service' || was.owner === 'fuel')) {
    const { owner, refId } = was as { owner: ManoeuvreOwner; refId: string }
    const holds =
      stage === 'settling' ||
      (stage === 'lining-up' && (owner === 'fuel' || (owner === 'patrol' ? patrol.offence?.id === refId : request === refId))) ||
      (stage === 'to-port' && (owner === 'fuel' || (owner === 'patrol' && patrol.offence !== null)))
    if (holds) manoeuvre = { owner, refId, stage: stage!, stageMs, leave: false }
  }
  return {
    flight: manoeuvre ? onSlip(route, flight, manoeuvre) : flight,
    roadside: { patrol, manoeuvre, request },
  }
}
