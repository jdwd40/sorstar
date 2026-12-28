import type { Rules } from '../types/game'

/**
 * The switch for the Chill Trader expansion (#36).
 *
 * Off unless a player turns it on with `?expansion=on` on any page; the choice
 * is remembered in this browser until `?expansion=off`. On also means the
 * highway is on.
 *
 * It decides what is *offered* from now on, and only the interface reads it. A
 * service is handed the rules it should follow, and a flight finishes on the
 * rules it was booked under. A debt, claim or repair already in a save is shown
 * whatever this says: see `hasOpenBusiness`.
 */
const EXPANSION_KEY = 'sorstar.expansion'

function readSwitch(): boolean {
  if (typeof window === 'undefined') return false
  const asked = new URLSearchParams(window.location?.search ?? '').get('expansion')
  try {
    if (asked === 'on' || asked === 'off') window.localStorage.setItem(EXPANSION_KEY, asked)
    else return window.localStorage.getItem(EXPANSION_KEY) === 'on'
  } catch {
    // Storage is blocked: the switch lasts as long as the page does.
  }
  return asked === 'on'
}

// Read once, on load, before the router drops the query string.
export const expansionOn = readSwitch()

/** The rules to book a new flight under, or to buy under, in this browser. */
export const rulesNow: Rules = expansionOn ? 'chill' : 'classic'
