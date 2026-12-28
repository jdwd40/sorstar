import type { BufferGeometry, Group, Mesh } from 'three'
import { MEDIAN } from '../../../flight'

/**
 * Ports and roadside scenery are built once, for the first road: berths on the
 * right, three lanes each way. This fits them to a keep-left road by moving
 * every point across it.
 */

/**
 * Where a point beside the first road goes on a keep-left road with `lanes`
 * each way: over to the other side, and closer in or further out so that what
 * stood clear of the lanes, or over them, still does. Both are measured from
 * the slip lane, to the right.
 */
export function keepLeftAcross(lanes: number): (x: number) => number {
  // Metres in from the slip: the near and far edge of each carriageway. The
  // first few keep their size, because the walls of the berth are in them.
  const first = [20, 105, 145, 235]
  const through = lanes * 30
  const now = [20, 15 + through, 15 + through + MEDIAN, 15 + 2 * through + MEDIAN]
  return (x) => {
    const inward = -x
    if (inward <= first[0]) return inward
    for (let i = 1; i < 4; i++) {
      if (inward <= first[i]) {
        return now[i - 1] + ((inward - first[i - 1]) / (first[i] - first[i - 1])) * (now[i] - now[i - 1])
      }
    }
    return inward + now[3] - first[3]
  }
}

/** Moves every point of a baked model across the road, turning it into its mirror image. */
export function reshape(model: Group, across: (x: number) => number): Group {
  for (const part of model.children) {
    const geometry = (part as Mesh).geometry as BufferGeometry
    const at = geometry.getAttribute('position')
    const normal = geometry.getAttribute('normal')
    const uv = geometry.getAttribute('uv')
    for (let i = 0; i < at.count; i++) {
      at.setX(i, across(at.getX(i)))
      normal?.setX(i, -normal.getX(i))
    }
    // A mirror image is inside out until its triangles are wound the other way.
    for (let i = 0; i + 2 < at.count; i += 3) {
      for (const attribute of [at, normal, uv]) {
        if (!attribute) continue
        for (let c = 0; c < attribute.itemSize; c++) {
          const held = attribute.getComponent(i + 1, c)
          attribute.setComponent(i + 1, c, attribute.getComponent(i + 2, c))
          attribute.setComponent(i + 2, c, held)
        }
      }
    }
    geometry.boundingSphere = null
    geometry.boundingBox = null
  }
  return model
}
