import type { GameState, Journey } from '../types/game'
import { withLog } from '../data/gameData'
import { placePatrols, type FineReceipt, type FlightRoute, type Patrol } from '../flight'

let last: { key: string; patrols: Patrol[] } | null = null

/** The patrols on a journey. Worked out from its seed, so there is nothing to save. */
export function journeyPatrols(route: FlightRoute, journey: Pick<Journey, 'seed'>): Patrol[] {
  const key = `${route.id}@${journey.seed}`
  if (last?.key !== key) last = { key, patrols: placePatrols(route, journey.seed) }
  return last.patrols
}

/** "345 m/s in a 300 m/s limit": what was measured, in the words used everywhere. */
export const measured = (r: Pick<FineReceipt, 'speed' | 'speedLimit'>): string =>
  `${Math.round(r.speed)} m/s in a ${r.speedLimit} m/s limit`

/** Writes each receipt into the flight log. The credits have already been taken. */
export function logFines(state: GameState, receipts: readonly FineReceipt[]): GameState {
  let next = state
  for (const receipt of receipts) {
    next = withLog(
      next,
      '🚓',
      receipt.charged > 0
        ? `Space Patrol fine: ${receipt.charged} cr for ${measured(receipt)}.`
        : `Space Patrol warning for ${measured(receipt)}. No fine: you need your credits for fuel.`,
    )
  }
  return next
}
