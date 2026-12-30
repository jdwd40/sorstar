import type { GameState, Planet } from '../../types/game'
import { COMMODITY_MAP } from '../../data/gameData'
import { activeContracts } from '../../services/contractService'
import { GATE_DAYS, TOLL_PER_BAY, type GateQuote } from '../../services/gateService'
import { forecastSale } from '../../services/intelService'
import { describeEventMoves, eventDefinition, sectorEvents } from '../../services/marketEventService'
import { fmt, fmtClock, fmtMoney, fmtUnits } from '../../utils/format'
import GateArt from './GateArt'

export type Way = 'highway' | 'gate'

export interface HighwayQuote {
  cost: number
  units: number
  ms: number
  arriveDay: number
}

/** The highway and the gate side by side, before either is paid for. */
export default function GateCompare({ game, dest, gate, highway, way, choose }: {
  game: GameState
  dest: Planet
  gate: GateQuote
  highway: HighwayQuote
  way: Way
  choose: (way: Way) => void
}) {
  const days = { highway: highway.arriveDay - game.day, gate: GATE_DAYS }
  const jobs = activeContracts(game).filter((c) => c.destinationPlanetId === dest.id)
  const onTime = (arriveDay: number) => `${jobs.filter((c) => c.deadlineDay >= arriveDay).length} of ${jobs.length}`
  const nav = game.ship.navLevel >= 1
  // What the hold should fetch on each arrival day. Only an array can say.
  const cargo = Object.entries(game.cargo).filter(([, qty]) => qty > 0) as [keyof typeof COMMODITY_MAP, number][]
  const worth = (after: number) =>
    cargo.reduce((sum, [id, qty]) => sum + (forecastSale(game, dest.id, id, qty, after)?.expected.proceeds ?? 0), 0)
  const rows: [string, string, string][] = [
    ['You pay', highway.cost > 0 ? `${fmtMoney(highway.cost)} fuel` : 'nothing', `${fmtMoney(gate.toll)} toll`],
    ['Truck fuel burned', `${fmtUnits(highway.units)} units`, 'none'],
    ['Flying time', fmtClock(highway.ms), 'seconds'],
    ['Arrives', `Day ${fmt(highway.arriveDay)}`, `Day ${fmt(gate.arriveDay)}`],
    ['Cash after', fmtMoney(game.credits - highway.cost), fmtMoney(gate.left)],
  ]
  if (jobs.length) rows.push(['Contracts here in time', onTime(highway.arriveDay), onTime(gate.arriveDay)])
  if (nav && cargo.length) rows.push(['Your cargo there, about', fmtMoney(worth(days.highway)), fmtMoney(worth(days.gate))])
  const events = sectorEvents(game.activeEvents, game.day).filter((e) => e.planetId === dest.id)

  return (
    <section aria-labelledby="gate-compare" className="mb-4 text-sm text-slate-200">
      <h3 id="gate-compare" className="panel-heading mb-2 flex items-center gap-2">
        <GateArt className="h-8 w-8" />
        Highway or hypergate
      </h3>
      <div role="radiogroup" aria-labelledby="gate-compare" className="mb-2 grid grid-cols-2 gap-2">
        {(['highway', 'gate'] as const).map((id) => (
          <label
            key={id}
            className={`flex min-h-11 cursor-pointer items-center justify-center rounded-lg border px-2 py-1 text-center font-semibold focus-within:ring-2 focus-within:ring-cyan-300 ${
              way === id ? 'border-cyan-300 bg-cyan-500/15 text-white' : 'border-slate-600 text-slate-200'
            }`}
          >
            <input type="radio" name="gate-way" className="sr-only" checked={way === id} onChange={() => choose(id)} />
            {id === 'highway' ? 'Fly the highway' : 'Use the gate'}
          </label>
        ))}
      </div>
      <table className="num w-full text-xs sm:text-sm">
        <thead className="sr-only">
          <tr>
            <th scope="col">What</th>
            <th scope="col">Highway</th>
            <th scope="col">Hypergate</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(([label, road, ring]) => (
            <tr key={label} className="border-t border-slate-700/60">
              <th scope="row" className="py-1 pr-2 text-left font-normal text-slate-300">
                {label}
              </th>
              <td className={`px-1 py-1 text-right ${way === 'highway' ? 'font-semibold text-white' : ''}`}>{road}</td>
              <td className={`py-1 pl-1 text-right ${way === 'gate' ? 'font-semibold text-white' : ''}`}>{ring}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="num mt-1 text-xs text-slate-300">
        Toll: {fmtMoney(gate.base)} for the passage
        {gate.bays > 0
          ? ` and ${fmt(gate.bays)} loaded ${gate.bays === 1 ? 'bay' : 'bays'} at ${fmtMoney(TOLL_PER_BAY)}, ${fmtMoney(gate.bays * TOLL_PER_BAY)}.`
          : `, and ${fmtMoney(TOLL_PER_BAY)} for each loaded bay.`}
      </p>
      {events.map((event) => (
        <p key={event.id} className="mt-2 rounded-lg border border-amber-400/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-100">
          {nav
            ? `${eventDefinition(event)?.name ?? event.eventType} (${describeEventMoves(event)}): by gate it is ${
                gate.arriveDay < event.endDay ? 'still running' : 'over'
              } when you land, by highway ${highway.arriveDay < event.endDay ? 'still running' : 'over'}.`
            : 'A market event is running there. A Navigation Array says whether it will last until you land.'}
        </p>
      ))}
    </section>
  )
}
