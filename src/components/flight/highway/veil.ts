import { CustomBlending, OneFactor, OneMinusSrcAlphaFactor, type Material } from 'three'

/** How fast the air takes the colour of far things, for the scene's fog. */
export const AIR = 0.00085

/** From here on a veiled thing is not worth drawing. */
export const VEILED = 3000

/** How solid something this far off is: whole within a kilometre, half gone at 1.6, and nothing by the time it is no longer drawn. */
export function solidAt(away: number): number {
  const lost = 1 - Math.exp(-((away * AIR) ** 2))
  return away >= VEILED ? 0 : 1 - lost ** 4
}

/**
 * Lets a material come out of the air by letting what is behind it through,
 * where fog would paint it the colour of the sky. For what may stand before a
 * world, which the air does not dim: painted like the sky it is a hole in it.
 */
export function veiled<T extends Material>(material: T): T {
  material.transparent = true
  // Its own blending, so that the shader keeps its opacity while it is drawn among the solid things.
  material.blending = CustomBlending
  material.blendSrcAlpha = OneFactor
  material.blendDstAlpha = OneMinusSrcAlphaFactor
  // Once, not its back and then its front: what is nearest comes first in these.
  material.forceSinglePass = true
  return material
}

export function setVeil(material: Material, away: number): void {
  const solid = solidAt(away)
  // Among the solid things as soon as it is one, or it would be drawn over the glow of the lamps before it.
  material.transparent = solid < 0.995
  material.opacity = material.transparent ? solid : 1
}
