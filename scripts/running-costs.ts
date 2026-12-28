/**
 * What crashes, insurance and engine upkeep cost under the expansion (#58).
 * Run alone to print the tables: `npx tsx scripts/running-costs.ts`.
 */
import { pathToFileURL } from 'node:url'
import { createNewGame } from '../src/services/gameService'
import { INSURERS, buyPolicy, claimFor, emptyInsurance, quote } from '../src/services/insuranceService'
import {
  REPAIR_BASE, REPAIR_MOST, REPAIR_SHARE, THIRD_PARTY_BASE, THIRD_PARTY_MOST, TOW_BASE, TOW_PER_LY,
} from '../src/services/recoveryService'
import { repairCost } from '../src/services/engineConditionService'
import { withStep } from '../src/services/shipService'
import type { GameState } from '../src/types/game'
import type { IncidentStatement } from '../src/types/incident'
import { careerMinutes } from './career'

/** A light knock and a hard one, on the scale of 0 to 1 a collision is measured on. */
const LIGHT = 0.2
const HARD = 0.6
/** Towed this far. */
const LY = 3

const statement = (energy: number, invested: number): IncidentStatement => ({
  recovery: TOW_BASE + TOW_PER_LY * LY,
  ownRepairs: Math.round(REPAIR_BASE + (REPAIR_MOST + REPAIR_SHARE * invested) * energy),
  thirdParty: Math.round(THIRD_PARTY_BASE + THIRD_PARTY_MOST * energy),
  cargoLoss: 0,
  cargoUnits: {},
  fines: 0,
  port: 'eden',
  day: 1,
})

const pilot = (step: number): GameState => {
  const base = { ...createNewGame(), credits: 100_000 }
  return step ? { ...base, ship: withStep(withStep(base.ship, 'cargo', step), 'engine', step), stats: { ...base.stats, upgradesInvested: 20_000 } } : base
}

/** What the pilot pays of an at-fault bill, cargo aside, with this cover or none. */
export function billFor(step: number, energy: number, insurer: string | null): { premium: number; pays: number } {
  let state = pilot(step)
  let premium = 0
  if (insurer) {
    const offer = quote(state, insurer, 'comprehensive', false)!
    premium = offer.premium
    state = buyPolicy(state, offer, 'chill').state
  }
  const policyId = state.insurance?.policies.at(-1)?.id ?? null
  const claim = claimFor(
    { insurance: state.insurance ?? emptyInsurance(), ship: state.ship },
    { id: 'sample', day: state.day, fault: 'player', policyId },
    statement(energy, state.stats.upgradesInvested),
  )
  return { premium, pays: claim.remaining }
}

/** Legs between crashes for the careless career. The autopilot never crashes. */
const CRASH_EVERY = 20
/** Cash the careless pilot keeps back to trade with while owing. */
const KEPT = 500

export function runningCareers(target = 100_000) {
  const insure = (state: GameState) => buyPolicy(state, quote(state, 'beacon', 'comprehensive', false)!, 'chill').state
  let legs = 0, owed = 0
  // What cannot be spared is owed and paid off later, as the game does with a bill it cannot take.
  const crash = (state: GameState): GameState => {
    if (++legs % CRASH_EVERY === 0) {
      const s = statement(HARD, state.stats.upgradesInvested)
      owed += s.recovery + s.ownRepairs + s.thirdParty
    }
    const paid = Math.min(owed, Math.max(0, state.credits - KEPT))
    owed -= paid
    return paid ? { ...state, credits: state.credits - paid } : state
  }
  const service = (state: GameState): GameState => ({ ...state, credits: Math.max(0, state.credits - repairCost(0)) })
  return [
    ['calm autopilot, no costs', careerMinutes(false, target)],
    ['calm, comprehensive cover kept up', careerMinutes(false, target, undefined, 1, { atStart: insure })],
    ['manual at 300 m/s, no costs', careerMinutes(false, target, undefined, 1.25)],
    ['manual at 300 m/s, worn out and serviced every leg', careerMinutes(false, target, undefined, 1.25, { afterLeg: service })],
    [`manual, uninsured, a hard at-fault crash every ${CRASH_EVERY} legs`, careerMinutes(false, target, undefined, 1.25, { afterLeg: crash })],
  ] as const
}

export function verifyRunningCosts(check: (cond: boolean, label: string) => void): void {
  const bare = billFor(0, HARD, null).pays
  const covered = billFor(0, HARD, 'aegis').pays
  check(covered < bare, `costs: cover cuts a hard crash from ${bare} to ${covered} cr`)
  check(repairCost(0) <= 25, `costs: a full engine service is small change (${repairCost(0)} cr)`)
  for (const [name, c] of runningCareers(5_000)) check(Number.isFinite(c.minutes), `costs: ${name} still gets going`)
}

function print(): void {
  console.log('| Ship | Cover | Premium, 30 days | Light crash, you pay | Hard crash, you pay |\n| --- | --- | ---: | ---: | ---: |')
  for (const step of [0, 25])
    for (const id of [null, ...INSURERS.map((i) => i.id)]) {
      const light = billFor(step, LIGHT, id)
      console.log(`| step ${step} | ${id ?? 'none'} | ${light.premium} | ${light.pays} | ${billFor(step, HARD, id).pays} |`)
    }
  console.log('\n| Career to 100,000 cr | Flying min | Legs |\n| --- | ---: | ---: |')
  for (const [name, c] of runningCareers()) console.log(`| ${name} | ${c.minutes.toFixed(0)} | ${c.legs} |`)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  print()
  verifyRunningCosts((ok, label) => console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}`))
}
