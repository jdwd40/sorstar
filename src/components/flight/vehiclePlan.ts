import { LIVERIES, VEHICLE_MODELS, isSmallFast, type FlightRoute, type TrafficVehicle, type VehicleModel } from '../../flight'
import type { Station } from '../../services/stationService'
import { NEAREST, YARD, berthLateral, crewAt, structuresAt, type StructureKind } from './yard'

/**
 * Vehicles from above, for the simple view of a keep-left road: the same
 * designs, colours, trailers and signals as the 3D view, to scale. Each part is
 * drawn nose to the right about its own middle.
 */

const TONE = {
  glass: '#0b1b33',
  dark: '#1e293b',
  window: '#fef3c7',
  ore: '#8f6b4f',
  steel: '#94a3b8',
  amber: '#ffb020',
  brake: '#ff3b30',
} as const
const CONTAINERS = ['#0e7490', '#b45309', '#475569']
const BEACON: Record<string, [string, string]> = {
  amber: ['#ffb020', '#ffb020'],
  blue: ['#60a5fa', '#ef4444'],
  red: ['#ef4444', '#f8fafc'],
}
/** Nothing is drawn smaller than this many pixels, so a car can always be seen. A bike is a thin one. */
const LEAST = { length: 9, width: 6 }
const LEAST_BIKE = { length: 9, width: 4 }

export interface PlanView {
  g: CanvasRenderingContext2D
  x(distance: number): number
  y(lateral: number): number
  /** Pixels per metre along the road and across it. */
  roadScale: number
  laneScale: number
  /** Where an oncoming vehicle is on the drawn road. */
  oncoming(vehicle: Pick<TrafficVehicle, 'distance' | 'lateral'>): number
  /** Which half of its beat a flashing lamp is in. */
  blink: boolean
}

/** Draws a vehicle where the simulation has it, every trailer on its own line. */
export function drawVehicle(view: PlanView, v: TrafficVehicle & { cutUp?: boolean }): void {
  const model = v.model && VEHICLE_MODELS[v.model]
  if (!model) return
  const { g, x, y, roadScale, laneScale } = view
  const parts = v.units ?? [{ ...model.body, offset: 0, lateral: v.lateral }]
  const paint = LIVERIES[v.livery ?? '']?.paint ?? ['#94a3b8', '#334155']
  const least = model.class === 'bike' ? LEAST_BIKE : LEAST
  parts.forEach((part, i) => {
    g.save()
    if (v.across) {
      // On a crossing road its length runs across the view.
      const way = v.across > 0 ? 1 : -1
      g.translate(x(v.distance), y(v.lateral + way * part.offset))
      g.rotate((way * Math.PI) / 2)
    } else if (v.opposing) {
      const distance = v.distance - part.offset
      g.translate(x(distance), y(view.oncoming({ distance, lateral: part.lateral })))
      g.rotate(Math.PI)
    } else {
      g.translate(x(v.distance + part.offset), y(part.lateral))
      const ahead = i > 0 ? parts[i - 1] : null
      if (ahead) g.rotate(Math.atan2((ahead.lateral - part.lateral) * laneScale, (ahead.offset - part.offset) * roadScale))
    }
    const [along, wide] = v.across ? [laneScale, roadScale] : [roadScale, laneScale]
    const long = Math.max(least.length, part.length * along)
    const width = Math.max(least.width, part.width * wide)
    if (i === 0 && !v.parked && (v.cutUp || isSmallFast(model.id))) headlights(g, long, width, !!v.cutUp, view.blink)
    body(g, model, i, long, width, paint, model.hitch * along)
    // Dark liveries on a dark road: an edge to tell them by. Not round what is no box from above.
    if (model.id !== 'space-bike' && model.id !== 'racer') {
      g.strokeStyle = 'rgba(226, 232, 240, 0.55)'
      g.lineWidth = 0.8
      g.strokeRect(-long / 2, -width / 2, long, width)
    }
    signals(g, v, model, i === 0, i === parts.length - 1, long, width, view.blink)
    g.restore()
  })
}

