import { useMemo, useState } from 'react'
import type { GameState, ShipUpgradeType } from '../types/game'
import { outfitOffers, type OutfitOffer } from '../services/outfittingService'
import OutfittingPanel from './outfitting/OutfittingPanel'
import ShipyardPanel from './outfitting/ShipyardPanel'
import { shipOffer, type ShipOffer } from '../services/shipyardService'
import type { HullId } from '../types/game'
import type { PartId } from './hangar/hulls'
import {
  CARGO_UPGRADES,
  ENGINE_UPGRADES,
  NAV_UPGRADES,
  UPGRADE_META,
  dailyUpkeep,
} from '../data/gameData'
import { isMaxUpgrade, nextUpgradeCost, stepOffer } from '../services/playerService'
import { carriedGoods, netWorth } from '../services/gameService'
import { cargoFree, cargoUsed } from '../services/marketService'
import { conditionPercent, overtakingMultiplier } from '../services/engineConditionService'
import { hasPrepaidFuel, shipTank } from '../services/serviceStop'
import { fmt, fmtMoney, fmtUnits } from '../utils/format'
import type { ActionResult } from '../context/GameContext'
import { StatTile } from './ui/StatusChip'
import { highwayOn } from './flight/pilot'
import HangarBay from './hangar/HangarBay'
import { expansionOn } from '../utils/expansion'
import { loadedShip } from '../services/massService'
import {
  MAX_STEP,
  withStep,
  cargoStep,
  engineSpec,
  engineSpecAt,
  engineStep,
  holdCapacity,
  nextAnchor,
  type EngineSpec,
} from '../services/shipService'
import GameBadge from './ui/GameBadge'
import { IconCargo, IconShip, IconTravel } from './ui/Icons'

interface ShipPanelProps {
  game: GameState
  /** Another screen with a 3D view is over this one. */
  covered?: boolean
  /** `toStep` buys the small step shown; without it, a whole tier. */
  travelUpgrade: (type: ShipUpgradeType, toStep?: number) => ActionResult
  resetGame: () => void
  outfit: (offer: OutfitOffer) => ActionResult
  tradeShip: (offer: ShipOffer) => ActionResult
}

// Drawn rather than typed, so the three cards line up on every platform.
const UPGRADE_ICON: Record<ShipUpgradeType, typeof IconShip> = {
  cargo: IconCargo,
  engine: IconShip,
  nav: IconTravel,
}

/** How many tiers the ladder has, so the card can show progress along it. */
function tierCount(type: ShipUpgradeType): number {
  switch (type) {
    case 'cargo':
      return CARGO_UPGRADES.length
    case 'engine':
      return ENGINE_UPGRADES.length
    case 'nav':
      return NAV_UPGRADES.length
  }
}

/** What each engine is like to fly, shown once there is a highway to fly it on. */
function Handling({ now, next }: { now: EngineSpec; next: EngineSpec | null }) {
  const rows = [
    { label: 'Acceleration', unit: 'm/s²', now: now.acceleration, next: next?.acceleration },
    { label: 'Top speed', unit: 'm/s', now: now.topSpeed, next: next?.topSpeed },
  ]
  return (
    <dl className="num grid gap-x-4 gap-y-1 rounded-lg bg-slate-900/40 px-3 py-2 text-xs sm:grid-cols-2">
      {rows.map((row) => (
        <div key={row.label} className="flex justify-between gap-2">
          <dt className="text-slate-300">{row.label}</dt>
          <dd className="font-semibold text-white">
            {row.now}
            {row.next !== undefined && (
              <>
                <span className="mx-1 text-slate-400">to</span>
                <span className="text-indigo-200">{row.next}</span>
              </>
            )}{' '}
            <span className="font-normal text-slate-300">{row.unit}</span>
          </dd>
        </div>
      ))}
      <p className="text-slate-300 sm:col-span-2">For overtaking on the highway. The open road limit is 300 m/s.</p>
    </dl>
  )
}

