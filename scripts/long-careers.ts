/**
 * Careers by the clock, every upgrade step, fast against efficient, and short
 * hops against long hauls there and back (#58). Simulated figures, for
 * docs/chill-balance.md. Run alone to print the tables (a few minutes):
 * `npx tsx scripts/long-careers.ts`. The suite runs a short version.
 *
 * A crash here is the game's own: a booked journey, a recorded collision, the
 * tow, the bill, the claim and the debt, all by the services the game uses.
 * Company work is the game's own too. Only the trading between is greedy.
 */
import { pathToFileURL } from 'node:url'
import { COMMODITIES, PLANET_MAP } from '../src/data/gameData'
import { RECOVERY_MS, standardMsAtDistance, type Contact } from '../src/flight'
import { createNewGame, netWorth } from '../src/services/gameService'
import { buyPolicy, quote } from '../src/services/insuranceService'
import { recordContact } from '../src/services/incidentService'
import { bookJourney, journeyRoute, syncJourney } from '../src/services/journeyService'
import { skipRecovery } from '../src/services/recoveryService'
import { debtTotal, quoteJob, workJob } from '../src/services/hardshipService'
import { buyCommodity, sellCommodity } from '../src/services/marketService'
import { MAX_STEP, capacityAt, cargoStep, costToStep, engineSpecAt, engineStep, withStep } from '../src/services/shipService'
import { acceptContract, deliverContract, longHaulOffers } from '../src/services/contractService'
import type { CommodityId, GameState } from '../src/types/game'
import { bestLeg, outfit, type BestLeg } from './career'
import { DAYS, TODAY, chill, median, type Rules } from './balance-runner'

const NOW = 1_700_000_000_000
/** Metres a second the two met at: 0.56 on the game's scale of 0 to 1, a hard knock. */
const HARD_CLOSING = 90
/** The minutes a career is read at. */
export const MARKS: readonly number[] = [20, 40, 60, 90, 120]

// --- A real crash ----------------------------------------------------------------

/** Running into the back of a slower hauler: the plainest evidence there is that the pilot was at fault. */
function rearEnd(distance: number, closing: number): Contact {
  const samples = Array.from({ length: 12 }, (_, i) => {
    const near = 11 - i
    return {
      ms: 60_000 - near * 100,
      gap: near * closing * 0.1,
      beside: -18,
      ship: { speed: 240, lane: 3, lateral: 0 },
      other: { speed: 240 - closing, lane: 3, lateral: 0, braking: false, indicating: null },
    }
  })
  return {
    axis: 'rear',
    ms: 60_000, distance, level: 0, height: 0, lane: 3, lateral: 30, otherAhead: true, part: 0, closing, sideways: 20,
    vehicle: { id: 5, kind: 'freighter', class: 'truck', name: 'Box hauler', model: 'box-hauler', distance: distance + 60, lateral: 30, lane: 3, length: 80, width: 18, speed: 150 },
    samples,
  } as Contact
}

export interface Crash {
  state: GameState
  seconds: number
  /** The whole statement, what cover paid of it, what the pilot paid and what is owed. */
  bill: number
  /** Whether a policy answered for it. One whose premium could not be paid has lapsed. */
  covered: boolean
  payout: number
  paid: number
  owed: number
  cargoLost: number
}

/**
 * Loads what the leg would have carried, sets off, and half way there runs into
 * the back of a hauler. Returns the pilot at the port the tow went to, with what
 * is left of the load sold there.
 */
