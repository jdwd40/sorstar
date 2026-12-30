import { useMemo, useState, type ReactNode } from 'react'
import type { GameState, Planet } from '../../types/game'
import { COMMODITY_MAP, PLANET_MAP } from '../../data/gameData'
import { activeContracts, describeContract } from '../../services/contractService'
import { routeConditions } from '../../flight'
import { bookJourney, journeyRoute, routeFrom } from '../../services/journeyService'
import { tripPlan, type FuelChoice } from '../../services/fuelService'
import { PLANNED_STOP_MS } from '../../services/pumpService'
import { tripFuel } from '../../services/travelService'
import { quoteGate } from '../../services/gateService'
import { billBeforeLeaving, policyInForce, premiumOwed } from '../../services/insuranceService'
import GateCompare, { type Way } from '../gate/GateCompare'
import { rulesNow } from '../../utils/expansion'
import { fmt, fmtClock, fmtMoney } from '../../utils/format'
import Modal from '../Modal'
import FuelPlan from './FuelPlan'
import { RoadConditionsLine } from './RoadAhead'
import PlanetVisual from '../ui/PlanetVisual'
import { StatTile } from '../ui/StatusChip'
import { IconBlocked, IconTravel } from '../ui/Icons'
import RoadLabel from './cockpit/RoadLabel'

interface BookingModalProps {
  game: GameState
  dest: Planet
  onCancel: () => void
  onLaunch: (fuel?: FuelChoice) => void
  /** Pays the toll of the quoted hypergate crossing instead. */
  onGate: (quoteId: string) => void
}

/** Small print that has to be read before paying, so brighter than a tile's usual hint. */
const Hint = ({ children }: { children: ReactNode }) => <span className="text-[11px] text-slate-300">{children}</span>

/**
 * The road as it will be on this trip. Booking is a pure function, so the seed
 * is read off the very journey it would make, whatever the ship can afford.
 */
function roadAhead(game: GameState, destId: string) {
  const { journey } = bookJourney({ ...game, credits: Number.MAX_SAFE_INTEGER }, destId, 0, 'chill').state
  return journey ? routeConditions(journeyRoute(journey), journey.seed) : null
}

/**
 * Everything a highway flight costs, before it is paid for: real minutes, game
 * days, fuel, and what the arrival day does to each delivery promised. Closing
 * it costs nothing.
 */
