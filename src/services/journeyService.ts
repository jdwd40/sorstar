import type { GameState, Journey, RadioAnswer, RecoveryReport, Rules, Ship, Voyage, VoyageFuel } from '../types/game'
import { PLANET_MAP, distanceBetween } from '../data/gameData'
import {
  CRUISE_LIMIT,
  CRUISE_SPEED,
  MAX_PACE,
  ROAD_EDITION,
  SLOWEST_CRUISE,
  RECOVERY_MS,
  SLIDE_MS,
  TRAFFIC_GAP_MS,
  advanceFlight,
  advanceRoadside,
  advanceUnattended,
  type RoadsideInput,
  cheapestFuelOut,
  createFlight,
  createRoadside,
  isManoeuvreStop,
  planFlight,
  cruiseOf,
  withCruise,
  type RoadRules,
  readFlight,
  readRoadside,
  restoreFlight,
  restoreRoadside,
  slideAt,
  type FlightInput,
  type FlightReadout,
  type FlightRoute,
  type Neighbours,
  type RoadsideEvent,
  closuresNow,
  sceneSpans,
  routeConditions,
  type LaneClosure,
} from '../flight'
import { canFlyManually, throughEngine, timeLeftByHand } from '../flight/manual'
import { hashString } from '../utils/hash'
import { engineLoad, paceGain, wearEngine } from './engineConditionService'
import { journeyEnforcement, journeyPatrols, logFines, measured } from './patrolService'
import { feltAgainst, flightHandling, loadedShip } from './massService'
import { summariseTripFuel, type TripFuelSummary } from './propulsionService'
import {
  cheapestWayOut,
  cleanVoyageFuel,
  effortLimit,
  fuelOf,
  glided,
  readFuel,
  stopsReserved,
  plannedFills,
  tankMetres,
  tripPlan,
  withFuel,
  withTank,
  type FuelChoice,
} from './fuelService'
import { cleanIncident, incidentUnderWay, sceneOf } from './incidentService'
import { recover, skipRecovery } from './recoveryService'
import { billBeforeLeaving } from './insuranceService'
import { ledgerId, settle, tripEntries } from './ledgerService'
import { PLANNED_STOP_MS, itineraryOf, servePlan, stopsLeft } from './pumpService'
import { engineRating, engineSpec } from './shipService'
import { arrive, cannotLeave, depart, flightReserve, type TravelResult } from './travelService'

/**
 * A highway flight as part of the save: booked once, moved on by the clock on
 * the wall, and settled once when it docks.
 *
 * Time is always "now, less when the ship was last known to be somewhere". A
 * frame, a one-second heartbeat, a tab coming back and a reload the next day
 * are all the same call with a different gap, so there is nothing to reconcile
 * separately and nothing to count twice.
 */

/**
 * The longest gap a pilot at the controls can be away for. Past it - a sleeping
 * device, a frozen tab - nobody was steering, so the autopilot flew it.
 */
export const MANUAL_GAP_MS = 2_000

/** A sanity bound on booked days read from a save. The longest trip is 9 ly. */
const MAX_GAME_DAYS = 60

const routes = new Map<string, FlightRoute>()

/**
 * The road a journey is on. Rebuilt from the endpoints and the rules it was
 * booked under, never saved: a flight under the old rules keeps the first road
 * to its dock, and one under the expansion's flies a keep-left road.
 */
export function journeyRoute(
  journey: Pick<Journey, 'originPlanetId' | 'destinationPlanetId'> & { rules?: Rules; edition?: number; cruise?: number },
): FlightRoute {
  const road: RoadRules = journey.rules === 'chill' ? 'keep-left' : 'v7'
  const edition = road === 'v7' ? 1 : Math.min(cleanEdition(journey.edition), ROAD_EDITION)
  const key = `${journey.originPlanetId}>${journey.destinationPlanetId}@${road}#${edition}`
  let route = routes.get(key)
  if (!route) {
    const plan = planFlight(journey.originPlanetId, journey.destinationPlanetId, road)
    if (!plan.ok) throw new Error(plan.reason)
    // The same road in every edition: only what is met on it differs.
    route = edition > 1 ? { ...plan.route, edition } : plan.route
    routes.set(key, route)
  }
  // A quicker truck flies the same road on a shorter timetable, and an overloaded one on a longer, under the expansion's rules only.
  return road === 'keep-left' ? withCruise(route, journey.cruise) : route
}

