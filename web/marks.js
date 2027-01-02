// The marks that tyres leave: rubber on the road where a tyre slides (braking, wheelspin, drifting, the edge of grip in a corner), furrows in grass and sand wherever a wheel rolls.
// How much each wheel slides, where it touches the ground and on what comes from the game's own physics with every picture (world.js, wheels()). From picture to picture each wheel's path is followed and laid down as strips on the ground, as long as possible
// and as short as the bends need. They stay for the whole race; when there are too many, the oldest fade. They are drawn right after the ground, by multiplying what is there: light, shadows and the ground's own pattern remain.
import { HEAD, FRAME, COMMON, PLACE } from './glsl.js'; import { WHEELS } from './ta.js'; import { GROUND } from './world.js';
const WORDS = 20, PART = 1024, PARTS = 64; // numbers per strip; strips per buffer; buffers
export const VS = HEAD + FRAME + COMMON + PLACE + `
layout(location = 0) in vec4 aFrom; layout(location = 1) in vec4 aSideFrom; layout(location = 2) in vec4 aTo; layout(location = 3) in vec4 aSideTo; layout(location = 4) in vec4 aKind;
// aFrom, aTo: ends of the strip (world) and how strong it is there; aSide…: from the middle to the edge, and the way so far in metres; aKind: ground, number of the wheel, how much the tyre moves sideways, half width
out vec3 vP; out vec4 vM; flat out vec4 vKind; const float WIDER = 1.2;
void main() { float t = float(gl_VertexID >> 1), s = float(gl_VertexID & 1) * 2.0 - 1.0; vec3 p = mix(aFrom.xyz, aTo.xyz, t) - uEye.xyz + mix(aSideFrom.xyz, aSideTo.xyz, t) * s * WIDER; // for the depth test they are where the view meets a film 3.5 cm above the ground, since the ground of the physics lies up to 3 cm below the one that is seen. (Simply nearer to the camera, by a third of a metre, they lay over the wheels)
  vP = p; vM = vec4(s * WIDER, mix(aSideFrom.w, aSideTo.w, t), mix(aFrom.w, aTo.w, t), 0.0); vKind = aKind; vec4 g = clip(p), h = clip(p * (1.0 - min(0.035 / max(-p.y, 0.05), 0.5))); gl_Position = vec4(g.xy, h.z / h.w * g.w, g.w); }`;
