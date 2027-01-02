// Trees. In the original a tree is a picture on one or two flat panels, a forest a long wall with a picture of it. Here every one of those is replaced by a tree that is grown by rules: a trunk with branches, and twigs all around them that move in the wind, let the sun through and throw real shadows. Where they stand, how tall and how wide they are, and of what kind, is read from the panels.
// A tree is a list of twigs in random order. The farther away it is, the fewer of them are drawn, and the larger those are; that goes on without steps, so one never sees it happen. From about 75 m on a tree is a picture again, but one of the grown tree, taken once from eight sides together with the way its leaves face, so that light and shade still fall on it as they should. Light is worked out for the corners only, which keeps thousands of leaves cheap.
// Nobody may see when twigs take the place of the picture. So the picture is taken of just those twigs that stand there at that moment; a tree far away turns with the viewer, a few degrees at most, so that one always looks at it from a side that was taken, and stays as it is when its twigs come; both are lit by the same formula; and over some metres they share the points of the screen between them.
import { HEAD, FRAME, COMMON, PLACE, SKYMAP, HAZE, SHADOW, LIGHT, SCREEN } from './glsl.js'; import { VOLUME } from './surround.js';
// kinds of trees: 0 broad crown, 1 slender forest tree, 2 spruce, 3 pine with a flat crown on a bare trunk, 4 cypress, 5 bush
export const SWAP = [66, 84], FINE = [12, 62]; // metres over which pictures take over; over which twigs lose their own light and shade to that of the crown around them
export const SIDES = 8, LOW = -0.08, TOP = 1.2; // pictures around a tree, and which heights they show
const OAK = 0, FOREST = 1, SPRUCE = 2, PINE = 3, CYPRESS = 4, BUSH = 5, KINDS = 6, FORMS = 3, LEAST = 26, NEAR = 26, UNDER = [24, 66], INKED = [3, 6]; // forms of each kind; twigs that are left far away; metres up to which all twigs are drawn; metres over which the picture comes in behind the twigs, long before they go, so that no holes open in the crown all at once; the same for the poster look, where a tree is printed in the inks of its picture from any distance (cuts.js)
// what the pictures show, by their fingerprints: how: 'one' tree on crossed panels, 'wall': a dense forest, the panel stays as its dark inside, 'row': some trees with gaps, the panel goes, 'parts': a tree made of several panels; kinds with their shares; every: distance between trees, as a share of their height
const PICTURES = new Map(Object.entries({
  '0f28f7dc': ['wall', [[FOREST, 0.8], [PINE, 0.2]], 0.34], '8d259209': ['wall', [[FOREST, 0.55], [SPRUCE, 0.45]], 0.22], '7c66e580': ['wall', [[OAK, 0.85], [FOREST, 0.15]], 0.42], '65ff6ca6': ['wall', [[OAK, 0.45], [FOREST, 0.35], [SPRUCE, 0.2]], 0.36], '6ee60611': ['wall', [[OAK, 1]], 0.42], '51ee70c3': ['wall', [[OAK, 0.6], [BUSH, 0.4]], 0.6], '3eb08824': ['wall', [[OAK, 0.8], [FOREST, 0.2]], 0.45], '45ec275e': ['wall', [[OAK, 0.8], [FOREST, 0.2]], 0.45], 'd23633db': ['wall', [[OAK, 1]], 0.45],
  '164744aa': ['wall', [[SPRUCE, 1]], 0.27], '754bc3ce': ['wall', [[SPRUCE, 1]], 0.27], '2e333635': ['row', [[PINE, 1]], 0.4], '05e1fefc': ['row', [[PINE, 1]], 0.4], '1b14ce27': ['row', [[PINE, 0.8], [FOREST, 0.2]], 0.3], 'c0e00a83': ['row', [[FOREST, 0.5], [PINE, 0.5]], 0.32], '2832825f': ['row', [[PINE, 1]], 0.34], '525b0775': ['row', [[PINE, 1]], 0.34],
  '6f996ab5': ['one', [[OAK, 1]]], 'a2ca7a6e': ['one', [[OAK, 1]]], 'c5cb681a': ['one', [[OAK, 1]]], '7d070d29': ['one', [[OAK, 1]]], '3c4909ed': ['one', [[SPRUCE, 1]]], '1c12007a': ['one', [[CYPRESS, 1]]], 'c2ce14ad': ['one', [[BUSH, 1]]], '98591080': ['one', [[OAK, 1]]], '623470e8': ['one', [[OAK, 1]]], '9b16dee9': ['one', [[OAK, 1]]], '57bb3417': ['one', [[OAK, 1]]], '29fd636f': ['one', [[BUSH, 1]]], '3cfff83e': ['parts', [[OAK, 1]]], '3ee24b3a': ['parts', [[OAK, 1]]] }).map(([k, v]) => [parseInt(k, 16), v]));
export const picture = print => PICTURES.get(print) ?? null;
// colour of the leaves (light they send back), and of the bark
const GREEN = [[0.062, 0.100, 0.026], [0.070, 0.106, 0.028], [0.032, 0.060, 0.028], [0.046, 0.076, 0.034], [0.028, 0.056, 0.024], [0.064, 0.098, 0.028]], BARK = [[0.12, 0.095, 0.07], [0.15, 0.12, 0.085], [0.11, 0.075, 0.05], [0.20, 0.115, 0.065], [0.10, 0.08, 0.06], [0.10, 0.08, 0.06]];
// ---- pictures of twigs, made by formula. rgb: brightness and tint (0.5: as it is), a: leaf or not. Layers: 0 broad leaves on a twig, 1 a tuft of them, 2 a spray of spruce, 3 tufts of long needles, 4 cypress, 5 bark
const LEAF_FS = HEAD + `in vec2 uv; out vec4 o; uniform int uLayer;
float h1(float n) { return fract(sin(n * 127.1 + 311.7) * 43758.5453); } float h2(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float value(vec2 p, float n) { vec2 i = floor(p), f = p - i; f = f * f * (3.0 - 2.0 * f); vec2 j = mod(i + 1.0, n); i = mod(i, n); return mix(mix(h2(i), h2(vec2(j.x, i.y)), f.x), mix(h2(vec2(i.x, j.y)), h2(j), f.x), f.y); }
void put(vec4 c) { o = mix(o, vec4(c.rgb, 1.0), clamp(c.a, 0.0, 1.0)); } float E;
float line(vec2 p, vec2 a, vec2 b) { vec2 d = b - a; return length(p - a - d * clamp(dot(p - a, d) / dot(d, d), 0.0, 1.0)); }
void leaf(vec2 p, vec2 at, float a, float len, float wide, float light) { vec2 q = p - at; float mw = wide * 1.08 + E; if (dot(q, q) > len * len + mw * mw) return; vec2 d = vec2(cos(a), sin(a)); q = vec2(dot(q, d), dot(q, vec2(-d.y, d.x))); float t = q.x / len; if (t < 0.0 || t > 1.0) return; float w = wide * pow(max(sin(PI * pow(t, 0.75)), 0.0), 0.8) * (1.0 + 0.08 * sin(t * 40.0)), y = abs(q.y); if (y - w >= E) return; float c = 0.34 + 0.2 * light + 0.10 * sign(q.y) * light + 0.10 * t - 0.12 * smoothstep(0.004, 0.0, y); put(vec4(c * vec3(0.98 + 0.12 * light, 1.0, 0.92), smoothstep(E, -E, y - w))); }
void main() { E = 1.2 / 512.0; o = vec4(0.36, 0.40, 0.30, 0.0); vec2 p = uv; const vec3 WOOD = vec3(0.42, 0.34, 0.26);
  if (uLayer == 0) { put(vec4(WOOD, smoothstep(0.009, 0.004, line(p, vec2(0.5, 0.0), vec2(0.5, 0.8))))); for (int j = 0; j < 7; j++) { float s = j % 2 == 0 ? 1.0 : -1.0, y = 0.06 + 0.115 * float(j), a = j == 6 ? PI * 0.5 : PI * 0.5 - s * (0.95 - 0.06 * float(j)), l = j == 6 ? 0.22 : 0.44 - 0.03 * float(j); vec2 b = vec2(0.5, y), d = vec2(cos(a), sin(a)); put(vec4(WOOD, smoothstep(0.006, 0.002, line(p, b, b + d * l)))); }
    for (int i = 0; i < 238; i++) { float f = float(i), j = floor(f / 34.0), k = mod(f, 34.0), m = floor(k / 2.0) / 16.0, s = mod(j, 2.0) == 0.0 ? 1.0 : -1.0, y = 0.06 + 0.115 * j, a = j == 6.0 ? PI * 0.5 : PI * 0.5 - s * (0.95 - 0.06 * j), l = j == 6.0 ? 0.24 : 0.46 - 0.03 * j, t = mod(k, 2.0) * 2.0 - 1.0; vec2 d = vec2(cos(a), sin(a)), at = vec2(0.5, y) + d * l * (0.12 + 0.88 * m) + vec2(-d.y, d.x) * t * 0.05 * h1(f + 11.0) * (1.2 - m), pq = p - at; if (dot(pq, pq) > 0.0094) continue; leaf(p, at, a + t * (m > 0.98 ? 0.1 : 0.95) + 0.9 * (h1(f) - 0.5), 0.062 + 0.030 * h1(f + 9.0), 0.0145 + 0.007 * h1(f + 5.0), h1(f + 3.0)); } }
  else if (uLayer == 1) for (int i = 0; i < 420; i++) { float f = float(i), a = f * 2.39996, r = 0.44 * sqrt(1.0 - f / 420.0) * (0.72 + 0.36 * h1(f)); vec2 at = vec2(0.5) + r * vec2(cos(a), sin(a)), pq = p - at; if (dot(pq, pq) > 0.0078 || h1(floor(at.x * 7.0) + 13.0 * floor(at.y * 7.0)) < 0.16) continue; leaf(p, at, a + 2.6 * (h1(f + 1.0) - 0.5), 0.055 + 0.028 * h1(f + 2.0), 0.013 + 0.007 * h1(f + 4.0), h1(f + 6.0) * (0.35 + 0.65 * f / 420.0)); }
  else if (uLayer == 2) { for (int i = 0; i < 26; i++) { float f = float(i), s = i % 2 == 0 ? 1.0 : -1.0, y = 0.03 + 0.034 * f, l = 0.46 * pow(1.0 - y, 0.8) * (0.8 + 0.3 * h1(f)), a = PI * 0.5 - s * (0.98 + 0.12 * h1(f + 3.0)); vec2 b = vec2(0.5, y), d = vec2(cos(a), sin(a)), q = p - b; float t = dot(q, d), n = abs(dot(q, vec2(-d.y, d.x))), saw = abs(fract(t * 46.0 + n * 24.0) - 0.5) * 2.0, w = 0.030 * smoothstep(l + 0.02, l - 0.05, t) * smoothstep(-0.01, 0.02, t); float light = h1(f + 8.0); put(vec4(vec3(0.30 + 0.22 * light + 0.16 * t / l - 0.12 * smoothstep(0.006, 0.0, n)) * vec3(0.96, 1.0, 0.98), smoothstep(E, -E, n - w) * smoothstep(0.62, 0.3, saw * smoothstep(0.004, 0.03, n)))); }
    put(vec4(WOOD, smoothstep(0.008, 0.004, line(p, vec2(0.5, 0.0), vec2(0.5, 0.93))))); }
  else if (uLayer == 3) for (int c = 0; c < 9; c++) { float g = float(c); vec2 b = c == 8 ? vec2(0.5) : vec2(0.5) + 0.27 * vec2(cos(g * 0.785 + 0.3 * h1(g)), sin(g * 0.785 + 0.3 * h1(g))), q = p - b; float a = atan(q.y, q.x), r = length(q), k = 26.0, id = floor(a / 6.28319 * k + 0.5 + g * 0.3), off = abs(a / 6.28319 * k + 0.5 + g * 0.3 - id - 0.5) / k * 6.28319 * r, l = 0.17 * (0.7 + 0.45 * h1(id + g * 31.0)); put(vec4(vec3(0.30 + 0.30 * h1(id * 3.0 + g * 7.0) + 0.6 * r) * vec3(0.97, 1.0, 0.94), smoothstep(0.0065, 0.003, off) * smoothstep(l, l - 0.02, r))); }
  else if (uLayer == 4) for (int i = 0; i < 90; i++) { float f = float(i), x = 0.5 + 0.38 * (h1(f) - 0.5) * 2.0 * (1.0 - 0.6 * f / 90.0), y = 0.72 * (1.0 - f / 90.0) + 0.02; y = 0.02 + 0.76 * h1(f + 17.0) * (1.0 - abs(x - 0.5) * 1.3); leaf(p, vec2(x, y), PI * 0.5 - (x - 0.5) * 1.1 + 0.5 * (h1(f + 2.0) - 0.5), 0.17 + 0.08 * h1(f + 3.0), 0.020 + 0.012 * h1(f + 4.0), h1(f + 5.0)); }
  else { float b = value(vec2(p.x * 14.0 + 1.6 * value(p * vec2(6.0, 4.0), 6.0), p.y * 5.0), 64.0) * 0.55 + value(p * vec2(38.0, 16.0), 38.0) * 0.45; o = vec4(vec3(0.22 + 0.56 * smoothstep(0.2, 0.75, b)) * vec3(1.0, 0.98, 0.95), 1.0); } }`;