/**
 * The edition as saved. A number this build does not know yet is kept as it is, so that an older tab
 * left open does not write a newer flight back onto an older road for good; only `journeyRoute`
 * lowers it, and only for the road it draws.
 */
const cleanEdition = (raw: unknown): number =>
  typeof raw === 'number' && Number.isInteger(raw) && raw > 1 && raw < 10_000 ? raw : 1

/**
 * What this truck's autopilot would hold on open road if it left now, load included (#178), for a
 * journey record or a quote. Nothing to say on the old rules, or where it is the standard speed.
 */
export function cruiseFor(state: Pick<GameState, 'ship' | 'cargo'>, rules: Rules): number | undefined {
  if (rules !== 'chill') return undefined
  return cleanCruise(loadedShip(state).cruise)
}

/** A cruise as saved: a speed a timetable can be made for, or nothing for the standard one. */
const cleanCruise = (raw: unknown): number | undefined =>
  typeof raw === 'number' && Number.isFinite(raw) && raw !== CRUISE_SPEED ? Math.min(CRUISE_LIMIT, Math.max(SLOWEST_CRUISE, raw)) : undefined

/** The road a truck docked here would fly to `destId` if it left now, on its own timetable. */
export const routeFrom = (state: Pick<GameState, 'planetId' | 'ship' | 'cargo'>, destId: string, rules: Rules): FlightRoute =>
  journeyRoute({ originPlanetId: state.planetId, destinationPlanetId: destId, rules, cruise: cruiseFor(state, rules) })

const journeyId = (from: string, to: string, day: number, trip: number): string =>
  `jrn@${from}>${to}@${day}#${trip}`

/**
 * Confirms a highway flight. Charges the fuel and counts the trip; nothing else
 * in the economy moves until it docks. No encounter is rolled.
 */
export function bookJourney(
  shown: GameState,
  destId: string,
  now: number,
  rules: Rules = 'classic',
  fuel?: FuelChoice,
): { state: GameState; error?: string } {
  // A premium still owed is asked for before the fuel: nobody leaves on cover that is not paid for.
  const state = cannotLeave(shown, destId) ? shown : billBeforeLeaving(shown)
  const departure = rules === 'chill' ? departMetered(state, destId, fuel) : depart(state, destId)
  if ('error' in departure) return { state: shown, error: departure.error }
  const { from, to, days, cost } = departure
  // The save's word for it is the voyage's, which an older build passes on whole.
  const edition = rules === 'chill' ? cleanEdition(departure.state.voyage?.edition ?? ROAD_EDITION) : 1
  const cruise = cruiseFor(state, rules)
  const route = journeyRoute({ originPlanetId: from.id, destinationPlanetId: to.id, rules, edition, cruise })
  const id = journeyId(from.id, to.id, state.day, state.stats.tripsMade)
  return {
    state: {
      ...departure.state,
      receipts: [],
      // The save's word for the cruise is the voyage's too, for the same reason as the edition.
      voyage: rules === 'classic' ? null : { ...(departure.state.voyage ?? { tripId: id, rules, edition }), ...(cruise === undefined ? {} : { cruise }) },
      journey: {
        id,
        seed: hashString(id),
        originPlanetId: from.id,
        destinationPlanetId: to.id,
        departureDay: state.day,
        gameDays: days,
        fuelPaid: cost,
        scheduledMs: route.scheduledMs,
        roadLength: route.length,
        flight: createFlight(route),
        checkpointAt: now,
        control: 'autopilot',
        paused: false,
        radio: [],
        roadside: createRoadside(),
        ...(rules === 'classic' ? {} : { rules }),
        ...(edition > 1 ? { edition } : {}),
        ...(cruise === undefined ? {} : { cruise }),
      },
    },
  }
}

/**
 * Leaving on metered fuel: buys what the plan says at this port's price, once,
 * and puts it in the tank. Nothing is burned until the ship moves.
 */
