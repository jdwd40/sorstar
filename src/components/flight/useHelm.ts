import { useCallback, useEffect, useRef, useState } from 'react'
import {
  laneNeighbours,
  type FlightInput,
  type FlightReadout,
  type Neighbours,
  type TrafficVehicle,
} from '../../flight'
import {
  NOTHING_HELD,
  PILOT_KEYS,
  canFlyManually,
  flyByHand,
  press,
  release,
  steerOn,
  takeHelm,
  type HeldControls,
  type Helm,
  type PilotAction,
} from '../../flight/manual'
import { journeyRoute } from '../../services/journeyService'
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
}

const HANDS_OFF: HelmStatus = { waiting: null, edge: null, easing: false, speedHold: true, speed: 0 }

export interface HelmControls {
  /** The pilot has the ship. */
  manual: boolean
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
  /** `source` names the key, finger or button, so each lets go only of itself. */
  down: (source: string, action: PilotAction) => void
  up: (source: string) => void
  setSpeedHold: (hold: boolean) => void
}

/** Whether the focused control wants these keys itself. A checkbox does not, so Hold speed leaves them to the ship. */
const typing = (target: EventTarget | null): boolean =>
  target instanceof Element &&
  target.closest('input:not([type="checkbox"]), select, textarea, [contenteditable], [role="tablist"]') !== null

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
  const frameAt = useRef(0)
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
    if (helm.current && ship && canFlyManually(route, ship.distance)) {
      const step = flyByHand(route, helm.current, held.current, ship, neighbours, journey.paused ? 0 : elapsed)
      helm.current = step.helm
      input = step.input
      signal.current = step.signal
      const next: HelmStatus = {
        waiting: step.signal === null ? null : (step.signal - ship.lane) * route.road.outward < 0 ? 'left' : 'right',
        edge: step.helm.edge,
        easing: step.easing,
        speedHold: step.helm.speedHold,
        speed: Math.round(step.helm.speed),
      }
      setStatus((was) =>
        (Object.keys(next) as (keyof HelmStatus)[]).every((key) => was[key] === next[key]) ? was : next,
      )
    }
    const readout = advance(input, laneNeighbours(neighbours, journeyRoute(latest.current.journey).road))
    if (readout) last.current = readout
    return readout
  }, [])

  const yieldLane = useCallback(() => signal.current, [])

  const take = useCallback(() => {
    const { journey, setManual } = latest.current
    if (!last.current || !canFlyManually(journeyRoute(journey), last.current.distance)) return
    // Set before the save says so: a frame drawn in between would otherwise
    // arrive with nothing to say and hand the ship straight back.
    held.current = NOTHING_HELD
    helm.current = takeHelm(last.current)
    if (!setManual(true).ok) letGo()
  }, [letGo])

  const giveBack = useCallback(() => {
    letGo()
    latest.current.setManual(false)
  }, [letGo])

  const down = useCallback((source: string, action: PilotAction) => {
    if (!helm.current || !last.current) return
    if (action === 'faster' || action === 'slower') {
      held.current = press(held.current, source, action)
    } else {
      helm.current = steerOn(helm.current, action, journeyRoute(latest.current.journey), last.current.distance)
    }
  }, [])

  const up = useCallback((source: string) => {
    held.current = release(held.current, source)
  }, [])

  const setSpeedHold = useCallback((speedHold: boolean) => {
    if (helm.current) helm.current = { ...helm.current, speedHold }
  }, [])

  useEffect(() => {
    if (!manual) return
    const onDown = (e: KeyboardEvent) => {
      const action = PILOT_KEYS[e.code]
      if (!action || e.ctrlKey || e.metaKey || e.altKey || typing(e.target)) return
      // The arrows fly the ship now, rather than scrolling the page or turning the view.
      e.preventDefault()
      e.stopPropagation()
      if (!e.repeat) down(e.code, action)
    }
    const onUp = (e: KeyboardEvent) => up(e.code)
    const drop = () => {
      held.current = NOTHING_HELD
    }
    window.addEventListener('keydown', onDown, true)
    window.addEventListener('keyup', onUp, true)
    window.addEventListener('blur', drop)
    document.addEventListener('visibilitychange', drop)
    return () => {
      window.removeEventListener('keydown', onDown, true)
      window.removeEventListener('keyup', onUp, true)
      window.removeEventListener('blur', drop)
      document.removeEventListener('visibilitychange', drop)
    }
  }, [manual, down, up])

  return { manual, status, tick, yieldLane, take, giveBack, down, up, setSpeedHold }
}