function UpgradeCard({
  game,
  type,
  travelUpgrade,
}: {
  game: GameState
  type: ShipUpgradeType
  travelUpgrade: ShipPanelProps['travelUpgrade']
}) {
  const meta = UPGRADE_META[type]
  const maxed = isMaxUpgrade(game, type)
  const offer = expansionOn && type !== 'nav' ? stepOffer(game, type) : null
  const cost = maxed ? 0 : offer ? offer.cost : nextUpgradeCost(game, type)
  const affordable = cost > 0 && cost <= game.credits
  const level =
    type === 'cargo' ? game.ship.cargoLevel : type === 'engine' ? game.ship.engineLevel : game.ship.navLevel
  const tiers = tierCount(type)
  const Icon = UPGRADE_ICON[type]

  // What is bought next: a small step with the expansion on, otherwise the next tier.
  const engineTo = offer?.to ?? nextAnchor(engineStep(game.ship))
  const engineNow = engineSpec(game.ship)
  const engineNext = maxed ? null : engineSpecAt(engineTo)
  let current: string
  let next: string
  switch (type) {
    case 'cargo':
      current = `${holdCapacity(game.ship)} units`
      next = maxed ? 'MAX' : `${holdCapacity(withStep(game.ship, 'cargo', offer?.to ?? nextAnchor(cargoStep(game.ship))))} units`
      break
    case 'engine':
      current = `${engineNow.fuelPerLy} cr/ly`
      next = engineNext ? `${engineNext.fuelPerLy} cr/ly` : 'MAX'
      break
    case 'nav':
      current = game.ship.navLevel >= 1 ? 'Online' : 'Offline'
      next = maxed ? 'MAX' : 'Online'
      break
  }

  return (
    <div className="card space-y-3 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-1 basis-[12rem] items-center gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-indigo-400/30 bg-indigo-500/10 text-indigo-200 shadow-[0_0_18px_-8px_rgba(129,140,248,0.9)]">
            <Icon className="h-5 w-5" />
          </span>
          <div className="min-w-0">
            <h3 className="font-bold text-white">{meta.name}</h3>
            <p className="text-xs text-slate-400">{meta.description}</p>
          </div>
        </div>
        {offer ? (
          <GameBadge tone={maxed ? 'good' : 'info'} title={`Step ${offer.from} of ${MAX_STEP}`}>
            Step {offer.from}
            {maxed ? ' · max' : ` / ${MAX_STEP}`}
          </GameBadge>
        ) : (
          <GameBadge tone={maxed ? 'good' : 'info'} title={`Tier ${level} of ${tiers}`}>
            Lv {level}
            {maxed ? ' · max' : ` / ${tiers}`}
          </GameBadge>
        )}
      </div>

      {/* Progress along the upgrade ladder, tier by tier. */}
      <div className="flex gap-1" aria-hidden="true">
        {Array.from({ length: tiers }, (_, i) => (
          <span
            key={i}
            className={`h-1.5 flex-1 rounded-full ${
              i < level ? 'bg-gradient-to-r from-indigo-400 to-cyan-300' : 'bg-slate-700/70'
            }`}
          />
        ))}
      </div>

      {type === 'engine' && highwayOn && <Handling now={engineNow} next={engineNext} />}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="num text-xs text-slate-400">
          Current: <span className="font-semibold text-white">{current}</span>
          <span className="mx-2 text-slate-600">→</span>
          Next: <span className="font-semibold text-indigo-300">{next}</span>
        </div>
        <button
          onClick={() => travelUpgrade(type, offer?.to)}
          disabled={maxed || !affordable}
          title={
            maxed
              ? 'Fully upgraded'
              : affordable
                ? `${meta.name} costs ${fmtMoney(cost)}`
                : `Need ${fmtMoney(cost)} credits`
          }
          className={`btn-sm ${maxed ? 'btn-ghost' : affordable ? 'btn-primary' : 'btn-ghost'}`}
        >
          {maxed ? 'Maxed' : `Upgrade · ${fmtMoney(cost)}`}
        </button>
      </div>
    </div>
  )
}