function departMetered(state: GameState, destId: string, choice?: FuelChoice): ReturnType<typeof depart> {
  const blocked = cannotLeave(state, destId)
  if (blocked) return { error: blocked }
  const from = PLANET_MAP[state.planetId]
  const to = PLANET_MAP[destId]
  const plan = tripPlan(state, destId, choice)
  if (plan.refusal) return { error: plan.refusal }
  const tripId = journeyId(from.id, to.id, state.day, state.stats.tripsMade)
  const fuel: VoyageFuel = { need: plan.need, filled: plan.aboard + plan.buy, effort: 0, spare: 0, stops: plan.stops }
  // What the load does to the cab is settled here, for the whole trip.
  const { pullShare } = loadedShip(state)
  const leave = (s: GameState): GameState =>
    withFuel(
      { ...s, voyage: { tripId, rules: 'chill', edition: ROAD_EDITION, feltAgainst: feltAgainst(state.ship), ...(pullShare < 1 ? { pullShare } : {}) }, stats: { ...s.stats, tripsMade: s.stats.tripsMade + 1 } },
      fuel,
      journeyRoute({ originPlanetId: from.id, destinationPlanetId: to.id, rules: 'chill' }),
      0,
    )
  const paid =
    plan.buy > 0
      ? settle(
          state,
          {
            id: ledgerId.purchase(tripId, 'port', 'fuel', 1),
            kind: 'travel',
            amount: -plan.cashDue,
            text: `Fuel at ${from.name}`,
            tripId,
            units: plan.buy,
            price: plan.price,
          },
          leave,
        )
      : { state: leave(state), applied: true, error: undefined }
  if (!paid.applied) return { error: paid.error ?? 'That departure has already been paid for.' }
  return {
    state: paid.state,
    from,
    to,
    days: distanceBetween(from, to),
    cost: plan.cashDue,
    fuel: meteredSummary(paid.state, tripId, fuel, 0, fuel.filled),
  }
}

/** The fuel lines of a report on a metered trip. */
function meteredSummary(
  state: GameState,
  tripId: string,
  fuel: VoyageFuel,
  burned: number,
  left: number,
): TripFuelSummary {
  const bought = tripEntries(state, tripId).filter((e) => e.units !== undefined)
  const atPort = bought.filter((e) => e.id === ledgerId.purchase(tripId, 'port', 'fuel', 1))
  const onTheWay = bought.filter((e) => !atPort.includes(e))
  const units = (entries: typeof bought) => entries.reduce((sum, e) => sum + (e.units ?? 0), 0)
  const cost = (entries: typeof bought) => entries.reduce((sum, e) => sum - e.amount, 0)
  return {
    used: burned,
    usedCost: 0,
    fromTank: 0,
    paidAtDeparture: cost(atPort),
    depotUnits: units(onTheWay),
    depotCost: cost(onTheWay),
    cashSpent: cost(bought),
    carriedForward: left,
    metered: {
      start: Math.max(0, fuel.filled - units(bought)),
      boughtAtPort: units(atPort),
      extra: Math.max(0, burned - fuel.need),
    },
  }
}

/** The last trip asked about: a screen asks a hundred times a second, and the answer never changes. */
let lastClosures: { route: FlightRoute; seed: number; closures: LaneClosure[]; keepClear: [number, number][] } | null = null

/** The lanes shut on this trip, for as long as it takes, and the shoulder that is taken. */
function journeyRoadworks(route: FlightRoute, { seed }: Journey): NonNullable<typeof lastClosures> {
  if (lastClosures?.route !== route || lastClosures.seed !== seed) {
    const { events, scenes } = routeConditions(route, seed)
    lastClosures = { route, seed, closures: closuresNow(events, 0), keepClear: sceneSpans(scenes) }
  }
  return lastClosures
}

/** What the ship's engine, in the condition it is in, makes of what the pilot asked for. */
function throughWorn(input: FlightInput, ship: Ship, pace: number, route: FlightRoute, pullShare = 1): FlightInput {
  const engine = engineSpec(ship)
  const asked = throughEngine(input, { ...engine, acceleration: engine.acceleration * pullShare, cruise: cruiseOf(route) })
  return { ...asked, paceGain: paceGain(asked.paceGain!, pace, ship.engineCondition) }
}

/** The ship after flying at that load. The same object if nothing changed, as on autopilot. */
function wornBy(ship: Ship, load: number, elapsedMs: number): Ship {
  const { condition, strainMs } = wearEngine(
    { condition: ship.engineCondition, strainMs: ship.engineStrainMs },
    load,
    elapsedMs,
  )
  if (condition === ship.engineCondition && strainMs === ship.engineStrainMs) return ship
  return { ...ship, engineCondition: condition, engineStrainMs: strainMs }
}

/** The rules the flight under way was booked under, and finishes on. Without one, or on an older save, the old ones. */
export const rulesOf = (journey: Pick<Journey, 'rules'> | null): Rules => journey?.rules ?? 'classic'

