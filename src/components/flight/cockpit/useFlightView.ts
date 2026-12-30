import { useCallback, useEffect, useRef, useState } from 'react'
import { loadFlightView } from '../flightView'
import { readViewPrefs, writeViewPrefs, type MirrorQuality, type ViewPrefs } from '../highway/viewPrefs'
import {
  chooseView,
  judgeFrame,
  newFrameWatch,
  paceAction,
  rememberSlow,
  softerPixelRatio,
  startingFallback,
  viewChoice,
  type FallbackReason,
} from '../viewChoice'

/** The three ways to watch a flight. */
export type FlightViewName = 'cockpit' | 'chase' | 'simple'

export const VIEW_LABEL: Record<FlightViewName, string> = { cockpit: 'Cockpit', chase: 'Chase', simple: 'Simple' }

/** Where the Camera button goes from each. */
export const NEXT_VIEW: Record<FlightViewName, FlightViewName> = { cockpit: 'chase', chase: 'simple', simple: 'cockpit' }

const NOTICE: Record<FallbackReason, string> = {
  slow: '3D was too slow on this device. Press 3D view to turn it back on.',
  'no-gpu': '3D view unavailable: no graphics chip found. Press 3D view to try anyway.',
  broken: '3D view unavailable. Flying on instruments.',
}

const deviceCalm = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

/**
 * Which picture is behind the windscreen, and how it is drawn. Kept by the deck
 * and apart from the picture, so the buttons for it can stand with the other
 * controls and stay there when the picture changes or fails.
 */
export function useFlightView() {
  const [choice, setChoice] = useState(viewChoice)
  const [fallback, setFallback] = useState(startingFallback)
  const [prefs, setPrefs] = useState(readViewPrefs)
  const [maxPixelRatio, setMaxPixelRatio] = useState<number>()
  /** Goes up each time the player asks to look straight ahead again. */
  const [resets, setResets] = useState(0)
  const watch = useRef(newFrameWatch())
  const simple = !loadFlightView || choice === 'simple' || fallback !== null
  const view: FlightViewName = simple ? 'simple' : prefs.camera === 'forward' ? 'cockpit' : 'chase'
  const calm = prefs.calm ?? deviceCalm()

  // No frames are drawn while the tab is hidden: start again when it is back.
  useEffect(() => {
    const restart = () => {
      watch.current = newFrameWatch()
    }
    document.addEventListener('visibilitychange', restart)
    return () => document.removeEventListener('visibilitychange', restart)
  }, [])

  const keep = (next: ViewPrefs) => {
    setPrefs(next)
    writeViewPrefs(next)
  }
  const pick = (next: FlightViewName) => {
    if (next !== 'simple') keep({ ...prefs, camera: next === 'cockpit' ? 'forward' : 'chase' })
    if ((next === 'simple') === simple) return
    watch.current = newFrameWatch()
    chooseView(next === 'simple' ? 'simple' : '3d')
    setChoice(next === 'simple' ? 'simple' : '3d')
    setFallback(null)
  }

  const onFail = useCallback(() => setFallback('broken'), [])
  const onFrame = (at: number) => {
    const [seen, pace] = judgeFrame(watch.current, at)
    watch.current = seen
    if (!pace) return
    const action = paceAction(pace, { softened: maxPixelRatio !== undefined, asked: choice === '3d' })
    if (action === 'keep') return
    watch.current = newFrameWatch()
    if (action === 'soften') {
      setMaxPixelRatio(softerPixelRatio(window.devicePixelRatio))
    } else {
      rememberSlow()
      setFallback('slow')
    }
  }

  return {
    view,
    pick,
    /** Back from the simple picture to whichever 3D camera was used last. Null in a build without 3D. */
    to3d: loadFlightView ? () => pick(prefs.camera === 'forward' ? 'cockpit' : 'chase') : null,
    calm,
    setCalm: (next: boolean) => keep({ ...prefs, calm: next }),
    mirrors: prefs.mirrors,
    setMirrors: (mirrors: MirrorQuality) => keep({ ...prefs, mirrors }),
    resets,
    lookAhead: () => setResets((n) => n + 1),
    maxPixelRatio,
    onFail,
    onFrame,
    /** Why the simple view is up when nobody asked for it. */
    notice: fallback ? NOTICE[fallback] : '',
  }
}

export type FlightView = ReturnType<typeof useFlightView>
