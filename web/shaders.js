// The programs of the new graphics, see scene.js. Shared parts are in glsl.js.
import { HEAD, FRAME, COMMON, PLACE, AIR, SKYMAP, HAZE, SHADOW, LIGHT, MIRRORS, SIDE } from './glsl.js'; import { VOLUME } from './surround.js'; import { DOME } from './clouds.js';
const F = HEAD + FRAME + COMMON;
// light from everywhere but the sun: sky and ground as far as they can be seen from here, light of the lamps at night; amb: with the share of it that arrives in x
const AROUND = VOLUME + MIRRORS + `
#define CORNER corner()

uniform sampler2D uOcclusion, uNear; // shade in corners, worked out at half the size of the picture; how far away things are there
float corner() { vec2 q = gl_FragCoord.xy * 0.5 - 0.5; ivec2 c = ivec2(floor(q)), m = textureSize(uNear, 0) - 1; vec2 f = q - vec2(c); vec4 a, d, k = vec4((1.0 - f.x) * (1.0 - f.y), f.x * (1.0 - f.y), (1.0 - f.x) * f.y, f.x * f.y) + 0.02; for (int i = 0; i < 4; i++) { ivec2 e = clamp(c + ivec2(i & 1, i >> 1), ivec2(0), m); a[i] = texelFetch(uOcclusion, e, 0).r; d[i] = uProj.z / max(NEAR(texelFetch(uNear, e, 0).r), 1e-7); } vec4 w = k / (0.01 + abs(d * gl_FragCoord.w - 1.0)); return dot(a, w) / dot(w, vec4(1.0)); }
vec3 around(vec3 p, vec3 n, out float open) { vec3 c = cell(p); open = skyShare(textureLod(uVolumeMap, c, 0.0), n); vec3 e = ambient(n) * mix(vec3(0.16, 0.14, 0.12), vec3(1.0), open); if (uHaze.w > 0.0) e += textureLod(uLampMap, c, 0.0).rgb * uHaze.w * (0.55 + 0.45 * n.y); open *= CORNER; return e * CORNER; }
// lights of the cars: two beams of the player's car, one of each car nearby, red light behind them
vec3 beams(vec3 p, vec3 n) { vec3 c = vec3(0.0); int k = int(uLamps.x); for (int i = 0; i < k; i++) { vec4 at = uLamp[i * 3], to = uLamp[i * 3 + 1]; vec3 d = p - at.xyz; float r2 = dot(d, d); if (r2 > at.w * at.w) continue; float r = sqrt(r2); d /= r; float f = clamp(dot(n, -d) * 0.9 + 0.1, 0.0, 1.0) * sq(1.0 - r / at.w) / (r2 + (to.w == 1.0 ? 170.0 : to.w == 1.25 ? 600.0 : to.w > 1.5 ? 4.0 : 1.5)); if (to.w > 1.5) f *= smoothstep(-0.1, 0.95, dot(d, to.xyz)); else if (to.w > 0.5) { float m = dot(d, to.xyz); f *= smoothstep(0.86, 0.998, m) * 0.9 + 0.1 * smoothstep(0.5, 0.95, m); } c += uLamp[i * 3 + 2].rgb * f; } return c / PI; }
`;
// ---- materials. Classes: see materials.js. Two rows per class: roughness, reflectance, layer of the detail texture (-1: none), repeats of it per metre | strength of its bumps, of its shades, light that shines through, coat

export const MATERIALS = `
const vec4 MA[14] = vec4[14](vec4(0.75, 0.04, -1, 0), vec4(0.6, 0.045, 0, 0.8), vec4(0.9, 0.03, 1, 0.4), vec4(0.92, 0.03, 2, 0.4), vec4(0.6, 0.045, 3, 0.5), vec4(0.8, 0.04, 3, 0.3), vec4(0.85, 0.03, -1, 0), vec4(0.85, 0.03, -1, 0), vec4(0.42, 0.25, -1, 0), vec4(0.35, 0.045, -1, 0), vec4(0.6, 0.04, -1, 0), vec4(0.85, 0.04, 3, 0.4), vec4(0.7, 0.04, -1, 0), vec4(0.08, 0.02, -1, 0));
const vec4 MB[14] = vec4[14](vec4(0), vec4(0.16, 0.5, 0, 0), vec4(0.5, 0.7, 0, 0), vec4(0.55, 0.6, 0, 0), vec4(0.25, 0.4, 0, 0), vec4(0.35, 0.45, 0, 0), vec4(0, 0, 0.55, 0), vec4(0, 0, 0.2, 0), vec4(0), vec4(0), vec4(0), vec4(0.6, 0.5, 0, 0), vec4(0), vec4(0));
`;
// ---- the track
export const TRACK_VS = F + PLACE + `
layout(location = 0) in vec3 aPos; layout(location = 1) in vec4 aNormal; layout(location = 2) in vec4 aCol; layout(location = 3) in vec2 aUv; layout(location = 4) in uint aElement;
uniform sampler2D uElements; out vec3 vP, vN; out vec4 vCol; out vec2 vUv; flat out vec4 vE, vS; flat out vec3 vTint;
void main() { ivec2 at = ivec2(int(aElement & 255u) * 3, int(aElement >> 8)); vE = texelFetch(uElements, at, 0); vec4 c = texelFetch(uElements, at + ivec2(1, 0), 0); vS = texelFetch(uElements, at + ivec2(2, 0), 0);
  vP = aPos - uEye.xyz; vN = aNormal.xyz; vCol = aCol; vTint = c.rgb; vUv = aUv; gl_Position = clip(vP); }`;
