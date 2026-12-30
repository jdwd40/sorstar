import type { RepairReceipt } from '../services/engineConditionService'
import type { FuelReceipt } from '../services/propulsionService'
import type { RoadsideState } from '../flight/manoeuvre'
import type { FlightState } from '../flight/progress'
import type { ClaimSettlement, Incident, IncidentStatement, Insurance } from './incident'

export type CommodityId =
  | 'food'
  | 'water'
  | 'fuel'
  | 'metals'
  | 'electronics'
  | 'medicine'
  | 'luxury'
  | 'crystals'

export interface Commodity {
  id: CommodityId
  name: string
  icon: string
  basePrice: number
  description: string
}

export type PlanetType =
  | 'agricultural'
  | 'industrial'
  | 'mining'
  | 'technological'
  | 'wealthy'
  | 'frontier'

export interface Planet {
  id: string
  name: string
  type: PlanetType
  icon: string
  description: string
  position: { x: number; y: number }
  priceMods: Record<CommodityId, number>
  population: number
}

export interface MarketListing {
  price: number
  prevPrice: number
  stock: number
  stockMax: number
  baseStock: number
}

export type Markets = Record<string, Record<CommodityId, MarketListing>>

export type ShipUpgradeType = 'cargo' | 'engine' | 'nav'

export type EngineMake = 'kestrel' | 'orlov'
/** The ships there were before cabs and trailers. Only an older save names one. */
export type HullId = 'starhopper' | 'kite' | 'atlas'
/** What pulls and what holds. See `data/rigs`. */
export type CabId = 'hopper' | 'kite' | 'atlas' | 'meridian'
export type TrailerId = 'box' | 'long' | 'double'

export interface Ship {
  name: string
  className: string
  cargoLevel: number
  engineLevel: number
  navLevel: number
  /** Prepaid fuel for later trips. Not cargo, and not the commodity named Fuel. */
  propulsionUnits: number
  /** 0 to 100. Only slows how fast a pilot builds speed. See `engineConditionService`. */
  engineCondition: number
  /** Hard flying not yet rested off, in ms. Wear starts once it runs out of grace. */
  engineStrainMs: number
  /**
   * How far each part is built up, 0 to 50. `engineLevel` and `cargoLevel` are
   * these divided by ten, rounded down, and are what an older build reads.
   * Read with `engineStep` and `cargoStep`, change with `withStep`: `shipService`.
   */
  engineStep: number
  cargoStep: number
  /** The part of a unit in the tank beyond `propulsionUnits`, 0 to 1. See `fuelService`. */
  fuelPart?: number
  /** Units the cab and trailer hold between them. Absent means what `data/rigs` gives the pair. */
  tankUnits?: number
  /** Whose engine is fitted. Absent means the yard's own. See `outfittingService`. */
  engineMake?: EngineMake
  /** Computers above the Navigation Array, 0 to 2. */
  navTier?: number
  /** Cargo shielding, 0 to 2. `shieldedShare` says what it saves in a crash. */
  shielding?: number
  /** Units in the emergency reserve, apart from the tank. Absent means none is fitted. */
  reserveUnits?: number
  /** Outfitting jobs done, which keeps their receipts apart. */
  refits?: number
  /** What pulls, and what is pulled. Absent means the starters. Read with `cabOf` and `trailerOf`: `data/rigs`. */
  cab?: CabId
  trailer?: TrailerId
  /** What of each price counts towards net worth: never more than was paid. See `shipyardService`. */
  cabPaid?: number
  trailerPaid?: number
  /** An older save's ship, and what was paid towards it. Gone once `toRig` has made a cab and trailer of it. */
  hull?: HullId
  hullPaid?: number
}

export interface Cargo {
  crystals: number
  electronics: number
  food: number
  fuel: number
  luxury: number
  medicine: number
  metals: number
  water: number
}

