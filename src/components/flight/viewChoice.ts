/**
 * Which picture a flight is shown with: the 3D view or the simple road view.
 *
 * The player's own choice always wins and is remembered. Until they make one,
 * a device without graphics acceleration starts on the road view, and one that
 * cannot keep the 3D view moving is put on it. None of this touches the flight,
 * and nothing here may import three.js: it is loaded with the page.
 */
export type ViewChoice = '3d' | 'simple'

const CHOICE_KEY = 'sorstar.view'
/** Set for the browser session once 3D has proved too slow, so the next flight does not try again. */
const SLOW_KEY = 'sorstar.view.slow'

const isChoice = (value: string | null): value is ViewChoice => value === '3d' || value === 'simple'

let chosen: ViewChoice | null = null
let provedSlow = false

function readSaved(): void {
  if (typeof window === 'undefined') return
  const asked = new URLSearchParams(window.location.search).get('view')
  if (isChoice(asked)) chosen = asked
  try {
    if (isChoice(asked)) window.localStorage.setItem(CHOICE_KEY, asked)
    else if (asked === 'auto') window.localStorage.removeItem(CHOICE_KEY)
    else {
      const saved = window.localStorage.getItem(CHOICE_KEY)
      if (isChoice(saved)) chosen = saved
    }
    if (asked === 'auto') window.sessionStorage.removeItem(SLOW_KEY)
    provedSlow = window.sessionStorage.getItem(SLOW_KEY) !== null
  } catch {
    // Storage is blocked: a choice lasts as long as the page does.
  }
}

// Read once, on load, before the router drops the query string.
readSaved()

/** What the player asked for, or null if they have left it to the game. */
export const viewChoice = (): ViewChoice | null => chosen

export function chooseView(choice: ViewChoice): void {
  chosen = choice
  try {
    window.localStorage.setItem(CHOICE_KEY, choice)
  } catch {
    // Kept above for this page.
  }
}

export function rememberSlow(): void {
  provedSlow = true
  try {
    window.sessionStorage.setItem(SLOW_KEY, '1')
  } catch {
    // Kept above for this page.
  }
}

/** Why the road view is showing when the player did not ask for it. */
export type FallbackReason = 'slow' | 'no-gpu' | 'broken'

/** Why a new flight should start on the road view, or null to start in 3D. */
export function startingFallback(): FallbackReason | null {
  if (chosen) return null
  if (provedSlow) return 'slow'
  return hasGpu() ? null : 'no-gpu'
}

/** Names WebGL gives itself when the processor does the drawing. */
const SOFTWARE = /swiftshader|llvmpipe|softpipe|software|basic render/i

/** Whether a WebGL renderer's name is that of a software one. */
export const drawsInSoftware = (renderer: string): boolean => SOFTWARE.test(renderer)

let gpu: boolean | null = null

/**
 * Whether WebGL is there and drawn by a graphics chip. Without one it is drawn
 * on the processor, far too slowly to fly on. Browsers are meant to refuse a
 * context asked for this way then, but some do not, so its name is read too.
 * Asked once, before three.js is fetched.
 */
function hasGpu(): boolean {
  if (gpu !== null) return gpu
  try {
    const context = document
      .createElement('canvas')
      .getContext('webgl2', { failIfMajorPerformanceCaveat: true, powerPreference: 'low-power' })
    const names = context?.getExtension('WEBGL_debug_renderer_info')
    const renderer = context?.getParameter(names ? names.UNMASKED_RENDERER_WEBGL : context.RENDERER)
    gpu = context !== null && !drawsInSoftware(String(renderer))
    context?.getExtension('WEBGL_lose_context')?.loseContext()
  } catch {
    gpu = false
  }
  return gpu
}

/** Not judged: the first pictures after a start are slow on any device. */
const WARM_UP_MS = 3000
/** How long the frames are watched before they are judged, and at least how many. */
const WINDOW_MS = 5000
const WINDOW_FRAMES = 8
/** Under about 17 frames a second. A device held to 30 or 20 by its battery saver passes. */
const SLOW_MS = 60
/** The smaller picture, as a share of the full width and height. */
const SOFTER = 2 / 3
/** Slower than this, the smaller picture could not bring a frame back under `SLOW_MS`. */
const HOPELESS_MS = SLOW_MS / SOFTER ** 2

