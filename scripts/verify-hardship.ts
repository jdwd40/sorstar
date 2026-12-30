import { engineSpec } from '../src/services/shipService'
/**
 * Checks for the way back from debt (#56). Run as part of `npm run verify`, or
 * alone: `npx tsx scripts/verify-hardship.ts`.
 */
import { pathToFileURL } from 'node:url'
import { createNewGame, earnedWorth, netWorth } from '../src/services/gameService'
import { advanceDay, buyCommodity, waitDay } from '../src/services/marketService'
import { migrate } from '../src/services/migrate'
import { arrive, depart } from '../src/services/travelService'
import { cheapestWayOut, tankOf } from '../src/services/fuelService'
import { PLANETS } from '../src/data/gameData'
import { travel } from '../src/services/travelService'
import { buyPolicy, quote } from '../src/services/insuranceService'
import { buyUpgrade } from '../src/services/playerService'
import {
  INTEREST_CAP,
  LEAVING_FLOOR,
  MAX_JOBS,
  debtTotal,
  downgrade,
  payDebt,
  quoteCargoSale,
  quoteDowngrade,
  quoteJob,
  quoteLoan,
  quotePayment,
  sellForDebt,
  stranded,
  takeLoan,
  workJob,
} from '../src/services/hardshipService'
import type { Debt, GameState } from '../src/types/game'

type Check = (cond: boolean, label: string) => void

