import type { Camera, FlightRoute, RoadEvent } from '../../../flight'
import type { Station } from '../../../services/stationService'
import { hazardBoards } from './roadHazards'
import { cameraBoardPlaces } from './speedCameras'
import { approachPlaces } from './stationYard'

/** What a flight has on its road besides the road's own signs. */
export interface OnTheRoad {
  events: readonly RoadEvent[]
  cameras: readonly Camera[]
  stations: readonly Station[]
}

/** Where everything stands that warns the pilot or offers a stop. Boards that only name the road keep away from it. */
export const safetyBoards = (route: FlightRoute, { events, cameras, stations }: OnTheRoad): number[] => [
  ...hazardBoards(route, events).map(({ at }) => at),
  ...cameras.map((camera) => camera.distance),
  ...cameraBoardPlaces(route, cameras).map(({ at }) => at),
  ...stations.flatMap((station) => approachPlaces(route, station).map(({ at }) => at)),
]
