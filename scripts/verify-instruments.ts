/**
 * The cockpit's instruments (#91): what the dashboard says against the state it
 * says it about. Display logic only. Nothing here checks how the ship flies.
 */
import { COMMODITIES } from '../src/data/gameData'
import { HighwayDirector, askOfTraffic, laneNeighbours, liveEtaMs, routeConditions, type FlightReadout } from '../src/flight'
import {
  CARGO_ONE_COLUMN_PHONE,
  CARGO_ROWS,
  CARGO_ROWS_PHONE,
  FUEL_SEGMENTS,
  cargoReading,
  etaReading,
  fuelReading,
  oneLine,
  shortLine,
  speedReading,
  type EtaReading,
} from '../src/components/flight/cockpit/readings'
import { plannedStopLeftMs } from '../src/components/flight/cockpit/plannedStop'
import { PUMP_MS } from '../src/flight'
import { fuelOf, readFuel, routeNeed } from '../src/services/fuelService'
import { createNewGame } from '../src/services/gameService'
import { bookJourney, journeyRoute, syncJourney } from '../src/services/journeyService'
import { cargoUsed } from '../src/services/marketService'
import { migrate } from '../src/services/migrate'
import { holdCapacity } from '../src/services/shipService'
import type { Cargo, GameState } from '../src/types/game'
import { fmtClock, fmtUnits } from '../src/utils/format'
// The harness loads the services in an order they can start in. This one after it.
import './verify-manual'
import { flyCockpitReference } from './fixtures/cockpitFlight'
import { REFERENCE } from './verify-cockpit-flight'
import { shipTank } from '../src/services/serviceStop'

type Check = (ok: boolean, label: string) => void

const START = 1_700_000_000_000
const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T
const reload = (s: GameState): GameState => migrate(copy(s))
const NONE = Object.fromEntries(COMMODITIES.map((c) => [c.id, 0])) as unknown as Cargo
const hold = (cargo: Partial<Cargo>): Cargo => ({ ...NONE, ...cargo })

function verifyCargo(check: Check): void {
  const game = createNewGame()
  const bays = holdCapacity(game.ship)
  const all = hold(Object.fromEntries(COMMODITIES.map((c, n) => [c.id, n + 1])))
  const loads: [string, Cargo, number][] = [
    ['an empty hold', hold({}), bays],
    ['6 Food and 3 Water', hold({ food: 6, water: 3 }), bays],
    ['a full hold', hold({ metals: bays }), bays],
    ['all eight goods', all, 40],
    ['traded Fuel', hold({ fuel: 5, food: 2 }), bays],
  ]
  let good = 0
  const said: string[] = []
  for (const [name, cargo, capacity] of loads) {
    const state: GameState = { ...game, cargo }
    const folded = cargoReading(cargo, capacity, CARGO_ROWS)
    const phone = cargoReading(cargo, capacity, CARGO_ROWS_PHONE, CARGO_ONE_COLUMN_PHONE)
    const open = cargoReading(cargo, capacity)
    const used = cargoUsed(state)
    const listed = (r: typeof folded) => r.shown.reduce((sum, line) => sum + line.qty, 0) + r.moreBays
    // The same after the save has been written and read back, in flight.
    const booked = reload(bookJourney({ ...state, planetId: 'eden' }, 'aurelia', START, 'chill').state)
    const after = cargoReading(booked.cargo, capacity, CARGO_ROWS)
    const ok =
      folded.used === used && listed(folded) === used && listed(phone) === used && listed(open) === used && open.more === 0 &&
      phone.shown.length + (phone.more > 0 ? 1 : 0) <= CARGO_ROWS_PHONE && phone.used === used && phone.free === folded.free &&
      folded.used + folded.free === capacity && folded.shown.length + (folded.more > 0 ? 1 : 0) <= CARGO_ROWS &&
      folded.lines.every((line) => line.qty === cargo[line.id] && line.qty > 0) &&
      folded.lines.length === Object.values(cargo).filter((qty) => qty > 0).length &&
      booked.journey !== null && JSON.stringify(after) === JSON.stringify(folded)
    if (ok) good++
    said.push(`${name}: ${folded.lines.length === 0 ? 'Empty' : folded.shown.map((l) => `${l.name} ${l.qty}`).join(', ')}${folded.more ? `, +${folded.more} more (${folded.moreBays} bays)` : ''}, ${folded.used}/${capacity}, ${folded.free} free`)
  }
  check(good === loads.length, `instruments: the cargo list says what is in the hold, and its sum and free bays agree with the game before and after a reload. ${said.join('; ')}`)

  const some = cargoReading(hold({ food: 6, water: 3 }), bays)
  const taken = cargoReading(hold({ food: 6, water: 3, medicine: 2 }), bays)
  check(
    some.columns === 1 && cargoReading(all, 40).columns === 2 && cargoReading(all, 40, CARGO_ROWS_PHONE).more === 5 && cargoReading(hold({}), bays).lines.length === 0 &&
      taken.used === some.used + 2 && taken.free === some.free - 2 && taken.lines.some((l) => l.id === 'medicine' && l.qty === 2),
    'instruments: a load of up to three goods gets a line each, a mixed one goes two to a line, a phone lists three of eight and says five more, and cargo accepted on the way is on the list at once',
  )
}

