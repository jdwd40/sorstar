/**
 * How worn the engine is, what that costs a pilot, and what a garage charges to
 * put it right.
 *
 * Wear comes from one thing: holding the engine at high load for longer than a
 * pass takes. The autopilot never does, so a trader who leaves the controls
 * alone never needs a garage. And wear takes away one thing: how quickly the
 * ship builds speed beyond the timetable. Speed itself, the autopilot, braking,
 * steering and docking are out of its reach.
 */

export const FULL_CONDITION = 100

/**
 * Share of the engine's extra pace that counts as high load. 0 is the
 * timetable, 1 flat out. On the standard road, holding the speed limit is 0.5.
 */
export const HIGH_LOAD = 0.4

/** High load the engine shrugs off before it starts to wear. A pass fits inside. */
export const STRAIN_GRACE_MS = 20_000

/** Percentage points lost per second flat out, once past the grace. Scales with load. */
export const WEAR_PER_SECOND = 0.2

/** What is left of the extra acceleration at 0% condition. */
export const WORN_OUT_ACCELERATION = 0.5

/** The garage's one service: a credit for each of these many points, rounded up. */
export const REPAIR_STEP_POINTS = 5
export const REPAIR_STEP_PRICE = 1

/** Slack for wear that was added up a frame at a time. */
const ROUNDING = 1e-9

const clamp = (v: number, low: number, high: number): number => Math.min(high, Math.max(low, v))

export interface EngineWear {
  /** 0 to 100, kept to the fraction. Belongs to the ship. */
  condition: number
  /** High load not yet rested off, up to the grace. Belongs to the flight. */
  strainMs: number
}

/** Condition read from a save. Missing, as in every older save, means as new. */
export function cleanCondition(raw: unknown): number {
  return typeof raw === 'number' && Number.isFinite(raw) ? clamp(raw, 0, FULL_CONDITION) : FULL_CONDITION
}

export function cleanStrainMs(raw: unknown): number {
  return typeof raw === 'number' && Number.isFinite(raw) ? clamp(raw, 0, STRAIN_GRACE_MS) : 0
}

/** Whole percent for the instruments. Never shows full for an engine that is not. */
export function conditionPercent(condition: number): number {
  return Math.floor(cleanCondition(condition) + ROUNDING)
}

/**
 * How hard the engine is working, 0 to 1. Pace is speed as a multiple of the
 * timetable, and `topPace` the most this ship can do in good order. The
 * autopilot holds a pace of 1 at most, which is no load at all.
 */
export function engineLoad(pace: number, topPace: number): number {
  if (!(topPace > 1) || !Number.isFinite(pace)) return 0
  return clamp((pace - 1) / (topPace - 1), 0, 1)
}

/**
 * Wear after holding one load for some time.
 *
 * Below high load the engine rests, and wins back its grace as fast as it spent
 * it. How the time is sliced does not matter, so a slow phone wears an engine
 * as fast as a fast one.
 */
export function wearEngine(wear: EngineWear, load: number, elapsedMs: number): EngineWear {
  const condition = cleanCondition(wear.condition)
  const strainMs = cleanStrainMs(wear.strainMs)
  const elapsed = Number.isFinite(elapsedMs) && elapsedMs > 0 ? elapsedMs : 0
  if (!(load >= HIGH_LOAD)) return { condition, strainMs: Math.max(0, strainMs - elapsed) }
  const strained = strainMs + elapsed
  const wearingMs = Math.max(0, strained - STRAIN_GRACE_MS)
  const lost = (wearingMs / 1000) * WEAR_PER_SECOND * Math.min(1, load)
  return { condition: Math.max(0, condition - lost), strainMs: Math.min(STRAIN_GRACE_MS, strained) }
}

/** What condition leaves of the acceleration a pilot overtakes with. 1 is all of it. */
export function overtakingMultiplier(condition: number): number {
  const share = cleanCondition(condition) / FULL_CONDITION
  return WORN_OUT_ACCELERATION + (1 - WORN_OUT_ACCELERATION) * share
}

/**
 * How quickly pace builds, per second, on an engine in this condition.
 *
 * Up to the timetable's own pace it is untouched: that is the autopilot getting
 * under way again after a stop, and it must not depend on repairs. Only the
 * build-up beyond it is reduced. Shedding pace is braking and never comes here.
 */
