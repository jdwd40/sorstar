import { TorusGeometry } from 'three'
import type { WorldLook } from './look'

/** Aurelia Prime: one enormous gold ring stood on edge round the approach, slim spires, and everything in violet shade. */
export const aurelia: WorldLook = {
  // Gold and ringed, large on the left.
  sky: { arriving: [-3300, 1700, -9000, 2300], leaving: [5400, 1100, 7000, 2000] },
  scatter: 'rock',
  build(kit, station, style) {
    const gold = kit.paint(style.core, true)
    const violet = kit.paint(style.shade, true)
    const deep = kit.paint(style.night, true)
    const gleam = kit.light(style.ring ?? style.detail, true)
    const lilac = kit.light(style.rim, true)

    // The ring, and a fainter one behind it.
    const ring = (radius: number, thick: number, z: number, y: number) => {
      kit.add(station, kit.own(new TorusGeometry(radius, thick, 10, 72)), gold, [-60, y, z], [1, 1, 1])
      kit.add(station, kit.own(new TorusGeometry(radius - thick, thick * 0.22, 6, 72)), gleam, [-60, y, z], [1, 1, 1])
    }
    ring(330, 20, -260, 60)
    ring(300, 7, 620, 60)
    ring(300, 7, 1100, 60)

    // Spires: a violet shaft, a gold collar, a light at the tip.
    const spire = (x: number, z: number, tall: number) => {
      kit.add(station, kit.tube, deep, [x, -60, z], [17, 90, 17])
      kit.add(station, kit.cone, violet, [x, tall / 2 - 15, z], [15, tall, 15])
      kit.add(station, kit.tube, gold, [x, -13, z], [19, 5, 19])
      kit.add(station, kit.tube, gleam, [x, tall * 0.3, z], [10, 2, 10])
      kit.add(station, kit.ball, lilac, [x, tall - 14, z], [4, 4, 4])
    }
    for (let i = 0; i < 8; i++) {
      spire(230 + (i % 2) * 60, 80 + i * 150, 190 + (i % 3) * 60)
      spire(-300 - (i % 2) * 60, 80 + i * 150, 210 + ((i + 1) % 3) * 60)
    }
    for (let i = 0; i < 5; i++) spire(130 + i * 60, -200 - i * 20, 340 - i * 45)

    // Violet shadow gathered under and beside the road.
    for (let i = 0; i < 6; i++) {
      kit.haze(station, style.shade, 0.5, [560, 20, 60 + i * 230], [760, 420])
      kit.haze(station, style.shade, 0.5, [-700, 20, 120 + i * 230], [760, 420])
    }

    // Domed salons for the liners' passengers, beyond the apron.
    for (let i = 0; i < 5; i++) {
      const z = -48 + i * 42
      kit.add(station, kit.tube, violet, [68, -3, z], [17, 8, 17])
      kit.add(station, kit.ball, gold, [68, 1, z], [14, 15, 14])
      kit.add(station, kit.tube, gleam, [68, 1.6, z], [17.4, 1.2, 17.4])
    }
  },
}
