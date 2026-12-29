/**
 * Living Planets (#132): Food out from Eden Prime, Metals back from Ironreach,
 * flown on the highway through the real `GameSession`, on a quiet sector and
 * with market events that are active or run out on the way.
 *
 * Each trip is flown twice, once reading the planet overview after every action,
 * every second of flight and at every stop. Reading it must change nothing, and
 * what it says must be what the Market and the running events say.
 *
 *   npx tsx scripts/verify-round-trip.ts            run the check
 *   npx tsx scripts/verify-round-trip.ts out.json   and write what each trip came to
 */
import { writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { createNewGame } from '../src/services/gameService'
import { createMarkets, quoteBuy } from '../src/services/marketService'
import { eventsAt, isEventActive } from '../src/services/marketEventService'
import { COMMODITIES, MARKET_EVENT_MAP, PLANET_MAP, PLANETS } from '../src/data/gameData'
import { planetOverview } from '../src/planets/overview'
import type { GameState, MarketEvent } from '../src/types/game'
import { Browser, settle, type Tab } from './verify-journey'

type Check = (cond: boolean, label: string) => void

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

/** The overview's figures against the save they were read from. */
function checkFacts(game: GameState, where: string, check: Check): void {
  const facts = planetOverview(game)
  const market = game.markets[game.planetId]
  const wrong = facts.listings.filter(
    (l) =>
      l.price !== market[l.commodityId].price ||
      l.stock !== market[l.commodityId].stock ||
      l.held !== (game.cargo[l.commodityId] ?? 0),
  )
  check(
    facts.day === game.day && facts.listings.length === COMMODITIES.length && wrong.length === 0,
    `${where}: the overview's prices, stock and hold are the Market's (${wrong.map((l) => l.commodityId).join(', ')})`,
  )
  const running = eventsAt(game.activeEvents, game.planetId, game.day).map((e) => e.id)
  check(
    JSON.stringify(facts.news.map((n) => n.id)) === JSON.stringify(running) && (running.length === 0) === (facts.quietMessage !== null),
    `${where}: the overview's news is the events running here (${facts.news.map((n) => n.id).join(', ')})`,
  )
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
  log: game.log.map((l) => `${l.icon} ${l.text}`),
})

async function roundTrip(
  name: string,
  events: MarketEvent[],
  looking: boolean,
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
  let glances = 0
  let disturbed = 0
  /** Reads the overview as a player with it open would, over and over. */
  const glance = () => {
    if (!looking) return
    const before = JSON.stringify(tab.game)
    const writes = browser.storage.writes
    const first = JSON.stringify(planetOverview(tab.game))
    const second = JSON.stringify(planetOverview(tab.game))
    glances++
    if (first !== second || JSON.stringify(tab.game) !== before || browser.storage.writes !== writes) disturbed++
  }
  const look = () => {
    checkListings(tab.game, `${name}, ${tab.game.planetId}`, check)
    glance()
    if (looking) checkFacts(tab.game, `${name}, ${tab.game.planetId}`, check)
    stops.push(structuredClone(stop(tab.game)))
  }
  const act = (ok: boolean, label: string) => {
    check(ok, `${name}: ${label}`)
    glance()
  }
  const fly = () => {
    for (let i = 0; i < 600 && tab.game.journey; i++) {
      tab.fly(1_000)
      glance()
    }
    check(!tab.game.journey, `${name}: the flight docks`)
  }

  look()
  act(tab.buy('food', UNITS).ok, 'Food bought at Eden')
  act(tab.session.bookJourney('ironreach', 'chill').ok, 'flight to Ironreach booked')
  fly()
  look()
  act(tab.sell('food', UNITS).ok, 'Food sold at Ironreach')
  act(tab.buy('metals', UNITS).ok, 'Metals bought at Ironreach')
  act(tab.session.bookJourney('eden', 'chill').ok, 'flight to Eden booked')
  fly()
  look()
  act(tab.sell('metals', UNITS).ok, 'Metals sold at Eden')
  look()
  await settle()

  check(tab.arrivals.length === 2, `${name}: two arrival receipts (${tab.arrivals.length})`)
  check(tab.game.planetId === 'eden' && !tab.game.journey, `${name}: ends docked at Eden`)
  if (looking) check(disturbed === 0 && glances > 100, `${name}: ${glances} looks changed nothing (${disturbed} did)`)
  const arrivals = tab.arrivals.map((a) => ({ ...a, state: undefined }))
  return { stops, arrivals }
}

export async function verifyRoundTrip(check: Check): Promise<Record<string, unknown>> {
  const results: Record<string, unknown> = {}
  const quiet = console.error
  console.error = () => {}
  try {
    // The days the two flights take, from a trip with nothing in the way.
    const dry = await roundTrip('dry run', [], false, check)
    const [arrival, home] = [dry.stops[1].day, dry.stops[2].day]
    for (const [name, events] of SCENARIOS) {
      const list = events(arrival, home)
      const plain = await roundTrip(name, list, false, check)
      const looked = await roundTrip(`${name}, looking`, list, true, check)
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
  console.log(`${checks - failed.length}/${checks} round-trip checks passed`)
  process.exit(failed.length ? 1 : 0)
}