export function crashOn(state: GameState, leg: BestLeg, closing = HARD_CLOSING): Crash | null {
  let loaded = state
  if (leg.good) {
    const bought = buyCommodity(state, leg.good, leg.qty)
    if (bought.error) return null
    loaded = bought.state
  }
  const booked = bookJourney(loaded, leg.to, NOW, 'chill', 'enough')
  if (booked.error) return null
  const journey = booked.state.journey!
  const route = journeyRoute(journey)
  const distance = route.length / 2
  const flight = { ...journey.flight, distance, standardMs: standardMsAtDistance(route, distance), elapsedMs: 60_000, speed: 240, lane: 3 }
  const hit = recordContact({ ...booked.state, journey: { ...journey, flight, control: 'manual', checkpointAt: NOW } }, rearEnd(distance, closing), NOW)
  const step = syncJourney(skipRecovery(hit), NOW)
  const report = step.arrival?.recovery
  if (!report) throw new Error('not recovered')
  let after = step.state
  for (const { id } of COMMODITIES) if (after.cargo[id] > 0) after = sellCommodity(after, id, after.cargo[id]).state
  const s = report.statement
  return {
    state: after,
    // Half the road, then the recovery as it plays on screen.
    seconds: route.scheduledMs / 2000 + RECOVERY_MS / 1000,
    bill: s.recovery + s.ownRepairs + s.thirdParty + s.cargoLoss + s.fines,
    covered: report.claim.policyId !== null,
    payout: report.claim.payout,
    paid: report.paid,
    owed: report.owed,
    cargoLost: s.cargoLoss,
  }
}

// --- Careers by the clock ------------------------------------------------------------

export interface Mark {
  minute: number
  worth: number
  hold: number
  engine: number
  legs: number
}

export interface CareerLog {
  name: string
  marks: Mark[]
  /** Flying minutes to the target, or Infinity. */
  minutes: number
  legs: number
  /** What happened that a calm career does not have. */
  notes: string[]
  crashes: (Crash & { before: number; after: number })[]
  /** Company deliveries worked, and the game days they took. */
  jobs: number
  jobDays: number
  /** Of those, the ones worked because there was no fare out of port. */
  stranded: number
  /** Cover that ended, in the insurer's words. */
  lapses: string[]
  /** Net worth at the first dock after each of them. */
  lapseWorth: number[]
}

interface Plan {
  name: string
  pace?: number
  atStart?: (s: GameState) => GameState
  /** Legs, counted from 1, that end in a hard at-fault crash. */
  crashes?: readonly number[]
  /** Whether a pilot who owes works for the company until clear, as the game offers, before trading again. */
  company?: boolean
  /** The insurer whose premium is held back from every load, so it can be paid when it falls due on the way. */
  keepPremium?: string
}

/** Buys steps with what is not held back. */
const fit = (state: GameState, keep: number): GameState => {
  if (state.credits <= keep) return state
  const fitted = outfit({ ...state, credits: state.credits - keep })
  return { ...fitted, credits: fitted.credits + keep }
}