const reload = (s: GameState): GameState => migrate(JSON.parse(JSON.stringify(s)) as GameState)
const loanOf = (s: GameState): Debt => s.debts.find((d) => d.kind === 'loan')!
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
  const promised = { ...laden, contracts: [{ ...laden.contracts[0], commodityId: 'food' as const, quantity: 6, status: 'accepted' as const }] }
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

  // --- Loans -------------------------------------------------------------------
  const start = owing(600)
  const terms = quoteLoan(start)!
  check(terms.principal === 700 && terms.instalment === 117 && terms.totalRepayable > 700 && terms.totalRepayable <= 700 * (1 + INTEREST_CAP), `hardship: a loan is quoted whole (${terms.principal} now, ${terms.totalRepayable} back)`)
  check(!takeLoan(start, terms, 'classic').error && takeLoan({ ...start, debts: [] }, terms, 'classic').error !== undefined, 'hardship: with the switch off, a loan is still there for a bill already owed, and for nothing else')
  const lent = must(takeLoan(start, terms, 'chill'))
  check(
    lent.credits === 100 && lent.debts.length === 1 && lent.debts[0].kind === 'loan' && lent.debts[0].owed === 700 && netWorth(lent) === netWorth(start),
    'hardship: borrowing pays the bill, leaves 100 cr to trade with and changes net worth by nothing',
  )
  check(takeLoan(lent, terms, 'chill').error !== undefined && quoteLoan(lent) === null, 'hardship: one loan at a time, however often it is tapped')

  let repaying: GameState = { ...lent, credits: 2000 }
  repaying = wait(repaying, 29)
  check(repaying.debts[0].owed === 700, 'hardship: nothing falls due before day 30 of the loan')
  repaying = wait(repaying, 1)
  check(repaying.debts[0].owed === 583 && repaying.debts[0].interest === 35, 'hardship: the first instalment pays 117 principal and 35 interest')
  check(reload(repaying).debts[0].owed === 583 && reload(repaying).debts[0].dueDay === 61, 'hardship: a reload keeps the loan and bills nothing again')
  repaying = wait(reload(repaying), 150)
  const loanPaid = repaying.ledger.entries.filter((e) => e.id.includes('/due@')).reduce((sum, e) => sum - e.amount, 0)
  check(debtTotal(repaying) === 0 && loanPaid === terms.totalRepayable, `hardship: paid on time it costs exactly what was quoted (${loanPaid})`)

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

  // --- Company work ------------------------------------------------------------
  const ruined = (owed: number): GameState => {
    const s = owing(owed)
    return { ...s, ship: { ...s.ship, engineCondition: 0 }, stats: { ...s.stats, victory: false } }
  }
  const run = (from: GameState) => {
    let s = from
    let jobs = 0
    let shrinking = true
    const trail: number[] = []
    while (debtTotal(s) > 0 && jobs < 200) {
      const was = debtTotal(s)
      const job = quoteJob(s)!
      s = must(workJob(reload(s), job, 'chill'))
      jobs++
      shrinking &&= debtTotal(s) < was && sound(s)
      trail.push(debtTotal(s))
    }
    return { s, jobs, shrinking, trail }
  }
  for (const owed of [60, 600, 5_000, 1_000_000]) {
    const from = ruined(owed)
    const { s, jobs, shrinking } = run(from)
    check(
      debtTotal(s) === 0 && jobs <= MAX_JOBS && shrinking && s.credits >= LEAVING_FLOOR && !s.stats.victory,
      `hardship: owing ${owed} with nothing, ${jobs} company jobs clear it, each shrinking the debt, and leave ${s.credits} cr`,
    )
    check(
      s.ship.engineCondition === 0 && s.planetId === from.planetId && s.stats.upgradesInvested === 0 && earnedWorth(s) < 10_000,
      'hardship: the pilot’s own ship and port are as they were, and nothing is won',
    )
    const onward = travel(s, s.planetId === 'eden' ? 'ironreach' : 'eden')
    check(!onward.error && !must(buyCommodity(s, 'food', 12)).debts.length, 'hardship: afterwards the pilot can load up and fly')
  }
  const sample = run(ruined(600))
  console.log(`      account after each job, owing 600: ${sample.trail.join(', ')}; ${sample.s.credits} cr in hand`)

  const hired = owing(600)
  const job = quoteJob(hired)!
  const worked = must(workJob(hired, job, 'chill'))
  check(workJob(worked, job, 'chill').error !== undefined, 'hardship: one tap, one job')
  check(!workJob(hired, job, 'classic').error && workJob({ ...hired, debts: [] }, job, 'classic').error !== undefined, 'hardship: with the switch off, company work is still there for a pilot in debt, and for nobody else')
  const failed = must(workJob(hired, job, 'chill', false))
  check(debtTotal(failed) === 600 && failed.credits === hired.credits && failed.day === hired.day + job.days && quoteJob(failed)!.id !== job.id, 'hardship: a failed delivery pays nothing and adds nothing')

  const insured = must(buyPolicy({ ...createNewGame(), credits: 2000 }, quote({ ...createNewGame(), credits: 2000 }, 'beacon', 'third-party', false)!, 'chill'))
  const carried = must(takeLoan({ ...wait(insured, 25), debts: [bill(5_000)], credits: 1500 }, quoteLoan({ ...wait(insured, 25), debts: [bill(5_000)], credits: 1500 })!, 'chill'))
  const promise = { ...carried.contracts[0], status: 'accepted' as const, deadlineDay: carried.day + 1 }
  const away = { ...carried, contracts: [promise], cargo: { ...carried.cargo, food: 3 } }
  const long = quoteJob(away)!
  const back = must(workJob(away, long, 'chill'))
  check(
    back.contracts.some((c) => c.id === promise.id && c.deadlineDay === promise.deadlineDay + long.days) && back.cargo.food === 3,
    'hardship: cargo and accepted deliveries wait, with the deadline moved on',
  )
  check(
    back.ledger.entries.filter((e) => e.kind === 'premium').length === away.ledger.entries.filter((e) => e.kind === 'premium').length &&
      loanOf(back).dueDay === loanOf(away).dueDay! + long.days &&
      loanOf(back).interest === loanOf(away).interest,
    'hardship: no premium or interest falls due while working for the company',
  )

  // A remedy never ends a career: afterwards the pilot can leave, or a job is on offer.
  const canGoOn = (s: GameState): boolean => !stranded(s) || quoteJob(s) !== null
  const dry = (s: GameState): GameState => ({ ...s, ship: { ...s.ship, propulsionUnits: 0, fuelPart: 0 } })
  const paidOut = dry(owing(500, 500))
  const nothing = must(payDebt(paidOut, quotePayment(paidOut, paidOut.debts[0].id)!))
  check(nothing.credits === 0 && stranded(nothing) && quoteJob(nothing) !== null, 'hardship: paying the last credit leaves company work on offer')
  const rescued = must(workJob(nothing, quoteJob(nothing)!, 'classic'))
  check(rescued.credits >= LEAVING_FLOOR && !stranded(rescued) && quoteJob(rescued) === null, 'hardship: one job puts a stuck pilot back, even with the switch off')
  const emptied = dry(owing(70))
  const laid = { ...emptied, cargo: { ...emptied.cargo, food: 10 } }
  const gone = must(sellForDebt(laid, quoteCargoSale(laid, 'food', 10)!))
  check(canGoOn(gone) && (gone.credits > 0 || quoteJob(gone) !== null), 'hardship: selling the last cargo does too')
  const spent = dry({ ...createNewGame(), credits: 0 })
  check(!stranded({ ...spent, cargo: { ...spent.cargo, luxury: 5 } }) && quoteJob({ ...spent, cargo: { ...spent.cargo, luxury: 5 } }) === null, 'hardship: a pilot with cargo to sell is not offered free work')

  const big = must(takeLoan(owing(6_000, 300), quoteLoan(owing(6_000, 300))!, 'chill'))
  check(big.credits === 400 && debtTotal(big) === 6_100 && netWorth(big) === netWorth(owing(6_000, 300)), `hardship: a loan leaves the pilot’s own cash alone (${big.credits} cr, ${debtTotal(big)} owed)`)
  const two = { ...emptied, cargo: { ...emptied.cargo, food: 20 }, debts: [bill(500)] }
  const half = quoteCargoSale(two, 'food', 10)!
  const firstSale = must(sellForDebt(two, half))
  check(sellForDebt(firstSale, half).error !== undefined, 'hardship: one sale quote sells once')
  const huge = run(ruined(100_000)).s
  const again = { ...huge, debts: [bill(900, 'later')] }
  check(quoteJob(again)!.toDebt < 900, 'hardship: an old debt does not set the rate for a new one')

  // Nothing here makes money out of nothing.
  const rich = must(takeLoan(owing(5_000), quoteLoan(owing(5_000))!, 'chill'))
  check(netWorth(rich) === netWorth(owing(5_000)) && !rich.stats.victory, 'hardship: the largest loan is no nearer winning')
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let failures = 0
  verifyHardship((cond, label) => {
    console.log(`${cond ? 'PASS' : 'FAIL'} - ${label}`)
    if (!cond) failures++
  })
  process.exit(failures === 0 ? 0 : 1)
}
