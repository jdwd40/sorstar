import { useState, type ReactNode } from 'react'
import { lastCall, manoeuvreStopId, type FlightReadout, type ManoeuvreStage } from '../../flight'
import { journeyRoute } from '../../services/journeyService'
import {
  DETOUR_MS,
  SERVICE_NAME,
  berthOf,
  stationAt,
  stationsOn,
  type Station,
  type StationService,
} from '../../services/stationService'
import { isPlanned } from '../../services/pumpService'
import type { GameState, Journey } from '../../types/game'
import { depotPrice } from '../../services/fuelService'
import { fmt, fmtClock, fmtMoney, fmtPrice } from '../../utils/format'
import CounterIcon from './CounterIcon'

interface StationPanelProps {
  game: GameState
  now: FlightReadout
  requestStop: (exitId: string) => void
  cancelStop: () => void
  leaveStop: () => void
  /** A second copy, on the dash: the first one does the talking. */
  quiet?: boolean
  /** What is for sale at one counter of the berth. */
  counter: (service: StationService, stopId: string) => ReactNode
}

const fmtAhead = (metres: number): string =>
  metres < 1000 ? `${Math.ceil(metres / 50) * 50} m` : `${(metres / 1000).toFixed(1)} km`

// The freight board went with the jobs (#179). Its building still stands.
const countersAt = (station: Station): StationService[] => station.services.filter((s) => s !== 'freight')

const servicesOf = (station: Station): string =>
  countersAt(station)
    .map((s, i) => (i === 0 ? SERVICE_NAME[s] : SERVICE_NAME[s].toLowerCase()))
    .join(', ')
    .replace(/, ([^,]*)$/, ' and $1')

const STAGE_TEXT: Partial<Record<ManoeuvreStage, string>> = {
  'lining-up': 'Moving over for the exit.',
  leaving: 'On the slip road, clear of the traffic.',
  holding: 'Parked. The flight waits for as long as you like.',
  waiting: 'Waiting for a gap in the traffic.',
  merging: 'Rejoining the highway on autopilot.',
}

/** What a fuel stop in the trip's plan says at the pump, where nobody has asked to stay. */
const FILLING = 'Pumping the fuel you approved, then flying on by itself.'

/** Whether the ship is only in for its fuel: a few seconds, too short to open the counters for. */
function onlyFilling({ voyage }: GameState, exitId: string): boolean {
  const fuel = voyage?.fuel
  return fuel !== undefined && !fuel.stay && fuel.stops.some((s) => s.exitId === exitId)
}

/** What the ship is doing. Leave pressed while the flight is paused takes effect on Resume, and says so. */
function stageText(journey: Journey, stage: ManoeuvreStage | null): string {
  if (stage === null) return ''
  if (stage === 'holding' && journey.roadside.manoeuvre?.leave) {
    return journey.paused ? 'Leaving when you resume.' : STAGE_TEXT.waiting!
  }
  return STAGE_TEXT[stage] ?? ''
}

/** The ship in the slip lanes and at the berth: its state, the counters, and the way out. */
function Berth({ game, now, station, leaveStop, counter }: Omit<StationPanelProps, 'requestStop' | 'cancelStop'> & {
  station: Station
}) {
  const journey = game.journey!
  const berth = berthOf(journey)
  const { stage } = now.roadside!
  const passing = berth !== null && onlyFilling(game, station.exitId)

  return (
    <section
      aria-labelledby="berth-title"
      className="space-y-3 rounded-lg border border-emerald-300/50 bg-emerald-950/60 p-3 text-sm text-slate-100"
    >
      <div>
        <h2 id="berth-title" className="text-base font-bold text-white">
          {station.name}
        </h2>
        <p>{passing ? FILLING : stageText(journey, stage)}</p>
      </div>
      {berth && !passing && (
        <>
          <dl className="grid grid-cols-3 gap-2 text-center">
            {[
              ['Credits', fmtMoney(game.credits)],
              ['To port', fmtAhead(now.remainingDistance)],
              ['Docks in', fmtClock(now.remainingMs)],
            ].map(([label, value]) => (
              <div key={label} className="rounded-lg border border-slate-600/60 px-1 py-1.5">
                <dt className="text-[0.6875rem] text-slate-300">{label}</dt>
                <dd className="num font-semibold text-white">{value}</dd>
              </div>
            ))}
          </dl>
          <div className="grid gap-2 sm:grid-cols-2">
            {countersAt(station).map((service) => (
              <section
                key={service}
                aria-labelledby={`counter-${service}`}
                className="space-y-1 rounded-lg border border-slate-600/60 bg-slate-950/40 p-3"
              >
                <h3 id={`counter-${service}`} className="flex items-center gap-2 font-bold text-white">
                  <CounterIcon service={service} />
                  {SERVICE_NAME[service]}
                </h3>
                {counter(service, berth.stopId)}
              </section>
            ))}
          </div>
          <button onClick={leaveStop} className="cab-exit btn-primary min-h-11 w-full">
            Leave, no charge
          </button>
          <p className="text-xs text-slate-300">
            No days pass here. You still dock on Day {fmt(journey.departureDay + journey.gameDays)}, and the market opens
            then.
          </p>
        </>
      )}
    </section>
  )
}

