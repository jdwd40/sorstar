/**
 * Checks for cameras, radar and road rules (#52). Run as part of `npm run
 * verify`, or alone: `npx tsx scripts/verify-enforcement.ts`.
 */
import { pathToFileURL } from 'node:url'
import {
  CRUISE_SPEED,
  advanceRoadside,
  createFlight,
  createRoadside,
  laneCentre,
  planFlight,
  restoreRoadside,
  standardMsAtDistance,
  type Camera,
  type FlightState,
  type LaneNeighbour,
  type Patrol,
  type RoadsideInput,
  type RoadsideState,
} from '../src/flight'
import { CAMERA_TOLERANCE, breach, cameraSigns, follow, placeCameras, type DriveTrack, type Seen } from '../src/flight/enforcement'
import { sectionAt } from '../src/flight/road'
import { measured } from '../src/services/patrolService'

type Check = (cond: boolean, label: string) => void

const plan = (to: string, rules: 'v7' | 'keep-left' = 'keep-left') => {
  const made = planFlight('eden', to, rules)
  if (!made.ok) throw new Error(made.reason)
  return made.route
}
const route = plan('ironreach')
const open = route.profile[2]
const at = open.startDistance + (open.endDistance - open.startDistance) / 2
const limit = 300
const slow = route.road.slow

/** A ship in the open road, in the slow lane, at `speed`. */
function shipAt(distance: number, speed: number, lane = slow): FlightState {
  return { ...createFlight(route), distance, speed, lane, lateral: laneCentre(route.road, lane), elapsedMs: 100_000, standardMs: standardMsAtDistance(route, distance), pace: speed / CRUISE_SPEED }
}

function fly(
  start: FlightState,
  roadside: RoadsideState,
  ms: number,
  patrols: readonly Patrol[],
  extra: Partial<RoadsideInput> = {},
  manual = true,
) {
  const input: RoadsideInput = {
    control: manual ? 'manual' : 'autopilot',
    pilot: { cruiseSpeed: start.speed, lane: start.lane },
    autopilot: { cruiseSpeed: start.speed },
    wallet: { credits: 500, fuelReserve: 20 },
    ...extra,
  }
  return advanceRoadside(route, patrols, start, roadside, ms, input)
}

const level = sectionAt(route.road, at).level
const watcher = (from = at - 1000, to = at + 1000, deck = level): Patrol => ({ id: 'patrol-1', distance: (from + to) / 2, from, to, level: deck })
const camera = (kind: Camera['kind'] = 'camera'): Camera => ({ id: `${kind}-1`, kind, distance: at, level })
const fines = (s: RoadsideState) => s.patrol.receipts

