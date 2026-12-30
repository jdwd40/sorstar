import { useCallback, useEffect, useState } from 'react'
import type { Planet } from '../../types/game'
import { viewChoice } from '../flight/viewChoice'
import { TruckBack } from '../hangar/TruckArt'
import type { Bay, ShipLook } from '../hangar/hulls'
import Modal from '../Modal'
import GateArt from './GateArt'

/** How long each part is on screen. */
const APPROACH_MS = 2200
const TRANSIT_MS = 3300
/** The second half of a double click on the pay button must not skip the whole thing. */
const SETTLE_MS = 500

/**
 * The approach and the crossing. Only a picture: the toll, the day and the
 * arrival are already saved, so closing it, or reloading, loses nothing.
 * Reduced motion and the simple view get the same timing without the movement.
 */
export default function GateTransit({ from, to, look, load, onDone }: { from: Planet; to: Planet; look: ShipLook; load: readonly Bay[]; onDone: () => void }) {
  const [calm] = useState(() => viewChoice() === 'simple' || window.matchMedia('(prefers-reduced-motion: reduce)').matches)
  const [through, setThrough] = useState(false)
  // Held, so a parent's re-render does not restart the clock.
  const [done] = useState(() => onDone)
  const [shownAt] = useState(() => performance.now())
  useEffect(() => {
    const enter = window.setTimeout(() => setThrough(true), APPROACH_MS)
    const leave = window.setTimeout(done, APPROACH_MS + TRANSIT_MS)
    return () => {
      window.clearTimeout(enter)
      window.clearTimeout(leave)
    }
  }, [done])
  const skip = useCallback(() => {
    if (performance.now() - shownAt > SETTLE_MS) done()
  }, [done, shownAt])

  return (
    <Modal onClose={skip} labelledBy="gate-transit-title">
      <div className="relative -m-2 overflow-hidden rounded-lg bg-slate-950 p-4 text-center">
        {!calm && through && <div className="absolute inset-0 warp-field" aria-hidden="true" />}
        <div className="relative mx-auto h-44 w-44">
          <GateArt
            open={through}
            className={`h-full w-full ${calm ? '' : `transition-transform duration-[2200ms] ease-in ${through ? 'scale-125' : 'scale-90'}`}`}
          />
          {/* Drives up to the ring, and away through it. */}
          <TruckBack
            look={look}
            load={load}
            className={`absolute left-1/2 top-1/2 h-16 -translate-x-1/2 -translate-y-1/2 ${
              calm ? '' : `transition-transform duration-[2600ms] ease-in ${through ? 'scale-[0.12]' : 'scale-100'}`
            }`}
          />
        </div>
        <h2 id="gate-transit-title" aria-live="polite" className="relative mt-3 text-xl font-bold text-white">
          {through ? `Crossing to ${to.name}` : `Approaching the ${from.name} gate`}
        </h2>
        <p className="relative text-sm text-slate-300">One day passes. Your tank is untouched.</p>
        <button onClick={skip} className="btn-ghost relative mt-3 min-h-11 px-6">
          Skip
        </button>
      </div>
    </Modal>
  )
}
