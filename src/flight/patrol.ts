import { PLANETS } from '../data/gameData'
import { quoteTripFuel } from '../services/propulsionService'
import { hashString } from '../utils/hash'
import { TICK_MS } from './constants'
import { FLAT_FINE, type DriveTrack, type Observer, type OffenceKind } from './enforcement'
import { canStopBetween, heightAt, sectionAt, sightLine } from './road'
import type { FlightRoute } from './route'

/**
 * Space Patrol: where the patrol ships sit, what they can see, and what an
 * offence costs. Pure rules. What the ship does about an offence is a
 * manoeuvre, and lives in manoeuvre.ts.
 *
 * The rule a player can be told in one sentence: hold more than 5% over the
 * limit, at the controls, for three seconds in front of a patrol, and it pulls
 * you over. The autopilot never does, so it is never fined.
 */

/** How far over the limit counts as speeding. Exactly 5% over does not. */
export const SPEEDING_TOLERANCE = 0.05
/** How long one patrol has to watch it, without a break. The warning shows throughout. */
export const WITNESS_MS = 3_000
/** How far a patrol sees, up and down the road, in metres. */
export const PATROL_RANGE = 1_000
/** How far ahead of its range a patrol can be announced. */
export const PATROL_NOTICE = 1_000

/** Roughly one patrol position for every this much open cruise, and at least one. */
export const PATROL_SPACING_MS = 120_000
/** How often a position has a patrol at it. */
export const PATROL_CHANCE_PERCENT = 65

/** The fine at the edge of the tolerance, and at `FINE_FULL_EXCESS` over and beyond. */
export const FINE_MIN = 5
export const FINE_MAX = 25
/** 20% over is as fast as a ship can cruise: MAX_PACE.cruise against the limit. */
export const FINE_FULL_EXCESS = 0.2

/** Flying time after an offence is dealt with before another can be witnessed. */
export const OFFENCE_COOLDOWN_MS = 30_000

/** A patrol ship holding station beside the road. Drawn from the seed, never saved. */
export interface Patrol {
  id: string
  distance: number
  /** The stretch of road it can see. It never reaches into a tunnel or onto another level. */
  from: number
  to: number
  /** The deck it stands beside and its height above the road's datum, on a road that has levels. */
  level?: number
  height?: number
}

export interface Offence {
  /** Numbered along the flight, so the same offence is always the same id. */
  id: string
  patrolId: string
  /** The fastest the ship was seen to go, and the limit there, in m/s. */
  speed: number
  speedLimit: number
  /** Where on the road it was confirmed. */
  distance: number
  /** Left out, it is speeding seen by a patrol. */
  kind?: OffenceKind
  observer?: Observer
  /** Metres of clearance given, the lane, and the flight time: what was recorded. */
  gap?: number
  lane?: number
  atMs?: number
}

/** What came of an offence. One each, ever. */
export interface FineReceipt {
  offenceId: string
  patrolId: string
  speed: number
  speedLimit: number
  /** The going rate for that speed. */
  assessed: number
  /** What was charged. Zero is a warning. */
  charged: number
  /** Where it was handed over: at the roadside, on docking if there was no room to stop, or posted by a camera or radar. */
  at: 'roadside' | 'port' | 'camera' | 'radar'
  kind?: OffenceKind
  gap?: number
  lane?: number
  atMs?: number
}

export interface PatrolWatch {
  patrolId: string
  /** How long it has watched the ship speed, unbroken. */
  ms: number
  speed: number
  speedLimit: number
}

/** Plain JSON, saved with the flight. */
export interface PatrolState {
  /** Patrols watching the ship speed right now. Each one counts for itself. */
  watches: PatrolWatch[]
  /** A confirmed offence that has no receipt yet. */
  offence: Offence | null
  offences: number
  cooldownMs: number
  /** Set by an offence, cleared by the first moment at a legal speed. */
  mustComply: boolean
  receipts: FineReceipt[]
  /** See `DriveTrack`. Keep-left roads only, and never saved. */
  track?: DriveTrack
}

