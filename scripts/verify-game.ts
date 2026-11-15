/**
 * Manual game-logic verification script.
 * Run with: npx tsx scripts/verify-game.ts
 */
import { createNewGame, netWorth } from '../src/services/gameService'
import { buyCommodity, sellCommodity } from '../src/services/marketService'
import { travel } from '../src/services/travelService'
import { buyUpgrade } from '../src/services/playerService'
import type { CommodityId } from '../src/types/game'
import { PLANETS, shipMaxHull } from '../src/data/gameData'
import {
  applyCombatOutcome,
  battleOutcome,
  buildEnemy,
  createBattle,
  encounterChance,
  rollEncounter,
  stepCombat,
} from '../src/services/combatService'
import { migrate } from '../src/services/migrate'

let failures = 0
const check = (cond: boolean, label: string) => {
  console.log(`${cond ? 'PASS' : 'FAIL'} - ${label}`)
  if (!cond) failures++
}

// 1. every planet has a priced market
const commoditiesToTest = ['food', 'metals', 'electronics', 'medicine', 'luxury', 'crystals']
for (const planet of PLANETS) {
  const state = createNewGame()
  state.planetId = planet.id
  let cheapest: { id: string; price: number } | null = null
  for (const c of commoditiesToTest) {
    const price = state.markets[planet.id]?.[c]?.price ?? 0
    if (cheapest === null || price < cheapest.price) cheapest = { id: c, price }
  }
  check(cheapest !== null && cheapest.price > 0, `planet ${planet.name} has priced market`)
}

// 2. realistic runs produce profit after fuel
const trial = (
  originId: string,
  destId: string,
  commodityId: CommodityId,
  qty: number,
): { profit?: number; error?: string } => {
  let s = createNewGame()
  s.planetId = originId
  const buyRes = buyCommodity(s, commodityId, qty)
  if (buyRes.error) return { error: buyRes.error }
  s = buyRes.state
  const before = s.credits
  const t = travel(s, destId)
  if (t.error) return { error: t.error }
  s = t.state
  const sellRes = sellCommodity(s, commodityId, qty)
  if (sellRes.error) return { error: sellRes.error }
  s = sellRes.state
  return { profit: s.credits - before }
}

const RUNS: [string, string, CommodityId, number][] = [
  ['eden', 'drax', 'food', 10],
  ['nextera', 'drax', 'electronics', 4],
  ['ironreach', 'nextera', 'metals', 8],
  ['aurelia', 'drax', 'luxury', 4],
]

for (const [id, where, good, qty] of RUNS) {
  const r = trial(id, where, good, qty)
  console.log(`${good} ${id}->${where}:`, r.profit !== undefined ? `${r.profit} cr profit` : r.error)
  check(r.profit !== undefined && r.profit > 0, `${good} run profitable`)
}

// 3. constraints
const s = createNewGame()
let buyRes = buyCommodity(s, 'food', 999)
check(buyRes.error !== undefined, 'cannot buy more than credits afford')
buyRes = buyCommodity(s, 'water', 9999)
check(buyRes.error !== undefined, 'cannot exceed cargo space')
let s2 = createNewGame()
s2 = buyCommodity(s2, 'food', 12).state
const sellRes = sellCommodity(s2, 'food', 13)
check(sellRes.error !== undefined, 'cannot sell more than owned')

// 4. stock & price react to trading
let s3 = createNewGame()
const stockBefore = s3.markets.eden.food.stock
const priceBefore = s3.markets.eden.food.price
s3 = buyCommodity(s3, 'food', 5).state
check(s3.markets.eden.food.stock === stockBefore - 5, 'stock decreases after buy')
check(s3.markets.eden.food.price >= priceBefore, 'price rises (or equal) when buying')

// 5. upgrade chain caps
let s4 = createNewGame()
s4.credits = 999999
for (let i = 0; i < 7; i++) {
  const u = buyUpgrade(s4, 'cargo')
  if (!u.applied) break
  s4 = u.state
}
check(s4.ship.cargoLevel === 5, 'cargo max level reached')
const uMax = buyUpgrade(s4, 'cargo')
check(uMax.error === 'Already fully upgraded.', 'cannot upgrade beyond max')

// 6. net worth grows on a profitable round trip
let s5 = createNewGame()
const nw0 = netWorth(s5)
s5 = buyCommodity(s5, 'food', 10).state
s5 = travel(s5, 'drax').state
s5 = sellCommodity(s5, 'food', 10).state
const nw1 = netWorth(s5)
check(nw1 > nw0, 'net worth grows after profitable round trip')

// 7. encounter rolls depend on distance, cargo and navigation
const c7 = createNewGame()
check(rollEncounter(c7, 5, () => 2) === null, 'no encounter when luck is good')
const enc = rollEncounter(c7, 5, () => 0.01)
check(enc !== null, 'encounter rolled when luck is bad')
check(enc !== null && enc.threat === 5, 'threat rounds to route distance')
const lightCargo = { ...c7, cargo: { ...c7.cargo, crystals: 0 } }
const poorNav = { ...c7, ship: { ...c7.ship, navLevel: 0 } }
const goodNav = { ...c7, ship: { ...c7.ship, navLevel: 1 } }
check(encounterChance(lightCargo, 40) <= 0.55, 'encounter chance capped at 0.55')
check(encounterChance(goodNav, 30) < encounterChance(poorNav, 30), 'navigation array lowers encounter chance')
check(encounterChance(poorNav, 1) >= 0.02, 'encounter chance floored at 0.02')

