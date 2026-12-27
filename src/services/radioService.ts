import type { CommodityId, Contract, GameState, Journey, PendingEncounter, RadioAnswer } from '../types/game'
import { ENCOUNTER_DELAY_DAYS, TRAVEL_ENCOUNTER_MAP, withLog } from '../data/gameData'
import { readRoadside } from '../flight'
import { hashString } from '../utils/hash'
import { activeContracts } from './contractService'
import {
  applyEncounterResult,
  choiceBlockReason,
  choiceCost,
  convoyPallet,
  resolveEncounterChoice,
} from './encounterService'
import { journeyRoute } from './journeyService'

/**
 * Radio calls: the old mid-jump encounters, as offers a highway pilot can leave
 * unanswered.
 *
 *  1. A call never stops the ship and never needs an answer. Silence costs
 *     nothing, changes nothing and is not even written down.
 *  2. When a call is on the air is a place on the timetable, not a time of day.
 *     So a pause holds it, and a tab left hidden flies past it.
 *  3. Which calls a flight gets, and what comes of them, is drawn from the
 *     journey's own id. Reloading asks the same question and gets the same
 *     answer. An answered call is recorded on the journey and cannot be
 *     answered again.
 *  4. A stop comes first. Nobody takes a sales call while a patrol is pulling
 *     them over: see `stationBusy`.
 */

/** Real flying time between chances of a call, and the odds each comes to one. */
const CALL_SPACING_MS = 180_000
const CALL_CHANCE_PERCENT = 40

/** How long a call stays on the air, on the timetable. Shorter on a short hop. */
const CALL_OPEN_MS = 30_000
const CALL_OPEN_SHARE = 0.6

/** How near, on the timetable, a stop ahead has to be to take over the radio. */
export const STOP_CLEARS_RADIO_MS = 12_000

/**
 * The encounters that work as an offer: each has one choice worth making and
 * can be ignored. Demands, breakdowns and hazards do not, and a customs fine
 * would be a second one on top of the Space Patrol's.
 */
const CALLS: { type: string; accept: string; mayDelay?: boolean }[] = [
  { type: 'distress-signal', accept: 'assist' },
  { type: 'merchant-convoy', accept: 'buy' },
  { type: 'derelict-pod', accept: 'salvage' },
  { type: 'science-probe', accept: 'transmit' },
  { type: 'nav-anomaly', accept: 'investigate', mayDelay: true },
]

interface Slot {
  id: string
  call: (typeof CALLS)[number]
  /** On the air from and until, on the standard timetable. */
  fromMs: number
  untilMs: number
}

/** Every call this flight passes, whether or not anyone answers. */
export function radioSlots(journey: Journey): Slot[] {
  const open = journeyRoute(journey).profile[2]
  const chances = Math.max(1, Math.round((open.endMs - open.startMs) / CALL_SPACING_MS))
  const share = (open.endMs - open.startMs) / chances
  const length = Math.floor(Math.min(CALL_OPEN_MS, share * CALL_OPEN_SHARE))
  const slots: Slot[] = []
  for (let i = 0; i < chances; i++) {
    const id = `radio@${journey.id}~${i}`
    if (hashString(`${id}:roll`) % 100 >= CALL_CHANCE_PERCENT) continue
    const start = ((hashString(`${id}:start`) % 1000) / 1000) * (share - length)
    const fromMs = Math.floor(open.startMs + i * share + start)
    slots.push({
      id,
      call: CALLS[hashString(`${id}:pick`) % CALLS.length],
      fromMs,
      untilMs: fromMs + length,
    })
  }
  return slots
}

/**
 * Whether a stop has the ship's attention: held at one, or about to be.
 *
 * Patrols and services say for themselves when they need the ship. Any other
 * stop booked with `addStop` silences the radio without knowing it exists.
 */
export function stationBusy(journey: Journey, atMs = journey.flight.standardMs): boolean {
  if (!readRoadside(journeyRoute(journey), [], journey.flight, journey.roadside).radioAllowed) return true
  // A stop holding the ship is behind `atMs` and not cleared, so this covers it too.
  return journey.flight.stops.some((s) => !s.cleared && s.atMs - atMs <= STOP_CLEARS_RADIO_MS)
}

/** The call as an encounter, for the shared pricing and outcomes. Never stored. */
function asEncounter(journey: Journey, slot: Slot): PendingEncounter {
  return {
    id: slot.id,
    type: slot.call.type,
    originPlanetId: journey.originPlanetId,
    destinationPlanetId: journey.destinationPlanetId,
    departureDay: journey.departureDay,
    triggerDay: journey.departureDay,
    journeyDays: journey.gameDays,
    fuelCost: journey.fuelPaid,
  }
}

