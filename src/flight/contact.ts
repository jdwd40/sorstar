import { TRAFFIC_GAP_MS, HULL_WIDTH, SHIP_LENGTH, type TrafficVehicle, type VehicleKind } from './traffic'
import { sameLevel } from './road'
import { VEHICLE_MODELS, type VehicleClass, type VehicleModelId } from './vehicles'
import type { FlightReadout } from './progress'

/**
 * Whether two hulls have touched (#53). Pure geometry and a short memory of who
 * was where: it moves nothing and blames nobody (see `incident.ts`).
 *
 * Each step is checked as a whole motion, not where it ended, so nothing slips
 * through between two looks however fast it goes. A trailer is tested where the
 * trailer is. Being close is never contact.
 */

/** One rigid hull seen from above: its middle, and its size. */
export interface HullBox {
  distance: number
  lateral: number
  length: number
  width: number
}

export type ContactAxis = 'rear' | 'side'

/**
 * When, from 0 to 1 through a step in which both move in straight lines, two
 * hulls first touch, and whether end to end or side to side. Null if they do
 * not, or if they were in one another already: that is a picture put together
 * wrong, not a collision.
 */
export function sweep(
  a: readonly [HullBox, HullBox],
  b: readonly [HullBox, HullBox],
): { at: number; axis: ContactAxis } | null {
  const slab = (from: number, to: number, reach: number): [number, number] | null => {
    const by = to - from
    if (by === 0) return Math.abs(from) < reach ? [-Infinity, Infinity] : null
    const one = (-reach - from) / by
    const two = (reach - from) / by
    return one < two ? [one, two] : [two, one]
  }
  const along = slab(
    a[0].distance - b[0].distance,
    a[1].distance - b[1].distance,
    (a[1].length + b[1].length) / 2,
  )
  const across = slab(a[0].lateral - b[0].lateral, a[1].lateral - b[1].lateral, (a[1].width + b[1].width) / 2)
  if (!along || !across) return null
  const at = Math.max(along[0], across[0])
  if (at < 0 || at > 1 || at >= Math.min(along[1], across[1])) return null
  return { at, axis: along[0] >= across[0] ? 'rear' : 'side' }
}

/** One look at the two of them, for the record. `ms` is flight time. */
export interface ContactSample {
  ms: number
  /** Clear road between them, end to end; below 0 they are alongside. */
  gap: number
  /** Clear width between them; below 0 one is in the other's path. */
  beside: number
  /** `held`: something slower was in the ship's way, near enough that a careful pilot would be braking for it. */
  ship: { speed: number; lane: number; lateral: number; held?: true }
  other: {
    speed: number
    lane: number
    /** Of the part nearest the ship. */
    lateral: number
    braking: boolean
    indicating: 'left' | 'right' | null
  }
}

/** The vehicle that was hit, as it stood: enough to draw it again after a reload. */
export interface ContactVehicle {
  id: number
  kind: VehicleKind
  class: VehicleClass | VehicleKind
  name: string
  model?: VehicleModelId
  livery?: string
  distance: number
  lateral: number
  lane: number
  length: number
  width: number
  speed: number
}

export interface Contact {
  axis: ContactAxis
  /** Flight time and place of the first touch. */
  ms: number
  distance: number
  level: number
  height: number
  lane: number
  lateral: number
  /** Whether the other vehicle is the one in front. */
  otherAhead: boolean
  /** Which part of it was touched: 0 is the tractor, or all of a rigid vehicle. */
  part: number
  /** How fast they were coming together, along the road and across it, in m/s. */
  closing: number
  sideways: number
  /** The lane the ship was in had just ended, and it was moved over whatever the pilot asked. */
  forced?: boolean
  vehicle: ContactVehicle
  /** The last few seconds, oldest first, ending at the touch. */
  samples: ContactSample[]
}

