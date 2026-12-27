/**
 * Engine wear and the garage wired into the game: flown, saved, reloaded and
 * paid for through the real session and store. The rules themselves are checked
 * in `verify-services`. Run as part of `npm run verify`.
 */
import { createNewGame, netWorth } from '../src/services/gameService'
import { bookJourney, journeyRoute } from '../src/services/journeyService'
import { berthOf } from '../src/services/stationService'
import { fuelOffer, repairOffer } from '../src/services/serviceStop'
import { travelCost } from '../src/services/travelService'
import { migrate } from '../src/services/migrate'
import { ENGINE_UPGRADES, SAVE_KEY } from '../src/data/gameData'
import { addStop, distanceAtStandardMs } from '../src/flight'
import type { GameState, Ship } from '../src/types/game'
import { Browser, copy, same, type Tab } from './verify-journey'

type Check = (cond: boolean, label: string) => void

const START = 1_700_000_000_000
const EXIT = 'exit-1'
const STOP = `service:${EXIT}`

const game = (ship: Partial<Ship> = {}, over: Partial<GameState> = {}): GameState => {
  const s = createNewGame()
  return { ...s, contracts: [], ...over, ship: { ...s.ship, ...ship } }
}

async function open(state: GameState): Promise<{ browser: Browser; tab: Tab }> {
  const browser = new Browser()
  browser.now = START
  browser.storage.setItem(SAVE_KEY, JSON.stringify(state))
  return { browser, tab: await browser.tab() }
}

function booked(from: GameState, to = 'ironreach'): GameState {
  const result = bookJourney(from, to, START)
  if (result.error) throw new Error(result.error)
  return result.state
}

/** By hand, asking for `speed`, a tenth of a second at a time. */
function byHand(browser: Browser, tab: Tab, speed: number, ms: number): void {
  tab.session.setManualControl(true)
  for (let t = 0; t < ms && tab.game.journey; t += 100) {
    browser.now += 100
    tab.session.tick({ cruiseSpeed: speed })
  }
}

const dock = (tab: Tab) => {
  tab.session.setManualControl(false)
  tab.fly(15 * 60_000)
  if (tab.game.journey) throw new Error('did not dock')
}

/** Milliseconds to build from cruise to `speed`, measured in the game. */
async function timeTo(speed: number, ship: Partial<Ship>): Promise<number> {
  const { browser, tab } = await open(booked(game(ship)))
  tab.fly(25_000)
  tab.session.setManualControl(true)
  const from = browser.now
  while (browser.now - from < 30_000) {
    browser.now += 10
    if ((tab.session.tick({ cruiseSpeed: 1_000 })?.speed ?? 0) >= speed) return browser.now - from
  }
  throw new Error('never got there')
}

/** Holding at a garage halfway to Ironreach. */
async function atGarage(ship: Partial<Ship>, over: Partial<GameState> = {}) {
  const at = await open(booked(game(ship, over)))
  at.tab.session.requestStation(EXIT)
  at.tab.fly(70_000)
  if (berthOf(at.tab.game.journey)?.stopId !== STOP) throw new Error('did not reach the garage')
  return at
}

/** Holding at a stop with no counters: a patrol's, say. */
async function heldElsewhere(): Promise<Tab> {
  const state = booked(game({ engineCondition: 40 }))
  const route = journeyRoute(state.journey!)
  const added = addStop(route, state.journey!.flight, { id: 'other', distance: distanceAtStandardMs(route, 45_000) })
  if (!added.ok) throw new Error(added.reason)
  const { tab } = await open({ ...state, journey: { ...state.journey!, flight: added.state } })
  tab.fly(60_000)
  if (tab.game.journey?.flight.holdingStopId !== 'other') throw new Error('did not stop')
  return tab
}

export async function verifyGarage(check: Check): Promise<void> {
  const quiet = console.error
  console.error = () => {}
  try {
    await verifyWear(check)
    await verifyRepairs(check)
    verifySaves(check)
  } finally {
    console.error = quiet
    Reflect.deleteProperty(globalThis, 'window')
  }
}

