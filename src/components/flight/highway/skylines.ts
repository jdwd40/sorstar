import { sequence } from './kit'

/**
 * What each world's towns look like from the road, painted as one long strip
 * that joins up with itself: a pale row far off and a darker one before it.
 *
 * The strip holds measurements, not colours: red is how near a wall is, green
 * a lit window and blue a lamp in the world's own colour. `horizon.ts` colours
 * it to suit the air it is seen through.
 */
export const STRIP = { width: 2048, height: 256 }
/** How much of the strip is below the horizon, where the ground fades into the haze. */
export const FOOT = 0.16

/** A town: what is built in it, and how often each thing is against the others. */
interface Town {
  /** How high its tallest reach, as a share of the strip. */
  tall: number
  /** Nothing between one building and the next, in pixels of the strip. */
  gap: number
  /** Share of the windows that are lit. */
  lit: number
  builds: readonly (readonly [Build, number])[]
}

type Build = 'tower' | 'block' | 'spire' | 'dome' | 'crane' | 'stack' | 'tank' | 'turbine' | 'headframe' | 'mast'

const TOWNS: Readonly<Record<string, Town>> = {
  eden: { tall: 0.5, gap: 20, lit: 0.3, builds: [['dome', 5], ['tank', 2], ['turbine', 3], ['block', 3]] },
  korbant: { tall: 0.62, gap: 16, lit: 0.25, builds: [['headframe', 4], ['stack', 2], ['block', 4], ['crane', 1]] },
  nextera: { tall: 0.95, gap: 7, lit: 0.55, builds: [['tower', 7], ['mast', 2], ['block', 3]] },
  aurelia: { tall: 1, gap: 9, lit: 0.6, builds: [['spire', 5], ['tower', 3], ['dome', 2], ['block', 1]] },
  vorgon: { tall: 0.8, gap: 8, lit: 0.3, builds: [['stack', 6], ['tank', 4], ['block', 4]] },
  drax: { tall: 0.34, gap: 46, lit: 0.25, builds: [['block', 4], ['mast', 3], ['tank', 2]] },
  ironreach: { tall: 0.8, gap: 9, lit: 0.4, builds: [['block', 5], ['tower', 3], ['crane', 2], ['stack', 1]] },
  straton: { tall: 0.98, gap: 5, lit: 0.6, builds: [['tower', 8], ['block', 4], ['mast', 1]] },
  telos: { tall: 0.52, gap: 18, lit: 0.45, builds: [['dome', 4], ['tank', 3], ['tower', 2], ['block', 3]] },
}

export const townsWithSkylines = Object.keys(TOWNS)

export function paintSkyline(g: CanvasRenderingContext2D, planetId: string): void {
  const town = TOWNS[planetId] ?? TOWNS.ironreach
  const { width, height } = STRIP
  const ground = height * (1 - FOOT)
  const random = sequence([...planetId].reduce((sum, letter) => sum * 31 + letter.charCodeAt(0), 7))
  const total = town.builds.reduce((sum, [, share]) => sum + share, 0)
  const pick = (): Build => {
    let at = random() * total
    for (const [build, share] of town.builds) if ((at -= share) < 0) return build
    return town.builds[0][0]
  }
  for (const [near, reach] of [[90, 0.68], [230, 1]] as const) {
    const wall = `rgb(${near},0,0)`
    // The ground they stand on, so that no gap shows under the row.
    g.fillStyle = wall
    g.fillRect(0, ground - 5, width, height)
    for (let x = 0; x < width; ) {
      const high = town.tall * reach * ground * (0.16 + 0.8 * random() * random())
      const wide = build(g, pick(), x, ground, high, wall, near, town.lit * (near > 100 ? 1 : 0.6), random)
      x += wide + random() * town.gap * 2
    }
  }
}

