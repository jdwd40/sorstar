/**
 * The way back from debt (#56): pay it from cargo, from equipment, from a loan,
 * or by flying for a company.
 *
 * Selling and paying are open to anyone who owes money. A new loan or a new
 * company job is offered only under the expansion's rules. Every remedy shows a
 * quote first and takes that quote back, so a stale or repeated tap does
 * nothing. Money moves through `settle`, except a cargo sale, which goes
 * through the market like any other.
 *
 * A company job is settled in one step: the company's ship, cargo and fuel are
 * never in the save, so there is nothing of theirs to sell or upgrade, and the
 * pilot's own ship, hold and contracts wait where they were.
 */
import type { CommodityId, Debt, GameState, Hardship, Rules } from '../types/game'
import { COMMODITY_MAP, PLANETS, PLANET_MAP, distanceBetween, withLog } from '../data/gameData'
import { hashString } from '../utils/hash'
import { balanceSheet } from './gameService'
import { fareOut } from './insuranceService'
import { ledgerId, settle } from './ledgerService'
import { cannotCarry } from './outfittingService'
import { advanceDay, cargoUsed, saleValue, sellCommodity } from './marketService'
import { settleContracts } from './contractService'
import { MAX_STEP, STEPS_PER_LEVEL, cargoStep, costBetweenSteps, engineSpec, engineStep, holdCapacity, withStep, type SteppedPart } from './shipService'

/** Share of the price of the steps given up that a yard pays back. */
export const RESALE_SHARE = 0.5
export const LOAN_RATE = 0.05
export const LOAN_PERIOD_DAYS = 30
export const LOAN_PERIODS = 6
export const LOAN_MAX = 5_000
/** Interest on a loan never passes this share of what was borrowed. */
export const INTEREST_CAP = 0.5
/** Lent on top of the bills, to trade with. */
export const LOAN_FLOAT = 100
/** A company job's wage: a base, and so much a light-year. */
export const WAGE_BASE = 120
export const WAGE_PER_LY = 30
/** Of each wage, to the debt and to the pilot. The company keeps nothing back beyond these. */
export const DEBT_SHARE = 0.8
export const PILOT_SHARE = 0.2
/** However large the debt, this many delivered jobs clear it. */
export const MAX_JOBS = 20
/** A pilot who leaves the company with less than this is made up to it. */
export const LEAVING_FLOOR = 300

type Change = { state: GameState; error?: string }

export const debtTotal = (state: Pick<GameState, 'debts'>): number => state.debts.reduce((sum, d) => sum + d.owed, 0)

const inPort = (state: GameState): boolean => !state.journey && !state.pendingEncounter
const record = (state: GameState): Hardship => state.hardship ?? { jobs: 0, loans: 0 }

/**
 * Docked without the fare out, even after selling everything aboard. Company
 * work is open to such a pilot whether or not anything is owed, so no remedy
 * and no bill can end a career.
 */
export const stranded = (state: GameState): boolean =>
  inPort(state) &&
  state.credits + Object.entries(state.cargo).reduce((sum, [id, qty]) => sum + (qty > 0 ? saleValue(state, id as CommodityId, qty) : 0), 0) <
    fareOut(state, state.planetId)

/** With nothing left owing, the next debt is judged on its own. */
const afterPayment = (state: GameState): GameState => ({
  ...state,
  hardship: { ...record(state), ...(debtTotal(state) === 0 ? { signedOn: 0 } : {}) },
})

/** Money a bill may take: not what is set aside, nor the cheapest fare out of port. */
const spare = (state: GameState, port: string): number => Math.max(0, balanceSheet(state).available - fareOut(state, port))

/** Takes `paid` off one debt and counts the payment. A cleared debt leaves the list. */
const reduce = (debts: Debt[], id: string, paid: number, more: Partial<Debt> = {}): Debt[] =>
  debts
    .map((d) => (d.id === id ? { ...d, ...more, owed: (more.owed ?? d.owed) - paid, payments: (d.payments ?? 0) + 1 } : d))
    .filter((d) => d.owed > 0)

// --- Paying -------------------------------------------------------------------

export interface Payment {
  debtId: string
  amount: number
  /** Which payment on this debt it is, so a second tap names one already made. */
  n: number
}

