/**
 * Checks for the Space Patrol as part of the game: the real session over the
 * real stores, with the ship flown past a patrol by hand. The rules themselves
 * are checked in verify-stops.ts. Run as part of `npm run verify`.
 */
import { press, NOTHING_HELD, canFlyManually } from '../src/flight/manual'
import { SAVE_KEY } from '../src/data/gameData'
import {
  advanceFlight,
  bookStop,
  hullIsClear,
  laneNeighbours,
  readFlight,
  readRoadside,
  requestExit,
  type FineReceipt,
  type ManoeuvreStage,
  type RoadVehicle,
} from '../src/flight'
import { createNewGame } from '../src/services/gameService'
import { bookJourney, journeyRoute } from '../src/services/journeyService'
import { journeyPatrols } from '../src/services/patrolService'
import { stationBusy } from '../src/services/radioService'
import type { GameState } from '../src/types/game'
import { Browser, copy, same, settle, type Tab } from './verify-journey'
import { Highway } from './verify-manual'

type Check = (cond: boolean, label: string) => void

const FLAT_OUT = { cruiseSpeed: 400 }
/** Every stage a save can catch the ship in. Once it is back in the lanes the autopilot simply has it. */
const STAGES: ManoeuvreStage[] = ['lining-up', 'leaving', 'holding', 'waiting', 'merging']
const DAY_MS = 24 * 60 * 60 * 1000

const finesIn = (s: GameState): string[] => s.log.filter((l) => l.icon === '🚓').map((l) => l.text)
const stageOf = (s: GameState): ManoeuvreStage | null => s.journey?.roadside.manoeuvre?.stage ?? null

/** A fast ship on a day when a patrol sits early enough on the road to be pulled over beside it. */
function speeder(credits = 1_200, late = false): GameState {
  for (let day = 1; day < 400; day++) {
    const game = createNewGame()
    const ready: GameState = { ...game, day, credits, ship: { ...game.ship, engineLevel: 5 } }
    const booked = bookJourney(ready, 'ironreach', 1)
    const journey = booked.state.journey
    if (!journey) throw new Error(booked.error)
    const route = journeyRoute(journey)
    const open = route.profile[2]
    const [patrol] = journeyPatrols(route, journey)
    if (!patrol) continue
    const along = (patrol.distance - open.startDistance) / (open.endDistance - open.startDistance)
    if (late ? along > 0.75 && along < 0.8 : along > 0.2 && along < 0.4) return ready
  }
  throw new Error('no such day')
}

/** Every save written, so what is in one can be checked against itself. */
function watchWrites(browser: Browser): GameState[] {
  const writes: GameState[] = []
  const put = browser.storage.setItem.bind(browser.storage)
  browser.storage.setItem = (key, value) => {
    put(key, value)
    if (key === SAVE_KEY) writes.push(JSON.parse(value) as GameState)
  }
  return writes
}

async function depart(game: GameState) {
  const browser = new Browser()
  const writes = watchWrites(browser)
  const tab = await browser.tab()
  tab.session.replace(game)
  if (!tab.session.bookJourney('ironreach').ok) throw new Error('not booked')
  return { browser, writes, tab, credits: tab.game.credits }
}

/** Flies on, at the controls whenever they are to be had, until docked or told to stop. */
function drive(tab: Tab, until: (s: GameState) => boolean = () => false, hands = true, ms = 400_000): void {
  for (let t = 0; t < ms && tab.game.journey && !until(tab.game); t += 100) {
    const { journey } = tab.game
    if (hands && journey.control === 'autopilot' && !journey.roadside.manoeuvre && !journey.roadside.patrol.receipts.length) {
      tab.session.setManualControl(true)
    }
    tab.browser.now += 100
    tab.session.tick(hands ? FLAT_OUT : {})
  }
}

export async function verifyPatrol(check: Check, long = false): Promise<void> {
  const quiet = console.error
  console.error = () => {}
  try {
    await verifyOneFine(check)
    await verifyReloads(check)
    await verifyOlderBuild(check)
    await verifyEdges(check)
    verifyAdapters(check)
    verifyRealTraffic(check, long)
  } finally {
    console.error = quiet
    Reflect.deleteProperty(globalThis, 'window')
  }
}

