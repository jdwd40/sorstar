/**
 * Changing ship (#43): one ship at a time, traded in on the next.
 *
 * The quote is the whole exchange. Cargo and accepted deliveries must fit the
 * new hold before anything moves. Fittings go across; what the new hull cannot
 * take, and fuel its tank cannot hold, is bought back. The yard allows half a
 * hull's list price, so every exchange and return costs money, and what a hull
 * counts for in net worth is never more than has been paid towards it.
 */
import type { GameState, HullId, Rules, Ship } from '../types/game'
import { PLANET_MAP, withLog } from '../data/gameData'
import { activeContracts } from './contractService'
import { portPrice, tankOf, withTank } from './fuelService'
import { ledgerId, settle } from './ledgerService'
import { cargoUsed } from './marketService'
import { RESALE_SHARE } from './outfittingService'
import { HULL_SPECS, cargoStep, costBetweenSteps, engineStep, holdCapacity, hullSpec, withStep } from './shipService'

export interface ShipOffer {
  hull: HullId
  price: number
  /** What the yard allows for the ship you fly. */
  allowance: number
  /** Fittings the new hull cannot take, and fuel its tank cannot hold, bought back. */
  buyBack: { text: string; value: number }[]
  /** To pay. Negative is paid to you. */
  cashDue: number
  /** The ship as it would be. */
  ship: Ship
  invested: number
  refusal: string | null
}

export function shipOffer(state: GameState, hull: HullId): ShipOffer {
  const old = state.ship
  const spec = HULL_SPECS[hull]
  const allowance = Math.floor(hullSpec(old).price * RESALE_SHARE)
  const buyBack: ShipOffer['buyBack'] = []
  // What comes off stops counting towards net worth at the price paid for it.
  let removed = 0
  let ship: Ship = {
    ...old,
    name: old.name === hullSpec(old).name ? spec.name : old.name,
    className: spec.className,
    hull: hull === 'starhopper' ? undefined : hull,
    tankUnits: hull === 'starhopper' ? undefined : spec.tank,
    propulsionUnits: 0,
    fuelPart: 0,
  }
  for (const part of ['engine', 'cargo'] as const) {
    const at = part === 'engine' ? engineStep(old) : cargoStep(old)
    const top = spec.maxStep[part]
    if (at > top) {
      const paid = costBetweenSteps(part, top, at)
      removed += paid
      buyBack.push({ text: `${part === 'engine' ? 'Engine' : 'Hold'} steps above ${top}`, value: Math.floor(paid * RESALE_SHARE) })
      ship = withStep(ship, part, top)
    }
  }
  const aboard = tankOf(old)
  ship = withTank(ship, aboard)
  const excess = aboard - tankOf(ship)
  if (excess > 1e-6) {
    const value = Math.floor(excess * portPrice(state.planetId) * RESALE_SHARE)
    buyBack.push({ text: `${Math.round(excess * 10) / 10} units of fuel over the ${spec.tank} unit tank`, value })
  }
  const back = buyBack.reduce((sum, b) => sum + b.value, 0)
  const cashDue = spec.price - allowance - back
  const hullPaid = Math.max(0, Math.min(spec.price, (old.hullPaid ?? 0) + spec.price - allowance))
  ship = { ...ship, hullPaid, refits: (old.refits ?? 0) + 1 }

  const bays = holdCapacity(ship)
  const short = activeContracts(state).find((c) => c.quantity > bays)
  let refusal: string | null = null
  if (state.journey || state.pendingEncounter) refusal = 'Ships are sold in port.'
  else if ((old.hull ?? 'starhopper') === hull) refusal = 'This is your ship.'
  else if (cargoUsed(state) > bays) refusal = `Your ${cargoUsed(state)} units of cargo would not fit in ${bays} bays. Sell some first.`
  else if (short) refusal = `Your delivery to ${PLANET_MAP[short.destinationPlanetId]?.name ?? short.destinationPlanetId} needs ${short.quantity} bays and this hold has ${bays}.`
  else if (cashDue > state.credits) refusal = `Needs ${cashDue} cr.`
  return { hull, price: spec.price, allowance, buyBack, cashDue, ship, invested: hullPaid - (old.hullPaid ?? 0) - removed, refusal }
}

/** Makes the exchange the player was shown, if it is still the one on offer. */
export function exchangeShip(state: GameState, shown: ShipOffer, rules: Rules): { state: GameState; error?: string } {
  if (rules !== 'chill') return { state, error: 'The shipyard is closed.' }
  const now = shipOffer(state, shown.hull)
  if (now.cashDue !== shown.cashDue || JSON.stringify(now.ship) !== JSON.stringify(shown.ship)) {
    return { state, error: 'That offer has changed. Please look again.' }
  }
  if (now.refusal) return { state, error: now.refusal }
  const name = HULL_SPECS[now.hull].name
  const text = now.cashDue >= 0 ? `Traded for the ${name}: ${now.cashDue} cr.` : `Traded for the ${name}: the yard paid ${-now.cashDue} cr.`
  const paid = settle(
    state,
    { id: ledgerId.portPurchase(state.planetId, state.day, `outfit-ship-${now.hull}`, now.ship.refits!), kind: now.cashDue >= 0 ? 'equipment' : 'sale', amount: -now.cashDue, text },
    (after) => ({
      ...after,
      ship: now.ship,
      stats: { ...after.stats, upgradesInvested: Math.max(0, after.stats.upgradesInvested + now.invested) },
    }),
  )
  return paid.applied ? { state: withLog(paid.state, '🚀', text) } : { state, error: paid.error ?? 'That has already been done.' }
}
