/**
 * Checks for hand flying: what the controls ask for, what the engine makes of
 * it, and that the ship comes to no harm. Run as part of `npm run verify`.
 *
 * Every pass here is flown a frame at a time through the real flight model,
 * among vehicles that hold their own speed and never give way, so nothing but
 * the pilot's own assistance keeps the hulls apart.
 */
import { ENGINE_UPGRADES, engineAtLevel } from '../src/data/gameData'
import {
  CRUISE_LIMIT,
  CRUISE_SPEED,
  HighwayDirector,
  askOfTraffic,
  laneNeighbours,
  LATERAL_SPEED,
  MAX_PACE,
  SHIP_LENGTH,
  advanceFlight,
  createFlight,
  readFlight,
  type FlightInput,
  type FlightState,
  type TrafficOptions,
  type TrafficVehicle,
} from '../src/flight'
import {
  HAND_BACK_RUN,
  NOTHING_HELD,
  canFlyManually,
  flyByHand,
  gapInLane,
  overLimit,
  press,
  release,
  steer,
  takeHelm,
  throughEngine,
  type HeldControls,
  type Helm,
  type PilotOptions,
  type PilotStep,
} from '../src/flight/manual'
import { flightHandling } from '../src/services/massService'
import { createNewGame } from '../src/services/gameService'
import { onFirstRoad } from './fixtures/firstRoad'
import { bookJourney, journeyRoute, syncJourney } from '../src/services/journeyService'
import type { GameState, Rules } from '../src/types/game'

type Check = (cond: boolean, label: string) => void

const FRAME = 16
const route = journeyRoute({ originPlanetId: 'eden', destinationPlanetId: 'ironreach' })
const long = journeyRoute({ originPlanetId: 'nextera', destinationPlanetId: 'telos' })
const cruise = route.segments.find((s) => s.phase === 'cruise')!

const vehicle = (id: number, over: Partial<TrafficVehicle>): TrafficVehicle => ({
  id,
  kind: 'bulk',
  distance: 0,
  lateral: ((over.lane ?? 1) - 1) * 30,
  lane: 1,
  speed: 150,
  length: 120,
  opposing: false,
  braking: false,
  ...over,
})

/** A ship and the vehicles round it, flown by a script. */
class Pass {
  flight: FlightState
  helm: Helm
  held: HeldControls = NOTHING_HELD
  ms = 0
  overlaps = 0
  jumps = 0
  topSpeed = 0
  signal: number | null = null
  easing = false

  constructor(
    readonly road = route,
    readonly level = 0,
    public traffic: TrafficVehicle[] = [],
    startMs = 14_000,
    readonly frame = FRAME,
  ) {
    this.flight = advanceFlight(road, createFlight(road), startMs).state
    this.helm = takeHelm(this.now)
  }

  get now() {
    return readFlight(this.road, this.flight)
  }

  step(manual = true): void {
    const before = this.flight
    const asked = flyByHand(this.road, this.helm, this.held, this.now, this.traffic, this.frame)
    this.helm = asked.helm
    this.signal = asked.signal
    this.easing = asked.easing
    const input = manual ? throughEngine(asked.input, engineAtLevel(this.level)) : { speedCap: asked.input.speedCap }
    this.flight = advanceFlight(this.road, before, this.frame, input).state
    this.traffic = this.traffic.map((v) => ({ ...v, distance: v.distance + (v.speed * this.frame) / 1000 }))
    this.ms += this.frame
    this.topSpeed = Math.max(this.topSpeed, this.flight.speed)
    // The fastest anything may move: flat out along the road, one lane slide across it.
    const ran = this.flight.distance - before.distance
    const slid = Math.abs(this.flight.lateral - before.lateral)
    if (ran < 0 || ran > 0.37 * (this.frame + 10) || slid > (LATERAL_SPEED * (this.frame + 10)) / 1000) this.jumps++
    for (const v of this.traffic) {
      const alongside = Math.abs(v.distance - this.flight.distance) < (v.length + SHIP_LENGTH) / 2
      if (alongside && Math.abs(v.lateral - this.flight.lateral) < 20) this.overlaps++
    }
  }

  fly(ms: number): this {
    for (const end = this.ms + ms; this.ms < end; ) this.step()
    return this
  }