export default function ShipPanel({ game, covered, travelUpgrade, resetGame, outfit, tradeShip }: ShipPanelProps) {
  const [hull, setHull] = useState<HullId | null>(null)
  const trade = useMemo(() => hull && hull !== (game.ship.hull ?? 'starhopper') ? shipOffer(game, hull) : null, [game, hull])
  const [preview, setPreview] = useState<OutfitOffer | null>(null)
  // A preview dies with the ship it was quoted for.
  const open = preview && outfitOffers(game).some((o) => o.id === preview.id && JSON.stringify(o.ship) === JSON.stringify(preview.ship)) ? preview : null
  const shownPart = useMemo(
    () =>
      trade
        ? { ship: trade.ship, part: 'cargo' as PartId }
        : open && { ship: open.ship, part: (open.part === 'shield' ? 'cargo' : open.part === 'reserve' ? 'engine' : open.part) as PartId },
    [open, trade],
  )
  const used = cargoUsed(game)
  const free = cargoFree(game)
  const capacity = holdCapacity(game.ship)
  const invested = game.stats.upgradesInvested
  const goods = carriedGoods(game)
  const sellsFor = goods.reduce((sum, g) => sum + g.sellsFor, 0)
  const holdProfit = goods.reduce((sum, g) => sum + g.sellsFor - g.breakEven, 0)
  const nw = netWorth(game)
  const tank = shipTank(game)
  const loaded = loadedShip(game)
  const share = (part: number) => `${Math.round(part * 100)}%`

  return (
    <div className="space-y-4">
      <section className="card p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 flex-wrap items-center gap-3">
            <IconShip className="h-8 w-[1.4375rem] shrink-0 text-indigo-300 sm:w-8" />
            <div className="min-w-0 flex-[1_1_8rem] break-words">
              {/* The size stops growing before a ship's name is wider than a phone. */}
              <h2 className="flex flex-wrap items-baseline gap-2 text-[length:min(1.25rem,9vw)] font-bold leading-[1.4] text-white">
                {game.ship.name}
                <span className="text-sm font-normal text-slate-400">{game.ship.className}</span>
              </h2>
              <p className="num text-sm text-slate-400">
                Your trusty merchant freighter. Net worth{' '}
                <span className="font-semibold text-indigo-200">{fmtMoney(nw)}</span>.
              </p>
            </div>
          </div>
          <div className="num text-xs text-slate-400">
            Invested in upgrades{' '}
            <span className="text-sm font-bold text-indigo-300">{fmtMoney(invested)}</span>
          </div>
        </div>

        <HangarBay game={game} preview={shownPart} covered={covered} />

        <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
          <StatTile
            label="Cargo"
            value={`${fmt(used)}/${fmt(capacity)}`}
            tone={free === 0 ? 'text-rose-300' : 'text-white'}
            hint={`${fmt(free)} bays free`}
          />
          <StatTile
            label="Engine"
            value={`${engineSpec(game.ship).fuelPerLy}`}
            hint="cr per light year"
          />
          <StatTile
            label="Nav array"
            value={game.ship.navLevel >= 1 ? 'Online' : 'Offline'}
            tone={game.ship.navLevel >= 1 ? 'text-emerald-300' : 'text-slate-300'}
            hint={game.ship.navLevel >= 1 ? 'market intel active' : 'install to see runs'}
          />
          <StatTile
            label="Upkeep"
            value={`${fmtMoney(dailyUpkeep(game.ship))}`}
            hint={`cr/day · ${fmt(game.stats.tripsMade)} trips`}
          />
          {expansionOn && (
            <StatTile
              label="Mass"
              value={`${loaded.total.toFixed(1)} t`}
              hint={
                loaded.cargo > 0
                  ? `${loaded.cargo.toFixed(1)} t of cargo: gathers speed at ${share(loaded.handling.acceleration)}, brakes at ${share(loaded.handling.braking)}`
                  : 'empty, at its quickest'
              }
              title="A heavy load makes the ship slower to speed up, brake and change lanes. It never lowers the top speed."
            />
          )}
          {/* An engine only wears when flown hard by hand. */}
          {conditionPercent(game.ship.engineCondition) < 100 && (
            <StatTile
              label="Engine condition"
              value={`${conditionPercent(game.ship.engineCondition)}%`}
              tone="text-amber-200"
              hint={`builds overtaking speed at ${Math.floor(overtakingMultiplier(game.ship.engineCondition) * 100)}%`}
              title="Worn by long spells of hard flying. A roadside garage restores it. The autopilot flies the same in any condition."
            />
          )}
          {/* Nothing to say until there has been a depot to fill it at. */}
          {hasPrepaidFuel(game) && (
            <StatTile
              label="Fuel tank"
              value={`${fmtUnits(tank.aboard)}/${fmt(tank.capacity)}`}
              hint={
                tank.committed > 0
                  ? `${fmtUnits(tank.committed)} for this flight, ${fmtUnits(tank.stored)} spare`
                  : 'prepaid, used before credits'
              }
              title="Fuel the ship burns. It is separate from Fuel you carry as cargo, and cannot be sold."
            />
          )}
        </div>

        <div className="mt-3" aria-hidden="true">
          <div className="meter">
            <div
              className={`meter-fill bg-gradient-to-r ${
                free === 0
                  ? 'from-rose-400 to-amber-300'
                  : used / capacity > 0.75
                    ? 'from-amber-400 to-yellow-300'
                    : 'from-cyan-400 to-indigo-400'
              }`}
              style={{ width: `${Math.min(100, (used / Math.max(1, capacity)) * 100)}%` }}
            />
          </div>
        </div>
      </section>

      {expansionOn ? (
        <OutfittingPanel
          game={game}
          preview={open}
          setPreview={(offer) => {
            setHull(null)
            setPreview(offer)
          }}
          confirm={(offer) => {
            outfit(offer)
            setPreview(null)
          }}
        />
      ) : (
      <section>
        <h3 className="panel-heading mb-2 text-indigo-300/90">Upgrades</h3>
        <div className="space-y-3">
          {(['cargo', 'engine', 'nav'] as ShipUpgradeType[]).map((type) => (
            <UpgradeCard key={type} game={game} type={type} travelUpgrade={travelUpgrade} />
          ))}
        </div>
      </section>
      )}

      {expansionOn && (
        <ShipyardPanel
          game={game}
          preview={hull}
          setPreview={(next) => {
            setPreview(null)
            setHull(next)
          }}
          confirm={(offer) => {
            tradeShip(offer)
            setHull(null)
          }}
        />
      )}

      <section className="card p-4 sm:p-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-semibold text-white">Cargo hold</h3>
          {sellsFor > 0 && (
            <div
              className="num text-sm text-slate-400"
              title="What selling the whole hold here would credit. It already allows for the market moving under your own order, so it is less than Qty x Price Here."
            >
              Sells here:{' '}
              <span className="font-bold text-cyan-200">{fmtMoney(sellsFor)}</span>
              <span className={`ml-2 ${holdProfit >= 0 ? 'text-emerald-300' : 'text-rose-300'}`}>
                {holdProfit >= 0 ? '+' : ''}
                {fmtMoney(holdProfit)}
              </span>
              <span className="ml-1 text-xs text-slate-500">vs what you paid</span>
            </div>
          )}
        </div>
        {goods.length === 0 ? (
          <div className="rounded-lg border border-dashed border-slate-700 p-6 text-center text-sm text-slate-500">
            Your hold is empty. Head to the Trade tab and pick up cargo.
          </div>
        ) : (
          <div className="table-wrap -mx-4 px-4 sm:mx-0 sm:px-0">
            <table className="w-full min-w-[32rem] text-sm">
              <thead>
                <tr className="table-head">
                  <th className="th">Good</th>
                  <th className="th text-right">Qty</th>
                  <th className="th text-right">Your cost</th>
                  <th
                    className="th text-right"
                    title="The listed price per unit. Your own sale pushes it down as you sell."
                  >
                    Price here
                  </th>
                  <th className="th text-right">Per-unit</th>
                  <th
                    className="th text-right"
                    title="What selling this line here pays, after the market absorbs your order."
                  >
                    Sells for
                  </th>
                </tr>
              </thead>
              <tbody>
                {goods.map(({ commodity, qty, costBasis, herePrice, sellsFor }) => {
                  // Averaged over the fill, not over the listed price: the
                  // per-unit profit has to be the profit the sale really makes.
                  const perUnit = sellsFor / qty - costBasis
                  return (
                    <tr key={commodity.id} className="row row-hover">
                      <td className="td">
                        <span className="mr-1.5 text-lg" aria-hidden="true">
                          {commodity.icon}
                        </span>
                        <span className="font-medium text-white">{commodity.name}</span>
                      </td>
                      <td className="td num text-right font-semibold text-white">{fmt(qty)}</td>
                      <td className="td num text-right text-slate-300">{fmtMoney(costBasis)}</td>
                      <td className="td num text-right text-slate-300">{fmtMoney(herePrice)}</td>
                      <td
                        className={`td num text-right font-semibold ${
                          perUnit >= 0 ? 'text-emerald-300' : 'text-rose-300'
                        }`}
                      >
                        {perUnit >= 0 ? '+' : ''}
                        {fmtMoney(perUnit)}
                      </td>
                      <td className="td num text-right font-bold text-cyan-200">
                        {fmtMoney(sellsFor)}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <div className="text-center">
        <button
          onClick={() => resetGame()}
          className="text-sm text-rose-300/80 underline underline-offset-2 hover:text-rose-200"
        >
          Reset Game
        </button>
      </div>
    </div>
  )
}