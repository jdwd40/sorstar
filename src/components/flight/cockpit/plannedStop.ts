import { PUMP_MS, type FlightReadout } from '../../../flight'
import { journeyRoute } from '../../../services/journeyService'
import { itineraryOf } from '../../../services/pumpService'
import type { GameState } from '../../../types/game'

/**
 * How long until the ship leaves the berth by itself, in ms: set only while it
 * rests at a fuel stop the approved plan asked for, which ends when the pump is
 * done. Null at any other berth, where it waits for the player. The same test
 * the flight makes (`itinerary` and `stay` in `advanceRoadside`), read from the
 * save; it decides nothing.
 */
export function plannedStopLeftMs(game: GameState, now: Pick<FlightReadout, 'roadside' | 'distance'>): number | null {
  const { journey } = game
  const fuel = game.voyage?.fuel
  const berth = journey?.roadside.manoeuvre
  if (!journey || !fuel || fuel.stay || !now.roadside?.atBerth) return null
  if (!berth || berth.owner !== 'service' || berth.stage !== 'holding' || berth.leave) return null
  if (!itineraryOf(fuel, journeyRoute(journey), now.distance).includes(berth.refId)) return null
  return Math.max(0, PUMP_MS - berth.stageMs)
}
