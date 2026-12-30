import { oldJob } from './fixtures/oldJob'
import { engineSpec } from '../src/services/shipService'
/**
 * Checks for the way back from being broke or in debt (#56, #180). Run as part of `npm run verify`, or
 * alone: `npx tsx scripts/verify-hardship.ts`.
 */
import { pathToFileURL } from 'node:url'
import { createNewGame, earnedWorth, netWorth } from '../src/services/gameService'
import { advanceDay, buyCommodity, saleValue, sellCommodity, waitDay } from '../src/services/marketService'
import { migrate } from '../src/services/migrate'
import { arrive, depart } from '../src/services/travelService'
import { cheapestWayOut, tankOf, tripPlan, withTank } from '../src/services/fuelService'
import { COMMODITIES, PLANETS, PLANET_MAP, distanceBetween } from '../src/data/gameData'
import { buyUpgrade, stepOffer } from '../src/services/playerService'
import {
  INTEREST_CAP,
  LENDER_MOST,
  LENDER_PERIOD_DAYS,
  broke,
  debtTotal,
  downgrade,
  payDebt,
  quoteCargoSale,
  quoteDowngrade,
  quoteLender,
  quotePayment,
  sellForDebt,
  smallLoad,
  smallLoads,
  takeLender,
} from '../src/services/hardshipService'
import { outfitOffers } from '../src/services/outfittingService'
import { rigOffer } from '../src/services/shipyardService'
import { tankFor } from '../src/services/toRig'
import { CABS, TRAILERS } from '../src/data/rigs'
import type { CabId, Debt, GameState, TrailerId } from '../src/types/game'

type Check = (cond: boolean, label: string) => void

const reload = (s: GameState): GameState => migrate(JSON.parse(JSON.stringify(s)) as GameState)
const bill = (owed: number, id = 'trip/incident#1'): Debt => ({ id, kind: 'bill', lender: 'Port recovery', owed, day: 1 })
const owing = (owed: number, credits = 0): GameState => ({ ...createNewGame(), credits, debts: [bill(owed)] })
const wait = (s: GameState, days: number): GameState => {
  for (let i = 0; i < days; i++) s = waitDay(s).state
  return s
}
const must = <T extends { state: GameState; error?: string }>(r: T): GameState => {
  if (r.error) throw new Error(r.error)
  return r.state
}
const sound = (s: GameState): boolean =>
  s.credits >= 0 && s.debts.every((d) => d.owed > 0 && Number.isInteger(d.owed)) && Object.values(s.cargo).every((q) => q >= 0)

