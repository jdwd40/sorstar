import { COMMODITIES } from '../../../data/gameData'
import type { FlightReadout } from '../../../flight'
import type { TankReading } from '../../../services/propulsionService'
import type { Cargo, CommodityId } from '../../../types/game'

/**
 * What the cockpit's instruments say (#91), worked out from the figures the
 * flight deck already has: the readout of the frame on show, the live ETA and
 * the game's cargo. Nothing here flies anything, reads a market or measures
 * fuel a second time. It only decides what the driver is told.
 */

// ---------------------------------------------------------------- speed

/** The top of the dial, m/s. Above every limit on the roads, with room for a pilot who is over it. */
export const DIAL_TOP = 400
/** Marks round the dial. */
export const DIAL_TICKS = 40

export interface SpeedReading {
  /** Whole m/s, as shown. */
  speed: number
  limit: number
  /** Whole m/s over the limit, 0 when inside it. */
  over: number
  /** A lower limit coming, and how far off it starts. Null when the next limit is no lower. */
  lower: { limit: number; metres: number } | null
  /** Where the needle and the limit mark sit, 0 to 1 round the dial. */
  needle: number
  limitMark: number
}

export function speedReading(now: Pick<FlightReadout, 'speed' | 'speedLimit' | 'upcomingLimit'>): SpeedReading {
  const speed = Math.max(0, Math.round(now.speed))
  const next = now.upcomingLimit
  return {
    speed,
    limit: now.speedLimit,
    over: Math.max(0, speed - now.speedLimit),
    lower: next && next.speedLimit < now.speedLimit ? { limit: next.speedLimit, metres: Math.max(0, next.distanceAhead) } : null,
    needle: Math.min(1, speed / DIAL_TOP),
    limitMark: Math.min(1, now.speedLimit / DIAL_TOP),
  }
}

/** A distance down the road, "850 m" or "1.2 km". */
export const fmtRoad = (metres: number): string => (metres < 1000 ? `${Math.round(metres)} m` : `${(metres / 1000).toFixed(1)} km`)

// ------------------------------------------------------------------ ETA

export type EtaReading =
  /** A clock running down to the dock. `heldS` is how much of it is delay still ahead. */
  | { kind: 'countdown'; ms: number; heldS: number }
  /** The clock stands still because the game does. */
  | { kind: 'paused'; ms: number }
  /** The patrol has the ship for a known time, and the trip goes on after it. */
  | { kind: 'held'; why: string; releaseMs: number; thenMs: number }
  /** Nobody can say when the ship moves again: it waits for the player, or for a tow. `thenMs` is the road left once it does, null when it will not fly on. */
  | { kind: 'open'; why: string; thenMs: number | null }
  | { kind: 'docked' }

type EtaNow = Pick<FlightReadout, 'docked' | 'holdingStopId' | 'crash' | 'roadside'>

/**
 * The time left to dock, or why there is none to give. A stop with no end to it
 * never shows as a countdown, and a clock that is not running never shows 0:00.
 */
export function etaReading(now: EtaNow, etaMs: number, heldS: number, paused: boolean): EtaReading {
  if (now.docked) return { kind: 'docked' }
  const road = now.roadside
  // A wreck waits for its tow, which takes it to a port that may not be the one booked.
  if (now.crash) return { kind: 'open', why: 'Waiting for recovery', thenMs: null }
  if (paused) return { kind: 'paused', ms: etaMs }
  if (road?.outOfFuel) return { kind: 'open', why: 'Out of fuel', thenMs: etaMs }
  if (road?.atBerth) return { kind: 'open', why: 'At the berth', thenMs: etaMs }
  if (road?.owned && road.owner === 'patrol' && road.patrolReleaseMs !== null)
    return { kind: 'held', why: 'Pulled over', releaseMs: Math.max(0, road.patrolReleaseMs), thenMs: etaMs }
  if (now.holdingStopId && !road?.owned) return { kind: 'open', why: 'Holding at a stop', thenMs: etaMs }
  return { kind: 'countdown', ms: etaMs, heldS: Math.max(0, heldS) }
}

// ----------------------------------------------------------------- fuel

/** Blocks in the fuel gauge. */
export const FUEL_SEGMENTS = 20

