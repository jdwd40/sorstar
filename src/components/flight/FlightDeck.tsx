import { useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react'
import { PLANET_MAP } from '../../data/gameData'
import {
  CRASHES_ON,
  Drive,
  HighwayDirector,
  askOfTraffic,
  isManoeuvreStop,
  liveEtaMs,
  readFlight,
  routeConditions,
  type Contact,
  type FlightInput,
  type FlightReadout,
  type ManoeuvreStage,
  type Neighbours,
  type TrafficVehicle,
} from '../../flight'
import { journeyRoute } from '../../services/journeyService'
import type { Journey, Ship } from '../../types/game'
import { fmt, fmtClock } from '../../utils/format'
import { shipLook } from '../hangar/hulls'
import { useSoundEnabled } from '../../utils/useSoundEnabled'
import { IconMuted, IconPause, IconPlay, IconSound } from '../ui/Icons'
import EngineVolume from './EngineVolume'
import RoadLabel from './cockpit/RoadLabel'
import FlightStage from './FlightStage'
import ManualControls from './ManualControls'
import PatrolPanel from './PatrolPanel'
import { cameraSigns } from '../../flight'
import { journeyEnforcement } from '../../services/patrolService'
import RoadAhead from './RoadAhead'
import { useHelm, type HelmControls } from './useHelm'
import { useEngineSound } from './useEngineSound'

interface FlightDeckProps {
  journey: Journey
  ship: Ship
  tick: (input?: FlightInput, neighbours?: Neighbours) => FlightReadout | null
  /** One frame on the expansion's rules, a fixed step at a time. See `GameSession.drive`. */
  drive: (step: (ms: number) => void) => void
  onContact: (contact: Contact) => void
  setPaused: (paused: boolean) => void
  setManual: (manual: boolean) => { ok: boolean }
  releaseStop: (stopId: string) => void
  /** The next service stop, and the berth once the ship is there. */
  stops?: (now: FlightReadout) => ReactNode
  /** Set while the ship stands dry: goes above everything else there is to press. */
  rescue?: ReactNode
  /** Set after a collision: takes the place of the controls and everything under them. */
  recovery?: ((now: FlightReadout) => ReactNode) | null
  /** Whatever goes under the controls, given the figures on show. */
  children?: (now: FlightReadout) => ReactNode
}

/** The same while a visit to a service stop has the ship. */
const VISIT_LABEL: Partial<Record<ManoeuvreStage, string>> = {
  'lining-up': 'Taking the exit',
  leaving: 'Taking the exit',
  holding: 'At the berth',
  waiting: 'Leaving the berth',
  merging: 'Joining the highway',
}

const PHASE_LABEL: Record<FlightReadout['phase'], string> = {
  departure: 'Leaving port',
  merge: 'Joining the highway',
  cruise: 'Cruising',
  approach: 'On approach',
  docking: 'Docking',
  docked: 'Docked',
}

/** How often the figures change. The view moves every frame; numbers that did could not be read. */
const FIGURES_MS = 200

/** How long after launch the controls ignore a pointer: the second half of a double click on Launch. */
const SETTLE_MS = 600

/**
 * Moves the flight every frame. `live` is always the newest position, for the
 * view; the value returned follows it a few times a second, for the instruments.
 */
function useFlight(
  journey: Journey,
  { tick, yieldLane, seeRoad }: Pick<HelmControls, 'tick' | 'yieldLane' | 'seeRoad'>,
  { drive, onContact }: Pick<FlightDeckProps, 'drive' | 'onContact'>,
): [FlightReadout, RefObject<FlightReadout>, RefObject<TrafficVehicle[]>] {
  const [shown, setShown] = useState(() => readFlight(journeyRoute(journey), journey.flight))
  const live = useRef(shown)
  const traffic = useRef<TrafficVehicle[]>([])
  const { id, seed, originPlanetId, destinationPlanetId, rules } = journey
  useEffect(() => {
    // Traffic and the autopilot that flies through it. Rebuilt from the
    // journey seed on every mount; nothing about it is saved.
    const route = journeyRoute({ originPlanetId, destinationPlanetId, rules })
    let move: () => FlightReadout | null
    if (rules === 'chill') {
      const road = new Drive(route, seed, live.current, { crashes: CRASHES_ON })
      traffic.current = road.vehicles
      move = () => {
        let last: FlightReadout | null = null
        drive((ms) => {
          const { readout, contact } = road.step((input, vehicles) => tick(input, vehicles, ms), yieldLane)
          last = readout ?? last
          traffic.current = road.vehicles
          if (contact) onContact(contact)
        })
        return last
      }
    } else {
      const director = new HighwayDirector(route, seed)
      traffic.current = director.follow(live.current)
      move = () => {
        const now = tick(director.input(), traffic.current)
        if (now) traffic.current = director.follow(now, askOfTraffic(now, yieldLane()))
        return now
      }
    }
    let frame = 0
    let drawnAt = 0
    const next = (at: number) => {
      frame = requestAnimationFrame(next)
      const now = move()
      if (!now) return
      live.current = now
      if (at - drawnAt >= FIGURES_MS) {
        drawnAt = at
        setShown(now)
      }
    }
    frame = requestAnimationFrame(next)
    return () => cancelAnimationFrame(frame)
  }, [tick, yieldLane, seeRoad, drive, onContact, id, seed, originPlanetId, destinationPlanetId, rules])
  return [shown, live, traffic]
}

const BARE_KEY = 'sorstar.flightdeck'

/** Whether the instruments are folded to one line. Remembered in this browser if it can be. */
function useBareDeck(): [boolean, (bare: boolean) => void] {
  const [bare, setBare] = useState(() => {
    try {
      return window.localStorage.getItem(BARE_KEY) === 'bare'
    } catch {
      return false
    }
  })
  const change = (next: boolean) => {
    setBare(next)
    try {
      window.localStorage.setItem(BARE_KEY, next ? 'bare' : 'full')
    } catch {
      // Only a preference.
    }
  }
  return [bare, change]
}

const fmtRoad = (metres: number): string =>
  metres < 1000 ? `${Math.round(metres)} m` : `${(metres / 1000).toFixed(1)} km`

function Instrument({ label, value, hint }: { label: string; value: ReactNode; hint: ReactNode }) {
  return (
    <div className="stat-tile !p-2">
      <dt className="text-[11px] uppercase tracking-wider text-slate-300">{label}</dt>
      <dd>
        <span className="num block text-xl font-bold leading-tight text-white">{value}</span>
        <span className="num block text-xs text-slate-300">{hint}</span>
      </dd>
    </div>
  )
}

/**
 * The bridge, for as long as the save has a flight in it.
 *
 * Shown by the page rather than the Travel tab, so no tab can put it away. The
 * controls sit under the picture and never over the ship.
 */
export default function FlightDeck({
  journey,
  ship: { cargoLevel, engineLevel, navLevel, shielding, reserveUnits, hull },
  tick,
  drive,
  onContact,
  setPaused,
  setManual,
  releaseStop,
  stops,
  rescue,
  recovery,
  children,
}: FlightDeckProps) {
  const route = journeyRoute(journey)
  const look = useMemo(
    () => shipLook({ cargoLevel, engineLevel, navLevel, shielding, reserveUnits, hull }),
    [cargoLevel, engineLevel, navLevel, shielding, reserveUnits, hull],
  )
  const conditions = useMemo(() => routeConditions(route, journey.seed), [route, journey.seed])
  const helm = useHelm(journey, tick, setManual)
  const [now, live, traffic] = useFlight(journey, helm, { drive, onContact })
  const [soundOn, setSoundOn] = useSoundEnabled()
  useEngineSound(journey.paused, live, traffic)
  const [bare, setBare] = useBareDeck()
  const deck = useRef<HTMLElement>(null)
  // Only a flight still at its berth was launched just now; a reloaded one was not.
  const [launchedAt] = useState(() => (journey.flight.elapsedMs === 0 ? performance.now() : -Infinity))

  // Launching closes the dialog and disables the button it came from, which
  // would leave the keyboard nowhere.
  useEffect(() => {
    if (!document.activeElement || document.activeElement === document.body) deck.current?.focus()
  }, [])

  // A stop puts controls away as it goes on: the flight controls first, the berth
  // with its Leave button later. A keyboard that was on one of them stays with
  // the deck. The browser lets go of a button that has gone a moment later, so
  // this waits a frame.
  const owned = now.roadside?.owned === true
  const visiting = owned && now.roadside?.owner === 'service'
  const stage = owned ? now.roadside?.stage : null
  useEffect(() => {
    if (!stage) return
    const frame = requestAnimationFrame(() => {
      const { activeElement } = document
      const lost = !activeElement || activeElement === document.body || activeElement.matches(':disabled')
      if (lost) deck.current?.focus({ preventScroll: true })
    })
    return () => cancelAnimationFrame(frame)
  }, [stage])

  const from = PLANET_MAP[journey.originPlanetId]
  const to = PLANET_MAP[journey.destinationPlanetId]
  const { paused } = journey
  const status = paused
    ? 'Paused'
    : recovery
      ? 'Waiting for recovery'
    : owned && now.roadside?.owner === 'fuel'
      ? 'Out of fuel'
    : owned && now.roadside?.owner === 'patrol'
      ? 'Pulled over'
      : visiting && stage
        ? VISIT_LABEL[stage]
      : now.holdingStopId
        ? 'Holding at a stop'
        : PHASE_LABEL[now.phase]
  const percent = Math.round(now.progress * 100)
  const limitAhead = now.upcomingLimit
  // The flight model's own figure, and whatever is still in the way.
  const eta = liveEtaMs(now, conditions)
  const held = Math.round((eta - now.remainingMs) / 1000)

  return (
    <section
      ref={deck}
      tabIndex={-1}
      aria-labelledby="flight-title"
      className={`card flight-deck scroll-mt-28 select-none space-y-3 p-3 outline-none sm:p-4 ${
        bare ? 'flight-deck-bare' : ''
      }`}
    >
      <div className="flex items-baseline justify-between gap-3">
        <h1 id="flight-title" className="min-w-0 text-lg font-black leading-tight tracking-wide text-white sm:text-2xl">
          <RoadLabel fromId={journey.originPlanetId} toId={journey.destinationPlanetId} />
          <span className="mt-1 block text-[11px] font-semibold uppercase tracking-[0.2em] text-indigo-300">
            In flight to
          </span>
          {to.name}
        </h1>
        <span
          role="status"
          className={`shrink-0 text-sm font-semibold ${paused ? 'text-amber-300' : 'text-cyan-200'}`}
        >
          {status}
        </span>
      </div>

      {/* Over the top of the picture, so nothing under it moves when a warning comes and goes. */}
      <div className="relative">
        <FlightStage journey={journey} route={route} look={look} readout={live} traffic={traffic} />
        {route.rules === 'keep-left' && <RoadAhead now={now} conditions={conditions} />}
      </div>

      <div>
        <div
          className="meter h-2"
          role="progressbar"
          aria-label={`Progress to ${to.name}`}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent}
        >
          <div
            className="h-full rounded-full bg-gradient-to-r from-indigo-500 to-cyan-300"
            style={{ width: `${now.progress * 100}%` }}
          />
        </div>
        <div className="num mt-1 flex justify-between gap-2 text-xs text-slate-300">
          <span>{from.name}</span>
          <span>{percent}%</span>
          <span>{to.name}</span>
        </div>
      </div>

      {recovery ? (
        recovery(now)
      ) : (
        <>
          <PatrolPanel route={route} now={now} paused={paused} cameras={cameraSigns(journeyEnforcement(route, journey).cameras)} />
          {rescue}

          {/* Under the controls while there are any, so they stay put; the berth goes above what is left of them. */}
          {visiting && stops?.(now)}
          <ManualControls helm={helm} route={route} now={now} paused={paused} />
          {!visiting && stops?.(now)}
        </>
      )}

      <div className="flex gap-2">
        {now.holdingStopId && !isManoeuvreStop(now.holdingStopId) && !paused && (
          <button onClick={() => releaseStop(now.holdingStopId!)} className="btn-primary min-h-11 flex-1">
            Continue
          </button>
        )}
        <button
          onClick={(e) => {
            // `detail` is 0 for a key press, which is never half of a double click.
            if (e.detail > 0 && performance.now() - launchedAt < SETTLE_MS) return
            setPaused(!paused)
          }}
          className={`${paused ? 'btn-primary' : 'btn-ghost'} flex min-h-11 flex-1 items-center justify-center gap-2 !px-3 sm:!px-5`}
        >
          {paused ? <IconPlay className="h-4 w-4" /> : <IconPause className="h-4 w-4" />}
          {paused ? 'Resume' : 'Pause'}
        </button>
        <button
          onClick={() => setSoundOn(!soundOn)}
          className="btn-ghost flex min-h-11 items-center justify-center gap-2 !px-3 sm:!px-5"
        >
          {soundOn ? <IconSound className="h-4 w-4" /> : <IconMuted className="h-4 w-4" />}
          <span className="sr-only sm:not-sr-only">{soundOn ? 'Sound on' : 'Sound off'}</span>
        </button>
        <button onClick={() => setBare(!bare)} className="btn-ghost min-h-11 whitespace-nowrap !px-3 sm:!px-5">
          {bare ? 'Small view' : 'Big view'}
        </button>
      </div>

      {recovery ? null : bare ? (
        <p className="num text-center text-sm font-semibold text-white">
          {fmtClock(eta)} to dock · {fmt(paused ? 0 : Math.round(now.speed))} m/s · limit{' '}
          {fmt(now.speedLimit)}
        </p>
      ) : (
        <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Instrument
            label="Docks in"
            value={fmtClock(eta)}
            hint={`on Day ${fmt(journey.departureDay + journey.gameDays)}${held > 0 ? `, ${held} s delay` : ''}`}
          />
          <Instrument
            label="Speed"
            value={`${fmt(paused ? 0 : Math.round(now.speed))} m/s`}
            hint={`${fmtRoad(now.remainingDistance)} to go`}
          />
          <Instrument
            label="Limit"
            value={`${fmt(now.speedLimit)} m/s`}
            hint={
              limitAhead
                ? `${fmt(limitAhead.speedLimit)} in ${fmtRoad(limitAhead.distanceAhead)}`
                : 'to the dock'
            }
          />
          <Instrument
            label="Control"
            value={journey.control === 'manual' ? 'Manual' : 'Autopilot'}
            hint={journey.control === 'manual' ? 'you have the ship' : helm.oneKey ? 'any arrow takes it' : 'docks by itself'}
          />
        </dl>
      )}

      <EngineVolume muted={!soundOn} />

      {!recovery && children?.(now)}

      <p className="text-xs text-slate-300">
        Trading, contracts and upgrades reopen when you dock. The flight carries on if you switch tabs or close the
        game.
      </p>
    </section>
  )
}