/** Paying early costs no more than what is owed today. */
export function quotePayment(state: GameState, debtId: string): Payment | null {
  const debt = state.debts.find((d) => d.id === debtId)
  if (!debt) return null
  return { debtId, amount: Math.max(0, Math.min(state.credits, debt.owed)), n: (debt.payments ?? 0) + 1 }
}

export function payDebt(state: GameState, confirmed: Payment): Change {
  const now = quotePayment(state, confirmed.debtId)
  if (!now || now.n !== confirmed.n) return { state, error: 'That payment has already been made.' }
  const { amount } = confirmed
  const debt = state.debts.find((d) => d.id === confirmed.debtId)!
  if (!Number.isInteger(amount) || amount <= 0 || amount > now.amount) return { state, error: 'Not enough credits to pay that.' }
  const text = `Paid ${amount} cr to ${debt.lender}${amount === debt.owed ? ', which clears it' : ''}.`
  const paid = settle(
    state,
    { id: ledgerId.payment(debt.id, now.n), kind: debt.kind === 'loan' ? 'loan' : 'incident', amount: -amount, text },
    (after) => afterPayment({ ...after, debts: reduce(after.debts, debt.id, amount) }),
  )
  return paid.applied ? { state: withLog(paid.state, '🏦', text) } : { state, error: paid.error ?? 'That payment has already been made.' }
}

/** Puts up to `money` against bills, then loans, oldest first. */
function payDown(state: GameState, money: number): GameState {
  let next = state
  let left = Math.min(money, next.credits)
  for (const debt of [...state.debts].sort((a, b) => Number(a.kind === 'loan') - Number(b.kind === 'loan') || a.day - b.day)) {
    const amount = Math.min(left, debt.owed)
    if (amount <= 0) continue
    const paid = payDebt(next, { debtId: debt.id, amount, n: (debt.payments ?? 0) + 1 })
    if (paid.error) continue
    next = paid.state
    left -= amount
  }
  return next
}

// --- Selling cargo ----------------------------------------------------------

export interface CargoRemedy {
  commodityId: CommodityId
  qty: number
  /** Units aboard when quoted, so one quote sells once. */
  held: number
  proceeds: number
  toDebt: number
  toYou: number
  /** Accepted deliveries that would be left short. */
  warnings: string[]
}

export function quoteCargoSale(state: GameState, commodityId: CommodityId, qty: number): CargoRemedy | null {
  if (debtTotal(state) <= 0 || !inPort(state) || !Number.isInteger(qty) || qty <= 0 || qty > state.cargo[commodityId]) return null
  const proceeds = saleValue(state, commodityId, qty)
  const toDebt = Math.min(proceeds, debtTotal(state))
  const left = state.cargo[commodityId] - qty
  const warnings = state.contracts
    .filter((c) => c.status === 'accepted' && c.commodityId === commodityId && c.quantity > left)
    .map((c) => `A delivery to ${PLANET_MAP[c.destinationPlanetId]?.name ?? c.destinationPlanetId} needs ${c.quantity} and you would have ${left}.`)
  return { commodityId, qty, held: state.cargo[commodityId], proceeds, toDebt, toYou: proceeds - toDebt, warnings }
}

/** Sells on this market and pays the debts from what it fetches. */
export function sellForDebt(state: GameState, confirmed: CargoRemedy): Change {
  const now = quoteCargoSale(state, confirmed.commodityId, confirmed.qty)
  if (!now || now.proceeds !== confirmed.proceeds || now.held !== confirmed.held) return { state, error: 'That offer has changed. Please look again.' }
  const sold = sellCommodity(state, now.commodityId, now.qty)
  if (sold.error) return { state, error: sold.error }
  const text = `Sold ${now.qty} ${COMMODITY_MAP[now.commodityId].name} for ${now.proceeds} cr towards what you owe.`
  return { state: payDown(withLog(sold.state, '📦', text), now.toDebt) }
}

// --- Downgrading ---------------------------------------------------------------

export interface Downgrade {
  part: SteppedPart
  from: number
  to: number
  /** What the yard pays: half of what the steps cost. */
  value: number
  toDebt: number
  toYou: number
  /** Hold bays or credits a light-year, before and after. */
  before: number
  after: number
  /** Why it cannot be done. Null when it can. */
  refusal: string | null
}

