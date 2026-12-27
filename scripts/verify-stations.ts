/**
 * Checks for service stops as part of the game: the real session over the real
 * stores, calling at the stop on the Eden and Ironreach highway, and once at
 * every other stop there is. How the ship leaves and rejoins the road is
 * checked in verify-stops.ts. Run as part of `npm run verify`.
 */
import { PLANETS } from '../src/data/gameData'
import {
  advanceRoadside,
  createFlight,
  createRoadside,
  hullIsClear,
  leaveBerth,
  planFlight,
  type FlightRoute,
  type ManoeuvreStage,
  type Neighbours,
  type RoadsideState,
} from '../src/flight'
import { canFlyManually } from '../src/flight/manual'
import { createNewGame } from '../src/services/gameService'
import { bookJourney, journeyRoute } from '../src/services/journeyService'
import { stationBusy } from '../src/services/radioService'
import { fuelOffer, repairOffer } from '../src/services/serviceStop'
import { DETOUR_MS, berthOf, leaveStation, requestStation, stationsOn, stopSells } from '../src/services/stationService'
import type { GameState } from '../src/types/game'
import { Browser, same, settle, type Tab } from './verify-journey'
import { Highway } from './verify-manual'

type Check = (cond: boolean, label: string) => void

/** Every stage a save can catch the ship in. Once it is back in the lanes the autopilot simply has it. */
const STAGES: ManoeuvreStage[] = ['lining-up', 'leaving', 'holding', 'waiting', 'merging']
const DAY_MS = 24 * 60 * 60 * 1000
const EXIT = 'exit-1'

/** An unbroken stream past the berth at cruising speed: no gap until the ship has waited its turn. */
const BUSY: Neighbours = (ship) =>
  ship.holdingStopId === null
    ? []
    : Array.from({ length: 40 }, (_, i) => ({ lane: 2, distance: ship.distance + (i - 35) * 150, speed: 240, length: 100 }))

const stageOf = (s: GameState): ManoeuvreStage | null => s.journey?.roadside.manoeuvre?.stage ?? null
const plan = (from: string, to: string): FlightRoute => {
  const planned = planFlight(from, to)
  if (!planned.ok) throw new Error(planned.reason)
  return planned.route
}

async function depart(from = 'eden') {
  const browser = new Browser()
  const tab = await browser.tab()
  tab.session.replace({ ...createNewGame(), planetId: from })
  if (!tab.session.bookJourney(from === 'eden' ? 'ironreach' : 'eden').ok) throw new Error('not booked')
  return { browser, tab, booked: tab.game }
}

interface Flown {
  manual?: boolean
  neighbours?: Neighbours
  /** Leave the berth on reaching it. On unless told otherwise. */
  leave?: boolean
  until?: (s: GameState) => boolean
}

/** Flies on until docked or told to stop. False if it never got there. */
function drive(tab: Tab, { manual, neighbours, leave = true, until = () => false }: Flown = {}): boolean {
  for (let t = 0; t < 400_000; t += 100) {
    const { journey } = tab.game
    if (!journey || until(tab.game)) return true
    if (manual && journey.control === 'autopilot' && !journey.roadside.manoeuvre) tab.session.setManualControl(true)
    if (leave && berthOf(journey)) tab.session.leaveStation()
    tab.browser.now += 100
    tab.session.tick(manual ? { lane: 0 } : {}, neighbours)
  }
  return false
}

/** The save without the bookkeeping, for comparing one flight with another. */
const settled = (s: GameState) => ({ ...s, revision: 0, createdAt: 0, updatedAt: 0 })

export async function verifyStations(check: Check, long = false): Promise<void> {
  const quiet = console.error
  console.error = () => {}
  try {
    verifyPlaces(check)
    await verifyVisits(check)
    await verifyEveryStop(check)
    await verifyBerth(check)
    await verifyReloads(check)
    verifyRealTraffic(check, long)
  } finally {
    console.error = quiet
    Reflect.deleteProperty(globalThis, 'window')
  }
}

