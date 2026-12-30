import { Group, TorusGeometry } from 'three'
import { sequence } from '../kit'
import { RIBS, STEP } from '../bay'
import { Girders } from '../girders'
import type { WorldLook } from './look'

/**
 * Telos: orbital fisheries. Round pens of bright water lie below the road on
 * both sides, each under a tent of nets, with cloud streaming between them.
 */
export const telos: WorldLook = {
  // Huge and close on the left, half its height above the road.
  sky: { arriving: [-4700, -900, -9000, 3300], leaving: [5600, -900, 7000, 2900] },
  bay: {
    wall: '#3f8492', shell: '#2f6573', rib: '#a9d6dc', floor: '#1d3f4d', door: '#0e7490',
    // Tanks set in the wall, lit from behind, with whatever is being shipped swimming in them.
    dress(kit, bay, style) {
      const water = kit.light('#1aa3bd', true)
      const deep = kit.light('#0d6f8c', true)
      const foam = kit.light(style.rim, true)
      RIBS.forEach((z, i) => {
        for (const side of [-1, 1]) {
          kit.add(bay, kit.box, i % 2 ? water : deep, [side * 14.3, 14.6, z - 8.2], [0.5, 7.4, 11])
          kit.add(bay, kit.box, foam, [side * 14, 18.4, z - 8.2], [0.6, 0.4, 11.4])
          for (let j = 0; j < 6; j++) {
            const y = 12 + ((j * 7 + i * 3) % 5) * 1.2
            const at = z - 12.4 + ((j * 5 + i) % 6) * 1.6
            if (j % 2) kit.add(bay, kit.bead, foam, [side * 13.98, y, at], [0.1, 0.2, 0.2])
            else kit.add(bay, kit.bead, kit.paint('#fb923c', true), [side * 13.98, y, at], [0.12, 0.35, 0.95])
          }
        }
        kit.add(bay, kit.tube, kit.paint('#d6b48a', true), [0, 20.4, z - 8.2], [0.7, STEP, 0.7]).rotation.x = Math.PI / 2
      })
    },
  },
  scatter: 'farm',
  build(kit, station, style) {
    const random = sequence(17)
    const frame = kit.paint('#e6f4f1', true)
    const deep = kit.paint(style.shade, true)
    const water = kit.light(style.core, true)
    const foam = kit.light(style.detail, true)
    const cork = kit.light('#fb923c', true)
    const hoop = kit.own(new TorusGeometry(1, 0.045, 4, 24))

    /** One pen: water in a white hoop, floats round it, and nets hung from a mast. */
    const pen = (x: number, y: number, z: number, wide: number, tall: number) => {
      kit.add(station, kit.tube, water, [x, y, z], [wide, 3, wide])
      kit.add(station, kit.tube, foam, [x, y + 1, z], [wide * 0.55, 3, wide * 0.55])
      kit.add(station, kit.tube, water, [x, y + 2, z], [wide * 0.47, 3, wide * 0.47])
      kit.add(station, hoop, frame, [x, y + 3, z], [wide, wide, wide]).rotation.x = Math.PI / 2
      for (let i = 0; i < 10; i++) {
        const a = (i / 10) * Math.PI * 2
        kit.add(station, kit.rock, cork, [x + Math.cos(a) * wide, y + 7, z + Math.sin(a) * wide], [4, 4, 4])
      }
      kit.add(station, kit.box, frame, [x, y + tall / 2, z], [4, tall, 4])
      // Under the water: the bowl it lies in, and the mast going on through to a tip.
      const bowl = new Girders(kit, station, [x, y, z], true, deep)
      bowl.drum([0, 0], -wide * 0.42, -1.4, wide * 0.3, wide * 0.99, deep, true)
      bowl.drum([0, 0], -wide * 0.2, -wide * 0.17, wide * 0.68, wide * 0.74, foam, true)
      bowl.tip([0, 0], -wide * 0.42, wide * 0.3, tall * 0.5)
      kit.add(station, kit.rock, cork, [x, y + tall + 3, z], [5, 5, 5])
      // The nets, as the lines they hang by, with two hoops to spread them. Those
      // that lean along the road are held together, to survive the port being turned.
      const along = new Group()
      along.position.set(x, y + tall / 2, z)
      station.add(along)
      const lean = Math.atan2(wide, tall)
      const line = Math.hypot(wide, tall)
      for (const side of [-1, 1]) {
        kit.add(station, kit.box, frame, [x + (side * wide) / 2, y + tall / 2, z], [1.4, line, 1.4]).rotation.z = side * lean
        kit.add(along, kit.box, frame, [0, 0, (side * wide) / 2], [1.4, line, 1.4]).rotation.x = -side * lean
      }
      for (const up of [0.35, 0.68]) {
        const r = wide * (1 - up)
        kit.add(station, hoop, frame, [x, y + tall * up, z], [r, r, r * 0.6]).rotation.x = Math.PI / 2
      }
    }
    for (let i = 0; i < 5; i++) {
      const z = 30 + i * 260
      pen(245 + (i % 2) * 40, -34 + (i % 3) * 14, z + 90, 84, 150 + random() * 60)
      pen(-355 - (i % 2) * 40, -28 + (i % 3) * 16, z, 92, 160 + random() * 60)
    }
    // The biggest of them stands past the berth, off the end of the slip.
    pen(215, -20, -330, 150, 330)

    // Produce ships taking on the catch: round green holds on a pale spine.
    for (let i = 0; i < 5; i++) {
      const z = -30 + i * 78
      kit.add(station, kit.box, frame, [68, -5, z], [5, 5, 68])
      for (let j = 0; j < 4; j++) kit.add(station, kit.lantern, j % 2 ? deep : foam, [68, 1, z - 24 + j * 16], [8.5, 8.5, 8])
      kit.add(station, kit.box, cork, [59, -5, z], [0.8, 1.6, 40])
    }

    // Cloud in long bands, below and beside the road.
    for (let i = 0; i < 9; i++) {
      const z = -460 + i * 190
      kit.haze(station, style.rim, 0.3, [-760 - random() * 160, -95 + random() * 60, z], [1000, 120 + random() * 60])
      kit.haze(station, style.rim, 0.3, [680 + random() * 160, -95 + random() * 60, z], [1000, 120 + random() * 60])
    }
  },
}
