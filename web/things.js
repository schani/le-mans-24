import { terrace } from './terraces.js';
// Things beside the track as solid bodies: stacks of tyres, guard rails, posts of the fences, flags in the wind. The game has flat panels there with a picture on them. Which panels these are is known by their pictures (USE); each body takes its place, its height and its colour from the panel that it replaces.
// A body is a form, stretched between two points on the ground (A and B) and drawn many times. How fine the form is depends on how far away it stands.
import { PLACE, SKYMAP, HAZE, SHADOW, LIGHT } from './glsl.js'; import { F, AROUND, TEXTURES } from './shaders.js';
const SQ = 20, WORDS = 16; // side of the squares in which bodies are looked up, metres; numbers for each body
// what the pictures show. cols: columns of tyres side by side in the picture; v: the part of it with the tyres; tops: the same stacks seen from above. beams: the part of the picture with the beams of a rail. every, at: posts of a fence, one for each repeat of the picture, at this place in it
const USE = new Map(Object.entries({
  ...Object.fromEntries(['0c039cfe', '52ee96ce', 'ee9b6728', '2e19b9e6', '880e337a'].map(id => [id, { is: 'wall' }])),
  ...Object.fromEntries(['03325e26', '27c77bb9', '3f7836ce', '4e27b3f9', '6bc253d9', '70292ffc', '715c7dad', '85cc2df8', '979569ea', '9e343a35', 'a83f99d9', 'b33e9948', 'b87ffe99', 'c539b06d', 'd77d75e9', 'e04c2d3a'].map(id => [id, { is: 'board' }])),
  ...Object.fromEntries(['ed158175', '4e228e9b', '47367f9d', '99fc0651'].map(id => [id, { is: 'bank' }])),
  '79f265f4': { is: 'stack', cols: 3, v: [0, 1] }, 'a35d3e0c': { is: 'stack', cols: 4, v: [0.5, 1] }, '966880fd': { is: 'stack', cols: 4, v: [0, 1] }, 'dc508e48': { is: 'stack', cols: 2, v: [0, 1] }, '15111f91': { is: 'stack', cols: 2, v: [0, 1] }, 'e8f1e244': { is: 'stack', cols: 2, v: [0, 1] }, '51ee9b11': { is: 'stack', cols: 4, v: [0.24, 1], also: true }, 'c0fbf1b9': { is: 'stack', cols: 4, v: [0.24, 1], also: true },
  '112aed18': { is: 'tops' }, 'e705f44e': { is: 'tops' }, '1d0364b4': { is: 'tops' }, '1fd35624': { is: 'tops' },
  '6bf42dbc': { is: 'rail', v: [0, 1] }, 'add027bb': { is: 'rail', v: [0, 1] }, '653e2586': { is: 'rail', v: [0, 1] }, '189a2abb': { is: 'rail', v: [0, 1] }, 'a118e003': { is: 'rail', v: [0, 1] }, '02c3cca7': { is: 'rail', v: [0, 0.5] },
  'cd4cb68e': { is: 'post', at: 0.965 }, '9cb556a9': { is: 'post', at: 0.03 }, '0c79a6ea': { is: 'post', at: 0.03 }, 'f0feb3c8': { is: 'post', at: 0.03 }, 'ed280e9e': { is: 'post', at: 0.94 },
  '8b436b03': { is: 'flag' }, '61b41e50': { is: 'flag' }, 'b2fb7dd1': { is: 'flag' }
}).map(([k, v]) => [parseInt(k, 16), v]));
export const thing = print => USE.get(print) ?? null;
const norm = v => { const l = Math.hypot(...v) || 1; return v.map(x => x / l); }, clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));
// ---- the forms. Corners: x from A to B, y from the ground to the top, z outwards; normal; for the pictures: two numbers and the part (0 tread, 1 side of the top tyre, 2 the hole in it, 3 beam, 4 post of a rail, 5 post of a fence, 6 flag, 7 retaining belt)
const form = () => ({ at: [], tri: [], add(p, n, q) { this.at.push([...p, ...n, ...q]); return this.at.length - 1; }, quad(a, b, c, d) { this.tri.push(a, b, c, a, c, d); } });
const TYRES = 6;
function stack(sides, rings) { const f = form(), prof = []; for (let t = 0; t < TYRES; t++) for (const [y, r] of rings) if (!(t && y === 0)) prof.push([(t + y) / TYRES, r, t]); if (rings.length < 2) prof.splice(0, 9, [0, 0.97, 0], [1, 0.97, TYRES - 1]);
  const ring = (r, y, n, part, t, v) => Array.from({ length: sides + 1 }, (_, i) => { const a = i / sides * 2 * Math.PI, c = Math.cos(a), s = Math.sin(a); return f.add([0.5 + 0.5 * r * c, y, 0.5 * r * s], [c * n[0], n[1], s * n[0]], [i / sides, v, part]); }), join = (a, b) => { for (let i = 0; i < sides; i++) f.quad(a[i], b[i], b[i + 1], a[i + 1]); };
  let last = null; prof.forEach(([y, r, t], k) => { const p = prof[Math.max(0, k - 1)], q = prof[Math.min(prof.length - 1, k + 1)], dy = (q[0] - p[0]) * 2.0, dr = q[1] - p[1], l = Math.hypot(dy, dr) || 1, now = ring(r, y, [dy / l, -dr / l * 0.9], 0, t, y * TYRES); if (last) join(last, now); last = now; });
  // Retaining strips span the valleys between stacks. Anchor each in the
  // middle of a tread, and carry the grade of the wall across its ends.
  for (const y of [0.25, 0.75]) {
    const at = (x, t) => f.add([x, y + (t - 0.5) * 0.096, 0.507], [0, 0, 1], [x, t, 7]);
    f.quad(at(0, 0), at(1, 0), at(1, 1), at(0, 1));
  }
  const R = prof.at(-1)[1], e = ring(R, 1, [0.35, 0.94], 1, TYRES - 1, 1), m = ring(0.78, 1.012, [0, 1], 1, TYRES - 1, 0.5), i = ring(0.52, 0.985, [-0.4, 0.9], 1, TYRES - 1, 0); join(e, m); join(m, i); if (sides > 6) { const h = ring(0.5, 0.8, [-1, 0], 2, TYRES - 1, 0); join(ring(0.52, 0.985, [-1, 0], 2, TYRES - 1, 1), h); } else join(i, ring(0.01, 0.98, [0, 1], 2, TYRES - 1, 0.6)); return f; }
