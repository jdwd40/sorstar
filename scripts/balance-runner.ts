/**
 * Fixture runner for the trade-run benchmark (issue #58). Every trade goes
 * through the real market helpers, so order impact is included. The rules a run
 * is played under are passed in, so later rules (metered fuel, mass, gates,
 * upgrade steps) can be measured on the same runs.
 */
import type { CommodityId, GameState } from '../src/types/game'
import { COMMODITIES, PLANETS, PLANET_MAP, distanceBetween } from '../src/data/gameData'
import { createNewGame } from '../src/services/gameService'
import { advanceDay, buyCommodity, sellCommodity } from '../src/services/marketService'
import { settleContracts } from '../src/services/contractService'
import { arrive, depart } from '../src/services/travelService'
import { scheduledSeconds } from '../src/flight'
import { acceptContract, deliverContract, longHaulOffers } from '../src/services/contractService'
import { holdCapacity, withStep } from '../src/services/shipService'
import { gate, highway } from './career'

/** One flight, as the rules flew it. Costs are credits. */
export interface Flown {
  state: GameState
  seconds: number
  /** Paid for propulsion fuel. */
  fuel: number
  /** Everything else it cost to make the trip: repairs, tolls, towing. */
  running: number
}

export interface Rules {
  name: string
  /** A new trader docked at `planetId` on departure day `day`. */
  start(day: number, planetId: string): GameState
  holdUnits(state: GameState): number
  fly(state: GameState, to: string): Flown
}

/** Load a full hold of `good` here (or nothing), fly to `to`, sell it there. */
export interface Leg {
  to: string
  good: CommodityId | null
}

export interface Run {
  name: string
  from: string
  legs: Leg[]
}

export interface Trip {
  /** Cash gained after goods, fuel and running costs. */
  profit: number
  cashAfter: number
  seconds: number
  fuel: number
  running: number
}

const ok = <T extends { error?: string }>(r: T): T => {
  if (r.error) throw new Error(r.error)
  return r
}

/** Today's game: a level-0 ship, fixed fuel bill, timetable flight, no encounters or stops. */
export const TODAY: Rules = {
  name: 'today',
  start(day, planetId) {
    let s = createNewGame()
    while (s.day < day) s = advanceDay(s)
    return settleContracts({ ...s, planetId, contracts: [] })
  },
  holdUnits: () => 12,
  fly(state, to) {
    const departure = depart(state, to)
    if ('error' in departure) throw new Error(departure.error)
    return {
      state: arrive(departure.state, to, departure.days),
      seconds: scheduledSeconds(distanceBetween(PLANET_MAP[state.planetId], PLANET_MAP[to])),
      fuel: departure.cost,
      running: 0,
    }
  },
}

export function runTrip(rules: Rules, run: Run, day: number): Trip {
  let state = rules.start(day, run.from)
  const startCash = state.credits
  let seconds = 0, fuel = 0, running = 0
  for (const leg of run.legs) {
    const units = rules.holdUnits(state)
    if (leg.good) state = ok(buyCommodity(state, leg.good, units)).state
    const flown = rules.fly(state, leg.to)
    state = flown.state
    seconds += flown.seconds
    fuel += flown.fuel
    running += flown.running
    if (leg.good) state = ok(sellCommodity(state, leg.good, units)).state
  }
  return { profit: state.credits - startCash, cashAfter: state.credits, seconds, fuel, running }
}

export const median = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b)
  const m = s.length >> 1
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

export const DAYS: readonly number[] = Array.from({ length: 30 }, (_, i) => i + 1)

export interface Sample {
  run: Run
  trips: Trip[]
  seconds: number
  profit: number
  lowest: number
  highest: number
  perMinute: number
  fuel: number
}

