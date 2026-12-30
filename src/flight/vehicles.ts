import { hashString } from '../utils/hash'

/**
 * What is on the road (#45): the designs traffic is made of, who runs them and
 * which world sends which.
 *
 * A vehicle still has one of the five `kind`s, and the kind alone decides how
 * it is flown: its speed, its lane, how closely it follows. A model is what
 * that kind looks like on this vehicle: its size, its trailers, its cargo, its
 * maker and its owner. No model is longer than its kind, so nothing about the
 * traffic's timing changes with the fleet.
 *
 * Everything here is worked out from the journey seed and the vehicle's own
 * id. It is the same at any graphics setting, and nothing is saved.
 */

/** Mirrors `VehicleKind` in traffic.ts, which builds on this file. */
type Kind = 'bulk' | 'freighter' | 'liner' | 'courier' | 'tug'

/** What a pilot would call it at a glance. One silhouette or symbol each in the lightweight view. */
export type VehicleClass =
  | 'bike'
  | 'car'
  | 'van'
  | 'truck'
  | 'road-train'
  | 'tanker'
  | 'passenger'
  | 'oversize'
  | 'military'
  | 'yacht'
  | 'police'
  | 'rescue'
  | 'maintenance'
  | 'tug'

/** The small fast ones that come up from behind (#205). */
export type SmallFast = 'space-bike' | 'sports-car' | 'racer' | 'express-van'

export type VehicleModelId =
  | 'runabout'
  | 'coupe'
  | 'shuttle'
  | 'courier'
  | 'patrol-cruiser'
  | 'van'
  | 'box-hauler'
  | 'reefer'
  | 'container-rig'
  | 'flatbed'
  | 'rescue-tender'
  | 'convoy-carrier'
  | 'bulk-carrier'
  | 'ore-train'
  | 'ore-double'
  | 'tanker'
  | 'gas-train'
  | 'oversize-load'
  | 'maintenance-rig'
  | 'armoured-transport'
  | 'liner'
  | 'coach'
  | 'commuter-bus'
  | 'yacht'
  | 'tug'
  | 'pilot-boat'
  // The second fleet (#157): journeys that set out before it never meet these.
  | 'car-transporter'
  | 'tipper'
  | 'twin-tanker'
  | 'pipe-carrier'
  | 'long-nose'
  | 'curtain-sider'
  | 'city-truck'
  | 'pickup'
  | 'space-car'
  // The small fast ones (#205).
  | SmallFast

/** One rigid body, in metres. */
export interface UnitSize {
  length: number
  width: number
  height: number
}

export interface VehicleModel {
  id: VehicleModelId
  name: string
  /** The kind that flies it. */
  kind: Kind
  class: VehicleClass
  /** The powered unit at the front, or the whole vehicle when it pulls nothing. */
  body: UnitSize
  /** What it pulls, front to back. Each is hitched `hitch` metres behind the unit ahead. */
  trailers: readonly UnitSize[]
  hitch: number
  /** What it carries, for a view that shows a load. */
  cargo: 'ore' | 'containers' | 'produce' | 'fuel' | 'gas' | 'machinery' | 'passengers' | 'troops' | null
  /** Who builds it: a mark for the hull. */
  maker: string
  /** Roof beacons, lit all the time it is on the road. */
  beacon: 'none' | 'amber' | 'blue' | 'red'
  /** How often it turns up among its kind where no world says otherwise. 0: only where a world asks for it. */
  common: number
  /** The first fleet it is part of. */
  since: FleetAge
}

/**
 * Which vehicles a journey meets: 1 is the fleet of journeys that set out
 * before #157, kept so that they meet what they set out with; 2 is that of
 * journeys from before #205; 3 is today's, with the small fast ones in it.
 */
export type FleetAge = 1 | 2 | 3

/** The road edition (`ROAD_EDITION` in route.ts) from which a journey meets the second fleet. */
export const FLEET_EDITION = 2
/** And the one from which it meets the small fast ones. */
export const SMALL_FAST_EDITION = 5

/** The fleet a road of this edition has on it. */
export const fleetAgeOf = (edition: number): FleetAge => (edition >= SMALL_FAST_EDITION ? 3 : edition >= FLEET_EDITION ? 2 : 1)

