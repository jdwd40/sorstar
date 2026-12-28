import type { PlanetStyle } from '../ui/planetStyle'
import { CRATE_TONE, HULLS, engineSize, fitted, type Bay, type PartId, type ShipLook } from './hulls'

interface SideViewProps {
  look: ShipLook
  bays: readonly Bay[]
  picked: PartId | null
  onPick?: (part: PartId | null) => void
  cutaway: boolean
  style: PlanetStyle
  label: string
}

/** Pods side by side across the ship, drawn as one box with what they all hold. */
function podStacks(look: ShipLook, bays: readonly Bay[]) {
  const stacks = new Map<string, { y: number; z: number; w: number; h: number; bays: Bay[] }>()
  fitted(look, 'pod').forEach(({ at: [, y, z], size: [, h, w] }, pod) => {
    const key = `${Math.round(y)} ${z}`
    const stack = stacks.get(key) ?? { y, z, w, h, bays: [] }
    stack.bays.push(...bays.filter((bay) => bay.pod === pod))
    stacks.set(key, stack)
  })
  return [...stacks.values()]
}

/**
 * The ship drawn from the side, for when there is no 3D. Built from the same
 * hull, so what is fitted and what is aboard match it.
 */
export default function SideView({ look, bays, picked, onPick, cutaway, style, label }: SideViewProps) {
  const hull = HULLS[look.hull]
  const { radius, length } = engineSize(look.engineStage)
  const part = (id: PartId) => ({
    onClick: onPick && (() => onPick(id)),
    className: onPick && 'cursor-pointer',
    stroke: picked === id ? '#fde047' : '#0f172a',
    strokeWidth: picked === id ? 0.2 : 0.08,
  })
  const wall = cutaway ? 0.18 : 1

  return (
    <svg viewBox={look.hull === 'starhopper' ? '-11 -6.2 22 11.4' : '-15 -8 30 15.5'} className="absolute inset-0 h-full w-full" role="img" aria-label={label}>
      <rect x="-40" y="4.1" width="80" height="4" fill="#1e293b" />
      <rect x="-40" y="4.1" width="80" height="0.12" fill={style.rim} opacity="0.7" />
      <circle cx="7" cy="-3.4" r="5" fill={style.core} opacity="0.22" />
      {[-7, 0, 7].map((x) => (
        <rect key={x} x={x - 0.9} y="-6" width="1.8" height="0.16" fill="#fef3c7" />
      ))}
      {[-3, 3].map((z) => (
        <rect key={z} x={z - 0.2} y={look.hull === 'starhopper' ? 2.8 : 1.4} width="0.4" height={look.hull === 'starhopper' ? 1.4 : 2.8} fill="#475569" />
      ))}

      {/* Up is up: the hull's own figures have y the other way about. */}
      <g transform="scale(1 -1)">
        {look.hull === 'starhopper' && <polygon points="3,1.2 5.1,1.2 5.1,3.9 4.2,3.9" fill="#6366f1" />}
        <polygon points={hull.profile.map((point) => point.join()).join(' ')} fill="#c7d2fe" fillOpacity={wall} stroke="#c7d2fe" strokeWidth="0.08" />
        {look.hull === 'starhopper' && (
          <>
            <rect x="-1.8" y="1.1" width="6" height="0.5" fill="#6366f1" />
            <rect x="-4.1" y="0.95" width="1.8" height="0.6" fill="#a5f3fc" />
          </>
        )}
        {cutaway && look.hull === 'starhopper' && (
          <>
            <rect x="-4.2" y="-0.9" width="0.5" height="1.1" fill="#64748b" />
            <rect x="-3.3" y="-0.8" width="0.9" height="0.4" fill="#6366f1" />
            <rect x="-1.6" y="-0.9" width="2" height="0.35" fill="#f59e0b" />
          </>
        )}

        <g {...part('nav')}>
          {fitted(look, 'nav').map(({ at: [, y, z] }) => (
            <g key={z}>
              {/* A bigger thing to press than there is to see. */}
              <rect x={z - 1.3} y={y - 0.1} width="2.6" height="2.4" fill="transparent" stroke="none" />
              <rect x={z - 0.65} y={y} width="1.3" height="0.22" fill="#64748b" />
              {look.nav && (
                <>
                  <rect x={z - 0.1} y={y + 0.2} width="0.2" height="1" fill="#64748b" />
                  <path d={`M${z - 0.9} ${y + 2} Q${z + 0.6} ${y + 1.6} ${z + 0.2} ${y + 0.6} Z`} fill="#c7d2fe" />
                  <circle cx={z - 0.75} cy={y + 1.5} r="0.2" fill="#6ee7b7" stroke="none" />
                </>
              )}
              {cutaway && <rect x={z - 0.9} y="-0.5" width="0.8" height="1.5" fill={look.nav ? '#6ee7b7' : '#334155'} />}
            </g>
          ))}
        </g>

        <g {...part('cargo')}>
          {podStacks(look, bays).map((stack) => {
            const { y, z, w, h } = stack
            const across = Math.max(1, Math.round(Math.sqrt((stack.bays.length * w) / h)))
            const up = Math.max(1, Math.ceil(stack.bays.length / across))
            return (
              <g key={`${y}${z}${w}${h}`}>
                <rect x={z - w / 2} y={y - h / 2} width={w} height={h} fill={cutaway ? '#0f172a' : '#334155'} stroke={picked === 'cargo' ? undefined : '#94a3b8'} />
                {cutaway &&
                  stack.bays.map(({ holds }, i) => (
                    <rect
                      key={i}
                      x={z - w / 2 + ((i % across) + 0.1) * (w / across)}
                      y={y - h / 2 + (Math.floor(i / across) + 0.1) * (h / up)}
                      width={(w / across) * 0.8}
                      height={(h / up) * 0.8}
                      fill={holds ? CRATE_TONE[holds] : '#1e293b'}
                      stroke="none"
                    />
                  ))}
              </g>
            )
          })}
        </g>

        {fitted(look, 'shield')
          .slice(0, 1)
          .map(({ at: [, y, z], size: [, h, w] }) => (
            <rect key={z} x={z - w / 2} y={y - h / 2} width={w} height={h} fill="#6366f1" fillOpacity="0.45" />
          ))}

        <g {...part('engine')}>
          {fitted(look, 'reserve').map(({ at: [, y, z], size: [, h, w] }) => (
            <rect key={z} x={z - w / 2} y={y - h / 2} width={w} height={h} rx="0.6" fill="#fbbf24" />
          ))}
          {fitted(look, 'booster')
            .slice(0, 1)
            .map(({ at: [, y, z] }) => (
              <rect key={z} x={z - 1.7} y={y - 0.5} width="3.4" height="1" rx="0.3" fill="#c7d2fe" />
            ))}
          {fitted(look, 'engine')
            .slice(0, 1)
            .map(({ at: [, y, z] }) => {
              const front = z - 2.4
              return (
                <g key={z}>
                  {look.engineStage >= 2 && (
                    <polygon points={`${front},${y + radius * 0.7} ${front - 1.3},${y} ${front},${y - radius * 0.7}`} fill="#64748b" />
                  )}
                  <rect x={front} y={y - radius} width={length} height={2 * radius} rx="0.3" fill={cutaway ? '#1e293b' : '#c7d2fe'} fillOpacity={cutaway ? 0.45 : 1} />
                  {Array.from({ length: look.engineStage }, (_, i) => (
                    <rect key={i} x={front + length - 0.65 - i * 0.8} y={y - radius} width="0.28" height={2 * radius} fill="#6366f1" stroke="none" />
                  ))}
                  {cutaway && <rect x={front + 1} y={y - 0.3} width={length - 1} height="0.6" fill="#67e8f9" stroke="none" />}
                  <rect x={front + length} y={y - radius * 0.76} width="0.25" height={radius * 1.52} fill="#67e8f9" stroke="none" />
                </g>
              )
            })}
        </g>
      </g>
    </svg>
  )
}