/** What a save says about this trip. A record of any other is over and done with. */
export function cleanVoyage(raw: unknown, journeyId: string | null): Voyage | null {
  if (!journeyId || !raw || typeof raw !== 'object') return null
  // Fields this build does not know are a later one's, and are handed on.
  const { tripId, rules, edition, pullShare, feltAgainst: felt, cruise, reserved, fuel, incident, ...later } = raw as Partial<Record<keyof Voyage, unknown>>
  if (tripId !== journeyId || rules !== 'chill') return null
  const planned = whole(reserved, 1, Number.MAX_SAFE_INTEGER)
  const metered = cleanVoyageFuel(fuel)
  const crash = cleanIncident(incident, journeyId)
  return {
    ...later,
    tripId,
    rules,
    ...(cleanEdition(edition) > 1 ? { edition: cleanEdition(edition) } : {}),
    ...(typeof pullShare === 'number' && pullShare > 0 && pullShare < 1 ? { pullShare } : {}),
    ...(typeof felt === 'number' && felt >= 1 && felt <= 1_000 ? { feltAgainst: felt } : {}),
    ...(cleanCruise(cruise) === undefined ? {} : { cruise: cleanCruise(cruise) }),
    ...(planned === undefined ? {} : { reserved: planned }),
    ...(metered ? { fuel: metered } : {}),
    ...(crash ? { incident: crash } : {}),
  }
}

export interface JourneySync {
  state: GameState
  events: RoadsideEvent[]
  /** Where the ship is now, or null if there is no journey. */
  readout: FlightReadout | null
  /** Set by the one call that docks the ship. `state` is then already settled. */
  arrival?: TravelResult
}

/**
 * Brings a journey up to `now`, as far as its next required stop or the dock.
 *
 * `input` is what the pilot and the traffic ask for. Without it, or after a gap
 * too long to have been flown by hand, the autopilot has the ship. A clock that
 * has gone backwards moves nothing and is measured from again.
 *
 * Docking settles everything in the state returned: the days not yet processed,
 * then the contracts, then the planet, with the journey removed. Calling again
 * finds no journey and does nothing.
 *
 * A fine is part of the same answer: the credits, the receipt that says they
 * have been taken and the line in the log are one state, so they are written
 * together or not at all.
 */
