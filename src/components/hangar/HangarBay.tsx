import { Component, Suspense, lazy, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { PLANET_MAP, UPGRADE_META } from '../../data/gameData'
import { isMaxUpgrade } from '../../services/playerService'
import { conditionPercent } from '../../services/engineConditionService'
import { cargoUsed } from '../../services/marketService'
import { carriedGoods } from '../../services/gameService'
import { STEPS_PER_LEVEL, cargoStep, engineSpec, engineStep, holdCapacity, nextAnchor, withStep } from '../../services/shipService'
import type { GameState, Ship } from '../../types/game'
import { expansionOn } from '../../utils/expansion'
import { fmt } from '../../utils/format'
import { readViewPrefs, writeViewPrefs } from '../flight/highway/viewPrefs'
import { startingFallback, viewChoice, type FallbackReason } from '../flight/viewChoice'
import { planetStyle } from '../ui/planetStyle'
import type { HangarControls } from './HangarView'
import { CRATE_TONE, PART_IDS, holdBays, shipLook, type PartId } from './hulls'
import SideView from './SideView'

const HangarView = lazy(() => import('./HangarView'))

class Boundary extends Component<{ onFail: () => void; children: ReactNode }, { failed: boolean }> {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  componentDidCatch(err: unknown) {
    console.error('[sorstar] 3D hangar failed; showing the side view:', err)
    this.props.onFail()
  }

  render() {
    return this.state.failed ? null : this.props.children
  }
}

const NOTICE: Record<FallbackReason, string> = {
  slow: '3D was too slow on this device, so the truck is drawn from the side.',
  'no-gpu': 'No graphics chip found, so the truck is drawn from the side. Press 3D view to try anyway.',
  broken: 'The 3D view stopped, so the truck is drawn from the side.',
}

const KEYS: Record<string, (view: HangarControls) => void> = {
  ArrowLeft: (view) => view.turn(-0.15, 0),
  ArrowRight: (view) => view.turn(0.15, 0),
  ArrowUp: (view) => view.turn(0, 0.1),
  ArrowDown: (view) => view.turn(0, -0.1),
  '+': (view) => view.zoom(1.2),
  '=': (view) => view.zoom(1.2),
  '-': (view) => view.zoom(1 / 1.2),
  '0': (view) => view.reset(),
}

const LEVEL = { engine: 'engineLevel', cargo: 'cargoLevel', nav: 'navLevel' } as const

/** The ship with the next level of one part, to look at. */
function withNext(ship: Ship, part: PartId): Ship {
  if (part === 'nav') return { ...ship, navLevel: ship.navLevel + 1 }
  return withStep(ship, part, nextAnchor(part === 'engine' ? engineStep(ship) : cargoStep(ship)))
}

const levelName = (step: number) =>
  `Level ${Math.floor(step / STEPS_PER_LEVEL)}${step % STEPS_PER_LEVEL ? `, step ${step}` : ''}`
const figure = (value: number) => String(Math.round(value * 100) / 100)

/** What is fitted in a place, in what state, and what it can do. */
function spec(part: PartId, ship: Ship, used: number): { fitted: string; condition: string; ability: string } {
  switch (part) {
    case 'engine': {
      const { fuelPerLy, acceleration, topSpeed } = engineSpec(ship)
      return {
        fitted: levelName(engineStep(ship)),
        condition: `${conditionPercent(ship.engineCondition)}%`,
        ability: `${figure(fuelPerLy)} ${expansionOn ? 'units' : 'cr'} of fuel per light year, ${figure(acceleration)} m/s² and ${figure(topSpeed)} m/s when overtaking`,
      }
    }
    case 'cargo': {
      const capacity = holdCapacity(ship)
      return {
        fitted: levelName(cargoStep(ship)),
        condition: 'Does not wear',
        ability: `${fmt(capacity)} bays, ${fmt(used)} full and ${fmt(Math.max(0, capacity - used))} free`,
      }
    }
    case 'nav':
      return ship.navLevel >= 1
        ? { fitted: `Level ${ship.navLevel}`, condition: 'Does not wear', ability: 'Market intel: shows the best runs' }
        : { fitted: 'Empty mount', condition: 'Nothing to wear', ability: 'None until an array is fitted' }
  }
}

/** The ship in its bay: turn it, open it up, and see what each part is. */
export default function HangarBay({
  game,
  preview,
  covered = false,
}: {
  game: GameState
  preview?: { ship: Ship; part: PartId } | null
  /** Behind another 3D view: the picture gives up the graphics chip, and the rest stays as it was. */
  covered?: boolean
}) {
  const { ship, cargo, planetId } = game
  // Under way there is no hangar to stand in, and the flight has the graphics chip.
  const away = game.journey !== null
  const [side, setSide] = useState(() => viewChoice() === 'simple' || startingFallback() !== null)
  const [notice, setNotice] = useState<FallbackReason | null>(() => (viewChoice() === 'simple' ? null : startingFallback()))
  const asked = useRef(viewChoice() === '3d')
  const [prefs, setPrefs] = useState(readViewPrefs)
  const calm = prefs.calm ?? window.matchMedia('(prefers-reduced-motion: reduce)').matches
  const [chosen, setPicked] = useState<PartId | null>(null)
  // The yard's preview has the floor while there is one.
  const picked = preview?.part ?? chosen
  const [cutaway, setCutaway] = useState(false)
  // Only looked at, never owned. It ends when that part is really bought.
  const [trial, setTrial] = useState<{ part: PartId; level: number } | null>(null)
  const trying = !preview && trial && trial.part === picked && ship[LEVEL[trial.part]] === trial.level && !isMaxUpgrade(game, trial.part) ? trial.part : null
  const view = useRef<HangarControls>(null)

  const shown = useMemo(() => preview?.ship ?? (trying ? withNext(ship, trying) : ship), [ship, trying, preview])
  const look = useMemo(() => shipLook(shown), [shown])
  const bays = useMemo(() => holdBays(look, holdCapacity(shown), cargo), [look, shown, cargo])

  const used = cargoUsed(game)
  const planet = PLANET_MAP[planetId]
  const flat = side || away
  const label = `${ship.name}, ${cutaway ? 'with its side open' : 'from outside'}. The parts are listed below.`
  const drawing = (
    <SideView look={look} bays={bays} picked={picked} onPick={setPicked} cutaway={cutaway} style={planetStyle(planet)} label={label} />
  )

  const onFail = (why: 'broken' | 'slow') => {
    // A player who asked for 3D is not taken off it for being slow.
    if (why === 'slow' && asked.current) return
    setNotice(why)
    setSide(true)
  }
  const swap = () => {
    asked.current = side
    setNotice(null)
    setSide(!side)
  }
  const setCalm = () => {
    const next = { ...prefs, calm: !calm }
    setPrefs(next)
    writeViewPrefs(next)
  }
  const onKeyDown = (e: KeyboardEvent) => {
    const act = KEYS[e.key]
    if (!act || flat || e.ctrlKey || e.metaKey || e.altKey) return
    e.preventDefault()
    if (view.current) act(view.current)
  }

  const button = (text: string, press: () => void, pressed?: boolean, name?: string) => (
    <button
      onClick={press}
      aria-pressed={pressed}
      aria-label={name}
      className={`min-h-11 min-w-11 flex-auto rounded-lg px-2 text-xs font-semibold ${
        pressed ? 'bg-indigo-500/40 text-white' : 'bg-slate-800/70 text-slate-200 hover:bg-slate-700/70'
      }`}
    >
      {text}
    </button>
  )
  const now = picked && spec(picked, ship, used)
  const next = picked && (preview || trying) ? spec(picked, shown, used) : null

  return (
    <section aria-label="Hangar" className="mt-4 space-y-2">
      <div
        // The keys work on the picture, so the page still scrolls everywhere else.
        tabIndex={flat ? undefined : 0}
        role="group"
        aria-label={flat ? 'Truck' : 'Truck. Arrow keys turn it, plus and minus zoom, 0 resets.'}
        onKeyDown={onKeyDown}
        className="relative h-64 overflow-hidden rounded-xl border border-indigo-400/20 bg-[#070b18] outline-none focus-visible:ring-2 focus-visible:ring-indigo-300 sm:h-80"
      >
        {flat || covered ? (
          drawing
        ) : (
          <Boundary onFail={() => onFail('broken')}>
            <Suspense fallback={drawing}>
              <HangarView
                controls={view}
                planet={planet}
                look={look}
                bays={bays}
                picked={picked}
                onPick={setPicked}
                cutaway={cutaway}
                calm={calm}
                label={label}
                onFail={onFail}
              >
                {drawing}
              </HangarView>
            </Suspense>
          </Boundary>
        )}
      </div>

      <div className="flex flex-wrap gap-1.5" role="group" aria-label="View of the truck">
        {!flat && (
          <>
            {button('◀', () => view.current?.turn(-0.4, 0), undefined, 'Turn left')}
            {button('▶', () => view.current?.turn(0.4, 0), undefined, 'Turn right')}
            {button('−', () => view.current?.zoom(1 / 1.25), undefined, 'Zoom out')}
            {button('+', () => view.current?.zoom(1.25), undefined, 'Zoom in')}
            {button('Reset', () => view.current?.reset(), undefined, 'Reset view')}
          </>
        )}
        {button('Cutaway', () => setCutaway(!cutaway), cutaway)}
        {!flat && button('Less motion', setCalm, calm)}
        {!away && button(side ? '3D view' : 'Side view', swap)}
      </div>
      <p role="status" className={notice || away ? 'text-xs text-slate-300' : 'sr-only'}>
        {away ? 'Under way. The hangar opens when you dock.' : notice && NOTICE[notice]}
      </p>

      <ul className="grid gap-1.5 sm:grid-cols-3" aria-label="Parts of the truck">
        {PART_IDS.map((part) => (
          <li key={part}>
            <button
              onClick={() => setPicked(picked === part ? null : part)}
              aria-pressed={picked === part}
              className={`flex min-h-11 w-full flex-wrap items-baseline justify-between sm:flex-nowrap gap-2 rounded-lg border px-3 py-2 text-left text-sm ${
                picked === part
                  ? 'border-yellow-300/70 bg-yellow-300/10 text-white'
                  : 'border-slate-700 bg-slate-900/40 text-slate-200 hover:bg-slate-800/70'
              }`}
            >
              <span className="font-semibold">{UPGRADE_META[part].name}</span>
              <span className="num text-xs text-slate-300">{spec(part, ship, used).fitted}</span>
            </button>
          </li>
        ))}
      </ul>

      {now && picked && (
        <div className="space-y-2 rounded-lg bg-slate-900/40 p-3 text-sm">
          <dl className="grid gap-x-4 gap-y-1 sm:grid-cols-[auto_1fr]">
            {(
              [
                ['Fitted', 'fitted'],
                ['Condition', 'condition'],
                [picked === 'cargo' ? 'Capacity' : 'Performance', 'ability'],
              ] as const
            ).map(([name, key]) => (
              <div key={key} className="flex flex-wrap gap-x-2 sm:contents">
                <dt className="text-slate-300">{name}</dt>
                <dd className="num text-white">
                  {now[key]}
                  {next && next[key] !== now[key] && <span className="block text-indigo-200">Next: {next[key]}</span>}
                </dd>
              </div>
            ))}
          </dl>
          {picked === 'cargo' && used > 0 && (
            <ul className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-slate-200" aria-label="On the trailer">
              {carriedGoods(game).map(({ commodity, qty }) => (
                <li key={commodity.id} className="flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-sm" style={{ background: CRATE_TONE[commodity.id] }} aria-hidden="true" />
                  {fmt(qty)} {commodity.name}
                </li>
              ))}
            </ul>
          )}
          {preview ? (
            <p className="text-xs text-indigo-200">Preview only. Nothing has been bought.</p>
          ) : isMaxUpgrade(game, picked) ? (
            <p className="text-xs text-slate-300">Fully upgraded.</p>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              {button(
                trying ? 'Show my truck' : 'Preview next level',
                () => setTrial(trying ? null : { part: picked, level: ship[LEVEL[picked]] }),
              )}
              {trying && <p className="text-xs text-indigo-200">Preview only. Nothing has been bought.</p>}
            </div>
          )}
        </div>
      )}
    </section>
  )
}
