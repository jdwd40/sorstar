import type { GameState, HullId, Ship } from '../../types/game'
import { shipOffer, type ShipOffer } from '../../services/shipyardService'
import { HULL_SPECS, engineSpec, holdCapacity, maxStep } from '../../services/shipService'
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
    ['Loaded acceleration', `${round(acceleration * loaded.handling.acceleration)} m/s²`],
    ['Braking, loaded', `${round(loaded.handling.braking * 100)}%`],
    ['Top speed', `${round(topSpeed)} m/s`],
    ['Upgrades up to', `engine ${maxStep(ship, 'engine')}, hold ${maxStep(ship, 'cargo')}`],
  ]
}

interface ShipyardPanelProps {
  game: GameState
  preview: HullId | null
  setPreview: (hull: HullId | null) => void
  confirm: (offer: ShipOffer) => void
}

export default function ShipyardPanel({ game, preview, setPreview, confirm }: ShipyardPanelProps) {
  const flown = game.ship.hull ?? 'starhopper'
  const promised = activeContracts(game).length
  return (
    <section aria-labelledby="shipyard-title" className="card space-y-2 p-4 text-sm">
      <h3 id="shipyard-title" className="font-bold text-white">Shipyard</h3>
      <p className="text-xs text-slate-300">One ship at a time. The yard allows half the list price of yours.</p>
      <ul className="space-y-2">
        {(Object.keys(HULL_SPECS) as HullId[])
          .filter((hull) => hull !== flown)
          .map((hull) => {
            const spec = HULL_SPECS[hull]
            const offer = shipOffer(game, hull)
            const open = preview === hull
            const money = offer.cashDue >= 0 ? fmtMoney(offer.cashDue) : `yard pays ${fmtMoney(-offer.cashDue)}`
            const now = open ? figures(game, game.ship) : []
            const then = open ? figures(game, offer.ship) : []
            return (
              <li key={hull} className="space-y-2 rounded-lg border border-indigo-400/20 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="font-semibold text-white">{spec.name}</p>
                    <p className="text-xs text-slate-300">{spec.className}. List {fmtMoney(spec.price)}.</p>
                  </div>
                  <button onClick={() => setPreview(open ? null : hull)} aria-expanded={open} className="btn-sm btn-ghost">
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
                      <li>Insurance is quoted for one hull: take a new quote for this one.</li>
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
