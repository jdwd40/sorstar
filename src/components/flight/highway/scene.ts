import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  Color,
  DirectionalLight,
  Euler,
  FogExp2,
  Group,
  HemisphereLight,
  Mesh,
  MeshBasicMaterial,
  PerspectiveCamera,
  PlaneGeometry,
  PointLight,
  Points,
  PointsMaterial,
  Quaternion,
  Scene,
  TorusGeometry,
  Vector3,
  WebGLRenderer,
  type Object3D,
} from 'three'
import { PLANET_MAP } from '../../../data/gameData'
import { crossingAt, heightAt, highwayFor, laneCentre, type FlightReadout, type FlightRoute, type RouteSign } from '../../../flight'
import { rigOf, type Bay, type Rig, type ShipLook } from '../../hangar/hulls'
import { buildShip, type ShipModel } from '../../hangar/shipModel'
import { planetStyle } from '../../ui/planetStyle'
import { Horizon, ORDER } from './horizon'
import { Kit, sequence } from './kit'
import { Mirrors } from './mirrors'
import { MIRROR_PACE, mirrorSpots, type MirrorSpot } from './mirrorSpots'
import type { MirrorQuality } from './viewPrefs'
import type { PortLife } from './portLife'
import { buildPort } from './ports'
import { createRoadPath, type RoadPath, type RoadPoint } from './roadPath'
import { LAMP_GAP, RoadSections } from './roadSections'
import { smooth } from './roadShape'
import { boardHeight, gantry as keepLeftGantry, roadWorks, routeBoards, BOARD_ROOM } from './roadWorks'
import { stageScenery } from './stages'
import { Towers } from './towers'
import type { Way } from './vehicles'
import { AIR } from './veil'
import { WorldPicture } from './worldPicture'
import { worldLook } from './worlds'
import { newStrain, strained, type Strain } from '../viewChoice'

export type CameraMode = 'chase' | 'forward'

/** More pixels than this cost more than they show. */
const MAX_PIXEL_RATIO = 1.5
const SPACE = '#050814'
/** Further than this between frames is a reload or a catch-up: cut, do not swoop. */
const CUT_METRES = 400
const CRUISE = 240

/** Metres from the ship to the camera behind it, and how much further back it hangs on the open road. */
const ARM = 38
const ARM_OUT = 9
/** How far it looks down, in radians, and how much more on the open road: over the load to the cab. */
const ABOVE = 0.24
const ABOVE_OUT = 0.09
/** How far ahead of the ship it looks while it faces forward. */
const AHEAD = 26
/**
 * How much more than it really does the cab turns into a lane change, which at
 * these speeds would hardly show, and the most it turns. Each box of the trailer
 * comes into line over this many metres, and as many seconds standing still.
 */
const STEER = 1.8
const MOST_STEER = 0.15
const COMES_ROUND = 85
const COMES_STRAIGHT = 0.7

const SUN = 2.6
const SKY = 1.1
const SKY_TONE = new Color('#a5b4fc')
/** How much of the light from the sky is in the colour of a world close by. */
const WORLD_SHARE = 0.55
/** How much of the sunlight is left in a tunnel, and how bright its lamps are. */
const TUNNEL_LIGHT = 0.3
const LAMP = 2200

/**
 * Every world is drawn this far off, and as much larger or smaller: the same to
 * look at, always in range, and always behind the towns beside the road.
 */
const WORLD_RANGE = 32_000
const STAR_RANGE = 40_000

/**
 * The lens. From the cab it is tighter than from outside, so that what is ahead
 * can be made out at the distance the autopilot keeps, but on a narrow screen
 * it still takes in the lanes on either hand.
 */
const CHASE_LENS = 58
const CAB_LENS = 46
const CAB_ACROSS = 56

/**
 * Scenery is first drawn this much later on a device that struggles, and the
 * great clouds of a quiet stretch, which are the dearest thing in the sky, not
 * at all. Signs, bridges, tunnels and ports are not scenery.
 */
const LATER = 0.45
const CLOUDS = 10_000

/** A door mirror stands this far out from the side of the cab and this far up, and looks this much outward and down, in radians: at the lane beside. */
const MIRROR_OUT = 1.4
const MIRROR_UP = 4.5
const MIRROR_TURN = 0.19
const MIRROR_DOWN = 0.085
/** Looking back, and in the one mirror of the view from outside: from this far behind the trailer, and this far up. */
const TAIL = 3
const TAIL_UP = 7

