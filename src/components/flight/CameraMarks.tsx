import { laneCentre, sectionAt, type Camera, type FlightRoute } from '../../flight'
import { RADAR_OFFSET, boardAway, cameraBoards } from './cameraSpots'

/** Speed cameras, their boards and radars, seen from above. Placed by `Roadside`, by their `data-at`. */
export default function CameraMarks({ route, cameras, laneScale }: { route: FlightRoute; cameras: readonly Camera[]; laneScale: number }) {
  const { road } = route
  const beside = (offset: number) => laneCentre(road, road.slow) + road.outward * offset
  return (
    <>
      {cameraBoards(route, cameras).map((board) => (
        <span
          key={`board-${board.cameraAt}`}
          data-at={board.distance}
          data-lateral={beside(46)}
          className="invisible absolute left-0 top-0 whitespace-nowrap rounded border border-white bg-blue-700 px-2 py-0.5 text-center text-[11px] font-bold leading-tight text-white"
        >
          Speed camera
          <span className="num block">
            {boardAway(board, board.distance)}, limit {board.limit}
          </span>
        </span>
      ))}
      {cameras.map(({ id, kind, distance }) => {
        if (kind === 'radar') {
          return (
            <span key={id} data-at={distance} data-lateral={beside(RADAR_OFFSET)} className="invisible absolute left-0 top-0">
              <svg viewBox="0 0 16 16" className="block h-4 w-4">
                <rect x="2" y="4" width="12" height="8" rx="1.5" fill="#e2e8f0" stroke="#0f172a" />
                <circle cx="8" cy="8" r="2.5" fill="#fbbf24" />
              </svg>
            </span>
          )
        }
        const { lanes } = sectionAt(road, distance)
        const inner = laneCentre(road, road.slow - lanes + 1)
        const wide = Math.abs(inner - beside(0)) + road.laneWidth
        return (
          <span key={id} data-at={distance} data-lateral={(beside(0) + inner) / 2} className="invisible absolute left-0 top-0">
            <span className="flex w-2 flex-col items-center justify-around border-x-2 border-slate-200/80" style={{ height: wide * laneScale }}>
              {Array.from({ length: lanes }, (_, i) => (
                <span key={i} className="block h-2 w-2.5 shrink-0 rounded-sm bg-yellow-400 ring-1 ring-slate-950" />
              ))}
            </span>
          </span>
        )
      })}
    </>
  )
}
