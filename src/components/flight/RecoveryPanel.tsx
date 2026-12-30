import { useEffect, useMemo, useRef } from 'react'
import { PLANET_MAP } from '../../data/gameData'
import { recoveryAt } from '../../flight'
import { incidentUnderWay } from '../../services/incidentService'
import { recoveryAhead } from '../../services/journeyService'
import { whyPort } from '../../services/recoveryService'
import type { GameState } from '../../types/game'
import { fmt, fmtMoney } from '../../utils/format'
import { Deadlines } from '../RecoveryStatement'

interface RecoveryPanelProps {
  game: GameState
  remainingMs: number
  paused: boolean
  skip: () => void
}

/**
 * The bridge after a collision: what is happening, where the ship is being
 * taken and why, and what that does to the player's promises. All in words, so
 * nothing depends on the picture. Skipping changes none of it.
 */
export default function RecoveryPanel({ game, remainingMs, paused, skip }: RecoveryPanelProps) {
  const report = useMemo(() => recoveryAhead(game), [game])
  const button = useRef<HTMLButtonElement>(null)
  // The controls went with the crash, and the keyboard may have been on one of them.
  useEffect(() => {
    const { activeElement } = document
    if (!activeElement || activeElement === document.body || !document.contains(activeElement)) button.current?.focus({ preventScroll: true })
  }, [])
  const record = incidentUnderWay(game)?.record
  if (!record || !report) return null
  const { text, progress } = recoveryAt(recoveryAt(0).remainingMs - remainingMs)
  const other = record.otherVehicle.name.toLowerCase()
  const cost = report.paid + report.owed - report.claim.reimbursement
  return (
    <section aria-labelledby="recovery-title" className="rounded-lg border border-amber-400/40 bg-amber-950/40 p-3 text-sm text-slate-100">
      <h2 id="recovery-title" className="text-base font-bold text-white">
        Collision with {/^[aeiou]/.test(other) ? 'an' : 'a'} {other}
      </h2>
      <p>{record.reason}</p>
      <p role="status" className="mt-2 font-semibold text-amber-100">
        {paused ? 'Paused.' : text}
      </p>
      <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-slate-800" aria-hidden="true">
        <div className="h-full bg-amber-300" style={{ width: `${progress * 100}%` }} />
      </div>
      <p className="mt-2">
        {whyPort(report)} You dock at {PLANET_MAP[report.port].name} on Day {fmt(report.day)}
        {cost > 0 ? `, and it comes to ${fmtMoney(cost)}.` : ', at no cost to you.'}
      </p>
      <Deadlines report={report} />
      <button ref={button} onClick={skip} className="cab-exit btn-primary mt-3 min-h-11 w-full">
        Skip to {PLANET_MAP[report.port].name}
      </button>
    </section>
  )
}