export type Pace = 'fine' | 'slow' | 'hopeless'

/** The frames seen since the picture started. Replace it whenever the picture stops or changes. */
export interface FrameWatch {
  startedAt: number | null
  lastAt: number
  windowAt: number
  frames: number
  slow: number
  hopeless: number
}

export const newFrameWatch = (): FrameWatch => ({
  startedAt: null,
  lastAt: 0,
  windowAt: 0,
  frames: 0,
  slow: 0,
  hopeless: 0,
})

/**
 * Takes in the time of one more frame. Answers at the end of each window, and
 * null in between. Frames are counted, not timed, so one long stall is a single
 * slow frame among many and only a picture that is mostly slow is called slow.
 */
export function judgeFrame(watch: FrameWatch, at: number): [FrameWatch, Pace | null] {
  if (watch.startedAt === null) return [{ ...newFrameWatch(), startedAt: at, lastAt: at, windowAt: at }, null]
  if (at - watch.startedAt < WARM_UP_MS || watch.windowAt === watch.startedAt) {
    // The window opens on the first frame after the warm-up.
    const over = at - watch.startedAt >= WARM_UP_MS
    return [{ ...watch, lastAt: at, windowAt: over ? at : watch.windowAt }, null]
  }
  const gap = at - watch.lastAt
  const seen: FrameWatch = {
    ...watch,
    lastAt: at,
    frames: watch.frames + 1,
    slow: watch.slow + (gap > SLOW_MS ? 1 : 0),
    hopeless: watch.hopeless + (gap > HOPELESS_MS ? 1 : 0),
  }
  if (at - seen.windowAt < WINDOW_MS || seen.frames < WINDOW_FRAMES) return [seen, null]
  const most = seen.frames / 2
  const pace = seen.hopeless > most ? 'hopeless' : seen.slow > most ? 'slow' : 'fine'
  return [{ ...seen, windowAt: at, frames: 0, slow: 0, hopeless: 0 }, pace]
}

/**
 * What to do about it. The picture gets smaller once, if that could help, and
 * then the road view takes over; a player who asked for 3D is never taken off it.
 */
export function paceAction(
  pace: Pace,
  { softened, asked }: { softened: boolean; asked: boolean },
): 'keep' | 'soften' | 'fall-back' {
  if (pace === 'fine') return 'keep'
  if (!softened && (asked || pace === 'slow')) return 'soften'
  return asked ? 'keep' : 'fall-back'
}

/** The pixel ratio to step down to, from the 1.5 the 3D view stops at. */
export const softerPixelRatio = (deviceRatio: number): number => Math.min(deviceRatio, 1.5) * SOFTER

/** Slower than about 27 frames a second is a strain. A screen or a battery saver that stops at 30 is not. */
const STRAIN_MS = 37
/** It takes this many frames in a row, mostly slow, and the first pictures after a start are not counted. */
const STRAIN_FRAMES = 90

/** Frames seen by the 3D view itself, which sheds its costly extras well before it is too slow to fly on. */
export interface Strain {
  startedAt: number | null
  lastAt: number
  frames: number
  slow: number
}

export const newStrain = (): Strain => ({ startedAt: null, lastAt: 0, frames: 0, slow: 0 })

/**
 * Takes in the time of one more frame, and is true once the view is under
 * strain. The visible picture is never made smaller for it: see `paceAction`
 * for what comes next if this was not enough. A gap of a second or more is a
 * hidden tab or a stall, not a frame.
 */
export function strained(seen: Strain, at: number): boolean {
  const gap = at - seen.lastAt
  seen.lastAt = at
  if (seen.startedAt === null) seen.startedAt = at
  if (at - seen.startedAt < WARM_UP_MS || gap <= 0 || gap >= 1000) return false
  seen.frames++
  if (gap > STRAIN_MS) seen.slow++
  // A slow device draws fewer frames, and is not kept waiting for all of them.
  if (seen.frames < STRAIN_FRAMES && !(seen.frames >= 24 && seen.slow === seen.frames)) return false
  const hard = seen.slow > seen.frames * 0.6
  seen.frames = seen.slow = 0
  return hard
}