// 8. battle resolves as a win when the player keeps firing
const s8 = createNewGame()
s8.credits = 100000
const enemy = buildEnemy(2, 0, () => 0) // threat 2 → 45 hull, 8 dmg
const b0 = createBattle(s8, { name: enemy.name, threat: 2, enemy })
let b8 = b0
for (let i = 0; i < 20 && !b8.over; i++) {
  b8 = stepCombat(b8, 'fire', { credits: s8.credits, medicine: 0, cargoUsed: 0, cargoCapacity: 12 }, () => 0)
}
check(battleOutcome(b8) === 'won', 'constant fire destroys the enemy')
const wonRes = applyCombatOutcome(s8, b8, () => 0)
check(wonRes.state.stats.battlesWon === 1, 'battles won increments on victory')
check(wonRes.state.credits > s8.credits, 'victory pays credits')
check(wonRes.result.loot.metals === 1, 'victory boards loot (metals) into the hold')
check(wonRes.state.ship.hull > 0, 'surviving ship keeps armor after victory')

// 9. fleeing and defeat bookkeeping
const s9 = createNewGame()
const fEnemy = buildEnemy(2, 0, () => 0)
let b9 = createBattle(s9, { name: fEnemy.name, threat: 2, enemy: fEnemy })
b9 = stepCombat(b9, 'boost', { credits: s9.credits, medicine: 0, cargoUsed: 0, cargoCapacity: 12 }, () => 0)
check(battleOutcome(b9) === 'fled', 'boost escapes the fight')
const fledRes = applyCombatOutcome(s9, b9, () => 0)
check(fledRes.state.ship.hull <= s9.ship.hull, 'fleeing may cost hull but no cargo')

const s10 = createNewGame()
s10.credits = 1000
s10.cargo.food = 10
const lostBattle = { ...b9, playerKilled: true, over: true, playerHull: 0 }
const decRes = applyCombatOutcome(s10, lostBattle, () => 0)
check(decRes.state.stats.battlesLost === 1, 'battles lost increments on defeat')
check(decRes.state.credits < 1000, 'defeat costs credits')
check(decRes.state.cargo.food === 6, 'defeat seizes 40% of the hold')
check(decRes.state.ship.hull === Math.max(1, Math.floor(shipMaxHull(0, 0) * 0.25)), 'defeat leaves a limping hull')

// 10. repair during battle and at dock
const s11 = createNewGame()
let b11 = createBattle(s11, { name: 'Raider', threat: 2, enemy: buildEnemy(2, 0, () => 0) })
b11 = { ...b11, playerHull: 10 }
b11 = stepCombat(b11, 'repair', { credits: s11.credits, medicine: 1, cargoUsed: 0, cargoCapacity: 12 }, () => 0)
check(b11.playerHull === 27, 'medkit heals 25 hull (then takes an 8 dmg counter-hit)')
check(b11.medicineSpent === 1, 'battle repair consumes one medkit')
const s12 = createNewGame()
s12.credits = 500
s12.ship = { ...s12.ship, hull: 50 }
const repaired = migrate(s12 as unknown as never) as typeof s12
check(repaired.ship.hull === 50, 'migration keeps existing hull')
const dockRepaired = applyCombatOutcome(s12, b9, () => 0)
check(dockRepaired.state.ship.hull >= 1, 'post-fight state stays within hull bounds')

// 11. migration fills combat fields on older saves
const oldSave = {
  version: 2,
  createdAt: Date.now(),
  updatedAt: Date.now(),
  day: 3,
  credits: 500,
  planetId: 'eden',
  ship: { name: 'Starhopper', className: 'Light Freighter Mark I', cargoLevel: 2, engineLevel: 1, navLevel: 0 },
  cargo: { food: 0, water: 0, fuel: 0, metals: 0, electronics: 0, medicine: 0, luxury: 0, crystals: 0 },
  costBasis: {},
  markets: {},
  stats: { totalProfit: 0, goodsBought: 0, goodsSold: 0, tripsMade: 0, upgradesInvested: 0, maxNetWorth: 0, victory: false, victorySeen: false, victoryDay: null },
  log: [],
}
const m = migrate(oldSave as never) as typeof s12
check(m.version === 3, 'older save migrated to version 3')
check(m.ship.weaponLevel === 0, 'migration defaults weapon level to 0')
check(m.ship.hull === shipMaxHull(2, 0), 'migration fills hull to ship maximum')
check(m.stats.battlesWon === 0 && m.stats.battlesLost === 0 && m.stats.repairsCost === 0, 'migration seeds combat stats')

console.log(failures === 0 ? 'ALL CHECKS PASSED' : `${failures} CHECKS FAILED`)
process.exit(failures === 0 ? 0 : 1)