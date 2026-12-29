import { useEffect, useRef, type ReactNode } from 'react'

interface ModalProps {
  onClose: () => void
  children: ReactNode
  /** Id of the element naming this dialog. Required: an unnamed modal is
   *  announced by screen readers as just "dialog". */
  labelledBy: string
  /**
   * Whether Escape or a click on the backdrop closes it. Defaults to true.
   *
   * An interrupted journey's encounter is the one dialog that must not be
   * dismissable: the ship is between planets, and there is no state to return
   * to until the player has chosen. It still traps focus either way.
   */
  dismissable?: boolean
  /**
   * `alert` warms the panel's edge for the one dialog that interrupts play, so
   * it reads as an event in progress rather than another card. Presentation
   * only: the encounter's behaviour does not depend on it.
   */
  tone?: 'default' | 'alert'
  /** Fills the screen and lays itself out with this class, in place of the usual card. */
  fullClass?: string
}

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

const isRadio = (el: Element | null): el is HTMLInputElement =>
  el instanceof HTMLInputElement && el.type === 'radio' && el.name !== ''

/** Whether Tab treats the two as one stop: the same element, or radios of one group. */
const sameStop = (a: Element | null, b: Element) => a === b || (isRadio(a) && isRadio(b) && a.name === b.name)

export default function Modal({
  onClose,
  children,
  labelledBy,
  dismissable = true,
  tone = 'default',
  fullClass,
}: ModalProps) {
  const dialogRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const previouslyFocused = document.activeElement as HTMLElement | null
    dialogRef.current?.focus()
    // Lock background scroll while the modal is open; restore on close.
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        // Held down, it must not also close whatever this was opened from.
        if (dismissable && !e.repeat) onClose()
        return
      }
      if (e.key !== 'Tab') return
      const dialog = dialogRef.current
      if (!dialog) return
      const all = Array.from(dialog.querySelectorAll<HTMLElement>(FOCUSABLE))
      // The browser stops once on a radio group, on its ticked member.
      const focusables = all.filter(
        (el) => !isRadio(el) || el.checked || !all.some((o) => isRadio(o) && o.name === el.name && o.checked),
      )
      if (focusables.length === 0) {
        e.preventDefault()
        dialog.focus()
        return
      }
      const first = focusables[0]
      const last = focusables[focusables.length - 1]
      const active = document.activeElement
      if (e.shiftKey) {
        // The dialog itself has focus until the first Tab.
        if (sameStop(active, first) || active === dialog || !dialog.contains(active)) {
          e.preventDefault()
          last.focus()
        }
      } else if (sameStop(active, last) || !dialog.contains(active)) {
        e.preventDefault()
        first.focus()
      }
    }

    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
      document.body.style.overflow = prevOverflow
      previouslyFocused?.focus()
    }
  }, [onClose, dismissable])

  return (
    <div
      className={`fixed inset-0 z-50 !m-0 flex items-center justify-center ${fullClass ? '' : 'p-4'}`}
      role="dialog"
      aria-modal="true"
      aria-labelledby={labelledBy}
    >
      {dismissable ? (
        <div className="absolute inset-0 bg-slate-950/80 backdrop-blur-sm modal-fade" onClick={onClose} />
      ) : (
        <div className="absolute inset-0 bg-slate-950/80 backdrop-blur-sm modal-fade" />
      )}
      <div
        ref={dialogRef}
        tabIndex={-1}
        className={
          fullClass
            ? `modal-fade relative outline-none ${fullClass}`
            : `relative card modal-pop max-h-[85vh] w-full max-w-lg overflow-y-auto p-[24px] outline-none ${
                tone === 'alert'
                  ? '!border-amber-400/50 shadow-[0_0_60px_-12px_rgba(251,191,36,0.45)]'
                  : ''
              }`
        }
      >
        {children}
      </div>
    </div>
  )
}