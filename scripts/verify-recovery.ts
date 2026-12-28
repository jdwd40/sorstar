/**
 * Checks for recovery after a collision (#54): the tow, the bill, the claim and
 * the road round it. Run as part of `npm run verify`, or alone:
 * `npx tsx scripts/verify-recovery.ts`.
 */
import { pathToFileURL } from 'node:url'
import { PLANETS } from '../src/data/gameData'
import {
  FLAT_FINE,
  RECOVERY_MS,
  RECOVERY_STAGES,
  TRAFFIC_GAP_MS,
  sameLevel,
  standardMsAtDistance,
  type Contact,
  type TrafficVehicle,
} from '../src/flight'
import { quoteJob, debtTotal, workJob } from '../src/services/hardshipService'
import { buyPolicy, fareOut, quote } from '../src/services/insuranceService'
import { incidentUnderWay, recordContact } from '../src/services/incidentService'
import { journeyRoute, recoveryAhead, syncJourney } from '../src/services/journeyService'
import { FRAGILITY, skipRecovery, unitsLost } from '../src/services/recoveryService'
import { hasSettled, ledgerId } from '../src/services/ledgerService'
import { migrate } from '../src/services/migrate'
import type { CommodityId, Contract, GameState, RecoveryReport } from '../src/types/game'
import { Tab, leaving } from './verify-contact'

type Check = (cond: boolean, label: string) => void

const NOW = 1_700_000_000_000
const reload = (s: GameState): GameState => migrate(JSON.parse(JSON.stringify(s)))
const LOAD = { metals: 10, electronics: 10, food: 10 } as Partial<Record<CommodityId, number>>
const cargoOf = (state: GameState, load = LOAD): Partial<GameState> => ({
  ship: { ...state.ship, cargoLevel: 3 },
  cargo: { ...state.cargo, ...load },
  costBasis: { metals: 30, electronics: 100, food: 12 },
})

type Blame = 'player' | 'npc' | 'unresolved'
/** A touch with the verdict the caller wants, from the plainest evidence for it. */
function touch(blame: Blame, distance: number, closing = 90): Contact {
  const looks = Array.from({ length: 12 }, (_, i) => {
    const near = 11 - i
    return {
      ms: 60_000 - near * 100,
      gap: blame === 'unresolved' ? -30 : near * closing * 0.1,
      beside: blame === 'unresolved' ? 2 - 0.2 * i : -18,
      ship: { speed: 240, lane: 3, lateral: blame === 'unresolved' ? i : 0 },
      other: { speed: 240 - closing, lane: 3, lateral: blame === 'unresolved' ? 40 - i : 0, braking: false, indicating: null },
    }
  })
  return {
    axis: blame === 'unresolved' ? 'side' : 'rear',
    ms: 60_000, distance, level: 0, height: 0, lane: 3, lateral: 30, otherAhead: blame !== 'npc', part: 0, closing, sideways: 20,
    vehicle: { id: 5, kind: 'freighter', class: 'truck', name: 'Box hauler', model: 'box-hauler', distance: distance + 60, lateral: 30, lane: 3, length: 80, width: 18, speed: 150 },
    samples: looks,
  }
}

/** A trip hit part-way: `share` of the road, exactly. */
function crashed(share: number, blame: Blame, change: (s: GameState) => Partial<GameState> = () => ({}), closing = 90): GameState {
  const start = leaving('eden', 'ironreach', 0)
  const state = { ...start, ...cargoOf(start), ...change(start) }
  const journey = state.journey!
  const route = journeyRoute(journey)
  const distance = route.length * share
  const standardMs = standardMsAtDistance(route, distance)
  const flight = { ...journey.flight, distance, standardMs, elapsedMs: 60_000, speed: 240, lane: 3 }
  return recordContact({ ...state, journey: { ...journey, flight, control: 'manual', checkpointAt: NOW } }, touch(blame, distance, closing), NOW)
}

