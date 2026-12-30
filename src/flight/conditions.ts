import { PLANET_MAP } from '../data/gameData'
import type { PlanetType } from '../types/game'
import { hashString } from '../utils/hash'
import type { FlightReadout } from './progress'
import { placeCameras } from './enforcement'
import { placePatrols } from './patrol'
import { crossingAt, sectionAt, type LaneClosure, type Road } from './road'
import { CRUISE_SPEED } from './constants'
import { cruiseOf, editionOf, standardMsAtDistance, type FlightRoute } from './route'

/**
 * What a road is like on the day (#46): the hour, how much traffic that hour
 * brings, and whatever is in the way.
 *
 * All of it comes from the journey seed and the road, so it is the same before
 * booking, in flight, after a reload and in either view. Nothing here is saved
 * and nothing here reads a clock: the hour moves with the flight's own time.
 */

// --- The hour -----------------------------------------------------------------

export type DayPeriod = 'night' | 'morning-peak' | 'day' | 'evening-peak' | 'evening'

/** Local hours that pass for each minute of flight. A ten-minute crossing sees five hours of the day. */
export const HOURS_PER_FLIGHT_MINUTE = 0.5

/** The local hour a journey leaves at, 0 up to 24, in quarter hours. The seed's own, so a reload cannot change it. */
export function departureHour(seed: number): number {
  return (hashString(`hour:${seed}`) % 96) / 4
}

/** The local hour once a flight has run for `elapsedMs`. */
export function localHour(seed: number, elapsedMs = 0): number {
  return (departureHour(seed) + (Math.max(0, elapsedMs) / 60_000) * HOURS_PER_FLIGHT_MINUTE) % 24
}

export function periodAt(hour: number): DayPeriod {
  if (hour < 5.5 || hour >= 22) return 'night'
  if (hour >= 7 && hour < 9.5) return 'morning-peak'
  if (hour >= 16.5 && hour < 19) return 'evening-peak'
  if (hour >= 19) return 'evening'
  return 'day'
}

/** Traffic through the day against an ordinary midday: [hour, share], joined by straight lines. */
const DAY_PROFILE: readonly [number, number][] = [
  [0, 0.3],
  [4.5, 0.25],
  [6, 0.7],
  [7.5, 1.55],
  [9, 1.45],
  [10.5, 1],
  [15.5, 1],
  [17, 1.5],
  [18.5, 1.4],
  [20, 0.8],
  [22, 0.5],
  [24, 0.3],
]

function dayShare(hour: number): number {
  const h = ((hour % 24) + 24) % 24
  for (let i = 1; i < DAY_PROFILE.length; i++) {
    const [h1, s1] = DAY_PROFILE[i]
    if (h <= h1) {
      const [h0, s0] = DAY_PROFILE[i - 1]
      return s0 + ((s1 - s0) * (h - h0)) / (h1 - h0)
    }
  }
  return DAY_PROFILE[0][1]
}

// --- Demand ---------------------------------------------------------------------

/** How much a world's trade puts on the road, and how much of it keeps office hours. */
const ECONOMY: Record<PlanetType, { activity: number; commuting: number }> = {
  technological: { activity: 1.15, commuting: 1 },
  wealthy: { activity: 1.05, commuting: 0.8 },
  industrial: { activity: 1.1, commuting: 0.5 },
  mining: { activity: 1, commuting: 0.3 },
  agricultural: { activity: 0.9, commuting: 0.4 },
  frontier: { activity: 0.7, commuting: 0.2 },
} as Record<PlanetType, { activity: number; commuting: number }>

const EVERYWHERE = { activity: 1, commuting: 0.5 }

/**
 * Traffic near a world at an hour, against an ordinary world at midday (1).
 * A big world is busier; one that keeps office hours has sharper peaks and
 * emptier nights, where a mine works the clock round.
 */
export function worldDemand(worldId: string, hour: number, lanes = 2): number {
  const world = PLANET_MAP[worldId]
  const economy = (world && ECONOMY[world.type]) || EVERYWHERE
  // 350 thousand to 11 million people: 0.75 to 1.25.
  const people = world ? Math.min(1.25, Math.max(0.75, 0.75 + (Math.log10(world.population) - 5.5) / 3)) : 1
  // A trunk road draws traffic from further off than a frontier track does.
  const roadType = lanes >= 4 ? 1.1 : lanes <= 1 ? 0.8 : 1
  const share = 1 + (dayShare(hour) - 1) * (0.4 + 0.6 * economy.commuting)
  return people * economy.activity * roadType * share
}