export type FuelState =
  /** Enough aboard to dock. */
  | 'ok'
  /** Not enough aboard, and an approved stop on the way makes up the rest. */
  | 'refuel'
  /** Not enough aboard and nothing planned: it runs out before the dock. */
  | 'short'
  /** The tank is empty. */
  | 'dry'

export interface FuelReading {
  /** Propulsion units in the tank now, fractions and all. Never the cargo named Fuel. */
  aboard: number
  capacity: number
  /** Blocks lit, of `FUEL_SEGMENTS`. A tank with anything in it lights at least one; only a full one lights them all. */
  lit: number
  state: FuelState
  /** Light-years the tank is good for at cruise. Null on a journey that does not meter its fuel. */
  rangeLy: number | null
  /** Units short of the dock, when `state` is 'short'. */
  shortBy: number
}

const EMPTY = 1e-6

function blocks(aboard: number, capacity: number): number {
  if (capacity <= 0 || aboard <= EMPTY) return 0
  if (aboard >= capacity - EMPTY) return FUEL_SEGMENTS
  return Math.min(FUEL_SEGMENTS - 1, Math.max(1, Math.round((aboard / capacity) * FUEL_SEGMENTS)))
}

/**
 * The tank. On a metered journey it is the readout's own gauge; on an older one
 * it is the tank the legacy helper read, passed in by whoever has the save.
 * Null when there is neither, and then no gauge is drawn.
 */
export function fuelReading(gauge: FlightReadout['fuel'], legacy?: TankReading | null): FuelReading | null {
  if (gauge) {
    const aboard = Math.max(0, gauge.aboard)
    const state: FuelState =
      aboard <= EMPTY ? 'dry' : gauge.arrival < -EMPTY ? 'short' : aboard + EMPTY < gauge.needed ? 'refuel' : 'ok'
    return {
      aboard,
      capacity: gauge.capacity,
      lit: blocks(aboard, gauge.capacity),
      state,
      rangeLy: gauge.range,
      shortBy: state === 'short' || state === 'dry' ? Math.max(0, -gauge.arrival) : 0,
    }
  }
  if (!legacy || legacy.capacity <= 0) return null
  const aboard = Math.max(0, legacy.aboard)
  // An older journey paid for its fuel at the gate: what is aboard always covers the trip.
  return { aboard, capacity: legacy.capacity, lit: blocks(aboard, legacy.capacity), state: 'ok', rangeLy: null, shortBy: 0 }
}

// ---------------------------------------------------------------- cargo

/** Goods listed before the rest are folded into "+N more". Two columns of three. */
export const CARGO_ROWS = 6
/** Up to this many goods get a line each; more go two to a line. */
export const CARGO_ONE_COLUMN = 3

export interface CargoLine {
  id: CommodityId
  name: string
  icon: string
  qty: number
}

export interface CargoReading {
  /** Every good aboard, in the market's order. */
  lines: CargoLine[]
  /** The ones on show with the list folded. */
  shown: CargoLine[]
  /** Goods not on show, and how many bays they fill. */
  more: number
  moreBays: number
  /** Bays filled, and the hold's size. `used + free` is `capacity` unless the hold is over-full. */
  used: number
  capacity: number
  free: number
  columns: 1 | 2
}

export function cargoReading(cargo: Cargo, capacity: number, open = false): CargoReading {
  const lines = COMMODITIES.flatMap(({ id, name, icon }) => {
    const qty = cargo[id] ?? 0
    return qty > 0 ? [{ id, name, icon, qty }] : []
  })
  const used = lines.reduce((sum, line) => sum + line.qty, 0)
  // Folding one good away to say "+1 more" takes the room the good would have had.
  const fold = !open && lines.length > CARGO_ROWS
  const shown = fold ? lines.slice(0, CARGO_ROWS - 1) : lines
  const rest = lines.slice(shown.length)
  return {
    lines,
    shown,
    more: rest.length,
    moreBays: rest.reduce((sum, line) => sum + line.qty, 0),
    used,
    capacity,
    free: Math.max(0, capacity - used),
    columns: lines.length > CARGO_ONE_COLUMN ? 2 : 1,
  }
}
