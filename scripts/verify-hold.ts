/**
 * Checks what the cash and cargo strip says in each state. Run as part of
 * `npm run verify`.
 */
import { holdSummary } from '../src/utils/hold'

export function verifyHold(check: (ok: boolean, label: string) => void): void {
  const empty = holdSummary(1200, 0, 12, 10)
  check(
    empty.cash === '1,200 cr' && empty.room === '12 bays free' && empty.state === 'open' && !empty.short,
    'hold: a new game reads 1,200 cr and 12 bays free',
  )
  check(holdSummary(1200, 3, 12, 10).room === '9 bays free', 'hold: three units bought leaves nine bays free')
  check(
    holdSummary(1200, 9, 12, 10).room === '3 bays free · nearly full' &&
      holdSummary(1200, 11, 12, 10).room === '1 bay free · nearly full',
    'hold: a nearly full hold says so in words',
  )
  const full = holdSummary(5, 12, 12, 10)
  check(full.room === 'Full · 0 free' && full.short, 'hold: a full hold and too little cash are both said')
  check(!holdSummary(10, 0, 12, 10).short && !holdSummary(0, 0, 12, null).short, 'hold: cash is short only against a price')
}
