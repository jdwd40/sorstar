import { drax } from './drax'
import { eden } from './eden'
import { ironreach } from './ironreach'
import { korbant } from './korbant'
import type { WorldLook } from './look'
import { vorgon } from './vorgon'

const LOOKS: Readonly<Record<string, WorldLook>> = { drax, eden, ironreach, korbant, vorgon }

/** A world with no look of its own borrows Ironreach's. */
export const worldLook = (planetId: string): WorldLook => LOOKS[planetId] ?? ironreach