export function verifyHardship(check: Check): void {
  // --- Selling cargo -----------------------------------------------------------
  const laden = { ...must(buyCommodity(createNewGame(), 'food', 12)), debts: [bill(60)] }
  const offer = quoteCargoSale(laden, 'food', 12)!
  const sold = must(sellForDebt(laden, offer))
  check(
    debtTotal(sold) === 0 && sold.cargo.food === 0 && sold.credits === laden.credits + offer.proceeds - 60 && sound(sold),
    `hardship: selling cargo through the market clears a bill (${offer.proceeds} cr, ${offer.toYou} to you)`,
  )
  check(sellForDebt(sold, offer).error !== undefined && sellForDebt(laden, { ...offer, proceeds: offer.proceeds + 1 }).error !== undefined, 'hardship: a repeated or changed sale is refused')
  const promised = { ...laden, contracts: [oldJob(laden, { quantity: 6 })] }
  check(quoteCargoSale(promised, 'food', 12)!.warnings.length === 1, 'hardship: selling delivery cargo is warned about before it is confirmed')

  // --- Downgrading ----------------------------------------------------------
  const fitted = { ...must(buyUpgrade(must(buyUpgrade({ ...createNewGame(), credits: 5000 }, 'cargo')), 'engine')), credits: 0, debts: [bill(600)] }
  const down = quoteDowngrade(fitted, 'cargo')
  check(down.to === 0 && down.value === 400 && down.before === 20 && down.after === 12, `hardship: a hold gives back half what it cost (${down.value} cr, ${down.before} to ${down.after} bays)`)
  const cut = must(downgrade(fitted, down))
  check(
    cut.ship.cargoLevel === 0 && debtTotal(cut) === 200 && cut.credits === 0 && netWorth(cut) === netWorth(fitted) - 400 && earnedWorth(cut) <= earnedWorth(fitted),
    'hardship: a downgrade pays the bill and leaves the pilot poorer, never richer',
  )
  check(downgrade(cut, down).error !== undefined, 'hardship: the same downgrade cannot be taken twice')
  const full = { ...fitted, cargo: { ...fitted.cargo, food: 15 } }
  check(downgrade(full, quoteDowngrade(full, 'cargo')).error !== undefined, 'hardship: a downgrade that would strand cargo is refused')
  check(downgrade({ ...fitted, debts: [] }, down).error !== undefined, 'hardship: no downgrading for cash when nothing is owed')
  check(debtTotal(must(downgrade(cut, quoteDowngrade(cut, 'engine')))) === 0, 'hardship: cargo and engine between them clear the bill')

  const kite = { ...fitted, ship: { ...fitted.ship, cab: 'kite' as const, trailer: 'long' as const } }
  const quoted = quoteDowngrade(kite, 'engine')
  check(
    quoted.before === engineSpec(kite.ship).fuelPerLy && quoted.after === engineSpec(must(downgrade(kite, quoted)).ship).fuelPerLy,
    `hardship: the fuel quoted is what this cab and trailer get (${quoted.before} to ${quoted.after} a light year)`,
  )
  check(quoteDowngrade({ ...fitted, ship: { ...fitted.ship, engineMake: 'orlov' as const } }, 'engine').refusal !== null, 'hardship: an engine is not stripped from under a maker’s fittings')

  // --- An old Port Bank loan, from before the lender ---------------------------
  const bank: Debt = { id: 'loan/portbank/1#1', kind: 'loan', lender: 'Port Bank', owed: 700, day: 1, principal: 700, rate: 0.05, instalment: 117, dueDay: 31, interest: 0, payments: 0, missed: 0 }
  const lent: GameState = { ...createNewGame(), credits: 100, debts: [bank] }
  let repaying: GameState = { ...lent, credits: 2000 }
  repaying = wait(repaying, 29)
  check(repaying.debts[0].owed === 700, 'hardship: nothing falls due before day 30 of the loan')
  repaying = wait(repaying, 1)
  check(repaying.debts[0].owed === 583 && repaying.debts[0].interest === 35, 'hardship: the first instalment pays 117 principal and 35 interest')
  check(reload(repaying).debts[0].owed === 583 && reload(repaying).debts[0].dueDay === 61, 'hardship: a reload keeps the loan and bills nothing again')
  repaying = wait(reload(repaying), 150)
  const loanPaid = repaying.ledger.entries.filter((e) => e.id.includes('/due@')).reduce((sum, e) => sum - e.amount, 0)
  check(debtTotal(repaying) === 0 && loanPaid === 700 + 35 + 29 + 23 + 17 + 12 + 6, `hardship: paid on time it costs the principal and six lots of interest (${loanPaid})`)

  const early = payDebt(lent, quotePayment(lent, lent.debts[0].id)!)
  check(!early.error && early.state.debts[0].owed === 600 && early.state.credits === 0, 'hardship: paying early takes only what is paid, with no penalty')
  const settled = { ...lent, credits: 5000 }
  const payoff = quotePayment(settled, settled.debts[0].id)!
  const cleared = must(payDebt(settled, payoff))
  check(payoff.amount === 700 && debtTotal(cleared) === 0 && cleared.credits === 4300 && payDebt(cleared, payoff).error !== undefined, 'hardship: early payoff is what is owed today, once')

  const skint = wait({ ...lent, credits: 0 }, 30)
  check(skint.debts[0].missed === 1 && skint.debts[0].owed === 735 && skint.credits === 0 && sound(skint), 'hardship: a missed instalment adds its interest once and takes nothing')
  let years: GameState = skint
  for (let i = 0; i < 2000; i++) years = advanceDay(years)
  check(years.debts[0].owed === 700 + 700 * INTEREST_CAP, `hardship: left unpaid for years a loan stops at ${years.debts[0].owed} cr`)

  // An instalment due on the way in keeps back the fare out of where the ship docks.
  const nearly = wait(lent, 29)
  const stuck: string[] = []
  for (const from of PLANETS) {
    for (const to of PLANETS) {
      if (from.id === to.id) continue
      for (let cash = 100; cash <= 1000; cash += 3) {
        const leaving = depart({ ...nearly, planetId: from.id, credits: cash }, to.id)
        if ('error' in leaving) continue
        const there = arrive(leaving.state, to.id, leaving.days)
        if (there.credits < leaving.state.credits && there.credits < cheapestWayOut(to.id, there.ship, tankOf(there.ship))) stuck.push(`${from.id}>${to.id} ${there.credits}`)
      }
    }
  }
  check(stuck.length === 0, `hardship: an instalment billed in flight keeps the fare out of the port of arrival ${stuck.slice(0, 3).join()}`)

  // --- The lender ----------------------------------------------------------------
  const cabs = Object.keys(CABS) as CabId[]
  const trailers = Object.keys(TRAILERS) as TrailerId[]
  const dry = (s: GameState): GameState => ({ ...s, ship: { ...s.ship, propulsionUnits: 0, fuelPart: 0 } })
  const lenderOf = (s: GameState): Debt | undefined => s.debts.find((d) => d.fromSales)
  const borrow = (s: GameState): GameState => must(takeLender(reload(s), quoteLender(s)!, 'chill'))

  const penniless = dry({ ...createNewGame(), credits: 0 })
  const offered = quoteLender(penniless)!
  const signed = borrow(penniless)
  check(
    signed.credits === offered.amount && lenderOf(signed)!.owed === offered.owed && offered.fee === Math.round(offered.amount * 0.3) && netWorth(signed) === -offered.fee && offered.most === 2 * offered.amount,
    `hardship: a pilot with nothing borrows ${offered.amount} cr, owes ${offered.owed} cr, and can never owe more than ${offered.most} cr for it`,
  )
  check(takeLender(signed, offered, 'chill').error !== undefined && quoteLender(signed) === null && !broke(signed), 'hardship: one tap, one loan, and no more to a pilot who has enough')
  check(takeLender(penniless, offered, 'classic').error !== undefined && !takeLender({ ...penniless, debts: [bill(60)] }, quoteLender({ ...penniless, debts: [bill(60)] })!, 'classic').error, 'hardship: with the switch off, only a pilot in debt may borrow')
  check(quoteLender(createNewGame()) === null && quoteLender({ ...penniless, cargo: { ...penniless.cargo, luxury: 5 } }) === null, 'hardship: a pilot with money, or with cargo to sell, is not lent any')
  let idle = signed
  for (let i = 0; i < 400; i++) idle = advanceDay(idle)
  check(
    lenderOf(wait(signed, LENDER_PERIOD_DAYS - 1))!.owed === offered.owed && lenderOf(wait(signed, LENDER_PERIOD_DAYS))!.owed === Math.round(offered.owed * 1.1) && lenderOf(idle)!.owed === offered.most,
    `hardship: a tenth is added every ${LENDER_PERIOD_DAYS} days, and it stops where the lender said`,
  )
  check(debtTotal(reload(idle)) === debtTotal(idle) && same(reload(reload(idle)), reload(idle)), 'hardship: a reload adds nothing')

  const flush = { ...signed, credits: 50_000 }
  check(
    outfitOffers(flush).every((o) => o.price <= 0 || o.refusal !== null) && rigOffer(flush, { part: 'cab', id: 'kite' }).refusal !== null && buyUpgrade(flush, 'cargo').error !== undefined && stepOffer(flush, 'engine').refusal !== null,
    'hardship: what is lent buys goods, not a better truck',
  )
  const clear = must(payDebt(flush, quotePayment(flush, lenderOf(flush)!.id)!))
  check(debtTotal(clear) === 0 && clear.credits === 50_000 - offered.owed && rigOffer(clear, { part: 'cab', id: 'kite' }).refusal === null, 'hardship: paid off at once for what is owed that day, and the yard opens again')

  // At the ceiling a loan adds nothing to what is owed, so it must not pay off anything else.
  const capped = { ...penniless, debts: [bill(900), { ...lenderOf(signed)!, owed: LENDER_MOST, principal: LENDER_MOST, interest: 0 }] }
  const topped = borrow(capped)
  check(
    lenderOf(topped)!.owed === LENDER_MOST && topped.credits > 0 && payDebt(topped, { debtId: bill(900).id, amount: topped.credits, n: 1 }).error !== undefined &&
      quotePayment(topped, bill(900).id)!.amount === 0 && quoteLender(topped) === null,
    `hardship: a pilot at the ceiling of ${LENDER_MOST} cr is still lent a load, which cannot pay another bill`,
  )

  // Farming the lender without leaving port (#192): borrow, pay it straight back, fill the tank, and buy what the yard will sell.
  let farmed = ''
  let largest = 0
  let looks = 0
  let paying = 0
  let dud = ''
  for (const planet of PLANETS) {
    let s = dry({ ...createNewGame(), planetId: planet.id, credits: 0 })
    for (let day = 0; day < 120; day++) {
      const fresh = dry({ ...s, credits: 0, debts: [], hardship: undefined })
      const first = quoteLender(fresh)
      looks++
      if (first && first.load.profit > 0) paying++
      else if (planet.id !== 'drax' || !first || !(quoteLender({ ...fresh, planetId: first.load.destinationPlanetId })!.load.profit > 0)) dud ||= `${planet.id} day ${s.day}`
      if (!first || first.owed <= first.amount) farmed ||= `${planet.id} day ${s.day}: ${first ? `lends ${first.amount} for ${first.owed}` : 'lends nothing'}`
      for (let n = 0; n < 4; n++) {
        const quoted = quoteLender(s)
        if (quoted) {
          largest = Math.max(largest, quoted.amount)
          s = must(takeLender(s, quoted, 'chill'))
        }
        if (lenderOf(s) && s.credits > 0 && n % 2 === 0) s = must(payDebt(s, quotePayment(s, lenderOf(s)!.id)!))
        for (const o of outfitOffers(s)) if (!o.refusal && o.price > 0) farmed ||= `${planet.id} day ${s.day}: could buy ${o.id}`
      }
      if (!lenderOf(s) || netWorth(s) > 0) farmed ||= `${planet.id} day ${s.day}: worth ${netWorth(s)}, owing ${lenderOf(s)?.owed ?? 0}`
      s = waitDay(s).state
    }
  }
  check(farmed === '' && largest <= 600, `hardship: over 120 days at each port nobody comes out ahead by borrowing: never above nothing, never clear of the lender without trading, at most ${largest} cr at a time ${farmed}`)
  check(dud === '', `hardship: and the load it lends for should pay everywhere but Drax (${paying} of ${looks} looks), where it is a way to a port with one ${dud}`)

  // From sales: half, dearest debt first, and never the next small load.
  const three = { ...must(buyCommodity(createNewGame(), 'food', 12)), credits: 5_000, debts: [bill(30), { ...bank, owed: 20 }, { ...bank, id: 'loan/lender/1#1', fromSales: true, owed: 25 }] }
  const fetched = saleValue(three, 'food', 12)
  const cutOf = sellCommodity(three, 'food', 12)
  check(cutOf.repaid === Math.min(75, Math.floor(fetched / 2)) && lenderOf(cutOf.state) === undefined && cutOf.state.credits === 5_000 + fetched - cutOf.repaid! && cutOf.state.stats.tradingProfit === sellCommodity({ ...three, debts: [] }, 'food', 12).state.stats.tradingProfit, `hardship: half of a sale goes to what is owed, the lender first (${cutOf.repaid} of ${fetched} cr)`)
  const thin = { ...three, credits: 0 }
  check(sellCommodity(thin, 'food', 12).state.credits >= Math.min(fetched, smallLoad(sellCommodity(thin, 'food', 12).state)!.total), 'hardship: but never what the next small load costs')
  check(sellCommodity({ ...three, debts: [] }, 'food', 12).repaid === 0, 'hardship: a pilot who owes nothing keeps it all')

  /** The best small load the pilot can pay for, flown at the autopilot's cruise and sold. */
  const flyLoad = (s: GameState): GameState => {
    const load = smallLoads(s).filter((r) => r.total <= s.credits).reduce((best, r) => (r.profit > best.profit ? r : best))
    let next = must(buyCommodity(s, load.commodityId, load.qty))
    const plan = tripPlan(next, load.destinationPlanetId, 'enough')
    if (plan.refusal) throw new Error(plan.refusal)
    next = { ...next, credits: next.credits - plan.total, ship: withTank(next.ship, plan.arrival) }
    next = arrive(next, load.destinationPlanetId, distanceBetween(PLANET_MAP[s.planetId], PLANET_MAP[load.destinationPlanetId]))
    return sellCommodity(next, load.commodityId, load.qty).state
  }
  const sellAll = (s: GameState): GameState => COMMODITIES.reduce((next, { id }) => (next.cargo[id] > 0 ? sellCommodity(next, id, next.cargo[id]).state : next), s)
  let worst = 0
  let borrowed = 0
  let dead = ''
  let trips = 0
  for (const planet of PLANETS) for (const cab of cabs) for (const trailer of trailers) for (const owed of [0, 900, 20_000]) {
    const from = `${planet.id} ${cab} ${trailer} owing ${owed}`
    let s = dry({ ...createNewGame(), planetId: planet.id, credits: 0, debts: owed ? [bill(owed)] : [] })
    s = { ...s, ship: { ...s.ship, cab, trailer, tankUnits: tankFor(cab, trailer) } }
    let runs = 0
    let loans = 0
    // The lender is what must always be worked off. A bill adds no interest, and goes the same way.
    do {
      if (broke(s)) {
        const quoted = quoteLender(s)
        if (!quoted) { dead = `${from}: nothing lent`; break }
        s = borrow(s)
        loans++
        if (lenderOf(s)!.owed > LENDER_MOST) dead = `${from}: owes ${lenderOf(s)!.owed}`
      }
      s = flyLoad(s)
      runs++
      if (!sound(s)) dead = `${from}: unsound`
    } while (lenderOf(s) && runs < 60 && !dead)
    if (lenderOf(s)) dead ||= `${from}: still owes ${lenderOf(s)!.owed} after ${runs} runs`
    worst = Math.max(worst, runs)
    borrowed = Math.max(borrowed, loans)
    trips += runs
  }
  check(dead === '', `hardship: a pilot with nothing at any planet, in any truck and whatever else is owed, trades the lender off in at most ${worst} small loads and ${borrowed} loans (${trips} flown) ${dead}`)

  // The worst of pilots: loads chosen by the roll of a die, sold wherever they land, every credit paid away.
  let roll = 7
  const die = (n: number): number => (roll = (roll * 48271) % 2147483647) % n
  let stuck2 = ''
  let most = 0
  for (const planet of PLANETS) {
    let s = dry({ ...createNewGame(), planetId: planet.id, credits: 0, debts: [bill(3_000)] })
    for (let i = 0; i < 120 && !stuck2; i++) {
      if (broke(s)) {
        // Selling moves the market, so the cheapest load may cost a little more than when it was quoted: then the lender tops it up.
        let ready = s
        for (let n = 0; n < 3 && broke(ready); n++) ready = sellAll(borrow(ready))
        if (broke(ready)) stuck2 = `${planet.id} at ${ready.planetId}: ${ready.credits} cr after borrowing`
        s = borrow(s)
        most = Math.max(most, lenderOf(s)?.owed ?? 0)
      }
      const good = COMMODITIES[die(COMMODITIES.length)].id
      const bought = buyCommodity(s, good, 1 + die(12))
      if (!bought.error) s = bought.state
      const to = PLANETS.filter((p) => p.id !== s.planetId)[die(PLANETS.length - 1)]
      const plan = tripPlan(s, to.id, 'enough')
      if (plan.refusal) s = waitDay(s).state
      else s = arrive({ ...s, credits: s.credits - plan.total, ship: withTank(s.ship, plan.arrival) }, to.id, distanceBetween(PLANET_MAP[s.planetId], to))
      if (die(3) === 0) s = sellAll(s)
      if (die(4) === 0 && s.debts.length > 0 && s.credits > 0) s = must(payDebt(s, quotePayment(s, (lenderOf(s) ?? s.debts[die(s.debts.length)]).id)!))
      if (!sound(s)) stuck2 = `${planet.id}: unsound`
    }
    if (s.stats.victory || earnedWorth(s) > 5_000) stuck2 ||= `${planet.id}: grew rich on it`
  }
  check(stuck2 === '' && most <= LENDER_MOST, `hardship: nor is there a dead end for a pilot who trades at random and pays away the last credit (most ever owed to the lender ${most} cr) ${stuck2}`)

  // Company work is gone. A save from the middle of it is in port with its own truck and its debt.
  const hired = reload({ ...fitted, version: 8, hardship: { jobs: 4, loans: 1, working: true, signedOn: 900 } as never })
  check(
    same(hired.hardship, { loans: 1 }) && debtTotal(hired) === 600 && same(hired.ship, fitted.ship) && hired.planetId === fitted.planetId && !travelRefused(hired),
    'hardship: a save from the middle of company work comes out with its own truck and its debt',
  )

  const emptied = dry(owing(70))
  const two = { ...emptied, cargo: { ...emptied.cargo, food: 20 }, debts: [bill(500)] }
  const half = quoteCargoSale(two, 'food', 10)!
  const firstSale = must(sellForDebt(two, half))
  check(debtTotal(firstSale) === 500 - half.toDebt && firstSale.credits === half.toYou && sellForDebt(firstSale, half).error !== undefined, 'hardship: one sale quote sells once, and all of it goes where it said')
}

/** Whether the pilot could not go on from here, by trade or by the lender. */
const travelRefused = (s: GameState): boolean => broke(s) && quoteLender(s) === null
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let failures = 0
  verifyHardship((cond, label) => {
    console.log(`${cond ? 'PASS' : 'FAIL'} - ${label}`)
    if (!cond) failures++
  })
  process.exit(failures === 0 ? 0 : 1)
}
