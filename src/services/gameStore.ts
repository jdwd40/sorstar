import type { CommodityId, GameState, Ship } from '../types/game'
import { COMMODITIES, SAVE_KEY } from '../data/gameData'
import { migrate } from './migrate'
import { PocketBaseGameStore } from './pocketBaseStore'
import { SaveConflictError, UnreadableSaveError } from './saveConflict'

const LEGACY_SAVE_KEY = 'sorstar.save.v1'
/** Copies of saves that could not be read, each with the time it was set aside. */
export const UNREADABLE_SAVE_PREFIX = 'sorstar.save.unreadable.'

const isFiniteNumber = (n: unknown): n is number =>
  typeof n === 'number' && Number.isFinite(n)

function isValidCargo(cargo: unknown): cargo is GameState['cargo'] {
  if (!cargo || typeof cargo !== 'object') return false
  const c = cargo as Record<CommodityId, unknown>
  return COMMODITIES.every(({ id }) => isFiniteNumber(c[id]))
}

function isValidShip(ship: unknown): ship is Ship {
  if (!ship || typeof ship !== 'object') return false
  const s = ship as Record<string, unknown>
  return (
    isFiniteNumber(s.cargoLevel) &&
    isFiniteNumber(s.engineLevel) &&
    isFiniteNumber(s.navLevel)
  )
}

function isValidState(raw: unknown): raw is GameState {
  if (!raw || typeof raw !== 'object') return false
  const s = raw as GameState
  return (
    isFiniteNumber(s.version) &&
    isFiniteNumber(s.day) &&
    isFiniteNumber(s.credits) &&
    typeof s.planetId === 'string' &&
    isValidShip(s.ship) &&
    isValidCargo(s.cargo) &&
    !!s.markets && typeof s.markets === 'object' &&
    !!s.stats && typeof s.stats === 'object'
  )
}

export interface AuthUser {
  id: string
  email: string
  name: string
}

/**
 * Optional account layer on top of a GameStore. Null on stores that have no
 * server-side identity (e.g. localStorage-only mode).
 */
export interface AuthStore {
  /** The registered account currently signed in, or null when playing anonymously. */
  readonly user: AuthUser | null
  /**
   * Creates an account, signs into it and adopts the current anonymous/browser
   * save if the new account has none. Resolves with an error message on failure.
   */
  register(email: string, password: string, name?: string): Promise<string | null>
  /**
   * Signs into an existing account, adopting the current anonymous/browser save
   * if the account has none. Resolves with an error message on failure.
   */
  login(email: string, password: string): Promise<string | null>
  /** Signs out, returning the store to anonymous mode. */
  logout(): Promise<void>
}

/**
 * Which identity could not be restored on session recovery.
 *
 * - `pilot`: the anonymous pilot is gone; its saved game is unreachable.
 * - `account`: a registered account's session could not be resumed. The
 *   account itself is untouched - only the browser's session was - so the
 *   player can get back to it by signing in again.
 */
export type SessionLostReason = 'pilot' | 'account'

export interface GameStore {
  /** Null if there is no save. Rejects if there is one and it cannot be read. */
  load(): Promise<GameState | null>
  /**
   * Rejects with a `SaveConflictError`, writing nothing, if the stored save has
   * been changed by someone else since this store last read or wrote it.
   */
  save(state: GameState): Promise<void>
  /**
   * The same question asked up front, on stores that can answer it without
   * waiting: whether acting now would be acting on an out-of-date copy.
   */
  changedElsewhere?(): boolean
  /**
   * Copies a save that could not be read somewhere safe, so that it may be
   * replaced. Until then `save` and `clear` refuse to touch it. Only for when
   * the player has said to replace it. Synchronous, so nothing can be written
   * in between; throws, leaving the save alone, if the copy cannot be made.
   */
  setAside?(): void
  /**
   * Wipes the current save - the local backup and, when signed in, the remote
   * record - but leaves the account and pilot identity intact. It does NOT log
   * out; use `auth.logout()` for that.
   */
  clear(): Promise<void>
  /**
   * Fired when the active identity is unrecoverable and a fresh anonymous
   * pilot has been minted in its place, so the game stays playable. The reason
   * tells the UI whether this is unrecoverable progress loss (`pilot`) or a
   * recoverable sign-in problem (`account`).
   */
  onPilotLost?: (reason: SessionLostReason) => void
  /**
   * Fired when the underlying save changed outside this store instance (e.g.
   * another tab wrote the same local save / account). Consumers can reload.
   */
  onExternalChange?: () => void
  readonly auth: AuthStore | null
}

