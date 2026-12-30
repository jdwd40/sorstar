/**
 * Insurers, policies, premiums and claims (#55).
 *
 * Nothing here runs unless a player has bought a policy, so a calm career never
 * needs one. Premiums fall due every 30 days. One that falls due in flight is
 * asked for after the ship has docked and been paid (`arrive`), since until then
 * the money is in the hold; one that falls due in port is asked for that day.
 * There is no borrowing: a premium that cannot be paid from free money, keeping
 * the fare out of port, is asked for again at each sale and delivery and when
 * the ship leaves, and lapses the policy if it is still unpaid then (#145).
 *
 * Money for a premium moves here, through `settle`. A claim is only worked out
 * and recorded here: recovery (#54) settles it together with the rest of the
 * bill, as `reimbursement - paid` under `ledgerId.claim(incidentId)`.
 */
import type { GameState, Rules } from '../types/game'
import type { ClaimLine, ClaimSettlement, Cover, Incident, IncidentStatement, Insurance, LossName, Policy, PolicyTerms } from '../types/incident'
import { withLog } from '../data/gameData'
import { cheapestFuelOut } from '../flight/patrol'
import { cheapestWayOut, tankOf } from './fuelService'
import { balanceSheet } from './gameService'
import { ledgerId, settle } from './ledgerService'
import { cargoStep, engineStep } from './shipService'

export const PERIOD_DAYS = 30
export const MAX_NO_CLAIMS = 3
/** Off the premium for each no-claims step. */
export const NO_CLAIMS_STEP = 0.1
/** On the premium for each at-fault claim in the last `FAULT_MEMORY_DAYS`, up to two. */
export const FAULT_LOADING = 0.25
export const FAULT_MEMORY_DAYS = 90
const KEPT_POLICIES = 6
const KEPT_CLAIMS = 10

interface Price extends PolicyTerms {
  premium: number
}

export interface Insurer {
  id: string
  name: string
  blurb: string
  thirdParty: Price
  comprehensive: Price
  cargo: { premium: number; limit: number }
}

export const INSURERS: readonly Insurer[] = [
  {
    id: 'beacon',
    name: 'Beacon Mutual',
    blurb: 'Cheap to hold. A high excess and modest limits.',
    thirdParty: { premium: 25, excess: 60, thirdPartyLimit: 600, hullLimit: 0, cargoLimit: 0 },
    comprehensive: { premium: 70, excess: 80, thirdPartyLimit: 600, hullLimit: 500, cargoLimit: 0 },
    cargo: { premium: 25, limit: 300 },
  },
  {
    id: 'aegis',
    name: 'Aegis Assurance',
    blurb: 'Dearer each month. A low excess and high limits.',
    thirdParty: { premium: 40, excess: 25, thirdPartyLimit: 2000, hullLimit: 0, cargoLimit: 0 },
    comprehensive: { premium: 115, excess: 30, thirdPartyLimit: 2000, hullLimit: 2000, cargoLimit: 0 },
    cargo: { premium: 45, limit: 1500 },
  },
]

export const EXCLUSIONS: readonly string[] = [
  'Fines are never covered.',
  'No cover for anything before the policy starts or after it lapses.',
  'Own repairs and recovery are not covered on a different cab or trailer from the ones quoted.',
  'No payout is ever more than the loss, and the same loss is never paid twice.',
]

export const LAPSE_RULE =
  `A premium is due every ${PERIOD_DAYS} days. One that falls due in flight is taken after you dock and are paid. ` +
  'If your free money cannot pay it and still leave the fare out of port, it is taken as soon as a sale or a delivery covers it. ' +
  'Still unpaid when you leave port, the policy lapses. Nothing is borrowed. Cancelling stops renewal; cover runs to the next payment day with no refund.'

export const emptyInsurance = (): Insurance => ({ sold: 0, policies: [], faultDays: [], noClaims: 0, claims: [] })

const of = (state: Pick<GameState, 'insurance'>): Insurance => state.insurance ?? emptyInsurance()

export interface Quote {
  insurerId: string
  cover: Cover
  cargo: boolean
  terms: PolicyTerms
  hull: string
  /** For each period of 30 days, the first paid now. */
  premium: number
  noClaims: number
  recentFaults: number
}

