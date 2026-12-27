import { eden } from './eden'
import { ironreach } from './ironreach'
import type { WorldLook } from './look'

const LOOKS: Readonly<Record<string, WorldLook>> = { eden, ironreach }

/** A world with no look of its own borrows Ironreach's. */
export const worldLook = (planetId: string): WorldLook => LOOKS[planetId] ?? ironreach
