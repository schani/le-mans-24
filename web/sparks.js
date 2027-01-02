// Bananas visual effects (SimWeather.style 2): drift sparks with road bounce and ground light, boost flames, slipstream air lines and sling ring, burnout smoke, bounce puffs/stars, hop landing dust, and smooth boost FOV.
// Loaded lazily only when a picture carries SimFun words. One instanced draw call, fixed-size typed arrays, no per-frame allocation, both New (scene.js) and Poster (poster.js) looks.
import { HEAD, FRAME, COMMON, HAZE, SKYMAP, LIGHT } from './glsl.js';
import { VOLUME } from './surround.js';
import { N } from './world.js';
import { SIM_WHEEL_WORDS } from './ta.js';
import { HUES, evening, inksFor } from './inks.js';

const MAX_INST = 1536, WORDS = 16; // max quads in one instanced draw call; 4 x vec4 per instance
const MAX_PART = 1024;             // fixed-size pool of simulated world-space particles
const MAX_CARS = 24;
const GRAV = 14.0;

// Instance kinds (aPos.w)
const K_SPARK = 0, K_FLAME = 1, K_GLOW = 2, K_PUFF = 3, K_RIBBON = 4, K_RING = 5, K_STAR = 6;

// SimFun word offsets (engine/sim/sim.h, web/simfields.js)
const F_DRIFT = 0, F_HOP = 2, F_LEVEL = 4, F_BOOST = 5, F_BOOST_OF = 6, F_PUSH = 7, F_TOW = 8, F_START = 10, F_BOUNCE = 11, F_BX = 12, F_BY = 13;

// Colours: linear HDR base for New look; flat bold poster sRGB for Poster look
// Levels 0..3: white, electric blue, fiery orange, neon pink
const SPARK_NEW = [[1.0, 0.94, 0.80, 2.1], [0.05, 0.56, 1.0, 3.8], [1.0, 0.34, 0.02, 4.2], [1.0, 0.06, 0.58, 4.6]];
const SPARK_POS = [[0.97, 0.91, 0.78, 1.0], [0.10, 0.62, 1.0, 1.0], [1.0, 0.44, 0.04, 1.0], [1.0, 0.16, 0.62, 1.0]];
// Boost sources 1..5: 1 blue, 2 orange, 3 pink, 4 start (orange->white), 5 slipstream (pale blue air)
const BOOST_NEW = [
  [1.0, 0.55, 0.12, 3.0],
  [0.04, 0.48, 1.0, 3.6],
  [1.0, 0.32, 0.02, 4.0],
  [1.0, 0.06, 0.56, 4.4],
  [1.0, 0.48, 0.06, 5.2],
  [0.34, 0.82, 1.0, 2.7],
];
const BOOST_POS = [
  [1.0, 0.55, 0.15, 1.0],
  [0.10, 0.60, 1.0, 1.0],
  [1.0, 0.44, 0.04, 1.0],
  [1.0, 0.16, 0.62, 1.0],
  [1.0, 0.54, 0.08, 2.0],
  [0.42, 0.86, 1.0, 1.0],
];

const clamp = (x, a, b) => x < a ? a : x > b ? b : x;
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

const makeVS = (printed) => HEAD + FRAME + COMMON + `
layout(location = 0) in vec4 aPos;  // world xyz, kind
layout(location = 1) in vec4 aDir;  // world streak/axis vector, or (seed, age, mode, extra)
layout(location = 2) in vec4 aCol;  // rgb colour, w intensity / secondary
layout(location = 3) in vec4 aSize; // width/radius, length/height, alpha, phase/angle
out vec2 v; ${printed ? '' : 'out vec3 vP; '}flat out vec4 vCol, vMeta; flat out float vKind, vEm;

vec4 clipEye(vec3 e) { return vec4(e.xy * uProj.xy, uProj.w > 0.5 ? uProj.z : e.z - 2.0 * uProj.z, e.z); }

void main() {
  vec2 q = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.0 - 1.0;
  v = q;
  vKind = aPos.w;
  vCol = aCol;
  vMeta = vec4(aDir.x, aDir.y, aSize.z, aSize.w);
  int kind = int(aPos.w + 0.5);
  vec3 rel = aPos.xyz - uEye.xyz;
  float dRel = length(rel);
  ${printed
    ? 'vEm = 1.0 - smoothstep(140.0, 260.0, dRel);'
    : 'float hk = rel.y * uHaze.y; float haz = exp(-min(uHaze.z * dRel * (abs(hk) > 1e-3 ? (1.0 - exp(-hk)) / hk : 1.0), 40.0)); vEm = (uMisc.x / (1.0 + uMisc.x * 0.68)) * haz;'}
  mat3 V = mat3(uView);

  if (kind == ${K_SPARK} || kind == ${K_FLAME} || kind == ${K_RIBBON}) {
    // Axis-aligned segment from rel to rel + aDir.xyz, padded cleanly at both ends so it never collapses straight-on
    vec3 a = V * rel, b = V * (rel + aDir.xyz);
    if (max(a.z, b.z) <= 0.18) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); ${printed ? '' : 'vP = rel; '}return; }
    if (a.z < 0.18) a = mix(b, a, (b.z - 0.18) / max(b.z - a.z, 1e-5));
    else if (b.z < 0.18) b = mix(a, b, (a.z - 0.18) / max(a.z - b.z, 1e-5));
    vec2 sa = a.xy / a.z, sb = b.xy / b.z, du = sb - sa;
    float sl = length(du);
    vec2 u = sl > 1e-4 ? du / sl : vec2(0.0, 1.0);
    vec2 n = vec2(-u.y, u.x);
    float w = aSize.x, pad = kind == ${K_FLAME} ? w * 0.18 : w * 0.75;
    float endT = q.y * 0.5 + 0.5;
    vec3 e = mix(a, b, endT);
    // Keep thin sparks/ribbons visible in pixels so they never vanish into sub-pixel aliasing
    float minW = e.z / max(uProj.y * uSize.y * 0.5, 1.0) * (kind == ${K_SPARK} ? ${printed ? '2.4' : '1.4'} : 1.0);
    float rw = max(w, minW);
    e.xy += n * (q.x * rw) + u * (q.y < 0.0 ? -pad : pad);
    ${printed ? '' : 'vP = transpose(V) * e;'}
    vMeta = vec4(sl * 0.5 * (a.z + b.z), aSize.y, aSize.z, aSize.w);
    gl_Position = clipEye(e);
    return;
  }

  if (kind == ${K_GLOW}) {
    // Ground-aligned glow decal on the road plane, depth-biased slightly toward eye to prevent Z-fighting
    vec3 up = normalize(aDir.xyz);
    vec3 fwd = abs(up.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
    vec3 t1 = normalize(cross(up, fwd)), t2 = cross(up, t1);
    vec3 p = rel + t1 * (q.x * aSize.x) + t2 * (q.y * aSize.y);
    vec3 e = V * p;
    if (e.z <= 0.15) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); ${printed ? '' : 'vP = p; '}return; }
    ${printed ? '' : 'vP = p;'}
    vec4 g = clipEye(e);
    vec4 h = clipEye(e * (1.0 - min(0.045 / max(-p.y, 0.06), 0.45)));
    gl_Position = vec4(g.xy, h.z / h.w * g.w, g.w);
    return;
  }

  if (kind == ${K_RING}) {
    // 3D ring perpendicular to car ahead vector (aDir.xyz), wrapping around the car
    vec3 ax = normalize(aDir.xyz);
    vec3 ref = abs(ax.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
    vec3 t1 = normalize(cross(ax, ref)), t2 = cross(ax, t1);
    vec3 p = rel + (t1 * q.x + t2 * q.y) * aSize.x;
    vec3 e = V * p;
    if (e.z <= 0.15) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); ${printed ? '' : 'vP = p; '}return; }
    ${printed ? '' : 'vP = p;'}
    vMeta = vec4(aSize.x, aSize.y, aSize.z, aSize.w);
    gl_Position = clipEye(e);
    return;
  }

  // Camera-facing billboard: smoke/dust/bounce puffs (K_PUFF) and stars/flares (K_STAR)
  vec3 e = V * rel;
  if (e.z <= 0.25) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); ${printed ? '' : 'vP = rel; '}return; }
  float ang = aSize.w, ca = cos(ang), sa = sin(ang);
  vec2 rq = vec2(q.x * ca - q.y * sa, q.x * sa + q.y * ca) * vec2(aSize.x, aSize.y);
  e.xy += rq;
  ${printed ? '' : 'vP = transpose(V) * e;'}
  vMeta = vec4(aDir.x, aDir.y, aSize.z, aDir.z);
  gl_Position = clipEye(e);
}
`;

// Shared procedural shapes for both New and Poster looks
const SHAPES = `
float n2(vec2 p) {
  vec2 i = floor(p), f = p - i;
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash12(i), hash12(i + vec2(1.0, 0.0)), f.x),
             mix(hash12(i + vec2(0.0, 1.0)), hash12(i + vec2(1.0, 1.0)), f.x), f.y);
}
float puffShape(vec2 q, float seed, out float shade) {
  float f1 = n2(q * 2.1 + vec2(seed * 7.1, seed * 3.7));
  float f2 = n2(q * 4.5 - vec2(seed * 4.3, seed * 9.2));
  float r = length(q) + (f1 - 0.5) * 0.34 + (f2 - 0.5) * 0.16;
  shade = clamp(0.55 + q.y * 0.45 + (f1 - 0.5) * 0.5, 0.0, 1.0);
  return 1.0 - r;
}
float starDist(vec2 p, float points, float inner) {
  float a = atan(p.y, p.x);
  float s = 6.2831853 / points;
  float k = abs(mod(a + s * 0.5, s) - s * 0.5) / (s * 0.5);
  float rad = mix(1.0, inner, smoothstep(0.0, 1.0, k));
  return length(p) / max(rad, 0.05);
}
`;

