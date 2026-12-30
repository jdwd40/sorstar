import { useCallback, useEffect, useRef, useState } from 'react'
import {
  CRASHES_ON,
  laneNeighbours,
  type FlightInput,
  type FlightReadout,
  type Neighbours,
  type Road,
  type TrafficVehicle,
} from '../../flight'
import { whoIsBeside } from './cockpit/rear'
import {
  NOTHING_HELD,
  canFlyManually,
  flyByHand,
  helmKey,
  mayTakeHelm,
  press,
  release,
  steerOn,
  takeHelm,
  type HeldControls,
  type Helm,
  type PilotAction,
} from '../../flight/manual'
import { journeyRoute, rulesOf } from '../../services/journeyService'
import type { Journey } from '../../types/game'

/** The longest one frame can move the controls by. A stall is not a long press. */
const MAX_FRAME_MS = 250

/** What the assistance is doing, for the words beside the controls. */
export interface HelmStatus {
  /** The way the ship is waiting to move over. */
  waiting: 'left' | 'right' | null
  edge: 'left' | 'right' | null
  easing: boolean
  speedHold: boolean
  /** The speed kept with hands off, in whole m/s. */
  speed: number
  /** Somebody beside the ship, or about to be, on that side. */
  /** What is alongside, by name, when it is on one side only. */
  beside: string | null
  blindLeft: boolean
  blindRight: boolean
  /** Closing on the one ahead at this many m/s, soon enough to matter; else null. */
  closing: number | null
  /** The lane ends or is shut in about this many metres, to the nearest hundred; else null. */
  laneEnds: number | null
  /** Whole seconds until the autopilot takes the ship back, once that is near; else null. */
  handBackIn: number | null
}

const HANDS_OFF: HelmStatus = {
  waiting: null,
  edge: null,
  easing: false,
  speedHold: true,
  speed: 0,
  beside: null,
  blindLeft: false,
  blindRight: false,
  closing: null,
  laneEnds: null,
  handBackIn: null,
}

/** How long the ship is left alone before the autopilot takes it back. */
export type IdleChoice = 10 | 30 | 60 | 'never'
export const IDLE_CHOICES: readonly IdleChoice[] = [10, 30, 60, 'never']
const IDLE_KEY = 'sorstar.helm.idle'
const IDLE_DEFAULT: IdleChoice = 30
/** The countdown is shown for the last few seconds only. */
const IDLE_NOTICE_S = 5

function savedIdle(): IdleChoice {
  try {
    const raw = window.localStorage.getItem(IDLE_KEY)
    const found = IDLE_CHOICES.find((choice) => String(choice) === raw)
    return found ?? IDLE_DEFAULT
  } catch {
    return IDLE_DEFAULT
  }
}

export interface HelmControls {
  /** The pilot has the ship. */
  manual: boolean
  /**
   * The one-key helm (#50): any flight key takes the ship, Space and idle time give it back, and
   * the pilot is warned of what is beside and ahead. Only on a journey booked on the chill rules;
   * the first roads keep the helm they had.
   */
  oneKey: boolean
  status: HelmStatus
  /**
   * Moves the flight on one frame, flown by whoever has the ship. `autopilot` is
   * what the autopilot asks for, and `neighbours` everything nearby. `stepMs` is
   * the time it covers, when that is not simply the time since the last frame.
   */
  tick: (autopilot?: FlightInput, neighbours?: readonly TrafficVehicle[], stepMs?: number) => FlightReadout | null
  /**
   * For traffic: the lane the pilot is waiting to enter, or null for none. Left
   * undefined while the autopilot has the ship, and its own request stands.
   */
  yieldLane: () => number | null | undefined
  take: () => void
  giveBack: () => void
  /**
   * `source` names the key, finger or button, so each lets go only of itself.
   * Pressed while the autopilot has the ship on the open road, it takes the
   * ship and does what was pressed, in the one gesture.
   */
  down: (source: string, action: PilotAction) => void
  up: (source: string) => void
  setSpeedHold: (hold: boolean) => void
  /** How long with nothing touched before the autopilot takes the ship back. Remembered in this browser. */
  idle: IdleChoice
  setIdle: (idle: IdleChoice) => void
  /** Whether a press would take the ship now: the open road, nothing else having it, not paused. */
  canTake: () => boolean
  /** For the flight deck: the road as traffic has it now, with any lanes that are shut. */
  seeRoad: (road: Road | undefined) => void
}

