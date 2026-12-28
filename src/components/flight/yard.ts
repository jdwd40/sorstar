import {
  BERTH_OFFSET,
  VEHICLE_MODELS,
  laneCentre,
  modelLength,
  pickLivery,
  unitsOf,
  type FlightRoute,
  type TrafficVehicle,
  type VehicleModelId,
} from '../../flight'
import { depotPrice } from '../../services/fuelService'
import { stationsOn, type Station } from '../../services/stationService'
import { fmtPrice } from '../../utils/format'
import { hashString } from '../../utils/hash'

/**
 * A service stop on a keep-left road (#48): what is built there and who is
 * parked at it. Both views draw this, so they show the same place. Scenery
 * only: what is for sale is at the counters.
 *
 * Measured from a ship resting in the berth: `out` metres away from the road,
 * `along` metres on in the direction of travel. The ship's own way in and out
 * is at `out` 0 and nearer the road, so nothing is built short of `NEAREST`.
 */
export const NEAREST = 16
/** How far the yard reaches along the road each way, and out from it. */
export const YARD = { along: 240, out: 114 } as const

export type StructureKind = 'pump' | 'canopy' | 'shop' | 'garage' | 'freight' | 'tank' | 'portal'

export interface Structure {
  kind: StructureKind
  out: number
  along: number
  width: number
  length: number
  /** Its foot and top, above the yard. */
  from: number
  to: number
}

/** Where a visiting ship rests, across the road. */
export const berthLateral = ({ road }: FlightRoute): number => laneCentre(road, road.slow) + road.outward * BERTH_OFFSET

const PUMP_LANE = 34
const ROW = 57
/** Anything that comes and goes does it through these: covered ramps from the deck below. */
const PORTAL = 212
const PORTAL_LENGTH = 54

const all: readonly Structure[] = [
  // One island for the berth, one for the next bay, under a roof that stops short of the berth.
  { kind: 'pump', out: 20.5, along: 6, width: 4, length: 14, from: 0, to: 9 },
  { kind: 'pump', out: 20.5, along: 40, width: 4, length: 14, from: 0, to: 9 },
  { kind: 'canopy', out: 34, along: 22, width: 24, length: 74, from: 24, to: 26 },
  { kind: 'shop', out: 91, along: 12, width: 38, length: 46, from: 0, to: 15 },
  { kind: 'garage', out: 91, along: 100, width: 40, length: 64, from: 0, to: 30 },
  { kind: 'freight', out: 91, along: -90, width: 38, length: 70, from: 0, to: 20 },
  { kind: 'tank', out: 84, along: 160, width: 22, length: 22, from: 0, to: 24 },
  { kind: 'tank', out: 84, along: 188, width: 22, length: 22, from: 0, to: 24 },
  { kind: 'portal', out: PUMP_LANE, along: -PORTAL, width: 22, length: PORTAL_LENGTH, from: 0, to: 20 },
  { kind: 'portal', out: PUMP_LANE, along: PORTAL, width: 22, length: PORTAL_LENGTH, from: 0, to: 20 },
]
const NEEDS = { pump: 'fuel', canopy: 'fuel', tank: 'fuel', shop: 'shop', garage: 'garage', freight: 'freight', portal: null } as const

/** What is built at a stop: a building for each counter it has. */
export const structuresAt = ({ services }: Pick<Station, 'services'>): Structure[] =>
  all.filter(({ kind }) => NEEDS[kind] === null || services.includes(NEEDS[kind]))

const smooth = (t: number): number => t * t * (3 - 2 * t)

/** One call at the pumps, start to finish, and how long of it is spent there. */
const CALL_MS = 44_000
const PUMPING_MS = 16_000
const CALLERS: readonly VehicleModelId[] = ['shuttle', 'van', 'runabout', 'courier', 'coupe', 'rescue-tender']
const HAULERS: readonly VehicleModelId[] = ['ore-double', 'container-rig', 'box-hauler', 'reefer', 'tanker']

/** Where a caller at the pumps is, and how fast it is going: in from one ramp, a while at the pump, out by the other. */
function caller(ms: number): { along: number; speed: number } {
  const drive = (CALL_MS - PUMPING_MS) / 2
  const pump = 40
  const [from, to, t] = ms < drive ? [-PORTAL, pump, ms / drive] : ms < drive + PUMPING_MS ? [pump, pump, 0] : [pump, PORTAL, (ms - drive - PUMPING_MS) / drive]
  return { along: from + (to - from) * smooth(t), speed: ((to - from) * 6 * t * (1 - t)) / (drive / 1000) }
}

