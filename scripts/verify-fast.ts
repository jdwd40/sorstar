/**
 * Checks for fast traffic from behind and drivers who need time to stop (#204). Run as part of
 * `npm run verify`, or alone: `npx tsx scripts/verify-fast.ts`.
 */
import { pathToFileURL } from 'node:url'
import {
  ContactWatch,
  DRIVER_BRAKING,
  DRIVER_REACTION_S,
  FAST_EDITION,
  FAST_EVERY_S,
  FAST_SPEED,
  HighwayDirector,
  ROAD_EDITION,
  CRUISE_LIMIT,
  fastLane,
  fastTrafficNear,
  laneCentre,
  laneNeighbours,
  openLanes,
  readFlight,
  createFlight,
  isSmallFast,
  type Contact,
  type TrafficVehicle,
} from '../src/flight'
import { judge } from '../src/flight/incident'
import { BLIND_SPOT_M, NOTHING_HELD, canFlyManually, flyByHand, press, takeHelm, type Helm } from '../src/flight/manual'
import { PLANETS } from '../src/data/gameData'
import { journeyRoute, syncJourney } from '../src/services/journeyService'
import { flightHandling } from '../src/services/massService'
import { Highway } from './verify-manual'

type Check = (cond: boolean, label: string) => void

const ROADS: readonly (readonly [string, string])[] = [
  ['eden', 'nextera'],
  ['straton', 'aurelia'],
  ['korbant', 'telos'],
  ['eden', 'korbant'],
  ['nextera', 'aurelia'],
  ['vorgon', 'drax'],
]
/** One fast vehicle every 14 seconds and no haulage, nor a queue for the port that one of them might have to brake for. */
const ONLY_FAST = { blocks: ['quiet' as const], fast: 14, queue: 0, rampHauler: false }

interface Trial {
  pulled: boolean
  hit: (Contact & { fault: string; finding: string }) | null
  /** Whether the one cut up flashed and sounded off. */
  cutUp: boolean
  /** The hardest it braked, in m/s2. */
  braked: number
  /** The least clear road it kept behind the truck, in metres. */
  kept: number
}

/**
 * A pilot one lane out from the passing lane, hands off, who pulls into it when a fast vehicle
 * there is `seconds` from drawing level. `seconds` null: never, the pilot keeps lane and speed.
 */
