/**
 * Checks for the trader's side of a highway flight: radio calls and the cargo
 * papers. Run as part of `npm run verify`, on the browser stand-ins from
 * `verify-journey`.
 */
import { createNewGame } from '../src/services/gameService'
import { sellCommodity, buyCommodity } from '../src/services/marketService'
import { arrive } from '../src/services/travelService'
import { bookJourney, journeyRoute } from '../src/services/journeyService'
import { resolveEncounterChoice } from '../src/services/encounterService'
import { STOP_CLEARS_RADIO_MS, answerCall, radioCall, radioSlots } from '../src/services/radioService'
import { flightManifest } from '../src/services/manifestService'
import { getTradeLeads } from '../src/services/intelService'
import { migrate } from '../src/services/migrate'
import { PLANETS, SAVE_KEY } from '../src/data/gameData'
import { addStop, distanceAtStandardMs } from '../src/flight'
import type { CommodityId, Contract, GameState, Journey } from '../src/types/game'
import { Browser, copy, same, settle, type Tab } from './verify-journey'

type Check = (cond: boolean, label: string) => void
type Slot = ReturnType<typeof radioSlots>[number]

const START = 1_700_000_000_000

/** A game about to leave `from`, on its `trip`th trip. Trips are what vary the draw. */
const ready = (from: string, trip: number, over: Partial<GameState> = {}): GameState => {
  const s = createNewGame()
  return { ...s, credits: 5_000, contracts: [], planetId: from, stats: { ...s.stats, tripsMade: trip }, ...over }
}

/** The first flight between two ports that passes a call this test can use. */
function flightWith(
  want: (slot: Slot, booked: GameState) => boolean,
  over: Partial<GameState> = {},
  from = 'eden',
  to = 'ironreach',
): { booked: GameState; slot: Slot } {
  for (let trip = 0; trip < 3_000; trip++) {
    const booked = bookJourney(ready(from, trip, over), to, START).state
    const slot = radioSlots(booked.journey!).find((s) => want(s, booked))
    if (slot) return { booked, slot }
  }
  throw new Error('no flight has the call wanted')
}

const ofType = (type: string) => (slot: Slot) => slot.call.type === type

/** What accepting will do, asked the way the game asks it. */
const outcome = (booked: GameState, slot: Slot) =>
  resolveEncounterChoice(
    booked,
    {
      id: slot.id,
      type: slot.call.type,
      originPlanetId: booked.journey!.originPlanetId,
      destinationPlanetId: booked.journey!.destinationPlanetId,
      departureDay: booked.day,
      triggerDay: booked.day,
      journeyDays: booked.journey!.gameDays,
      fuelCost: booked.journey!.fuelPaid,
    },
    slot.call.accept,
  )

/** Opens that flight in a tab, a second into the call. */
async function onAir(booked: GameState, slot: Slot): Promise<{ browser: Browser; tab: Tab }> {
  const browser = new Browser()
  browser.now = START
  browser.storage.setItem(SAVE_KEY, JSON.stringify(booked))
  browser.now = START + Math.ceil(slot.fromMs) + 1_000
  return { browser, tab: await browser.tab() }
}

const untilDocked = (tab: Tab) => tab.fly(11 * 60_000)

export async function verifyRadio(check: Check): Promise<void> {
  const quiet = console.error
  console.error = () => {}
  try {
    verifyDraw(check)
    await verifySilence(check)
    await verifyAnswers(check)
    await verifyRefusals(check)
    await verifyDelay(check)
    await verifyStops(check)
    await verifyPapers(check)
    await verifySaves(check)
  } finally {
    console.error = quiet
    Reflect.deleteProperty(globalThis, 'window')
  }
}

// --- Which calls there are ------------------------------------------------------