  until(done: () => boolean, limitMs = 60_000): this {
    for (const end = this.ms + limitMs; this.ms < end && !done(); ) this.step()
    return this
  }

  steer(to: 'left' | 'right'): this {
    this.helm = steer(this.helm, to, 3)
    return this
  }
}

/** The same overtake for any engine: settle behind a hauler, pull out, pass, pull in, hand back, dock. */
function overtake(level: number, road = route, frame = FRAME) {
  const pass = new Pass(road, level, [], 14_000, frame)
  pass.traffic = [vehicle(1, { distance: pass.flight.distance + 420 })]
  pass.fly(8_000)
  const behind = { speed: pass.flight.speed, gap: pass.traffic[0].distance - pass.flight.distance }
  const from = pass.ms
  pass.held = press(pass.held, 'KeyW', 'faster')
  pass.steer('left')
  pass.until(() => pass.flight.distance > pass.traffic[0].distance + 180)
  const passMs = pass.ms - from
  pass.held = release(pass.held, 'KeyW')
  pass.steer('right')
  pass.until(() => pass.flight.lane === 1 && pass.flight.lateral === 0, 10_000)
  const back = pass.flight.lane === 1
  const totalMs = pass.ms - from
  pass.until(() => !canFlyManually(road, pass.flight.distance), 10 * 60_000)
  for (let i = 0; i < 100_000 && !pass.flight.docked; i++) pass.step(false)
  return { behind, passMs, totalMs, back, dockMs: pass.flight.elapsedMs, pass }
}

function verifyEngines(check: Check): void {
  check(
    JSON.stringify(ENGINE_UPGRADES.map((t) => [t.level, t.cost, t.fuelPerLy])) ===
      '[[0,0,6],[1,600,5],[2,1600,4],[3,3800,3],[4,8200,2],[5,17000,1.5]]',
    'manual: every engine costs and burns what it did before',
  )
  check(
    ENGINE_UPGRADES.every(
      (t, i) =>
        i === 0 ||
        (t.acceleration > ENGINE_UPGRADES[i - 1].acceleration && t.topSpeed > ENGINE_UPGRADES[i - 1].topSpeed),
    ) &&
      ENGINE_UPGRADES[0].topSpeed === CRUISE_LIMIT &&
      ENGINE_UPGRADES[5].topSpeed === MAX_PACE.cruise * CRUISE_SPEED,
    'manual: each engine is quicker and faster than the last, from exactly the limit up to 60 m/s over it',
  )

  const runs = ENGINE_UPGRADES.map(({ level }) => overtake(level))
  check(
    runs.every((r) => r.back && r.pass.overlaps === 0 && r.pass.jumps === 0 && r.pass.flight.docked),
    'manual: all six engines settle behind a slow hauler, pass it, pull back in and dock, with no overlap and no jump',
  )
  check(
    runs.every((r) => Math.abs(r.behind.speed - 150) < 10 && r.behind.gap > 110),
    `manual: ... following it first at about its own 150 m/s, ${Math.round(runs[0].behind.gap)} m back`,
  )
  const flatOut = ENGINE_UPGRADES.map(({ level }) => {
    const p = new Pass(long, level)
    p.held = press(p.held, 'KeyW', 'faster')
    return p.fly(15_000).topSpeed
  })
  check(
    flatOut.every((v, i) => Math.abs(v - ENGINE_UPGRADES[i].topSpeed) < 1e-6) && overLimit({ speed: flatOut[0], speedLimit: CRUISE_LIMIT }) === 0,
    `manual: flat out they reach ${flatOut.map((v) => v.toFixed(0)).join(', ')} m/s: a starter cannot break the limit, the rest can`,
  )
  check(
    runs.every((r, i) => i === 0 || (r.passMs <= runs[i - 1].passMs && r.dockMs < runs[i - 1].dockMs)) &&
      runs[5].passMs < runs[0].passMs - 1_000,
    `manual: the same pass takes ${(runs[0].passMs / 1000).toFixed(1)} s at level 0 and ${(runs[5].passMs / 1000).toFixed(1)} s at level 5, and docks ${(runs[0].dockMs / 1000).toFixed(1)} s and ${(runs[5].dockMs / 1000).toFixed(1)} s after departure`,
  )
  const slow = overtake(0, route, 100)
  check(
    slow.back && slow.pass.overlaps === 0 && Math.abs(slow.passMs - runs[0].passMs) < 400,
    'manual: ten frames a second flies the same pass',
  )
}

