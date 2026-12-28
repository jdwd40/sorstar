import { fuelCostBetween } from '../data/gameData'

/**
 * The fuel the ship itself burns, and the depots that sell it cheaper.
 *
 * This is not the trade commodity named Fuel. That one is cargo: it sits in the
 * hold, has a cost basis and is sold at a market. Propulsion fuel sits in the
 * tank, cannot be sold back, and nothing here reads or writes the hold, the
 * trading stats or a contract.
 *
 * All amounts are whole units and whole credits. Everything is a pure function
 * of the numbers handed in, so the quote a player reads and the bill they pay
 * are the same calculation.
 */

/**
 * What a unit costs at the port of origin. Fixed at one credit rather than
 * tuned: it is what makes a route's unit count and its standard fuel bill the
 * same number, and contracts price their fees on that bill.
 */
export const ORIGIN_UNIT_PRICE = 1

/** The one thing a depot sells. */
export const FUEL_PACK_UNITS = 10
export const FUEL_PACK_PRICE = 9

/**
 * Everything aboard, including fuel still committed to the flight under way.
 * The longest route at the thirstiest tier needs 54.
 */
export const TANK_CAPACITY = 60

/** Slack for a share of the road that does not come out whole in binary. */
const ROUNDING = 1e-9

const wholeWithin = (v: unknown, high: number): number | undefined =>
  typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.min(high, Math.floor(v)) : undefined

/** Prepaid units read from a save. Missing, as in every older save, means none. */
export function cleanStoredUnits(raw: unknown, capacity = TANK_CAPACITY): number {
  return wholeWithin(raw, capacity) ?? 0
}

/**
 * Units reserved for a flight read from a save. A flight booked before there
 * was a tank bought every unit it needed, so what it paid is what it reserved.
 */
export function cleanReservedUnits(raw: unknown, paid: number): number {
  return Math.max(paid, wholeWithin(raw, TANK_CAPACITY) ?? 0)
}

/**
 * Units a route takes on an engine tier. Rounded once, for the whole route, by
 * the same function that has always set the fuel bill. Zero for an unknown
 * planet or the one the ship is at.
 */
export function routeFuelUnits(fromId: string, toId: string, engineLevel: number): number {
  return fuelCostBetween(fromId, toId, engineLevel)
}

export interface TripFuelInput {
  fromId: string
  toId: string
  engineLevel: number
  /** Prepaid units in the tank. */
  stored: number
}

export interface TripFuelQuote {
  /** Units the trip burns, all of them reserved at departure. */
  required: number
  /** How many of those are already in the tank. */
  fromTank: number
  /** The shortfall, bought at the origin. */
  toBuy: number
  /** Credits to pay now. */
  cashDue: number
  /**
   * What the whole requirement costs at the origin price, whoever paid for it.
   * The cost of fuel used, and the standard route cost contracts are priced on.
   */
  standardCost: number
  /** Prepaid units left over for later trips. */
  storedAfter: number
}

export function quoteTripFuel({ fromId, toId, engineLevel, stored }: TripFuelInput): TripFuelQuote {
  const required = routeFuelUnits(fromId, toId, engineLevel)
  const inTank = cleanStoredUnits(stored)
  const fromTank = Math.min(inTank, required)
  const toBuy = required - fromTank
  return {
    required,
    fromTank,
    toBuy,
    cashDue: toBuy * ORIGIN_UNIT_PRICE,
    standardCost: required * ORIGIN_UNIT_PRICE,
    storedAfter: inTank - fromTank,
  }
}

/** What a flight has to remember about its fuel. Neither changes after departure. */
export interface FlightFuel {
  /** Units set aside to reach the destination. */
  reserved: number
  /** Credits paid at departure for the shortfall. */
  paid: number
}

export type TripFuelBooking =
  | { ok: true; credits: number; stored: number; flight: FlightFuel; quote: TripFuelQuote }
  | { ok: false; reason: string }

/** Pays for a trip and sets its fuel aside. The only cash a flight ever needs. */
export function bookTripFuel(input: TripFuelInput & { credits: number }): TripFuelBooking {
  const quote = quoteTripFuel(input)
  if (quote.required === 0) return { ok: false, reason: 'Invalid destination.' }
  if (quote.cashDue > input.credits) {
    return { ok: false, reason: `Not enough credits for fuel (${quote.cashDue} cr).` }
  }
  return {
    ok: true,
    credits: input.credits - quote.cashDue,
    stored: quote.storedAfter,
    flight: { reserved: quote.required, paid: quote.cashDue },
    quote,
  }
}

/**
 * Units of the reserve still to burn, by how much of the road is behind.
 *
 * Progress is the only thing that burns fuel. There is no throttle or time in
 * here, so nothing a pilot does can eat into what docking needs, and waiting at
 * a stop costs nothing. Rounded up, so the gauge never reads empty short of the
 * dock.
 */
export function committedUnits(reserved: number, progress: number): number {
  const done = Number.isFinite(progress) ? Math.min(1, Math.max(0, progress)) : 0
  return Math.ceil(reserved * (1 - done) - ROUNDING) || 0
}

export interface TankInput {
  stored: number
  /** Units reserved for the flight under way, or 0 when docked. */
  reserved: number
  /** 0 at the berth, 1 docked. */
  progress: number
}

export interface TankReading {
  /** Units for later trips. */
  stored: number
  /** Units still needed to reach the destination. */
  committed: number
  /** Units of the reserve already burned. */
  used: number
  aboard: number
  freeSpace: number
  capacity: number
}

