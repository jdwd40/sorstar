import type { GameState, ShipUpgradeType } from '../types/game'
import {
  HULL_REPAIR_RATE,
  UPGRADE_META,
  cargoCapacityAtLevel,
  fuelCostAtLevel,
  shipMaxHull,
  weaponDamageAtLevel,
} from '../data/gameData'
import { isMaxUpgrade, nextUpgradeCost } from '../services/playerService'
import { carriedGoods, netWorth } from '../services/gameService'
import { cargoFree, cargoUsed } from '../services/marketService'
import { fmt, fmtMoney } from '../utils/format'
import type { ActionResult } from '../context/GameContext'

interface ShipPanelProps {
  game: GameState
  travelUpgrade: (type: ShipUpgradeType) => ActionResult
  repairHull: () => ActionResult
  resetGame: () => void
}

interface UpgradeRowProps {
  game: GameState
  type: ShipUpgradeType
  travelUpgrade: ShipPanelProps['travelUpgrade']
}

function UpgradeCard({ game, type, travelUpgrade }: UpgradeRowProps) {
  const meta = UPGRADE_META[type]
  const maxed = isMaxUpgrade(game, type)
  const cost = maxed ? 0 : nextUpgradeCost(game, type)
  const affordable = cost > 0 && cost <= game.credits

  let current: string
  let next: string
  let level: number
  switch (type) {
    case 'cargo':
      level = game.ship.cargoLevel
      current = `${cargoCapacityAtLevel(game.ship.cargoLevel)} units`
      next = maxed ? 'MAX' : `${cargoCapacityAtLevel(game.ship.cargoLevel + 1)} units`
      break
    case 'engine':
      level = game.ship.engineLevel
      current = `${fuelCostAtLevel(game.ship.engineLevel)} cr/ly`
      next = maxed ? 'MAX' : `${fuelCostAtLevel(game.ship.engineLevel + 1)} cr/ly`
      break
    case 'nav':
      level = game.ship.navLevel
      current = game.ship.navLevel >= 1 ? 'Online' : 'Offline'
      next = maxed ? 'MAX' : 'Online'
      break
    case 'weapons':
      level = game.ship.weaponLevel
      current = `${weaponDamageAtLevel(game.ship.weaponLevel)} dmg`
      next = maxed ? 'MAX' : `${weaponDamageAtLevel(game.ship.weaponLevel + 1)} dmg`
      break
  }

  return (
    <div className="card p-5 space-y-3">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <span className="text-2xl">{meta.icon}</span>
          <div>
            <h3 className="font-bold text-white">{meta.name}</h3>
            <p className="text-xs text-slate-400">{meta.description}</p>
          </div>
        </div>
        <span className="text-sm text-slate-400">
          Lv<span className="text-white font-bold">{level}</span>
        </span>
      </div>
      <div className="flex items-center justify-between">
        <div className="text-xs text-slate-400">
          Current: <span className="text-white font-semibold">{current}</span>
          <span className="mx-2 text-slate-600">→</span>
          Next: <span className="text-indigo-300 font-semibold">{next}</span>
        </div>
        <button
          onClick={() => travelUpgrade(type)}
          disabled={maxed || !affordable}
          title={
            maxed
              ? 'Fully upgraded'
              : affordable
                ? `${meta.name} costs ${fmtMoney(cost)}`
                : `Need ${fmtMoney(cost)} credits`
          }
          className={`btn-primary text-sm ${maxed ? '!bg-slate-700 !text-slate-300' : ''}`}
        >
          {maxed ? 'Maxed' : `Upgrade · ${fmtMoney(cost)}`}
        </button>
      </div>
    </div>
  )
}