async function verifyOneFine(check: Check): Promise<void> {
  const start = speeder()
  const { tab, writes, credits } = await depart(start)
  drive(tab)
  await settle()
  const [arrival] = tab.arrivals
  const fine = arrival?.fines?.[0]
  check(
    arrival?.fines?.length === 1 && fine?.charged === 25 && fine.at === 'roadside' && tab.game.credits === credits - 25,
    `patrol: speeding past one in the real game costs ${fine?.charged} cr, once`,
  )
  check(
    finesIn(tab.game).length === 1 && finesIn(tab.game)[0] === 'Space Patrol fine: 25 cr for 360 m/s in a 300 m/s limit.',
    `patrol: the log has one line for it ("${finesIn(tab.game)[0]}")`,
  )
  const honest = await depart(start)
  drive(honest.tab, undefined, false)
  const plain = honest.tab.game
  const fined = tab.game
  check(
    honest.tab.arrivals[0]?.fines?.length === 0 &&
      same(
        { ...fined, credits: 0, revision: 0, createdAt: 0, updatedAt: 0, log: fined.log.filter((l) => l.icon !== '🚓') },
        { ...plain, credits: 0, revision: 0, createdAt: 0, updatedAt: 0 },
      ),
    'patrol: nothing else in the save differs from a law-abiding flight: profit, cargo, contracts, markets and day',
  )
  const paidFor = (s: GameState) => (s.journey?.roadside.patrol.receipts ?? []).reduce((sum, r) => sum + r.charged, 0)
  check(
    writes.filter((s) => s.journey).every((s) => s.credits + paidFor(s) === credits && finesIn(s).length === (paidFor(s) ? 1 : 0)),
    `patrol: in every one of ${writes.length} saves the credits, the receipt and the log line agree`,
  )

  // Who has the ship, and what is refused meanwhile.
  const stopped = await depart(start)
  drive(stopped.tab, (s) => stageOf(s) === 'holding')
  const { journey } = stopped.tab.game
  const held = journey!.flight.holdingStopId!
  check(
    journey!.control === 'autopilot' &&
      !stopped.tab.session.setManualControl(true).ok &&
      !stopped.tab.session.releaseStop(held).ok &&
      stopped.tab.game.journey!.control === 'autopilot' &&
      stationBusy(journey!),
    'patrol: during a stop the controls, the Continue button and the radio cannot cut it short',
  )
  check(
    same(stopped.browser.stored.journey!.roadside, journey!.roadside) && stopped.browser.stored.credits === credits - 25,
    'patrol: the stop is saved as soon as the fine is taken',
  )
  stopped.tab.session.setJourneyPaused(true)
  stopped.browser.now += DAY_MS
  stopped.tab.session.tick()
  check(stageOf(stopped.tab.game) === 'holding', 'patrol: a pause holds the patrol stop too')
}

async function verifyReloads(check: Check): Promise<void> {
  const start = speeder()
  const outcomes: string[] = []
  for (const stage of STAGES) {
    // Closed for a moment, and for a day.
    for (const away of [50, DAY_MS]) {
      const { browser, tab, credits } = await depart(start)
      drive(tab, (s) => stageOf(s) === stage)
      tab.session.handOver()
      const reached = stageOf(tab.game) !== null
      await settle()
      browser.now += away
      const next = await browser.tab()
      drive(next, undefined, false)
      await settle()
      const s = next.game
      if (reached && !s.journey && credits - s.credits === 25 && finesIn(s).length === 1 && next.arrivals[0]?.fines?.length === 1) {
        outcomes.push(stage)
      }
    }
  }
  check(
    outcomes.length === STAGES.length * 2,
    `patrol: reloading at every stage, for a moment or a day, neither loses nor repeats the fine (${outcomes.length}/${STAGES.length * 2})`,
  )

  // Handing over the moment it is confirmed does not get out of it.
  const { browser, tab, credits } = await depart(start)
  drive(tab, (s) => s.journey!.roadside.patrol.offence !== null)
  tab.session.setManualControl(false)
  await settle()
  const other = await browser.tab()
  drive(other, undefined, false)
  // The first tab is behind now. It must reload, not bill again.
  tab.session.tick(FLAT_OUT)
  await settle()
  await settle()
  check(
    other.game.credits === credits - 25 && tab.game.credits === credits - 25 && finesIn(browser.stored).length === 1,
    'patrol: handing over, or a second tab, still means one stop and one fine',
  )
}

