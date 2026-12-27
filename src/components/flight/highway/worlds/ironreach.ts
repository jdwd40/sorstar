import { TorusGeometry } from 'three'
import { sequence } from '../kit'
import type { WorldLook } from './look'

/** Ironreach Colony: ring docks the whole highway runs through, and ore gantries with amber lamps. */
export const ironreach: WorldLook = {
  // A small dark world high on the left, its ring across the lanes.
  sky: { arriving: [-2500, 1500, -9000, 1900], leaving: [5200, 900, 7000, 1700] },
  scatter: 'rock',
  build(kit, station, style) {
    const iron = kit.paint(style.shade, true)
    const rust = kit.paint(style.core, true)
    const lamp = kit.light(style.rim, true)
    for (const [radius, z] of [[128, -190], [262, -270], [330, -350]] as const) {
      kit.add(station, kit.own(new TorusGeometry(radius, 7, 6, 40)), rust, [0, 20, z], [1, 1, 1])
      for (let i = 0; i < 16; i++) {
        const a = (i / 16) * Math.PI * 2
        kit.add(station, kit.box, lamp, [Math.cos(a) * radius, 20 + Math.sin(a) * radius, z + 9], [9, 9, 3])
      }
    }
    const random = sequence(7)
    // Hoppers heaped with ore beyond the apron.
    for (let i = 0; i < 8; i++) {
      const z = -60 + i * 26
      kit.add(station, kit.box, rust, [64, -2, z], [22, 10, 22])
      const heap = kit.add(station, kit.rock, iron, [64, 4, z], [11, 10, 11])
      heap.rotation.y = random() * 3
      kit.add(station, kit.box, lamp, [52.6, 1, z], [0.8, 2, 8])
    }
    for (const side of [-1, 1]) {
      for (let i = 0; i < 6; i++) {
        const x = side * (side < 0 ? 275 : 215)
        const z = 110 + i * 210
        const tall = 90 + random() * 70
        // A tower, a jib over the ore, a lamp at each end and the ore itself.
        for (const leg of [-9, 9]) kit.add(station, kit.box, iron, [x + leg, tall / 2 - 40, z], [4, tall, 4])
        for (let y = -30; y < tall - 50; y += 22) kit.add(station, kit.box, iron, [x, y, z], [20, 2.5, 3])
        kit.add(station, kit.box, rust, [x + side * 38, tall - 40, z], [120, 5, 6])
        kit.add(station, kit.box, lamp, [x - side * 20, tall - 45, z], [5, 5, 5])
        kit.add(station, kit.box, lamp, [x + side * 96, tall - 45, z], [5, 5, 5])
        const ore = kit.add(station, kit.rock, iron, [x + side * 80, tall - 110, z], [30, 24, 34])
        ore.rotation.set(random() * 3, random() * 3, 0)
      }
    }
  },
}