function verifyControls(check: Check): void {
  // Speed.
  const p = new Pass(long, 5)
  const at = p.flight.speed
  check(p.helm.speed === at && p.helm.lane === p.flight.lane, 'manual: taking over keeps the speed and the lane')
  p.fly(3_000)
  check(p.flight.speed === at && p.jumps === 0, 'manual: ... and hands off, nothing changes')
  p.held = press(press(p.held, 'KeyW', 'faster'), 'pointer:1', 'faster')
  p.fly(400)
  p.held = release(p.held, 'KeyW')
  const oneLeft = p.flight.speed
  p.fly(200)
  check(p.flight.speed > oneLeft, 'manual: letting go of the key leaves the thumb still pressing')
  p.held = release(p.held, 'pointer:1')
  const reached = p.flight.speed
  p.fly(5_000)
  check(
    reached > at + 20 && Math.abs(p.flight.speed - reached) < 1.5,
    `manual: hands off, the speed reached is held with nothing pressed (${p.flight.speed.toFixed(0)} m/s)`,
  )
  p.held = press(p.held, 'KeyW', 'faster')
  p.until(() => p.flight.speed >= 304)
  p.held = NOTHING_HELD
  p.fly(1_000)
  check(p.flight.speed === CRUISE_LIMIT, 'manual: letting go within a few m/s of the limit holds the limit')
  p.held = press(p.held, 'KeyW', 'faster')
  p.fly(5_000)
  const flat = p.now
  check(
    Math.round(flat.speed) === 360 && Math.round(overLimit(flat)) === 60 && overLimit({ speed: 300, speedLimit: 300 }) === 0,
    'manual: the best engine reaches 360 m/s and reads 60 over; at the limit reads nothing',
  )
  p.held = press(p.held, 'KeyS', 'slower')
  p.fly(1_000)
  const braked = p.flight.speed
  check(braked < 305 && braked > 290, 'manual: the brake wins over the throttle, and takes off about 60 m/s each second')
  p.fly(10_000)
  check(Math.round(p.flight.speed) === 96, 'manual: braking never stops the ship on the road')
  p.held = press(NOTHING_HELD, 'KeyW', 'faster')
  p.until(() => p.flight.speed >= 330)
  p.held = NOTHING_HELD
  p.helm = { ...p.helm, speedHold: false }
  p.fly(2_000)
  const coasting = p.flight.speed
  p.fly(12_000)
  check(
    coasting > 300 && coasting < 312 && Math.abs(p.flight.speed - CRUISE_SPEED) < 1e-6 && p.jumps === 0,
    'manual: with speed hold off the ship coasts back down to the ordinary cruise',
  )
  check(release(NOTHING_HELD, 'KeyW').size === 0, 'manual: a key let go that was never pressed does nothing')

  // Steering.
  const s = new Pass(long)
  s.steer('left').steer('left')
  check(s.helm.lane === 0 && s.helm.edge === 'left', 'manual: there is no lane past the edge, and the pilot is told')
  s.fly(2_000)
  check(s.flight.lane === 0 && s.flight.lateral === -30 && s.helm.edge === null, 'manual: ... and the ship stays on the road')
  s.steer('right').steer('right').fly(3_000)
  check(s.flight.lateral === 30 && s.jumps === 0, 'manual: two taps cross two lanes, sliding all the way')
  s.steer('left').fly(300)
  const mid = s.flight.lateral
  s.steer('right').fly(1_000)
  check(mid < 30 && mid > 0 && s.flight.lateral === 30 && s.jumps === 0, 'manual: a change can be called off halfway')

  // Gaps.
  const beside = new Pass(long)
  beside.traffic = [vehicle(1, { lane: 0, distance: beside.flight.distance + 20, speed: 240, length: 30 })]
  beside.steer('left').fly(3_000)
  check(
    beside.flight.lane === 1 && beside.signal === 0 && beside.overlaps === 0,
    'manual: the ship waits rather than move into someone alongside, and signals for room',
  )
  beside.traffic = beside.traffic.map((v) => ({ ...v, speed: 290 }))
  beside.fly(6_000)
  check(beside.flight.lane === 0 && beside.signal === null && beside.overlaps === 0, 'manual: ... and goes once there is a gap')
  const ship = { distance: 10_000, speed: 150, lane: 1, lateral: 0 }
  const centres = [-30, 0, 30]
  const courier = (behind: number) => [vehicle(1, { lane: 0, kind: 'courier', distance: 10_000 - behind, speed: 290, length: 30 })]
  check(
    !gapInLane(ship, courier(400), 0, centres) && gapInLane(ship, courier(2_500), 0, centres),
    'manual: a courier closing fast from behind has to have room to slow',
  )
  check(
    gapInLane(ship, [vehicle(1, { opposing: true, lane: null, lateral: -30, distance: 10_000 })], 0, centres),
    'manual: oncoming traffic across the median is nobody in the way',
  )

  // Somebody ahead stops dead while the pilot leans on the throttle.
  let safe = true
  let easing = false
  for (const speed of [30, 150, 290]) {
    for (const frame of [16, 50, 100]) {
      const d = new Pass(long, 5, [], 14_000, frame)
      d.traffic = [vehicle(1, { distance: d.flight.distance + 1_500, speed })]
      d.held = press(d.held, 'KeyW', 'faster')
      d.fly(20_000)
      for (let i = 0; i < 20_000 / frame; i++) {
        d.traffic = d.traffic.map((v) => ({ ...v, speed: Math.max(0, v.speed - (150 * frame) / 1000), braking: true }))
        d.step()
        if (d.easing) easing = true
      }
      if (d.overlaps > 0 || d.jumps > 0 || d.traffic[0].distance - d.flight.distance < 80) safe = false
    }
  }
  check(
    safe && easing,
    'manual: with the throttle held the ship still stops short when the one ahead brakes as hard as anything can',
  )
}

