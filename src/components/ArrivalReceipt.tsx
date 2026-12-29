import type { GameState } from '../types/game'
import { issuer, measured } from '../services/patrolService'
import type { TravelResult } from '../services/travelService'
import { fmt, fmtMoney, fmtUnits } from '../utils/format'
import RecoveryStatement from './RecoveryStatement'
import { IconWarning } from './ui/Icons'
import { StatTile } from './ui/StatusChip'

/**
 * What a trip took, cost and ran into. The same in the arrival report and
 * beside the planet a ship has just docked at, so neither can leave anything
 * out. Charges the player did not choose come before the fuel.
 */
export default function ArrivalReceipt({ game, info, note }: { game: GameState; info: TravelResult; note?: string }) {
  const { fuel } = info
  return (
    <>
      <div className="mb-4 grid grid-cols-3 gap-2 max-[19.9em]:grid-cols-1">
        <StatTile
          label="Flight"
          value={`${fmt(info.days ?? info.distanceLy ?? 0)} d`}
          hint={`${fmt(info.distanceLy ?? 0)} ly`}
        />
        {info.toll ? (
          <StatTile label="Gate toll" value={fmtMoney(info.toll)} tone="text-amber-200" />
        ) : (
          <StatTile label="Fuel" value={fmtMoney(fuel?.metered ? fuel.cashSpent : (info.fuelCost ?? 0))} tone="text-amber-200" />
        )}
        <StatTile label="Day" value={fmt(info.arriveDay ?? game.day)} />
      </div>

      {info.recovery && (
        <RecoveryStatement
          report={info.recovery}
          insurerId={game.insurance?.policies.find((p) => p.id === info.recovery?.claim.policyId)?.insurerId ?? null}
        />
      )}

      {info.fines && info.fines.length > 0 && (
        <section
          aria-labelledby="arrival-patrol"
          className="mb-4 rounded-lg border border-sky-300/30 bg-sky-950/50 p-3 text-sm text-slate-100"
        >
          <h3 id="arrival-patrol" className="panel-heading mb-1">
            Space Patrol
          </h3>
          <ul className="space-y-1">
            {info.fines.map((fine) => (
              <li key={fine.offenceId} className="flex items-baseline justify-between gap-3">
                <span>
                  {issuer(fine)} {fine.charged > 0 ? 'fine' : 'warning'}, {measured(fine)}
                </span>
                <span className="num shrink-0 font-semibold text-white">
                  {fine.charged > 0 ? `-${fmtMoney(fine.charged)}` : fmtMoney(0)}
                </span>
              </li>
            ))}
          </ul>
          <p className="mt-1 text-xs text-slate-300">Already paid. Not part of your trading profit.</p>
        </section>
      )}

      {note && (
        <div className="mb-4 flex items-start gap-2.5 rounded-lg border border-amber-400/30 bg-amber-500/10 p-3 text-sm text-amber-100">
          <IconWarning className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
          <div>
            <div className="text-[10px] font-semibold uppercase tracking-wider text-amber-300/90">
              In transit
            </div>
            {note}
          </div>
        </div>
      )}

      {info.repairs?.map((repair) => (
        <div key={repair.id} className="num mb-4 flex justify-between gap-4 text-sm text-slate-200">
          <span>
            Engine service, {fmt(repair.conditionBefore)}% to {fmt(repair.conditionAfter)}%
          </span>
          <span>{fmtMoney(repair.cost)}</span>
        </div>
      ))}

      {fuel?.metered && (
        <dl className="num mb-4 grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 text-sm text-slate-200">
          <dt>In the tank before buying</dt>
          <dd className="text-right">{fmtUnits(fuel.metered.start)} units</dd>
          <dt>Bought at the port, {fmtMoney(fuel.paidAtDeparture)}</dt>
          <dd className="text-right">{fmt(fuel.metered.boughtAtPort)} units</dd>
          {fuel.depotUnits > 0 && (
            <>
              <dt>Bought on the way, {fmtMoney(fuel.depotCost)}</dt>
              <dd className="text-right">{fmt(fuel.depotUnits)} units</dd>
            </>
          )}
          <dt>
            Burned{fuel.metered.extra >= 0.1 && `, ${fmtUnits(fuel.metered.extra)} of it for speed`}
          </dt>
          <dd className="text-right">{fmtUnits(fuel.used)} units</dd>
          <dt className="font-semibold text-white">Left in the tank</dt>
          <dd className="text-right font-semibold text-white">{fmtUnits(fuel.carriedForward)} units</dd>
        </dl>
      )}

      {fuel && !fuel.metered && (fuel.fromTank > 0 || fuel.depotUnits > 0) && (
        <dl className="num mb-4 grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 text-sm text-slate-200">
          <dt>Fuel used, {fmt(fuel.used)} units at port price</dt>
          <dd className="text-right">{fmtMoney(fuel.usedCost)}</dd>
          {fuel.fromTank > 0 && (
            <>
              <dt>From your tank</dt>
              <dd className="text-right">{fmt(fuel.fromTank)} units</dd>
            </>
          )}
          <dt>Paid at departure</dt>
          <dd className="text-right">{fmtMoney(fuel.paidAtDeparture)}</dd>
          {fuel.depotUnits > 0 && (
            <>
              <dt>Depot top-up, {fmt(fuel.depotUnits)} units</dt>
              <dd className="text-right">{fmtMoney(fuel.depotCost)}</dd>
            </>
          )}
          <dt className="font-semibold text-white">Paid for fuel in all</dt>
          <dd className="text-right font-semibold text-white">{fmtMoney(fuel.cashSpent)}</dd>
          <dt>Left in the tank</dt>
          <dd className="text-right">{fmt(fuel.carriedForward)} units</dd>
        </dl>
      )}
    </>
  )
}
