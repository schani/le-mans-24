// Wheels. The game's own are tyres of 128 triangles with a picture of a rim in them. For all cars nearby they are replaced here: tyre with side wall, letters and tread, rim, brake disc that glows after hard braking, calliper. Where a wheel is, how large, how it is steered and how far it has turned is read from the corners of the game's wheel in every picture, so nothing is guessed.
// Spokes that turn fast are blurred by formula: the share of the time that a spoke is in front of a point while the shutter is open.
import { PLACE, SKYMAP, HAZE, SHADOW, LIGHT } from './glsl.js'; import { F, AROUND } from './shaders.js'; import { decode } from './render.js';
const TABLES = [0x1eb2f0, 0x1e9584], FAR = 70, NEARBY = 16, MID = 32, MOST = 96, WORDS = 20, SHELLS = 5, NONE = new Float32Array(8), DEFAULT_LOOK = { kind: 0, count: 10, col: [0.3, 0.3, 0.31], paint: 0.1 }; // objects of the game that wheels are made of; metres up to which they are replaced; and drawn with all corners; most wheels; numbers for each; layers that make spokes thick
const RIM_A = 128, RIM_COS = new Float64Array(RIM_A), RIM_SIN = new Float64Array(RIM_A), FFT_RE = new Float64Array(RIM_A), FFT_IM = new Float64Array(RIM_A), BITREV = new Uint8Array(RIM_A);
for (let i = 0; i < RIM_A; i++) { const a = i / RIM_A * 2 * Math.PI; RIM_COS[i] = Math.cos(a); RIM_SIN[i] = Math.sin(a); let r = 0, v = i; for (let b = 0; b < 7; b++) { r = r << 1 | v & 1; v >>= 1; } BITREV[i] = r; }
const RIM_POW = new Float64Array(25), RIM_L = new Float64Array(RIM_A * 4), RIM_RGB = new Uint8Array(RIM_A * 12), RIM_ORD = new Int32Array(RIM_A * 4), RIM_RAD = [0.5, 0.6, 0.7, 0.8];
const SCR_STAMP = new Uint32Array(65536), SCR_X = new Float64Array(1024), SCR_Y = new Float64Array(1024), SCR_Z = new Float64Array(1024), SCR_U = new Float64Array(1024), SCR_V = new Float64Array(1024), SCR_I = new Int32Array(1024), SCR_R = new Float64Array(1024); let scrGen = 0;
const nextStamp = () => { if (++scrGen === 0xffffffff) { SCR_STAMP.fill(0); scrGen = 1; } return scrGen; };
const nthDesc = (ord, vals, n, k) => { let lo = 0, hi = n - 1; while (lo < hi) { const p = vals[ord[lo + hi >> 1]]; let i = lo, j = hi; while (i <= j) { while (vals[ord[i]] > p) i++; while (vals[ord[j]] < p) j--; if (i <= j) { const t = ord[i]; ord[i] = ord[j]; ord[j] = t; i++; j--; } } if (k <= j) hi = j; else if (k >= i) lo = i; else break; } };
const VS = F + PLACE + `
layout(location = 0) in vec4 aP; layout(location = 1) in vec3 aN; layout(location = 2) in vec4 iA; layout(location = 3) in vec4 iB; layout(location = 4) in vec4 iC; layout(location = 5) in vec4 iD; layout(location = 6) in vec4 iE; // aP: radius, place along the axis, angle, part. iA: middle, radius; iB: axis outwards, half width; iC: up, radius of the rim; iD: turned by, blur (angles), kind of rim, heat; iE: colour of the rim, side
out vec3 vP, vN; out vec3 vR; flat out float vPart; flat out vec4 vD, vE, vAxis; flat out vec4 vSize; void main() { vec3 a = iB.xyz, e2 = normalize(iC.xyz - a * dot(a, iC.xyz)), e1 = cross(a, e2); float r = aP.w < 0.5 ? mix(iC.w, iA.w, aP.x) : iC.w * aP.x, z = aP.y * iB.w, c = cos(aP.z), s = sin(aP.z); vec3 d = e1 * c + e2 * s, t = e2 * c - e1 * s, p = d * r + a * z;
  if (aP.w == 11.0) { float facet = cos(mod(aP.z-iD.x+0.5236,1.0472)-0.5236); p += d*r*(0.94/facet-1.0)*(1.0-smoothstep(0.04,0.35,iD.y)); }
  if (aP.w < 0.5) { float y = dot(p, e2), low = -(iA.w - 0.011); if (y < low) p += e2 * (low - y); p += a * sign(aP.y) * 0.010 * smoothstep(-iA.w * 0.62, -iA.w, y) * step(0.7, abs(aP.y)); } // the tyre is pressed flat on the ground
  vP = iA.xyz + p; vN = d * aN.x + a * aN.y + t * aN.z; vR = vec3(r, z, aP.z); vPart = aP.w; vD = iD; vE = iE; vAxis = vec4(a, iB.w); vSize = vec4(iA.w, iC.w, 0.0, 0.0); gl_Position = clip(vP); }`;
