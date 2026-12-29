import {
  AdditiveBlending,
  Color,
  MeshStandardMaterial,
  ShaderMaterial,
  SphereGeometry,
  Vector3,
  Mesh,
  type BufferAttribute,
  type MeshStandardMaterialParameters,
} from 'three'
import type { Kit } from '../../flight/highway/kit'

/**
 * A surface whose `emissive` lights come on only where it is night, so towns
 * and mines light up as the ground turns away from the sun.
 */
export function nightLit(kit: Kit, look: MeshStandardMaterialParameters): MeshStandardMaterial {
  const material = kit.own(new MeshStandardMaterial({ roughness: 1, metalness: 0, ...look }))
  material.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <emissivemap_fragment>',
      `#include <emissivemap_fragment>
       #if NUM_DIR_LIGHTS > 0
         totalEmissiveRadiance *= 1.0 - smoothstep(-0.12, 0.1, dot(nonPerturbedNormal, directionalLights[0].direction));
       #endif`,
    )
  }
  material.customProgramCacheKey = () => 'night-lit'
  return material
}

/**
 * The air of a world: a thin bright edge outside its limb and a haze that
 * thickens towards it. It is brightest on the lit side and fades round the back.
 */
export function airRim(kit: Kit, radius: number, color: string, sun: readonly [number, number, number], strength = 1): Mesh {
  const top = radius * 1.06
  const air = kit.own(
    new ShaderMaterial({
      uniforms: {
        tone: { value: new Color(color) },
        sun: { value: new Vector3(...sun).normalize() },
        strength: { value: strength },
      },
      vertexShader: /* glsl */ `
        varying vec3 place;
        void main() {
          place = (modelMatrix * vec4(position, 1.0)).xyz;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
      // How close the line of sight comes to the middle says how much air it goes through.
      fragmentShader: /* glsl */ `
        uniform vec3 tone, sun;
        uniform float strength;
        varying vec3 place;
        const float R = ${radius.toFixed(3)};
        void main() {
          vec3 along = normalize(place - cameraPosition);
          float middle = -dot(cameraPosition, along);
          vec3 closest = cameraPosition + along * middle;
          float near = length(closest);
          // Over the ground, the light is that of the spot seen through the haze.
          vec3 spot = near < R ? cameraPosition + along * (middle - sqrt(R * R - near * near)) : closest;
          float thick = near < R ? 0.015 + 0.985 * pow(near / R, 16.0) : pow(1.0 - clamp((near - R) / ${(top - radius).toFixed(3)}, 0.0, 1.0), 3.0);
          float day = smoothstep(-0.3, 0.5, dot(normalize(spot), sun));
          gl_FragColor = vec4(tone * strength * day * thick, 1.0);
          #include <colorspace_fragment>
        }`,
      blending: AdditiveBlending,
      transparent: true,
      depthWrite: false,
    }),
  )
  return new Mesh(kit.own(new SphereGeometry(top, 64, 48)), air)
}

/**
 * A body that is not a ball: `reach` says how far the surface is from the
 * middle in each direction, given as a point on a unit sphere. A `paint`ed map
 * fits it as it fits a ball, and the shading has no seam.
 */
export function unevenBall(kit: Kit, around: number, reach: (x: number, y: number, z: number) => number): SphereGeometry {
  const down = Math.round(around / 2)
  const shape = kit.own(new SphereGeometry(1, around, down))
  const corners = shape.getAttribute('position') as BufferAttribute
  const normals = shape.getAttribute('normal') as BufferAttribute
  const [a, b, c, d] = Array.from({ length: 4 }, () => new Vector3())
  for (let i = 0; i < corners.count; i++) {
    a.fromBufferAttribute(corners, i).normalize()
    a.multiplyScalar(reach(a.x, a.y, a.z))
    corners.setXYZ(i, a.x, a.y, a.z)
  }
  // Rows from pole to pole, the last corner of each being the first again.
  const corner = (row: number, along: number) => row * (around + 1) + ((along + around) % around)
  for (let row = 1; row < down; row++) {
    for (let along = 0; along <= around; along++) {
      a.fromBufferAttribute(corners, corner(row, along + 1)).sub(b.fromBufferAttribute(corners, corner(row, along - 1)))
      c.fromBufferAttribute(corners, corner(row - 1, along)).sub(d.fromBufferAttribute(corners, corner(row + 1, along)))
      a.cross(c).normalize()
      normals.setXYZ(row * (around + 1) + along, a.x, a.y, a.z)
    }
  }
  // A pole faces the way the corners round it do, on the whole.
  for (const [pole, beside] of [[0, 1], [down, down - 1]]) {
    a.set(0, 0, 0)
    for (let along = 0; along < around; along++) a.add(b.fromBufferAttribute(normals, corner(beside, along)))
    a.normalize()
    for (let along = 0; along <= around; along++) normals.setXYZ(pole * (around + 1) + along, a.x, a.y, a.z)
  }
  shape.computeBoundingSphere()
  return shape
}
