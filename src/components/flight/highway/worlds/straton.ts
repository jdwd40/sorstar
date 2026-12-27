import { sequence } from '../kit'
import type { WorldLook } from './look'

/** Straton Core: a city in layers. Lit towers stand at every height, and crossings run between them over the highway. */
export const straton: WorldLook = {
  // Its night side, wide and low, with the skyline standing up against it.
  sky: { arriving: [-1500, -5200, -10500, 6000], leaving: [5600, -1500, 7000, 3300] },
  scatter: 'rock',
  build(kit, station, style) {
    const random = sequence(23)
    const wall = kit.paint(style.shade, true)
    const dark = kit.paint(style.night, true)
    const window = kit.light(style.detail, true)
    const strip = kit.light(style.rim, true)

    const tower = (x: number, z: number, wide: number, foot: number, top: number) => {
      const tall = top - foot
      kit.add(station, kit.box, random() < 0.5 ? wall : dark, [x, foot + tall / 2, z], [wide, tall, wide])
      // Floors of windows, all the way round.
      for (let y = foot + 14; y < top - 8; y += 20 + random() * 16) {
        kit.add(station, kit.box, random() < 0.7 ? window : strip, [x, y, z], [wide + 1, 3.5, wide + 1])
      }
      kit.add(station, kit.box, strip, [x, top + 16, z], [2, 32, 2])
    }
    for (let i = 0; i < 9; i++) {
      const z = 60 + i * 140
      tower(215 + random() * 50, z, 44 + random() * 26, -130 + random() * 60, 90 + random() * 170)
      tower(-300 - random() * 60, z + 50, 44 + random() * 26, -130 + random() * 60, 90 + random() * 190)
    }
    // Downtown, past the berth.
    for (let i = 0; i < 9; i++) tower(110 + i * 62, -260 - random() * 240, 54, -120, 330 - Math.abs(i - 3) * 40 + random() * 50)
    for (let i = 0; i < 6; i++) tower(-300 - i * 66, -260 - random() * 240, 54, -120, 260 - i * 26 + random() * 50)

    // The crossings, each a level higher than the last, with traffic lights along them.
    for (let i = 0; i < 5; i++) {
      const y = 74 + (i % 3) * 44
      const z = 160 + i * 230
      kit.add(station, kit.box, dark, [-45, y, z], [620, 7, 26])
      for (const edge of [-13.6, 13.6]) kit.add(station, kit.box, strip, [-45, y + 1, z + edge], [620, 2.4, 1])
      for (let x = -320; x < 240; x += 56) kit.add(station, kit.box, window, [x + random() * 20, y + 6, z], [13, 4, 6])
    }
    // Low blocks beyond the apron.
    for (let i = 0; i < 6; i++) tower(66, -56 + i * 38, 26, -8, 16 + (i % 3) * 12)
  },
}