interface Frame {
  state: GameState
  now: FlightReadout
  eta: EtaReading
  etaMs: number
}

/** A chill flight, autopilot all the way, with every frame's readout and what the instruments made of it. */
function fly(booked: GameState, frameMs: number, each: (frame: Frame, at: number) => GameState | void): GameState {
  let state = booked
  const journey = state.journey!
  const route = journeyRoute(journey)
  const conditions = routeConditions(route, journey.seed)
  const director = new HighwayDirector(route, journey.seed)
  let vehicles = director.follow(syncJourney(state, START).readout!)
  for (let at = START + frameMs; state.journey && at < START + 3_600_000; at += frameMs) {
    const moved = syncJourney(state, at, director.input(), laneNeighbours(vehicles, route.road))
    state = moved.state
    const now = moved.readout
    if (!now) break
    vehicles = director.follow(now, askOfTraffic(now, undefined))
    const etaMs = liveEtaMs(now, conditions)
    const paused = state.journey?.paused === true
    const eta = etaReading(now, etaMs, Math.round((etaMs - now.remainingMs) / 1000), paused, plannedStopLeftMs(state, now))
    state = each({ state, now, eta, etaMs }, at) ?? state
  }
  return state
}

function verifyFlight(check: Check): void {
  const game = createNewGame()
  // A tank too small for the trip, so a fuel stop is approved with the booking; and Fuel in the hold, which is not in the tank.
  const ship = { ...game.ship, tankUnits: Math.ceil(routeNeed('eden', 'telos', game.ship) * 0.7) }
  const start: GameState = { ...game, planetId: 'eden', ship, cargo: hold({ fuel: 5, food: 2 }) }
  const booked = bookJourney(start, 'telos', START, 'chill')
  const bare = bookJourney({ ...start, cargo: hold({}) }, 'telos', START, 'chill')
  let frames = 0
  let wrong = 0
  let zero = 0
  let slowed = 0
  let lower = 0
  let delayed = 0
  let least = Infinity
  let pumpLeft = Infinity
  let pumping = 0
  let pumpFrom = 0
  let parts = 0
  let part = 0
  let filled = 0
  let before: number | null = null
  const fuelSaid = new Set<string>()
  let restored = true
  let suspended = true
  const end = fly(booked.state, 100, ({ state, now, eta, etaMs }, at) => {
    frames++
    const speed = speedReading(now)
    const fuel = fuelReading(now.fuel)
    if (speed.speed !== Math.round(now.speed) || speed.limit !== now.speedLimit || speed.over !== Math.max(0, Math.round(now.speed) - now.speedLimit)) wrong++
    if ((speed.lower !== null) !== (now.upcomingLimit !== null && now.upcomingLimit.speedLimit < now.speedLimit)) wrong++
    if (speed.lower) lower++
    if (!fuel || !now.fuel || fuel.aboard !== now.fuel.aboard || fuel.capacity !== ship.tankUnits) wrong++
    else {
      fuelSaid.add(fuel.state)
      least = Math.min(least, fuel.aboard)
      if (fuel.aboard % 1 !== 0) {
        parts++
        if (part === 0 && Math.floor(fuel.aboard * 10) % 10 === 4) part = fuel.aboard
      }
      if (before !== null && fuel.aboard > before + 1) filled++
      before = fuel.aboard
      if ((fuel.lit === 0) !== (fuel.aboard <= 1e-6) || (fuel.lit === FUEL_SEGMENTS) !== (fuel.aboard >= fuel.capacity - 1e-6)) wrong++
    }
    // No clock at 0:00 while there is road left, and none at all while the ship waits on someone.
    if (!now.docked) {
      if (eta.kind === 'docked') wrong++
      if (eta.kind === 'countdown' && (eta.ms <= 0 || eta.ms !== etaMs || fmtClock(eta.ms) === '0:00')) zero++
      if (eta.kind === 'countdown' && eta.heldS > 0) delayed++
      // The planned stop ends by itself: a time left that only runs down, never Waiting.
      if (now.roadside?.atBerth) {
        if (eta.kind !== 'held' || eta.why !== 'Refuelling' || eta.releaseMs > PUMP_MS || eta.releaseMs > pumpLeft || eta.thenMs !== etaMs) wrong++
        else {
          pumpLeft = eta.releaseMs
          pumping++
          pumpFrom = Math.max(pumpFrom, eta.releaseMs)
        }
      } else if (eta.kind === 'held') wrong++
    }
    if (now.speed < now.speedLimit * 0.75 && now.phase === 'cruise') slowed++
    // A reload half way: the save read back says the same on every dial.
    if (frames === 600 && state.journey) {
      const back = reload(state)
      const again = syncJourney(back, at).readout
      if (!again || JSON.stringify([speedReading(again), fuelReading(again.fuel)]) !== JSON.stringify([speed, fuel]) || JSON.stringify(cargoReading(back.cargo, 12, CARGO_ROWS)) !== JSON.stringify(cargoReading(state.cargo, 12, CARGO_ROWS))) restored = false
      return back
    }
    // The tab asleep for 20 s: what comes back is the state after it, not a guess.
    if (frames === 900 && state.journey) {
      const woke = syncJourney(state, at + 20_000)
      const seen = woke.readout
      if (!seen || speedReading(seen).speed !== Math.round(seen.speed) || fuelReading(seen.fuel)?.aboard !== seen.fuel?.aboard) suspended = false
    }
  })
  check(
    end.planetId === 'telos' && frames > 1000 && wrong === 0 && zero === 0,
    `instruments: on ${frames} frames of a flight from Eden Prime to Telos the speed, limit, notice of a lower limit, tank and clock are the flight's own figures, and the clock never reads 0:00 with road left`,
  )
  check(
    slowed > 0 && lower > 0 && delayed > 0,
    `instruments: the same flight was slowed behind traffic on ${slowed} frames, had a lower limit announced on ${lower} and delay ahead in its clock on ${delayed}`,
  )
  check(
    filled === 1 && fuelSaid.has('refuel') && fuelSaid.has('ok') && !fuelSaid.has('short') && !fuelSaid.has('dry') && least > 0 && parts > frames / 2 && fmtUnits(part) !== String(Math.round(part)),
    `instruments: the tank falls in fractions of a unit (${(Math.floor(part * 1000) / 1000).toFixed(3)} is shown as ${fmtUnits(part)}; lowest ${fmtUnits(least)}), says a fuel stop is planned until the pumps fill it, once, and is fine after`,
  )
  check(
    pumping > 40 && pumpFrom > PUMP_MS - 500 && pumpLeft < 500,
    `instruments: at the planned fuel stop the clock counts the pump down, from ${(pumpFrom / 1000).toFixed(1)} s to ${(pumpLeft / 1000).toFixed(1)} s over ${pumping} frames, and never says Waiting`,
  )
  check(restored && suspended, 'instruments: read back from the save half way, and after 20 s with the tab asleep, every dial says what the state says')

  // Hauled Fuel is cargo. The tank reads the same with or without it.
  const [withFuel, without] = [booked.state, bare.state].map((s) => fuelReading(syncJourney(s, START).readout!.fuel))
  check(
    withFuel !== null && without !== null && withFuel.aboard === without.aboard && cargoReading(booked.state.cargo, 12).lines.some((l) => l.id === 'fuel' && l.qty === 5),
    `instruments: 5 Fuel in the hold is on the cargo list and not in the tank: ${fmtUnits(withFuel?.aboard ?? 0)} units aboard either way`,
  )

  // Low fuel: the same gauge after flying fast enough to spend what the trip needed.
  const state = bookJourney({ ...game, planetId: 'eden' }, 'telos', START, 'chill', 'enough').state
  const journey = state.journey!
  const route = journeyRoute(journey)
  const tank = fuelOf(state, journey)
  const at = route.length * 0.5
  const fine = fuelReading(readFuel(tank, route, state.ship, at))
  const low = fuelReading(readFuel({ ...tank, effort: route.length * 0.2 }, route, state.ship, at))
  const dry = fuelReading(readFuel({ ...tank, effort: route.length }, route, state.ship, at))
  check(
    fine?.state === 'ok' && fine.rangeLy !== null && low?.state === 'short' && low.shortBy > 0 && low.aboard > 0 && dry?.state === 'dry' && dry.lit === 0 && dry.aboard === 0,
    `instruments: flown fast, the tank says it is ${fmtUnits(low?.shortBy ?? 0)} units short of the dock while ${fmtUnits(low?.aboard ?? 0)} are still aboard, and says empty when it is`,
  )
}