const rigid = (length: number, width: number, height: number): UnitSize => ({ length, width, height })
const model = (
  id: VehicleModelId,
  name: string,
  kind: Kind,
  cls: VehicleClass,
  body: UnitSize,
  rest: Partial<Pick<VehicleModel, 'trailers' | 'hitch' | 'cargo' | 'maker' | 'beacon' | 'common' | 'since'>> = {},
): VehicleModel => ({
  id,
  name,
  kind,
  class: cls,
  body,
  trailers: [],
  hitch: 0,
  cargo: null,
  maker: 'Halden',
  beacon: 'none',
  common: 1,
  since: 1,
  ...rest,
})

const ORE_TRAILER = rigid(28, 16, 13)
const GAS_TRAILER = rigid(40, 15, 15)

export const VEHICLE_MODELS: Readonly<Record<VehicleModelId, VehicleModel>> = {
  // Car-sized: quick, and small enough to see past.
  runabout: model('runabout', 'Runabout', 'courier', 'car', rigid(10, 7, 4), { maker: 'Pell', common: 2 }),
  coupe: model('coupe', 'Coupe', 'courier', 'car', rigid(13, 8, 4), { maker: 'Aurel', common: 1 }),
  shuttle: model('shuttle', 'Shuttle', 'courier', 'car', rigid(18, 9, 6), { maker: 'Pell', cargo: 'passengers', common: 2 }),
  courier: model('courier', 'Courier', 'courier', 'van', rigid(30, 11, 8), { maker: 'Nexa', cargo: 'containers', common: 2 }),
  'patrol-cruiser': model('patrol-cruiser', 'Patrol cruiser', 'courier', 'police', rigid(16, 9, 5), {
    maker: 'Kestrel',
    beacon: 'blue',
    common: 0,
  }),
  // Freight that keeps up a fair pace.
  van: model('van', 'Van', 'freighter', 'van', rigid(24, 11, 9), { maker: 'Pell', cargo: 'containers', common: 2 }),
  'box-hauler': model('box-hauler', 'Box hauler', 'freighter', 'truck', rigid(80, 18, 15), { cargo: 'containers', common: 3 }),
  reefer: model('reefer', 'Reefer', 'freighter', 'truck', rigid(72, 18, 15), { maker: 'Verdan', cargo: 'produce', common: 0 }),
  'container-rig': model('container-rig', 'Container rig', 'freighter', 'road-train', rigid(22, 14, 12), {
    trailers: [rigid(54, 16, 14)],
    hitch: 4,
    cargo: 'containers',
    maker: 'Korr',
    common: 2,
  }),
  flatbed: model('flatbed', 'Flatbed', 'freighter', 'truck', rigid(70, 18, 10), { cargo: 'machinery', maker: 'Korr', common: 1 }),
  'rescue-tender': model('rescue-tender', 'Rescue tender', 'freighter', 'rescue', rigid(36, 14, 11), {
    maker: 'Kestrel',
    beacon: 'red',
    common: 0,
  }),
  'convoy-carrier': model('convoy-carrier', 'Convoy carrier', 'freighter', 'military', rigid(70, 18, 13), {
    maker: 'Vorg',
    cargo: 'troops',
    common: 0,
  }),
  // The heavy end: slow, long and worth a second look before pulling out.
  'bulk-carrier': model('bulk-carrier', 'Bulk carrier', 'bulk', 'truck', rigid(120, 22, 18), { cargo: 'ore', common: 3 }),
  'ore-train': model('ore-train', 'Ore train', 'bulk', 'road-train', rigid(24, 15, 13), {
    trailers: [ORE_TRAILER, ORE_TRAILER, ORE_TRAILER],
    hitch: 4,
    cargo: 'ore',
    maker: 'Korr',
    common: 1,
  }),
  'ore-double': model('ore-double', 'Ore double', 'bulk', 'road-train', rigid(24, 15, 13), {
    trailers: [ORE_TRAILER, ORE_TRAILER],
    hitch: 4,
    cargo: 'ore',
    maker: 'Korr',
    common: 1,
  }),
  tanker: model('tanker', 'Tanker', 'bulk', 'tanker', rigid(110, 20, 18), { cargo: 'fuel', maker: 'Vorg', common: 2 }),
  'gas-train': model('gas-train', 'Gas train', 'bulk', 'tanker', rigid(24, 15, 13), {
    trailers: [GAS_TRAILER, GAS_TRAILER],
    hitch: 4,
    cargo: 'gas',
    maker: 'Vorg',
    common: 1,
  }),
  'oversize-load': model('oversize-load', 'Oversize load', 'bulk', 'oversize', rigid(120, 28, 20), {
    cargo: 'machinery',
    beacon: 'amber',
    common: 0,
  }),
  'maintenance-rig': model('maintenance-rig', 'Maintenance rig', 'bulk', 'maintenance', rigid(44, 16, 12), {
    maker: 'Kestrel',
    beacon: 'amber',
    common: 0,
  }),
  'armoured-transport': model('armoured-transport', 'Armoured transport', 'bulk', 'military', rigid(90, 20, 15), {
    maker: 'Vorg',
    cargo: 'troops',
    common: 0,
  }),
  // People.
  liner: model('liner', 'Liner', 'liner', 'passenger', rigid(100, 22, 16), { maker: 'Aurel', cargo: 'passengers', common: 3 }),
  coach: model('coach', 'Coach', 'liner', 'passenger', rigid(45, 14, 10), { maker: 'Pell', cargo: 'passengers', common: 2 }),
  'commuter-bus': model('commuter-bus', 'Commuter bus', 'liner', 'passenger', rigid(30, 12, 9), {
    maker: 'Pell',
    cargo: 'passengers',
    common: 0,
  }),
  yacht: model('yacht', 'Yacht', 'liner', 'yacht', rigid(55, 16, 10), { maker: 'Aurel', common: 0 }),
  // Port craft.
  tug: model('tug', 'Port tug', 'tug', 'tug', rigid(25, 14, 10), { maker: 'Korr', beacon: 'amber', common: 3 }),
  'pilot-boat': model('pilot-boat', 'Pilot boat', 'tug', 'tug', rigid(16, 9, 6), { maker: 'Kestrel', beacon: 'amber', common: 1 }),
  // New trucks. `common` is 0: how often each turns up is set in `SECOND_WEIGHTS`.
  'car-transporter': model('car-transporter', 'Car transporter', 'freighter', 'truck', rigid(78, 17, 16), { cargo: 'machinery', maker: 'Korr', common: 0, since: 2 }),
  tipper: model('tipper', 'Tipper', 'freighter', 'truck', rigid(56, 18, 14), { cargo: 'ore', maker: 'Korr', common: 0, since: 2 }),
  'twin-tanker': model('twin-tanker', 'Twin tanker', 'bulk', 'tanker', rigid(104, 24, 17), { cargo: 'fuel', maker: 'Vorg', common: 0, since: 2 }),
  'pipe-carrier': model('pipe-carrier', 'Pipe carrier', 'bulk', 'truck', rigid(116, 20, 17), { cargo: 'machinery', common: 0, since: 2 }),
  'long-nose': model('long-nose', 'Long-nose rig', 'liner', 'road-train', rigid(34, 15, 14), {
    trailers: [rigid(58, 16, 15)],
    hitch: 4,
    cargo: 'produce',
    maker: 'Verdan',
    common: 0,
    since: 2,
  }),
  'curtain-sider': model('curtain-sider', 'Curtain-sider', 'liner', 'truck', rigid(64, 17, 15), { cargo: 'containers', maker: 'Nexa', common: 0, since: 2 }),
  'city-truck': model('city-truck', 'City truck', 'courier', 'truck', rigid(22, 11, 12), { cargo: 'containers', maker: 'Pell', common: 0, since: 2 }),
  pickup: model('pickup', 'Pickup', 'courier', 'truck', rigid(19, 10, 7), { cargo: 'machinery', maker: 'Halden', common: 0, since: 2 }),
  // One seat under a bubble.
  'space-car': model('space-car', 'Space car', 'courier', 'car', rigid(8, 6, 5), { maker: 'Aurel', common: 0, since: 2 }),
  // Small and fast. How often each turns up is set in `THIRD_WEIGHTS`.
  'space-bike': model('space-bike', 'Space bike', 'courier', 'bike', rigid(6, 3, 4), { maker: 'Kestrel', common: 0, since: 3 }),
  'sports-car': model('sports-car', 'Sports car', 'courier', 'car', rigid(12, 8, 3), { maker: 'Aurel', common: 0, since: 3 }),
  racer: model('racer', 'Racer', 'courier', 'car', rigid(15, 9, 4), { maker: 'Vorg', common: 0, since: 3 }),
  'express-van': model('express-van', 'Express van', 'courier', 'van', rigid(17, 8, 7), { maker: 'Nexa', cargo: 'containers', common: 0, since: 3 }),
}

