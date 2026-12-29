import { sequence } from '../kit'
import { RIBS } from '../bay'
import type { WorldLook } from './look'

/**
 * Korbant Reach: the road runs down a rust canyon and out under a stone arch,
 * with ore trains standing below the loading arms.
 */
export const korbant: WorldLook = {
  // Big and close, half hidden by the canyon's right wall.
  sky: { arriving: [3900, 1500, -9000, 2500], leaving: [-5200, 1500, 7000, 1900] },
  bay: {
    wall: '#9a6b4a', bands: ['#6f4a36', '#b98a5c', '#8a5b41', '#d2a97a', '#7a4c38', '#a87850'],
    shell: '#80583f', rib: '#5f4a40', floor: '#4a3a31', door: '#9a3412', trim: '#ffdcae',
    // Cut into the rock: rough stone down both sides, propped as it goes.
    dress(kit, bay) {
      const stone = [kit.paint('#8a5b41', true), kit.paint('#b98a5c', true), kit.paint('#6f4a36', true)]
      const lamp = kit.light('#fde68a', true)
      RIBS.forEach((z, i) => {
        for (const side of [-1, 1]) {
          // Courses of it, each boulder sunk most of the way into the wall and into its neighbours.
          for (let j = 0; j < 20; j++) {
            const y = [-3, 11.4, 15, 18.6][j % 4]
            const tall = y < 0 ? 1.8 : 2.7
            kit.add(bay, kit.rock, stone[(i + j * 2 + (j >> 2)) % 3], [side * 14.75, y, z - 1.6 - (j >> 2) * 3.2 - (j % 2) * 1.5], [1.5, tall, 2.9])
          }
          kit.add(bay, kit.box, lamp, [side * 13.3, 12.8, z], [0.5, 1.4, 0.9])
        }
      })
    },
  },
  scatter: 'rock',
  build(kit, station, style) {
    const random = sequence(23)
    const dark = kit.paint(style.shade, true)
    const rust = kit.paint(style.core, true)
    const pale = kit.paint(style.detail, true)
    const lamp = kit.light(style.rim, true)
    const strata = [dark, rust, dark, pale, rust]

    /** A stack of worn layers, narrower towards the top, with its face to the road at `x`. */
    const butte = (x: number, z: number, wide: number, long: number, tall: number) => {
      const out = Math.sign(x)
      let y = -130
      for (let i = 0; i < strata.length; i++) {
        const thick = i === 3 ? 9 : (tall * (0.7 + random() * 0.6)) / 4
        const back = i * 9 + random() * 8
        const w = wide - i * 10
        kit.add(station, kit.box, strata[i], [x + out * (back + w / 2), y + thick / 2, z], [w, thick, long * (1 - i * 0.05 - random() * 0.05)])
        y += thick
      }
    }
    for (let i = 0; i < 9; i++) {
      const z = -330 + i * 190
      butte(-265, z, 150, 176, 230 + random() * 130)
      butte(165, z + 60, 140, 176, 200 + random() * 130)
    }

    // The arch: two piers and a sagging bridge of stone over every lane.
    for (const [x, y, w, h] of [
      [-292, 40, 80, 380],
      [128, 40, 90, 380],
      [-225, 222, 100, 64],
      [-140, 246, 120, 52],
      [-40, 250, 130, 46],
      [55, 226, 110, 62],
    ] as const) {
      kit.add(station, kit.box, rust, [x, y, -300], [w, h, 70])
      kit.add(station, kit.box, pale, [x, y + h / 2 - 12, -300], [w + 3, 7, 73])
    }

    // One long train on the ledge beyond the apron, heaped with ore.
    const steel = kit.paint('#475569', true)
    kit.add(station, kit.box, steel, [82, -12, 380], [16, 3, 1000])
    for (let i = 0; i < 34; i++) {
      const z = -96 + i * 29
      kit.add(station, kit.box, i % 2 ? dark : steel, [82, -4, z], [15, 11, 26])
      kit.add(station, kit.rock, i % 3 ? rust : pale, [82, 1.5, z], [7.5, 6, 13])
    }
    // Arms reaching from the wall to load it, high enough for the tugs to pass below.
    for (let i = 0; i < 5; i++) {
      const z = 10 + i * 190
      kit.add(station, kit.box, steel, [150, 26, z], [9, 122, 12])
      kit.add(station, kit.box, lamp, [150, 90, z], [11, 5, 14])
      kit.add(station, kit.box, steel, [115, 74, z], [86, 6, 8]).rotation.z = 0.2
      kit.add(station, kit.box, dark, [80, 56, z], [8, 22, 8])
      kit.add(station, kit.box, lamp, [80, 44, z], [9, 3, 9])
    }
  },
}
