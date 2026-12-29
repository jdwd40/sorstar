import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from 'react'
import type { Planet } from '../../../types/game'
import { readViewPrefs } from '../../flight/highway/viewPrefs'
import { startingFallback, viewChoice, type FallbackReason } from '../../flight/viewChoice'
import { IconPause, IconPlay } from '../../ui/Icons'
import PlanetVisual from '../../ui/PlanetVisual'
import { planetStyle } from '../../ui/planetStyle'
import type { OrbitViewer } from './viewer'
import { ORBIT_WORLDS } from './worlds'

const STILL = '(prefers-reduced-motion: reduce)'
const watchMotion = (changed: () => void) => {
  const query = window.matchMedia(STILL)
  query.addEventListener('change', changed)
  return () => query.removeEventListener('change', changed)
}

/** Less motion: the player's own setting, or else the device's. */
function useCalm(): boolean {
  const [own] = useState(() => readViewPrefs().calm)
  const device = useSyncExternalStore(watchMotion, () => window.matchMedia(STILL).matches)
  return own ?? device
}

const NOTICE: Record<FallbackReason, string> = {
  slow: '3D was slow on this device.',
  'no-gpu': 'No graphics chip found.',
  broken: 'The 3D view stopped.',
}

/** The width of the CSS portrait at its largest size. */
const PORTRAIT = 176

/**
 * A planet seen from orbit, filling the box it is put in. A drawn portrait
 * shows until the 3D view is ready, and stays if there is no 3D view of this
 * world, no WebGL, or it fails. three.js is fetched only when this is shown.
 */
