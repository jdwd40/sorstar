/**
 * The way back from being broke or in debt (#56, #180): sell cargo, give up
 * equipment, or borrow from the lender.
 *
 * The lender always lends a broke pilot enough for a small load and the fuel to
 * sell it, at a rate that hurts and with a ceiling on what is owed. Half of each
 * sale goes to whatever is owed, but never so much that the next small load is
 * out of reach, so there is no state a pilot cannot trade out of.
 *
 * Every remedy shows a quote first and takes that quote back, so a stale or
 * repeated tap does nothing. Money moves through `settle`, except a cargo sale,
 * which goes through the market like any other.
 */
import type { CommodityId, Debt, GameState, Hardship, Rules } from '../types/game'
import { COMMODITIES, COMMODITY_MAP, PLANETS, PLANET_MAP, distanceBetween, fuelCostBetween, withLog } from '../data/gameData'
import { balanceSheet } from './gameService'
import { tripPlan } from './fuelService'
import { fareOut } from './insuranceService'
import { forecastSale } from './intelService'
import { ledgerId, settle } from './ledgerService'
import { cannotCarry } from './outfittingService'
import { commodityEventScale } from './marketEventService'
import { cargoUsed, quoteBuy, saleValue, sellCommodity } from './marketService'
import { MAX_STEP, STEPS_PER_LEVEL, cargoStep, costBetweenSteps, engineSpec, engineStep, holdCapacity, withStep, type SteppedPart } from './shipService'

/** Share of the price of the steps given up that a yard pays back. */
export const RESALE_SHARE = 0.5

/** Who lends to a pilot nobody else will. */
export const LENDER = 'Dockside Credit'
/** Added to what is lent, on signing. */
export const LENDER_FEE = 0.3
/** Added to what is owed, each period. */
export const LENDER_RATE = 0.1
export const LENDER_PERIOD_DAYS = 10
/** Fee and interest between them never pass what was lent, and no debt to the lender passes this. */
export const LENDER_MOST = 1_500
/** Of each sale, to what is owed. */
export const SALE_SHARE = 0.5
/** A small load: at most this many bays, and fewer of a dear thing, so that goods and fuel cost no more than this. */
export const SMALL_LOAD = 12
const SMALL_LOAD_COST = 600
/** The least worth lending. */
const LEAST_LENT = 50

/** Of an old Port Bank loan: interest never passes this share of what was borrowed. */
export const INTEREST_CAP = 0.5
export const LOAN_PERIOD_DAYS = 30

type Change = { state: GameState; error?: string }

export const debtTotal = (state: Pick<GameState, 'debts'>): number => state.debts.reduce((sum, d) => sum + d.owed, 0)

const inPort = (state: GameState): boolean => !state.journey && !state.pendingEncounter
const record = (state: GameState): Hardship => state.hardship ?? { loans: 0 }

const lenderDebt = (state: Pick<GameState, 'debts'>): Debt | undefined => state.debts.find((d) => d.fromSales)
/** Why the yard sells nothing to a pilot who owes the lender, or null. What is lent is for trading. */
export const lenderHold = (state: Pick<GameState, 'debts'>): string | null =>
  lenderDebt(state) ? `${LENDER} has first call on your money. Pay it off first.` : null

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

/**
 * Paying early costs no more than what is owed today. Nothing else is paid while
 * the lender is owed: at its ceiling a further loan adds nothing to the debt, and
 * would pay every other bill for free.
 */
export function quotePayment(state: GameState, debtId: string): Payment | null {
  const debt = state.debts.find((d) => d.id === debtId)
  if (!debt) return null
  const waits = lenderDebt(state) !== undefined && !debt.fromSales
  return { debtId, amount: waits ? 0 : Math.max(0, Math.min(state.credits, debt.owed)), n: (debt.payments ?? 0) + 1 }
}

