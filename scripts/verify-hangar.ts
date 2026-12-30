/**
 * Checks for the hangar that need no browser: the load is drawn bay for bay,
 * upgrades change the truck's shape, every truck fits the room the road allows
 * for, and its trailer stays hitched. Run as part of `npm run verify`.
 */
import { Box3, Group, Mesh, Vector3 } from 'three'
import { Kit } from '../src/components/flight/highway/kit'
import { CAB_IDS, ROOM, STARTER_LOOK, TRAILER_IDS, holdBays, rigOf, shipLook, type ShipLook } from '../src/components/hangar/hulls'
import { buildShip, closedShip, openShip } from '../src/components/hangar/shipModel'
import type { Cargo } from '../src/types/game'

type Check = (cond: boolean, label: string) => void

const EMPTY: Cargo = { crystals: 0, electronics: 0, food: 0, fuel: 0, luxury: 0, medicine: 0, metals: 0, water: 0 }
const LEVELS = [0, 1, 2, 3, 4, 5]
/** Bays of the smallest trailer at each level, and how much more the others hold. */
const BAYS = [12, 20, 32, 48, 70, 100]
const TIMES = { box: 1, long: 1.5, double: 2 }

export function verifyHangar(check: Check): void {
  const rigs = CAB_IDS.flatMap((cab) => TRAILER_IDS.map((trailer): ShipLook => ({ ...STARTER_LOOK, cab, trailer, nav: true, shield: true, reserve: true })))
  const looks = rigs.flatMap((rig) => LEVELS.map((level) => ({ ...rig, cargoStage: level, engineStage: level })))

  check(
    looks.every((look) => {
      const capacity = BAYS[look.cargoStage] * TIMES[look.trailer]
      const { boxes } = rigOf(look)
      return [0, 1, 7, capacity].every((food) => {
        const bays = holdBays(look, capacity, { ...EMPTY, food })
        const places = new Set(bays.map(({ at }) => at.map((v) => v.toFixed(3)).join()))
        const inside = bays.every(({ box, at, size }) => at.every((v, axis) => Math.abs(v - boxes[box].at[axis]) + size[axis] / 2 <= boxes[box].size[axis] / 2 + 1e-9))
        return inside && bays.length === capacity && places.size === capacity && bays.filter((bay) => bay.holds === 'food').length === food
      })
    }),
    'hangar: every bay of every trailer has its own place inside it, and exactly the cargo aboard is drawn',
  )
  const load = (cargo: Partial<Cargo>) => holdBays(STARTER_LOOK, 12, { ...EMPTY, ...cargo }).map((bay) => bay.holds ?? '-')
  check(
    load({ food: 5, metals: 7 }).join() !== load({ water: 3 }).join() && load({ water: 3 }).filter((held) => held === 'water').length === 3,
    'hangar: two different loads are drawn differently',
  )
  check(holdBays(STARTER_LOOK, 12, { ...EMPTY, food: 40 }).length === 12, 'hangar: a trailer with too much in it is drawn full, not broken')

  const kitless = globalThis.document === undefined
  if (kitless) Object.assign(globalThis, { document: { createElement: () => ({ getContext: () => null }) } })
  const kit = new Kit(false, true)
  const count = (group: Group) => {
    let parts = 0
    group.traverse((part) => void (part instanceof Mesh && parts++))
    return parts
  }
  const [w, h, d] = ROOM
  const room = new Box3(new Vector3(-w / 2, -4.2, -d / 2), new Vector3(w / 2, h / 2, d / 2))
  let fits = true
  for (const look of looks) {
    for (const units of [closedShip(kit, look), openShip(kit, look)]) {
      const whole = new Group().add(...units.flatMap((unit) => Object.values(unit)))
      whole.updateMatrixWorld(true)
      const box = new Box3().setFromObject(whole, true)
      if (!room.containsBox(box)) {
        fits = false
        console.log(look, box.min.toArray(), box.max.toArray())
      }
    }
  }
  check(fits, 'hangar: every truck, open or closed, is within the 40 by 20 metres the road allows for, and off its surface')

  // Each unit swings about the point it is hitched by, however hard the one ahead turns.
  const hitched = rigs.every((look) => {
    const { model, setBends } = buildShip(kit, look)
    const { cab, front, boxes } = rigOf(look)
    setBends([0.15, 0.1, -0.05])
    model.updateMatrixWorld(true)
    return boxes.every(({ hitch }, i) => {
      const pulling = model.children[i].children[0]
      const pulled = model.children[i + 1].children[0]
      const at = new Vector3(0, 0, hitch)
      return Number.isFinite(front + cab.length) && pulling.localToWorld(at.clone()).distanceTo(pulled.localToWorld(at.clone())) < 1e-6
    })
  })
  check(hitched, 'hangar: the trailer stays hitched to the cab, and a second box to the first, whichever way each is turned')

  const shape = (look: ShipLook) => closedShip(kit, look).flatMap((unit) => Object.values(unit).map(count)).join()
  const steps = [1, 2, 3, 4, 5]
  check(
    rigs.every((rig) => {
      const plain = { ...rig, nav: false }
      return (
        steps.every((n) => shape({ ...plain, cargoStage: n }) !== shape({ ...plain, cargoStage: n - 1 })) &&
        steps.every((n) => shape({ ...plain, engineStage: n }) !== shape({ ...plain, engineStage: n - 1 })) &&
        shape(rig) !== shape(plain)
      )
    }) && new Set(rigs.map(shape)).size === rigs.length,
    'hangar: every cab and trailer is a different sight, and every level of engine, hold and navigation changes it',
  )
  const old = { cargoLevel: 0, engineLevel: 0, navLevel: 0 } as const
  check(
    [shipLook(old), shipLook({ ...old, hull: 'atlas' }), shipLook({ ...old, cab: 'meridian', trailer: 'long' })].map(({ cab, trailer }) => `${cab}+${trailer}`).join() === 'hopper+box,atlas+double,meridian+long',
    'hangar: a ship from before the trucks is drawn as the truck it becomes',
  )
  kit.dispose()
  if (kitless) Reflect.deleteProperty(globalThis, 'document')
}