/** Light thrown on the road ahead of it. The driver flashes it when cut up. */
function headlights(g: CanvasRenderingContext2D, long: number, wide: number, cutUp: boolean, blink: boolean): void {
  if (cutUp && !blink) return
  const reach = cutUp ? 34 : 16
  g.fillStyle = cutUp ? 'rgba(255, 255, 255, 0.75)' : 'rgba(254, 249, 219, 0.3)'
  g.beginPath()
  g.moveTo(long / 2, -wide * 0.3)
  g.lineTo(long / 2 + reach, -wide * 0.3 - reach * 0.22)
  g.lineTo(long / 2 + reach, wide * 0.3 + reach * 0.22)
  g.lineTo(long / 2, wide * 0.3)
  g.closePath()
  g.fill()
}

function body(
  g: CanvasRenderingContext2D,
  model: VehicleModel,
  part: number,
  long: number,
  wide: number,
  [hull, stripe]: readonly [string, string],
  hitch: number,
): void {
  const [l, w] = [long / 2, wide / 2]
  const rect = (from: number, to: number, share: number, fill: string) => {
    g.fillStyle = fill
    g.fillRect(-l + from * long, -w * share, (to - from) * long, wide * share)
  }
  /** Stern square, nose drawn in to `nose` of the width over the last `taper` of its length. */
  const nosed = (taper: number, nose: number, fill = hull) => {
    g.fillStyle = fill
    g.beginPath()
    g.moveTo(-l, -w)
    g.lineTo(l - taper * long, -w)
    g.lineTo(l, -w * nose)
    g.lineTo(l, w * nose)
    g.lineTo(l - taper * long, w)
    g.lineTo(-l, w)
    g.closePath()
    g.fill()
  }
  const tank = (from: number, to: number) => {
    g.fillStyle = hull
    g.beginPath()
    g.roundRect(-l + from * long, -w, (to - from) * long, wide, w)
    g.fill()
    rect((from + to) / 2 - 0.03, (from + to) / 2 + 0.03, 1, stripe)
  }
  const load = (from: number, to: number) => {
    const long = to - from
    if (model.cargo === 'ore') {
      const bays = part > 0 ? 2 : 4
      for (let i = 0; i < bays; i++) {
        rect(from + (long * (i + 0.04)) / bays, from + (long * (i + 0.96)) / bays, 1, hull)
        rect(from + (long * (i + 0.16)) / bays, from + (long * (i + 0.84)) / bays, 0.62, TONE.ore)
      }
    } else if (part > 0 && model.cargo === 'containers') {
      for (let i = 0; i < 3; i++) rect(from + (long * (i + 0.03)) / 3, from + (long * (i + 0.97)) / 3, 1, i === 1 ? hull : CONTAINERS[i])
    } else if (model.cargo === 'fuel') {
      for (let i = 0; i < 3; i++) tank(from + (long * i) / 3, from + (long * (i + 0.94)) / 3)
    } else if (model.cargo === 'gas') tank(from, to)
    else {
      rect(from, to, 1, hull)
      rect(from, to, 0.3, stripe)
    }
  }

  if (part > 0) {
    g.fillStyle = TONE.steel
    g.fillRect(l, -1, hitch + 1, 2)
    load(0, 1)
    return
  }
  switch (model.id) {
    case 'space-bike':
      // A line with a rider on it.
      rect(0, 1, 0.5, hull)
      rect(0, 0.3, 0.8, stripe)
      rect(0.62, 0.72, 1.3, TONE.steel)
      g.fillStyle = '#f8fafc'
      g.beginPath()
      g.arc(0, 0, Math.max(1.6, w * 0.7), 0, Math.PI * 2)
      g.fill()
      return
    case 'racer':
      // A needle, four pods and two wings.
      for (const [from, to] of [[0.12, 0.34], [0.68, 0.86]] as const) {
        rect(from, to, 1, '#0b1120')
        rect(from, to, 0.56, '#293244')
      }
      rect(0.3, 0.62, 0.62, stripe)
      g.fillStyle = hull
      g.beginPath()
      g.moveTo(-l, -w * 0.3)
      g.lineTo(l * 0.2, -w * 0.3)
      g.lineTo(l, 0)
      g.lineTo(l * 0.2, w * 0.3)
      g.lineTo(-l, w * 0.3)
      g.closePath()
      g.fill()
      rect(0, 0.1, 1.05, stripe)
      rect(0.93, 1, 0.9, stripe)
      rect(0.46, 0.58, 0.26, TONE.glass)
      return
    case 'sports-car':
      nosed(0.5, 0.5)
      rect(0.28, 0.6, 0.66, TONE.glass)
      for (const side of [-0.32, 0.12]) {
        g.fillStyle = stripe
        g.fillRect(-l, side * w, long, w * 0.2)
      }
      return
    case 'express-van':
      nosed(0.16, 0.74)
      rect(0.74, 0.9, 0.76, TONE.glass)
      rect(0.5, 0.6, 0.6, '#fde68a')
      for (const at of [0.06, 0.18, 0.3]) rect(at, at + 0.06, 1, stripe)
      return
  }
  switch (model.class) {
    case 'car':
    case 'police':
      nosed(0.4, 0.4)
      rect(0.3, 0.66, 0.62, TONE.glass)
      rect(0, 0.2, 1, stripe)
      return
    case 'van':
      nosed(0.24, 0.6)
      rect(0.72, 0.86, 0.7, TONE.glass)
      rect(0.06, 0.62, 0.34, stripe)
      return
    case 'passenger':
      nosed(model.id === 'liner' ? 0.18 : 0.08, model.id === 'liner' ? 0.3 : 0.8)
      rect(0.06, 0.8, 0.4, stripe)
      for (let i = 0; i < 6; i++) {
        g.fillStyle = TONE.window
        for (const side of [-0.92, 0.68]) g.fillRect(-l + long * (0.08 + i * 0.12), side * w, long * 0.07, w * 0.24)
      }
      return
    case 'yacht':
      nosed(0.55, 0.06)
      rect(0.24, 0.6, 0.5, TONE.glass)
      rect(0, 0.12, 0.9, stripe)
      return
    case 'tug':
      nosed(0.12, 0.9)
      rect(0.92, 1, 1, TONE.dark)
      rect(0.4, 0.72, 0.56, TONE.glass)
      return
    case 'oversize':
      rect(0, 0.84, 0.7, TONE.steel)
      rect(0.1, 0.76, 1, '#a8a29e')
      for (const at of [0.22, 0.42, 0.62]) rect(at, at + 0.04, 1, stripe)
      break
    case 'military':
      rect(0, 0.86, 1, hull)
      for (let i = 0; i < 5; i++) rect(0.04 + i * 0.16, 0.12 + i * 0.16, 0.8, stripe)
      break
    case 'maintenance':
      rect(0, 0.7, 1, hull)
      for (let i = 0; i < 4; i++) rect(i * 0.08, i * 0.08 + 0.04, 1, TONE.dark)
      rect(0.1, 0.64, 0.16, stripe)
      break
    default:
      if (model.trailers.length === 0) {
        if (model.id === 'flatbed') {
          rect(0, 0.8, 1, hull)
          rect(0.1, 0.34, 0.7, '#ca8a04')
          rect(0.46, 0.7, 0.7, '#0f766e')
        } else load(0, 0.82)
      }
  }
  // The cab of anything that hauls.
  const from = model.trailers.length > 0 ? 0 : 0.84
  g.fillStyle = hull
  g.beginPath()
  g.roundRect(-l + from * long, -w * 0.92, (1 - from) * long, wide * 0.92, 2)
  g.fill()
  rect(from + (1 - from) * 0.62, from + (1 - from) * 0.86, 0.74, TONE.glass)
}

