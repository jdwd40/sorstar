import type { GameState, VoyageIncident } from '../types/game'
import type { Fault, Incident } from '../types/incident'
import { VEHICLE_MODELS, incidentOf, type Contact, type CrashScene, type IncidentEvidence } from '../flight'
import { policyInForce } from './insuranceService'
import { ledgerId } from './ledgerService'

/**
 * A collision as part of the save (#53). The first contact on a trip is written
 * down once and holds the flight where it is: no more road, no more fuel, no
 * second record, whoever has the controls. What follows it is recovery (#54).
 *
 * It lives in `state.voyage`, which an older build hands on whole.
 */

/** The collision the flight under way has had, if any. */
export const incidentUnderWay = (state: Pick<GameState, 'journey' | 'voyage'>): VoyageIncident | null =>
  (state.journey && state.voyage?.tripId === state.journey.id && state.voyage.incident) || null

/**
 * Writes down a contact and stops the ship. Nothing else about the trip is
 * touched: the destination, the hold, the fuel left and the road covered are
 * all still there. The same state back if there is no flight for it, or it has
 * had its collision already, or no pilot has the ship.
 *
 * A stop the ship was making for is not made and so not paid for. An offence a
 * patrol had confirmed and not yet dealt with goes with the record.
 */
export function recordContact(state: GameState, contact: Contact, now: number): GameState {
  const { journey, voyage } = state
  if (!journey || voyage?.tripId !== journey.id || voyage.rules !== 'chill' || voyage.incident) return state
  // The autopilot never collides, whatever a screen that is a frame behind may think it saw.
  if (journey.control !== 'manual') return state
  const { patrol } = journey.roadside
  const record = incidentOf(contact, {
    id: ledgerId.incident(journey.id, 1),
    tripId: journey.id,
    day: state.day,
    routeId: journey.flight.routeId,
    policyId: policyInForce(state)?.id ?? null,
    offenceId: patrol.offence?.id ?? null,
  })
  return {
    ...state,
    voyage: { ...voyage, incident: { record, ms: 0 } },
    journey: {
      ...journey,
      flight: { ...journey.flight, speed: 0, pace: 0 },
      control: 'autopilot',
      checkpointAt: now,
    },
  }
}

/** The collision as the road needs it, or null if the save has lost what was seen. */
export function sceneOf(record: Incident, ms: number): CrashScene | null {
  const seen = record.evidence as Partial<IncidentEvidence> | null
  const other = seen?.vehicle
  const figures = [seen?.lane, seen?.lateral, other?.id, other?.distance, other?.lateral, other?.lane, other?.length, other?.width]
  if (!seen || !other || !figures.every((n) => typeof n === 'number' && Number.isFinite(n))) return null
  if (other.model && !VEHICLE_MODELS[other.model]) return null
  const speed = seen.samples?.[seen.samples.length - 1]?.ship?.speed
  return {
    id: record.id,
    distance: record.distance,
    lane: seen.lane!,
    lateral: seen.lateral!,
    speed: typeof speed === 'number' && speed > 0 ? speed : 0,
    other,
    ms,
  }
}

const FAULTS: readonly Fault[] = ['player', 'npc', 'unresolved']
const number = (v: unknown, low: number, high: number, or: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(high, Math.max(low, v)) : or
const text = (v: unknown): string => (typeof v === 'string' ? v : '')

/**
 * A collision read from a save. One that has its id is kept however damaged the
 * rest is, or a reload would make it never have happened; what cannot be read is
 * never held against the player.
 */
export function cleanIncident(raw: unknown, tripId: string): VoyageIncident | undefined {
  const { record, ms, ...later } = (raw && typeof raw === 'object' ? raw : {}) as Partial<Record<keyof VoyageIncident, unknown>>
  if (!record || typeof record !== 'object') return undefined
  const saved = record as Partial<Record<keyof Incident, unknown>>
  const id = ledgerId.incident(tripId, 1)
  if (saved.id !== id) return undefined
  const other = (saved.otherVehicle ?? {}) as { class?: unknown; name?: unknown }
  return {
    ...later,
    record: {
      ...(record as Incident),
      id,
      tripId,
      day: Math.floor(number(saved.day, 0, Number.MAX_SAFE_INTEGER, 0)),
      kind: saved.kind === 'side' ? 'side' : 'rear',
      fault: FAULTS.includes(saved.fault as Fault) ? (saved.fault as Fault) : 'unresolved',
      reason: text(saved.reason) || 'There was a collision.',
      energy: number(saved.energy, 0, 1, 0),
      routeId: text(saved.routeId),
      distance: number(saved.distance, 0, Number.MAX_SAFE_INTEGER, 0),
      level: number(saved.level, -9, 9, 0),
      otherVehicle: { class: text(other.class), name: text(other.name) || 'Another vehicle' },
      policyId: text(saved.policyId) || null,
      offenceId: text(saved.offenceId) || null,
    },
    ms: number(ms, 0, Number.MAX_SAFE_INTEGER, 0),
  }
}
