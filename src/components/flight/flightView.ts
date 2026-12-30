import type { ComponentType, RefObject } from 'react'
import type { FlightReadout, FlightRoute, TrafficVehicle } from '../../flight'
import type { Journey } from '../../types/game'
import type { Bay, ShipLook } from '../hangar/hulls'
import type { CameraMode } from './highway/scene'
import type { MirrorQuality } from './highway/viewPrefs'

/** What a view of the flight is given. It draws; it never moves the ship. */
export interface FlightViewProps {
  journey: Journey
  route: FlightRoute
  /** What the player's ship looks like. Keep it the same object while the ship is unchanged. */
  look: ShipLook
  /** What is aboard, bay by bay. The same object while the load is unchanged. */
  load: readonly Bay[]
  /** Where the ship is now. Kept current every frame, so read it from a frame loop. */
  readout: RefObject<FlightReadout>
  /**
   * Everything else on the road near the ship, current every frame like
   * `readout`. `distance` is on the same axis as `readout.distance`.
   */
  traffic: RefObject<TrafficVehicle[]>
  /** Where it is watched from: the driver's seat, or behind the ship. */
  camera: CameraMode
  /** Less movement in the picture. */
  calm: boolean
  /** Look straight ahead again each time this changes. */
  resets: number
  mirrors: MirrorQuality
  /** Straight behind, for as long as this is set. */
  lookBack: boolean
  /** Somebody is right beside the truck on that side. */
  besideLeft: boolean
  besideRight: boolean
  /** Call if the view cannot carry on, e.g. a lost WebGL context. The road view takes over. */
  onFail: () => void
  /** Call after drawing each frame, with its time, so a view too slow to fly on can be noticed. */
  onFrame?: (at: number) => void
  /** Draw no finer than this. Lowered when frames are slow. */
  maxPixelRatio?: number
}

/** The windscreen a view is drawn in. Its height is the cab's to give: see `--stage-h`. */
export const STAGE_BOX =
  'sector-chart relative h-[var(--stage-h)] overflow-hidden outline-none'

/**
 * Where the 3D view comes in. Loaded when a flight is shown and not before, so
 * docked play never downloads it. `FlightStage` shows the road view while it loads, and
 * instead of it if it fails to load, throws, or calls `onFail`. The clock, the
 * instruments and the controls live outside it and do not notice either way.
 */
export const loadFlightView: (() => Promise<{ default: ComponentType<FlightViewProps> }>) | null = () =>
  import('./highway/HighwayView')
