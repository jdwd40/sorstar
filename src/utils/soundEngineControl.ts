/**
 * When the engine is heard. There is at most one, it exists only while there is
 * something to hear, and nothing that goes wrong with audio reaches the flight.
 */
import { audioContext, soundEnabled } from './sound'
import { createEngine, type Engine, type EngineFrame, type PassingShip } from './soundEngine'

const VOLUME_KEY = 'sorstar.engine'
export const DEFAULT_ENGINE_VOLUME = 0.6

const clampVolume = (value: number): number =>
  Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : DEFAULT_ENGINE_VOLUME

function readVolume(): number {
  try {
    const saved = window.localStorage.getItem(VOLUME_KEY)
    return saved === null ? DEFAULT_ENGINE_VOLUME : clampVolume(Number.parseFloat(saved))
  } catch {
    return DEFAULT_ENGINE_VOLUME
  }
}

let volume = typeof window === 'undefined' ? DEFAULT_ENGINE_VOLUME : readVolume()
const listeners = new Set<() => void>()

/** 0 to 1. Separate from the mute, so trade sounds can stay while the engine is off. */
export const engineVolume = (): number => volume

export function onEngineVolumeChange(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function setEngineVolume(next: number): void {
  volume = clampVolume(next)
  listeners.forEach((listener) => listener())
  try {
    window.localStorage.setItem(VOLUME_KEY, String(volume))
  } catch {
    // Storage is blocked: the setting lasts as long as the page does.
  }
}

let running: { engine: Engine; context: AudioContext } | null = null

/** A context that could not make the engine, so it is not asked again. */
let broken: AudioContext | null = null

export function stopEngine(): void {
  const was = running
  running = null
  try {
    was?.engine.stop()
  } catch {
    // The context has gone, and the engine with it.
  }
}

/** Call often while a flight is on screen. Starts, steers or stops the engine. */
export function syncEngine(frame: EngineFrame, ships: readonly PassingShip[] = []): void {
  if (!soundEnabled() || volume <= 0 || frame.phase === 'docked') return stopEngine()
  const context = audioContext()
  // Waiting for the browser to allow sound; scheduling now would pile up.
  if (!context || context.state !== 'running' || context === broken) return stopEngine()
  try {
    if (running && running.context !== context) stopEngine()
    running ??= { engine: createEngine(context), context }
    running.engine.update(frame, ships, volume)
  } catch (err) {
    console.warn('[sorstar] Engine sound unavailable:', err)
    broken = context
    stopEngine()
  }
}
