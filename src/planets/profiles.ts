import type { CommodityId } from '../types/game'

/**
 * The authored side of a world: flavour that nothing in the game reads back.
 * Name, type, population and description stay in `PLANET_MAP`, and nothing here
 * changes a price, a law or a flight.
 */
export interface PlanetLore {
  readonly history: string
  readonly habitat: string
  readonly administration: string
  readonly living: string
  readonly landmarks: readonly string[]
}

export interface PlanetProfile {
  readonly lore: PlanetLore
  /** The structural pattern of the world's trade, never a promise of margin. */
  readonly exports: readonly CommodityId[]
  readonly imports: readonly CommodityId[]
}

/** The pilot worlds. A world missing here has no overview. */
export const PLANET_PROFILES: Readonly<Record<string, PlanetProfile>> = {
  eden: {
    lore: {
      history:
        'The first orchards grew in the wheel above the equator. By the time the floodplains could feed a city, three generations of gardeners had lived without rain. The wheel still keeps a cutting of every fruit tree planted on the surface.',
      habitat: 'Temperate: open water, river deltas and farmed plains under a thin mint haze.',
      administration: 'A council of growers.',
      living: 'Towns follow the rivers, and the night side shows them as scattered lights.',
      landmarks: ['Spoked greenhouse wheel', 'Relay satellite', 'Produce carriers'],
    },
    exports: ['food', 'water'],
    imports: ['electronics', 'medicine'],
  },
  ironreach: {
    lore: {
      history:
        'The first miners bolted a loading ring to the rock before they built their quarters. They slept aboard the freighters queueing for ore. Every shift still begins with three amber flashes from the oldest gantry.',
      habitat: 'An airless asteroid: pitted rock, terraced cuts and sealed habitats.',
      administration: 'An assembly of miners.',
      living: 'Home and work are under the same seals, lit amber around the clock.',
      landmarks: ['Ring docks', 'Ore gantries', 'Tug and ore barge'],
    },
    exports: ['metals', 'fuel'],
    imports: ['food', 'water'],
  },
}
