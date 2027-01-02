// The car on show, for the choice of the car (stage.js): it rolls along a road in front of a large sun, and trees, stands, flags and boards go by behind it, all in the inks of the chosen circuit. Metres; the car drives along x, y is up, z to its right.
import { INK } from './lamps.js';
import { NAMES, HUES, NEAREST } from './inks.js'; import { WORDS, SIDE } from './car.js'; import { camera, unit } from './view.js'; import { words, long } from './sign.js';
const HEAD = `#version 300 es
precision highp float; precision highp int; precision highp sampler2D; precision highp sampler2DArray; precision highp sampler2DShadow;
${HUES}uniform vec4 uWeather; uniform mat4 uView; uniform vec4 uEye, uSize, uSun; // uEye: place of the camera, time; uSize: width and height of the picture, how far the car has driven, how fast it is (0 to 1); uSun: where the light comes from
float hash(vec2 p) { vec3 q = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973)); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float value(vec2 p) { vec2 i = floor(p), f = p - i; f = f * f * (3.0 - 2.0 * f); return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y); }
`, CUT = `float cut(float x) { return clamp(x / max(fwidth(x), 1e-4) + 0.5, 0.0, 1.0); }
${NEAREST}`, WIDE = 5.4, WALL = 9.5; // half the width of the road; how far away the boards beside it stand
// everything but the car: for each point of the picture, what its line of sight meets first
const WORLD = { vs: `out vec2 vAt; void main() { vec2 p = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.0; vAt = p; gl_Position = vec4(p * 2.0 - 1.0, 1.0, 1.0); }`,
  // uRay: along the view, to the right, upwards; uDisc: the sun: place (in heights of the picture), size; uSkyline: height of the horizon; uSpan: how far the number and the words on the boards reach in their pictures
  fs: `in vec2 vAt; layout(location = 0) out vec4 o; uniform vec3 uRay[3]; uniform vec4 uDisc, uSpan; uniform float uSkyline; uniform sampler2D uNumber, uWords; uniform sampler2DShadow uShade0, uShade1; uniform mat4 uLight0, uLight1; uniform vec2 uOn;
float torn(vec2 p) { return value(p * vec2(3.0, 40.0)) * 0.6 + value(p * vec2(11.0, 130.0)) * 0.4; }
// the outline of a wood: round crowns side by side. w: width of a crown, a, b: how high they are
float crowns(float x, float w, float a, float b, float s) { x /= w; float i = floor(x), h = 0.0; for (int j = -1; j <= 1; j++) { float k = i + float(j), r = 0.62 + 0.3 * hash(vec2(k, s)), d = x - k - 0.5 - 0.3 * (hash(vec2(k, s + 1.0)) - 0.5); h = max(h, mix(a, b, hash(vec2(k, s + 2.0))) + (sqrt(max(r * r - d * d, 0.0)) - r) * w * 0.9); } return h; }
vec3 wood(vec3 c, vec2 p, float w, float a, float b, float s, vec3 lit, vec3 half_, vec3 shade, float far) { if (p.y > b + 2.0) return c; float px = fwidth(p.x), fine = 1.0 - smoothstep(0.3, 1.2, px / w), rag = (value(p * 3.6 / w) - 0.5) * 0.16 * w * fine; float h = crowns(p.x + rag, w, a, b, s) + rag; float n = value(p * 2.1 / w + s) * 0.5 + value(p * 5.0 / w) * 0.32 + value(p * 11.0 / w) * 0.18, x = (p.y / h - 0.62) * 1.5 + (n - 0.5) * 1.7 * fine; vec3 t = mix(shade, half_, cut(x + 0.12)); t = mix(t, lit, cut(x - 0.2)); return mix(c, mix(t, FAR, far), cut(h - p.y) * step(p.y, b + 1.0)); } /* (at the border of what is left out neighbouring points know nothing of each other) */
float shaded(sampler2DShadow m, mat4 l, vec3 p, float on) { if (on < 0.5) return 0.0; vec4 q = l * vec4(p, 1.0); if (max(abs(q.x), abs(q.y)) > 0.99) return 0.0; vec3 s = q.xyz * 0.5 + 0.5; vec2 e = 1.0 / vec2(textureSize(m, 0)); float a = 0.25 * (texture(m, vec3(s.xy + vec2(-0.5, -0.5) * e, s.z)) + texture(m, vec3(s.xy + vec2(0.5, -0.5) * e, s.z)) + texture(m, vec3(s.xy + vec2(-0.5, 0.5) * e, s.z)) + texture(m, vec3(s.xy + vec2(0.5, 0.5) * e, s.z))); return 1.0 - a; }
void main() { vec2 p = vec2(vAt.x * uSize.x / uSize.y, vAt.y), n = vAt * 2.0 - 1.0; vec3 d = uRay[0] + uRay[1] * n.x + uRay[2] * n.y, e = uEye.xyz; float go = uSize.z, T = uEye.w, drift = T * 0.004;
  // pixels well inside the ground skip sky, clouds, hills, woods, stands, flags and boards (keep a 2x2-quad border active for fwidth on the boards)
  vec3 gk = vec3(0.0); bool hit = false; float fdy = fwidth(d.y);
  if (d.y < -1e-4) { float t = -e.y / d.y; vec3 g = e + d * t; float a = abs(g.z), fa = fwidth(a); if (a < ${WALL.toFixed(1)}) { float x = g.x + go, z = g.z, far = length(g.xz - e.xz), fine = 1.0 - smoothstep(10.0, 40.0, far), pace = uSize.w;
      vec3 road = ROAD; float patches = value(vec2(x * 0.035, z * 0.55 + 9.0)) + 0.35 * value(vec2(x * 0.5, z * 7.0)); road = mix(road, ROAD2, cut(patches - 0.78)); float dry = value(vec2(x * 0.09, z * 5.0)) * 0.72 + value(vec2(x * 0.45, z * 34.0)) * 0.30 + value(vec2(x * 1.6, z * 90.0)) * 0.08 * fine; road = mix(road, mix(ROAD2, STROKE, 0.75), cut(dry - mix(0.99, 0.80, pace)) * fine); road = mix(road, mix(ROAD, DARK, 0.5), cut(value(vec2(x * 0.07 + 40.0, z * 4.0)) * 0.75 + value(vec2(x * 0.5, z * 40.0)) * 0.25 - 0.80) * fine);
      float wear = value(vec2(x * 3.0, z * 24.0)) * fine; road = mix(road, EDGE, cut(0.075 - abs(a - ${(WIDE - 0.3).toFixed(2)}) - 0.02 * wear)); road = mix(road, EDGE, cut(0.055 - abs(z + 2.7) - 0.02 * wear) * cut(1.5 - abs(mod(x, 9.0) - 4.5)) * step(uSpan.z, 0.5));
      if (uSpan.z > 0.5) { float K = (2.62 - g.x) / 5.6, i = floor(K), back = (K - i) * 5.6, lane = mod(i, 2.0) < 1.0 ? 0.0 : -3.1, w = abs(z - lane) + 0.02 * wear; if (i >= 0.0) road = mix(road, EDGE, max(cut(0.05 - abs(back - 0.06)) * cut(1.2 - w), cut(0.05 - abs(w - 1.15)) * step(0.02, back) * cut(0.75 - back))); vec2 b = vec2(g.x - 3.3, z) / 0.45; road = mix(road, mix(EDGE, DARK, mod(floor(b.x) + floor(b.y), 2.0)), step(0.0, b.x) * step(b.x, 2.0) * step(a, 5.0)); }
      float n2 = value(vec2(x * 1.3, z * 3.0)); vec3 lawn = mix(FIELD, FIELD2, cut(n2 - 0.6)); lawn = mix(lawn, BLADE, cut(value(vec2(x * 1.1, z * 16.0)) * 0.7 + n2 * 0.3 - 0.72) * fine); vec3 kerb = mix(WALL, SOL, cut(1.0 - abs(mod(x, 4.0) - 2.0))); vec3 k = mix(road, mix(kerb, lawn, cut(a - ${(WIDE + 0.55).toFixed(2)})), cut(a - ${WIDE.toFixed(2)}));
      float sh = max(shaded(uShade0, uLight0, g, uOn.x), shaded(uShade1, uLight1, g, uOn.y)); k = mix(k, DARK, clamp((sh - 0.5) * 2.0 + 0.5, 0.0, 1.0));
      if (uSun.w > 0.0 && g.x > 2.0 && g.x < 7.4) {
        float reach = g.x - 2.0, edge = abs(abs(g.z) - 0.74) - reach * 0.09;
        float beam = cut(0.12 - edge) * (0.14 + 0.16 * cut(0.02 - edge)) * cut(5.3 - reach);
        k = mix(k, CREAM, uSun.w * beam);
      }
      if (a < ${WALL.toFixed(1)} - 2.0 * fa && d.y < -1e-4 - 2.0 * fdy) { o = vec4(k, 1.0); return; } gk = k; hit = true; } }
  float up = (p.y - uSkyline) / (1.0 - uSkyline); vec3 c = mix(SKY0, SKY1, cut(up - 0.10 - 0.10 * torn(p + drift))); c = mix(c, SKY2, cut(up - 0.66 - 0.20 * torn(p * vec2(1.0, 0.7) + 3.0 + drift)));
  if (uDisc.w > 0.5 && uWeather.x == 0.0) {
    vec2 q = p * 39.0; float star = hash(floor(q));
    c = mix(c, CREAM, 0.68 * step(0.865, star) * cut(0.053 - length(fract(q) - 0.22 - 0.54 * fract(star * vec2(33.0,92.0)))));
  }
  vec2 s = p - uDisc.xy; float r = length(s);
  if (uWeather.z > 0.5) {
    // Layers of ink run across the entire sky. Only a little light gets through.
    float storm = step(1.5, uWeather.z), bank = torn(p * vec2(1.2, 0.45) + vec2(drift * 3.0, 0.0));
    float line = up - 0.44 * bank;
    vec3 low = mix(SKY0, NIGHT3, 0.34 + 0.32 * storm);
    c = mix(low, mix(SKY1, DARK, 0.42 + 0.35 * storm), cut(line - 0.06));
    c = mix(c, mix(SKY2, DARK, 0.60 + 0.28 * storm), cut(line - 0.42));
    c = mix(c, CREAM, (0.12 - 0.09 * storm) * (1.0 - smoothstep(0.0, 0.42, r)) * bank);
  } else if (uDisc.w > 0.5) {
    float shadow = length(s - vec2(0.064, 0.052)) - 0.89 * uDisc.z;
    c = mix(c, SOL, cut(min(uDisc.z - r, shadow)));
  } else {
    c = mix(c, SOL, cut(uDisc.z - r)); if (r < uDisc.z + 0.05) { vec2 u = vec2(s.x, 0.10 - s.y) / uDisc.z * uSpan.x + 0.5; float a = texture(uNumber, u).r; c = mix(c, mix(SOL, SKY1, 0.5), clamp((a - 0.5) / max(fwidth(a), 0.02) + 0.5, 0.0, 1.0) * step(r, uDisc.z) * step(abs(u.x - 0.5), 0.5) * step(abs(u.y - 0.5), 0.5)); }
  }
  if (uWeather.z < 0.5) for (int i = 0; i < 6; i++) { float k = float(i), y = uSkyline + 0.07 + 0.085 * k + 0.02 * hash(vec2(k, 3.0)), l = 0.18 + 0.34 * hash(vec2(k, 9.0)), W = uSize.x / uSize.y + 1.4, x = mod(hash(vec2(k, 7.0)) * W + drift * (2.0 + k) * 1.5, W) - 0.7; vec2 q = vec2((p.x - x) / l, (p.y - y) / (0.006 + 0.012 * hash(vec2(k, 5.0)))); if (abs(q.x) < 2.0 && abs(q.y) < 4.5) { float f = 1.0 - q.x * q.x - abs(q.y + 0.8 * (value(vec2(p.x * 14.0, k)) - 0.5)) - 0.9 * torn(p + k); c = mix(c, CLOUD, cut(f) * step(abs(q.x), 1.4) * step(abs(q.y), 2.5)); } }
  // what stands in rows along the road, the farthest first: a point on each of these planes
  float side = d.z < 0.0 ? -1.0 : 1.0, l = 1.0 / max(abs(d.z), 1e-4), near = side * e.z;
#define ROW(D) vec2(e.x + d.x * l * ((D) - near) + go + side * 137.0, e.y + d.y * l * ((D) - near))
  vec3 sky = c;
  vec2 q = ROW(900.0); if (q.y < 120.0) { float h = 46.0 + 60.0 * (value(vec2(q.x / 420.0, 1.0)) - 0.3) + 14.0 * value(vec2(q.x / 90.0, 2.0)) + 5.0 * value(vec2(q.x / 21.0, 3.0)); c = mix(c, mix(FAR, SKY0, 0.4), cut(h - q.y) * step(q.y, 112.0)); }
  q = ROW(420.0); if (q.y < 50.0) { float h = 15.0 + 26.0 * (value(vec2(q.x / 150.0, 4.0)) - 0.2) + 3.0 * value(vec2(q.x / 17.0, 5.0)); float f = value(vec2(q.x / 60.0, q.y / 9.0)) + 0.3 * value(q / 5.0); c = mix(c, mix(mix(FAR, FIELDC, 0.55), FAR, cut(f - 0.72)), cut(h - q.y) * step(q.y, 44.0)); }
  c = wood(c, ROW(150.0), 9.0, 9.0, 17.0, 3.0, mix(LEAFB, FAR, 0.35), mix(LEAFC, LEAFB, 0.5), LEAFC, 0.22);
  c = wood(c, ROW(62.0), 6.5, 5.0, 9.5, 11.0, LEAF, LEAFB, LEAFC, 0.0);
  // a stand full of people, now and then
  q = ROW(36.0); if (q.y < 10.0) { float cell = floor(q.x / 90.0), x = q.x - cell * 90.0 - 14.0, there = step(0.35, hash(vec2(cell, 21.0) + side)) * step(0.0, x) * step(x, 52.0); if (there > 0.0 || fwidth(x) > 1.0) { float px = max(fwidth(q.x), fwidth(q.y)), flat_ = smoothstep(0.12, 0.5, px); vec3 k = mix(WALLC, DARK, 0.4); vec2 g = vec2(q.x / 0.62, (q.y - 2.2) / 0.86), i = floor(g), f = g - i; f.x += 0.24 * (hash(i + 3.0) - 0.5); float h = hash(i); vec3 ink = h < 0.28 ? SOL : h < 0.5 ? LEAF : h < 0.62 ? SKY1 : h < 0.82 ? WALL : DARK;
      float man = max(cut(0.2 - length((f - vec2(0.5, 0.72 + 0.1 * sin(T * 5.0 + h * 40.0) * step(0.7, h))) * vec2(0.62, 0.86))), cut(0.34 - abs(f.x - 0.5)) * cut(0.52 - f.y)); k = mix(mix(k, ink, man), mix(WALLC, WALL2, 0.55), flat_); k = mix(k, WALL, cut(2.2 - q.y)); k = mix(k, WALL2, cut(0.12 - abs(q.y - 2.2))); k = mix(k, mix(WALLC, DARK, 0.3), cut(q.y - 5.64)); k = mix(k, DARK, cut(0.12 - abs(mod(x, 13.0) - 6.5)) * step(2.2, q.y)); float roof = cut(q.y - 6.5); k = mix(k, WALL, roof); k = mix(k, SKY1, roof * cut(q.y - 6.9) * cut(0.5 - fract(x / 3.0))); c = mix(c, k, there * cut(7.5 - q.y) * step(q.y, 7.7)); } }
  c = wood(c, ROW(19.0), 2.6, 1.0, 2.6, 23.0, mix(LEAF, BLADE, 0.25), LEAF, LEAFB, 0.0);
  // flags in the wind of the drive
  q = ROW(12.0); if (q.y < 9.0) { float cell = floor(q.x / 11.0), x = q.x - cell * 11.0 - 5.5, h = hash(vec2(cell, 31.0)), there = step(0.4, hash(vec2(floor(cell / 7.0), 33.0) + side)) * step(q.y, 7.5); c = mix(c, WALL, there * cut(0.045 - abs(x)) * step(abs(x), 0.3) * cut(6.6 - q.y)); float wave = sin(x * 2.6 - T * 9.0 + h * 9.0) * 0.16 * min(1.0, abs(x)) , y = q.y - 5.75 + wave; float f = cut(0.75 - abs(y)) * cut(-x) * cut(x + 2.5 - 0.1 * sin(y * 6.0)); vec3 a = h < 0.4 ? SOL : h < 0.7 ? WALL : SKY2, b = h < 0.4 ? SKY2 : h < 0.7 ? DARK : WALL; vec3 k = h < 0.7 ? mix(a, b, cut(0.34 - length(vec2(x + 1.25, y)))) : mix(a, b, cut(abs(y) - 0.3)); k = mix(k, over(k), cut(cos(x * 2.6 - T * 9.0 + h * 9.0) - 0.3) * 0.7); c = mix(c, k, there * f); }
  // the boards beside the road, with the name of the circuit
  q = ROW(${WALL.toFixed(1)}); if (q.y < 2.0) { float wide = 8.6, cell = floor(q.x / wide), x = q.x - cell * wide, k = mod(cell, 4.0); vec3 a = k < 1.0 ? SOL : k < 2.0 ? WALL : k < 3.0 ? SKY1 : DARK, b = k < 3.0 ? DARK : WALL; vec2 u = vec2((x - wide * 0.5) * -side / uSpan.y + 0.5, 0.5 - (q.y - 0.55) / uSpan.y * 8.0); float t = textureGrad(uWords, u, dFdx(q) * vec2(1.0, 8.0) / uSpan.y, dFdy(q) * vec2(1.0, 8.0) / uSpan.y).r * step(abs(u.x - 0.5), 0.5) * step(abs(u.y - 0.5), 0.5); a = mix(a, b, smoothstep(0.35, 0.65, t)); a = mix(a, DARK, cut(0.05 - min(x, wide - x))); a = mix(a, WALL2, cut(q.y - 0.98)); a = mix(a, mix(WALLC, DARK, 0.5), cut(0.12 - q.y)); c = mix(c, a, cut(1.06 - q.y) * step(q.y, 1.5)); }
  if (fwidth(side) > 0.0) c = sky; // (straight along the road, where the rows of its two sides meet, infinitely far away)
  if (hit) c = gk;
  o = vec4(c, 1.0); }` };