function verifyHandover(check: Check): void {
  const HOUR = 1_700_000_000_000
  const fresh = (level = 5): GameState => {
    const game = createNewGame()
    return { ...game, ship: { ...game.ship, engineLevel: level } }
  }
  /** Books a flight and flies it to `ms` hands-free, then gives it to the pilot. */
  const airborne = (ms: number) => {
    const booked = bookJourney(fresh(), 'ironreach', HOUR).state
    const state = syncJourney(booked, HOUR + ms).state
    return { booked, now: HOUR + ms, state: { ...state, journey: { ...state.journey!, control: 'manual' as const } } as GameState }
  }

  const early = airborne(3_000)
  const denied = syncJourney(early.state, early.now + 16, { cruiseSpeed: 360, lane: 0 })
  check(
    denied.state.journey!.control === 'autopilot',
    'manual: the ship cannot be taken while it is leaving port',
  )
  check(
    !canFlyManually(route, cruise.start - 1) &&
      canFlyManually(route, cruise.start) &&
      !canFlyManually(route, cruise.end - HAND_BACK_RUN),
    'manual: hand flying is for open road, and ends before the approach',
  )

  // Flat out the whole way, never letting go. The autopilot still docks it.
  let { state, now } = airborne(14_000)
  const booked = airborne(0).booked
  let helm = takeHelm(syncJourney(state, now, {}).readout!)
  const held = press(NOTHING_HELD, 'KeyW', 'faster')
  let handedBack = 0
  let overOnApproach = false
  let monotonic = true
  let lastEta = Infinity
  let arrivals = 0
  for (let i = 0; i < 20_000 && state.journey; i++) {
    const before = state.journey
    const ship = readFlight(route, before.flight)
    const step = flyByHand(route, helm, held, ship, [], 16)
    helm = step.helm
    now += 16
    const moved = syncJourney(state, now, step.input)
    if (moved.arrival) arrivals++
    const after = moved.state.journey
    if (after && before.control === 'manual' && after.control === 'autopilot') handedBack++
    if (moved.readout!.phase === 'approach' && overLimit(moved.readout!) > 0) overOnApproach = true
    if (moved.readout!.remainingMs > lastEta + 60) monotonic = false
    lastEta = moved.readout!.remainingMs
    state = moved.state
  }
  const flownMs = now - HOUR
  check(
    arrivals === 1 && handedBack === 1 && flownMs < route.scheduledMs - 5_000,
    `manual: flat out all the way, the autopilot takes the ship back once, and it docks once, after ${(flownMs / 1000).toFixed(1)} s`,
  )
  check(!overOnApproach, 'manual: ... already slow enough for the approach limit when it gets there')
  check(monotonic, 'manual: ... with the time left falling all the way, whatever is pressed')
  check(
    state.credits === booked.credits && state.day === 4 && state.stats.tripsMade === 1 && state.planetId === 'ironreach',
    'manual: ... for the same fuel, the same three days and one trip',
  )

  // Handing back at speed and halfway across a lane.
  let a = airborne(14_000)
  helm = steer(takeHelm(syncJourney(a.state, a.now, {}).readout!), 'left', 3)
  let s = a.state
  for (let i = 0; i < 200; i++) {
    if (i === 180) helm = steer(helm, 'right', 3)
    const step = flyByHand(route, helm, held, readFlight(route, s.journey!.flight), [], 16)
    helm = step.helm
    a = { ...a, now: a.now + 16 }
    s = syncJourney(s, a.now, step.input).state
  }
  const released = s.journey!.flight
  const across = released.lateral > -30 && released.lateral < 0
  let smooth = true
  let settledMs = 0
  s = { ...s, journey: { ...s.journey!, control: 'autopilot' } }
  let was = released
  for (let i = 0; i < 6_000 && s.journey; i++) {
    a = { ...a, now: a.now + 16 }
    s = syncJourney(s, a.now, {}).state
    if (!s.journey) break
    const f = s.journey.flight
    if (Math.abs(f.lateral - was.lateral) > 1.21 || f.speed - was.speed > 1 || f.distance < was.distance) smooth = false
    if (settledMs === 0 && f.speed <= CRUISE_SPEED && f.lateral === 0) settledMs = (i + 1) * 16
    was = f
  }
  check(
    released.speed > 350 && across && smooth && settledMs > 0 && settledMs < 2_000 && s.journey === null,
    `manual: let go at ${Math.round(released.speed)} m/s halfway across a lane, the ship is back at cruise in its lane in ${(settledMs / 1000).toFixed(1)} s, then docks`,
  )
  check(s.credits === booked.credits && s.day === 4, 'manual: ... for no extra charge')

  // Nobody there.
  const gone = airborne(14_000)
  const flown = syncJourney(gone.state, gone.now + 500, { cruiseSpeed: 360, lane: 0 }).state
  const looked = syncJourney(flown, gone.now + 516).state.journey!
  const slept = syncJourney(flown, gone.now + 20_000, { cruiseSpeed: 360, lane: 0 }).state.journey!
  check(
    looked.control === 'autopilot' && slept.control === 'autopilot' && slept.flight.pace === 1,
    'manual: a lost focus or a sleeping device leaves no throttle stuck down',
  )
  const parked = { ...flown, journey: { ...flown.journey!, paused: true } } as GameState
  const waiting = syncJourney(parked, gone.now + 1_000, { cruiseSpeed: 360 })
  check(
    waiting.state.journey!.control === 'manual' && waiting.state.journey!.flight.distance === flown.journey!.flight.distance,
    'manual: a pause at the controls keeps the controls and moves nothing',
  )
  const starter = airborne(14_000)
  starter.state = { ...starter.state, ship: { ...starter.state.ship, engineLevel: 0 } }
  let quick: GameState = starter.state
  for (let i = 1; i <= 625; i++) quick = syncJourney(quick, starter.now + i * 16, { cruiseSpeed: 9_999, paceGain: 50 }).state
  check(
    quick.journey!.flight.speed === CRUISE_LIMIT,
    'manual: whatever is asked for, the ship flies on the engine it has',
  )
}

