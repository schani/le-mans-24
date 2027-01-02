// People beside the track. The game has walls with pictures of rows of people; here every one of them stands or sits for himself, in his own clothes, and does something: waits, takes pictures, claps, and throws up his arms when the cars come.
// They are modelled as round bodies by formula. Pictures of them are taken once, from 8 sides in 16 poses, with the direction of every spot and what it is (skin, shirt, trousers), so that each can be lit and dressed anew.
import { PLACE, SKYMAP, HAZE, SHADOW, LIGHT, MIRRORS, HEAD, SCREEN } from './glsl.js'; import { F, AROUND } from './shaders.js'; import { PAIRS } from './garage.js'; import { roadGrid } from './things.js';
const NEAR = 80, LEAST = 0.28, share = d => Math.max(LEAST, Math.min(1, (NEAR / Math.max(d, 1)) ** 1.25)); // metres up to which all of them are drawn; share of them at a distance
const SQ = 24, WORDS = 8, SIDES = 8, POSES = 16, BUILDS = 4, CW = 64, CH = 128; // side of the squares; numbers for each person; pictures: from so many sides, in so many poses, of so many people; size of one
// pictures of the game with people. rows: parts of the picture (top to bottom) that show one row each; wall: the picture has no holes, what is behind the people becomes concrete; seats: from here on down it shows seats on a slope
const ROWS2 = [[0, 0.5], [0.5, 1]], ROWS3 = [[0, 0.42], [0.36, 0.9]], USE = new Map(Object.entries({
  '6b1b0374': { rows: [], seats: -1 }, // both purple tiers along the pit straight in Catalunya
  '47367f9d': { rows: [[0, 0.2], [0.2, 0.47]], seats: 0.62 }, '99fc0651': { rows: [[0, 0.2], [0.2, 0.47]], seats: 0.62 }, '4b452f8b': { rows: ROWS2 }, 'ac78f5e3': { rows: ROWS2 }, '78e1513b': { rows: ROWS2 }, 'de622f4b': { rows: ROWS2 }, '0bc11282': { rows: ROWS2 }, '36a96bd8': { rows: ROWS2 }, '1a6b1c5c': { rows: ROWS3 }, '8272411c': { rows: ROWS3 }, '6d520724': { rows: ROWS3 }, '405b2746': { rows: ROWS3 },
  'fe186c33': { rows: ROWS3, wall: true }, 'a34e82e0': { rows: ROWS2, wall: true }, '4a0a26b8': { rows: ROWS2 }, '355067e4': { rows: ROWS3 }, 'd4e65c4b': { rows: ROWS3, wall: true }, '8443af62': { rows: ROWS2, wall: true }, 'ec9e544a': { rows: ROWS2, wall: true }, 'fd23b42e': { rows: ROWS3, wall: true }, '92d32375': { rows: ROWS3, wall: true }, 'a05b8db4': { rows: ROWS2, wall: true }, 'f73bfe5f': { rows: ROWS2, wall: true }, '81b14785': { rows: ROWS3, wall: true }
}).map(([k, v]) => [parseInt(k, 16), v]));
export const people = print => USE.get(print) ?? null;
// ---- the bodies. Metres; x to the person's left, y up, z ahead. What a spot is: 0 skin, 1 shirt, 2 trousers, 3 hair, shoes, hat
const TAKE = HEAD + `layout(location = 0) out vec4 o; layout(location = 1) out vec4 oN; uniform int uBuild;
float cap(vec3 p, vec3 a, vec3 b, float r, float q) { vec3 d = b - a, e = p - a; float h = clamp(dot(e, d) / dot(d, d), 0.0, 1.0); return length(e - d * h) - mix(r, q, h); }
float egg(vec3 p, vec3 c, vec3 r) { vec3 q = (p - c) / r; return (length(q) - 1.0) * min(r.x, min(r.y, r.z)); }
float smin(float a, float b, float k) { float h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0); return mix(b, a, h) - k * h * (1.0 - h); }
vec3 eL, hL, eR, hR, hd, sL, sR, mL, mR, kL, kR, aL, aR, jL, jR, ehL, ehR, bMin, bMax; float sit, wide, fem, hip, sh, sw; int pose;
vec4 parts(vec3 p) { float skin, shirt, legs, dark;
  skin = min(cap(p, vec3(0, sh, 0), vec3(0, sh + 0.12, 0.01), 0.055, 0.05), egg(p, hd, vec3(0.078, 0.112, 0.095))); skin = min(skin, egg(p, hd + vec3(0, -0.01, 0.095), vec3(0.016, 0.022, 0.02)));
  shirt = smin(egg(p, vec3(0, hip + 0.33, 0), vec3(0.185 * wide, 0.24, 0.125)), egg(p, vec3(0, hip + 0.08, 0.005), vec3(mix(0.165, 0.15, fem) * wide, 0.19, 0.12)), 0.08); shirt = smin(shirt, cap(p, vec3(-sw + 0.03, sh - 0.02, 0), vec3(sw - 0.03, sh - 0.02, 0), 0.06, 0.06), 0.06); if (fem > 0.5) shirt = smin(shirt, egg(p, vec3(0, hip + 0.33, 0.075), vec3(0.13, 0.07, 0.07)), 0.05);
  shirt = smin(shirt, min(cap(p, sL, mL, 0.06, 0.056), cap(p, sR, mR, 0.06, 0.056)), 0.03); float arms = min(min(cap(p, sL, eL, 0.045, 0.038), cap(p, sR, eR, 0.045, 0.038)), min(cap(p, eL, hL, 0.038, 0.028), cap(p, eR, hR, 0.038, 0.028))); if (uBuild == 2) { shirt = min(shirt, min(cap(p, eL, ehL, 0.05, 0.042), cap(p, eR, ehR, 0.05, 0.042))); }
  skin = min(skin, arms); skin = min(skin, min(egg(p, hL, vec3(0.042)), egg(p, hR, vec3(0.042))));
  legs = smin(egg(p, vec3(0, hip - 0.03, -0.005), vec3(0.165 * wide, 0.12, 0.125)), min(cap(p, jL, kL, 0.088, 0.062), cap(p, jR, kR, 0.088, 0.062)), 0.05); float shins = min(cap(p, kL, aL, 0.060, 0.046), cap(p, kR, aR, 0.060, 0.046)); if (uBuild == 1) skin = min(skin, shins + 0.008); else legs = min(legs, shins);
  dark = min(egg(p, aL + vec3(0.0, -0.05, 0.06), vec3(0.05, 0.05, 0.135)), egg(p, aR + vec3(0.0, -0.05, 0.06), vec3(0.05, 0.05, 0.135))); float hair = egg(p, hd + vec3(0, 0.03, -0.018), vec3(0.092, 0.108, 0.103)); hair = max(hair, -(p.z - hd.z - 0.028 + (p.y - hd.y - 0.05) * -0.9)); if (fem > 0.5) hair = min(hair, cap(p, hd + vec3(0, 0, -0.06), vec3(0, sh - 0.06, -0.10), 0.075, 0.05)); dark = min(dark, hair); dark = min(dark, min(egg(p, hd + vec3(0.032, 0.012, 0.086), vec3(0.019, 0.011, 0.014)), egg(p, hd + vec3(-0.032, 0.012, 0.086), vec3(0.019, 0.011, 0.014)))); if (uBuild == 2) dark = min(dark, egg(p, hd + vec3(0, 0.014, 0.082), vec3(0.066, 0.017, 0.022)));
  if (uBuild == 0) { float hat = max(egg(p, hd + vec3(0, 0.05, -0.005), vec3(0.099, 0.095, 0.112)), hd.y + 0.045 - p.y); hat = min(hat, max(egg(p, hd + vec3(0, 0.048, 0.10), vec3(0.075, 0.014, 0.10)), -1.0)); dark = min(dark, hat); }
  if (pose == 13) dark = min(dark, egg(p, (hL + hR) * 0.5 + vec3(0, 0.02, 0.03), vec3(0.075, 0.05, 0.05))); return vec4(skin, shirt, legs, dark); }
float body(vec3 p) { vec4 a = parts(p); return min(min(a.x, a.y), min(a.z, a.w)); }
void stand(int k) { pose = k; sit = k >= 14 ? 1.0 : 0.0; hip = mix(0.92, 0.50, sit); float shS = hip + 0.47; sh = hip + 0.50; sw = 0.185 * wide; // 0, 1: arms down; 2, 3: crossed; 4 to 7: both arms up; 8 to 11: waves; 12: claps; 13: takes a picture; 14, 15: sits, sits and claps
  eL = vec3(sw + 0.05, shS - 0.27, -0.04); hL = vec3(sw + 0.02, shS - 0.52, 0.06); eR = vec3(-eL.x, eL.y, eL.z); hR = vec3(-hL.x, hL.y, hL.z); float a = float(k & 3) * 1.5708;
  if (k == 1) { eR = vec3(-sw - 0.13, shS - 0.23, -0.06); hR = vec3(-sw + 0.02, shS - 0.42, 0.06); } if (k == 2 || k == 3) { eL = vec3(sw + 0.07, shS - 0.22, 0.10); eR = vec3(-sw - 0.07, shS - 0.22, 0.10); hL = vec3(-0.09, shS - 0.17, 0.20); hR = vec3(0.09, shS - 0.21, 0.19); if (k == 3) { hR = vec3(-0.03, shS + 0.10, 0.17); eR = vec3(-sw + 0.02, shS - 0.20, 0.20); } }
  if (k >= 4 && k < 8) { float s = sin(a), c = cos(a); eL = vec3(sw + 0.13 + 0.04 * c, shS + 0.17 + 0.05 * s, 0.05); hL = vec3(sw + 0.10 + 0.10 * c, shS + 0.45 + 0.06 * s, 0.09); eR = vec3(-sw - 0.13 + 0.04 * c, shS + 0.17 - 0.03 * s, 0.05); hR = vec3(-sw - 0.10 + 0.10 * c, shS + 0.45 - 0.05 * s, 0.09); }
  if (k >= 8 && k < 12) { float s = sin(a); eR = vec3(-sw - 0.17, shS + 0.14, 0.04); hR = vec3(-sw - 0.10 - 0.17 * s, shS + 0.40, 0.08); }
  if (k == 12 || k == 15) { eL = vec3(sw + 0.07, shS - 0.22, 0.10); eR = vec3(-eL.x, eL.y, eL.z); hL = vec3(0.05, shS - 0.06, 0.28); hR = vec3(-0.05, shS - 0.08, 0.28); } if (k == 13) { eL = vec3(sw + 0.05, shS - 0.12, 0.17); eR = vec3(-eL.x, eL.y, eL.z); hL = vec3(0.07, shS + 0.19, 0.20); hR = vec3(-0.07, hL.y, hL.z); } if (k == 14) { hL = vec3(0.12, 0.62, 0.32); hR = vec3(-0.12, 0.62, 0.34); }
  hd = vec3(0, sh + 0.225, 0.02); sL = vec3(sw, sh - 0.03, 0); sR = vec3(-sw, sh - 0.03, 0); float sleeve = uBuild == 2 ? 1.0 : 0.55; mL = mix(sL, eL, sleeve); mR = mix(sR, eR, sleeve); ehL = mix(eL, hL, 0.85); ehR = mix(eR, hR, 0.85);
  float lx = 0.095 * wide, st = pose == 1 || pose == 0 ? 0.03 : 0.0; kL = mix(vec3(lx + 0.02, 0.49, 0.03), vec3(lx + 0.03, 0.52, 0.44), sit); kR = mix(vec3(-lx - 0.02, 0.49, 0.02 + st), vec3(-lx - 0.03, 0.52, 0.44), sit); aL = mix(vec3(lx + 0.03, 0.09, 0.0), vec3(lx + 0.03, 0.09, 0.40), sit); aR = mix(vec3(-lx - 0.05, 0.09, 0.03 + st), vec3(-lx - 0.03, 0.09, 0.42), sit); jL = vec3(lx, hip - 0.02, 0); jR = vec3(-lx, hip - 0.02, 0);
  bool highArms = k >= 4 && k < 12; float bx = highArms ? 0.56 : 0.45; bMin = vec3(-bx, -0.05, -0.26); bMax = vec3(bx, highArms ? 2.02 : (sit > 0.5 ? 1.50 : 1.86), sit > 0.5 ? 0.68 : 0.40); }
void main() { vec2 c = gl_FragCoord.xy / (2.0 * vec2(${CW}.0, ${CH}.0)); ivec2 k = ivec2(c); vec2 q = fract(c); fem = uBuild == 1 || uBuild == 3 ? 1.0 : 0.0; wide = uBuild == 0 ? 1.12 : uBuild == 1 ? 0.92 : uBuild == 2 ? 1.02 : 0.95; stand(k.x); float a = float(k.y) / ${SIDES}.0 * 6.28318531, ca = cos(a), sa = sin(a); vec3 X = vec3(ca, 0, -sa), Z = vec3(sa, 0, ca); // Z: towards the viewer
  vec3 p = X * ((q.x - 0.5) * 1.15) + vec3(0, q.y * 2.3 - 0.05, 0) + Z * 0.9, n;
  o = vec4(0.0); oN = vec4(0.5, 0.5, 1.0, 1.0); if (p.y < bMin.y || p.y > bMax.y) return;
  float t0 = 0.0, t1 = 1.8;
  if (abs(Z.x) > 1e-5) { float u0 = (p.x - bMax.x) / Z.x, u1 = (p.x - bMin.x) / Z.x; t0 = max(t0, min(u0, u1)); t1 = min(t1, max(u0, u1)); } else if (p.x < bMin.x || p.x > bMax.x) return;
  if (abs(Z.z) > 1e-5) { float u0 = (p.z - bMax.z) / Z.z, u1 = (p.z - bMin.z) / Z.z; t0 = max(t0, min(u0, u1)); t1 = min(t1, max(u0, u1)); } else if (p.z < bMin.z || p.z > bMax.z) return;
  if (t0 > t1) return;
  float t = 0.0, d = 1.0, tEnd = min(1.8, t1 + 0.05); for (int i = 0; i < 56; i++) { d = body(p - Z * t); if (d < 0.001) break; t += d * 0.85; if (t > tEnd) break; } if (d > 0.004) return; p -= Z * t; const float E = 0.003; n = normalize(vec3(body(p + vec3(E, 0, 0)) - body(p - vec3(E, 0, 0)), body(p + vec3(0, E, 0)) - body(p - vec3(0, E, 0)), body(p + vec3(0, 0, E)) - body(p - vec3(0, 0, E))));
  float ao = 1.0; for (int i = 1; i < 5; i++) { float h = 0.035 * float(i); ao -= (h - body(p + n * h)) * 3.2 / float(i + 1); } vec4 w = parts(p); float m = min(min(w.x, w.y), min(w.z, w.w)); vec3 what = m == w.x ? vec3(1, 0, 0) : m == w.y ? vec3(0, 1, 0) : m == w.z ? vec3(0, 0, 1) : vec3(0); if (m == w.y || m == w.z) { n = normalize(n + 0.16 * vec3(sin(p.y * 61.0 + p.x * 37.0), sin(p.x * 45.0 + p.y * 29.0 + 1.0), 0.0) * sin(p.y * 23.0 + p.x * 11.0 + p.z * 31.0)); }
  o = vec4(what, 1.0); oN = vec4(vec3(dot(n, X), n.y, dot(n, Z)) * 0.5 + 0.5, clamp(ao, 0.15, 1.0)); }`;
