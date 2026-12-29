interface ViewPlanetButtonProps {
  name: string
  onClick: () => void
  id?: string
  className?: string
}

/** The way into the planet overview, from the dock or an arrival report. */
export default function ViewPlanetButton({ name, onClick, id, className = '' }: ViewPlanetButtonProps) {
  return (
    <button type="button" id={id} onClick={onClick} className={`btn-ghost min-h-11 text-sm ${className}`}>
      View planet<span className="sr-only">: {name}</span>
    </button>
  )
}