export function readTank({ stored, reserved, progress }: TankInput): TankReading {
  const prepaid = cleanStoredUnits(stored)
  const committed = committedUnits(reserved, progress)
  const aboard = prepaid + committed
  return {
    stored: prepaid,
    committed,
    used: reserved - committed,
    aboard,
    freeSpace: Math.max(0, TANK_CAPACITY - aboard),
    capacity: TANK_CAPACITY,
  }
}

export interface DepotVisit extends TankInput {
  credits: number
  /** Names this stop on this journey, so an offer cannot be used at another. */
  visitId: string
  /** Packs already bought on this visit, counted from the saved receipts. */
  packsBought: number
}

export interface FuelPackOffer {
  /** Good for one purchase. Paying for it changes the id of the next offer. */
  id: string
  units: number
  cost: number
  /** Credits a unit, where that is what the depot charges. */
  price?: number
  tank: TankReading
  /** Prepaid units after buying. */
  storedAfter: number
  /** Why it cannot be bought, in words for the player. Null when it can. */
  refusal: string | null
}

export function quoteFuelPack(visit: DepotVisit): FuelPackOffer {
  const tank = readTank(visit)
  let refusal: string | null = null
  if (tank.freeSpace === 0) refusal = 'The tank is full.'
  else if (tank.freeSpace < FUEL_PACK_UNITS) {
    refusal = `Not enough tank space: ${tank.freeSpace} of ${FUEL_PACK_UNITS} units free.`
  } else if (FUEL_PACK_PRICE > visit.credits) {
    refusal = `Not enough credits (${FUEL_PACK_PRICE} cr required).`
  }
  return {
    id: `${visit.visitId}/fuel#${visit.packsBought + 1}`,
    units: FUEL_PACK_UNITS,
    cost: FUEL_PACK_PRICE,
    tank,
    storedAfter: tank.stored + FUEL_PACK_UNITS,
    refusal,
  }
}

/** Kept with the journey and itemised on arrival. */
export interface FuelReceipt {
  kind: 'fuel'
  /** The id of the offer that was paid for. */
  id: string
  units: number
  cost: number
}

/**
 * Receipts read from a save, for the journey it is on. One that names its offer
 * is kept however damaged the rest is, because the next offer is numbered by
 * counting them.
 */
export function cleanReceipts(raw: unknown, journeyId: string | null): FuelReceipt[] {
  const out: FuelReceipt[] = []
  if (journeyId === null) return out
  for (const entry of Array.isArray(raw) ? (raw as unknown[]) : []) {
    const { kind, id, units, cost } = (entry ?? {}) as Partial<Record<keyof FuelReceipt, unknown>>
    if (kind !== 'fuel' || typeof id !== 'string' || !id.startsWith(`${journeyId}/`)) continue
    if (out.some((r) => r.id === id)) continue
    out.push({ kind, id, units: wholeWithin(units, TANK_CAPACITY) ?? 0, cost: wholeWithin(cost, TANK_CAPACITY) ?? 0 })
  }
  return out
}

export type FuelPurchase =
  | { ok: true; credits: number; stored: number; receipt: FuelReceipt }
  | { ok: false; reason: string }

/**
 * Buys the pack the player confirmed. `offerId` is the offer they were shown: a
 * second tap on the same button names one already paid for, and is refused. The
 * credits, the units and the receipt have to be saved in one write.
 */
export function buyFuelPack(visit: DepotVisit, offerId: string): FuelPurchase {
  const offer = quoteFuelPack(visit)
  if (offerId !== offer.id) return { ok: false, reason: 'That top-up is no longer on offer.' }
  if (offer.refusal) return { ok: false, reason: offer.refusal }
  return {
    ok: true,
    credits: visit.credits - offer.cost,
    stored: offer.storedAfter,
    receipt: { kind: 'fuel', id: offer.id, units: offer.units, cost: offer.cost },
  }
}

export interface TripFuelSummary {
  /** Units the trip burned, and what they cost at the origin price. */
  used: number
  usedCost: number
  fromTank: number
  /** Credits paid at departure. */
  paidAtDeparture: number
  /** Top-ups bought on the way, for later trips. */
  depotUnits: number
  depotCost: number
  /** Every credit spent on propulsion fuel between leaving and docking. */
  cashSpent: number
  /** Prepaid units aboard on arrival. */
  carriedForward: number
  /** Only on metered trips: aboard before buying, bought at the port, and burned for speed. */
  metered?: { start: number; boughtAtPort: number; extra: number }
}

/** The fuel lines of the arrival report. */
export function summariseTripFuel(
  flight: FlightFuel,
  receipts: readonly Pick<FuelReceipt, 'units' | 'cost'>[],
  stored: number,
): TripFuelSummary {
  const depotUnits = receipts.reduce((sum, r) => sum + r.units, 0)
  const depotCost = receipts.reduce((sum, r) => sum + r.cost, 0)
  return {
    used: flight.reserved,
    usedCost: flight.reserved * ORIGIN_UNIT_PRICE,
    fromTank: flight.reserved - flight.paid / ORIGIN_UNIT_PRICE,
    paidAtDeparture: flight.paid,
    depotUnits,
    depotCost,
    cashSpent: flight.paid + depotCost,
    carriedForward: cleanStoredUnits(stored),
  }
}
