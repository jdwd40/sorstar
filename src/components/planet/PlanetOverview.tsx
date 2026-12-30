import { useCallback, useEffect, useRef, type ReactNode } from 'react'
import { COMMODITY_MAP, PLANET_MAP } from '../../data/gameData'
import type { DueDelivery, LocalListing, LocalNews, PlanetFacts } from '../../planets/overview'
import type { CommodityId } from '../../types/game'
import { fmt, fmtMoney } from '../../utils/format'
import Modal from '../Modal'
import GameBadge from '../ui/GameBadge'
import { IconCheck, IconPlanetType, IconScroll } from '../ui/Icons'
import { EventMoveBadge } from '../ui/MarketAlert'
import PlanetVisual from '../ui/PlanetVisual'

interface PlanetOverviewProps {
  facts: PlanetFacts
  credits: number
  freeBays: number
  /** The live view of the world. It fills its box; the portrait stands in until there is one. */
  scene?: ReactNode
  /** What the trip here cost, for a ship that has just docked. */
  receipt?: ReactNode
  /** These only leave the screen. Nothing is bought, sold or delivered here. */
  onMarket: () => void
  /** Absent unless an old contract is still open. */
  onContracts?: () => void
  /** Back and Escape: to the arrival report, for a ship that has just docked. */
  onBack: () => void
}

/** A docked trader's look at the world outside, with the market one tap away. */
export default function PlanetOverview({ facts, credits, freeBays, scene, receipt, onMarket, onContracts, onBack }: PlanetOverviewProps) {
  // The dialog takes focus again whenever its close handler changes, so it is given one that never does.
  const back = useRef(onBack)
  useEffect(() => {
    back.current = onBack
  }, [onBack])
  const close = useCallback(() => back.current(), [])

  const { name, lore } = facts
  const aboard = facts.listings.reduce((sum, l) => sum + l.held, 0)
  const promised = facts.listings.reduce((sum, l) => sum + l.promised, 0)
  const listed = facts.listings.filter((l) => l.role !== null || l.held > 0 || l.eventScale !== 1)

  return (
    <Modal onClose={close} labelledBy={receipt ? 'planet-arrived planet-title' : 'planet-title'} fullClass="planet-view">
      <header className="planet-head">
        <button type="button" onClick={onBack} className="btn-ghost min-h-11 text-sm">
          {receipt ? 'Arrival report' : 'Back'}
        </button>
        <p className="num flex flex-wrap justify-end gap-x-3 text-sm font-bold">
          <span className="whitespace-nowrap text-emerald-300">{fmtMoney(credits)}</span>
          <span className="whitespace-nowrap text-slate-100">
            {fmt(freeBays)} {freeBays === 1 ? 'bay' : 'bays'} free
          </span>
        </p>
      </header>

      <div className="planet-scene">
        {scene ?? (
          <div className="planet-portrait">
            <PlanetVisual planet={PLANET_MAP[facts.planetId]} size="2xl" label={`${name} from orbit`} />
          </div>
        )}
      </div>

      <div className="planet-facts" role="region" aria-labelledby="planet-title" tabIndex={0}>
        <section>
          {receipt && (
            <p id="planet-arrived" className="text-[10px] font-semibold uppercase tracking-[0.3em] text-indigo-300/90">
              Docked at
            </p>
          )}
          <h2 id="planet-title" className="text-2xl font-black leading-tight text-white">
            {name}
          </h2>
          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-slate-300">
            {facts.type && (
              <GameBadge tone="info">
                <IconPlanetType type={facts.type} className="h-3 w-3" />
                {facts.type}
              </GameBadge>
            )}
            {facts.population !== null && <span className="num">{fmt(facts.population)} residents</span>}
          </div>
          {!receipt && facts.description && <p className="mt-2 text-slate-200">{facts.description}</p>}
        </section>

        {receipt && (
          <section aria-label="Your trip" className="planet-receipt">
            {receipt}
          </section>
        )}

        {facts.deliveries.length > 0 && (
          <section aria-labelledby="planet-due">
            <h3 id="planet-due" className="panel-heading mb-2">
              Deliveries due here
            </h3>
            <ul className="space-y-1.5">
              {facts.deliveries.map((delivery) => (
                <Delivery key={delivery.contractId} delivery={delivery} />
              ))}
            </ul>
          </section>
        )}

        <section aria-labelledby="planet-news">
          <h3 id="planet-news" className="panel-heading mb-2">
            Local news, day {fmt(facts.day)}
          </h3>
          {facts.news.length > 0 ? (
            <ul className="space-y-3">
              {facts.news.map((item) => (
                <News key={item.id} item={item} />
              ))}
            </ul>
          ) : (
            <p className="text-slate-300">{facts.quietMessage}</p>
          )}
        </section>

        {listed.length > 0 && (
          <section>
            <table className="w-full">
              <caption className="panel-heading mb-1 text-left">Prices here today</caption>
              <thead>
                <tr className="text-xs text-slate-400">
                  <th scope="col" className="py-1 text-left font-semibold">
                    Good
                  </th>
                  <th scope="col" className="py-1 pl-2 text-right font-semibold">
                    One unit
                  </th>
                </tr>
              </thead>
              <tbody>
                {listed.map((listing) => (
                  <Listing key={listing.commodityId} listing={listing} />
                ))}
              </tbody>
            </table>
            <p className="mt-2 text-slate-300">
              {aboard === 0 ? (
                'Your hold is empty.'
              ) : promised === aboard ? (
                'Everything in your hold is promised to contracts.'
              ) : (
                <>
                  {promised > 0 ? 'Goods not promised to a contract sell' : 'Your whole hold sells'} here for{' '}
                  <span className="num font-bold text-cyan-100">{fmtMoney(facts.spareValue)}</span>.
                </>
              )}
            </p>
          </section>
        )}

        {(facts.exports.length > 0 || facts.imports.length > 0) && (
          <section aria-labelledby="planet-usual">
            <h3 id="planet-usual" className="panel-heading mb-1">
              Usual trade
            </h3>
            <p className="text-slate-300">The long-run pattern. Today’s prices can differ.</p>
            <dl className="planet-pairs mt-2">
              <dt>Typical exports</dt>
              <dd>{names(facts.exports) || 'Nothing: everything here is shipped in'}</dd>
              <dt>Typical imports</dt>
              <dd>{names(facts.imports)}</dd>
            </dl>
          </section>
        )}

        {lore && (
          <section aria-labelledby="planet-about">
            <h3 id="planet-about" className="panel-heading mb-1">
              About {name}
            </h3>
            <p className="text-slate-200">{lore.history}</p>
            <dl className="planet-pairs mt-3">
              <dt>Habitat</dt>
              <dd>{lore.habitat}</dd>
              <dt>Run by</dt>
              <dd>{lore.administration}</dd>
              <dt>Daily life</dt>
              <dd>{lore.living}</dd>
              <dt>In orbit</dt>
              <dd>{lore.landmarks.join(', ')}</dd>
            </dl>
          </section>
        )}
      </div>

      <div className="planet-actions">
        {onContracts && (
          <button type="button" onClick={onContracts} className="btn-ghost min-h-11 !px-1">
            Contracts
          </button>
        )}
        <button type="button" onClick={onMarket} className="btn-primary min-h-11 !px-1">
          Open market
        </button>
      </div>
    </Modal>
  )
}

