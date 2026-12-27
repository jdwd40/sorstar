import { useEffect, type RefObject } from 'react'
import type { FlightReadout } from '../../flight'
import { audioContext } from '../../utils/sound'
import { passingShips, type RoadVehicle } from '../../utils/soundEngine'
import { stopEngine, syncEngine } from '../../utils/soundEngineControl'

/** Often enough to follow a passing ship; the engine smooths between. */
const SYNC_MS = 100

/**
 * Plays the engine for as long as the caller is mounted, the flight is running
 * and the page can be seen. `traffic` is the vehicles on the road, if there are
 * any; only the near ones are heard.
 */
export function useEngineSound(
  paused: boolean,
  readout: RefObject<FlightReadout>,
  traffic?: RefObject<readonly RoadVehicle[]>,
): void {
  useEffect(() => {
    // Browsers allow sound only after the player has touched the page.
    let allowed = navigator.userActivation?.hasBeenActive ?? false
    const sync = () => {
      if (paused || document.hidden || !allowed || !readout.current) return stopEngine()
      syncEngine(readout.current, passingShips(traffic?.current ?? [], readout.current))
    }
    const gesture = () => {
      allowed = true
      // Inside the gesture, so a suspended context is allowed to start.
      audioContext()
    }
    window.addEventListener('pointerdown', gesture)
    window.addEventListener('keydown', gesture)
    document.addEventListener('visibilitychange', sync)
    const timer = window.setInterval(sync, SYNC_MS)
    sync()
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('pointerdown', gesture)
      window.removeEventListener('keydown', gesture)
      document.removeEventListener('visibilitychange', sync)
      stopEngine()
    }
  }, [paused, readout, traffic])
}
