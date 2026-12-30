import { hashString } from '../utils/hash'
import {
  closuresNow,
  demandAt,
  demandStep,
  WORKS_EDITION,
  eventsNow,
  scenesStanding,
  type RoadsideScene,
  localHour,
  routeConditions,
  shutLanes,
  worldDemand,
  type ConditionOptions,
  type RouteConditions,
} from './conditions'
import { closureFor, crewAt, wreckOf, type CrashScene } from './recovery'
import {
  VEHICLE_MODELS,
  fleetAgeOf,
  pickSmallFast,
  type FleetAge,
  reachesLane,
  modelHeight,
  modelLength,
  modelWidth,
  pickConvoyModel,
  pickLivery,
  pickModel,
  trackTrailers,
  trailerSwing,
  unitsOf,
  type VehicleModelId,
  type VehicleUnit,
} from './vehicles'
import {
  APPROACH_SPEED,
  CRUISE_LIMIT,
  CRUISE_SPEED,
  LATERAL_SPEED,
} from './constants'
import type { FlightInput, FlightReadout } from './progress'
import { portProfile, type PortProfile, type RoadKind } from './network'
import {
  FIRST_ROAD,
  fastLane,
  heightAt,
  laneCentre,
  laneEnd,
  laneOpen,
  fastLaneBetween,
  laneOpenBetween,
  steadyLane,
  openLanes,
  withClosures,
  opposingCentre,
  sectionAt,
  slipEnd,
  widestLanes,
  type Road,
} from './road'
import { PATROL_NOTICE, placePatrols, type Patrol } from './patrol'
import {
  editionOf,
  standardMsAtDistance,
  standardSpeedAtMs,
  cruiseOf,
  type FlightRoute,
  type RouteStage,
  type StageKind,
} from './route'

/**
 * Highway traffic and the autopilot that flies through it.
 *
 * Nothing here is saved. Traffic is rebuilt from the journey seed and the time
 * flown, so a reload or a long gap costs nothing but a fresh look at the same
 * road. Each vehicle starts on a rail worked out from the seed (where it would
 * be if nobody were in its way), joins the simulation at the far edge of the
 * neighbourhood round the ship, and from then on keeps its distance like
 * anything else on the road.
 *
 * Lanes are 0 passing, 1 cruising, 2 slow, 3 the port slip. Only couriers and
 * the ship ever use lane 0, which is what keeps a way through open however
 * thick the rest is.
 */

export type VehicleKind = 'bulk' | 'freighter' | 'liner' | 'courier' | 'tug'

/** How each kind is built and flown: length in metres, speeds in m/s, headway in seconds. */
export const VEHICLE_KINDS: Record<VehicleKind, { length: number; speed: number; accel: number; headway: number }> = {
  bulk: { length: 120, speed: 150, accel: 8, headway: 0.9 },
  freighter: { length: 80, speed: 185, accel: 14, headway: 0.7 },
  liner: { length: 100, speed: 205, accel: 18, headway: 0.8 },
  courier: { length: 30, speed: 290, accel: 40, headway: 0.5 },
  tug: { length: 25, speed: 30, accel: 20, headway: 0.5 },
}

/**
 * What each kind keeps to on a keep-left road. An autopilot there stays behind
 * whatever it catches up with (#49), so the slow lane sets how long an ordinary
 * trip takes: at these it docks within about 1.15 times the timetable. Couriers
 * are as fast as anywhere. Still slow enough that passing by hand saves time.
 */
export const KEEP_LEFT_SPEED: Readonly<Partial<Record<VehicleKind, number>>> = { bulk: 205, freighter: 218, liner: 230 }

/** The speed a kind of vehicle keeps on this road, in m/s. */
export const roadSpeed = (kind: VehicleKind, road: Pick<Road, 'rules'>): number =>
  (road.rules === 'v7' ? undefined : KEEP_LEFT_SPEED[kind]) ?? VEHICLE_KINDS[kind].speed

/** What a view, a speaker or a patrol reads. Positions share the ship's axis. */
export interface TrafficVehicle {
  /** Stable for as long as the vehicle is around. */
  id: number
  kind: VehicleKind
  /** Metres from the departure berth to the vehicle's middle. */
  distance: number
  /** Metres across the road, on the scale of the route's lane centres. */
  lateral: number
  /** 0 to 3 on the ship's carriageway, 4 on the apron beside the destination port; null for oncoming traffic and tugs. */
  lane: number | null
  /** Metres per second along the ship's direction. Negative for oncoming traffic. */
  speed: number
  /** Bumper to bumper, every trailer included. */
  length: number
  /** True for the other carriageway, across the median. */
  opposing: boolean
  /** True while it is slowing. */
  braking: boolean
  /**
   * The world whose trade it carries, for a view that wants to dress it.
   * Everything highway traffic puts on the road has one; a vehicle made by
   * hand elsewhere may leave it out.
   */
  home?: string | null
  /**
   * The deck it is on and its height above the road's datum, in metres. Left
   * out, it is on the ship's own road at the height the road has there. Compare
   * with the ship's using `sameLevel`: things on different levels never touch.
   */
  level?: number
  height?: number
  /**
   * Set for traffic on a crossing road: metres per second across the ship's
   * road, positive to the right. Its `speed` along the road is then 0.
   */
  across?: number
  /**
   * What it is and whose (#45), on a keep-left road: a design from
   * `VEHICLE_MODELS` and a carrier from `LIVERIES`. The same vehicle `id` on the
   * same journey always has the same ones. `width` and `tall` are its widest and
   * tallest part, in metres.
   */
  model?: VehicleModelId
  livery?: string
  width?: number
  tall?: number
  /**
   * The parts of a vehicle that pulls trailers, tractor first. Each trailer
   * follows the part ahead of it across the road, so draw and test each where
   * it says it is. Left out for a rigid vehicle.
   */
  units?: VehicleUnit[]
  /** Shared by the vehicles of one convoy. */
  convoy?: number
  /**
   * How it is driven (#46), on a keep-left road: a calm driver leaves more room
   * and takes longer over everything, a pushy one less. Never less than is safe.
   */
  temper?: Temper
  /** The side it is indicating to, from the moment it means to change lane until it is across. */
  indicating?: 'left' | 'right' | null
  /**
   * True from the moment its driver sees the truck pull out in front of it with too little room,
   * until it has its gap back or has gone by (#204): it is braking hard, flashing its lights and
   * sounding its horn. Only on a road of edition 5 and later, and only ever because of the truck.
   */
  cutUp?: boolean
  /**
   * Set on something standing in a shut lane: the arrow truck at the head of
   * roadworks, a broken-down vehicle, whoever is attending an incident. It does
   * not move, and it is gone when the event it belongs to (`event`) is cleared.
   */
  parked?: boolean
  event?: string
}

export type Temper = 'calm' | 'steady' | 'pushy'

/**
 * Where a vehicle is going. `through` stays on the road; `port` leaves for the
 * destination's berths; `ramp` starts on the origin's slip; `join` comes down
 * an interchange's joining lane; `exit` leaves by an interchange's exit lane.
 */
type Bound = 'through' | 'port' | 'ramp' | 'join' | 'exit'

/**
 * What decides a vehicle's lane where the road changes width. `heavy` keeps to
 * the slow lane, `liner` and `overtaker` to the one inside it where there are
 * three or more, `courier` to the fastest there is. `fixed` is moved only by
 * where it is bound.
 */
type Role = 'heavy' | 'liner' | 'overtaker' | 'courier' | 'fixed'

/** The lane a vehicle of this role keeps to at a distance. */
function laneFor(road: Road, role: Role, distance: number): number {
  // Counted from the outermost through lane that is open: the slow lane, unless roadworks have it.
  const outer = road.slow - (sectionAt(road, distance).shut?.[0] ?? 0)
  if (role === 'courier') return fastLane(road, distance)
  if (role === 'liner' || role === 'overtaker') return openLanes(road, distance) >= 3 ? outer - 1 : outer
  return outer
}

/**
 * The lane a vehicle should be making for now: the one its role keeps here or
 * a little way on, whichever is nearer the slow side, so long as it is open
 * all the way there. Out of a lane that ends ahead in good time; into a faster
 * one only once it is open here.
 */
function keepLane(road: Road, role: Role, distance: number, length: number): number {
  const ahead = Math.min(length, distance + LANE_LOOK)
  return steadyLane(road, Math.max(laneFor(road, role, distance), laneFor(road, role, ahead)), distance, ahead)
}
const ROLE: Record<RoadKind, Role> = { bulk: 'heavy', freighter: 'heavy', liner: 'liner', courier: 'courier' }
/** A vehicle waiting to move over drops back this much slower than whoever is in its way, down to a crawl. */
const EASE_OFF = 12
const MERGE_CRAWL = 60
/** How far ahead of it counts as in the way of moving over. */
const GAP_LOOK = 200

/** How far ahead a vehicle looks for the lane it should be in. */
const LANE_LOOK = 900

/** A trailer this near its tractor's line is wholly inside the tractor's lane. */
const TRAILER_CLEAR = 5
/** The least a trailer is drawn forward for each metre its tractor moves across: it keeps a slow train's hitches from over-stretching. */
const TRAILER_DRAW = 4
/** Metres a second of forward travel a stopped train's trailers straighten up as if they had. */
const TRAILER_SETTLE = 8

/** A simulated vehicle: the public part, plus what the simulation needs. */
interface LiveVehicle extends TrafficVehicle {
  lane: number
  /** The lane it is still leaving, while it slides across. */
  from: number | null
  cruise: number
  bound: Bound
  role?: Role
  /** For `join` and `exit`: where its slip lane begins and ends. */
  slip?: [number, number]
  /** A lane it means to move into and cannot yet: those behind in that lane let it in, one at a time. */
  wants?: number | null
  /** How long it has been indicating, in seconds. */
  indicated?: number
  /** It has made its careless move for this trip. */
  erred?: boolean
  /** Drifting over without having seen the ship beside it. Until it is across, or is told, it does not. */
  blind?: boolean
  /** The other side of the player's collision: it stands where `recovery` puts it. */
  wreck?: boolean
  /** One of the fast small vehicles that come up from behind (#204). It goes round whatever holds it up. */
  fast?: boolean
  /** Whether the truck was the one ahead of it in its lane at the last look, and since when. */
  shipAhead?: boolean
  /** Flight time at which its driver has taken in a truck that pulled out in front. Until then it carries on. */
  seesAtMs?: number
  /** Flight time until which it is still flashing and sounding off. */
  cutUpUntilMs?: number
  /** Seconds it has been held up behind something slower. */
  heldS?: number
  /** All the time it has gone slower than it wants behind the ship, in seconds. */
  slowS?: number
}

/** How each kind of driver differs from the book: the room left, the pull away, and how long the indicator is on first. */
const TEMPER: Record<Temper, { headway: number; accel: number; signalS: number }> = {
  calm: { headway: 1.25, accel: 0.85, signalS: 1.2 },
  steady: { headway: 1, accel: 1, signalS: 0.8 },
  pushy: { headway: 0.85, accel: 1.15, signalS: 0.4 },
}
const BY_THE_BOOK = { headway: 1, accel: 1, signalS: 0 }
/** A quarter calm, a fifth pushy. */
const temperOf = (seed: number, id: number): Temper => {
  const r = roll(seed, 60, id)
  return r < 0.25 ? 'calm' : r < 0.8 ? 'steady' : 'pushy'
}
/** The least clear road between two stopped vehicles for one to pull in ahead of the other. */
const MERGE_GAP = 10
/** A stopped vehicle waiting to move over is let in by whoever is this near behind it in the lane it wants. */
const LET_IN_REACH = 400
const LET_IN_MARGIN = 4
const LET_IN_SPEED = 40

/** Where a vehicle would be with an empty road: `p0 + v * seconds flown`. */
interface Rail {
  kind: VehicleKind
  lane: number
  p0: number
  v: number
  bound: Bound
  role?: Role
  slip?: [number, number]
  home: string | null
  model?: VehicleModelId
  /** Fast traffic from behind (#204): let onto the road only where it has room to go by. */
  fast?: boolean
  /** A fast one that is not given up when the road will not have it, but tried again further on. */
  waits?: boolean
  convoy?: number
  live: boolean
  /** Passed, docked or gone for good. */
  retired: boolean
}

export type TrafficDensity = 'sparse' | 'normal' | 'busy'
export type TrafficBlock = 'quiet' | 'single' | 'convoy' | 'blocked' | 'courier'

/**
 * Overrides for fixtures. A journey leaves all of these to its seed and to the
 * worlds it joins. What a fixture asks for by name is plain traffic, the same
 * on every road, so a check written against it does not depend on the ports.
 */