/** Lets the sequence run by the clock, or cuts it short. */
const finish = (state: GameState, how: 'watch' | 'skip' = 'skip') => {
  const step = how === 'skip' ? syncJourney(skipRecovery(state), NOW) : syncJourney(state, NOW + RECOVERY_MS)
  if (!step.arrival?.recovery) throw new Error('not recovered')
  return { state: step.state, report: step.arrival.recovery }
}
/** A save as it reads back, without what counts writes. */
const bare = (s: GameState): string => JSON.stringify({ ...reload(s), updatedAt: 0, revision: 0 })
const promise = (quantity: number, deadlineDay: number, destination = 'ironreach'): Contract => ({
  id: `eden#1#${quantity}-${deadlineDay}`, commodityId: 'electronics', quantity, originPlanetId: 'eden', destinationPlanetId: destination,
  offeredDay: 1, deadlineDay, reward: 900, status: 'accepted',
})
const units = (r: RecoveryReport): number => Object.values(r.statement.cargoUnits).reduce((a, b) => a + b, 0)
const sound = (s: GameState): boolean =>
  Number.isInteger(s.credits) && s.credits >= 0 && Object.values(s.cargo).every((n) => Number.isInteger(n) && n >= 0) &&
  s.journey === null && s.voyage === null && s.debts.every((d) => d.owed > 0)

function verifyPorts(check: Check): void {
  const booked = crashed(0.5, 'player').journey!.gameDays
  const [early, middle, justOver, late] = [0.1, 0.5, 0.5001, 0.95].map((share) => finish(crashed(share, 'player')))
  check(
    early.state.planetId === 'eden' && middle.state.planetId === 'eden' && justOver.state.planetId === 'ironreach' && late.state.planetId === 'ironreach',
    'recovery: early goes back, late goes on, and exactly half way goes back to the port it left',
  )
  const day = 1
  check(
    early.state.day === day + 1 && middle.state.day === day + Math.ceil(booked / 2) && justOver.state.day === day + booked && late.state.day === day + booked,
    `recovery: a trip of ${booked} days ends on day ${early.state.day}, ${middle.state.day}, ${justOver.state.day} and ${late.state.day}: never sooner than flying it`,
  )
  check([early, middle, justOver, late].every((r) => sound(r.state) && r.report.port === r.state.planetId && r.report.day === r.state.day),
    'recovery: the ship is docked and sound, where and when the report says')
  const fuelUp = [0.1, 0.95].map((share) => {
    const at = crashed(share, 'player')
    const gauge = syncJourney(at, NOW).readout!.fuel!
    return Math.abs(finish(at).state.ship.propulsionUnits - gauge.aboard)
  })
  check(fuelUp.every((d) => d <= 1), 'recovery: fuel not burned is still in the tank')

  const onTime = promise(5, 1 + booked)
  const at = finish(crashed(0.2, 'player', () => ({ contracts: [onTime] })))
  check(
    at.state.contracts.some((c) => c.id === onTime.id) && at.state.stats.contractsCompleted === 0 && at.report.contracts[0].daysLeft === booked - 1,
    `recovery: sent back early, a delivery is kept, not made, and has ${at.report.contracts[0].daysLeft} days left`,
  )
  const missed = finish(crashed(0.9, 'player', () => ({ contracts: [promise(5, 3)] })))
  check(missed.report.contracts[0].failed && missed.state.stats.contractsFailed === 1, 'recovery: one past its day on docking has failed, once')
  const spilt = finish(crashed(0.2, 'player', () => ({ contracts: [promise(10, 40)] })))
  check(
    spilt.report.contracts[0].short === 10 - spilt.state.cargo.electronics && spilt.report.contracts[0].short > 0,
    `recovery: the report says ${spilt.report.contracts[0].short} of a promised 10 were lost`,
  )
}