// GPU BC3 (DXT5) encoder for static RGBA8 tree atlases (4:1 memory reduction with 8-bit alpha endpoints)
const BC3_FS = HEAD + `uniform sampler2DArray uSrc; uniform int uLayer, uMip; uniform ivec2 uOff, uSize; layout(location = 0) out uvec4 o;
uint pack565(vec3 c) { vec3 q = clamp(c, 0.0, 1.0); return (uint(floor(q.r * 31.0 + 0.5)) << 11u) | (uint(floor(q.g * 63.0 + 0.5)) << 5u) | uint(floor(q.b * 31.0 + 0.5)); }
vec3 unpack565(uint u) { return vec3(float(u >> 11u) / 31.0, float((u >> 5u) & 63u) / 63.0, float(u & 31u) / 31.0); }
void main() { ivec2 base = (ivec2(gl_FragCoord.xy) - uOff) * 4; vec4 c[16]; vec3 loC = vec3(1e9), hiC = vec3(-1e9); float loA = 1.0, hiA = 0.0, loIn = 1.0, hiIn = 0.0;
  for (int y = 0; y < 4; y++) for (int x = 0; x < 4; x++) { vec4 t = texelFetch(uSrc, ivec3(min(base + ivec2(x, y), uSize - 1), uLayer), uMip); int p = y * 4 + x; c[p] = t; loC = min(loC, t.rgb); hiC = max(hiC, t.rgb); loA = min(loA, t.a); hiA = max(hiA, t.a); if (t.a > 0.002 && t.a < 0.998) { loIn = min(loIn, t.a); hiIn = max(hiIn, t.a); } }
  uint a0 = uint(clamp(floor(hiA * 255.0 + 0.5), 0.0, 255.0)), a1 = uint(clamp(floor(loA * 255.0 + 0.5), 0.0, 255.0)), aLo = a0 | (a1 << 8u), aHi = 0u;
  if (a0 > a1) { float f0 = float(a0) / 255.0, f1 = float(a1) / 255.0, inv = 7.0 / (f0 - f1), err8 = 0.0;
    for (int p = 0; p < 16; p++) { int k = clamp(int(floor((c[p].a - f1) * inv + 0.5)), 0, 7); float v = mix(f1, f0, float(k) / 7.0), d = c[p].a - v; err8 += d * d; uint code = k == 7 ? 0u : k == 0 ? 1u : uint(8 - k); int bit = 16 + p * 3; if (bit < 32) { aLo |= code << uint(bit); if (bit > 29) aHi |= code >> uint(32 - bit); } else aHi |= code << uint(bit - 32); }
    if ((loA <= 0.002 || hiA >= 0.998) && loIn <= hiIn) { uint b0 = uint(clamp(floor(loIn * 255.0 + 0.5), 0.0, 255.0)), b1 = uint(clamp(floor(hiIn * 255.0 + 0.5), 0.0, 255.0)); uint bLo = b0 | (b1 << 8u), bHi = 0u; float g0 = float(b0) / 255.0, g1 = float(b1) / 255.0, inv5 = b1 > b0 ? 5.0 / (g1 - g0) : 0.0, err6 = 0.0;
      for (int p = 0; p < 16; p++) { float a = c[p].a, v; uint code; if (a <= 0.002) { code = 6u; v = 0.0; } else if (a >= 0.998) { code = 7u; v = 1.0; } else if (b0 == b1) { code = 0u; v = g0; } else { int k = clamp(int(floor((a - g0) * inv5 + 0.5)), 0, 5); v = mix(g0, g1, float(k) * 0.2); code = k == 0 ? 0u : k == 5 ? 1u : uint(k + 1); } float d = a - v; err6 += d * d; int bit = 16 + p * 3; if (bit < 32) { bLo |= code << uint(bit); if (bit > 29) bHi |= code >> uint(32 - bit); } else bHi |= code << uint(bit - 32); }
      if (err6 < err8) { aLo = bLo; aHi = bHi; } } }
  vec3 inset = (hiC - loC) * 0.0625; uint c0 = pack565(hiC - inset), c1 = pack565(loC + inset); if (c0 < c1) { uint t = c0; c0 = c1; c1 = t; }
  uint cEnd = c0 | (c1 << 16u), cIdx = 0u;
  if (c0 > c1) { vec3 e0 = unpack565(c0), e1 = unpack565(c1), d = e0 - e1; float inv = 3.0 / max(dot(d, d), 1e-8);
    for (int p = 0; p < 16; p++) { int k = clamp(int(floor(dot(c[p].rgb - e1, d) * inv + 0.5)), 0, 3); uint code = k == 3 ? 0u : k == 0 ? 1u : k == 2 ? 2u : 3u; cIdx |= code << uint(p * 2); } }
  o = uvec4(aLo, aHi, cEnd, cIdx); }`;
// ---- drawing. aAt: middle of a twig, in heights and half widths of the tree; aOff: from there to its corner, in heights; aN: direction outwards, light that gets there; aIs: number of the twig (0: wood), layer; aSoft: as aN, but on average over its surroundings in the crown. iAt: place of the tree and its turn; iForm: height, half width, tint, moment in the wind
export const TREE = `
layout(location = 0) in vec3 aAt; layout(location = 1) in vec3 aOff; layout(location = 2) in vec4 aN; layout(location = 3) in vec2 aUv; layout(location = 4) in uvec2 aIs; layout(location = 5) in vec4 iAt; layout(location = 6) in vec4 iForm; layout(location = 7) in vec4 aSoft; uniform vec4 uTwigs; uniform vec2 uSwap; uniform float uHalf; // how many there are; how many are left at least; share that is drawn; size. uSwap: metres over which the picture takes over; uHalf: half width of the form
out vec2 vUv; flat out float vLayer, vStay; /* vStay: share of the points of the screen that still show wood; twigs grow out of the picture of the tree instead */ vec4 face(float d, float soft) { return mix(aN, aSoft, soft * smoothstep(${FINE[0]}.0, ${FINE[1]}.0, d)); }
vec3 turned(vec3 v) { float c = cos(iAt.w), s = sin(iAt.w); return vec3(c * v.x + s * v.z, v.y, c * v.z - s * v.x); }
// place relative to the camera
vec3 tree(out float shown, out vec2 cs) { vec3 root = iAt.xyz - uEye.xyz; float d = length(root), qn = min(${NEAR}.0 / max(d, 1.0), 1.0), n = max(uTwigs.x * uTwigs.z * qn * sqrt(sqrt(qn)), uTwigs.y), k = float(aIs.x); bool wood = aIs.x == 0u; vStay = 1.0 - smoothstep(uSwap.x, uSwap.y, d); shown = vStay <= 0.0 ? 0.0 : wood ? 1.0 : smoothstep(n * 1.04, n * 0.8, k); if (shown < 0.02) { vUv = vec2(0.0); vLayer = 0.0; cs = vec2(1.0, 0.0); return vec3(0.0); } float grow = wood ? 1.0 : pow(uTwigs.x / n, 0.44) * uTwigs.w * shown * vStay; if (!wood && vStay > 0.0) vStay = 1.0; vUv = aUv; vLayer = float(aIs.y);
  cs = vec2(cos(iAt.w), sin(iAt.w)); vec3 q = vec3(aAt.x * iForm.y, aAt.y * iForm.x, aAt.z * iForm.y) + aOff * vec2(iForm.y / uHalf, iForm.x).xyx * grow; float h = max(q.y / iForm.x, 0.0), t = uEye.w, gust = sin(t * 0.9 + iForm.w + root.x * 0.02) * 0.6 + sin(t * 2.3 + iForm.w * 3.0) * 0.4; vec3 p = vec3(cs.x * q.x + cs.y * q.z, q.y, cs.x * q.z - cs.y * q.x); p.xz += vec2(0.8, 0.37) * (0.35 + gust) * 0.011 * iForm.x * h * h; if (!wood && d < ${FINE[1]}.0) p += vec3(cs.x * aN.x + cs.y * aN.z, aN.y, cs.x * aN.z - cs.y * aN.x) * sin(t * 6.1 + k * 1.7 + iForm.w) * 0.0035 * iForm.x * h * smoothstep(${FINE[1]}.0, 30.0, d); return root + p; }
vec3 tree(out float shown) { vec2 cs; return tree(shown, cs); }
`;
// The sun. lit: whether a whole tree stands in it; never from the sharpest shadow map, for that ends some 40 m ahead of the camera, and trees would turn dark there all at once. onTwig: the same for a twig; close by the shadows of single twigs come in, darker and brighter around the same mean. at: its middle, root: the tree's
export const LIT = `float four(vec3 c, float k) { float s = 0.0; for (int i = 0; i < 4; i++) s += texture(uShadowMap, vec4(c.xy + (vec2(i & 1, i >> 1) - 0.5) * 2.2 / 2048.0, k, c.z)); return s * 0.25; }
float lit(vec3 p) { for (int k = 1; k < 4; k++) { vec3 c = (uShadow[k] * vec4(p, 1.0)).xyz; vec2 e = abs(c.xy - 0.5); if (uCascade[k].w > 0.5 && max(e.x, e.y) < 0.49) return four(c, float(k)); } return 1.0; }
`, TWIG = `float onTwig(vec3 at, vec3 root, float off) { vec3 l = uSun.xyz, m = at - root; vec2 c = normalize(root.xz + 1e-4); m.xz -= c * dot(m.xz, c); float d = length(root), s = lit(root + m + l * iForm.y * 1.1), near = 1.0 - smoothstep(12.0, 42.0, d); if (near <= 0.0 || uCascade[0].w < 0.5) return s; vec3 q = (uShadow[0] * vec4(at + l * off, 1.0)).xyz; vec2 e = abs(q.xy - 0.5); near *= smoothstep(0.48, 0.34, max(e.x, e.y)); return near > 0.0 ? s * mix(1.0, 0.45 + four(q, 0.0), near) : s; }`;
const OWN = `float ownShade(float d) { return 0.42 + 0.58 * smoothstep(-0.25, 0.55, d); }`; // (the side of a tree away from the sun lies in the shadow of the tree itself)
const VS = HEAD + FRAME + COMMON + PLACE + SKYMAP + HAZE + SHADOW + LIGHT + VOLUME + TREE + `uniform vec3 uGreen, uBark; out vec3 vC, vH;
${LIT}${TWIG}${OWN}
void main() { float shown; vec2 cs; vec3 p = tree(shown, cs); if (shown < 0.02) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); vC = vH = vec3(0.0); return; } bool wood = aIs.x == 0u; vec3 root = iAt.xyz - uEye.xyz; float d = length(root), away = smoothstep(${FINE[0]}.0, ${FINE[1]}.0, d); vec4 f = face(d, 0.6); vec3 n = normalize(vec3(cs.x * f.x + cs.y * f.z, f.y, cs.x * f.z - cs.y * f.x)), l = uSun.xyz, v = -normalize(p); float ao = f.w; vec2 cloud = (p.xz + uEye.xz + uDome.yz) / 9000.0 + 0.5;
  vec3 cp = cell(p); float to = dot(n, l), s = onTwig(p, root, wood ? 0.35 : 0.02 * iForm.x) * ownShade(to) * mix(1.0, textureLod(uCloudShade, cloud, 0.0).r, uSunCol.w), open = skyShare(textureLod(uVolumeMap, cp, 0.0), vec3(0, 1, 0)) * 0.8 + 0.2;
  vec3 alb = (wood ? uBark : uGreen * (0.9 + 0.35 * fract(float(aIs.x) * 0.618))) * mix(vec3(1.0), mix(vec3(0.85, 0.94, 1.0), vec3(1.45, 1.12, 0.8), iForm.z) * (0.86 + 0.34 * fract(iForm.w * 7.3)), wood ? away : 1.0); float leaf = clamp(to * 0.62 + 0.38, 0.0, 1.0), front = wood ? mix(clamp(to, 0.0, 1.0), leaf, away) : leaf, b0 = clamp(dot(-v, l), 0.0, 1.0), back = (b0 * b0 * b0 * 1.5 + 0.22) * 0.55 * (wood ? away : 1.0);
  vec3 c = alb * (uSunCol.rgb / PI * s * mix(0.22, 1.0, ao) * (front + back * vec3(1.15, 1.2, 0.45)) + ambient(normalize(n + vec3(0, 0.6, 0))) * open * ao * ao * 1.05); if (uHaze.w > 0.0) c += alb * textureLod(uLampMap, cp, 0.0).rgb * uHaze.w;
  vec4 h = haze(p); vC = c * h.a * 2.0; vH = h.rgb; gl_Position = clip(p); }`;
