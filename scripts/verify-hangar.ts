/**
 * Checks for the hangar that need no browser: the hold is drawn bay for bay,
 * upgrades change the ship's shape, and everything fits the hull's own
 * measurements. Run as part of `npm run verify`.
 */
import { Box3, Group, Mesh, Vector3 } from 'three'
import { Kit } from '../src/components/flight/highway/kit'
import { HULLS, STARTER_LOOK, fitted, holdBays, shipLook, type ShipLook } from '../src/components/hangar/hulls'
import { closedShip, openShip } from '../src/components/hangar/shipModel'
import { CARGO_UPGRADES, ENGINE_UPGRADES } from '../src/data/gameData'
import type { Cargo } from '../src/types/game'

type Check = (cond: boolean, label: string) => void

const EMPTY: Cargo = { crystals: 0, electronics: 0, food: 0, fuel: 0, luxury: 0, medicine: 0, metals: 0, water: 0 }

export function verifyHangar(check: Check): void {
  const looks = CARGO_UPGRADES.flatMap(({ level }) =>
    ENGINE_UPGRADES.map((engine) => shipLook({ cargoLevel: level, engineLevel: engine.level, navLevel: level > 2 ? 1 : 0 })),
  )

  check(
    CARGO_UPGRADES.every(({ level, capacity }) => {
      const look = { ...STARTER_LOOK, cargoStage: level }
      return [0, 1, 7, capacity].every((food) => {
        const bays = holdBays(look, capacity, { ...EMPTY, food })
        const places = new Set(bays.map(({ at }) => at.map((v) => v.toFixed(3)).join()))
        return bays.length === capacity && places.size === capacity && bays.filter((bay) => bay.holds === 'food').length === food
      })
    }),
    'hangar: every bay of every hold has its own place, and exactly the cargo aboard is drawn',
  )
  const load = (cargo: Partial<Cargo>) => holdBays(STARTER_LOOK, 12, { ...EMPTY, ...cargo }).map((bay) => bay.holds ?? '-')
  check(
    load({ food: 5, metals: 7 }).join() !== load({ water: 3 }).join() && load({ water: 3 }).filter((held) => held === 'water').length === 3,
    'hangar: two different loads are drawn differently',
  )
  check(holdBays(STARTER_LOOK, 12, { ...EMPTY, food: 40 }).length === 12, 'hangar: a hold with too much in it is drawn full, not broken')

  const kitless = globalThis.document === undefined
  if (kitless) Object.assign(globalThis, { document: { createElement: () => ({ getContext: () => null }) } })
  const kit = new Kit()
  const count = (group: Group) => {
    let parts = 0
    group.traverse((part) => void (part instanceof Mesh && parts++))
    return parts
  }
  const room = (look: ShipLook) => {
    const [w, h, d] = HULLS[look.hull].size
    return new Box3(new Vector3(-w / 2, -h / 2, -d / 2), new Vector3(w / 2, h / 2, d / 2))
  }
  let fits = true
  for (const look of looks) {
    for (const parts of [closedShip(kit, look), openShip(kit, look)]) {
      const whole = new Group().add(...Object.values(parts))
      whole.updateMatrixWorld(true)
      const box = new Box3().setFromObject(whole, true)
      if (!room(look).containsBox(box)) {
        fits = false
        console.log(look, box.min.toArray(), box.max.toArray())
      }
    }
  }
  check(fits, 'hangar: every ship, open or closed, is inside its hull’s stated size')

  const shape = (look: ShipLook) => Object.values(closedShip(kit, look)).map(count).join()
  const steps = [1, 2, 3, 4, 5]
  check(
    steps.every((n) => shape({ ...STARTER_LOOK, cargoStage: n }) !== shape({ ...STARTER_LOOK, cargoStage: n - 1 })) &&
      steps.every((n) => shape({ ...STARTER_LOOK, engineStage: n }) !== shape({ ...STARTER_LOOK, engineStage: n - 1 })) &&
      shape({ ...STARTER_LOOK, nav: true }) !== shape(STARTER_LOOK),
    'hangar: every level of engine, hold and navigation changes the ship seen in the hangar and in flight',
  )
  check(fitted(STARTER_LOOK, 'pod').length === 6 && fitted(STARTER_LOOK, 'engine').length === 2, 'hangar: the starter has six pods and two engines')
  kit.dispose()
  if (kitless) Reflect.deleteProperty(globalThis, 'document')
}
