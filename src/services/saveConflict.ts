/**
 * Thrown by a store that refused to write, because the save it holds is not the
 * one this copy of the game was loaded from. The stored save is untouched, and
 * is the one to carry on from.
 */
export class SaveConflictError extends Error {
  constructor() {
    super('Save was changed in another window or device.')
    this.name = 'SaveConflictError'
  }
}

/** Which save this is, and how many times it has been written. */
export function saveStamp(game: unknown): string {
  const { createdAt, revision } = (game ?? {}) as { createdAt?: unknown; revision?: unknown }
  // A save from before v7 has no revision, and loads as revision 0.
  return `${String(createdAt)}/${typeof revision === 'number' ? revision : 0}`
}
