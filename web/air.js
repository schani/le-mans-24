// Water carried by the air. Only a wet race needs these programs, or the extra target.
import { HEAD, FRAME, COMMON, SCREEN, SHADOW } from './glsl.js';
import { TONE, FINAL_FS, SKY_FS, BACK_VS, BACK_FS, ENV_FS, MIRROR_SKY_FS } from './shaders.js';
import { VOLUME } from './surround.js';
import { depth } from './weather.js';
import { curve } from './wear.js';
const F = HEAD + FRAME + COMMON, QUAD = 'vec2 corner() { return vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.0 - 1.0; }\n';
// The light of a cloud of drops at p: the sky, the sun behind it, the lamps
// beside the track, and what
// the headlamps lose on their way into it and back. The sum is compressed,
// not each overlapping lamp.
const LIT = VOLUME + `
vec3 lit(vec3 p) {
  float lp = length(p);
  vec3 scatter = vec3(0);
  for (int i = 0; i < int(uLamps.x); i++) {
    vec4 l = uLamp[i*3]; vec3 d = p - l.xyz; float m = dot(d,d);
    float proj = dot(d, uLamp[i*3+1].xyz);
    if (proj <= 0.0 || proj*proj <= 0.877*(0.01 + m)) continue;
    float beam = smoothstep(0.937, 0.997, proj * inversesqrt(0.01 + m));
    scatter += uLamp[i*3+2].rgb*(0.008*beam*uMisc.x*exp(-0.040*(sqrt(m)+lp))/(14.0+m));
  }
  vec3 c = (uSky.rgb * (0.56 + 1.35*uHaze.w) + uSunCol.rgb * (0.055 + 0.17 * pow(max(0.0, dot(p / max(lp, 1e-4), uSun.xyz)), 6.0))) * uMisc.x + scatter/(1.0+2.5*lum(scatter));
  if (uHaze.w > 0.0) c += textureLod(uLampMap, cell(p), 0.0).rgb * (uMisc.x * uHaze.w * 0.8);
  return c;
}`;
const SPRAY = F + SHADOW + QUAD + LIT + `
layout(location=0) in vec4 aAt; layout(location=1) in vec4 aSize; layout(location=2) in vec4 aFlow;
out vec2 v; flat out vec4 mist, detail;
void main() {
  vec3 p = aAt.xyz - uEye.xyz, e = mat3(uView) * p; v = corner();
  if (e.z <= 0.65) { gl_Position = vec4(2,2,2,1); return; }
  vec2 r = v * aSize.xy;
  r.y += r.x*aFlow.w;
  r.x *= 1.0+abs(aFlow.z);
  gl_Position = vec4((e.xy + r) * uProj.xy, 0.0, e.z);
  if (gl_VertexID < 2) return;
  vec3 c = lit(p);
  float nearPath = 1.0-smoothstep(34.0,68.0,e.z);
  float opacity = aSize.z*(1.0-0.2*nearPath*uHaze.w);
  if (aSize.w < 0.0) {
    opacity *= sunlight(p,vec3(0,1,0))*smoothstep(0.0,0.045,uSun.y)*(1.0-uSun.w);
    c += uSunCol.rgb*uMisc.x*0.23;
  } else c += vec3(1.0,0.019,0.004) * aSize.w * (0.19 + 0.84 * uHaze.w);
  mist = vec4(squeeze(c), opacity * smoothstep(0.65, 2.7, e.z));
  detail = vec4(aFlow.xy, e.z, 1.0 / aAt.w);
}`;
// What a tyre throws up: water that leaves the road with the tyre, rises and
// spreads against the way the car goes. Streaks where it starts, torn into
// lumps and mist further out. Drawn as a round body along the way of the throw
// (seen from the end it is a blob), so that there is no edge to be seen, and
// bent and torn by noise on the scale of metres.
const JET = F + LIT + QUAD + `
layout(location=0) in vec4 aFoot; layout(location=1) in vec4 aThrow; layout(location=2) in vec4 aTorn;
out vec3 at; flat out vec4 mist, torn, form;
void main() {
  vec3 A = aFoot.xyz - uEye.xyz, D = aThrow.xyz, a = mat3(uView)*A, b = mat3(uView)*(A + D);
  if (max(a.z, b.z) <= 0.5) { gl_Position = vec4(2,2,2,1); return; }
  if (b.z < 0.5) b = mix(a, b, (a.z-0.5)/(a.z-b.z)); else if (a.z < 0.5) a = mix(b, a, (b.z-0.5)/(b.z-a.z));
  vec2 u = b.xy/b.z - a.xy/a.z, k = corner(); float l = length(u), z = 0.5*(a.z+b.z), L = l*z; u = l > 1e-4 ? u/l : vec2(0,1);
  vec2 n = vec2(-u.y, u.x); float r0 = aFoot.w*1.25, r1 = aFoot.w*(1.0+aTorn.z)*1.45, bend = dot(n, mat3(uView)[1].xy)*D.y, wide = r1 + 0.25*abs(bend);
  vec3 e = k.y < 0.0 ? a : b; e.xy += n*k.x*wide + u*(k.y < 0.0 ? -r0 : r1);
  at = vec3(k.x*wide, k.y < 0.0 ? -r0 : L+r1, e.z); gl_Position = vec4(e.xy * uProj.xy, 0.0, e.z);
  if (gl_VertexID < 2) return;
  vec3 m = A + D * vec3(0.4,0.6,0.4);
  mist = vec4(squeeze(lit(m)*1.5), aThrow.w * smoothstep(0.5, 2.2, z)); torn = vec4(aTorn.x, aTorn.x*7.31 + aTorn.w*9.0, aTorn.y, 0.0); form = vec4(L, r0, r1, bend);
}`;
const SHEET = F + `
in vec3 at; flat in vec4 mist, torn, form; out vec4 o; uniform sampler2D uNear, uNoise; uniform vec2 uPixel;
void main() {
  float z = uProj.z / max(1e-7, NEAR(texture(uNear, gl_FragCoord.xy * uPixel)).r), s = clamp(at.y, 0.0, form.x), c = s/max(form.x, 1e-3);
  float t = clamp((at.y+form.y)/(form.x+form.y+form.z), 0.0, 1.0), r = mix(form.y, form.z, t*(1.7-0.7*t));
  vec2 m = vec2(at.x, at.y + torn.z), f = vec2(at.x, at.y + torn.z*0.25); // (the frequencies: whole numbers of turns in the way after which torn.z starts again)
  vec2 w = vec2(texture(uNoise, f*0.126 + torn.xy).r, texture(uNoise, f.yx*0.225 + torn.yx).r) - 0.5;
  vec2 q = vec2(at.x - form.w*c*(1.0-c), at.y-s) + w*r*(0.35 + 1.5*t);
  float d = length(q)/r, streak = texture(uNoise, vec2(m.x*0.5 + w.x*0.3, m.y*0.0675) + torn.yx).r;
  float lump = texture(uNoise, f*0.315 + w*0.3 + torn.xy).r, fine = texture(uNoise, f*0.945 + w.yx*0.4 + torn.yx).r;
  float n = 0.66*mix(streak, lump, smoothstep(0.05,0.55,t)) + 0.34*fine;
  float a = smoothstep(0.30, 0.95, n + 0.46*(1.0-d*d) - 0.16*t) * smoothstep(1.0,0.35,d) * pow(1.0-t, 0.8) * smoothstep(-0.15,0.6,z-at.z);
  o = vec4(mist.rgb * (0.84 + 0.36*fine), min(0.93, mist.a * a));
}`;
const CLOUD = F + `
in vec2 v; flat in vec4 mist, detail; out vec4 o; uniform sampler2D uNear, uNoise; uniform vec2 uPixel;
void main() {
  float z = uProj.z / max(1e-7, NEAR(texture(uNear, gl_FragCoord.xy * uPixel)).r);
  float soft = smoothstep(-0.28,0.55,(z-detail.z)*detail.w);
  float n = texture(uNoise,v*0.26+detail.xy).r;
  float eddy = texture(uNoise,v*0.72-detail.yx*0.64).r;
  float density = 0.68*n+0.32*eddy;
  float a = clamp(0.85-dot(v,v)+(density-0.5)*0.79,0.0,1.0)*smoothstep(1.0,0.70,length(v)); // (round: no mist at the edge of the square)
  o = vec4(mist.rgb*(0.88+0.36*density+0.08*a), min(0.94,mist.a*a*soft*(0.16+1.5*density)));
}`;
// Leave some contrast on the near road even inside several overlapping wakes.
const THROUGH = `uniform sampler2D uSpray;
vec4 veil(vec2 u) {
  vec4 s = texture(uSpray,u);
  return s * (1.0 - s.a*s.a*(0.095 + 0.17*uHaze.w + 0.14*(1.0-smoothstep(0.16,0.55,u.y))));
}
`;
// Depth-aware upsample of the 1/6-scale spray target against uNear so near car
// silhouettes stay crisp without stair steps or a missing-spray dark fringe.
const UPSAMPLE = `uniform sampler2D uNear;
float depthGap(float a, float b) { return abs(a - b) / max(max(a, b), 0.001); }
vec4 veilSharp(vec2 u) {
  vec2 n = vec2(textureSize(uSpray, 0)), invN = 1.0 / n, q = u * n - 0.5, f = fract(q);
  vec2 fc = floor(q), b = (fc + 0.5) * invN;
  float r0 = NEAR(textureLod(uNear, u, 0.0)).r;
  float r00 = NEAR(textureLod(uNear, b, 0.0)).r;
  float r10 = NEAR(textureLod(uNear, b + vec2(invN.x, 0.0), 0.0)).r;
  float r01 = NEAR(textureLod(uNear, b + vec2(0.0, invN.y), 0.0)).r;
  float r11 = NEAR(textureLod(uNear, b + invN, 0.0)).r;
  vec4 d = vec4(depthGap(r00, r0), depthGap(r10, r0), depthGap(r01, r0), depthGap(r11, r0));
  vec4 s;
  if (max(max(d.x, d.y), max(d.z, d.w)) < 0.20) {
    s = texture(uSpray, u);
  } else {
    ivec2 c = ivec2(fc), nm = ivec2(n) - 1;
    ivec2 c00 = clamp(c, ivec2(0), nm), c10 = clamp(c + ivec2(1, 0), ivec2(0), nm);
    ivec2 c01 = clamp(c + ivec2(0, 1), ivec2(0), nm), c11 = clamp(c + ivec2(1, 1), ivec2(0), nm);
    vec4 kb = vec4((1.0 - f.x) * (1.0 - f.y), f.x * (1.0 - f.y), (1.0 - f.x) * f.y, f.x * f.y) + 0.001;
    vec4 w = kb * smoothstep(0.35, 0.12, d);
    float ws = w.x + w.y + w.z + w.w;
    if (ws > 0.001) {
      s = (texelFetch(uSpray, c00, 0) * w.x + texelFetch(uSpray, c10, 0) * w.y
         + texelFetch(uSpray, c01, 0) * w.z + texelFetch(uSpray, c11, 0) * w.w) / ws;
    } else {
      ivec2 p0 = clamp(c + ivec2(-1, f.y > 0.5 ? 1 : 0), ivec2(0), nm);
      ivec2 p1 = clamp(c + ivec2(2,  f.y > 0.5 ? 1 : 0), ivec2(0), nm);
      ivec2 p2 = clamp(c + ivec2(f.x > 0.5 ? 1 : 0, -1), ivec2(0), nm);
      ivec2 p3 = clamp(c + ivec2(f.x > 0.5 ? 1 : 0,  2), ivec2(0), nm);
      vec4 d2 = vec4(
        depthGap(NEAR(textureLod(uNear, (vec2(p0) + 0.5) * invN, 0.0)).r, r0),
        depthGap(NEAR(textureLod(uNear, (vec2(p1) + 0.5) * invN, 0.0)).r, r0),
        depthGap(NEAR(textureLod(uNear, (vec2(p2) + 0.5) * invN, 0.0)).r, r0),
        depthGap(NEAR(textureLod(uNear, (vec2(p3) + 0.5) * invN, 0.0)).r, r0));
      vec4 w2 = smoothstep(0.35, 0.12, d2);
      float ws2 = w2.x + w2.y + w2.z + w2.w;
      if (ws2 > 0.001) {
        s = (texelFetch(uSpray, p0, 0) * w2.x + texelFetch(uSpray, p1, 0) * w2.y
           + texelFetch(uSpray, p2, 0) * w2.z + texelFetch(uSpray, p3, 0) * w2.w) / ws2;
      } else {
        float md = min(min(d.x, d.y), min(d.z, d.w));
        ivec2 bp = d.x == md ? c00 : d.y == md ? c10 : d.z == md ? c01 : c11;
        s = texelFetch(uSpray, bp, 0);
      }
    }
  }
  return s * (1.0 - s.a*s.a*(0.095 + 0.17*uHaze.w + 0.14*(1.0-smoothstep(0.16,0.55,u.y))));
}
`;
const FINAL = FINAL_FS.replace('uniform sampler2D uPicture', THROUGH+UPSAMPLE+'uniform sampler2D uWater, uPicture').replace('vec3 c = unsqueeze(enlarged(uv));', 'vec4 s = veilSharp(uv); vec3 c = unsqueeze(enlarged(uv) * (1.0 - s.a) + s.rgb) + texture(uWater, uv).rgb * (1.0 - s.a);')
  .replace('c = agx(c * 1.7)', 'c = agx(c * (1.7 - uWeather.y * 0.69)); c *= 1.0 - 0.12*uWeather.y*(1.0-c)');
