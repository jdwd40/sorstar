/**
 * Checks the price history behind the market's trend charts. Run as part of
 * `npm run verify`.
 */
import { createNewGame } from '../src/services/gameService'
import { advanceDay } from '../src/services/marketService'
import { migrate } from '../src/services/migrate'
import { HISTORY_DAYS, cleanPriceHistory, priceSeries, trendSummary } from '../src/services/priceHistoryService'
import type { GameState } from '../src/types/game'

export function verifyPriceHistory(check: (ok: boolean, label: string) => void): void {
  const series = (s: GameState) => priceSeries(s.priceHistory, s.day, 'eden', 'food', s.markets.eden.food.price)
  const fresh = createNewGame()
  check(series(fresh).length === 1 && /Only today/.test(trendSummary(series(fresh))), 'history: a new game has only today')

  const days = [fresh]
  for (let i = 0; i < HISTORY_DAYS + 3; i++) days.push(advanceDay(days[days.length - 1]))
  const three = days[2]
  check(
    series(three).join() === days.slice(0, 3).map((s) => s.markets.eden.food.price).join(),
    'history: each day that passes adds the price the market really had',
  )
  check(series(days[days.length - 1]).length === HISTORY_DAYS, `history: no more than ${HISTORY_DAYS} days are kept`)

  // The player's own trade moves today's price, and then that day closes on it.
  const traded = { ...three, markets: { ...three.markets, eden: { ...three.markets.eden, food: { ...three.markets.eden.food, price: 999 } } } }
  check(series(traded).at(-1) === 999 && series(traded).length === 3, 'history: the last point is the price now')
  check(series(advanceDay(traded)).at(-2) === 999, 'history: a finished day keeps the price it closed at')

  const reloaded = migrate(JSON.parse(JSON.stringify(three)) as GameState)
  check(series(reloaded).join() === series(three).join(), 'history: it survives a save and load')

  // A day passed by a build that keeps no history.
  const gap = advanceDay({ ...three, day: three.day + 1 })
  check(series(gap).length === 2, 'history: after a gap it starts again rather than join across')
  check(series({ ...three, day: three.day + 1 }).length === 1, 'history: a stale history is not shown')

  const dirty = cleanPriceHistory({ day: 3, extra: 1, prices: { eden: { food: [5, 'x', 7, 8], water: 'no' } } })
  check(
    dirty?.prices.eden?.food?.join() === '7,8' && !dirty.prices.eden?.water && (dirty as { extra?: number }).extra === 1,
    'history: bad entries are dropped and unknown fields kept',
  )
  check(cleanPriceHistory('nonsense') === undefined && cleanPriceHistory(undefined) === undefined, 'history: rubbish is no history')
}
