/**
 * Checks for the cab and trailer yard (#43, #177). Run as part of `npm run verify`,
 * or alone: `npx tsx scripts/verify-shipyard.ts`.
 */
import { oldJob } from './fixtures/oldJob'
import { pathToFileURL } from 'node:url'
import { CABS, TRAILERS } from '../src/data/rigs'
import { createNewGame, earnedWorth, netWorth } from '../src/services/gameService'
import { buyCommodity, cargoUsed } from '../src/services/marketService'
import { migrate } from '../src/services/migrate'
import { exchangeRig, rigOffer, type RigChoice } from '../src/services/shipyardService'
import { confirmOutfit, outfitOffers } from '../src/services/outfittingService'
import { MAX_STEP, capacityAt, engineSpec, holdCapacity, nextStep, withStep } from '../src/services/shipService'
import { emptyMass } from '../src/services/massService'
import { tankCapacity, tankOf, tripPlan, withTank } from '../src/services/fuelService'
import { travel } from '../src/services/travelService'
import { HULLS } from '../src/components/hangar/hulls'
import { LARGEST_HULL } from '../src/flight/road'
import type { CabId, GameState, TrailerId } from '../src/types/game'

type Check = (cond: boolean, label: string) => void

const cab = (id: CabId): RigChoice => ({ part: 'cab', id })
const trailer = (id: TrailerId): RigChoice => ({ part: 'trailer', id })
const reload = (s: GameState): GameState => migrate(JSON.parse(JSON.stringify(s)) as GameState)
const rich = (credits = 200_000): GameState => ({ ...createNewGame(), credits })
const trade = (s: GameState, choice: RigChoice): GameState => {
  const done = exchangeRig(s, rigOffer(s, choice), 'chill')
  if (done.error) throw new Error(`${choice.id}: ${done.error}`)
  return done.state
}

