// What the road sees from underneath. Use the real bodies and the wheel contact
// plane of each car. The spare row of each copied matrix carries floor height,
// lamp switch, lamp mould and deceleration. The image stores exposed radiance.
import { F } from './shaders.js';
import { PLACE } from './glsl.js';
import { BOWL, TAIL } from './lamps.js';
import { LENS } from './bodywork.js';
const VS = F + PLACE + `
layout(location=0) in vec3 aPos; layout(location=1) in vec2 aUv;
layout(location=2) in vec4 aCol; layout(location=4) in vec4 aNormal;
uniform mat4 uWhole;
#ifdef MULTI_DRAW
flat out int vDraw;
#endif
out vec2 vUv; out vec3 vN,vP,vLocal; out vec4 vCol;
void main() {
  vLocal = vec3(aPos.x,aPos.y-uWhole[0].w,aPos.z);
  vUv = aUv; vN = mat3(uWhole)*aNormal.xyz; vCol = aCol.bgra;
  vP = (uWhole*vec4(aPos,1.0)).xyz - 2.0*uWhole[1].xyz*(vLocal.y-0.012);
#ifdef MULTI_DRAW
  vDraw = gl_DrawID;
#endif
  gl_Position = clip(vP);
  // Leave space below the screen for lights just outside the chase view.
  gl_Position.y = 0.86*gl_Position.y + 0.14*gl_Position.w;
}`;
const FS = F + BOWL + LENS + `
uniform mat4 uWhole; uniform sampler2D uTex;
#ifdef MULTI_DRAW
flat in int vDraw;
uniform ivec2 uDraw[32];
uniform sampler2D uCarTex1, uCarTex2, uCarTex3;
vec4 sampleCar(int s, vec2 u) { return s == 0 ? texture(uTex, u) : s == 1 ? texture(uCarTex1, u) : s == 2 ? texture(uCarTex2, u) : texture(uCarTex3, u); }
#else
uniform int uKind; uniform ivec4 uMode; uniform vec4 uBase;
#endif
in vec2 vUv; in vec3 vN,vP,vLocal; in vec4 vCol; out vec4 o;
#define uCar uWhole
` + TAIL + `
void main() {
#ifdef MULTI_DRAW
  ivec2 di = uDraw[vDraw]; int dx = di.x, mp = dx >> 4;
  int kind = dx & 15, tSlot = dx >> 9 & 3;
  ivec4 mode = ivec4(mp & 1, mp >> 1 & 3, mp >> 3 & 1, mp >> 4 & 1);
  vec4 base = di.y != 0 ? vec4(float(di.y >> 16 & 255) / 255.0, float(di.y >> 8 & 255) / 255.0, float(di.y & 255) / 255.0, 1.0) : vec4(0.0);
#else
  int kind = uKind; ivec4 mode = uMode; vec4 base = uBase;
#endif
  vec3 n = normalize(vN);
  vec4 k = base.a > 0.0 ? base : vCol;
  if (mode.x == 1) {
#ifdef MULTI_DRAW
    vec4 t = sampleCar(tSlot,vUv);
#else
    vec4 t = texture(uTex,vUv);
#endif
    if (mode.y == 0) k = t; else if (mode.y == 2) k.rgb = mix(k.rgb,t.rgb,t.a); else k *= t;
  }
  float up = 0.22 + 0.78*smoothstep(-0.7,0.7,n.y);
  vec3 c = pow(k.rgb, vec3(2.2)) * (uSky.rgb*up + uSunCol.rgb/PI*max(0.0,dot(n,uSun.xyz))) * uMisc.x;
  if (kind == 3) {
    c *= 0.28;
    if (abs(vUv.x+16.0)<0.85) {
      vec3 v = reflect(-normalize(vP),uWhole[1].xyz);
      vec4 t = reflector(vUv, transpose(mat3(uWhole))*v, 0.0);
      c += vec3(1.0,0.9,0.67) * (0.08*t.x + uWhole[1].w*(8.0*t.y + 1.8*t.z));
    }
  } else if (vLocal.x < -1.46 && abs(vLocal.z)>0.34) {
    float glass = lens(vLocal,dot(n,uWhole[0].xyz),k.rgb);
    if (glass > 0.0) {
      vec3 v = reflect(-normalize(vP),uWhole[1].xyz);
      vec3 bulb = tail(vLocal,v,0.002);
      float lamp = glass * (0.48 + 0.52 * bulb.x * bulb.z);
      c += vec3(1.0,0.044,0.012) * lamp * (0.08 + 0.48*uWhole[1].w + 3.4*uWhole[3].w);
    }
  }
  o = vec4(sqrt(max(c,0.0))*0.5,1.0) * (2.0*fract(uWhole[2].w)) * (1.0-smoothstep(10.0,17.0,length(vP)));
}`;
const WET_UNITS = [0, 20, 28, 30];

