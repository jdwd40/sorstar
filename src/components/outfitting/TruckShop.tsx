import { useRef, type ReactNode } from 'react'
import type { CabId, Cargo, GameState, Ship, TrailerId } from '../../types/game'
import { COMMODITIES } from '../../data/gameData'
import { CABS, TRAILERS, cabOf, trailerOf } from '../../data/rigs'
import { activeContracts } from '../../services/contractService'
import { tankCapacity } from '../../services/fuelService'
import { TONNES_PER_BAY, loadedShip } from '../../services/massService'
import { outfitOffers, shieldedShare, type OutfitOffer } from '../../services/outfittingService'
import { rigOffer, type RigChoice, type RigOffer } from '../../services/shipyardService'
import { MAX_STEP, cargoStep, engineSpec, engineStep, holdCapacity } from '../../services/shipService'
import { fmt, fmtMoney } from '../../utils/format'
import { shipLook } from '../hangar/hulls'
import { RigArt } from '../hangar/TruckArt'

type Side = RigChoice['part']
/** One figure to compare by. `more` says whether more of it is better; without it, neither is. */
interface Figure {
  name: string
  value: number
  text: string
  more?: boolean
}

const round = (v: number, places = 0) => Math.round(v * 10 ** places) / 10 ** places
const HEAVIEST = COMMODITIES.reduce((a, b) => (TONNES_PER_BAY[b.id] > TONNES_PER_BAY[a.id] ? b : a))
const NOTHING: Cargo = { food: 0, water: 0, fuel: 0, metals: 0, electronics: 0, medicine: 0, luxury: 0, crystals: 0 }

/** What the truck does as it would be, with what is aboard now and with the heaviest load there is. */
function figures(game: GameState, ship: Ship, side: Side): Figure[] {
  const now = loadedShip({ ship, cargo: game.cargo })
  const bays = holdCapacity(ship)
  const heavy = loadedShip({ ship, cargo: { ...NOTHING, [HEAVIEST.id]: bays } })
  const { acceleration, fuelPerLy } = engineSpec(ship)
  const speed = (name: string, value: number): Figure => ({ name, value, text: `${value} m/s`, more: true })
  const pull: Figure = { name: 'Pull', value: now.pull, text: `${now.pull} t`, more: true }
  const pulled: Figure = { name: 'Trailer and load', value: round(now.pulled), text: `${round(now.pulled)} t`, more: false }
  const off = round(acceleration * now.handling.acceleration * now.pullShare, 1)
  const saved = round(shieldedShare(ship) * 100)
  const rows: Figure[] = [
    { name: 'Bays', value: bays, text: fmt(bays), more: true },
    speed('Cruise with your load', now.cruise),
    speed(`Cruise full of ${HEAVIEST.name.toLowerCase()}`, heavy.cruise),
    ...(side === 'cab' ? [pull] : [pulled]),
    { name: 'Acceleration', value: off, text: `${off} m/s²`, more: true },
    { name: 'Fuel', value: round(fuelPerLy, 2), text: `${round(fuelPerLy, 2)} units/ly`, more: false },
    { name: 'Tank', value: tankCapacity(ship), text: `${tankCapacity(ship)} units`, more: true },
    { name: 'Load saved in a crash', value: saved, text: `${saved}%`, more: true },
    { name: 'Fuel reserve', value: ship.reserveUnits ?? 0, text: ship.reserveUnits === undefined ? 'none' : `${ship.reserveUnits} units`, more: true },
  ]
  // Only a trailer changes the bays.
  return side === 'cab' ? rows.filter(({ name }) => name !== 'Bays') : rows
}

