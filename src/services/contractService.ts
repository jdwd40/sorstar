import type { Contract, GameState, Rules } from '../types/game'
import {
  COMMODITY_MAP,
  CONTRACT_CLIENTS,
  CONTRACT_FLAVOUR,
  CONTRACT_TITLES,
  PLANET_MAP,
  distanceBetween,
  engineAtLevel,
  fuelCostBetween,
  withLog,
} from '../data/gameData'
import { fuelBill, portPrice } from './fuelService'
import { billPremiums } from './insuranceService'
import { engineRating } from './shipService'
import { hashString } from '../utils/hash'

/**
 * Delivery contracts left over from before the job board was taken out (#179):
 * "carry N of commodity C to planet D by day X for a fee". No new ones are
 * made. One already accepted can be delivered, or dropped at no cost, and still
 * fails if its day passes. Delivery is explicit: arriving completes nothing,
 * and the goods go to the client, never into a market.
 */

/** Stable id for one generated contract. Derived from the inputs that made it. */
export function contractId(offeredDay: number, originPlanetId: string, slot: number): string {
  return `${originPlanetId}#${offeredDay}#${slot}`
}

export interface ContractFlavour {
  title: string
  client: string
  /** Why the client wants it, as one clause. */
  description: string
}

/**
 * The decoration on a contract, derived from its own id rather than stored.
 *
 * All three come out of the same stable id, so a reloaded contract reads exactly
 * as it did before - and the save carries three fewer strings per contract.
 */
export function describeContract(contract: Contract): ContractFlavour {
  const titles = CONTRACT_TITLES[contract.commodityId] ?? [contract.commodityId]
  return {
    title: titles[hashString(`contract:title:${contract.id}`) % titles.length],
    client: CONTRACT_CLIENTS[hashString(`contract:client:${contract.id}`) % CONTRACT_CLIENTS.length],
    description: CONTRACT_FLAVOUR[contract.commodityId],
  }
}

/** The flight a contract names: the same distance and fuel the player would pay. */
export function contractRoute(
  contract: Contract,
  engineLevel: number,
  rules: Rules = 'classic',
): { days: number; fuelCost: number } {
  const from = PLANET_MAP[contract.originPlanetId]
  const to = PLANET_MAP[contract.destinationPlanetId]
  if (!from || !to) return { days: 0, fuelCost: 0 }
  return {
    days: distanceBetween(from, to),
    fuelCost:
      rules === 'chill'
        ? fuelBill(Math.ceil(distanceBetween(from, to) * engineAtLevel(engineLevel).fuelPerLy), portPrice(from.id))
        : fuelCostBetween(contract.originPlanetId, contract.destinationPlanetId, engineLevel),
  }
}

/** The flight from wherever the ship is now to where a contract wants it. */
export function routeFromHere(
  state: GameState,
  contract: Contract,
): { days: number; fuelCost: number } {
  const from = PLANET_MAP[state.planetId]
  const to = PLANET_MAP[contract.destinationPlanetId]
  if (!from || !to) return { days: 0, fuelCost: 0 }
  return {
    days: distanceBetween(from, to),
    fuelCost: fuelCostBetween(state.planetId, contract.destinationPlanetId, engineRating(state.ship)),
  }
}

/** Contracts the player has taken on and not yet handed over. */
export function activeContracts(state: GameState): Contract[] {
  return state.contracts
    .filter((c) => c.status === 'accepted')
    .sort((a, b) => a.deadlineDay - b.deadlineDay)
}

/** How many of the player's active contracts want a load delivered to `planetId`. */
export function contractDests(state: GameState): Map<string, number> {
  const counts = new Map<string, number>()
  for (const contract of activeContracts(state)) {
    counts.set(contract.destinationPlanetId, (counts.get(contract.destinationPlanetId) ?? 0) + 1)
  }
  return counts
}

/** A long-haul fee paid for the road, so no hypergate takes its load. */
export const isLongHaul = (contract: Pick<Contract, 'id'>): boolean => contract.id.includes('#long')

/**
 * Settles the contract book against today's date: anything past its deadline
 * fails, and any offer an older save still lists is dropped.
 *
 * Called from `waitDay` and `travel`, so deadlines move on the same clock as
 * everything else and a jump that spans several days cannot log the same
 * failure twice - the contract is gone the first time it is processed, and a
 * second pass has nothing left to fail.
 */
