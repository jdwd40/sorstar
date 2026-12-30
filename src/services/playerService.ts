import type { GameState, ShipUpgradeType } from '../types/game'
import { NAV_UPGRADES } from '../data/gameData'
import { trailerOf } from '../data/rigs'
import { lenderHold } from './hardshipService'
import {
  MAX_STEP,
  holdCapacity,
  cargoStep,
  costBetweenSteps,
  engineSpecAt,
  engineStep,
  nextAnchor,
  nextStep,
  withStep,
  type EngineSpec,
  type SteppedPart,
} from './shipService'

export interface UpgradeResult {
  state: GameState
  error?: string
  applied?: boolean
  /** e.g. "Cargo Hold Lv1". */
  upgradeName?: string
  /**
   * What the upgrade actually changed, e.g. "20 units (+8)".
   *
   * Kept separate from the name because the two are different claims. An
   * upgrade that grew the hold from 12 to 20 added 8 units and now *holds* 20;
   * reporting the total as the addition told the player they had gained 20 when
   * they had gained 8, and made every later tier look like a windfall too.
   */
  upgradeDetail?: string
}

export function nextUpgradeCost(state: GameState, type: ShipUpgradeType): number {
  switch (type) {
    // A tier is ten steps. What is left of it costs what is left to pay.
    case 'cargo': {
      const from = cargoStep(state.ship)
      return costBetweenSteps('cargo', from, nextAnchor(from))
    }
    case 'engine': {
      const from = engineStep(state.ship)
      return costBetweenSteps('engine', from, nextAnchor(from))
    }
    case 'nav': {
      const next = NAV_UPGRADES.find((t) => t.level === state.ship.navLevel + 1)
      return next ? next.cost : 0
    }
  }
}

export function isMaxUpgrade(state: GameState, type: ShipUpgradeType): boolean {
  switch (type) {
    case 'cargo':
      return cargoStep(state.ship) >= MAX_STEP
    case 'engine':
      return engineStep(state.ship) >= MAX_STEP
    case 'nav':
      return state.ship.navLevel >= NAV_UPGRADES[NAV_UPGRADES.length - 1].level
  }
}

export interface StepOffer {
  part: SteppedPart
  /** Steps now, and after buying. Equal when there is nothing left to buy. */
  from: number
  to: number
  cost: number
  /** What the engine does, or how many bays the hold has, before and after. */
  engine?: { now: EngineSpec; next: EngineSpec }
  bays?: { now: number; next: number }
  /** Why it cannot be bought, in words for the player. Null when it can. */
  refusal: string | null
}

/** The next small improvement to a part, on the expansion's rules. */
export function stepOffer(state: GameState, part: SteppedPart): StepOffer {
  const from = part === 'engine' ? engineStep(state.ship) : cargoStep(state.ship)
  const to = nextStep(part, from, trailerOf(state.ship).hold)
  const cost = costBetweenSteps(part, from, to)
  let refusal: string | null = null
  if (from >= MAX_STEP) refusal = 'Already fully upgraded.'
  else if (lenderHold(state)) refusal = lenderHold(state)
  else if (state.credits < cost) refusal = `Not enough credits (${cost} cr required).`
  return {
    part,
    from,
    to,
    cost,
    ...(part === 'engine'
      ? { engine: { now: engineSpecAt(from), next: engineSpecAt(to) } }
      : { bays: { now: holdCapacity(state.ship), next: holdCapacity(withStep(state.ship, 'cargo', to)) } }),
    refusal,
  }
}

/** Buys the step the player was shown. `to` names it, so a second tap on the same button buys nothing more. */
export function buyStep(state: GameState, part: SteppedPart, to: number): UpgradeResult {
  const offer = stepOffer(state, part)
  if (offer.refusal) return { state, error: offer.refusal }
  if (offer.to !== to) return { state, error: 'That upgrade is no longer on offer.' }
  return {
    state: {
      ...state,
      credits: state.credits - offer.cost,
      ship: withStep(state.ship, part, to),
      stats: { ...state.stats, upgradesInvested: state.stats.upgradesInvested + offer.cost },
    },
    applied: true,
    upgradeName: `${part === 'engine' ? 'Warp Engine' : 'Cargo Hold'} step ${to}`,
    upgradeDetail: offer.engine
      ? `${offer.engine.next.fuelPerLy} cr/ly (was ${offer.engine.now.fuelPerLy}), top speed ${offer.engine.next.topSpeed} m/s`
      : `${offer.bays!.next} units (+${offer.bays!.next - offer.bays!.now})`,
  }
}

export function buyUpgrade(state: GameState, type: ShipUpgradeType): UpgradeResult {
  if (isMaxUpgrade(state, type)) {
    return { state, error: 'Already fully upgraded.' }
  }
  const cost = nextUpgradeCost(state, type)
  if (cost <= 0) return { state, error: 'No further upgrades available.' }
  const held = lenderHold(state)
  if (held) return { state, error: held }
  if (state.credits < cost) {
    return { state, error: `Not enough credits (${cost} cr required).` }
  }

  let ship = state.ship
  let upgradeName = ''
  let upgradeDetail = ''
  switch (type) {
    case 'cargo': {
      ship = withStep(ship, 'cargo', nextAnchor(cargoStep(ship)))
      const before = holdCapacity(state.ship)
      const after = holdCapacity(ship)
      upgradeName = `Cargo Hold Lv${ship.cargoLevel}`
      // New total first, then what it gained. `(+${after})` read as "you just
      // got 20 units" for a tier that only adds 8.
      upgradeDetail = `${after} units (+${after - before})`
      break
    }
    case 'engine': {
      const from = engineStep(ship)
      ship = withStep(ship, 'engine', nextAnchor(engineStep(ship)))
      upgradeName = `Warp Engine Lv${ship.engineLevel}`
      // Fuel only ever falls, so state the tier it came down from rather than
      // leaving the player to work it out from the Ship tab.
      upgradeDetail = `${engineSpecAt(engineStep(ship)).fuelPerLy} cr/ly (was ${engineSpecAt(from).fuelPerLy})`
      break
    }
    case 'nav':
      ship = { ...ship, navLevel: ship.navLevel + 1 }
      upgradeName = `Navigation Array Lv${ship.navLevel}`
      upgradeDetail = 'market intel online'
      break
  }

  return {
    state: {
      ...state,
      credits: state.credits - cost,
      ship,
      stats: {
        ...state.stats,
        upgradesInvested: state.stats.upgradesInvested + cost,
      },
    },
    applied: true,
    upgradeName,
    upgradeDetail,
  }
}

/**
 * One sentence for the log and the toast, so the two cannot drift.
 *
 * These had each grown their own inline ternary over `upgradeName`, which is
 * how the cargo tier ended up saying "20 units installed" in one place and
 * "(+20 units)" in the other.
 */
export function describeUpgrade(result: UpgradeResult): string {
  if (!result.upgradeName) return 'Ship upgraded.'
  return result.upgradeDetail
    ? `Installed ${result.upgradeName} — ${result.upgradeDetail}.`
    : `Installed ${result.upgradeName}.`
}