const CMP_NUM = (x, y) => x - y;
const CMP_LIST = (x, y) => x.bi - y.bi || x.ci - y.ci || x.cu - y.cu || (x.tex ? x.tcw : -1) - (y.tex ? y.tcw : -1) || (x.tex ? x.tp : 0) - (y.tex ? y.tp : 0) || x.c - y.c || x.mode - y.mode || x.base - y.base || x.first - y.first;
export class Inverted {
  constructor(s) {
    this.s = s; const { gl } = s;
    this.car = this.carHoles = s.program(VS, FS); this.tyres = s.wheels.reflected();
    this.fb = gl.createFramebuffer(); this.depth = null;
    this.planes = new Map(); this.opacity = new Map();
    this._dist = []; this.places = []; this._infos = [];
    this.list = []; this.box = new Float32Array([2, 2, -1, -1]); this.clear = true;
  }
  idle() { const { gl } = this.s; if (this.image) { gl.deleteTexture(this.image); this.image = null; } if (this.depth) { gl.deleteRenderbuffer(this.depth); this.depth = null; } this.a = this.b = 0; this.clear = true; this.planes.clear(); this.opacity.clear(); this.list.length = 0; }
  draw(s, a, b, cam) {
    const { gl, wheels, lists3, pic } = s, { planes, list } = this;
    a = Math.ceil(a*0.63); b = Math.ceil(b*0.63);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fb);
    if (!this.image || this.a !== a || this.b !== b) {
      this.a = a; this.b = b; this.clear = false;
      if (this.image) gl.deleteTexture(this.image);
      this.image = s.make(gl.TEXTURE_2D, gl.RGBA8, a, b);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.image, 0);
      this.depth ??= gl.createRenderbuffer();
      gl.bindRenderbuffer(gl.RENDERBUFFER, this.depth); gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT16, a, b);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, this.depth);
    }
    planes.clear(); this.opacity.clear();
    // The stream is sorted by material. Select by distance before traversing
    // it so the player's own reflection survives a crowded starting grid.
    const distance = this._dist; distance.length = 0;
    for (let i = 0, L = lists3.solid.length; i < L; i++) {
      const r = lists3.solid[i];
      if (!r.body || r.skip) continue;
      const p = r.body.place;
      if (!planes.has(p)) {
        const d = Math.hypot(p[12], p[13], p[14]);
        planes.set(p, d); distance.push(d);
      }
    }
    distance.sort(CMP_NUM);
    const limit = Math.min(17, distance[2] ?? 17);
    // Fade towards the fourth car's distance before exchanging places.
    const edge = Math.min(19, distance[3] ?? 19);
    planes.clear();
    let ln = 0, pn = 0;
    const box = this.box; box[0] = 2; box[1] = 2; box[2] = -1; box[3] = -1;
    const M = cam.M, m0=M[0],m1=M[1],m2=M[2],m3=M[3],m4=M[4],m5=M[5],m6=M[6],m7=M[7],m8=M[8];
    const px = cam.px / s.aspect, py = cam.py;
    for (let bi = 0; bi < 3; bi++) {
      const batch = bi === 0 ? lists3.solid : bi === 1 ? lists3.stickers : lists3.glass;
      for (let i = 0, L = batch.length; i < L; i++) {
        const r = batch[i], rb = r.body;
        if (!rb || r.skip || rb.k < 0) continue;
        const { place: p, m, k } = rb, rng = m.levels[2][k], count = rng[1];
        if (!count) continue;
        let info = planes.get(p);
        if (info === undefined) {
          const dist = Math.hypot(p[12],p[13],p[14]);
          if (dist > limit) { planes.set(p, null); continue; }
          const id = (r.own ?? pic.recs)[r.q+11], fr = wheels.frames?.get(id);
          if (!fr) { planes.set(p, null); continue; }
          const place = this.places[pn] ?? (this.places[pn] = new Float32Array(16));
          place.set(p); place[3] = fr.floor ?? (-fr.m[7] - p[4]*p[12] - p[5]*p[13] - p[6]*p[14]);
          // The integer is the lamp index, the fraction is half the opacity.
          const fade = Math.min(1,(edge - dist)/2);
          this.opacity.set(id,fade); place[11] += 0.5*fade;
          place[15] = p[15] - 1;
          info = this._infos[pn] ?? (this._infos[pn] = { place: null, idx: 0 });
          info.place = place; info.idx = pn++;
          planes.set(p, info);
          // Project inverted car AABB to bound uInverted sampling in WATER.
          const sh = fr.shape, x0 = sh[0] - 0.35, x1 = sh[1] + 0.35, w0 = sh[2] + 0.35, h1 = sh[3] + 0.35;
          const ox = place[12], oy = place[13], oz = place[14], fl = place[3];
          for (let ci = 0; ci < 8; ci++) {
            const lx = (ci & 1) ? x1 : x0, ly = (ci & 2) ? h1 : -0.1, lz = (ci & 4) ? w0 : -w0;
            const uy = fl - ly + 0.024;
            const wx = ox + lx*place[0] + uy*place[4] + lz*place[8];
            const wy = oy + lx*place[1] + uy*place[5] + lz*place[9];
            const wz = oz + lx*place[2] + uy*place[6] + lz*place[10];
            const ez = m2*wx + m5*wy + m8*wz;
            if (ez <= 0.15) { box[0] = 0; box[1] = 0; box[2] = 1; box[3] = 1; break; }
            const u = 0.5 + 0.5 * (m0*wx + m3*wy + m6*wz) * px / ez;
            const v = 0.5 + 0.5 * (m1*wx + m4*wy + m7*wz) * py / ez;
            if (u < box[0]) box[0] = u; if (u > box[2]) box[2] = u;
            if (v < box[1]) box[1] = v; if (v > box[3]) box[3] = v;
          }
        }
        if (!info) continue;
        const R = r.own ?? pic.recs, q = r.q, pcw = R[q], isp = R[q+1], tsp = R[q+2], tcw = R[q+3];
        const tex = pcw >>> 3 & 1, cu = isp >>> 27 & 3, geo = R[q+10] >>> 24, base = geo === 1 || geo === 3 || geo === 4 ? R[q+9] : 0;
        const c = r.c, t = r.t, m0v = c === 0 && t === 0 ? 0 : tex, m1v = tsp >>> 6 & 3, m2v = tsp >>> 20 & 1, m3v = tsp >>> 19 & 1;
        const mode = m0v | m1v << 1 | m2v << 3 | m3v << 4, tp = tsp & 0x7e03f;
        let e = list[ln]; if (!e) e = list[ln] = {};
        e.bi = bi; e.ci = info.idx; e.place = info.place; e.m = m; e.first = rng[0]; e.count = count;
        e.c = c; e.t = t; e.cu = cu; e.tex = tex; e.tsp = tsp; e.tcw = tcw; e.tp = tp; e.mode = mode; e.base = base;
        ln++;
      }
    }
    if (!ln) {
      if (!this.clear) { s.plain(); gl.viewport(0,0,a,b); gl.clearColor(0,0,0,0); gl.clear(gl.COLOR_BUFFER_BIT); this.clear = true; }
      return;
    }
    this.clear = false;
    box[0] = Math.max(0, box[0] - 0.03); box[2] = Math.min(1, box[2] + 0.03);
    box[1] = Math.max(0, box[1] - 0.09); box[3] = Math.min(1, box[3] + 0.09);
    // Sort within each batch (solid, stickers, glass) by car and material state to batch draws.
    list.length = ln;
    list.sort(CMP_LIST);
    if (s.control) s.control.clipControlEXT(s.control.LOWER_LEFT_EXT, s.control.ZERO_TO_ONE_EXT);
    s.plain(); gl.viewport(0,0,a,b); gl.clearColor(0,0,0,0); gl.clearDepth(s.farthest); gl.depthMask(true);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT); gl.enable(gl.DEPTH_TEST); gl.depthFunc(s.nearer);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D,null); gl.frontFace(gl.CW);
    const p = this.car, u = p.u; gl.useProgram(p.p);
    if (s.multi && u.uDraw) {
      const mdC = s._mdCounts, mdS = s._mdStarts, mdD = s._mdDraw;
      const stTcw = s._mdTexTcw, stTp = s._mdTexTp, stCar = s._mdTexCar, texMax = s._carTexMax;
      let lcu = -1, lplace = null, rM = null, lwide = 2, mn = 0, slotN = 0, ldx = -1, ldy = -1;
      for (let i = 0; i < ln; i++) {
        const e = list[i], isCar = e.c < 5 ? 1 : 0, wide = e.m.wide;
        const outerSame = lcu === e.cu && lplace === e.place && rM === e.m;
        let tSlot = 0, needBind = false, clash = false;
        if (e.tex) {
          tSlot = -1;
          for (let si = 0; si < slotN; si++) if (stTcw[si] === e.tcw && stCar[si] === isCar) {
            if (stTp[si] === e.tp) { tSlot = si; break; }
            if ((stTp[si] & 63) === (e.tp & 63)) clash = true;
          }
          if (tSlot < 0) needBind = true;
        }
        const dx = (e.c & 15) | (e.mode << 4), dy = e.base ? 0x1000000 | (e.base & 0xffffff) : 0;
        if (outerSame && !needBind && mn > 0 && ldx === (dx | (tSlot << 9)) && ldy === dy && mdS[mn - 1] + mdC[mn - 1] * lwide === e.first * wide) {
          mdC[mn - 1] += e.count; continue;
        }
        if (mn > 0 && (!outerSame || mn === 32 || (needBind && (slotN === texMax || clash)))) {
          gl.uniform2iv(u.uDraw, mdD, 0, mn * 2);
          s.multi.multiDrawElementsWEBGL(gl.TRIANGLES, mdC, 0, lwide === 4 ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT, mdS, 0, mn);
          s.stats.draws++; mn = 0;
          if (needBind && (slotN === texMax || clash)) slotN = 0;
        }
        if (!outerSame) {
          if (lcu !== e.cu) { lcu = e.cu; if (e.cu < 2) gl.disable(gl.CULL_FACE); else { gl.enable(gl.CULL_FACE); gl.cullFace(e.cu === 2 ? gl.BACK : gl.FRONT); } }
          if (lplace !== e.place) gl.uniformMatrix4fv(u.uWhole, false, lplace = e.place);
          if (rM !== e.m) { gl.bindVertexArray((rM = e.m).vao); lwide = wide; }
        }
        if (needBind) {
          if (slotN === texMax || clash) slotN = 0;
          tSlot = slotN++; stTcw[tSlot] = e.tcw; stTp[tSlot] = e.tp; stCar[tSlot] = isCar;
          s._bindCarTex(WET_UNITS[tSlot], e.tsp, e.tcw, e.c, e.t);
        }
        const dxs = dx | (tSlot << 9), o2 = mn << 1;
        mdS[mn] = e.first * wide; mdC[mn] = e.count; mdD[o2] = dxs; mdD[o2 + 1] = dy;
        ldx = dxs; ldy = dy; mn++;
      }
      if (mn) {
        gl.uniform2iv(u.uDraw, mdD, 0, mn * 2);
        s.multi.multiDrawElementsWEBGL(gl.TRIANGLES, mdC, 0, lwide === 4 ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT, mdS, 0, mn);
        s.stats.draws++;
      }
      gl.activeTexture(gl.TEXTURE0);
    } else {
      let lcu = -1, lc = -1, lmode = -1, lbase = -1, lplace = null, ltcw = -1, ltsp = -1, lcar = -1;
      let rStart = 0, rCount = 0, rM = null;
      for (let i = 0; i < ln; i++) {
        const e = list[i], isCar = e.c < 5 ? 1 : 0;
        const needTex = e.tex && (ltcw !== e.tcw || ltsp !== e.tp || lcar !== isCar);
        if (lcu === e.cu && !needTex && lc === e.c && lmode === e.mode && lbase === e.base && lplace === e.place && rM === e.m && rCount && rStart + rCount === e.first) {
          rCount += e.count; continue;
        }
        if (rCount) { gl.drawElements(gl.TRIANGLES, rCount, rM.wide === 4 ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT, rStart * rM.wide); s.stats.draws++; rCount = 0; }
        if (lcu !== e.cu) { lcu = e.cu; if (e.cu < 2) gl.disable(gl.CULL_FACE); else { gl.enable(gl.CULL_FACE); gl.cullFace(e.cu === 2 ? gl.BACK : gl.FRONT); } }
        if (needTex) { ltcw = e.tcw; ltsp = e.tp; lcar = isCar; if (e.c < 5 && s.textures.car(e.tsp, e.tcw)) { if (e.t !== 4) { const k = e.tcw * 64 + (e.tsp & 63), x = s.tex.get(k); if (x && !x.sheet) { gl.deleteTexture(x.t); s.tex.delete(k); } } } else s.texture(e.tsp, e.tcw); }
        if (lc !== e.c) gl.uniform1i(u.uKind, lc = e.c);
        if (lmode !== e.mode) { lmode = e.mode; gl.uniform4i(u.uMode, e.mode & 1, e.mode >> 1 & 3, e.mode >> 3 & 1, e.mode >> 4 & 1); }
        if (lbase !== e.base) { lbase = e.base; gl.uniform4f(u.uBase, (e.base >>> 16 & 255) / 255, (e.base >>> 8 & 255) / 255, (e.base & 255) / 255, e.base ? 1 : 0); }
        if (lplace !== e.place) gl.uniformMatrix4fv(u.uWhole, false, lplace = e.place);
        if (rM !== e.m) gl.bindVertexArray((rM = e.m).vao);
        rStart = e.first; rCount = e.count;
      }
      if (rCount) { gl.drawElements(gl.TRIANGLES, rCount, rM.wide === 4 ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT, rStart * rM.wide); s.stats.draws++; }
    }
    gl.disable(gl.CULL_FACE); gl.frontFace(gl.CCW);
    wheels.reflect(this.tyres, limit, this.opacity);
    gl.invalidateFramebuffer(gl.FRAMEBUFFER,[gl.DEPTH_ATTACHMENT]);
    if (s.control) s.control.clipControlEXT(s.control.LOWER_LEFT_EXT, s.control.NEGATIVE_ONE_TO_ONE_EXT);
    s.plain();
  }
}