/** Bumper to bumper, trailers and hitches included. */
export function modelLength(m: VehicleModel): number {
  return m.trailers.reduce((sum, trailer) => sum + m.hitch + trailer.length, m.body.length)
}

/** The widest and tallest any part of it is. */
export const modelWidth = (m: VehicleModel): number => Math.max(m.body.width, ...m.trailers.map((t) => t.width))
export const modelHeight = (m: VehicleModel): number => Math.max(m.body.height, ...m.trailers.map((t) => t.height))

// --- Who runs them ----------------------------------------------------------

export interface Livery {
  id: string
  /** The name on the hull. */
  name: string
  /** The world it trades from; null for a service that works every road. */
  world: string | null
  /** Hull and stripe colours. A view may restyle them; the pairing is what identifies the owner. */
  paint: [string, string]
}

const livery = (id: string, name: string, world: string | null, paint: [string, string]): Livery => ({ id, name, world, paint })

/** The services that are the same on every road. */
export const SERVICE_LIVERIES = {
  patrol: livery('patrol', 'Space Patrol', null, ['#e8eef7', '#1f5fd0']),
  rescue: livery('rescue', 'Highway Rescue', null, ['#f4f1e8', '#d23a2e']),
  highways: livery('highways', 'Highway Authority', null, ['#f2b632', '#2a2f38']),
  defence: livery('defence', 'Colonial Defence', null, ['#5b6652', '#2f362b']),
} as const

