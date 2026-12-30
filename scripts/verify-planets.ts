/** The docked planet facts (`src/planets`): read-only, and the same figures the Market shows. */
import { COMMODITIES, PLANETS, PLANET_MAP, MARKET_EVENTS } from '../src/data/gameData'
import { planetOverview } from '../src/planets/overview'
import { PLANET_PROFILES } from '../src/planets/profiles'
import { createNewGame } from '../src/services/gameService'
import { marketEventId } from '../src/services/marketEventService'
import { buyCommodity, sellCommodity } from '../src/services/marketService'
import type { Contract, GameState, MarketEvent } from '../src/types/game'

export function verifyPlanets(check: (ok: boolean, label: string) => void): void {
  const fresh = createNewGame()
  const at = (s: GameState, planetId: string): GameState => ({ ...s, planetId })

  check(PLANETS.every((p) => PLANET_PROFILES[p.id]) && Object.keys(PLANET_PROFILES).length === PLANETS.length, 'planets: every world has a profile')
  for (const [id, out, into] of [
    ['eden', 'food,water', 'metals,luxury'],
    ['korbant', 'metals,fuel', 'crystals,food,water'],
    ['nextera', 'electronics,medicine', 'luxury,crystals'],
    ['aurelia', 'luxury', 'crystals,medicine'],
    ['vorgon', 'metals,fuel', 'medicine,electronics'],
    ['drax', 'crystals', 'luxury,electronics,medicine'],
    ['ironreach', 'metals', 'food,water'],
    ['straton', 'electronics', 'food,water,crystals'],
    ['telos', 'food,water', 'medicine,electronics,crystals'],
  ] as const) {
    const f = planetOverview(at(fresh, id))
    const p = PLANET_MAP[id]
    check(f.name === p.name && f.description === p.description && f.type === p.type && f.population === p.population && f.listings.length === COMMODITIES.length, `planets: ${id} agrees with the planet data`)
    check(f.exports.join() === out && f.imports.join() === into && f.lore !== null, `planets: ${id} has its trade specialities and lore`)
    // The pattern must point the same way as the prices.
    check(f.exports.every((c) => p.priceMods[c] < 1) && f.imports.every((c) => p.priceMods[c] > 1), `planets: ${id} exports are cheap there and imports dear`)
  }
  check(new Set(Object.values(PLANET_PROFILES).map((p) => p.lore.history)).size === PLANETS.length, 'planets: no two worlds share a history')
  const nowhere = planetOverview(at(fresh, 'nowhere'))
  check(nowhere.lore === null && nowhere.type === null && nowhere.listings.length === 0, 'planets: an unknown port falls back safely')

  const quiet = planetOverview({ ...fresh, activeEvents: [] })
  check(quiet.news.length === 0 && quiet.quietMessage !== null && quiet.holdValue === 0 && quiet.deliveries.length === 0, 'planets: a quiet day with an empty hold says so')

  const sameAsMarket = (s: GameState) =>
    planetOverview(s).listings.every((l) => {
      const m = s.markets[s.planetId][l.commodityId]
      return l.price === m.price && l.stock === m.stock && l.held === s.cargo[l.commodityId]
    })
  check(sameAsMarket(fresh), 'planets: listings match the market')
  const bought = buyCommodity(fresh, 'food', 6).state
  const food = (s: GameState) => planetOverview(s).listings.find((l) => l.commodityId === 'food')!
  check(sameAsMarket(bought) && food(bought).stock === food(fresh).stock - 6 && food(bought).held === 6, 'planets: stock and hold follow a trade')
  const hauled = at(bought, 'ironreach')
  const sold = sellCommodity(hauled, 'food', 6).state
  check(planetOverview(hauled).holdValue === sold.credits - hauled.credits && food(hauled).holdValue === planetOverview(hauled).holdValue, 'planets: the hold is valued at what a sale pays')

  const def = MARKET_EVENTS[0]
  const event: MarketEvent = { id: marketEventId(def.type, 'eden', 1), eventType: def.type, planetId: 'eden', startDay: 1, endDay: 4 }
  const busy = (day: number) => planetOverview({ ...fresh, day, activeEvents: [event] })
  const moved = Object.keys(def.modifiers)
  check(busy(1).news[0]?.daysLeft === 3 && busy(1).news[0].moves.map((m) => m.commodityId).join() === moved.join() && busy(1).quietMessage === null, 'planets: an active event is reported')
  check(moved.every((id) => busy(1).listings.find((l) => l.commodityId === id)!.eventScale !== 1), 'planets: the moved goods are marked')
  check(busy(3).news[0]?.daysLeft === 1, 'planets: the last day of an event still shows')
  check(busy(4).news.length === 0 && busy(4).listings.every((l) => l.eventScale === 1), 'planets: an expired event is gone')
  check(planetOverview(at({ ...fresh, activeEvents: [event] }, 'ironreach')).news.length === 0, 'planets: another world’s news stays there')

  const contract: Contract = { id: 'eden#1#0', commodityId: 'food', quantity: 6, originPlanetId: 'eden', destinationPlanetId: 'ironreach', offeredDay: 1, deadlineDay: 9, reward: 100, status: 'accepted' }
  const owing = { ...fresh, contracts: [contract] }
  const due = (s: GameState) => planetOverview(at(s, 'ironreach')).deliveries
  check(due(owing).length === 1 && !due(owing)[0].ready && due(owing)[0].daysLeft === 8, 'planets: a delivery is due before the load is aboard')
  check(due({ ...bought, contracts: [contract] })[0]?.ready === true, 'planets: a loaded delivery is ready')
  check(planetOverview(owing).deliveries.length === 0, 'planets: a delivery shows only at its destination')

  const load = (quantity: number, destinationPlanetId: string) =>
    planetOverview({ ...hauled, contracts: [{ ...contract, quantity, destinationPlanetId }] })
  const line = (f: ReturnType<typeof load>) => f.listings.find((l) => l.commodityId === 'food')!
  for (const port of ['ironreach', 'telos']) {
    const f = load(6, port)
    check(line(f).promised === 6 && f.spareValue === 0 && f.holdValue > 0, `planets: a load promised to ${port} is not spare`)
  }
  const part = load(4, 'telos')
  check(line(part).promised === 4 && part.spareValue === sellCommodity(hauled, 'food', 2).state.credits - hauled.credits, 'planets: the rest of a part-promised load is valued as a sale of the rest')
  check(load(20, 'telos').listings.find((l) => l.commodityId === 'food')!.promised === 6, 'planets: no more is promised than is aboard')

  const state = { ...bought, activeEvents: [event], contracts: [contract] }
  const before = JSON.stringify(state)
  const first = JSON.stringify(planetOverview(state))
  planetOverview(state)
  check(JSON.stringify(state) === before && JSON.stringify(planetOverview(state)) === first, 'planets: reading changes nothing and repeats')
}