// all light is worked out for each person at his feet and at his head; there are too many of them to do it for every pixel
export const INSIDE = `layout(location = 0) in vec4 iA; layout(location = 1) in vec4 iB; // iA: place, height; iB: looks to (angle), number of its own (0 to 1), 0 stands, 1 sits, 2 a marshal, 3 and more a mechanic (his team in eighths), baked light
float h1(float n) { return fract(sin(n * 127.1 + 311.7) * 43758.5453); }
vec3 person(vec2 to, vec3 base, out vec2 c, out float build, out float own) { vec2 q = vec2(gl_VertexID & 1, gl_VertexID >> 1); float s = iB.y, d = length(base), T = uEye.w; own = h1(s * 71.3); vec3 Z = vec3(to.x, 0, to.y), X = vec3(to.y, 0, -to.x);
  // the closer the cars, the more of them cheer
  float near = smoothstep(130.0, 35.0, d), mood = h1(s * 13.7 + floor(T * 0.12 + own * 9.0) * 0.37), beat = floor(T * mix(4.5, 7.5, own) + own * 8.0); int pose; bool sits = iB.z == 1.0; if (iB.z > 1.5) pose = own < 0.3 ? 0 : own < 0.6 ? 1 : 2 + int(mood * 1.4); else if (sits) pose = near * 0.55 > mood ? (mood < 0.25 ? 4 + int(mod(beat, 4.0)) : 15) : 14; else if (mood < near * 0.62) pose = own < 0.55 ? 4 + int(mod(beat, 4.0)) : own < 0.85 ? 8 + int(mod(beat, 4.0)) : 12; else pose = mood > 0.93 ? 13 : own < 0.3 ? 0 : own < 0.55 ? 1 : own < 0.8 ? 2 : 3;
  if (pose == 12 || pose == 15) { if (mod(beat, 2.0) > 0.5) pose = sits ? 14 : 2; } bool up = pose >= 4 && pose < 8; float jump = up && !sits ? 0.10 * abs(sin(T * mix(4.0, 6.5, own) + own * 20.0)) * step(0.5, h1(s * 5.1)) : 0.0, size = iA.w / 1.78;
  float turn = iB.x + 0.12 * sin(T * 0.7 + own * 30.0) - atan(to.y, to.x), side = floor(mod(turn / 6.2831853 * ${SIDES}.0 + 0.5, ${SIDES}.0)); // seen from: the side of the viewer in the person's own directions
  // the farther away, the fewer of them, but wider ones; the next one grows in from a thin line, nobody pops up
  float share = clamp(pow(${NEAR}.0 / max(d, 1.0), 1.25), ${LEAST}, 1.0), grown = pow(share, -0.45) * smoothstep(share * 1.2, share, s); float e = 0.006; c = vec2((float(pose) + mix(e, 1.0 - e, q.x)) / ${POSES}.0, (side + mix(e, 1.0 - e, q.y)) / ${SIDES}.0); build = floor(h1(s * 33.1) * ${BUILDS}.0); if (iB.z > 2.5 && build == 1.0) build = 2.0; /* (a mechanic wears no shorts) */ return base + X * ((q.x - 0.5) * 1.15 * size * grown) + vec3(0, (q.y * 2.3 - 0.05) * size + jump - (sits && up ? 0.35 : 0.0), 0) + Z * 0.05; }
`;
// the colours of the teams, see garage.js
const linear = h => 'vec3(' + [16, 8, 0].map(k => (((h >> k & 255) / 255) ** 2.2 * 0.8 + 0.008).toFixed(4)).join() + ')', TEAMS = `const vec3 TEAM[16] = vec3[16](${PAIRS.flat().map(linear).join()});
`;
const VS = F + TEAMS + PLACE + SKYMAP + HAZE + SHADOW + LIGHT + AROUND.replace(MIRRORS, '').replace('corner()', '1.0').replace(/uniform sampler2D uOcclusion.*\nfloat corner.*\n/, '') + INSIDE + `out vec2 vC; out vec3 vSun, vUp, vSide; flat out vec4 vHaze, vZ, vSkin, vTop, vTop2; flat out vec3 vLow, vDark; // vZ: towards the viewer (x, z), kind of picture, whiteness of the shoes; w of the colours: baked light, stripes of the shirt (-1: two bright bands)
vec3 cloth(float k) { k *= 16.0; int i = int(k); return i == 0 ? vec3(0.62, 0.60, 0.57) : i == 1 ? vec3(0.30, 0.035, 0.035) : i == 2 ? vec3(0.030, 0.040, 0.10) : i == 3 ? vec3(0.055, 0.12, 0.27) : i == 4 ? vec3(0.50, 0.38, 0.12) : i == 5 ? vec3(0.028) : i == 6 ? vec3(0.17) : i == 7 ? vec3(0.055, 0.12, 0.065) : i == 8 ? vec3(0.42, 0.17, 0.06) : i == 9 ? vec3(0.70, 0.69, 0.67) : i == 10 ? vec3(0.25, 0.36, 0.46) : i == 11 ? vec3(0.26, 0.10, 0.12) : i == 12 ? vec3(0.055, 0.055, 0.06) : i == 13 ? vec3(0.36, 0.31, 0.24) : i == 14 ? vec3(0.075, 0.095, 0.14) : vec3(0.52, 0.52, 0.53); }
void main() { vec3 base = iA.xyz - uEye.xyz; vec2 to = -normalize(base.xz); float build, own, s = iB.y; vec3 p = person(to, base, vC, build, own), Z = vec3(to.x, 0, to.y), mid = vec3(base.x, p.y, base.z) + Z * 0.1; gl_Position = clip(p); vHaze = haze(base + vec3(0, 1, 0)); vZ = vec4(to, build, step(0.6, own));
  float open, tone = h1(s * 3.7); if (dot(base, base) < 8100.0) { vUp = around(mid, vec3(0, 1, 0), open); vSide = around(mid, Z, open); } else vUp = vSide = around(mid, vec3(Z.x, 1, Z.z) * 0.7071, open); if (uLamps.x > 0.5) { vec3 b = beams(mid, Z); vUp += b * 0.3; vSide += b; } vSun = uSunCol.rgb / PI * sunlight(mid, vec3(0, 1, 0)); if (uHaze.w > 0.0) { vUp += uHaze.w * 0.015; vSide += uHaze.w * 0.015; }
  bool duty = iB.z > 1.5; vSkin = vec4(mix(vec3(0.56, 0.33, 0.23), vec3(0.17, 0.085, 0.05), tone * tone * tone), mix(1.0, iB.w * 1.35, 0.5)); vTop = vec4(cloth(h1(s * 17.9)), 0.0); vTop2 = vec4(cloth(h1(s * 67.0)), h1(s * 61.0) < 0.22 ? mix(9.0, 26.0, own) : 0.0); vLow = h1(s * 23.3) < 0.5 ? vec3(0.055, 0.085, 0.16) : h1(s * 29.0) < 0.5 ? vec3(0.27, 0.22, 0.15) : cloth(h1(s * 41.0)) * 0.6; if (duty) { vTop = vec4(0.62, 0.17, 0.02, 0.0); vTop2 = vec4(0.62, 0.60, 0.45, -1.0); vLow = vTop.rgb * 0.9; } if (iB.z > 2.5) { int t = int((iB.z - 3.0) * 8.0 + 0.5) * 2; vTop = vec4(TEAM[t], 0.0); vTop2 = vec4(TEAM[t + 1], -1.0); vLow = vTop.rgb * 0.85; vec3 room = uSky.rgb * vec3(0.30, 0.28, 0.25) + vec3(0.075, 0.07, 0.06) * (0.4 + 0.6 * uHaze.w); vUp += room; vSide += room * 0.6; } vDark = build < 0.5 ? cloth(h1(s * 47.0)) : mix(vec3(0.022, 0.015, 0.011), vec3(0.23, 0.14, 0.06), sq(h1(s * 53.0))); }`;
