import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import type { CommodityId, FuelStop, GameState, ShipUpgradeType } from '../types/game'
import type { Contact, FlightInput, FlightReadout, Neighbours } from '../flight'
import { GameSession, HEARTBEAT_MS, fuelWords, jumpLogLine, type ActionResult } from '../services/gameSession'
import { createGameStore, type AuthUser, type SessionLostReason } from '../services/gameStore'
import { buyCommodity, cargoBasisAt, sellCommodity, waitDay as waitDayService } from '../services/marketService'
import { travel as travelService, resolveEncounter as resolveEncounterService, type TravelResult } from '../services/travelService'
import { crossGate as crossGateService } from '../services/gateService'
import { describeEncounter } from '../services/encounterService'
import { rulesNow } from '../utils/expansion'
import { buyPolicy, cancelPolicy, type Quote } from '../services/insuranceService'
import type { FuelChoice } from '../services/fuelService'
import type { RescueOffer } from '../services/fuelRescueService'
import { exchangeRig, type RigOffer } from '../services/shipyardService'
import { confirmOutfit, type OutfitOffer } from '../services/outfittingService'
import { buyStep, buyUpgrade, describeUpgrade } from '../services/playerService'
import { createNewGame } from '../services/gameService'
import {
  acceptContract as acceptContractService,
  deliverContract as deliverContractService,
  describeAcceptance,
  describeContract,
} from '../services/contractService'
import { COMMODITY_MAP, PLANET_MAP } from '../data/gameData'

export type { ActionResult }

interface GameContextValue {
  game: GameState | null
  ready: boolean
  loadError: boolean
  persistError: boolean
  pilotLost: SessionLostReason | null
  dismissPilotLost: () => void
  retryLoad: () => void
  /** Backs up a stored save that cannot be read, and saves the game in hand in its place. */
  keepGame: () => void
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
  resolveEncounter: (choiceId: string) => ActionResult
  /** Pays a hypergate toll and crosses. `quoteId` is the one the button was drawn with. */
  crossGate: (destId: string, quoteId: string) => ActionResult
  travelUpgrade: (type: ShipUpgradeType, toStep?: number) => ActionResult
  /** Fits or removes what the player was shown. See `outfittingService`. */
  outfit: (offer: OutfitOffer) => ActionResult
  /** Buys the insurance quote the player confirmed, or stops it renewing. */
  buyInsurance: (confirmed: Quote) => ActionResult
  cancelInsurance: () => ActionResult
  /** Runs one confirmed way of paying what is owed. See `hardshipService`. */
  applyRemedy: (change: (state: GameState) => { state: GameState; error?: string }, done: string) => ActionResult
  /** Trades the ship in on the one the player was shown. See `shipyardService`. */
  tradeShip: (offer: RigOffer) => ActionResult
  acceptContract: (contractId: string) => ActionResult
  deliverContract: (contractId: string) => ActionResult
  /**
   * Highway flights. `game.journey` is the flight as last saved, which is enough
   * to say that there is one and where it is going; a view that draws it calls
   * `tickJourney` every frame and reads the answer. The flight goes on without
   * a view, and across pages.
   */
  bookJourney: (destId: string, fuel?: FuelChoice) => ActionResult
  tickJourney: (input?: FlightInput, neighbours?: Neighbours) => FlightReadout | null
  /** The same for the expansion's rules, in whole steps: calls `step`, which calls `tickJourney`. */
  driveJourney: (step: (ms: number) => void) => void
  /** The ship and something else have touched. */
  crashJourney: (contact: Contact) => void
  /** Goes straight to the port a damaged ship is being towed to. */
  skipRecovery: () => ActionResult
  /** Takes one of the ways on for a ship out of fuel, or adds a fuel stop to the plan, as shown. */
  takeRescue: (offer: RescueOffer) => ActionResult
  approveFuelStop: (stop: FuelStop) => ActionResult
  setJourneyPaused: (paused: boolean) => ActionResult
  setManualControl: (manual: boolean) => ActionResult
  releaseStop: (stopId: string) => ActionResult
  /** Asks for, gives up and leaves a service stop on the highway. */
  requestStation: (exitId: string) => ActionResult
  cancelStation: () => ActionResult
  leaveStation: () => ActionResult
  /** Pays for the offer shown at a berth's counter. `offerId` is the one the button was drawn with. */
  buyFuel: (stopId: string, offerId: string) => ActionResult
  repairEngine: (stopId: string, offerId: string) => ActionResult
  buyOffer: (stopId: string, offerId: string) => ActionResult
  /** Takes or turns down a radio call. A call left alone needs neither. */
  answerCall: (callId: string, accept: boolean) => ActionResult
  /** Notes a port to look at later, or clears the note. */
  markPlanet: (planetId: string | null) => ActionResult
  /** A flight that has docked and not yet been reported, including one that did so while away. */
  journeyArrival: TravelResult | null
  dismissJourneyArrival: () => void
}

