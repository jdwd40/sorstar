/**
 * The ship's engine and the ships going by, synthesised. Nothing here knows
 * about the page: it builds a graph on whatever audio context it is handed, so
 * the same code plays in the game and renders offline for measurement.
 */

/** What the engine listens to, straight from the flight readout. */
export interface EngineFrame {
  /** Metres per second. */
  speed: number
  phase: 'departure' | 'merge' | 'cruise' | 'approach' | 'docking' | 'docked'
}

/** A ship near ours, as seen from our cockpit. */
export interface PassingShip {
  id: string
  /** Metres in front of us; negative once it is behind. */
  ahead: number
  /** Metres to the right of us; negative to the left. */
  across: number
  /** Metres per second we are gaining on it; negative if it is pulling away. */
  closingSpeed: number
  /** The pitch of its horn in hertz, while its driver is leaning on it. */
  horn?: number
}

/** A vehicle placed on the road, on the same axes as the flight readout. */
export interface RoadVehicle {
  id: number | string
  /** Metres from the departure berth. */
  distance: number
  lateral: number
  /** Metres per second; negative if it is coming the other way. */
  speed: number
  /** Metres. The longer it is, the deeper its horn. */
  length?: number
  /** True while its driver has been cut up, and says so. */
  cutUp?: boolean
}

/** A bike's horn is about 600 Hz, a car's 480 and a long truck's 220. */
const hornPitch = (length = 15): number => 480 * (12 / Math.max(4, length)) ** 0.34

/** The road's vehicles as heard from our own ship. */
export function passingShips(
  vehicles: readonly RoadVehicle[],
  own: { distance: number; lateral: number; speed: number },
): PassingShip[] {
  return vehicles.map((vehicle) => ({
    id: String(vehicle.id),
    ahead: vehicle.distance - own.distance,
    across: vehicle.lateral - own.lateral,
    closingSpeed: own.speed - vehicle.speed,
    ...(vehicle.cutUp ? { horn: hornPitch(vehicle.length) } : {}),
  }))
}

export const MAX_PASSING_VOICES = 3
/** Beyond this many metres a ship is not heard. */
export const PASSING_RANGE = 200

/** A horn carries further. */
export const HORN_RANGE = 700
/** Seconds before the same driver sounds it again, if still cut up. */
export const HORN_EVERY = 3
export const MAX_HORNS = 2
/** Two short and one long: start and length of each, in seconds. */
const HORN_CALL = [[0, 0.13], [0.2, 0.13], [0.4, 0.62]] as const
const HORN_LEVEL = 0.16

/** The speed the pitch is scaled against: the autopilot's cruise. */
const REFERENCE_SPEED = 240
/** The acceleration, in m/s², that counts as full thrust or full braking. */
const FULL_THRUST = 12
/** Seconds for a level to move most of the way to a new one. */
const GLIDE = 0.2
export const FADE = 0.12

const clamp = (value: number, low: number, high: number): number => Math.min(high, Math.max(low, value))

export interface EngineMix {
  pitch: number
  hum: number
  upper: number
  rush: number
  rushCutoff: number
  brake: number
  berth: number
}

/**
 * The level of every layer. `thrust` runs from -1, braking hard, to 1. Speeding
 * up is bright and rising, cruising is relaxed, braking adds a hiss as the pitch
 * falls, and docking settles to idle under a slow pulse.
 */
export function engineMix(frame: EngineFrame, thrust: number): EngineMix {
  const pace = clamp(frame.speed / REFERENCE_SPEED, 0, 1.25)
  const push = clamp(thrust, 0, 1)
  const drag = clamp(-thrust, 0, 1)
  return {
    pitch: 1 + 0.6 * pace,
    // Down to idle as the berth comes up.
    hum: frame.phase === 'docking' ? 0.065 : 0.085 + 0.03 * push,
    upper: 0.008 + 0.012 * pace + 0.04 * push,
    rush: 0.03 + 0.05 * pace + 0.09 * push,
    rushCutoff: 220 + 500 * pace + 900 * push,
    brake: 0.22 * drag,
    berth: frame.phase === 'docking' ? 0.025 : 0,
  }
}

export interface Engine {
  /**
   * Moves the sound towards the ship's state at `at` seconds on the context's
   * clock. Offline renders schedule ahead; the game leaves it at now.
   */
  update(frame: EngineFrame, ships: readonly PassingShip[], volume: number, at?: number): void
  /** Fades out and releases every node. Safe to call twice. */
  stop(at?: number): void
}

/** Noise is the only loop in the engine. A minute of it comes round unnoticed. */
export const NOISE_SECONDS = 61
const noises = new WeakMap<BaseAudioContext, AudioBuffer>()

/** Made once for each context: every departure and resume shares it. */
function noiseBuffer(ac: BaseAudioContext): AudioBuffer {
  const made = noises.get(ac)
  if (made) return made
  const buffer = ac.createBuffer(1, Math.floor(ac.sampleRate * NOISE_SECONDS), ac.sampleRate)
  const data = buffer.getChannelData(0)
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1
  noises.set(ac, buffer)
  return buffer
}

