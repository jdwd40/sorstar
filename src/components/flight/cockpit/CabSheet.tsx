import { useEffect, useRef, useState, type ReactNode } from 'react'

interface CabSheetProps {
  id: string
  label: string
  /** A second, smaller line on the button. */
  hint?: string
  /** Something in here is worth opening it for. */
  lit?: boolean
  title: string
  children: ReactNode
}

/**
 * A button on the dash and the sheet it opens over the desk. While the keyboard
 * is in a sheet the flight keys are not the ship's: `useHelm` looks for the dialog role.
 */
export default function CabSheet({ id, label, hint, lit = false, title, children }: CabSheetProps) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const sheet = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    sheet.current?.focus({ preventScroll: true })
    const outside = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false)
    }
    const escape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      setOpen(false)
      button.current?.focus({ preventScroll: true })
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('keydown', escape)
    }
  }, [open])

  return (
    <div
      ref={root}
      className="cab-sheet-root grid"
      onBlur={(e) => {
        // Tabbed out of it: put it away, so it never covers what has the keyboard.
        if (open && e.relatedTarget && !root.current?.contains(e.relatedTarget as Node)) setOpen(false)
      }}
    >
      <button
        ref={button}
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
        className={`btn-ghost min-h-12 !px-1 text-sm leading-tight ${lit ? '!bg-amber-300 !text-slate-950' : ''}`}
      >
        {label}
        {hint && <span className="num block text-[0.6875rem] font-normal">{hint}</span>}
      </button>
      {open && (
        <div ref={sheet} id={id} role="dialog" aria-label={title} tabIndex={-1} className="cab-sheet space-y-2 text-sm outline-none">
          <div className="flex items-center justify-between gap-2">
            <h2 className="panel-heading">{title}</h2>
            <button
              type="button"
              onClick={() => {
                setOpen(false)
                button.current?.focus({ preventScroll: true })
              }}
              className="btn-ghost min-h-11 !px-3 text-sm"
            >
              Close
            </button>
          </div>
          {children}
        </div>
      )}
    </div>
  )
}