export interface TrafficOptions {
  density?: TrafficDensity
  /** What each stretch of open cruise holds, repeated along the road. */
  blocks?: TrafficBlock[]
  /** Whether an ore hauler is leaving the origin port ahead of the ship. */
  rampHauler?: boolean
  /** How many ships are queueing for the destination port. */
  queue?: number
  /** The player's hull, in metres, when it is not the standard one. Traffic and the autopilot keep clear of all of it. */
  hull?: { length: number; width: number }
  /** The hour and what is in the way, in place of what the seed gives (#46). Keep-left roads only. */
  conditions?: ConditionOptions
  /**
   * Fast traffic from behind (#204), in place of what the seed and the worlds give: false for none,
   * or the seconds between one group and the next. A fixture that names its `blocks` has none unless it asks.
   */
  fast?: false | number
}

/** The ship as traffic sees it. */
export interface ShipBody {
  distance: number
  speed: number
  /** The lane it is in or moving to. */
  lane: number
  lateral: number
  /** A lane it has asked to enter and is waiting for. Traffic there makes room. */
  signal: number | null
  /** Share of an empty ship's braking it has. Left out, all of it. */
  braking?: number
  /** True while the ship is off the road altogether, at a pull-over or a berth. Traffic ignores its hull. */
  clear?: boolean
  /** Its hull, when not the standard one. */
  length?: number
  width?: number
}

export interface Traffic {
  seed: number
  density: TrafficDensity
  /** Flight time this picture is true at. */
  elapsedMs: number
  ship: ShipBody
  /** Everything to draw or hear: live traffic, then oncoming traffic and tugs. */
  vehicles: TrafficVehicle[]
  /** How many times a vehicle had to be moved out of the ship's way by force. Should stay 0. */
  nudges: number
  /** The live vehicles alone. */
  live: LiveVehicle[]
  rails: Rail[]
  /** The last gap between updates, in ms. The autopilot allows for it. */
  lagMs: number
  /** The road this traffic is on, with any lanes that are shut just now. Left out by a caller that builds one by hand, it is the first road. */
  road?: Road
  /** The hour, the demand and what is in the way, on a keep-left road. */
  conditions?: RouteConditions
  /** Which events the road was last cut for. */
  shutKey?: string
  /** Roadside scenes taken away on this flight because the ship needed the shoulder there. See `scenesStanding`. */
  scenesGone?: Set<string>
  /** Where the patrols stand on this flight, once the autopilot has had to ask. They follow from the seed. */
  patrols?: Patrol[]
  /** True while the pilot has the ship. Only then does anyone drive carelessly near it. */
  manual?: boolean
  /** True while the pilot has the ship and can collide (#53). Nothing is then moved out of its way by force. */
  mayTouch?: boolean
  /** The collision the ship is standing at (#54). */
  crash?: CrashScene
  /** How many times a careless driver has cut in ahead of the pilot, and when the last one did. */
  careless?: number
  carelessAtMs?: number
}

export const SHIP_LENGTH = 40
/** The neighbourhood that is simulated: this far ahead of the ship and this far behind. */
export const TRAFFIC_AHEAD = 4000
export const TRAFFIC_BEHIND = 1500
/** New traffic joins only within this much of either end of the neighbourhood. */
export const TRAFFIC_EDGE = 400
/** After a gap, nothing is put back closer to the ship than this, in any lane. */
export const RESUME_CLEAR = 300
/** The most vehicles simulated at once. */
export const MAX_LIVE_VEHICLES = 48
/** A gap in flight time longer than this was not watched: traffic is rebuilt, not replayed. */
export const TRAFFIC_GAP_MS = 900
/** Traffic moves in steps no longer than this, so a slow frame is several short ones. */
export const TRAFFIC_STEP_MS = 100
/** Bumper to bumper at rest, and the closest anything is ever allowed. */
export const STANDSTILL_GAP = 30
export const HARD_GAP = 5
/** Extra room, past the standstill gap, that traffic leaves when making way for the ship. */
export const YIELD_ROOM = 25
/** Braking traffic counts on from the ship ahead, and the hardest it will ever use. */
export const COMFORT_BRAKING = 20
export const EMERGENCY_BRAKING = 150
/** Lane 4 is the apron beside the destination port, where queueing ships berth. The ship never uses it. */
export const BERTH_LANE = 4
/** How far before the docking stretch a queueing ship pulls onto the apron. */
const BERTH_LEAD = 230
/** How hard traffic brakes for the approach limit: the same as the ship's timetable. */
const ZONE_BRAKING = 36
/** Lateral separation under which two hulls overlap. Lanes are 30 apart. */
export const HULL_WIDTH = 20
/** The oncoming carriageway: its nearest lane, across an empty median. */
export const OPPOSING_LATERAL = -150
/** Each stretch of open cruise the seed fills, in metres. */
const BLOCK = 2200
const OPPOSING_SPACING = 1400
/** The autopilot's reaction time in seconds, before the update gap is added. */
const SHIP_REACTION = 0.5
/** It starts a pass when it would catch the ship ahead within this many seconds. */
const PASS_SECONDS = 6
const PASS_MARGIN = 8
/**
 * On a keep-left road the autopilot leaves the left lane only for something this much slower than
 * its own cruise, in m/s. The slowest hauler is 35 below the standard ship, so that ship passes
 * nothing, as before; a better engine passes bulk haulers from 245 m/s, freighters from 258 and
 * liners from 270 (engine steps 3, 10 and 20).
 */
export const KEEP_LEFT_PASS_MARGIN = 40
/** A quicker ship on a keep-left road does not pass with any of these this near ahead, in metres. */
export const NO_PASS_LOOK = 2500
/** With one this near it comes back in as a change the road demands, signalling and slowing for a gap. */
const NO_PASS_NEAR = 150
const NO_PASS_BEHIND = 200
/** Nor with a stop it has asked for this near. */
export const NO_PASS_BEFORE_STOP = 5000
/** Anything slower than this is a queue, not a slow hauler: the slowest hauler holds 205 m/s. */
export const QUEUE_SPEED = 180
/** No pass is started, and any pass is ended, this close to the approach. */
const EXIT_PREP = 1500
/** How far behind the timetable earns the full legal cruise speed. */
const CATCH_UP_MS = 20_000
/** How far ahead the autopilot looks for the road narrowing, and a slower ship is kept from being laid before one. */
const NARROWING_LOOK = 1_800
const PASSING_ROOM = 2_500
/** How much passable road a ship needs beyond a merge to get by whatever merged ahead of it. */
const MERGE_PASS_ROOM = 6_000
/** Traffic on a crossing road: how far either side of the ship's road it is drawn, and how thick it is. */
const CROSSING_REACH = 900
const CROSSING_SPACING = 260


/** A repeatable number in [0, 1) from the seed and two indices. */
function roll(seed: number, a: number, b: number): number {
  let h = (seed ^ Math.imul(a + 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b + 0x7f4a7c15, 0xc2b2ae35)) >>> 0
  h = Math.imul(h ^ (h >>> 16), 0x45d9f3b) >>> 0
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d) >>> 0
  return ((h ^ (h >>> 16)) >>> 0) / 0x100000000
}

/** The traffic a journey gets when nothing overrides it. */
export function densityFor(seed: number): TrafficDensity {
  const r = roll(seed, 7, 0)
  return r < 0.3 ? 'sparse' : r < 0.8 ? 'normal' : 'busy'
}

/** Chance in a hundred of each kind of stretch, by density: quiet, single, convoy, blocked, courier. */
const BLOCK_ODDS: Record<TrafficDensity, [number, number, number, number, number]> = {
  sparse: [55, 25, 0, 0, 20],
  normal: [30, 30, 15, 7, 18],
  busy: [12, 28, 28, 14, 18],
}
const BLOCK_ORDER: TrafficBlock[] = ['quiet', 'single', 'convoy', 'blocked', 'courier']

interface Marks {
  mergeStart: number
  cruiseStart: number
  approachStart: number
  dockingStart: number
  /** Where the standard profile starts braking for the approach. */
  openStart: number
  openEnd: number
}

const marksOf = new WeakMap<FlightRoute, Marks>()
function marks(route: FlightRoute): Marks {
  let m = marksOf.get(route)
  if (!m) {
    const start = (phase: string) => route.segments.find((s) => s.phase === phase)!.start
    m = {
      mergeStart: start('merge'),
      cruiseStart: start('cruise'),
      approachStart: start('approach'),
      dockingStart: start('docking'),
      openStart: route.profile[2].startDistance,
      openEnd: route.profile[2].endDistance,
    }
    marksOf.set(route, m)
  }
  return m
}

const DENSITIES: TrafficDensity[] = ['sparse', 'normal', 'busy']
const shifted = (density: TrafficDensity, by: number): TrafficDensity =>
  DENSITIES[Math.min(2, Math.max(0, DENSITIES.indexOf(density) + by))]

/** Picks a kind by the weights a port gives them. `r` is a roll from 0 to 1. */
function pickKind<K extends RoadKind>(mix: Record<RoadKind, number>, among: readonly K[], r: number): K {
  const total = among.reduce((sum, kind) => sum + mix[kind], 0)
  let left = r * total
  for (const kind of among) {
    if (left < mix[kind]) return kind
    left -= mix[kind]
  }
  return among[0]
}

/** What a fixture's stretches are made of, whichever worlds the road joins. */
const PLAIN = {
  mix: { bulk: 4, freighter: 3, liner: 3, courier: 0 },
  convoyKind: 'bulk',
  overtaker: 'bulk',
  convoy: [3, 4],
} as const satisfies Pick<PortProfile, 'mix' | 'convoyKind' | 'overtaker' | 'convoy'>
const EVEN_HAULAGE = { bulk: 1, freighter: 1, liner: 0, courier: 0 } as const

const HAULAGE = ['bulk', 'freighter', 'liner'] as const
const PORT_BOUND = ['bulk', 'freighter'] as const
/** Where each kind keeps to on open road. */

/** The stage of the road a point lies in: undefined beside a port, before and after the open cruise. */
export function stageAt(route: FlightRoute, distance: number): RouteStage | undefined {
  return route.stages.find((stage) => distance >= stage.start && distance < stage.end)
}

/**
 * How likely each kind of stretch is at one place. The journey's own traffic
 * sets the level; the stage the place lies in and the port it is nearer move
 * it. A quiet stage is empty, a wave or an interchange is a step busier, and
 * nobody races past on a patrol stretch.
 */
function blockOdds(
  density: TrafficDensity,
  stage: StageKind | undefined,
  port: PortProfile,
): [number, number, number, number, number] {
  if (stage === 'quiet') return [100, 0, 0, 0, 0]
  const by = stage === 'wave' || stage === 'interchange' ? 1 : stage === 'patrol' ? -1 : 0
  const [quiet, single, convoy, blocked, courier] = BLOCK_ODDS[shifted(density, by + port.busy)]
  // Couriers come as often as the port's trade calls for, in place of empty road;
  // convoys as often as it forms them, in place of lone ships.
  const couriers =
    stage === 'patrol' ? 0 : Math.max(0, Math.min(quiet + courier - 5, Math.round((courier * port.mix.courier) / 2)))
  const convoys = Math.min(single + convoy, Math.round(convoy * port.convoys))
  return [quiet + courier - couriers, single + convoy - convoys, convoys, blocked, couriers]
}

