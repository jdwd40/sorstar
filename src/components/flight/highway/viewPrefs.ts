import type { CameraMode } from './scene'

/** How the player likes to watch, kept in this browser. */
export interface ViewPrefs {
  /** From the driver's seat until they choose otherwise. */
  camera: CameraMode
  /** Reduced motion: their choice, or null to follow the device. */
  calm: boolean | null
}

const KEY = 'sorstar.flightview'

export function readViewPrefs(): ViewPrefs {
  try {
    const saved = JSON.parse(window.localStorage.getItem(KEY) ?? '{}') as Partial<ViewPrefs> | null
    return {
      camera: saved?.camera === 'chase' ? 'chase' : 'forward',
      calm: typeof saved?.calm === 'boolean' ? saved.calm : null,
    }
  } catch {
    return { camera: 'forward', calm: null }
  }
}

export function writeViewPrefs(prefs: ViewPrefs): void {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(prefs))
  } catch {
    // Only a preference: it lasts as long as the page does.
  }
}
