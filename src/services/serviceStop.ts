import type { GameState } from '../types/game'
import { withLog } from '../data/gameData'
import { readFlight } from '../flight'
import { journeyRoute } from './journeyService'
import {
  ORIGIN_UNIT_PRICE,
  buyFuelPack,
  quoteFuelPack,
  readTank,
  type DepotVisit,
  type FuelPackOffer,
  type TankReading,
} from './propulsionService'
import { flightReserve } from './travelService'

/**
 * The ship's tank and the depot counter, read from and written to the save.
 *
 * What was bought is kept as receipts on the save itself, under the journey's
 * id, and not inside the journey. A tab still running an older build rebuilds
 * the journey field by field when it saves, and would drop them; the rest of
 * the save it passes on whole. So the money, the fuel and the receipt always
 * travel together.
 */

/** The tank now, docked or in flight. `progress` is for a view ahead of the last save. */
export function shipTank(state: GameState, progress?: number): TankReading {
  const { journey } = state
  return readTank({
    stored: state.ship.propulsionUnits,
    reserved: journey ? flightReserve(state, journey) : 0,
    progress: journey ? (progress ?? readFlight(journeyRoute(journey), journey.flight).progress) : 0,
  })
}

/**
 * Whether the tank is worth showing: something prepaid is in it, or went into
 * the flight under way. Until a player has been to a depot it says nothing the
 * fuel bill does not.
 */
export function hasPrepaidFuel(state: GameState): boolean {
  const { journey, ship } = state
  return ship.propulsionUnits > 0 || (journey !== null && flightReserve(state, journey) > journey.fuelPaid)
}

/** The ship at a service stop, or null if it is not resting at that one. */
function depotVisit(state: GameState, stopId: string): DepotVisit | null {
  const { journey } = state
  if (!journey || journey.flight.holdingStopId !== stopId) return null
  const visitId = `${journey.id}/${stopId}`
  return {
    credits: state.credits,
    stored: state.ship.propulsionUnits,
    reserved: flightReserve(state, journey),
    progress: readFlight(journeyRoute(journey), journey.flight).progress,
    visitId,
    packsBought: state.receipts.filter((r) => r.id.startsWith(`${visitId}/fuel#`)).length,
  }
}

/** The pack on sale at this stop, with the reason if it cannot be bought. */
export function fuelOffer(state: GameState, stopId: string): FuelPackOffer | null {
  const visit = depotVisit(state, stopId)
  return visit && quoteFuelPack(visit)
}

/**
 * Buys the pack the player was shown. The caller says the stop is a depot; this
 * only knows that the ship is resting there. `offerId` has to be the one the
 * button was drawn with, which is what makes a double tap harmless.
 */
export function buyFuel(state: GameState, stopId: string, offerId: string): { state: GameState; error?: string } {
  const visit = depotVisit(state, stopId)
  if (!visit) return { state, error: 'The ship is not waiting there.' }
  const bought = buyFuelPack(visit, offerId)
  if (!bought.ok) return { state, error: bought.reason }
  const { units, cost } = bought.receipt
  const next: GameState = {
    ...state,
    credits: bought.credits,
    ship: { ...state.ship, propulsionUnits: bought.stored },
    receipts: [...state.receipts, bought.receipt],
  }
  return {
    state: withLog(next, '⛽', `Topped up ${units} units of ship fuel for ${cost} cr (${units * ORIGIN_UNIT_PRICE} cr at a port).`),
  }
}
