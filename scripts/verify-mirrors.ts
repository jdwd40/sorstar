/** What is behind, in words, and where the mirrors hang (#203). No browser and no 3D in here. */
import { pathToFileURL } from 'node:url'
import '../src/services/journeyService'
import { createFlight, laneCentre, planFlight, readFlight, type CrashScene, type FlightReadout, type TrafficVehicle } from '../src/flight'
import { crashAngle } from '../src/components/flight/recoveryScene'
import { SOON_S, laneName, rearLanes, whoIsBeside } from '../src/components/flight/cockpit/rear'
import { mirrorSpots } from '../src/components/flight/highway/mirrorSpots'

type Check = (cond: boolean, label: string) => void

export function verifyMirrors(check: Check): void {
  const plan = planFlight('eden', 'ironreach', 'keep-left')
  if (!plan.ok) return check(false, 'mirrors: a road to look at')
  const { route } = plan
  const { road } = route
  const now: FlightReadout = { ...readFlight(route, createFlight(route)), distance: 7000, lane: road.slow, lateral: laneCentre(road, road.slow), speed: 240 }
  const beside = laneCentre(road, road.slow - 1)
  const car = (back: number, speed: number, lateral = beside): TrafficVehicle =>
    ({ id: back, kind: 'courier', distance: now.distance - back, lateral, lane: road.slow - 1, speed, length: 6, opposing: false, braking: false }) as TrafficVehicle
  const passing = (cars: TrafficVehicle[]) => rearLanes(route, now, cars).find(({ over }) => Math.abs(over) === 1)!

  const empty = rearLanes(route, now, [])
  check(empty.length >= 2 && empty.every(({ gap }) => gap === null) && empty.every(({ over }, i) => i === 0 || over > empty[i - 1].over), 'mirrors: an empty road is clear in every lane, told from left to right')
  check(empty.some(({ over }) => laneName(over) === 'Your lane') && laneName(passing([]).over) === 'Right lane', 'mirrors: on a keep-left road the lane to pass in is the right one')
  const fast = passing([car(323, 340)])
  check(fast.gap === 300 && fast.gaining === 100 && fast.seconds === 3 && fast.seconds < SOON_S, 'mirrors: 300 m back and 100 m/s faster is beside the truck in 3 s')
  check(passing([car(100, 200), car(423, 340)]).gap === 400, 'mirrors: one that is gaining comes before a nearer one falling back')
  check(passing([car(0, 240)]).gap === 0 && passing([car(-20, 240)]).seconds === 0, 'mirrors: anything level with the truck is beside it')
  check(passing([car(-40, 240)]).gap === null, 'mirrors: once past, it is no longer behind')
  check(passing([{ ...car(100, 300), opposing: true }]).gap === null, 'mirrors: the other road is not behind')

  const bike = { ...car(0, 240), model: 'space-bike' as const }
  const sports = { ...car(60, 240), model: 'sports-car' as const }
  check(whoIsBeside(now, [sports, bike], 1) === 'Space bike', 'mirrors: the warning names the nearest one alongside')
  check(whoIsBeside(now, [bike], -1) === 'Someone', 'mirrors: and not one on the other side')

  const hit = (back: number): CrashScene => ({ id: 'x', distance: now.distance, lane: now.lane, lateral: now.lateral, speed: 200, ms: 0, other: { ...bike, lane: now.lane, class: 'courier', name: 'Space bike', width: 3, speed: 240, distance: now.distance - back } })
  check(Math.abs(crashAngle(route, hit(24))[0]) > 1.2 && crashAngle(route, hit(-40))[0] < 1, 'mirrors: after a crash from behind the view is from the side')
  const bored = planFlight('eden', 'drax', 'keep-left')
  const bore = bored.ok ? bored.route.road.sections.find(({ tunnel }) => tunnel) : undefined
  const inside = bored.ok && bore ? [-27, 27].map((off) => crashAngle(bored.route, { ...hit(0), distance: bore.start + 400, lateral: 0, other: { ...hit(0).other, distance: bore.start + 400 + off } })) : []
  if (bored.ok && bore) inside.push(crashAngle(bored.route, { ...hit(0), speed: 300, distance: bore.start - 220, other: { ...hit(0).other, distance: bore.start - 247 } }))
  check(inside.length === 3 && inside.every(([yaw, pitch]) => Math.abs(yaw) <= 0.3 && pitch <= 0.2), 'mirrors: in a tunnel the view of a crash stays inside the bore, also when the truck slides into it')

  for (const [width, height] of [[1118, 374], [642, 230], [372, 232], [302, 128], [640, 150]]) {
    for (const seat of [true, false]) {
      const spots = mirrorSpots(seat, 'right', width, height)
      const fits = spots.every(({ x, y, width: w, height: h }) => x >= 8 && y >= 8 && x + w <= width - 8 && y + h <= height - 48)
      check(fits && spots.some(({ side }) => side === (seat ? 'right' : 'middle')), `mirrors: ${width} by ${height} ${seat ? 'from the seat' : 'from outside'} has one on the passing side, clear of the Look back button`)
    }
  }
  check(mirrorSpots(true, 'right', 1118, 374).length === 2 && mirrorSpots(true, 'right', 372, 232).length === 1, 'mirrors: both doors on a wide screen, one on a phone')
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let failed = 0
  verifyMirrors((cond, label) => {
    if (!cond) failed++
    console.log(`${cond ? 'PASS' : 'FAIL'} - ${label}`)
  })
  process.exitCode = failed ? 1 : 0
}
