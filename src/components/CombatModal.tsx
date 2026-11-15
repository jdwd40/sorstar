import { useState } from 'react'
import type { GameState } from '../types/game'
import { cargoCapacityAtLevel } from '../data/gameData'
import {
  battleOutcome,
  cargoUsed,
  createBattle,
  stepCombat,
  type Battle,
  type CombatAction,
  type Encounter,
  type RepairCtx,
} from '../services/combatService'
import { fmt } from '../utils/format'
import { sound } from '../utils/sound'
import Modal from './Modal'

interface CombatModalProps {
  game: GameState
  encounter: Encounter
  onResolve: (battle: Battle) => void
}

function HullBar({
  label,
  icon,
  current,
  max,
  color,
}: {
  label: string
  icon: string
  current: number
  max: number
  color: string
}) {
  const pct = Math.max(0, Math.min(100, (current / (max || 1)) * 100))
  return (
    <div>
      <div className="flex items-center justify-between text-sm mb-1">
        <span className="text-white font-medium">
          {icon} {label}
        </span>
        <span className="text-slate-300">
          {fmt(current)} / {fmt(max)}
        </span>
      </div>
      <div className="h-3 rounded-full bg-slate-800 overflow-hidden">
        <div
          className={`h-full rounded-full transition-all duration-300 ${color}`}
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  )
}

export default function CombatModal({ game, encounter, onResolve }: CombatModalProps) {
  const [battle, setBattle] = useState<Battle>(() => createBattle(game, encounter))
  const over = battle.over
  const outcome = over ? battleOutcome(battle) : null

  const act = (action: CombatAction) => {
    if (over) return
    const ctx: RepairCtx = {
      credits: game.credits - battle.creditsSpent,
      medicine: (game.cargo.medicine ?? 0) - battle.medicineSpent,
      cargoUsed: cargoUsed(game),
      cargoCapacity: cargoCapacityAtLevel(game.ship.cargoLevel),
    }
    const next = stepCombat(battle, action, ctx)
    if (action === 'fire') sound.fire()
    if (action === 'boost') sound.flee()
    if (next.playerHull < battle.playerHull) sound.hit()
    setBattle(next)
  }

  const finish = () => {
    if (over) onResolve(battle)
  }

  return (
    <Modal onClose={finish} labelledBy="combat-title">
      <div className="flex items-center justify-between mb-4">
        <div>
          <h2 id="combat-title" className="text-2xl font-bold text-red-300">
            🏴‍☠️ {encounter.name}
          </h2>
          <p className="text-sm text-slate-400">
            Threat level {encounter.threat} · {fmt(encounter.enemy.damage)} dmg a hit
          </p>
        </div>
        <div className="text-right text-xs text-slate-400">
          {!over && 'Engage'}
          {over && outcome === 'won' && <span className="text-emerald-400 font-bold text-sm">Victory</span>}
          {over && outcome === 'lost' && <span className="text-red-400 font-bold text-sm">Destroyed</span>}
          {over && outcome === 'fled' && <span className="text-cyan-300 font-bold text-sm">Escaped</span>}
        </div>
      </div>

      <div className="space-y-4 mb-5">
        <HullBar
          label="Your ship"
          icon="🚀"
          current={battle.playerHull}
          max={battle.playerMaxHull}
          color="bg-gradient-to-r from-indigo-500 to-emerald-400"
        />
        <HullBar
          label={encounter.name}
          icon="👾"
          current={battle.enemyHull}
          max={encounter.enemy.maxHull}
          color="bg-gradient-to-r from-red-600 to-orange-400"
        />
      </div>

      {!over ? (
        <div className="grid grid-cols-2 gap-2 mb-4">
          <button onClick={() => act('fire')} className="btn-primary">
            💥 Fire cannon
          </button>
          <button onClick={() => act('brace')} className="btn-ghost">
            🛡️ Brace
          </button>
          <button onClick={() => act('repair')} className="btn-ghost">
            💊 Repair (1 medkit / 15 cr)
          </button>
          <button onClick={() => act('boost')} className="btn-ghost">
            🛸 Boost away
          </button>
        </div>
      ) : (
        <div className="mb-4 p-3 rounded-lg bg-slate-800/60 border border-slate-700 text-sm">
          {outcome === 'won' && (
            <p className="text-emerald-300">
              You destroyed the {encounter.name}. Salvage and rewards are credited to your hold.
            </p>
          )}
          {outcome === 'lost' && (
            <p className="text-red-300">
              Your ship is crippled. Them pirates ransacked your hold and left you drifting into the
              dock with your hull in tatters.
            </p>
          )}
          {outcome === 'fled' && (
            <p className="text-cyan-300">You slipped out of the engagement. No spoils, no further losses.</p>
          )}
        </div>
      )}

      {battle.log.length > 0 && (
        <div className="mb-4 max-h-40 overflow-y-auto space-y-1 rounded-lg bg-slate-950/60 border border-slate-800 p-3">
          {battle.log.map((entry, i) => (
            <div key={`${i}-${battle.log.length}`} className="text-xs text-slate-300">
              <span className="mr-1">{entry.icon}</span>
              {entry.text}
            </div>
          ))}
        </div>
      )}

      {over && (
        <button onClick={finish} className="btn-primary w-full">
          {outcome === 'won' ? 'Collect salvage' : outcome === 'lost' ? 'Drift to the dock' : 'Continue on'}
        </button>
      )}
    </Modal>
  )
}