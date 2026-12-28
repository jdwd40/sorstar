/** Half a beat of an indicator or a beacon, in milliseconds: well under three flashes a second. */
const HALF_BEAT = 400

/**
 * Whether a flashing lamp is lit, by the flight's own clock, so it stops with
 * the flight. Always lit for someone who has asked for less movement.
 */
export const blinkAt = (elapsedMs: number, still: boolean): boolean => still || Math.floor(elapsedMs / HALF_BEAT) % 2 === 0
