/**
 * Changing cab or trailer (#177): one of each, traded in on the next.
 *
 * The quote is the whole exchange. Cargo and accepted deliveries must fit the
 * new trailer before anything moves. Engine steps go across with a new cab, hold
 * steps with a new trailer, and every fitting stays. Fuel the new tank cannot
 * hold is bought back. The yard allows half the list price, so every exchange
 * and return costs money, and what a cab or trailer counts for in net worth is
 * never more than has been paid towards it.
 */
import type { CabId, GameState, Rules, Ship, TrailerId } from '../types/game'
import { PLANET_MAP, withLog } from '../data/gameData'
import { CABS, TRAILERS, cabOf, rigClass, trailerOf } from '../data/rigs'
import { activeContracts } from './contractService'
import { portPrice, tankCapacity, tankOf, withTank } from './fuelService'
import { lenderHold } from './hardshipService'
import { ledgerId, settle } from './ledgerService'
import { cargoUsed } from './marketService'
import { RESALE_SHARE } from './outfittingService'
import { holdCapacity } from './shipService'
import { tankFor } from './toRig'

/** Which one is changed, and for what. */
export type RigChoice = { part: 'cab'; id: CabId } | { part: 'trailer'; id: TrailerId }

export interface RigOffer {
  choice: RigChoice
  name: string
  price: number
  /** What the yard allows for the one you have. */
  allowance: number
  /** Fuel the new tank cannot hold, bought back. */
  buyBack: { text: string; value: number }[]
  /** To pay, all told. Negative is paid to you. */
  cashDue: number
  /** The ship as it would be. */
  ship: Ship
  invested: number
  refusal: string | null
}

export function rigOffer(state: GameState, choice: RigChoice): RigOffer {
  const old = state.ship
  const from = choice.part === 'cab' ? cabOf(old) : trailerOf(old)
  const to = choice.part === 'cab' ? CABS[choice.id] : TRAILERS[choice.id]
  const cab = choice.part === 'cab' ? choice.id : cabOf(old).id
  const trailer = choice.part === 'trailer' ? choice.id : trailerOf(old).id
  const allowance = Math.floor(from.price * RESALE_SHARE)

  const aboard = tankOf(old)
  const ship: Ship = withTank(
    {
      ...old,
      name: old.name === cabOf(old).name ? CABS[cab].name : old.name,
      className: rigClass(cab, trailer),
      cab,
      trailer,
      tankUnits: tankFor(cab, trailer),
    },
    aboard,
  )
  const buyBack: RigOffer['buyBack'] = []
  const excess = aboard - tankOf(ship)
  if (excess > 1e-6) {
    const value = Math.floor(excess * portPrice(state.planetId) * RESALE_SHARE)
    buyBack.push({ text: `${Math.round(excess * 10) / 10} units of fuel over the ${tankCapacity(ship)} unit tank`, value })
  }
  const cashDue = to.price - allowance - buyBack.reduce((sum, b) => sum + b.value, 0)

  const paidField = choice.part === 'cab' ? 'cabPaid' : 'trailerPaid'
  const paid = old[paidField] ?? 0
  const counts = Math.max(0, Math.min(to.price, paid + to.price - allowance))
  ship[paidField] = counts
  ship.refits = (old.refits ?? 0) + 1

  const bays = holdCapacity(ship)
  const short = activeContracts(state).find((c) => c.quantity > bays)
  let refusal: string | null = null
  if (state.journey || state.pendingEncounter) refusal = 'Cabs and trailers are sold in port.'
  else if (from.id === to.id) refusal = `This is your ${choice.part}.`
  else if (cargoUsed(state) > bays) refusal = `Your ${cargoUsed(state)} units of cargo would not fit in ${bays} bays. Sell some first.`
  else if (short) refusal = `Your delivery to ${PLANET_MAP[short.destinationPlanetId]?.name ?? short.destinationPlanetId} needs ${short.quantity} bays and this trailer has ${bays}.`
  else if (cashDue > 0 && lenderHold(state)) refusal = lenderHold(state)
  else if (cashDue > state.credits) refusal = `Needs ${cashDue} cr.`
  return { choice, name: to.name, price: to.price, allowance, buyBack, cashDue, ship, invested: counts - paid, refusal }
}

/** Makes the exchange the player was shown, if it is still the one on offer. */
export function exchangeRig(state: GameState, shown: RigOffer, rules: Rules): { state: GameState; error?: string } {
  if (rules !== 'chill') return { state, error: 'The truck shop is closed.' }
  const now = rigOffer(state, shown.choice)
  if (now.cashDue !== shown.cashDue || JSON.stringify(now.ship) !== JSON.stringify(shown.ship)) {
    return { state, error: 'That offer has changed. Please look again.' }
  }
  if (now.refusal) return { state, error: now.refusal }
  const text = now.cashDue >= 0 ? `Traded for the ${now.name}: ${now.cashDue} cr.` : `Traded for the ${now.name}: the yard paid ${-now.cashDue} cr.`
  const paid = settle(
    state,
    { id: ledgerId.portPurchase(state.planetId, state.day, `outfit-${now.choice.part}-${now.choice.id}`, now.ship.refits!), kind: now.cashDue >= 0 ? 'equipment' : 'sale', amount: -now.cashDue, text },
    (after) => ({
      ...after,
      ship: now.ship,
      stats: { ...after.stats, upgradesInvested: Math.max(0, after.stats.upgradesInvested + now.invested) },
    }),
  )
  return paid.applied ? { state: withLog(paid.state, '🚀', text) } : { state, error: paid.error ?? 'That has already been done.' }
}
