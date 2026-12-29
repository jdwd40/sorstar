import type { OrbitWorld } from '../world'

/**
 * The worlds that can be seen from orbit, by planet id. Each is fetched when
 * its picture is opened. Loaded with the page: nothing here may import three.js.
 */
export const ORBIT_WORLDS: Partial<Record<string, () => Promise<{ default: OrbitWorld }>>> = {
  aurelia: () => import('./aurelia'),
  drax: () => import('./drax'),
  eden: () => import('./eden'),
  ironreach: () => import('./ironreach'),
  korbant: () => import('./korbant'),
  straton: () => import('./straton'),
  telos: () => import('./telos'),
  nextera: () => import('./nextera'),
  vorgon: () => import('./vorgon'),
}
