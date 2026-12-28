import type { StationService } from '../../services/stationService'

const SHAPE: Record<StationService, { path: string; tone: string }> = {
  fuel: { path: 'M4 21V4h9v17M3 21h11M6.5 7.5h4M13 11h3v6a1.8 1.8 0 0 0 3.6 0V9L17 6.5', tone: 'bg-emerald-500/20 text-emerald-200' },
  garage: { path: 'M14.5 6.5a4 4 0 0 0-5.3 5L4 16.700v3.300h3.300l5.200-5.200a4 4 0 0 0 5-5.300L15 12l-3-3z', tone: 'bg-orange-500/20 text-orange-200' },
  shop: { path: 'M4 10v10h16V10M3 10l2-6h14l2 6zM10 20v-6h4v6', tone: 'bg-fuchsia-500/20 text-fuchsia-200' },
  freight: { path: 'M4 8l8-4 8 4v8l-8 4-8-4zM4 8l8 4 8-4M12 12v8', tone: 'bg-sky-500/20 text-sky-200' },
}

/** The mark of a counter, in the colour its building has in the yard. */
export default function CounterIcon({ service }: { service: StationService }) {
  const { path, tone } = SHAPE[service]
  return (
    <span aria-hidden="true" className={`inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md ${tone}`}>
      <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d={path} />
      </svg>
    </span>
  )
}
