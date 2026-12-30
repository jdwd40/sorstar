import { useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react'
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
import type { TankReading } from '../../services/propulsionService'
import type { GameState, Journey, Ship } from '../../types/game'
import { holdBays, shipLook } from '../hangar/hulls'
import { useSoundEnabled } from '../../utils/useSoundEnabled'
import { IconPause, IconPlay } from '../ui/Icons'
import { stationsOn } from '../../services/stationService'
import CabSheet from './cockpit/CabSheet'
import CockpitRail from './cockpit/CockpitRail'
import Instruments from './cockpit/Instruments'
import MoreMenu from './cockpit/MoreMenu'
import RoadLabel from './cockpit/RoadLabel'
import ShallowDesk from './cockpit/ShallowDesk'
import { fmtRoad } from './cockpit/readings'
import { useShortScreen } from './cockpit/useShortScreen'
import SafetyStrip from './cockpit/SafetyStrip'
import { NEXT_VIEW, VIEW_LABEL, useFlightView } from './cockpit/useFlightView'
import FlightStage from './FlightStage'
import { AutopilotSwitch, HelmButtons, HelmNote, HelmSettings } from './ManualControls'
import { cameraSigns } from '../../flight'
import { journeyEnforcement } from '../../services/patrolService'
import { preloadOrbit } from '../planet/orbit/preload'
import { useHelm, type HelmControls } from './useHelm'
import { useEngineSound } from './useEngineSound'

interface FlightDeckProps {
  journey: Journey
  ship: Ship
  /** What is in the hold, and how many bays it has. */
  cargo: GameState['cargo']
  capacity: number
  /** The tank of a journey that does not meter its fuel, at a given progress. Left out on a metered one. */
  tank?: (progress: number) => TankReading | null
  /** Ms until the ship leaves a planned fuel stop by itself, null anywhere else. */
  pumpMs?: (now: FlightReadout) => number | null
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
  /** Stops and fuel for the dash, so asking for one never means leaving the road. */
  services?: (now: FlightReadout) => ReactNode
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
  const { id, seed, originPlanetId, destinationPlanetId, rules, edition, cruise } = journey
  useEffect(() => {
    // Traffic and the autopilot that flies through it. Rebuilt from the
    // journey seed on every mount; nothing about it is saved.
    const route = journeyRoute({ originPlanetId, destinationPlanetId, rules, edition, cruise })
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
  }, [tick, yieldLane, seeRoad, drive, onContact, id, seed, originPlanetId, destinationPlanetId, rules, edition, cruise])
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

/**
 * The bridge, for as long as the save has a flight in it.
 *
 * Shown by the page rather than the Travel tab, so no tab can put it away. The
 * cab fills the screen: rail, windscreen, safety strip, instruments, controls.
 * Whatever is not needed to drive goes under it.
 */
export default function FlightDeck({
  journey,
  ship: { cargoLevel, engineLevel, navLevel, shielding, reserveUnits, hull, cab, trailer },
  cargo,
  capacity,
  tank,
  pumpMs,
  tick,
  drive,
  onContact,
  setPaused,
  setManual,
  releaseStop,
  stops,
  rescue,
  recovery,
  services,
  children,
}: FlightDeckProps) {
  const route = journeyRoute(journey)
  const look = useMemo(
    () => shipLook({ cargoLevel, engineLevel, navLevel, shielding, reserveUnits, hull, cab, trailer }),
    [cargoLevel, engineLevel, navLevel, shielding, reserveUnits, hull, cab, trailer],
  )
  // The hold may be a new object at every save: only what is in it counts.
  const aboard = JSON.stringify(cargo)
  const load = useMemo(() => holdBays(look, capacity, JSON.parse(aboard)), [look, capacity, aboard])
  const conditions = useMemo(() => routeConditions(route, journey.seed), [route, journey.seed])
  const helm = useHelm(journey, tick, setManual)
  const [now, live, traffic] = useFlight(journey, helm, { drive, onContact })
  const cameras = useMemo(() => cameraSigns(journeyEnforcement(route, journey).cameras), [route, journey.seed]) // eslint-disable-line react-hooks/exhaustive-deps
  const view = useFlightView()
  const short = useShortScreen()
  const [soundOn, setSoundOn] = useSoundEnabled()
  useEngineSound(journey.paused, live, traffic)
  const [bare, setBare] = useBareDeck()
  const deck = useRef<HTMLElement>(null)
  // Only a flight still at its berth was launched just now; a reloaded one was not.
  const [launchedAt] = useState(() => (journey.flight.elapsedMs === 0 ? performance.now() : -Infinity))

  // Launching closes the dialog and disables the button it came from, which
  // would leave the keyboard nowhere.
  useEffect(() => {
    if (!document.activeElement || document.activeElement === document.body) deck.current?.focus({ preventScroll: true })
    // The Travel tab was further down the page: start with the whole cab in sight.
    window.scrollTo(0, 0)
    const frame = requestAnimationFrame(() => window.scrollTo(0, 0))
    return () => cancelAnimationFrame(frame)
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

  // The planet view opens as the ship docks: have it to hand by then.
  const { destinationPlanetId } = journey
  const nearly = now.phase === 'approach' ? 'fetch' : now.phase === 'docking' ? 'build' : null
  useEffect(() => (nearly ? preloadOrbit(destinationPlanetId, nearly) : undefined), [nearly, destinationPlanetId])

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
        ? (VISIT_LABEL[stage] ?? 'At a stop')
      : now.holdingStopId
        ? 'Holding at a stop'
        : PHASE_LABEL[now.phase]
  // The flight model's own figure, and whatever is still in the way.
  const eta = liveEtaMs(now, conditions)
  const held = Math.round((eta - now.remainingMs) / 1000)

  const pulledOver = owned && now.roadside?.owner === 'patrol'
  const nextStop = stationsOn(route).find((s) => s.exit.distance > now.distance)
  const helmProps = { helm, route, now, paused }
  // A stop, a dry tank or a collision asks for an answer: it goes on the desk, under the readings on one line.
  const call = recovery ? recovery(now) : (rescue ?? (visiting ? stops?.(now) : null))

  return (
    <section
      ref={deck}
      tabIndex={-1}
      aria-labelledby="flight-title"
      className={`flight-deck select-none outline-none ${bare ? 'flight-deck-bare' : ''} ${call || pulledOver ? 'flight-deck-call' : ''} ${pulledOver ? 'flight-deck-stopped' : ''}`}
    >
      <div className="cab">
        <CockpitRail
          journey={journey}
          progress={now.progress}
          road={<RoadLabel fromId={journey.originPlanetId} toId={journey.destinationPlanetId} />}
        />

        <div className="cab-windscreen relative">
          <FlightStage journey={journey} route={route} look={look} load={load} readout={live} traffic={traffic} view={view} outside={Boolean(recovery)} manual={helm.manual} besideLeft={helm.manual && helm.status.blindLeft} besideRight={helm.manual && helm.status.blindRight} />
        </div>

        {!recovery && (
          <div className="cab-strip">
            <SafetyStrip route={route} now={now} conditions={conditions} paused={paused} cameras={cameras} />
          </div>
        )}

        <div className="cab-desk">
          {short && !bare && !call && !pulledOver ? (
            <ShallowDesk
              now={now}
              journey={journey}
              eta={eta}
              held={held}
              cargo={cargo}
              capacity={capacity}
              tank={tank?.(now.progress)}
              pumpMs={pumpMs?.(now)}
              paused={paused}
              status={status}
            />
          ) : (
            <Instruments
              now={now}
              journey={journey}
              eta={eta}
              held={held}
              cargo={cargo}
              capacity={capacity}
              tank={tank?.(now.progress)}
              pumpMs={pumpMs?.(now)}
              paused={paused}
              status={status}
              oneKey={helm.oneKey}
              bare={bare || Boolean(call) || pulledOver}
            />
          )}
          {call && <div className="mt-1.5">{call}</div>}
        </div>
        {/* The patrol's own panel says it has the ship. */}
        <span role="status" className="sr-only">
          {pulledOver && !paused ? '' : rescue && !paused ? `${status}. Choose how to go on.` : status}
        </span>

        <div className="cab-controls">
          {!call && !pulledOver && <HelmNote {...helmProps} mirrors={view.view !== 'simple' && view.mirrors !== 'off'} />}
          {now.holdingStopId && !isManoeuvreStop(now.holdingStopId) && !paused && (
            <button onClick={() => releaseStop(now.holdingStopId!)} className="btn-primary mb-1.5 min-h-11 w-full">
              Continue
            </button>
          )}
          <div className="cab-buttons">
            {!recovery && <AutopilotSwitch {...helmProps} />}
            <button
              onClick={(e) => {
                // `detail` is 0 for a key press, which is never half of a double click.
                if (e.detail > 0 && performance.now() - launchedAt < SETTLE_MS) return
                setPaused(!paused)
              }}
              className={`${paused ? 'btn-primary' : 'btn-ghost'} flex min-h-12 items-center justify-center gap-2 !px-2 text-sm`}
            >
              {paused ? <IconPlay className="h-4 w-4" /> : <IconPause className="h-4 w-4" />}
              {paused ? 'Resume' : 'Pause'}
            </button>
            {/* After a collision the picture is from outside whatever the camera, so there is nothing to change. */}
            {!recovery && <button
              type="button"
              onClick={() => view.pick(NEXT_VIEW[view.view])}
              title={`Change to ${VIEW_LABEL[NEXT_VIEW[view.view]]}`}
              className="cab-camera btn-ghost hidden min-h-12 !px-2 text-sm sm:block"
            >
              <span className="block text-[0.6875rem] font-normal leading-tight text-slate-300">Camera</span>
              <span className="block leading-tight">{VIEW_LABEL[view.view]}</span>
            </button>}
            {!recovery && !visiting && nextStop && (
              <CabSheet
                id="cab-services"
                label="Services"
                hint={now.roadside?.exit?.requested ? 'Stopping' : fmtRoad(nextStop.exit.distance - now.distance)}
                title="Next service stop"
              >
                {services?.(now)}
              </CabSheet>
            )}
            <MoreMenu view={view} outside={Boolean(recovery)} bare={bare} setBare={setBare} soundOn={soundOn} setSoundOn={setSoundOn}>
              <HelmSettings helm={helm} />
            </MoreMenu>
            {!call && !pulledOver && <HelmButtons {...helmProps} />}
          </div>
        </div>
      </div>

      <div className="space-y-3 pt-3">
        {!recovery && !visiting && stops?.(now)}
        {!recovery && children?.(now)}
        <p className="text-xs text-slate-300">
          Trading and upgrades reopen when you dock. The flight carries on if you switch tabs or close the
          game.
        </p>
      </div>
    </section>
  )
}
