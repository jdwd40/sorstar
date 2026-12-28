import { useEffect, useRef, type RefObject } from 'react'
import { BERTH_OFFSET, SHOULDER_OFFSET, laneCentre, type FlightReadout, type FlightRoute, type Camera, type Patrol } from '../../flight'
import { stationsOn } from '../../services/stationService'
import CameraMarks from './CameraMarks'
import { approachSigns } from './yard'

interface RoadsideProps {
  route: FlightRoute
  patrols: readonly Patrol[]
  cameras: readonly Camera[]
  readout: RefObject<FlightReadout>
  /** Pixels per metre along the road and across it, shared with the road view. */
  roadScale: number
  laneScale: number
}

/** All in metres outside the slow lane. Where a stop's sign stands, and its deck: just past the berth a ship rests in. */
const SIGN_OFFSET = 32
const DECK_OFFSET = BERTH_OFFSET + 34
/** Half the widest thing here, in pixels, with room to spare. */
const REACH = 160

/** A patrol sits further out than the shoulder it stops ships on, and its escort just behind them. */
const POST_OFFSET = SHOULDER_OFFSET + 16
const ESCORT_BEHIND = 70

const Cruiser = () => (
  <svg viewBox="0 0 36 16" className="block h-4 w-9">
    <path d="M1 3h10l5 2h9l10 3-10 3h-9l-5 2H1l3-5z" fill="#f8fafc" stroke="#0ea5e9" strokeWidth="1.5" />
    <circle className="animate-pulse motion-reduce:animate-none" cx="14" cy="6" r="2" fill="#ef4444" />
    <circle className="animate-pulse motion-reduce:animate-none" cx="14" cy="10" r="2" fill="#3b82f6" />
  </svg>
)

/** An orbital stop: a landing deck with a tank farm for the depot and a hangar for the garage. */
const Orbital = () => (
  <svg viewBox="0 0 200 60" className="block h-[60px] w-[200px]">
    <rect x="10" y="8" width="180" height="10" rx="3" fill="#334155" stroke="#6ee7b7" strokeWidth="1.5" />
    <path d="M40 18v14M100 18v14M160 18v14" stroke="#64748b" strokeWidth="4" />
    <circle cx="32" cy="40" r="12" fill="#fcd34d" stroke="#fef3c7" strokeWidth="1.5" />
    <circle cx="60" cy="40" r="12" fill="#fcd34d" stroke="#fef3c7" strokeWidth="1.5" />
    <path d="M120 54V36l24-10 24 10v18z" fill="#64748b" stroke="#e2e8f0" strokeWidth="1.5" />
    <path d="M132 54V42h24v12z" fill="#0f172a" />
    <path d="M20 13h8M50 13h8M80 13h8M110 13h8M140 13h8M170 13h8" stroke="#6ee7b7" strokeWidth="2" />
  </svg>
)

/**
 * Patrol ships, speed signs and service stops on the road view, placed from the
 * same route and patrols the rules use. Decoration: the instruments say all of it in words.
 */
export default function Roadside({ route, patrols, cameras, readout, roadScale, laneScale }: RoadsideProps) {
  const layer = useRef<HTMLDivElement>(null)
  const escort = useRef<HTMLSpanElement>(null)
  const { road } = route
  const beside = (offset: number) => laneCentre(road, road.slow) + offset * road.outward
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
        const seen = x > -REACH && x < width + REACH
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
          data-lateral={road.outward < 0 ? beside(74) : -80}
          className="num invisible absolute left-0 top-0 rounded-full border-2 border-rose-500 bg-white px-1.5 text-[11px] font-bold text-slate-950"
        >
          {sign.kind === 'limit' && sign.speedLimit}
        </span>
      ))}
      {/* A keep-left road's stops are drawn with it: only their boards are here. */}
      {route.rules === 'keep-left' &&
        stationsOn(route).flatMap((station) =>
          approachSigns(route, station).map(({ distance, name, away, price }) => (
            <span
              key={distance}
              data-at={distance}
              data-lateral={beside(SIGN_OFFSET)}
              className="invisible absolute left-0 top-0 whitespace-nowrap rounded border border-emerald-200 bg-emerald-800 px-2 py-0.5 text-center text-[11px] font-bold leading-tight text-white"
            >
              {name} <span className="num">{away}</span>
              {price && <span className="num block text-amber-200">Fuel {price}</span>}
            </span>
          )),
        )}
      {route.rules !== 'keep-left' && stationsOn(route).flatMap((station) => [
        <span
          key={`${station.exitId}-sign`}
          data-at={station.exit.signDistance}
          data-lateral={beside(SIGN_OFFSET)}
          className="invisible absolute left-0 top-0 whitespace-nowrap rounded border border-emerald-200 bg-emerald-800 px-1.5 py-0.5 text-[11px] font-bold leading-tight text-white"
        >
          {station.name}
        </span>,
        <span
          key={station.exitId}
          data-at={station.berthDistance}
          data-lateral={beside(DECK_OFFSET)}
          className="invisible absolute left-0 top-0"
        >
          <Orbital />
        </span>,
      ])}
      <CameraMarks route={route} cameras={cameras} laneScale={laneScale} />
      {patrols.map((patrol) => (
        <span
          key={patrol.id}
          data-at={patrol.distance}
          data-lateral={beside(POST_OFFSET)}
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