/**
 * The next service stop on this road, from departure to the last one passed.
 *
 * A strip of one height that says how far it is, what is there and what it
 * costs in time, with one button to ask for it or to think again. It never opens
 * by itself: only a ship that was asked to stop gets to the berth.
 */
export default function StationPanel(props: StationPanelProps) {
  const { game, now, requestStop, cancelStop } = props
  const journey = game.journey!
  const route = journeyRoute(journey)
  const stations = stationsOn(route)
  const { roadside } = now
  const visiting = roadside?.owner === 'service' && roadside.owned
  const booked = roadside?.exit?.requested ? roadside.exit.exitId : null
  // A stop the fuel plan makes anyway: what the player can ask for there is to stay.
  const planned = booked !== null && isPlanned(game, booked)
  const requestedId = planned && !game.voyage?.fuel?.stay ? null : booked

  // Which stop was asked for, kept until it is behind the ship: long enough to say it was missed.
  const [askedId, setAskedId] = useState(requestedId)
  const asked = stationAt(route, askedId)
  if (requestedId !== askedId && (requestedId !== null || !asked || now.distance < asked.exit.distance)) {
    setAskedId(requestedId)
  }

  if (!roadside || now.docked || stations.length === 0) return null

  const ahead = stations.find((s) => s.exit.distance > now.distance)
  const behind = stations.filter((s) => s.exit.distance <= now.distance).pop()
  const inside = visiting && roadside.stage !== 'lining-up'
  if (inside && behind) {
    return (
      <div>
        <p role="status" className="sr-only">
          {berthOf(journey) && onlyFilling(game, behind.exitId)
            ? FILLING
            : stageText(journey, roadside.stage) + (berthOf(journey) ? ` ${behind.name}: ${servicesOf(behind)}. Leaving is free.` : '')}
        </p>
        <Berth {...props} station={behind} />
      </div>
    )
  }

  const visited =
    behind && journey.flight.stops.some((s) => s.id === manoeuvreStopId({ owner: 'service', refId: behind.exitId }))
  const missed = behind !== undefined && !visited && askedId === behind.exitId
  const station = ahead ?? behind!
  const pumpPrice = route.rules === 'keep-left' && station.services.includes('fuel') ? fmtPrice(depotPrice(route, station)) : null
  const requested = ahead !== undefined && requestedId === ahead.exitId
  const late = !ahead || roadside.stage === 'to-port' || now.distance > lastCall(route, now, ahead.exit)
  const signed = ahead !== undefined && now.distance >= ahead.exit.signDistance

  let said = ''
  if (missed) said = `Missed ${behind.name}. There was no safe way in. Flying on.`
  else if (visiting) said = STAGE_TEXT['lining-up']!
  else if (requested) said = `Stopping at ${station.name}. Your truck takes the exit by itself.`
  else if (signed && !late) said = `${station.name} ahead. ${servicesOf(station)}.${pumpPrice ? ` Fuel ${pumpPrice} a unit.` : ''} You can ask to stop.`

  return (
    <div>
      {!props.quiet && (
        <p role="status" className="sr-only">
          {said}
        </p>
      )}
      <section
        aria-label="Service stop"
        className={`flex min-h-[6rem] flex-col justify-between gap-1 rounded-lg border px-3 py-2 text-sm ${
          requested ? 'border-emerald-300/60 bg-emerald-950/60' : 'border-slate-600/60'
        }`}
      >
        <p className="flex justify-between gap-3 font-semibold text-white">
          <span>{station.name}</span>
          {ahead && <span className="num">{fmtAhead(ahead.exit.distance - now.distance)}</span>}
        </p>
        {ahead ? (
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0 text-[0.8125rem] leading-snug text-slate-200">
              <p>{servicesOf(station)}</p>
              {pumpPrice && <p className="num text-amber-200">Fuel {pumpPrice} a unit</p>}
              <p className="num text-xs text-slate-300">
                {visiting
                  ? 'Moving over'
                  : requested
                    ? 'Exits on autopilot'
                    : planned
                      ? 'Planned fuel stop: fills up and flies on'
                      : `Adds ${Math.ceil(DETOUR_MS / 5_000) * 5} s and your stay`}
              </p>
            </div>
            {/* One button throughout, so a keyboard on it is not left behind when it changes its mind. */}
            <button
              onClick={() => (requested ? cancelStop() : requestStop(station.exitId))}
              disabled={!requested && late}
              className={`${requested ? 'btn-ghost' : 'btn-primary'} min-h-11 shrink-0`}
            >
              {requested ? (planned ? 'Do not stay' : 'Cancel stop') : late ? 'Too late' : planned ? 'Stay there' : 'Stop here'}
            </button>
          </div>
        ) : (
          <p className="text-slate-200">
            {missed ? 'Missed: no safe way in. Flying on.' : visited ? 'Visited.' : 'Behind you.'}
          </p>
        )}
      </section>
    </div>
  )
}
