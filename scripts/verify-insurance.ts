/**
 * Checks for insurance (#55): quotes, premiums, lapses and claims. Run as part
 * of `npm run verify`, or alone: `npx tsx scripts/verify-insurance.ts`.
 *
 * The incidents and their statements are made up: nothing crashes yet.
 */
import { pathToFileURL } from 'node:url'
import { createNewGame, earnedWorth } from '../src/services/gameService'
import { advanceDay, buyCommodity, sellCommodity, waitDay } from '../src/services/marketService'
import { bookJourney } from '../src/services/journeyService'
import { crossGate, quoteGate } from '../src/services/gateService'
import { acceptContract, activeContracts, availableContracts, deliverContract } from '../src/services/contractService'
import { arrive, depart } from '../src/services/travelService'
import { ledgerId, settle } from '../src/services/ledgerService'
import { migrate } from '../src/services/migrate'
import {
  INSURERS,
  billBeforeLeaving,
  billPremiums,
  buyPolicy,
  cancelPolicy,
  claimFor,
  claimSummary,
  fareOut,
  policyInForce,
  premiumOwed,
  quote,
  recordClaim,
} from '../src/services/insuranceService'
import { PLANETS } from '../src/data/gameData'
import { cheapestWayOut, tankOf } from '../src/services/fuelService'
import type { GameState } from '../src/types/game'
import type { Cover, Fault, Incident, IncidentStatement } from '../src/types/incident'

type Check = (cond: boolean, label: string) => void

const reload = (s: GameState): GameState => migrate(JSON.parse(JSON.stringify(s)) as GameState)
const rich = (credits = 5_000): GameState => ({ ...createNewGame(), credits })
const wait = (s: GameState, days: number): GameState => {
  for (let i = 0; i < days; i++) s = waitDay(s).state
  return s
}
const premiums = (s: GameState) => s.ledger.entries.filter((e) => e.kind === 'premium')

function buy(s: GameState, insurerId = 'beacon', cover: Cover = 'comprehensive', cargo = false): GameState {
  const bought = buyPolicy(s, quote(s, insurerId, cover, cargo)!, 'chill')
  if (bought.error) throw new Error(bought.error)
  return bought.state
}

const incidentFor = (s: GameState, fault: Fault = 'player', n = 1): Incident => ({
  id: ledgerId.incident(`trip-${s.day}`, n),
  tripId: `trip-${s.day}`,
  day: s.day,
  kind: 'rear',
  fault,
  reason: 'fixture',
  evidence: null,
  energy: 0.5,
  routeId: 'eden>ironreach',
  distance: 1000,
  level: 0,
  otherVehicle: { class: 'freighter', name: 'Ore 7' },
  policyId: policyInForce(s)?.id ?? null,
  offenceId: null,
})

/** One collision: tow 60, own repairs 200, the other ship 300, cargo 150, a fine 25. */
const COLLISION: IncidentStatement = {
  recovery: 60,
  ownRepairs: 200,
  thirdParty: 300,
  cargoLoss: 150,
  cargoUnits: { food: 10 },
  fines: 25,
  port: 'eden',
  day: 1,
}