const FS = HEAD + FRAME + COMMON + `in vec2 vUv; flat in float vLayer, vStay; in vec3 vC, vH; uniform sampler2DArray uLeaf; layout(location = 0) out vec4 o; void main() { vec4 t = texture(uLeaf, vec3(vUv, vLayer)); float e = max(fwidth(t.a), 0.02), a = (vLayer > 4.5 ? 1.0 : clamp((t.a - 0.44) / e + 0.5, 0.0, 1.0)) * step(dither(gl_FragCoord.xy), vStay - 0.001); if (a <= 0.0) { o = vec4(0.0); return; } o = vec4(squeeze((vC * t.rgb + vH) * uMisc.x), a); }`;
const NEAR_VS = HEAD + FRAME + PLACE + TREE + `void main() { float s; vec3 p = tree(s); gl_Position = s < 0.02 ? vec4(2.0, 2.0, 2.0, 1.0) : clip(p); }`, CAST_VS = HEAD + FRAME + TREE + `uniform mat4 uLight; void main() { float s; vec3 p = tree(s); vec4 q = uLight * vec4(p, 1.0); gl_Position = s < 0.02 ? vec4(2.0, 2.0, 2.0, 1.0) : vec4(q.xy * 2.0 - 1.0, DEPTH(q.z), 1.0); }`, CAST_FS = HEAD + `in vec2 vUv; flat in float vLayer; uniform sampler2DArray uLeaf; void main() { if (vLayer < 4.5 && texture(uLeaf, vec3(vUv, vLayer)).a < 0.42) discard; }`;
// ---- the pictures of whole trees. Taking them: colour (square root), and which way the leaves face, both seen from side uSide, multiplied by how much of a point is covered
const TAKE_VS = HEAD + `layout(location = 0) in vec3 aAt; layout(location = 1) in vec3 aOff; layout(location = 2) in vec4 aN; layout(location = 3) in vec2 aUv; layout(location = 4) in uvec2 aIs; layout(location = 7) in vec4 aSoft; uniform vec4 uSide, uTwigs; uniform vec3 uGreen, uBark; out vec2 vUv; flat out float vLayer; out vec3 vC, vN; // uSide: direction to the viewer, half width of the tree, of the picture; uTwigs: how many twigs are left where the picture takes over, and how large they are then, as in TREE; how much of the light is that of the surroundings
void main() { float k = float(aIs.x), shown = k < 0.5 ? 1.0 : smoothstep(uTwigs.x * 1.04, uTwigs.x * 0.8, k); vec4 f = mix(aN, aSoft, uTwigs.z); vec3 q = vec3(aAt.x * uSide.z, aAt.y, aAt.z * uSide.z) + aOff * (k < 0.5 ? 1.0 : uTwigs.y * shown); vec2 c = uSide.xy, r = vec2(-c.y, c.x); vUv = aUv; vLayer = float(aIs.y); vC = aIs.x == 0u ? uBark : uGreen * (0.9 + 0.35 * fract(float(aIs.x) * 0.618)); f.xyz = normalize(f.xyz); vN = vec3(dot(f.xz, r), f.y, f.w); gl_Position = shown < 0.02 ? vec4(2.0, 2.0, 2.0, 1.0) : vec4(dot(q.xz, r) / uSide.w, (q.y - (${LOW})) / ${TOP - LOW} * 2.0 - 1.0, -dot(q.xz, c) * 0.5, 1.0); }`, TAKE_FS = HEAD + `in vec2 vUv; flat in float vLayer; in vec3 vC, vN; uniform sampler2DArray uLeaf; layout(location = 0) out vec4 o; layout(location = 1) out vec4 oN; void main() { vec4 t = texture(uLeaf, vec3(vUv, vLayer)); if (vLayer < 4.5 && t.a < 0.44) discard; o = vec4(sqrt(vC * t.rgb * 4.0), 1.0); oN = vec4(vN.xy * 0.5 + 0.5, vN.z, 1.0); }`;
// Showing them: a tree is one upright panel that looks at the viewer (or at the sun, for shadows)
export const PANEL = `layout(location = 0) in vec4 iAt; layout(location = 1) in vec4 iForm; uniform vec4 uToward; out vec4 vUv; flat out vec2 vPick; flat out vec4 vSide; // iForm.z: number of the form + tint
vec3 panel() { vec2 g = vec2(float(gl_VertexID & 1), float(gl_VertexID >> 1) / 3.0); vec3 root = iAt.xyz - uEye.xyz; vec2 c = uToward.w > 0.5 ? uToward.xy : -normalize(root.xz + 1e-4), r = vec2(-c.y, c.x); float a = cos(iAt.w), b = sin(iAt.w), k = atan(b * c.x + a * c.y, a * c.x - b * c.y) / (2.0 * PI) * ${SIDES}.0 + ${SIDES}.0, m = floor(k); vPick = vec2(floor(iForm.z), smoothstep(0.2, 0.8, k - m)); vSide = vec4(r, c); vUv = vec4((mod(m, ${SIDES}.0) + g.x) / ${SIDES}.0, g.y, (mod(m + 1.0, ${SIDES}.0) + g.x) / ${SIDES}.0, g.y);
  float h = mix(${LOW}, ${TOP}, g.y), t = uEye.w, gust = sin(t * 0.9 + iForm.w + root.x * 0.02) * 0.6 + sin(t * 2.3 + iForm.w * 3.0) * 0.4; h = max(h, 0.0) * h; vec3 p = root + vec3(r.x, 0.0, r.y) * (g.x * 2.0 - 1.0) * iForm.y; p.y += mix(${LOW}, ${TOP}, g.y) * iForm.x; p.xz += vec2(0.8, 0.37) * (0.35 + gust) * 0.011 * iForm.x * h; return p; }
`; export const SEEN = `in vec4 vUv; flat in vec2 vPick; flat in vec4 vSide; uniform sampler2DArray uTrees, uFaces;
vec4 both(sampler2DArray t) { if (vPick.y <= 0.0) return texture(t, vec3(vUv.xy, vPick.x)); if (vPick.y >= 1.0) return texture(t, vec3(vUv.zw, vPick.x)); return mix(texture(t, vec3(vUv.xy, vPick.x)), texture(t, vec3(vUv.zw, vPick.x)), vPick.y); }
vec4 bothGrad(sampler2DArray t, vec2 gx, vec2 gy) { if (vPick.y <= 0.0) return textureGrad(t, vec3(vUv.xy, vPick.x), gx, gy); if (vPick.y >= 1.0) return textureGrad(t, vec3(vUv.zw, vPick.x), gx, gy); return mix(textureGrad(t, vec3(vUv.xy, vPick.x), gx, gy), textureGrad(t, vec3(vUv.zw, vPick.x), gx, gy), vPick.y); }
`;
const FAR_VS = HEAD + FRAME + COMMON + PLACE + SKYMAP + HAZE + SHADOW + LIGHT + VOLUME + PANEL + `uniform vec2 uSwap; out vec4 vSun, vHaze; out vec3 vLamp, vBack; flat out vec3 vTint; ${LIT}
void main() { vec3 p = panel(), l = uSun.xyz, v = -normalize(p), w = vec3(p.x, max(p.y, iAt.y - uEye.y + 0.12 * iForm.x), p.z), cw = cell(w); /* (light: never from below the ground) */ vec2 cloud = (p.xz + uEye.xz + uDome.yz) / 9000.0 + 0.5; vSun = vec4(uSunCol.rgb / PI * lit(w + l * iForm.y * 1.1) * mix(1.0, textureLod(uCloudShade, cloud, 0.0).r, uSunCol.w), skyShare(textureLod(uVolumeMap, cw, 0.0), vec3(0, 1, 0)) * 0.8 + 0.2); vLamp = uHaze.w > 0.0 ? textureLod(uLampMap, cw, 0.0).rgb * uHaze.w : vec3(0.0); float b0 = clamp(dot(-v, l), 0.0, 1.0); vBack = (b0 * b0 * b0 * 1.5 + 0.22) * 0.55 * vec3(1.15, 1.2, 0.45);
  vTint = mix(vec3(0.85, 0.94, 1.0), vec3(1.45, 1.12, 0.8), fract(iForm.z)) * (0.86 + 0.34 * fract(iForm.w * 7.3)); vHaze = haze(p); vPickFade = smoothstep(uSwap.x, uSwap.y, length(iAt.xyz - uEye.xyz)); gl_Position = clip(p); }`.replace('flat out vec3 vTint;', 'flat out vec3 vTint; flat out float vPickFade;');
const FAR_FS = HEAD + FRAME + COMMON + LIGHT + SEEN + OWN + `in vec4 vSun, vHaze; in vec3 vLamp, vBack; flat in vec3 vTint; flat in float vPickFade; layout(location = 0) out vec4 o; void main() { vec4 c = both(uTrees); vec2 gx = dFdx(vUv.xy), gy = dFdy(vUv.xy); float e = max(fwidth(c.a), 0.05), a = clamp((c.a - 0.42) / e + 0.5, 0.0, 1.0) * step(1.0 - vPickFade, dither(gl_FragCoord.xy)); if (a <= 0.0) { o = vec4(0.0); return; } vec4 fa = bothGrad(uFaces, gx, gy); vec3 f = fa.rgb / max(fa.a, 0.02), alb = c.rgb / max(c.a, 0.02); alb *= alb * 0.5 * vTint; vec2 q = f.xy * 2.0 - 1.0; vec3 n = normalize(vec3(q, sqrt(max(1.0 - dot(q, q), 0.02)))); n = vec3(vSide.x * n.x + vSide.z * n.z, n.y, vSide.y * n.x + vSide.w * n.z);
  float d = dot(n, uSun.xyz), ao = f.z, own = ownShade(d); vec3 s = alb * (vSun.rgb * own * mix(0.22, 1.0, ao) * (clamp(d * 0.62 + 0.38, 0.0, 1.0) + vBack) + ambient(normalize(n + vec3(0, 0.6, 0))) * vSun.w * ao * ao * 1.05 + vLamp); o = vec4(squeeze((s * vHaze.a + vHaze.rgb) * uMisc.x), a); }`;
