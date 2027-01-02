// Bananas minimal HUD overlays for both New look (original Dreamcast display) and Poster look (Ladder display).
// Loaded lazily only when SimFun words arrive in pic.wheels. Zero cost in non-bananas modes, zero per-frame allocations.
import { SIM_WHEEL_WORDS } from './ta.js';
import { N } from './world.js';

const GLASS = 'c38f617d', LAMPS = '387aa82e';
const OFF_BOOST = 5, OFF_BOOST_OF = 6, OFF_PUSH = 7, OFF_START = 10; // SimFun offsets (engine/sim/sim.h)
// Exact top rim curve of the Dreamcast instrument housing (web/hud.js TOP, in 186x106 housing coords)
const ARC = [
  [10, 51.3], [19, 44.3], [29, 37.1], [41, 29.8], [54, 23.1], [68, 17.0],
  [82, 12.1], [96, 8.5], [110, 6.1], [124, 4.4], [139, 3.3], [154, 2.9], [169, 2.9], [181, 3.1],
];
const BOOST_RGB = [
  [0.24, 0.80, 1.00], // fallback
  [0.24, 0.80, 1.00], // 1: blue drift
  [1.00, 0.58, 0.10], // 2: orange drift
  [1.00, 0.28, 0.78], // 3: pink drift
  [1.00, 0.86, 0.18], // 4: rocket start
  [0.48, 0.96, 1.00], // 5: slipstream sling
];
const VS = `#version 300 es
layout(location=0) in vec2 aPos; layout(location=1) in vec4 aCol; out vec4 vCol;
void main() { vCol = aCol; gl_Position = vec4(aPos.x / 320.0 - 1.0, 1.0 - aPos.y / 240.0, 0.0, 1.0); }`;
const FS = `#version 300 es
precision mediump float; in vec4 vCol; out vec4 o;
void main() { o = vCol; }`;

const clamp = (x, a, b) => x < a ? a : x > b ? b : x;

export class FunHud {
  constructor() {
    this._pf = { boost: 0, boostOf: 0, push: 0, start: 0, frac: 0, fade: 0 };
    this._peakBoost = 0;
    this._prevBoost = 0;
    this._lastOf = 0;
    this._fade = 0;
    this._lastTime = -1;
    // Countdown tracker (3 red lights at 3.10 s, 2.07 s, 1.03 s before green; sweet spot 0.95 s, window 0.60..1.30 s)
    this._lastRed = 0;
    this._redAt = -1;
    this._hint = { show: false, progress: 0, inZone: false, sweet: 0, alpha: 0 };
    // Scratch for New-look HUD scan and geometry batch (zero per-frame alloc)
    this._lampsX = new Float32Array(6);
    this._lampsY = new Float32Array(6);
    this._lampsRx = new Float32Array(6);
    this._lampsRy = new Float32Array(6);
    this._lampsSt = new Int8Array(6);
    this._vbuf = new Float32Array(6 * 1200);
    this._vn = 0;
    this._p0 = [0, 0]; this._p1 = [0, 0]; this._p2 = [0, 0]; this._p3 = [0, 0];
    this._gl = null; this._prog = null; this._vao = null; this._vb = null;
  }

  _playerFun(pic) {
    const W = pic.wheels;
    if (!W || W.length <= 4) return null;
    const U = W._u32 ??= new Uint32Array(W.buffer, W.byteOffset, W.length);
    const sn = U[2], sOff = U[3], fAt = sOff + sn * SIM_WHEEL_WORDS;
    const fw = sn > 0 && fAt < W.length ? U[fAt] : 0;
    if (!fw || fAt + 1 + sn * fw > W.length || fw <= OFF_START) return null;

    let idx = -1;
    const sU = pic.sceneU, sc = pic.scene;
    if (sU && sU[N.PLAYER + 3] === 1) {
      const px = sc[N.PLAYER], py = sc[N.PLAYER + 2], pz = -sc[N.PLAYER + 1];
      let bestD = 16;
      for (let j = 0; j < sn; j++) {
        const o = sOff + j * SIM_WHEEL_WORDS;
        const dx = W[o] - px, dy = W[o + 1] - py, dz = W[o + 2] - pz;
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 < bestD) { bestD = d2; idx = j; }
      }
    }
    if (idx < 0) return null;

