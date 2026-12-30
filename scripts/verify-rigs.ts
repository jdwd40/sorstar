/**
 * Cab and trailer (#177): what a pair does, and what becomes of an older save.
 *
 * `fixtures/v8-saves.json` was written by the build before (f8915ee) playing the
 * game: every ship it sold, docked and in flight, with that build's own figures
 * for each and what it went on to make of each flight. Run as part of
 * `npm run verify`, or alone: `npx tsx scripts/verify-rigs.ts`.
 */
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { bookJourney } from '../src/services/journeyService'
import { CABS, MOST_SLOWED, SLOWEST_CRUISE, TRAILERS, rigClass } from '../src/data/rigs'
import { GAME_VERSION, PLANETS, SAVE_KEY } from '../src/data/gameData'
import { createNewGame, earnedWorth, netWorth } from '../src/services/gameService'
import { policyInForce } from '../src/services/insuranceService'
import { flightHandling, loadedShip } from '../src/services/massService'
import { migrate } from '../src/services/migrate'
import { cargoFree, cargoUsed } from '../src/services/marketService'
import { engineSpec, holdCapacity, withStep } from '../src/services/shipService'
import { tankCapacity, tankOf, tripPlan } from '../src/services/fuelService'
import { CRUISE_LIMIT, CRUISE_SPEED } from '../src/flight/constants'
import type { CabId, GameState, TrailerId } from '../src/types/game'
import { Browser, copy, same, settle } from './verify-journey'

type Check = (cond: boolean, label: string) => void

interface Figures {
  bays: number
  tank: number
  fuelPerLy: number
  acceleration: number
  handling: unknown
  empty: number
  netWorth: number
}
interface Docked {
  now: number
  mid: unknown
  ms: number
  day: number
  credits: number
  planetId: string
  cargo: GameState['cargo']
  tank: number
  fuelPart: number
  netWorth: number
}
const fixtures = JSON.parse(readFileSync(new URL('./fixtures/v8-saves.json', import.meta.url), 'utf8')) as {
  saves: Record<string, GameState>
  figures: Record<string, Figures>
  docked: Record<string, Docked>
}

const cabs = Object.keys(CABS) as CabId[]
const trailers = Object.keys(TRAILERS) as TrailerId[]
const near = (a: number, b: number) => Math.abs(a - b) < 1e-9

/** Cab, trailer and both steps, with a hold full of one good. */
function laden(cab: CabId, trailer: TrailerId, step: number, good: 'food' | 'metals' | null): GameState {
  const game = createNewGame()
  const ship = withStep(withStep({ ...game.ship, cab, trailer }, 'engine', step), 'cargo', step)
  return { ...game, ship, cargo: good ? { ...game.cargo, [good]: holdCapacity(ship) } : game.cargo }
}