const DUST = 140
const DUST_RUN = 700

/**
 * The highway, drawn. It is given where the ship is and shows it: there is no
 * clock in here and nothing it does can move the flight.
 *
 * The ship's point on the centre line is always the scene's origin; the road
 * and the ports are placed around it from route distance each frame.
 */
export class HighwayScene {
  /** For other ships (#7). Position them with `place`, every frame. */
  readonly traffic = new Group()
  /** Called each frame before it is drawn, with the camera where it will be. */
  beforeRender?: (camera: Vector3) => void

  private readonly renderer: WebGLRenderer
  private readonly scene = new Scene()
  private readonly camera = new PerspectiveCamera(CHASE_LENS, 1, 0.5, 45_000)
  private readonly kit = new Kit(true)
  /** The ship has a hull of its own to show. */
  private readonly hull = new Kit(false, true)
  readonly path: RoadPath
  private readonly sections: RoadSections
  private readonly horizon: Horizon
  private readonly towers: Towers
  private readonly fog = new FogExp2(SPACE, AIR)
  private readonly ship: ShipModel
  private readonly rig: Rig
  /** How far each unit of the truck is turned out of the road's line: the cab, then its trailer. */
  private readonly steer: number[]
  private readonly landmarks: { distance: number; model: Object3D; range: number; lateral: number; scenery: boolean; approach?: (ahead: number) => void }[] = []
  private readonly names: { distance: number; model: Object3D }[] = []
  private thin = false
  private strain: Strain = newStrain()
  /** Called once, if the frames are too slow for all of the detail. */
  onStrain?: () => void
  private closed = false
  private painting: 'to do' | 'now' | 'done' = 'to do'
  /** The light of the world left and of the one ahead. */
  private readonly glows: [Color, Color]
  private readonly worlds: { distance: number; lateral: number; world: Group; hangs: Vector3; picture: WorldPicture }[] = []
  private readonly lives: { distance: number; life: PortLife }[] = []
  private readonly stars: Points
  private readonly dust: Points
  private readonly dustSeeds: { at: number; lateral: number; height: number }[] = []

  private readonly sun = new DirectionalLight('#fff4dc', SUN)
  private readonly sky = new HemisphereLight(SKY_TONE, '#1e1b2e', SKY)
  /** The nearest lamp of a tunnel, which is what passes over the hull. Only on roads that have one. */
  private readonly lamp: PointLight | null

  private centre: RoadPoint
  private mode: CameraMode = 'chase'
  private calm = false
  private look = { yaw: 0, pitch: 0, ahead: AHEAD }
  private lookingBack = false
  private readonly mirrors = new Mirrors()
  private quality: MirrorQuality = 'off'
  /** The mirrors have been made cheaper, to spare the picture ahead. */
  private spared = false
  private size = { width: 1, height: 1 }
  private drawn = { distance: NaN, lateral: 0, sway: 0, roll: 0, at: 0 }
  private stale = true
  private readonly aside = new Vector3()