    const fb = fAt + 1 + idx * fw;
    const boost = W[fb + OFF_BOOST], bOf = Math.round(W[fb + OFF_BOOST_OF]);
    const push = W[fb + OFF_PUSH], start = W[fb + OFF_START];
    const t = pic.time ?? 0;
    const jumped = this._lastTime >= 0 && (t < this._lastTime - 0.05 || t - this._lastTime > 1.0);
    if (jumped) { this._fade = 0; this._peakBoost = 0; this._prevBoost = 0; this._lastRed = 0; this._redAt = -1; }
    const dt = !jumped && this._lastTime >= 0 && t >= this._lastTime ? Math.min(0.1, t - this._lastTime) : 1 / 60;
    this._lastTime = t;

    if (boost > 0.008) {
      if (bOf !== this._lastOf || boost > this._prevBoost + 0.12 || this._peakBoost < boost) {
        this._peakBoost = Math.max(boost, 0.25);
        this._lastOf = bOf;
      }
      this._fade = Math.min(1, this._fade + dt * 14);
    } else {
      this._fade = Math.max(0, this._fade - dt * 5.5);
      if (this._fade <= 0) this._peakBoost = 0;
    }
    this._prevBoost = boost;

    const pf = this._pf;
    pf.boost = boost; pf.boostOf = bOf || this._lastOf; pf.push = push; pf.start = start;
    pf.frac = this._peakBoost > 0 ? clamp(boost / this._peakBoost, 0, 1) : 0;
    pf.fade = this._fade;
    return pf;
  }

  _trackLights(nRed, hasGreen, time) {
    const h = this._hint;
    if (hasGreen || nRed <= 0) {
      this._lastRed = 0; this._redAt = -1;
      h.show = false; return h;
    }
    const r = Math.min(3, nRed);
    if (r !== this._lastRed || this._redAt < 0 || time < this._redAt || time - this._redAt > 3.5) {
      this._lastRed = r; this._redAt = time;
    }
    const rem = (4 - r) * (31 / 30) - (time - this._redAt);
    if (rem <= 0.44 || rem > 3.16) { h.show = false; return h; }
    h.show = true;
    h.progress = clamp((3.10 - rem) / (3.10 - 0.95), 0, 1.16);
    h.inZone = rem <= 1.30 && rem >= 0.60;
    h.sweet = clamp(1 - Math.abs(rem - 0.95) / 0.35, 0, 1);
    const fadeIn = clamp((3.10 - rem) / 0.22, 0, 1);
    const fadeOut = rem < 0.60 ? clamp((rem - 0.44) / 0.16, 0, 1) : 1;
    h.alpha = fadeIn * fadeOut;
    return h;
  }

  // ---- Poster look ("Ladder" display, called inside Ladder.lay before Ladder.show)
  ladder(L, pic, R, w, h) {
    const pf = this._playerFun(pic);
    if (!pf) return;
    const S = L.inks;

    // 1. Boost bar tucked neatly below speed readout, matching Ladder's FUEL bar grammar
    if (pf.fade > 0.01 && R.speed) {
      const right = w - 64;
      const x0 = right - 310, x1 = right - 124, y0 = h - 42, y1 = h - 28;
      const ink = pf.boostOf === 4 ? S.go : pf.boostOf === 3 ? S.hot : pf.boostOf === 2 ? S.loud : pf.boostOf === 5 ? S.paper : S.soft;
      const bw = x1 - x0, fillW = bw * pf.frac;
      L.bar(2, x0 - 4, y0 - 4, x1 + 4, y1 + 4, S.ink);
      L.bar(3, x0, y0, x1, y1, S.mid);
      if (fillW > 0.5) L.bar(4, x0, y0, x0 + fillW, y1, ink);
      // Crisp quarter ticks in S.ink matching Ladder's graphic style
      for (let i = 1; i < 4; i++) {
        const tx = x0 + bw * (i * 0.25);
        L.bar(4, tx - 1.5, y0, tx + 1.5, y1, S.ink);
      }
    }

    // 2. Countdown rocket-start timing ring around the 3rd lamp (no text!)
    if (R.lights && R.lights.lamps.length >= 3) {
      const lamps = R.lights.lamps;
      let nRed = 0, hasGreen = false;
      for (let i = 0; i < lamps.length; i++) { if (lamps[i] === 1) nRed++; else if (lamps[i] === 2) hasGreen = true; }
      const hint = this._trackLights(nRed, hasGreen, pic.time ?? 0);
      if (hint.show) {
        const n = lamps.length, idx = Math.min(2, n - 1);
        const cx = w / 2 + (idx - (n - 1) / 2) * 150;
        const cy = 290 + (R.lights.y - 96) * 2.25;
        const k = L.k;
        // Cache one crisp ring sprite on Ladder's sheet (2 layers: TOP ring + RIM outline)
        const rn = Math.max(32, Math.round(160 * k)), half = rn * 0.5;
        const m = L.piece('funring' + rn, rn, rn, half, half, layer => {
          const rad = half * 0.84, lw = Math.max(2, rn * 0.055), rim = Math.max(2, rn * 0.032);
          layer(0, g => { g.lineWidth = lw; g.beginPath(); g.arc(0, 0, rad, 0, 7); g.stroke(); });
          layer(1, g => { g.lineWidth = lw + 2 * rim; g.beginPath(); g.arc(0, 0, rad, 0, 7); g.stroke(); });
        });
        const putRing = (rad, col, fade) => {
          const sz = (rad / 0.84) * 2 * k;
          const x = Math.round(cx * k) - sz * 0.5, y = Math.round(cy * k) - sz * 0.5;
          L.lists[2].push(x, y, sz, sz, m.x, m.y, m.w, m.h, S.ink[0], S.ink[1], S.ink[2], fade, 1);
          L.lists[4].push(x, y, sz, sz, m.x, m.y, m.w, m.h, col[0], col[1], col[2], fade, 0);
        };
        const targetR = 72;
        if (hint.inZone) {
          // Bright lock-on ring + 4 bold inward ticks around the 3rd lamp
          const pulse = targetR + 4 * hint.sweet;
          putRing(pulse, hint.sweet > 0.45 ? S.go : S.loud, hint.alpha);
          const tk = 14 + 5 * hint.sweet, off = pulse + 8, col = S.paper;
          L.bar(2, cx - 5, cy - off - tk - 3, cx + 5, cy - off + 3, S.ink);
          L.bar(4, cx - 2.5, cy - off - tk, cx + 2.5, cy - off, col);
          L.bar(2, cx - 5, cy + off - 3, cx + 5, cy + off + tk + 3, S.ink);
          L.bar(4, cx - 2.5, cy + off, cx + 2.5, cy + off + tk, col);
          L.bar(2, cx - off - tk - 3, cy - 5, cx - off + 3, cy + 5, S.ink);
          L.bar(4, cx - off - tk, cy - 2.5, cx - off, cy + 2.5, col);
          L.bar(2, cx + off - 3, cy - 5, cx + off + tk + 3, cy + 5, S.ink);
          L.bar(4, cx + off, cy - 2.5, cx + off + tk, cy + 2.5, col);
        } else {
          // Faint target rim + contracting outer ring approaching it
          putRing(targetR, S.paper, 0.35 * hint.alpha);
          const curR = targetR + (120 - targetR) * Math.max(0, 1 - hint.progress);
          putRing(curR, S.loud, 0.90 * hint.alpha);
        }
      }
    }
  }

  // ---- New look (original Dreamcast display, called right after Renderer.drawOver when !printed)
  _ensureGl(gl) {
    if (this._gl === gl && this._prog) return true;
    const p = gl.createProgram(), sh = [];
    for (const [t, s] of [[gl.VERTEX_SHADER, VS], [gl.FRAGMENT_SHADER, FS]]) {
      const o = gl.createShader(t); gl.shaderSource(o, s); gl.compileShader(o); gl.attachShader(p, o); sh.push(o);
    }
    gl.linkProgram(p);
    for (const o of sh) { gl.detachShader(p, o); gl.deleteShader(o); }
    const vao = gl.createVertexArray(), vb = gl.createBuffer();
    gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, vb);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 24, 0); gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 24, 8); gl.enableVertexAttribArray(1);
    gl.bindVertexArray(null);
    this._gl = gl; this._prog = p; this._vao = vao; this._vb = vb;
    return true;
  }

  _tri(x0, y0, x1, y1, x2, y2, r, g, b, a) {
    let n = this._vn; const v = this._vbuf;
    if (n + 18 > v.length) return;
    v[n] = x0; v[n + 1] = y0; v[n + 2] = r; v[n + 3] = g; v[n + 4] = b; v[n + 5] = a;
    v[n + 6] = x1; v[n + 7] = y1; v[n + 8] = r; v[n + 9] = g; v[n + 10] = b; v[n + 11] = a;
    v[n + 12] = x2; v[n + 13] = y2; v[n + 14] = r; v[n + 15] = g; v[n + 16] = b; v[n + 17] = a;
    this._vn = n + 18;
  }

  _quad(x0, y0, x1, y1, x2, y2, x3, y3, r, g, b, a) {
    this._tri(x0, y0, x1, y1, x2, y2, r, g, b, a);
    this._tri(x0, y0, x2, y2, x3, y3, r, g, b, a);
  }

  _ring(cx, cy, rxIn, ryIn, rxOut, ryOut, r, g, b, a, segs = 36) {
    const step = (Math.PI * 2) / segs;
    let c0 = 1, s0 = 0;
    for (let i = 1; i <= segs; i++) {
      const ang = i * step, c1 = Math.cos(ang), s1 = Math.sin(ang);
      this._quad(
        cx + c0 * rxIn, cy + s0 * ryIn,
        cx + c0 * rxOut, cy + s0 * ryOut,
        cx + c1 * rxOut, cy + s1 * ryOut,
        cx + c1 * rxIn, cy + s1 * ryIn,
        r, g, b, a
      );
      c0 = c1; s0 = s1;
    }
  }

  hud(renderer, pic, own0, n0, own4, n4, own2, n2) {
    const pf = this._playerFun(pic);
    if (!pf) return;

    // Scan HUD records (zero alloc) for instrument panel box and start lamps
    const R = pic.recs, I = pic.idx, C = pic.corners;
    const F = pic.cornersF ?? new Float32Array(C.buffer, C.byteOffset, C.length);
    const tex = renderer.tex;
    let hasGlass = false, gx0 = 0, gx1 = 0, gy0 = 0, gy1 = 0;
    let lampN = 0;
    const lx = this._lampsX, ly = this._lampsY, lrx = this._lampsRx, lry = this._lampsRy, lst = this._lampsSt;

    for (let pass = 0; pass < 3; pass++) {
      const list = pass === 0 ? own0 : pass === 1 ? own4 : own2;
      const len = pass === 0 ? n0 : pass === 1 ? n4 : n2;
      for (let k = 0; k < len; k++) {
        const q = list[k];
        if (!(R[q] >>> 3 & 1)) continue;
        const sheet = tex.get(R[q + 3] * 64 + (R[q + 2] & 63))?.sheet;
        if (sheet !== GLASS && sheet !== LAMPS) continue;
        const at = R[q + 4], cnt = R[q + 5];
        if (cnt < 3) continue;
        let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9, u0 = 1e9, v0 = 1e9;
        for (let i = at, e = at + cnt; i < e; i++) {
          const c = I[i] * 8;
          const x = F[c], y = F[c + 1], u = F[c + 3], v = F[c + 4];
          if (x < x0) x0 = x; if (x > x1) x1 = x;
          if (y < y0) y0 = y; if (y > y1) y1 = y;
          if (u < u0) u0 = u; if (v < v0) v0 = v;
        }
        if (sheet === GLASS && !hasGlass && u0 > 0.25 && v0 > 0.20 && v0 < 0.35 && (x1 - x0) > 60) {
          hasGlass = true; gx0 = x0; gx1 = x1; gy0 = y0; gy1 = y1;
        } else if (sheet === LAMPS && v0 > 0.5 && lampN < 6) {
          lx[lampN] = (x0 + x1) * 0.5;
          ly[lampN] = (y0 + y1) * 0.5;
          lrx[lampN] = (x1 - x0) * 0.5;
          lry[lampN] = (y1 - y0) * 0.5;
          lst[lampN] = u0 < 0.2 ? 2 : u0 < 0.6 ? 1 : 0;
          lampN++;
        }
      }
    }

    this._vn = 0;

    // 1. Curved carbon-bezel boost arc hugging the top rim of the Dreamcast instrument cluster
    if (pf.fade > 0.01 && hasGlass) {
      const sx = (gx1 - gx0) / 186, sy = (gy1 - gy0) / 106;
      const a = pf.fade;
      const col = BOOST_RGB[clamp(pf.boostOf, 0, BOOST_RGB.length - 1)];
      const segs = ARC.length - 1;

      const pt = (idx, lift, out) => {
        const p = ARC[idx];
        const pa = ARC[idx > 0 ? idx - 1 : 0], pb = ARC[idx < segs ? idx + 1 : segs];
        const dx = pb[0] - pa[0], dy = pb[1] - pa[1], il = 1 / (Math.hypot(dx, dy) || 1);
        const nx = dy * il, ny = -dx * il; // outward normal above top rim
        out[0] = gx0 + (p[0] + nx * lift) * sx;
        out[1] = gy0 + (p[1] + ny * lift) * sy;
      };
      const p0 = this._p0, p1 = this._p1, p2 = this._p2, p3 = this._p3;

      // Dark carbon housing strip + metallic rim highlight + dark recessed slot
      for (let i = 0; i < segs; i++) {
        pt(i, 3.0, p0); pt(i, 12.2, p1); pt(i + 1, 12.2, p2); pt(i + 1, 3.0, p3);
        this._quad(p0[0], p0[1], p1[0], p1[1], p2[0], p2[1], p3[0], p3[1], 0.12, 0.11, 0.13, 0.86 * a);
        pt(i, 11.4, p0); pt(i, 12.4, p1); pt(i + 1, 12.4, p2); pt(i + 1, 11.4, p3);
        this._quad(p0[0], p0[1], p1[0], p1[1], p2[0], p2[1], p3[0], p3[1], 0.56, 0.50, 0.52, 0.72 * a);
        pt(i, 4.6, p0); pt(i, 10.4, p1); pt(i + 1, 10.4, p2); pt(i + 1, 4.6, p3);
        this._quad(p0[0], p0[1], p1[0], p1[1], p2[0], p2[1], p3[0], p3[1], 0.05, 0.08, 0.06, 0.90 * a);
      }
      // Glowing boost segments filling from left to right along the arc
      const litF = pf.frac * segs;
      for (let i = 0; i < segs; i++) {
        const share = clamp(litF - i, 0, 1);
        if (share <= 0.01) break;
        pt(i, 5.2, p0); pt(i, 9.8, p1); pt(i + 1, 9.8, p2); pt(i + 1, 5.2, p3);
        // Trim last partial segment smoothly + leave tiny dark divider between LEDs
        const f0 = 0.07, f1 = 0.07 + 0.86 * share;
        const ax = p0[0] + (p3[0] - p0[0]) * f0, ay = p0[1] + (p3[1] - p0[1]) * f0;
        const bx = p1[0] + (p2[0] - p1[0]) * f0, by = p1[1] + (p2[1] - p1[1]) * f0;
        const cx = p1[0] + (p2[0] - p1[0]) * f1, cy = p1[1] + (p2[1] - p1[1]) * f1;
        const dx = p0[0] + (p3[0] - p0[0]) * f1, dy = p0[1] + (p3[1] - p0[1]) * f1;
        this._quad(ax, ay, bx, by, cx, cy, dx, dy, col[0], col[1], col[2], 0.95 * a);
        // Bright hot inner core
        pt(i, 6.6, p0); pt(i, 8.4, p1); pt(i + 1, 8.4, p2); pt(i + 1, 6.6, p3);
        const ex = p0[0] + (p3[0] - p0[0]) * f0, ey = p0[1] + (p3[1] - p0[1]) * f0;
        const fx = p1[0] + (p2[0] - p1[0]) * f0, fy = p1[1] + (p2[1] - p1[1]) * f0;
        const gx = p1[0] + (p2[0] - p1[0]) * f1, gy = p1[1] + (p2[1] - p1[1]) * f1;
        const hx = p0[0] + (p3[0] - p0[0]) * f1, hy = p0[1] + (p3[1] - p0[1]) * f1;
        this._quad(ex, ey, fx, fy, gx, gy, hx, hy, Math.min(1, col[0] + 0.35), Math.min(1, col[1] + 0.35), Math.min(1, col[2] + 0.35), 0.78 * a);
      }
    }

    // 2. Countdown rocket-start timing ring around the 3rd start lamp (no text!)
    if (lampN >= 3) {
      // Insertion sort lamps left-to-right (max 6)
      for (let i = 1; i < lampN; i++) {
        const tx = lx[i], ty = ly[i], trx = lrx[i], try_ = lry[i], tst = lst[i];
        let j = i - 1;
        while (j >= 0 && lx[j] > tx) {
          lx[j + 1] = lx[j]; ly[j + 1] = ly[j]; lrx[j + 1] = lrx[j]; lry[j + 1] = lry[j]; lst[j + 1] = lst[j]; j--;
        }
        lx[j + 1] = tx; ly[j + 1] = ty; lrx[j + 1] = trx; lry[j + 1] = try_; lst[j + 1] = tst;
      }
      let nRed = 0, hasGreen = false;
      for (let i = 0; i < lampN; i++) { if (lst[i] === 1) nRed++; else if (lst[i] === 2) hasGreen = true; }
      const hint = this._trackLights(nRed, hasGreen, pic.time ?? 0);
      if (hint.show) {
        const idx = Math.min(2, lampN - 1);
        const cx = lx[idx], cy = ly[idx], rx = lrx[idx], ry = lry[idx];
        const a = hint.alpha;
        if (hint.inZone) {
          const s = hint.sweet, sc = 1.06 + 0.06 * s;
          // Soft warm halo + bright gold-green lock-on ring + 4 crisp inward ticks
          this._ring(cx, cy, rx * (sc - 0.08), ry * (sc - 0.08), rx * (sc + 0.24), ry * (sc + 0.24), 1.0, 0.88, 0.22, 0.30 * a);
          this._ring(cx, cy, rx * (sc - 0.05), ry * (sc - 0.05), rx * (sc + 0.11), ry * (sc + 0.11), 0.72 + 0.28 * s, 1.0, 0.26 + 0.30 * s, 0.96 * a);
          const tk = 0.24 + 0.08 * s, o0 = sc + 0.15, o1 = o0 + tk, hw = 0.06;
          this._quad(cx - rx * hw, cy - ry * o1, cx + rx * hw, cy - ry * o1, cx + rx * hw, cy - ry * o0, cx - rx * hw, cy - ry * o0, 1, 0.96, 0.72, 0.95 * a);
          this._quad(cx - rx * hw, cy + ry * o0, cx + rx * hw, cy + ry * o0, cx + rx * hw, cy + ry * o1, cx - rx * hw, cy + ry * o1, 1, 0.96, 0.72, 0.95 * a);
          this._quad(cx - rx * o1, cy - ry * hw, cx - rx * o0, cy - ry * hw, cx - rx * o0, cy + ry * hw, cx - rx * o1, cy + ry * hw, 1, 0.96, 0.72, 0.95 * a);
          this._quad(cx + rx * o0, cy - ry * hw, cx + rx * o1, cy - ry * hw, cx + rx * o1, cy + ry * hw, cx + rx * o0, cy + ry * hw, 1, 0.96, 0.72, 0.95 * a);
        } else {
          // Subtle target ring around 3rd lamp bezel + contracting outer timing ring
          this._ring(cx, cy, rx * 1.02, ry * 1.02, rx * 1.12, ry * 1.12, 1.0, 0.94, 0.80, 0.34 * a);
          const cur = 1.07 + (2.00 - 1.07) * Math.max(0, 1 - hint.progress);
          this._ring(cx, cy, rx * (cur - 0.05), ry * (cur - 0.05), rx * (cur + 0.06), ry * (cur + 0.06), 1.0, 0.82, 0.24, 0.88 * a);
        }
      }
    }

    if (!this._vn) return;
    const gl = renderer.gl;
    this._ensureGl(gl);
    gl.useProgram(this._prog);
    gl.bindVertexArray(this._vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this._vb);
    gl.bufferData(gl.ARRAY_BUFFER, this._vbuf, gl.STREAM_DRAW, 0, this._vn);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
    gl.depthMask(false);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.drawArrays(gl.TRIANGLES, 0, this._vn / 6);
    gl.disable(gl.BLEND);
    gl.depthMask(true);
    gl.bindVertexArray(null);
    renderer.stats.draws++;
  }
}
