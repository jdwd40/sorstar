/**
 * What the strip in the header says about money and room. Each state has its own
 * words, so none of them depends on colour.
 */
import { fmt, fmtMoney } from './format'

export type HoldState = 'open' | 'near-full' | 'full'

export interface HoldSummary {
  cash: string
  room: string
  state: HoldState
  /** Nothing on sale here is within reach of the cash aboard. */
  short: boolean
}

/** A quarter of the hold, and never fewer than two bays, counts as nearly full. */
export function holdSummary(credits: number, used: number, capacity: number, cheapest: number | null): HoldSummary {
  const free = Math.max(0, capacity - used)
  const state: HoldState = free === 0 ? 'full' : free <= Math.max(2, Math.floor(capacity / 4)) ? 'near-full' : 'open'
  const bays = `${fmt(free)} ${free === 1 ? 'bay' : 'bays'} free`
  return {
    cash: fmtMoney(credits),
    room: state === 'full' ? 'Full · 0 free' : state === 'near-full' ? `${bays} · nearly full` : bays,
    state,
    short: cheapest !== null && credits < cheapest,
  }
}