const FS = F + `in vec2 vC; in vec3 vSun, vUp, vSide; flat in vec4 vHaze, vZ, vSkin, vTop, vTop2; flat in vec3 vLow, vDark; uniform sampler2DArray uWhat, uFace; layout(location = 0) out vec4 o;
void main() { vec3 at = vec3(vC, vZ.z); vec4 w = texture(uWhat, at, -0.6), f = texture(uFace, at, -0.3); float a = clamp((w.a - 0.5) / max(fwidth(w.a), 0.12) + 0.5, 0.0, 1.0), y = fract(vC.y * ${SIDES}.0); vec3 what = w.rgb / max(w.a, 0.02), m = f.xyz * 2.0 - 1.0; m = normalize(m); float hair = clamp(1.0 - what.x - what.y - what.z, 0.0, 1.0); vec3 n = vec3(vZ.y * m.x + vZ.x * m.z, m.y, -vZ.x * m.x + vZ.y * m.z);
  vec3 alb = vSkin.rgb * what.x + mix(vTop.rgb, vTop2.rgb, vTop2.w < 0.0 ? step(abs(abs(y - 0.535) - 0.03), 0.010) : step(0.5, fract(y * vTop2.w))) * what.y + vLow * what.z + (y < 0.12 ? vec3(0.05 + 0.45 * vZ.w) : vDark) * hair; float low = smoothstep(-0.05, 0.42, y) * 0.55 + 0.45, ao = f.a * low; alb *= vSkin.w;
  vec3 c = alb * (vSun * clamp(dot(n, uSun.xyz) * 0.85 + 0.15, 0.0, 1.0) * mix(1.0, low, 0.6) + mix(vSide, vUp, clamp(m.y * 0.7 + 0.2, 0.0, 1.0)) * ao); o = vec4(squeeze((c * vHaze.a + vHaze.rgb) * uMisc.x), a); }`;
