import { EVENT_WARNING, type RoadEvent } from './conditions'
import type { ContactVehicle } from './contact'
import { heightAt, laneCentre, laneOpen, sectionAt, type Road } from './road'
import type { FlightRoute } from './route'
import type { TrafficVehicle } from './traffic'
import { VEHICLE_MODELS, type VehicleModelId } from './vehicles'

/**
 * What happens on the road after a collision (#54), as data for whoever draws
 * it. All of it follows from the record and the time since, so it is the same
 * in every view and carries on from the same place after a reload. None of it
 * decides anything: port, bill and day are `recoveryService`'s, and skipping
 * the rest of this gives the same ones.
 */

export type RecoveryStageId = 'impact' | 'hazards' | 'police' | 'medics' | 'hook-up' | 'tow'

export interface RecoveryStage {
  id: RecoveryStageId
  /** Ms after the contact at which it starts. */
  at: number
  /** For a caption, and for a view with no picture at all. */
  text: string
}

export const RECOVERY_STAGES: readonly RecoveryStage[] = [
  { id: 'impact', at: 0, text: 'Collision. Both trucks are coming to a stop.' },
  { id: 'hazards', at: 2_500, text: 'Hazard lights on. The lanes here are shut and traffic is being sent round.' },
  { id: 'police', at: 7_000, text: 'Space Patrol has arrived and is taking the details.' },
  { id: 'medics', at: 12_000, text: 'The rescue crew is checking everyone. Nobody is badly hurt.' },
  { id: 'hook-up', at: 17_000, text: 'The recovery truck is making fast to your cab.' },
  { id: 'tow', at: 23_000, text: 'Under tow.' },
]
/** The whole of it, if nobody skips. */
export const RECOVERY_MS = 28_000

export interface RecoveryProgress {
  stage: RecoveryStageId
  index: number
  text: string
  /** 0 to 1 through this stage, and through all of them. */
  part: number
  progress: number
  remainingMs: number
}

export function recoveryAt(ms: number): RecoveryProgress {
  const at = Math.min(RECOVERY_MS, Math.max(0, ms))
  let index = 0
  while (index + 1 < RECOVERY_STAGES.length && RECOVERY_STAGES[index + 1].at <= at) index++
  const { id, text, at: start } = RECOVERY_STAGES[index]
  const end = RECOVERY_STAGES[index + 1]?.at ?? RECOVERY_MS
  return { stage: id, index, text, part: (at - start) / (end - start), progress: at / RECOVERY_MS, remainingMs: RECOVERY_MS - at }
}

// --- On the road ----------------------------------------------------------------

/** How long the two ships take to slide to a stop. The record keeps the point of contact. */
export const SLIDE_MS = 1_500

/** Metres slid since the contact by something doing `speed` then, slowing evenly to rest. */
export function slideAt(speed: number, ms: number): number {
  const t = Math.min(SLIDE_MS, Math.max(0, ms)) / 1000
  return Math.max(0, speed) * (t - (t * t) / (2 * (SLIDE_MS / 1000)))
}

/** A collision as the road needs it. */
export interface CrashScene {
  id: string
  /** Where the ship was touched, its lane, and how fast it was going. */
  distance: number
  lane: number
  lateral: number
  speed: number
  other: ContactVehicle
  /** Time since. */
  ms: number
}

/** Vehicle ids for what is put on the road here, clear of every other kind. */
const CREW_ID = 9_000_000
export const WRECK_ID = CREW_ID + 9

