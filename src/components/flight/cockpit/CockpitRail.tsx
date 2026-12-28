import type { ReactNode } from 'react'
import { PLANET_MAP } from '../../../data/gameData'
import { useGame } from '../../../context/GameContext'
import type { Journey } from '../../../types/game'
import HoldStrip from '../../HoldStrip'

interface CockpitRailProps {
  journey: Journey
  /** Share of the way flown, 0 to 1. */
  progress: number
  /** The road's shield and name. */
  road: ReactNode
}

/** Along the top of the cab: which road, where to, what there is to spend and how much room is left. */
export default function CockpitRail({ journey, progress, road }: CockpitRailProps) {
  const { game } = useGame()
  const from = PLANET_MAP[journey.originPlanetId]
  const to = PLANET_MAP[journey.destinationPlanetId]
  const percent = Math.round(progress * 100)
  return (
    <div className="cab-rail relative z-20">
      <div className="cab-rail-row flex min-h-12 items-center justify-between gap-3 px-3">
        <div className="flex min-w-0 flex-col gap-x-3 sm:flex-row sm:items-center">
          {road}
          <h1 id="flight-title" className="min-w-0 truncate text-sm font-semibold text-slate-200 sm:text-base">
            <span className="sr-only">In flight to </span>
            {to.name}
          </h1>
        </div>
        {game && (
          <div className="cab-rail-hold shrink-0">
            <HoldStrip game={game} slim />
          </div>
        )}
      </div>
      <div
        className="h-1 bg-slate-800"
        role="progressbar"
        aria-label={`Progress from ${from.name} to ${to.name}`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
      >
        <div className="h-full bg-gradient-to-r from-indigo-500 to-cyan-300" style={{ width: `${progress * 100}%` }} />
      </div>
    </div>
  )
}
