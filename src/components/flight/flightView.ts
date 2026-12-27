import type { ComponentType, RefObject } from 'react'
import type { FlightReadout, FlightRoute, TrafficVehicle } from '../../flight'
import type { Journey } from '../../types/game'

/** What a view of the flight is given. It draws; it never moves the ship. */
export interface FlightViewProps {
  journey: Journey
  route: FlightRoute
  /** Where the ship is now. Kept current every frame, so read it from a frame loop. */
  readout: RefObject<FlightReadout>
  /**
   * Everything else on the road near the ship, current every frame like
   * `readout`. `distance` is on the same axis as `readout.distance`.
   */
  traffic: RefObject<TrafficVehicle[]>
  /** Call if the view cannot carry on, e.g. a lost WebGL context. The road view takes over. */
  onFail: () => void
}

/**
 * The mounting point for the 3D view (#6). Set it to
 * `() => import('./HighwayView')`, a module whose default export takes
 * `FlightViewProps`. `FlightStage` shows the road view while it loads, and
 * instead of it if it fails to load, throws, or calls `onFail`. The clock, the
 * instruments and the controls live outside it and do not notice either way.
 */
export const loadFlightView: (() => Promise<{ default: ComponentType<FlightViewProps> }>) | null = null
