/**
 * The cockpit reference flight (#97). Run as part of `npm run verify`, or
 * alone: `npx tsx scripts/verify-cockpit-flight.ts`. No real time is waited.
 *
 * Start: a new game on Eden Prime (Starhopper), buy 6 Food and 3 Water, book
 * the Ironreach Colony highway on the expansion's rules. Inputs, at 50 ms a
 * frame: 30 s on autopilot; take the helm and hold "faster" for 4 s; hand back,
 * 6 s; pause 60 s; reload; resume, 2 s; fly to the dock.
 *
 * The numbers below are measured from today's game, not taken from the
 * mock-ups. A presentation change must leave every one of them as it is. A
 * deliberate rules change updates them here.
 */
import { pathToFileURL } from 'node:url'
import { flyCockpitReference, patrolAndCamera, type CockpitFlight, type Reading } from './fixtures/cockpitFlight'

type Check = (cond: boolean, label: string) => void

const HOLD = { limit: 300, food: 6, water: 3, fuelCargo: 0, credits: 1132, paused: false, control: 'autopilot' as const }

export const REFERENCE: CockpitFlight = {
  booking: {
    routeId: 'jrn@eden>ironreach@1#0',
    from: 'eden',
    to: 'ironreach',
    seed: 2894584670,
    lengthM: 15784,
    scheduledS: 90,
    food: 6,
    water: 3,
    creditsBeforeLaunch: 1155,
    creditsAfterLaunch: 1132,
    fuelBought: 23,
    fuelPaid: 23,
    tankBeforeBuying: 0,
    tankAtLaunch: 23,
    tankCapacity: 60,
    fuelPrice: 1,
  },
  points: {
    cruise: { ...HOLD, speed: 237, toDockS: 60.1, tank: 16.84 },
    manual: { ...HOLD, speed: 250, toDockS: 54.7, tank: 15.5, control: 'manual' },
    handBack: { ...HOLD, speed: 223, toDockS: 50.8, tank: 13.96 },
    paused: { ...HOLD, speed: 223, toDockS: 50.8, tank: 13.96, paused: true },
    resumed: { ...HOLD, speed: 240, toDockS: 48.1, tank: 13.43 },
    docked: { ...HOLD, speed: 0, limit: 40, toDockS: 0, tank: 4.83 },
  },
  end: {
    planet: 'ironreach',
    credits: 1132,
    food: 6,
    water: 3,
    fuelCargo: 0,
    day: 4,
    journeys: 1,
    tank: 4.83,
    arrivals: 1,
    charges: [],
  },
}

/** Every value that is not what the reference says, as `where: got, not wanted`. */
export function differences(got: unknown, want: unknown, path = ''): string[] {
  if (want !== null && typeof want === 'object') {
    const a = (got ?? {}) as Record<string, unknown>
    const b = want as Record<string, unknown>
    return [...new Set([...Object.keys(a), ...Object.keys(b)])].flatMap((k) => differences(a[k], b[k], path ? `${path}.${k}` : k))
  }
  return got === want ? [] : [`${path}: ${String(got)}, not ${String(want)}`]
}

export async function verifyCockpitFlight(check: Check): Promise<void> {
  const quiet = console.error
  console.error = () => {}
  let first: CockpitFlight
  let second: CockpitFlight
  try {
    first = await flyCockpitReference()
    second = await flyCockpitReference()
  } finally {
    console.error = quiet
  }
  const off = differences(first, REFERENCE)
  check(off.length === 0, `cockpit: the reference flight reads as recorded${off.length ? ` (${off.join('; ')})` : ''}`)
  check(differences(second, first).length === 0, 'cockpit: a second run gives the same values')

  // The comparison has to notice the mistakes a new cockpit could make. Bent from
  // the record itself, so a real difference fails only the line above.
  const bent = (change: (f: CockpitFlight) => void): string[] => {
    const copy = JSON.parse(JSON.stringify(REFERENCE)) as CockpitFlight
    change(copy)
    return differences(copy, REFERENCE)
  }
  const at = (name: keyof CockpitFlight['points'], change: (r: Reading) => void) => bent((f) => change(f.points[name]))
  check(at('cruise', (r) => (r.food = 5)).length === 1, 'cockpit: a changed cargo count is noticed')
  check(at('cruise', (r) => (r.tank = r.fuelCargo)).length === 1, 'cockpit: Fuel in the trailer shown as truck fuel is noticed')
  check(
    bent((f) => {
      f.end.credits -= f.booking.fuelPaid
      f.end.journeys++
    }).length === 2,
    'cockpit: a fare charged again after the resume is noticed',
  )
  check(
    first.points.paused.toDockS === first.points.handBack.toDockS &&
      first.points.paused.tank === first.points.handBack.tank &&
      first.end.credits === first.booking.creditsAfterLaunch &&
      first.end.arrivals === 1,
    'cockpit: nothing moves or is charged while paused, and the trip settles once',
  )

  const { now, signs, radar } = patrolAndCamera()
  check(now.roadside?.patrolAhead !== null && now.roadside!.patrolAhead!.distanceAhead > 0, 'cockpit: the patrol is in sight ahead')
  check(
    signs.length === 1 && now.distance >= signs[0].distance && now.distance < signs[0].cameraAt,
    'cockpit: the camera beside it is signed, and the ship is inside the warning',
  )
  check(signs.every((s) => s.cameraAt !== radar.distance) && !/radar/i.test(JSON.stringify([signs, now.roadside])), 'cockpit: the hidden radar stays hidden')
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  let failures = 0
  await verifyCockpitFlight((cond, label) => {
    if (!cond) failures++
    console.log(`${cond ? '✓' : '✗'} ${label}`)
  })
  console.log(failures === 0 ? 'ALL CHECKS PASSED' : `${failures} CHECKS FAILED`)
  process.exit(failures === 0 ? 0 : 1)
}
