/**
 * Save version 8 (#39): careers from the build before it, the ledger, the
 * steps, and what a build that knows none of this does to a save in between.
 *
 * `fixtures/v7-saves.json` was written by that build (be129d9) playing the game,
 * with what it went on to make of each flight. Later features add their own
 * migrations and accounting here. Run as part of `npm run verify`.
 */
import { readFileSync } from 'node:fs'
import { balanceSheet, createNewGame, earnedWorth, goalProgress, netWorth } from '../src/services/gameService'
import { bookJourney, rulesOf, syncJourney } from '../src/services/journeyService'
import { LEDGER_ENTRIES, LEDGER_MARKS, hasSettled, ledgerId, settle as pay } from '../src/services/ledgerService'
import { migrate } from '../src/services/migrate'
import { buyUpgrade, nextUpgradeCost } from '../src/services/playerService'
import { PocketBaseGameStore } from '../src/services/pocketBaseStore'
import {
  MAX_STEP,
  capacityAt,
  costBetweenSteps,
  costToStep,
  engineSpecAt,
  engineStep,
  holdCapacity,
  withStep,
} from '../src/services/shipService'
import {
  CARGO_UPGRADES,
  ENGINE_UPGRADES,
  GAME_TARGET_NET_WORTH,
  GAME_VERSION,
  SAVE_KEY,
} from '../src/data/gameData'
import type { Debt, GameState, LedgerEntry } from '../src/types/game'
import { Browser, copy, fakePocketBase, network, same, settle, type Tab } from './verify-journey'

type Check = (cond: boolean, label: string) => void

interface Docked {
  day: number
  credits: number
  planetId: string
  cargo: GameState['cargo']
  tank: number
  engineCondition: number
  stats: GameState['stats']
  log: number
}
const fixtures = JSON.parse(readFileSync(new URL('./fixtures/v7-saves.json', import.meta.url), 'utf8')) as {
  saves: Record<string, GameState>
  docked: Record<string, Docked>
}
const START = 1_700_000_000_000

/** A save as the build before knows it. */
function asV7(state: GameState): GameState {
  const old = copy(state) as unknown as Record<string, unknown> & { ship: Record<string, unknown> }
  for (const key of ['voyage', 'ledger', 'debts']) delete old[key]
  for (const key of ['engineStep', 'cargoStep']) delete old.ship[key]
  // The starter is a cab and a box trailer since (#177), which weigh, hold and cost what it did.
  for (const key of ['cab', 'trailer', 'cabPaid', 'trailerPaid']) delete old.ship[key]
  Object.assign(old.ship, { name: 'Starhopper', className: 'Light Freighter Mark I' })
  if (old.journey) for (const key of ['rules', 'edition']) delete (old.journey as Record<string, unknown>)[key]
  return { ...old, version: 7, revision: 0 } as unknown as GameState
}

/** Everything but the markets, which come to today's depth on load (#183). */
const besidesMarkets = (state: GameState): GameState => ({ ...state, markets: {} })

/** Every market at the depth a new game has, each stock keeping its share of it. */
function deepened(moved: GameState, save: GameState): boolean {
  const today = createNewGame().markets
  return Object.entries(moved.markets).every(([planetId, record]) =>
    Object.entries(record).every(([good, listing]) => {
      const now = today[planetId][good as keyof typeof record]
      const was = save.markets[planetId][good as keyof typeof record]
      return (
        listing.baseStock === now.baseStock &&
        listing.stockMax === now.stockMax &&
        Math.abs(listing.stock - Math.min(now.stockMax, (was.stock / was.baseStock) * now.baseStock)) <= 0.5 &&
        listing.prevPrice === was.prevPrice
      )
    }),
  )
}

/** A flight booked under the new rules starts on its own road's slip: the same place, in another lane. */
const onFirstSlip = (state: GameState, first: GameState): GameState => ({
  ...state,
  journey: {
    ...state.journey!,
    flight: { ...state.journey!.flight, lane: first.journey!.flight.lane, lateral: first.journey!.flight.lateral },
  },
})

/** In any order: a field added later is not a difference. */
const sorted = (v: unknown): unknown =>
  Array.isArray(v)
    ? v.map(sorted)
    : v && typeof v === 'object'
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => [k, sorted(x)]))
      : v
