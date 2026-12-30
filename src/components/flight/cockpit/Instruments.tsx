import { memo, useEffect, useId, useMemo, useRef, useState } from 'react'
import type { FlightReadout } from '../../../flight'
import type { TankReading } from '../../../services/propulsionService'
import type { GameState, Journey } from '../../../types/game'
import { fmt, fmtClock, fmtUnits } from '../../../utils/format'
import {
  CARGO_ONE_COLUMN,
  CARGO_ONE_COLUMN_PHONE,
  CARGO_ROWS,
  CARGO_ROWS_PHONE,
  DIAL_TICKS,
  FUEL_SEGMENTS,
  cargoReading,
  etaReading,
  fmtRoad,
  fuelReading,
  oneLine,
  shortLine,
  speedReading,
  type CargoReading,
  type EtaReading,
  type FuelReading,
  type SpeedReading,
} from './readings'

export interface InstrumentsProps {
  /** The figures on show: the flight deck's own readout, a few times a second. */
  now: FlightReadout
  journey: Journey
  /** Time left to dock, ms, with whatever is still in the way: `liveEtaMs(now, conditions)`. */
  eta: number
  /** Seconds of that which are delay. */
  held: number
  /** What is in the hold, from the game itself. */
  cargo: GameState['cargo']
  /** Bays in the hold. */
  capacity: number
  paused: boolean
  /** What the ship is doing, in a word or two. */
  status: string
  /** Any arrow takes the ship. */
  oneKey: boolean
  /** Big view, or something else has the desk: one line, and no more. */
  bare: boolean
  /** The tank of a journey that does not meter its fuel, from the legacy helper. Left out on a metered one. */
  tank?: TankReading | null
  /** Ms until the ship leaves a planned fuel stop by itself. Null or left out anywhere else. */
  pumpMs?: number | null
}

/** Heights the cab allows: 100 px from 640 px wide, 125 px on a phone. */
const PANEL = 'cockpit-gauge relative min-w-0 rounded-lg border border-[#334155] bg-[#0b1220] px-2 py-0.5 sm:px-2.5 sm:py-1.5'
const LABEL = 'whitespace-nowrap text-[0.625rem] font-semibold uppercase leading-[0.875rem] tracking-[0.12em] text-slate-300 sm:leading-4'

/** Ticks round three quarters of a circle, lit up to the needle. */
function Dial({ speed }: { speed: SpeedReading }) {
  const ticks = useMemo(
    () =>
      Array.from({ length: DIAL_TICKS + 1 }, (_, n) => {
        const at = n / DIAL_TICKS
        const angle = ((135 + at * 270) * Math.PI) / 180
        const r0 = n % 5 === 0 ? 40 : 43
        return { at, x1: 50 + r0 * Math.cos(angle), y1: 50 + r0 * Math.sin(angle), x2: 50 + 48 * Math.cos(angle), y2: 50 + 48 * Math.sin(angle) }
      }),
    [],
  )
  return (
    <svg viewBox="0 0 100 100" className="absolute inset-0 h-full w-full" aria-hidden="true">
      <circle cx="50" cy="50" r="49.5" fill="#0b1220" stroke="#334155" strokeWidth="1" />
      {ticks.map(({ at, ...line }) => {
        const past = at > speed.limitMark + 1e-6
        const lit = at <= speed.needle + 1e-6
        const tone = past ? (lit ? 'stroke-amber-300' : 'stroke-amber-700/70') : lit ? 'stroke-cyan-300' : 'stroke-slate-600'
        return <line key={at} {...line} className={tone} strokeWidth={lit ? 2.4 : 1.6} strokeLinecap="round" />
      })}
    </svg>
  )
}

