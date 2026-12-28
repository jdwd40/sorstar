import { useSyncExternalStore } from 'react'

/** Wide and too short for the full desk: a phone on its side, or a laptop zoomed well in. The cab's CSS asks the same. */
const SHORT = '(max-height: 31.25em) and (min-width: 35em)'

const listen = (changed: () => void) => {
  const query = window.matchMedia(SHORT)
  query.addEventListener('change', changed)
  return () => query.removeEventListener('change', changed)
}

export const useShortScreen = (): boolean => useSyncExternalStore(listen, () => window.matchMedia(SHORT).matches)
