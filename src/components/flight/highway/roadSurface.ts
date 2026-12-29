import { BufferAttribute, DoubleSide, MeshBasicMaterial, type BufferGeometry, type IUniform } from 'three'
import { SKY_GLSL, type SkyLight } from './horizon'
import type { Kit } from './kit'

/**
 * What a road is made of, up close: plates with gaps between them, joints and
 * wear, painted lines and studs, and the light of the lamps along it thrown
 * back off its surface. All of it is worked out for each pixel from where on
 * the road that is, so lines stay clean into the distance and none of it costs
 * a triangle.
 *
 * Every point of a ribbon says where on the road it is. Points that say
 * nothing are only coloured.
 */

/** What a strip of the ribbon is. `PLAIN` things have a colour and no more. */
export const PLAIN = 0
export const OWN_ROAD = 1
export const OTHER_ROAD = 2
export const VERGE = 3

export interface Ground {
  /** One of the kinds above. */
  kind: number
  /** Metres right of the route's zero, and along the road from the start of its section. */
  lateral: number
  along: number
  /** The edges of its carriageway, and any line between lanes, which the others are counted from. */
  left: number
  right: number
  line: number
  /** No line is painted further right than this, whatever room there is. */
  last: number
  heading: number
  pitch: number
  /** Metres from one lamp to the next, or 0 where there are none, and how far out each side they stand. */
  lamps: number
  lampLeft: number
  lampRight: number
  /** 0 in the open, 1 in the dark under a bridge. */
  shade: number
}

const ATTRIBUTES = ['ground', 'bounds', 'lamplight', 'lie'] as const

/** Room for what each point of a ribbon says about itself. */
export function groundAttributes(geometry: BufferGeometry, slots: number): (slot: number, ground: Ground) => void {
  const [ground, bounds, lamplight, lie] = ATTRIBUTES.map((name) => {
    const attribute = new BufferAttribute(new Float32Array(slots * 4), 4)
    geometry.setAttribute(name, attribute)
    return attribute
  })
  return (slot, g) => {
    ground.setXYZW(slot, g.kind, g.lateral, g.along, g.shade)
    bounds.setXYZW(slot, g.left, g.right, g.line, g.last)
    lamplight.setXYZW(slot, g.lamps, g.lampLeft, g.lampRight, 0)
    lie.setXYZW(slot, g.heading, g.pitch, 0, 0)
  }
}

export function groundChanged(geometry: BufferGeometry): void {
  for (const name of ATTRIBUTES) geometry.getAttribute(name).needsUpdate = true
}

const PARS_VERTEX = /* glsl */ `
  attribute vec4 ground; attribute vec4 bounds; attribute vec4 lamplight; attribute vec4 lie;
  varying vec4 vGround; varying vec4 vBounds; varying vec3 vLamps; varying vec2 vLie; varying vec3 vWay;
`

const PARS_FRAGMENT = /* glsl */ `
  uniform float finely;
  varying vec4 vGround; varying vec4 vBounds; varying vec3 vLamps; varying vec2 vLie; varying vec3 vWay;
  ${SKY_GLSL}
  float roll(vec2 at) { return fract(sin(dot(mod(at, 311.0), vec2(12.9898, 78.233))) * 43758.5453); }
  /** How much of a pixel this wide is within half of the middle of something. */
  float cover(float away, float half_, float pixel) {
    return clamp((min(away + pixel * 0.5, half_) - max(away - pixel * 0.5, -half_)) / pixel, 0.0, 1.0);
  }
  /** How far from the nearest of a row of things this far apart. */
  float off(float at, float gap) { return abs(mod(at + gap * 0.5, gap) - gap * 0.5); }
  /** The same for a row of things, which run together into an even tone once a pixel holds several. */
  float row(float at, float gap, float half_, float pixel) {
    return mix(cover(off(at, gap), half_, pixel), 2.0 * half_ / gap, smoothstep(gap * 0.3, gap * 0.9, pixel));
  }
  /** A lamp thrown back off the road: long toward the eye, narrow across it. */
  float gleam(vec3 look, vec3 lamp) {
    float far = max(0.0, dot(lamp, look));
    vec3 miss = lamp - look * far;
    float wide = 0.7 + far * 0.02;
    float tall = 1.6 + far * 0.05;
    return exp(-(miss.x * miss.x) / (wide * wide) - (miss.y * miss.y) / (tall * tall));
  }
`

