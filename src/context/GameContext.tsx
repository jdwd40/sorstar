import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { CommodityId, GameState, ShipUpgradeType } from '../types/game'
import { createGameStore, type AuthUser, type GameStore } from '../services/gameStore'
import { advanceDay, buyCommodity, sellCommodity } from '../services/marketService'
import { travel as travelService, type TravelResult } from '../services/travelService'
import { buyUpgrade } from '../services/playerService'
import { createNewGame, netWorth, withLog } from '../services/gameService'
import { applyCombatOutcome, repairAtDock, type Battle } from '../services/combatService'
import { HULL_REPAIR_RATE, COMMODITY_MAP, GAME_TARGET_NET_WORTH, PLANET_MAP, shipMaxHull } from '../data/gameData'

export interface ActionResult {
  ok: boolean
  message: string
  info?: TravelResult
}

interface GameContextValue {
  game: GameState | null
  ready: boolean
  authUser: AuthUser | null
  authAvailable: boolean
  authBusy: boolean
  login: (email: string, password: string) => Promise<string | null>
  register: (email: string, password: string, name?: string) => Promise<string | null>
  logout: () => Promise<void>
  startNewGame: () => void
  resetGame: () => void
  dismissVictory: () => void
  buy: (commodityId: CommodityId, qty: number) => ActionResult
  sell: (commodityId: CommodityId, qty: number) => ActionResult
  waitDay: () => ActionResult
  travel: (destId: string) => ActionResult
  travelUpgrade: (type: ShipUpgradeType) => ActionResult
  resolveCombat: (battle: Battle) => void
  repairHull: () => ActionResult
}

const GameContext = createContext<GameContextValue | undefined>(undefined)

function stampProgress(next: GameState): GameState {
  const nw = netWorth(next)
  let stats = next.stats
  if (nw > stats.maxNetWorth) {
    stats = { ...stats, maxNetWorth: nw }
  }
  if (nw >= GAME_TARGET_NET_WORTH && !stats.victory) {
    stats = { ...stats, victory: true, victorySeen: false, victoryDay: next.day }
  }
  if (stats === next.stats) return next
  return { ...next, stats }
}

function logProfit(profit: number): string {
  const p = Math.round(profit)
  return p >= 0 ? ` (+${p} cr profit)` : ` (${p} cr)`
}

