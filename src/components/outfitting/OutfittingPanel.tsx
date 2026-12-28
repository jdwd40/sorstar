import type { GameState, Ship } from '../../types/game'
import { RESALE_SHARE, outfitOffers, shieldedShare, type OutfitOffer, type OutfitPart } from '../../services/outfittingService'
import { engineSpec, holdCapacity } from '../../services/shipService'
import { loadedShip } from '../../services/massService'
import { fmt, fmtMoney } from '../../utils/format'

const GROUPS: [OutfitPart, string][] = [
  ['engine', 'Engine'],
  ['cargo', 'Cargo hold'],
  ['nav', 'Navigation'],
  ['shield', 'Cargo shielding'],
  ['reserve', 'Emergency reserve'],
]

/** The figures a change is judged on, with what is aboard now. */
function figures(game: GameState, ship: Ship): [string, string][] {
  const { acceleration, topSpeed, fuelPerLy } = engineSpec(ship)
  const loaded = loadedShip({ ship, cargo: game.cargo })
  const round = (v: number) => String(Math.round(v * 100) / 100)
  return [
    ['Capacity', `${fmt(holdCapacity(ship))} bays`],
    ['Loaded acceleration', `${round(acceleration * loaded.handling.acceleration)} m/s²`],
    ['Braking, loaded', `${round(loaded.handling.braking * 100)}%`],
    ['Cruise fuel', `${round(fuelPerLy)} a light year`],
    ['Top speed', `${round(topSpeed)} m/s`],
    ['Mass', `${loaded.total.toFixed(1)} t`],
    ['Cargo saved in a crash', `${round(shieldedShare(ship) * 100)}%`],
    ['Emergency reserve', ship.reserveUnits === undefined ? 'none' : `${ship.reserveUnits} units`],
  ]
}

interface OutfittingPanelProps {
  game: GameState
  /** The offer being looked at. The hangar above draws it. */
  preview: OutfitOffer | null
  setPreview: (offer: OutfitOffer | null) => void
  confirm: (offer: OutfitOffer) => void
}

/** What the yard can fit or take off. Nothing is bought until it is confirmed. */
export default function OutfittingPanel({ game, preview, setPreview, confirm }: OutfittingPanelProps) {
  const offers = outfitOffers(game)
  const history = game.ledger.entries.filter((e) => e.id.includes('/outfit-')).slice(-5).reverse()

  const card = (offer: OutfitOffer) => {
    const open = preview?.id === offer.id && preview.price === offer.price
    const money = offer.price >= 0 ? fmtMoney(offer.price) : `yard pays ${fmtMoney(-offer.price)}`
    const before = open ? figures(game, game.ship) : []
    const after = open ? figures(game, offer.ship) : []
    return (
      <li key={offer.id} className="space-y-2 rounded-lg border border-indigo-400/20 p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="font-semibold text-white">{offer.title}</p>
            <p className="text-xs text-slate-300">{offer.detail}</p>
          </div>
          <button onClick={() => setPreview(open ? null : offer)} aria-expanded={open} className="btn-sm btn-ghost">
            {open ? 'Cancel' : `Preview · ${money}`}
          </button>
        </div>
        {open && (
          <div role="group" aria-label={`Confirm: ${offer.title}`} className="space-y-2">
            <table className="num w-full text-xs">
              <thead>
                <tr className="text-left text-slate-400">
                  <th className="font-normal">With your cargo</th>
                  <th className="font-normal">Now</th>
                  <th className="font-normal">After</th>
                </tr>
              </thead>
              <tbody>
                {[...before, ['Cash', fmtMoney(game.credits)] as [string, string]].map(([name, now], i) => {
                  const then = i < after.length ? after[i][1] : fmtMoney(game.credits - offer.price)
                  return (
                    <tr key={name}>
                      <th scope="row" className="text-left font-normal text-slate-300">{name}</th>
                      <td className="text-white">{now}</td>
                      <td className={then === now ? 'text-slate-400' : 'font-semibold text-indigo-200'}>{then}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
            {offer.refusal && <p className="text-xs text-amber-200">{offer.refusal}</p>}
            <button onClick={() => confirm(offer)} disabled={offer.refusal !== null} className="btn-sm btn-primary">
              Confirm · {money}
            </button>
          </div>
        )}
      </li>
    )
  }

  return (
    <section aria-labelledby="outfitting-title" className="space-y-3 text-sm">
      <h3 id="outfitting-title" className="panel-heading text-indigo-300/90">Outfitting</h3>
      <p className="text-xs text-slate-300">
        The yard pays back {RESALE_SHARE * 100}% of what parts cost: about {fmtMoney(Math.floor(game.stats.upgradesInvested * RESALE_SHARE))} for everything fitted.
      </p>
      {GROUPS.map(([part, name]) => (
        <div key={part} className="card space-y-2 p-4">
          <h4 className="font-bold text-white">{name}</h4>
          <ul className="space-y-2">{offers.filter((o) => o.part === part).map(card)}</ul>
        </div>
      ))}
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
