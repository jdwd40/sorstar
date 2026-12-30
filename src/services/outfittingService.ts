/**
 * Outfitting at a port (#42): what can be fitted or taken off, what it does and
 * what it costs.
 *
 * Every offer is a quote of the whole ship as it would be. Confirming one asks
 * again and goes ahead only if nothing has moved, so a stale or repeated tap
 * does nothing. The charge and the part change go in one `settle`.
 *
 * Nothing here makes money: whatever comes off pays back half what it cost, and
 * a refit fee pays back nothing.
 */
import type { EngineMake, GameState, Rules, Ship } from '../types/game'
import { NAV_UPGRADES, withLog } from '../data/gameData'
import { trailerOf } from '../data/rigs'
import { fuelBill, portPrice } from './fuelService'
import { lenderHold } from './hardshipService'
import { ledgerId, settle } from './ledgerService'
import { cargoUsed } from './marketService'
import {
  ENGINE_MAKES,
  MAX_STEP,
  STEPS_PER_LEVEL,
  cargoStep,
  costBetweenSteps,
  engineStep,
  holdCapacity,
  nextStep,
  withStep,
  type SteppedPart,
} from './shipService'

export const RESALE_SHARE = 0.5
/** Labour to change one maker's engine for another's. */
export const REFIT_FEE = 400
export const NAV_TIER_COST: readonly number[] = [0, 2500, 5000]
export const NAV_TIER_NAME: readonly string[] = ['No route computer', 'Route computer', 'Economy computer']
export const SHIELD_COST: readonly number[] = [0, 600, 1800]
export const SHIELD_NAME: readonly string[] = ['No shielding', 'Cargo netting', 'Armoured bulkheads']
/** Share of the cargo a crash would lose that the shielding saves. Heavy shielding needs a Level 2 trailer. */
export const SHIELD_SAVES: readonly number[] = [0, 0.3, 0.6]
export const RESERVE_COST = 900
export const RESERVE_CAPACITY = 8

export const shieldedShare = (ship: Pick<Ship, 'shielding'>): number => SHIELD_SAVES[ship.shielding ?? 0] ?? 0

export type OutfitPart = 'engine' | 'cargo' | 'nav' | 'shield' | 'reserve'

export interface OutfitOffer {
  /** Which offer this is: the same id means the same change. */
  id: string
  part: OutfitPart
  title: string
  detail: string
  /** Credits to pay, or, if negative, what the yard pays back. */
  price: number
  /** What of the price stays as resale value: what was paid for parts, less what was taken off. */
  invested: number
  /** The ship as it would be. */
  ship: Ship
  /** Why it cannot be done now, in words for the player. Null when it can. */
  refusal: string | null
}

/** The step a purchase would have come from: one for the engine, the last with fewer bays for the hold. */
export function previousStep(part: SteppedPart, from: number, hold = 1): number {
  if (part === 'engine') return Math.max(0, from - 1)
  let at = 0
  while (nextStep('cargo', at, hold) < from) at = nextStep('cargo', at, hold)
  return at
}

const resale = (paid: number): number => Math.floor(paid * RESALE_SHARE)

/** Why a ship stepped down to this could not keep what is fitted to it. Null when it could. */
export function cannotCarry(next: Ship): string | null {
  if (next.engineMake && engineStep(next) < STEPS_PER_LEVEL) return `The fitted maker's engine needs step ${STEPS_PER_LEVEL}. Refit the yard engine first.`
  if ((next.shielding ?? 0) >= 2 && cargoStep(next) < 2 * STEPS_PER_LEVEL) return 'Armoured bulkheads need a Level 2 trailer. Remove them first.'
  return null
}

