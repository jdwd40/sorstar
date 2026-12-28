import { eventAhead, type FlightReadout, type RouteConditions } from '../../flight'
import { fmt, fmtDuration } from './roadText'
import { warningText } from './hazards'

interface RoadAheadProps {
  now: FlightReadout
  conditions: RouteConditions
}

/**
 * What is in the way, from its first board until the ship is past it. Read out
 * once when it changes; the distance counts down silently beside it. Laid over
 * the top of the picture: give it a positioned parent.
 */
export default function RoadAhead({ now, conditions }: RoadAheadProps) {
  const event = eventAhead(conditions.events, now.distance, now.elapsedMs)
  const away = event ? event.start - now.distance : 0
  return (
    <div role="status" className="pointer-events-none absolute inset-x-2 top-2">
      {event && (
        <p className="flex items-baseline justify-between gap-3 rounded-lg border border-amber-400/60 bg-slate-950/85 px-3 py-1.5 text-sm font-semibold text-amber-100">
          <span>{warningText(event, now.distance)}</span>
          <span aria-hidden="true" className="num shrink-0">
            {away > 0 ? fmt(away) : `${fmt(event.end - now.distance)} left`}
          </span>
        </p>
      )}
    </div>
  )
}

/** The road before booking: the hour, how busy it is, what is in the way and what that may cost. */
export function RoadConditionsLine({ conditions }: { conditions: RouteConditions }) {
  const [least, most] = conditions.delayS
  return (
    <div
      className={`mb-4 rounded-lg border px-3 py-2 text-sm ${
        conditions.events.length > 0 ? 'border-amber-400/40 bg-amber-500/10 text-amber-100' : 'border-indigo-400/20 bg-slate-900/50 text-slate-200'
      }`}
    >
      <h3 className="panel-heading mb-1">On the road</h3>
      <p>{conditions.headline}.</p>
      <p className="num mt-0.5 text-xs">
        {conditions.events.length > 0
          ? `Allow ${least < most ? `${fmtDuration(least)} to ` : ''}${fmtDuration(most)} more. It never changes the day you arrive.`
          : 'No delays expected.'}
      </p>
    </div>
  )
}