export function verifyEnforcement(check: Check): void {
  const places = ['ironreach', 'telos', 'drax', 'straton'].flatMap((to) =>
    Array.from({ length: 20 }, (_, seed) => placeCameras(plan(to), seed)),
  )
  check(places.some((p) => p.some((c) => c.kind === 'camera')) && places.some((p) => p.some((c) => c.kind === 'radar')) && places.some((p) => p.length === 0), 'enforcement: cameras and radar stand on some journeys and not others')
  check(placeCameras(route, 7).length === placeCameras(route, 7).length && JSON.stringify(placeCameras(route, 7)) === JSON.stringify(placeCameras(route, 7)) && placeCameras(plan('ironreach', 'v7'), 7).length === 0, 'enforcement: the same journey has the same ones, and the first road has none')
  check(cameraSigns([camera(), camera('radar')]).length === 1 && cameraSigns([camera()])[0].distance === at - 1500, 'enforcement: a camera is signed ahead, a radar is not')

  // Speed cameras.
  const past = (speed: number, kind: Camera['kind'] = 'camera', manual = true) =>
    fly(shipAt(at - 60, speed), createRoadside(), 4_000, [], { cameras: [camera(kind)] }, manual)
  const caught = past(345)
  check(fines(caught.roadside).length === 1 && fines(caught.roadside)[0].at === 'camera' && caught.charged === fines(caught.roadside)[0].charged && caught.charged > 0 && caught.roadside.manoeuvre === null, 'enforcement: a camera posts one receipt and pulls nobody over')
  check(fines(past(limit * (1 + CAMERA_TOLERANCE) - 1).roadside).length === 0, 'enforcement: within the camera threshold nothing is read')
  check(fines(fly(shipAt(at + 100, 345), createRoadside(), 4_000, [], { cameras: [camera()] }).roadside).length === 0, 'enforcement: past the camera, nothing is read')
  check(fines(past(345, 'radar').roadside)[0]?.at === 'radar', 'enforcement: radar reads as a camera does')
  check(fines(past(360, 'camera', false).roadside).length === 0, 'enforcement: the autopilot is never caught')
  check(fines(fly(shipAt(at - 60, 345), createRoadside(), 5_000, [watcher()], { cameras: [camera()] }).roadside).length === 1, 'enforcement: a camera and a patrol on the same stretch bill once')
  const reloaded = restoreRoadside(route, caught.flight, JSON.parse(JSON.stringify(caught.roadside))).roadside
  check(fines(reloaded).length === 1 && fines(reloaded)[0].at === 'camera' && fines(reloaded)[0].atMs !== undefined, 'enforcement: a camera receipt survives a reload')
  const broke = fly(shipAt(at - 60, 345), createRoadside(), 4_000, [], { cameras: [camera()], wallet: { credits: 30, fuelReserve: 25 } })
  check(broke.charged === 0 && fines(broke.roadside)[0].charged === 0, 'enforcement: a fine never takes the fare out of port')

  // Patrols and speed, unchanged in kind.
  check(fines(fly(shipAt(at - 800, 345), createRoadside(), 2_000, [watcher()]).roadside).length === 0 && fly(shipAt(at - 800, 345), createRoadside(), 2_000, [watcher()]).roadside.patrol.offence === null, 'enforcement: a short overshoot is not an offence')
  const nicked = fly(shipAt(at - 800, 345), createRoadside(), 4_000, [watcher()])
  check(nicked.roadside.patrol.offence !== null || fines(nicked.roadside).length === 1, 'enforcement: three seconds in front of a patrol is')
  const other = fly(shipAt(at - 800, 345), createRoadside(), 4_000, [watcher(at - 1000, at + 2000, level + 1)])
  check(other.roadside.patrol.offence === null && fines(other.roadside).length === 0, 'enforcement: a patrol on another level sees nothing')

  // How the ship is driven, seen by a patrol.
  const haul = (lane: number, ahead: number, speed = 220, length = 60): LaneNeighbour => ({ lane, distance: at + ahead, speed, length })
  const seen = (over: Partial<Seen> = {}): Seen => ({
    manual: true, elapsedMs: 50_000, distance: at, before: at - 3, speed: 300, speedLimit: limit,
    lane: slow, lateral: 0, neighbours: [], excused: [], ...over,
  })
  const still: DriveTrack = { lane: slow, changes: [], leftAt: null }
  const movedLeft: DriveTrack = { lane: slow, changes: [45_000], leftAt: 45_000 }
  const onRight = haul(slow - 1, -1)
  check(breach(route, movedLeft, seen({ neighbours: [onRight] }))?.kind === 'passed-left', 'enforcement: moving left to get by is overtaking on the left')
  check(breach(route, still, seen({ neighbours: [onRight] })) === null, 'enforcement: a queue on the right being left behind in your own lane is not')
  check(breach(route, movedLeft, seen({ neighbours: [haul(slow - 1, -1, limit * 0.5)] })) === null, 'enforcement: nor is running past a queue on the left')
  check(breach(route, movedLeft, seen({ neighbours: [onRight], excused: [[at - 500, at + 500]] })) === null, 'enforcement: nor past works or a closure')
  check(breach(route, movedLeft, seen({ neighbours: [onRight], lane: 5 })) === null, 'enforcement: nor on a slip road or diversion')
  const lawful = seen({ lane: slow - 1, lateral: laneCentre(route.road, slow - 1), neighbours: [haul(slow, -1)] })
  check(breach(route, movedLeft, lawful) === null, 'enforcement: passing on the right is lawful')
  check(breach(route, movedLeft, seen({ manual: false, neighbours: [onRight] })) === null, 'enforcement: nothing the autopilot does is judged')
  // Straddling towards the lane beside: 30 m apart less both half widths, less the drift.
  const close = seen({ lateral: laneCentre(route.road, slow - 1) - 18, neighbours: [haul(slow - 1, 10)] })
  const roomy = seen({ neighbours: [haul(slow - 1, 10)] })
  check(breach(route, still, close)?.kind === 'clearance' && breach(route, still, close)!.gap === 3 && breach(route, still, roomy) === null, 'enforcement: passing 3 m off is too close, a lane apart is not')
  check(breach(route, still, { ...close, neighbours: [haul(slow - 1, 70, 220, 110)] })?.kind === 'clearance' && breach(route, still, { ...close, neighbours: [haul(slow - 1, 90, 220, 110)] }) === null, 'enforcement: a trailer counts as far as it reaches')
  let track: DriveTrack | undefined
  for (const [i, lane] of [slow, slow - 1, slow, slow - 1].entries()) track = follow(track, seen({ lane, elapsedMs: 40_000 + i * 2_000 }), route.road)
  const busy = seen({ elapsedMs: 46_000, neighbours: [haul(slow - 2, 80, 300)] })
  check(breach(route, track!, busy)?.kind === 'weaving' && breach(route, track!, { ...busy, neighbours: [] }) === null, 'enforcement: three lane changes in traffic is weaving, on an empty road it is not')
  check(follow(track, seen({ lane: slow - 1, elapsedMs: 80_000 }), route.road).changes.length === 0, 'enforcement: and it is forgotten after a while')

  // Making way, and leaving a lane that ends.
  const inFast: DriveTrack = { lane: slow - 1, changes: [], leftAt: null, seenMs: 49_900 }
  const behind = haul(slow - 1, -80, 330)
  const made = follow(inFast, seen({ neighbours: [behind] }), route.road)
  check(made.leftAt === null && made.changes.length === 0, 'enforcement: moving left to let a faster ship by is yielding, and counts towards nothing')
  check(breach(route, made, seen({ neighbours: [haul(slow - 1, -1)] })) === null, 'enforcement: and getting past on the left after it is excused')
  check(follow(inFast, seen({ neighbours: [haul(slow - 1, -80, 250)] }), route.road).leftAt === 50_000, 'enforcement: moving left with nobody coming up is not')
  // A road with fewer lanes further on: the fast lane there has to be left.
  const narrow = ['telos', 'drax', 'straton', 'vorgon', 'korbant', 'aurelia', 'nextera'].map((to) => plan(to).road)
    .flatMap((road) => road.sections.slice(1).map((next, i) => ({ road, next, wide: road.sections[i] })))
    .find(({ wide, next }) => next.lanes < wide.lanes)
  check(narrow !== undefined, 'enforcement: some road here has a lane that ends')
  if (narrow) {
    const goes = narrow.road.slow - (narrow.wide.lanes - 1)
    const leave = seen({ distance: narrow.next.start - 300, lane: goes + 1 })
    const moved = follow({ lane: goes, changes: [], leftAt: null, seenMs: 49_900 }, leave, narrow.road)
    check(moved.leftAt === null && moved.changes.length === 0, 'enforcement: leaving a lane that is about to end is a mandatory diversion')
  }

  // Through the flight: out to the left, past a hauler, in front of a patrol.
  const ahead: LaneNeighbour[] = [{ lane: slow - 1, distance: at + 250, speed: 180, length: 60 }]
  const following = createRoadside()
  following.patrol = { ...following.patrol, track: { lane: slow - 1, changes: [], leftAt: null, seenMs: 100_000 } }
  const overtaking = fly(shipAt(at, 290, slow - 1), following, 4_000, [watcher()], { neighbours: ahead, pilot: { cruiseSpeed: 290, lane: slow } })
  const offence = overtaking.roadside.patrol.offence
  check(offence?.kind === 'passed-left' && overtaking.roadside.patrol.offences === 1 && overtaking.roadside.manoeuvre?.owner === 'patrol' && overtaking.control === 'autopilot', 'enforcement: a patrol takes the ship for it, once, and the autopilot has the controls')
  const back = restoreRoadside(route, overtaking.flight, JSON.parse(JSON.stringify(overtaking.roadside))).roadside
  check(back.patrol.offence?.id === offence?.id && back.patrol.offence?.kind === 'passed-left' && back.patrol.offence?.atMs !== undefined, 'enforcement: and it survives hand-back and a reload, with what was recorded')
  const unseen = fly(shipAt(at, 290, slow - 1), createRoadside(), 4_000, [], { neighbours: ahead, pilot: { cruiseSpeed: 290, lane: slow } })
  check(unseen.roadside.patrol.offence === null && unseen.roadside.patrol.offences === 0, 'enforcement: with nobody to see it, it is not an offence')

  check(measured({ speed: 345, speedLimit: 300 }) === '345 m/s in a 300 m/s limit' && measured({ speed: 280, speedLimit: 300, kind: 'clearance', gap: 3 }).includes('3 m of room'), 'enforcement: the receipt says what was recorded')
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let failures = 0
  verifyEnforcement((cond, label) => {
    console.log(`${cond ? 'PASS' : 'FAIL'} - ${label}`)
    if (!cond) failures++
  })
  process.exit(failures === 0 ? 0 : 1)
}