export function settleContracts(state: GameState): GameState {
  let next = state
  for (const contract of state.contracts) {
    if (contract.status !== 'accepted') continue
    if (state.day <= contract.deadlineDay) continue
    // No penalty. The cargo is still in the hold and the credits are still in
    // the account: a missed delivery costs the fee, not the run.
    next = withLog(
      { ...next, contracts: next.contracts.filter((c) => c.id !== contract.id) },
      '❌',
      `${describeContract(contract).title} failed: the ${contract.quantity}× ${
        COMMODITY_MAP[contract.commodityId].name
      } did not reach ${planetName(contract.destinationPlanetId)} by Day ${contract.deadlineDay}.`,
    )
    next = {
      ...next,
      stats: { ...next.stats, contractsFailed: next.stats.contractsFailed + 1 },
    }
  }
  const contracts = next.contracts.filter((c) => c.status === 'accepted')
  return contracts.length === next.contracts.length ? next : { ...next, contracts }
}

/**
 * Hands a contract's load over at its destination.
 *
 * The cargo leaves the hold and the fee is credited. Nothing else happens: the
 * goods go to the client, not onto the local market, so no stock is restocked,
 * no price is knocked down and no trading profit is booked. `tradingProfit`
 * stays untouched and `contractRevenue` carries the fee - the two are different
 * facts about the run, and the cost of the goods has already been spent.
 */
export function deliverContract(
  state: GameState,
  contractIdToDeliver: string,
): { state: GameState; error?: string } {
  const contract = state.contracts.find((c) => c.id === contractIdToDeliver)
  if (!contract) return { state, error: 'That contract is no longer active.' }
  // The status check is what stops a completed or failed contract being claimed
  // a second time: both are removed from the save the moment they resolve, and
  // anything still here in another state is not owed anything.
  if (contract.status !== 'accepted') return { state, error: 'That contract is not active.' }
  if (!Number.isInteger(contract.quantity) || contract.quantity <= 0) {
    return { state, error: 'That contract is malformed.' }
  }
  if (!Number.isFinite(contract.reward) || contract.reward <= 0) {
    return { state, error: 'That contract is malformed.' }
  }
  if (state.planetId !== contract.destinationPlanetId) {
    return { state, error: `Deliver at ${planetName(contract.destinationPlanetId)}.` }
  }
  // The deadline day itself is still good: a contract running to Day 15 can be
  // handed over on Day 15. It fails on Day 16.
  if (state.day > contract.deadlineDay) return { state, error: 'That deadline has passed.' }

  const held = state.cargo[contract.commodityId] ?? 0
  if (held < contract.quantity) {
    return {
      state,
      error: `You need ${contract.quantity - held} more ${COMMODITY_MAP[contract.commodityId]?.name ?? contract.commodityId}.`,
    }
  }

  const remaining = held - contract.quantity
  // The basis is per unit, so taking part of a stack leaves the rest on exactly
  // the same basis and nothing to recalculate. Only an emptied line is dropped.
  const costBasis = { ...state.costBasis }
  if (remaining === 0) delete costBasis[contract.commodityId]

  return {
    // A premium that fell due on the way is taken out of the fee (#145).
    state: billPremiums({
      ...state,
      credits: state.credits + contract.reward,
      cargo: { ...state.cargo, [contract.commodityId]: remaining },
      costBasis,
      contracts: state.contracts.filter((c) => c.id !== contract.id),
      stats: {
        ...state.stats,
        contractRevenue: state.stats.contractRevenue + contract.reward,
        contractsCompleted: state.stats.contractsCompleted + 1,
      },
    }),
  }
}

/** Gives up a carried contract: no fee, no penalty, and the load stays aboard. */
export function dropContract(state: GameState, contractIdToDrop: string): { state: GameState; error?: string } {
  const contract = activeContracts(state).find((c) => c.id === contractIdToDrop)
  if (!contract) return { state, error: 'That contract is no longer active.' }
  return {
    state: withLog(
      { ...state, contracts: state.contracts.filter((c) => c.id !== contract.id) },
      '📜',
      `${describeContract(contract).title} dropped, at no cost.`,
    ),
  }
}

function planetName(planetId: string): string {
  return PLANET_MAP[planetId]?.name ?? planetId
}

/** "deliver 8 Medicine to Drax-7 by Day 19 for 850 cr", for the log. */
export function describeAcceptance(contract: Contract): string {
  return `deliver ${contract.quantity} ${COMMODITY_MAP[contract.commodityId]?.name ?? contract.commodityId} to ${planetName(
    contract.destinationPlanetId,
  )} by Day ${contract.deadlineDay} for ${contract.reward} cr`
}