export function career(plan: Plan, target = 100_000, marks: readonly number[] = MARKS, startDay = 1): CareerLog {
  const pace = plan.pace ?? 1
  let state: GameState = TODAY.start(startDay, createNewGame().planetId)
  if (plan.atStart) state = plan.atStart(state)
  const log: CareerLog = { name: plan.name, marks: [], minutes: Infinity, legs: 0, notes: [], crashes: [], jobs: 0, jobDays: 0, stranded: 0, lapses: [], lapseWorth: [] }
  let seconds = 0
  const read = () => {
    for (const entry of state.log.slice(0, 12).concat(state.log.slice(-12))) {
      const line = `day ${entry.day}: ${entry.text}`
      if (/lapsed|cover ended/.test(entry.text) && !log.lapses.includes(line)) {
        log.lapses.push(line)
        log.lapseWorth.push(netWorth(state))
      }
    }
    while (log.marks.length < marks.length && seconds / 60 >= marks[log.marks.length]) {
      log.marks.push({ minute: marks[log.marks.length], worth: netWorth(state), hold: cargoStep(state.ship), engine: engineStep(state.ship), legs: log.legs })
    }
  }
  while ((netWorth(state) < target || log.marks.length < marks.length) && log.legs < 1500) {
    if (plan.company && debtTotal(state) > 0) {
      // Company deliveries are settled at the desk: game days pass, no flying time.
      const debt = debtTotal(state)
      const day = state.day
      let jobs = 0
      for (; debtTotal(state) > 0 && jobs < 40; jobs++) {
        const offer = quoteJob(state)
        if (!offer) break
        const worked = workJob(state, offer, 'chill')
        if (worked.error) break
        state = worked.state
      }
      log.jobs += jobs
      log.jobDays += state.day - day
      log.notes.push(`worked ${jobs} company deliveries over ${state.day - day} game days to clear ${debt} cr, and left with ${state.credits} cr`)
      continue
    }
    // Three premiums and a fare: a premium rises with the ship, and falls due on a day the cash is in the hold.
    // Never more than half of what there is: a pilot a bill has left short trades with the rest.
    const wanted = plan.keepPremium ? 3 * (quote(state, plan.keepPremium, 'comprehensive', true)?.premium ?? 0) + 100 : 0
    const keep = Math.min(wanted, Math.floor(state.credits / 2))
    const leg = bestLeg(state, false, pace, keep)
    if (!leg) {
      // No fare out of port: the company has work for a stranded pilot too.
      const offer = quoteJob(state)
      const worked = offer ? workJob(state, offer, 'chill') : null
      if (worked && !worked.error) {
        state = worked.state
        log.jobs++
        log.jobDays += offer!.days
        log.stranded++
        continue
      }
      log.notes.push(`stuck at ${PLANET_MAP[state.planetId].name} with ${state.credits} cr after ${log.legs} legs`)
      break
    }
    log.legs++
    if (plan.crashes?.includes(log.legs)) {
      const worth = netWorth(state)
      const crash = crashOn(state, leg)
      if (crash) {
        state = fit(crash.state, keep)
        seconds += crash.seconds / pace
        log.crashes.push({ ...crash, before: worth, after: netWorth(state) })
        log.notes.push(
          `leg ${log.legs} (minute ${(seconds / 60).toFixed(0)}): hard crash, bill ${crash.bill} cr of which cargo ${crash.cargoLost}; ${crash.covered ? `cover paid ${crash.payout}` : 'no cover in force'}, pilot paid ${crash.paid}, owed ${crash.owed}; net worth ${worth} -> ${netWorth(state)}`,
        )
        read()
        continue
      }
    }
    state = fit(leg.state, keep)
    seconds += leg.seconds
    if (log.minutes === Infinity && netWorth(state) >= target) log.minutes = seconds / 60
    read()
  }
  return log
}

const insured = (insurer: string) => (state: GameState): GameState => buyPolicy(state, quote(state, insurer, 'comprehensive', true)!, 'chill').state

/** Crashes for the careless careers: early, when one hurts most, and twice later. */
const CRASH_LEGS: readonly number[] = [6, 40, 80]

export const CAREERS: readonly Plan[] = [
  { name: 'calm automatic' },
  { name: 'frequent manual, 300 m/s', pace: 1.25 },
  { name: 'manual, crashes, Beacon bought once, all cash in the hold', pace: 1.25, atStart: insured('beacon'), crashes: CRASH_LEGS },
  { name: 'manual, crashes, Beacon, premium kept in hand', pace: 1.25, atStart: insured('beacon'), crashes: CRASH_LEGS, keepPremium: 'beacon' },
  { name: 'manual, crashes, Aegis, premium kept in hand', pace: 1.25, atStart: insured('aegis'), crashes: CRASH_LEGS, keepPremium: 'aegis' },
  { name: 'manual, crashes, no cover, trades on while owing', pace: 1.25, crashes: CRASH_LEGS },
  { name: 'manual, crashes, no cover, company work until clear', pace: 1.25, crashes: CRASH_LEGS, company: true },
]

// --- Every step ----------------------------------------------------------------------

