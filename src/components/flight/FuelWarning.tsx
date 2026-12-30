import { CRUISE_SPEED, cruiseOf, type FlightReadout } from '../../flight'
import { journeyRoute } from '../../services/journeyService'
import { whenDry, type DryEnd } from './cockpit/coasting'
import { outlookNow } from './cockpit/safety'
import type { FuelStop, GameState } from '../../types/game'
import { fmt, fmtMoney } from '../../utils/format'

const ly = (n: number): string => `${n.toFixed(1)} ly`

const NO_DEPOT: Record<DryEnd, string> = {
  shoulder: 'When it runs out you stop on the shoulder and choose how to get more.',
  either: 'When it runs out you stop on the shoulder and choose how to get more, or coast into port if there is no room to stop.',
  coast: 'You will coast the last stretch into port, at no charge.',
}

interface FuelWarningProps {
  game: GameState
  now: FlightReadout
  approve: (stop: FuelStop) => void
}

/** Says when the fuel will not last, what slowing down would do, and what a stop would cost. Quiet otherwise. The warning strip announces it: these figures move all the time. */
export default function FuelWarning({ game, now, approve }: FuelWarningProps) {
  const outlook = outlookNow(game, now)
  if (!outlook?.warning) return null
  const { stop } = outlook
  return (
    <div className="rounded-lg border border-amber-400/40 bg-amber-950/40 p-3 text-sm text-amber-100">
      {outlook.warning === 'slow-down' ? (
        <p>
          At this speed your fuel lasts {ly(outlook.atSpeed)} of the {ly(outlook.toGo)} to go. Slow to {fmt(game.journey ? cruiseOf(journeyRoute(game.journey)) : CRUISE_SPEED)} m/s, or hand back
          to the autopilot, and you get there.
        </p>
      ) : (
        <p>
          Your fuel runs out {ly(Math.max(0.1, outlook.toGo - outlook.atCruise))} short, even at cruise.{' '}
          {stop ? `${stop.name} is the last fuel you can reach.` : `There is no depot in reach. ${NO_DEPOT[whenDry(outlook, journeyRoute(game.journey!), now.distance)]}`}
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