export function pullOut(seconds: number | null, n: number, mayTouch = true, thenBrake = false, brakeAfter = 20): Trial {
  const [from, to] = ROADS[n % ROADS.length]
  const h = new Highway(from, to, 3 + n, n, n % 3, ONLY_FAST, 'chill')
  h.control('manual')
  let helm: Helm | null = h.helm
  const watch = new ContactWatch()
  const frame = 16
  let pulledAt = -1
  let target: (TrafficVehicle & { speed: number }) | null = null
  let was = 0
  let lastMs = 0
  const out: Trial = { pulled: false, hit: null, cutUp: false, braked: 0, kept: Infinity }
  for (let i = 0; i < 60 * 200 && h.state.journey; i++) {
    const ship = { ...readFlight(h.road, h.flight), handling: flightHandling(h.state) }
    if (!canFlyManually(h.road, ship.distance)) {
      // Where nobody may fly by hand the autopilot has it, and traffic is as it always was round an autopilot.
      h.step(frame)
      helm = h.helm
      if (target) was = target.speed
      if (h.state.journey) lastMs = readFlight(h.road, h.flight).elapsedMs
      continue
    }
    if (h.state.journey.control !== 'manual') h.control('manual')
    helm ??= takeHelm(ship)
    const road = h.director.traffic?.road ?? h.road.road
    if (pulledAt < 0 && ship.speed > 200) {
      const beside = Math.min(road.slow, fastLane(road, ship.distance) + 1)
      if (seconds !== null && helm.lane !== beside && openLanes(road, ship.distance) >= 2 && openLanes(road, ship.distance + 1_500) >= 2) helm = { ...helm, lane: beside }
      for (const v of seconds === null ? [] : (h.director.traffic?.live ?? [])) {
        if (!isSmallFast(v.model) || Math.abs(v.lane - ship.lane) !== 1 || v.distance >= ship.distance) continue
        const gap = ship.distance - 20 - (v.distance + v.length / 2)
        const away = gap / (v.speed - ship.speed)
        if (gap > 0 && seconds !== null && away <= seconds && away > seconds - 0.25 && Math.abs(ship.lateral - laneCentre(road, ship.lane)) < 0.5) {
          helm = { ...helm, lane: v.lane }
          pulledAt = i
          target = v
          was = v.speed
          out.pulled = true
        }
      }
    }
    // Braking hard once across, for the pilot who pulls out with room and then takes it away.
    const held = thenBrake && pulledAt >= 0 && i - pulledAt > brakeAfter ? press(NOTHING_HELD, 'ArrowDown', 'slower') : NOTHING_HELD
    const asked = flyByHand(h.road, helm, held, ship, h.vehicles, frame, { road: h.director.traffic?.road, mayTouch })
    helm = asked.helm
    h.now += frame
    const moved = syncJourney(h.state, h.now, asked.input, laneNeighbours(h.vehicles, h.road.road))
    h.state = moved.state
    const after = moved.readout
    if (!after) break
    h.vehicles = h.director.follow(after, { yieldLane: asked.signal, manual: true, mayTouch })
    const hit = watch.look(after, h.vehicles, true)
    const wasMs = lastMs
    lastMs = after.elapsedMs
    if (target) {
      out.cutUp ||= target.cutUp === true
      // While it is the one behind the truck: what it does about anyone else is not the question.
      if (target.distance < after.distance && target.lane === after.lane) {
        // And while it is cut up: later on it may have a lane that ends to stop for, like anyone.
        if (target.cutUp) out.braked = Math.max(out.braked, ((was - target.speed) * 1000) / (after.elapsedMs - wasMs))
        out.kept = Math.min(out.kept, after.distance - 20 - (target.distance + target.length / 2))
      }
      was = target.speed
    }
    if (hit) {
      out.hit = { ...hit, ...judge(hit) }
      break
    }
    if (pulledAt >= 0 && i - pulledAt > 60 * 10) break
  }
  return out
}

/** The fast vehicles laid for a flight, as the traffic keeps them. */
function fastLaid(from: string, to: string, seed: number, edition = ROAD_EDITION): { perMinute: number; speeds: number[]; gaps: number[] } {
  const route = journeyRoute({ originPlanetId: from, destinationPlanetId: to, rules: 'chill', edition })
  const director = new HighwayDirector(route, seed)
  director.follow(readFlight(route, createFlight(route)))
  const fast = (director.traffic?.rails ?? []).filter((rail) => rail.fast)
  // When a ship on the timetable would be passed by each: the order they come in.
  const cruise = route.cruiseSpeed ?? 240
  const when = fast.map((rail) => -rail.p0 / (rail.v - cruise)).sort((a, b) => a - b)
  return {
    // Against the road, not the trip: a short trip is mostly port.
    perMinute: fast.length / (route.length / cruise / 60),
    speeds: fast.map((rail) => rail.v),
    gaps: when.slice(1).map((t, i) => t - when[i]),
  }
}

