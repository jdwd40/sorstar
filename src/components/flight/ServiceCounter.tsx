import type { ActionResult } from '../../services/gameSession'
import type { StationService } from '../../services/stationService'
import type { GameState } from '../../types/game'

/**
 * The slot for one counter at a service berth, under its own heading.
 *
 * Shown once per service the stop has, and only while the ship rests in the
 * berth: not on the way in, and not once the player has pressed Leave. What is
 * for sale goes in here; the berth around it, its Leave button and the heading
 * are not the counter's business.
 *
 * To fill it:
 * - `game` with `stopId` is what the offers are read from: `fuelOffer(game,
 *   stopId)` for 'fuel', `repairOffer(game, stopId)` for 'garage'.
 * - Buy through `useGame()`, passing the offer id the button was drawn with, and
 *   hand the result to `answer`: it says a refusal aloud, as the other flight
 *   controls do.
 * - A purchase should check `stopSells(journey, stopId, service)` before it
 *   takes money. The offers know only that the ship is resting somewhere.
 * - Keep buttons at least `min-h-11` and the counter usable at 360 px.
 */
export interface ServiceCounterProps {
  service: StationService
  stopId: string
  game: GameState
  answer: (result: ActionResult) => ActionResult
}

export default function ServiceCounter({ service }: ServiceCounterProps) {
  return (
    <p className="text-slate-300">
      {service === 'fuel' ? 'The pumps are closed today.' : 'The workshop is closed today.'}
    </p>
  )
}