// texture of an element: vE: number of the texture by day and by night, class, flags (1: opaque, 2 and 4: clamped, 8 and 16: mirrored, 32: soft edges); vS: size of the original texture, factor of the baked light
export const TEXTURES = `
uniform sampler2DArray uTex0, uTex1, uTex2;
vec4 layer(float id, vec2 uv, vec2 dx, vec2 dy) { int k = int(id) >> 9; vec3 c = vec3(uv, float(int(id) & 511)); return k == 0 ? textureGrad(uTex0, c, dx, dy) : k == 1 ? textureGrad(uTex1, c, dx, dy) : textureGrad(uTex2, c, dx, dy); }
// size: in texels of the level that will be read. Clamped and mirrored textures keep half a texel away from their rims, or the opposite rim would show
vec2 wrap(vec2 uv, int f, vec2 size) { vec2 h = min(0.5 / size, 0.5); if ((f & 10) != 0) uv.x = clamp((f & 2) != 0 ? uv.x : 1.0 - abs(1.0 - mod(uv.x, 2.0)), h.x, 1.0 - h.x); if ((f & 20) != 0) uv.y = clamp((f & 4) != 0 ? uv.y : 1.0 - abs(1.0 - mod(uv.y, 2.0)), h.y, 1.0 - h.y); return uv; }
`;
export const TRACK_FS = F + SKYMAP + HAZE + SHADOW + LIGHT + AROUND + TEXTURES + MATERIALS + `
in vec3 vP, vN; in vec4 vCol; in vec2 vUv; flat in vec4 vE, vS; flat in vec3 vTint; uniform sampler2DArray uDetail; // PASS (defined in scene.js) 0: solid, 1: with holes, 2: see-through
layout(location = 0) out vec4 o;
void main() {
  int flags = int(vE.w), cl = int(vE.z); vec2 dx = dFdx(vUv), dy = dFdy(vUv); float bias = uMisc.w; dx *= bias; dy *= bias; float mip = 0.5 * log2(max(max(dot(dx * vS.xy, dx * vS.xy), dot(dy * vS.xy, dy * vS.xy)), 1e-9)); vec2 uv = wrap(vUv, flags, vS.xy / exp2(ceil(max(mip, -2.0)))); mip = max(mip, 0.0);
  vec4 t = layer(vE.x, uv, dx, dy); vec3 lit = vec3(0.0);
  if (vE.y != vE.x && uHaze.w > 0.0) { vec4 n = layer(vE.y, uv, dx, dy); lit = n.rgb * smoothstep(0.08, 0.5, lum(n.rgb)) * uHaze.w * 0.22; }
  if ((flags & 1) != 0) t.a = 1.0;
  float a = t.a; if (PASS == 1) { a = clamp((t.a * (1.0 + 0.2 * mip) - 0.5) / max(fwidth(t.a), 0.02) + 0.5, 0.0, 1.0); } 
  vec3 v = -normalize(vP), g = normalize(cross(dFdx(vP), dFdy(vP))); if (dot(g, v) < 0.0) g = -g; vec3 n = normalize(vN); if (dot(n, g) < 0.0) n = -n; float d = length(vP);
  vec4 A = MA[cl], B = MB[cl]; float rough = A.x; vec3 f0 = vec3(A.y), baked = pow(vCol.rgb, vec3(2.2)); vec3 alb = t.rgb * mix(vec3(1.0), min(baked * vS.z, 1.6), 0.75) * (vS.w > 0.5 ? vec3(1.0) : pow(vTint, vec3(2.2))); float ao = 1.0;
  if (A.z >= 0.0 && d < 90.0) { vec3 w = vP + mod(uEye.xyz, 64.0); vec3 ag = abs(g); vec2 q = ag.y > 0.6 ? w.xz : ag.x > ag.z ? w.zy : w.xy; float fade = 1.0 - smoothstep(30.0, 90.0, d); vec2 mv = ag.y > 0.6 ? uLamps.yw : ag.x > ag.z ? uLamps.wz : uLamps.yz, qx = dFdx(q), qy = dFdy(q); qy += mv * (dot(qy, mv) < 0.0 ? -1.0 : 1.0); vec4 e = textureGrad(uDetail, vec3(q * A.w, A.z), qx * A.w * bias, qy * A.w * bias), e2 = textureGrad(uDetail, vec3(q.yx * A.w * 0.13, A.z), qx.yx * A.w * 0.13, qy.yx * A.w * 0.13); vec2 b = (e.xy - 0.5) * 2.0 * B.x * fade; vec3 tx = ag.y > 0.6 ? vec3(1, 0, 0) : ag.x > ag.z ? vec3(0, 0, 1) : vec3(1, 0, 0), ty = ag.y > 0.6 ? vec3(0, 0, 1) : vec3(0, 1, 0); n = normalize(n - tx * b.x - ty * b.y); alb *= mix(1.0, (e.z * 2.0) * mix(1.0, e2.z * 2.0, 0.45), B.y * fade); rough = clamp(rough + (e.w - 0.5) * 0.3 * fade, 0.05, 1.0); ao = mix(1.0, clamp(e.w * 1.6, 0.5, 1.0), fade * 0.7); }
  float noise = dither(gl_FragCoord.xy), open; vec3 l = uSun.xyz; vec3 c, amb = around(vP + g * 0.1, cl == 6 ? normalize(vec3(n.x, 0.8, n.z)) : n, open);
  if (cl == 6) { // leaves: they stand in all directions and let light through
    vec3 r = normalize(vec3(n.x, 0.35, n.z) + vec3(0, 0.4, 0)); float s = sunlight(vP + l * 7.0, vec3(0, 1, 0), noise), front = clamp(dot(r, l) * 0.6 + 0.4, 0.0, 1.0), back = pow(clamp(dot(-v, l), 0.0, 1.0), 4.0) * 1.2 + 0.25;
    c = alb * (uSunCol.rgb / PI * s * (front * 0.75 + back * B.z * vec3(1.05, 1.1, 0.6)) + amb * 0.8);
  } else { float nl = clamp(dot(n, l), 0.0, 1.0), gl = dot(g, l), s = nl > 0.0 && gl > -0.02 ? sunlight(vP, g, noise) : 0.0; if (cl == 7) nl = nl * 0.5 + 0.35;
    vec3 r = reflect(-v, n); float nv = clamp(dot(n, v), 0.0, 1.0); vec3 env = mirrored(r, rough * 6.0);
    c = alb * (uSunCol.rgb / PI * nl * s + amb * ao) + highlight(n, v, l, rough, f0) * uSunCol.rgb * s + env * envBrdf(f0, rough, nv) * ao * open * mix(0.3, 1.0, smoothstep(-0.1, 0.3, r.y)); }
  if (uHaze.w > 0.0) c += alb * pow(vTint * vCol.rgb, vec3(2.2)) * uHaze.w * 0.02; if (uLamps.x > 0.5) c += alb * beams(vP, n); c += lit; o = vec4(squeeze(hazed(c, vP) * uMisc.x), a); }`;