/** A booked flight in real traffic, driven the way the flight deck drives it. */
export class Highway {
  state: GameState
  now = 1_700_000_000_000
  readonly road
  readonly director: HighwayDirector
  vehicles: TrafficVehicle[]
  helm: Helm | null = null
  held: HeldControls = NOTHING_HELD
  overlaps = 0
  jumps = 0
  closest = Infinity
  handBacks = 0
  /** Paid to the patrol, once docked. */
  fined = 0
  signal: number | null | undefined
  tellTraffic = true
  /** The fastest the ship may slide sideways, in m/s. A slip road is quicker than a lane change. */
  slide = LATERAL_SPEED
  /** What the assistance last said to the pilot: warnings, and whether it wants the ship back. */
  pilot: PilotStep | null = null
  pilotOptions: PilotOptions = {}
  /** What the arrival report said, once docked. */
  arrival: NonNullable<ReturnType<typeof syncJourney>['arrival']> | null = null

  constructor(
    from: string,
    to: string,
    day: number,
    trips: number,
    level: number,
    options: TrafficOptions = {},
    rules: Rules = 'classic',
    fitted: Partial<GameState['ship']> = {},
    firstRoad = false,
  ) {
    const game = createNewGame()
    this.state = bookJourney(
      {
        ...game,
        day,
        planetId: from,
        ship: { ...game.ship, engineLevel: level, ...fitted },
        stats: { ...game.stats, tripsMade: trips },
      },
      to,
      this.now,
      rules,
    ).state
    if (firstRoad) this.state = onFirstRoad(this.state)
    this.road = journeyRoute(this.state.journey!)
    this.director = new HighwayDirector(this.road, this.state.journey!.seed, options)
    this.vehicles = this.director.follow(readFlight(this.road, this.flight))
  }

