/**
 * Checks for a highway flight as part of the save: booking, saving, reloading,
 * docking and settling. Run as part of `npm run verify`.
 *
 * These drive the real `GameSession` over the real stores. Only the edges are
 * stand-ins: the clock is a number, localStorage is a Map, and the PocketBase
 * server is a few lines behind `fetch`. A "reload" is a new session and a new
 * store over the same storage, which is all a browser reload leaves behind.
 */
import { createNewGame } from '../src/services/gameService'
import { buyCommodity, sellCommodity, waitDay } from '../src/services/marketService'
import { arrive, canTravel, depart, resolveEncounter, travel } from '../src/services/travelService'
import { encounterOptions } from '../src/services/encounterService'
import { acceptContract, settleContracts } from '../src/services/contractService'
import { buyUpgrade } from '../src/services/playerService'
import { bookJourney, cleanJourney, journeyRoute, syncJourney } from '../src/services/journeyService'
import { CHECKPOINT_MS, GameSession, type ActionResult } from '../src/services/gameSession'
import { LocalStorageGameStore, UNREADABLE_SAVE_PREFIX, type GameStore } from '../src/services/gameStore'
import { PocketBaseGameStore } from '../src/services/pocketBaseStore'
import { migrate } from '../src/services/migrate'
import type { TravelResult } from '../src/services/travelService'
import type { CommodityId, Contract, GameState, Journey } from '../src/types/game'
import { GAME_VERSION, PLANETS, SAVE_KEY } from '../src/data/gameData'
import { addStop, advanceFlight, createFlight, restoreFlight, type FlightRoute } from '../src/flight'

type Check = (cond: boolean, label: string) => void

export const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)
export const copy = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T
/** Lets every save and load already started run to its end. */
export const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

/** The parts of a save the economy is made of: all of it but the bookkeeping. */
const economy = (s: GameState) => ({ ...s, revision: 0, createdAt: 0, updatedAt: 0 })

class FakeStorage {
  readonly items = new Map<string, string>()
  writes = 0
  full = false
  getItem(key: string): string | null {
    return this.items.get(key) ?? null
  }
  setItem(key: string, value: string): void {
    if (this.full) throw new Error('QuotaExceededError')
    this.writes++
    this.items.set(key, value)
  }
  removeItem(key: string): void {
    this.items.delete(key)
  }
}

/** One browser profile: a clock and the storage its tabs share. */
export class Browser {
  now = 1_700_000_000_000
  storage = new FakeStorage()

  constructor() {
    Object.assign(globalThis, { window: { localStorage: this.storage, addEventListener() {} } })
  }

  get stored(): GameState {
    return JSON.parse(this.storage.getItem(SAVE_KEY)!) as GameState
  }

  async tab(store: GameStore = new LocalStorageGameStore()): Promise<Tab> {
    const tab = new Tab(this, store)
    await tab.session.load()
    await settle()
    return tab
  }
}

export class Tab {
  readonly arrivals: TravelResult[] = []
  readonly persist: boolean[] = []
  readonly loads: boolean[] = []
  readonly session: GameSession

  constructor(
    readonly browser: Browser,
    readonly store: GameStore,
  ) {
    this.session = new GameSession(
      store,
      {
        onGame() {},
        onLoad: (ok) => this.loads.push(ok),
        onPersistError: (failed) => this.persist.push(failed),
        onArrival: (info) => this.arrivals.push(info),
      },
      () => browser.now,
    )
  }

  get game(): GameState {
    return this.session.game!
  }

  buy(id: CommodityId, qty: number): ActionResult {
    return this.session.act((s) => buyCommodity(s, id, qty), () => [], () => ({ message: '' }))
  }

  sell(id: CommodityId, qty: number): ActionResult {
    return this.session.act((s) => sellCommodity(s, id, qty), () => [], () => ({ message: '' }))
  }

  /** Ticks for `ms` of clock time, a step at a time. */
  fly(ms: number, stepMs = 1_000): void {
    const end = this.browser.now + ms
    while (this.browser.now < end) {
      this.browser.now = Math.min(end, this.browser.now + stepMs)
      this.session.tick()
    }
  }
}

const EDEN_IRONREACH_MS = 90_000

/** The epic's round trip. `leg` flies one booked journey and returns the tab to go on with. */
async function roundTrip(leg: (browser: Browser, tab: Tab) => Promise<Tab>) {
  const browser = new Browser()
  let tab = await browser.tab()
  tab.session.replace(createNewGame())
  const oks: boolean[] = []
  oks.push(tab.buy('food', 12).ok, tab.session.bookJourney('ironreach').ok)
  tab = await leg(browser, tab)
  const midway = tab.game
  oks.push(tab.sell('food', 12).ok, tab.buy('metals', 12).ok, tab.session.bookJourney('eden').ok)
  tab = await leg(browser, tab)
  oks.push(tab.sell('metals', 12).ok)
  await settle()
  return { browser, tab, midway, ok: oks.every(Boolean) }
}

/** The same round trip by the jump the game has always had. */
function roundTripByJump(): GameState {
  const step = (r: { state: GameState; error?: string; encounter?: unknown }): GameState => {
    if (r.error || r.encounter) throw new Error(r.error ?? 'the baseline trip met an encounter')
    return r.state
  }
  let s = step(buyCommodity(createNewGame(), 'food', 12))
  s = step(travel(s, 'ironreach'))
  s = step(sellCommodity(s, 'food', 12))
  s = step(buyCommodity(s, 'metals', 12))
  s = step(travel(s, 'eden'))
  return step(sellCommodity(s, 'metals', 12))
}

const jumpLines = (s: GameState): number => s.log.filter((l) => l.icon === '🚀').length

