import type { InstrumentsProps } from './Instruments'
import { fmt, fmtClock, fmtUnits } from '../../../utils/format'
import { cargoReading, etaReading, fuelReading, speedReading } from './readings'

/** The six readings in one shallow row, for a screen too short for the full cluster. */
export default function ShallowDesk({ now, journey, eta, held, cargo, capacity, paused, status, tank, pumpMs = null }: Omit<InstrumentsProps, 'bare' | 'oneKey'>) {
  const speed = speedReading(now)
  const time = etaReading(now, eta, held, paused, pumpMs)
  const fuel = fuelReading(now.fuel, tank)
  const hold = cargoReading(cargo, capacity, 2, 2)
  const manual = journey.control === 'manual'
  const clock =
    time.kind === 'countdown' || time.kind === 'paused' ? fmtClock(time.ms) : time.kind === 'held' ? fmtClock(time.releaseMs + time.thenMs) : time.kind === 'docked' ? 'Docked' : 'Waiting'
  const cell = (label: string, value: string, note: string, warn = false) => (
    <div className={`min-w-0 rounded border px-1.5 ${warn ? 'border-amber-300' : 'border-[#334155]'} bg-[#0b1220]`}>
      <dt className="truncate text-[0.625rem] font-semibold uppercase leading-[0.875rem] text-slate-300">{label}</dt>
      <dd>
        <span className={`num block truncate font-black leading-5 text-white ${value.length > 12 ? 'text-[0.6875rem] tracking-tight' : value.length > 5 && label === 'To dock' ? 'text-sm' : 'text-lg'}`}>{value}</span>
        <span className={`num block truncate text-[0.6875rem] tracking-tight leading-[0.875rem] ${warn ? 'font-bold text-amber-200' : 'text-slate-200'}`}>{note}</span>
      </dd>
    </div>
  )
  const load = hold.shown.map((line) => `${line.name} ${fmt(line.qty)}`).join(', ')
  return (
    <dl className="grid grid-cols-[minmax(4.1rem,1fr)_minmax(3.8rem,1fr)_minmax(4.4rem,1fr)_minmax(8.2rem,1.6fr)] gap-1" aria-label="Instruments">
      {cell('Speed', fmt(speed.speed), speed.over > 0 ? `▲ over ${fmt(speed.limit)}` : `Limit ${fmt(speed.limit)}`, speed.over > 0)}
      {cell('To dock', clock, `Day ${fmt(journey.departureDay + journey.gameDays)}`)}
      {cell('Ship fuel', fuel ? fmtUnits(fuel.aboard) : 'Paid', fuel ? `of ${fmt(fuel.capacity)}` : 'at the gate', fuel?.state === 'short' || fuel?.state === 'dry')}
      {cell(
        manual ? '◆ Manual' : '● Autopilot',
        status,
        hold.lines.length === 0 ? 'Hold empty' : `${load}${hold.more > 0 ? `, +${fmt(hold.more)}` : ''} · ${fmt(hold.used)}/${fmt(hold.capacity)}`,
      )}
    </dl>
  )
}