export function verifyFast(check: Check): void {
  // --- What is laid --------------------------------------------------------
  const rate = (from: string, to: string) => [1, 2, 3, 4, 5, 6].reduce((sum, seed) => sum + fastLaid(from, to, seed * 7919).perMinute, 0) / 6
  const thick = rate('straton', 'aurelia')
  const usual = rate('eden', 'telos')
  const thin = rate('korbant', 'drax')
  check(
    fastTrafficNear('aurelia') === 'thick' && fastTrafficNear('straton') === 'thick' && fastTrafficNear('nextera') === 'thick' &&
      fastTrafficNear('korbant') === 'thin' && fastTrafficNear('ironreach') === 'thin' && fastTrafficNear('drax') === 'thin' &&
      thick > usual * 1.25 && usual > thin * 1.25 && thin > 0,
    `fast: thicker near wealthy and busy worlds, thinner on mining roads (laid a minute: ${thick.toFixed(1)}, ${usual.toFixed(1)} and ${thin.toFixed(1)}; one every ${FAST_EVERY_S.thick}, ${FAST_EVERY_S.usual} and ${FAST_EVERY_S.thin} s)`,
  )
  const one = fastLaid('nextera', 'telos', 4242)
  const gaps = [...one.gaps].sort((a, b) => a - b)
  check(
    one.speeds.length > 10 && one.speeds.every((v) => v > CRUISE_LIMIT + 15 && v >= FAST_SPEED[0] - 10 && v <= FAST_SPEED[1]) &&
      gaps[0] < 5 && gaps[gaps.length - 1] > 3 * gaps[gaps.length >> 1],
    `fast: every one is quicker than any cab and than a pilot at the limit (${Math.round(Math.min(...one.speeds))} to ${Math.round(Math.max(...one.speeds))} m/s), and they come singly and in groups with quiet spells between (longest gap ${Math.round(gaps[gaps.length - 1])} s, usual ${Math.round(gaps[gaps.length >> 1])} s)`,
  )
  check(
    FAST_EDITION === ROAD_EDITION && fastLaid('nextera', 'telos', 4242, FAST_EDITION - 1).speeds.length === 0 && fastLaid('nextera', 'telos', 4242).speeds.join() === one.speeds.join(),
    `fast: a flight that set out on edition ${FAST_EDITION - 1} keeps the traffic it set out with, and the same flight always meets the same`,
  )

  // --- On autopilot --------------------------------------------------------
  const cabs = [{}, { cab: 'kite' as const, engineStep: 20 }, { cab: 'meridian' as const, engineStep: 50 }]
  let n = 0
  let flights = 0
  let docked = 0
  let trouble = 0
  let seen = 0
  let passed = 0
  let beside = 0
  let behind = 0
  // A sixth of the roads, and two into Drax-7 that drop to one lane for a long way. Not all go by: some
  // come on near the port, and one slowed for long drops back.
  const pairs: [string, string][] = []
  for (const { id: from } of PLANETS) for (const { id: to } of PLANETS) if (from !== to && n++ % 6 === 0) pairs.push([from, to])
  pairs.push(['korbant', 'drax'], ['telos', 'drax'])
  n = 0
  {
    for (const [from, to] of pairs) {
      n++
      const h = new Highway(from, to, 2 + n, n, 0, {}, 'chill', cabs[flights % 3])
      flights++
      const fast = new Map<number, { beside: number; behind: number; ahead: boolean }>()
      const began = h.now
      while (h.state.journey && h.now - began < 30 * 60_000) {
        h.step(50)
        const ship = h.director.traffic!.ship
        for (const v of h.director.traffic!.live) {
          if (!v.fast) continue
          const f = fast.get(v.id) ?? { beside: 0, behind: 0, ahead: false }
          const rel = v.distance - ship.distance
          if (Math.abs(rel) < (v.length + 40) / 2 + 10) f.beside += 0.05
          if (rel < 0 && v.speed < v.cruise - 15) f.behind += 0.05
          if (rel > 60) f.ahead = true
          if (v.cutUp) trouble++
          fast.set(v.id, f)
        }
      }
      if (!h.state.journey) docked++
      trouble += (h.director.traffic?.nudges ?? 0) + h.overlaps + h.fined
      seen += fast.size
      for (const f of fast.values()) {
        if (f.ahead) passed++
        beside = Math.max(beside, f.beside)
        behind = Math.max(behind, f.behind)
      }
    }
  }
  check(
    flights === 14 && docked === flights && trouble === 0,
    `fast: on autopilot ${docked} of ${flights} flights over a sixth of the roads and two that narrow for a long way, in three cabs, dock with no contact, nothing moved out of the way, no fine and nobody cut up`,
  )
  check(
    seen >= 12 && passed >= seen * 0.65 && beside <= 8 && behind <= 24,
    `fast: they pass and move on: ${passed} of ${seen} went by, none beside the truck for more than ${beside.toFixed(1)} s or held up anywhere behind it for more than ${behind.toFixed(1)} s: one slowed for 20 s in all drops back and leaves`,
  )

  // --- By hand -------------------------------------------------------------
  const run = (seconds: number | null, count: number, mayTouch = true, thenBrake = false) =>
    Array.from({ length: count }, (_, i) => pullOut(seconds, i, mayTouch, thenBrake)).filter((t) => seconds === null || t.pulled)
  const close = [...run(0.75, 6), ...run(1.5, 12)]
  const crashed = close.filter((t) => t.hit)
  check(
    close.length >= 15 && crashed.length >= close.length * 0.9 && crashed.every((t) => t.hit!.fault === 'player' && !t.hit!.otherAhead),
    `fast: pulling out with a faster vehicle 1.5 s or less from drawing level ends in a crash ${crashed.length} times in ${close.length}, each held against the pilot (${[...new Set(crashed.map((t) => t.hit!.finding))].join(', ')})`,
  )
  const far = [...run(4.1, 12), ...run(6, 6)]
  check(
    far.length >= 15 && far.every((t) => !t.hit && t.kept > 0),
    `fast: more than 4 s away, never: ${far.filter((t) => t.hit).length} crashes in ${far.length}, and the nearest it came was ${Math.round(Math.min(...far.map((t) => t.kept)))} m`,
  )
  const between = run(3, 12)
  check(
    between.length >= 10 && between.every((t) => t.cutUp && t.braked > 30 && t.braked <= DRIVER_BRAKING * 1.3) && between.filter((t) => t.hit).length <= 2,
    `fast: in between the driver takes ${DRIVER_REACTION_S} s to see it, brakes at up to ${DRIVER_BRAKING} m/s2 and no harder, and is flagged as cut up every time (${between.filter((t) => t.hit).length} crashes in ${between.length} at 3 s)`,
  )
  const blamed = [...run(1.75, 12), ...run(2, 12)].filter((t) => t.hit)
  check(
    blamed.length >= 4 && blamed.every((t) => t.hit!.fault === 'player'),
    `fast: blame and outcome agree: of ${blamed.length} crashes at 1.75 and 2 s, where the driver could not have stopped, none is held against the driver`,
  )
  const eased = run(5, 12)
  check(
    eased.length >= 8 && eased.every((t) => !t.cutUp && !t.hit),
    `fast: pulling out 5 s ahead of one is not cutting it up: no flash or horn and no crash in ${eased.length} tries; it eases off or goes round`,
  )
  const braked = run(3, 12, true, true).filter((t) => t.hit)
  check(
    braked.length >= 3 && braked.every((t) => t.hit!.fault === 'player'),
    `fast: pulling out with room at 3 s and then braking hard is the pilot's crash, not the driver's: ${braked.length} crashes, held against the pilot (${[...new Set(braked.map((t) => t.hit!.finding))].join(', ')})`,
  )
  // Quiet roads too: Eden to Telos and Drax-7 to Eden, six trips each on autopilot.
  const quiet: string[] = []
  let fewest = Infinity
  let latest = 0
  let clean = true
  for (const [from, to] of [['eden', 'telos'], ['drax', 'eden']] as const) {
    for (let seed = 1; seed <= 6; seed++) {
      const h = new Highway(from, to, seed, seed, 0, {}, 'chill')
      const ids = new Set<number>()
      const began = h.now
      let first = Infinity
      while (h.state.journey && h.now - began < 30 * 60_000) {
        h.step(100)
        for (const v of h.director.traffic!.live) {
          if (!v.fast || ids.has(v.id)) continue
          ids.add(v.id)
          first = Math.min(first, (h.now - began) / 1000)
        }
      }
      if (h.state.journey || h.overlaps + (h.director.traffic?.nudges ?? 0) + h.fined > 0) clean = false
      fewest = Math.min(fewest, ids.size)
      latest = Math.max(latest, first)
      quiet.push(String(ids.size))
    }
  }
  check(
    clean && fewest >= 1 && latest <= 90,
    `fast: quiet roads have some too: ${quiet.join(', ')} met on twelve trips from Eden to Telos and Drax-7 to Eden, the first within ${Math.round(latest)} s, and no contact`,
  )
  // The rule itself, on a record written out by hand: the truck moves across 300 m in front of one closing
  // at 100 m/s, which needs 225 m, and is hit three and a half seconds later.
  const record = (slows: number, held: boolean) =>
    judge({
      axis: 'rear',
      otherAhead: false,
      samples: Array.from({ length: 11 }, (_, i) => {
        const across = i >= 3
        return {
          ms: i * 500,
          gap: across ? Math.max(0, 300 - (i - 3) * 43) : 400,
          beside: across ? -2 : 4 - i * 2,
          ship: { speed: i > 5 ? 220 - slows : 220, lane: 1, lateral: across ? 14 : 8 + i * 2, ...(held && i > 5 ? { held: true as const } : {}) },
          other: { speed: 320, lane: 1, lateral: 14, braking: across, indicating: null },
        }
      }),
    })
  const [steady, checked, forced] = [record(0, false), record(40, false), record(40, true)]
  check(
    steady.fault === 'npc' && checked.fault === 'player' && checked.finding === 'cut-in-and-braked' && forced.fault === 'unresolved',
    `fast: pulling in with room and keeping speed is the driver's crash (${steady.finding}); slowing 40 m/s after it is the pilot's (${checked.finding}); slowing for something real ahead is nobody's for certain (${forced.fault})`,
  )
  const kept = run(null, 6)
  check(
    kept.length === 6 && kept.every((t) => !t.hit),
    'fast: nobody drives into the back of a truck that keeps its lane and speed, over six whole flights by hand',
  )
  const off = run(1, 6, false)
  check(
    off.every((t) => !t.hit && !t.cutUp),
    `fast: with crashes off nothing changes: the pilot is not let out in front of one, nobody is cut up and nothing touches (${off.length} tries at 1 s)`,
  )

  // --- The lamp ------------------------------------------------------------
  const h = new Highway('eden', 'nextera', 3, 1, 0, { blocks: ['quiet'], fast: false }, 'chill')
  const route = h.road
  const at = route.length / 2
  const lane = route.road.slow
  const centres = [0, 1, 2, 3, 4].map((l) => laneCentre(route.road, l))
  const ship = { ...readFlight(route, h.flight), distance: at, speed: 240, lane, lateral: centres[lane] }
  const car = (back: number): TrafficVehicle => ({ id: 1, kind: 'courier', distance: at - back, lateral: centres[lane - 1], lane: lane - 1, speed: 340, length: 12, opposing: false, braking: false })
  const lamp = (back: number) => {
    const step = flyByHand(route, takeHelm(ship), NOTHING_HELD, ship, [car(back)], 16)
    return step.blindSpot.left || step.blindSpot.right
  }
  check(
    lamp(0) && lamp(20) && !lamp(26 + BLIND_SPOT_M + 1) && !lamp(150) && !lamp(300),
    `fast: the blind-spot lamp lights for what is alongside or within ${BLIND_SPOT_M} m of it, and not for one coming up fast from further back: that is the mirror's`,
  )
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let failures = 0
  verifyFast((cond, label) => {
    console.log(`${cond ? 'PASS' : 'FAIL'} - ${label}`)
    if (!cond) failures++
  })
  process.exit(failures === 0 ? 0 : 1)
}