const recentFaults = (insurance: Insurance, day: number): number =>
  Math.min(2, insurance.faultDays.filter((d) => day - d < FAULT_MEMORY_DAYS).length)

function price(state: GameState, insurer: Insurer, cover: Cover, cargo: boolean, noClaims: number): number {
  const plan = cover === 'comprehensive' ? insurer.comprehensive : insurer.thirdParty
  // A better ship is worth more to put right.
  const hull = 1 + (engineStep(state.ship) + cargoStep(state.ship)) / 100
  const base = plan.premium * (cover === 'comprehensive' ? hull : 1) + (cargo ? insurer.cargo.premium : 0)
  const factor = (1 - NO_CLAIMS_STEP * noClaims) * (1 + FAULT_LOADING * recentFaults(of(state), state.day))
  return Math.max(1, Math.round(base * factor))
}

export function quote(state: GameState, insurerId: string, cover: Cover, cargo: boolean): Quote | null {
  const insurer = INSURERS.find((i) => i.id === insurerId)
  if (!insurer) return null
  const { excess, thirdPartyLimit, hullLimit } = cover === 'comprehensive' ? insurer.comprehensive : insurer.thirdParty
  const insurance = of(state)
  return {
    insurerId,
    cover,
    cargo,
    terms: { excess, thirdPartyLimit, hullLimit, cargoLimit: cargo ? insurer.cargo.limit : 0 },
    hull: state.ship.className,
    premium: price(state, insurer, cover, cargo, insurance.noClaims),
    noClaims: insurance.noClaims,
    recentFaults: recentFaults(insurance, state.day),
  }
}

/** Cover holds past the payment day for as long as the premium is still being asked for: `renews`, and not ended. */
const covers = (p: Policy, day: number): boolean =>
  day >= p.startDay && (day < p.paidThrough || (p.renews && !p.ended)) && !(p.ended === 'replaced' && day > (p.endedDay ?? day))

/** The policy covering this day, newest first. What a new incident records. */
export function policyInForce(state: Pick<GameState, 'insurance' | 'day'>, day = state.day): Policy | null {
  return [...of(state).policies].reverse().find((p) => p.ended !== 'replaced' && covers(p, day)) ?? null
}

/**
 * The cheapest fare out of `port` with what is in the tank, under whichever
 * fuel rules asks more: a premium paid today must strand neither pilot.
 */
export const fareOut = (state: GameState, port: string): number =>
  Math.max(
    cheapestFuelOut(port, state.ship.engineLevel, state.ship.propulsionUnits),
    cheapestWayOut(port, state.ship, tankOf(state.ship)),
  )

/** Money a premium may take: not what is set aside for the trip, nor the cheapest fare out of port. */
const spare = (state: GameState, port: string): number => balanceSheet(state).available - fareOut(state, port)

const withInsurance = (state: GameState, change: Partial<Insurance>): GameState => ({
  ...state,
  insurance: { ...of(state), ...change },
})

const replacePolicy = (policies: Policy[], next: Policy): Policy[] => policies.map((p) => (p.id === next.id ? next : p))

const insurerName = (id: string): string => INSURERS.find((i) => i.id === id)?.name ?? id