/** The best single load from here to `to` under `rules`, or flying empty: the state after selling, and the flight. */
function bestLoad(rules: Rules, state: GameState, to: string): { state: GameState; seconds: number; fuel: number; good: CommodityId | null; qty: number } {
  const empty = rules.fly(state, to)
  let best = { state: empty.state, seconds: empty.seconds, fuel: empty.fuel, good: null as CommodityId | null, qty: 0 }
  for (const { id: good } of COMMODITIES) {
    const listing = state.markets[state.planetId][good]
    if (state.markets[to][good].price <= listing.price) continue
    const most = Math.min(rules.holdUnits(state), listing.stock, Math.floor(state.credits / listing.price))
    const tried = new Map<number, number>()
    const trade = (qty: number): number => {
      if (qty < 1 || qty > most) return -Infinity
      if (tried.has(qty)) return tried.get(qty)!
      let cash = -Infinity
      const bought = buyCommodity(state, good, qty)
      if (!bought.error) {
        try {
          const flown = rules.fly(bought.state, to)
          const end = sellCommodity(flown.state, good, qty).state
          cash = end.credits
          if (cash > best.state.credits) best = { state: end, seconds: flown.seconds, fuel: flown.fuel, good, qty }
        } catch {
          // Cannot be flown with this load.
        }
      }
      tried.set(qty, cash)
      return cash
    }
    // Order impact makes profit rise and then fall with the load: look every few bays, then bay by bay round the best.
    const stride = Math.max(1, Math.floor(most / 10))
    let peak = most
    for (let qty = most; qty > 0; qty -= stride) if (trade(qty) > trade(peak)) peak = qty
    for (let qty = peak - stride + 1; qty < peak + stride; qty++) trade(qty)
  }
  return best
}

export interface RoundTrip {
  profit: number
  minutes: number
  perMinute: number
  fuel: number
  /** Bays carried out and back, median. */
  out: number
  back: number
  /** Share of days the way back had a load worth carrying. */
  loadedBack: number
}

/** There and back with the best load each way, over the 30 departure days. `job` takes the long-haul job out, where one is offered. */
export function roundTrip(rules: Rules, from: string, to: string, job = false): RoundTrip & { jobs: number } {
  const trips = DAYS.map((day) => {
    const start = rules.start(day, from)
    let out = bestLoad(rules, start, to)
    let took = false
    if (job) {
      const offer = longHaulOffers(start).find((j) => j.destinationPlanetId === to)
      const accepted = offer ? acceptContract(start, offer.id) : null
      const loaded = offer && accepted && !accepted.error ? buyCommodity(accepted.state, offer.commodityId, offer.quantity) : null
      if (offer && loaded && !loaded.error) {
        // The job's own goods, then the best load in what room is left.
        const room: Rules = { ...rules, holdUnits: (s) => rules.holdUnits(s) - offer.quantity }
        const rest = bestLoad(room, loaded.state, to)
        const delivered = deliverContract(rest.state, offer.id)
        if (!delivered.error && delivered.state.credits > out.state.credits) {
          out = { ...rest, state: delivered.state, qty: rest.qty + offer.quantity }
          took = true
        }
      }
    }
    const back = bestLoad(rules, out.state, from)
    const seconds = out.seconds + back.seconds
    return { profit: back.state.credits - start.credits, seconds, fuel: out.fuel + back.fuel, out: out.qty, back: back.qty, took }
  })
  return {
    profit: median(trips.map((t) => t.profit)),
    minutes: median(trips.map((t) => t.seconds / 60)),
    perMinute: median(trips.map((t) => t.profit / (t.seconds / 60))),
    fuel: median(trips.map((t) => t.fuel)),
    out: median(trips.map((t) => t.out)),
    back: median(trips.map((t) => t.back)),
    loadedBack: trips.filter((t) => t.back > 0).length / trips.length,
    jobs: trips.filter((t) => t.took).length,
  }
}

/** Cash that is never what limits a load, so a step is judged on what it does. */
const STOCK = 60_000
const atStep = (hold: number, engine: number, pace = 1): Rules => {
  const base = chill('', { cash: STOCK, pace })
  return {
    ...base,
    start(day, planetId) {
      const s = base.start(day, planetId)
      return { ...s, ship: withStep(withStep(s.ship, 'cargo', hold), 'engine', engine) }
    },
  }
}

export interface StepRow {
  step: number
  holdPrice: number
  bays: number
  /** Median profit of the first run there and back with this hold step and the starter engine. */
  holdProfit: number
  enginePrice: number
  fuelPerLy: number
  topSpeed: number
  /** Fuel bill for that run with this engine step and the starter hold. */
  engineFuel: number
}