/** Every vehicle this journey will meet, as rails. Bounded by the length of the road. */
function layRails(
  route: FlightRoute,
  seed: number,
  density: TrafficDensity,
  options: TrafficOptions,
  conditions?: RouteConditions,
): Rail[] {
  const m = marks(route)
  const rails: Rail[] = []
  const origin = portProfile(route.fromId)
  const destination = portProfile(route.toId)
  // A vehicle is placed by where a ship on the timetable would draw level with it.
  const road = route.road
  const meet = (kind: VehicleKind, role: Role, at: number, home: string, offset = 0, group: Pick<Rail, 'model' | 'convoy'> = {}) => {
    const v = roadSpeed(kind, road)
    rails.push({
      kind,
      lane: laneFor(road, role, at),
      p0: at - (v * standardMsAtDistance(route, at)) / 1000 + offset,
      v,
      bound: 'through',
      role,
      home,
      ...group,
      live: false,
      retired: false,
    })
  }

  const blocks = Math.max(1, Math.floor((m.openEnd - m.openStart) / BLOCK))
  const half = (m.openStart + m.openEnd) / 2
  // Spacing is worked out for a ship no slower than the standard one: an overloaded truck is caught by
  // the haulers, and nothing here may divide by the little or nothing between its speed and theirs.
  const laidFor = Math.max(CRUISE_SPEED, cruiseOf(route))
  // A ship laid `behind` metres back of another is met this much sooner by a ship on the timetable.
  const sooner = (kind: VehicleKind, behind: number): number =>
    (behind * laidFor) / (laidFor - roadSpeed(kind, road))
  // Nothing may trail back into a quiet stage: a group whose tail would be met there starts further on.
  const clearOfQuiet = (at: number, kind: VehicleKind, behind: number): number => {
    const back = at - sooner(kind, behind)
    const tail = stageAt(route, back)
    if (tail?.kind === 'quiet') return tail.end + sooner(kind, behind) + 1
    // Nor into a stretch with one lane each way, where the ship could not get past it.
    const narrow = sectionAt(road, back)
    return narrow.lanes < 2 ? narrow.end + sooner(kind, behind) + 1 : at
  }
  // A slower ship is only ever laid where the road has a lane to pass it in,
  // and not so close to the end of one that a ship running late meets it after.
  const passable = (at: number): boolean =>
    at < m.openEnd && sectionAt(road, at).lanes >= 2 && sectionAt(road, Math.min(m.openEnd, at + PASSING_ROOM)).lanes >= 2
  // Three lanes each way here and for as far on as a ship running late might still be passing.
  const threeWide = (at: number): boolean =>
    sectionAt(road, at).lanes >= 3 && sectionAt(road, Math.min(m.openEnd, at + MERGE_PASS_ROOM)).lanes >= 3
  const hourAt = (at: number): number =>
    options.conditions?.hour ?? localHour(seed, standardMsAtDistance(route, Math.min(route.length, Math.max(0, at))))
  for (let b = 0; b < blocks; b++) {
    let at = m.openStart + (b + 0.3 + 0.4 * roll(seed, 2, b)) * BLOCK
    // Each half of the road carries the traffic of the port it is nearer.
    const home = at < half ? route.fromId : route.toId
    const near = at < half ? origin : destination
    let port: Pick<PortProfile, 'mix' | 'convoyKind' | 'overtaker' | 'convoy'> = near
    let kind: TrafficBlock
    if (options.blocks && options.blocks.length > 0) {
      kind = options.blocks[b % options.blocks.length]
      port = PLAIN
    } else if (b % 5 === 4) {
      // Every fifth stretch is left empty whatever the seed says: a clear view of space.
      kind = 'quiet'
    } else {
      // The hour moves the road a step quieter or busier, at the time a ship on the timetable is here.
      const hour = conditions ? demandStep(demandAt(route, seed, at, options.conditions?.hour)) : 0
      const odds = blockOdds(shifted(density, hour), stageAt(route, at)?.kind, near)
      let r = roll(seed, 1, b) * 100
      kind = 'quiet'
      for (let i = 0; i < odds.length; i++) {
        if (r < odds[i]) {
          kind = BLOCK_ORDER[i]
          break
        }
        r -= odds[i]
      }
    }
    // Congestion is a queue of freight, whatever the seed had in mind for the stretch.
    const queue = conditions?.events.find((event) => event.kind === 'congestion' && at >= event.start && at < event.end)
    if (queue && kind !== 'convoy') kind = b % 5 === 4 ? 'quiet' : 'convoy'
    if (kind === 'single') {
      const one = pickKind(port.mix, HAULAGE, roll(seed, 3, b))
      // A liner keeps the lane inside the slow one only where the ship will have a third lane to pass it in.
      // Met anywhere narrower it has been in the slow lane all along, and never has to find its way back there.
      if (passable(at)) meet(one, ROLE[one] === 'liner' && !threeWide(at) ? 'heavy' : ROLE[one], at, home)
    } else if (kind === 'convoy') {
      const [fewest, most] = port.convoy
      const count = fewest + Math.floor(roll(seed, 4, b) * (most - fewest + 1))
      at = clearOfQuiet(at, port.convoyKind, (count - 1) * 280)
      // A convoy is all one design: the world's own trade, or now and then the military.
      const group =
        road.rules === 'v7' ? {} : { model: pickConvoyModel(port.convoyKind, home, `${seed}:${b}`), convoy: b + 1 }
      if (passable(at)) for (let i = 0; i < count; i++) meet(port.convoyKind, 'heavy', at, home, -i * 280, group)
    } else if (kind === 'blocked') {
      at = clearOfQuiet(at, port.overtaker, 70)
      if (passable(at)) {
        meet(port.convoyKind, 'heavy', at, home)
        // Two abreast shut the road only where a third lane is left to pass them in.
        if (threeWide(at)) meet(port.overtaker, 'overtaker', at, home, -70)
      }
    } else if (kind === 'courier') {
      // A courier needs a lane of its own to come past in.
      if (sectionAt(road, at).lanes >= 2) {
        meet('courier', 'courier', at, home)
        // At a peak near a world that keeps office hours they come in a wave.
        const peak = conditions !== undefined && worldDemand(home, hourAt(at), sectionAt(road, at).lanes) > 1.3
        if (peak) for (let i = 1; i <= 2 + Math.floor(roll(seed, 7, b) * 2); i++) meet('courier', 'courier', at, home, -i * 170)
      }
    }
  }

  // An interchange: something coming down the joining lane as the ship comes
  // up to it, and something ahead of it leaving by the exit lane.
  road.sections.forEach((section, i) => {
    if (section.slip !== 'acceleration' && section.slip !== 'exit') return
    const busy = density === 'sparse' ? 0.4 : density === 'normal' ? 0.7 : 1
    if (roll(seed, 8, i) >= busy) return
    // Nothing joins where the road beyond gives no room to pass what joined.
    if (section.slip === 'acceleration' && !(passable(section.end) && passable(section.end + MERGE_PASS_ROOM))) return
    const kind = pickKind(origin.mix, PORT_BOUND, roll(seed, 9, i))
    const v = roadSpeed(kind, road)
    const joining = section.slip === 'acceleration'
    // Joining: at the top of the lane when a ship on the timetable is 700 m short of it.
    // Leaving: far enough ahead to be on the exit lane before the ship draws level.
    const at = joining ? section.start : section.end + 400
    const when = standardMsAtDistance(route, joining ? section.start - 700 : at) / 1000
    rails.push({
      kind,
      lane: joining ? road.slip : road.slow,
      p0: at - v * when,
      v,
      bound: joining ? 'join' : 'exit',
      role: 'fixed',
      slip: [section.start, section.end],
      home: joining ? route.toId : route.fromId,
      live: false,
      retired: false,
    })
  })

  // The origin port: a hauler already on the slip, easing out ahead.
  // Only where the road beyond the port leaves room to get past it.
  const hauler =
    options.rampHauler ??
    (origin.hauler !== null &&
      passable(m.cruiseStart + MERGE_PASS_ROOM) &&
      passable(m.cruiseStart) &&
      roll(seed, 5, 0) < (density === 'sparse' ? 0.3 : density === 'normal' ? 0.6 : 1))
  if (hauler) {
    rails.push({
      kind: options.rampHauler === undefined ? (origin.hauler ?? 'bulk') : 'bulk',
      lane: road.slip,
      role: 'fixed',
      p0: m.mergeStart + 260,
      v: 0,
      bound: 'ramp',
      home: route.fromId,
      live: false,
      retired: false,
    })
  }

  // The destination port: ships bound for it, timed to reach the approach a
  // few seconds ahead of a ship on the timetable, so there is a queue to join.
  const usual = density === 'sparse' ? 1 : density === 'normal' ? 2 : 3
  const roomToQueue = sectionAt(road, m.approachStart - 1).lanes >= 2
  const queue = options.queue ?? (roomToQueue ? Math.min(4, Math.max(0, usual + destination.queue)) : 0)
  const arriveAt = standardMsAtDistance(route, m.approachStart) / 1000
  for (let i = 0; i < queue; i++) {
    const kind = pickKind(options.queue === undefined ? destination.mix : EVEN_HAULAGE, PORT_BOUND, roll(seed, 6, i))
    const v = roadSpeed(kind, road)
    rails.push({
      kind,
      lane: road.slow,
      role: 'fixed',
      p0: m.approachStart - v * (arriveAt - 4 * (i + 1)),
      v,
      bound: 'port',
      home: route.toId,
      live: false,
      retired: false,
    })
  }
  // Fast small traffic from behind (#204): singly and in twos and threes, with quiet spells between.
  // Each is laid to draw level with a ship on the timetable at `at`; whether it is let onto the road
  // is settled when it gets there, by what the road is like round the ship then. Laid last, so that
  // everything else on the road keeps the number, and with it the design and the driver, it had before.
  if (editionOf(route) >= FAST_EDITION && road.rules !== 'v7' && options.fast !== false && (options.fast !== undefined || !options.blocks?.length)) {
    const thin = density === 'sparse' ? 1.3 : density === 'busy' ? 0.8 : 1
    // Where the road itself would let one by: two lanes or more, none shut and no patrol, from behind the
    // truck to well past it. What else is there on the day is not known here.
    const wide = (x: number): boolean => {
      if (x - TRAFFIC_BEHIND < m.openStart || x + FAST_WIDE_ON > m.openEnd) return false
      for (let d = x - TRAFFIC_BEHIND; d <= x + FAST_WIDE_ON; d += 250) {
        const section = sectionAt(road, d)
        if (section.lanes < 2 || openLanes(road, d) < 2 || section.shut || stageAt(route, d)?.kind === 'patrol') return false
      }
      return true
    }
    const met: number[] = []
    let at = m.openStart + 600 + 2_000 * roll(seed, 70, 0)
    for (let g = 0; at < m.openEnd - 1_000 && g < 400; g++) {
      if (wide(at)) met.push(at)
      const home = at < half ? route.fromId : route.toId
      const every = options.fast !== undefined ? options.fast : FAST_EVERY_S[fastTrafficNear(home)] * thin
      const r = roll(seed, 71, g)
      const count = options.fast !== undefined ? 1 : r < 0.6 ? 1 : r < 0.9 ? 2 : 3
      const speed = FAST_SPEED[0] + (FAST_SPEED[1] - FAST_SPEED[0]) * roll(seed, 72, g)
      const ms = standardMsAtDistance(route, at)
      for (let i = 0; i < count; i++) {
        // Those behind the first are a touch slower, so a group opens out sooner than bunch up.
        const v = speed - 4 * i
        rails.push({
          kind: 'courier',
          lane: laneFor(road, 'courier', at),
          p0: at - (v * ms) / 1000 - i * FAST_SPACING,
          v,
          bound: 'through',
          role: 'courier',
          home,
          fast: true,
          live: false,
          retired: false,
        })
      }
      // The next one, after a spell that is sometimes short and sometimes three times as long.
      const spell = options.fast !== undefined ? 1 : 0.4 + 1.2 * roll(seed, 73, g) + (roll(seed, 74, g) < 0.25 ? 1.5 : 0)
      at += Math.max(4, every * spell) * laidFor
    }
    // Every road has some (#204): three more on a quiet road, one of them in the first minute and a half of
    // open road, laid where it is wide enough for them. A quiet road's own few mostly fall where it is not.
    // Not counted against the road's own unless there are plenty: those may be turned away on the day.
    if (options.fast === undefined && met.length < FAST_PLENTY) {
      const places: number[] = []
      for (let x = m.openStart + TRAFFIC_BEHIND; x < m.openEnd; x += 500) if (wide(x)) places.push(x)
      const startMs = standardMsAtDistance(route, m.openStart)
      const soon = (x: number) => standardMsAtDistance(route, x) - startMs <= FAST_FIRST_BY_S * 1000
      const extra: number[] = []
      const apart = (x: number) => [...met, ...extra].every((y) => Math.abs(y - x) > FAST_APART)
      if (places.length) extra.push(places.find((x) => soon(x) && apart(x)) ?? places[0])
      for (let k = 0; k < FAST_AT_LEAST && extra.length < FAST_AT_LEAST; k++) {
        const x = places.slice(Math.floor((places.length * k) / FAST_AT_LEAST)).find(apart)
        if (x !== undefined) extra.push(x)
      }
      extra.forEach((x, k) => {
        const v = FAST_SPEED[0] + (FAST_SPEED[1] - FAST_SPEED[0]) * roll(seed, 75, k)
        rails.push({
          kind: 'courier',
          lane: laneFor(road, 'courier', x),
          p0: x - (v * standardMsAtDistance(route, x)) / 1000,
          v,
          bound: 'through',
          role: 'courier',
          home: x < half ? route.fromId : route.toId,
          fast: true,
          waits: true,
          live: false,
          retired: false,
        })
      })
    }
  }

  // What each one is. Decided here, once, from the seed and its place in the traffic.
  if (road.rules !== 'v7') {
    rails.forEach((rail, i) => {
      if (rail.fast) rail.model ??= pickSmallFast(rail.home, `${seed}:${i}`)
      rail.model ??= pickModel(rail.kind, rail.home, `${seed}:${i}`, fleetAge(route))
    })
  }
  return rails
}

/** The fleet a journey on this road meets: the one it set out with. */
const fleetAge = (route: FlightRoute): FleetAge => fleetAgeOf(editionOf(route))

/** Gives a vehicle on a keep-left road its design, its owner and its parts. `key` names it for good. */
function dress<T extends TrafficVehicle>(vehicle: T, age: FleetAge, key: string, model?: VehicleModelId): T {
  const design = VEHICLE_MODELS[model ?? pickModel(vehicle.kind, vehicle.home ?? null, key, age)]
  vehicle.model = design.id
  vehicle.livery = pickLivery(design.id, vehicle.home ?? null, key, age)
  vehicle.length = modelLength(design)
  vehicle.width = modelWidth(design)
  vehicle.tall = modelHeight(design)
  if (design.trailers.length > 0) vehicle.units = unitsOf(design, vehicle.lateral)
  return vehicle
}

