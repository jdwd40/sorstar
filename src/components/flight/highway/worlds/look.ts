import type { Group } from 'three'
import type { PlanetStyle } from '../../../ui/planetStyle'
import type { Kit } from '../kit'

export type Scatter = 'farm' | 'rock' | 'none'

/** Where a world hangs: across, up, and along, with its radius. */
export type SkyPlace = readonly [x: number, y: number, z: number, radius: number]

/**
 * One world's look: a file each in this folder, listed in `index.ts`.
 *
 * Everything is measured from the slip the ship berths in: x to its right, y
 * up, z back along the road an arriving ship came down (so -z is past the
 * berth). For a departure the port is turned end for end, which leaves the
 * through lanes on the left. Keep to parts that are the same back to front.
 *
 * Nothing may stand in these, which `verify-highway` flies through:
 * the slip (x -15 to 15), the apron (15 to 45, z -61 to 400), the through lanes
 * (-105 to -15, below y 24) and the oncoming road (-235 to -145, y 5 to 32),
 * the last two along the whole 1,300 m. Tugs work at x 90 to 180, about 30 m up.
 */
export interface WorldLook {
  sky: {
    arriving: SkyPlace
    /** Given as if turned with the port: +z is ahead of a departing ship. */
    leaving: SkyPlace
  }
  /** What drifts past beside the road near this world. */
  scatter: Scatter
  /** False for a berth with no hall behind it. */
  hall?: boolean
  /** Adds the port's own parts to `station`. Baked afterwards, one mesh per material. */
  build(kit: Kit, station: Group, style: PlanetStyle): void
}
