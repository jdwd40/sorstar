import { aurelia } from './aurelia'
import { eden } from './eden'
import { ironreach } from './ironreach'
import type { WorldLook } from './look'
import { nextera } from './nextera'
import { straton } from './straton'
import { telos } from './telos'

const LOOKS: Readonly<Record<string, WorldLook>> = { aurelia, eden, ironreach, nextera, straton, telos }

/** A world with no look of its own borrows Ironreach's. */
export const worldLook = (planetId: string): WorldLook => LOOKS[planetId] ?? ironreach