const names = (ids: readonly CommodityId[]): string => ids.map((id) => COMMODITY_MAP[id].name).join(', ')

function Delivery({ delivery }: { delivery: DueDelivery }) {
  const { ready, daysLeft } = delivery
  return (
    <li
      className={`flex flex-wrap items-center justify-between gap-x-3 rounded-lg border px-3 py-2 ${
        ready ? 'border-emerald-400/40 bg-emerald-500/10 text-emerald-100' : 'border-violet-400/30 bg-violet-500/10 text-violet-100'
      }`}
    >
      <span className="flex min-w-0 items-center gap-2">
        {ready ? <IconCheck className="h-4 w-4 shrink-0" /> : <IconScroll className="h-4 w-4 shrink-0" />}
        <span>
          {fmt(delivery.quantity)} {delivery.name}: {ready ? 'ready to hand over' : `${fmt(delivery.quantity - delivery.held)} short`},{' '}
          {daysLeft <= 0 ? 'due today' : `${fmt(daysLeft)} ${daysLeft === 1 ? 'day' : 'days'} left`}
        </span>
      </span>
      <span className="num font-bold">{fmtMoney(delivery.reward)}</span>
    </li>
  )
}

function News({ item }: { item: LocalNews }) {
  return (
    <li>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <span className="font-bold text-white">{item.name}</span>
        <span className="num text-slate-300">{item.daysLeft === 1 ? 'Last day' : `${fmt(item.daysLeft)} days left`}</span>
      </div>
      {item.description && <p className="text-slate-200">{item.description}</p>}
      <div className="mt-1.5 flex flex-wrap gap-1.5">
        {item.moves.map((move) => (
          <EventMoveBadge key={move.commodityId} scale={move.multiplier} label={move.name} />
        ))}
      </div>
    </li>
  )
}

const DIRECTION = {
  up: { mark: '▲', said: 'up since yesterday', tone: 'text-amber-300' },
  down: { mark: '▼', said: 'down since yesterday', tone: 'text-emerald-300' },
  flat: { mark: '', said: 'same as yesterday', tone: 'text-slate-400' },
}

/** Goods owed to a contract are never also offered for sale. */
function aboardText({ held, promised, spareValue }: LocalListing): string {
  const aboard = `${fmt(held)} aboard`
  if (promised === 0) return `${aboard}, ${held === 1 ? 'sells' : 'sell'} for ${fmtMoney(spareValue)}`
  if (promised >= held) return `${aboard}, promised to a contract`
  return `${aboard}, ${fmt(promised)} promised. The other ${held - promised === 1 ? 'sells' : `${fmt(held - promised)} sell`} for ${fmtMoney(spareValue)}`
}

function Listing({ listing }: { listing: LocalListing }) {
  const direction = DIRECTION[listing.direction]
  return (
    <tr className="border-t border-slate-700/60 align-top">
      <th scope="row" className="py-1.5 text-left font-semibold text-white">
        {listing.name}
        <span className="num block text-xs font-normal text-slate-300">
          {fmt(listing.stock)} in stock
          {listing.held > 0 && `. ${aboardText(listing)}`}
        </span>
      </th>
      <td className="num whitespace-nowrap py-1.5 pl-2 text-right font-semibold text-white">
        {fmtMoney(listing.price)}{' '}
        <span className={direction.tone} aria-hidden="true">
          {direction.mark}
        </span>
        <span className="sr-only">, {direction.said}</span>
      </td>
    </tr>
  )
}
