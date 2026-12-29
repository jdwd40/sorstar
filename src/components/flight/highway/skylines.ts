/**
 * What each world builds beside the highway, part by part: how tall, how close,
 * how many windows are lit, and in what colours. Measurements only, and the same
 * every time for the same numbers. `towers.ts` says where they stand and draws them.
 */

/** One stretched piece of a building. Metres: x across, z along, y up from the deck it stands on. */
export interface Part {
  /** 'round' is a cylinder and 'dome' the top half of a ball. */
  shape: 'box' | 'round' | 'dome'
  /** The middle of its foot. */
  at: readonly [x: number, y: number, z: number]
  size: readonly [x: number, y: number, z: number]
  /** 'wall' has windows in it, 'steel' has none, and 'lamp' shines. */
  kind: 'wall' | 'steel' | 'lamp'
  color: string
  /** How wide its top is against its foot. */
  taper?: number
  /** Radians it leans over, across and along. */
  lean?: readonly [across: number, along: number]
  /** Small enough to leave out where detail is dear. */
  fine?: boolean
}

type Build = 'tower' | 'block' | 'spire' | 'dome' | 'crane' | 'stack' | 'tank' | 'turbine' | 'headframe' | 'mast'

/** A town: what is built in it, and how often each thing is against the others. */
export interface Town {
  /** Metres to the top of its tallest. */
  tall: number
  /** How closely it is built, 0 to 1. */
  close: number
  /** Share of the windows that are lit. */
  lit: number
  /** Walls, and the colours of its lamps and of light through glass. */
  walls: readonly string[]
  lamp: string
  glow: string
  builds: readonly (readonly [Build, number])[]
}

const TOWNS: Readonly<Record<string, Town>> = {
  eden: {
    tall: 190,
    close: 0.62,
    lit: 0.34,
    walls: ['#3d6f66', '#5b8a7b', '#2f5a5e'],
    lamp: '#6ee7b7',
    glow: '#ffdf9a',
    builds: [['dome', 5], ['tank', 2], ['turbine', 3], ['block', 3], ['tower', 1]],
  },
  korbant: {
    tall: 230,
    close: 0.66,
    lit: 0.28,
    walls: ['#7d4a2c', '#5d3a2a', '#8f6040'],
    lamp: '#fb923c',
    glow: '#ffc27a',
    builds: [['headframe', 4], ['stack', 2], ['block', 4], ['crane', 1], ['tower', 1]],
  },
  nextera: {
    tall: 430,
    close: 0.9,
    lit: 0.44,
    walls: ['#2a5f88', '#3b7ba6', '#1f4668'],
    lamp: '#67e8f9',
    glow: '#c9f2ff',
    builds: [['tower', 7], ['mast', 2], ['block', 3]],
  },
  aurelia: {
    tall: 440,
    close: 0.86,
    lit: 0.46,
    walls: ['#7a6699', '#a08a62', '#5a4a80'],
    lamp: '#fcd34d',
    glow: '#ffe2a8',
    builds: [['spire', 5], ['tower', 3], ['dome', 2], ['block', 1]],
  },
  vorgon: {
    tall: 300,
    close: 0.84,
    lit: 0.3,
    walls: ['#4a515b', '#363c45', '#5e5a55'],
    lamp: '#fb923c',
    glow: '#ffb765',
    builds: [['stack', 5], ['tank', 3], ['block', 4], ['tower', 1]],
  },
  drax: {
    tall: 130,
    close: 0.42,
    lit: 0.26,
    walls: ['#7c4438', '#5c342e', '#6d5550'],
    lamp: '#f87171',
    glow: '#ffc08a',
    builds: [['block', 4], ['mast', 3], ['tank', 2]],
  },
  ironreach: {
    tall: 340,
    close: 0.84,
    lit: 0.4,
    walls: ['#5c5347', '#494540', '#6b6355'],
    lamp: '#fbbf24',
    glow: '#ffd28a',
    builds: [['block', 5], ['tower', 4], ['crane', 2], ['stack', 1]],
  },
  straton: {
    tall: 520,
    close: 0.97,
    lit: 0.46,
    walls: ['#3b3f8f', '#2b2d6b', '#4a55a8'],
    lamp: '#a5b4fc',
    glow: '#e3e9ff',
    builds: [['tower', 9], ['block', 3], ['mast', 1], ['spire', 1]],
  },
  telos: {
    tall: 230,
    close: 0.68,
    lit: 0.44,
    walls: ['#2f7f7a', '#24605f', '#5b9b92'],
    lamp: '#5eead4',
    glow: '#ffe6b0',
    builds: [['dome', 4], ['tank', 3], ['tower', 2], ['block', 3]],
  },
}

