/**
 * Checks for running low and running dry (#51): the warning, the stop on the
 * shoulder, and the three ways on. Run as part of `npm run verify`.
 */
import { pathToFileURL } from 'node:url'
import { PLANETS } from '../src/data/gameData'
import { whenDry } from '../src/components/flight/cockpit/coasting'
import { CRUISE_SPEED, MERGE_LENGTH, SLIP_LENGTH, hullIsClear, type FlightInput } from '../src/flight'
import { fuelOf, perMetre, readFuel, routeNeed, tankOf, type FuelChoice } from '../src/services/fuelService'
import { TOW_MS, approveStop, fuelOutlook, isDry, rescueOffers, takeRescue, type RescueKind, type RescueOffer } from '../src/services/fuelRescueService'
import { createNewGame } from '../src/services/gameService'
import { bookJourney, journeyRoute, syncJourney } from '../src/services/journeyService'
import { migrate } from '../src/services/migrate'
import { RESERVE_CAPACITY, confirmOutfit, outfitOffers } from '../src/services/outfittingService'
import { MAX_STEP, withStep } from '../src/services/shipService'
import { stationsOn } from '../src/services/stationService'
import type { TravelResult } from '../src/services/travelService'
import type { GameState, Ship } from '../src/types/game'

type Check = (cond: boolean, label: string) => void

const START = 1_700_000_000_000
const FAST: FlightInput = { cruiseSpeed: 1_000 }
const reload = (s: GameState): GameState => migrate(JSON.parse(JSON.stringify(s)) as GameState)
const bare = (s: GameState): string => JSON.stringify({ ...reload(s), updatedAt: 0, revision: 0 })
const near = (a: number, b: number) => Math.abs(a - b) < 1e-3
const LOAD = { food: 7 }

const booked = (to: string, ship: Partial<Ship> = {}, over: Partial<GameState> = {}, choice: FuelChoice = 'enough'): GameState => {
  const game = createNewGame()
  const { state, error } = bookJourney({ ...game, credits: 2_000, ...over, cargo: { ...game.cargo, ...LOAD }, ship: { ...game.ship, ...ship } }, to, START, 'chill', choice)
  if (error) throw new Error(error)
  return state
}

interface Flown { state: GameState; now: number; arrival: TravelResult | null }
interface Options { byHand?: boolean; frame?: number; reload?: boolean; until?: (s: GameState) => boolean }

/** Flies on until it docks, or `until` says stop. By hand is flat out whenever the pilot may have the ship. */
function fly(from: GameState, at: number, { byHand = true, frame = 50, reload: often = false, until }: Options = {}): Flown {
  let state = from
  for (let now = at + frame, i = 0; now < at + 5_400_000; now += frame, i++) {
    if (byHand && state.journey!.control !== 'manual' && !state.journey!.roadside.manoeuvre) {
      state = { ...state, journey: { ...state.journey!, control: 'manual' } }
    }
    const sync = syncJourney(state, now, byHand ? { ...FAST, lane: state.journey!.flight.lane } : {})
    state = sync.state
    if (sync.arrival) return { state, now, arrival: sync.arrival }
    if (often && i % 50 === 0) state = reload(state)
    if (until?.(state)) return { state, now, arrival: null }
  }
  throw new Error('the flight never ended')
}
const runDry = (from: GameState, options: Options = {}): Flown => fly(from, START, { ...options, until: isDry })
const offer = (s: GameState, kind: RescueKind): RescueOffer => rescueOffers(s).find((o) => o.kind === kind)!
const take = (s: GameState, kind: RescueKind): GameState => {
  const { state, error } = takeRescue(s, offer(s, kind))
  if (error) throw new Error(`${kind}: ${error}`)
  return state
}
const spent = (s: GameState): number => -s.ledger.entries.reduce((sum, e) => sum + e.amount, 0)
const aboard = (s: GameState): number =>
  readFuel(fuelOf(s, s.journey!), journeyRoute(s.journey!), s.ship, s.journey!.flight.distance).aboard

export function verifyRescue(check: Check): void {
  verifyDry(check)
  verifyChoices(check)
  verifyReserve(check)
  verifyWarnings(check)
  verifyLastStretch(check)
  verifyPatrol(check)
  verifyUntouched(check)
}