export default function ShipPanel({ game, travelUpgrade, repairHull, resetGame }: ShipPanelProps) {
  const used = cargoUsed(game)
  const free = cargoFree(game)
  const invested = game.stats.upgradesInvested
  const goods = carriedGoods(game)
  const cargoTotal = goods.reduce((sum, g) => sum + g.realized, 0)
  const cargoProfit = goods.reduce((sum, g) => sum + g.realized - g.breakEven, 0)
  const nw = netWorth(game)
  const hullMax = shipMaxHull(game.ship.cargoLevel, game.ship.weaponLevel)
  const repairCost = (hullMax - game.ship.hull) * HULL_REPAIR_RATE

  return (
    <div className="space-y-6">
      <div className="card p-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <span className="text-4xl">🛸</span>
            <div>
              <h2 className="text-2xl font-bold text-white">
                {game.ship.name}
                <span className="ml-3 text-sm font-normal text-slate-400">
                  {game.ship.className}
                </span>
              </h2>
              <p className="text-sm text-slate-400">
                Your trusty merchant freighter. Net worth {fmtMoney(nw)}.
              </p>
            </div>
          </div>
          <div className="text-sm text-slate-300">
            Total invested in upgrades:{' '}
            <span className="text-indigo-300 font-bold">{fmtMoney(invested)}</span>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 mt-5">
          <div className="bg-slate-800/50 rounded-lg p-3 text-center">
            <div className="text-xs uppercase tracking-wider text-slate-400">Cargo</div>
            <div className="text-lg font-bold text-white">
              {fmt(used)}/{fmt(cargoCapacityAtLevel(game.ship.cargoLevel))}
            </div>
            <div className="text-xs text-slate-500">{free} free</div>
          </div>
          <div className="bg-slate-800/50 rounded-lg p-3 text-center">
            <div className="text-xs uppercase tracking-wider text-slate-400">Hull</div>
            <div className="text-lg font-bold text-white">
              {fmt(game.ship.hull)}/{fmt(hullMax)}
            </div>
            {repairCost > 0 ? (
              <button
                onClick={repairHull}
                disabled={repairCost > game.credits}
                title={repairCost > game.credits ? `Need ${fmtMoney(repairCost)} to repair` : 'Repair to full hull at the dock'}
                className="text-xs text-indigo-300 hover:text-indigo-200 underline underline-offset-2 mt-0.5"
              >
                Repair · {fmtMoney(repairCost)}
              </button>
            ) : (
              <div className="text-xs text-slate-500">undamaged</div>
            )}
          </div>
          <div className="bg-slate-800/50 rounded-lg p-3 text-center">
            <div className="text-xs uppercase tracking-wider text-slate-400">Weapons</div>
            <div className="text-lg font-bold text-white">
              {fmt(weaponDamageAtLevel(game.ship.weaponLevel))} dmg
            </div>
            <div className="text-xs text-slate-500">cannon array</div>
          </div>
          <div className="bg-slate-800/50 rounded-lg p-3 text-center">
            <div className="text-xs uppercase tracking-wider text-slate-400">Engine</div>
            <div className="text-lg font-bold text-white">
              {fuelCostAtLevel(game.ship.engineLevel)} cr/ly
            </div>
            <div className="text-xs text-slate-500">fuel burn</div>
          </div>
          <div className="bg-slate-800/50 rounded-lg p-3 text-center">
            <div className="text-xs uppercase tracking-wider text-slate-400">Nav Array</div>
            <div className="text-lg font-bold text-white">
              {game.ship.navLevel >= 1 ? 'Online' : 'Offline'}
            </div>
            <div className="text-xs text-slate-500">
              {game.ship.navLevel >= 1 ? 'market intel active' : 'install to see runs'}
            </div>
          </div>
          <div className="bg-slate-800/50 rounded-lg p-3 text-center">
            <div className="text-xs uppercase tracking-wider text-slate-400">Trips</div>
            <div className="text-lg font-bold text-white">{fmt(game.stats.tripsMade)}</div>
            <div className="text-xs text-slate-500">flights logged</div>
          </div>
        </div>
      </div>

      <div>
        <h3 className="text-lg font-semibold text-indigo-300 mb-3">Upgrades</h3>
        <div className="space-y-4">
          {(['cargo', 'engine', 'nav', 'weapons'] as ShipUpgradeType[]).map((type) => (
            <div key={type}><UpgradeCard game={game} type={type} travelUpgrade={travelUpgrade} /></div>
          ))}
        </div>
        <p className="mt-3 text-xs text-slate-500">
          ⚔️ Battles: <span className="text-emerald-400 font-semibold">{fmt(game.stats.battlesWon)} won</span>
          {' · '}<span className="text-red-400 font-semibold">{fmt(game.stats.battlesLost)} lost</span>
          {' · '}{fmtMoney(game.stats.repairsCost)} spent on repairs
        </p>
      </div>

      <div className="card p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <h3 className="font-semibold text-white">Cargo Hold</h3>
          {cargoTotal > 0 && (
            <div className="text-sm text-slate-400">
              Value here:{' '}
              <span className="text-cyan-300 font-bold">{fmtMoney(cargoTotal)}</span>
              <span className={`ml-2 ${cargoProfit >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>
                {cargoProfit >= 0 ? '+' : ''}{fmtMoney(cargoProfit)}
              </span>
              <span className="text-xs text-slate-500"> vs cost {'→'} shown per good</span>
            </div>
          )}
        </div>
        {goods.length === 0 ? (
          <div className="border border-dashed border-slate-700 rounded-lg p-6 text-center text-sm text-slate-500">
            Your hold is empty. Head to the Trade tab and pick up cargo.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-slate-400 border-b border-slate-700">
                  <th className="py-2 pr-4">Good</th>
                  <th className="py-2 pr-4 text-right">Qty</th>
                  <th className="py-2 pr-4 text-right">Your Cost</th>
                  <th className="py-2 pr-4 text-right">Price Here</th>
                  <th className="py-2 pr-4 text-right">Per-unit</th>
                  <th className="py-2 text-right">Value Here</th>
                </tr>
              </thead>
              <tbody>
                {goods.map(({ commodity, qty, costBasis, herePrice, realized }) => {
                  const perUnit = herePrice - costBasis
                  return (
                    <tr key={commodity.id} className="border-b border-slate-800/60">
                      <td className="py-2 pr-4">
                        <span className="text-lg mr-1.5">{commodity.icon}</span>
                        <span className="text-white font-medium">{commodity.name}</span>
                      </td>
                      <td className="py-2 pr-4 text-right text-white font-semibold">{fmt(qty)}</td>
                      <td className="py-2 pr-4 text-right text-slate-300">{fmtMoney(costBasis)}</td>
                      <td className="py-2 pr-4 text-right text-slate-300">{fmtMoney(herePrice)}</td>
                      <td
                        className={`py-2 pr-4 text-right font-semibold ${perUnit >= 0 ? 'text-emerald-400' : 'text-red-400'}`}
                      >
                        {perUnit >= 0 ? '+' : ''}{fmtMoney(perUnit)}
                      </td>
                      <td className="py-2 text-right text-cyan-300 font-bold">{fmtMoney(realized)}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="text-center">
        <button
          onClick={() => {
            if (window.confirm('Erase your save and return to the title screen?')) {
              resetGame()
            }
          }}
          className="text-red-400/80 hover:text-red-300 text-sm underline underline-offset-2"
        >
          Reset Game
        </button>
      </div>
    </div>
  )
}