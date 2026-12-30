/** A contract as an older save carries one. The game makes no new ones (#179). */
import { PLANET_MAP, distanceBetween } from '../../src/data/gameData'
import type { Contract, GameState } from '../../src/types/game'

export function oldJob(state: GameState, over: Partial<Contract> = {}): Contract {
  const originPlanetId = over.originPlanetId ?? state.planetId
  const destinationPlanetId = over.destinationPlanetId ?? (originPlanetId === 'ironreach' ? 'eden' : 'ironreach')
  const slot = over.id ?? `${originPlanetId}#${state.day}#0`
  // In the order a loaded save has them, which some checks compare.
  return {
    id: slot,
    commodityId: 'food',
    quantity: 4,
    originPlanetId,
    destinationPlanetId,
    offeredDay: state.day,
    deadlineDay: state.day + distanceBetween(PLANET_MAP[originPlanetId], PLANET_MAP[destinationPlanetId]) + 3,
    reward: 200,
    status: 'accepted',
    ...over,
  }
}
