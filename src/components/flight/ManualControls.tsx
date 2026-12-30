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
  disabled,
  children,
}: {
  helm: HelmControls
  action: PilotAction
  label: string
  disabled: boolean
  children: ReactNode
}) {
  const pointer = (e: PointerEvent) => `pointer:${action}:${e.pointerId}`
  const key = `button:${action}`
  const lift = (e: PointerEvent) => helm.up(pointer(e))
  return (
    <button
      type="button"
      aria-label={label}
      disabled={disabled}
      className="btn-ghost flex min-h-12 touch-none flex-col items-center justify-center !px-1 text-lg leading-none active:!bg-indigo-500/60"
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
  <span className="cab-key mt-0.5 text-[0.6875rem] font-semibold text-slate-200">{children}</span>
)

/**
 * One line on the helm, always there and always one height, so nothing moves
 * under a thumb: over the limit, a warning, or what the next press does.
 */
export function HelmNote({ helm, route, now, paused, mirrors }: ManualControlsProps & { /** There are mirrors to look in: without them a strip says what is behind. */ mirrors: boolean }) {
  const { manual, status, oneKey } = helm
  const owned = now.roadside?.owned === true
  const open = mayTakeHelm(route, now, false)
  const over = owned ? 0 : Math.round(overLimit(now))

  // What the pilot should know before the next press. Nothing here stops the press.
  const blind =
    status.blindLeft && status.blindRight ? 'Traffic on both sides.' : status.blindLeft || status.blindRight ? `${status.beside ?? 'Someone'} on your ${status.blindLeft ? 'left' : 'right'}.` : ''
  const warning = !manual
    ? ''
    : status.laneEnds !== null
      ? `This lane ends in ${fmt(status.laneEnds)} m. Move over.`
      : status.closing !== null
        ? `Closing on the truck ahead at ${fmt(status.closing)} m/s.`
        : blind

  // Read out only when something happened. The speed changes all the time, and
  // saying so would talk over the calls that matter.
  const said = !manual
    ? 'Autopilot is driving.'
    : status.waiting
      ? `Waiting for a gap on the ${status.waiting}.`
      : status.edge
        ? `No lane further ${status.edge}.`
        : warning
          ? warning
          : status.handBackIn !== null
            ? 'Autopilot is about to take over again.'
            : ''

  let note: string
  if (!manual) {
    note = open
      ? paused
        ? 'Resume to take the wheel.'
        : oneKey
          ? `Any arrow takes the wheel. ${mirrors ? 'Mirror first' : 'Look behind'}, then pull out.`
          : 'Switch it off to steer and overtake.'
      : owned
        ? now.roadside?.stage === 'to-port'
          ? now.roadside.owner === 'fuel'
            ? 'Out of fuel. Your truck coasts into port.'
            : 'The patrol has your truck until it docks.'
          : 'Yours to take once back on the highway.'
        : now.phase === 'departure' || now.phase === 'merge'
          ? 'Yours to take once on the open highway.'
          : now.holdingStopId
            ? 'Yours to take once moving again.'
            : 'It flies the approach and docks.'
  } else if (status.waiting || status.edge) note = said
  else if (warning) note = warning
  else if (status.handBackIn !== null) note = `Autopilot takes over in ${status.handBackIn} s. Touch anything to keep the wheel.`
  else if (status.easing) note = 'Easing off behind the truck ahead.'
  else note = status.speedHold ? `Holding ${fmt(status.speed)} m/s.` : 'Coasts to cruising speed when you let go.'

  const urgent = over > 0 || (manual && warning !== '' && !status.waiting && !status.edge)
  return (
    <div
      className={`cab-note flex h-8 items-center justify-center px-2 text-center text-xs leading-tight sm:h-6 sm:text-sm ${
        over > 0 ? 'bg-rose-600/90 font-bold text-white' : urgent ? 'font-bold text-amber-300' : 'text-slate-200'
      }`}
    >
      <span role="alert" className="sr-only">
        {over > 0 && 'Over the limit'}
      </span>
      <p id="helm-note" className="num">
        {over > 0 && (
          <span aria-hidden="true">
            Over the limit by {fmt(over)} m/s{warning ? '. ' : ''}
          </span>
        )}
        {over > 0 ? warning : note}
      </p>
      <span role="status" className="sr-only">
        {said}
      </span>
    </div>
  )
}

/** Who has the ship. */
export function AutopilotSwitch({ helm, route, now, paused }: ManualControlsProps) {
  const { manual, oneKey } = helm
  return (
    <button
      type="button"
      role="switch"
      aria-checked={!manual}
      aria-describedby={manual ? undefined : 'helm-note'}
      disabled={!manual && (!mayTakeHelm(route, now, false) || paused)}
      onClick={() => (manual ? helm.giveBack() : helm.take())}
      title={manual && oneKey ? 'Space gives it back' : undefined}
      className={`${manual ? 'btn-primary' : 'btn-ghost'} flex min-h-12 flex-wrap items-center justify-center gap-x-2 !px-1 text-sm leading-tight lg:justify-between lg:!px-3`}
    >
      Autopilot
      <span className="flex items-center gap-1.5 text-[0.8em] lg:text-sm">
        {/* The switch's own state says this to a screen reader. */}
        <span aria-hidden="true">{manual ? 'Off' : 'On'}</span>
        <span
          aria-hidden="true"
          className={`cab-switch hidden h-5 w-9 items-center rounded-full p-0.5 lg:flex ${
            manual ? 'justify-start bg-slate-900/60' : 'justify-end bg-cyan-500/80'
          }`}
        >
          <span className="h-4 w-4 rounded-full bg-white" />
        </span>
      </span>
    </button>
  )
}

/**
 * The controls themselves. Steering sits under the left thumb and speed under
 * the right. They keep their place when they are no use, so nothing else moves.
 */
export function HelmButtons({ helm, route, now, paused }: ManualControlsProps) {
  const { manual, oneKey } = helm
  const live = manual || (oneKey && mayTakeHelm(route, now, false) && !paused)
  const button = (action: PilotAction, label: string, mark: string, caption: string) => (
    <HoldButton helm={helm} action={action} label={label} disabled={!live}>
      <span aria-hidden="true">{mark}</span>
      <Caption>{caption}</Caption>
    </HoldButton>
  )
  return (
    <div
      role="group"
      aria-label={manual ? 'Flight controls' : 'Flight controls: any of them takes the wheel'}
      className="cab-helm grid grid-cols-4 gap-1.5"
    >
      {button('left', 'Move one lane left', '◀', 'Left')}
      {button('right', 'Move one lane right', '▶', 'Right')}
      {button('slower', 'Brake while held', '▼', 'Brake')}
      {button('faster', 'Speed up while held', '▲', 'Faster')}
    </div>
  )
}

/** The settings of the helm, for the More panel. */
export function HelmSettings({ helm }: { helm: HelmControls }) {
  const { manual, oneKey, status } = helm
  return (
    <>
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
        <label className="flex min-h-11 items-center justify-between gap-2 font-semibold text-slate-100">
          Autopilot after
          <select
            className="min-h-11 rounded-lg border border-slate-600 bg-slate-900 px-2 text-slate-100"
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
    </>
  )
}
