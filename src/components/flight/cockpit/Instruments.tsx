import type { ReactNode } from 'react'
import type { FlightReadout } from '../../../flight'
import type { GameState, Journey } from '../../../types/game'
import { fmt, fmtClock } from '../../../utils/format'

export interface InstrumentsProps {
  now: FlightReadout
  journey: Journey
  /** Time left to dock, ms, with whatever is still in the way. */
  eta: number
  /** Seconds of that which are delay. */
  held: number
  cargo: GameState['cargo']
  /** Bays in the hold. */
  capacity: number
  paused: boolean
  /** What the ship is doing, in a word or two. */
  status: string
  /** Any arrow takes the ship. */
  oneKey: boolean
  /** Big view: one line, and no more. */
  bare: boolean
}

const fmtRoad = (metres: number): string => (metres < 1000 ? `${Math.round(metres)} m` : `${(metres / 1000).toFixed(1)} km`)

function Instrument({ label, value, hint }: { label: string; value: ReactNode; hint: ReactNode }) {
  return (
    <div className="stat-tile !px-2 !py-1">
      <dt className="text-[11px] uppercase tracking-wider text-slate-300">{label}</dt>
      <dd className="leading-tight">
        <span className="num block truncate text-lg font-bold leading-tight text-white sm:text-xl">{value}</span>
        <span className="num block truncate text-[11px] leading-tight text-slate-300 sm:text-xs">{hint}</span>
      </dd>
    </div>
  )
}

/** The instrument cluster. #91 fills this in. */
export default function Instruments({ now, journey, eta, held, paused, status, oneKey, bare }: InstrumentsProps) {
  const speed = fmt(paused ? 0 : Math.round(now.speed))
  const manual = journey.control === 'manual'
  if (bare) {
    return (
      <p className="num text-center text-sm font-semibold text-white">
        {fmtClock(eta)} to dock · {speed} m/s · limit {fmt(now.speedLimit)} · {status}
      </p>
    )
  }
  const limit = now.upcomingLimit
  return (
    <dl className="grid grid-cols-2 gap-1 sm:grid-cols-4">
      <Instrument
        label="Docks in"
        value={fmtClock(eta)}
        hint={`on Day ${fmt(journey.departureDay + journey.gameDays)}${held > 0 ? `, ${held} s delay` : ''}`}
      />
      <Instrument label="Speed" value={`${speed} m/s`} hint={`${fmtRoad(now.remainingDistance)} to go`} />
      <Instrument
        label="Limit"
        value={`${fmt(now.speedLimit)} m/s`}
        hint={limit ? `${fmt(limit.speedLimit)} in ${fmtRoad(limit.distanceAhead)}` : 'to the dock'}
      />
      <Instrument
        label={manual ? 'Manual' : 'Autopilot'}
        value={<span className="text-sm sm:text-base">{status}</span>}
        hint={manual ? 'you have the ship' : oneKey ? 'any arrow takes it' : 'docks by itself'}
      />
    </dl>
  )
}