function verifyCosts(check: Check): void {
  const mine = finish(crashed(0.3, 'player'))
  const before = crashed(0.3, 'player')
  const { statement, claim, paid, owed } = mine.report
  check(
    statement.thirdParty > 0 && statement.fines === 0 && paid === claim.remaining && owed === 0 &&
      mine.state.credits === before.credits - paid && claim.lines.cargoLoss.covered === 0,
    `recovery: at fault and uninsured the player pays tow ${statement.recovery}, repairs ${statement.ownRepairs} and third party ${statement.thirdParty}, and no fine`,
  )
  const theirs = finish(crashed(0.3, 'npc'))
  check(
    theirs.report.statement.thirdParty === 0 && theirs.report.paid === 0 && theirs.report.owed === 0 &&
      theirs.state.credits === before.credits + theirs.report.statement.cargoLoss,
    `recovery: when the other side is at fault the player pays nothing and is paid ${theirs.report.statement.cargoLoss} for the cargo`,
  )
  const neither = finish(crashed(0.3, 'unresolved'))
  check(neither.report.incident.fault === 'unresolved' && neither.report.statement.thirdParty === 0 && neither.report.paid > 0, 'recovery: with fault not settled the player bears their own costs and nobody else’s')

  check(
    mine.state.cargo.electronics < mine.state.cargo.food && mine.state.cargo.food < mine.state.cargo.metals && mine.state.costBasis.electronics === 100,
    `recovery: metals survive better than food, and food than electronics (${mine.state.cargo.metals}, ${mine.state.cargo.food}, ${mine.state.cargo.electronics} of 10 left), at the cost they had`,
  )
  const loads = [0, 1, 2].map((shielding) => finish(crashed(0.3, 'player', (s) => ({ ...cargoOf(s), ship: { ...s.ship, shielding } as GameState['ship'] }))).report)
  check(units(loads[0]) > units(loads[1]) && units(loads[1]) > units(loads[2]), `recovery: shielding saves cargo (${loads.map(units).join(', ')} units lost)`)
  check(
    (Object.keys(FRAGILITY) as CommodityId[]).every((id) => [0, 1, 2, 3, 40, 999].every((n) => {
      const lost = unitsLost(id, n, 1, before.ship)
      return Number.isInteger(lost) && lost >= 0 && lost <= Math.ceil(n / 2)
    })),
    'recovery: even the worst takes no more than half of any load',
  )

  // Cover, for real this time.
  const insured = (cover: 'third-party' | 'comprehensive', cargo: boolean, blame: Blame) => {
    const start = leaving('eden', 'ironreach', 0)
    const docked: GameState = { ...start, journey: null, voyage: null }
    const bought = buyPolicy(docked, quote(docked, 'aegis', cover, cargo)!, 'chill')
    if (bought.error) throw new Error(bought.error)
    return finish(crashed(0.3, blame, () => ({ insurance: bought.state.insurance, ledger: bought.state.ledger, credits: bought.state.credits })))
  }
  const full = insured('comprehensive', true, 'player')
  const { lines } = full.report.claim
  check(
    full.report.claim.policyId !== null && full.report.claim.excess === 30 && full.report.claim.remaining === 30 &&
      lines.cargoLoss.covered > 0 && lines.fines.covered === 0,
    `recovery: comprehensive cover with cargo leaves the ${full.report.claim.excess} cr excess and pays each line`,
  )
  const third = insured('third-party', false, 'player')
  check(
    third.report.claim.lines.thirdParty.covered > 0 && third.report.claim.lines.ownRepairs.covered === 0 && third.report.claim.lines.recovery.covered === 0 &&
      third.report.claim.reimbursement === 0,
    'recovery: third-party cover pays the other side and nothing of the player’s',
  )
  const blameless = insured('comprehensive', true, 'npc')
  check(blameless.report.claim.payout === 0 && blameless.report.claim.excess === 0 && !blameless.state.insurance!.policies.some((p) => p.claimed),
    'recovery: a crash that was not the player’s costs no excess and no no-claims')
  check([mine, theirs, full, third].every(({ state, report }) => hasSettled(state, report.claim.id) && state.insurance!.claims.filter((c) => c.id === report.claim.id).length === 1 && state.recoveries!.length === 1),
    'recovery: one claim, one ledger entry and one statement for each')

  // With an offence a patrol had confirmed.
  const fined = crashed(0.3, 'player', (s) => ({
    journey: { ...s.journey!, roadside: { ...s.journey!.roadside, patrol: { ...s.journey!.roadside.patrol, offences: 1, offence: { id: 'offence-1', patrolId: 'p', speed: 345, speedLimit: 300, distance: 100 } } } },
  }))
  const booked = finish(fined)
  check(booked.report.incident.offenceId === 'offence-1' && booked.report.statement.fines > 0 && booked.report.paid === booked.report.claim.remaining,
    `recovery: an offence already confirmed is fined on the same statement (${booked.report.statement.fines} cr), once`)
  const { patrol } = fined.journey!.roadside
  const weaving = finish({ ...fined, journey: { ...fined.journey!, roadside: { ...fined.journey!.roadside, patrol: { ...patrol, offence: { ...patrol.offence!, kind: 'weaving' } } } } })
  const entry = { ...booked.state.ledger.entries[0], id: `fine@${fined.journey!.id}/offence-1` }
  const taken = finish({ ...fined, ledger: { ...fined.ledger, entries: [...fined.ledger.entries, entry] } })
  check(weaving.report.statement.fines === FLAT_FINE.weaving && taken.report.statement.fines === 0,
    'recovery: a lane offence costs what it does without a crash, and a fine already in the ledger is not billed again')

  // One offence and then a crash, whichever comes to be paid first, with a reload in between.
  const id = `fine@${fined.journey!.id}/offence-1`
  const fines = (s: GameState) => s.ledger.entries.filter((e) => e.id === id)
  const crashFirst = [fined, reload(fined)].map((s) => finish(s))
  let pulled = { ...fined, voyage: { ...fined.voyage!, incident: undefined } } as GameState
  let now = NOW
  while (pulled.journey!.roadside.patrol.offence && now < NOW + 600_000) pulled = syncJourney(pulled, (now += 100)).state
  const hitAfter = (s: GameState) => {
    const flying = { ...s, journey: { ...s.journey!, control: 'manual' as const, checkpointAt: NOW } }
    return finish(recordContact(flying, touch('player', flying.journey.flight.distance), NOW))
  }
  const fineFirst = [pulled, reload(pulled)].map(hitAfter)
  check(
    crashFirst.every(({ state, report }) => report.statement.fines > 0 && fines(state).length === 0) &&
      fines(pulled).length === 1 && -fines(pulled)[0].amount === crashFirst[0].report.statement.fines &&
      fineFirst.every(({ state, report }) => report.statement.fines === 0 && report.incident.offenceId === null && fines(state).length === 1),
    `recovery: one offence is charged once (${crashFirst[0].report.statement.fines} cr): on the crash statement if the crash comes first, by the patrol if that does, reloaded between or not`,
  )

  // Nothing to pay with.
  const broke = finish(crashed(0.3, 'player', () => ({ credits: 30, cargo: { ...before.cargo, metals: 0, electronics: 0, food: 0 }, costBasis: {} })))
  check(
    sound(broke.state) && broke.report.owed > 0 && debtTotal(broke.state) === broke.report.owed && broke.state.debts[0].id === broke.report.id &&
      broke.report.paid + broke.report.owed === broke.report.claim.remaining,
    `recovery: with 30 cr the ship is still docked and repaired, and ${broke.report.owed} cr is owed`,
  )
  const rich = finish(crashed(0.3, 'player', () => ({ credits: 400 })))
  check(rich.state.credits >= Math.min(400, fareOut(rich.state, 'eden')) && rich.report.owed > 0, `recovery: a bill too big leaves the fare out of port (${rich.state.credits} cr, with the tank it has)`)
  let worked = broke.state
  for (let i = 0; i < 20 && worked.debts.length > 0; i++) {
    const offer = quoteJob(worked)
    if (!offer) break
    worked = workJob(worked, offer, 'chill').state
  }
  check(worked.debts.length === 0 && worked.credits > 0, 'recovery: and company work clears it')
  const drained = finish(crashed(0.95, 'player', () => ({ credits: 0 })))
  check(sound(drained.state) && drained.state.credits === 0, 'recovery: nor does no money at all go below nothing')
}

