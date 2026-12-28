import { PLANET_MAP } from '../data/gameData'
import type { PlanetType } from '../types/game'
import { hashString } from '../utils/hash'
import type { FlightReadout } from './progress'
import { sectionAt, type LaneClosure, type Road } from './road'
import { standardMsAtDistance, type FlightRoute } from './route'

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
const FOLLOWING_USUALLY = 0.14
const FOLLOWING_AT_WORST = 0.4
/** No more than this many things in the way on one journey. */
const MOST_EVENTS = 2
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
  const to = open.endDistance - 1500
  const plain = (d: number): boolean => {
    const s = sectionAt(route.road, d)
    return s.slip === 'none' && !s.tunnel && s.height[0] === s.height[1] && s.shoulder
  }
  const fits = (start: number): [number, number] | null => {
    const end = start + length
    if (start < from || end > to) return null
    const lanes = sectionAt(route.road, start).lanes
    // One width and one kind of road from the first board to well past the far end, so nobody
    // leaving a shut lane is at once asked to leave the next one.
    for (let d = start - EVENT_WARNING; d <= end + EVENT_WARNING; d += 100) {
      if (!plain(d) || sectionAt(route.road, d).lanes !== lanes || sectionAt(route.road, d).feature === 'widening' || sectionAt(route.road, d).feature === 'narrowing') return null
    }
    if (route.exits.some((exit) => end > exit.distance - EXIT_BEFORE && start - EVENT_WARNING < exit.distance + EXIT_AFTER)) return null
    if (taken.some((other) => end + 2000 > other.warnAt && start - EVENT_WARNING < other.end + 2000)) return null
    return shutFor(kind, lanes)
  }
  for (let step = 0; step < 80; step++) {
    const start = at + Math.ceil(step / 2) * 300 * (step % 2 ? 1 : -1)
    const shut = fits(start)
    if (!shut) continue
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
  const things = events.map((event) => event.label.toLowerCase())
  return {
    departureHour: hour,
    period,
    demand: { origin, destination },
    level,
    events,
    // The autopilot keeps left behind whatever is there (#49): with nothing ahead it is on time, behind
    // the slowest hauler all the way it takes most of the open road again.
    delayS: [Math.round(cost * 0.5), Math.round(cost * 1.5 + traffic + openS * FOLLOWING_AT_WORST)],
    usualDelayS: Math.round(cost + openS * FOLLOWING_USUALLY),
    headline: `${PERIOD_NAME[period]}, ${level === 'busy' ? 'busy roads' : level === 'quiet' ? 'quiet roads' : 'the usual traffic'}${things.length ? `; ${things.join(' and ')} on the way` : ''}`,
  }
}

/** The events still in place once a flight has run for `elapsedMs`. */
export function eventsNow(events: readonly RoadEvent[], elapsedMs: number): RoadEvent[] {
  return events.filter((event) => event.clearsAtMs === null || elapsedMs < event.clearsAtMs)
}

/** The lanes shut once a flight has run for `elapsedMs`, for `withClosures`. */
export function closuresNow(events: readonly RoadEvent[], elapsedMs: number): LaneClosure[] {
  return eventsNow(events, elapsedMs)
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
  return eventsNow(events, elapsedMs).find((event) => distance >= event.warnAt && distance < event.end) ?? null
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
  const ahead = eventsNow(conditions.events, readout.elapsedMs).filter((event) => event.end > readout.distance)
  const cost = ahead.reduce((sum, event) => {
    const left = Math.min(1, (event.end - Math.max(readout.distance, event.start)) / (event.end - event.start))
    return sum + event.delayS * left
  }, 0)
  return readout.remainingMs * pace + cost * 1000
}
