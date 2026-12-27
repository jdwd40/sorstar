/**
 * The highway pilot switch.
 *
 * On unless a player turns it off with `?highway=off` on any page; the choice is
 * remembered in this browser until `?highway=on`. It decides only how a new
 * departure is offered. A flight already under way is part of the save, and is
 * shown and finished whatever this says.
 */
const PILOT_KEY = 'sorstar.highway'

/** The worlds joined by a highway so far. Flights run both ways between them. */
const PILOT_PORTS: readonly string[] = ['eden', 'ironreach']

/** On unless this browser has asked for it to be off. */
export function readSwitch(): boolean {
  if (typeof window === 'undefined') return false
  const asked = new URLSearchParams(window.location.search).get('highway')
  try {
    if (asked === 'on' || asked === 'off') window.localStorage.setItem(PILOT_KEY, asked)
    else return window.localStorage.getItem(PILOT_KEY) !== 'off'
  } catch {
    // Storage is blocked: the switch lasts as long as the page does.
  }
  return asked !== 'off'
}

// Read once, on load, before the router drops the query string.
const pilotOn = readSwitch()

/** Whether this browser has the highway switched on at all. */
export const highwayOn = pilotOn

/** Whether a trip between these two worlds is flown on the highway rather than jumped. */
export function fliesHighway(fromId: string, toId: string): boolean {
  return pilotOn && fromId !== toId && PILOT_PORTS.includes(fromId) && PILOT_PORTS.includes(toId)
}
