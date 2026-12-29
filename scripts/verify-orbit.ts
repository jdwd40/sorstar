/**
 * Checks for the planets seen from orbit that need no browser: that a world
 * stands still for a still picture, fits its frame, frees what it makes and is
 * the same on every visit. Run as part of `npm run verify`.
 */
import { Box3, BufferGeometry, InstancedMesh, Material, Matrix4, Mesh, PerspectiveCamera, Sphere, Texture, Vector3, type Object3D } from 'three'
import { Kit, sequence } from '../src/components/flight/highway/kit'
import { LENS, aimCamera } from '../src/components/planet/orbit/orbitScene'
import type { OrbitContext, OrbitWorld } from '../src/components/planet/orbit/world'
import { ORBIT_WORLDS } from '../src/components/planet/orbit/worlds'
import aurelia from '../src/components/planet/orbit/worlds/aurelia'
import drax from '../src/components/planet/orbit/worlds/drax'
import eden from '../src/components/planet/orbit/worlds/eden'
import korbant from '../src/components/planet/orbit/worlds/korbant'
import straton from '../src/components/planet/orbit/worlds/straton'
import telos from '../src/components/planet/orbit/worlds/telos'
import nextera from '../src/components/planet/orbit/worlds/nextera'
import rock from '../src/components/planet/orbit/worlds/test/rock'
import sphere from '../src/components/planet/orbit/worlds/test/sphere'
import vorgon from '../src/components/planet/orbit/worlds/vorgon'
import { planetStyle } from '../src/components/ui/planetStyle'
import { PLANET_MAP } from '../src/data/gameData'

type Check = (cond: boolean, label: string) => void

/** The shapes the picture comes in: a phone's strip, half a laptop, and half a tall window. */
const ASPECTS = [2.2, 1.55, 1.1, 0.85]

function raise(world: OrbitWorld, planet: string, detail: OrbitContext['detail']) {
  const kit = new Kit()
  const paint = () => kit.own(new Texture())
  return { kit, ...world.build({ kit, detail, paint, style: planetStyle(PLANET_MAP[planet]), random: sequence(29) }) }
}

/** Where every part of a world is, as text. */
function places(group: Object3D): string {
  group.updateMatrixWorld(true)
  const all: string[] = []
  group.traverse((part) => all.push(`${part.visible} ${part.matrixWorld.elements.map((v) => v.toFixed(4)).join()}`))
  return all.join('\n')
}

/** Where a part stands, or each of its copies if it has any. */
function standings(part: Mesh): Matrix4[] {
  if (!(part instanceof InstancedMesh)) return [part.matrixWorld]
  return Array.from({ length: part.count }, (_, i) => {
    const place = new Matrix4()
    part.getMatrixAt(i, place)
    return place.premultiply(part.matrixWorld)
  })
}

const SPOTS = new WeakMap<BufferGeometry, Vector3[]>()

/** The places where a shape has corners, each once however many faces meet there. Of a shape as fine as a planet's, every third. */
function spots(shape: BufferGeometry): Vector3[] {
  const known = SPOTS.get(shape)
  if (known) return known
  const corners = shape.getAttribute('position')
  const all = new Map<string, Vector3>()
  for (let i = 0; i < corners.count; i++) {
    const at = new Vector3().fromBufferAttribute(corners, i)
    all.set(at.toArray().map((v) => v.toFixed(4)).join(), at)
  }
  const few = [...all.values()].filter((_, i) => all.size < 3000 || i % 3 === 0)
  SPOTS.set(shape, few)
  return few
}

/** The furthest any corner, but those of craft passing by, reaches towards the edge of the picture in any of the shapes, where 1 is the edge. */
function reach(group: Object3D, cameras: PerspectiveCamera[]): number {
  group.updateMatrixWorld(true)
  const views = cameras.map((camera) => new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse))
  let far = 0
  const at = new Vector3()
  const onto = new Matrix4()
  group.traverse((part) => {
    if (!(part instanceof Mesh)) return
    for (let up: Object3D | null = part; up; up = up.parent) if (!up.visible || up.name === 'passing') return
    const corners = spots(part.geometry as BufferGeometry)
    for (const place of standings(part)) {
      for (const view of views) {
        onto.multiplyMatrices(view, place)
        for (const corner of corners) {
          at.copy(corner).applyMatrix4(onto)
          far = Math.max(far, Math.abs(at.x), Math.abs(at.y))
        }
      }
    }
  })
  return far
}