export async function verifyJourney(check: Check): Promise<void> {
  const quiet = console.error
  console.error = () => {}
  try {
    await verifyLedger(check)
    await verifyEveryRoute(check)
    await verifyGuards(check)
    await verifyClock(check)
    await verifyDeadlines(check)
    await verifySaving(check)
    await verifySaveProtection(check)
    await verifyTabs(check)
    await verifyPocketBase(check)
    await verifyOldSaves(check)
    verifyDamage(check)
    verifyRetune(check)
  } finally {
    console.error = quiet
    Reflect.deleteProperty(globalThis, 'window')
  }
}

// --- The epic's ledger ------------------------------------------------------

async function verifyLedger(check: Check): Promise<void> {
  const baseline = roundTripByJump()
  const reload = (b: Browser) => b.tab()
  const flights: [string, (b: Browser, t: Tab) => Promise<Tab>][] = [
    [
      'uninterrupted',
      async (_b, t) => {
        t.fly(EDEN_IRONREACH_MS, 16)
        return t
      },
    ],
    [
      'with a reload at departure',
      async (b) => {
        const t = await reload(b)
        t.fly(EDEN_IRONREACH_MS)
        return t
      },
    ],
    [
      'with a reload midway',
      async (b, t) => {
        t.fly(47_300)
        const next = await reload(b)
        next.fly(EDEN_IRONREACH_MS)
        return next
      },
    ],
    [
      'with a reload at arrival',
      async (b, t) => {
        t.fly(EDEN_IRONREACH_MS)
        await settle()
        return reload(b)
      },
    ],
    [
      'with a reload every seven seconds',
      async (b, t) => {
        let next = t
        for (let i = 0; i < 14; i++) {
          next.fly(7_000)
          await settle()
          next = await reload(b)
        }
        return next
      },
    ],
    [
      'closed for the whole flight',
      async (b) => {
        b.now += 24 * 60 * 60 * 1000
        return reload(b)
      },
    ],
  ]
  for (const [name, leg] of flights) {
    const { browser, tab, midway, ok } = await roundTrip(leg)
    const s = tab.game
    check(
      ok && s.day === 7 && s.credits === 1603 && s.stats.tradingProfit === 439 && s.stats.tripsMade === 2,
      `journey: the epic round trip ${name}: day ${s.day}, ${s.credits} cr, ${s.stats.tradingProfit} cr trading profit, ${s.stats.tripsMade} trips`,
    )
    check(
      midway.day === 4 && midway.planetId === 'ironreach' && jumpLines(midway) === 1 && jumpLines(s) === 2,
      `journey: ... docks at Ironreach on day 4, with one log line for each trip`,
    )
    check(
      same(s.markets, baseline.markets) &&
        same(s.activeEvents, baseline.activeEvents) &&
        same(s.contracts, baseline.contracts) &&
        same(s.stats, { ...baseline.stats, maxNetWorth: s.stats.maxNetWorth }) &&
        same(browser.stored, s),
      `journey: ... leaves the markets, events, contracts and stats an ordinary jump leaves, all of it saved`,
    )
  }
}

// --- Every route, against the jump ------------------------------------------

async function verifyEveryRoute(check: Check): Promise<void> {
  // A played-in save, so there are events and accepted contracts to settle.
  let start = createNewGame()
  start = acceptContract(start, start.contracts[0].id).state
  for (let i = 0; i < 9; i++) start = waitDay(start).state
  let compared = 0
  let agreed = 0
  let encounters = 0
  for (const from of PLANETS) {
    for (const to of PLANETS) {
      if (from.id === to.id) continue
      const docked = settleContracts({ ...start, planetId: from.id, credits: 5000 })
      const booked = bookJourney(docked, to.id, 1_000)
      if (booked.error || booked.state.pendingEncounter) encounters++
      const flown = syncJourney(booked.state, 1_000 + 20 * 60_000)
      const left = depart(docked, to.id)
      if ('error' in left) throw new Error(left.error)
      const jumped = arrive(left.state, to.id, left.days)
      const plain = travel(docked, to.id)
      compared++
      if (
        flown.arrival !== undefined &&
        same(flown.state, jumped) &&
        (plain.encounter !== undefined || same(flown.state, plain.state)) &&
        flown.arrival.days === left.days &&
        flown.arrival.fuelCost === left.cost
      ) {
        agreed++
      }
    }
  }
  check(
    compared === 72 && agreed === 72,
    `journey: all 72 routes settle exactly as an uninterrupted jump does (${agreed}/${compared})`,
  )
  check(encounters === 0, 'journey: booking a flight never rolls a blocking encounter')
}

// --- What is refused in flight ----------------------------------------------

