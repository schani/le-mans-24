import { BOWL, CLEAR, TAIL } from './lamps.js';
import { FENCE, WALLS } from './trackside.js';
// The programs of the new graphics, see scene.js. Shared parts are in glsl.js.
import { PANELS, PANEL_PAINT, LENS, LENS_PAINT, WEATHER } from './bodywork.js';
import { HEAD, FRAME, COMMON, PLACE, AIR, SKYMAP, HAZE, SHADOW, LIGHT, MIRRORS, SIDE } from './glsl.js'; import { VOLUME } from './surround.js'; import { DOME } from './clouds.js'; import { COAT } from './paint.js'; import { ROOMS } from './rooms.js'; import { WEAR } from './wear.js';
const HF = HEAD + FRAME; export const F = HF + COMMON;
// light from everywhere but the sun: sky and ground as far as they can be seen from here, light of the lamps at night; amb: with the share of it that arrives in x
export const BEAMS = `
// lights of the cars: two beams of the player's car, one of each car nearby, red light behind them
vec3 beams(vec3 p, vec3 n) { vec3 c = vec3(0.0); int k = int(uLamps.x); for (int i = 0; i < k; i++) { vec4 at = uLamp[i * 3], to = uLamp[i * 3 + 1]; vec3 d = p - at.xyz; float r2 = dot(d, d); if (r2 > at.w * at.w) continue; float dt = dot(d, to.xyz); if (to.w > 1.5) { if (dt < 0.0 && dt * dt >= 0.01 * r2) continue; } else if (to.w > 0.5) { if (dt <= 0.0 || dt * dt <= 0.25 * r2) continue; } float ir = inversesqrt(max(r2, 1e-8)), r = r2 * ir, nd = dot(n, -d) * ir; if (nd <= -0.1112) continue; float f = clamp(nd * 0.9 + 0.1, 0.0, 1.0) * sq(1.0 - r / at.w) / (r2 + (to.w == 1.0 ? 170.0 : to.w == 1.25 ? 600.0 : to.w > 1.5 ? 4.0 : 1.5)); if (to.w > 1.5) f *= smoothstep(-0.1, 0.95, dt * ir); else if (to.w > 0.5) { float m = dt * ir; f *= smoothstep(0.86, 0.998, m) * 0.9 + 0.1 * smoothstep(0.5, 0.95, m); } c += uLamp[i * 3 + 2].rgb * f; } return c / PI; }
`;
export const AROUND = VOLUME + MIRRORS + `
#define CORNER corner()

uniform sampler2D uOcclusion, uNear; // shade in corners and depth, worked out at half the size of the picture; how far away things are there
float corner() { if (gl_FragCoord.w < 0.006) return 1.0; vec2 q = gl_FragCoord.xy * 0.5 - 0.5; ivec2 c = ivec2(floor(q)), m = textureSize(uOcclusion, 0) - 1, c0 = clamp(c, ivec2(0), m), c1 = clamp(c + 1, ivec2(0), m); vec2 f = q - vec2(c); vec4 k = vec4((1.0 - f.x) * (1.0 - f.y), f.x * (1.0 - f.y), (1.0 - f.x) * f.y, f.x * f.y) + 0.02; vec2 t0 = texelFetch(uOcclusion, c0, 0).rg, t1 = texelFetch(uOcclusion, ivec2(c1.x, c0.y), 0).rg, t2 = texelFetch(uOcclusion, ivec2(c0.x, c1.y), 0).rg, t3 = texelFetch(uOcclusion, c1, 0).rg; vec4 a = vec4(t0.x, t1.x, t2.x, t3.x), d = vec4(t0.y, t1.y, t2.y, t3.y), w = k / (0.01 + abs(d * gl_FragCoord.w - 1.0)); return dot(a, w) / dot(w, vec4(1.0)); }
vec3 around(vec3 p, vec3 n, out float open) { vec3 c = cell(p); open = skyShare(textureLod(uVolumeMap, c, 0.0), n); vec3 e = ambient(n) * mix(vec3(0.16, 0.14, 0.12), vec3(1.0), open); if (uHaze.w > 0.0) e += textureLod(uLampMap, c, 0.0).rgb * uHaze.w * (0.55 + 0.45 * n.y); float k = CORNER; open *= k; return e * k; }
${BEAMS}`;
// ---- materials. Classes: see materials.js. Two rows per class: roughness, reflectance, layer of the detail texture (-1: none), repeats of it per metre | strength of its bumps, of its shades, light that shines through, coat

export const MATERIALS = `
const vec4 MA[14] = vec4[14](vec4(0.75, 0.04, -1, 0), vec4(0.6, 0.045, 0, 0.8), vec4(0.9, 0.03, 1, 0.4), vec4(0.92, 0.03, 2, 0.4), vec4(0.6, 0.045, 3, 0.5), vec4(0.8, 0.04, 3, 0.3), vec4(0.85, 0.03, -1, 0), vec4(0.85, 0.03, -1, 0), vec4(0.42, 0.25, -1, 0), vec4(0.35, 0.045, -1, 0), vec4(0.6, 0.04, -1, 0), vec4(0.85, 0.04, 3, 0.4), vec4(0.7, 0.04, -1, 0), vec4(0.08, 0.02, -1, 0));
const vec4 MB[14] = vec4[14](vec4(0), vec4(0.16, 0.5, 0, 0), vec4(0.5, 0.7, 0, 0), vec4(0.55, 0.6, 0, 0), vec4(0.25, 0.4, 0, 0), vec4(0.35, 0.45, 0, 0), vec4(0, 0, 0.55, 0), vec4(0, 0, 0.2, 0), vec4(0), vec4(0), vec4(0), vec4(0.6, 0.5, 0, 0), vec4(0), vec4(0));
`;
// ---- the track
export const TRACK_VS = F + PLACE + `
layout(location = 0) in vec3 aPos; layout(location = 1) in vec4 aNormal; layout(location = 2) in vec4 aCol; layout(location = 3) in vec2 aUv; layout(location = 4) in uint aElement; layout(location = 6) in vec2 aLine; layout(location = 9) in vec2 aBank; layout(location = 7) in vec4 aWorn;
uniform sampler2D uElements; out vec3 vP, vN; out vec4 vCol, vWorn; out vec2 vUv, vLine, vBank; flat out vec4 vE, vS, vR; flat out vec3 vTint; // vLine, vWorn: see wear() in wear.js
void main() { vBank = aBank * 0.001; vLine = aLine; vWorn = aWorn; ivec2 at = ivec2(int(aElement & 255u) * 4, int(aElement >> 8)); vE = texelFetch(uElements, at, 0); vec4 c = texelFetch(uElements, at + ivec2(1, 0), 0); vS = texelFetch(uElements, at + ivec2(2, 0), 0);
  vR = texelFetch(uElements, at + ivec2(3, 0), 0); vP = aPos - uEye.xyz; vN = aNormal.xyz; vCol = aCol; vTint = c.rgb; vUv = aUv; vTint = pow(vTint, vec3(2.2)); gl_Position = clip(vP); }`;
