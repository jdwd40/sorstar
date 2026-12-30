import { useEffect, useRef, useState } from 'react'
import { COMMODITIES, PLANET_MAP } from '../data/gameData'
import { balanceSheet, cargoSaleValue } from '../services/gameService'
import { commodityEventScale } from '../services/marketEventService'
import { loadedShip } from '../services/massService'
import { cargoUsed, quoteBuy } from '../services/marketService'
import { TANK_CAPACITY } from '../services/propulsionService'
import { holdCapacity } from '../services/shipService'
import type { GameState } from '../types/game'
import { expansionOn } from '../utils/expansion'
import { fmt, fmtMoney } from '../utils/format'
import { holdSummary } from '../utils/hold'
import { IconCargo, IconCredits } from './ui/Icons'

/** The cheapest single unit on sale in port, or null in flight and on a bare market. */
function cheapestUnit(game: GameState): number | null {
  const planet = PLANET_MAP[game.planetId]
  if (game.journey || !planet) return null
  let cheapest: number | null = null
  for (const commodity of COMMODITIES) {
    const listing = game.markets[planet.id]?.[commodity.id]
    if (!listing || listing.stock < 1) continue
    const scale = commodityEventScale(game.activeEvents, planet.id, commodity.id, game.day)
    const { cost } = quoteBuy(planet, commodity, listing, 1, game.day, scale)
    if (cheapest === null || cost < cheapest) cheapest = cost
  }
  return cheapest
}

/** The last change in credits, drifting off the strip: whatever caused it. */
function CreditChange({ credits }: { credits: number }) {
  const prev = useRef(credits)
  const [delta, setDelta] = useState<{ id: number; amount: number } | null>(null)

  useEffect(() => {
    const amount = credits - prev.current
    prev.current = credits
    if (amount !== 0) setDelta((d) => ({ id: (d?.id ?? 0) + 1, amount }))
  }, [credits])

  if (!delta) return null
  return (
    <span
      key={delta.id}
      className={`credit-float num pointer-events-none absolute left-2 top-full mt-1 whitespace-nowrap text-[11px] font-bold ${
        delta.amount > 0 ? 'text-emerald-300' : 'text-rose-300'
      }`}
      aria-hidden="true"
    >
      {delta.amount > 0 ? '+' : '-'}
      {fmtMoney(Math.abs(delta.amount))}
    </span>
  )
}

/**
 * Cash and free bays, on every screen, docked or in flight. Pressing it opens
 * the rest of what a purchase or a trip turns on. `slim` is for the cab's rail.
 */
export default function HoldStrip({ game, slim = false }: { game: GameState; slim?: boolean }) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!open) return
    const outside = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false)
    }
    const escape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      setOpen(false)
      button.current?.focus()
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('keydown', escape)
    }
  }, [open])

  const capacity = holdCapacity(game.ship)
  const used = cargoUsed(game)
  const money = balanceSheet(game)
  const { cash, room, state, short } = holdSummary(money.available, used, capacity, cheapestUnit(game))
  const full = state === 'full'
  const port = PLANET_MAP[game.planetId]?.name ?? 'last port'
  const details: [string, string][] = [
    ['Cargo bays used', `${fmt(used)} of ${fmt(capacity)}`],
    ['Fuel bought ahead', `${fmt(game.ship.propulsionUnits)} of ${TANK_CAPACITY}`],
    ['Engine condition', `${Math.floor(game.ship.engineCondition)}%`],
    [`Cargo sells for at ${port}`, fmtMoney(cargoSaleValue(game))],
    ['Net worth', fmtMoney(money.netWorth)],
  ]
  if (expansionOn) details.push(['Loaded mass', `${loadedShip(game).total.toFixed(1)} t`])
  if (money.reserved > 0) details.push(['Cash held for this trip', fmtMoney(money.reserved)])
  if (money.debt > 0) details.push(['Owed', fmtMoney(money.debt)])

  return (
    <div ref={root} className="relative min-w-0 flex-1 sm:flex-none">
      <button
        ref={button}
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        aria-controls="hold-details"
        aria-label={`${cash}, ${room}${short ? ', not enough cash to buy here' : ''}. Truck details`}
        className={
          slim
            ? 'flex min-h-11 flex-col items-end justify-center gap-x-2 rounded text-sm hover:bg-slate-800/60 sm:flex-row sm:items-center'
            : 'chip min-h-11 w-full flex-wrap justify-center gap-x-2 gap-y-0 text-sm hover:border-slate-500 sm:w-auto'
        }
      >
        <span className="flex items-center gap-1">
          <IconCredits className={`h-4 w-4 text-slate-400 ${slim ? '' : 'max-[19.9em]:hidden'}`} />
          <span className={`num font-bold ${short ? 'text-amber-300' : 'text-emerald-300'}`}>{cash}</span>
          {short && <span className="text-[11px] font-semibold text-amber-300">can’t buy here</span>}
        </span>
        <span className={`text-slate-500 ${slim ? 'hidden sm:inline' : 'max-[19.9em]:hidden'}`} aria-hidden="true">
          ·
        </span>
        <span className="flex items-center gap-1">
          <IconCargo className={`h-4 w-4 text-slate-400 ${slim ? '' : 'max-[19.9em]:hidden'}`} />
          <span className={`num font-bold ${full ? 'text-rose-300' : state === 'near-full' ? 'text-amber-300' : 'text-white'}`}>
            {slim ? `${fmt(Math.max(0, capacity - used))} bays free` : room}
          </span>
          <span className={`meter hidden w-10 ${slim ? '' : 'min-[25em]:block'}`} aria-hidden="true">
            <span
              className={`meter-fill bg-gradient-to-r ${
                full ? 'from-amber-400 to-rose-400' : 'from-cyan-400 to-indigo-400'
              }`}
              style={{ width: `${capacity > 0 ? Math.min(1, used / capacity) * 100 : 0}%` }}
            />
          </span>
        </span>
      </button>
      <CreditChange credits={game.credits} />
      {open && (
        <dl
          id="hold-details"
          className={`absolute top-full z-10 mt-1 max-h-[60vh] overflow-y-auto rounded-xl border border-slate-600 bg-slate-950 p-3 text-xs shadow-xl sm:w-72 ${slim ? 'right-0 min-w-[min(14rem,100vw-60px)] max-[21em]:left-0 max-[21em]:right-auto' : 'min-w-[min(14rem,100vw-24px)] left-0 right-0 sm:right-auto max-[19.9em]:left-auto max-[19.9em]:right-0 max-[19.9em]:w-[calc(100vw-24px)]'}`}
        >
          {details.map(([label, value]) => (
            <div key={label} className="flex flex-wrap justify-between gap-x-3 py-0.5">
              <dt className="text-slate-400">{label}</dt>
              <dd className="num ml-auto text-right font-semibold text-white">{value}</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  )
}