function verifyDraw(check: Check): void {
  const kinds = new Set<string>()
  let flights = 0
  let calls = 0
  let quiet = 0
  let shortHops = 0
  let shortCalls = 0
  let sound = true
  let honest = true
  for (const from of PLANETS) {
    for (const to of PLANETS) {
      if (from.id === to.id) continue
      for (let trip = 0; trip < 30; trip++) {
        const booked = bookJourney(ready(from.id, trip), to.id, START).state
        const journey = booked.journey!
        const slots = radioSlots(journey)
        const open = journeyRoute(journey).profile[2]
        flights++
        calls += slots.length
        if (slots.length === 0) quiet++
        if (journey.gameDays <= 5) {
          shortHops++
          shortCalls += slots.length
        }
        let last = open.startMs
        for (const slot of slots) {
          kinds.add(slot.call.type)
          if (slot.fromMs < last || slot.untilMs > open.endMs || slot.untilMs - slot.fromMs > 30_000) sound = false
          last = slot.untilMs
          const shown = radioCall(booked, slot.fromMs)!
          const result = outcome(booked, slot)
          // What is on the card is what accepting does.
          if ((result.daysDelta ?? 0) > shown.mayDelayDays) honest = false
          if (shown.goods && result.creditsDelta !== -shown.cost) honest = false
          if (!shown.goods && (result.creditsDelta ?? 0) < -shown.cost) honest = false
          if (shown.goods && result.cargoDelta?.[shown.goods.commodityId] !== shown.goods.units) honest = false
        }
      }
    }
  }
  check(
    sound && quiet > flights / 4 && shortCalls < shortHops / 2,
    `radio: calls are occasional (${calls} on ${flights} flights, ${quiet} of them silent), one at a time, all in open cruise`,
  )
  check(
    same([...kinds].sort(), ['derelict-pod', 'distress-signal', 'merchant-convoy', 'nav-anomaly', 'science-probe']),
    'radio: only offers are broadcast: no customs, no demands, no breakdowns',
  )
  check(honest, 'radio: no call costs more, sells other goods or delays longer than its card says')
}

// --- Saying nothing ---------------------------------------------------------------

async function verifySilence(check: Check): Promise<void> {
  const contract: Contract = {
    id: 'due',
    commodityId: 'food',
    quantity: 2,
    originPlanetId: 'nextera',
    destinationPlanetId: 'telos',
    offeredDay: 0,
    deadlineDay: 10,
    reward: 100,
    status: 'accepted',
  }
  const load = { cargo: { ...createNewGame().cargo, food: 2 }, costBasis: { food: 7.5 }, contracts: [contract] }
  const { booked } = flightWith((_s, b) => radioSlots(b.journey!).length === 3, load, 'nextera', 'telos')
  const browser = new Browser()
  browser.now = START
  browser.storage.setItem(SAVE_KEY, JSON.stringify(booked))
  const tab = await browser.tab()
  let heard = 0
  let stopped = false
  let last: string | null = null
  for (let s = 0; s < 600; s++) {
    tab.fly(1_000)
    const call = radioCall(tab.game)
    if (call && call.id !== last) heard++
    last = call?.id ?? null
    if (tab.game.journey && (tab.game.journey.paused || tab.game.journey.flight.holdingStopId)) stopped = true
  }
  const s = tab.game
  const plain = arrive({ ...booked, journey: null }, 'telos', booked.journey!.gameDays)
  check(
    s.journey === null && heard === 3 && !stopped && browser.now === START + 600_000,
    `radio: the ten-minute route passes ${heard} calls with no input, never stops for one, and docks on the timetable`,
  )
  // Market news that began or ended at the port on the way is the market's to log, not the radio's.
  const said = s.log.filter((l) => !/: .* for \d+ days?\.$| has ended/.test(l.text)).length
  check(
    s.credits === booked.credits &&
      same(s.cargo, booked.cargo) &&
      s.day === plain.day &&
      same(s.markets, plain.markets) &&
      same(s.contracts, plain.contracts) &&
      same(tab.arrivals[0].notes, []) &&
      said === plain.log.length + 1,
    'radio: ignoring every call costs no cargo, money or days, and leaves nothing in the log or report',
  )
}

// --- Saying yes --------------------------------------------------------------------

