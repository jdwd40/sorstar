import { useEffect } from 'react'

const KEY = 'KeyB'

/** Whether whatever has the keyboard wants letters for itself. */
const typing = (target: EventTarget | null): boolean =>
  target instanceof Element && target.closest('input:not([type="checkbox"]), select, textarea, [contenteditable], [role="dialog"]') !== null

/** Straight behind for as long as the button or B is held. Let go of either, however that comes about, and it is the road ahead again. */
export default function LookBack({ held, hold }: { held: boolean; hold: (held: boolean) => void }) {
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.code === KEY && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey && !typing(e.target)) hold(true)
    }
    const up = (e: KeyboardEvent) => {
      if (e.code === KEY) hold(false)
    }
    const drop = () => hold(false)
    window.addEventListener('keydown', down)
    window.addEventListener('keyup', up)
    window.addEventListener('blur', drop)
    document.addEventListener('visibilitychange', drop)
    return () => {
      window.removeEventListener('keydown', down)
      window.removeEventListener('keyup', up)
      window.removeEventListener('blur', drop)
      document.removeEventListener('visibilitychange', drop)
      hold(false)
    }
  }, [hold])

  const drop = () => hold(false)
  return (
    <button
      type="button"
      aria-pressed={held}
      aria-keyshortcuts="B"
      title="Hold to look back (B)"
      onPointerDown={(e) => {
        if (e.button !== 0) return
        e.currentTarget.setPointerCapture(e.pointerId)
        hold(true)
      }}
      onPointerUp={drop}
      onPointerCancel={drop}
      onLostPointerCapture={drop}
      onContextMenu={(e) => e.preventDefault()}
      onKeyDown={(e) => {
        if ((e.key !== ' ' && e.key !== 'Enter') || e.repeat) return
        e.preventDefault()
        hold(true)
      }}
      onKeyUp={(e) => (e.key === ' ' || e.key === 'Enter') && drop()}
      onBlur={drop}
      className={`absolute bottom-2 left-2 z-10 min-h-11 touch-none rounded-lg border px-3 text-xs font-semibold ${
        held ? 'border-cyan-200 bg-cyan-500 text-slate-950' : 'border-slate-500 bg-slate-950/80 text-slate-100 hover:bg-slate-800'
      }`}
    >
      Look back
    </button>
  )
}
