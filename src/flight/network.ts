import { PLANETS, distanceBetween } from '../data/gameData'
import { exitCountFor, scheduledSeconds, stationExitNumber } from './route'

/**
 * What makes one highway different from another, written once per world rather
 * than once per road. A road between two worlds takes its character from both:
 * each end of it carries the traffic of the nearer port. All 72 directed
 * journeys are built from these nine entries.
 */

/** The kinds of ship that travel the road. Tugs stay beside their port. */
export type RoadKind = 'bulk' | 'freighter' | 'liner' | 'courier'

export interface PortProfile {
  /** What the approach looks like, for whoever draws it. */
  landmark: string
  /** The traffic the world is known for. */
  activity: string
  /** A word of this world's own, for naming the stops near it. */
  stationWord: string
  /** How often each kind is the lone ship met near this world. Weights, not percentages. */
  mix: Record<RoadKind, number>
  /** Shifts the road near this world one step quieter (-1) or busier (+1). */
  busy: -1 | 0 | 1
  /** How often convoys form near this world, against the usual: 1 is usual, 0 never. Lone ships take their place. */
  convoys: number
  /** What a convoy from here is made of, and the fewest and most ships in one. */
  convoyKind: 'bulk' | 'freighter'
  /**
   * What is found overtaking a slow ship here, shutting both through lanes for
   * a while: another of the convoy kind, or a liner where haulage is not the main trade.
   */
  overtaker: 'bulk' | 'freighter' | 'liner'
  convoy: [number, number]
  /** Added to the number of ships queueing for this port. */
  queue: number
  /** Tugs working beside the port, and how briskly: 1 is usual, less is slower. */
  tugs: number
  tugPace: number
  /** What eases out of the slip ahead of a departing ship, if anything does. */
  hauler: 'bulk' | 'freighter' | 'liner' | null
}

export const PORTS: Readonly<Record<string, PortProfile>> = {
  eden: {
    landmark: 'Farm cylinders and green cloud cover',
    activity: 'Refrigerated freighters',
    stationWord: 'Granary',
    mix: { bulk: 1, freighter: 5, liner: 2, courier: 1 },
    busy: 0,
    convoys: 1,
    convoyKind: 'freighter',
    overtaker: 'freighter',
    convoy: [3, 3],
    queue: 0,
    tugs: 2,
    tugPace: 1,
    hauler: 'freighter',
  },
  ironreach: {
    landmark: 'Amber rings and ore elevators',
    activity: 'Slow tugs',
    stationWord: 'Amber',
    mix: { bulk: 6, freighter: 2, liner: 1, courier: 1 },
    busy: 0,
    convoys: 1.2,
    convoyKind: 'bulk',
    overtaker: 'bulk',
    convoy: [3, 4],
    queue: 1,
    tugs: 5,
    tugPace: 0.5,
    hauler: 'bulk',
  },
  straton: {
    landmark: 'Layers of city lights and high-level crossings',
    activity: 'Dense commuter traffic',
    stationWord: 'Skyline',
    mix: { bulk: 1, freighter: 1, liner: 4, courier: 4 },
    busy: 1,
    convoys: 0,
    convoyKind: 'freighter',
    overtaker: 'liner',
    convoy: [3, 4],
    queue: 1,
    tugs: 3,
    tugPace: 1,
    hauler: 'freighter',
  },
  nextera: {
    landmark: 'Blue research arrays and clean white gantries',
    activity: 'Fast couriers',
    stationWord: 'Array',
    mix: { bulk: 1, freighter: 1, liner: 2, courier: 6 },
    busy: 0,
    convoys: 0,
    convoyKind: 'freighter',
    overtaker: 'liner',
    convoy: [3, 3],
    queue: 0,
    tugs: 2,
    tugPace: 1,
    hauler: 'freighter',
  },
  aurelia: {
    landmark: 'A gold ring and violet shadow',
    activity: 'Stately passenger liners',
    stationWord: 'Gilded',
    mix: { bulk: 1, freighter: 1, liner: 7, courier: 2 },
    busy: 0,
    convoys: 0.2,
    convoyKind: 'freighter',
    overtaker: 'liner',
    convoy: [3, 3],
    queue: 0,
    tugs: 2,
    tugPace: 1,
    hauler: 'liner',
  },
  korbant: {
    landmark: 'Rust canyons and loading arms',
    activity: 'Long mineral trains',
    stationWord: 'Canyon',
    mix: { bulk: 6, freighter: 3, liner: 1, courier: 1 },
    busy: 0,
    convoys: 1.5,
    convoyKind: 'bulk',
    overtaker: 'bulk',
    convoy: [4, 5],
    queue: 1,
    tugs: 3,
    tugPace: 1,
    hauler: 'bulk',
  },
  vorgon: {
    landmark: 'Furnace glow and heavy industrial trusses',
    activity: 'Tankers',
    stationWord: 'Furnace',
    mix: { bulk: 3, freighter: 6, liner: 0, courier: 1 },
    busy: 0,
    convoys: 1,
    convoyKind: 'freighter',
    overtaker: 'freighter',
    convoy: [3, 4],
    queue: 1,
    tugs: 3,
    tugPace: 1,
    hauler: 'freighter',
  },
  drax: {
    landmark: 'A small beacon chain and red dust',
    activity: 'A lonely frontier berth',
    stationWord: 'Beacon',
    mix: { bulk: 2, freighter: 2, liner: 0, courier: 1 },
    busy: -1,
    convoys: 0.5,
    convoyKind: 'bulk',
    overtaker: 'bulk',
    convoy: [3, 3],
    queue: -3,
    tugs: 0,
    tugPace: 1,
    hauler: null,
  },
  telos: {
    landmark: 'Turquoise cloud bands and orbital fisheries',
    activity: 'Produce ships',
    stationWord: 'Tidewater',
    mix: { bulk: 1, freighter: 6, liner: 2, courier: 1 },
    busy: 0,
    convoys: 1,
    convoyKind: 'freighter',
    overtaker: 'freighter',
    convoy: [3, 3],
    queue: 0,
    tugs: 3,
    tugPace: 1,
    hauler: 'freighter',
  },
}

