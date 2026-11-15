import type { CommodityId, GameState, LogEntry } from '../types/game'
import { COMMODITIES } from '../data/gameData'
import {
  HULL_REPAIR_RATE,
  cargoCapacityAtLevel,
  playerEvasion,
  shipMaxHull,
  weaponDamageAtLevel,
} from '../data/gameData'
import { cargoValueAtPlanet } from './gameService'

/** Credits per point of hull during a battle (no medicine on board). */
export const REPAIR_CREDIT_COST = 15
export const REPAIR_CREDIT_HULL = 15
/** Hull restored by a single unit of medicine during combat. */
export const REPAIR_MEDICINE_HULL = 25

export const PLAYER_HIT_CHANCE = 0.85
export const ENEMY_EVASION = 0.05

const ENEMY_NAMES = ['Raider', 'Pirate Corvette', 'Smuggler Ambusher', 'Syndicate Enforcer']

const LOOT_POOL: { id: CommodityId; name: string; basePrice: number; weight: number }[] = [
  { id: 'metals', name: 'metals', basePrice: 30, weight: 30 },
  { id: 'electronics', name: 'electronics', basePrice: 60, weight: 25 },
  { id: 'medicine', name: 'medicine', basePrice: 80, weight: 20 },
  { id: 'fuel', name: 'fuel', basePrice: 20, weight: 15 },
  { id: 'crystals', name: 'crystals', basePrice: 260, weight: 10 },
]

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n))

export interface Enemy {
  name: string
  maxHull: number
  damage: number
  evasion: number
}

export interface Encounter {
  name: string
  threat: number
  enemy: Enemy
}

export type CombatAction = 'fire' | 'brace' | 'repair' | 'boost'

export interface Battle {
  encounter: Encounter
  playerHull: number
  playerMaxHull: number
  playerDamage: number
  playerEvasion: number
  enemyHull: number
  braceActive: boolean
  playerFled: boolean
  playerKilled: boolean
  creditsSpent: number
  medicineSpent: number
  log: LogEntry[]
  over: boolean
}

export type CombatOutcome = 'won' | 'lost' | 'fled'

export interface RepairCtx {
  credits: number
  medicine: number
  cargoUsed: number
  cargoCapacity: number
}

/** Current hull needed to return the ship to max. */
export function hullRepairCost(state: { ship: { hull: number; cargoLevel: number; weaponLevel: number } }): number {
  const max = shipMaxHull(state.ship.cargoLevel, state.ship.weaponLevel)
  return Math.max(0, max - state.ship.hull) * HULL_REPAIR_RATE
}

export function cargoUsed(state: GameState): number {
  return COMMODITIES.reduce((sum, { id }) => sum + (state.cargo[id] ?? 0), 0)
}

export function buildEnemy(threat: number, carriedValue: number, rng = Math.random): Enemy {
  const cargoBoost = Math.min(25, Math.floor(carriedValue / 20000) * 10)
  const maxHull = 25 + 10 * threat + cargoBoost
  const name = ENEMY_NAMES[Math.floor(rng() * ENEMY_NAMES.length)] ?? 'Raider'
  return {
    name,
    maxHull,
    damage: Math.max(6, Math.round(5 + threat * 1.5)),
    evasion: ENEMY_EVASION,
  }
}

/** Chance of running into trouble on a route of a given length. */
export function encounterChance(game: GameState, distanceLy: number): number {
  const carried = cargoValueAtPlanet(game)
  const cargoFactor = Math.min(0.3, carried / 20000)
  const navLevel = game.ship.navLevel ?? 0
  return clamp(0.06 + 0.012 * distanceLy + cargoFactor - navLevel * 0.15, 0.02, 0.55)
}

export function rollEncounter(
  game: GameState,
  distanceLy: number,
  rng = Math.random,
): Encounter | null {
  if (rng() > encounterChance(game, distanceLy)) return null
  const threat = Math.max(1, Math.round(distanceLy))
  const carried = cargoValueAtPlanet(game)
  const enemy = buildEnemy(threat, carried, rng)
  return { name: enemy.name, threat, enemy }
}

export function createBattle(game: GameState, encounter: Encounter): Battle {
  const weaponLevel = game.ship.weaponLevel ?? 0
  const maxHull = shipMaxHull(game.ship.cargoLevel ?? 0, weaponLevel)
  return {
    encounter,
    playerHull: clamp(game.ship.hull ?? maxHull, 1, maxHull),
    playerMaxHull: maxHull,
    playerDamage: weaponDamageAtLevel(weaponLevel),
    playerEvasion: playerEvasion(game.ship.engineLevel ?? 0),
    enemyHull: encounter.enemy.maxHull,
    braceActive: false,
    playerFled: false,
    playerKilled: false,
    creditsSpent: 0,
    medicineSpent: 0,
    log: [],
    over: false,
  }
}

