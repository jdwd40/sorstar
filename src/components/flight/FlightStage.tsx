import { Component, Suspense, lazy, type ReactNode } from 'react'
import CabFrame from './cockpit/CabFrame'
import type { FlightView } from './cockpit/useFlightView'
import { STAGE_BOX, loadFlightView, type FlightViewProps } from './flightView'
import RoadView from './RoadView'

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

type StageProps = Pick<FlightViewProps, 'journey' | 'route' | 'look' | 'readout' | 'traffic'> & {
  view: FlightView
  /** Watched from outside whatever the player's camera: after a collision there is nothing to see from the seat. */
  outside: boolean
}

/**
 * What is behind the windscreen: the loaded view if there is one and it is
 * wanted, or the road view. Changing between them never touches the flight.
 */
export default function FlightStage({ view, outside, ...props }: StageProps) {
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
              onFail={view.onFail}
              onFrame={view.onFrame}
              maxPixelRatio={view.maxPixelRatio}
            />
          </Suspense>
        </ViewBoundary>
      ) : (
        road
      )}
      {view.view === 'cockpit' && !outside && <CabFrame />}
      <p
        role="status"
        className={view.notice ? 'absolute inset-x-2 bottom-2 rounded-lg bg-slate-950/85 px-3 py-1.5 text-xs text-slate-200' : 'sr-only'}
      >
        {view.notice}
      </p>
    </div>
  )
}