export function payDebt(state: GameState, confirmed: Payment): Change {
  const now = quotePayment(state, confirmed.debtId)
  if (!now || now.n !== confirmed.n) return { state, error: 'That payment has already been made.' }
  if (now.amount <= 0 && state.credits > 0) return { state, error: `${LENDER} has first call on your money. Pay it off first.` }
  const { amount } = confirmed
  const debt = state.debts.find((d) => d.id === confirmed.debtId)!
  if (!Number.isInteger(amount) || amount <= 0 || amount > now.amount) return { state, error: 'Not enough credits to pay that.' }
  const text = `Paid ${amount} cr to ${debt.lender}${amount === debt.owed ? ', which clears it' : ''}.`
  const paid = settle(
    state,
    { id: ledgerId.payment(debt.id, now.n), kind: debt.kind === 'loan' ? 'loan' : 'incident', amount: -amount, text },
    (after) => ({ ...after, debts: reduce(after.debts, debt.id, amount) }),
  )
  return paid.applied ? { state: withLog(paid.state, '🏦', text) } : { state, error: paid.error ?? 'That payment has already been made.' }
}

/** The dearest first: the lender, then loans, then bills, which carry no interest. */
const dearness = (d: Debt): number => (d.fromSales ? 0 : d.kind === 'loan' ? 1 : 2)

/** Puts up to `money` against what is owed. */
function payDown(state: GameState, money: number): GameState {
  let next = state
  let left = Math.min(money, next.credits)
  for (const debt of [...state.debts].sort((a, b) => dearness(a) - dearness(b) || a.day - b.day)) {
    const amount = Math.min(left, debt.owed)
    if (amount <= 0) continue
    const paid = payDebt(next, { debtId: debt.id, amount, n: (debt.payments ?? 0) + 1 })
    if (paid.error) continue
    next = paid.state
    left -= amount
  }
  return next
}