  constructor(
    canvas: HTMLCanvasElement,
    private readonly route: FlightRoute,
    look: ShipLook,
  ) {
    // First, so a device without WebGL throws before anything needs freeing.
    this.renderer = new WebGLRenderer({ canvas, antialias: true, powerPreference: 'low-power' })
    const { kit, scene } = this
    this.path = createRoadPath(route)
    this.centre = this.path.at(0)

    scene.background = new Color(SPACE)
    scene.fog = this.fog
    this.horizon = new Horizon(kit, route, this.path.shape)
    this.towers = new Towers(kit, route, this.path, this.horizon.sky)
    scene.add(this.horizon.group, this.towers.group)
    this.sun.position.set(-0.7, 0.6, 0.55)
    scene.add(this.sky, this.sun)
    this.lamp = route.road.sections.some((section) => section.tunnel) ? new PointLight('#fde68a', 0, 220) : null
    if (this.lamp) scene.add(this.lamp)

    const from = PLANET_MAP[route.fromId]
    const to = PLANET_MAP[route.toId]
    const { road } = route
    const keepLeft = road.rules === 'keep-left'
    const lanes = (at: number) => (keepLeft ? this.path.shape.section(at).lanes : undefined)
    const berth = buildPort(kit, from, false, lanes(0))
    const dock = buildPort(kit, to, true, lanes(route.length))
    // A port stands on the ship's own lane there, beside the through lanes.
    const slip = laneCentre(road, road.slip)
    this.landmark(0, berth.model, Infinity, slip)
    this.landmark(route.length, dock.model, Infinity, slip)

    this.glows = [new Color(planetStyle(from).rim), new Color(planetStyle(to).rim)]
    for (const [port, distance, planet, way] of [
      [berth, 0, from, 'leaving'],
      [dock, route.length, to, 'arriving'],
    ] as const) {
      const { world, hangs } = port
      const picture = new WorldPicture(kit, planet.id, planetStyle(planet), world, hangs, worldLook(planet.id).sky[way][3])
      this.worlds.push({ distance, lateral: slip, world, hangs, picture })
      this.lives.push({ distance, life: port.life })
      // Part by part: an order given to a group would come before every order outside it.
      port.world.traverse((part) => {
        if (part instanceof Mesh) part.renderOrder = ORDER.world
      })
      scene.add(port.world)
    }

    this.sections = new RoadSections(
      kit,
      route,
      this.path,
      { from: berth.scatter, to: dock.scatter },
      { from: planetStyle(from).core, to: planetStyle(to).core },
      this.horizon.sky,
      this.towers.takes,
    )
    scene.add(this.sections.model, this.traffic)

    for (const sign of route.signs) this.buildSign(sign)
    this.buildRings(planetStyle(to).rim)
    for (const { distance, model, range, approach } of roadWorks(kit, route, this.path)) this.landmark(distance, model, range, 0, false, approach)
    for (const { distance, model, range } of stageScenery(kit, route)) this.landmark(distance, model, range, 0, true)

    this.ship = buildShip(this.hull, look)
    this.rig = rigOf(look)
    this.steer = [0, ...this.rig.boxes.map(() => 0)]
    scene.add(this.ship.model)

    this.stars = this.buildStars()
    this.dust = this.buildDust()
    scene.add(this.stars, this.dust)
  }

  /** Hangs the boards that name the road, clear of `others`. Once, before `prepare`. */
  nameRoad(others: readonly number[]): void {
    for (const { distance, model, range } of routeBoards(this.kit, this.route, this.path, others)) {
      this.landmark(distance, model, range)
      this.names.push({ distance, model })
    }
  }

  /** Takes down the ones beside `others`: the boards of a crash, which go up during the flight. */
  clearNames(others: readonly number[]): void {
    for (const { distance, model } of this.names) if (others.some((other) => Math.abs(other - distance) < BOARD_ROOM)) model.removeFromParent()
  }

  private landmark(distance: number, model: Object3D, range: number, lateral = 0, scenery = false, approach?: (ahead: number) => void): void {
    this.landmarks.push({ distance, model, range, lateral, scenery, approach })
    this.scene.add(model)
  }

  /** An overhead gantry with a lit board. The port's own board is the one that names it. */
  private buildSign(sign: RouteSign): void {
    const { kit } = this
    if (sign.distance <= 0) return
    const tone = sign.kind === 'limit' ? '#fde68a' : sign.kind === 'port' ? planetStyle(PLANET_MAP[sign.planetId]).rim : '#a5f3fc'
    const [small, large] =
      sign.kind === 'limit'
        ? ['LIMIT AHEAD', String(sign.speedLimit)]
        : sign.kind === 'port'
          ? ['PORT', PLANET_MAP[sign.planetId].name.toUpperCase()]
          : [this.route.road.outward < 0 ? 'KEEP LEFT' : 'KEEP RIGHT', sign.exitId.replace('exit-', 'EXIT ')]
    // Junction boards also carry the road's own shield line.
    const { code, name } = highwayFor(this.route.fromId, this.route.toId)
    const shield = sign.kind === 'exit' ? `${code} · ${name.toUpperCase()}` : null
    const board = kit.draw(512, 192, (g) => {
      g.fillStyle = '#0b1026'
      g.fillRect(0, 0, 512, 192)
      g.strokeStyle = tone
      g.lineWidth = 8
      g.strokeRect(8, 8, 496, 176)
      g.fillStyle = tone
      g.textAlign = 'center'
      g.font = '600 34px system-ui, sans-serif'
      g.fillText(shield ?? small, 256, 54, 470)
      g.font = `800 ${sign.kind === 'port' ? 52 : shield ? 84 : 104}px system-ui, sans-serif`
      g.fillText(large, 256, sign.kind === 'port' ? 126 : shield ? 134 : 154, 470)
      if (!shield) return
      g.font = '600 30px system-ui, sans-serif'
      g.fillText(small, 256, 172)
    })
    const [left, right] = this.path.edges(sign.distance)
    const face = kit.own(new MeshBasicMaterial({ map: board }))
    const panel = new Mesh(kit.own(new PlaneGeometry(48, 18)), face)
    if (this.route.rules === 'keep-left') {
      const gantry = keepLeftGantry(kit, this.path, sign.distance)
      panel.position.set((left + right) / 2, boardHeight(this.route, sign.distance), 1.6)
      gantry.add(panel)
      return this.landmark(sign.distance, gantry, 3200)
    }
    const parts = new Group()
    const steel = kit.paint('#475569')
    for (const x of [left - 9, right + 9]) kit.add(parts, kit.box, steel, [x, 14, 0], [2.4, 40, 2.4])
    kit.add(parts, kit.box, steel, [(left + right) / 2, 34, 0], [right - left + 18, 2.4, 2.4])
    const gantry = kit.bake(parts)
    panel.position.set((left + right) / 2, 44, 1.6)
    gantry.add(panel)
    this.landmark(sign.distance, gantry, 3200)
  }