export interface Stats {
  /**
   * Realised trading profit: what sales paid out, less what the goods sold
   * cost.
   *
   * Named for exactly that, and never "total profit". It excludes fuel,
   * upkeep and upgrade spend, all of which are running costs of the business
   * rather than the result of trading it - and it can run negative while a
   * player is still very much in profit overall. The label used to read
   * "Lifetime profit" / "Total Profit", which invited the reading that this
   * was money made. Net worth is the game's measure of that; this is the
   * measure of the trading.
   */
  tradingProfit: number
  goodsBought: number
  goodsSold: number
  tripsMade: number
  upgradesInvested: number
  maxNetWorth: number
  victory: boolean
  victorySeen: boolean
  victoryDay: number | null
  /**
   * Delivery contracts paid out. A contract reward is *not* trading profit: the
   * goods still went through the market and were still bought, so booking the
   * fee here as well would count the same money twice.
   */
  contractRevenue: number
  contractsCompleted: number
  contractsFailed: number
}

export interface LogEntry {
  day: number
  icon: string
  text: string
}

/** One of the temporary market events in `MARKET_EVENTS`. */
export type MarketEventType = string

/**
 * A market event happening at one planet on a known span of days.
 *
 * Only what cannot be read back out of `eventType` is stored. The name,
 * description and price modifiers all come from the event's definition, and
 * no price is stored at all - the event is a multiplier the existing market
 * calculation applies, so there is exactly one place a price is worked out.
 *
 * `id` is derived from (type, planet, startDay) rather than generated, so a
 * replayed save rebuilds the same ids and the same events.
 */
export interface MarketEvent {
  id: string
  eventType: MarketEventType
  planetId: string
  startDay: number
  /** The first day the event is *no longer* active. */
  endDay: number
}

/**
 * A contract is "deliver N of commodity C to planet D by day X for a fee".
 *
 * A contract is a job, not a market: it never creates goods, never moves a
 * price, and never pays out on its own. The player buys the load at the origin
 * like any other trade, flies the route, and hands it over with an explicit
 * action - arriving at the destination does not complete anything.
 *
 * `title`, the client and the flavour text are all derived from `id` and
 * `commodityId` (`describeContract`), so they are deliberately not stored: they
 * are decoration on a record the player has to look at.
 */
export interface Contract {
  /**
   * `${originPlanetId}#${offeredDay}#${slot}` - derived from the inputs that
   * generated it, never random and never a timestamp, so the same save
   * regenerates the same board and a reloaded contract keeps its identity.
   */
  id: string
  commodityId: CommodityId
  quantity: number
  /**
   * Where the work was offered. Recorded because the deal is struck here - but
   * payment is made wherever the goods are handed over, so the player never has
   * to come back.
   */
  originPlanetId: string
  destinationPlanetId: string
  offeredDay: number
  /** Deliverable on this day. It fails on the day after. */
  deadlineDay: number
  /**
   * Fixed the moment the contract is generated, for the whole of its life. A
   * market event that makes the goods cheap afterwards makes the run cheaper -
   * it never re-prices a signed deal.
   */
  reward: number
  status: ContractStatus
}

/**
 * `completed` and `failed` are deliberately absent: a contract leaves the save
 * the moment it is delivered or expires, and the stats plus the flight log are
 * the record. Hundreds of dead contract objects would grow every load to say
 * what two counters already say.
 */
export type ContractStatus = 'available' | 'accepted'

/** The kind of encounter, drawn from `TRAVEL_ENCOUNTERS`. */
export type TravelEncounterType = string

/**
 * A journey interrupted by something, waiting to be played out.
 *
 * This is the *instance*: it names what happened, which flight it happened on
 * and how much of that flight is already behind the player. Everything else -
 * the title, the description, the choices, what a choice costs and what it
 * pays - is derived from the encounter's definition and this record's own id by
 * `encounterService`, so the save carries no decoration and no functions, and a
 * reloaded encounter reads and resolves exactly as it did before.
 *
 * `id` is derived from (origin, destination, departure day, journey count)
 * rather than generated, so the same flight always produces the same encounter:
 * a player who reloads mid-jump gets the encounter they were already offered,
 * not a fresh roll of the same door.
 *
 * The ship is *between* planets while one of these is pending. `planetId` is
 * still the origin - the player has not arrived - and the rest of the jump is
 * flown by `resolveEncounter` once the encounter is settled.
 */