/** Buys the quote the player confirmed. It replaces any policy held. */
export function buyPolicy(state: GameState, confirmed: Quote, rules: Rules): { state: GameState; error?: string } {
  if (rules !== 'chill') return { state, error: 'Insurance is not on offer.' }
  if (state.journey || state.pendingEncounter) return { state, error: 'Insurance is sold in port.' }
  const now = quote(state, confirmed.insurerId, confirmed.cover, confirmed.cargo)
  if (!now || JSON.stringify(now) !== JSON.stringify(confirmed)) {
    return { state, error: 'That quote is out of date. Please look again.' }
  }
  const held = policyInForce(state)
  if (
    held &&
    held.renews &&
    held.insurerId === now.insurerId &&
    held.cover === now.cover &&
    held.cargo === now.cargo &&
    held.hull === now.hull
  ) {
    return { state, error: 'You already hold this cover.' }
  }
  if (now.premium > spare(state, state.planetId)) {
    return { state, error: `Not enough free credits (${now.premium} cr, keeping the fare out of port).` }
  }
  const insurance = of(state)
  const id = `${ledgerId.policy(now.insurerId, state.day)}#${insurance.sold + 1}`
  const policy: Policy = {
    id,
    insurerId: now.insurerId,
    cover: now.cover,
    cargo: now.cargo,
    terms: now.terms,
    hull: now.hull,
    startDay: state.day,
    paidThrough: state.day + PERIOD_DAYS,
    premium: now.premium,
    periods: 1,
    renews: true,
    claimed: false,
  }
  const text = `${insurerName(now.insurerId)} ${now.cover}${now.cargo ? ' and cargo' : ''} cover: ${now.premium} cr, next payment day ${policy.paidThrough}.`
  const paid = settle(state, { id: ledgerId.premium(id, 1), kind: 'premium', amount: -now.premium, text }, (after) => {
    const old = insurance.policies.map((p) =>
      covers(p, state.day) && p.ended !== 'replaced' ? { ...p, renews: false, ended: 'replaced' as const, endedDay: state.day } : p,
    )
    return withInsurance(after, { sold: insurance.sold + 1, policies: [...old, policy].slice(-KEPT_POLICIES) })
  })
  return paid.applied ? { state: withLog(paid.state, '🛡️', text) } : { state, error: paid.error }
}

/** Stops renewal. Cover runs to the next payment day. */
export function cancelPolicy(state: GameState): { state: GameState; error?: string } {
  if (!policyInForce(state)?.renews) return { state, error: 'There is no policy to cancel.' }
  if (premiumOwed(state) && (state.journey || state.pendingEncounter)) {
    return { state, error: 'A premium is due. Cancel in port.' }
  }
  // A period that has begun is owed: it is asked for before the renewal stops.
  const asked = billPremiums(state)
  const held = policyInForce(asked)
  if (!held || !held.renews) return { state: asked }
  const unpaid = asked.day >= held.paidThrough
  const next: Policy = { ...held, renews: false, ended: 'cancelled', endedDay: asked.day }
  return {
    state: withLog(
      withInsurance(asked, { policies: replacePolicy(of(asked).policies, next) }),
      '🛡️',
      unpaid
        ? `${insurerName(held.insurerId)} policy cancelled with a premium unpaid. Cover has ended.`
        : `${insurerName(held.insurerId)} policy cancelled. Cover ends on day ${held.paidThrough}.`,
    ),
  }
}

/** When a premium is being asked for. */
export type Billing =
  /** Days passing on the way: nothing is asked for until the ship has docked and been paid. */
  | 'flight'
  /** In port: taken if it can be. If not, the pilot is told once and cover holds. */
  | 'port'
  /** Setting off: taken if it can be, and the policy lapses if not. */
  | 'leaving'

/** The premium being asked for now, at today's price, or null. For the screens. */
export function premiumOwed(state: GameState): { policy: Policy; premium: number } | null {
  const policy = of(state).policies.find((p) => p.renews && !p.ended && state.day >= p.paidThrough)
  const insurer = policy && INSURERS.find((i) => i.id === policy.insurerId)
  if (!policy || !insurer) return null
  const noClaims = policy.claimed ? of(state).noClaims : Math.min(MAX_NO_CLAIMS, of(state).noClaims + 1)
  return { policy, premium: price(state, insurer, policy.cover, policy.cargo, noClaims) }
}

/**
 * Asks, as the ship sets off, for whatever is still owed. Every way of leaving
 * port calls it first, so nobody flies on cover that has not been paid for.
 */
export const billBeforeLeaving = (state: GameState): GameState => billPremiums(state, state.planetId, 'leaving')

/**
 * Bills whatever has fallen due by the save's day. Called by `advanceDay`, by
 * `arrive` once the ship is in and paid, and by everything that leaves port, so
 * waiting, flights, gates and delays all bill the same periods, each once. `port`
 * is where the ship is, or is bound for while days pass in flight.
 */