  /** Great rings the road runs through. The last is in the port's own colour. */
  private buildRings(portTone: string): void {
    const { kit, route } = this
    const hoop = kit.own(new TorusGeometry(74, 2.2, 6, 48))
    const lamp = kit.own(new TorusGeometry(70.5, 0.7, 4, 48))
    const approach = route.segments.find((segment) => segment.phase === 'approach')?.start ?? route.length
    const gate = approach - 700
    for (let distance = 2600; distance < gate + 1; distance += (gate - 2600) / 4) {
      const last = distance > gate - 1
      const ring = new Group()
      ring.add(new Mesh(hoop, kit.paint('#64748b')), new Mesh(lamp, kit.light(last ? portTone : '#818cf8')))
      if (route.rules === 'v7') this.landmark(distance, ring, 3200)
      else this.fitRing(ring, distance)
    }
  }

  /** On a keep-left road a ring goes round however many lanes there are, and none stands in rock or in a bridge. */
  private fitRing(ring: Group, distance: number): void {
    const { path, route } = this
    const { tunnel } = path.shape.section(distance)
    if (tunnel || route.road.crossings.some((crossing) => Math.abs(crossing.distance - distance) < crossing.width)) return
    const [left, right] = path.edges(distance)
    const from = left - path.shape.shoulder(distance)
    ring.scale.setScalar(Math.max(0.8, ((right - from) / 2 + 14) / 70))
    this.landmark(distance, ring, 3200, (from + right) / 2)
  }

  private buildStars(): Points {
    const random = sequence(4)
    const at = new Float32Array(1400 * 3)
    const direction = new Vector3()
    for (let i = 0; i < at.length; i += 3) {
      const up = random() * 2 - 1
      const round = random() * Math.PI * 2
      const flat = Math.sqrt(1 - up * up)
      direction.set(flat * Math.cos(round), up, flat * Math.sin(round)).multiplyScalar(STAR_RANGE)
      direction.toArray(at, i)
    }
    const geometry = this.kit.own(new BufferGeometry())
    geometry.setAttribute('position', new BufferAttribute(at, 3))
    const material = new PointsMaterial({ color: '#cbd5f5', size: 1.6, sizeAttenuation: false, fog: false, depthWrite: false })
    const stars = new Points(geometry, this.kit.own(material))
    stars.frustumCulled = false
    return stars
  }

  /** Specks close to the road, which is what makes speed felt. */
  private buildDust(): Points {
    const random = sequence(9)
    const keepLeft = this.route.rules === 'keep-left'
    for (let i = 0; i < DUST; i++) {
      const side = random() < 0.5 ? -1 : 1
      const at = random() * DUST_RUN
      // On a keep-left road, beyond its edge on that side: see `blowDust`.
      const lateral = keepLeft
        ? side < 0
          ? -24 - random() * 40
          : 8 + random() * 30
        : side < 0
          ? -52 - random() * 26
          : 112 + random() * 40
      this.dustSeeds.push({ at, lateral, height: -12 + random() * 60 })
    }
    const geometry = this.kit.own(new BufferGeometry())
    geometry.setAttribute('position', new BufferAttribute(new Float32Array(DUST * 3), 3))
    geometry.setAttribute('color', new BufferAttribute(new Float32Array(DUST * 3).fill(0.4), 3))
    const material = new PointsMaterial({
      map: this.kit.glow,
      size: 1.6,
      vertexColors: true,
      transparent: true,
      blending: AdditiveBlending,
      depthWrite: false,
    })
    const dust = new Points(geometry, this.kit.own(material))
    dust.frustumCulled = false
    return dust
  }