const sat = x => Math.max(0, Math.min(1, x));
const JET_OUT = [0.1, 0.55, -0.16], JET_UP = [1.15, 0.6, 0.85], JET_L = [1, 0.72, 0.86], JET_A = [1.1, 0.9, 0.75];
const POW168 = Float64Array.from({ length: 8 }, (_, m) => 0.21 * 1.68 ** m);
const POW161 = Float64Array.from({ length: 9 }, (_, m) => 0.34 * 1.61 ** m);
const FLASH_COL = [0.21, 0.28, 0.44], PATH_CAP = 256;
// A periodic field of turbulence. Mips keep even the smallest wisps still.
function turbulence(s) {
  const { gl } = s, T = gl.TEXTURE_2D, n = 256, f = new Float32Array(n*n); let seed = 187;
  for (let m = 8; m <= n; m *= 2) {
    const g = Float32Array.from({ length: m*m }, () => ((seed = Math.imul(seed, 1664525) + 1013904223 | 0) / 4294967296));
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const a = x*m/n, b = y*m/n, i = a|0, j = b|0, k = (i+1)%m, l = (j+1)%m;
      let u = a-i, v = b-j; u *= u*(3-2*u); v *= v*(3-2*v);
      f[y*n+x] += ((g[j*m+i]*(1-u)+g[j*m+k]*u)*(1-v)+(g[l*m+i]*(1-u)+g[l*m+k]*u)*v) * (8/m)**0.68;
    }
  }
  const t = s.make(T, gl.R8, n, n, { levels: 9 });
  gl.texSubImage2D(T, 0, 0, 0, n, n, gl.RED, gl.UNSIGNED_BYTE, Uint8Array.from(f, x => sat(0.5 + x * 0.69)*255));
  for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(T, k, gl.REPEAT);
  gl.texParameteri(T, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_NEAREST);
  gl.generateMipmap(T); return t;
}
export class Air {
  constructor(s, defer = false) {
    this.s = s; const { gl } = s;
    this.dry = { final: s.p.final }; this.wet = { final: s.program(SCREEN, FINAL, { uSpray: 0, uWater: 28 }) };
    const units = { uFront: 15 };
    for (const [name,vs,fs] of [['sky',SCREEN,VEIL], ['back',BACK_VS,STORM], ['env',SCREEN,cloudy(ENV_FS)], ['mirrorSky',SCREEN,cloudy(MIRROR_SKY_FS)]]) {
      this.dry[name] = s.p[name]; this.wet[name] = s.program(vs,fs,units);
    }
    if (s.crowd) this.crowd = [s.crowd.p, s.crowd.wet()];
    this.arc = s.program(FORK, ARC); this.fall = s.program(FALL,WATER); this.lens = s.program(GLASS,LENS,{uSpray:0});
    this.spray = s.program(SPRAY, CLOUD, { uNoise: 28 }); this.noise = turbulence(s); this.sheet = s.program(JET, SHEET, { uNoise: 28 }); this.jets = new Float32Array(600 * 12); this.jetsOut = new Float32Array(600 * 12);
    this.data = new Float32Array(4096 * 12); this.out = new Float32Array(4096 * 12);
    [this.vao, this.buffer, this.fans, this.thrown] = [0, 1].flatMap(() => {
      const v = gl.createVertexArray(), b = gl.createBuffer(); gl.bindVertexArray(v); gl.bindBuffer(gl.ARRAY_BUFFER, b);
      for (let i = 0; i < 3; i++) { gl.vertexAttribPointer(i, 4, gl.FLOAT, false, 48, i*16); gl.vertexAttribDivisor(i, 1); gl.enableVertexAttribArray(i); }
      return [v,b];
    });
    gl.bindVertexArray(null);
    // Forecast changes after Scene.prepare(). In particular the sky has no
    // per-draw uniforms until the first strike, but needs its samplers now.
    if (!defer) s.finishPrograms();
  }
  start(wet) { if (!wet) { if (!this.dry.final) { const d = this.s.dryPrograms(); for (const k of ['final', 'sky', 'back', 'env', 'mirrorSky']) this.dry[k] = d[k]; } if (this.crowd && !this.crowd[0]) this.crowd[0] = this.s.crowd.dry(); } if (this.crowd) this.s.crowd.p=this.crowd[+wet]; Object.assign(this.s.p, wet ? this.wet : this.dry); this.s.skyAt = null; this.track = this.line = this.nearest = null; this.trails = []; this.time = null; this.travel=[0,0,0]; this.motion=[0,0,0]; this.age=this.wall=0; }
  idle() { if (this.map) { this.s.gl.deleteTexture(this.map); this.map = null; } this.w = this.h = 0; this.trails = []; this.line = this.track = this.nearest = null; this._W = this._U = null; }
  light(light) {
    const s = this.s, { gl, wx:w } = s, b = w.strike;
    s.bind('uPicture',gl.TEXTURE_2D,this.noise);
    const cover = sat((w.cloud-0.48)/0.5), sun = 1-0.982*cover*cover*(3-2*cover);
    if (this.cover == null || Math.abs(this.cover-cover)>0.025) { this.cover=cover; s.skyAt=null; }
    // Fold rapid returns down one channel into one pulse with a long decay.
    w.flash = b ? Math.min(1,b.strokes[0][1]*1500/(b.far+300))*Math.exp(-(w.clock-b.t)/0.16) : 0;
    for (let i=0;i<3;i++) light[i] = light[i]*sun + w.flash*FLASH_COL[i]*(0.25+light[i]);
    if (w.flash > 0.001) {
      gl.useProgram(this.wet.back.p); const l = Math.hypot(b.far,730);
      gl.uniform3f(this.wet.back.u.uBolt,Math.cos(b.turn)*b.far/l,730/l,Math.sin(b.turn)*b.far/l);
    } else w.flash=0;
  }
  bolt() {
    const {gl,wx}=this.s;
    if (wx.strike.seed < 0.36) return; // hidden inside the cloud
    if (this.last !== wx.strike) {
      this.last=wx.strike; const f=lightning(this.last); this.segments=f.length/8;
      this.fork ??= gl.createVertexArray(); gl.bindVertexArray(this.fork); this.channel ??= gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER,this.channel);
      gl.bufferData(gl.ARRAY_BUFFER,f,gl.DYNAMIC_DRAW);
      for (let i=0;i<2;i++) { gl.vertexAttribPointer(i,4,gl.FLOAT,false,32,i*16); gl.vertexAttribDivisor(i,1); gl.enableVertexAttribArray(i); }
    }
    gl.useProgram(this.arc.p); gl.bindVertexArray(this.fork); gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP,0,4,this.segments); gl.disable(gl.BLEND); gl.bindVertexArray(this.s.none);
  }
  // The nearest point on the driven line. Search locally after the first sight of a car.
  lane(c, x, z) {
    const L = this.line; if (!L) return 0;
    const { P, way } = L, n = P.length, b = c.index ?? 0, r = c.index == null ? n : 9;
    let best = Infinity, k = b;
    for (let i = r === n ? 0 : -r; i < r; i++) { const j = (b+i+n)%n, p = P[j], d = (p[0]-x)**2+(p[2]-z)**2; if (d < best) { best = d; k = j; } }
    c.index = best < 400 ? k : null; const p = P[k], v = way[k]; return (z-p[2])*v[0]-(x-p[0])*v[1];
  }
  puff(x,y,z,w,h,a,red,seed,age,stretch=0,tilt=0) {
    const i = this.n, f = this.data; if (i >= f.length || a < 0.003) return;
    f[i] = x; f[i+1] = y; f[i+2] = z; f[i+3] = 1.6*w; f[i+4] = w; f[i+5] = h; f[i+6] = a; f[i+7] = red;
    f[i+8] = seed+age*0.07; f[i+9] = seed*1.53-age*0.14; f[i+10]=stretch; f[i+11]=tilt; this.n += 12;
  }
  jet(x,y,z,w,dx,dy,dz,a,seed,gone,spread,grain) {
    const i = this.k, f = this.jets; if (i >= f.length || a < 0.01) return;
    f[i] = x; f[i+1] = y; f[i+2] = z; f[i+3] = w; f[i+4] = dx; f[i+5] = dy; f[i+6] = dz; f[i+7] = a;
    f[i+8] = seed; f[i+9] = gone; f[i+10] = spread; f[i+11] = grain; this.k += 12;
  }
  // Wisps follow the sunny patches on the driven strip, even in a still
  // with no wheel records. Keep their centres fixed as the camera turns.
  steam(cam, wx, t) {
    const strength = wx.film*sat(1-wx.rain*4)*sat((0.86-wx.cloud)*3);
    if (!this.line || strength < 0.025) return;
    const {P,way} = this.line, [x,,z]=cam.eye, c=this.nearest ??= {};
    this.lane(c,x,z); if (c.index==null) return;
    for (let k=-34;k<=34;k++) {
      const j=(c.index+k+P.length)%P.length, p=P[j], dir=way[j], d=Math.hypot(p[0]-x,p[2]-z);
      if (d>115 || (p[0]-x)*cam.ahead[0]+(p[2]-z)*cam.ahead[2]<0) continue;
      const age=(t*0.26+j*0.618)%1, side=3.2*Math.sin(73*j), h=age*age;
      this.puff(p[0]-dir[1]*side+h*wx.wind[0],p[1]+0.08+h*0.95,p[2]+dir[0]*side+h*wx.wind[1],
        2.3+age,0.44+age*0.85,0.31*strength*Math.sin(age*Math.PI)*sat((115-d)/36)*sat((d-6)/14),-1,j%23,age);
    }
  }
  wakes(W, cam, player) {
    const s = this.s, t = s.time, dt = t-this.time, wx = s.wx, ex = cam.eye[0], ez = cam.eye[2], wx0 = wx.wind[0], wz = wx.wind[1];
    if (this.track !== s.track || dt < 0 || dt > 0.35) { this.nearest=null; this.trails = []; this.track = s.track; this.line = s.track.lineAir && curve(s.track.lineAir); }
    const step = Math.max(0,Math.min(0.1,dt)), mv = s.lastEye?.v, mk = s.leapt ? 1 : 1 - Math.exp(-step*23);
    const tr = this.travel, mo = this.motion;
    tr[0] = (tr[0] + step * wx0) % 52; tr[1] = (tr[1] - step * 9.3) % 28; tr[2] = (tr[2] + step * wz) % 52;
    mo[0] += ((mv ? mv[0] : 0) - mo[0]) * mk; mo[1] += ((mv ? mv[1] : 0) - mo[1]) * mk; mo[2] += ((mv ? mv[2] : 0) - mo[2]) * mk;
    this.dt=step; this.time = t; this.n = this.k = this.hit = 0; this.steam(cam,wx,t); if (!W) return;
    const U = this._W === W ? this._U : (this._W = W, this._U = new Uint32Array(W.buffer,W.byteOffset,W.length));
    const ah0 = cam.ahead[0], ah2 = cam.ahead[2], rt0 = cam.right[0], rt2 = cam.right[2], pl0 = player[0], pl2 = player[2], inside = cam.inside;
    const damp = dt > 0 ? 1 - Math.exp(-dt * 12) : 0;
    for (let j = 0, q = 4; j < U[0] && q+24 <= W.length; j++, q+=24) {
      const ax = W[q+18], ay = W[q+20], az = -W[q+19], x = (W[q]+W[q+4]+W[q+8]+W[q+12])*0.25, y = (W[q+2]+W[q+6]+W[q+10]+W[q+14])*0.25, z = -(W[q+1]+W[q+5]+W[q+9]+W[q+13])*0.25;
      let c = this.trails[j]; if (!c) c = this.trails[j] = { x,y,z, v:0, gone:0, P: new Float64Array(PATH_CAP * 6), head:0, len:0, index:null };
      const d = Math.hypot(x-c.x,y-c.y,z-c.z);
      c.x=x; c.y=y; c.z=z; c.gone = (c.gone+d)%(20/0.045);
      if (d > 130*dt+2) { c.len=0; c.head=0; c.v=0; c.index=null; continue; }
      if (dt > 0) c.v += (Math.min(105,d/dt)-c.v) * damp;
      const far = Math.hypot(x-ex,z-ez), speed = 1-Math.exp(-Math.max(0,c.v-3)/19), own = Math.hypot(x-pl0,z-pl2) < 2.4;
      const chase = own && !inside ? sat((ax*ah0+az*ah2)*2) : 0;
      const sideView = -(ax*rt0+az*rt2);
      let water = 0;
      if (far < 260 && speed > 0) {
        const farS = sat((260-far)/70), far150 = sat((150-far)/50), far110 = sat((110-far)/40);
        const L = (1.1+4.6*speed)*(1-chase*0.42), Hbase = 0.16+1.5*speed*speed, spread = 1.1+speed*1.6, ch25 = 1-chase*0.25, ch51 = 1-chase*0.51;
        for (let k=0;k<4;k++) {
          const l=q+4*k, g=U[l+3]>>>28; if (!g) continue;
          const X=W[l], Y=W[l+2], Z=-W[l+1], width=W[q+16+(k>>1)], side=Math.sign((Z-z)*ax-(X-x)*az), rear=(X-x)*ax+(Z-z)*az < 0;
          const wet = depth(wx,X,Z,this.lane(c,X,Z)), a = speed * Math.min(1.4, Math.sqrt(wet)) * Math.min(1.4,width/0.32) * (g<=2 ? 1 : 0.25) * farS;
          water += a*0.25;
          if (far > 150) continue;
          // Two sheets from a tyre that runs in the wake of another, three
          // from one that cuts the water: back and up, and out to the sides.
          const H = Hbase*(rear?1:0.55), near = a*far150*(rear?1:0.7)*ch25, sideOut = side*(rear?1:1.5)*L*0.5;
          const jx = X-ax*0.24, jy = Y+0.03, jz = Z-az*0.24, hw = width*0.5, seedBase = j*0.37+k*0.23;
          for (let m=0;m<3;m++) {
            const out = sideOut*JET_OUT[m], up = H*JET_UP[m], lm = L*JET_L[m];
            this.jet(jx,jy,jz,hw,-ax*lm-az*out,up-ay*lm,-az*lm+ax*out,near*JET_A[m],(seedBase+m*0.41)%1,c.gone,spread,0.16+0.05*m);
          }
          if (far > 110) continue;
          const fanBase = a*(rear?0.74:0.26)*far110*ch51, outK = side*(rear ? 0.21 : 0.32), cnt = rear?8:5, psBase = j*2+k*0.37;
          for (let m=0;m<cnt;m++) {
            const b = POW168[m], r = width*0.66+b*0.24, out = outK*b;
            this.puff(X-ax*b-az*out,Y-ay*b+0.04+b*0.112,Z-az*b+ax*out,r,r*0.69,fanBase*(1-b*0.085),
              rear ? sat(1-Math.abs(b-1.15)*1.65)*0.81 : 0,psBase+m*0.13,t*2,sideView*1.33,sideView*0.24);
          }
        }
      }
      const bx=x-ax*2.25, by=y-ay*2.25, bz=z-az*2.25, P = c.P;
      if (water > 0) {
        // The centre stream lifts off behind the wing. Bend it into the
        // crosswind only as it loses speed, before the detached wake takes over.
        const ch97 = 1-chase*0.97;
        for (let m=0;m<9;m++) {
          const b=POW161[m], u=b/(4+b), lift=speed*u, drift=b*b*0.00067;
          const a=Math.min(1.15,water*(1.05-0.42*u))*ch97;
          this.puff(bx-ax*b+wx0*drift,by-ay*b+0.31+2.48*lift,bz-az*b+wz*drift,
            0.87+b*0.146,0.45+lift*1.14+b*0.058,a,0.22/(1+b*b),j+m*0.27,t*1.6,sideView*1.31,sideView*(0.46-0.48*u));
        }
        let add = c.len === 0;
        if (!add) { const li = ((c.head + c.len - 1) & (PATH_CAP - 1)) * 6; add = Math.hypot(bx - P[li], bz - P[li + 2]) > 2.2; }
        if (add) {
          if (c.len === PATH_CAP) { c.head = (c.head + 1) & (PATH_CAP - 1); c.len--; }
          const wi = ((c.head + c.len) & (PATH_CAP - 1)) * 6;
          P[wi] = bx; P[wi+1] = by; P[wi+2] = bz; P[wi+3] = t; P[wi+4] = water; P[wi+5] = speed;
          c.len++;
        }
      }
      while (c.len && t - P[c.head * 6 + 3] > 2.6) { c.head = (c.head + 1) & (PATH_CAP - 1); c.len--; }
      const ch985 = 1 - chase * 0.985;
      for (let pi = 0; pi < c.len; pi++) {
        const oi = ((c.head + pi) & (PATH_CAP - 1)) * 6, pt = P[oi+3];
        const age=t-pt, drift=age*age/(age+0.85), X=P[oi]+wx0*drift*0.6, Z=P[oi+2]+wz*drift*0.6, r=1.95+age*1.58;
        const a=P[oi+4]*sat((age-0.08)*4)*(1-age/2.6)**2, dist=Math.hypot(X-ex,Z-ez);
        if (!own) this.hit=Math.max(this.hit,a*sat(1-dist/r));
        if (dist>210 || (X-ex)*ah0+(Z-ez)*ah2<-r) continue;
        this.puff(X,P[oi+1]+0.75+P[oi+5]*(0.5+age*0.65),Z,r,r*0.63,a*0.36*sat((210-dist)/60)*ch985,0,j+pt%17,age);
      }
    }
  }
  drops() {
    const {gl,wx}=this.s, p=this.fall;
    if (wx.rain>0.001) {
      gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA); gl.useProgram(p.p);
      gl.uniform3fv(p.u.uMove,this.motion); gl.uniform3fv(p.u.uTravel,this.travel);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP,0,4,12200); gl.disable(gl.BLEND);
    }
    const mo = this.motion, speed=sat(Math.hypot(mo[0],mo[1],mo[2])/75);
    this.wall += (this.hit-this.wall)*(1-Math.exp(-this.dt*(this.hit>this.wall?16:2.7)));
    this.age += this.dt*(0.27+speed*0.55);
    const load=sat(wx.rain+this.wall);
    if (load<0.002) return;
    const l=this.lens; gl.useProgram(l.p); gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA);
    gl.uniform4f(l.u.uGlass,this.age,load,speed,this.wall);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP,0,4,360); gl.disable(gl.BLEND);
  }
  draw(pic,cam,player) {
    const s=this.s, { gl }=s, T=gl.TEXTURE_2D, w=Math.max(4,Math.ceil(s.w/6)), h=Math.max(4,Math.ceil(s.h/6));
    this.wakes(pic.wheels,cam,player ?? cam.eye);
    if (!this.map || w!==this.w || h!==this.h) { if (this.map) gl.deleteTexture(this.map); this.map=s.make(T,gl.RGBA8,w,h); this.w=w; this.h=h; }
    let fn=0, jn=0;
    const M=cam.M, ex=cam.eye[0], ey=cam.eye[1], ez=cam.eye[2], px=cam.px/s.aspect, py=cam.py;
    const m0=M[0],m1=M[1],m2=M[2],m3=M[3],m4=M[4],m5=M[5],m6=M[6],m7=M[7],m8=M[8];
    if (this.n) {
      const f=this.data, O=this.out;
      for (let i=0, n=this.n; i<n; i+=12) {
        const dx=f[i]-ex, dy=f[i+1]-ey, dz=f[i+2]-ez, vz=m2*dx+m5*dy+m8*dz;
        if (vz<=0.65) continue;
        const vx=m0*dx+m3*dy+m6*dz, vy=m1*dx+m4*dy+m7*dz, iz=1/vz;
        const sw=f[i+4], sh=f[i+5], rx=sw*(1+Math.abs(f[i+10]))*px*iz, ry=(sh+sw*Math.abs(f[i+11]))*py*iz;
        if (Math.abs(vx*px*iz)-rx>1 || Math.abs(vy*py*iz)-ry>1) continue;
        for (let q=0;q<12;q++) O[fn+q]=f[i+q];
        fn+=12;
      }
    }
    if (this.k) {
      const f=this.jets, J=this.jetsOut;
      for (let i=0, n=this.k; i<n; i+=12) {
        const dx0=f[i]-ex, dy0=f[i+1]-ey, dz0=f[i+2]-ez;
        const dx1=dx0+f[i+4], dy1=dy0+f[i+5], dz1=dz0+f[i+6];
        const z0=m2*dx0+m5*dy0+m8*dz0, z1=m2*dx1+m5*dy1+m8*dz1;
        if (z0<=0.5 && z1<=0.5) continue;
        const rad=f[i+3]*(1+f[i+10])*1.45+0.25*Math.abs(f[i+5]);
        if (z0>0.5 && z1>0.5) {
          const x0=(m0*dx0+m3*dy0+m6*dz0)*px, y0=(m1*dx0+m4*dy0+m7*dz0)*py;
          const x1=(m0*dx1+m3*dy1+m6*dz1)*px, y1=(m1*dx1+m4*dy1+m7*dz1)*py;
          const rx0=rad*px+z0, rx1=rad*px+z1, ry0=rad*py+z0, ry1=rad*py+z1;
          if ((x0<-rx0 && x1<-rx1) || (x0>rx0 && x1>rx1) || (y0<-ry0 && y1<-ry1) || (y0>ry0 && y1>ry1)) continue;
        }
        for (let q=0;q<12;q++) J[jn+q]=f[i+q];
        jn+=12;
      }
    }
    s.plain(); s.target(this.map); gl.viewport(0,0,w,h); gl.clearColor(0,0,0,0); gl.clear(gl.COLOR_BUFFER_BIT);
    if (fn || jn) {
      gl.activeTexture(gl.TEXTURE0+28); gl.bindTexture(T,this.noise); gl.activeTexture(gl.TEXTURE0);
      gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA,gl.ONE,gl.ONE_MINUS_SRC_ALPHA);
      if (fn) {
        gl.useProgram(this.spray.p); gl.uniform2f(this.spray.u.uPixel,1/w,1/h); gl.bindVertexArray(this.vao); gl.bindBuffer(gl.ARRAY_BUFFER,this.buffer);
        gl.bufferData(gl.ARRAY_BUFFER,this.out,gl.STREAM_DRAW,0,fn); gl.drawArraysInstanced(gl.TRIANGLE_STRIP,0,4,fn/12);
      }
      if (jn) {
        gl.useProgram(this.sheet.p); gl.uniform2f(this.sheet.u.uPixel,1/w,1/h); gl.bindVertexArray(this.fans); gl.bindBuffer(gl.ARRAY_BUFFER,this.thrown);
        gl.bufferData(gl.ARRAY_BUFFER,this.jetsOut,gl.STREAM_DRAW,0,jn); gl.drawArraysInstanced(gl.TRIANGLE_STRIP,0,4,jn/12);
      }
      gl.disable(gl.BLEND); gl.bindVertexArray(s.none);
    }
    gl.bindTexture(T,this.map);
  }
}

