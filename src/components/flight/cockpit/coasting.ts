import { roomToStop, type FlightRoute } from '../../../flight'
import type { FuelOutlook } from '../../../services/fuelRescueService'

/** This near the last place there is room to pull off, a missing shoulder or road works can already mean coasting in. */
const UNSURE_M = 4_000

export type DryEnd = 'shoulder' | 'either' | 'coast'

/**
 * What a tank that will not last comes to: a stop on the shoulder and a choice,
 * or, with no room left to pull off, coasting into port with nothing to choose
 * or to pay. Reckoned both at the speed being flown and at cruise.
 */
export function whenDry(
  { atSpeed, atCruise, toGo }: Pick<FuelOutlook, 'atSpeed' | 'atCruise' | 'toGo'>,
  route: FlightRoute,
  distance: number,
): DryEnd {
  if (toGo <= 0) return 'coast'
  const dryAt = (ly: number) => distance + (ly / toGo) * (route.length - distance)
  const past = (at: number) => at >= route.profile[2].startDistance && !roomToStop(route, at)
  if (past(dryAt(Math.min(atSpeed, atCruise)))) return 'coast'
  return past(dryAt(atCruise) + UNSURE_M) ? 'either' : 'shoulder'
}