function Speed({ speed }: { speed: SpeedReading }) {
  const over = speed.over > 0
  const limit = (
    <span
      className={`num whitespace-nowrap rounded-full px-1.5 text-[0.625rem] font-bold uppercase leading-3 tracking-wider sm:leading-4 ${
        // Over the limit the badge changes shape as well as colour, and the line under it says so.
        over ? 'border border-dashed border-slate-950 bg-amber-300 text-slate-950 outline outline-1 outline-amber-300' : 'border border-amber-300/60 text-amber-200'
      }`}
    >
      Limit {fmt(speed.limit)}
    </span>
  )
  // Short enough for the foot of the dial and for half a phone.
  const roadBrief = (m: number) => (m < 10_000 ? fmtRoad(m).replace(' ', '') : `${Math.round(m / 1000)}km`)
  const notice = over ? `▲ over +${fmt(speed.over)}` : speed.lower ? `▼ ${fmt(speed.lower.limit)} · ${fmtRoad(speed.lower.metres)}` : ''
  const brief = over ? `▲ +${fmt(speed.over)}` : speed.lower ? `▼${fmt(speed.lower.limit)} ${roadBrief(speed.lower.metres)}` : ''
  return (
    <div
      className={`cockpit-speed relative order-1 min-w-0 rounded-lg border px-2 py-0.5 sm:order-3 sm:h-[6.25rem] sm:w-[6.25rem] sm:rounded-full sm:border-0 sm:p-0 ${
        over ? 'border-amber-300 bg-amber-950/50' : 'border-[#334155] bg-[#0b1220]'
      }`}
    >
      <div className="hidden sm:block">
        <Dial speed={speed} />
      </div>
      <div className="relative flex h-full flex-col sm:items-center sm:justify-center">
        <div className="flex items-center justify-between gap-1 sm:hidden">
          <span className={LABEL}>Speed</span>
          {limit}
        </div>
        <div className="flex items-baseline gap-1 sm:flex-col sm:items-center sm:gap-0">
          {/* Room for three digits whatever the speed, so nothing beside it moves. */}
          <span className="num inline-block min-w-[3ch] text-right text-2xl font-black leading-7 text-white sm:text-center sm:text-[1.75rem] sm:leading-7">
            <span className="sr-only">Speed </span>
            {fmt(speed.speed)}
          </span>
          <span className="text-[0.625rem] font-semibold leading-3 text-slate-300 sm:text-xs sm:leading-3">m/s</span>
          <span className="num ml-auto whitespace-nowrap text-[0.625rem] font-semibold text-amber-200 sm:hidden">{brief}</span>
        </div>
        <div className="mt-0.5 hidden leading-none sm:block">{limit}</div>
        <p className="num hidden h-3 text-[0.5625rem] font-semibold leading-3 text-amber-200 sm:block">{notice}</p>
      </div>
    </div>
  )
}

function Eta({ eta, day }: { eta: EtaReading; day: number }) {
  // `brief` is what half a phone has room for; the line under the dashboard there says the rest.
  let big: string
  let small: string
  let brief: string
  const on = `Day ${fmt(day)}`
  if (eta.kind === 'docked') [big, small, brief] = ['Docked', on, on]
  else if (eta.kind === 'countdown') [big, small, brief] = [fmtClock(eta.ms), `${on}${eta.heldS > 0 ? ` · ${fmt(eta.heldS)} s delay` : ''}`, eta.heldS > 0 ? `+${fmt(eta.heldS)} s` : on]
  else if (eta.kind === 'paused') [big, small, brief] = [fmtClock(eta.ms), `Paused · ${on}`, 'Paused']
  else if (eta.kind === 'held') [big, small, brief] = [fmtClock(eta.releaseMs + eta.thenMs), `${eta.why} ${fmtClock(eta.releaseMs)} · ${on}`, `held ${fmtClock(eta.releaseMs)}`]
  // No clock at all: there is no saying when the ship moves again.
  else [big, small, brief] = ['Waiting', eta.thenMs === null ? eta.why : `${eta.why} · then ${fmtClock(eta.thenMs)}`, eta.thenMs === null ? '' : `then ${fmtClock(eta.thenMs)}`]
  const words = eta.kind === 'open' || eta.kind === 'docked'
  return (
    <div className={`${PANEL} order-2 sm:order-4`}>
      <div className={LABEL}>ETA to dock</div>
      <div className="flex items-baseline justify-between gap-1 sm:block">
        <div className={`num font-black ${eta.kind === 'paused' ? 'text-slate-400' : 'text-white'} ${words ? 'text-xl leading-7 sm:text-2xl sm:leading-10' : 'text-2xl leading-7 sm:text-3xl sm:leading-9 lg:text-4xl lg:leading-10'}`}>
          <span className="inline-block sm:min-w-[4ch]">{big}</span>
        </div>
        <div className="num whitespace-nowrap text-[0.6875rem] font-semibold leading-4 text-slate-200 sm:hidden">{brief}</div>
        <div className="num hidden truncate text-xs font-semibold leading-4 text-slate-200 sm:block sm:whitespace-normal lg:whitespace-nowrap" title={small}>
          {small}
        </div>
      </div>
    </div>
  )
}