export function billPremiums(
  state: GameState,
  port = state.planetId,
  when: Billing = port === state.planetId ? 'port' : 'flight',
): GameState {
  // Nothing falls due while the pilot is away on a company job.
  if (!state.insurance || state.hardship?.working || when === 'flight') return state
  let next = state
  for (const { id } of state.insurance.policies) {
    for (;;) {
      const policy = of(next).policies.find((p) => p.id === id)
      if (!policy || !policy.renews || next.day < policy.paidThrough) break
      const end = (ended: 'lapsed' | 'requote', why: string) => {
        const done: Policy = { ...policy, renews: false, ended, endedDay: next.day }
        next = withLog(withInsurance(next, { policies: replacePolicy(of(next).policies, done) }), '🛡️', why)
      }
      const insurer = INSURERS.find((i) => i.id === policy.insurerId)
      if (!insurer || policy.hull !== next.ship.className) {
        end('requote', `${insurerName(policy.insurerId)} cover ended: a changed cab or trailer needs a new quote.`)
        break
      }
      const noClaims = policy.claimed ? of(next).noClaims : Math.min(MAX_NO_CLAIMS, of(next).noClaims + 1)
      const premium = price(next, insurer, policy.cover, policy.cargo, noClaims)
      if (premium > spare(next, port)) {
        if (when === 'leaving') {
          end('lapsed', `${insurer.name} cover lapsed: ${premium} cr was due and was not paid before leaving port.`)
        } else if (policy.noticed !== policy.paidThrough) {
          // Said once for each payment day, however long the ship sits.
          const told: Policy = { ...policy, noticed: policy.paidThrough }
          next = withLog(
            withInsurance(next, { policies: replacePolicy(of(next).policies, told) }),
            '🛡️',
            `${insurer.name} premium due: ${premium} cr, more than your free credits. Cover holds while you are in port. ` +
              'It is taken as soon as you have the money, and the cover lapses if it is still unpaid when you leave.',
          )
        }
        break
      }
      const periods = policy.periods + 1
      const renewed: Policy = { ...policy, premium, periods, paidThrough: policy.paidThrough + PERIOD_DAYS, claimed: false }
      const text = `${insurer.name} premium: ${premium} cr, next payment day ${renewed.paidThrough}.`
      const paid = settle(next, { id: ledgerId.premium(policy.id, periods), kind: 'premium', amount: -premium, text }, (after) =>
        withInsurance(after, { noClaims, policies: replacePolicy(of(after).policies, renewed) }),
      )
      if (!paid.applied) {
        // Paid before, by a copy of the save that has since lost the date.
        next = withInsurance(next, { policies: replacePolicy(of(next).policies, renewed) })
        continue
      }
      next = withLog(paid.state, '🛡️', text)
    }
  }
  return next
}

const LOSSES: readonly LossName[] = ['recovery', 'ownRepairs', 'thirdParty', 'cargoLoss', 'fines']

const whole = (v: number): number => (Number.isFinite(v) && v > 0 ? Math.floor(v) : 0)

/** What an incident comes to under the policy that was in force at the time. Pure: asking twice pays nothing. */
export function claimFor(
  state: Pick<GameState, 'insurance' | 'ship'>,
  incident: Pick<Incident, 'id' | 'day' | 'fault' | 'policyId'>,
  statement: IncidentStatement,
): ClaimSettlement {
  const policy = of(state).policies.find((p) => p.id === incident.policyId && covers(p, incident.day)) ?? null
  const lines = {} as Record<LossName, ClaimLine>
  for (const name of LOSSES) lines[name] = { gross: whole(statement[name]), covered: 0, byOther: 0 }
  // Nobody owes the other side anything unless the player was at fault.
  if (incident.fault !== 'player') lines.thirdParty.gross = 0

  if (incident.fault === 'npc') {
    for (const name of ['recovery', 'ownRepairs', 'cargoLoss'] as const) lines[name].byOther = lines[name].gross
  } else if (policy) {
    const share = (name: LossName, limit: number): number => {
      lines[name].covered = Math.min(lines[name].gross, limit)
      return limit - lines[name].covered
    }
    share('thirdParty', policy.terms.thirdPartyLimit)
    // Own damage is covered on the cab and trailer that were quoted, and no others.
    share('recovery', share('ownRepairs', policy.hull === state.ship.className ? policy.terms.hullLimit : 0))
    share('cargoLoss', policy.terms.cargoLimit)
  }

  // One excess a claim, taken off the bills first and the cargo last.
  let excess = policy ? policy.terms.excess : 0
  let taken = 0
  for (const name of ['thirdParty', 'ownRepairs', 'recovery', 'cargoLoss'] as const) {
    const off = Math.min(excess, lines[name].covered)
    lines[name].covered -= off
    excess -= off
    taken += off
  }

  const sum = (pick: (l: ClaimLine) => number, names: readonly LossName[] = LOSSES) =>
    names.reduce((total, name) => total + pick(lines[name]), 0)
  return {
    id: ledgerId.claim(incident.id),
    incidentId: incident.id,
    policyId: policy?.id ?? null,
    fault: incident.fault,
    day: statement.day,
    lines,
    excess: taken,
    payout: sum((l) => l.covered),
    otherPayout: sum((l) => l.byOther),
    reimbursement: lines.cargoLoss.covered + lines.cargoLoss.byOther,
    remaining: sum((l) => l.gross - l.covered - l.byOther, ['recovery', 'ownRepairs', 'thirdParty', 'fines']),
  }
}

