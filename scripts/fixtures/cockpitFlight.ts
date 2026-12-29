/**
 * The cockpit reference flight (#97): one journey, one set of control inputs,
 * the same readings every time. Script-only; nothing in the game imports it.
 *
 * It drives the real `GameSession` and `Drive` the way the flight deck does,
 * with the clock a number and storage a Map.
 */
import {
  Drive,
  advanceRoadside,
  createFlight,
  createRoadside,
  laneCentre,
  laneNeighbours,
  planFlight,
  readFlight,
  readRoadside,
  standardMsAtDistance,
  CRASHES_ON,
  CRUISE_SPEED,
  type Camera,
  type FlightInput,
  type FlightReadout,
  type FlightState,
  type Patrol,
} from '../../src/flight'
import { cameraSigns, placeCameras } from '../../src/flight/enforcement'
import { NOTHING_HELD, canFlyManually, flyByHand, press, release, takeHelm, type HeldControls, type Helm } from '../../src/flight/manual'
import { sectionAt } from '../../src/flight/road'
import { tripPlan } from '../../src/services/fuelService'
import { createNewGame } from '../../src/services/gameService'
import { journeyRoute } from '../../src/services/journeyService'
import { onFirstRoad } from './firstRoad'
import type { GameState } from '../../src/types/game'
import { Browser, settle, type Tab } from '../verify-journey'

const FRAME_MS = 50
export const DESTINATION = 'ironreach'

export interface Reading {
  speed: number
  limit: number
  toDockS: number
  /** Propulsion units in the tank: ship fuel, never the traded Fuel in the hold. */
  tank: number
  food: number
  water: number
  fuelCargo: number
  credits: number
  control: 'autopilot' | 'manual'
  paused: boolean
}

export interface CockpitFlight {
  booking: {
    routeId: string
    from: string
    to: string
    seed: number
    lengthM: number
    scheduledS: number
    food: number
    water: number
    creditsBeforeLaunch: number
    creditsAfterLaunch: number
    fuelBought: number
    fuelPaid: number
    /** In the tank before buying, and once fuelled. */
    tankBeforeBuying: number
    tankAtLaunch: number
    tankCapacity: number
    fuelPrice: number
  }
  points: Record<'cruise' | 'manual' | 'handBack' | 'paused' | 'resumed' | 'docked', Reading>
  end: {
    planet: string
    credits: number
    food: number
    water: number
    fuelCargo: number
    day: number
    journeys: number
    tank: number
    arrivals: number
    /** Every receipt on the ledger. */
    charges: string[]
  }
}

const round = (v: number, places = 0): number => Number(v.toFixed(places))

/** Told the full readout and save at each recorded point, for checks of what a panel shows. */
export type CockpitObserver = (point: keyof CockpitFlight['points'], readout: FlightReadout, game: GameState, etaMs: number) => void

export async function flyCockpitReference(see?: CockpitObserver): Promise<CockpitFlight> {
  try {
    return await fly(see)
  } finally {
    // The fake browser's window must not outlive the flight.
    Reflect.deleteProperty(globalThis, 'window')
  }
}