const alike = (a: unknown, b: unknown) => same(sorted(a), sorted(b))

/**
 * What the live build does to a save it loads and writes: a journey is put back
 * together from the fields it knows, receipts it does not know are dropped, and
 * the rest is passed on.
 */
function throughOldBuild(state: GameState): GameState {
  const s = copy(state)
  const known = Object.keys(fixtures.saves.prepaid.journey!)
  return {
    ...s,
    journey: s.journey && (Object.fromEntries(known.map((k) => [k, s.journey![k as keyof typeof s.journey]])) as never),
    receipts: s.receipts.filter((r) => r.kind === 'fuel' || r.kind === 'repair'),
    revision: s.revision + 1,
  }
}

async function open(state: unknown, now = START): Promise<{ browser: Browser; tab: Tab }> {
  const browser = new Browser()
  browser.now = now
  browser.storage.setItem(SAVE_KEY, JSON.stringify(state))
  return { browser, tab: await browser.tab() }
}

const brief = (s: GameState): Docked => ({
  day: s.day,
  credits: s.credits,
  planetId: s.planetId,
  cargo: s.cargo,
  tank: s.ship.propulsionUnits,
  engineCondition: s.ship.engineCondition,
  stats: s.stats,
  log: s.log.length,
})

function finish(tab: Tab): GameState {
  if (tab.game.journey?.paused) tab.session.setJourneyPaused(false)
  if (tab.game.journey?.flight.holdingStopId?.startsWith('service:')) tab.session.leaveStation()
  tab.fly(300_000)
  return tab.game
}

export async function verifySaves(check: Check): Promise<void> {
  const quiet = console.error
  console.error = () => {}
  try {
    await verifyCareers(check)
    await verifyOnServer(check)
    verifySteps(check)
    verifyLedgerRules(check)
    await verifyLedgerSaving(check)
    await verifyTerms(check)
    await verifySwitch(check)
  } finally {
    console.error = quiet
    Reflect.deleteProperty(globalThis, 'window')
  }
}

async function verifyCareers(check: Check): Promise<void> {
  for (const [name, save] of Object.entries(fixtures.saves)) {
    const moved = migrate(copy(save))
    const worth = save.credits + save.stats.upgradesInvested
    check(
      moved.version === GAME_VERSION &&
        alike(besidesMarkets(asV7(moved)), besidesMarkets({ ...save, revision: 0 })) &&
        deepened(moved, save) &&
        moved.ship.engineStep === save.ship.engineLevel * 10 &&
        moved.ship.cargoStep === save.ship.cargoLevel * 10 &&
        netWorth(moved) >= worth &&
        earnedWorth(moved) === netWorth(moved) &&
        !moved.stats.victory,
      `saves: the v7 "${name}" career comes to v${GAME_VERSION} with nothing in it changed but the depth of its markets, and has not won`,
    )
    const at = save.journey?.checkpointAt ?? START
    const { browser, tab } = await open(save, at)
    const first = copy(tab.game)
    const text = browser.storage.getItem(SAVE_KEY)
    let steady = browser.stored.version === GAME_VERSION && browser.stored.credits === save.credits
    for (let i = 0; i < 3; i++) steady &&= alike((await browser.tab()).game, first)
    check(
      steady && browser.storage.getItem(SAVE_KEY) === text,
      `saves: ... loading "${name}" again and again charges nothing and writes nothing`,
    )
  }
  for (const [name, expected] of Object.entries(fixtures.docked)) {
    const save = fixtures.saves[name]
    const { browser, tab } = await open(save, save.journey!.checkpointAt)
    const landed = finish(tab)
    await settle()
    check(
      alike(brief(landed), expected) && alike(browser.stored, landed) && landed.receipts.length === 0,
      `saves: the "${name}" flight docks exactly as the build that booked it docks it (day ${landed.day}, ${landed.credits} cr)`,
    )
  }
  const pending = migrate(copy(fixtures.saves.encounter))
  check(
    alike(pending.pendingEncounter, fixtures.saves.encounter.pendingEncounter) && pending.journey === null,
    'saves: an encounter waiting for an answer is still waiting for it',
  )
}

