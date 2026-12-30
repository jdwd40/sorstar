/**
 * The incident record shared by crashes (#53), recovery (#54), insurance (#55)
 * and the way back from debt (#56). Change it only by agreement on the team board. All
 * money is whole credits.
 */
import type { CommodityId } from './game'

export type Fault = 'player' | 'npc' | 'unresolved'

/** #53 makes one per crash. */
export interface Incident {
  /** `ledgerId.incident(tripId, n)`. */
  id: string
  tripId: string
  day: number
  kind: 'rear' | 'side'
  fault: Fault
  /** In words for the player. */
  reason: string
  /** Speeds, gap, signals and lanes over a short window. #53 decides its shape. */
  evidence: unknown
  /** 0 to 1. */
  energy: number
  routeId: string
  distance: number
  level: number
  otherVehicle: { class: string; name: string }
  /** The policy in force at that moment (`policyInForce`), or null. */
  policyId: string | null
  /** A separate traffic offence, if one was witnessed. */
  offenceId: string | null
}

/** #54 works it out from the incident, once. Each amount is 0 or more. */
export interface IncidentStatement {
  recovery: number
  ownRepairs: number
  /** Only if the player is at fault. */
  thirdParty: number
  /** Value of the goods lost, at cost. */
  cargoLoss: number
  cargoUnits: Partial<Record<CommodityId, number>>
  fines: number
  port: string
  day: number
}

export interface ClaimLine {
  gross: number
  /** Met by the player's insurer, after the excess. */
  covered: number
  /** Met by the other side. */
  byOther: number
}

export type LossName = 'recovery' | 'ownRepairs' | 'thirdParty' | 'cargoLoss' | 'fines'

/** #55 works it out from a statement and a policy, once. */
export interface ClaimSettlement {
  /** `ledgerId.claim(incidentId)`. */
  id: string
  incidentId: string
  /** The policy that answered it, or null if none covered that day. */
  policyId: string | null
  fault: Fault
  day: number
  lines: Record<LossName, ClaimLine>
  /** What the excess took off. */
  excess: number
  /** From the player's insurer, all told. */
  payout: number
  /** From the other side, all told. */
  otherPayout: number
  /** Cash back to the player for lost cargo. */
  reimbursement: number
  /** Bills left for the player: recovery, repairs, third party and fines. What cannot be paid is a `Debt`. */
  remaining: number
}

export type Cover = 'third-party' | 'comprehensive'

export interface PolicyTerms {
  excess: number
  thirdPartyLimit: number
  /** Own repairs and recovery together. 0 on third-party cover. */
  hullLimit: number
  /** 0 without cargo cover. */
  cargoLimit: number
}

/** One policy. Its terms never change: different terms are a different policy. */
export interface Policy {
  /** `ledgerId.policy(...)`. */
  id: string
  insurerId: string
  cover: Cover
  cargo: boolean
  terms: PolicyTerms
  /** The cab and trailer it was quoted on: the ship's `className`. */
  hull: string
  startDay: number
  /** The first day not paid for: the next payment falls due then. */
  paidThrough: number
  /** What the last period cost. */
  premium: number
  /** Periods billed. */
  periods: number
  renews: boolean
  /** A claim has been made since the last bill. */
  claimed: boolean
  /** The payment day the pilot has been told is unpaid. Cover holds in port until the ship leaves (#145). */
  noticed?: number
  ended?: 'cancelled' | 'lapsed' | 'replaced' | 'requote'
  endedDay?: number
}

export interface Insurance {
  /** Policies ever bought: keeps their ids apart. */
  sold: number
  /** The latest few, oldest first. */
  policies: Policy[]
  /** Days of at-fault claims. */
  faultDays: number[]
  /** No-claims steps earned, 0 to 3. */
  noClaims: number
  claims: ClaimSettlement[]
}
