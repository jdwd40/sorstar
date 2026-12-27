import type { Commodity, Contract, GameState } from '../types/game'
import { COMMODITIES } from '../data/gameData'
import { activeContracts } from './contractService'
import { forecastSale, type SaleForecast } from './intelService'
import { cargoBasisAt } from './marketService'

export interface ManifestLine {
  commodity: Commodity
  qty: number
  /** What the player paid per unit, on average. */
  costBasis: number
  /** What the line should fetch on arrival, or null without a Navigation Array. */
  forecast: SaleForecast | null
}

export interface ManifestDelivery {
  contract: Contract
  /** Units of the load that are not aboard. */
  short: number
  /** For this port, and docking after the deadline. */
  late: boolean
  here: boolean
}

export interface Manifest {
  lines: ManifestLine[]
  /** The hold as one figure, or null without a Navigation Array. */
  total: { paid: number; low: number; expected: number; high: number } | null
  arriveDay: number
  deliveries: ManifestDelivery[]
}

/**
 * What is aboard and what it is for, while the ship is on its way.
 *
 * The same facts the docked game gives and no more: anyone can read their own
 * hold and their own promises, and only a Navigation Array forecasts a market.
 * Nothing here can be acted on until the ship docks.
 */
export function flightManifest(state: GameState): Manifest | null {
  const { journey } = state
  if (!journey) return null
  const arriveDay = journey.departureDay + journey.gameDays
  const charted = state.ship.navLevel >= 1
  const lines = COMMODITIES.filter((c) => state.cargo[c.id] > 0).map((commodity): ManifestLine => {
    const qty = state.cargo[commodity.id]
    return {
      commodity,
      qty,
      costBasis: cargoBasisAt(state, commodity.id),
      forecast: charted
        ? forecastSale(state, journey.destinationPlanetId, commodity.id, qty, arriveDay - state.day)
        : null,
    }
  })
  const sum = (of: (line: ManifestLine) => number) => lines.reduce((total, line) => total + of(line), 0)
  return {
    lines,
    total:
      charted && lines.length > 0
        ? {
            paid: sum((l) => l.costBasis * l.qty),
            low: sum((l) => l.forecast?.low.proceeds ?? 0),
            expected: sum((l) => l.forecast?.expected.proceeds ?? 0),
            high: sum((l) => l.forecast?.high.proceeds ?? 0),
          }
        : null,
    arriveDay,
    deliveries: activeContracts(state).map((contract) => {
      const here = contract.destinationPlanetId === journey.destinationPlanetId
      return {
        contract,
        short: Math.max(0, contract.quantity - (state.cargo[contract.commodityId] ?? 0)),
        here,
        late: here && arriveDay > contract.deadlineDay,
      }
    }),
  }
}