  /**
   * Puts something on the road, facing along it. Distances are metres from the
   * departure berth, laterals metres right of the route's zero, heights above
   * the road there. `way` turns it to face back, on the other road, or across
   * both, on the road that crosses here.
   */
  place(object: Object3D, distance: number, lateral: number, height: number, way: Way = 'on'): void {
    const { path, route } = this
    const crossing = way === 'left' || way === 'right' ? crossingAt(route.road, distance) : undefined
    const p = crossing
      ? path.offset(distance, lateral, height + crossing.height - heightAt(route.road, crossing.distance), crossing.distance)
      : path.offset(distance, lateral, way === 'back' ? path.shape.otherHeight + height : height)
    object.position.set(p.x - this.centre.x, p.y - this.centre.y, p.z - this.centre.z)
    const turn = way === 'back' ? Math.PI : way === 'left' ? Math.PI / 2 : way === 'right' ? -Math.PI / 2 : 0
    object.rotation.set(crossing ? 0 : way === 'back' ? -p.pitch : p.pitch, turn - p.heading, 0, 'YXZ')
  }

  /** What the trailer is seen to carry. */
  setLoad(bays: readonly Bay[]): void {
    this.ship.setLoad(bays)
    this.stale = true
  }

  /** Something other than the ship has moved: draw even if it has not. */
  redraw(): void {
    this.stale = true
  }

  /**
   * All of the detail, or only what a pilot needs. Distant scenery, the dust and
   * the bustle of the ports go; the road, its signs, lamps, hazards and traffic
   * stay. It is never put back during a flight, so nothing comes and goes.
   */
  setDetail(full: boolean): void {
    if (full || this.thin) return
    this.thin = true
    this.dust.visible = false
    this.sections.setFine(false)
    this.kit.setFine(false)
    this.hangMirrors()
    this.stale = true
  }

  resize(width: number, height: number, pixelRatio: number): void {
    if (width < 1 || height < 1) return
    this.renderer.setPixelRatio(Math.min(pixelRatio, MAX_PIXEL_RATIO))
    this.renderer.setSize(width, height, false)
    this.camera.aspect = width / height
    this.size = { width, height }
    this.fitLens()
    this.hangMirrors()
    this.stale = true
  }

  /** All the mirrors there is room for, or none. */
  setMirrors(quality: MirrorQuality): void {
    // Asked for again, they get another chance.
    if (quality !== this.quality) this.spared = false
    this.quality = quality
    this.hangMirrors()
    this.stale = true
  }

  /** Somebody right beside the truck, on either side. */
  setBeside(left: boolean, right: boolean): void {
    this.mirrors.light(left, right)
    this.stale = true
  }

  /** Straight behind for as long as it is held. */
  lookBack(held: boolean): void {
    this.lookingBack = held
    this.fitLens()
    this.stale = true
  }

  /** What the mirrors are drawn as now: a view under strain has the cheaper ones. */
  private get pace() {
    return this.quality === 'off' ? null : MIRROR_PACE[this.thin || this.spared ? 'low' : this.quality]
  }

  private hangMirrors(): void {
    const { pace, size } = this
    const passing = this.route.road.outward < 0 ? 'right' : 'left'
    const spots = pace ? mirrorSpots(this.mode === 'forward', passing, size.width, size.height) : []
    this.mirrors.fit(spots, size.width, size.height, this.renderer.getPixelRatio() * (pace?.sharp ?? 1))
  }

  private fitLens(): void {
    const { camera } = this
    const across = (Math.atan(Math.tan((CAB_ACROSS * Math.PI) / 360) / camera.aspect) * 360) / Math.PI
    camera.fov = this.mode === 'forward' && !this.lookingBack ? Math.min(CHASE_LENS, Math.max(CAB_LENS, across)) : CHASE_LENS
    camera.updateProjectionMatrix()
  }

  setCamera(mode: CameraMode): void {
    this.mode = mode
    this.fitLens()
    this.hangMirrors()
    this.resetCamera()
  }

  /** Less movement: no leaning into bends and nothing rushing past close by. */
  setCalm(calm: boolean): void {
    this.calm = calm
    this.dust.visible = !calm && !this.thin
    this.stale = true
  }