async function fly(see?: CockpitObserver): Promise<CockpitFlight> {
  const browser = new Browser()
  let tab: Tab = await browser.tab()
  // `createNewGame` stamps the real time; the flight is on the fixture's clock.
  tab.session.replace({ ...createNewGame(), createdAt: browser.now, updatedAt: browser.now })
  if (!tab.buy('food', 6).ok || !tab.buy('water', 3).ok) throw new Error('could not load the hold')
  const loaded = tab.game
  const plan = tripPlan(loaded, DESTINATION)
  const booked = tab.session.bookJourney(DESTINATION, 'chill')
  if (!booked.ok) throw new Error(booked.message)
  // The figures were recorded on the first road, and stay as recorded.
  tab.session.replace(onFirstRoad(tab.game))
  const launched = tab.game
  const route = journeyRoute(launched.journey!)

  let helm: Helm | null = null
  let held: HeldControls = NOTHING_HELD
  let last: FlightReadout = readFlight(route, launched.journey!.flight)
  let road = new Drive(route, launched.journey!.seed, last, { crashes: CRASHES_ON })

  const frame = () => {
    browser.now += FRAME_MS
    tab.session.drive((ms) => {
      const { readout, contact } = road.step(
        (autopilot, vehicles) => {
          let input: FlightInput = autopilot
          if (helm && canFlyManually(route, last.distance)) {
            const asked = flyByHand(route, helm, held, last, vehicles, ms, { road: road.director.traffic?.road })
            helm = asked.helm
            input = asked.input
          }
          return tab.session.tick(input, laneNeighbours(vehicles, route.road))
        },
        () => (helm ? null : undefined),
      )
      if (contact) throw new Error('the reference flight must not collide')
      if (readout) last = readout
    })
  }
  const fly = (ms: number) => {
    for (let t = 0; t < ms; t += FRAME_MS) frame()
  }
  const read = (point: keyof CockpitFlight['points']): Reading => {
    const game = tab.game
    see?.(point, last, game, game.journey ? last.remainingMs : 0)
    const flying = game.journey
    return {
      speed: flying ? round(last.speed) : 0,
      limit: round(last.speedLimit),
      toDockS: flying ? round(last.remainingMs / 1000, 1) : 0,
      tank: round(flying && last.fuel ? last.fuel.aboard : game.ship.propulsionUnits + (game.ship.fuelPart ?? 0), 2),
      food: game.cargo.food,
      water: game.cargo.water,
      fuelCargo: game.cargo.fuel,
      credits: game.credits,
      control: flying?.control ?? 'autopilot',
      paused: flying?.paused ?? false,
    }
  }
  const points = {} as CockpitFlight['points']

  // Ordinary cruise.
  fly(30_000)
  points.cruise = read('cruise')

  // The pilot takes the ship and holds "faster" for four seconds.
  if (!tab.session.setManualControl(true).ok) throw new Error('could not take the ship')
  helm = takeHelm(last)
  held = press(held, 'KeyW', 'faster')
  fly(4_000)
  points.manual = read('manual')

  // Back to the autopilot.
  held = release(held, 'KeyW')
  helm = null
  tab.session.setManualControl(false)
  fly(6_000)
  points.handBack = read('handBack')

  // Pause, leave it a minute, reload, then resume.
  tab.session.setJourneyPaused(true)
  fly(60_000)
  await settle()
  points.paused = read('paused')
  tab = await browser.tab()
  road = new Drive(route, tab.game.journey!.seed, last, { crashes: CRASHES_ON })
  tab.session.setJourneyPaused(false)
  fly(2_000)
  points.resumed = read('resumed')

  for (let n = 0; tab.game.journey && n < 10 * 60_000 / FRAME_MS; n++) frame()
  await settle()
  points.docked = read('docked')
  // More ticks and another reload after docking settle nothing twice.
  fly(5_000)
  const arrivals = tab.arrivals.length
  const after = await browser.tab()
  const docked = after.game

  return {
    booking: {
      routeId: launched.journey!.id,
      from: launched.journey!.originPlanetId,
      to: launched.journey!.destinationPlanetId,
      seed: launched.journey!.seed,
      lengthM: round(route.length),
      scheduledS: round(route.scheduledMs / 1000, 1),
      food: loaded.cargo.food,
      water: loaded.cargo.water,
      creditsBeforeLaunch: loaded.credits,
      creditsAfterLaunch: launched.credits,
      fuelBought: plan.buy,
      fuelPaid: launched.journey!.fuelPaid,
      tankBeforeBuying: round(plan.aboard, 2),
      tankAtLaunch: round(plan.aboard + plan.buy, 2),
      tankCapacity: plan.capacity,
      fuelPrice: plan.price,
    },
    points,
    end: {
      planet: docked.planetId,
      credits: docked.credits,
      food: docked.cargo.food,
      water: docked.cargo.water,
      fuelCargo: docked.cargo.fuel,
      day: docked.day,
      journeys: docked.stats.tripsMade,
      tank: round(docked.ship.propulsionUnits + (docked.ship.fuelPart ?? 0), 2),
      arrivals,
      charges: docked.receipts.map((r) => JSON.stringify(r)),
    },
  }
}

/**
 * A patrol and a signed camera on the same stretch, and a radar that must stay
 * unsigned. Built by hand on the Ironreach road, so no seed has to be hunted.
 */
export function patrolAndCamera() {
  const made = planFlight('eden', DESTINATION, 'keep-left')
  if (!made.ok) throw new Error(made.reason)
  const route = made.route
  const open = route.profile[2]
  const at = open.startDistance + (open.endDistance - open.startDistance) / 2
  const level = sectionAt(route.road, at).level
  const patrol: Patrol = { id: 'patrol-1', distance: at, from: at - 1000, to: at + 1000, level }
  const camera: Camera = { id: 'camera-1', kind: 'camera', distance: at, level }
  const radar: Camera = { id: 'radar-1', kind: 'radar', distance: at + 400, level }
  const lane = route.road.slow
  const ship: FlightState = {
    ...createFlight(route),
    distance: at - 1200,
    speed: 280,
    lane,
    lateral: laneCentre(route.road, lane),
    elapsedMs: 100_000,
    standardMs: standardMsAtDistance(route, at - 1200),
    pace: 280 / CRUISE_SPEED,
  }
  const signs = cameraSigns([camera, radar])
  const roadside = createRoadside()
  const step = advanceRoadside(route, [patrol], ship, roadside, 1_000, {
    control: 'manual',
    pilot: { cruiseSpeed: 280, lane },
    autopilot: { cruiseSpeed: 280 },
    cameras: [camera, radar],
    wallet: { credits: 500, fuelReserve: 20 },
  })
  const now = readFlight(route, step.flight)
  now.roadside = readRoadside(route, [patrol], step.flight, step.roadside)
  return { route, now, signs, camera, radar, patrol, placed: placeCameras(route, 7) }
}
