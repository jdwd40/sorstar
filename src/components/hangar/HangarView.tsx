import { useEffect, useImperativeHandle, useRef, useState, type PointerEvent, type ReactNode, type Ref } from 'react'
import { judgeFrame, newFrameWatch } from '../flight/viewChoice'
import type { Planet } from '../../types/game'
import type { Bay, PartId, ShipLook } from './hulls'
import { HangarScene } from './hangarScene'

/** What the buttons under the picture can do to it. */
export interface HangarControls {
  turn(yaw: number, pitch: number): void
  zoom(times: number): void
  reset(): void
}

export interface HangarViewProps {
  controls: Ref<HangarControls>
  planet: Planet | undefined
  look: ShipLook
  bays: readonly Bay[]
  picked: PartId | null
  onPick: (part: PartId | null) => void
  cutaway: boolean
  /** Reduced motion: nothing moves but what the player turns. */
  calm: boolean
  label: string
  /** 3D has stopped working, or cannot keep up. */
  onFail: (why: 'broken' | 'slow') => void
  /** Shown until the first picture. */
  children: ReactNode
}

/** The crew and machines do not need more than this, and a phone's battery likes less. */
const FRAME_MS = 32
/** A press that moves less than this is a tap. */
const TAP_PX = 7

/**
 * The hangar in 3D. Loaded when the Ship tab is opened and not before. It draws
 * only while it can be seen, and in reduced motion only when something changes.
 */
