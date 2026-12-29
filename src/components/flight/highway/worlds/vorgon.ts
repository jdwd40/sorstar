import { BAY, RIBS } from '../bay'
import type { WorldLook } from './look'

/**
 * Vorgon Foundry: heavy trusses over the whole highway, blast furnaces with
 * their tops alight, and a crucible pouring beside the port.
 */
export const vorgon: WorldLook = {
  // Grey and ringed, low on the left behind the trusses.
  sky: { arriving: [-3600, 500, -9000, 1700], leaving: [5200, 1200, 7000, 1500] },
  bay: {
    wall: '#4a4247', shell: '#39343a', rib: '#5b5057', floor: '#242126', door: '#7f1d1d', trim: '#fb7a3c',
    // Pipes as thick as a truck, and channels of melt behind the grilles.
    dress(kit, bay) {
      const soot = kit.paint('#6b5a55', true)
      const molten = kit.light('#ff8a3d', true)
      const long = BAY.mouth - BAY.end
      for (const side of [-1, 1]) {
        for (const [y, r] of [[17.4, 1.1], [14.4, 0.8]]) kit.add(bay, kit.tube, soot, [side * 13.5, y, (BAY.mouth + BAY.end) / 2], [r, long, r]).rotation.x = Math.PI / 2
        kit.add(bay, kit.box, molten, [side * 14.3, -2.6, (BAY.mouth + BAY.end) / 2], [0.5, 0.9, long])
        for (const z of RIBS) {
          kit.add(bay, kit.tube, kit.paint('#a16207', true), [side * 13.5, 17.4, z - 5], [1.35, 1.2, 1.35]).rotation.x = Math.PI / 2
          kit.add(bay, kit.box, molten, [side * 14.4, 11.4, z - 8.2], [0.3, 1.8, 7])
          for (let j = -3; j <= 3; j++) kit.add(bay, kit.box, soot, [side * 14.2, 11.4, z - 8.2 + j], [0.4, 2.4, 0.3])
        }
      }
    },
  },
  scatter: 'rock',
  build(kit, station, style) {
    const iron = kit.paint(style.shade, true)
    const plate = kit.paint(style.core, true)
    const soot = kit.paint('#1f242c', true)
    const lamp = kit.light(style.rim, true)
    const molten = kit.light('#ffd9a0', true)
    const glow = (at: readonly [number, number, number], size: readonly [number, number]) =>
      kit.haze(station, style.rim, 0.5, at, size)

    // Trusses: two chords, posts and crossed braces, on legs clear of every lane and of the tugs.
    for (let i = 0; i < 5; i++) {
      const z = -190 + i * 300
      for (const y of [84, 122]) kit.add(station, kit.box, iron, [-59, y, z], [450, 9, 16])
      for (let x = -260; x <= 140; x += 50) kit.add(station, kit.box, iron, [x, 103, z], [6, 32, 12])
      for (let j = 0; j < 8; j++) {
        kit.add(station, kit.box, plate, [-235 + j * 50, 103, z], [58, 5, 8]).rotation.z = j % 2 ? 0.6 : -0.6
      }
      for (const x of [-268, 150]) {
        for (const leg of [-11, 11]) kit.add(station, kit.box, iron, [x + leg, 20, z], [8, 210, 14])
        for (let y = -60; y < 80; y += 34) kit.add(station, kit.box, plate, [x, y, z], [26, 5, 9])
      }
      for (const x of [-190, -60, 70]) kit.add(station, kit.box, lamp, [x, 78, z], [16, 3, 18])
    }

    // Blast furnaces: a wide belly, a throat, and fire at the top.
    const furnace = (x: number, z: number, size: number) => {
      kit.add(station, kit.tube, soot, [x, -20 * size, z], [46 * size, 120 * size, 46 * size])
      kit.add(station, kit.cone, iron, [x, 82 * size, z], [46 * size, 90 * size, 46 * size])
      kit.add(station, kit.tube, soot, [x, 105 * size, z], [18 * size, 90 * size, 18 * size])
      for (const y of [-40, 0, 36]) kit.add(station, kit.tube, plate, [x, y * size, z], [48 * size, 5 * size, 48 * size])
      kit.add(station, kit.tube, lamp, [x, 20 * size, z], [47 * size, 8 * size, 47 * size])
      kit.add(station, kit.tube, molten, [x, 152 * size, z], [14 * size, 5 * size, 14 * size])
      glow([x, 168 * size, z], [190 * size, 190 * size])
    }
    furnace(250, 250, 1)
    furnace(275, 560, 1.15)
    furnace(255, 880, 0.95)
    furnace(-345, 120, 1.1)
    furnace(-355, 480, 1)
    furnace(-345, 800, 1.2)

    // The crucible, hung high past the berth, with its pour lighting the yard.
    kit.add(station, kit.tube, soot, [150, 190, -270], [58, 84, 58])
    kit.add(station, kit.tube, plate, [150, 228, -270], [63, 11, 63])
    kit.add(station, kit.tube, molten, [150, 235, -270], [54, 3, 54])
    for (const x of [78, 222]) kit.add(station, kit.box, iron, [x, 120, -270], [12, 400, 16])
    kit.add(station, kit.box, iron, [150, 318, -270], [170, 14, 18])
    kit.add(station, kit.box, lamp, [90, 90, -262], [12, 220, 8])
    kit.add(station, kit.box, molten, [90, 90, -257], [5, 220, 2])
    glow([180, -10, -250], [320, 220])
    glow([150, 240, -255], [420, 260])

    // Tankers drawn up beyond the apron.
    for (let i = 0; i < 6; i++) {
      const z = -40 + i * 58
      const tank = kit.add(station, kit.tube, i % 2 ? plate : iron, [66, 0, z], [9, 44, 9])
      tank.rotation.x = Math.PI / 2
      for (const end of [-22, 22]) kit.add(station, kit.ball, soot, [66, 0, z + end], [9, 9, 6])
      kit.add(station, kit.box, lamp, [57, 0, z], [0.8, 2, 30])
    }
  },
}
