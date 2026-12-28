import { useEffect, useMemo, useRef } from 'react'
import { PLANET_MAP } from '../../data/gameData'
import { routeConditions, segmentAt } from '../../flight'
import PlanetVisual from '../ui/PlanetVisual'
import type { FlightViewProps } from './flightView'
import { journeyEnforcement, journeyPatrols } from '../../services/patrolService'
import RoadPlan from './RoadPlan'
import RoadTraffic from './RoadTraffic'
import Roadside from './Roadside'

/** Pixels per metre: the lights beside the lane, the worlds, and across the lanes. */
const ROAD_SCALE = 0.9
const WORLD_SCALE = 0.1
const LANE_SCALE = 0.8
/** The gap between guide lights in pixels, and half a lane in metres. */
const LIGHT_GAP = 110
const HALF_LANE = 15
/** How far across the road the ship goes before the picture follows it, in metres, and how closely. Lanes and the port slip stay put. */
const STEADY = 66
const FOLLOW = 1.4
/** On a keep-left road it always follows, most of the way: the lanes there are too many to show at once. */
const KEEP_LEFT_FOLLOW = 0.75

/**
 * The highway from above, drawn in CSS: light enough for any phone, and enough
 * to fly the whole trip on. Everything in it is placed from the distance flown,
 * so the port arrives when the ship does. Decoration: the instruments say it all
 * in words.
 */
export default function RoadView({ journey, route, readout, traffic }: Pick<FlightViewProps, 'journey' | 'route' | 'readout' | 'traffic'>) {
  const lights = useRef<HTMLDivElement>(null)
  const camera = useRef<HTMLDivElement>(null)
  const road = useRef<HTMLDivElement>(null)
  const ship = useRef<HTMLDivElement>(null)
  const flame = useRef<HTMLSpanElement>(null)
  const from = useRef<HTMLDivElement>(null)
  const to = useRef<HTMLDivElement>(null)
  const keepLeft = route.rules === 'keep-left'
  const conditions = useMemo(() => routeConditions(route, journey.seed), [route, journey.seed])

  useEffect(() => {
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    let frame = 0
    const draw = () => {
      frame = requestAnimationFrame(draw)
      const now = readout.current
      if (!now) return
      const centres = segmentAt(route, now.distance).laneCentres
      const half = (centres.length * HALF_LANE + 4) * LANE_SCALE
      if (camera.current) {
        const across = keepLeft ? now.lateral * KEEP_LEFT_FOLLOW : Math.max(0, now.lateral - STEADY) * FOLLOW
        camera.current.style.transform = `translateY(${-across * LANE_SCALE}px)`
      }
      if (road.current) {
        road.current.style.height = `${half * 2}px`
        // The port slip widens the road to one side, so the band is centred on its lanes.
        road.current.style.marginTop = `${((centres[0] + centres[centres.length - 1]) / 2) * LANE_SCALE}px`
      }
      if (lights.current && !still) {
        lights.current.style.backgroundPositionX = `${-((now.distance * ROAD_SCALE) % LIGHT_GAP)}px`
      }
      if (ship.current) ship.current.style.transform = `translate(-50%, calc(-50% + ${now.lateral * LANE_SCALE}px))`
      if (flame.current) flame.current.style.transform = `scaleX(${0.3 + now.speed / 240})`
      if (from.current) from.current.style.transform = `translate(${-now.distance * WORLD_SCALE}px, -50%)`
      if (to.current) to.current.style.transform = `translate(${now.remainingDistance * WORLD_SCALE}px, -50%)`
    }
    draw()
    return () => cancelAnimationFrame(frame)
  }, [route, readout, keepLeft])

  return (
    <div className="absolute inset-0" aria-hidden="true">
      <div className="sector-grid absolute inset-0 opacity-60" />
      <div ref={from} className="absolute left-2 top-1/2">
        <PlanetVisual planet={PLANET_MAP[journey.originPlanetId]} size="xl" />
      </div>
      <div ref={to} className="absolute left-[64%] top-1/2">
        <PlanetVisual planet={PLANET_MAP[journey.destinationPlanetId]} size="xl" />
      </div>
      <div ref={camera} className="absolute inset-0">
        {keepLeft ? (
          <RoadPlan route={route} readout={readout} traffic={traffic} conditions={conditions} layer="under" roadScale={ROAD_SCALE} laneScale={LANE_SCALE} />
        ) : (
          <div ref={road} className="flight-road absolute inset-x-0 top-1/2 -translate-y-1/2">
            <div ref={lights} className="flight-lights absolute inset-0" style={{ backgroundSize: `${LIGHT_GAP}px 100%` }} />
          </div>
        )}
        <Roadside
          route={route}
          patrols={journeyPatrols(route, journey)}
          cameras={journeyEnforcement(route, journey).cameras}
          readout={readout}
          roadScale={ROAD_SCALE}
          laneScale={LANE_SCALE}
        />
        {!keepLeft && <RoadTraffic readout={readout} traffic={traffic} roadScale={ROAD_SCALE} laneScale={LANE_SCALE} />}
        <div ref={ship} className="absolute left-[32%] top-1/2">
          <span ref={flame} className="flight-flame absolute right-full top-1/2 -mt-1 h-2 w-10 origin-right" />
          <svg viewBox="0 0 48 24" className="h-6 w-12 drop-shadow-[0_0_8px_rgba(165,180,252,0.9)]">
            <path d="M2 5h12l8 3h12l12 4-12 4H22l-8 3H2l4-7z" fill="#c7d2fe" stroke="#eef2ff" strokeWidth="1" />
            <path d="M31 10.2 38 12l-7 1.8z" fill="#1e1b4b" />
          </svg>
        </div>
        {keepLeft && (
          <RoadPlan route={route} readout={readout} traffic={traffic} conditions={conditions} layer="over" roadScale={ROAD_SCALE} laneScale={LANE_SCALE} />
        )}
      </div>
    </div>
  )
}