/**
 * Demand at a place on a journey's road, at the hour a ship on the timetable
 * gets there. Each half of the road answers to the port it is nearer.
 */
export function demandAt(route: FlightRoute, seed: number, distance: number, hour?: number): number {
  const at = Math.min(route.length, Math.max(0, distance))
  const near = at < route.length / 2 ? route.fromId : route.toId
  const when = hour ?? localHour(seed, standardMsAtDistance(route, at))
  return worldDemand(near, when, sectionAt(route.road, at).lanes)
}

/** How demand moves a stretch of road against the journey's own level of traffic: a step quieter, as it is, or a step busier. */
export const demandStep = (demand: number): -1 | 0 | 1 => (demand < 0.62 ? -1 : demand > 1.3 ? 1 : 0)

// --- What is in the way ---------------------------------------------------------

export type RoadEventKind = 'roadworks' | 'breakdown' | 'incident' | 'closure' | 'congestion'

export interface RoadEvent {
  id: string
  kind: RoadEventKind
  /** The stretch it takes up, in route metres. */
  start: number
  end: number
  /** Through lanes shut there, counted in from the slow side and from the fast side. Congestion shuts none. */
  shut: [number, number]
  /** Where the first warning board stands: lanes merge between here and `start`. */
  warnAt: number
  /** Flight time at which it is cleared away by itself; null for congestion, which shuts nothing. Never before a ship on the timetable has passed it. */
  clearsAtMs: number | null
  /**
   * True from the works edition on: it is not cleared away beside a ship that is a little late. Past
   * its time it stays for up to `HELD_MS` more, until the ship is `HELD_PAST` beyond its end. See `eventsNow`.
   */
  holds?: true
  /** What it usually costs a ship on the timetable, in seconds. */
  delayS: number
  /** For a board or a radio line. */
  label: string
  /** Whoever attends it is put on the road by somebody else: the player's own collision. */
  attended?: boolean
}

/** Fixtures say exactly what they want; a journey leaves both to its seed. */
export interface ConditionOptions {
  /** The local hour to leave at, in place of the seed's. */
  hour?: number
  /** The events on the road, in place of the seed's. Each is fitted to the road like any other. */
  events?: readonly EventRequest[]
  /** The scenes beside the road, in place of the seed's. Fixtures that ask for events get none unless they ask. */
  scenes?: readonly SceneRequest[]
}

export interface SceneRequest {
  kind: SceneKind
  at: number
}

export interface EventRequest {
  kind: RoadEventKind
  /** Where it starts, in route metres. Moved along to the nearest stretch that can take it. */
  at: number
  length?: number
}

const EVENT_LENGTH: Record<RoadEventKind, number> = {
  roadworks: 1500,
  breakdown: 300,
  incident: 700,
  closure: 1200,
  congestion: 2500,
}

/** How often a journey meets each, in a hundred, on an ordinary day. Congestion keeps peak hours. */
const EVENT_ODDS: Record<RoadEventKind, number> = {
  roadworks: 10,
  breakdown: 9,
  incident: 6,
  closure: 4,
  congestion: 0,
}

const EVENT_LABEL: Record<RoadEventKind, string> = {
  roadworks: 'Roadworks',
  breakdown: 'Broken-down vehicle',
  incident: 'Incident',
  closure: 'Lanes closed',
  congestion: 'Congestion',
}

/** The furthest ahead of a closure its first board stands. */
export const EVENT_WARNING = 1500
/**
 * How long after a ship on the timetable has passed is each cleared away. Everything that shuts a
 * lane ends, so a pilot who stops behind one and does nothing is held up, never stranded.
 */
const CLEAR_AFTER_MS: Record<Exclude<RoadEventKind, 'congestion'>, number> = {
  breakdown: 45_000,
  incident: 45_000,
  roadworks: 90_000,
  closure: 90_000,
}
/**
 * What following slower traffic in the left lane adds to the open road's share of the timetable,
 * usually and at worst. Measured over 216 autopilot journeys at the keep-left traffic speeds
 * (`KEEP_LEFT_SPEED`): median 0.14, 0.35 at most.
 */
/** The slowest thing on a keep-left road, in m/s: a bulk hauler. See `KEEP_LEFT_SPEED`. */
export const SLOWEST_HAULER = 205
const FOLLOWING_USUALLY = 0.14
const FOLLOWING_AT_WORST = 0.4
/**
 * The edition of road (`ROAD_EDITION`) at which a journey first meets what #158 put on it: more
 * lanes-shut events, the scenes beside the road, and port traffic that keeps out of a full apron.
 */