const ROAD = /* glsl */ `
  float kind = floor(vGround.x + 0.5);
  if (kind > 0.5) {
    float x = vGround.y, s = vGround.z;
    float wx = max(fwidth(x), 0.0005), ws = max(fwidth(s), 0.0005);
    vec3 tone = diffuseColor.rgb;
    float far = length(vWay);
    bool own = kind < 1.5, verge = kind > 2.5;
    bool bored = vLamps.x > 1.0 && vLamps.x < 60.0;
    // Across a lane: 0 in its middle, 15 at its edges.
    float lane = mod(x - vBounds.z, 30.0) - 15.0;
    float side = abs(lane);
    vec2 slab = vec2(floor((x - vBounds.z) / 30.0), floor(s / 20.0));
    if (!verge) {
      // Three plates to a lane, a shade lighter than what they lie on.
      float plate = cover(side, 4.2, wx) + cover(side - 8.9, 4.3, wx);
      vec3 plates = own ? tone * vec3(2.7, 2.42, 2.25) : tone * vec3(1.3, 1.3, 1.26);
      if (finely > 0.5) {
        float near = 1.0 - smoothstep(120.0, 420.0, far);
        float each = roll(slab + vec2(floor((lane + 15.0) / 10.0) * 7.0, 0.0));
        plates *= 1.0 + near * ((each - 0.5) * 0.2 + (each > 0.94 ? 0.14 : 0.0));
        // Where wheels, skids and keels have gone over it: two worn tracks in every lane, never quite even.
        float track = exp(-(side - 7.2) * (side - 7.2) / 5.0);
        float patchy = 0.6 + 0.4 * sin(s * 0.071 + slab.x * 2.1) * sin(s * 0.0263 + 1.7);
        plates *= 1.0 - near * 0.24 * track * patchy;
        // A joint every twenty metres, and a bolt at each corner of a plate.
        plates *= 1.0 - 0.5 * row(s, 20.0, 0.2, ws);
        plates *= 1.0 - near * 0.45 * cover(off(s, 20.0) - 1.1, 0.16, ws) * (cover(side - 5.6, 0.16, wx) + cover(side - 12.2, 0.16, wx));
      }
      tone = mix(tone, plates, plate);
    }
    if (own) {
      // A seam right across every forty metres, to feel the speed by.
      tone = mix(tone, vec3(0.042, 0.084, 0.168), (bored ? 0.0 : 0.9) * row(s, 40.0, 0.5, ws));
      // The light of each lamp of a tunnel, brightest under it.
      if (bored) {
        float across = (x - (vBounds.x + vBounds.y) * 0.5) / (vBounds.y - vBounds.x);
        tone += vec3(0.024, 0.032, 0.04) * exp(-off(s, 40.0) * off(s, 40.0) / 60.0) * (1.0 - 2.0 * across * across);
      }
    }
    tone *= 1.0 - 0.45 * vGround.w;

    // Lamps, thrown back off it. In the road's own directions: across, up and along.
    if (finely > 0.5 && far < 900.0) {
      float ch = cos(vLie.x), sh = sin(vLie.x), cp = cos(vLie.y), sp = sin(vLie.y);
      vec3 look = normalize(vec3(
        vWay.x * ch + vWay.z * sh,
        dot(vWay, vec3(-sh * sp, cp, ch * sp)),
        dot(vWay, vec3(sh * cp, sp, -ch * cp))));
      look.y = abs(look.y);
      float glance = pow(1.0 - look.y, 5.0);
      tone = mix(tone, skyAt(vec3(vWay.x / far, look.y, vWay.z / far)), 0.3 * glance * (1.0 - vGround.w) * (bored ? 0.0 : 1.0));
      if (vLamps.x > 1.0) {
        float gap = bored ? 40.0 : vLamps.x > 180.0 ? 240.0 : 120.0;
        float high = bored ? 26.0 : 7.0;
        float ahead = s + look.z / max(look.y, 0.001) * high;
        float beside = floor(s / gap + 0.5) * gap - s;
        vec3 light = bored ? vec3(1.0, 0.8, 0.24) : !own && !verge ? vec3(0.96, 0.29, 0.045) : gap > 180.0 ? vec3(0.96, 0.52, 0.018) : vec3(0.136, 0.79, 0.95);
        float shone = 0.0;
        if (bored) {
          // So close together that they run into two strips, brighter by each lamp.
          float on = ahead - s;
          shone = (gleam(look, vec3(vLamps.y - x, high, on)) + gleam(look, vec3(vLamps.z - x, high, on))) * (0.5 + 0.2 * cos(ahead / gap * 6.2832));
        } else {
          // The lamps on either side of where it looks up to, each fading as the next takes over.
          for (float k = 0.0; k < 2.0; k++) {
            float lamp = (floor(ahead / gap) + k) * gap;
            float share = 1.0 - smoothstep(0.35, 1.0, abs(lamp - ahead) / gap);
            if (!verge) shone += share * (gleam(look, vec3(vLamps.y - x, high, lamp - s)) + gleam(look, vec3(vLamps.z - x, high, lamp - s)));
          }
        }
        // And the pool of it on the ground round each.
        vec2 pools = vec2(vLamps.y - x, vLamps.z - x);
        float pool = exp(-(pools.x * pools.x + beside * beside) / 260.0) + exp(-(pools.y * pools.y + beside * beside) / 260.0);
        tone += light * (shone * (0.16 + 0.5 * glance) + (bored ? 0.0 : 0.16) * pool);
      }
    }

    if (!verge) {
      // Lines between lanes, wherever there is a lane on either side.
      float at = vBounds.z + floor((x - vBounds.z) / 30.0 + 0.5) * 30.0;
      float inside = step(vBounds.x + 18.0, at) * step(at, min(vBounds.y - 18.0, vBounds.w));
      float line = cover(x - at, own ? 0.45 : 0.35, wx) * row(s, 40.0, own ? 8.0 : 7.0, ws);
      float worn = finely > 0.5 ? 1.0 - 0.22 * roll(floor(vec2(x * 3.0, s * 1.3))) * (1.0 - smoothstep(30.0, 90.0, far)) : 1.0;
      vec3 paint = own ? vec3(0.708, 0.831, 0.991) : vec3(0.527, 0.275, 0.188);
      tone = mix(tone, paint * worn, inside * line);
      if (own) {
        // Studs: small, but they throw the ship's own lights back, so they are never less than a point.
        vec2 stud = vec2(max(0.3, wx * 0.55), max(0.45, ws * 0.55));
        float bright = 1.0 - smoothstep(260.0, 900.0, far);
        float mark = cover(x - at, stud.x, wx) * cover(off(s + 20.0, 40.0), stud.y, ws) * inside;
        tone = mix(tone, vec3(0.745, 0.89, 0.991), mark * bright);
        float edge = cover(off(s + 10.0, 20.0), stud.y, ws) * bright;
        tone = mix(tone, vec3(0.973, 0.376, 0.376), edge * cover(x - vBounds.x - 0.9, stud.x, wx));
        tone = mix(tone, vec3(0.745, 0.89, 0.991), edge * cover(x - vBounds.y + 0.9, stud.x, wx));
      }
    }
    diffuseColor.rgb = tone;
  }
`

export interface RoadSurface {
  material: MeshBasicMaterial
  /** Leaves the wear and the reflections out, where detail is dear. The markings stay. */
  setFine(fine: boolean): void
}

export function roadSurface(kit: Kit, sky: SkyLight): RoadSurface {
  const finely: IUniform<number> = { value: 1 }
  const material = kit.own(new MeshBasicMaterial({ vertexColors: true, side: DoubleSide }))
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, sky, { finely })
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${PARS_VERTEX}`)
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
         vGround = ground; vBounds = bounds; vLamps = lamplight.xyz; vLie = lie.xy;
         vWay = (modelMatrix * vec4(transformed, 1.0)).xyz - cameraPosition;`,
      )
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${PARS_FRAGMENT}`)
      .replace('#include <color_fragment>', `#include <color_fragment>\n${ROAD}`)
  }
  material.customProgramCacheKey = () => 'road'
  return { material, setFine: (fine) => void (finely.value = fine ? 1 : 0) }
}