const NEW_FS = HEAD + FRAME + COMMON + SKYMAP + HAZE + LIGHT + VOLUME + SHAPES + `
uniform sampler2D uNear;
in vec2 v; in vec3 vP; flat in vec4 vCol, vMeta; flat in float vKind, vEm;
layout(location = 0) out vec4 o;

void main() {
  int kind = int(vKind + 0.5);
  float alpha = vMeta.z;

  if (kind == ${K_SPARK}) {
    // Crisp glowing spark needle: bright hot-white head core, vivid saturated outer streak
    float y = v.y * 0.5 + 0.5; // 0 = head, 1 = tail
    float taper = mix(1.0, 0.08, y);
    float d = abs(v.x) / max(taper, 0.06);
    float along = smoothstep(0.0, 0.10, y) * (1.0 - smoothstep(0.14, 1.0, y));
    float body = exp(-d * d * 3.2) * along;
    float core = exp(-d * d * 13.0) * smoothstep(0.0, 0.06, y) * (1.0 - smoothstep(0.06, 0.55, y));
    float m = body * alpha;
    if (m < 0.004) discard;
    vec3 col = mix(vCol.rgb, vec3(1.0, 0.99, 0.96), clamp(core * 0.72, 0.0, 0.80));
    vec3 hdr = col * vCol.w * (1.0 + 1.3 * core) * vEm;
    vec3 sqc = squeeze(hdr);
    float a = clamp(m * 0.92, 0.0, 0.96);
    o = vec4(sqc * a + sqc * (0.24 * body * alpha), a);
    return;
  }

  if (kind == ${K_FLAME}) {
    // Sculpted supersonic exhaust jet: pinched nozzle root, shock diamonds, tapering tip
    float y = v.y * 0.5 + 0.5; // 0 = exhaust mouth, 1 = tip
    bool airJet = vMeta.w < -0.5;
    float ph = abs(vMeta.w);
    float flick = sin(y * 15.0 - uEye.w * 48.0 + ph * 19.0) * 0.07 + sin(y * 29.0 - uEye.w * 71.0 + ph * 7.0) * 0.035;
    float root = 0.52 + 0.48 * smoothstep(0.0, 0.16, y);
    float width = root * pow(max(0.0, 1.0 - y), airJet ? 0.58 : 0.76) * (0.94 + 0.14 * sin(y * 10.0 - ph * 11.0)) + flick * y;
    float x = abs(v.x) / max(width, 0.04);
    float outer = (1.0 - smoothstep(0.30, 1.02, x)) * smoothstep(0.0, 0.08, y) * (1.0 - smoothstep(0.66, 1.0, y));
    float core = (1.0 - smoothstep(0.0, 0.50, x)) * smoothstep(0.0, 0.06, y) * (1.0 - smoothstep(0.32, 0.78, y));
    float diamond = (0.5 + 0.5 * cos(y * 22.0 - uEye.w * 30.0 + ph)) * (1.0 - smoothstep(0.0, 0.42, x)) * (1.0 - y);
    float mask = outer * alpha;
    if (mask < 0.004) discard;
    // Start boost (vCol.w > 4.8) pushes hotter toward incandescent white
    float hot = clamp(core * 0.62 + diamond * 0.24 + (vCol.w > 4.8 ? 0.30 * (1.0 - y) : 0.0), 0.0, 0.88);
    vec3 coreCol = airJet ? vec3(0.92, 0.98, 1.0) : vec3(1.0, 0.98, 0.92);
    vec3 col = mix(vCol.rgb, coreCol, hot);
    vec3 hdr = col * vCol.w * (0.85 + 1.15 * core + 0.40 * diamond) * vEm;
    vec3 sqc = squeeze(hdr);
    float a = clamp(mask * (airJet ? 0.56 : 0.84), 0.0, 0.92);
    o = vec4(sqc * a + sqc * (0.20 * mask), a);
    return;
  }

  if (kind == ${K_GLOW}) {
    // Soft ground light pool under drifting wheels / boost exhausts (pure additive in squeezed space)
    float r2 = dot(v, v);
    if (r2 >= 1.0) discard;
    float fall = (1.0 - r2); fall *= fall;
    float nightBoost = mix(0.32, 0.95, uHaze.w);
    vec3 g = squeeze(vCol.rgb * (2.6 * nightBoost) * vEm) * (fall * alpha * mix(0.34, 0.72, uHaze.w));
    o = vec4(g, 0.0);
    return;
  }

  if (kind == ${K_PUFF}) {
    // Lit smoke / hop dust / bounce puff with soft depth fade against uNear
    float shade;
    float d = puffShape(v, vMeta.x, shade);
    if (d <= 0.0) discard;
    float softEdge = smoothstep(0.0, 0.42, d);
    ivec2 nc = clamp(ivec2(gl_FragCoord.xy * 0.5), ivec2(0), textureSize(uNear, 0) - 1);
    float behind = uProj.z / max(NEAR(texelFetch(uNear, nc, 0)).r, 1e-7) - 1.0 / gl_FragCoord.w;
    float depthFade = clamp(behind * 1.8, 0.0, 1.0);
    float a = softEdge * alpha * depthFade;
    if (a < 0.004) discard;
    vec3 amb = ambient(vec3(0.0, 1.0, 0.0));
    if (uHaze.w > 0.0) amb += textureLod(uLampMap, cell(vP), 0.0).rgb * uHaze.w * 0.85;
    vec3 lit = uSunCol.rgb * (0.25 + 0.45 * shade) / PI + amb * (0.55 + 0.45 * shade);
    vec3 c = vCol.rgb * lit;
    // Bounce puffs (vMeta.w > 1.5) carry a slight warm comic pop so they read at night too
    if (vMeta.w > 1.5) c += vCol.rgb * (0.35 / max(uMisc.x, 0.25));
    vec3 sqc = squeeze(hazed(c, vP) * uMisc.x);
    o = vec4(sqc * a, a);
    return;
  }

  if (kind == ${K_RIBBON}) {
    // Sleek slipstream airflow line
    float y = v.y * 0.5 + 0.5;
    float taper = sin(y * PI);
    float d = abs(v.x) / max(taper, 0.05);
    float a = exp(-d * d * 3.2) * taper * alpha;
    if (a < 0.004) discard;
    vec3 sqc = squeeze(vCol.rgb * vCol.w * vEm);
    o = vec4(sqc * a * 0.72 + sqc * (0.22 * a), a * 0.65);
    return;
  }

  if (kind == ${K_RING}) {
    // Expanding 3D slipstream sling shock ring around the car
    float r = length(v);
    float thick = vMeta.y;
    float ring = exp(-sq((r - 0.82) / max(thick, 0.02)) * 2.5) * smoothstep(1.0, 0.88, r);
    float inner = exp(-sq((r - 0.66) / max(thick * 0.7, 0.02)) * 3.0) * 0.45;
    float m = (ring + inner) * alpha;
    if (m < 0.004) discard;
    vec3 sqc = squeeze(mix(vCol.rgb, vec3(1.0), ring * 0.55) * vCol.w * vEm);
    o = vec4(sqc * m * 0.8 + sqc * (0.25 * m), clamp(m * 0.65, 0.0, 0.85));
    return;
  }

  // K_STAR: bounce comic stars (mode 0), spark level-up burst / contact glow (mode 1/2)
  float mode = vMeta.w;
  if (mode < 0.5) {
    // Crisp 5-point impact star with warm amber outline so it pops against bright daylight too
    float sd = starDist(v, 5.0, 0.40);
    float a = (1.0 - smoothstep(0.72, 0.96, sd)) * alpha;
    if (a < 0.004) discard;
    float inner = 1.0 - smoothstep(0.45, 0.72, sd);
    float core = 1.0 - smoothstep(0.0, 0.42, sd);
    vec3 rim = vCol.rgb * vec3(0.65, 0.35, 0.08);
    vec3 col = mix(rim, mix(vCol.rgb, vec3(1.0, 0.99, 0.92), core * 0.78), inner);
    vec3 sqc = squeeze(col * vCol.w * vEm);
    o = vec4(sqc * a, a);
  } else if (mode < 1.5) {
    // 4-point spark level-up burst flare
    float sd = starDist(v, 4.0, 0.16);
    float r = length(v);
    float star = (1.0 - smoothstep(0.35, 0.98, sd));
    float halo = exp(-r * r * 5.0) * 0.65;
    float m = (star + halo) * alpha;
    if (m < 0.004) discard;
    vec3 sqc = squeeze(mix(vCol.rgb, vec3(1.0), clamp(star * 0.7 + exp(-r * r * 14.0), 0.0, 0.92)) * vCol.w * vEm);
    float a = clamp(star * alpha * 0.85, 0.0, 0.9);
    o = vec4(sqc * a + sqc * (halo * alpha * 0.55), a);
  } else {
    // Tight contact-patch / exhaust mouth core glow
    float r2 = dot(v, v);
    if (r2 >= 1.0) discard;
    float core = exp(-r2 * 6.0);
    float halo = (1.0 - r2); halo *= halo;
    float m = (core * 0.85 + halo * 0.45) * alpha;
    vec3 sqc = squeeze(mix(vCol.rgb, vec3(1.0), core * 0.75) * vCol.w * vEm);
    o = vec4(sqc * m * 0.72, clamp(core * alpha * 0.55, 0.0, 0.65));
  }
}
`;