/** How much later than its timetable a ship docks for calling at a stop and leaving at once. */
function detour(route: FlightRoute, exitId: string): number {
  let flight = createFlight(route)
  let roadside: RoadsideState = { ...createRoadside(), request: exitId }
  const input = { control: 'autopilot' as const, wallet: { credits: 0, fuelReserve: 0 } }
  while (!flight.docked && flight.elapsedMs < route.scheduledMs * 2) {
    const left = leaveBerth(roadside)
    // Long strides, but for the visit itself, where one would keep the ship waiting at the berth.
    const step = advanceRoadside(route, [], flight, left.ok ? left.roadside : roadside, roadside.manoeuvre ? 100 : 1_000, input)
    flight = step.flight
    roadside = step.roadside
  }
  return flight.elapsedMs - route.scheduledMs
}

function verifyPlaces(check: Check): void {
  const out = plan('eden', 'ironreach')
  const back = plan('ironreach', 'eden')
  const [there] = stationsOn(out)
  const [here] = stationsOn(back)
  check(
    stationsOn(out).length === 1 &&
      same(there.services, ['fuel', 'garage']) &&
      here.name === there.name &&
      Math.abs(there.exit.distance + here.exit.distance - out.length) < out.length * 0.1,
    `stations: ${there.name} has a depot and a garage, about the same place from either end`,
  )
  const every = PLANETS.flatMap((a) => PLANETS.filter((b) => b !== a).map((b) => plan(a.id, b.id)))
  check(
    every.every((route) => stationsOn(route).every((s) => route.exits.includes(s.exit) && s.berthDistance < route.length)),
    'stations: every stop on every road is at an exit that road has',
  )
  const bare = bookJourney({ ...createNewGame(), credits: 9_999, planetId: 'nextera' }, 'telos', 1).state
  const refused = requestStation(bare, EXIT)
  check(
    bare.journey !== null && refused.state === bare && refused.error === 'There is no stop at that exit.',
    'stations: an exit with nothing built at it cannot be asked for',
  )
  const flown = every.flatMap((route) => stationsOn(route).map((stop) => detour(route, stop.exitId)))
  check(
    flown.length === 66 && flown.every((ms) => Math.abs(ms - DETOUR_MS) < 200),
    `stations: the time a call is said to add is the time it takes, flown at all ${flown.length} stops (${Math.min(...flown) / 1000} to ${Math.max(...flown) / 1000} s, said to be ${DETOUR_MS / 1000} s)`,
  )
}

async function verifyVisits(check: Check): Promise<void> {
  // Never asked for: nothing happens, whatever is going by.
  const past = await depart()
  let opened = false
  drive(past.tab, { until: (s) => (opened ||= s.journey?.roadside.manoeuvre != null || berthOf(s.journey) !== null, false) })
  const plain = past.tab.game
  check(
    !opened && !plain.journey && past.booked.credits === plain.credits,
    'stations: flying by hands-free never leaves the road or opens a berth',
  )

  for (const from of ['eden', 'ironreach']) {
    const direct = await depart(from)
    drive(direct.tab)
    for (const manual of [false, true]) {
      const { tab } = await depart(from)
      drive(tab, { manual, until: (s) => s.journey!.flight.standardMs > 15_000 })
      const control = tab.game.journey!.control
      const asked = tab.session.requestStation(EXIT).ok
      let last = 0
      let backwards = false
      let berthed = 0
      let clear = true
      let handed = false
      const home = drive(tab, {
        manual,
        until: (s) => {
          const { flight, roadside, control: now } = s.journey!
          if (flight.distance < last) backwards = true
          last = flight.distance
          if (stageOf(s) === 'holding') {
            berthed++
            clear &&= hullIsClear(journeyRoute(s.journey!), flight)
          }
          if (roadside.manoeuvre?.stage === 'merging') handed = now === 'autopilot'
          return false
        },
      })
      check(
        control === (manual ? 'manual' : 'autopilot') &&
          asked && home && berthed > 0 && clear && !backwards && handed &&
          same(settled(tab.game), settled(direct.tab.game)),
        `stations: from ${from}, asked for ${manual ? 'by hand' : 'on autopilot'}: in, nothing bought, out on autopilot, and the save docks exactly as if it had flown straight by`,
      )
    }
  }

  // Second thoughts, and asking too late.
  const { tab } = await depart()
  drive(tab, { until: (s) => s.journey!.flight.standardMs > 15_000 })
  const wrong = tab.session.requestStation('exit-9')
  const twice = tab.session.requestStation(EXIT).ok && tab.session.requestStation(EXIT).ok
  drive(tab, { until: (s) => stageOf(s) === 'lining-up' })
  const cancelled = tab.session.cancelStation().ok && !tab.session.cancelStation().ok
  const [station] = stationsOn(journeyRoute(tab.game.journey!))
  drive(tab, { until: (s) => stageOf(s) === 'leaving' || s.journey!.flight.distance > station.exit.distance + 10 })
  const flewBy = stageOf(tab.game) !== 'leaving' && tab.game.journey!.flight.stops.length === 0
  const late = tab.session.requestStation(EXIT)
  drive(tab)
  check(
    !wrong.ok && twice && cancelled && flewBy && !late.ok && !tab.game.journey,
    `stations: a request can be repeated or cancelled up to the slip road; past it the answer is "${late.message}"`,
  )
}