/** What a sale owes the debts: half of it, less whatever the next small load needs. Called by every sale. */
export function repayFromSale(state: GameState, proceeds: number): GameState {
  if (debtTotal(state) <= 0) return state
  const free = Math.floor(state.credits - (smallLoad(state)?.total ?? 0))
  const amount = Math.min(debtTotal(state), Math.floor(proceeds * SALE_SHARE), free)
  return amount > 0 ? payDown(state, amount) : state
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
  // Half may have gone already, as it does from any sale.
  return { state: payDown(withLog(sold.state, '📦', text), now.toDebt - (debtTotal(state) - debtTotal(sold.state))) }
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

// --- The lender ---------------------------------------------------------------

export interface SmallLoad {
  commodityId: CommodityId
  qty: number
  destinationPlanetId: string
  /** The goods, the fuel, and both. */
  cost: number
  fuel: number
  total: number
  /** What it should make at the low end of the forecast. */
  profit: number
}

const loads = new WeakMap<GameState, SmallLoad[]>()

/** Every run a pilot starting again from this port could make with a small load of one thing. */
export function smallLoads(state: GameState): SmallLoad[] {
  const known = loads.get(state)
  if (known) return known
  const here = PLANET_MAP[state.planetId]
  const runs: SmallLoad[] = []
  for (const to of PLANETS) {
    if (!here || to.id === here.id) continue
    const plan = tripPlan({ ...state, credits: Number.MAX_SAFE_INTEGER }, to.id, 'enough')
    if (plan.refusal) continue
    // Whichever rules the trip is flown under, the money is there.
    const fuel = Math.max(plan.total, fuelCostBetween(here.id, to.id, state.ship.engineLevel) - state.ship.propulsionUnits)
    for (const good of COMMODITIES) {
      const listing = state.markets[here.id][good.id]
      const scale = commodityEventScale(state.activeEvents, here.id, good.id, state.day)
      const costOf = (units: number) => quoteBuy(here, good, listing, units, state.day, scale).cost
      let qty = Math.min(SMALL_LOAD, Math.floor(listing.stock))
      while (qty > 0 && costOf(qty) + fuel > SMALL_LOAD_COST) qty--
      if (qty <= 0) continue
      const cost = costOf(qty)
      const sold = forecastSale(state, to.id, good.id, qty, distanceBetween(here, to))
      const total = cost + fuel
      if (sold) runs.push({ commodityId: good.id, qty, destinationPlanetId: to.id, cost, fuel, total, profit: sold.low.proceeds - total })
    }
  }
  loads.set(state, runs)
  return runs
}

const pickLoad = (from: SmallLoad[], worth: (r: SmallLoad) => number): SmallLoad | null =>
  from.reduce<SmallLoad | null>((best, r) => (!best || worth(r) > worth(best) ? r : best), null)

/** The run that should make the most or, where none should pay, lose the least: at Drax, most days, it is only a way to a better port. */
export const smallLoad = (state: GameState): SmallLoad | null => pickLoad(smallLoads(state), (r) => r.profit)

/** The cheapest run that should pay or, where none should, the cheapest. */
const leastLoad = (state: GameState): SmallLoad | null =>
  pickLoad(smallLoads(state).filter((r) => r.profit > 0), (r) => -r.total) ?? pickLoad(smallLoads(state), (r) => -r.total)

/** Everything a pilot could spend here: the cash, and what the cargo would fetch. */
const inHand = (state: GameState): number =>
  state.credits + COMMODITIES.reduce((sum, { id }) => sum + (state.cargo[id] > 0 ? saleValue(state, id, state.cargo[id]) : 0), 0)

/** Docked without the price of any small load that should pay and its fuel, even after selling everything aboard. */
export function broke(state: GameState): boolean {
  if (!inPort(state)) return false
  const least = leastLoad(state)
  return least !== null && inHand(state) < least.total
}

export interface LenderOffer {
  /** Lent now. */
  amount: number
  fee: number
  /** Owed to the lender before and after signing, and the most it can ever come to. */
  owedNow: number
  owed: number
  most: number
  /** What it is enough for, with what is in hand. */
  load: SmallLoad
  /** Which loan of the career it is. */
  n: number
}

/**
 * On offer to any broke pilot, whatever is owed already. Null to anyone else.
 *
 * What is lent is always less than what it adds to the debt, so borrowing alone
 * never leaves a pilot better off. The one exception is at the ceiling, where
 * the cheapest load is lent and no more, so that nobody is ever stuck.
 */
export function quoteLender(state: GameState): LenderOffer | null {
  if (!broke(state)) return null
  const debt = lenderDebt(state)
  const owedNow = debt?.owed ?? 0
  const short = (of: SmallLoad) => Math.max(LEAST_LENT, Math.ceil((of.total - inHand(state)) / 10) * 10)
  const best = smallLoad(state)!
  const load = owedNow + Math.round(short(best) * (1 + LENDER_FEE)) > LENDER_MOST ? leastLoad(state)! : best
  const amount = short(load)
  const owed = Math.max(owedNow, Math.min(LENDER_MOST, owedNow + amount + Math.round(amount * LENDER_FEE)))
  const added = owed - owedNow
  const charged = (debt?.interest ?? 0) + Math.max(0, added - amount)
  const principal = (debt?.principal ?? 0) + amount
  return {
    amount,
    fee: Math.max(0, added - amount),
    owedNow,
    owed,
    most: Math.min(LENDER_MOST, owed + Math.max(0, principal - charged)),
    load,
    n: record(state).loans + 1,
  }
}

export function takeLender(state: GameState, confirmed: LenderOffer, rules: Rules): Change {
  // With the switch off, only for a pilot the expansion's bills or remedies have left stuck.
  if (rules !== 'chill' && debtTotal(state) <= 0 && !state.hardship) return { state, error: 'No loans are on offer.' }
  const now = quoteLender(state)
  if (!now || now.n !== confirmed.n || now.amount !== confirmed.amount || now.owed !== confirmed.owed) return { state, error: 'That loan is no longer on offer.' }
  const id = ledgerId.loan('lender', state.day, now.n)
  const old = lenderDebt(state)
  const debt: Debt = {
    ...(old ?? { id, kind: 'loan', lender: LENDER, day: state.day, rate: LENDER_RATE, dueDay: state.day + LENDER_PERIOD_DAYS, payments: 0, fromSales: true }),
    owed: now.owed,
    principal: (old?.principal ?? 0) + now.amount,
    interest: (old?.interest ?? 0) + now.fee,
  }
  const text = `Borrowed ${now.amount} cr from ${LENDER}. You owe it ${now.owed} cr.`
  const lent = settle(state, { id, kind: 'loan', amount: now.amount, text }, (after) => ({
    ...after,
    debts: old ? after.debts.map((d) => (d.id === old.id ? debt : d)) : [...after.debts, debt],
    hardship: { ...record(after), loans: now.n },
  }))
  return lent.applied ? { state: withLog(lent.state, '🏦', text) } : { state, error: 'That loan is no longer on offer.' }
}

/**
 * Adds the interest on any loan that has fallen due, once per due date. Called
 * by `advanceDay`. The lender waits for the next sale. An old Port Bank loan also
 * takes its instalment, from free money and never from the fare out of port;
 * what is short stays owed.
 */
export function billLoans(state: GameState, port = state.planetId): GameState {
  if (!state.debts.some((d) => d.kind === 'loan')) return state
  let next = state
  for (const { id } of state.debts) {
    for (;;) {
      const loan = next.debts.find((d) => d.id === id)
      if (!loan || loan.kind !== 'loan' || !(Number(loan.dueDay) > 0) || next.day < loan.dueDay!) break
      const principal = loan.principal ?? loan.owed
      const charged = loan.interest ?? 0
      if (loan.fromSales) {
        const added = Math.max(0, Math.min(Math.round(loan.owed * (loan.rate ?? 0)), principal - charged, LENDER_MOST - loan.owed))
        const text = `${loan.lender} added ${added} cr. You owe it ${loan.owed + added} cr.`
        const change = (after: GameState, more: number): GameState => ({
          ...after,
          debts: after.debts.map((d) => (d.id === id ? { ...d, owed: d.owed + more, interest: charged + more, dueDay: loan.dueDay! + LENDER_PERIOD_DAYS } : d)),
        })
        const done = added > 0 ? settle(next, { id: `${id}/due@${loan.dueDay}`, kind: 'loan', amount: 0, text }, (after) => change(after, added)) : null
        // Nothing left to add, or added before by a copy of the save that has since lost the date.
        next = done?.applied ? withLog(done.state, '🏦', text) : change(next, 0)
        continue
      }
      const interest = Math.max(0, Math.min(Math.round(loan.owed * (loan.rate ?? 0)), Math.round(principal * INTEREST_CAP) - charged))
      const owed = loan.owed + interest
      const due = Math.min(owed, (loan.instalment ?? owed) + interest)
      const amount = Math.min(due, spare(next, port))
      const short = amount < due
      const text = short
        ? `Loan instalment missed: ${due} cr was due and ${amount} cr was paid. ${owed - amount} cr still owed.`
        : `Loan instalment paid: ${amount} cr, ${interest} cr of it interest.`
      const paid = settle(next, { id: `${loan.id}/due@${loan.dueDay}`, kind: 'loan', amount: -amount, text }, (after) => ({
          ...after,
          debts: reduce(after.debts, loan.id, amount, {
            owed,
            interest: charged + interest,
            dueDay: loan.dueDay! + LOAN_PERIOD_DAYS,
            missed: (loan.missed ?? 0) + (short ? 1 : 0),
          }),
        }))
      if (!paid.applied) {
        next = { ...next, debts: next.debts.map((d) => (d.id === id ? { ...d, dueDay: loan.dueDay! + LOAN_PERIOD_DAYS } : d)) }
        continue
      }
      next = withLog(paid.state, '🏦', text)
    }
  }
  return next
}

const count = (v: unknown): number => (Number.isInteger(v) && (v as number) > 0 ? (v as number) : 0)

/** Read from a save. Company work (#56) is gone: its counts are left behind, and a pilot in the middle of it is back in port with their own truck and debt. */
export function cleanHardship(raw: unknown): Hardship {
  const saved = { ...(raw && typeof raw === 'object' ? raw : {}) } as Partial<Hardship> & Record<string, unknown>
  for (const gone of ['jobs', 'working', 'signedOn']) delete saved[gone]
  return { ...saved, loans: count(saved.loans) }
}