// The existing spectator quads have room above the head. Open a canopy
// there, with the same lighting and haze as its owner, without another draw.
const COATS = VS.replace('out vec2 vC;', 'out vec2 vC, vCanopy; flat out vec4 vCoat;').replace('vDark = build', `
  float wet = smoothstep(0.10,0.21,uRain.x), pick = h1(s*87.2), hue = h1(s*148.3);
  vec3 coat = hue<0.24 ? vec3(0.82,0.035,0.015) : hue<0.48 ? vec3(0.012,0.12,0.57) :
    hue<0.68 ? vec3(0.95,0.63,0.018) : hue<0.82 ? vec3(0.62,0.66,0.72) : vec3(0.019,0.031,0.062);
  if (!duty && pick<0.46) { vTop.rgb=mix(vTop.rgb,coat,wet); vTop2.rgb=mix(vTop2.rgb,coat,wet); }
  vCoat=vec4(coat,duty ? 0.0 : wet*smoothstep(0.65,0.70,pick)*(1.0-smoothstep(95.0,170.0,length(base))));
  vCanopy=vec2(float(gl_VertexID&1)*2.0-1.0,(p.y-base.y)*1.78/iA.w-(iB.z==1.0 ? 1.37 : 1.85));
  vCanopy.y+=vCanopy.x*(own-0.5)*0.16;
  vDark = build`);