function verifyPairs(check: Check): void {
  const steps = Array.from({ length: 51 }, (_, i) => i)
  let bounded = true
  let falls = true
  let climbs = true
  for (const cab of cabs) {
    for (const trailer of trailers) {
      steps.forEach((step) => {
        const [bare, food, metals] = ([null, 'food', 'metals'] as const).map((good) => loadedShip(laden(cab, trailer, step, good)))
        for (const l of [bare, food, metals]) {
          bounded &&= l.cruise >= SLOWEST_CRUISE && l.cruise < CRUISE_LIMIT && l.cruise >= Math.floor(l.cruiseEmpty * (1 - MOST_SLOWED.cruise)) && l.pullShare >= 1 - MOST_SLOWED.acceleration
          falls &&= l.pulled <= l.pull ? l.pullShare === 1 && l.cruise === l.cruiseEmpty : l.pullShare < 1
        }
        falls &&= bare.cruise >= food.cruise && food.cruise >= metals.cruise
        if (step > 0) {
          const before = laden(cab, trailer, step - 1, null)
          const now = laden(cab, trailer, step, null)
          climbs &&= holdCapacity(now.ship) >= holdCapacity(before.ship) && engineSpec(now.ship).fuelPerLy < engineSpec(before.ship).fuelPerLy && loadedShip(now).cruise >= loadedShip(before).cruise
        }
      })
    }
  }
  check(bounded, `rigs: any cab with any trailer and any load cruises between ${SLOWEST_CRUISE} m/s and the limit, at worst ${MOST_SLOWED.cruise * 100}% down`)
  check(falls, 'rigs: a load slows a cab only past its pull rating, and more weight never makes it faster')
  check(climbs, 'rigs: no step makes any pair worse')
  // A bigger trailer, hold or shield weighs more, so the same load must never make the truck quicker for it.
  let quicker = ''
  for (const cab of cabs) for (const tonnes of [0, 10, 40, 200]) {
    const all = trailers.flatMap((trailer) => [0, 10, 50].flatMap((step) => [0, 2].map((shielding) => {
      const game = laden(cab, trailer, 0, null)
      return loadedShip({ ship: { ...withStep(game.ship, 'cargo', step), shielding }, cargo: { ...game.cargo, food: tonnes } })
    })))
    all.forEach((heavy) => all.forEach((light) => {
      if (heavy.empty <= light.empty || heavy.pulled < light.pulled) return
      const speed = (l: typeof heavy) => l.handling.acceleration * l.pullShare
      if (speed(heavy) > speed(light) + 1e-9 || heavy.handling.braking > light.handling.braking || heavy.handling.slide > light.handling.slide) quicker ||= `${cab} with ${tonnes} t, ${light.empty} to ${heavy.empty} t empty`
    }))
  }
  check(quicker === '', `rigs: with the same load, no heavier trailer, hold or shield makes a truck gather speed, brake or turn better ${quicker}`)
  const pulls = (cab: CabId) => loadedShip(laden(cab, 'double', 50, 'metals')).pullShare === 1
  check(pulls('atlas') && pulls('meridian') && !pulls('hopper') && !pulls('kite'), 'rigs: the Atlas and the Meridian pull everything there is, the Hopper and the Kite do not')
  check(new Set(cabs.flatMap((c) => trailers.map((t) => rigClass(c, t)))).size === cabs.length * trailers.length, 'rigs: every pair has a name of its own, which is what insurers go by')
  let stuck = ''
  for (const cab of cabs) for (const trailer of trailers) for (const a of PLANETS) for (const b of PLANETS) {
    if (a.id === b.id) continue
    const game = { ...laden(cab, trailer, 0, null), planetId: a.id, credits: 10_000 }
    if (tripPlan(game, b.id).refusal) stuck = `${cab} and ${trailer}, ${a.id} to ${b.id}: ${tripPlan(game, b.id).refusal}`
  }
  check(stuck === '', `rigs: every pair can fly every road, starter engine and all ${stuck}`)

  const over = bookJourney({ ...laden('hopper', 'double', 50, 'metals'), credits: 10_000 }, 'ironreach', 1, 'chill').state
  const light = bookJourney({ ...laden('hopper', 'double', 50, null), credits: 10_000 }, 'ironreach', 1, 'chill').state
  check(
    over.voyage!.pullShare === loadedShip(over).pullShare && migrate(copy(over)).voyage!.pullShare === over.voyage!.pullShare && light.voyage!.pullShare === undefined,
    'rigs: what an overload costs is settled at departure and kept with the flight',
  )
}