export interface RadioCall {
  id: string
  title: string
  icon: string
  description: string
  /** What accepting does, e.g. "Buy the pallet". */
  label: string
  detail: string
  risk?: string
  /** Exactly what accepting charges. */
  cost: number
  /** Exactly what a sale brings aboard. */
  goods?: { commodityId: CommodityId; units: number; unitPrice: number }
  /** Days accepting might add. Zero when it cannot. */
  mayDelayDays: number
  /** Deliveries aboard for this port that a day's delay would make late. */
  wouldMiss: Contract[]
  blockedReason?: string
  /** When it goes off the air, on the standard timetable. */
  untilMs: number
}

function slotAt(journey: Journey, atMs: number): Slot | undefined {
  return radioSlots(journey).find((s) => atMs >= s.fromMs && atMs < s.untilMs)
}

/** The call on the air now, priced, or null. `atMs` is for a view ahead of the last save. */
export function radioCall(state: GameState, atMs = state.journey?.flight.standardMs ?? 0): RadioCall | null {
  const { journey } = state
  if (!journey || stationBusy(journey, atMs)) return null
  const slot = slotAt(journey, atMs)
  if (!slot || journey.radio.some((a) => a.id === slot.id)) return null
  const encounter = asEncounter(journey, slot)
  const def = TRAVEL_ENCOUNTER_MAP[slot.call.type]
  const choice = def.choices.find((c) => c.id === slot.call.accept)!

  let cost = choiceCost(state, encounter, choice.id)
  let blockedReason = choiceBlockReason(state, encounter, choice.id)
  let goods: RadioCall['goods']
  if (slot.call.type === 'merchant-convoy') {
    const pallet = convoyPallet(state, encounter, choice.id)
    cost = pallet.units * pallet.unit
    if (pallet.units > 0) {
      goods = { commodityId: pallet.commodity.id, units: pallet.units, unitPrice: pallet.unit }
    } else {
      blockedReason ??= `Needs ${pallet.unit} cr - you have ${state.credits} cr.`
    }
  }
  const mayDelayDays = slot.call.mayDelay ? ENCOUNTER_DELAY_DAYS : 0
  const arriveDay = journey.departureDay + journey.gameDays
  return {
    id: slot.id,
    title: def.name,
    icon: def.icon,
    description: def.description,
    label: choice.label,
    detail: choice.detail,
    risk: choice.risk,
    cost,
    goods,
    mayDelayDays,
    wouldMiss: activeContracts(state).filter(
      (c) =>
        c.destinationPlanetId === journey.destinationPlanetId &&
        arriveDay <= c.deadlineDay &&
        arriveDay + mayDelayDays > c.deadlineDay,
    ),
    blockedReason,
    untilMs: slot.untilMs,
  }
}

/**
 * Answers the call on the air, once.
 *
 * Money and cargo change hands now. A lost day does not pass now: it is added
 * to the days booked, so the ship flies on and docks a day later in the
 * calendar, with that day's markets and deadlines settled along with the rest.
 */
export function answerCall(
  state: GameState,
  callId: string,
  accept: boolean,
): { state: GameState; error?: string } {
  const { journey } = state
  const call = radioCall(state)
  if (!journey || !call || call.id !== callId) return { state, error: 'That call has ended.' }
  const answered = (answer: RadioAnswer, next: GameState, days = 0): GameState => ({
    ...next,
    journey: { ...journey, gameDays: journey.gameDays + days, radio: [...journey.radio, answer] },
  })
  if (!accept) return { state: answered({ id: callId, accepted: false, summary: '' }, state) }
  if (call.blockedReason) return { state, error: call.blockedReason }

  const slot = slotAt(journey, journey.flight.standardMs)!
  const result = resolveEncounterChoice(state, asEncounter(journey, slot), slot.call.accept)
  const { daysDelta = 0, ...now } = result
  const choice = TRAVEL_ENCOUNTER_MAP[slot.call.type].choices.find((c) => c.id === slot.call.accept)!
  const summary = `${call.title}: ${result.message}`
  const next = answered({ id: callId, accepted: true, summary }, applyEncounterResult(state, now), daysDelta)
  return { state: withLog(next, call.icon, `${call.title} — ${choice.log}. ${result.message}`) }
}

/** The answer just given, while its call would still have been on the air. */
export function radioReply(journey: Journey, atMs = journey.flight.standardMs): RadioAnswer | null {
  const slot = slotAt(journey, atMs)
  return journey.radio.find((a) => a.accepted && a.id === slot?.id) ?? null
}
