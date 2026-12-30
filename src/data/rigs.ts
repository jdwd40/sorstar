import type { CabId, TrailerId } from '../types/game'

/**
 * What there is to drive (#176): a cab that pulls, and a trailer that holds.
 *
 * Each is bought and traded in by itself. Engine steps go with the cab and hold
 * steps with the trailer. Tank, fuel use and weight come from the pair. Any cab
 * pulls any trailer, and the pair fits the 40 by 20 m the road allows for.
 */

export interface CabSpec {
  id: CabId
  name: string
  /** What it is, in a few words. */
  className: string
  price: number
  /** Tonnes empty, before anything fitted. */
  tonnes: number
  tank: number
  /** On the engine's own figures. */
  fuel: number
  acceleration: number
  /** What the autopilot holds on open road, in m/s, with the engine at step 0 and at step 50. */
  cruise: readonly [number, number]
  /** Tonnes of trailer and load it takes before it slows down. */
  pull: number
}

export interface TrailerSpec {
  id: TrailerId
  name: string
  className: string
  price: number
  tonnes: number
  /** What its own tanks add to the cab's. */
  tank: number
  /** What hauling it does to the cab's fuel use. */
  fuel: number
  /** Bays for each bay the yard's hold ladder gives. */
  hold: number
}

/** More than the heaviest trailer and load there is: a double at step 50, full of metals, is 649 t. */
const ANYTHING = 700

export const CABS: Record<CabId, CabSpec> = {
  hopper: { id: 'hopper', name: 'Hopper', className: 'Day cab', price: 7_000, tonnes: 14, tank: 60, fuel: 1, acceleration: 1, cruise: [240, 270], pull: 100 },
  kite: { id: 'kite', name: 'Kite', className: 'Express cab', price: 16_000, tonnes: 8, tank: 60, fuel: 0.85, acceleration: 1.3, cruise: [258, 288], pull: 115 },
  atlas: { id: 'atlas', name: 'Atlas', className: 'Heavy tractor', price: 24_000, tonnes: 36, tank: 100, fuel: 1.2, acceleration: 0.75, cruise: [246, 276], pull: ANYTHING },
  meridian: { id: 'meridian', name: 'Meridian', className: 'Long-haul sleeper', price: 55_000, tonnes: 28, tank: 110, fuel: 1, acceleration: 1.15, cruise: [264, 290], pull: ANYTHING },
}

export const TRAILERS: Record<TrailerId, TrailerSpec> = {
  box: { id: 'box', name: 'Box trailer', className: 'One box', price: 5_000, tonnes: 10, tank: 0, fuel: 1, hold: 1 },
  long: { id: 'long', name: 'Long trailer', className: 'One long box', price: 14_000, tonnes: 17, tank: 10, fuel: 1.12, hold: 1.5 },
  double: { id: 'double', name: 'Double', className: 'Two boxes with a joint', price: 32_000, tonnes: 24, tank: 20, fuel: 1.25, hold: 2 },
}

export const STARTER_CAB: CabId = 'hopper'
export const STARTER_TRAILER: TrailerId = 'box'

/** The cab and trailer of a ship. One that does not say, or names one there is not, has the starters. */
export const cabOf = (ship: { cab?: CabId }): CabSpec => CABS[ship.cab ?? STARTER_CAB] ?? CABS[STARTER_CAB]
export const trailerOf = (ship: { trailer?: TrailerId }): TrailerSpec => TRAILERS[ship.trailer ?? STARTER_TRAILER] ?? TRAILERS[STARTER_TRAILER]

/** The pair in a few words. No two pairs share one, so insurers quote on it. */
export const rigClass = (cab: CabId, trailer: TrailerId): string => `${CABS[cab].className}, ${TRAILERS[trailer].name.toLowerCase()}`

/** How much of a cab's gain in cruise each ten engine steps have given. The first tell the most. */
const CRUISE_GAINED: readonly number[] = [0, 0.375, 0.625, 0.8125, 0.9375, 1]

/** What a cab cruises at on open road with nothing too heavy behind it, in m/s. */
export function cruiseAt(cab: Pick<CabSpec, 'cruise'>, engineStep: number): number {
  const at = Math.min(5, Math.max(0, engineStep / 10))
  const low = Math.floor(at)
  const gained = CRUISE_GAINED[low] + ((CRUISE_GAINED[low + 1] ?? 1) - CRUISE_GAINED[low]) * (at - low)
  return cab.cruise[0] + (cab.cruise[1] - cab.cruise[0]) * gained
}

/** The most a load past the pull rating can take off cruise and off acceleration, as shares. */
export const MOST_SLOWED = { cruise: 0.15, acceleration: 0.4 } as const
/** No load brings the cruise below this, in m/s. */
export const SLOWEST_CRUISE = 200

/** What is left of cruise and acceleration with this many tonnes behind the cab. All of both up to its rating. */
export function pulling(cab: Pick<CabSpec, 'pull'>, tonnes: number): { cruise: number; acceleration: number } {
  const over = tonnes > cab.pull ? 1 - cab.pull / tonnes : 0
  return { cruise: 1 - MOST_SLOWED.cruise * over, acceleration: 1 - MOST_SLOWED.acceleration * over }
}