export const WORKS_EDITION = 3
/**
 * The edition at which short roads get their share (#166). An event that finds no room at its full
 * length is made shorter until it fits, and may stand just before the road widens; a scene of a kind
 * that fits nowhere near its place becomes one that does, and works beside the other carriageway may
 * stand nearer the port. Every clearance of an exit, a station, a tunnel and a port is as it was.
 */
export const SHORT_EDITION = 4
/** A short road has less open road than this, in metres: the two shortest lengths of road there are, 5.5 km and 12.7 km of it. */
const SHORT_ROAD = 20_000
/** Of the journeys on a short road that draw an event, how many in a hundred get it. */
const SHORT_SHARE = 50
/** The least an event is shortened to, in metres: still a coned-off stretch with something standing in it. */
const SHORTEST_EVENT: Record<RoadEventKind, number> = { roadworks: 400, breakdown: 200, incident: 300, closure: 400, congestion: 2000 }

/** No more than this many things in the way on one journey of the first edition. */
const MOST_EVENTS = 2
/**
 * From its own edition (#158, `WORKS_EDITION`) a journey first draws how many lanes-shut events it meets, then what
 * each is. In a hundred journeys: none, one, two, three. Not every one drawn finds room on a short
 * road, so about half of all journeys meet at least one (measured: see docs/chill-trader.md).
 */
const SHUT_COUNT_ODDS = [30, 42, 20, 8] as const
/** What each is, in a hundred. */
const SHUT_KIND_ODDS: readonly [RoadEventKind, number][] = [
  ['roadworks', 40],
  ['breakdown', 34],
  ['incident', 16],
  ['closure', 10],
]
/** Never more than this many lanes-shut events on one journey that the seed draws. */
export const MOST_SHUT_EVENTS = 3
/** How far short of the end of the open road an event of the works edition has to end: the room a ship needs to pull off and merge back (2,200 m), and 1,000 m to do it in. */
const LAST_PULL_OFF = 3200
/**
 * Room kept between an event and a service exit, so no exit is ever shut by one: an event ends before
 * a ship starts lining up for the exit, and its first board stands beyond the berth and the way back out.
 */
const EXIT_BEFORE = 4000
const EXIT_AFTER = 2400

const roll = (seed: number, what: string): number => (hashString(`cond:${seed}:${what}`) % 100_000) / 100_000

/** The lanes an event shuts on a road this wide. Always leaves one open; nothing at all where there is only one. */
function shutFor(kind: RoadEventKind, lanes: number): [number, number] | null {
  if (kind === 'congestion') return [0, 0]
  if (lanes < 2) return null
  if (kind === 'incident') return [0, 1]
  if (kind === 'closure') return lanes >= 4 ? [2, 0] : lanes === 3 ? [0, 1] : [1, 0]
  return [1, 0]
}

/** What it costs a ship that would have cruised through: the stretch at the pace of what it is stuck behind. */
function costOf(kind: RoadEventKind, length: number, lanes: number, shut: [number, number]): number {
  if (kind === 'congestion') return Math.round(length / 500)
  const open = lanes - shut[0] - shut[1]
  // One lane left: everyone is behind the slowest, after a queue to get in. Two or more: a merge and on.
  return Math.round(open <= 1 ? length / 150 - length / 240 + 8 : 2)
}