async function verifyGuards(check: Check): Promise<void> {
  const browser = new Browser()
  const tab = await browser.tab()
  check(!tab.session.bookJourney('ironreach').ok, 'journey: no flight without a game')
  tab.session.replace(createNewGame())
  check(
    !tab.session.bookJourney('eden').ok && !tab.session.bookJourney('nowhere').ok && tab.game.credits === 1200,
    'journey: a flight to here or to nowhere is refused and charges nothing',
  )
  tab.buy('food', 4)
  const stocked = tab.game.credits
  tab.session.bookJourney('ironreach')
  const before = tab.game
  check(
    before.credits === stocked - 18 &&
      before.journey?.fuelPaid === 18 &&
      before.stats.tripsMade === 1 &&
      before.day === 1 &&
      before.planetId === 'eden',
    'journey: departure charges the fuel and counts the trip, and moves neither the day nor the planet',
  )
  const act = (run: (s: GameState) => { state: GameState; error?: string }) =>
    tab.session.act(run, () => [], () => ({ message: '' }))
  const refused = [
    act((s) => buyCommodity(s, 'food', 1)),
    act((s) => sellCommodity(s, 'food', 1)),
    act(waitDay),
    act((s) => buyUpgrade(s, 'cargo')),
    act((s) => acceptContract(s, s.contracts[0].id)),
    act((s) => travel(s, 'drax')),
    tab.session.bookJourney('ironreach'),
    tab.session.bookJourney('drax'),
  ]
  check(
    refused.every((r) => !r.ok && r.message.includes('in flight')) && tab.game === before,
    'journey: buying, selling, waiting, upgrading, contracts and a second launch are all refused in flight',
  )
  check(
    !canTravel(before, 'drax').ok &&
      travel(before, 'drax').state === before &&
      bookJourney(before, 'drax', browser.now).state === before,
    'journey: the travel services refuse a second departure themselves',
  )
  tab.fly(EDEN_IRONREACH_MS)
  const docked = tab.game
  tab.fly(60_000)
  tab.session.beat()
  tab.session.handOver()
  check(
    tab.game === docked && tab.arrivals.length === 1 && tab.session.tick() === null && docked.day === 4,
    'journey: once docked, more ticks, heartbeats and handovers change nothing',
  )
  check(tab.sell('food', 4).ok, 'journey: trading opens again at the dock')
}

// --- The clock ---------------------------------------------------------------

async function verifyClock(check: Check): Promise<void> {
  const inFlight = async () => {
    const browser = new Browser()
    const tab = await browser.tab()
    tab.session.replace(createNewGame())
    tab.session.bookJourney('ironreach')
    tab.fly(40_000)
    return { browser, tab }
  }
  {
    const { browser, tab } = await inFlight()
    const at = tab.game.journey!.flight.distance
    browser.now -= 3 * 60 * 60 * 1000
    tab.session.tick()
    const held = tab.game.journey!.flight.distance === at
    tab.fly(49_000)
    const waiting = tab.game.journey !== null
    tab.fly(1_000)
    check(
      held && waiting && tab.game.journey === null && tab.game.day === 4,
      'journey: a clock put back three hours costs nothing and gains nothing',
    )
  }
  {
    const { browser, tab } = await inFlight()
    tab.session.handOver() // what leaving the page does
    browser.now -= 3 * 60 * 60 * 1000
    const later = await browser.tab()
    later.fly(50_000)
    check(later.game.journey === null && later.game.day === 4, 'journey: ... the same across a reload')
  }
  {
    const { browser, tab } = await inFlight()
    tab.session.setJourneyPaused(true)
    const at = tab.game.journey!.flight
    tab.fly(5 * 60_000)
    await settle()
    browser.now += 24 * 60 * 60 * 1000
    const later = await browser.tab()
    const kept = later.game.journey!.paused && same(later.game.journey!.flight, at)
    later.session.setJourneyPaused(false)
    later.fly(49_000)
    const waiting = later.game.journey !== null
    later.fly(1_000)
    check(
      kept && waiting && later.game.journey === null,
      'journey: a paused flight stays where it is, over a day and a reload, until it is resumed',
    )
  }
  {
    const { browser, tab } = await inFlight()
    const fast = { cruiseSpeed: 360 }
    tab.session.setManualControl(true)
    for (let i = 0; i < 60; i++) {
      browser.now += 100
      tab.session.tick(fast)
    }
    const manual = tab.game.journey!
    check(
      manual.control === 'manual' && manual.flight.pace > 1.2,
      'journey: at the controls the ship builds towards the speed asked for',
    )
    tab.session.handOver()
    check(
      tab.game.journey!.control === 'autopilot' && browser.stored.journey!.control === 'autopilot',
      'journey: looking away saves the flight and hands it to the autopilot',
    )
    tab.session.setManualControl(true)
    browser.now += 10_000
    tab.session.tick(fast)
    check(
      tab.game.journey!.control === 'autopilot',
      'journey: ten seconds with nobody there is flown by the autopilot, not at the last speed asked for',
    )
    tab.session.setManualControl(true)
    await settle()
    const later = await browser.tab()
    check(
      browser.stored.journey!.control === 'manual' && later.game.journey!.control === 'autopilot',
      'journey: a reload at the controls comes back on autopilot',
    )
  }
  {
    // Stops, which nothing books yet, on a save that has one.
    const browser = new Browser()
    const booked = bookJourney(createNewGame(), 'ironreach', browser.now).state
    const route = journeyRoute(booked.journey!)
    const stop = addStop(route, booked.journey!.flight, { id: 'depot', distance: route.length / 2 })
    if (!stop.ok) throw new Error(stop.reason)
    browser.storage.setItem(
      SAVE_KEY,
      JSON.stringify({ ...booked, journey: { ...booked.journey!, flight: stop.state } }),
    )
    browser.now += 24 * 60 * 60 * 1000
    const tab = await browser.tab()
    check(
      tab.game.journey?.flight.holdingStopId === 'depot' && tab.game.day === 1 && tab.arrivals.length === 0,
      'journey: a day away stops at the next required stop, with nothing settled',
    )
    const wrong = tab.session.releaseStop('garage')
    tab.session.setJourneyPaused(true)
    const released = tab.session.releaseStop('depot')
    const paused = tab.game.journey!
    tab.session.setJourneyPaused(false)
    tab.fly(EDEN_IRONREACH_MS)
    check(
      !wrong.ok &&
        released.ok &&
        paused.paused &&
        paused.flight.holdingStopId === null &&
        tab.game.journey === null &&
        tab.game.day === 4,
      'journey: a stop released while paused stays released, and the flight then finishes',
    )
  }
}

