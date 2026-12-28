import { useEffect, useRef, useState, type ReactNode } from 'react'
import EngineVolume from '../EngineVolume'
import { VIEW_LABEL, type FlightView, type FlightViewName } from './useFlightView'

interface MoreMenuProps {
  view: FlightView
  bare: boolean
  setBare: (bare: boolean) => void
  soundOn: boolean
  setSoundOn: (on: boolean) => void
  children?: ReactNode
}

const VIEWS: readonly FlightViewName[] = ['cockpit', 'chase', 'simple']

/** Everything about the cab that is set once and left: the camera, the sound, the size of the glass. */
export default function MoreMenu({ view, bare, setBare, soundOn, setSoundOn, children }: MoreMenuProps) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!open) return
    const outside = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false)
    }
    const escape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      setOpen(false)
      button.current?.focus()
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('keydown', escape)
    }
  }, [open])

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
    <div ref={root} className="grid">
      <button
        ref={button}
        type="button"
        aria-expanded={open}
        aria-controls="cab-more"
        onClick={() => setOpen(!open)}
        className="btn-ghost min-h-12 !px-2 text-sm"
      >
        More
      </button>
      {open && (
        <div
          id="cab-more"
          className="absolute bottom-full right-0 z-30 mb-1.5 max-h-[70vh] w-full space-y-2 overflow-y-auto rounded-xl border border-slate-500 bg-slate-950 p-3 text-sm shadow-xl sm:w-80"
        >
          <div role="group" aria-label="View" className="grid grid-cols-3 gap-1.5">
            {VIEWS.map((name) => toggle(VIEW_LABEL[name], view.view === name, () => view.pick(name)))}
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
        </div>
      )}
    </div>
  )
}
