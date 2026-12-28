/** Checks for how speed cameras and radars (#52) are drawn, that need no browser. */
import { Mesh, Vector3 } from 'three'
import { boardAway, cameraBoards } from '../src/components/flight/cameraSpots'
import { createRoadPath } from '../src/components/flight/highway/roadPath'
import { SpeedCameras } from '../src/components/flight/highway/speedCameras'
import { PLANETS } from '../src/data/gameData'
import { CAMERA_WARNING, planFlight, placeCameras, segmentAt } from '../src/flight'

type Check = (cond: boolean, label: string) => void

export function verifyCameraDrawing(check: Check): void {
  Object.assign(globalThis, { document: { createElement: () => ({ getContext: () => null }) } })
  let [cameras, radars, wrong, low, far] = [0, 0, 0, 0, 0]
  PLANETS.slice(1).forEach((to, i) => {
    const plan = planFlight(PLANETS[0].id, to.id, 'keep-left')
    if (!plan.ok) return
    const { route } = plan
    const path = createRoadPath(route)
    for (let seed = i; seed < i + 6; seed++) {
      const placed = placeCameras(route, seed)
      const fixed = placed.filter((c) => c.kind === 'camera')
      cameras += fixed.length
      radars += placed.length - fixed.length
      const boards = cameraBoards(route, placed)
      if (boards.length !== fixed.length || boards.some((b) => b.limit !== segmentAt(route, b.cameraAt).speedLimit)) wrong++
      const drawn = new SpeedCameras(route, path, placed)
      if (drawn.things.length !== placed.length + fixed.length) wrong++
      // One thing at every camera and radar, and a board before each camera.
      if (placed.some((c) => !drawn.things.some((t) => t.distance === c.distance))) wrong++
      drawn.things.slice(0, boards.length).forEach((t, k) => {
        const ahead = boards[k].cameraAt - t.distance
        if (ahead < 200 || ahead > CAMERA_WARNING + 1_100) far++
      })
      const point = new Vector3()
      for (const { model, lateral, distance } of drawn.things) {
        const [left, right] = path.edges(distance)
        model.updateMatrixWorld(true)
        model.traverse((part) => {
          if (!(part instanceof Mesh)) return
          const at = part.geometry.getAttribute('position')
          for (let n = 0; n < at.count; n++) {
            point.fromBufferAttribute(at, n).applyMatrix4(part.matrixWorld)
            const x = point.x + lateral
            // Paint on the road is no obstacle; anything else over a lane clears the tallest load.
            if (x > left && x < right && point.y > -3.6 && point.y < 24) low++
          }
        })
      }
      drawn.dispose()
    }
  })
  check(cameras > 10 && radars > 5 && wrong === 0, `camera drawing: every camera has a lens and a board with its own limit, a radar has no board (${cameras} cameras, ${radars} radars)`)
  check(far === 0, 'camera drawing: each board stands well before its camera')
  check(boardAway({ distance: 0, cameraAt: 5_000, limit: 300 }, 3_410) === '1.6 km', 'camera drawing: a board moved for another sign gives its true distance')
  check(low === 0, `camera drawing: nothing hangs low over a lane (${low})`)
}
