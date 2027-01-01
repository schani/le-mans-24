// Water carried by the air. Only a wet race needs these programs, or the extra target.
import { HEAD, FRAME, COMMON, SCREEN } from './glsl.js';
import { FINAL_FS } from './shaders.js';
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
  vec3 c = (uSky.rgb * 0.84 + uSunCol.rgb * (0.055 + 0.17 * pow(max(0.0, dot(normalize(p), uSun.xyz)), 6.0))) * uMisc.x;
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
  o = vec4(mist.rgb * (0.89 + 0.22 * n), mist.a * a * a * soft * (0.15 + 1.7 * n));
}`;
const FINAL = FINAL_FS.replace('uniform sampler2D uPicture', 'uniform sampler2D uSpray, uPicture').replace('vec3 c = unsqueeze(enlarged(uv));', 'vec4 s = texture(uSpray, uv); vec3 c = unsqueeze(enlarged(uv) * (1.0 - s.a) + s.rgb);');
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
    this.dry = { final: s.p.final }; this.wet = { final: s.program(SCREEN, FINAL, { uSpray: 0 }) };
    this.spray = s.program(SPRAY, CLOUD, { uNoise: 28 }); this.noise = turbulence(s);
    this.vao = gl.createVertexArray(); this.buffer = gl.createBuffer(); this.data = new Float32Array(4096 * 12);
    gl.bindVertexArray(this.vao); gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    for (let i = 0; i < 3; i++) { gl.vertexAttribPointer(i, 4, gl.FLOAT, false, 48, i*16); gl.vertexAttribDivisor(i, 1); gl.enableVertexAttribArray(i); }
    gl.bindVertexArray(null);
  }
  start(wet) { Object.assign(this.s.p, wet ? this.wet : this.dry); this.trails = []; this.time = null; }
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
    this.time = t; this.n = this.hit = 0; if (!W) return;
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
  draw(pic,cam,player) {
    const s=this.s, { gl }=s, T=gl.TEXTURE_2D, {w,h}=s.glow[0];
    this.wakes(pic.wheels,cam,player);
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
