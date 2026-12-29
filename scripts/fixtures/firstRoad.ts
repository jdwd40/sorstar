import type { GameState } from '../../src/types/game'

/**
 * A booked flight put back on the first edition of the road: the traffic the
 * recorded figures and the hand-picked seeds were taken in. See `ROAD_EDITION`.
 */
export const onFirstRoad = (state: GameState): GameState => ({
  ...state,
  journey: state.journey && { ...state.journey, edition: 1 },
  voyage: state.voyage && { ...state.voyage, edition: 1 },
})