/** Fits an event to the road: on plain open road with a shoulder, clear of the ports and of every exit. */
function place(route: FlightRoute, kind: RoadEventKind, at: number, length: number, taken: readonly RoadEvent[]): RoadEvent | null {
  const open = route.profile[2]
  const from = open.startDistance + EVENT_WARNING + 300
  // From the works edition nothing shuts a lane on the last stretch a ship can still pull off the road
  // in: one that runs dry short of works glides on past them, and must still find a shoulder to stop on,
  // as the fuel warning says it will.
  const to = open.endDistance - (editionOf(route) >= WORKS_EDITION ? LAST_PULL_OFF : 1500)
  const plain = (d: number): boolean => {
    const s = sectionAt(route.road, d)
    return s.slip === 'none' && !s.tunnel && s.height[0] === s.height[1] && s.shoulder
  }
  // `wider`: beyond the far end the road may gain a lane. It may never lose one there.
  const fits = (start: number, length: number, wider = false): [number, number] | null => {
    const end = start + length
    if (start < from || end > to) return null
    const lanes = sectionAt(route.road, start).lanes
    // One width and one kind of road from the first board to well past the far end, so nobody
    // leaving a shut lane is at once asked to leave the next one.
    for (let d = start - EVENT_WARNING; d <= end + EVENT_WARNING; d += 100) {
      const s = sectionAt(route.road, d)
      if (!plain(d) || s.feature === 'narrowing') return null
      if (wider && d > end + 100 ? s.lanes < lanes : s.lanes !== lanes || s.feature === 'widening') return null
    }
    if (route.exits.some((exit) => end > exit.distance - EXIT_BEFORE && start - EVENT_WARNING < exit.distance + EXIT_AFTER)) return null
    if (taken.some((other) => end + 2000 > other.warnAt && start - EVENT_WARNING < other.end + 2000)) return null
    return shutFor(kind, lanes)
  }
  let found: { start: number; length: number; shut: [number, number] } | null = null
  for (let step = 0; step < 80 && !found; step++) {
    const start = at + Math.ceil(step / 2) * 300 * (step % 2 ? 1 : -1)
    const shut = fits(start, length)
    if (shut) found = { start, length, shut }
  }
  if (!found && kind !== 'congestion' && editionOf(route) >= SHORT_EDITION && open.endDistance - open.startDistance < SHORT_ROAD) {
    // A short road: no room for it as drawn. Shorter, then, and anywhere it fits, nearest to where it was wanted.
    const least = Math.min(length, SHORTEST_EVENT[kind])
    for (let shorter = length; !found; shorter = Math.max(least, shorter * 0.75)) {
      for (let start = from; start + shorter <= to; start += 20) {
        if (found && Math.abs(start - at) >= Math.abs(found.start - at)) continue
        const shut = fits(start, shorter, true)
        if (shut) found = { start, length: shorter, shut }
      }
      if (shorter <= least) break
    }
  }
  if (found) {
    const { start, shut } = found
    length = found.length
    const end = start + length
    const lanes = sectionAt(route.road, start).lanes
    return {
      id: `${kind}@${Math.round(start)}`,
      kind,
      start,
      end,
      shut,
      warnAt: start - EVENT_WARNING,
      clearsAtMs: kind === 'congestion' ? null : Math.round(standardMsAtDistance(route, end) + CLEAR_AFTER_MS[kind]),
      delayS: costOf(kind, length, lanes, shut),
      label: EVENT_LABEL[kind],
      ...(kind !== 'congestion' && editionOf(route) >= WORKS_EDITION ? { holds: true as const } : {}),
    }
  }
  return null
}

export interface RouteConditions {
  /** The local hour at the origin when the journey leaves, and the part of the day that is. */
  departureHour: number
  period: DayPeriod
  /** Traffic near each end against an ordinary midday, at the hour a ship on the timetable is there. */
  demand: { origin: number; destination: number }
  level: 'quiet' | 'usual' | 'busy'
  events: RoadEvent[]
  /** What stands beside the road and is only to look at. Shuts nothing, costs nothing. */
  scenes: RoadsideScene[]
  /** Seconds a ship left to the autopilot can expect to arrive behind the timetable: the least and the most. */
  delayS: [number, number]
  /** And what it usually comes to. */
  usualDelayS: number
  /** One line for a booking screen. */
  headline: string
}

const PERIOD_NAME: Record<DayPeriod, string> = {
  night: 'Night',
  'morning-peak': 'Morning peak',
  day: 'Daytime',
  'evening-peak': 'Evening peak',
  evening: 'Evening',
}

/**
 * The conditions on a journey's road. Give it a keep-left route; a first road
 * has an hour and a level of demand but nothing in the way.
 */
