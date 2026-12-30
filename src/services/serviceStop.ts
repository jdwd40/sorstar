import type { GameState } from '../types/game'
import { withLog } from '../data/gameData'
import { readFlight } from '../flight'
import { payForRepair, quoteRepair, type GarageVisit, type RepairOffer } from './engineConditionService'
import { depotPrice, fuelBill, fuelOf, readFuel, tankCapacity, tankOf, withFuel } from './fuelService'
import { balanceSheet } from './gameService'
import { journeyRoute, rulesOf } from './journeyService'
import { ledgerId, settle } from './ledgerService'
import {
  FUEL_PACK_UNITS,
  ORIGIN_UNIT_PRICE,
  buyFuelPack,
  quoteFuelPack,
  readTank,
  type DepotVisit,
  type FuelPackOffer,
  type TankReading,
} from './propulsionService'
import { berthOf, stopSells } from './stationService'
import { flightReserve } from './travelService'

/**
 * The ship's tank, the depot counter and the garage, read from and written to the save.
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
  if (journey && rulesOf(journey) === 'chill') {
    const route = journeyRoute(journey)
    const at = progress === undefined ? journey.flight.distance : progress * route.length
    const gauge = readFuel(fuelOf(state, journey), route, state.ship, at)
    const committed = Math.min(gauge.needed, gauge.aboard)
    return {
      stored: gauge.aboard - committed,
      committed,
      used: gauge.burned,
      aboard: gauge.aboard,
      freeSpace: gauge.room,
      capacity: gauge.capacity,
    }
  }
  if (!journey) {
    const [aboard, capacity] = [tankOf(state.ship), tankCapacity(state.ship)]
    return { stored: aboard, committed: 0, used: 0, aboard, freeSpace: Math.floor(capacity - aboard), capacity }
  }
  return readTank({
    stored: state.ship.propulsionUnits,
    reserved: flightReserve(state, journey),
    progress: progress ?? readFlight(journeyRoute(journey), journey.flight).progress,
  })
}

/**
 * Whether the tank is worth showing: something prepaid is in it, or went into
 * the flight under way. Until a player has been to a depot it says nothing the
 * fuel bill does not.
 */
export function hasPrepaidFuel(state: GameState): boolean {
  const { journey, ship } = state
  if (rulesOf(journey) === 'chill') return true
  return ship.propulsionUnits > 0 || (journey !== null && flightReserve(state, journey) > journey.fuelPaid)
}