/** Before and after, with only what changes unless it is a whole cab or trailer. */
function Compare({ game, ship, side, all, to }: { game: GameState; ship: Ship; side: Side; all: boolean; to: string }) {
  const [now, then] = [figures(game, game.ship, side), figures(game, ship, side)]
  const rows = now.map((a, i) => [a, then[i]] as const).filter(([a, b]) => all ? a.value || b.value : a.text !== b.text)
  if (rows.length === 0) return null
  return (
    <dl aria-label={`Now and ${to}`} className="num space-y-1 text-xs">
      {rows.map(([a, b]) => {
        const same = a.text === b.text
        const better = b.value > a.value === a.more
        return (
          <div key={a.name} className="flex flex-wrap justify-between gap-x-3">
            <dt className="text-slate-300">{a.name}</dt>
            <dd className="text-white">
              {a.text}
              {same ? (
                <span className="sr-only">, no change</span>
              ) : (
                <>
                  <span aria-hidden="true" className="mx-1.5 text-slate-300">→</span>
                  <span className="sr-only"> to </span>
                  <span className={`font-semibold ${better ? 'text-emerald-300' : 'text-amber-200'}`}>{b.text}</span>
                  <span className="sr-only">{better ? ', better' : ', worse'}</span>
                </>
              )}
            </dd>
          </div>
        )
      })}
    </dl>
  )
}

const priceText = (price: number) => (price >= 0 ? fmtMoney(price) : `you get ${fmtMoney(-price)}`)

/** What is still to be earned for it, as words and a bar. */
function Saving({ credits, price }: { credits: number; price: number }) {
  if (price <= credits) return null
  return (
    <div className="space-y-1">
      <p className="num text-xs text-amber-200">{fmtMoney(price - credits)} to go</p>
      <div className="meter" aria-hidden="true">
        <span className="meter-fill bg-gradient-to-r from-amber-400 to-yellow-300" style={{ width: `${Math.max(0, (credits / price) * 100)}%` }} />
      </div>
    </div>
  )
}

/** Why it cannot be done now, unless it is only the price: `Saving` says that. */
function Why({ offer, credits }: { offer: RigOffer | OutfitOffer; credits: number }) {
  const price = 'cashDue' in offer ? offer.cashDue : offer.price
  if (!offer.refusal || offer.refusal === `Needs ${price} cr.`) return 'cashDue' in offer ? null : <Saving credits={credits} price={price} />
  return <p className="text-xs text-amber-200">{offer.refusal}</p>
}

interface TruckShopProps {
  game: GameState
  /** The change being looked at. The hangar above draws it. */
  rig: RigChoice | null
  setRig: (choice: RigChoice | null) => void
  fitting: OutfitOffer | null
  setFitting: (offer: OutfitOffer | null) => void
  tradeIn: (offer: RigOffer) => void
  fit: (offer: OutfitOffer) => void
}

/**
 * One place for the whole truck: the cab on one side and the trailer on the
 * other. Each is improved a step at a time, traded in for another, or fitted out.
 */