/** One tier down: back to the last whole tier below. */
export function quoteDowngrade(state: GameState, part: SteppedPart): Downgrade {
  const from = part === 'engine' ? engineStep(state.ship) : cargoStep(state.ship)
  const to = Math.max(0, (Math.ceil(Math.min(from, MAX_STEP) / STEPS_PER_LEVEL) - 1) * STEPS_PER_LEVEL)
  const value = Math.floor(costBetweenSteps(part, to, from) * RESALE_SHARE)
  const toDebt = Math.min(value, debtTotal(state))
  // The fitted ship's figures, hull and outfitting and all, not the bare step's.
  const next = withStep(state.ship, part, to)
  const before = part === 'engine' ? engineSpec(state.ship).fuelPerLy : holdCapacity(state.ship)
  const after = part === 'engine' ? engineSpec(next).fuelPerLy : holdCapacity(next)
  let refusal: string | null = null
  if (!inPort(state)) refusal = 'Only in port.'
  else if (debtTotal(state) <= 0) refusal = 'You owe nothing.'
  else if (from <= 0) refusal = 'There is nothing fitted to give up.'
  else if (part === 'cargo' && cargoUsed(state) > after) refusal = `Your ${cargoUsed(state)} units of cargo would not fit in ${after}. Sell some first.`
  else refusal = cannotCarry(next)
  return { part, from, to, value, toDebt, toYou: value - toDebt, before, after, refusal }
}

export function downgrade(state: GameState, confirmed: Downgrade): Change {
  const now = quoteDowngrade(state, confirmed.part)
  if (now.refusal) return { state, error: now.refusal }
  if (now.from !== confirmed.from || now.value !== confirmed.value) return { state, error: 'That offer has changed. Please look again.' }
  const invested = Math.max(0, state.stats.upgradesInvested - costBetweenSteps(now.part, now.to, now.from))
  const text = `${now.part === 'engine' ? 'Engine' : 'Cargo hold'} taken down to step ${now.to} for ${now.value} cr.`
  // Numbered by what has been paid on the debts: the same part can be given up again later.
  const id = `${ledgerId.portPurchase(state.planetId, state.day, `downgrade-${now.part}`, now.from)}@${debtTotal(state)}`
  const paid = settle(state, { id, kind: 'sale', amount: now.value, text }, (after) => ({
    ...after,
    ship: withStep(after.ship, now.part, now.to),
    stats: { ...after.stats, upgradesInvested: invested },
  }))
  if (!paid.applied) return { state, error: paid.error ?? 'That has already been done.' }
  return { state: payDown(withLog(paid.state, '🔧', text), now.toDebt) }
}

// --- Loans ------------------------------------------------------------------

export interface LoanQuote {
  principal: number
  rate: number
  periodDays: number
  instalment: number
  /** All the payments of a loan paid on time, and the interest among them. */
  totalRepayable: number
  firstDue: number
  /** Which loan of the career it is. */
  n: number
}

export function quoteLoan(state: GameState): LoanQuote | null {
  const bills = state.debts.filter((d) => d.kind === 'bill').reduce((sum, d) => sum + d.owed, 0)
  if (bills <= 0 || !inPort(state) || state.debts.some((d) => d.kind === 'loan')) return null
  const principal = Math.min(LOAN_MAX, bills + LOAN_FLOAT)
  const instalment = Math.ceil(principal / LOAN_PERIODS)
  let owed = principal
  let total = 0
  while (owed > 0) {
    const interest = Math.round(owed * LOAN_RATE)
    const part = Math.min(owed, instalment)
    total += part + interest
    owed -= part
  }
  return {
    principal,
    rate: LOAN_RATE,
    periodDays: LOAN_PERIOD_DAYS,
    instalment,
    totalRepayable: total,
    firstDue: state.day + LOAN_PERIOD_DAYS,
    n: record(state).loans + 1,
  }
}