function Fuel({ fuel, metered }: { fuel: FuelReading | null; metered: boolean }) {
  if (!fuel)
    return (
      <div className={`${PANEL} order-4 sm:order-2`}>
        <div className={LABEL}>Truck fuel</div>
        {/* A metered journey has its gauge from the first step on; an older one with nothing prepaid has no tank to show. */}
        <div className="text-xs font-semibold leading-5 text-slate-200">{metered ? '\u00a0' : 'Paid for at the gate'}</div>
      </div>
    )
  const warn = fuel.state === 'short' || fuel.state === 'dry'
  const note =
    fuel.state === 'dry'
      ? 'Tank empty'
      : fuel.state === 'short'
        ? `Low: ${fmtUnits(Math.max(0.1, fuel.shortBy))} short`
        : fuel.state === 'refuel'
          ? 'Fuel stop planned'
          : fuel.rangeLy !== null
            ? `${fuel.rangeLy.toFixed(1)} ly at cruise`
            : ''
  return (
    <div className={`${PANEL} order-4 sm:order-2 ${warn ? '!border-amber-300' : ''}`}>
      {/* Five gauges across a tablet are narrow: the name goes over the figure. */}
      <div className="flex items-baseline justify-between gap-1 sm:block lg:flex">
        <span className={`${LABEL} sm:block lg:inline`}>Truck fuel</span>
        <span className="num whitespace-nowrap text-xs leading-[0.875rem] text-slate-200 sm:text-sm sm:leading-6">
          <strong className="text-[0.8125rem] font-black text-white sm:text-xl">{fmtUnits(fuel.aboard)}</strong> / {fmt(fuel.capacity)}
          <span className="hidden lg:inline"> units</span>
        </span>
      </div>
      <div
        className="mt-0.5 flex h-2 gap-px sm:mt-1 sm:h-3 sm:gap-[2px]"
        role="meter"
        aria-label="Truck fuel"
        aria-valuemin={0}
        aria-valuemax={fuel.capacity}
        aria-valuenow={Math.round(fuel.aboard * 10) / 10}
        aria-valuetext={`${fmtUnits(fuel.aboard)} of ${fmt(fuel.capacity)} units`}
      >
        {Array.from({ length: FUEL_SEGMENTS }, (_, n) => (
          <span key={n} className={`flex-1 rounded-[1px] ${n < fuel.lit ? (warn ? 'bg-amber-300' : 'bg-cyan-300') : 'bg-slate-700'}`} />
        ))}
      </div>
      <div className={`num h-4 truncate text-[0.6875rem] font-semibold leading-4 sm:mt-1 sm:h-auto sm:whitespace-normal sm:leading-[0.875rem] lg:h-4 lg:truncate lg:text-xs lg:leading-4 ${warn ? 'text-amber-200' : 'text-cyan-200'}`}>
        {warn && <span aria-hidden="true">▲ </span>}
        {note}
      </div>
    </div>
  )
}