/** The carriers of each world, the best known first. */
export const WORLD_LIVERIES: Readonly<Record<string, readonly Livery[]>> = {
  eden: [
    livery('eden-verdan', 'Verdan Cold Chain', 'eden', ['#e9f2e4', '#3f9b4b']),
    livery('eden-granary', 'Granary Line', 'eden', ['#d9c98f', '#5a7d2a']),
  ],
  ironreach: [
    livery('ironreach-korr', 'Korr Ore', 'ironreach', ['#b5652b', '#2c2c30']),
    livery('ironreach-ringworks', 'Ringworks Haulage', 'ironreach', ['#8c8f96', '#e0a21b']),
  ],
  straton: [
    livery('straton-metro', 'Straton Metro', 'straton', ['#f3f5f8', '#2aa7c9']),
    livery('straton-skylane', 'Skylane', 'straton', ['#2b3550', '#f0f3fa']),
    livery('straton-private', 'Private', 'straton', ['#c9ccd3', '#7a7f8a']),
  ],
  nextera: [
    livery('nextera-nexa', 'Nexa Express', 'nextera', ['#101826', '#33e0c2']),
    livery('nextera-pulse', 'Pulse Couriers', 'nextera', ['#f5f6fa', '#e83e8c']),
  ],
  aurelia: [
    livery('aurelia-aurel', 'Aurel Lines', 'aurelia', ['#f7f1df', '#c8a24a']),
    livery('aurelia-grand', 'Grand Circuit', 'aurelia', ['#1d2a44', '#c8a24a']),
  ],
  korbant: [
    livery('korbant-deepvein', 'Deepvein Minerals', 'korbant', ['#6f5a43', '#e3b23c']),
    livery('korbant-longhaul', 'Longhaul Rail', 'korbant', ['#3a3f47', '#c4552d']),
  ],
  vorgon: [
    livery('vorgon-vorg', 'Vorg Fuels', 'vorgon', ['#d7d9dd', '#d64a1f']),
    livery('vorgon-cinder', 'Cinder Gas', 'vorgon', ['#2f3238', '#f08a24']),
  ],
  drax: [
    livery('drax-outpost', 'Outpost Supply', 'drax', ['#8a8f7a', '#3d4136']),
    livery('drax-seven', 'Seven Local', 'drax', ['#b9b4a6', '#7b4a2e']),
  ],
  telos: [
    livery('telos-harvest', 'Telos Harvest', 'telos', ['#f1e7c8', '#d9822b']),
    livery('telos-orchard', 'Orchard Freight', 'telos', ['#e4efe0', '#8a3b2f']),
  ],
}