export function claimSummary(s: ClaimSettlement): string {
  // Lost cargo is never a bill, so what nobody pays for it is named on its own.
  const { gross, covered, byOther } = s.lines.cargoLoss
  const lost = gross - covered - byOther
  return (
    `Claim: losses ${LOSSES.reduce((t, n) => t + s.lines[n].gross, 0)} cr, your insurer ${s.payout} cr, ` +
    `other side ${s.otherPayout} cr, excess ${s.excess} cr, you pay ${s.remaining} cr` +
    (lost > 0 ? `, cargo loss not covered ${lost} cr.` : '.')
  )
}

/**
 * Keeps a settled claim: the statement, the flight log and what it does to the
 * next renewal. Once per incident. Moves no money: use it inside the `change`
 * of the `settle` that pays the bill.
 */
export function recordClaim(state: GameState, settlement: ClaimSettlement): GameState {
  const insurance = of(state)
  if (insurance.claims.some((c) => c.id === settlement.id)) return state
  // Only a claim the player caused, and that was actually paid on, counts against them.
  const counts = settlement.fault === 'player' && settlement.payout > 0
  return withLog(
    withInsurance(state, {
      claims: [...insurance.claims, settlement].slice(-KEPT_CLAIMS),
      ...(counts
        ? {
            noClaims: 0,
            faultDays: [...insurance.faultDays, settlement.day].slice(-4),
            policies: insurance.policies.map((p) => (p.id === settlement.policyId || p.renews ? { ...p, claimed: true } : p)),
          }
        : {}),
    }),
    '🛡️',
    claimSummary(settlement),
  )
}

const day = (v: unknown): number => (Number.isInteger(v) && (v as number) >= 0 ? (v as number) : 0)

/** Insurance read from a save. Fields a later build added are passed on. */
export function cleanInsurance(raw: unknown): Insurance {
  const saved = (raw && typeof raw === 'object' ? raw : {}) as Partial<Insurance>
  const list = <T,>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]).filter((x) => x && typeof x === 'object') : [])
  const policies = list<Policy>(saved.policies)
    .filter((p) => typeof p.id === 'string' && p.id && p.terms && typeof p.terms === 'object')
    .map((p) => ({
      ...p,
      terms: {
        ...p.terms,
        excess: day(p.terms.excess),
        thirdPartyLimit: day(p.terms.thirdPartyLimit),
        hullLimit: day(p.terms.hullLimit),
        cargoLimit: day(p.terms.cargoLimit),
      },
      startDay: day(p.startDay),
      paidThrough: day(p.paidThrough),
      premium: day(p.premium),
      periods: Math.max(1, day(p.periods)),
      renews: p.renews === true,
      claimed: p.claimed === true,
    }))
  return {
    ...saved,
    sold: Math.max(day(saved.sold), policies.length),
    policies: policies.slice(-KEPT_POLICIES),
    faultDays: (Array.isArray(saved.faultDays) ? saved.faultDays : []).filter((d) => Number.isInteger(d)).slice(-4),
    noClaims: Math.min(MAX_NO_CLAIMS, day(saved.noClaims)),
    claims: list<ClaimSettlement>(saved.claims)
      .filter((c) => typeof c.id === 'string' && c.lines && LOSSES.every((n) => c.lines[n]))
      .slice(-KEPT_CLAIMS),
  }
}
