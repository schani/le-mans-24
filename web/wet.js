// Water seen from the road. Trace against this picture's depth, before the glow and film curve.
// Work at the resolution of that depth map. Only road triangles can receive a reflection.
import { F, TRACK_VS, TRACK_FS, FINAL_FS, CAR_VS, CAR_FS } from './shaders.js';
import { MIRRORS, SCREEN } from './glsl.js';
import { grid } from './wear.js';
import { VOLUME } from './surround.js';
import { hollows, SIDE } from './weather.js';

const WATER = F + VOLUME + MIRRORS + `
in vec3 vP, vN; in vec4 vWorn; in vec2 vLine; flat in vec4 vE;
uniform sampler2D uPicture, uNear, uHollows, uSmear, uWake;
uniform sampler2DArray uDetail;
out vec4 o;
// A ray is straight in x, y, reciprocal depth. Walk to the first crossing,
// then bisect the last step. Reject objects on the eye's side of the puddle.
vec3 reflected(vec3 r, vec2 uv, float pool) {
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
  vec3 clear = min(unsqueeze(textureLod(uPicture, hit, 0.0).rgb), 12.0);
  vec3 soft = textureLod(uSmear, hit, 0.0).rgb;
  return mix(sky, mix(soft, clear, 0.13 + 0.8 * pool), valid);
}
// A narrow lobe across the reflected beam, much wider along it. Split the
// shared tail source into the pair of lamps either side of the body.
vec3 streaks(vec3 r, float pool, float grain) {
  vec3 sum = vec3(0);
  for (int i = 0; i < int(uLamps.x); i++) {
    vec4 at = uLamp[3*i], to = uLamp[3*i+1]; bool red = to.w > 1.5;
    vec3 d = at.xyz - vP;
    float along = dot(d.xz, r.xz);
    if (along < -0.5 || dot(d,d) > at.w*at.w) continue;
    float reach = length(d.xz), side = dot(d.xz, vec2(-r.z,r.x)) / max(length(r.xz), 0.1);
    if (red) side = abs(side) - 0.72;
    float width = (0.068 + reach * 0.014) * (1.0 + 0.55 * grain);
    float x = side / width, y = (d.y - r.y * length(d)) / (0.19 + reach * mix(0.19, 0.045, pool));
    float facing = smoothstep(red ? 0.05 : 0.6, 0.94, -dot(normalize(d), to.xyz));
    float shine = facing * smoothstep(-0.5, 0.86, along) * (1.0-smoothstep(0.68,1.0,reach/at.w)) / ((1.0 + x*x) * (1.0 + y*y) * (1.0 + 0.003 * reach * reach));
    sum += uLamp[3*i+2].rgb * (red ? 1.9 : 0.004) * shine;
  }
  return sum;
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
  wet *= mix(0.18 + 0.44 * pool, 1.0, road) * (1.0 - smoothstep(38.0, 175.0 - 62.0 * uWeather.z, d));
  if (wet < 0.002) discard;
  vec2 q = vP.xz + mod(uEye.xz, 320.0);
  vec4 stone = texture(uDetail, vec3(q * 0.4, 0));
  float grain = stone.z - 0.5;
  // Two travelling wave trains, weighted by the wind along each axis.
  vec2 waveUV = q * 0.2 - vec2(0.06,0.09) * uWind.z;
  vec2 wind = (texture(uDetail, vec3(waveUV, 4)).gb - 0.5) * uWind.xy;
  vec2 wake = textureLod(uWake, (p.xz - floor(uEye.xz*8.0)*0.125)/64.0 + 0.5, 0.0).rg * (1.0-smoothstep(20.0,31.0,d));
  wet *= 1.0 - 0.73*wake.x;
  pool *= 1.0 - wake.x;
  float wave = 0.0;
  if (d < 15.0 && pool * uRain.x > 0.01) {
    vec2 rain = mat2(2.7,1.4,-1.4,2.7)*p.xz; vec2 cell = floor(rain);
    float seed = hash12(cell), age = fract(uWind.z * (1.1 + seed) + seed * 65.0);
    vec2 xy = fract(rain) - 0.5 - (vec2(fract(seed*38.0),fract(seed*91.0))-0.5)*0.33;
    float ring = length(xy) - age*0.34;
    wave = sin(ring*64.0) * exp(-ring*ring*140.0) * age*(1.0-age)*2.4 * pool * uRain.x * (1.0-smoothstep(4.0,15.0,d));
  }
  vec3 r = reflect(-v, n); r.y += wave * 0.048 + wake.y * (0.056 + 0.16*grain);
  r.y += (grain * 0.19 * (1.0 - pool) + dot(wind,v.xz) * 0.005 * uRain.x) * (1.0 - smoothstep(6.0, 48.0, d));
  r.xz += (stone.xy - 0.5) * mix(0.026, 0.004, pool);
  float grazing = 1.0 - clamp(dot(n,v), 0.0, 1.0);
  float f = (0.082 + 0.43 * pow(grazing, 4.0)) * mix(0.64, 1.0, pool);
  vec3 c = reflected(r, uv, pool) * (1.0 + wave * 0.6 + wake.y * 0.52);
  if (uLamps.x > 0.5) c += streaks(r, pool, grain) / max(f, 0.06);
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
  if (s.weather.dry && !s.water) return;
  const w = s.water ??= new Water(s), { gl } = s;
  Object.assign(s.p, s.weather.dry ? w.dry : w.wet);
  for (const [part, dry, wet] of w.parts) part.p = s.weather.dry ? dry : wet;
  if (s.track?.panes) { grid(gl, s.p.solid, s.track.E.length); gl.useProgram(s.p.solid.p); gl.uniform4fv(s.p.solid.u.uPane, s.track.panes); }
}
class Water {
  constructor(s) {
    const { gl, p } = s, T = gl.TEXTURE_2D;
    this.parts = [s.grass, s.wheels, s.things].map(part => [part, part.p, part.wet()]);
    this.dry = { solid: p.solid, final: p.final, car: p.car, carHoles: p.carHoles };
    const body = k => s.program(CAR_VS, CAR_FS.replace('in vec3 vP', '#define WET\nconst int PASS = ' + k + ';\nin vec3 vP'));
    this.wet = {
      car: body(0), carHoles: body(1),
      solid: s.program(TRACK_VS, TRACK_FS.replace('void main()', '#define WET\nconst int PASS = 0;\nvoid main()')),
      final: s.program(SCREEN, FINAL_FS.replace('void main()', 'uniform sampler2D uWater;\nvoid main()').replace('unsqueeze(enlarged(uv))', 'unsqueeze(enlarged(uv)) + texture(uWater, uv).rgb'), { uWater: 28 })
    };
    this.trace = s.program(TRACK_VS, WATER, { uHollows: 0, uSmear: 28, uWake: 30 });
    this.wakes = new Wakes(s);
    this.blur = s.program(SCREEN, SMEAR);
    s.finishPrograms();
    this.tile = s.make(T, gl.R8, SIDE, SIDE);
    gl.texSubImage2D(T, 0, 0, 0, SIDE, SIDE, gl.RED, gl.UNSIGNED_BYTE, hollows());
    for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(T, k, gl.REPEAT);
  }
  draw(s, seen) {
    const { gl, track, w, h } = s, T = gl.TEXTURE_2D, a = w + 1 >> 1, b = h + 1 >> 1;
    track.wet ??= track.sets.solid.map(l => l.filter(k => [1, 3, 4].includes(track.classOf[k])));
    if (a !== this.a || b !== this.b) {
      this.a = a; this.b = b;
      if (this.image) { gl.deleteTexture(this.image); gl.deleteTexture(this.smear); }
      this.image = s.make(T, gl.R11F_G11F_B10F, a, b);
      this.smear = s.make(T, gl.R11F_G11F_B10F, a >> 1, b >> 1);
    }
    s.plain(); this.wakes.draw(s); s.bind('uSource', T, this.wakes.map); s.bind('uPicture', T, s.picture); s.target(this.smear); s.pass(this.blur, a >> 1, b >> 1);
    gl.activeTexture(gl.TEXTURE0 + 28); gl.bindTexture(T, this.smear); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(T, this.tile);
    s.target(this.image); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.viewport(0, 0, a, b); gl.useProgram(this.trace.p); gl.bindVertexArray(track.vao);
    for (const l of track.wet) s.elements(l, seen);
    gl.activeTexture(gl.TEXTURE0 + 28); gl.bindTexture(T, this.image); gl.activeTexture(gl.TEXTURE0);
  }
}

// Tracks in water last seconds. Keep short wheel paths in world coordinates and
// draw a square around the camera, snapped to its texels so the ridges stay put.
const COUNT = 4096, WAKE = F + `
layout(location=0) in vec4 aPath; layout(location=1) in float aTime;
out vec2 vWake;
void main() {
  float age = uEye.w - aTime;
  vec2 d = normalize(aPath.zw - aPath.xy), across = vec2(-d.y, d.x);
  float edge = float(gl_VertexID & 1)*2.0-1.0, t = float(gl_VertexID >> 1);
  vec2 p = mix(aPath.xy,aPath.zw,t) + d * (t-0.5)*0.14 + across*edge*0.55;
  gl_Position = vec4((p - floor(uEye.xz*8.0)*0.125)/32.0,0,1);
  vWake = vec2(edge, age);
}`, RIDGE = F + `
in vec2 vWake; out vec4 o;
void main() {
  float x = abs(vWake.x), age = vWake.y, ridge = x - 0.36 - age*0.18;
  o = vec4(1.0-smoothstep(0.18,0.43,x), exp(-ridge*ridge*46.0),0,0) * (1.0-smoothstep(0.0,3.0,age));
}`;
class Wakes {
  constructor(s) {
    const { gl } = s;
    this.p = s.program(WAKE, RIDGE); this.map = s.make(gl.TEXTURE_2D, gl.RG8, 512, 512);
    this.data = new Float32Array(COUNT*5); this.vao = gl.createVertexArray(); this.buffer = gl.createBuffer();
    gl.bindVertexArray(this.vao); gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    gl.bufferData(gl.ARRAY_BUFFER, this.data.byteLength, gl.DYNAMIC_DRAW);
    for (let i = 0; i < 2; i++) { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, i ? 1 : 4, gl.FLOAT, false, 20, i*16); gl.vertexAttribDivisor(i, 1); }
    gl.bindVertexArray(null);
  }
  draw(s) {
    const { gl, time, marks: { wheels }, eye } = s;
    if (this.wheels !== wheels || time < this.time || time - this.time > 0.5) { this.wheels = wheels; this.n = this.next = 0; this.last = []; }
    this.time = time;
    let changed = false;
    for (const { p, id } of wheels.values()) {
      if (!p) continue;
      const a = this.last[id]; this.last[id] = p;
      if (!a || Math.abs(p[0]-eye[0]) > 36 || Math.abs(p[2]-eye[2]) > 36) continue;
      const d = (p[0]-a[0])**2 + (p[2]-a[2])**2;
      if (d < 0.36) { this.last[id] = a; continue; }
      if (d > 100) continue;
      this.data.set([a[0],a[2],p[0],p[2],time], this.next*5);
      this.next = (this.next+1)%COUNT; this.n = Math.min(this.n+1,COUNT); changed = true;
    }
    s.target(this.map); gl.clearColor(0,0,0,0); gl.clear(gl.COLOR_BUFFER_BIT);
    if (!this.n) return;
    gl.bindVertexArray(this.vao);
    if (changed) { gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer); gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.data, 0, this.n*5); }
    gl.viewport(0,0,512,512); gl.useProgram(this.p.p); gl.enable(gl.BLEND); gl.blendEquation(gl.MAX);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP,0,4,this.n);
    gl.blendEquation(gl.FUNC_ADD); gl.disable(gl.BLEND); gl.bindVertexArray(null);
  }
}
