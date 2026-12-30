import type { FuelStop, GameState, LogEntry, Rules } from '../types/game'
import { GAME_TARGET_NET_WORTH, withLog } from '../data/gameData'
import { DRIVE_STEP_MS, TRAFFIC_GAP_MS, shipIsOwned, type Contact, type FlightInput, type FlightReadout, type Neighbours } from '../flight'
import type { GameStore } from './gameStore'
import { settleContracts } from './contractService'
import type { FuelChoice } from './fuelService'
import { earnedWorth, netWorth } from './gameService'
import { answerCall } from './radioService'
import { buyCounterOffer } from './counterService'
import { buyFuel, repairEngine } from './serviceStop'
import { incidentUnderWay, recordContact } from './incidentService'
import { skipRecovery } from './recoveryService'
import { bookJourney, releaseStop, syncJourney } from './journeyService'
import { approveStop, takeRescue, type RescueOffer } from './fuelRescueService'
import { cancelStation, leaveStation, requestStation } from './stationService'
import { marketEventLogEntries } from './marketEventService'
import { SaveConflictError } from './saveConflict'
import { IN_FLIGHT, type TravelResult } from './travelService'

export interface ActionResult {
  ok: boolean
  message: string
  info?: TravelResult
}

/** A log line before it is stamped with the day `withLog` writes it on. */
export type LogLine = Omit<LogEntry, 'day'>

export interface SessionListener {
  /** The game to show. Not called for the frames of a flight between saves. */
  onGame(game: GameState | null): void
  /** A load finished. False means the save could not be read. */
  onLoad(ok: boolean): void
  onPersistError(failed: boolean): void
  /** A highway flight docked, on this tick or while the player was away. */
  onArrival(info: TravelResult): void
}

/** How often a flight is saved when nothing notable happens. */
export const CHECKPOINT_MS = 10_000

/** How long the view can go quiet before the heartbeat flies the ship instead. */
export const HEARTBEAT_MS = 1_000

const ELSEWHERE = 'This game was changed in another tab. Showing the latest.'

function stampProgress(next: GameState): GameState {
  const nw = netWorth(next)
  let stats = next.stats
  if (nw > stats.maxNetWorth) {
    stats = { ...stats, maxNetWorth: nw }
  }
  // Net worth alone is not an achievement: a ship bought outright with
  // starting credits clears the bar without ever trading. Require actual
  // realised profit from sales on top of the headline number.
  if (
    earnedWorth(next) >= GAME_TARGET_NET_WORTH &&
    stats.goodsSold > 0 &&
    stats.tradingProfit > 0 &&
    !stats.victory
  ) {
    stats = { ...stats, victory: true, victorySeen: false, victoryDay: next.day }
  }
  if (stats === next.stats) return next
  return { ...next, stats }
}

/** "18 cr fuel", with what came out of the tank when any did. */
export function fuelWords(r: TravelResult): string {
  const fromTank = r.fuel?.fromTank ?? 0
  return `${r.fuelCost} cr fuel${fromTank > 0 ? ` and ${fromTank} units from the tank` : ''}`
}

/** The one line a completed trip leaves in the log. */
export function jumpLogLine(r: TravelResult): LogLine {
  const days = r.days ?? 0
  return {
    icon: '🚀',
    text: `Jumped ${r.distanceLy} ly from ${r.fromName} to ${r.toName} (${fuelWords(r)}, ${days} day${
      days > 1 ? 's' : ''
    }).`,
  }
}

/**
 * Writes an action's own lines, then any market event that began or ended with
 * it. Scoped to the planet the player ends up at, which is what keeps a long
 * jump from reporting on every disruption that opened and closed in the sector
 * behind them.
 */
function withActionLog(before: GameState, after: GameState, lines: LogLine[]): GameState {
  let next = after
  for (const line of [
    ...lines,
    ...marketEventLogEntries(before.activeEvents, after.activeEvents, after.planetId, after.day, before.day),
  ]) {
    next = withLog(next, line.icon, line.text)
  }
  return next
}

/**
 * The game being played: the current state, the store behind it, and the only
 * ways to change it. No React in here, so the rules that protect a save -
 * what is refused in flight, when a flight is written, what happens when
 * another tab got there first - can be checked without a browser.
 */
export class GameSession {
  game: GameState | null = null
  // Monotonic token so a slower/older load() can never overwrite the result of
  // a newer one (e.g. the mount-time load resolving after a login reloads).
  private loadToken = 0
  private savedAt = 0
  private tickedAt = 0
  private lastInput: FlightInput = {}
  private lastNeighbours: Neighbours | undefined
  /** The instant a step of `drive` is at, while one is being taken. */
  private stepAt: number | null = null

