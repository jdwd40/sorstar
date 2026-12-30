import type { CommodityId, GameState, Ship } from '../types/game'
import { COMMODITIES } from '../data/gameData'
import { SLOWEST_CRUISE, STARTER_TRAILER, TRAILERS, cabOf, cruiseAt, pulling, trailerOf } from '../data/rigs'
import { UNLADEN, handlingFor, type Handling } from '../flight'
import { rulesOf } from './journeyService'
import { cargoStep, engineStep } from './shipService'

/**
 * What the ship weighs, in tonnes. Worked out from what is aboard each time it
 * is asked, so a sale, a lost pallet or a new hold is felt at once. Nothing here
 * is saved, and how many bays a load fills is a separate matter.
 */

/** Tonnes in one full bay. */
export const TONNES_PER_BAY: Record<CommodityId, number> = {
  food: 1,
  water: 1.2,
  fuel: 1,
  metals: 3,
  electronics: 0.7,
  medicine: 0.4,
  luxury: 0.5,
  crystals: 1.5,
}

/** What each step bolted on adds. */
const TONNES_PER_STEP = { engine: 0.1, cargo: 0.5 }
const TONNES_PER_SHIELD = 1.5
const RESERVE_TONNES = 0.5

export function emptyMass(ship: Pick<Ship, 'engineLevel' | 'cargoLevel'> & Partial<Ship>): number {
  const fitted = (ship.shielding ?? 0) * TONNES_PER_SHIELD + (ship.reserveUnits === undefined ? 0 : RESERVE_TONNES)
  return cabOf(ship).tonnes + trailerOf(ship).tonnes + engineStep(ship) * TONNES_PER_STEP.engine + cargoStep(ship) * TONNES_PER_STEP.cargo + fitted
}

/**
 * Tonnes the load is felt against: the cab with a box trailer, whatever is behind
 * it. Against the weight of the whole truck, a heavier trailer, a bigger hold or
 * shielding would make the same load feel lighter, and the truck quicker.
 */
export const feltAgainst = (ship: Partial<Ship>): number => cabOf(ship).tonnes + TRAILERS[STARTER_TRAILER].tonnes

export const cargoMass = (cargo: GameState['cargo']): number =>
  COMMODITIES.reduce((sum, { id }) => sum + cargo[id] * TONNES_PER_BAY[id], 0)

export interface LoadedShip {
  empty: number
  cargo: number
  total: number
  handling: Handling
  /** Tonnes behind the cab, trailer and all, and what the cab takes before it slows. */
  pulled: number
  pull: number
  /** What the autopilot would hold on open road with this load, in m/s, and with none. */
  cruise: number
  cruiseEmpty: number
  /** What the load leaves of the engine's acceleration, on top of `handling`: 1 up to the pull rating. */
  pullShare: number
}

/** The ship and its load now. For every screen that shows mass or what it does. */
export function loadedShip(state: Pick<GameState, 'ship' | 'cargo'>): LoadedShip {
  const empty = emptyMass(state.ship)
  const cargo = cargoMass(state.cargo)
  const cab = cabOf(state.ship)
  const pulled = trailerOf(state.ship).tonnes + cargoStep(state.ship) * TONNES_PER_STEP.cargo + cargo
  const left = pulling(cab, pulled)
  const cruiseEmpty = cruiseAt(cab, engineStep(state.ship))
  return {
    empty,
    cargo,
    total: empty + cargo,
    handling: handlingFor(cargo / feltAgainst(state.ship)),
    pulled,
    pull: cab.pull,
    cruise: Math.max(SLOWEST_CRUISE, Math.round(cruiseEmpty * left.cruise)),
    cruiseEmpty: Math.round(cruiseEmpty),
    pullShare: left.acceleration,
  }
}

/**
 * How the ship handles on the flight under way. A load weighs nothing on a flight
 * booked before it did, and one that set out before `feltAgainst` keeps the weight
 * of the whole truck.
 */
export const flightHandling = (state: GameState): Handling =>
  rulesOf(state.journey) === 'chill' ? handlingFor(cargoMass(state.cargo) / (state.voyage?.feltAgainst ?? emptyMass(state.ship))) : UNLADEN