/** Every corner of a part and of what hangs from it, but for soft lights, as seen from `space`. */
function* cornersOf(part: Object3D, space?: Object3D): Generator<Vector3> {
  const at = new Vector3()
  const pieces: Mesh[] = []
  part.traverse((piece) => void (piece instanceof Mesh && !(piece.material as Material).transparent && pieces.push(piece)))
  for (const piece of pieces) {
    for (const place of standings(piece)) {
      for (const corner of spots(piece.geometry as BufferGeometry)) {
        at.copy(corner).applyMatrix4(place)
        yield space ? space.worldToLocal(at) : at
      }
    }
  }
}

/** Eden's traffic for longer than its list of carriers lasts: nothing goes through anything, or in the player's face. */
function verifyEdenTraffic(check: Check, world: OrbitWorld): void {
  const { kit, group, pose } = raise(world, 'eden', 'low')
  const [wheel, relay, passing] = ['wheel', 'relay', 'passing'].map((name) => group.getObjectByName(name)!)
  const carrier = passing.children[0]
  // As near as the camera comes, in a wide picture.
  const camera = new PerspectiveCamera(LENS, 2.2, 1, 1000)
  aimCamera(camera, world.framing, world.framing)
  let [trips, inAir, inRim, relayInRim, close] = [0, 0, 0, 0, Infinity]
  let flying = false
  const inWheel = ({ x, y, z }: Vector3) => Math.abs(z) < 0.45 && Math.abs(Math.hypot(x, y) - 2.7) < 0.55
  for (let at = 0; at < 9000; at += 0.5) {
    pose(at)
    group.updateMatrixWorld(true)
    if (wheel.position.distanceTo(relay.position) < 5) for (const corner of cornersOf(relay, wheel)) if (inWheel(corner)) relayInRim++
    if (carrier.visible && !flying) trips++
    flying = carrier.visible
    if (!flying) continue
    for (const corner of cornersOf(carrier)) {
      // The air ends at 10.6.
      if (corner.length() < 10.6) inAir++
      close = Math.min(close, corner.distanceTo(camera.position))
      if (inWheel(wheel.worldToLocal(corner))) inRim++
    }
  }
  check(trips > 60 && inAir === 0, `orbit: none of ${trips} carriers from Eden goes into its air or its ground`)
  check(inRim === 0 && relayInRim === 0, 'orbit: no carrier and no relay goes through the rim of the wheel')
  check(close > 20, `orbit: no carrier comes close to the player (${close.toFixed(0)} at the nearest, the wheel 26)`)
  kit.dispose()
}

/** Straton's towers stop short of the crossings over them, and crossings meet only at a tower. */
function verifyStratonCrossings(check: Check, world: OrbitWorld, detail: OrbitContext['detail']): void {
  const { kit, group, pose } = raise(world, 'straton', detail)
  pose(0)
  group.updateMatrixWorld(true)
  const towers = group.getObjectByName('towers')!
  const { roads } = towers.userData as {
    roads: { start: Vector3; on: Vector3; square: Vector3; long: number; out: number }[]
  }
  let hit = 0
  const way = new Vector3()
  for (const corner of cornersOf(towers, towers)) {
    way.copy(corner).normalize()
    for (const { start, on, square, long, out } of roads) {
      const along = Math.atan2(way.dot(on), way.dot(start))
      // A great tower stands at each end, and a deck is 0.18 to a side.
      if (along > 0.06 && along < long - 0.06 && Math.abs(corner.dot(square)) < 0.25 && corner.length() > out - 0.06) hit++
    }
  }
  let near = Infinity
  for (const [i, a] of roads.entries()) {
    for (const b of roads.slice(i + 1)) {
      for (let s = 0.08; s < a.long - 0.08; s += 0.01) {
        way.copy(a.start).multiplyScalar(Math.cos(s)).addScaledVector(a.on, Math.sin(s))
        const along = Math.atan2(way.dot(b.on), way.dot(b.start))
        if (along > 0.08 && along < b.long - 0.08 && Math.abs(way.dot(b.square)) < 0.03) near = Math.min(near, Math.abs(a.out - b.out))
      }
    }
  }
  check(roads.length > 8 && hit === 0, `orbit: no tower on Straton (${detail}) reaches into any of its ${roads.length} crossings`)
  check(near > 0.15, `orbit: no two crossings on Straton (${detail}) run into each other away from a tower`)
  kit.dispose()
}