const PLACE = `layout(location = 0) in vec3 aAt; layout(location = 1) in vec2 aUv; layout(location = 2) in vec4 aCol; layout(location = 3) in vec3 aN; layout(location = 4) in vec3 aOut; uniform mat4 uCar;
`;
const DEEP = { vs: PLACE + `uniform mat4 uLight; void main() { gl_Position = uLight * uCar * vec4(aAt, 1.0); }`, fs: `void main() {}` };
const HULL = { vs: PLACE + `uniform float uLine; void main() { vec4 p = uCar * vec4(aAt, 1.0); vec3 n = normalize(mat3(uCar) * aOut); float d = length(p.xyz - uEye.xyz); p.xyz += n * uLine * d; gl_Position = uView * p; gl_Position.z += 0.0002 * gl_Position.w; }`, fs: `layout(location = 0) out vec4 o; void main() { o = vec4(DARK, 1.0); }` };
const PAINT = { vs: PLACE + `out vec3 vP, vN; out vec2 vUv; flat out vec4 vCol; flat out int vPic; void main() { vec4 p = uCar * vec4(aAt, 1.0); vP = p.xyz; vN = mat3(uCar) * aN; vUv = aUv; vCol = vec4(aCol.rgb, aCol.a * 255.0 > 127.5 ? 1.0 : 0.0); vPic = (int(aCol.a * 255.0 + 0.5) & 127) - 1; gl_Position = uView * p; }`,
  // uSpin: a wheel: its middle, how fast it turns
  fs: INK + `uniform mat4 uCar; in vec3 vP, vN; in vec2 vUv; flat in vec4 vCol; flat in int vPic; layout(location = 0) out vec4 o; uniform sampler2DArray uPictures; uniform sampler2DShadow uShade0; uniform mat4 uLight0; uniform vec4 uSpin;
vec4 cubic(vec2 u, float k) { vec2 z = vec2(textureSize(uPictures, 0).xy), p = u * z - 0.5, f = fract(p), i = p - f; vec2 f2 = f * f, f3 = f2 * f, w0 = (1.0 - f) * (1.0 - f) * (1.0 - f) / 6.0, w1 = (4.0 - 6.0 * f2 + 3.0 * f3) / 6.0, w3 = f3 / 6.0, w2 = 1.0 - w0 - w1 - w3, a = w0 + w1, b = w2 + w3; vec4 q = vec4(i - 0.5 + w1 / a, i + 1.5 + w3 / b) + 0.0; q = (q + 0.5) / z.xyxy; return (texture(uPictures, vec3(q.xy, k)) * a.x + texture(uPictures, vec3(q.zy, k)) * b.x) * a.y + (texture(uPictures, vec3(q.xw, k)) * a.x + texture(uPictures, vec3(q.zw, k)) * b.x) * b.y; }
void main() {
  vec2 fw = fwidth(vUv) * float(textureSize(uPictures, 0).x); vec3 v = normalize(uEye.xyz - vP), g = normalize(cross(dFdx(vP), dFdy(vP))); if (dot(g, v) < 0.0) g = -g; vec3 n = dot(vN, vN) > 0.1 ? normalize(vN) : g; if (dot(n, g) < 0.0) n = normalize(n - 1.02 * dot(n, g) * g); vec3 l = uSun.xyz, r = reflect(-v, n), h = normalize(v + l); float nl = dot(n, l), nv = clamp(dot(n, v), 0.0, 1.0);
  vec4 q = uLight0 * vec4(vP + g * 0.018, 1.0); vec3 s3 = q.xyz * 0.5 + 0.5; vec2 e = 1.0 / vec2(textureSize(uShade0, 0)); float s = 0.25 * (texture(uShade0, vec3(s3.xy + vec2(-0.7, -0.7) * e, s3.z)) + texture(uShade0, vec3(s3.xy + vec2(0.7, -0.7) * e, s3.z)) + texture(uShade0, vec3(s3.xy + vec2(-0.7, 0.7) * e, s3.z)) + texture(uShade0, vec3(s3.xy + vec2(0.7, 0.7) * e, s3.z))); s = clamp((s - 0.5) * 2.0 + 0.5, 0.0, 1.0) * smoothstep(-0.02, 0.06, nl);
  float rag = value(vP.xy * vec2(9.0, 60.0) + vP.z * 40.0) - 0.5;
  if (vCol.a > 0.5 && abs(vUv.x+16.0)<0.85) { o = vec4(lampInk(reflector(vUv,transpose(mat3(uCar))*v,r.y),uSun.w),1.0); return; }
  if (vCol.a > 0.5) { float k = r.y + r.x * 0.35 + rag * 0.03; vec3 c = mix(DARK, NAVY, 0.4); c = mix(c, mix(SKY2, DARK, 0.45), cut(k - 0.22)); c = mix(c, mix(SKY1, WALL, 0.25), cut(k - 0.52) * cut(0.70 - k)); c = mix(c, WALL, cut(k - 0.575) * cut(0.605 - k)); c = mix(c, WALL, cut(dot(n, h) - 0.992) * s); o = vec4(c, 1.0); return; }
  vec3 k = vCol.rgb; if (vPic >= 0) { vec4 t = max(fw.x, fw.y) > 1.2 ? texture(uPictures, vec3(vUv, float(vPic))) : cubic(vUv, float(vPic)); k = mix(k, t.rgb / max(t.a, 0.01) * step(0.01, t.a), t.a); }
  vec3 ink = nearest(k), A = ink, C = over(ink), B = mix(ink, C, 0.5); float dim = smoothstep(0.02, 0.30, vP.y + 0.12 * n.y), light = smoothstep(-0.02, 0.40, nl) * s * 0.72 + 0.30 * (0.5 + 0.5 * n.y) * mix(0.5, 1.0, dim) + rag * 0.05; vec3 c = mix(mix(C, DARK, 0.35 * step(n.y, -0.3)), mix(B, A, cut(light - 0.42)), cut(light - 0.2));
  if (uSpin.w == 0.0) { float sky = r.y + rag * 0.05, grazing = cut(0.42 - nv + 0.25 * n.y); c = mix(c, mix(ink, WALL, 0.62), cut(sky - 0.60) * grazing * 0.9 * mix(0.35, 1.0, s)); c = mix(c, mix(c, DARK, 0.42), cut(0.035 - abs(sky - 0.03)) * cut(0.75 - nv)); c = mix(c, WALL, cut(dot(n, h) - 0.978 + 0.004 * rag) * s); }
  c = mix(c, mix(c * vec3(0.64,0.67,0.8), NIGHT3, 0.25), uWeather.y);
  o = vec4(c, 1.0); }` };
