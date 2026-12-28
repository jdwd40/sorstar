/** Crates going aboard or ashore after a trade. Decoration only: the receipt says it. */
export default function CargoMove({ move }: { move?: { n: number; kind: 'buy' | 'sell'; qty: number } }) {
  if (!move) return null
  return (
    <span
      key={move.n}
      className={`${move.kind === 'buy' ? 'crate-load text-cyan-200' : 'crate-unload text-emerald-200'} num pointer-events-none absolute left-0 top-0 z-20 whitespace-nowrap rounded bg-slate-950/90 px-1 text-[11px] font-bold`}
      aria-hidden="true"
    >
      ▣ {move.kind === 'buy' ? `+${move.qty} loading` : `−${move.qty} unloading`}
    </span>
  )
}