  constructor(
    private readonly store: GameStore,
    private readonly listener: SessionListener,
    private readonly now: () => number = Date.now,
  ) {}

  /** Reads the stored save and carries on from it. A failure keeps the game in hand. */
  async load(): Promise<void> {
    const token = ++this.loadToken
    let loaded: GameState | null
    try {
      loaded = await this.store.load()
    } catch (err) {
      if (token !== this.loadToken) return
      console.error('Failed to load game:', err)
      this.listener.onLoad(false)
      return
    }
    if (token !== this.loadToken) return
    this.open(loaded)
    this.listener.onLoad(true)
  }

  /** Makes any load still running count for nothing. */
  abandonLoad(): void {
    this.loadToken++
  }

  private open(loaded: GameState | null): void {
    this.savedAt = this.now()
    if (loaded?.journey) {
      // Nobody was at the controls while the save was closed.
      const step = syncJourney(loaded, this.now())
      this.tickedAt = this.now()
      if (step.arrival) this.land(loaded, step.state, step.arrival)
      else this.show(stampProgress(step.state))
      return
    }
    // A save can be left on the last day of a deadline, and an expired contract
    // has to fail before the player is shown the board. Not mid-jump, though:
    // that trip settles its own contracts, once, when it lands. Nothing is
    // written, so this stays a pure read path.
    this.show(loaded && stampProgress(loaded.pendingEncounter ? loaded : settleContracts(loaded)))
  }

  private show(game: GameState | null): void {
    this.game = game
    this.listener.onGame(game)
  }

  commit(next: GameState): void {
    this.savedAt = this.now()
    this.show(stampProgress({ ...next, revision: next.revision + 1 }))
    this.track(this.store.save(this.game!), 'Failed to save game:')
  }

  /**
   * Replaces the game outright: a new one, or null to wipe the save. Only on the
   * player's word, because this is also what lets go of a save that could not be
   * read. That one is copied first, and if it cannot be, it is left where it is
   * and the new game goes unsaved.
   */
  replace(next: GameState | null): void {
    this.abandonLoad()
    this.show(next)
    if (this.store.setAside) {
      try {
        this.store.setAside()
      } catch (err) {
        console.error('Failed to back up the unreadable save:', err)
        this.listener.onPersistError(true)
        return
      }
      this.listener.onLoad(true)
    }
    if (next) this.track(this.store.save(next), 'Failed to save game:')
    else this.track(this.store.clear(), 'Failed to clear save:')
  }

  /** Writes the game in hand again, for an account that has just been created. */
  resave(): void {
    if (this.game) this.track(this.store.save(this.game), 'Failed to save game:')
  }

  private track(operation: Promise<void>, message: string): void {
    void operation.then(
      () => this.listener.onPersistError(false),
      (err: unknown) => {
        console.error(message, err)
        if (err instanceof SaveConflictError) {
          // The stored game is further on than this one. Carry on from it.
          this.listener.onPersistError(false)
          void this.load()
        } else {
          this.listener.onPersistError(true)
        }
      },
    )
  }

  /** True, and a reload started, if another tab has moved the save on. */
  private outOfDate(): boolean {
    if (!this.store.changedElsewhere?.()) return false
    void this.load()
    return true
  }

  /**
   * The shared spine of every player action: guard against "no active game",
   * run a pure service function, surface its error verbatim, then commit the
   * result with a log line.
   *
   * Each action supplies only what makes it distinct - how it runs, what its log
   * says, and what success reads like. A log may be more than one entry: an
   * interrupted jump ends with two facts worth keeping - what the encounter did,
   * and that the ship got there.
   *
   * `allowMidJump` exists for the one action that may run while a journey is
   * interrupted. Every other action is refused then, and all of them are refused
   * on a highway flight, because the ship is between planets: trading, waiting,
   * upgrading or setting off again would all be acts from two places at once.
   * That refusal is here rather than in the buttons so it holds whatever the UI
   * does.
   */
  act<R extends { state: GameState; error?: string }>(
    run: (state: GameState) => R,
    log: (before: GameState, after: GameState, result: R) => LogLine | LogLine[],
    done: (after: GameState, result: R) => { message: string; info?: TravelResult },
    allowMidJump = false,
  ): ActionResult {
    const before = this.game
    if (!before) return { ok: false, message: 'No active game.' }
    if (this.outOfDate()) return { ok: false, message: ELSEWHERE }
    if (!allowMidJump && before.pendingEncounter) {
      return { ok: false, message: 'An encounter is unresolved mid-jump — deal with it first.' }
    }
    if (before.journey) return { ok: false, message: IN_FLIGHT }
    const result = run(before)
    if (result.error) return { ok: false, message: result.error }
    const lines = log(before, result.state, result)
    this.commit(withActionLog(before, result.state, Array.isArray(lines) ? lines : [lines]))
    const { message, info } = done(result.state, result)
    return info ? { ok: true, message, info } : { ok: true, message }
  }

