import type { IUniform, MeshLambertMaterial } from 'three'

/**
 * Built surfaces, close up: panels with seams between them, no two quite the
 * same shade, and streaks of dirt run down them. Worked out for each pixel from
 * where on the part it is, in metres, so that a girder and a hall wear the same
 * plates and none of it is a shape or a picture to load.
 */
const VERTEX = /* glsl */ `
  vPlate = transformed * vec3(length(modelMatrix[0].xyz), length(modelMatrix[1].xyz), length(modelMatrix[2].xyz));
  #ifdef USE_INSTANCING
    vPlate *= vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));
  #endif
`

const FRAGMENT = /* glsl */ `
  if (plated > 0.5) {
    vec3 across = abs(cross(dFdx(vPlate), dFdy(vPlate)));
    bool level = across.y >= across.x && across.y >= across.z;
    vec2 on = level ? vPlate.xz : across.x > across.z ? vPlate.zy : vPlate.xy;
    vec2 size = level ? vec2(8.0, 8.0) : vec2(7.0, 3.6);
    vec2 pixel = max(fwidth(on), vec2(0.001));
    // Gone before the seams are too fine to draw without a shimmer.
    float near = 1.0 - smoothstep(0.25, 1.1, max(pixel.x, pixel.y));
    if (near > 0.0) {
      vec2 at = on / size;
      // Laid like bricks, so that no seam runs the whole height of a wall.
      at.x += 0.5 * mod(floor(at.y), 2.0);
      vec2 which = floor(at);
      float roll = fract(sin(dot(mod(which, 289.0), vec2(12.9898, 78.233))) * 43758.5453);
      vec2 away = (0.5 - abs(fract(at) - 0.5)) * size;
      vec2 seam = clamp((0.09 + pixel * 0.5 - away) / pixel, 0.0, 1.0) * min(vec2(1.0), 0.18 / pixel);
      float streak = level ? 0.0 : fract(sin(floor(on.x * 1.7) * 91.7) * 4375.85) * (1.0 - fract(at.y));
      diffuseColor.rgb *= 1.0 + near * ((roll - 0.5) * 0.24 - 0.42 * max(seam.x, seam.y) - 0.16 * streak * streak);
    }
  }
`

/** Gives a painted material its plates. `plated` turns them all off at once, at 0. */
export function plate(material: MeshLambertMaterial, plated: IUniform<number>): MeshLambertMaterial {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.plated = plated
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vPlate;')
      .replace('#include <project_vertex>', `#include <project_vertex>\n${VERTEX}`)
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float plated; varying vec3 vPlate;')
      .replace('#include <color_fragment>', `#include <color_fragment>\n${FRAGMENT}`)
  }
  material.customProgramCacheKey = () => 'plated'
  return material
}
