import { sequence } from '../kit'
import { RIBS } from '../bay'
import { FINE, Girders } from '../girders'
import type { WorldLook } from './look'

/** Straton Core: a city in layers. Lit towers hang at every height, whole from tip to tip, and crossings run between them over the highway. */
export const straton: WorldLook = {
  // Its night side, wide and low, with the skyline standing up against it.
  sky: { arriving: [-1500, -5200, -10500, 6000], leaving: [5600, -1500, 7000, 3300] },
  bay: {
    wall: '#2f3757', shell: '#232a45', rib: '#475172', floor: '#1a2036', door: '#312e81',
    // Flats over the freight: lit windows to the roof, and signs in two colours.
    dress(kit, bay, style) {
      const lit = kit.light('#fcd38a', true)
      const unlit = kit.light('#3b4670', true)
      const signs = [kit.light('#f472b6', true), kit.light(style.rim, true), kit.light('#a78bfa', true)]
      RIBS.forEach((z, i) => {
        for (const side of [-1, 1]) {
          for (let r = 0; r < 4; r++) {
            for (let c = 0; c < 5; c++) kit.add(bay, kit.box, (i * 7 + r * 5 + c * 3 + side) % 5 < 2 ? lit : unlit, [side * 14.5, 11.4 + r * 2.7, z - 3.4 - c * 2.4], [0.2, 1.4, 1.4])
          }
          if ((i + (side > 0 ? 1 : 0)) % 2) {
            const tone = signs[i % 3]
            kit.add(bay, kit.box, kit.paint('#0b1020', true), [side * 13.4, 15.4, z - 1.6], [1.9, 6.6, 0.5])
            for (let j = 0; j < 3; j++) kit.add(bay, kit.box, tone, [side * 13.4, 13.4 + j * 2, z - 1.3], [1.2, 1.2, 0.2])
          }
        }
      })
    },
  },
  scatter: 'rock',
  build(kit, station, style) {
    const random = sequence(23)
    const wall = kit.paint(style.shade, true)
    const dark = kit.paint(style.night, true)
    const window = kit.light(style.detail, true)
    const strip = kit.light(style.rim, true)

    const tower = (x: number, z: number, wide: number, foot: number, top: number) => {
      const tall = top - foot
      const half = wide * 0.62
      const body = new Girders(kit, station, [x, 0, z], true, dark)
      // Drums of flats threaded on a spine, the spine showing between them.
      const drums = Math.max(1, Math.round(tall / 105))
      const step = tall / drums
      const skin = random() < 0.5 ? wall : dark
      for (let k = 0; k < drums; k++) {
        const [low, high] = [foot + k * step + 5, foot + (k + 1) * step - 5]
        const size = half * (k % 2 ? 0.8 : 1)
        body.drum([0, 0], low, high, size, size, skin)
        // Floors of windows, all the way round.
        let floor = 0
        for (let y = low + 10; y < high - 6; y += 25 + random() * 18) {
          const lit = body.drum([0, 0], y - 1.7, y + 1.7, size + 0.7, size + 0.7, random() < 0.7 ? window : strip, true)
          if (floor++ % 2) lit.name = FINE
        }
      }
      if (drums > 1) body.box([0, foot + tall / 2, 0], [half * 0.7, tall, half * 0.7])
      body.drum([0, 0], foot - half * 1.5, foot + 5, half * 0.2, half, skin, true)
      body.stay([0, foot - half * 1.4, 0], [0, foot - half * 2.8, 0], 2, strip)
      body.beacon([0, foot - half * 2.8, 0], 4)
      body.drum([0, 0], top - 5, top + half * 0.7, half * 0.8, half * 0.24, skin, true)
      body.stay([0, top, 0], [0, top + 32 + half * 0.5, 0], 2, strip)
    }
    for (let i = 0; i < 9; i++) {
      const z = 60 + i * 140
      // Every third one hangs clear above the road.
      const [near, far] = [i % 3 === 1 ? 118 : 0, i % 3 === 2 ? 124 : 0]
      tower(215 + random() * 50, z, 44 + random() * 26, -90 + random() * 40 + near, 90 + random() * 150 + near / 2)
      tower(-300 - random() * 60, z + 50, 44 + random() * 26, -90 + random() * 40 + far, 90 + random() * 170 + far / 2)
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
    // Low ones beyond the apron, coupled in a row.
    for (let i = 0; i < 6; i++) tower(66, -56 + i * 38, 24, -14, 16 + (i % 3) * 12)
    new Girders(kit, station, [66, 0, 39], true).truss([0, -8, -96], [0, -8, 96], 8)
  },
}