/** Borrows, and pays the bills with it at once. What is left over is yours to trade with. */
export function takeLoan(state: GameState, confirmed: LoanQuote, rules: Rules): Change {
  // A debt already in the save can be dealt with whatever the switch says.
  if (rules !== 'chill' && debtTotal(state) <= 0) return { state, error: 'No loans are on offer.' }
  const now = quoteLoan(state)
  if (!now || now.n !== confirmed.n || now.principal !== confirmed.principal) return { state, error: 'That loan is no longer on offer.' }
  const id = ledgerId.loan('portbank', state.day, now.n)
  const debt: Debt = {
    id,
    kind: 'loan',
    lender: 'Port Bank',
    owed: now.principal,
    day: state.day,
    principal: now.principal,
    rate: now.rate,
    instalment: now.instalment,
    dueDay: now.firstDue,
    interest: 0,
    payments: 0,
    missed: 0,
  }
  const text = `Borrowed ${now.principal} cr from Port Bank, ${now.totalRepayable} cr to repay if on time.`
  const lent = settle(state, { id, kind: 'loan', amount: now.principal, text }, (after) => ({
    ...after,
    debts: [...after.debts, debt],
    hardship: { ...record(after), loans: now.n },
  }))
  if (!lent.applied) return { state, error: 'That loan is no longer on offer.' }
  const bills = lent.state.debts.filter((d) => d.kind === 'bill')
  let next = withLog(lent.state, '🏦', text)
  // From the loan alone, leaving the float: the pilot's own cash is not touched.
  let left = now.principal - LOAN_FLOAT
  for (const bill of bills) {
    const amount = Math.min(bill.owed, left)
    if (amount <= 0) continue
    next = payDebt(next, { debtId: bill.id, amount, n: (bill.payments ?? 0) + 1 }).state
    left -= amount
  }
  return { state: next }
}

/**
 * Adds the interest and takes the instalment on any loan that has fallen due.
 * Called by `advanceDay`. It takes only free money and never the fare out of
 * port; what is short stays owed. Once per due date.
 */
export function billLoans(state: GameState, port = state.planetId): GameState {
  if (state.hardship?.working || !state.debts.some((d) => d.kind === 'loan')) return state
  let next = state
  for (const { id } of state.debts) {
    for (;;) {
      const loan = next.debts.find((d) => d.id === id)
      if (!loan || loan.kind !== 'loan' || !(Number(loan.dueDay) > 0) || next.day < loan.dueDay!) break
      const principal = loan.principal ?? loan.owed
      const charged = loan.interest ?? 0
      const interest = Math.max(0, Math.min(Math.round(loan.owed * (loan.rate ?? 0)), Math.round(principal * INTEREST_CAP) - charged))
      const owed = loan.owed + interest
      const due = Math.min(owed, (loan.instalment ?? owed) + interest)
      const amount = Math.min(due, spare(next, port))
      const short = amount < due
      const text = short
        ? `Loan instalment missed: ${due} cr was due and ${amount} cr was paid. ${owed - amount} cr still owed.`
        : `Loan instalment paid: ${amount} cr, ${interest} cr of it interest.`
      const paid = settle(next, { id: `${loan.id}/due@${loan.dueDay}`, kind: 'loan', amount: -amount, text }, (after) =>
        afterPayment({
          ...after,
          debts: reduce(after.debts, loan.id, amount, {
            owed,
            interest: charged + interest,
            dueDay: loan.dueDay! + LOAN_PERIOD_DAYS,
            missed: (loan.missed ?? 0) + (short ? 1 : 0),
          }),
        }),
      )
      if (!paid.applied) {
        next = { ...next, debts: next.debts.map((d) => (d.id === id ? { ...d, dueDay: loan.dueDay! + LOAN_PERIOD_DAYS } : d)) }
        continue
      }
      next = withLog(paid.state, '🏦', text)
    }
  }
  return next
}

// --- Company work ------------------------------------------------------------

export interface JobOffer {
  id: string
  destinationPlanetId: string
  /** There and back. */
  days: number
  wage: number
  toDebt: number
  toYou: number
  /** Delivered jobs left to clear the debt at this rate, this one included. */
  jobsLeft: number
  debt: number
}

export function quoteJob(state: GameState): JobOffer | null {
  const debt = debtTotal(state)
  if (!inPort(state) || (debt <= 0 && !stranded(state))) return null
  const here = PLANET_MAP[state.planetId]
  const n = record(state).jobs + 1
  const others = PLANETS.filter((p) => p.id !== state.planetId)
  const to = others[hashString(`company@${state.planetId}#${n}`) % others.length]
  const ly = distanceBetween(here, to)
  const wage = WAGE_BASE + WAGE_PER_LY * ly
  const least = Math.ceil(Math.max(record(state).signedOn ?? 0, debt) / MAX_JOBS)
  const rate = Math.max(Math.floor(wage * DEBT_SHARE), least)
  return {
    id: `company#${n}`,
    destinationPlanetId: to.id,
    days: 2 * ly,
    wage,
    toDebt: Math.min(debt, rate),
    toYou: Math.floor(wage * PILOT_SHARE),
    jobsLeft: Math.ceil(debt / rate),
    debt,
  }
}

