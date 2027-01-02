// Water seen from the road. Trace against this picture's depth, before the glow and film curve.
// Work at the resolution of that depth map. Only road triangles can receive a reflection.
import { Columns } from './wetlights.js';
import { Inverted } from './wetcar.js';
import { F, HOLLOWS, TRACK_VS, TRACK_FS, CAR_VS, CAR_FS } from './shaders.js';
import { MIRRORS, SCREEN } from './glsl.js';
import { grid } from './wear.js';
import { VOLUME } from './surround.js';
import { hollows, SIDE } from './weather.js';

const WATER = F + HOLLOWS + VOLUME + MIRRORS + `
in vec3 vP, vN; in vec4 vWorn; in vec2 vLine; flat in vec4 vE;
uniform sampler2D uPicture, uNear, uSmear, uWake, uInverted;
uniform sampler2DArray uDetail;
uniform vec2 uPixel; uniform vec4 uCarBox;
out vec4 o;
// A ray is straight in x, y, reciprocal depth. Walk to the first crossing,
// then bisect the last step. Reject objects on the eye's side of the puddle.
vec3 reflected(vec3 r, vec2 uv, float pool) {
  vec3 e = mat3(uView) * r;
  vec2 end = 0.5 + 0.5 * uProj.xy * e.xy / max(e.z, 0.05), stepUV = end - uv;
  float z = gl_FragCoord.w * uProj.z, a = 0.0, b = 1.0, found = 0.0, hb = 0.0;
  for (int i = 1; i <= 11; i++) {
    float t = float(i) * (1.0 / 11.0);
    vec2 q = uv + t * stepUV;
    if (any(lessThan(q, vec2(0.0))) || any(greaterThan(q, vec2(1.0)))) break;
    float h = NEAR(textureLod(uNear, q, 0.0)).r / z;
    hb = h;
    if (h > 1.0 - t && h < 1.0) { b = t; found = 1.0; break; }
    a = t;
  }
  if (found > 0.0) for (int i = 0; i < 4; i++) {
    float t = (a + b) * 0.5, h = NEAR(textureLod(uNear, uv + t * stepUV, 0.0)).r / z;
    if (h > 1.0 - t && h < 1.0) { b = t; hb = h; } else a = t;
  } else if (any(lessThan(end, vec2(0.0))) || any(greaterThan(end, vec2(1.0)))) {
    return mirrored(r, 2.0) * uMisc.x;
  }
  // Finish at the actual surface, even when it sits between two depth texels.
  float t = clamp(1.0 - hb, a, b);
  vec2 p = uv + t * stepUV, edge = min(p, 1.0 - p);
  float valid = smoothstep(0.0, 0.075, min(edge.x, edge.y));
  float error = abs(hb - (1.0 - t)), thickness = 0.009 + 0.08 * hb * hb;
  valid *= (1.0 - smoothstep(thickness, thickness * 3.5, error)) * smoothstep(0.0, 0.08, t);
  if (valid <= 0.001) return mirrored(r, 2.0) * uMisc.x;
  // Blur over the angular footprint of a cone whose tip is at the road.
  // The distant reflected scene spreads over more of the cone than a kerb.
  float blur = (0.13 + 0.87*t) * mix(1.0,0.048,pool);
  // Fold outer taps into bilinear pairs; deep pools fit within one smear texel.
  // Cap each tap at 14.0 to match the former SMEAR pass on bright red tail lamps.
  vec3 hitCol;
  if (blur < 0.12) {
    hitCol = min(textureLod(uSmear, p, 0.0).rgb, 14.0);
  } else {
    vec2 o1 = vec2(0.003, 0.024) * blur, o2 = vec2(-0.001, 0.056) * blur;
    hitCol = (min(textureLod(uSmear, p, 0.0).rgb, 14.0) * 5.0
      + (min(textureLod(uSmear, p + o1, 0.0).rgb, 14.0) + min(textureLod(uSmear, p - o1, 0.0).rgb, 14.0)) * 3.0
      + (min(textureLod(uSmear, p + o2, 0.0).rgb, 14.0) + min(textureLod(uSmear, p - o2, 0.0).rgb, 14.0)) * 3.0) * (1.0 / 17.0);
  }
  if (pool > 0.001) {
    vec3 detail = min(unsqueeze(textureLod(uPicture, p, 0.0).rgb), 8.0);
    hitCol = mix(hitCol, detail, pool * (0.72 - 0.31 * t));
  }
  if (valid >= 0.999) return hitCol;
  return mix(mirrored(r, 2.0) * uMisc.x, hitCol, valid);
}
// Sample the upside-down cars and their bulbs together. The narrow core
// stays attached to the contact patch and the film drags light towards us.
vec4 vehicles(vec2 uv, float pool, float grain, float wave, float dist) {
  if (dist>19.0 || uv.x<uCarBox.x || uv.x>uCarBox.z || uv.y<uCarBox.y || uv.y>uCarBox.w) return vec4(0.0);
  vec2 u = uv + vec2(0.0, (wave*0.021 + grain*mix(0.018,0.003,pool)) * (1.0-smoothstep(8.0,40.0,dist)));
  u.y = 0.86*u.y + 0.14;
  vec2 stepUV = vec2(0.0, mix(0.014,0.002,pool) * clamp(10.0/dist,0.25,1.0));
  vec4 core = textureLod(uInverted,u,0.0);
  vec4 blur = (core*4.0
    + (textureLod(uInverted,u+stepUV*1.4,0.0) + textureLod(uInverted,u-stepUV*1.4,0.0))*5.0
    + (textureLod(uInverted,u+stepUV*3.0,0.0) + textureLod(uInverted,u-stepUV*3.0,0.0))) * 0.0625;
  vec4 car = mix(blur,core,0.13+0.66*pool);
  return vec4(car.rgb*car.rgb*4.0,car.a);
}
void main() {
  // At full HD the water and depth samples are on different grids.
  // Reciprocal depth is linear on a triangle. Evaluate it at the depth
  // texel centre so the test still agrees on steeply receding asphalt.
  vec2 uv = gl_FragCoord.xy*uPixel;
  vec2 slope = vec2(dFdx(gl_FragCoord.w),dFdy(gl_FragCoord.w));
  float d2 = dot(vP, vP), maxD = 175.0 - 24.0 * uWeather.z;
  if (d2 >= maxD * maxD || vN.y <= 0.0 || vN.y*vN.y < 0.5625*dot(vN, vN)) discard;
  vec2 stepUV = uPixel*vec2(textureSize(uNear,0)), ij = gl_FragCoord.xy*stepUV;
  float z = NEAR(texelFetch(uNear, ivec2(ij), 0)).r;
  float predicted = gl_FragCoord.w+dot(slope,(0.5-fract(ij))/stepUV);
  if (abs(z - predicted*uProj.z) > z*0.001) discard;
  float d = sqrt(d2), road = float(vE.z == 1.0);
  vec3 p = vP + uEye.xyz, v = -vP / max(d, 1e-5), n = normalize(vN);
  // weather.depth: the two repeats, the edge of a pool and the driven strip.
  float lane = road * smoothstep(0.5, 0.8, vWorn.w) * (1.0 - smoothstep(1.2, 3.2, abs(vLine.x)));
  float film = uRain.y * (1.0 - uRain.w * (0.35 + 0.65 * lane));
  float mm = uRain.z > 0.0 ? poolDepth(p.xz,lane) : 0.0;
  float pool = smoothstep(0.0, 1.85, mm) * smoothstep(0.0, 0.1, uRain.z);
  float open = skyShare(textureLod(uVolumeMap, cell(vP), 0.0), vec3(0,1,0));
  float coverage = smoothstep(0.015,0.65,film);
  float wet = mix(coverage, 1.0, pool) * mix(0.11,1.0,smoothstep(0.08,0.62,open));
  // Alpha of opaque asphalt holds the fraction not painted. Keep white lines
  // visible even through the strongest reflection on the starting grid.
  if (road > 0.5) wet *= 0.16 + 0.84*textureLod(uPicture,uv,0.0).a;
  wet *= mix(0.13 + 0.27 * pool, 1.0, road) * (1.0 - smoothstep(65.0, 175.0 - 24.0 * uWeather.z, d));
  if (wet < 0.002) discard;
  vec2 q = vP.xz + mod(uEye.xz, 320.0);
  vec4 stone = texture(uDetail, vec3(q * 0.4, 0));
  float grain = stone.z - 0.5;
  float grit = texture(uDetail,vec3(q*0.1,4)).b - 0.5;
  pool *= smoothstep(-0.42,0.75,mm + 0.66*grit + 0.26*grain);
  // Two travelling wave trains, weighted by the wind along each axis.
  vec2 wind = vec2(0.0);
  if (d < 48.0 && uRain.x > 0.0) {
    vec2 waveUV = q * 0.2 - vec2(0.06,0.09) * uWind.z;
    wind = (texture(uDetail, vec3(waveUV, 4)).gb - 0.5) * uWind.xy;
  }
  vec2 wake = d < 31.0 ? textureLod(uWake, (p.xz - floor(uEye.xz*8.0)*0.125)/64.0 + 0.5, 0.0).rg * (1.0-smoothstep(20.0,31.0,d)) : vec2(0.0);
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
  vec3 r = reflect(-v, n); r.y += wave * 0.024 + wake.y * (0.056 + 0.16*grain);
  r.y += ((grain * 0.055 + grit * 0.072) * (1.0 - pool) + dot(wind,v.xz) * 0.005 * uRain.x) * (1.0 - smoothstep(6.0, 48.0, d));
  r.xz += (stone.xy - 0.5) * mix(0.013, 0.002, pool);
  float grazing = 1.0 - clamp(dot(n,v), 0.0, 1.0);
  float f = (0.092 + 0.58 * pow(grazing, 4.0)) * mix(0.74, 1.0, pool);
  vec3 c = reflected(r, uv, pool) * (1.0 + wave * 0.86 + wake.y * 0.52);
  vec4 car = vehicles(uv,pool,grain,wave,d);
  c = c*(1.0-car.a) + car.rgb*(1.0 + grain*0.65 + wave*0.48);
  float flecks = max(0.1,1.0 + (grain * 1.25 + grit * 0.9) * (1.0 - pool));
  float lamp = wet * flecks * (0.52 + 0.48*grazing) * (1.0 + wave + grain*0.66);
  o = vec4(c*f*wet*flecks, lamp);
}`;
export function surface(s, defer = false) {
  if (s.printed) return;
  if (s.weather.dry && !s.water) return;
  const w = s.water ??= new Water(s, defer), { gl } = s;
  if (s.weather.dry) {
    if (!w.dry.solid) { const d = s.dryPrograms(); w.dry = { solid: d.solid, car: d.car, carHoles: d.carHoles }; for (const k of ['solidRoad', 'solidGrass', 'solidRest']) s.p[k] ??= d[k]; }
    for (const entry of w.parts) if (!entry[1]) entry[1] = entry[0].dry();
  }
  Object.assign(s.p, s.weather.dry ? w.dry : w.wet);
  for (const [part, dry, wet] of w.parts) part.p = s.weather.dry ? dry : wet;
  if (!defer && s.track?.panes) { s.finishPrograms(); grid(gl, s.p.solid, s.track.E.length); gl.useProgram(s.p.solid.p); gl.uniform4fv(s.p.solid.u.uPane, s.track.panes); }
}
class Water {
  constructor(s, defer = false) {
    const { gl, p } = this.s = s, T = gl.TEXTURE_2D;
    this.parts = [s.grass, s.wheels, s.things].map(part => [part, part.p, part.wet()]);
    this.dry = { solid: p.solid, car: p.car, carHoles: p.carHoles };
    const body = k => s.program(CAR_VS, CAR_FS.replace('in vec3 vP', '#define WET\nconst int PASS = ' + k + ';\nin vec3 vP'));
    this.wet = {
      car: body(0), carHoles: body(1),
      solid: s.program(TRACK_VS, TRACK_FS.replace('void main()', '#define WET\nconst int PASS = 0;\nvoid main()'), { uHollows: 29 })
    };
    this.cars = new Inverted(s); this.columns = new Columns(s);
    this.trace = s.program(TRACK_VS, WATER, { uHollows: 0, uSmear: 28, uWake: 30, uInverted: 29 });
    this.wakes = new Wakes(s);
    if (!defer) s.finishPrograms();
    this.tile = s.make(T, gl.R8, SIDE, SIDE);
    gl.texSubImage2D(T, 0, 0, 0, SIDE, SIDE, gl.RED, gl.UNSIGNED_BYTE, hollows());
    for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(T, k, gl.REPEAT);
  }
  draw(s, seen, cars, cam) {
    const { gl, track, w, h } = s, T = gl.TEXTURE_2D, a = w + 1 >> 1, b = h + 1 >> 1;
    const width = Math.min(640,a), height = Math.round(b*width/a);
    track.wet ??= track.sets.solid.map(l => l.filter(k => [1, 3, 4].includes(track.classOf[k])));
    if (!this.image || a !== this.a || b !== this.b) {
      this.a = a; this.b = b;
      if (this.image) gl.deleteTexture(this.image);
      this.image = s.make(T, gl.RGBA16F, width, height);
    }
    this.cars.draw(s,width,height,cam); s.bind('uRaw', T, this.cars.image);
    this.wakes.draw(s); s.bind('uSource', T, this.wakes.map); s.bind('uPicture', T, s.picture);
    // Reuse glow[0] (already downsampled and blurred from s.picture by shine()).
    gl.activeTexture(gl.TEXTURE0 + 28); gl.bindTexture(T, s.glow[0].t); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(T, this.tile);
    s.target(this.image); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.viewport(0, 0, width, height); gl.useProgram(this.trace.p); gl.uniform2f(this.trace.u.uPixel,1/width,1/height); gl.uniform4fv(this.trace.u.uCarBox,this.cars.box); gl.bindVertexArray(track.vao);
    const prevD = seen.d; seen.d = Math.min(prevD, 176 - 24 * s.wx.mist);
    gl.enable(gl.CULL_FACE); gl.cullFace(gl.BACK); s.elements(track.wet[0], seen);
    gl.disable(gl.CULL_FACE); s.elements(track.wet[1], seen);
    seen.d = prevD;
    this.columns.draw(s,cars,cam);
  }
  // the mirror images for the last pass, which the spray covers too (air.js)
  show() { const { gl } = this.s; gl.activeTexture(gl.TEXTURE0 + 28); gl.bindTexture(gl.TEXTURE_2D, this.image); gl.activeTexture(gl.TEXTURE0); }
  idle() { const { gl } = this.s; if (this.image) { gl.deleteTexture(this.image); this.image = null; } this.a = this.b = 0; this.cars.idle(); this.wakes.idle(); }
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
    this.s = s; const { gl } = s;
    this.p = s.program(WAKE, RIDGE); this.map = null;
    this.data = new Float32Array(COUNT*5); this.live = new Float32Array(COUNT*5); this.vao = gl.createVertexArray(); this.buffer = gl.createBuffer();
    gl.bindVertexArray(this.vao); gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    gl.bufferData(gl.ARRAY_BUFFER, this.data.byteLength, gl.DYNAMIC_DRAW);
    for (let i = 0; i < 2; i++) { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, i ? 1 : 4, gl.FLOAT, false, 20, i*16); gl.vertexAttribDivisor(i, 1); }
    gl.bindVertexArray(null);
  }
  idle() { if (this.map) { this.s.gl.deleteTexture(this.map); this.map = null; } this.head = this.n = this.next = 0; this.uploaded = this.uploadedN = -1; this.last = []; this.wheels = null; }
  draw(s) {
    this.s = s;
    const { gl, time, marks: { wheels }, eye } = s, data = this.data;
    this.map ??= s.make(gl.TEXTURE_2D, gl.RG8, 512, 512);
    if (this.wheels !== wheels || time < this.time || time - this.time > 0.5) { this.wheels = wheels; this.head = this.n = this.next = 0; this.uploaded = this.uploadedN = -1; this.last = []; }
    this.time = time;
    while (this.n && time - data[this.head*5 + 4] >= 3.0) { this.head = (this.head + 1) & (COUNT-1); this.n--; }
    let changed = false;
    const ex = eye[0], ez = eye[2];
    for (const w of wheels.values()) {
      const p = w.p; if (!p) continue;
      const id = w.id, a = this.last[id]; this.last[id] = p;
      if (!a || Math.abs(p[0]-ex) > 36 || Math.abs(p[2]-ez) > 36) continue;
      const dx = p[0]-a[0], dz = p[2]-a[2], d = dx*dx + dz*dz;
      if (d < 0.36) { this.last[id] = a; continue; }
      if (d > 100) continue;
      const o = this.next * 5;
      data[o] = a[0]; data[o+1] = a[2]; data[o+2] = p[0]; data[o+3] = p[2]; data[o+4] = time;
      this.next = (this.next+1) & (COUNT-1);
      if (this.n === COUNT) this.head = this.next; else this.n++;
      changed = true;
    }
    s.target(this.map); gl.clearColor(0,0,0,0); gl.clear(gl.COLOR_BUFFER_BIT);
    if (!this.n) return;
    gl.bindVertexArray(this.vao);
    if (changed || this.uploaded !== this.head || this.uploadedN !== this.n) {
      const end = this.head + this.n;
      gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
      if (end <= COUNT) gl.bufferSubData(gl.ARRAY_BUFFER, 0, data, this.head*5, this.n*5);
      else {
        const first = COUNT - this.head;
        this.live.set(data.subarray(this.head*5, COUNT*5), 0);
        this.live.set(data.subarray(0, (this.n - first)*5), first*5);
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.live, 0, this.n*5);
      }
      this.uploaded = this.head; this.uploadedN = this.n;
    }
    gl.viewport(0,0,512,512); gl.useProgram(this.p.p); gl.enable(gl.BLEND); gl.blendEquation(gl.MAX);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP,0,4,this.n);
    gl.blendEquation(gl.FUNC_ADD); gl.disable(gl.BLEND); gl.bindVertexArray(null);
  }
}
