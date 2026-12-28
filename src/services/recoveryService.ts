import type { CommodityId, Debt, GameState, Journey, RecoveryReport, Ship } from '../types/game'
import type { IncidentStatement } from '../types/incident'
import { COMMODITY_MAP, PLANET_MAP, withLog } from '../data/gameData'
import { RECOVERY_MS, assessedFine, type FlightRoute } from '../flight'
import { activeContracts, describeContract } from './contractService'
import { claimFor, fareOut, recordClaim } from './insuranceService'
import { incidentUnderWay } from './incidentService'
import { hasSettled, ledgerId, settle } from './ledgerService'
import { shieldedShare } from './outfittingService'
import { arrive } from './travelService'

/**
 * What a collision comes to (#54): which port, what day, what is lost and who
 * pays. Worked out from the record and the save and nothing else, so what is
 * shown while the player waits is what they get, however they get there.
 *
 * Everything lands in one state: the days, the port, the hold, the claim, the
 * payment and whatever is left owing.
 */

// --- Rates. Whole credits. ------------------------------------------------------

export const TOW_BASE = 60
/** For each light-year towed, a part of one counting as a whole one. */
export const TOW_PER_LY = 12
/** Own repairs: a call-out, then up to this much and this share of what the fittings cost, by energy. */
export const REPAIR_BASE = 40
export const REPAIR_MOST = 260
export const REPAIR_SHARE = 0.08
/** The other side's repairs and loss of use, when the player is at fault. */
export const THIRD_PARTY_BASE = 80
export const THIRD_PARTY_MOST = 900

/** Share of a load lost in the worst collision there is, by what it is. */
export const FRAGILITY: Record<CommodityId, number> = {
  metals: 0.08,
  fuel: 0.2,
  water: 0.25,
  food: 0.3,
  medicine: 0.4,
  luxury: 0.45,
  crystals: 0.5,
  electronics: 0.5,
}

/** Reports kept for the insurer and the ledger. */
const KEPT_REPORTS = 5

/** Units of one load lost. Rounded to the nearest, so a light knock on a small load loses none. */
export const unitsLost = (id: CommodityId, held: number, energy: number, ship: Ship): number =>
  Math.min(held, Math.round(held * FRAGILITY[id] * energy * (1 - shieldedShare(ship))))

/**
 * The port it is towed to: the nearer end of the road it was on, since there is
 * no way off that road to anywhere else that does not pass one of them. Exactly
 * half way, the one it left.
 *
 * Days: the share of the road flown, a part of a day counting as a whole one,
 * at least one and never more than were booked. Towed on to its destination,
 * the ship gets there on the day it was due and never before.
 */
export function towTo(route: FlightRoute, journey: Journey): { port: string; ly: number; days: number; onward: boolean } {
  const share = Math.min(1, Math.max(0, journey.flight.distance / route.length))
  const onward = share > 0.5
  const flown = Math.min(journey.gameDays, Math.max(1, Math.ceil(share * journey.gameDays - 1e-9)))
  return {
    port: onward ? journey.destinationPlanetId : journey.originPlanetId,
    ly: Math.max(1, Math.ceil((onward ? 1 - share : share) * route.distanceLy - 1e-9)),
    days: onward ? journey.gameDays : flown,
    onward,
  }
}

const sum = (parts: readonly number[]): number => parts.reduce((total, n) => total + n, 0)

/**
 * Ends a flight that has had a collision. `docked` is the save with the ship's
 * tank brought up to date and nothing else done. The report is the itemised
 * statement; asking again of a save that has settled it pays nothing twice.
 */