// depth only, for the shadow maps. uLight: from the world to the map
export const CAST_VS = F + `
layout(location = 0) in vec3 aPos; layout(location = 3) in vec2 aUv; layout(location = 4) in uint aElement; uniform mat4 uLight; uniform vec3 uFrom; uniform sampler2D uElements; out vec2 vUv; flat out vec4 vE, vS;
void main() { ivec2 at = ivec2(int(aElement & 255u) * 3, int(aElement >> 8)); vE = texelFetch(uElements, at, 0); vS = texelFetch(uElements, at + ivec2(2, 0), 0); vUv = aUv; vec4 q = uLight * vec4(aPos - uFrom, 1.0); gl_Position = vec4(q.xy * 2.0 - 1.0, DEPTH(q.z), 1.0); }`;
export const CAST_FS = F + TEXTURES + `in vec2 vUv; flat in vec4 vE, vS; uniform bool uHoles; void main() { if (uHoles) { int f = int(vE.w); vec2 uv = wrap(vUv, f, vS.xy); if ((f & 1) == 0 && layer(vE.x, uv, dFdx(vUv), dFdy(vUv)).a < 0.4) discard; } }`;
// ---- what comes from the game's own polygon stream: cars, people, smoke. Corners: x and y in 640 x 480, z = 1 / w; normal seen from the camera
const STREAM = `
layout(location = 0) in vec3 aPos; layout(location = 1) in vec2 aUv; layout(location = 2) in vec4 aCol; layout(location = 3) in vec4 aOfs; layout(location = 4) in vec4 aNormal; uniform vec4 uGame; // inverse scales of the game's projection
vec3 place() { float w = uGame.z / max(aPos.z, 1e-9); return transpose(mat3(uView)) * vec3((aPos.x / 320.0 - 1.0) * w * uGame.x, (1.0 - aPos.y / 240.0) * w * uGame.y, w); }
`;
export const CAR_VS = F + PLACE + STREAM + `out vec3 vP, vN; out vec4 vCol; out vec2 vUv; flat out vec4 fCol; void main() { vP = place(); vN = aNormal.w != 0.0 ? transpose(mat3(uView)) * aNormal.xyz : vec3(0.0); vCol = fCol = aCol.bgra; vUv = aUv; gl_Position = clip(vP); }`;
export const CAR_CAST_VS = F + STREAM + `uniform mat4 uLight; out vec2 vUv; void main() { vUv = aUv; vec4 q = uLight * vec4(place(), 1.0); gl_Position = vec4(q.xy * 2.0 - 1.0, DEPTH(q.z), 1.0); }`;
export const CAR_CAST_FS = F + `in vec2 vUv; uniform sampler2D uTex; uniform bool uHoles; void main() { if (uHoles && texture(uTex, vUv).a < 0.4) discard; }`;
// uKind: 0 painted body, 1 textured body, 2 wheels, driver and other parts, 3 glass, 4 thing without normals that stands beside the track, 5 smoke and dust, 6 lights, 7 marks on the ground, 8 hills on the horizon, 9 flames
export const CAR_FS = F + SKYMAP + HAZE + SHADOW + LIGHT + AROUND + `
in vec3 vP, vN; in vec4 vCol; in vec2 vUv; flat in vec4 fCol; uniform sampler2D uTex; uniform int uKind; uniform ivec4 uMode; // textured, shading, use alpha, ignore the texture's alpha
uniform vec4 uBase; uniform bool uFlat; const bool uHoles = PASS == 1; layout(location = 0) out vec4 o;
void main() {
  vec4 k = uFlat ? fCol : vCol; if (uBase.a > 0.0) k.rgb = uBase.rgb; if (uMode.z == 0) k.a = 1.0; vec4 t = vec4(1.0);
  if (uMode.x == 1) { t = texture(uTex, vUv); if (uMode.w == 1) t.a = 1.0; if (uMode.y == 0) k = t; else if (uMode.y == 1) k = vec4(k.rgb * t.rgb, t.a); else if (uMode.y == 2) k.rgb = mix(k.rgb, t.rgb, t.a); else k *= t; }
  if (uHoles) { k.a = clamp((k.a - 0.5) / max(fwidth(k.a), 0.05) + 0.5, 0.0, 1.0); }
  vec3 alb = pow(k.rgb, vec3(2.2)), v = -normalize(vP), c;
  if (uKind == 6) { o = vec4(squeeze(alb * haze(vP).a * 1.6) * min(k.a * 1.2, 1.0), 0.0); return; } // lights: as bright in the picture as in the original, but the brighter what is behind them, the less they add to it, see mixing() in scene.js
  if (uKind == 9) { o = vec4(squeeze(pow(clamp(k.rgb * 2.0 - 1.06, 0.0, 1.0), vec3(2.2)) * vec3(3.4, 1.7, 0.65) * haze(vP).a), 0.0); return; } // flames from the exhaust: the original doubles and multiplies (grey: no change); here what is brighter than grey shines
  if (uKind == 8) { vec3 q = normalize(vP), far = clearSky(normalize(vec3(q.x, 0.03, q.z))); o = vec4(squeeze((far * 0.72 + alb * (uSunCol.rgb * 0.05 + ambient(vec3(0, 1, 0)) * 0.2)) * uMisc.x), k.a); return; } // hills on the horizon
  float noise = dither(gl_FragCoord.xy), open; vec3 l = uSun.xyz;
  if (uKind == 5) { float s = sunlight(vP, vec3(0, 1, 0), noise), g = pow(clamp(dot(-v, l), 0.0, 1.0), 6.0); c = mix(alb, vec3(lum(alb)), 0.3) * (uSunCol.rgb * s * (0.2 + 0.8 * g) + around(vP, vec3(0, 1, 0), open)); float behind = uProj.z / max(NEAR(texelFetch(uNear, ivec2(gl_FragCoord.xy * 0.5), 0)).r, 1e-7) - 1.0 / gl_FragCoord.w; o = vec4(squeeze(hazed(c, vP) * uMisc.x), k.a * clamp(behind * 1.6, 0.0, 1.0)); return; }
  vec3 g = normalize(cross(dFdx(vP), dFdy(vP))); if (dot(g, v) < 0.0) g = -g; vec3 n = dot(vN, vN) > 0.1 ? normalize(vN) : g; if (dot(n, g) < 0.0) n = uKind == 3 ? -n : normalize(n - 1.02 * dot(n, g) * g);
  float s = sunlight(vP, g, noise), nl = clamp(dot(n, l), 0.0, 1.0), nv = clamp(dot(n, v), 0.02, 1.0); vec3 r = reflect(-v, n), amb = around(vP, n, open), sun = uSunCol.rgb * s; if (uLamps.x > 0.5) amb += beams(vP, n); float up = mix(0.55, 1.0, open);
  if (uKind == 4) { c = alb * (sun / PI * nl + amb); o = vec4(squeeze(hazed(c, vP) * uMisc.x), k.a); return; }
  if (uKind == 7) { c = alb * (sun / PI * nl + amb); o = vec4(squeeze(hazed(c, vP) * uMisc.x), k.a); return; }
  if (uKind == 3) { float f = fresnel(vec3(0.05), nv).x; vec3 e = mirrored(r, 0.0); c = alb * 0.25 * (sun / PI * nl + amb); float a = clamp(0.45 + f, 0.0, 1.0); c = c * (1.0 - f) + e * f * up + highlight(n, v, l, 0.12, vec3(0.05)) * sun; o = vec4(squeeze(hazed(c, vP) * uMisc.x), a); return; }
  // paint: colour with a soft shine below a clear, smooth coat
  bool part = uKind == 2; float coat = part ? 0.25 : 1.0, rough = part ? 0.55 : 0.42; vec3 f0 = mix(vec3(0.04), alb, part ? 0.0 : 0.12); float f = 0.04 + 0.96 * pow(1.0 - nv, 5.0); f *= coat;
  c = alb * (sun / PI * nl + amb) + (highlight(n, v, l, rough, f0) * sun + mirrored(r, rough * 6.0) * envBrdf(f0, rough, nv) * up);
  c = c * (1.0 - f) + mirrored(r, part ? 2.0 : 0.6) * f * up + highlight(n, v, l, 0.13, vec3(0.04)) * sun * coat;
  o = vec4(squeeze(hazed(c, vP) * uMisc.x), k.a); }`;