// --- Contracts ---------------------------------------------------------------

async function verifyDeadlines(check: Check): Promise<void> {
  const contract = (id: string, deadlineDay: number): Contract => ({
    id,
    commodityId: 'food',
    quantity: 2,
    originPlanetId: 'eden',
    destinationPlanetId: 'ironreach',
    offeredDay: 0,
    deadlineDay,
    reward: 100,
    status: 'accepted',
  })
  const start: GameState = { ...createNewGame(), contracts: [contract('late', 2), contract('good', 4)] }
  const browser = new Browser()
  browser.storage.setItem(SAVE_KEY, JSON.stringify(start))
  let tab = await browser.tab()
  tab.buy('food', 2)
  tab.session.bookJourney('ironreach')
  for (let i = 0; i < 10; i++) {
    tab.fly(9_500)
    await settle()
    tab = await browser.tab()
  }
  const s = tab.game
  check(
    s.day === 4 &&
      s.stats.contractsFailed === 1 &&
      s.log.filter((l) => l.icon === '❌').length === 1 &&
      !s.contracts.some((c) => c.id === 'late'),
    'journey: a deadline that passes in flight fails once, with one log line, across ten reloads',
  )
  check(
    s.contracts.some((c) => c.id === 'good' && c.status === 'accepted') &&
      s.cargo.food === 2 &&
      s.stats.contractsCompleted === 0,
    'journey: a load due on the day it lands is still the player\'s to hand over',
  )

  // Days a checkpoint has already processed are not processed again.
  const booked = bookJourney(createNewGame(), 'ironreach', 1_000).state
  const straight = syncJourney(booked, 10_000_000).state
  const partly = arrive(booked, 'eden', 2)
  const split = syncJourney({ ...partly, contracts: booked.contracts, log: booked.log }, 10_000_000).state
  check(
    partly.day === 3 && same(split, straight),
    'journey: two days already processed on the way leave one for docking, and the same result',
  )
}

// --- Writing the save --------------------------------------------------------

async function verifySaving(check: Check): Promise<void> {
  {
    const browser = new Browser()
    const tab = await browser.tab()
    tab.session.replace(createNewGame())
    tab.session.bookJourney('ironreach')
    const before = browser.storage.writes
    tab.fly(EDEN_IRONREACH_MS, 16)
    const writes = browser.storage.writes - before
    check(
      tab.game.journey === null && writes >= 6 && writes <= 14,
      `journey: a 90 s flight at 60 fps is saved ${writes} times, at transitions and every ${CHECKPOINT_MS / 1000} s`,
    )
  }
  {
    // Storage that stops taking writes: the flight goes on, and a reload falls
    // back to the last save that landed, with nothing charged twice.
    const browser = new Browser()
    const tab = await browser.tab()
    tab.session.replace(createNewGame())
    browser.storage.full = true
    tab.session.bookJourney('ironreach')
    tab.fly(EDEN_IRONREACH_MS)
    await settle()
    const played = tab.game
    const reloaded = await browser.tab()
    check(
      played.day === 4 &&
        played.credits === 1182 &&
        reloaded.game.journey === null &&
        reloaded.game.credits === 1200 &&
        reloaded.game.stats.tripsMade === 0,
      'journey: if departure could not be saved, a reload is docked at the origin with nothing charged',
    )
    browser.storage.full = false
    reloaded.session.bookJourney('ironreach')
    reloaded.fly(30_000)
    await settle()
    browser.storage.full = true
    reloaded.fly(60_000)
    await settle()
    const landed = reloaded.game
    browser.storage.full = false
    const again = await browser.tab()
    check(
      landed.day === 4 && same(economy(again.game), economy(landed)) && same(browser.stored, again.game),
      'journey: if arrival could not be saved, a reload finishes the flight to the same result',
    )
  }
  {
    // A store that reports its failures, as PocketBase does.
    const browser = new Browser()
    const inner = new LocalStorageGameStore()
    let down = true
    const flaky: GameStore = {
      auth: null,
      load: () => inner.load(),
      clear: () => inner.clear(),
      save: (s) => (down ? Promise.reject(new Error('offline')) : inner.save(s)),
    }
    const tab = await browser.tab(flaky)
    tab.session.replace(createNewGame())
    tab.session.bookJourney('ironreach')
    tab.fly(20_000)
    await settle()
    const warned = tab.persist.length > 0 && tab.persist.every(Boolean)
    down = false
    tab.fly(CHECKPOINT_MS)
    await settle()
    check(
      warned && tab.persist[tab.persist.length - 1] === false && browser.stored.journey!.flight.elapsedMs > 20_000,
      'journey: a failed save is reported, and the next checkpoint saves the flight',
    )
  }
}

// --- Saves that cannot be written, or cannot be read --------------------------