  /** Turns the view, in radians, as far as looking back over the engines. `ahead` moves what it looks at along the road, in metres from the ship. */
  turnView(yaw: number, pitch: number, ahead = this.look.ahead): void {
    this.look.ahead = ahead
    this.look.yaw = Math.min(2.8, Math.max(-2.8, this.look.yaw + yaw))
    this.look.pitch = Math.min(0.9, Math.max(-0.25, this.look.pitch + pitch))
    this.stale = true
  }

  resetCamera(): void {
    this.look = { yaw: 0, pitch: 0, ahead: AHEAD }
    this.stale = true
  }

  /**
   * Gets every shader ready without holding the page up, which on a slow phone
   * can take seconds. Draw nothing until it resolves.
   */
  async prepare(): Promise<void> {
    // Everything counts, including what is out of range of the berth.
    for (const { model, range } of this.landmarks) {
      model.visible = true
      // A bay is first seen as its doors open, which is no time to be sending pictures to the graphics chip.
      if (range === Infinity) model.traverse((part) => part instanceof Mesh && part.material instanceof MeshBasicMaterial && part.material.map && this.renderer.initTexture(part.material.map))
    }
    this.sections.update(0, this.centre, true)
    await this.renderer.compileAsync(this.scene, this.camera)
  }

  /**
   * Takes a picture of each world as it is from orbit, while the flight goes on.
   * One at a time, the one being left first. Not before this device has shown
   * that it keeps up, and what it costs is not held against it.
   */
  private async portray(): Promise<void> {
    if (this.painting !== 'to do') return
    this.painting = 'now'
    for (const { picture } of this.worlds) if (!this.closed && !this.thin) await picture.take(this.renderer)
    this.painting = 'done'
    this.strain = newStrain()
  }

  /** Draws the flight as it is now. Cheap when nothing has changed. */
  draw(now: FlightReadout, at: number): void {
    if (!this.thin && this.painting !== 'now') {
      const { frames } = this.strain
      if (strained(this.strain, at)) {
        // The mirrors give way first. The road ahead is thinned only if that was not enough.
        if (this.mirrors.count > 0 && this.pace === MIRROR_PACE.full) {
          this.spared = true
          this.hangMirrors()
          this.stale = true
          this.strain = newStrain()
        } else {
          this.setDetail(false)
          this.onStrain?.()
        }
      } else if (frames > this.strain.frames) void this.portray()
    }
    const { drawn, path } = this
    for (const { picture } of this.worlds) if (picture.appear(at)) this.stale = true
    const still = now.distance === drawn.distance && now.lateral === drawn.lateral
    if (still && !this.stale && Math.abs(drawn.sway - now.lateral) < 0.01 && Math.abs(drawn.roll) < 0.001 && this.steer.every((turn) => Math.abs(turn) < 0.001)) return
    const cut = !(Math.abs(now.distance - drawn.distance) < CUT_METRES)
    const dt = Math.min(0.1, Math.max(0, (at - drawn.at) / 1000))
    // Settles at the same rate whatever the frame rate.
    const settle = cut ? 1 : 1 - Math.exp(-4 * dt)
    const drift = cut || dt === 0 ? 0 : (now.lateral - drawn.lateral) / dt
    const lean = this.calm ? 0 : -(path.bend(now.distance) * now.speed * 0.8 + Math.min(40, Math.max(-40, drift)) * 0.006)
    drawn.roll += (lean - drawn.roll) * settle
    this.follow(cut ? 0 : now.distance - drawn.distance, now.lateral - drawn.lateral, dt, settle)
    drawn.sway += (now.lateral - drawn.sway) * settle
    drawn.distance = now.distance
    drawn.lateral = now.lateral
    drawn.at = at
    this.stale = false

    this.centre = path.at(now.distance)
    const turned = Math.abs(this.look.yaw) > 0.2 || this.lookingBack
    // What is behind has to be there for the mirrors, too; the towns only for the better ones.
    const { pace } = this
    const mirrored = pace !== null && this.mirrors.count > 0 && !this.lookingBack
    const towns = turned || (mirrored && pace === MIRROR_PACE.full)
    this.sections.update(now.distance, this.centre, turned || mirrored)
    this.towers.update(now.distance, this.centre, towns, this.thin, this.calm ? undefined : now.elapsedMs)
    for (const { distance, model, range, lateral, scenery, approach } of this.landmarks) {
      model.visible = Math.abs(distance - now.distance) < (scenery && this.thin ? (range > CLOUDS ? 0 : range * LATER) : range)
      if (!model.visible) continue
      this.place(model, distance, lateral, 0)
      approach?.(distance - now.distance)
    }
    for (const { distance, lateral, world, hangs } of this.worlds) {
      this.place(world, distance, lateral, 0)
      world.position.add(this.aside.copy(hangs).applyQuaternion(world.quaternion))
      const drawnAt = WORLD_RANGE / world.position.length()
      world.position.multiplyScalar(drawnAt)
      world.scale.setScalar(drawnAt)
    }
    for (const { distance, life } of this.lives) {
      const past = now.distance - distance
      if (life.near(past)) life.update(now.elapsedMs, this.calm || this.thin, past, this.calm)
    }
    this.place(this.ship.model, now.distance, now.lateral, 0)
    this.ship.model.rotateZ(drawn.roll)
    this.ship.model.visible = this.mode === 'chase'
    this.ship.setThrust(now.speed / CRUISE)
    if (this.ship.model.visible || mirrored) this.ship.setBends(this.bends(now.distance))
    this.lightFrom(now.distance)
    if (this.lamp) this.lightTunnel(this.lamp, now)
    if (this.dust.visible) this.blowDust(now.distance)
    this.aim(now)
    for (const { picture } of this.worlds) picture.face(this.camera.position)
    this.stars.position.copy(this.camera.position)
    this.horizon.update(now.distance, this.camera.position)
    this.fog.color.copy(this.horizon.haze)
    this.beforeRender?.(this.camera.position)
    if (mirrored) this.drawMirrors(now, pace.every, towns)
    this.renderer.render(this.scene, this.camera)
    if (mirrored) this.mirrors.show(this.renderer)
  }