/** One engine. Throws, leaving nothing behind, if the context cannot make the nodes. */
export function createEngine(ac: BaseAudioContext, begin = ac.currentTime): Engine {
  const nodes: AudioNode[] = []
  const sources: AudioScheduledSourceNode[] = []
  try {
    return buildEngine(ac, begin, nodes, sources)
  } catch (err) {
    for (const source of sources) source.stop()
    nodes.forEach((node) => node.disconnect())
    throw err
  }
}

/** Records every lasting node in `nodes`, and every started one in `sources`. */
function buildEngine(
  ac: BaseAudioContext,
  begin: number,
  nodes: AudioNode[],
  sources: AudioScheduledSourceNode[],
): Engine {
  const keep = <T extends AudioNode>(node: T): T => {
    nodes.push(node)
    return node
  }

  const gain = (value: number, to: AudioNode | AudioParam): GainNode => {
    const node = keep(ac.createGain())
    node.gain.value = value
    // Into a node, or onto another node's setting.
    node.connect(to as AudioNode)
    return node
  }
  const filter = (type: BiquadFilterType, frequency: number, q: number, to: AudioNode): BiquadFilterNode => {
    const node = keep(ac.createBiquadFilter())
    node.type = type
    node.frequency.value = frequency
    node.Q.value = q
    node.connect(to)
    return node
  }
  const tone = (type: OscillatorType, frequency: number, to: AudioNode | AudioParam): OscillatorNode => {
    const node = keep(ac.createOscillator())
    node.type = type
    node.frequency.value = frequency
    node.connect(to as AudioNode)
    node.start(begin)
    sources.push(node)
    return node
  }

  const master = gain(0, ac.destination)
  // Each user starts at its own place in it.
  const noise = noiseBuffer(ac)
  const hiss = (to: AudioNode, offset: number, at: number): AudioBufferSourceNode => {
    const node = ac.createBufferSource()
    node.buffer = noise
    node.loop = true
    node.connect(to)
    node.start(at, offset)
    return node
  }
  const loopNoise = (to: AudioNode, offset: number): void => {
    sources.push(keep(hiss(to, offset, begin)))
  }

  const humLevel = gain(0, master)
  const humTone = filter('lowpass', 420, 0.5, humLevel)
  const low = tone('triangle', 55, humTone)
  const fifth = tone('sine', 82.5, gain(0.5, humTone))

  const upperLevel = gain(0, master)
  const upper = tone('triangle', 220, filter('lowpass', 900, 0.5, upperLevel))

  const rushLevel = gain(0, master)
  const rushFilter = filter('lowpass', 220, 0.3, rushLevel)
  loopNoise(rushFilter, 0)

  const brakeLevel = gain(0, master)
  loopNoise(filter('bandpass', 480, 1.6, brakeLevel), 23)

  // A soft tone swelling and fading once a second and a half: the berth.
  const berthLevel = gain(0, master)
  const berthPulse = gain(0.5, berthLevel)
  tone('sine', 165, berthPulse)
  tone('sine', 0.7, gain(0.5, berthPulse.gain))

  interface Voice {
    source: AudioBufferSourceNode
    band: BiquadFilterNode
    level: GainNode
    pan: StereoPannerNode | null
  }
  const voices = new Map<string, Voice>()
  const release = (voice: Voice): void => {
    voice.source.disconnect()
    voice.band.disconnect()
    voice.level.disconnect()
    voice.pan?.disconnect()
  }
  const leaving = new Set<Voice>()

  const addVoice = (at: number): Voice => {
    const level = ac.createGain()
    level.gain.value = 0
    let pan: StereoPannerNode | null = null
    if (typeof ac.createStereoPanner === 'function') {
      pan = ac.createStereoPanner()
      level.connect(pan).connect(master)
    } else {
      level.connect(master)
    }
    const band = ac.createBiquadFilter()
    band.type = 'bandpass'
    band.Q.value = 1.4
    band.connect(level)
    return { source: hiss(band, Math.random() * NOISE_SECONDS, at), band, level, pan }
  }

  const endVoice = (voice: Voice, at: number): void => {
    leaving.add(voice)
    voice.level.gain.setTargetAtTime(0, at, FADE / 4)
    voice.source.onended = () => {
      release(voice)
      leaving.delete(voice)
    }
    voice.source.stop(at + FADE * 2)
  }

  const passing = (ships: readonly PassingShip[], at: number): void => {
    const near = ships
      .map((ship) => ({ ship, range: Math.hypot(ship.ahead, ship.across) }))
      .filter(({ range }) => range < PASSING_RANGE)
      .sort((a, b) => a.range - b.range)
      .slice(0, MAX_PASSING_VOICES)
    for (const [id, voice] of voices) {
      if (near.some(({ ship }) => ship.id === id)) continue
      endVoice(voice, at)
      voices.delete(id)
    }
    for (const { ship, range } of near) {
      let voice = voices.get(ship.id)
      if (!voice) {
        // A ship still fading keeps its nodes, so wait rather than pile up.
        if (voices.size + leaving.size >= MAX_PASSING_VOICES * 2) continue
        voice = addVoice(at)
        voices.set(ship.id, voice)
      }
      const closeness = (1 - range / PASSING_RANGE) ** 2
      const speed = clamp(Math.abs(ship.closingSpeed) / REFERENCE_SPEED, 0, 1)
      // Higher coming, lower going.
      const coming = ship.closingSpeed * Math.sign(ship.ahead)
      voice.level.gain.setTargetAtTime(closeness * (0.05 + 0.09 * speed), at, GLIDE)
      voice.band.frequency.setTargetAtTime(500 * 2 ** clamp(coming / 300, -0.6, 0.6), at, GLIDE)
      voice.pan?.pan.setTargetAtTime(clamp(ship.across / 40, -0.8, 0.8), at, GLIDE)
    }
  }

  /** When each driver last sounded a horn, and how many are sounding. */
  const called = new Map<string, number>()
  let sounding = 0

  /** One call, made whole when it starts: two notes a third apart, softened. */
  const blow = ({ ahead, across, closingSpeed }: PassingShip, pitch: number, range: number, at: number): void => {
    const loud = HORN_LEVEL * (1 - range / HORN_RANGE) ** 1.5
    const made: AudioNode[] = []
    const level = ac.createGain()
    made.push(level)
    level.gain.value = 0
    if (typeof ac.createStereoPanner === 'function') {
      const pan = ac.createStereoPanner()
      made.push(pan)
      pan.pan.value = clamp(across / 40, -0.8, 0.8)
      level.connect(pan).connect(master)
    } else level.connect(master)
    const soft = ac.createBiquadFilter()
    made.push(soft)
    soft.type = 'lowpass'
    soft.frequency.value = pitch * 4
    soft.connect(level)
    // Higher coming, lower going, as the engines are.
    const heard = pitch * 2 ** clamp((closingSpeed * Math.sign(ahead)) / 1200, -0.2, 0.2)
    const end = at + HORN_CALL[2][0] + HORN_CALL[2][1] + 0.1
    for (const [begun, long] of HORN_CALL) {
      level.gain.setTargetAtTime(loud, at + begun, 0.012)
      level.gain.setTargetAtTime(0, at + begun + long, 0.02)
    }
    const reeds = [1, 1.26].map((share) => {
      const reed = ac.createOscillator()
      made.push(reed)
      reed.type = 'sawtooth'
      reed.frequency.value = heard * share
      reed.connect(soft)
      reed.start(at)
      reed.stop(end)
      return reed
    })
    sounding++
    reeds[0].onended = () => {
      made.forEach((node) => node.disconnect())
      sounding--
    }
  }

  const horns = (ships: readonly PassingShip[], at: number): void => {
    for (const [id, when] of called) if (at - when >= HORN_EVERY) called.delete(id)
    for (const ship of ships) {
      if (ship.horn === undefined || called.has(ship.id) || sounding >= MAX_HORNS) continue
      const range = Math.hypot(ship.ahead, ship.across)
      if (range >= HORN_RANGE) continue
      called.set(ship.id, at)
      blow(ship, ship.horn, range, at)
    }
  }

  let last: { speed: number; at: number } | null = null
  let thrust = 0
  let stopped = false

  return {
    update(frame, ships, volume, at = ac.currentTime) {
      if (stopped) return
      const dt = last ? at - last.at : 0
      if (dt > 0 && last) {
        const felt = clamp((frame.speed - last.speed) / dt / FULL_THRUST, -1, 1)
        thrust += (felt - thrust) * Math.min(1, dt / 0.25)
      }
      if (!last || dt > 0) last = { speed: frame.speed, at }

      const mix = engineMix(frame, thrust)
      const glide = (param: AudioParam, value: number) => param.setTargetAtTime(value, at, GLIDE)
      glide(master.gain, clamp(volume, 0, 1))
      glide(low.frequency, 55 * mix.pitch)
      glide(fifth.frequency, 82.5 * mix.pitch)
      glide(upper.frequency, 220 * mix.pitch)
      glide(humLevel.gain, mix.hum)
      glide(upperLevel.gain, mix.upper)
      glide(rushLevel.gain, mix.rush)
      glide(rushFilter.frequency, mix.rushCutoff)
      glide(brakeLevel.gain, mix.brake)
      glide(berthLevel.gain, mix.berth)
      passing(ships, at)
      horns(ships, at)
    },

    stop(at = ac.currentTime) {
      if (stopped) return
      stopped = true
      for (const voice of voices.values()) endVoice(voice, at)
      voices.clear()
      // Holding first keeps the fade starting from wherever the level has got to.
      master.gain.cancelScheduledValues(at)
      master.gain.setTargetAtTime(0, at, FADE / 5)
      for (const source of sources) source.stop(at + FADE)
      sources[0].onended = () => nodes.forEach((node) => node.disconnect())
    },
  }
}
