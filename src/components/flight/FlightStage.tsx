import { Component, Suspense, lazy, useEffect, useRef, useState, type ReactNode } from 'react'
import { STAGE_BOX, loadFlightView, type FlightViewProps } from './flightView'
import RoadView from './RoadView'
import {
  chooseView,
  judgeFrame,
  newFrameWatch,
  paceAction,
  rememberSlow,
  softerPixelRatio,
  startingFallback,
  viewChoice,
  type FallbackReason,
} from './viewChoice'

const LoadedView = loadFlightView ? lazy(loadFlightView) : null

/** The worlds the loaded view has models for. A road to any other is shown on the road view. */
const MODELLED: readonly string[] = ['eden', 'ironreach']

class ViewBoundary extends Component<{ onFail: () => void; children: ReactNode }, { failed: boolean }> {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  componentDidCatch(err: unknown) {
    console.error('[sorstar] Flight view failed; flying on instruments:', err)
    this.props.onFail()
  }

  render() {
    return this.state.failed ? null : this.props.children
  }
}

const NOTICE: Record<FallbackReason, string> = {
  slow: '3D was too slow on this device. Press 3D view to turn it back on.',
  'no-gpu': '3D view unavailable: no graphics chip found. Press 3D view to try anyway.',
  broken: '3D view unavailable. Flying on instruments.',
}

type StageProps = Omit<FlightViewProps, 'onFail' | 'onFrame' | 'maxPixelRatio'>

/**
 * The picture above the instruments: the loaded view if there is one and it is
 * wanted, or the road view. Changing between them never touches the flight.
 */
export default function FlightStage(props: StageProps) {
  const [choice, setChoice] = useState(viewChoice)
  const [fallback, setFallback] = useState(startingFallback)
  const [maxPixelRatio, setMaxPixelRatio] = useState<number>()
  const watch = useRef(newFrameWatch())
  const simple = choice === 'simple' || fallback !== null

  // No frames are drawn while the tab is hidden: start again when it is back.
  useEffect(() => {
    const restart = () => {
      watch.current = newFrameWatch()
    }
    document.addEventListener('visibilitychange', restart)
    return () => document.removeEventListener('visibilitychange', restart)
  }, [])

  const road = (
    <div className={STAGE_BOX}>
      <RoadView {...props} />
    </div>
  )
  const onFail = () => setFallback('broken')
  const modelled = MODELLED.includes(props.route.fromId) && MODELLED.includes(props.route.toId)
  const onFrame = (at: number) => {
    const [seen, pace] = judgeFrame(watch.current, at)
    watch.current = seen
    if (!pace) return
    const action = paceAction(pace, { softened: maxPixelRatio !== undefined, asked: choice === '3d' })
    if (action === 'keep') return
    watch.current = newFrameWatch()
    if (action === 'soften') {
      setMaxPixelRatio(softerPixelRatio(window.devicePixelRatio))
    } else {
      rememberSlow()
      setFallback('slow')
    }
  }
  const change = () => {
    const next = simple ? '3d' : 'simple'
    watch.current = newFrameWatch()
    chooseView(next)
    setChoice(next)
    setFallback(null)
  }

  return (
    <div className="relative">
      {LoadedView && modelled && !simple ? (
        <ViewBoundary onFail={onFail}>
          <Suspense
            fallback={
              <>
                {road}
                <div className="mt-2 h-10" />
              </>
            }
          >
            <LoadedView {...props} onFail={onFail} onFrame={onFrame} maxPixelRatio={maxPixelRatio} />
          </Suspense>
        </ViewBoundary>
      ) : (
        road
      )}
      {LoadedView && modelled && (
        <>
          <p
            role="status"
            className={simple ? 'mt-2 flex min-h-10 items-center pr-16 text-xs text-slate-200' : 'sr-only'}
          >
            {fallback && NOTICE[fallback]}
          </p>
          {/* One button in one place for both views, so it keeps the keyboard when they change. */}
          <button
            onClick={change}
            className="absolute bottom-0 right-0 min-h-10 w-[3.625rem] rounded-lg bg-slate-800/70 px-1 text-xs font-semibold text-slate-200 hover:bg-slate-700/70"
          >
            {simple ? '3D view' : 'Simple view'}
          </button>
        </>
      )}
    </div>
  )
}