export function createPatrolState(): PatrolState {
  return { watches: [], offence: null, offences: 0, cooldownMs: 0, mustComply: false, receipts: [] }
}

/** How much shoulder a patrol ship takes up, each way from where it stands. */
const PATROL_BERTH = 150

/**
 * The patrols on one journey. The same seed and road always give the same
 * ones, so there is nothing to save and nothing a reload can reroll. Each sees
 * only open cruise, clear of both ports. A road's patrol stretch always has one
 * in it; anywhere else it is a matter of chance.
 */
export function placePatrols(route: FlightRoute, seed: number): Patrol[] {
  const open = route.profile[2]
  const slots = Math.max(1, Math.round((open.endMs - open.startMs) / PATROL_SPACING_MS))
  const share = (open.endDistance - open.startDistance) / slots
  const room = Math.max(0, share - 2 * PATROL_RANGE)
  const roomFrom = (slot: number): number => open.startDistance + slot * share + (share - room) / 2
  // Each patrol stretch belongs to the position with most of its room inside it.
  const beats = route.stages
    .filter((stage) => stage.kind === 'patrol')
    .map((stage) =>
      Array.from({ length: slots }, (_, slot) => {
        const start = Math.max(stage.start, roomFrom(slot))
        return { slot, start, length: Math.min(stage.end, roomFrom(slot) + room) - start }
      }).reduce((best, next) => (next.length > best.length ? next : best)),
    )
    .filter((beat) => beat.length > 0)
  const patrols: Patrol[] = []
  for (let i = 0; i < slots; i++) {
    const key = `patrol@${route.id}@${seed}~${i}`
    const beat = beats.find((stretch) => stretch.slot === i)
    if (!beat && hashString(`${key}:here`) % 100 >= PATROL_CHANCE_PERCENT) continue
    const along = (hashString(`${key}:where`) % 1000) / 1000
    const { start, length } = beat ?? { start: roomFrom(i), length: room }
    let distance = start + along * length
    if (route.rules !== 'v7') {
      // It needs a hard shoulder to stand on: the nearest place in its stretch that has one.
      const stands = (d: number): boolean => canStopBetween(route.road, d - PATROL_BERTH, d + PATROL_BERTH)
      for (let step = 0; step <= 40 && !stands(distance); step++) {
        const reach = Math.ceil(step / 2) * 250 * (step % 2 ? 1 : -1)
        const tried = Math.min(start + length, Math.max(start, start + along * length + reach))
        if (stands(tried)) distance = tried
      }
      if (!stands(distance)) continue
    }
    const [seenFrom, seenTo] = route.rules === 'v7' ? [0, route.length] : sightLine(route.road, distance)
    patrols.push({
      id: `patrol-${i + 1}`,
      distance,
      from: Math.max(open.startDistance, seenFrom, distance - PATROL_RANGE),
      to: Math.min(open.endDistance, seenTo, distance + PATROL_RANGE),
      ...(route.rules === 'v7'
        ? {}
        : { level: sectionAt(route.road, distance).level, height: heightAt(route.road, distance) }),
    })
  }
  return patrols
}

/** The next patrol, once it is near enough to announce, until the ship leaves its range. */
export function patrolAhead(patrols: readonly Patrol[], distance: number): Patrol | null {
  return patrols.find((p) => distance >= p.from - PATROL_NOTICE && distance <= p.to) ?? null
}

/** More than the tolerance over. The hair of slack keeps rounding out of the courtroom. */
export function isSpeeding(speed: number, speedLimit: number): boolean {
  return speed > speedLimit * (1 + SPEEDING_TOLERANCE) + 1e-6
}

/** What one moment of flying looks like from outside. */
export interface Observed {
  manual: boolean
  distance: number
  speed: number
  speedLimit: number
}

/**
 * One tick of watching. Returns the state it was given when nothing changed.
 *
 * Slowing down, leaving a patrol's range or handing over to the autopilot all
 * clear the count. Once it completes, the offence is in the state and none of
 * those can take it back. Several patrols can be counting at once, but the
 * first to finish makes the one offence and clears the rest.
 */