export function battleOutcome(battle: Battle): CombatOutcome {
  if (battle.playerKilled) return 'lost'
  if (battle.playerFled) return 'fled'
  return 'won'
}

function pushLog(battle: Battle, icon: string, text: string): Battle {
  const entry: LogEntry = { day: 0, icon, text }
  const log = [entry, ...battle.log].slice(0, 40)
  return { ...battle, log }
}

function playerSurvives(battle: Battle, rawDamage: number): Battle {
  const dmg = Math.max(0, Math.round(rawDamage))
  const shield = battle.braceActive ? Math.floor(dmg / 2) : dmg
  let next = { ...battle, playerHull: Math.max(0, battle.playerHull - shield) }
  if (battle.braceActive) {
    next = pushLog(next, '🛡️', `You absorb ${shield} damage behind your deflectors.`)
  } else {
    next = pushLog(next, '💢', `They hit you for ${shield} damage.`)
  }
  if (next.playerHull <= 0) {
    next = pushLog(next, '☠️', 'Your ship is destroyed.')
    return { ...next, playerKilled: true, over: true }
  }
  return next
}

function enemyTurn(battle: Battle, rng: () => number): Battle {
  const hitChance = clamp(0.9 - battle.playerEvasion / 100, 0.15, 0.9) * (1 - battle.encounter.enemy.evasion)
  if (rng() < hitChance) {
    return playerSurvives(battle, battle.encounter.enemy.damage)
  }
  return pushLog(battle, '🏃', 'Their shots miss you.')
}

/**
 * Advance the battle by one player action followed by the enemy response.
 * Consumers hand over the current affordances via `ctx` so repair and escape
 * checks stay accurate while credits/medicine are spent.
 */
export function stepCombat(
  battle: Battle,
  action: CombatAction,
  ctx: RepairCtx,
  rng = Math.random,
): Battle {
  if (battle.over) return battle
  let next: Battle = { ...battle, braceActive: false, log: [...battle.log] }

  if (action === 'fire') {
    if (rng() < PLAYER_HIT_CHANCE * (1 - next.encounter.enemy.evasion)) {
      const dmg = Math.min(next.enemyHull, next.playerDamage)
      next = { ...next, enemyHull: next.enemyHull - dmg }
      next = pushLog(next, '💥', `Your cannons hit the ${next.encounter.name} for ${dmg} damage.`)
      if (next.enemyHull <= 0) {
        return { ...next, over: true }
      }
    } else {
      next = pushLog(next, '🎯', 'Your shots miss the enemy.')
    }
  } else if (action === 'brace') {
    next = { ...next, braceActive: true }
    next = pushLog(next, '🛡️', 'You brace for impact, halving incoming damage.')
  } else if (action === 'repair') {
    const missing = next.playerMaxHull - next.playerHull
    if (missing <= 0) {
      next = pushLog(next, '✅', 'Your hull is already intact.')
    } else if (ctx.medicine >= 1) {
      const heal = Math.min(missing, REPAIR_MEDICINE_HULL)
      next = { ...next, playerHull: next.playerHull + heal, medicineSpent: next.medicineSpent + 1 }
      next = pushLog(next, '💊', `You apply a medkit, restoring ${heal} hull.`)
    } else if (ctx.credits >= REPAIR_CREDIT_COST) {
      const heal = Math.min(missing, REPAIR_CREDIT_HULL)
      next = { ...next, playerHull: next.playerHull + heal, creditsSpent: next.creditsSpent + REPAIR_CREDIT_COST }
      next = pushLog(next, '🩹', `Field repair patched ${heal} hull for ${REPAIR_CREDIT_COST} cr.`)
    } else {
      next = pushLog(next, '🚫', 'No supplies or credits for repairs.')
    }
  } else if (action === 'boost') {
    const encumbrance = ctx.cargoCapacity > 0 ? clamp(ctx.cargoUsed / ctx.cargoCapacity, 0, 1) : 0
    const fleeChance = clamp(0.6 + next.playerEvasion * 0.005 - encumbrance * 0.15, 0.05, 0.9)
    if (rng() < fleeChance) {
      next = pushLog(next, '🛸', `You boost away from the ${next.encounter.name}.`)
      return { ...next, playerFled: true, over: true }
    }
    next = pushLog(next, '😰', 'They match your speed and force a dogfight!')
  }

  if (next.over) return next
  return enemyTurn(next, rng)
}

export interface CombatResult {
  outcome: CombatOutcome
  /** Net credits change from rewards, defeat penalties and repair purchases. */
  creditsDelta: number
  /** Commodities boarded into free hold space. */
  loot: Partial<Record<CommodityId, number>>
}

