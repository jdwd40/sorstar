/**
 * Prepaid fuel wired into the game: departures, flights, saves, leads and
 * receipts, through the real session and store. The rules themselves are
 * checked in `verify-services`. Run as part of `npm run verify`.
 */
import { createNewGame, netWorth } from '../src/services/gameService'
import { buyCommodity } from '../src/services/marketService'
import { availableContracts } from '../src/services/contractService'
import { getTradeLeads } from '../src/services/intelService'
import { buyUpgrade } from '../src/services/playerService'
import { bookJourney, journeyRoute } from '../src/services/journeyService'
import { canTravel, resolveEncounter, travel, travelCost, tripFuel } from '../src/services/travelService'
import { fuelOffer, hasPrepaidFuel, shipTank } from '../src/services/serviceStop'
import { migrate } from '../src/services/migrate'
import { PLANETS, SAVE_KEY, fuelCostBetween } from '../src/data/gameData'
import { addStop, distanceAtStandardMs } from '../src/flight'
import type { GameState, Journey } from '../src/types/game'
import { Browser, copy, same, type Tab } from './verify-journey'

type Check = (cond: boolean, label: string) => void

const START = 1_700_000_000_000
// A plain stop, released by Continue. The `service:` ones belong to the roadside rules.
const STOP = 'depot'

const withShip = (s: GameState, ship: Partial<GameState['ship']>): GameState => ({ ...s, ship: { ...s.ship, ...ship } })
const game = (over: Partial<GameState> = {}, ship: Partial<GameState['ship']> = {}): GameState =>
  withShip({ ...createNewGame(), contracts: [], ...over }, ship)

/** Puts a stop on the road, `ms` into the timetable. A stand-in for a berth. */
function withStop(state: GameState, ms = 45_000): GameState {
  const journey = state.journey!
  const route = journeyRoute(journey)
  const added = addStop(route, journey.flight, { id: STOP, distance: distanceAtStandardMs(route, ms) })
  if (!added.ok) throw new Error(added.reason)
  return { ...state, journey: { ...journey, flight: added.state } }
}

/** A tab holding at a depot halfway to `to`. */
async function atDepot(from: GameState, to = 'ironreach'): Promise<{ browser: Browser; tab: Tab }> {
  const booked = bookJourney(from, to, START)
  if (booked.error) throw new Error(booked.error)
  const browser = new Browser()
  browser.now = START
  browser.storage.setItem(SAVE_KEY, JSON.stringify(withStop(booked.state)))
  const tab = await browser.tab()
  tab.fly(60_000)
  if (tab.game.journey?.flight.holdingStopId !== STOP) throw new Error('did not reach the depot')
  return { browser, tab }
}

const buy = (tab: Tab) => tab.session.buyFuel(STOP, fuelOffer(tab.game, STOP)!.id)

function leave(tab: Tab): void {
  tab.session.releaseStop(STOP)
  tab.fly(11 * 60_000)
  if (tab.game.journey) throw new Error('did not dock')
}

/** A save as a tab on the build before this one would write it back. */
function throughOldTab(browser: Browser): void {
  const s = copy(browser.stored) as GameState
  const { radio, ...journey } = s.journey! as Journey & Record<string, unknown>
  const known = ['id', 'seed', 'originPlanetId', 'destinationPlanetId', 'departureDay', 'gameDays', 'fuelPaid']
  const kept = Object.fromEntries(
    Object.entries(journey).filter(([k]) =>
      [...known, 'scheduledMs', 'roadLength', 'flight', 'checkpointAt', 'control', 'paused'].includes(k),
    ),
  )
  void radio
  browser.storage.setItem(
    SAVE_KEY,
    JSON.stringify({ ...s, revision: s.revision + 1, journey: kept }),
  )
}

export async function verifyFuelWiring(check: Check): Promise<void> {
  const quiet = console.error
  console.error = () => {}
  try {
    verifyBills(check)
    await verifyTwoLegs(check)
    await verifyPurchases(check)
    verifyLeads(check)
    verifySaves(check)
  } finally {
    console.error = quiet
    Reflect.deleteProperty(globalThis, 'window')
  }
}

