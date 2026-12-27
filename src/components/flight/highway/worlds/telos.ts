import { TorusGeometry } from 'three'
import type { WorldLook } from './look'

/** Telos: orbital fisheries. Round pens of bright water float either side, with net booms over them, above bands of turquoise cloud. */
export const telos: WorldLook = {
  // A sea world filling everything below the left of the road.
  sky: { arriving: [-2900, -4500, -9000, 5500], leaving: [5800, -2700, 6500, 3700] },
  scatter: 'farm',
  build(kit, station, style) {
    const hull = kit.paint('#cbd5e1', true)
    const deep = kit.paint(style.shade, true)
    const water = kit.light(style.core, true)
    const foam = kit.light(style.detail, true)
    const lamp = kit.light(style.rim, true)
    const rim = kit.own(new TorusGeometry(1, 0.05, 6, 40))

    // Pens: a disc of water in a floating collar, buoys round it, and a boom with its net.
    const pen = (x: number, y: number, z: number, radius: number, side: number) => {
      kit.add(station, kit.tube, deep, [x, y - 13, z], [radius * 0.9, 22, radius * 0.9])
      kit.add(station, kit.tube, water, [x, y, z], [radius * 0.96, 3, radius * 0.96])
      for (const share of [1, 0.62, 0.3]) {
        const band = kit.add(station, rim, share === 1 ? hull : foam, [x, y + 2, z], [radius * share, radius * share, share === 1 ? radius : 18])
        band.rotation.x = Math.PI / 2
      }
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2
        kit.add(station, kit.ball, lamp, [x + Math.cos(a) * radius, y + 7, z + Math.sin(a) * radius], [3.6, 3.6, 3.6])
      }
      kit.add(station, kit.box, hull, [x + side * radius, y + 48, z], [5, 110, 5])
      kit.add(station, kit.box, hull, [x + side * radius * 0.45, y + 100, z], [radius * 1.3, 4, 4])
      for (let i = 0; i < 4; i++) kit.add(station, kit.box, foam, [x + side * radius * (0.7 - i * 0.28), y + 62, z], [1, 74, 1])
    }
    for (let i = 0; i < 5; i++) {
      pen(290 + (i % 2) * 70, -46 + (i % 3) * 16, 90 + i * 250, 82, 1)
      pen(-370 - (i % 2) * 60, -40 + ((i + 1) % 3) * 16, 190 + i * 250, 86, -1)
    }
    // A stack of pens past the berth, one above another on a mast.
    kit.add(station, kit.box, hull, [150, 110, -330], [12, 400, 12])
    for (let i = 0; i < 4; i++) pen(150, 40 + i * 78, -330, 116 - i * 22, 1)

    // Cloud in long bands below the road.
    for (let i = 0; i < 10; i++) {
      kit.haze(station, i % 3 ? style.core : style.detail, 0.3, [(i % 2 ? 1 : -1) * 420, -150 - (i % 3) * 40, -300 + i * 170], [1500, 90])
    }

    // Holding tanks beyond the apron.
    for (let i = 0; i < 6; i++) {
      const z = -48 + i * 34
      kit.add(station, kit.tube, water, [67, 2, z], [11.5, 14, 11.5])
      for (const y of [-5, 9]) kit.add(station, kit.tube, hull, [67, y, z], [12.6, 2, 12.6])
    }
  },
}