async function verifyWear(check: Check): Promise<void> {
  // Twenty hands-off trips.
  const relaxed = await open(game({}, { credits: 10_000 }))
  for (let i = 0; i < 20; i++) {
    relaxed.tab.session.bookJourney(i % 2 ? 'eden' : 'ironreach')
    relaxed.tab.fly(95_000)
  }
  check(
    relaxed.tab.arrivals.length === 20 && relaxed.tab.game.ship.engineCondition === 100,
    'garage: twenty trips on autopilot leave the engine as new',
  )
  const brief = await open(booked(game({ engineLevel: 5 }), 'telos'))
  brief.tab.fly(25_000)
  for (let i = 0; i < 4; i++) {
    byHand(brief.browser, brief.tab, 300, 12_000)
    byHand(brief.browser, brief.tab, 240, 15_000)
  }
  check(brief.tab.game.ship.engineCondition === 100, 'garage: short passes at the limit, with a breather between, need no repair')

  // Long hard runs, twice over from the same start. Any faster and a patrol
  // would pull the ship over, which rests the engine.
  const run = async (stepMs: number) => {
    const { browser, tab } = await open(booked(game({ engineLevel: 5 }), 'telos'))
    tab.fly(25_000)
    tab.session.setManualControl(true)
    for (let t = 0; t < 120_000; t += stepMs) {
      browser.now += stepMs
      tab.session.tick({ cruiseSpeed: 310 })
    }
    return { browser, tab }
  }
  // One browser at a time: the newest one is the one `window` belongs to.
  const slow = await run(200)
  const fast = await run(20)
  const worn = fast.tab.game.ship.engineCondition
  check(
    worn < 90 && worn > 86 && Math.abs(worn - slow.tab.game.ship.engineCondition) < 0.2,
    `garage: two minutes at 310 m/s wears it to ${worn.toFixed(1)}%, the same on a fast screen and a slow one`,
  )
  fast.tab.session.handOver()
  const back = await fast.browser.tab()
  const reloaded = back.game.ship.engineCondition
  dock(back)
  check(
    reloaded === worn && back.game.ship.engineCondition === worn && back.game.planetId === 'telos',
    'garage: wear survives a reload and docking, and the autopilot adds none',
  )

  const [fresh, half, spent] = [
    await timeTo(295, {}),
    await timeTo(295, { engineCondition: 50 }),
    await timeTo(295, { engineCondition: 0 }),
  ]
  check(
    half > fresh * 1.25 && spent > half * 1.25 && spent < fresh * 2.2,
    `garage: building up to pass takes ${fresh} ms as new, ${half} ms at 50% and ${spent} ms at 0%`,
  )

  // The worst engine there is, on every tier: hands off, it is the same trip.
  let onTime = 0
  for (const { level } of ENGINE_UPGRADES) {
    const flights = await Promise.all(
      [100, 0].map(async (engineCondition) => {
        const { browser, tab } = await open(booked(game({ engineLevel: level, engineCondition })))
        while (tab.game.journey) tab.fly(250, 250)
        return { took: browser.now - START, state: tab.game }
      }),
    )
    const [a, b] = flights
    if (a.took === b.took && b.took <= 90_250 && a.state.credits === b.state.credits && a.state.day === b.state.day) onTime++
  }
  check(
    onTime === ENGINE_UPGRADES.length,
    `garage: at 0% every engine still flies the whole trip hands off, on time and at the same price (${onTime}/${ENGINE_UPGRADES.length})`,
  )
}