async function verifyOnServer(check: Check): Promise<void> {
  const realFetch = globalThis.fetch
  try {
    const server = fakePocketBase({ stampUpdated: false })
    globalThis.fetch = server.fetch as typeof fetch
    let sound = 0
    for (const save of Object.values(fixtures.saves)) {
      server.record = { id: 'save1', user: 'pilot1', game: copy(save) }
      const browser = new Browser()
      browser.now = save.journey?.checkpointAt ?? START
      const open = async () => {
        const tab = await browser.tab(new PocketBaseGameStore('http://pb.test'))
        await network()
        return tab
      }
      const a = await open()
      a.session.markPlanet('telos')
      await network()
      const stored = copy(server.record.game as GameState)
      const b = await open()
      const kept = { ...asV7(stored), markedPlanetId: save.markedPlanetId }
      // A docked load drops the old job board's offers; a job taken on is kept (#179).
      // In flight or mid-encounter they go when the ship docks.
      const taken = save.journey || save.pendingEncounter ? save.contracts : save.contracts.filter((c) => c.status === 'accepted')
      if (stored.version === GAME_VERSION && alike(besidesMarkets(kept), besidesMarkets({ ...save, contracts: taken, revision: 0 })) && deepened(stored, save) && alike(b.game, stored)) sound++
    }
    const total = Object.keys(fixtures.saves).length
    check(sound === total, `saves: every v7 career goes to PocketBase and back as v${GAME_VERSION} whole (${sound}/${total})`)
  } finally {
    globalThis.fetch = realFetch
  }
}

function verifySteps(check: Check): void {
  const steps = Array.from({ length: MAX_STEP }, (_, i) => i + 1)
  for (const [part, tiers] of [['engine', ENGINE_UPGRADES], ['cargo', CARGO_UPGRADES]] as const) {
    const price = steps.map((s) => costBetweenSteps(part, s - 1, s))
    check(
      price.every((p, i) => Number.isInteger(p) && p > 0 && (i === 0 || p >= price[i - 1])) &&
        tiers.slice(1).every((t) => costBetweenSteps(part, t.level * 10 - 10, t.level * 10) === t.cost),
      `saves: fifty ${part} steps, each at least as dear as the last (${price[0]} to ${price[49]} cr), ten to the old price of a tier`,
    )
  }
  check(
    ENGINE_UPGRADES.every((t) => {
      const at = engineSpecAt(t.level * 10)
      return at.fuelPerLy === t.fuelPerLy && at.acceleration === t.acceleration && at.topSpeed === t.topSpeed
    }) &&
      CARGO_UPGRADES.every((t) => capacityAt(t.level * 10) === t.capacity) &&
      steps.every((s) => capacityAt(s) >= capacityAt(s - 1) && engineSpecAt(s).fuelPerLy < engineSpecAt(s - 1).fuelPerLy),
    'saves: every tenth step is the old tier exactly, and no step is ever worse than the one before',
  )

  // The shop as it is today, from the first tier to the last.
  let s: GameState = { ...createNewGame(), credits: 100_000 }
  const paid: number[] = []
  for (const part of ['cargo', 'engine'] as const) {
    for (let i = 0; i < 5; i++) {
      paid.push(nextUpgradeCost(s, part))
      s = buyUpgrade(s, part).state
    }
  }
  check(
    same(paid, [...CARGO_UPGRADES.slice(1), ...ENGINE_UPGRADES.slice(1)].map((t) => t.cost)) &&
      s.ship.engineLevel === 5 && s.ship.engineStep === 50 && s.ship.cargoLevel === 5 && s.ship.cargoStep === 50 &&
      buyUpgrade(s, 'cargo').error !== undefined,
    'saves: the shop sells the same five tiers at the same prices, and then has no more',
  )

  // Part way to a tier when the switch goes off, or an older build takes over.
  const start: GameState = { ...createNewGame(), credits: 5_000 }
  const partWay = { ...start, ship: withStep(start.ship, 'engine', 13) }
  const left = nextUpgradeCost(partWay, 'engine')
  const topped = buyUpgrade(partWay, 'engine').state
  check(
    left === costToStep('engine', 20) - costToStep('engine', 13) && topped.ship.engineStep === 20 && topped.ship.engineLevel === 2,
    `saves: a ship three steps into a tier pays only for the seven left (${left} cr)`,
  )
  const byOld = { ...copy(partWay), ship: { ...partWay.ship, engineLevel: partWay.ship.engineLevel + 1 } }
  check(
    migrate(byOld).ship.engineStep === 23 && migrate(migrate(byOld)).ship.engineStep === 23,
    'saves: a tier bought on an older build adds its ten steps to the three already there, once',
  )
  const damaged = (ship: object) => migrate({ ...copy(start), ship: { ...start.ship, ...ship } }).ship
  check(
    damaged({ engineStep: 'x', engineLevel: 3 }).engineStep === 30 &&
      damaged({ engineStep: 999, engineLevel: 9 }).engineStep === 50 &&
      damaged({ cargoStep: -4, cargoLevel: 1 }).cargoStep === 10 &&
      engineStep({ engineLevel: 2 }) === 20 &&
      holdCapacity({ cargoLevel: 5 }) === 100,
    'saves: an unreadable step falls back to the tier, which is never lost',
  )
}

