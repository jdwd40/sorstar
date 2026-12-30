import { Color, Group, InstancedMesh, MeshBasicMaterial, MeshLambertMaterial, Object3D } from 'three'
import { BAY, doorsOpen, type Bay } from './bay'
import { sequence, type Kit } from './kit'

/**
 * What moves in a port: lamps that run in towards the berth, cranes shifting
 * boxes, carts on the far side of the apron, a welder at work and the red
 * lamps on anything tall. Two draw calls a port, however much of it there is.
 *
 * It is worked out from the flight's own clock, so it stops when that does, and
 * it is only scenery: none of it stands where a ship or its traffic goes. For
 * whoever asked for less movement everything holds still and stays lit.
 */

/** Where the cranes stand, back along the road from the berth. Their frames are built with the port. */
export const CRANES = [152, 236] as const
export const CRANE = { near: 52, far: 116, beam: 56 } as const
/** Lamps down each edge of the way in, between the fixed ones. */
const CHASE = 10
const CARTS = 4
const BOX_TONES = ['#0e7490', '#b45309', '#4d7c0f', '#94a3b8']
/** Further off than this nothing here can be made out. */
const LIFE_RANGE = 2600

/** The inside of the bay is a speck from here on, even with its doors open. */
const INSIDE_RANGE = 1500

/** 0 to 1 and back again, resting a while at either end. */
const swing = (t: number): number => {
  const u = ((t % 2) + 2) % 2
  const v = Math.min(1, Math.max(0, ((u < 1 ? u : 2 - u) - 0.15) / 0.7))
  return v * v * (3 - 2 * v)
}

export class PortLife {
  readonly group = new Group()
  private readonly lamps: InstancedMesh
  private readonly boxes: InstancedMesh
  private readonly part = new Object3D()
  private readonly tone = new Color()
  private readonly rim: Color
  private readonly paints = BOX_TONES.map((tone) => new Color(tone))
  private lit = 0
  private built = 0

  /** `across` moves a point from the first road's port to this one's, and `end` is -1 for a port that is being left. */
  constructor(
    kit: Kit,
    rim: string,
    private readonly across: (x: number) => number,
    private readonly end: 1 | -1,
    private readonly hall: boolean,
    private readonly bay: Bay,
    /** Bracing and the like, which nobody can make out from further off than the rest. */
    private readonly fine: Group,
  ) {
    this.rim = new Color(rim)
    this.lamps = kit.own(new InstancedMesh(kit.box, kit.own(new MeshBasicMaterial({ fog: false })), CHASE * 2 + 40))
    this.boxes = kit.own(new InstancedMesh(kit.box, kit.own(new MeshLambertMaterial({ flatShading: true, fog: false })), 32))
    for (const mesh of [this.lamps, this.boxes]) {
      // Coloured from the start, so that the shader is made with everyone else's.
      mesh.setColorAt(0, this.rim)
      mesh.frustumCulled = false
      this.group.add(mesh)
    }
    this.update(0, true)
  }

  private add(mesh: InstancedMesh, i: number, x: number, y: number, z: number, w: number, h: number, l: number, color: Color, share = 1): void {
    if (i >= mesh.instanceMatrix.count) return
    const { part } = this
    part.position.set(this.across(x), y, z * this.end)
    part.scale.set(w, h, l)
    part.updateMatrix()
    mesh.setMatrixAt(i, part.matrix)
    mesh.setColorAt(i, this.tone.copy(color).multiplyScalar(share))
  }
  private lamp(x: number, y: number, z: number, size: readonly [number, number, number], color: Color, share: number): void {
    this.add(this.lamps, this.lit++, x, y, z, ...size, color, share)
  }
  private box(x: number, y: number, z: number, size: readonly [number, number, number], color: Color, share = 1): void {
    this.add(this.boxes, this.built++, x, y, z, ...size, color, share)
  }

  /** Whether the ship is near enough for any of it to be seen. If so, `update` it. */
  near(past: number): boolean {
    this.group.visible = Math.abs(past) < LIFE_RANGE
    this.fine.visible = this.group.visible
    if (!this.group.visible) this.bay.inside.visible = false
    return this.group.visible
  }