function Goods({ hold, icons, onMore, open, listId, className }: { hold: CargoReading; icons: boolean; onMore: () => void; open: boolean; listId: string; className: string }) {
  if (hold.lines.length === 0) return <p className={`${className} text-sm font-semibold leading-5 text-slate-200 sm:text-base`}>Empty</p>
  const two = hold.columns === 2
  return (
    <ul className={`${className} grid gap-x-2 ${two ? 'grid-cols-2 text-[0.6875rem] leading-[0.875rem] sm:text-xs sm:leading-[1.15rem]' : 'grid-cols-1 text-xs leading-[0.875rem] sm:text-sm sm:leading-[1.15rem]'}`}>
      {hold.shown.map((line) => (
        <li key={line.id} className="flex min-w-0 items-baseline justify-between gap-1">
          <span className="min-w-0 truncate font-semibold text-white" title={line.name}>
            {icons && <span aria-hidden="true">{line.icon} </span>}
            {line.name}
          </span>
          <span className="num font-bold text-cyan-200">{fmt(line.qty)}</span>
        </li>
      ))}
      {hold.more > 0 && (
        <li className="min-w-0">
          <button
            type="button"
            onClick={onMore}
            aria-expanded={open}
            aria-controls={listId}
            // The words are one line high; the part that takes a press is 44 px, reaching over the edges of the panel.
            className="num cockpit-more relative w-full whitespace-nowrap text-left font-bold text-indigo-200 underline decoration-dotted underline-offset-2 after:absolute after:-inset-x-2 after:top-1/2 after:h-11 after:-translate-y-1/2 after:content-['']"
          >
            +{fmt(hold.more)} more
          </button>
        </li>
      )}
    </ul>
  )
}

const CargoList = memo(function CargoList({ cargo, capacity }: Pick<InstrumentsProps, 'cargo' | 'capacity'>) {
  const [open, setOpen] = useState(false)
  const id = useId()
  const box = useRef<HTMLDivElement>(null)
  const all = useMemo(() => cargoReading(cargo, capacity), [cargo, capacity])
  const wide = useMemo(() => cargoReading(cargo, capacity, CARGO_ROWS, CARGO_ONE_COLUMN), [cargo, capacity])
  const phone = useMemo(() => cargoReading(cargo, capacity, CARGO_ROWS_PHONE, CARGO_ONE_COLUMN_PHONE), [cargo, capacity])
  // The whole list closes on Escape and on a press anywhere else.
  useEffect(() => {
    if (!open) return
    const key = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    const press = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setOpen(false)
    document.addEventListener('keydown', key)
    document.addEventListener('pointerdown', press)
    return () => {
      document.removeEventListener('keydown', key)
      document.removeEventListener('pointerdown', press)
    }
  }, [open])
  const more = () => setOpen(!open)
  return (
    <div ref={box} className={`${PANEL} order-3 sm:order-1`}>
      <div className="flex items-baseline justify-between gap-1">
        <span className={LABEL}>Cargo</span>
        <span className="num whitespace-nowrap text-[0.6875rem] font-bold leading-4 text-cyan-200 sm:text-xs">
          {fmt(all.used)} / {fmt(all.capacity)}
          <span className="sr-only"> bays used</span>
          <span className="font-semibold text-slate-300 sm:hidden lg:inline"> · {all.used > all.capacity ? `${fmt(all.used - all.capacity)} over` : `${fmt(all.free)} free`}</span>
        </span>
      </div>
      {/* The same hold twice: a phone has room for fewer lines. Only one is ever shown. */}
      <Goods hold={phone} icons={false} onMore={more} open={open} listId={id} className="sm:hidden" />
      <Goods hold={wide} icons onMore={more} open={open} listId={id} className="hidden sm:grid" />
      {open && (
        <div id={id} role="group" aria-label="All cargo" className="absolute bottom-full left-0 z-20 mb-1 w-max min-w-full max-w-[min(20rem,90vw)] rounded-lg border border-[#334155] bg-[#131c2b] p-2 shadow-xl">
          <ul className="grid grid-cols-2 gap-x-4 text-sm leading-6">
            {all.lines.map((line) => (
              <li key={line.id} className="flex items-baseline justify-between gap-2">
                <span className="font-semibold text-white">
                  <span aria-hidden="true">{line.icon}</span> {line.name}
                </span>
                <span className="num font-bold text-cyan-200">{fmt(line.qty)}</span>
              </li>
            ))}
          </ul>
          <button type="button" onClick={() => setOpen(false)} className="btn-ghost mt-1 min-h-9 w-full !py-1 text-sm">
            Close
          </button>
        </div>
      )}
    </div>
  )
})

