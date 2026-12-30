import type { CameraMode } from './scene'

/** How the mirrors are drawn. Off, or without 3D, a plain strip says what is behind. */
export type MirrorQuality = 'full' | 'low' | 'off'
export const MIRROR_QUALITIES: readonly MirrorQuality[] = ['full', 'low', 'off']

/** How the player likes to watch, kept in this browser. */
export interface ViewPrefs {
  /** From the driver's seat until they choose otherwise. */
  camera: CameraMode
  /** Reduced motion: their choice, or null to follow the device. */
  calm: boolean | null
  mirrors: MirrorQuality
}

const KEY = 'sorstar.flightview'

export function readViewPrefs(): ViewPrefs {
  try {
    const saved = JSON.parse(window.localStorage.getItem(KEY) ?? '{}') as Partial<ViewPrefs> | null
    return {
      camera: saved?.camera === 'chase' ? 'chase' : 'forward',
      calm: typeof saved?.calm === 'boolean' ? saved.calm : null,
      mirrors: MIRROR_QUALITIES.find((each) => each === saved?.mirrors) ?? 'full',
    }
  } catch {
    return { camera: 'forward', calm: null, mirrors: 'full' }
  }
}

export function writeViewPrefs(prefs: ViewPrefs): void {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(prefs))
  } catch {
    // Only a preference: it lasts as long as the page does.
  }
}
