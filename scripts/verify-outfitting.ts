/**
 * Checks for outfitting (#42). Run as part of `npm run verify`, or alone:
 * `npx tsx scripts/verify-outfitting.ts`.
 */
import { pathToFileURL } from 'node:url'
import { createNewGame, earnedWorth, netWorth } from '../src/services/gameService'
import { buyCommodity } from '../src/services/marketService'
import { migrate } from '../src/services/migrate'
import { RESERVE_CAPACITY, confirmOutfit, outfitOffers, previousStep } from '../src/services/outfittingService'
import { MAX_STEP, engineSpec, holdCapacity, nextStep } from '../src/services/shipService'
import { loadedShip } from '../src/services/massService'
import { tripPlan } from '../src/services/fuelService'
import { shipLook } from '../src/components/hangar/hulls'
import type { GameState } from '../src/types/game'

type Check = (cond: boolean, label: string) => void

const reload = (s: GameState): GameState => migrate(JSON.parse(JSON.stringify(s)) as GameState)
const rich = (credits = 200_000): GameState => ({ ...createNewGame(), credits })
const offer = (s: GameState, id: string) => outfitOffers(s).find((o) => o.id === id)!
const fit = (s: GameState, id: string): GameState => {
  const done = confirmOutfit(s, offer(s, id), 'chill')
  if (done.error) throw new Error(`${id}: ${done.error}`)
  return done.state
}
const up = (s: GameState, part: 'engine' | 'cargo', to: number): GameState => {
  for (;;) {
    const next = outfitOffers(s).find((o) => o.id.startsWith(`${part}-up-`))
    if (!next || Number(next.id.split('-')[2]) > to) return s
    s = fit(s, next.id)
  }
}

