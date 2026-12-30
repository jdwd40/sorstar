import { useEffect, useRef, type RefObject } from 'react'
import {
  eventsNow,
  type FlightReadout,
  type FlightRoute,
  type RoadCrossing,
  type RoadEvent,
  type RoadSign,
  type RouteConditions,
  type TrafficVehicle,
} from '../../flight'
import { PLANET_MAP } from '../../data/gameData'
import { blinkAt } from './blink'
import { hazardLights, crashCones, crashPicture, type CrashPicture } from './recoveryScene'
import { boardsOf, conesOf, type Cone, type HazardBoard } from './hazards'
import { arrowsOn } from './highway/roadMarks'
import { SHOULDER_WIDTH, roadShape, type RoadShape } from './highway/roadShape'
import { stationsOn } from '../../services/stationService'
import { drawVehicle, drawYard, type PlanView } from './vehiclePlan'
import { yardsNear } from './yard'

interface RoadPlanProps {
  route: FlightRoute
  readout: RefObject<FlightReadout>
  traffic: RefObject<TrafficVehicle[]>
  conditions: Pick<RouteConditions, 'events'>
  /** `under` is the road, everyone on it and anything beneath it. `over` is what passes above the ship. */
  layer: 'under' | 'over'
  /** Pixels per metre along the road and across it, shared with the road view. */
  roadScale: number
  laneScale: number
  /** Half the length of the player's truck as this view draws it, in pixels. */
  half: number
}

/** Where the ship is across the view, as a share of its width. */
const SHIP_AT = 0.32
/** Pixels between points along an edge. */
const STEP = 12
const DASH = 40
const EDGE: Record<string, string> = { frontier: '#c08a3e', trunk: '#67e8f9', narrowing: '#fbbf24', tunnel: '#fde68a' }

/** Everything one frame needs: where things are, and what shape the road is. */
interface Frame extends PlanView {
  g: CanvasRenderingContext2D
  width: number
  height: number
  from: number
  to: number
  x(distance: number): number
  y(lateral: number): number
  shape: RoadShape
}

/**
 * A keep-left road from above, on a canvas: its lanes as they come and go, the
 * road the other way, tunnels, crossings and the boards over it. The same
 * sections, arrows and signs as the 3D view, so the two never disagree.
 */
export default function RoadPlan({ route, readout, traffic, conditions, layer, roadScale, laneScale, half }: RoadPlanProps) {
  const canvas = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const shape = roadShape(route)
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const stations = stationsOn(route)
    const hazards = conditions.events.map((event) => ({ event, cones: conesOf(route, event), boards: boardsOf(route, event) }))
    let coned: ReturnType<typeof crashCones> | null = null
    let frame = 0
    const draw = () => {
      frame = requestAnimationFrame(draw)
      const now = readout.current
      const el = canvas.current
      const g = el?.getContext('2d')
      if (!now || !el || !g) return
      const { clientWidth: width, clientHeight: height } = el
      const ratio = Math.min(2, window.devicePixelRatio || 1)
      if (el.width !== Math.round(width * ratio) || el.height !== Math.round(height * ratio)) {
        el.width = Math.round(width * ratio)
        el.height = Math.round(height * ratio)
      }
      g.setTransform(ratio, 0, 0, ratio, 0, 0)
      g.clearRect(0, 0, width, height)
      const view: Frame = {
        g,
        width,
        height,
        from: now.distance - (width * SHIP_AT) / roadScale,
        to: now.distance + (width * (1 - SHIP_AT)) / roadScale,
        x: (distance) => width * SHIP_AT + (distance - now.distance) * roadScale,
        y: (lateral) => height / 2 + lateral * laneScale,
        shape,
        roadScale,
        laneScale,
        oncoming: shape.oncoming,
        blink: blinkAt(now.elapsedMs + (now.crash?.ms ?? 0), still),
      }
      const standing = eventsNow(conditions.events, now.elapsedMs, now.distance)
      const near = route.road.crossings.filter((c) => c.distance + c.width > view.from && c.distance - c.width < view.to)
      const crossing = (kind: RoadCrossing['kind']) => {
        for (const c of near) if (c.kind === kind) drawCrossing(view, c, traffic.current ?? [])
      }
      if (layer === 'over') {
        crossing('over')
        for (const sign of route.roadSigns) if (sign.distance > view.from - 200 && sign.distance < view.to + 200) drawSign(view, sign)
        for (const { event, boards } of hazards) if (standing.includes(event)) drawBoards(view, boards)
        return
      }
      crossing('under')
      drawRoads(view)
      drawMarks(view, route, roadScale, laneScale)
      for (const { event, cones } of hazards) if (standing.includes(event)) drawHazard(view, event, cones)
      const picture = now.crash ? crashPicture(route, now.crash, traffic.current ?? [], still) : null
      if (now.crash && picture?.coned) {
        coned ??= crashCones(route, now.crash)
        drawHazard(view, coned.event, coned.cones)
      }
      const stops = stations.filter((s) => s.berthDistance > view.from - 300 && s.berthDistance < view.to + 300)
      for (const stop of stops) drawYard(view, route, stop, now.elapsedMs, false)
      const others = picture ? picture.actors.filter((actor) => actor.away < 1) : (traffic.current ?? []).map((vehicle) => ({ vehicle, away: 0 }))
      const parked = stops.length > 0 ? yardsNear(route, now).map((vehicle) => ({ vehicle, away: 0 })) : []
      for (const { vehicle: v, away } of [...others, ...parked]) {
        if (v.across || v.distance + v.length < view.from || v.distance - v.length > view.to) continue
        g.globalAlpha = (v.opposing ? 0.6 : 1) * (1 - away)
        drawVehicle(view, v)
      }
      g.globalAlpha = 1
      if (picture) drawTow(view, picture, now, half)
      for (const stop of stops) drawYard(view, route, stop, now.elapsedMs, true)
    }
    draw()
    return () => cancelAnimationFrame(frame)
  }, [route, readout, traffic, conditions, layer, roadScale, laneScale, half])

  // Twice as tall as the view, so that following the ship across the road never runs off its edge.
  return <canvas ref={canvas} className="absolute inset-x-0 -top-1/2 h-[200%] w-full" />
}

