import type { CabId, GameState, Ship, TrailerId } from '../../types/game'
import { CABS, TRAILERS, cabOf, trailerOf } from '../../data/rigs'
import { rigOffer, type RigChoice, type RigOffer } from '../../services/shipyardService'
import { engineSpec, holdCapacity } from '../../services/shipService'
import { loadedShip } from '../../services/massService'
import { tankCapacity, tankOf } from '../../services/fuelService'
import { activeContracts } from '../../services/contractService'
import { fmt, fmtMoney } from '../../utils/format'

/** The ship as flown with what is aboard now. */
function figures(game: GameState, ship: Ship): [string, string][] {
  const { acceleration, topSpeed, fuelPerLy } = engineSpec(ship)
  const loaded = loadedShip({ ship, cargo: game.cargo })
  const round = (v: number) => String(Math.round(v * 100) / 100)
  return [
    ['Capacity', `${fmt(holdCapacity(ship))} bays`],
    ['Empty mass', `${loaded.empty.toFixed(1)} t`],
    ['Tank', `${round(tankOf(ship))} of ${tankCapacity(ship)} units`],
    ['Cruise fuel', `${round(fuelPerLy)} a light year`],
    ['Cruise, loaded', `${loaded.cruise} m/s`],
    ['Trailer and load', `${Math.round(loaded.pulled)} t of ${loaded.pull} t pull`],
    ['Loaded acceleration', `${round(acceleration * loaded.handling.acceleration * loaded.pullShare)} m/s²`],
    ['Braking, loaded', `${round(loaded.handling.braking * 100)}%`],
    ['Top speed', `${round(topSpeed)} m/s`],
  ]
}

interface ShipyardPanelProps {
  game: GameState
  preview: RigChoice | null
  setPreview: (choice: RigChoice | null) => void
  confirm: (offer: RigOffer) => void
}

export default function ShipyardPanel({ game, preview, setPreview, confirm }: ShipyardPanelProps) {
  const choices: RigChoice[] = [
    ...(Object.keys(CABS) as CabId[]).filter((id) => id !== cabOf(game.ship).id).map((id) => ({ part: 'cab' as const, id })),
    ...(Object.keys(TRAILERS) as TrailerId[]).filter((id) => id !== trailerOf(game.ship).id).map((id) => ({ part: 'trailer' as const, id })),
  ]
  const promised = activeContracts(game).length
  return (
    <section aria-labelledby="shipyard-title" className="card space-y-2 p-4 text-sm">
      <h3 id="shipyard-title" className="font-bold text-white">Shipyard</h3>
      <p className="text-xs text-slate-300">One cab and one trailer at a time. The yard allows half the list price of yours.</p>
      <ul className="space-y-2">
        {choices.map((choice) => {
            const spec = choice.part === 'cab' ? CABS[choice.id] : TRAILERS[choice.id]
            const offer = rigOffer(game, choice)
            const open = preview?.part === choice.part && preview.id === choice.id
            const money = offer.cashDue >= 0 ? fmtMoney(offer.cashDue) : `yard pays ${fmtMoney(-offer.cashDue)}`
            const now = open ? figures(game, game.ship) : []
            const then = open ? figures(game, offer.ship) : []
            return (
              <li key={`${choice.part}-${choice.id}`} className="space-y-2 rounded-lg border border-indigo-400/20 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="font-semibold text-white">{spec.name}</p>
                    <p className="text-xs text-slate-300">{spec.className}. List {fmtMoney(spec.price)}.</p>
                  </div>
                  <button onClick={() => setPreview(open ? null : choice)} aria-expanded={open} className="btn-sm btn-ghost">
                    {open ? 'Cancel' : `Preview · ${money}`}
                  </button>
                </div>
                {open && (
                  <div role="group" aria-label={`Confirm: ${spec.name}`} className="space-y-2">
                    <table className="num w-full text-xs">
                      <thead>
                        <tr className="text-left text-slate-400">
                          <th className="font-normal">With your cargo</th>
                          <th className="font-normal">Now</th>
                          <th className="font-normal">{spec.name}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {now.map(([name, value], i) => (
                          <tr key={name}>
                            <th scope="row" className="text-left font-normal text-slate-300">{name}</th>
                            <td className="text-white">{value}</td>
                            <td className={then[i][1] === value ? 'text-slate-400' : 'font-semibold text-indigo-200'}>{then[i][1]}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    <ul className="num space-y-0.5 text-xs text-slate-200">
                      <li>Price {fmtMoney(offer.price)}, less {fmtMoney(offer.allowance)} for yours.</li>
                      {offer.buyBack.map((b) => (
                        <li key={b.text}>Bought back: {b.text}, {fmtMoney(b.value)}.</li>
                      ))}
                      <li>Other fittings, cargo, loans and contracts stay with you{promised ? ` (${promised} to deliver)` : ''}.</li>
                      <li>Insurance is quoted for one cab and trailer: take a new quote after a change.</li>
                    </ul>
                    {offer.refusal && <p className="text-xs text-amber-200">{offer.refusal}</p>}
                    <button onClick={() => confirm(offer)} disabled={offer.refusal !== null} className="btn-sm btn-primary">
                      Trade in · {money}
                    </button>
                  </div>
                )}
              </li>
            )
          })}
      </ul>
    </section>
  )
}