  /** Confirms a highway flight, on the rules it will finish under. The log line is written once, on arrival. */
  bookJourney(destId: string, rules: Rules = 'classic', fuel?: FuelChoice): ActionResult {
    this.lastInput = {}
    this.lastNeighbours = undefined
    return this.act(
      (state) => bookJourney(state, destId, this.now(), rules, fuel),
      () => [],
      () => ({ message: 'Departure confirmed.' }),
    )
  }

  /** Records a flight that has just docked, in the one write that ends it. */
  private land(before: GameState, after: GameState, arrival: TravelResult): void {
    // A recovery has written its own lines, with the claim.
    this.commit(withActionLog(before, after, arrival.recovery ? [] : [jumpLogLine(arrival)]))
    this.listener.onArrival(arrival)
  }

  /** Moves the flight up to now, writing it if it docked, if something happened, or if asked. */
  private fly(input: FlightInput | undefined, write: boolean, neighbours?: Neighbours): FlightReadout | null {
    const before = this.game
    if (!before?.journey) return null
    const now = this.stepAt ?? this.now()
    const step = syncJourney(before, now, input, neighbours)
    const handedOver = step.state.journey?.control !== before.journey.control
    const sinceSave = now - this.savedAt
    this.tickedAt = now
    this.lastInput = input ?? {}
    this.lastNeighbours = neighbours
    // Hovering at the tolerance can raise a warning many times over. Nothing is lost with it.
    const notable = step.events.some((e) => e.type !== 'speed-warning')
    if (!write && !notable && !handedOver && sinceSave >= 0 && sinceSave < CHECKPOINT_MS) {
      this.game = step.state
      return step.readout
    }
    // Asked before every write, so a flight another tab has already docked is
    // not docked again here.
    if (this.outOfDate()) return null
    if (step.arrival) this.land(before, step.state, step.arrival)
    else this.commit(step.state)
    return step.readout
  }

  /**
   * One frame of flight. Call as often as you like: the ship moves by the clock,
   * not by the number of calls. `input` is what the pilot and traffic ask for;
   * leaving it out hands the ship to the autopilot. `neighbours` is the traffic
   * around it, for a ship looking for a gap.
   *
   * Saved on reaching a stop, on entering a new stretch of road, and every
   * `CHECKPOINT_MS` - never per frame.
   */
  tick(input?: FlightInput, neighbours?: Neighbours): FlightReadout | null {
    return this.fly(input, false, neighbours)
  }

  /**
   * One frame of flight on the expansion's rules: as many whole steps as the
   * clock has room for, each the same length whatever the frame rate. `step`
   * moves everything on once, by way of `tick`, and what is left of the frame
   * waits for the next one. A gap nobody watched is a single step.
   */
  drive(step: (ms: number) => void): void {
    const now = this.now()
    for (;;) {
      const journey = this.game?.journey
      if (!journey) return
      const gap = now - journey.checkpointAt
      const whole = journey.paused || journey.checkpointAt <= 0 || gap < 0 || gap > TRAFFIC_GAP_MS
      if (!whole && gap < DRIVE_STEP_MS) return
      this.stepAt = whole ? now : journey.checkpointAt + DRIVE_STEP_MS
      try {
        step(whole ? Math.max(0, gap) : DRIVE_STEP_MS)
      } finally {
        this.stepAt = null
      }
      // Moved on by nothing: another tab has the flight.
      if (whole || this.game?.journey?.checkpointAt === journey.checkpointAt) return
    }
  }

  /** Two hulls have touched. Written at once, so that no reload can undo it. */
  crash(contact: Contact): void {
    if (!this.game || incidentUnderWay(this.game)) return
    const next = recordContact(this.game, contact, this.stepAt ?? this.now())
    if (next === this.game || this.outOfDate()) return
    const { reason } = next.voyage!.incident!.record
    this.commit(withLog(next, '💥', reason))
  }