function pickLoot(rng: () => number) {
  const total = LOOT_POOL.reduce((s, e) => s + e.weight, 0)
  let roll = rng() * total
  for (const entry of LOOT_POOL) {
    roll -= entry.weight
    if (roll <= 0) return entry
  }
  return LOOT_POOL[0] ?? { id: 'metals' as CommodityId, name: 'metals', basePrice: 30, weight: 30 }
}

function cargoFree(state: GameState): number {
  return cargoCapacityAtLevel(state.ship.cargoLevel) - cargoUsed(state)
}

/**
 * Apply the battle outcome to a game state. Mutates a copy and returns the
 * resulting state plus human-readable log lines for the journal.
 */
export function applyCombatOutcome(
  state: GameState,
  battle: Battle,
  rng = Math.random,
): { state: GameState; result: CombatResult; logs: LogEntry[] } {
  const outcome = battleOutcome(battle)
  let s: GameState = { ...state }
  const logs: LogEntry[] = []
  const maxHull = shipMaxHull(s.ship.cargoLevel, s.ship.weaponLevel)
  const loot: Partial<Record<CommodityId, number>> = {}
  let creditsDelta = -battle.creditsSpent
  const day = s.day

  if (outcome === 'won') {
    const reward = 10 + 16 * battle.encounter.threat
    creditsDelta += reward
    s = { ...s, credits: s.credits + reward }
    const count = 1 + Math.floor(battle.encounter.threat / 3)
    for (let i = 0; i < count; i++) {
      const entry = pickLoot(rng)
      const free = cargoFree(s)
      if (free <= 0) {
        const gained = entry.basePrice
        creditsDelta += gained
        s = { ...s, credits: s.credits + gained }
        logs.push({ icon: '🏪', text: `No hold space - sold ${entry.name} for ${gained} cr.`, day })
        continue
      }
      const qty = 1
      const prev = s.costBasis[entry.id] ?? 0
      const total = (s.cargo[entry.id] ?? 0) + qty
      s = {
        ...s,
        cargo: { ...s.cargo, [entry.id]: total },
        costBasis: { ...s.costBasis, [entry.id]: prev * (total - qty) / total },
      }
      loot[entry.id] = (loot[entry.id] ?? 0) + qty
      logs.push({ icon: '📦', text: `Boarded ${qty} ${entry.name} from the wreck.`, day })
    }
    s = {
      ...s,
      ship: { ...s.ship, hull: Math.min(maxHull, Math.max(1, battle.playerHull)) },
      stats: { ...s.stats, battlesWon: s.stats.battlesWon + 1 },
    }
    logs.push({ icon: '🏆', text: `You destroyed the ${battle.encounter.name}!`, day })
  } else if (outcome === 'lost') {
    const penalty = Math.round(s.credits * 0.35)
    creditsDelta -= penalty
    const nextCargo = { ...s.cargo }
    for (const { id } of COMMODITIES) {
      nextCargo[id] = Math.floor((nextCargo[id] ?? 0) * 0.6)
    }
    s = {
      ...s,
      credits: Math.max(0, s.credits - penalty),
      cargo: nextCargo,
      ship: { ...s.ship, hull: Math.max(1, Math.floor(maxHull * 0.25)) },
      stats: { ...s.stats, battlesLost: s.stats.battlesLost + 1 },
    }
    logs.push({
      icon: '☠️',
      text: `The ${battle.encounter.name} crippled your ship and seized ${penalty} cr and cargo.`,
      day,
    })
  } else {
    s = {
      ...s,
      ship: { ...s.ship, hull: Math.min(maxHull, Math.max(1, battle.playerHull)) },
    }
    logs.push({ icon: '🏳️', text: `You escaped the ${battle.encounter.name} and limped on.`, day })
  }

  if (battle.creditsSpent > 0) {
    s = {
      ...s,
      credits: Math.max(0, s.credits - battle.creditsSpent),
      stats: { ...s.stats, repairsCost: s.stats.repairsCost + battle.creditsSpent },
    }
  }
  if (battle.medicineSpent > 0) {
    s = { ...s, cargo: { ...s.cargo, medicine: Math.max(0, (s.cargo.medicine ?? 0) - battle.medicineSpent) } }
  }

  return { state: s, result: { outcome, creditsDelta, loot }, logs }
}

/** Repair the ship at a station dock. Returns null when not needed or unaffordable. */
export function repairAtDock(state: GameState): GameState | null {
  const missing = shipMaxHull(state.ship.cargoLevel, state.ship.weaponLevel) - state.ship.hull
  if (missing <= 0) return null
  const cost = missing * HULL_REPAIR_RATE
  if (cost > state.credits) return null
  return {
    ...state,
    credits: state.credits - cost,
    ship: { ...state.ship, hull: state.ship.hull + missing },
    stats: { ...state.stats, repairsCost: state.stats.repairsCost + cost },
  }
}