import { PLANET_MAP } from '../../../data/gameData'
import { startingFallback, viewChoice } from '../../flight/viewChoice'
import { planetStyle } from '../../ui/planetStyle'
import { ORBIT_WORLDS } from './worlds'

const NOTHING = () => {}
/** How long a world that was built stays about once the flight is over, for the view that opens then. */
const KEPT_MS = 4000

/**
 * Has a world's 3D view to hand by the time the ship docks: `fetch` gets its
 * files, `build` makes the scene as well, out of sight. Only a help, so it never
 * fails: `OrbitView` does for itself whatever is missing. Call what it returns
 * when the flight is over.
 */
export function preloadOrbit(planetId: string, how: 'fetch' | 'build'): () => void {
  const load = ORBIT_WORLDS[planetId]
  if (!load || viewChoice() === 'simple' || startingFallback() !== null) return NOTHING
  let gone = false
  let discard = NOTHING
  Promise.all([import('./viewer'), load()])
    .then(([{ warmUp }, { default: world }]) => {
      if (how === 'build' && !gone) discard = warmUp(world, planetStyle(PLANET_MAP[planetId]))
    })
    .catch(NOTHING)
  return () => {
    gone = true
    window.setTimeout(() => discard(), KEPT_MS)
  }
}
