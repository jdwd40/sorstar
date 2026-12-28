/**
 * Everything the flight checker knows about the flight code: how a frame is
 * flown and what the road looks like. When the road changes, change this file.
 *
 * A frame here is the frame the app flies: `FlightDeck.useFlight` and
 * `useHelm.tick`, over a real `GameSession` and local store. A journey on the
 * chill rules is moved in the fixed steps of `Drive` (#53), with crashes on for
 * a pilot, exactly as the flight deck moves it.
 */
import {
  HULL_WIDTH,
  HighwayDirector,
  OPPOSING_LATERAL,
  SHIP_LENGTH,
  askOfTraffic,
  carriageway,
  laneNeighbours,
  sameLevel,
  type FlightInput,
  type FlightReadout,
  type TrafficVehicle,
} from '../src/flight'
import { canFlyManually, flyByHand, press, release, steerOn, takeHelm, NOTHING_HELD, type HeldControls, type Helm } from '../src/flight/manual'
import { Drive } from '../src/flight/drive'
import { CRASHES_ON } from '../src/flight/incident'
import { journeyRoute, rulesOf } from '../src/services/journeyService'
import type { Tab } from './verify-journey'

export class Cockpit {
  private director: HighwayDirector | null
  private drive: Drive | null = null
  private signal: number | null | undefined
  /** Times two hulls touched and the game was told. */
  contacts = 0
  /** Of those, the ones with the autopilot flying. There should be none. */
  contactsOnAutopilot = 0
  private vehicles: TrafficVehicle[] = []
  private helm: Helm | null = null
  private held: HeldControls = NOTHING_HELD
  readout: FlightReadout | null = null
  private was = new Map<number, number>()
  private lastMs = 0
  /** The furthest a vehicle was moved in one frame beyond what its speed covers. */
  jumped = 0

  constructor(
    private readonly tab: Tab,
    traffic: boolean,
  ) {
    const journey = tab.session.game?.journey
    this.readout = tab.session.tick()
    if (journey && traffic && rulesOf(journey) === 'chill' && this.readout) {
      this.drive = new Drive(journeyRoute(journey), journey.seed, this.readout, { crashes: CRASHES_ON })
      this.director = this.drive.director
      this.vehicles = this.drive.vehicles
    } else {
      this.director = journey && traffic ? new HighwayDirector(journeyRoute(journey), journey.seed) : null
      if (this.director && this.readout) this.vehicles = this.director.follow(this.readout)
    }
  }

  /** What `useHelm.tick` does with one step: the pilot's hands, then the flight. */
  private fly(autopilot: FlightInput | undefined, vehicles: readonly TrafficVehicle[], ms: number): FlightReadout | null {
    const journey = this.tab.session.game?.journey
    if (!journey) return null
    const route = journeyRoute(journey)
    let input = autopilot
    this.signal = undefined
    if (journey.control !== 'manual') this.helm = null
    if (this.helm && this.readout && canFlyManually(route, this.readout.distance)) {
      const step = flyByHand(route, this.helm, this.held, this.readout, vehicles, journey.paused ? 0 : ms, {
        road: this.director?.traffic?.road,
        mayTouch: CRASHES_ON && rulesOf(journey) === 'chill',
      })
      this.helm = step.helm
      input = step.input
      this.signal = step.signal
    }
    const now = this.tab.session.tick(input, laneNeighbours(vehicles, route.road))
    if (now) this.readout = now
    return now
  }

  /** One drawn frame, `ms` after the last. */
  frame(ms: number): void {
    const journey = this.tab.session.game?.journey
    this.was = new Map(this.vehicles.map((v) => [v.id, v.distance]))
    this.lastMs = ms
    this.tab.browser.now += ms
    if (!journey) return
    if (this.drive) {
      const road = this.drive
      this.tab.session.drive((stepMs) => {
        const byHand = this.tab.session.game?.journey?.control === 'manual'
        const { contact } = road.step((input, vehicles) => this.fly(input, vehicles, stepMs), () => this.signal)
        this.vehicles = road.vehicles
        if (!contact) return
        this.contacts++
        if (!byHand) this.contactsOnAutopilot++
        this.tab.session.crash(contact)
      })
      return
    }
    const now = this.fly(this.director?.input(), this.vehicles, ms)
    if (now && this.director) this.vehicles = this.director.follow(now, askOfTraffic(now, this.signal))
  }

