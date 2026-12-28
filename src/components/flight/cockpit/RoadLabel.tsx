import { highwayFor } from '../../../flight'

/**
 * The road's shield and name. The same for both directions; the destination is
 * the caller's to show beside it.
 */
export default function RoadLabel({ fromId, toId }: { fromId: string; toId: string }) {
  const { code, name } = highwayFor(fromId, toId)
  return (
    <span className="flex min-w-0 items-center gap-1.5">
      <span className="num shrink-0 rounded border border-cyan-300/60 bg-cyan-950 px-1.5 text-xs font-bold leading-5 text-cyan-100">
        {code}
      </span>
      <span className="min-w-0 text-sm font-semibold leading-tight text-cyan-100">{name}</span>
    </span>
  )
}