export function routeConditions(route: FlightRoute, seed: number, options: ConditionOptions = {}): RouteConditions {
  const hour = options.hour ?? departureHour(seed)
  const arrival = options.hour ?? localHour(seed, route.scheduledMs)
  const origin = worldDemand(route.fromId, hour, sectionAt(route.road, 0).lanes)
  const destination = worldDemand(route.toId, arrival, sectionAt(route.road, route.length).lanes)
  const peak = Math.max(origin, destination)
  const events: RoadEvent[] = []
  if (route.rules !== 'v7') {
    const open = route.profile[2]
    const span = open.endDistance - open.startDistance
    if (options.events) {
      for (const asked of options.events) {
        const event = place(route, asked.kind, asked.at, asked.length ?? EVENT_LENGTH[asked.kind], events)
        if (event) events.push(event)
      }
    } else if (editionOf(route) >= WORKS_EDITION) {
      const drawn = roll(seed, 'shut:count') * 100
      let count = 0
      for (let most = SHUT_COUNT_ODDS[0]; count < MOST_SHUT_EVENTS && drawn >= most; most += SHUT_COUNT_ODDS[count]) count++
      // A short trip is over in a minute or two: it meets one half as often as a long one, about one trip in three.
      if (editionOf(route) >= SHORT_EDITION && span < SHORT_ROAD && roll(seed, 'shut:short') * 100 >= SHORT_SHARE) count = 0
      for (let i = 0; i < count; i++) {
        const pick = roll(seed, `shut:kind:${i}`) * 100
        let upTo = 0
        const kind = (SHUT_KIND_ODDS.find(([, odds]) => pick < (upTo += odds)) ?? SHUT_KIND_ODDS[0])[0]
        // Each has its own third of the road to start from, so three are spread out, not bunched.
        const at = open.startDistance + span * ((i + 0.1 + 0.8 * roll(seed, `shut:at:${i}`)) / count)
        const length = EVENT_LENGTH[kind] * (0.8 + 0.4 * roll(seed, `shut:len:${i}`))
        const event = place(route, kind, at, length, events)
        if (event) events.push(event)
      }
      // A queue forms where the road is busy at the hour, as it always has.
      if (roll(seed, 'has:congestion') * 100 < (peak > 1.3 ? 30 : peak > 1.1 ? 10 : 0)) {
        const at = open.startDistance + span * (0.15 + 0.7 * roll(seed, 'at:4'))
        const event = place(route, 'congestion', at, EVENT_LENGTH.congestion * (0.8 + 0.4 * roll(seed, 'len:4')), events)
        if (event) events.push(event)
      }
    } else {
      const kinds: RoadEventKind[] = ['roadworks', 'breakdown', 'incident', 'closure', 'congestion']
      kinds.forEach((kind, i) => {
        if (events.length >= MOST_EVENTS) return
        // A queue forms where the road is busy at the hour, and nowhere else.
        const odds = kind === 'congestion' ? (peak > 1.3 ? 30 : peak > 1.1 ? 10 : 0) : EVENT_ODDS[kind]
        if (roll(seed, `has:${kind}`) * 100 >= odds) return
        const at = open.startDistance + span * (0.15 + 0.7 * roll(seed, `at:${i}`))
        const length = EVENT_LENGTH[kind] * (0.8 + 0.4 * roll(seed, `len:${i}`))
        const event = place(route, kind, at, length, events)
        if (event) events.push(event)
      })
    }
    events.sort((a, b) => a.start - b.start)
  }
  const cost = events.reduce((sum, event) => sum + event.delayS, 0)
  const road = route.profile[2]
  // On the first roads the autopilot still passes: following costs it nothing.
  const openS =
    route.rules === 'v7' ? 0 : (standardMsAtDistance(route, road.endDistance) - standardMsAtDistance(route, road.startDistance)) / 1000
  const level = demandStep(peak) > 0 ? 'busy' : demandStep(Math.min(origin, destination)) < 0 && demandStep(peak) <= 0 && peak < 0.8 ? 'quiet' : 'usual'
  const traffic = level === 'busy' ? 4 : level === 'usual' ? 2 : 1
  const period = periodAt(hour)
  // A truck on its own timetable (#178). An overloaded one, down near the haulers' own speed, loses
  // next to nothing behind them or in works; a quick one has a little more to lose behind what it
  // may not pass. Measured over 72 journeys at each of 210, 258, 276 and 290 m/s.
  const cruise = cruiseOf(route)
  const eased = cruise < CRUISE_SPEED ? Math.max(0.25, (cruise - SLOWEST_HAULER) / (CRUISE_SPEED - SLOWEST_HAULER)) : 1
  const keen = Math.max(1, cruise / CRUISE_SPEED) ** 2
  const things = events.map((event) => event.label.toLowerCase())
  return {
    departureHour: hour,
    period,
    demand: { origin, destination },
    level,
    events,
    scenes: options.scenes ? fitScenes(route, seed, events, options.scenes) : options.events ? [] : placeScenes(route, seed, events),
    // The autopilot keeps left behind whatever is there (#49): with nothing ahead it is on time, behind
    // the slowest hauler all the way it takes most of the open road again.
    delayS: [Math.round(cost * eased * 0.5), Math.round(cost * eased * 1.5 + traffic + openS * FOLLOWING_AT_WORST * eased * keen)],
    usualDelayS: Math.round((cost + openS * FOLLOWING_USUALLY) * eased),
    headline: `${PERIOD_NAME[period]}, ${level === 'busy' ? 'busy roads' : level === 'quiet' ? 'quiet roads' : 'the usual traffic'}${things.length ? `; ${things.join(' and ')} on the way` : ''}`,
  }
}

