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

/**
 * A world missing here has no overview. Exports are cheaper there than usual and imports dearer: the
 * lists are what `planetTrade` reads from the prices, and `verify-trade` holds the two together.
 */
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
    imports: ['metals', 'luxury'],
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
    exports: ['metals'],
    imports: ['food', 'water'],
  },
  korbant: {
    lore: {
      history:
        'The first crews cut downward, because the canyon had already done half the digging. Rail came before roads, and the towns grew up beside the sidings. Miners still touch the stone arch for luck on the way to a first shift.',
      habitat: 'Dry rust canyons, with towns on the ledges below the rim.',
      administration: 'A board of mine and rail foremen.',
      living: 'Days run to the timetable of the ore trains.',
      landmarks: ['Stone arch', 'Ore trains', 'Loading arms'],
    },
    exports: ['metals', 'fuel'],
    imports: ['crystals', 'food', 'water'],
  },
  nextera: {
    lore: {
      history:
        'A single survey station stayed on after its survey was done. Laboratories gathered round it, and then the families of the people who worked in them. Every array is still set by hand to the first station’s line.',
      habitat: 'Clear blue skies over campuses and fields of research arrays.',
      administration: 'A senate of laboratory directors.',
      living: 'Quiet, orderly towns where the lamps burn late.',
      landmarks: ['White gantries', 'Research arrays', 'Great dish'],
    },
    exports: ['electronics', 'medicine'],
    imports: ['luxury', 'crystals'],
  },
  aurelia: {
    lore: {
      history:
        'The sector’s first charter was signed aboard a liner anchored here. The signers never quite went home, and built a capital to match their manners. The gold crown overhead was raised for the charter’s anniversary.',
      habitat: 'Violet dusks over terraces, gardens and white spires.',
      administration: 'An elected assembly, which the old families still fill.',
      living: 'Formal, bright and fond of an occasion.',
      landmarks: ['Gold crown station', 'White spires', 'Passenger liners'],
    },
    exports: ['luxury'],
    imports: ['crystals', 'medicine'],
  },
  vorgon: {
    lore: {
      history:
        'The first furnace was landed in pieces and lit before it had a roof. More were built around it, and the sky has been grey ever since. Its founders’ crew still keeps one flame that has never been let out.',
      habitat: 'Grey, hazy skies over foundry cities that glow at night.',
      administration: 'A works council of the big foundries.',
      living: 'Shifts change by siren, and the night is as busy as the day.',
      landmarks: ['Overhead trusses', 'Blast furnaces', 'Pouring crucible'],
    },
    exports: ['metals', 'fuel'],
    imports: ['medicine', 'electronics'],
  },
  drax: {
    lore: {
      history:
        'Drax-7 began as a fuel cache with a light on top of it. The first keeper stayed, and others followed who preferred not to be asked why. The beacons are theirs, set out one at a time.',
      habitat: 'Red dust, wide horizons and very little water.',
      administration: 'Whoever is keeping the berth, mostly by agreement.',
      living: 'Spread thin, slow to ask questions, and doors left unlocked.',
      landmarks: ['Beacon chain', 'Lone berth', 'Dome and mast'],
    },
    exports: ['crystals'],
    imports: ['luxury', 'electronics', 'medicine'],
  },
  straton: {
    lore: {
      history:
        'The first ring of laboratories filled within a year, so another was built above it. Nobody stopped building upward, and the lower levels became streets. Some residents have never seen the ground, and say they do not miss it.',
      habitat: 'A city in layers, with lit streets stacked above one another.',
      administration: 'A council of the resident corporations.',
      living: 'Crowded and quick, and never fully dark.',
      landmarks: ['Lit towers', 'High crossings', 'Night skyline'],
    },
    exports: ['electronics'],
    imports: ['food', 'water', 'crystals'],
  },
  telos: {
    lore: {
      history:
        'The settlers filled the basins with a warm ocean and left very little land to argue over. They strung the first nets from their own landing gear. Each spring the oldest pen is still the first to be opened.',
      habitat: 'Warm turquoise seas, island orchards and long bands of cloud.',
      administration: 'A cooperative of orchard and fishery families.',
      living: 'The year turns on harvests and the catch.',
      landmarks: ['Fishery pens', 'Hanging nets', 'Produce ships'],
    },
    exports: ['food', 'water'],
    imports: ['medicine', 'electronics', 'crystals'],
  },
}