const FS = HEAD + FRAME + COMMON + `
in vec3 vP; in vec4 vM; flat in vec4 vKind; layout(location = 0) out vec4 o; uniform float uFade;
float noise(vec2 p) { vec2 i = floor(p), f = p - i; f = f * f * (3.0 - 2.0 * f); return mix(mix(hash12(i), hash12(i + vec2(1, 0)), f.x), mix(hash12(i + vec2(0, 1)), hash12(i + vec2(1, 1)), f.x), f.y); }
void main() { float d = length(vP), v = vM.x, u = vM.y, a = vM.z * uFade, seed = vKind.y * 7.3, px = fwidth(v), away = exp(-d * uHaze.x) * (1.0 - smoothstep(350.0, 700.0, d)); vec3 f; vec2 w = vec2(v * vKind.w, u);
  // fine detail only as long as it is larger than a pixel
  float mm = max(px * vKind.w, fwidth(u)), sm = 1.0 - smoothstep(0.002, 0.006, mm), gm = 1.0 - smoothstep(0.006, 0.02, mm), s1 = 1.0 - smoothstep(0.12, 0.45, px), s2 = 1.0 - smoothstep(0.05, 0.15, px);
  float stones = vKind.x < 2.5 && sm > 0.0 ? mix(0.5, noise(w * 210.0), sm) : 0.5, grit = gm > 0.0 ? mix(0.5, noise(w * vec2(75.0, 60.0) + seed), gm) : 0.5, blot = vKind.x < 3.5 ? noise(vec2(u * 0.9 + seed, 1.7)) : 0.0, lane = v * 5.0 + u * vKind.z * 5.0 + seed;
  float streak = (s1 > 0.0 ? mix(0.5, noise(vec2(lane, u * 0.35)), s1) : 0.5) * 0.6 + (s2 > 0.0 ? mix(0.5, noise(vec2(lane * 3.1, u * 0.9 + 31.0)), s2) : 0.5) * 0.4;
  if (vKind.x < 2.5) { // rubber: denser under the shoulders of the tyre, in streaks along the way, and on the tips of the stones first
    float edge = 1.0 - smoothstep(0.9 - px, 1.02 + px, abs(v) + (grit - 0.5) * 0.12), body = edge * (0.74 + 0.26 * smoothstep(0.35, 0.8, abs(v))) * (0.62 + 0.76 * streak) * (0.8 + 0.4 * blot), k = clamp(a * body, 0.0, 1.0); k = clamp(k + (stones * 0.6 + grit * 0.4 - 0.5) * 1.3 * k * (1.0 - k), 0.0, 1.0); f = mix(vec3(1.0), vec3(0.135, 0.13, 0.13), k * 0.9); }
  else if (vKind.x < 3.5) { float edge = 1.0 - smoothstep(0.75, 1.1, abs(v) + (grit - 0.5) * 0.5), k = clamp(a * edge * (0.45 + 0.9 * streak * grit + 0.3 * blot), 0.0, 1.0); f = mix(vec3(1.0), vec3(0.50, 0.37, 0.25), k); } // torn turf: earth
  else { float bed = 1.0 - smoothstep(0.55, 0.85, abs(v)), ridge = smoothstep(0.6, 0.85, abs(v)) * (1.0 - smoothstep(0.9, 1.18, abs(v))); f = vec3(1.0) + a * (ridge * 0.45 * (0.5 + grit) - bed * vec3(0.40, 0.42, 0.45) * (0.7 + 0.6 * streak)); } // furrow with raised edges
  o = vec4(sqrt(max(mix(vec3(1.0), f, away), 0.0)) * 0.5, 1.0); }`; // the picture holds roots, see squeeze(); blending doubles the product