// --- Beside the road ------------------------------------------------------------

/**
 * Something beside the road that shuts no lane and costs no time (#158): `stranded` is a truck broken
 * down on the hard shoulder with its hazards on, `recovery` a recovery truck loading one, `crew` people
 * at work on the road's edge, `far-works` works beside the other carriageway.
 */
export type SceneKind = 'stranded' | 'recovery' | 'crew' | 'far-works'

export interface RoadsideScene {
  id: string
  kind: SceneKind
  /** The stretch of road it stands beside, in route metres. */
  start: number
  end: number
  /** `near`: on the ship's own hard shoulder. `far`: on the other carriageway's. */
  side: 'near' | 'far'
}

export const SCENE_LENGTH: Record<SceneKind, number> = { stranded: 200, recovery: 260, crew: 240, 'far-works': 420 }
/** How often each kind is what a place gets, in a hundred. */
const SCENE_ODDS: readonly [SceneKind, number][] = [
  ['stranded', 34],
  ['crew', 26],
  ['recovery', 20],
  ['far-works', 20],
]
/** One place a scene may be for about this much open road, and how often something is there. */
const SCENE_EVERY = 7000
const SCENE_PERCENT = 85
/** Never more than this many on one journey. */
export const MOST_SCENES = 8
/** Clear road kept between a scene and the next thing beside the road. */
const SCENE_APART = 1200
/** An exit's slip, berth and way back out are the player's: nothing stands from this far before one to this far after. */
const SCENE_EXIT_BEFORE = 2600
const SCENE_EXIT_AFTER = 2400

/** How far short of the end of the open road works beside the other carriageway have to end, from the short-roads edition. */
const FAR_SCENE_BEFORE_PORT = 300
/** And how far past an exit they have to start: beyond the station and its berth, which are 2,600 m before to here. */
const FAR_SCENE_EXIT_AFTER = 1000

/** A stretch a scene keeps off, and whether only the ship's own side of the road is taken there. */
type KeepOff = [from: number, to: number, own?: boolean]

/** Whether a scene of this kind fits beside the road from `start`, and on which side. */
function sceneFits(
  route: FlightRoute,
  kind: SceneKind,
  start: number,
  keepOff: readonly KeepOff[],
): boolean {
  const open = route.profile[2]
  const end = start + SCENE_LENGTH[kind]
  // Works beside the other carriageway are in nobody's way on the run in to the port: on a short road,
  // from the short-roads edition, they may stand up to 300 m short of the end of the open road.
  const across = editionOf(route) >= SHORT_EDITION && kind === 'far-works' && open.endDistance - open.startDistance < SHORT_ROAD
  const short = across ? FAR_SCENE_BEFORE_PORT : 1500
  if (start < open.startDistance + 800 || end > open.endDistance - short) return false
  for (let d = start - 200; d <= end + 200; d += 50) {
    const s = sectionAt(route.road, d)
    // Level open road with a shoulder on either side of the median, in sight, and no bridge overhead.
    if (s.slip !== 'none' || s.tunnel || s.height[0] !== s.height[1] || !s.shoulder || s.shut) return false
    if (s.feature === 'widening' || s.feature === 'narrowing' || s.feature === 'interchange') return false
    if (crossingAt(route.road, d, 60)) return false
  }
  // The way back out of an exit is on the ship's own side: works across the median need only be past the berth.
  const after = across ? FAR_SCENE_EXIT_AFTER : SCENE_EXIT_AFTER
  if (route.exits.some((exit) => end > exit.distance - SCENE_EXIT_BEFORE && start < exit.distance + after)) return false
  // A patrol's lay-by and a camera are on the ship's own side: works across the median on a short road need not mind them.
  return !keepOff.some(([from, to, own]) => !(own && across) && end > from && start < to)
}

/** Everything a scene has to keep away from on this journey: what shuts lanes, patrols and cameras. */
function sceneKeepOff(route: FlightRoute, seed: number, events: readonly RoadEvent[]): KeepOff[] {
  return [
    ...events.map((event): KeepOff => [event.warnAt - 400, event.end + 600]),
    ...placePatrols(route, seed).map((patrol): KeepOff => [patrol.distance - 700, patrol.distance + 700, true]),
    ...placeCameras(route, seed).map((camera): KeepOff => [camera.distance - 400, camera.distance + 400, true]),
  ]
}