const front = (v: { distance: number; length: number }): number => v.distance + v.length / 2
const rear = (v: { distance: number; length: number }): number => v.distance - v.length / 2

/**
 * The fastest a follower may go and still stop short of the one ahead, if that
 * one brakes as hard as traffic comfortably does. `gap` is clear road between
 * them, less the standstill gap.
 */
export function safeSpeed(gap: number, leadSpeed: number, reaction: number, braking = COMFORT_BRAKING): number {
  const g = Math.max(0, gap)
  const k = braking * reaction
  return -k + Math.sqrt(k * k + leadSpeed * leadSpeed + 2 * braking * g)
}

/** The lanes the ship's hull is in: where it is going, and wherever it still overlaps. */
export function shipLanes(ship: ShipBody, road: Road = FIRST_ROAD): number[] {
  if (ship.clear) return []
  const lanes = [ship.lane]
  for (let lane = 0; lane <= road.slip; lane++) {
    // A wider hull reaches into the next lane sooner.
    const reach = road.laneWidth - HULL_WIDTH / 2 + 2 + ((ship.width ?? HULL_WIDTH) - HULL_WIDTH) / 2
    if (lane !== ship.lane && Math.abs(ship.lateral - laneCentre(road, lane)) < reach) lanes.push(lane)
  }
  return lanes
}

const shipHull = (ship: ShipBody) => ({ distance: ship.distance, length: ship.length ?? SHIP_LENGTH, speed: ship.speed })

/**
 * Whether `mover` can change into `lane` now: clear of the one ahead and the
 * one behind there, with room for both to brake. `mover` is a vehicle, or null
 * for the ship.
 */
export function canEnter(traffic: Traffic, ship: ShipBody, mover: TrafficVehicle | null, lane: number): boolean {
  const me = mover ?? shipHull(ship)
  const braking = COMFORT_BRAKING * (mover ? 1 : (ship.braking ?? 1))
  // `behind` is the braking of whoever would be left following: a loaded ship stops in more road than a vehicle does.
  const fits = (
    other: { distance: number; length: number; speed: number },
    reaction: number,
    behind = COMFORT_BRAKING,
  ): boolean => {
    if (other.distance >= me.distance) {
      const gap = rear(other) - front(me) - STANDSTILL_GAP
      return gap >= 0 && me.speed <= safeSpeed(gap, other.speed, reaction, braking)
    }
    const gap = rear(me) - front(other) - STANDSTILL_GAP
    return gap >= 0 && other.speed <= safeSpeed(gap, me.speed, reaction, behind)
  }
  const reaction = mover ? VEHICLE_KINDS[mover.kind].headway : SHIP_REACTION + traffic.lagMs / 1000
  // Between two vehicles on a keep-left road the one behind needs room to react and to match the
  // other's speed, no more: `fits` allows for the one ahead stopping dead, which on a road where
  // lanes end would keep a liner out of a gap half a kilometre long.
  const room = (other: LiveVehicle, me: LiveVehicle): boolean => {
    const [lead, follower] = other.distance >= me.distance ? [other, me] : [me, other]
    // At a crawl a queue lets one in with a couple of lengths to spare, not a full standstill gap.
    const gap = rear(lead) - front(follower) - Math.min(STANDSTILL_GAP, MERGE_GAP + follower.speed)
    const closing = Math.max(0, follower.speed - lead.speed)
    return gap >= follower.speed * VEHICLE_KINDS[follower.kind].headway + (closing * closing) / (2 * COMFORT_BRAKING)
  }
  for (const other of traffic.live) {
    if (other === mover || (other.lane !== lane && other.from !== lane)) continue
    if (mover && traffic.road && traffic.road.rules !== 'v7' ? !room(other, mover as LiveVehicle) : !fits(other, reaction)) return false
  }
  if (mover) {
    const lanes = shipLanes(ship, traffic.road)
    // On a keep-left road whoever is ahead of the ship in the ship's own lane goes first: a hauler
    // at the end of a slip with the ship queued behind it, both waiting for the same lane, would
    // otherwise wait for the ship, and the ship for it.
    const queuedAhead =
      traffic.road !== undefined && traffic.road.rules !== 'v7' && mover.distance > ship.distance && mover.lane !== null && lanes.includes(mover.lane)
    if (lanes.includes(lane) || (ship.signal === lane && !queuedAhead)) {
      if (!fits(shipHull(ship), reaction, COMFORT_BRAKING * (ship.braking ?? 1))) return false
    }
  }
  return true
}

/** The speed a vehicle wants here: its own, less whatever the port ahead requires. */
function wantedSpeed(route: FlightRoute, m: Marks, v: LiveVehicle): number {
  // Everything slows for the restricted approach, braking as late as the
  // ship's own timetable does so that nothing ahead of it brakes early.
  const run = m.approachStart - v.distance
  let want = Math.min(
    v.cruise,
    run <= 0 ? APPROACH_SPEED : Math.sqrt(APPROACH_SPEED * APPROACH_SPEED + 2 * ZONE_BRAKING * run),
  )
  // A ship bound for the port holds the approach speed along the slip, pulls
  // off onto the apron before the player's ship has to slow, and berths there
  // on the timetable's own braking. So a queue ahead costs the player nothing.
  if (v.lane === route.road.apron && v.from === null) {
    if (v.distance >= route.length - 1) return 0
    want = Math.min(want, standardSpeedAtMs(route, standardMsAtDistance(route, v.distance)))
  }
  return want
}

/**
 * The road as it is this moment: the plan, less whatever lanes are shut. Cut
 * again only when an event is cleared away.
 */
function roadNow(route: FlightRoute, traffic: Traffic): Road {
  const events = traffic.conditions?.events
  if (!events || events.length === 0) return traffic.road ?? route.road
  const now = eventsNow(events, traffic.elapsedMs, traffic.ship.distance)
  const key = now.map((event) => event.id).join('|')
  if (key !== traffic.shutKey || !traffic.road) {
    traffic.shutKey = key
    traffic.road = withClosures(route.road, closuresNow(events, traffic.elapsedMs, traffic.ship.distance))
  }
  return traffic.road
}

/** Metres further back than it need be that the autopilot aims to be behind whoever it will follow in the next lane. */
const ENTRY_SPARE = 15

/**
 * The road edition (`ROAD_EDITION`) from which fast small traffic comes up from behind, and a driver
 * needs time to take in a truck that pulls out in front (#204).
 */
export const FAST_EDITION = 5
/** What the fast ones do, in m/s: quicker than any cab, and than a pilot at the limit. */
export const FAST_SPEED: readonly [number, number] = [325, 350]
/** Seconds between one group and the next on an ordinary road, near a wealthy or busy world, and on a mining road. */
export const FAST_EVERY_S = { thick: 12, usual: 20, thin: 45 } as const
/**
 * They are let onto the road only where it stays clear until they are past the truck: two lanes,
 * nothing shut, no check. At most this far on, and this much beyond where they draw level.
 */
const FAST_RUN = 9_000
const FAST_CLEAR = 1_200
/** Metres between two of a group: a little more than the room one of them is given when it comes onto the road. */
const FAST_SPACING = 270
/** Held up this long, in seconds, a fast one goes round by whichever lane is clear. */
const FAST_PATIENCE_S = 1.2
/** Held up this long with no way round, it drops back, this much slower than whatever held it, and is not seen again. */
const FAST_GIVES_UP_S = 20
/** Every road: this many on a trip, the first within this long of the open road, laid where the road stays wide this far on and this far apart. */
const FAST_AT_LEAST = 3
const FAST_FIRST_BY_S = 90
const FAST_WIDE_ON = 3_500
const FAST_APART = 1_500
const FAST_PLENTY = 10
const FAST_WAITS_M = 1_200
const FAST_DROPS_BACK = 30
/** Slower than its own speed by this much, in m/s, is holding it up. */
const FAST_HELD_UP = 15
/**
 * A driver behind a truck that pulls out (#204): this long to take it in, then this much braking and
 * no more. The same figures `incident.ts` calls fair, so who is blamed and what happens agree.
 */
export const DRIVER_REACTION_S = 1
export const DRIVER_BRAKING = 40
/** It goes on flashing and sounding off for this long after the worst is over. */
/** Only one this near to drawing level, in seconds at the speed it is closing, is cut up. */
const CUT_UP_WITHIN_S = 3.5
const CUT_UP_LINGER_MS = 1_500

/** How thick fast traffic is near a world: its couriers and liners against its ore, and how busy it is. */
export function fastTrafficNear(worldId: string): keyof typeof FAST_EVERY_S {
  const { mix, busy } = portProfile(worldId)
  const score = mix.courier + mix.liner / 2 - mix.bulk / 2 + 2 * busy
  return score >= 4 ? 'thick' : score < 0 ? 'thin' : 'usual'
}

/** How often, in six-second spells, a driver just ahead of a pilot stops looking properly. The calm ones never do. */
const CARELESS_CHANCE = 0.35
const CARELESS_SPELL_MS = 6_000
/** A careless driver still leaves this share of the room a careful one would. */
const CARELESS_ROOM = 0.5
/** How far ahead of the pilot a driver can be and still get in the way. */
const CARELESS_REACH = 500
/** Nobody does it twice, and there is this long between any two. */
const CARELESS_REST_MS = 25_000

/**
 * A careless move: a driver a little way ahead in the next lane drifting
 * into the pilot's lane with half the usual room and no indicator, and then
 * finding its own lane again. Only while the pilot is flying - around the
 * autopilot everyone keeps their distance - and never without room for the
 * ship to keep clear by braking. Returns the lane it drifts into, or null.
 */
function cutsIn(traffic: Traffic, ship: ShipBody, v: LiveVehicle, road: Road, length: number): number | null {
  if (!traffic.manual || v.fast || v.temper === 'calm' || ship.clear || v.bound !== 'through' || v.units || v.role === 'fixed') return null
  if (v.erred || traffic.elapsedMs < (traffic.carelessAtMs ?? -Infinity) + CARELESS_REST_MS) return null
  const lane = ship.lane
  if (Math.abs(v.lane - lane) !== 1 || shipLanes(ship, road).length !== 1) return null
  const hull = shipHull(ship)
  const ahead = rear(v) - front(hull)
  if (ahead < 0 || ahead > CARELESS_REACH) return null
  if (lane > road.slow || !laneOpenBetween(road, lane, v.distance, Math.min(length, v.distance + LANE_LOOK))) return null
  if (roll(traffic.seed, 61, v.id * 1000 + Math.floor(traffic.elapsedMs / CARELESS_SPELL_MS)) >= CARELESS_CHANCE) return null
  // Everyone but the ship still gets the room they are owed.
  if (!canEnter(traffic, { ...ship, lane: -99, lateral: -1e9, signal: null }, v, lane)) return null
  const gap = ahead - STANDSTILL_GAP
  const reaction = VEHICLE_KINDS[v.kind].headway * CARELESS_ROOM
  return gap >= 0 && ship.speed <= safeSpeed(gap, v.speed, reaction, COMFORT_BRAKING * (ship.braking ?? 1)) ? lane : null
}

/** How often, in the same spells, a driver right beside a pilot who can collide moves over without looking. */
const BLIND_CHANCE = 0.12
/** It drifts this slowly, in m/s, with its indicator on: time for a pilot who is watching to get out of the way. */
const BLIND_SLIDE = 5
/** The ship has to be this far back from its nose, or it would be hard to miss. In metres. */
const BLIND_SPOT = 10

/** A driver alongside who has not seen the ship, and the lane it drifts into: the ship's. Or null. */
function driftsInto(traffic: Traffic, ship: ShipBody, v: LiveVehicle, road: Road, length: number): number | null {
  if (!traffic.mayTouch || v.fast || v.temper === 'calm' || ship.clear || v.bound !== 'through' || v.role === 'fixed') return null
  if (v.erred || traffic.elapsedMs < (traffic.carelessAtMs ?? -Infinity) + CARELESS_REST_MS) return null
  const lane = ship.lane
  if (Math.abs(v.lane - lane) !== 1 || shipLanes(ship, road).length !== 1) return null
  const hull = shipHull(ship)
  if (front(hull) > front(v) - BLIND_SPOT || front(hull) < rear(v)) return null
  if (lane > road.slow || !laneOpenBetween(road, lane, v.distance, Math.min(length, v.distance + LANE_LOOK))) return null
  if (roll(traffic.seed, 62, v.id * 1000 + Math.floor(traffic.elapsedMs / CARELESS_SPELL_MS)) >= BLIND_CHANCE) return null
  return canEnter(traffic, { ...ship, lane: -99, lateral: -1e9, signal: null }, v, lane) ? lane : null
}

