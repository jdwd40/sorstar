/**
 * The prices each market has really had, day by day, for the trend charts.
 *
 * Only the day's turn adds to it, so drawing a screen never does, and a day that
 * passes on a trip counts like any other. `day` is the day of the newest price
 * and the rest run back from it one day each. A save played on by a build that
 * keeps no history has a hole in it: it starts again rather than join across.
 */
import type { CommodityId, Markets, PriceHistory } from '../types/game'

export const HISTORY_DAYS = 14

type Plain = Record<string, unknown>
const isPlain = (v: unknown): v is Plain => !!v && typeof v === 'object' && !Array.isArray(v)

/** The history after the markets turn from `before`, on `day`, to `after` the next day. */
export function recordPrices(history: PriceHistory | undefined, day: number, before: Markets, after: Markets): PriceHistory {
  const kept = history?.day === day ? history.prices : {}
  const prices: PriceHistory['prices'] = {}
  for (const [planetId, record] of Object.entries(after)) {
    const market: Partial<Record<CommodityId, number[]>> = {}
    for (const id of Object.keys(record) as CommodityId[]) {
      // A finished day keeps the price it closed at, after the day's own trades:
      // that is the price "since yesterday" is measured from.
      const earlier = kept[planetId]?.[id]?.slice(0, -1) ?? []
      market[id] = [...earlier, before[planetId]?.[id]?.price ?? record[id].price, record[id].price].slice(-HISTORY_DAYS)
    }
    prices[planetId] = market
  }
  return { ...history, day: day + 1, prices }
}

/** A market's prices up to today, oldest first. The last is always the price now. */
export function priceSeries(
  history: PriceHistory | undefined,
  day: number,
  planetId: string,
  commodityId: CommodityId,
  today: number,
): number[] {
  const past = history?.day === day ? history.prices[planetId]?.[commodityId] : undefined
  return [...(past?.slice(0, -1) ?? []), today]
}

/** What a stored history can be trusted for. What a later build added is carried along. */
export function cleanPriceHistory(raw: unknown): PriceHistory | undefined {
  if (!isPlain(raw) || typeof raw.day !== 'number' || !Number.isInteger(raw.day) || !isPlain(raw.prices)) return undefined
  const prices: Record<string, Record<string, number[]>> = {}
  for (const [planetId, record] of Object.entries(raw.prices)) {
    if (!isPlain(record)) continue
    const market: Record<string, number[]> = {}
    for (const [id, list] of Object.entries(record)) {
      if (!Array.isArray(list)) continue
      // A bad entry breaks the run of days, so only what follows the last one is kept.
      const bad = list.map((n) => typeof n === 'number' && Number.isFinite(n) && n >= 0).lastIndexOf(false)
      const run = (list as number[]).slice(bad + 1).slice(-HISTORY_DAYS)
      if (run.length) market[id] = run
    }
    prices[planetId] = market
  }
  return { ...raw, day: raw.day, prices }
}

/** The chart in words. */
export function trendSummary(series: number[]): string {
  if (series.length < 2) return 'Only today’s price so far. The trend builds as days pass.'
  const first = series[0]
  const last = series[series.length - 1]
  const change = first > 0 ? Math.round(((last - first) / first) * 100) : 0
  const moved = change === 0 ? 'Level' : change > 0 ? `Up ${change}%` : `Down ${-change}%`
  return `${moved} over ${series.length} days: from ${first} to ${last} cr, low ${Math.min(...series)}, high ${Math.max(...series)}.`
}