const entry = (id: string, amount: number, kind: LedgerEntry['kind'] = 'service', tripId?: string) => ({
  id,
  kind,
  amount,
  text: id,
  ...(tripId ? { tripId } : {}),
})

function verifyLedgerRules(check: Check): void {
  const start: GameState = { ...createNewGame(), credits: 1_000 }
  const id = ledgerId.purchase('jrn@eden>ironreach@1#0', 'service:exit-1', 'coffee', 1)
  const wash = (s: GameState): GameState => ({ ...s, ship: { ...s.ship, propulsionUnits: s.ship.propulsionUnits + 5 } })
  const once = pay(start, entry(id, -40), wash)
  const twice = pay(once.state, entry(id, -40), wash)
  check(
    once.applied && once.state.credits === 960 && once.state.ship.propulsionUnits === 5 && once.state.ledger.entries.length === 1 &&
      !twice.applied && twice.error === undefined && twice.state === once.state,
    'saves: a charge, its receipt and what it bought come together, and asking again does nothing',
  )
  const poor = pay({ ...start, credits: 39 }, entry(id, -40), wash)
  check(!poor.applied && poor.error !== undefined && poor.state.credits === 39 && !hasSettled(poor.state, id), 'saves: a charge that cannot be met takes nothing')

  // Far more than is kept in full.
  let busy = start
  const ids = Array.from({ length: LEDGER_ENTRIES + LEDGER_MARKS }, (_, i) => ledgerId.payment('loan@guild@1#1', i))
  for (const each of ids) busy = pay(busy, entry(each, -1), (s) => ({ ...s, credits: s.credits + 1 })).state
  const after = migrate(copy(busy))
  check(
    after.ledger.entries.length === LEDGER_ENTRIES && after.ledger.settled.length === LEDGER_MARKS &&
      alike(after.ledger, busy.ledger) &&
      ids.every((each) => !pay(after, entry(each, -1)).applied) &&
      pay(after, entry('new', -1)).applied,
    `saves: after ${ids.length} payments the ledger keeps ${LEDGER_ENTRIES}, is ${Math.round(JSON.stringify(after.ledger).length / 1024)} KB, and still refuses every one of them again after a reload`,
  )

  // Nothing that is not trading makes a player richer in the game's eyes.
  const rich: GameState = {
    ...start,
    credits: GAME_TARGET_NET_WORTH - 500,
    stats: { ...start.stats, goodsSold: 10, tradingProfit: 10 },
  }
  const loan: Debt = { id: ledgerId.loan('guild', 1, 1), kind: 'loan', lender: 'Guild', owed: 50_000, day: 1 }
  const lent = pay(rich, entry(loan.id, 50_000, 'loan'), (s) => ({ ...s, debts: [...s.debts, loan] })).state
  check(
    netWorth(lent) === netWorth(rich) && balanceSheet(lent).debt === 50_000 && goalProgress(lent) === goalProgress(rich),
    'saves: a loan of 50,000 cr adds nothing to net worth or to the goal',
  )
  const incident = ledgerId.incident('trip', 1)
  const repaired = pay(rich, entry(incident, -800, 'incident')).state
  const claimed = pay(repaired, entry(ledgerId.claim(incident), 600, 'claim')).state
  const overpaid = pay(rich, entry(ledgerId.claim(incident), 5_000, 'claim')).state
  check(
    earnedWorth(claimed) === netWorth(claimed) && netWorth(claimed) === netWorth(rich) - 200 &&
      netWorth(overpaid) === netWorth(rich) + 5_000 && earnedWorth(overpaid) === earnedWorth(rich),
    'saves: a claim makes good a bill, and anything beyond it does not count towards the goal',
  )
  const fitted: GameState = { ...rich, stats: { ...rich.stats, upgradesInvested: 600 } }
  const sell = (price: number) =>
    pay(fitted, entry(`sale@${price}`, price, 'sale'), (s) => ({ ...s, stats: { ...s.stats, upgradesInvested: 0 } })).state
  check(
    netWorth(sell(400)) === netWorth(fitted) - 200 && earnedWorth(sell(9_000)) === earnedWorth(fitted) &&
      [lent, claimed, overpaid, sell(400), sell(9_000)].every((s) => s.stats.tradingProfit === 10 && s.stats.contractRevenue === 0),
    'saves: selling equipment is never a profit, and none of this is booked as trading or contracts',
  )
  const booked = bookJourney(start, 'ironreach', START, 'chill').state
  const planned = balanceSheet({ ...booked, voyage: { ...booked.voyage!, reserved: 100 } })
  check(
    planned.reserved === 100 && planned.available === planned.cash - 100 &&
      planned.netWorth === planned.cash + planned.cargo + planned.equipment - planned.debt,
    'saves: cash, reservations, cargo, equipment and debt are told apart, and add up',
  )
  // One thing settled inside another: a claim that pays off a loan, say.
  const nested = pay(rich, entry('outer', 300, 'claim'), (s) => pay(s, entry('inner', -100, 'service')).state).state
  check(
    nested.credits === rich.credits + 200 && hasSettled(nested, 'outer') && hasSettled(nested, 'inner') && nested.ledger.entries.length === 2,
    'saves: settling one thing as part of another keeps both on the books',
  )
  // What a later build adds to these has to survive a stale tab on this one.
  const later = {
    ...copy(booked),
    voyage: { ...booked.voyage!, metered: { left: 4 } },
    debts: [{ ...loan, rate: 0.02, dueDay: 30 }],
    ledger: { ...once.state.ledger, entries: [{ ...once.state.ledger.entries[0], kind: 'gate', lane: 2 }], extra: 1 },
  } as unknown as GameState
  const passed = migrate(copy(later))
  check(
    alike(passed.voyage, later.voyage) && alike(passed.debts, later.debts) && alike(passed.ledger, later.ledger),
    'saves: fields and kinds a later build adds to a trip, a debt or the ledger are handed on untouched',
  )
  const broken = migrate({
    ...copy(once.state),
    ledger: { entries: [null, 7, { id: '' }, { id, amount: 'x' }, { id }], settled: 'no', windfall: null } as never,
    debts: [{ id: 'a', owed: 'x' }, { id: 'b', owed: 12.7 }, { id: 'b', owed: 9 }] as never,
  })
  check(
    broken.ledger.entries.length === 1 && hasSettled(broken, id) && broken.ledger.windfall === 0 &&
      broken.debts.length === 1 && broken.debts[0].owed === 12 && broken.credits === 960,
    'saves: a damaged ledger still knows what was paid, and costs the player nothing else',
  )
}