/** Telos's boats go between the pens and never into one, and neither touches the sea below. */
function verifyTelosBoats(check: Check, world: OrbitWorld): void {
  const { kit, group, pose } = raise(world, 'telos', 'full')
  const [pens, boats]: Object3D[][] = [[], []]
  group.traverse((part) => void (part.name === 'pen' ? pens.push(part) : part.name === 'boat' && boats.push(part)))
  let [apart, low] = [Infinity, Infinity]
  for (let at = 0; at < 300; at += 0.5) {
    pose(at)
    group.updateMatrixWorld(true)
    const middles = pens.map((pen) => new Vector3().setFromMatrixPosition(pen.matrixWorld))
    for (const boat of boats) {
      for (const corner of cornersOf(boat)) {
        low = Math.min(low, corner.length())
        pens.forEach((pen, i) => (apart = Math.min(apart, corner.distanceTo(middles[i]) - 1.95 * pen.scale.x)))
      }
    }
  }
  for (const pen of pens) for (const corner of cornersOf(pen)) low = Math.min(low, corner.length())
  check(pens.length > 0 && boats.length > 0 && apart > 0, `orbit: no boat on Telos goes into a pen (${apart.toFixed(2)} between them at the nearest)`)
  check(low > 10.6, `orbit: the pens and boats of Telos stay clear of its air (${low.toFixed(2)}, the air ends at 10.6)`)
  kit.dispose()
}

/** What goes round a world, by name, for an hour and a half: clear of the air, the rings, each other and the player. */
function verifyClear(check: Check, planet: string, world: OrbitWorld, names: string[], ring?: [inner: number, outer: number]): void {
  const { kit, group, pose } = raise(world, planet, 'low')
  const afloat: Object3D[] = []
  group.traverse((part) => void (names.includes(part.name) && afloat.push(part)))
  const camera = new PerspectiveCamera(LENS, 2.2, 1, 1000)
  aimCamera(camera, world.framing, world.framing)
  const lean = -((planetStyle(PLANET_MAP[planet]).ringTilt ?? 0) * Math.PI) / 180
  let [inAir, inRing, touching, close] = [0, 0, 0, Infinity]
  for (let at = 0; at < 5400; at += 3) {
    pose(at)
    group.updateMatrixWorld(true)
    const room = afloat.map((part) => {
      const box = new Box3()
      for (const corner of cornersOf(part)) {
        box.expandByPoint(corner)
        // The air ends at 10.6.
        if (corner.length() < 10.6) inAir++
        const above = corner.y * Math.cos(lean) - corner.x * Math.sin(lean)
        const out = Math.sqrt(corner.lengthSq() - above * above)
        if (ring && Math.abs(above) < 0.3 && out > ring[0] && out < ring[1]) inRing++
        close = Math.min(close, corner.distanceTo(camera.position))
      }
      const ball = new Sphere(box.getCenter(new Vector3()), 0)
      for (const corner of cornersOf(part)) ball.radius = Math.max(ball.radius, corner.distanceTo(ball.center))
      return ball
    })
    room.forEach((one, i) => room.slice(i + 1).forEach((other) => void (one.intersectsSphere(other) && touching++)))
  }
  check(afloat.length >= names.length && inAir === 0 && inRing === 0, `orbit: nothing round ${planet} goes into its air or its rings (${afloat.length} things)`)
  check(touching === 0, `orbit: nothing round ${planet} runs into anything else`)
  check(close > 20, `orbit: nothing round ${planet} comes close to the player (${close.toFixed(0)} at the nearest)`)
  kit.dispose()
}