/** A world this table does not know yet flies as an ordinary one. */
const PLAIN_PORT: PortProfile = {
  landmark: '',
  activity: '',
  stationWord: 'Waypoint',
  mix: { bulk: 3, freighter: 3, liner: 2, courier: 2 },
  busy: 0,
  convoys: 1,
  convoyKind: 'bulk',
  overtaker: 'bulk',
  convoy: [3, 4],
  queue: 0,
  tugs: 2,
  tugPace: 1,
  hauler: 'bulk',
}

export const portProfile = (planetId: string): PortProfile => PORTS[planetId] ?? PLAIN_PORT

export type StationService = 'fuel' | 'garage' | 'shop' | 'freight'

/** A service stop on a road, in the shape the station service reads. */
export interface StationPlan {
  name: string
  services: readonly StationService[]
  /** Which exit it is at, counted from 1, coming from the first world named in the key. */
  exit: number
}

/** Stops named by hand. Every other road names its own from the worlds it joins. */
const NAMED_STATIONS: Readonly<Record<string, string>> = {
  'eden|ironreach': 'Halfway Orbital',
}

/** Enough for a world to be the nearer end of every one of its eight roads. */
const STATION_NOUNS = ['Halt', 'Depot', 'Orbital', 'Yard', 'Landing', 'Cross', 'Rest', 'Gate', 'Anchorage'] as const

/**
 * The service stops on every road, keyed `a|b` with the worlds in the order
 * `PLANETS` lists them. One stop on each road of three light years or more, at
 * the exit nearest the middle, selling fuel and repairs; the shortest hops are
 * over before a stop would be worth the detour.
 */
export const STATION_PLANS: Readonly<Record<string, readonly StationPlan[]>> = (() => {
  const plans: Record<string, StationPlan[]> = {}
  // Each world's stops take the nouns in turn, so no two stops share a name.
  const taken = new Map<string, number>()
  PLANETS.forEach((a, i) => {
    PLANETS.slice(i + 1).forEach((b) => {
      const key = `${a.id}|${b.id}`
      const ly = distanceBetween(a, b)
      const exits = exitCountFor(scheduledSeconds(ly) * 1000)
      const exit = stationExitNumber(ly, exits)
      if (exit === null) {
        plans[key] = []
        return
      }
      // Named for the nearer world; a stop exactly half way takes the first.
      const nearer = exit - 0.5 <= exits / 2 ? a : b
      let name = NAMED_STATIONS[key]
      if (!name) {
        const turn = taken.get(nearer.id) ?? 0
        taken.set(nearer.id, turn + 1)
        name = `${portProfile(nearer.id).stationWord} ${STATION_NOUNS[turn % STATION_NOUNS.length]}`
      }
      plans[key] = [{ name, services: ['fuel', 'garage'], exit }]
    })
  })
  return plans
})()
