import type { ReactNode } from 'react'
import type { CameraSign, FlightReadout, RoadsideReadout } from '../../flight'
import { issuer, measured } from '../../services/patrolService'
import { fmt, fmtMoney } from '../../utils/format'
import { IconCheck, IconWarning } from '../ui/Icons'
import { patrolLine, type PatrolLine, type RoadNotice } from './cockpit/safety'

interface PatrolPanelProps {
  /** Signs for the fixed cameras on this journey. */
  cameras?: readonly CameraSign[]
  now: FlightReadout
  paused: boolean
  /** The one other thing to act on, under the patrol. */
  notice: RoadNotice | null
}

const OFFENCE_TEXT = { clearance: 'Passing too close', weaving: 'Weaving through traffic', 'passed-left': 'Overtaking on the left' }

const STAGE_TEXT: Partial<Record<NonNullable<RoadsideReadout['stage']>, string>> = {
  'lining-up': 'The patrol is guiding you to the shoulder. There is nothing you need to do.',
  leaving: 'Leaving the lanes. Your truck will stop on the shoulder.',
  holding: 'Stopped clear of the lanes.',
  waiting: 'You are free to go. Waiting for a gap in the traffic.',
  merging: 'Rejoining the highway on autopilot.',
  'to-port': 'There is no room left to stop. The patrol will settle this when you dock.',
}

const Row = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="flex items-baseline justify-between gap-3">
    <dt className="text-slate-300">{label}</dt>
    <dd className="num text-right font-semibold text-white">{children}</dd>
  </div>
)

/** Being pulled over, from the signal to the release: why, how much, and what happens next. */
function PullOver({ roadside, paused }: { roadside: RoadsideReadout; paused: boolean }) {
  const { offence, receipt, stage, patrolReleaseMs } = roadside
  const caught = receipt ?? offence

  return (
    <section
      aria-labelledby="patrol-title"
      className="space-y-2 rounded-lg border border-sky-300/50 bg-sky-950/80 p-3 text-sm text-slate-100"
    >
      <h2 id="patrol-title" className="font-bold text-white">
        Space Patrol: {stage === 'lining-up' || stage === 'leaving' ? 'pull over' : 'pulled over'}
        {caught && (caught.kind && caught.kind !== 'speed' ? '' : ' for speeding')}
      </h2>
      {caught && (
        <dl className="space-y-0.5">
          <Row label="Measured speed">{fmt(Math.round(caught.speed))} m/s</Row>
          <Row label="Speed limit">{fmt(caught.speedLimit)} m/s</Row>
          {caught.kind && caught.kind !== 'speed' && <Row label="Recorded">{OFFENCE_TEXT[caught.kind]}</Row>}
          {caught.gap !== undefined && <Row label="Room given">{caught.gap} m</Row>}
          {receipt && <Row label="Fine">{receipt.charged > 0 ? fmtMoney(receipt.charged) : 'Warning only'}</Row>}
        </dl>
      )}
      {receipt?.charged === 0 && <p>No fine this time: you need your credits for fuel.</p>}
      <p>
        {stage && STAGE_TEXT[stage]}
        {patrolReleaseMs !== null && !paused && (
          <span aria-hidden="true" className="num">
            {' '}
            Released in {Math.ceil(patrolReleaseMs / 1000)} s.
          </span>
        )}
      </p>
    </section>
  )
}

/** What a screen reader hears as a pull-over goes on. Once per stage, with no countdowns. */
function announcement(roadside: RoadsideReadout): string {
  const { receipt, stage } = roadside
  if (stage === 'holding' && receipt) {
    return receipt.charged > 0
      ? `Fined ${receipt.charged} credits for ${measured(receipt)}. You will be released shortly.`
      : `Warned for ${measured(receipt)}. No fine. You will be released shortly.`
  }
  return (stage && STAGE_TEXT[stage]) ?? ''
}

/** Which colours the strip takes: what needs action first. */
const tone = (patrol: PatrolLine, notice: RoadNotice | null): string =>
  notice && notice.kind !== 'limit'
    ? 'border-amber-400/70 bg-amber-950/80 text-amber-100'
    : patrol.state !== 'quiet' || patrol.camera
      ? 'border-sky-300/50 bg-sky-950/80 text-sky-100'
      : 'border-slate-600/60 text-slate-200'

/**
 * The driver's glance: the patrol and any signed camera on the top line, the one
 * other thing to act on under it.
 *
 * The strip is always there and always one height, so nothing moves under a
 * thumb when a patrol comes into view. The taller card only replaces it once the
 * patrol has the ship and the controls under it are gone.
 */
export default function PatrolPanel({ now, paused, cameras = [], notice }: PatrolPanelProps) {
  const { roadside } = now
  if (!roadside || now.docked) return null
  const pulledOver = roadside.owner === 'patrol' && roadside.owned
  const { warning } = roadside
  const patrol = patrolLine(now, cameras)
  const posted = roadside.receipts.filter((r) => r.at === 'camera' || r.at === 'radar').slice(-1)[0]
  const paid = roadside.receipts.reduce((sum, r) => sum + r.charged, 0)
  const under =
    notice?.text ??
    (patrol.state === 'quiet' && !patrol.camera && paid > 0
      ? `Fined ${fmtMoney(paid)} on this trip${posted ? `: ${issuer(posted).toLowerCase()} read ${measured(posted)}` : ''}`
      : '')

  return (
    <div>
      <p role="alert" className="sr-only">
        {pulledOver
          ? 'Pulled over. The patrol has your truck.'
          : warning && `Patrol is timing you. Slow to ${warning.speedLimit}.`}
      </p>
      <p role="status" className="sr-only">
        {pulledOver ? announcement(roadside) : warning ? '' : patrol.said}
      </p>
      <p role="status" className="sr-only">
        {pulledOver ? '' : (notice?.said ?? '')}
      </p>

      {pulledOver ? (
        <PullOver roadside={roadside} paused={paused} />
      ) : warning ? (
        <div
          aria-hidden="true"
          className="flex min-h-11 items-center justify-between gap-3 border-y border-amber-200 bg-amber-300 px-3 py-0.5 text-sm font-bold text-slate-950"
        >
          <span className="flex min-w-0 items-center gap-2">
            <IconWarning className="h-4 w-4 shrink-0" />
            Patrol is timing you. Slow to {fmt(warning.speedLimit)}
          </span>
          <span className="num shrink-0 text-lg">{(warning.remainingMs / 1000).toFixed(1)} s</span>
        </div>
      ) : (
        <div aria-hidden="true" className={`flex min-h-11 flex-col justify-center border-y px-3 py-0.5 ${tone(patrol, notice)}`}>
          <p className="num flex items-center justify-between gap-3 text-sm font-semibold leading-5">
            <span className="flex min-w-0 items-center gap-1.5">
              {patrol.state === 'quiet' ? <IconCheck className="h-4 w-4 shrink-0" /> : <IconWarning className="h-4 w-4 shrink-0" />}
              {patrol.text}
            </span>
            {patrol.camera && <span className="shrink-0">{patrol.camera}</span>}
          </p>
          {under && <p className="num text-xs leading-4">{under}</p>}
        </div>
      )}
    </div>
  )
}
