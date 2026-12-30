import { Fragment, useMemo, useState } from 'react'
import type { CommodityId, GameState, Planet } from '../types/game'
import { COMMODITIES, COMMODITY_MAP, PLANET_TYPE_META } from '../data/gameData'
import { holdCapacity } from '../services/shipService'
import { cargoFree, cargoUsed, planetTrade, priceDirection, quoteBuy, quoteSell } from '../services/marketService'
import { commodityEventScale } from '../services/marketEventService'
import { fmt, fmtMoney } from '../utils/format'
import type { ActionResult } from '../context/GameContext'
import MarketAlert, { EventMoveBadge } from './ui/MarketAlert'
import { IconPlanetType } from './ui/Icons'
import CargoMove from './market/CargoMove'
import CommodityArt from './market/CommodityArt'
import PriceTrend from './market/PriceTrend'
import { priceSeries } from '../services/priceHistoryService'

interface MarketPanelProps {
  game: GameState
  planet: Planet
  buy: (commodityId: CommodityId, qty: number) => ActionResult
  sell: (commodityId: CommodityId, qty: number) => ActionResult
}

function priceBand(price: number, base: number, mod: number): 'cheap' | 'fair' | 'dear' {
  const fair = base * mod
  const ratio = price / fair
  if (ratio <= 0.85) return 'cheap'
  if (ratio >= 1.15) return 'dear'
  return 'fair'
}

// The band is read from the buyer's side: green is a bargain, red is dear.
const PRICE_COLOR: Record<'cheap' | 'fair' | 'dear', string> = {
  cheap: 'text-emerald-300 bg-emerald-500/15',
  fair: 'text-white',
  dear: 'text-rose-300 bg-rose-500/15',
}

const ARROW: Record<'up' | 'down' | 'flat', string> = {
  up: '▲',
  down: '▼',
  flat: '·',
}

// Same side as the band, so a green arrow never sits under a red price: a
// rise is amber pressure, a fall is green.
const ARROW_COLOR: Record<'up' | 'down' | 'flat', string> = {
  up: 'text-amber-300',
  down: 'text-emerald-300',
  flat: 'text-slate-500',
}

// The goods column stays put while a phone swipes across to Buy and Sell. The
// wrapper's 1rem padding counts against `left`, so -1rem pins it to the edge.
const STICKY_CELL = 'min-[20em]:sticky -left-4 z-10 bg-slate-900 pl-2 sm:static sm:bg-transparent'

type View = 'cards' | 'table'
const VIEW_KEY = 'sorstar.marketview'

/** The remembered layout, or cards on a narrow screen and the table on a wide one. */
function useView(): [View, (view: View) => void] {
  const [view, setView] = useState<View>(() => {
    try {
      const saved = window.localStorage.getItem(VIEW_KEY)
      if (saved === 'cards' || saved === 'table') return saved
    } catch {
      // Storage is blocked: the choice lasts as long as the page does.
    }
    return window.matchMedia('(max-width: 39.99em)').matches ? 'cards' : 'table'
  })
  return [
    view,
    (next) => {
      setView(next)
      try {
        window.localStorage.setItem(VIEW_KEY, next)
      } catch {
        // Kept above for this page.
      }
    },
  ]
}

const SORTS = {
  market: 'Market order',
  price: 'Price, low first',
  value: 'Cheapest for this world',
  change: 'Biggest fall first',
  stock: 'Most stock',
  held: 'Most held',
} as const
type Sort = keyof typeof SORTS

/**
 * The market.
 *
 * Every number here is the number the trade services will charge: the quotes
 * come from `quoteBuy`/`quoteSell` with the same event multiplier those
 * functions apply, and the affordable maximum is found by bisecting the same
 * quote rather than by dividing credits by a price that then rises as the order
 * fills. So the table can be read before the button is pressed and still be
 * true afterwards.
 */
