import {
  AdditiveBlending,
  BackSide,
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

/** The thin bright edge of a world with air. It hugs the lit side and fades round the back. */
export function airRim(kit: Kit, radius: number, color: string, sun: readonly [number, number, number], strength = 1): Mesh {
  const depth = 1.06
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
          place = (modelMatrix * vec4(position, 0.0)).xyz;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
      // How close the line of sight comes to the middle says how much air it goes through.
      fragmentShader: /* glsl */ `
        uniform vec3 tone, sun;
        uniform float strength;
        varying vec3 place;
        void main() {
          vec3 along = normalize(place - cameraPosition);
          vec3 closest = cameraPosition - along * dot(cameraPosition, along);
          float high = clamp((length(closest) / ${radius.toFixed(3)} - 1.0) / ${(depth - 1).toFixed(3)}, 0.0, 1.0);
          float day = smoothstep(-0.35, 0.5, dot(normalize(closest), sun));
          gl_FragColor = vec4(tone * strength * day * pow(1.0 - high, 3.0), 1.0);
          #include <colorspace_fragment>
        }`,
      side: BackSide,
      blending: AdditiveBlending,
      transparent: true,
      depthWrite: false,
    }),
  )
  return new Mesh(kit.own(new SphereGeometry(radius * depth, 64, 48)), air)
}

/**
 * A body that is not a ball: `reach` says how far the surface is from the
 * middle in each direction, given as a point on a unit sphere. A `paint`ed map
 * fits it as it fits a ball, and the shading has no seam.
 */
export function unevenBall(kit: Kit, around: number, reach: (x: number, y: number, z: number) => number): SphereGeometry {
  const shape = kit.own(new SphereGeometry(1, around, Math.round(around / 2)))
  const corners = shape.getAttribute('position') as BufferAttribute
  const normals = shape.getAttribute('normal') as BufferAttribute
  const step = (Math.PI * 2) / around
  const [out, east, north, a, b, c] = Array.from({ length: 6 }, () => new Vector3())
  const surface = (into: Vector3) => into.normalize().multiplyScalar(reach(into.x, into.y, into.z))
  for (let i = 0; i < corners.count; i++) {
    out.fromBufferAttribute(corners, i).normalize()
    east.set(out.z, 0, -out.x)
    if (east.lengthSq() < 1e-6) east.set(1, 0, 0)
    east.normalize()
    north.crossVectors(out, east)
    surface(a.copy(out))
    surface(b.copy(out).addScaledVector(east, step)).sub(a)
    surface(c.copy(out).addScaledVector(north, step)).sub(a)
    corners.setXYZ(i, a.x, a.y, a.z)
    b.cross(c).normalize()
    normals.setXYZ(i, b.x, b.y, b.z)
  }
  shape.computeBoundingSphere()
  return shape
}