export function watchSpeed(state: PatrolState, patrols: readonly Patrol[], now: Observed): PatrolState {
  if (state.offence) return state
  const speeding = isSpeeding(now.speed, now.speedLimit)
  let next = state
  if (state.cooldownMs > 0) next = { ...next, cooldownMs: Math.max(0, state.cooldownMs - TICK_MS) }
  if (state.mustComply && !speeding) next = { ...next, mustComply: false }

  const seenBy =
    now.manual && speeding && next.cooldownMs === 0 && !next.mustComply
      ? patrols.filter((p) => now.distance >= p.from && now.distance <= p.to)
      : []
  if (seenBy.length === 0) return next.watches.length === 0 ? next : { ...next, watches: [] }

  const watches = seenBy.map((patrol): PatrolWatch => {
    const before = next.watches.find((w) => w.patrolId === patrol.id)
    // Keep the worst moment, with the limit that applied to it.
    const worst =
      before && before.speed / before.speedLimit > now.speed / now.speedLimit
        ? { speed: before.speed, speedLimit: before.speedLimit }
        : { speed: now.speed, speedLimit: now.speedLimit }
    return { patrolId: patrol.id, ms: (before?.ms ?? 0) + TICK_MS, ...worst }
  })
  const done = watches.find((w) => w.ms >= WITNESS_MS)
  if (!done) return { ...next, watches }
  const offences = next.offences + 1
  return {
    ...next,
    watches: [],
    offences,
    mustComply: true,
    offence: {
      id: `offence-${offences}`,
      patrolId: done.patrolId,
      speed: done.speed,
      speedLimit: done.speedLimit,
      distance: now.distance,
    },
  }
}

/** What an offence costs, whatever it was for, to somebody who can pay. */
export const assessedFine = ({ kind, speed, speedLimit }: Pick<Offence, 'kind' | 'speed' | 'speedLimit'>): number =>
  kind && kind !== 'speed' ? FLAT_FINE[kind] : fineFor(speed, speedLimit)

/** The going rate, in whole credits, before anyone looks in the player's wallet. */
export function fineFor(speed: number, speedLimit: number): number {
  const excess = speed / speedLimit - 1
  const share = (excess - SPEEDING_TOLERANCE) / (FINE_FULL_EXCESS - SPEEDING_TOLERANCE)
  return Math.round(FINE_MIN + (FINE_MAX - FINE_MIN) * Math.min(1, Math.max(0, share)))
}

/** The player's cash, and how much of it they need to leave the next port. */
export interface Wallet {
  credits: number
  /** See `cheapestFuelOut`. */
  fuelReserve: number
}

/**
 * The least cash it takes to leave a planet, after the fuel already in the
 * tank. This journey's own fuel was paid at departure, so this is all a fine
 * has to protect.
 */
export function cheapestFuelOut(planetId: string, engineLevel: number, stored: number): number {
  const costs = PLANETS.filter((p) => p.id !== planetId).map(
    (p) => quoteTripFuel({ fromId: planetId, toId: p.id, engineLevel, stored }).cashDue,
  )
  return Math.min(...costs)
}

/** What a fine comes to: never more than the player has, and nothing if paying would strand them. */
export function affordableFine(assessed: number, wallet: Wallet): number {
  const charged = Math.min(assessed, Math.max(0, Math.floor(wallet.credits)))
  return wallet.credits - charged < wallet.fuelReserve ? 0 : charged
}

/**
 * Writes the receipt for the open offence and starts the cooldown. The offence
 * goes in the same step the receipt appears, so a second call finds nothing to
 * charge. Whoever holds the credits takes `receipt.charged` off them in the
 * same save.
 */