export function syncJourney(
  state: GameState,
  now: number,
  input?: FlightInput,
  neighbours?: Neighbours,
): JourneySync {
  const journey = state.journey
  if (!journey) return { state, events: [], readout: null }

  const route = journeyRoute(journey)
  const known = journey.checkpointAt > 0
  const elapsed = known && !journey.paused ? Math.max(0, now - journey.checkpointAt) : 0
  if (incidentUnderWay(state)) return syncRecovery(state, journey, route, now, elapsed)
  // Leaving port, the approach and docking are the autopilot's, whoever had the ship before.
  const manual =
    journey.control === 'manual' &&
    input !== undefined &&
    elapsed <= MANUAL_GAP_MS &&
    canFlyManually(route, journey.flight.distance)
  // Left to itself the flight model drifts to its usual lane without looking.
  // While the traffic round the ship still stands, it stays in the lane it is in
  // unless somebody who has looked says otherwise.
  const lane = input?.lane ?? (elapsed <= TRAFFIC_GAP_MS ? journey.flight.lane : undefined)
  // Traffic steers the autopilot too, but only while something is watching it:
  // a lane, a ceiling on speed, and a cruise speed never above the limit.
  const watched = elapsed <= MANUAL_GAP_MS
  const pilot = manual ? throughWorn({ ...input, lane }, state.ship, journey.flight.pace, route, state.voyage?.pullShare) : undefined
  const autopilot: FlightInput = watched
    ? {
        speedCap: input?.speedCap,
        lane,
        cruiseSpeed: input?.cruiseSpeed === undefined ? undefined : Math.min(input.cruiseSpeed, CRUISE_LIMIT),
      }
    : {}
  const patrols = journeyPatrols(route, journey)
  const { closures, keepClear } = journeyRoadworks(route, journey)
  const handling = flightHandling(state)
  // On metered fuel flying fast is paid for by the unit, and only out of what
  // the rest of the plan can spare.
  const fuel = rulesOf(journey) === 'chill' ? fuelOf(state, journey) : null
  const gauge = fuel && readFuel(fuel, route, state.ship, journey.flight.distance)
  if (fuel && autopilot.cruiseSpeed !== undefined) autopilot.cruiseSpeed = Math.min(autopilot.cruiseSpeed, cruiseOf(route))
  const start = fuel ? { ...journey.flight, effort: fuel.effort } : journey.flight
  // Time nobody watched is flown through the same traffic as time on screen (#49): on a keep-left road
  // a ship left behind an ore train is still behind it when the tab comes back.
  // So is time on another page of the game: its heartbeat keeps the flight moving but looks at no traffic.
  const unseen = !watched || (!manual && input === undefined)
  const fly = (span: number, asked: RoadsideInput) =>
    unseen && route.rules !== 'v7'
      ? advanceUnattended(route, journey.seed, patrols, start, journey.roadside, span, asked)
      : advanceRoadside(route, patrols, start, journey.roadside, span, asked)
  const step = fly(elapsed, {
    control: manual ? 'manual' : 'autopilot',
    paused: journey.paused,
    // Stops are released by `releaseStop`, or by the manoeuvre that booked them.
    pilot: pilot && { ...pilot, releaseStopId: undefined },
    autopilot,
    neighbours: watched ? neighbours : undefined,
    handling,
    effortLimit: fuel ? effortLimit(fuel, route, journey.flight.distance) : undefined,
    // A pilot may burn what the ship needs to reach port: there is help for a dry tank (#51).
    mayRunDry: fuel !== null,
    tankMetres: fuel ? tankMetres(fuel, route) : undefined,
    fills: fuel ? plannedFills(fuel, route) : undefined,
    closures,
    keepClear,
    itinerary: fuel ? itineraryOf(fuel, route, journey.flight.distance) : undefined,
    stay: fuel?.stay,
    ...journeyEnforcement(route, journey),
    wallet:
      fuel && gauge
        ? {
            credits: state.credits - stopsReserved(fuel),
            // Spare fuel a pilot can still burn is not fuel to leave port with.
            fuelReserve: cheapestWayOut(journey.destinationPlanetId, state.ship, Math.max(0, gauge.arrival - gauge.slack)),
          }
        : {
            credits: state.credits,
            fuelReserve: cheapestFuelOut(journey.destinationPlanetId, engineRating(state.ship), state.ship.propulsionUnits),
          },
  })
  const { effort, ...flight } = step.flight
  const burnt: VoyageFuel | null = fuel && { ...fuel, effort: Math.max(fuel.effort, effort ?? 0) }
  const byHand = step.control === 'manual'
  const readout = readFlight(route, step.flight, (byHand && pilot) || autopilot)
  readout.byHand = byHand
  if (byHand) readout.remainingMs = timeLeftByHand(route, step.flight)
  readout.handling = handling
  readout.roadside = readRoadside(route, patrols, step.flight, step.roadside, closures)
  const fines = step.events.flatMap((e) => (e.type === 'fine' ? [e.receipt] : []))
  // Load is counted from the speed the road's timetable holds up to the most any ship can do.
  const load = manual && byHand ? engineLoad(step.flight.pace, (MAX_PACE.cruise * CRUISE_SPEED) / cruiseOf(route)) : 0
  // On the expansion's rules each fine is a receipt in the ledger, charged once whatever replays.
  const billed =
    route.rules === 'v7'
      ? { ...state, credits: state.credits - step.charged }
      : fines.reduce(
          (next, fine) =>
            settle(next, { id: `fine@${journey.id}/${fine.offenceId}`, kind: 'fine', amount: -fine.charged, text: `Fine for ${measured(fine)}.`, tripId: journey.id }, (after) => after).state,
          state,
        )
  const charged: GameState = { ...billed, ship: wornBy(state.ship, load, step.simulatedMs) }
  const served = burnt && servePlan(charged, journey, route, step.flight, burnt)
  const paid = served?.state ?? charged
  const used = served ? glided(served.fuel, route, flight.distance) : null
  const after = used && readFuel(used, route, state.ship, flight.distance)
  if (after) readout.fuel = after
  if (used) readout.remainingMs += stopsLeft(used) * PLANNED_STOP_MS

  if (step.flight.docked) {
    const to = PLANET_MAP[journey.destinationPlanetId]
    const daysLeft = journey.departureDay + journey.gameDays - state.day
    // A fine taken on docking belongs to the day the ship docked, like the arrival.
    const ship = after ? withTank(paid.ship, after.aboard) : paid.ship
    const settled = logFines(arrive({ ...paid, ship, journey: null, receipts: [], voyage: null }, to.id, daysLeft), fines)
    return {
      state: settled,
      events: step.events,
      readout,
      arrival: {
        state: settled,
        toId: to.id,
        fromName: PLANET_MAP[journey.originPlanetId].name,
        toName: to.name,
        distanceLy: route.distanceLy,
        fuelCost: journey.fuelPaid,
        fuel:
          used && after
            ? meteredSummary(settled, journey.id, used, after.burned, after.aboard)
            : summariseTripFuel(
                { reserved: flightReserve(state, journey), paid: journey.fuelPaid },
                state.receipts.filter((r) => r.kind === 'fuel'),
                settled.ship.propulsionUnits,
              ),
        repairs: state.receipts.filter((r) => r.kind === 'repair'),
        days: journey.gameDays,
        arriveDay: settled.day,
        fines: step.roadside.patrol.receipts,
        notes: journey.radio.filter((a) => a.accepted).map((a) => a.summary),
      },
    }
  }

  const flown = used ? withFuel(paid, used, route, flight.distance) : paid
  return {
    state: {
      ...logFines(flown, fines),
      journey: {
        ...journey,
        flight,
        roadside: step.roadside,
        checkpointAt: now,
        control: step.control,
      },
    },
    events: step.events,
    readout,
  }
}

