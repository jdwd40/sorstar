/**
 * Checks for collisions: contact, fault and the record (#53). Run as part of
 * `npm run verify`, or alone: `npx tsx scripts/verify-contact.ts`.
 */
import { pathToFileURL } from 'node:url'
import {
  ContactWatch,
  Drive,
  TRAFFIC_GAP_MS,
  incidentOf,
  readFlight,
  sweep,
  type Contact,
  type FlightInput,
  type FlightReadout,
  type HullBox,
  type TrafficOptions,
  type TrafficVehicle,
} from '../src/flight'
import { NOTHING_HELD, canFlyManually, flyByHand, press, takeHelm, type Helm } from '../src/flight/manual'
import { createNewGame } from '../src/services/gameService'
import { GameSession } from '../src/services/gameSession'
import type { GameStore } from '../src/services/gameStore'
import { bookJourney, journeyRoute, syncJourney } from '../src/services/journeyService'
import { incidentUnderWay, recordContact } from '../src/services/incidentService'
import { migrate } from '../src/services/migrate'
import type { GameState } from '../src/types/game'
import type { Incident } from '../src/types/incident'

type Check = (cond: boolean, label: string) => void

const TRIP = { id: 'trip/incident#1', tripId: 'trip', day: 4, routeId: 'r', policyId: null }

// --- Made-up meetings ----------------------------------------------------------

interface Mover {
  distance: number
  lateral: number
  speed: number
  /** Speed and sideways speed from a moment on, in ms. */
  moves?: { at: number; speed?: number; slide?: number }[]
}

const place = (m: Mover, ms: number) => {
  let { distance, lateral, speed } = m
  let slide = 0
  let from = 0
  const run = (until: number) => {
    distance += (speed * (until - from)) / 1000
    lateral += (slide * (until - from)) / 1000
    from = until
  }
  for (const move of m.moves ?? []) {
    if (move.at >= ms) break
    run(move.at)
    speed = move.speed ?? speed
    slide = move.slide ?? slide
  }
  run(ms)
  return { distance, lateral, speed, slide }
}

const base = readFlight(
  journeyRoute({ originPlanetId: 'eden', destinationPlanetId: 'nextera', rules: 'chill' }),
  bookJourney({ ...createNewGame(), planetId: 'eden' }, 'nextera', 1, 'chill').state.journey!.flight,
)

/** Two movers and no simulation: just what the watch sees. */
function meet(ship: Mover, other: Mover, extra: Partial<TrafficVehicle> = {}, stepMs = 10, forMs = 8_000, live = true): Contact | null {
  const watch = new ContactWatch()
  for (let ms = 0; ms <= forMs; ms += stepMs) {
    const s = place(ship, ms)
    const o = place(other, ms)
    const now: FlightReadout = { ...base, elapsedMs: ms, distance: s.distance, lateral: s.lateral, speed: s.speed, lane: 0, level: 0, height: 0 }
    const v: TrafficVehicle = {
      id: 7, kind: 'freighter', distance: o.distance, lateral: o.lateral, lane: 1, speed: o.speed, length: 80, width: 18,
      opposing: false, braking: false, level: 0, height: 0, ...extra,
    }
    if (extra.units) v.units = extra.units.map((u) => ({ ...u, lateral: u.lateral + o.lateral }))
    const hit = watch.look(now, [v], live)
    if (hit) return hit
  }
  return null
}

const verdict = (c: Contact | null) => c && incidentOf(c, TRIP)
const units = (swing = 0) => [
  { offset: 30, lateral: 0, length: 20, width: 14, height: 12 },
  { offset: -5, lateral: swing / 2, length: 40, width: 16, height: 13 },
  { offset: -49, lateral: swing, length: 40, width: 16, height: 13 },
]

function verifyGeometry(check: Check): void {
  const box = (distance: number, lateral: number): HullBox => ({ distance, lateral, length: 40, width: 20 })
  check(sweep([box(0, 0), box(300, 0)], [box(150, 0), box(150, 0)])?.axis === 'rear', 'contact: a ship that is past a vehicle by the next look still went through it')
  check(sweep([box(0, 0), box(0, 60)], [box(0, 30), box(0, 30)])?.axis === 'side', 'contact: so does one that has crossed a whole lane')
  check(sweep([box(0, 0), box(300, 30)], [box(150, 30), box(150, 30)]) !== null && sweep([box(0, 0), box(300, 0)], [box(150, 20), box(150, 20)]) === null, 'contact: a slanting path is followed, and hulls exactly side by side are not touching')
  check(sweep([box(0, 0), box(10, 0)], [box(20, 0), box(20, 0)]) === null, 'contact: hulls already in one another when first seen are not a collision')
}

