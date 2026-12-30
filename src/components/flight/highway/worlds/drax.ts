import { sequence } from '../kit'
import { BAY, RIBS } from '../bay'
import { Girders } from '../girders'
import type { WorldLook } from './look'

/**
 * Drax-7: hardly a port at all. A chain of small red beacons leads through the
 * dust to one berth with a dome, a mast and nobody else about.
 */
export const drax: WorldLook = {
  // A wide red horizon right under the road.
  sky: { arriving: [-2600, -5850, -9500, 6500], leaving: [2600, -4400, 7500, 4900] },
  bay: {
    wall: '#5d6873', shell: '#4b5563', rib: '#7b8794', floor: '#2f3740', door: '#64748b', open: true,
    // The roof went long ago. Odd plates on the walls, bulbs on a wire, and stars.
    dress(kit, bay) {
      const plates = ['#7c4a32', '#3f6470', '#6b7280', '#8a6d3b'].map((tone) => kit.paint(tone, true))
      const bulb = kit.light('#ffe3a3', true)
      RIBS.forEach((z, i) => {
        for (const side of [-1, 1]) {
          for (let j = 0; j < 3; j++) {
            const plate = kit.add(bay, kit.box, plates[(i * 3 + j + (side > 0 ? 1 : 0)) % 4], [side * 14.52, [1, 12.6, 17][j], z - 4 - ((i * 5 + j * 4) % 8)], [0.12, 3.4, 4.4])
            plate.rotation.x = ((i + j) % 3) * 0.12 - 0.12
          }
        }
        for (let j = 0; j < 7; j++) {
          const x = -12 + j * 4
          const sag = 20.6 - (1 - (x / 12) ** 2) * 2.4
          kit.add(bay, kit.bead, bulb, [x, sag, z - 8], [0.34, 0.42, 0.34])
          if (j < 6) kit.add(bay, kit.box, plates[2], [x + 2, 20.8 - (1 - ((x + 2) / 12) ** 2) * 2.4, z - 8], [4, 0.1, 0.1])
        }
        if (i % 4 === 1) kit.add(bay, kit.box, plates[i % 3], [i % 8 === 1 ? 6 : -7, BAY.roof, z - 8], [13, 0.5, 15])
      })
    },
  },
  scatter: 'none',
  hall: false,
  build(kit, station, style) {
    const random = sequence(41)
    const steel = kit.paint('#64748b', true)
    const worn = kit.paint(style.shade, true)
    const lamp = kit.light(style.rim, true)
    const wink = (x: number, y: number, z: number, size: number) => kit.haze(station, style.rim, 0.75, [x, y, z], [size, size])

    // The beacon chain: pairs beside the road, then single file up and away past the berth.
    const beacon = (x: number, y: number, z: number, size: number) => {
      kit.add(station, kit.box, steel, [x, y - 14 * size, z], [1.6 * size, 26 * size, 1.6 * size])
      kit.add(station, kit.cone, worn, [x, y - 28 * size, z], [6 * size, 9 * size, 6 * size]).rotation.z = Math.PI
      kit.add(station, kit.bead, lamp, [x, y, z], [3 * size, 3 * size, 3 * size])
      wink(x, y, z, 26 * size)
    }
    for (let i = 0; i < 7; i++) {
      beacon(62, 26, 120 + i * 170, 1)
      beacon(-256, 34, 120 + i * 170, 1)
    }
    for (let i = 0; i < 9; i++) beacon(70 + i * i * 7, 60 + i * 34, -200 - i * 120, 1.5 + i * 0.25)

    // One dome, one mast, one tank, one dish.
    // All of it on one small station, patched and long past its best.
    const post = new Girders(kit, station, [84, 0, 60], true, worn)
    post.drum([0, 0], -26, -4, 22, 30)
    post.drum([0, 0], -13, -11, 28, 28.6, lamp, true)
    post.truss([0, -26, 0], [0, -72, 0], 9, steel)
    post.tank([14, -48, 0], 6, 30, steel, true)
    post.tip([0, 0], -72, 9, 50)
    post.wings([-4, -40, 0], 38, 12, 0.8)
    kit.add(station, kit.ball, steel, [84, -4, 76], [21, 19, 21])
    kit.add(station, kit.box, lamp, [63.6, 2, 76], [1, 5, 9])
    kit.add(station, kit.tube, worn, [88, 4, 34], [9, 18, 9])
    kit.add(station, kit.box, steel, [68, 45, 24], [2, 100, 2])
    kit.add(station, kit.cone, steel, [68, 74, 24], [11, 7, 11]).rotation.z = 0.9
    kit.add(station, kit.ball, lamp, [68, 97, 24], [2.5, 2.5, 2.5])
    wink(68, 97, 24, 30)

    // Banks of dust on either hand, thick enough to blur the stars.
    for (let i = 0; i < 16; i++) {
      const side = i % 2 ? 1 : -1
      const x = side < 0 ? -620 - random() * 260 : 470 + random() * 260
      kit.haze(station, style.core, 0.34, [x, -60 + random() * 90, -500 + i * 110], [700, 190 + random() * 120])
    }
  },
}