/** One more carrier for each world, on the road since the second fleet. */
const NEWCOMERS: Readonly<Record<string, Livery>> = {
  eden: livery('eden-meadow', 'Meadow Milk', 'eden', ['#8fc7e8', '#f8f4e3']),
  ironreach: livery('ironreach-anvil', 'Anvil Freight', 'ironreach', ['#7a1f1f', '#d8d2c4']),
  straton: livery('straton-night', 'Nightline', 'straton', ['#5b2a86', '#ffd23f']),
  nextera: livery('nextera-volt', 'Volt Parcel', 'nextera', ['#d7ff3f', '#1b2233']),
  aurelia: livery('aurelia-ivory', 'Ivory Carriage', 'aurelia', ['#7d1f4a', '#f3d9a4']),
  korbant: livery('korbant-redrock', 'Redrock Carriers', 'korbant', ['#d9542b', '#f6e7cb']),
  vorgon: livery('vorgon-slag', 'Slag & Sons', 'vorgon', ['#475a3a', '#ffcf33']),
  drax: livery('drax-frontier', 'Frontier Post', 'drax', ['#35566b', '#e6a15a']),
  telos: livery('telos-salt', 'Saltwind Co-op', 'telos', ['#0f7c82', '#f4efe2']),
}

/** Owner-drivers, seen on every road. */
const INDEPENDENTS: readonly Livery[] = [
  livery('own-comet', 'Big Comet', null, ['#c4122f', '#ffd166']),
  livery('own-mabel', 'Old Mabel', null, ['#2f6f4e', '#f1d9a0']),
  livery('own-drift', 'Blue Drifter', null, ['#1f4fa8', '#e9eef8']),
  livery('own-sunny', 'Sunny Side', null, ['#ffb703', '#7a3b10']),
  livery('own-ghost', 'Grey Ghost', null, ['#6d7480', '#111418']),
  livery('own-rosie', 'Rosie Hauls', null, ['#e86f9a', '#3b1f4a']),
]

/** Space cars, bikes and racers are their pilots' own, and loud about it. */
const SPORTS: readonly Livery[] = [
  livery('car-cherry', 'Cherry', null, ['#ff2e3f', '#ffffff']),
  livery('car-lemon', 'Zest', null, ['#ffe135', '#14181f']),
  livery('car-lime', 'Dart', null, ['#5cff6a', '#15404a']),
  livery('car-sky', 'Skip', null, ['#28d7ff', '#ff5ec4']),
  livery('car-tango', 'Tango', null, ['#ff7a00', '#22264a']),
]

export const LIVERIES: Readonly<Record<string, Livery>> = Object.fromEntries(
  [
    ...Object.values(SERVICE_LIVERIES),
    ...Object.values(WORLD_LIVERIES).flat(),
    ...Object.values(NEWCOMERS),
    ...INDEPENDENTS,
    ...SPORTS,
  ].map((l) => [l.id, l]),
)

// --- Which world sends what -------------------------------------------------

export interface Fleet {
  /** Weights that replace a model's usual one near this world. Models of a kind are chosen among by weight. */
  prefers: Partial<Record<VehicleModelId, number>>
  /** What a convoy from here is made of, by the kind the port's profile gives it. */
  convoy: Partial<Record<'bulk' | 'freighter', VehicleModelId>>
  /** The share of this world's convoys that are a military one instead. */
  military: number
}

const FLEET: Fleet = { prefers: {}, convoy: {}, military: 0.1 }

