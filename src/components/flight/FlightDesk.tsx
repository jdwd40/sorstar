import { engineRating } from '../../services/shipService'
import { useId, useMemo, useRef, useState } from 'react'
import { PLANETS, PLANET_MAP, distanceBetween } from '../../data/gameData'
import { liveEtaMs, routeConditions, type FlightReadout } from '../../flight'
import { describeContract } from '../../services/contractService'
import { conditionPercent, overtakingMultiplier } from '../../services/engineConditionService'
import { planTrip } from '../../services/fuelService'
import { journeyRoute } from '../../services/journeyService'
import { flightManifest } from '../../services/manifestService'
import { quoteTripFuel } from '../../services/propulsionService'
import { hasPrepaidFuel, shipTank } from '../../services/serviceStop'
import type { FuelStop, GameState } from '../../types/game'
import { fmt, fmtClock, fmtMoney } from '../../utils/format'
import { IconCargo } from '../ui/Icons'
import FuelLine from './FuelLine'
import FuelWarning from './FuelWarning'
import RadioCard from './RadioCard'

interface FlightDeskProps {
  game: GameState
  now: FlightReadout
  answerCall: (callId: string, accept: boolean) => void
  markPlanet: (planetId: string | null) => void
  /** Adds the fuel stop the player was shown. */
  approveStop: (stop: FuelStop) => void
  /** Hands the ship over before the pilot looks down to read. */
  engageAutopilot: () => void
}

const signed = (n: number): string => `${n < 0 ? '-' : '+'}${fmtMoney(Math.abs(n))}`

/**
 * The trader's side of the bridge: radio calls, and the ship's papers for
 * anyone who wants them. Reading only. Closed, it is one button.
 */
