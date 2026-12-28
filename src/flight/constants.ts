/**
 * Tuning for highway flight. Everything here is a real-time value: none of it
 * touches the calendar, contract deadlines or the fuel bill, which still come
 * from map distance alone.
 *
 * Distances are highway metres and speeds metres per second. They are a scale
 * for the view and the instruments to share, not a claim about light years.
 */

/** Shortest and longest map distances the timetable knows. Others are clamped. */
export const MIN_SCHEDULED_LY = 2
export const MAX_SCHEDULED_LY = 9

/**
 * End-to-end autopilot time in seconds for each map distance, departure to
 * docked. Proposed timings from the epic; only 9 ly takes the full ten minutes.
 */
export const SCHEDULE_SECONDS: Readonly<Record<number, number>> = {
  2: 60,
  3: 90,
  4: 150,
  5: 210,
  6: 300,
  7: 390,
  8: 480,
  9: 600,
}

/**
 * The simulation advances in whole ticks of this many milliseconds, whatever
 * the frame rate. Two clients given the same total time and the same inputs
 * land on the same state, so 30 fps, 60 fps and a reload all agree.
 */
export const TICK_MS = 10

/**
 * The most time one call will simulate. A tab left hidden overnight catches up
 * by at most this much; the rest is reported as discarded. It is longer than
 * the slowest possible ten-minute trip, so one catch-up can always finish a
 * flight that nothing is holding.
 */
export const MAX_CATCH_UP_MS = 30 * 60 * 1000

/** Speed limits by phase. */
export const DEPARTURE_LIMIT = 100
export const CRUISE_LIMIT = 300
export const APPROACH_LIMIT = 120
export const DOCKING_LIMIT = 40

/**
 * What the standard autopilot holds: four fifths of each limit. The gap is what
 * makes a legal overtake possible, and it is why a faster cruise saves time
 * without breaking a limit.
 */
export const DEPARTURE_SPEED = 80
export const CRUISE_SPEED = 240
export const APPROACH_SPEED = 96
export const DOCKING_SPEED = 32

/**
 * The fixed parts of every trip, in milliseconds. Whatever is left of the
 * scheduled time is open cruise, so acceleration and braking are paid for
 * inside the quoted time rather than added to it. They sum to 37 s, which
 * leaves 23 s of cruise on the shortest route.
 */
export const DEPARTURE_MS = 7_000
export const MERGE_MS = 5_000
export const CRUISE_BRAKE_MS = 4_000
export const APPROACH_HOLD_MS = 11_000
export const APPROACH_BRAKE_MS = 2_000
export const DOCKING_MS = 8_000

/**
 * Pace is speed as a multiple of the standard profile at the same point on the
 * road. 1 is the timetable. These are the most each phase allows: 1.25 is
 * exactly the limit, anything above it in cruise is speeding. Departure and
 * docking are flown by the port, so they stay on the timetable.
 */
export const MAX_PACE = {
  departure: 1,
  merge: 1.25,
  cruise: 1.5,
  approach: 1.25,
  docking: 1,
} as const

/** The slowest a pilot can choose to fly. Above zero, so every trip ends. */
export const MIN_PACE = 0.4

/** How quickly pace builds and sheds, per second. Engines can improve the first. */
export const PACE_GAIN_PER_SECOND = 0.1
export const PACE_SHED_PER_SECOND = 0.5
/** And how quickly an autopilot lets go of speed it does not want, with nothing ahead to brake for: 30 m/s² at cruise. */
export const PACE_EASE_PER_SECOND = 0.125

/** Braking used to come to rest at a required stop, in m/s². */
export const STOP_BRAKING = 60

/** Distance between lane centres, and how fast the ship slides between them. */
export const LANE_WIDTH = 30
export const LATERAL_SPEED = 40

/** How far ahead of a change, in standard seconds of flying, its sign stands. */
export const SIGN_LEAD_MS = 8_000

/** Roughly one signed exit for every this much open cruise, and at least one. */
export const EXIT_SPACING_MS = 180_000

/** How much longer the time-left estimate assumes a hold-up behind traffic will last. */
export const HOLD_UP_MS = 10_000

/** How long a stage of a long road lasts on the timetable, near enough. */
export const STAGE_MS = 95_000

/** The stretch beside each port: leaving one, and the other coming into view. */
export const END_STAGE_MS = 60_000
