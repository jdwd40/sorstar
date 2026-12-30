/**
 * What each world has built beside the highway, part by part. There is no ground
 * out here: every one of them is a station, a spine that goes down as well as up
 * with modules, rings and tanks on it, and it is finished at both ends.
 * Measurements only, and the same every time for the same numbers. `towers.ts`
 * says where they hang and draws them.
 */

/** One stretched piece of a station. Metres: x across, z along, y up from the middle of its spine. */
export interface Part {
  /** 'round' is a cylinder, 'dome' the top half of a ball, and 'ring' a flat hoop lying level. */
  shape: 'box' | 'round' | 'dome' | 'ring'
  /** The middle of its foot. */
  at: readonly [x: number, y: number, z: number]
  size: readonly [x: number, y: number, z: number]
  /**
   * 'wall' is hull with windows in it and a lit line round its top, 'steel' has none, 'truss' is open bracing
   * along its longest side (boxes only), 'panel' is a sheet of cells for sun or
   * heat, 'lamp' shines, and 'beacon' comes and goes.
   */
  kind: 'wall' | 'steel' | 'truss' | 'panel' | 'lamp' | 'beacon'
  color: string
  /** How wide its top is against its foot. */
  taper?: number
  /** Radians it leans over, across and along, and then how far it is turned about the upright. */
  lean?: readonly [across: number, along: number]
  turn?: number
  /** Small enough to leave out where detail is dear. */
  fine?: boolean
  /** Only for close to, or only for further off, where one plain piece does for several. */
  when?: 'near' | 'far'
}

type Build = 'stack' | 'needle' | 'crown' | 'wheel' | 'garden' | 'refinery' | 'depot' | 'dock' | 'mine' | 'relay'

/** What one world builds, and how often each thing is against the others. */
export interface Town {
  /** Metres from tip to tip of its longest. */
  tall: number
  /** How closely it is built, 0 to 1. */
  close: number
  /** Share of the windows that are lit, and of the floors that have any. */
  lit: number
  glass: number
  /** Hulls, and the colours of its lamps and of light through glass. */
  walls: readonly string[]
  lamp: string
  glow: string
  builds: readonly (readonly [Build, number])[]
}