/** What each step costs and what it does to the first run, Eden to Ironreach and back, best load each way. */
export function stepTable(steps: readonly number[] = Array.from({ length: MAX_STEP + 1 }, (_, i) => i)): StepRow[] {
  return steps.map((step) => {
    const hold = roundTrip(atStep(step, 0), 'eden', 'ironreach')
    const engine = roundTrip(atStep(0, step), 'eden', 'ironreach')
    const spec = engineSpecAt(step)
    return {
      step,
      holdPrice: step ? costToStep('cargo', step) - costToStep('cargo', step - 1) : 0,
      bays: capacityAt(step),
      holdProfit: hold.profit,
      enginePrice: step ? costToStep('engine', step) - costToStep('engine', step - 1) : 0,
      fuelPerLy: spec.fuelPerLy,
      topSpeed: spec.topSpeed,
      engineFuel: engine.fuel,
    }
  })
}

// --- Checks ----------------------------------------------------------------------------

export function verifyLongCareers(check: (cond: boolean, label: string) => void): void {
  const early = [20, 40]
  const calm = career(CAREERS[0], 0, early)
  const manual = career(CAREERS[1], 0, early)
  check(
    calm.marks.length === 2 && calm.marks[1].worth > calm.marks[0].worth && calm.marks[0].worth > 1_200,
    `careers: a calm automatic career keeps growing past 20 minutes (${calm.marks.map((m) => `${m.worth} cr at ${m.minute} min`).join(', ')})`,
  )
  check(
    manual.marks[1].worth > calm.marks[1].worth && manual.marks[1].worth < calm.marks[1].worth * 2,
    `careers: flying by hand all the way is ahead at 40 minutes, by less than double (${manual.marks[1].worth} against ${calm.marks[1].worth} cr)`,
  )
  const bare = career({ name: 'crash', pace: 1.25, crashes: [6] }, 0, early)
  const covered = career({ name: 'crash, covered', pace: 1.25, atStart: insured('aegis'), crashes: [6] }, 0, early)
  const company = career({ name: 'crash, company', pace: 1.25, crashes: [6], company: true }, 0, early)
  const [hit] = bare.crashes
  const [paidFor] = covered.crashes
  check(bare.crashes.length === 1 && hit.owed > 0 && !hit.covered, `careers: an early hard crash without cover leaves a debt (${bare.notes[0]})`)
  check(
    paidFor.covered && paidFor.owed === 0 && paidFor.before - paidFor.after < (hit.before - hit.after) / 4,
    `careers: with cover it leaves none and costs a fraction (${paidFor.before - paidFor.after} against ${hit.before - hit.after} cr of net worth)`,
  )
  check(
    company.notes.some((n) => n.startsWith('worked')) && company.marks[1].worth > 1_200,
    `careers: company work clears the debt and the pilot is trading again by 40 minutes (${company.notes.find((n) => n.startsWith('worked'))}; ${company.marks[1].worth} cr)`,
  )

  const rows = stepTable([0, 10, 50])
  check(rows.every((r, i) => i === 0 || (r.holdProfit >= rows[i - 1].holdProfit && r.engineFuel <= rows[i - 1].engineFuel)), 'steps: a bigger hold never earns less on the first run, and a better engine never burns more')
  const short = roundTrip(atStep(0, 0), 'eden', 'ironreach')
  const long = roundTrip(atStep(0, 0), 'nextera', 'telos')
  check(short.perMinute > long.perMinute, `round trips: the short hop earns more a minute than the long haul without a job (${short.perMinute.toFixed(0)} against ${long.perMinute.toFixed(0)})`)
}

// --- The tables --------------------------------------------------------------------------

/** Departure days a career is started on. One start says little: the greedy trader's path is easily tipped. */
export const STARTS: readonly number[] = [1, 6, 11, 16, 21]

