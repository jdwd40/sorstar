import type { CabId, GameState, HullId, Ship, TrailerId } from '../types/game'
import { CABS, STARTER_CAB, STARTER_TRAILER, TRAILERS, rigClass } from '../data/rigs'

/**
 * Makes a cab and a trailer of the one ship an older save has (#177).
 *
 * Nothing gets worse. Each pair has at least the old ship's bays and tank, uses
 * no more fuel, weighs the same empty, so a flight under way handles as it did,
 * and lists for no less. What was paid towards the old ship is shared out
 * between the two by price, so net worth is the same to the credit. The steps
 * and every fitting are on the ship already and stay there.
 */
const RIG_FOR: Record<HullId, { was: string; cab: CabId; trailer: TrailerId }> = {
  starhopper: { was: 'Starhopper', cab: 'hopper', trailer: 'box' },
  kite: { was: 'Kite', cab: 'kite', trailer: 'box' },
  atlas: { was: 'Atlas', cab: 'atlas', trailer: 'double' },
}

const has = <T extends string>(table: Record<T, unknown>, id: unknown): id is T => typeof id === 'string' && Object.prototype.hasOwnProperty.call(table, id)
const credits = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0)

/** `tankUnits` is written for every pair but the starters: it is what an older build reads. */
export const tankFor = (cab: CabId, trailer: TrailerId): number | undefined =>
  cab === STARTER_CAB && trailer === STARTER_TRAILER ? undefined : CABS[cab].tank + TRAILERS[trailer].tank

export function toRig(state: GameState): GameState {
  const { hull, hullPaid, ...ship } = state.ship
  const known = has(CABS, ship.cab) && has(TRAILERS, ship.trailer)
  // An older tab may have traded ships in a save that has a cab and trailer. The player keeps the better of each.
  if (known && hull === undefined && hullPaid === undefined) return state

  const old = RIG_FOR[has(RIG_FOR, hull) ? hull : 'starhopper']
  const paid = credits(hullPaid)
  const cabPrice = CABS[old.cab].price
  const toCab = Math.min(cabPrice, Math.round((paid * cabPrice) / (cabPrice + TRAILERS[old.trailer].price)))
  let next: Ship = { ...ship, cab: old.cab, trailer: old.trailer, cabPaid: toCab, trailerPaid: paid - toCab }
  if (has(CABS, ship.cab) && CABS[ship.cab].price >= cabPrice) next = { ...next, cab: ship.cab, cabPaid: ship.cabPaid }
  if (has(TRAILERS, ship.trailer) && TRAILERS[ship.trailer].price >= TRAILERS[old.trailer].price) next = { ...next, trailer: ship.trailer, trailerPaid: ship.trailerPaid }

  const className = rigClass(next.cab!, next.trailer!)
  const { insurance } = state
  return {
    ...state,
    ship: {
      ...next,
      name: ship.name === old.was || !ship.name ? CABS[next.cab!].name : ship.name,
      className,
      // Never less than the save says it holds.
      ...(tankFor(next.cab!, next.trailer!) === undefined ? {} : { tankUnits: Math.max(credits(ship.tankUnits), tankFor(next.cab!, next.trailer!)!) }),
    },
    // The same ship under another name: a policy on it still stands.
    ...(insurance && Array.isArray(insurance.policies)
      ? { insurance: { ...insurance, policies: insurance.policies.map((p) => (p?.hull === ship.className ? { ...p, hull: className } : p)) } }
      : {}),
  }
}