async function verifySaveProtection(check: Check): Promise<void> {
  const good = JSON.stringify(createNewGame())
  const damaged: [string, string][] = [
    ['cut short', good.slice(0, 200)],
    ['with nothing in it', '{}'],
    ['on an unknown planet', JSON.stringify({ ...createNewGame(), planetId: 'nowhere' })],
  ]
  const backups = (b: Browser) =>
    [...b.storage.items].filter(([key]) => key.startsWith(UNREADABLE_SAVE_PREFIX)).map(([, text]) => text)

  for (const key of [SAVE_KEY, 'sorstar.save.v1']) {
    for (const [what, text] of damaged) {
      const browser = new Browser()
      browser.storage.items.set(key, text)
      const store = new LocalStorageGameStore()
      const tab = await browser.tab(store)
      const refused = await Promise.allSettled([store.save(createNewGame()), store.clear()])
      check(
        tab.loads.join() === 'false' &&
          refused.every((r) => r.status === 'rejected') &&
          browser.storage.getItem(key) === text &&
          browser.storage.items.size === 1,
        `journey: a save ${what} in ${key} is reported and left byte for byte`,
      )
      tab.session.replace(createNewGame())
      tab.buy('food', 1)
      await settle()
      check(
        same(backups(browser), [text]) &&
          browser.stored.cargo.food === 1 &&
          same(browser.stored, tab.game) &&
          tab.persist.every((failed) => !failed) &&
          tab.loads.join() === 'false,true',
        `journey: a save ${what} in ${key} is copied when replaced, and play is saved in order`,
      )
    }
  }
  {
    const browser = new Browser()
    browser.storage.items.set(SAVE_KEY, '{}')
    const tab = await browser.tab()
    browser.storage.full = true
    tab.session.replace(createNewGame())
    tab.buy('food', 1)
    await settle()
    check(
      browser.storage.getItem(SAVE_KEY) === '{}' && tab.persist.length > 0 && tab.persist.every(Boolean),
      'journey: if an unreadable save cannot be copied it is not replaced, and the player is warned',
    )
  }
  {
    const browser = new Browser()
    const tab = await browser.tab()
    tab.session.replace(createNewGame())
    await settle()
    browser.storage.full = true
    tab.buy('food', 1)
    await settle()
    const warned = tab.persist[tab.persist.length - 1]
    browser.storage.full = false
    tab.buy('food', 1)
    await settle()
    check(
      warned && !tab.persist[tab.persist.length - 1] && browser.stored.cargo.food === 2,
      'journey: full browser storage warns, and the warning clears once a save lands',
    )
  }
  {
    const browser = new Browser()
    browser.storage.items.set('sorstar.save.v1', good)
    browser.storage.full = true
    const tab = await browser.tab()
    check(
      tab.loads.join() === 'true' && tab.game !== null,
      'journey: full storage does not stop a readable save from loading',
    )
  }
}

// --- Two tabs ----------------------------------------------------------------

async function verifyTabs(check: Check): Promise<void> {
  const browser = new Browser()
  const a = await browser.tab()
  a.session.replace(createNewGame())
  const b = await browser.tab()

  // Neither tab hears about the other's writes here, which is the worst case:
  // a browser would normally send a storage event as well.
  a.session.bookJourney('ironreach')
  const stored = browser.storage.getItem(SAVE_KEY)
  const trade = b.buy('food', 1)
  const untouched = browser.storage.getItem(SAVE_KEY) === stored
  await settle()
  check(
    !trade.ok && untouched && b.game.journey?.id === a.game.journey?.id,
    'journey: a tab opened before departure cannot trade over the flight, and picks it up instead',
  )
  const second = b.session.bookJourney('ironreach')
  check(!second.ok && b.game.credits === 1182, 'journey: a second tab cannot launch a second time')

  a.session.setJourneyPaused(true)
  const stale = b.session.setManualControl(true)
  await settle()
  check(
    !stale.ok && b.game.journey!.paused && browser.stored.journey!.paused,
    'journey: a stale control is refused, and the pause made elsewhere stands',
  )
  b.session.setJourneyPaused(false)
  a.session.tick()
  a.session.handOver()
  await settle()

  // Both tabs reach the dock. One settles; the other finds it settled.
  browser.now += EDEN_IRONREACH_MS
  a.session.tick()
  b.session.tick()
  await settle()
  check(
    a.arrivals.length + b.arrivals.length === 1 &&
      same(a.game, b.game) &&
      same(browser.stored, a.game) &&
      a.game.day === 4 &&
      a.game.stats.tripsMade === 1 &&
      jumpLines(a.game) === 1,
    'journey: two tabs docking the same flight settle it once',
  )

  // A build that knows nothing of revisions writes the same save.
  browser.storage.setItem(SAVE_KEY, JSON.stringify({ ...browser.stored, credits: 777 }))
  const late = a.buy('food', 1)
  await settle()
  check(!late.ok && a.game.credits === 777, 'journey: a save written by an older build in another tab is noticed too')

  // The store refuses by itself too, whatever asked it to write.
  browser.storage.setItem(SAVE_KEY, JSON.stringify({ ...browser.stored, credits: 888 }))
  a.session.commit({ ...a.game, credits: 1 })
  await settle()
  check(
    browser.stored.credits === 888 && a.game.credits === 888,
    'journey: a write from an out-of-date copy never lands, and the tab takes up the stored game',
  )

  browser.storage.removeItem(SAVE_KEY)
  check(a.buy('food', 1).ok && browser.stored.cargo.food === 1, 'journey: a save that has vanished is written again, not given up')

  // A tab still open on the build before this one. It writes on every load, with
  // its own field order, and each write that changes the text wakes the other
  // tab. The two have to come to rest.
  const oldTab = () => {
    const seen = browser.stored
    const contracts = seen.contracts.map(({ id, ...rest }) => ({ ...rest, id }))
    browser.storage.setItem(SAVE_KEY, JSON.stringify({ ...seen, contracts }))
  }
  for (const version of [6, GAME_VERSION]) {
    const played = browser.stored
    browser.storage.setItem(SAVE_KEY, JSON.stringify({ ...played, version }))
    // A write that changes nothing raises no storage event, so it wakes nobody.
    const wakesOther = async (turn: () => unknown): Promise<boolean> => {
      const text = browser.storage.getItem(SAVE_KEY)
      await turn()
      return browser.storage.getItem(SAVE_KEY) !== text
    }
    let rounds = 0
    while (rounds < 50) {
      rounds++
      if (!(await wakesOther(() => a.session.load()))) break
      if (!(await wakesOther(oldTab))) break
    }
    // And from the other side: the old tab has just loaded what this one wrote.
    a.buy('food', 1)
    const bought = a.game.cargo.food
    let replies = 0
    while (replies < 50 && (await wakesOther(oldTab))) {
      replies++
      if (!(await wakesOther(() => a.session.load()))) break
    }
    check(
      rounds <= 3 && replies <= 1 && browser.stored.cargo.food === bought && a.game.cargo.food === bought,
      `journey: a tab left open on the old build and one on this build stop rewriting a v${version} save (${rounds} and ${replies} rounds)`,
    )
  }

  await a.session.load()
  const writes = browser.storage.writes
  await browser.tab()
  await browser.tab()
  check(browser.storage.writes === writes, 'journey: opening an up-to-date save writes nothing')
}

