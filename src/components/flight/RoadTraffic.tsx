import { useEffect, useRef, type RefObject } from 'react'
import type { FlightReadout, TrafficVehicle, VehicleKind } from '../../flight'

/** The most vehicles drawn at once. The rest are further off than the view shows. */
const POOL = 28

/** Hull colour and thickness in pixels for each kind, so a silhouette can be told at a glance. */
const LOOK: Record<VehicleKind, { colour: string; height: number; radius: string }> = {
  bulk: { colour: '#f59e0b', height: 13, radius: '3px' },
  freighter: { colour: '#94a3b8', height: 10, radius: '2px 6px 6px 2px' },
  liner: { colour: '#f8fafc', height: 9, radius: '999px' },
  courier: { colour: '#67e8f9', height: 5, radius: '1px 999px 999px 1px' },
  tug: { colour: '#86efac', height: 7, radius: '3px' },
}

interface RoadTrafficProps {
  readout: RefObject<FlightReadout>
  traffic: RefObject<TrafficVehicle[]>
  /** Pixels per metre along the road and across it, shared with the road view. */
  roadScale: number
  laneScale: number
}

/**
 * Other traffic on the road view: one bar per vehicle, placed from its distance
 * and lane. A fixed pool of elements is reused every frame, so the cost of a
 * frame does not grow with the traffic.
 */
export default function RoadTraffic({ readout, traffic, roadScale, laneScale }: RoadTrafficProps) {
  const layer = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let frame = 0
    const draw = () => {
      frame = requestAnimationFrame(draw)
      const now = readout.current
      const box = layer.current
      if (!now || !box) return
      const width = box.clientWidth
      const shipX = width * 0.32
      const bars = box.children
      let used = 0
      for (const v of traffic.current ?? []) {
        if (used >= POOL) break
        // On a road that crosses this one: drawn with it, above or below.
        if (v.across) continue
        const x = shipX + (v.distance - now.distance) * roadScale
        const half = (v.length * roadScale) / 2
        if (x + half < 0 || x - half > width) continue
        const look = LOOK[v.kind]
        const bar = bars[used++] as HTMLElement
        bar.style.display = 'block'
        bar.style.width = `${half * 2}px`
        bar.style.height = `${look.height}px`
        bar.style.background = look.colour
        bar.style.borderRadius = look.radius
        bar.style.opacity = v.opposing ? '0.45' : '1'
        bar.style.boxShadow = v.braking ? '-6px 0 8px rgba(248,113,113,0.9)' : 'none'
        bar.style.transform = `translate(${x - half}px, ${v.lateral * laneScale - look.height / 2}px)${v.opposing ? ' scaleX(-1)' : ''}`
      }
      for (let i = used; i < POOL; i++) (bars[i] as HTMLElement).style.display = 'none'
    }
    draw()
    return () => cancelAnimationFrame(frame)
  }, [readout, traffic, roadScale, laneScale])

  return (
    <div ref={layer} className="absolute inset-x-0 top-1/2 h-0">
      {Array.from({ length: POOL }, (_, i) => (
        <span key={i} className="absolute left-0 top-0 hidden" />
      ))}
    </div>
  )
}
