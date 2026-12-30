import type { Fault, Incident } from '../types/incident'
import type { Contact, ContactSample } from './contact'

/**
 * What a contact amounts to (#53): how hard, and whose fault. Decided once, at
 * the moment of contact, from what was seen in the seconds before it. The
 * answer is saved with what it was based on and never worked out again.
 *
 * The rule of the road: the one behind is at fault for a rear impact, the one
 * moving across for a side impact. The exception is a sudden cut-in, when the
 * one behind had no room to stop. Where what was seen does not settle it, it is
 * `unresolved` and the player is not blamed.
 */

/** Whether a pilot on the expansion's rules can collide with anything. There is recovery to follow it (#54). */
export const CRASHES_ON = true

/** In the lane ahead for longer than this is nobody's cut-in. */
export const CUT_IN_MS = 3_000
/** Moving across by this much in the last second is a move, not a wobble. In metres. */
const MOVED = 1
const LOOK_BACK_MS = 1_000
/** What a careful driver behind is allowed: this long to react, then this much braking, in m/s². */
const REACTION_S = 1
const FAIR_BRAKING = 40
/** Speeding up by this much, in m/s, after someone pulls in is not avoiding them. */
const SPED_UP = 5
/** And slowing by this much after pulling in takes away the room that was left (#204). */
const SLOWED = 8

/** Coming together this fast, in m/s, is as bad as it gets. */
const WORST_CLOSING = 120
const LEAST_ENERGY = 0.05
/** Share of a speed difference that counts when hulls only scrape past each other. */
const SCRAPE = 0.4

/** What the record keeps. Numbers as they were seen, for the statement and the view. */
export interface IncidentEvidence extends Pick<
  Contact,
  'ms' | 'lane' | 'lateral' | 'height' | 'otherAhead' | 'part' | 'closing' | 'sideways' | 'vehicle' | 'samples'
> {
  /** What decided it. */
  finding: Finding
}

export type Finding =
  | 'followed-too-close'
  | 'cut-in'
  | 'cut-in-and-sped-up'
  | 'cut-in-and-braked'
  | 'moved-across'
  | 'both-moved'
  | 'not-seen'
  | 'lane-ended'

interface Judgement {
  fault: Fault
  finding: Finding
}

/** 0 to 1, by the square of the speed they met at. */
export function energyOf({ axis, closing, sideways }: Pick<Contact, 'axis' | 'closing' | 'sideways'>): number {
  const met = axis === 'rear' ? closing : Math.hypot(closing * SCRAPE, sideways)
  return Math.round(Math.min(1, Math.max(LEAST_ENERGY, (met / WORST_CLOSING) ** 2)) * 1000) / 1000
}

type Side = 'ship' | 'other'
const against = (side: Side): Fault => (side === 'ship' ? 'player' : 'npc')

/** The look nearest `ms`, no earlier than the record goes. */
const lookAt = (samples: readonly ContactSample[], ms: number): ContactSample =>
  samples.find((s) => s.ms >= ms) ?? samples[samples.length - 1]

/** How far one of them moved towards the other's line in the second before `until`. */
function movedIn(samples: readonly ContactSample[], side: Side, until: ContactSample): number {
  const from = lookAt(samples, until.ms - LOOK_BACK_MS)
  const towards = Math.sign(from[side === 'ship' ? 'other' : 'ship'].lateral - from[side].lateral)
  return (until[side].lateral - from[side].lateral) * towards
}