/**
 * A tab left open on a build from before patrols reads this save, keeps the
 * parts of a journey it knows, and writes it back.
 */
async function verifyOlderBuild(check: Check): Promise<void> {
  const start = speeder()
  const strip = (browser: Browser, change: (s: GameState) => void = () => {}) => {
    const saved = browser.stored
    Reflect.deleteProperty(saved.journey!, 'roadside')
    change(saved)
    saved.revision++
    browser.storage.items.set(SAVE_KEY, JSON.stringify(saved))
  }
  let most = 0
  let docked = 0
  let agreed = 0
  let flights = 0
  for (const stage of STAGES) {
    for (const continued of [false, true]) {
      const { browser, tab, credits } = await depart(start)
      drive(tab, (s) => stageOf(s) === stage)
      tab.session.handOver()
      await settle()
      strip(browser, (s) => {
        // The older deck offers a plain Continue at any stop.
        const flight = s.journey!.flight
        if (continued && flight.holdingStopId) {
          s.journey!.flight = advanceFlight(journeyRoute(s.journey!), flight, 0, { releaseStopId: flight.holdingStopId }).state
        }
      })
      const next = await browser.tab()
      drive(next, undefined, false)
      await settle()
      flights++
      most = Math.max(most, credits - next.game.credits)
      if (!next.game.journey) docked++
      if (credits - next.game.credits === 25 * finesIn(next.game).length) agreed++
    }
  }
  check(
    most === 25 && docked === flights && agreed === flights,
    `patrol: an older build dropping the record at any stage never leads to a second charge, or to a stuck ship (${flights} flights, ${most} cr at most)`,
  )

  // The record comes back without its receipt, but with the offence still open.
  const { browser, tab, credits } = await depart(start)
  drive(tab, (s) => stageOf(s) === 'merging')
  tab.session.handOver()
  await settle()
  const saved = browser.stored
  const { patrol } = saved.journey!.roadside
  const [paid] = patrol.receipts
  patrol.receipts = []
  patrol.offence = { id: paid.offenceId, patrolId: paid.patrolId, speed: paid.speed, speedLimit: 300, distance: 1 }
  browser.storage.items.set(SAVE_KEY, JSON.stringify(saved))
  const next = await browser.tab()
  drive(next, undefined, false)
  check(next.game.credits === credits - 25, 'patrol: a served stop counts as paid, even if its receipt has gone missing')

  // A new offence after the record was lost is a new offence.
  const again = await depart(start)
  drive(again.tab, (s) => stageOf(s) === 'merging')
  again.tab.session.handOver()
  await settle()
  strip(again.browser)
  const after = await again.browser.tab()
  check(
    after.game.journey!.roadside.patrol.offences === 1,
    'patrol: offences carry on numbering from the stops on the flight, so a later one is not mistaken for this one',
  )
}

