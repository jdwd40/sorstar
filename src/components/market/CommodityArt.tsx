import type { CommodityId } from '../../types/game'

/** One drawing for each good, told apart by shape as much as by colour. */
const ART: Record<CommodityId, { tone: string; shape: JSX.Element }> = {
  food: {
    tone: 'text-amber-300',
    shape: <path d="M20 35V14M20 16l-7-7M20 16l7-7M20 23l-8-7M20 23l8-7M20 30l-8-7M20 30l8-7" />,
  },
  water: {
    tone: 'text-sky-300',
    shape: <path d="M20 5c7 9 11 15 11 20a11 11 0 0 1-22 0c0-5 4-11 11-20Zm-5 21a5 5 0 0 0 5 5" />,
  },
  medicine: {
    tone: 'text-rose-300',
    shape: <path d="M15 6h10v9h9v10h-9v9H15v-9H6V15h9Z" />,
  },
  electronics: {
    tone: 'text-emerald-300',
    shape: <path d="M11 11h18v18H11Zm5 5h8v8h-8ZM16 5v6M24 5v6M16 29v6M24 29v6M5 16h6M5 24h6M29 16h6M29 24h6" />,
  },
  metals: {
    tone: 'text-slate-300',
    shape: <path d="M5 33l4-9h9l4 9ZM18 33l4-9h9l4 9ZM11 21l4-9h9l4 9Z" />,
  },
  fuel: {
    tone: 'text-orange-300',
    shape: <path d="M12 9h16v26H12ZM16 5h8v4M12 16h16M12 28h16M20 19l-3 4h6l-3 4" />,
  },
  luxury: {
    tone: 'text-fuchsia-300',
    shape: <path d="M8 32h24M8 32L5 12l9 8 6-13 6 13 9-8-3 20" />,
  },
  crystals: {
    tone: 'text-violet-300',
    shape: <path d="M20 4l9 12-9 20-9-20ZM11 16h18M20 4l-4 12 4 20 4-20Z" />,
  },
}

export default function CommodityArt({ id, className = 'h-10 w-10' }: { id: CommodityId; className?: string }) {
  const { tone, shape } = ART[id]
  return (
    <svg
      viewBox="0 0 40 40"
      className={`${className} ${tone} shrink-0`}
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {shape}
    </svg>
  )
}