  /** The road behind, with the side of the trailer in each door mirror to judge it by. */
  private drawMirrors(now: FlightReadout, every: number, towns: boolean): void {
    const { ship, dust, towers } = this
    const [shipSeen, dustSeen, townsSeen] = [ship.model.visible, dust.visible, towers.group.visible]
    ship.model.visible = true
    dust.visible = false
    towers.group.visible = townsSeen && towns
    this.mirrors.look(this.renderer, this.scene, every, (camera, side) => this.aimBack(camera, now.distance, side))
    ship.model.visible = shipSeen
    dust.visible = dustSeen
    towers.group.visible = townsSeen
  }

  /** Puts a camera at a door mirror, or behind the trailer, looking back along the road. */
  private aimBack(camera: PerspectiveCamera, distance: number, side: MirrorSpot['side']): void {
    const { path, drawn, rig, centre } = this
    const hand = side === 'left' ? -1 : side === 'right' ? 1 : 0
    const s = hand ? distance - rig.front - 3 : distance - rig.back - TAIL
    const wide = Math.max(rig.cab.width, ...rig.boxes.map(({ size }) => size[0])) / 2
    const at = path.offset(s, drawn.sway + hand * (wide + MIRROR_OUT), hand ? MIRROR_UP : TAIL_UP)
    const { pitch, heading } = path.at(s)
    camera.position.set(at.x - centre.x, at.y - centre.y, at.z - centre.z)
    camera.quaternion
      .setFromEuler(new Euler(pitch, -heading, 0, 'YXZ'))
      .multiply(new Quaternion().setFromEuler(new Euler(-MIRROR_DOWN, Math.PI + hand * MIRROR_TURN, 0, 'YXZ')))
  }

  /** The cab turns the way it is going, and the trailer comes round after it. `run` is 0 after a jump, when it is all in line. */
  private follow(run: number, across: number, dt: number, settle: number): void {
    const { steer } = this
    if (settle === 1) return void steer.fill(0)
    const turned = run > 0.01 ? (-across / run) * (this.calm ? 1 : STEER) : 0
    steer[0] += (Math.min(MOST_STEER, Math.max(-MOST_STEER, turned)) - steer[0]) * settle
    const round = 1 - Math.exp(-Math.abs(run) / COMES_ROUND - dt / COMES_STRAIGHT)
    for (let i = 1; i < steer.length; i++) steer[i] += (steer[i - 1] - steer[i]) * round
  }