// texture of an element: vE: number of the texture by day and by night, class, flags (1: opaque, 2 and 4: clamped, 8 and 16: mirrored, 32: soft edges); vS: size of the original texture, factor of the baked light
export const TEXTURES = `
uniform sampler2DArray uTex0, uTex1, uTex2, uTex3;
vec4 layer(float id, vec2 uv, vec2 dx, vec2 dy) { int k = int(id) >> 9; vec3 c = vec3(uv, float(int(id) & 511)); if (k == 0) return textureGrad(uTex0, c, dx, dy); if (k == 1) return textureGrad(uTex1, c, dx, dy); if (k == 3) return textureGrad(uTex3, c, dx, dy); return textureGrad(uTex2, c, dx, dy); }
// size: in texels of the level that will be read. Clamped and mirrored textures keep half a texel away from their rims, or the opposite rim would show
// that level: the card reads up to 16 places along the longer axis of a point's footprint, so the shorter axis counts. (With the longer one, a line at the rim of a texture would vanish at a flat angle.) And half of what that axis itself reaches towards the rim is kept free too
vec2 level(float id, vec2 dx, vec2 dy) { float S = float(256 << min(int(id) >> 9, 2)); dx *= S; dy *= S; float a = dot(dx, dx), b = dot(dy, dy); vec2 far = abs(a > b ? dx : dy); a = sqrt(max(max(a, b), 1e-9)); return S / (exp2(ceil(max(0.0, log2(max(a / 16.0, abs(dx.x * dy.y - dx.y * dy.x) / a)) + 0.2))) + far); }
vec2 wrap(vec2 uv, int f, vec2 size) { vec2 h = min(0.5 / size, 0.5); if ((f & 10) != 0) uv.x = clamp((f & 2) != 0 ? uv.x : 1.0 - abs(1.0 - mod(uv.x, 2.0)), h.x, 1.0 - h.x); if ((f & 20) != 0) uv.y = clamp((f & 4) != 0 ? uv.y : 1.0 - abs(1.0 - mod(uv.y, 2.0)), h.y, 1.0 - h.y); return uv; }
`;
// weather.js depth(): the tyres and both wet passes sample the same two tiles.
export const HOLLOWS = `
uniform sampler2D uHollows;
float poolDepth(vec2 p, float lane) {
  float h = 0.62 * textureLod(uHollows, p / 64.0, 0.0).r + 0.38 * textureLod(uHollows, mat2(0.8,-0.6,0.6,0.8) * p / 23.0, 0.0).r;
  return max(0.0, h - (1.0 - 0.36 * uRain.z)) * 25.0 * (1.0 - 0.5 * lane * uRain.w);
}
`;
// kind: 0 full (used by holes+rooms, glass, solid+rooms, wet), 1 road-only, 2 grass-only, 3 other solid without rooms, 4 holes without rooms
const trackFs = kind => F + (kind === 0 ? HOLLOWS : '') + (kind === 0 || kind === 3 || kind === 4 ? FENCE + WALLS : '') + (kind === 0 || kind === 1 ? COAT : '') + SKYMAP + HAZE + SHADOW + LIGHT + AROUND + TEXTURES + MATERIALS + (kind === 0 || kind === 1 ? WEAR : '') + (kind === 0 ? ROOMS : '') + (kind ? `\nconst int PASS = ${kind === 4 ? 1 : 0};\n#define TRACK_KIND ${kind}\n` : '\n#define TRACK_KIND 0\n') + `
in vec3 vP, vN; in vec4 vCol, vWorn; in vec2 vUv, vLine, vBank; flat in vec4 vE, vS, vR; flat in vec3 vTint; uniform sampler2DArray uDetail; // PASS (defined in scene.js) 0: solid, 1: with holes, 2: see-through
layout(location = 0) out vec4 o;
void main() {
  int flags = int(vE.w);
#if TRACK_KIND == 1
  const int cl = 1;
#elif TRACK_KIND == 2
  const int cl = 2;
#else
  int cl = int(vE.z);
#endif
  vec2 uvx = dFdx(vUv), uvy = dFdy(vUv); float bias = uMisc.w; vec2 dx = uvx * bias, dy = uvy * bias;
  vec3 dpx = dFdx(vP), dpy = dFdy(vP); float d2 = dot(vP, vP), id = inversesqrt(max(d2, 1e-12)), d = d2 * id; vec3 v = -vP * id, g = normalize(cross(dpx, dpy)); if (dot(g, v) < 0.0) g = -g; vec3 n = normalize(vN); if (dot(n, g) < 0.0) n = -n;
#if TRACK_KIND == 0
  bool isFence = PASS == 2 && cl == 8 && vR.x < 0.0; vec2 wire = isFence ? fence(vUv, -vR.x, false) : vec2(0.0); if (isFence && wire.x <= 0.0005) discard; // (between the wires: nothing)
#endif
#if TRACK_KIND == 1 || TRACK_KIND == 2
  const bool skipTex = false;
  vec2 uv = (flags & 30) != 0 ? wrap(vUv, flags, level(vE.x, dx, dy)) : vUv;
  vec4 t = layer(vE.x, uv, dx, dy);
#else
  bool skipTex = (PASS == 0 && (flags & 65) == 1 && ((cl == 3 && vR.x > 16.5) || (cl == 7 && vR.x > 0.5))) || (PASS == 2 && cl == 8 && vR.x < 0.0);
  vec2 uv = (!skipTex || (cl == 3 && vR.x > 16.5) || (vE.y != vE.x && uHaze.w > 0.0)) && (flags & 30) != 0 ? wrap(vUv, flags, level(vE.x, dx, dy)) : vUv;
  vec4 t = skipTex ? vec4(0.0, 0.0, 0.0, 1.0) : layer(vE.x, uv, dx, dy);
#endif
  vec3 lit = vec3(0.0);
  if (vE.y != vE.x && uHaze.w > 0.0) { vec4 nt = layer(vE.y, uv, dx, dy); lit = nt.rgb * smoothstep(0.08, 0.5, lum(nt.rgb)) * uHaze.w * 0.22; }
  float solid = t.a; if ((flags & 1) != 0) t.a = 1.0; // (of the asphalt: bare road, see paint.js)
  float a = t.a;
#if TRACK_KIND == 0 || TRACK_KIND == 4
  if (PASS == 1) { float mip = max(0.5 * log2(max(max(dot(dx * vS.xy, dx * vS.xy), dot(dy * vS.xy, dy * vS.xy)), 1e-9)), 0.0); a = clamp((t.a * (1.0 + 0.2 * mip) - 0.5) / max(fwidth(t.a), 0.02) + 0.5, 0.0, 1.0); }
#endif
  vec4 A = MA[cl], B = MB[cl]; float rough = A.x; vec3 f0 = vec3(A.y), baked = pow(vCol.rgb, vec3(2.2)); vec3 tone = mix(vec3(1.0), min(baked * vS.z, 1.6), 0.75) * (vS.w > 0.5 ? vec3(1.0) : vTint), alb = t.rgb * tone; float ao = 1.0;
#if TRACK_KIND == 0 || TRACK_KIND == 2 || TRACK_KIND == 4
  if (cl == 2) alb *= turf(t.rgb);
#endif
#ifdef WET
  float film = uRain.y, stripeWet = 0.0, roadLane = 0.0, roadReturn = 1.0;
#endif
#if TRACK_KIND == 0 || TRACK_KIND == 1
  if (cl == 1 && PASS == 0) { // the road: stones, cracks, repairs, rubber, dust
    vec3 w3 = vP + mod(uEye.xyz, 320.0); vec2 q = w3.xz, mv = uLamps.yw, qx = dpx.xz, qy = dpy.xz; qy += mv * (dot(qy, mv) < 0.0 ? -1.0 : 1.0); float near = 1.0 - smoothstep(16.0, 70.0, d), far = log2(max(d * d * uSize.w * 60.0 / (abs(vP.y) + 0.3), 1e-3));
    vec4 wear = textureGrad(uDetail, vec3(q * 0.1, 4), qx * 0.1, qy * 0.1), big = textureLod(uDetail, vec3(q.yx * 0.025 + 0.37, 4), far - 1.0);
    int side = int(vR.x) & 7, code = int(vR.x) >> 5; bool v2 = (int(vR.x) & 8) != 0; float x = v2 ? uv.y : uv.x, lat = side == 0 ? 3.0 + 3.0 * big.b : (side == 1 || side == 3 ? x : 1.0 - x) * vR.y; vec2 way = vBank.x + vBank.y > 1.0 ? vec2(vBank.x, vLine.y) : vec2(lat, (v2 ? vUv.x : vUv.y) * vR.z);
    float share = code > 0 && (flags & 1) != 0 ? 1.0 - solid : 0.0, paint = 0.0;
    if (share > 0.0) { float mip = max(0.5 * log2(max(max(dot(dx * vS.xy, dx * vS.xy), dot(dy * vS.xy, dy * vS.xy)), 1e-9)), 0.0); paint = painted(1.0 - share, mip); }
    vec3 box = boxes(vP.xz + uEye.xz, d); float known = smoothstep(0.5, 0.8, vWorn.w), dust = side == 0 ? 0.0 : smoothstep(0.55, 0.0, lat) * (0.35 + 0.5 * wear.b);
    vec4 st = (near > 0.0 || paint > 0.0 || dust > 0.0 || box.x > 0.0 || box.y > 0.0 || (known > 0.0 && abs(vLine.x) < 5.0 && max(vWorn.x, vWorn.y * 0.45) > 1e-4)) ? textureGrad(uDetail, vec3(q * 0.8, 0), qx * 0.8 * bias, qy * 0.8 * bias) : vec4(0.5);
    vec2 strip = joint(vBank, d, st.w - 0.5, wear.b - 0.5);
    float line = side == 0 ? 0.35 : smoothstep(0.8, 2.6, lat) * (1.0 - 0.65 * known);
    const vec2 THIN = vec2(0.16, 1.0 / 270.0); float streaks = line > 0.0 || box.z > 0.0 ? textureLod(uDetail, vec3(way * THIN, 4), max(far - 2.0, 0.0)).b : 0.0;
    float laid = 0.0, seam = 0.0; if (side != 0) { const vec2 LAID = vec2(0.060, 3.0 / 270.0); laid = textureLod(uDetail, vec3(way * LAID, 4), max(far - 1.0, 0.0)).g; float soft = max(0.03, fwidth(laid)); seam = 1.0 - smoothstep(0.02, 0.02 + soft, abs(laid - 0.5)); laid = smoothstep(0.5 - soft, 0.5 + soft, laid); }
    vec3 marks = mix(coat(code) * tone, alb, smoothstep(0.6, 0.95, share)); /* (where road and paint share a point, the texture has the colour of the road only) */ float chips = smoothstep(0.1, 0.34, st.w * 0.45 + big.b * 0.35 + wear.b * 0.35 - 0.12); paint *= mix(1.0, 0.35 + 0.65 * chips, near);
    float stripe = max(box.x, box.y) * (0.65 + 0.35 * chips);
    marks = mix(marks, mix(vec3(0.74, 0.72, 0.64), vec3(0.86, 0.51, 0.045), box.y) * tone, step(paint, stripe)); paint = max(paint, stripe);
    float rubber = line * smoothstep(0.35, 0.75, streaks * 0.8 + 0.25 * big.b), tar = max(wear.r * 0.6 * (1.0 - laid), seam * 0.35) * (1.0 - smoothstep(25.0, 90.0, d));
    vec3 grey = mix(vec3(lum(alb)), alb, 0.42) * vec3(0.98, 0.99, 1.02) * 0.62; grey *= mix(1.0, st.z * 2.0, 0.85 * near) * (0.72 + 0.56 * big.b) * (0.84 + 0.32 * wear.b); grey *= 1.0 - 0.34 * rubber - box.z * (0.24 + 0.42 * streaks); grey *= 1.0 - 0.18 * laid - 0.39 * strip.x + 0.095 * strip.y; grey *= 1.0 - 0.62 * tar; grey = mix(grey, vec3(0.21, 0.165, 0.115) * (0.6 + 0.8 * st.z), dust * 0.55 * (1.0 - paint)); alb = mix(grey, marks * (0.8 + 0.25 * st.z), paint);
    rough = mix(0.86, 0.74, rubber * 0.8) + (st.w - 0.5) * 0.2 * near; rough = mix(rough, 0.6, max(paint * 0.6, step(0.5, tar) * tar)); vec2 b = (st.xy - 0.5) * 0.42 * near * (1.0 - 0.6 * paint);
#ifdef WET
    roadLane = known * (1.0 - smoothstep(1.2, 3.2, abs(vLine.x)));
    film *= 1.0 - uRain.w * (0.35 + 0.65 * roadLane);
    // The film throws a beam forward. Only the tops of the stones light up
    // towards the driver, and disappear altogether in standing water.
    if (uLamps.x > 0.5) {
      float exposed = smoothstep(0.56,0.78,st.w) * near;
      roadReturn = mix(1.0, 0.14 + exposed*0.24, smoothstep(0.0,0.58,film));
    }
    stripeWet = paint; a = 1.0 - paint; b *= 1.0 - 0.72 * film;
#endif
    n = normalize(n - vec3(b.x, 0.0, b.y)); ao = mix(1.0, clamp(st.w * 1.6, 0.55, 1.0), near * 0.7);
    if (known > 0.0) { // what the race cars leave: rubber on their line, black marks where they brake, crumbs beside the line, and leaves
      vec2 px = fwidth(vLine); float off = abs(vLine.x), worn = 0.0;
      if (off < 9.0) { float run = textureLod(uDetail, vec3(vLine * vec2(0.23, 1.0 / 270.0) + 0.3, 4), max(far - 2.0, 0.0)).b * 0.65 + textureLod(uDetail, vec3(vLine * vec2(0.9, 4.0 / 270.0), 4), max(far - 1.0, 0.0)).g * 0.35; worn = known * groove(vLine, vWorn.xy, run); }
      float black = known * (off < 5.0 ? skids(vLine, vWorn.xy, px) : 0.0);
      alb *= 1.0 - 0.62 * worn; alb = mix(alb, vec3(0.011, 0.011, 0.012), min(black * (0.75 + 0.6 * st.z), 0.96) * (1.0 - 0.35 * paint)); rough = mix(rough, 0.62, max(worn * 0.6, black * 0.7)); alb *= 1.0 + 0.10 * smoothstep(3.0, 7.0, off);
      if (d < 34.0) { float point = d / (uProj.y * uSize.y * 0.5), wide = max(point, length(qy)), calm = 1.0 - smoothstep(0.006, 0.03, length(mv) / d);
        float many = smoothstep(1.7, 2.9, off) * smoothstep(8.0, 4.0, off) * (0.12 + 0.88 * vWorn.y) * calm * (1.0 - smoothstep(9.0, 20.0, d)); if (many > 0.01) { vec2 c = floor(q / 0.045), f = q - (c + 0.5) * 0.045; float h = hash12(c), e = hash12(c + 19.0); f = (f - (vec2(e, fract(e * 13.0)) - 0.5) * 0.022) * vec2(1.0, 0.6 + 0.8 * fract(e * 53.0)); alb = mix(alb, vec3(0.016), 0.8 * step(h, 0.55 * many * smoothstep(0.42, 0.75, wear.b)) * cover(length(f), 0.002 + 0.007 * sq(fract(e * 37.0)), max(point, 0.003))); }
        float often = vWorn.z * (side == 0 ? 0.16 : 0.03 + 0.55 * smoothstep(2.8, 0.2, lat)) * (1.0 - 0.8 * exp(-off * off / 9.0)); if (often > 0.004) { vec2 l = leaf(q, often, wide * 1.2) * vec2(1.0 - smoothstep(20.0, 34.0, d), 1.0); vec3 hue = l.y < 0.4 ? vec3(0.21, 0.115, 0.035) : l.y < 0.75 ? vec3(0.34, 0.23, 0.05) : l.y < 0.9 ? vec3(0.12, 0.06, 0.03) : vec3(0.10, 0.15, 0.03); alb = mix(alb, hue * (0.7 + 0.6 * st.z), l.x); n = normalize(mix(n, normalize(n + vec3(hash12(floor(q / 0.4)) - 0.5, 0.0, l.y - 0.5) * 0.8), l.x)); } } }
  }
#endif
#if TRACK_KIND == 0 || TRACK_KIND == 3 || TRACK_KIND == 4
  ${kind === 0 ? 'else ' : ''}if (cl == 3 && vR.x > 16.5) { // gravel: stones of two sizes, raked in waves
    vec3 w3 = vP + mod(uEye.xyz, 320.0); vec2 q = w3.xz, mv = uLamps.yw, qx = dpx.xz, qy = dpy.xz; qy += mv * (dot(qy, mv) < 0.0 ? -1.0 : 1.0); float near = 1.0 - smoothstep(10.0, 38.0, d); vec4 e = textureGrad(uDetail, vec3(q * 1.6, 2), qx * 1.6 * bias, qy * 1.6 * bias), e2 = textureGrad(uDetail, vec3(q.yx * 0.62 + 0.4, 2), qx.yx * 0.62 * bias, qy.yx * 0.62 * bias), big = textureGrad(uDetail, vec3(q * 0.018, 4), qx * 0.018, qy * 0.018), mid = textureGrad(uDetail, vec3(q.yx * 0.06, 3), qx.yx * 0.06, qy.yx * 0.06);
    float way = q.x * 0.55 + q.y * 0.83 + 1.7 * big.b + 0.9 * mid.z, rake = way * 6.9, px = fwidth(rake), wave = (1.0 - smoothstep(1.2, 3.2, px)) * smoothstep(0.32, 0.46, big.b + 0.3 * (mid.z - 0.4)); float crest = wave > 0.0 ? sin(rake) : 0.0; vec3 base = layer(vE.x, uv, vec2(0.3, 0.0), vec2(0.0, 0.3)).rgb; base = mix(vec3(lum(base)), base, 0.62) * tone;
    alb = base * vec3(1.02, 0.99, 0.95) * (0.62 + 0.55 * big.b + 0.35 * (mid.z - 0.4)) * mix(1.0, 0.45 + 1.35 * e.z, 0.9 * near + 0.1) * mix(1.0, 0.72 + 0.7 * e2.z, 0.8) * (1.0 + 0.16 * crest * wave); alb = mix(alb, alb * vec3(0.92, 0.96, 1.06), step(0.62, e.z) * near); vec2 b = ((e.xy - 0.5) * 1.5 + (e2.xy - 0.5) * 0.8) * near + (wave > 0.0 ? vec2(0.55, 0.83) * cos(rake) * min(0.34, 0.08 + 0.7 * max(uSun.y, 0.0)) * wave : vec2(0.0)); /* (flatter when the sun is low, or every furrow would lie half in the dark) */
    n = normalize(n - vec3(b.x, 0.0, b.y)); rough = 0.92; ao = mix(1.0, clamp(0.35 + e.w * 1.1, 0.3, 1.0), near) * (1.0 - 0.22 * wave * (0.5 - 0.5 * crest));
  }
#endif
#if TRACK_KIND != 1
  ${kind === 2 ? '' : 'else '}if (A.z >= 0.0 && d < 260.0) { vec3 w = vP + mod(uEye.xyz, 320.0), ag = abs(g), tx, ty; vec2 q, qx, qy, mv;
    if (ag.y > 0.6) { q = w.xz; qx = dpx.xz; qy = dpy.xz; mv = uLamps.yw; tx = vec3(1, 0, 0); ty = vec3(0, 0, 1); }
    else if (ag.x > ag.z) { q = w.zy; qx = dpx.zy; qy = dpy.zy; mv = uLamps.wz; tx = vec3(0, 0, 1); ty = vec3(0, 1, 0); }
    else { q = w.xy; qx = dpx.xy; qy = dpy.xy; mv = uLamps.yz; tx = vec3(1, 0, 0); ty = vec3(0, 1, 0); }
    float fade = 1.0 - smoothstep(110.0, 260.0, d); qy += mv * (dot(qy, mv) < 0.0 ? -1.0 : 1.0); vec4 e = textureGrad(uDetail, vec3(q * A.w, A.z), qx * A.w * bias, qy * A.w * bias), e2 = textureGrad(uDetail, vec3(q.yx * A.w * 0.125, A.z), qx.yx * A.w * 0.125, qy.yx * A.w * 0.125); vec2 b = (e.xy - 0.5) * 2.0 * B.x * fade; n = normalize(n - tx * b.x - ty * b.y); alb *= mix(1.0, (e.z * 2.0) * mix(1.0, e2.z * 2.0, 0.45), B.y * fade); rough = clamp(rough + (e.w - 0.5) * 0.3 * fade, 0.05, 1.0); ao = mix(1.0, clamp(e.w * 1.6, 0.5, 1.0), fade * 0.7);
#if TRACK_KIND == 0 || TRACK_KIND == 2 || TRACK_KIND == 4
    if (cl == 2 && vLine.y > 0.0) { float edge = vLine.x + 0.21 * (e.z - 0.5) + 0.6 * (e2.z - 0.5), soil = 1.0 - smoothstep(vLine.y * 0.48, vLine.y + 0.12, edge);
      alb = mix(alb, vec3(0.19, 0.115, 0.058) * tone * (0.24 + e.z + 0.58 * e2.z), soil * fade); ao *= 1.0 - 0.48 * fade * (1.0 - smoothstep(0.0, 0.085, vLine.x)); }
#endif
  }
#endif
#if TRACK_KIND == 0 || TRACK_KIND == 3 || TRACK_KIND == 4
  if (cl == 5 && vR.x < 0.0 && abs(g.y) < 0.45) {
    float face = 1.0 - smoothstep(42.0, 125.0, d);
    if (face > 0.0) {
      vec2 p = vec2(vUv.x * 2.0, vUv.y), px2 = vec2(uvx.x * 2.0, uvx.y), py2 = vec2(uvy.x * 2.0, uvy.y);
      vec3 mould = formwork(vUv, false);
      float run = textureGrad(uDetail, vec3(p * vec2(1.3, 0.12), 4), px2 * vec2(1.3, 0.12), py2 * vec2(1.3, 0.12)).b;
      float stain = smoothstep(0.43, 0.72, run) * smoothstep(0.18, 0.48, abs(fract(p.y) - 0.5));
#ifdef WET
      if (uRain.y > 0.0) {
        float rivulet = textureGrad(uDetail, vec3(p * vec2(5.5,0.16) + vec2(0.0,uWind.z*0.018),4), px2 * vec2(5.5, 0.16), py2 * vec2(5.5, 0.16)).g;
        alb *= 1.0 - face*uRain.y*0.38*smoothstep(0.52,0.71,rivulet);
      }
#endif
      alb *= 1.0 + face * (0.68 * mould.y - 0.83 * mould.x - 0.40 * mould.z - 0.38 * stain);
      ao *= 1.0 - face * 0.58 * mould.x; } }
#endif
#if TRACK_KIND == 0
  if (isFence) { a = wire.x; alb = mix(vec3(0.105, 0.114, 0.12), vec3(0.39), wire.y) * tone; rough = 0.56; f0 = vec3(0.12); }
#endif
#if TRACK_KIND == 0 || TRACK_KIND == 3 || TRACK_KIND == 4
  if (cl == 4 && vWorn.w > 0.5) { // kerbs: ribs across, rubber of the tyres, paint that has come off
    float turn = vLine.y * 23.27, px = fwidth(turn), dlx = dFdx(vLine.y), dly = dFdy(vLine.y);
    if (!(t.g > t.b * 1.35 && t.g > t.r * 0.82 && t.g < 0.23)) { vec3 w = vP + mod(uEye.xyz, 320.0); float rib = 1.0 - smoothstep(0.9, 2.6, px), k = max(vWorn.x, vWorn.y), lod = log2(max(d * d * uSize.w * 60.0 / (abs(vP.y) + 0.3), 1e-3));
      float run = textureLod(uDetail, vec3(vLine * vec2(1.4, 14.0 / 270.0), 4), max(lod, 0.0)).b, rub = smoothstep(0.30, 0.72, run + 0.22 * k - 0.05 * max(abs(vLine.x) - 4.0, 0.0)), chip = smoothstep(0.60, 0.72, textureLod(uDetail, vec3(w.xz * 0.9, 4), lod + 1.0).b * 0.6 + textureLod(uDetail, vec3(w.zx * 3.1, 3), lod + 3.0).z * 0.45);
      alb = mix(alb, vec3(0.19, 0.185, 0.175), 0.75 * chip); alb *= 1.0 - 0.62 * rub; ao *= 1.0 - 0.32 * smoothstep(0.018, 0.065, 1.0 - dot(n, g));
      if (rib > 0.0) { vec3 r1 = cross(dpy, g), r2 = cross(g, dpx), way = normalize((r1 * dlx + r2 * dly) * sign(dot(dpx, r1)) + 1e-6); alb *= 1.0 - 0.22 * rib * (0.5 - 0.5 * sin(turn)); n = normalize(mix(n, g, 0.82) + way * 0.24 * rib * cos(turn)); } else n = normalize(mix(n, g, 0.82)); } }
  if (cl == 7 && vR.x > 0.5) { vec3 w = vP + mod(uEye.xyz, 320.0); vec4 e = textureLod(uDetail, vec3((abs(g.x) > abs(g.z) ? w.zy : w.xy) * 0.21, 3), log2(max(d * 0.35, 1.0))); alb = vec3(0.30, 0.295, 0.285) * (0.55 + 0.9 * e.z) * (0.45 + 0.55 * smoothstep(0.0, 0.5, fract(vUv.y * -2.0))); } // steps of a stand: the people on them are drawn by crowd.js
#endif
#if TRACK_KIND == 0
  Pane W; bool room = PASS < 2 && (flags & 64) != 0 && window(vUv, uvx, uvy, vP, dpx, dpy, g, uSun.xyz, flags, int(vR.x), int(vR.y), vR.z, uHaze.w, W); if (room) { float solid = W.is * (1.0 - W.glass), glass = W.is * W.glass; lit *= 1.0 - W.is; alb = mix(alb, W.alb, W.is) * (1.0 - glass); n = normalize(mix(n, W.n, W.is)); rough = mix(mix(rough, 0.55, W.is), 0.03, glass); f0 = mix(f0, vec3(0.055), glass); ao = mix(ao, 1.0, W.is); } // (see rooms.js)
#else
  const bool room = false;
#endif
#if TRACK_KIND == 0 || TRACK_KIND == 3 || TRACK_KIND == 4
  float pane = 0.0; if (cl == 10 && !room && abs(g.y) < 0.4) { float L = lum(t.rgb), blue = t.b - t.r; pane = clamp(smoothstep(0.085, 0.03, L) + smoothstep(0.02, 0.10, blue) * smoothstep(0.02, 0.10, L) * smoothstep(0.6, 0.35, L), 0.0, 1.0); if (pane > 0.0) { vec2 w = floor(vUv * 8.0); n = normalize(mix(n, g + 0.012 * vec3(hash12(w) - 0.5, hash12(w + 7.0) - 0.5, hash12(w + 13.0) - 0.5), pane)); rough = mix(rough, 0.05, pane); f0 = mix(f0, vec3(0.10), pane); alb *= 1.0 - 0.6 * pane; } } // windows: dark or blue spots in the pictures of buildings; every pane hangs a little differently
#endif
#if TRACK_KIND == 0 || TRACK_KIND == 4
  if (PASS == 1 && a <= 0.0) { o = vec4(0.0); return; }
#endif
  float open; vec3 l = uSun.xyz; vec3 c, amb = around(vP + g * 0.1, cl == 6 ? normalize(vec3(n.x, 0.8, n.z)) : n, open);
#ifdef WET
  film *= 0.25 + 0.75 * smoothstep(0.12, 0.68, open);
  if (cl == 1) { alb *= mix(1.0 - 0.78 * smoothstep(0.0,0.74,film), 1.0 + 0.52 * film, stripeWet); rough = mix(rough, 0.38, film); }
  else if (cl == 2 || cl == 3) {
    float soil = max(film, uRain.z*0.87);
    alb *= mix(vec3(1), cl == 2 ? vec3(0.40,0.55,0.44) : vec3(0.34,0.31,0.28), soil);
    rough = mix(rough,0.70,soil);
  }
  else if (cl == 4) { alb *= 1.0-0.42*film; rough = mix(rough,0.53,film); }
  else if (cl != 6 && !room) { alb *= 1.0 - 0.34 * film; rough *= 1.0 - 0.48 * film; }
#endif
#if TRACK_KIND == 0 || TRACK_KIND == 3 || TRACK_KIND == 4
  if (cl == 6) { // leaves: they stand in all directions and let light through. The panels of a forest are its dark inside, behind the trees of wood.js
    if (vR.x > 0.5) alb *= 0.75;
    vec3 r = normalize(vec3(n.x, 0.35, n.z) + vec3(0, 0.4, 0)); float s = vR.x > 0.5 ? 0.15 : sunlight(vP + l * 7.0, vec3(0, 1, 0)), front = clamp(dot(r, l) * 0.6 + 0.4, 0.0, 1.0), back = pow(clamp(dot(-v, l), 0.0, 1.0), 4.0) * 1.2 + 0.25;
    c = alb * (uSunCol.rgb / PI * s * (front * 0.75 + back * B.z * vec3(1.05, 1.1, 0.6)) + amb * 0.8);
  } else
#endif
  { float nl = clamp(dot(n, l), 0.0, 1.0), gl = dot(g, l), s = (nl > 0.0 || room) && gl > -0.02 ? sunlight(vP, g) : 0.0;
#if TRACK_KIND == 0
    if (room) nl *= mix(1.0, W.lit, W.is);
#endif
    if (cl == 7) nl = nl * 0.5 + 0.35;
    vec3 r = reflect(-v, n); float nv = clamp(dot(n, v), 0.0, 1.0); vec3 share = envBrdf(f0, rough, nv), env = mirrored(r, rough * 6.0) * open * mix(0.3, 1.0, smoothstep(-0.1, 0.3, r.y)); float dull = cl == 1 && PASS == 0 ? 0.3 : cl == 4 ? 0.45 : cl == 9 ? 0.3 : cl == 2 ? 0.2 : 1.0; // a dry road hardly shines, not even against the sun; nor does grass
    c = alb * (uSunCol.rgb / PI * nl * s + amb * ao) + ((s > 0.0 ? highlight(n, v, l, rough, f0) * uSunCol.rgb * s : vec3(0.0)) + env * share * ao) * dull;
#if TRACK_KIND == 0
    if (room) c += W.is * W.glass * (1.0 - share.g) * W.room * (amb * W.day * 0.8 + uSunCol.rgb / PI * W.sun * s * 0.8 + W.warm * W.lamp * mix(0.35, 0.11, uHaze.w));
#endif
  }
  if (uHaze.w > 0.0) c += alb * vTint * baked * uHaze.w * 0.02; if (uLamps.x > 0.5) {
    vec3 lamp = alb * beams(vP, n);
#ifdef WET
    if (cl == 1) {
      float rl = roadReturn;
      if (dot(lamp, lamp) > 1e-10 && uRain.z > 0.0) rl = mix(rl, 0.014, smoothstep(0.0, 1.35, poolDepth(vP.xz + uEye.xz, roadLane)));
      vec3 stone = lamp * rl;
      stone /= 1.0 + lum(stone) * uMisc.x * 55.0 * film;
      lamp = mix(stone, lamp / (1.0 + lum(lamp)*uMisc.x*0.48*film), stripeWet);
    } else if (cl == 2 || cl == 3 || cl == 4) lamp /= 1.0 + lum(lamp)*uMisc.x*(cl == 4 ? 0.85 : 2.2)*film;
#endif
    c += lamp;
  } c += lit; o = vec4(squeeze(hazed(c, vP, d, -v) * uMisc.x), a); }`;
