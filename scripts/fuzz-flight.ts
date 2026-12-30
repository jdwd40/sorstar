/**
 * Flight checker (issues #46, #49, #53, #59): flies all 72 directed roads and
 * reports broken promises. Run by hand, not part of `npm run verify`:
 *
 *   npx tsx scripts/fuzz-flight.ts              short, under a minute
 *   npx tsx scripts/fuzz-flight.ts --full       several seeds, every step size
 *   npx tsx scripts/fuzz-flight.ts --only eden:ironreach --seed 12 --mode chaos --trace
 *   npx tsx scripts/fuzz-flight.ts --rules chill --load full --fuel-stops
 *
 * --rules chill books on the expansion's rules. --load full|empty fills the hold
 * or leaves it empty on every trip (left out: by the seed). --fuel-stops gives
 * every ship a tank too small for the trip, so a fuel stop is approved with the
 * booking (chill only).
 *
 * Every failure prints road, mode, seed, step and flight time, and is replayed
 * exactly by the last form (add --step for a step other than 250).
 *
 * The whole matrix, which takes hours, in parts that can be stopped and started:
 *
 *   nice -n 19 npx tsx scripts/fuzz-flight.ts --matrix --out run.jsonl --part 0/2
 *   nice -n 19 npx tsx scripts/fuzz-flight.ts --matrix --out run.jsonl --part 1/2
 *   npx tsx scripts/fuzz-flight.ts --report run.jsonl
 *
 * --matrix flies every road on the chill rules with the longest trailer, empty and
 * full of metals, leaving at night and at a peak hour: 288 units of eight
 * flights. Each finished unit is one line of --out; a unit already there is
 * not flown again. --part k/n takes every n-th unit, so parts can run side by
 * side. --report prints what the file covers and every failure in it.
 * A matrix flight is replayed with --only, --seed, --mode, --step and its
 * --cab, --trailer, --load and --fuel-stops.
 */
import { appendFileSync, existsSync, readFileSync } from 'node:fs'
import { PLANETS, PLANET_MAP, engineAtLevel } from '../src/data/gameData'
import { departureHour, periodAt } from '../src/flight/conditions'
import { MAX_STEP, holdCapacity, withStep } from '../src/services/shipService'
import { loadedShip } from '../src/services/massService'
import { createNewGame } from '../src/services/gameService'
import { buyCommodity } from '../src/services/marketService'
import { routeNeed } from '../src/services/fuelService'
import { fuelOffer, repairOffer } from '../src/services/serviceStop'
import { berthOf, stationsOn } from '../src/services/stationService'
import { radioCall } from '../src/services/radioService'
import { journeyRoute } from '../src/services/journeyService'
import { tankFor } from '../src/services/toRig'
import type { CabId, GameState, Ship, TrailerId } from '../src/types/game'
import { Browser, settle, type Tab } from './verify-journey'
import { Cockpit } from './fuzz-flight-adapter'

/**
 * steady: hands off, watched all the way.  bare: no traffic at all.
 * rough: hands off with reloads, pauses, hidden tabs and service stops.
 * chaos: rough, plus a wild pilot who speeds and weaves.
 * stop:  steady, with a service stop asked for where the road has one.
 * reload: steady, closed and opened again along the way. Same result as steady.
 */
type Mode = 'steady' | 'bare' | 'rough' | 'chaos' | 'stop' | 'reload'

/** What ship flies and under which rules. Left out, the command line says. */
interface Rig {
  chill: boolean
  /** The cab, and what it pulls: a double unless the command line says otherwise. */
  cab?: CabId
  trailer?: TrailerId
  load?: 'full' | 'empty'
  /** A tank too small for the trip, so a fuel stop is approved with the booking. */
  fuelStops: boolean
}

const flag = (name: string): boolean => process.argv.includes(`--${name}`)

interface Case {
  from: string
  to: string
  seed: number
  mode: Mode
  /** Milliseconds a frame. 0 is a jittery frame rate. */
  step: number
  rig?: Rig
}

interface Result {
  failures: string[]
  /** What the trip did to the save. Must not depend on frame rate. */
  money: string
  flightMs: number
  fines: number
  stops: number
  /** What happened on this one flight: reloads, pauses, fuel stops made, crashes and so on. */
  did?: Record<string, number>
  /** Tonnes all up and metres a second squared lost to the load, as booked. */
  ship?: string
}