/** Books every directed journey, calls at its stop if it has one, buys at both counters and docks. */
async function verifyEveryStop(check: Check): Promise<void> {
  let calls = 0
  let bare = 0
  const wrong: string[] = []
  for (const from of PLANETS) {
    for (const to of PLANETS) {
      if (from === to) continue
      const browser = new Browser()
      const tab = await browser.tab()
      const fresh = createNewGame()
      tab.session.replace({
        ...fresh,
        planetId: from.id,
        credits: 5_000,
        ship: { ...fresh.ship, engineCondition: 62 },
      })
      if (!tab.session.bookJourney(to.id).ok) throw new Error('not booked')
      const [stop] = stationsOn(journeyRoute(tab.game.journey!))
      let ok = true
      if (stop) {
        ok = tab.session.requestStation(stop.exitId).ok
        while (tab.game.journey && !berthOf(tab.game.journey)) tab.fly(5_000, 5_000)
        const berth = berthOf(tab.game.journey)
        if (berth) {
          calls++
          const paid = tab.game.credits
          const fuel = fuelOffer(tab.game, berth.stopId)
          ok &&= fuel !== null && tab.session.buyFuel(berth.stopId, fuel.id).ok
          const repair = repairOffer(tab.game, berth.stopId)
          ok &&= repair !== null && tab.session.repairEngine(berth.stopId, repair.id).ok
          const spent = tab.game.receipts.reduce((sum, receipt) => sum + receipt.cost, 0)
          ok &&= tab.game.receipts.length === 2 && spent > 9 && paid - tab.game.credits === spent
          ok &&= tab.game.ship.engineCondition === 100
          ok &&= tab.session.leaveStation().ok
        } else ok = false
      } else bare++
      tab.fly(15 * 60_000, 5_000)
      ok &&= tab.game.journey === null && tab.game.planetId === to.id && tab.arrivals.length === 1
      ok &&= tab.game.ship.propulsionUnits === (stop ? 10 : 0)
      if (!ok) wrong.push(`${from.id} to ${to.id}`)
    }
  }
  check(
    wrong.length === 0 && calls === 66 && bare === 6,
    `stations: at every stop on the network the depot sells a pack and the garage repairs the engine, once each, and the ship docks where it was going (${calls} calls, ${bare} journeys too short for a stop${wrong.length ? `; wrong: ${wrong.join(', ')}` : ''})`,
  )
}

