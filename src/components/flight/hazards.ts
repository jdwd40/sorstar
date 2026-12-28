import {
  EVENT_WARNING,
  laneCentre,
  openLanes,
  sectionAt,
  shutLanes,
  type FlightRoute,
  type RoadEvent,
} from '../../flight'

/**
 * What a pilot is shown and told about something in the way (#46), worked out
 * once for both views and the instruments. No renderer in here.
 */

/** The side of the road the shut lanes are on, or null where none is shut. */
export function shutSide({ shut }: Pick<RoadEvent, 'shut'>): 'left' | 'right' | null {
  // The slow side is on the left of a keep-left road, the only kind that has events.
  return shut[0] > 0 ? 'left' : shut[1] > 0 ? 'right' : null
}

/** Which way to move over for it. */
export const mergeSide = (event: Pick<RoadEvent, 'shut'>): 'left' | 'right' | null => {
  const side = shutSide(event)
  return side && (side === 'left' ? 'right' : 'left')
}

/** `Left lane closed`, `2 left lanes closed`, or `Slow traffic`. */
export function closureText(event: Pick<RoadEvent, 'shut'>): string {
  const side = shutSide(event)
  const count = event.shut[0] + event.shut[1]
  if (!side) return 'Slow traffic'
  return count > 1 ? `${count} ${side} lanes closed` : `${side === 'left' ? 'Left' : 'Right'} lane closed`
}

/** Metres from one cone to the next, and over how much road the first row closes the lane off. */
const CONE_GAP = 40
const CONE_TAPER = 28

export interface Cone {
  distance: number
  lateral: number
}

/** Cones: a slanting row that closes each lane off, then a line beside the open one. All inside the shut lanes. */
export function conesOf({ road }: FlightRoute, event: RoadEvent): Cone[] {
  const lanes = shutLanes(road, event)
  if (lanes.length === 0) return []
  const centres = lanes.map((lane) => laneCentre(road, lane))
  const half = road.laneWidth / 2 - 1.5
  const left = Math.min(...centres) - half
  const right = Math.max(...centres) + half
  // The edge beside the lanes still open, and the one it slants in from.
  const [open, outer] = shutSide(event) === 'left' ? [right, left] : [left, right]
  const cones: Cone[] = []
  const across = Math.ceil((right - left) / 7)
  for (let i = 0; i < across; i++) {
    cones.push({ distance: event.start + (CONE_TAPER * i) / across, lateral: outer + ((open - outer) * i) / across })
  }
  for (let d = event.start + CONE_TAPER; d < event.end; d += CONE_GAP) cones.push({ distance: d, lateral: open })
  return cones
}

export interface HazardBoard {
  distance: number
  title: string
  note: string
  /** One for each through lane, from the slow side. */
  lanes: ('open' | 'shut')[]
  merge: 'left' | 'right' | null
}

const round = (metres: number): string => `${Math.round(metres / 100) * 100} M`

/** The boards on the way to it: a first warning, a second near the merge, and one where it is over. */
export function boardsOf({ road }: FlightRoute, event: RoadEvent): HazardBoard[] {
  const count = sectionAt(road, event.start).lanes
  const lanes = Array.from({ length: count }, (_, i): 'open' | 'shut' =>
    i < event.shut[0] || i >= count - event.shut[1] ? 'shut' : 'open',
  )
  const title = event.kind === 'closure' ? 'LANES CLOSED' : event.kind === 'breakdown' ? 'BREAKDOWN' : event.label.toUpperCase()
  const merge = mergeSide(event)
  const warnings = [EVENT_WARNING, 600].map((before): HazardBoard => ({
    distance: event.start - before,
    title,
    note: merge ? `${before < 1000 ? `MERGE ${merge.toUpperCase()}` : closureText(event).toUpperCase()}  ${round(before)}` : `QUEUE AHEAD  ${round(before)}`,
    lanes,
    merge,
  }))
  return [
    ...warnings,
    { distance: event.end + 120, title: 'ROAD CLEAR', note: 'THANK YOU', lanes: lanes.map(() => 'open' as const), merge: null },
  ]
}

/** One line for the instruments: what to do, and what it is for. */
export function warningText(event: RoadEvent, distance: number): string {
  const side = mergeSide(event)
  if (distance >= event.start) return side ? `${event.label}: ${closureText(event).toLowerCase()} here.` : `${event.label}: slow traffic here.`
  return side ? `${event.label} ahead: ${closureText(event).toLowerCase()}, move ${side}.` : `${event.label} ahead: expect a queue.`
}

/** Whether anything is left open beside it, which there always should be. */
export const passable = ({ road }: FlightRoute, event: RoadEvent): boolean =>
  openLanes(road, event.start) - event.shut[0] - event.shut[1] >= 1
