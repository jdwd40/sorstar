/**
 * Living Planets (#132): Food out from Eden Prime, Metals back from Ironreach,
 * flown on the highway through the real `GameSession`, on a quiet sector and
 * with market events that are active or run out on the way.
 *
 * Each trip is flown twice, once looking at the planet overview at every stop.
 * Looking must change nothing. Until `src/planets/overview.ts` exists there is
 * nothing to look at and the second run only proves the trip repeats exactly.
 *
 *   npx tsx scripts/verify-round-trip.ts            run the check
 *   npx tsx scripts/verify-round-trip.ts out.json   and write what each trip came to
 */
import { existsSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { createNewGame } from '../src/services/gameService'
import { createMarkets, quoteBuy } from '../src/services/marketService'
import { isEventActive } from '../src/services/marketEventService'
import { COMMODITIES, MARKET_EVENT_MAP, PLANET_MAP, PLANETS } from '../src/data/gameData'
import type { GameState, MarketEvent } from '../src/types/game'
import { Browser, settle, type Tab } from './verify-journey'

type Check = (cond: boolean, label: string) => void
type Peek = (game: GameState) => unknown

const UNITS = 12
const event = (eventType: string, planetId: string, endDay: number): MarketEvent => ({
  id: `${eventType}@${planetId}#1`,
  eventType,
  planetId,
  startDay: 1,
  endDay,
})
const harvest = (endDay: number) => event('bumper-harvest', 'eden', endDay)
const strike = (endDay: number) => event('mining-strike', 'ironreach', endDay)

/** `arrival` is the day the ship is due at Ironreach, `home` the day it is due back. */
const SCENARIOS: [string, (arrival: number, home: number) => MarketEvent[]][] = [
  ['quiet', () => []],
  ['active the whole way', (_a, home) => [harvest(home + 5), strike(home + 5)]],
  // An event's `endDay` is the first day it no longer runs.
  ['harvest ends on the way out, strike still running on arrival', (a) => [harvest(2), strike(a + 1)]],
  ['strike runs out on the day of arrival', (a) => [strike(a)]],
]

async function overviewPeek(): Promise<Peek | null> {
  const file = new URL('../src/planets/overview.ts', import.meta.url)
  if (!existsSync(file)) return null
  const module = (await import(file.href)) as { planetOverview: Peek }
  return module.planetOverview
}

/** Every listing here must be the price without events times what the running events put on it. */
function checkListings(game: GameState, where: string, check: Check): void {
  const planet = PLANET_MAP[game.planetId]
  const wrong: string[] = []
  for (const commodity of COMMODITIES) {
    const listing = game.markets[planet.id][commodity.id]
    const scale = game.activeEvents
      .filter((e) => e.planetId === planet.id && isEventActive(e, game.day))
      .reduce((s, e) => s * (MARKET_EVENT_MAP[e.eventType].modifiers[commodity.id] ?? 1), 1)
    const plain = quoteBuy(planet, commodity, listing, 0, game.day, 1).price
    // Both figures are whole credits, so allow for the rounding of each.
    if (Math.abs(listing.price - plain * scale) > 0.5 * scale + 0.5) {
      wrong.push(`${commodity.id} ${listing.price} for ${plain}x${scale}`)
    }
  }
  check(wrong.length === 0, `${where}: listings match the events running on day ${game.day} (${wrong.join(', ')})`)
}

const port = (game: GameState, id: string) =>
  Object.fromEntries(Object.entries(game.markets[id]).map(([c, l]) => [c, [l.price, l.stock]]))

const stop = (game: GameState) => ({
  planet: game.planetId,
  day: game.day,
  credits: game.credits,
  cargo: game.cargo,
  costBasis: game.costBasis,
  markets: { eden: port(game, 'eden'), ironreach: port(game, 'ironreach') },
  events: game.activeEvents,
  contracts: game.contracts,
  ledger: game.ledger,
  stats: game.stats,
  log: game.log.map((l) => `${l.icon} ${l.message}`),
})

async function roundTrip(
  name: string,
  events: MarketEvent[],
  peek: Peek | null,
  check: Check,
): Promise<{ stops: ReturnType<typeof stop>[]; arrivals: unknown[] }> {
  const browser = new Browser()
  const tab: Tab = await browser.tab()
  const fresh = createNewGame()
  tab.session.replace({
    ...fresh,
    createdAt: browser.now,
    updatedAt: browser.now,
    activeEvents: events,
    markets: createMarkets(PLANETS.map((p) => p.id), fresh.day, events),
  })
  const stops: ReturnType<typeof stop>[] = []
  const look = () => {
    checkListings(tab.game, `${name}, ${tab.game.planetId}`, check)
    if (peek) {
      const before = JSON.stringify(tab.game)
      const writes = browser.storage.writes
      const first = JSON.stringify(peek(tab.game))
      const second = JSON.stringify(peek(tab.game))
      check(first === second, `${name}: the overview reads the same twice`)
      check(JSON.stringify(tab.game) === before && browser.storage.writes === writes, `${name}: looking changes nothing`)
    }
    stops.push(structuredClone(stop(tab.game)))
  }
  const fly = () => {
    for (let i = 0; i < 600 && tab.game.journey; i++) tab.fly(1_000)
    check(!tab.game.journey, `${name}: the flight docks`)
  }

  look()
  check(tab.buy('food', UNITS).ok, `${name}: Food bought at Eden`)
  check(tab.session.bookJourney('ironreach', 'chill').ok, `${name}: flight to Ironreach booked`)
  fly()
  look()
  check(tab.sell('food', UNITS).ok, `${name}: Food sold at Ironreach`)
  check(tab.buy('metals', UNITS).ok, `${name}: Metals bought at Ironreach`)
  check(tab.session.bookJourney('eden', 'chill').ok, `${name}: flight to Eden booked`)
  fly()
  look()
  check(tab.sell('metals', UNITS).ok, `${name}: Metals sold at Eden`)
  look()
  await settle()

  check(tab.arrivals.length === 2, `${name}: two arrival receipts (${tab.arrivals.length})`)
  check(tab.game.planetId === 'eden' && !tab.game.journey, `${name}: ends docked at Eden`)
  const arrivals = tab.arrivals.map((a) => ({ ...a, state: undefined }))
  return { stops, arrivals }
}

export async function verifyRoundTrip(check: Check): Promise<Record<string, unknown>> {
  const peek = await overviewPeek()
  const results: Record<string, unknown> = { overview: peek !== null }
  const quiet = console.error
  console.error = () => {}
  try {
    // The days the two flights take, from a trip with nothing in the way.
    const dry = await roundTrip('dry run', [], null, check)
    const [arrival, home] = [dry.stops[1].day, dry.stops[2].day]
    for (const [name, events] of SCENARIOS) {
      const list = events(arrival, home)
      const plain = await roundTrip(name, list, null, check)
      const looked = await roundTrip(`${name}, looking`, list, peek, check)
      check(JSON.stringify(plain) === JSON.stringify(looked), `${name}: the same ledger, market and arrivals with a look at every stop`)
      for (const injected of list) {
        plain.stops.forEach((s) => {
          const running = s.events.some((e) => e.id === injected.id)
          check(running === s.day < injected.endDay, `${name}: ${injected.eventType} listed only before day ${injected.endDay} (day ${s.day})`)
        })
      }
      results[name] = plain
    }
  } finally {
    console.error = quiet
    Reflect.deleteProperty(globalThis, 'window')
  }
  return results
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  let checks = 0
  const failed: string[] = []
  const results = await verifyRoundTrip((cond, label) => {
    checks++
    if (!cond) failed.push(label)
  })
  if (process.argv[2]) writeFileSync(process.argv[2], JSON.stringify(results, null, 1))
  failed.forEach((label) => console.log(`✗ ${label}`))
  console.log(`${checks - failed.length}/${checks} round-trip checks passed, overview ${results.overview ? 'looked at' : 'not there yet'}`)
  process.exit(failed.length ? 1 : 0)
}