// ---- sky
export const LOSS_FS = HEAD + AIR + `in vec2 uv; out vec4 o; void main() { float H = sqrt(R1 * R1 - R0 * R0), rho = H * uv.y, r = sqrt(rho * rho + R0 * R0), a = R1 - r, b = rho + H, d = a + uv.x * (b - a), mu = d == 0.0 ? 1.0 : clamp((H * H - rho * rho - d * d) / (2.0 * r * d), -1.0, 1.0); vec3 t = vec3(0.0); float dt = d / 40.0; for (int i = 0; i < 40; i++) { float s = (float(i) + 0.5) * dt, h = sqrt(r * r + s * s + 2.0 * r * s * mu) - R0; vec3 ray, loss; float mie; air(h, ray, mie, loss); t += loss * dt; } o = vec4(exp(-t), 1.0); }`;
const SCATTER = AIR + `
uniform sampler2D uLoss; vec3 through(float r, float mu) { return floorAt(r, mu) > 0.0 ? vec3(0.0) : textureLod(uLoss, lossUv(r, mu), 0.0).rgb; }
float phaseR(float c) { return 3.0 / (16.0 * PI) * (1.0 + c * c); } float phaseM(float c) { const float g = 0.8; return 3.0 / (8.0 * PI) * (1.0 - g * g) * (1.0 + c * c) / ((2.0 + g * g) * pow(1.0 + g * g - 2.0 * g * c, 1.5)); }
`;
// light that has been scattered many times: x: height of the sun, y: height above the ground
export const MULTI_FS = HEAD + SCATTER + `in vec2 uv; out vec4 o; void main() { float mu = uv.x * 2.0 - 1.0, r = R0 + 0.01 + uv.y * (R1 - R0 - 0.02); vec3 sun = vec3(sqrt(max(0.0, 1.0 - mu * mu)), mu, 0.0), L = vec3(0.0), Fm = vec3(0.0);
  for (int k = 0; k < 64; k++) { float z = 1.0 - (float(k) + 0.5) / 32.0, a = float(k) * 2.39996, q = sqrt(1.0 - z * z); vec3 d = vec3(q * cos(a), z, q * sin(a)); float g = floorAt(r, d.y), len = g > 0.0 ? g : edge(r, d.y), dt = len / 20.0; vec3 T = vec3(1.0);
    for (int i = 0; i < 20; i++) { vec3 p = vec3(0, r, 0) + d * (float(i) + 0.5) * dt; float R = length(p); vec3 ray, loss; float mie; air(R - R0, ray, mie, loss); vec3 s = ray + mie, st = exp(-loss * dt), in1 = (s - s * st) / loss; Fm += T * in1; L += T * through(R, dot(p, sun) / R) * in1 / (4.0 * PI); T *= st; }
    if (g > 0.0) { vec3 p = vec3(0, r, 0) + d * g; float c = dot(normalize(p), sun); L += T * through(R0 + 0.01, c) * max(c, 0.0) * 0.25 / PI; } }
  L /= 64.0; Fm /= 64.0; o = vec4(L / (1.0 - Fm), 1.0); }`;