function verifySame(check: Check): void {
  let same = 0
  let told = 0
  let tries = 0
  for (const share of [0.05, 0.5, 0.8]) {
    for (const blame of ['player', 'npc', 'unresolved'] as const) {
      const at = crashed(share, blame, () => ({ contracts: [promise(8, 20)], credits: 500 }))
      const preview = recoveryAhead(at)
      const watched = finish(at, 'watch')
      const answers = [bare(watched.state)]
      if (JSON.stringify(preview) === JSON.stringify(watched.report)) told++
      for (const { at: ms } of RECOVERY_STAGES) {
        const part = syncJourney(at, NOW + ms + 700).state
        answers.push(bare(finish(part, 'skip').state), bare(finish(reload(part), 'skip').state), bare(syncJourney(reload(part), NOW + RECOVERY_MS + 86_400_000).state))
      }
      tries++
      if (new Set(answers).size === 1) same++
    }
  }
  check(same === tries, `recovery: watched, skipped or reloaded at each of ${RECOVERY_STAGES.length} stages, or left for a day, ${same} of ${tries} crashes come out the same`)
  check(told === tries, 'recovery: what is shown while waiting is what happens')
  const done = finish(crashed(0.3, 'player')).state
  const again = syncJourney(reload(done), NOW + 99_999_999)
  check(again.arrival === undefined && bare(again.state) === bare(reload(done)), 'recovery: a docked ship is not recovered again')
  // A copy that lost the end of the flight but not the ledger: docked, and nothing taken twice.
  const lost = finish({ ...crashed(0.3, 'player'), ledger: done.ledger, insurance: done.insurance })
  check(lost.state.credits === crashed(0.3, 'player').credits && lost.state.journey === null && hasSettled(lost.state, ledgerId.claim(lost.report.id)), 'recovery: a claim in the ledger already is not taken again')
  const blind = crashed(0.3, 'player')
  const hurt = reload({ ...blind, voyage: { ...blind.voyage!, incident: { ms: 0, record: { ...incidentUnderWay(blind)!.record, evidence: 'gone' } } } })
  check(finish(hurt).state.planetId === 'eden', 'recovery: a record that has lost its evidence still gets the ship in')
  let sane = 0
  let trips = 0
  for (const from of PLANETS.slice(0, 5)) for (const to of PLANETS.slice(-5)) {
    if (from.id === to.id) continue
    const start = leaving(from.id, to.id, 2)
    const route = journeyRoute(start.journey!)
    for (const share of [0.2, 0.7]) {
      trips++
      const distance = route.length * share
      const hit = recordContact({ ...start, journey: { ...start.journey!, control: 'manual', flight: { ...start.journey!.flight, distance, standardMs: standardMsAtDistance(route, distance) } } }, touch('player', distance), NOW)
      const { state, report } = finish(hit)
      if (sound(state) && report.port === (share < 0.5 ? from.id : to.id) && [report.paid, report.owed, report.days].every(Number.isInteger)) sane++
    }
  }
  check(sane === trips, `recovery: ${sane} of ${trips} crashes over other roads dock at the nearer end`)
}