/**
 * After a collision only the clock moves, until the ship is brought in. That is
 * one state like any other arrival, and the same one however long anyone watched.
 */
function syncRecovery(state: GameState, journey: Journey, route: FlightRoute, now: number, elapsed: number): JourneySync {
  const incident = incidentUnderWay(state)!
  const { flight } = journey
  const ms = incident.ms + elapsed
  const { distance } = flight
  const crash = sceneOf(incident.record, ms)
  // The view sees the ship slide to a stop. The save keeps where it was hit.
  const slid = crash ? Math.min(route.length - distance, slideAt(crash.speed, ms)) : 0
  const readout = readFlight(route, { ...flight, distance: distance + slid, elapsedMs: flight.elapsedMs + ms })
  readout.speed = crash && ms < SLIDE_MS ? crash.speed * (1 - ms / SLIDE_MS) : 0
  readout.remainingMs = Math.max(0, RECOVERY_MS - ms)
  readout.handling = flightHandling(state)
  readout.roadside = readRoadside(route, journeyPatrols(route, journey), flight, journey.roadside)
  if (crash) readout.crash = crash
  const fuel = fuelOf(state, journey)
  const gauge = fuel && readFuel(fuel, route, state.ship, distance)
  if (gauge) readout.fuel = gauge
  const waiting: GameState = {
    ...state,
    voyage: { ...state.voyage!, incident: { ...incident, ms } },
    journey: { ...journey, checkpointAt: now },
  }
  if (ms < RECOVERY_MS) return { state: waiting, events: [], readout }

  // Fuel for the rest of the road was never burned, and stops not made were never paid for.
  const docked = gauge ? { ...waiting, ship: withTank(waiting.ship, gauge.aboard) } : waiting
  const { state: settled, report } = recover(docked, route)
  return {
    state: settled,
    events: [],
    readout,
    arrival: {
      state: settled,
      toId: report.port,
      fromName: PLANET_MAP[journey.originPlanetId].name,
      toName: PLANET_MAP[report.port].name,
      distanceLy: report.towLy,
      fuelCost: journey.fuelPaid,
      fuel: fuel && gauge ? meteredSummary(settled, journey.id, fuel, gauge.burned, gauge.aboard) : undefined,
      repairs: state.receipts.filter((r) => r.kind === 'repair'),
      days: report.days,
      arriveDay: report.day,
      fines: journey.roadside.patrol.receipts,
      notes: journey.radio.filter((a) => a.accepted).map((a) => a.summary),
      recovery: report,
    },
  }
}

/** What the rest of the trip would come to, for the player to read while they wait. */
export function recoveryAhead(state: GameState): RecoveryReport | null {
  const { journey } = state
  if (!journey || !incidentUnderWay(state)) return null
  return syncRecovery(skipRecovery(state), journey, journeyRoute(journey), journey.checkpointAt, 0).arrival?.recovery ?? null
}