/**
 * Everyone at a stop, by the flight's clock: a call at the pumps that comes and
 * goes, a hauler laid up, something at the garage and something at the shop.
 * The same for the same stop at the same moment, in either view.
 */
export function yardVehicles(route: FlightRoute, station: Station, elapsedMs: number): TrafficVehicle[] {
  const berth = berthLateral(route)
  const world = station.exit.distance < route.length / 2 ? route.fromId : route.toId
  const base = hashString(`yard:${route.id}:${station.exitId}`)
  const pick = <T>(from: readonly T[], turn: number): T => from[(base + turn * 7) % from.length]
  const put = (nth: number, id: VehicleModelId, out: number, along: number, key: string, speed = 0): TrafficVehicle => {
    const model = VEHICLE_MODELS[id]
    const lateral = berth + out * route.road.outward
    return {
      id: 600_000 + nth,
      kind: model.kind,
      model: id,
      livery: pickLivery(id, world, key),
      distance: station.berthDistance + along,
      lateral,
      lane: null,
      speed,
      length: modelLength(model),
      opposing: false,
      braking: false,
      home: world,
      ...(model.trailers.length > 0 ? { units: unitsOf(model, lateral) } : {}),
    }
  }
  const call = Math.floor(elapsedMs / CALL_MS)
  const at = caller(elapsedMs - call * CALL_MS)
  const visitor = put(0, pick(CALLERS, call), PUMP_LANE, at.along, `${base}:${call}`, at.speed)
  visitor.braking = at.along < 40 && at.along > -60 && at.speed > 1
  const there = [visitor]
  if (station.services.includes('freight')) there.push(put(1, pick(HAULERS, 0), ROW, -92, `${base}:h`))
  if (station.services.includes('shop')) there.push(put(2, 'coupe', ROW, 0, `${base}:s`), put(3, 'commuter-bus', ROW, 28, `${base}:b`))
  if (station.services.includes('garage')) there.push(put(4, 'flatbed', ROW, 104, `${base}:g`))
  return there
}

export interface CrewSpot {
  out: number
  along: number
  /** Above the yard. */
  height: number
}

/** The maintenance drones at the garage, going round whatever is in for repair. */
export function crewAt({ services }: Pick<Station, 'services'>, elapsedMs: number): CrewSpot[] {
  if (!services.includes('garage')) return []
  return [0, 1, 2].map((i) => {
    const turn = elapsedMs / 4200 + (i * Math.PI * 2) / 3
    return { out: ROW + Math.sin(turn) * 12, along: 104 + Math.cos(turn) * 28, height: 9 + 4 * Math.sin(turn * 2 + i) }
  })
}

// --- On the way there -----------------------------------------------------------

export interface ApproachSign {
  distance: number
  name: string
  /** `3 km`, or `600 m`. */
  away: string
  /** What the pump charges a unit: the same on every visit. */
  price: string | null
  has: string
}

const AWAY = (metres: number): string => (metres >= 1000 ? `${Number((metres / 1000).toFixed(1))} km` : `${Math.round(metres / 50) * 50} m`)

/** Boards for a stop: when its exit first shows, and once more close to. */
export function approachSigns(route: FlightRoute, station: Station): ApproachSign[] {
  const { exit, name, services } = station
  const price = services.includes('fuel') ? fmtPrice(depotPrice(route, station)) : null
  const has = services.filter((s) => s !== 'fuel').map((s) => s.toUpperCase()).join('  ')
  return [exit.signDistance, exit.distance - 1000]
    .filter((distance, i, both) => distance > 0 && (i === 0 || distance > both[0] + 400))
    .map((distance) => ({ distance, name, away: AWAY(exit.distance - distance), price, has }))
}

/** How far off anyone at a stop can be made out. */
const IN_SIGHT = 3000

/** Everyone at any stop in sight of the ship. None on the first roads, whose stops are as they were. */
export function yardsNear(route: FlightRoute, now: { distance: number; elapsedMs: number }): TrafficVehicle[] {
  if (route.rules !== 'keep-left') return []
  return stationsOn(route)
    .filter((station) => Math.abs(station.berthDistance - now.distance) < IN_SIGHT)
    .flatMap((station) => yardVehicles(route, station, now.elapsedMs))
}