// Poster look: flat stepped inks, crisp cut() edges, bold dark accents, zero mushy alpha
const POSTER_FS = HEAD + FRAME + COMMON + HUES + SHAPES + `
in vec2 v; flat in vec4 vCol, vMeta; flat in float vKind, vEm;
layout(location = 0) out vec4 o;
float cut(float x) { return clamp(x / max(fwidth(x), 1e-4) + 0.5, 0.0, 1.0); }

void main() {
  int kind = int(vKind + 0.5);
  float alpha = vMeta.z * vEm;
  float n = uHaze.w;
  vec3 inkDark = mix(DARK, NIGHT3 * 0.55, n);
  if (alpha < 0.01) discard;

  if (kind == ${K_SPARK}) {
    // Long pointed comic spark stroke: crisp dark/cream border + vivid flat level colour + bright cream core
    float y = v.y * 0.5 + 0.5;
    float taper = mix(1.0, 0.05, y) * smoothstep(0.0, 0.11, y);
    float outer = cut(taper - abs(v.x));
    if (outer < 0.01) discard;
    float inner = cut(taper * 0.72 - abs(v.x)) * cut(y - 0.04) * cut(0.93 - y);
    float core = cut(taper * 0.36 - abs(v.x)) * cut(y - 0.07) * cut(0.64 - y);
    vec3 rimCol = mix(inkDark, CREAM, n * 0.72);
    vec3 col = mix(rimCol, vCol.rgb, inner);
    col = mix(col, CREAM, core);
    float a = outer * clamp(alpha * 1.30, 0.0, 1.0);
    o = vec4(col * a, a);
    return;
  }

  if (kind == ${K_FLAME}) {
    // Comic flame tongue: pointed tip with bold jagged asymmetric licks animated in ~12 Hz steps, 3 flat ink tones
    float y = v.y * 0.5 + 0.5;
    bool airJet = vMeta.w < -0.5;
    float ph = abs(vMeta.w);
    float tick = floor(uEye.w * 12.0 + ph * 3.7);
    float s1 = hash12(vec2(tick, ph * 13.1));
    float s2 = hash12(vec2(tick + 7.0, ph * 29.3));
    float side = v.x < 0.0 ? 0.0 : 1.0;
    float hSide = hash12(vec2(tick + side * 19.0, floor(y * 3.8 + s1 * 1.7)));
    float saw = abs(fract(y * 3.1 + s1 * 0.85 + side * 0.45) * 2.0 - 1.0);
    float tooth = (saw - 0.30) * (0.36 + 0.26 * hSide) * smoothstep(0.06, 0.22, y) * (1.0 - smoothstep(0.70, 1.0, y));
    float bend = (s2 - 0.5) * 0.24 * y * y;
    float ax = abs(v.x - bend);
    float env = 0.66 * (0.42 + 0.58 * smoothstep(0.0, 0.16, y)) * pow(max(0.0, 1.0 - y), airJet ? 0.68 : 0.90);
    float profile = env + tooth;
    float outer = cut(profile - ax) * cut(y - 0.02);
    if (outer < 0.01) discard;
    float saw2 = abs(fract(y * 3.7 + s2 * 1.1 + side * 0.31) * 2.0 - 1.0);
    float tooth2 = (saw2 - 0.42) * 0.20 * smoothstep(0.06, 0.20, y) * (1.0 - y);
    float midP = max(0.0, (env * 0.78 + tooth * 0.62) - 0.06);
    float coreP = max(0.0, env * (vCol.w > 1.5 ? 0.56 : 0.44) + tooth2) * cut((vCol.w > 1.5 ? 0.76 : 0.64) + s1 * 0.14 - y);
    float mid = cut(midP - ax) * cut(y - 0.04) * cut(0.92 - y);
    float core = cut(coreP - ax) * cut(y - 0.05);
    vec3 rimCol = airJet ? mix(vCol.rgb, NIGHT5, 0.35) : mix(inkDark, vCol.rgb * 0.42, 0.22);
    vec3 col = mix(rimCol, vCol.rgb, mid);
    col = mix(col, CREAM, core);
    float outA = outer * (airJet ? 0.82 : 1.0) * clamp(alpha * 1.25, 0.0, 1.0);
    o = vec4(col * outA, outA);
    return;
  }

  if (kind == ${K_GLOW}) {
    // Flat stepped ink pool on the road under drifting rear wheels / exhausts
    float r = length(v);
    if (r >= 1.0) discard;
    float outer = cut(0.94 - r);
    float inner = cut(0.52 - r);
    float a = outer * (0.20 + 0.22 * inner) * alpha * mix(0.85, 1.20, n);
    vec3 col = mix(vCol.rgb, CREAM, inner * 0.25);
    o = vec4(col * a, a);
    return;
  }

  if (kind == ${K_PUFF}) {
    // Bold comic cloud puff: hard-cut silhouette, 2-step lit/shaded ink, thin dark ink outline
    float shade;
    float d = puffShape(v, vMeta.x, shade);
    float outer = cut(d);
    if (outer < 0.01) discard;
    float rim = outer * (1.0 - cut(d - 0.085));
    vec3 litC = vMeta.w > 1.5 ? CREAM : mix(CREAM, vCol.rgb, 0.35);
    vec3 shC = vMeta.w > 1.5 ? mix(SAND, vCol.rgb, 0.4) : mix(TAN, SHADE, 0.45);
    if (n > 0.0 && vMeta.w < 1.5) { litC = mix(litC, NIGHT5, n * 0.65); shC = mix(shC, NIGHT4, n * 0.75); }
    vec3 col = mix(shC, litC, cut(shade - 0.42));
    col = mix(col, inkDark, rim * 0.85);
    float a = outer * clamp(alpha * 1.15, 0.0, 0.96);
    o = vec4(col * a, a);
    return;
  }

  if (kind == ${K_RIBBON}) {
    // Sharp pointed poster speed/slipstream stroke
    float y = v.y * 0.5 + 0.5;
    float taper = sin(y * PI);
    float a = cut(taper - abs(v.x)) * alpha * 0.85;
    if (a < 0.01) discard;
    vec3 col = mix(vCol.rgb, CREAM, cut(taper * 0.45 - abs(v.x)));
    o = vec4(col * a, a);
    return;
  }

  if (kind == ${K_RING}) {
    // Crisp flat-ink shock ring with inner cream accent
    float r = length(v);
    float t = max(vMeta.y * 0.68, 0.032);
    float outer = cut(t - abs(r - 0.82));
    float inner = cut(t * 0.45 - abs(r - 0.66));
    float a = max(outer, inner * 0.75) * alpha * 0.86;
    if (a < 0.01) discard;
    vec3 col = mix(vCol.rgb, CREAM, max(inner, cut(t * 0.42 - abs(r - 0.82))));
    o = vec4(col * a, a);
    return;
  }

  // K_STAR: bold ink-outlined comic stars & level-up starbursts
  float mode = vMeta.w;
  if (mode < 0.5) {
    float sd = starDist(v, 5.0, 0.42);
    float outer = cut(0.95 - sd);
    if (outer < 0.01) discard;
    float inside = cut(0.76 - sd);
    float core = cut(0.42 - sd);
    vec3 col = mix(inkDark, mix(vCol.rgb, CREAM, core), inside);
    float a = outer * alpha;
    o = vec4(col * a, a);
  } else if (mode < 1.5) {
    float sd = starDist(v, 4.0, 0.20);
    float outer = cut(0.95 - sd);
    if (outer < 0.01) discard;
    float core = cut(0.54 - sd);
    vec3 col = mix(vCol.rgb, CREAM, core);
    float a = outer * alpha;
    o = vec4(col * a, a);
  } else {
    float r = length(v);
    float outer = cut(0.88 - r);
    if (outer < 0.01) discard;
    float core = cut(0.48 - r);
    vec3 col = mix(vCol.rgb, CREAM, core);
    float a = outer * alpha * 0.85;
    o = vec4(col * a, a);
  }
}
`;

export class Sparks {
  constructor(s) {
    this.s = s;
    const { gl } = s;
    this.printed = !!s.printed;
    this.p = s.program(makeVS(this.printed), this.printed ? POSTER_FS : NEW_FS, this.printed ? {} : { uNear: 23 });
    this.buf = new Float32Array(MAX_INST * WORDS);
    this.count = 0;
    this.vao = gl.createVertexArray();
    this.vb = gl.createBuffer();
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vb);
    gl.bufferData(gl.ARRAY_BUFFER, this.buf.byteLength, gl.STREAM_DRAW);
    for (let i = 0; i < 4; i++) {
      gl.enableVertexAttribArray(i);
      gl.vertexAttribPointer(i, 4, gl.FLOAT, false, WORDS * 4, i * 16);
      gl.vertexAttribDivisor(i, 1);
    }
    gl.bindVertexArray(null);

    // Fixed-size simulated particle pool (flat typed arrays, zero GC)
    this.pKind = new Uint8Array(MAX_PART);
    this.pX = new Float32Array(MAX_PART); this.pY = new Float32Array(MAX_PART); this.pZ = new Float32Array(MAX_PART);
    this.pVX = new Float32Array(MAX_PART); this.pVY = new Float32Array(MAX_PART); this.pVZ = new Float32Array(MAX_PART);
    this.pAge = new Float32Array(MAX_PART); this.pLife = new Float32Array(MAX_PART);
    this.pSize0 = new Float32Array(MAX_PART); this.pSize1 = new Float32Array(MAX_PART);
    this.pFloor = new Float32Array(MAX_PART);
    this.pR = new Float32Array(MAX_PART); this.pG = new Float32Array(MAX_PART); this.pB = new Float32Array(MAX_PART); this.pW = new Float32Array(MAX_PART);
    this.pSeed = new Float32Array(MAX_PART); this.pMode = new Float32Array(MAX_PART);
    this.pHead = 0;
    this.pActive = 0;

