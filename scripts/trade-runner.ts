/**
 * Trading as a trucker does it (#183): mixed loads through the real market, on the truck's own
 * timetable, with steps, trailers and cabs bought on the way. For `verify-trade` and `trade-tables`.
 *
 * Fuel is metered and bought to arrive. Flying time only: time in port is not counted. The trader
 * sees the price on arrival, so it does better than a player.
 */
import { COMMODITIES, COMMODITY_MAP, PLANETS, PLANET_MAP, distanceBetween } from '../src/data/gameData'
import { CABS, TRAILERS } from '../src/data/rigs'
import { createNewGame, netWorth } from '../src/services/gameService'
import { routeFrom } from '../src/services/journeyService'
import { commodityEventScale } from '../src/services/marketEventService'
import { advanceDay, buyCommodity, quoteBuy, quoteSell, sellCommodity } from '../src/services/marketService'
import { cargoStep, costToStep, engineStep, holdCapacity, withStep } from '../src/services/shipService'
import { exchangeRig, rigOffer, type RigChoice } from '../src/services/shipyardService'
import type { CabId, CommodityId, GameState, TrailerId } from '../src/types/game'
import { highway } from './career'

export interface Rig {
  name: string
  cab?: CabId
  trailer?: TrailerId
  engine: number
  hold: number
  cash: number
}

export const STARTER: Rig = { name: 'Starter: Hopper and box trailer, 12 bays, 1,200 cr', engine: 0, hold: 0, cash: 1_200 }
export const MID: Rig = { name: 'Mid: Hopper at engine step 10, box trailer at hold step 25, 15,000 cr', engine: 10, hold: 25, cash: 15_000 }
export const LATE: Rig = { name: 'Late: Meridian and double at step 50, 80,000 cr', cab: 'meridian', trailer: 'double', engine: 50, hold: 50, cash: 80_000 }

const days: GameState[] = []
/** The market as it stands on `day` with nobody having traded: the same for every run that asks. */
function untouched(day: number): GameState {
  if (days.length === 0) days.push({ ...createNewGame(), contracts: [] })
  while (days.length < day) days.push(advanceDay(days[days.length - 1]))
  return days[day - 1]
}

/** A trader docked at `from` on `day` in this truck, with this much money. */
export function start(day: number, from: string, rig: Rig): GameState {
  const s = untouched(day)
  let ship = withStep(withStep(s.ship, 'cargo', rig.hold), 'engine', rig.engine)
  ship = { ...ship, ...(rig.cab ? { cab: rig.cab } : {}), ...(rig.trailer ? { trailer: rig.trailer } : {}) }
  return { ...s, planetId: from, credits: rig.cash, ship, markets: structuredClone(s.markets) }
}

export type Load = Partial<Record<CommodityId, number>>

export interface Quote {
  load: Load
  bays: number
  hold: number
  profit: number
  seconds: number
  ly: number
}

/**
 * The best mixed load from here to `to`: a twenty-fourth of the hold at a time, whichever good pays
 * most for the next lot through both books, while money and stock last.
 */