/** Told apart by what they send: commuters round Straton, ore trains round Ironreach, light local traffic at Drax-7. */
export const FLEETS: Readonly<Record<string, Fleet>> = {
  eden: { prefers: { reefer: 5, 'box-hauler': 1, van: 2 }, convoy: { freighter: 'reefer' }, military: 0.05 },
  ironreach: {
    prefers: { 'ore-train': 5, 'ore-double': 3, 'bulk-carrier': 2, tanker: 0, 'gas-train': 0, 'maintenance-rig': 1 },
    convoy: { bulk: 'ore-train', freighter: 'flatbed' },
    military: 0.05,
  },
  straton: {
    prefers: { runabout: 6, coupe: 4, shuttle: 4, courier: 1, 'commuter-bus': 5, coach: 3, liner: 1, van: 4, 'patrol-cruiser': 1 },
    convoy: { freighter: 'box-hauler', bulk: 'bulk-carrier' },
    military: 0,
  },
  nextera: {
    prefers: { courier: 6, shuttle: 2, coupe: 2, runabout: 1, 'patrol-cruiser': 1, van: 3 },
    convoy: { freighter: 'container-rig' },
    military: 0.05,
  },
  aurelia: {
    prefers: { liner: 5, yacht: 3, coach: 2, coupe: 3, runabout: 1 },
    convoy: { freighter: 'box-hauler', bulk: 'bulk-carrier' },
    military: 0,
  },
  korbant: {
    prefers: { 'ore-train': 6, 'ore-double': 2, 'bulk-carrier': 2, tanker: 0, 'gas-train': 0, 'oversize-load': 1, flatbed: 3 },
    convoy: { bulk: 'ore-train', freighter: 'flatbed' },
    military: 0.1,
  },
  vorgon: {
    prefers: { tanker: 6, 'gas-train': 4, 'bulk-carrier': 1, 'ore-train': 0, 'ore-double': 0, 'rescue-tender': 1 },
    convoy: { bulk: 'tanker', freighter: 'container-rig' },
    military: 0.3,
  },
  drax: {
    prefers: { van: 6, runabout: 4, shuttle: 2, courier: 1, 'box-hauler': 1, coach: 2, liner: 0, 'bulk-carrier': 1, 'ore-double': 1, 'ore-train': 0 },
    convoy: { freighter: 'convoy-carrier', bulk: 'armoured-transport' },
    military: 0.5,
  },
  telos: {
    prefers: { reefer: 3, flatbed: 2, van: 3, 'box-hauler': 2 },
    convoy: { freighter: 'reefer' },
    military: 0.05,
  },
}

const fleetOf = (world: string | null): Fleet => (world !== null && FLEETS[world]) || FLEET

/** How often each design turns up in the second fleet, where no world says otherwise. */
const SECOND_WEIGHTS: Partial<Record<VehicleModelId, number>> = {
  // Couriers: half little trucks and half cars, the space car among them.
  'city-truck': 3, pickup: 2.5, courier: 3, runabout: 3, coupe: 2, shuttle: 2, 'space-car': 2.5,
  // Freight.
  van: 2, 'box-hauler': 3, 'container-rig': 2, flatbed: 1.5, 'car-transporter': 2, tipper: 2,
  // Heavy.
  'bulk-carrier': 2, 'ore-train': 1, 'ore-double': 1, tanker: 1.5, 'gas-train': 1, 'twin-tanker': 1.5, 'pipe-carrier': 1.5,
  // What runs at a liner's pace: rigs far more often than coaches.
  'long-nose': 4, 'curtain-sider': 3.5, liner: 0.7, coach: 0.6,
}

/** What each world sends more or less of in the second fleet. */
const SECOND_PREFERS: Readonly<Record<string, Fleet['prefers']>> = {
  eden: { reefer: 5, 'box-hauler': 1, tipper: 1 },
  ironreach: { 'ore-train': 5, 'ore-double': 3, tanker: 0, 'gas-train': 0, 'twin-tanker': 0, 'maintenance-rig': 0.5, tipper: 4 },
  straton: { runabout: 6, coupe: 4, shuttle: 4, 'space-car': 4, 'commuter-bus': 2.5, coach: 1.5, van: 4, 'patrol-cruiser': 0.5 },
  nextera: { courier: 8, 'space-car': 4, coupe: 3, 'patrol-cruiser': 0.5, van: 3, 'container-rig': 4 },
  aurelia: { liner: 3, yacht: 1.5, coach: 1.5, coupe: 4, 'car-transporter': 4 },
  korbant: { 'ore-train': 6, 'ore-double': 2, tanker: 0, 'gas-train': 0, 'twin-tanker': 0, 'oversize-load': 1, flatbed: 3, tipper: 4, 'pipe-carrier': 3 },
  vorgon: { tanker: 4, 'gas-train': 3, 'twin-tanker': 4, 'ore-train': 0, 'ore-double': 0, 'rescue-tender': 0.5, 'pipe-carrier': 2 },
  drax: { van: 6, pickup: 7, runabout: 4, 'bulk-carrier': 1, 'ore-double': 1, 'ore-train': 0, liner: 0, coach: 1 },
  telos: { reefer: 3, flatbed: 2, van: 3, 'long-nose': 7 },
}