// A lower layer, separate from the rolling towers in clouds.js. The rounded
// horizon bounds the footprint of the noise even when looking straight along it.
const FRONT = `
uniform sampler2D uFront;
vec3 overcast(vec3 d, vec3 c) {
  float cover = uWeather.x, dark = uWeather.y, h = max(0.0,d.y), sun = dot(d,uSun.xyz);
  vec2 p = d.xz * (0.131 / (0.16+h)) - uWind.xy * 0.00012 * min(20.0,uWind.z);
  p -= vec2(0.0011,0.00037)*uWind.z;
  float n = textureLod(uFront,p,0.0).r, f = textureLod(uFront,p*2.65+uWind.z*0.00058,0.0).r;
  float low = n*0.66+f*0.34, edge = smoothstep(0.91,1.14,low+cover*0.89);
  float bank = mix(edge,1.0,smoothstep(0.65,0.98,cover));
  float side = max(0.0,sun)*0.5+0.5, rim = 1.0-smoothstep(0.93,1.35,low+cover*0.89);
  vec3 base = textureLod(uSkyMap, vec2(0.5, 1.0), 0.0).rgb;
  float l = max(0.003,lum(base)) * (1.75 - 1.22*dark);
  vec3 grey = l * vec3(0.83,0.93,1.04) * (1.36-low*1.15+0.39*side+0.72*rim);
  grey += base * (0.065+rim*0.58) * side;
  float rag = textureLod(uFront,p*5.1+f*0.036-uWind.z*0.00042,0.0).r;
  float scud = smoothstep(0.31,0.68,0.64*low+0.25*f+0.11*rag);
  float gap = (1.0-smoothstep(0.0,0.15,h))*0.76 + rim*side;
  grey *= mix(vec3(1),mix(vec3(0.94,1.0,1.06),vec3(0.26,0.34,0.43),scud),dark*1.27);
  grey += l*gap*vec3(0.95,0.94,0.92)*(0.55+side);
  if (h < 0.23) {
    float shower = textureLod(uFront,normalize(d.xz+0.00001)*0.57+p*0.08,0.0).r;
    grey *= 1.0 - 0.62*smoothstep(0.48,0.77,shower)*(1.0-smoothstep(0.02,0.23,h))*cover;
  }
  c = mix(c,grey,bank);
  // Primary bow, 40 to 42 degrees around the antisolar point.
  float wetSun = (1.0-uSun.w)*smoothstep(0.0,0.05,uSun.y)*smoothstep(0.0,0.09,uRain.x)*(1.0-smoothstep(0.12,0.44,uRain.x));
  if (wetSun > 0.0 && h > 0.0) {
    vec3 band = (vec3(0.743,0.754,0.766)+sun)*107.0;
    c += l*wetSun*0.62*exp(-band*band)*smoothstep(0.0,0.055,h);
  }
  return c;
}
`;
const cloudy = src => src.replace('vec3 look(vec2 uv)', FRONT+'vec3 look(vec2 uv)').replace('return mix(c, uGround.rgb,', 'return mix(overcast(d,c), uGround.rgb,');
const STORM = BACK_FS.replace('in vec3 vD;', FRONT+`uniform vec3 uBolt; in vec3 vD;`)
  .replace('void main() { vec3 d = normalize(vD), c = clearSky(d);', `void main() {
  vec3 d = normalize(vD);
  if (d.y <= -0.1) { o = vec4(squeeze(uGround.rgb * 0.8 * uMisc.x), 1.0); return; }
  vec3 c = vec3(0.0);
  if (uWeather.x < 0.98) { c = clearSky(d);`)
  .replace('c = mix(c, uGround.rgb', `}
  c = overcast(d,c);
  if (uWeather.w > 0.0) {
    vec3 delta = d-uBolt; float glow = exp(-dot(delta,delta)*18.0)*(0.62+0.75*textureLod(uFront,d.xz*0.81,0.0).r);
    c += vec3(0.54,0.68,1.0) * (0.11+glow*1.68) * uWeather.w / uMisc.x;
  }
  c = mix(c, uGround.rgb`);