export const TRACK_FS = trackFs(0), TRACK_ROAD_FS = trackFs(1), TRACK_GRASS_FS = trackFs(2), TRACK_REST_FS = trackFs(3), TRACK_HOLES_FS = trackFs(4);
// depth only, for the shadow maps. uLight: from the world to the map
export const EMPTY_FS = HEAD + `void main() {}`;
export const CAST_SOLID_VS = HF + `layout(location = 0) in vec3 aPos; uniform mat4 uLight; uniform vec3 uFrom; void main() { vec4 q = uLight * vec4(aPos - uFrom, 1.0); gl_Position = vec4(q.xy * 2.0 - 1.0, DEPTH(q.z), 1.0); }`;
export const CAST_VS = HF + `
layout(location = 0) in vec3 aPos; layout(location = 3) in vec2 aUv; layout(location = 4) in uint aElement; uniform mat4 uLight; uniform vec3 uFrom; uniform sampler2D uElements; out vec2 vUv; flat out vec4 vE, vS;
void main() { ivec2 at = ivec2(int(aElement & 255u) * 4, int(aElement >> 8)); vE = texelFetch(uElements, at, 0); vS = texelFetch(uElements, at + ivec2(2, 0), 0); vUv = aUv; vec4 q = uLight * vec4(aPos - uFrom, 1.0); gl_Position = vec4(q.xy * 2.0 - 1.0, DEPTH(q.z), 1.0); }`;
export const CAST_FS = HF + TEXTURES + `in vec2 vUv; flat in vec4 vE, vS; void main() { int f = int(vE.w); if ((f & 1) == 0 && layer(vE.x, (f & 30) != 0 ? wrap(vUv, f, vS.xy) : vUv, dFdx(vUv), dFdy(vUv)).a < 0.4) discard; }`;
// ---- what comes from the game's own polygon stream: cars, people, smoke. Corners: x and y in 640 x 480, z = 1 / w; normal seen from the camera
const STREAM = `
layout(location = 0) in vec3 aPos; layout(location = 1) in vec2 aUv; layout(location = 2) in vec4 aCol; layout(location = 4) in vec4 aNormal; uniform vec4 uGame; uniform mat4 uWhole; // inverse scales of the game's projection; for bodies from shape.js, whose corners are given in the car's own frame: where the car is
vec3 place() { if (uWhole[3][3] > 0.5) { vec3 p = aPos;
    if (abs(aUv.x + 24.0) < 0.3) { float a = uWhole[0].w; vec2 d = vec2(aUv.x + 24.0, aUv.y); p.yz += mat2(cos(a),sin(a),-sin(a),cos(a))*d-d; }
    if (aUv.x < -31.9 && aUv.x > -32.1) p.xy -= vec2(aUv.x + 32.0, aUv.y) * smoothstep(8.0, 27.0, length(uWhole[3].xyz)); if (aUv.x < -39.5 && aUv.x > -40.5) p.xy -= vec2(aUv.x + 40.0, aUv.y) * smoothstep(8.0, 28.0, length(uWhole[3].xyz)); if (aUv.x == -36.0 || aUv.x == -35.0) p.x += aUv.y * (float(aUv.x == -36.0) - smoothstep(8.0, 28.0, length(uWhole[3].xyz))); return (uWhole * vec4(p, 1.0)).xyz; } float w = uGame.z / max(aPos.z, 1e-9); return transpose(mat3(uView)) * vec3((aPos.x / 320.0 - 1.0) * w * uGame.x, (1.0 - aPos.y / 240.0) * w * uGame.y, w); }
`;
export const CAR_VS = HF + PLACE + STREAM + `#ifdef MULTI_DRAW\nflat out int vDraw;\n#endif\nout vec3 vP, vN; out vec4 vCol; out vec2 vUv; flat out vec4 fCol; void main() { vP = place(); vN = aNormal.w == 0.0 ? vec3(0.0) : uWhole[3][3] > 0.5 ? mat3(uWhole) * aNormal.xyz : transpose(mat3(uView)) * aNormal.xyz; vCol = fCol = aCol.bgra; if (aUv.x == -35.0) vCol.rgb *= 1.0 - smoothstep(10.0, 26.0, length(uWhole[3].xyz)); vUv = aUv;
#ifdef MULTI_DRAW
vDraw = gl_DrawID;
#endif
gl_Position = clip(vP); }`;
export const CAR_CAST_SOLID_VS = HF + STREAM + `uniform mat4 uLight; void main() { vec4 q = uLight * vec4(place(), 1.0); gl_Position = vec4(q.xy * 2.0 - 1.0, DEPTH(q.z), 1.0); }`;
export const CAR_CAST_VS = HF + STREAM + `uniform mat4 uLight; out vec2 vUv; void main() { vUv = aUv; vec4 q = uLight * vec4(place(), 1.0); gl_Position = vec4(q.xy * 2.0 - 1.0, DEPTH(q.z), 1.0); }`;
export const CAR_CAST_FS = HF + `in vec2 vUv; uniform sampler2D uTex; void main() { if (texture(uTex, vUv).a < 0.4) discard; }`;
// uKind: 0 painted body, 1 textured body, 2 wheels, driver and other parts, 3 glass, 4 thing without normals that stands beside the track, 5 smoke and dust, 6 lights, 7 marks on the ground, 8 hills on the horizon, 9 flames
export const CAR_FS = F + SKYMAP + HAZE + SHADOW + LIGHT + AROUND + `
in vec3 vP, vN; in vec4 vCol; in vec2 vUv; flat in vec4 fCol; uniform sampler2D uTex; const bool uHoles = PASS == 1; layout(location = 0) out vec4 o;
#ifdef MULTI_DRAW
flat in int vDraw;
uniform ivec2 uDraw[32];
uniform sampler2D uCarTex1, uCarTex2, uCarTex3;
vec4 sampleCar(int s, vec2 u) { return s == 0 ? texture(uTex, u) : s == 1 ? texture(uCarTex1, u) : s == 2 ? texture(uCarTex2, u) : texture(uCarTex3, u); }
vec4 sampleCarLod(int s, vec2 u, float l) { return s == 0 ? textureLod(uTex, u, l) : s == 1 ? textureLod(uCarTex1, u, l) : s == 2 ? textureLod(uCarTex2, u, l) : textureLod(uCarTex3, u, l); }
ivec2 carTexSize(int s) { return s == 0 ? textureSize(uTex, 0) : s == 1 ? textureSize(uCarTex1, 0) : s == 2 ? textureSize(uCarTex2, 0) : textureSize(uCarTex3, 0); }
#else
uniform int uKind; uniform ivec4 uMode; uniform vec4 uBase; uniform bool uFlat; // textured, shading, use alpha, ignore the texture's alpha
#endif
#ifdef WET
uniform vec2 uFlow; // speed and distance the water has run back along the car
// Beads in panel coordinates. Their small bright cap and dark foot stay together.
vec3 beads(vec2 p, float px) {
  vec2 q = p * 35.0, i = floor(q);
  float seed = hash12(i), size = 0.066 + 0.15*seed*seed;
  vec2 xy = (fract(q)-0.5 + 0.48*(vec2(fract(seed*23.0),fract(seed*63.0))-0.5))/size;
  float r2 = dot(xy, xy);
  if (r2 >= 1.21) return vec3(0.0);
  float a = 1.0-smoothstep(0.45,1.1,sqrt(r2));
  return vec3(xy*a, a*(0.4-xy.y)) * (1.0-smoothstep(0.002,0.009,px));
}
#endif
uniform vec4 uCar[3], uShape[2]; uniform sampler2DArray uDetail; // from the camera's place to the car's: ahead, up, to the right; how far the car reaches back and ahead, half its width, height | places of the front and rear wheels along the car, across, 1: open racing car (cut into a nose, a middle and a tail)
${PANELS}${LENS}uniform mat4 uWhole;${BOWL}${TAIL}
float cover(float d, float w, float px) { return clamp((w - abs(d)) / px + 0.5, 0.0, 1.0) * min(1.0, 2.0 * w / px); }
float hash3(vec3 p) { p = fract(p * vec3(0.1031, 0.1030, 0.0973)); p += dot(p, p.yxz + 33.33); return fract((p.x + p.y) * p.z); }
void main() {
#ifdef MULTI_DRAW
  ivec2 di = uDraw[vDraw]; int dx = di.x, mp = dx >> 4;
  int kind = dx & 15; ivec4 mode = ivec4(mp & 1, mp >> 1 & 3, mp >> 3 & 1, mp >> 4 & 1);
  int tSlot = dx >> 9 & 3; bool flatS = (dx >> 11 & 1) != 0;
  vec4 base = di.y != 0 ? vec4(float(di.y >> 16 & 255) / 255.0, float(di.y >> 8 & 255) / 255.0, float(di.y & 255) / 255.0, 1.0) : vec4(0.0);
#else
  int kind = uKind; ivec4 mode = uMode; vec4 base = uBase; bool flatS = uFlat;
#endif
  vec4 k = flatS ? fCol : vCol; if (base.a > 0.0) k.rgb = base.rgb; if (mode.z == 0) k.a = 1.0; vec4 t = vec4(1.0);
  if (mode.x == 1) {
#ifdef MULTI_DRAW
    t = sampleCar(tSlot, vUv);
    if (kind == 0 && mode.w == 0) { vec2 n = vec2(carTexSize(tSlot)), dx = dFdx(vUv) * n, dy = dFdy(vUv) * n; float lod = 0.5 * log2(max(max(dot(dx, dx), dot(dy, dy)), 1e-8)); if (lod < 1.5) { vec4 b = sampleCarLod(tSlot, vUv, 2.0) * 0.5 + sampleCarLod(tSlot, vUv, 3.0) * 0.5; float a = b.a; t.a = clamp((a - 0.47) / max(fwidth(a), 0.02) + 0.5, 0.0, 1.0); } }
#else
    t = texture(uTex, vUv);
    if (kind == 0 && mode.w == 0) { vec2 n = vec2(textureSize(uTex, 0)), dx = dFdx(vUv) * n, dy = dFdy(vUv) * n; float lod = 0.5 * log2(max(max(dot(dx, dx), dot(dy, dy)), 1e-8)); if (lod < 1.5) { vec4 b = textureLod(uTex, vUv, 2.0) * 0.5 + textureLod(uTex, vUv, 3.0) * 0.5; float a = b.a; t.a = clamp((a - 0.47) / max(fwidth(a), 0.02) + 0.5, 0.0, 1.0); } }
#endif
    if (mode.w == 1) t.a = 1.0; if (mode.y == 0) k = t; else if (mode.y == 1) k = vec4(k.rgb * t.rgb, t.a); else if (mode.y == 2) k.rgb = mix(k.rgb, t.rgb, t.a); else k *= t; }
  if (uHoles) { k.a = clamp((k.a - 0.5) / max(fwidth(k.a), 0.05) + 0.5, 0.0, 1.0); }
  vec3 alb = pow(k.rgb, vec3(2.2)), v = -normalize(vP), c;
  if (!uHoles && kind == 6) { o = vec4(squeeze(alb * haze(vP).a * 1.6) * min(k.a * 1.2, 1.0), 0.0); return; } // lights: as bright in the picture as in the original, but the brighter what is behind them, the less they add to it, see mixing() in scene.js
  if (!uHoles && kind == 9) { o = vec4(squeeze(pow(clamp(k.rgb * 2.0 - 1.06, 0.0, 1.0), vec3(2.2)) * vec3(3.4, 1.7, 0.65) * haze(vP).a), 0.0); return; } // flames from the exhaust: the original doubles and multiplies (grey: no change); here what is brighter than grey shines
  if (!uHoles && kind == 8) { vec3 q = normalize(vP), far = clearSky(normalize(vec3(q.x, 0.03, q.z))); o = vec4(squeeze((far * 0.72 + alb * (uSunCol.rgb * 0.05 + ambient(vec3(0, 1, 0)) * 0.2)) * uMisc.x), k.a); return; } // hills on the horizon
  float open; vec3 l = uSun.xyz;
  if (!uHoles && kind == 5) { float s = sunlight(vP, vec3(0, 1, 0)), g = pow(clamp(dot(-v, l), 0.0, 1.0), 6.0); c = mix(alb, vec3(lum(alb)), 0.3) * (uSunCol.rgb * s * (0.2 + 0.8 * g) + around(vP, vec3(0, 1, 0), open)); float behind = uProj.z / max(NEAR(texelFetch(uNear, ivec2(gl_FragCoord.xy * 0.5), 0)).r, 1e-7) - 1.0 / gl_FragCoord.w; o = vec4(squeeze(hazed(c, vP) * uMisc.x), k.a * clamp(behind * 1.6, 0.0, 1.0)); return; }
  vec3 g = normalize(cross(dFdx(vP), dFdy(vP))); if (dot(g, v) < 0.0) g = -g; vec3 n = dot(vN, vN) > 0.1 ? normalize(vN) : g; if (dot(n, g) < 0.0) n = kind == 3 ? -n : normalize(n - 1.02 * dot(n, g) * g);
  float nl = clamp(dot(n, l), 0.0, 1.0), nv = clamp(dot(n, v), 0.02, 1.0); vec3 r = reflect(-v, n), amb = around(vP, n, open); if (uLamps.x > 0.5) { // let the markings show through even in the centre of the beam
    vec3 b = beams(vP, n); amb += b / (1.0 + 0.42 * uMisc.x * lum(b)); } float up = mix(0.55, 1.0, open);
  if (kind == 4 || kind == 7 || vUv.x < -34.5) { float s = nl > 0.0 ? sunlight(vP, g) : 0.0; c = alb * (uSunCol.rgb * s / PI * nl + amb); o = vec4(squeeze(hazed(c, vP) * uMisc.x), k.a); return; }
  if (!uHoles && kind == 3) { float s = nl > 0.0 ? sunlight(vP, g) : 0.0; vec3 sun = uSunCol.rgb * s; float f = fresnel(vec3(0.05), nv).x; vec3 e = mirrored(r, 0.85); c = alb * 0.25 * (sun / PI * nl + amb); float a = clamp((abs(vUv.x+12.0)<0.01 ? 0.21 : 0.45) + f, 0.0, 1.0); c = c * (1.0 - f) + e * f * up + (s > 0.0 ? highlight(n, v, l, 0.12, vec3(0.05)) * sun : vec3(0.0));
#ifdef WET
    if (uWhole[3].w > 0.5 && dot(vP, vP) < 144.0) {
      float gpx = length(dFdx(vP));
      if (gpx < 0.009) {
        vec3 panel = transpose(mat3(uWhole)) * (vP - uWhole[3].xyz);
        vec3 drop = beads(vec2(panel.z + 0.6*panel.x, panel.y + 0.24*panel.x), gpx) * uRain.y;
        c += e * max(0.0,drop.z) * 0.68; a += (1.0-a)*length(drop.xy);
      }
    }
#endif
    if (abs(vUv.x+12.0)<0.01) c *= vec3(0.67,0.83,0.92);
${CLEAR}
    o = vec4(squeeze(hazed(c, vP) * uMisc.x), a); return; }
  // paint: colour with a soft shine below a clear, smooth coat
  bool part = kind == 2; float coat = part ? 0.25 : 1.0, rough = part ? 0.55 : 0.42; vec3 f0 = mix(vec3(0.04), alb, part ? 0.0 : 0.12); float f = 0.04 + 0.96 * pow(1.0 - nv, 5.0); f *= coat;
#ifdef WET
  // wing.js encodes the profile of the folded lip in the UVs. Thin streams
  // gather on that edge, then run down its back face.
  if (abs(vUv.x + 32.0) < 0.03 && uWhole[3].w > 0.5) {
    float span = dot(vP - uWhole[3].xyz, uWhole[2].xyz) * 23.0;
    float seed = hash12(vec2(floor(span), 7.0)), age = fract(uWind.z * (0.8 + seed) + seed);
    float thread = 1.0-smoothstep(0.025,0.13,abs(fract(span)-0.25-0.5*seed));
    float drip = thread * (1.0-smoothstep(0.001,0.008,abs(vUv.y-0.014+age*0.028)));
    float shine = drip * uRain.y * (1.0-smoothstep(4.0,12.0,length(vP)));
    f += (1.0-f)*shine*0.72; rough *= 1.0-0.65*shine;
  }
#endif
  vec3 rearLight = vec3(0.0); float level = part ? 2.0 : 0.35, gleam = 0.0; if (!part && uShape[0].z > 0.0) { // details of the body, by place on the car
    vec3 L = vec3(dot(uCar[0], vec4(vP, 1.0)), dot(uCar[1], vec4(vP, 1.0)), dot(uCar[2], vec4(vP, 1.0))), G = vec3(dot(uCar[0].xyz, g), dot(uCar[1].xyz, g), dot(uCar[2].xyz, g)); float px = 0.5 * (length(dFdx(vP)) + length(dFdy(vP))), near = 1.0 - smoothstep(0.006, 0.02, px), high = uShape[0].w, across = abs(L.z); vec3 bent = vec3(0.0);
    vec4 spots = texture(uDetail, vec3(L.x * 0.22, (L.y - across) * 0.45, 4)), fine = texture(uDetail, vec3(L.x * 0.9, (L.y - across) * 1.3, 4));
    float dark = max(alb.r, max(alb.g, alb.b)); // black parts are made of carbon fibre, but not what is printed on them: flags, numbers, names
    if (!(kind == 0 && mode.x == 1 && t.a > 0.5) && dark < 0.05 && dark - min(alb.r, min(alb.g, alb.b)) < 0.012 && px < 0.008) { vec2 q = (abs(G.y) > 0.6 ? L.xz : abs(G.z) > 0.6 ? L.xy : L.zy) / 0.011; vec2 i = floor(q); float over = mod(i.x + i.y, 4.0) < 2.0 ? 1.0 : -1.0, show = 1.0 - smoothstep(0.2, 0.62, px / 0.011); vec2 h = fract(q) - 0.5; bent += (over > 0.0 ? uCar[0].xyz * h.x : uCar[2].xyz * h.y) * 0.13 * show; alb += vec3(0.007, 0.0074, 0.0085) * (1.0 + over * 0.8 * show); f0 = mix(f0, vec3(0.055), show); }
    // where nose, middle and tail meet: a gap, with fasteners on both sides
    if (near > 0.0 && uShape[1].w > 0.5) { float slant = inversesqrt(max(1.0 - G.x * G.x, 0.04)); float s1 = abs(G.z) > 0.65 ? L.y : L.z; for (int i = 0; i < 2; i++) { float d = (L.x - (i == 0 ? uShape[1].x - 0.47 : uShape[1].y + 0.47)) * slant, gap = cover(d, 0.0032, px); alb *= 1.0 - 0.92 * gap * near; f *= 1.0 - gap * near; bent += uCar[0].xyz * clamp(d / 0.006, -1.0, 1.0) * cover(d, 0.008, px) * 0.35 * near; vec2 q = vec2(abs(d) - 0.03, (fract(s1 / 0.125) - 0.5) * 0.125); float pin = clamp((0.0075 - length(q)) / px + 0.5, 0.0, 1.0) * near; alb = mix(alb, vec3(0.10), pin); f0 = mix(f0, vec3(0.6), pin); f *= 1.0 - pin; }
      // slits that let the air out above the wheels
      vec2 q = vec2(L.x - (uShape[1].x + 0.02), across - uShape[1].z); if (G.y > 0.55 && abs(q.x) < 0.17 && abs(q.y) < 0.12) { float in1 = clamp((0.105 - abs(q.y)) / px + 0.5, 0.0, 1.0) * clamp((0.15 - abs(q.x)) / px + 0.5, 0.0, 1.0), x = fract(q.x / 0.05 + 0.5) - 0.5, slit = cover((x + 0.12) * 0.05, 0.0085, px) * in1 * near; alb *= 1.0 - 0.95 * slit; f *= 1.0 - slit; f0 *= 1.0 - slit; bent += uCar[0].xyz * smoothstep(-0.05, 0.3, x) * smoothstep(0.5, 0.3, x) * 0.5 * in1 * near; } }
${PANEL_PAINT}
    // dirt that the wheels throw up, rubber on the nose, soot at the tail
    vec2 back = uShape[1].xy - L.x; vec2 spray = smoothstep(vec2(0.05), vec2(0.35), back) * smoothstep(vec2(1.5), vec2(0.4), back); float low = smoothstep(0.36, 0.05, L.y), dirt = max(low * 0.6, max(spray.x, spray.y) * smoothstep(0.62, 0.12, L.y) * step(0.3, abs(G.z))); dirt = max(dirt, smoothstep(-0.5, -0.9, G.x) * 0.45); dirt = clamp(dirt * (0.35 + 1.1 * spots.b) - 0.10 + 0.25 * (fine.b - 0.5) * dirt, 0.0, 1.0);
#ifdef WET
    float water = uRain.y * (0.45 + 0.55 * smoothstep(-0.25,0.6,G.y));
    dirt *= 1.0 - 0.87 * water; level *= 1.0 - 0.7 * water; rough *= 1.0 - 0.33 * water;
    f += (1.0-f) * 0.07 * water;
    if (px < 0.009 && water > 0.001) {
      vec2 panel = vec2(L.x + 0.38 * L.y, L.z + 0.52 * L.y);
      float flow = smoothstep(4.0, 48.0, uFlow.x);
      vec3 drop = beads(panel,px) * (1.0 - 0.52 * flow);
      if (flow > 0.0) {
        vec2 way = vec2((panel.x + uFlow.y)*0.14, panel.y + 0.002*sin(panel.x*32.0));
        drop += beads(way,px) * flow;
      }
      bent += (uCar[0].xyz*drop.x + uCar[2].xyz*drop.y) * water * 0.48;
      f += (1.0-f) * clamp(drop.z*water*0.62,0.0,0.65);
      alb *= 1.0 - 0.44 * length(drop.xy) * water;
    }
#endif
    float speck = near > 0.0 && G.x > 0.25 ? smoothstep(0.25, 0.6, G.x) * step(0.985, hash3(floor(L / 0.014))) * smoothstep(0.48, 0.34, length(fract(L / 0.014) - 0.5)) * near : 0.0; alb = mix(alb, vec3(0.12, 0.098, 0.072), dirt * 0.62); alb *= 1.0 - 0.7 * speck; f *= (1.0 - 0.75 * dirt) * (1.0 - speck); rough = mix(rough, 0.75, dirt); level += dirt * 2.5; amb *= mix(0.5, 1.0, smoothstep(-0.02, 0.22, L.y + max(G.y, 0.0)));
${WEATHER}
${LENS_PAINT.replaceAll('uMode', 'mode')}
    // flakes of metal in the paint; not right in front of the eye, where each would be a white square
    if (px < 0.01 && px > 0.0018 && dark > 0.03) { vec3 i = floor(L / 0.0035); float a = hash3(i), b = hash3(i + 17.0); vec3 m = normalize(n + (vec3(a, b, hash3(i + 31.0)) - 0.5) * 0.7); gleam = pow(max(dot(m, normalize(v + l)), 0.0), 900.0) * (1.0 - dirt) * smoothstep(0.0018, 0.0036, px) * (1.0 - smoothstep(0.0036, 0.007, px)) * 0.35; }
    if (dot(bent, bent) > 1e-5) { n = normalize(n + bent); nl = clamp(dot(n, l), 0.0, 1.0); r = reflect(-v, n); } }
  float s = nl > 0.0 || gleam > 0.0 ? sunlight(vP, g) : 0.0; vec3 sun = uSunCol.rgb * s;
  c = alb * (sun / PI * nl + amb) + ((s > 0.0 ? highlight(n, v, l, rough, f0) * sun : vec3(0.0)) + mirrored(r, rough * 6.0) * envBrdf(f0, rough, nv) * up) + gleam * sun * (0.4 + alb) * 1.4;
  c = c * (1.0 - f) + (f > 0.001 ? mirrored(r, level) * f * up : vec3(0.0)) + (s > 0.0 ? highlight(n, v, l, 0.13, vec3(0.04)) * sun * coat : vec3(0.0));
  o = vec4(squeeze(hazed(c, vP) * uMisc.x + rearLight), k.a); }`;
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
uniform sampler2D uClouds0, uClouds1, uFar0, uFar1; // light, squeezed, and share of the sky behind that gets through
vec4 cloudMap(sampler2D map, sampler2D far, vec3 d, float age, float unit, float lod) { vec4 c = textureLod(map, domeUv(blown(far, d, age)), lod); return vec4(unit * c.rgb / max(1.0 - c.rgb, 0.002), c.a); }
vec4 clouds(vec3 d, float lod) { if (uDome.x >= 0.999) return cloudMap(uClouds1, uFar1, d, uClouds.y, uClouds.w, lod); if (uDome.x <= 0.001) return cloudMap(uClouds0, uFar0, d, uClouds.x, uClouds.z, lod); return mix(cloudMap(uClouds0, uFar0, d, uClouds.x, uClouds.z, lod), cloudMap(uClouds1, uFar1, d, uClouds.y, uClouds.w, lod), uDome.x); }
`;
// the sky in all directions; WIDE: a little more than a side of the cube, FINE: many points for each place
const ENV = F + SKYMAP + CLOUD + FACE + `in vec2 uv; out vec4 o; vec3 look(vec2 uv) { vec3 d = faceDir((uv - 0.5) * WIDE + 0.5), c = clearSky(d); if (d.y > 0.0) { vec4 k = clouds(d, LOD); c = c * k.a + k.rgb; } return mix(c, uGround.rgb, smoothstep(0.02, -0.03, d.y)); }
void main() { vec3 c = vec3(0.0); for (int i = 0; i < FINE; i++) for (int j = 0; j < FINE; j++) c += look(uv + (vec2(i, j) + 0.5 - 0.5 * float(FINE)) / float(FINE) * dFdx(uv.x)); o = vec4(c / float(FINE * FINE), 1.0); }`;
export const ENV_FS = ENV.replaceAll('FINE', '5').replaceAll('LOD', 'max(0.0, log2(float(textureSize(uClouds0, 0).x) / 384.0))').replaceAll('WIDE', '1.0'), MIRROR_SKY_FS = ENV.replaceAll('FINE', '1').replaceAll('LOD', 'max(0.0, log2(float(textureSize(uClouds0, 0).x) / 1536.0))').replaceAll('WIDE', `${(SIDE / (SIDE - 4)).toFixed(6)}`);
// rougher and rougher mirrors: each from the next sharper one, that of the picture before
export const MIRROR_SOFT_FS = HEAD + MIRRORS + `out vec4 o; void main() { vec2 c = gl_FragCoord.xy; float l = c.x < SIDE * 1.5 ? 1.0 : c.y < SIDE * 0.5 ? 2.0 : c.y < SIDE * 0.75 ? 3.0 : 4.0, n = sizeOf(l); c = (c - cornerOf(l)) / n; if (c.x > 3.0 || c.y > 2.0) { o = vec4(0.0); return; } vec2 k = floor(c), q = (c - k - 0.5) / (0.5 - 1.0 / n); int f = int(k.x + k.y * 3.0);
  vec3 d = normalize(f == 0 ? vec3(1, -q.y, -q.x) : f == 1 ? vec3(-1, -q.y, q.x) : f == 2 ? vec3(q.x, 1, q.y) : f == 3 ? vec3(q.x, -1, -q.y) : f == 4 ? vec3(q.x, -q.y, 1) : vec3(-q.x, -q.y, -1)), t = normalize(cross(abs(d.y) < 0.9 ? vec3(0, 1, 0) : vec3(1, 0, 0), d)), b = cross(d, t), s = vec3(0.0); float w = 0.0, r = 2.4 / n; for (int i = 0; i < 12; i++) { float a = float(i) * 2.39996, m = sqrt((float(i) + 0.5) / 12.0), g = exp(-1.5 * m * m); vec3 e = d + (t * cos(a) + b * sin(a)) * m * r, x = l < 1.5 ? sharp(side(e)) : softer(side(e), l - 1.0); s += min(x, vec3(60.0)) * g; w += g; } o = vec4(s / w, 1.0); }`;
export const DIFFUSE_FS = HF + FACE + `in vec2 uv; out vec4 o; uniform samplerCube uEnv; void main() { vec3 n = faceDir(uv), t = normalize(cross(abs(n.y) < 0.9 ? vec3(0, 1, 0) : vec3(1, 0, 0), n)), b = cross(n, t), L = vec3(0.0); for (int i = 0; i < 96; i++) { float u = (float(i) + 0.5) / 96.0, a = float(i) * 2.39996, r = sqrt(u); L += textureLod(uEnv, t * r * cos(a) + b * r * sin(a) + n * sqrt(1.0 - u), 0.0).rgb; } o = vec4(L / 96.0, 1.0); }`;
export const SENSE_VS = HF + `uniform samplerCube uDiffuse; out vec4 oSky, oGround; void main() { vec3 s = textureLod(uDiffuse, vec3(0.0625, 1.0, 0.0625), 0.0).rgb, e = uSunCol.rgb * max(0.12, uSun.y) / PI + s; float l = dot(e, vec3(0.2126, 0.7152, 0.0722)); oSky = vec4(s, 1.55 / (pow(max(l, 0.0), 0.86) * pow(3.0, 0.14) + 0.045)); oGround = vec4((uSunCol.rgb * max(0.0, uSun.y) / PI + s) * vec3(0.13, 0.13, 0.08), 0.0); }`;
export const SENSE_FS = HEAD + `void main() {}`;
export const BACK_VS = HF + `out vec3 vD; void main() { vec2 p = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 4.0 - 1.0; vD = transpose(mat3(uView)) * vec3(p / uProj.xy, 1.0); gl_Position = vec4(p, uProj.w > 0.5 ? 0.0 : 1.0, 1.0); }`;
export const BACK_FS = F + SKYMAP + CLOUD + `in vec3 vD; out vec4 o;
void main() { vec3 d = normalize(vD), c = clearSky(d); float m = dot(d, uSun.xyz), night = uHaze.w;
  if (night > 0.0 && d.y > 0.0) {
    // Distant sodium light scattered in a low layer over the town.
    float town = max(0.0, dot(d.xz, vec2(0.8, -0.6)));
    c += night * vec3(0.013, 0.0046, 0.0012) * sq(sq(town)) * exp(-13.0 * d.y);
    vec3 q = d * 190.0, i = floor(q), f = fract(q) - 0.5; float h = hash13(i); if (h > 0.985) { vec3 r = vec3(hash13(i + 7.0), hash13(i + 13.0), hash13(i + 19.0)) - 0.5; c += smoothstep(0.24, 0.0, length(f - r * 0.5)) * (h - 0.985) * 66.0 * 0.06 * night * smoothstep(0.0, 0.25, d.y); } }
  if (d.y > -0.1) { float rad = uSun.w > 0.5 ? 0.99996 : 0.99998, e = fwidth(m); vec3 disc = uSunCol.rgb * (uSun.w > 0.5 ? 60.0 : 900.0); vec4 k = clouds(d, 0.0); c = c * k.a + k.rgb + disc * smoothstep(rad - e, rad + e, m) * k.a * k.a * k.a; } if (d.y < 0.02) c = mix(c, clearSky(normalize(vec3(d.x, max(d.y, 0.035), d.z))), smoothstep(0.02, -0.01, d.y)); c = mix(c, uGround.rgb * 0.8, smoothstep(-0.015, -0.1, d.y)); o = vec4(squeeze(c * uMisc.x), 1.0); }`; // below: colour of the ground, for the hairline gaps between the polygons of the track
// ---- the finished picture
export const TONE = `
// AgX after Troy Sobotka, polynomial by Benjamin Wrensch: bright colours fade to white as on film. Then a little more contrast and colour
vec3 agx(vec3 c) { const mat3 A = mat3(0.842479062253094, 0.0423282422610123, 0.0423756549057051, 0.0784335999999992, 0.878468636469772, 0.0784336, 0.0792237451477643, 0.0791661274605434, 0.879142973793104), B = mat3(1.19687900512017, -0.0528968517574562, -0.0529716355144438, -0.0980208811401368, 1.15190312990417, -0.0980434501171241, -0.0990297440797205, -0.0989611768448433, 1.15107367264116);
  c = clamp((log2(max(A * c, 1e-10)) + 12.47393) / 16.5, 0.0, 1.0); vec3 x2 = c * c, x4 = x2 * x2; c = 15.5 * x4 * x2 - 40.14 * x4 * c + 31.96 * x4 - 6.868 * x2 * c + 0.4298 * x2 + 0.1191 * c - 0.00232;
  c = pow(max(c, 0.0), vec3(1.42)) * 1.1; float l = dot(c, vec3(0.2126, 0.7152, 0.0722)); c = l + 1.34 * (c - l); c = B * c; return clamp(c - max(c - 0.8, 0.0) * 0.25, 0.0, 1.0); }