export interface PendingEncounter {
  id: string
  type: TravelEncounterType
  originPlanetId: string
  destinationPlanetId: string
  /** The day the ship left the origin. Seeds the whole flight. */
  departureDay: number
  /** The day the encounter interrupted the jump. */
  triggerDay: number
  /** Days the jump takes in total, delay not included. */
  journeyDays: number
  /** Credits charged as fuel when the ship left. */
  fuelCost: number
}

/**
 * What one encounter choice actually did.
 *
 * A value, not a mutation: the encounter computes this and `applyEncounterResult`
 * performs every write, so no encounter can decide for itself how to touch
 * credits, cargo or the clock.
 */
export interface EncounterResult {
  /** Credits gained (positive) or charged (negative). */
  creditsDelta?: number
  /** Extra days beyond the journey's own. Advanced through `advanceDay`. */
  daysDelta?: number
  cargoDelta?: Partial<Record<CommodityId, number>>
  /**
   * Per-unit basis for the cargo awarded, alongside `cargoDelta`. Missing means
   * free salvage, which is booked at 0 - see `applyEncounterResult`.
   */
  cargoBasis?: Partial<Record<CommodityId, number>>
  /** Units bought from an encounter trader, counted as goods bought. */
  unitsBought?: number
  /** One sentence for the log and the toast. Never more. */
  message: string
}

/**
 * An answered radio call. Only answers are kept: which calls a flight gets, and
 * when, is worked out from the journey. See `radioService`.
 */
export interface RadioAnswer {
  id: string
  accepted: boolean
  /** What came of it, for the arrival report. Empty when declined. */
  summary: string
}

/**
 * A confirmed highway flight, from leaving the berth to docking.
 *
 * Fuel and the trip count are settled when it is booked, and everything else -
 * the days, the contracts, the change of planet - when it docks, in the same
 * write that removes this record. So a save either has a flight to finish or
 * has finished it, and there is no state in between to settle twice.
 *
 * `planetId` stays the origin for as long as this is set.
 */
export interface Journey {
  /** Derived from (origin, destination, departure day, journey count). */
  id: string
  /** For anything drawn along the way: traffic, radio calls. */
  seed: number
  originPlanetId: string
  destinationPlanetId: string
  departureDay: number
  /**
   * Game days booked. The ship docks on `departureDay + gameDays` however long
   * the flight took in real time. Days already behind the save's own `day` have
   * been processed; docking processes only the rest.
   */
  gameDays: number
  /** Credits charged as fuel at departure. */
  fuelPaid: number
  /**
   * What the autopilot holds on open road, in m/s, where the engine it left with cruises faster than
   * the standard ship (#145). Fixed at departure: a flight under way keeps the timetable it was quoted.
   * Left out, the standard speed, as on every flight booked before.
   */
  cruise?: number
  /** The timetable and road length when last saved. See `restoreFlight`. */
  scheduledMs: number
  roadLength: number
  /** Where the ship is, including any stops it still has to make. */
  flight: FlightState
  /** Wall-clock time `flight` was true at, or 0 if that is not known. */
  checkpointAt: number
  control: 'autopilot' | 'manual'
  /** An explicit pause. Real time passing does not move the ship. */
  paused: boolean
  /** Radio calls answered on this flight. Each can be answered once. */
  radio: RadioAnswer[]
  /** Patrols, fines and stops on this flight. */
  roadside: RoadsideState
  /**
   * What it was booked under; absent means `classic`. A copy for code that has
   * only the journey. The save's word is `voyage`, which an older build cannot
   * drop, and this is filled in from it on every load.
   */
  rules?: Rules
  /**
   * The edition of traffic and events it set out on; absent means the first, which is every
   * journey saved before there was a second. See `ROAD_EDITION`. Like `rules`, a copy: the
   * save's word is `voyage.edition`, and this is filled in from it on every load.
   */
  edition?: number
}