// three beams with the profile of a W, posts behind them every 2 metres (a form is 4 metres long)
const BEAMS = [[0.02, 0.27], [0.375, 0.635], [0.74, 0.985]].map(([a, b]) => [1 - b, 1 - a]).reverse();
function rail(profile, posts) { const f = form(); BEAMS.forEach(([lo, hi], b) => { let last = null; profile.forEach(([y, z], k) => { const p = profile[Math.max(0, k - 1)], q = profile[Math.min(profile.length - 1, k + 1)], dy = (q[0] - p[0]) * 0.31, dz = q[1] - p[1], l = Math.hypot(dy, dz) || 1, now = [0, 1].map(x => f.add([x, lo + (hi - lo) * y, z + 0.02], [0, -dz / l, dy / l], [y, b, 3])); if (last) f.quad(last[0], last[1], now[1], now[0]); last = now; }); });
  for (const x of posts) { const w = 0.0125, z0 = 0.015, z1 = -0.11, side = (p, n) => f.quad(...p.map(([x, y, z]) => f.add([x, y, z], n, [x, y, 4]))), T = 1.0; side([[x - w, -0.06, z0], [x + w, -0.06, z0], [x + w, T, z0], [x - w, T, z0]], [0, 0, 1]); side([[x - w, -0.06, z1], [x - w, -0.06, z0], [x - w, T, z0], [x - w, T, z1]], [-1, 0, 0]); side([[x + w, -0.06, z0], [x + w, -0.06, z1], [x + w, T, z1], [x + w, T, z0]], [1, 0, 0]); side([[x - w, T, z0], [x + w, T, z0], [x + w, T, z1], [x - w, T, z1]], [0, 1, 0]); } return f; }
