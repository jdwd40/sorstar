/**
 * Checks for the shipyard (#43). Run as part of `npm run verify`, or alone:
 * `npx tsx scripts/verify-shipyard.ts`.
 */
import { oldJob } from './fixtures/oldJob'
import { pathToFileURL } from 'node:url'
import { createNewGame, earnedWorth, netWorth } from '../src/services/gameService'
import { buyCommodity, cargoUsed } from '../src/services/marketService'
import { migrate } from '../src/services/migrate'
import { exchangeShip, shipOffer } from '../src/services/shipyardService'
import { confirmOutfit, outfitOffers } from '../src/services/outfittingService'
import { HULL_SPECS, capacityAt, engineSpec, holdCapacity, maxStep, nextStep, withStep } from '../src/services/shipService'
import { emptyMass } from '../src/services/massService'
import { tankCapacity, tankOf, tripPlan, withTank } from '../src/services/fuelService'
import { travel } from '../src/services/travelService'
import { HULLS, shipLook } from '../src/components/hangar/hulls'
import { LARGEST_HULL } from '../src/flight/road'
import type { GameState, HullId } from '../src/types/game'

type Check = (cond: boolean, label: string) => void

const reload = (s: GameState): GameState => migrate(JSON.parse(JSON.stringify(s)) as GameState)
const rich = (credits = 200_000): GameState => ({ ...createNewGame(), credits })
const trade = (s: GameState, hull: HullId): GameState => {
  const done = exchangeShip(s, shipOffer(s, hull), 'chill')
  if (done.error) throw new Error(`${hull}: ${done.error}`)
  return done.state
}

export function verifyShipyard(check: Check): void {
  for (const [hull, { hold, maxStep: tops }] of Object.entries(HULL_SPECS)) {
    let sold = true
    for (let s = 0; s < tops.cargo; s = nextStep('cargo', s, hold)) {
      sold &&= Math.floor(capacityAt(Math.min(tops.cargo, nextStep('cargo', s, hold))) * hold) > Math.floor(capacityAt(s) * hold)
    }
    check(sold, `shipyard: every hold step sold for the ${hull} adds a bay`)
  }
  check(
    Object.values(HULLS).every(({ size: [w, h, l] }) => w <= 20 && l <= 40 && w <= LARGEST_HULL.width && h <= LARGEST_HULL.height && l <= LARGEST_HULL.length),
    'shipyard: every hull fits the largest the roads allow, and the 40 by 20 m that traffic and docking assume',
  )

  // A fitted starter, traded for something larger.
  let built = rich()
  built = { ...built, ship: withStep(withStep(built.ship, 'engine', 20), 'cargo', 20), stats: { ...built.stats, upgradesInvested: 5000 } }
  built = confirmOutfit(built, outfitOffers(built).find((o) => o.id === 'shield-1')!, 'chill').state
  built = buyCommodity(built, 'food', 20).state
  const quote = shipOffer(built, 'atlas')
  const atlas = trade(built, 'atlas')
  check(atlas.credits === built.credits - quote.cashDue && quote.cashDue === 45_000 - 6_000, `shipyard: the price is charged as quoted (${quote.cashDue})`)
  check(
    holdCapacity(atlas.ship) === 2 * holdCapacity(built.ship) && tankCapacity(atlas.ship) === 120 && tankOf(atlas.ship) === tankOf(built.ship),
    'shipyard: twice the hold, a bigger tank, and the fuel goes across',
  )
  check(atlas.ship.shielding === 1 && atlas.ship.engineStep === 20 && cargoUsed(atlas) === 20, 'shipyard: fittings and cargo go across')
  check(
    engineSpec(atlas.ship).acceleration < engineSpec(built.ship).acceleration && emptyMass(atlas.ship) > emptyMass(built.ship) && tripPlan(atlas, 'ironreach').need > tripPlan(built, 'ironreach').need,
    'shipyard: heavier, slower off the mark and thirstier, as quoted',
  )
  check(shipLook(atlas.ship).hull === 'atlas' && JSON.stringify(reload(atlas).ship) === JSON.stringify(atlas.ship), 'shipyard: the new hull is drawn and survives a reload')
  check(!travel(reload(atlas), 'ironreach').error, 'shipyard: and flies')
  check(exchangeShip(atlas, quote, 'chill').error !== undefined, 'shipyard: a second tap changes nothing')
  check(exchangeShip(built, quote, 'classic').error !== undefined, 'shipyard: closed under the classic rules')
  check(shipOffer(rich(100), 'kite').refusal !== null && exchangeShip(rich(100), shipOffer(rich(100), 'kite'), 'chill').error !== undefined, 'shipyard: an unaffordable exchange is refused')

  const laden = buyCommodity({ ...built, cargo: built.cargo }, 'food', 5).state
  check(shipOffer(laden, 'kite').refusal !== null && exchangeShip(laden, shipOffer(laden, 'kite'), 'chill').error !== undefined, 'shipyard: an overloaded exchange is refused, and nothing changes')
  const promised = { ...rich(), contracts: [oldJob(rich(), { quantity: 10 })] }
  check(shipOffer(promised, 'kite').refusal !== null, 'shipyard: a delivery the new hold cannot take stops the sale')

  // Full tank and parts the hull cannot take are bought back, and said.
  const full = { ...rich(), ship: withTank(withStep(rich().ship, 'cargo', 40), 60), stats: { ...rich().stats, upgradesInvested: 19_200 } }
  const small = shipOffer(full, 'kite')
  const kite = trade(full, 'kite')
  check(small.buyBack.length === 2 && kite.ship.cargoStep === 30 && tankOf(kite.ship) === 50, 'shipyard: a full tank and extra hold steps are bought back, listed')
  check(maxStep(kite.ship, 'cargo') === 30 && !outfitOffers(kite).some((o) => o.id.startsWith('cargo-up')), 'shipyard: the yard offers nothing past what a hull takes')

  // Financed: debts, loans and history stay.
  const owing = { ...rich(), debts: [{ id: 'loan', kind: 'loan' as const, lender: 'Port Bank', owed: 700, day: 1 }] }
  check(JSON.stringify(trade(owing, 'kite').debts) === JSON.stringify(owing.debts) && netWorth(trade(owing, 'kite')) <= netWorth(owing), 'shipyard: a loan goes with the pilot')

  // Round and round: never richer, never worth more.
  let s = createNewGame()
  s = { ...s, credits: 500_000 }
  const hulls: HullId[] = ['kite', 'starhopper', 'atlas', 'kite', 'atlas', 'starhopper']
  let gained = ''
  for (let i = 0; i < 40; i++) {
    const hull = hulls[i % hulls.length]
    const next = trade(s, hull)
    if (netWorth(next) > netWorth(s) || earnedWorth(next) > earnedWorth(s)) gained = `${i} to ${hull}`
    s = next
    if (s.credits < 60_000) break
  }
  check(gained === '' && !s.stats.victory && s.credits < 500_000, `shipyard: exchanging again and again only costs money ${gained}`)
  check(trade(rich(), 'kite').stats.tradingProfit === 0, 'shipyard: none of it is trading profit')
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let failures = 0
  verifyShipyard((cond, label) => {
    console.log(`${cond ? 'PASS' : 'FAIL'} - ${label}`)
    if (!cond) failures++
  })
  process.exit(failures === 0 ? 0 : 1)
}