const sceneAt = (kind: SceneKind, start: number): RoadsideScene => ({
  id: `${kind}@${Math.round(start)}`,
  kind,
  start,
  end: start + SCENE_LENGTH[kind],
  side: kind === 'far-works' ? 'far' : 'near',
})

/** The seed's own scenes: several on an ordinary journey from the works edition on, none before it. */
function placeScenes(route: FlightRoute, seed: number, events: readonly RoadEvent[]): RoadsideScene[] {
  if (route.rules === 'v7' || editionOf(route) < WORKS_EDITION) return []
  const open = route.profile[2]
  const span = open.endDistance - open.startDistance
  const places = Math.min(MOST_SCENES, Math.max(2, Math.round(span / SCENE_EVERY)))
  const keepOff = sceneKeepOff(route, seed, events)
  const scenes: RoadsideScene[] = []
  for (let i = 0; i < places; i++) {
    // A short road has a place or two at most, and from its edition every one of them is used.
    const sure = editionOf(route) >= SHORT_EDITION && span < SHORT_ROAD
    if (!sure && roll(seed, `scene:has:${i}`) * 100 >= SCENE_PERCENT) continue
    const pick = roll(seed, `scene:kind:${i}`) * 100
    let upTo = 0
    const kind = (SCENE_ODDS.find(([, odds]) => pick < (upTo += odds)) ?? SCENE_ODDS[0])[0]
    const wanted = open.startDistance + (span * (i + 0.1 + 0.8 * roll(seed, `scene:at:${i}`))) / places
    // From the short-roads edition a kind that fits nowhere near gives way to the next that does.
    const first = SCENE_ODDS.findIndex(([k]) => k === kind)
    const kinds = editionOf(route) >= SHORT_EDITION ? SCENE_ODDS.map((_, n) => SCENE_ODDS[(first + n) % SCENE_ODDS.length][0]) : [kind]
    // And on a short road it looks closer: the one stretch that can take a scene may be 200 m long.
    const stride = editionOf(route) >= SHORT_EDITION && span < SHORT_ROAD ? 50 : 250
    place: for (const tried of kinds) {
      for (let step = 0; step < 6000 / stride; step++) {
        const start = wanted + Math.ceil(step / 2) * stride * (step % 2 ? 1 : -1)
        if (!sceneFits(route, tried, start, keepOff)) continue
        scenes.push(sceneAt(tried, start))
        keepOff.push([start - SCENE_APART, start + SCENE_LENGTH[tried] + SCENE_APART])
        break place
      }
    }
  }
  return scenes.sort((a, b) => a.start - b.start)
}

/** A fixture's scenes, each moved along to the nearest place that can take it. */
function fitScenes(route: FlightRoute, seed: number, events: readonly RoadEvent[], asked: readonly SceneRequest[]): RoadsideScene[] {
  if (route.rules === 'v7') return []
  const keepOff = sceneKeepOff(route, seed, events)
  const scenes: RoadsideScene[] = []
  for (const { kind, at } of asked) {
    for (let step = 0; step < 80; step++) {
      const start = at + Math.ceil(step / 2) * 250 * (step % 2 ? 1 : -1)
      if (!sceneFits(route, kind, start, keepOff)) continue
      scenes.push(sceneAt(kind, start))
      keepOff.push([start - SCENE_APART, start + SCENE_LENGTH[kind] + SCENE_APART])
      break
    }
  }
  return scenes.sort((a, b) => a.start - b.start)
}

/** How far ahead of a ship that has left its lanes for the shoulder the shoulder is kept clear for it. */
export const SCENE_CLEAR_AHEAD = 2600
export const SCENE_CLEAR_BEHIND = 400

/**
 * Which scenes are standing. The hard shoulder is the player's first: a scene on it is taken away
 * while the ship is off its lanes anywhere near, and wherever a collision's own crews are at work.
 * Once taken away on a flight it stays away: whoever asks keeps `gone` between calls.
 *
 * `offRoad` is whether the hull is outside the through lanes on the slow side: pulling over, standing
 * on the shoulder, or merging back.
 */