  takeControls(): void {
    const journey = this.tab.session.game?.journey
    if (!journey || !this.readout || !canFlyManually(journeyRoute(journey), this.readout.distance)) return
    this.held = NOTHING_HELD
    this.helm = takeHelm(this.readout)
    if (!this.tab.session.setManualControl(true).ok) this.helm = null
  }

  handBack(): void {
    this.helm = null
    this.held = NOTHING_HELD
    this.tab.session.setManualControl(false)
  }

  /** A wild pilot: holds a speed control or changes lane. */
  mash(r: number): void {
    const journey = this.tab.session.game?.journey
    if (!journey || !this.helm || !this.readout) return
    if (r < 0.55) this.held = press(this.held, 'key', 'faster')
    else if (r < 0.65) this.held = press(this.held, 'key', 'slower')
    else if (r < 0.75) this.held = release(this.held, 'key')
    else {
      this.helm = steerOn(this.helm, r < 0.87 ? 'left' : 'right', journeyRoute(journey), this.readout.distance)
    }
  }

  /** The ship and what is near it, for a trace. */
  describe(): string {
    const ship = this.readout
    if (!ship) return ''
    const near = this.vehicles
      .filter((v) => !v.opposing && v.lane !== null && Math.abs(v.distance - ship.distance) < 200)
      .map((v) => `${v.kind}@${(v.distance - ship.distance).toFixed(0)}m lane ${v.lane} ${v.speed.toFixed(0)}m/s`)
    return `ship ${ship.phase} lane ${ship.lane} ${ship.speed.toFixed(0)}m/s stage ${ship.roadside?.stage ?? '-'}; ${near.join(', ')}`
  }

  /** Metres from the ship's nose to the tail of whoever is next ahead in its lane, while any of the hull is over a lane. */
  roomAhead(): number | null {
    const ship = this.readout
    if (!ship || ship.roadside?.hullClear) return null
    const gaps = this.vehicles
      .filter((v) => !v.opposing && v.lane === ship.lane && v.distance > ship.distance)
      .map((v) => v.distance - v.length / 2 - ship.distance - SHIP_LENGTH / 2)
    return gaps.length ? Math.min(...gaps) : null
  }

  /** What is wrong with the road as drawn this frame. */
  roadFaults(): string[] {
    const traffic = this.director?.traffic
    const ship = this.readout
    if (!traffic || !ship) return []
    const faults: string[] = []
    const clear = (a: { distance: number; length: number }, b: { distance: number; length: number }) =>
      Math.abs(a.distance - b.distance) - (a.length + b.length) / 2
    const journey = this.tab.session.game?.journey
    const lanes = journey ? journeyRoute(journey).road : null
    // Only what is on the ship's own level can touch it: a crossing road's traffic is over or under.
    const road = this.vehicles.filter((v) => !v.opposing && v.lane !== null && sameLevel(v, ship))
    for (const v of this.vehicles) {
      if (!v.opposing) continue
      // The first roads have oncoming traffic to the left of a fixed line; a keep-left road has it beyond the median, on the right.
      const ours =
        !lanes || lanes.rules === 'v7'
          ? v.lateral > OPPOSING_LATERAL
          : v.lateral - HULL_WIDTH / 2 < carriageway(lanes, v.distance)[1]
      if (ours) faults.push(`oncoming ${v.kind} in our lanes (lateral ${v.lateral.toFixed(0)})`)
    }
    if (!ship.roadside?.hullClear) {
      for (const v of road) {
        if (Math.abs(v.lateral - ship.lateral) < HULL_WIDTH && clear(v, { distance: ship.distance, length: SHIP_LENGTH }) < 0) {
          faults.push(`contact: ship (lane ${ship.lane}) and ${v.kind} (lane ${v.lane})`)
        }
      }
    }
    for (let a = 0; a < road.length; a++) {
      for (let b = a + 1; b < road.length; b++) {
        if (Math.abs(road[a].lateral - road[b].lateral) < HULL_WIDTH && clear(road[a], road[b]) < 0) {
          faults.push(`vehicles overlap: ${road[a].kind} and ${road[b].kind} in lane ${road[a].lane}`)
        }
      }
    }
    if (traffic.nudges > 0) {
      for (const v of road) {
        const from = this.was.get(v.id)
        if (from !== undefined) this.jumped = Math.max(this.jumped, v.distance - from - (Math.max(v.speed, 0) * this.lastMs) / 1000)
      }
      faults.push(`a vehicle was forced out of the ship's way (nudge, jumped ${this.jumped.toFixed(0)} m)`)
    }
    return faults
  }
}
