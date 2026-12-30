import { cruiseOf, eventAhead, type CameraSign, type FlightReadout, type FlightRoute, type RoadEvent } from '../../../flight'
import { fuelOutlook, type FuelOutlook } from '../../../services/fuelRescueService'
import { journeyRoute } from '../../../services/journeyService'
import type { GameState } from '../../../types/game'
import { fmt } from '../../../utils/format'
import { closureText, mergeSide, warningText } from '../hazards'

/**
 * What the safety strip says, worked out from what the road already shows: a
 * patrol near enough to announce, a signed camera, the boards for something in
 * the way, the fuel outlook and a signed change of limit. Nothing here looks
 * for anything the signs have not given away, so a hidden radar stays hidden.
 * No renderer in here.
 */

/** Metres in steps, so a figure that is only roughly known does not flicker. */
const ahead = (metres: number): string =>
  metres < 1000 ? `${Math.ceil(metres / 50) * 50} m` : `${(metres / 1000).toFixed(1)} km`

export interface PatrolLine {
  state: 'quiet' | 'ahead' | 'watching'
  text: string
  /** A signed camera still ahead, shown beside the patrol. */
  camera: string | null
  /** For a screen reader: no distances, so it is said once for each change. */
  said: string
}

export function patrolLine(now: FlightReadout, signs: readonly CameraSign[]): PatrolLine {
  const near = now.roadside?.patrolAhead
  const sign = signs.find((s) => now.distance >= s.distance && now.distance < s.cameraAt)
  const camera = sign ? `Camera ${ahead(sign.cameraAt - now.distance)}` : null
  if (!near) {
    return { state: 'quiet', text: 'No patrol in sight', camera, said: sign ? `Speed camera ahead. The limit is ${now.speedLimit}.` : '' }
  }
  const watching = now.distance >= near.patrol.from
  return {
    state: watching ? 'watching' : 'ahead',
    text: watching ? 'Patrol watching' : `Patrol ahead · ${ahead(near.distanceAhead)}`,
    camera,
    said: `${watching ? 'Patrol watching' : 'Patrol ahead'}${sign ? ', and a speed camera' : ''}. The limit is ${now.speedLimit}.`,
  }
}

export interface RoadNotice {
  kind: 'hazard' | 'fuel' | 'limit'
  text: string
  said: string
}

/** The fuel outlook for where the ship is now: the save in hand is a little behind it. */
export function outlookNow(game: GameState, now: FlightReadout): FuelOutlook | null {
  const { journey } = game
  if (!journey || now.roadside?.owned) return null
  const at = { ...game, journey: { ...journey, flight: { ...journey.flight, distance: now.distance, speed: now.speed, lane: now.lane } } }
  const fuel = game.voyage?.fuel
  const seen = fuel && now.fuel ? { ...at, voyage: { ...game.voyage!, fuel: { ...fuel, effort: now.fuel.effort, coasted: now.fuel.coasted } } } : at
  // Fuel is counted from the truck's own cruise up (#178), whatever that is on this trip.
  return fuelOutlook(seen, now.speed / cruiseOf(journeyRoute(journey)))
}

const FUEL_TEXT = {
  'slow-down': 'Slow down, or the fuel will not last',
  'take-stop': 'Fuel short: approve a stop below',
  'will-run-dry': 'Fuel will not last: see below',
}

/** How close to a shut lane moving out of it can no longer wait: where the MERGE board stands. */
const MOVE_NOW_M = 600

function hazard(event: RoadEvent, distance: number): RoadNotice {
  const side = mergeSide(event)
  const what = closureText(event)
  const text =
    distance >= event.start
      ? `${what} here · ${ahead(event.end - distance)} left`
      : `${side ? `Move ${side}: ${what.toLowerCase()}` : `${what} ahead`} · ${ahead(event.start - distance)}`
  return { kind: 'hazard', text, said: warningText(event, distance) }
}

/**
 * The one other thing to act on. A lane to move out of now, then fuel, then
 * anything else in the way, then the next limit.
 */
export function roadNotice(
  route: FlightRoute,
  now: FlightReadout,
  events: readonly RoadEvent[],
  fuel: FuelOutlook['warning'],
): RoadNotice | null {
  const event = eventAhead(events, now.distance, now.elapsedMs)
  const away = event ? event.start - now.distance : 0
  if (event && mergeSide(event) && away > 0 && away <= MOVE_NOW_M) return hazard(event, now.distance)
  if (fuel) return { kind: 'fuel', text: FUEL_TEXT[fuel], said: `${FUEL_TEXT[fuel]}.` }
  if (event) return hazard(event, now.distance)
  const limit = route.signs.find(
    (sign) => sign.kind === 'limit' && now.distance >= sign.distance && now.distance < sign.appliesAt,
  )
  if (limit?.kind !== 'limit') return null
  const change = `Limit ${limit.speedLimit < now.speedLimit ? 'drops' : 'rises'} to ${fmt(limit.speedLimit)} m/s`
  return { kind: 'limit', text: `${change} · ${ahead(limit.appliesAt - now.distance)}`, said: `${change} ahead.` }
}