export function settleOffence(
  state: PatrolState,
  wallet: Wallet,
  at: FineReceipt['at'],
): { state: PatrolState; receipt: FineReceipt | null } {
  const { offence } = state
  if (!offence) return { state, receipt: null }
  const { kind, gap, lane, atMs } = offence
  const assessed = assessedFine(offence)
  const receipt: FineReceipt = {
    offenceId: offence.id,
    patrolId: offence.patrolId,
    speed: offence.speed,
    speedLimit: offence.speedLimit,
    assessed,
    charged: affordableFine(assessed, wallet),
    at,
    ...evidence({ kind, gap, lane, atMs }),
  }
  return {
    state: {
      ...state,
      offence: null,
      watches: [],
      cooldownMs: OFFENCE_COOLDOWN_MS,
      receipts: [...state.receipts, receipt],
    },
    receipt,
  }
}

/** The optional record of an offence, with what is absent or unreadable left out. */
function evidence(raw: Partial<Record<'kind' | 'gap' | 'lane' | 'atMs', unknown>>): Pick<Offence, 'kind' | 'gap' | 'lane' | 'atMs'> {
  const kinds: readonly unknown[] = ['speed', 'clearance', 'weaving', 'passed-left']
  return {
    ...(kinds.includes(raw.kind) ? { kind: raw.kind as OffenceKind } : {}),
    ...(num(raw.gap, 0) ? { gap: raw.gap } : {}),
    ...(num(raw.lane, 0) ? { lane: raw.lane } : {}),
    ...(num(raw.atMs, 0) ? { atMs: raw.atMs } : {}),
  }
}

const num = (v: unknown, low: number, high = Number.MAX_SAFE_INTEGER): v is number =>
  typeof v === 'number' && Number.isFinite(v) && v >= low && v <= high

const named = (v: unknown): v is string => typeof v === 'string' && v !== ''

const listed = (v: unknown): Record<string, unknown>[] =>
  Array.isArray(v) ? v.filter((entry) => entry !== null && typeof entry === 'object') : []

/** Patrol state read back from a save. Anything unreadable is dropped in the player's favour. */
export function restorePatrolState(raw: unknown): PatrolState {
  const fresh = createPatrolState()
  if (!raw || typeof raw !== 'object') return fresh
  const saved = raw as Partial<Record<keyof PatrolState, unknown>>

  const receipts: FineReceipt[] = []
  for (const r of listed(saved.receipts)) {
    if (!named(r.offenceId) || receipts.some((known) => known.offenceId === r.offenceId)) continue
    if (!num(r.speed, 0) || !num(r.speedLimit, 1) || !num(r.assessed, 0) || !num(r.charged, 0)) continue
    receipts.push({
      offenceId: r.offenceId,
      patrolId: named(r.patrolId) ? r.patrolId : '',
      speed: r.speed,
      speedLimit: r.speedLimit,
      assessed: r.assessed,
      charged: r.charged,
      at: r.at === 'port' || r.at === 'camera' || r.at === 'radar' ? r.at : 'roadside',
      ...evidence(r),
    })
  }

  const o = listed([saved.offence])[0]
  const offence: Offence | null =
    o && named(o.id) && num(o.speed, 0) && num(o.speedLimit, 1) && !receipts.some((r) => r.offenceId === o.id)
      ? {
          id: o.id,
          patrolId: named(o.patrolId) ? o.patrolId : '',
          speed: o.speed,
          speedLimit: o.speedLimit,
          distance: num(o.distance, 0) ? o.distance : 0,
          ...evidence(o),
        }
      : null

  const watches: PatrolWatch[] = []
  for (const w of listed(saved.watches)) {
    if (!named(w.patrolId) || !num(w.ms, 0, WITNESS_MS) || !num(w.speed, 0) || !num(w.speedLimit, 1)) continue
    watches.push({ patrolId: w.patrolId, ms: w.ms, speed: w.speed, speedLimit: w.speedLimit })
  }
  return {
    watches: offence ? [] : watches,
    offence,
    // Never lower than what is on record, or the next offence would reuse an id.
    offences: Math.max(num(saved.offences, 0) ? Math.floor(saved.offences) : 0, receipts.length + (offence ? 1 : 0)),
    cooldownMs: num(saved.cooldownMs, 0, OFFENCE_COOLDOWN_MS) ? saved.cooldownMs : 0,
    mustComply: saved.mustComply === true,
    receipts,
  }
}