    // Pre-allocated per-car persistent state (up to 24 sim cars)
    this.cars = Array.from({ length: MAX_CARS }, () => ({
      has: false, px: 0, py: 0, pz: 0, vx: 0, vy: 0, vz: 0,
      prevLevel: 0, boostAge: 0, prevBoostOf: 0, prevTow: 0,
      peakHop: 0, bounceCd: 0, sparkAcc: 0, smokeAcc: 0, emberAcc: 0,
    }));
    // Scratch buffers for wheel coordinates (4 wheels * 3 floats) and skidder centres
    this._skX = new Float32Array(40); this._skY = new Float32Array(40); this._skZ = new Float32Array(40);
    this._carX = new Float32Array(32); this._carY = new Float32Array(32); this._carZ = new Float32Array(32);
    this._bounceAt = new Float64Array(4); // timestamps of recent bounce bursts (global cap of 4)
    this._inkSet = null; this._inkLow = -1;
    this.clear();
  }

  clear() {
    this.pAge.fill(0); this.pLife.fill(0);
    this.pHead = 0; this.pActive = 0;
    this.count = 0;
    this.time = -1;
    this.track = null;
    this.fov = 1; this.zoom = 1;
    this._hasPrevCam = false;
    this._prevEyeX = this._prevEyeY = this._prevEyeZ = 0;
    this._prevPlX = this._prevPlY = this._prevPlZ = 0;
    this._prevPDist = 0;
    this._bounceAt.fill(-10);
    this.rng = 0x51a7c3d1;
    for (let i = 0; i < MAX_CARS; i++) {
      const c = this.cars[i];
      c.has = false; c.vx = c.vy = c.vz = 0;
      c.prevLevel = 0; c.boostAge = 0; c.prevBoostOf = 0; c.prevTow = 0;
      c.peakHop = 0; c.bounceCd = 0; c.sparkAcc = 0; c.smokeAcc = 0; c.emberAcc = 0;
    }
  }

  idle() {
    this.count = 0;
    this.fov = 1; this.zoom = 1;
  }

  // Fast deterministic PRNG in [0, 1)
  rnd() {
    let x = this.rng | 0;
    x ^= x << 13; x ^= x >>> 17; x ^= x << 5;
    this.rng = x;
    return (x >>> 0) / 4294967296;
  }

  spawn(kind, x, y, z, vx, vy, vz, life, size0, size1, floorY, r, g, b, w, mode = 0) {
    const i = this.pHead;
    this.pHead = (i + 1) & (MAX_PART - 1);
    this.pKind[i] = kind;
    this.pX[i] = x; this.pY[i] = y; this.pZ[i] = z;
    this.pVX[i] = vx; this.pVY[i] = vy; this.pVZ[i] = vz;
    this.pAge[i] = 0; this.pLife[i] = life;
    this.pSize0[i] = size0; this.pSize1[i] = size1;
    this.pFloor[i] = floorY;
    this.pR[i] = r; this.pG[i] = g; this.pB[i] = b; this.pW[i] = w;
    this.pSeed[i] = this.rnd();
    this.pMode[i] = mode;
  }

  put(kind, px, py, pz, dx, dy, dz, r, g, b, w, sx, sy, alpha, phase) {
    const n = this.count;
    if (n >= MAX_INST || alpha <= 0.004) return;
    const o = n * WORDS, f = this.buf;
    f[o] = px; f[o + 1] = py; f[o + 2] = pz; f[o + 3] = kind;
    f[o + 4] = dx; f[o + 5] = dy; f[o + 6] = dz; f[o + 7] = 0;
    f[o + 8] = r; f[o + 9] = g; f[o + 10] = b; f[o + 11] = w;
    f[o + 12] = sx; f[o + 13] = sy; f[o + 14] = alpha; f[o + 15] = phase;
    this.count = n + 1;
  }

  step(pic, cam, cars, time) {
    const s = this.s, W = pic.wheels;
    if (!W || W.length <= 4) { this.idle(); return; }
    const WU = W._u32 ??= new Uint32Array(W.buffer, W.byteOffset, W.length);
    const skN = WU[0], simN = WU[2], sOff = WU[3], fAt = sOff + simN * SIM_WHEEL_WORDS;
    const fw = simN > 0 && fAt < W.length ? WU[fAt] : 0;
    if (!fw || fAt + 1 + simN * fw > W.length) { this.idle(); return; }

    // Detect track change, restart, or rewind
    if (this.track !== s.track || this.time < 0 || time < this.time - 0.5 || time - this.time > 0.6) {
      this.clear();
      this.track = s.track;
      this.time = time;
    }
    const rawDt = time - this.time;
    const dt = rawDt > 0 ? Math.min(0.05, rawDt) : 0;
    this.time = time;

    const ex = cam.eye[0], ey = cam.eye[1], ez = cam.eye[2];
    const cah0 = cam.ahead[0], cah1 = cam.ahead[1], cah2 = cam.ahead[2];
    const spPal = this.printed ? SPARK_POS : SPARK_NEW;
    const boPal = this.printed ? BOOST_POS : BOOST_NEW;

    // Precompute skidder car centres and rendered car world positions (zero allocation)
    const skLim = Math.min(skN, 40), skX = this._skX, skY = this._skY, skZ = this._skZ;
    for (let c = 0; c < skLim; c++) {
      const q = 4 + c * 24;
      skX[c] = (W[q] + W[q + 4] + W[q + 8] + W[q + 12]) * 0.25;
      skY[c] = (W[q + 2] + W[q + 6] + W[q + 10] + W[q + 14]) * 0.25;
      skZ[c] = -(W[q + 1] + W[q + 5] + W[q + 9] + W[q + 13]) * 0.25;
    }
    const cLim = Math.min(cars.length, 32), carX = this._carX, carY = this._carY, carZ = this._carZ;
    for (let k = 0; k < cLim; k++) {
      const a = cars[k].at;
      carX[k] = a[0] + ex; carY[k] = a[1] + ey; carZ[k] = a[2] + ez;
    }

    // Player world position (from scene notes, valid even when cam.inside)
    const sc = pic.scene, scU = pic.sceneU;
    const hasPlayer = !!(scU && scU[N.PLAYER + 3]);
    const plX = hasPlayer ? sc[N.PLAYER] : 0, plY = hasPlayer ? sc[N.PLAYER + 2] : 0, plZ = hasPlayer ? -sc[N.PLAYER + 1] : 0;

    // 1. Advance existing simulated particles (frozen when paused: dt === 0)
    if (dt > 0) {
      const pk = this.pKind, pX = this.pX, pY = this.pY, pZ = this.pZ;
      const pVX = this.pVX, pVY = this.pVY, pVZ = this.pVZ;
      const pAge = this.pAge, pLife = this.pLife, pFloor = this.pFloor;
      const dragSpark = Math.exp(-dt * 2.1), dragPuff = Math.exp(-dt * 2.6);
      for (let i = 0; i < MAX_PART; i++) {
        const life = pLife[i];
        if (life <= 0) continue;
        const age = pAge[i] + dt;
        if (age >= life) { pLife[i] = 0; continue; }
        pAge[i] = age;
        const k = pk[i];
        if (k === K_SPARK) {
          pVY[i] -= GRAV * dt;
          pX[i] += pVX[i] * dt; pY[i] += pVY[i] * dt; pZ[i] += pVZ[i] * dt;
          pVX[i] *= dragSpark; pVZ[i] *= dragSpark;
          const fl = pFloor[i];
          if (pY[i] < fl && pVY[i] < 0) {
            pY[i] = fl;
            pVY[i] = -pVY[i] * 0.48;
            pVX[i] *= 0.78; pVZ[i] *= 0.78;
          }
        } else if (k === K_PUFF) {
          pX[i] += pVX[i] * dt; pY[i] += pVY[i] * dt; pZ[i] += pVZ[i] * dt;
          pVX[i] *= dragPuff; pVY[i] *= dragPuff; pVZ[i] *= dragPuff;
        } else if (k === K_STAR) {
          if (this.pMode[i] < 0.5) pVY[i] -= 9.5 * dt; // bounce stars arc softly
          pX[i] += pVX[i] * dt; pY[i] += pVY[i] * dt; pZ[i] += pVZ[i] * dt;
        } else if (k === K_RING || k === K_RIBBON) {
          pX[i] += pVX[i] * dt; pY[i] += pVY[i] * dt; pZ[i] += pVZ[i] * dt;
        }
      }
    }

    // Reset instance output buffer for this frame
    this.count = 0;

    // Track player boost, position & heading for camera FOV kick
    let playerBoost = 0, playerPush = 0, playerAhX = cah0, playerAhY = cah1, playerAhZ = cah2, playerSpeed = 0;
    let playerFound = hasPlayer, plPosX = plX, plPosY = plY, plPosZ = plZ;
    const shapes = s.wheels?.shapes;
    const nSim = Math.min(simN, MAX_CARS);

    // 2. Process every sim car's SimFun block
    for (let i = 0; i < nSim; i++) {
      const so = sOff + i * SIM_WHEEL_WORDS;
      const sx = W[so], sy = W[so + 1], sz = W[so + 2];
      const fb = fAt + 1 + i * fw;
      const drift = W[fb + F_DRIFT], hop = W[fb + F_HOP], level = clamp(Math.round(W[fb + F_LEVEL]), 0, 3);
      const boost = W[fb + F_BOOST], boostOf = clamp(Math.round(W[fb + F_BOOST_OF]), 0, 5), push = clamp(W[fb + F_PUSH], 0, 1);
      const tow = clamp(W[fb + F_TOW], 0, 1), start = W[fb + F_START];
      const bounce = W[fb + F_BOUNCE], bx = W[fb + F_BX], by = W[fb + F_BY];

      const cs = this.cars[i];
      if (cs.bounceCd > 0 && dt > 0) cs.bounceCd = Math.max(0, cs.bounceCd - dt);

      // Estimate car world velocity cleanly (reset on teleport)
      if (!cs.has) {
        cs.px = sx; cs.py = sy; cs.pz = sz; cs.vx = cs.vy = cs.vz = 0; cs.has = true;
      } else if (dt > 0) {
        const dx = sx - cs.px, dy = sy - cs.py, dz = sz - cs.pz;
        const stepD = Math.hypot(dx, dy, dz);
        if (stepD > 14) {
          cs.vx = cs.vy = cs.vz = 0; cs.prevLevel = 0; cs.boostAge = 0; cs.prevBoostOf = 0; cs.peakHop = 0;
        } else {
          const k = 1 - Math.exp(-dt * 18);
          cs.vx += (dx / dt - cs.vx) * k; cs.vy += (dy / dt - cs.vy) * k; cs.vz += (dz / dt - cs.vz) * k;
        }
        cs.px = sx; cs.py = sy; cs.pz = sz;
      }

      // Match to nearest skidder (wheel contact points + axes) and rendered car (dimensions)
      let sk = -1, bestSk = 12.25;
      for (let c = 0; c < skLim; c++) {
        const d2 = (skX[c] - sx) ** 2 + (skY[c] - sy) ** 2 + (skZ[c] - sz) ** 2;
        if (d2 < bestSk) { bestSk = d2; sk = c; }
      }
      let rc = null, bestRc = 12.25;
      for (let k = 0; k < cLim; k++) {
        const d2 = (carX[k] - sx) ** 2 + (carY[k] - sy) ** 2 + (carZ[k] - sz) ** 2;
        if (d2 < bestRc) { bestRc = d2; rc = cars[k]; }
      }

      // Check if this sim car is the player's car (also works on saved .frm files without N.PLAYER)
      const isPlayer = (hasPlayer && (sx - plX) ** 2 + (sy - plY) ** 2 + (sz - plZ) ** 2 < 9) || !!rc?.own;

      // Orientation axes (renderer world space: y up, right = cross(ahead, up))
      let ahX = 1, ahY = 0, ahZ = 0, upX = 0, upY = 1, upZ = 0, rtX = 0, rtY = 0, rtZ = 1;
      if (sk >= 0) {
        const q = 4 + sk * 24;
        ahX = W[q + 18]; ahY = W[q + 20]; ahZ = -W[q + 19];
        upX = W[q + 21]; upY = W[q + 23]; upZ = -W[q + 22];
        rtX = ahY * upZ - ahZ * upY; rtY = ahZ * upX - ahX * upZ; rtZ = ahX * upY - ahY * upX;
        const rl = Math.hypot(rtX, rtY, rtZ) || 1; rtX /= rl; rtY /= rl; rtZ /= rl;
      } else if (rc) {
        ahX = rc.ahead[0]; ahY = rc.ahead[1]; ahZ = rc.ahead[2];
        upX = rc.up[0]; upY = rc.up[1]; upZ = rc.up[2];
        rtX = rc.right[0]; rtY = rc.right[1]; rtZ = rc.right[2];
      }

      const spd = Math.hypot(cs.vx, cs.vy, cs.vz);
      if (isPlayer) {
        playerFound = true; plPosX = sx; plPosY = sy; plPosZ = sz;
        playerBoost = boost; playerPush = push;
        playerAhX = ahX; playerAhY = ahY; playerAhZ = ahZ;
        playerSpeed = spd;
      }

      // Update per-car boost age and slipstream/hop transitions even if briefly off-screen
      const boostActive = boost > 0.005 && boostOf >= 1;
      const boostJustStarted = boostActive && (cs.prevBoostOf !== boostOf || cs.boostAge === 0);
      if (boostActive) {
        if (cs.prevBoostOf !== boostOf) cs.boostAge = 0.001;
        else if (dt > 0) cs.boostAge += dt;
      } else {
        cs.boostAge = 0;
      }
      const slingJustFired = boostOf === 5 && boostActive && cs.prevBoostOf !== 5;
      cs.prevBoostOf = boostActive ? boostOf : 0;

      const levelUp = drift !== 0 && level > cs.prevLevel && level >= 1;
      cs.prevLevel = drift !== 0 ? level : 0;

      if (hop > cs.peakHop) cs.peakHop = hop;
      const justLanded = cs.peakHop > 0.035 && hop < 0.015;
      if (justLanded) cs.peakHop = 0;
      cs.prevTow = tow;

      // Distance & frustum LOD culling
      const toX = sx - ex, toY = sy - ey, toZ = sz - ez;
      const dist = Math.hypot(toX, toY, toZ);
      const aheadDot = toX * cah0 + toY * cah1 + toZ * cah2;
      if (dist > 145 || aheadDot < -7) continue;
      // Don't draw particles right inside cockpit/bonnet camera on top of the player's own lens
      const ownInside = isPlayer && dist < 3.0;
      const lod = isPlayer ? 1.0 : dist < 24 ? 0.65 : dist < 55 ? 0.35 : dist < 95 ? 0.18 : 0.10;

      // Car dimensions from measured shape or fallback
      const sh = rc ? shapes?.get(rc.id)?.shape : null;
      const loX = sh ? sh[0] : -2.15, hiX = sh ? sh[1] : 2.15;
      const halfW = sh ? sh[2] : 0.94, carH = sh ? sh[3] : 1.15;
      const floorY = sk >= 0 ? Math.min(W[4 + sk * 24 + 10], W[4 + sk * 24 + 14]) : sy - 0.1;

      // Helper to read wheel k (0 FL, 1 FR, 2 RL, 3 RR) in renderer world space
      const wheelX = (k) => sk >= 0 ? W[4 + sk * 24 + k * 4] : sx + ahX * (k < 2 ? 1.25 : -1.25) + rtX * ((k & 1) ? halfW * 0.85 : -halfW * 0.85);
      const wheelY = (k) => sk >= 0 ? W[4 + sk * 24 + k * 4 + 2] : sy;
      const wheelZ = (k) => sk >= 0 ? -W[4 + sk * 24 + k * 4 + 1] : sz + ahZ * (k < 2 ? 1.25 : -1.25) + rtZ * ((k & 1) ? halfW * 0.85 : -halfW * 0.85);

      // ---- 1. DRIFT SPARKS (rear wheels while drift != 0) ----
      if (drift !== 0 && !ownInside) {
        const outSign = drift > 0 ? 1 : -1; // drift > 0 left turn -> sparks fly right (+rt)
        const col = spPal[level];
        const rates = [46, 92, 118, 144];
        const widths = [0.014, 0.020, 0.026, 0.032];
        const lifes = [0.22, 0.34, 0.42, 0.50];
        const wMul = this.printed ? 1.65 : 1.0;
        const lMul = this.printed ? 1.70 : 1.0;

        // Ground light pool + tight rear-wheel contact flare (deterministic every frame)
        const rlX = wheelX(2), rlY = wheelY(2), rlZ = wheelZ(2);
        const rrX = wheelX(3), rrY = wheelY(3), rrZ = wheelZ(3);
        const gRad = (0.78 + level * 0.38) * (isPlayer ? 1.0 : 0.72) * (this.printed ? 0.80 : 0.92);
        const gInt = (0.20 + level * 0.16) * (0.90 + 0.10 * Math.sin(time * 38 + i * 5));
        if (isPlayer || dist < 52) {
          this.put(K_GLOW, (rlX + rrX) * 0.5 - ahX * 0.25 + rtX * outSign * 0.20, Math.min(rlY, rrY) + 0.035, (rlZ + rrZ) * 0.5 - ahZ * 0.25 + rtZ * outSign * 0.20,
            upX, upY, upZ, col[0], col[1], col[2], col[3], gRad * 1.12, gRad * 0.92, gInt, 0);
        }
        // Tight anchor spark flash right behind each rear tyre contact patch
        const anchorR = (0.12 + level * 0.055) * (this.printed ? 1.25 : 1.0) * (0.88 + 0.16 * Math.sin(time * 54 + i * 3));
        const anchorMode = this.printed ? 1 : 2;
        for (let w = 2; w < 4; w++) {
          const wx = w === 2 ? rlX : rrX, wy = w === 2 ? rlY : rrY, wz = w === 2 ? rlZ : rrZ;
          const sideS = w === 3 ? 1 : -1;
          const outBias = (sideS === outSign) ? 1.15 : 0.85;
          this.put(K_STAR, wx - ahX * 0.22 + rtX * (sideS * 0.06) + upX * 0.08, wy - ahY * 0.22 + upY * 0.08, wz - ahZ * 0.22 + rtZ * (sideS * 0.06) + upZ * 0.08,
            0, 0, anchorMode, col[0], col[1], col[2], col[3] * 1.1, anchorR * outBias, anchorR * outBias, (0.50 + level * 0.13) * outBias, time * 5 + w);
        }

        // Level-up burst: crisp low spray + starburst at both rear wheels
        if (levelUp && dt > 0) {
          const burstN = Math.max(4, Math.round(12 * lod));
          for (let w = 2; w < 4; w++) {
            const wx = w === 2 ? rlX : rrX, wy = w === 2 ? rlY : rrY, wz = w === 2 ? rlZ : rrZ;
            const sideS = w === 3 ? 1 : -1;
            const bR = 0.42 + level * 0.12;
            this.spawn(K_STAR, wx - ahX * 0.20 + rtX * (sideS * 0.08), wy + 0.12, wz - ahZ * 0.20 + rtZ * (sideS * 0.08),
              cs.vx * 0.45, cs.vy * 0.45 + 0.3, cs.vz * 0.45, 0.18, bR, bR * 1.25, wy + 0.02,
              col[0], col[1], col[2], col[3] * 1.35, 1);
            for (let b = 0; b < burstN; b++) {
              const a = (b / burstN) * Math.PI * 0.95 + this.rnd() * 0.22;
              const backS = 4.2 + this.rnd() * 6.0;
              const outS = (3.4 + this.rnd() * 5.8) * outSign * Math.cos(a * 0.45);
              const upS = 0.85 + Math.sin(a) * 2.1 + this.rnd() * 0.8;
              this.spawn(K_SPARK, wx - ahX * 0.22 + rtX * (sideS * 0.08), wy + 0.05, wz - ahZ * 0.22 + rtZ * (sideS * 0.08),
                cs.vx * 0.78 - ahX * backS + rtX * outS, cs.vy * 0.78 + upS, cs.vz * 0.78 - ahZ * backS + rtZ * outS,
                lifes[level] * (0.75 + this.rnd() * 0.50), widths[level] * 1.25 * wMul, (0.024 + level * 0.004) * lMul, wy + 0.02,
                col[0], col[1], col[2], col[3] * 1.25, 0);
            }
          }
        }

        // Continuous drift spark stream (when dt > 0)
        if (dt > 0) {
          cs.sparkAcc += dt * rates[level] * lod;
          let emitN = Math.floor(cs.sparkAcc);
          if (emitN > 12) emitN = 12;
          cs.sparkAcc -= Math.floor(cs.sparkAcc);
          for (let e = 0; e < emitN; e++) {
            // Bias slightly toward outside rear wheel
            const w = this.rnd() < 0.62 ? (outSign > 0 ? 3 : 2) : (outSign > 0 ? 2 : 3);
            const wx = w === 2 ? rlX : rrX, wy = w === 2 ? rlY : rrY, wz = w === 2 ? rlZ : rrZ;
            const sideS = w === 3 ? 1 : -1;
            const backS = 4.2 + this.rnd() * (5.2 + level * 1.8);
            const outS = (2.8 + this.rnd() * (4.0 + level * 1.6)) * outSign + (this.rnd() - 0.5) * 1.8;
            const upS = 0.50 + this.rnd() * (1.35 + level * 0.42);
            const spread = (this.rnd() - 0.5) * 0.18 + sideS * 0.08;
            this.spawn(K_SPARK, wx - ahX * 0.24 + rtX * spread, wy + 0.04, wz - ahZ * 0.24 + rtZ * spread,
              cs.vx * 0.82 - ahX * backS + rtX * outS, cs.vy * 0.82 + upS, cs.vz * 0.82 - ahZ * backS + rtZ * outS,
              lifes[level] * (0.65 + this.rnd() * 0.65), widths[level] * (0.8 + this.rnd() * 0.4) * wMul, (0.020 + level * 0.004) * lMul, wy + 0.02,
              col[0], col[1], col[2], col[3], 0);
          }
        }
      }

      // ---- 2. BOOST FLAMES (exhausts while boost > 0) ----
      if (boostActive && !ownInside) {
        const bCol = boPal[boostOf];
        const ign = cs.boostAge < 0.16 ? 1.0 + 0.42 * (1.0 - cs.boostAge / 0.16) ** 2 : 1.0;
        const endFade = smooth(0.0, 0.32, boost);
        const str = (0.42 + 0.58 * push) * endFade;
        const isSlip = boostOf === 5;
        const exOff = clamp(halfW * (sh && sh[7] > 0.5 ? 0.24 : 0.28), 0.16, 0.36);
        const rearX = sh ? Math.max(sh[0] + 0.14, sh[5] - 0.72) : -2.02;
        const baseY = floorY + 0.31;
        const jb = rc?.jelly;
        const ox = jb ? jb.at[0] + ex : sx, oy = jb ? jb.at[1] + ey : sy, oz = jb ? jb.at[2] + ez : sz;
        const jahX = jb ? jb.ahead[0] : ahX, jahY = jb ? jb.ahead[1] : ahY, jahZ = jb ? jb.ahead[2] : ahZ;
        const jupX = jb ? jb.up[0] : upX, jupY = jb ? jb.up[1] : upY, jupZ = jb ? jb.up[2] : upZ;
        const jrtX = jb ? jb.right[0] : rtX, jrtY = jb ? jb.right[1] : rtY, jrtZ = jb ? jb.right[2] : rtZ;
        const fahX = jb ? jb.uAh[0] : ahX, fahY = jb ? jb.uAh[1] : ahY, fahZ = jb ? jb.uAh[2] : ahZ;
        const cOffY = jb ? (shapes?.get(rc.id)?.floor ?? -0.35) + 0.31 : baseY - sy;

        for (let side = -1; side <= 1; side += 2) {
          const exX = ox + jahX * rearX + jrtX * (side * exOff) + jupX * cOffY;
          const exY = oy + jahY * rearX + jrtY * (side * exOff) + jupY * cOffY;
          const exZ = oz + jahZ * rearX + jrtZ * (side * exOff) + jupZ * cOffY;
          const flick = 1.0 + 0.11 * Math.sin(time * 53 + side * 2.1 + i * 7.3) + 0.05 * Math.sin(time * 89 + side * 4.7);
          const fLen = (0.64 + 0.66 * str) * ign * flick * (isSlip ? 1.15 : 1.0) * (this.printed ? 1.06 : 1.0);
          const fWid = (0.105 + 0.070 * str) * (0.90 + 0.22 * (ign - 1)) * (isSlip ? 1.08 : 1.0) * (this.printed ? 1.50 : 1.0);
          const ph = (i * 0.37 + (side > 0 ? 0.5 : 0.0)) + 1.0;
          this.put(K_FLAME, exX, exY, exZ, -fahX * fLen, -fahY * fLen, -fahZ * fLen,
            bCol[0], bCol[1], bCol[2], bCol[3], fWid, fLen, clamp(str * 1.15, 0, 1), isSlip ? -ph : ph);
          // Tight exhaust mouth glow (New look; in Poster look only a crisp 4-pt star pop on ignition)
          if (!this.printed) {
            const mRad = (0.10 + 0.06 * str) * ign;
            this.put(K_STAR, exX - fahX * 0.08, exY - fahY * 0.08, exZ - fahZ * 0.08,
              0, 0, 2, bCol[0], bCol[1], bCol[2], bCol[3] * 1.0, mRad, mRad, clamp(str * 0.72 * ign, 0, 0.9), 0);
          } else if (cs.boostAge < 0.14) {
            const mRad = 0.24 * (1.0 - cs.boostAge / 0.14);
            this.put(K_STAR, exX - fahX * 0.06, exY - fahY * 0.06, exZ - fahZ * 0.06,
              0, 0, 1, bCol[0], bCol[1], bCol[2], 1.0, mRad, mRad, 0.95, side * 0.4 + time * 8);
          }
        }

        // Ground light pool behind exhausts
        if (isPlayer || dist < 50) {
          const gr = isPlayer ? 1.0 : 0.72;
          this.put(K_GLOW, sx + ahX * (rearX - 0.60), floorY + 0.035, sz + ahZ * (rearX - 0.60),
            upX, upY, upZ, bCol[0], bCol[1], bCol[2], bCol[3], 1.38 * str * ign * gr, 1.08 * str * ign * gr, 0.30 * str, 0);
        }

        // Ignition pop embers + trailing embers/wisps
        if (boostJustStarted && dt > 0 && lod > 0.35 && !isSlip) {
          const exMidX = sx + ahX * (rearX - 0.1), exMidY = baseY, exMidZ = sz + ahZ * (rearX - 0.1);
          for (let e = 0; e < 6; e++) {
            const sp = (this.rnd() - 0.5) * exOff * 2.2;
            const backS = 10 + this.rnd() * 10;
            this.spawn(K_SPARK, exMidX + rtX * sp, exMidY + (this.rnd() - 0.3) * 0.14, exMidZ + rtZ * sp,
              cs.vx * 0.35 - ahX * backS + rtX * (this.rnd() - 0.5) * 3.5, cs.vy * 0.35 + (this.rnd() - 0.2) * 1.8, cs.vz * 0.35 - ahZ * backS + rtZ * (this.rnd() - 0.5) * 3.5,
              0.22 + this.rnd() * 0.14, 0.024, 0.022, floorY + 0.02, bCol[0], bCol[1], bCol[2], bCol[3] * 1.2, 0);
          }
        }
        if (dt > 0 && str > 0.2) {
          cs.emberAcc += dt * (isSlip ? 16 : 26) * str * lod;
          let emN = Math.floor(cs.emberAcc);
          if (emN > 4) emN = 4;
          cs.emberAcc -= Math.floor(cs.emberAcc);
          for (let e = 0; e < emN; e++) {
            const side = this.rnd() < 0.5 ? -1 : 1;
            const exX = sx + ahX * (rearX - 0.35) + rtX * (side * exOff), exZ = sz + ahZ * (rearX - 0.35) + rtZ * (side * exOff);
            const backS = 9 + this.rnd() * 9;
            this.spawn(isSlip ? K_RIBBON : K_SPARK, exX, baseY + (this.rnd() - 0.5) * 0.12, exZ,
              cs.vx * 0.35 - ahX * backS + rtX * (this.rnd() - 0.5) * 2.0, cs.vy * 0.35 + (this.rnd() - 0.3) * 1.4, cs.vz * 0.35 - ahZ * backS + rtZ * (this.rnd() - 0.5) * 2.0,
              0.20 + this.rnd() * 0.14, isSlip ? 0.028 : 0.018, isSlip ? 0.032 : 0.018, floorY + 0.02,
              bCol[0], bCol[1], bCol[2], bCol[3], 0);
          }
        }
      }

      // ---- 3. SLIPSTREAM AIR LINES & SLING BURST ----
      if (tow > 0.02) {
        const nLines = Math.max(2, Math.round((4 + 10 * tow) * lod));
        // Close in around the car as tow rises from 0 to 1
        const rSide = halfW + 1.05 - 0.85 * tow;
        const rTop = carH + 0.72 - 0.56 * tow;
        const tColR = 0.82 - 0.42 * tow, tColG = 0.92 - 0.06 * tow, tColB = 1.0;
        const tEm = this.printed ? 1.0 : 1.5 + 1.8 * tow;
        const flowSpeed = 2.4 + 2.4 * tow;
        const ribLen = 1.15 + 1.55 * tow;
        const ribWid = (0.020 + 0.018 * tow) * (isPlayer ? 1.0 : 0.9);
        const baseA = smooth(0.02, 0.22, tow) * (0.30 + 0.58 * tow);
        for (let m = 0; m < nLines; m++) {
          const frac = (m + 0.5) / nLines;
          // Distribute around sides and over the roof (-0.08*PI .. 1.08*PI)
          const ang = -0.08 * Math.PI + frac * 1.16 * Math.PI;
          const seed = ((i * 31 + m * 17) * 0.6180339) % 1;
          const u = (time * flowSpeed + seed) % 1;
          // Skip lines that would cut directly across cockpit eyes
          if (ownInside && Math.abs(Math.cos(ang)) < 0.55) continue;
          const lx = hiX + 0.9 - u * (hiX - loX + 2.6);
          const cy = Math.sin(ang) * rTop * 0.85 + 0.22;
          const cz = Math.cos(ang) * rSide;
          const px = sx + ahX * lx + upX * (floorY - sy + cy) + rtX * cz;
          const py = sy + ahY * lx + upY * (floorY - sy + cy) + rtY * cz;
          const pz = sz + ahZ * lx + upZ * (floorY - sy + cy) + rtZ * cz;
          const fade = Math.sin(u * Math.PI);
          this.put(K_RIBBON, px, py, pz, -ahX * ribLen, -ahY * ribLen, -ahZ * ribLen,
            tColR, tColG, tColB, tEm, ribWid, ribLen, baseA * fade, m);
        }
      }

      if (slingJustFired && dt > 0 && lod > 0.25) {
        // Two crisp expanding 3D air rings + radial air burst when slipstream slings
        const bCol = boPal[5];
        for (let r = 0; r < 2; r++) {
          const off = hiX * (0.45 - r * 0.65);
          this.spawn(K_RING, sx + ahX * off, floorY + carH * 0.52, sz + ahZ * off,
            cs.vx * 0.65 - ahX * (8 + r * 4), cs.vy * 0.65, cs.vz * 0.65 - ahZ * (8 + r * 4),
            0.36 - r * 0.06, 0.85 - r * 0.12, 2.75 - r * 0.35, 0,
            bCol[0], bCol[1], bCol[2], bCol[3] * 1.15, 0);
        }
        const burstN = Math.max(4, Math.round(10 * lod));
        for (let m = 0; m < burstN; m++) {
          const ang = (m / burstN) * Math.PI * 1.15 - 0.08 * Math.PI;
          const px = sx + ahX * (hiX * 0.2) + rtX * (Math.cos(ang) * (halfW + 0.25)) + upX * (floorY - sy + 0.25 + Math.sin(ang) * carH * 0.8);
          const py = sy + ahY * (hiX * 0.2) + rtY * (Math.cos(ang) * (halfW + 0.25)) + upY * (floorY - sy + 0.25 + Math.sin(ang) * carH * 0.8);
          const pz = sz + ahZ * (hiX * 0.2) + rtZ * (Math.cos(ang) * (halfW + 0.25)) + upZ * (floorY - sy + 0.25 + Math.sin(ang) * carH * 0.8);
          const backS = 14 + this.rnd() * 8;
          this.spawn(K_RIBBON, px, py, pz,
            cs.vx * 0.3 - ahX * backS + rtX * Math.cos(ang) * 2.4, cs.vy * 0.3 + Math.sin(ang) * 1.8, cs.vz * 0.3 - ahZ * backS + rtZ * Math.cos(ang) * 2.4,
            0.28 + this.rnd() * 0.12, 0.048, 0.045, floorY, bCol[0], bCol[1], bCol[2], bCol[3] * 1.2, 0);
        }
      }

      // ---- 4. START TOO-EARLY BURNOUT SMOKE (start < -0.5) ----
      if (start < -0.5 && dt > 0 && !ownInside) {
        // Detect which wheels are actively spinning (> 1.8 slide), default to rear wheels
        let mask = 0;
        if (sk >= 0) {
          const q = 4 + sk * 24;
          for (let k = 0; k < 4; k++) if ((WU[q + k * 4 + 3] & 0xfffffff) > 1843) mask |= 1 << k;
        }
        if (!mask) mask = 0b1100; // rear wheels fallback
        cs.smokeAcc += dt * 22 * lod;
        let smN = Math.floor(cs.smokeAcc);
        if (smN > 4) smN = 4;
        cs.smokeAcc -= Math.floor(cs.smokeAcc);
        for (let e = 0; e < smN; e++) {
          for (let k = 0; k < 4; k++) {
            if (!(mask & (1 << k))) continue;
            const wx = wheelX(k), wy = wheelY(k), wz = wheelZ(k);
            const side = (k & 1) ? 1 : -1;
            const jx = (this.rnd() - 0.5) * 0.25, jz = (this.rnd() - 0.5) * 0.25;
            this.spawn(K_PUFF, wx - ahX * 0.18 + rtX * (side * 0.08 + jx), wy + 0.18, wz - ahZ * 0.18 + rtZ * (side * 0.08 + jz),
              cs.vx * 0.25 - ahX * (1.2 + this.rnd() * 1.6) + rtX * side * (0.5 + this.rnd() * 1.1),
              1.0 + this.rnd() * 1.2,
              cs.vz * 0.25 - ahZ * (1.2 + this.rnd() * 1.6) + rtZ * side * (0.5 + this.rnd() * 1.1),
              0.70 + this.rnd() * 0.40, 0.26 + this.rnd() * 0.10, 0.85 + this.rnd() * 0.35, wy,
              0.84, 0.84, 0.86, 0.62, 0);
          }
        }
      }

      // ---- 5a. BOUNCE PUFF, COMIC LINES & STARS (bounce >= 4 m/s, global cap) ----
      if (bounce >= 4.0 && cs.bounceCd <= 0 && dt > 0 && dist < 110) {
        // Count active recent bounce bursts (never more than 4 at once across the whole scene)
        let activeB = 0, oldest = 0;
        for (let b = 0; b < 4; b++) {
          if (time - this._bounceAt[b] < 0.42) activeB++;
          if (this._bounceAt[b] < this._bounceAt[oldest]) oldest = b;
        }
        if (activeB < 4) {
          this._bounceAt[oldest] = time;
          cs.bounceCd = 0.20;
          const k = clamp((bounce - 4.0) / 16.0, 0.30, 1.0);
          let lx = bx, ly = by;
          const lxy = Math.hypot(lx, ly);
          if (lxy > 1e-4) { lx /= lxy; ly /= lxy; } else { lx = 0; ly = 1; }
          const hx = lx * (lx >= 0 ? hiX : -loX), hr = -ly * halfW;
          const px = sx + ahX * hx + rtX * hr + upX * (floorY - sy + 0.56);
          const py = sy + ahY * hx + rtY * hr + upY * (floorY - sy + 0.56);
          const pz = sz + ahZ * hx + rtZ * hr + upZ * (floorY - sy + 0.56);
          const ox = ahX * lx - rtX * ly, oy = ahY * lx - rtY * ly + 0.25, oz = ahZ * lx - rtZ * ly;
          const ol = Math.hypot(ox, oy, oz) || 1;
          const nx = ox / ol, ny = oy / ol, nz = oz / ol;

          // Compact impact puff (2-3 lobes)
          for (let p = 0; p < 3; p++) {
            const sp = 1.6 + this.rnd() * 2.2 * k;
            this.spawn(K_PUFF, px + (this.rnd() - 0.5) * 0.22, py + (this.rnd() - 0.5) * 0.18, pz + (this.rnd() - 0.5) * 0.22,
              cs.vx * 0.35 + nx * sp + (this.rnd() - 0.5) * 2.0, cs.vy * 0.35 + ny * sp + 0.8 + this.rnd() * 1.2, cs.vz * 0.35 + nz * sp + (this.rnd() - 0.5) * 2.0,
              0.26 + this.rnd() * 0.10, 0.20 + 0.10 * k, 0.56 + 0.24 * k, floorY,
              0.98, 0.96, 0.88, 0.82, 2);
          }
          // 5 crisp comic impact lines
          const starCol = this.printed ? [0.95, 0.72, 0.16, 1.0] : [1.0, 0.82, 0.22, 3.8];
          const lineCol = this.printed ? [0.97, 0.91, 0.78, 1.0] : [1.0, 0.94, 0.65, 3.6];
          for (let m = 0; m < 5; m++) {
            const a = (m / 5) * Math.PI * 2 + this.rnd() * 0.4;
            const r1 = Math.cos(a), r2 = Math.sin(a);
            const sp = 6.5 + this.rnd() * 6.0 * k;
            this.spawn(K_SPARK, px, py, pz,
              cs.vx * 0.3 + nx * sp * 0.7 + rtX * r1 * sp * 0.6 + ahX * r2 * sp * 0.4,
              cs.vy * 0.3 + (0.4 + Math.abs(r2)) * sp * 0.55,
              cs.vz * 0.3 + nz * sp * 0.7 + rtZ * r1 * sp * 0.6 + ahZ * r2 * sp * 0.4,
              0.16 + this.rnd() * 0.08, 0.048 + 0.020 * k, 0.028, floorY + 0.02,
              lineCol[0], lineCol[1], lineCol[2], lineCol[3], 0);
          }
          // 3 spinning stars
          const nStars = k > 0.6 ? 3 : 2;
          for (let m = 0; m < nStars; m++) {
            const a = (m / nStars) * Math.PI * 2 + this.rnd() * 0.7;
            const sp = 2.6 + this.rnd() * 3.2 * k;
            const sRad = (0.17 + 0.10 * k) * (0.85 + this.rnd() * 0.3);
            this.spawn(K_STAR, px + nx * 0.18, py + 0.12, pz + nz * 0.18,
              cs.vx * 0.38 + nx * sp * 0.7 + Math.cos(a) * 2.2,
              cs.vy * 0.38 + 3.0 + this.rnd() * 2.4 * k,
              cs.vz * 0.38 + nz * sp * 0.7 + Math.sin(a) * 2.2,
              0.38 + this.rnd() * 0.12, sRad, sRad * 0.65, floorY,
              starCol[0], starCol[1], starCol[2], starCol[3], 0);
          }
        }
      }

      // ---- 5b. HOP LANDING DUST ----
      if (justLanded && dt > 0 && !ownInside && dist < 85) {
        const wStep = lod > 0.5 ? 1 : 2;
        for (let w = 0; w < 4; w += wStep) {
          const wx = wheelX(w), wy = wheelY(w), wz = wheelZ(w);
          const side = (w & 1) ? 1 : -1;
          for (let p = 0; p < 2; p++) {
            const outS = (1.6 + this.rnd() * 1.6) * side;
            this.spawn(K_PUFF, wx + rtX * side * 0.12, wy + 0.10, wz + rtZ * side * 0.12,
              cs.vx * 0.35 + rtX * outS - ahX * (0.6 + this.rnd() * 1.2),
              0.45 + this.rnd() * 0.65,
              cs.vz * 0.35 + rtZ * outS - ahZ * (0.6 + this.rnd() * 1.2),
              0.34 + this.rnd() * 0.14, 0.16 + this.rnd() * 0.06, 0.48 + this.rnd() * 0.16, wy,
              0.68, 0.64, 0.56, 0.52, 1);
          }
        }
      }
    }

    // 3. Pack all live simulated particles into the single instanced buffer
    const pk = this.pKind, pX = this.pX, pY = this.pY, pZ = this.pZ;
    const pVX = this.pVX, pVY = this.pVY, pVZ = this.pVZ;
    const pAge = this.pAge, pLife = this.pLife, pS0 = this.pSize0, pS1 = this.pSize1;
    const pR = this.pR, pG = this.pG, pB = this.pB, pW = this.pW, pSeed = this.pSeed, pMode = this.pMode;

    for (let i = 0; i < MAX_PART; i++) {
      const life = pLife[i];
      if (life <= 0) continue;
      const t = pAge[i] / life;
      const k = pk[i];
      const x = pX[i], y = pY[i], z = pZ[i];
      if (k === K_SPARK) {
        // Streak trails behind the spark's head along -velocity, length-clamped so 250 km/h sparks stay crisp needles
        const dtS = pS1[i];
        const vx = pVX[i], vy = pVY[i], vz = pVZ[i];
        const vLen = Math.hypot(vx, vy, vz) || 1;
        const sLen = clamp(vLen * dtS, this.printed ? 0.22 : 0.14, this.printed ? 0.78 : 0.56);
        const sc = sLen / vLen;
        const a = (1 - t * t) * smooth(0, 0.08, t);
        this.put(K_SPARK, x, y, z, -vx * sc, -vy * sc, -vz * sc,
          pR[i], pG[i], pB[i], pW[i], pS0[i] * (1 - 0.45 * t), dtS, a, 0);
      } else if (k === K_PUFF) {
        const rad = pS0[i] + (pS1[i] - pS0[i]) * Math.sqrt(t);
        const a = pW[i] * smooth(0, 0.14, t) * (1 - t) * (1 - t * 0.4);
        const ang = pSeed[i] * 6.283 + pAge[i] * (pSeed[i] > 0.5 ? 0.9 : -0.9);
        this.put(K_PUFF, x, y, z, pSeed[i], t, pMode[i],
          pR[i], pG[i], pB[i], 1.0, rad, rad, a, ang);
      } else if (k === K_STAR) {
        const mode = pMode[i];
        const rad = mode < 0.5 ? pS0[i] * (0.4 + 0.8 * Math.sin(Math.min(1, t * 2.5) * Math.PI * 0.5)) * (1 - 0.35 * t) : pS0[i] + (pS1[i] - pS0[i]) * t;
        const a = mode < 0.5 ? smooth(0, 0.12, t) * (1 - smooth(0.60, 1.0, t)) : (1 - t) * (1 - t);
        const ang = pSeed[i] * 6.283 + pAge[i] * (mode < 0.5 ? 6.5 : 3.0);
        this.put(K_STAR, x, y, z, pSeed[i], t, mode,
          pR[i], pG[i], pB[i], pW[i], rad, rad, a, ang);
      } else if (k === K_RING) {
        const rad = pS0[i] + (pS1[i] - pS0[i]) * (1 - (1 - t) * (1 - t));
        const a = smooth(0, 0.10, t) * (1 - t) * (1 - t);
        // Normal along velocity direction (or car ahead)
        const vl = Math.hypot(pVX[i], pVY[i], pVZ[i]) || 1;
        this.put(K_RING, x, y, z, pVX[i] / vl, pVY[i] / vl, pVZ[i] / vl,
          pR[i], pG[i], pB[i], pW[i], rad, 0.08 * (1 - 0.45 * t), a, t);
      } else if (k === K_RIBBON) {
        const dtS = pS1[i];
        const a = smooth(0, 0.12, t) * (1 - t);
        this.put(K_RIBBON, x, y, z, -pVX[i] * dtS, -pVY[i] * dtS, -pVZ[i] * dtS,
          pR[i], pG[i], pB[i], pW[i], pS0[i], dtS, a, 0);
      }
    }

    // 4. Smooth boost FOV kick (up to +8% wider in 0.15 s, back in 0.5 s; only player behind/in-car cameras, never trackside)
    const pDist = playerFound ? Math.hypot(plPosX - ex, plPosY - ey, plPosZ - ez) : 999;
    let isPlayerCam = false;
    if (playerFound && pDist < 13.5) {
      if (pDist < 3.5) {
        isPlayerCam = true;
      } else if (this._hasPrevCam && dt > 0 && !s.leapt) {
        const eyeSpd = Math.hypot(ex - this._prevEyeX, ey - this._prevEyeY, ez - this._prevEyeZ) / dt;
        const dDistRate = Math.abs(pDist - this._prevPDist) / dt;
        const align = Math.abs(cah0 * playerAhX + cah1 * playerAhY + cah2 * playerAhZ);
        isPlayerCam = playerSpeed < 4.5 ? align > 0.35 : (eyeSpd > playerSpeed * 0.35 && dDistRate < 10.0);
      } else {
        // First frame or right after camera cut: check proximity and heading alignment
        const align = Math.abs(cah0 * playerAhX + cah1 * playerAhY + cah2 * playerAhZ);
        isPlayerCam = pDist < 11.5 && align > 0.35;
      }
    }
    this._prevEyeX = ex; this._prevEyeY = ey; this._prevEyeZ = ez;
    this._prevPlX = plPosX; this._prevPlY = plPosY; this._prevPlZ = plPosZ;
    this._prevPDist = pDist; this._hasPrevCam = true;

    if (!isPlayerCam && s.leapt) {
      this.fov = 1;
    } else if (dt > 0) {
      const target = isPlayerCam && playerBoost > 0.005
        ? 1.0 + 0.08 * (0.45 + 0.55 * playerPush) * smooth(0.0, 0.25, playerBoost)
        : 1.0;
      const tau = target > this.fov ? 0.05 : 0.167; // ~95% in 0.15 s opening, ~95% in 0.50 s returning
      this.fov += (target - this.fov) * (1 - Math.exp(-dt / tau));
      if (Math.abs(this.fov - 1.0) < 1e-4 && target === 1.0) this.fov = 1.0;
    }
    this.zoom = 1.0 / this.fov;
  }

  draw() {
    const n = this.count;
    if (!n) return;
    const { s, p } = this, { gl } = s, u = p.u;
    gl.useProgram(p.p);
    if (this.printed && u.uInk) {
      const set = s.set ?? (s.track ? inksFor(s.track.E.length, s.only) : null);
      const low = s.low ?? 0;
      if (set && (this._inkSet !== set || this._inkLow !== low)) {
        this._inkSet = set; this._inkLow = low;
        gl.uniform3fv(u.uInk, evening(set, low * low * (3 - 2 * low)));
      }
    }
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vb);
    gl.bufferData(gl.ARRAY_BUFFER, this.buf, gl.STREAM_DRAW, 0, n * WORDS);
    gl.disable(gl.CULL_FACE);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); // premultiplied alpha + additive in one pass
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, n);
    s.stats.draws++;
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.bindVertexArray(s.none);
  }
}