async function verifyAnswers(check: Check): Promise<void> {
  let once = 0
  let reloaded = 0
  let explained = 0
  const kinds = ['distress-signal', 'merchant-convoy', 'derelict-pod', 'science-probe', 'nav-anomaly']
  for (const kind of kinds) {
    const { booked, slot } = flightWith(ofType(kind))
    const { browser, tab } = await onAir(booked, slot)
    const first = radioCall(tab.game)!
    // Reload before answering: the same call, and the same answer to it.
    tab.session.handOver()
    const again = await browser.tab()
    const offer = radioCall(again.game)!
    const direct = answerCall(tab.game, first.id, true).state
    const ok = again.session.answerCall(offer.id, true).ok
    const after = again.game
    const twice = again.session.answerCall(offer.id, true)
    // And after: still answered, and still only once.
    const later = await browser.tab()
    const thrice = later.session.answerCall(offer.id, true)
    const fromOldTab = tab.session.answerCall(offer.id, true)
    await settle()
    if (
      ok &&
      !twice.ok &&
      !thrice.ok &&
      !fromOldTab.ok &&
      radioCall(later.game) === null &&
      later.game.credits === after.credits &&
      same(later.game.cargo, after.cargo) &&
      browser.stored.journey!.radio.length === 1
    ) {
      once++
    }
    if (same(offer, first) && direct.credits === after.credits && same(direct.cargo, after.cargo)) reloaded++
    const result = outcome(booked, slot)
    untilDocked(later)
    const s = later.game
    const units = Object.values(result.cargoDelta ?? {}).reduce((a, b) => a + (b ?? 0), 0)
    const aboard = Object.values(s.cargo).reduce((a, b) => a + b, 0)
    if (
      s.credits === booked.credits + (result.creditsDelta ?? 0) &&
      aboard === units &&
      s.day === booked.day + booked.journey!.gameDays + (result.daysDelta ?? 0) &&
      s.planetId === 'ironreach' &&
      s.stats.tripsMade === booked.stats.tripsMade &&
      s.pendingEncounter === null &&
      later.arrivals[0].notes?.length === 1 &&
      later.arrivals[0].notes[0].includes(result.message) &&
      s.log.filter((l) => l.text.includes(result.message)).length === 1
    ) {
      explained++
    }
  }
  check(
    once === kinds.length,
    `radio: each kind of call is settled once: not again by a double click, a reload or an old tab (${once}/${kinds.length})`,
  )
  check(reloaded === kinds.length, `radio: a reload before answering brings the same call and the same outcome (${reloaded}/${kinds.length})`)
  check(
    explained === kinds.length,
    `radio: the flight goes on, docks once with exactly that outcome, and the report and log explain it (${explained}/${kinds.length})`,
  )

  const { booked, slot } = flightWith(ofType('merchant-convoy'))
  const { browser, tab } = await onAir(booked, slot)
  const id = radioCall(tab.game)!.id
  const said = tab.session.answerCall(id, false)
  const later = await browser.tab()
  const silent = radioCall(later.game) === null && !later.session.answerCall(id, true).ok
  untilDocked(later)
  check(
    said.ok && silent && later.game.credits === booked.credits && later.arrivals[0].notes?.length === 0,
    'radio: a call turned down stays turned down, costs nothing and is not reported',
  )
}

// --- Not being able to --------------------------------------------------------------

