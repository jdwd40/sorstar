import { trendSummary } from '../../services/priceHistoryService'

/** The daily prices as a line, with the same thing said in words. */
export default function PriceTrend({ name, series, id }: { name: string; series: number[]; id: string }) {
  const low = Math.min(...series)
  const span = Math.max(...series) - low
  const points = series.map((price, i) => {
    const x = series.length > 1 ? 4 + (i / (series.length - 1)) * 192 : 100
    const y = span > 0 ? 44 - ((price - low) / span) * 40 : 24
    return [x, y] as const
  })
  return (
    <div id={id} className="rounded-lg border border-slate-700/60 bg-slate-950/70 p-2">
      <svg viewBox="0 0 200 48" className="h-12 w-full max-w-md text-cyan-300" aria-hidden="true">
        {points.length > 1 && (
          <polyline
            points={points.map((p) => p.join(',')).join(' ')}
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            vectorEffect="non-scaling-stroke"
          />
        )}
        {points.map(([x, y], i) => (
          <circle key={i} cx={x} cy={y} r="2.5" fill="currentColor" />
        ))}
      </svg>
      <p className="text-xs text-slate-300">
        <span className="sr-only">{name}: </span>
        {trendSummary(series)}
      </p>
    </div>
  )
}
