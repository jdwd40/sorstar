import { useId, useRef, useState, type ReactNode } from 'react'
import { PLANET_MAP } from '../../data/gameData'
import { useGame } from '../../context/GameContext'
import type { ActionResult } from '../../services/gameSession'
import { FUEL_PACK_UNITS, ORIGIN_UNIT_PRICE } from '../../services/propulsionService'
import { fuelOffer, repairOffer } from '../../services/serviceStop'
import type { StationService } from '../../services/stationService'
import type { GameState } from '../../types/game'
import { fmt, fmtMoney, fmtPrice } from '../../utils/format'
import FuelLine from './FuelLine'

/**
 * One counter at a service berth, under its own heading.
 *
 * Shown once per service the stop has, and only while the ship rests in the
 * berth. The offer it draws is the offer it buys: the same call gives the price,
 * the reason it cannot be had, and the id that is good for one payment.
 */
export interface ServiceCounterProps {
  service: StationService
  stopId: string
  game: GameState
  answer: (result: ActionResult) => ActionResult
}

/**
 * Taps this close together are one tap. The next offer is drawn straight after a
 * purchase, under the same finger, so its new id alone would not stop a double tap.
 */
const SAME_TAP_MS = 600

const percent = (share: number): string => `${Math.floor(share * 100)}%`

/**
 * The one button of a counter. It never leaves the page or goes dead to the
 * keyboard, because it is what the player last touched: when there is nothing to
 * buy it says why and does nothing.
 */
function BuyButton({ refusal, buy, bought, children }: {
  refusal: string | null
  /** Pays. True if it went through. */
  buy: () => boolean
  /** What to say once it has. */
  bought: string
  children: ReactNode
}) {
  const id = useId()
  const paidAt = useRef(-Infinity)
  const [said, setSaid] = useState('')

  const press = () => {
    if (refusal || performance.now() - paidAt.current < SAME_TAP_MS) return
    if (!buy()) return
    paidAt.current = performance.now()
    setSaid(bought)
  }

  return (
    <>
      <button
        onClick={press}
        // A key held down is one press.
        onKeyDown={(e) => e.repeat && e.preventDefault()}
        aria-disabled={refusal !== null}
        aria-describedby={refusal ? id : undefined}
        className={`btn-primary min-h-11 w-full ${refusal ? 'cursor-not-allowed opacity-50' : ''}`}
      >
        {children}
      </button>
      {refusal && (
        <p id={id} className="text-amber-200">
          {refusal}
        </p>
      )}
      <p role="status" className="text-emerald-200">
        {said}
      </p>
    </>
  )
}

function FuelCounter({ stopId, game, answer }: ServiceCounterProps) {
  const { buyFuel } = useGame()
  const offer = fuelOffer(game, stopId)
  if (!offer || !game.journey) return null
  return (
    <div className="space-y-2">
      <p>
        {fmt(offer.units)} units for {fmtMoney(offer.cost)}
        {offer.price === undefined
          ? `. A port charges ${fmtMoney(FUEL_PACK_UNITS * ORIGIN_UNIT_PRICE)}. It goes toward your next trip.`
          : `, at ${fmtPrice(offer.price)} a unit. What this trip does not burn stays in the tank.`}
      </p>
      <FuelLine tank={offer.tank} to={PLANET_MAP[game.journey.destinationPlanetId].name} />
      <BuyButton
        refusal={offer.refusal}
        buy={() => answer(buyFuel(stopId, offer.id)).ok}
        bought={`Bought ${fmt(offer.units)} units for ${fmtMoney(offer.cost)}.`}
      >
        Buy {fmt(offer.units)} units, {fmtMoney(offer.cost)}
      </BuyButton>
    </div>
  )
}

function GarageCounter({ stopId, game, answer }: ServiceCounterProps) {
  const { repairEngine } = useGame()
  const offer = repairOffer(game, stopId)
  if (!offer) return null
  const healthy = offer.cost === 0
  return (
    <div className="space-y-2">
      {healthy ? (
        <p>Engine at {fmt(offer.conditionNow)}%. Autopilot never wears it. Long hard flying by hand does.</p>
      ) : (
        <>
          <dl className="num grid grid-cols-[1fr_auto] gap-x-3 gap-y-1">
            <dt>Engine condition</dt>
            <dd className="font-semibold text-white">
              {fmt(offer.conditionNow)}% to {fmt(offer.conditionAfter)}%
            </dd>
            <dt>Overtaking acceleration</dt>
            <dd className="font-semibold text-white">
              {percent(offer.accelerationNow)} to {percent(offer.accelerationAfter)}
            </dd>
          </dl>
          <p>You can skip it. The autopilot flies and docks the same either way.</p>
        </>
      )}
      <BuyButton
        refusal={offer.refusal}
        buy={() => answer(repairEngine(stopId, offer.id)).ok}
        bought={`Engine serviced for ${fmtMoney(offer.cost)}.`}
      >
        {healthy ? 'Service engine' : `Service engine, ${fmtMoney(offer.cost)}`}
      </BuyButton>
    </div>
  )
}

export default function ServiceCounter(props: ServiceCounterProps) {
  return props.service === 'fuel' ? <FuelCounter {...props} /> : <GarageCounter {...props} />
}
