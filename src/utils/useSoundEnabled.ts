import { useSyncExternalStore } from 'react'
import { onSoundChange, setSoundEnabled, soundEnabled } from './sound'

/** The mute setting, shared: every button showing it changes together. */
export function useSoundEnabled(): [boolean, (on: boolean) => void] {
  return [useSyncExternalStore(onSoundChange, soundEnabled), setSoundEnabled]
}