export function GameProvider({ children }: { children: ReactNode }) {
  const [game, setGame] = useState<GameState | null>(null)
  const [ready, setReady] = useState(false)
  const [authBusy, setAuthBusy] = useState(false)
  const storeRef = useRef<GameStore>(createGameStore())
  const gameRef = useRef<GameState | null>(null)
  const [authUser, setAuthUser] = useState<AuthUser | null>(storeRef.current.auth?.user ?? null)

  useEffect(() => {
    let active = true
    ;(async () => {
      try {
        const loaded = await storeRef.current.load()
        if (!active) return
        if (loaded) {
          gameRef.current = stampProgress(loaded)
          setGame(stampProgress(loaded))
        }
      } finally {
        if (active) setReady(true)
      }
    })()
    return () => {
      active = false
    }
  }, [])

  const commit = useCallback((next: GameState) => {
    const stamped = stampProgress(next)
    gameRef.current = stamped
    setGame(stamped)
    void storeRef.current.save(stamped).catch((err) => console.error('Failed to save game:', err))
  }, [])

  const startNewGame = useCallback(() => {
    const next = createNewGame()
    gameRef.current = next
    setGame(next)
    void storeRef.current.save(next).catch((err) => console.error('Failed to save game:', err))
  }, [])

  const resetGame = useCallback(() => {
    void storeRef.current.clear().catch((err) => console.error('Failed to clear save:', err))
    gameRef.current = null
    setGame(null)
  }, [])

  const reloadFromStore = useCallback(async () => {
    const loaded = await storeRef.current.load()
    if (loaded) {
      const stamped = stampProgress(loaded)
      gameRef.current = stamped
      setGame(stamped)
      } else {
      gameRef.current = null
      setGame(null)
    }
  }, [])

  const login = useCallback(
    async (email: string, password: string): Promise<string | null> => {
      if (!storeRef.current.auth) return 'Accounts are only available with a PocketBase backend.'
      setAuthBusy(true)
      try {
        const err = await storeRef.current.auth.login(email, password)
        if (err) return err
        setAuthUser(storeRef.current.auth.user)
        await reloadFromStore()
        return null
      } finally {
        setAuthBusy(false)
      }
    },
    [reloadFromStore],
  )

  const register = useCallback(
    async (email: string, password: string, name?: string): Promise<string | null> => {
      if (!storeRef.current.auth) return 'Accounts are only available with a PocketBase backend.'
      setAuthBusy(true)
      try {
        const err = await storeRef.current.auth.register(email, password, name)
        if (err) return err
        setAuthUser(storeRef.current.auth.user)
        return null
      } finally {
        setAuthBusy(false)
      }
    },
    [],
  )

  const logout = useCallback(async () => {
    if (!storeRef.current.auth) return
    setAuthBusy(true)
    try {
      await storeRef.current.auth.logout()
      setAuthUser(null)
      // Switching identities means the in-memory game belongs to the previous
      // account, so reload from the (fresh) anonymous identity.
      await reloadFromStore()
    } finally {
      setAuthBusy(false)
    }
  }, [reloadFromStore])

  const dismissVictory = useCallback(() => {
    if (!gameRef.current) return
    commit({ ...gameRef.current, stats: { ...gameRef.current.stats, victorySeen: true } })
  }, [commit])

  const buy = useCallback(
    (commodityId: CommodityId, qty: number): ActionResult => {
      if (!gameRef.current) return { ok: false, message: 'No active game.' }
      const result = buyCommodity(gameRef.current, commodityId, qty)
      if (result.error) return { ok: false, message: result.error }
      const stateBefore = gameRef.current
      const commodity = COMMODITY_MAP[commodityId]
      const planet = PLANET_MAP[result.state.planetId]
      const pricePaid = stateBefore.markets[stateBefore.planetId][commodityId].price
      commit(
        withLog(
          result.state,
          '🛒',
          `Bought ${qty}× ${commodity.name} for ${qty * pricePaid} cr${planet ? ` at ${planet.name}` : ''}.`,
        ),
      )
      return { ok: true, message: 'Purchase complete.' }
    },
    [commit],
  )

  const sell = useCallback(
    (commodityId: CommodityId, qty: number): ActionResult => {
      if (!gameRef.current) return { ok: false, message: 'No active game.' }
      const result = sellCommodity(gameRef.current, commodityId, qty)
      if (result.error) return { ok: false, message: result.error }
      const commodity = COMMODITY_MAP[commodityId]
      const priceNow = result.state.markets[result.state.planetId][commodityId].price
      const basis = result.state.costBasis[commodityId] ?? priceNow
      const profit = (priceNow - basis) * qty
      const planet = PLANET_MAP[result.state.planetId]
      commit(
        withLog(
          result.state,
          '💰',
          `Sold ${qty}× ${commodity.name} for ${qty * priceNow} cr${planet ? ` at ${planet.name}` : ''}${logProfit(profit)}.`,
        ),
      )
      return { ok: true, message: 'Sale complete.' }
    },
    [commit],
  )

  const waitDay = useCallback((): ActionResult => {
    if (!gameRef.current) return { ok: false, message: 'No active game.' }
    const state = gameRef.current
    const planet = PLANET_MAP[state.planetId]
    commit(withLog(advanceDay(state), '🌓', `A day passes at ${planet ? planet.name : 'orbit'}. Markets re-open.`))
    return { ok: true, message: `Day ${state.day + 1} begins.` }
  }, [commit])

  const travel = useCallback(
    (destId: string): ActionResult => {
      if (!gameRef.current) return { ok: false, message: 'No active game.' }
      const result = travelService(gameRef.current, destId)
      if (result.error) return { ok: false, message: result.error }
      commit(
        withLog(
          result.state,
          '🚀',
          `Jumped ${result.distanceLy} ly from ${result.fromName} to ${result.toName} (${result.fuelCost} cr fuel, ${result.days} day${(result.days ?? 0) > 1 ? 's' : ''}).`,
        ),
      )
      return { ok: true, message: `Arrived at ${result.toName}.`, info: result }
    },
    [commit],
  )

  const travelUpgrade = useCallback(
    (type: ShipUpgradeType): ActionResult => {
      if (!gameRef.current) return { ok: false, message: 'No active game.' }
      const result = buyUpgrade(gameRef.current, type)
      if (result.error || !result.state) return { ok: false, message: result.error ?? 'Upgrade failed.' }
      commit(
        withLog(
          result.state,
          '🧰',
          result.upgradeName ? `${result.upgradeName} installed.` : 'Ship upgraded.',
        ),
      )
      return { ok: true, message: result.upgradeName ? `${result.upgradeName} installed.` : 'Upgrade complete.' }
    },
    [commit],
  )

  const resolveCombat = useCallback(
    (battle: Battle): void => {
      if (!gameRef.current) return
      const { state, logs } = applyCombatOutcome(gameRef.current, battle)
      let next = state
      for (const entry of logs) next = withLog(next, entry.icon, entry.text)
      commit(next)
    },
    [commit],
  )

  const repairHull = useCallback((): ActionResult => {
    if (!gameRef.current) return { ok: false, message: 'No active game.' }
    const state = gameRef.current
    const missing = shipMaxHull(state.ship.cargoLevel, state.ship.weaponLevel) - state.ship.hull
    if (missing <= 0) return { ok: false, message: 'Hull already at maximum.' }
    const cost = missing * HULL_REPAIR_RATE
    if (cost > state.credits) {
      return { ok: false, message: `Hull repairs cost ${cost} cr, you have ${state.credits}.` }
    }
    commit(withLog(repairAtDock(state) ?? state, '🛠️', `Full hull repair for ${cost} cr at the dock.`))
    return { ok: true, message: `Hull fully repaired for ${cost} cr.` }
  }, [commit])

  const value = useMemo<GameContextValue>(
    () => ({
      game,
      ready,
      authUser,
      authAvailable: storeRef.current.auth !== null,
      authBusy,
      login,
      register,
      logout,
      startNewGame,
      resetGame,
      dismissVictory,
      buy,
      sell,
      waitDay,
      travel,
      travelUpgrade,
      resolveCombat,
      repairHull,
    }),
    [
      game,
      ready,
      authUser,
      authBusy,
      login,
      register,
      logout,
      startNewGame,
      resetGame,
      dismissVictory,
      buy,
      sell,
      waitDay,
      travel,
      travelUpgrade,
      resolveCombat,
      repairHull,
    ],
  )

  return <GameContext.Provider value={value}>{children}</GameContext.Provider>
}

// eslint-disable-next-line react-refresh/only-export-components
export function useGame(): GameContextValue {
  const context = useContext(GameContext)
  if (context === undefined) {
    throw new Error('useGame must be used within a GameProvider')
  }
  return context
}