const FORK = F + QUAD + `
layout(location=0) in vec4 aFrom; layout(location=1) in vec4 aTo;
out vec2 v;
void main() {
  vec3 a = mat3(uView)*aFrom.xyz, b = mat3(uView)*aTo.xyz;
  vec2 q = corner(), d = (b.xy*a.z-a.xy*b.z)*uProj.xy*uSize.xy;
  vec3 e = mix(a,b,q.y*0.5+0.5);
  vec2 n = normalize(d+0.00001);
  gl_Position = vec4(e.xy*uProj.xy + (vec2(-n.y,n.x)*q.x*9.0+n*q.y*0.45)*uSize.zw*e.z,0.0,e.z);
  v = vec2(q.x,aFrom.w);
}`;
const ARC = F + `in vec2 v; out vec4 o;
void main() {
  float r=abs(v.x), core=1.0-smoothstep(0.03,0.21,r);
  o=vec4(0.86,0.92,1.0,(core+0.12*exp(-r*4.5))*v.y*min(1.0,uWeather.w*2.4));
}`;
// Build the channel once, in a vertical plane through the strike. Each fork
// has smaller forks of its own. Distances and azimuth also drive the thunder.
function lightning(b) {
  let seed = b.seed*4294967296|0; const rnd = () => ((seed=Math.imul(seed,1664525)+1013904223|0)>>>0)/4294967296;
  const a = Math.cos(b.turn), z = Math.sin(b.turn), out = [], put = (x,y,k) => out.push(a*b.far-z*x,y,z*b.far+a*x,k);
  function split(x,y,X,Y,k,n) {
    if (!n) { put(x,y,k); put(X,Y,k); return; }
    const u=(x+X)*0.5+(rnd()-0.5)*(y-Y)*0.49, v=y+(Y-y)*(0.38+rnd()*0.24);
    split(x,y,u,v,k,n-1); split(u,v,X,Y,k,n-1);
    if (n>2 && k>0.3 && rnd()<0.39) split(u,v,u+(rnd()-0.5)*(y-Y)*1.2,v-(y-Y)*0.47,k*0.58,n-2);
  }
  split((rnd()-0.5)*300,910,0,-30,1,8); return new Float32Array(out);
}