/** What the interruptions actually did, over the whole run. */
const did = { reload: 0, pause: 0, hidden: 0, manual: 0, pumped: 0, tankKept: 0, crashes: 0 }
const setBack = { count: 0, most: 0 }

/** How far flight time through traffic may move with the frame rate. On keep-left roads the autopilot follows, and a merge taken a moment later is a different place in the queue. */
const toleranceMs = (chill: boolean): number => (chill ? 10_000 : 5_000)

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`)
  return i < 0 ? undefined : process.argv[i + 1]
}

function random(seed: number): () => number {
  let x = (seed ^ 0x9e3779b9) >>> 0
  return () => {
    x = (x + 0x6d2b79f5) >>> 0
    let t = Math.imul(x ^ (x >>> 15), 1 | x)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 0x100000000
  }
}

/** This cab and trailer, with every hold step there is. */
const largest = (ship: Ship, cab: CabId, trailer: TrailerId = 'double'): Ship =>
  withStep({ ...ship, cab, trailer, tankUnits: tankFor(cab, trailer) }, 'cargo', MAX_STEP)

/** A trader about to leave: engine, tank, wear, money and hold all from the seed. */
function load(from: string, to: string, seed: number, mode: Mode, rig: Rig): GameState {
  const r = random(seed * 7919)
  let s: GameState = { ...createNewGame(), planetId: from, contracts: [] }
  const engineLevel = Math.floor(r() * 6)
  const tank = r() < 0.5 ? 0 : Math.floor(r() * 61)
  s = { ...s, ship: { ...s.ship, engineLevel, propulsionUnits: tank, engineCondition: r() < 0.7 ? 100 : Math.floor(r() * 100) } }
  const hold = rig.load
  const laden = r() < 0.5
  if (rig.cab) {
    // The trailer extended as far as the yard goes, and the pair's own tank.
    const ship = largest(s.ship, rig.cab, rig.trailer)
    s = { ...s, ship, credits: Math.max(s.credits, 5_000) }
    // Every bay full of the heaviest good there is: nothing the game sells weighs more.
    if (hold === 'full') s = { ...s, cargo: { ...s.cargo, metals: holdCapacity(ship) } }
  } else if (hold === 'full') {
    // As much as the hold takes: the heaviest the ship can be.
    for (const units of [40, 30, 20, 12]) {
      const bought = buyCommodity({ ...s, credits: 100_000 }, 'metals', units)
      if (bought.error) continue
      s = { ...bought.state, credits: s.credits }
      break
    }
  } else if (hold !== 'empty' && laden) {
    const bought = buyCommodity(s, 'food', 12)
    if (!bought.error) s = bought.state
  }
  // A tank that holds seven tenths of the trip: the rest is bought at a stop approved with the booking.
  if (rig.fuelStops) {
    // No more aboard than the small tank holds, or the trip would need no stop after all.
    const tankUnits = Math.ceil(routeNeed(from, to, s.ship) * 0.7)
    s = { ...s, ship: { ...s.ship, tankUnits, propulsionUnits: Math.min(s.ship.propulsionUnits, tankUnits) } }
  }
  // Some pilots have barely the fare, so a fine or a purchase has to be refused or cut down.
  const fare = Math.ceil(54 * engineAtLevel(engineLevel).fuelPerLy / 6)
  if (!rig.cab && mode !== 'bare' && r() < 0.35) s = { ...s, credits: fare + Math.floor(r() * 12) }
  return s
}

async function fly(c: Case): Promise<Result> {
  const r = random(c.seed * 31 + c.step)
  const rig: Rig = c.rig ?? { chill: process.argv.includes('chill'), cab: arg('cab') as CabId | undefined, trailer: arg('trailer') as TrailerId | undefined, load: arg('load') as Rig['load'], fuelStops: flag('fuel-stops') }
  const start = { ...did }
  const browser = new Browser()
  let tab: Tab = await browser.tab()
  const tabs: Tab[] = [tab]
  tab.session.replace(load(c.from, c.to, c.seed, c.mode, rig))
  const before = tab.game
  const failures: string[] = []
  const seen = new Set<string>()
  let flightMs = 0
  const where = `${c.from}:${c.to} mode=${c.mode} seed=${c.seed} step=${c.step}`
  const fail = (what: string) => {
    const kind = what.replace(/[\d.]+/g, '#')
    if (seen.has(kind)) return
    seen.add(kind)
    failures.push(`${where} t=${(flightMs / 1000).toFixed(1)}s: ${what}`)
  }
  let ship = ''
  const done = (money = '', fines = 0, stops = 0): Result => ({
    failures, money, flightMs, fines, stops, ship,
    did: Object.fromEntries(Object.entries(did).map(([k, v]) => [k, v - start[k as keyof typeof did]]).filter(([, v]) => v !== 0)),
  })

  const trace = (what: string) => {
    if (process.argv.includes('--trace')) console.log(`  t=${(flightMs / 1000).toFixed(1)}s ${what}`)
  }

  // --rules chill books under the expansion's rules: keep-left roads (#44) and everything behind the switch.
  const chill = rig.chill
  let booked = tab.session.bookJourney(c.to, chill ? 'chill' : 'classic')
  if (!booked.ok && rig.fuelStops) {
    // No depot near enough for the small tank: this ship keeps the one it had.
    did.tankKept++
    tab.session.replace({ ...before, ship: { ...before.ship, tankUnits: rig.cab ? largest(before.ship, rig.cab, rig.trailer).tankUnits : createNewGame().ship.tankUnits } })
    booked = tab.session.bookJourney(c.to, chill ? 'chill' : 'classic')
  }
  if (!booked.ok) {
    fail(`booking refused: ${booked.message}`)
    return done()
  }
  const afterBooking = tab.game
  const laden = loadedShip(afterBooking)
  ship = `${Math.round(laden.total)} t, ${Math.round((laden.cargo / laden.empty) * 100)}% of its own weight in cargo`
  const charge = before.credits - afterBooking.credits
  if (charge < 0 || charge !== afterBooking.journey!.fuelPaid) fail(`charged ${charge}, booked ${afterBooking.journey!.fuelPaid}`)
  // The road, the traffic and the patrols all come from this.
  tab.session.commit({ ...afterBooking, journey: { ...afterBooking.journey!, seed: c.seed } })

  const traffic = c.mode !== 'bare'
  const rough = c.mode === 'rough' || c.mode === 'chaos'
  const stations = stationsOn(journeyRoute(afterBooking.journey!))
  if (c.mode === 'stop' && stations.length > 0) tab.session.requestStation(stations[c.seed % stations.length].exitId)
  if (rough && stations.length > 0 && r() < 0.7) tab.session.requestStation(stations[Math.floor(r() * stations.length)].exitId)
  let cockpit = new Cockpit(tab, traffic)
  let manualRun = false
  let spent = 0
  let paid = new Set<string>()
  let stops = 0
  // Twenty times the longest timetable. A ship that has not docked by then never will.
  const deadline = browser.now + 4 * 3_600_000

  const money = () => {
    const g = tab.session.game!
    if (g.credits < 0) fail(`credits ${g.credits}`)
    if (g.ship.propulsionUnits < 0) fail(`tank ${g.ship.propulsionUnits}`)
    if (g.stats.tripsMade !== before.stats.tripsMade + 1) fail(`trips counted ${g.stats.tripsMade - before.stats.tripsMade}`)
    for (const receipt of g.receipts) {
      if (paid.has(receipt.id)) continue
      paid = new Set(paid).add(receipt.id)
      spent += receipt.cost
    }
  }

  /** Closes the tab, waits, and opens the save again. The ship must not be further back. */
  const reopen = async (gap: number) => {
    did.reload++
    trace(`reload ${(gap / 1000).toFixed(1)}s from ${tab.session.game!.journey!.flight.distance.toFixed(0)} m at ${tab.session.game!.journey!.flight.speed.toFixed(0)} m/s pace ${tab.session.game!.journey!.flight.pace.toFixed(2)}; saved ${browser.stored.journey!.flight.distance.toFixed(0)} m, ${((browser.now - browser.stored.journey!.checkpointAt) / 1000).toFixed(1)}s old`)
    const distance = tab.session.game!.journey!.flight.distance
    const savedFirst = r() < 0.5
    if (savedFirst) tab.session.handOver()
    browser.now += gap
    tab = await browser.tab()
    tabs.push(tab)
    cockpit = new Cockpit(tab, traffic)
    const after = tab.session.game!.journey?.flight.distance
    if (after === undefined || after >= distance - 1) return
    // A tab that died without saving replays at most one checkpoint at timetable
    // pace, so a ship that was catching up comes back a little short. Noted, not failed.
    if (savedFirst) fail(`reload put the ship back ${(distance - after).toFixed(0)} m after saving on closing`)
    else {
      setBack.count++
      setBack.most = Math.max(setBack.most, distance - after)
    }
  }

  while (tab.session.game!.journey && browser.now < deadline) {
    const ms = c.step || Math.round(8 + r() * r() * 400)
    cockpit.frame(ms)
    if (cockpit.contactsOnAutopilot > 0) fail('two hulls touched with the autopilot flying')
    money()
    const journey = tab.session.game!.journey
    if (!journey) break
    flightMs = journey.flight.elapsedMs
    if (!manualRun) {
      for (const fault of cockpit.roadFaults()) {
        const before = failures.length
        fail(fault)
        if (failures.length > before) trace(`FAULT ${fault}: ${cockpit.describe()}`)
      }
    }

    const berth = berthOf(journey)
    if (berth) {
      stops++
      const fuel = fuelOffer(tab.game, berth.stopId)
      // Trips that are compared across frame rates buy nothing they were not booked to: a top-up is the pilot's choice.
      const shops = c.mode === 'stop' || rough
      if (shops && fuel && r() < 0.6) {
        tab.session.buyFuel(berth.stopId, fuel.id)
        const credits = tab.game.credits
        if (tab.session.buyFuel(berth.stopId, fuel.id).ok || tab.game.credits !== credits) fail('one fuel offer paid twice')
      }
      const repair = repairOffer(tab.game, berth.stopId)
      if (shops && repair && r() < 0.6) tab.session.repairEngine(berth.stopId, repair.id)
      money()
      tab.session.leaveStation()
    }
    if (c.mode === 'reload' && tab.session.game!.journey && r() < ms / 30_000) await reopen(Math.round(500 + r() * r() * 600_000))
    if (!rough || !tab.session.game!.journey) continue
    const call = radioCall(tab.game)
    if (call && r() < 0.01) tab.session.answerCall(call.id, false)

    // Interruptions, about one every half minute of flying.
    if (r() < ms / 30_000) {
      const what = r()
      const gap = Math.round(500 + r() * r() * 600_000)
      if (what >= 0.3) trace(`${what < 0.55 ? 'pause' : what < 0.8 ? 'hidden tab' : 'other'} ${(gap / 1000).toFixed(1)}s`)
      if (what < 0.55) did.pause++
      else if (what < 0.8) did.hidden++
      else if (what >= 0.8 && c.mode === 'chaos') did.manual++
      if (what < 0.3) await reopen(gap)
      else if (what < 0.55) {
        tab.session.setJourneyPaused(true)
        const at = tab.session.game!.journey?.flight.elapsedMs
        browser.now += gap
        tab.session.beat()
        if (tab.session.game!.journey?.flight.elapsedMs !== at) fail('time passed while paused')
        tab.session.setJourneyPaused(false)
      } else if (what < 0.8) {
        // A hidden tab: saved, then either slow heartbeats or nothing at all.
        tab.session.handOver()
        if (r() < 0.5) {
          for (let i = 0; i < 40 && tab.session.game!.journey; i++) {
            browser.now += 1_000
            tab.session.beat()
            money()
          }
        } else browser.now += gap
      } else if (c.mode === 'chaos') {
        manualRun = true
        cockpit.takeControls()
      }
    }
    if (c.mode === 'chaos' && r() < ms / 1_500) {
      if (r() < 0.02) cockpit.handBack()
      else if (tab.session.game!.journey?.control === 'manual') cockpit.mash(r())
      else if (r() < 0.3) {
        manualRun = true
        cockpit.takeControls()
      }
    }
  }
  await settle()

  const end = tab.session.game!
  if (end.journey) {
    fail(`never docked: ${JSON.stringify({ distance: Math.round(end.journey.flight.distance), stage: end.journey.roadside.manoeuvre?.stage, holding: end.journey.flight.holdingStopId })}`)
    return done()
  }
  money()
  const arrivals = tabs.flatMap((t) => t.arrivals)
  if (arrivals.length !== 1) fail(`docked ${arrivals.length} times`)
  // A pilot who crashed is recovered and towed to a port, and billed for it (#54). What that costs is
  // checked where it is worked out; here it has only to end at one of the two ports, once, and solvent.
  const crashed = (end.recoveries?.length ?? 0) > (before.recoveries?.length ?? 0)
  if (crashed) {
    did.crashes++
    if (!manualRun) fail('recovered from a crash on a trip nobody flew by hand')
    if (end.planetId !== c.to && end.planetId !== c.from) fail(`towed to ${end.planetId}`)
    return done(JSON.stringify(['crashed', end.planetId]), 0, stops)
  }
  if (end.planetId !== c.to) fail(`docked at ${end.planetId}`)
  if (end.day !== before.day + afterBooking.journey!.gameDays) fail(`day ${end.day}, booked to arrive on ${before.day + afterBooking.journey!.gameDays}`)
  const fines = (arrivals[0]?.fines ?? []).reduce((sum, f) => sum + f.charged, 0)
  if (!manualRun && fines > 0) fail(`fined ${fines} cr on autopilot`)
  if (chill) {
    // On the chill rules everything paid on the way is a ledger entry: the approved fuel stop, a top-up, a repair.
    const had = new Set(afterBooking.ledger.entries.map((e) => e.id))
    const added = end.ledger.entries.filter((e) => !had.has(e.id))
    const onTheWay = -added.reduce((sum, e) => sum + e.amount, 0)
    const finesListed = added.some((e) => e.id.startsWith('fine@'))
    if (end.credits !== afterBooking.credits - onTheWay - (finesListed ? 0 : fines)) {
      fail(`credits ${end.credits}, expected ${afterBooking.credits} - ${onTheWay} in the ledger since booking - ${finesListed ? 0 : fines} fines`)
    }
  } else if (end.credits !== afterBooking.credits - spent - fines) {
    fail(`credits ${end.credits}, expected ${afterBooking.credits} - ${spent} at stops - ${fines} fines (departure charged once)`)
  }
  did.pumped += end.ledger.entries.filter((e) => e.id.includes('/planned-fuel#')).length
  const stored = JSON.stringify(browser.stored)
  tab.session.beat()
  await settle()
  if (JSON.stringify(browser.stored) !== stored) fail('the save changed after docking')
  const summary = JSON.stringify([end.credits, end.planetId, end.day, end.ship.propulsionUnits, end.cargo, end.stats.tripsMade])
  return done(summary, fines, stops)
}

const ROADS = PLANETS.flatMap((a) => PLANETS.filter((b) => b.id !== a.id).map((b) => [a.id, b.id] as const))

/** One cell of the matrix: a road, a load and an hour of the day. */
interface Unit {
  id: string
  from: string
  to: string
  load: 'empty' | 'full'
  hour: 'quiet' | 'peak'
  seed: number
}

interface FlightLine {
  mode: Mode
  step: number
  fuelStops: boolean
  flightS: number
  fines: number
  stops: number
  did: Record<string, number>
}

interface UnitLine extends Unit {
  departs: number
  ship: string
  flights: FlightLine[]
  failures: string[]
  /** Widest difference in flight time between frame rates on the same trip, in seconds. */
  spreadS: number
  wallS: number
}

/** The lightest cab with the longest trailer: full of metals, no pair answers the helm more slowly. */
const MATRIX = { cab: 'kite', trailer: 'double' } as const

/** The first seed from `from` on whose journey leaves in the dead of night, or in a peak. */
function seedFor(hour: Unit['hour'], from: number): number {
  for (let seed = from; ; seed++) {
    const period = periodAt(departureHour(seed))
    if (hour === 'quiet' ? period === 'night' : period === 'morning-peak' || period === 'evening-peak') return seed
  }
}

const UNITS: Unit[] = ROADS.flatMap(([from, to], road) =>
  (['empty', 'full'] as const).flatMap((load) =>
    (['quiet', 'peak'] as const).map((hour) => ({
      id: `${from}:${to}/${load}/${hour}`, from, to, load, hour,
      seed: seedFor(hour, road * 1_000 + (hour === 'peak' ? 500 : 0) + (load === 'full' ? 250 : 0) + 1),
    })),
  ),
)

/** Eight flights of one unit. Six fly themselves; one is interrupted throughout; one has a wild pilot, crashes on. */
async function flyUnit(u: Unit): Promise<UnitLine> {
  const began = Date.now()
  const failures: string[] = []
  const flights: FlightLine[] = []
  let ship = ''
  const at = async (mode: Mode, step: number, fuelStops = false): Promise<Result> => {
    const c: Case = { from: u.from, to: u.to, seed: u.seed, mode, step, rig: { chill: true, ...MATRIX, load: u.load, fuelStops } }
    const name = `${u.from}:${u.to} mode=${mode} seed=${u.seed} step=${step} cab=${MATRIX.cab} trailer=${MATRIX.trailer} load=${u.load}${fuelStops ? ' fuel-stops' : ''}`
    let result: Result
    try {
      result = await fly(c)
    } catch (error) {
      result = { failures: [`${name}: threw ${String(error)}`], money: '', flightMs: 0, fines: 0, stops: 0 }
    }
    // A failure names everything needed to fly it again.
    failures.push(...result.failures.map((f) => f.replace(/^\S+ mode=\S+ seed=\S+ step=\S+/, name)))
    ship = result.ship || ship
    flights.push({ mode, step, fuelStops, flightS: Math.round(result.flightMs / 100) / 10, fines: result.fines, stops: result.stops, did: result.did ?? {} })
    return result
  }
  const same = (what: string, a: Result, b: Result, apartMs: number | null) => {
    if (a.money !== b.money) failures.push(`${u.id} seed=${u.seed}: ${what}: different result ${b.money} / ${a.money}`)
    if (apartMs !== null && Math.abs(a.flightMs - b.flightMs) > apartMs) failures.push(`${u.id} seed=${u.seed}: ${what}: flight time apart by ${(Math.abs(a.flightMs - b.flightMs) / 1000).toFixed(1)} s`)
  }
  // The same trip at three frame rates, the last a jittery one: same money, much the same time.
  const steady = await at('steady', 33)
  const slow = await at('steady', 250)
  const jitter = await at('steady', 0)
  same('step 250 against 33', steady, slow, toleranceMs(true))
  same('jittery frames against 33', steady, jitter, toleranceMs(true))
  const spreadS = Math.max(Math.abs(steady.flightMs - slow.flightMs), Math.abs(steady.flightMs - jitter.flightMs)) / 1000
  // Closed and opened again on the way: the same money.
  same('reloaded against watched', steady, await at('reload', 250), null)
  // A tank too small for the trip: the stop approved at booking is made with nobody at the helm.
  const dry = await at('steady', 100, true)
  same('fuel stop, reloaded against watched', dry, await at('reload', 250, true), null)
  await at('rough', 100)
  await at('chaos', 100)
  return { ...u, departs: departureHour(u.seed), ship, flights, failures, spreadS, wallS: Math.round((Date.now() - began) / 100) / 10 }
}

function readLines(file: string): UnitLine[] {
  if (!existsSync(file)) return []
  // A run stopped while writing leaves half a line: that unit is flown again, and nothing else is lost.
  return readFileSync(file, 'utf8').split('\n').flatMap((l) => {
    if (!l.trim()) return []
    try {
      return [JSON.parse(l) as UnitLine]
    } catch {
      return []
    }
  })
}

async function matrix(): Promise<void> {
  const out = arg('out')
  if (!out) throw new Error('--matrix needs --out file.jsonl')
  const [k, n] = (arg('part') ?? '0/1').split('/').map(Number)
  const limit = Number(arg('units') ?? Infinity)
  let flown = 0
  for (const [i, unit] of UNITS.entries()) {
    if (i % n !== k) continue
    // Read again each time: another part may be writing the same file.
    if (readLines(out).some((l) => l.id === unit.id)) continue
    if (flown >= limit) break
    const line = await flyUnit(unit)
    // After half a line, start a new one, so this unit is not lost with it.
    const written = existsSync(out) ? readFileSync(out, 'utf8') : ''
    const torn = written.length > 0 && !written.endsWith('\n')
    appendFileSync(out, `${torn ? '\n' : ''}${JSON.stringify(line)}\n`)
    flown++
    console.log(`${line.id} seed ${line.seed}: ${line.flights.length} flights in ${line.wallS} s, ${line.failures.length} failures, spread ${line.spreadS.toFixed(1)} s`)
  }
  console.log(`part ${k}/${n}: ${flown} units flown; ${readLines(out).length} of ${UNITS.length} in ${out}`)
}

function report(file: string): void {
  const lines = readLines(file)
  const flights = lines.flatMap((l) => l.flights.map((f) => ({ ...f, unit: l })))
  const count = <T,>(items: T[], key: (t: T) => string) => {
    const by = new Map<string, number>()
    for (const item of items) by.set(key(item), (by.get(key(item)) ?? 0) + 1)
    return [...by].sort().map(([name, c]) => `${name} ${c}`).join(', ')
  }
  const did = (name: string, of = flights) => of.reduce((sum, f) => sum + (f.did[name] ?? 0), 0)
  const roads = new Set(lines.map((l) => `${l.from}:${l.to}`))
  const whole = [...roads].filter((road) => lines.filter((l) => `${l.from}:${l.to}` === road).length === 4).length
  const hands = (f: FlightLine) => f.mode === 'chaos'
  const auto = flights.filter((f) => !hands(f))
  const failures = lines.flatMap((l) => l.failures)
  const widest = [...lines].sort((a, b) => b.spreadS - a.spreadS)[0]
  const flightS = flights.reduce((sum, f) => sum + f.flightS, 0)
  console.log(`Units: ${lines.length} of ${UNITS.length}. Roads with all four units: ${whole} of ${ROADS.length} (${roads.size} touched). Cab ${MATRIX.cab}, trailer ${MATRIX.trailer}, ${holdCapacity(largest(createNewGame().ship, MATRIX.cab, MATRIX.trailer))} bays.`)
  console.log(`By load: ${count(lines, (l) => l.load)}. By hour: ${count(lines, (l) => l.hour)}. Departure hours: quiet ${count(lines.filter((l) => l.hour === 'quiet'), (l) => periodAt(l.departs))}; peak ${count(lines.filter((l) => l.hour === 'peak'), (l) => periodAt(l.departs))}.`)
  const tonnes = (load: string) => lines.filter((l) => l.load === load).map((l) => Number(l.ship.split(' ')[0])).filter((t) => t > 0)
  for (const load of ['empty', 'full']) if (tonnes(load).length) console.log(`  ${load}: ${Math.min(...tonnes(load))} to ${Math.max(...tonnes(load))} t all up`)
  console.log(`Flights: ${flights.length} (${count(flights, (f) => `${f.mode}${f.fuelStops ? '+fuel-stop' : ''}@${f.step || 'jitter'}`)}). Flight time flown: ${(flightS / 3600).toFixed(1)} h.`)
  console.log(`Automatic flights (nobody takes the helm): ${auto.length}. Fines on them: ${auto.reduce((sum, f) => sum + f.fines, 0)} cr. Crashes on them: ${did('crashes', auto)}.`)
  console.log(`Reloads ${did('reload')}, pauses ${did('pause')}, hidden tabs ${did('hidden')}. Approved fuel stops made: ${did('pumped')} on ${flights.filter((f) => (f.did.pumped ?? 0) > 0).length} flights; ${did('tankKept')} fuel-stop flights had no depot near enough and flew on the ship's own tank.`)
  console.log(`By hand: ${flights.filter(hands).length} flights, ${did('manual')} or more takeovers, ${did('crashes')} ended in a crash and a tow, fines ${flights.filter(hands).reduce((sum, f) => sum + f.fines, 0)} cr.`)
  if (widest) console.log(`Widest flight-time difference between frame rates: ${widest.spreadS.toFixed(1)} s (${widest.id} seed ${widest.seed}). Over 5 s: ${lines.filter((l) => l.spreadS > 5).length} units; over 10 s: ${lines.filter((l) => l.spreadS > 10).length}.`)
  console.log(`Failures: ${failures.length} in ${lines.filter((l) => l.failures.length).length} units.`)
  const kinds = new Map<string, number>()
  for (const f of failures) {
    const kind = f.replace(/^.*?: /, '').replace(/[\d.]+/g, '#').slice(0, 90)
    kinds.set(kind, (kinds.get(kind) ?? 0) + 1)
  }
  for (const [kind, c] of [...kinds].sort((a, b) => b[1] - a[1])) console.log(`  ${c} x ${kind}`)
  for (const line of failures.slice(0, Number(arg('show') ?? 40))) console.log(`FAIL ${line}`)
  process.exit(failures.length === 0 ? 0 : 1)
}