function post(sides) { const f = form(); let last = null; for (const y of [-0.03, 1.03]) { const now = Array.from({ length: sides + 1 }, (_, i) => { const a = i / sides * 2 * Math.PI, c = Math.cos(a), s = Math.sin(a); return f.add([0.5 + 0.5 * c, y, 0.5 * s], [c, 0, s], [i / sides, y, 5]); }); if (last) for (let i = 0; i < sides; i++) f.quad(last[i], now[i], now[i + 1], last[i + 1]); last = now; } const m = f.add([0.5, 1.045, 0], [0, 1, 0], [0, 1, 5]); for (let i = 0; i < sides; i++) f.tri.push(last[i], m, last[i + 1]); return f; }
// A bay of the service walk along the crest of a large hoarding. Keep both
// handrails at every distance: they are nearly always seen against the sky.
function walk() {
  const f = form(), face = (n, ...p) => f.quad(...p.map(v => f.add(v, n, [0, 0, 4])));
  for (const y of [0.045, 0.56, 1.04]) {
    const h = y < 0.1 ? 0.075 : 0.023, z = y < 0.1 ? 0.36 : 0.31;
    for (const a of [-z, z]) face([0, 0, Math.sign(a)], [0, y - h, a], [1, y - h, a], [1, y + h, a], [0, y + h, a]);
    if (y < 0.1) for (const b of [-h, h]) face([0, Math.sign(b), 0], [0, y + b, -z], [1, y + b, -z], [1, y + b, z], [0, y + b, z]);
  }
  for (const z of [-0.31, 0.31]) {
    for (const x of [0, 1]) {
      const a = x ? 0.987 : 0, b = a + 0.013;
      face([0, 0, Math.sign(z)], [a, 0.12, z], [b, 0.12, z], [b, 1.04, z], [a, 1.04, z]);
      face([1, 0, 0], [a, 0.12, z - 0.022], [a, 0.12, z + 0.022], [a, 1.04, z + 0.022], [a, 1.04, z - 0.022]);
    }
    for (const x of [0.48, 0.52]) face([1, 0, 0], [x, -0.32, 0], [x, -0.24, 0], [x, -0.03, z], [x, -0.03, z * 0.74]);
  }
  return f;
}
// cloth: x and y are bent by the wind in PUT
function flag(nx, ny) { const f = form(), at = []; for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) at.push(f.add([i / nx, j / ny, 0], [0, 0, 1], [i / nx, j / ny, 6])); for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { const a = j * (nx + 1) + i; f.quad(a, a + 1, a + nx + 2, a + nx + 1); } return f; }
const W3 = [[0, 0], [0.07, 0.028], [0.2, 0.08], [0.34, 0.08], [0.46, 0.012], [0.54, 0.012], [0.66, 0.08], [0.8, 0.08], [0.93, 0.028], [1, 0]], W2 = [[0, 0.01], [0.27, 0.08], [0.5, 0.012], [0.73, 0.08], [1, 0.01]], W1 = [[0, 0.05], [1, 0.05]];
const KINDS = { stack: { far: [45, 120] }, rail: { far: [130, 300] }, post: { far: [80, 220] }, walk: { far: [130, 300] }, flag: { far: [110, 260] } };
let THING_MESH = null;
function thingMesh() {
  if (THING_MESH) return THING_MESH;
  const bay = walk(), defs = { stack: [stack(14, [[0, 0.88], [0.13, 0.975], [0.5, 1.0], [0.87, 0.975]]), stack(8, [[0, 0.88], [0.5, 1.0]]), stack(6, [])], rail: [rail(W3, [0.125, 0.625]), rail(W2, [0.125, 0.625]), rail(W1, [])], post: [post(8), post(4), post(3)], walk: [bay, bay, bay], flag: [flag(24, 8), flag(14, 5), flag(8, 2)] };
  const at = [], tri = [], forms = {};
  for (const k in defs) forms[k] = defs[k].map(f => { const base = at.length, first = tri.length; for (let i = 0; i < f.at.length; i++) at.push(f.at[i]); for (let i = 0; i < f.tri.length; i++) tri.push(base + f.tri[i]); return { first, count: tri.length - first }; });
  const verts = new Float32Array(at.length * 9);
  for (let i = 0; i < at.length; i++) verts.set(at[i], i * 9);
  return THING_MESH = { verts, idx: new Uint16Array(tri), forms };
}
// ---- drawing
const PUT = `layout(location = 0) in vec3 aP; layout(location = 1) in vec3 aN; layout(location = 2) in vec3 aQ; layout(location = 3) in vec4 iA; layout(location = 4) in vec4 iB; layout(location = 5) in vec4 iC; layout(location = 6) in vec4 iD; // iA: A, place in the picture there; iB: the same for B; iC: direction outwards (angle), lean, height, depth; iD: the picture at the ground and at the top, element, baked light
float h1(float n) { return fract(sin(n * 127.1 + 311.7) * 43758.5453); }
vec3 put(out vec3 n) { vec3 T = iB.xyz - iA.xyz, N = vec3(cos(iC.x), 0.0, sin(iC.x)), t = normalize(vec3(T.x, 0.0, T.z)), up = normalize(vec3(0, iC.z, 0) + N * iC.y); n = t * aN.x + up * aN.y + N * aN.z; vec3 p = iA.xyz + T * aP.x + (vec3(0, 1, 0) * iC.z + N * iC.y) * aP.y + N * (aP.z * iC.w);
  if (aQ.z == 6.0) { // a flag: hangs on the pole at A (iC.y 0) or B, waves run away from it
    float s = abs(aP.x - iC.y), L = length(iB.xyz - iA.xyz), own = h1(dot(iA.xz, vec2(1.37, 0.73))), T1 = uEye.w * (1.0 + 0.2 * own) + own * 40.0, gust = 0.75 + 0.25 * sin(T1 * 0.61) * sin(T1 * 0.37 + 1.0), a = s * L * 2.1 - T1 * 6.5 + aP.y * 0.9, b = s * L * 4.3 - T1 * 9.1 - aP.y * 1.7, w = 0.17 * L / 3.0 * gust; float z = w * sqrt(s) * sin(a) + 0.35 * w * s * sin(b), dz = (w * sqrt(s) * cos(a) * 2.1 + 0.35 * w * s * cos(b) * 4.3) * (iC.y > 0.5 ? -1.0 : 1.0); p = iA.xyz + T * aP.x + vec3(0, 1, 0) * (iC.z * aP.y - (0.05 + 0.05 * gust) * s * L * (1.0 - 0.4 * aP.y)) + N * z; n = normalize(N - t * dz); }
  return p; }
`;
const VS = F + PLACE + PUT + `uniform sampler2D uElements; out vec3 vP, vN, vQ; out vec4 vK; out vec2 vUv; flat out vec4 vE, vS; flat out vec3 vTint; flat out vec2 vI; flat out float vSeed;
void main() { ivec2 at = ivec2((int(iD.z) & 255) * 4, int(iD.z) >> 8); vE = texelFetch(uElements, at, 0); vTint = pow(texelFetch(uElements, at + ivec2(1, 0), 0).rgb, vec3(2.2)); vS = texelFetch(uElements, at + ivec2(2, 0), 0); vec3 n; vP = put(n) - uEye.xyz; vN = n; vQ = aQ; vUv = vec2(mix(iA.w, iB.w, aP.x), mix(iD.x, iD.y, clamp(aP.y, 0.0, 1.0))); if (iC.w < 0.0) vUv = vUv.yx; vI = vec2(length(iB.xyz - iA.xyz), iD.w); vSeed = h1(dot(iA.xz, vec2(1.37, 0.73))); vK = vec4(aP.x * vI.x, aP.y * iC.z, aP.z, aP.y); gl_Position = clip(vP); }`;
const FS = F + SKYMAP + HAZE + SHADOW + LIGHT + AROUND + TEXTURES + `in vec3 vP, vN, vQ; in vec4 vK; in vec2 vUv; flat in vec4 vE, vS; flat in vec3 vTint; flat in vec2 vI; flat in float vSeed; uniform sampler2DArray uDetail; layout(location = 0) out vec4 o;
float h1(float n) { return fract(sin(n * 127.1 + 311.7) * 43758.5453); }
vec3 look(vec2 uv, vec2 blur) { return layer(vE.x, uv, vec2(blur.x, 0.0), vec2(0.0, blur.y)).rgb; }
void main() { vec3 n = normalize(vN), v = -normalize(vP), g = n, alb; float d = length(vP), rough = 0.8, ao = 1.0, near = 1.0 - smoothstep(12.0, 45.0, d), px = d / (uProj.y * uSize.y * 0.5); vec3 f0 = vec3(0.04); int part = int(vQ.z + 0.5); float s0 = vSeed;
  if (part == 7) {
    vec2 q = (vQ.xy - 0.5) * vec2(vI.x, 0.12); float r = length(q), w = max(fwidth(r), 0.001);
    float bolt = clamp((0.029 - r) / w + 0.5, 0.0, 1.0) * (1.0 - smoothstep(0.02, 0.06, w));
    float edge = smoothstep(0.78, 1.0, vQ.y) * near;
    alb = mix(vec3(0.026, 0.025, 0.024) * (0.76 + s0 * 0.45 + edge), vec3(0.24), bolt);
    ao = 0.68 + 0.3 * vQ.y; f0 = vec3(0.035 + 0.16 * bolt); rough = 0.78 - 0.3 * bolt; }
  else if (KIND == 0) { // tyres, painted long ago
    float t = part == 0 ? min(floor(vQ.y), 5.0) : 5.0, f = vQ.y - t, own = h1(s0 * 91.0 + t * 7.3); vec3 paint = look(vUv, vec2(0.10, 0.10)); float L = lum(paint), hi = max(paint.r, max(paint.g, paint.b)), hue = hi - min(paint.r, min(paint.g, paint.b)), coloured = max(smoothstep(0.04, 0.12, max(hue, L * 0.6)), smoothstep(0.4, 0.65, hue / max(hi, 1e-3)) * smoothstep(0.008, 0.02, hi)); vec2 q = vec2(vQ.x * 2.0 + own, vQ.y * 0.21), wu = q.yx * 0.31 + own * 3.0, wdx = dFdx(wu), wdy = dFdy(wu); vec4 st = texture(uDetail, vec3(q * vec2(0.7, 1.3), 3)), big = texture(uDetail, vec3(q * 0.23 + own, 4));
    vec3 rubber = vec3(0.028, 0.027, 0.026) * (0.7 + 0.8 * st.z) + vec3(0.030, 0.025, 0.018) * big.b * 0.6; float worn = 0.0; if (coloured > 0.0) { worn = smoothstep(0.30, 0.42, textureGrad(uDetail, vec3(wu, 3), wdx, wdy).z + 0.06 * (big.b - 0.5) + 0.16 * (st.w - 0.5) + 0.07 * (own - 0.4)) * (0.72 + 0.28 * smoothstep(0.98, 0.6, abs(f * 2.0 - 1.0))); alb = mix(rubber, mix(rubber * 1.3, paint * 1.45 * (0.75 + 0.5 * st.z), worn * 0.92), coloured); } else alb = rubber;
    if (part == 0) { float grooves = 0.0, w = max(px * TYRE_IN, 0.02); for (int k = 0; k < 4; k++) { float x = abs(f - (0.26 + 0.16 * float(k))); grooves += clamp((0.022 - x) / w + 0.5, 0.0, 1.0) * min(1.0, 0.044 / w); } float across = abs(fract(vQ.x * 34.0 + (f > 0.5 ? 0.25 : 0.0) + 0.12 * f) - 0.5), wa = max(px * 34.0 * 0.5, 0.02), lugs = clamp((0.09 - across) / wa + 0.5, 0.0, 1.0) * min(1.0, 0.18 / wa) * smoothstep(0.05, 0.12, f) * smoothstep(0.95, 0.88, f) * smoothstep(0.12, 0.2, abs(f - 0.5)); float cut = min(1.0, grooves + 0.8 * lugs); alb *= 1.0 - 0.72 * cut; ao = mix(0.22, 1.0, smoothstep(0.0, 0.16, min(f, 1.0 - f))) * (1.0 - 0.5 * cut); ao *= mix(0.55, 1.0, smoothstep(0.0, 0.5, vK.y)); }
    else if (part == 1) { float ribs = 0.5 + 0.5 * cos(vQ.y * 60.0); alb *= mix(1.0, 0.7 + 0.3 * ribs, near); ao = 0.35 + 0.5 * smoothstep(0.0, 0.5, vQ.y); } else { alb = rubber * 0.5; ao = 0.12 + 0.3 * vQ.y * vQ.y; }
    if (near > 0.0) n = normalize(n + (st.xyx - 0.5) * vec3(0.5, 0.25, 0.5) * near); rough = mix(0.82, 0.6, coloured * worn); }
  else if (part == 3) { // zinc-coated steel, weathered; joints every 4 metres, bolts at the joints and at the posts
    vec3 c = look(vUv, vec2(0.03, 0.02)); vec2 q = vec2(vUv.x * 1.9 + s0 * 3.0, vK.y); vec4 st = texture(uDetail, vec3(q * vec2(0.35, 0.8), 3)), big = texture(uDetail, vec3(q * vec2(0.10, 0.35) + vQ.y * 0.37, 4)); alb = c * (0.72 + 0.4 * big.b + 0.25 * (st.z - 0.35)); float x = vK.x, joint = clamp((0.010 - abs(x - 0.012)) / max(px, 0.002) + 0.5, 0.0, 1.0) * min(1.0, 0.02 / max(px, 0.002)), rust = 0.0;
    if (near > 0.0) { vec2 to = vec2(0); for (int k = 0; k < 4; k++) { vec2 at = k < 2 ? vec2(0.125 * vI.x + 0.5 * vI.x * float(k), 0.5) : vec2(0.06, k == 2 ? 0.27 : 0.73), e = vec2(x - at.x, (vQ.x - at.y) * 0.31); if (dot(e, e) < dot(to, to) || k == 0) to = e; } float r = length(to), bolt = clamp((0.017 - r) / max(px, 0.002) + 0.5, 0.0, 1.0) * near, ring = clamp((0.030 - r) / max(px, 0.004) + 0.5, 0.0, 1.0) * near * (1.0 - bolt); alb *= 1.0 - 0.55 * joint - 0.45 * ring; rust = smoothstep(0.035, 0.0, abs(to.x) + 0.012 * st.z) * smoothstep(-0.22, 0.0, to.y) * step(to.y, 0.0) * near * step(0.45, big.b); alb = mix(alb, vec3(0.16, 0.075, 0.035), 0.55 * rust); if (bolt > 0.0) { vec3 tangent = normalize(vec3(v.z, 0.0, -v.x)); n = normalize(n + (vec3(0, to.y, 0) + tangent * to.x) * 45.0 * bolt); } } else alb *= 1.0 - 0.55 * joint;
    float dirt = smoothstep(0.45, 0.0, vK.w) * (0.4 + 0.6 * big.b); alb = mix(alb, vec3(0.13, 0.105, 0.075), 0.45 * dirt); f0 = mix(vec3(0.05), vec3(0.42, 0.43, 0.45) * (0.7 + 0.5 * st.z), 0.55 * (1.0 - dirt) * (1.0 - rust)); rough = mix(0.42, 0.62, st.w) + 0.2 * dirt; float in3 = min(vQ.x, 1.0 - vQ.x); ao = mix(0.62, 1.0, smoothstep(0.0, 0.2, in3)) * mix(0.75, 1.0, smoothstep(0.02, 0.16, abs(vQ.x - 0.5))); if (near > 0.0) n = normalize(n + (st.xyx - 0.5) * 0.12 * near); }
  else if (part == 6) { alb = layer(vE.x, vUv, dFdx(vUv), dFdy(vUv)).rgb; float weave = texture(uDetail, vec3(vK.xy * 1.7, 3)).z; alb *= 0.8 + 0.5 * weave; rough = 0.7; if (dot(n, v) < 0.0) n = -n; alb *= 1.0; }
  else { vec3 c = part == 5 ? vec3(0.17, 0.175, 0.18) : vec3(0.12, 0.12, 0.118); vec4 st = texture(uDetail, vec3(vK.xy * 0.9 + s0, 3)); alb = c * (0.6 + st.z); f0 = vec3(0.12); rough = 0.55; ao = part == 4 ? 0.6 : 1.0; ao *= mix(0.5, 1.0, smoothstep(0.0, 0.25, vK.y)); }
#ifdef WET
  alb *= 1.0 - 0.28 * uRain.y; rough *= 1.0 - 0.46 * uRain.y;
#endif
  alb *= mix(1.0, min(vI.y * vS.z, 1.6), 0.6) * vTint; if (dot(n, v) < 0.0) n = normalize(n - 1.02 * dot(n, v) * v); if (dot(g, v) < 0.0) g = -g;
  float open, nl = clamp(dot(n, uSun.xyz), 0.0, 1.0), nv = clamp(dot(n, v), 0.02, 1.0); if (part == 6) nl = nl + 0.45 * clamp(-dot(n, uSun.xyz), 0.0, 1.0); float s = nl > 0.0 ? sunlight(vP, g) : 0.0; vec3 amb = around(vP, n, open), r = reflect(-v, n); if (uLamps.x > 0.5) amb += beams(vP, n); vec3 sun = uSunCol.rgb * s * mix(1.0, ao, 0.45);
  vec3 c = alb * (sun / PI * nl + amb * ao) + (s > 0.0 ? highlight(n, v, uSun.xyz, rough, f0) * sun : vec3(0.0)) + mirrored(r, rough * 6.0) * envBrdf(f0, rough, nv) * open * ao * mix(0.3, 1.0, smoothstep(-0.1, 0.3, r.y)); o = vec4(squeeze(hazed(c, vP) * uMisc.x), 1.0); }`.replace('TYRE_IN', '4.8');