  /** `past` is how far the ship is past this berth, in metres: less than nothing on the way in. */
  update(elapsedMs: number, still: boolean, past = 0, calm = still): void {
    const t = still ? 0 : elapsedMs / 1000
    this.lit = this.built = 0
    const open = doorsOpen(this.end > 0, past, elapsedMs, calm)
    this.bay.setDoors(open)
    // A ship setting out is in the bay before its doors have begun to move.
    this.bay.inside.visible = Math.abs(past) < (open > 0 ? INSIDE_RANGE : BAY.mouth)
    // A pulse that runs down to the berth, or out of it, once a second and a half.
    for (let i = 0; i < CHASE; i++) {
      const phase = (((this.end > 0 ? CHASE - i : i) / CHASE - t / 1.5) % 1 + 1) % 1
      const share = still ? 0.7 : 0.25 + 0.75 * Math.max(0, 1 - phase * 3)
      for (const side of [-1, 1]) {
        const z = 20 + i * 40
        this.lamp(side * (z < BAY.mouth ? BAY.inside - 0.5 : 15), -3.6, z, [0.9, 0.5, 3], this.rim, share)
      }
    }
    const slow = still || Math.floor(t / 1.1) % 2 === 0
    const red = RED
    for (const z of CRANES) for (const x of [CRANE.near, CRANE.far]) this.lamp(x, CRANE.beam + 4, z, [1.6, 1.6, 1.6], red, slow ? 1 : 0.25)
    // Lamps by the mouth: amber while the doors move, green once they are open.
    const moving = open > 0 && open < 1
    for (const x of [-BAY.inside - 0.5, BAY.inside + 0.5]) {
      this.lamp(x, 21.5, BAY.mouth + 2.6, [1, 2.4, 0.6], open === 1 ? GREEN : moving ? AMBER : RED, moving && !still && Math.floor(t * 3) % 2 ? 0.25 : 1)
    }
    // A row on the end wall that fills as the ship comes to its mark.
    if (this.end > 0) {
      const near = Math.min(1, Math.max(0, 1 + past / BAY.mouth))
      for (let k = 0; k < 6; k++) {
        for (const side of [-1, 1]) this.lamp(side * (1.4 + (5 - k) * 1.7), 17.6, BAY.end + 0.6, [1.2, 0.8, 0.3], near > 0.97 ? GREEN : AMBER, near >= (k + 0.5) / 6 ? 1 : 0.15)
      }
    }
    if (this.hall) for (const x of [-14, 104]) this.lamp(x, 45, -96, [2, 2, 2], red, slow ? 0.25 : 1)

    CRANES.forEach((z, i) => {
      // Out over the stack, down, back over the carts, down: a box each way.
      const run = t / 9 + i * 0.7
      const x = CRANE.near + 8 + swing(run) * (CRANE.far - CRANE.near - 16)
      const drop = 14 + 26 * (0.5 - 0.5 * Math.cos(run * 2 * Math.PI))
      const hook = CRANE.beam - 2 - drop
      this.box(x, CRANE.beam - 1, z, [8, 3, 9], this.paints[3])
      for (const side of [-2.6, 2.6]) this.box(x + side, (CRANE.beam + hook) / 2, z, [0.4, CRANE.beam - hook, 0.4], this.paints[3], 0.6)
      this.box(x, hook - 3.5, z, [9, 7, 20], this.paints[(Math.floor(run / 2) + i) % 3])
      this.lamp(x, CRANE.beam - 3, z, [4, 0.6, 6], WHITE, 1)
    })
    for (let i = 0; i < CARTS; i++) {
      // Up one side of the stack and down the other.
      const lap = (((t / 34 + i / CARTS) % 1) + 1) % 1
      const back = lap >= 0.5
      const z = 300 - 200 * (back ? 2 - lap * 2 : lap * 2)
      const x = back ? 88 : 82
      this.box(x, -2.6, z, [5, 1.6, 12], this.paints[3], 0.7)
      this.box(x, 1, z + 1, [4.6, 5, 8.6], this.paints[i % 3])
      this.lamp(x, -1.4, z + (back ? 6.4 : -6.4) * this.end, [3.4, 0.7, 0.5], AMBER, 1)
    }
    // Someone welding by the stack. For less movement it is only a work light.
    const spark = still ? 0.4 : sequence(Math.floor(elapsedMs / 70) + 5)() > 0.45 && Math.floor(t / 4) % 3 !== 1 ? 1 : 0.1
    this.lamp(74, -1, 196, [1.6, 1.6, 1.6], ARC, spark)

    for (const [mesh, count] of [[this.lamps, this.lit], [this.boxes, this.built]] as const) {
      mesh.count = Math.min(count, mesh.instanceMatrix.count)
      mesh.instanceMatrix.needsUpdate = true
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
    }
  }
}

const RED = new Color('#ef4444')
const GREEN = new Color('#4ade80')
const AMBER = new Color('#fbbf24')
const WHITE = new Color('#fef9e7')
const ARC = new Color('#dbeafe')