const MIRROR = { vs: PAINT.vs, fs: `in vec3 vP; in vec2 vUv; flat in vec4 vCol; flat in int vPic;
uniform sampler2DArray uPictures; layout(location = 0) out vec4 o;
void main() {
  vec3 c = vCol.rgb;
  if (vPic >= 0) { vec4 t = texture(uPictures, vec3(vUv, float(vPic))); c = c * (1.0 - t.a) + t.rgb; }
  c = vCol.a > 0.5 ? (abs(vUv.x + 16.0) < 0.85 ? CREAM : NIGHT2) : nearest(c);
  float band = hash(vec2(floor(gl_FragCoord.y * 0.46), 1.0));
  o = vec4(c, step(0.12 + vP.y * 0.36, band) * 0.54);
}` };
const INKED = { vs: `layout(location = 0) in vec3 aA; layout(location = 1) in vec3 aB; layout(location = 2) in vec3 aC; layout(location = 3) in vec3 aD; layout(location = 4) in float aHow; uniform mat4 uCar; uniform float uLine; flat out float vHow; void main() { float t = float(gl_VertexID >> 1) / 6.0, r = 1.0 - t; vec3 p = aA * r * r * r + 3.0 * aB * r * r * t + 3.0 * aC * r * t * t + aD * t * t * t, w = (aB - aA) * r * r + 2.0 * (aC - aB) * r * t + (aD - aC) * t * t; if (dot(w, w) < 1e-9) w = aD - aA; vec4 q = uCar * vec4(p, 1.0); vec3 v = normalize(uEye.xyz - q.xyz); float d = length(uEye.xyz - q.xyz); vec3 side = normalize(cross(mat3(uCar) * w, v)); q.xyz += side * (float(gl_VertexID & 1) - 0.5) * uLine * d * (0.45 + 0.75 * aHow) + v * 0.012; vHow = aHow; gl_Position = uView * q; }`, fs: `flat in float vHow; layout(location = 0) out vec4 o; void main() { o = vec4(DARK, 1.0); }` };
// Two screens of slanting strokes. The splashes stand still and open like a V.
const RAIN = { vs: WORLD.vs, fs: `in vec2 vAt; layout(location = 0) out vec4 o; uniform float uSkyline;
float drops(vec2 p, float t, float count) {
  p.x -= p.y * 0.34; p *= vec2(34.0, 5.0) * count;
  p.y += t * 6.3 + hash(vec2(floor(p.x), count));
  vec2 i = floor(p), q = fract(p); float h = hash(i);
  vec2 d = abs(q - vec2(0.1 + h * 0.8, 0.5));
  return step(h, uWeather.x * 0.75) * cut(0.025 - d.x) * cut(0.10 + 0.08 * h - d.y);
}
void main() {
  vec2 p = gl_FragCoord.xy / uSize.y; float t = uEye.w;
  float a = drops(p,t,1.0) * 0.47 + drops(p,t * 1.32,1.8) * 0.27;
  if (p.y < uSkyline * 0.85) {
    vec2 cell = p * vec2(43.0, 60.0); float seed = hash(floor(cell)), age = fract(t * 2.7 + seed * 17.0);
    vec2 q = fract(cell) - vec2(0.5,0.2); q.x = abs(q.x);
    float splash = cut(0.055 - abs(q.x - 0.55 * q.y)) * step(0.1, q.y) * step(q.y, age) * step(age - 0.24, q.y);
    a += splash * (1.0 - age) * step(seed, uWeather.x * 0.42);
  }
  o = vec4(CREAM, a + uWeather.w);
}` };
// air that is torn along: dry strokes beside and behind the car
const AIR = { vs: `out vec2 vAt; uniform vec4 uCarAt; void main() { vec2 p = vec2(gl_VertexID & 1, gl_VertexID >> 1); vAt = vec2(mix(-9.0, 2.6, p.x), mix(0.06, 1.35, p.y)); gl_Position = uView * vec4(vAt.x + uCarAt.x, vAt.y, uCarAt.z, 1.0); }`, fs: `in vec2 vAt; layout(location = 0) out vec4 o; uniform vec4 uCarAt; void main() { float go = uSize.z * 0.6, a = value(vec2((vAt.x + go) * 0.42, vAt.y * 17.0)) * 0.7 + value(vec2((vAt.x + go) * 1.7, vAt.y * 85.0)) * 0.3, there = smoothstep(-9.0, -5.0, vAt.x) * (1.0 - smoothstep(-1.0, 2.6, vAt.x)) * (1.0 - smoothstep(0.7, 1.35, vAt.y)); float k = cut(a - 1.02 + 0.30 * there * uSize.w); if (k <= 0.0) discard; o = vec4(CLOUD, k); }` };
// turned around y (steer), then around z (spin, forwards), moved (reuses one scratch matrix)
const _M = new Float32Array(16);
const place = (x, y, z, steer = 0, spin = 0) => { const a = Math.cos(steer), b = Math.sin(steer), c = Math.cos(-spin), s = Math.sin(-spin); _M[0] = a * c; _M[1] = s; _M[2] = -b * c; _M[3] = 0; _M[4] = -a * s; _M[5] = c; _M[6] = b * s; _M[7] = 0; _M[8] = b; _M[9] = 0; _M[10] = a; _M[11] = 0; _M[12] = x; _M[13] = y; _M[14] = z; _M[15] = 1; return _M; };
const DEPTH = 2048;
export class Parade {
  // s: { gl, program(vs, fs) -> { p, u } }
  constructor(s) { this.s = s; const { gl } = s; for (const [k, p] of Object.entries({ world: WORLD, deep: DEEP, hull: HULL, paint: PAINT, mirror: MIRROR, inked: INKED, air: AIR, rain: RAIN })) this[k] = s.program(HEAD + p.vs, HEAD + CUT + p.fs); this.none = gl.createVertexArray(); this.canvas = new OffscreenCanvas(1024, 128); this.g = this.canvas.getContext('2d', { willReadFrequently: true }); this.words = gl.createTexture(); this.span = 7.6;
    this.dark = this.deepMap(4); gl.bindFramebuffer(gl.FRAMEBUFFER, this.dark.f); gl.clearDepth(1); gl.depthMask(true); gl.clear(gl.DEPTH_BUFFER_BIT); gl.bindFramebuffer(gl.FRAMEBUFFER, null); }
  deepMap(n) { const { gl } = this.s, t = gl.createTexture(), f = gl.createFramebuffer(); gl.bindTexture(gl.TEXTURE_2D, t); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT16, n, n); for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE], [gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL]]) gl.texParameteri(gl.TEXTURE_2D, k, v); gl.bindFramebuffer(gl.FRAMEBUFFER, f); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, t, 0); gl.drawBuffers([gl.NONE]); gl.readBuffer(gl.NONE); gl.bindFramebuffer(gl.FRAMEBUFFER, null); return { t, f, n }; }
  // letters as a texture: paint(g, width, height)
  letter(t, w, h, paint) { const { gl } = this.s, { canvas, g } = this; canvas.width = w; canvas.height = h; g.clearRect(0, 0, w, h); g.fillStyle = '#fff'; paint(g, w, h); const src = g.getImageData(0, 0, w, h).data, n = w * h; if (!this._alpha || this._alpha.length < n) this._alpha = new Uint8Array(n); const a = this._alpha.subarray(0, n); for (let i = 0; i < n; i++) a[i] = src[i * 4 + 3]; gl.bindTexture(gl.TEXTURE_2D, t); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1); gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, w, h, 0, gl.RED, gl.UNSIGNED_BYTE, a); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4); gl.generateMipmap(gl.TEXTURE_2D); for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v); this.aniso ??= gl.getExtension('EXT_texture_filter_anisotropic'); if (this.aniso) gl.texParameterf(gl.TEXTURE_2D, this.aniso.TEXTURE_MAX_ANISOTROPY_EXT, 8); return t; }
  // what is written on the boards
  board(text) { if (this.text === text) return; this.text = text; this.letter(this.words, 1024, 128, (g, w, h) => { const high = Math.min(100, 100 * 980 / long(text, 100, 6)), wide = long(text, high, 6); words(g, text, (w - wide) / 2, (h - high) / 2, high, { apart: 6 }); }); }
  // puts a car (made by car.js) into the graphics card's memory
  load(c, shade = true) { const { gl } = this.s, B = [], buffer = (d, t = gl.ARRAY_BUFFER) => { const b = gl.createBuffer(); gl.bindBuffer(t, b); gl.bufferData(t, d, gl.STATIC_DRAW); B.push(b); return b; }, V = [], array = d => { const v = gl.createVertexArray(); V.push(v); gl.bindVertexArray(v); buffer(d); for (const [i, n, type, norm, o] of [[0, 3, gl.FLOAT, false, 0], [1, 2, gl.FLOAT, false, 12], [2, 4, gl.UNSIGNED_BYTE, true, 20], [3, 4, gl.INT_2_10_10_10_REV, true, 24], [4, 4, gl.INT_2_10_10_10_REV, true, 28]]) { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, n, type, norm, WORDS * 4, o); } return v; };
    // (colours lie in memory as blue, green, red; the shaders want them the other way round)
    const turn = d => { const o = d.slice(); for (let i = 5; i < o.length; i += WORDS) o[i] = (d[i] & 0xff00ff00 | d[i] >>> 16 & 255 | (d[i] & 255) << 16) >>> 0; return o; };
    const m = { box: c.box, body: array(turn(c.body)), n: c.index?.length ?? c.body.length / WORDS, whole: !!c.index }; if (c.index) buffer(c.index, gl.ELEMENT_ARRAY_BUFFER); m.wheels = c.wheels.map(w => { const wf = new Float32Array(w.v.buffer, w.v.byteOffset, w.v.length); let hi = -Infinity; for (let i = 1; i < wf.length; i += WORDS) if (wf[i] > hi) hi = wf[i]; return { at: w.at, v: array(turn(w.v)), n: w.v.length / WORDS, high: hi }; });
    if (c.lines) { m.lines = gl.createVertexArray(); V.push(m.lines); gl.bindVertexArray(m.lines); buffer(c.lines); m.nLines = c.lines.length / 13; for (let i = 0; i < 5; i++) { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, i < 4 ? 3 : 1, gl.FLOAT, false, 52, i * 12); gl.vertexAttribDivisor(i, 1); } } gl.bindVertexArray(null);
    m.pictures = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D_ARRAY, m.pictures); gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 9, gl.RGBA4, SIDE, SIDE, c.layers); gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, 0, SIDE, SIDE, c.layers, gl.RGBA, gl.UNSIGNED_BYTE, c.solid ? c.pictures : solid(c.pictures)); gl.generateMipmap(gl.TEXTURE_2D_ARRAY); gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); this.aniso ??= gl.getExtension('EXT_texture_filter_anisotropic'); if (this.aniso) gl.texParameterf(gl.TEXTURE_2D_ARRAY, this.aniso.TEXTURE_MAX_ANISOTROPY_EXT, 8);
    if (m.whole && shade) m.shade = this.deepMap(DEPTH); m.free = () => { B.forEach(b => gl.deleteBuffer(b)); V.forEach(v => gl.deleteVertexArray(v)); gl.deleteTexture(m.pictures); if (m.shade) { gl.deleteTexture(m.shade.t); gl.deleteFramebuffer(m.shade.f); } if (m.number) gl.deleteTexture(m.number); }; m.roll = m.x = m.z = 0; return m; }
  // the number in the sun
  number(m, text) { m.number = this.letter(this.s.gl.createTexture(), 512, 512, (g, w) => { const high = Math.min(330, 330 * 400 / long(text, 330)), wide = long(text, high); g.translate(w / 2, w / 2); g.transform(1, 0, -0.21, 1, 0, 0); words(g, text, -wide / 2, -high / 2, high); }); }
  use(q, f) { const { gl } = this.s, { p, u } = q; gl.useProgram(p); gl.uniform3fv(u.uInk, f.inks); if (u.uView) gl.uniformMatrix4fv(u.uView, false, f.cam.m); if (u.uEye) gl.uniform4f(u.uEye, ...f.cam.eye, f.time); if (u.uSize) gl.uniform4f(u.uSize, f.width, f.height, f.go, f.pace); if (u.uSun) gl.uniform4f(u.uSun, ...f.light, f.lit ?? 0); if (u.uWeather) gl.uniform4f(u.uWeather, f.rain ?? 0, f.dim ?? 0, f.cover ?? 0, f.flash ?? 0); return u; }
  parts(m, u, body, wheels = true) { const { gl } = this.s, nod = m.nod ?? 0, cn = Math.cos(nod), sn = Math.sin(nod), C = place(m.x, m.bounce ?? 0, m.z); C[0] = cn; C[1] = sn; C[4] = -sn; C[5] = cn; gl.uniformMatrix4fv(u.uCar, false, C); if (u.uSpin) gl.uniform4f(u.uSpin, 0, 0, 0, 0); gl.bindVertexArray(m.body); if (body) body(); else if (m.whole) gl.drawElements(gl.TRIANGLES, m.n, gl.UNSIGNED_INT, 0); else gl.drawArrays(gl.TRIANGLES, 0, m.n); if (wheels) for (let i = 0, wl = m.wheels; i < wl.length; i++) { const w = wl[i]; gl.uniformMatrix4fv(u.uCar, false, place(w.at[0] + m.x, w.high, w.at[2] + m.z, i < 2 ? m.steer ?? 0 : 0, m.roll / w.high)); if (u.uSpin) gl.uniform4f(u.uSpin, w.at[0] + m.x, w.high, w.at[2] + m.z, 1); gl.bindVertexArray(w.v); gl.drawArrays(gl.TRIANGLES, 0, w.n); } }
  // the light's view of a box in the world: [least x, y, z], [greatest]; its picture lies along the road, so that none of it is wasted
  sight([lo, hi], light) { const f = light.map(v => -v), r = unit([1 - f[0] * f[0], -f[0] * f[1], -f[0] * f[2]]), up = [r[1] * f[2] - r[2] * f[1], r[2] * f[0] - r[0] * f[2], r[0] * f[1] - r[1] * f[0]], o = new Float32Array(16); [r, up, f].forEach((a, i) => { let min = 1e9, max = -1e9; for (let c = 0; c < 8; c++) { const v = a.reduce((s, x, k) => s + x * (c >> k & 1 ? hi : lo)[k], 0); min = Math.min(min, v); max = Math.max(max, v); } const S = 2 / (max - min + 0.1); for (let k = 0; k < 3; k++) o[k * 4 + i] = a[k] * S; o[12 + i] = -(min + max) / 2 * S; }); o[15] = 1; return o; }
  // before the picture itself: shadows. groups: { shade (deepMap), cars, box }
  shades(groups, f) { const { gl } = this.s; const u = this.use(this.deep, f); gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.depthMask(true); gl.disable(gl.CULL_FACE); gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(1.5, 4); for (const { shade, cars, box } of groups) { gl.viewport(0, 0, shade.n, shade.n); gl.bindFramebuffer(gl.FRAMEBUFFER, shade.f); gl.clear(gl.DEPTH_BUFFER_BIT); const l = this.sight(box, f.light); gl.uniformMatrix4fv(u.uLight, false, l); for (const m of cars) { m.sight = l; m.dark = shade.t; this.parts(m, u); } } gl.disable(gl.POLYGON_OFFSET_FILL); }
  // a car from its left side, without perspective, for the row of cars. f: { half, high (metres from the middle of the picture to its edges), middle, foot (metres below the wheels), width, height, inks }
  side(m, f) { const { gl } = this.s, y = f.high - f.foot, M = new Float32Array([-1 / f.half, 0, 0, 0, 0, 1 / f.high, 0, 0, 0, 0, 1 / 3, 0, f.middle / f.half, -y / f.high, 0, 1]), g = { ...f, cam: { m: M, eye: [f.middle, 1.2, -60] }, time: 0, go: 0, pace: 0, light: unit([0.35, 0.8, -0.6]), line: 0.0165 / 60 }; m.x = 0; m.sight = new Float32Array(16); m.sight[15] = 1; gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.disable(gl.BLEND); let u = this.use(this.hull, g); gl.enable(gl.CULL_FACE); gl.cullFace(gl.FRONT); gl.uniform1f(u.uLine, g.line * 1.6); this.parts(m, u); gl.disable(gl.CULL_FACE); u = this.use(this.paint, g); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D_ARRAY, m.pictures); gl.uniform1i(u.uPictures, 0); gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.dark.t); gl.uniform1i(u.uShade0, 1); gl.uniformMatrix4fv(u.uLight0, false, m.sight); this.parts(m, u); gl.activeTexture(gl.TEXTURE0); gl.bindVertexArray(null); }
  // f: { inks, cam (view.js), time, width, height, go, pace, light, disc: [x, y, size], horizon, ray, number: the picture of the number in the sun, or else the one of the first car's }
  draw(cars, f) { const { gl } = this.s, bind = (at, target, t, loc) => { gl.activeTexture(gl.TEXTURE0 + at); gl.bindTexture(target, t); gl.uniform1i(loc, at); }, front = cars[0];
    const drawWorld = depthTest => { let u = this.use(this.world, f); gl.uniform3fv(u.uRay, f.ray); gl.uniform4f(u.uDisc, ...f.disc, +!!f.moon); gl.uniform1f(u.uSkyline, f.horizon); gl.uniform4f(u.uSpan, 0.62, this.span, f.stands ? 1 : 0, 0); bind(0, gl.TEXTURE_2D, f.number ?? front?.number ?? null, u.uNumber); bind(1, gl.TEXTURE_2D, this.words, u.uWords); for (const i of [0, 1]) { bind(2 + i, gl.TEXTURE_2D, cars[i]?.dark ?? this.dark.t, u['uShade' + i]); if (cars[i]) gl.uniformMatrix4fv(u['uLight' + i], false, cars[i].sight); } gl.uniform2f(u.uOn, cars[0] ? 1 : 0, cars[1] ? 1 : 0); if (depthTest) { gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); } else gl.disable(gl.DEPTH_TEST); gl.depthMask(false); gl.bindVertexArray(this.none); gl.drawArrays(gl.TRIANGLES, 0, 3); };
    const drawCars = () => {
      gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.depthMask(true);
      let u = this.use(this.hull, f); gl.enable(gl.CULL_FACE); gl.cullFace(gl.FRONT); gl.uniform1f(u.uLine, f.line * 1.25); for (const m of cars) this.parts(m, u); gl.disable(gl.CULL_FACE);
      u = this.use(this.paint, f); for (const m of cars) { bind(0, gl.TEXTURE_2D_ARRAY, m.pictures, u.uPictures); bind(1, gl.TEXTURE_2D, m.dark, u.uShade0); gl.uniformMatrix4fv(u.uLight0, false, m.sight); this.parts(m, u); }
      u = this.use(this.inked, f); gl.uniform1f(u.uLine, f.line); for (const m of cars) this.parts(m, u, () => { gl.bindVertexArray(m.lines); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 14, m.nLines); }, false);
    };
    const air = z => { const u = this.use(this.air, f); gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.depthMask(false); gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); for (const m of cars) { gl.uniform4f(u.uCarAt, m.x, 0, m.z + z, 0); gl.bindVertexArray(this.none); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); } gl.disable(gl.BLEND); gl.depthMask(true); };
    if (f.wet) {
      // Wet reflections blend over the road before clearing depth for the cars.
      drawWorld(false);
      if (f.pace > 0) air(f.cam.eye[2] < 0 ? 1.35 : -1.35);
      gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.depthMask(true);
      const m = f.cam.m.slice(); for (let i = 4; i < 8; i++) m[i] *= -1;
      const u = this.use(this.mirror, f); gl.uniformMatrix4fv(u.uView, false, m);
      gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      for (const car of cars) { bind(0, gl.TEXTURE_2D_ARRAY, car.pictures, u.uPictures); this.parts(car, u); }
      gl.disable(gl.BLEND); gl.clear(gl.DEPTH_BUFFER_BIT);
      drawCars();
    } else {
      // Draw opaque cars first so early-Z skips WORLD shading behind them.
      drawCars();
      drawWorld(true);
      if (f.pace > 0) air(f.cam.eye[2] < 0 ? 1.35 : -1.35);
      gl.depthMask(true);
    }
    gl.activeTexture(gl.TEXTURE0); gl.bindVertexArray(null);
    if (f.rain) { const u = this.use(this.rain, f); gl.uniform1f(u.uSkyline, f.horizon); gl.bindVertexArray(this.none); gl.disable(gl.DEPTH_TEST); gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); gl.drawArrays(gl.TRIANGLES, 0, 3); gl.disable(gl.BLEND); } }
}
// the space that a car takes, with its wheels and a little around it
export const box = m => [[m.x + m.box[0][0] - 0.1, 0, m.z - 1.25], [m.x + m.box[1][0] + 0.1, Math.max(1.35, m.box[1][1] + 0.4), m.z + 1.25]];
// textures with see-through parts: colours times their share, so that no dark rims appear when they are read softly
const solid = p => { const o = new Uint8Array(p.length); for (let i = 0; i < p.length; i += 4) { const a = p[i + 3]; o[i] = p[i] * a / 255; o[i + 1] = p[i + 1] * a / 255; o[i + 2] = p[i + 2] * a / 255; o[i + 3] = a; } return o; };
// Where the camera stands: around the car by the angle turn (0: in front of it), high: above the ground. room: how much of the width of the picture the car may take; foot: height of its wheels in the picture; both from -1 to 1
export function look(aspect, { turn, high, room, foot, lens = 2.9, long: L = 4.7, side = 0 }) { const wide = Math.abs(Math.sin(turn)) * L + Math.abs(Math.cos(turn)) * 2, d = wide * lens / (2 * aspect * room) + 0.8, eye = [Math.cos(turn) * d, high, -Math.sin(turn) * d], to = unit([-Math.cos(turn), (0.45 - high) / d, Math.sin(turn)]); let cam = camera({ eye, to, lens, aspect, near: 0.2, far: 60 }); const y = cam.project([0, 0, 0])[1]; cam = camera({ eye, to, lens, aspect, shift: [side, foot - y], near: 0.2, far: 60 });
  const { to: f, right: r, up: u } = cam, sx = side, sy = foot - y, ray = [...f.map((v, i) => v - r[i] * sx * aspect / lens - u[i] * sy / lens), ...r.map(v => v * aspect / lens), ...u.map(v => v / lens)]; return { cam, ray, horizon: 0.5 + 0.5 * (sy - f[1] / Math.hypot(f[0], f[2]) * lens) }; }