export default function TruckShop({ game, rig, setRig, fitting, setFitting, tradeIn, fit }: TruckShopProps) {
  const { ship } = game
  const offers = outfitOffers(game)
  const look = shipLook(ship)
  const loaded = loadedShip(game)
  const [cab, trailer] = [cabOf(ship), trailerOf(ship)]
  const promised = activeContracts(game).length
  const history = game.ledger.entries.filter((e) => e.id.includes('/outfit-')).slice(-5).reverse()

  // The next step takes the place of the one bought, so a double tap or a held key must not buy that too.
  const lastStep = useRef(-Infinity)
  const buyStep = (offer: OutfitOffer) => {
    const now = performance.now()
    if (now - lastStep.current < 500) return
    lastStep.current = now
    fit(offer)
  }

  const swap = (choice: RigChoice) => {
    const offer = rigOffer(game, choice)
    const spec = choice.part === 'cab' ? CABS[choice.id] : TRAILERS[choice.id]
    const yours = choice.part === 'cab' ? cab : trailer
    const open = rig?.part === choice.part && rig.id === choice.id
    const after = loadedShip({ ship: offer.ship, cargo: game.cargo })
    const facts = choice.part === 'cab' ? `${after.cruise} m/s with your load, pulls ${after.pull} t` : `${fmt(holdCapacity(offer.ship))} bays`
    const name = `${choice.part}-${choice.id}`
    return (
      <li key={choice.id} className={`space-y-2 rounded-lg border p-3 ${open ? 'border-indigo-300/70 bg-indigo-500/10' : 'border-slate-600/70'}`}>
        <button
          type="button"
          onClick={() => setRig(open ? null : choice)}
          aria-expanded={open}
          aria-controls={open ? name : undefined}
          className="flex min-h-11 w-full flex-wrap items-center gap-x-3 gap-y-1 rounded text-left"
        >
          <RigArt look={shipLook(offer.ship)} part={choice.part} className={choice.part === 'cab' ? 'h-12 w-16 shrink-0' : 'h-12 w-28 shrink-0'} />
          <span className="min-w-0 flex-[1_1_8rem]">
            <span className="block font-semibold text-white">{spec.name}</span>
            <span className="num block text-xs text-slate-300">{spec.className}. {facts}</span>
          </span>
          <span className="num font-bold text-indigo-200">
            <span className="sr-only">Swap for </span>
            {priceText(offer.cashDue)}
          </span>
        </button>
        <Saving credits={game.credits} price={offer.cashDue} />
        {open && (
          <div id={name} role="group" aria-label={`Swap for the ${spec.name}`} className="space-y-2">
            <Compare game={game} ship={offer.ship} side={choice.part} all to={spec.name} />
            <p className="num text-xs text-slate-200">
              {fmtMoney(offer.price)} new, less {fmtMoney(offer.allowance)} for your {yours.name}
              {offer.buyBack.map((b) => `, less ${fmtMoney(b.value)} for ${b.text}`)}.
            </p>
            <p className="text-xs text-slate-300">
              Your {choice.part === 'cab' ? 'engine' : 'trailer'} steps, fittings and load come across
              {promised > 0 && `, and so do your ${promised === 1 ? 'delivery' : `${promised} deliveries`}`}. Insurance needs a new quote.
            </p>
            <Why offer={offer} credits={game.credits} />
            <button type="button" onClick={() => tradeIn(offer)} disabled={offer.refusal !== null} className="btn-primary min-h-11 w-full text-sm">
              Swap · {priceText(offer.cashDue)}
            </button>
          </div>
        )}
      </li>
    )
  }

  /** The next step, bought where it is shown. */
  const improve = (side: Side) => {
    const part = side === 'cab' ? 'engine' : 'cargo'
    const step = side === 'cab' ? engineStep(ship) : cargoStep(ship)
    const offer = offers.find((o) => o.id.startsWith(`${part}-up-`))
    return (
      <div className="space-y-2 rounded-lg bg-slate-900/60 p-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h5 className="font-semibold text-white">{side === 'cab' ? 'Better engine' : 'Bigger trailer'}</h5>
          <span className="num text-xs text-slate-300">Step {step} of {MAX_STEP}</span>
        </div>
        <div className="meter" aria-hidden="true">
          <span className="meter-fill bg-gradient-to-r from-indigo-400 to-cyan-300" style={{ width: `${(step / MAX_STEP) * 100}%` }} />
        </div>
        {offer ? (
          <>
            <Compare game={game} ship={offer.ship} side={side} all={false} to="Next" />
            <Why offer={offer} credits={game.credits} />
            <button
              type="button"
              onClick={() => buyStep(offer)}
              onKeyDown={(e) => e.repeat && e.preventDefault()}
              disabled={offer.refusal !== null}
              className="btn-primary min-h-11 w-full text-sm"
            >
              Improve · {fmtMoney(offer.price)}
            </button>
          </>
        ) : (
          <p className="text-xs text-emerald-300">As good as it gets.</p>
        )}
      </div>
    )
  }

  const extra = (side: Side) => (offer: OutfitOffer) => {
    const open = fitting?.id === offer.id && fitting.price === offer.price
    return (
      <li key={offer.id} className="space-y-2 border-t border-slate-700 pt-2">
        <button
          type="button"
          onClick={() => setFitting(open ? null : offer)}
          aria-expanded={open}
          className="flex min-h-11 w-full flex-wrap items-center justify-between gap-x-3 rounded text-left"
        >
          <span className="min-w-0 flex-[1_1_10rem]">
            <span className="block font-semibold text-white">{offer.title}</span>
            <span className="block text-xs text-slate-300">{offer.detail}</span>
          </span>
          <span className="num font-semibold text-indigo-200">{priceText(offer.price)}</span>
        </button>
        {open && (
          <div role="group" aria-label={`Confirm: ${offer.title}`} className="space-y-2">
            <Compare game={game} ship={offer.ship} side={side} all={false} to="After" />
            <Why offer={offer} credits={game.credits} />
            <button type="button" onClick={() => fit(offer)} disabled={offer.refusal !== null} className="btn-primary min-h-11 w-full text-sm">
              Confirm · {priceText(offer.price)}
            </button>
          </div>
        )}
      </li>
    )
  }

  const column = (side: Side, name: string, className: string, facts: [string, string][], choices: RigChoice[], parts: OutfitOffer[]): ReactNode => (
    <section aria-labelledby={`shop-${side}`} className="card min-w-0 space-y-3 p-4">
      <div className="flex flex-wrap items-end gap-x-3 gap-y-1">
        <RigArt look={look} part={side} className={side === 'cab' ? 'h-16 w-20 shrink-0' : 'h-16 w-36 shrink-0'} />
        <div className="min-w-0 flex-[1_1_7rem]">
          <p className="text-xs text-slate-300">Your {side}</p>
          <h4 id={`shop-${side}`} className="text-lg font-bold leading-tight text-white">{name}</h4>
          <p className="text-xs text-slate-300">{className}</p>
        </div>
      </div>
      <dl className="num grid grid-cols-[repeat(auto-fit,minmax(6.5rem,1fr))] gap-2">
        {facts.map(([label, value]) => (
          <div key={label} className="rounded-lg bg-slate-900/60 px-3 py-2">
            <dt className="text-xs text-slate-300">{label}</dt>
            <dd className="font-bold text-white">{value}</dd>
          </div>
        ))}
      </dl>
      {improve(side)}
      <h5 className="font-semibold text-white">Swap it for</h5>
      <ul className="space-y-2">{choices.map(swap)}</ul>
      <details className="group" open={parts.some((o) => o.id === fitting?.id) || undefined}>
        <summary className="flex min-h-11 cursor-pointer items-center font-semibold gap-2 text-indigo-200">
          <span aria-hidden="true" className="transition-transform group-open:rotate-90 motion-reduce:transition-none">▸</span>
          {side === 'cab' ? 'Engine makers, navigation and reserve' : 'Shielding'}
        </summary>
        <ul className="space-y-2">{parts.map(extra(side))}</ul>
      </details>
    </section>
  )

  const over = loaded.pulled > loaded.pull
  const extras = offers.filter((o) => !/^(engine|cargo)-up-/.test(o.id))
  return (
    <section aria-labelledby="truck-shop" className="space-y-3 text-sm">
      <div>
        <h3 id="truck-shop" className="panel-heading text-indigo-300/90">Truck shop</h3>
        <p className="mt-1 text-xs text-slate-300">
          A faster cab makes more trips. A bigger trailer makes more of each. The yard pays back half of what anything cost.
        </p>
        {over && (
          <p className="num mt-1 text-xs text-amber-200">
            Your {cab.name} is pulling {round(loaded.pulled)} t and is rated for {loaded.pull} t: it cruises at {loaded.cruise} m/s in place of {loaded.cruiseEmpty}.
          </p>
        )}
      </div>
      <div className="grid items-start gap-3 lg:grid-cols-2">
        {column(
          'cab',
          cab.name,
          cab.className,
          [
            ['Cruise', `${loaded.cruise} m/s`],
            ['Pull', `${round(loaded.pulled)} of ${loaded.pull} t`],
            ['Fuel', `${round(engineSpec(ship).fuelPerLy, 2)} units/ly`],
          ],
          (Object.keys(CABS) as CabId[]).filter((id) => id !== cab.id).map((id) => ({ part: 'cab', id })),
          extras.filter((o) => o.part === 'engine' || o.part === 'nav' || o.part === 'reserve'),
        )}
        {column(
          'trailer',
          trailer.name,
          trailer.className,
          [
            ['Bays', fmt(holdCapacity(ship))],
            ['Empty weight', `${round(loaded.pulled - loaded.cargo)} t`],
          ],
          (Object.keys(TRAILERS) as TrailerId[]).filter((id) => id !== trailer.id).map((id) => ({ part: 'trailer', id })),
          extras.filter((o) => o.part === 'cargo' || o.part === 'shield'),
        )}
      </div>
      {history.length > 0 && (
        <div className="card p-4">
          <h4 className="font-bold text-white">Recent work</h4>
          <ul className="num mt-1 space-y-1 text-xs text-slate-300">
            {history.map((e) => (
              <li key={e.id}>Day {e.day}: {e.text}</li>
            ))}
          </ul>
        </div>
      )}
    </section>
  )
}