export const SKY_FS = HEAD + SCATTER + `in vec2 uv; out vec4 o; uniform sampler2D uMulti; uniform float uSunY, uHigh; uniform vec3 uPower, uNight; // power of the sun above the air; faint light of the sky at night
void main() { float az = clamp((uv.x * 192.0 - 0.5) / 191.0, 0.0, 1.0) * PI, y = uv.y * 2.0 - 1.0, el = sign(y) * y * y * 0.5 * PI; vec3 d = vec3(cos(el) * cos(az), sin(el), cos(el) * sin(az)), sun = vec3(sqrt(1.0 - uSunY * uSunY), uSunY, 0.0); float r = R0 + uHigh, g = floorAt(r, d.y), len = g > 0.0 ? g : edge(r, d.y), c = dot(d, sun), pr = phaseR(c), pm = phaseM(c), t = 0.0; vec3 T = vec3(1.0), L = vec3(0.0);
  for (int i = 0; i < 40; i++) { float t1 = len * sq2((float(i) + 1.0) / 40.0), dt = t1 - t; vec3 p = vec3(0, r, 0) + d * (t + dt * 0.5); t = t1; float R = length(p), m = dot(p, sun) / R; vec3 ray, loss; float mie; air(R - R0, ray, mie, loss); vec3 st = exp(-loss * dt), ms = textureLod(uMulti, vec2(m * 0.5 + 0.5, clamp((R - R0) / (R1 - R0), 0.0, 1.0)), 0.0).rgb, S = through(R, m) * (ray * pr + mie * pm) + ms * (ray + mie); L += T * (S - S * st) / loss; T *= st; }
  o = vec4(L * uPower + uNight * (0.5 + 1.6 * exp(-max(d.y, 0.0) * 5.0) * vec3(1.25, 1.0, 0.75)), 1.0); }`.replace('void main()', 'float sq2(float x) { return x * x; }\nvoid main()');
// direction of a point on a side of a cube map
const FACE = `uniform int uFace; vec3 faceDir(vec2 uv) { vec2 q = uv * 2.0 - 1.0; return normalize(uFace == 0 ? vec3(1, -q.y, -q.x) : uFace == 1 ? vec3(-1, -q.y, q.x) : uFace == 2 ? vec3(q.x, 1, q.y) : uFace == 3 ? vec3(q.x, -1, -q.y) : uFace == 4 ? vec3(q.x, -q.y, 1) : vec3(-q.x, -q.y, -1)); }`;
const CLOUD = DOME + `
uniform sampler2D uClouds0, uClouds1; // light, squeezed, and share of the sky behind that gets through
vec4 cloudMap(sampler2D map, vec3 d, float age, float unit, float lod) { vec3 way = d * 2600.0 / (max(d.y, 0.0) + 0.25); way.xz -= WIND * age; vec4 c = textureLod(map, domeUv(normalize(way)), lod); return vec4(unit * c.rgb / max(1.0 - c.rgb, 0.002), c.a); } // (moved with the wind, as things at about this distance do)
vec4 clouds(vec3 d, float lod) { return mix(cloudMap(uClouds0, d, uClouds.x, uClouds.z, lod), cloudMap(uClouds1, d, uClouds.y, uClouds.w, lod), uDome.x); }
`;
// the sky in all directions; WIDE: a little more than a side of the cube, FINE: many points for each place
const ENV = F + SKYMAP + CLOUD + FACE + `in vec2 uv; out vec4 o; vec3 look(vec2 uv) { vec3 d = faceDir((uv - 0.5) * WIDE + 0.5), c = clearSky(d); if (d.y > 0.0) { vec4 k = clouds(d, LOD); c = c * k.a + k.rgb; } return mix(c, uGround.rgb, smoothstep(0.02, -0.03, d.y)); }
void main() { vec3 c = vec3(0.0); for (int i = 0; i < FINE; i++) for (int j = 0; j < FINE; j++) c += look(uv + (vec2(i, j) + 0.5 - 0.5 * float(FINE)) / float(FINE) * dFdx(uv.x)); o = vec4(c / float(FINE * FINE), 1.0); }`;
export const ENV_FS = ENV.replaceAll('FINE', '5').replaceAll('LOD', 'max(0.0, log2(float(textureSize(uClouds0, 0).x) / 384.0))').replaceAll('WIDE', '1.0'), MIRROR_SKY_FS = ENV.replaceAll('FINE', '1').replaceAll('LOD', 'max(0.0, log2(float(textureSize(uClouds0, 0).x) / 1536.0))').replaceAll('WIDE', `${(SIDE / (SIDE - 4)).toFixed(6)}`);
// rougher and rougher mirrors: each from the next sharper one, that of the picture before
export const MIRROR_SOFT_FS = HEAD + MIRRORS + `out vec4 o; void main() { vec2 c = gl_FragCoord.xy; float l = c.x < SIDE * 1.5 ? 1.0 : c.y < SIDE * 0.5 ? 2.0 : c.y < SIDE * 0.75 ? 3.0 : 4.0, n = sizeOf(l); c = (c - cornerOf(l)) / n; if (c.x > 3.0 || c.y > 2.0) { o = vec4(0.0); return; } vec2 k = floor(c), q = (c - k - 0.5) / (0.5 - 1.0 / n); int f = int(k.x + k.y * 3.0);
  vec3 d = normalize(f == 0 ? vec3(1, -q.y, -q.x) : f == 1 ? vec3(-1, -q.y, q.x) : f == 2 ? vec3(q.x, 1, q.y) : f == 3 ? vec3(q.x, -1, -q.y) : f == 4 ? vec3(q.x, -q.y, 1) : vec3(-q.x, -q.y, -1)), t = normalize(cross(abs(d.y) < 0.9 ? vec3(0, 1, 0) : vec3(1, 0, 0), d)), b = cross(d, t), s = vec3(0.0); float w = 0.0, r = 2.4 / n; for (int i = 0; i < 12; i++) { float a = float(i) * 2.39996, m = sqrt((float(i) + 0.5) / 12.0), g = exp(-1.5 * m * m); vec3 e = d + (t * cos(a) + b * sin(a)) * m * r, x = l < 1.5 ? sharp(side(e)) : softer(side(e), l - 1.0); s += min(x, vec3(60.0)) * g; w += g; } o = vec4(s / w, 1.0); }`;