export default function HangarView(props: HangarViewProps) {
  const { controls, planet, look, bays, picked, onPick, cutaway, calm, label, onFail, children } = props
  const box = useRef<HTMLDivElement>(null)
  const scene = useRef<HangarScene | null>(null)
  const redraw = useRef(() => {})
  const fail = useRef(onFail)
  const still = useRef(calm)
  const [ready, setReady] = useState(false)
  useEffect(() => {
    fail.current = onFail
  }, [onFail])

  useEffect(() => {
    const holder = box.current
    if (!holder) return
    // A canvas per mount: a context given up on unmount cannot be had again
    // from the same element.
    const canvas = document.createElement('canvas')
    canvas.className = 'absolute inset-0 h-full w-full'
    canvas.setAttribute('aria-hidden', 'true')
    holder.prepend(canvas)

    let frame = 0
    let made: HangarScene | null = null
    let gone = false
    let started = false
    let onScreen = true
    let stale = true
    let last = 0
    let clock = 0
    let watch = newFrameWatch()

    const giveUp = (reason: unknown) => {
      if (gone) return
      console.error('[sorstar] 3D hangar stopped; showing the side view:', reason)
      cancelAnimationFrame(frame)
      frame = 0
      started = false
      fail.current('broken')
    }
    const lost = () => giveUp('WebGL context lost')
    canvas.addEventListener('webglcontextlost', lost)

    const next = (at: number) => {
      frame = 0
      const lively = !still.current
      const gap = at - last
      if (stale || (lively && gap >= FRAME_MS)) {
        try {
          if (lively) {
            clock += Math.min(gap, 100) / 1000
            made?.animate(clock)
          }
          made?.draw()
        } catch (err) {
          giveUp(err)
          return
        }
        stale = false
        last = at
        if (lively) {
          const [seen, pace] = judgeFrame(watch, at)
          watch = seen
          if (pace && pace !== 'fine') {
            // The player may have asked for 3D all the same: carry on until told otherwise.
            watch = newFrameWatch()
            fail.current('slow')
          }
        }
      }
      if (lively) wake()
    }
    /** Asks for a frame, if there is anyone to see it. */
    const wake = () => {
      if (started && !frame && onScreen && !document.hidden) frame = requestAnimationFrame(next)
    }
    redraw.current = () => {
      stale = true
      wake()
    }
    /** Coming back into sight, or going out of it. */
    const seenAgain = () => {
      watch = newFrameWatch()
      last = performance.now()
      if (!onScreen || document.hidden) {
        cancelAnimationFrame(frame)
        frame = 0
      } else redraw.current()
    }
    const sight = new IntersectionObserver(([entry]) => {
      onScreen = entry.isIntersecting
      seenAgain()
    })
    const fit = new ResizeObserver(() => {
      made?.resize(holder.clientWidth, holder.clientHeight)
      // Resizing wipes the canvas: fill it again before it is shown.
      if (started) made?.draw()
    })
    document.addEventListener('visibilitychange', seenAgain)

    try {
      made = new HangarScene(canvas, planet)
      scene.current = made
      made.resize(holder.clientWidth, holder.clientHeight)
    } catch (err) {
      giveUp(err)
    }
    // The ship is put in by the effects below, before this resolves.
    Promise.resolve()
      .then(() => made?.prepare())
      .then(() => {
        if (gone || !made) return
        made.draw()
        started = true
        last = performance.now()
        sight.observe(holder)
        fit.observe(holder)
        wake()
        setReady(true)
      })
      .catch(giveUp)

    return () => {
      gone = true
      setReady(false)
      cancelAnimationFrame(frame)
      sight.disconnect()
      fit.disconnect()
      document.removeEventListener('visibilitychange', seenAgain)
      canvas.removeEventListener('webglcontextlost', lost)
      redraw.current = () => {}
      made?.dispose()
      scene.current = null
      canvas.remove()
    }
  }, [planet])

  useEffect(() => {
    scene.current?.setShip(look, bays)
    redraw.current()
  }, [look, bays, planet])
  useEffect(() => {
    scene.current?.setCutaway(cutaway)
    scene.current?.select(picked)
    redraw.current()
  }, [cutaway, picked, planet])
  useEffect(() => {
    still.current = calm
    redraw.current()
  }, [calm])

  const act = (change: (made: HangarScene) => void) => {
    if (scene.current) change(scene.current)
    redraw.current()
  }
  useImperativeHandle(controls, () => ({
    turn: (yaw, pitch) => act((made) => made.turn(yaw, pitch)),
    zoom: (times) => act((made) => made.zoom(times)),
    reset: () => act((made) => made.reset()),
  }))

  // Fingers and mouse alike: one turns, two zoom, and a tap picks a part.
  const held = useRef(new Map<number, { x: number; y: number }>())
  const moved = useRef(0)
  const spread = () => {
    const [a, b] = [...held.current.values()]
    return Math.hypot(a.x - b.x, a.y - b.y)
  }
  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (held.current.size === 0) moved.current = 0
    held.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    e.currentTarget.setPointerCapture(e.pointerId)
  }
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const was = held.current.get(e.pointerId)
    if (!was) return
    const [dx, dy] = [e.clientX - was.x, e.clientY - was.y]
    const before = held.current.size === 2 ? spread() : 0
    held.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    moved.current += Math.hypot(dx, dy)
    if (before > 0) act((made) => made.zoom(spread() / before))
    else if (held.current.size === 1 && moved.current > TAP_PX) act((made) => made.turn(dx * 0.009, dy * 0.006))
  }
  const onPointerUp = (e: PointerEvent<HTMLDivElement>) => {
    if (held.current.delete(e.pointerId) && held.current.size === 0 && moved.current <= TAP_PX && scene.current) {
      const { left, top, width, height } = e.currentTarget.getBoundingClientRect()
      onPick(scene.current.partAt(((e.clientX - left) / width) * 2 - 1, 1 - ((e.clientY - top) / height) * 2))
    }
  }

  return (
    <div
      ref={box}
      role="img"
      aria-label={label}
      // Up and down still scrolls the page.
      className="absolute inset-0 cursor-grab touch-pan-y active:cursor-grabbing"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={(e) => held.current.delete(e.pointerId)}
    >
      {!ready && children}
    </div>
  )
}