function Drive({ manual, oneKey, status }: { manual: boolean; oneKey: boolean; status: string }) {
  return (
    <div
      className={`${PANEL} order-5 col-span-2 flex items-center justify-between gap-2 !border-0 !py-0 sm:col-span-1 sm:block sm:!border sm:!py-1.5 ${
        manual ? '!border-amber-300 !bg-amber-950/50' : ''
      }`}
    >
      <div className={`${LABEL} hidden sm:block`}>Drive</div>
      <div className={`flex items-center gap-1.5 text-sm font-black leading-[1.125rem] lg:text-lg sm:leading-6 lg:leading-7 ${manual ? 'text-amber-200' : 'text-cyan-200'}`}>
        {/* A round lamp for the autopilot, a diamond for the pilot: told apart without colour. */}
        <span aria-hidden="true" className={`inline-block h-2.5 w-2.5 shrink-0 ${manual ? 'rotate-45 bg-amber-300' : 'rounded-full bg-cyan-300'}`} />
        {manual ? 'Manual' : 'Autopilot'}
      </div>
      <div className="min-w-0 text-right sm:text-left">
        <div className="truncate text-xs font-semibold leading-[1.125rem] text-white sm:whitespace-normal sm:leading-4 lg:truncate lg:text-sm lg:leading-5">{status}</div>
        <div className="hidden truncate text-xs leading-4 text-slate-300 lg:block">{manual ? 'You are driving' : oneKey ? 'Any arrow to drive' : 'Docks by itself'}</div>
      </div>
    </div>
  )
}

/**
 * The dashboard: cargo, ship fuel, speed, time to dock and who is driving, all
 * in sight at once (#91). Phones get two readings to a row, speed and time
 * first. Draws what it is given and keeps no clock of its own.
 */
export default function Instruments({ now, journey, eta, held, cargo, capacity, paused, status, oneKey, bare, tank, pumpMs = null }: InstrumentsProps) {
  const manual = journey.control === 'manual'
  const speed = speedReading(now)
  const fuel = fuelReading(now.fuel, tank)
  const time = etaReading(now, eta, held, paused, pumpMs)
  if (bare) {
    const line = [...oneLine(time, speed, fuel, cargoReading(cargo, capacity)), manual ? 'manual' : 'autopilot']
    return (
      <p className="cockpit-line num text-balance text-center text-xs font-semibold leading-5 text-white sm:text-sm">
        <span className="lg:hidden">{shortLine(time, speed, fuel).join(' · ')}</span>
        <span className="hidden lg:inline">{line.join(' · ')}</span>
      </p>
    )
  }
  return (
    <div
      className="cockpit-instruments grid grid-cols-2 items-stretch gap-1 sm:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)_auto_minmax(0,1fr)_minmax(0,1fr)] sm:gap-1.5"
      role="group"
      aria-label="Instruments"
    >
      <Speed speed={speed} />
      <Eta eta={time} day={journey.departureDay + journey.gameDays} />
      <CargoList cargo={cargo} capacity={capacity} />
      <Fuel fuel={fuel} metered={journey.rules === 'chill'} />
      <Drive manual={manual} oneKey={oneKey} status={status} />
    </div>
  )
}
