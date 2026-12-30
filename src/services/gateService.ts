import type { GameState } from '../types/game'
import { PLANET_MAP, distanceBetween } from '../data/gameData'
import { activeContracts, isLongHaul } from './contractService'
import { cheapestWayOut, tankOf } from './fuelService'
import { billBeforeLeaving } from './insuranceService'
import { ledgerId, settle } from './ledgerService'
import { arrive, cannotLeave, type TravelResult } from './travelService'

/**
 * Commercial hypergates: a paid shortcut on a few routes. The highway still goes
 * everywhere.
 *
 * A crossing is one write: the toll, the day and the arrival together. The
 * transit on screen only shows what has already happened, so a reload in the
 * middle of it finds the ship docked and charged once.
 */

export interface Gate {
  ends: readonly [string, string]
  /** Credits a crossing, either way. It buys the passage: no propulsion fuel is burned. */
  base: number
}

/**
 * And so much for every bay loaded, contract cargo included. A flat toll made
 * going back and forth with a big hold the quickest money in the game. 75 since goods began to cost
 * more the further they are from where they are made (#183): at 30 a load of medicine through the
 * Telos gate cleared 55 cr a bay in seconds, and a career with gates was a quarter quicker than one without.
 */
export const TOLL_PER_BAY = 75

export const GATES: readonly Gate[] = [
  { ends: ['nextera', 'telos'], base: 150 },
  { ends: ['straton', 'aurelia'], base: 100 },
]

/** Game days a crossing takes, however far apart the ends are. */
export const GATE_DAYS = 1

export const gateBetween = (fromId: string, toId: string): Gate | null =>
  GATES.find(({ ends: [a, b] }) => (a === fromId && b === toId) || (a === toId && b === fromId)) ?? null

export const loadedBays = (state: Pick<GameState, 'cargo'>): number => Object.values(state.cargo).reduce((sum, n) => sum + n, 0)

/** The toll for this ship as it is loaded now. */
export const gateToll = (state: Pick<GameState, 'cargo'>, gate: Gate): number => gate.base + TOLL_PER_BAY * loadedBays(state)

export interface GateQuote {
  /** Names this crossing. Paying asks for it, so an old screen cannot pay for a later one. */
  id: string
  toll: number
  /** What the toll is made of: `base`, and `TOLL_PER_BAY` for each of `bays`. */
  base: number
  bays: number
  arriveDay: number
  /** Cash left after the toll. Below zero is what is missing. */
  left: number
  /** Why it cannot be taken, in words for the player. Null when it can. */
  refusal: string | null
}

export function quoteGate(state: GameState, destId: string): GateQuote | null {
  const gate = gateBetween(state.planetId, destId)
  if (!gate) return null
  const toll = gateToll(state, gate)
  const bays = loadedBays(state)
  const left = state.credits - toll
  // Never sell a crossing that would leave the player with nothing to trade and no way to leave again.
  const wayOut = bays > 0 ? 0 : cheapestWayOut(destId, state.ship, tankOf(state.ship))
  let refusal = cannotLeave(state, destId)
  // A premium paid for time on the road must not be had without spending it.
  if (!refusal && activeContracts(state).some(isLongHaul))
    refusal = 'The long-haul load you carry goes by road. No gate will take it.'
  else if (!refusal && left < 0) refusal = `Not enough credits for the toll (${toll} cr).`
  else if (!refusal && left < wayOut)
    refusal = `That would leave you ${left} cr, with an empty trailer, and leaving ${PLANET_MAP[destId].name} takes ${wayOut} cr of fuel.`
  return {
    // The toll is part of the name, so a screen quoted before the hold changed cannot pay the new one.
    id: `gate@${state.planetId}>${destId}#${state.stats.tripsMade}:${toll}`,
    toll,
    base: gate.base,
    bays,
    arriveDay: state.day + GATE_DAYS,
    left,
    refusal,
  }
}

export interface Crossing extends TravelResult {
  state: GameState
}

export function crossGate(shown: GameState, destId: string, quoteId: string): Crossing {
  // A premium still owed is asked for before the toll: nobody leaves on cover that is not paid for.
  const state = billBeforeLeaving(shown)
  const quote = quoteGate(state, destId)
  if (!quote || quote.id !== quoteId) return { state: shown, error: 'That gate quote is out of date.' }
  if (quote.refusal) return { state: shown, error: quote.refusal }
  const from = PLANET_MAP[state.planetId]
  const to = PLANET_MAP[destId]
  const paid = settle(
    state,
    { id: ledgerId.purchase(quote.id, from.id, 'toll', 1), kind: 'travel', amount: -quote.toll, text: `Hypergate to ${to.name}`, tripId: quote.id },
    (s) => arrive({ ...s, stats: { ...s.stats, tripsMade: s.stats.tripsMade + 1 } }, destId, GATE_DAYS),
  )
  if (!paid.applied) return { state: shown, error: paid.error ?? 'That crossing is already paid.' }
  return {
    state: paid.state,
    toId: to.id,
    fromName: from.name,
    toName: to.name,
    distanceLy: distanceBetween(from, to),
    fuelCost: 0,
    toll: quote.toll,
    days: GATE_DAYS,
    arriveDay: paid.state.day,
  }
}