function verifyDry(check: Check): void {
  const start = booked('telos')
  const slices = [20, 50, 100].map((frame) => runDry(start, { frame }).state.journey!)
  const again = runDry(start, { reload: true }).state.journey!
  const route = journeyRoute(slices[0])
  check(
    [...slices, again].every((j) => near(j.flight.distance, slices[0].flight.distance) && j.roadside.manoeuvre!.refId === slices[0].roadside.manoeuvre!.refId),
    'rescue: flat out, the tank runs dry at one place at 20, 50 and 100 ms a frame and across reloads',
  )
  check(slices.every((j) => j.flight.speed === 0 && hullIsClear(route, j.flight)), 'rescue: the ship comes to rest with the whole hull off the lanes')
  const dry = runDry(start)
  const waited = syncJourney(dry.state, dry.now + 600_000).state
  check(isDry(waited) && waited.credits === dry.state.credits && near(waited.journey!.flight.distance, dry.state.journey!.flight.distance),
    'rescue: it waits there as long as the player likes, for nothing')
}

function verifyChoices(check: Check): void {
  // The first road has no depot left where the ship runs dry; the second has, and is too long for the reserve.
  for (const [from, to, money, credits] of [
    ['eden', 'nextera', 'cash', null], ['eden', 'nextera', 'no cash', 0],
    ['drax', 'korbant', 'cash', null], ['drax', 'korbant', 'no cash', 0],
  ] as const) {
    const at = runDry(booked(to, { reserveUnits: RESERVE_CAPACITY }, { planetId: from }))
    const before = reload(credits === null ? at.state : { ...at.state, credits })
    const { journey } = before
    for (const kind of ['delivery', 'tow', 'reserve'] as const) {
      const shown = offer(before, kind)
      if (shown.refusal) {
        check(kind === 'tow' && stationsOn(journeyRoute(journey!)).every((s) => !s.services.includes('fuel') || s.exit.distance <= journey!.flight.distance), `rescue, ${from} to ${to}, ${money}: no ${kind}: ${shown.refusal}`)
        continue
      }
      const after = take(before, kind)
      const twice = takeRescue(after, shown)
      const reloaded = takeRescue(reload(after), shown)
      check(bare(take(reload(before), kind)) === bare(after) && !!twice.error && twice.state === after && !!reloaded.error,
        `rescue, ${from} to ${to}, ${money}: ${kind} is the same after a reload before it, and cannot be had twice, reloaded or not`)
      const owed = after.debts.reduce((sum, d) => sum + d.owed, 0) - before.debts.reduce((sum, d) => sum + d.owed, 0)
      check(
        shown.payNow + shown.owed === shown.price && before.credits - after.credits === shown.payNow && owed === shown.owed &&
          spent(after) - spent(before) === shown.payNow && after.credits >= 0 && (credits !== 0 || shown.payNow === 0),
        `rescue, ${from} to ${to}, ${money}: ${kind} costs ${shown.payNow} cr now and ${shown.owed} cr at port, once`,
      )
      const exit = shown.exitId && journeyRoute(journey!).exits.find((e) => e.id === shown.exitId)
      const flight = after.journey!.flight
      check(
        near(aboard(after), shown.units) && after.journey!.destinationPlanetId === to &&
          (exit
            ? near(flight.distance, exit.distance + SLIP_LENGTH) && flight.elapsedMs === journey!.flight.elapsedMs + TOW_MS
            : near(flight.distance, journey!.flight.distance)),
        `rescue, ${from} to ${to}, ${money}: ${kind} leaves ${shown.units} units aboard, ${exit ? 'at the depot' : 'where the ship stood'}, still bound for ${to}`,
      )
      if (!shown.enough) {
        check(isDry(fly(after, at.now, { byHand: false, until: isDry }).state), `rescue, ${from} to ${to}, ${money}: a ${kind} said to be too little is: it runs dry again`)
        continue
      }
      // Then on to port on the autopilot, by the frame, in one go, and reloading.
      const ends = [fly(after, at.now, { byHand: false }), fly(after, at.now, { byHand: false, reload: true })]
      const whole = syncJourney(after, at.now + 1_700_000)
      const end = ends[0].state
      check(
        ends[0].arrival !== null && whole.arrival !== null && [ends[1].state, whole.state].every((s) => s.credits === end.credits && near(tankOf(s.ship), tankOf(end.ship)) && s.day === end.day) &&
          end.planetId === to && end.day === journey!.departureDay + journey!.gameDays && end.cargo.food === LOAD.food &&
          end.credits === after.credits && tankOf(end.ship) >= 0,
        `rescue, ${from} to ${to}, ${money}: after the ${kind} it docks at ${to} on the day booked, hold intact, nothing more to pay, ${tankOf(end.ship).toFixed(2)} units left`,
      )
      const f = ends[0].arrival!.fuel!
      check(near(f.metered!.start + f.metered!.boughtAtPort + f.depotUnits - f.used, f.carriedForward), `rescue, ${from} to ${to}, ${money}: ${kind}: fuel bought, burned and left agree on the report`)
    }
  }
}