const NEAR_VS = F + PLACE + PUT + `void main() { vec3 n; gl_Position = clip(put(n) - uEye.xyz); }`, CAST_VS = F + PUT + `uniform mat4 uLight; uniform vec3 uFrom; void main() { vec3 n; vec4 q = uLight * vec4(put(n) - uFrom, 1.0); gl_Position = vec4(q.xy * 2.0 - 1.0, DEPTH(q.z), 1.0); }`, EMPTY = F + `void main() { }`;
export class Things {
  dry() { return [0, 1].map(k => this.s.program(VS, (this.s.style?.thing.fs ?? FS).replace('void main()', `const int KIND = ${k};\nvoid main()`), this.s.style?.units)); }
  wet() { return [0, 1].map(k => this.s.program(VS, FS.replace('void main()', `\n#define WET\nconst int KIND = ${k};\nvoid main()`))); }
  constructor(s) { this.s = s; const { gl } = s; if (!s.wetStart) this.p = this.dry(); this.near = s.printed ? null : s.program(NEAR_VS, EMPTY); this.shade = s.program(CAST_VS, EMPTY); const M = thingMesh(); this.forms = M.forms;
    this.vao = gl.createVertexArray(); gl.bindVertexArray(this.vao); gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, M.verts, gl.STATIC_DRAW); for (let k = 0; k < 3; k++) { gl.enableVertexAttribArray(k); gl.vertexAttribPointer(k, 3, gl.FLOAT, false, 36, k * 12); } gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, M.idx, gl.STATIC_DRAW); this.places = gl.createBuffer(); for (let k = 3; k < 7; k++) { gl.enableVertexAttribArray(k); gl.vertexAttribDivisor(k, 1); } gl.bindVertexArray(null); this.squares = [];
    this.kindNames = Object.keys(KINDS); this.groups = []; for (let ki = 0; ki < this.kindNames.length; ki++) { const kind = this.kindNames[ki]; for (let l = 0; l < 3; l++) this.groups.push({ kind, l, stack: kind === 'stack', open: kind === 'walk' || kind === 'rail' || kind === 'flag', form: this.forms[kind][l], n: 0, at: 0, count: 0, list: [] }); } }
  // reads the panels. uses: for each element what its picture shows, or null. Triangles that are replaced go to the end of their element, which ends before them from then on (`keep`)
  plant(T, X, V, I, uses) { const { E } = T, tops = new Map(), CELL = 4, key = (x, z) => Math.floor(x / CELL) * 65536 + Math.floor(z / CELL), found = []; this.squares = []; T.banks = []; let any = false;
    const roads = [], RC = 32, rg = new Map(); T.course.edges.forEach((e, k) => { if (k % 3 === 0) { const p = [(e[0] + e[3]) / 2, (e[2] + e[5]) / 2]; roads.push(p); const q = Math.floor(p[0] / RC) * 65536 + Math.floor(p[1] / RC); let l = rg.get(q); if (!l) rg.set(q, l = []); l.push(p); } });
    const road = (x, z) => { const cx = Math.floor(x / RC), cz = Math.floor(z / RC); let b = 1e18; for (let rad = 0; rad <= 6; rad++) { for (let i = -rad; i <= rad; i++) for (let j = -rad; j <= rad; j++) { if (rad && Math.abs(i) < rad && Math.abs(j) < rad) continue; const l = rg.get((cx + i) * 65536 + cz + j); if (!l) continue; for (let q = 0; q < l.length; q++) { const r = l[q], d = (r[0] - x) ** 2 + (r[1] - z) ** 2; if (d < b) b = d; } } if (b <= (rad * RC) ** 2) return Math.sqrt(b); } for (const r of roads) { const d = (r[0] - x) ** 2 + (r[1] - z) ** 2; if (d < b) b = d; } return Math.sqrt(b); };
    E.forEach((e, k) => { const use = uses[k]; if (!use) return;
      if (use.is === 'wall') { T.D[k * 16 + 12] = -1; return; }
      if (use.is === 'post' && (e.pcw >>> 24 & 7) === 2) T.D[k * 16 + 12] = -use.at;
      const kept = [], gone = []; for (let i = e.first; i < e.first + e.count; i += 3) { const id = [I[i], I[i + 1], I[i + 2]], P = id.map(v => [X[v * 8], X[v * 8 + 1], X[v * 8 + 2], X[v * 8 + 4], X[v * 8 + 5], (V[v * 8 + 3] >>> 8 & 255) / 255]), [a, b, c] = P, ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2], ny = uz * vx - ux * vz, l = Math.hypot(uy * vz - uz * vy, ny, ux * vy - uy * vx) || 1, flat = Math.abs(ny) > 0.7 * l, vs = P.map(p => p[4]), low = Math.floor(Math.min(...vs) + 0.01), inPart = !use.v || Math.min(...vs) - low > use.v[0] - 0.06 && Math.max(...vs) - low < use.v[1] + 0.06;
        if (use.is === 'bank') { kept.push(...id); terrace(P, T.banks); continue; }
        if (use.is === 'board') { kept.push(...id); if (!flat) found.push({ use, k, P }); continue; }
        if (use.is === 'tops' || use.is === 'stack' && flat && (!use.also || inPart)) { gone.push(...id); const x0 = Math.min(a[0], b[0], c[0]), x1 = Math.max(a[0], b[0], c[0]), z0 = Math.min(a[2], b[2], c[2]), z1 = Math.max(a[2], b[2], c[2]); for (let x = Math.floor(x0 / CELL); x <= Math.floor(x1 / CELL); x++) for (let z = Math.floor(z0 / CELL); z <= Math.floor(z1 / CELL); z++) { const q = x * 65536 + z; if (!tops.has(q)) tops.set(q, []); tops.get(q).push(P); } continue; }
        if (flat || !inPart || use.is === 'post' && false) { kept.push(...id); continue; } (use.is === 'post' ? kept : gone).push(...id); found.push({ use, k, P }); }
      if (gone.length) { any = true; I.set(kept, e.first); I.set(gone, e.first + kept.length); e.keep = kept.length; } });
    // height of the tops of the stacks at a place, or null
    const top = (x, z, y) => { for (const [a, b, c] of tops.get(key(x, z)) ?? []) { const d = (b[2] - c[2]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[2] - c[2]); if (Math.abs(d) < 1e-6) continue; const s = ((b[2] - c[2]) * (x - c[0]) + (c[0] - b[0]) * (z - c[2])) / d, t = ((c[2] - a[2]) * (x - c[0]) + (a[0] - c[0]) * (z - c[2])) / d; if (s < -0.02 || t < -0.02 || s + t > 1.02) continue; const h = a[1] * s + b[1] * t + c[1] * (1 - s - t); if (Math.abs(h - y) < 0.7) return h; } return null; };
    const squares = new Map(), put = (kind, A, B, u0, u1, out, lean, h, deep, v0, v1, k, baked) => { const x = (A[0] + B[0]) / 2, z = (A[2] + B[2]) / 2, q = Math.floor(x / SQ) * 65536 + Math.floor(z / SQ); let s = squares.get(q); if (!s) squares.set(q, s = { lo: [1e9, 1e9, 1e9], hi: [-1e9, -1e9, -1e9], of: {} }); (s.of[kind] ??= []).push(...A, u0, ...B, u1, Math.atan2(out[1], out[0]), lean, h, deep, v0, v1, k, baked); for (const p of [A, B]) for (let j = 0; j < 3; j++) { s.lo[j] = Math.min(s.lo[j], p[j] - (j === 1 ? 0 : 0.3)); s.hi[j] = Math.max(s.hi[j], p[j] + (j === 1 ? h : 0.3)); } }, taken = new Map(), free = (kind, x, z, far) => { const c = 1, i = Math.floor(x / c), j = Math.floor(z / c); for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (const o of taken.get(kind + ((i + a) * 65536 + j + b)) ?? []) if (Math.hypot(o[0] - x, o[1] - z) < far) return false; const q = kind + (i * 65536 + j); if (!taken.has(q)) taken.set(q, []); taken.get(q).push([x, z]); return true; };
    this.n = { stack: 0, rail: 0, post: 0, flag: 0 }; let flagCells = null; for (const { use, k, P } of found) { if (use.is === 'board') {
        // One triangle has the whole top edge. Reject roofs, narrow returns,
        // sloping banners and the short adverts painted on barriers.
        const [a, b, c] = P.sort((p, q) => q[1] - p[1]), dx = b[0] - a[0], dz = b[2] - a[2], l = Math.hypot(dx, dz);
        if (l < 6 || b[1] - c[1] < 1.85 || a[1] - b[1] > 0.18 || Math.min(Math.hypot(c[0] - a[0], c[2] - a[2]), Math.hypot(c[0] - b[0], c[2] - b[2])) > 0.24) continue;
        if (!free('w', a[0] + dx / 2, a[2] + dz / 2, 0.9)) continue;
        const count = Math.round(l / 2.3), end = i => [0, 1, 2].map(j => a[j] + (b[j] - a[j]) * i / count);
        for (let i = 0; i < count; i++) put('walk', end(i), end(i + 1), 0, 1, [dz / l, -dx / l], 0, 1, 1, 0, 1, k, 0.85);
        continue;
      }
      if (use.is === 'flag') { if (!flagCells) { flagCells = new Map(); for (let i = 0; i < X.length; i += 8) { const q = Math.floor(X[i]) * 65536 + Math.floor(X[i + 2]); let l = flagCells.get(q); if (!l) flagCells.set(q, l = []); l.push(i); } } this.flag(P, k, X, put, flagCells); continue; } // the triangle of a panel that stands on the ground: two corners with the same height in the picture, the third above them
      let best = null, d = 1e9; for (const [i, j, m] of [[0, 1, 2], [1, 2, 0], [2, 0, 1]]) { const q = Math.abs(P[i][4] - P[j][4]); if (q < d) { d = q; best = [P[i], P[j], P[m]]; } } let [a, b, c] = best; if (Math.abs(c[4] - a[4]) < 0.1) continue; const dx = b[0] - a[0], dz = b[2] - a[2], len = Math.hypot(dx, dz); if (len < 0.3) continue; const f = clamp(((c[0] - a[0]) * dx + (c[2] - a[2]) * dz) / (len * len)), foot = a[1] + (b[1] - a[1]) * f, h = c[1] - foot; if (h < 0.35 || h > 6) continue;
      let out = [dz / len, -dx / len]; const mx = (a[0] + b[0]) / 2, mz = (a[2] + b[2]) / 2, y = (a[1] + b[1]) / 2 + h, off = (c[0] - a[0] - dx * f) * out[0] + (c[2] - a[2] - dz * f) * out[1], hit = e => top(mx + out[0] * e, mz + out[1] * e, y) !== null, inn = hit(0.25), ex = hit(-0.25); const sure = use.is === 'stack' && inn !== ex, turn = sure ? inn : road(mx + out[0] * 1.5, mz + out[1] * 1.5) > road(mx - out[0] * 1.5, mz - out[1] * 1.5); if (turn) out = [-out[0], -out[1]]; const lean = turn ? -off : off;
      // A and B so that the front looks outwards
      if (dx * out[1] - dz * out[0] < 0) [a, b] = [b, a]; const at = q => [0, 1, 2, 3, 5].map(j => a[j] + (b[j] - a[j]) * q), v0 = a[4], v1 = c[4], turned = v1 < v0 ? 1 : -1;
      if (use.is === 'stack') { const n = Math.max(1, Math.round(len / 0.62)), w = len / n; let deep = 0; if (sure) while (deep < 2.4 && top(mx - out[0] * (deep + 0.2), mz - out[1] * (deep + 0.2), y) !== null) deep += 0.2; const rows = clamp(Math.round(deep / Math.max(0.55, w * 0.9)), 1, 3), D = rows > 1 || deep > 0.4 ? Math.min(Math.max(deep / rows, 0.45), w * 1.25) : w; for (let r = 0; r < rows; r++) for (let i = 0; i < n; i++) { const q0 = at((i + 0.5) / n), x = q0[0] - out[0] * (r + 0.5) * D, z = q0[2] - out[1] * (r + 0.5) * D; if (!free('s', x, z, w * 0.62)) continue; const uc = (Math.floor(q0[3] * use.cols) + 0.5) / use.cols, tx = (b[0] - a[0]) / len * w / 2, tz = (b[2] - a[2]) / len * w / 2, k2 = Math.floor(Math.min(v0, v1) + 0.01), e = 0.04 * (use.v[1] - use.v[0]), lo = k2 + use.v[1] - e, hi = k2 + use.v[0] + e + (use.also ? 0.14 : 0); const rise = (b[1] - a[1]) / (2 * n); put('stack', [x - tx, q0[1] - 0.02 - rise, z - tz], [x + tx, q0[1] - 0.02 + rise, z + tz], uc, uc, out, 0, h + 0.02, D, turned > 0 ? lo : hi, turned > 0 ? hi : lo, k, q0[4]); this.n.stack++; } }
      else if (use.is === 'rail') { if (use.v[1] < 1 && Math.max(v0, v1) - Math.floor(Math.min(v0, v1) + 0.01) > use.v[1] + 0.1) continue; const n = Math.max(1, Math.round(len / 4)); if (!free('r', mx, mz, 0.5) && len > 2) continue; for (let i = 0; i < n; i++) { const p = at(i / n), q = at((i + 1) / n); put('rail', p.slice(0, 3), q.slice(0, 3), p[3], q[3], out, lean, h, 1, v0, v1, k, (p[4] + q[4]) / 2); this.n.rail++; } }
      else { const [ua, ub] = [a[3], b[3]], lo = Math.min(ua, ub), hi = Math.max(ua, ub); if (hi - lo < 0.01 || (hi - lo) / len > 2) continue; for (let u = Math.ceil(lo - use.at) + use.at; u <= hi; u++) { const p = at((u - ua) / (ub - ua)); if (!free('p', p[0], p[2], 0.6)) continue; const r = 0.035, tx = (b[0] - a[0]) / len * r, tz = (b[2] - a[2]) / len * r; put('post', [p[0] - tx, p[1], p[2] - tz], [p[0] + tx, p[1], p[2] + tz], u, u, out, lean, h, 2 * r, v0, v1, k, p[4]); this.n.post++; } } }
    this.squares = [...squares.values()].map(s => ({ m: s.lo.map((x, j) => (x + s.hi[j]) / 2), r: Math.hypot(...s.hi.map((x, j) => x - s.lo[j])) / 2, of: Object.entries(s.of).map(([kind, a]) => ({ kind, ki: this.kindNames.indexOf(kind) * 3, f0: KINDS[kind].far[0], f1: KINDS[kind].far[1], a: new Float32Array(a) })) })); return any; }
  // a flag: the pole is where the track has corners below one of its sides
  flag(P, k, X, put, cells) { const [a, b, c] = [...P].sort((p, q) => p[1] - q[1]), dx = b[0] - a[0], dz = b[2] - a[2], len = Math.hypot(dx, dz), h = c[1] - (a[1] + b[1]) / 2; if (len < 0.5 || h < 0.4 || Math.abs(b[1] - a[1]) > 0.3 * h) return; const below = p => { const cx = Math.floor(p[0]), cz = Math.floor(p[2]); for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const idx of cells.get((cx + i) * 65536 + cz + j) ?? []) if (Math.abs(X[idx] - p[0]) < 0.45 && Math.abs(X[idx + 2] - p[2]) < 0.45 && X[idx + 1] < p[1] - 1.2) return true; return false; }, swap = Math.abs(b[4] - a[4]) > Math.abs(b[3] - a[3]), [i, j] = swap ? [4, 3] : [3, 4], atB = Math.hypot(c[0] - b[0], c[2] - b[2]) < Math.hypot(c[0] - a[0], c[2] - a[2]), foot = atB ? b : a; put('flag', a.slice(0, 3), b.slice(0, 3), a[i], b[i], [dz / len, -dx / len], below(b) && !below(a) ? 1 : 0, h, swap ? -1 : 1, foot[j], c[j], k, a[5]); this.n.flag++; }
  // puts the bodies that `inside` accepts into the buffer. coarse: how many steps less fine
  choose(eye, inside, coarse, far = 1e9) {
    const { gl } = this.s, G = this.groups, squares = this.squares, ex = eye[0], ey = eye[1], ez = eye[2], mode = inside.k;
    for (let i = 0; i < G.length; i++) G[i].n = 0;
    const ox = inside.ox, oy = inside.oy, oz = inside.oz, rx = inside.rx, ry = inside.ry, rz = inside.rz, ux = inside.ux, uy = inside.uy, uz = inside.uz, fx = inside.fx, fy = inside.fy, fz = inside.fz, tx = inside.tx, ty = inside.ty, sx = inside.sx, sy = inside.sy, fd = inside.d;
    const sa = inside.a, sb = inside.b, sr = inside.r, sdr = inside.dr, sx0 = inside.x0, sx1 = inside.x1, sx2 = inside.x2, sy0 = inside.y0, sy1 = inside.y1, sy2 = inside.y2, sz0 = inside.z0, sz1 = inside.z1, sz2 = inside.z2;
    let all = 0;
    for (let i = 0, L = squares.length; i < L; i++) {
      const q = squares[i], m = q.m, mx = m[0], my = m[1], mz = m[2], qr = q.r;
      const d = Math.sqrt((mx - ex) * (mx - ex) + (my - ey) * (my - ey) + (mz - ez) * (mz - ez)) - qr;
      if (d > far) continue;
      if (mode === 1) { const px = mx - ox, py = my - oy, pz = mz - oz, a = fx * px + fy * py + fz * pz; if (a < -qr || a > fd + qr) continue; const vx = rx * px + ry * py + rz * pz; if ((vx < 0 ? -vx : vx) - a * tx > qr * sx) continue; const vy = ux * px + uy * py + uz * pz; if ((vy < 0 ? -vy : vy) - a * ty > qr * sy) continue; }
      else if (mode === 2) { const da = mx * sx0 + my * sx1 + mz * sx2 - sa; if ((da < 0 ? -da : da) >= sr + qr) continue; const db = mx * sy0 + my * sy1 + mz * sy2 - sb; if ((db < 0 ? -db : db) >= sr + qr) continue; if (mx * sz0 + my * sz1 + mz * sz2 <= sdr - qr) continue; }
      else if (!inside(mx, my, mz, qr)) continue;
      const of = q.of;
      for (let j = 0, ol = of.length; j < ol; j++) { const o = of[j], l = (d < o.f0 ? 0 : d < o.f1 ? 1 : 2) + coarse, g = G[o.ki + (l > 2 ? 2 : l)]; g.list[g.n++] = o.a; all += o.a.length; }
    }
    this.all = all; if (!all) return;
    if (!this.data || this.data.length < all) this.data = new Float32Array(Math.ceil(all * 1.5));
    let at = 0; for (let i = 0; i < G.length; i++) { const g = G[i]; if (!g.n) continue; g.at = at; for (let j = 0; j < g.n; j++) { const a = g.list[j]; this.data.set(a, at); at += a.length; } g.count = (at - g.at) / WORDS; }
    gl.bindBuffer(gl.ARRAY_BUFFER, this.places); gl.bufferData(gl.ARRAY_BUFFER, this.data.subarray(0, all), gl.STREAM_DRAW);
  }
  draw(p, setup, open = false, coarse = 0) { const { gl } = this.s, G = this.groups; if (!this.all) return; gl.bindVertexArray(this.vao); gl.bindBuffer(gl.ARRAY_BUFFER, this.places); gl.enable(gl.CULL_FACE); gl.cullFace(gl.BACK); let now = null; const arr = Array.isArray(p); for (let i = 0; i < G.length; i++) { const g = G[i]; if (!g.n) continue; const q = arr ? p[g.stack ? 0 : 1] : p; if (q !== now) { gl.useProgram((now = q).p); setup?.(q); } if (open || g.open) gl.disable(gl.CULL_FACE); else gl.enable(gl.CULL_FACE); const f = coarse ? this.forms[g.kind][Math.min(g.l + coarse, 2)] : g.form, base = g.at * 4; for (let k = 0; k < 4; k++) gl.vertexAttribPointer(3 + k, 4, gl.FLOAT, false, WORDS * 4, base + k * 16); gl.drawElementsInstanced(gl.TRIANGLES, f.count, gl.UNSIGNED_SHORT, f.first * 2, g.count); this.s.stats.draws++; } gl.disable(gl.CULL_FACE); gl.bindVertexArray(null); }
}
