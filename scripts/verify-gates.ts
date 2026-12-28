/**
 * Checks the hypergates: the toll is paid once, the day passes once, and the
 * highway stays the way everywhere else. Run as part of `npm run verify`.
 */
import { PLANETS } from '../src/data/gameData'
import { planFlight } from '../src/flight'
import { GATES, TOLL_PER_BAY, crossGate, gateBetween, quoteGate } from '../src/services/gateService'
import { createNewGame } from '../src/services/gameService'
import { advanceDay, buyCommodity, sellCommodity } from '../src/services/marketService'
import { migrate } from '../src/services/migrate'
import { tripPlan } from '../src/services/fuelService'
import { bookJourney, journeyRoute } from '../src/services/journeyService'
import { acceptContract, longHaulOffers } from '../src/services/contractService'
import { careerMinutes } from './career'
import type { CommodityId, GameState } from '../src/types/game'

export function verifyGates(check: (ok: boolean, label: string) => void): void {
  const at = (planetId: string, credits = 3000): GameState => ({ ...createNewGame(), planetId, credits, contracts: [] })
  const cross = (state: GameState, to: string) => crossGate(state, to, quoteGate(state, to)?.id ?? '')

  for (const gate of GATES) {
    for (const [from, to] of [gate.ends, [...gate.ends].reverse()]) {
      const state = { ...at(from), ship: { ...at(from).ship, propulsionUnits: 17 } }
      const r = cross(state, to)
      const s = r.state
      check(
        !r.error && s.planetId === to && s.day === state.day + 1 && s.credits === state.credits - gate.base && r.toll === gate.base,
        `gates: ${from} to ${to} costs the toll and one day`,
      )
      check(
        JSON.stringify(s.markets) === JSON.stringify(advanceDay(state).markets) && s.ship.propulsionUnits === 17 && s.stats.tripsMade === 1,
        `gates: ${from} to ${to} finds the next day's market, the tank untouched, one trip counted`,
      )
    }
  }

  const loaded = { ...at('nextera'), cargo: { ...at('nextera').cargo, electronics: 4, food: 2 } }
  const fare = quoteGate(loaded, 'telos')!
  check(
    fare.toll === 150 + 6 * TOLL_PER_BAY && fare.bays === 6 && cross(loaded, 'telos').state.credits === loaded.credits - fare.toll,
    'gates: every loaded bay is charged for, contract cargo included',
  )

  const hauling = { ...at('nextera'), contracts: [] as GameState['contracts'] }
  const haul = longHaulOffers(hauling)[0]
  const carrying = acceptContract(hauling, haul.id).state
  check(/by road/.test(quoteGate(carrying, 'telos')!.refusal ?? '') && cross(carrying, 'telos').state === carrying, 'gates: a long-haul load is not taken')

  const later = { ...loaded, cargo: { ...loaded.cargo, water: 3 } }
  check(!!crossGate(later, 'telos', fare.id).error && crossGate(later, 'telos', fare.id).state === later, 'gates: a toll quoted before the hold changed is refused')

  // A shortcut must not be the quicker way to get rich.
  // Run from a big hold, where a flat toll paid off most: it failed this by half.
  const developed = { step: 40, cash: 10_000 }
  const road = careerMinutes(false, 40_000, developed)
  const gated = careerMinutes(true, 40_000, developed)
  check(gated.minutes >= road.minutes * 0.95, `gates: a greedy career gains little from them (${Math.round(gated.minutes)} min with, ${Math.round(road.minutes)} without)`)

  check(!quoteGate(at('eden'), 'telos') && !gateBetween('eden', 'nextera'), 'gates: no gate on an ordinary road')
  check(!!cross(at('eden'), 'telos').error, 'gates: a pair without a gate cannot be crossed')

  const poor = at('nextera', 100)
  check(/Not enough/.test(quoteGate(poor, 'telos')!.refusal ?? '') && cross(poor, 'telos').state === poor, 'gates: too little cash is refused')
  const stranded = at('nextera', 151)
  check(/empty hold/.test(quoteGate(stranded, 'telos')!.refusal ?? ''), 'gates: never leaves a player with nothing and no way out')

  const start = at('nextera')
  const quote = quoteGate(start, 'telos')!
  const once = crossGate(start, 'telos', quote.id).state
  const twice = crossGate(once, 'telos', quote.id)
  check(!!twice.error && twice.state === once, 'gates: a second confirmation does nothing')
  const reloaded = migrate(JSON.parse(JSON.stringify(once)) as GameState)
  check(
    reloaded.planetId === 'telos' && reloaded.credits === once.credits && reloaded.journey === null && !!crossGate(reloaded, 'telos', quote.id).error,
    'gates: a reload during the transit finds the ship docked and charged once',
  )
  const back = cross(once, 'nextera').state
  check(!!crossGate(back, 'telos', quote.id).error, 'gates: an old quote cannot pay for a later crossing')

  const flying = bookJourney({ ...at('nextera'), credits: 3000 }, 'telos', 0, 'chill')
  check(!!flying.state.journey && !!cross(flying.state, 'telos').error, 'gates: none while a flight is under way')

  // An urgent job: the highway misses it, the gate does not.
  const job = {
    id: 'nextera#1#0', commodityId: 'electronics' as CommodityId, quantity: 4, originPlanetId: 'nextera',
    destinationPlanetId: 'telos', offeredDay: 1, deadlineDay: 3, reward: 900, status: 'accepted' as const,
  }
  const urgent = buyCommodity({ ...at('nextera'), contracts: [job] }, 'electronics', 4).state
  const byRoadDay = 1 + journeyRoute({ originPlanetId: 'nextera', destinationPlanetId: 'telos' }).distanceLy
  const through = cross(urgent, 'telos').state
  check(byRoadDay > job.deadlineDay && through.day <= job.deadlineDay && through.contracts.some((c) => c.id === job.id), 'gates: an urgent job is still open on arrival by gate')
  let slow = urgent
  while (slow.day < byRoadDay) slow = advanceDay(slow)
  check(!cross(urgent, 'telos').error && slow.day > job.deadlineDay, 'gates: the same job has run out by highway')

  // A thin load: what the sale makes is eaten by the toll and not by the fuel.
  const thin = buyCommodity(at('telos'), 'food', 12).state
  const sale = (s: GameState) => sellCommodity(s, 'food', 12).state.credits
  const byGate = sale(cross(thin, 'nextera').state) - 3000
  let arrived = thin
  for (let i = 1; i < byRoadDay; i++) arrived = advanceDay(arrived)
  const byRoad = sale({ ...arrived, planetId: 'nextera' }) - tripPlan(thin, 'nextera').total - 3000
  check(byRoad > byGate, `gates: a thin load makes more by highway (${byRoad} cr) than by gate (${byGate} cr)`)

  check(
    PLANETS.every((a) => PLANETS.every((b) => a.id === b.id || planFlight(a.id, b.id).ok)),
    'gates: every pair of worlds still has a highway',
  )
}