async function verifyRefusals(check: Check): Promise<void> {
  const refused = async (kind: string, over: Partial<GameState>, reason: string) => {
    // Fuel for the trip is 18 cr, so this leaves the purse named in `over`.
    const { booked, slot } = flightWith(ofType(kind), over)
    const { tab } = await onAir(booked, slot)
    const call = radioCall(tab.game)!
    const before = copy({ ...tab.game, journey: null, revision: 0 })
    const answer = tab.session.answerCall(call.id, true)
    const still = radioCall(tab.game)?.id === call.id
    const untouched = same(before, { ...tab.game, journey: null, revision: 0 })
    untilDocked(tab)
    return (
      call.blockedReason?.includes(reason) === true &&
      !answer.ok &&
      answer.message === call.blockedReason &&
      still &&
      untouched &&
      tab.game.day === 4
    )
  }
  check(
    (await refused('merchant-convoy', { credits: 18 }, 'Needs')) &&
      (await refused('distress-signal', { credits: 28 }, 'Needs')),
    'radio: a call the purse cannot cover says so, is refused, charges nothing, and the flight goes on',
  )
  const full = { cargo: { ...createNewGame().cargo, food: 12 }, costBasis: { food: 7 } }
  check(
    (await refused('merchant-convoy', full, 'trailer is full')) && (await refused('derelict-pod', full, 'trailer is full')),
    'radio: a full hold is refused the same way, and never overfilled',
  )
  // One space and a pallet that wants more.
  const { booked, slot } = flightWith(
    (s, b) => ofType('merchant-convoy')(s) && radioCall({ ...b, cargo: createNewGame().cargo }, s.fromMs)!.goods!.units > 1,
    { cargo: { ...createNewGame().cargo, food: 11 }, costBasis: { food: 7 } },
  )
  const { tab } = await onAir(booked, slot)
  const call = radioCall(tab.game)!
  tab.session.answerCall(call.id, true)
  check(
    call.goods?.units === 1 &&
      Object.values(tab.game.cargo).reduce((a, b) => a + b, 0) === 12 &&
      tab.game.credits === booked.credits - call.cost,
    'radio: with one space left the card offers one unit, and that is what is bought',
  )
}

// --- Losing a day --------------------------------------------------------------------

async function verifyDelay(check: Check): Promise<void> {
  const contract: Contract = {
    id: 'tight',
    commodityId: 'food',
    quantity: 2,
    originPlanetId: 'eden',
    destinationPlanetId: 'ironreach',
    offeredDay: 0,
    deadlineDay: 4,
    reward: 100,
    status: 'accepted',
  }
  const over = { contracts: [contract], cargo: { ...createNewGame().cargo, food: 2 }, costBasis: { food: 7 } }
  const { booked, slot } = flightWith((s, b) => (outcome(b, s).daysDelta ?? 0) > 0, over)
  const { browser, tab } = await onAir(booked, slot)
  const call = radioCall(tab.game)!
  const day = tab.game.day
  tab.session.answerCall(call.id, true)
  const s = tab.game
  check(
    call.mayDelayDays === 1 && call.wouldMiss.length === 1 && call.wouldMiss[0].id === 'tight',
    'radio: a call that may lose a day says so, and names the delivery that would miss its deadline',
  )
  check(
    s.day === day &&
      s.journey?.gameDays === 4 &&
      flightManifest(s)!.arriveDay === 5 &&
      flightManifest(s)!.deliveries[0].late &&
      s.stats.contractsFailed === 0,
    'radio: the lost day moves the arrival day, not today, and the delivery is marked late in the papers',
  )
  const left = browser.now
  const later = await browser.tab()
  untilDocked(later)
  const plain = arrive({ ...booked, journey: null }, 'ironreach', 4)
  check(
    later.game.day === 5 &&
      same(later.game.markets, plain.markets) &&
      later.game.stats.contractsFailed === 1 &&
      later.game.log.filter((l) => l.icon === '❌').length === 1 &&
      later.arrivals[0].days === 4 &&
      left - START < 90_000,
    'radio: it docks a day later with that day\'s market, and the contract fails once',
  )
}

// --- Stops come first -----------------------------------------------------------------