// Fog uses the horizon from the scattering map. Keep the bright clear-sky
// aureole out of the fog when the sun is behind kilometres of cloud.
const VEIL = SKY_FS.replace('uniform float uSunY', 'uniform float uCover, uSunY').replace(/}\s*$/, `
  float white = dot(o.rgb,vec3(0.21,0.72,0.07));
  float k = mix(0.14,0.89,smoothstep(0.04,0.7,d.y));
  o.rgb = mix(o.rgb,vec3(0.89,0.95,1.04)*white*k,uCover);
}`);

// The falling field repeats in world space. Its cross-section is the length
// of a short exposure of a drop travelling relative to the camera.
const FALL = F + VOLUME + QUAD + `
uniform sampler2D uNear; uniform vec3 uMove, uTravel;
out vec2 v; flat out vec4 info; flat out float vSeed;
void main() {
  v = corner(); gl_Position = vec4(2,2,2,1); info = vec4(0);
  float id = float(gl_InstanceID);
  vec2 key = vec2(gl_InstanceID & 63, gl_InstanceID >> 6);
  vSeed=hash12(key.yx+2.4);
  float a = hash12(key+7.1), b = hash12(key.yx+31.7), c = hash12(key+83.4);
  vec3 p, e; float life = 0.0, k; vec2 delta;
  if (id < 9600.0) {
    float layer = id < 5500.0 ? 1.0 : 2.0;
    vec3 box = vec3(26,14,26)*layer;
    p = mod(vec3(a,b,c)*box+uTravel-uEye.xyz+0.5*box,box)-0.5*box;
    float d = length(p);
    k = smoothstep(0.5,2.1,d)*(1.0-smoothstep(8.5,13.0,d/layer))*(1.0-smoothstep(5.5,7.0,abs(p.y)/layer));
    if (k < 0.001) return;
    e = mat3(uView)*p;
    if (e.z<0.4 || abs(e.x*uProj.x)>e.z*1.18 || abs(e.y*uProj.y)>e.z*1.18) return;
    vec3 speed = mat3(uView)*(vec3(uWind.x,-9.3,uWind.y)-uMove);
    vec2 path = (speed.xy-speed.z*e.xy/e.z)*uProj.xy*uSize.xy;
    vec2 n = normalize(path+0.0001);
    float span=min(0.004+0.003*c,64.0*e.z/max(1.0,length(path)));
    delta = v.y*path*span + v.x*vec2(-n.y,n.x)*max(e.z*(1.9+0.65*c),4.5)*uSize.y/1080.0;
    k *= (0.35+0.49*a)/layer;
  } else {
    // Impact sites are sampled on the visible surface, including car roofs
    // and barriers. Move them outwards during the short life of the crown.
    float t = uEye.w*9.0+c; life = fract(t);
    vec2 uv = fract(vec2(a,b)+floor(t)*vec2(0.382,0.618));
    float z = uProj.z/max(1e-7,NEAR(textureLod(uNear,uv,0.0)).r);
    if (z > 26.0 || z < 0.7) return;
    vec3 ray = vec3((uv*2.0-1.0)/uProj.xy,1);
    vec3 speed = mat3(uView)*uMove;
    uv -= (speed.xy-speed.z*ray.xy)*uProj.xy*(life*0.05556/z);
    z = uProj.z/max(1e-7,NEAR(textureLod(uNear,uv,0.0)).r);
    if (z > 26.0 || z < 0.7) return;
    e = vec3((uv*2.0-1.0)/uProj.xy,1)*z;
    p = transpose(mat3(uView))*e;
    k = (1.0-smoothstep(10.0,26.0,z))*life*(1.0-life)*1.68;
    delta = vec2(v.x*((0.008+life*0.029)*(0.55+c)),(v.y+0.6)*life*(1.0-life)*0.105*(0.38+a))*uProj.xy*uSize.xy;
  }
  gl_Position = vec4(e.xy*uProj.xy+delta*uSize.zw,0.0,e.z);
  if (gl_VertexID < 2) return;
  vec3 cellAt = cell(p);
  float open = skyShare(textureLod(uVolumeMap,cellAt,0.0),vec3(0,1,0));
  float lamp = uHaze.w>0.0 ? lum(textureLod(uLampMap,cellAt,0.0).rgb)*uMisc.x : 0.0;
  if (uHaze.w>0.01) for (int i=0;i<int(uLamps.x);i++) {
    vec3 d=p-uLamp[i*3].xyz;
    float beam=smoothstep(0.94,0.998,dot(normalize(d),uLamp[i*3+1].xyz));
    lamp+=beam*lum(uLamp[i*3+2].rgb)*uMisc.x*0.009*exp(-0.045*length(d))/(8.0+dot(d,d));
  }
  k *= smoothstep(0.08,0.51,open)*uRain.x;
  info = vec4(e.z,k,life,clamp(lamp,0.0,1.0));
}`;
const WATER = F + `uniform sampler2D uPicture, uNear; in vec2 v; flat in vec4 info; flat in float vSeed; out vec4 o;
void main() {
  vec2 uv = gl_FragCoord.xy*uSize.zw*uMisc.w;
  float z = uProj.z/max(1e-7,NEAR(texture(uNear,uv)).r), a;
  if (info.z == 0.0) a = (1.0-v.x*v.x)*(1.0-v.y*v.y)*smoothstep(-0.1,0.1,z-info.x);
  else {
    float r=abs(v.x), arc=-0.4+(0.5+vSeed)*r*r+(vSeed-0.5)*v.x;
    float jet=sin(v.x*(13.0+vSeed*25.0)+vSeed*41.0+info.z*1.8);
    arc+=0.22*sin(v.x*7.0+vSeed*32.0);
    a = (1.0-smoothstep(0.04,0.48,abs(v.y-arc)))*(1.0-r*r)*smoothstep(0.12,0.95,jet)
      + (0.12+0.24*vSeed)*max(0.0,1.0-dot(v,v));
  }
  vec3 behind = texture(uPicture,uv).rgb;
  float light = 1.22-0.67*lum(behind)+1.28*info.w-0.76*uHaze.w;
  o = vec4(mix(vec3(0.79,0.87,0.96),vec3(1.0),info.w), min(0.86,a*info.y*light));
}`;