  /** The turn of each unit from the line of the road at the ship: its own, and the road's where that unit is. */
  private bends(distance: number): number[] {
    const { cab, front, boxes } = this.rig
    const middles = [front + cab.length / 2, ...boxes.map(({ at }) => at[2])]
    return middles.map((z, i) => this.steer[i] + this.centre.heading - this.path.at(distance - z).heading)
  }

  /** Near a world everything is lit partly in its colour, from the sky down. */
  private lightFrom(distance: number): void {
    const [leaving, coming] = [1 - smooth(1500, 9000, distance), smooth(this.route.length - 12_000, this.route.length - 2500, distance)]
    const [from, to] = this.glows
    this.sky.color.copy(SKY_TONE).lerp(from, leaving * WORLD_SHARE).lerp(to, coming * WORLD_SHARE)
  }

  /** Dark between the lamps, and each lamp lights the hull as it goes by. */
  private lightTunnel(lamp: PointLight, now: FlightReadout): void {
    let inside = 0
    for (const { tunnel, start, end } of this.route.road.sections) {
      if (tunnel) inside = Math.max(inside, smooth(start - 40, start + 80, now.distance) * (1 - smooth(end - 80, end + 40, now.distance)))
    }
    const share = 1 - inside * (1 - TUNNEL_LIGHT)
    this.sun.intensity = SUN * share
    this.sky.intensity = SKY * share
    // For whoever asked for less movement the light stays with the ship.
    const gap = LAMP_GAP * 3
    const at = this.calm ? now.distance : Math.round(now.distance / gap) * gap
    lamp.intensity = LAMP * inside * (this.calm ? 0.5 : 1)
    const [left, right] = this.path.edges(at)
    this.place(lamp, at, (left + right) / 2, 26)
  }

  private blowDust(distance: number): void {
    const spots = this.dust.geometry.getAttribute('position')
    const keepLeft = this.route.rules === 'keep-left'
    this.dustSeeds.forEach(({ at, lateral, height }, i) => {
      // Each speck stays put on the road until the ship is past it.
      const lap = Math.ceil((distance - 60 - at) / DUST_RUN)
      const s = at + lap * DUST_RUN
      const beside = keepLeft ? lateral + this.path.edges(s)[lateral < 0 ? 0 : 1] : lateral
      const p = this.path.offset(s, beside, height)
      spots.setXYZ(i, p.x - this.centre.x, p.y - this.centre.y, p.z - this.centre.z)
    })
    spots.needsUpdate = true
  }

  private aim(now: FlightReadout): void {
    const { camera, drawn, look, path } = this
    const s = now.distance
    if (this.lookingBack) return this.aimBack(camera, s, 'middle')
    // Looking about is for the open road. In port the view comes back to the
    // front, where there is room for it.
    const room = smooth(150, 700, s) * smooth(150, 700, this.route.length - s)
    const yaw = look.yaw * room
    const pitch = look.pitch * room
    const relative = (p: RoadPoint) => new Vector3(p.x - this.centre.x, p.y - this.centre.y, p.z - this.centre.z)
    const p = path.at(s)
    const facing = new Quaternion().setFromEuler(new Euler(p.pitch, -p.heading, 0, 'YXZ'))

    if (this.mode === 'forward') {
      camera.position.copy(relative(path.offset(s + 7, drawn.sway, 2.2)))
      camera.quaternion.copy(facing).multiply(new Quaternion().setFromEuler(new Euler(-pitch, -yaw, 0, 'YXZ')))
      return
    }
    // Swung around the ship, starting from behind and above.
    const ship = relative(path.offset(s, drawn.sway, 0))
    const arm = new Vector3(0, 0, ARM + ARM_OUT * room).applyEuler(new Euler(-ABOVE - ABOVE_OUT * room - pitch, -yaw, 0, 'YXZ'))
    camera.position.copy(arm.applyQuaternion(facing)).add(ship)
    // Ahead of the ship while facing forward, the ship itself when turned about.
    const ahead = Math.max(0, Math.cos(yaw)) * look.ahead
    camera.up.set(0, 1, 0)
    camera.lookAt(ship.add(new Vector3(0, 4.5, -ahead).applyQuaternion(facing)))
  }

  dispose(): void {
    this.closed = true
    this.mirrors.dispose()
    for (const { picture } of this.worlds) picture.close()
    this.kit.dispose()
    this.hull.dispose()
    this.scene.clear()
    this.renderer.dispose()
    // Browsers allow only so many contexts at once; do not wait for the
    // collector to give this one back.
    this.renderer.forceContextLoss()
  }
}