export const DIFFUSE_FS = F + FACE + `in vec2 uv; out vec4 o; uniform samplerCube uEnv; void main() { vec3 n = faceDir(uv), t = normalize(cross(abs(n.y) < 0.9 ? vec3(0, 1, 0) : vec3(1, 0, 0), n)), b = cross(n, t), L = vec3(0.0); for (int i = 0; i < 96; i++) { float u = (float(i) + 0.5) / 96.0, a = float(i) * 2.39996, r = sqrt(u); L += textureLod(uEnv, t * r * cos(a) + b * r * sin(a) + n * sqrt(1.0 - u), 0.0).rgb; } o = vec4(L / 96.0, 1.0); }`;
export const BACK_VS = F + `out vec3 vD; void main() { vec2 p = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 4.0 - 1.0; vD = transpose(mat3(uView)) * vec3(p / uProj.xy, 1.0); gl_Position = vec4(p, uProj.w > 0.5 ? 0.0 : 1.0, 1.0); }`;
export const BACK_FS = F + SKYMAP + CLOUD + `in vec3 vD; out vec4 o;
void main() { vec3 d = normalize(vD), c = clearSky(d); float m = dot(d, uSun.xyz), night = uHaze.w;
  if (night > 0.0 && d.y > 0.0) { vec3 q = d * 190.0, i = floor(q), f = fract(q) - 0.5; float h = hash13(i); if (h > 0.985) { vec3 r = vec3(hash13(i + 7.0), hash13(i + 13.0), hash13(i + 19.0)) - 0.5; c += smoothstep(0.24, 0.0, length(f - r * 0.5)) * (h - 0.985) * 66.0 * 0.06 * night * smoothstep(0.0, 0.25, d.y); } }
  float rad = uSun.w > 0.5 ? 0.99996 : 0.99998, e = fwidth(m); vec3 disc = uSunCol.rgb * (uSun.w > 0.5 ? 60.0 : 900.0); vec4 k = clouds(d, 0.0); c = c * k.a + k.rgb + disc * smoothstep(rad - e, rad + e, m) * k.a * k.a * k.a; c = mix(c, clearSky(normalize(vec3(d.x, max(d.y, 0.035), d.z))), smoothstep(0.02, -0.01, d.y)); c = mix(c, uGround.rgb * 0.8, smoothstep(-0.015, -0.1, d.y)); o = vec4(squeeze(c * uMisc.x), 1.0); }`; // below: colour of the ground, for the hairline gaps between the polygons of the track
// ---- the finished picture
export const TONE = `
// AgX after Troy Sobotka, polynomial by Benjamin Wrensch: bright colours fade to white as on film. Then a little more contrast and colour
vec3 agx(vec3 c) { const mat3 A = mat3(0.842479062253094, 0.0423282422610123, 0.0423756549057051, 0.0784335999999992, 0.878468636469772, 0.0784336, 0.0792237451477643, 0.0791661274605434, 0.879142973793104), B = mat3(1.19687900512017, -0.0528968517574562, -0.0529716355144438, -0.0980208811401368, 1.15190312990417, -0.0980434501171241, -0.0990297440797205, -0.0989611768448433, 1.15107367264116);
  c = clamp((log2(max(A * c, 1e-10)) + 12.47393) / 16.5, 0.0, 1.0); vec3 x2 = c * c, x4 = x2 * x2; c = 15.5 * x4 * x2 - 40.14 * x4 * c + 31.96 * x4 - 6.868 * x2 * c + 0.4298 * x2 + 0.1191 * c - 0.00232;
  c = pow(max(c, 0.0), vec3(1.22)); float l = dot(c, vec3(0.2126, 0.7152, 0.0722)); c = l + 1.28 * (c - l); return clamp(B * c, 0.0, 1.0); }
`;
export const FINAL_FS = F + TONE + `in vec2 uv; out vec4 o; uniform sampler2D uPicture, uBloom; uniform float uGlow, uGain;
// from the size at which the scene was drawn to that of the screen: Catmull-Rom over 4 x 4 points, kept between the four nearest ones; then a little sharper
vec3 enlarged(vec2 u) { vec2 n = vec2(textureSize(uPicture, 0)), x = u * n, c = floor(x - 0.5) + 0.5, f = x - c, w0 = f * (-0.5 + f * (1.0 - 0.5 * f)), w1 = 1.0 + f * f * (-2.5 + 1.5 * f), w2 = f * (0.5 + f * (2.0 - 1.5 * f)), w3 = f * f * (-0.5 + 0.5 * f), w = w1 + w2, p0 = (c - 1.0) / n, p3 = (c + 2.0) / n, p = (c + w2 / w) / n;
  vec3 m = texture(uPicture, p).rgb, a = texture(uPicture, vec2(p.x, p0.y)).rgb, b = texture(uPicture, vec2(p0.x, p.y)).rgb, d = texture(uPicture, vec2(p3.x, p.y)).rgb, e = texture(uPicture, vec2(p.x, p3.y)).rgb; vec4 r = vec4(m, 1.0) * w.x * w.y + vec4(a, 1.0) * w.x * w0.y + vec4(b, 1.0) * w0.x * w.y + vec4(d, 1.0) * w3.x * w.y + vec4(e, 1.0) * w.x * w3.y; vec3 low = min(m, min(min(a, b), min(d, e))), high = max(m, max(max(a, b), max(d, e))); return clamp(r.rgb / r.a + (m * 4.0 - a - b - d - e) * uGain, low, high); }
void main() { vec4 g = texture(uBloom, uv); vec3 c = unsqueeze(enlarged(uv)); c = mix(c, g.rgb, uGlow) * g.a; vec2 q = uv - 0.5; c *= 1.0 - dot(q, q) * 0.45; c = agx(c); c += (dither(gl_FragCoord.xy + 17.0) - 0.5) / 128.0; o = vec4(c, 1.0); }`;

