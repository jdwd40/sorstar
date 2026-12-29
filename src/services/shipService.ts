import type { EngineMake, HullId, Ship } from '../types/game'
import { CARGO_UPGRADES, ENGINE_UPGRADES, engineAtLevel, type EngineTier } from '../data/gameData'

/**
 * How far the engine and the hold have been built up, in fifty small steps.
 *
 * The six old tiers are the anchors: tier 1 is step 10, tier 5 is step 50. Both
 * are kept. `engineLevel` and `cargoLevel` still mean what they always have, so
 * a build that knows nothing of steps can load the save and play on; the steps
 * add how far the ship is towards the next tier.
 *
 * If an older build has sold the player a tier since, the level has moved and
 * the step has not. The player paid for ten steps, so they get ten: the level
 * says which tier, and the step's last digit how far past it.
 */

export type SteppedPart = 'engine' | 'cargo'

export const STEPS_PER_LEVEL = 10
export const MAX_STEP = 50

const TIERS = { engine: ENGINE_UPGRADES, cargo: CARGO_UPGRADES } as const

/** The step meant by a level and a step read from a save, either of which may be missing or damaged. */
export function reconcileStep(level: unknown, step: unknown): number {
  const tier = typeof level === 'number' && Number.isFinite(level) ? Math.floor(level) : 0
  const past = typeof step === 'number' && Number.isFinite(step) && step > 0 ? Math.floor(step) % STEPS_PER_LEVEL : 0
  return Math.min(MAX_STEP, Math.max(0, tier) * STEPS_PER_LEVEL + past)
}

type EngineShip = Pick<Ship, 'engineLevel'> & Partial<Pick<Ship, 'engineStep' | 'engineMake' | 'navTier' | 'hull'>>
type CargoShip = Pick<Ship, 'cargoLevel'> & Partial<Pick<Ship, 'cargoStep' | 'hull'>>

export const engineStep = (ship: EngineShip): number => reconcileStep(ship.engineLevel, ship.engineStep)
export const cargoStep = (ship: CargoShip): number => reconcileStep(ship.cargoLevel, ship.cargoStep)

/** The only way to change a step: the level always goes with it. */
export function withStep(ship: Ship, part: SteppedPart, step: number): Ship {
  const to = Math.min(maxStep(ship, part), Math.max(0, Math.floor(step)))
  const level = Math.floor(to / STEPS_PER_LEVEL)
  return part === 'engine'
    ? { ...ship, engineStep: to, engineLevel: level }
    : { ...ship, cargoStep: to, cargoLevel: level }
}

/** How much dearer the last step of a tier is than the average one, and the first cheaper. */
const PRICE_SLOPE = 0.2

/** What it has cost to reach `step` from the start of its tier. The ten together cost what the tier always has. */
function paidWithinTier(part: SteppedPart, level: number, steps: number): number {
  const cost = TIERS[part][level + 1]?.cost ?? 0
  const share = steps / STEPS_PER_LEVEL
  const climbed = share * (1 - PRICE_SLOPE + (2 * PRICE_SLOPE * (steps - 1)) / (STEPS_PER_LEVEL - 1) / 2)
  return steps <= 0 ? 0 : Math.round(cost * climbed)
}

/** Credits to reach a step from the starter ship, step by step. */
export function costToStep(part: SteppedPart, step: number): number {
  const to = Math.min(MAX_STEP, Math.max(0, Math.floor(step)))
  const level = Math.floor(to / STEPS_PER_LEVEL)
  let total = 0
  for (let l = 1; l <= level; l++) total += TIERS[part][l].cost
  return total + paidWithinTier(part, level, to - level * STEPS_PER_LEVEL)
}

/** Credits to go from one step to a later one. Zero if there is nothing to buy. */
export const costBetweenSteps = (part: SteppedPart, from: number, to: number): number =>
  Math.max(0, costToStep(part, to) - costToStep(part, from))

/** The next tier up, which is what the shop sold before there were steps. */
export const nextAnchor = (step: number): number =>
  Math.min(MAX_STEP, (Math.floor(step / STEPS_PER_LEVEL) + 1) * STEPS_PER_LEVEL)

export type EngineSpec = Pick<EngineTier, 'fuelPerLy' | 'acceleration' | 'topSpeed' | 'cruise'>