/** Puts the wreck where it is by now and, the first time, shuts the lanes round it. */
function attendCrash(route: FlightRoute, traffic: Traffic, crash: CrashScene): void {
  traffic.crash = crash
  const { other } = crash
  const gone = traffic.live.find((v) => v.id === other.id)
  if (gone) traffic.rails[gone.id - 1].retired = true
  traffic.live = traffic.live.filter((v) => v.id !== other.id && !v.wreck)
  traffic.live.push({ ...wreckOf(route, crash), lane: other.lane, from: null, cruise: 0, bound: 'through', role: 'fixed', wreck: true })
  if (traffic.conditions && !traffic.conditions.events.some((event) => event.id === crash.id)) {
    traffic.conditions = { ...traffic.conditions, events: [...traffic.conditions.events, closureFor(route, crash)] }
  }
}

/** Whether something slower than `v` wants to go is in `lane` from just behind its tail to a little way ahead. */
function slowerIn(traffic: Traffic, ship: ShipBody, v: LiveVehicle, lane: number, occupied: readonly number[]): boolean {
  const reach = v.speed * 2 + 60
  const inWay = (other: { distance: number; length: number; speed: number }): boolean =>
    other.speed < v.cruise - FAST_HELD_UP && front(other) > rear(v) - STANDSTILL_GAP && rear(other) < front(v) + reach
  if (!ship.clear && occupied.includes(lane) && inWay(shipHull(ship))) return true
  return traffic.live.some((other) => other !== v && !other.wreck && (other.lane === lane || other.from === lane) && inWay(other))
}

/**
 * For a fast vehicle (#204): whether something slower is holding it up in its lane, and the lane it
 * could go round by now. The passing side first. Never a lane that ends or is shut ahead, never
 * without room, and never one that is held up too.
 */
function wayRound(
  traffic: Traffic,
  ship: ShipBody,
  v: LiveVehicle,
  road: Road,
  length: number,
  occupied: readonly number[],
): { held: boolean; lane: number | null } {
  const reach = v.speed * 2 + 60
  const ahead = (other: { distance: number; length: number; speed: number }): boolean =>
    other.distance > v.distance && other.speed < v.cruise - FAST_HELD_UP && rear(other) < front(v) + reach
  const held =
    (!ship.clear && occupied.includes(v.lane) && ahead(shipHull(ship))) ||
    traffic.live.some((other) => other !== v && !other.wreck && (other.lane === v.lane || other.from === v.lane) && ahead(other))
  if (!held) return { held, lane: null }
  const to = Math.min(length, v.distance + LANE_LOOK)
  const first = fastLaneBetween(road, v.distance, to)
  for (const lane of [v.lane - 1, v.lane + 1]) {
    if (lane < first || lane > road.slow) continue
    if (!laneOpenBetween(road, lane, v.distance, to)) continue
    if (slowerIn(traffic, ship, v, lane, occupied)) continue
    if (canEnter(traffic, ship, v, lane)) return { held, lane }
  }
  return { held, lane: null }
}

/** Whether the road round the truck is one a fast vehicle can come up and go by on (#204). */
function roomToGoBy(route: FlightRoute, traffic: Traffic, ship: ShipBody, road: Road, speed: number): boolean {
  const m = marks(route)
  const from = Math.max(0, ship.distance - TRAFFIC_BEHIND)
  // As far on as the truck will be when it has gone by, and a little more to pull clear in.
  const closing = Math.max(20, speed - ship.speed)
  const to = ship.distance + Math.min(FAST_RUN, (ship.speed * TRAFFIC_BEHIND) / closing + FAST_CLEAR)
  if (from < m.openStart || to > m.openEnd) return false
  for (let at = from; at <= to; at += 250) {
    const section = sectionAt(road, at)
    if (section.lanes < 2 || openLanes(road, at) < 2 || section.shut) return false
    if (stageAt(route, at)?.kind === 'patrol') return false
  }
  // Nor with anything in the way: works, a breakdown, a queue, or the boards that warn of one.
  return !(traffic.conditions?.events ?? []).some((event) => event.end > from && event.warnAt < to + (event.kind === 'congestion' ? 0 : 1_500))
}

/** Moves every live vehicle on by `dt` seconds, nearest the port first. */
function moveTraffic(route: FlightRoute, traffic: Traffic, ship: ShipBody, dt: number): void {
  const m = marks(route)
  const live = traffic.live
  live.sort((a, b) => b.distance - a.distance)
  const hull = shipHull(ship)
  const road = roadNow(route, traffic)
  const { slow, slip, apron } = road
  const occupied = shipLanes(ship, road)
  const drivers = road.rules !== 'v7'
  // From the fast edition a driver behind a pilot who can collide is a driver, not a machine (#204).
  const human = traffic.mayTouch === true && drivers && editionOf(route) >= FAST_EDITION

  for (const v of live) {
    if (v.wreck) continue
    if (v.fast && v.distance < ship.distance && v.speed < v.cruise - FAST_HELD_UP) v.slowS = (v.slowS ?? 0) + dt
    // Set while it wants a slower lane and has found no gap in it: the lane it is waiting for.
    let waitingFor: number | null = null
    if (v.from === null) {
      let want = v.lane
      if (v.bound === 'ramp' && v.lane === slip && v.distance >= m.mergeStart) want = slow
      if (v.bound === 'join' && v.lane === slip) want = slow
      if (v.bound === 'exit' && v.lane === slow && v.slip && v.distance >= v.slip[0]) want = slip
      if (v.bound === 'port' && v.lane === slow && v.distance >= m.approachStart) {
        // From the works edition it leaves the slow lane only when the apron will take it (#156):
        // one that found the apron full used to run on down the slip, over the berth and beyond.
        if (v.distance >= m.dockingStart || (editionOf(route) >= WORKS_EDITION && !apronFree(live, v, slip, apron))) v.bound = 'through'
        else want = slip
      }
      if (v.bound === 'port' && v.lane === slip && v.distance >= m.dockingStart - BERTH_LEAD) want = apron
      if (v.bound === 'through' && v.role && v.role !== 'fixed') {
        // Where the road changes width ahead, one lane at a time towards the lane this ship keeps to.
        // Out of a lane that ends ahead in good time; into a faster one only once it is open here.
        const keeps = keepLane(road, v.role, v.distance, route.length)
        if (keeps !== v.lane) want = v.lane + Math.sign(keeps - v.lane)
        // A fast one held up goes round, by the passing side if it can and the other if it must.
        if (v.fast) {
          const round = wayRound(traffic, ship, v, road, route.length, occupied)
          v.heldS = round.held ? (v.heldS ?? 0) + dt : 0
          // Slowed for this long in all behind the truck, on one lane or behind a truck that will not move over,
          // it gives up: it drops back out of sight sooner than sit at the truck's tail for minutes.
          if ((v.slowS ?? 0) >= FAST_GIVES_UP_S) {
            v.fast = false
            v.cruise = Math.max(MERGE_CRAWL, v.speed - FAST_DROPS_BACK)
            traffic.rails[v.id - 1].retired = true
          }
          if (round.held && (v.heldS ?? 0) >= FAST_PATIENCE_S && round.lane !== null) want = round.lane
          // And does not come back in front of what it is going round until it is past it.
          else if (want !== v.lane && !round.held && slowerIn(traffic, ship, v, want, occupied)) want = v.lane
        }
      }
      // The indicator goes on first, for as long as this driver gives it.
      const temper = drivers && v.temper ? TEMPER[v.temper] : BY_THE_BOOK
      if (drivers) {
        v.indicating = want === v.lane ? null : (want - v.lane) * road.outward > 0 ? 'right' : 'left'
        v.indicated = want === v.lane ? 0 : (v.indicated ?? 0) + dt
        v.wants = null
      }
      let careless = false
      if (drivers && want === v.lane) {
        const into = cutsIn(traffic, ship, v, road, route.length)
        if (into !== null) {
          want = into
          careless = true
        } else {
          const drift = driftsInto(traffic, ship, v, road, route.length)
          if (drift !== null) {
            want = drift
            careless = true
            v.blind = true
            v.indicating = (drift - v.lane) * road.outward > 0 ? 'right' : 'left'
          }
        }
      }
      const shown = !drivers || careless || (v.indicated ?? 0) >= temper.signalS
      if (want !== v.lane && shown && (careless || canEnter(traffic, ship, v, want))) {
        if (careless) {
          traffic.careless = (traffic.careless ?? 0) + 1
          traffic.carelessAtMs = traffic.elapsedMs
          v.erred = true
        }
        v.from = v.lane
        v.lane = want
        if (v.bound === 'ramp' || v.bound === 'join') {
          v.bound = 'through'
          v.role = ROLE[v.kind as RoadKind] ?? 'heavy'
        }
      } else if (want !== v.lane && drivers) {
        if (want > v.lane && v.bound === 'through') waitingFor = want
        v.wants = want
      }
    } else if (drivers && v.wants !== null) v.wants = null
    const centre = laneCentre(road, v.lane)
    if (v.blind && (v.from === null || !traffic.mayTouch)) v.blind = false
    const slide = (v.blind ? BLIND_SLIDE : LATERAL_SPEED) * dt
    const was = v.lateral
    if (Math.abs(centre - v.lateral) <= slide) {
      v.lateral = centre
      // A train is still in the lane it left until its last trailer has followed it across.
      if (!v.units || trailerSwing(v.units) < TRAILER_CLEAR) v.from = null
    } else {
      v.lateral += Math.sign(centre - v.lateral) * slide
    }
    // A train creeping out of a lane that ends still draws its trailers round after it.
    // And one that has stopped across two lanes straightens up where it stands, sooner than hold both for good.
    if (v.units) {
      trackTrailers(v.units, v.lateral, Math.max(v.speed * dt, TRAILER_DRAW * Math.abs(v.lateral - was), TRAILER_SETTLE * dt))
    }

    // The nearest thing ahead in any lane this hull is in. The ship counts
    // where it is, and gently where it has only asked to be.
    const book = VEHICLE_KINDS[v.kind]
    const driver = drivers && v.temper ? TEMPER[v.temper] : BY_THE_BOOK
    const kind = { ...book, headway: book.headway * driver.headway, accel: book.accel * driver.accel }
    let leadRear = Infinity
    let leadSpeed = 0
    let soft = false
    for (const other of live) {
      if (other === v || other.distance <= v.distance) continue
      const shares = other.lane === v.lane || other.from === v.lane || (v.from !== null && (other.lane === v.from || other.from === v.from))
      if (shares && rear(other) < leadRear) {
        leadRear = rear(other)
        leadSpeed = other.speed
        soft = false
      } else if (
        // Someone held up at a lane that is ending or shut is let in by the first vehicle wholly behind them: one each.
        drivers &&
        other.wants === v.lane &&
        other.speed < LET_IN_SPEED &&
        rear(other) - front(v) < LET_IN_REACH &&
        // Only one that can stop short with room for the other to pull in. Any nearer and it goes
        // on by, so that nobody ever sits waiting at the bumper of the one they are waiting for.
        rear(other) - front(v) - (v.speed * v.speed) / (4 * COMFORT_BRAKING) >= MERGE_GAP + LET_IN_MARGIN &&
        rear(other) < leadRear
      ) {
        leadRear = rear(other)
        leadSpeed = other.speed
        soft = true
      }
    }
    // What a driver behind the truck has taken in (#204). The truck coming into its lane is news to
    // it for a moment; its own move into the truck's lane is not, and nor is a truck it has been behind all along.
    const shipInLane = hull.distance > v.distance && (occupied.includes(v.lane) || (v.from !== null && occupied.includes(v.from)))
    if (human) {
      if (shipInLane && v.shipAhead === false && v.from === null) v.seesAtMs = traffic.elapsedMs + DRIVER_REACTION_S * 1000
      if (!shipInLane) v.seesAtMs = undefined
      v.shipAhead = shipInLane
    } else if (v.shipAhead !== undefined || v.seesAtMs !== undefined || v.cutUp) {
      v.shipAhead = undefined
      v.seesAtMs = undefined
      v.cutUp = false
    }
    const unseen = human && v.seesAtMs !== undefined && traffic.elapsedMs < v.seesAtMs
    let behindShip = false
    if (!v.blind && !unseen && hull.distance > v.distance && rear(hull) < leadRear) {
      const hard = occupied.includes(v.lane) || (v.from !== null && occupied.includes(v.from))
      // Only a vehicle wholly behind the ship makes room for it. One that is
      // already alongside carries on and clears the gap by leaving it; if it
      // waited too, the two would sit side by side for ever.
      // Nor, for a ship held up at the end of its lane, one that could not stop short with room for it
      // to pull in: that one goes on by, so it never ends up standing at the ship's tail with both waiting.
      const short =
        drivers &&
        hull.speed < LET_IN_SPEED &&
        rear(hull) - front(v) - (v.speed * v.speed) / (4 * COMFORT_BRAKING) < STANDSTILL_GAP + LET_IN_MARGIN
      if (hard || (ship.signal === v.lane && front(v) < rear(hull) && !short)) {
        leadRear = rear(hull)
        leadSpeed = hull.speed
        soft = !hard
        behindShip = hard
      }
    }
    // The slip ends where the open road begins: a hauler that has not found a
    // gap by then waits at the end of it.
    if (v.lane === slip || v.from === slip) {
      const end = v.bound === 'exit' ? Infinity : slipEnd(road, v.distance)
      if (v.distance < end && end < leadRear) {
        leadRear = end
        leadSpeed = 0
        soft = false
      }
    }
    // So does a lane where the road narrows: whoever is still in it waits there for a gap.
    // The same where a lane is shut. A vehicle already inside a shut stretch just drives out of it.
    if (v.lane <= slow && laneOpen(road, v.lane, v.distance)) {
      const end = Math.min(
        laneEnd(road, v.lane, v.distance),
        v.from !== null && v.from <= slow && laneOpen(road, v.from, v.distance) ? laneEnd(road, v.from, v.distance) : Infinity,
      )
      if (end < leadRear) {
        leadRear = end
        leadSpeed = 0
        soft = false
      }
    }

    let speed = Math.min(v.speed + kind.accel * dt, wantedSpeed(route, m, v))
    if (waitingFor !== null) {
      // Out of its lane with slower traffic alongside where it belongs: it eases off and drops in
      // behind, the way a driver does, sooner than run on beside them holding up the passing lane.
      let pace = Infinity
      for (const other of live) {
        if (other === v || (other.lane !== waitingFor && other.from !== waitingFor)) continue
        if (front(other) > rear(v) - STANDSTILL_GAP && rear(other) < front(v) + GAP_LOOK) pace = Math.min(pace, other.speed)
      }
      if (pace < Infinity) speed = Math.min(speed, Math.max(MERGE_CRAWL, pace - EASE_OFF, v.speed - COMFORT_BRAKING * dt))
    }
    if (leadRear < Infinity) {
      // Making room means leaving more than the gap the ship needs to move
      // into, or a hauler that stopped exactly on it would leave the ship waiting.
      const room = STANDSTILL_GAP + (soft ? YIELD_ROOM : 0)
      speed = Math.min(speed, safeSpeed(leadRear - front(v) - room, leadSpeed, kind.headway))
    }
    // Behind a truck that can be hit, a driver has a real vehicle's brakes and no more.
    const hardest = human && behindShip ? DRIVER_BRAKING : EMERGENCY_BRAKING
    if (human) {
      // Cut up: still taking it in with too little room, or braking harder than anyone does by choice.
      const room = rear(hull) - front(v) - STANDSTILL_GAP
      const caught = unseen && shipInLane && v.speed > safeSpeed(room, hull.speed, kind.headway)
      const standing = behindShip && speed < v.speed - 1.5 * COMFORT_BRAKING * dt
      // And near: from further back it eases off or goes round, and has nothing to tell the pilot.
      const near = v.speed > hull.speed && room < (v.speed - hull.speed) * CUT_UP_WITHIN_S
      if ((caught || standing) && near) v.cutUpUntilMs = traffic.elapsedMs + CUT_UP_LINGER_MS
      v.cutUp = v.cutUpUntilMs !== undefined && traffic.elapsedMs < v.cutUpUntilMs && v.distance < hull.distance
    }
    speed = Math.max(0, speed, v.speed - (soft ? 2 * COMFORT_BRAKING : hardest) * dt)
    v.braking = speed < v.speed - 1e-6
    v.speed = speed
    v.distance += speed * dt
    if (!soft && leadRear < Infinity && front(v) > leadRear - HARD_GAP && !(traffic.mayTouch && leadRear === rear(hull))) {
      v.distance = leadRear - HARD_GAP - v.length / 2
      v.speed = Math.min(v.speed, leadSpeed)
    }
  }

  // Last resort. If the ship has been carried into something - a long stall,
  // a hand on the controls - that thing is moved on, and whatever it would then
  // touch after it. Counted, because it should not happen on autopilot.
  live.sort((a, b) => a.distance - b.distance)
  for (let i = 0; i < live.length; i++) {
    const v = live[i]
    if (v.distance <= hull.distance || v.wreck) continue
    let floor = -Infinity
    // The lane it is leaving counts for as long as any of it is still over that lane, as the helm judges it.
    const leaving =
      v.from !== null &&
      occupied.includes(v.from) &&
      (!drivers || reachesLane(v, laneCentre(road, v.from), road.laneWidth - HULL_WIDTH / 2 + 2))
    if (!traffic.mayTouch && (occupied.includes(v.lane) || leaving)) floor = front(hull) + HARD_GAP
    for (let j = 0; j < i; j++) {
      const behind = live[j]
      if (behind.distance <= hull.distance) continue
      if (behind.lane === v.lane || behind.from === v.lane || (v.from !== null && behind.lane === v.from)) {
        floor = Math.max(floor, front(behind) + HARD_GAP)
      }
    }
    if (rear(v) < floor - 1e-6) {
      v.distance = floor + v.length / 2
      v.speed = Math.max(v.speed, hull.speed)
      traffic.nudges++
    }
  }
}

