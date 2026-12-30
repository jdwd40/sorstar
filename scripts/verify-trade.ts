/**
 * Checks for trading with more bite (#183). Run as part of `npm run verify`, or alone:
 * `npx tsx scripts/verify-trade.ts`. The full tables are `npx tsx scripts/trade-tables.ts`.
 */
import { pathToFileURL } from 'node:url'
import { COMMODITY_MAP, EVENT_MAX_DAYS, EVENT_MIN_DAYS, EVENT_NOTICE_DAYS, MARKET_EVENTS, MAX_ACTIVE_EVENTS, PLANETS, PLANET_MAP } from '../src/data/gameData'
import { createNewGame } from '../src/services/gameService'
import {
  commodityEventScale,
  eventTiming,
  isEventActive,
  isEventForecast,
  marketEventLogEntries,
  newsLine,
  sectorForecasts,
  sectorEvents,
  sectorNews,
} from '../src/services/marketEventService'
import { MAKES_AT, STOCK_RECOVERY, WANTS_AT, advanceDay, planetTrade, quoteBuy } from '../src/services/marketService'
import { migrate } from '../src/services/migrate'
import { PLANET_PROFILES } from '../src/planets/profiles'
import type { CommodityId, GameState } from '../src/types/game'
import { LATE, MID, STARTER, career, median, repeated, roads, type Rig } from './trade-runner'

type Check = (cond: boolean, label: string) => void

const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && [...a].sort().join() === [...b].sort().join()