/** A band along the road between two edges. */
function band({ g, width, x, y, from, to }: Frame, edges: (distance: number) => [number, number], fill: string): void {
  const points: [number, [number, number]][] = []
  for (let px = -STEP; px <= width + STEP; px += STEP) {
    const distance = from + ((to - from) * px) / width
    points.push([x(distance), edges(distance)])
  }
  g.beginPath()
  for (const [px, [left]] of points) g.lineTo(px, y(left))
  for (const [px, [, right]] of points.reverse()) g.lineTo(px, y(right))
  g.closePath()
  g.fillStyle = fill
  g.fill()
}

function drawRoads(view: Frame): void {
  const { g, width, x, y, from, to, shape } = view
  const { own, other, shoulder } = shape
  band(view, (d) => [own(d)[0] - shoulder(d), own(d)[0]], '#20264a')
  band(view, (d) => [other(d)[1], other(d)[1] + shoulder(d)], '#2a1d2c')
  band(view, own, '#1b2148')
  band(view, other, '#201a30')
  // Edges, in the colour of the kind of road it is.
  const edge = (lateral: (d: number) => number, colour: (d: number) => string) => {
    for (let px = -STEP; px < width + STEP; px += STEP) {
      const a = from + ((to - from) * px) / width
      const b = from + ((to - from) * (px + STEP)) / width
      g.strokeStyle = colour(a)
      g.beginPath()
      g.moveTo(x(a), y(lateral(a)))
      g.lineTo(x(b), y(lateral(b)))
      g.stroke()
    }
  }
  g.lineWidth = 2
  const tone = (d: number) => EDGE[shape.section(d).feature] ?? '#818cf8'
  for (const side of [0, 1] as const) {
    edge((d) => own(d)[side], tone)
    edge((d) => other(d)[side], () => '#be7a5a')
  }
  // Rock over the median, and over the other road, while the ship is in a tunnel.
  for (const section of shapeTunnels(view)) {
    const [a, b] = [Math.max(from - 50, section[0]), Math.min(to + 50, section[1])]
    if (a >= b) continue
    g.fillStyle = '#4b423c'
    const [left, right] = own((a + b) / 2)
    const far = other((a + b) / 2)[1] + SHOULDER_WIDTH + 16
    g.fillRect(x(a), y(left - 40), x(b) - x(a), y(left - 3) - y(left - 40))
    g.fillRect(x(a), y(right + 3), x(b) - x(a), y(far) - y(right + 3))
    g.fillStyle = '#fde68a'
    for (let d = Math.ceil(a / DASH) * DASH; d < b; d += DASH) {
      for (const lateral of [left - 5, right + 5]) g.fillRect(x(d) - 4, y(lateral) - 1, 8, 2)
    }
  }
}