export function verifyInsurance(check: Check): void {
  const calm = wait(rich(), 65)
  check(
    premiums(calm).length === 0 && calm.insurance === undefined,
    'insurance: a career without a policy is never billed and keeps no insurance record',
  )
  const offered = quote(rich(), 'beacon', 'third-party', false)!
  check(buyPolicy(rich(), offered, 'classic').error !== undefined, 'insurance: not sold under the classic rules')
  check(
    buyPolicy(rich(), { ...offered, premium: offered.premium - 1 }, 'chill').error !== undefined,
    'insurance: a changed or stale quote is refused',
  )
  check(
    INSURERS.length >= 2 && INSURERS[0].comprehensive.premium < INSURERS[1].comprehensive.premium && INSURERS[0].comprehensive.excess > INSURERS[1].comprehensive.excess,
    'insurance: two insurers trade premium against excess',
  )

  // --- One collision, four ways --------------------------------------------
  const claim = (s: GameState, fault: Fault = 'player', statement = COLLISION) => claimFor(s, incidentFor(s, fault), statement)
  const uninsured = claim(rich())
  check(uninsured.payout === 0 && uninsured.remaining === 585 && uninsured.reimbursement === 0, `insurance: uninsured pays all of it (${uninsured.remaining})`)
  const third = claim(buy(rich(), 'beacon', 'third-party'))
  check(third.payout === 240 && third.excess === 60 && third.remaining === 345, `insurance: third-party meets only the other ship, less excess (${third.payout}/${third.remaining})`)
  const full = claim(buy(rich(), 'beacon', 'comprehensive'))
  check(full.payout === 480 && full.remaining === 105 && full.lines.cargoLoss.covered === 0, `insurance: comprehensive adds repairs and recovery, not cargo (${full.payout}/${full.remaining})`)
  const loaded = claim(buy(rich(), 'beacon', 'comprehensive', true))
  check(loaded.payout === 630 && loaded.reimbursement === 150 && loaded.remaining === 105, `insurance: cargo cover pays the goods back (${loaded.reimbursement})`)
  check([third, full, loaded].every((s) => s.lines.fines.covered === 0 && s.lines.fines.byOther === 0), 'insurance: the fine is never covered')

  const small: IncidentStatement = { ...COLLISION, recovery: 10, ownRepairs: 20, thirdParty: 15, cargoLoss: 0, fines: 0 }
  const below = claim(buy(rich()), 'player', small)
  check(below.payout === 0 && below.excess === 45 && below.remaining === 45, 'insurance: a claim below the excess pays nothing')
  const big: IncidentStatement = { ...COLLISION, recovery: 100, ownRepairs: 900, thirdParty: 1000, cargoLoss: 900, fines: 0 }
  const capped = claim(buy(rich(), 'beacon', 'comprehensive', true), 'player', big)
  check(
    capped.lines.ownRepairs.covered + capped.lines.recovery.covered === 500 && capped.payout === 600 + 500 + 300 - 80 && capped.remaining === 2000 - 600 - 500 + 80,
    `insurance: each limit caps its part (${capped.payout}, you pay ${capped.remaining})`,
  )
  const innocent = claim(buy(rich()), 'npc')
  check(
    innocent.payout === 0 && innocent.otherPayout === 410 && innocent.excess === 0 && innocent.remaining === 25 && innocent.lines.thirdParty.gross === 0,
    'insurance: not at fault, the other side pays and only your own fine is left',
  )
  check(claim(rich(), 'npc').otherPayout === 410, 'insurance: not at fault, an uninsured pilot is paid too')
  const unclear = claim(buy(rich()), 'unresolved')
  check(unclear.lines.thirdParty.gross === 0 && unclear.otherPayout === 0 && unclear.payout === 180, 'insurance: unresolved, nobody pays the other side and your own cover answers')

  const insured = buy(rich())
  const moved = claim({ ...insured, ship: { ...insured.ship, className: 'Other hull' } })
  check(
    moved.lines.ownRepairs.covered === 0 && moved.lines.recovery.covered === 0 && moved.payout === 220,
    'insurance: on a cab or trailer that was not quoted, only the other ship is covered',
  )

  // Never more than the loss, whatever the figures.
  let sound = true
  let x = 7
  const roll = (n: number) => (x = (x * 48271) % 2147483647) % n
  const holders = [rich(), buy(rich(), 'beacon', 'third-party', true), buy(rich(), 'aegis', 'comprehensive', true)]
  for (let i = 0; i < 2000; i++) {
    const statement = { ...COLLISION, recovery: roll(300), ownRepairs: roll(3000), thirdParty: roll(3000), cargoLoss: roll(2000), fines: roll(50) }
    const s = claim(holders[i % 3], (['player', 'npc', 'unresolved'] as const)[roll(3)], statement)
    for (const line of Object.values(s.lines)) sound &&= line.covered >= 0 && line.covered + line.byOther <= line.gross
    const gross = Object.values(s.lines).reduce((t, l) => t + l.gross, 0)
    sound &&= s.remaining >= 0 && s.payout + s.otherPayout + s.remaining <= gross + 0 && s.reimbursement <= s.lines.cargoLoss.gross
    sound &&= s.payout + s.otherPayout + s.remaining + (s.lines.cargoLoss.gross - s.reimbursement) === gross
  }
  check(sound, 'insurance: over 2000 made-up claims every credit of loss is met once, and never more')

  // --- Days 29, 30 and 31, and several periods ----------------------------
  const start = buy(rich())
  const first = policyInForce(start)!
  check(first.startDay === 1 && first.paidThrough === 31 && premiums(start).length === 1, 'insurance: the first period is paid on purchase')
  const d29 = wait(start, 29)
  const d30 = wait(d29, 1)
  const d31 = wait(d30, 1)
  check(
    premiums(d29).length === 1 && premiums(d30).length === 2 && premiums(d31).length === 2 && policyInForce(d31)!.paidThrough === 61,
    'insurance: nothing falls due on day 29, one premium on day 30, none on day 31',
  )
  check(billPremiums(d30) === d30 && premiums(reload(d30)).length === 2 && premiums(billPremiums(reload(d30))).length === 2, 'insurance: billing again, or after a reload, charges nothing')
  const year = wait(start, 95)
  check(premiums(year).length === 4 && policyInForce(year)!.paidThrough === 121, 'insurance: 95 days bill three renewals, each once')
  let jumped = start
  for (let i = 0; i < 95; i++) jumped = advanceDay(jumped)
  check(premiums(jumped).map((e) => e.id).join() === premiums(year).map((e) => e.id).join(), 'insurance: days moved by flights bill the same periods as days waited')
  const due = { ...wait(start, 29) }
  const departed = depart(due, 'ironreach')
  if ('error' in departed) throw new Error(departed.error)
  check(premiums(arrive(departed.state, 'ironreach', departed.days)).length === 2, 'insurance: a flight that crosses the payment day bills it once')

  // --- Discount, loading and a claim near renewal --------------------------
  check(year.insurance!.noClaims === 3, 'insurance: claim-free periods earn up to three steps of discount')
  check(premiums(year)[1].amount > premiums(year)[0].amount, 'insurance: the discount shows in the next bill')
  const near = wait(wait(start, 30), 29)
  const incident = incidentFor(near)
  const settlement = claimFor(near, incident, { ...COLLISION, day: near.day })
  const claimed = recordClaim(near, settlement)
  check(
    policyInForce(claimed)!.premium === policyInForce(near)!.premium && premiums(claimed).length === premiums(near).length && claimed.insurance!.noClaims === 0,
    'insurance: a claim the day before renewal changes nothing already billed',
  )
  const renewed = wait(claimed, 1)
  const clean = wait(near, 1)
  check(
    policyInForce(renewed)!.premium > policyInForce(clean)!.premium && renewed.insurance!.noClaims === 0,
    `insurance: the next renewal is dearer after an at-fault claim (${policyInForce(renewed)!.premium} against ${policyInForce(clean)!.premium})`,
  )
  const late = claimFor(reload(renewed), incident, { ...COLLISION, day: near.day })
  check(JSON.stringify(late) === JSON.stringify(settlement), 'insurance: after a renewal and a reload the same incident settles the same way')
  check(recordClaim(claimed, settlement) === claimed, 'insurance: one claim to an incident, however often it is recorded')
  const blameless = recordClaim(near, claimFor(near, incidentFor(near, 'npc'), COLLISION))
  check(blameless.insurance!.noClaims === near.insurance!.noClaims && blameless.insurance!.faultDays.length === 0, 'insurance: an innocent pilot is not penalised')
  check(
    quote({ ...claimed, ship: { ...claimed.ship, className: 'Other hull' } }, 'beacon', 'comprehensive', false)!.recentFaults === 1,
    'insurance: changing ships does not wipe the history',
  )
  check(claimed.log[0].text.includes(`you pay ${settlement.remaining} cr`), 'insurance: the flight log carries the statement totals')

  // The money, as recovery settles it: one payment, never trading profit or progress.
  const hauling = buyCommodity(buy(rich(), 'aegis', 'comprehensive', true), 'food', 10).state
  const c = claimFor(hauling, incidentFor(hauling), COLLISION)
  const pay = (s: GameState) => settle(s, { id: c.id, kind: 'claim', amount: c.reimbursement - c.remaining, text: 'fixture' }, (paid) => recordClaim(paid, c))
  const once = pay(hauling)
  const twice = pay(once.state)
  check(once.applied && !twice.applied && once.state.credits === hauling.credits + c.reimbursement - c.remaining, 'insurance: a claim is paid once')
  const without = buyCommodity(rich(), 'food', 10).state
  check(
    once.state.stats.tradingProfit === hauling.stats.tradingProfit && earnedWorth(once.state) <= earnedWorth(without),
    'insurance: a payout is not trading profit, and never puts a pilot ahead of one who was not insured',
  )

  // --- Cancelling, hulls and money that is not there -----------------------
  const cancelled = cancelPolicy(start).state
  check(
    policyInForce(cancelled, 30) !== null && premiums(wait(cancelled, 40)).length === 1 && policyInForce(wait(cancelled, 30)) === null,
    'insurance: cancelled cover runs to the payment day and is not billed again',
  )
  const hull = wait({ ...start, ship: { ...start.ship, className: 'Other hull' } }, 30)
  check(policyInForce(hull) === null && premiums(hull).length === 1 && hull.insurance!.policies[0].ended === 'requote', 'insurance: a changed cab or trailer ends the cover at renewal and asks for a new quote')
  // --- A premium that cannot be paid (#145) --------------------------------
  const texts = (g: GameState) => g.log.map((l) => l.text).join(' | ')
  const broke = wait({ ...start, credits: 40 }, 30)
  check(
    broke.credits >= 0 && premiums(broke).length === 1 && broke.debts.length === 0 && policyInForce(broke)?.renews === true && /premium due/.test(texts(broke)),
    'insurance: in port, a premium that cannot be paid is asked for and the cover holds, with no debt',
  )
  const sat = wait(broke, 12)
  check(
    texts(sat).split('premium due').length === 2 && billPremiums(broke) === broke && texts(reload(wait(reload(broke), 1))).split('premium due').length === 2,
    'insurance: the pilot is told once, however long the ship sits or however often the save is read',
  )
  const unpaid = billBeforeLeaving(broke)
  check(
    unpaid.credits === broke.credits && premiums(unpaid).length === 1 && unpaid.debts.length === 0 && unpaid.insurance!.policies[0].ended === 'lapsed' &&
      /lapsed: \d+ cr was due and was not paid before leaving port/.test(unpaid.log[0].text) && policyInForce(unpaid) === null,
    'insurance: still unpaid when the ship leaves, the policy lapses and says so, with no debt',
  )
  check(claimFor(unpaid, { ...incidentFor(unpaid), policyId: unpaid.insurance!.policies[0].id }, COLLISION).payout === 0, 'insurance: nothing is paid for an incident after the lapse')
  const raised = billBeforeLeaving({ ...broke, credits: 2_000 })
  check(
    premiums(raised).length === 2 && -premiums(raised)[1].amount === premiumOwed(broke)!.premium && premiumOwed(start) === null && policyInForce(raised)!.paidThrough === 61 && !raised.insurance!.policies[0].ended && billBeforeLeaving(raised) === raised,
    'insurance: money raised in port pays the premium on leaving, once, at the price shown as owed',
  )
  const twoOwed = billBeforeLeaving({ ...wait(broke, 40), credits: 2_000 })
  check(premiums(twoOwed).length === 3 && policyInForce(twoOwed)!.paidThrough === 91, 'insurance: sitting in port earns no free cover: every period that fell due is asked for')
  const fare = { ...wait(start, 29), credits: 1 + quote(wait(start, 29), 'beacon', 'comprehensive', false)!.premium }
  const kept = billBeforeLeaving(wait(fare, 1))
  check(kept.insurance!.policies[0].ended === 'lapsed' && kept.credits === wait(fare, 1).credits && kept.credits > 0, 'insurance: a premium never takes the fare out of port')

  // The trader of #117: cover bought once, every credit in the hold when the payment day passes in flight.
  const loadedUp = (() => {
    let g = { ...wait(start, 28), planetId: 'eden' }
    const fuelKept = fareOut(g, 'eden') + 60
    for (const id of ['electronics', 'medicine', 'luxury', 'crystals', 'metals'] as const) {
      for (let n = 40; n > 0; n--) {
        const bought = buyCommodity(g, id, n)
        if (!bought.error && bought.state.credits >= fuelKept) {
          g = bought.state
          break
        }
      }
    }
    return g
  })()
  const leg = bookJourney(loadedUp, 'ironreach', 0, 'chill')
  if (leg.error) throw new Error(leg.error)
  // Every credit is in the hold.
  const inFlight = { ...leg.state, credits: 20 }
  check(inFlight.day < first.paidThrough && policyInForce(inFlight) !== null, 'insurance: fixture: the flight leaves before the payment day, covered')
  const docked = arrive({ ...inFlight, journey: null, voyage: null }, 'ironreach', inFlight.journey!.gameDays + 3)
  const owed = premiumOwed(docked)
  check(
    docked.day >= first.paidThrough && owed !== null && owed.premium > docked.credits - fareOut(docked, 'ironreach') && premiums(docked).length === 1 &&
      policyInForce(docked)?.id === first.id && /premium due/.test(texts(docked)) && !/lapsed/.test(texts(docked)),
    `insurance: a premium that fell due in flight, with the money in the hold, does not lapse on docking (${docked.credits} cr in hand)`,
  )
  let sold = docked
  for (const id of Object.keys(docked.cargo) as (keyof GameState['cargo'])[]) {
    const qty = sold.cargo[id] ?? 0
    if (qty > 0) sold = sellCommodity(sold, id, qty).state
  }
  check(
    premiums(sold).length === 2 && premiumOwed(sold) === null && policyInForce(sold)!.paidThrough === first.paidThrough + 30 && !/lapsed/.test(texts(sold)),
    `insurance: the premium is taken out of the sale, and the cover carries on (${sold.credits} cr after it)`,
  )
  // The next load cannot spend it: it is gone before the hold is filled again.
  let reloaded = sold
  for (const id of ['metals', 'food', 'water'] as const) {
    for (let n = 60; n > 0; n--) {
      const bought = buyCommodity(reloaded, id, n)
      if (!bought.error && bought.state.credits >= fareOut(bought.state, 'ironreach') + 60) {
        reloaded = bought.state
        break
      }
    }
  }
  const onward = bookJourney(reloaded, 'eden', 0, 'chill')
  check(
    !onward.error && reloaded.credits < sold.credits && premiums(onward.state).length === 2 && policyInForce(onward.state) !== null,
    `insurance: the trader who puts every credit back in the hold leaves still covered (${reloaded.credits} cr in hand)`,
  )
  const late0 = bookJourney({ ...docked, credits: 3_000 }, 'eden', 0, 'chill')
  const order = late0.state.ledger.entries.map((e) => e.kind)
  check(!late0.error && premiums(late0.state).length === 2 && order.lastIndexOf('premium') < order.lastIndexOf('travel'), 'insurance: a premium still owed at departure is taken before the fuel for the next leg')
  const unsold = bookJourney(docked, 'eden', 0, 'chill')
  check(
    unsold.error !== undefined || (policyInForce(unsold.state) === null && /lapsed/.test(texts(unsold.state))),
    'insurance: leaving without selling or paying lapses the cover',
  )
  const refused = bookJourney({ ...raised, credits: 0, ship: { ...raised.ship, propulsionUnits: 0 } }, 'ironreach', 0, 'chill')
  const shownBroke = { ...broke, credits: 0, ship: { ...broke.ship, propulsionUnits: 0 } }
  check(refused.error !== undefined && bookJourney(shownBroke, 'ironreach', 0, 'chill').state === shownBroke, 'insurance: a departure that is refused changes nothing, the cover included')

  // Paid on docking when the money is there: the delivery is paid first.
  const cash = arrive({ ...inFlight, journey: null, voyage: null, credits: 3_000 }, 'ironreach', inFlight.journey!.gameDays + 3)
  check(premiums(cash).length === 2 && premiumOwed(cash) === null && !/premium due/.test(texts(cash)), 'insurance: a premium that fell due in flight is taken on docking when it can be')
  // A delivery is handed over by the pilot, in port: its fee counts before the ship leaves.
  const job = availableContracts(rich()).find((c) => c.reward > 150 && c.reward < 400)
  if (!job) throw new Error('fixture: no small contract on offer')
  const dueSoon = (g: GameState): GameState => ({ ...g, insurance: { ...g.insurance!, policies: g.insurance!.policies.map((p) => ({ ...p, paidThrough: 2 })) } })
  const taken = acceptContract(dueSoon(start), job.id).state
  const thin = fareOut(taken, job.destinationPlanetId) + 10
  const hauler = { ...taken, cargo: { ...taken.cargo, [job.commodityId]: job.quantity }, credits: thin }
  const paidIn = arrive(hauler, job.destinationPlanetId, 2)
  const handed = deliverContract(paidIn, job.id).state
  const left = billBeforeLeaving(handed)
  check(
    activeContracts(paidIn).length === 1 && premiums(paidIn).length === 1 && /premium due/.test(texts(paidIn)) && policyInForce(paidIn) !== null &&
      activeContracts(handed).length === 0 && premiums(handed).length === 2 && left === handed && !left.insurance!.policies[0].ended,
    `insurance: a delivery handed over in port pays the premium that fell due on the way (${job.reward} cr fee, ${thin} cr in hand)`,
  )

  // Cancelling does not dodge a period that has begun.
  const dodge = cancelPolicy({ ...broke, credits: 2_000 }).state
  check(premiums(dodge).length === 2 && dodge.insurance!.policies[0].ended === 'cancelled' && policyInForce(dodge, 60) !== null && policyInForce(dodge, 61) === null, 'insurance: cancelling with a premium owed pays it first')
  const bare0 = cancelPolicy(broke).state
  check(premiums(bare0).length === 1 && policyInForce(bare0) === null && /Cover has ended/.test(bare0.log[0].text), 'insurance: cancelling with a premium owed and no money ends the cover at once')
  const gateFrom = { ...broke, credits: 5_000 }
  const viaGate = PLANETS.map((to) => ({ to, q: quoteGate(gateFrom, to.id) })).find((x) => x.q && !x.q.refusal)
  if (viaGate) {
    const crossed = crossGate(gateFrom, viaGate.to.id, viaGate.q!.id)
    check(!crossed.error && premiums(crossed.state).length === 2, 'insurance: a hypergate is leaving port too: the premium owed is taken first')
  }
  const oldLapse = reload({ ...unpaid, insurance: { ...unpaid.insurance!, policies: unpaid.insurance!.policies.map((p) => ({ ...p, noticed: undefined })) } })
  check(policyInForce(wait(oldLapse, 3)) === null && premiums(wait(oldLapse, 3)).length === 1, 'insurance: a policy that lapsed under the old rule stays lapsed')
  check(buyPolicy(rich(30), quote(rich(30), 'beacon', 'comprehensive', false)!, 'chill').error !== undefined, 'insurance: cover that cannot be paid for is not sold')
  const switched = buy(cancelPolicy(start).state, 'aegis')
  check(policyInForce(switched)!.insurerId === 'aegis' && switched.insurance!.policies.length === 2 && premiums(switched).length === 2, 'insurance: a new policy replaces the old one')
  const again = buy(cancelPolicy(switched).state, 'aegis')
  check(new Set(again.insurance!.policies.map((p) => p.id)).size === 3 && premiums(again).length === 3, 'insurance: buying the same cover again the same day is a new policy, paid for')

  // A premium due on the way in keeps back the fare out of where the ship docks.
  const due29 = wait(start, 29)
  const price = quote(due29, 'beacon', 'comprehensive', false)!.premium
  const stuck: string[] = []
  let flights = 0
  for (const from of PLANETS) {
    for (const to of PLANETS) {
      if (from.id === to.id) continue
      for (let spareCash = 0; spareCash <= 900; spareCash += 3) {
        const leaving = depart({ ...due29, planetId: from.id, credits: price + spareCash }, to.id)
        if ('error' in leaving) continue
        const before = leaving.state.credits
        const there = arrive(leaving.state, to.id, leaving.days)
        flights++
        if (there.credits < before && there.credits < fareOut(there, to.id)) stuck.push(`${from.id}>${to.id} ${there.credits}`)
      }
    }
  }
  check(flights > 0 && stuck.length === 0, `insurance: a premium billed in flight keeps the fare out of the port of arrival (${flights} flights) ${stuck.slice(0, 3).join()}`)

  // Waiting, on a tank nearly dry and metered prices.
  const short: string[] = []
  for (const port of PLANETS) {
    for (let cash = price; cash <= price + 90; cash += 2) {
      const at = { ...due29, planetId: port.id, credits: cash, ship: { ...due29.ship, propulsionUnits: 0, fuelPart: 0 } }
      const next = wait(at, 1)
      if (premiums(next).length === 2 && next.credits < cheapestWayOut(port.id, next.ship, tankOf(next.ship))) short.push(`${port.id} ${cash}>${next.credits}`)
    }
  }
  check(short.length === 0, `insurance: a premium billed while waiting keeps the metered fare out ${short.slice(0, 3).join()}`)

  const bare = claimSummary(claimFor(rich(), incidentFor(rich()), COLLISION))
  check(bare.includes('cargo loss not covered 150 cr'), 'insurance: the statement names the cargo loss nobody covers')

  // --- Saves ----------------------------------------------------------------
  check(JSON.stringify(reload(claimed).insurance) === JSON.stringify(claimed.insurance), 'insurance: policies and claims survive a reload unchanged')
  const later = reload({ ...claimed, insurance: { ...claimed.insurance!, extra: 1 } as never })
  check((later.insurance as unknown as { extra: number }).extra === 1, 'insurance: a field from a later build is kept')
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let failures = 0
  verifyInsurance((cond, label) => {
    console.log(`${cond ? 'PASS' : 'FAIL'} - ${label}`)
    if (!cond) failures++
  })
  process.exit(failures === 0 ? 0 : 1)
}