// --- PocketBase ----------------------------------------------------------------

/** Just enough of a PocketBase server for one user and one `saves` record. */
export function fakePocketBase(options: { stampUpdated: boolean }) {
  const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64url')
  const token = `${b64({ alg: 'none' })}.${b64({ exp: 4_000_000_000 })}.x`
  const user = { id: 'pilot1', collectionId: 'users', collectionName: 'users', email: 'pilot@example.test' }
  const server = {
    record: null as Record<string, unknown> | null,
    down: false,
    loseReply: false,
    delayMs: 0,
    async fetch(input: unknown, init?: { method?: string; body?: unknown }): Promise<Response> {
      if (server.down) throw new TypeError('fetch failed')
      if (server.delayMs) await new Promise((resolve) => setTimeout(resolve, server.delayMs))
      const url = String(input)
      const method = init?.method ?? 'GET'
      const reply = (body: unknown, status = 200) =>
        new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
      if (url.includes('/auth-with-password')) return reply({ token, record: user })
      if (url.includes('/collections/users/')) return reply(user)
      if (method === 'GET') {
        return reply({ page: 1, perPage: 1, totalItems: -1, totalPages: -1, items: server.record ? [server.record] : [] })
      }
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>
      server.record = { id: 'save1', user: user.id, ...server.record, ...body }
      if (options.stampUpdated) server.record.updated = new Date().toISOString()
      if (server.loseReply) {
        server.loseReply = false
        throw new TypeError('connection reset')
      }
      return reply(server.record)
    },
  }
  return server
}

export const network = () => new Promise<void>((resolve) => setTimeout(resolve, 30))

async function verifyPocketBase(check: Check): Promise<void> {
  const realFetch = globalThis.fetch
  try {
    // The collection as pb/pb_migrations creates it has no `updated` field.
    const server = fakePocketBase({ stampUpdated: false })
    globalThis.fetch = server.fetch as typeof fetch
    const game = () => server.record!.game as GameState

    const browser = new Browser()
    const open = async () => {
      const tab = await browser.tab(new PocketBaseGameStore('http://pb.test'))
      await network()
      return tab
    }
    const a = await open()
    a.session.replace(createNewGame())
    a.buy('food', 12)
    a.session.bookJourney('ironreach')
    await network()
    check(
      game().journey?.destinationPlanetId === 'ironreach' && a.persist.every((failed) => !failed),
      'journey: PocketBase keeps a flight in the existing record, with no schema change',
    )
    const b = await open()
    b.fly(30_000)
    await network()
    a.session.setJourneyPaused(true)
    await network()
    check(
      game().revision === b.game.revision && !game().journey!.paused && a.game.revision === b.game.revision,
      'journey: PocketBase refuses an out-of-date write, and that tab catches up',
    )
    server.loseReply = true
    a.session.handOver()
    await network()
    a.session.setJourneyPaused(true)
    await network()
    const paused = game().journey!.paused
    a.session.setJourneyPaused(false)
    await network()
    check(
      paused && same(game(), a.game) && a.persist[a.persist.length - 1] === false,
      'journey: a write whose reply was lost is not mistaken for another device',
    )
    a.fly(EDEN_IRONREACH_MS)
    await network()
    const c = await open()
    c.sell('food', 12)
    await network()
    check(
      game().day === 4 && game().credits === 1323 && game().stats.tripsMade === 1 && jumpLines(game()) === 1,
      `journey: the first leg settles once on PocketBase too (day ${game().day}, ${game().credits} cr)`,
    )

    // A device that was offline while another one played on.
    server.down = true
    c.session.act(waitDay, () => [], () => ({ message: '' }))
    await network()
    server.down = false
    const d = await open()
    d.buy('metals', 1)
    await network()
    const ahead = copy(game())
    c.buy('metals', 5)
    await network()
    check(
      c.persist.includes(true) && same(game(), ahead) && same(c.game, ahead),
      'journey: a device back from offline does not write over what another one played',
    )

    // More actions while the refused tab is still fetching the newer game. Each
    // is spaced to land at a different point in that reload.
    server.delayMs = 10
    let kept = 0
    const gaps = [0, 5, 10, 15, 20, 25, 30, 35]
    for (const gap of gaps) {
      const behind = await browser.tab(new PocketBaseGameStore('http://pb.test'))
      const newer = { ...copy(game()), credits: 4321, revision: game().revision + 3 }
      server.record = { ...server.record, game: newer }
      behind.session.act(waitDay, () => [], () => ({ message: '' }))
      await new Promise((resolve) => setTimeout(resolve, gap))
      behind.session.act(waitDay, () => [], () => ({ message: '' }))
      await new Promise((resolve) => setTimeout(resolve, 150))
      // The newer game, or one more day played on top of it - never the older one.
      const ahead = game().revision - newer.revision
      const position = (g: GameState) => [g.revision, g.day, g.credits]
      if (
        (ahead === 0 || ahead === 1) &&
        same(position(game()), [newer.revision + ahead, newer.day + ahead, newer.credits - ahead]) &&
        same(position(behind.game), position(game()))
      ) {
        kept++
      }
    }
    server.delayMs = 0
    check(
      kept === gaps.length,
      `journey: acting again during that catch-up does not put the older game back (${kept}/${gaps.length})`,
    )

    // A record from the live game before this version.
    const old: Record<string, unknown> = { ...copy(createNewGame()), version: 6 }
    delete old.revision
    delete old.journey
    server.record = { id: 'save1', user: 'pilot1', game: old }
    const e = await open()
    const bought = e.buy('food', 1)
    await network()
    check(
      bought.ok && game().version === GAME_VERSION && game().cargo.food === 1 && e.persist.every((failed) => !failed),
      'journey: a v6 PocketBase record loads, plays and saves as it is',
    )
  } finally {
    globalThis.fetch = realFetch
  }
}

