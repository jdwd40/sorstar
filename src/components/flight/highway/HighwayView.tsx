import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import RoadView from '../RoadView'
import { STAGE_BOX, type FlightViewProps } from '../flightView'
import { journeyEnforcement, journeyPatrols } from '../../../services/patrolService'
import { stationsOn } from '../../../services/stationService'
import { routeConditions } from '../../../flight'
import { blinkAt } from '../blink'
import { crashCones, crashPicture } from '../recoveryScene'
import { yardsNear } from '../yard'
import { CrashLights } from './crashLights'
import { roadShape } from './roadShape'
import { Roadside } from './roadside'
import { RoadHazards } from './roadHazards'
import { HighwayScene, type CameraMode } from './scene'
import { Fleet } from './vehicles'
import { SpeedCameras } from './speedCameras'
import { readViewPrefs, writeViewPrefs, type ViewPrefs } from './viewPrefs'

const TURN: Record<string, [number, number]> = {
  ArrowLeft: [-0.12, 0],
  ArrowRight: [0.12, 0],
  ArrowUp: [0, 0.08],
  ArrowDown: [0, -0.08],
}

const deviceCalm = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

/**
 * The 3D view of a flight, with its camera controls under it.
 *
 * Loaded on demand and only ever in flight: everything that imports three.js is
 * behind this file.
 */
export default function HighwayView({ journey, route, look, readout, traffic, onFail, onFrame, maxPixelRatio = Infinity }: FlightViewProps) {
  const box = useRef<HTMLDivElement>(null)
  const scene = useRef<HighwayScene | null>(null)
  const drag = useRef<{ x: number; y: number } | null>(null)
  const [prefs, setPrefs] = useState(readViewPrefs)
  const [ready, setReady] = useState(false)
  const calm = prefs.calm ?? deviceCalm()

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

  const sharpest = useRef(maxPixelRatio)
  const others = useRef<Fleet | null>(null)
  const refit = useRef<(() => void) | null>(null)
  useEffect(() => {
    sharpest.current = maxPixelRatio
    others.current?.setDetail(maxPixelRatio === Infinity)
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
      const cars = (fleet = new Fleet(roadShape(route), route.rules === 'keep-left'))
      cars.setDetail(sharpest.current === Infinity)
      others.current = cars
      made.setDetail(sharpest.current === Infinity)
      made.onStrain = () => cars.setDetail(false)
      const sides = (roadside = new Roadside(route, journeyPatrols(route, { seed }), stationsOn(route), road.path))
      // The same conditions the traffic was given: both come from the journey's seed.
      const ahead = (hazards = new RoadHazards(route, road.path, routeConditions(route, seed)))
      const lights = (crashed = new CrashLights(route, road.path))
      road.traffic.add(cars.group, sides.group, ahead.group, lights.group)
      const lenses = (watching = new SpeedCameras(route, road.path, journeyEnforcement(route, { seed }).cameras))
      road.traffic.add(lenses.group)
      const place = road.place.bind(road)
      road.beforeRender = (camera) => {
        const now = readout.current
        if (!now) return
        const { crash } = now
        if (crash && !looked) {
          // From behind the ship the other one hides everything. The player can still look round.
          looked = true
          road.resetCamera()
          road.turnView(0.7, 0.4)
        }
        // The flight's clock stands still after a collision; the time since does not.
        const blink = blinkAt(now.elapsedMs + (crash?.ms ?? 0), still.current)
        const picture = crash ? crashPicture(route, crash, traffic.current ?? [], still.current) : null
        const others = picture ? picture.actors.map((actor) => actor.vehicle) : (traffic.current ?? [])
        cars.update([...others, ...yardsNear(route, now)], camera, place, blink)
        lights.update(now, picture, () => crashCones(route, crash!).event, place, blink)
        sides.update(now, camera, place, still.current)
        ahead.update(now.distance, now.elapsedMs, place, blink)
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
      crashed?.dispose()
      others.current = null
      made?.dispose()
      scene.current = null
      refit.current = null
      canvas.remove()
    }
  }, [route, look, readout, traffic, seed])

  // After the scene is made, and again whenever a setting changes.
  useEffect(() => {
    scene.current?.setCamera(prefs.camera)
  }, [prefs.camera, route])
  useEffect(() => {
    scene.current?.setCalm(calm)
  }, [calm, route])

  const change = (next: Partial<ViewPrefs>) => {
    const all = { ...prefs, ...next }
    setPrefs(all)
    writeViewPrefs(all)
  }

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

  const cameraButton = (mode: CameraMode, label: string) => (
    <button
      onClick={() => change({ camera: mode })}
      aria-pressed={prefs.camera === mode}
      className={`min-h-11 flex-1 rounded-lg px-2 text-xs font-semibold ${
        prefs.camera === mode ? 'bg-indigo-500/40 text-white' : 'bg-slate-800/70 text-slate-200 hover:bg-slate-700/70'
      }`}
    >
      {label}
    </button>
  )

  return (
    <div className="space-y-2">
      <div
        ref={box}
        tabIndex={0}
        role="img"
        aria-label="View from the ship. Drag or use the arrow keys to look around."
        className={`${STAGE_BOX} cursor-grab touch-pan-y focus-visible:ring-2 focus-visible:ring-indigo-300 active:cursor-grabbing`}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onKeyDown={onKeyDown}
      >
        {!ready && <RoadView journey={journey} route={route} readout={readout} traffic={traffic} />}
      </div>
      {/* The room on the right is for FlightStage's Simple view button. */}
      <div className="flex gap-1.5 pr-16 [&>button]:px-1" role="group" aria-label="View">
        {cameraButton('chase', 'Chase')}
        {cameraButton('forward', 'Forward')}
        <button
          onClick={() => scene.current?.resetCamera()}
          className="min-h-11 flex-1 rounded-lg bg-slate-800/70 px-2 text-xs font-semibold text-slate-200 hover:bg-slate-700/70"
        >
          Reset view
        </button>
        <button
          onClick={() => change({ calm: !calm })}
          aria-pressed={calm}
          className={`min-h-11 flex-1 rounded-lg px-2 text-xs font-semibold ${
            calm ? 'bg-indigo-500/40 text-white' : 'bg-slate-800/70 text-slate-200 hover:bg-slate-700/70'
          }`}
        >
          Less motion
        </button>
      </div>
    </div>
  )
}