const TOWNS: Readonly<Record<string, Town>> = {
  eden: {
    tall: 270,
    close: 0.62,
    lit: 0.4,
    glass: 0.5,
    walls: ['#5f9a8a', '#86b3a2', '#487a74'],
    lamp: '#6ee7b7',
    glow: '#ffdf9a',
    builds: [['garden', 6], ['wheel', 2], ['needle', 2], ['relay', 1]],
  },
  korbant: {
    tall: 290,
    close: 0.66,
    lit: 0.34,
    glass: 0.3,
    walls: ['#8a5634', '#6e4530', '#a3714a'],
    lamp: '#fb923c',
    glow: '#ffc27a',
    builds: [['mine', 5], ['depot', 3], ['needle', 2], ['relay', 1]],
  },
  nextera: {
    tall: 480,
    close: 0.9,
    lit: 0.5,
    glass: 0.62,
    walls: ['#4a86b3', '#6aa5cc', '#32658f'],
    lamp: '#67e8f9',
    glow: '#c9f2ff',
    builds: [['needle', 5], ['wheel', 4], ['stack', 2], ['relay', 1]],
  },
  aurelia: {
    tall: 470,
    close: 0.86,
    lit: 0.5,
    glass: 0.5,
    walls: ['#b0935c', '#8d78ae', '#c9ac70'],
    lamp: '#fcd34d',
    glow: '#ffe2a8',
    builds: [['crown', 6], ['wheel', 2], ['needle', 2]],
  },
  vorgon: {
    tall: 350,
    close: 0.84,
    lit: 0.34,
    glass: 0.26,
    walls: ['#5d656f', '#474e58', '#746e66'],
    lamp: '#fb923c',
    glow: '#ffb765',
    builds: [['refinery', 6], ['depot', 3], ['dock', 1]],
  },
  drax: {
    tall: 200,
    close: 0.42,
    lit: 0.3,
    glass: 0.3,
    walls: ['#8c5042', '#6e4038', '#7d645e'],
    lamp: '#f87171',
    glow: '#ffc08a',
    builds: [['relay', 5], ['depot', 2], ['needle', 1]],
  },
  ironreach: {
    tall: 400,
    close: 0.84,
    lit: 0.42,
    glass: 0.36,
    walls: ['#74695a', '#5c5650', '#877b69'],
    lamp: '#fbbf24',
    glow: '#ffd28a',
    builds: [['dock', 6], ['needle', 3], ['depot', 2], ['refinery', 1]],
  },
  straton: {
    tall: 560,
    close: 0.97,
    lit: 0.32,
    glass: 0.8,
    walls: ['#4a50a8', '#383b86', '#6470c4'],
    lamp: '#a5b4fc',
    glow: '#e3e9ff',
    builds: [['stack', 5], ['needle', 3], ['wheel', 4]],
  },
  telos: {
    tall: 300,
    close: 0.68,
    lit: 0.46,
    glass: 0.5,
    walls: ['#3f9890', '#33797a', '#74b3aa'],
    lamp: '#5eead4',
    glow: '#ffe6b0',
    builds: [['wheel', 4], ['garden', 2], ['depot', 3], ['needle', 2]],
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

export const STEEL = '#3d4a5f'
const DARK = '#2c3748'
const PALE = '#8796ac'
/** At the tips, on every world. */
const RED = '#ff4d4d'
const CELLS = '#24457e'

/** How much room a station has: how far it may reach from its spine, and how far that goes up and down. */
export interface Room {
  reach: number
  up: number
  down: number
}

/** One station, none of it further from its spine than `reach`, nor above `up` or below `-down`. */
export function raise(build: Build, town: Town, { reach, up, down }: Room, random: () => number): Part[] {
  const parts: Part[] = []
  const { lamp } = town
  const pick = Math.floor(random() * town.walls.length)
  const wall = town.walls[pick]
  const other = town.walls[(pick + 1) % town.walls.length]
  type More = Partial<Part>

  const box = (x: number, y: number, z: number, size: Part['size'], more: More = {}) => parts.push({ shape: 'box', at: [x, y, z], size, kind: 'steel', color: STEEL, ...more })
  const round = (x: number, y: number, z: number, wide: number, high: number, more: More = {}) => box(x, y, z, [wide, high, wide], { shape: 'round', ...more })
  /** Bracing from one height to another, round a pipe. */
  const spine = (from: number, to: number, wide: number, x = 0, z = 0) => {
    box(x, from, z, [wide, to - from, wide], { kind: 'truss', color: PALE })
    box(x, from, z, [wide * 0.34, to - from, wide * 0.34], { color: DARK, when: 'near' })
  }
  /** Bracing across, from one side to the other. */
  const beam = (y: number, long: number, thick: number, along: boolean, more: More = {}) =>
    box(0, y - thick / 2, 0, along ? [thick, thick, long] : [long, thick, thick], { kind: 'truss', color: PALE, ...more })
  const beacon = (x: number, y: number, z: number, size = 2.8) => box(x, y - size / 2, z, [size, size, size], { kind: 'beacon', color: RED })
  /** Hull with a sloping shoulder above and below. */
  const module = (y: number, high: number, wide: number, more: More = {}, x = 0, z = 0) => {
    const shape = more.shape ?? 'round'
    const slope = Math.min(high * 0.22, wide * 0.3)
    const size = (tall: number, w = wide): Part['size'] => [w, tall, w]
    box(x, y, z, size(slope, wide * 0.5), { shape, color: DARK, taper: 2, when: 'near' })
    box(x, y + slope, z, size(high - 2 * slope), { kind: 'wall', color: wall, ...more, shape, when: 'near' })
    box(x, y + high - slope, z, size(slope), { shape, color: STEEL, taper: 0.5, when: 'near' })
    box(x, y + slope * 0.4, z, size(high - slope * 0.8, wide * 0.96), { kind: 'wall', color: wall, ...more, shape, when: 'far' })
  }
  /** A tank: a drum with a rounded end each way. */
  const tank = (x: number, y: number, z: number, wide: number, high: number, color = wall) => {
    const cap = wide * 0.3
    round(x, y + cap, z, wide, high - 2 * cap, { color, when: 'near' })
    parts.push({ shape: 'dome', at: [x, y + high - cap, z], size: [wide, cap, wide], kind: 'steel', color, when: 'near' })
    parts.push({ shape: 'dome', at: [x, y + cap, z], size: [wide, cap, wide], kind: 'steel', color, lean: [Math.PI, 0], when: 'near' })
    round(x, y + cap, z, wide, high - 2 * cap, { color, when: 'far' })
    round(x, y, z, wide * 0.4, cap, { color, taper: 2.5, when: 'far' })
    round(x, y + high - cap, z, wide, cap, { color, taper: 0.4, when: 'far' })
  }
  /** A habitat ring on four spokes. */
  const ring = (y: number, wide: number, high: number, more: More = {}) => {
    parts.push({ shape: 'ring', at: [0, y - high / 2, 0], size: [wide, high, wide], kind: 'wall', color: wall, ...more })
    for (const along of [false, true]) box(0, y - 1.3, 0, along ? [2.6, 2.6, wide * 0.84] : [wide * 0.84, 2.6, 2.6], { color: STEEL, when: 'near' })
  }
  /** Sheets of cells out to either side, on an arm. */
  const wings = (y: number, high: number, out: number, along: boolean, color = CELLS) => {
    const from = out * 0.24
    const size: Part['size'] = along ? [0.7, high, out - from] : [out - from, high, 0.7]
    beam(y, out * 1.9, 1.8, along, { kind: 'steel', when: 'near' })
    for (const side of [-1, 1]) {
      const middle = (side * (out + from)) / 2
      box(along ? 0 : middle, y - high / 2, along ? middle : 0, size, { kind: 'panel', color })
    }
  }
  const dish = (y: number, wide: number, out: number, way: number) => {
    const x = Math.sin(way) * out
    const z = Math.cos(way) * out
    box(x / 2, y - 1, z / 2, [1.8, 1.8, out], { turn: way, when: 'near' })
    // Its hollow looks outward and up a little.
    parts.push({ shape: 'dome', at: [x, y, z], size: [wide, wide * 0.17, wide], kind: 'steel', color: '#c3cede', lean: [0, -Math.PI / 2 - 0.5], turn: way, when: 'near' })
  }
  /** The top: a mast thinning out to a beacon. */
  const aerial = (from: number, to: number, wide = 3.4) => {
    box(0, from, 0, [wide, to - from, wide], { color: PALE, taper: 0.3 })
    beacon(0, to, 0)
  }
  /** The bottom, which is as much of an end as the top is. */
  const keel = (from: number, wide: number) => {
    const left = from + down
    const kind = random()
    if (kind < 0.4 || left < 26) {
      // Tapering away to a docking mast.
      const cone = Math.min(left * 0.55, wide * 1.6)
      round(0, from - cone, 0, wide * 0.2, cone, { color: DARK, taper: 5 })
      box(0, -down, 0, [2.6, left - cone, 2.6], { color: PALE })
      round(0, -down + (left - cone) * 0.3, 0, Math.max(7, wide * 0.34), 2.4, { kind: 'lamp', color: lamp, when: 'near' })
    } else if (kind < 0.72) {
      // Fuel, slung round the spine.
      const high = Math.min(left * 0.66, wide * 1.5)
      const fat = Math.min(wide * 0.56, reach * 0.4)
      box(0, -down, 0, [3, left, 3], { color: PALE })
      for (let k = 0; k < 3; k++) {
        const way = (k * Math.PI * 2) / 3 + 0.5
        tank(Math.sin(way) * fat * 0.68, from - high - 3, Math.cos(way) * fat * 0.68, fat, high, k === 0 ? other : '#9aa7b8')
      }
    } else {
      // A cap with aerials hung from it.
      round(0, from - wide * 0.3, 0, wide * 0.5, wide * 0.3, { color: DARK, taper: 2 })
      for (const [x, z, share] of [[0, 0, 1], [0.24, 0.1, 0.62], [-0.16, -0.22, 0.44]] as const) {
        box(x * wide, from - left * share, z * wide, [1.7, left * share - wide * 0.2, 1.7], { color: PALE, fine: share < 0.5 })
      }
    }
    beacon(0, -down, 0)
  }

  switch (build) {
    case 'stack': {
      // Drums of glass threaded on a bare spine, wide and narrow by turns, with nothing between them but bracing.
      spine(-down * 0.72, up * 0.86, Math.max(7, reach * 0.24))
      const wide = reach * (1.24 + random() * 0.3)
      const many = up + down > 330 ? 6 : 5
      const pitch = (up * 0.84 + down * 0.64) / many
      const odd = Math.floor(random() * 2)
      for (let k = 0; k < many; k++) {
        // Widest at the waist, and drawn in toward both ends.
        const y = -down * 0.64 + pitch * k
        const middle = 1 - Math.abs((k + 0.5) / many - 0.5)
        const w = wide * middle * ((k + odd) % 2 ? 0.62 : 1)
        const high = Math.min(pitch * 0.66, w * 0.8)
        const foot = y + (pitch - high) / 2
        round(0, foot, 0, w, high, { kind: 'wall', color: k % 3 === 1 ? other : wall })
        round(0, foot + high, 0, w, high * 0.16, { taper: 0.55, when: 'near' })
        round(0, foot - high * 0.22, 0, w * 0.5, high * 0.22, { color: DARK, taper: 2, when: 'near' })
      }
      if (random() < 0.7) ring(-down * 0.64 + pitch * (many - 2), reach * 1.94, 8, { color: other })
      else wings(-down * 0.64 + pitch * (many - 1), Math.min(24, pitch * 0.4), reach * 0.94, random() < 0.5)
      aerial(up * 0.84, up)
      keel(-down * 0.68, reach * 0.5)
      break
    }
    case 'needle': {
      // Modules threaded on a spine, wide at the waist and small toward the ends.
      const wide = reach * (0.62 + random() * 0.2)
      const thick = Math.max(6, wide * 0.24)
      const square = random() < 0.35
      const shape: More = { shape: square ? 'box' : 'round' }
      spine(-down * 0.66, up * 0.86, thick)
      module(-up * 0.04, up * 0.32, wide, shape)
      module(up * 0.38, up * 0.24, wide * 0.72, { ...shape, color: other })
      module(up * 0.68, up * 0.12, wide * 0.46, shape)
      module(-down * 0.4, down * 0.26, wide * 0.78, { ...shape, color: other })
      aerial(up * 0.84, up)
      keel(-down * 0.6, wide * 0.6)
      if (random() < 0.6) ring(up * 0.335, reach * 1.8, 8)
      else wings(up * 0.65, Math.min(24, up * 0.13), reach * 0.96, random() < 0.5)
      if (random() < 0.5) dish(up * 0.83, reach * 0.42, reach * 0.36, random() * 6.3)
      break
    }
    case 'crown': {
      // Rings of light, smaller and smaller from the waist to both ends, like a lamp hung in a hall.
      const wide = reach * 0.34
      round(0, 0, 0, wide, up * 0.8, { kind: 'wall', color: other, taper: 0.4 })
      round(0, up * 0.8, 0, wide * 0.4, up * 0.2, { kind: 'steel', color: wall, taper: 0.06 })
      round(0, -down * 0.62, 0, wide * 0.36, down * 0.62, { kind: 'wall', color: other, taper: 2.8 })
      round(0, -down, 0, 1.6, down * 0.38, { kind: 'steel', color: wall, taper: wide * 0.22 })
      const start = 0.62 + random() * 0.2
      for (const [at, share, high] of [[0.02, 1, 11], [0.26, start, 8], [0.46, start * 0.66, 6]] as const) ring(up * at, reach * 1.94 * share, high, { color: wall })
      ring(-down * 0.3, reach * 1.1, 7, { color: wall })
      round(0, up * 0.6, 0, wide * 0.72, 3, { kind: 'lamp', color: lamp })
      round(0, -down * 0.6, 0, wide * 0.6, 2.4, { kind: 'lamp', color: lamp })
      beacon(0, up, 0)
      beacon(0, -down, 0)
      break
    }
    case 'wheel': {
      // A great wheel standing on edge, or two lying flat, about a hub.
      const thick = Math.max(6, reach * 0.17)
      spine(-down * 0.66, up * 0.86, thick)
      if (random() < 0.55) {
        const wide = Math.min(reach * 1.92, up * 1.1)
        const middle = up * 0.42
        const deep = 13
        // Turned up to face along the road, so that whoever is coming sees all of it.
        parts.push({ shape: 'ring', at: [0, middle, deep / 2 + thick * 0.7], size: [wide, deep, wide], kind: 'wall', color: wall, lean: [0, -Math.PI / 2] })
        for (let k = 0; k < 3; k++) {
          // A part leans about its foot, so that goes to the far side of the hub.
          const lean = (k * Math.PI) / 3
          const half = wide * 0.42
          box(Math.sin(lean) * half, middle - Math.cos(lean) * half, thick * 0.7, [3, half * 2, 3], { color: PALE, lean: [lean, 0], when: 'near' })
        }
        module(middle - reach * 0.26, reach * 0.52, reach * 0.46, { color: other })
        module(-down * 0.42, down * 0.32, reach * 0.6, {})
      } else {
        ring(up * 0.3, reach * 1.96, 12)
        ring(-down * 0.12, reach * 1.96, 12, { color: other })
        module(up * 0.02, up * 0.22, reach * 0.52, { color: other })
        module(up * 0.42, up * 0.26, reach * 0.6, {})
      }
      wings(up * 0.8, Math.min(20, up * 0.12), reach * 0.9, false)
      aerial(up * 0.84, up)
      keel(-down * 0.6, reach * 0.5)
      break
    }
    case 'garden': {
      // Green under glass, over a bowl with the soil and the water in it.
      const wide = reach * (1.7 + random() * 0.22)
      const second = up > 90
      const pod = (y: number, w: number) => {
        parts.push({ shape: 'dome', at: [0, y, 0], size: [w * 0.95, w * 0.36, w * 0.95], kind: 'wall', color: wall })
        parts.push({ shape: 'dome', at: [0, y - 5, 0], size: [w * 0.9, w * 0.24, w * 0.9], kind: 'steel', color: DARK, lean: [Math.PI, 0] })
        round(0, y - 5, 0, w, 5, { color: '#a9bfc0', when: 'near' })
        round(0, y - 1, 0, w + 1.4, 1.5, { kind: 'lamp', color: lamp })
      }
      spine(-down * 0.66, up * 0.88, Math.max(5.5, reach * 0.15))
      pod(up * (second ? 0.12 : 0.24), wide)
      if (second) pod(up * 0.58, wide * 0.6)
      module(-down * 0.5, down * 0.24, wide * 0.32, { color: other })
      wings(-down * 0.2 - wide * 0.12, Math.min(18, down * 0.16), reach * 0.94, random() < 0.5)
      aerial(up * 0.86, up)
      keel(-down * 0.6, wide * 0.36)
      break
    }
    case 'refinery': {
      // Columns, pipes and sheets that glow with the heat they are getting rid of.
      const thick = reach * 0.3
      spine(-down * 0.72, up * 0.8, thick)
      const tall = up * (0.62 + random() * 0.16)
      for (const [x, z, high, low] of [[0.5, 0.2, 1, 0.5], [-0.46, 0.34, 0.72, 0.62], [0.06, -0.56, 0.86, 0.36]] as const) {
        const fat = reach * (0.3 + random() * 0.1)
        round(x * reach, -down * low, z * reach, fat, tall * high + down * low, { color: x > 0.3 ? other : wall, taper: 0.8 })
        round(x * reach, tall * high * 0.62, z * reach, fat * 1.02, 2.4, { kind: 'lamp', color: lamp, when: 'near' })
        round(x * reach, -down * low - fat * 0.6, z * reach, fat * 0.3, fat * 0.6, { color: DARK, taper: 3.3, when: 'near' })
      }
      for (const y of [up * 0.44, up * 0.06, -down * 0.28]) box(0, y, 0, [reach * 1.5, 5, reach * 1.3], { kind: 'truss', color: PALE })
      module(-down * 0.12, up * 0.16 + down * 0.1, reach * 0.8, { shape: 'box' })
      wings(up * 0.7, up * 0.16, reach * 0.96, random() < 0.5, '#8a3a1c')
      // What it burns off, at the very top.
      round(0, up * 0.8, 0, 6, up * 0.18, { color: DARK, taper: 0.7 })
      round(0, up * 0.97, 0, 5, up * 0.03, { kind: 'lamp', color: '#ffd9a0', taper: 0.3 })
      keel(-down * 0.7, thick * 1.6)
      break
    }
    case 'depot': {
      // Tanks in a ring about a spine, with a pump house at the waist.
      const fat = reach * (0.66 + random() * 0.14)
      // Up against the spine, and against each other.
      const out = fat * 0.66
      spine(-down * 0.8, up * 0.84, reach * 0.2)
      const high = Math.min(up * 0.52, fat * 2.4)
      const low = Math.min(down * 0.5, fat * 2)
      const turn = random() * 2
      for (let k = 0; k < 3; k++) {
        const way = turn + (k * Math.PI * 2) / 3
        tank(Math.sin(way) * out, up * 0.2, Math.cos(way) * out, fat, high, k === 0 ? other : wall)
        if (k < 2) tank(Math.sin(way + 1) * out, -down * 0.14 - low, Math.cos(way + 1) * out, fat * 0.92, low, k === 0 ? wall : '#9aa7b8')
      }
      module(-down * 0.12, up * 0.3 + down * 0.1, reach * 1.1, { shape: 'box' })
      for (const y of [up * 0.2 + high * 0.5, -down * 0.14 - low * 0.5]) for (const along of [false, true]) beam(y, out * 2.4, 4, along, { when: 'near' })
      if (random() < 0.6) dish(up * 0.82, reach * 0.5, reach * 0.4, random() * 6.3)
      aerial(up * 0.82, up)
      keel(-down * 0.76, reach * 0.4)
      break
    }
    case 'dock': {
      // A slip for building ships in: two long frames, and a hull half plated between them.
      const thick = Math.max(7, reach * 0.2)
      const out = reach * 0.74
      const [top, foot] = [up * 0.76, -down * 0.56]
      for (const side of [-1, 1]) {
        spine(foot * (side < 0 ? 1 : 0.8), top * (side < 0 ? 0.86 : 1), thick, side * out)
        beacon(side * out, top * (side < 0 ? 0.86 : 1) + 2, 0)
        round(side * out, foot * (side < 0 ? 1 : 0.8) - thick * 1.6, 0, thick * 0.24, thick * 1.6, { color: DARK, taper: 4.4 })
      }
      for (const share of [0.84, 0.28, -0.44]) beam(share > 0 ? top * share : -foot * share, out * 2, thick * 0.8, false)
      // The ship, nose up, and what of her has no skin on yet.
      const beamy = reach * 0.52
      box(0, top * -0.02, 0, [beamy, top * 0.4, beamy * 0.8], { kind: 'wall', color: other })
      box(0, top * 0.38, 0, [beamy, top * 0.22, beamy * 0.8], { kind: 'truss', color: lamp, taper: 0.7 })
      box(0, foot * 0.36, 0, [beamy * 0.6, -foot * 0.34, beamy * 0.5], { color: DARK, taper: 1.66 })
      // Quarters for the crew on one side, light over the work, and an arm across the top.
      module(up * 0.5, up * 0.2, reach * 0.44, { shape: 'box' }, out)
      module(foot * 0.5, -foot * 0.34, reach * 0.44, { color: other }, -out)
      for (const y of [top * 0.8, top * 0.24]) box(0, y - 3, 0, [out * 1.5, 1.4, 1.4], { kind: 'lamp', color: lamp })
      box(out * 0.2, top, 0, [out * 1.6, 3.6, 3.6], { kind: 'truss', color: lamp })
      aerial(up * 0.8, up)
      box(0, -down, 0, [3, down + foot * 0.44, 3], { color: PALE })
      beacon(0, -down, 0)
      break
    }
    case 'mine': {
      // Ore comes in at the top, goes through the crusher and leaves by the hopper underneath.
      const thick = reach * 0.34
      spine(-down * 0.4, up * 0.84, thick)
      const legs = reach * 0.76
      const lean = Math.atan2(legs * 0.8, up * 0.7)
      for (const side of [-1, 1]) box(side * legs, up * 0.06, 0, [4.4, (up * 0.7) / Math.cos(lean), 4.4], { kind: 'truss', color: '#a08a72', lean: [side * lean, 0] })
      module(up * 0.72, Math.max(14, up * 0.14), reach * 0.7, { shape: 'box' })
      // The drum that hauls, on edge.
      parts.push({ shape: 'ring', at: [0, up * 0.52, 4], size: [reach * 0.94, 8, reach * 0.94], kind: 'steel', color: '#a08a72', lean: [0, -Math.PI / 2] })
      box(0, -down * 0.06, 0, [reach * 1.5, up * 0.16 + down * 0.06, reach * 0.94], { kind: 'wall', color: wall })
      box(0, up * 0.16, 0, [reach * 1.54, 1.8, reach * 0.98], { kind: 'lamp', color: lamp })
      box(0, -down * 0.5, 0, [reach * 0.4, down * 0.44, reach * 0.3], { color: other, taper: 3 })
      tank(-reach * 0.6, -down * 0.6, 0, reach * 0.4, down * 0.46, '#9a8064')
      tank(reach * 0.6, -down * 0.48, 0, reach * 0.4, down * 0.34, other)
      box(0, -down, 0, [5, down * 0.52, 5], { kind: 'truss', color: PALE })
      box(0, -down * 0.86, 0, [11, 3, 11], { kind: 'lamp', color: lamp })
      aerial(up * 0.86, up)
      beacon(0, -down, 0)
      break
    }
    case 'relay': {
      // Not much more than bracing: a cabin, dishes and wings on a long thin mast.
      const thick = Math.max(4.6, reach * 0.14)
      spine(-down * 0.8, up * 0.88, thick)
      const cabin = up * (0.06 + random() * 0.2)
      module(cabin, Math.max(16, up * 0.2), reach * 0.56, { shape: random() < 0.5 ? 'box' : 'round' })
      const way = random() * 6.3
      dish(up * 0.74, reach * 0.72, reach * 0.5, way)
      dish(up * 0.5, reach * 0.5, reach * 0.5, way + 2.4)
      wings(-down * 0.3, Math.min(26, down * 0.3), reach * 0.96, random() < 0.4)
      tank(0, -down * 0.74, 0, reach * 0.36, Math.max(14, down * 0.24), other)
      aerial(up * 0.86, up)
      box(0, -down, 0, [2.2, down * 0.24, 2.2], { color: PALE })
      beacon(0, -down, 0)
      break
    }
  }
  return parts
}