// the numbers of a point, and helpers; also for the poster look (cuts.js)
export const WHEEL = `
in vec3 vP, vN; in vec3 vR; flat in float vPart; flat in vec4 vD, vE, vAxis; flat in vec4 vSize; layout(location = 0) out vec4 o;
float h1(float n) { return fract(sin(n * 127.1 + 311.7) * 43758.5453); } float h2(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); } float value(vec2 p) { vec2 i = floor(p), f = p - i; f = f * f * (3.0 - 2.0 * f); return mix(mix(h2(i), h2(i + vec2(1, 0)), f.x), mix(h2(i + vec2(0, 1)), h2(i + 1.0), f.x), f.y); }
// share of a stretch b around x that lies in stripes of width D at all whole numbers
float upTo(float x, float D) { float i = floor(x + 0.5); return i * D + clamp(x - i, -0.5 * D, 0.5 * D); } float stripes(float x, float D, float b) { return clamp((upTo(x + 0.5 * b, D) - upTo(x - 0.5 * b, D)) / b, 0.0, 1.0); }
float pixel() { return 0.5 * (length(dFdx(vP)) + length(dFdy(vP))); }
// Four staggered rows on the rotor. Average over the shutter at speed.
float drilled(float q, float angle, float px) {
  float y = (q-0.456)*11.0, x = angle*3.81972 + floor(y+0.5)*0.31;
  vec2 d = (fract(vec2(x,y)+0.5)-0.5)*vec2(q*0.2618,0.09091);
  return mix(1.0-smoothstep(0.014,0.019+px,length(d)),0.06,smoothstep(0.008,0.048,px+vD.y*q));
}
// the spokes: how much of a point they cover; how they slope there; whether they stand still; hub, rim; place across (0 to 1) and around, size of a pixel
float spokes(out float slope, out float still, out float hub, out float ring, out float q, out float turn, out float px) { q = vR.x / vSize.y; turn = (vR.z - vD.x) * 0.1591549; px = pixel() / vSize.y; slope = 0.0; float b = max(vD.y * 0.1591549, pixel() / (6.28319 * vR.x)); int kind = int(vD.z + 0.5) / 64; float count = mod(floor(vD.z + 0.5), 64.0), cover;
  if (kind == 0) { float w = mix(0.34, 0.20, smoothstep(0.15, 0.95, q)); float x = turn * count; cover = stripes(x, w, b * count); slope = (x - floor(x + 0.5)) / w * 10.0; } // straight spokes
  else if (kind == 1) { float x = turn * count, k = smoothstep(0.45, 0.98, q) * 0.17, w = mix(0.28, 0.085, smoothstep(0.12, 0.6, q)); float a = stripes(x + k, w, b * count), d = stripes(x - k, w, b * count); cover = 1.0 - (1.0 - a) * (1.0 - d); float y = x + (fract(x + 0.5) > 0.5 ? -k : k); slope = (y - floor(y + 0.5)) / w * 5.0; } // some that fork
  else if (kind == 2) { float x = turn * count, k = (q - 0.55) * 0.16 * count, w = mix(0.40, 0.17, smoothstep(0.2, 0.9, q)), a = stripes(x + k, w, b * count), d = stripes(x - k, w, b * count); cover = 1.0 - (1.0 - a) * (1.0 - d); float y = x + k; slope = (y - floor(y + 0.5)) / w * 6.0; } // a net of thin ones
  else { float w = mix(0.62, 0.36, smoothstep(0.15, 0.8, q)) + 0.25 * smoothstep(0.82, 0.97, q); float x = turn * count; cover = stripes(x, w, b * count); slope = (x - floor(x + 0.5)) / w * 5.0; } // some broad ones
  still = 1.0 - smoothstep(0.01, 0.10, vD.y); hub = smoothstep(0.215 + px, 0.215 - px, q); ring = smoothstep(0.93 - px, 0.93 + px, q); return max(cover, max(hub, ring)); }
`;
const LOOK = F + SKYMAP + HAZE + SHADOW + LIGHT + AROUND + WHEEL + `// light on a point. inner: sunlight that would come through the rim, looked up in front of the wheel
vec3 shine(vec3 alb, vec3 n, float rough, vec3 f0, float coat, float ao, float inner) { vec3 v = -normalize(vP), l = uSun.xyz; if (dot(n, v) < 0.0) n = normalize(n - 1.02 * dot(n, v) * v); float open, nl = clamp(dot(n, l), 0.0, 1.0), nv = clamp(dot(n, v), 0.02, 1.0), s = nl > 0.0 ? sunlight(vP + vAxis.xyz * max(vAxis.w * 1.08 - vR.y, 0.0) * inner + n * 0.03, n) : 0.0; vec3 r = reflect(-v, n), amb = around(vP, n, open), sun = uSunCol.rgb * s * mix(1.0, ao, 0.6); if (uLamps.x > 0.5) amb += beams(vP, n); float up = mix(0.55, 1.0, open) * ao;
  vec3 c = alb * (sun / PI * nl + amb * ao) + (s > 0.0 ? highlight(n, v, l, rough, f0) * sun : vec3(0.0)) + mirrored(r, rough * 6.0) * envBrdf(f0, rough, nv) * up; float f = (0.04 + 0.96 * pow(1.0 - nv, 5.0)) * coat; return f > 0.0 ? c * (1.0 - f) + mirrored(r, 0.8) * f * up + (s > 0.0 ? highlight(n, v, l, 0.13, vec3(0.04)) * sun * coat : vec3(0.0)) : c; }
`;
const FS = LOOK + `uniform sampler2D uLetters; void main() { vec3 n = normalize(vN), c; float r = vR.x, z = vR.y / vAxis.w, turn = vR.z - vD.x, b = vD.y, px = pixel(); int part = int(vPart + 0.5); vec3 rim = vE.rgb;
  if (part == 0) { float t = (r - vSize.y) / (vSize.x - vSize.y), still = 1.0 - smoothstep(0.02, 0.35, b), wall = smoothstep(0.93, 0.86, t); float round1 = turn * 0.1591549, arc = turn * r; vec3 alb = vec3(0.030); float rough = 0.78;
    // tread: worn in bands around the tyre, rubber picked up at the shoulders, fine grain across
    float gShare = still * (1.0 - smoothstep(0.003, 0.012, px)), grain = gShare > 0.0 ? mix(0.5, value(vec2(arc * 60.0, z * 30.0)) * 0.6 + value(vec2(arc * 190.0, z * 90.0)) * 0.4, gShare) : 0.5;
    vec3 tread = vec3(0.0), side = vec3(0.0);
    if (wall < 1.0) { float band = value(vec2(z * 22.0, 3.0)) * 0.6 + value(vec2(z * 71.0, 9.0)) * 0.4; tread = vec3(0.050, 0.047, 0.044) * (0.65 + 0.45 * band + 0.5 * grain) + vec3(0.11, 0.094, 0.075) * smoothstep(0.54, 0.84, abs(z)) * grain * band; }
    // side wall: ribs, a ring of letters, dust
    vec2 gx = vec2(dFdx(arc), dFdx(r)), gy = vec2(dFdy(arc), dFdy(r));
    if (wall > 0.0) { float dust = 0.55 + 0.45 * value(vec2(round1 * 9.0, t * 3.0 + 5.0)); side = vec3(0.024, 0.024, 0.025) * (0.9 + 0.35 * grain) + vec3(0.030, 0.025, 0.018) * dust * smoothstep(0.35, 1.0, t); float ribs = stripes(t * 9.0 + 0.5, 0.22, max(9.0 * px / (vSize.x - vSize.y), 0.05)) * step(0.72, t); side *= 1.0 - 0.45 * ribs;
      vec2 q = vec2(round1 * 2.0, (t - 0.27) / 0.40); if (q.y > 0.0 && q.y < 1.0 && z > 0.0) { if (max(abs(gx.x), abs(gy.x)) > 0.5) gx = gy = vec2(px, 0.0); vec2 k = vec2(0.31831 / r, -2.5 / (vSize.x - vSize.y)); q.y = 1.0 - q.y; float ink = mix(0.30, textureGrad(uLetters, q, gx * k, gy * k).r, still); side = mix(side, vec3(0.96, 0.86, 0.62) * (0.75 + 0.25 * grain), ink * 0.98 * (0.35 + 0.65 * still)); } }
    alb = mix(tread, side, wall); rough = mix(0.86, 0.62, wall);
#ifdef WET
    rough *= 1.0 - 0.58 * uRain.y; alb *= 1.0 - 0.42 * uRain.y;
#endif
    float ao = mix(0.45, 1.0, smoothstep(-1.05, -0.5, z)); c = shine(alb, n, rough, vec3(0.035), 0.0, ao, 0.0); }
  else if (part == 1) { float ao = z > 0.72 ? 1.0 : mix(0.06, 0.42, smoothstep(-0.6, 0.72, z)); vec3 m = mix(rim, vec3(0.93), 0.85 * step(0.84, z)); c = shine(m * 0.32, n, 0.24, m * 0.8, 0.0, ao, 1.0); }
  else if (part == 2) c = shine(vec3(0.012), n, 0.8, vec3(0.03), 0.0, 0.25, 1.0);
  else if (part == 3) { float q = r / vSize.y, holes = drilled(q,turn,px/vSize.y); float grooves = value(vec2(q * 90.0, 1.0)); vec3 iron = vec3(0.34, 0.33, 0.32) * (0.75 + 0.4 * grooves); vec3 m = normalize(n + normalize(vN + 1e-3) * 0.0 + normalize(cross(vAxis.xyz, vec3(0.31, 0.7, 0.2))) * (grooves - 0.5) * 0.08); c = shine(iron * 0.22, m, 0.34, iron, 0.0, 0.62, 1.0) * (1.0 - 0.8 * holes); float hot = vD.w * vD.w * smoothstep(0.36, 0.55, q) * smoothstep(0.86, 0.72, q); c += vec3(9.0, 1.5, 0.16) * hot * (0.7 + 0.5 * grooves); }
  else if (part == 11) {
    vec3 metal = vE.w > 0.0 ? vec3(0.035,0.27,0.93) : vec3(0.92,0.045,0.016);
    c = shine(metal*0.54,n,0.24,metal*0.68,0.55,1.0,0.0)*smoothstep(0.042,0.063,r/vSize.y);
  }
  else if (part == 4) c = shine(rim * 0.2, n, 0.35, rim * 0.7, 0.0, 0.7, 1.0);
  else { vec3 paint = vE.w < 0.25 ? vec3(0.42, 0.012, 0.010) : vE.w < 0.5 ? vec3(0.55, 0.33, 0.02) : vE.w < 0.75 ? vec3(0.40, 0.27, 0.10) : vec3(0.05); c = shine(paint, n, 0.4, vec3(0.05), 0.8, 0.7, 1.0); }
  o = vec4(squeeze(hazed(c, vP) * uMisc.x), 1.0); }`;
