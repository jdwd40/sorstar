import { Group, Mesh, MeshStandardMaterial, TorusGeometry } from 'three'
import { unevenBall } from '../../globe'
import { noise3 } from '../../noise'
import type { OrbitWorld } from '../../world'

/** An uneven airless rock inside a turning ring. For testing the viewer; not in the game. */
const rock: OrbitWorld = {
  describe: 'A test asteroid inside a ring.',
  framing: { fit: [17, 11], yaw: 0.5, pitch: 0.3 },
  sun: [0.9, 0.4, 0.5],
  stillAt: 0,
  build({ kit, detail }) {
    const group = new Group()
    const lump = noise3(5)
    const shape = unevenBall(kit, detail === 'full' ? 192 : 96, (x, y, z) => {
      const long = 1 / Math.hypot(x / 1.2, y / 0.85, z)
      return long * (8.5 + 1.8 * lump(x * 1.5, y * 1.5, z * 1.5) + 0.6 * lump(x * 5, y * 5, z * 5) + 0.15 * lump(x * 16, y * 16, z * 16))
    })
    const body = new Mesh(shape, kit.own(new MeshStandardMaterial({ color: '#6b5c48', roughness: 1 })))
    body.castShadow = body.receiveShadow = true

    const loose = new Group()
    kit.add(loose, kit.own(new TorusGeometry(14, 0.35, 8, 96)), kit.paint('#3a3229'), [0, 0, 0], [1, 1, 1]).rotation.x = Math.PI / 2
    for (let i = 0; i < 24; i++) {
      const round = (i / 24) * Math.PI * 2
      kit.add(loose, kit.box, kit.light('#fbbf24'), [Math.cos(round) * 14, 0.4, Math.sin(round) * 14], [0.3, 0.2, 0.3])
    }
    const ring = kit.bake(loose)
    ring.traverse((part) => void (part.castShadow = part.receiveShadow = true))
    group.add(body, ring)
    return {
      group,
      pose(at) {
        body.rotation.y = at * 0.03
        ring.rotation.y = -at * 0.05
      },
    }
  },
}

export default rock