export function bestLoad(state: GameState, to: string): Quote | null {
  const empty = highway(state, to)
  if (!empty) return null
  const from = state.planetId
  const hold = holdCapacity(state.ship)
  const lot = Math.max(1, Math.round(hold / 24))
  const there = empty.state
  const cost = (g: CommodityId, n: number) =>
    quoteBuy(PLANET_MAP[from], COMMODITY_MAP[g], state.markets[from][g], n, state.day, commodityEventScale(state.activeEvents, from, g, state.day)).cost
  const proceeds = (g: CommodityId, n: number) =>
    quoteSell(PLANET_MAP[to], COMMODITY_MAP[g], there.markets[to][g], n, there.day, commodityEventScale(there.activeEvents, to, g, there.day)).proceeds
  const load: Load = {}
  let spent = 0
  let earned = 0
  let bays = 0
  for (;;) {
    let best: { g: CommodityId; n: number; pay: number; get: number } | null = null
    for (const { id: g } of COMMODITIES) {
      const have = load[g] ?? 0
      const n = Math.min(lot, hold - bays, state.markets[from][g].stock - have)
      if (n <= 0) continue
      const pay = cost(g, have + n) - cost(g, have)
      const get = proceeds(g, have + n) - proceeds(g, have)
      if (spent + pay > state.credits - empty.fuel || get <= pay) continue
      if (!best || (get - pay) / n > (best.get - best.pay) / best.n) best = { g, n, pay, get }
    }
    if (!best) break
    load[best.g] = (load[best.g] ?? 0) + best.n
    spent += best.pay
    earned += best.get
    bays += best.n
  }
  const loaded = { ...state, cargo: { ...state.cargo, ...load } }
  return {
    load,
    bays,
    hold,
    profit: earned - spent - empty.fuel,
    seconds: routeFrom(loaded, to, 'chill').scheduledMs / 1000,
    ly: distanceBetween(PLANET_MAP[from], PLANET_MAP[to]),
  }
}

/** Buys the load, flies it and sells it, through the game's own services. */
export function haul(state: GameState, to: string): { state: GameState; quote: Quote } | null {
  const quote = bestLoad(state, to)
  if (!quote) return null
  let s = state
  for (const [g, n] of Object.entries(quote.load) as [CommodityId, number][]) {
    const bought = buyCommodity(s, g, n)
    if (bought.error) return null
    s = bought.state
  }
  const flown = highway(s, to)
  if (!flown) return null
  s = flown.state
  for (const [g, n] of Object.entries(quote.load) as [CommodityId, number][]) {
    const sold = sellCommodity(s, g, n)
    if (sold.error) return null
    s = sold.state
  }
  return { state: s, quote }
}

export const median = (xs: number[]): number => [...xs].sort((a, b) => a - b)[xs.length >> 1]

export interface Road {
  from: string
  to: string
  ly: number
  minutes: number
  profit: number
  perMinute: number
  load: Load
}

/** Departure days for the tables: after the opening glut has settled. */
export const TABLE_DAYS: readonly number[] = [12, 16, 20, 24, 28, 32, 36]

/** Every road in this truck: the day in the middle by earnings a minute. Best first. */
export function roads(rig: Rig, onDays: readonly number[] = TABLE_DAYS): Road[] {
  const out: Road[] = []
  for (const a of PLANETS) {
    for (const b of PLANETS) {
      if (a === b) continue
      const quotes = onDays.map((day) => bestLoad(start(day, a.id, rig), b.id)).filter((q): q is Quote => q !== null)
      if (quotes.length === 0) continue
      const mid = quotes.sort((x, y) => x.profit / x.seconds - y.profit / y.seconds)[quotes.length >> 1]
      out.push({ from: a.id, to: b.id, ly: mid.ly, minutes: mid.seconds / 60, profit: mid.profit, perMinute: mid.profit / (mid.seconds / 60), load: mid.load })
    }
  }
  return out.sort((x, y) => y.perMinute - x.perMinute)
}

/** The same hop there and back, `times` round trips, best load each way: what each round trip made. */
export function repeated(rig: Rig, a: string, b: string, times: number, day = 12): number[] {
  let s = start(day, a, rig)
  const made: number[] = []
  for (let n = 0; n < times; n++) {
    const before = s.credits
    for (const to of [b, a]) {
      const done = haul(s, to)
      if (!done) return made
      s = done.state
    }
    made.push(s.credits - before)
  }
  return made
}

export interface Career {
  minutes: number
  legs: number
  /** Flying minutes at which each first happened: 'cargo step 1', 'trailer long', 'cab kite' and so on. */
  firsts: Record<string, number>
  /** Net worth at 10, 20, 30, 45, 60 and 90 flying minutes. */
  worth: Record<number, number>
  roads: Record<string, number>
}