  get flight(): FlightState {
    return this.state.journey!.flight
  }

  control(control: 'manual' | 'autopilot'): void {
    this.state = { ...this.state, journey: { ...this.state.journey!, control } }
    this.helm = control === 'manual' ? takeHelm(readFlight(this.road, this.flight)) : null
    if (control === 'autopilot') this.held = NOTHING_HELD
  }

  /** One frame. `away` is the frame on which the window lost focus: nobody asks for anything. */
  step(frame: number, away = false): void {
    const before = this.state.journey!
    const ship = { ...readFlight(this.road, before.flight), handling: flightHandling(this.state) }
    let input: FlightInput | undefined = this.director.input()
    this.signal = undefined
    if (this.helm && canFlyManually(this.road, ship.distance)) {
      // As the flight deck does it: the road with today's shut lanes, and the pilot's choice of hand-back.
      const asked = flyByHand(this.road, this.helm, this.held, ship, this.vehicles, frame, {
        road: this.director.traffic?.road,
        ...this.pilotOptions,
      })
      this.pilot = asked
      this.helm = asked.helm
      this.signal = asked.signal
      input = asked.input
    }
    this.now += frame
    const moved = syncJourney(this.state, this.now, away ? undefined : input, laneNeighbours(this.vehicles, this.road.road))
    this.state = moved.state
    this.fined += moved.arrival?.fines?.reduce((sum, fine) => sum + fine.charged, 0) ?? 0
    if (moved.arrival) this.arrival = moved.arrival
    const after = moved.readout!
    if (before.control === 'manual' && this.state.journey?.control !== 'manual') {
      this.handBacks++
      this.helm = null
      this.held = NOTHING_HELD
    }
    this.vehicles = this.director.follow(after, askOfTraffic(after, this.tellTraffic ? this.signal : null))
    const slid = Math.abs(after.lateral - ship.lateral)
    if (after.distance < ship.distance || slid > (this.slide * (frame + 10)) / 1000) this.jumps++
    for (const v of this.vehicles) {
      if (v.opposing || v.lane === null || Math.abs(v.lateral - after.lateral) >= 20) continue
      const gap = Math.abs(v.distance - after.distance) - (v.length + SHIP_LENGTH) / 2
      this.closest = Math.min(this.closest, gap)
      if (gap < 0) this.overlaps++
    }
  }
}