/**
 * Flies one company delivery and settles it. The days pass, but no premium,
 * loan interest or delivery deadline runs against the pilot while they do. A
 * failed delivery pays nothing and charges nothing.
 */
export function workJob(state: GameState, confirmed: JobOffer, rules: Rules, delivered = true): Change {
  // With the switch off, only for a pilot in debt, or one the remedies have left stuck.
  if (rules !== 'chill' && debtTotal(state) <= 0 && !(state.hardship && stranded(state))) return { state, error: 'No company work is on offer.' }
  const offer = quoteJob(state)
  if (!offer || offer.id !== confirmed.id || offer.toDebt !== confirmed.toDebt) return { state, error: 'That job is no longer on offer.' }
  const n = record(state).jobs + 1
  let next: GameState = { ...state, hardship: { ...record(state), jobs: n, signedOn: Math.max(record(state).signedOn ?? 0, offer.debt), working: true } }
  for (let i = 0; i < offer.days; i++) next = advanceDay(next)
  const later = (day: number) => day + offer.days
  next = {
    ...next,
    hardship: { ...next.hardship!, working: false },
    contracts: next.contracts.map((c) => (c.status === 'accepted' ? { ...c, deadlineDay: later(c.deadlineDay) } : c)),
    debts: next.debts.map((d) => (d.dueDay ? { ...d, dueDay: later(d.dueDay) } : d)),
    ...(next.insurance
      ? { insurance: { ...next.insurance, policies: next.insurance.policies.map((p) => (p.renews ? { ...p, paidThrough: later(p.paidThrough) } : p)) } }
      : {}),
  }
  next = settleContracts(next)
  const port = PLANET_MAP[offer.destinationPlanetId].name
  if (!delivered) return { state: withLog(next, '🏢', `Company delivery to ${port} failed. No wage, and nothing added to what you owe.`) }

  const text =
    offer.debt > 0
      ? `Company delivery to ${port}: ${offer.wage} cr wage, ${offer.toDebt} cr off your debt, ${offer.toYou} cr to you.`
      : `Company delivery to ${port}: ${offer.wage} cr wage, ${offer.toYou} cr to you.`
  const paid = settle(next, { id: `company/${offer.id}`, kind: 'wages', amount: offer.toYou, text }, (after) => {
    let left = offer.toDebt
    let debts = after.debts
    for (const d of [...after.debts].sort((a, b) => Number(a.kind === 'loan') - Number(b.kind === 'loan') || a.day - b.day)) {
      const amount = Math.min(left, d.owed)
      if (amount <= 0) continue
      debts = reduce(debts, d.id, amount)
      left -= amount
    }
    return { ...after, debts }
  })
  if (!paid.applied) return { state, error: 'That job is no longer on offer.' }
  next = withLog(paid.state, '🏢', text)
  if (debtTotal(next) > 0) return { state: next }

  // Clear: leave the company able to set off and buy a load.
  const top = Math.max(0, LEAVING_FLOOR - next.credits)
  next = { ...next, hardship: { ...next.hardship!, signedOn: 0 } }
  if (top > 0) {
    next = settle(next, { id: `company/${offer.id}/leaving`, kind: 'incident', amount: top, text: `Company send-off: ${top} cr.` }).state
  }
  return { state: withLog(next, '🏢', offer.debt > 0 ? 'Your debt is cleared. Your own ship is yours to fly again.' : 'Your own ship is yours to fly again.') }
}

const count = (v: unknown): number => (Number.isInteger(v) && (v as number) > 0 ? (v as number) : 0)

/** Read from a save. Fields a later build added are passed on. */
export function cleanHardship(raw: unknown): Hardship {
  const saved = (raw && typeof raw === 'object' ? raw : {}) as Partial<Hardship>
  return { ...saved, jobs: count(saved.jobs), loans: count(saved.loans), signedOn: count(saved.signedOn), working: false }
}
