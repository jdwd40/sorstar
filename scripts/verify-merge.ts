/**
 * Coming back onto the road in a hull that is slow to pull away (#59). Found by
 * the flight checker's matrix: Korbant to Aurelia in an empty Atlas, leaving at
 * a peak hour with a tank that needs one stop. Run as part of `npm run verify`.
 */
import { MERGE_GAP } from '../src/flight/manoeuvre'
import { createNewGame } from '../src/services/gameService'
import { maxStep, withStep } from '../src/services/shipService'
import { berthOf } from '../src/services/stationService'
import { Cockpit } from './fuzz-flight-adapter'
import { Browser, settle } from './verify-journey'

type Check = (cond: boolean, label: string) => void

export async function verifyMerge(check: Check): Promise<void> {
  const browser = new Browser()
  const tab = await browser.tab()
  const base = createNewGame()
  // The Atlas pulls away at three quarters of the Starhopper's rate, so haulers pass it on the way up to speed.
  const ship = withStep({ ...base.ship, hull: 'atlas', engineLevel: 3, tankUnits: 10, propulsionUnits: 0 }, 'cargo', maxStep({ hull: 'atlas' }, 'cargo'))
  tab.session.replace({ ...base, planetId: 'korbant', contracts: [], credits: 5_000, ship })
  const booked = tab.session.bookJourney('aurelia', 'chill')
  const journey = tab.game.journey
  if (!booked.ok || !journey) {
    check(false, `merge: the trip could not be booked (${booked.ok ? 'no journey' : booked.message})`)
    return
  }
  tab.session.commit({ ...tab.game, journey: { ...journey, seed: 10_504 } })
  const cockpit = new Cockpit(tab, true)
  const faults = new Set<string>()
  let stopped = false
  let room = Infinity
  for (let frame = 0; frame < 30_000 && tab.session.game?.journey; frame++) {
    cockpit.frame(100)
    const now = tab.session.game?.journey
    // The road is judged while the ship is on it: the last frame draws the dock.
    if (!now) break
    for (const fault of cockpit.roadFaults()) faults.add(fault.replace(/[\d.]+/g, '#'))
    if (cockpit.readout?.roadside?.stage === 'merging') room = Math.min(room, cockpit.roomAhead() ?? Infinity)
    if (berthOf(now)) {
      stopped = true
      tab.session.leaveStation()
    }
  }
  await settle()
  const end = tab.session.game!
  const pumped = end.ledger.entries.filter((e) => e.id.includes('/planned-fuel#')).length
  check(
    end.journey === null && end.planetId === 'aurelia' && stopped && pumped === 1 && faults.size === 0 && cockpit.contactsOnAutopilot === 0 && room >= MERGE_GAP && room < Infinity,
    `merge: a slow hull coming back from its fuel stop drops in behind the hauler that passed it, and nothing is pushed out of its way (${
      faults.size ? [...faults].join('; ') : `docked, ${pumped} fuel stop, no vehicle moved aside, ${room.toFixed(0)} m from its nose to the hauler's tail as it crossed`
    })`,
  )
}
