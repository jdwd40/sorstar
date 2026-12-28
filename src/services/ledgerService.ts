import type { GameState, Ledger, LedgerEntry, LedgerKind } from '../types/game'
import { hashString } from '../utils/hash'
import { netWorth } from './gameService'

/**
 * Money that moves outside the market: services, incidents, claims, premiums,
 * loans, sales of ships and parts.
 *
 * Everything goes through `settle`. It takes or pays the credits, writes the
 * entry and makes the change the money was for, as one new state, and does it
 * once for each id however often it is asked. Ids are worked out from what
 * happened (`ledgerId`), never drawn and never a time of day, so the same event
 * after a reload is the same id.
 *
 * Trading stays where it is. Nothing here touches `stats.tradingProfit`.
 */

/** Entries kept in full, newest last. */
export const LEDGER_ENTRIES = 60
/** Older ones, kept only as a mark that says they are done. */
export const LEDGER_MARKS = 400

/** Names for things that are paid for, built from what they are. A trip is named by `journey.id`. */
export const ledgerId = {
  /** The nth purchase of one thing at one stop, or one berth, on a trip. */
  purchase: (tripId: string, placeId: string, what: string, n: number) => `${tripId}/${placeId}/${what}#${n}`,
  /** Bought in port. `n` counts up over the career, from the save. */
  portPurchase: (planetId: string, day: number, what: string, n: number) => `port@${planetId}@${day}/${what}#${n}`,
  incident: (tripId: string, n: number) => `${tripId}/incident#${n}`,
  /** One claim to an incident. */
  claim: (incidentId: string) => `${incidentId}/claim`,
  policy: (insurerId: string, startDay: number) => `policy@${insurerId}@${startDay}`,
  premium: (policyId: string, period: number) => `${policyId}/period#${period}`,
  loan: (lenderId: string, day: number, n: number) => `loan@${lenderId}@${day}#${n}`,
  payment: (loanId: string, n: number) => `${loanId}/payment#${n}`,
} as const

export const emptyLedger = (): Ledger => ({ entries: [], settled: [], windfall: 0 })

/**
 * Money that is neither earned nor a cost of doing business. What it adds to
 * net worth is kept apart and never counts towards winning; what it takes away
 * is set against that first.
 */
const NOT_EARNED: ReadonlySet<LedgerKind> = new Set(['incident', 'claim', 'premium', 'loan', 'sale'])

const mark = (id: string): string => hashString(id).toString(36)

/** Whether this has already been paid for, or paid out. */
export function hasSettled(state: Pick<GameState, 'ledger'>, id: string): boolean {
  return state.ledger.entries.some((e) => e.id === id) || state.ledger.settled.includes(mark(id))
}

/** The entries of one trip, in the order they happened. For a report. */
export const tripEntries = (state: Pick<GameState, 'ledger'>, tripId: string): LedgerEntry[] =>
  state.ledger.entries.filter((e) => e.tripId === tripId)

export interface Settlement {
  state: GameState
  /** False if it had been settled before, or could not be paid. `state` is then the one passed in. */
  applied: boolean
  /** In words for the player. Absent for a repeat, which is not a mistake of theirs. */
  error?: string
}

/**
 * Settles one thing: the credits, the entry and `change`, together or not at all.
 *
 * `amount` is what reaches the player: negative is a charge. `change` is given
 * the state after the money has moved and must not touch `credits` itself. A
 * charge that cannot be met is refused; for a bill that has to be met whatever
 * is in the bank, charge what there is and put the rest in `debts`.
 */
export function settle(
  state: GameState,
  entry: Omit<LedgerEntry, 'day'>,
  change: (paid: GameState) => GameState = (paid) => paid,
): Settlement {
  if (!Number.isSafeInteger(entry.amount)) throw new Error(`Not whole credits: ${entry.id}`)
  if (hasSettled(state, entry.id)) return { state, applied: false }
  if (state.credits + entry.amount < 0 && entry.amount < 0) {
    return { state, applied: false, error: `Not enough credits (${-entry.amount} cr required).` }
  }
  const after = change({ ...state, credits: state.credits + entry.amount })
  // `change` may have settled something itself: carry on from its ledger, not the old one.
  const { ledger } = after
  const all = [...ledger.entries, { ...entry, day: state.day }]
  const gone = all.slice(0, Math.max(0, all.length - LEDGER_ENTRIES))
  const within = ledger.windfall - state.ledger.windfall
  const gained = NOT_EARNED.has(entry.kind) ? netWorth(after) - netWorth(state) - within : 0
  return {
    applied: true,
    state: {
      ...after,
      ledger: {
        ...ledger,
        entries: all.slice(gone.length),
        settled: [...ledger.settled, ...gone.map((e) => mark(e.id))].slice(-LEDGER_MARKS),
        windfall: ledger.windfall + gained,
      },
    },
  }
}

/** A ledger read from a save. An entry that names what it settled is kept however damaged the rest is. */
export function cleanLedger(raw: unknown): Ledger {
  const { entries, settled, windfall, ...later } = (raw && typeof raw === 'object' ? raw : {}) as Partial<
    Record<keyof Ledger, unknown>
  >
  const kept: LedgerEntry[] = []
  for (const item of Array.isArray(entries) ? (entries as unknown[]) : []) {
    const { id, kind, day, amount, text, tripId, units, price, ...later } = (item ?? {}) as Partial<Record<keyof LedgerEntry, unknown>>
    if (typeof id !== 'string' || !id || kept.some((e) => e.id === id)) continue
    // A kind or a field this build does not know is a later one's, and is kept.
    kept.push({
      ...later,
      id,
      kind: typeof kind === 'string' && kind ? (kind as LedgerKind) : 'service',
      day: Number.isInteger(day) ? (day as number) : 0,
      amount: Number.isSafeInteger(amount) ? (amount as number) : 0,
      text: typeof text === 'string' ? text : '',
      ...(typeof tripId === 'string' ? { tripId } : {}),
      ...(typeof units === 'number' && Number.isFinite(units) ? { units } : {}),
      ...(typeof price === 'number' && Number.isFinite(price) ? { price } : {}),
    })
  }
  const marks = (Array.isArray(settled) ? (settled as unknown[]) : []).filter((m): m is string => typeof m === 'string')
  const gone = kept.slice(0, Math.max(0, kept.length - LEDGER_ENTRIES))
  return {
    ...later,
    entries: kept.slice(gone.length),
    settled: [...marks, ...gone.map((e) => mark(e.id))].slice(-LEDGER_MARKS),
    windfall: typeof windfall === 'number' && Number.isFinite(windfall) ? windfall : 0,
  }
}
