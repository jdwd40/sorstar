import { TorusGeometry } from 'three'
import { RIBS } from '../bay'
import { Girders } from '../girders'
import type { WorldLook } from './look'

/**
 * Aurelia Prime: a gold crown lying flat above the port with white spires
 * through it, passenger liners at anchor down both sides, and violet dusk
 * underneath.
 */
export const aurelia: WorldLook = {
  // High on the right with its gold ring across half the sky.
  sky: { arriving: [3300, 2300, -9500, 1900], leaving: [-4600, 1900, 7000, 1500] },
  bay: {
    wall: '#e4d6c0', shell: '#cdbfa8', rib: '#d9b45a', floor: '#4b3d63', door: '#6d4fa3',
    // Gilded arches, long banners and lanterns: even the freight comes in by the front door.
    dress(kit, bay, style) {
      const violet = kit.paint('#7c5cc4', true)
      const gold = kit.paint('#f0c75e', true)
      const lantern = kit.light('#ffe9b0', true)
      for (const z of RIBS) {
        for (const side of [-1, 1]) {
          kit.add(bay, kit.box, violet, [side * 14.3, 15.4, z - 8.2], [0.3, 10, 4.6])
          kit.add(bay, kit.box, gold, [side * 14.1, 20.6, z - 8.2], [0.6, 0.5, 5.4])
          kit.add(bay, kit.box, kit.light(style.rim, true), [side * 14.1, 16, z - 8.2], [0.2, 3, 1.4])
          kit.add(bay, kit.lantern, lantern, [side * 13.8, 11, z], [0.8, 1, 0.8])
        }
        kit.add(bay, kit.box, gold, [0, 19.6, z], [0.2, 4.4, 0.2])
        kit.add(bay, kit.lantern, lantern, [0, 17, z], [1.4, 1.6, 1.4])
      }
    },
  },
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
      // As long below the road as above it: gold at both ends.
      const spindle = new Girders(kit, station, [x, 0, z], true)
      spindle.drum([0, 0], -40, tall - 60, wide, wide, ivory, true)
      spindle.drum([0, 0], -40 - wide * 6, -40, wide * 0.12, wide, gold, true)
      spindle.stay([0, -40 - wide * 6, 0], [0, -40 - wide * 8, 0], 2)
      spindle.beacon([0, -40 - wide * 8, 0], 4)
      spindle.ring([0, tall * 0.3 - 60, 0], wide * 2.3, wide * 0.24, gold)
      kit.add(station, kit.cone, gold, [x, tall - 60 + wide * 4, z], [wide, wide * 8, wide])
      kit.add(station, kit.bead, shine, [x, tall - 60 + wide * 8, z], [wide * 0.4, wide * 0.4, wide * 0.4])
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
      for (const end of [-1, 1]) kit.add(station, kit.lantern, ivory, [x, y, z + (end * long) / 2], [wide, wide * 0.8, wide * 2.4])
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

    // A promenade beyond the apron, along the back of a long white hull, with lamps on it.
    const walk = new Girders(kit, station, [70, 0, 150], true, ivory)
    walk.hull([0, -15, 0], [30, 16, 520], ivory, 1.6, 7)
    for (const end of [-1, 1]) walk.tank([0, -16, end * 262], 7, 34, gold)
    for (const z of [-170, 0, 170]) {
      walk.drum([0, z], -42, -23, 5, 10, violet)
      walk.tip([0, z], -42, 5, 40, -1, gold)
    }
    kit.add(station, kit.box, gold, [54.4, -7, 150], [1.2, 2, 520])
    for (let i = 0; i < 11; i++) {
      kit.add(station, kit.box, violet, [66, -1, -90 + i * 48], [1.4, 14, 1.4])
      kit.add(station, kit.bead, shine, [66, 7, -90 + i * 48], [2.4, 2.4, 2.4])
    }

    // Dusk gathered under everything.
    for (let i = 0; i < 6; i++) {
      kit.haze(station, style.shade, 0.5, [-640, -40, -420 + i * 280], [760, 330])
      kit.haze(station, style.shade, 0.5, [560, -40, -420 + i * 280], [760, 330])
    }
  },
}