function signals(
  g: CanvasRenderingContext2D,
  v: TrafficVehicle,
  model: VehicleModel,
  first: boolean,
  last: boolean,
  long: number,
  wide: number,
  blink: boolean,
): void {
  const [l, w] = [long / 2, wide / 2]
  if (v.braking && last) {
    g.fillStyle = TONE.brake
    g.fillRect(-l - 3, -w, 3, wide)
  }
  const hazard = v.parked && model.beacon === 'none'
  if ((v.indicating || hazard) && blink) {
    g.fillStyle = TONE.amber
    for (const side of [-1, 1]) {
      if (!hazard && (v.indicating === 'left' ? -1 : 1) !== side) continue
      if (first) g.fillRect(l - 4, side * w - 2, 5, 4)
      if (last) g.fillRect(-l - 1, side * w - 2, 5, 4)
    }
  }
  if (first && model.beacon !== 'none') {
    BEACON[model.beacon].forEach((tone, i) => {
      g.globalAlpha = blink === (i === 0) ? 1 : 0.3
      g.fillStyle = tone
      g.beginPath()
      g.arc(l * 0.5, (i ? 0.5 : -0.5) * w, 2.2, 0, Math.PI * 2)
      g.fill()
    })
    g.globalAlpha = 1
  }
}

