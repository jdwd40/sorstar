import { planFlight } from '../../flight'
import { expansionOn } from '../../utils/expansion'

/**
 * The highway pilot switch.
 *
 * Off unless a player turns it on with `?highway=on` on any page; the choice is
 * remembered in this browser until `?highway=off`. It decides only how a new
 * departure is offered. A flight already under way is part of the save, and is
 * shown and finished whatever this says. The expansion switch turns it on too.
 */
const PILOT_KEY = 'sorstar.highway'

function readSwitch(): boolean {
  if (typeof window === 'undefined') return false
  const asked = new URLSearchParams(window.location.search).get('highway')
  try {
    if (asked === 'on' || asked === 'off') window.localStorage.setItem(PILOT_KEY, asked)
    else return window.localStorage.getItem(PILOT_KEY) === 'on'
  } catch {
    // Storage is blocked: the switch lasts as long as the page does.
  }
  return asked === 'on'
}

// Read once, on load, before the router drops the query string.
const pilotOn = readSwitch() || expansionOn

/** Whether this browser has the highway switched on at all. */
export const highwayOn = pilotOn

/**
 * Whether a trip between these two worlds is flown on the highway rather than
 * jumped. With the switch on that is every pair of worlds a road can be planned
 * between, in both directions.
 */
export function fliesHighway(fromId: string, toId: string): boolean {
  return pilotOn && planFlight(fromId, toId).ok
}
