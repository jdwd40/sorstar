import { useId, useRef, useState, type ReactNode } from 'react'

/**
 * Taps this close together are one tap. The next offer is drawn straight after a
 * purchase, under the same finger, so its new id alone would not stop a double tap.
 */
const SAME_TAP_MS = 600

/**
 * The one button of a counter. It never leaves the page or goes dead to the
 * keyboard, because it is what the player last touched: when there is nothing to
 * buy it says why and does nothing.
 */
export function BuyButton({ refusal, buy, bought, children }: {
  refusal: string | null
  /** Pays. True if it went through. */
  buy: () => boolean
  /** What to say once it has. */
  bought: string
  children: ReactNode
}) {
  const id = useId()
  const paidAt = useRef(-Infinity)
  const [said, setSaid] = useState('')

  const press = () => {
    if (refusal || performance.now() - paidAt.current < SAME_TAP_MS) return
    if (!buy()) return
    paidAt.current = performance.now()
    setSaid(bought)
  }

  return (
    <>
      <button
        onClick={press}
        // A key held down is one press.
        onKeyDown={(e) => e.repeat && e.preventDefault()}
        aria-disabled={refusal !== null}
        aria-describedby={refusal ? id : undefined}
        className={`btn-primary min-h-11 w-full ${refusal ? 'cursor-not-allowed opacity-50' : ''}`}
      >
        {children}
      </button>
      {refusal && (
        <p id={id} className="text-amber-200">
          {refusal}
        </p>
      )}
      <p role="status" className="text-emerald-200">
        {said}
      </p>
    </>
  )
}
