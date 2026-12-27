import { useEffect, useRef, type RefObject } from 'react'
import { SHOULDER_OFFSET, type FlightReadout, type FlightRoute, type Patrol } from '../../flight'

interface RoadPatrolsProps {
  route: FlightRoute
  patrols: readonly Patrol[]
  readout: RefObject<FlightReadout>
  /** Pixels per metre along the road and across it, shared with the road view. */
  roadScale: number
  laneScale: number
}

/** A patrol sits further out than the shoulder it stops ships on, and its escort just behind them. */
const POST_LATERAL = 30 + SHOULDER_OFFSET + 16
const ESCORT_BEHIND = 70

const Cruiser = () => (
  <svg viewBox="0 0 36 16" className="block h-4 w-9">
    <path d="M1 3h10l5 2h9l10 3-10 3h-9l-5 2H1l3-5z" fill="#f8fafc" stroke="#0ea5e9" strokeWidth="1.5" />
    <circle className="animate-pulse motion-reduce:animate-none" cx="14" cy="6" r="2" fill="#ef4444" />
    <circle className="animate-pulse motion-reduce:animate-none" cx="14" cy="10" r="2" fill="#3b82f6" />
  </svg>
)

/**
 * Patrol ships and speed signs on the road view, placed from the same route and
 * patrols the rules use. Decoration: the instruments say all of it in words.
 */
export default function RoadPatrols({ route, patrols, readout, roadScale, laneScale }: RoadPatrolsProps) {
  const layer = useRef<HTMLDivElement>(null)
  const escort = useRef<HTMLSpanElement>(null)
  const limits = route.signs.filter((sign) => sign.kind === 'limit')

  useEffect(() => {
    let frame = 0
    const draw = () => {
      frame = requestAnimationFrame(draw)
      const now = readout.current
      const box = layer.current
      if (!now || !box) return
      const width = box.clientWidth
      const put = (el: HTMLElement, distance: number, lateral: number) => {
        const x = width * 0.32 + (distance - now.distance) * roadScale
        const seen = x > -80 && x < width + 80
        el.style.visibility = seen ? 'visible' : 'hidden'
        if (seen) el.style.transform = `translate(${x}px, ${lateral * laneScale}px) translate(-50%, -50%)`
      }
      for (const el of box.querySelectorAll<HTMLElement>('[data-at]')) {
        put(el, Number(el.dataset.at), Number(el.dataset.lateral))
      }
      const stage = now.roadside?.owner === 'patrol' ? now.roadside.stage : null
      const escorting = stage !== null && stage !== 'settling' && stage !== 'merging'
      if (escort.current) {
        if (escorting) put(escort.current, now.distance - ESCORT_BEHIND, now.lateral)
        else escort.current.style.visibility = 'hidden'
      }
    }
    draw()
    return () => cancelAnimationFrame(frame)
  }, [readout, roadScale, laneScale])

  return (
    <div ref={layer} className="absolute inset-x-0 top-1/2 h-0">
      {limits.map((sign) => (
        <span
          key={sign.distance}
          data-at={sign.distance}
          data-lateral={-80}
          className="num invisible absolute left-0 top-0 rounded-full border-2 border-rose-500 bg-white px-1.5 text-[11px] font-bold text-slate-950"
        >
          {sign.kind === 'limit' && sign.speedLimit}
        </span>
      ))}
      {patrols.map((patrol) => (
        <span
          key={patrol.id}
          data-at={patrol.distance}
          data-lateral={POST_LATERAL}
          className="invisible absolute left-0 top-0"
        >
          <Cruiser />
        </span>
      ))}
      <span ref={escort} className="invisible absolute left-0 top-0">
        <Cruiser />
      </span>
    </div>
  )
}