function verifyMeetings(check: Check): void {
  const rear = verdict(meet({ distance: 0, lateral: 0, speed: 260 }, { distance: 400, lateral: 0, speed: 150 }))
  check(rear?.kind === 'rear' && rear.fault === 'player' && rear.energy > 0.7, `contact: the player runs into the back of a slower vehicle and is at fault (${rear?.reason})`)

  const across = verdict(meet({ distance: 0, lateral: 0, speed: 200, moves: [{ at: 3_000, slide: 40 }] }, { distance: 10, lateral: 30, speed: 200 }))
  check(across?.kind === 'side' && across.fault === 'player', `contact: an unsafe lane change into a vehicle alongside is the player's (${across?.reason})`)

  const swipe = verdict(meet({ distance: 0, lateral: 0, speed: 200 }, { distance: 10, lateral: 30, speed: 200, moves: [{ at: 3_000, slide: -5 }] }))
  check(swipe?.kind === 'side' && swipe.fault === 'npc', `contact: a vehicle that drifts into the ship is at fault (${swipe?.reason})`)

  const cut = verdict(meet({ distance: 0, lateral: 0, speed: 260 }, { distance: 330, lateral: 30, speed: 170, moves: [{ at: 2_300, slide: -40 }] }))
  check(cut?.kind === 'rear' && cut.fault === 'npc', `contact: a cut-in with no room to stop is the other driver's, though the ship was behind (${cut?.reason})`)

  const fair = verdict(meet({ distance: 0, lateral: 0, speed: 210 }, { distance: 330, lateral: 30, speed: 170, moves: [{ at: 1_000, slide: -40 }, { at: 1_750, slide: 0 }] }))
  check(fair?.kind === 'rear' && fair.fault === 'player', 'contact: with room to stop after it pulled in, the one behind is at fault')

  const sped = verdict(meet({ distance: 0, lateral: 0, speed: 230, moves: [{ at: 2_300, speed: 270 }] }, { distance: 200, lateral: 30, speed: 170, moves: [{ at: 1_500, slide: -40 }, { at: 2_250, slide: 0 }] }))
  check(sped?.fault === 'unresolved', `contact: a cut-in the pilot speeds up into is not settled either way (${sped?.reason})`)

  const pulled = verdict(meet({ distance: 200, lateral: 0, speed: 170, moves: [{ at: 1_000, slide: 40 }, { at: 1_750, slide: 0 }] }, { distance: 0, lateral: 30, speed: 260 }))
  check(pulled?.kind === 'rear' && pulled.fault === 'player', `contact: pulling out in front of faster traffic is the player's, though the ship was in front (${pulled?.reason})`)

  const struck = verdict(meet({ distance: 200, lateral: 0, speed: 170 }, { distance: 0, lateral: 0, speed: 230 }))
  check(struck?.fault === 'npc', 'contact: a vehicle that runs into the back of the ship is at fault')

  const both = verdict(meet({ distance: 0, lateral: 0, speed: 200, moves: [{ at: 3_000, slide: 20 }] }, { distance: 10, lateral: 60, speed: 200, moves: [{ at: 3_000, slide: -20 }] }))
  check(both?.fault === 'unresolved', 'contact: two that move into one lane at once are not settled, and the player is not blamed')

  const train = meet({ distance: -50, lateral: 0, speed: 200, moves: [{ at: 3_000, slide: 40 }] }, { distance: 0, lateral: 30, speed: 200 }, { length: 138, width: 16, units: units() })
  check(train?.axis === 'side' && train.part === 2 && verdict(train)?.fault === 'player', `contact: a trailer is struck where the trailer is (${verdict(train)?.reason})`)
  check(
    meet({ distance: -49, lateral: 0, speed: 200, moves: [{ at: 1_000, slide: 5 }, { at: 2_000, slide: 0 }] }, { distance: 0, lateral: 30, speed: 200 }, { length: 138, width: 16, units: units(8) }) === null &&
      meet({ distance: -49, lateral: 0, speed: 200, moves: [{ at: 1_000, slide: 5 }, { at: 2_000, slide: 0 }] }, { distance: 0, lateral: 30, speed: 200 }, { length: 138, width: 16, units: units(-8) }) !== null,
    'contact: a trailer hanging out of line is hit where one following straight is missed',
  )

  const over = { distance: 0, lateral: 0, speed: 260 }
  const slow = { distance: 400, lateral: 0, speed: 150 }
  check(meet(over, slow, { level: 1, height: 40 }) === null && meet(over, slow, { height: 30 }) === null, 'contact: a vehicle on another deck or high up a ramp is not touched')
  check(meet(over, slow, { opposing: true }) === null, 'contact: nor is anything on the other carriageway')
  check(meet({ distance: 0, lateral: 0, speed: 260 }, { distance: 400, lateral: 20, speed: 150 }) === null, 'contact: a pass with a metre to spare is a close miss and nothing more')
  check(meet({ distance: 0, lateral: 0, speed: 200 }, { distance: 0, lateral: 30, speed: 200 }, {}, 10, 60_000) === null, 'contact: a minute side by side is not contact')
  check(
    meet({ distance: 0, lateral: 0, speed: 200, moves: [{ at: 1_000, slide: 40 }, { at: 1_750, slide: 0 }] }, { distance: 110, lateral: 30, speed: 200 }) === null,
    'contact: a finished merge behind another ship is not contact',
  )
  const steps = [10, 50, 100, 250, 800].map((step) => meet(over, slow, {}, step, 9_600))
  check(
    steps.every((c) => c?.axis === 'rear' && Math.abs(c.ms - steps[0]!.ms) <= 1 && Math.abs(c.distance - steps[0]!.distance) < 0.5),
    `contact: looked at every 10 or every 800 ms, the ships meet at the same instant and place (${steps[0]?.ms} ms, ${steps[0]?.distance.toFixed(0)} m)`,
  )

  // Nothing is made out of a picture that was put together again.
  check(meet(over, slow, {}, TRAFFIC_GAP_MS + 100, 10_000) === null, 'contact: nothing is read into a gap nobody watched')
  check(meet(over, slow, {}, 10, 8_000, false) === null, 'contact: nothing counts while the autopilot has the ship')
  const watch = new ContactWatch()
  const at = (ms: number, distance: number) => ({ ...base, elapsedMs: ms, distance, lateral: 0, speed: 200, level: 0, height: 0 })
  const car = (id: number, distance: number): TrafficVehicle => ({ id, kind: 'courier', distance, lateral: 0, lane: 1, speed: 200, length: 30, opposing: false, braking: false })
  watch.look(at(0, 0), [car(1, 200)], true)
  check(
    watch.look(at(10, 2), [car(1, -100)], true) === null && watch.look(at(20, 4), [car(2, 10)], true) === null && watch.look(at(30, 6), [car(2, 12)], true) === null,
    'contact: a vehicle that was recycled through the ship, or appears on top of it, has not hit it',
  )
}

