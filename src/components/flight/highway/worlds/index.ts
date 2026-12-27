import { aurelia } from './aurelia'
import { drax } from './drax'
import { eden } from './eden'
import { ironreach } from './ironreach'
import { korbant } from './korbant'
import type { WorldLook } from './look'
import { nextera } from './nextera'
import { straton } from './straton'
import { telos } from './telos'
import { vorgon } from './vorgon'

const LOOKS: Readonly<Record<string, WorldLook>> = {
  aurelia,
  drax,
  eden,
  ironreach,
  korbant,
  nextera,
  straton,
  telos,
  vorgon,
}

export const worldsWithLooks = Object.keys(LOOKS)

/** A world with no look of its own borrows Ironreach's. */
export const worldLook = (planetId: string): WorldLook => LOOKS[planetId] ?? ironreach