/** Whether the focused control wants these keys itself. A checkbox does not, so Hold speed leaves them to the ship. */
const typing = (target: EventTarget | null): boolean =>
  target instanceof Element &&
  target.closest('input:not([type="checkbox"]), select, textarea, [contenteditable], [role="tablist"], [role="dialog"], [role="menu"]') !== null

/** Space belongs to whatever button or link has the keyboard. */
const pressable = (target: EventTarget | null): boolean =>
  target instanceof Element && target.closest('button, a, summary, input, select, textarea, [role="button"], [role="switch"]') !== null

/**
 * Joins the controls to the flight. The save says who has the ship; everything
 * here - what is held, the speed being kept - lasts only as long as the pilot
 * is there, so there is nothing to be stuck after a blur or a reload.
 */
export function useHelm(
  journey: Journey,
  advance: (input?: FlightInput, neighbours?: Neighbours) => FlightReadout | null,
  setManual: (manual: boolean) => { ok: boolean },
): HelmControls {
  const manual = journey.control === 'manual'
  const [status, setStatus] = useState(HANDS_OFF)
  const helm = useRef<Helm | null>(null)
  const held = useRef<HeldControls>(NOTHING_HELD)
  const last = useRef<FlightReadout | null>(null)
  const signal = useRef<number | null | undefined>(undefined)
  const road = useRef<Road | undefined>(undefined)
  const [idle, chooseIdle] = useState(savedIdle)
  const idleLimit = useRef<number | null>(idle === 'never' ? null : idle * 1000)
  const frameAt = useRef(0)
  /** Whether the save has yet said that a pilot has the ship, since the controls were last taken. */
  const inHand = useRef(false)
  const latest = useRef({ journey, advance, setManual })
  useEffect(() => {
    latest.current = { journey, advance, setManual }
  })

  const letGo = useCallback(() => {
    helm.current = null
    held.current = NOTHING_HELD
  }, [])

  // However the ship was handed back - a blur, the approach, another tab - the
  // controls go dead with it.
  useEffect(() => {
    if (!manual) letGo()
  }, [manual, letGo])

  const tick = useCallback((autopilot?: FlightInput, neighbours: readonly TrafficVehicle[] = [], stepMs?: number): FlightReadout | null => {
    const now = performance.now()
    const elapsed = Math.min(MAX_FRAME_MS, stepMs ?? now - frameAt.current)
    frameAt.current = now
    const { journey, advance } = latest.current
    const route = journeyRoute(journey)
    const ship = last.current
    let input = autopilot
    signal.current = undefined
    // The save has handed the ship over and React has yet to say so: these controls are already dead.
    if (helm.current && ship?.byHand === false && inHand.current) letGo()
    if (!helm.current) inHand.current = false
    else if (ship?.byHand) inHand.current = true
    if (helm.current && ship && canFlyManually(route, ship.distance)) {
      const step = flyByHand(route, helm.current, held.current, ship, neighbours, journey.paused ? 0 : elapsed, {
        road: road.current,
        idleLimitMs: rulesOf(journey) === 'chill' ? idleLimit.current : null,
        mayTouch: CRASHES_ON && rulesOf(journey) === 'chill',
      })
      helm.current = step.helm
      input = step.input
      signal.current = step.signal
      const warned = rulesOf(journey) === 'chill'
      const leftMs = !warned || idleLimit.current === null ? Infinity : idleLimit.current - (step.helm.idleMs ?? 0)
      const next: HelmStatus = {
        waiting: step.signal === null ? null : (step.signal - ship.lane) * route.road.outward < 0 ? 'left' : 'right',
        edge: step.helm.edge,
        easing: step.easing,
        speedHold: step.helm.speedHold,
        speed: Math.round(step.helm.speed),
        beside: warned && step.blindSpot.left !== step.blindSpot.right ? whoIsBeside(ship, neighbours, step.blindSpot.right ? 1 : -1) : null,
        blindLeft: warned && step.blindSpot.left,
        blindRight: warned && step.blindSpot.right,
        closing: !warned || step.closing === null ? null : Math.round(step.closing / 10) * 10,
        laneEnds: !warned || step.laneEnds === null ? null : Math.ceil(step.laneEnds / 100) * 100,
        handBackIn: leftMs <= IDLE_NOTICE_S * 1000 ? Math.max(0, Math.ceil(leftMs / 1000)) : null,
      }
      // Left alone for as long as the pilot chose: the autopilot has it again, from the next frame.
      if (step.handBack) handBack.current()
      setStatus((was) =>
        (Object.keys(next) as (keyof HelmStatus)[]).every((key) => was[key] === next[key]) ? was : next,
      )
    }
    const readout = advance(input, laneNeighbours(neighbours, journeyRoute(latest.current.journey).road))
    if (readout) last.current = readout
    return readout
  }, [letGo])

  const yieldLane = useCallback(() => signal.current, [])

  // Docking, a visit to a berth and a pull-over are not the pilot's to interrupt, by key or by accident.
  const canTake = useCallback((): boolean => {
    const { journey } = latest.current
    return last.current !== null && mayTakeHelm(journeyRoute(journey), last.current, journey.paused)
  }, [])

  const take = useCallback((): boolean => {
    const { setManual } = latest.current
    if (!last.current || !canTake()) return false
    // Set before the save says so: a frame drawn in between would otherwise
    // arrive with nothing to say and hand the ship straight back.
    held.current = NOTHING_HELD
    inHand.current = false
    helm.current = takeHelm(last.current)
    if (setManual(true).ok) return true
    letGo()
    return false
  }, [letGo, canTake])

  const giveBack = useCallback(() => {
    letGo()
    latest.current.setManual(false)
  }, [letGo])
  const handBack = useRef(giveBack)
  useEffect(() => {
    handBack.current = giveBack
  }, [giveBack])

  const down = useCallback((source: string, action: PilotAction) => {
    // One gesture: the press that takes the ship is also the first thing it is asked to do.
    if (!helm.current && !(rulesOf(latest.current.journey) === 'chill' && take())) return
    if (!helm.current || !last.current) return
    if (action === 'faster' || action === 'slower') {
      held.current = press(held.current, source, action)
    } else {
      helm.current = steerOn(helm.current, action, journeyRoute(latest.current.journey), last.current.distance)
    }
  }, [take])

  const up = useCallback((source: string) => {
    held.current = release(held.current, source)
  }, [])

  const setSpeedHold = useCallback((speedHold: boolean) => {
    if (helm.current) helm.current = { ...helm.current, speedHold }
  }, [])

  const setIdle = useCallback((choice: IdleChoice) => {
    chooseIdle(choice)
    idleLimit.current = choice === 'never' ? null : choice * 1000
    if (helm.current) helm.current = { ...helm.current, idleMs: 0 }
    try {
      window.localStorage.setItem(IDLE_KEY, String(choice))
    } catch {
      // Only a preference.
    }
  }, [])

  const seeRoad = useCallback((seen: Road | undefined) => {
    road.current = seen
  }, [])

  useEffect(() => {
    const onDown = (e: KeyboardEvent) => {
      const meaning = helmKey(
        {
          code: e.code,
          repeat: e.repeat,
          modified: e.ctrlKey || e.metaKey || e.altKey,
          typing: typing(e.target),
          onButton: pressable(e.target),
        },
        helm.current !== null,
        canTake(),
        rulesOf(latest.current.journey) === 'chill',
      )
      if (meaning.kind === 'none') return
      // The key flies the ship now, rather than scrolling the page or turning the view.
      e.preventDefault()
      if (meaning.kind === 'give-back') handBack.current()
      else {
        e.stopPropagation()
        if (meaning.kind === 'press') down(e.code, meaning.action)
      }
    }
    const onUp = (e: KeyboardEvent) => up(e.code)
    const drop = () => {
      held.current = NOTHING_HELD
    }
    window.addEventListener('keydown', onDown, true)
    window.addEventListener('keyup', onUp, true)
    // A list or a sheet may never pass the key's release on: let go as the keyboard moves into one.
    const moved = (e: FocusEvent) => {
      if (typing(e.target)) drop()
    }
    window.addEventListener('blur', drop)
    document.addEventListener('focusin', moved)
    document.addEventListener('visibilitychange', drop)
    return () => {
      window.removeEventListener('keydown', onDown, true)
      window.removeEventListener('keyup', onUp, true)
      window.removeEventListener('blur', drop)
      document.removeEventListener('focusin', moved)
      document.removeEventListener('visibilitychange', drop)
    }
  }, [down, up, canTake])

  return { manual, oneKey: rulesOf(journey) === 'chill', status, tick, yieldLane, take, giveBack, down, up, setSpeedHold, idle, setIdle, canTake, seeRoad }
}