async function verifyEdges(check: Check): Promise<void> {
  // No room left to stop.
  const near = await depart(speeder(1_200, true))
  drive(near.tab, (s) => stageOf(s) === 'to-port')
  const escorted = stageOf(near.tab.game) === 'to-port'
  near.tab.session.handOver()
  await settle()
  near.browser.now += DAY_MS
  const home = await near.browser.tab()
  await settle()
  const fines = home.arrivals[0]?.fines ?? []
  check(
    escorted && !home.game.journey && near.credits - home.game.credits === 25 && fines.length === 1 && fines[0].at === 'port',
    'patrol: caught too near the port, in a tab then hidden for a day, the fine is taken once on docking',
  )
  const { log } = home.game
  const landed = log.findIndex((l) => l.icon === '🚀')
  const billed = log.findIndex((l) => l.icon === '🚓')
  check(
    landed >= 0 && billed === landed + 1 && log[landed].day === log[billed].day,
    'patrol: a fine paid at the port is logged on the day the ship docked, before the arrival',
  )

  // Nothing to spare: fuel out of Ironreach costs more than would be left.
  const rich = speeder()
  const fuel = 1_200 - (await depart(rich)).tab.game.credits
  const poor = await depart({ ...rich, credits: fuel + 26 })
  drive(poor.tab)
  await settle()
  const receipt: FineReceipt | undefined = poor.tab.arrivals[0]?.fines?.[0]
  check(
    receipt?.charged === 0 && receipt.assessed === 25 && poor.tab.game.credits === 26 && finesIn(poor.tab.game)[0].includes('No fine'),
    'patrol: a pilot who needs the money for fuel gets a warning, logged as one',
  )

  // The same few credits, with the fuel to leave already in the tank.
  const fuelled = await depart({ ...rich, credits: 26, ship: { ...rich.ship, propulsionUnits: 30 } })
  drive(fuelled.tab)
  await settle()
  const paid = fuelled.tab.arrivals[0]?.fines?.[0]
  const { credits: left, ship } = fuelled.tab.game
  check(
    paid?.charged === 25 && left === 1 && ship.propulsionUnits > 0 &&
      fuelled.tab.arrivals[0].fuel?.carriedForward === ship.propulsionUnits,
    `patrol: with ${ship.propulsionUnits} units of prepaid fuel in the tank, the same pilot pays the fine, and the fuel is untouched`,
  )

  // Storage fills up just as the fine is taken.
  const full = await depart(rich)
  drive(full.tab, (s) => stageOf(s) === 'leaving')
  await settle()
  full.browser.storage.full = true
  drive(full.tab, (s) => stageOf(s) === 'merging')
  await settle()
  full.browser.storage.full = false
  const kept = full.browser.stored
  const back = await full.browser.tab()
  drive(back, undefined, false)
  check(
    kept.credits === full.credits && back.game.credits === full.credits - 25 && finesIn(back.game).length === 1,
    'patrol: a save that failed as the fine was taken keeps neither half of it, and it is taken once on the retry',
  )
}

function verifyAdapters(check: Check): void {
  const vehicle = (v: Partial<RoadVehicle>): RoadVehicle => ({
    lane: 2,
    lateral: 30,
    distance: 5_000,
    speed: 150,
    length: 120,
    opposing: false,
    ...v,
  })
  const near = laneNeighbours([
    vehicle({}),
    vehicle({ lane: 2, lateral: 14 }),
    vehicle({ lane: null }),
    vehicle({ opposing: true, lateral: -150 }),
  ])
  check(
    same(near.map((n) => n.lane), [2, 2, 1]) && near[0].length === 120,
    'patrol: published traffic becomes lane neighbours: oncoming and off-road left out, a lane-changer counted in both lanes',
  )

  // A stopped ship is out of every lane as far as traffic is concerned.
  const game = bookJourney(speeder(), 'ironreach', 1).state
  const route = journeyRoute(game.journey!)
  const cruising = advanceFlight(route, game.journey!.flight, 20_000).state
  const readout = readFlight(route, cruising)
  readout.roadside = readRoadside(route, [], cruising, game.journey!.roadside)
  const shoulder = { ...cruising, lateral: 66 }
  const parked = readFlight(route, shoulder)
  parked.roadside = readRoadside(route, [], shoulder, copy(game.journey!.roadside))
  check(
    !readout.roadside.hullClear && hullIsClear(route, shoulder) && parked.roadside.hullClear,
    'patrol: a ship on the shoulder is reported clear of the lanes, for traffic to pass',
  )
  check(
    bookStop(route, cruising, { id: 'x', distance: cruising.distance + 100 }).ok === false &&
      requestExit(route, cruising, game.journey!.roadside, 'nowhere').ok === false,
    'patrol: the stop rules are the ones exported by the flight model',
  )
}