export class Marks {
  constructor(s) { this.s = s; const { gl } = s; if (!s.printed) this.p = s.program(VS, FS); const make = usage => { const vao = gl.createVertexArray(), vb = gl.createBuffer(); gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, vb); if (usage) gl.bufferData(gl.ARRAY_BUFFER, PART * WORDS * 4, usage); for (let k = 0; k < 5; k++) { gl.vertexAttribPointer(k, 4, gl.FLOAT, false, WORDS * 4, k * 16); gl.vertexAttribDivisor(k, 1); gl.enableVertexAttribArray(k); } gl.bindVertexArray(null); return { vao, vb, n: 0, sent: 0, hasBox: false, lx: 0, ly: 0, lz: 0, hx: 0, hy: 0, hz: 0, cx: 0, cy: 0, cz: 0, rad: 0, d: null }; };
    this.make = () => make(gl.STATIC_DRAW); this.open = make(0); this.head = new Float32Array(WORDS * 256); this.clear(); }
  clear(free = false) { this.parts ??= []; if (free) { const { gl } = this.s; for (const p of this.parts) { gl.deleteVertexArray(p.vao); gl.deleteBuffer(p.vb); } this.parts = []; } else for (const p of this.parts) { p.n = p.sent = 0; p.hasBox = false; } this.at = 0; this.laid = 0; this.wheels = []; this.worn = new Map(); this.time = -1; this.cars = 0; this.count = 0; }
  // how strong a mark is: from how much the tyre slides (metres per second against the ground, about 1 at the edge of grip) and from the ground
  strength(ground, slide) { if (ground === GROUND.ROAD || ground === GROUND.KERB) { const k = Math.min(1, Math.max(0, (slide - 1.05) / 5)); return k < 0.004 ? 0 : (0.12 + 0.78 * k ** 0.6) * (ground === GROUND.KERB ? 0.75 : 1); } return ground === GROUND.GRASS ? 0.45 + 0.5 * Math.min(1, slide / 4) : ground === GROUND.SAND ? 0.7 + 0.3 * Math.min(1, slide / 4) : 0; }
  lay(w, tx, ty, tz, aTo, stx, sty, stz, dist, out, at) { out[at] = w.fx; out[at + 1] = w.fy; out[at + 2] = w.fz; out[at + 3] = w.a; out[at + 4] = w.sx; out[at + 5] = w.sy; out[at + 6] = w.sz; out[at + 7] = w.dist; out[at + 8] = tx; out[at + 9] = ty; out[at + 10] = tz; out[at + 11] = aTo; out[at + 12] = stx; out[at + 13] = sty; out[at + 14] = stz; out[at + 15] = dist; out[at + 16] = w.ground; out[at + 17] = w.id % 97; out[at + 18] = w.across; out[at + 19] = w.half; }
  // a finished strip into the buffers, over the oldest when all are full
  keep(w, tx, ty, tz, aTo, stx, sty, stz, dist) {
    let p = this.parts[this.at]; if (!p) p = this.parts[this.at] = this.make(); p.d ??= new Float32Array(PART * WORDS);
    if (p.n === PART) { this.at = (this.at + 1) % PARTS; p = this.parts[this.at] ??= this.make(); p.d ??= new Float32Array(PART * WORDS); p.n = p.sent = 0; p.hasBox = false; }
    this.lay(w, tx, ty, tz, aTo, stx, sty, stz, dist, p.d, p.n++ * WORDS); this.laid++;
    const fx = w.fx, fy = w.fy, fz = w.fz;
    if (!p.hasBox) { p.hasBox = true; p.lx = p.hx = fx; p.ly = p.hy = fy; p.lz = p.hz = fz; }
    else { if (fx < p.lx) p.lx = fx; if (fx > p.hx) p.hx = fx; if (fy < p.ly) p.ly = fy; if (fy > p.hy) p.hy = fy; if (fz < p.lz) p.lz = fz; if (fz > p.hz) p.hz = fz; }
    if (tx < p.lx) p.lx = tx; if (tx > p.hx) p.hx = tx; if (ty < p.ly) p.ly = ty; if (ty > p.hy) p.hy = ty; if (tz < p.lz) p.lz = tz; if (tz > p.hz) p.hz = tz;
    p.cx = (p.lx + p.hx) * 0.5; p.cy = (p.ly + p.hy) * 0.5; p.cz = (p.lz + p.hz) * 0.5; p.rad = Math.hypot(p.hx - p.lx, p.hy - p.ly, p.hz - p.lz) * 0.5 + 1;
  }
  // follows the wheels; what already lies there (worn, squares of 0.8 m) takes less and less new rubber, so that many laps don't end in black. W: the block of ta.js; time in seconds
  step(W, time) {
    if (!W) return;
    const U = W._u32 ??= new Uint32Array(W.buffer, W.byteOffset, W.length), n = U[0];
    if (!n || n * 24 + 4 > WHEELS) return;
    if (time < this.time - 1) this.clear();
    const other = n !== this.cars, gap = other || time - this.time > 0.6; this.cars = n;
    const dt = Math.max(0, Math.min(0.1, time - this.time)), whole = !(W[1] > 0 && W[1] < 0.999);
    this.time = time; let jumps = 0;
    const wheels = this.wheels, wornMap = this.worn;
    for (let c = 0; c < n; c++) {
      const q = 4 + c * 24, ahx = W[q + 18], ahy = W[q + 20], ahz = -W[q + 19], upx = W[q + 21], upy = W[q + 23], upz = -W[q + 22];
      for (let k = 0; k < 4; k++) {
        const id = c * 4 + k, v = U[q + k * 4 + 3], ground = v >>> 28, px = W[q + k * 4], py = W[q + k * 4 + 2], pz = -W[q + k * 4 + 1];
        let w = wheels[id];
        if (!w) wheels[id] = w = { id, on: false, hasP: false, hasSide: false, px, py, pz, lx: px, ly: py, lz: pz, fx: 0, fy: 0, fz: 0, sx: 0, sy: 0, sz: 0, lsx: 0, lsy: 0, lsz: 0, path: new Float64Array(126), pathN: 0, worn: 0, slide: 0, a1: 0, a: 0, now: 0, peak: 0, was: 0, ground: 0, dist: 0, lastDist: 0, across: 0, half: 0 };
        if (whole) w.slide = (v & 0xfffffff) / 1024;
        let a = this.strength(ground, w.slide);
        if (ground === GROUND.ROAD || ground === GROUND.KERB) {
          const way = Math.min(9, w.hasP ? Math.hypot(px - w.px, py - w.py, pz - w.pz) : 0) + Math.min(8, w.slide) * dt;
          w.a1 += (a - w.a1) * (1 - Math.exp(-way / (a > w.a1 ? 3 : 0.8))); a = w.a1 < 0.012 ? 0 : w.a1;
        } else w.a1 = 0;
        w.px = px; w.py = py; w.pz = pz; w.hasP = true;
        const gox = px - w.lx, goy = py - w.ly, goz = pz - w.lz, far = Math.hypot(gox, goy, goz);
        if (gap || far > 12) { if (!other && far > (gap ? 150 : n > 2 ? 12 : 30)) jumps++; w.on = false; w.lx = px; w.ly = py; w.lz = pz; w.pathN = 0; continue; }
        w.now = a; if (far < 0.12) { if (a > w.peak) w.peak = a; continue; }
        const key = Math.floor(px * 1.25) * 65536 + Math.floor(pz * 1.25), worn = wornMap.get(key) ?? 0;
        w.worn += (worn - w.worn) * 0.35; if (a > 0) wornMap.set(key, worn + a);
        const s = (a > w.peak ? a : w.peak) / (1 + w.worn * 0.3);
        const dl = far || 1, dx = gox / dl, dy = goy / dl, dz = goz / dl;
        const cx = ahy * dz - ahz * dy, cy = ahz * dx - ahx * dz, cz = ahx * dy - ahy * dx;
        const across = Math.min(1, Math.hypot(cx, cy, cz));
        const half = W[q + 16 + (k >> 1)] / 2 * Math.sqrt(1 - across * across) + 0.11 * across;
        const rx = dy * upz - dz * upy, ry = dz * upx - dx * upz, rz = dx * upy - dy * upx, rl = Math.hypot(rx, ry, rz) || 1;
        const stx = rx / rl * half, sty = ry / rl * half, stz = rz / rl * half;
        w.peak = 0;
        if (w.on && w.ground !== ground) {
          this.keep(w, w.lx, w.ly, w.lz, w.was, w.lsx, w.lsy, w.lsz, w.lastDist);
          w.fx = w.lx; w.fy = w.ly; w.fz = w.lz; w.a = w.was; w.sx = w.lsx; w.sy = w.lsy; w.sz = w.lsz; w.dist = w.lastDist;
          this.keep(w, px, py, pz, 0, stx, sty, stz, w.lastDist + far); w.on = false;
        }
        if (!w.on) {
          if (s > 0) { w.on = true; w.fx = w.lx; w.fy = w.ly; w.fz = w.lz; w.a = 0; w.sx = stx; w.sy = sty; w.sz = stz; w.ground = ground; w.dist = 0; w.across = across; w.half = half; w.pathN = 0; w.lastDist = far; }
        } else {
          const chx = px - w.fx, chy = py - w.fy, chz = pz - w.fz, l = Math.hypot(chx, chy, chz) || 1;
          let bend = Math.abs(s - (w.a + (s - w.a) * 0.5)) > 0.16 && l > 0.5 || l > 9;
          if (!bend) {
            const path = w.path, pn = w.pathN;
            for (let pi = 0; pi < pn; pi += 3) {
              const mx = path[pi] - w.fx, my = path[pi + 1] - w.fy, mz = path[pi + 2] - w.fz;
              if (Math.hypot(my * chz - mz * chy, mz * chx - mx * chz, mx * chy - my * chx) / l > 0.018) { bend = true; break; }
            }
          }
          if (bend || w.pathN > 120) {
            this.keep(w, w.lx, w.ly, w.lz, w.was, w.lsx, w.lsy, w.lsz, w.lastDist);
            w.fx = w.lx; w.fy = w.ly; w.fz = w.lz; w.a = w.was; w.sx = w.lsx; w.sy = w.lsy; w.sz = w.lsz; w.dist = w.lastDist; w.pathN = 0; w.across = across; w.half = half;
          } else { const pn = w.pathN; w.path[pn] = w.lx; w.path[pn + 1] = w.ly; w.path[pn + 2] = w.lz; w.pathN = pn + 3; }
          w.lastDist += far;
          if (s <= 0) { this.keep(w, px, py, pz, 0, stx, sty, stz, w.lastDist); w.on = false; }
        }
        w.lx = px; w.ly = py; w.lz = pz; w.was = s; w.lsx = stx; w.lsy = sty; w.lsz = stz; w.hasSide = true;
      }
    }
    if (jumps > n * 2) { this.clear(); this.time = time; this.cars = n; }
  }
  // onto the ground that has just been drawn
  draw(seen) {
    const { s } = this, { gl } = s, L = this.head, wheels = this.wheels; let m = 0;
    for (let i = 0; i < wheels.length; i++) {
      const w = wheels[i];
      if (w && w.on && w.hasSide && m < 256) {
        const go = Math.hypot(w.px - w.lx, w.py - w.ly, w.pz - w.lz);
        this.lay(w, w.px, w.py, w.pz, w.now > w.was ? w.now : w.was, w.lsx, w.lsy, w.lsz, w.lastDist + go, L, m++ * WORDS);
      }
    }
    this.count = 0; if (!m && !this.laid) return;
    gl.useProgram(this.p.p); gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.DST_COLOR, gl.SRC_COLOR, gl.ZERO, gl.ONE); gl.depthMask(false); gl.disable(gl.CULL_FACE);
    const full = this.laid > PART * (PARTS - 6), uFade = this.p.u.uFade, parts = this.parts;
    for (let k = 0; k < parts.length; k++) {
      const p = parts[k]; if (!p.n) continue;
      if (p.sent < p.n) { gl.bindBuffer(gl.ARRAY_BUFFER, p.vb); gl.bufferSubData(gl.ARRAY_BUFFER, p.sent * WORDS * 4, p.d, p.sent * WORDS, (p.n - p.sent) * WORDS); p.sent = p.n; if (p.n === PART) p.d = null; }
      if (!seen(p.cx, p.cy, p.cz, p.rad)) continue;
      // the buffers that come next fade while the present one fills up
      const next = (k - this.at + PARTS) % PARTS, fade = full && next > 0 && next < 5 ? Math.max(0, Math.min(1, (next - (parts[this.at].n / PART)) / 4)) : 1;
      if (fade > 0) { gl.uniform1f(uFade, fade); gl.bindVertexArray(p.vao); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, p.n); this.count += p.n; }
    }
    if (m) { gl.bindBuffer(gl.ARRAY_BUFFER, this.open.vb); gl.bufferData(gl.ARRAY_BUFFER, L, gl.STREAM_DRAW, 0, m * WORDS); gl.uniform1f(uFade, 1); gl.bindVertexArray(this.open.vao); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, m); this.count += m; }
    gl.bindVertexArray(null); gl.disable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(true);
  }
}