function verifyWaiting(check: Check): void {
  const state = bookJourney({ ...createNewGame(), planetId: 'eden' }, 'telos', START, 'chill').state
  const moving = syncJourney(state, START + 60_000).readout!
  const road = moving.roadside!
  const etaMs = 123_000
  const paused = etaReading(moving, etaMs, 0, true)
  const berth = etaReading({ ...moving, roadside: { ...road, owned: true, owner: 'service', atBerth: true } }, etaMs, 0, false)
  const fuel = etaReading({ ...moving, roadside: { ...road, owned: true, owner: 'fuel', outOfFuel: true } }, etaMs, 0, false)
  const patrol = etaReading({ ...moving, roadside: { ...road, owned: true, owner: 'patrol', patrolReleaseMs: 12_000 } }, etaMs, 0, false)
  const stop = etaReading({ ...moving, holdingStopId: 'stop-1' }, etaMs, 0, false)
  const crash = etaReading({ ...moving, crash: {} as NonNullable<FlightReadout['crash']> }, 0, 0, false)
  const crashPaused = etaReading({ ...moving, crash: {} as NonNullable<FlightReadout['crash']> }, 0, 0, true)
  const docked = etaReading({ ...moving, docked: true }, 0, 0, false)
  check(
    paused.kind === 'paused' && paused.ms === etaMs &&
      berth.kind === 'open' && berth.thenMs === etaMs && fuel.kind === 'open' && fuel.why === 'Out of fuel' && stop.kind === 'open' &&
      patrol.kind === 'held' && patrol.releaseMs === 12_000 && patrol.thenMs === etaMs &&
      crash.kind === 'open' && crash.thenMs === null && crashPaused.kind === 'open' && docked.kind === 'docked',
    'instruments: paused, the clock is marked as stopped and keeps its time; at a berth, dry on the shoulder, held at a stop or waiting for a tow there is no countdown; a patrol stop adds the time it has left; a wreck shows no time at all',
  )
}