export function verifyTrade(check: Check): void {
  // --- Makes and wants -----------------------------------------------------
  let plain = true
  let told = true
  const made = new Set<CommodityId>()
  for (const planet of PLANETS) {
    const { makes, wants } = planetTrade(planet)
    makes.forEach((g) => made.add(g))
    plain &&= makes.length >= 1 && makes.length <= 2 && wants.length >= 2 && wants.length <= 3
    const profile = PLANET_PROFILES[planet.id]
    told &&= !!profile && same(profile.exports, makes) && same(profile.imports, wants)
  }
  check(
    plain && made.size === Object.keys(COMMODITY_MAP).length,
    `trade: every world makes one or two goods (${Math.round(MAKES_AT * 100)}% of the usual price or less) and wants two or three (${Math.round(WANTS_AT * 100)}% or more), and every good is made somewhere`,
  )
  check(told, 'trade: what the planet screen and the market say a world makes and wants is what its prices do')

  // --- Short hops, long roads and the rest ---------------------------------
  const tables = new Map<Rig, ReturnType<typeof roads>>([STARTER, MID, LATE].map((rig) => [rig, roads(rig)]))
  const notes: string[] = []
  let longPays = true
  let level = true
  for (const rig of [MID, LATE]) {
    const all = tables.get(rig)!
    const short = all.filter((r) => r.ly <= 3)[0]
    const long = all.filter((r) => r.ly >= 8)[0]
    const middle = median(all.map((r) => r.perMinute))
    longPays &&= long.perMinute >= 0.5 * short.perMinute
    level &&= all[0].perMinute <= 4 * middle && all[0].perMinute <= 1.5 * all[2].perMinute
    notes.push(`${rig.name.split(':')[0].toLowerCase()} ${long.from} to ${long.to} ${Math.round(long.perMinute)} cr a minute against ${short.from} to ${short.to} ${Math.round(short.perMinute)}; best road ${(all[0].perMinute / middle).toFixed(1)} times the road in the middle`)
  }
  check(longPays, `trade: a good load on a road of 8 light years or more earns at least half as much a minute as the best hop of 3 or less (${notes.join('; ')})`)
  const first = tables.get(STARTER)!
  check(
    level && first[0].perMinute <= 4 * median(first.map((r) => r.perMinute)),
    `trade: no road towers over the rest: the best is within 4 times the road in the middle in every truck, and within half as much again of the third best (starter ${(first[0].perMinute / median(first.map((r) => r.perMinute))).toFixed(1)} times)`,
  )

  // --- Prices sink as you sell, and come back over days --------------------
  const hop = tables.get(LATE)!.filter((r) => r.ly <= 2)[0]
  const there = repeated(LATE, hop.from, hop.to, 8)
  const far = repeated(LATE, 'nextera', 'telos', 4)
  // The next three, before any news has had time to change the picture.
  const settled = (there[1] + there[2] + there[3]) / 3
  check(
    there.length === 8 && settled < 0.6 * there[0] && settled > 0,
    `trade: the best short hop run again and again sinks: ${hop.from} and ${hop.to} there and back makes ${there.map((v) => Math.round(v)).join(', ')} cr (recovery ${Math.round(STOCK_RECOVERY * 100)}% a day)`,
  )
  check(
    far.length === 4 && Math.min(...far) > 0.7 * far[0],
    `trade: the longest road is far enough apart in days to keep at least seven tenths of it: ${far.map((v) => Math.round(v)).join(', ')} cr a round trip`,
  )

  // --- News ----------------------------------------------------------------
  let s: GameState = { ...createNewGame(), contracts: [] }
  let announced = 0
  let early = true
  let quiet = true
  let spans = true
  let most = 0
  let told3 = 0
  const kinds = new Set<string>()
  for (let d = 0; d < 300; d++) {
    const known = new Set(s.activeEvents.map((e) => e.id))
    const before = s
    s = advanceDay(s)
    most = Math.max(most, s.activeEvents.length)
    for (const event of s.activeEvents) {
      if (known.has(event.id)) continue
      announced++
      kinds.add(event.eventType)
      early &&= event.startDay - s.day === EVENT_NOTICE_DAYS && isEventForecast(event, s.day) && !isEventActive(event, s.day)
      const span = event.endDay - event.startDay
      spans &&= span >= EVENT_MIN_DAYS && span >= 6 && span <= EVENT_MAX_DAYS
      // Until it starts it moves nothing.
      for (const id of Object.keys(COMMODITY_MAP) as CommodityId[]) {
        const others = s.activeEvents.filter((e) => e.id !== event.id)
        quiet &&= commodityEventScale(s.activeEvents, event.planetId, id, s.day) === commodityEventScale(others, event.planetId, id, s.day)
      }
    }
    // Wherever the trader is, an announcement is in the news.
    told3 += sectorForecasts(s.activeEvents, s.day).filter((e) => !known.has(e.id) && newsLine(e, s.day).includes(` in ${EVENT_NOTICE_DAYS} days`)).length
    void before
  }
  check(
    announced >= 85 && announced <= 170 && most <= MAX_ACTIVE_EVENTS && kinds.size >= MARKET_EVENTS.length - 2 && MARKET_EVENTS.length >= 16,
    `trade: news comes every two or three days (${announced} in 300 days, ${kinds.size} of ${MARKET_EVENTS.length} kinds, never more than ${most} known at once)`,
  )
  check(
    early && quiet && spans && told3 === announced,
    `trade: every event is announced ${EVENT_NOTICE_DAYS} days before it starts, moves no price until then, runs ${EVENT_MIN_DAYS} to ${EVENT_MAX_DAYS} days, and is in the news wherever the trader is`,
  )
  const coming = s.activeEvents.find((e) => isEventForecast(e, s.day))
  const running = s.activeEvents.find((e) => isEventActive(e, s.day))
  check(
    sectorNews(s.activeEvents, s.day).length === s.activeEvents.length && sectorEvents(s.activeEvents, s.day).every((e) => isEventActive(e, s.day)) &&
      (!coming || /^in \d+ days?, for \d+$/.test(eventTiming(coming, s.day))) && (!running || /^\d+ days? left$/.test(eventTiming(running, s.day))),
    'trade: what is running and what is coming each say their days',
  )

  // An announced event says so in the log when it starts where the trader is; one already running does not say it twice.
  const known = { id: 'x', eventType: 'crop-failure', planetId: 'eden', startDay: 5, endDay: 12 }
  const begun = marketEventLogEntries([known], [known], 'eden', 5, 4)
  const arrived = marketEventLogEntries([known], [known], 'eden', 7, 2)
  check(
    begun.length === 1 && /^Crop Failure at Eden Prime: .* for 7 days\.$/.test(begun[0].text) && arrived.length === 1 &&
      marketEventLogEntries([known], [known], 'eden', 6, 5).length === 0 && marketEventLogEntries([known], [known], 'eden', 4, 3).length === 0 &&
      marketEventLogEntries([known], [known], 'korbant', 5, 4).length === 0,
    `trade: an event that was news is logged once when it starts at the trader's port, or on arriving after it has (${begun[0]?.text ?? 'nothing'})`,
  )

  // --- A save from before markets were deepened ----------------------------
  const fresh: GameState = { ...createNewGame(), contracts: [] }
  const shallow = structuredClone(fresh)
  for (const record of Object.values(shallow.markets)) {
    for (const listing of Object.values(record)) {
      // Half as deep, and half drained.
      listing.baseStock = Math.round(listing.baseStock / 2)
      listing.stockMax = Math.round(listing.baseStock * 1.5)
      listing.stock = Math.round(listing.baseStock / 2)
    }
  }
  const once = migrate(shallow)
  const twice = migrate(structuredClone(once))
  let deep = true
  let kept = true
  for (const [planetId, record] of Object.entries(once.markets)) {
    for (const [good, listing] of Object.entries(record)) {
      const now = fresh.markets[planetId][good as CommodityId]
      deep &&= listing.baseStock === now.baseStock && listing.stockMax === now.stockMax
      kept &&= Math.abs(listing.stock - now.baseStock / 2) <= 1 && listing.price > now.price
    }
  }
  check(
    deep && kept && JSON.stringify(twice.markets) === JSON.stringify(once.markets) && migrate(structuredClone(fresh)).markets.eden.food.stock === fresh.markets.eden.food.stock,
    'trade: a save from before comes to the depth markets have today, each stock keeping its share, and loading it twice changes nothing more',
  )
  // Depth is part of what a price is remembered by: the same stock in a shallow and a deep market is two prices.
  const food = COMMODITY_MAP.food
  const deepOne = { ...fresh.markets.eden.food, stock: 100 }
  const thinOne = { ...deepOne, baseStock: 117 }
  const costOf = (listing: typeof deepOne) => quoteBuy(PLANET_MAP.eden, food, listing, 1, 3, 1).cost
  const a1 = costOf(thinOne)
  const b1 = costOf(deepOne)
  check(
    a1 !== b1 && costOf(thinOne) === a1 && costOf(deepOne) === b1,
    `trade: a shallow market and a deep one with the same stock are priced apart in one session (${a1} and ${b1} cr)`,
  )

  // --- The pace of a career ------------------------------------------------
  const one = career(1)
  const trailerOrCab = Math.min(one.firsts['trailer long'] ?? Infinity, one.firsts['cab kite'] ?? Infinity)
  check(
    (one.firsts['cargo step 1'] ?? Infinity) <= (one.firsts['run 2'] ?? 0) && trailerOrCab <= 40 && one.minutes >= 80 && one.minutes <= 130,
    `trade: a career from a new game buys its first upgrade after ${(one.firsts['cargo step 1'] ?? Infinity) <= (one.firsts['run 1'] ?? 0) ? 'one run' : 'two runs'}, a trailer or a cab at ${trailerOrCab.toFixed(0)} flying minutes and is worth 100,000 cr at ${one.minutes.toFixed(0)}`,
  )
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let failures = 0
  verifyTrade((cond, label) => {
    console.log(`${cond ? 'PASS' : 'FAIL'} - ${label}`)
    if (!cond) failures++
  })
  process.exit(failures === 0 ? 0 : 1)
}