`;
const SMOOTHLY = `vec3 smoothly(sampler2D t, vec2 u) { vec2 n = vec2(textureSize(t, 0)), x = u * n - 0.5, f = fract(x); x -= f; vec2 a = f * f, b = a * f, w0 = (1.0 - f) * (1.0 - f) * (1.0 - f) / 6.0, w1 = (4.0 - 6.0 * a + 3.0 * b) / 6.0, w3 = b / 6.0, w2 = 1.0 - w0 - w1 - w3, s0 = w0 + w1, s1 = w2 + w3, h0 = (x - 0.5 + w1 / s0) / n, h1 = (x + 1.5 + w3 / s1) / n; return (textureLod(t, h0, 0.0).rgb * s0.x + textureLod(t, vec2(h1.x, h0.y), 0.0).rgb * s1.x) * s0.y + (textureLod(t, vec2(h0.x, h1.y), 0.0).rgb * s0.x + textureLod(t, h1, 0.0).rgb * s1.x) * s1.y; }\n`;
export const FINAL_FS = F + TONE + SMOOTHLY + `in vec2 uv; out vec4 o; uniform sampler2D uPicture, uBloom, uGlow0, uGlow1, uGlow2; uniform float uGlow, uGain, uFuse;
// from the size at which the scene was drawn to that of the screen: Catmull-Rom over 4 x 4 points, kept between the four nearest ones; then a little sharper
vec3 enlarged(vec2 u) { vec2 n = vec2(textureSize(uPicture, 0)), x = u * n, c = floor(x - 0.5) + 0.5, f = x - c, w0 = f * (-0.5 + f * (1.0 - 0.5 * f)), w1 = 1.0 + f * f * (-2.5 + 1.5 * f), w2 = f * (0.5 + f * (2.0 - 1.5 * f)), w3 = f * f * (-0.5 + 0.5 * f), w = w1 + w2, p0 = (c - 1.0) / n, p3 = (c + 2.0) / n, p = (c + w2 / w) / n;
  vec3 m = texture(uPicture, p).rgb, a = texture(uPicture, vec2(p.x, p0.y)).rgb, b = texture(uPicture, vec2(p0.x, p.y)).rgb, d = texture(uPicture, vec2(p3.x, p.y)).rgb, e = texture(uPicture, vec2(p.x, p3.y)).rgb; vec4 r = vec4(m, 1.0) * w.x * w.y + vec4(a, 1.0) * w.x * w0.y + vec4(b, 1.0) * w0.x * w.y + vec4(d, 1.0) * w3.x * w.y + vec4(e, 1.0) * w.x * w3.y; vec3 low = min(m, min(min(a, b), min(d, e))), high = max(m, max(max(a, b), max(d, e))); return clamp(r.rgb / r.a + (m * 4.0 - a - b - d - e) * uGain, low, high); }