export function judge({ axis, otherAhead, samples }: Pick<Contact, 'axis' | 'otherAhead' | 'samples'>): Judgement {
  const touch = samples[samples.length - 1]
  if (samples.length < 3) return { fault: 'unresolved', finding: 'not-seen' }

  if (axis === 'side') {
    const ship = movedIn(samples, 'ship', touch) > MOVED
    const other = movedIn(samples, 'other', touch) > MOVED
    if (ship === other) return { fault: 'unresolved', finding: ship ? 'both-moved' : 'not-seen' }
    return { fault: against(ship ? 'ship' : 'other'), finding: 'moved-across' }
  }

  const lead: Side = otherAhead ? 'other' : 'ship'
  const behind: Side = otherAhead ? 'ship' : 'other'
  // When the one ahead came into the path of the one behind.
  let clear = samples.length - 1
  while (clear >= 0 && samples[clear].beside <= 0) clear--
  const entry = samples[clear + 1]
  const closing = Math.max(0, entry[behind].speed - entry[lead].speed)
  // Still a cut-in for as long as a careful driver would have been braking for it (#204): closing at
  // 130 m/s that is over four seconds, and the one who pulled out is no less to blame for the last of them.
  const stillBraking = (REACTION_S + closing / FAIR_BRAKING) * 1000 + 500
  if (clear < 0 || touch.ms - entry.ms > Math.max(CUT_IN_MS, stillBraking)) return { fault: against(behind), finding: 'followed-too-close' }
  const leadMoved = movedIn(samples, lead, entry) > MOVED
  const behindMoved = movedIn(samples, behind, entry) > MOVED
  if (leadMoved && behindMoved) return { fault: 'unresolved', finding: 'both-moved' }
  if (!leadMoved) return { fault: against(behind), finding: behindMoved ? 'moved-across' : 'followed-too-close' }
  const needed = closing * REACTION_S + (closing * closing) / (2 * FAIR_BRAKING)
  // The room is worked out from the speeds at the move. One who pulls in with room to spare and then
  // brakes has taken that room away again: the crash is theirs, not the driver's who had it.
  const slowed = entry[lead].speed - touch[lead].speed
  if (entry.gap >= needed) {
    if (slowed <= SLOWED) return { fault: against(behind), finding: 'followed-too-close' }
    // Unless there was something real to brake for: then it is nobody's for certain.
    const hadTo = lead === 'ship' && samples.slice(clear + 1).some((s) => s.ship.held)
    return { fault: hadTo ? 'unresolved' : against(lead), finding: 'cut-in-and-braked' }
  }
  if (touch[behind].speed > entry[behind].speed + SPED_UP) return { fault: 'unresolved', finding: 'cut-in-and-sped-up' }
  return { fault: against(lead), finding: 'cut-in' }
}

function words(contact: Contact, { fault, finding }: Judgement): string {
  const it = `the ${contact.vehicle.name.toLowerCase()}`
  const speed = `${Math.round(contact.closing)} m/s`
  const you = fault === 'player'
  switch (finding) {
    case 'followed-too-close':
      return you ? `You ran into the back of ${it}, closing at ${speed}.` : `${cap(it)} ran into the back of you, closing at ${speed}.`
    case 'cut-in':
      return you ? `You pulled in front of ${it} with no room for it to stop.` : `${cap(it)} pulled in front of you with no room to stop.`
    case 'cut-in-and-braked':
      if (fault === 'unresolved') return `You pulled in front of ${it} and had to brake for traffic ahead; it could not stop in time.`
      return you ? `You pulled in front of ${it} and then slowed, leaving it no room to stop.` : `${cap(it)} pulled in front of you and then slowed, leaving you no room to stop.`
    case 'cut-in-and-sped-up':
      return `One pulled in too close, and the other sped up. Neither side can be shown to be at fault.`
    case 'moved-across':
      if (contact.axis === 'rear') return you ? `You moved over into the back of ${it}.` : `${cap(it)} moved over into the back of you.`
      return you ? `You moved across into ${it}${contact.part > 0 ? "'s trailer" : ''}.` : `${cap(it)} moved across into you.`
    case 'both-moved':
      return `You and ${it} moved into the same space at the same time. Neither side can be shown to be at fault.`
    case 'lane-ended':
      return `Your lane ended and your truck was moved over into ${it}. That is not held against you.`
    case 'not-seen':
      return `You and ${it} touched. There is not enough to show who was at fault.`
  }
}
const cap = (s: string): string => s[0].toUpperCase() + s.slice(1)

/** The record of one contact. The same contact always gives the same record. */
export function incidentOf(
  contact: Contact,
  trip: Pick<Incident, 'id' | 'tripId' | 'day' | 'routeId' | 'policyId'> & { offenceId?: string | null },
): Incident & { evidence: IncidentEvidence } {
  let judged = judge(contact)
  // Nobody is blamed for a move they did not make.
  if (contact.forced && judged.fault === 'player') judged = { fault: 'unresolved', finding: 'lane-ended' }
  const { ms, lane, lateral, height, otherAhead, part, closing, sideways, vehicle, samples } = contact
  return {
    id: trip.id,
    tripId: trip.tripId,
    day: trip.day,
    kind: contact.axis,
    fault: judged.fault,
    reason: words(contact, judged),
    evidence: { finding: judged.finding, ms, lane, lateral, height, otherAhead, part, closing, sideways, vehicle, samples },
    energy: energyOf(contact),
    routeId: trip.routeId,
    distance: contact.distance,
    level: contact.level,
    otherVehicle: { class: vehicle.class, name: vehicle.name },
    policyId: trip.policyId,
    offenceId: trip.offenceId ?? null,
  }
}