/**
 * Whether a vehicle this near may be put back when traffic is laid again round a ship on a keep-left
 * road: one ahead of it, far enough on for the ship to follow without braking hard. The autopilot
 * there stays behind whatever it catches up with, so the hauler it was following has to be there
 * again after a reload, a hidden tab or a second on another page. Left out, as everything this
 * near used to be, every look away would be a way past it (#49).
 */
function followable(ship: ShipBody, rail: Rail, rel: number, road: Road): boolean {
  if (road.rules === 'v7' || rel <= 0) return false
  const speed = roadSpeed(rail.kind, road)
  const gap = rel - (VEHICLE_KINDS[rail.kind].length + (ship.length ?? SHIP_LENGTH)) / 2 - STANDSTILL_GAP
  const closing = Math.max(0, ship.speed - speed)
  return gap >= ship.speed * SHIP_REACTION + (closing * closing) / (2 * COMFORT_BRAKING * (ship.braking ?? 1))
}

/** Brings rails into the simulation and drops what has left the neighbourhood. */
function recycle(route: FlightRoute, traffic: Traffic, ship: ShipBody, resume: boolean): void {
  const m = marks(route)
  const seconds = traffic.elapsedMs / 1000
  const road = traffic.road ?? route.road
  traffic.live = traffic.live.filter((v) => {
    if (v.wreck) return true
    const rail = traffic.rails[v.id - 1]
    const rel = v.distance - ship.distance
    // Up the exit ramp and away to somewhere else.
    if (v.bound === 'exit' && v.slip && v.lane === road.slip && v.distance >= v.slip[1] - 40) {
      rail.live = false
      rail.retired = true
      return false
    }
    if (rel < -TRAFFIC_BEHIND - 100) {
      rail.live = false
      rail.retired = true
      return false
    }
    if (rel > TRAFFIC_AHEAD + 100) {
      rail.live = false
      return false
    }
    return true
  })

  for (let i = 0; i < traffic.rails.length; i++) {
    const rail = traffic.rails[i]
    if (rail.live || rail.retired) continue
    if (rail.bound === 'ramp' && !(resume && traffic.elapsedMs < 1000)) {
      rail.retired = true
      continue
    }
    const at = rail.p0 + rail.v * seconds
    const rel = at - ship.distance
    if (rel < -TRAFFIC_BEHIND || rel > TRAFFIC_AHEAD) continue
    const edge = rel >= TRAFFIC_AHEAD - TRAFFIC_EDGE || rel <= -TRAFFIC_BEHIND + TRAFFIC_EDGE
    if (rail.bound === 'join' && rail.slip) {
      // It comes onto the road at the top of its joining lane and nowhere else, and never beside the ship.
      if (at < rail.slip[0] || at > rail.slip[0] + 150 || Math.abs(rel) < RESUME_CLEAR) {
        if (at > rail.slip[0] + 150) rail.retired = true
        continue
      }
    } else if (resume ? Math.abs(rel) < RESUME_CLEAR && !followable(ship, rail, rel, road) : !edge) continue
    if (rail.fast) {
      // From behind and nowhere else, and only onto road it can go by on. One that cannot is never seen.
      if (rel > -TRAFFIC_BEHIND + TRAFFIC_EDGE) {
        if (rel > 0) rail.retired = true
        continue
      }
      if (ship.clear || !roomToGoBy(route, traffic, ship, road, rail.v)) {
        // One of the few every road is owed drops back and tries again further on, while there is road left.
        if (rail.waits && !ship.clear && ship.distance < marks(route).openEnd - FAST_RUN) rail.p0 -= FAST_WAITS_M
        else rail.retired = true
        continue
      }
    }
    if (traffic.live.length >= MAX_LIVE_VEHICLES) break
    const kind = { ...VEHICLE_KINDS[rail.kind], speed: rail.fast ? rail.v : roadSpeed(rail.kind, road) }
    const room = kind.length + STANDSTILL_GAP + kind.speed * kind.headway
    // On the first roads a vehicle's lane is the one it was laid in. Where width varies it is the lane it keeps to here.
    let lane = !rail.role || rail.role === 'fixed' ? rail.lane : laneFor(road, rail.role, at)
    if (rail.bound === 'exit' && rail.slip && at >= rail.slip[0]) {
      rail.retired = true
      continue
    }
    const taken = (l: number) => traffic.live.some((v) => (v.lane === l || v.from === l) && Math.abs(v.distance - at) < room)
    if (taken(lane)) {
      // A fast one whose lane is taken where it comes in starts in the next one out, if that is clear, and goes round.
      if (!rail.fast || lane + 1 > road.slow || !laneOpenBetween(road, lane + 1, at, at + LANE_LOOK) || taken(lane + 1)) continue
      lane += 1
    }
    const vehicle: LiveVehicle = {
      id: i + 1,
      kind: rail.kind,
      distance: at,
      lateral: laneCentre(road, lane),
      lane,
      role: rail.role,
      slip: rail.slip,
      speed: 0,
      length: kind.length,
      opposing: false,
      braking: false,
      from: null,
      cruise: kind.speed,
      bound: rail.bound,
      home: rail.home,
      ...(rail.fast ? { fast: true } : {}),
    }
    if (road.rules !== 'v7') {
      dress(vehicle, fleetAge(route), `${traffic.seed}:${i}`, rail.model)
      if (rail.convoy !== undefined) vehicle.convoy = rail.convoy
      vehicle.temper = temperOf(traffic.seed, i)
      vehicle.indicating = null
    }
    vehicle.speed = rail.bound === 'ramp' ? 60 : Math.min(rail.v, wantedSpeed(route, m, vehicle))
    if (rail.bound === 'join') vehicle.speed = Math.min(vehicle.speed, 120)
    traffic.live.push(vehicle)
    rail.live = true
  }
}

/** The most ships berthed on the apron at once before the next one bound for the port drives on by. */
const APRON_BERTHS = 2

/**
 * Whether a ship in the slow lane may make for the port's apron: nobody else is on the way there
 * down the slip or still pulling up, and there is a berth left. Otherwise it would reach the apron's
 * entry with no room to pull onto it, and the slip leads nowhere else but through the berth.
 */
function apronFree(live: readonly LiveVehicle[], me: LiveVehicle, slip: number, apron: number): boolean {
  let berthed = 0
  for (const other of live) {
    if (other === me || other.bound !== 'port') continue
    const there = other.lane === apron || other.lane === slip || other.from === slip
    if (!there) continue
    if (other.lane === apron && other.from === null && other.speed < 1) berthed++
    else return false
  }
  return berthed < APRON_BERTHS
}

/** Whether the ship's hull is outside the through lanes on the slow side: pulling over, on the shoulder, or merging back. */
export function offRoad(road: Road, ship: Pick<ShipBody, 'distance' | 'lateral' | 'clear'>): boolean {
  if (ship.clear) return true
  if (sectionAt(road, ship.distance).slip !== 'none') return false
  return (ship.lateral - laneCentre(road, road.slow)) * road.outward > 6
}

/** Clear road left between the slow lane's edge and the side of a vehicle standing on the hard shoulder. */
export const SHOULDER_GAP = 5

/** Lateral of the centre line of a vehicle this wide standing on the hard shoulder: the ship's own, or the other carriageway's. */
export function shoulderCentre(road: Road, distance: number, far = false, width = 18): number {
  const out = road.laneWidth / 2 + SHOULDER_GAP + width / 2
  if (!far) return laneCentre(road, road.slow) + out * road.outward
  return opposingCentre(road, distance, sectionAt(road, distance).lanes - 1) - out * road.outward
}

interface SceneActor {
  kind: VehicleKind
  /** A particular design, or the seed's pick of the kind. */
  model?: VehicleModelId
  /** Where its middle is, in route metres. */
  at: number
  /** Metres it is held above the road: something being winched aboard. */
  lift: number
}

/**
 * The vehicles of a roadside scene, the same each time it is asked. What stands round them (cones,
 * lamps, people) is the drawing's: `sceneProps`.
 */
