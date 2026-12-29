/**
 * What a docked trader can know about the world outside, read from the game as
 * it stands. Nothing here changes the game, draws a random number or looks at
 * another world.
 */
import { COMMODITIES, COMMODITY_MAP, PLANET_MAP } from '../data/gameData'
import { activeContracts, describeContract } from '../services/contractService'
import { cargoSaleValue } from '../services/gameService'
import {
  commodityEventScale,
  eventDaysRemaining,
  eventDefinition,
  eventMoves,
  eventsAt,
} from '../services/marketEventService'
import { priceDirection, saleValue } from '../services/marketService'
import type { CommodityId, GameState, PlanetType } from '../types/game'
import { PLANET_PROFILES, type PlanetLore } from './profiles'

export interface LocalListing {
  readonly commodityId: CommodityId
  readonly name: string
  readonly icon: string
  /** The price of the next single unit, as the Market shows it. */
  readonly price: number
  readonly stock: number
  /** Against yesterday's price. */
  readonly direction: 'up' | 'down' | 'flat'
  /** 1 when no local event is moving this good. */
  readonly eventScale: number
  readonly role: 'export' | 'import' | null
  readonly held: number
  /** What selling all of `held` here would really pay; less than `held * price`. */
  readonly holdValue: number
  /** Of `held`, the units owed to accepted contracts, for any port. */
  readonly promised: number
  /** What selling only the other `held - promised` units would pay. */
  readonly spareValue: number
}

export interface LocalNews {
  readonly id: string
  readonly name: string
  readonly description: string
  /** Days left counting today: 1 on the last day. */
  readonly daysLeft: number
  readonly moves: readonly { readonly commodityId: CommodityId; readonly name: string; readonly multiplier: number }[]
}

export interface DueDelivery {
  readonly contractId: string
  readonly title: string
  readonly commodityId: CommodityId
  readonly name: string
  readonly quantity: number
  readonly held: number
  /** Enough aboard to hand over now. */
  readonly ready: boolean
  /** 0 means due today. */
  readonly daysLeft: number
  readonly reward: number
}

export interface PlanetFacts {
  readonly planetId: string
  readonly name: string
  readonly type: PlanetType | null
  readonly population: number | null
  readonly description: string | null
  /** Null for a world with no overview: keep today's dock and arrival report. */
  readonly lore: PlanetLore | null
  readonly day: number
  readonly exports: readonly CommodityId[]
  readonly imports: readonly CommodityId[]
  /** Every good traded here, in the Market's usual order. */
  readonly listings: readonly LocalListing[]
  /** What the whole hold would fetch here, promised goods included. */
  readonly holdValue: number
  /** What the goods no contract is waiting for would fetch here. */
  readonly spareValue: number
  readonly news: readonly LocalNews[]
  /** Set when `news` is empty. */
  readonly quietMessage: string | null
  /** Accepted contracts for this port, soonest deadline first. */
  readonly deliveries: readonly DueDelivery[]
}

/** Facts about the port at `game.planetId`. Meant for a docked ship. */
export function planetOverview(game: GameState): PlanetFacts {
  const { planetId, day } = game
  const planet = PLANET_MAP[planetId]
  const profile = PLANET_PROFILES[planetId]
  const exports = profile?.exports ?? []
  const imports = profile?.imports ?? []

  const contracts = activeContracts(game)
  const listings: LocalListing[] = []
  for (const { id, name, icon } of COMMODITIES) {
    const listing = game.markets[planetId]?.[id]
    if (!listing) continue
    const held = game.cargo[id] ?? 0
    const promised = Math.min(held, contracts.reduce((sum, c) => (c.commodityId === id ? sum + c.quantity : sum), 0))
    listings.push({
      commodityId: id,
      name,
      icon,
      price: listing.price,
      stock: listing.stock,
      direction: priceDirection(listing),
      eventScale: commodityEventScale(game.activeEvents, planetId, id, day),
      role: exports.includes(id) ? 'export' : imports.includes(id) ? 'import' : null,
      held,
      holdValue: held > 0 ? saleValue(game, id, held) : 0,
      promised,
      spareValue: held > promised ? saleValue(game, id, held - promised) : 0,
    })
  }

  const news = eventsAt(game.activeEvents, planetId, day).map((event) => {
    const definition = eventDefinition(event)
    return {
      id: event.id,
      name: definition?.name ?? event.eventType,
      description: definition?.description ?? '',
      daysLeft: eventDaysRemaining(event, day),
      moves: eventMoves(event).map((move) => ({ ...move, name: COMMODITY_MAP[move.commodityId].name })),
    }
  })

  const deliveries = contracts
    .filter((c) => c.destinationPlanetId === planetId)
    .map((c) => {
      const held = game.cargo[c.commodityId] ?? 0
      return {
        contractId: c.id,
        title: describeContract(c).title,
        commodityId: c.commodityId,
        name: COMMODITY_MAP[c.commodityId].name,
        quantity: c.quantity,
        held,
        ready: held >= c.quantity,
        daysLeft: c.deadlineDay - day,
        reward: c.reward,
      }
    })

  return {
    planetId,
    name: planet?.name ?? 'Unknown port',
    type: planet?.type ?? null,
    population: planet?.population ?? null,
    description: planet?.description ?? null,
    lore: profile?.lore ?? null,
    day,
    exports,
    imports,
    listings,
    holdValue: cargoSaleValue(game),
    spareValue: listings.reduce((sum, l) => sum + l.spareValue, 0),
    news,
    quietMessage: news.length === 0 ? 'A quiet day: nothing unusual is moving this market.' : null,
    deliveries,
  }
}