async function verifyLedgerSaving(check: Check): Promise<void> {
  const charge = (tab: Tab, id: string) =>
    tab.session.act((s) => pay(s, entry(id, -50)), () => [], () => ({ message: '' }))
  const { browser, tab } = await open({ ...createNewGame(), credits: 1_000 })
  const stale = await browser.tab()
  charge(tab, 'a')
  const refused = charge(stale, 'a')
  await settle()
  charge(stale, 'a')
  await settle()
  check(
    !refused.ok && browser.stored.credits === 950 && stale.game.credits === 950 && browser.stored.ledger.entries.length === 1,
    'saves: a stale tab asking for the same charge is brought up to date, and it is taken once',
  )

  const before = await browser.tab()
  const text = browser.storage.getItem(SAVE_KEY)
  browser.storage.full = true
  charge(before, 'b')
  await settle()
  const untouched = browser.storage.getItem(SAVE_KEY) === text && before.persist.includes(true)
  browser.storage.full = false
  const back = await browser.tab()
  const lost = back.game.credits === 950 && !hasSettled(back.game, 'b')
  charge(back, 'b')
  charge(back, 'b')
  await settle()
  check(
    untouched && lost && browser.stored.credits === 900 && browser.stored.ledger.entries.length === 2,
    'saves: a save cut off by full storage is reported, keeps neither half of the charge, and takes it once on the retry',
  )

  const newer = { ...copy(browser.stored), version: GAME_VERSION + 1, revision: browser.stored.revision + 5, credits: 4_321, later: { kept: true } }
  browser.storage.setItem(SAVE_KEY, JSON.stringify(newer))
  const late = charge(back, 'c')
  await settle()
  charge(back, 'd')
  await settle()
  const kept = browser.stored as GameState & { later?: unknown }
  check(
    !late.ok && kept.credits === 4_271 && kept.version === GAME_VERSION + 1 && same(kept.later, { kept: true }),
    'saves: a newer build\'s save arriving from elsewhere is taken up, and what it added is passed on',
  )
}