/** How often each of the small fast ones turns up in the third fleet. The rest of it is the second's. */
const THIRD_WEIGHTS: Readonly<Record<SmallFast, number>> = { 'space-bike': 4, 'sports-car': 3.5, racer: 2.5, 'express-van': 3 }

/** What each world sends more or less of among them. */
const THIRD_PREFERS: Readonly<Record<string, Partial<Record<SmallFast, number>>>> = {
  ironreach: { 'space-bike': 6, racer: 1 },
  straton: { 'sports-car': 6, 'space-bike': 5 },
  nextera: { 'express-van': 8, racer: 4 },
  aurelia: { 'sports-car': 7, 'space-bike': 2 },
  drax: { 'space-bike': 8, 'sports-car': 1, racer: 1 },
  telos: { 'express-van': 5, racer: 1.5 },
}

export const SMALL_FAST = Object.keys(THIRD_WEIGHTS) as readonly SmallFast[]
export const isSmallFast = (id: string | undefined): id is SmallFast => id !== undefined && id in THIRD_WEIGHTS

/** A number from 0 up to 1 for a key: the same key, the same number. */
const chance = (key: string): number => (hashString(key) % 100_000) / 100_000

/**
 * The model for a vehicle of a kind from a world. `key` is anything that names
 * the vehicle for good, such as the journey seed with its place in the traffic:
 * the same key always gives the same model.
 */
export function pickModel(kind: Kind, world: string | null, key: string, age: FleetAge = 1): VehicleModelId {
  const prefers: Fleet['prefers'] =
    age === 1 ? fleetOf(world).prefers : world === null ? {} : { ...SECOND_PREFERS[world], ...THIRD_PREFERS[world] }
  const among = (Object.values(VEHICLE_MODELS) as VehicleModel[]).filter((m) => m.kind === kind && m.since <= age)
  const weights = among.map((m) => prefers[m.id] ?? (age === 1 ? undefined : isSmallFast(m.id) ? THIRD_WEIGHTS[m.id] : SECOND_WEIGHTS[m.id]) ?? m.common)
  return byWeight(among.map((m) => m.id), weights, chance(`model:${key}`))
}

/** One of the small fast ones, for a road that sends some on purpose. The same key always gives the same one. */
export function pickSmallFast(world: string | null, key: string): SmallFast {
  const prefers = (world !== null && THIRD_PREFERS[world]) || {}
  return byWeight(SMALL_FAST, SMALL_FAST.map((id) => prefers[id] ?? THIRD_WEIGHTS[id]), chance(`small:${key}`))
}

/** `at` is from 0 up to 1. */
function byWeight<T>(among: readonly T[], weights: readonly number[], at: number): T {
  const total = weights.reduce((sum, w) => sum + w, 0)
  if (total <= 0) return among[0]
  let r = at * total
  for (let i = 0; i < among.length; i++) {
    if (r < weights[i]) return among[i]
    r -= weights[i]
  }
  return among[among.length - 1]
}

/** What a whole convoy from a world is made of: its trade, or now and then the military. */
export function pickConvoyModel(kind: 'bulk' | 'freighter', world: string | null, key: string): VehicleModelId {
  // Convoys are trucks in either fleet, and stay as they were.
  const fleet = fleetOf(world)
  if (chance(`convoy:${key}`) < fleet.military) return kind === 'bulk' ? 'armoured-transport' : 'convoy-carrier'
  return fleet.convoy[kind] ?? (kind === 'bulk' ? 'bulk-carrier' : 'box-hauler')
}

