import type { GameState } from '../types/game'
import { withLog } from '../data/gameData'
import { hashString } from '../utils/hash'
import { conditionPercent, repairCost } from './engineConditionService'
import { balanceSheet } from './gameService'
import { rulesOf } from './journeyService'
import { ledgerId, settle } from './ledgerService'
import { buyStep, stepOffer } from './playerService'
import { berthOf, type StationService } from './stationService'

/**
 * What a service stop sells besides fuel and a full engine service: a part for
 * this ship, a care kit and now and then a special.
 *
 * Every offer is worked out from the save, named, and good for one purchase. All
 * of it is optional, and nothing here is ever bought by the autopilot. No stop
 * buys or sells market goods.
 */

/** How long a special stands once the ship has parked, in time spent at the berth. */
export const SPECIAL_MS = 60_000
export const SPECIAL_DISCOUNT = 0.25
/** One visit in this many has a special. */
const SPECIAL_EVERY = 3
/** Points of engine condition in a care kit, and its price beside a garage's for the same work. */
export const KIT_POINTS = 10
export const KIT_SHARE = 0.8
export type CounterKind = 'part' | 'kit' | 'special'

export interface CounterOffer {
  /** Good for one purchase. */
  id: string
  /** The counter it is sold at. */
  counter: StationService
  kind: CounterKind
  title: string
  detail: string
  /** Credits. */
  cost: number
  /** The usual price, on a special. */
  usual?: number
  /** Time left to take it. */
  expiresInMs?: number
  /** Why it cannot be had, in words for the player. Null when it can. */
  refusal: string | null
}

/** Everything on offer at the berth the ship is resting at, on the new rules. */
export function counterOffers(state: GameState, stopId: string): CounterOffer[] {
  const { journey } = state
  const berth = berthOf(journey)
  if (!journey || rulesOf(journey) !== 'chill' || berth?.stopId !== stopId) return []
  const { available } = balanceSheet(state)
  const visit = `${journey.id}/${stopId}`
  const sold = (what: string): number =>
    state.ledger.entries.filter((e) => e.id.startsWith(`${visit}/${what}#`)).length
  const id = (what: string, n = sold(what) + 1) => ledgerId.purchase(journey.id, stopId, what, n)
  const short = (cost: number) => (cost > available ? `Not enough credits (${cost} cr required).` : null)
  const condition = state.ship.engineCondition
  const percent = conditionPercent(condition)
  const offers: CounterOffer[] = []

  const part = stepOffer({ ...state, credits: available }, 'engine')
  offers.push({
    id: id('part', part.to),
    counter: 'garage',
    kind: 'part',
    title: `Engine part, step ${part.to}`,
    detail: part.engine
      ? `Burns ${part.engine.next.fuelPerLy} units a light year, down from ${part.engine.now.fuelPerLy}, from your next trip.`
      : '',
    cost: part.cost,
    refusal: part.refusal,
  })

  const better = Math.min(100, condition + KIT_POINTS)
  const kit = Math.ceil((repairCost(condition) - repairCost(better)) * KIT_SHARE)
  offers.push({
    id: id('kit'),
    counter: 'shop',
    kind: 'kit',
    title: 'Engine care kit',
    detail: percent < 100 ? `Engine condition from ${percent}% to ${conditionPercent(better)}%.` : `Mends up to ${KIT_POINTS}% of engine wear.`,
    cost: kit,
    refusal: kit === 0 ? 'The engine is already in full condition.' : short(kit),
  })

  const usual = repairCost(condition)
  if (hashString(`${visit}/special`) % SPECIAL_EVERY === 0 && (usual > 0 || sold('special') > 0)) {
    const cost = Math.ceil(usual * (1 - SPECIAL_DISCOUNT))
    const left = Math.max(0, SPECIAL_MS - (journey.roadside.manoeuvre?.stageMs ?? 0))
    offers.push({
      id: id('special', 1),
      counter: 'shop',
      kind: 'special',
      title: `Full engine service, ${SPECIAL_DISCOUNT * 100}% off`,
      detail: `Engine condition from ${percent}% to 100%.`,
      cost,
      usual,
      expiresInMs: left,
      refusal: sold('special') > 0 ? 'You have had this one.' : left === 0 ? 'That special has ended.' : short(cost),
    })
  }

  return offers
}

/** Buys the offer the player was shown, once. A second tap names an offer that has gone. */
export function buyCounterOffer(state: GameState, stopId: string, offerId: string): { state: GameState; error?: string } {
  const offer = counterOffers(state, stopId).find((o) => o.id === offerId)
  const { journey } = state
  if (!offer || !journey) return { state, error: 'That is no longer on offer.' }
  if (offer.refusal) return { state, error: offer.refusal }
  const { kind, cost, title } = offer
  const fitted = (s: GameState): GameState => {
    if (kind === 'part') {
      // The step takes its own price, and the ledger has already taken it.
      return buyStep({ ...s, credits: s.credits + cost }, 'engine', stepOffer(s, 'engine').to).state
    }
    const engineCondition = kind === 'special' ? 100 : Math.min(100, s.ship.engineCondition + KIT_POINTS)
    return { ...s, ship: { ...s.ship, engineCondition } }
  }
  const paid = settle(
    state,
    { id: offer.id, kind: kind === 'part' ? 'equipment' : 'service', amount: -cost, text: title, tripId: journey.id },
    fitted,
  )
  if (!paid.applied) return { state, error: paid.error ?? 'That is no longer on offer.' }
  return { state: withLog(paid.state, kind === 'part' ? '⚙️' : '🔧', `${title} for ${cost} cr.`) }
}
