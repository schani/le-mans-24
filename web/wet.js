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
uniform vec2 uPixel;
out vec4 o;
// A ray is straight in x, y, reciprocal depth. Walk to the first crossing,
// then bisect the last step. Reject objects on the eye's side of the puddle.
vec3 reflected(vec3 r, vec2 uv, float pool) {
  vec3 e = mat3(uView) * r;
  vec2 end = 0.5 + 0.5 * uProj.xy * e.xy / max(e.z, 0.05), stepUV = end - uv;
  float z = gl_FragCoord.w * uProj.z, a = 0.0, b = 1.0, found = 0.0;
  for (int i = 1; i <= 11; i++) {
    float t = float(i) * (1.0 / 11.0);
    float h = NEAR(textureLod(uNear, uv + t * stepUV, 0.0)).r / z;
    if (h > 1.0 - t && h < 1.0) { b = t; found = 1.0; break; }
    a = t;
  }
  if (found > 0.0) for (int i = 0; i < 6; i++) {
    float t = (a + b) * 0.5, h = NEAR(textureLod(uNear, uv + t * stepUV, 0.0)).r / z;
    if (h > 1.0 - t && h < 1.0) b = t; else a = t;
  }
  vec2 hit = uv + b * stepUV;
  float h = NEAR(textureLod(uNear, hit, 0.0)).r / z;
  // Finish at the actual surface, even when it sits between two depth texels.
  float t = clamp(1.0-h,a,b);
  vec2 p = uv + t * stepUV, edge = min(p,1.0-p);
  float valid = smoothstep(0.0,0.075,min(edge.x,edge.y));
  float error = abs(h-(1.0-t)), thickness = 0.009 + 0.08*h*h;
  valid *= (1.0-smoothstep(thickness,thickness*3.5,error)) * smoothstep(0.0,0.08,t);
  // Blur over the angular footprint of a cone whose tip is at the road.
  // The distant reflected scene spreads over more of the cone than a kerb.
  float blur = (0.13 + 0.87*t) * mix(1.0,0.048,pool);
  // A small spread across the streak softens even a vertical wall edge.
  const vec3 spread = vec3(0.33,-0.67,1.0);
  vec3 soft = textureLod(uSmear,p,0.0).rgb * 5.0;
  for (int i=1; i<=3; i++) {
    vec2 offset = vec2(0.009*spread[i-1],0.024*float(i))*blur;
    soft += (textureLod(uSmear,p+offset,0.0).rgb + textureLod(uSmear,p-offset,0.0).rgb)*(4.0-float(i));
  }
  vec4 sharp = textureLod(uPicture,p,0.0);
  vec3 detail = min(unsqueeze(sharp.rgb),8.0);
  vec3 sky = mirrored(r, 2.0)*uMisc.x;
  return mix(sky,mix(soft*(1.0/17.0),detail,pool*(0.72-0.31*t)), valid);
}
// Sample the upside-down cars and their bulbs together. The narrow core
// stays attached to the contact patch and the film drags light towards us.
vec4 vehicles(vec2 uv, float pool, float grain, float wave, float dist) {
  if (dist>19.0) return vec4(0.0);
  vec2 u = uv + vec2(0.0, (wave*0.021 + grain*mix(0.018,0.003,pool)) * (1.0-smoothstep(8.0,40.0,dist)));
  u.y = 0.86*u.y + 0.14;
  vec2 stepUV = vec2(0.0, mix(0.014,0.002,pool) * clamp(10.0/dist,0.25,1.0));
  vec4 core = textureLod(uInverted,u,0.0), blur = core*4.0;
  for (int i=1; i<=3; i++) {
    float k = float(i);
    blur += (textureLod(uInverted,u+stepUV*k,0.0) + textureLod(uInverted,u-stepUV*k,0.0))*(4.0-k);
  }
  vec4 car = mix(blur*0.0625,core,0.13+0.66*pool);
  return vec4(car.rgb*car.rgb*4.0,car.a);
}
void main() {
  // At full HD the water and depth samples are on different grids.
  // Reciprocal depth is linear on a triangle. Evaluate it at the depth
  // texel centre so the test still agrees on steeply receding asphalt.
  vec2 uv = gl_FragCoord.xy*uPixel;
  vec2 stepUV = uPixel*vec2(textureSize(uNear,0)), ij = gl_FragCoord.xy*stepUV;
  float z = NEAR(texelFetch(uNear, ivec2(ij), 0)).r;
  vec2 slope = vec2(dFdx(gl_FragCoord.w),dFdy(gl_FragCoord.w));
  float predicted = gl_FragCoord.w+dot(slope,(0.5-fract(ij))/stepUV);
  if (abs(z - predicted*uProj.z) > z*0.001) discard;
  vec3 p = vP + uEye.xyz, v = -normalize(vP), n = normalize(vN);
  float d = length(vP), road = float(vE.z == 1.0);
  if (d > 175.0 || n.y < 0.75) discard;
  // weather.depth: the two repeats, the edge of a pool and the driven strip.
  float lane = road * smoothstep(0.5, 0.8, vWorn.w) * (1.0 - smoothstep(1.2, 3.2, abs(vLine.x)));
  float film = uRain.y * (1.0 - uRain.w * (0.35 + 0.65 * lane));
  float mm = poolDepth(p.xz,lane);
  float pool = smoothstep(0.0, 1.85, mm) * smoothstep(0.0, 0.1, uRain.z);
  float open = skyShare(textureLod(uVolumeMap, cell(vP), 0.0), vec3(0,1,0));
  float coverage = smoothstep(0.015,0.65,film);
  float wet = mix(coverage, 1.0, pool) * mix(0.11,1.0,smoothstep(0.08,0.62,open));
  // Alpha of opaque asphalt holds the fraction not painted. Keep white lines
  // visible even through the strongest reflection on the starting grid.
  wet *= mix(1.0,0.16+0.84*textureLod(uPicture,uv,0.0).a,road);
  wet *= mix(0.13 + 0.27 * pool, 1.0, road) * (1.0 - smoothstep(65.0, 175.0 - 24.0 * uWeather.z, d));
  if (wet < 0.002) discard;
  vec2 q = vP.xz + mod(uEye.xz, 320.0);
  vec4 stone = texture(uDetail, vec3(q * 0.4, 0));
  float grain = stone.z - 0.5;
  float grit = texture(uDetail,vec3(q*0.1,4)).b - 0.5;
  pool *= smoothstep(-0.42,0.75,mm + 0.66*grit + 0.26*grain);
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
// Low-pass before tracing: a narrow bright tube must not turn into a dotted
// line as the ray walks past it. Four bilinear footprints cover a 4x4 square.
const SMEAR = F + `
in vec2 uv; uniform sampler2D uPicture; out vec4 o;
void main() {
  vec3 sum = vec3(0);
  for (int i=0;i<4;i++) {
    vec2 offset = (vec2(i&1,i>>1)*2.0-1.0)*uSize.zw;
    sum += min(unsqueeze(textureLod(uPicture,uv+offset,0.0).rgb),14.0);
  }
  o = vec4(sum*0.25,1.0);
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
    this.blur = s.program(SCREEN, SMEAR);
    s.finishPrograms();
    this.tile = s.make(T, gl.R8, SIDE, SIDE);
    gl.texSubImage2D(T, 0, 0, 0, SIDE, SIDE, gl.RED, gl.UNSIGNED_BYTE, hollows());
    for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(T, k, gl.REPEAT);
  }
  draw(s, seen, cars, cam) {
    const { gl, track, w, h } = s, T = gl.TEXTURE_2D, a = w + 1 >> 1, b = h + 1 >> 1;
    const width = Math.min(640,a), height = Math.round(b*width/a);
    track.wet ??= track.sets.solid.map(l => l.filter(k => [1, 3, 4].includes(track.classOf[k])));
    if (a !== this.a || b !== this.b) {
      this.a = a; this.b = b;
      if (this.image) { gl.deleteTexture(this.image); gl.deleteTexture(this.smear); }
      this.image = s.make(T, gl.RGBA16F, width, height);
      this.smear = s.make(T, gl.R11F_G11F_B10F, a >> 1, b >> 1);
    }
    this.cars.draw(s,width,height); s.bind('uRaw', T, this.cars.image);
    this.wakes.draw(s); s.bind('uSource', T, this.wakes.map); s.bind('uPicture', T, s.picture); s.target(this.smear); s.pass(this.blur, a >> 1, b >> 1);
    gl.activeTexture(gl.TEXTURE0 + 28); gl.bindTexture(T, this.smear); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(T, this.tile);
    s.target(this.image); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.viewport(0, 0, width, height); gl.useProgram(this.trace.p); gl.uniform2f(this.trace.u.uPixel,1/width,1/height); gl.bindVertexArray(track.vao);
    for (const l of track.wet) s.elements(l, seen);
    this.columns.draw(s,cars,cam,this.cars.moulds);
  }
  // the mirror images for the last pass, which the spray covers too (air.js)
  show() { const { gl } = this.s; gl.activeTexture(gl.TEXTURE0 + 28); gl.bindTexture(gl.TEXTURE_2D, this.image); gl.activeTexture(gl.TEXTURE0); }
  idle() { const { gl } = this.s; if (this.image) { gl.deleteTexture(this.image); gl.deleteTexture(this.smear); this.image = this.smear = null; } this.a = this.b = 0; this.cars.idle(); this.wakes.idle(); }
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
    this.data = new Float32Array(COUNT*5); this.vao = gl.createVertexArray(); this.buffer = gl.createBuffer();
    gl.bindVertexArray(this.vao); gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    gl.bufferData(gl.ARRAY_BUFFER, this.data.byteLength, gl.DYNAMIC_DRAW);
    for (let i = 0; i < 2; i++) { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, i ? 1 : 4, gl.FLOAT, false, 20, i*16); gl.vertexAttribDivisor(i, 1); }
    gl.bindVertexArray(null);
  }
  idle() { if (this.map) { this.s.gl.deleteTexture(this.map); this.map = null; } this.n = this.next = 0; this.last = []; this.wheels = null; }
  draw(s) {
    this.s = s;
    const { gl, time, marks: { wheels }, eye } = s, data = this.data;
    this.map ??= s.make(gl.TEXTURE_2D, gl.RG8, 512, 512);
    if (this.wheels !== wheels || time < this.time || time - this.time > 0.5) { this.wheels = wheels; this.n = this.next = 0; this.last = []; }
    this.time = time;
    const start = this.next; let added = 0;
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
      this.next = (this.next+1) & (COUNT-1); if (this.n < COUNT) this.n++; added++;
    }
    s.target(this.map); gl.clearColor(0,0,0,0); gl.clear(gl.COLOR_BUFFER_BIT);
    if (!this.n) return;
    gl.bindVertexArray(this.vao);
    if (added) {
      gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
      if (added >= COUNT) gl.bufferSubData(gl.ARRAY_BUFFER, 0, data, 0, COUNT * 5);
      else if (start + added <= COUNT) gl.bufferSubData(gl.ARRAY_BUFFER, start * 20, data, start * 5, added * 5);
      else {
        const first = COUNT - start;
        gl.bufferSubData(gl.ARRAY_BUFFER, start * 20, data, start * 5, first * 5);
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, data, 0, (added - first) * 5);
      }
    }
    gl.viewport(0,0,512,512); gl.useProgram(this.p.p); gl.enable(gl.BLEND); gl.blendEquation(gl.MAX);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP,0,4,this.n);
    gl.blendEquation(gl.FUNC_ADD); gl.disable(gl.BLEND); gl.bindVertexArray(null);
  }
}