function printCareers(): void {
  console.log(`### Careers by the clock: net worth in cr, median of ${STARTS.length} starting days (hold step / engine step from day 1)\n`)
  console.log(`| Career | ${MARKS.map((m) => `${m} min`).join(' | ')} | 100,000 cr at, median (range) |\n| --- | ${MARKS.map(() => '---:').join(' | ')} | ---: |`)
  const all = CAREERS.map((plan) => STARTS.map((day) => career(plan, 100_000, MARKS, day)))
  for (const logs of all) {
    const first = logs[0]
    const minutes = logs.map((l) => l.minutes)
    const reach = minutes.every(Number.isFinite) ? `${median(minutes).toFixed(0)} min (${Math.min(...minutes).toFixed(0)}..${Math.max(...minutes).toFixed(0)})` : 'not always reached'
    console.log(`| ${first.name} | ${MARKS.map((_, i) => `${Math.round(median(logs.map((l) => l.marks[i]?.worth ?? 0)))} (${first.marks[i]?.hold}/${first.marks[i]?.engine})`).join(' | ')} | ${reach} |`)
  }
  console.log('\n### What each crash did, median of the starting days\n')
  console.log('| Career | Crash | Bill cr | of it cargo | Cover in force | Cover paid | Pilot paid | Owed | Net worth lost |\n| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |')
  for (const logs of all) {
    const most = Math.max(...logs.map((l) => l.crashes.length))
    for (let i = 0; i < most; i++) {
      const hits = logs.flatMap((l) => l.crashes[i] ?? [])
      const mid = (pick: (c: (typeof hits)[number]) => number) => Math.round(median(hits.map(pick)))
      console.log(`| ${logs[0].name} | ${i + 1} | ${mid((c) => c.bill)} | ${mid((c) => c.cargoLost)} | ${hits.filter((c) => c.covered).length} of ${hits.length} | ${mid((c) => c.payout)} | ${mid((c) => c.paid)} | ${mid((c) => c.owed)} | ${mid((c) => c.before - c.after)} |`)
    }
    if (logs.some((l) => l.jobs)) {
      const stranded = logs.reduce((sum, l) => sum + l.stranded, 0)
      console.log(`| ${logs[0].name} | company work | ${Math.round(median(logs.map((l) => l.jobs)))} deliveries | ${Math.round(median(logs.map((l) => l.jobDays)))} game days | | | | ${stranded ? `${stranded} for want of a fare` : ''} | no flying time |`)
    }
  }
  console.log('\n### Cover that ended\n')
  for (const logs of all) {
    const ended = logs.filter((l) => l.lapses.length)
    if (ended.length) {
      console.log(`- ${logs[0].name}: in ${ended.length} of ${logs.length} starts. First: ${ended[0].lapses[0]}`)
      console.log(`  - by start: ${ended.map((l) => `${l.lapses[0].split(':')[0]}, worth ${l.lapseWorth[0]} cr at the next dock`).join('; ')}`)
    }
  }
  for (const logs of all) if (logs[0].notes.length) console.log(`\n${logs[0].name}, from day 1:\n${logs[0].notes.map((n) => `- ${n}`).join('\n')}`)
}