// the spokes: layers of a slightly hollow disc, seen through between them (distant wheels draw one shell that analytically composites all 5)
const SPOKES = LOOK + `void main() { float slope, still, hub, ring, q, turn, px, cover = spokes(slope, still, hub, ring, q, turn, px), b = max(vD.y * 0.1591549, pixel() / (6.28319 * vR.x)), count = mod(floor(vD.z + 0.5), 64.0); if (cover < 0.02) discard; vec3 rim = vE.rgb;
  vec3 a = vAxis.xyz, n = normalize(vN); float edge = clamp(slope * 0.42, -1.0, 1.0); edge = sign(edge) * smoothstep(0.35, 1.0, abs(edge)) * still * (1.0 - hub) * (1.0 - ring) * (1.0 - smoothstep(0.03, 0.14, b * count)); vec3 t = normalize(cross(a, vN)); n = normalize(n + t * edge * 0.9); float ao; if (vPart > 11.5) { float u = 1.0 - cover, u2 = u * u, u4 = u2 * u2, c5 = 1.0 - u4 * u; ao = 1.0 - 0.1625 * cover * (u + 2.0 * u2 + 3.0 * u2 * u + 4.0 * u4) / max(c5, 1e-4); cover = c5; } else ao = mix(1.0, 0.35, (vPart - 6.0) / ${SHELLS - 1}.0); ao *= mix(0.75, 1.0, smoothstep(0.25, 0.6, q));
  vec3 m = rim; vec3 c = shine(m * 0.30, n, mix(0.30, 0.42, 1.0 - still), m * 0.75, 0.35, ao * mix(0.72, 1.0, ring), 1.0); o = vec4(squeeze(hazed(c, vP) * uMisc.x), cover); }`;
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], unit = v => { const l = Math.hypot(...v) || 1; return [v[0] / l, v[1] / l, v[2] / l]; }, base3 = (a, b, c) => { const x = unit(sub(b, a)), z = unit(cross(x, sub(c, a))); return [x, cross(z, x), z]; };
// corners and triangles for all 3 LODs packed directly into typed arrays
const RINGS1 = [
  [[0, -0.80, -0.5, -1], [0.3, -0.97, 0, -1], [0.62, -1.0, 0.12, -1], [0.86, -0.95, 0.5, -0.86], [0.965, -0.84, 0.86, -0.5], [1.0, -0.68, 1, -0.08], [1.006, 0, 1, 0], [1.0, 0.68, 1, 0.08], [0.978, 0.79, 0.94, 0.34], [0.935, 0.89, 0.74, 0.67], [0.82, 0.97, 0.42, 0.91], [0.62, 1.0, 0.12, 1], [0.3, 0.97, -0.05, 1], [0, 0.84, -0.4, 0.9]],
  [[1.03, 0.80, 0.8, 0.6], [1.035, 0.88, 0.5, 0.86], [1.0, 0.90, -0.3, 0.95], [0.965, 0.86, -0.9, 0.4], [0.95, 0.70, -1, 0.05], [0.93, 0.2, -1, 0], [0.92, -0.75, -1, 0]],
  [[0.95, -0.62, 0, 1], [0.0, -0.62, 0, 1]], [[0.80, 0.12, 1, 0], [0.80, 0.28, 1, 0]], [[0.80, 0.28, 0, 1], [0.36, 0.28, 0, 1]],
  [[0.36, 0.28, 0.6, 0.8], [0.30, 0.42, 0.9, 0.4], [0.18, 0.45, 0, 1], [0, 0.45, 0, 1]]
], PARTS1 = [0, 1, 2, 3, 3, 4], RINGS2 = [
  [[0.205, 0.62, 1, 0], [0.205, 0.711, 0.8, 0.6], [0.177, 0.75, 0, 1], [0.108, 0.75, 0, 1]],
  [[0.145, 0.738, 1, 0], [0.145, 0.91, 1, 0], [0.124, 0.938, 0, 1], [0.07, 0.938, 0, 1], [0.05, 0.88, -1, 0], [0, 0.88, 0, 1]]
], PARTS2 = [1, 11], SPOKE_Q = [0.0, 0.12, 0.215, 0.24, 0.5, 0.75, 0.96];
let wheelGeo = null;
function geometry() {
  if (wheelGeo) return wheelGeo;
  const specs = [[64, false], [28, true], [16, true]];
  let totalV = 0, totalI = 0;
  for (const [n, single] of specs) { totalV += (n + 1) * (41 + (single ? 7 : 7 * SHELLS)) + 128; totalI += n * (33 + (single ? 6 : 6 * SHELLS)) * 6 + 192; }
  const V = new Float32Array(totalV * 7), I = new Uint16Array(totalI), parts = [];
  let vi = 0, ii = 0;
  for (const [n, single] of specs) {
    const firstI = ii, ring = (P, part) => {
      const m = P.length, first = vi;
      for (let k = 0; k <= n; k++) { const ang = k / n * 2 * Math.PI; for (let i = 0; i < m; i++) { const p = P[i], o = vi++ * 7; V[o] = p[0]; V[o + 1] = p[1]; V[o + 2] = ang; V[o + 3] = part; V[o + 4] = p[2]; V[o + 5] = p[3]; V[o + 6] = 0; } }
      for (let k = 0; k < n; k++) for (let i = 0; i < m - 1; i++) { const a = first + k * m + i, b = a + m; I[ii++] = a; I[ii++] = b; I[ii++] = a + 1; I[ii++] = a + 1; I[ii++] = b; I[ii++] = b + 1; }
    };
    for (let r = 0; r < RINGS1.length; r++) ring(RINGS1[r], PARTS1[r]);
    { const lo = 0.44, hi = 0.885, z = 0.42, face = (r0, y0, t0, r1, y1, t1, r2, y2, t2, r3, y3, t3, nx, ny, nz) => { const f = vi; let o = vi * 7; vi += 4; V[o] = r0; V[o + 1] = y0; V[o + 2] = t0; V[o + 3] = 5; V[o + 4] = nx; V[o + 5] = ny; V[o + 6] = nz; V[o + 7] = r1; V[o + 8] = y1; V[o + 9] = t1; V[o + 10] = 5; V[o + 11] = nx; V[o + 12] = ny; V[o + 13] = nz; V[o + 14] = r2; V[o + 15] = y2; V[o + 16] = t2; V[o + 17] = 5; V[o + 18] = nx; V[o + 19] = ny; V[o + 20] = nz; V[o + 21] = r3; V[o + 22] = y3; V[o + 23] = t3; V[o + 24] = 5; V[o + 25] = nx; V[o + 26] = ny; V[o + 27] = nz; I[ii++] = f; I[ii++] = f + 1; I[ii++] = f + 2; I[ii++] = f + 2; I[ii++] = f + 1; I[ii++] = f + 3; };
      for (let i = 0; i < 6; i++) { const a = 0.35 + 0.9 * i / 6, b = 0.35 + 0.9 * (i + 1) / 6; face(lo + 0.05, z, a, hi - 0.03, z, a, lo + 0.05, z, b, hi - 0.03, z, b, 0, 1, 0); face(hi - 0.03, z, a, hi, z - 0.06, a, hi - 0.03, z, b, hi, z - 0.06, b, 0.7, 0.7, 0); face(hi, z - 0.06, a, hi, 0, a, hi, z - 0.06, b, hi, 0, b, 1, 0, 0); face(lo + 0.05, z, a, lo, z - 0.06, a, lo + 0.05, z, b, lo, z - 0.06, b, -0.7, 0.7, 0); face(lo, z - 0.06, a, lo, 0.29, a, lo, z - 0.06, b, lo, 0.29, b, -1, 0, 0); }
      face(lo + 0.03, z, 0.35, hi - 0.02, z, 0.35, lo, 0.29, 0.35, hi, 0.29, 0.35, 0, 0, -1); face(lo + 0.03, z, 1.25, hi - 0.02, z, 1.25, lo, 0.29, 1.25, hi, 0.29, 1.25, 0, 0, 1); }
    for (let r = 0; r < RINGS2.length; r++) ring(RINGS2[r], PARTS2[r]);
    const solid = ii - firstI;
    if (single) ring(SPOKE_Q.map(q => [q, 0.60 + 0.235 * q * q + (q < 0.23 ? 0.05 : 0), q ? -0.47 * q : 0, 1]), 12);
    else for (let s = SHELLS - 1; s >= 0; s--) ring(SPOKE_Q.map(q => [q, 0.60 + 0.235 * q * q - s * 0.044 + (q < 0.23 ? 0.05 : 0), q ? -0.47 * q : 0, 1]), 6 + s);
    parts.push({ solid, spokes: ii - firstI - solid, first: firstI });
  }
  return wheelGeo = { V, I, parts };
}
let letterCanvas = null;
function makeLetters() {
  if (letterCanvas) return letterCanvas;
  const c = new OffscreenCanvas(2048, 128), x = c.getContext('2d');
  x.fillStyle = '#000'; x.fillRect(0, 0, 2048, 128); x.fillStyle = '#fff'; x.textBaseline = 'middle';
  const put = (t, font, at, wide) => { x.font = font; x.save(); x.translate(at, 68); x.scale(wide / x.measureText(t).width, 1); x.fillText(t, 0, 0); x.restore(); };
  put('LE MANS 24', 'italic 900 118px Arial, Helvetica, sans-serif', 60, 1080); put('RACING SLICK', '700 62px Arial, Helvetica, sans-serif', 1330, 480);
  for (const at of [1180, 1860]) for (let j = 0; j < 3; j++) x.fillRect(at + j * 34, 30, 22, 74);
  return letterCanvas = c;
}
export class Wheels {
  reflected() {
    const { gl } = this.s;
    // Compact 16-segment tyre + rim mesh for the blurred road reflection (~8x fewer triangles).
    const V = [], I = [], n = 16, ring = (P, part) => {
      const m = P.length, first = V.length / 7;
      for (let k = 0; k <= n; k++) for (let i = 0; i < m; i++) V.push(P[i][0], P[i][1], k / n * 2 * Math.PI, part, P[i][2], P[i][3], 0);
      for (let k = 0; k < n; k++) for (let i = 0; i < m - 1; i++) { const a = first + k * m + i, b = a + m; I.push(a, b, a + 1, a + 1, b, b + 1); }
    };
    ring([[0, -0.82, 0, -1], [0.75, -0.97, 0.3, -0.95], [1.0, -0.70, 1, -0.08], [1.006, 0, 1, 0], [1.0, 0.70, 1, 0.08], [0.75, 0.97, 0.3, 0.95], [0, 0.84, 0, 1]], 0);
    ring([[1.0, 0.86, 0, 1], [0.0, 0.86, 0, 1]], 1);
    const vao = this.rvao = gl.createVertexArray(); gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(V), gl.STATIC_DRAW);
    gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 28, 0); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 28, 16);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(I), gl.STATIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.at);
    for (let k = 0; k < 7; k++) { gl.enableVertexAttribArray(k); if (k > 1) { gl.vertexAttribPointer(k, 4, gl.FLOAT, false, WORDS * 4, (k - 2) * 16); gl.vertexAttribDivisor(k, 1); } }
    gl.bindVertexArray(null); this.rCount = I.length;
    const inverted = VS.replace('void main()', 'uniform float uWeight[96]; flat out float vWeight; void main()')
      .replace('vP = iA.xyz + p;', 'vWeight = uWeight[gl_InstanceID]; vP = iA.xyz + p;');
    return this.s.program(inverted.replace('clip(vP)', 'clip(vP - 2.0*e2*(dot(p,e2) + iA.w - 0.019)); gl_Position.y = 0.86*gl_Position.y + 0.14*gl_Position.w'), F + `
      in vec3 vN, vP; flat in float vPart, vWeight; flat in vec4 vD; out vec4 o;
      void main() {
        float heat = vPart > 0.5 ? pow(vD.w, 3.0) : 0.0;
        vec3 c = (uSky.rgb + uSunCol.rgb * max(0.0, dot(vN,uSun.xyz)) / PI) * (vPart < 0.5 ? 0.018 : 0.10);
        o = vWeight * vec4(sqrt(c*uMisc.x + vec3(1.0,0.16,0.015)*heat)*0.5,1.0) * (1.0-smoothstep(10.0,17.0,length(vP)));
      }`);
  }
  // Reuse the instances already uploaded for the main view, with the compact reflection mesh.
  reflect(p, limit, opacity) {
    const { gl } = this.s; let n = 0;
    const weights = this.weights ??= new Float32Array(MOST);
    for (let i=0; i<this.n && this._order[i].d < limit+2.2; i++) {
      weights[i] = opacity.get(this._order[i].id) ?? 0;
      if (weights[i]) n = i+1;
    }
    if (!n) return;
    gl.bindVertexArray(this.rvao); gl.useProgram(p.p);
    gl.uniform1fv(p.u.uWeight, weights, 0, n);
    gl.drawElementsInstanced(gl.TRIANGLES, this.rCount, gl.UNSIGNED_SHORT, 0, n);
  }
  dry() { const Y = this.s.style?.wheel, U = { ...this.s.style?.units, uLetters: 28 }; return this.s.program(VS, Y?.fs ?? FS, U); }
  wet() { return this.s.program(VS, FS.replace('void main()', '\n#define WET\nvoid main()'), { uLetters: 28 }); }
  constructor(s) { this.s = s; const { gl } = s; const Y = s.style?.wheel, U = { ...s.style?.units, uLetters: 28 }; if (!s.wetStart) this.p = this.dry(); this.q = s.program(VS, Y?.spokes ?? SPOKES, U); this.known = new Map(); this.cars = new Map(); this._rimTex = new Map(); this.data = new Float32Array(MOST * WORDS); this.list = Array.from({ length: MOST }, () => ({ d: 0, cx: 0, cy: 0, cz: 0, ax: 0, ay: 0, az: 0, ux: 0, uy: 0, uz: 0, angle: 0, k: null })); this.n = 0; this._near = []; this._ids = new Map(); this._all = []; this._seen = new Map(); this._seenList = []; this._laterR = []; this._laterK = []; this._laterS = []; this._laterO = []; this._frames = new Map(); this._framePool = new Map(); this._order = []; this._cuts = [0, 0, 0, 0];
    const G = geometry(); this.parts = G.parts; this.vao = gl.createVertexArray(); gl.bindVertexArray(this.vao); gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, G.V, gl.STATIC_DRAW); gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 28, 0); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 28, 16); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, G.I, gl.STATIC_DRAW); this.at = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, this.at); gl.bufferData(gl.ARRAY_BUFFER, this.data.byteLength, gl.STREAM_DRAW); for (let k = 0; k < 7; k++) { gl.enableVertexAttribArray(k); if (k > 1) gl.vertexAttribDivisor(k, 1); } gl.bindVertexArray(null);
    // what is written on the tyres (uploaded in prepare(), after shader compilation finishes, so it never stalls the constructor behind the shader queue)
    this.letters = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, this.letters); gl.texStorage2D(gl.TEXTURE_2D, 12, gl.R8, 2048, 128); if (s.aniso) gl.texParameterf(gl.TEXTURE_2D, s.aniso.TEXTURE_MAX_ANISOTROPY_EXT, 8); gl.bindTexture(gl.TEXTURE_2D, null); this._lettersReady = false; }
  // finds the wheels in the picture; marks what they replace (`skip` in the lists of scene.js)
  find(pic, lists, cars, cam, time) {
    const R = pic.recs, C = pic.corners, X = pic.cornersF ?? (this.floats?.buffer === C.buffer && this.floats.byteOffset === C.byteOffset && this.floats.length === C.length ? this.floats : this.floats = new Float32Array(C.buffer, C.byteOffset, C.length));
    const M = cam.M, m0 = M[0], m1 = M[1], m2 = M[2], m3 = M[3], m4 = M[4], m5 = M[5], m6 = M[6], m7 = M[7], m8 = M[8], gx = 1 / cam.px, gy = 1 / cam.py, gz = 1 / cam.w, idx = pic.idx;
    this.n = 0; this.frames = null;
    const near = this._near; near.length = 0;
    const ids = this._ids; ids.clear();
    for (let i = 0, L = cars.length; i < L; i++) { const c = cars[i]; if (c.d < FAR) { near.push(c); ids.set(c.id, c); } }
    if (!near.length) return;
    // Match nearby cars to per-wheel simulation data when the new simulation is active (own spin, camber, steer, travel, brake heat)
    const simMap = this._simMap ??= new Map(); simMap.clear();
    const W = pic.wheels;
    if (W && W.length > 4) {
      const WU = this._wU32?.buffer === W.buffer && this._wU32.byteOffset === W.byteOffset ? this._wU32 : this._wU32 = new Uint32Array(W.buffer, W.byteOffset, 4), sn = WU[2], sOff = WU[3];
      if (sn > 0 && sOff + sn * 28 <= W.length) {
        const ex = cam.eye[0], ey = cam.eye[1], ez = cam.eye[2];
        for (let i = 0; i < near.length; i++) {
          const c = near[i], cx = c.at[0] + ex, cy = c.at[1] + ey, cz = c.at[2] + ez;
          let best = -1, bestD = 9;
          for (let j = 0; j < sn; j++) {
            const o = sOff + j * 28, dx = W[o] - cx, dy = W[o + 1] - cy, dz = W[o + 2] - cz, d2 = dx * dx + dy * dy + dz * dz;
            if (d2 < bestD) { bestD = d2; best = o; }
          }
          if (best >= 0) simMap.set(c.id, best);
        }
      }
    }
    const all = this._all; all.length = 0;
    for (let li = 0; li < 2; li++) { const list = li ? lists.glass : lists.solid; for (let i = 0, L = list.length; i < L; i++) { const r = list[i]; if (r.c === 2 || r.c === 4) { const t = R[r.q + 10] & 0x1fffff; if (t === TABLES[0] || t === TABLES[1]) all.push(r); } } }
    this.round = (this.round ?? 0) + 1;
    const seen = this._seen, seenList = this._seenList, laterR = this._laterR, laterK = this._laterK, laterS = this._laterS, laterO = this._laterO;
    seen.clear(); seenList.length = 0; let nl = 0;
    // tyres first; what turns out to be nothing is looked at again after a while only
    for (let i = 0, L = all.length; i < L; i++) {
      const r = all[i], q = r.q, n = R[q + 5], key = R[q + 11] * 4096 + n, f = R[q + 4];
      let sig = n;
      const i0 = idx[f] * 8, i1 = idx[f + 1] * 8, i2 = idx[f + 2] * 8;
      sig = Math.imul(sig ^ C[i0 + 3], 0x01000193) ^ C[i0 + 4];
      sig = Math.imul(sig ^ C[i1 + 3], 0x01000193) ^ C[i1 + 4];
      sig = Math.imul(sig ^ C[i2 + 3], 0x01000193) ^ C[i2 + 4];
      let k = this.known.get(key);
      if (!k || k.sig !== sig || k.until < this.round) {
        k = this.study(r, pic, X, M, gx, gy, gz, near);
        if (k === undefined) { laterR[nl] = r; laterK[nl] = key; laterS[nl] = sig; laterO[nl] = null; nl++; continue; }
        k.sig = sig; k.until = 1e12; this.known.set(key, k);
      }
      if (k.tyre) {
        const w = this.follow(k, q, pic, X, M, gx, gy, gz, near, cam, time);
        if (w) { r.skip = true; seen.set(k, w); seenList.push(w); }
      } else { laterR[nl] = r; laterK[nl] = key; laterS[nl] = sig; laterO[nl] = k; nl++; }
    }
    // then what belongs to them
    for (let i = 0; i < nl; i++) {
      const r = laterR[i]; let k = laterO[i];
      if (!k) { const key = laterK[i]; k = this.belongs(r, pic, X, M, gx, gy, gz, seenList); k.sig = laterS[i]; k.until = k.of ? 1e12 : this.round + 90 + (key & 63); this.known.set(key, k); }
      if (k.of && seen.has(k.of)) r.skip = true;
    }
    this.measure(pic, lists, ids, cam, X, M, gx, gy, gz);
    if (this.known.size > 4000) this.known.clear();
    const order = this._order; order.length = this.n;
    for (let i = 0; i < this.n; i++) order[i] = this.list[i];
    order.sort((a, b) => a.d - b.d);
  }
  // looks at a new object: a tyre? undefined: may be part of one
  study({ q, t }, pic, X, M, gx, gy, gz, near) {
    const R = pic.recs, n = R[q + 5], f = R[q + 4]; if (t !== 4 || n < 120 || n > 1200) return undefined;
    const idx = pic.idx, m0 = M[0], m1 = M[1], m2 = M[2], m3 = M[3], m4 = M[4], m5 = M[5], m6 = M[6], m7 = M[7], m8 = M[8];
    const gen = nextStamp(); let nv = 0, mx = 0, my = 0, mz = 0;
    for (let k = f, e = f + n; k < e; k++) {
      const vi = idx[k];
      if (SCR_STAMP[vi] !== gen) {
        SCR_STAMP[vi] = gen; const p = vi * 8, ww = gz / Math.max(X[p + 2], 1e-9), pa = (X[p] / 320 - 1) * ww * gx, pb = (1 - X[p + 1] / 240) * ww * gy;
        const px = m0 * pa + m1 * pb + m2 * ww, py = m3 * pa + m4 * pb + m5 * ww, pz = m6 * pa + m7 * pb + m8 * ww;
        SCR_I[nv] = vi; SCR_X[nv] = px; SCR_Y[nv] = py; SCR_Z[nv] = pz; SCR_U[nv] = k - f;
        mx += px; my += py; mz += pz; nv++;
        if (nv >= 1024) return undefined;
      }
    }
    mx /= nv; my /= nv; mz /= nv;
    let car = null, best = 3.2;
    for (let i = 0; i < near.length; i++) { const c = near[i], ca = c.at, d = Math.hypot(ca[0] - mx, ca[1] - my, ca[2] - mz); if (d < best) { best = d; car = c; } }
    if (!car) return undefined;
    const rt = car.right, ca = car.at, off = (mx - ca[0]) * rt[0] + (my - ca[1]) * rt[1] + (mz - ca[2]) * rt[2], side = Math.sign(off);
    if (Math.abs(off) < 0.4) return undefined;
    let ax = 0, ay = 0, az = 0;
    for (let k = f, e = f + n; k < e; k += 3) {
      let p = idx[k] * 8, ww = gz / Math.max(X[p + 2], 1e-9), pa = (X[p] / 320 - 1) * ww * gx, pb = (1 - X[p + 1] / 240) * ww * gy;
      const x0 = m0 * pa + m1 * pb + m2 * ww, y0 = m3 * pa + m4 * pb + m5 * ww, z0 = m6 * pa + m7 * pb + m8 * ww;
      p = idx[k + 1] * 8; ww = gz / Math.max(X[p + 2], 1e-9); pa = (X[p] / 320 - 1) * ww * gx; pb = (1 - X[p + 1] / 240) * ww * gy;
      const u0 = m0 * pa + m1 * pb + m2 * ww - x0, u1 = m3 * pa + m4 * pb + m5 * ww - y0, u2 = m6 * pa + m7 * pb + m8 * ww - z0;
      p = idx[k + 2] * 8; ww = gz / Math.max(X[p + 2], 1e-9); pa = (X[p] / 320 - 1) * ww * gx; pb = (1 - X[p + 1] / 240) * ww * gy;
      const v0 = m0 * pa + m1 * pb + m2 * ww - x0, v1 = m3 * pa + m4 * pb + m5 * ww - y0, v2 = m6 * pa + m7 * pb + m8 * ww - z0;
      const nx = u1 * v2 - u2 * v1, ny = u2 * v0 - u0 * v2, nz = u0 * v1 - u1 * v0, l = Math.hypot(nx, ny, nz) || 1;
      const z = (nx * rt[0] + ny * rt[1] + nz * rt[2]) / l;
      if (Math.abs(z) > 0.7) { const s = Math.sign(z) * side; ax += nx * s; ay += ny * s; az += nz * s; }
    }
    const aL = Math.hypot(ax, ay, az); if (!aL) return undefined;
    ax /= aL; ay /= aL; az /= aL;
    const ah = car.ahead, ahDotA = ah[0] * ax + ah[1] * ay + ah[2] * az;
    let e1x = ah[0] - ax * ahDotA, e1y = ah[1] - ay * ahDotA, e1z = ah[2] - az * ahDotA;
    const e1L = Math.hypot(e1x, e1y, e1z) || 1; e1x /= e1L; e1y /= e1L; e1z /= e1L;
    const e2x = ay * e1z - az * e1y, e2y = az * e1x - ax * e1z, e2z = ax * e1y - ay * e1x;
    for (let i = 0; i < nv; i++) {
      const px = SCR_X[i] - mx, py = SCR_Y[i] - my, pz = SCR_Z[i] - mz;
      SCR_X[i] = px * e1x + py * e1y + pz * e1z; SCR_Y[i] = px * e2x + py * e2y + pz * e2z; SCR_Z[i] = px * ax + py * ay + pz * az;
    }
    let cx = 0, cy = 0;
    for (let k = 0; k < 8; k++) {
      const w = k * Math.PI / 8, cc = Math.cos(w), ss = Math.sin(w);
      let lo = Infinity, hi = -Infinity;
      for (let i = 0; i < nv; i++) { const d = SCR_X[i] * cc + SCR_Y[i] * ss; if (d < lo) lo = d; if (d > hi) hi = d; }
      const md = (hi + lo) * 0.5; cx += md * cc * 0.25; cy += md * ss * 0.25;
    }
    let big = 0;
    for (let i = 0; i < nv; i++) { SCR_X[i] -= cx; SCR_Y[i] -= cy; const r = Math.hypot(SCR_X[i], SCR_Y[i]); SCR_R[i] = r; if (r > big) big = r; }
    const big85 = big * 0.85; let z0 = Infinity, z1 = -Infinity;
    for (let i = 0; i < nv; i++) if (SCR_R[i] > big85) { const z = SCR_Z[i]; if (z < z0) z0 = z; if (z > z1) z1 = z; }
    const H = (z1 - z0) * 0.5; if (big < 0.24 || big > 0.48 || H < 0.08 || H > 0.28) return undefined;
    const zc = (z0 + z1) * 0.5, z3 = 0.3 * H; let inner = Infinity, iA = 0;
    for (let i = 0; i < nv; i++) { SCR_Z[i] -= zc; if (SCR_Z[i] > z3 && SCR_R[i] < inner) inner = SCR_R[i]; if (SCR_R[i] > SCR_R[iA]) iA = i; }
    const Ax = SCR_X[iA], Ay = SCR_Y[iA], Az = SCR_Z[iA];
    let iB = iA, bestD = 0;
    for (let i = 0; i < nv; i++) { const d = Math.hypot(SCR_X[i] - Ax, SCR_Y[i] - Ay, SCR_Z[i] - Az); if (d > bestD) { bestD = d; iB = i; } }
    const abx = SCR_X[iB] - Ax, aby = SCR_Y[iB] - Ay, abz = SCR_Z[iB] - Az;
    let iE = iA, bestAr = 0;
    for (let i = 0; i < nv; i++) {
      const dx = SCR_X[i] - Ax, dy = SCR_Y[i] - Ay, dz = SCR_Z[i] - Az;
      const ar = Math.hypot(aby * dz - abz * dy, abz * dx - abx * dz, abx * dy - aby * dx);
      if (ar > bestAr) { bestAr = ar; iE = i; }
    }
    const invAB = bestD || 1, b0x = abx / invAB, b0y = aby / invAB, b0z = abz / invAB;
    const aex = SCR_X[iE] - Ax, aey = SCR_Y[iE] - Ay, aez = SCR_Z[iE] - Az;
    let b2x = b0y * aez - b0z * aey, b2y = b0z * aex - b0x * aez, b2z = b0x * aey - b0y * aex;
    const b2L = Math.hypot(b2x, b2y, b2z) || 1; b2x /= b2L; b2y /= b2L; b2z /= b2L;
    const b1x = b2y * b0z - b2z * b0y, b1y = b2z * b0x - b2x * b0z, b1z = b2x * b0y - b2y * b0x;
    return { tyre: true, c0: SCR_U[iA], c1: SCR_U[iB], c2: SCR_U[iE], ax: Ax, ay: Ay, az: Az, b0x, b0y, b0z, b1x, b1y, b1z, b2x, b2y, b2z, long: bestD, R: big, R106_2: (big * 1.06) ** 2, H, Hlim: H * 1.35 + 0.03, rim: inner > big * 0.45 && inner < big * 0.86 ? inner : big * 0.7, side, front: (mx - ca[0]) * ah[0] + (my - ca[1]) * ah[1] + (mz - ca[2]) * ah[2] > 0, car: car.id, heat: 0, speed: 0, spin: 0, brake: 0, hasLast: false, lx: 0, ly: 0, lz: 0, la: 0, lt: 0 };
  }
  // where a known tyre is now
  follow(k, q, pic, X, M, gx, gy, gz, near, cam, time) {
    if (this.n >= MOST) return null;
    const f = pic.recs[q + 4], idx = pic.idx, m0 = M[0], m1 = M[1], m2 = M[2], m3 = M[3], m4 = M[4], m5 = M[5], m6 = M[6], m7 = M[7], m8 = M[8];
    let p = idx[f + k.c0] * 8, ww = gz / Math.max(X[p + 2], 1e-9), pa = (X[p] / 320 - 1) * ww * gx, pb = (1 - X[p + 1] / 240) * ww * gy;
    const Ax = m0 * pa + m1 * pb + m2 * ww, Ay = m3 * pa + m4 * pb + m5 * ww, Az = m6 * pa + m7 * pb + m8 * ww;
    p = idx[f + k.c1] * 8; ww = gz / Math.max(X[p + 2], 1e-9); pa = (X[p] / 320 - 1) * ww * gx; pb = (1 - X[p + 1] / 240) * ww * gy;
    const Bx = m0 * pa + m1 * pb + m2 * ww, By = m3 * pa + m4 * pb + m5 * ww, Bz = m6 * pa + m7 * pb + m8 * ww;
    const abx = Bx - Ax, aby = By - Ay, abz = Bz - Az, abL = Math.sqrt(abx * abx + aby * aby + abz * abz);
    if (Math.abs(abL - k.long) > 0.02) { k.sig = null; return null; }
    p = idx[f + k.c2] * 8; ww = gz / Math.max(X[p + 2], 1e-9); pa = (X[p] / 320 - 1) * ww * gx; pb = (1 - X[p + 1] / 240) * ww * gy;
    const Ex = m0 * pa + m1 * pb + m2 * ww, Ey = m3 * pa + m4 * pb + m5 * ww, Ez = m6 * pa + m7 * pb + m8 * ww;
    // base3(A, B, E)
    const invAB = abL || 1, x0 = abx / invAB, x1 = aby / invAB, x2 = abz / invAB;
    const aex = Ex - Ax, aey = Ey - Ay, aez = Ez - Az;
    const cz0 = x1 * aez - x2 * aey, cz1 = x2 * aex - x0 * aez, cz2 = x0 * aey - x1 * aex, zL = Math.sqrt(cz0 * cz0 + cz1 * cz1 + cz2 * cz2) || 1;
    const z0 = cz0 / zL, z1 = cz1 / zL, z2 = cz2 / zL;
    const y0 = z1 * x2 - z2 * x1, y1 = z2 * x0 - z0 * x2, y2 = z0 * x1 - z1 * x0;
    // turn(k.a), turn([0,0,1]), turn([1,0,0])
    const la0 = k.b0x * k.ax + k.b0y * k.ay + k.b0z * k.az, la1 = k.b1x * k.ax + k.b1y * k.ay + k.b1z * k.az, la2 = k.b2x * k.ax + k.b2y * k.ay + k.b2z * k.az;
    const cx = Ax - (x0 * la0 + y0 * la1 + z0 * la2), cy = Ay - (x1 * la0 + y1 * la1 + z1 * la2), cz = Az - (x2 * la0 + y2 * la1 + z2 * la2);
    const d2 = cx * cx + cy * cy + cz * cz; if (d2 > FAR * FAR) return null;
    const d = Math.sqrt(d2);
    const ax = x0 * k.b0z + y0 * k.b1z + z0 * k.b2z, ay = x1 * k.b0z + y1 * k.b1z + z1 * k.b2z, az = x2 * k.b0z + y2 * k.b1z + z2 * k.b2z;
    const fx = x0 * k.b0x + y0 * k.b1x + z0 * k.b2x, fy = x1 * k.b0x + y1 * k.b1x + z1 * k.b2x, fz = x2 * k.b0x + y2 * k.b1x + z2 * k.b2x;
    let car = near[0], bestD = 1e18;
    for (let i = 0, L = near.length; i < L; i++) { const c = near[i], ca = c.at, dx = ca[0] - cx, dy = ca[1] - cy, dz = ca[2] - cz, cd = dx * dx + dy * dy + dz * dz; if (cd < bestD) { bestD = cd; car = c; } }
    const up = car.up, uDotA = up[0] * ax + up[1] * ay + up[2] * az;
    const r2x = up[0] - ax * uDotA, r2y = up[1] - ay * uDotA, r2z = up[2] - az * uDotA, r2L = Math.sqrt(r2x * r2x + r2y * r2y + r2z * r2z) || 1;
    const e2x = r2x / r2L, e2y = r2y / r2L, e2z = r2z / r2L;
    const e1x = ay * e2z - az * e2y, e1y = az * e2x - ax * e2z, e1z = ax * e2y - ay * e2x;
    const angle = Math.atan2(fx * e2x + fy * e2y + fz * e2z, fx * e1x + fy * e1y + fz * e1z);
    // how fast it turns, from how far it has come and how far it has turned; the disc gets hot when the car slows down hard
    const eye = cam.eye, atx = cx + eye[0], aty = cy + eye[1], atz = cz + eye[2], dt = k.hasLast ? time - k.lt : 0;
    if (dt > 0 && dt < 0.1) {
      const ah = car.ahead, v = ((atx - k.lx) * ah[0] + (aty - k.ly) * ah[1] + (atz - k.lz) * ah[2]) / dt;
      if (Math.abs(v) < 130) {
        const slow = Math.max(0, (k.speed - v) / dt);
        k.brake += (Math.min(slow, 30) - k.brake) * Math.min(1, dt * 8);
        car.braking = Math.max(car.braking ?? 0, Math.min(1, Math.max(0, (k.brake - 3) / 4)));
        k.speed = v; car.speed = v;
        const guess = -v * (e1x * ah[0] + e1y * ah[1] + e1z * ah[2]) / k.R * dt, turned = angle - k.la;
        k.spin = (turned + Math.round((guess - turned) / 6.2831853) * 6.2831853) / dt;
        k.heat = Math.min(1, Math.max(0, k.heat + Math.max(0, k.brake - 5) * v * 0.0011 * dt - k.heat * dt * 0.42));
      }
    } else if (dt > 1 || dt < 0) k.heat = 0;
    if (!k.hasLast || dt) { k.hasLast = true; k.lx = atx; k.ly = aty; k.lz = atz; k.la = angle; k.lt = time; }
    const w = this.list[this.n++]; w.id = car.id; w.d = d; w.cx = cx; w.cy = cy; w.cz = cz; w.ax = ax; w.ay = ay; w.az = az; w.ux = e2x; w.uy = e2y; w.uz = e2z; w.angle = angle; w.k = k;
    const sOff = this._simMap?.get(car.id);
    if (sOff !== undefined) {
      const W = pic.wheels, q = sOff + 4 + ((k.front ? 0 : 2) + (k.side > 0 ? 1 : 0)) * 6;
      const steer = W[q], camber = W[q + 1], turned = W[q + 2], spin = W[q + 3], bTemp = W[q + 5];
      const ah = car.ahead, rt = car.right, s = k.side, cs = Math.cos(steer), ss = Math.sin(steer), cc = Math.cos(camber), sc = Math.sin(camber);
      const fx = cs * ah[0] - ss * rt[0], fy = cs * ah[1] - ss * rt[1], fz = cs * ah[2] - ss * rt[2];
      const a0x = s * (cs * rt[0] + ss * ah[0]), a0y = s * (cs * rt[1] + ss * ah[1]), a0z = s * (cs * rt[2] + ss * ah[2]);
      const nax = cc * a0x - sc * up[0], nay = cc * a0y - sc * up[1], naz = cc * a0z - sc * up[2];
      const nux = cc * up[0] + sc * a0x, nuy = cc * up[1] + sc * a0y, nuz = cc * up[2] + sc * a0z;
      const ne1x = nay * nuz - naz * nuy, ne1y = naz * nux - nax * nuz, ne1z = nax * nuy - nay * nux;
      const rSign = (ne1x * fx + ne1y * fy + ne1z * fz) >= 0 ? -1 : 1;
      w.ax = nax; w.ay = nay; w.az = naz; w.ux = nux; w.uy = nuy; w.uz = nuz;
      w.angle = rSign * turned; k.spin = rSign * spin; k.heat = Math.max(0, Math.min(1, (bTemp - 260) / 480));
    }
    if (k.front) car.steer = Math.max(-0.86, Math.min(0.86, -4*k.side*(w.ax*car.ahead[0]+w.ay*car.ahead[1]+w.az*car.ahead[2])));
    return w;
  }
  // is this the brake disc, the rim, …: lies wholly within one of the wheels?
  belongs(r, pic, X, M, gx, gy, gz, seenList) {
    const sl = seenList.length; if (!sl) return {};
    const q = r.q, R = pic.recs, f = R[q + 4], n = R[q + 5], idx = pic.idx; if (!n) return {};
    const m0 = M[0], m1 = M[1], m2 = M[2], m3 = M[3], m4 = M[4], m5 = M[5], m6 = M[6], m7 = M[7], m8 = M[8];
    // test first vertex against every wheel; rejects 99% of non-wheel meshes immediately without allocations
    const p0 = idx[f] * 8, w0 = gz / Math.max(X[p0 + 2], 1e-9), a0 = (X[p0] / 320 - 1) * w0 * gx, b0 = (1 - X[p0 + 1] / 240) * w0 * gy;
    const x0 = m0 * a0 + m1 * b0 + m2 * w0, y0 = m3 * a0 + m4 * b0 + m5 * w0, z0 = m6 * a0 + m7 * b0 + m8 * w0;
    for (let wi = 0; wi < sl; wi++) {
      const w = seenList[wi], k = w.k, cx = w.cx, cy = w.cy, cz = w.cz, ax = w.ax, ay = w.ay, az = w.az, r2Max = k.R106_2, zMax = k.Hlim;
      let ox = x0 - cx, oy = y0 - cy, oz = z0 - cz, zz = ox * ax + oy * ay + oz * az;
      if (ox * ox + oy * oy + oz * oz - zz * zz >= r2Max || (zz < 0 ? -zz : zz) >= zMax) continue;
      let ok = true;
      for (let i = f + 1, e = f + n; i < e; i++) {
        const pi = idx[i] * 8, ww = gz / Math.max(X[pi + 2], 1e-9), pa = (X[pi] / 320 - 1) * ww * gx, pb = (1 - X[pi + 1] / 240) * ww * gy;
        ox = m0 * pa + m1 * pb + m2 * ww - cx; oy = m3 * pa + m4 * pb + m5 * ww - cy; oz = m6 * pa + m7 * pb + m8 * ww - cz;
        zz = ox * ax + oy * ay + oz * az;
        if (ox * ox + oy * oy + oz * oz - zz * zz >= r2Max || (zz < 0 ? -zz : zz) >= zMax) { ok = false; break; }
      }
      if (ok) { if (n >= 60) this.picture(r, pic, X, M, gx, gy, gz, k, w); return { of: k }; }
    }
    return {};
  }
  // what the rims of a car look like: colour, number and width of the spokes, read from the game's picture of the rim (r: the part of the wheel that shows it)
  look(k) { return this.cars.get(k.car) ?? DEFAULT_LOOK; }
  picture({ q }, pic, X, M, gx, gy, gz, k, w) {
    const { s } = this, R = pic.recs, f = R[q + 4], n = R[q + 5];
    if (k.shown >= n || !(R[q] >>> 3 & 1)) return;
    const tsp = R[q + 2], tcw = R[q + 3], tk = tcw * 64 + (tsp & 63);
    let rc = this._rimTex.get(tk);
    const fmt = tcw >>> 27 & 7, pal = fmt === 5 || fmt === 6;
    if (!rc || rc.seen !== s.changes || (pal && rc.palVer !== s.palVer)) {
      const a = (tcw & 0x1fffff) << 3 & 0x7fffff, sz = s.texSize ? s.texSize(tsp, tcw) : 0, ver = s.version ? s.version(a, sz) : 0;
      if (!rc || rc.ver !== ver || (pal && rc.palVer !== s.palVer)) {
        let t; try { t = decode(s.vram, tsp, tcw, { palette: s.palette, palFormat: s.palFormat, textControl: s.textControl }); } catch { return; }
        if (this._rimTex.size >= 16) this._rimTex.clear();
        rc = { ver, palVer: s.palVer, seen: s.changes, t }; this._rimTex.set(tk, rc);
      } else rc.seen = s.changes;
    }
    const t = rc.t;
    k.shown = n;
    // from the place on the wheel to that in the picture: least squares over the corners
    const e1x = w.ay * w.uz - w.az * w.uy, e1y = w.az * w.ux - w.ax * w.uz, e1z = w.ax * w.uy - w.ay * w.ux;
    const ux = w.ux, uy = w.uy, uz = w.uz, wcx = w.cx, wcy = w.cy, wcz = w.cz;
    const idx = pic.idx, m00 = M[0], m01 = M[1], m02 = M[2], m10 = M[3], m11 = M[4], m12 = M[5], m20 = M[6], m21 = M[7], m22 = M[8];
    const gen = nextStamp(); let N = 0, m0 = 0, m1 = 0, m2 = 0, m3 = 0;
    for (let i = f, e = f + n; i < e; i++) {
      const vi = idx[i];
      if (SCR_STAMP[vi] !== gen) {
        SCR_STAMP[vi] = gen; const p = vi * 8, ww = gz / Math.max(X[p + 2], 1e-9), pa = (X[p] / 320 - 1) * ww * gx, pb = (1 - X[p + 1] / 240) * ww * gy;
        const ox = m00 * pa + m01 * pb + m02 * ww - wcx, oy = m10 * pa + m11 * pb + m12 * ww - wcy, oz = m20 * pa + m21 * pb + m22 * ww - wcz;
        const vx = ox * e1x + oy * e1y + oz * e1z, vy = ox * ux + oy * uy + oz * uz, vu = X[p + 3], vv = X[p + 4];
        SCR_X[N] = vx; SCR_Y[N] = vy; SCR_U[N] = vu; SCR_V[N] = vv;
        m0 += vx; m1 += vy; m2 += vu; m3 += vv; N++;
        if (N >= 1024) break;
      }
    }
    if (!N) return;
    m0 /= N; m1 /= N; m2 /= N; m3 /= N;
    let xx = 0, xy = 0, yy = 0, b00 = 0, b01 = 0, b10 = 0, b11 = 0;
    for (let i = 0; i < N; i++) {
      const x = SCR_X[i] - m0, y = SCR_Y[i] - m1, du = SCR_U[i] - m2, dv = SCR_V[i] - m3;
      xx += x * x; xy += x * y; yy += y * y; b00 += x * du; b01 += y * du; b10 += x * dv; b11 += y * dv;
    }
    const D = xx * yy - xy * xy; if (Math.abs(D) < 1e-9) return;
    const invD = 1 / D, g00 = (b00 * yy - b01 * xy) * invD, g01 = (b01 * xx - b00 * xy) * invD, g10 = (b10 * yy - b11 * xy) * invD, g11 = (b11 * xx - b10 * xy) * invD;
    // which number of spokes fits best (128-point radix-2 FFT)
    RIM_POW.fill(0); let holes = false, li = 0;
    const tw = t.w, th = t.h, tout = t.out;
    for (let ri = 0; ri < 4; ri++) {
      const rr = RIM_RAD[ri] * k.rim;
      for (let i = 0; i < RIM_A; i++) {
        const rx = RIM_COS[i] * rr - m0, ry = RIM_SIN[i] * rr - m1;
        const c0 = m2 + g00 * rx + g01 * ry, c1 = m3 + g10 * rx + g11 * ry;
        const u = Math.floor((c0 - Math.floor(c0)) * tw), v = Math.floor((c1 - Math.floor(c1)) * th);
        const p = tout[(v < th ? v : th - 1) * tw + (u < tw ? u : tw - 1)];
        const cr = p & 255, cg = p >>> 8 & 255, cb = p >>> 16 & 255, ca = p >>> 24;
        const l = (cr * 0.3 + cg * 0.6 + cb * 0.1) * ca / 255;
        if (ca < 100) holes = true;
        const br = BITREV[i]; FFT_RE[br] = l; FFT_IM[br] = 0;
        RIM_L[li] = l; RIM_RGB[li * 3] = cr; RIM_RGB[li * 3 + 1] = cg; RIM_RGB[li * 3 + 2] = cb; RIM_ORD[li] = li; li++;
      }
      for (let len = 2; len <= 128; len <<= 1) {
        const half = len >> 1, step = 128 / len;
        for (let i = 0; i < 128; i += len) for (let j = 0, a = 0; j < half; j++, a += step) {
          const wr = RIM_COS[a], wi = RIM_SIN[a], u = i + j, v = u + half;
          const tr = FFT_RE[v] * wr - FFT_IM[v] * wi, ti = FFT_RE[v] * wi + FFT_IM[v] * wr;
          FFT_RE[v] = FFT_RE[u] - tr; FFT_IM[v] = FFT_IM[u] - ti; FFT_RE[u] += tr; FFT_IM[u] += ti;
        }
      }
      for (let n = 3; n < 25; n++) RIM_POW[n] += Math.sqrt(FFT_RE[n] * FFT_RE[n] + FFT_IM[n] * FFT_IM[n]);
    }
    const mLen = Math.max(1, li >> 2), topIdx = li >> 5;
    nthDesc(RIM_ORD, RIM_L, li, mLen);
    nthDesc(RIM_ORD, RIM_L, mLen, topIdx);
    const cut = RIM_L[RIM_ORD[topIdx]] * 0.45;
    let over = 0; for (let i = 0; i < li; i++) if (RIM_L[i] > cut) over++;
    const duty = over / li;
    let count = 5; for (let n = 3; n < 25; n++) if (RIM_POW[n] > RIM_POW[count]) count = n;
    let sr = 0, sg = 0, sb = 0;
    for (let i = 0; i < mLen; i++) { const o = RIM_ORD[i] * 3; sr += RIM_RGB[o]; sg += RIM_RGB[o + 1]; sb += RIM_RGB[o + 2]; }
    const col = [(sr / mLen / 255) ** 2.2, (sg / mLen / 255) ** 2.2, (sb / mLen / 255) ** 2.2];
    const high = Math.max(col[0], col[1], col[2], 0.01), want = Math.min(0.85, Math.max(0.10, high * 1.5)), scale = want / high;
    col[0] *= scale; col[1] *= scale; col[2] *= scale;
    let kind = count >= 8 ? 0 : duty > 0.5 ? 3 : 1; if (count >= 12) { count = Math.round(count / 2); kind = 1; } this.cars.set(k.car, { kind, count: count < 5 ? 5 : count, col, paint: (count * 7 + Math.round(duty * 16) & 3) / 4 + 0.1, duty, holes });
  }
  // how large a car is and where its wheels are, for the details that its body gets (CAR_FS)
  measure(pic, lists, cars, cam, X, M, gx, gy, gz) {
    const R = pic.recs, S = this.shapes ??= new Map(), again = this.round % 32 === 1;
    let open = false; for (const id of cars.keys()) if (!S.has(id)) { open = true; break; }
    if (again || open) {
      if (again) for (const [id, o] of S) if (o.none) S.delete(id);
      const m0 = M[0], m1 = M[1], m2 = M[2], m3 = M[3], m4 = M[4], m5 = M[5], m6 = M[6], m7 = M[7], m8 = M[8], idx = pic.idx, solid = lists.solid;
      for (let si = 0, sl = solid.length; si < sl; si++) {
        const rec = solid[si]; if (rec.c > 1) continue;
        const q = rec.q, id = R[q + 11], s = S.get(id); if (s?.done) continue;
        const car = cars.get(id); if (!car) continue;
        const o = s ?? { lo: [9, 9, 9], hi: [-9, -9, -9], seen: 0 }; if (!s) S.set(id, o);
        const lo = o.lo, hi = o.hi, ca = car.at, cax = ca[0], cay = ca[1], caz = ca[2], ah = car.ahead, up = car.up, rt = car.right;
        const f = R[q + 4], n = R[q + 5];
        for (let k = 0; k < n; k += 2) {
          const pi = idx[f + k] * 8, ww = gz / Math.max(X[pi + 2], 1e-9), pa = (X[pi] / 320 - 1) * ww * gx, pb = (1 - X[pi + 1] / 240) * ww * gy;
          const px = m0 * pa + m1 * pb + m2 * ww - cax, py = m3 * pa + m4 * pb + m5 * ww - cay, pz = m6 * pa + m7 * pb + m8 * ww - caz;
          const d0 = ah[0] * px + ah[1] * py + ah[2] * pz, d1 = up[0] * px + up[1] * py + up[2] * pz, d2 = rt[0] * px + rt[1] * py + rt[2] * pz;
          if (d0 < lo[0]) lo[0] = d0; if (d0 > hi[0]) hi[0] = d0;
          if (d1 < lo[1]) lo[1] = d1; if (d1 > hi[1]) hi[1] = d1;
          if (d2 < lo[2]) lo[2] = d2; if (d2 > hi[2]) hi[2] = d2;
        }
        o.seen++;
      }
      for (const [id, o] of S) if (!o.done && cars.has(id)) {
        const car = cars.get(id), W = [];
        for (let i = 0; i < this.n; i++) { const w = this.list[i]; if (w.k.car !== id) continue; const px = w.cx - car.at[0], py = w.cy - car.at[1], pz = w.cz - car.at[2]; W.push([px * car.ahead[0] + py * car.ahead[1] + pz * car.ahead[2], px * car.right[0] + py * car.right[1] + pz * car.right[2], px * car.up[0] + py * car.up[1] + pz * car.up[2] - w.k.R]); }
        if (W.length < 4) { o.done = o.none = true; continue; }
        W.sort((a, b) => b[0] - a[0]); const floor = W.reduce((a, w) => a + w[2], 0) / W.length; o.floor = floor; o.done = true; o.high = o.hi[1] - floor;
        o.shape = new Float32Array([o.lo[0], o.hi[0], Math.max(-o.lo[2], o.hi[2]), o.high, (W[0][0] + W[1][0]) / 2, (W[2][0] + W[3][0]) / 2, (Math.abs(W[0][1]) + Math.abs(W[1][1])) / 2, o.high < 1.1 ? 1 : 0]);
      }
    }
    const frames = this._frames, pool = this._framePool; frames.clear();
    for (const [id, car] of cars) {
      const o = S.get(id); if (!o?.shape) continue;
      let fr = pool.get(id); if (!fr) pool.set(id, fr = { m: new Float32Array(12), shape: o.shape });
      const m = fr.m, jb = car.jelly, ah = jb ? jb.iAh : car.ahead, up = jb ? jb.iUp : car.up, rt = jb ? jb.iRt : car.right, ca = jb ? jb.at : car.at;
      m[0] = ah[0]; m[1] = ah[1]; m[2] = ah[2]; m[3] = -(ah[0] * ca[0] + ah[1] * ca[1] + ah[2] * ca[2]);
      m[4] = up[0]; m[5] = up[1]; m[6] = up[2]; m[7] = -(up[0] * ca[0] + up[1] * ca[1] + up[2] * ca[2]) - o.floor;
      m[8] = rt[0]; m[9] = rt[1]; m[10] = rt[2]; m[11] = -(rt[0] * ca[0] + rt[1] * ca[1] + rt[2] * ca[2]);
      fr.floor = o.floor;
      if (this.s.wx?.film) { const dt = this.s.time - fr.time; fr.time = this.s.time; fr.speed = Math.abs(car.speed ?? 0); fr.run = (fr.run ?? 0) + (dt > 0 && dt < 0.1 ? dt * Math.min(0.55, fr.speed * 0.008) : 0); }
      fr.shape = o.shape; frames.set(id, fr);
    }
    this.frames = frames;
  }
  // for the body of car `id`
  body(u, id) { const { gl } = this.s, f = this.frames?.get(id); if (!u.uShape && !u['uShape[0]']) return; gl.uniform4fv(u.uShape ?? u['uShape[0]'], f ? f.shape : NONE); if (u.uFlow) gl.uniform2f(u.uFlow, f?.speed ?? 0, f?.run ?? 0); if (f) gl.uniform4fv(u.uCar ?? u['uCar[0]'], f.m); }
  clear() { this.known.clear(); this.cars.clear(); this._rimTex.clear(); this.shapes?.clear(); this._framePool.clear(); }
  prepare() {
    if (this._lettersReady) return;
    this._lettersReady = true;
    const { gl } = this.s;
    gl.activeTexture(gl.TEXTURE0 + 28); gl.bindTexture(gl.TEXTURE_2D, this.letters);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RED, gl.UNSIGNED_BYTE, makeLetters());
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.activeTexture(gl.TEXTURE0);
  }
  draw() {
    const order = this._order, data = this.data, { gl } = this.s, n = this.n; if (!n) return;
    let close = 0, mid = 0;
    for (let i = 0; i < n; i++) {
      const w = order[i], k = w.k, look = this.look(k), o = i * WORDS;
      if (w.d < NEARBY) close = i + 1;
      if (w.d < MID) mid = i + 1;
      data[o] = w.cx; data[o + 1] = w.cy; data[o + 2] = w.cz; data[o + 3] = k.R;
      data[o + 4] = w.ax; data[o + 5] = w.ay; data[o + 6] = w.az; data[o + 7] = k.H;
      data[o + 8] = w.ux; data[o + 9] = w.uy; data[o + 10] = w.uz; data[o + 11] = k.rim;
      data[o + 12] = w.angle; data[o + 13] = Math.min(6, Math.abs(this.still ?? k.spin) / 110); data[o + 14] = look.kind * 64 + look.count; data[o + 15] = this.hot ?? k.heat;
      const col = look.col; data[o + 16] = col[0]; data[o + 17] = col[1]; data[o + 18] = col[2]; data[o + 19] = look.paint * k.side;
    }
    gl.bindVertexArray(this.vao); gl.bindBuffer(gl.ARRAY_BUFFER, this.at); gl.bufferData(gl.ARRAY_BUFFER, data, gl.STREAM_DRAW, 0, n * WORDS);
    if (!this._lettersReady) this.prepare();
    gl.activeTexture(gl.TEXTURE0 + 28); gl.bindTexture(gl.TEXTURE_2D, this.letters);
    gl.activeTexture(gl.TEXTURE0); gl.disable(gl.CULL_FACE);
    const cuts = this._cuts; cuts[1] = close; cuts[2] = mid; cuts[3] = n;
    gl.useProgram(this.p.p);
    for (let j = 0; j < 3; j++) { const a = cuts[j], b = cuts[j + 1]; if (b <= a) continue; const g = this.parts[j], base = a * WORDS * 4; for (let k = 0; k < 5; k++) gl.vertexAttribPointer(2 + k, 4, gl.FLOAT, false, WORDS * 4, base + k * 16); gl.drawElementsInstanced(gl.TRIANGLES, g.solid, gl.UNSIGNED_SHORT, g.first * 2, b - a); this.s.stats.draws++; }
    gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false); gl.colorMask(true, true, true, false);
    if (!this.bare) { gl.useProgram(this.q.p); for (let j = 0; j < 3; j++) { const a = cuts[j], b = cuts[j + 1]; if (b <= a) continue; const g = this.parts[j], base = a * WORDS * 4; for (let k = 0; k < 5; k++) gl.vertexAttribPointer(2 + k, 4, gl.FLOAT, false, WORDS * 4, base + k * 16); gl.drawElementsInstanced(gl.TRIANGLES, g.spokes, gl.UNSIGNED_SHORT, (g.first + g.solid) * 2, b - a); this.s.stats.draws++; } }
    gl.depthMask(true); gl.colorMask(true, true, true, true); gl.disable(gl.BLEND); gl.bindVertexArray(null);
  }
}