function verifyReserve(check: Check): void {
  const none = runDry(booked('telos')).state
  const emptied = runDry(booked('telos', { reserveUnits: 0 })).state
  check(/Not fitted/.test(offer(none, 'reserve').refusal ?? '') && /spent/.test(offer(emptied, 'reserve').refusal ?? '') && [none, emptied].every((s) => takeRescue(s, offer(s, 'reserve')).state === s),
    'rescue: a reserve that is not fitted, or is spent, is refused and says which')
  check([none, emptied].every((s) => rescueOffers({ ...s, credits: 0 }).some((o) => o.refusal === null)), 'rescue: with no cash and no reserve there is still a way on')

  // A reserve too small to get there: it runs dry again, and the reserve is not there a second time.
  const first = runDry(booked('telos', { reserveUnits: 1 }))
  const used = take(first.state, 'reserve')
  const second = fly(used, first.now, { until: isDry })
  check(
    offer(first.state, 'reserve').units === 1 && !!second.state.journey && offer(second.state, 'reserve').refusal !== null && second.state.ship.reserveUnits === 0 &&
      fly(take(second.state, 'delivery'), second.now, { byHand: false }).state.planetId === 'telos',
    'rescue: a reserve gives what is in it and no more, and running dry again is helped again',
  )
  const home = { ...createNewGame(), credits: 2_000 }
  const docked: GameState = { ...home, ship: { ...home.ship, reserveUnits: 3 } }
  const refill = outfitOffers(docked).find((o) => o.id === 'reserve-fill')!
  const filled = confirmOutfit(docked, refill, 'chill')
  const worth = (s: GameState) => -outfitOffers(s).find((o) => o.id === 'reserve-off')!.price
  check(worth(filled.state) - worth(docked) === refill.price, `rescue: a part-used reserve sells for less, by what filling it would cost (${worth(docked)} and ${worth(filled.state)} cr)`)
  check(!filled.error && filled.state.ship.reserveUnits === RESERVE_CAPACITY && docked.credits - filled.state.credits === refill.price && !!confirmOutfit(filled.state, refill, 'chill').error,
    `rescue: the reserve is refilled at a shipyard for ${refill.price} cr, once`)
}

function verifyWarnings(check: Check): void {
  const seen: string[] = []
  let lastSlow: Flown | null = null
  let firstStop: Flown | null = null
  let now = START
  const watch = (s: GameState): boolean => {
    now += 50
    const outlook = fuelOutlook(s, s.journey!.flight.speed / CRUISE_SPEED)!
    const warning = outlook.warning ?? 'none'
    if (seen[seen.length - 1] !== warning) seen.push(warning)
    if (warning === 'slow-down') lastSlow = { state: s, now, arrival: null }
    if (warning === 'take-stop') firstStop ??= { state: s, now, arrival: null }
    return isDry(s)
  }
  const dry = fly(booked('telos', {}, {}, 'spare'), START, { until: watch })
  const order = ['none', 'slow-down', 'take-stop', 'will-run-dry']
  check(dry.arrival === null && seen.join() === order.join(), `rescue: flat out, the warnings come in order: ${seen.join(', ')}`)
  const slow = lastSlow as Flown | null
  const stop = firstStop as Flown | null
  if (!slow || !stop) return
  const handBack = (s: GameState): GameState => ({ ...s, journey: { ...s.journey!, control: 'autopilot' } })
  const home = fly(handBack(slow.state), slow.now, { byHand: false, until: isDry })
  check(home.arrival !== null, 'rescue: handing back at the last "slow down" gets there without running dry')

  const shown = fuelOutlook(stop.state)!.stop!
  const added = approveStop(stop.state, shown)
  check(
    !added.error && added.state.credits === stop.state.credits && !!approveStop(stop.state, { ...shown, cost: shown.cost - 1 }).error && !!approveStop({ ...stop.state, credits: 0 }, shown).error,
    'rescue: a stop is added at the price shown, costs nothing until the pump, and is refused without the money',
  )
  const passed = fly(stop.state, stop.now, { until: (s) => fuelOutlook(s)!.warning === 'will-run-dry' })
  check(!!approveStop(passed.state, shown).error && isDry(fly(passed.state, passed.now, { until: isDry }).state), 'rescue: with its exit missed the stop is no longer on offer, and the ship ends on the shoulder with a way on')
  const flown = fly(handBack(added.state), stop.now, { byHand: false, until: isDry })
  check(flown.arrival !== null && stop.state.credits - flown.state.credits === shown.cost, `rescue: the added stop at ${shown.name} gets the ship to port for the ${shown.cost} cr quoted`)
}

