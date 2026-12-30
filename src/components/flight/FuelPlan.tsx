import type { FuelChoice, TripPlan } from '../../services/fuelService'
import { fmt, fmtMoney, fmtPrice, fmtUnits } from '../../utils/format'

const CHOICES: { id: FuelChoice; label: string; note: string }[] = [
  { id: 'enough', label: 'Enough', note: 'to arrive' },
  { id: 'spare', label: 'Some spare', note: 'to overtake' },
  { id: 'full', label: 'Fill up', note: 'all it holds' },
]

/** Metered fuel for a trip, before it is paid for: how much to take, what it costs, and what is left. */
export default function FuelPlan({ plan, port, to, choose }: {
  plan: TripPlan
  port: string
  to: string
  choose: (choice: FuelChoice) => void
}) {
  return (
    <section aria-labelledby="fuel-plan" className="mb-4 text-sm text-slate-200">
      <h3 id="fuel-plan" className="panel-heading mb-2">
        Truck fuel, {fmtPrice(plan.price)} a unit at {port}
      </h3>
      <div role="radiogroup" aria-labelledby="fuel-plan" className="mb-3 grid grid-cols-3 gap-2">
        {CHOICES.map(({ id, label, note }) => (
          <label
            key={id}
            className={`flex min-h-11 cursor-pointer flex-col items-center justify-center rounded-lg border px-2 py-1 text-center focus-within:ring-2 focus-within:ring-cyan-300 ${
              plan.choice === id ? 'border-cyan-300 bg-cyan-500/15 text-white' : 'border-slate-600 text-slate-200'
            }`}
          >
            <input
              type="radio"
              name="fuel-choice"
              className="sr-only"
              checked={plan.choice === id}
              onChange={() => choose(id)}
            />
            <span className="font-semibold">{label}</span>
            <span className="text-xs text-slate-300">{note}</span>
          </label>
        ))}
      </div>
      <dl className="num grid grid-cols-[1fr_auto] gap-x-4 gap-y-1">
        <dt>In the tank now</dt>
        <dd className="text-right">
          {fmtUnits(plan.aboard)} of {fmt(plan.capacity)} units
        </dd>
        <dt>Bought here</dt>
        <dd className="text-right">
          {fmt(plan.buy)} units, {fmtMoney(plan.cashDue)}
        </dd>
        {plan.stops.map((stop) => (
          <div key={stop.exitId} className="contents">
            <dt>
              Stop at {stop.name}, {fmtPrice(stop.price)} a unit
            </dt>
            <dd className="text-right">
              {fmt(stop.units)} units, {fmtMoney(stop.cost)}
            </dd>
          </div>
        ))}
        <dt>The trip burns, at cruise</dt>
        <dd className="text-right">{fmtUnits(plan.need)} units</dd>
        <dt>Left on reaching {to}</dt>
        <dd className="text-right font-semibold text-white">{fmtUnits(plan.arrival)} units</dd>
        <dt>Range on leaving</dt>
        <dd className="text-right">{fmtUnits(plan.range)} ly</dd>
      </dl>
      {plan.stops.length > 0 && (
        <p className="mt-2">
          {fmtMoney(plan.reserved)} is set aside for the stop. The autopilot makes it by itself, and pays only for what it
          pumps.
        </p>
      )}
      <p className="mt-2 text-xs text-slate-300">Flying faster than cruise by hand burns more. Queues and stops burn none.</p>
    </section>
  )
}
