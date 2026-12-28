import type { GameState, Journey } from '../types/game'
import { withLog } from '../data/gameData'
import { placeCameras, placePatrols, type Camera, type FineReceipt, type FlightRoute, type Patrol } from '../flight'
import { routeConditions } from '../flight/conditions'

let last: { key: string; patrols: Patrol[] } | null = null

/** The patrols on a journey. Worked out from its seed, so there is nothing to save. */
export function journeyPatrols(route: FlightRoute, journey: Pick<Journey, 'seed'>): Patrol[] {
  const key = `${route.id}@${journey.seed}`
  if (last?.key !== key) last = { key, patrols: placePatrols(route, journey.seed) }
  return last.patrols
}

let posted: { key: string; cameras: Camera[] } | null = null

/** The cameras and radar on a journey, and the stretches where lane rules are not judged. */
export function journeyEnforcement(route: FlightRoute, journey: Pick<Journey, 'seed'>): { cameras: Camera[]; excused: (readonly [number, number])[] } {
  const key = `${route.id}@${route.rules}@${journey.seed}`
  if (posted?.key !== key) posted = { key, cameras: placeCameras(route, journey.seed) }
  const excused = route.rules === 'v7' ? [] : routeConditions(route, journey.seed).events.filter((e) => e.shut[0] + e.shut[1] > 0).map((e) => [e.warnAt, e.end] as const)
  return { cameras: posted.cameras, excused }
}

type Evidence = Pick<FineReceipt, 'speed' | 'speedLimit' | 'kind' | 'gap'>

/** "345 m/s in a 300 m/s limit": what was recorded, in the words used everywhere. */
export function measured(r: Evidence): string {
  const speed = `${Math.round(r.speed)} m/s in a ${r.speedLimit} m/s limit`
  switch (r.kind) {
    case 'clearance':
      return `passing with ${r.gap ?? 0} m of room at ${speed}`
    case 'weaving':
      return `weaving through traffic at ${speed}`
    case 'passed-left':
      return `overtaking on the left at ${speed}`
    default:
      return speed
  }
}

/** Who issued it. */
export const issuer = (r: Pick<FineReceipt, 'at'>): string =>
  r.at === 'camera' ? 'Speed camera' : r.at === 'radar' ? 'Patrol radar' : 'Space Patrol'

/** Writes each receipt into the flight log. The credits have already been taken. */
export function logFines(state: GameState, receipts: readonly FineReceipt[]): GameState {
  let next = state
  for (const receipt of receipts) {
    next = withLog(
      next,
      '🚓',
      receipt.charged > 0
        ? `${issuer(receipt)} fine: ${receipt.charged} cr for ${measured(receipt)}.`
        : `${issuer(receipt)} warning for ${measured(receipt)}. No fine: you need your credits for fuel.`,
    )
  }
  return next
}
