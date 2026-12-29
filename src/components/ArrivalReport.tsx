import { useMemo } from 'react'
import type { GameState } from '../types/game'
import { COMMODITY_MAP, PLANET_MAP } from '../data/gameData'
import { carriedGoods } from '../services/gameService'
import { getTradeLeads } from '../services/intelService'
import { activeContracts } from '../services/contractService'
import { issuer, measured } from '../services/patrolService'
import { fmt, fmtMoney, fmtUnits } from '../utils/format'
import { rulesNow } from '../utils/expansion'
import Modal from './Modal'
import RecoveryStatement from './RecoveryStatement'
import { readViewPrefs } from './flight/highway/viewPrefs'
import ViewPlanetButton from './planet/ViewPlanetButton'
import PlanetVisual from './ui/PlanetVisual'
import { planetStyle } from './ui/planetStyle'
import GameBadge from './ui/GameBadge'
import MarketAlert from './ui/MarketAlert'
import { StatTile } from './ui/StatusChip'
import { IconCheck, IconPlanetType, IconScroll, IconWarning } from './ui/Icons'
import type { TravelResult } from '../services/travelService'

interface ArrivalReportProps {
  game: GameState
  info: TravelResult
  /**
   * What an encounter did on the way here, when the journey was interrupted.
   * Shown above the hold because it is the reason the trip cost what it did.
   */
  note?: string
  onClose: () => void
  /** Set after a highway flight: closes the report and opens that part of the port. */
  onGo?: (tab: 'market' | 'contracts') => void
  /** Set where the world has an overview to look at. */
  onView?: () => void
  /** Back from that overview, so the world is not revealed again. */
  seen?: boolean
}

/** On the report's way into the overview, for coming back to. */
export const REPORT_VIEW_ID = 'report-view-planet'

/**
 * What the player gets when a jump ends.
 *
 * Lives outside `TravelPanel` because an interrupted journey ends its flight in
 * two pieces - the encounter, then the arrival - and the two can be a long way
 * apart on screen. Whatever the player was looking at when the jump began, this
 * is what they are shown when the ship docks.
 *
 * It answers, in order: where am I, what did the trip cost, what happened on the
 * way, what is my hold worth here, what is going on in this market, and which of
 * my contracts can I hand over. Everything below the header is shown only when
 * it has something to say.
 */
