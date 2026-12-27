import { TorusGeometry } from 'three'
import type { WorldLook } from './look'

/** Eden Prime: a great wheel of greenhouses above the port, and sunlit fields down both sides of the approach. */
export const eden: WorldLook = {
  // A broad green horizon under the farms.
  sky: { arriving: [2600, -4700, -9500, 5600], leaving: [-6200, -2600, 6500, 3600] },
  scatter: 'farm',
  build(kit, station, style) {
    const frame = kit.paint('#e2e8f0', true)
    const leaf = kit.light(style.core, true)
    const bright = kit.light(style.rim, true)
    kit.add(station, kit.own(new TorusGeometry(150, 9, 8, 48)), frame, [40, 205, -200], [1, 1, 1])
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2
      kit.add(station, kit.ball, i % 2 ? leaf : bright, [40 + Math.cos(a) * 150, 205 + Math.sin(a) * 150, -200], [22, 22, 22])
    }
    for (const a of [0, Math.PI / 3, (2 * Math.PI) / 3]) {
      kit.add(station, kit.box, frame, [40, 205, -200], [300, 4, 4]).rotation.z = a
    }
    // Greenhouses beyond the apron.
    for (let i = 0; i < 8; i++) {
      const z = -60 + i * 26
      kit.add(station, kit.box, frame, [64, -3, z], [24, 6, 23])
      kit.add(station, kit.ball, i % 2 ? leaf : bright, [64, 0, z], [10.5, 11, 10.5])
    }
    for (const side of [-1, 1]) {
      for (let i = 0; i < 6; i++) {
        const x = side * (side < 0 ? 330 : 215) + side * (i % 2) * 150
        const y = -40 + (i % 3) * 26
        const z = 120 + i * 230
        kit.add(station, kit.box, frame, [x, y, z], [130, 5, 190])
        for (const row of [-42, -14, 14, 42]) kit.add(station, kit.box, row > 0 ? bright : leaf, [x + row, y + 5, z], [18, 7, 170])
      }
    }
  },
}
