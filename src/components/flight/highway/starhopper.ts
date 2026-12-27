import { AdditiveBlending, Group, Sprite, SpriteMaterial } from 'three'
import type { Kit } from './kit'

export interface Starhopper {
  model: Group
  /** 0 idle, 1 at cruising speed. */
  setThrust(thrust: number): void
}

/** The player's freighter: 17 m of cargo pods, stub wings and two engines, nose to -z. */
export function buildStarhopper(kit: Kit): Starhopper {
  const parts = new Group()
  const hull = kit.paint('#c7d2fe', true)
  const trim = kit.paint('#6366f1', true)
  const dark = kit.paint('#334155', true)

  kit.add(parts, kit.box, hull, [0, 0, 0], [3.4, 2.4, 9])
  const nose = kit.add(parts, kit.cone, hull, [0, -0.1, -6.4], [1.9, 4, 1.3])
  nose.rotation.x = -Math.PI / 2
  kit.add(parts, kit.box, kit.light('#a5f3fc', true), [0, 1.25, -3.2], [1.9, 0.7, 1.9])
  kit.add(parts, kit.box, trim, [0, 1.35, 1.2], [1, 0.5, 6])
  // The hold: three pods slung on each side.
  for (const side of [-1, 1]) {
    for (const z of [-2.4, 0.4, 3.2]) kit.add(parts, kit.box, dark, [side * 2.7, -0.4, z], [1.8, 1.8, 2.4])
    const wing = kit.add(parts, kit.box, trim, [side * 5, 0.1, 2.6], [4.4, 0.3, 2.8])
    wing.rotation.y = side * -0.35
    const engine = kit.add(parts, kit.tube, hull, [side * 5.6, 0.1, 4], [1.05, 4.8, 1.05])
    engine.rotation.x = Math.PI / 2
    const mouth = kit.add(parts, kit.tube, kit.light('#67e8f9', true), [side * 5.6, 0.1, 6.45], [0.8, 0.12, 0.8])
    mouth.rotation.x = Math.PI / 2
  }
  kit.add(parts, kit.box, trim, [0, 2.6, 4], [0.3, 2.6, 2.2])
  kit.add(parts, kit.box, kit.light('#fb7185', true), [-7.3, 0.2, 2.9], [0.3, 0.3, 0.6])
  kit.add(parts, kit.box, kit.light('#4ade80', true), [7.3, 0.2, 2.9], [0.3, 0.3, 0.6])

  const model = kit.bake(parts)
  const flame = kit.own(
    new SpriteMaterial({ map: kit.glow, color: '#67e8f9', blending: AdditiveBlending, depthWrite: false, fog: false }),
  )
  const flames = [-5.6, 5.6].map((x) => {
    const sprite = new Sprite(flame)
    sprite.position.set(x, 0.1, 7.2)
    model.add(sprite)
    return sprite
  })
  return {
    model,
    setThrust(thrust) {
      const size = 2.2 + 3.2 * thrust
      for (const sprite of flames) sprite.scale.set(size, size, 1)
    },
  }
}