export default function FlightDesk({ game, now, answerCall, markPlanet, approveStop, engageAutopilot }: FlightDeskProps) {
  const [open, setOpen] = useState(false)
  const toggle = useRef<HTMLButtonElement>(null)
  const id = useId()
  const manifest = useMemo(() => (open ? flightManifest(game) : null), [open, game])
  const journey = game.journey
  const conditions = useMemo(() => (journey ? routeConditions(journeyRoute(journey), journey.seed) : null), [journey])
  if (!journey || !conditions) return null

  const atMs = journey.scheduledMs - now.standardRemainingMs
  const to = PLANET_MAP[journey.destinationPlanetId]

  const show = () => {
    if (journey.control === 'manual') engageAutopilot()
    setOpen(true)
  }
  const close = () => {
    setOpen(false)
    toggle.current?.focus({ preventScroll: true })
    document.getElementById('flight-title')?.scrollIntoView({ block: 'center' })
  }

  /** Credits due for a trip on from here, after what will still be in the tank. */
  const fuelOn = (planetId: string) =>
    now.fuel
      ? planTrip({
          route: journeyRoute({ originPlanetId: to.id, destinationPlanetId: planetId, rules: journey.rules }),
          ship: game.ship,
          aboard: Math.max(0, now.fuel.arrival),
          credits: game.credits,
          choice: 'enough',
        }).total
      : quoteTripFuel({
      fromId: to.id,
      toId: planetId,
      engineLevel: engineRating(game.ship),
      stored: game.ship.propulsionUnits,
    }).cashDue

  return (
    <div className="space-y-3">
      {hasPrepaidFuel(game) && <FuelLine tank={shipTank(game, now.progress)} to={to.name} />}
      {conditionPercent(game.ship.engineCondition) < 100 && (
        <p className="num text-sm text-amber-200">
          Engine at {conditionPercent(game.ship.engineCondition)}%. By hand it builds speed at{' '}
          {Math.floor(overtakingMultiplier(game.ship.engineCondition) * 100)}% of normal. Autopilot is not affected.
        </p>
      )}

      <FuelWarning game={game} now={now} approve={approveStop} />

      <RadioCard
        game={game}
        atMs={atMs}
        answer={(callId, accept) => {
          answerCall(callId, accept)
          // The button pressed has gone with the call.
          toggle.current?.focus({ preventScroll: true })
        }}
      />

      <button
        ref={toggle}
        onClick={() => (open ? close() : show())}
        aria-expanded={open}
        aria-controls={id}
        className="btn-ghost flex min-h-11 w-full items-center justify-center gap-2"
      >
        <IconCargo className="h-4 w-4" />
        {open ? 'Close cargo papers' : 'Cargo papers'}
      </button>

      <div id={id} hidden={!open} className="space-y-4 text-sm text-slate-200">
        {manifest && (
          <>
            <dl className="grid grid-cols-2 gap-x-4 gap-y-1">
              <dt className="text-slate-300">Bound for</dt>
              <dd className="text-right font-semibold text-white">{to.name}</dd>
              <dt className="text-slate-300">Docks in</dt>
              <dd className="num text-right font-semibold text-white">
                {fmtClock(liveEtaMs(now, conditions))}, Day {fmt(manifest.arriveDay)}
              </dd>
              <dt className="text-slate-300">Fuel paid</dt>
              <dd className="num text-right font-semibold text-white">{fmtMoney(journey.fuelPaid)}</dd>
            </dl>

            <section aria-labelledby={`${id}-hold`}>
              <h2 id={`${id}-hold`} className="panel-heading mb-2">
                On the trailer
              </h2>
              {manifest.lines.length === 0 && <p className="text-slate-300">Nothing aboard.</p>}
              <ul className="space-y-1.5">
                {manifest.lines.map(({ commodity, qty, costBasis, forecast }) => (
                  <li key={commodity.id} className="rounded-lg bg-slate-900/50 px-3 py-2">
                    <div className="flex items-baseline justify-between gap-3">
                      <span className="font-medium text-white">
                        <span aria-hidden="true">{commodity.icon}</span> {commodity.name}{' '}
                        <span className="num text-slate-300">×{fmt(qty)}</span>
                      </span>
                      <span className="num text-slate-300">cost {fmtMoney(costBasis)} each</span>
                    </div>
                    {forecast && (
                      <div className="num mt-0.5 flex justify-between gap-3 text-xs text-slate-300">
                        <span>
                          est. {fmtMoney(forecast.low.unitPrice)}–{fmtMoney(forecast.high.unitPrice)} each
                        </span>
                        <span>est. sale {fmtMoney(forecast.expected.proceeds)}</span>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
              {manifest.total ? (
                <div className="mt-2 rounded-lg border border-indigo-400/20 p-3">
                  <div className="flex justify-between gap-3">
                    <span>Estimated sale at {to.name}</span>
                    <span className="num whitespace-nowrap font-semibold text-white">{fmtMoney(manifest.total.expected)}</span>
                  </div>
                  <div className="mt-0.5 flex justify-between gap-3">
                    <span>Estimated margin</span>
                    <span className="num font-semibold text-white">
                      {signed(manifest.total.low - manifest.total.paid)} to{' '}
                      {signed(manifest.total.high - manifest.total.paid)}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-slate-300">
                    A forecast. The market sets its price when you dock, and fuel is not counted.
                  </p>
                </div>
              ) : (
                manifest.lines.length > 0 && (
                  <p className="mt-2 text-xs text-slate-300">
                    Sale forecasts need a Navigation Array, fitted from the Truck tab when docked.
                  </p>
                )
              )}
            </section>

            {manifest.deliveries.length > 0 && (
              <section aria-labelledby={`${id}-jobs`}>
                <h2 id={`${id}-jobs`} className="panel-heading mb-2">
                  Deliveries promised
                </h2>
                <ul className="space-y-1.5">
                  {manifest.deliveries.map(({ contract, short, here, late }) => (
                    <li key={contract.id} className="rounded-lg bg-slate-900/50 px-3 py-2">
                      <div className="flex items-baseline justify-between gap-3">
                        <span className="font-medium text-white">{describeContract(contract).title}</span>
                        <span className="num">{fmtMoney(contract.reward)}</span>
                      </div>
                      <div className={`mt-0.5 text-xs ${late || short > 0 ? 'text-amber-200' : 'text-slate-300'}`}>
                        {PLANET_MAP[contract.destinationPlanetId].name}, due Day {fmt(contract.deadlineDay)}.{' '}
                        {short > 0 ? `${fmt(short)} short. ` : 'Load aboard. '}
                        {here && (late ? 'You will dock too late.' : 'Hand it over when you dock.')}
                      </div>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            <div>
              <label htmlFor={`${id}-mark`} className="panel-heading mb-2 block">
                Where to next
              </label>
              <select
                id={`${id}-mark`}
                value={game.markedPlanetId ?? ''}
                onChange={(e) => markPlanet(e.target.value || null)}
                className="min-h-11 w-full rounded-lg border border-slate-600 bg-slate-900 px-3 text-base text-white"
              >
                <option value="">Not decided</option>
                {PLANETS.filter((p) => p.id !== to.id).map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({fmt(distanceBetween(to, p))} ly,{' '}
                    {fmtMoney(fuelOn(p.id))} fuel)
                  </option>
                ))}
              </select>
              <p className="mt-1 text-xs text-slate-300">A reminder for the Travel tab. It books nothing.</p>
            </div>

            <button onClick={close} className="btn-primary min-h-11 w-full">
              Back to the flight
            </button>
          </>
        )}
      </div>
    </div>
  )
}