const FARNEAR_VS = HEAD + FRAME + COMMON + PLACE + PANEL + `void main() { gl_Position = clip(panel()); }`, FARCAST_VS = HEAD + FRAME + COMMON + PANEL + `uniform mat4 uLight; // seen from a high sun a round crown is taller than a picture of its side: the panel leans back so much that its outline is the same
void main() { vec3 p = panel(); float g = float(gl_VertexID >> 1), a = 0.4 * iForm.x, w = 0.85 * iForm.y, c = length(uSun.xz), s = max(uSun.y, 0.05), back = max(length(vec2(a * c, w * s)) - a * c, 0.0) / s; if (g > 0.5) p.xz -= uSun.xz / max(c, 0.05) * back * (mix(${LOW}, ${TOP}, g / 3.0) - 0.62) / 0.4; vec4 q = uLight * vec4(p, 1.0); gl_Position = vec4(q.xy * 2.0 - 1.0, DEPTH(q.z), 1.0); }`, FARCAST_FS = HEAD + SEEN + `void main() { if (both(uTrees).a < 0.42) discard; }`;
// ---- how trees grow
const HALF = [0.42, 0.26, 0.24, 0.32, 0.11, 0.6]; // half width of each kind, for a height of 1
const dice = a => { const next = () => { a = a + 0x6d2b79f5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; next.in = (a, b) => a + (b - a) * next(); return next; };
const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));
let WOOD_MESH = null;
function packGrid(N, tx, ty, tz, x0, y0, z0, x1, y1, z1, far, count, off, idx, cellOf) {
  const inv = 1 / far, nx = Math.floor((x1 - x0) / far) + 2, ny = Math.floor((y1 - y0) / far) + 2, nz = Math.floor((z1 - z0) / far) + 2, tot = nx * ny * nz;
  if (tot + 1 > count.length) { count = new Int32Array(tot + 1); off = new Int32Array(tot + 1); }
  count.fill(0, 0, tot);
  for (let i = 0; i < N; i++) {
    const c = (Math.floor((tz[i] - z0) * inv) * ny + Math.floor((ty[i] - y0) * inv)) * nx + Math.floor((tx[i] - x0) * inv);
    cellOf[i] = c; count[c]++;
  }
  let s = 0;
  for (let c = 0; c < tot; c++) { off[c] = s; s += count[c]; count[c] = off[c]; }
  off[tot] = s;
  for (let i = 0; i < N; i++) idx[count[cellOf[i]]++] = i;
  return { nx, ny, nz, count, off };
}
const FWD = [1, 0, 0, -1, 1, 0, 0, 1, 0, 1, 1, 0, -1, -1, 1, 0, -1, 1, 1, -1, 1, -1, 0, 1, 0, 0, 1, 1, 0, 1, -1, 1, 1, 0, 1, 1, 1, 1, 1];
function calcCover(N, tx, ty, tz, ox, oy, oz, tw, x0, y0, z0, far, nx, ny, nz, off, idx, px, py, pz, pdx, pdy, pdz, ptw, pcov, cover, perm) {
  const far2 = far * far, invF = 1 / far;
  for (let k = 0; k < N; k++) {
    const i = idx[k];
    px[k] = tx[i]; py[k] = ty[i]; pz[k] = tz[i]; ptw[k] = tw[i]; pcov[k] = 0;
    let dx = ox[i], dy = oy[i] + 0.9, dz = oz[i];
    const dl = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
    pdx[k] = dx / dl; pdy[k] = dy / dl; pdz[k] = dz / dl;
  }
  for (let z = 0; z < nz; z++) for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
    const c = (z * ny + y) * nx + x, s0 = off[c], e0 = off[c + 1];
    if (s0 === e0) continue;
    for (let i = s0; i < e0; i++) {
      const ax = px[i], ay = py[i], az = pz[i], dxi = pdx[i], dyi = pdy[i], dzi = pdz[i], twi = ptw[i];
      let ci = pcov[i];
      for (let j = i + 1; j < e0; j++) {
        const vx = px[j] - ax, vy = py[j] - ay, vz = pz[j] - az, l2 = vx * vx + vy * vy + vz * vz;
        if (l2 > far2 || l2 < 1e-9) continue;
        const dp1 = vx * dxi + vy * dyi + vz * dzi, dp2 = -(vx * pdx[j] + vy * pdy[j] + vz * pdz[j]);
        if (dp1 > 0 || dp2 > 0) {
          const l = Math.sqrt(l2), f = (1 - l * invF) / l;
          if (dp1 > 0) ci += dp1 * f * ptw[j];
          if (dp2 > 0) pcov[j] += dp2 * f * twi;
        }
      }
      pcov[i] = ci;
    }
    for (let d = 0; d < 39; d += 3) {
      const x2 = x + FWD[d], y2 = y + FWD[d + 1], z2 = z + FWD[d + 2];
      if (x2 < 0 || x2 >= nx || y2 < 0 || y2 >= ny || z2 >= nz) continue;
      const c2 = (z2 * ny + y2) * nx + x2, s1 = off[c2], e1 = off[c2 + 1];
      if (s1 === e1) continue;
      for (let i = s0; i < e0; i++) {
        const ax = px[i], ay = py[i], az = pz[i], dxi = pdx[i], dyi = pdy[i], dzi = pdz[i], twi = ptw[i];
        let ci = pcov[i];
        for (let j = s1; j < e1; j++) {
          const vx = px[j] - ax, vy = py[j] - ay, vz = pz[j] - az, l2 = vx * vx + vy * vy + vz * vz;
          if (l2 > far2 || l2 < 1e-9) continue;
          const dp1 = vx * dxi + vy * dyi + vz * dzi, dp2 = -(vx * pdx[j] + vy * pdy[j] + vz * pdz[j]);
          if (dp1 > 0 || dp2 > 0) {
            const l = Math.sqrt(l2), f = (1 - l * invF) / l;
            if (dp1 > 0) ci += dp1 * f * ptw[j];
            if (dp2 > 0) pcov[j] += dp2 * f * twi;
          }
        }
        pcov[i] = ci;
      }
    }
  }
  for (let k = 0; k < N; k++) { cover[idx[k]] = pcov[k]; perm[k] = k; }
}
function calcSoft(N, tx, ty, tz, ox, oy, oz, tli, sf, nx, ny, nz, off, idx, px, py, pz, pox, poy, poz, pli, rnx, rny, rnz, rl, rsum, sx, sy, sz, sl, perm) {
  const invSf2 = 1 / (sf * sf);
  for (let k = 0; k < N; k++) {
    const i = idx[k];
    px[k] = tx[i]; py[k] = ty[i]; pz[k] = tz[i];
    const oxi = ox[i], oyi = oy[i], ozi = oz[i], lii = tli[i];
    pox[k] = oxi; poy[k] = oyi; poz[k] = ozi; pli[k] = lii;
    rnx[k] = oxi; rny[k] = oyi; rnz[k] = ozi; rl[k] = lii; rsum[k] = 1;
  }
  for (let z = 0; z < nz; z++) for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
    const c = (z * ny + y) * nx + x, s0 = off[c], e0 = off[c + 1];
    if (s0 === e0) continue;
    for (let i = s0; i < e0; i++) {
      const ax = px[i], ay = py[i], az = pz[i], oxi = pox[i], oyi = poy[i], ozi = poz[i], lii = pli[i];
      let anx = rnx[i], any = rny[i], anz = rnz[i], al = rl[i], as = rsum[i];
      for (let j = i + 1; j < e0; j++) {
        const vx = px[j] - ax, vy = py[j] - ay, vz = pz[j] - az, q = (vx * vx + vy * vy + vz * vz) * invSf2;
        if (q > 1) continue;
        const u = 1 - q, w = u * u;
        anx += pox[j] * w; any += poy[j] * w; anz += poz[j] * w; al += pli[j] * w; as += w;
        rnx[j] += oxi * w; rny[j] += oyi * w; rnz[j] += ozi * w; rl[j] += lii * w; rsum[j] += w;
      }
      rnx[i] = anx; rny[i] = any; rnz[i] = anz; rl[i] = al; rsum[i] = as;
    }
    for (let d = 0; d < 39; d += 3) {
      const x2 = x + FWD[d], y2 = y + FWD[d + 1], z2 = z + FWD[d + 2];
      if (x2 < 0 || x2 >= nx || y2 < 0 || y2 >= ny || z2 >= nz) continue;
      const c2 = (z2 * ny + y2) * nx + x2, s1 = off[c2], e1 = off[c2 + 1];
      if (s1 === e1) continue;
      for (let i = s0; i < e0; i++) {
        const ax = px[i], ay = py[i], az = pz[i], oxi = pox[i], oyi = poy[i], ozi = poz[i], lii = pli[i];
        let anx = rnx[i], any = rny[i], anz = rnz[i], al = rl[i], as = rsum[i];
        for (let j = s1; j < e1; j++) {
          const vx = px[j] - ax, vy = py[j] - ay, vz = pz[j] - az, q = (vx * vx + vy * vy + vz * vz) * invSf2;
          if (q > 1) continue;
          const u = 1 - q, w = u * u;
          anx += pox[j] * w; any += poy[j] * w; anz += poz[j] * w; al += pli[j] * w; as += w;
          rnx[j] += oxi * w; rny[j] += oyi * w; rnz[j] += ozi * w; rl[j] += lii * w; rsum[j] += w;
        }
        rnx[i] = anx; rny[i] = any; rnz[i] = anz; rl[i] = al; rsum[i] = as;
      }
    }
  }
  for (let k = 0; k < N; k++) {
    const i = idx[k], anx = rnx[k], any = rny[k], anz = rnz[k], nl = Math.sqrt(anx * anx + any * any + anz * anz) || 1;
    sx[i] = anx / nl; sy[i] = any / nl; sz[i] = anz / nl; sl[i] = rl[k] / rsum[k]; perm[k] = k;
  }
}
// all 18 forms grown once into flat vertex/index buffers (same on every track and look)
function buildWood() {
  if (WOOD_MESH) return WOOD_MESH;
  const B = 44; let vCap = 60000, iCap = 92000, vLen = 0, iLen = 0;
  let data = new ArrayBuffer(vCap * B), F = new Float32Array(data), I8 = new Int8Array(data), U16 = new Uint16Array(data), tri = new Uint16Array(iCap);
  const growV = need => { if (vLen + need <= vCap) return; while (vLen + need > vCap) vCap *= 2; const nd = new ArrayBuffer(vCap * B); new Uint8Array(nd).set(new Uint8Array(data, 0, vLen * B)); data = nd; F = new Float32Array(data); I8 = new Int8Array(data); U16 = new Uint16Array(data); };
  const growI = need => { if (iLen + need <= iCap) return; while (iLen + need > iCap) iCap *= 2; const nt = new Uint16Array(iCap); nt.set(tri.subarray(0, iLen)); tri = nt; };
  // reusable flat twig scratch buffers across the 18 forms
  let tCap = 2048;
  let tx = new Float64Array(tCap), ty = new Float64Array(tCap), tz = new Float64Array(tCap);
  let alx = new Float64Array(tCap), aly = new Float64Array(tCap), alz = new Float64Array(tCap);
  let fx = new Float64Array(tCap), fy = new Float64Array(tCap), fz = new Float64Array(tCap);
  let ox = new Float64Array(tCap), oy = new Float64Array(tCap), oz = new Float64Array(tCap);
  let tsz = new Float64Array(tCap), twide = new Float64Array(tCap), tli = new Float64Array(tCap), tw = new Float64Array(tCap);
  let sx = new Float64Array(tCap), sy = new Float64Array(tCap), sz = new Float64Array(tCap), sl = new Float64Array(tCap);
  let cover = new Float64Array(tCap), tlay = new Uint8Array(tCap), cellOf = new Int32Array(tCap), gIdx = new Int32Array(tCap), perm = new Int32Array(tCap);
  let px = new Float64Array(tCap), py = new Float64Array(tCap), pz = new Float64Array(tCap), pdx = new Float64Array(tCap), pdy = new Float64Array(tCap), pdz = new Float64Array(tCap), ptw = new Float64Array(tCap), pcov = new Float64Array(tCap);
  let rnx = new Float64Array(tCap), rny = new Float64Array(tCap), rnz = new Float64Array(tCap), rl = new Float64Array(tCap), rsum = new Float64Array(tCap);
  let gCnt = new Int32Array(4097), gOff = new Int32Array(4097);
  const ensureT = n => {
    if (n <= tCap) return;
    tCap *= 2;
    const growF = a => { const b = new Float64Array(tCap); b.set(a); return b; };
    tx = growF(tx); ty = growF(ty); tz = growF(tz); alx = growF(alx); aly = growF(aly); alz = growF(alz);
    fx = growF(fx); fy = growF(fy); fz = growF(fz); ox = growF(ox); oy = growF(oy); oz = growF(oz);
    tsz = growF(tsz); twide = growF(twide); tli = growF(tli); tw = growF(tw);
    sx = growF(sx); sy = growF(sy); sz = growF(sz); sl = growF(sl); cover = growF(cover);
    px = new Float64Array(tCap); py = new Float64Array(tCap); pz = new Float64Array(tCap); pdx = new Float64Array(tCap); pdy = new Float64Array(tCap); pdz = new Float64Array(tCap); ptw = new Float64Array(tCap); pcov = new Float64Array(tCap);
    rnx = new Float64Array(tCap); rny = new Float64Array(tCap); rnz = new Float64Array(tCap); rl = new Float64Array(tCap); rsum = new Float64Array(tCap);
    const nl = new Uint8Array(tCap); nl.set(tlay); tlay = nl;
    cellOf = new Int32Array(tCap); gIdx = new Int32Array(tCap); perm = new Int32Array(tCap);
  };
  const Px = new Float64Array(6), Py = new Float64Array(6), Pz = new Float64Array(6);
  const forms = [];
  for (let kind = 0; kind < KINDS; kind++) for (let form = 0; form < FORMS; form++) {
    const r = dice(kind * 100 + form + 7), W = HALF[kind], invW = 1 / W;
    const firstI = iLen; let N = 0, r1 = 0, rS = 0, t1 = 0, tS = 0;
    let bx = 0, by = 0, bz = 0;
    const ball = () => { for (;;) { const x = r() * 2 - 1, y = r() * 2 - 1, z = r() * 2 - 1, l = Math.sqrt(x * x + y * y + z * z); if (l < 1 && l > 0.05) { bx = x / l; by = y / l; bz = z / l; return; } } };
    const putV = (ax, ay, az, ofx, ofy, ofz, nx, ny, nz, light, u, v, k, layer, snx, sny, snz, slt) => {
      const vi = vLen++, f = vi * 11, b = vi * 44, u16 = vi * 22;
      F[f] = ax * invW; F[f + 1] = ay; F[f + 2] = az * invW; F[f + 3] = ofx; F[f + 4] = ofy; F[f + 5] = ofz;
      I8[b + 24] = Math.round(nx * 127); I8[b + 25] = Math.round(ny * 127); I8[b + 26] = Math.round(nz * 127); I8[b + 27] = Math.round(clamp(light) * 127);
      F[f + 7] = u; F[f + 8] = v; U16[u16 + 18] = k; U16[u16 + 19] = layer;
      I8[b + 40] = Math.round(snx * 127); I8[b + 41] = Math.round(sny * 127); I8[b + 42] = Math.round(snz * 127); I8[b + 43] = Math.round(slt * 127);
    };
    const limb = (ax, ay, az, px, py, pz, ra, rb, sides = 5, light = 0.7) => {
      growV((sides + 1) * 2); growI(sides * 6);
      const dx0 = px - ax, dy0 = py - ay, dz0 = pz - az, l = Math.sqrt(dx0 * dx0 + dy0 * dy0 + dz0 * dz0), il = l || 1;
      const dx = dx0 / il, dy = dy0 / il, dz = dz0 / il;
      let xx, xy, xz;
      if (Math.abs(dy) > 0.9) { xx = 0; xy = 0 - dz; xz = dy; } else { xx = dz; xy = 0; xz = 0 - dx; }
      const xl = Math.sqrt(xx * xx + xy * xy + xz * xz) || 1; xx /= xl; xy /= xl; xz /= xl;
      const yx = dy * xz - dz * xy, yy = dz * xx - dx * xz, yz = dx * xy - dy * xx;
      const first = vLen, cl = clamp(light);
      for (let i = 0; i <= sides; i++) {
        const w = i / sides * 6.28319, cw = Math.cos(w), sw = Math.sin(w);
        const nx = xx * cw + yx * sw, ny = xy * cw + yy * sw, nz = xz * cw + yz * sw;
        const oaX = nx * ra, oaY = ny * ra, oaZ = nz * ra, obX = nx * rb, obY = ny * rb, obZ = nz * rb;
        putV(ax, ay, az, oaX, oaY, oaZ, nx, ny, nz, light, i / sides, 0, 0, 5, nx, ny, nz, cl);
        putV(px, py, pz, obX, obY, obZ, nx, ny, nz, light, i / sides, l * 6, 0, 5, nx, ny, nz, cl);
        const ra1 = Math.hypot(ax + oaX, az + oaZ), rb1 = Math.hypot(px + obX, pz + obZ);
        if (ra1 > r1) r1 = ra1; if (rb1 > r1) r1 = rb1; if (ra1 > rS) rS = ra1; if (rb1 > rS) rS = rb1;
        const ta1 = ay + oaY, tb1 = py + obY;
        if (ta1 > t1) t1 = ta1; if (tb1 > t1) t1 = tb1; if (ta1 > tS) tS = ta1; if (tb1 > tS) tS = tb1;
        if (i) { const k = first + i * 2; tri[iLen++] = k - 2; tri[iLen++] = k - 1; tri[iLen++] = k; tri[iLen++] = k; tri[iLen++] = k - 1; tri[iLen++] = k + 1; }
      }
    };
    const twig = (ax, ay, az, lx, ly, lz, ffx, ffy, ffz, size, oox, ooy, ooz, light, layer, wide = 1) => {
      ensureT(N + 1);
      const ll = Math.sqrt(lx * lx + ly * ly + lz * lz) || 1, ol = Math.sqrt(oox * oox + ooy * ooy + ooz * ooz) || 1;
      tx[N] = ax; ty[N] = ay; tz[N] = az;
      alx[N] = lx / ll; aly[N] = ly / ll; alz[N] = lz / ll;
      fx[N] = ffx; fy[N] = ffy; fz[N] = ffz;
      ox[N] = oox / ol; oy[N] = ooy / ol; oz[N] = ooz / ol;
      tsz[N] = size; twide[N] = wide; tli[N] = light; tlay[N] = layer; N++;
    };
    const puff = (cx, cy, cz, rx, ry, n, size, layer, my) => {
      for (let i = 0; i < n; i++) {
        ball(); let dx = bx, dy = by, dz = bz;
        if (dy < -0.35 && r() < 0.6) dy = -dy;
        const s = r.in(0.72, 1.05), ax = cx + dx * rx * s, ay = cy + dy * ry * s, az = cz + dz * rx * s;
        const myy = ay - my, ml = Math.sqrt(ax * ax + myy * myy + az * az), iml = ml || 1;
        const oox = dx + ax / iml * 0.8, ooy = dy + myy / iml * 0.8 + 0.25, ooz = dz + az / iml * 0.8;
        const light = clamp(0.42 + 0.34 * dy + 0.34 * clamp(ml / W * 0.9));
        ball(); const lx = dx + bx * 0.75, ly = dy + by * 0.75 - 0.15, lz = dz + bz * 0.75;
        ball(); const ffx = bx, ffy = by, ffz = bz;
        const sz = size * r.in(0.8, 1.25), lay = layer ?? (r() < 0.5 ? 0 : 1);
        twig(ax, ay, az, lx, ly, lz, ffx, ffy, ffz, sz, oox, ooy, ooz, light, lay);
      }
    };
    const trunk = (h, r0, bend = 0.03) => {
      Px[0] = 0; Py[0] = -0.03; Pz[0] = 0; const n = 5;
      for (let i = 1; i <= n; i++) {
        const px = Px[i - 1], py = Py[i - 1], pz = Pz[i - 1];
        const qx = px + r.in(-bend, bend), qy = h * i / n, qz = pz + r.in(-bend, bend);
        limb(px, py, pz, qx, qy, qz, r0 * (1 - 0.75 * (i - 1) / n) * (i === 1 ? 1.5 : 1), r0 * (1 - 0.75 * i / n), 7, 0.75);
        Px[i] = qx; Py[i] = qy; Pz[i] = qz;
      }
      return h;
    };
    let trH = 0;
    const trAt = (y, out) => { const f = clamp(y / trH * 5, 0, 4.999), i = Math.floor(f), g = f - i; out[0] = Px[i] + (Px[i + 1] - Px[i]) * g; out[1] = Py[i] + (Py[i + 1] - Py[i]) * g; out[2] = Pz[i] + (Pz[i + 1] - Pz[i]) * g; };
    const pt = [0, 0, 0];
    if (kind === OAK || kind === FOREST) {
      const low = kind === OAK ? 0.3 : 0.4, my = kind === OAK ? 0.62 : 0.68, n = kind === OAK ? 13 : 11, span = kind === OAK ? 0.40 : 0.36, sf = kind === OAK ? 0.42 : 0.46;
      trH = trunk(0.8, kind === OAK ? 0.026 : 0.017);
      for (let i = 0; i < n; i++) {
        const a = i * 2.39996 + r.in(-0.4, 0.4), t = (i + 0.5) / n, y = low + (0.9 - low) * t, wide = Math.sqrt(Math.max(0.05, 1 - ((y - my) / span) ** 2)), R = W * 0.68 * wide * r.in(0.75, 1.1) * (i === n - 1 ? 0.1 : 1);
        const cx = Math.cos(a) * R, cy = y + r.in(-0.02, 0.02), cz = Math.sin(a) * R, size = W * sf * r.in(0.85, 1.15);
        trAt(Math.max(low * 0.7, y - 0.16), pt); limb(pt[0], pt[1], pt[2], cx * 0.85, cy - 0.02, cz * 0.85, 0.010, 0.004, 4, 0.5);
        puff(cx, cy, cz, size, size * 0.82, 52, 0.062, undefined, my);
      }
    } else if (kind === SPRUCE) {
      trunk(0.97, 0.018, 0.004); const rows = 25;
      for (let i = 0; i < rows; i++) {
        const y = 0.07 + 0.88 * i / rows, R = W * Math.pow(1 - (y - 0.05) / 0.97, 0.82) * r.in(0.86, 1.1), n = Math.max(5, Math.round(8 * R / W) + 3), a0 = r.in(0, 6.28);
        for (let j = 0; j < n; j++) {
          const a = a0 + j / n * 6.28319 + r.in(-0.15, 0.15), ox0 = Math.cos(a), oz0 = Math.sin(a), sx0 = -oz0, sz0 = ox0, len = R * r.in(0.8, 1.12), m = len > 0.13 ? 3 : 2;
          for (let k = 0; k < m; k++) {
            const f = (k + 0.45) / m, px = ox0 * len * f, py = y - len * f * 0.30 + len * f * f * 0.12, pz = oz0 * len * f;
            const rs = r.in(-0.6, 0.6), ry = r.in(-0.45, -0.1);
            ball(); const f1x = bx, f1y = by, f1z = bz, fr = r.in(0.5, 1.6), sz = Math.max(0.034, len * 0.34) * r.in(0.9, 1.25);
            ball();
            twig(px, py, pz, ox0 + sx0 * rs, ry, oz0 + sz0 * rs, f1x * fr, 1 + f1y * fr, f1z * fr, sz, ox0 + bx * 0.25, 0.75 + by * 0.25, oz0 + bz * 0.25, clamp(0.28 + 0.62 * f + 0.15 * y), 2, 1.0);
            if (r() < 0.75) { ball(); twig(ox0 * len * 0.5, y - len * 0.16, oz0 * len * 0.5, ox0, -0.9, oz0, -ox0 + bx * 0.5, by * 0.5, -oz0 + bz * 0.5, Math.max(0.03, len * 0.26), ox0, 0.5, oz0, 0.5, 2, 1.1); }
          }
          for (let j2 = 0; j2 < 4; j2++) {
            const a2 = r.in(0, 6.28), o2x = Math.cos(a2), o2z = Math.sin(a2), ry2 = r.in(-1.1, -0.5);
            ball(); twig(o2x * R * 0.36, y - R * 0.12, o2z * R * 0.36, o2x, ry2, o2z, -o2z + bx * 0.4, by * 0.4, o2x + bz * 0.4, Math.max(0.036, R * 0.42), o2x, 0.4, o2z, 0.2, 2, 1.25);
          }
        }
      }
      for (let j = 0; j < 5; j++) { const lx = r.in(-0.3, 0.3), lz = r.in(-0.3, 0.3); ball(); twig(0, 0.965, 0, lx, 1, lz, bx, by, bz, 0.035, 0, 1, 0, 1, 2, 0.8); }
    } else if (kind === PINE) {
      trH = trunk(0.9, 0.015, 0.016); const n = 9, my = 0.72;
      for (let i = 0; i < n; i++) {
        const a = i * 2.39996 + r.in(-0.5, 0.5), y = i === n - 1 ? 0.92 : r.in(0.66, 0.88), R = i === n - 1 ? 0.02 : W * r.in(0.45, 0.72);
        const cx = Math.cos(a) * R, cz = Math.sin(a) * R, size = W * r.in(0.34, 0.48);
        trAt(y - 0.10, pt); limb(pt[0], pt[1], pt[2], cx, y - 0.015, cz, 0.008, 0.004, 4, 0.55);
        puff(cx, y, cz, size, size * 0.52, 62, 0.055, 3, my);
      }
      for (let i = 0; i < 5; i++) { const a = r.in(0, 6.28), y = r.in(0.35, 0.62), l = r.in(0.04, 0.10); trAt(y, pt); limb(pt[0], pt[1], pt[2], pt[0] + Math.cos(a) * l, y + 0.01, pt[2] + Math.sin(a) * l, 0.004, 0.0015, 3, 0.5); }
    } else if (kind === CYPRESS) {
      trunk(0.5, 0.012, 0.003);
      for (let i = 0; i < 520; i++) {
        const y = 0.03 + 0.93 * Math.pow(r(), 0.9), a = r.in(0, 6.28), R = W * Math.pow(Math.sin(Math.PI * Math.pow(clamp(y, 0.02, 0.985), 0.62)), 0.75) * r.in(0.72, 1.0), ox0 = Math.cos(a), oz0 = Math.sin(a);
        ball(); const ffx = ox0 + bx * 0.5, ffy = by * 0.5, ffz = oz0 + bz * 0.5, sz = 0.045 * r.in(0.8, 1.2), li = clamp(0.45 + 0.4 * y + 0.2 * r());
        twig(ox0 * R, y, oz0 * R, ox0 * 0.22, 1, oz0 * 0.22, ffx, ffy, ffz, sz, ox0, 0.35, oz0, li, 4, 0.8);
      }
    } else {
      const my = 0.15;
      for (let i = 0; i < 9; i++) {
        const a = i * 2.39996, R = i ? W * r.in(0.25, 0.62) : 0, size = W * r.in(0.36, 0.5), cx = Math.cos(a) * R, cy = r.in(0.3, 0.62) - R * 0.25, cz = Math.sin(a) * R;
        limb(0, 0, 0, cx, cy, cz, 0.012, 0.005, 4, 0.4); puff(cx, cy, cz, size, size * 0.85, 50, 0.13, undefined, my);
      }
    }
    // how much light gets to a twig: the less, the more others are above and outside of it
    let x0 = 1e9, y0 = 1e9, z0 = 1e9, x1 = -1e9, y1 = -1e9, z1 = -1e9;
    for (let i = 0; i < N; i++) { const ax = tx[i], ay = ty[i], az = tz[i], s = tsz[i] / 0.05; tw[i] = s * s; if (ax < x0) x0 = ax; if (ax > x1) x1 = ax; if (ay < y0) y0 = ay; if (ay > y1) y1 = ay; if (az < z0) z0 = az; if (az > z1) z1 = az; }
    const far = kind === BUSH ? 0.3 : kind === SPRUCE ? 0.11 : 0.17;
    const G = packGrid(N, tx, ty, tz, x0, y0, z0, x1, y1, z1, far, gCnt, gOff, gIdx, cellOf); gCnt = G.count; gOff = G.off;
    calcCover(N, tx, ty, tz, ox, oy, oz, tw, x0, y0, z0, far, G.nx, G.ny, G.nz, gOff, gIdx, px, py, pz, pdx, pdy, pdz, ptw, pcov, cover, perm);
    const order = perm.subarray(0, N); order.sort((a, b) => cover[a] - cover[b]);
    for (let k = 0; k < N; k++) { const i = order[k]; tli[i] = clamp(0.10 + 0.72 * (1 - k / N) ** 1.15 + 0.28 * tli[i]); }
    // light and direction on average over what grows around a twig
    const sf = 2 * (0.1 * W / 0.42 + 0.05);
    const H = packGrid(N, tx, ty, tz, x0, y0, z0, x1, y1, z1, sf, gCnt, gOff, gIdx, cellOf); gCnt = H.count; gOff = H.off;
    calcSoft(N, tx, ty, tz, ox, oy, oz, tli, sf, H.nx, H.ny, H.nz, gOff, gIdx, px, py, pz, pdx, pdy, pdz, ptw, rnx, rny, rnz, rl, rsum, sx, sy, sz, sl, perm);
    // twigs in random order, each a square
    const wood = iLen - firstI;
    for (let i = N - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)), tmp = perm[i]; perm[i] = perm[j]; perm[j] = tmp; }
    const left = N * Math.min(1, (NEAR / ((SWAP[0] + SWAP[1]) / 2)) ** 1.25), size = (N / left) ** 0.44, cutK = left * 1.04;
    growV(N * 4); growI(N * 6);
    for (let i = 0; i < N; i++) {
      const p = perm[i], ax = tx[p], ay = ty[p], az = tz[p], lx = alx[p], ly = aly[p], lz = alz[p];
      const ffx = fx[p], ffy = fy[p], ffz = fz[p], oox = ox[p], ooy = oy[p], ooz = oz[p];
      const tSize = tsz[p], tW = tSize * twide[p], li = tli[p], lay = tlay[p], snx = sx[p], sny = sy[p], snz = sz[p], slt = sl[p];
      const cxx = ly * ffz - lz * ffy, cxy = lz * ffx - lx * ffz, cxz = lx * ffy - ly * ffx, cl = Math.sqrt(cxx * cxx + cxy * cxy + cxz * cxz) || 1;
      const xx = cxx / cl, xy = cxy / cl, xz = cxz / cl, invT = 0.35 / tSize, first = vLen, k1 = i + 1, keep = k1 <= cutK;
      for (let c = 0; c < 4; c++) {
        const u = c & 1, v = c >> 1, su = (u * 2 - 1) * tW, sv = (v * 2 - 1) * tSize;
        const ofx = xx * su + lx * sv, ofy = xy * su + ly * sv, ofz = xz * su + lz * sv;
        const nx0 = oox + ofx * invT, ny0 = ooy + ofy * invT, nz0 = ooz + ofz * invT, nl = Math.sqrt(nx0 * nx0 + ny0 * ny0 + nz0 * nz0) || 1;
        putV(ax, ay, az, ofx, ofy, ofz, nx0 / nl, ny0 / nl, nz0 / nl, li, u, v, k1, lay, snx, sny, snz, slt);
        if (keep) {
          const rx1 = Math.hypot((ax / W) * W + ofx, (az / W) * W + ofz), rxS = Math.hypot((ax / W) * W + ofx * size, (az / W) * W + ofz * size);
          if (rx1 > r1) r1 = rx1; if (rxS > rS) rS = rxS;
          const ty1 = ay + ofy, tyS = ay + ofy * size;
          if (ty1 > t1) t1 = ty1; if (tyS > tS) tS = tyS;
        }
      }
      tri[iLen++] = first; tri[iLen++] = first + 1; tri[iLen++] = first + 2; tri[iLen++] = first + 2; tri[iLen++] = first + 1; tri[iLen++] = first + 3;
    }
    const reach = rS * 1.02, small = [t1 / tS, r1 / rS];
    forms.push({ idx: forms.length, kind, first: firstI, wood, twigs: N, left, size, invSize1: 1 / (size - 1), count: iLen - firstI, W, reach, rw: reach / W, small, s0: small[0], s1: small[1] });
  }
  return WOOD_MESH = { data: data.slice(0, vLen * B), tri: tri.slice(0, iLen), forms };
}
export class Wood {
  constructor(s) { this.s = s; const { gl } = s; const Y = s.style; this.p = s.program(Y?.wood.vs ?? VS, Y?.wood.fs ?? FS, { ...Y?.units, uLeaf: 28, uFaces: 29 }); this.under = Y ? INKED : UNDER; this.near = s.printed ? null : s.program(NEAR_VS, CAST_FS, { uLeaf: 28 }); this.shade = s.program(CAST_VS, CAST_FS, { uLeaf: 28 }); const U = { ...Y?.units, uTrees: 28, uFaces: 29 }; this.p.far = s.program(Y?.afar.vs ?? FAR_VS, Y?.afar.fs ?? FAR_FS, U); if (this.near) this.near.far = s.program(FARNEAR_VS, FARCAST_FS, U); this.shade.far = s.program(FARCAST_VS, FARCAST_FS, U); this.leafP = s.program(SCREEN, LEAF_FS, {}); this.takeP = s.program(TAKE_VS, TAKE_FS, { uLeaf: 28 }); this.bc3P = s.s3tc ? s.program(SCREEN, BC3_FS, { uSrc: 27 }) : null;
    // the forms, all in one buffer (grown once per worker)
    const { data, tri, forms } = buildWood(), B = 44;
    this.forms = forms.map(f => ({ ...f }));
    this.groups = []; for (let f = 0; f < this.forms.length; f++) for (let l = 0; l < 10; l++) this.groups.push({ form: this.forms[f], level: l, n: 0, most: 0, at: 0, a: new Float32Array(64) }); this._near = []; this.active = [];
    this.vao = gl.createVertexArray(); gl.bindVertexArray(this.vao); gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, B, 0); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, B, 12); gl.vertexAttribPointer(2, 4, gl.BYTE, true, B, 24); gl.vertexAttribPointer(3, 2, gl.FLOAT, false, B, 28); gl.vertexAttribIPointer(4, 2, gl.UNSIGNED_SHORT, B, 36); gl.vertexAttribPointer(7, 4, gl.BYTE, true, B, 40); gl.enableVertexAttribArray(7); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, tri, gl.STATIC_DRAW); this.places = gl.createBuffer(); for (let k = 0; k < 7; k++) gl.enableVertexAttribArray(k); for (const k of [5, 6]) gl.vertexAttribDivisor(k, 1); gl.bindBuffer(gl.ARRAY_BUFFER, this.places); gl.bufferData(gl.ARRAY_BUFFER, 64, gl.STREAM_DRAW); for (const k of [5, 6]) gl.vertexAttribPointer(k, 4, gl.FLOAT, false, 32, 0); gl.bindVertexArray(null); this.room = 0; this.trees = []; this.treeCount = 0;
    this.farAt = gl.createBuffer(); this.farVao = gl.createVertexArray(); gl.bindVertexArray(this.farVao); gl.bindBuffer(gl.ARRAY_BUFFER, this.farAt); for (const k of [0, 1]) { gl.enableVertexAttribArray(k); gl.vertexAttribPointer(k, 4, gl.FLOAT, false, 32, k * 16); gl.vertexAttribDivisor(k, 1); } gl.bindVertexArray(null); }
  bake() { const { s } = this, { gl } = s, T = gl.TEXTURE_2D_ARRAY, p = this.leafP, f = gl.createFramebuffer();
    // the twigs
    const raw = s.textures.array(512, 6, gl.RGBA8); for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(T, k, gl.REPEAT); if (s.aniso) gl.texParameterf(T, s.aniso.TEXTURE_MAX_ANISOTROPY_EXT, 2); gl.bindFramebuffer(gl.FRAMEBUFFER, f); s.plain(); gl.viewport(0, 0, 512, 512); gl.useProgram(p.p); for (let k = 0; k < 6; k++) { gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, raw, 0, k); gl.uniform1i(p.u.uLayer, k); gl.drawArrays(gl.TRIANGLES, 0, 3); } gl.bindTexture(T, raw); gl.generateMipmap(T);
    // shrunk, thin leaves fade away, and a crown would lose them with distance. Blit all 5 layers x 7 GPU mips into one strip and read back once instead of 35 stalls
    const rf = gl.createFramebuffer(), rb = gl.createRenderbuffer(); gl.bindRenderbuffer(gl.RENDERBUFFER, rb); gl.renderbufferStorage(gl.RENDERBUFFER, gl.RGBA8, 2560, 768); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, rf); gl.framebufferRenderbuffer(gl.DRAW_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, rb); gl.bindFramebuffer(gl.READ_FRAMEBUFFER, f);
    for (let k = 0; k < 5; k++) for (let l = 0; l < 7; l++) { const n = 512 >> l, ox = k * 512 + (l ? 512 - (n << 1) : 0), oy = l ? 512 : 0; gl.framebufferTextureLayer(gl.READ_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, raw, l, k); gl.blitFramebuffer(0, 0, n, n, ox, oy, ox + n, oy + n, gl.COLOR_BUFFER_BIT, gl.NEAREST); }
    const all = new Uint8Array(2560 * 768 * 4); gl.bindFramebuffer(gl.READ_FRAMEBUFFER, rf); gl.readPixels(0, 0, 2560, 768, gl.RGBA, gl.UNSIGNED_BYTE, all); gl.deleteFramebuffer(rf); gl.deleteRenderbuffer(rb);
    const count = new Uint32Array(256), dBuf = new ArrayBuffer(256 * 256 * 4);
    for (let k = 0; k < 5; k++) {
      let full = 0; for (let y = 0; y < 512; y++) for (let i = (y * 2560 + k * 512) * 4 + 3, e = i + 2048; i < e; i += 4) if (all[i] >= 113) full++;
      full /= 512 * 512;
      for (let l = 1; l < 7; l++) {
        const n = 512 >> l, ox = k * 512 + 512 - (n << 1), bytes = n * n * 4, d = new Uint8Array(dBuf, 0, bytes), row = n * 4; count.fill(0);
        for (let y = 0; y < n; y++) { const s0 = ((512 + y) * 2560 + ox) * 4, d0 = y * row; for (let i = 0; i < row; i++) d[d0 + i] = all[s0 + i]; for (let i = d0 + 3, e = d0 + row; i < e; i += 4) count[d[i]]++; }
        let t = 256, sum = 0; while (t > 1 && sum < full * n * n) sum += count[--t]; const more = clamp(112 / t, 1, 6);
        for (let i = 3; i < bytes; i += 4) d[i] = Math.min(255, d[i] * more);
        gl.texSubImage3D(T, l, 0, 0, k, n, n, 1, gl.RGBA, gl.UNSIGNED_BYTE, d);
      }
    }
    all.buffer.transfer?.(0); dBuf.transfer?.(0);
    if (this.bc3P && s.s3tc) {
      const fmt = s.s3tc.COMPRESSED_RGBA_S3TC_DXT5_EXT, bp = this.bc3P, SW = 128, SH = 192 * 6;
      const cf = gl.createFramebuffer(), cr = gl.createRenderbuffer(); gl.bindRenderbuffer(gl.RENDERBUFFER, cr); gl.renderbufferStorage(gl.RENDERBUFFER, gl.RGBA32UI, SW, SH); gl.bindFramebuffer(gl.FRAMEBUFFER, cf); gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, cr);
      s.plain(); gl.useProgram(bp.p); gl.activeTexture(gl.TEXTURE0 + 27); gl.bindTexture(T, raw); gl.activeTexture(gl.TEXTURE0);
      for (let k = 0; k < 6; k++) {
        const y0 = k * 192; gl.uniform1i(bp.u.uLayer, k);
        for (let l = 0, ox = 0; l < 10; l++) {
          const n = Math.max(1, 512 >> l), bw = Math.max(1, n >> 2), by = l ? y0 + 128 : y0, bx = l ? ox : 0;
          gl.viewport(bx, by, bw, bw); gl.uniform1i(bp.u.uMip, l); gl.uniform2i(bp.u.uOff, bx, by); gl.uniform2i(bp.u.uSize, n, n); gl.drawArrays(gl.TRIANGLES, 0, 3);
          if (l) ox += bw;
        }
      }
      const out = new Uint32Array(SW * SH * 4); gl.readPixels(0, 0, SW, SH, gl.RGBA_INTEGER, gl.UNSIGNED_INT, out);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.deleteFramebuffer(cf); gl.deleteRenderbuffer(cr); gl.deleteTexture(raw);
      const t = gl.createTexture(); gl.bindTexture(T, t); gl.texStorage3D(T, 10, fmt, 512, 512, 6);
      for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.REPEAT], [gl.TEXTURE_WRAP_T, gl.REPEAT]]) gl.texParameteri(T, k, v);
      if (s.aniso) gl.texParameterf(T, s.aniso.TEXTURE_MAX_ANISOTROPY_EXT, 2);
      const u8 = new Uint8Array(out.buffer), tmp = new Uint8Array(64 * 64 * 16);
      for (let k = 0; k < 6; k++) {
        const y0 = k * 192;
        for (let l = 0, ox = 0; l < 10; l++) {
          const n = Math.max(1, 512 >> l), bw = Math.max(1, n >> 2);
          if (l === 0) gl.compressedTexSubImage3D(T, 0, 0, 0, k, n, n, 1, fmt, u8.subarray(y0 * SW * 16, (y0 + 128) * SW * 16));
          else {
            const row = bw * 16;
            for (let y = 0; y < bw; y++) tmp.set(u8.subarray(((y0 + 128 + y) * SW + ox) * 16, ((y0 + 128 + y) * SW + ox) * 16 + row), y * row);
            gl.compressedTexSubImage3D(T, l, 0, 0, k, n, n, 1, fmt, tmp.subarray(0, bw * row));
            ox += bw;
          }
        }
      }
      out.buffer.transfer?.(0); tmp.buffer.transfer?.(0); this.leaf = t;
    } else this.leaf = raw;
    gl.deleteFramebuffer(f); gl.deleteProgram(p.p); this.leafP = null; }
  // takes the pictures of only the forms planted on the current track, at twice the size
  portraits(used) { this.usedForms = used; const key = used.join(','); if (this.bakedKey === key) return; this.bakedKey = key; const { s } = this, { gl } = s, w = 1024, h = 256, T = gl.TEXTURE_2D_ARRAY;
    if (this.sides) { gl.deleteTexture(this.sides); gl.deleteTexture(this.faces); this.sides = this.faces = null; }
    if (!used.length) return;
    const make = (W, H, l, f = gl.RGBA8, layers = used.length) => { const t = gl.createTexture(); gl.bindTexture(T, t); gl.texStorage3D(T, l, f, W, H, layers); for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(T, k, v); return t; }, rb = (f, W = w * 2, H = h * 2) => { const r = gl.createRenderbuffer(); gl.bindRenderbuffer(gl.RENDERBUFFER, r); gl.renderbufferStorage(gl.RENDERBUFFER, f, W, H); return r; };
    const pack = !!(this.bc3P && s.s3tc), fmt = pack ? s.s3tc.COMPRESSED_RGBA_S3TC_DXT5_EXT : gl.RGBA8;
    // faces only carry smooth crown normals + AO (and poster look samples them at mip 1+); half size saves 75%
    this.sides = make(w, h, 6, fmt); this.faces = make(w >> 1, h >> 1, 5);
    const scratch = pack ? make(w, h, 6, gl.RGBA8, 1) : null;
    const p = this.takeP, big = gl.createFramebuffer(), mid = gl.createFramebuffer(), small = gl.createFramebuffer(), parts = [rb(gl.RGBA8), rb(gl.RGBA8), rb(gl.DEPTH_COMPONENT16), rb(gl.RGBA8, w, h)];
    gl.bindFramebuffer(gl.FRAMEBUFFER, big); parts.slice(0, 3).forEach((r, i) => gl.framebufferRenderbuffer(gl.FRAMEBUFFER, i < 2 ? gl.COLOR_ATTACHMENT0 + i : gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, r));
    gl.bindFramebuffer(gl.FRAMEBUFFER, mid); gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, parts[3]);
    let cf = null, cr = null; const SW = 256, SH = used.length * 96;
    if (pack) { cr = rb(gl.RGBA32UI, SW, SH); cf = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, cf); gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, cr); }
    s.plain();
    used.forEach((idx, k) => { const f = this.forms[idx]; f.layer = k; gl.bindVertexArray(this.vao); gl.activeTexture(gl.TEXTURE0 + 28); gl.bindTexture(T, this.leaf); gl.activeTexture(gl.TEXTURE0); gl.bindFramebuffer(gl.FRAMEBUFFER, big); gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]); gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.depthMask(true); gl.clearDepth(1); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT); gl.disable(gl.CULL_FACE); gl.useProgram(p.p); gl.uniform3fv(p.u.uGreen, GREEN[f.kind]); gl.uniform3fv(p.u.uBark, BARK[f.kind]);
      for (let i = 0; i < SIDES; i++) { const a = i / SIDES * 2 * Math.PI; gl.viewport(i * w * 2 / SIDES, 0, w * 2 / SIDES, h * 2); gl.uniform4f(p.u.uSide, Math.cos(a), Math.sin(a), f.W, f.reach); gl.uniform4f(p.u.uTwigs, f.left, f.size, s.style ? 1 : 0.6, 0); gl.drawElements(gl.TRIANGLES, f.count, gl.UNSIGNED_SHORT, f.first * 2); }
      gl.disable(gl.DEPTH_TEST); gl.bindFramebuffer(gl.READ_FRAMEBUFFER, big); gl.readBuffer(gl.COLOR_ATTACHMENT0); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, small); gl.framebufferTextureLayer(gl.DRAW_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, pack ? scratch : this.sides, 0, pack ? 0 : k); gl.blitFramebuffer(0, 0, w * 2, h * 2, 0, 0, w, h, gl.COLOR_BUFFER_BIT, gl.LINEAR);
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, big); gl.readBuffer(gl.COLOR_ATTACHMENT1); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, mid); gl.blitFramebuffer(0, 0, w * 2, h * 2, 0, 0, w, h, gl.COLOR_BUFFER_BIT, gl.LINEAR);
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, mid); gl.readBuffer(gl.COLOR_ATTACHMENT0); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, small); gl.framebufferTextureLayer(gl.DRAW_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, this.faces, 0, k); gl.blitFramebuffer(0, 0, w, h, 0, 0, w >> 1, h >> 1, gl.COLOR_BUFFER_BIT, gl.LINEAR);
      if (pack) {
        gl.bindTexture(T, scratch); gl.generateMipmap(T);
        const bp = this.bc3P, y0 = k * 96; s.plain(); gl.bindFramebuffer(gl.FRAMEBUFFER, cf); gl.useProgram(bp.p); gl.activeTexture(gl.TEXTURE0 + 27); gl.bindTexture(T, scratch); gl.activeTexture(gl.TEXTURE0); gl.uniform1i(bp.u.uLayer, 0);
        for (let l = 0, ox = 0; l < 6; l++) { const mw = w >> l, mh = h >> l, bw = mw >> 2, bh = mh >> 2, bx = l ? ox : 0, by = l ? y0 + 64 : y0; gl.viewport(bx, by, bw, bh); gl.uniform1i(bp.u.uMip, l); gl.uniform2i(bp.u.uOff, bx, by); gl.uniform2i(bp.u.uSize, mw, mh); gl.drawArrays(gl.TRIANGLES, 0, 3); if (l) ox += bw; }
      }
    });
    if (pack) {
      const out = new Uint32Array(SW * SH * 4); gl.bindFramebuffer(gl.FRAMEBUFFER, cf); gl.readPixels(0, 0, SW, SH, gl.RGBA_INTEGER, gl.UNSIGNED_INT, out);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.deleteFramebuffer(cf); gl.deleteRenderbuffer(cr); gl.deleteTexture(scratch);
      gl.bindTexture(T, this.sides);
      const u8 = new Uint8Array(out.buffer), tmp = new Uint8Array(128 * 32 * 16);
      for (let k = 0; k < used.length; k++) {
        const y0 = k * 96;
        for (let l = 0, ox = 0; l < 6; l++) {
          const mw = w >> l, mh = h >> l, bw = mw >> 2, bh = mh >> 2;
          if (l === 0) gl.compressedTexSubImage3D(T, 0, 0, 0, k, mw, mh, 1, fmt, u8.subarray(y0 * SW * 16, (y0 + 64) * SW * 16));
          else {
            const row = bw * 16;
            for (let y = 0; y < bh; y++) tmp.set(u8.subarray(((y0 + 64 + y) * SW + ox) * 16, ((y0 + 64 + y) * SW + ox) * 16 + row), y * row);
            gl.compressedTexSubImage3D(T, l, 0, 0, k, mw, mh, 1, fmt, tmp.subarray(0, bh * row));
            ox += bw;
          }
        }
      }
      out.buffer.transfer?.(0); tmp.buffer.transfer?.(0);
    } else { gl.bindTexture(T, this.sides); gl.generateMipmap(T); }
    gl.bindTexture(T, this.faces); gl.generateMipmap(T); gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.bindVertexArray(null); for (const r of parts) gl.deleteRenderbuffer(r); for (const x of [big, mid, small]) gl.deleteFramebuffer(x);
    if (this.squares) for (let i = 0; i < this.squares.length; i++) { const sq = this.squares[i], sf = sq.f, sform = sq.form; for (let ti = 0, to = 0; ti < sq.n; ti++, to += 12) { const f = this.forms[sform[ti]]; sf[to + 10] = sf[to + 5] * f.rw; sf[to + 11] = f.layer + sf[to + 6] * 0.99; } } }
  idle() { const { gl } = this.s; if (!this.sides) return; gl.deleteTexture(this.sides); gl.deleteTexture(this.faces); this.sides = this.faces = this.bakedKey = null; }
  ensure() { if (!this.sides && this.usedForms?.length) this.portraits(this.usedForms); }
  // where trees stand: read from the panels. pictures: for every element what its picture shows (see PICTURES), or null
  plant(T, X, I, pictures) { const { E } = T, r = dice(E.length), out = [], ground = (x, z) => this.s.surround.ground(x, z), roads = new Map(), CELL = 16, key = (x, z) => Math.floor(x / CELL) * 65536 + Math.floor(z / CELL); for (const e of T.course.edges) { const k = key((e[0] + e[3]) / 2, (e[2] + e[5]) / 2); if (!roads.has(k)) roads.set(k, []); roads.get(k).push(e); }
    // metres to the edge of the road, less than 0 on the road itself (as far as 16 m or so away)
    const road = (x, z) => { let best = 99; for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const e of roads.get(key(x + i * CELL, z + j * CELL)) ?? []) { const dx = e[3] - e[0], dz = e[5] - e[2], l = dx * dx + dz * dz || 1, f = clamp(((x - e[0]) * dx + (z - e[2]) * dz) / l), px = x - e[0] - dx * f, pz = z - e[2] - dz * f, d = Math.hypot(px, pz); if (d < Math.abs(best)) best = px * dz - pz * dx > 0 ? d : -d; } return best; };
    const pick = kinds => { let q = r(); for (const [k, share] of kinds) if ((q -= share) <= 0) return k; return kinds[0][0]; }, tree = (kind, x, y, z, h, w, sure = false) => { /* sure: it stands right there in the original as well, be it on asphalt behind a wall */ const free = road(x, z); if (free < 2.5 && !sure) return; const n = Math.ceil(w / (1.2 * h * HALF[kind])); if (n > 1 && w > 1.35 * h * HALF[kind]) { const a = r() * 6.283, own = h * HALF[kind]; for (let i = 0; i < n + 1; i++) { const q = a + i / n * 6.283, R = i ? w - own : 0, f = i ? r.in(0.72, 0.95) : 1; tree(kind, x + Math.cos(q) * R, y, z + Math.sin(q) * R, h * f, own * f, sure && !i); } return; } /* (wider than it can be: a group of them) */ const form = kind * FORMS + Math.floor(r() * FORMS); out.push({ form, at: [x, y, z, r() * 6.283], is: [h, Math.min(w, free < 90 ? Math.max(sure ? 0.6 * w : 1.2, Math.abs(free) - 0.5) : w), r() ** 1.6, r() * 40] }); }, WIDE = [0.42, 0.25, 0.23, 0.31, 0.11, 0.6];
    const ones = new Map(), parts = []; this.hidden = new Set(); this.inside = new Set(); this.hearts = new Set();
    // the largest trees are crosses of half pictures around a tile that is full of leaves: that tile, the heart, says that all of it is one tree
    const three = i => [0, 1, 2].map(j => { const v = I[i + j] * 8; return [X[v], X[v + 1], X[v + 2], X[v + 4], X[v + 5]]; }), box = T3 => { const lo = [0, 1, 2].map(j => Math.min(...T3.map(v => v[j]))), hi = [0, 1, 2].map(j => Math.max(...T3.map(v => v[j]))); return { x: (lo[0] + hi[0]) / 2, z: (lo[2] + hi[2]) / 2, lo: lo[1], hi: hi[1], w: Math.hypot(hi[0] - lo[0], hi[2] - lo[2]) / 2 }; }, hearts = [], near = (b, more) => hearts.find(o => Math.hypot(o.x - b.x, o.z - b.z) < 0.8 + more * (o.own + b.w) && b.hi > o.lo - 1 && b.lo < o.hi + 1);
    E.forEach((e, k) => { if (pictures[k] || T.classOf[k] !== 6 || (e.pcw >>> 24 & 7) !== 0) return; for (let i = e.first; i < e.first + e.count; i += 3) { const b = box(three(i)); if (b.hi - b.lo < 1.5 || b.w < 0.6) continue; const o = near(b, 0); if (o) o.of.add(k); else hearts.push({ ...b, own: b.w, of: new Set([k]), kinds: null }); } });
    const heart = (T3, kinds) => { const b = box(T3), o = near(b, 1.05); if (!o) return false; o.kinds ??= kinds; o.low = Math.min(o.low ?? o.lo, b.lo); o.top = Math.max(o.top ?? o.hi, b.hi); o.w = Math.max(o.w, ...T3.map(v => Math.hypot(v[0] - o.x, v[2] - o.z))); return true; };
    E.forEach((e, k) => { const P = pictures[k]; if (!P) return; const [how, kinds, every] = P; if (how !== 'wall') this.hidden.add(k); else this.inside.add(k);
      for (let i = e.first; i < e.first + e.count; i += 3) { const T3 = three(i); if (hearts.length && (how === 'one' || how === 'parts') && heart(T3, kinds)) continue; if (how === 'parts') { parts.push({ kinds, T3 }); continue; }
        // of the two triangles of a panel the one that stands on its longer side
        T3.sort((a, b) => a[1] - b[1]); const [a, b, c] = T3, foot = (a[1] + b[1]) / 2, h = c[1] - foot, len = Math.hypot(b[0] - a[0], b[2] - a[2]); if (h < 1.5 || len < 0.8 || Math.abs(a[1] - b[1]) > 0.45 * h + 0.12 * len) continue;
        if (how === 'one') { const x = (a[0] + b[0]) / 2, z = (a[2] + b[2]) / 2, q = Math.round(x / 2) * 65536 + Math.round(z / 2); let o = null; for (const i of [0, 1, -1]) for (const j of [0, 1, -1]) o ??= ones.get(q + i * 65536 + j); if (o) { o.h = Math.max(o.h, h); o.w = Math.max(o.w, len / 2); } else ones.set(q, { kinds, x, z, y: Math.min(a[1], b[1]), h, w: len / 2 }); continue; }
        const step = Math.max(2.6, Math.min(11, h * every)), n = Math.max(1, Math.round(len / step)); for (let j = 0; j < n; j++) { const f = (j + 0.5 + r.in(-0.38, 0.38)) / n, off = r.in(-0.3, 0.3) * step, x = a[0] + (b[0] - a[0]) * f - (b[2] - a[2]) / len * off, z = a[2] + (b[2] - a[2]) * f + (b[0] - a[0]) / len * off, y = a[1] + (b[1] - a[1]) * f, kind = pick(kinds), tall = h * (kind === BUSH ? r.in(0.35, 0.55) : r.in(0.8, 1.14)); tree(kind, x, y - 0.2, z, tall, tall * WIDE[kind] * r.in(0.85, 1.25)); if (kind !== BUSH && how === 'wall' && r() < 0.5) { const q = r.in(1.2, 2.6); tree(BUSH, x + r.in(-2, 2), y - 0.1, z + r.in(-2, 2), q, q * 0.7); } } } });
    for (const o of hearts) if (o.kinds) { for (const k of o.of) this.hearts.add(k); tree(pick(o.kinds), o.x, o.low - 0.1, o.z, (o.top - o.low) * 1.02, o.w, true); }
    for (const o of ones.values()) tree(pick(o.kinds), o.x, o.y - 0.1, o.z, o.h * 1.04, o.w, true);
    // trees made of several panels: those with the bark (left part of the picture) say where they stand
    { const stems = []; for (const { kinds, T3 } of parts) { const u = T3.map(v => v[3] - Math.floor(Math.min(...T3.map(q => q[3])))); if (Math.max(...u) > 0.3) continue; const y = Math.min(...T3.map(v => v[1])), x = T3.reduce((s, v) => s + v[0], 0) / 3, z = T3.reduce((s, v) => s + v[2], 0) / 3, o = stems.find(o => Math.hypot(o.x - x, o.z - z) < 1.6); if (o) { if (y < o.y) { o.y = y; o.x = x; o.z = z; } } else stems.push({ kinds, x, y, z, h: 0, w: [] }); }
      for (const { T3 } of parts) for (const v of T3) { let best = null, d = 11; for (const o of stems) { const q = Math.hypot(o.x - v[0], o.z - v[2]); if (q < d) { d = q; best = o; } } if (best) { best.h = Math.max(best.h, v[1] - best.y); best.w.push(d); } } for (const o of stems) if (o.h > 2) { o.w.sort((a, b) => a - b); tree(o.kinds[0][0], o.x, o.y - 0.1, o.z, o.h, clamp(o.w[Math.floor(o.w.length * 0.9)] ?? 2, o.h * 0.22, o.h * 0.55), true); } }
    // in squares, and coarse 192 m blocks of squares, for fast hierarchical culling (stride 12 floats/tree)
    const SQ = 48, BK = 192, squares = new Map(), blocks = new Map();
    for (const t of out) { const k = Math.floor(t.at[0] / SQ) + ',' + Math.floor(t.at[2] / SQ); if (!squares.has(k)) squares.set(k, []); squares.get(k).push(t); }
    let maxSqR = 0;
    this.squares = [...squares.values()].map(list => {
      let x0 = 1e9, y0 = 1e9, z0 = 1e9, x1 = -1e9, y1 = -1e9, z1 = -1e9;
      const n = list.length, f = new Float32Array(n * 12), form = new Uint8Array(n), side = new Int32Array(n), away = new Uint8Array(n);
      for (let i = 0; i < n; i++) {
        const t = list[i], o = i * 12, x = t.at[0], y = t.at[1], z = t.at[2], h = t.is[0], w = t.is[1];
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y + h > y1) y1 = y + h; if (z < z0) z0 = z; if (z > z1) z1 = z;
        f[o] = x; f[o + 1] = y; f[o + 2] = z; f[o + 3] = t.at[3];
        f[o + 4] = h; f[o + 5] = w; f[o + 6] = t.is[2]; f[o + 7] = t.is[3];
        f[o + 8] = y + h * 0.5; f[o + 9] = h * 0.5 + w;
        form[i] = t.form;
      }
      const r = Math.hypot(x1 - x0, y1 - y0, z1 - z0) * 0.5 + 5;
      if (r > maxSqR) maxSqR = r;
      const sq = { n, f, form, side, away, mx: (x0 + x1) * 0.5, my: (y0 + y1) * 0.5, mz: (z0 + z1) * 0.5, r, d: 0, full0: false, x0, y0, z0, x1, y1, z1 };
      const bk = Math.floor(sq.mx / BK) + ',' + Math.floor(sq.mz / BK);
      if (!blocks.has(bk)) blocks.set(bk, []);
      blocks.get(bk).push(sq);
      return sq;
    });
    this._maxSqR = maxSqR;
    this.blocks = [...blocks.values()].map(list => {
      let x0 = 1e9, y0 = 1e9, z0 = 1e9, x1 = -1e9, y1 = -1e9, z1 = -1e9;
      for (const q of list) { if (q.x0 < x0) x0 = q.x0; if (q.x1 > x1) x1 = q.x1; if (q.y0 < y0) y0 = q.y0; if (q.y1 > y1) y1 = q.y1; if (q.z0 < z0) z0 = q.z0; if (q.z1 > z1) z1 = q.z1; }
      const mx = (x0 + x1) * 0.5, my = (y0 + y1) * 0.5, mz = (z0 + z1) * 0.5;
      let r = 0; for (const q of list) { const qr = Math.hypot(q.mx - mx, q.my - my, q.mz - mz) + q.r; if (qr > r) r = qr; }
      return { mx, my, mz, r, list };
    });
    this._vKey = null; this.trees = out; this.treeCount = out.length; this.portraits([...new Set(out.map(t => t.form))].sort((a, b) => a - b)); }
  // draws the trees that `inside` accepts. share, size: fewer but larger twigs, for shadows. far: metres. how: 0 twigs close by and pictures from afar, 1 twigs only, 2 pictures only. toward: where the panels look, else at the viewer
  draw(p, eye, inside, { share = 1, size = 1, far = 1e9, how = 0, toward = null, light = null } = {}) {
    const { gl } = this.s, nTrees = this.treeCount; if (!nTrees) return;
    if (!this.sides) this.ensure();
    const G = this.groups, near = this._near, active = this.active, ex = eye[0], ey = eye[1], ez = eye[2], mode = inside.k;
    let F = this.farData; if (!F || F.length < nTrees * 8) F = this.farData = new Float32Array(nTrees * 8);
    active.length = 0; let all = 0, away = 0;
    const ox = inside.ox, oy = inside.oy, oz = inside.oz, rx = inside.rx, ry = inside.ry, rz = inside.rz, ux = inside.ux, uy = inside.uy, uz = inside.uz, fx = inside.fx, fy = inside.fy, fz = inside.fz, tx = inside.tx, ty = inside.ty, sx = inside.sx, sy = inside.sy, fd = inside.d;
    const sa = inside.a, sb = inside.b, sr = inside.r, sdr = inside.dr, sx0 = inside.x0, sx1 = inside.x1, sx2 = inside.x2, sy0 = inside.y0, sy1 = inside.y1, sy2 = inside.y2, sz0 = inside.z0, sz1 = inside.z1, sz2 = inside.z2;
    const blocks = this.blocks;
    // reuse sorted view-frustum square list between depthOnly and main pass (exact same frame) or while camera barely moves
    let reuse = false;
    if (mode === 1) {
      const k = this._vKey;
      if (k && (ex - k[0]) * (ex - k[0]) + (ey - k[1]) * (ey - k[1]) + (ez - k[2]) * (ez - k[2]) < 1e-4 &&
          Math.abs(fx - k[3]) + Math.abs(fy - k[4]) + Math.abs(fz - k[5]) < 1e-4 &&
          Math.abs(rx - k[6]) + Math.abs(ry - k[7]) + Math.abs(rz - k[8]) < 1e-4 &&
          k[9] === fd && k[10] === tx && k[11] === ty) reuse = true;
      else {
        const nk = k ?? (this._vKey = new Float64Array(12));
        nk[0] = ex; nk[1] = ey; nk[2] = ez; nk[3] = fx; nk[4] = fy; nk[5] = fz; nk[6] = rx; nk[7] = ry; nk[8] = rz; nk[9] = fd; nk[10] = tx; nk[11] = ty;
      }
    } else this._vKey = null;
    if (!reuse) {
      near.length = 0;
      const cullFar = mode === 1 ? 1e9 : far;
      for (let bi = 0, bl = blocks.length; bi < bl; bi++) {
        const bk = blocks[bi], bmx = bk.mx, bmy = bk.my, bmz = bk.mz, br = bk.r;
        const bdx = bmx - ex, bdy = bmy - ey, bdz = bmz - ez;
        if (cullFar < 1e8 && bdx * bdx + bdy * bdy + bdz * bdz > (cullFar + br) * (cullFar + br)) continue;
        let bFull = false;
        if (mode === 1) {
          const px = bmx - ox, py = bmy - oy, pz = bmz - oz, a = fx * px + fy * py + fz * pz;
          if (a < -br || a > fd + br) continue;
          const vx = rx * px + ry * py + rz * pz, avx = vx < 0 ? -vx : vx, rxs = br * sx;
          if (avx - a * tx > rxs) continue;
          const vy = ux * px + uy * py + uz * pz, avy = vy < 0 ? -vy : vy, rys = br * sy;
          if (avy - a * ty > rys) continue;
          if (a >= br && a <= fd - br && avx - a * tx <= -rxs && avy - a * ty <= -rys) bFull = true;
        } else if (mode === 2) {
          const da = bmx * sx0 + bmy * sx1 + bmz * sx2 - sa, ada = da < 0 ? -da : da;
          if (ada >= sr + br) continue;
          const db = bmx * sy0 + bmy * sy1 + bmz * sy2 - sb, adb = db < 0 ? -db : db;
          if (adb >= sr + br) continue;
          const dz = bmx * sz0 + bmy * sz1 + bmz * sz2;
          if (dz <= sdr - br) continue;
          if (ada <= sr - br && adb <= sr - br && dz >= sdr + br) bFull = true;
        } else if (!inside(bmx, bmy, bmz, br)) continue;
        const list = bk.list;
        for (let i = 0, L = list.length; i < L; i++) {
          const q = list[i], mx = q.mx, my = q.my, mz = q.mz, qr = q.r;
          const d = Math.sqrt((mx - ex) * (mx - ex) + (my - ey) * (my - ey) + (mz - ez) * (mz - ez));
          if (d - qr > cullFar) continue;
          let full0 = bFull;
          if (!bFull) {
            if (mode === 1) {
              const px = mx - ox, py = my - oy, pz = mz - oz, a = fx * px + fy * py + fz * pz;
              if (a < -qr || a > fd + qr) continue;
              const vx = rx * px + ry * py + rz * pz, avx = vx < 0 ? -vx : vx, rxs = qr * sx;
              if (avx - a * tx > rxs) continue;
              const vy = ux * px + uy * py + uz * pz, avy = vy < 0 ? -vy : vy, rys = qr * sy;
              if (avy - a * ty > rys) continue;
              if (a >= qr && a <= fd - qr && avx - a * tx <= -rxs && avy - a * ty <= -rys) full0 = true;
            } else if (mode === 2) {
              const da = mx * sx0 + my * sx1 + mz * sx2 - sa, ada = da < 0 ? -da : da;
              if (ada >= sr + qr) continue;
              const db = mx * sy0 + my * sy1 + mz * sy2 - sb, adb = db < 0 ? -db : db;
              if (adb >= sr + qr) continue;
              const dz = mx * sz0 + my * sz1 + mz * sz2;
              if (dz <= sdr - qr) continue;
              if (ada <= sr - qr && adb <= sr - qr && dz >= sdr + qr) full0 = true;
            } else if (!inside(mx, my, mz, qr)) continue;
          }
          q.d = d; q.full0 = full0; near.push(q);
        }
      }
      // in-place insertion sort of near by d ascending (zero comparator allocation)
      for (let i = 1, L = near.length; i < L; i++) { const cur = near[i], cd = cur.d; let j = i - 1; while (j >= 0 && near[j].d > cd) { near[j + 1] = near[j]; j--; } near[j + 1] = cur; }
    }
    const far2 = far * far, maxSqR = this._maxSqR ?? 1e9, style = this.s.style, under0 = this.under[0], swap0 = SWAP[0], swap1 = SWAP[1], forms = this.forms, K_SIDE = 2 * Math.PI / SIDES, invK = 1 / K_SIDE;
    if (how === 2) {
      for (let si = 0, sl = near.length; si < sl; si++) {
        const sq = near[si]; if (sq.d - maxSqR > far) break; if (sq.d - sq.r > far) continue;
        const sf = sq.f, tl = sq.n, full = sq.full0 && sq.d + sq.r <= far;
        if (full) {
          for (let ti = 0, to = 0; ti < tl; ti++, to += 12) {
            const o = away++ * 8;
            F[o] = sf[to]; F[o + 1] = sf[to + 1]; F[o + 2] = sf[to + 2]; F[o + 3] = sf[to + 3];
            F[o + 4] = sf[to + 4]; F[o + 5] = sf[to + 10]; F[o + 6] = sf[to + 11]; F[o + 7] = sf[to + 7];
          }
        } else {
          for (let ti = 0, to = 0; ti < tl; ti++, to += 12) {
            const x = sf[to], y = sf[to + 1], z = sf[to + 2];
            if (far < 1e8) { const dx = x - ex, dy = y - ey, dz = z - ez; if (dx * dx + dy * dy + dz * dz > far2) continue; }
            const cy = sf[to + 8], rad = sf[to + 9];
            if (mode === 2) { const da = x * sx0 + cy * sx1 + z * sx2 - sa; if ((da < 0 ? -da : da) >= sr + rad) continue; const db = x * sy0 + cy * sy1 + z * sy2 - sb; if ((db < 0 ? -db : db) >= sr + rad) continue; if (x * sz0 + cy * sz1 + z * sz2 <= sdr - rad) continue; }
            else if (mode === 1) { const px = x - ox, py = cy - oy, pz = z - oz, a = fx * px + fy * py + fz * pz; if (a < -rad || a > fd + rad) continue; const vx = rx * px + ry * py + rz * pz; if ((vx < 0 ? -vx : vx) - a * tx > rad * sx) continue; const vy = ux * px + uy * py + uz * pz; if ((vy < 0 ? -vy : vy) - a * ty > rad * sy) continue; }
            else if (!inside(x, cy, z, rad)) continue;
            const o = away++ * 8;
            F[o] = x; F[o + 1] = y; F[o + 2] = z; F[o + 3] = sf[to + 3];
            F[o + 4] = sf[to + 4]; F[o + 5] = sf[to + 10]; F[o + 6] = sf[to + 11]; F[o + 7] = sf[to + 7];
          }
        }
      }
    } else {
      for (let si = 0, sl = near.length; si < sl; si++) {
        const sq = near[si]; if (sq.d - maxSqR > far) break; if (sq.d - sq.r > far) continue;
        const sf = sq.f, sform = sq.form, sside = sq.side, saway = sq.away, tl = sq.n, full = sq.full0 && sq.d + sq.r <= far;
        // fast path: whole square beyond swap1 (100% billboards, no sqrt / twigs / groups)
        if (how === 0 && sq.d - sq.r > swap1) {
          if (full) {
            for (let ti = 0, to = 0; ti < tl; ti++, to += 12) {
              const x = sf[to], z = sf[to + 2], a = Math.atan2(ez - z, ex - x);
              if (!saway[ti]) { sside[ti] = Math.round((sf[to + 3] + a) * invK); saway[ti] = 1; }
              const rot = sf[to + 3] = sside[ti] * K_SIDE - a, o = away++ * 8;
              F[o] = x; F[o + 1] = sf[to + 1]; F[o + 2] = z; F[o + 3] = rot;
              F[o + 4] = sf[to + 4]; F[o + 5] = sf[to + 10]; F[o + 6] = sf[to + 11]; F[o + 7] = sf[to + 7];
            }
          } else {
            for (let ti = 0, to = 0; ti < tl; ti++, to += 12) {
              const x = sf[to], y = sf[to + 1], z = sf[to + 2];
              if (far < 1e8) { const dx = x - ex, dy = y - ey, dz = z - ez; if (dx * dx + dy * dy + dz * dz > far2) continue; }
              const cy = sf[to + 8], rad = sf[to + 9];
              if (mode === 1) { const px = x - ox, py = cy - oy, pz = z - oz, a = fx * px + fy * py + fz * pz; if (a < -rad || a > fd + rad) continue; const vx = rx * px + ry * py + rz * pz; if ((vx < 0 ? -vx : vx) - a * tx > rad * sx) continue; const vy = ux * px + uy * py + uz * pz; if ((vy < 0 ? -vy : vy) - a * ty > rad * sy) continue; }
              else if (mode === 2) { const da = x * sx0 + cy * sx1 + z * sx2 - sa; if ((da < 0 ? -da : da) >= sr + rad) continue; const db = x * sy0 + cy * sy1 + z * sy2 - sb; if ((db < 0 ? -db : db) >= sr + rad) continue; if (x * sz0 + cy * sz1 + z * sz2 <= sdr - rad) continue; }
              else if (!inside(x, cy, z, rad)) continue;
              const a = Math.atan2(ez - z, ex - x);
              if (!saway[ti]) { sside[ti] = Math.round((sf[to + 3] + a) * invK); saway[ti] = 1; }
              const rot = sf[to + 3] = sside[ti] * K_SIDE - a, o = away++ * 8;
              F[o] = x; F[o + 1] = y; F[o + 2] = z; F[o + 3] = rot;
              F[o + 4] = sf[to + 4]; F[o + 5] = sf[to + 10]; F[o + 6] = sf[to + 11]; F[o + 7] = sf[to + 7];
            }
          }
          continue;
        }
        for (let ti = 0, to = 0; ti < tl; ti++, to += 12) {
          const x = sf[to], y = sf[to + 1], z = sf[to + 2];
          const dx = x - ex, dy = y - ey, dz = z - ez, d2 = dx * dx + dy * dy + dz * dz;
          if (!full) {
            if (d2 > far2) continue;
            const cy = sf[to + 8], rad = sf[to + 9];
            if (mode === 1) { const px = x - ox, py = cy - oy, pz = z - oz, a = fx * px + fy * py + fz * pz; if (a < -rad || a > fd + rad) continue; const vx = rx * px + ry * py + rz * pz; if ((vx < 0 ? -vx : vx) - a * tx > rad * sx) continue; const vy = ux * px + uy * py + uz * pz; if ((vy < 0 ? -vy : vy) - a * ty > rad * sy) continue; }
            else if (mode === 2) { const da = x * sx0 + cy * sx1 + z * sx2 - sa; if ((da < 0 ? -da : da) >= sr + rad) continue; const db = x * sy0 + cy * sy1 + z * sy2 - sb; if ((db < 0 ? -db : db) >= sr + rad) continue; if (x * sz0 + cy * sz1 + z * sz2 <= sdr - rad) continue; }
            else if (!inside(x, cy, z, rad)) continue;
          }
          const d = Math.sqrt(d2);
          let rot = sf[to + 3];
          if (how === 0) {
            const isAway = d > swap1 ? 1 : 0;
            if (isAway) { const a = Math.atan2(ez - z, ex - x); if (!saway[ti]) sside[ti] = Math.round((rot + a) * invK); rot = sf[to + 3] = sside[ti] * K_SIDE - a; }
            saway[ti] = isAway;
          } // (turned so that the viewer looks at one of the sides that were taken)
          const fi = sform[ti], f = forms[fi], h = sf[to + 4], w = sf[to + 5];
          if (how === 0 && d > under0) {
            const o = away++ * 8;
            let qq = 1;
            if (!style && d <= swap0) { const r = d > NEAR ? d / NEAR : 1; qq = clamp((r ** 0.55 - 1) * f.invSize1); }
            F[o] = x; F[o + 1] = y; F[o + 2] = z; F[o + 3] = rot; F[o + 4] = h * (f.s0 + (1 - f.s0) * qq); F[o + 5] = sf[to + 10] * (f.s1 + (1 - f.s1) * qq); F[o + 6] = sf[to + 11]; F[o + 7] = sf[to + 7];
            if (d > swap1) continue;
          }
          let ratio = 1;
          if (d > NEAR) { const q = NEAR / d; ratio = q * Math.sqrt(Math.sqrt(q)); }
          const n = Math.min(f.twigs, Math.ceil(Math.max(LEAST, f.twigs * share * ratio) * 1.06)), level = Math.min(9, Math.floor(Math.log2(f.twigs / n) * 2 + 0.001)), g = G[fi * 10 + level];
          if (!g.n) { g.most = n; active.push(g); } else if (n > g.most) g.most = n;
          const o = g.n++ * 8; if (o + 8 > g.a.length) { const na = new Float32Array(g.a.length * 2); na.set(g.a); g.a = na; }
          const a = g.a; a[o] = x; a[o + 1] = y; a[o + 2] = z; a[o + 3] = rot; a[o + 4] = h; a[o + 5] = w; a[o + 6] = sf[to + 6]; a[o + 7] = sf[to + 7]; all++;
        }
      }
    }
    this.count = all; this.away = away; gl.disable(gl.CULL_FACE);
    if (all) {
      if (this.room < all) { this.room = Math.ceil(all * 1.5); this.data = new Float32Array(this.room * 8); }
      for (let i = 1, L = active.length; i < L; i++) { const cur = active[i], cl = cur.level; let j = i - 1; while (j >= 0 && active[j].level > cl) { active[j + 1] = active[j]; j--; } active[j + 1] = cur; }
      const data = this.data;
      let at = 0; for (let i = 0, L = active.length; i < L; i++) { const g = active[i], ga = g.a, gn = g.n * 8; g.at = at; for (let k = 0, d0 = at * 8; k < gn; k++) data[d0 + k] = ga[k]; at += g.n; }
      gl.bindVertexArray(this.vao); gl.bindBuffer(gl.ARRAY_BUFFER, this.places); gl.bufferData(gl.ARRAY_BUFFER, data, gl.STREAM_DRAW, 0, all * 8);
      gl.useProgram(p.p); if (light) gl.uniformMatrix4fv(p.u.uLight, false, light); gl.uniform2f(p.u.uSwap, how === 0 ? swap0 : 1e8, how === 0 ? swap1 : 2e8); gl.activeTexture(gl.TEXTURE0 + 28); gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.leaf); if (p.u.uFaces) { gl.activeTexture(gl.TEXTURE0 + 29); gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.faces); } gl.activeTexture(gl.TEXTURE0);
      for (let i = 0, L = active.length; i < L; i++) { const g = active[i], f = g.form; if (p.u.uForm) gl.uniform2f(p.u.uForm, f.layer, f.rw); if (p.u.uGreen) { gl.uniform3fv(p.u.uGreen, GREEN[f.kind]); gl.uniform3fv(p.u.uBark, BARK[f.kind]); } gl.uniform4f(p.u.uTwigs, f.twigs, LEAST, share, size); gl.uniform1f(p.u.uHalf, f.W); gl.vertexAttribPointer(5, 4, gl.FLOAT, false, 32, g.at * 32); gl.vertexAttribPointer(6, 4, gl.FLOAT, false, 32, g.at * 32 + 16); gl.drawElementsInstanced(gl.TRIANGLES, f.wood + g.most * 6, gl.UNSIGNED_SHORT, f.first * 2, g.n); g.n = 0; this.s.stats.draws++; }
    }
    if (away) {
      const q = p.far;
      gl.bindVertexArray(this.farVao); gl.bindBuffer(gl.ARRAY_BUFFER, this.farAt); gl.bufferData(gl.ARRAY_BUFFER, F, gl.STREAM_DRAW, 0, away * 8);
      gl.useProgram(q.p); if (q.u.uSwap) gl.uniform2f(q.u.uSwap, under0, this.under[1]); if (light) gl.uniformMatrix4fv(q.u.uLight, false, light); if (toward) { const l = Math.hypot(toward[0], toward[2]) || 1; gl.uniform4f(q.u.uToward, toward[0] / l, toward[2] / l, 0, 1); } gl.activeTexture(gl.TEXTURE0 + 29); gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.faces); gl.activeTexture(gl.TEXTURE0 + 28); gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.sides); gl.activeTexture(gl.TEXTURE0); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 8, away); this.s.stats.draws++;
    }
    gl.bindVertexArray(null);
  }
}
