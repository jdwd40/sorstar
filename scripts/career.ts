/**
 * A greedy trading career on the expansion's rules, for balance checks: each leg
 * takes the best real profit a second (it sees the price on arrival, so it does
 * better than any player), one good a leg, and buys upgrade steps as it can.
 * No contracts, encounters or speeding. Flying time only.
 */
import { COMMODITIES, PLANETS, PLANET_MAP, distanceBetween } from '../src/data/gameData'
import { scheduledSeconds } from '../src/flight'
import { tripPlan, withTank } from '../src/services/fuelService'
import { crossGate, quoteGate } from '../src/services/gateService'
import { createNewGame, netWorth } from '../src/services/gameService'
import { buyCommodity, sellCommodity } from '../src/services/marketService'
import { cargoStep, costToStep, engineStep, holdCapacity, withStep } from '../src/services/shipService'
import { billBeforeLeaving } from '../src/services/insuranceService'
import { arrive } from '../src/services/travelService'
import type { CommodityId, GameState } from '../src/types/game'

/** A crossing on screen, counted as flying time. */
const GATE_SECONDS = 5.5
/** Kept in hand when buying upgrades. */
const RESERVE = 500

type Flight = { state: GameState; seconds: number } | null

/**
 * A highway leg. `pace` above 1 is a pilot who overtakes all the way: fuel goes
 * by its square and the time by the pace itself. Traffic and patrols are left out.
 */
export function highway(docked: GameState, to: string, pace = 1): (Flight & { fuel: number }) | null {
  // As the game does on leaving port: a premium still owed is taken first, or the cover lapses.
  const state = billBeforeLeaving(docked)
  const plan = tripPlan(state, to, 'enough')
  if (plan.refusal) return null
  const distance = distanceBetween(PLANET_MAP[state.planetId], PLANET_MAP[to])
  const fuel = plan.total + Math.ceil(plan.need * (pace * pace - 1) * plan.price)
  if (fuel > state.credits) return null
  const paid = { ...state, credits: state.credits - fuel, ship: withTank(state.ship, plan.arrival) }
  return { state: arrive(paid, to, distance), seconds: scheduledSeconds(distance) / pace, fuel }
}

export function gate(state: GameState, to: string): Flight {
  const quote = quoteGate(state, to)
  if (!quote || quote.refusal) return null
  return { state: crossGate(state, to, quote.id).state, seconds: GATE_SECONDS }
}

/** The leg a greedy trader takes, and what it loaded for it. */
export interface BestLeg {
  state: GameState
  seconds: number
  rate: number
  gate: boolean
  to: string
  good: CommodityId | null
  qty: number
}

/** `keep` is cash not to be put into the hold: a pilot who wants a premium paid on the way holds it back. */
export function bestLeg(state: GameState, gates: boolean, pace: number, keep = 0): BestLeg | null {
  const road = (s: GameState, to: string) => highway(s, to, pace)
  let best: BestLeg | null = null
  const take = (end: GameState, seconds: number, byGate: boolean, to: string, good: CommodityId | null = null, qty = 0) => {
    const rate = (end.credits - state.credits) / seconds
    if (!best || rate > best.rate) best = { state: end, seconds, rate, gate: byGate, to, good, qty }
  }
  for (const { id: to } of PLANETS) {
    if (to === state.planetId) continue
    for (const fly of gates ? [road, gate] : [road]) {
      const empty = fly(state, to)
      if (empty) take(empty.state, empty.seconds, fly === gate, to)
      for (const { id: good } of COMMODITIES) {
        const listing = state.markets[state.planetId][good]
        if (state.markets[to][good].price <= listing.price) continue
        const most = Math.min(holdCapacity(state.ship), listing.stock, Math.floor(Math.max(0, state.credits - keep) / listing.price))
        // Half a load too: order impact can make a full hold the worse trade.
        for (let qty of [most, Math.floor(most / 2)]) {
          for (; qty > 0; qty--) {
            const bought = buyCommodity(state, good, qty)
            const flown = bought.error ? null : fly(bought.state, to)
            if (!flown) continue
            take(sellCommodity(flown.state, good, qty).state, flown.seconds, fly === gate, to, good, qty)
            break
          }
        }
      }
    }
  }
  return best as BestLeg | null
}

/** Buys steps while the reserve and twice the price stay in hand, the hold first. */
export function outfit(state: GameState): GameState {
  let s = state
  for (;;) {
    const part = cargoStep(s.ship) <= engineStep(s.ship) + 10 && cargoStep(s.ship) < 50 ? 'cargo' : 'engine'
    const at = part === 'cargo' ? cargoStep(s.ship) : engineStep(s.ship)
    const cost = at < 50 ? costToStep(part, at + 1) - costToStep(part, at) : 0
    if (!cost || s.credits - cost < RESERVE || s.credits < cost * 2) return s
    const stats = { ...s.stats, upgradesInvested: s.stats.upgradesInvested + cost }
    s = { ...s, stats, credits: s.credits - cost, ship: withStep(s.ship, part, at + 1) }
  }
}

export interface Start {
  /** Engine and hold step to begin at, and the cash with it. */
  step: number
  cash: number
}

export function careerMinutes(
  gates: boolean,
  target = 100_000,
  from?: Start,
  pace = 1,
  /** Running costs, for the careers that carry them: once before the first leg, and after each. */
  costs: { atStart?: (s: GameState) => GameState; afterLeg?: (s: GameState) => GameState } = {},
): { minutes: number; legs: number; gateLegs: number } {
  let state: GameState = { ...createNewGame(), contracts: [] }
  if (from) state = { ...state, credits: from.cash, ship: withStep(withStep(state.ship, 'cargo', from.step), 'engine', from.step) }
  if (costs.atStart) state = costs.atStart(state)
  let seconds = 0, legs = 0, gateLegs = 0
  while (netWorth(state) < target && legs < 1500) {
    const leg = bestLeg(state, gates, pace)
    if (!leg) break
    state = outfit(costs.afterLeg ? costs.afterLeg(leg.state) : leg.state)
    seconds += leg.seconds
    legs++
    if (leg.gate) gateLegs++
  }
  return { minutes: netWorth(state) < target ? Infinity : seconds / 60, legs, gateLegs }
}
