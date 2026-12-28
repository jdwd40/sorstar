import { useGame } from '../../context/GameContext'
import { counterOffers } from '../../services/counterService'
import type { StationService } from '../../services/stationService'
import type { ActionResult } from '../../services/gameSession'
import type { GameState } from '../../types/game'
import { fmtClock, fmtMoney } from '../../utils/format'
import { BuyButton } from './BuyButton'

/** The parts, kits, specials and freight notices at one counter of a berth. Nothing at all when there are none. */
export default function OfferCounter({ service, stopId, game, answer }: {
  service: StationService
  stopId: string
  game: GameState
  answer: (result: ActionResult) => ActionResult
}) {
  const { buyOffer } = useGame()
  const offers = counterOffers(game, stopId).filter((o) => o.counter === service)
  if (offers.length === 0) return service === 'freight' ? <p>No loads posted today.</p> : null
  return (
    <div className="space-y-3">
      {offers.map((offer) => (
        <div key={offer.kind} className="space-y-2">
          <p>
            <strong className="text-white">{offer.title}</strong>
            {offer.expiresInMs !== undefined && offer.expiresInMs > 0 && (
              <span className="num text-amber-200"> for another {fmtClock(offer.expiresInMs)}</span>
            )}
          </p>
          <p>
            {offer.detail}
            {offer.usual !== undefined && offer.usual > 0 && ` Usually ${fmtMoney(offer.usual)}.`}
          </p>
          <BuyButton
            refusal={offer.refusal}
            buy={() => answer(buyOffer(stopId, offer.id)).ok}
            bought={offer.kind === 'freight' ? 'Job taken.' : `Bought for ${fmtMoney(offer.cost)}.`}
          >
            {offer.kind === 'freight' ? 'Take the job' : offer.cost === 0 ? 'Buy' : `Buy, ${fmtMoney(offer.cost)}`}
          </BuyButton>
        </div>
      ))}
    </div>
  )
}