/** What the warning says comes of running dry, against where the ship ends up, on every road. */
function verifyLastStretch(check: Check): void {
  const said = { shoulder: 0, either: 0, coast: 0 }
  const wrong: string[] = []
  for (const a of PLANETS) {
    for (const b of PLANETS) {
      if (a.id === b.id) continue
      const trip = bookJourney({ ...createNewGame(), planetId: a.id, credits: 5_000 }, b.id, START, 'chill', 'full')
      if (trip.error) continue
      const route = journeyRoute(trip.state.journey!)
      const last = route.profile[2].endDistance - SLIP_LENGTH - MERGE_LENGTH
      for (const off of [-6_000, -4_500, -2_000, -300, 300, 3_000]) {
        const from = last + off - 1_500
        if (from < route.profile[2].startDistance) continue
        const at = fly(trip.state, START, { byHand: false, frame: 1_000, until: (s) => s.journey!.flight.distance >= from && !s.journey!.roadside.manoeuvre })
        if (at.arrival) continue
        const journey = at.state.journey!
        const fuel = fuelOf(at.state, journey)
        const low: GameState = { ...at.state, voyage: { ...at.state.voyage!, fuel: { ...fuel, stops: [], filled: (last + off + fuel.effort) * perMetre(fuel, route) } } }
        const words = whenDry(fuelOutlook(low, journey.flight.speed / CRUISE_SPEED)!, route, journey.flight.distance)
        const end = fly(low, at.now, { byHand: false, frame: 500, until: isDry }).arrival ? 'coast' : 'shoulder'
        said[words]++
        if (words !== 'either' && words !== end) wrong.push(`${a.id} to ${b.id} ${off} m: said ${words}, was ${end}`)
      }
    }
  }
  check(said.shoulder > 0 && said.coast > 0 && wrong.length === 0, `rescue: the warning is right about running dry near port: ${JSON.stringify(said)}${wrong.length ? `; ${wrong.slice(0, 6).join('; ')}` : ''}`)
}

/** Dry while a patrol has the ship, or just before. Both have their turn, and neither twice. */
function verifyPatrol(check: Check): void {
  const caught = ['telos', 'korbant', 'straton', 'aurelia', 'nextera']
    .map((to) => fly(booked(to, withStep(createNewGame().ship, 'engine', MAX_STEP), {}, 'full'), START, { until: (s) => s.journey!.roadside.patrol.offence !== null || isDry(s) }))
    .find((f) => f.state.journey?.roadside.patrol.offence)
  if (!caught) return check(false, 'rescue: no patrol caught a flat-out ship')
  for (const left of [0, 300, 3_000]) {
    const journey = caught.state.journey!
    const fuel = fuelOf(caught.state, journey)
    const filled = (journey.flight.distance + fuel.effort + left) * perMetre(fuel, journeyRoute(journey))
    const low: GameState = { ...caught.state, voyage: { ...caught.state.voyage!, fuel: { ...fuel, filled } } }
    const dry = fly(low, caught.now, { byHand: false, reload: true, until: isDry })
    if (dry.arrival) { check(false, 'rescue: the ship never ran dry'); continue }
    const end = fly(take(dry.state, 'delivery'), dry.now, { byHand: false, reload: true })
    const fines = end.arrival!.fines!.length
    const rescues = end.state.ledger.entries.filter((e) => e.id.includes('/rescue')).length
    check(end.state.planetId === journey.destinationPlanetId && fines === 1 && rescues === 1, `rescue: out of fuel ${left} m after a patrol calls: ${fines} fine, ${rescues} rescue, and on to port`)
  }
}

/** Any ship, any road, left alone: never dry, in small steps or one long one. */
function verifyUntouched(check: Check): void {
  let flown = 0
  let dry = 0
  for (const a of PLANETS) {
    for (const b of PLANETS) {
      if (a.id === b.id) continue
      for (const share of [1, 0.6]) {
        const game = createNewGame()
        const ship = share === 1 ? game.ship : { ...game.ship, tankUnits: Math.ceil(routeNeed(a.id, b.id, game.ship) * share) }
        const trip = bookJourney({ ...game, planetId: a.id, credits: 5_000, ship }, b.id, START, 'chill', 'enough')
        if (trip.error) continue
        for (const frame of [1_000, 1_700_000]) {
          const end = fly(trip.state, START, { byHand: false, frame, until: (s) => s.journey?.roadside.manoeuvre?.owner === 'fuel' })
          flown++
          if (!end.arrival || end.state.ledger.entries.some((e) => e.id.includes('rescue'))) dry++
        }
      }
    }
  }
  check(flown > 80 && dry === 0, `rescue: ${flown} untouched autopilot trips on every road, with and without planned stops: ${dry} ran dry`)
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  let failed = 0
  verifyRescue((cond, label) => {
    if (!cond) failed++
    console.log(`${cond ? '✓' : '✗ FAILED'} ${label}`)
  })
  process.exit(failed ? 1 : 0)
}
