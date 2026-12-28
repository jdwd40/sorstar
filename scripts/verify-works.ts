/**
 * Checks that a ship stopped beside the road is never put back into lanes that
 * are shut (#717): a patrol, or a dry tank, a little before roadworks.
 * Run as part of `npm run verify`.
 */
import { pathToFileURL } from 'node:url'
import {
  HULL_WIDTH,
  HighwayDirector,
  SHIP_LENGTH,
  advanceRoadside,
  askOfTraffic,
  closuresNow,
  createFlight,
  createRoadside,
  laneNeighbours,
  planFlight,
  readFlight,
  readRoadside,
  sameLevel,
  shutLanes,
  type FlightReadout,
  type RoadEventKind,
} from '../src/flight'

type Check = (cond: boolean, label: string) => void

interface Seen { docked: boolean; rested: boolean; fines: number; shut: number; hits: number; nudges: number }

/** Flies on the autopilot, is called by a patrol `before` metres short of the event, and is stopped, fined and let go. */
function stopped(from: string, to: string, kind: RoadEventKind, before: number, aware = true): Seen | null {
  const plan = planFlight(from, to, 'keep-left')
  if (!plan.ok) throw new Error(plan.reason)
  const { route } = plan
  const director = new HighwayDirector(route, 7, { conditions: { events: [{ kind, at: route.length * 0.3 }] } })
  const event = director.conditions.events[0]
  if (!event) return null
  const closures = aware ? closuresNow(director.conditions.events, 0) : undefined
  let flight = createFlight(route)
  let side = createRoadside()
  const read = (): FlightReadout => ({ ...readFlight(route, flight), roadside: readRoadside(route, [], flight, side, closures) })
  let vehicles = director.follow(read())
  let called = false
  const seen: Seen = { docked: false, rested: false, fines: 0, shut: 0, hits: 0, nudges: 0 }
  while (!flight.docked && flight.elapsedMs < route.scheduledMs * 2 + 400_000) {
    if (!called && flight.distance >= event.start - before) {
      called = true
      side = { ...side, patrol: { ...side.patrol, offence: { id: 'works#1', patrolId: 'works', distance: flight.distance, speed: 330, speedLimit: 300 } } }
    }
    const step = advanceRoadside(route, [], flight, side, 50, {
      control: 'autopilot',
      autopilot: director.input(),
      neighbours: laneNeighbours(vehicles, route.road),
      closures,
      wallet: { credits: 10_000, fuelReserve: 0 },
    })
    flight = step.flight
    side = step.roadside
    seen.fines += step.events.filter((e) => e.type === 'fine').length
    const now = read()
    vehicles = director.follow(now, askOfTraffic(now))
    if (side.manoeuvre?.stage === 'holding') seen.rested = true
    if (now.roadside!.hullClear) continue
    if (flight.distance > event.start && flight.distance < event.end && shutLanes(route.road, event).includes(flight.lane)) seen.shut++
    for (const v of vehicles) {
      if (v.lane === null || v.opposing || !sameLevel(v, now)) continue
      if (Math.abs(v.lateral - flight.lateral) < HULL_WIDTH && Math.abs(v.distance - flight.distance) < (v.length + SHIP_LENGTH) / 2) seen.hits++
    }
  }
  seen.docked = flight.docked
  seen.nudges = director.traffic!.nudges
  return seen
}

export function verifyWorks(check: Check): void {
  const blind = stopped('telos', 'korbant', 'roadworks', 2_184, false)
  check(blind !== null && blind.shut > 0, 'works: a ship not told of the works is put back into the shut lane, so this check can see it')
  let flown = 0
  const bad: string[] = []
  // The reviewer's two, and two more: each was put back into the shut lane before.
  for (const [from, to, kinds] of [
    ['telos', 'korbant', ['roadworks', 'breakdown']], ['telos', 'straton', ['roadworks']],
    ['aurelia', 'telos', ['closure']], ['vorgon', 'korbant', ['closure']],
  ] as const) {
    for (const kind of kinds) {
      for (const before of [4_900, 4_300, 4_000, 2_184, 600, -300]) {
        const seen = stopped(from, to, kind, before)
        if (!seen) continue
        flown++
        if (!seen.docked || seen.fines !== 1 || seen.shut || seen.hits || seen.nudges) bad.push(`${from}>${to} ${kind} ${before}: ${JSON.stringify(seen)}`)
      }
    }
  }
  check(flown >= 12 && bad.length === 0, `works: stopped by a patrol anywhere from 6 km before a shut lane to inside it, ${flown} ships rejoin in an open lane, fined once, with nothing touched${bad.length ? `. ${bad.length} did not: ${bad.slice(0, 6).join('; ')}` : ''}`)
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  let failed = 0
  verifyWorks((cond, label) => {
    if (!cond) failed++
    console.log(`${cond ? '✓' : '✗ FAILED'} ${label}`)
  })
  process.exit(failed ? 1 : 0)
}
