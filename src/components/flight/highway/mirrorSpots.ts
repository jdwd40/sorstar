import type { MirrorQuality } from './viewPrefs'

/** Where a mirror is on the glass, in CSS pixels from its top left, and which side of the truck it hangs on. */
export interface MirrorSpot {
  side: 'left' | 'right' | 'middle'
  x: number
  y: number
  width: number
  height: number
}

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value))

/** Narrower than this there is room for one door mirror: the one to look in before pulling out. */
const BOTH = 560

/**
 * The mirrors that fit on glass this size. From the seat, one on each door;
 * from outside, one small picture of the road behind.
 */
export function mirrorSpots(seat: boolean, passing: 'left' | 'right', width: number, height: number): MirrorSpot[] {
  const at = (side: MirrorSpot['side'], hand: 'left' | 'right', w: number, h: number): MirrorSpot => {
    // Clear of the pillar, with room for its arm.
    const edge = Math.round(clamp(width * 0.032, 16, 40))
    return { side, x: hand === 'left' ? edge : width - edge - w, y: Math.round(clamp(height * 0.075, 12, 34)), width: w, height: h }
  }
  if (!seat) {
    const w = Math.round(clamp(width * 0.24, 132, 280))
    return [at('middle', passing, w, Math.round(Math.min(w / 1.7, height * 0.42)))]
  }
  const both = width >= BOTH
  const w = Math.round(clamp(width * (both ? 0.2 : 0.34), 116, 260))
  const h = Math.round(Math.min(w / 1.25, height * (both ? 0.5 : 0.44)))
  return both ? [at('left', 'left', w, h), at('right', 'right', w, h)] : [at(passing, passing, w, h)]
}

/** How many frames go by for each one a mirror is drawn in, and how sharp it is. */
export const MIRROR_PACE: Record<Exclude<MirrorQuality, 'off'>, { every: number; sharp: number }> = {
  full: { every: 2, sharp: 1 },
  low: { every: 4, sharp: 0.66 },
}
