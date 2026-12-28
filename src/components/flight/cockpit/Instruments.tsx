import { memo, useId, useMemo, useState } from 'react'
import type { FlightReadout } from '../../../flight'
import type { TankReading } from '../../../services/propulsionService'
import type { Cargo, Journey } from '../../../types/game'
import { fmt, fmtClock, fmtUnits } from '../../../utils/format'
import {
  CARGO_ONE_COLUMN,
  DIAL_TICKS,
  FUEL_SEGMENTS,
  cargoReading,
  etaReading,
  fmtRoad,
  fuelReading,
  speedReading,
  type EtaReading,
  type FuelReading,
  type SpeedReading,
} from './readings'

export interface InstrumentsProps {
  /** The figures on show: the flight deck's own readout, a few times a second. */
  now: FlightReadout
  journey: Pick<Journey, 'control' | 'departureDay' | 'gameDays'>
  /** `liveEtaMs(now, conditions)`, and how many seconds of it are delay still ahead. */
  eta: number
  held: number
  /** What is in the hold, from the game itself, and how many bays the hold has. */
  cargo: Cargo
  capacity: number
  paused: boolean
  /** What the ship is doing, in the flight deck's words. */
  status: string
  /** Any flight key takes the ship from the autopilot. */
  oneKey: boolean
  /** The tank of a journey that does not meter its fuel, from the legacy helper. Left out on a metered one. */
  tank?: TankReading | null
}

const PANEL = 'cockpit-gauge min-w-0 rounded-xl border border-slate-500/40 bg-slate-950/70 p-2.5 sm:p-3'
const LABEL = 'text-[11px] font-semibold uppercase tracking-[0.14em] text-slate-300'

/** Ticks round three quarters of a circle, lit up to the needle. */
function Dial({ speed }: { speed: SpeedReading }) {
  const ticks = useMemo(
    () =>
      Array.from({ length: DIAL_TICKS + 1 }, (_, n) => {
        const at = n / DIAL_TICKS
        const angle = ((135 + at * 270) * Math.PI) / 180
        const long = n % 5 === 0
        const [r0, r1] = [long ? 39 : 42, 47]
        return { at, x1: 50 + r0 * Math.cos(angle), y1: 50 + r0 * Math.sin(angle), x2: 50 + r1 * Math.cos(angle), y2: 50 + r1 * Math.sin(angle) }
      }),
    [],
  )
  return (
    <svg viewBox="0 0 100 100" className="absolute inset-0 h-full w-full" aria-hidden="true">
      <circle cx="50" cy="50" r="49" className="fill-slate-950/80 stroke-slate-500/50" strokeWidth="1" />
      {ticks.map(({ at, ...line }) => {
        const past = at > speed.limitMark + 1e-6
        const lit = at <= speed.needle + 1e-6
        const tone = past ? (lit ? 'stroke-amber-300' : 'stroke-amber-700/70') : lit ? 'stroke-cyan-300' : 'stroke-slate-600'
        return <line key={at} {...line} className={tone} strokeWidth={lit ? 2 : 1.4} strokeLinecap="round" />
      })}
    </svg>
  )
}

function Speed({ speed, manual }: { speed: SpeedReading; manual: boolean }) {
  const over = speed.over > 0
  const limit = (
    <span
      className={`num whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-bold uppercase tracking-wider ${
        // Over the limit the badge changes shape and wording, not only colour.
        over ? 'border-2 border-dashed border-slate-950 bg-amber-300 text-slate-950' : 'border border-amber-300/60 text-amber-200'
      }`}
    >
      Limit {fmt(speed.limit)}
    </span>
  )
  const notice = over ? `▲ Over by ${fmt(speed.over)} m/s` : speed.lower ? `▼ ${fmt(speed.lower.limit)} in ${fmtRoad(speed.lower.metres)}` : ''
  return (
    <div
      className={`cockpit-speed relative order-1 min-w-0 rounded-xl border p-2.5 sm:order-3 sm:h-40 sm:w-40 sm:rounded-full sm:border-0 sm:p-0 ${
        over ? 'border-amber-300 bg-amber-950/40' : 'border-slate-500/40 bg-slate-950/70'
      }`}
    >
      <div className="hidden sm:block">
        <Dial speed={speed} />
      </div>
      <div className="relative flex h-full flex-col sm:items-center sm:justify-center">
        <div className="flex items-baseline justify-between gap-2 sm:hidden">
          <span className={LABEL}>Speed</span>
          {limit}
        </div>
        <div className="flex items-baseline gap-1.5 sm:flex-col sm:items-center sm:gap-0">
          {/* Room for three digits whatever the speed, so nothing beside it moves. */}
          <span className="num inline-block min-w-[3ch] text-right text-4xl font-black leading-none text-white sm:text-center sm:text-[2.75rem]">
            <span className="sr-only">Speed </span>
            {fmt(speed.speed)}
          </span>
          <span className="text-sm font-semibold text-slate-300">m/s</span>
        </div>
        <div className="mt-1 hidden sm:block">{limit}</div>
        <p className="num mt-1 min-h-[1rem] text-xs font-semibold text-amber-200 sm:text-[10px]">{notice}</p>
        <span className="sr-only">{manual ? 'Manual control' : 'Autopilot'}</span>
      </div>
    </div>
  )
}