export default function OrbitView({
  planet,
  load = planet && ORBIT_WORLDS[planet.id],
}: {
  planet: Planet | undefined
  load?: (typeof ORBIT_WORLDS)[string]
}) {
  // Why the portrait is showing in place of 3D: asked for, or something went wrong.
  const [off, setOff] = useState<FallbackReason | 'asked' | null>(() =>
    viewChoice() === 'simple' ? 'asked' : load ? startingFallback() : null,
  )
  const [describe, setDescribe] = useState<string | null>(null)
  const [paused, setPaused] = useState(false)
  const [slow, setSlow] = useState(false)
  const calm = useCalm()
  const style = useMemo(() => planetStyle(planet), [planet])
  const group = useRef<HTMLDivElement>(null)
  const box = useRef<HTMLDivElement>(null)
  const viewer = useRef<OrbitViewer | null>(null)
  const [scale, setScale] = useState(1)

  const inUse = load !== undefined && off === null
  const ready = inUse && describe !== null
  const moving = !calm && !paused
  // Pressing Play after it was stopped for being slow means it.
  const motion = useRef({ moving, asked: false })

  useEffect(() => {
    if (!load || !inUse) return
    let gone = false
    const fail = (reason: unknown) => {
      if (gone) return
      console.error('[sorstar] 3D planet view stopped; showing the portrait:', reason)
      setOff('broken')
    }
    Promise.all([import('./viewer'), load()])
      .then(([{ openViewer }, { default: world }]) => {
        if (gone || !box.current) return
        viewer.current = openViewer(box.current, world, style, {
          onReady: () => setDescribe(world.describe),
          onSlow: () => {
            setPaused(true)
            setSlow(true)
          },
          onStop: fail,
        })
        viewer.current.setMoving(motion.current.moving, motion.current.asked)
      })
      .catch(fail)
    return () => {
      gone = true
      viewer.current?.close()
      viewer.current = null
      setDescribe(null)
    }
  }, [load, inUse, style])

  useEffect(() => {
    motion.current.moving = moving
    viewer.current?.setMoving(moving, motion.current.asked)
  }, [moving])

  // The portrait fills about as much of the box as the world will.
  useEffect(() => {
    const holder = box.current
    if (!holder) return
    const fit = new ResizeObserver(() => setScale((Math.min(holder.clientWidth, holder.clientHeight) * 0.68) / PORTRAIT))
    fit.observe(holder)
    return () => fit.disconnect()
  }, [])

  const drag = useRef<{ id: number; x: number; y: number } | null>(null)
  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (!ready || drag.current || e.button !== 0) return
    drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY }
    e.currentTarget.setPointerCapture(e.pointerId)
  }
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const was = drag.current
    if (was?.id !== e.pointerId) return
    drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY }
    viewer.current?.turn((was.x - e.clientX) * 0.008, (e.clientY - was.y) * 0.006)
  }
  const letGo = (e: PointerEvent<HTMLDivElement>) => {
    if (drag.current?.id === e.pointerId) drag.current = null
  }

  const turn = (yaw: number, pitch = 0) => viewer.current?.turn(yaw, pitch)
  const reset = () => viewer.current?.reset()
  const keys: Record<string, () => void> = {
    ArrowLeft: () => turn(0.2),
    ArrowRight: () => turn(-0.2),
    ArrowUp: () => turn(0, 0.15),
    ArrowDown: () => turn(0, -0.15),
    '0': reset,
  }
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const act = keys[e.key]
    if (!ready || !act || e.target !== e.currentTarget || e.ctrlKey || e.metaKey || e.altKey) return
    e.preventDefault()
    act()
  }

  const button = (name: string, press: () => void, face: ReactNode) => (
    <button
      type="button"
      onClick={press}
      aria-label={name}
      title={name}
      className="pointer-events-auto flex h-[44px] w-[44px] items-center justify-center rounded-lg bg-slate-950/60 text-slate-100 hover:bg-slate-800/80 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-300"
    >
      {face}
    </button>
  )
  const icon = 'h-[20px] w-[20px]'
  const arrow = (path: string) => (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={icon}>
      <path d={path} />
    </svg>
  )
  const notice = !load ? '' : off && off !== 'asked' ? NOTICE[off] : slow && paused ? 'Held still: 3D is slow on this device.' : ''

  return (
    <div
      ref={group}
      role="group"
      // Still focusable without its keys, so a view that stops does not lose the player's place.
      tabIndex={ready ? 0 : -1}
      aria-label={ready ? 'Planet view. Arrow keys turn it, 0 resets.' : 'Planet view'}
      onKeyDown={onKeyDown}
      className="relative h-full w-full overflow-hidden bg-[#050814] outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-indigo-300"
    >
      <div
        ref={box}
        role="img"
        aria-label={(ready && describe) || `${planet?.name ?? 'A planet'} from orbit`}
        // Up and down still scrolls the page.
        className={`absolute inset-0 touch-pan-y ${ready ? 'cursor-grab active:cursor-grabbing' : ''}`}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={letGo}
        onPointerCancel={letGo}
      >
        <span
          className={`pointer-events-none absolute inset-0 flex items-center justify-center ${ready ? 'opacity-0' : ''} ${calm ? '' : 'transition-opacity duration-500'}`}
        >
          <span style={{ transform: `scale(${scale})` }}>
            <PlanetVisual planet={planet} size="2xl" />
          </span>
        </span>
      </div>

      {ready && (
        <div className="pointer-events-none absolute inset-x-1.5 bottom-1.5 flex justify-between">
          <span className="flex gap-1">
            {button('Turn left', () => turn(0.5), arrow('M14.5 6l-6 6 6 6'))}
            {button('Turn right', () => turn(-0.5), arrow('M9.5 6l6 6-6 6'))}
          </span>
          <span className="flex gap-1">
            {!calm &&
              button(
                paused ? 'Play' : 'Pause',
                () => {
                  if (slow) motion.current.asked = true
                  setPaused(!paused)
                },
                paused ? <IconPlay className={icon} /> : <IconPause className={icon} />,
              )}
            {button('Reset view', reset, arrow('M5 5v5h5M5.5 10a7.5 7.5 0 1 1-1 4.5'))}
          </span>
        </div>
      )}
      <div className="pointer-events-none absolute inset-x-1.5 top-1.5 flex flex-wrap items-center justify-between gap-1 text-xs">
        <p role="status" className={notice ? 'rounded bg-slate-950/70 px-2 py-1 text-slate-200' : 'sr-only'}>
          {notice}
        </p>
        {load && off && (
          <button
            type="button"
            onClick={() => {
              setOff(null)
              // This button goes: keep the player's place.
              group.current?.focus()
            }}
            className="pointer-events-auto ml-auto min-h-[44px] rounded-lg bg-slate-950/60 px-3 font-semibold text-slate-100 hover:bg-slate-800/80"
          >
            3D view
          </button>
        )}
      </div>
    </div>
  )
}
