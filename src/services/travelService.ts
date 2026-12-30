import type { RecoveryReport, EncounterResult, GameState, Journey, PendingEncounter, Planet, Rules } from '../types/game'
import type { FineReceipt } from '../flight'
import { PLANET_MAP, distanceBetween } from '../data/gameData'
import { advanceDay } from './marketService'
import { settleContracts } from './contractService'
import { billBeforeLeaving, billPremiums } from './insuranceService'
import { chooseEncounter, encounterDaysFlown, rollEncounter } from './encounterService'
import type { RepairReceipt } from './engineConditionService'
import { fuelBill, tripPlan } from './fuelService'
import { engineRating } from './shipService'
import {
  bookTripFuel,
  quoteTripFuel,
  routeFuelUnits,
  summariseTripFuel,
  type TripFuelInput,
  type TripFuelQuote,
  type TripFuelSummary,
} from './propulsionService'

const fuelInput = (state: GameState, destId: string): TripFuelInput => ({
  fromId: state.planetId,
  toId: destId,
  engineLevel: engineRating(state.ship),
  stored: state.ship.propulsionUnits,
})

/** The fuel for a trip from here: what it takes, what is in the tank, what is due. */
export function tripFuel(state: GameState, destId: string, rules: Rules = 'classic'): TripFuelQuote {
  if (rules === 'chill' && PLANET_MAP[destId] && destId !== state.planetId) {
    const plan = tripPlan(state, destId)
    return {
      required: plan.need,
      fromTank: Math.min(plan.aboard, plan.need),
      toBuy: plan.buy,
      cashDue: plan.total,
      standardCost: fuelBill(Math.ceil(plan.need), plan.price),
      storedAfter: plan.arrival,
    }
  }
  return quoteTripFuel(fuelInput(state, destId))
}

/** Credits due to leave for a planet, after what is already in the tank. */
export function travelCost(state: GameState, destId: string, rules: Rules = 'classic'): number {
  return tripFuel(state, destId, rules).cashDue
}

/**
 * Units set aside for the trip under way. Worked out rather than saved: the
 * engine cannot be changed in flight. Never less than was paid for.
 */
export function flightReserve(
  state: GameState,
  trip: Pick<Journey, 'originPlanetId' | 'destinationPlanetId' | 'fuelPaid'>,
): number {
  return Math.max(trip.fuelPaid, routeFuelUnits(trip.originPlanetId, trip.destinationPlanetId, engineRating(state.ship)))
}

export const IN_FLIGHT = 'Your truck is in flight. Wait until it docks.'

export function canTravel(
  state: GameState,
  destId: string,
  rules: Rules = 'classic',
): { ok: boolean; reason?: string } {
  const from = PLANET_MAP[state.planetId]
  const to = PLANET_MAP[destId]
  if (!from || !to) return { ok: false, reason: 'Unknown destination.' }
  if (from.id === to.id) return { ok: false, reason: 'Already docked here.' }
  // A jump already under way has to be finished before another one can start.
  // The ship is between planets, so there is nowhere to set off from.
  if (state.pendingEncounter) {
    return { ok: false, reason: 'An encounter is still unresolved mid-jump.' }
  }
  if (state.journey) return { ok: false, reason: IN_FLIGHT }
  if (rules === 'chill') {
    const { refusal } = tripPlan(state, destId)
    return refusal ? { ok: false, reason: refusal } : { ok: true }
  }
  const cost = travelCost(state, destId)
  if (cost > state.credits) {
    return { ok: false, reason: `Not enough credits for fuel (${cost} cr).` }
  }
  return { ok: true }
}

export interface TravelResult {
  state: GameState
  error?: string
  toId?: string
  fromName?: string
  toName?: string
  distanceLy?: number
  /** Credits paid for fuel at departure. */
  fuelCost?: number
  /** Credits paid to a hypergate, instead of fuel. */
  toll?: number
  /** Everything about the trip's fuel: used, from the tank, topped up, left. */
  fuel?: TripFuelSummary
  /** Garage work paid for on the way. */
  repairs?: RepairReceipt[]
  days?: number
  arriveDay?: number
  /** Speeding fines and warnings on a highway flight, already paid. */
  fines?: FineReceipt[]
  /** Set when the trip ended in a collision and `toId` is the port the ship was towed to. */
  recovery?: RecoveryReport
  /** What the player agreed to on the way, one sentence each. */
  notes?: string[]
  /**
   * Set when the jump was interrupted: the ship has left, and the encounter is
   * waiting to be played out. There is no arrival until it is.
   */
  encounter?: PendingEncounter
}

export interface EncounterResolution {
  state: GameState
  error?: string
  result?: EncounterResult
  /** Past-tense phrase for the log: "assisted a damaged freighter". */
  log?: string
  /** What the flight cost, for the arrival report and the log. */
  travel?: TravelResult
}

export interface Departure {
  /** The save with the fuel charged and the trip counted. */
  state: GameState
  from: Planet
  to: Planet
  days: number
  cost: number
  fuel: TripFuelSummary
}

/**
 * Why the ship cannot set off at all, or null.
 *
 * Same guard as `canTravel`, in the service rather than only in the UI: a
 * stale button must not be able to start a second flight out of a jump that
 * has already burned its fuel.
 */
export function cannotLeave(state: GameState, destId: string): string | null {
  if (!PLANET_MAP[state.planetId] || !PLANET_MAP[destId] || state.planetId === destId) return 'Invalid destination.'
  if (state.pendingEncounter) return 'An encounter is still unresolved mid-jump.'
  return state.journey ? IN_FLIGHT : null
}