// A few flattened drops, pinpricks, and two runners with satellite beads.
// Each satellite sticks to an earlier point on its parent's path.
const GLASS = F + QUAD + `
uniform vec4 uGlass;
out vec2 v; flat out vec4 bead; flat out vec2 centre;
void main() {
  gl_Position=vec4(2,2,2,1); v=corner();
  int k=gl_InstanceID;
  bool tiny=k>=24, run=k>=10 && !tiny;
  float id=run ? float(10+(k-10)/7) : float(k), behind=run ? float((k-10)%7) : 0.0;
  float a=hash12(vec2(id,2.0)), t=uGlass.x*(0.39+0.33*a)+hash12(vec2(id,11.0)), age=fract(t);
  vec2 seed=vec2(id,mod(floor(t),997.0));
  float size=hash12(seed+7.0), aspect=uSize.x/uSize.y;
  float alpha=smoothstep(0.0,0.09,age)*(1.0-smoothstep(0.73,1.0,age))*smoothstep(0.0,0.14,uGlass.y-a);
  vec2 at=(vec2(hash12(seed+28.0),hash12(seed+53.0))-0.5)*vec2(aspect,1.0);
  float speed=uGlass.z, slip=age;
  if (run) {
    if (behind>0.0) {
      slip=0.42+behind*0.056+0.03*hash12(seed+behind);
      alpha*=smoothstep(slip,slip+0.045,age)*(1.0-smoothstep(slip+0.11,slip+0.22,age));
    }
    float r=smoothstep(0.41,0.85,slip);
    at+=vec2(0.004*sin(r*12.0+id)+0.021*r*(a-0.5),-0.134*r);
  }
  if (!tiny) {
    at+=speed*vec2(at.x,0.35+at.y)*(0.014*slip+0.048*smoothstep(0.52,0.93,slip));
    at+=speed*0.0007*vec2(sin(41.0*uEye.w+id),cos(29.0*uEye.w+id));
  }
  alpha*=smoothstep(0.18,0.24,max(abs(at.x/aspect),abs(at.y)));
  if (alpha<0.001) return;
  float radius=tiny ? 0.00076+0.0017*size*size : behind>0.0 ? 0.0018+0.0015*hash12(seed+behind) : 0.006+0.010*size;
  radius*=(0.76+0.41*age)*(1.0+0.4*uGlass.w);
  float angle=6.28*a;
  vec2 axis=vec2(cos(angle),sin(angle)), p=v*vec2(1.0,0.58+0.38*hash12(seed+13.0));
  bead=vec4(a,size,alpha,radius); centre=at/vec2(aspect,1.0)+0.5;
  gl_Position=vec4((at+radius*(p.x*axis+p.y*vec2(-axis.y,axis.x)))*vec2(2.0/aspect,2.0),0,1);
}`;
const LENS = F + TONE + THROUGH + `
uniform sampler2D uPicture,uBloom;
in vec2 v; flat in vec4 bead; flat in vec2 centre; out vec4 o;
void main() {
  vec2 p=v+vec2(v.y*v.y*(bead.x-0.5),v.x*v.x*(bead.y-0.5))*0.38;
  float r=dot(p,p), soft=smoothstep(0.002,0.016,bead.w);
  vec2 n=(gl_FragCoord.xy*uSize.zw*uMisc.w-centre)/bead.w;
  vec2 u=centre-n*(0.023+2.2*bead.w);
  vec4 s=veil(u), b=texture(uBloom,u);
  vec3 c=unsqueeze(texture(uPicture,u).rgb*(1.0-s.a)+s.rgb);
  vec2 blur=vec2(0.57,1.0)*bead.w*0.86;
  vec3 blurred=(b.rgb*2.0+texture(uBloom,u+blur).rgb+texture(uBloom,u-blur).rgb)*0.25;
  c=agx(mix(c,blurred,0.52+0.42*soft)*b.a*1.67);
  vec2 glint=n-vec2(-0.13,0.42);
  c+=vec3(0.84,0.92,1.0)*(0.48*exp(-dot(glint,glint)*15.0)+0.09*smoothstep(0.25,0.68,r));
  o=vec4(c,bead.z*(0.67-0.2*soft)*(1.0-smoothstep(0.58-soft*0.38,0.98,r)));
}`;
