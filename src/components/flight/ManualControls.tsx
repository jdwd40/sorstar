import type { KeyboardEvent, PointerEvent, ReactNode } from 'react'
import type { FlightReadout, FlightRoute } from '../../flight'
import { mayTakeHelm, overLimit, type PilotAction } from '../../flight/manual'
import { fmt } from '../../utils/format'
import { IDLE_CHOICES, type HelmControls, type IdleChoice } from './useHelm'

interface ManualControlsProps {
  helm: HelmControls
  route: FlightRoute
  now: FlightReadout
  paused: boolean
}

/** A control that works for as long as it is pressed, by finger, mouse or key. */
function HoldButton({
  helm,
  action,
  label,
  children,
}: {
  helm: HelmControls
  action: PilotAction
  label: string
  children: ReactNode
}) {
  const pointer = (e: PointerEvent) => `pointer:${action}:${e.pointerId}`
  const key = `button:${action}`
  const lift = (e: PointerEvent) => helm.up(pointer(e))
  return (
    <button
      type="button"
      aria-label={label}
      className="btn-ghost flex min-h-14 touch-none flex-col items-center justify-center !px-1 text-lg leading-none active:!bg-indigo-500/60"
      onPointerDown={(e) => {
        if (e.button !== 0) return
        // Keeps the release coming here when a thumb slides off the button.
        e.currentTarget.setPointerCapture(e.pointerId)
        helm.down(pointer(e), action)
      }}
      onPointerUp={lift}
      onPointerCancel={lift}
      onLostPointerCapture={lift}
      onContextMenu={(e) => e.preventDefault()}
      onKeyDown={(e: KeyboardEvent) => {
        if ((e.key !== ' ' && e.key !== 'Enter') || e.repeat) return
        e.preventDefault()
        helm.down(key, action)
      }}
      onKeyUp={() => helm.up(key)}
      onBlur={() => helm.up(key)}
    >
      {children}
    </button>
  )
}

const Caption = ({ children }: { children: ReactNode }) => (
  <span className="mt-1 text-[11px] font-semibold text-slate-200">{children}</span>
)

/**
 * Who has the ship, and the controls when it is the pilot.
 *
 * Steering sits under the left thumb and speed under the right, with room
 * between them. Everything here has a key, and nothing has to be held to cruise.
 */
