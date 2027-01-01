// Water seen from the road. Trace against this picture's depth, before the glow and film curve.
// Work at the resolution of that depth map. Only road triangles can receive a reflection.
import { F, TRACK_VS, TRACK_FS, FINAL_FS } from './shaders.js';
import { MIRRORS, SCREEN } from './glsl.js';
import { VOLUME } from './surround.js';
import { hollows, SIDE } from './weather.js';

const WATER = F + VOLUME + MIRRORS + `
in vec3 vP, vN; in vec4 vWorn; in vec2 vLine; flat in vec4 vE;
uniform sampler2D uPicture, uNear, uHollows, uSmear;
uniform sampler2DArray uDetail;
out vec4 o;
// A ray is straight in x, y, reciprocal depth. Walk to the first crossing,
// then bisect the last step. Reject objects on the eye's side of the puddle.
vec3 reflected(vec3 r, vec2 uv, float pool, float grain) {
  vec3 e = mat3(uView) * r;
  vec2 end = 0.5 + 0.5 * uProj.xy * e.xy / max(e.z, 0.05), stepUV = end - uv;
  float z = gl_FragCoord.w * uProj.z, a = 0.0, b = 1.0, found = 0.0;
  for (int i = 1; i <= 12; i++) {
    float t = float(i) * (1.0 / 12.0);
    float h = NEAR(textureLod(uNear, uv + t * stepUV, 0.0)).r / z;
    if (h > 1.0 - t && h < 1.025) { b = t; found = 1.0; break; }
    a = t;
  }
  if (found > 0.0) for (int i = 0; i < 5; i++) {
    float t = (a + b) * 0.5, h = NEAR(textureLod(uNear, uv + t * stepUV, 0.0)).r / z;
    if (h > 1.0 - t && h < 1.025) b = t; else a = t;
  }
  vec2 hit = uv + b * stepUV;
  vec2 edge = min(hit, 1.0 - hit);
  float valid = smoothstep(0.0, 0.045, min(edge.x, edge.y));
  float h = NEAR(textureLod(uNear, hit, 0.0)).r / z;
  valid *= 1.0 - smoothstep(0.035, 0.26, abs(h - (1.0 - b)));
  vec3 sky = mirrored(r, 1.0) * uMisc.x;
  vec3 sharp = min(unsqueeze(textureLod(uPicture, hit, 0.0).rgb), 12.0);
  vec3 soft = textureLod(uSmear, hit, 0.0).rgb;
  return mix(sky, mix(soft, sharp, 0.13 + 0.8 * pool), valid);
}
void main() {
  vec2 uv = gl_FragCoord.xy / vec2(textureSize(uNear, 0));
  float z = NEAR(texelFetch(uNear, ivec2(gl_FragCoord.xy), 0)).r;
  if (abs(z - gl_FragCoord.w * uProj.z) > z * 0.001) discard;
  vec3 p = vP + uEye.xyz, v = -normalize(vP), n = normalize(vN);
  float d = length(vP), road = float(vE.z == 1.0);
  if (d > 175.0 || n.y < 0.75) discard;
  // weather.depth: the two repeats, the edge of a pool and the driven strip.
  float hollow = 0.62 * textureLod(uHollows, p.xz / 64.0, 0.0).r + 0.38 * textureLod(uHollows, mat2(0.8,-0.6,0.6,0.8) * p.xz / 23.0, 0.0).r;
  float lane = road * smoothstep(0.5, 0.8, vWorn.w) * (1.0 - smoothstep(1.2, 3.2, abs(vLine.x)));
  float film = uRain.y * (1.0 - uRain.w * (0.35 + 0.65 * lane));
  float mm = (hollow - (1.0 - 0.36 * uRain.z)) * 25.0 * (1.0 - 0.5 * lane * uRain.w);
  float pool = smoothstep(-0.18, 0.85, mm) * smoothstep(0.0, 0.1, uRain.z);
  float open = skyShare(textureLod(uVolumeMap, cell(vP), 0.0), vec3(0,1,0));
  float wet = mix(film * (0.52 + 0.72 * hollow), 1.0, pool) * smoothstep(0.12, 0.68, open);
  wet *= mix(0.18 + 0.44 * pool, 1.0, road) * (1.0 - smoothstep(38.0, 175.0, d));
  if (wet < 0.002) discard;
  vec2 q = vP.xz + mod(uEye.xz, 320.0);
  vec4 stone = texture(uDetail, vec3(q * 0.4, 0));
  float grain = stone.z - 0.5;
  vec2 wind = texture(uDetail, vec3(q * 0.2 - uWind.xy * (0.015 * uWind.z), 4)).gb - 0.5;
  vec3 r = reflect(-v, n);
  r.y += (grain * 0.19 * (1.0 - pool) + wind.x * 0.032 * uRain.x) * (1.0 - smoothstep(6.0, 48.0, d));
  r.xz += (stone.xy - 0.5) * mix(0.026, 0.004, pool);
  float grazing = 1.0 - clamp(dot(n,v), 0.0, 1.0);
  float f = (0.055 + 0.36 * pow(grazing, 4.0)) * mix(0.53, 1.0, pool);
  vec3 c = reflected(r, uv, pool, grain);
  o = vec4(c * f * wet * (1.0 + grain * (1.0 - pool)), 1.0);
}`;
// Streaks are a vertical convolution of exposed radiance, so small bright lights
// carry across many stones. The puddles look straight into the sharp picture.
const SMEAR = F + `
in vec2 uv; uniform sampler2D uPicture; out vec4 o;
void main() {
  vec3 sum = vec3(0);
  for (int i = -9; i <= 9; i++) {
    vec3 c = unsqueeze(textureLod(uPicture, uv + vec2(0, float(i) * 0.006), 0.0).rgb);
    sum += min(c, 20.0) * (10.0 - abs(float(i)));
  }
  o = vec4(sum * 0.01, 1.0);
}`;
export function surface(s) {
  if (s.printed) return;
  if (s.weather.dry) { if (s.water) Object.assign(s.p, s.water.dry); return; }
  const w = s.water ??= new Water(s), { gl } = s;
  Object.assign(s.p, w.wet);
  if (s.track?.panes) { gl.useProgram(s.p.solid.p); gl.uniform4fv(s.p.solid.u.uPane, s.track.panes); }
}
class Water {
  constructor(s) {
    const { gl, p } = s, T = gl.TEXTURE_2D;
    this.dry = { solid: p.solid, final: p.final };
    this.wet = {
      solid: s.program(TRACK_VS, TRACK_FS.replace('void main()', '#define WET\nconst int PASS = 0;\nvoid main()')),
      final: s.program(SCREEN, FINAL_FS.replace('void main()', 'uniform sampler2D uWater;\nvoid main()').replace('unsqueeze(enlarged(uv))', 'unsqueeze(enlarged(uv)) + texture(uWater, uv).rgb'), { uWater: 28 })
    };
    this.trace = s.program(TRACK_VS, WATER, { uHollows: 0, uSmear: 28 });
    this.blur = s.program(SCREEN, SMEAR);
    s.finishPrograms();
    this.tile = s.make(T, gl.R8, SIDE, SIDE);
    gl.texSubImage2D(T, 0, 0, 0, SIDE, SIDE, gl.RED, gl.UNSIGNED_BYTE, hollows());
    for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(T, k, gl.REPEAT);
  }
  draw(s, seen) {
    const { gl, track, w, h } = s, T = gl.TEXTURE_2D, a = w + 1 >> 1, b = h + 1 >> 1;
    if (this.track !== track) {
      this.track = track;
      this.list = track.sets.solid.map(l => l.filter(k => [1, 3, 4].includes(track.classOf[k])));
    }
    if (a !== this.a || b !== this.b) {
      this.a = a; this.b = b;
      if (this.image) { gl.deleteTexture(this.image); gl.deleteTexture(this.smear); }
      this.image = s.make(T, gl.R11F_G11F_B10F, a, b);
      this.smear = s.make(T, gl.R11F_G11F_B10F, a >> 1, b >> 1);
    }
    s.plain(); s.bind('uPicture', T, s.picture); s.target(this.smear); s.pass(this.blur, a >> 1, b >> 1);
    gl.activeTexture(gl.TEXTURE0 + 28); gl.bindTexture(T, this.smear); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(T, this.tile);
    s.target(this.image); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.viewport(0, 0, a, b); gl.useProgram(this.trace.p); gl.bindVertexArray(track.vao);
    for (const l of this.list) s.elements(l, seen);
    gl.activeTexture(gl.TEXTURE0 + 28); gl.bindTexture(T, this.image); gl.activeTexture(gl.TEXTURE0);
  }
}