export function verifyShipyard(check: Check): void {
  for (const { id, hold } of Object.values(TRAILERS)) {
    let sold = true
    for (let s = 0; s < MAX_STEP; s = nextStep('cargo', s, hold)) {
      sold &&= Math.floor(capacityAt(nextStep('cargo', s, hold)) * hold) > Math.floor(capacityAt(s) * hold)
    }
    check(sold, `shipyard: every hold step sold for the ${id} adds a bay`)
  }
  check(
    Object.values(HULLS).every(({ size: [w, h, l] }) => w <= 20 && l <= 40 && w <= LARGEST_HULL.width && h <= LARGEST_HULL.height && l <= LARGEST_HULL.length),
    'shipyard: every hull fits the largest the roads allow, and the 40 by 20 m that traffic and docking assume',
  )

  // A fitted starter, given a longer trailer and then a stronger cab.
  let built = rich()
  built = { ...built, ship: withStep(withStep(built.ship, 'engine', 20), 'cargo', 20), stats: { ...built.stats, upgradesInvested: 5000 } }
  built = confirmOutfit(built, outfitOffers(built).find((o) => o.id === 'shield-1')!, 'chill').state
  built = buyCommodity(built, 'food', 20).state
  const quote = rigOffer(built, trailer('double'))
  const longer = trade(built, trailer('double'))
  check(longer.credits === built.credits - quote.cashDue && quote.cashDue === 32_000 - 2_500, `shipyard: the price is charged as quoted (${quote.cashDue})`)
  check(
    holdCapacity(longer.ship) === 2 * holdCapacity(built.ship) && tankCapacity(longer.ship) === 80 && tankOf(longer.ship) === tankOf(built.ship) && longer.ship.cab === 'hopper',
    'shipyard: a double has twice the hold and a tank of its own; cab and fuel stay as they were',
  )
  const both = trade(longer, cab('atlas'))
  check(
    both.ship.shielding === 1 && both.ship.engineStep === 20 && both.ship.cargoStep === 20 && cargoUsed(both) === 20 && holdCapacity(both.ship) === holdCapacity(longer.ship),
    'shipyard: steps, fittings and cargo go across with a new cab',
  )
  check(
    engineSpec(both.ship).acceleration < engineSpec(built.ship).acceleration && emptyMass(both.ship) > emptyMass(built.ship) && tripPlan(both, 'ironreach').need > tripPlan(built, 'ironreach').need,
    'shipyard: an Atlas and a double are heavier, slower off the mark and thirstier',
  )
  check(JSON.stringify(reload(both).ship) === JSON.stringify(both.ship), 'shipyard: the pair survives a reload')
  check(!travel(reload(both), 'ironreach').error, 'shipyard: and flies')
  check(exchangeRig(longer, quote, 'chill').error !== undefined, 'shipyard: a second tap changes nothing')
  check(exchangeRig(built, quote, 'classic').error !== undefined, 'shipyard: closed under the classic rules')
  check(rigOffer(built, cab('hopper')).refusal !== null && rigOffer(built, trailer('box')).refusal !== null, 'shipyard: what you have already is not sold to you again')
  check(rigOffer(rich(100), cab('kite')).refusal !== null && exchangeRig(rich(100), rigOffer(rich(100), cab('kite')), 'chill').error !== undefined, 'shipyard: an unaffordable exchange is refused')

  const laden = { ...longer, cargo: { ...longer.cargo, food: 50 } }
  check(rigOffer(laden, trailer('box')).refusal !== null && exchangeRig(laden, rigOffer(laden, trailer('box')), 'chill').error !== undefined, 'shipyard: a trailer too small for the cargo is refused, and nothing changes')
  check(rigOffer(laden, cab('kite')).refusal === null, 'shipyard: a new cab never minds what is in the trailer')
  const promised = { ...trade(rich(), trailer('double')), contracts: [oldJob(rich(), { quantity: 20 })] }
  check(rigOffer(promised, trailer('box')).refusal !== null, 'shipyard: a delivery the new trailer cannot take stops the sale')

  // Fuel the smaller tank cannot take is bought back, and said.
  const full = { ...longer, ship: withTank(longer.ship, 80) }
  const small = rigOffer(full, trailer('box'))
  check(small.buyBack.length === 1 && small.buyBack[0].value === 10 && tankOf(trade(full, trailer('box')).ship) === 60, 'shipyard: fuel over the smaller tank is bought back, listed')

  // Financed: debts, loans and history stay.
  const owing = { ...rich(), debts: [{ id: 'loan', kind: 'loan' as const, lender: 'Port Bank', owed: 700, day: 1 }] }
  check(JSON.stringify(trade(owing, cab('kite')).debts) === JSON.stringify(owing.debts) && netWorth(trade(owing, cab('kite'))) <= netWorth(owing), 'shipyard: a loan goes with the pilot')

  // Round and round, from the starters and from a converted ship: never richer, never worth more.
  const v8 = createNewGame()
  const old = migrate({ ...v8, version: 8, credits: 500_000, ship: { ...v8.ship, cab: undefined, trailer: undefined, hull: 'atlas', hullPaid: 39_000, tankUnits: 120 }, stats: { ...v8.stats, upgradesInvested: 39_000 } })
  let gained = ''
  for (const first of [rich(500_000), old]) {
    let s = first
    const choices = [cab('kite'), trailer('double'), cab('hopper'), trailer('long'), cab('meridian'), trailer('box'), cab('atlas'), cab('hopper'), trailer('double'), trailer('box')]
    for (let i = 0; i < 60; i++) {
      const choice = choices[i % choices.length]
      if (rigOffer(s, choice).refusal) continue
      const next = trade(s, choice)
      if (netWorth(next) > netWorth(s) || earnedWorth(next) > earnedWorth(s)) gained = `${i} to ${choice.id}`
      if ((next.ship.cabPaid ?? 0) > CABS[next.ship.cab!].price || (next.ship.trailerPaid ?? 0) > TRAILERS[next.ship.trailer!].price) gained = `${i} counts for more than its price`
      s = next
    }
    if (s.stats.victory || s.credits >= first.credits) gained = 'money made'
  }
  check(gained === '', `shipyard: exchanging again and again only costs money ${gained}`)
  check(trade(rich(), cab('kite')).stats.tradingProfit === 0, 'shipyard: none of it is trading profit')
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let failures = 0
  verifyShipyard((cond, label) => {
    console.log(`${cond ? 'PASS' : 'FAIL'} - ${label}`)
    if (!cond) failures++
  })
  process.exit(failures === 0 ? 0 : 1)
}
