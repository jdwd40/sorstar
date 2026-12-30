import { Group, TorusGeometry } from 'three'
import { RIBS } from '../bay'
import { Girders } from '../girders'
import type { WorldLook } from './look'

/** Nextera: clean white gantries square over the road, and fields of blue research arrays all turned the same way. */
export const nextera: WorldLook = {
  // High and whole on the right.
  sky: { arriving: [3300, 2100, -9500, 2100], leaving: [-5600, 1500, 7000, 2300] },
  bay: {
    wall: '#c9d6e4', shell: '#aebccd', rib: '#f1f5f9', floor: '#26364d', door: '#dbe4ee',
    // Clean white, with screens along the wall and rings of light to fly through.
    dress(kit, bay, style) {
      const line = kit.light(style.rim, true)
      const screen = kit.light('#0c2a4a', true)
      for (const z of RIBS) {
        for (const side of [-1, 1]) {
          kit.add(bay, kit.box, screen, [side * 14.2, 14.6, z - 8.2], [0.4, 5.4, 9])
          for (let i = 0; i < 4; i++) kit.add(bay, kit.box, line, [side * 13.95, 12.8 + i * 1.2, z - 8.2 + ((i * 5) % 3) - 1], [0.1, 0.4, 7 - ((i * 3 + Math.round(z)) & 3) * 1.4])
          kit.add(bay, kit.box, line, [side * 13.9, 16.4, z], [0.3, 9, 0.5])
        }
        kit.add(bay, kit.box, line, [0, 21.6, z], [22, 0.3, 0.5])
      }
    },
  },
  scatter: 'farm',
  build(kit, station, style) {
    const white = kit.paint('#f1f5f9', true)
    const panel = kit.light(style.core, true)
    const line = kit.light(style.rim, true)

    // Gantries: thin white frames, exactly alike.
    for (let i = 0; i < 7; i++) {
      const z = 130 + i * 180
      for (const x of [-262, 62]) {
        const leg = new Girders(kit, station, [x, 0, z], true, white)
        leg.box([0, 24, 0], [6, 156, 6])
        leg.drum([0, 0], -40, -14, 9, 13)
        leg.drum([0, 0], -28, -25.6, 12, 12.4, line, true)
        leg.tip([0, 0], -52, 8, 50)
      }
      kit.add(station, kit.box, white, [-100, 100, z], [330, 6, 6])
      kit.add(station, kit.box, line, [-100, 96, z], [318, 1.6, 2])
    }

    // Arrays: a mast, a yoke, and a tilted face ruled into cells.
    const array = (x: number, y: number, z: number, size: number) => {
      const mast = new Girders(kit, station, [x, y, z], true, white)
      mast.truss([0, -120 * size, 0], [0, -4 * size, 0], 7 * size)
      mast.drum([0, 0], -96 * size, -70 * size, 8 * size, 15 * size)
      mast.tip([0, 0], -120 * size, 9 * size, 56 * size)
      // The tilted parts are held together, to survive the port being turned.
      const tilted = new Group()
      tilted.position.set(x, y, z)
      tilted.rotation.x = -0.45
      station.add(tilted)
      const face = (across: number, up: number, w: number, h: number, light: boolean) =>
        kit.add(
          tilted,
          kit.box,
          light ? line : panel,
          [across * size, up * size, 0],
          [w * size, h * size, (light ? 3.4 : 2) * size],
        )
      face(0, 0, 120, 74, false)
      for (const across of [-60, -20, 20, 60]) face(across, 0, 1.4, 74, true)
      for (const up of [-37, 0, 37]) face(0, up, 121, 1.4, true)
    }
    for (let i = 0; i < 6; i++) {
      array(260 + (i % 2) * 130, 70, 100 + i * 200, 1)
      array(-370 - (i % 2) * 130, 60, 160 + i * 200, 1)
    }

    // The great dish past the berth, and its ring of receivers.
    const stem = new Girders(kit, station, [40, 0, -330], true, white)
    stem.truss([0, -110, 0], [0, 205, 0], 20)
    stem.ring([0, 60, 0], 56, 7)
    stem.tip([0, 0], -110, 20, 90)
    // Held together, so that it faces the same way when the port is turned.
    const dish = new Group()
    dish.position.set(40, 230, -300)
    station.add(dish)
    const bowl = kit.add(dish, kit.cone, white, [0, 0, 0], [130, 60, 130])
    bowl.rotation.x = -Math.PI / 2
    kit.add(dish, kit.own(new TorusGeometry(131, 4, 6, 48)), line, [0, 0, 30], [1, 1, 1])
    kit.add(dish, kit.ball, line, [0, 0, 85], [11, 11, 11])

    // White laboratories beyond the apron, coupled end to end.
    const labs = new Girders(kit, station, [66, 0, 35], true, white)
    labs.truss([0, -6, -92], [0, -6, 92], 10)
    for (const z of [-68, 0, 68]) labs.tip([0, z], -9, 10, 52)
    for (let i = 0; i < 6; i++) {
      labs.hull([0, 0, -85 + i * 34], [26, 16, 27], white, 4)
      labs.box([0, 1, -85 + i * 34], [26.4, 1.6, 22], line)
    }
  },
}