void main() { vec4 g; if (uFuse > 0.0) { vec3 near = smoothly(uGlow1, uv), wide = smoothly(uGlow2, uv); g = vec4(textureLod(uGlow0, uv, 0.0).rgb * 0.34 + near * 0.34 + wide * 0.32, clamp(pow(0.3 / (lum(near * 0.4 + wide * 0.6) + 0.015), uFuse), 0.8, 1.7)); } else g = texture(uBloom, uv);
  vec3 c = unsqueeze(enlarged(uv)); c = mix(c, g.rgb, uGlow) * g.a; vec2 q = uv - 0.5; c *= 1.0 - dot(q, q) * 0.45; c = agx(c * 1.7); c += (dither(gl_FragCoord.xy + 17.0) - 0.5) / 128.0; o = vec4(c, 1.0); }`;

// ---- things near and far at half size, for the shade in corners and for soft smoke
export const NEAR_SOLID_VS = HF + PLACE + `layout(location = 0) in vec3 aPos; void main() { gl_Position = clip(aPos - uEye.xyz); }`;
export const NEAR_VS = HF + PLACE + `layout(location = 0) in vec3 aPos; layout(location = 3) in vec2 aUv; layout(location = 4) in uint aElement; uniform sampler2D uElements; out vec2 vUv; flat out vec4 vE, vS; void main() { ivec2 at = ivec2(int(aElement & 255u) * 4, int(aElement >> 8)); vE = texelFetch(uElements, at, 0); vS = texelFetch(uElements, at + ivec2(2, 0), 0); vUv = aUv; gl_Position = clip(aPos - uEye.xyz); }`;
export const CAR_NEAR_SOLID_VS = HF + PLACE + STREAM + `void main() { gl_Position = clip(place()); }`;
export const CAR_NEAR_VS = HF + PLACE + STREAM + `out vec2 vUv; void main() { vUv = aUv; gl_Position = clip(place()); }`;
// after Jimenez et al., "Practical Realtime Strategies for Accurate Indirect Occlusion": how far the sky is covered by what is near, along two lines through each point
export const CORNER_FS = HF + `in vec2 uv; out vec4 o; uniform sampler2D uNear; vec3 at(vec2 u) { ivec2 m = textureSize(uNear, 0), t = clamp(ivec2(floor(u * vec2(m))), ivec2(0), m - 1); float z = uProj.z / max(NEAR(texelFetch(uNear, t, 0)).r, 1e-7); return vec3(((vec2(t) + 0.5) / vec2(m) * 2.0 - 1.0) / uProj.xy, 1.0) * z; } // (the place of the very point whose distance is read: that of another row, near the horizon, would put dark rows on flat ground)
void main() { vec2 px = uSize.zw * 2.0; vec3 P = at(uv); if (P.z > 160.0) { o = vec4(1.0, min(P.z, 65000.0), 0.0, 1.0); return; } vec3 r = at(uv + vec2(px.x, 0)) - P, l = P - at(uv - vec2(px.x, 0)), t = at(uv + vec2(0, px.y)) - P, b = P - at(uv - vec2(0, px.y)); vec3 dx = abs(r.z) < abs(l.z) ? r : l, dy = abs(t.z) < abs(b.z) ? t : b, N = normalize(cross(dy, dx)); if (dot(N, P) > 0.0) N = -N; vec3 V = -normalize(P);
  float R = clamp(P.z * 0.07, 0.55, 4.0), size = min(R / P.z * uProj.y * 0.5, 0.22); ivec2 c = ivec2(gl_FragCoord.xy) & 3; float n1 = float((c.x * 4 + c.y * 9 + (c.x ^ c.y) * 5) & 15) / 16.0, n2 = float((c.y * 7 + c.x * 5) & 15) / 16.0, vis = 0.0, all = 0.0; vec2 asp = vec2(uSize.y / uSize.x, 1.0);
  for (int s = 0; s < 2; s++) { float a = (float(s) + n1) * PI * 0.5; vec2 w = vec2(cos(a), sin(a)); vec3 D = vec3(w, 0.0), ax = normalize(cross(D, V)), pn = N - ax * dot(N, ax), od = D - V * dot(D, V); float ln = max(length(pn), 1e-4), cn = clamp(dot(pn, V) / ln, 0.0, 1.0), g = sign(dot(od, pn)) * acos(cn); all += ln * (cn + g * sin(g)); for (int k = 0; k < 2; k++) { float e = k == 0 ? -1.0 : 1.0, low = cos(g + e * PI * 0.5), h = low; for (int i = 0; i < 4; i++) { float q = (float(i) + n2 + 0.15) / 4.0; q *= q; vec3 S = at(uv + e * w * asp * (q * size + px.y * 1.2)) - P; float d = length(S), f = d > 1e-4 ? clamp(1.0 - d * d / (R * R), 0.0, 1.0) : 0.0; h = max(h, mix(low, dot(S / max(d, 1e-4), V), f)); } float x = g + clamp(e * acos(clamp(h, -1.0, 1.0)) - g, -PI * 0.5, PI * 0.5); vis += ln * (cn + 2.0 * x * sin(g) - cos(2.0 * x - g)) * 0.25; } }
  // (against what the same two lines would see with nothing in their way: only the mean of all lines through a point sees the whole sky, and far away every row would have its own shade)
  vis = clamp(vis / max(all, 1e-4), 0.0, 1.0); o = vec4(mix(pow(vis, 1.35), 1.0, smoothstep(90.0, 160.0, P.z)), P.z, 0.0, 1.0); }`;
// (evened out over 4 x 4 points that lie on one plane with this one: 1 / distance goes on evenly there, however quickly the ground recedes)
export const SMOOTH_FS = HF + `in vec2 uv; out vec4 o; uniform sampler2D uRaw; void main() { ivec2 c = ivec2(gl_FragCoord.xy), m = textureSize(uRaw, 0) - 1; float d = texelFetch(uRaw, c, 0).g; if (d > 165.0) { o = vec4(1.0, d, 0.0, 1.0); return; }
  #define INV(X, Y) (1.0 / texelFetch(uRaw, clamp(c + ivec2(X, Y), ivec2(0), m), 0).g)
  float z = 1.0 / d, r = INV(1, 0) - z, l = z - INV(-1, 0), t = INV(0, 1) - z, b = z - INV(0, -1), s = 0.0, w = 0.0; vec2 g = vec2(abs(r) < abs(l) ? r : l, abs(t) < abs(b) ? t : b);
  for (int y = -2; y < 2; y++) for (int x = -2; x < 2; x++) { ivec2 q = clamp(c + ivec2(x, y), ivec2(0), m); vec2 v = texelFetch(uRaw, q, 0).rg; float k = max(0.02, 1.0 - abs(1.0 / v.y - z - dot(g, vec2(q - c))) * d * 24.0); s += v.x * k; w += k; } o = vec4(s / w, d, 0.0, 1.0); }`;
// ---- surroundings as the car's paint mirrors them: the track once more, simply lit, on the sides of a cube
export const MIRROR_VS = HF + `layout(location = 0) in vec3 aPos; layout(location = 1) in vec4 aNormal; layout(location = 2) in vec4 aCol; layout(location = 3) in vec2 aUv; layout(location = 4) in uint aElement; uniform sampler2D uElements; uniform vec3 uFrom; uniform int uFace; out vec3 vP, vN; out vec2 vUv; flat out vec4 vE, vS;
void main() { ivec2 at = ivec2(int(aElement & 255u) * 4, int(aElement >> 8)); vE = texelFetch(uElements, at, 0); vS = texelFetch(uElements, at + ivec2(2, 0), 0); vP = aPos - uEye.xyz; vN = aNormal.xyz; vUv = aUv; vec3 d = aPos - uFrom; vec3 q = uFace == 0 ? vec3(-d.z, -d.y, d.x) : uFace == 1 ? vec3(d.z, -d.y, -d.x) : uFace == 2 ? vec3(d.x, d.z, d.y) : uFace == 3 ? vec3(d.x, -d.z, -d.y) : uFace == 4 ? vec3(d.x, -d.y, d.z) : vec3(-d.x, -d.y, -d.z); const float n = 0.4; q.xy *= ${(1 - 4 / SIDE).toFixed(6)}; gl_Position = vec4(q.xy, uProj.w > 0.5 ? n : q.z - 2.0 * n, q.z); }`;
export const MIRROR_FS = F + SKYMAP + HAZE + SHADOW.replace(/float soft[\s\S]*?return s \/ 144\.0; \}\n/, '').replace('soft(c, float(k))', 'texture(uShadowMap, vec4(c.xy, float(k), c.z))') + 'uniform samplerCube uDiffuse; vec3 ambient(vec3 n) { return texture(uDiffuse, n).rgb; }\n' + AROUND.replace(MIRRORS, '').replace('corner()', '1.0').replace(/uniform sampler2D uOcclusion.*\nfloat corner.*\n/, '') + TEXTURES + `in vec3 vP, vN; in vec2 vUv; flat in vec4 vE, vS; layout(location = 0) out vec4 o; uniform bool uHoles; void main() { int f = int(vE.w); vec2 uv = (f & 30) != 0 ? wrap(vUv, f, vS.xy) : vUv; vec4 t = layer(uHaze.w > 0.5 ? vE.y : vE.x, uv, dFdx(vUv) * 1.5, dFdy(vUv) * 1.5); if (uHoles && (f & 1) == 0 && t.a < 0.5) discard; vec3 n = normalize(vN); float open, s = sunlight(vP, n); vec3 c = t.rgb * (uSunCol.rgb / PI * s * clamp(int(vE.z) == 6 ? 0.55 : abs(dot(n, uSun.xyz)), 0.0, 1.0) + around(vP, n.y < -0.3 ? -n : n, open)); if (vE.y != vE.x) c += t.rgb * smoothstep(0.08, 0.5, lum(t.rgb)) * uHaze.w * 0.22; if (uLamps.x > 0.5) c += t.rgb * beams(vP, n); o = vec4(hazed(c, vP), 1.0); }`;
// ---- glow around bright things: the picture made smaller three times by 4, then put together again; and light that the air scatters between shadows
export const SMALL_FS = F + `in vec2 uv; out vec4 o; uniform sampler2D uSource; uniform bool uFirst; vec3 get(vec2 u) { vec3 c = textureLod(uSource, u, 0.0).rgb; if (uFirst) { c = unsqueeze(c); c /= 1.0 + lum(c) * 0.04; } return c; }
void main() { const float W[4] = float[4](0.4653339, 0.9185123, 0.9185123, 0.4653339); vec2 p = 1.0 / vec2(textureSize(uSource, 0)); vec3 a = vec3(0.0); for (int j = 0; j < 4; j++) for (int i = 0; i < 4; i++) a += get(uv + p * (vec2(i, j) * 2.0 - 3.0)) * (W[i] * W[j]); o = vec4(a * (1.0 / 7.659976), 1.0); }`;
export const LARGE_FS = F + SMOOTHLY + `uniform sampler2DArrayShadow uShadowMap; in vec2 uv; out vec4 o; uniform sampler2D uGlow0, uGlow1, uGlow2, uNear; uniform vec4 uShafts;
void main() { vec3 near = smoothly(uGlow1, uv), wide = smoothly(uGlow2, uv), c = textureLod(uGlow0, uv, 0.0).rgb * 0.34 + near * 0.34 + wide * 0.32; float share = 0.0;
  // as the eye does: large dark parts of the picture are brightened, large bright parts darkened a little
  float gain = clamp(pow(0.3 / (lum(near * 0.4 + wide * 0.6) + 0.015), 0.26 * uShafts.y), 0.8, 1.7);
  // how much of the light in the air on the way to what is seen there comes from the sun directly
  if (uShafts.x > 0.0) { vec3 v = transpose(mat3(uView)) * vec3((uv * 2.0 - 1.0) / uProj.xy, 1.0); float k = pow(clamp(dot(normalize(v), uSun.xyz), 0.0, 1.0), 6.0); k = max(k * uShafts.x - 0.003, 0.0); if (k > 0.0) { vec2 e = 1.5 / vec2(textureSize(uNear, 0)); float z = 0.0; for (int i = 0; i < 4; i++) z += NEAR(textureLod(uNear, uv + (vec2(i & 1, i >> 1) * 2.0 - 1.0) * e, 0.0).r); /* (on average: leaves are full of gaps) */ z = min(uProj.z * 4.0 / max(z, 1e-7), 170.0); float j = dither(gl_FragCoord.xy), s = 0.0; vec3 vz = v * z, c0[4], cd[4]; for (int m = 0; m < 4; m++) { c0[m] = uShadow[m][3].xyz - vec3(0.0, 0.0, 0.4 * uCascade[m].x * uCascade[m].z); cd[m] = mat3(uShadow[m]) * vz; } for (int i = 0; i < 14; i++) { float q = (float(i) + j) / 14.0, sum = 0.0, left = 1.0; for (int m = 0; m < 4; m++) { if (uCascade[m].w < 0.5) continue; vec3 p = c0[m] + cd[m] * q; vec2 d = abs(p.xy - 0.5); float a = max(d.x, d.y); if (a > 0.495) continue; if (p.z <= -0.4 * uCascade[m].x * uCascade[m].z || p.z >= 1.0 - 0.4 * uCascade[m].x * uCascade[m].z) { sum += left; left = 0.0; break; } float sh = left * smoothstep(0.495, m == 0 ? 0.38 : m < 3 ? 0.43 : 0.36, a); sum += sh * texture(uShadowMap, vec4(p.xy, float(m), p.z)); left -= sh; if (left < 0.01) break; } s += sum + left; } share = s / 14.0 * (1.0 - exp(-z * 0.006)) * k; } }
  o = vec4(c + uSunCol.rgb * (share * uMisc.x / uShafts.z), gain); }`;