// --- Real flights ---------------------------------------------------------------

type Wish = FlightInput
type Pilot = (now: FlightReadout, vehicles: readonly TrafficVehicle[], ms: number) => Wish | null

/** A game in a browser with no browser: the store, the clock, the drive and a pilot with no assistance. */
export class Tab {
  now = 1_700_000_000_000
  readonly disk: { json: string }
  readonly session: GameSession
  road: Drive | null = null
  readout: FlightReadout | null = null
  arrivals = 0
  contacts = 0
  /** The save has the ship on autopilot, and the screen has not noticed: the old controls still speak. */
  stale = false

  constructor(start: GameState | { json: string }, private readonly options: TrafficOptions = {}, now?: number) {
    if (now !== undefined) this.now = now
    this.disk = 'json' in start ? start : { json: JSON.stringify(start) }
    const disk = this.disk
    const store: GameStore = {
      auth: null,
      load: async () => migrate(JSON.parse(disk.json)),
      save: async (s) => void (disk.json = JSON.stringify(s)),
      clear: async () => undefined,
    }
    this.session = new GameSession(store, { onGame() {}, onLoad() {}, onPersistError() {}, onArrival: () => this.arrivals++ }, () => this.now)
  }

  async open(): Promise<this> {
    await this.session.load()
    this.build()
    return this
  }

  get game(): GameState {
    return this.session.game!
  }

  get incident(): Incident | null {
    return incidentUnderWay(this.game)?.record ?? null
  }

  private build(): void {
    const journey = this.game.journey
    if (!journey) return
    const route = journeyRoute(journey)
    this.readout = readFlight(route, journey.flight)
    this.road = new Drive(route, journey.seed, this.readout, { ...this.options, crashes: true })
  }