const RAIN = FS.replace('in vec2 vC;', 'in vec2 vC, vCanopy; flat in vec4 vCoat;').replace('o = vec4(squeeze', `
  if (vCoat.w>0.0) {
    vec2 q=vCanopy; float x=abs(q.x), rib=abs(fract(q.x*2.8+0.5)-0.5);
    float top=0.33-0.15*x-0.14*x*x-0.034*rib;
    float d=min(min(top-q.y,q.y+0.047*rib),0.96-x);
    float stem=min(0.013-abs(q.x-0.15),min(q.y+0.54,0.0-q.y));
    float aa=max(0.002,fwidth(q.y)), cover=smoothstep(-aa,aa,max(d,stem))*vCoat.w;
    vec3 fabric=stem>d ? vec3(0.038) : vCoat.rgb*(0.76+0.55*q.y-0.26*rib)+0.024*(1.0-smoothstep(0.0,0.06,rib));
    c=mix(c,fabric*(vUp+vSun*0.58)*vSkin.w,cover); a=max(a,cover);
  }
  o = vec4(squeeze`);
const CAST_VS = F + INSIDE + `uniform mat4 uLight; uniform vec3 uTo; out vec3 vC; void main() { float own; vec2 c; float build; vec4 q = uLight * vec4(person(normalize(uTo.xz + 1e-4), iA.xyz - uEye.xyz, c, build, own), 1.0); vC = vec3(c, build); gl_Position = vec4(q.xy * 2.0 - 1.0, DEPTH(q.z), 1.0); }`, CAST_FS = F + `in vec3 vC; uniform sampler2DArray uWhat; void main() { if (texture(uWhat, vC).a < 0.5) discard; }`; // (for shadows they are seen from the sun)
const norm = Math.hypot, clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));
export class Crowd {
  dry() { const Y = this.s.style, U = { ...Y?.units, uWhat: 28, uFace: 29 }; return this.s.program(Y?.person.vs ?? VS, Y?.person.fs ?? FS, U); }
  constructor(s) { this.s = s; const { gl } = s, Y = s.style, U = { ...Y?.units, uWhat: 28, uFace: 29 }; if (!s.wetStart) this.p = this.dry(); this.shade = s.program(CAST_VS, CAST_FS, U); this.takeP = s.program(SCREEN, TAKE, {}); this.vao = gl.createVertexArray(); this.buffer = gl.createBuffer(); gl.bindVertexArray(this.vao); for (let k = 0; k < 2; k++) { gl.enableVertexAttribArray(k); gl.vertexAttribDivisor(k, 1); } gl.bindVertexArray(null); this.squares = []; }
  wet() { return this.s.program(COATS, RAIN, { uWhat: 28, uFace: 29 }); }
  take() { const { s } = this, { gl } = s, T = gl.TEXTURE_2D_ARRAY, w = CW * POSES, h = CH * SIDES, p = this.takeP, make = (W, H, f, l) => { const t = gl.createTexture(); gl.bindTexture(T, t); gl.texStorage3D(T, l, f, W, H, BUILDS); for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(T, k, v); return t; };
    // what holds a 1-hot material mask + alpha (RGBA4 suffices); face holds smooth capsule normals + AO (half size RGBA4 suffices)
    this.what = make(w, h, gl.RGBA4, 6); this.face = make(w >> 1, h >> 1, gl.RGBA4, 5); const big = gl.createFramebuffer(), mid = gl.createFramebuffer(), small = gl.createFramebuffer(), rb = (W, H) => { const r = gl.createRenderbuffer(); gl.bindRenderbuffer(gl.RENDERBUFFER, r); gl.renderbufferStorage(gl.RENDERBUFFER, gl.RGBA8, W, H); return r; }, parts = [rb(w * 2, h * 2), rb(w * 2, h * 2), rb(w, h)];
    gl.bindFramebuffer(gl.FRAMEBUFFER, big); gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, parts[0]); gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, gl.RENDERBUFFER, parts[1]); gl.bindFramebuffer(gl.FRAMEBUFFER, mid); gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, parts[2]); s.plain();
    for (let b = 0; b < BUILDS; b++) { gl.bindFramebuffer(gl.FRAMEBUFFER, big); gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]); gl.useProgram(p.p); gl.uniform1i(p.u.uBuild, b); gl.viewport(0, 0, w * 2, h * 2); gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, big); gl.readBuffer(gl.COLOR_ATTACHMENT0); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, small); gl.framebufferTextureLayer(gl.DRAW_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, this.what, 0, b); gl.blitFramebuffer(0, 0, w * 2, h * 2, 0, 0, w, h, gl.COLOR_BUFFER_BIT, gl.LINEAR);
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, big); gl.readBuffer(gl.COLOR_ATTACHMENT1); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, mid); gl.blitFramebuffer(0, 0, w * 2, h * 2, 0, 0, w, h, gl.COLOR_BUFFER_BIT, gl.LINEAR);
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, mid); gl.readBuffer(gl.COLOR_ATTACHMENT0); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, small); gl.framebufferTextureLayer(gl.DRAW_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, this.face, 0, b); gl.blitFramebuffer(0, 0, w, h, 0, 0, w >> 1, h >> 1, gl.COLOR_BUFFER_BIT, gl.LINEAR); }
    for (const t of [this.what, this.face]) { gl.bindTexture(T, t); gl.generateMipmap(T); } gl.bindFramebuffer(gl.FRAMEBUFFER, null); for (const r of parts) gl.deleteRenderbuffer(r); for (const f of [big, mid, small]) gl.deleteFramebuffer(f); gl.deleteProgram(p.p); this.takeP = null; }
  // reads the rows from the panels; uses: for each element what its picture shows. Panels with holes go (`keep`, as in things.js), the others stay as plain walls; result: whether triangles were moved
  plant(T, X, V, I, uses, defer = false) { const { E } = T, squares = new Map(), taken = new Set(), rg = roadGrid(T.course), rgX = rg.rx, rgZ = rg.rz; let seed = 7, any = false; const ground = (x, z) => this.s.surround.ground(x, z); const r = () => { seed = Math.imul(seed ^ seed >>> 15, 0x2c1b3c6d) + 0x9e3779b9 | 0; return ((seed ^ seed >>> 13) >>> 0) / 4294967296; };
    this.count = 0; this.walls = new Set();
    const add = (x, y, z, look, sits, baked, most = 1) => {
      const ix = Math.round(x / 0.36) + 0x20000, iz = Math.round(z / 0.36) + 0x20000, iy = Math.round(y / 1.2) + 0x800;
      const k = (ix >= 0 && ix < 0x40000 && iz >= 0 && iz < 0x40000 && iy >= 0 && iy < 0x1000) ? (ix * 0x40000 + iz) * 0x1000 + iy : (ix - 0x20000) + ',' + (iz - 0x20000) + ',' + (iy - 0x800);
      if (taken.has(k)) return; taken.add(k);
      const cx = Math.floor(x / SQ), cz = Math.floor(z / SQ), q = cx * 65536 + cz;
      let s = squares.get(q); if (!s) squares.set(q, s = { key: cx + ',' + cz, d: new Float64Array(64 * WORDS), n: 0, lo0: 1e9, lo1: 1e9, lo2: 1e9, hi0: -1e9, hi1: -1e9, hi2: -1e9 });
      let o = s.n * WORDS; if (o + WORDS > s.d.length) { const b = new Float64Array(s.d.length * 2); b.set(s.d); s.d = b; }
      const d = s.d; d[o] = x; d[o + 1] = y; d[o + 2] = z; d[o + 3] = 1.62 + 0.26 * r(); d[o + 4] = look + (r() - 0.5) * 0.9; d[o + 5] = r() * most; d[o + 6] = +sits; d[o + 7] = baked; s.n++;
      if (x - 0.6 < s.lo0) s.lo0 = x - 0.6; if (x + 0.6 > s.hi0) s.hi0 = x + 0.6;
      if (y < s.lo1) s.lo1 = y; if (y + 2.2 > s.hi1) s.hi1 = y + 2.2;
      if (z - 0.6 < s.lo2) s.lo2 = z - 0.6; if (z + 0.6 > s.hi2) s.hi2 = z + 0.6;
      this.count++;
    }; this.add = add; // (props.js adds more)
    const kept = [], gone = [];
    for (let k = 0, el = E.length; k < el; k++) { const use = uses[k]; if (!use) continue; const e = E[k]; if (use.wall) this.walls.add(k); kept.length = 0; gone.length = 0;
      const rows = use.rows, rLen = rows.length, wall = use.wall, seats = use.seats;
      for (let i = e.first, end = e.first + e.count; i < end; i += 3) {
        const i0 = I[i], i1 = I[i + 1], i2 = I[i + 2], o0 = i0 * 8, o1 = i1 * 8, o2 = i2 * 8;
        const ax = X[o0], ay = X[o0 + 1], az = X[o0 + 2], bx = X[o1], by = X[o1 + 1], bz = X[o1 + 2], cx = X[o2], cy = X[o2 + 1], cz = X[o2 + 2];
        const ux = bx - ax, uy = by - ay, uz = bz - az, vx = cx - ax, vy = cy - ay, vz = cz - az;
        const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, l = norm(nx, ny, nz) || 1, up = Math.abs(ny) / l;
        const v0 = X[o0 + 5], v1 = X[o1 + 5], v2 = X[o2 + 5], vmin = v0 < v1 ? (v0 < v2 ? v0 : v2) : (v1 < v2 ? v1 : v2), vmax = v0 > v1 ? (v0 > v2 ? v0 : v2) : (v1 > v2 ? v1 : v2), base = Math.floor(vmin + 0.01), lo = vmin - base, hi = vmax - base;
        if (up < 0.3) {
          let rowOk = false; for (let ri = 0; ri < rLen; ri++) { const rr = rows[ri]; if (lo > rr[0] - 0.06 && hi < rr[1] + 0.06) { rowOk = true; break; } }
          if (!rowOk) { kept.push(i0, i1, i2); continue; }
          if (wall) kept.push(i0, i1, i2); else gone.push(i0, i1, i2);
          const q01 = Math.abs(v0 - v1), q12 = Math.abs(v1 - v2), q20 = Math.abs(v2 - v0);
          let a = o0, b = o1, c = o2;
          if (q12 < q01 && q12 <= q20) { a = o1; b = o2; c = o0; }
          else if (q20 < q01 && q20 < q12) { a = o2; b = o0; c = o1; }
          const Ax = X[a], Ay = X[a + 1], Az = X[a + 2], Bx = X[b], By = X[b + 1], Bz = X[b + 2], Cx = X[c], Cy = X[c + 1], Cz = X[c + 2];
          const dx = Bx - Ax, dz = Bz - Az, len = norm(dx, dz); if (len < 0.3) continue;
          const f = clamp(((Cx - Ax) * dx + (Cz - Az) * dz) / (len * len)); if (Cy < Ay + (By - Ay) * f) continue;
          const rp = rg.nearest((Ax + Bx) / 2, (Az + Bz) / 2);
          let ox = dz / len, oz = -dx / len; if ((rgX[rp] - Ax) * ox + (rgZ[rp] - Az) * oz < 0) { ox = -ox; oz = -oz; }
          const look = Math.atan2(oz, ox), n = Math.floor(len / 0.5), Ab = (V[a + 3] >>> 8 & 255) / 255, Bb = (V[b + 3] >>> 8 & 255) / 255, dB = Bb - Ab, dY = By - Ay;
          for (let line = 0; line < (wall ? 2 : 1); line++) for (let j = 0; j < n; j++) {
            if (r() < 0.1) continue;
            const q = (j + 0.5 + (r() - 0.5) * 0.5) / n, y = Ay + dY * q;
            let out = (wall ? line ? 1.05 : 0.3 : 0.0) + (r() - 0.5) * 0.35, x = Ax + dx * q, z = Az + dz * q, h = y;
            if (!wall && Math.abs(ground(x, z) - y) < 0.5) { out = (r() - 0.5) * 5; const g = ground(x + ox * out, z + oz * out); if (Math.abs(g - y) < 1.2) h = g; else out = 0; }
            add(x + ox * out, h, z + oz * out, look, r() < (wall ? line ? 0.96 : 0.1 : 0.12), Ab + dB * q);
          }
        } else {
          kept.push(i0, i1, i2);
          if (seats && lo > seats - 0.06 && up < 0.97) {
            const y0 = ay < by ? (ay < cy ? ay : cy) : (by < cy ? by : cy), y1 = ay > by ? (ay > cy ? ay : cy) : (by > cy ? by : cy), rise = 0.42;
            const sgn = Math.sign(ny); let ox = nx * sgn, oz = nz * sgn; const m = norm(ox, oz) || 1; ox /= m; oz /= m; const look = Math.atan2(oz, ox), ab = (V[o0 + 3] >>> 8 & 255) / 255;
            for (let y = Math.ceil(y0 / rise) * rise; y < y1; y += rise) {
              let cn = 0, c0x = 0, c0z = 0, c1x = 0, c1z = 0;
              if ((ay - y) * (by - y) < 0) { const f = (y - ay) / (by - ay); c0x = ax + (bx - ax) * f; c0z = az + (bz - az) * f; cn = 1; }
              if ((by - y) * (cy - y) < 0) { const f = (y - by) / (cy - by); const px = bx + (cx - bx) * f, pz = bz + (cz - bz) * f; if (!cn) { c0x = px; c0z = pz; } else { c1x = px; c1z = pz; } cn++; }
              if ((cy - y) * (ay - y) < 0) { const f = (y - cy) / (ay - cy); const px = cx + (ax - cx) * f, pz = cz + (az - cz) * f; if (!cn) { c0x = px; c0z = pz; } else if (cn === 1) { c1x = px; c1z = pz; } cn++; }
              if (cn < 2) continue;
              const len = norm(c1x - c0x, c1z - c0z), n = Math.floor(len / 0.62);
              for (let j = 0; j < n; j++) { if (r() < 0.45) continue; const f = (j + 0.5) / n; add(c0x + (c1x - c0x) * f, y - 0.35, c0z + (c1z - c0z) * f, look, r() < 0.8, ab); }
            }
          }
        }
      }
      if (gone.length) { any = true; I.set(kept, e.first); I.set(gone, e.first + kept.length); e.keep = kept.length; }
    }
    T.course._rg = null;
    this.finish = () => {
      const list = [...squares.values()].sort((p, q) => p.key < q.key ? -1 : 1), ns = list.length, data = new Float32Array(this.count * WORDS); let at = 0;
      const sqM = this._sqM = new Float64Array(ns * 4), sqFirst = this._sqFirst = new Int32Array(ns), sqN = this._sqN = new Int32Array(ns), sqOwn = this._sqOwn = new Array(ns);
      for (let si = 0; si < ns; si++) {
        const s = list[si], first = at, n = s.n, d = s.d, ord = new Int32Array(n);
        for (let i = 0; i < n; i++) ord[i] = i;
        ord.sort((a, b) => d[a * WORDS + 5] - d[b * WORDS + 5]);
        const own = new Float32Array(n);
        for (let i = 0; i < n; i++) {
          const src = ord[i] * WORDS, dst = at++ * WORDS;
          data[dst] = d[src]; data[dst + 1] = d[src + 1]; data[dst + 2] = d[src + 2]; data[dst + 3] = d[src + 3];
          data[dst + 4] = d[src + 4]; data[dst + 5] = d[src + 5]; data[dst + 6] = d[src + 6]; data[dst + 7] = d[src + 7];
          own[i] = d[src + 5];
        }
        const mx = (s.lo0 + s.hi0) / 2, my = (s.lo1 + s.hi1) / 2, mz = (s.lo2 + s.hi2) / 2, s4 = si * 4;
        sqM[s4] = mx; sqM[s4 + 1] = my; sqM[s4 + 2] = mz; sqM[s4 + 3] = norm(s.hi0 - mx, s.hi1 - my, s.hi2 - mz);
        sqFirst[si] = first; sqN[si] = n; sqOwn[si] = own;
      }
      // Group consecutive runs of 8 squares into coarse bounding blocks while preserving exact draw order
      const B = 8, nb = Math.ceil(ns / B), blk = this._blk = new Float64Array(nb * 4);
      for (let bi = 0; bi < nb; bi++) {
        let x0 = 1e9, y0 = 1e9, z0 = 1e9, x1 = -1e9, y1 = -1e9, z1 = -1e9;
        for (let i = bi * B, ie = Math.min(ns, i + B); i < ie; i++) {
          const s4 = i * 4, mx = sqM[s4], my = sqM[s4 + 1], mz = sqM[s4 + 2], r = sqM[s4 + 3];
          if (mx - r < x0) x0 = mx - r; if (mx + r > x1) x1 = mx + r;
          if (my - r < y0) y0 = my - r; if (my + r > y1) y1 = my + r;
          if (mz - r < z0) z0 = mz - r; if (mz + r > z1) z1 = mz + r;
        }
        const b4 = bi * 4;
        blk[b4] = (x0 + x1) * 0.5; blk[b4 + 1] = (y0 + y1) * 0.5; blk[b4 + 2] = (z0 + z1) * 0.5; blk[b4 + 3] = norm(x1 - x0, y1 - y0, z1 - z0) * 0.5;
      }
      this._ns = ns; this._nb = nb; this.squares = [];
      const { gl } = this.s; gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer); gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW); if (this.count && !this.what) this.take();
      this.add = null; this.finish = null;
    }; if (!defer) this.finish(); return any; }
  // far away only a part of them, but wider (see `person` in the shader), so that a stand looks just as full: at the start in Suzuka 17,000 would be in the picture, most of them a few pixels high
  draw(eye, inside, { p = this.p, far = 900, light, toward } = {}) {
    const { gl } = this.s; if (!this.count) return;
    gl.useProgram(p.p); gl.bindVertexArray(this.vao); gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    const T = gl.TEXTURE_2D_ARRAY; gl.activeTexture(gl.TEXTURE0 + 28); gl.bindTexture(T, this.what); gl.activeTexture(gl.TEXTURE0 + 29); gl.bindTexture(T, this.face); gl.activeTexture(gl.TEXTURE0);
    if (light) { gl.uniformMatrix4fv(p.u.uLight, false, light); gl.uniform3f(p.u.uTo, toward[0], toward[1], toward[2]); }
    this.shown = 0; let from = -1, n = 0;
    const stats = this.s.stats, ex = eye[0], ey = eye[1], ez = eye[2], mode = inside.k;
    const sqM = this._sqM, sqFirst = this._sqFirst, sqN = this._sqN, sqOwn = this._sqOwn, blk = this._blk, ns = this._ns | 0, nb = this._nb | 0;
    const ox = inside.ox, oy = inside.oy, oz = inside.oz, rx = inside.rx, ry = inside.ry, rz = inside.rz, ux = inside.ux, uy = inside.uy, uz = inside.uz, fx = inside.fx, fy = inside.fy, fz = inside.fz, tx = inside.tx, ty = inside.ty, sx = inside.sx, sy = inside.sy, fd = inside.d;
    const sa = inside.a, sb = inside.b, sr = inside.r, sdr = inside.dr, sx0 = inside.x0, sx1 = inside.x1, sx2 = inside.x2, sy0 = inside.y0, sy1 = inside.y1, sy2 = inside.y2, sz0 = inside.z0, sz1 = inside.z1, sz2 = inside.z2;
    for (let bi = 0; bi < nb; bi++) {
      const b4 = bi << 2, bx = blk[b4], by = blk[b4 + 1], bz = blk[b4 + 2], br = blk[b4 + 3], bdx = bx - ex, bdz = bz - ez, blim = far + br;
      if (bdx * bdx + bdz * bdz > blim * blim) continue;
      if (mode === 1) { const px = bx - ox, py = by - oy, pz = bz - oz, a = fx * px + fy * py + fz * pz; if (a < -br || a > fd + br) continue; const vx = rx * px + ry * py + rz * pz; if ((vx < 0 ? -vx : vx) - a * tx > br * sx) continue; const vy = ux * px + uy * py + uz * pz; if ((vy < 0 ? -vy : vy) - a * ty > br * sy) continue; }
      else if (mode === 2) { const da = bx * sx0 + by * sx1 + bz * sx2 - sa; if ((da < 0 ? -da : da) >= sr + br) continue; const db = bx * sy0 + by * sy1 + bz * sy2 - sb; if ((db < 0 ? -db : db) >= sr + br) continue; if (bx * sz0 + by * sz1 + bz * sz2 <= sdr - br) continue; }
      else if (!inside(bx, by, bz, br)) continue;
      for (let i = bi << 3, ie = i + 8 < ns ? i + 8 : ns; i < ie; i++) {
        const s4 = i << 2, mx = sqM[s4], my = sqM[s4 + 1], mz = sqM[s4 + 2], qr = sqM[s4 + 3], dx = mx - ex, dz = mz - ez, lim = far + qr;
        if (dx * dx + dz * dz > lim * lim) continue;
        if (mode === 1) { const px = mx - ox, py = my - oy, pz = mz - oz, a = fx * px + fy * py + fz * pz; if (a < -qr || a > fd + qr) continue; const vx = rx * px + ry * py + rz * pz; if ((vx < 0 ? -vx : vx) - a * tx > qr * sx) continue; const vy = ux * px + uy * py + uz * pz; if ((vy < 0 ? -vy : vy) - a * ty > qr * sy) continue; }
        else if (mode === 2) { const da = mx * sx0 + my * sx1 + mz * sx2 - sa; if ((da < 0 ? -da : da) >= sr + qr) continue; const db = mx * sy0 + my * sy1 + mz * sy2 - sb; if ((db < 0 ? -db : db) >= sr + qr) continue; if (mx * sz0 + my * sz1 + mz * sz2 <= sdr - qr) continue; }
        else if (!inside(mx, my, mz, qr)) continue;
        const first = sqFirst[i], qn = sqN[i];
        if (from + n !== first) {
          if (n) { const base = from * WORDS * 4; gl.vertexAttribPointer(0, 4, gl.FLOAT, false, WORDS * 4, base); gl.vertexAttribPointer(1, 4, gl.FLOAT, false, WORDS * 4, base + 16); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, n); stats.draws++; this.shown += n; n = 0; }
          from = first;
        }
        let cnt = qn; const dy = my - ey, most = 1.2 * share(Math.sqrt(dx * dx + dy * dy + dz * dz) - qr);
        if (most < 1 && !light) { const own = sqOwn[i]; for (let lo = cnt = 0, hi = qn; lo < hi;) { const mid = lo + hi >> 1; if (own[mid] < most) cnt = lo = mid + 1; else hi = mid; } }
        n += cnt;
        if (cnt < qn) {
          if (n) { const base = from * WORDS * 4; gl.vertexAttribPointer(0, 4, gl.FLOAT, false, WORDS * 4, base); gl.vertexAttribPointer(1, 4, gl.FLOAT, false, WORDS * 4, base + 16); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, n); stats.draws++; this.shown += n; n = 0; }
          from = -1;
        }
      }
    }
    if (n) { const base = from * WORDS * 4; gl.vertexAttribPointer(0, 4, gl.FLOAT, false, WORDS * 4, base); gl.vertexAttribPointer(1, 4, gl.FLOAT, false, WORDS * 4, base + 16); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, n); stats.draws++; this.shown += n; }
    gl.bindVertexArray(null);
  }
}
