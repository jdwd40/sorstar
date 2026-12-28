import { PLANET_MAP } from '../../data/gameData'
import { rescueOffers, type RescueOffer } from '../../services/fuelRescueService'
import type { GameState } from '../../types/game'
import { fmt, fmtMoney, fmtUnits } from '../../utils/format'

/** On the shoulder with nothing in the tank: the three ways on, and what each comes to. At least one can always be had. */
export default function RescuePanel({ game, take }: { game: GameState; take: (offer: RescueOffer) => void }) {
  const offers = rescueOffers(game)
  if (!game.journey || offers.length === 0) return null
  const to = PLANET_MAP[game.journey.destinationPlanetId].name
  return (
    <section aria-labelledby="rescue-title" className="rounded-lg border border-amber-400/40 bg-amber-950/40 p-3 text-sm text-slate-100">
      <h2 id="rescue-title" className="text-base font-bold text-white">
        Out of fuel
      </h2>
      <p role="status">
        You are safe on the shoulder. Choose how to go on to {to}. You still dock on Day{' '}
        {fmt(game.journey.departureDay + game.journey.gameDays)}.
      </p>
      <ul className="mt-3 space-y-2">
        {offers.map((offer) => (
          <li key={offer.kind} className="rounded-lg bg-slate-900/60 p-3">
            <h3 className="font-semibold text-white">{offer.title}</h3>
            {offer.refusal ? (
              <p className="text-slate-300">{offer.refusal}</p>
            ) : (
              <p className="num text-slate-200">
                {offer.where}. {fmtUnits(offer.units)} units, good for {offer.range.toFixed(1)} ly
                {offer.enough ? ': enough to go on' : ', which is not enough to get there'}. About{' '}
                {fmt(Math.round(offer.waitMs / 1000))} seconds.
              </p>
            )}
            <button onClick={() => take(offer)} disabled={offer.refusal !== null} className="btn-primary num mt-2 min-h-11 w-full">
              {offer.refusal
                ? 'Not available'
                : offer.price === 0
                  ? 'Use it'
                  : offer.owed === 0
                    ? `Pay ${fmtMoney(offer.price)}`
                    : offer.payNow === 0
                      ? `Bill me ${fmtMoney(offer.owed)} at port`
                      : `Pay ${fmtMoney(offer.payNow)}, ${fmtMoney(offer.owed)} at port`}
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}