/** Pull-overs among the vehicles the player sees, a frame at a time as the flight deck does it. */
function verifyRealTraffic(check: Check, long: boolean): void {
  interface Outcome {
    h: Highway
    stages: Set<string>
    port: boolean
    waitMs: number
    passed: number
  }
  /** Flat out by hand until stopped. `away` closes the tab for that long when the stage is reached. */
  const pullOver = (day: number, density: 'normal' | 'busy', from = 'eden', away?: { stage: ManoeuvreStage; ms: number }): Outcome | null => {
    const h = new Highway(from, from === 'eden' ? 'ironreach' : 'eden', day, day, 5, { density })
    if (journeyPatrols(h.road, h.state.journey!).length === 0) return null
    const out: Outcome = { h, stages: new Set(), port: false, waitMs: 0, passed: 0 }
    let left = away
    const beside = new Set<number>()
    for (let n = 0; n < 12_000 && h.state.journey; n++) {
      const { roadside, control } = h.state.journey
      if (control === 'autopilot' && !roadside.manoeuvre && !roadside.patrol.receipts.length && canFlyManually(h.road, h.flight.distance)) {
        h.control('manual')
        h.held = press(NOTHING_HELD, 'KeyW', 'faster')
        // The passing lane is the only way to keep up speed in thick traffic.
        if (h.helm) h.helm = { ...h.helm, lane: 0 }
      }
      const stage = roadside.manoeuvre?.stage
      if (stage) out.stages.add(stage)
      if (stage === 'to-port') out.port = true
      if (stage === 'waiting') out.waitMs += 33
      if (stage === 'holding' || stage === 'waiting') {
        for (const v of h.vehicles) {
          if (v.opposing || v.lane === null) continue
          if (v.distance < h.flight.distance) beside.add(v.id)
          else if (beside.delete(v.id)) out.passed++
        }
      }
      let frame = 33
      if (left && stage === left.stage) {
        frame += left.ms
        left = undefined
      }
      h.step(frame)
    }
    return out
  }
  const safe = ({ h }: Outcome) => h.overlaps === 0 && h.jumps === 0 && h.director.traffic!.nudges === 0 && !h.state.journey
  const once = ({ h }: Outcome) => h.fined === 25 && finesIn(h.state).length === 1
  const show = (runs: Outcome[]) =>
    `closest ${Math.min(...runs.map((r) => r.h.closest)).toFixed(0)} m; overlaps ${runs.reduce((n, r) => n + r.h.overlaps, 0)}, shoves ${runs.reduce((n, r) => n + r.h.director.traffic!.nudges, 0)}, jumps ${runs.reduce((n, r) => n + r.h.jumps, 0)}`

  const runs: Outcome[] = []
  for (let day = 1; runs.length < (long ? 120 : 14) && day < 400; day++) {
    const run = pullOver(day, day % 3 ? 'busy' : 'normal', day % 2 ? 'eden' : 'ironreach')
    if (run && run.h.fined > 0) runs.push(run)
  }
  const shoulder = runs.filter((r) => r.stages.has('merging'))
  const port = runs.filter((r) => r.port)
  const longest = Math.max(...shoulder.map((r) => r.waitMs))
  check(
    shoulder.length >= 6 && shoulder.every(safe) && shoulder.every(once) && shoulder.some((r) => r.passed > 0),
    `patrol: in real traffic ${shoulder.length} ships are stopped and rejoin, vehicles flying on past, nothing touched or shoved (${show(shoulder)}, longest wait ${(longest / 1000).toFixed(1)} s)`,
  )
  check(
    port.length > 0 && port.every(safe) && port.every(once),
    `patrol: in real traffic ${port.length} ships caught too near the port are seen to the dock and pay there (${port.length ? show(port) : 'none'})`,
  )

  const day = [...Array(200).keys()].find((d) => d > 0 && d % 2 && pullOver(d, 'busy')?.stages.has('merging'))!
  const hidden = STAGES.flatMap((stage) => [3_000, 40_000, DAY_MS].map((ms) => pullOver(day, 'busy', 'eden', { stage, ms })!))
  check(
    hidden.every(safe) && hidden.every(once),
    `patrol: a tab hidden at any stage, for seconds or a day, comes back to real traffic with one fine and no contact (${hidden.length} flights, ${show(hidden)})`,
  )
}