/** The start and end of every tunnel in view. */
function shapeTunnels({ from, to, shape }: Frame): [number, number][] {
  const found: [number, number][] = []
  for (let d = from; d <= to; d += 100) {
    const section = shape.section(d)
    if (section.tunnel && found[found.length - 1]?.[0] !== section.start) found.push([section.start, section.end])
  }
  const last = shape.section(to)
  if (last.tunnel && found[found.length - 1]?.[0] !== last.start) found.push([last.start, last.end])
  return found
}

function drawMarks({ g, x, y, from, to, shape }: Frame, route: FlightRoute, roadScale: number, laneScale: number): void {
  for (let d = Math.floor(from / DASH) * DASH; d < to + DASH; d += DASH) {
    g.fillStyle = '#a5b4fc'
    for (const line of shape.lines(d)) g.fillRect(x(d), y(line) - 0.5, 14 * roadScale, 1)
    if (shape.section(d).tunnel) continue
    g.fillStyle = '#8a6456'
    for (const line of shape.otherLines(d)) g.fillRect(x(d), y(line) - 0.5, 14 * roadScale, 1)
  }
  const { road } = route
  g.lineWidth = 2
  g.lineCap = 'round'
  for (const { distance, lane, turn } of arrowsOn(route, from - 40, to + 40)) {
    g.strokeStyle = turn === 0 ? '#c7d2fe' : '#fde047'
    g.save()
    g.translate(x(distance), y(road.slowCentre + (lane - road.slow) * road.laneWidth * road.outward))
    // The road runs to the right here, so a turn to the left points up.
    g.rotate(-turn)
    const long = 12 * laneScale
    g.beginPath()
    g.moveTo(-long, 0)
    g.lineTo(long, 0)
    g.moveTo(long - 5, -5)
    g.lineTo(long, 0)
    g.lineTo(long - 5, 5)
    g.stroke()
    g.restore()
  }
}

function drawCrossing(view: Frame, crossing: RoadCrossing, traffic: TrafficVehicle[]): void {
  const { g, height, x, roadScale } = view
  const { distance, width, lanes, kind } = crossing
  const left = x(distance - width / 2)
  const wide = width * roadScale
  // The ship can be seen through a bridge above it.
  g.globalAlpha = kind === 'over' ? 0.72 : 0.6
  g.fillStyle = kind === 'over' ? '#27304f' : '#141830'
  g.fillRect(left, 0, wide, height)
  g.globalAlpha = 1
  g.fillStyle = kind === 'over' ? '#a5b4fc' : '#475569'
  for (const edge of [left, left + wide - 2]) g.fillRect(edge, 0, 2, height)
  for (let lane = 1; lane < lanes; lane++) {
    g.fillStyle = lane === lanes / 2 ? '#fbbf24' : '#64748b'
    const at = x(distance + (lane - lanes / 2) * 30)
    for (let px = 0; px < height; px += 28) g.fillRect(at - 0.5, px, 1, lane === lanes / 2 ? 28 : 12)
  }
  for (const v of traffic) {
    if (!v.across || Math.abs(v.distance - distance) > width / 2) continue
    g.globalAlpha = kind === 'over' ? 1 : 0.55
    drawVehicle(view, v)
  }
  g.globalAlpha = 1
}

/** The ship's own hazard lights, and the line to the recovery ship. */
function drawTow({ g, x, y, blink }: Frame, { towedBy, coned }: CrashPicture, now: FlightReadout, half: number): void {
  if (towedBy) {
    g.strokeStyle = '#67e8f9'
    g.lineWidth = 2
    g.beginPath()
    g.moveTo(x(now.distance) + half, y(now.lateral))
    g.lineTo(x(towedBy.distance - towedBy.length / 2), y(towedBy.lateral))
    g.stroke()
  }
  if (!coned || !blink) return
  g.fillStyle = '#fbbf24'
  // The truck is drawn larger than life here.
  for (const [along, across] of hazardLights(half)) g.fillRect(x(now.distance) + along - 3, y(now.lateral) + across * 1.6 - 3, 6, 6)
}