export const townsWithTowers = Object.keys(TOWNS)

/** A world this build does not know borrows Ironreach's. */
export const townOf = (planetId: string): Town => TOWNS[planetId] ?? TOWNS.ironreach

export function chooseBuild(town: Town, random: () => number): Build {
  const total = town.builds.reduce((sum, [, share]) => sum + share, 0)
  let at = random() * total
  for (const [build, share] of town.builds) if ((at -= share) < 0) return build
  return town.builds[0][0]
}

/** One building on a plot this wide each way, no higher than `top`. */
export function raise(build: Build, town: Town, plot: number, top: number, random: () => number): Part[] {
  const parts: Part[] = []
  const { lamp } = town
  const wall = town.walls[Math.floor(random() * town.walls.length)]
  const steel = '#4b5a70'
  const box = (at: Part['at'], size: Part['size'], more: Partial<Part> = {}) =>
    parts.push({ shape: 'box', at, size, kind: 'wall', color: wall, ...more })
  const round = (at: Part['at'], size: Part['size'], more: Partial<Part> = {}) => box(at, size, { shape: 'round', ...more })
  const light = (at: Part['at'], size: Part['size'], more: Partial<Part> = {}) => box(at, size, { kind: 'lamp', color: lamp, ...more })
  const beacon = (x: number, y: number, z: number) => light([x, y, z], [2.6, 2.6, 2.6], { fine: true })

  switch (build) {
    case 'tower': {
      const wide = plot * (0.5 + random() * 0.28)
      const deep = plot * (0.5 + random() * 0.28)
      const kind = random()
      const high = top * (0.72 + random() * 0.14)
      if (kind < 0.35) {
        // Stepped: three stages, each with a lit edge.
        let foot = 0
        let share = 1
        for (const tier of [0.5, 0.32, 0.18]) {
          const tall = (high / 0.86) * tier
          box([0, foot, 0], [wide * share, tall, deep * share])
          foot += tall
          light([0, foot, 0], [wide * share + 1, 1.6, deep * share + 1])
          share *= 0.74
        }
        box([0, foot, 0], [2.2, top - foot, 2.2], { kind: 'steel', color: steel, taper: 0.3, fine: true })
        beacon(0, top, 0)
      } else if (kind < 0.62) {
        // Two slabs, one behind the other and lower, joined part way up.
        box([-wide * 0.27, 0, 0], [wide * 0.5, high, deep])
        box([wide * 0.27, 0, deep * 0.08], [wide * 0.5, high * 0.78, deep * 0.8], { color: town.walls[(town.walls.indexOf(wall) + 1) % town.walls.length] })
        light([-wide * 0.27, high, 0], [wide * 0.5 + 1, 1.8, deep + 1])
        light([wide * 0.02, 0, deep * 0.5], [1.4, high * 0.78, 1.4], { fine: true })
        box([-wide * 0.3, high, 0], [wide * 0.26, high * 0.05, deep * 0.4], { kind: 'steel', color: steel, fine: true })
      } else if (kind < 0.84) {
        // One clean shaft that narrows, with a crown.
        box([0, 0, 0], [wide, high, deep], { taper: 0.72 })
        box([0, high, 0], [wide * 0.6, top * 0.06, deep * 0.6], { kind: 'steel', color: steel })
        light([0, high, 0], [wide * 0.74, 2.2, deep * 0.74])
        light([0, high + top * 0.06, 0], [wide * 0.62, 1.6, deep * 0.62], { fine: true })
      } else {
        round([0, 0, 0], [wide, high, wide])
        round([0, high, 0], [wide * 0.72, top * 0.07, wide * 0.72], { kind: 'steel', color: steel })
        for (const up of [0.5, 1]) light([0, high * up, 0], [wide + 1.4, 1.8, wide + 1.4], { shape: 'round' })
        beacon(0, high + top * 0.07, 0)
      }
      // The street doors, lit.
      box([0, 0, 0], [wide * 1.12, 9, deep * 1.12], { kind: 'steel', color: steel })
      light([0, 9, 0], [wide * 1.13, 0.9, deep * 1.13], { fine: true })
      break
    }
    case 'block': {
      const wide = plot * (0.72 + random() * 0.2)
      const deep = plot * (0.72 + random() * 0.2)
      const high = Math.max(16, top * (0.24 + random() * 0.24))
      box([0, 0, 0], [wide, high, deep])
      light([0, high, 0], [wide + 0.8, 1, deep + 0.8], { fine: random() < 0.5 })
      box([-wide * 0.2, high, deep * 0.1], [wide * 0.34, 9, deep * 0.4], { kind: 'steel', color: steel })
      if (random() < 0.5) box([wide * 0.22, high, -deep * 0.15], [wide * 0.4, high * 0.4, deep * 0.5])
      break
    }
    case 'spire': {
      const wide = plot * (0.42 + random() * 0.2)
      const high = top * 0.62
      const turned = random() < 0.5
      const body = turned ? round : box
      body([0, 0, 0], [wide, high, wide], { taper: 0.78 })
      light([0, high, 0], [wide * 0.86, 2, wide * 0.86], { shape: turned ? 'round' : 'box' })
      body([0, high, 0], [wide * 0.72, top - high, wide * 0.72], { taper: 0.02, kind: 'steel', color: turned ? lamp : wall })
      body([0, 0, 0], [wide * 1.4, high * 0.16, wide * 1.4], { taper: 0.8 })
      beacon(0, top, 0)
      break
    }
    case 'dome': {
      const wide = plot * (0.82 + random() * 0.14)
      const drum = 6 + random() * 8
      round([0, 0, 0], [wide, drum, wide], { kind: 'steel', color: steel })
      light([0, drum, 0], [wide + 1, 1, wide + 1], { shape: 'round' })
      parts.push({ shape: 'dome', at: [0, drum, 0], size: [wide * 0.96, Math.min(top * 0.5, wide * 0.44), wide * 0.96], kind: 'wall', color: wall })
      round([0, drum + Math.min(top * 0.5, wide * 0.44) - 1, 0], [wide * 0.14, 5, wide * 0.14], { kind: 'lamp', color: lamp, fine: true })
      break
    }
    case 'crane': {
      const high = top * (0.6 + random() * 0.2)
      const reach = plot * 0.9
      box([0, 0, 0], [5, high, 5], { kind: 'steel', color: '#7c8ba1' })
      box([reach * 0.16, high, 0], [reach, 4, 4], { kind: 'steel', color: '#7c8ba1' })
      box([0, high, 0], [4, high * 0.12, 4], { kind: 'steel', color: '#7c8ba1', taper: 0.4 })
      box([-reach * 0.28, high - 8, 0], [10, 9, 7], { kind: 'steel', color: steel })
      box([reach * 0.5, high * 0.62, 0], [0.8, high * 0.38, 0.8], { kind: 'steel', color: steel, fine: true })
      box([reach * 0.5, high * 0.62 - 7, 0], [11, 7, 7], { kind: 'steel', color: lamp, fine: true })
      light([4, high - 7, 0], [5, 4, 5])
      beacon(0, high * 1.12, 0)
      // What it is building, half way up.
      box([plot * 0.16, 0, plot * 0.22], [plot * 0.5, high * 0.42, plot * 0.36])
      break
    }
    case 'stack': {
      const high = top * (0.7 + random() * 0.28)
      const wide = plot * (0.26 + random() * 0.1)
      round([0, 0, 0], [wide, high, wide], { taper: 0.56, kind: 'steel', color: wall })
      light([0, high * 0.985, 0], [wide * 0.62, 4, wide * 0.62], { shape: 'round', color: '#ffd9a0' })
      light([0, high * 0.62, 0], [wide * 0.76, 2.4, wide * 0.76], { shape: 'round' })
      box([plot * 0.22, 0, 0], [plot * 0.42, high * 0.2 + 8, plot * 0.6])
      break
    }
    case 'tank': {
      const wide = plot * (0.6 + random() * 0.26)
      const high = Math.max(18, wide * (0.5 + random() * 0.4))
      round([0, 0, 0], [wide, high, wide], { kind: 'steel', color: wall })
      parts.push({ shape: 'dome', at: [0, high, 0], size: [wide, wide * 0.2, wide], kind: 'steel', color: wall })
      light([0, high * 0.86, 0], [wide + 0.8, 1.6, wide + 0.8], { shape: 'round' })
      box([wide * 0.5, 0, 0], [3, high + 4, 3], { kind: 'steel', color: steel, fine: true })
      break
    }
    case 'turbine': {
      const high = top * (0.62 + random() * 0.2)
      const blade = high * 0.42
      round([0, 0, 0], [6.5, high, 6.5], { taper: 0.5, kind: 'steel', color: '#c5d6d6' })
      box([0, high - 1.5, 1], [4.4, 4.4, 11], { kind: 'steel', color: '#c5d6d6' })
      const turn = random() * 2
      for (let k = 0; k < 3; k++) {
        box([0, high + 0.6, 7], [4.4, blade, 1], { kind: 'steel', color: '#dfeaea', taper: 0.25, lean: [turn + (k * Math.PI * 2) / 3, 0] })
      }
      light([0, high + 3, 1], [2, 1.6, 2], { fine: true })
      break
    }
    case 'headframe': {
      const high = top * (0.42 + random() * 0.2) + 26
      const wide = plot * 0.34
      const lean = Math.atan2(wide, high)
      for (const x of [-1, 1]) {
        for (const z of [-7, 7]) box([x * wide, 0, z], [4.4, high / Math.cos(lean), 4.4], { kind: 'steel', color: '#8a7462', lean: [x * lean, 0] })
      }
      for (const up of [0.3, 0.6]) box([0, high * up, 0], [wide * 2 * (1 - up) + 4, 3, 16], { kind: 'steel', color: '#8a7462' })
      box([0, high - 3, 0], [20, 14, 20], { kind: 'steel', color: wall })
      light([0, high + 11, 0], [21, 1.6, 21])
      box([0, 0, 0], [wide * 1.1, 26, plot * 0.6])
      break
    }
    case 'mast': {
      const high = top * (0.74 + random() * 0.26)
      box([0, 0, 0], [8, high, 8], { kind: 'steel', color: '#7c8ba1', taper: 0.16 })
      for (const up of [0.45, 0.72]) box([0, high * up, 0], [16 * (1.3 - up), 1.6, 16 * (1.3 - up)], { kind: 'steel', color: '#7c8ba1', fine: true })
      for (const up of [0.5, 0.75, 1]) light([0, high * up, 0], [3, 3, 3])
      box([plot * 0.16, 0, plot * 0.1], [plot * 0.6, 20, plot * 0.5])
      // A dish, tipped back to look at the sky.
      parts.push({ shape: 'dome', at: [-plot * 0.24, 30, 0], size: [24, 9, 24], kind: 'steel', color: '#b9c6d8', lean: [2.3, 0], fine: true })
      break
    }
  }
  return parts
}