export function recover(docked: GameState, route: FlightRoute): { state: GameState; report: RecoveryReport } {
  const journey = docked.journey!
  const { record } = incidentUnderWay(docked)!
  const tow = towTo(route, journey)
  const name = PLANET_MAP[tow.port].name
  const promised = activeContracts(docked)

  const days = Math.max(0, journey.departureDay + tow.days - docked.day)
  // Bills and markets move on against the port the ship is really going to, and deadlines are settled there once.
  const there = arrive({ ...docked, journey: null, voyage: null, receipts: [] }, tow.port, days)

  const lost: Partial<Record<CommodityId, number>> = {}
  let lostValue = 0
  for (const id of Object.keys(docked.cargo) as CommodityId[]) {
    const units = unitsLost(id, docked.cargo[id], record.energy, docked.ship)
    if (units === 0) continue
    lost[id] = units
    lostValue += units * (docked.costBasis[id] ?? COMMODITY_MAP[id].basePrice)
  }
  // One a patrol had called and not yet dealt with. Fines already taken, a camera's among them, are in the ledger and stay there.
  const called = record.offenceId === null ? null : journey.roadside.patrol.offence
  const offence = called && !hasSettled(docked, `fine@${journey.id}/${called.id}`) ? called : null
  const statement: IncidentStatement = {
    recovery: TOW_BASE + TOW_PER_LY * tow.ly,
    ownRepairs: Math.round(REPAIR_BASE + (REPAIR_MOST + REPAIR_SHARE * docked.stats.upgradesInvested) * record.energy),
    thirdParty: record.fault === 'player' ? Math.round(THIRD_PARTY_BASE + THIRD_PARTY_MOST * record.energy) : 0,
    cargoLoss: Math.round(lostValue),
    cargoUnits: lost,
    fines: offence ? assessedFine(offence) : 0,
    port: tow.port,
    day: there.day,
  }

  const claim = claimFor(there, record, statement)
  // The pilot is always left the fare out of port. The rest is owed, not taken.
  const paid = Math.min(claim.remaining, Math.max(0, there.credits + claim.reimbursement - fareOut(there, tow.port)))
  const owed = claim.remaining - paid
  const bill: Debt = { id: record.id, kind: 'bill', lender: `${name} recovery`, owed, day: there.day }
  const settled = settle(
    there,
    {
      id: ledgerId.claim(record.id),
      kind: 'claim',
      amount: claim.reimbursement - paid,
      text: `Collision, recovered to ${name}`,
      tripId: journey.id,
    },
    (after) => recordClaim(spill(owed > 0 ? { ...after, debts: [...after.debts, bill] } : after, lost), claim),
  )

  const after = settled.state
  const report: RecoveryReport = {
    id: record.id,
    incident: { ...record, evidence: null },
    port: tow.port,
    destination: journey.destinationPlanetId,
    onward: tow.onward,
    towLy: tow.ly,
    days: tow.days,
    day: there.day,
    statement,
    claim,
    paid,
    owed,
    contracts: promised.map((contract) => {
      const standing = after.contracts.find((c) => c.id === contract.id)
      const had = Math.min(contract.quantity, docked.cargo[contract.commodityId])
      return {
        id: contract.id,
        title: describeContract(contract).title,
        commodityId: contract.commodityId,
        destination: contract.destinationPlanetId,
        deadlineDay: contract.deadlineDay,
        daysLeft: contract.deadlineDay - there.day,
        failed: !standing,
        // What this collision took from the load, not what had never been bought.
        short: Math.max(0, had - after.cargo[contract.commodityId]),
      }
    }),
  }
  const kept = [...(after.recoveries ?? []).filter((r) => r.id !== report.id), report].slice(-KEPT_REPORTS)
  return { state: withLog({ ...after, recoveries: kept }, '🛟', recoveryLine(report)), report }
}

/** Takes lost goods out of the hold. What is left cost what it cost. */
function spill(state: GameState, lost: Partial<Record<CommodityId, number>>): GameState {
  const cargo = { ...state.cargo }
  const costBasis = { ...state.costBasis }
  for (const [id, units] of Object.entries(lost) as [CommodityId, number][]) {
    cargo[id] = Math.max(0, cargo[id] - units)
    if (cargo[id] === 0) delete costBasis[id]
  }
  return { ...state, cargo, costBasis }
}

export function recoveryLine(r: RecoveryReport): string {
  const units = sum(Object.values(r.statement.cargoUnits) as number[])
  return (
    `Towed ${r.towLy} ly to ${PLANET_MAP[r.port]?.name ?? r.port} after a collision, day ${r.day}. ` +
    `Paid ${r.paid} cr${r.owed > 0 ? `, ${r.owed} cr still owed` : ''}` +
    `${units > 0 ? `, ${units} units of cargo lost` : ''}.`
  )
}

/** Whether the ship has been brought in, watched or not. */
export const recoveryDone = (state: Pick<GameState, 'journey' | 'voyage'>): boolean =>
  (incidentUnderWay(state)?.ms ?? 0) >= RECOVERY_MS

/** Runs the rest of the sequence out. The outcome is the same one. */
export function skipRecovery(state: GameState): GameState {
  const incident = incidentUnderWay(state)
  return incident ? { ...state, voyage: { ...state.voyage!, incident: { ...incident, ms: RECOVERY_MS } } } : state
}

/** Why that port, in a sentence. */
export function whyPort(r: Pick<RecoveryReport, 'port' | 'onward' | 'towLy'>): string {
  const name = PLANET_MAP[r.port]?.name ?? r.port
  return r.onward
    ? `${name} is the nearest port, ${r.towLy} ly ahead. You will be towed the rest of the way.`
    : `${name} is the nearest port, ${r.towLy} ly back. This trip ends there.`
}

/** Reports read back from a save. One that cannot be read is dropped: it is a record, and moves no money. */
export function cleanRecoveries(raw: unknown): RecoveryReport[] {
  if (!Array.isArray(raw)) return []
  return (raw as (Partial<RecoveryReport> | null)[]).filter(
    (r): r is RecoveryReport =>
      !!r && typeof r === 'object' && typeof r.id === 'string' && typeof r.port === 'string' && !!r.incident && !!r.statement &&
      !!r.claim?.lines && Array.isArray(r.contracts) && [r.paid, r.owed, r.day, r.towLy].every((n) => typeof n === 'number'),
  ).slice(-KEPT_REPORTS)
}