export function sceneCast(scene: RoadsideScene, seed: number): SceneActor[] {
  const pick = (what: string): number => (hashString(`scene:${seed}:${scene.id}:${what}`) % 1000) / 1000
  // A named design is of its own kind, whatever the fleet it is drawn from.
  const of = (model: VehicleModelId) => ({ kind: VEHICLE_MODELS[model].kind, model })
  switch (scene.kind) {
    case 'stranded':
      // A haulier of one kind or another, with its hazards on.
      return [{ kind: pick('kind') < 0.4 ? 'bulk' : 'freighter', at: scene.start + 110, lift: 0 }]
    case 'recovery':
      // Something small going up the ramp of a recovery truck. Seen from behind: the casualty, then the truck.
      return [
        { ...of(pick('casualty') < 0.5 ? 'van' : 'shuttle'), at: scene.start + 70, lift: 0 },
        { ...of('flatbed'), at: scene.start + 140, lift: 0 },
      ]
    case 'crew':
      return [{ ...of('maintenance-rig'), at: scene.start + 60, lift: 0 }]
    case 'far-works':
      return [
        { ...of('maintenance-rig'), at: scene.start + 80, lift: 0 },
        { ...of('flatbed'), at: scene.start + 330, lift: 0 },
      ]
  }
}

const triangle = (x: number): number => 1 - 2 * Math.abs((((x % 1) + 1) % 1) - 0.5) * 2

/**
 * Oncoming traffic and port tugs. Pure functions of the seed and the time: they
 * are across the median or out beyond the slip, so nothing has to avoid them.
 */
function scenery(route: FlightRoute, traffic: Traffic, ship: ShipBody, out: TrafficVehicle[]): void {
  const seconds = traffic.elapsedMs / 1000
  const from = ship.distance - TRAFFIC_BEHIND
  const to = ship.distance + TRAFFIC_AHEAD
  const chance = traffic.density === 'sparse' ? 0.25 : traffic.density === 'normal' ? 0.45 : 0.7
  const kinds: VehicleKind[][] = [['courier', 'liner'], ['liner', 'freighter'], ['bulk', 'freighter']]
  const road = route.road
  const widest = widestLanes(road)
  // On a keep-left road everything in sight is something in particular, the same each time it is looked at.
  const wear = (v: TrafficVehicle): TrafficVehicle => (road.rules === 'v7' ? v : dress(v, fleetAge(route), `${traffic.seed}:s${v.id}`))
  for (let lane = 0; lane < widest; lane++) {
    // The other carriageway keeps to its own left too: its fastest lane is the one nearest the median.
    const row = widest === 1 ? 2 : Math.round((lane * 2) / (widest - 1))
    for (let pick = 0; pick < 2; pick++) {
      const kind = kinds[row][pick]
      const v = VEHICLE_KINDS[kind].speed
      const first = Math.ceil((from + v * seconds) / OPPOSING_SPACING)
      const last = Math.floor((to + v * seconds) / OPPOSING_SPACING)
      for (let k = first; k <= last; k++) {
        const r = roll(traffic.seed, 20 + lane, k)
        // One roll decides whether a slot is filled and by which of the lane's two kinds.
        if (r >= chance || (r < chance / 2 ? 0 : 1) !== pick) continue
        const distance = k * OPPOSING_SPACING - v * seconds
        if (distance < 0 || distance > route.length) continue
        const section = sectionAt(road, distance)
        // Its lane has to be there, and a tunnel's dividing wall hides it altogether.
        if (lane >= section.lanes || section.tunnel) continue
        out.push(wear({
          // The first roads keep the ids they had; a wider road needs more room than they left.
          id: road.rules === 'v7' ? 100_000 * (lane * 2 + pick + 1) + k : 3_000_000 + 100_000 * (lane * 2 + pick) + k,
          kind,
          distance,
          lateral: opposingCentre(road, distance, lane),
          lane: null,
          speed: -v,
          length: VEHICLE_KINDS[kind].length,
          opposing: true,
          braking: false,
          // Which port's trade it carries is a coin toss that stays tossed.
          home: roll(traffic.seed, 26 + lane, k) < 0.5 ? route.fromId : route.toId,
        }))
      }
    }
  }
  // Traffic on a road that crosses this one, on its own level: over the ship's head or under its keel.
  for (const [nth, crossing] of road.crossings.entries()) {
    if (crossing.distance < from - crossing.width || crossing.distance > to + crossing.width) continue
    for (let lane = 0; lane < crossing.lanes; lane++) {
      const way = lane < crossing.lanes / 2 ? 1 : -1
      const kind: VehicleKind = lane === 0 || lane === crossing.lanes - 1 ? 'freighter' : 'liner'
      const v = VEHICLE_KINDS[kind].speed
      const along = crossing.distance + (lane - (crossing.lanes - 1) / 2) * road.laneWidth
      const first = Math.ceil((-CROSSING_REACH + v * seconds) / CROSSING_SPACING)
      const last = Math.floor((CROSSING_REACH + v * seconds) / CROSSING_SPACING)
      for (let k = first; k <= last; k++) {
        if (roll(traffic.seed, 40 + lane, k) >= chance) continue
        out.push(wear({
          id: 800_000 + 10_000_000 * nth + lane * 10_000 + (((k % 10_000) + 10_000) % 10_000),
          kind,
          distance: along,
          lateral: way * (k * CROSSING_SPACING - v * seconds),
          lane: null,
          speed: 0,
          across: way * -v,
          length: VEHICLE_KINDS[kind].length,
          opposing: false,
          braking: false,
          home: roll(traffic.seed, 46 + lane, k) < 0.5 ? route.fromId : route.toId,
          level: crossing.level,
          height: crossing.height,
        }))
      }
    }
  }
  // Whatever stands at the head of a shut lane: an arrow truck, the broken-down vehicle, whoever is attending.
  if (traffic.conditions) {
    const all = traffic.conditions.events
    eventsNow(all, traffic.elapsedMs, ship.distance).forEach((event, place) => {
      if (event.start > to || event.end < from || event.attended) return
      // From the works edition a vehicle keeps its number when another event is cleared away.
      const nth = event.holds ? all.indexOf(event) : place
      const crew: VehicleModelId[] =
        event.kind === 'incident' ? ['patrol-cruiser', 'rescue-tender'] : event.kind === 'breakdown' ? [] : ['maintenance-rig']
      shutLanes(road, event).forEach((lane, row) => {
        const standing: (VehicleModelId | null)[] = event.kind === 'breakdown' ? [null] : crew
        let at = event.start + 30
        standing.forEach((model, i) => {
          const parked = dress(
            {
              id: 700_000 + nth * 100 + row * 10 + i,
              kind: model ? VEHICLE_MODELS[model].kind : 'freighter',
              distance: at,
              lateral: laneCentre(road, lane),
              lane,
              speed: 0,
              length: 0,
              opposing: false,
              braking: false,
              home: at < route.length / 2 ? route.fromId : route.toId,
              parked: true,
              event: event.id,
              level: sectionAt(road, at).level,
              height: heightAt(road, at),
            } as TrafficVehicle,
            fleetAge(route),
            `${traffic.seed}:e${event.id}:${row}:${i}`,
            model ?? undefined,
          )
          parked.distance = at + parked.length / 2
          at += parked.length + 20
          out.push(parked)
        })
      })
    })
  }
  // Whoever is beside the road and in nobody's way (#158): on the hard shoulder, or on the other carriageway's.
  if (traffic.conditions && traffic.conditions.scenes.length > 0) {
    const { scenes, events } = traffic.conditions
    const standing = scenesStanding(scenes, events, { distance: ship.distance, offRoad: offRoad(road, ship) }, (traffic.scenesGone ??= new Set()))
    for (const scene of standing) {
      if (scene.start > to || scene.end < from) continue
      const nth = scenes.indexOf(scene)
      sceneCast(scene, traffic.seed).forEach(({ kind, model, at, lift }, i) => {
        const far = scene.side === 'far'
        const parked = dress(
          {
            // A range of its own: 800,000 and up are the vehicles on a crossing road.
            id: 750_000 + nth * 10 + i,
            kind,
            distance: at,
            lateral: shoulderCentre(road, at, far),
            lane: null,
            speed: 0,
            length: 0,
            opposing: far,
            braking: false,
            home: at < route.length / 2 ? route.fromId : route.toId,
            parked: true,
            event: scene.id,
            level: sectionAt(road, at).level,
            height: heightAt(road, at) + lift,
          } as TrafficVehicle,
          fleetAge(route),
          `${traffic.seed}:r${scene.id}:${i}`,
          model,
        )
        // Close in beside the lane, whatever its width: there is not much shoulder.
        parked.lateral = shoulderCentre(road, at, far, parked.width)
        if (parked.units) parked.units = unitsOf(VEHICLE_MODELS[parked.model!], parked.lateral)
        out.push(parked)
      })
    }
  }
  // Tugs work a patch beside each port, out beyond the slip.
  const ports = [0, route.length]
  const worlds = [route.fromId, route.toId]
  for (let port = 0; port < 2; port++) {
    const profile = portProfile(worlds[port])
    // A port's own number of tugs, one fewer on a sparse day and one more on a busy one. A port without tugs has none.
    const extra = traffic.density === 'sparse' ? -1 : traffic.density === 'normal' ? 0 : 1
    const count = profile.tugs === 0 ? 0 : Math.max(1, profile.tugs + extra)
    for (let i = 0; i < count; i++) {
      const home = ports[port] + (port === 0 ? 150 : -900) + i * 260 + roll(traffic.seed, 30 + port, i) * 120
      const period = (16 + roll(traffic.seed, 32 + port, i) * 10) / profile.tugPace
      const phase = seconds / period + roll(traffic.seed, 34 + port, i)
      const distance = home + 140 * triangle(phase)
      if (distance < from || distance > to) continue
      out.push(wear({
        id: 900_000 + port * 100 + i,
        kind: 'tug',
        distance,
        lateral: laneCentre(road, road.apron) + (60 + 30 * i) * road.outward,
        lane: null,
        speed: ((((phase % 1) + 1) % 1) < 0.5 ? 1 : -1) * ((140 * 4) / period),
        length: VEHICLE_KINDS.tug.length,
        opposing: false,
        braking: false,
        home: worlds[port],
      }))
    }
  }
}

function publish(route: FlightRoute, traffic: Traffic, ship: ShipBody): void {
  const out: TrafficVehicle[] = traffic.live.slice()
  // On a road with levels, everything on it rides at the road's own height where it is.
  if (route.road.rules !== 'v7') {
    for (const v of traffic.live) {
      v.level = sectionAt(route.road, v.distance).level
      v.height = heightAt(route.road, v.distance)
    }
  }
  scenery(route, traffic, ship, out)
  if (traffic.crash) out.push(...crewAt(route, traffic.road ?? route.road, traffic.crash))
  traffic.vehicles = out
  traffic.ship = ship
}

const bodyOf = (
  readout: FlightReadout,
  signal: number | null,
  clear = false,
  hull?: { length: number; width: number },
): ShipBody => ({
  distance: readout.distance,
  speed: readout.speed,
  lane: readout.lane,
  lateral: readout.lateral,
  signal,
  clear,
  ...(hull ? { length: hull.length, width: hull.width } : {}),
  braking: readout.handling?.braking,
})

/**
 * The neighbourhood round a ship, built from nothing: at launch, on a reload,
 * and after any gap too long to have been watched. Nothing is placed within
 * RESUME_CLEAR of the ship, in any lane, but what a ship on a keep-left road can follow: see `followable`.
 */
export function createTraffic(
  route: FlightRoute,
  seed: number,
  readout: FlightReadout,
  options: TrafficOptions = {},
): Traffic {
  const density = options.density ?? densityFor(seed)
  const ship = bodyOf(readout, null, false, options.hull)
  const conditions = route.road.rules === 'v7' ? undefined : routeConditions(route, seed, options.conditions)
  const traffic: Traffic = {
    seed,
    density,
    elapsedMs: readout.elapsedMs,
    ship,
    vehicles: [],
    nudges: 0,
    live: [],
    rails: layRails(route, seed, density, options, conditions),
    lagMs: 0,
    road: route.road,
    conditions,
  }
  roadNow(route, traffic)
  recycle(route, traffic, ship, true)
  publish(route, traffic, ship)
  return traffic
}

/**
 * Moves traffic on to where the ship is now. Changes `traffic` in place and
 * returns it, or returns a rebuilt one after a gap. Work is bounded: at most
 * MAX_LIVE_VEHICLES vehicles for at most TRAFFIC_GAP_MS / TRAFFIC_STEP_MS steps.
 */
export function followTraffic(
  route: FlightRoute,
  traffic: Traffic,
  readout: FlightReadout,
  signal: number | null = null,
  options: TrafficOptions = {},
  hullClear = false,
): Traffic {
  const gap = readout.elapsedMs - traffic.elapsedMs
  if (gap < 0 || gap > TRAFFIC_GAP_MS) return createTraffic(route, traffic.seed, readout, options)
  const now = bodyOf(readout, signal, hullClear, traffic.ship.length ? { length: traffic.ship.length, width: traffic.ship.width ?? HULL_WIDTH } : undefined)
  if (gap === 0) {
    traffic.ship = now
    return traffic
  }
  const was = traffic.ship
  const steps = Math.ceil(gap / TRAFFIC_STEP_MS)
  for (let i = 1; i <= steps; i++) {
    const part = i / steps
    const ship: ShipBody = {
      ...now,
      distance: was.distance + (now.distance - was.distance) * part,
      lateral: was.lateral + (now.lateral - was.lateral) * part,
    }
    traffic.elapsedMs += gap / steps
    moveTraffic(route, traffic, ship, gap / steps / 1000)
    recycle(route, traffic, ship, false)
  }
  traffic.elapsedMs = readout.elapsedMs
  traffic.lagMs = gap
  publish(route, traffic, now)
  return traffic
}