/** How often a look is kept, and for how long. */
export const SAMPLE_MS = 100
export const WINDOW_MS = 4_000
/** Vehicles further off than this, end to end, are not watched. */
// Far enough to have watched a fast one come up for the whole of `WINDOW_MS` (#204): closing at
// 150 m/s it was 600 m back four seconds ago, and who pulled out in front of whom is settled back there.
const NEAR = 700

interface Track {
  boxes: HullBox[]
  speed: number
  samples: ContactSample[]
}

interface Hit {
  at: number
  axis: ContactAxis
  v: TrafficVehicle
  part: number
  from: HullBox
  to: HullBox
  track: Track
}

const boxesOf = (v: TrafficVehicle): HullBox[] =>
  v.units
    ? v.units.map((u) => ({ distance: v.distance + u.offset, lateral: u.lateral, length: u.length, width: u.width }))
    : [{ distance: v.distance, lateral: v.lateral, length: v.length, width: v.width ?? HULL_WIDTH }]

const round = (n: number): number => Math.round(n * 100) / 100

/** As `incident.ts` has it: a second to react and one in hand, then 40 m/s2. */
const HELD_S = 2
const HELD_BRAKING = 40

function sampleOf(ms: number, now: FlightReadout, ship: HullBox, v: TrafficVehicle, boxes: readonly HullBox[], held: boolean): ContactSample {
  const clear = (box: HullBox) => Math.abs(box.lateral - ship.lateral) - (box.width + ship.width) / 2
  // The part beside the ship, and of those the one nearest its line.
  const off = (box: HullBox) => Math.max(0, Math.abs(box.distance - ship.distance) - (box.length + ship.length) / 2)
  const near = boxes.reduce((best, box) => (off(box) < off(best) || (off(box) === off(best) && clear(box) < clear(best)) ? box : best))
  return {
    ms: Math.round(ms),
    gap: round(Math.abs(v.distance - ship.distance) - (v.length + ship.length) / 2),
    beside: round(clear(near)),
    ship: { speed: round(now.speed), lane: now.lane, lateral: round(ship.lateral), ...(held ? { held: true as const } : {}) },
    other: {
      speed: round(v.speed),
      lane: v.lane!,
      lateral: round(near.lateral),
      braking: v.braking,
      indicating: v.indicating ?? null,
    },
  }
}

/**
 * Watches the ship and whoever is near it from one step to the next. Call
 * `look` after both have moved. It notices a gap it did not see across, or a
 * vehicle that has just appeared or been put somewhere else, and starts again
 * from there: none of those is a collision.
 */
export class ContactWatch {
  private ship: HullBox | null = null
  private ms = 0
  private speed = 0
  private sampledMs = -Infinity
  private tracks = new Map<number, Track>()

  constructor(private readonly hull: { length: number; width: number } = { length: SHIP_LENGTH, width: HULL_WIDTH }) {}

  reset(): void {
    this.ship = null
    this.sampledMs = -Infinity
    this.tracks.clear()
  }