function verifyBills(check: Check): void {
  let same0 = 0
  let agree = 0
  let routes = 0
  for (const from of PLANETS) {
    for (const to of PLANETS) {
      if (from.id === to.id) continue
      for (let level = 0; level <= 4; level++) {
        routes++
        const standard = fuelCostBetween(from.id, to.id, level)
        const plain = game({ planetId: from.id, credits: 500 }, { engineLevel: level })
        if (travelCost(plain, to.id) === standard && bookJourney(plain, to.id, START).state.credits === 500 - standard) {
          same0++
        }
        // With 7 aboard, the quote, the guard, the jump and the flight give one answer.
        const part = withShip(plain, { propulsionUnits: 7 })
        const quote = tripFuel(part, to.id)
        const exact = { ...part, credits: quote.cashDue }
        const short = { ...part, credits: quote.cashDue - 1 }
        const jump = travel(exact, to.id)
        const flight = bookJourney(exact, to.id, START).state
        if (
          quote.cashDue === Math.max(0, standard - 7) &&
          canTravel(exact, to.id).ok &&
          !jump.error &&
          jump.fuelCost === quote.cashDue &&
          jump.fuel?.fromTank === quote.fromTank &&
          jump.state.ship.propulsionUnits === quote.storedAfter &&
          flight.credits === 0 &&
          flight.ship.propulsionUnits === quote.storedAfter &&
          (quote.cashDue === 0 ||
            (!canTravel(short, to.id).ok && !!travel(short, to.id).error && !!bookJourney(short, to.id, START).error))
        ) {
          agree++
        }
      }
    }
  }
  check(same0 === routes, `fuel: with nothing prepaid every route costs what it always has (${same0}/${routes})`)
  check(agree === routes, `fuel: quote, guard, jump and highway charge the same, to the last credit (${agree}/${routes})`)

  const plain = bookJourney(game(), 'ironreach', START).state
  const drained = bookJourney(game({}, { propulsionUnits: 10 }), 'ironreach', START).state
  check(
    !hasPrepaidFuel(game()) &&
      !hasPrepaidFuel(plain) &&
      hasPrepaidFuel(game({}, { propulsionUnits: 10 })) &&
      drained.ship.propulsionUnits === 0 &&
      hasPrepaidFuel(drained),
    'fuel: the gauge shows once something is prepaid, through the flight that uses it, and not before',
  )

  // An interrupted jump keeps its accounts through the encounter.
  let resolved = 0
  let right = 0
  for (let trip = 0; trip < 60; trip++) {
    const s = createNewGame()
    const from = withShip({ ...s, stats: { ...s.stats, tripsMade: trip } }, { propulsionUnits: 10 })
    const jump = travel(from, 'ironreach')
    if (!jump.encounter) continue
    const loaded = migrate(copy(jump.state))
    const choice = ['ignore', 'decline', 'leave', 'comply', 'pay', 'avoid', 'wait', 'refuse']
    const done = choice.map((c) => resolveEncounter(loaded, c)).find((r) => !r.error)
    if (!done?.travel) continue
    resolved++
    const f = done.travel.fuel!
    if (f.used === 18 && f.fromTank === 10 && f.paidAtDeparture === 8 && done.state.ship.propulsionUnits === 0) right++
  }
  check(resolved > 0 && right === resolved, `fuel: an interrupted jump reports the same fuel after a reload (${right}/${resolved})`)
}