/** In line ahead of the nose, where nothing else can be: the recovery ship nearest, to take the tow. */
const CREW: readonly { id: number; model: VehicleModelId; stage: RecoveryStageId }[] = [
  { id: CREW_ID + 3, model: 'maintenance-rig', stage: 'hook-up' },
  { id: CREW_ID + 1, model: 'patrol-cruiser', stage: 'police' },
  { id: CREW_ID + 2, model: 'rescue-tender', stage: 'medics' },
]
const CREW_GAP = 25
/** Each comes down from this far above the road, in this long. */
const CREW_DROP = 90
const CREW_MS = 4_000
/** Where the lanes could not be shut they stay this far up, clear of whatever drives through. */
const HOVER = 26
/** Road shut behind and ahead of the two ships. */
const SHUT_BEHIND = 220
const SHUT_AHEAD = 280

/** The other vehicle, standing where the two of them stopped. */
export function wreckOf(route: FlightRoute, scene: CrashScene): TrafficVehicle {
  const { other } = scene
  return {
    ...scenery(route, WRECK_ID, other.distance + slideAt(scene.speed, scene.ms), other.lane, other.kind, other.length, other.width),
    lateral: other.lateral,
    ...(other.model ? { model: other.model, tall: VEHICLE_MODELS[other.model].body.height } : {}),
    ...(other.livery ? { livery: other.livery as TrafficVehicle['livery'] } : {}),
    speed: scene.ms < SLIDE_MS ? scene.speed * (1 - scene.ms / SLIDE_MS) : 0,
    braking: scene.ms < SLIDE_MS,
  }
}

function scenery(route: FlightRoute, id: number, distance: number, lane: number, kind: TrafficVehicle['kind'], length: number, width: number): TrafficVehicle {
  return {
    id, kind, distance, lateral: laneCentre(route.road, lane), lane, speed: 0, length, width,
    opposing: false, braking: false, parked: true,
    level: sectionAt(route.road, distance).level, height: heightAt(route.road, distance),
  }
}

/** Police, rescue and recovery ships, each from the stage it arrives in. `road` is the road with its shut lanes. */
export function crewAt(route: FlightRoute, road: Road, scene: CrashScene): TrafficVehicle[] {
  const { other } = scene
  let at = Math.max(scene.distance + 45, other.distance + other.length / 2) + slideAt(scene.speed, SLIDE_MS)
  return CREW.flatMap(({ id, model, stage }) => {
    const { kind, body } = VEHICLE_MODELS[model]
    const middle = at + CREW_GAP + body.length / 2
    at = middle + body.length / 2
    const since = scene.ms - RECOVERY_STAGES.find((s) => s.id === stage)!.at
    if (since < 0 || at > route.length) return []
    const left = Math.max(0, 1 - since / CREW_MS) ** 2
    const shut = !laneOpen(road, scene.lane, middle)
    return [{
      ...scenery(route, id, middle, scene.lane, kind, body.length, body.width),
      model,
      tall: body.height,
      height: heightAt(route.road, middle) + (shut ? 0 : HOVER) + CREW_DROP * left,
    }]
  })
}

/** The lanes shut round it: from the nearer edge of the road across both ships. `withClosures` always leaves one open. */
export function closureFor(route: FlightRoute, scene: CrashScene): RoadEvent {
  const { road } = route
  const start = Math.max(0, Math.min(scene.distance, scene.other.distance) - SHUT_BEHIND)
  const { lanes } = sectionAt(road, scene.distance)
  // Counted in from the slow side, as `shut` is.
  const places = [scene.lane, scene.other.lane].map((lane) => Math.min(lanes - 1, Math.max(0, road.slow - lane)))
  const fromSlow = Math.max(...places) + 1
  const fromFast = lanes - Math.min(...places)
  return {
    id: scene.id,
    kind: 'incident',
    start,
    end: Math.min(route.length, Math.max(scene.distance, scene.other.distance) + slideAt(scene.speed, SLIDE_MS) + SHUT_AHEAD),
    shut: fromSlow <= fromFast ? [fromSlow, 0] : [0, fromFast],
    warnAt: Math.max(0, start - EVENT_WARNING),
    clearsAtMs: null,
    delayS: 0,
    label: 'Collision ahead',
    attended: true,
  }
}