export class LocalStorageGameStore implements GameStore {
  onExternalChange?: () => void
  /**
   * The stored text as this tab last read or wrote it; undefined before either.
   * Compared as text, so a write by any build counts, whatever it knew to stamp.
   */
  private lastSeen: string | null | undefined
  /** A save that would not load, by where it was found. */
  private unreadable: { key: string; text: string } | null = null

  constructor(private readonly key: string = SAVE_KEY) {
    if (typeof window !== 'undefined') {
      // Cross-tab sync: another tab writing or clearing the same save (or
      // clearing all storage) should be picked up instead of silently losing
      // the last-write-wins race.
      window.addEventListener('storage', (e) => {
        if (e.key === this.key || e.key === null) this.onExternalChange?.()
      })
    }
  }

  readonly auth = null

  async load(): Promise<GameState | null> {
    let key = this.key
    let raw: string | null
    this.unreadable = null
    try {
      raw = window.localStorage.getItem(key)
      this.lastSeen = raw
      if (!raw) {
        key = LEGACY_SAVE_KEY
        raw = window.localStorage.getItem(key)
      }
    } catch (err) {
      // Blocked storage holds nothing to protect. The first save will say so.
      console.error('[sorstar] Browser storage is unavailable:', err)
      return null
    }
    if (!raw) return null
    try {
      const parsed = JSON.parse(raw) as unknown
      if (!isValidState(parsed)) throw new Error('Invalid or corrupt save.')
      const migrated = migrate(parsed)
      // Written back only when it has moved: to a new version, or from the legacy
      // key. Not whenever the text differs. A tab still open on an older build
      // rewrites every save it is told about in its own field order, and if this
      // one answered in kind the two would never stop.
      if (raw !== this.lastSeen || parsed.version !== migrated.version) {
        await this.save(migrated).catch(() => undefined)
      }
      return migrated
    } catch (err) {
      console.error('[sorstar] Failed to read save:', err)
      this.unreadable = { key, text: raw }
      throw new UnreadableSaveError()
    }
  }

  /** Whether an unreadable save is still there. Asked of the text, so a repair or removal elsewhere counts. */
  private holdsUnreadable(): boolean {
    const found = this.unreadable
    return found !== null && window.localStorage.getItem(found.key) === found.text
  }

  setAside(): void {
    if (this.unreadable && this.holdsUnreadable()) {
      window.localStorage.setItem(`${UNREADABLE_SAVE_PREFIX}${Date.now()}`, this.unreadable.text)
    }
    this.unreadable = null
  }

  changedElsewhere(): boolean {
    try {
      const current = window.localStorage.getItem(this.key)
      // A save that has gone altogether is not someone else's progress. Writing
      // over the gap keeps the game in hand rather than losing it as well.
      return current !== null && this.lastSeen !== undefined && current !== this.lastSeen
    } catch {
      return false
    }
  }

  async save(state: GameState): Promise<void> {
    // Before the conflict check: a conflict is answered by loading again, and
    // loading this again would only fail again.
    if (this.holdsUnreadable()) throw new UnreadableSaveError()
    if (this.changedElsewhere()) throw new SaveConflictError()
    // Full or blocked storage throws here, and the player is told.
    const text = JSON.stringify(state)
    window.localStorage.setItem(this.key, text)
    this.lastSeen = text
    // The legacy key has served its migration purpose; drop it so a later
    // clear()/reset cannot resurrect the old copy through the fallback.
    window.localStorage.removeItem(LEGACY_SAVE_KEY)
  }

  async clear(): Promise<void> {
    if (this.holdsUnreadable()) throw new UnreadableSaveError()
    window.localStorage.removeItem(this.key)
    this.lastSeen = null
    window.localStorage.removeItem(LEGACY_SAVE_KEY)
  }
}

export function createGameStore(): GameStore {
  const pbUrl = import.meta.env.VITE_PB_URL as string | undefined
  if (pbUrl) {
    return new PocketBaseGameStore(pbUrl)
  }
  return new LocalStorageGameStore()
}