// ---- things near and far at half size, for the shade in corners and for soft smoke
export const NEAR_VS = F + PLACE + `layout(location = 0) in vec3 aPos; layout(location = 3) in vec2 aUv; layout(location = 4) in uint aElement; uniform sampler2D uElements; out vec2 vUv; flat out vec4 vE, vS; void main() { ivec2 at = ivec2(int(aElement & 255u) * 3, int(aElement >> 8)); vE = texelFetch(uElements, at, 0); vS = texelFetch(uElements, at + ivec2(2, 0), 0); vUv = aUv; gl_Position = clip(aPos - uEye.xyz); }`;
export const CAR_NEAR_VS = F + PLACE + STREAM + `out vec2 vUv; void main() { vUv = aUv; gl_Position = clip(place()); }`;
// after Jimenez et al., "Practical Realtime Strategies for Accurate Indirect Occlusion": how far the sky is covered by what is near, along two lines through each point
export const CORNER_FS = F + `in vec2 uv; out vec4 o; uniform sampler2D uNear; vec3 at(vec2 u) { float z = uProj.z / max(NEAR(textureLod(uNear, u, 0.0)).r, 1e-7); return vec3((u * 2.0 - 1.0) / uProj.xy, 1.0) * z; }
void main() { vec2 px = uSize.zw * 2.0; vec3 P = at(uv); if (P.z > 160.0) { o = vec4(1.0); return; } vec3 r = at(uv + vec2(px.x, 0)) - P, l = P - at(uv - vec2(px.x, 0)), t = at(uv + vec2(0, px.y)) - P, b = P - at(uv - vec2(0, px.y)); vec3 dx = abs(r.z) < abs(l.z) ? r : l, dy = abs(t.z) < abs(b.z) ? t : b, N = normalize(cross(dy, dx)); if (dot(N, P) > 0.0) N = -N; vec3 V = -normalize(P);
  float R = clamp(P.z * 0.07, 0.55, 4.0), size = min(R / P.z * uProj.y * 0.5, 0.22); ivec2 c = ivec2(gl_FragCoord.xy) & 3; float n1 = float((c.x * 4 + c.y * 9 + (c.x ^ c.y) * 5) & 15) / 16.0, n2 = float((c.y * 7 + c.x * 5) & 15) / 16.0, vis = 0.0; vec2 asp = vec2(uSize.y / uSize.x, 1.0);
  for (int s = 0; s < 2; s++) { float a = (float(s) + n1) * PI * 0.5; vec2 w = vec2(cos(a), sin(a)); vec3 D = vec3(w, 0.0), ax = normalize(cross(D, V)), pn = N - ax * dot(N, ax), od = D - V * dot(D, V); float ln = max(length(pn), 1e-4), cn = clamp(dot(pn, V) / ln, 0.0, 1.0), g = sign(dot(od, pn)) * acos(cn); for (int k = 0; k < 2; k++) { float e = k == 0 ? -1.0 : 1.0, low = cos(g + e * PI * 0.5), h = low; for (int i = 0; i < 4; i++) { float q = (float(i) + n2 + 0.15) / 4.0; q *= q; vec3 S = at(uv + e * w * asp * (q * size + px.y * 1.2)) - P; float d = length(S), f = clamp(1.0 - d * d / (R * R), 0.0, 1.0); h = max(h, mix(low, dot(S / max(d, 1e-4), V), f)); } float x = g + clamp(e * acos(clamp(h, -1.0, 1.0)) - g, -PI * 0.5, PI * 0.5); vis += ln * (cn + 2.0 * x * sin(g) - cos(2.0 * x - g)) * 0.25; } }
  vis = clamp(vis * 0.5, 0.0, 1.0); o = vec4(mix(pow(vis, 1.35), 1.0, smoothstep(90.0, 160.0, P.z))); }`;