// --- Saves from before -----------------------------------------------------------

/** A save as v6 wrote it: no revision, no journey. */
function asV6(state: GameState): Record<string, unknown> {
  const old: Record<string, unknown> = { ...copy(state), version: 6 }
  delete old.revision
  delete old.journey
  return old
}

async function verifyOldSaves(check: Check): Promise<void> {
  {
    let s = buyCommodity(createNewGame(), 'food', 5).state
    s = acceptContract(s, s.contracts[0].id).state
    for (let i = 0; i < 4; i++) s = waitDay(s).state
    const browser = new Browser()
    const old = asV6(s)
    browser.storage.setItem(SAVE_KEY, JSON.stringify(old))
    const tab = await browser.tab()
    const kept = Object.entries(old).every(
      ([key, value]) => key === 'version' || same(value, tab.game[key as keyof GameState]),
    )
    check(
      kept && tab.game.version === GAME_VERSION && tab.game.journey === null && same(browser.stored, tab.game),
      `journey: a docked v6 save loads as v${GAME_VERSION} with every field it had, under the same key`,
    )
  }
  // Every kind of interruption the game can still be holding for a player.
  let interrupted = 0
  let resolved = 0
  let reloads = 0
  for (let day = 1; day <= 40; day++) {
    let base = createNewGame()
    for (let i = 1; i < day; i++) base = waitDay(base).state
    base = {
      ...base,
      credits: 5000,
      // Due while the ship is out there, which is what a reload used to settle early.
      contracts: base.contracts.map((c, i) => (i === 0 ? { ...c, status: 'accepted', offeredDay: day - 1, deadlineDay: day } : c)),
    }
    for (const to of ['drax', 'ironreach', 'nextera']) {
      const jump = travel(base, to)
      if (!jump.encounter) continue
      interrupted++
      const browser = new Browser()
      browser.storage.setItem(SAVE_KEY, JSON.stringify(asV6(jump.state)))
      const tab = await browser.tab()
      if (same(economy(tab.game).contracts, jump.state.contracts) && same(tab.game.log, jump.state.log)) reloads++
      const choice = encounterOptions(jump.state, jump.encounter).find((o) => !o.blockedReason)!
      const direct = resolveEncounter(jump.state, choice.id)
      const blocked = tab.session.bookJourney('drax')
      const result = tab.session.act(
        (s) => resolveEncounter(s, choice.id),
        () => [],
        () => ({ message: '' }),
        true,
      )
      const want = direct.state
      const got = tab.game
      if (
        result.ok &&
        !blocked.ok &&
        got.pendingEncounter === null &&
        got.planetId === to &&
        got.credits === want.credits &&
        got.day === want.day &&
        same(got.markets, want.markets) &&
        same(got.contracts, want.contracts) &&
        same(got.cargo, want.cargo)
      ) {
        resolved++
      }
    }
  }
  check(
    interrupted >= 20 && resolved === interrupted,
    `journey: v6 saves waiting on an encounter still resolve it, to the same result (${resolved}/${interrupted})`,
  )
  check(
    reloads === interrupted,
    `journey: loading one of those does not settle its contracts early (${reloads}/${interrupted})`,
  )
}

// --- Damaged saves ---------------------------------------------------------------