/** Cones along a shut lane, and the lane itself hatched off. */
function drawHazard({ g, x, y, from, to, blink }: Frame, event: RoadEvent, cones: readonly Cone[]): void {
  if (cones.length === 0 || event.end < from || event.start > to) return
  const laterals = cones.map((cone) => cone.lateral)
  const [top, foot] = [y(Math.min(...laterals)), y(Math.max(...laterals))]
  const [a, b] = [x(Math.max(from - 40, event.start)), x(Math.min(to + 40, event.end))]
  g.save()
  g.beginPath()
  g.rect(a, top, b - a, foot - top)
  g.clip()
  g.fillStyle = 'rgba(251, 191, 36, 0.10)'
  g.fillRect(a, top, b - a, foot - top)
  g.strokeStyle = 'rgba(251, 191, 36, 0.3)'
  g.lineWidth = 2
  g.beginPath()
  // Fixed to the road, so the hatching goes by with it.
  for (let d = Math.floor((from - 80) / 30) * 30; d < to + 80; d += 30) {
    g.moveTo(x(d), foot)
    g.lineTo(x(d) + (foot - top), top)
  }
  g.stroke()
  g.restore()
  cones.forEach(({ distance, lateral }, i) => {
    if (distance < from - 10 || distance > to + 10) return
    g.fillStyle = '#f97316'
    g.beginPath()
    g.arc(x(distance), y(lateral), 3, 0, Math.PI * 2)
    g.fill()
    g.fillStyle = i % 2 === 0 && (i % 4 === 0) === blink ? '#fef08a' : '#f8fafc'
    g.beginPath()
    g.arc(x(distance), y(lateral), 1.3, 0, Math.PI * 2)
    g.fill()
  })
}

function drawBoards({ g, x, y, from, to, shape }: Frame, boards: readonly HazardBoard[]): void {
  for (const { distance, title, note } of boards) {
    if (distance < from - 200 || distance > to + 200) continue
    g.font = '800 11px system-ui, sans-serif'
    const wide = Math.max(g.measureText(title).width, g.measureText(note).width) + 16
    const px = x(distance)
    // Outside the slow lane: lane and exit signs hang on the other side.
    const top = y(shape.own(distance)[0] - shape.shoulder(distance)) - 38
    g.fillStyle = '#111827'
    g.strokeStyle = '#fbbf24'
    g.lineWidth = 1.5
    g.beginPath()
    g.rect(px - wide / 2, top, wide, 32)
    g.fill()
    g.stroke()
    g.fillStyle = '#fbbf24'
    g.textAlign = 'center'
    g.textBaseline = 'middle'
    g.fillText(title, px, top + 10)
    g.fillText(note, px, top + 23)
  }
}

const signText = (sign: RoadSign): string => {
  if (sign.kind === 'lanes') return sign.ends === null ? `${sign.lanes} LANES` : 'MERGE LEFT'
  if (sign.kind === 'direction') return `${sign.exit === null ? '' : '↖ EXIT   '}↑ ${PLANET_MAP[sign.planetId].name.toUpperCase()}`
  if (sign.kind === 'tunnel') return 'TUNNEL'
  return sign.over ? 'BRIDGE AHEAD' : 'FLYOVER AHEAD'
}

/** A board on the median side of the road, clear of the speed signs on the other. */
function drawSign({ g, x, y, shape }: Frame, sign: RoadSign): void {
  const text = signText(sign)
  g.font = '700 11px system-ui, sans-serif'
  const wide = g.measureText(text).width + 14
  const px = x(sign.distance)
  const top = y(shape.own(sign.distance)[1] + 6)
  g.fillStyle = '#0b1026'
  g.strokeStyle = sign.kind === 'lanes' && sign.ends !== null ? '#fde047' : '#c7d2fe'
  g.lineWidth = 1.5
  g.beginPath()
  g.rect(px - wide / 2, top, wide, 19)
  g.fill()
  g.stroke()
  g.fillStyle = g.strokeStyle
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  g.fillText(text, px, top + 10)
}