async function verifyTwoLegs(check: Check): Promise<void> {
  const start = game()
  const { browser, tab } = await atDepot(start)
  const paid = start.credits - tab.game.credits
  const before = tab.game
  const bought = buy(tab)
  const bank = tab.game
  leave(tab)
  const first = tab.arrivals[0]
  const landed = tab.game
  const back = tripFuel(landed, 'eden')
  check(
    paid === 18 && bought.ok && before.credits - bank.credits === 9 && landed.credits === bank.credits,
    'fuel: the starter flight costs 18 cr, a pack on the way 9 cr, and nothing more is charged to dock',
  )
  check(
    back.cashDue === 8 && back.standardCost === 18 && back.fromTank === 10,
    'fuel: the return is quoted at 8 cr due, with 18 cr of fuel used',
  )
  const again = await browser.tab()
  again.session.bookJourney('eden')
  again.fly(11 * 60_000)
  const second = again.arrivals[0]
  check(
    start.credits - again.game.credits === 35 && again.game.ship.propulsionUnits === 0 && again.game.planetId === 'eden',
    'fuel: two legs cost 35 cr instead of 36',
  )
  check(
    first.fuel?.cashSpent === 27 &&
      first.fuel.depotUnits === 10 &&
      first.fuel.carriedForward === 10 &&
      second.fuel?.cashSpent === 8 &&
      second.fuel.usedCost === 18 &&
      second.fuel.depotUnits === 0 &&
      again.game.receipts.length === 0,
    'fuel: the two arrival receipts add up to it, and the depot is on the first one only',
  )
  const lines = again.game.log.map((l) => l.text)
  check(
    lines.some((t) => t.includes('(18 cr fuel, 3 days)')) &&
      lines.some((t) => t.includes('(8 cr fuel and 10 units from the tank, 3 days)')) &&
      lines.filter((t) => t.startsWith('Topped up 10 units of ship fuel for 9 cr')).length === 1,
    'fuel: the log has the pack once, and each trip with what was paid',
  )
  check(
    bank.stats.tradingProfit === before.stats.tradingProfit &&
      bank.stats.goodsBought === before.stats.goodsBought &&
      bank.stats.contractRevenue === before.stats.contractRevenue &&
      same(bank.cargo, before.cargo) &&
      same(bank.costBasis, before.costBasis) &&
      netWorth(before) - netWorth(bank) === 9,
    'fuel: a top-up is not a trade: cargo, cost basis, trading profit and contract revenue are untouched',
  )
}

async function verifyPurchases(check: Check): Promise<void> {
  const { browser, tab } = await atDepot(game())
  const offer = fuelOffer(tab.game, STOP)!
  const credits = tab.game.credits
  const one = tab.session.buyFuel(STOP, offer.id)
  const two = tab.session.buyFuel(STOP, offer.id)
  const reloaded = await browser.tab()
  const three = reloaded.session.buyFuel(STOP, offer.id)
  check(
    one.ok &&
      !two.ok &&
      !three.ok &&
      reloaded.game.credits === credits - 9 &&
      reloaded.game.ship.propulsionUnits === 10 &&
      reloaded.game.receipts.length === 1,
    'fuel: a double tap, and the same tap after a reload, buy one pack',
  )
  throughOldTab(browser)
  const after = await browser.tab()
  const four = after.session.buyFuel(STOP, offer.id)
  const kept = after.game
  leave(after)
  check(
    !four.ok &&
      kept.credits === credits - 9 &&
      kept.ship.propulsionUnits === 10 &&
      after.arrivals[0].fuel?.depotCost === 9 &&
      after.game.ship.propulsionUnits === 10,
    'fuel: a tab on the last build saving in between neither loses the pack nor sells it again',
  )

  // Free space counts what is still needed to dock.
  const full = await atDepot(game({}, { propulsionUnits: 55 }))
  const reading = shipTank(full.tab.game)
  let packs = 0
  while (buy(full.tab).ok) packs++
  const last = fuelOffer(full.tab.game, STOP)!
  check(
    reading.stored === 37 &&
      reading.committed > 0 &&
      reading.freeSpace === 23 - reading.committed &&
      packs === 1 &&
      last.refusal === `Not enough tank space: ${reading.freeSpace - 10} of 10 units free.`,
    'fuel: a pack has to fit beside what is stored and what this flight still needs',
  )
  const poor = await atDepot(game({ credits: 18 + 9 }))
  const exact = buy(poor.tab)
  const none = buy(poor.tab)
  const broke = poor.tab.game
  leave(poor.tab)
  check(
    exact.ok && broke.credits === 0 && !none.ok && none.message === 'Not enough credits (9 cr required).' && poor.tab.game.planetId === 'ironreach',
    'fuel: exact funds buy a pack, no funds are refused, and a ship with 0 cr still docks',
  )
  const { tab: away } = await atDepot(game())
  const gone = fuelOffer(away.game, STOP)!
  away.session.releaseStop(STOP)
  const late = away.session.buyFuel(STOP, gone.id)
  leave(away)
  check(
    !late.ok && fuelOffer(away.game, STOP) === null && !away.session.buyFuel(STOP, gone.id).ok && away.game.credits === 1200 - 18,
    'fuel: nothing is for sale once the ship has left the stop',
  )

  // Flat out by hand: progress burns the reserve, throttle does not.
  const flying = new Browser()
  const hot = await flying.tab()
  hot.session.replace(game({}, { propulsionUnits: 25 }))
  hot.session.bookJourney('ironreach')
  let monotone = true
  let committed = 18
  while (hot.game.journey) {
    hot.session.setManualControl(true)
    flying.now += 500
    hot.session.tick({ cruiseSpeed: 10_000 })
    if (!hot.game.journey) break
    const now = shipTank(hot.game)
    if (now.committed > committed || now.committed < 1 || now.stored !== 7) monotone = false
    committed = now.committed
  }
  check(
    monotone && hot.game.ship.propulsionUnits === 7 && hot.game.credits === 1200,
    'fuel: flying by hand flat out burns the same reserve, never the spare, and docks',
  )

  // Upgrading between legs changes the next bill, not the tank.
  const landed = game({ planetId: 'ironreach', credits: 5_000 }, { propulsionUnits: 10 })
  const upgraded = buyUpgrade(landed, 'engine').state
  const quote = tripFuel(upgraded, 'eden')
  check(
    upgraded.ship.engineLevel === 1 &&
      upgraded.ship.propulsionUnits === 10 &&
      quote.required === fuelCostBetween('ironreach', 'eden', 1) &&
      quote.cashDue === Math.max(0, quote.required - 10),
    'fuel: an engine upgrade between legs keeps the tank and requotes the trip',
  )

  const cargo = buyCommodity(game({ planetId: 'ironreach' }), 'fuel', 12).state
  check(
    cargo.cargo.fuel === 12 && travelCost(cargo, 'eden') === 18 && shipTank(cargo).freeSpace === 60 && shipTank(cargo).aboard === 0,
    'fuel: 12 units of market Fuel change neither the tank nor the bill',
  )
}