export function scenesStanding(
  scenes: readonly RoadsideScene[],
  events: readonly RoadEvent[],
  ship: { distance: number; offRoad: boolean },
  gone: Set<string>,
): RoadsideScene[] {
  if (scenes.length === 0) return scenes as RoadsideScene[]
  for (const scene of scenes) {
    if (gone.has(scene.id) || scene.side === 'far') continue
    const needed =
      (ship.offRoad && scene.end > ship.distance - SCENE_CLEAR_BEHIND && scene.start < ship.distance + SCENE_CLEAR_AHEAD) ||
      events.some((event) => event.attended && scene.end > event.warnAt && scene.start < event.end + 400)
    if (needed) gone.add(scene.id)
  }
  return gone.size === 0 ? (scenes as RoadsideScene[]) : scenes.filter((scene) => !gone.has(scene.id))
}

/** The stretches a patrol does not pull a ship over into, for `FlightInput.keepClear`: each scene on the ship's own shoulder. */
export const sceneSpans = (scenes: readonly RoadsideScene[]): [number, number][] =>
  scenes.filter((scene) => scene.side === 'near').map((scene) => [scene.start, scene.end])

/** How far past its end the ship has to be before an event that `holds` is cleared away: out of sight behind. */
const HELD_PAST = 1200
/**
 * And the longest it is held past its time. Not for ever: a pilot who stops behind it and does
 * nothing has to see it cleared and the lane opened, and waits this much longer for it. With the 45 s
 * or 90 s an event already stays after the timetable has passed it, this covers a ship 75 s late at a
 * breakdown and 120 s late at works; the latest an autopilot ran over a whole trip in 144 flights was 93 s.
 */
const HELD_MS = 30_000

/**
 * The events still in place once a flight has run for `elapsedMs`. With the ship at `ship` metres, one
 * that `holds` also stays for up to `HELD_MS` longer, until the ship is well past it, so that nothing is
 * taken off the road beside a ship that is running late. Time and distance only ever go one way, so an
 * event never comes back.
 */
export function eventsNow(events: readonly RoadEvent[], elapsedMs: number, ship?: number): RoadEvent[] {
  return events.filter(
    (event) => event.clearsAtMs === null || elapsedMs < event.clearsAtMs || (event.holds === true && ship !== undefined && ship < event.end + HELD_PAST && elapsedMs < event.clearsAtMs + HELD_MS),
  )
}

/** The lanes shut once a flight has run for `elapsedMs`, for `withClosures`. */
export function closuresNow(events: readonly RoadEvent[], elapsedMs: number, ship?: number): LaneClosure[] {
  return eventsNow(events, elapsedMs, ship)
    .filter((event) => event.shut[0] + event.shut[1] > 0)
    .map((event) => ({ start: event.start, end: event.end, shut: event.shut }))
}

/** The lane ids an event shuts on a road, slow side first. */
export function shutLanes(road: Road, event: RoadEvent): number[] {
  const lanes = sectionAt(road, event.start).lanes
  const out: number[] = []
  for (let i = 0; i < event.shut[0]; i++) out.push(road.slow - i)
  for (let i = 0; i < event.shut[1]; i++) out.push(road.slow - (lanes - 1) + i)
  return out
}

/** The live estimate takes no pace from the first seconds of a trip, and never more than this much over the timetable. */
const ETA_SETTLE_MS = 20_000
const ETA_PACE_MOST = 1.7

/** The next event ahead whose first board the ship has reached, for a warning. */
export function eventAhead(events: readonly RoadEvent[], distance: number, elapsedMs: number): RoadEvent | null {
  return eventsNow(events, elapsedMs, distance).find((event) => distance >= event.warnAt && distance < event.end) ?? null
}

/**
 * A live estimate of the time left: what the flight model says at the ship's
 * own pace, and what is still in the way ahead. Milliseconds.
 */
export function liveEtaMs(
  readout: Pick<FlightReadout, 'remainingMs' | 'distance' | 'elapsedMs'> & { delayMs?: number },
  conditions: Pick<RouteConditions, 'events'>,
): number {
  // What is left takes as much longer than the timetable as the trip has so far.
  const late = Math.max(0, readout.delayMs ?? 0)
  const pace = readout.elapsedMs > ETA_SETTLE_MS && late < readout.elapsedMs ? Math.min(ETA_PACE_MOST, readout.elapsedMs / (readout.elapsedMs - late)) : 1
  const ahead = eventsNow(conditions.events, readout.elapsedMs, readout.distance).filter((event) => event.end > readout.distance)
  const cost = ahead.reduce((sum, event) => {
    const left = Math.min(1, (event.end - Math.max(readout.distance, event.start)) / (event.end - event.start))
    return sum + event.delayS * left
  }, 0)
  return readout.remainingMs * pace + cost * 1000
}
