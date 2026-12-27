import { Component, Suspense, lazy, useState, type ReactNode } from 'react'
import { loadFlightView, type FlightViewProps } from './flightView'
import RoadView from './RoadView'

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

/** The picture above the instruments: the loaded view if there is one, or the road view. */
export default function FlightStage(props: Omit<FlightViewProps, 'onFail'>) {
  const [failed, setFailed] = useState(false)
  const road = <RoadView {...props} />
  const onFail = () => setFailed(true)
  const modelled = MODELLED.includes(props.route.fromId) && MODELLED.includes(props.route.toId)

  return (
    <div className="sector-chart relative h-40 overflow-hidden rounded-xl border border-indigo-400/20 sm:h-56">
      {LoadedView && modelled && !failed ? (
        <ViewBoundary onFail={onFail}>
          <Suspense fallback={road}>
            <LoadedView {...props} onFail={onFail} />
          </Suspense>
        </ViewBoundary>
      ) : (
        road
      )}
      {failed && (
        <p className="absolute bottom-2 left-2 rounded-md bg-slate-950/80 px-2 py-1 text-xs text-slate-200" role="status">
          3D view unavailable. Flying on instruments.
        </p>
      )}
    </div>
  )
}