export const SMOOTH_FS = F + `in vec2 uv; out vec4 o; uniform sampler2D uRaw, uNear; void main() { ivec2 c = ivec2(gl_FragCoord.xy), m = textureSize(uRaw, 0) - 1; float z = uProj.z / max(NEAR(texelFetch(uNear, c, 0)).r, 1e-7), s = 0.0, w = 0.0; for (int y = -2; y < 2; y++) for (int x = -2; x < 2; x++) { ivec2 q = clamp(c + ivec2(x, y), ivec2(0), m); float d = uProj.z / max(NEAR(texelFetch(uNear, q, 0)).r, 1e-7), k = max(0.02, 1.0 - abs(d / z - 1.0) * 24.0); s += texelFetch(uRaw, q, 0).r * k; w += k; } o = vec4(s / w); }`;
// ---- surroundings as the car's paint mirrors them: the track once more, simply lit, on the sides of a cube
export const MIRROR_VS = F + `layout(location = 0) in vec3 aPos; layout(location = 1) in vec4 aNormal; layout(location = 2) in vec4 aCol; layout(location = 3) in vec2 aUv; layout(location = 4) in uint aElement; uniform sampler2D uElements; uniform vec3 uFrom; uniform int uFace; out vec3 vP, vN; out vec2 vUv; flat out vec4 vE, vS;
void main() { ivec2 at = ivec2(int(aElement & 255u) * 3, int(aElement >> 8)); vE = texelFetch(uElements, at, 0); vS = texelFetch(uElements, at + ivec2(2, 0), 0); vP = aPos - uEye.xyz; vN = aNormal.xyz; vUv = aUv; vec3 d = aPos - uFrom; vec3 q = uFace == 0 ? vec3(-d.z, -d.y, d.x) : uFace == 1 ? vec3(d.z, -d.y, -d.x) : uFace == 2 ? vec3(d.x, d.z, d.y) : uFace == 3 ? vec3(d.x, -d.z, -d.y) : uFace == 4 ? vec3(d.x, -d.y, d.z) : vec3(-d.x, -d.y, -d.z); const float n = 0.4; q.xy *= ${(1 - 4 / SIDE).toFixed(6)}; gl_Position = vec4(q.xy, uProj.w > 0.5 ? n : q.z - 2.0 * n, q.z); }`;
export const MIRROR_FS = F + SKYMAP + HAZE + SHADOW + LIGHT + AROUND.replace(MIRRORS, '').replace('corner()', '1.0').replace(/uniform sampler2D uOcclusion.*\nfloat corner.*\n/, '') + TEXTURES + `in vec3 vP, vN; in vec2 vUv; flat in vec4 vE, vS; layout(location = 0) out vec4 o; uniform bool uHoles; void main() { int f = int(vE.w); vec2 uv = wrap(vUv, f, vS.xy); vec4 t = layer(uHaze.w > 0.5 ? vE.y : vE.x, uv, dFdx(vUv) * 1.5, dFdy(vUv) * 1.5); if (uHoles && (f & 1) == 0 && t.a < 0.5) discard; vec3 n = normalize(vN); float open, s = sunlight(vP, n, 0.5); vec3 c = t.rgb * (uSunCol.rgb / PI * s * clamp(int(vE.z) == 6 ? 0.55 : abs(dot(n, uSun.xyz)), 0.0, 1.0) + around(vP, n.y < -0.3 ? -n : n, open)); if (vE.y != vE.x) c += t.rgb * smoothstep(0.08, 0.5, lum(t.rgb)) * uHaze.w * 0.22; if (uLamps.x > 0.5) c += t.rgb * beams(vP, n); o = vec4(hazed(c, vP), 1.0); }`;
// ---- glow around bright things: the picture made smaller three times by 4, then put together again; and light that the air scatters between shadows
export const SMALL_FS = F + `in vec2 uv; out vec4 o; uniform sampler2D uSource; uniform bool uFirst; vec3 get(vec2 u) { vec3 c = textureLod(uSource, u, 0.0).rgb; if (uFirst) { c = unsqueeze(c); c /= 1.0 + lum(c) * 0.04; } return c; }
void main() { vec2 p = 1.0 / vec2(textureSize(uSource, 0)); vec4 a = vec4(0.0); for (int j = 0; j < 4; j++) for (int i = 0; i < 4; i++) { vec2 d = vec2(i, j) * 2.0 - 3.0; float w = exp(-dot(d, d) * 0.085); a += vec4(get(uv + p * d), 1.0) * w; } o = vec4(a.rgb / a.a, 1.0); }`;
export const LARGE_FS = F + SHADOW + `in vec2 uv; out vec4 o; uniform sampler2D uGlow0, uGlow1, uGlow2, uNear; uniform vec4 uShafts;
vec3 smoothly(sampler2D t, vec2 u) { vec2 n = vec2(textureSize(t, 0)), x = u * n - 0.5, f = fract(x); x -= f; vec2 a = f * f, b = a * f, w0 = (1.0 - f) * (1.0 - f) * (1.0 - f) / 6.0, w1 = (4.0 - 6.0 * a + 3.0 * b) / 6.0, w3 = b / 6.0, w2 = 1.0 - w0 - w1 - w3, s0 = w0 + w1, s1 = w2 + w3, h0 = (x - 0.5 + w1 / s0) / n, h1 = (x + 1.5 + w3 / s1) / n; return (textureLod(t, h0, 0.0).rgb * s0.x + textureLod(t, vec2(h1.x, h0.y), 0.0).rgb * s1.x) * s0.y + (textureLod(t, vec2(h0.x, h1.y), 0.0).rgb * s0.x + textureLod(t, h1, 0.0).rgb * s1.x) * s1.y; }
void main() { vec3 near = smoothly(uGlow1, uv), wide = smoothly(uGlow2, uv), c = textureLod(uGlow0, uv, 0.0).rgb * 0.34 + near * 0.34 + wide * 0.32; float share = 0.0;
  // as the eye does: large dark parts of the picture are brightened, large bright parts darkened a little
  float gain = clamp(pow(0.3 / (lum(near * 0.4 + wide * 0.6) + 0.015), 0.26 * uShafts.y), 0.8, 1.7);
  // how much of the light in the air on the way to what is seen there comes from the sun directly
  if (uShafts.x > 0.0) { vec3 v = transpose(mat3(uView)) * vec3((uv * 2.0 - 1.0) / uProj.xy, 1.0); float z = min(uProj.z / max(NEAR(textureLod(uNear, uv, 0.0).r), 1e-7), 170.0), j = dither(gl_FragCoord.xy), k = pow(clamp(dot(normalize(v), uSun.xyz), 0.0, 1.0), 6.0); k = max(k * uShafts.x - 0.003, 0.0); if (k > 0.0) { float s = 0.0; for (int i = 0; i < 14; i++) { float q = (float(i) + j) / 14.0; s += bySun(v * z * q, vec3(0.0), 0.5); } share = s / 14.0 * (1.0 - exp(-z * 0.006)) * k; } }
  o = vec4(c + uSunCol.rgb * (share * uMisc.x / uShafts.z), gain); }`;