  /** `live` says a touch counts: a pilot has the ship, on the road. Otherwise it only remembers. */
  look(now: FlightReadout, vehicles: readonly TrafficVehicle[], live: boolean): Contact | null {
    const ship: HullBox = { distance: now.distance, lateral: now.lateral, ...this.hull }
    const was = this.ship
    const wasMs = this.ms
    const wasSpeed = this.speed
    const gapMs = now.elapsedMs - wasMs
    if (was && gapMs === 0) return null
    const seen = was !== null && gapMs > 0 && gapMs <= TRAFFIC_GAP_MS
    if (!seen) this.reset()

    const sampling = now.elapsedMs - this.sampledMs >= SAMPLE_MS
    const tracks = new Map<number, Track>()
    let first: Hit | null = null
    // Whether the pilot has something real to brake for (#204): slower, in the ship's way, and nearer than
    // the room a careful driver takes to match its speed, with a second in hand.
    const held =
      sampling &&
      vehicles.some((v) => {
        if (v.opposing || v.lane === null || v.speed >= now.speed) return false
        if (!sameLevel(now, { level: v.level ?? now.level, height: v.height ?? now.height })) return false
        const closing = now.speed - v.speed
        return boxesOf(v).some(
          (box) =>
            box.distance > ship.distance &&
            Math.abs(box.lateral - ship.lateral) < (box.width + ship.width) / 2 &&
            box.distance - ship.distance - (box.length + ship.length) / 2 < closing * HELD_S + (closing * closing) / (2 * HELD_BRAKING),
        )
      })
    for (const v of vehicles) {
      if (v.opposing || v.lane === null || !sameLevel(now, { level: v.level ?? now.level, height: v.height ?? now.height })) continue
      if (Math.abs(v.distance - ship.distance) - (v.length + ship.length) / 2 > NEAR) continue
      const boxes = boxesOf(v)
      const old = seen ? this.tracks.get(v.id) : undefined
      // Further than it can have driven: it was put there.
      const moved = old && old.boxes.length === boxes.length ? boxes[0].distance - old.boxes[0].distance : NaN
      const watched = old && Math.abs(moved) <= ((Math.max(v.speed, old.speed) + 20) * gapMs) / 1000 + 1
      const track: Track = { boxes, speed: v.speed, samples: watched ? old.samples : [] }
      if (watched && live) {
        for (const [part, to] of boxes.entries()) {
          const hit = sweep([was!, ship], [old.boxes[part], to])
          if (hit && (!first || hit.at < first.at || (hit.at === first.at && v.id < first.v.id))) {
            first = { ...hit, v, part, from: old.boxes[part], to, track }
          }
        }
      }
      if (sampling) {
        track.samples = [...track.samples, sampleOf(now.elapsedMs, now, ship, v, boxes, held)]
        while (track.samples[0].ms < now.elapsedMs - WINDOW_MS) track.samples.shift()
      }
      tracks.set(v.id, track)
    }
    this.ship = ship
    this.ms = now.elapsedMs
    this.speed = now.speed
    if (sampling) this.sampledMs = now.elapsedMs
    this.tracks = tracks

    if (!first || !was) return null
    const { at, axis, v, part, from, to, track } = first
    const mix = (a: number, b: number) => a + (b - a) * at
    const seconds = gapMs / 1000
    const spec = v.model ? VEHICLE_MODELS[v.model] : null
    const ms = mix(wasMs, now.elapsedMs)
    const touch = sampleOf(ms, now, ship, v, [to], false)
    // Taken when it happened, which is a little before anyone looked.
    const samples = [...track.samples.filter((s) => s.ms < touch.ms), { ...touch, gap: Math.min(touch.gap, 0), beside: Math.min(touch.beside, 0) }]
    return {
      axis,
      ms: Math.round(ms),
      distance: round(mix(was.distance, ship.distance)),
      level: now.level,
      height: now.height,
      lane: now.lane,
      lateral: round(mix(was.lateral, ship.lateral)),
      otherAhead: from.distance > was.distance,
      part,
      closing: round(Math.abs(mix(wasSpeed, now.speed) - v.speed)),
      sideways: round(Math.abs(ship.lateral - was.lateral - (to.lateral - from.lateral)) / seconds),
      vehicle: {
        id: v.id,
        kind: v.kind,
        class: spec?.class ?? v.kind,
        name: spec?.name ?? v.kind[0].toUpperCase() + v.kind.slice(1),
        ...(v.model ? { model: v.model } : {}),
        ...(v.livery ? { livery: v.livery } : {}),
        distance: round(v.distance - (to.distance - mix(from.distance, to.distance))),
        lateral: round(mix(from.lateral, to.lateral)),
        lane: v.lane!,
        length: v.length,
        width: v.width ?? HULL_WIDTH,
        speed: round(v.speed),
      },
      samples,
    }
  }
}
