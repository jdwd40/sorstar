import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import RoadView from '../RoadView'
import { STAGE_BOX, type FlightViewProps } from '../flightView'
import { journeyEnforcement, journeyPatrols } from '../../../services/patrolService'
import { stationsOn } from '../../../services/stationService'
import { routeConditions } from '../../../flight'
import { blinkAt } from '../blink'
import { crashCones, crashPicture } from '../recoveryScene'
import { yardsNear } from '../yard'
import { rigOf } from '../../hangar/hulls'
import { goneInside } from './bay'
import { CrashLights } from './crashLights'
import { roadShape } from './roadShape'
import { Roadside } from './roadside'
import { RoadHazards, hazardBoards } from './roadHazards'
import { RoadsideScenes } from './roadsideScenes'
import { safetyBoards } from './safetyBoards'
import { HighwayScene } from './scene'
import { Fleet } from './vehicles'
import { SpeedCameras } from './speedCameras'

const TURN: Record<string, [number, number]> = {
  ArrowLeft: [-0.12, 0],
  ArrowRight: [0.12, 0],
  ArrowUp: [0, 0.08],
  ArrowDown: [0, -0.08],
}

/** Far enough round after a collision for the ship not to hide the other one. */
const ASIDE = [0.7, 0.4] as const

/**
 * The 3D view of a flight. Its camera controls stand with the rest of the cab's.
 *
 * Loaded on demand and only ever in flight: everything that imports three.js is
 * behind this file.
 */
