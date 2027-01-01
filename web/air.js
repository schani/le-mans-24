// Water carried by the air. Only a wet race needs these programs, or the extra target.
import { HEAD, FRAME, COMMON, SCREEN } from './glsl.js';
import { TONE, FINAL_FS, SKY_FS, BACK_VS, BACK_FS, ENV_FS, MIRROR_SKY_FS } from './shaders.js';
import { VOLUME } from './surround.js';
import { depth } from './weather.js';
import { curve } from './wear.js';
const F = HEAD + FRAME + COMMON, QUAD = 'vec2 corner() { return vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.0 - 1.0; }\n';
const SPRAY = F + QUAD + `
layout(location=0) in vec4 aAt; layout(location=1) in vec4 aSize; layout(location=2) in vec4 aFlow;
out vec2 v; flat out vec4 mist, detail;
void main() {
  vec3 p = aAt.xyz - uEye.xyz, e = mat3(uView) * p; v = corner();
  vec2 r = v * aSize.xy;
  gl_Position = vec4((e.xy + r) * uProj.xy, 0.0, e.z);
  vec3 c = (uSky.rgb * 0.56 + uSunCol.rgb * (0.055 + 0.17 * pow(max(0.0, dot(normalize(p), uSun.xyz)), 6.0))) * uMisc.x;
  for (int i = 0; i < int(uLamps.x); i++) {
    vec4 l = uLamp[i*3]; vec3 d = p - l.xyz; float m = dot(d,d);
    float beam = smoothstep(0.85, 0.99, dot(d * inversesqrt(0.01 + m), uLamp[i*3+1].xyz));
    c += min(vec3(1.4), uLamp[i*3+2].rgb * (0.023 * beam * uMisc.x / (6.0 + m)));
  }
  c += vec3(1.0,0.034,0.009) * aSize.w * (0.26 + 1.3 * uHaze.w);
  mist = vec4(squeeze(c), aSize.z * smoothstep(0.25, 1.9, e.z));
  detail = vec4(aFlow.xy, e.z, 1.0 / aAt.w);
}`;
const CLOUD = F + `
in vec2 v; flat in vec4 mist, detail; out vec4 o; uniform sampler2D uNear, uNoise; uniform vec2 uPixel;
void main() {
  float z = uProj.z / max(1e-7, NEAR(texture(uNear, gl_FragCoord.xy * uPixel)).r);
  float soft = clamp(0.45 + (z - detail.z) * detail.w, 0.0, 1.0);
  float n = texture(uNoise, v * 0.21 + detail.xy).r;
  float a = max(0.0, 1.0 - dot(v,v));
  o = vec4(mist.rgb * (0.94 + 0.105 * n), mist.a * a * a * soft * (0.26 + 1.48 * n));
}`;
// Leave some contrast on the near road even inside several overlapping wakes.
const THROUGH = `uniform sampler2D uSpray;
vec4 veil(vec2 u) {
  vec4 s = texture(uSpray,u);
  return s * (1.0 - s.a*s.a*(0.076 + 0.16*(1.0-smoothstep(0.16,0.55,u.y))));
}
`;
const FINAL = FINAL_FS.replace('uniform sampler2D uPicture', THROUGH+'uniform sampler2D uWater, uPicture').replace('vec3 c = unsqueeze(enlarged(uv));', 'vec4 s = veil(uv); vec3 c = unsqueeze(enlarged(uv) * (1.0 - s.a) + s.rgb) + texture(uWater, uv).rgb * (1.0 - s.a);');
const sat = x => Math.max(0, Math.min(1, x));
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
  gl.generateMipmap(T); return t;
}
export class Air {
  constructor(s) {
    this.s = s; const { gl } = s;
    this.dry = { final: s.p.final }; this.wet = { final: s.program(SCREEN, FINAL, { uSpray: 0, uWater: 28 }) };
    const units = { uFront: 15 };
    for (const [name,vs,fs] of [['sky',SCREEN,VEIL], ['back',BACK_VS,STORM], ['env',SCREEN,cloudy(ENV_FS)], ['mirrorSky',SCREEN,cloudy(MIRROR_SKY_FS)]]) {
      this.dry[name] = s.p[name]; this.wet[name] = s.program(vs,fs,units);
    }
    this.arc = s.program(FORK, ARC); this.fall = s.program(FALL,WATER); this.lens = s.program(GLASS,LENS,{uSpray:0});
    this.spray = s.program(SPRAY, CLOUD, { uNoise: 28 }); this.noise = turbulence(s);
    this.vao = gl.createVertexArray(); this.buffer = gl.createBuffer(); this.data = new Float32Array(4096 * 12);
    gl.bindVertexArray(this.vao); gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    for (let i = 0; i < 3; i++) { gl.vertexAttribPointer(i, 4, gl.FLOAT, false, 48, i*16); gl.vertexAttribDivisor(i, 1); gl.enableVertexAttribArray(i); }
    gl.bindVertexArray(null);
    // Forecast changes after Scene.prepare(). In particular the sky has no
    // per-draw uniforms until the first strike, but needs its samplers now.
    s.finishPrograms();
  }
  start(wet) { Object.assign(this.s.p, wet ? this.wet : this.dry); this.s.skyAt = null; this.track = this.line = null; this.trails = []; this.time = null; this.travel=[0,0,0]; this.motion=[0,0,0]; this.age=this.wipe=this.wall=0; }
  light(light) {
    const s = this.s, { gl, wx:w } = s, b = w.strike;
    s.bind('uPicture',gl.TEXTURE_2D,this.noise);
    const cover = sat((w.cloud-0.48)/0.5), sun = 1-0.982*cover*cover*(3-2*cover);
    if (this.cover == null || Math.abs(this.cover-cover)>0.025) { this.cover=cover; s.skyAt=null; }
    // Fold rapid returns down one channel into one pulse with a long decay.
    w.flash = b ? Math.min(1,b.strokes[0][1]*1500/(b.far+300))*Math.exp(-(w.clock-b.t)/0.16) : 0;
    for (let i=0;i<3;i++) light[i] = light[i]*sun + w.flash*[0.21,0.28,0.44][i]*(0.25+light[i]);
    if (w.flash > 0.001) {
      gl.useProgram(this.wet.back.p); const l = Math.hypot(b.far,730);
      gl.uniform3f(this.wet.back.u.uBolt,Math.cos(b.turn)*b.far/l,730/l,Math.sin(b.turn)*b.far/l);
    } else w.flash=0;
  }
  bolt() {
    const {gl,wx}=this.s;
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
  puff(x,y,z,w,h,a,red,seed,age) {
    const i = this.n, f = this.data; if (i >= f.length || a < 0.003) return;
    f[i] = x; f[i+1] = y; f[i+2] = z; f[i+3] = 1.6*w; f[i+4] = w; f[i+5] = h; f[i+6] = a; f[i+7] = red;
    f[i+8] = seed+age*0.07; f[i+9] = seed*1.53-age*0.14; this.n += 12;
  }
  wakes(W, cam, player) {
    const s = this.s, t = s.time, dt = t-this.time, wx = s.wx, [ex,ey,ez] = cam.eye, [wx0,wz] = wx.wind;
    if (this.track !== s.track || dt < 0 || dt > 0.35) { this.trails = []; this.track = s.track; this.line = s.track.lineAir && curve(s.track.lineAir); }
    const step = Math.max(0,Math.min(0.1,dt));
    for (let i=0;i<3;i++) {
      this.travel[i] = (this.travel[i]+step*[wx0,-9.3,wz][i])%(i===1?14:26);
      this.motion[i] += ((s.lastEye?.v?.[i] ?? 0)-this.motion[i])*(s.leapt?1:1-Math.exp(-step*23));
    }
    this.dt=step; this.time = t; this.n = this.hit = 0; if (!W) return;
    const U = new Uint32Array(W.buffer,W.byteOffset,W.length);
    for (let j = 0, q = 4; j < U[0] && q+24 <= W.length; j++, q+=24) {
      const ax = W[q+18], ay = W[q+20], az = -W[q+19], x = (W[q]+W[q+4]+W[q+8]+W[q+12])*0.25, y = (W[q+2]+W[q+6]+W[q+10]+W[q+14])*0.25, z = -(W[q+1]+W[q+5]+W[q+9]+W[q+13])*0.25;
      const c = this.trails[j] ??= { x,y,z, v:0, path:[] }, d = Math.hypot(x-c.x,y-c.y,z-c.z);
      c.x=x; c.y=y; c.z=z;
      if (d > 130*dt+2) { c.path.length=0; c.v=0; c.index=null; continue; }
      if (dt > 0) c.v += (Math.min(105,d/dt)-c.v) * (1-Math.exp(-dt*12));
      const far = Math.hypot(x-ex,z-ez), speed = sat((c.v-3)/42), own = Math.hypot(x-player[0],z-player[2]) < 2.4;
      const chase = own && !cam.inside ? sat((ax*cam.ahead[0]+az*cam.ahead[2])*2) : 0;
      let water = 0;
      if (far < 260 && speed > 0) for (let k=0;k<4;k++) {
        const l=q+4*k, g=U[l+3]>>>28; if (!g) continue;
        const X=W[l], Y=W[l+2], Z=-W[l+1], width=W[q+16+(k>>1)], side=Math.sign((Z-z)*ax-(X-x)*az), rear=(X-x)*ax+(Z-z)*az < 0;
        const wet = depth(wx,X,Z,this.lane(c,X,Z)), a = speed * Math.min(1.4, Math.sqrt(wet)) * Math.min(1.4,width/0.32) * (g<=2 ? 1 : 0.25) * sat((260-far)/70);
        water += a*0.25;
        if (far > 110) continue;
        for (let m=0;m<6;m++) {
          const b = 0.24*1.75**m, r = width*0.65+b*0.32, out = side*b*(rear ? 0.22 : 0.31);
          this.puff(X-ax*b-az*out,Y-ay*b+b*0.14,Z-az*b+ax*out,r,r*0.69,a*(rear?0.51:0.3)*sat((110-far)/40)*(1-chase*0.72),rear ? sat(1-Math.abs(b-1.1))*0.6 : 0,j*2+k*0.37+m*0.13,t*2);
        }
      }
      const bx=x-ax*2.25, by=y-ay*2.25, bz=z-az*2.25;
      if (water > 0) {
        for (let m=0;m<5;m++) { const b=0.38*1.9**m; this.puff(bx-ax*b,by-ay*b+0.49+b*0.19*speed,bz-az*b,1.08+b*0.23,0.66+b*0.26,water*0.38*(1-chase*0.94),0.25/(1+b),j+m*0.27,t); }
        const p = c.path.at(-1); if (!p || Math.hypot(bx-p.x,bz-p.z)>2.2) c.path.push({ x:bx,y:by,z:bz,t,water,speed });
      }
      while (c.path.length && t-c.path[0].t > 2.6) c.path.shift();
      for (const p of c.path) {
        const age=t-p.t, drift=age*age/(age+0.85), X=p.x+wx0*drift*0.6, Z=p.z+wz*drift*0.6, r=2.1+age*2.2;
        const a=p.water*sat(age*9)*(1-age/2.6)**2, dist=Math.hypot(X-ex,Z-ez);
        if (!own) this.hit=Math.max(this.hit,a*sat(1-dist/r));
        if (dist>210 || (X-ex)*cam.ahead[0]+(Z-ez)*cam.ahead[2]<-r) continue;
        this.puff(X,p.y+0.75+p.speed*(0.5+age*0.65),Z,r,r*0.81,a*0.49*sat((210-dist)/60)*(1-chase*0.95),0,j+p.t%17,age);
      }
    }
  }
  drops() {
    const {gl,wx}=this.s, p=this.fall;
    if (wx.rain>0.001) {
      gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA); gl.useProgram(p.p);
      gl.uniform3fv(p.u.uMove,this.motion); gl.uniform3fv(p.u.uTravel,this.travel);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP,0,4,6900); gl.disable(gl.BLEND);
    }
    const speed=sat(Math.hypot(...this.motion)/68), rate=0.49+speed*1.15, w=0.55+wx.rain*0.83;
    this.wall += (this.hit-this.wall)*(1-Math.exp(-this.dt*(this.hit>this.wall?16:2.7)));
    this.age += this.dt*rate;
    const load=sat(wx.rain*(this.glass?1.05:0.54)+this.wall);
    if (load<0.002) { this.wipe=0; return; }
    this.wipe=(this.wipe+w*this.dt)%1;
    const l=this.lens; gl.useProgram(l.p); gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA);
    gl.uniform4f(l.u.uGlass,this.age,load,speed,this.wall);
    gl.uniform3f(l.u.uWipe,this.wipe,+this.glass,w/rate);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP,0,4,950); gl.disable(gl.BLEND);
  }
  draw(pic,cam,player) {
    const s=this.s, { gl }=s, T=gl.TEXTURE_2D, {w,h}=s.glow[0];
    this.glass=!!player && cam.inside; this.wakes(pic.wheels,cam,player ?? cam.eye);
    if (w!==this.w || h!==this.h) { if (this.map) gl.deleteTexture(this.map); this.map=s.make(T,gl.RGBA8,w,h); this.w=w; this.h=h; }
    s.plain(); s.target(this.map); gl.viewport(0,0,w,h); gl.clearColor(0,0,0,0); gl.clear(gl.COLOR_BUFFER_BIT);
    if (this.n) {
      gl.activeTexture(gl.TEXTURE0+28); gl.bindTexture(T,this.noise); gl.activeTexture(gl.TEXTURE0);
      gl.useProgram(this.spray.p); gl.uniform2f(this.spray.u.uPixel,1/w,1/h);
      gl.bindVertexArray(this.vao); gl.bindBuffer(gl.ARRAY_BUFFER,this.buffer); gl.bufferData(gl.ARRAY_BUFFER,this.data,gl.STREAM_DRAW,0,this.n);
      gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA,gl.ONE,gl.ONE_MINUS_SRC_ALPHA);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP,0,4,this.n/12); gl.disable(gl.BLEND); gl.bindVertexArray(s.none);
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
  vec2 p = d.xz * (0.095 / (0.14+h)) - uWind.xy * 0.00012 * min(20.0,uWind.z);
  p -= vec2(0.0011,0.00037)*uWind.z;
  float n = textureLod(uFront,p,0.0).r, f = textureLod(uFront,p*2.65+uWind.z*0.00058,0.0).r;
  float low = n*0.67+f*0.33, edge = smoothstep(0.91,1.14,low+cover*0.89);
  float bank = mix(edge,1.0,smoothstep(0.65,0.98,cover));
  float side = max(0.0,sun)*0.5+0.5, rim = 1.0-smoothstep(0.93,1.35,low+cover*0.89);
  vec3 base = clearSky(vec3(0,1,0));
  float l = max(0.003,lum(base)) * (1.75 - 1.22*dark);
  vec3 grey = l * vec3(0.83,0.93,1.04) * (1.28-low*0.91+0.48*side+0.72*rim);
  grey += base * (0.065+rim*0.58) * side;
  float shower = textureLod(uFront,normalize(d.xz+0.00001)*0.57+p*0.08,0.0).r;
  grey *= 1.0 - 0.39*smoothstep(0.48,0.77,shower)*(1.0-smoothstep(0.02,0.23,h))*cover;
  c = mix(c,grey,bank);
  // Primary bow, 40 to 42 degrees around the antisolar point.
  float wetSun = (1.0-uSun.w)*smoothstep(0.0,0.05,uSun.y)*smoothstep(0.0,0.09,uRain.x)*(1.0-smoothstep(0.12,0.44,uRain.x));
  vec3 band = (vec3(0.743,0.754,0.766)+sun)*107.0;
  return c + l*wetSun*0.29*exp(-band*band)*smoothstep(0.0,0.055,h);
}
`;
const cloudy = src => src.replace('vec3 look(vec2 uv)', FRONT+'vec3 look(vec2 uv)').replace('return mix(c, uGround.rgb,', 'return mix(overcast(d,c), uGround.rgb,');
const STORM = BACK_FS.replace('in vec3 vD;', FRONT+`uniform vec3 uBolt; in vec3 vD;`).replace('c = mix(c, uGround.rgb', `
  c = overcast(d,c);
  if (uWeather.w > 0.0) {
    vec3 delta = d-uBolt; float glow = exp(-dot(delta,delta)*13.0);
    c += vec3(0.54,0.68,1.0) * (0.16+glow*1.35) * uWeather.w / uMisc.x;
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
  gl_Position = vec4(e.xy*uProj.xy + (vec2(-n.y,n.x)*q.x*3.6+n*q.y)*uSize.zw*e.z,0.0,e.z);
  v = vec2(q.x,aFrom.w);
}`;
const ARC = F + `in vec2 v; out vec4 o;
void main() { o = vec4(0.78,0.86,1.0, max(0.0,1.0-abs(v.x))*v.y*min(1.0,uWeather.w*2.4)); }`;
// Build the channel once, in a vertical plane through the strike. Each fork
// has smaller forks of its own. Distances and azimuth also drive the thunder.
function lightning(b) {
  let seed = b.seed*4294967296|0; const rnd = () => ((seed=Math.imul(seed,1664525)+1013904223|0)>>>0)/4294967296;
  const a = Math.cos(b.turn), z = Math.sin(b.turn), out = [], put = (x,y,k) => out.push(a*b.far-z*x,y,z*b.far+a*x,k);
  function split(x,y,X,Y,k,n) {
    if (!n) { put(x,y,k); put(X,Y,k); return; }
    const u=(x+X)*0.5+(rnd()-0.5)*(y-Y)*0.49, v=y+(Y-y)*(0.38+rnd()*0.24);
    split(x,y,u,v,k,n-1); split(u,v,X,Y,k,n-1);
    if (n>2 && k>0.3 && rnd()<0.25) split(u,v,u+(rnd()-0.5)*(y-Y)*1.2,v-(y-Y)*0.47,k*0.45,n-2);
  }
  split((rnd()-0.5)*300,910,0,-30,1,8); return new Float32Array(out);
}

// Fog uses the horizon from the scattering map. Keep the bright clear-sky
// aureole out of the fog when the sun is behind kilometres of cloud.
const VEIL = SKY_FS.replace('uniform float uSunY', 'uniform float uCover, uSunY').replace(/}\s*$/, `
  float white = dot(o.rgb,vec3(0.21,0.72,0.07));
  float k = mix(0.22,0.89,smoothstep(0.04,0.7,d.y));
  o.rgb = mix(o.rgb,vec3(0.89,0.95,1.04)*white*k,uCover);
}`);

// The falling field repeats in world space. Its cross-section is the length
// of a short exposure of a drop travelling relative to the camera.
const FALL = F + VOLUME + QUAD + `
uniform sampler2D uNear; uniform vec3 uMove, uTravel;
out vec2 v; flat out vec4 info;
void main() {
  v = corner(); gl_Position = vec4(2,2,2,1); info = vec4(0);
  float id = float(gl_InstanceID);
  vec2 key = vec2(gl_InstanceID & 63, gl_InstanceID >> 6);
  float a = hash12(key+7.1), b = hash12(key.yx+31.7), c = hash12(key+83.4);
  vec3 p; float life = 0.0, k; vec2 delta;
  if (id < 5300.0) {
    vec3 box = vec3(26,14,26);
    p = mod(vec3(a,b,c)*box+uTravel-uEye.xyz+0.5*box,box)-0.5*box;
    float d = length(p);
    k = smoothstep(0.5,2.1,d)*(1.0-smoothstep(7.0,13.0,d))*(1.0-smoothstep(5.5,7.0,abs(p.y)));
    if (k < 0.001) return;
    vec3 e = mat3(uView)*p, speed = mat3(uView)*(vec3(uWind.x,-9.3,uWind.y)-uMove);
    if (e.z<0.4) return;
    vec2 path = (speed.xy-speed.z*e.xy/e.z)*uProj.xy*uSize.xy;
    vec2 n = normalize(path+0.0001);
    delta = v.y*path*(0.002+0.0015*c) + v.x*vec2(-n.y,n.x)*max(e.z*1.66,4.5)*uSize.y/1080.0;
    k *= (0.22+0.35*a)*(1.0-smoothstep(75.0,175.0,length(path)*0.003/e.z));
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
    p = transpose(mat3(uView))*vec3((uv*2.0-1.0)/uProj.xy,1)*z;
    k = (1.0-smoothstep(10.0,26.0,z))*life*(1.0-life)*1.18;
    delta = vec2(v.x*((0.007+life*0.022)*(0.55+c)),(v.y+0.6)*life*(1.0-life)*0.078*(0.38+a))*uProj.xy*uSize.xy;
  }
  vec3 e = mat3(uView)*p, cellAt = cell(p);
  float open = skyShare(textureLod(uVolumeMap,cellAt,0.0),vec3(0,1,0));
  float lamp = lum(textureLod(uLampMap,cellAt,0.0).rgb)*uMisc.x;
  k *= smoothstep(0.12,0.64,open)*uRain.x;
  info = vec4(e.z,k,life,clamp(lamp,0.0,1.0));
  gl_Position = vec4(e.xy*uProj.xy+delta*uSize.zw,0.0,e.z);
}`;
const WATER = F + `uniform sampler2D uPicture, uNear; in vec2 v; flat in vec4 info; out vec4 o;
void main() {
  vec2 uv = gl_FragCoord.xy*uSize.zw*uMisc.w;
  float z = uProj.z/max(1e-7,NEAR(texture(uNear,uv)).r), a;
  if (info.z == 0.0) a = (1.0-abs(v.x))*(1.0-v.y*v.y)*smoothstep(-0.1,0.1,z-info.x);
  else {
    float r = abs(v.x), arc = -0.45+1.37*r*r;
    float jet = 0.5+0.5*cos(v.x*18.0+info.z*4.0+info.x*9.0);
    a = (1.0-smoothstep(0.04,0.54,abs(v.y-arc)))*(1.0-r*r)*jet;
  }
  vec3 behind = texture(uPicture,uv).rgb;
  float light = 0.7+0.95*lum(behind)+info.w-0.5*uHaze.w;
  o = vec4(mix(vec3(0.79,0.87,0.96),vec3(1.0),info.w), a*info.y*light);
}`;

// Drops move on glass in units of picture height. Two crossings of the
// blade per turn: a drop survives only if born after the last crossing.
const GLASS = F + QUAD + `
uniform vec4 uGlass; uniform vec3 uWipe;
out vec2 v; flat out vec4 bead;
void main() {
  float id = float(gl_InstanceID), phase = uWipe.x, aspect = uSize.x/uSize.y;
  vec2 pivot = vec2(0.05,-0.59), at;
  v = corner(); bead = vec4(0); gl_Position=vec4(2,2,2,1);
  if (id < 2.0) {
    if (uWipe.y < 0.5) return;
    float angle = 1.57 - 1.51*cos(phase*2.0*PI);
    vec2 axis = vec2(cos(angle),sin(angle)), side = vec2(-axis.y,axis.x);
    float t = v.y*0.5+0.5;
    at = pivot + axis*(id==0.0 ? t*0.61 : 0.22+t*0.86) + side*(id==0.0 ? 0.024*(1.0-t)+0.004*v.x : 0.006*v.x);
    bead.w = -1.0;
  } else {
    float a = hash12(vec2(id,2.0)), rate = 0.41+0.64*a;
    float t = uGlass.x*rate+hash12(vec2(id,11.0)), age = fract(t);
    vec2 seed = vec2(id,mod(floor(t),997.0));
    float size = hash12(seed+7.0), run = smoothstep(0.69,1.0,size);
    float alpha = smoothstep(0.0,0.064,age)*(1.0-smoothstep(0.72,1.0,age))*smoothstep(0.0,0.09,uGlass.y-a);
    if (alpha < 0.001) return;
    at = (vec2(hash12(seed+28.0),hash12(seed+53.0))-0.5)*vec2(aspect+0.12,1.14);
    vec2 flow = vec2(at.x*uGlass.z+0.034*sin(age*17.0+id),mix(-0.24,0.26,uGlass.z));
    float slip = age*age*(0.054+run);
    at += flow*slip;
    vec2 rel = at-pivot;
    if (uWipe.y>0.5 && length(rel)<1.08 && length(rel)>0.22) {
      float crossAt = acos(clamp((1.57-atan(rel.y,rel.x))/1.51,-1.0,1.0))/(2.0*PI);
      float since = min(fract(phase-crossAt),fract(phase+crossAt));
      if (since < age*uWipe.z/rate) return;
    }
    float radius = (0.0014+0.007*size*size*size)*(0.53+age)*(1.0+uGlass.w);
    float trail = min(6.0, length(flow)*slip*38.0);
    vec2 along = normalize(flow+0.00001);
    v.y = v.y*(1.0+trail*0.5)-trail*0.5;
    at += radius*(along*v.y+vec2(-along.y,along.x)*v.x);
    bead = vec4(along,alpha,radius);
  }
  gl_Position=vec4(at*vec2(2.0/aspect,2.0),0,1);
}`;
const LENS = F + TONE + THROUGH + `
uniform sampler2D uPicture, uBloom;
in vec2 v; flat in vec4 bead; out vec4 o;
void main() {
  if (bead.w<0.0) {
    o = vec4(vec3(0.024+0.11*smoothstep(0.45,0.84,v.x)),1.0-smoothstep(0.67,1.0,abs(v.x))); return;
  }
  vec2 p = vec2(v.x,max(-0.52,v.y)); p.x *= 1.0+max(0.0,-v.y-0.45)*1.87;
  float r = dot(p,p), alpha = (1.0-smoothstep(0.56,1.0,r))*bead.z*0.81;
  if (alpha<0.001) { o=vec4(0); return; }
  vec2 n = bead.xy*p.y+vec2(-bead.y,bead.x)*p.x;
  vec2 u = gl_FragCoord.xy*uSize.zw*uMisc.w - n*vec2(uSize.y/uSize.x,1.0)*(0.014+bead.w*2.5);
  vec4 s = veil(u), bloom = texture(uBloom,u);
  vec3 c = unsqueeze(texture(uPicture,u).rgb*(1.0-s.a)+s.rgb);
  c = agx(mix(c,bloom.rgb,0.56)*bloom.a*1.55);
  float rim = smoothstep(0.19,0.81,r);
  c *= 1.0-rim*0.43;
  c += vec3(0.74,0.87,1.0)*(0.61*exp(-dot(n-vec2(-0.23,0.61),n-vec2(-0.23,0.61))*28.0)+0.32*rim*max(0.0,-n.y));
  o=vec4(c,alpha);
}`;