/** The ship at a depot's counter, or null if it is not resting at that one. */
function depotVisit(state: GameState, stopId: string): DepotVisit | null {
  const { journey } = state
  if (!journey || !stopSells(journey, stopId, 'fuel')) return null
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

/** On metered fuel a depot sells up to a pack at a time, at its own price, out of what the player has not set aside. */
function meteredOffer(state: GameState, stopId: string): FuelPackOffer | null {
  const { journey } = state
  const berth = berthOf(journey)
  if (!journey || !berth || !stopSells(journey, stopId, 'fuel')) return null
  const tank = shipTank(state)
  const price = depotPrice(journeyRoute(journey), berth.station)
  const units = Math.min(FUEL_PACK_UNITS, Math.max(1, tank.freeSpace))
  const cost = fuelBill(units, price)
  const prefix = `${journey.id}/${stopId}/fuel#`
  const bought = [...state.ledger.entries, ...state.receipts].filter((r) => r.id.startsWith(prefix)).length
  let refusal: string | null = null
  if (tank.freeSpace === 0) refusal = 'The tank is full.'
  else if (cost > balanceSheet(state).available) refusal = `Not enough credits (${cost} cr required).`
  return {
    id: ledgerId.purchase(journey.id, stopId, 'fuel', bought + 1),
    units,
    cost,
    price,
    tank,
    storedAfter: tank.stored + units,
    refusal,
  }
}

function buyMetered(state: GameState, stopId: string, offerId: string): { state: GameState; error?: string } {
  const { journey } = state
  const offer = meteredOffer(state, stopId)
  const berth = berthOf(journey)
  if (!journey || !offer || !berth) return { state, error: 'Your truck is not at that counter.' }
  if (offerId !== offer.id) return { state, error: 'That top-up is no longer on offer.' }
  if (offer.refusal) return { state, error: offer.refusal }
  const { units, cost, price } = offer
  const paid = settle(
    state,
    { id: offer.id, kind: 'travel', amount: -cost, text: `Fuel at ${berth.station.name}`, tripId: journey.id, units, price },
    (s) => {
      const fuel = fuelOf(s, journey)
      return withFuel(s, { ...fuel, filled: fuel.filled + units }, journeyRoute(journey), journey.flight.distance)
    },
  )
  if (!paid.applied) return { state, error: paid.error ?? 'That top-up is no longer on offer.' }
  return { state: withLog(paid.state, '⛽', `Bought ${units} units of truck fuel at ${berth.station.name} for ${cost} cr.`) }
}

/** The pack on sale at this stop, with the reason if it cannot be bought. */
export function fuelOffer(state: GameState, stopId: string): FuelPackOffer | null {
  if (rulesOf(state.journey) === 'chill') return meteredOffer(state, stopId)
  const visit = depotVisit(state, stopId)
  return visit && quoteFuelPack(visit)
}

/**
 * Buys the pack the player was shown. `offerId` has to be the one the button was
 * drawn with, so a tap that arrives twice, or after a reload, pays once.
 */
export function buyFuel(state: GameState, stopId: string, offerId: string): { state: GameState; error?: string } {
  if (rulesOf(state.journey) === 'chill') return buyMetered(state, stopId, offerId)
  const visit = depotVisit(state, stopId)
  if (!visit) return { state, error: 'Your truck is not at that counter.' }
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
    state: withLog(next, '⛽', `Topped up ${units} units of truck fuel for ${cost} cr (${units * ORIGIN_UNIT_PRICE} cr at a port).`),
  }
}

function garageVisit(state: GameState, stopId: string): GarageVisit | null {
  const { journey } = state
  if (!journey || !stopSells(journey, stopId, 'garage')) return null
  const visitId = `${journey.id}/${stopId}`
  return {
    // What is set aside for planned stops is not there to spend.
    credits: balanceSheet(state).available,
    condition: state.ship.engineCondition,
    visitId,
    repairsDone: state.receipts.filter((r) => r.id.startsWith(`${visitId}/repair#`)).length,
  }
}

/** The garage's one service at this stop: the price, and performance before and after. */
export function repairOffer(state: GameState, stopId: string): RepairOffer | null {
  const visit = garageVisit(state, stopId)
  return visit && quoteRepair(visit)
}

/** Pays for the service the player was shown, on the same terms as `buyFuel`. */
export function repairEngine(state: GameState, stopId: string, offerId: string): { state: GameState; error?: string } {
  const visit = garageVisit(state, stopId)
  if (!visit) return { state, error: 'Your truck is not at that counter.' }
  const paid = payForRepair(visit, offerId)
  if (!paid.ok) return { state, error: paid.reason }
  const { cost, conditionBefore, conditionAfter } = paid.receipt
  const mended = (s: GameState): GameState => ({
    ...s,
    ship: { ...s.ship, engineCondition: paid.condition },
    receipts: [...s.receipts, paid.receipt],
  })
  let next = mended({ ...state, credits: state.credits - cost })
  if (rulesOf(state.journey) === 'chill') {
    const entry = { id: offerId, kind: 'service' as const, amount: -cost, text: 'Engine service', tripId: state.journey!.id }
    const settled = settle(state, entry, mended)
    if (!settled.applied) return { state, error: settled.error ?? 'That service is no longer on offer.' }
    next = settled.state
  }
  return { state: withLog(next, '🔧', `Engine serviced for ${cost} cr, from ${conditionBefore}% to ${conditionAfter}%.`) }
}