async function verifyConversion(check: Check): Promise<void> {
  for (const [name, save] of Object.entries(fixtures.saves)) {
    const was = fixtures.figures[name]
    const moved = migrate(copy(save))
    const { ship } = moved
    const spec = engineSpec(ship)
    const kept = (['engineStep', 'cargoStep', 'engineLevel', 'cargoLevel', 'navLevel', 'navTier', 'engineMake', 'shielding', 'reserveUnits', 'refits', 'engineCondition', 'propulsionUnits', 'fuelPart'] as const).every((k) => same(ship[k], save.ship[k]))
    check(
      moved.version === GAME_VERSION && !('hull' in ship) && !('hullPaid' in ship) && kept &&
        holdCapacity(ship) >= was.bays && tankCapacity(ship) >= was.tank && tankOf(ship) === tankOf(save.ship) && cargoFree(moved) >= 0 &&
        spec.fuelPerLy <= was.fuelPerLy && spec.acceleration >= was.acceleration,
      `rigs: the v8 "${name}" save becomes ${ship.name}, ${ship.className}: ${was.bays} bays to ${holdCapacity(ship)}, ${was.tank} units to ${tankCapacity(ship)}, every step and fitting kept`,
    )
    check(
      near(netWorth(moved), was.netWorth) && near(earnedWorth(moved), was.netWorth - Math.max(0, save.ledger.windfall)) && (ship.cabPaid ?? 0) + (ship.trailerPaid ?? 0) === (save.ship.hullPaid ?? 0),
      `rigs: ... worth the same to the credit (${Math.round(was.netWorth)})`,
    )
    const loaded = loadedShip(moved)
    check(near(loaded.empty, was.empty) && (!moved.journey || same(flightHandling(moved), was.handling)), `rigs: ... and weighs what it did${moved.journey ? ', and handles as it did until it docks' : ''}`)
    check(same(migrate(copy(moved)), moved), 'rigs: ... once: loading it again changes nothing')
    if (save.insurance) {
      check(policyInForce(moved)?.hull === ship.className, 'rigs: ... with its insurance still good for it')
    }
  }
  for (const [name, expected] of Object.entries(fixtures.docked)) {
    const browser = new Browser()
    browser.now = expected.now
    browser.storage.setItem(SAVE_KEY, JSON.stringify(fixtures.saves[name]))
    const tab = await browser.tab()
    tab.fly(20_000)
    const onTheWay = same(tab.game.journey?.flight, expected.mid)
    // The build before timed the rest of the flight from here.
    const from = browser.now
    for (let i = 0; i < 40 && tab.game.journey; i++) {
      if (tab.game.journey.flight.holdingStopId) tab.session.leaveStation()
      tab.fly(30_000)
    }
    await settle()
    const end = tab.game
    check(
      onTheWay && browser.now - from === expected.ms && end.journey === null && end.planetId === expected.planetId && end.day === expected.day && end.credits === expected.credits &&
        same(end.cargo, expected.cargo) && end.ship.propulsionUnits === expected.tank && near(end.ship.fuelPart ?? 0, expected.fuelPart) && near(netWorth(end), expected.netWorth),
      `rigs: the "${name}" flight under way docks as the build that booked it docks it, to the metre and the credit`,
    )
  }

  // Damaged and odd saves.
  const atlas = fixtures.saves.atlas
  const odd = migrate({ ...copy(atlas), ship: { ...copy(atlas).ship, hull: 'barge' as never, hullPaid: Number.NaN } })
  check(odd.ship.cab === 'hopper' && odd.ship.trailer === 'box' && odd.ship.cabPaid === 0 && odd.ship.cargoStep === atlas.ship.cargoStep, 'rigs: a ship nobody knows becomes the starters, steps and all')
  const broken = migrate({ ...copy(atlas), insurance: { policies: [null, 7] } as never })
  check(broken.ship.cab === 'atlas', 'rigs: damaged insurance does not stop the change')
  const now = migrate(copy(atlas))
  const meridian = { ...now, ship: { ...now.ship, cab: 'meridian' as const, cabPaid: 43_000 } }
  const oldTab = migrate({ ...copy(meridian), ship: { ...copy(meridian).ship, hull: 'kite', hullPaid: 12_000 } })
  check(
    oldTab.ship.cab === 'meridian' && oldTab.ship.trailer === 'double' && oldTab.ship.cabPaid === 43_000 && cargoUsed(oldTab) <= holdCapacity(oldTab.ship),
    'rigs: a ship bought in a tab still on the old build never costs the player a better cab or trailer',
  )
}

export async function verifyRigs(check: Check): Promise<void> {
  const quiet = console.error
  console.error = () => {}
  try {
    check(CRUISE_SPEED === 240 && CABS.hopper.cruise[0] === CRUISE_SPEED, 'rigs: the starter cruises at the road’s standard speed')
    verifyPairs(check)
    await verifyConversion(check)
  } finally {
    console.error = quiet
    Reflect.deleteProperty(globalThis, 'window')
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let failures = 0
  await verifyRigs((cond, label) => {
    console.log(`${cond ? 'PASS' : 'FAIL'} - ${label}`)
    if (!cond) failures++
  })
  process.exit(failures === 0 ? 0 : 1)
}
