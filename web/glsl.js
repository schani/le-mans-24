// Shader code that the programs of the new graphics (scene.js) share: camera and light data, sky, shadows, materials.
// Light is linear; lengths are metres; y is up. Positions in the shaders are relative to the camera ("p"), so that they stay exact far from the middle of the track.
export const HEAD = `#version 300 es
precision highp float; precision highp int; precision highp sampler2DArray; precision highp sampler3D; precision highp sampler2DArrayShadow; precision highp samplerCube;
const float PI = 3.14159265;
`;
// the picture's constants, one buffer for all programs. Same order as in scene.js, `frame()`
export const FRAME = `
layout(std140) uniform Frame {
  mat4 uView;       // world directions to eye: x right, y up, z forward
  vec4 uProj;       // x and y scale of the projection, near plane, 1 if the depth range is 0 to 1
  vec4 uEye;        // place of the camera, seconds
  vec4 uSun;        // direction to the sun or the moon; w: 1 when it is the moon
  vec4 uSunCol;     // its light on a surface that faces it; w: share of light that gets through the clouds
  vec4 uSky;        // average light from the sky; w: height of the clouds
  vec4 uGround;     // light that the ground sends back; w: height of the ground
  vec4 uHaze;       // density of the haze at the ground, 1/height in which it thins out, density at eye height, night 0..1
  vec4 uSize;       // width and height of the picture in pixels and their inverses
  vec4 uMisc;       // exposure, normalized sun xz (y, z), anisotropy bias of the textures
  mat4 uShadow[4];  // camera-relative world to shadow map
  vec4 uCascade[4]; // size of a texel in metres, half width in metres, depth range in metres, 1 if in use
  vec4 uVolume;     // corner (x, z) of the map of the track, 1/width, 1/depth
  vec4 uLamp[24];   // lights at night: place (camera-relative) and range; direction and cosine; colour and kind
  vec4 uLamps;      // number of lights; way of the camera while the shutter is open
  vec4 uDome;       // share of the newer map of the clouds; how far their shadows have moved since they were drawn
  vec4 uClouds;     // for the older and the newer map: seconds since it was drawn, then unit of brightness
  vec4 uRain;       // the weather (weather.js): rain that falls now; water on the road; how full its hollows are; how much drier the driven line is
  vec4 uWeather;    // share of the sky that is covered, light that the clouds take, mist, light of a lightning
  vec4 uWind;       // wind, x and z in metres per second; seconds since the race began; wetness of the driven line
};
`;
export const COMMON = `
// tone of grass, the same for the blades (grass.js) and for the ground they stand on, or one would see where the blades begin
vec3 turf(vec3 c) { return mix(vec3(1.0), vec3(1.0, 1.0, 1.16), smoothstep(-0.05, 0.015, c.g - max(c.r * 0.93, c.b * 1.15)) * smoothstep(0.84, 0.68, c.b / max(c.g, 1e-3))); }
float sq(float x) { return x * x; } float lum(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
vec3 toLinear(vec3 c) { return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c)); }
vec3 toSrgb(vec3 c) { return mix(c * 12.92, 1.055 * pow(max(c, 0.0), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); }
float hash12(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float hash13(vec3 p) { p = fract(p * 0.1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
float dither(vec2 p) { return fract(52.9829189 * fract(dot(floor(p), vec2(0.06711056, 0.00583715)))); } // interleaved gradient noise
// The picture is kept in 10 bits per colour: exposed light, squeezed so that very bright things fit in and edges against them stay smooth
vec3 squeeze(vec3 c) { c = max(c, 0.0); return sqrt(c / (1.0 + max(c.r, max(c.g, c.b)))); }
vec3 unsqueeze(vec3 c) { c *= c; return c / max(1.0 - max(c.r, max(c.g, c.b)), 1.0 / 1024.0); }
`;
// clip position of a point given relative to the camera, and the way back for the game's own corners (x and y in 640 x 480, z = 1 / w)
export const PLACE = `
vec4 clip(vec3 p) { vec3 e = mat3(uView) * p; return vec4(e.xy * uProj.xy, uProj.w > 0.5 ? uProj.z : e.z - 2.0 * uProj.z, e.z); }
`;
// ---- sky: scattering in the air after Hillaire, "A Scalable and Production Ready Sky and Atmosphere Rendering Technique". Lengths in km
export const AIR = `
const float R0 = 6360.0, R1 = 6460.0; const vec3 RAY = vec3(5.802e-3, 13.558e-3, 33.1e-3), OZONE = vec3(0.650e-3, 1.881e-3, 0.085e-3);
uniform float uDust; // amount of haze in the air, 1: very clear
void air(float h, out vec3 ray, out float mie, out vec3 loss) { ray = RAY * exp(-h / 8.0); mie = 3.996e-3 * uDust * exp(-h / 1.2); loss = ray + mie * 1.11 + OZONE * max(0.0, 1.0 - abs(h - 25.0) / 15.0); }
float edge(float r, float mu) { float d = r * r * (mu * mu - 1.0) + R1 * R1; return max(0.0, -r * mu + sqrt(max(d, 0.0))); }                 // way to the top of the air
float floorAt(float r, float mu) { float d = r * r * (mu * mu - 1.0) + R0 * R0; return d < 0.0 || mu > 0.0 ? -1.0 : -r * mu - sqrt(d); }     // way to the ground, -1: none
vec2 lossUv(float r, float mu) { float H = sqrt(R1 * R1 - R0 * R0), rho = sqrt(max(0.0, r * r - R0 * R0)), d = edge(r, mu), a = R1 - r, b = rho + H; return vec2((d - a) / (b - a), rho / H); }
`;
// view direction to the place in the map of the sky: finer near the horizon
export const SKYMAP = `
uniform sampler2D uSkyMap; // the clear sky; sun at azimuth 0
vec2 skyUv(vec3 d) { vec2 h = d.xz / max(length(d.xz), 1e-5); float az = acos(clamp(dot(uMisc.yz, h), -1.0, 1.0)) / PI, el = asin(clamp(d.y, -1.0, 1.0)) / (0.5 * PI); return vec2((az * 191.0 + 0.5) / 192.0, 0.5 + 0.5 * sign(el) * sqrt(abs(el))); }
vec3 clearSky(vec3 d) { return textureLod(uSkyMap, skyUv(d), 0.0).rgb; }
`;
// haze between the camera and a point: thins out with height; its colour is that of the sky low above the horizon in the same direction, brighter towards the sun
export const HAZE = `
vec4 haze(vec3 p, float d, vec3 v) { float k = p.y * uHaze.y, t = uHaze.z * d * (abs(k) > 1e-3 ? (1.0 - exp(-k)) / k : 1.0);
  float a = 1.0 - exp(-min(t, 40.0)); vec3 c = clearSky(normalize(vec3(v.x, max(v.y, 0.0) * 0.5 + 0.035, v.z))); return vec4(c * a, 1.0 - a); }
vec4 haze(vec3 p) { float d = length(p); return haze(p, d, p / max(d, 1e-4)); }
vec3 hazed(vec3 c, vec3 p, float d, vec3 v) { vec4 h = haze(p, d, v); return c * h.a + h.rgb; }
vec3 hazed(vec3 c, vec3 p) { vec4 h = haze(p); return c * h.a + h.rgb; }
`;
// ---- shadows of the sun: four maps, each for a larger part of the surroundings, filtered over 5 x 5 texels
export const SHADOW = `
uniform sampler2DArrayShadow uShadowMap; uniform sampler2D uCloudShade;
float soft(vec3 c, float layer) { const float S = 2048.0, T = 1.0 / S; vec2 uv = c.xy * S, b = floor(uv + 0.5), st = uv + 0.5 - b; b = (b - 0.5) * T;
  vec3 w0 = vec3(4.0 - 3.0 * st.x, 7.0, 1.0 + 3.0 * st.x), u = b.x + vec3((3.0 - 2.0 * st.x) / w0.x - 2.0, (3.0 + st.x) / 7.0, st.x / w0.z + 2.0) * T, w1 = vec3(4.0 - 3.0 * st.y, 7.0, 1.0 + 3.0 * st.y), v = b.y + vec3((3.0 - 2.0 * st.y) / w1.x - 2.0, (3.0 + st.y) / 7.0, st.y / w1.z + 2.0) * T;
  float s = 0.0; for (int j = 0; j < 3; j++) s += w1[j] * (w0.x * texture(uShadowMap, vec4(u.x, v[j], layer, c.z)) + w0.y * texture(uShadowMap, vec4(u.y, v[j], layer, c.z)) + w0.z * texture(uShadowMap, vec4(u.z, v[j], layer, c.z))); return s * (1.0 / 144.0); }
// p: relative to the camera, n: surface normal, both in the world. Towards its rim each map gives way to the next one little by little: the edge of the sharp one moves along with the car, and must not be seen
float bySun(vec3 p, vec3 n) { float slope = clamp(1.0 - dot(n, uSun.xyz), 0.0, 1.0), sum = 0.0, left = 1.0;
  for (int k = 0; k < 4; k++) { if (uCascade[k].w < 0.5) continue; vec3 c = (uShadow[k] * vec4(p + n * uCascade[k].x * (0.6 + 1.6 * slope), 1.0)).xyz; vec2 e = abs(c.xy - 0.5); float m = max(e.x, e.y); if (m > 0.495) continue; if (c.z <= 0.0 || c.z >= 1.0) return sum + left; c.z -= 0.4 * uCascade[k].x * uCascade[k].z; float share = left * smoothstep(0.495, k == 0 ? 0.24 : 0.36, m); sum += share * soft(c, float(k)); left -= share; if (left < 0.01) return sum; }
  return sum + left; }
float sunlight(vec3 p, vec3 n) { float s = bySun(p, n); if (s > 0.0) s *= mix(1.0, textureLod(uCloudShade, (p.xz + uEye.xz + uDome.yz) / 9000.0 + 0.5, 0.0).r, uSunCol.w); return s; }
`;
// ---- light on a surface
export const LIGHT = `
uniform samplerCube uDiffuse; // light from all sides, averaged over the half space
vec3 fresnel(vec3 f0, float c) { return f0 + (1.0 - f0) * exp2((-5.55473 * c - 6.98316) * c); }
float ggx(float nh, float a) { float a2 = a * a, d = nh * nh * (a2 - 1.0) + 1.0; return a2 / (PI * d * d); }
float smith(float nv, float nl, float a) { return 0.5 / max(mix(2.0 * nl * nv, nl + nv, a), 1e-4); }
vec3 highlight(vec3 n, vec3 v, vec3 l, float rough, vec3 f0) { float a = max(rough * rough, 0.002); vec3 h = normalize(v + l); float nl = clamp(dot(n, l), 0.0, 1.0), nv = clamp(abs(dot(n, v)), 1e-3, 1.0); return fresnel(f0, clamp(dot(v, h), 0.0, 1.0)) * (min(ggx(clamp(dot(n, h), 0.0, 1.0), a), 4000.0) * smith(nv, nl, a) * nl); }
vec3 envBrdf(vec3 f0, float rough, float nv) { vec4 r = rough * vec4(-1.0, -0.0275, -0.572, 0.022) + vec4(1.0, 0.0425, 1.04, -0.04); float a = min(r.x * r.x, exp2(-9.28 * nv)) * r.x + r.y; vec2 ab = vec2(-1.04, 1.04) * a + r.zw; return f0 * ab.x + ab.y; }
vec3 ambient(vec3 n) { return texture(uDiffuse, n).rgb; }
`;
// ---- the surroundings as seen from the car: the six sides of a cube side by side in one picture (sharp), and four times smaller and softer in another
export const SIDE = 192, SOFT = [SIDE * 9 / 4, SIDE], MIRRORS = `
uniform sampler2D uMirror, uMirrorSoft; const float SIDE = ${SIDE}.0;
vec3 side(vec3 d) { vec3 a = abs(d); if (a.x >= a.y && a.x >= a.z) return d.x > 0.0 ? vec3(-d.z / a.x, -d.y / a.x, 0.0) : vec3(d.z / a.x, -d.y / a.x, 1.0); if (a.y >= a.z) return d.y > 0.0 ? vec3(d.x / a.y, d.z / a.y, 2.0) : vec3(d.x / a.y, -d.z / a.y, 3.0); return d.z > 0.0 ? vec3(d.x / a.z, -d.y / a.z, 4.0) : vec3(-d.x / a.z, -d.y / a.z, 5.0); }
vec2 cellOf(float f) { return f < 2.5 ? vec2(f, 0.0) : vec2(f - 3.0, 1.0); }
vec3 sharp(vec3 s) { return textureLod(uMirror, (cellOf(s.z) + 0.5 + s.xy * (0.5 - 2.0 / SIDE)) / vec2(3.0, 2.0), 0.0).rgb; }
float sizeOf(float l) { return l < 1.5 ? SIDE * 0.5 : l < 2.5 ? SIDE * 0.25 : l < 3.5 ? SIDE * 0.125 : SIDE * 0.0625; } vec2 cornerOf(float l) { return l < 1.5 ? vec2(0.0) : vec2(SIDE * 1.5, l < 2.5 ? 0.0 : l < 3.5 ? SIDE * 0.5 : SIDE * 0.75); }
vec3 softer(vec3 s, float l) { float n = sizeOf(l); return textureLod(uMirrorSoft, (cornerOf(l) + (cellOf(s.z) + 0.5 + s.xy * (0.5 - 1.0 / n)) * n) / vec2(SIDE * 2.25, SIDE), 0.0).rgb; }
vec3 mirrored(vec3 d, float level) { vec3 s = side(d); if (level >= 4.0) { const float n = SIDE * 0.0625; return textureLod(uMirrorSoft, (vec2(SIDE * 1.5, SIDE * 0.75) + (cellOf(s.z) + 0.5 + s.xy * (0.5 - 1.0 / n)) * n) / vec2(SIDE * 2.25, SIDE), 0.0).rgb; } float l = floor(level), f = level - l; vec3 a = l < 0.5 ? sharp(s) : softer(s, l); return f > 0.01 ? mix(a, softer(s, l + 1.0), f) : a; }
`;
// full-screen triangle
export const SCREEN = HEAD + `out vec2 uv; void main() { vec2 p = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.0; uv = p; gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0); }`;