export function outfitOffers(state: GameState): OutfitOffer[] {
  const { ship } = state
  const offers: OutfitOffer[] = []
  const docked = !state.journey && !state.pendingEncounter

  const add = (offer: Omit<OutfitOffer, 'refusal'>, refusal: string | null = null) => {
    let why = refusal
    if (!why && offer.price > 0) why = lenderHold(state)
    if (!why && offer.price > state.credits) why = `Needs ${offer.price} cr.`
    if (!why && cargoUsed(state) > holdCapacity(offer.ship)) why = `Your cargo would not fit in ${holdCapacity(offer.ship)} bays. Sell some first.`
    if (!docked) why = 'The truck shop is in port.'
    offers.push({ ...offer, refusal: why })
  }
  const buy = (id: string, part: OutfitPart, title: string, detail: string, price: number, next: Ship, refusal?: string | null) =>
    add({ id, part, title, detail, price, invested: price, ship: next }, refusal)
  const sell = (id: string, part: OutfitPart, title: string, detail: string, paid: number, next: Ship, refusal?: string | null) =>
    add({ id, part, title, detail, price: -resale(paid), invested: -paid, ship: next }, refusal)

  for (const part of ['engine', 'cargo'] as const) {
    const at = part === 'engine' ? engineStep(ship) : cargoStep(ship)
    const name = part === 'engine' ? 'engine' : 'trailer'
    if (at < MAX_STEP) {
      const to = nextStep(part, at, trailerOf(ship).hold)
      buy(`${part}-up-${to}`, part, `Improve the ${name} to step ${to}`, `Every ${STEPS_PER_LEVEL} steps changes its shape.`, costBetweenSteps(part, at, to), withStep(ship, part, to))
    }
    if (at > 0) {
      const to = previousStep(part, at, trailerOf(ship).hold)
      sell(`${part}-down-${to}`, part, `Take the ${name} down to step ${to}`, 'The yard pays half of what the step cost.', costBetweenSteps(part, to, at), withStep(ship, part, to), cannotCarry(withStep(ship, part, to)))
    }
  }

  const makes: [EngineMake | undefined, string, string][] = [
    [undefined, 'Yard engine', 'The standard figures.'],
    ['kestrel', ENGINE_MAKES.kestrel.name, '12% quicker off the mark, 10% more fuel.'],
    ['orlov', ENGINE_MAKES.orlov.name, '10% less fuel, 10% slower off the mark.'],
  ]
  for (const [make, title, detail] of makes) {
    if (make === ship.engineMake) continue
    add(
      { id: `make-${make ?? 'yard'}`, part: 'engine', title: `Refit: ${title}`, detail: `${detail} The ${REFIT_FEE} cr fee is not recoverable.`, price: REFIT_FEE, invested: 0, ship: { ...ship, engineMake: make } },
      make && engineStep(ship) < STEPS_PER_LEVEL ? `Needs a Level 1 engine (step ${STEPS_PER_LEVEL}).` : null,
    )
  }

  const array = NAV_UPGRADES[1].cost
  const tier = ship.navTier ?? 0
  if (ship.navLevel < 1) buy('nav-array', 'nav', 'Navigation Array', 'Shows the best runs and market intel.', array, { ...ship, navLevel: 1 })
  else if (tier === 0) sell('nav-array-off', 'nav', 'Remove the Navigation Array', 'Market intel goes with it.', array, { ...ship, navLevel: 0 })
  if (tier < 2) {
    buy(
      `nav-tier-${tier + 1}`, 'nav', NAV_TIER_NAME[tier + 1], `Plans each route: ${tier === 0 ? 3 : 6}% less fuel at cruise. The autopilot is as safe as ever.`,
      NAV_TIER_COST[tier + 1], { ...ship, navTier: tier + 1 }, ship.navLevel < 1 ? 'Needs a Navigation Array.' : null,
    )
  }
  if (tier > 0) sell(`nav-tier-off-${tier}`, 'nav', `Remove the ${NAV_TIER_NAME[tier].toLowerCase()}`, 'Its fuel saving goes with it.', NAV_TIER_COST[tier], { ...ship, navTier: tier - 1 })

  const shield = ship.shielding ?? 0
  for (const to of [1, 2]) {
    if (to === shield) continue
    const price = SHIELD_COST[to] - resale(SHIELD_COST[shield])
    add(
      { id: `shield-${to}`, part: 'shield', title: SHIELD_NAME[to], detail: `Saves ${SHIELD_SAVES[to] * 100}% of the cargo a crash would lose. Adds ${to * 1.5} t.`, price, invested: SHIELD_COST[to] - SHIELD_COST[shield], ship: { ...ship, shielding: to } },
      to === 2 && cargoStep(ship) < 2 * STEPS_PER_LEVEL ? 'Needs a Level 2 trailer.' : null,
    )
  }
  if (shield > 0) sell('shield-0', 'shield', 'Remove the shielding', 'Cargo is unprotected again.', SHIELD_COST[shield], { ...ship, shielding: 0 })

  if (ship.reserveUnits === undefined) {
    buy('reserve', 'reserve', 'Emergency fuel reserve', `${RESERVE_CAPACITY} units held back for running dry, sold full. Adds 0.5 t.`, RESERVE_COST, { ...ship, reserveUnits: RESERVE_CAPACITY })
  } else {
    const room = RESERVE_CAPACITY - ship.reserveUnits
    if (room > 0) {
      add(
        { id: 'reserve-fill', part: 'reserve', title: 'Refill the fuel reserve', detail: `${room} units at this port's price.`, price: fuelBill(room, portPrice(state.planetId)), invested: 0, ship: { ...ship, reserveUnits: RESERVE_CAPACITY } },
        null,
      )
    }
    // Worth what a full one is, less what it would take to fill it: used fuel is not sold back.
    const worth = Math.max(0, resale(RESERVE_COST) - fuelBill(room, portPrice(state.planetId)))
    add({ id: 'reserve-off', part: 'reserve', title: 'Remove the fuel reserve', detail: 'Its fuel goes with it.', price: -worth, invested: -RESERVE_COST, ship: { ...ship, reserveUnits: undefined } })
  }
  return offers
}

/** Does what the player was shown, if it is still what is on offer. */
export function confirmOutfit(state: GameState, shown: OutfitOffer, rules: Rules): { state: GameState; error?: string } {
  if (rules !== 'chill') return { state, error: 'Outfitting is not on offer.' }
  const now = outfitOffers(state).find((o) => o.id === shown.id)
  if (!now || now.price !== shown.price || JSON.stringify(now.ship) !== JSON.stringify(shown.ship)) {
    return { state, error: 'That offer has changed. Please look again.' }
  }
  if (now.refusal) return { state, error: now.refusal }
  const n = (state.ship.refits ?? 0) + 1
  const text = now.price >= 0 ? `${now.title}: ${now.price} cr.` : `${now.title}: the yard paid ${-now.price} cr.`
  const paid = settle(
    state,
    { id: ledgerId.portPurchase(state.planetId, state.day, `outfit-${now.id}`, n), kind: now.price >= 0 ? 'equipment' : 'sale', amount: -now.price, text },
    (after) => ({
      ...after,
      ship: { ...now.ship, refits: n },
      stats: { ...after.stats, upgradesInvested: Math.max(0, after.stats.upgradesInvested + now.invested) },
    }),
  )
  return paid.applied ? { state: withLog(paid.state, '🔧', text) } : { state, error: paid.error ?? 'That has already been done.' }
}
