import { cameraSigns, segmentAt, type Camera, type FlightRoute } from '../../flight'

/**
 * What the speed cameras of a journey (#52) say on their boards, for both
 * views. A radar has none: only the camera itself is signed.
 */
export interface CameraBoard {
  /** Where it was meant to stand. */
  distance: number
  cameraAt: number
  /** The limit the camera holds a ship to. */
  limit: number
}

export const cameraBoards = (route: FlightRoute, cameras: readonly Camera[]): CameraBoard[] =>
  cameraSigns(cameras).map(({ distance, cameraAt }) => ({ distance, cameraAt, limit: segmentAt(route, cameraAt).speedLimit }))

/** How far on the camera is, from wherever the board ended up. */
export const boardAway = ({ cameraAt }: CameraBoard, at: number): string => `${Number(((cameraAt - at) / 1000).toFixed(1))} km`

/** Metres outside the slow lane's middle that a radar stands: beyond the shoulder, short of any stopped ship. */
export const RADAR_OFFSET = 30