function verifyDamage(check: Check): void {
  const start = createNewGame()
  const at = (ms: number) => syncJourney(bookJourney(start, 'ironreach', 1_000).state, 1_000 + ms).state
  const flying = at(40_000)
  const load = (journey: unknown, over: Partial<GameState> = {}) =>
    migrate(copy({ ...flying, ...over, journey } as GameState))
  /** Loads it, flies it out, and says whether the trip came to its normal end. */
  const finishes = (loaded: GameState): boolean => {
    if (!loaded.journey) return false
    const from = loaded.journey.checkpointAt || 1_000
    const first = syncJourney(loaded, from)
    const end = first.arrival ? first : syncJourney(first.state, from + 30 * 60_000)
    return (
      end.arrival !== undefined &&
      end.state.planetId === 'ironreach' &&
      end.state.day === 4 &&
      end.state.credits === flying.credits &&
      end.state.stats.tripsMade === 1
    )
  }
  check(same(load(flying.journey), flying), 'journey: a sound flight loads exactly as it was saved')

  const gone = [undefined, null, 'x', 7, [], {}, { ...flying.journey, destinationPlanetId: 'eden' }, { ...flying.journey, destinationPlanetId: 'atlantis' }, { ...flying.journey, originPlanetId: 'drax' }]
  check(
    gone.every((j) => {
      const s = load(j)
      return s.journey === null && s.planetId === 'eden' && s.credits === flying.credits && same(s.cargo, flying.cargo)
    }),
    'journey: a flight with nowhere to dock leaves the ship at its origin and the rest of the save alone',
  )

  const j = flying.journey as Journey
  const junk: unknown[] = [undefined, null, 'x', -1, 1.5, 1e300, {}, [], true]
  const fields = Object.keys(j).filter((k) => k !== 'originPlanetId' && k !== 'destinationPlanetId')
  let tried = 0
  let finished = 0
  let stable = 0
  const attempt = (journey: unknown) => {
    tried++
    const s = load(journey)
    if (finishes(s)) finished++
    if (same(migrate(copy(s)), s)) stable++
  }
  for (const field of fields) {
    // A pause that is not a pause is not one; a real `true` is meant.
    for (const value of junk) if (!(field === 'paused' && value === true)) attempt({ ...j, [field]: value })
  }
  for (const field of Object.keys(j.flight)) {
    for (const value of junk) attempt({ ...j, flight: { ...j.flight, [field]: value } })
  }
  attempt({ ...j, originPlanetId: undefined })
  attempt({ ...j, flight: { ...j.flight, stops: [null, 4, {}, { id: 'a' }, { id: 'b', distance: -5 }, { id: 'c', distance: 1e9 }] } })
  attempt({ ...j, flight: { ...j.flight, stops: [{ id: 'behind', distance: 10, atMs: 5, cleared: false }] } })
  check(
    finished === tried && stable === tried,
    `journey: damage to any one field still ends in Ironreach on day 4, charged once (${finished}/${tried})`,
  )
  const claimed = load({ ...j, flight: { ...j.flight, docked: true } })
  check(
    claimed.journey?.flight.docked === false && claimed.journey.flight.distance === j.flight.distance,
    'journey: a flight that claims to be docked half way is not believed',
  )

  const encountered: GameState = {
    ...flying,
    pendingEncounter: {
      id: 'enc@x',
      type: 'derelict-pod',
      originPlanetId: 'eden',
      destinationPlanetId: 'drax',
      departureDay: 1,
      triggerDay: 1,
      journeyDays: 3,
      fuelCost: 18,
    },
  }
  const both = migrate(copy(encountered))
  check(
    both.journey === null && (both.pendingEncounter !== null) === (migrate(copy({ ...encountered, journey: null })).pendingEncounter !== null),
    'journey: a save holding both a flight and an encounter keeps the encounter',
  )
  check(
    migrate(copy({ ...flying, revision: 'x' } as unknown as GameState)).revision === 0,
    'journey: an unreadable revision starts again from zero',
  )
}

// --- Flight constants changed under a saved flight -------------------------------

function verifyRetune(check: Check): void {
  const booked = bookJourney(createNewGame(), 'ironreach', 1_000).state
  const route = journeyRoute(booked.journey!)
  /** The same route as an earlier build might have drawn it: every distance scaled. */
  const scaled = (factor: number): FlightRoute => ({
    ...route,
    length: route.length * factor,
    segments: route.segments.map((s) => ({ ...s, start: s.start * factor, end: s.end * factor })),
    profile: route.profile.map((p) => ({
      ...p,
      startDistance: p.startDistance * factor,
      endDistance: p.endDistance * factor,
      startSpeed: p.startSpeed * factor,
      endSpeed: p.endSpeed * factor,
    })),
  })
  let steady = true
  let smooth = true
  let docks = true
  for (const factor of [0.5, 0.9, 1.1, 2]) {
    const old = scaled(factor)
    for (const ms of [0, 5_000, 40_000, 70_000, 85_000, 89_990]) {
      const flight = advanceFlight(old, createFlight(old), ms).state
      const loaded = migrate(
        copy({ ...booked, journey: { ...booked.journey!, roadLength: old.length, flight } } as GameState),
      ).journey!
      if (Math.abs(loaded.flight.distance / route.length - flight.distance / old.length) > 1e-9) steady = false
      const next = advanceFlight(route, loaded.flight, 10).state
      const moved = next.distance - loaded.flight.distance
      if (moved < 0 || moved > 4) smooth = false
      if (!advanceFlight(route, loaded.flight, EDEN_IRONREACH_MS + 1_000).state.docked) docks = false
    }
  }
  check(steady, 'journey: if the road is redrawn between builds, a saved flight keeps its share of it')
  check(smooth && docks, 'journey: ... does not jump on its next tick, and still docks')

  // Held at a stop when the road changed.
  const old = scaled(1.1)
  const withStop = addStop(old, createFlight(old), { id: 'depot', distance: old.length / 2 })
  if (!withStop.ok) throw new Error(withStop.reason)
  const held = advanceFlight(old, withStop.state, 80_000).state
  const back = restoreFlight(route, held, old.length)
  const on = advanceFlight(route, back, 1_000)
  const off = advanceFlight(route, back, EDEN_IRONREACH_MS, { releaseStopId: 'depot' })
  check(
    held.holdingStopId === 'depot' &&
      back.holdingStopId === 'depot' &&
      Math.abs(back.distance - route.length / 2) < 1e-6 &&
      on.state.distance === back.distance &&
      off.state.docked,
    'journey: ... and a ship held at a stop is still held there until released',
  )
  // Same length, but the profile inside it moved: only the two positions disagree.
  const mid = advanceFlight(route, createFlight(route), 40_000).state
  const shifted = restoreFlight(route, { ...mid, standardMs: 55_000 }, route.length)
  check(
    shifted.distance === mid.distance && Math.abs(shifted.standardMs - 40_000) < 1e-6,
    'journey: a timetable position that disagrees with the road is worked out again from the road',
  )
  check(cleanJourney(booked.journey, booked)?.seed === booked.journey!.seed, 'journey: the seed is kept')
}
