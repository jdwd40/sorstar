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
 */
import { PLANETS, PLANET_MAP, engineAtLevel } from '../src/data/gameData'
import { createNewGame } from '../src/services/gameService'
import { buyCommodity } from '../src/services/marketService'
import { routeNeed } from '../src/services/fuelService'
import { fuelOffer, repairOffer } from '../src/services/serviceStop'
import { berthOf, stationsOn } from '../src/services/stationService'
import { radioCall } from '../src/services/radioService'
import { journeyRoute } from '../src/services/journeyService'
import type { GameState } from '../src/types/game'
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

interface Case {
  from: string
  to: string
  seed: number
  mode: Mode
  /** Milliseconds a frame. 0 is a jittery frame rate. */
  step: number
}

interface Result {
  failures: string[]
  /** What the trip did to the save. Must not depend on frame rate. */
  money: string
  flightMs: number
  fines: number
  stops: number
}

/** What the interruptions actually did, over the whole run. */
const did = { reload: 0, pause: 0, hidden: 0, manual: 0, pumped: 0, tankKept: 0, crashes: 0 }
const setBack = { count: 0, most: 0 }

/** How far flight time through traffic may move with the frame rate. On keep-left roads the autopilot follows, and a merge taken a moment later is a different place in the queue. */
const TRAFFIC_TOLERANCE_MS = process.argv.includes('chill') ? 10_000 : 5_000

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

/** A trader about to leave: engine, tank, wear, money and hold all from the seed. */
function load(from: string, to: string, seed: number, mode: Mode): GameState {
  const r = random(seed * 7919)
  let s: GameState = { ...createNewGame(), planetId: from, contracts: [] }
  const engineLevel = Math.floor(r() * 6)
  const tank = r() < 0.5 ? 0 : Math.floor(r() * 61)
  s = { ...s, ship: { ...s.ship, engineLevel, propulsionUnits: tank, engineCondition: r() < 0.7 ? 100 : Math.floor(r() * 100) } }
  const hold = arg('load')
  const laden = r() < 0.5
  if (hold === 'full') {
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
  if (process.argv.includes('--fuel-stops')) s = { ...s, ship: { ...s.ship, tankUnits: Math.ceil(routeNeed(from, to, s.ship) * 0.7) } }
  // Some pilots have barely the fare, so a fine or a purchase has to be refused or cut down.
  const fare = Math.ceil(54 * engineAtLevel(engineLevel).fuelPerLy / 6)
  if (mode !== 'bare' && r() < 0.35) s = { ...s, credits: fare + Math.floor(r() * 12) }
  return s
}

async function fly(c: Case): Promise<Result> {
  const r = random(c.seed * 31 + c.step)
  const browser = new Browser()
  let tab: Tab = await browser.tab()
  const tabs: Tab[] = [tab]
  tab.session.replace(load(c.from, c.to, c.seed, c.mode))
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
  const done = (money = '', fines = 0, stops = 0): Result => ({ failures, money, flightMs, fines, stops })

  const trace = (what: string) => {
    if (process.argv.includes('--trace')) console.log(`  t=${(flightMs / 1000).toFixed(1)}s ${what}`)
  }

  // --rules chill books under the expansion's rules: keep-left roads (#44) and everything behind the switch.
  const chill = process.argv.includes('chill')
  let booked = tab.session.bookJourney(c.to, chill ? 'chill' : 'classic')
  if (!booked.ok && process.argv.includes('--fuel-stops')) {
    // No depot near enough for the small tank: this ship keeps the one it had.
    did.tankKept++
    tab.session.replace({ ...before, ship: { ...before.ship, tankUnits: createNewGame().ship.tankUnits } })
    booked = tab.session.bookJourney(c.to, chill ? 'chill' : 'classic')
  }
  if (!booked.ok) {
    fail(`booking refused: ${booked.message}`)
    return done()
  }
  const afterBooking = tab.game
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

async function main(): Promise<void> {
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
            const allowed = mode === 'bare' ? 2 * Math.max(1_000, steps[i + 1], steps[0]) : TRAFFIC_TOLERANCE_MS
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
