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
import type { FlightReadout, FlightRoute, RouteSegment, RouteSign } from '../../../flight'
import type { ShipLook } from '../../hangar/hulls'
import { buildShip, type ShipModel } from '../../hangar/shipModel'
import { planetStyle } from '../../ui/planetStyle'
import { Kit, sequence } from './kit'
import { buildPort } from './ports'
import { ONCOMING_HEIGHT, ONCOMING_LATERAL, createRoadPath, smooth, type RoadPath, type RoadPoint } from './roadPath'
import { RoadSections } from './roadSections'
import { stageScenery } from './stages'

export type CameraMode = 'chase' | 'forward'

/** More pixels than this cost more than they show. */
const MAX_PIXEL_RATIO = 1.5
const SPACE = '#050814'
/** Further than this between frames is a reload or a catch-up: cut, do not swoop. */
const CUT_METRES = 400
const CRUISE = 240

/** A world further off than this is drawn this far off, and as much smaller: the same to look at, and in range. */
const WORLD_RANGE = 30_000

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
  private readonly camera = new PerspectiveCamera(58, 1, 0.5, 45_000)
  private readonly kit = new Kit()
  private readonly path: RoadPath
  private readonly sections: RoadSections
  private readonly ship: ShipModel
  private readonly landmarks: { distance: number; model: Object3D; range: number; lateral: number }[] = []
  private readonly worlds: { distance: number; lateral: number; world: Object3D; hangs: Vector3 }[] = []
  private readonly stars: Points
  private readonly dust: Points
  private readonly dustSeeds: { at: number; lateral: number; height: number }[] = []

  private centre: RoadPoint
  private mode: CameraMode = 'chase'
  private calm = false
  private look = { yaw: 0, pitch: 0 }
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
    scene.fog = new FogExp2(SPACE, 0.00085)
    scene.add(new HemisphereLight('#a5b4fc', '#1e1b2e', 1.1))
    const sun = new DirectionalLight('#fff4dc', 2.6)
    sun.position.set(-0.7, 0.6, 0.55)
    scene.add(sun)

    const from = PLANET_MAP[route.fromId]
    const to = PLANET_MAP[route.toId]
    const berth = buildPort(kit, from, false)
    const dock = buildPort(kit, to, true)
    // A port stands on the ship's own lane there, beside the through lanes.
    const slip = ({ laneCentres, defaultLane }: RouteSegment) => laneCentres[defaultLane]
    this.landmark(0, berth.model, Infinity, slip(route.segments[0]))
    this.landmark(route.length, dock.model, Infinity, slip(route.segments[route.segments.length - 1]))

    for (const [port, segment, distance] of [
      [berth, route.segments[0], 0],
      [dock, route.segments[route.segments.length - 1], route.length],
    ] as const) {
      this.worlds.push({ distance, lateral: slip(segment), world: port.world, hangs: port.hangs })
      scene.add(port.world)
    }

    this.sections = new RoadSections(
      kit,
      route,
      this.path,
      { from: berth.scatter, to: dock.scatter },
      { from: planetStyle(from).core, to: planetStyle(to).core },
    )
    scene.add(this.sections.model, this.traffic)

    for (const sign of route.signs) this.buildSign(sign)
    this.buildRings(planetStyle(to).rim)
    for (const { distance, model, range } of stageScenery(kit, route)) this.landmark(distance, model, range)

    this.ship = buildShip(kit, look)
    scene.add(this.ship.model)

    this.stars = this.buildStars()
    this.dust = this.buildDust()
    scene.add(this.stars, this.dust)
  }

  private landmark(distance: number, model: Object3D, range: number, lateral = 0): void {
    this.landmarks.push({ distance, model, range, lateral })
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
          : ['KEEP RIGHT', sign.exitId.replace('exit-', 'EXIT ')]
    const board = kit.draw(512, 192, (g) => {
      g.fillStyle = '#0b1026'
      g.fillRect(0, 0, 512, 192)
      g.strokeStyle = tone
      g.lineWidth = 8
      g.strokeRect(8, 8, 496, 176)
      g.fillStyle = tone
      g.textAlign = 'center'
      g.font = '600 34px system-ui, sans-serif'
      g.fillText(small, 256, 54)
      g.font = `800 ${sign.kind === 'port' ? 52 : 104}px system-ui, sans-serif`
      g.fillText(large, 256, sign.kind === 'port' ? 126 : 154, 470)
    })
    const parts = new Group()
    const [left, right] = this.path.edges(sign.distance)
    const steel = kit.paint('#475569')
    for (const x of [left - 9, right + 9]) kit.add(parts, kit.box, steel, [x, 14, 0], [2.4, 40, 2.4])
    kit.add(parts, kit.box, steel, [(left + right) / 2, 34, 0], [right - left + 18, 2.4, 2.4])
    const gantry = kit.bake(parts)
    const face = kit.own(new MeshBasicMaterial({ map: board }))
    const panel = new Mesh(kit.own(new PlaneGeometry(48, 18)), face)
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
      this.landmark(distance, ring, 3200)
    }
  }

  private buildStars(): Points {
    const random = sequence(4)
    const at = new Float32Array(1400 * 3)
    const direction = new Vector3()
    for (let i = 0; i < at.length; i += 3) {
      const up = random() * 2 - 1
      const round = random() * Math.PI * 2
      const flat = Math.sqrt(1 - up * up)
      direction.set(flat * Math.cos(round), up, flat * Math.sin(round)).multiplyScalar(30_000)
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
    for (let i = 0; i < DUST; i++) {
      const side = random() < 0.5 ? -1 : 1
      this.dustSeeds.push({ at: random() * DUST_RUN, lateral: side < 0 ? -52 - random() * 26 : 112 + random() * 40, height: -12 + random() * 60 })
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
   * departure berth, laterals metres right of the centre of the outbound road.
   * `oncoming` puts it on the other road, facing back, with `lateral` measured
   * from that road's centre.
   */
  place(object: Object3D, distance: number, lateral: number, height: number, oncoming = false): void {
    const p = oncoming
      ? this.path.offset(distance, ONCOMING_LATERAL - lateral, ONCOMING_HEIGHT + height)
      : this.path.offset(distance, lateral, height)
    object.position.set(p.x - this.centre.x, p.y - this.centre.y, p.z - this.centre.z)
    object.rotation.set(oncoming ? -p.pitch : p.pitch, (oncoming ? Math.PI : 0) - p.heading, 0, 'YXZ')
  }

  /** Something other than the ship has moved: draw even if it has not. */
  redraw(): void {
    this.stale = true
  }

  resize(width: number, height: number, pixelRatio: number): void {
    if (width < 1 || height < 1) return
    this.renderer.setPixelRatio(Math.min(pixelRatio, MAX_PIXEL_RATIO))
    this.renderer.setSize(width, height, false)
    this.camera.aspect = width / height
    this.camera.updateProjectionMatrix()
    this.stale = true
  }

  setCamera(mode: CameraMode): void {
    this.mode = mode
    this.resetCamera()
  }

  /** Less movement: no leaning into bends and nothing rushing past close by. */
  setCalm(calm: boolean): void {
    this.calm = calm
    this.dust.visible = !calm
    this.stale = true
  }

  /** Turns the view, in radians, as far as looking back over the engines. */
  turnView(yaw: number, pitch: number): void {
    this.look.yaw = Math.min(2.8, Math.max(-2.8, this.look.yaw + yaw))
    this.look.pitch = Math.min(0.9, Math.max(-0.25, this.look.pitch + pitch))
    this.stale = true
  }

  resetCamera(): void {
    this.look = { yaw: 0, pitch: 0 }
    this.stale = true
  }

  /**
   * Gets every shader ready without holding the page up, which on a slow phone
   * can take seconds. Draw nothing until it resolves.
   */
  async prepare(): Promise<void> {
    // Everything counts, including what is out of range of the berth.
    for (const { model } of this.landmarks) model.visible = true
    this.sections.update(0, this.centre, true)
    await this.renderer.compileAsync(this.scene, this.camera)
  }

  /** Draws the flight as it is now. Cheap when nothing has changed. */
  draw(now: FlightReadout, at: number): void {
    const { drawn, path } = this
    const still = now.distance === drawn.distance && now.lateral === drawn.lateral
    if (still && !this.stale && Math.abs(drawn.sway - now.lateral) < 0.01 && Math.abs(drawn.roll) < 0.001) return
    const cut = !(Math.abs(now.distance - drawn.distance) < CUT_METRES)
    const dt = Math.min(0.1, Math.max(0, (at - drawn.at) / 1000))
    // Settles at the same rate whatever the frame rate.
    const settle = cut ? 1 : 1 - Math.exp(-4 * dt)
    const drift = cut || dt === 0 ? 0 : (now.lateral - drawn.lateral) / dt
    const lean = this.calm ? 0 : -(path.bend(now.distance) * now.speed * 0.8 + Math.min(40, Math.max(-40, drift)) * 0.006)
    drawn.roll += (lean - drawn.roll) * settle
    drawn.sway += (now.lateral - drawn.sway) * settle
    drawn.distance = now.distance
    drawn.lateral = now.lateral
    drawn.at = at
    this.stale = false

    this.centre = path.at(now.distance)
    this.sections.update(now.distance, this.centre, Math.abs(this.look.yaw) > 0.2)
    for (const { distance, model, range, lateral } of this.landmarks) {
      model.visible = Math.abs(distance - now.distance) < range
      if (model.visible) this.place(model, distance, lateral, 0)
    }
    for (const { distance, lateral, world, hangs } of this.worlds) {
      this.place(world, distance, lateral, 0)
      world.position.add(this.aside.copy(hangs).applyQuaternion(world.quaternion))
      const nearer = Math.min(1, WORLD_RANGE / world.position.length())
      world.position.multiplyScalar(nearer)
      world.scale.setScalar(nearer)
    }
    this.place(this.ship.model, now.distance, now.lateral, 0)
    this.ship.model.rotateZ(drawn.roll)
    this.ship.model.visible = this.mode === 'chase'
    this.ship.setThrust(now.speed / CRUISE)
    if (this.dust.visible) this.blowDust(now.distance)
    this.aim(now)
    this.stars.position.copy(this.camera.position)
    this.beforeRender?.(this.camera.position)
    this.renderer.render(this.scene, this.camera)
  }

  private blowDust(distance: number): void {
    const spots = this.dust.geometry.getAttribute('position')
    this.dustSeeds.forEach(({ at, lateral, height }, i) => {
      // Each speck stays put on the road until the ship is past it.
      const lap = Math.ceil((distance - 60 - at) / DUST_RUN)
      const p = this.path.offset(at + lap * DUST_RUN, lateral, height)
      spots.setXYZ(i, p.x - this.centre.x, p.y - this.centre.y, p.z - this.centre.z)
    })
    spots.needsUpdate = true
  }

  private aim(now: FlightReadout): void {
    const { camera, drawn, look, path } = this
    const s = now.distance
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
    const arm = new Vector3(0, 0, 38).applyEuler(new Euler(-0.24 - pitch, -yaw, 0, 'YXZ'))
    camera.position.copy(arm.applyQuaternion(facing)).add(ship)
    // Ahead of the ship while facing forward, the ship itself when turned about.
    const ahead = Math.max(0, Math.cos(yaw)) * 26
    camera.up.set(0, 1, 0)
    camera.lookAt(ship.add(new Vector3(0, 4.5, -ahead).applyQuaternion(facing)))
  }

  dispose(): void {
    this.kit.dispose()
    this.scene.clear()
    this.renderer.dispose()
    // Browsers allow only so many contexts at once; do not wait for the
    // collector to give this one back.
    this.renderer.forceContextLoss()
  }
}