const GameContext = createContext<GameContextValue | undefined>(undefined)

function logProfit(profit: number): string {
  const p = Math.round(profit)
  return p >= 0 ? ` (+${p} cr profit)` : ` (${p} cr)`
}

/** " at Korbant Reach" for a state's current planet, or nothing if unknown. */
function atPlanet(state: GameState): string {
  const planet = PLANET_MAP[state.planetId]
  return planet ? ` at ${planet.name}` : ''
}

export function GameProvider({ children }: { children: ReactNode }) {
  const [game, setGame] = useState<GameState | null>(null)
  const [ready, setReady] = useState(false)
  const [loadError, setLoadError] = useState(false)
  const [persistError, setPersistError] = useState(false)
  const [authBusy, setAuthBusy] = useState(false)
  const [pilotLost, setPilotLost] = useState<SessionLostReason | null>(null)
  const [journeyArrival, setJourneyArrival] = useState<TravelResult | null>(null)
  const [store] = useState(createGameStore)
  const [session] = useState(
    () =>
      new GameSession(store, {
        onGame: setGame,
        onLoad: (ok) => {
          setLoadError(!ok)
          setReady(true)
        },
        onPersistError: setPersistError,
        onArrival: setJourneyArrival,
      }),
  )
  const [authUser, setAuthUser] = useState<AuthUser | null>(store.auth?.user ?? null)

  useEffect(() => {
    store.onPilotLost = (reason) => setPilotLost(reason)
    // Another tab / device wrote the same save: reload so we track it instead of
    // silently last-write-wins over that progress.
    store.onExternalChange = () => void session.load()
    void session.load()
    return () => {
      store.onPilotLost = undefined
      store.onExternalChange = undefined
      session.abandonLoad()
    }
  }, [session, store])

  // A flight goes on whichever page is showing. While the tab is in view the
  // heartbeat keeps it moving; looking away saves it on autopilot, and coming
  // back catches it up.
  const flying = game?.journey != null
  useEffect(() => {
    if (!flying) return
    const visible = () => document.visibilityState === 'visible'
    const leave = () => session.handOver()
    const back = () => {
      if (visible()) session.beat()
    }
    const change = () => (visible() ? back() : leave())
    const timer = window.setInterval(back, HEARTBEAT_MS)
    document.addEventListener('visibilitychange', change)
    window.addEventListener('blur', leave)
    window.addEventListener('focus', back)
    window.addEventListener('pagehide', leave)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', change)
      window.removeEventListener('blur', leave)
      window.removeEventListener('focus', back)
      window.removeEventListener('pagehide', leave)
    }
  }, [flying, session])

  const retryLoad = useCallback(() => void session.load(), [session])
  const keepGame = useCallback(() => {
    if (session.game) session.replace(session.game)
  }, [session])
  const startNewGame = useCallback(() => {
    setJourneyArrival(null)
    session.replace(createNewGame())
  }, [session])
  const resetGame = useCallback(() => {
    setJourneyArrival(null)
    session.replace(null)
  }, [session])

  const login = useCallback(
    async (email: string, password: string): Promise<string | null> => {
      if (!store.auth) return 'Accounts are only available with a PocketBase backend.'
      setAuthBusy(true)
      try {
        const err = await store.auth.login(email, password)
        if (err) return err
        setAuthUser(store.auth.user)
        await session.load()
        return null
      } finally {
        setAuthBusy(false)
      }
    },
    [session, store.auth],
  )

  const register = useCallback(
    async (email: string, password: string, name?: string): Promise<string | null> => {
      if (!store.auth) return 'Accounts are only available with a PocketBase backend.'
      setAuthBusy(true)
      try {
        const err = await store.auth.register(email, password, name)
        if (err) return err
        setAuthUser(store.auth.user)
        if (session.game) {
          // Push the current save onto the new account so registration never
          // leaves the account without the browser's game (adoption inside the
          // store is only a fallback for the case where nothing is loaded yet).
          session.resave()
        } else {
          // No in-memory game: pull whatever the account holds (maybe nothing).
          await session.load()
        }
        return null
      } finally {
        setAuthBusy(false)
      }
    },
    [session, store.auth],
  )

  const logout = useCallback(async () => {
    if (!store.auth) return
    setAuthBusy(true)
    try {
      await store.auth.logout()
      setAuthUser(null)
      // Switching identities means the in-memory game belongs to the previous
      // account, so reload from the (fresh) anonymous identity.
      await session.load()
    } finally {
      setAuthBusy(false)
    }
  }, [session, store.auth])

  const dismissVictory = useCallback(() => {
    const current = session.game
    if (current) session.commit({ ...current, stats: { ...current.stats, victorySeen: true } })
  }, [session])

  const buy = useCallback(
    (commodityId: CommodityId, qty: number): ActionResult =>
      session.act(
        (state) => buyCommodity(state, commodityId, qty),
        (before, after) => ({
          icon: '🛒',
          // Sum from the credits that moved: buying shifts the market, so the
          // pre-trade listed price is not what was paid.
          text: `Bought ${qty}× ${COMMODITY_MAP[commodityId].name} for ${
            before.credits - after.credits
          } cr${atPlanet(after)}.`,
        }),
        () => ({ message: 'Purchase complete.' }),
      ),
    [session],
  )

  const sell = useCallback(
    (commodityId: CommodityId, qty: number): ActionResult =>
      session.act(
        (state) => sellCommodity(state, commodityId, qty),
        (before, after, { repaid = 0 }) => {
          // Read through the same basis helper the sale used, so the profit the
          // log reports is the profit the sale booked. Not `before.markets[...]`
          // inline: that was a third copy of the fallback, and it indexed
          // markets without a guard.
          const basis = cargoBasisAt(before, commodityId)
          const earned = after.credits - before.credits + repaid
          return {
            icon: '💰',
            text: `Sold ${qty}× ${COMMODITY_MAP[commodityId].name} for ${earned} cr${atPlanet(
              after,
            )}${logProfit(earned - basis * qty)}.`,
          }
        },
        (_after, { repaid = 0 }) => ({ message: repaid > 0 ? `Sale complete. ${repaid} cr of it went to what you owe.` : 'Sale complete.' }),
      ),
    [session],
  )

  const waitDay = useCallback(
    (): ActionResult =>
      session.act(
        waitDayService,
        (_before, after, r) => ({
          icon: '🌓',
          text: `A day passes${atPlanet(after)}. Markets re-open.${
            r.charged > 0 ? ` Upkeep: -${r.charged} cr.` : ' Upkeep unpaid.'
          }`,
        }),
        (after) => ({ message: `Day ${after.day} begins.` }),
      ),
    [session],
  )

  const travel = useCallback(
    (destId: string): ActionResult =>
      session.act(
        (state) => travelService(state, destId),
        (_before, _after, r) =>
          r.encounter
            ? {
                // Interrupted: the ship has left, but the flight is not over, so
                // this says where it was headed rather than where it got to.
                icon: '🚀',
                text: `Left ${r.fromName} for ${r.toName} (${r.distanceLy} ly, ${fuelWords(r)}).`,
              }
            : jumpLogLine(r),
        (_after, r) =>
          r.encounter
            ? { message: `Something is out there on the way to ${r.toName}.` }
            : { message: `Arrived at ${r.toName}.`, info: r },
      ),
    [session],
  )

  const crossGate = useCallback(
    (destId: string, quoteId: string): ActionResult =>
      session.act(
        (state) => crossGateService(state, destId, quoteId),
        (_before, _after, r) => ({
          icon: '🌀',
          text: `Took the hypergate from ${r.fromName} to ${r.toName} (${r.toll} cr toll, 1 day).`,
        }),
        (_after, r) => ({ message: `Arrived at ${r.toName}.`, info: r }),
      ),
    [session],
  )

  const resolveEncounter = useCallback(
    (choiceId: string): ActionResult =>
      session.act(
        (state) => resolveEncounterService(state, choiceId),
        (before, _after, r) => {
          // The encounter is read off the state *before* the choice: resolving it
          // spends the record, so afterwards there is nothing left to describe.
          const pending = before.pendingEncounter
          const { title, icon } = pending
            ? describeEncounter(pending)
            : { title: 'Encounter', icon: '⚠️' }
          const delay = r.result?.daysDelta ?? 0
          const days = r.travel?.days ?? 0
          return [
            {
              icon,
              // One line for the whole thing, whichever way it went: what it
              // was, what the player did, and what came of it.
              text: `${title} — ${r.log ?? 'handled'}. ${r.result?.message ?? ''}`.trim(),
            },
            {
              icon: '🚀',
              text: `Arrived at ${r.travel?.toName} after ${days} day${
                days === 1 ? '' : 's'
              }${delay > 0 ? ` (${delay} lost to the encounter)` : ''}.`,
            },
          ]
        },
        (_after, r) => ({ message: r.result?.message ?? 'Encounter resolved.', info: r.travel }),
        // The one action allowed while a journey is interrupted.
        true,
      ),
    [session],
  )

  const travelUpgrade = useCallback(
    (type: ShipUpgradeType, toStep?: number): ActionResult =>
      session.act(
        (state) =>
          toStep === undefined || type === 'nav' ? buyUpgrade(state, type) : buyStep(state, type, toStep),
        (_before, _after, r) => ({ icon: '🧰', text: describeUpgrade(r) }),
        (_after, r) => ({ message: describeUpgrade(r) }),
      ),
    [session],
  )

  const outfit = useCallback(
    (offer: OutfitOffer): ActionResult =>
      session.act((state) => confirmOutfit(state, offer, rulesNow), () => [], () => ({ message: offer.title })),
      [session],
  )

  // The service writes its own log lines.
  const buyInsurance = useCallback(
    (confirmed: Quote): ActionResult =>
      session.act((state) => buyPolicy(state, confirmed, rulesNow), () => [], () => ({ message: 'Policy bought.' })),
    [session],
  )
  const cancelInsurance = useCallback(
    (): ActionResult => session.act(cancelPolicy, () => [], () => ({ message: 'Renewal cancelled.' })),
    [session],
  )

  const applyRemedy = useCallback(
    (change: (state: GameState) => { state: GameState; error?: string }, done: string): ActionResult =>
      session.act(change, () => [], () => ({ message: done })),
    [session],
  )

  const tradeShip = useCallback(
    (offer: RigOffer): ActionResult =>
      session.act((state) => exchangeRig(state, offer, rulesNow), () => [], () => ({ message: `${offer.name} hitched up.` })),
    [session],
  )

  const acceptContract = useCallback(
    (contractId: string): ActionResult =>
      session.act(
        (state) => acceptContractService(state, contractId),
        (_before, after) => {
          // Read from after: a long-haul job is not on the books until taken.
          const contract = after.contracts.find((c) => c.id === contractId)
          if (!contract) return { icon: '📜', text: 'Accepted a contract.' }
          return {
            icon: '📜',
            text: `Accepted ${describeContract(contract).title}: ${describeAcceptance(contract)}.`,
          }
        },
        (_after, r) => {
          // The accepted contract is still on the book, so the summary reads off
          // the result rather than being threaded through the call.
          const taken = r.state.contracts.find((c) => c.id === contractId)
          return {
            message: taken ? `On the books: ${describeAcceptance(taken)}` : 'Contract accepted.',
          }
        },
      ),
    [session],
  )

  const deliverContract = useCallback(
    (contractId: string): ActionResult =>
      session.act(
        (state) => deliverContractService(state, contractId),
        (before) => {
          const contract = before.contracts.find((c) => c.id === contractId)
          const title = contract ? describeContract(contract).title : 'Contract'
          return {
            icon: '✅',
            // Read the fee off the contract rather than off the credits delta:
            // the two agree today, but the contract is the promise and the log
            // should report the promise being kept.
            text: contract
              ? `${title} delivered: ${describeAcceptance(contract)} (+${contract.reward} cr).`
              : 'Contract delivered.',
          }
        },
        (after) => ({
          message: `Delivered. ${after.stats.contractsCompleted} contract${
            after.stats.contractsCompleted === 1 ? '' : 's'
          } completed.`,
        }),
      ),
    [session],
  )

  const bookJourney = useCallback(
    (destId: string, fuel?: FuelChoice) => session.bookJourney(destId, rulesNow, fuel),
    [session],
  )
  const tickJourney = useCallback(
    (input?: FlightInput, neighbours?: Neighbours) => session.tick(input, neighbours),
    [session],
  )
  const driveJourney = useCallback((step: (ms: number) => void) => session.drive(step), [session])
  const crashJourney = useCallback((contact: Contact) => session.crash(contact), [session])
  const skipRecovery = useCallback(() => session.skipRecovery(), [session])
  const takeRescue = useCallback((offer: RescueOffer) => session.takeRescue(offer), [session])
  const approveFuelStop = useCallback((stop: FuelStop) => session.approveFuelStop(stop), [session])
  const setJourneyPaused = useCallback((paused: boolean) => session.setJourneyPaused(paused), [session])
  const setManualControl = useCallback((manual: boolean) => session.setManualControl(manual), [session])
  const releaseStop = useCallback((stopId: string) => session.releaseStop(stopId), [session])
  const requestStation = useCallback((exitId: string) => session.requestStation(exitId), [session])
  const cancelStation = useCallback(() => session.cancelStation(), [session])
  const leaveStation = useCallback(() => session.leaveStation(), [session])
  const buyFuel = useCallback((stopId: string, id: string) => session.buyFuel(stopId, id), [session])
  const repairEngine = useCallback((stopId: string, id: string) => session.repairEngine(stopId, id), [session])
  const buyOffer = useCallback((stopId: string, id: string) => session.buyOffer(stopId, id), [session])
  const answerCall = useCallback((id: string, accept: boolean) => session.answerCall(id, accept), [session])
  const markPlanet = useCallback((id: string | null) => session.markPlanet(id), [session])
  const dismissJourneyArrival = useCallback(() => setJourneyArrival(null), [])

  const dismissPilotLost = useCallback(() => setPilotLost(null), [])

  const value = useMemo<GameContextValue>(
    () => ({
      game,
      ready,
      loadError,
      persistError,
      pilotLost,
      dismissPilotLost,
      retryLoad,
      keepGame,
      authUser,
      authAvailable: store.auth !== null,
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
      resolveEncounter,
      crossGate,
      travelUpgrade,
      outfit,
      buyInsurance,
      cancelInsurance,
      applyRemedy,
      tradeShip,
      acceptContract,
      deliverContract,
      bookJourney,
      tickJourney,
      driveJourney,
      crashJourney,
      skipRecovery,
      takeRescue,
      approveFuelStop,
      setJourneyPaused,
      setManualControl,
      releaseStop,
      requestStation,
      cancelStation,
      leaveStation,
      buyFuel,
      repairEngine,
      buyOffer,
      answerCall,
      markPlanet,
      journeyArrival,
      dismissJourneyArrival,
    }),
    [
      game,
      ready,
      loadError,
      persistError,
      pilotLost,
      dismissPilotLost,
      retryLoad,
      keepGame,
      authUser,
      store.auth,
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
      resolveEncounter,
      crossGate,
      travelUpgrade,
      outfit,
      buyInsurance,
      cancelInsurance,
      applyRemedy,
      tradeShip,
      acceptContract,
      deliverContract,
      bookJourney,
      tickJourney,
      driveJourney,
      crashJourney,
      skipRecovery,
      takeRescue,
      approveFuelStop,
      setJourneyPaused,
      setManualControl,
      releaseStop,
      requestStation,
      cancelStation,
      leaveStation,
      buyFuel,
      repairEngine,
      buyOffer,
      answerCall,
      markPlanet,
      journeyArrival,
      dismissJourneyArrival,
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