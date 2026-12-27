import { useSyncExternalStore } from 'react'
import { engineVolume, onEngineVolumeChange, setEngineVolume } from '../../utils/soundEngineControl'

export default function EngineVolume({ muted }: { muted: boolean }) {
  const volume = useSyncExternalStore(onEngineVolumeChange, engineVolume)
  const percent = Math.round(volume * 100)

  return (
    <label className="flex min-h-11 items-center gap-3 text-xs text-slate-300">
      <span className="shrink-0">Engine volume</span>
      <input
        type="range"
        min={0}
        max={100}
        step={5}
        value={percent}
        onChange={(e) => setEngineVolume(Number(e.target.value) / 100)}
        className="h-11 min-w-0 flex-1 accent-indigo-400"
      />
      <span className="num w-20 shrink-0 text-right">{muted ? 'Sound off' : `${percent}%`}</span>
    </label>
  )
}