/** Paints one thing with its left foot at x, and again a strip's width back if it runs over the end. Gives how wide it is. */
function build(
  g: CanvasRenderingContext2D,
  kind: Build,
  x: number,
  ground: number,
  high: number,
  wall: string,
  near: number,
  lit: number,
  random: () => number,
): number {
  const wide = { tower: 12, block: 26, spire: 11, dome: 34, crane: 46, stack: 9, tank: 20, turbine: 8, headframe: 24, mast: 6 }[kind] * (0.7 + random() * 0.7)
  const ends = x + wide > STRIP.width ? [0, -STRIP.width] : [0]
  const window = `rgb(${near},255,0)`
  const lamp = `rgb(${near},0,255)`
  // Chosen once, so that both ends of the strip have the same half of it.
  const seed = Math.floor(random() * 1e6)
  for (const shift of ends) {
    const chance = sequence(seed)
    const left = x + shift
    const middle = left + wide / 2
    const rect = (tone: string, a: number, up: number, w: number, h: number) => {
      g.fillStyle = tone
      g.fillRect(a, ground - up, w, h)
    }
    const walls = (a: number, w: number, top: number) => {
      rect(wall, a, top, w, top)
      for (let up = top - 5; up > 6; up -= 6) {
        for (let k = a + 2; k < a + w - 3; k += 5) if (chance() < lit) rect(window, k, up, 2.4, 2)
      }
    }
    const line = (points: readonly (readonly [number, number])[], thick: number) => {
      g.strokeStyle = wall
      g.lineWidth = thick
      g.beginPath()
      points.forEach(([a, up], i) => (i ? g.lineTo(a, ground - up) : g.moveTo(a, ground - up)))
      g.stroke()
    }
    const cap = (up: number, r: number) => {
      g.fillStyle = wall
      g.beginPath()
      g.arc(middle, ground - up, r, Math.PI, 0)
      g.fill()
    }
    if (kind === 'tower') {
      walls(left, wide, high)
      // Set back near the top, with a mast on some.
      const step = high * (0.1 + chance() * 0.12)
      rect(wall, left + wide * 0.2, high + step, wide * 0.6, step)
      if (chance() < 0.5) rect(wall, middle - 0.8, high + step * 2.6, 1.6, step * 2)
      if (chance() < 0.6) rect(lamp, left, high, wide, 1.6)
    } else if (kind === 'block') {
      walls(left, wide, high * 0.55)
      rect(wall, left + wide * 0.15, high * 0.55 + 5, wide * 0.25, 6)
    } else if (kind === 'spire') {
      walls(left, wide, high * 0.7)
      g.fillStyle = wall
      g.beginPath()
      g.moveTo(left, ground - high * 0.7)
      g.lineTo(middle, ground - high * 1.12)
      g.lineTo(left + wide, ground - high * 0.7)
      g.fill()
      rect(lamp, middle - 1.2, high * 1.13, 2.4, 3)
    } else if (kind === 'dome') {
      const r = wide / 2
      cap(0, Math.min(r, high))
      for (let k = -2; k <= 2; k++) if (chance() < 0.7) rect(k % 2 ? window : lamp, middle + k * r * 0.3 - 1, r * 0.4, 2.4, 2)
    } else if (kind === 'crane') {
      const mast = left + wide * 0.3
      const top = high * 0.9 + 26
      rect(wall, mast - 2, top, 4, top)
      line([[left, top - 3], [left + wide, top - 3]], 2.6)
      line([[left, top - 3], [mast, top + 9], [left + wide, top - 3]], 1.2)
      line([[left + wide * 0.8, top - 3], [left + wide * 0.8, top - 22]], 1.1)
      rect(window, left + wide * 0.8 - 3, top - 22, 6, 4)
      rect(lamp, mast - 1.5, top + 11, 3, 3)
    } else if (kind === 'stack') {
      const top = high * 0.95 + 8
      g.fillStyle = wall
      g.beginPath()
      g.moveTo(left, ground)
      g.lineTo(left + wide * 0.25, ground - top)
      g.lineTo(left + wide * 0.75, ground - top)
      g.lineTo(left + wide, ground)
      g.fill()
      rect(lamp, left + wide * 0.2, top + 2, wide * 0.6, 3)
      rect(lamp, left + wide * 0.2, top * 0.66, wide * 0.6, 1.4)
    } else if (kind === 'tank') {
      const top = high * 0.3 + 8
      walls(left, wide, top)
      cap(top, wide / 2)
    } else if (kind === 'turbine') {
      const top = high * 0.8 + 18
      rect(wall, middle - 0.9, top, 1.8, top)
      const turn = chance() * 2
      for (let k = 0; k < 3; k++) {
        const a = turn + (k * Math.PI * 2) / 3
        line([[middle, top], [middle + Math.cos(a) * 15, top + Math.sin(a) * 15]], 1.5)
      }
      rect(lamp, middle - 1, top + 1, 2, 2)
    } else if (kind === 'headframe') {
      const top = high * 0.75 + 14
      line([[left, 0], [middle, top], [left + wide, 0]], 2.4)
      line([[left + wide * 0.2, top * 0.4], [left + wide * 0.8, top * 0.4]], 1.6)
      rect(wall, middle - 5, top + 4, 10, 8)
      rect(lamp, middle - 1.5, top + 7, 3, 3)
      walls(left + wide * 0.3, wide * 0.5, top * 0.22 + 4)
    } else {
      const top = high * 0.9 + 22
      rect(wall, middle - 0.9, top, 1.8, top)
      line([[left, 0], [middle, top * 0.7], [left + wide, 0]], 0.8)
      for (const up of [1, 0.55]) rect(lamp, middle - 1.3, top * up, 2.6, 2.6)
    }
  }
  return wide
}