async function verifyRoad(check: Check): Promise<void> {
  const ram = (now: { distance: number; lane: number }, vehicles: readonly TrafficVehicle[]) => {
    const ahead = vehicles.filter((v) => !v.opposing && !v.parked && v.lane !== null && v.speed < 230 && v.distance - now.distance > 300).sort((a, b) => a.distance - b.distance)[0]
    const inLine = vehicles.some((v) => !v.opposing && v.lane === now.lane && v.distance > now.distance && v.distance - now.distance < 600)
    return { cruiseSpeed: 300, lane: inLine || !ahead ? now.lane : ahead.lane! }
  }
  let crashes = 0
  let passed = 0
  let through = 0
  let crews = 0
  let inside = 0
  const outcomes: string[][] = []
  for (const trip of [3, 4, 5]) {
    const tab = await new Tab(leaving('nextera', 'telos', trip), { density: 'busy' }).open()
    if (!tab.fly(33, 280_000, ram)) continue
    crashes++
    const saved = { json: tab.disk.json }
    const at = tab.readout!.distance
    const behind = new Set(tab.road!.vehicles.filter((v) => !v.opposing && v.lane !== null && v.distance < at - 60).map((v) => v.id))
    let crew = 0
    while (tab.game.journey) {
      tab.frame(33)
      if (!tab.game.journey) break
      const near = tab.road!.vehicles.filter((v) => !v.opposing && v.lane !== null && Math.abs(v.distance - at) < 800)
      const ship = { id: -1, distance: tab.readout!.distance, lateral: tab.readout!.lateral, length: 40, width: 20, level: tab.readout!.level, height: tab.readout!.height }
      const fixed = [ship, ...near.filter((v) => v.id >= 9_000_000)]
      crew = Math.max(crew, near.filter((v) => v.id >= 9_000_000 && v.id < 9_000_009).length)
      for (const v of near) {
        if (behind.has(v.id) && v.distance > at + 300) {
          behind.delete(v.id)
          passed++
        }
        if (v.id >= 9_000_000 || v.id === 0) continue
        for (const f of fixed) {
          if (!sameLevel(ship, { level: v.level ?? ship.level, height: v.height ?? ship.height }) || !sameLevel({ level: f.level, height: f.height }, { level: v.level ?? 0, height: v.height ?? f.height })) continue
          const parts = v.units ? v.units.map((u) => ({ d: v.distance + u.offset, l: u.lateral, len: u.length, w: u.width })) : [{ d: v.distance, l: v.lateral, len: v.length, w: v.width ?? 20 }]
          if (parts.some((p) => Math.abs(p.d - f.distance) < (p.len + f.length) / 2 - 0.5 && Math.abs(p.l - f.lateral) < (p.w + (f.width ?? 20)) / 2 - 0.5)) through++
        }
      }
    }
    if (crew === 3) crews++
    inside += tab.arrivals
    // The same save again: a reload at contact, at a slow frame rate, and one with nothing drawing it.
    const slow = await new Tab({ json: saved.json }, { density: 'busy' }, tab.now).open()
    while (slow.game.journey) slow.frame(TRAFFIC_GAP_MS)
    const unseen = await new Tab({ json: saved.json }, {}, tab.now + 3_600_000).open()
    outcomes.push([tab, slow, unseen].map((t) => bare(t.game)))
  }
  check(crashes === 3 && outcomes.every((o) => new Set(o).size === 1), 'recovery: a crash in traffic comes out the same watched, reloaded in a slow view, or never drawn')
  check(through === 0 && passed > 0, `recovery: traffic is led round: ${passed} vehicles from behind go by and none goes through the ships or the crews`)
  check(crews === crashes && inside === crashes, 'recovery: police, rescue and a recovery ship each turn up, and the ship is docked once')
}

export async function verifyRecovery(check: Check): Promise<void> {
  verifyPorts(check)
  verifyCosts(check)
  verifySame(check)
  await verifyRoad(check)
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  let failed = 0
  await verifyRecovery((cond, label) => {
    console.log(`${cond ? '  ✓' : '  ✗'} ${label}`)
    if (!cond) failed++
  })
  if (failed > 0) process.exit(1)
}