async function verifyRepairs(check: Check): Promise<void> {
  const { browser, tab } = await atGarage({ engineCondition: 62.4, engineLevel: 2 }, { credits: 500 })
  const before = tab.game
  const offer = repairOffer(before, STOP)!
  check(
    offer.cost === 8 && offer.credits === before.credits && offer.conditionNow === 62 && offer.conditionAfter === 100 && same(tab.game, before),
    'garage: the quote gives price, funds and condition before and after, and looking costs nothing',
  )
  const one = tab.session.repairEngine(STOP, offer.id)
  const two = tab.session.repairEngine(STOP, offer.id)
  const again = await browser.tab()
  const three = again.session.repairEngine(STOP, offer.id)
  const healthy = repairOffer(again.game, STOP)!
  const four = again.session.repairEngine(STOP, healthy.id)
  const after = again.game
  check(
    one.ok && !two.ok && !three.ok && after.credits === before.credits - 8 && after.ship.engineCondition === 100 && after.receipts.length === 1,
    'garage: a double tap, and the same tap after a reload, pay once',
  )
  check(
    healthy.cost === 0 && !four.ok && four.message === 'The engine is already in full condition.',
    'garage: a healthy engine cannot be charged for',
  )
  check(
    same({ ...after.ship, engineCondition: 0, engineStrainMs: 0 }, { ...before.ship, engineCondition: 0, engineStrainMs: 0 }) &&
      same(after.cargo, before.cargo) &&
      after.day === before.day &&
      after.journey?.gameDays === before.journey?.gameDays &&
      after.stats.tradingProfit === before.stats.tradingProfit &&
      after.stats.upgradesInvested === before.stats.upgradesInvested &&
      travelCost({ ...after, journey: null }, 'drax') === travelCost({ ...before, journey: null }, 'drax') &&
      netWorth(before) - netWorth(after) === 8,
    'garage: a service restores condition and nothing else: no upgrade, fuel rate, cargo, days or profit',
  )
  again.session.leaveStation()
  dock(again)
  const [receipt] = again.arrivals[0].repairs!
  check(
    again.arrivals[0].repairs!.length === 1 &&
      receipt.cost === before.credits - after.credits &&
      receipt.conditionBefore === 62 &&
      again.game.credits === after.credits &&
      again.game.receipts.length === 0 &&
      again.arrivals[0].fuel?.depotCost === 0 &&
      again.game.log.filter((l) => l.text === 'Engine serviced for 8 cr, from 62% to 100%.').length === 1,
    'garage: the receipt and the log give exactly what was deducted, once, and the ship flies on and docks',
  )
  const [wornMs, fixedMs] = [await timeTo(295, { engineCondition: 62.4 }), await timeTo(295, { engineCondition: after.ship.engineCondition })]
  check(fixedMs < wornMs, `garage: after the service it builds up to pass in ${fixedMs} ms instead of ${wornMs} ms`)

  const elsewhere = await heldElsewhere()
  const id = elsewhere.game.journey!.id
  check(
    fuelOffer(elsewhere.game, 'other') === null &&
      repairOffer(elsewhere.game, 'other') === null &&
      !elsewhere.session.buyFuel('other', `${id}/other/fuel#1`).ok &&
      !elsewhere.session.repairEngine('other', `${id}/other/repair#1`).ok &&
      elsewhere.game.credits === 1200 - 18,
    'garage: a stop without a counter sells neither fuel nor repairs',
  )

  const poor = await atGarage({ engineCondition: 0 }, { credits: 18 + 19 })
  const refusal = poor.tab.session.repairEngine(STOP, repairOffer(poor.tab.game, STOP)!.id)
  poor.tab.session.leaveStation()
  const gone = poor.tab.session.repairEngine(STOP, `${poor.tab.game.journey!.id}/${STOP}/repair#1`)
  dock(poor.tab)
  check(
    !refusal.ok &&
      refusal.message === 'Not enough credits (20 cr required).' &&
      !gone.ok &&
      poor.tab.game.planetId === 'ironreach' &&
      poor.tab.game.credits === 19 &&
      poor.tab.game.ship.engineCondition === 0 &&
      same(poor.tab.arrivals[0].repairs, []),
    'garage: a player who cannot pay, or will not, leaves freely and docks with nothing charged',
  )
}

function verifySaves(check: Check): void {
  const flight = booked(game())
  const old = copy(flight) as unknown as { ship: Record<string, unknown> }
  delete old.ship.engineCondition
  delete old.ship.engineStrainMs
  check(same(migrate(old as unknown as GameState).ship, flight.ship), 'garage: a save from before wear existed has an engine as new')
  const ship = (over: Record<string, unknown>) => migrate(copy({ ...flight, ship: { ...flight.ship, ...over } }) as GameState).ship
  const id = `${flight.journey!.id}/${STOP}/repair#1`
  const receipts = migrate(
    copy({
      ...flight,
      receipts: [{ kind: 'repair', id, cost: 'x' }, { kind: 'repair', id }, { kind: 'repair', id: 'jrn@old/x/repair#1', cost: 2 }, null, 7],
    } as unknown as GameState),
  ).receipts
  check(
    ship({ engineCondition: 'x' }).engineCondition === 100 &&
      ship({ engineCondition: -5 }).engineCondition === 0 &&
      ship({ engineCondition: 40.5 }).engineCondition === 40.5 &&
      ship({ engineStrainMs: -1 }).engineStrainMs === 0 &&
      same(receipts, [{ kind: 'repair', id, cost: 0, conditionBefore: 0, conditionAfter: 100 }]),
    'garage: damaged readings and receipts are made safe',
  )
}
