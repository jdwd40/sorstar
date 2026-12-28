/** A hypergate, head on: the ring, its three pylons and the lights round the mouth. `open` fills it. */
export default function GateArt({ open = false, className }: { open?: boolean; className?: string }) {
  return (
    <svg viewBox="0 0 100 100" className={className} aria-hidden="true">
      {open && <circle cx="50" cy="50" r="30" fill="rgba(103,232,249,0.35)" />}
      {[0, 120, 240].map((turn) => (
        <g key={turn} transform={`rotate(${turn} 50 50)`}>
          <path d="M44 2h12l-2 16h-8z" fill="#475569" stroke="#94a3b8" />
          <circle cx="50" cy="5" r="2" fill="#fbbf24" />
        </g>
      ))}
      <circle cx="50" cy="50" r="35" fill="none" stroke="#64748b" strokeWidth="7" />
      <circle cx="50" cy="50" r="35" fill="none" stroke="#cbd5e1" strokeWidth="1" />
      <circle cx="50" cy="50" r="30" fill="none" stroke="#67e8f9" strokeWidth="2" strokeDasharray="3 6" />
    </svg>
  )
}
