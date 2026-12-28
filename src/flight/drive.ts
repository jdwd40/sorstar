import { ContactWatch, type Contact } from './contact'
import { TICK_MS } from './constants'
import { askOfTraffic } from './manoeuvre'
import type { FlightInput, FlightReadout } from './progress'
import type { FlightRoute } from './route'
import { laneOpen } from './road'
import { HighwayDirector, type TrafficOptions, type TrafficVehicle } from './traffic'

/**
 * The ship, the traffic and whether they have touched, moved on together one
 * short step at a time (#53). On the expansion's rules a screen moves a flight
 * in steps of `DRIVE_STEP_MS` however often it draws, so what happens on the
 * road is the same at any frame rate and in any view.
 */
export const DRIVE_STEP_MS = TICK_MS

/** For this long after its lane ended under it, what the ship runs into is the road's doing and not the pilot's. */
export const FORCED_MS = 4_000

export interface DriveStep {
  /** Null when there was nothing to move. */
  readout: FlightReadout | null
  contact: Contact | null
}

export class Drive {
  readonly director: HighwayDirector
  /** Everything to draw. */
  vehicles: TrafficVehicle[]
  private readonly watch: ContactWatch
  private lane: number
  private forcedAt = -Infinity

  constructor(
    private readonly route: FlightRoute,
    seed: number,
    now: FlightReadout,
    private readonly options: TrafficOptions & {
      /** A pilot can hit things, and be hit. The autopilot never can. */
      crashes?: boolean
    } = {},
  ) {
    this.director = new HighwayDirector(route, seed, options)
    this.vehicles = this.director.follow(now)
    this.lane = now.lane
    this.watch = new ContactWatch(options.hull)
    this.watch.look(now, this.vehicles, false)
  }

  /**
   * One step. `fly` moves the ship, told what the autopilot asks for and who is
   * near. `yieldLane` is asked after it: the lane a pilot is waiting to enter,
   * null for none, undefined while the autopilot has the ship.
   */
  step(
    fly: (autopilot: FlightInput, vehicles: readonly TrafficVehicle[]) => FlightReadout | null,
    yieldLane: () => number | null | undefined,
  ): DriveStep {
    const readout = fly(this.director.input(), this.vehicles)
    if (!readout) return { readout: null, contact: null }
    // The save says who has the ship. The controls can be a frame or two behind it.
    const ask = askOfTraffic(readout, readout.byHand === false ? undefined : yieldLane())
    const mayTouch = this.options.crashes === true && ask.manual === true
    this.vehicles = this.director.follow(readout, { ...ask, mayTouch, crash: readout.crash })
    if (readout.lane !== this.lane && this.lane <= this.route.road.slow && !laneOpen(this.route.road, this.lane, readout.distance)) this.forcedAt = readout.elapsedMs
    this.lane = readout.lane
    const contact = this.watch.look(readout, this.vehicles, mayTouch)
    if (contact && readout.elapsedMs - this.forcedAt < FORCED_MS) contact.forced = true
    return { readout, contact }
  }
}