export function verifyOutfitting(check: Check): void {
  let ladder = true
  for (let s = 0; s < MAX_STEP; s = nextStep('cargo', s)) ladder &&= previousStep('cargo', nextStep('cargo', s)) === s
  check(ladder, 'outfitting: taking a hold down retraces the steps it was built by')

  const one = fit(rich(1000), 'engine-up-1')
  check(one.ship.engineStep === 1 && one.credits < 1000 && one.ledger.entries.length === 1, 'outfitting: one step, one charge, one receipt')
  check(confirmOutfit(one, offer(rich(1000), 'engine-up-1'), 'chill').error !== undefined, 'outfitting: a second tap buys nothing more')
  check(confirmOutfit(rich(1000), offer(rich(1000), 'engine-up-1'), 'classic').error !== undefined, 'outfitting: not sold under the classic rules')
  const stale = offer(rich(1000), 'cargo-up-2')
  check(confirmOutfit(one, stale, 'chill').error !== undefined, 'outfitting: a quote for the ship as it was is refused')
  check(confirmOutfit(rich(10), offer(rich(10), 'reserve'), 'chill').error !== undefined, 'outfitting: nothing is sold on credit')
  check(offer(rich(), 'make-kestrel').refusal !== null && offer(rich(), 'shield-2').refusal !== null && offer(rich(), 'nav-tier-1').refusal !== null, 'outfitting: incompatible parts are refused with a reason')
  check(
    confirmOutfit(rich(), offer(rich(), 'shield-2'), 'chill').error !== undefined && offer({ ...rich(), journey: {} as never }, 'reserve').refusal !== null,
    'outfitting: and cannot be forced, nor bought in flight',
  )

  const made = fit(up(rich(), 'engine', 10), 'make-kestrel')
  const armoured = fit(up(rich(), 'cargo', 20), 'shield-2')
  const down = (s: GameState, part: string) => outfitOffers(s).find((o) => o.id.startsWith(`${part}-down-`))!
  check(
    down(made, 'engine').refusal !== null && down(armoured, 'cargo').refusal !== null && confirmOutfit(made, down(made, 'engine'), 'chill').state === made,
    'outfitting: no step down leaves a part fitted to a ship that cannot carry it',
  )

  // A visual level, both makers, a reload: the figures everything reads agree.
  const built = up(up(rich(), 'engine', 10), 'cargo', 10)
  check(shipLook(built.ship).engineStage === 1 && shipLook(built.ship).cargoStage === 1 && holdCapacity(built.ship) === 20, 'outfitting: ten steps change the shape of engine and hold')
  const fast = fit(built, 'make-kestrel')
  const frugal = fit(built, 'make-orlov')
  const [yard, kestrel, orlov] = [built, fast, frugal].map((s) => engineSpec(s.ship))
  check(
    kestrel.acceleration > yard.acceleration && kestrel.fuelPerLy > yard.fuelPerLy && orlov.fuelPerLy < yard.fuelPerLy && orlov.acceleration < yard.acceleration && kestrel.topSpeed === yard.topSpeed,
    `outfitting: two makers, each better at one thing (${kestrel.acceleration}/${kestrel.fuelPerLy} against ${orlov.acceleration}/${orlov.fuelPerLy})`,
  )
  const need = (s: GameState) => tripPlan(s, 'ironreach').need
  check(need(frugal) < need(built) && need(fast) > need(built), 'outfitting: the next route quote uses the fitted engine')
  const planned = fit(fit(fit(frugal, 'nav-array'), 'nav-tier-1'), 'nav-tier-2')
  check(planned.ship.navLevel === 1 && planned.ship.navTier === 2 && need(planned) < need(frugal), 'outfitting: computers keep the array and save fuel, tier by tier')
  const full = fit(fit(planned, 'shield-1'), 'reserve')
  check(full.ship.reserveUnits === RESERVE_CAPACITY && loadedShip(full).total > loadedShip(planned).total, 'outfitting: shielding and the reserve weigh something')
  check(shipLook(full.ship).shield === true && shipLook(full.ship).reserve === true, 'outfitting: and show on the hull')
  const back = reload(full)
  check(JSON.stringify(back.ship) === JSON.stringify(full.ship), 'outfitting: a reload keeps every fitting')
  const damaged = reload({ ...full, ship: { ...full.ship, engineMake: 'x' as never, navTier: 9, reserveUnits: -1 } })
  check(damaged.ship.engineMake === undefined && damaged.ship.navTier === 2 && damaged.ship.reserveUnits === 0, 'outfitting: nonsense in a save is read as something safe')

  // Downgrades.
  const laden = buyCommodity(up(rich(), 'cargo', 10), 'food', 20).state
  const lower = outfitOffers(laden).find((o) => o.id.startsWith('cargo-down-'))!
  check(lower.refusal !== null && confirmOutfit(laden, lower, 'chill').error !== undefined, 'outfitting: a downgrade that would strand cargo is refused')
  const sold = fit(built, outfitOffers(built).find((o) => o.id.startsWith('cargo-down-'))!.id)
  check(sold.credits > built.credits && netWorth(sold) < netWorth(built) && sold.stats.tradingProfit === built.stats.tradingProfit && earnedWorth(sold) <= earnedWorth(built), 'outfitting: a downgrade pays back part, and is not profit')

  // No run of buying and selling ever gains: every offer, over and over, by a fixed pattern.
  let walk = rich()
  let gained = ''
  let steps = 0
  for (let i = 0; i < 4000; i++) {
    const usable = outfitOffers(walk).filter((o) => o.refusal === null)
    const pick = usable[(i * 7 + Math.floor(i / 11)) % usable.length]
    if (!pick) break
    const next = fit(walk, pick.id)
    steps++
    if (netWorth(next) > netWorth(walk) || earnedWorth(next) > earnedWorth(walk)) gained = pick.id
    if (next.stats.upgradesInvested < 0) gained = `negative ${pick.id}`
    walk = next.credits < 5000 ? { ...next, credits: next.credits } : next
  }
  check(gained === '' && !walk.stats.victory, `outfitting: ${steps} buys and sales never gain worth ${gained}`)
  // Take everything off again: less cash than at the start.
  let bare = walk
  for (;;) {
    const off = outfitOffers(bare).find((o) => o.price < 0)
    if (!off) break
    bare = fit(bare, off.id)
  }
  check(bare.credits <= 200_000 && bare.stats.upgradesInvested === 0, `outfitting: stripped to the hull again, ${200_000 - bare.credits} cr poorer`)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let failures = 0
  verifyOutfitting((cond, label) => {
    console.log(`${cond ? 'PASS' : 'FAIL'} - ${label}`)
    if (!cond) failures++
  })
  process.exit(failures === 0 ? 0 : 1)
}
