export function fmt(n: number): string {
  return n.toLocaleString()
}

export function fmtMoney(n: number): string {
  return `${fmt(Math.round(n))} cr`
}

export function fmtPct(n: number): string {
  return `${Math.round(n * 100)}%`
}

/** Minutes and seconds left, "1:30". Rounded up, so 0:00 means it is over. */
export function fmtClock(ms: number): string {
  const seconds = Math.ceil(Math.max(0, ms) / 1000)
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}