  frame(ms: number, pilot?: Pilot): void {
    this.now += ms
    this.session.drive((step) => {
      const journey = this.game.journey!
      let wish: Wish | null = null
      if (pilot && this.readout && canFlyManually(journeyRoute(journey), this.readout.distance) && !this.incident) {
        wish = pilot(this.readout, this.road!.vehicles, journey.flight.elapsedMs)
      }
      const control = wish && !this.stale ? 'manual' : 'autopilot'
      if (journey.control !== control) this.session.game = { ...this.game, journey: { ...journey, control } }
      const { readout, contact } = this.road!.step(
        (auto) => this.session.tick(wish ?? auto),
        () => (wish ? null : undefined),
      )
      void step
      this.readout = readout ?? this.readout
      if (contact) {
        this.contacts++
        this.session.crash(contact)
      }
    })
  }

  /** Flies until something is hit, or the time is up. */
  fly(ms: number, forMs: number, pilot?: Pilot): Incident | null {
    for (let t = 0; t < forMs && this.game.journey && !this.incident; t += ms) this.frame(ms, pilot)
    return this.incident
  }
}

export const leaving = (from: string, to: string, trips = 0, change: Partial<GameState> = {}): GameState => {
  const game = createNewGame()
  const booked = bookJourney(
    { ...game, planetId: from, credits: 20_000, ...change, stats: { ...game.stats, tripsMade: trips } },
    to,
    1_700_000_000_000,
    'chill',
    'full' as never,
  )
  if (booked.error) throw new Error(booked.error)
  return booked.state
}

/** Gets in line behind something slower and does not slow down. */
const FAST: Pilot = (now, vehicles) => {
  const ahead = vehicles
    .filter((v) => !v.opposing && !v.parked && v.lane !== null && v.speed < 230 && v.distance - now.distance > 300)
    .sort((a, b) => a.distance - b.distance)[0]
  const inLine = vehicles.some((v) => !v.opposing && v.lane === now.lane && v.distance > now.distance && v.distance - now.distance < 600)
  return { cruiseSpeed: 300, lane: inLine || !ahead ? now.lane : ahead.lane! }
}
/** Waits for something alongside, then moves into it. */
const BARGE: Pilot = (now, vehicles) => {
  const beside = vehicles.find((v) => !v.opposing && v.lane !== null && v.lane !== now.lane && Math.abs(v.lane - now.lane) === 1 && Math.abs(v.distance - now.distance) < v.length / 2)
  return { cruiseSpeed: 260, lane: beside && now.elapsedMs > 20_000 ? beside.lane! : now.lane }
}

async function verifyFlights(check: Check): Promise<void> {
  for (const [name, pilot, kind] of [['a rear-end', FAST, 'rear'], ['a barge into the next lane', BARGE, 'side']] as const) {
    const start = leaving('nextera', 'telos', 3)
    const records: string[] = []
    let first: Tab | null = null
    for (const frame of [4, 7, 16, 33, 100, 250]) {
      const tab = await new Tab(start, { density: 'busy' }).open()
      tab.fly(frame, 280_000, pilot)
      records.push(JSON.stringify(tab.incident))
      first ??= tab
    }
    const record = first!.incident
    check(record !== null && record.kind === kind && record.fault === 'player' && records.every((r) => r === records[0]),
      `contact: ${name} in real traffic gives one identical record at 4, 7, 16, 33, 100 and 250 ms a frame (${record?.reason ?? 'none'})`)
    if (!record) continue

    const tab = first!
    const held = tab.game
    const again = await new Tab(tab.disk, {}, tab.now + 5_000).open()
    check(JSON.stringify(again.incident) === records[0], `contact: ... and the same after a reload at contact`)
    for (let i = 0; i < 200; i++) again.frame(50, pilot)
    const { journey } = again.game
    check(
      journey !== null && again.contacts === 0 && JSON.stringify(again.incident) === records[0] &&
        journey.flight.distance === held.journey!.flight.distance && journey.flight.elapsedMs === held.journey!.flight.elapsedMs &&
        journey.destinationPlanetId === held.journey!.destinationPlanetId && JSON.stringify(again.game.cargo) === JSON.stringify(held.cargo) &&
        again.game.voyage!.fuel!.effort === held.voyage!.fuel!.effort && again.game.credits === held.credits,
      'contact: ... the flight then stands still: no road, no fuel, no money, no second record, the destination and hold kept',
    )
    check(
      !again.session.setManualControl(true).ok && !again.session.setManualControl(false).ok && again.session.setJourneyPaused(true).ok && again.incident !== null,
      'contact: ... taking or handing back the controls does not clear it, and pausing still works',
    )
    const twice = recordContact(again.game, { ...(record.evidence as Contact), axis: 'side', distance: 1, level: 0 }, again.now)
    check(twice === again.game, 'contact: ... and a second contact writes nothing')
  }
}