export default function HighwayView({ journey, route, look, load, readout, traffic, camera, calm, resets, mirrors, lookBack, besideLeft, besideRight, onFail, onFrame, maxPixelRatio = Infinity }: FlightViewProps) {
  const box = useRef<HTMLDivElement>(null)
  const scene = useRef<HighwayScene | null>(null)
  const drag = useRef<{ x: number; y: number } | null>(null)
  const [ready, setReady] = useState(false)

  const { seed } = journey
  // Flashing lamps stay lit for whoever asked for less movement.
  const still = useRef(calm)
  useEffect(() => {
    still.current = calm
  }, [calm])
  // The newest callbacks, without rebuilding the scene when they change.
  const fail = useRef(onFail)
  const drawn = useRef(onFrame)
  useEffect(() => {
    fail.current = onFail
    drawn.current = onFrame
  }, [onFail, onFrame])

  const aboard = useRef(load)
  useEffect(() => {
    aboard.current = load
    scene.current?.setLoad(load)
  }, [load])

  const sharpest = useRef(maxPixelRatio)
  /** Everything beside the scene itself that has less to show on a slow device. */
  const detail = useRef<((full: boolean) => void) | null>(null)
  const refit = useRef<(() => void) | null>(null)
  useEffect(() => {
    sharpest.current = maxPixelRatio
    detail.current?.(maxPixelRatio === Infinity)
    scene.current?.setDetail(maxPixelRatio === Infinity)
    refit.current?.()
  }, [maxPixelRatio])

  useEffect(() => {
    const holder = box.current
    if (!holder) return
    // A canvas per mount: a context given up on unmount cannot be had again
    // from the same element.
    const canvas = document.createElement('canvas')
    canvas.className = 'absolute inset-0 h-full w-full'
    canvas.setAttribute('aria-hidden', 'true')
    holder.prepend(canvas)

    let frame = 0
    let made: HighwayScene | null = null
    let fleet: Fleet | null = null
    let roadside: Roadside | null = null
    let watching: SpeedCameras | null = null
    let hazards: RoadHazards | null = null
    let beside: RoadsideScenes | null = null
    let crashed: CrashLights | null = null
    // Traffic is a new list each time it moves, which it does even while we are stopped.
    let seen = traffic.current
    let gone = false
    let looked = false
    const giveUp = (reason: unknown) => {
      console.error('[sorstar] 3D view stopped; flying on instruments:', reason)
      cancelAnimationFrame(frame)
      fail.current()
    }
    const lost = () => giveUp('WebGL context lost')
    canvas.addEventListener('webglcontextlost', lost)

    let drawing = false
    const fit = () => {
      made?.resize(holder.clientWidth, holder.clientHeight, Math.min(window.devicePixelRatio, sharpest.current))
      // Resizing wipes the canvas, so fill it again before it is shown.
      if (drawing && readout.current) made?.draw(readout.current, performance.now())
    }
    refit.current = fit
    const watcher = new ResizeObserver(fit)
    const next = (at: number) => {
      frame = requestAnimationFrame(next)
      try {
        if (seen !== traffic.current) {
          seen = traffic.current
          made?.redraw()
        }
        if (readout.current) made?.draw(readout.current, at)
        drawn.current?.(at)
      } catch (err) {
        giveUp(err)
      }
    }
    try {
      made = new HighwayScene(canvas, route, look)
      scene.current = made
      const road = made
      road.setLoad(aboard.current)
      const cars = (fleet = new Fleet(roadShape(route), route.rules === 'keep-left'))
      const stations = stationsOn(route)
      const sides = (roadside = new Roadside(route, journeyPatrols(route, { seed }), stations, road.path))
      const show = (detail.current = (full: boolean) => {
        cars.setDetail(full)
        sides.setDetail(full)
      })
      show(sharpest.current === Infinity)
      made.setDetail(sharpest.current === Infinity)
      made.onStrain = () => show(false)
      // The same conditions the traffic was given: both come from the journey's seed.
      const { events, scenes } = routeConditions(route, seed)
      const ahead = (hazards = new RoadHazards(route, road.path, { events }))
      const scenery = (beside = new RoadsideScenes(route, road.path, { scenes, events }, seed))
      road.traffic.add(scenery.group)
      const lights = (crashed = new CrashLights(route, road.path, rigOf(look).length / 2))
      road.traffic.add(cars.group, sides.group, ahead.group, lights.group)
      const { cameras } = journeyEnforcement(route, { seed })
      const lenses = (watching = new SpeedCameras(route, road.path, cameras))
      road.traffic.add(lenses.group)
      road.nameRoad(safetyBoards(route, { events, cameras, stations }))
      const place = road.place.bind(road)
      road.beforeRender = (eye) => {
        const now = readout.current
        if (!now) return
        const { crash } = now
        if (crash && !looked) {
          // From behind the ship the other one hides everything. The player can still look round.
          looked = true
          road.resetCamera()
          road.turnView(...ASIDE)
          road.clearNames(hazardBoards(route, [crashCones(route, crash).event]).map(({ at }) => at))
        }
        // The flight's clock stands still after a collision; the time since does not.
        const blink = blinkAt(now.elapsedMs + (crash?.ms ?? 0), still.current)
        const picture = crash ? crashPicture(route, crash, traffic.current ?? [], still.current) : null
        const others = picture ? picture.actors.map((actor) => actor.vehicle) : (traffic.current ?? []).filter((v) => !goneInside(route, v))
        cars.update([...others, ...yardsNear(route, now)], eye, place, blink)
        lights.update(now, picture, () => crashCones(route, crash!).event, place, blink)
        sides.update(now, eye, place, still.current)
        ahead.update(now.distance, now.elapsedMs, place, blink)
        // A collision has the shoulder: whatever stood there is gone before its crews arrive.
        scenery.update(now, crash ? [crashCones(route, crash).event] : [], place, blink, still.current)
        lenses.update(now.distance, place)
      }
      fit()
      watcher.observe(holder)
      made.prepare().then(
        () => {
          if (gone) return
          drawing = true
          // A picture first, then away with the road view: no blank between them.
          next(performance.now())
          setReady(true)
        },
        (err: unknown) => {
          if (!gone) giveUp(err)
        },
      )
    } catch (err) {
      giveUp(err)
    }

    return () => {
      gone = true
      setReady(false)
      cancelAnimationFrame(frame)
      watcher.disconnect()
      canvas.removeEventListener('webglcontextlost', lost)
      fleet?.dispose()
      roadside?.dispose()
      watching?.dispose()
      hazards?.dispose()
      beside?.dispose()
      crashed?.dispose()
      detail.current = null
      made?.dispose()
      scene.current = null
      refit.current = null
      canvas.remove()
    }
  }, [route, look, readout, traffic, seed])

  // After the scene is made, and again whenever a setting changes.
  useEffect(() => {
    scene.current?.setCamera(camera)
    if (readout.current?.crash) scene.current?.turnView(...ASIDE)
  }, [camera, route, readout])
  useEffect(() => {
    scene.current?.resetCamera()
  }, [resets])
  useEffect(() => {
    scene.current?.setCalm(calm)
  }, [calm, route])

  useEffect(() => {
    scene.current?.setMirrors(mirrors)
  }, [mirrors, route, look, readout, traffic, seed])
  useEffect(() => {
    scene.current?.lookBack(lookBack)
  }, [lookBack, route, look])
  // After the mirrors, which come up unlit.
  useEffect(() => {
    scene.current?.setBeside(besideLeft, besideRight)
  }, [besideLeft, besideRight, mirrors, camera])

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    drag.current = { x: e.clientX, y: e.clientY }
    e.currentTarget.setPointerCapture(e.pointerId)
  }
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!drag.current) return
    scene.current?.turnView((e.clientX - drag.current.x) * -0.008, (e.clientY - drag.current.y) * 0.005)
    drag.current = { x: e.clientX, y: e.clientY }
  }
  const endDrag = () => {
    drag.current = null
  }
  const onKeyDown = (e: KeyboardEvent) => {
    const turn = TURN[e.key]
    if (!turn) return
    e.preventDefault()
    scene.current?.turnView(...turn)
  }

  return (
    <div
      ref={box}
      tabIndex={0}
      role="img"
      aria-label="View from the cab. Drag or use the arrow keys to look around."
      className={`${STAGE_BOX} cursor-grab touch-pan-y focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-indigo-300 active:cursor-grabbing`}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onKeyDown={onKeyDown}
    >
      {!ready && <RoadView journey={journey} route={route} look={look} load={load} readout={readout} traffic={traffic} />}
    </div>
  )
}
