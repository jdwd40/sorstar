import type { CommodityId, RecoveryReport } from '../types/game'
import type { LossName } from '../types/incident'
import { COMMODITY_MAP } from '../data/gameData'
import { INSURERS } from '../services/insuranceService'
import { fmt, fmtMoney } from '../utils/format'

const LINE: readonly [LossName, string][] = [
  ['recovery', 'Tow'],
  ['ownRepairs', 'Your repairs'],
  ['thirdParty', "Other side's costs"],
  ['fines', 'Fines'],
]

const FAULT = { player: 'You were at fault', npc: 'The other side was at fault', unresolved: 'Fault not settled' } as const

/** What a collision came to, line by line: each cost, who met it, and what is left for the player. */
export default function RecoveryStatement({ report, insurerId }: { report: RecoveryReport; insurerId: string | null }) {
  const { claim, statement, incident } = report
  const insurer = INSURERS.find((i) => i.id === insurerId)?.name ?? 'your insurer'
  const lost = Object.entries(statement.cargoUnits) as [CommodityId, number][]
  return (
    <section aria-labelledby="recovery-statement" className="mb-4 rounded-lg border border-amber-400/30 bg-amber-950/30 p-3 text-sm text-slate-100">
      <h3 id="recovery-statement" className="panel-heading mb-1">
        Collision statement
      </h3>
      <p>
        {FAULT[incident.fault]}. {incident.reason}
      </p>
      <dl className="num mt-2 grid grid-cols-[1fr_auto] gap-x-4 gap-y-1">
        {LINE.filter(([name]) => claim.lines[name].gross > 0).map(([name, label]) => {
          const { gross, covered, byOther } = claim.lines[name]
          return (
            <div key={name} className="contents">
              <dt>
                {label}
                {covered > 0 && <span className="block text-xs text-emerald-200">{insurer} pays {fmtMoney(covered)}</span>}
                {byOther > 0 && <span className="block text-xs text-emerald-200">The other side pays {fmtMoney(byOther)}</span>}
              </dt>
              <dd className="text-right">{fmtMoney(gross)}</dd>
            </div>
          )
        })}
        <dt className="font-semibold text-white">{report.owed > 0 ? 'You pay now' : 'You pay'}</dt>
        <dd className="text-right font-semibold text-white">{fmtMoney(report.paid)}</dd>
        {report.owed > 0 && (
          <>
            <dt className="font-semibold text-white">Still owed</dt>
            <dd className="text-right font-semibold text-white">{fmtMoney(report.owed)}</dd>
          </>
        )}
      </dl>
      {report.owed > 0 && (
        <p className="mt-2 text-xs text-slate-300">
          You keep the fare out of port. Half of each sale goes to the rest until it is paid, or pay sooner on the Ship tab.
        </p>
      )}
      {lost.length > 0 && (
        // Goods already paid for: a loss, but nothing to pay here.
        <div className="num mt-3 border-t border-amber-400/30 pt-2">
          <p>Cargo lost: {lost.map(([id, units]) => `${fmt(units)} ${COMMODITY_MAP[id].name}`).join(', ')}.</p>
          <p className="text-slate-300">
            It cost you {fmtMoney(claim.lines.cargoLoss.gross)} when you bought it, and is not part of the bill.
          </p>
          {claim.lines.cargoLoss.covered > 0 && <p className="text-emerald-200">You are paid {fmtMoney(claim.lines.cargoLoss.covered)} for it by {insurer}.</p>}
          {claim.lines.cargoLoss.byOther > 0 && <p className="text-emerald-200">You are paid {fmtMoney(claim.lines.cargoLoss.byOther)} for it by the other side.</p>}
        </div>
      )}
      <Deadlines report={report} />
    </section>
  )
}

/** What the collision does to each delivery the player has promised. */
export function Deadlines({ report }: { report: RecoveryReport }) {
  if (report.contracts.length === 0) return null
  return (
    <ul className="num mt-2 space-y-1">
      {report.contracts.map((c) => (
        <li key={c.id}>
          {c.title}:{' '}
          {c.failed ? 'missed its deadline' : c.daysLeft === 0 ? 'due the day you dock' : `${fmt(c.daysLeft)} ${c.daysLeft === 1 ? 'day' : 'days'} left`}
          {c.short > 0 && `, ${fmt(c.short)} ${COMMODITY_MAP[c.commodityId].name} lost from the load`}
        </li>
      ))}
    </ul>
  )
}