async function verifyStops(check: Check): Promise<void> {
  // Stand-ins until #10 and #12 exist: both book their stops with `addStop`.
  for (const kind of ['patrol', 'service']) {
    const { booked, slot } = flightWith(ofType('merchant-convoy'))
    const route = journeyRoute(booked.journey!)
    const middle = slot.fromMs + 8_000
    const stop = addStop(route, booked.journey!.flight, { id: kind, distance: distanceAtStandardMs(route, middle) })
    if (!stop.ok) throw new Error(stop.reason)
    const withStop = { ...booked, journey: { ...booked.journey!, flight: stop.state } }
    const { tab } = await onAir(withStop, slot)
    const nearing = radioCall(tab.game) === null && !tab.session.answerCall(slot.id, true).ok
    tab.fly(20_000)
    const holding = tab.game.journey!.flight.holdingStopId === kind
    const held = radioCall(tab.game) === null && !tab.session.answerCall(slot.id, true).ok
    const unspent = tab.game.credits === booked.credits
    tab.session.releaseStop(kind)
    const back = radioCall(tab.game)?.id === slot.id
    const taken = tab.session.answerCall(slot.id, true).ok
    untilDocked(tab)
    check(
      nearing && holding && held && unspent && back && taken && tab.game.day === 4 && tab.arrivals.length === 1,
      `radio: a ${kind} stop silences a call as it nears and while it holds, and the call returns after it`,
    )
  }
  const { booked, slot } = flightWith(ofType('merchant-convoy'))
  const route = journeyRoute(booked.journey!)
  const far = addStop(route, booked.journey!.flight, {
    id: 'far',
    distance: distanceAtStandardMs(route, slot.untilMs + STOP_CLEARS_RADIO_MS + 1_000),
  })
  if (far.ok) {
    const { tab } = await onAir({ ...booked, journey: { ...booked.journey!, flight: far.state } }, slot)
    check(radioCall(tab.game)?.id === slot.id, 'radio: a stop well ahead leaves the radio alone')
  }

  // A tab hidden while a call goes by.
  const { browser, tab } = await onAir(booked, slot)
  const call = radioCall(tab.game)!
  tab.session.handOver()
  browser.now += 31_000
  const late = tab.session.answerCall(call.id, true)
  tab.session.tick()
  check(
    !late.ok &&
      late.message === 'That call has ended.' &&
      radioCall(tab.game) === null &&
      tab.game.credits === booked.credits &&
      tab.game.journey !== null,
    'radio: a call that ends while the tab is away cannot be accepted on return, and has cost nothing',
  )
  // A pause holds it.
  const second = await onAir(booked, slot)
  second.tab.session.setJourneyPaused(true)
  second.browser.now += 60 * 60_000
  second.tab.session.beat()
  check(radioCall(second.tab.game)?.id === slot.id, 'radio: a paused flight keeps the call it was hearing')
}

// --- The papers -----------------------------------------------------------------------

