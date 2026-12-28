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
import { arrive } from '../src/services/travelService'
import type { GameState } from '../src/types/game'

/** A crossing on screen, counted as flying time. */
const GATE_SECONDS = 5.5
/** Kept in hand when buying upgrades. */
const RESERVE = 500

type Flight = { state: GameState; seconds: number } | null

function highway(state: GameState, to: string): Flight {
  const plan = tripPlan(state, to, 'enough')
  if (plan.refusal) return null
  const distance = distanceBetween(PLANET_MAP[state.planetId], PLANET_MAP[to])
  const paid = { ...state, credits: state.credits - plan.total, ship: withTank(state.ship, plan.arrival) }
  return { state: arrive(paid, to, distance), seconds: scheduledSeconds(distance) }
}

function gate(state: GameState, to: string): Flight {
  const quote = quoteGate(state, to)
  if (!quote || quote.refusal) return null
  return { state: crossGate(state, to, quote.id).state, seconds: GATE_SECONDS }
}

function bestLeg(state: GameState, gates: boolean) {
  let best: { state: GameState; seconds: number; rate: number; gate: boolean } | null = null
  const take = (end: GameState, seconds: number, byGate: boolean) => {
    const rate = (end.credits - state.credits) / seconds
    if (!best || rate > best.rate) best = { state: end, seconds, rate, gate: byGate }
  }
  for (const { id: to } of PLANETS) {
    if (to === state.planetId) continue
    for (const fly of gates ? [highway, gate] : [highway]) {
      const empty = fly(state, to)
      if (empty) take(empty.state, empty.seconds, fly === gate)
      for (const { id: good } of COMMODITIES) {
        const listing = state.markets[state.planetId][good]
        if (state.markets[to][good].price <= listing.price) continue
        const most = Math.min(holdCapacity(state.ship), listing.stock, Math.floor(state.credits / listing.price))
        // Half a load too: order impact can make a full hold the worse trade.
        for (let qty of [most, Math.floor(most / 2)]) {
          for (; qty > 0; qty--) {
            const bought = buyCommodity(state, good, qty)
            const flown = bought.error ? null : fly(bought.state, to)
            if (!flown) continue
            take(sellCommodity(flown.state, good, qty).state, flown.seconds, fly === gate)
            break
          }
        }
      }
    }
  }
  return best as { state: GameState; seconds: number; rate: number; gate: boolean } | null
}

function outfit(state: GameState): GameState {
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
): { minutes: number; legs: number; gateLegs: number } {
  let state: GameState = { ...createNewGame(), contracts: [] }
  if (from) state = { ...state, credits: from.cash, ship: withStep(withStep(state.ship, 'cargo', from.step), 'engine', from.step) }
  let seconds = 0, legs = 0, gateLegs = 0
  while (netWorth(state) < target && legs < 1500) {
    const leg = bestLeg(state, gates)
    if (!leg) break
    state = outfit(leg.state)
    seconds += leg.seconds
    legs++
    if (leg.gate) gateLegs++
  }
  return { minutes: netWorth(state) < target ? Infinity : seconds / 60, legs, gateLegs }
}
