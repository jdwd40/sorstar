import type { Ship } from '../types/game'
import { CARGO_UPGRADES, ENGINE_UPGRADES, type EngineTier } from '../data/gameData'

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

type EngineShip = Pick<Ship, 'engineLevel'> & Partial<Pick<Ship, 'engineStep'>>
type CargoShip = Pick<Ship, 'cargoLevel'> & Partial<Pick<Ship, 'cargoStep'>>

export const engineStep = (ship: EngineShip): number => reconcileStep(ship.engineLevel, ship.engineStep)
export const cargoStep = (ship: CargoShip): number => reconcileStep(ship.cargoLevel, ship.cargoStep)

/** The only way to change a step: the level always goes with it. */
export function withStep(ship: Ship, part: SteppedPart, step: number): Ship {
  const to = Math.min(MAX_STEP, Math.max(0, Math.floor(step)))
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

/** Between two anchors, in proportion. On an anchor, exactly the tier. */
function between<T extends { level: number }>(tiers: readonly T[], step: number, read: (tier: T) => number): number {
  const level = Math.floor(step / STEPS_PER_LEVEL)
  const low = read(tiers[level])
  const past = (step % STEPS_PER_LEVEL) / STEPS_PER_LEVEL
  return past === 0 ? low : low + (read(tiers[level + 1]) - low) * past
}

export type EngineSpec = Pick<EngineTier, 'fuelPerLy' | 'acceleration' | 'topSpeed'>

export const engineSpecAt = (step: number): EngineSpec => ({
  fuelPerLy: between(ENGINE_UPGRADES, step, (t) => t.fuelPerLy),
  acceleration: between(ENGINE_UPGRADES, step, (t) => t.acceleration),
  topSpeed: between(ENGINE_UPGRADES, step, (t) => t.topSpeed),
})

/** Whole bays. */
export const capacityAt = (step: number): number => Math.floor(between(CARGO_UPGRADES, step, (t) => t.capacity))

/** What this ship's engine does, and how much its hold takes. For every screen and every rule that asks. */
export const engineSpec = (ship: EngineShip): EngineSpec => engineSpecAt(engineStep(ship))
export const holdCapacity = (ship: CargoShip): number => capacityAt(cargoStep(ship))
