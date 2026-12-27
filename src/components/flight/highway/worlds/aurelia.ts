import { TorusGeometry } from 'three'
import type { WorldLook } from './look'

/**
 * Aurelia Prime: a gold crown lying flat above the port with white spires
 * through it, passenger liners at anchor down both sides, and violet dusk
 * underneath.
 */
export const aurelia: WorldLook = {
  // High on the right with its gold ring across half the sky.
  sky: { arriving: [3300, 2300, -9500, 1900], leaving: [-4600, 1900, 7000, 1500] },
  scatter: 'farm',
  build(kit, station, style) {
    const ivory = kit.paint('#f5f0ff', true)
    const violet = kit.paint(style.shade, true)
    const gold = kit.paint(style.ring ?? style.core, true)
    const shine = kit.light(style.detail, true)
    const lilac = kit.light(style.rim, true)

    // The crown: one great hoop held level over every lane, lit from below.
    for (const [radius, thick, y, metal] of [
      [250, 11, 190, gold],
      [250, 3.5, 177, shine],
      [205, 4, 214, gold],
    ] as const) {
      const hoop = kit.add(station, kit.own(new TorusGeometry(radius, thick, 8, 72)), metal, [-40, y, -330], [1, 1, 1])
      hoop.rotation.x = Math.PI / 2
    }
    const spire = (x: number, z: number, tall: number, wide: number) => {
      kit.add(station, kit.tube, ivory, [x, tall / 2 - 60, z], [wide, tall, wide])
      kit.add(station, kit.cone, gold, [x, tall - 60 + wide * 4, z], [wide, wide * 8, wide])
      kit.add(station, kit.ball, shine, [x, tall - 60 + wide * 8, z], [wide * 0.4, wide * 0.4, wide * 0.4])
      for (const up of [0.35, 0.6, 0.85]) kit.add(station, kit.tube, lilac, [x, tall * up - 60, z], [wide * 1.06, 4, wide * 1.06])
    }
    spire(150, -330, 380, 17)
    spire(-280, -330, 380, 17)
    spire(190, -250, 250, 12)
    spire(-320, -250, 250, 12)
    spire(225, -190, 170, 9)
    spire(-350, -190, 170, 9)

    // Liners at anchor: a long white hull, a gold keel line and three decks of windows.
    const liner = (x: number, y: number, z: number, long: number) => {
      const wide = long * 0.085
      const hull = kit.add(station, kit.tube, ivory, [x, y, z], [wide, long, wide * 0.8])
      hull.rotation.x = Math.PI / 2
      for (const end of [-1, 1]) kit.add(station, kit.ball, ivory, [x, y, z + (end * long) / 2], [wide, wide * 0.8, wide * 2.4])
      kit.add(station, kit.box, violet, [x, y + wide * 0.9, z], [wide * 1.1, wide * 0.7, long * 0.62])
      kit.add(station, kit.box, gold, [x, y + wide * 1.32, z], [wide * 1.2, wide * 0.16, long * 0.66])
      for (const [up, out] of [[0.3, 0.94], [-0.05, 1.01], [0.95, 0.56]] as const) {
        for (const side of [-1, 1]) kit.add(station, kit.box, shine, [x + side * wide * out, y + wide * up, z], [0.8, wide * 0.13, long * (up > 0.5 ? 0.56 : 0.86)])
      }
    }
    for (let i = 0; i < 3; i++) {
      liner(215 + (i % 2) * 40, 34 + i * 12, 170 + i * 390, 270)
      liner(-330 - (i % 2) * 40, 44 + i * 10, 60 + i * 390, 290)
    }

    // A promenade beyond the apron, with lamps along it.
    kit.add(station, kit.box, ivory, [70, -9, 150], [30, 4, 520])
    kit.add(station, kit.box, gold, [54.4, -7, 150], [1.2, 2, 520])
    for (let i = 0; i < 11; i++) {
      kit.add(station, kit.box, violet, [66, -1, -90 + i * 48], [1.4, 14, 1.4])
      kit.add(station, kit.ball, shine, [66, 7, -90 + i * 48], [2.4, 2.4, 2.4])
    }

    // Dusk gathered under everything.
    for (let i = 0; i < 6; i++) {
      kit.haze(station, style.shade, 0.5, [-640, -40, -420 + i * 280], [760, 330])
      kit.haze(station, style.shade, 0.5, [560, -40, -420 + i * 280], [760, 330])
    }
  },
}