async function verifyPapers(check: Check): Promise<void> {
  const goods = ['food', 'water', 'metals', 'electronics', 'medicine', 'luxury', 'crystals', 'fuel'] as CommodityId[]
  let compared = 0
  let agreed = 0
  let hidden = 0
  let shown = 0
  for (const from of PLANETS) {
    for (const lead of getTradeLeads(ready(from.id, 0))) {
      const docked = ready(from.id, 0, { ship: { ...createNewGame().ship, navLevel: 1 } })
      const loaded = buyCommodity(docked, lead.commodityId, lead.runQty).state
      const flying = bookJourney(loaded, lead.targetPlanetId, START).state
      const line = flightManifest(flying)!.lines[0]
      compared++
      if (
        line.qty === lead.runQty &&
        line.costBasis === lead.originPrice &&
        line.forecast!.expected.unitPrice === lead.targetPrice &&
        line.forecast!.low.unitPrice === lead.sellPriceLow &&
        line.forecast!.high.unitPrice === lead.sellPriceHigh &&
        flightManifest(flying)!.arriveDay === docked.day + lead.travelDays
      ) {
        agreed++
      }
      const plain = flightManifest({ ...flying, ship: { ...flying.ship, navLevel: 0 } })!
      shown++
      if (plain.total === null && plain.lines.every((l) => l.forecast === null && l.costBasis === line.costBasis)) hidden++
    }
  }
  check(
    compared >= goods.length && agreed === compared,
    `papers: with a Navigation Array, cost and forecast in flight are the figures the docked game gave (${agreed}/${compared})`,
  )
  check(hidden === shown, `papers: without one there is no forecast, only what is aboard and what it cost (${hidden}/${shown})`)

  // The band has to hold what the market then does, and selling still waits for the dock.
  let inside = 0
  let sales = 0
  for (let trip = 0; trip < 12; trip++) {
    const browser = new Browser()
    const tab = await browser.tab()
    let s = ready('eden', trip, { ship: { ...createNewGame().ship, navLevel: 1 }, day: 1 + trip })
    s = buyCommodity(s, 'food', 12).state
    tab.session.replace(s)
    tab.session.bookJourney('ironreach')
    const total = flightManifest(tab.game)!.total!
    const early = tab.sell('food', 12)
    untilDocked(tab)
    const before = tab.game.credits
    const known = same(tab.game.activeEvents, s.activeEvents)
    tab.sell('food', 12)
    if (early.ok) throw new Error('sold in flight')
    if (!known) continue // News that broke on the way is not in a forecast.
    sales++
    const paid = tab.game.credits - before
    if (paid >= total.low - 1 && paid <= total.high + 1) inside++
  }
  check(
    sales > 0 && inside === sales,
    `papers: a sale is refused until docking, and then lands inside the estimate (${inside}/${sales})`,
  )

  const browser = new Browser()
  const tab = await browser.tab()
  tab.session.replace(ready('eden', 0))
  tab.session.bookJourney('ironreach')
  const before = tab.game
  const papers = flightManifest(tab.game)
  flightManifest(tab.game)
  check(
    tab.game === before && papers?.lines.length === 0 && flightManifest(ready('eden', 0)) === null,
    'papers: reading them changes nothing, and there are none when docked',
  )
  tab.session.markPlanet('drax')
  const reload = await browser.tab()
  const marked = reload.game.markedPlanetId
  untilDocked(reload)
  const kept = reload.game.markedPlanetId
  const there = arrive(reload.game, 'drax', 1)
  check(
    marked === 'drax' && kept === 'drax' && there.markedPlanetId === null && reload.game.credits === before.credits,
    'papers: a port marked in flight is still marked after a reload and docking, until the ship gets there',
  )
}

// --- Saves ------------------------------------------------------------------------------

async function verifySaves(check: Check): Promise<void> {
  const { booked, slot } = flightWith(ofType('science-probe'))
  // As #4 and #5 wrote a flight: no radio, no mark.
  const old = copy(booked) as unknown as Record<string, unknown>
  delete old.markedPlanetId
  delete (old.journey as Record<string, unknown>).radio
  const loaded = migrate(old as unknown as GameState)
  check(
    same(loaded, { ...booked, markedPlanetId: null }) || (loaded.markedPlanetId === null && same(loaded.journey, booked.journey)),
    'radio: a flight saved before calls existed loads whole, with nothing answered and nothing marked',
  )
  const answered = [{ id: slot.id, accepted: true, summary: 'x' }]
  const load = (radio: unknown) =>
    migrate(copy({ ...booked, journey: { ...booked.journey!, radio } } as unknown as GameState)).journey as Journey
  const junk = [null, 'x', 7, {}, [null], [4], [{}], [{ id: 5 }]].map(load)
  const damaged = [{ id: slot.id }, { id: slot.id, accepted: 'yes', summary: 9 }, { id: slot.id, accepted: true }].map((a) =>
    load([a, a]),
  )
  check(
    junk.every((j) => same(j.radio, [])) &&
      same(load(answered).radio, answered) &&
      damaged.every((j) => j.radio.length === 1 && radioCall({ ...booked, journey: j }, slot.fromMs) === null),
    'radio: a damaged answer still counts as answered, so it cannot pay out again',
  )
  check(
    [7, 'atlantis', {}, undefined].every(
      (m) => migrate(copy({ ...booked, markedPlanetId: m } as unknown as GameState)).markedPlanetId === null,
    ) && !sellCommodity(booked, 'food', 1).state.markedPlanetId,
    'papers: an unreadable mark is no mark',
  )
}