async function verifyTerms(check: Check): Promise<void> {
  const start = createNewGame()
  const chill = bookJourney(start, 'ironreach', START, 'chill').state
  const classic = bookJourney(start, 'ironreach', START).state
  check(
    rulesOf(chill.journey) === 'chill' && rulesOf(classic.journey) === 'classic' && classic.voyage === null &&
      alike({ ...classic.journey, fuelPaid: 0 }, { ...asV7(onFirstSlip(chill, classic)).journey, fuelPaid: 0 }) &&
      rulesOf(start.journey) === 'classic',
    'saves: a flight remembers the rules it was booked under, and the old rules need no remembering',
  )
  check(
    Object.values(fixtures.saves).every((s) => rulesOf(migrate(copy(s)).journey) === 'classic'),
    'saves: every flight from before finishes on the terms it was booked on',
  )
  // The owed money and the ledger as well, to be handed back whole.
  const busy: GameState = {
    ...pay({ ...chill, ship: withStep(chill.ship, 'cargo', 7) }, entry('x', -10, 'service', chill.journey!.id)).state,
    debts: [{ id: 'loan@guild@1#1', kind: 'loan', lender: 'Guild', owed: 300, day: 1 }],
    voyage: { ...chill.voyage!, reserved: 25 },
  }
  const returned = migrate(throughOldBuild(busy))
  check(
    alike({ ...returned, revision: busy.revision }, busy) && rulesOf(returned.journey) === 'chill',
    'saves: a flight on the new rules, steps, ledger and debt come back whole from a build that knows none of them',
  )
  // Docked there, and off again.
  const home = syncJourney(busy, START + 20 * 60_000).state
  const elsewhere = migrate(throughOldBuild({ ...home, voyage: busy.voyage }))
  const next = bookJourney(elsewhere, 'eden', START).state
  check(
    home.voyage === null && elsewhere.voyage === null &&
      rulesOf(migrate({ ...copy(next), voyage: busy.voyage }).journey) === 'classic' &&
      home.debts.length === 1 && home.ship.cargoStep === 7,
    'saves: the terms of one flight never reach the next, and debts and steps outlive both',
  )
  const { tab } = await open(busy)
  tab.fly(20_000)
  check(rulesOf(tab.game.journey) === 'chill', 'saves: a flight on the new rules carries on under them wherever it is opened')
}

async function verifySwitch(check: Check): Promise<void> {
  const items = new Map<string, string>()
  const visit = async (search: string, n: number) => {
    const localStorage = { getItem: (k: string) => items.get(k) ?? null, setItem: (k: string, v: string) => void items.set(k, v) }
    Object.assign(globalThis, { window: { localStorage, location: { search } } })
    return ((await import(`../src/utils/expansion.ts?visit=${n}`)) as { rulesNow: string }).rulesNow
  }
  const seen = []
  for (const [n, search] of ['', '?expansion=off', '', '?highway=off', '?expansion=on', '', '?expansion=maybe'].entries()) {
    seen.push(await visit(search, n))
  }
  // Checks that run after this one assume the expansion is off.
  items.set('sorstar.expansion', 'off')
  check(
    same(seen, ['chill', 'classic', 'classic', 'classic', 'chill', 'chill', 'chill']),
    'saves: the expansion is on until turned off, remembered, and on again on request',
  )
}
