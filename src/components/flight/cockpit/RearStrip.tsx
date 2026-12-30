import { useEffect, useState, type RefObject } from 'react'
import type { FlightReadout, FlightRoute, TrafficVehicle } from '../../../flight'
import { SOON_S, laneName, laneTag, rearLanes, type RearLane } from './rear'

interface RearStripProps {
  route: FlightRoute
  readout: RefObject<FlightReadout>
  traffic: RefObject<TrafficVehicle[]>
  /** With the mirrors up it is only there for a screen reader. */
  shown: boolean
  /** Leaves the corner free for the button that brings 3D back. */
  beside3d: boolean
  /** The pilot has the wheel, and has to know who is coming. */
  manual: boolean
}

const EVERY_MS = 250

const metres = (gap: number) => (gap < 100 ? Math.ceil(gap / 10) * 10 : Math.ceil(gap / 50) * 50)

function told({ over, gap, gaining }: RearLane): [figure: string, change: string, said: string] {
  if (gap === null) return ['Clear', '', 'clear']
  if (gap === 0 && over !== 0) return ['Beside you', '', 'someone beside you']
  const rate = Math.round(Math.abs(gaining) / 5) * 5
  const far = `${metres(gap)} m`
  if (rate === 0) return [far, 'same speed', `${far} behind, same speed`]
  return gaining > 0 ? [far, `▲ ${rate} m/s`, `${far} behind, gaining ${rate} metres a second`] : [far, `▼ ${rate} m/s`, `${far} behind, falling back`]
}

/** What is behind in each lane and how fast it is gaining, in words: the mirrors of a view without any. */
export default function RearStrip({ route, readout, traffic, shown, beside3d, manual }: RearStripProps) {
  const [lanes, setLanes] = useState<RearLane[]>([])
  useEffect(() => {
    const read = () => {
      if (readout.current) setLanes(rearLanes(route, readout.current, traffic.current ?? []))
    }
    read()
    const timer = window.setInterval(read, EVERY_MS)
    return () => window.clearInterval(timer)
  }, [route, readout, traffic])

  // Said once for each side, as it comes near enough to matter.
  const coming = lanes.filter(({ over, seconds }) => Math.abs(over) === 1 && seconds < SOON_S).map(({ over }) => (over < 0 ? 'left' : 'right'))
  return (
    <>
      <ul
        aria-label="Behind you"
        className={shown ? `${beside3d ? 'left-28' : 'left-2'} rear-strip num absolute right-2 top-2 z-10 flex gap-1 text-center text-xs leading-tight` : 'sr-only'}
      >
        {lanes.map((lane) => {
          const [figure, change, said] = told(lane)
          const soon = lane.seconds < SOON_S
          return (
            <li
              key={lane.over}
              className={`min-w-0 flex-1 rounded-md border px-1 py-0.5 ${
                soon && lane.over !== 0 ? 'border-amber-300 bg-amber-950/90 text-amber-100' : 'border-slate-600 bg-slate-950/85 text-slate-100'
              }`}
            >
              <span className={lane.over === 0 ? 'font-bold' : ''}><span aria-hidden="true">{laneTag(lane.over)}</span></span>
              <span className="sr-only">{laneName(lane.over)}: {said}</span>
              <span aria-hidden="true" className="block font-semibold">{figure}</span>
              <span aria-hidden="true" className="block min-h-[1.25em]">{change}</span>
            </li>
          )
        })}
      </ul>
      <p role="status" className="sr-only">
        {manual && coming.length > 0 ? `Someone coming up on your ${coming.join(' and ')}.` : ''}
      </p>
    </>
  )
}