function printSteps(): void {
  console.log('\n### Every step, on the first run there and back (Eden and Ironreach, best load each way, cash no limit)\n')
  console.log('| Step | Hold step cr | Bays | Profit a trip | Trips to pay for the step | Engine step cr | Fuel per ly | Top speed | Fuel a trip cr |\n| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |')
  const rows = stepTable()
  let flat = 0
  let slowest = { step: 0, trips: 0 }
  // A step that adds no bay is sold together with the next one that does, as the yard sells it.
  let carried = 0
  rows.forEach((r, i) => {
    const before = rows[i - 1]
    const gain = before ? r.holdProfit - before.holdProfit : 0
    let holdTrips = '-'
    if (before && r.bays === before.bays) {
      flat++
      carried += r.holdPrice
      holdTrips = 'with the next'
    } else if (before) {
      const trips = gain > 0 ? (r.holdPrice + carried) / gain : Infinity
      holdTrips = Number.isFinite(trips) ? trips.toFixed(1) : 'never'
      if (trips > slowest.trips) slowest = { step: r.step, trips }
      carried = 0
    }
    console.log(`| ${r.step} | ${r.holdPrice} | ${r.bays} | ${r.holdProfit} | ${holdTrips} | ${r.enginePrice} | ${r.fuelPerLy.toFixed(2)} | ${r.topSpeed.toFixed(0)} | ${r.engineFuel} |`)
  })
  console.log(`\nHold steps that add no bay: ${flat} of ${MAX_STEP}. Slowest to pay for itself on this run: step ${slowest.step}, ${slowest.trips.toFixed(0)} trips.`)

  console.log('\n### Engine steps by ten, on fuel alone at cruise\n')
  console.log('| Steps | Price cr | Fuel saved a trip, Eden and Ironreach (3 min) | Trips to pay | Fuel saved a trip, Nextera and Telos (20 min) | Trips to pay | Top speed |\n| --- | ---: | ---: | ---: | ---: | ---: | ---: |')
  const far = [0, 10, 20, 30, 40, 50].map((step) => roundTrip(atStep(0, step), 'nextera', 'telos').fuel)
  for (let tier = 1; tier <= 5; tier++) {
    const from = (tier - 1) * 10
    const to = tier * 10
    const price = costToStep('engine', to) - costToStep('engine', from)
    const near = rows[from].engineFuel - rows[to].engineFuel
    const long = far[tier - 1] - far[tier]
    const trips = (saved: number) => (saved > 0 ? Math.round(price / saved) : 'never')
    console.log(`| ${from} to ${to} | ${price} | ${near} | ${trips(near)} | ${long} | ${trips(long)} | ${engineSpecAt(from).topSpeed.toFixed(0)} to ${engineSpecAt(to).topSpeed.toFixed(0)} |`)
  }
}

const TRIPS = [['eden', 'ironreach'], ['telos', 'vorgon'], ['nextera', 'ironreach'], ['telos', 'nextera'], ['nextera', 'telos']] as const

function printPace(): void {
  console.log('\n### Fast against efficient, there and back with the best load each way\n')
  console.log('| Round trip | Step | Cruise: min | profit | fuel cr | per min | 300 m/s: min | profit | fuel cr | per min |\n| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |')
  for (const [from, to] of TRIPS)
    for (const step of [0, 25, 50]) {
      const calm = roundTrip(atStep(step, step), from, to)
      const fast = roundTrip(atStep(step, step, 1.25), from, to)
      console.log(`| ${PLANET_MAP[from].name} and ${PLANET_MAP[to].name} | ${step} | ${calm.minutes.toFixed(1)} | ${calm.profit} | ${calm.fuel} | ${calm.perMinute.toFixed(0)} | ${fast.minutes.toFixed(1)} | ${fast.profit} | ${fast.fuel} | ${fast.perMinute.toFixed(0)} |`)
    }
}

function printTrips(): void {
  console.log('\n### Short hop against long haul, there and back, a real minute of flying\n')
  console.log('| Round trip | Step | Min | Bays out / back | Days with a load back | Profit | Per min | With the long-haul job out: profit | per min | days offered |\n| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |')
  for (const [from, to] of TRIPS)
    for (const step of [0, 25]) {
      const plain = roundTrip(atStep(step, step), from, to)
      const job = roundTrip(atStep(step, step), from, to, true)
      const withJob = job.jobs ? `${job.profit} | ${job.perMinute.toFixed(0)} | ${job.jobs} of ${DAYS.length}` : '- | - | 0'
      console.log(`| ${PLANET_MAP[from].name} and ${PLANET_MAP[to].name} | ${step} | ${plain.minutes.toFixed(1)} | ${plain.out} / ${plain.back} | ${Math.round(plain.loadedBack * 100)}% | ${plain.profit} | ${plain.perMinute.toFixed(0)} | ${withJob} |`)
    }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const parts: Record<string, () => void> = { careers: printCareers, steps: printSteps, pace: printPace, trips: printTrips }
  const asked = Object.keys(parts).filter((name) => process.argv.includes(`--${name}`))
  if (asked.length) {
    for (const name of asked) parts[name]()
    process.exit(0)
  }
  if (!process.argv.includes('--checks')) for (const part of Object.values(parts)) part()
  let failures = 0
  console.log()
  verifyLongCareers((ok, label) => {
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}`)
    if (!ok) failures++
  })
  process.exit(failures === 0 ? 0 : 1)
}
