import { Component, Suspense, lazy, useState, type ReactNode } from 'react'
import CabFrame from './cockpit/CabFrame'
import type { FlightView } from './cockpit/useFlightView'
import { STAGE_BOX, loadFlightView, type FlightViewProps } from './flightView'
import RoadView from './RoadView'
import LookBack from './cockpit/LookBack'
import RearStrip from './cockpit/RearStrip'

const LoadedView = loadFlightView ? lazy(loadFlightView) : null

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

type StageProps = Pick<FlightViewProps, 'journey' | 'route' | 'look' | 'load' | 'readout' | 'traffic'> & {
  view: FlightView
  /** Watched from outside whatever the player's camera: after a collision there is nothing to see from the seat. */
  outside: boolean
  /** The pilot has the wheel. */
  manual: boolean
  besideLeft: boolean
  besideRight: boolean
}

/**
 * What is behind the windscreen: the loaded view if there is one and it is
 * wanted, or the road view. Changing between them never touches the flight.
 */
export default function FlightStage({ view, outside, manual, besideLeft, besideRight, ...props }: StageProps) {
  const [back, setBack] = useState(false)
  const flat = view.view === 'simple'
  const lookBack = back && !flat && !outside
  const road = (
    <div className={STAGE_BOX}>
      <RoadView {...props} />
    </div>
  )
  return (
    <div className="relative">
      {LoadedView && view.view !== 'simple' ? (
        <ViewBoundary onFail={view.onFail}>
          <Suspense fallback={road}>
            <LoadedView
              {...props}
              camera={view.view === 'cockpit' && !outside ? 'forward' : 'chase'}
              calm={view.calm}
              resets={view.resets}
              mirrors={outside ? 'off' : view.mirrors}
              lookBack={lookBack}
              besideLeft={besideLeft}
              besideRight={besideRight}
              onFail={view.onFail}
              onFrame={view.onFrame}
              maxPixelRatio={view.maxPixelRatio}
            />
          </Suspense>
        </ViewBoundary>
      ) : (
        road
      )}
      {view.view === 'cockpit' && !outside && !lookBack && <CabFrame />}
      {!flat && !outside && <LookBack held={lookBack} hold={setBack} />}
      {!outside && <RearStrip route={props.route} readout={props.readout} traffic={props.traffic} shown={flat || view.mirrors === 'off'} beside3d={flat && view.to3d !== null} manual={manual} />}
      {/* Behind the ship, where signs and traffic have already gone by. */}
      {view.view === 'simple' && view.to3d && (
        <button
          type="button"
          onClick={(e) => {
            // The button goes with the picture: leave the keyboard on the deck.
            e.currentTarget.closest<HTMLElement>('.flight-deck')?.focus({ preventScroll: true })
            view.to3d?.()
          }}
          className="cab-3d absolute left-2 top-2 z-10 min-h-[44px] min-w-[44px] rounded-lg border border-cyan-300 bg-slate-950/90 px-3 text-sm font-semibold text-cyan-100 hover:bg-slate-800"
        >
          3D view
        </button>
      )}
      <p
        role="status"
        className={view.notice ? 'cab-notice absolute inset-x-2 bottom-2 rounded-lg bg-slate-950/85 px-3 py-1.5 text-xs text-slate-200' : 'sr-only'}
      >
        {view.notice}
      </p>
    </div>
  )
}