export default function BookingModal({ game: shown, dest, onCancel, onLaunch, onGate }: BookingModalProps) {
  // A premium still owed is taken as the ship leaves, before the fuel: every figure here is what is left after it.
  const game = useMemo(() => billBeforeLeaving(shown), [shown])
  const owed = premiumOwed(shown)
  const lapses = owed !== null && policyInForce(game) === null
  // The timetable this truck would fly, loaded as it is: a better cab or engine cruises faster on the new roads.
  const route = routeFrom(game, dest.id, rulesNow)
  const trip = tripFuel(game, dest.id)
  // On the new rules the player says how much to take. Until they do, the plan does.
  const [choice, setChoice] = useState<FuelChoice>()
  const plan = useMemo(
    () => (rulesNow === 'chill' ? tripPlan(game, dest.id, choice) : null),
    [game, dest.id, choice],
  )
  const conditions = useMemo(() => (rulesNow === 'chill' ? roadAhead(game, dest.id) : null), [game, dest.id])
  const flightMs = route.scheduledMs + (plan?.stops.length ?? 0) * PLANNED_STOP_MS
  const fuel = plan ? plan.total : trip.cashDue
  const short = Math.max(0, fuel - game.credits)
  const gate = rulesNow === 'chill' ? quoteGate(game, dest.id) : null
  const [way, setWay] = useState<Way>('highway')
  const byGate = gate && way === 'gate' ? gate : null
  const blocked = byGate ? Boolean(byGate.refusal) : short > 0 || Boolean(plan?.refusal)
  const arriveDay = byGate ? byGate.arriveDay : game.day + route.distanceLy

  const deliveries = activeContracts(game).map((contract) => {
    const missing = Math.max(0, contract.quantity - (game.cargo[contract.commodityId] ?? 0))
    const late = contract.deadlineDay < arriveDay
    let note: ReactNode
    if (late) note = `too late, due Day ${fmt(contract.deadlineDay)}`
    else if (contract.destinationPlanetId !== dest.id) note = `due Day ${fmt(contract.deadlineDay)}`
    else if (missing > 0) note = `${fmt(missing)} short, due Day ${fmt(contract.deadlineDay)}`
    else note = `in time, due Day ${fmt(contract.deadlineDay)}`
    const warn = late || (contract.destinationPlanetId === dest.id && missing > 0)
    return { contract, note, warn }
  })

  return (
    <Modal onClose={onCancel} labelledBy="booking-title">
      <div className="mb-4 flex items-center gap-3">
        <PlanetVisual planet={dest} size="lg" label={dest.name} className="mr-3 shrink-0" />
        <div>
          <h2 id="booking-title" className="text-xl font-bold text-white">
            {byGate ? 'Take the hypergate' : 'Fly the highway'} to {dest.name}?
          </h2>
          {!byGate && <RoadLabel fromId={game.planetId} toId={dest.id} />}
          <p className="text-sm text-slate-300">
            {byGate ? 'A toll, a short crossing, and you are there.' : 'Autopilot flies and docks. You can look away at any time.'}
          </p>
        </div>
      </div>

      {gate && (
        <GateCompare
          game={game}
          dest={dest}
          gate={gate}
          highway={{ cost: fuel, units: plan?.need ?? trip.required, ms: flightMs, arriveDay: game.day + route.distanceLy }}
          way={way}
          choose={setWay}
        />
      )}

      <div className={gate ? 'hidden' : 'mb-4 grid grid-cols-3 gap-2'}>
        <StatTile label="Flight time" value={fmtClock(flightMs)} hint={<Hint>real minutes</Hint>} />
        <StatTile label="Arrives" value={`Day ${fmt(arriveDay)}`} hint={<Hint>{fmt(route.distanceLy)} days on</Hint>} />
        <StatTile
          label="Fuel"
          value={fmtMoney(fuel)}
          tone={short > 0 ? 'text-rose-300' : 'text-amber-200'}
          hint={<Hint>you have {fmtMoney(game.credits)}</Hint>}
        />
      </div>

      {owed && (
        <p className={`num mb-4 text-sm ${lapses ? 'text-rose-300' : 'text-slate-200'}`}>
          {lapses
            ? `Your insurance premium of ${fmtMoney(owed.premium)} is due and cannot be paid. If you leave now, the cover lapses.`
            : `Your insurance premium of ${fmtMoney(owed.premium)} is taken as you leave.`}
        </p>
      )}

      {!byGate && conditions && <RoadConditionsLine conditions={conditions} />}

      {!byGate && plan && <FuelPlan plan={plan} port={PLANET_MAP[game.planetId].name} to={dest.name} choose={setChoice} />}

      {!byGate && !plan && trip.fromTank > 0 && (
        <p className="num mb-4 text-sm text-slate-200">
          The trip burns {fmt(trip.required)} units. {fmt(trip.fromTank)} come from your tank, so you pay for{' '}
          {fmt(trip.toBuy)}. {fmt(trip.storedAfter)} left over.
        </p>
      )}

      {deliveries.length > 0 && (
        <div className="mb-4">
          <h3 className="panel-heading mb-2">Your deliveries</h3>
          <ul className="space-y-1.5">
            {deliveries.map(({ contract, note, warn }) => (
              <li
                key={contract.id}
                className={`rounded-lg border px-3 py-2 text-sm ${
                  warn
                    ? 'border-amber-400/40 bg-amber-500/10 text-amber-100'
                    : 'border-violet-400/30 bg-violet-500/10 text-violet-100'
                }`}
              >
                <div className="font-semibold">{describeContract(contract).title}</div>
                <div className="num text-xs">
                  {fmt(contract.quantity)} {COMMODITY_MAP[contract.commodityId].name} to{' '}
                  {PLANET_MAP[contract.destinationPlanetId].name}: {note}
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}

      {byGate?.refusal && (
        <p id="booking-short" role="alert" className="mb-4 rounded-lg border border-rose-700/50 bg-rose-950/60 p-3 text-sm text-rose-100">
          {byGate.refusal}
        </p>
      )}

      {!byGate && short > 0 && (
        <div
          id="booking-short"
          role="alert"
          className="mb-4 flex items-start gap-2 rounded-lg border border-rose-700/50 bg-rose-950/60 p-3 text-sm text-rose-100"
        >
          <IconBlocked className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            You are {fmtMoney(short)} short. Fuel costs {fmtMoney(fuel)} and you have {fmtMoney(game.credits)}. Sell
            some cargo first.
          </span>
        </div>
      )}

      {!byGate && plan?.refusal && short === 0 && (
        <p id="booking-short" role="alert" className="mb-4 rounded-lg border border-rose-700/50 bg-rose-950/60 p-3 text-sm text-rose-100">
          {plan.refusal}
        </p>
      )}

      <div className="flex gap-3">
        <button onClick={onCancel} className="btn-ghost min-h-11 flex-1">
          Cancel
        </button>
        <button
          onClick={() => (byGate ? onGate(byGate.id) : onLaunch(plan?.choice))}
          disabled={blocked}
          aria-describedby={blocked ? 'booking-short' : undefined}
          className="btn-primary flex min-h-11 flex-1 items-center justify-center gap-2"
        >
          <IconTravel className="h-4 w-4" />
          <span className="whitespace-nowrap">{byGate ? `Pay ${fmtMoney(byGate.toll)}` : 'Launch'}</span>
        </button>
      </div>
    </Modal>
  )
}
