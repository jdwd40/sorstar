import type { CameraSign, FlightReadout, FlightRoute, RouteConditions } from '../../../flight'
import { useGame } from '../../../context/GameContext'
import PatrolPanel from '../PatrolPanel'
import { outlookNow, roadNotice } from './safety'

export interface SafetyStripProps {
  route: FlightRoute
  now: FlightReadout
  conditions: RouteConditions
  paused: boolean
  cameras: readonly CameraSign[]
}

/** What the driver should watch for, between the windscreen and the instruments. */
export default function SafetyStrip({ route, now, conditions, paused, cameras }: SafetyStripProps) {
  const { game } = useGame()
  const fuel = game ? (outlookNow(game, now)?.warning ?? null) : null
  const notice = roadNotice(route, now, conditions.events, fuel)
  return <PatrolPanel now={now} paused={paused} cameras={cameras} notice={notice} />
}
