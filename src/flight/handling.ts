/**
 * What a load does to how the ship answers: how fast it builds speed, how hard
 * it can brake, and how quickly it slides into the next lane. Each is a share of
 * what the empty ship does. Top speed is not here: a heavy ship reaches it later
 * and holds it just the same.
 */
export interface Handling {
  acceleration: number
  braking: number
  /** Speed across the lanes. Half of it takes twice as long. */
  slide: number
}

/** The empty ship, and every flight on the old rules. */
export const UNLADEN: Handling = { acceleration: 1, braking: 1, slide: 1 }

/** The most a load can ever take away, however heavy. */
export const MOST_LOST: Handling = { acceleration: 0.5, braking: 0.4, slide: 0.4 }

/**
 * Handling for a load weighing `ratio` times the empty ship. The first tonnes
 * tell the most, and no load costs more than `MOST_LOST`.
 */
export function handlingFor(ratio: number): Handling {
  const felt = Number.isFinite(ratio) && ratio > 0 ? ratio / (1 + ratio) : 0
  return {
    acceleration: 1 - MOST_LOST.acceleration * felt,
    braking: 1 - MOST_LOST.braking * felt,
    slide: 1 - MOST_LOST.slide * felt,
  }
}
