import type { CameraSign, FlightReadout, FlightRoute, RouteConditions } from '../../../flight'
import PatrolPanel from '../PatrolPanel'

export interface SafetyStripProps {
  route: FlightRoute
  now: FlightReadout
  conditions: RouteConditions
  paused: boolean
  cameras: readonly CameraSign[]
}

/** What the driver should watch for, between the windscreen and the instruments. #92 fills this in. */
export default function SafetyStrip({ route, now, paused, cameras }: SafetyStripProps) {
  return <PatrolPanel route={route} now={now} paused={paused} cameras={cameras} />
}
