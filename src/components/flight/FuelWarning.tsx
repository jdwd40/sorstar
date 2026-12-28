import { CRUISE_SPEED, type FlightReadout } from '../../flight'
import { fuelOutlook } from '../../services/fuelRescueService'
import type { FuelStop, GameState } from '../../types/game'
import { fmt, fmtMoney } from '../../utils/format'

const ly = (n: number): string => `${n.toFixed(1)} ly`

interface FuelWarningProps {
  game: GameState
  now: FlightReadout
  approve: (stop: FuelStop) => void
}

/** Says when the fuel will not last, what slowing down would do, and what a stop would cost. Quiet otherwise. */
export default function FuelWarning({ game, now, approve }: FuelWarningProps) {
  // The save in hand is a little behind the ship; the figures are for where it is now.
  const { journey } = game
  if (!journey || now.roadside?.owned) return null
  const at = { ...game, journey: { ...journey, flight: { ...journey.flight, distance: now.distance, speed: now.speed, lane: now.lane } } }
  const fuel = game.voyage?.fuel
  const seen = fuel && now.fuel ? { ...at, voyage: { ...game.voyage!, fuel: { ...fuel, effort: now.fuel.effort, coasted: now.fuel.coasted } } } : at
  const outlook = fuelOutlook(seen, now.speed / CRUISE_SPEED)
  if (!outlook?.warning) return null
  const { stop } = outlook
  return (
    <div role="status" className="rounded-lg border border-amber-400/40 bg-amber-950/40 p-3 text-sm text-amber-100">
      {outlook.warning === 'slow-down' ? (
        <p>
          At this speed your fuel lasts {ly(outlook.atSpeed)} of the {ly(outlook.toGo)} to go. Slow to {fmt(CRUISE_SPEED)} m/s, or hand back
          to the autopilot, and you get there.
        </p>
      ) : (
        <p>
          Your fuel runs out {ly(Math.max(0.1, outlook.toGo - outlook.atCruise))} short, even at cruise.{' '}
          {stop ? `${stop.name} is the last fuel you can reach.` : 'There is no depot in reach. When it runs out you stop on the shoulder and choose how to get more.'}
        </p>
      )}
      {stop && (
        <button onClick={() => approve(stop)} disabled={!stop.affordable} className="btn-primary num mt-2 min-h-11 w-full">
          {stop.affordable
            ? `Stop at ${stop.name}: ${fmt(stop.units)} units, ${fmtMoney(stop.cost)}`
            : `${stop.name}: ${fmtMoney(stop.cost)} is more than you have`}
        </button>
      )}
    </div>
  )
}