/** The real controls, taken once and then left alone, or with one key held. */
const assisted = (tab: Tab, holding: 'faster' | null): Pilot => {
  let helm: Helm | null = null
  let done = false
  let last = 0
  const held = holding ? press(NOTHING_HELD, 'KeyW', holding) : NOTHING_HELD
  return (now, vehicles) => {
    if (done || now.roadside?.owned) return null
    helm ??= takeHelm(now)
    const step = flyByHand(journeyRoute(tab.game.journey!), helm, held, now, vehicles, last ? now.elapsedMs - last : 0, {
      road: tab.road!.director.traffic?.road, idleLimitMs: 30_000, mayTouch: true,
    })
    last = now.elapsedMs
    helm = step.helm
    // It has waited at the end of its lane, or been left alone, long enough.
    if (step.handBack) done = true
    return done ? null : step.input
  }
}

async function verifyAssisted(check: Check): Promise<void> {
  // The road narrows on the way to Telos, and a pilot who does nothing is in the lane that ends (#50).
  const blamed: string[] = []
  let flown = 0
  let touched = 0
  for (const [from, to, trips, density] of [
    ['nextera', 'telos', 6, 'busy'], ['nextera', 'telos', 11, 'busy'], ['nextera', 'telos', 100, 'usual'],
    ['telos', 'nextera', 6, 'busy'], ['drax', 'korbant', 2, 'busy'],
  ] as const) {
    const tab = await new Tab(leaving(from, to, trips), density === 'busy' ? { density } : {}).open()
    const hit = tab.fly(40, 900_000, assisted(tab, null))
    flown++
    if (hit) touched++
    if (hit?.fault === 'player' || (!hit && tab.arrivals !== 1)) blamed.push(`${from}>${to} ${trips}: ${hit?.reason ?? 'never docked'}`)
  }
  check(blamed.length === 0, `contact: hands off on the real controls, past every lane that ends, ${flown} flights: ${touched} touched, the pilot blamed for none${blamed.length ? `: ${blamed.join('; ')}` : ''}`)

  // The same touch, after the road took the lane away and after the pilot chose to go.
  const tab = await new Tab(leaving('nextera', 'telos', 3), { density: 'busy' }).open()
  tab.fly(50, 280_000, BARGE)
  const own = tab.incident!.evidence as Contact
  const forced = incidentOf({ ...own, forced: true }, TRIP)
  check(incidentOf(own, TRIP).fault === 'player' && forced.fault === 'unresolved' && /lane ended/.test(forced.reason), 'contact: a move the road forced is not held against the pilot')

  // The ship is handed back a moment before it would have hit, and the screen is slow to notice.
  const first = await new Tab(leaving('nextera', 'telos', 3), { density: 'busy' }).open()
  first.fly(10, 280_000, FAST)
  const at = first.incident!.evidence as Contact
  let recorded = 0
  for (const early of [50, 100, 200, 400]) {
    const late = await new Tab(leaving('nextera', 'telos', 3), { density: 'busy' }).open()
    while (late.game.journey!.flight.elapsedMs < at.ms - early) late.frame(10, FAST)
    late.stale = true
    for (let i = 0; i < 90; i++) late.frame(10, FAST)
    if (late.incident || late.contacts) recorded++
  }
  check(recorded === 0, `contact: handed back 50 to 400 ms before a touch, with the old controls still speaking, no collision is recorded (${recorded} of 4)`)
}

/** A careful pilot in a passing lane: it moves once, into a clear gap, and keeps its distance. */
export const careful = (): Pilot => {
  let want: number | null = null
  return (now, vehicles) => {
    want ??= now.lane - 1
    const near = vehicles.filter((v) => !v.opposing)
    const free = !near.some((v) => v.lane === want && Math.abs(v.distance - now.distance) < 200)
    const lane = now.lane !== want && free && now.elapsedMs > 15_000 ? want : now.lane
    const ahead = near.filter((v) => v.lane === lane && v.distance > now.distance).sort((a, b) => a.distance - b.distance)[0]
    const gap = ahead ? ahead.distance - now.distance - (ahead.length + 40) / 2 : Infinity
    const behind = ahead && gap < 250 ? Math.max(0, ahead.speed - (gap < 120 ? 25 : 0)) : undefined
    // The cap brakes to a stop, as the helm does for a pilot who is not holding faster.
    return { cruiseSpeed: Math.max(96, behind ?? 220), speedCap: behind, lane }
  }
}

