import type { TankReading } from '../../services/propulsionService'
import { fmt, fmtUnits } from '../../utils/format'

/** The tank in flight: what is spoken for, and what is spare. */
export default function FuelLine({ tank, to }: { tank: TankReading; to: string }) {
  const share = (units: number) => `${(units / tank.capacity) * 100}%`
  return (
    <div>
      <div className="num flex flex-wrap justify-between gap-x-3 text-sm text-slate-200">
        <span>
          Truck fuel <strong className="text-white">{fmtUnits(tank.aboard)}</strong> of {fmt(tank.capacity)} units
        </span>
        <span className="text-slate-300">
          {fmtUnits(tank.committed)} to reach {to}, {fmtUnits(tank.stored)} spare
        </span>
      </div>
      <div className="mt-1 flex h-1.5 overflow-hidden rounded-full bg-slate-700/70" aria-hidden="true">
        <div className="bg-amber-300" style={{ width: share(tank.committed) }} />
        <div className="bg-cyan-300" style={{ width: share(tank.stored) }} />
      </div>
    </div>
  )
}