async function main(): Promise<void> {
  const reportFile = arg('report')
  if (reportFile) return report(reportFile)
  if (flag('matrix')) return matrix()
  const full = process.argv.includes('--full')
  const failures: string[] = []
  let flights = 0, spread = 0, fines = 0, stops = 0
  const run = async (c: Case) => {
    flights++
    let result: Result
    try {
      result = await fly(c)
    } catch (error) {
      result = { failures: [`${c.from}:${c.to} mode=${c.mode} seed=${c.seed} step=${c.step}: threw ${String(error)}`], money: '', flightMs: 0, fines: 0, stops: 0 }
    }
    failures.push(...result.failures)
    fines += result.fines
    stops += result.stops
    return result
  }

  const only = arg('only')
  if (only) {
    const [from, to] = only.split(':')
    if (!PLANET_MAP[from] || !PLANET_MAP[to]) throw new Error('--only from:to')
    console.log(await run({ from, to, seed: Number(arg('seed') ?? 1), mode: (arg('mode') ?? 'steady') as Mode, step: Number(arg('step') ?? 250) }))
  } else {
    const seeds = Number(arg('seeds') ?? (full ? 4 : 1))
    for (const [road, [from, to]] of ROADS.entries()) {
      for (let k = 0; k < seeds; k++) {
        const seed = road * 100 + k + 1
        const at = (mode: Mode, step: number) => run({ from, to, seed, mode, step })
        // The same trip at two or more frame rates: same money, much the same time.
        for (const mode of ['steady', 'bare'] as const) {
          const steps = full ? (mode === 'bare' ? [16, 100, 1_000, 0] : [16, 33, 100, 250, 0]) : mode === 'bare' ? [1_000, 0] : [100, 250]
          const results = []
          for (const step of steps) results.push(await at(mode, step))
          const [first] = results
          if (mode === 'steady') {
            const reloaded = await at('reload', 250)
            if (reloaded.money !== first.money) failures.push(`${from}:${to} mode=reload seed=${seed} step=250: different result after reload ${reloaded.money} / ${first.money}`)
          }
          results.slice(1).forEach((other, i) => {
            const name = `${from}:${to} mode=${mode} seed=${seed} step=${steps[i + 1]} against step=${steps[0]}`
            if (other.money !== first.money) failures.push(`${name}: different result ${other.money} / ${first.money}`)
            const apart = Math.abs(other.flightMs - first.flightMs)
            // Flight time is last read one frame short of the dock.
            const allowed = mode === 'bare' ? 2 * Math.max(1_000, steps[i + 1], steps[0]) : toleranceMs(process.argv.includes('chill'))
            if (mode === 'steady') spread = Math.max(spread, apart)
            if (apart > allowed) failures.push(`${name}: flight time apart by ${(apart / 1000).toFixed(1)} s`)
          })
        }
        // Reloads, pauses and hidden tabs. The traffic differs, so only the promises are checked.
        for (const step of full ? [16, 33, 100] : [33]) await at('stop', step)
        for (const step of full ? [33, 250, 0] : [250]) {
          await at('rough', step)
          await at('chaos', step)
        }
      }
      if (full && road % 8 === 7) console.log(`... ${road + 1}/72 roads, ${flights} flights, ${failures.length} failures`)
    }
  }

  for (const line of failures.slice(0, Number(arg('show') ?? 60))) console.log(`FAIL ${line}`)
  console.log(`${flights} flights, ${failures.length} failures. Stops served ${stops}, fines ${fines} cr, widest flight-time spread between frame rates ${(spread / 1000).toFixed(2)} s.`)
  console.log(`Interruptions: ${did.reload} reloads, ${did.pause} pauses, ${did.hidden} hidden tabs, ${did.manual} or more takeovers by hand. Crashes by hand, recovered: ${did.crashes}. Approved fuel stops made: ${did.pumped}${did.tankKept ? ` (${did.tankKept} trips had no depot near enough and kept the usual tank)` : ''}.`)
  console.log(`Note: ${setBack.count} reloads without a save brought the ship back short, by at most ${setBack.most.toFixed(0)} m.`)
  process.exit(failures.length === 0 ? 0 : 1)
}

void main()