function verifyOneLine(check: Check): void {
  const state = bookJourney({ ...createNewGame(), planetId: 'eden', cargo: hold({ food: 6, water: 3 }) }, 'telos', START, 'chill').state
  const now = syncJourney(state, START + 60_000).readout!
  const road = now.roadside!
  const line = (seen: FlightReadout, paused = false) =>
    oneLine(etaReading(seen, 95_000, 0, paused), speedReading(seen), fuelReading(seen.fuel), cargoReading(state.cargo, 12)).join(' · ')
  const moving = line(now)
  const phone = shortLine(etaReading(now, 95_000, 0, false), speedReading(now), fuelReading(now.fuel)).join(' · ')
  const dry = line({ ...now, speed: 0, fuel: { ...now.fuel!, aboard: 0, arrival: -4 }, roadside: { ...road, owned: true, owner: 'fuel', outOfFuel: true } })
  const towed = line({ ...now, speed: 0, crash: {} as NonNullable<FlightReadout['crash']> })
  const berth = line({ ...now, speed: 0, roadside: { ...road, owned: true, owner: 'service', atBerth: true } })
  check(
    moving.startsWith('1:35 to dock') && phone === `1:35 to dock · ${Math.round(now.speed)}/${now.speedLimit} m/s · fuel ${fmtUnits(now.fuel!.aboard)}/${now.fuel!.capacity}` && phone.length < 48 && moving.includes(`${Math.round(now.speed)} m/s, limit ${now.speedLimit}`) && moving.includes(`truck fuel ${fmtUnits(now.fuel!.aboard)} / `) && moving.endsWith('cargo 9 / 12') &&
      dry.startsWith('Out of fuel, then 1:35 to dock') && dry.includes('truck fuel 0 / ') && dry.includes(' low') &&
      towed.startsWith('Waiting for recovery · 0 m/s') && !towed.includes('to dock') && berth.startsWith('At the berth, then 1:35 to dock'),
    `instruments: the one line for Big view, a dry tank, a berth and a wreck still gives time or what the ship waits for, speed and limit, tank and hold: "${moving}"; "${dry}"; "${towed}"`,
  )
}