const BUILDING: Record<StructureKind, { fill: string; edge: string; label?: string }> = {
  pump: { fill: '#f8fafc', edge: '#6ee7b7' },
  canopy: { fill: 'rgba(15, 118, 110, 0.35)', edge: '#6ee7b7', label: 'FUEL' },
  shop: { fill: '#5b3f73', edge: '#f0abfc', label: 'SHOP' },
  garage: { fill: '#7c5a3a', edge: '#fdba74', label: 'GARAGE' },
  freight: { fill: '#334e74', edge: '#93c5fd', label: 'FREIGHT' },
  tank: { fill: '#fcd34d', edge: '#fef3c7' },
  portal: { fill: '#334155', edge: '#fbbf24' },
}

/** A service stop: its ground, or with `roofs` what stands over the ships parked there. */
export function drawYard(view: PlanView, route: FlightRoute, station: Station, elapsedMs: number, roofs: boolean): void {
  const { g, x, y, roadScale, laneScale } = view
  const { outward } = route.road
  const berth = berthLateral(route)
  const at = (out: number, along: number, width: number, length: number): [number, number, number, number] => [
    x(station.berthDistance + along - length / 2),
    y(berth + outward * out) - (width * laneScale) / 2,
    length * roadScale,
    width * laneScale,
  ]
  if (!roofs) {
    g.fillStyle = '#273244'
    g.fillRect(...at((NEAREST + YARD.out) / 2, 0, YARD.out - NEAREST, YARD.along * 2))
    g.fillStyle = '#1e293b'
    g.fillRect(...at(-2, 0, 36, 200))
    g.strokeStyle = '#6ee7b7'
    g.lineWidth = 1.5
    g.strokeRect(...at(0, 0, 30, 110))
    g.fillStyle = '#64748b'
    for (const out of [23.5, 44.5, 69.5]) g.fillRect(...at(out, 0, 1, 330))
  }
  for (const { kind, out, along, width, length } of structuresAt(station)) {
    if ((kind === 'canopy' || kind === 'portal') !== roofs) continue
    const { fill, edge, label } = BUILDING[kind]
    const box = at(out, along, width, length)
    g.fillStyle = fill
    g.strokeStyle = edge
    g.lineWidth = 1.5
    g.beginPath()
    if (kind === 'tank') g.ellipse(box[0] + box[2] / 2, box[1] + box[3] / 2, box[2] / 2, box[3] / 2, 0, 0, Math.PI * 2)
    else g.rect(...box)
    g.fill()
    g.stroke()
    if (!label) continue
    g.font = '800 11px system-ui, sans-serif'
    g.fillStyle = '#ffffff'
    g.textAlign = 'center'
    g.textBaseline = 'middle'
    g.fillText(label, box[0] + box[2] / 2, kind === 'canopy' ? box[1] + box[3] - 5 : box[1] + box[3] / 2)
  }
  if (!roofs) return
  g.fillStyle = '#fbbf24'
  for (const { out, along } of crewAt(station, elapsedMs)) g.fillRect(x(station.berthDistance + along) - 2, y(berth + outward * out) - 2, 4, 4)
}