export interface HullSpec {
  name: string
  className: string
  price: number
  /** Tonnes empty, before anything fitted. */
  tonnes: number
  /** Bays for each bay the yard's hold ladder gives. */
  hold: number
  tank: number
  /** On the engine's own figures. */
  fuel: number
  acceleration: number
  maxStep: Record<SteppedPart, number>
}

export const HULL_SPECS: Record<HullId, HullSpec> = {
  starhopper: { name: 'Starhopper', className: 'Light Freighter Mark I', price: 12_000, tonnes: 24, hold: 1, tank: 60, fuel: 1, acceleration: 1, maxStep: { engine: 50, cargo: 50 } },
  kite: { name: 'Kite', className: 'Express Courier', price: 18_000, tonnes: 18, hold: 0.6, tank: 50, fuel: 0.85, acceleration: 1.3, maxStep: { engine: 50, cargo: 30 } },
  atlas: { name: 'Atlas', className: 'Heavy Freighter', price: 45_000, tonnes: 60, hold: 2, tank: 120, fuel: 1.5, acceleration: 0.75, maxStep: { engine: 30, cargo: 50 } },
}

export const hullSpec = (ship: Partial<Pick<Ship, 'hull'>>): HullSpec => HULL_SPECS[ship.hull ?? 'starhopper'] ?? HULL_SPECS.starhopper
export const maxStep = (ship: Partial<Pick<Ship, 'hull'>>, part: SteppedPart): number => hullSpec(ship).maxStep[part]

/** What each other maker's engine does to the yard's figures at the same step. */
export const ENGINE_MAKES: Record<EngineMake, { name: string; fuel: number; acceleration: number }> = {
  kestrel: { name: 'Kestrel Sprint', fuel: 1.1, acceleration: 1.12 },
  orlov: { name: 'Orlov Frugal', fuel: 0.9, acceleration: 0.9 },
}
/** Share of cruise fuel each computer tier saves. */
export const NAV_FUEL_SAVING: readonly number[] = [0, 0.03, 0.06]

export const engineSpecAt = (step: number): EngineSpec => engineAtLevel(step / STEPS_PER_LEVEL)

/** Whole bays. On an anchor exactly the tier; between two, in proportion. */
export function capacityAt(step: number): number {
  const level = Math.floor(step / STEPS_PER_LEVEL)
  const { capacity } = CARGO_UPGRADES[level]
  const past = step % STEPS_PER_LEVEL
  return past === 0 ? capacity : capacity + Math.floor(((CARGO_UPGRADES[level + 1].capacity - capacity) * past) / STEPS_PER_LEVEL)
}

/** What this ship's engine does, and how much its hold takes. For every screen and every rule that asks. */
export function engineSpec(ship: EngineShip): EngineSpec {
  const { fuelPerLy, acceleration, topSpeed, cruise } = engineSpecAt(engineStep(ship))
  const make = ship.engineMake ? ENGINE_MAKES[ship.engineMake] : undefined
  const saved = NAV_FUEL_SAVING[ship.navTier ?? 0] ?? 0
  const round = (v: number) => Math.round(v * 1000) / 1000
  return {
    fuelPerLy: round(fuelPerLy * (make?.fuel ?? 1) * hullSpec(ship).fuel * (1 - saved)),
    acceleration: round(acceleration * (make?.acceleration ?? 1) * hullSpec(ship).acceleration),
    topSpeed,
    cruise,
  }
}
export const holdCapacity = (ship: CargoShip): number => Math.floor(capacityAt(cargoStep(ship)) * hullSpec(ship).hold)

/** The engine as a tier, tenths and all, for whatever is priced by `engineLevel`. */
export const engineRating = (ship: EngineShip): number => engineStep(ship) / STEPS_PER_LEVEL

/**
 * Where one purchase takes a part. Every engine step does something. The first
 * hold tier is eight bays over ten steps, so some of its steps would add
 * nothing: a purchase there goes on to the next whole bay.
 */
export function nextStep(part: SteppedPart, from: number, hold = 1): number {
  let to = Math.min(MAX_STEP, from + 1)
  // Bays as this hull counts them: a smaller hold has more steps that add none.
  const bays = (step: number) => Math.floor(capacityAt(step) * hold)
  if (part === 'cargo') while (to < MAX_STEP && bays(to) === bays(from)) to++
  return to
}