function verifyLegacy(check: Check): void {
  const game = createNewGame()
  const state = bookJourney({ ...game, planetId: 'eden', ship: { ...game.ship, propulsionUnits: 9 } }, 'aurelia', START).state
  const now = syncJourney(state, START + 30_000).readout!
  const tank = shipTank(state, now.progress)
  const said = fuelReading(now.fuel, tank)
  check(
    now.fuel === undefined && said !== null && said.aboard === tank.aboard && said.capacity === tank.capacity && said.state === 'ok' && said.rangeLy === null &&
      fuelReading(undefined, null) === null && speedReading(now).speed === Math.round(now.speed),
    `instruments: a journey booked on the first rules shows the tank the old helper reads (${fmtUnits(tank.aboard)} of ${tank.capacity}), with no range it cannot know, and no gauge at all where there is no tank`,
  )
}

/**
 * The dashboard at each point of the reference flight (#97): cruise, a pass by
 * hand, hand-back, pause, after a reload, docked. What it says is what that
 * flight is recorded to be, to the figure.
 */
async function verifyReference(check: Check): Promise<void> {
  const wrong: string[] = []
  const said: string[] = []
  await flyCockpitReference((point, now, game, remainingMs) => {
    const want = REFERENCE.points[point]
    const journey = game.journey
    if (!journey) {
      // Docked: the flight deck is gone, and so is the dashboard.
      if (point !== 'docked') wrong.push(`${point}: no journey`)
      return
    }
    const etaMs = liveEtaMs(now, routeConditions(journeyRoute(journey), journey.seed))
    const speed = speedReading(now)
    const fuel = fuelReading(now.fuel)
    const cargo = cargoReading(game.cargo, holdCapacity(game.ship), CARGO_ROWS)
    const eta = etaReading(now, etaMs, Math.round((etaMs - now.remainingMs) / 1000), journey.paused)
    const qty = (id: string) => cargo.shown.find((line) => line.id === id)?.qty ?? 0
    const bad = [
      speed.speed !== want.speed && `speed ${speed.speed}, not ${want.speed}`,
      speed.limit !== want.limit && `limit ${speed.limit}, not ${want.limit}`,
      (speed.over > 0) !== want.speed > want.limit && 'over the limit or not',
      (!fuel || Number(fuel.aboard.toFixed(2)) !== want.tank) && `tank ${fuel?.aboard}, not ${want.tank}`,
      (qty('food') !== want.food || qty('water') !== want.water || qty('fuel') !== want.fuelCargo) && 'cargo',
      cargo.used !== want.food + want.water + want.fuelCargo && 'bays used',
      journey.control !== want.control && 'who has the ship',
      (eta.kind === 'paused') !== want.paused && `clock ${eta.kind}`,
      Number((remainingMs / 1000).toFixed(1)) !== want.toDockS && 'not the recorded moment',
      // The clock is the model's time left plus whatever is still in the way: never less, never zero.
      ((eta.kind !== 'countdown' && eta.kind !== 'paused') || eta.ms < now.remainingMs || eta.ms <= 0) && `clock ${JSON.stringify(eta)}`,
    ].filter(Boolean)
    if (bad.length) wrong.push(`${point}: ${bad.join(', ')}`)
    said.push(`${point} ${speed.speed} m/s, ${fmtClock(etaMs)}${eta.kind === 'paused' ? ' paused' : ''}, tank ${fmtUnits(fuel?.aboard ?? 0)}`)
  })
  check(
    wrong.length === 0 && said.length === 5,
    `instruments: on the reference flight the dashboard reads what the flight is recorded to be at cruise, during a pass by hand, after hand-back, paused and after a reload: ${said.join('; ')}${wrong.length ? `. WRONG: ${wrong.join('; ')}` : ''}`,
  )
}

export async function verifyInstruments(check: Check): Promise<void> {
  await verifyReference(check)
  verifyCargo(check)
  verifyFlight(check)
  verifyWaiting(check)
  verifyOneLine(check)
  verifyLegacy(check)
}