/**
 * Which rules something was agreed under. `classic` is the game as it was
 * before the expansion (#36); `chill` is the expansion.
 */
export type Rules = 'classic' | 'chill'

/**
 * What the expansion remembers about the flight under way, beside `journey` and
 * not inside it: an older build puts a journey back together field by field and
 * would drop anything it does not know, but passes the rest of a save on whole.
 *
 * Counts only while `tripId` is the journey's. Read the rules with `rulesOf`.
 * Later features add optional fields here, each with a default in `cleanVoyage`.
 */
export interface Voyage {
  tripId: string
  rules: Rules
  /** The edition of the road this flight set out on (`ROAD_EDITION`); absent means the first. */
  edition?: number
  /** What the load left of the engine's acceleration when it set out. Absent means all of it. See `loadedShip`. */
  pullShare?: number
  /** What the autopilot holds on open road on this flight, as `Journey.cruise`; absent means the standard speed. */
  cruise?: number
  /** Credits the player has set aside for approved services on this trip. */
  reserved?: number
  /** Metered fuel. See `fuelService`. */
  fuel?: VoyageFuel
  /** Set by a collision, and from then on the flight goes no further. See `incidentService`. */
  incident?: VoyageIncident
}

/** A collision on the flight under way. */
export interface VoyageIncident {
  record: Incident
  /** Real time since, pauses left out, in ms: how far the recovery has got. */
  ms: number
}

/** What a collision came to, as shown to the player and kept for the insurer and the ledger. See `recoveryService`. */
export interface RecoveryReport {
  /** The incident's. */
  id: string
  /** Without its evidence. */
  incident: Incident
  port: string
  destination: string
  /** Towed on to the destination rather than back. */
  onward: boolean
  towLy: number
  days: number
  /** The day the ship was docked. */
  day: number
  statement: IncidentStatement
  claim: ClaimSettlement
  /** Of `claim.remaining`: taken now, and left as a debt. */
  paid: number
  owed: number
  /** Every delivery promised at the time. `short` is what the collision took from its load. */
  contracts: {
    id: string
    title: string
    commodityId: CommodityId
    destination: string
    deadlineDay: number
    daysLeft: number
    failed: boolean
    short: number
  }[]
}

/** A refuelling stop approved with the trip. */
export interface FuelStop {
  exitId: string
  name: string
  /** Whole units, the price of one, and the bill. */
  units: number
  price: number
  cost: number
  /** Pumped and paid for, or no longer needed. */
  done?: boolean
}

/** Metered fuel on the flight under way. What is aboard is worked out from this: `readFuel`. */
export interface VoyageFuel {
  /** Units the whole road takes at cruise, fixed at departure. */
  need: number
  /** Everything put in the tank: aboard at departure, and bought since. */
  filled: number
  /** Metres' worth of fuel burned beyond cruise, by flying fast. */
  effort: number
  /** Metres covered with nothing in the tank: gliding to the shoulder, or under tow. They burn nothing. */
  coasted?: number
  /** `ship.propulsionUnits` as last written, to notice fuel an older build has sold. */
  spare: number
  stops: FuelStop[]
  /** The player wants to stay at the next planned stop, rather than fill up and go. */
  stay?: boolean
}

export type LedgerKind =
  /** Running costs and earnings. */
  | 'service'
  | 'equipment'
  | 'travel'
  | 'fine'
  | 'wages'
  /** Not earned: kept out of winning. */
  | 'incident'
  | 'claim'
  | 'premium'
  | 'loan'
  | 'sale'

/** One thing paid for or paid out, once. See `ledgerService`. */
export interface LedgerEntry {
  /** From `ledgerId`: the same event is always the same id. */
  id: string
  kind: LedgerKind
  day: number
  /** What reached the player. Negative is a charge. */
  amount: number
  /** One short line for a report. */
  text: string
  /** The trip it belongs to, if any. */
  tripId?: string
  /** Units of fuel bought, and the price of one. */
  units?: number
  price?: number
}