  /** Goes straight to the port the ship is being towed to. */
  skipRecovery(): ActionResult {
    if (!this.game || !incidentUnderWay(this.game)) return { ok: false, message: 'There is nothing to skip.' }
    if (this.outOfDate()) return { ok: false, message: ELSEWHERE }
    this.game = skipRecovery(this.game)
    this.fly(undefined, true)
    return { ok: true, message: '' }
  }

  /** Keeps a flight moving when no view is drawing it. Call about once a second. */
  beat(): void {
    const quiet = this.now() - this.tickedAt
    if (quiet >= HEARTBEAT_MS || quiet < 0) this.tick()
  }

  /** The player has looked away: the autopilot takes over, and the flight is saved. */
  handOver(): void {
    this.fly(undefined, true)
  }

  setJourneyPaused(paused: boolean): ActionResult {
    return this.adjustJourney((state) => ({ state: { ...state, journey: { ...state.journey!, paused } } }), true)
  }

  setManualControl(manual: boolean): ActionResult {
    return this.adjustJourney((state) =>
      manual && shipIsOwned(state.journey!.roadside)
        ? { state, error: 'You cannot take over during a stop. The controls come back on the highway.' }
        : { state: { ...state, journey: { ...state.journey!, control: manual ? 'manual' : 'autopilot' } } },
    )
  }

  releaseStop(stopId: string): ActionResult {
    return this.adjustJourney((state) => releaseStop(state, stopId))
  }

  /** Asks to call at a service stop ahead, from either control mode. */
  requestStation(exitId: string): ActionResult {
    return this.adjustJourney((state) => requestStation(state, exitId))
  }

  /** Flies on past a stop that was asked for. */
  cancelStation(): ActionResult {
    return this.adjustJourney(cancelStation)
  }

  /** Leaves the berth, for nothing, at the next gap in the traffic. */
  leaveStation(): ActionResult {
    return this.adjustJourney(leaveStation)
  }

  /** Takes one of the ways on for a ship standing dry, as it was shown. */
  takeRescue(offer: RescueOffer): ActionResult {
    return this.adjustJourney((state) => takeRescue(state, offer))
  }

  /** Adds the fuel stop the player was shown to the plan. */
  approveFuelStop(stop: FuelStop): ActionResult {
    return this.adjustJourney((state) => approveStop(state, stop))
  }

  /** Takes or turns down the radio call on the air. Leaving it alone needs no call here. */
  answerCall(callId: string, accept: boolean): ActionResult {
    return this.adjustJourney((state) => answerCall(state, callId, accept))
  }

  /** Buys the fuel pack shown at the depot the ship is resting at. */
  buyFuel(stopId: string, offerId: string): ActionResult {
    return this.adjustJourney((state) => buyFuel(state, stopId, offerId))
  }

  /** Takes one of the other offers shown at the stop the ship is resting at. */
  buyOffer(stopId: string, offerId: string): ActionResult {
    return this.adjustJourney((state) => buyCounterOffer(state, stopId, offerId))
  }

  /** Pays for the service shown at the garage the ship is resting at. */
  repairEngine(stopId: string, offerId: string): ActionResult {
    return this.adjustJourney((state) => repairEngine(state, stopId, offerId))
  }

  /** Notes a port to look at later. Not an act of trade, so it is open in flight too. */
  markPlanet(planetId: string | null): ActionResult {
    if (!this.game) return { ok: false, message: 'No active game.' }
    if (this.outOfDate()) return { ok: false, message: ELSEWHERE }
    this.commit({ ...this.game, markedPlanetId: planetId })
    return { ok: true, message: '' }
  }

  /** Changes how the flight is flown from this moment, counting time up to it first. */
  private adjustJourney(
    change: (state: GameState) => { state: GameState; error?: string },
    afterCrash = false,
  ): ActionResult {
    if (!this.game?.journey) return { ok: false, message: 'There is no flight under way.' }
    if (this.outOfDate()) return { ok: false, message: ELSEWHERE }
    const before = this.game
    const step = syncJourney(before, this.now(), this.lastInput, this.lastNeighbours)
    if (step.arrival) {
      this.land(before, step.state, step.arrival)
      return { ok: false, message: 'Already docked.' }
    }
    if (!afterCrash && incidentUnderWay(step.state)) return { ok: false, message: 'Your truck is waiting for recovery.' }
    const result = change(step.state)
    if (result.error) return { ok: false, message: result.error }
    this.commit(result.state)
    return { ok: true, message: '' }
  }
}
