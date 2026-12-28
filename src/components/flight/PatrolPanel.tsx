import type { ReactNode } from 'react'
import type { CameraSign, FlightReadout, FlightRoute, RoadsideReadout } from '../../flight'
import { issuer, measured } from '../../services/patrolService'
import { fmt, fmtMoney } from '../../utils/format'

interface PatrolPanelProps {
  route: FlightRoute
  /** Signs for the fixed cameras on this journey. */
  cameras?: readonly CameraSign[]
  now: FlightReadout
  paused: boolean
}

/** Metres in steps, so a figure that is only roughly known does not flicker. */
const fmtAhead = (metres: number): string =>
  metres < 1000 ? `${Math.ceil(metres / 50) * 50} m` : `${(metres / 1000).toFixed(1)} km`

interface Sign {
  text: string
  /** The same without the figures that change as the ship moves. */
  said: string
  tone: 'plain' | 'notice' | 'warning'
}

/** The one thing the road has to say now: a patrol first, then a change of limit. */
function signFor(route: FlightRoute, now: FlightReadout, roadside: RoadsideReadout, signs: readonly CameraSign[]): Sign {
  const { patrolAhead } = roadside
  const camera = signs.find((s) => now.distance >= s.distance && now.distance < s.cameraAt)
  const cameraIn = camera && `camera in ${fmtAhead(camera.cameraAt - now.distance)}`
  if (patrolAhead) {
    const { patrol, distanceAhead } = patrolAhead
    const watching = now.distance >= patrol.from
    return {
      text: `${watching ? 'Patrol watching this stretch' : `Patrol ahead in ${fmtAhead(distanceAhead)}`}${cameraIn ? `, ${cameraIn}` : ''}`,
      said: `${watching ? 'Patrol watching' : 'Patrol ahead'}${camera ? ', and a speed camera' : ''}. The limit is ${now.speedLimit}.`,
      tone: 'notice',
    }
  }
  if (camera) return { text: `Speed ${cameraIn}`, said: `Speed camera ahead. The limit is ${now.speedLimit}.`, tone: 'notice' }
  const limit = route.signs.find(
    (sign) => sign.kind === 'limit' && now.distance >= sign.distance && now.distance < sign.appliesAt,
  )
  if (limit?.kind === 'limit') {
    const change = `Limit ${limit.speedLimit < now.speedLimit ? 'drops' : 'rises'} to ${fmt(limit.speedLimit)} m/s`
    return { text: `${change} in ${fmtAhead(limit.appliesAt - now.distance)}`, said: `${change} ahead.`, tone: 'notice' }
  }
  return { text: 'No patrol in sight', said: '', tone: 'plain' }
}

const OFFENCE_TEXT = { clearance: 'Passing too close', weaving: 'Weaving through traffic', 'passed-left': 'Overtaking on the left' }

const STAGE_TEXT: Partial<Record<NonNullable<RoadsideReadout['stage']>, string>> = {
  'lining-up': 'The patrol is guiding you to the shoulder. There is nothing you need to do.',
  leaving: 'Leaving the lanes. The ship will stop on the shoulder.',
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
        Space Patrol: pulled over{caught && (caught.kind && caught.kind !== 'speed' ? '' : ' for speeding')}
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

/**
 * The road's side of the instruments: what the signs say, whether a patrol is
 * watching, and what happens if it has seen enough.
 *
 * The strip is always there and always one height, so nothing moves under a
 * thumb when a patrol comes into view. The taller card only replaces it once the
 * patrol has the ship and the controls under it are gone.
 */
export default function PatrolPanel({ route, now, paused, cameras = [] }: PatrolPanelProps) {
  const { roadside } = now
  if (!roadside || now.docked) return null
  const pulledOver = roadside.owner === 'patrol' && roadside.owned
  const { warning } = roadside
  const sign = signFor(route, now, roadside, cameras)
  const posted = roadside.receipts.filter((r) => r.at === 'camera' || r.at === 'radar').slice(-1)[0]
  const paid = roadside.receipts.reduce((sum, r) => sum + r.charged, 0)

  return (
    <div>
      <p role="alert" className="sr-only">
        {pulledOver
          ? 'Pulled over. The patrol has the ship.'
          : warning && `Patrol is timing you. Slow to ${warning.speedLimit}.`}
      </p>
      <p role="status" className="sr-only">
        {pulledOver ? announcement(roadside) : warning ? '' : sign.said}
      </p>

      {pulledOver ? (
        <PullOver roadside={roadside} paused={paused} />
      ) : (
        <div
          aria-hidden="true"
          className={`flex min-h-14 items-center justify-between gap-3 rounded-lg border px-3 py-1.5 text-sm ${
            warning
              ? 'border-amber-200 bg-amber-300 font-bold text-slate-950'
              : sign.tone === 'notice'
                ? 'border-sky-300/50 bg-sky-950/80 font-semibold text-sky-100'
                : 'border-slate-600/60 text-slate-300'
          }`}
        >
          <span className="min-w-0">
            {warning ? `Patrol is timing you. Slow to ${fmt(warning.speedLimit)}` : sign.text}
            {!warning && sign.tone === 'plain' && paid > 0 && (
              <span className="num block text-xs">
                Fined {fmtMoney(paid)} on this trip{posted && `: ${issuer(posted).toLowerCase()} read ${measured(posted)}`}
              </span>
            )}
          </span>
          <span className="num shrink-0 text-right">
            {warning ? (
              <span className="text-lg">{(warning.remainingMs / 1000).toFixed(1)} s</span>
            ) : (
              <>
                <span className="block font-semibold text-white">
                  {fmt(paused ? 0 : Math.round(now.speed))} / {fmt(now.speedLimit)}
                </span>
                <span className="block text-[11px] font-normal">speed / limit m/s</span>
              </>
            )}
          </span>
        </div>
      )}
    </div>
  )
}
