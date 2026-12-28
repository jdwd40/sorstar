/** Checks for the picture after a collision (#54) that need no browser. */
import { crashCones, crashPicture } from '../src/components/flight/recoveryScene'
import { RECOVERY_MS, RECOVERY_STAGES, crewAt, planFlight, wreckOf, type CrashScene } from '../src/flight'

type Check = (cond: boolean, label: string) => void

export function verifyRecoveryScene(check: Check): void {
  const plan = planFlight('nextera', 'telos', 'keep-left')
  if (!plan.ok) throw new Error('no road')
  const { route } = plan
  const lane = route.road.slow
  const at = (ms: number, still = false) => {
    const crash: CrashScene = {
      id: 'c', distance: 20_000, lane, lateral: 0, speed: 200, ms,
      other: { id: 5, kind: 'freighter', class: 'truck', name: 'Box hauler', model: 'box-hauler', distance: 20_060, lateral: 0, lane, length: 80, width: 18, speed: 150 },
    }
    const vehicles = [wreckOf(route, crash), ...crewAt(route, route.road, crash)]
    return { crash, vehicles, picture: crashPicture(route, crash, vehicles, still) }
  }
  const starts = RECOVERY_STAGES.map((stage) => at(stage.at + 1))
  const count = starts.map(({ picture }) => picture.actors.length)
  check(count.join() === '1,1,2,3,4,4', `recovery scene: police, rescue and recovery ships each come in at their own stage (${count.join()})`)
  check(!starts[0].picture.coned && starts.slice(1).every(({ picture }) => picture.coned) && crashCones(route, starts[1].crash).cones.length > 3, 'recovery scene: the lanes are coned off from the hazard lights on')
  const [hook, tow] = [at(22_000).picture, at(27_900).picture]
  check(starts[4].picture.towedBy === null && hook.towedBy !== null && tow.towedBy !== null, 'recovery scene: the line is made fast once the recovery ship is down, and holds through the tow')
  check(starts[2].picture.actors[1].away === 1 && hook.actors.every(({ away }) => away < 0.02) && tow.actors.filter(({ away }) => away > 0.9).length === 2, 'recovery scene: the crews come down out of the dark, and police and rescue leave as the tow begins')
  let moved = 0
  for (let i = 0; i < RECOVERY_STAGES.length; i++) {
    const [from, to] = [RECOVERY_STAGES[i].at, RECOVERY_STAGES[i + 1]?.at ?? RECOVERY_MS]
    // The slide to rest is the simulation's own, and over in a second and a half.
    const drawn = [Math.max(from, 1_600), (Math.max(from, 1_600) + to) / 2, to - 1].map((ms) =>
      JSON.stringify(at(ms, true).picture.actors.map(({ vehicle, away }) => [vehicle.id, vehicle.distance, Math.round((vehicle.lift ?? 0) * 100), away])),
    )
    if (new Set(drawn).size > 1) moved++
  }
  check(moved === 0, `recovery scene: with less motion each stage is a still (${moved} move)`)
}
