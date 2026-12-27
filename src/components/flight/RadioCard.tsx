import { COMMODITY_MAP } from '../../data/gameData'
import { radioCall, radioReply } from '../../services/radioService'
import { describeContract } from '../../services/contractService'
import type { GameState } from '../../types/game'
import { fmt, fmtClock, fmtMoney } from '../../utils/format'

interface RadioCardProps {
  game: GameState
  /** Where the ship is on the timetable now, which is ahead of the last save. */
  atMs: number
  answer: (callId: string, accept: boolean) => void
}

/**
 * A call on the air, if there is one. It asks nothing: left alone it goes away
 * by itself, and it never takes the keyboard or covers the flight.
 */
export default function RadioCard({ game, atMs, answer }: RadioCardProps) {
  const journey = game.journey
  if (!journey) return null
  const call = radioCall(game, atMs)
  const reply = call ? null : radioReply(journey, atMs)

  return (
    <div role="status">
      {call && (
        <section
          aria-label={`Radio call: ${call.title}`}
          className="space-y-2 rounded-lg border border-cyan-400/30 bg-cyan-500/10 p-3 text-sm text-slate-200"
        >
          <div className="flex items-baseline justify-between gap-3">
            <h2 className="font-bold text-white">
              <span aria-hidden="true">{call.icon}</span> {call.title}
            </h2>
            {/* Not announced: a live region would read out every second of it. */}
            <span className="num shrink-0 text-xs text-slate-300" aria-hidden="true">
              fades in {fmtClock(call.untilMs - atMs)}
            </span>
          </div>
          <p>{call.description}</p>
          <ul className="space-y-0.5 text-slate-300">
            <li>
              {call.goods
                ? `${fmt(call.goods.units)}× ${COMMODITY_MAP[call.goods.commodityId].name} at ${fmtMoney(call.goods.unitPrice)} each, ${fmtMoney(call.cost)} in all.`
                : `${call.detail} ${call.cost > 0 ? `Costs ${fmtMoney(call.cost)}.` : 'No charge.'}`}
            </li>
            {call.risk && <li>{call.risk}</li>}
            <li className={call.mayDelayDays > 0 ? 'text-amber-200' : undefined}>
              {call.mayDelayDays > 0
                ? `May dock ${fmt(call.mayDelayDays)} day later.`
                : 'No delay.'}
            </li>
            {call.wouldMiss.map((contract) => (
              <li key={contract.id} className="text-amber-200">
                A day late would miss {describeContract(contract).title}, due Day {fmt(contract.deadlineDay)}.
              </li>
            ))}
            {call.blockedReason && <li className="text-rose-200">{call.blockedReason}</li>}
          </ul>
          <div className="flex gap-2">
            <button onClick={() => answer(call.id, false)} className="btn-ghost min-h-11 flex-1">
              Ignore
            </button>
            <button
              onClick={() => answer(call.id, true)}
              disabled={call.blockedReason !== undefined}
              className="btn-primary min-h-11 flex-1"
            >
              {call.label}
            </button>
          </div>
        </section>
      )}
      {reply && (
        <p className="rounded-lg border border-emerald-400/30 bg-emerald-500/10 p-3 text-sm text-emerald-100">
          {reply.summary}
        </p>
      )}
    </div>
  )
}