/**
 * The bill for leaving, paid once: fuel, and one more trip on the count.
 *
 * Every way of setting off comes through here, so a ship that is already on its
 * way - in a jump or on the highway - cannot leave a second time and cannot be
 * charged twice.
 */
export function depart(state: GameState, destId: string): Departure | { error: string } {
  const blocked = cannotLeave(state, destId)
  if (blocked) return { error: blocked }
  const from = PLANET_MAP[state.planetId]
  const to = PLANET_MAP[destId]
  const booked = bookTripFuel({ ...fuelInput(state, destId), credits: state.credits })
  if (!booked.ok) return { error: booked.reason }
  return {
    state: {
      ...state,
      credits: booked.credits,
      ship: { ...state.ship, propulsionUnits: booked.stored },
      stats: {
        ...state.stats,
        // Counted once, when the ship leaves. Arriving never counts it again.
        tripsMade: state.stats.tripsMade + 1,
      },
    },
    from,
    to,
    days: distanceBetween(from, to),
    cost: booked.flight.paid,
    fuel: summariseTripFuel(booked.flight, [], booked.stored),
  }
}

/**
 * Flies the days still to go and docks.
 *
 * Contracts settle once, on arrival, not once per day in transit: a contract
 * that expired on the way is a single failure with a single log line wherever
 * the ship ends up. Settling here also means new work is offered by the planet
 * the player actually reached.
 */
export function arrive(state: GameState, destId: string, daysLeft: number): GameState {
  let next = state
  for (let i = 0; i < daysLeft; i++) next = advanceDay(next, destId)
  // A marked port has served its purpose once the ship is there.
  const markedPlanetId = next.markedPlanetId === destId ? null : next.markedPlanetId
  // A premium that fell due on the way is asked for here, with the delivery paid: until now the money was in the hold.
  return billPremiums(settleContracts({ ...next, planetId: destId, markedPlanetId }))
}

/**
 * Flies a jump, and occasionally not all the way.
 *
 * A quiet journey is the original behaviour: fuel is charged, every day in
 * transit advances the markets, and the contracts settle once on arrival.
 *
 * An interrupted one is the same jump with a checkpoint in it. The ship leaves,
 * the fuel is spent, the days flown so far are advanced - and the flight stops
 * where it is, with the encounter waiting in `pendingEncounter`. `planetId` stays
 * the origin: the player has not arrived, and the market panel behind the modal
 * is still the one they left. The rest of the jump is flown by
 * `resolveEncounter`, which is also the only thing that can complete it - so a
 * reload mid-jump resumes the same encounter on the same day rather than
 * arriving somewhere the player never chose to resolve.
 */
export function travel(
  state: GameState,
  destId: string,
): TravelResult {
  const departure = depart(billBeforeLeaving(state), destId)
  if ('error' in departure) return { state, error: departure.error }
  const { state: departed, from, to, days, cost, fuel } = departure

  const encounter = rollEncounter(state, destId, days, cost)
  if (encounter) {
    let partial = departed
    const flown = encounterDaysFlown(encounter)
    for (let i = 0; i < flown; i++) {
      partial = advanceDay(partial, to.id)
    }
    return {
      state: { ...partial, pendingEncounter: encounter },
      encounter,
      toId: to.id,
      fromName: from.name,
      toName: to.name,
      distanceLy: days,
      fuelCost: cost,
      fuel,
      days,
    }
  }

  const next = arrive(departed, to.id, days)
  return {
    state: next,
    toId: to.id,
    fromName: from.name,
    toName: to.name,
    distanceLy: days,
    fuelCost: cost,
    fuel,
    days,
    arriveDay: next.day,
  }
}

/**
 * Plays out a pending encounter and lands the ship.
 *
 * The encounter's outcome is applied first - including any day it costs, which
 * goes through `advanceDay` and so moves markets, market events and contract
 * deadlines exactly as a waited day does. The remaining days of the jump are
 * then flown and the contracts settle on arrival, so the player lands with the
 * markets they actually flew into.
 *
 * Guards, all of them in here rather than in the modal: no encounter means
 * nothing to resolve; a choice that is not on offer is refused; a choice that
 * cannot be afforded is refused rather than clamped; and resolving clears the
 * pending record in the same write as its outcome, so it cannot be claimed
 * twice - by a double click, or by a save reloaded before the write landed.
 */
export function resolveEncounter(
  state: GameState,
  choiceId: string,
): EncounterResolution {
  const pending = state.pendingEncounter
  if (!pending) return { state, error: 'There is no encounter waiting.' }

  const chosen = chooseEncounter(state, choiceId)
  if (chosen.error || !chosen.result) {
    return { state, error: chosen.error ?? 'That choice cannot be taken.' }
  }

  const from = PLANET_MAP[pending.originPlanetId]
  const to = PLANET_MAP[pending.destinationPlanetId]

  // Whatever is left of the flight, after the days the encounter itself spent.
  const remaining = Math.max(0, pending.journeyDays - encounterDaysFlown(pending))
  const next = arrive(chosen.state, pending.destinationPlanetId, remaining)

  return {
    state: next,
    result: chosen.result,
    log: chosen.log,
    travel: {
      state: next,
      toId: pending.destinationPlanetId,
      fromName: from?.name ?? pending.originPlanetId,
      toName: to?.name ?? pending.destinationPlanetId,
      distanceLy: pending.journeyDays,
      fuelCost: pending.fuelCost,
      fuel: summariseTripFuel(
        { reserved: flightReserve(state, { ...pending, fuelPaid: pending.fuelCost }), paid: pending.fuelCost },
        [],
        next.ship.propulsionUnits,
      ),
      days: next.day - pending.departureDay,
      arriveDay: next.day,
    },
  }
}