const KEEP = 500
const NEXT_TRAILER: Partial<Record<TrailerId, TrailerId>> = { box: 'long', long: 'double' }
const NEXT_CAB: Partial<Record<CabId, CabId>> = { hopper: 'kite', kite: 'meridian' }

/**
 * Spends what the trader has: the next trailer or cab as soon as it can be paid for with 2,500 cr
 * left for stock, and upgrade steps while twice the price is in hand. While it is saving for a
 * trailer or a cab it buys only steps that cost less than a `saving`th of it.
 */
function outfit(state: GameState, saving: number, first: (what: string) => void): GameState {
  let s = state
  for (;;) {
    const trailer = NEXT_TRAILER[s.ship.trailer ?? 'box']
    const cab = NEXT_CAB[s.ship.cab ?? 'hopper']
    const choices: RigChoice[] = [...(trailer ? [{ part: 'trailer' as const, id: trailer }] : []), ...(cab ? [{ part: 'cab' as const, id: cab }] : [])]
    let traded = false
    for (const choice of choices) {
      const offer = rigOffer(s, choice)
      if (offer.refusal || offer.cashDue + 2_500 > s.credits) continue
      const done = exchangeRig(s, offer, 'chill')
      if (done.error) continue
      s = done.state
      first(`${choice.part} ${choice.id}`)
      traded = true
      break
    }
    if (traded) continue
    const part = cargoStep(s.ship) <= engineStep(s.ship) + 10 && cargoStep(s.ship) < 50 ? 'cargo' : 'engine'
    const at = part === 'cargo' ? cargoStep(s.ship) : engineStep(s.ship)
    const cost = at < 50 ? costToStep(part, at + 1) - costToStep(part, at) : 0
    const prices = [...(trailer ? [TRAILERS[trailer].price] : []), ...(cab ? [CABS[cab].price] : [])]
    const dear = prices.length > 0 && cost > Math.min(...prices) / saving
    if (!cost || dear || s.credits - cost < KEEP || s.credits < cost * 2) return s
    first(`${part} step ${at + 1}`)
    s = { ...s, stats: { ...s.stats, upgradesInvested: s.stats.upgradesInvested + cost }, credits: s.credits - cost, ship: withStep(s.ship, part, at + 1) }
  }
}

/** A greedy career from a new game on `day`: the best haul a second each leg, to `target` net worth. */
export function career(day: number, { target = 100_000, saving = 40 } = {}): Career {
  let s = start(day, createNewGame().planetId, STARTER)
  let seconds = 0
  let legs = 0
  const firsts: Record<string, number> = {}
  const worth: Record<number, number> = {}
  const used: Record<string, number> = {}
  const first = (what: string) => {
    if (!(what in firsts)) firsts[what] = seconds / 60
  }
  while (netWorth(s) < target && legs < 3_000 && seconds < 400 * 60) {
    let best: { state: GameState; quote: Quote; to: string } | null = null
    for (const p of PLANETS) {
      if (p.id === s.planetId) continue
      const done = haul(s, p.id)
      if (done && (!best || (done.state.credits - s.credits) / done.quote.seconds > (best.state.credits - s.credits) / best.quote.seconds)) best = { ...done, to: p.id }
    }
    if (!best) break
    const road = `${s.planetId}>${best.to}`
    used[road] = (used[road] ?? 0) + 1
    s = best.state
    seconds += best.quote.seconds
    legs++
    if (legs === 1) first('run 1')
    if (legs === 2) first('run 2')
    for (const t of [10, 20, 30, 45, 60, 90]) if (seconds / 60 >= t && !(t in worth)) worth[t] = netWorth(s)
    s = outfit(s, saving, first)
  }
  return { minutes: netWorth(s) >= target ? seconds / 60 : Infinity, legs, firsts, worth, roads: used }
}
