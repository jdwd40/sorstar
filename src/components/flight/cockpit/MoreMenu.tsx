import type { ReactNode } from 'react'
import EngineVolume from '../EngineVolume'
import { MIRROR_QUALITIES, type MirrorQuality } from '../highway/viewPrefs'
import CabSheet from './CabSheet'
import { VIEW_LABEL, type FlightView, type FlightViewName } from './useFlightView'

interface MoreMenuProps {
  view: FlightView
  /** The camera is held outside the ship for now. */
  outside: boolean
  bare: boolean
  setBare: (bare: boolean) => void
  soundOn: boolean
  setSoundOn: (on: boolean) => void
  children?: ReactNode
}

const MIRROR_LABEL: Record<MirrorQuality, string> = { full: 'Mirrors', low: 'Low detail', off: 'Text only' }

const VIEWS: readonly FlightViewName[] = ['cockpit', 'chase', 'simple']

/** Everything about the cab that is set once and left: the camera, the sound, the size of the glass. */
export default function MoreMenu({ view, outside, bare, setBare, soundOn, setSoundOn, children }: MoreMenuProps) {
  const toggle = (label: string, on: boolean, press: () => void, disabled = false) => (
    <button
      type="button"
      key={label}
      aria-pressed={on}
      disabled={disabled}
      onClick={press}
      className={`min-h-11 rounded-lg px-2 text-sm font-semibold disabled:opacity-40 ${
        on ? 'bg-indigo-500 text-white' : 'bg-slate-800 text-slate-100 hover:bg-slate-700'
      }`}
    >
      {label}
    </button>
  )

  return (
    <CabSheet id="cab-more" label="More" title="Cab settings">
      <div role="group" aria-label="View" className="grid grid-cols-3 gap-1.5">
        {VIEWS.map((name) => toggle(VIEW_LABEL[name], view.view === name, () => view.pick(name)))}
      </div>
      {outside && view.view !== 'simple' && <p className="text-xs text-slate-300">Seen from outside until your truck is recovered.</p>}
      <div role="group" aria-label="Mirrors" className="grid grid-cols-3 gap-1.5">
        {MIRROR_QUALITIES.map((each) => toggle(MIRROR_LABEL[each], view.mirrors === each, () => view.setMirrors(each), view.view === 'simple'))}
      </div>
      <div className="grid grid-cols-2 gap-1.5">
        <button
          type="button"
          disabled={view.view === 'simple'}
          onClick={view.lookAhead}
          className="min-h-11 rounded-lg bg-slate-800 px-2 text-sm font-semibold text-slate-100 hover:bg-slate-700 disabled:opacity-40"
        >
          Reset view
        </button>
        {toggle('Less motion', view.calm, () => view.setCalm(!view.calm))}
        {toggle('Big view', bare, () => setBare(!bare))}
        {toggle('Sound', soundOn, () => setSoundOn(!soundOn))}
      </div>
      <EngineVolume muted={!soundOn} />
      {children}
    </CabSheet>
  )
}