async function verifyBerth(check: Check): Promise<void> {
  const { browser, tab, booked } = await depart()
  tab.session.requestStation(EXIT)
  drive(tab, { until: (s) => stageOf(s) === 'lining-up' })
  const early = stopSells(tab.game.journey, `service:${EXIT}`, 'fuel')
  drive(tab, { until: (s) => berthOf(s.journey) !== null })
  const { stopId } = berthOf(tab.game.journey)!
  const { journey } = tab.game
  check(
    !early &&
      stopId === journey!.flight.holdingStopId &&
      stopSells(journey, stopId, 'fuel') &&
      stopSells(journey, stopId, 'garage') &&
      !stopSells(journey, 'service:exit-2', 'fuel'),
    'stations: the counters are open at the berth, for this stop and no other, and not on the way in',
  )
  const parkedAt = journey!.flight.distance
  tab.session.handOver()
  await settle()
  browser.now += 3 * DAY_MS
  const later = await browser.tab()
  drive(later, { leave: false, until: () => browser.now % 7 === 0 })
  later.fly(60_000)
  const resting = later.game
  check(
    berthOf(resting.journey) !== null &&
      resting.journey!.flight.distance === parkedAt &&
      resting.day === booked.day &&
      resting.credits === booked.credits &&
      same(resting.cargo, booked.cargo) &&
      same(resting.stats, booked.stats),
    'stations: three days away and a reload find the ship in its berth, the same calendar day, nothing charged',
  )
  check(
    !later.buy('food', 1).ok && !later.sell('food', 1).ok && !later.session.bookJourney('eden').ok,
    'stations: a berth is not a port: no market and no second departure',
  )
  check(
    !later.session.setManualControl(true).ok &&
      !later.session.releaseStop(stopId).ok &&
      !later.session.cancelStation().ok &&
      stationBusy(later.game.journey!),
    'stations: at the berth only Leave moves the ship, and the radio keeps quiet',
  )
  const left = later.session.leaveStation().ok
  check(
    left && berthOf(later.game.journey) === null && !stopSells(later.game.journey, stopId, 'garage'),
    'stations: the counters close as soon as the player leaves',
  )
}

async function verifyReloads(check: Check): Promise<void> {
  const direct = await depart()
  drive(direct.tab)
  const outcomes: string[] = []
  let waited = false
  for (const stage of STAGES) {
    for (const away of [50, DAY_MS]) {
      // Heavy traffic, so there is a wait for a gap to reload in.
      const { browser, tab } = await depart()
      tab.session.requestStation(EXIT)
      const reached = drive(tab, { neighbours: BUSY, until: (s) => stageOf(s) === stage })
      if (stage === 'waiting') {
        drive(tab, { neighbours: BUSY, until: (s) => (s.journey!.roadside.manoeuvre?.stageMs ?? 0) >= 3_000 })
        waited = stageOf(tab.game) === 'waiting'
      }
      const before = tab.game.journey!.flight
      tab.session.handOver()
      await settle()
      const next = await browser.tab()
      const { flight } = next.game.journey!
      const kept = Math.abs(flight.distance - before.distance) < 10 && flight.stops.length === before.stops.length
      browser.now += away
      const home = drive(next, { neighbours: BUSY })
      if (reached && kept && home && next.arrivals.length <= 1 && same(settled(next.game), settled(direct.tab.game))) {
        outcomes.push(stage)
      }
    }
  }
  check(
    waited && outcomes.length === STAGES.length * 2,
    `stations: in heavy traffic, reloading at every stage for a moment or a day ends docked: one stop, one trip charge, no free road (${outcomes.length}/${STAGES.length * 2})`,
  )

  // A tab on a build that has never heard of any of this.
  const { browser, tab } = await depart()
  tab.session.requestStation(EXIT)
  drive(tab, { until: (s) => berthOf(s.journey) !== null })
  tab.session.handOver()
  await settle()
  const saved = browser.stored
  Reflect.deleteProperty(saved.journey!, 'roadside')
  browser.storage.items.set('sorstar.save.v2', JSON.stringify(saved))
  const next = await browser.tab()
  next.fly(200, 100)
  const open = berthOf(next.game.journey) !== null
  check(
    open && drive(next) && same(settled(next.game), settled(direct.tab.game)),
    'stations: a berthed save that an older build wrote back still opens at the berth, and can leave',
  )
}