export default function ArrivalReport({ game, info, note, onClose, onGo, onView, seen = false }: ArrivalReportProps) {
  const dest = PLANET_MAP[info.toId ?? game.planetId]
  const goods = useMemo(() => carriedGoods(game), [game])
  const leads = useMemo(
    () => (game.ship.navLevel >= 1 ? getTradeLeads(game, rulesNow).slice(0, 3) : []),
    [game],
  )
  const holdValue = goods.reduce((sum, good) => sum + good.sellsFor, 0)
  const holdProfit = goods.reduce((sum, good) => sum + good.sellsFor - good.breakEven, 0)
  const deliveries = activeContracts(game).filter((c) => c.destinationPlanetId === dest?.id)
  const rim = planetStyle(dest).rim
  const { fuel } = info
  // With one more button in it, a long report keeps the ways on in view.
  const stay = onView ? 'arrival-ways -mx-[24px] -mb-[24px] border-t border-slate-700/60 bg-slate-900 px-[24px] py-[12px]' : ''
  const reveal = onView && !seen && !readViewPrefs().calm

  return (
    <Modal onClose={onClose} labelledBy="arrival-title">
      {/* The world, big, with its own light behind it. */}
      <div className="relative -mx-[24px] -mt-[24px] mb-4 overflow-hidden px-[24px] pb-2 pt-[24px] text-center">
        <div
          className="pointer-events-none absolute inset-0"
          style={{
            background: `radial-gradient(ellipse 70% 80% at 50% 40%, ${rim}33 0%, transparent 70%)`,
          }}
          aria-hidden="true"
        />
        <PlanetVisual planet={dest} size="xl" label={dest?.name} className={`relative ${onView ? '' : 'my-2'} ${reveal ? 'world-reveal' : ''}`} />
        <div className="relative mt-2 text-[10px] font-semibold uppercase tracking-[0.3em] text-indigo-300/90">
          {info.recovery ? 'Towed to' : 'Arrived'}
        </div>
        <h2 id="arrival-title" className="relative text-[length:min(1.5rem,10vw)] font-black leading-tight tracking-wide text-white">
          {dest?.name}
        </h2>
        {dest && (
          <div className="relative mt-1 flex flex-wrap items-center justify-center gap-x-3">
            <GameBadge tone="info" title={`${dest.type} world`}>
              <IconPlanetType type={dest.type} className="h-3 w-3" />
              {dest.type}
            </GameBadge>
            {onView && <ViewPlanetButton id={REPORT_VIEW_ID} name={dest.name} onClick={onView} />}
          </div>
        )}
      </div>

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

      {info.repairs?.map((repair) => (
        <div key={repair.id} className="num mb-4 flex justify-between gap-4 text-sm text-slate-200">
          <span>
            Engine service, {fmt(repair.conditionBefore)}% to {fmt(repair.conditionAfter)}%
          </span>
          <span>{fmtMoney(repair.cost)}</span>
        </div>
      ))}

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

      {deliveries.length > 0 && (
        <div className="mb-4 space-y-1.5">
          {deliveries.map((contract) => {
            const short = Math.max(0, contract.quantity - (game.cargo[contract.commodityId] ?? 0))
            const commodity = COMMODITY_MAP[contract.commodityId]
            return (
              <div
                key={contract.id}
                className={`flex items-center justify-between gap-3 rounded-lg border px-3 py-2 text-sm ${
                  short === 0
                    ? 'ready-glow border-emerald-400/40 bg-emerald-500/10 text-emerald-100'
                    : 'border-violet-400/30 bg-violet-500/10 text-violet-100'
                }`}
              >
                <span className="flex min-w-0 items-center gap-2">
                  {short === 0 ? (
                    <IconCheck className="h-4 w-4 shrink-0 text-emerald-300" />
                  ) : (
                    <IconScroll className="h-4 w-4 shrink-0 text-violet-300" />
                  )}
                  <span className="truncate">
                    {short === 0 ? 'Delivery ready' : `${fmt(short)} short`} ·{' '}
                    <span aria-hidden="true">{commodity?.icon}</span> {fmt(contract.quantity)}{' '}
                    {commodity?.name}
                  </span>
                </span>
                <span className="num shrink-0 font-bold">{fmtMoney(contract.reward)}</span>
              </div>
            )
          })}
        </div>
      )}

      <MarketAlert game={game} planet={dest ?? PLANET_MAP[game.planetId]} className="mb-4" />

      {goods.length > 0 && (
        <div className="mb-4">
          <div
            className="mb-2 flex items-baseline justify-between gap-3"
            title="What the Trade tab would credit you for each line if you sold it here now - the market absorbs your order as you sell, so this sits below Qty x listed price."
          >
            <h3 className="panel-heading">Your hold sells here for</h3>
            <span className="num text-right">
              <span className="text-lg font-bold text-cyan-100">{fmtMoney(holdValue)}</span>{' '}
              <span
                className={`text-sm font-semibold ${holdProfit >= 0 ? 'text-emerald-300' : 'text-amber-300'}`}
              >
                {holdProfit >= 0 ? '+' : '-'}
                {fmtMoney(Math.abs(holdProfit))}
              </span>
            </span>
          </div>
          <div className="space-y-1">
            {goods.slice(0, 5).map(({ commodity, qty, costBasis, sellsFor }) => {
              const perUnit = sellsFor / qty - costBasis
              return (
                <div
                  key={commodity.id}
                  className="flex items-center justify-between gap-3 rounded-lg bg-slate-900/50 px-2.5 py-1.5 text-sm"
                >
                  <span className="text-white">
                    <span aria-hidden="true">{commodity.icon}</span> {commodity.name}
                    <span className="num text-slate-500"> ×{fmt(qty)}</span>
                  </span>
                  <span className="num text-right">
                    <span
                      className={`font-semibold ${perUnit >= 0 ? 'text-emerald-300' : 'text-amber-300'}`}
                    >
                      {perUnit >= 0 ? '+' : '-'}
                      {fmtMoney(Math.abs(perUnit))}/u
                    </span>
                    <span className="ml-2 text-[11px] text-slate-500">{fmtMoney(sellsFor)}</span>
                  </span>
                </div>
              )
            })}
          </div>
        </div>
      )}

      {leads.length > 0 && (
        <div className="mb-4">
          <h3 className="panel-heading mb-2">Best runs from here</h3>
          <div className="grid gap-2 sm:grid-cols-3">
            {leads.map((lead) => (
              <StatTile
                key={lead.commodityId}
                label={`${lead.icon} ${lead.commodityName} → ${lead.targetPlanetName}`}
                value={`+${fmtMoney(lead.runProfit)}`}
                hint={`load ${fmt(lead.runQty)} · ${lead.travelDays}d`}
                tone="text-emerald-300"
              />
            ))}
          </div>
        </div>
      )}

      {onGo ? (
        <div className={`flex flex-wrap gap-[12px] ${stay}`}>
          <button onClick={() => onGo('contracts')} className="btn-ghost min-h-11 min-w-min flex-1 !px-2">
            {deliveries.length > 0 ? 'Deliver cargo' : 'Contracts'}
          </button>
          <button onClick={() => onGo('market')} className="btn-primary min-h-11 min-w-min flex-1 !px-2">
            Open market
          </button>
        </div>
      ) : (
        <div className={stay}>
          <button onClick={onClose} className="btn-primary w-full py-2.5">
            Dock &amp; trade
          </button>
        </div>
      )}
    </Modal>
  )
}
