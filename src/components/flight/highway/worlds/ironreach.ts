import { TorusGeometry } from 'three'
import { sequence } from '../kit'
import { RIBS } from '../bay'
import { Girders } from '../girders'
import type { WorldLook } from './look'

/** Ironreach Colony: ring docks the whole highway runs through, and ore gantries with amber lamps. */
export const ironreach: WorldLook = {
  // A small dark world high on the left, its ring across the lanes.
  sky: { arriving: [-2500, 1500, -9000, 1900], leaving: [5200, 900, 7000, 1700] },
  bay: {
    wall: '#8a5a3c', shell: '#6e4a35', rib: '#a3673f', floor: '#3a3330', door: '#b45309', trim: '#fbbf24',
    // Hoppers of ore overhead, with their chutes, and spill in the corners.
    dress(kit, bay) {
      const iron = kit.paint('#57483f', true)
      const ore = kit.paint('#94694c', true)
      const lamp = kit.light('#fb923c', true)
      RIBS.forEach((z, i) => {
        if (i % 2 === 0) {
          for (const x of [-8.6, 8.6]) {
            kit.add(bay, kit.box, iron, [x, 19, z - 8], [5, 4, 8])
            kit.add(bay, kit.cone, iron, [x, 16.2, z - 8], [2.2, 2, 2.2]).rotation.z = Math.PI
            kit.add(bay, kit.rock, ore, [x, 21, z - 8], [2.4, 1.4, 3.6])
            kit.add(bay, kit.box, lamp, [x, 17.4, z - 3.9], [3, 0.5, 0.2])
          }
        }
        for (const side of [-1, 1]) for (let j = 0; j < 3; j++) kit.add(bay, kit.rock, j % 2 ? iron : ore, [side * 14.1, -3.2, z - 4 - j * 3.4], [1, 0.9 + j * 0.4, 1.5])
      })
    },
  },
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
    // Hoppers heaped with ore beyond the apron, slung along one keel.
    const keel = new Girders(kit, station, [64, 0, 31], true, iron)
    keel.truss([0, -11, -112], [0, -11, 112], 8)
    for (const z of [-78, 0, 78]) keel.tip([0, z], -14, 8, 50)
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
        const mast = new Girders(kit, station, [x, 0, z], true, iron)
        mast.truss([0, -70, 0], [0, tall - 40, 0], 15)
        mast.drum([0, 0], -30, -4, 15, 21, rust)
        mast.drum([0, 0], -18, -15.4, 18.6, 19.2, lamp, true)
        mast.tip([0, 0], -70, 15, 74)
        mast.tip([0, 0], tall - 38, 8, 30, 1)
        mast.stay([0, tall - 14, 0], [side * 92, tall - 38, 0], 1.6)
        kit.add(station, kit.box, rust, [x + side * 38, tall - 40, z], [120, 5, 6])
        kit.add(station, kit.box, lamp, [x - side * 20, tall - 45, z], [5, 5, 5])
        kit.add(station, kit.box, lamp, [x + side * 96, tall - 45, z], [5, 5, 5])
        const ore = kit.add(station, kit.rock, iron, [x + side * 80, tall - 110, z], [30, 24, 34])
        ore.rotation.set(random() * 3, random() * 3, 0)
      }
    }
  },
}