function verifyAmongTraffic(check: Check): void {
  // Pilots who change their minds all the time, in the traffic real journeys get.
  let flights = 0
  let docked = 0
  let overlaps = 0
  let nudges = 0
  let jumps = 0
  let changes = 0
  let handBacks = 0
  let closest = Infinity
  let charged = true
  const legs: [string, string, number][] = [
    ['eden', 'ironreach', 24],
    ['ironreach', 'eden', 24],
    ['nextera', 'telos', 3],
  ]
  for (const [from, to, count] of legs) {
    for (let i = 0; i < count; i++) {
      const h = new Highway(from, to, 1 + i * 3, i, i % 2 ? 5 : 0, { density: (['normal', 'busy', 'sparse'] as const)[i % 3] })
      const paid = h.state.credits
      const day = h.state.day
      const frame = [16, 33, 100][i % 3]
      let dice = 7919 * (i + 1)
      const chance = (everyMs: number) => {
        dice = (Math.imul(dice, 1_103_515_245) + 12_345) & 0x7fffffff
        return dice / 0x7fffffff < frame / everyMs
      }
      for (let n = 0; n < 1_800_000 / frame && h.state.journey; n++) {
        const open = canFlyManually(h.road, h.flight.distance)
        if (open && !h.helm && chance(600)) h.control('manual')
        if (h.helm) {
          if (chance(1_500)) {
            h.helm = steer(h.helm, chance(2 * frame) ? 'left' : 'right', 3)
            changes++
          }
          if (chance(3_000)) h.held = chance(1.5 * frame) ? press(NOTHING_HELD, 'KeyW', 'faster') : NOTHING_HELD
          if (chance(12_000)) h.held = press(NOTHING_HELD, 'KeyS', 'slower')
          if (chance(9_000)) h.control('autopilot')
        }
        h.step(frame, h.helm !== null && chance(9_000))
      }
      flights++
      if (!h.state.journey && h.state.planetId === to) docked++
      if (h.state.credits !== paid - h.fined || h.state.day !== day + h.road.distanceLy) charged = false
      overlaps += h.overlaps
      nudges += h.director.traffic!.nudges
      jumps += h.jumps
      handBacks += h.handBacks
      closest = Math.min(closest, h.closest)
    }
  }
  check(
    docked === flights && overlaps === 0 && nudges === 0 && jumps === 0,
    `manual: ${flights} flights among real traffic with ${changes} lane changes asked for and ${handBacks} sudden hand-backs all dock, with nothing touched, shoved or jumped (closest ${closest.toFixed(0)} m; overlaps ${overlaps}, shoves ${nudges}, jumps ${jumps}, docked ${docked})`,
  )
  check(charged, 'manual: ... on the day booked, with nothing more to pay than the fines on the receipt')

  // Just ahead of a hauler in the next lane, wanting to move over in front of it.
  const joining = (tell: boolean) => {
    const h = new Highway('nextera', 'telos', 1, 0, 0, { blocks: ['convoy'], density: 'normal', rampHauler: false })
    h.tellTraffic = tell
    // Braking to its speed from here leaves its bows just behind the ship's stern.
    const level = () => h.vehicles.some((v) => v.lane === 2 && Math.abs(v.distance - h.flight.distance + 32) < 5)
    for (let n = 0; n < 60_000 && !(canFlyManually(h.road, h.flight.distance) && h.flight.lateral === 0 && level()); n++) h.step(16)
    h.control('manual')
    h.held = press(NOTHING_HELD, 'KeyS', 'slower')
    for (let n = 0; n < 1_000 && h.flight.speed > 152; n++) h.step(16)
    h.held = NOTHING_HELD
    h.helm = steer({ ...h.helm!, speed: 150 }, 'right', 3)
    let ms = 0
    let asked = false
    while (h.flight.lane !== 2 && ms < 20_000) {
      h.step(16)
      if (h.signal === 2) asked = true
      ms += 16
    }
    return { ms, asked, joined: h.flight.lane === 2, safe: h.overlaps === 0 && h.director.traffic!.nudges === 0 }
  }
  const told = joining(true)
  const untold = joining(false)
  check(
    told.asked && told.joined && told.safe && untold.asked && (!untold.joined || untold.ms > told.ms + 2_000),
    `manual: a hauler behind drops back from the lane the pilot is waiting for, in ${(told.ms / 1000).toFixed(1)} s (${untold.joined ? `${(untold.ms / 1000).toFixed(1)} s` : 'not within 20 s'} if nobody tells it)`,
  )

  // Focus lost in the passing lane.
  const passing = new Highway('eden', 'ironreach', 1, 0, 5, { blocks: ['quiet'], density: 'sparse', rampHauler: false })
  while (!canFlyManually(passing.road, passing.flight.distance) || passing.flight.lateral !== 0) passing.step(16)
  passing.control('manual')
  passing.helm = steer(passing.helm!, 'left', 3)
  for (let n = 0; n < 200; n++) passing.step(16)
  passing.step(16, true)
  check(
    passing.state.journey!.control === 'autopilot' && passing.flight.lane === 0 && Math.abs(passing.flight.lateral + 30) < 1e-9,
    'manual: when focus goes, the ship stays in its lane until the autopilot has looked for a gap',
  )
}

export function verifyManual(check: Check): void {
  verifyAmongTraffic(check)
  verifyEngines(check)
  verifyControls(check)
  verifyHandover(check)
}
