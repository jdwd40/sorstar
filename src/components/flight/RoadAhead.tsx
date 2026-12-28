import type { RouteConditions } from '../../flight'
import { fmtDuration } from './roadText'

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