/** Visits among the vehicles the player sees, a frame at a time as the flight deck does it. */
function verifyRealTraffic(check: Check, long: boolean): void {
  interface Visit {
    h: Highway
    stages: Set<string>
    /** Frames in which any hull touched the ship's, port tugs and oncoming traffic included. */
    touched: number
    passed: number
    waitMs: number
    visited: boolean
  }
  const call = (i: number, away?: { stage: ManoeuvreStage; ms: number }): Visit => {
    const from = i % 2 ? 'eden' : 'ironreach'
    const h = new Highway(from, from === 'eden' ? 'ironreach' : 'eden', 1 + i * 3, i, i % 3 ? 5 : 0, {
      density: (['busy', 'normal', 'busy', 'sparse'] as const)[i % 4],
    })
    // Down the slip road at cruising speed.
    h.slide = 70
    const seen: Visit = { h, stages: new Set(), touched: 0, passed: 0, waitMs: 0, visited: false }
    const behind = new Set<number>()
    const manual = i % 4 < 2
    let hold = away
    h.state = requestStation(h.state, EXIT).state
    for (let n = 0; n < 12_000 && h.state.journey; n++) {
      const { roadside, control } = h.state.journey
      const stage = roadside.manoeuvre?.stage
      if (manual && control === 'autopilot' && !stage && canFlyManually(h.road, h.flight.distance)) {
        h.control('manual')
        // In the lane furthest from the exit.
        if (h.helm) h.helm = { ...h.helm, lane: 0 }
      }
      if (stage) seen.stages.add(stage)
      if (stage === 'waiting') seen.waitMs += 33
      if (stage === 'holding' && roadside.manoeuvre!.stageMs > 8_000) h.state = leaveStation(h.state).state
      if (stage === 'holding' || stage === 'waiting') {
        seen.visited = true
        for (const v of h.vehicles) {
          if (v.opposing || v.lane === null) continue
          if (v.distance < h.flight.distance) behind.add(v.id)
          else if (behind.delete(v.id)) seen.passed++
        }
      }
      let frame = 33
      if (hold && stage === hold.stage) {
        frame += hold.ms
        hold = undefined
      }
      h.step(frame)
      if (!h.state.journey) break
      const { distance, lateral } = h.flight
      for (const v of h.vehicles) {
        if (Math.abs(v.lateral - lateral) < 20 && Math.abs(v.distance - distance) < (v.length + 40) / 2) seen.touched++
      }
    }
    return seen
  }
  const clean = ({ h, touched }: Visit) =>
    touched === 0 && h.overlaps === 0 && h.jumps === 0 && h.director.traffic!.nudges === 0 && !h.state.journey
  const show = (visits: Visit[]) =>
    `closest ${Math.min(...visits.map((v) => v.h.closest)).toFixed(0)} m; touched ${visits.reduce((n, v) => n + v.touched, 0)}, shoves ${visits.reduce((n, v) => n + v.h.director.traffic!.nudges, 0)}, jumps ${visits.reduce((n, v) => n + v.h.jumps, 0)}`

  const visits = Array.from({ length: long ? 240 : 16 }, (_, i) => call(i))
  const made = visits.filter((v) => v.visited)
  check(
    visits.every(clean) && made.length > visits.length * 0.8 && made.some((v) => v.passed > 0),
    `stations: in real traffic, port tugs included, ${made.length} of ${visits.length} ships asked to stop do, the rest fly on, traffic keeps passing the berth and nobody is touched or shoved (${show(visits)}, longest wait ${(Math.max(...made.map((v) => v.waitMs)) / 1000).toFixed(1)} s)`,
  )
  const first = visits.findIndex((v) => v.visited)
  const hidden = STAGES.flatMap((stage) => [3_000, DAY_MS].map((ms) => call(first, { stage, ms })))
  check(
    hidden.every(clean) && hidden.every((v) => v.visited),
    `stations: a tab hidden at any stage of a visit comes back to real traffic, still visits once and docks (${hidden.length} flights, ${show(hidden)})`,
  )
}
