/**
 * Checks for the engine sound's lifecycle, run as part of `npm run verify`
 * against a stand-in audio context that counts nodes. How it actually sounds is
 * measured in a browser by scripts/verify-audio.mjs.
 */
import { HighwayDirector, advanceFlight, createFlight, planFlight, readFlight } from '../src/flight'
import { HORN_EVERY, HORN_RANGE, MAX_HORNS, MAX_PASSING_VOICES, PASSING_RANGE } from '../src/utils/soundEngine'

type Check = (cond: boolean, label: string) => void

class FakeParam {
  value = 0
  setValueAtTime() {}
  setTargetAtTime() {}
  linearRampToValueAtTime() {}
  exponentialRampToValueAtTime() {}
  cancelScheduledValues() {}
}

class FakeNode {
  gain = new FakeParam()
  frequency = new FakeParam()
  Q = new FakeParam()
  pan = new FakeParam()
  type = ''
  loop = false
  buffer: unknown = null
  onended: (() => void) | null = null
  stopAt: number | null = null
  to: unknown = null
  private context: FakeContext
  constructor(context: FakeContext) {
    this.context = context
    context.live.add(this)
  }
  connect(to: unknown) {
    this.to = to
    return to
  }
  disconnect() {
    this.context.live.delete(this)
  }
  start() {}
  stop(at = 0) {
    this.stopAt = at
    this.context.ending.add(this)
  }
}

class FakeContext {
  static made: FakeContext[] = []
  failNoise = false
  attempts = 0
  static refuse = false
  static state: 'running' | 'suspended' | 'closed' = 'running'
  state = FakeContext.state
  currentTime = 0
  sampleRate = 100
  destination = {}
  live = new Set<FakeNode>()
  ending = new Set<FakeNode>()
  constructor() {
    if (FakeContext.refuse) throw new Error('NotAllowedError')
    FakeContext.made.push(this)
  }
  createGain = () => new FakeNode(this)
  createOscillator = () => new FakeNode(this)
  createBiquadFilter = () => new FakeNode(this)
  createStereoPanner = () => new FakeNode(this)
  noises = new Set<FakeNode>()
  createBufferSource = () => {
    if (this.failNoise) {
      this.attempts++
      throw new Error('NotSupportedError')
    }
    const node = new FakeNode(this)
    this.noises.add(node)
    return node
  }
  createBuffer = (_: number, length: number) => ({ getChannelData: () => new Float32Array(length) })
  resume = () => Promise.resolve()
  close = () => {
    this.state = 'closed'
    return Promise.resolve()
  }
  /** Lets time pass, ending the sources that were due to stop. */
  pass(seconds: number) {
    this.currentTime += seconds
    for (const node of [...this.ending]) {
      if (node.stopAt! > this.currentTime) continue
      this.ending.delete(node)
      node.onended?.()
    }
  }
  /** Engines connected to the speakers. */
  engines = () => [...this.live].filter((node) => node.to === this.destination).length
}

/** A whole busy flight through the real traffic, heard as the deck hears it. */
function followsTraffic(
  check: Check,
  control: typeof import('../src/utils/soundEngineControl'),
  passingShips: typeof import('../src/utils/soundEngine').passingShips,
  ac: FakeContext,
): void {
  const plan = planFlight('eden', 'ironreach')
  if (!plan.ok) return check(false, plan.reason)
  const director = new HighwayDirector(plan.route, 7, { density: 'busy' })
  let state = createFlight(plan.route)
  // The engine's own two noise loops are not voices.
  const sounding = () => [...ac.noises].filter((node) => ac.live.has(node) && node.stopAt === null).length - 2
  let most = 0
  let heard = 0
  let wrong = 0
  while (!state.docked) {
    const readout = readFlight(plan.route, state)
    const vehicles = director.follow(readout)
    const ships = passingShips(vehicles, readout)
    control.syncEngine(readout, ships)
    const near = ships.filter((ship) => Math.hypot(ship.ahead, ship.across) < PASSING_RANGE).length
    const voices = sounding()
    if (voices !== Math.min(MAX_PASSING_VOICES, near)) wrong++
    most = Math.max(most, voices)
    if (voices > 0) heard++
    ac.pass(0.5)
    state = advanceFlight(plan.route, state, 100, director.input()).state
  }
  check(heard > 0, `ships are heard going by in a busy flight (${heard} of its tenths of a second)`)
  check(wrong === 0, `the voices are the vehicles within range, no more and no fewer (${wrong} wrong)`)
  check(most <= MAX_PASSING_VOICES, `no more than ${MAX_PASSING_VOICES} voices at once (${most})`)
}