/**
 * What the autopilot asks of the ship this moment: a lane, a ceiling on speed
 * that keeps it clear of whatever is ahead, and a legal cruise speed that wins
 * back time lost behind traffic. `signal` is a lane it wants and cannot yet
 * have; hand it to followTraffic so traffic there makes room.
 *
 * It never asks for more than the cruise limit, so it cannot earn a fine.
 */
/**
 * Whether a quicker ship on a keep-left road may be out passing here (#178). Never where a lane is
 * shut or lost, at a junction, in a queue, at a patrol check, or with its own stop coming up: there
 * it keeps left behind whatever is in front, as the standard ship does everywhere. It looks far
 * enough ahead that a pass begun before any of them is over by the time it gets there.
 */
function clearToPass(
  road: Road,
  readout: FlightReadout,
  patrols: readonly Patrol[],
  ahead: (lane: number) => { gap: number; speed: number } | null,
  look: number,
): boolean {
  const starting = look > NO_PASS_NEAR
  const from = readout.distance - NO_PASS_BEHIND
  const to = readout.distance + look
  const here = sectionAt(road, readout.distance).lanes
  for (const s of road.sections) {
    if (s.end <= from || s.start >= to) continue
    if (s.shut || s.lanes < here || s.feature === 'narrowing' || s.feature === 'interchange') return false
  }
  for (const patrol of patrols) {
    // Back on the left before the patrol is announced; inside its range, at once.
    if (patrol.to > from && patrol.from - (starting ? PATROL_NOTICE : 0) < to) return false
  }
  const roadside = readout.roadside
  if (roadside?.warning || roadside?.offence || (starting && roadside?.patrolAhead)) return false
  if (roadside?.exit?.requested && roadside.exit.distanceAhead < NO_PASS_BEFORE_STOP - NO_PASS_LOOK + look) return false
  // A queue: something crawling in its own lane or the one beside it.
  for (const lane of [readout.lane, readout.lane - 1, readout.lane + 1]) {
    const lead = ahead(lane)
    if (lead && lead.speed < QUEUE_SPEED && lead.gap < look) return false
  }
  return true
}

export function autopilot(
  route: FlightRoute,
  traffic: Traffic,
  readout: FlightReadout,
): { input: FlightInput; signal: number | null } {
  if (readout.docked) return { input: {}, signal: null }
  const m = marks(route)
  const ship = { ...traffic.ship, ...bodyOf(readout, null), length: traffic.ship.length, width: traffic.ship.width }
  const lane = readout.lane
  const road = traffic.road ?? route.road
  const { slow, slip } = road
  const settled = Math.abs(readout.lateral - laneCentre(road, lane)) < 1
  const reaction = SHIP_REACTION + Math.min(250, traffic.lagMs) / 1000
  const braking = COMFORT_BRAKING * (ship.braking ?? 1)
  const toApproach = m.approachStart - readout.distance

  // On a keep-left road the autopilot keeps left behind whatever is there and lets the timetable go (#49).
  // It moves out only where its lane is shut or ends, and comes back as soon as it can. On the first
  // roads it still passes and makes up time.
  const steady = road.rules !== 'v7'
  const cruiseSpeed =
    !steady && readout.delayMs > 200 ? Math.min(CRUISE_LIMIT, CRUISE_SPEED * (1 + readout.delayMs / CATCH_UP_MS)) : undefined
  const free = cruiseSpeed ?? cruiseOf(route)
  // A ship whose engine cruises faster than the standard one passes what would hold it well below
  // that speed (#145), and comes back to the left as the rules of the road ask. The standard ship
  // cruises less than `KEEP_LEFT_PASS_MARGIN` above everything here, so for it nothing changes.
  const quick = steady && free > CRUISE_SPEED
  const passMargin = quick ? KEEP_LEFT_PASS_MARGIN : PASS_MARGIN

  // The nearest vehicle ahead in a lane, and how much clear road there is to it.
  const ahead = (inLane: number): { gap: number; speed: number } | null => {
    let best: LiveVehicle | null = null
    for (const v of traffic.live) {
      if (v.distance < ship.distance || (v.lane !== inLane && v.from !== inLane)) continue
      if (!best || v.distance < best.distance) best = v
    }
    return best ? { gap: rear(best) - front(shipHull(ship)), speed: best.speed } : null
  }
  const slowAhead = (inLane: number): boolean => {
    const lead = ahead(inLane)
    return !!lead && lead.speed <= free - passMargin && lead.gap < Math.max(300, (free - lead.speed) * PASS_SECONDS)
  }

  // Where the road wants the ship: the slip at a port, the cruising lane between.
  // Where the road narrows ahead, the cruising lane is the one it will be then.
  const phase = readout.phase
  // Counted from the outermost through lane that is open: where roadworks have the slow lane, the one inside it.
  const cruiseLane = (distance: number): number => {
    const outer = slow - (sectionAt(road, distance).shut?.[0] ?? 0)
    return !steady && openLanes(road, distance) >= 2 ? outer - 1 : outer
  }
  const lookTo = Math.min(m.approachStart - 1, readout.distance + NARROWING_LOOK)
  const cruising =
    lookTo <= readout.distance
      ? cruiseLane(readout.distance)
      : steadyLane(road, Math.max(cruiseLane(readout.distance), cruiseLane(lookTo)), readout.distance, lookTo)
  // The fastest lane that stays open for the length of a pass.
  const fastest = fastLaneBetween(road, readout.distance, Math.min(route.length, readout.distance + NARROWING_LOOK))
  // A quicker truck starts no pass with something ahead it may not pass at, and from then on comes
  // back in at the first gap; nearer still, coming back is something the road demands.
  const clear = (look: number): boolean => clearToPass(road, readout, (traffic.patrols ??= placePatrols(route, traffic.seed)), ahead, look)
  const mayStart = !quick || clear(NO_PASS_LOOK)
  const passing = (!steady || (quick && (mayStart || clear(NO_PASS_NEAR)))) && phase === 'cruise' && toApproach > EXIT_PREP
  const base =
    phase === 'departure' || phase === 'approach' || phase === 'docking' ? slip : toApproach < 400 ? slow : cruising
  let want = lane
  let required = false
  if (settled) {
    if (lane > base) {
      want = lane - 1
      // Off the slip, and out of a lane that is shut ahead: neither can wait.
      required = lane === slip || laneEnd(road, lane, readout.distance) < readout.distance + NARROWING_LOOK
    } else if (lane < base && !(passing && base === cruising && lane >= fastest)) {
      // Out of a lane the road is taking away, or across to the slip for the port.
      want = lane + 1
      required = true
    } else if (lane < base) {
      // Out passing. On past the next slow one if there is a lane for it, else back once the pass is done.
      if (mayStart && slowAhead(lane) && lane - 1 >= fastest) want = lane - 1
      else if (!mayStart || !slowAhead(lane + 1)) want = lane + 1
    } else if (passing && mayStart && base === cruising && lane - 1 >= fastest && slowAhead(lane)) {
      want = lane - 1
    }
  }
  // Whatever else it had in mind, a ship in a lane that is about to end or is shut ahead gets out of it.
  if (settled && want === lane && lane <= slow && laneOpen(road, lane, readout.distance)) {
    const end = laneEnd(road, lane, readout.distance)
    if (end < readout.distance + NARROWING_LOOK) {
      const other = steadyLane(road, lane, readout.distance, Math.min(route.length, end + 1))
      if (other !== lane) {
        want = lane + Math.sign(other - lane)
        required = true
      }
    }
  }
  // The slip can only be joined beside the destination port.
  if (want === slip && lane !== slip && readout.distance < m.approachStart) want = lane
  // A stop, a pull-over or the way back from one steers the ship itself and takes only a ceiling
  // from here. So the ceiling is for the lane the ship is in, not one the autopilot would rather
  // have: merging back from a stop on the first roads it used to look at the cruising lane, and ran
  // up behind whoever was in the outer one.
  if (readout.roadside?.owned === true) want = lane

  let go = lane
  let signal: number | null = null
  if (want !== lane) {
    if (canEnter(traffic, ship, null, want)) go = want
    // Only a change the road demands is signalled. A pass is a courtesy the
    // other way: the ship waits for the courier to go by, not the courier for it.
    else if (required) signal = want
  }

  // Stay clear of whatever is ahead in every lane the hull is in or entering,
  // and, when a change of lane cannot wait, of what is ahead in that lane too.
  let cap = Infinity
  const lanes = shipLanes({ ...ship, lane: go }, road)
  const occupiedNow = [...lanes]
  if (signal !== null && required && !lanes.includes(signal)) lanes.push(signal)
  for (const inLane of lanes) {
    const lead = ahead(inLane)
    // For a lane it is still waiting to enter it aims a little further back than the least that would do,
    // or it would settle exactly on the limit and never be let in.
    const spare = inLane === signal && !occupiedNow.includes(inLane) ? ENTRY_SPARE : 0
    if (lead) cap = Math.min(cap, safeSpeed(lead.gap - STANDSTILL_GAP - spare, lead.speed, reaction, braking))
  }
  // The slip runs out where the open road begins.
  if (lane === slip && go === slip && readout.distance < m.cruiseStart) {
    const run = m.cruiseStart - front(shipHull(ship)) - STANDSTILL_GAP
    cap = Math.min(cap, safeSpeed(run, 0, reaction, 2 * braking))
  }
  // So does a lane where the road narrows or is shut, for a ship that has not yet found its gap.
  // A ship handed back inside a shut stretch simply drives out of it.
  if (go <= slow && laneOpen(road, go, readout.distance)) {
    const end = laneEnd(road, go, readout.distance)
    if (end < Infinity) {
      cap = Math.min(cap, safeSpeed(end - front(shipHull(ship)) - STANDSTILL_GAP, 0, reaction, 2 * COMFORT_BRAKING))
    }
  }

  const input: FlightInput = { lane: go }
  if (cruiseSpeed !== undefined) input.cruiseSpeed = cruiseSpeed
  if (cap < CRUISE_LIMIT * 1.5) input.speedCap = cap
  return { input, signal }
}

/**
 * Traffic and autopilot for one flight, for whatever drives the frames. Each
 * frame: take `input()`, move the ship with it, then `follow()` the result.
 *
 * It holds nothing worth saving. Throw it away and make another at any time.
 */
export class HighwayDirector {
  traffic: Traffic | null = null
  private signal: number | null = null
  private last: FlightReadout | null = null

  /** The hour, the demand and what is in the way: the same before the first frame as after a reload. */
  readonly conditions: RouteConditions

  constructor(
    readonly route: FlightRoute,
    readonly seed: number,
    readonly options: TrafficOptions = {},
  ) {
    this.conditions = routeConditions(route, seed, options.conditions)
  }

  /** What the autopilot asks for now. Empty until `follow` has been called once. */
  input(): FlightInput {
    if (!this.traffic || !this.last) return {}
    const asked = autopilot(this.route, this.traffic, this.last)
    this.signal = asked.signal
    return asked.input
  }

  /**
   * Brings traffic up to the ship's new position and returns everything to draw.
   *
   * `ask` is for whoever else is steering. `yieldLane` is a lane the ship must
   * get into - a pilot's choice, a pull-over, the way back from one - and
   * traffic behind it there drops back to make room; left out, the autopilot's
   * own request stands. `hullClear` says the ship is off the road and traffic
   * may pass where it was.
   */
  follow(
    readout: FlightReadout,
    ask: { yieldLane?: number | null; hullClear?: boolean; manual?: boolean; mayTouch?: boolean; crash?: CrashScene } = {},
  ): TrafficVehicle[] {
    const signal = ask.yieldLane === undefined ? this.signal : ask.yieldLane
    if (this.traffic && ask.crash) attendCrash(this.route, this.traffic, ask.crash)
    if (this.traffic) {
      this.traffic.manual = ask.manual === true
      this.traffic.mayTouch = ask.mayTouch === true
    }
    this.traffic = this.traffic
      ? followTraffic(this.route, this.traffic, readout, signal, this.options, ask.hullClear === true)
      : createTraffic(this.route, this.seed, readout, this.options)
    if (ask.crash && !this.traffic.crash) {
      // Put together again after a gap: the crash goes back where it was.
      attendCrash(this.route, this.traffic, ask.crash)
      roadNow(this.route, this.traffic)
      publish(this.route, this.traffic, this.traffic.ship)
    }
    this.traffic.manual = ask.manual === true
    this.traffic.mayTouch = ask.mayTouch === true
    this.last = readout
    return this.traffic.vehicles
  }
}