/**
 * Lets the ship leave the stop it is resting at.
 *
 * Done here and now, on no elapsed time, because the flight model ignores a
 * release that arrives with a paused step. A paused journey stays paused, with
 * the stop behind it.
 */
export function releaseStop(state: GameState, stopId: string): { state: GameState; error?: string } {
  const journey = state.journey
  if (!journey || journey.flight.holdingStopId !== stopId) {
    return { state, error: 'Your truck is not waiting there.' }
  }
  // A patrol lets the ship go when it is done, into a gap.
  if (isManoeuvreStop(stopId)) return { state, error: 'Your truck leaves this stop by itself.' }
  const step = advanceFlight(journeyRoute(journey), journey.flight, 0, { releaseStopId: stopId })
  return { state: { ...state, journey: { ...journey, flight: step.state } } }
}

const whole = (v: unknown, low: number, high: number): number | undefined =>
  typeof v === 'number' && Number.isInteger(v) && v >= low && v <= high ? v : undefined

/**
 * Answers read back from a save. Any entry that names its call is kept, however
 * damaged the rest of it is: dropping one would let that call pay out again.
 */
function cleanRadio(raw: unknown): RadioAnswer[] {
  const out: RadioAnswer[] = []
  for (const entry of Array.isArray(raw) ? (raw as unknown[]) : []) {
    const { id, accepted, summary } = (entry ?? {}) as Partial<Record<keyof RadioAnswer, unknown>>
    if (typeof id !== 'string' || !id || out.some((a) => a.id === id)) continue
    const text = typeof summary === 'string' ? summary : ''
    out.push({ id, accepted: accepted === true && text !== '', summary: text })
  }
  return out
}

/**
 * A journey read back from a save.
 *
 * Everything but the destination can be worked out again, so damage costs some
 * progress along the road and never the booking. Without a destination there is
 * nowhere to dock, and the ship is left at its origin. A journey that says it
 * left from some other planet belongs to a trip this save has already moved on
 * from - an old tab can do that - and is dropped.
 */
export function cleanJourney(raw: unknown, state: GameState): Journey | null {
  if (!raw || typeof raw !== 'object') return null
  const saved = raw as Partial<Record<keyof Journey, unknown>>
  const origin = state.planetId
  const destination = saved.destinationPlanetId
  if (typeof destination !== 'string' || !PLANET_MAP[destination] || destination === origin) return null
  const from = saved.originPlanetId
  if (typeof from === 'string' && PLANET_MAP[from] && from !== origin) return null

  const departureDay = whole(saved.departureDay, 0, state.day) ?? state.day
  const id =
    typeof saved.id === 'string' && saved.id
      ? saved.id
      : journeyId(origin, destination, departureDay, Math.max(0, (state.stats.tripsMade || 0) - 1))
  const voyage = cleanVoyage(state.voyage, id)
  const rules = voyage?.rules
  // Read from the voyage, never from the journey itself: an older build puts a journey back without it.
  const edition = rules === 'chill' ? cleanEdition(voyage?.edition) : 1
  // The cruise the flight left with, not what the engine would give it today.
  const cruise = rules === 'chill' ? cleanCruise(voyage?.cruise ?? saved.cruise) : undefined
  const route = journeyRoute({ originPlanetId: origin, destinationPlanetId: destination, rules, edition, cruise })
  const { flight, roadside } = restoreRoadside(
    route,
    restoreFlight(route, saved.flight, saved.roadLength),
    saved.roadside,
  )
  return {
    id,
    seed: whole(saved.seed, 0, 0xffffffff) ?? hashString(id),
    originPlanetId: origin,
    destinationPlanetId: destination,
    departureDay,
    gameDays: whole(saved.gameDays, 1, MAX_GAME_DAYS) ?? route.distanceLy,
    fuelPaid: whole(saved.fuelPaid, 0, Number.MAX_SAFE_INTEGER) ?? 0,
    scheduledMs: route.scheduledMs,
    roadLength: route.length,
    flight,
    checkpointAt: whole(saved.checkpointAt, 0, Number.MAX_SAFE_INTEGER) ?? 0,
    control: saved.control === 'manual' ? 'manual' : 'autopilot',
    paused: saved.paused === true,
    radio: cleanRadio(saved.radio),
    roadside,
    ...(rules ? { rules } : {}),
    ...(edition > 1 ? { edition } : {}),
    ...(cruise === undefined ? {} : { cruise }),
  }
}
