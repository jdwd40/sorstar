/**
 * Everything the flight checker knows about the flight code: how a frame is
 * flown and what the road looks like. When the road changes, change this file.
 *
 * A frame here is the frame the app flies: `FlightDeck.useFlight` and
 * `useHelm.tick`, over a real `GameSession` and local store.
 */
import {
  HULL_WIDTH,
  HighwayDirector,
  OPPOSING_LATERAL,
  SHIP_LENGTH,
  askOfTraffic,
  laneNeighbours,
  type FlightInput,
  type FlightReadout,
  type TrafficVehicle,
} from '../src/flight'
import { canFlyManually, flyByHand, press, release, steer, takeHelm, NOTHING_HELD, type HeldControls, type Helm } from '../src/flight/manual'
import { segmentAt } from '../src/flight'
import { journeyRoute } from '../src/services/journeyService'
import type { Tab } from './verify-journey'

export class Cockpit {
  private director: HighwayDirector | null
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
    this.director = journey && traffic ? new HighwayDirector(journeyRoute(journey), journey.seed) : null
    this.readout = tab.session.tick()
    if (this.director && this.readout) this.vehicles = this.director.follow(this.readout)
  }

  /** One drawn frame, `ms` after the last. */
  frame(ms: number): void {
    const journey = this.tab.session.game?.journey
    this.was = new Map(this.vehicles.map((v) => [v.id, v.distance]))
    this.lastMs = ms
    this.tab.browser.now += ms
    if (!journey) return
    const route = journeyRoute(journey)
    let input: FlightInput | undefined = this.director?.input()
    let signal: number | null | undefined
    if (journey.control !== 'manual') this.helm = null
    if (this.helm && this.readout && canFlyManually(route, this.readout.distance)) {
      const step = flyByHand(route, this.helm, this.held, this.readout, this.vehicles, journey.paused ? 0 : ms)
      this.helm = step.helm
      input = step.input
      signal = step.signal
    }
    const now = this.tab.session.tick(input, laneNeighbours(this.vehicles))
    if (!now) return
    this.readout = now
    if (this.director) this.vehicles = this.director.follow(now, askOfTraffic(now, signal))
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
      const lanes = segmentAt(journeyRoute(journey), this.readout.distance).laneCentres.length
      this.helm = steer(this.helm, r < 0.87 ? 'left' : 'right', lanes)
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

  /** What is wrong with the road as drawn this frame. */
  roadFaults(): string[] {
    const traffic = this.director?.traffic
    const ship = this.readout
    if (!traffic || !ship) return []
    const faults: string[] = []
    const clear = (a: { distance: number; length: number }, b: { distance: number; length: number }) =>
      Math.abs(a.distance - b.distance) - (a.length + b.length) / 2
    const road = this.vehicles.filter((v) => !v.opposing && v.lane !== null)
    for (const v of this.vehicles) {
      if (v.opposing && v.lateral > OPPOSING_LATERAL) faults.push(`oncoming ${v.kind} in our lanes (lateral ${v.lateral.toFixed(0)})`)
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