/** Korbant's trains pass under the arch and the loading arms, all the way round, touching nothing. */
function verifyKorbantLine(check: Check, world: OrbitWorld): void {
  const { kit, group, pose } = raise(world, 'korbant', 'full')
  pose(world.stillAt)
  group.updateMatrixWorld(true)
  const line = group.getObjectByName('line')!
  // The line runs round its own x axis, so height is the distance from that axis.
  let [half, top, low] = [0, 0, Infinity]
  const over: Vector3[] = []
  for (const part of line.children) {
    for (const corner of cornersOf(part, line)) {
      const up = Math.hypot(corner.y, corner.z)
      if (part.name === 'train') [half, top] = [Math.max(half, Math.abs(corner.x)), Math.max(top, up)]
      else if (part.name) over.push(corner.clone())
    }
  }
  for (const { x, y, z } of over) if (Math.abs(x) < half + 0.05) low = Math.min(low, Math.hypot(y, z))
  check(half > 0 && over.length > 0 && low > top + 0.05, `orbit: Korbant's trains clear the arch and the arms (${(low - top).toFixed(2)} to spare)`)
  kit.dispose()
}

export async function verifyOrbit(check: Check): Promise<void> {
  const bare = globalThis.document === undefined
  if (bare) Object.assign(globalThis, { document: { createElement: () => ({ getContext: () => null }) } })

  const worlds: [string, OrbitWorld][] = [
    ['eden', sphere],
    ['ironreach', rock],
  ]
  for (const [id, load] of Object.entries(ORBIT_WORLDS)) {
    check(id in PLANET_MAP, `orbit: ${id} is a planet in the game`)
    if (!load) continue
    const world = (await load()).default
    check(world.describe.startsWith(`${PLANET_MAP[id]?.name} from orbit: `), `orbit: the picture of ${id} is described by the world's name`)
    worlds.push([id, world])
  }

  for (const [planet, world] of worlds) {
    const name = world === sphere ? 'test planet' : world === rock ? 'test rock' : planet
    for (const detail of ['full', 'low'] as const) {
      const { kit, group, pose } = raise(world, planet, detail)
      pose(world.stillAt)
      const still = places(group)
      for (const at of [world.stillAt + 1, 0, 7000.5]) pose(at)
      const moved = places(group) !== still
      pose(world.stillAt)
      check(moved && places(group) === still, `orbit: ${name} (${detail}) moves, and the same moment always looks the same`)

      const again = raise(world, planet, detail)
      again.pose(world.stillAt)
      check(places(again.group) === still, `orbit: ${name} (${detail}) is the same world on every visit`)
      again.kit.dispose()

      // The tightest shape of all is the one that fits a world exactly both ways.
      const [wide, high] = world.framing.fit
      const cameras = [...ASPECTS, wide / high].map((aspect) => {
        const camera = new PerspectiveCamera(LENS, aspect, 1, 1000)
        aimCamera(camera, world.framing, world.framing)
        camera.updateMatrixWorld()
        return camera
      })
      let furthest = 0
      // Longer than anything takes to go round, at moments that fall differently on each lap.
      for (let at = 0; at < 1200; at += 3.7) {
        pose(world.stillAt + at)
        furthest = Math.max(furthest, reach(group, cameras))
      }
      check(furthest < 1, `orbit: ${name} (${detail}) stays inside the picture (${furthest.toFixed(2)} of the way to the edge)`)

      const kept = new Set<object>()
      group.traverse((part) => {
        if (!(part instanceof Mesh)) return
        for (const thing of [part.geometry as BufferGeometry, ...[part.material as Material | Material[]].flat()]) {
          kept.add(thing)
          thing.addEventListener('dispose', () => kept.delete(thing))
        }
      })
      kit.dispose()
      check(kept.size === 0, `orbit: ${name} (${detail}) leaves nothing behind when it is closed`)
    }
  }
  verifyEdenTraffic(check, eden)
  verifyStratonCrossings(check, straton, 'full')
  verifyStratonCrossings(check, straton, 'low')
  verifyTelosBoats(check, telos)
  verifyClear(check, 'aurelia', aurelia, ['crown', 'liner'], [12.3, 16.8])
  verifyClear(check, 'nextera', nextera, ['gantry', 'dish', 'array'])
  verifyClear(check, 'drax', drax, ['berth', 'beacon'])
  verifyKorbantLine(check, korbant)
  verifyClear(check, 'vorgon', vorgon, ['yard'], [12.8, 15.6])
  if (bare) Reflect.deleteProperty(globalThis, 'document')
}
