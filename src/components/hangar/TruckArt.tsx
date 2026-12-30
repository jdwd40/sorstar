import { CRATE_TONE, DECK, KEEL, barrels, rigOf, type Bay, type Box, type ShipLook } from './hulls'

/** The most of each good first: what a small picture of a box shows of its load, one band for each row of crates. */
function rows(bays: readonly Bay[], box: number, axis: 0 | 1 | 2): { at: number; size: number; tone: string | null }[] {
  const found = new Map<number, Bay[]>()
  for (const bay of bays) {
    if (bay.box !== box) continue
    const key = Math.round(bay.at[axis] * 100)
    found.set(key, [...(found.get(key) ?? []), bay])
  }
  return [...found.values()].map((row) => {
    // What is on top is what is seen from above.
    const seen = [...row].sort((a, b) => b.at[1] - a.at[1]).find(({ holds }) => holds)
    return { at: row[0].at[axis], size: row[0].size[axis], tone: seen ? CRATE_TONE[seen.holds!] : null }
  })
}

/** How big the truck is drawn on the Simple view: pixels per metre, a little over the road's own scale so that it can be found. */
export const TOP_SCALE = 1.7

/** The truck from above, driving to the right, with its load on its back. */
export function TruckTop({ look, load }: { look: ShipLook; load: readonly Bay[] }) {
  const { front, length, cab, boxes } = rigOf(look)
  const w = cab.width
  const box = ({ at: [, , z], size: [wide, , long] }: Box, i: number) => (
    <g key={i}>
      <rect x={z - long / 2 - 2} y="-0.5" width="3" height="1" fill="#94a3b8" />
      <rect x={z - long / 2} y={-wide / 2} width={long} height={wide} rx="0.4" fill="#334155" stroke="#e2e8f0" strokeWidth="0.6" />
      {rows(load, i, 2).map(({ at, size, tone }) => tone && <rect key={at} x={at - size / 2 + 0.1} y={0.7 - wide / 2} width={size - 0.2} height={wide - 1.4} fill={tone} />)}
    </g>
  )
  return (
    <svg
      viewBox={`${front - 1} -8 ${length + 2} 16`}
      width={(length + 2) * TOP_SCALE}
      height={16 * TOP_SCALE}
      className="block -scale-x-100 drop-shadow-[0_0_6px_rgba(165,180,252,0.9)]"
    >
      {boxes.map(box)}
      {barrels(look).map(({ at: [x, , z], radius, length: long }, i) => (
        <g key={i}>
          <rect x={z - long / 2} y={x - radius} width={long} height={radius * 2} rx="0.6" fill="#e2e8f0" />
          <rect x={z + long / 2} y={x - radius * 0.8} width="1" height={radius * 1.6} fill="#67e8f9" />
        </g>
      ))}
      <path d={`M${front + cab.length} ${-w / 2}H${front + 1.6}L${front} ${-w / 3}V${w / 3}L${front + 1.6} ${w / 2}H${front + cab.length}z`} fill={cab.tone} stroke="#f8fafc" strokeWidth="0.4" />
      <rect x={front + cab.length * 0.3} y={0.6 - w / 2} width="1.6" height={w - 1.2} rx="0.3" fill="#a5f3fc" />
    </svg>
  )
}

/** The truck from behind, going away. */
export function TruckBack({ look, load, className }: { look: ShipLook; load: readonly Bay[]; className?: string }) {
  const { cab, boxes } = rigOf(look)
  const last = boxes.length - 1
  const [wide, high] = boxes[last].size
  const top = Math.max(cab.roof[1], DECK + high)
  return (
    <svg viewBox={`-7.5 ${-top - 0.6} 15 ${top - KEEL + 1.4}`} className={className} aria-hidden="true">
      <g transform="scale(1 -1)">
        <rect x={-cab.width / 2} y={KEEL + 0.5} width={cab.width} height={cab.roof[1] - KEEL - 0.5} rx="0.6" fill={cab.tone} />
        {barrels(look).map(({ at: [x, y], radius }, i) => (
          <g key={i}>
            <circle cx={x} cy={y} r={radius} fill="#cbd5e1" />
            <circle cx={x} cy={y} r={radius * 0.76} fill="#67e8f9" />
          </g>
        ))}
        <rect x={-wide / 2} y={DECK} width={wide} height={high} fill="#1e293b" stroke="#e2e8f0" strokeWidth="0.35" />
        {load
          .filter((bay) => bay.box === last && bay.holds)
          .map(({ at: [x, y], size: [w, h], holds }, i) => (
            <rect key={i} x={x - w * 0.45} y={y - h * 0.45} width={w * 0.9} height={h * 0.9} fill={CRATE_TONE[holds!]} />
          ))}
        <rect x={-wide / 2} y={DECK - 1} width={wide} height="1" fill={cab.tone} />
        {[-1, 1].map((side) => (
          <rect key={side} x={side * (wide / 2 - 0.8) - 0.6} y={DECK - 0.75} width="1.2" height="0.5" fill="#ef4444" />
        ))}
        <rect x={-wide / 2 + 0.8} y={KEEL} width={wide - 1.6} height="0.3" fill="#67e8f9" />
      </g>
    </svg>
  )
}

/** One cab, or one trailer behind nothing, from the side: for telling them apart in the shop. */
export function RigArt({ look, part, className }: { look: ShipLook; part: 'cab' | 'trailer'; className?: string }) {
  const { front, cab, boxes } = rigOf(look)
  // All drawn to one scale, so that a bigger one looks it.
  const [left, wide] = part === 'cab' ? [front - 1, 15] : [boxes[0].hitch - 0.6, 26]
  return (
    <svg viewBox={`${left} -7.2 ${wide} 11.6`} preserveAspectRatio="xMinYMax meet" className={className} aria-hidden="true">
      <g transform="scale(1 -1)">
        {part === 'cab'
          ? cab.slabs.map(({ points, tone }, i) => <polygon key={i} points={points.map(([z, y]) => `${front + z},${y}`).join(' ')} fill={tone} />)
          : boxes.map(({ at: [, y, z], size: [, high, long], hitch }) => {
              const start = z - long / 2
              const ribs = Math.max(1, Math.round(long / 5)) + look.cargoStage
              return (
                <g key={z}>
                  <rect x={hitch - 0.4} y={DECK - 0.65} width={start - hitch + 1} height="0.4" fill="#94a3b8" />
                  <rect x={start + 0.13} y={y - high / 2} width={long - 0.26} height={high} fill="#1e293b" stroke="#cbd5e1" strokeWidth="0.3" />
                  {Array.from({ length: ribs }, (_, n) => (
                    <rect key={n} x={start + (long * (n + 1)) / (ribs + 1) - 0.12} y={DECK} width="0.24" height={high} fill="#cbd5e1" />
                  ))}
                  <rect x={start} y={DECK - 0.8} width={long} height="0.8" fill={cab.tone} />
                  {[0.2, 0.82].map((at) => (
                    <rect key={at} x={start + long * at - long * 0.09} y={KEEL} width={long * 0.18} height="0.35" fill="#67e8f9" />
                  ))}
                </g>
              )
            })}
        {part === 'cab' && barrels(look).filter((_, i) => i % 2).map(({ at: [, y, z], radius, length }) => (
          <rect key={y} x={z - length / 2} y={y - radius} width={length} height={radius * 2} rx="0.3" fill="#e2e8f0" />
        ))}
      </g>
    </svg>
  )
}
