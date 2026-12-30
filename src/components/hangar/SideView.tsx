import type { PlanetStyle } from '../ui/planetStyle'
import { CRATE_TONE, DECK, KEEL, barrels, extras, rigOf, type Bay, type PartId, type ShipLook } from './hulls'

interface SideViewProps {
  look: ShipLook
  bays: readonly Bay[]
  picked: PartId | null
  onPick?: (part: PartId | null) => void
  cutaway: boolean
  style: PlanetStyle
  label: string
}

/** The bays nearest the eye, or whatever is behind an empty one. */
function facing(bays: readonly Bay[]): Bay[] {
  const seen = new Map<string, Bay>()
  for (const bay of bays) {
    const key = bay.at.slice(1).map((v) => v.toFixed(2)).join()
    const had = seen.get(key)
    if (!had || (bay.holds && (!had.holds || bay.at[0] > had.at[0]))) seen.set(key, bay)
  }
  return [...seen.values()]
}

/**
 * The truck drawn from the side, for when there is no 3D. Built from the same
 * measurements, so what is fitted and what is aboard match it.
 */
export default function SideView({ look, bays, picked, onPick, cutaway, style, label }: SideViewProps) {
  const { front, length, cab, boxes } = rigOf(look)
  const { nav: mount, reserve, shield } = extras(look)
  const part = (id: PartId) => ({
    onClick: onPick && (() => onPick(id)),
    className: onPick && 'cursor-pointer',
    stroke: picked === id ? '#fde047' : '#0f172a',
    strokeWidth: picked === id ? 0.25 : 0.08,
  })
  const half = Math.max(length / 2 + 1.5, 12)
  const [, navY, navZ] = mount
  const engines = barrels(look).filter((_, i) => i % 2 === 1)

  return (
    <svg viewBox={`${-half} -7.4 ${half * 2} 12.4`} className="absolute inset-0 h-full w-full" role="img" aria-label={label}>
      <rect x="-60" y="4.2" width="120" height="6" fill="#1e293b" />
      <rect x="-60" y="4.2" width="120" height="0.12" fill={style.rim} opacity="0.7" />
      <circle cx="7" cy="-3.4" r="5" fill={style.core} opacity="0.22" />
      {[-12, -4, 4, 12].map((x) => (
        <rect key={x} x={x - 0.9} y="-7.2" width="1.8" height="0.16" fill="#fef3c7" />
      ))}

      {/* Up is up: the truck's own figures have y the other way about. */}
      <g transform="scale(1 -1)">
        <g {...part('cargo')}>
          {boxes.map(({ at: [, y, z], size: [, h, d], hitch }, i) => {
            const start = z - d / 2
            const ribs = Math.max(1, Math.round(d / 5)) + look.cargoStage
            return (
              <g key={i}>
                <rect x={hitch - 0.6} y={DECK - 0.65} width={start - hitch + 1.2} height="0.4" fill="#64748b" />
                <rect x={start} y={DECK} width={d} height={h} fill="#0f172a" fillOpacity="0.75" />
                {facing(bays.filter((bay) => bay.box === i)).map(({ at: [, by, bz], size: [, bh, bd], holds }) => (
                  <rect
                    key={`${by} ${bz}`}
                    x={bz - bd * 0.45}
                    y={by - bh * 0.48}
                    width={bd * 0.9}
                    height={bh * 0.88}
                    fill={holds ? CRATE_TONE[holds] : '#1e293b'}
                    fillOpacity={holds ? 1 : 0.7}
                    stroke="none"
                  />
                ))}
                {Array.from({ length: ribs }, (_, n) => (
                  <rect key={n} x={start + (d * (n + 1)) / (ribs + 1) - 0.1} y={DECK} width="0.2" height={h} fill="#cbd5e1" stroke="none" />
                ))}
                <rect x={start + 0.12} y={y - h / 2} width={d - 0.24} height={h} fill="none" stroke={picked === 'cargo' ? '#fde047' : '#cbd5e1'} strokeWidth="0.26" />
                <rect x={start} y={DECK - 0.8} width={d} height="0.8" fill={cutaway ? '#334155' : cab.tone} />
                {[start + d * 0.2, start + d * 0.82].map((at) => (
                  <g key={at} stroke="none">
                    <rect x={at - d * 0.1} y={KEEL + 0.2} width={d * 0.2} height="0.7" fill="#334155" />
                    <rect x={at - d * 0.08} y={KEEL} width={d * 0.16} height="0.2" fill="#67e8f9" />
                  </g>
                ))}
                <rect x={start + d - 0.1} y={DECK - 0.6} width="0.25" height="0.5" fill="#ef4444" stroke="none" />
              </g>
            )
          })}
          {shield.filter(({ at }) => at[0] > 0).map(({ at: [, y, z], size: [, h, d] }) => (
            <rect key={z} x={z - d / 2} y={y - h / 2} width={d} height={h} fill={cab.trim} />
          ))}
        </g>

        <g stroke="#0f172a" strokeWidth="0.05">
          {cab.slabs.map(({ points, tone }, i) => (
            <polygon key={i} points={points.map(([z, y]) => `${front + z},${y}`).join(' ')} fill={tone} fillOpacity={cutaway && i > 1 ? 0.35 : 1} />
          ))}
          {cutaway && (
            <>
              <rect x={front + cab.length * 0.42} y="-1.8" width="0.3" height="1.4" fill="#f8fafc" />
              <rect x={front + cab.length * 0.42 - 1} y="-1.8" width="1.2" height="0.35" fill="#f8fafc" />
              <rect x={front + cab.length * 0.6} y="-1.8" width="1.6" height="0.45" fill="#f59e0b" />
            </>
          )}
        </g>

        <g {...part('nav')}>
          {/* A bigger thing to press than there is to see. */}
          <rect x={navZ - 1.3} y={navY - 0.1} width="2.6" height="2.4" fill="transparent" stroke="none" />
          <rect x={navZ - 0.65} y={navY} width="1.3" height="0.22" fill="#64748b" />
          {look.nav && (
            <>
              <rect x={navZ - 0.1} y={navY + 0.2} width="0.2" height="1" fill="#64748b" />
              <path d={`M${navZ - 0.9} ${navY + 2} Q${navZ + 0.6} ${navY + 1.6} ${navZ + 0.2} ${navY + 0.6} Z`} fill="#cbd5e1" />
              <circle cx={navZ - 0.75} cy={navY + 1.5} r="0.2" fill="#6ee7b7" stroke="none" />
            </>
          )}
          {cutaway && <rect x={navZ - 0.5} y="0" width="1" height="1" fill={look.nav ? '#6ee7b7' : '#334155'} />}
        </g>

        <g {...part('engine')}>
          {reserve && <rect x={reserve.at[2] - 2} y={reserve.at[1] - 0.55} width="4" height="1.1" rx="0.5" fill="#fbbf24" />}
          {engines.map(({ at: [, y, z], radius, length: long }) => {
            const start = z - long / 2
            const big = radius >= 0.9
            return (
              <g key={y}>
                {big && look.engineStage >= 2 && (
                  <polygon points={`${start},${y + radius * 0.7} ${start - 1.1},${y} ${start},${y - radius * 0.7}`} fill="#64748b" />
                )}
                <rect x={start} y={y - radius} width={long} height={2 * radius} rx="0.3" fill={cutaway ? '#1e293b' : '#cbd5e1'} fillOpacity={cutaway ? 0.6 : 1} />
                {big &&
                  Array.from({ length: look.engineStage }, (_, i) => (
                    <rect key={i} x={start + long - 0.65 - i * 0.75} y={y - radius} width="0.28" height={2 * radius} fill={cab.tone} stroke="none" />
                  ))}
                {cutaway && <rect x={start + long * 0.25} y={y - radius * 0.3} width={long * 0.75} height={radius * 0.6} fill="#67e8f9" stroke="none" />}
                <rect x={start + long} y={y - radius * 0.76} width="0.25" height={radius * 1.52} fill="#67e8f9" stroke="none" />
              </g>
            )
          })}
        </g>
      </g>
    </svg>
  )
}