export interface Ledger {
  /** The latest, oldest first. */
  entries: LedgerEntry[]
  /** Marks of older ones, so that none can happen again. */
  settled: string[]
  /** What claims, loans, sales and incidents have added to net worth between them. */
  windfall: number
}

/** Money owed. Counts against net worth, so borrowing never makes a player richer. */
export interface Debt {
  /** From `ledgerId`. */
  id: string
  kind: 'loan' | 'bill'
  /** Who to, for the player. */
  lender: string
  /** Credits still to pay, interest to date included. */
  owed: number
  /** The day it was taken on. */
  day: number
  /** Payments made on it, which keeps their ids apart. */
  payments?: number
  /** A loan's terms and where it has got to. See `hardshipService`. */
  principal?: number
  /** Charged on what is owed, each period. */
  rate?: number
  /** Principal due each period. */
  instalment?: number
  dueDay?: number
  /** Interest added so far. Never passes its cap. */
  interest?: number
  missed?: number
}

/** What the way back from debt remembers. See `hardshipService`. */
export interface Hardship {
  /** Company jobs taken and loans ever given: keeps ids apart. */
  jobs: number
  loans: number
  /** Set only while a company job's days pass, so that no bill falls due in them. */
  working?: boolean
  /** The debt when the pilot signed on, which sets the least each job clears. */
  signedOn?: number
}

/** Recent daily prices by planet and commodity, oldest first. See `priceHistoryService`. */
export interface PriceHistory {
  /** The day of the newest price. */
  day: number
  prices: Partial<Record<string, Partial<Record<CommodityId, number[]>>>>
}

export interface GameState {
  version: number
  /**
   * Counts up with every save. With `createdAt` it says whether a stored save
   * is the one this copy was loaded from, or whether another tab or device has
   * moved it on.
   */
  revision: number
  createdAt: number
  updatedAt: number
  day: number
  credits: number
  planetId: string
  ship: Ship
  cargo: Cargo
  costBasis: Partial<Record<CommodityId, number>>
  markets: Markets
  /** Absent until a day has passed. */
  priceHistory?: PriceHistory
  /**
   * Market events currently running anywhere in the sector, newest span
   * included. Only active events are kept: each is dropped the day after it
   * expires, so this never grows into a schedule of future events.
   */
  activeEvents: MarketEvent[]
  /**
   * Every contract still live: those on offer at the current planet and those
   * the player has accepted. Both are bounded (`MAX_AVAILABLE_CONTRACTS`,
   * `MAX_ACTIVE_CONTRACTS`) and both are refilled as days advance, so this is
   * a handful of objects rather than a history.
   */
  contracts: Contract[]
  /**
   * An encounter waiting to be resolved, or null. Non-null means the ship is
   * mid-jump: no second journey can start, and no other action can be taken,
   * until this is settled.
   */
  pendingEncounter: PendingEncounter | null
  /**
   * A highway flight under way, or null when docked. As with an encounter, no
   * other journey can start and nothing can be traded until it is over.
   */
  journey: Journey | null
  /**
   * What has been bought at stops on the flight under way. Emptied when it
   * docks. Kept beside the journey rather than in it: see `serviceStop`.
   */
  receipts: (FuelReceipt | RepairReceipt)[]
  /** The expansion's part of the flight under way, or null. */
  voyage: Voyage | null
  /** Everything settled outside the market. */
  ledger: Ledger
  debts: Debt[]
  /** Policies and claims. Absent until the first policy is bought. See `insuranceService`. */
  insurance?: Insurance
  /** Absent until a loan or a company job is taken. */
  hardship?: Hardship
  /** Collisions recovered from, latest last. */
  recoveries?: RecoveryReport[]
  /** A port the player means to look at next. A note to self; it does nothing. */
  markedPlanetId: string | null
  stats: Stats
  log: LogEntry[]
}