/** The same journey as it would have been booked before the road had any edition but its first. */
const firstEdition = (state: GameState): GameState => ({
  ...state,
  voyage: state.voyage && { ...state.voyage, edition: undefined },
  journey: state.journey && { ...state.journey, edition: undefined },
})

async function verifyDrivers(check: Check): Promise<void> {
  // Trips on which somebody else drifts into one, and one on which the road takes the lane away: about 1 in 30 of each.
  const met: string[] = []
  const others: [string, string, number][] = [['telos', 'eden', 13], ['telos', 'eden', 38], ['ironreach', 'eden', 41]]
  for (const [from, to, trips] of [...others, ['nextera', 'telos', 42] as [string, string, number]]) {
    // These four were found on the first edition of the road, and are flown on it: a journey saved before #158.
    const tab = await new Tab(firstEdition(leaving(from, to, trips)), { density: 'busy' }).open()
    const hit = tab.fly(20, 400_000, careful())
    met.push(hit ? `${hit.fault}: ${hit.reason}` : 'nothing')
  }
  check(met.slice(0, 3).filter((m) => m.startsWith('npc')).length >= 2 && !met.some((m) => m.startsWith('player')), `contact: when another driver moves into a careful pilot, the pilot is not blamed (${met.slice(0, 3).join(' | ')})`)
  check(/^unresolved: Your lane ended/.test(met[3]), `contact: nor when the road runs out under the ship (${met[3]})`)

  let clean = 0
  let nudges = 0
  for (let i = 0; i < 6; i++) {
    const tab = await new Tab(leaving(i % 2 ? 'ironreach' : 'eden', i % 2 ? 'eden' : 'ironreach', 50 + i), { density: 'busy' }).open()
    tab.fly(50, 700_000)
    nudges += tab.road!.director.traffic!.nudges
    if (tab.game.journey === null && tab.arrivals === 1 && tab.contacts === 0) clean++
  }
  check(clean === 6 && nudges === 0, `contact: ${clean} of 6 busy flights left to the autopilot dock untouched, with nothing pushed out of the way (${nudges})`)
}

function verifySaves(check: Check): void {
  const start = leaving('eden', 'nextera', 1)
  const contact = meet({ distance: 0, lateral: 0, speed: 260 }, { distance: 400, lateral: 0, speed: 150 })!
  const hit = recordContact({ ...start, journey: { ...start.journey!, control: 'manual' } }, contact, 1_700_000_050_000)
  const back = migrate(JSON.parse(JSON.stringify(hit)))
  check(JSON.stringify(incidentUnderWay(back)) === JSON.stringify(incidentUnderWay(hit)), 'contact: the record comes back from a save as it went in')
  check(JSON.stringify(hit.voyage!.incident).length < 8_000, `contact: it takes ${JSON.stringify(hit.voyage!.incident).length} bytes of the save`)
  const hurt = migrate(JSON.parse(JSON.stringify({ ...hit, voyage: { ...hit.voyage, incident: { record: { id: hit.voyage!.incident!.record.id, fault: 'x', energy: 'NaN' } } } })))
  const kept = incidentUnderWay(hurt)?.record
  check(kept?.fault === 'unresolved' && kept.energy === 0 && syncJourney(hurt, 1_700_000_060_000).state.voyage?.incident !== undefined, 'contact: a damaged record still holds the flight, and is not held against the player')
  const classic = bookJourney({ ...createNewGame(), planetId: 'eden' }, 'nextera', 1).state
  check(recordContact(classic, contact, 2) === classic, 'contact: a flight on the old rules cannot have one')
}

export async function verifyContact(check: Check): Promise<void> {
  verifyGeometry(check)
  verifyMeetings(check)
  verifySaves(check)
  await verifyFlights(check)
  await verifyAssisted(check)
  await verifyDrivers(check)
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  let failed = 0
  await verifyContact((cond, label) => {
    console.log(`${cond ? '  ✓' : '  ✗'} ${label}`)
    if (!cond) failed++
  })
  if (failed > 0) process.exit(1)
}
