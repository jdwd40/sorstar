import {
  AdditiveBlending,
  BufferGeometry,
  Color,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  MeshStandardMaterial,
  Points,
  PointsMaterial,
  RingGeometry,
  ShaderMaterial,
  SphereGeometry,
  Vector3,
  Mesh,
  type BufferAttribute,
  type MeshStandardMaterialParameters,
} from 'three'
import type { Kit } from '../../flight/highway/kit'
import { NOISE } from './noise'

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

export interface Rings {
  inner: number
  outer: number
  /** Radians the rings lean over, the right side up. Give what goes round with them the same `rotation.z`. */
  tilt: number
  sun: readonly [number, number, number]
  /** GLSL holding `vec4 ring(vec3 p)`: colour as linear light, and how solid. p lies in the rings, y being 0. */
  glsl: string
}

/** Flat rings round a ball, with the ball's shadow across them and theirs across the ball. */
export function rings(kit: Kit, radius: number, { inner, outer, tilt, sun, glsl }: Rings): Group {
  const uniforms = {
    sun: { value: new Vector3(...sun).normalize() },
    axis: { value: new Vector3(-Math.sin(tilt), Math.cos(tilt), 0) },
  }
  const shared = /* glsl */ `
    precision highp int;
    uniform vec3 sun, axis;
    varying vec3 place;
    ${NOISE}
    ${glsl}
    vec4 at(vec3 p) {
      float r = length(p), edge = fwidth(r);
      vec4 c = ring(vec3(p.x * axis.y - p.y * axis.x, 0.0, p.z));
      c.a *= smoothstep(${inner.toFixed(3)}, ${inner.toFixed(3)} + edge, r) * smoothstep(${outer.toFixed(3)}, ${outer.toFixed(3)} - edge, r);
      return c;
    }`
  const vertexShader = /* glsl */ `
    varying vec3 place;
    void main() {
      place = (modelMatrix * vec4(position, 1.0)).xyz;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }`
  const look = { uniforms, vertexShader, transparent: true, depthWrite: false }
  const face = kit.own(
    new ShaderMaterial({
      ...look,
      side: DoubleSide,
      fragmentShader: /* glsl */ `
        ${shared}
        void main() {
          vec4 c = at(place);
          float along = dot(place, sun);
          float lit = along > 0.0 ? 1.0 : smoothstep(${(radius * 0.97).toFixed(3)}, ${(radius * 1.03).toFixed(3)}, length(place - sun * along));
          // From the far side only the light that comes through is seen.
          float through = dot(axis, sun) * dot(axis, cameraPosition) > 0.0 ? 1.0 : 0.4;
          gl_FragColor = vec4(c.rgb * (0.03 + lit * through), c.a);
          #include <colorspace_fragment>
        }`,
    }),
  )
  const shade = kit.own(
    new ShaderMaterial({
      ...look,
      fragmentShader: /* glsl */ `
        ${shared}
        void main() {
          // Back towards the sun, to where the light came through the rings.
          float far = -dot(place, axis) / dot(sun, axis);
          float dark = at(place + sun * far).a * 0.75;
          gl_FragColor = vec4(0.0, 0.0, 0.0, far > 0.0 && dot(place, sun) > 0.0 ? dark : 0.0);
        }`,
    }),
  )
  const flat = new Mesh(kit.own(new RingGeometry(inner, outer, 160, 1).rotateX(-Math.PI / 2)), face)
  flat.rotation.z = tilt
  // Over the clouds and the air, which are as far away as it is.
  flat.renderOrder = 2
  const cast = new Mesh(kit.own(new SphereGeometry(radius * 1.02, 64, 48)), shade)
  cast.renderOrder = 1
  const both = new Group()
  both.add(cast, flat)
  return both
}

/** The soft glow round lamps, at the places given. */
export function lampGlow(kit: Kit, color: string, size: number, places: readonly (readonly [number, number, number])[], opacity = 0.55): Points {
  const at = kit.own(new BufferGeometry())
  at.setAttribute('position', new Float32BufferAttribute(places.flat(), 3))
  return new Points(at, kit.own(new PointsMaterial({ map: kit.glow, color, size, opacity, transparent: true, blending: AdditiveBlending, depthWrite: false })))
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
