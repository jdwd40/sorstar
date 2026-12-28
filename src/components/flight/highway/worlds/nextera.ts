import { Group, TorusGeometry } from 'three'
import type { WorldLook } from './look'

/** Nextera: clean white gantries square over the road, and fields of blue research arrays all turned the same way. */
export const nextera: WorldLook = {
  // High and whole on the right.
  sky: { arriving: [3300, 2100, -9500, 2100], leaving: [-5600, 1500, 7000, 2300] },
  scatter: 'farm',
  build(kit, station, style) {
    const white = kit.paint('#f1f5f9', true)
    const panel = kit.light(style.core, true)
    const line = kit.light(style.rim, true)

    // Gantries: thin white frames, exactly alike.
    for (let i = 0; i < 7; i++) {
      const z = 130 + i * 180
      for (const x of [-262, 62]) kit.add(station, kit.box, white, [x, 42, z], [6, 120, 6])
      kit.add(station, kit.box, white, [-100, 100, z], [330, 6, 6])
      kit.add(station, kit.box, line, [-100, 96, z], [318, 1.6, 2])
    }

    // Arrays: a mast, a yoke, and a tilted face ruled into cells.
    const array = (x: number, y: number, z: number, size: number) => {
      kit.add(station, kit.box, white, [x, y - 60 * size, z], [5 * size, 110 * size, 5 * size])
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
    kit.add(station, kit.box, white, [40, 40, -330], [16, 330, 16])
    // Held together, so that it faces the same way when the port is turned.
    const dish = new Group()
    dish.position.set(40, 230, -300)
    station.add(dish)
    const bowl = kit.add(dish, kit.cone, white, [0, 0, 0], [130, 60, 130])
    bowl.rotation.x = -Math.PI / 2
    kit.add(dish, kit.own(new TorusGeometry(131, 4, 6, 48)), line, [0, 0, 30], [1, 1, 1])
    kit.add(dish, kit.ball, line, [0, 0, 85], [11, 11, 11])

    // White laboratories beyond the apron.
    for (let i = 0; i < 6; i++) {
      kit.add(station, kit.box, white, [66, 0, -50 + i * 34], [26, 14, 26])
      kit.add(station, kit.box, line, [66, 3, -50 + i * 34], [26.6, 1.6, 26.6])
    }
  },
}