export function paceGain(healthyGain: number, pace: number, condition: number): number {
  return pace < 1 ? healthyGain : healthyGain * overtakingMultiplier(condition)
}

/** What a full service costs from here. Used for the quote and for the payment. */
export function repairCost(condition: number): number {
  const missing = FULL_CONDITION - cleanCondition(condition)
  return Math.max(0, Math.ceil(missing / REPAIR_STEP_POINTS - ROUNDING)) * REPAIR_STEP_PRICE
}

export interface GarageVisit {
  credits: number
  condition: number
  /** Names this stop on this journey, so an offer cannot be used at another. */
  visitId: string
  /** Services already paid for on this visit, counted from the saved receipts. */
  repairsDone: number
}

export interface RepairOffer {
  /** Good for one payment. */
  id: string
  cost: number
  credits: number
  /** Whole percent, before and after. */
  conditionNow: number
  conditionAfter: number
  /** Overtaking acceleration as a share of a healthy engine's, before and after. */
  accelerationNow: number
  accelerationAfter: number
  /** Why it cannot be paid for, in words for the player. Null when it can. */
  refusal: string | null
}

export function quoteRepair(visit: GarageVisit): RepairOffer {
  const cost = repairCost(visit.condition)
  let refusal: string | null = null
  if (cost === 0) refusal = 'The engine is already in full condition.'
  else if (cost > visit.credits) refusal = `Not enough credits (${cost} cr required).`
  return {
    id: `${visit.visitId}/repair#${visit.repairsDone + 1}`,
    cost,
    credits: visit.credits,
    conditionNow: conditionPercent(visit.condition),
    conditionAfter: FULL_CONDITION,
    accelerationNow: overtakingMultiplier(visit.condition),
    accelerationAfter: overtakingMultiplier(FULL_CONDITION),
    refusal,
  }
}

/** Kept with the journey and itemised on arrival. */
export interface RepairReceipt {
  kind: 'repair'
  /** The id of the offer that was paid for. */
  id: string
  cost: number
  /** Whole percent, before and after. */
  conditionBefore: number
  conditionAfter: number
}

/** Repair receipts read from a save, for the journey it is on. See `cleanReceipts`. */
export function cleanRepairs(raw: unknown, journeyId: string | null): RepairReceipt[] {
  const out: RepairReceipt[] = []
  if (journeyId === null) return out
  const whole = (v: unknown, high: number): number =>
    typeof v === 'number' && Number.isFinite(v) ? Math.floor(clamp(v, 0, high)) : 0
  for (const entry of Array.isArray(raw) ? (raw as unknown[]) : []) {
    const { kind, id, cost, conditionBefore } = (entry ?? {}) as Partial<Record<keyof RepairReceipt, unknown>>
    if (kind !== 'repair' || typeof id !== 'string' || !id.startsWith(`${journeyId}/`)) continue
    if (out.some((r) => r.id === id)) continue
    out.push({
      kind,
      id,
      cost: whole(cost, repairCost(0)),
      conditionBefore: whole(conditionBefore, FULL_CONDITION),
      conditionAfter: FULL_CONDITION,
    })
  }
  return out
}

export type Repair =
  | { ok: true; credits: number; condition: number; receipt: RepairReceipt }
  | { ok: false; reason: string }

/**
 * Pays for the service the player confirmed and restores the engine's
 * condition, and nothing else. A second tap names an offer already paid for,
 * and is refused. The credits, the condition and the receipt have to be saved
 * in one write.
 */
export function payForRepair(visit: GarageVisit, offerId: string): Repair {
  const offer = quoteRepair(visit)
  if (offerId !== offer.id) return { ok: false, reason: 'That service is no longer on offer.' }
  if (offer.refusal) return { ok: false, reason: offer.refusal }
  return {
    ok: true,
    credits: visit.credits - offer.cost,
    condition: FULL_CONDITION,
    receipt: {
      kind: 'repair',
      id: offer.id,
      cost: offer.cost,
      conditionBefore: offer.conditionNow,
      conditionAfter: offer.conditionAfter,
    },
  }
}