/** Who runs a vehicle: a service's own colours, or one of its world's carriers. */
export function pickLivery(modelId: VehicleModelId, world: string | null, key: string, age: FleetAge = 1): string {
  const cls = VEHICLE_MODELS[modelId].class
  if (cls === 'police') return SERVICE_LIVERIES.patrol.id
  if (cls === 'rescue') return SERVICE_LIVERIES.rescue.id
  if (cls === 'maintenance' || cls === 'tug') return SERVICE_LIVERIES.highways.id
  if (cls === 'military') return SERVICE_LIVERIES.defence.id
  const carriers = (world !== null && WORLD_LIVERIES[world]) || null
  if (!carriers) return SERVICE_LIVERIES.highways.id
  const r = chance(`livery:${key}`)
  if (age !== 1) {
    if (modelId === 'space-car' || modelId === 'space-bike' || modelId === 'sports-car' || modelId === 'racer') return SPORTS[Math.floor(r * SPORTS.length)].id
    // The world's own three or four carriers, and one in three an owner-driver.
    const local = [...carriers, NEWCOMERS[world!]]
    if (r < 2 / 3) return local[Math.floor((r * 3 * local.length) / 2)].id
    return INDEPENDENTS[Math.floor((r - 2 / 3) * 3 * INDEPENDENTS.length)].id
  }
  // The best known carrier runs about half of what a world sends.
  return carriers[r < 0.5 ? 0 : 1 + Math.floor(((r - 0.5) * 2) * (carriers.length - 1))].id
}

// --- A vehicle's parts on the road -------------------------------------------

/** One rigid part of a vehicle on the road: the tractor first, then each trailer. */
export interface VehicleUnit extends UnitSize {
  /** Metres from the vehicle's middle to this part's middle, positive ahead. */
  offset: number
  /** Metres across the road, on the scale of the lane centres. A trailer lags its tractor through a lane change. */
  lateral: number
}

/** The parts of a model, all in line at `lateral`. Offsets are from the middle of the whole vehicle. */
export function unitsOf(m: VehicleModel, lateral: number): VehicleUnit[] {
  let front = modelLength(m) / 2
  const units: VehicleUnit[] = []
  for (const part of [m.body, ...m.trailers]) {
    units.push({ ...part, offset: front - part.length / 2, lateral })
    front -= part.length + m.hitch
  }
  return units
}

/**
 * Draws each trailer after the unit ahead of it, the way a hitch does: the
 * further the vehicle has travelled, the nearer each trailer is to the line of
 * the one in front. Stopped, nothing moves. Changes `units` in place.
 */
export function trackTrailers(units: VehicleUnit[], lateral: number, travelled: number): void {
  if (units.length === 0) return
  units[0].lateral = lateral
  for (let i = 1; i < units.length; i++) {
    const ahead = units[i - 1]
    const unit = units[i]
    const reach = ahead.offset - unit.offset
    const off = ahead.lateral - unit.lateral
    unit.lateral = Math.abs(off) < 0.02 ? ahead.lateral : unit.lateral + off * (1 - Math.exp(-Math.max(0, travelled) / reach))
  }
}

/** How far out of line the worst trailer is, in metres. */
export const trailerSwing = (units: readonly VehicleUnit[]): number =>
  units.reduce((worst, unit) => Math.max(worst, Math.abs(unit.lateral - units[0].lateral)), 0)

/** The hull width the lane rules were first written for. A wider part reaches a neighbouring lane sooner. */
const STANDARD_WIDTH = 20

/**
 * Whether any part of a vehicle is within `reach` of a lane's centre, where
 * `reach` is the figure for a standard hull. A train part-way through a lane
 * change is in both lanes until its last trailer has followed it across.
 */
export function reachesLane(
  v: { lateral: number; width?: number; units?: readonly VehicleUnit[] },
  centre: number,
  reach: number,
): boolean {
  if (!v.units) return Math.abs(v.lateral - centre) < reach + Math.max(0, (v.width ?? STANDARD_WIDTH) - STANDARD_WIDTH) / 2
  return v.units.some((unit) => Math.abs(unit.lateral - centre) < reach + Math.max(0, unit.width - STANDARD_WIDTH) / 2)
}
