/**
 * Checks the highway switch: on by default, and off for a browser that asked.
 * Run as part of `npm run verify`.
 */
import { readSwitch } from '../src/components/flight/pilot'

export function verifySwitch(check: (ok: boolean, label: string) => void): void {
  const had = Object.getOwnPropertyDescriptor(globalThis, 'window')
  const open = (search: string, saved: Map<string, string> | null) => {
    const localStorage = {
      getItem: (key: string) => {
        if (!saved) throw new Error('blocked')
        return saved.get(key) ?? null
      },
      setItem: (key: string, value: string) => {
        if (!saved) throw new Error('blocked')
        saved.set(key, value)
      },
    }
    Object.defineProperty(globalThis, 'window', { configurable: true, value: { location: { search }, localStorage } })
    return readSwitch()
  }
  try {
    const browser = new Map<string, string>()
    check(open('', browser), 'switch: the highway is on in a browser that has chosen nothing')
    check(!open('?highway=off', browser) && !open('', browser), 'switch: ?highway=off switches it off, and it stays off')
    check(open('?highway=on', browser) && open('', browser), 'switch: ?highway=on switches it back on')
    check(open('', null) && !open('?highway=off', null), 'switch: with storage blocked it is on, and ?highway=off still wins')
  } finally {
    if (had) Object.defineProperty(globalThis, 'window', had)
    else Reflect.deleteProperty(globalThis, 'window')
  }
}