export default function MarketPanel({ game, planet, buy, sell }: MarketPanelProps) {
  const [inputs, setInputs] = useState<Record<string, string>>({})
  const meta = PLANET_TYPE_META[planet.type]
  const capacity = holdCapacity(game.ship)
  const free = cargoFree(game)
  const used = cargoUsed(game)
  const [view, setView] = useView()
  const [sort, setSort] = useState<Sort>('market')
  const [trend, setTrend] = useState<CommodityId | null>(null)
  const [moves, setMoves] = useState<Partial<Record<CommodityId, { n: number; kind: 'buy' | 'sell'; qty: number }>>>({})

  const rows = useMemo(() => {
    return COMMODITIES.map((commodity) => {
      const owned = game.cargo[commodity.id]
      const inputStr = inputs[commodity.id] ?? '1'
      const parsedQty = Number(inputStr)
      const qty = Number.isFinite(parsedQty) && parsedQty > 0 ? Math.floor(parsedQty) : 0

      const listing = game.markets[planet.id]?.[commodity.id]
      // Quoted with the same event multiplier the trade services apply, so a
      // price shown during a shortage is the price that will be charged.
      const eventScale = commodityEventScale(game.activeEvents, planet.id, commodity.id, game.day)

      // The buy price rises as stock is drained, so the affordable maximum needs
      // a bisection, not a divide.
      const maxByCredits = (() => {
        if (!listing) return 0
        let lo = 0
        // Never past what is in stock or fits aboard: a quote is filled unit by unit.
        let hi = Math.max(0, Math.min(listing.stock, free, Math.floor(game.credits / Math.max(1, listing.price))))
        while (lo < hi) {
          const mid = Math.ceil((lo + hi) / 2)
          if (quoteBuy(planet, commodity, listing, mid, game.day, eventScale).cost <= game.credits) lo = mid
          else hi = mid - 1
        }
        return lo
      })()
      const maxBuy = Math.max(0, Math.min(listing?.stock ?? 0, free, maxByCredits))

      const buyQuote = listing
        ? quoteBuy(planet, commodity, listing, qty, game.day, eventScale)
        : { unitPrice: 0, cost: 0 }
      const buyCost = qty > 0 ? buyQuote.cost : 0
      const canBuy = qty > 0 && qty <= maxBuy
      const canSell = qty > 0 && qty <= owned
      const sellQuote = listing
        ? quoteSell(planet, commodity, listing, qty, game.day, eventScale)
        : { proceeds: 0 }
      const sellValue = sellQuote.proceeds
      const sellUnit = qty > 0 ? sellValue / qty : 0

      let buyTooltip = `Buy ${qty} for ${fmtMoney(buyCost)}`
      if (!canBuy) {
        if (!listing || listing.stock < qty) buyTooltip = 'Not enough stock on this market'
        else if (free <= 0) buyTooltip = 'The trailer is full'
        else if (game.credits < buyCost) buyTooltip = `Need ${fmtMoney(buyCost - game.credits)} more credits`
        else buyTooltip = 'Cannot buy that quantity'
      }

      const band = listing ? priceBand(listing.price, commodity.basePrice, planet.priceMods[commodity.id]) : 'fair'
      const dir = listing ? priceDirection(listing) : 'flat'

      return {
        commodity,
        listing,
        owned,
        qty,
        inputStr,
        maxBuy,
        buyCost,
        buyUnit: buyQuote.unitPrice,
        canBuy,
        canSell,
        sellValue,
        sellUnit,
        buyTooltip,
        band,
        dir,
        // An event on this good is visible on the alert strip above; here it
        // just marks the row, coloured by the sign of the multiplier.
        eventPct: eventScale === 1 ? 0 : Math.round((eventScale - 1) * 100),
        eventScale,
        series: priceSeries(game.priceHistory, game.day, planet.id, commodity.id, listing?.price ?? 0),
        basis: game.costBasis[commodity.id],
      }
    })
  }, [game, planet, inputs, free])

  // Ordered when asked and when the day or port changes, never by a trade: rows
  // that moved under a finger would sell the wrong good.
  const orderKey = `${sort}|${planet.id}|${game.day}`
  const ordering = () => {
    const rank = (row: (typeof rows)[number]): number => {
      const price = row.listing?.price ?? 0
      if (sort === 'price') return price
      if (sort === 'value') return price / (row.commodity.basePrice * planet.priceMods[row.commodity.id])
      if (sort === 'change') return (price - (row.listing?.prevPrice ?? price)) / Math.max(1, price)
      if (sort === 'stock') return -(row.listing?.stock ?? 0)
      if (sort === 'held') return -row.owned
      return 0
    }
    return { key: orderKey, ids: [...rows].sort((a, b) => rank(a) - rank(b)).map((row) => row.commodity.id) }
  }
  const [order, setOrder] = useState(ordering)
  if (order.key !== orderKey) setOrder(ordering())
  const sorted = order.ids.flatMap((id) => rows.find((row) => row.commodity.id === id) ?? [])

  const setQty = (id: string, raw: string) => {
    setInputs((prev) => ({ ...prev, [id]: raw }))
  }

  const trade = (kind: 'buy' | 'sell', id: CommodityId, qty: number) => {
    if (qty <= 0) return
    const res = (kind === 'buy' ? buy : sell)(id, qty)
    if (!res.ok) return
    setQty(id, '1')
    setMoves((prev) => ({ ...prev, [id]: { n: (prev[id]?.n ?? 0) + 1, kind, qty } }))
  }
  const handleBuy = (id: CommodityId, qty: number) => trade('buy', id, qty)
  const handleSell = (id: CommodityId, qty: number) => trade('sell', id, qty)

  /** What an order leaves behind, or why it cannot be made. */
  const buyPreview = (row: (typeof rows)[number]) =>
    row.canBuy ? (
      <>
        <span className="block text-slate-200">{fmtMoney(row.buyCost)}</span>
        {/* The average fill is only news when the order moves the price. */}
        {row.qty > 1 && Math.round(row.buyUnit) !== row.listing?.price && (
          <span className="block text-amber-300/80">avg {fmtMoney(row.buyUnit)}/u</span>
        )}
        <span className="block">leaves {fmtMoney(game.credits - row.buyCost)}</span>
        <span className="block">{fmt(free - row.qty)} bays free</span>
      </>
    ) : (
      <span className="block">
        {row.qty <= 0
          ? 'enter a quantity'
          : (row.listing?.stock ?? 0) < row.qty
            ? 'not enough stock'
            : free < row.qty
              ? free === 0
                ? 'trailer full'
                : `only ${fmt(free)} bays`
              : `${fmtMoney(row.buyCost - game.credits)} short`}
      </span>
    )

  const sellPreview = (row: (typeof rows)[number]) => {
    if (!row.canSell) return <span className="block">{row.owned === 0 ? 'none held' : `only ${fmt(row.owned)} held`}</span>
    const profit = row.basis === undefined ? undefined : Math.round(row.sellValue - row.basis * row.qty)
    return (
      <>
        <span className="block text-slate-200">{fmtMoney(row.sellValue)}</span>
        {row.qty > 1 && Math.round(row.sellUnit) !== row.listing?.price && (
          <span className="block text-amber-300/80">avg {fmtMoney(row.sellUnit)}/u</span>
        )}
        {profit !== undefined && (
          <span className={`block ${profit >= 0 ? 'text-emerald-300' : 'text-rose-300'}`}>
            {profit >= 0 ? `${fmtMoney(profit)} profit` : `${fmtMoney(-profit)} loss`}
          </span>
        )}
        <span className="block">leaves {fmtMoney(game.credits + row.sellValue)}</span>
        <span className="block">{fmt(free + row.qty)} bays free</span>
      </>
    )
  }

  const trendButton = (id: CommodityId) => (
    <button
      type="button"
      onClick={() => setTrend(trend === id ? null : id)}
      aria-expanded={trend === id}
      aria-controls={`trend-${id}`}
      className="min-h-11 rounded-md px-1 text-[11px] font-semibold text-indigo-300 underline underline-offset-2 hover:text-white"
    >
      {trend === id ? 'Hide trend' : 'Trend'}
    </button>
  )

  const change = (row: (typeof rows)[number]) =>
    row.listing && (
      <span className={`num text-[11px] ${ARROW_COLOR[row.dir]}`}>
        {ARROW[row.dir]} {Math.round(((row.listing.price - row.listing.prevPrice) / Math.max(1, row.listing.prevPrice)) * 100)}%
        <span className="sr-only"> since yesterday</span>
      </span>
    )

  // What this world plainly makes and wants, from its own prices (#183).
  const makesWants = planetTrade(planet)
  const goodsList = (ids: CommodityId[]) => ids
      .map((id) => COMMODITY_MAP[id].name.toLowerCase())
      .join(', ')
      .replace(/, ([^,]*)$/, ' and $1')
  return (
    <div className="space-y-4">
      <MarketAlert game={game} planet={planet} />

      <div className="card p-4 sm:p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="panel-heading text-indigo-300/90">Market</h3>
            <p className="mt-0.5 flex items-center gap-2 text-sm text-slate-300">
              <span className="font-semibold text-white">{planet.name}</span>
              <span className={`flex items-center gap-1 text-[10px] font-medium uppercase tracking-wide ${meta.color}`}>
                <IconPlanetType type={planet.type} className="h-3 w-3" />
                {planet.type}
              </span>
            </p>
            {(makesWants.makes.length > 0 || makesWants.wants.length > 0) && (
              <p className="mt-1 text-xs text-slate-400">
                {makesWants.makes.length > 0 && <>Makes {goodsList(makesWants.makes)}. </>}
                {makesWants.wants.length > 0 && <>Wants {goodsList(makesWants.wants)}.</>}
              </p>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500">
            <span className="flex items-center gap-1.5" title="Price against this world's usual level">
              <span className={`rounded px-1 ${PRICE_COLOR.cheap}`}>cheap</span>
              <span className={`rounded px-1 ${PRICE_COLOR.dear}`}>dear</span>
            </span>
            <span title="A ▲ or ▼ means the price moved since yesterday">
              <span className={ARROW_COLOR.up}>▲</span> rising ·{' '}
              <span className={ARROW_COLOR.down}>▼</span> falling
            </span>
          </div>
        </div>

        <div className="port-backdrop mb-3 h-6 rounded-md" aria-hidden="true" />

        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap gap-1" role="group" aria-label="Market layout">
            {(['cards', 'table'] as const).map((v) => (
              <button
                key={v}
                type="button"
                onClick={() => setView(v)}
                aria-pressed={view === v}
                className={`min-h-11 rounded-lg px-3 text-xs font-semibold ${
                  view === v ? 'bg-indigo-500/35 text-white' : 'bg-slate-800/60 text-slate-300 hover:text-white'
                }`}
              >
                {v === 'cards' ? 'Cards' : 'Terminal'}
              </button>
            ))}
          </div>
          <label className="flex min-w-0 max-w-full items-center gap-2 text-xs text-slate-400">
            Sort
            <select
              value={sort}
              onChange={(e) => setSort(e.target.value as Sort)}
              className="min-h-11 min-w-0 rounded-lg border border-slate-600 bg-slate-900 px-2 text-sm text-white"
            >
              {Object.entries(SORTS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
        </div>

        {view === 'cards' ? (
          <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {sorted.map((row) => {
              const { commodity, listing, owned, inputStr, qty, maxBuy, eventScale } = row
              return (
                <li key={commodity.id} className="flex min-w-0 flex-col gap-2 rounded-xl border border-slate-700/60 bg-slate-900/70 p-3">
                  <div className="relative flex flex-wrap items-center gap-3">
                    <CargoMove move={moves[commodity.id]} />
                    <CommodityArt id={commodity.id} />
                    <div className="min-w-[5rem] flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-semibold text-white">{commodity.name}</span>
                        {eventScale !== 1 && <EventMoveBadge scale={eventScale} title="A market event is moving this price" />}
                      </div>
                      <div className="num text-[11px] text-slate-400">
                        {fmt(listing?.stock ?? 0)} in stock
                        {/* Its own line from the start, so a first purchase does not move Buy and Sell. */}
                        <span className="block">
                          <span className={owned ? 'font-bold text-cyan-200' : ''}>{fmt(owned)} held</span>
                          {owned > 0 && row.basis !== undefined && ` at ${fmtMoney(row.basis)}`}
                        </span>
                      </div>
                    </div>
                    <div className="ml-auto text-right">
                      <div className={`num rounded px-1 font-bold ${PRICE_COLOR[row.band]}`}>{fmtMoney(listing?.price ?? 0)}</div>
                      <div className="text-[10px] text-slate-400">
                        {row.band !== 'fair' && `${row.band} `}
                        {change(row)}
                      </div>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="number"
                      inputMode="numeric"
                      min={1}
                      value={inputStr}
                      onChange={(e) => setQty(commodity.id, e.target.value)}
                      className="input-sm num min-h-11 w-20 text-right"
                      aria-label={`Quantity of ${commodity.name}`}
                    />
                    <button
                      type="button"
                      onClick={() => setQty(commodity.id, String(maxBuy > 0 ? maxBuy : 1))}
                      disabled={maxBuy <= 0}
                      className="btn-ghost min-h-11 !px-3 text-xs"
                    >
                      Max
                    </button>
                    <span className="ml-auto">{trendButton(commodity.id)}</span>
                  </div>
                  <div className="grid grid-cols-2 gap-2 text-center">
                    <div>
                      <button onClick={() => handleBuy(commodity.id, qty)} disabled={!row.canBuy} className="btn-primary min-h-11 w-full">
                        Buy
                      </button>
                      <div className="num mt-1 min-h-[3.75rem] text-[11px] leading-[0.95rem] text-slate-400">{buyPreview(row)}</div>
                    </div>
                    <div>
                      <button
                        onClick={() => handleSell(commodity.id, qty)}
                        disabled={!row.canSell}
                        className={`min-h-11 w-full ${row.canSell ? 'btn-success' : 'btn-ghost'}`}
                      >
                        Sell
                      </button>
                      <div className="num mt-1 min-h-[3.75rem] text-[11px] leading-[0.95rem] text-slate-400">{sellPreview(row)}</div>
                    </div>
                  </div>
                  {trend === commodity.id && <PriceTrend id={`trend-${commodity.id}`} name={commodity.name} series={row.series} />}
                </li>
              )
            })}
          </ul>
        ) : (
        <div className="table-wrap relative -mx-4 px-4 sm:mx-0 sm:px-0">
          <table className="w-full min-w-[36rem] text-sm">
            <thead>
              <tr className="table-head">
                <th className={`th ${STICKY_CELL}`}>Good</th>
                <th className="th text-right">Price</th>
                <th className="th text-right">Stock</th>
                <th className="th text-right">Held</th>
                <th className="th text-right">Qty</th>
                <th className="th text-center">Buy</th>
                <th className="th text-center">Sell</th>
              </tr>
            </thead>
            <tbody>
              {sorted.map((row) => {
                const {
                  commodity,
                  listing,
                  owned,
                  qty,
                  inputStr,
                  maxBuy,
                  canBuy,
                  canSell,
                  sellValue,
                  buyTooltip,
                  band,
                  dir,
                  eventPct,
                  eventScale,
                } = row
                return (
                  <Fragment key={commodity.id}>
                  <tr
                    className={`row row-hover ${
                      eventPct === 0 ? '' : eventScale > 1 ? 'bg-amber-500/[0.06]' : 'bg-emerald-500/[0.05]'
                    }`}
                  >
                    <td
                      className={`td ${STICKY_CELL} ${
                        eventPct === 0
                          ? ''
                          : eventScale > 1
                            ? 'shadow-[inset_3px_0_0_rgba(251,191,36,0.75)]'
                            : 'shadow-[inset_3px_0_0_rgba(52,211,153,0.7)]'
                      }`}
                    >
                      <div className="flex items-center gap-2">
                        <CommodityArt id={commodity.id} className="h-7 w-7" />
                        <div className="relative">
                          <CargoMove move={moves[commodity.id]} />
                          <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                            <span className="font-medium text-white">{commodity.name}</span>
                            {eventPct !== 0 && (
                              <EventMoveBadge
                                scale={eventScale}
                                title="A market event is moving this price"
                              />
                            )}
                          </div>
                          {trendButton(commodity.id)}
                        </div>
                      </div>
                    </td>
                    <td className="td text-right">
                      {/* Re-keyed on the price so a move re-flashes the cell on the
                          day it happens rather than once on first paint. */}
                      <div
                        key={`${commodity.id}-${listing?.price ?? 0}`}
                        className={`num -mr-1 ml-auto w-fit rounded px-1 font-semibold ${PRICE_COLOR[band]} ${
                          dir === 'up'
                            ? 'price-flash-up'
                            : dir === 'down'
                              ? 'price-flash-down'
                              : ''
                        }`}
                      >
                        {fmtMoney(listing?.price ?? 0)}
                      </div>
                      {listing && (
                        <div
                          className={`num text-[10px] ${ARROW_COLOR[dir]}`}
                          title={
                            dir === 'flat'
                              ? 'unchanged vs yesterday'
                              : `moved by ${dir === 'up' ? '+' : ''}${fmt(
                                  listing.price - listing.prevPrice,
                                )} cr vs yesterday`
                          }
                        >
                          <span>{ARROW[dir]}</span>{' '}
                          {listing.price > 0
                            ? Math.round(
                                ((listing.price - listing.prevPrice) / Math.max(1, listing.prevPrice)) * 100,
                              )
                            : 0}
                          %
                        </div>
                      )}
                    </td>
                    <td className="td text-right">
                      <div className="num text-slate-300">{listing ? fmt(listing.stock) : '—'}</div>
                      {listing && listing.stockMax > 0 && (
                        <div className="meter ml-auto mt-1 w-12" aria-hidden="true">
                          <div
                            className={`meter-fill ${
                              listing.stock <= listing.stockMax * 0.15
                                ? 'bg-rose-400'
                                : listing.stock <= listing.stockMax * 0.4
                                  ? 'bg-amber-400'
                                  : 'bg-emerald-400/80'
                            }`}
                            style={{ width: `${Math.min(100, (listing.stock / listing.stockMax) * 100)}%` }}
                          />
                        </div>
                      )}
                    </td>
                    <td className="td text-right">
                      {owned > 0 ? (
                        <div>
                          <div className="num ml-auto w-fit rounded-md bg-cyan-500/15 px-1.5 font-bold text-cyan-100 ring-1 ring-inset ring-cyan-400/30">
                            {fmt(owned)}
                          </div>
                          <div
                            className="meter ml-auto mt-1 w-10"
                            aria-hidden="true"
                            title={`${fmt(owned)} of ${fmt(cargoUsed(game))} cargo bays`}
                          >
                            <div
                              className="meter-fill bg-cyan-400/70"
                              style={{
                                width: `${Math.min(100, (owned / Math.max(1, cargoUsed(game))) * 100)}%`,
                              }}
                            />
                          </div>
                        </div>
                      ) : (
                        <span className="text-slate-600">—</span>
                      )}
                    </td>
                    <td className="td text-right">
                      <input
                        type="number"
                        min={1}
                        value={inputStr}
                        onChange={(e) => setQty(commodity.id, e.target.value)}
                        className="input-sm num min-h-11 w-16 text-right sm:w-20"
                        aria-label={`Quantity of ${commodity.name}`}
                      />
                      <button
                        onClick={() => setQty(commodity.id, String(maxBuy > 0 ? maxBuy : 1))}
                        disabled={maxBuy <= 0}
                        className="block min-h-11 w-full text-[10px] uppercase tracking-wider text-slate-500 hover:text-indigo-300 disabled:text-slate-700"
                        title="Fill in the most you can afford here, and the most this market has"
                      >
                        max
                      </button>
                    </td>
                    <td className="td text-center">
                      <button
                        onClick={() => handleBuy(commodity.id, qty)}
                        disabled={!canBuy}
                        title={buyTooltip}
                        className="btn-primary btn-sm min-h-11 w-full"
                      >
                        Buy
                      </button>
                      <div className="num mt-1 min-h-[3rem] whitespace-nowrap text-[10px] text-slate-400">{buyPreview(row)}</div>
                    </td>
                    <td className="td text-center">
                      <button
                        onClick={() => handleSell(commodity.id, qty)}
                        disabled={!canSell}
                        title={owned === 0 ? 'Nothing to sell' : `Sell ${qty} for ${fmtMoney(sellValue)}`}
                        className={`btn-sm min-h-11 w-full ${canSell ? 'btn-success' : 'btn-ghost'}`}
                      >
                        Sell
                      </button>
                      <div className="num mt-1 min-h-[3rem] whitespace-nowrap text-[10px] text-slate-400">{sellPreview(row)}</div>
                    </td>
                  </tr>
                  {trend === commodity.id && (
                    <tr>
                      <td className="td" colSpan={7}>
                        <PriceTrend id={`trend-${commodity.id}`} name={commodity.name} series={row.series} />
                      </td>
                    </tr>
                  )}
                  </Fragment>
                )
              })}
            </tbody>
          </table>
        </div>
        )}

        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
          <span>
            Trailer: <span className="num text-slate-300">{fmt(used)}</span> of{' '}
            <span className="num text-slate-300">{fmt(capacity)}</span> bays used
            {free === 0 ? <span className="ml-1 font-semibold text-rose-300">— FULL</span> : null}
          </span>
          {view === 'table' && <span className="sm:hidden">swipe the table →</span>}
        </div>

        {game.credits <= 0 && (
          <div className="mt-4 rounded-lg border border-rose-700/50 bg-rose-900/40 p-3 text-sm text-rose-200">
            You are out of credits. Sell cargo for some quick cash, or wait a day for
            prices to shift.
          </div>
        )}
      </div>
    </div>
  )
}