export async function verifySound(check: Check): Promise<void> {
  const store = new Map<string, string>()
  const globals = globalThis as unknown as { window?: unknown }
  const before = globals.window
  globals.window = {
    AudioContext: FakeContext,
    localStorage: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, value),
    },
  }
  try {
    const sound = await import('../src/utils/sound')
    const control = await import('../src/utils/soundEngineControl')
    const { engineMix, passingShips } = await import('../src/utils/soundEngine')
    const cruise = { speed: 240, phase: 'cruise' as const }
    const ships = (count: number, from = 0) =>
      Array.from({ length: count }, (_, i) => ({ id: `s${from + i}`, ahead: 10 + i, across: 30, closingSpeed: 60 }))

    FakeContext.refuse = true
    control.syncEngine(cruise)
    check(FakeContext.made.length === 0, 'a refused audio context leaves the engine off without throwing')
    FakeContext.refuse = false

    FakeContext.state = 'suspended'
    control.syncEngine(cruise)
    check(FakeContext.made[0].live.size === 0, 'no nodes are made while the browser holds sound back')
    FakeContext.state = 'running'
    FakeContext.made[0].state = 'running'

    control.syncEngine(cruise)
    const ac = FakeContext.made[0]
    const idle = ac.live.size
    check(idle > 0 && ac.engines() === 1, 'a flight starts one engine')
    for (let i = 0; i < 100; i++) control.syncEngine(cruise)
    check(ac.live.size === idle && ac.engines() === 1, 'steering it makes no more nodes')

    // Ten minutes at ten updates a second, with the traffic always changing.
    let most = 0
    for (let i = 0; i < 6000; i++) {
      control.syncEngine(cruise, ships(8, Math.floor(i / 5)))
      ac.pass(0.1)
      most = Math.max(most, ac.live.size)
    }
    check(ac.engines() === 1, 'one engine after ten minutes')
    check(most <= idle + MAX_PASSING_VOICES * 2 * 4, `passing voices stay bounded (${most - idle} extra nodes at most)`)

    for (let i = 0; i < 50; i++) {
      // Depart, pause or leave the screen, and come back.
      control.stopEngine()
      control.stopEngine()
      control.syncEngine(cruise, ships(2))
      ac.pass(1)
    }
    check(ac.engines() === 1, 'repeated stop and start leaves one engine')
    control.stopEngine()
    ac.pass(1)
    check(ac.live.size === 0, `every node is released on stop (${ac.live.size} left)`)

    for (let i = 0; i < 20; i++) {
      control.syncEngine(cruise, ships(1))
      sound.setSoundEnabled(false)
      control.syncEngine(cruise)
      sound.setSoundEnabled(true)
    }
    control.syncEngine(cruise)
    const latest = FakeContext.made[FakeContext.made.length - 1]
    latest.pass(1)
    const playing = FakeContext.made.reduce((sum, context) => {
      context.pass(1)
      return sum + context.engines()
    }, 0)
    check(playing === 1, `mute and unmute leave one engine (${playing})`)

    sound.setSoundEnabled(false)
    control.syncEngine(cruise)
    latest.pass(1)
    check(latest.live.size === 0, 'muted means no engine')
    sound.setSoundEnabled(true)

    control.setEngineVolume(0)
    control.syncEngine(cruise)
    check(store.get('sorstar.engine') === '0' && store.get('sorstar.sound') === 'on', 'engine volume is saved on its own')
    check(control.engineVolume() === 0, 'engine volume zero is kept')
    const count = FakeContext.made.reduce((sum, context) => sum + context.live.size, 0)
    check(count === 0, 'engine volume zero means no engine, with other sounds still on')
    control.setEngineVolume(7)
    check(control.engineVolume() === 1, 'engine volume is clamped')

    control.syncEngine({ speed: 0, phase: 'docked' })
    check(FakeContext.made[FakeContext.made.length - 1].live.size === 0, 'no engine at the berth')
    control.stopEngine()

    const [oncoming] = passingShips(
      [{ id: 'a', distance: 150, lateral: -30, speed: -200 }],
      { distance: 100, lateral: 0, speed: 240 },
    )
    check(
      oncoming.ahead === 50 && oncoming.across === -30 && oncoming.closingSpeed === 440,
      'road vehicles are heard from our own position and speed',
    )

    // --- The horn of a driver who has been cut up (#205) ---
    const reeds = () => [...ac2().live].filter((node) => node.type === 'sawtooth').length / 2
    const ac2 = () => FakeContext.made[FakeContext.made.length - 1]
    const own = { distance: 1000, lateral: 0, speed: 200 }
    const cars = (count: number, cutUp: boolean, distance = 900) =>
      passingShips(Array.from({ length: count }, (_, i) => ({ id: i, distance, lateral: 30, speed: 290, length: 15, cutUp })), own)
    sound.audioContext()
    control.syncEngine(cruise, cars(4, false))
    const silent = reeds()
    control.syncEngine(cruise, cars(4, true))
    const loud = reeds()
    ac2().pass(1.5)
    const after = reeds()
    let calls = 0
    for (let i = 0; i < 60; i++) {
      // Six seconds of one driver, in tenths.
      const was = reeds()
      control.syncEngine(cruise, cars(1, true))
      if (reeds() > was) calls++
      ac2().pass(0.1)
    }
    ac2().pass(5)
    control.syncEngine(cruise, cars(1, true, 1000 - HORN_RANGE))
    check(
      silent === 0 && loud === MAX_HORNS && after === 0 && calls === 2 && reeds() === 0,
      `a driver who is cut up sounds the horn: ${MAX_HORNS} at most together, again only after ${HORN_EVERY} s, none beyond ${HORN_RANGE} m, and it ends by itself (${loud}, ${after}, ${calls})`,
    )
    const pitch = (length: number) => passingShips([{ id: 1, distance: 0, lateral: 0, speed: 0, length, cutUp: true }], own)[0].horn!
    check(pitch(6) > pitch(15) && pitch(15) > pitch(80) && pitch(120) > 180 && pitch(6) < 700, 'a bike has a high horn and a long truck a deep one')
    control.syncEngine(cruise, cars(1, true))
    sound.setSoundEnabled(false)
    control.syncEngine(cruise, cars(1, true))
    ac2().pass(3)
    check(ac2().live.size === 0, `the sound setting silences the horn too (${ac2().live.size} nodes left)`)
    sound.setSoundEnabled(true)

    sound.audioContext()
    followsTraffic(check, control, passingShips, FakeContext.made[FakeContext.made.length - 1])
    control.stopEngine()

    // A browser that fails half way through building: asked once, nothing kept.
    sound.setSoundEnabled(false)
    sound.setSoundEnabled(true)
    sound.audioContext()
    const failing = FakeContext.made[FakeContext.made.length - 1]
    failing.failNoise = true
    const warn = console.warn
    let warnings = 0
    console.warn = () => void warnings++
    for (let i = 0; i < 20; i++) control.syncEngine(cruise)
    console.warn = warn
    failing.pass(1)
    check(failing.attempts === 1 && warnings === 1, `a failed build is not retried (${failing.attempts} attempts)`)
    check(failing.live.size === 0, `a failed build leaves no nodes (${failing.live.size} left)`)

    const steady = engineMix(cruise, 0)
    const pushing = engineMix(cruise, 1)
    const braking = engineMix(cruise, -1)
    const docking = engineMix({ speed: 20, phase: 'docking' }, 0)
    check(pushing.upper > steady.upper && pushing.rush > steady.rush, 'thrust brightens the engine')
    check(braking.brake > 0 && steady.brake === 0, 'only braking hisses')
    check(docking.berth > 0 && steady.berth === 0 && docking.pitch < steady.pitch, 'docking settles low and pulses')
  } finally {
    globals.window = before
  }
}