export function sample(rules: Rules, run: Run): Sample {
  if (run.legs.some((leg) => !PLANETS.some((p) => p.id === leg.to))) throw new Error(`Unknown port in ${run.name}`)
  const trips = DAYS.map((day) => runTrip(rules, run, day))
  const profits = trips.map((t) => t.profit)
  const seconds = median(trips.map((t) => t.seconds))
  return {
    run,
    trips,
    seconds,
    profit: median(profits),
    lowest: Math.min(...profits),
    highest: Math.max(...profits),
    perMinute: median(trips.map((t) => t.profit / (t.seconds / 60))),
    fuel: median(trips.map((t) => t.fuel)),
  }
}

export const PILOT_OUT: Run = { name: 'Eden -> Ironreach, food', from: 'eden', legs: [{ to: 'ironreach', good: 'food' }] }
export const PILOT_ROUND: Run = {
  name: 'Eden -> Ironreach food, back with metals',
  from: 'eden',
  legs: [{ to: 'ironreach', good: 'food' }, { to: 'eden', good: 'metals' }],
}
const oneWay = (from: string, to: string, good: CommodityId, label: string): Run => ({ name: label, from, legs: [{ to, good }] })

/** Short against long, same cargo, same 30 departure days. */
export const PAIRS: readonly [Run, Run][] = [
  [oneWay('telos', 'vorgon', 'food', 'Telos -> Vorgon, food'), oneWay('telos', 'nextera', 'food', 'Telos -> Nextera, food')],
  [
    oneWay('nextera', 'ironreach', 'electronics', 'Nextera -> Ironreach, electronics'),
    oneWay('nextera', 'telos', 'electronics', 'Nextera -> Telos, electronics'),
  ],
]

/** The expansion's rules at one upgrade step: metered fuel, flown at `pace`, and a gate where asked. */
export function chill(name: string, { step = 0, pace = 1, gates = false, cash = 0 } = {}): Rules {
  return {
    name,
    start(day, planetId) {
      const s = TODAY.start(day, planetId)
      return { ...s, credits: s.credits + cash, ship: withStep(withStep(s.ship, 'cargo', step), 'engine', step) }
    },
    holdUnits: (s) => holdCapacity(s.ship),
    fly(state, to) {
      const crossed = gates ? gate(state, to) : null
      if (crossed) return { state: crossed.state, seconds: crossed.seconds, fuel: 0, running: state.credits - crossed.state.credits }
      const flown = highway(state, to, pace)
      if (!flown) throw new Error(`Cannot fly to ${to}`)
      return { state: flown.state, seconds: flown.seconds, fuel: flown.fuel, running: 0 }
    },
  }
}

export interface LongHaul {
  from: string
  to: string
  seconds: number
  /** Cash gained over the leg: the fee, the rest of the hold's trade, less goods and fuel. */
  profit: number
  fee: number
}

/** The best long-haul job going at `from` on `day`, flown with the rest of the hold full of the best cargo. Null if there is none. */
export function runLongHaul(rules: Rules, from: string, day: number, only?: string): LongHaul | null {
  const start = rules.start(day, from)
  let best: LongHaul | null = null
  for (const job of longHaulOffers(start).filter((j) => !only || j.destinationPlanetId === only)) {
    let taken = ok(acceptContract(start, job.id)).state
    const loaded = buyCommodity(taken, job.commodityId, job.quantity)
    if (loaded.error) continue
    taken = loaded.state
    const room = rules.holdUnits(taken) - job.quantity
    for (const good of [null, ...COMMODITIES.map((c) => c.id)]) {
      let state = taken
      let qty = 0
      if (good) {
        for (qty = room; qty > 0; qty--) {
          const bought = buyCommodity(taken, good, qty)
          if (!bought.error) {
            state = bought.state
            break
          }
        }
        if (!qty) continue
      }
      let flown
      try {
        flown = rules.fly(state, job.destinationPlanetId)
      } catch {
        continue
      }
      let end = ok(deliverContract(flown.state, job.id)).state
      if (good) end = ok(sellCommodity(end, good, qty)).state
      const profit = end.credits - start.credits
      if (!best || profit > best.profit) best = { from, to: job.destinationPlanetId, seconds: flown.seconds, profit, fee: job.reward }
    }
  }
  return best
}