export default function ManualControls({ helm, route, now, paused }: ManualControlsProps) {
  const { manual, status, oneKey } = helm
  const owned = now.roadside?.owned === true
  const open = mayTakeHelm(route, now, false)
  const over = owned ? 0 : Math.round(overLimit(now))

  // What the pilot should know before the next press. Nothing here stops the press.
  const blind =
    status.blindLeft && status.blindRight ? 'both sides' : status.blindLeft ? 'your left' : status.blindRight ? 'your right' : null
  const warning = !manual
    ? ''
    : status.laneEnds !== null
      ? `This lane ends in ${fmt(status.laneEnds)} m. Move over.`
      : status.closing !== null
        ? `Closing on the ship ahead at ${fmt(status.closing)} m/s.`
        : blind
          ? `Ship on ${blind}.`
          : ''

  // Read out only when something happened. The speed changes all the time, and
  // saying so would talk over the calls that matter.
  const said = !manual
    ? 'Autopilot has the ship.'
    : status.waiting
      ? `Waiting for a gap on the ${status.waiting}.`
      : status.edge
        ? `No lane further ${status.edge}.`
        : warning
          ? warning
          : status.handBackIn !== null
            ? 'Autopilot is about to take the ship back.'
            : ''

  let note: string
  if (!manual) {
    note = open
      ? paused
        ? 'Resume to take the ship.'
        : oneKey
          ? 'Press any arrow to take the ship: Right pulls out to pass.'
          : 'Switch it off to steer and overtake.'
      : owned
        ? now.roadside?.stage === 'to-port'
          ? 'The patrol has the ship until it docks.'
          : 'You can take over once the ship is back on the highway.'
        : now.phase === 'departure' || now.phase === 'merge'
          ? 'You can take over once the ship is on the open highway.'
          : now.holdingStopId
            ? 'You can take over once the ship is moving again.'
            : 'It flies the approach and docks.'
  } else if (status.waiting || status.edge) note = said
  else if (warning) note = warning
  else if (status.handBackIn !== null) note = `Autopilot takes over in ${status.handBackIn} s. Touch anything to keep the ship.`
  else if (status.easing) note = 'Easing off behind the ship ahead.'
  else note = status.speedHold ? `Holding ${fmt(status.speed)} m/s.` : 'Coasts to cruising speed when you let go.'

  return (
    <div className="space-y-2">
      <button
        type="button"
        role="switch"
        aria-checked={!manual}
        aria-describedby={manual ? undefined : 'helm-note'}
        disabled={!manual && (!open || paused)}
        onClick={() => (manual ? helm.giveBack() : helm.take())}
        className={`${manual ? 'btn-primary' : 'btn-ghost'} flex min-h-12 w-full items-center justify-between gap-3`}
      >
        <span>
          Autopilot
          {manual && oneKey && <span className="ml-2 hidden text-xs font-normal sm:inline">Space gives it back</span>}
        </span>
        <span className="flex items-center gap-2 text-sm">
          <span>
            {manual ? 'Off' : 'On'}
            {manual && <span className="hidden sm:inline">: you have the ship</span>}
          </span>
          <span
            aria-hidden="true"
            className={`flex h-6 w-11 items-center rounded-full p-0.5 ${
              manual ? 'justify-start bg-slate-900/60' : 'justify-end bg-cyan-500/80'
            }`}
          >
            <span className="h-5 w-5 rounded-full bg-white" />
          </span>
        </span>
      </button>

      {/* One slot with two readings, so nothing moves under a thumb when it turns red. */}
      <p
        className={
          over > 0
            ? 'rounded-lg border border-rose-400 bg-rose-600/90 px-3 py-2 text-center font-bold text-white'
            : manual
              ? 'rounded-lg border border-slate-600/60 px-3 py-2 text-center text-slate-200'
              : 'sr-only'
        }
      >
        <span role="alert">{over > 0 && 'Over the limit'}</span>
        <span aria-hidden="true" className="num">
          {over > 0 ? ` by ${fmt(over)} m/s` : manual && `Within the ${fmt(now.speedLimit)} m/s limit`}
        </span>
      </p>

      <p
        id="helm-note"
        className={`text-center text-sm ${manual && warning && !status.waiting && !status.edge ? 'font-bold text-amber-300' : 'text-slate-200'}`}
      >
        {note}
      </p>
      <span role="status" className="sr-only">
        {said}
      </span>

      {(manual || (oneKey && open && !paused)) && (
        <>
          <div
            role="group"
            aria-label={manual ? 'Flight controls' : 'Flight controls: any of them takes the ship'}
            className="grid grid-cols-[1fr_1fr_0.4fr_1fr_1fr] gap-2"
          >
            <HoldButton helm={helm} action="left" label="Move one lane left">
              <span aria-hidden="true">◀</span>
              <Caption>Left</Caption>
            </HoldButton>
            <HoldButton helm={helm} action="right" label="Move one lane right">
              <span aria-hidden="true">▶</span>
              <Caption>Right</Caption>
            </HoldButton>
            <span aria-hidden="true" />
            <HoldButton helm={helm} action="slower" label="Brake while held">
              <span aria-hidden="true">▼</span>
              <Caption>Brake</Caption>
            </HoldButton>
            <HoldButton helm={helm} action="faster" label="Speed up while held">
              <span aria-hidden="true">▲</span>
              <Caption>Faster</Caption>
            </HoldButton>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-x-3 text-xs text-slate-300">
            {manual && (
              <label className="flex min-h-11 cursor-pointer items-center gap-2 font-semibold text-slate-100">
                <input
                  type="checkbox"
                  className="h-5 w-5 accent-indigo-500"
                  checked={status.speedHold}
                  onChange={(e) => helm.setSpeedHold(e.target.checked)}
                />
                Hold speed
              </label>
            )}
            {oneKey && (
              <label className="flex min-h-11 items-center gap-2 font-semibold text-slate-100">
                Autopilot after
                <select
                  className="min-h-9 rounded-lg border border-slate-600 bg-slate-900 px-2 text-slate-100"
                  value={String(helm.idle)}
                  onChange={(e) => {
                    const choice = IDLE_CHOICES.find((each) => String(each) === e.target.value)
                    if (choice !== undefined) helm.setIdle(choice)
                  }}
                >
                  {IDLE_CHOICES.map((choice: IdleChoice) => (
                    <option key={choice} value={String(choice)}>
                      {choice === 'never' ? 'Never: manual only' : `${choice} s hands off`}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <span className="hidden sm:inline">Arrow keys or WASD</span>
          </div>
        </>
      )}
    </div>
  )
}
