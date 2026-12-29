import type { PlanetStyle } from '../../ui/planetStyle'
import { judgeFrame, newFrameWatch, paceAction } from '../../flight/viewChoice'
import { OrbitScene } from './orbitScene'
import type { OrbitWorld } from './world'

export interface OrbitViewer {
  /** Radians round and up. */
  turn(yaw: number, pitch: number): void
  reset(): void
  /** Runs or stops the clock. A player who has `asked` for motion is not stopped for being slow. */
  setMoving(moving: boolean, asked: boolean): void
  close(): void
}

interface Events {
  /** The first picture is up. */
  onReady(): void
  /** The clock was stopped because this device cannot keep up. The picture can still be turned. */
  onSlow(): void
  /** It has stopped for good. */
  onStop(reason: unknown): void
}

/** Shortest time between frames, a little early for screens that do not tick evenly: about 60 a second on a desktop, 30 on a phone. */
const FRAME_MS = { full: 13, low: 31 } as const

/** This device could not keep up earlier in the visit, so it is not asked to again. */
let struggled = false
/** Only one overview is ever drawn. A second one takes over from the first. */
let current: ((reason: string) => void) | null = null

const detailHere = () => (struggled || window.matchMedia('(pointer: coarse)').matches ? 'low' : 'full')

// A canvas per scene: a context that was given up cannot be had again from the same element.
const newCanvas = () => {
  const canvas = document.createElement('canvas')
  canvas.className = 'absolute inset-0 h-full w-full'
  canvas.setAttribute('aria-hidden', 'true')
  return canvas
}

/** A world made ready before anyone has asked to see it. */
interface Waiting {
  world: OrbitWorld
  canvas: HTMLCanvasElement
  scene: OrbitScene
  ready: Promise<void>
}
let waiting: Waiting | null = null

/**
 * Builds a world out of sight, for the next `openViewer` that wants it. What
 * comes back throws it away again, if nobody has taken it by then.
 */
export function warmUp(world: OrbitWorld, style: PlanetStyle): () => void {
  if (struggled || current || waiting) return () => {}
  const canvas = newCanvas()
  const scene = new OrbitScene(canvas, world, style, detailHere())
  // Drawn once, small, so that everything is on the graphics chip.
  const ready = scene.prepare().then(() => {
    if (waiting === mine) scene.draw()
  })
  const mine: Waiting = { world, canvas, scene, ready }
  waiting = mine
  const discard = () => {
    if (waiting !== mine) return
    waiting = null
    scene.dispose()
  }
  canvas.addEventListener('webglcontextlost', discard)
  // Whoever opens it is told; until then the portrait would do.
  ready.catch(() => {})
  return discard
}

/**
 * Draws a world into `holder` until it is closed. It makes no frames while it
 * is hidden or scrolled away, nor while nothing is moving.
 */
export function openViewer(holder: HTMLElement, world: OrbitWorld, style: PlanetStyle, events: Events): OrbitViewer {
  current?.('another planet view was opened')

  const made = waiting?.world === world ? waiting : null
  if (made) waiting = null
  const canvas = made?.canvas ?? newCanvas()
  holder.prepend(canvas)

  const detail = detailHere()
  let scene: OrbitScene | null = null
  let frame = 0
  let started = false
  let closed = false
  let onScreen = true
  let stale = true
  let moving = false
  let asked = false
  let softened = false
  let clock = world.stillAt
  let last = 0
  let watch = newFrameWatch()

  const close = () => {
    if (closed) return
    closed = true
    cancelAnimationFrame(frame)
    sight.disconnect()
    fit.disconnect()
    document.removeEventListener('visibilitychange', seenAgain)
    canvas.removeEventListener('webglcontextlost', lost)
    scene?.dispose()
    scene = null
    canvas.remove()
    if (current === stop) current = null
  }
  const stop = (reason: unknown) => {
    if (closed) return
    close()
    events.onStop(reason)
  }
  const lost = () => stop('WebGL context lost')

  /** Asks for a frame, if there is anyone to see it. */
  const wake = () => {
    if (started && !closed && !frame && onScreen && !document.hidden) frame = requestAnimationFrame(next)
  }
  const redraw = () => {
    stale = true
    wake()
  }
  /** Resizing wipes the canvas: fill it again before it is shown. */
  const refit = () => {
    if (!scene) return
    scene.resize(holder.clientWidth, holder.clientHeight)
    try {
      if (started) scene.draw()
    } catch (err) {
      stop(err)
    }
  }
  const soften = () => {
    softened = true
    scene?.soften()
    refit()
  }
  const next = (at: number) => {
    frame = 0
    if (!scene) return
    const gap = at - last
    if (gap < FRAME_MS[detail]) return wake()
    last = at
    try {
      const seconds = Math.min(gap, 100) / 1000
      if (moving) {
        clock += seconds
        scene.pose(clock)
      }
      stale = scene.glide(moving ? seconds : 1)
      scene.draw()
    } catch (err) {
      return stop(err)
    }
    if (moving) judge(at)
    if (moving || stale) wake()
  }
  /** The picture gets coarser once, and then the clock stops. */
  const judge = (at: number) => {
    const [seen, pace] = judgeFrame(watch, at)
    watch = seen
    const act = pace && paceAction(pace, { softened, asked })
    if (act === 'soften') {
      soften()
      watch = newFrameWatch()
    } else if (act === 'fall-back') {
      struggled = true
      moving = false
      events.onSlow()
    }
  }
  /** Coming back into sight, or going out of it. */
  const seenAgain = () => {
    watch = newFrameWatch()
    last = performance.now()
    if (!onScreen || document.hidden) {
      cancelAnimationFrame(frame)
      frame = 0
    } else redraw()
  }
  const sight = new IntersectionObserver((entries) => {
    onScreen = entries[entries.length - 1].isIntersecting
    seenAgain()
  })
  const fit = new ResizeObserver(refit)

  const begin = async () => {
    scene = made?.scene ?? new OrbitScene(canvas, world, style, detail)
    if (struggled) soften()
    else refit()
    await (made?.ready ?? scene.prepare())
    if (closed) return
    scene.draw()
    started = true
    last = performance.now()
    sight.observe(holder)
    fit.observe(holder)
    events.onReady()
    if (struggled && moving && !asked) {
      moving = false
      events.onSlow()
    }
    wake()
  }
  current = stop
  canvas.addEventListener('webglcontextlost', lost)
  document.addEventListener('visibilitychange', seenAgain)
  begin().catch(stop)

  return {
    turn(yaw, pitch) {
      scene?.turn(yaw, pitch)
      redraw()
    },
    reset() {
      scene?.reset()
      redraw()
    },
    setMoving(on, wanted) {
      asked = wanted
      if (on === moving) return
      moving = on
      watch = newFrameWatch()
      last = performance.now()
      redraw()
    },
    close,
  }
}