function Eta({ eta, day, status }: { eta: EtaReading; day: number; status: string }) {
  let big: string
  let small: string
  let quiet = false
  if (eta.kind === 'docked') {
    big = 'Docked'
    small = `Day ${fmt(day)}`
  } else if (eta.kind === 'countdown') {
    big = fmtClock(eta.ms)
    small = `Day ${fmt(day)}${eta.heldS > 0 ? ` · ${fmt(eta.heldS)} s delay` : ''}`
  } else if (eta.kind === 'paused') {
    big = fmtClock(eta.ms)
    small = `Paused · Day ${fmt(day)}`
    quiet = true
  } else if (eta.kind === 'held') {
    big = fmtClock(eta.releaseMs + eta.thenMs)
    small = `${eta.why} for ${fmtClock(eta.releaseMs)} · Day ${fmt(day)}`
  } else {
    // No clock at all: there is no saying when the ship moves again.
    big = 'Waiting'
    small = eta.thenMs === null ? eta.why : `${eta.why} · ${fmtClock(eta.thenMs)} of road left`
  }
  return (
    <div className={`${PANEL} order-2 sm:order-4`}>
      <div className={LABEL}>ETA to dock</div>
      <div
        className={`num mt-0.5 font-black leading-none ${quiet ? 'text-slate-300' : 'text-white'} ${
          eta.kind === 'open' || eta.kind === 'docked' ? 'text-2xl sm:text-3xl' : 'text-4xl sm:text-5xl'
        }`}
      >
        <span className="inline-block min-w-[4ch]">{big}</span>
      </div>
      <div className="num mt-1 text-xs font-semibold text-slate-200">{small}</div>
      <div className="sr-only">{status}</div>
    </div>
  )
}

const FUEL_NOTE: Record<FuelReading['state'], string> = {
  ok: '',
  refuel: 'Fuel stop planned',
  short: 'Low: will not reach the dock',
  dry: 'Tank empty',
}

function Fuel({ fuel, wide }: { fuel: FuelReading | null; wide: boolean }) {
  if (!fuel)
    return (
      <div className={`${PANEL} order-4 sm:order-2 ${wide ? 'col-span-2 sm:col-span-1' : ''}`}>
        <div className={LABEL}>Ship fuel</div>
        <div className="mt-1 text-sm font-semibold text-slate-200">Paid for this trip</div>
      </div>
    )
  const warn = fuel.state === 'short' || fuel.state === 'dry'
  const note =
    fuel.state === 'short' && fuel.shortBy > 0
      ? `Low: ${fmtUnits(Math.max(0.1, fuel.shortBy))} short of the dock`
      : FUEL_NOTE[fuel.state] || (fuel.rangeLy !== null ? `${fuel.rangeLy.toFixed(1)} ly at cruise` : '')
  return (
    <div className={`${PANEL} order-4 sm:order-2 ${wide ? 'col-span-2 sm:col-span-1' : ''} ${warn ? '!border-amber-300' : ''}`}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-2">
        <span className={`${LABEL} whitespace-nowrap`}>Ship fuel</span>
        <span className="num whitespace-nowrap text-sm text-slate-200">
          <strong className="text-xl font-black text-white">{fmtUnits(fuel.aboard)}</strong> / {fmt(fuel.capacity)}
          <span className="hidden sm:inline"> units</span>
        </span>
      </div>
      <div
        className="mt-1.5 flex h-3 gap-[2px]"
        role="meter"
        aria-label="Ship fuel"
        aria-valuemin={0}
        aria-valuemax={fuel.capacity}
        aria-valuenow={Math.round(fuel.aboard * 10) / 10}
        aria-valuetext={`${fmtUnits(fuel.aboard)} of ${fmt(fuel.capacity)} units`}
      >
        {Array.from({ length: FUEL_SEGMENTS }, (_, n) => (
          <span
            key={n}
            className={`flex-1 rounded-[1px] ${n < fuel.lit ? (warn ? 'bg-amber-300' : 'bg-cyan-300') : 'bg-slate-700'}`}
          />
        ))}
      </div>
      <div className={`num mt-1 min-h-[1rem] text-xs font-semibold ${warn ? 'text-amber-200' : 'text-cyan-200'}`}>
        {warn && <span aria-hidden="true">▲ </span>}
        {note}
      </div>
    </div>
  )
}

