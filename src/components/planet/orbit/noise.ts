/** Noise for painting maps (GLSL) and for shaping rock (TypeScript). */

/** For `PaintedMap.glsl`. Everything is asked about a point in space. */
export const NOISE = /* glsl */ `
vec3 scatter(vec3 p) {
  uvec3 v = uvec3(ivec3(floor(p)) + 32768) * uvec3(1664525u, 22695477u, 214013u) + 1013904223u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  v ^= v >> 16u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  return vec3(v >> 8u) / 16777216.0;
}
/** Smooth, about -1 to 1. */
float noise(vec3 p) {
  vec3 i = floor(p), f = p - i, u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  float n[8];
  for (int k = 0; k < 8; k++) {
    vec3 c = vec3(k & 1, (k >> 1) & 1, (k >> 2) & 1);
    n[k] = dot(scatter(i + c) * 2.0 - 1.0, f - c);
  }
  return 1.15 * mix(mix(mix(n[0], n[1], u.x), mix(n[2], n[3], u.x), u.y), mix(mix(n[4], n[5], u.x), mix(n[6], n[7], u.x), u.y), u.z);
}
/** Noise on noise, up to 8 octaves: coasts, clouds. About -1 to 1. */
float fbm(vec3 p, int octaves) {
  float sum = 0.0, high = 0.5;
  for (int i = 0; i < 8; i++) {
    if (i >= octaves) break;
    sum += high * noise(p);
    p = p * 2.03 + 17.1;
    high *= 0.5;
  }
  return sum;
}
/** Sharp crests: mountains, seams. 0 to 1. */
float ridges(vec3 p, int octaves) {
  float sum = 0.0, high = 0.5;
  for (int i = 0; i < 8; i++) {
    if (i >= octaves) break;
    float n = 1.0 - abs(noise(p));
    sum += high * n * n;
    p = p * 2.07 + 11.3;
    high *= 0.5;
  }
  return sum;
}
/** Irregular cells: x is the distance to the nearest edge, y a number from 0 to 1 of that cell's own. */
vec2 cells(vec3 p) {
  vec3 i = floor(p);
  float near = 9.0, next = 9.0, own = 0.0;
  for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++) for (int z = -1; z <= 1; z++) {
    vec3 c = i + vec3(x, y, z), r = scatter(c);
    float d = distance(p, c + r);
    if (d < near) { next = near; near = d; own = fract(r.x * 7.0 + r.y * 3.0 + r.z); }
    else if (d < next) next = d;
  }
  return vec2(next - near, own);
}
`

/** Smooth noise about -1 to 1, different for each seed. For moving the corners of a body. */
export function noise3(seed: number): (x: number, y: number, z: number) => number {
  const corner = (i: number, j: number, k: number, x: number, y: number, z: number) => {
    let h = Math.imul(i, 374761393) ^ Math.imul(j, 668265263) ^ Math.imul(k, 1274126177) ^ Math.imul(seed, 1442695041)
    h = Math.imul(h ^ (h >>> 13), 1103515245)
    h ^= h >>> 16
    const part = (shift: number) => (((h >>> shift) & 1023) / 511.5 - 1)
    return part(0) * x + part(10) * y + part(20) * z
  }
  const ease = (t: number) => t * t * t * (t * (t * 6 - 15) + 10)
  const mix = (a: number, b: number, t: number) => a + (b - a) * t
  return (x, y, z) => {
    const [i, j, k] = [Math.floor(x), Math.floor(y), Math.floor(z)]
    const [fx, fy, fz] = [x - i, y - j, z - k]
    const [u, v, w] = [ease(fx), ease(fy), ease(fz)]
    const at = (a: number, b: number, c: number) => corner(i + a, j + b, k + c, fx - a, fy - b, fz - c)
    const flat = (c: number) => mix(mix(at(0, 0, c), at(1, 0, c), u), mix(at(0, 1, c), at(1, 1, c), u), v)
    return 1.15 * mix(flat(0), flat(1), w)
  }
}