function verifyLeads(check: Check): void {
  let compared = 0
  let steady = 0
  let board = 0
  for (const from of PLANETS) {
    const empty = game({ planetId: from.id, credits: 100_000 })
    const full = withShip(empty, { propulsionUnits: 60 })
    compared++
    if (same(getTradeLeads(empty), getTradeLeads(full))) steady++
    const offered = (s: GameState) => availableContracts(travel(s, from.id === 'eden' ? 'ironreach' : 'eden').state).map((c) => c.reward)
    if (same(offered(empty), offered(full))) board++
  }
  check(steady === compared, `fuel: a full tank makes no trade lead look better (${steady}/${compared})`)
  check(board === compared, `fuel: ... and moves no contract fee (${board}/${compared})`)
  const poor = game({ credits: 60 })
  const best = (s: GameState) => getTradeLeads(s)[0]?.runQty ?? 0
  check(
    best(withShip(poor, { propulsionUnits: 60 })) > best(poor),
    'fuel: with little cash, prepaid fuel leaves more of it for cargo',
  )
}

function verifySaves(check: Check): void {
  const booked = bookJourney(game(), 'ironreach', START).state
  const old = copy(booked) as unknown as Record<string, unknown>
  delete old.receipts
  delete (old.ship as Record<string, unknown>).propulsionUnits
  const loaded = migrate(old as unknown as GameState)
  check(
    same(loaded.ship, booked.ship) && same(loaded.receipts, []) && same(loaded.journey, booked.journey) && shipTank(loaded).committed === 18,
    'fuel: a flight saved before there was a tank loads whole, fully fuelled, with nothing prepaid',
  )
  const units = (v: unknown) => migrate(copy(withShip(booked, { propulsionUnits: v as number }))).ship.propulsionUnits
  const id = `${booked.journey!.id}/${STOP}/fuel#1`
  const receipts = (v: unknown) => migrate(copy({ ...booked, receipts: v } as GameState)).receipts
  check(
    units(-3) === 0 &&
      units('x') === 0 &&
      units(null) === 0 &&
      units(1e9) === 60 &&
      units(12) === 12 &&
      [null, 'x', [null], [{}], [{ kind: 'fuel', id: 'jrn@old/fuel#1', units: 10, cost: 9 }]].every((v) => same(receipts(v), [])) &&
      same(receipts([{ kind: 'fuel', id }, { kind: 'fuel', id }]), [{ kind: 'fuel', id, units: 0, cost: 0 }]) &&
      migrate(copy({ ...game(), receipts: [{ kind: 'fuel', id, units: 10, cost: 9 }] })).receipts.length === 0,
    'fuel: damaged readings and receipts are made safe, and those of another trip are dropped',
  )
}