const CargoList = memo(function CargoList({ cargo, capacity }: Pick<InstrumentsProps, 'cargo' | 'capacity'>) {
  const [open, setOpen] = useState(false)
  const id = useId()
  const hold = useMemo(() => cargoReading(cargo, capacity, open), [cargo, capacity, open])
  return (
    <div className={`${PANEL} order-3 sm:order-1 ${hold.columns === 2 ? 'col-span-2 sm:col-span-1' : ''}`}>
      <div className="flex items-baseline justify-between gap-2">
        <span className={LABEL}>Cargo</span>
        <span className="num whitespace-nowrap text-sm font-bold text-cyan-200">
          {fmt(hold.used)} / {fmt(hold.capacity)}
          <span className="sr-only"> bays used</span>
        </span>
      </div>
      {hold.lines.length === 0 ? (
        <p className="mt-1 text-base font-semibold text-slate-200">Empty</p>
      ) : (
        <ul id={id} className={`mt-1 grid gap-x-3 gap-y-0.5 ${hold.columns === 2 ? 'grid-cols-2 text-sm' : 'grid-cols-1 text-base'}`}>
          {hold.shown.map((line) => (
            <li key={line.id} className="flex min-w-0 items-baseline justify-between gap-1.5">
              <span className="min-w-0 truncate font-semibold text-white" title={line.name}>
                <span aria-hidden="true">{line.icon}</span> {line.name}
              </span>
              <span className="num font-bold text-cyan-200">{fmt(line.qty)}</span>
            </li>
          ))}
          {(hold.more > 0 || open) && (
            <li className={hold.columns === 2 ? 'col-span-2' : ''}>
              <button
                type="button"
                onClick={() => setOpen(!open)}
                aria-expanded={open}
                aria-controls={id}
                className="num -my-1 min-h-9 w-full rounded text-left text-sm font-bold text-indigo-200 underline decoration-dotted underline-offset-2"
              >
                {open ? 'Show fewer' : `+${fmt(hold.more)} more · ${fmt(hold.moreBays)} bays`}
              </button>
            </li>
          )}
        </ul>
      )}
      <div className="num mt-1 text-xs font-semibold text-slate-300">
        {hold.used > hold.capacity ? `${fmt(hold.used - hold.capacity)} over` : `${fmt(hold.free)} bays free`}
      </div>
    </div>
  )
})

function Drive({ manual, oneKey, status }: { manual: boolean; oneKey: boolean; status: string }) {
  return (
    <div
      className={`${PANEL} order-5 col-span-2 flex items-center justify-between gap-3 sm:col-span-1 sm:block ${
        manual ? '!border-amber-300 bg-amber-950/40' : ''
      }`}
    >
      <div className={`${LABEL} hidden sm:block`}>Drive</div>
      <div className={`flex items-center gap-2 text-lg font-black sm:mt-0.5 sm:text-xl ${manual ? 'text-amber-200' : 'text-cyan-200'}`}>
        {/* A round lamp for the autopilot, a square one for the pilot: told apart without colour. */}
        <span aria-hidden="true" className={`inline-block h-3 w-3 ${manual ? 'rotate-45 bg-amber-300' : 'rounded-full bg-cyan-300'}`} />
        {manual ? 'Manual' : 'Autopilot'}
      </div>
      <div className="min-w-0 text-right sm:text-left">
        <div className="truncate text-sm font-semibold text-white">{status}</div>
        <div className="hidden text-xs text-slate-300 sm:block">
          {manual ? 'You have the ship' : oneKey ? 'Any arrow to drive' : 'Docks by itself'}
        </div>
      </div>
    </div>
  )
}

/**
 * The dashboard: cargo, ship fuel, speed, time to dock and who is driving, all
 * in sight at once (#91). Phones get two readings to a row, speed and time
 * first. Draws what it is given and keeps no clock of its own.
 */
export default function Instruments({ now, journey, eta, held, cargo, capacity, paused, status, oneKey, tank }: InstrumentsProps) {
  const manual = journey.control === 'manual'
  const speed = speedReading(now)
  const fuel = fuelReading(now.fuel, tank)
  const time = etaReading(now, eta, held, paused)
  // A mixed load takes a whole row on a phone, and the tank the next one.
  const wideCargo = Object.values(cargo).filter((qty) => qty > 0).length > CARGO_ONE_COLUMN
  return (
    <div
      className="cockpit-instruments grid grid-cols-2 items-stretch gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto_minmax(0,1fr)_minmax(0,1fr)]"
      role="group"
      aria-label="Instruments"
    >
      <Speed speed={speed} manual={manual} />
      <Eta eta={time} day={journey.departureDay + journey.gameDays} status={status} />
      <CargoList cargo={cargo} capacity={capacity} />
      <Fuel fuel={fuel} wide={wideCargo} />
      <Drive manual={manual} oneKey={oneKey} status={status} />
    </div>
  )
}
