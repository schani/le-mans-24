// The reader of the polygon stream in JavaScript: reference for engine/ta.cpp (verify/lists.mjs), and in use where the original runs in the interpreter (verify.wasm).
import { AT, H, SIZE } from '../web/ta.js'; import { VRAM } from '../web/engine.js';
const EOL_IRQ = [7, 8, 9, 10, 21];
export class TA {
  constructor() { this.f = new Float32Array(1 << 20); this.reset(); }
  // lists[t]: draw records { pcw, isp, tsp, tcw, first, count } (triangle strips); vertices are 10 floats: x y z u v base(r8g8b8a8 bits) offset ...
  reset() { this.lists = [[], [], [], [], []]; this.nv = 0; this.type = -1; this.poly = null; this.strip = 0; this.skip = 0; this.bytes = 0; this.newStrip = true; }
  // returns a bit mask of list-complete interrupts
  feed(u32, f32, p, n) { let irq = 0; const o = this.out ??= new Float32Array(4 << 20), ou = this.outU ??= new Uint32Array(o.buffer); this.bytes += n * 4;
    for (let i = p, e = p + n; i < e;) { const pcw = u32[i], para = pcw >>> 29;
      if (para === 0) { if (this.type < 0) this.type = pcw >>> 24 & 7; if (this.type < 5) irq |= 1 << EOL_IRQ[this.type]; this.type = -1; this.poly = null; i += 8; continue; }
      if (para === 1 || para === 2) { i += 8; continue; }
      if (para === 4 || para === 5) { if (this.type < 0) this.type = pcw >>> 24 & 7; const vol = pcw >>> 6 & 1, col = pcw >>> 4 & 3, tex = pcw >>> 3 & 1, off = pcw >>> 2 & 1; const mod = this.type === 1 || this.type === 3;
        let len = 8; if (para === 4 && !mod) { if (col === 2 && (vol || (tex && off))) len = 16; } const P = { pcw, isp: u32[i + 1], tsp: u32[i + 2], tcw: u32[i + 3], sprite: para === 5, mod, vol, col, tex, off, uv16: pcw & 1, first: this.nv, count: 0, strips: [] };
        if (!mod && para === 4 && col === 2) { const q = i + (len === 16 && !vol ? 8 : 4); P.face = [f32[q], f32[q + 1], f32[q + 2], f32[q + 3]]; if (tex && off && !vol) P.faceOff = [f32[i + 12], f32[i + 13], f32[i + 14], f32[i + 15]]; this.face = P.face; this.faceOff = P.faceOff ?? this.faceOff; } else if (col === 3) { P.face = this.face; P.faceOff = this.faceOff; }
        if (P.sprite) { P.base = u32[i + 4]; P.offs = u32[i + 5]; } this.poly = P; this.newStrip = true; this.lists[this.type].push(P); i += len; continue; }
      if (para === 7) { const P = this.poly; if (!P) { i += 8; continue; }
        if (P.mod) { P.tri ??= []; for (let k = 1; k < 10; k++) P.tri.push(f32[i + k]); i += 16; continue; }
        if (P.sprite) { this.sprite(P, u32, f32, i, o, ou); i += 16; continue; }
        const len = P.vol ? (P.tex ? 16 : 8) : P.col === 1 && P.tex ? 16 : 8; const v = this.nv * 8; if (this.newStrip) { P.strips.push(this.nv); this.newStrip = false; }
        o[v] = f32[i + 1]; o[v + 1] = f32[i + 2]; o[v + 2] = f32[i + 3]; let base, offs = 0;
        if (P.tex) { if (P.uv16) { const w = u32[i + 4]; half[0] = w & 0xffff0000; o[v + 3] = hf[0]; half[0] = w << 16; o[v + 4] = hf[0]; } else { o[v + 3] = f32[i + 4]; o[v + 4] = f32[i + 5]; } }
        if (P.col === 0) { base = u32[i + 6]; offs = P.tex ? u32[i + 7] : 0; } else if (P.col === 1) { base = P.tex ? pack(f32, i + 8) : pack(f32, i + 4); offs = P.tex ? pack(f32, i + 12) : 0; }
        else { const fc = P.face ?? [1, 1, 1, 1], q = f32[i + 6]; base = packI(fc, q); offs = P.off && P.faceOff ? packI(P.faceOff, f32[i + 7]) : 0; }
        ou[v + 5] = base; ou[v + 6] = offs; this.nv++; P.count++; if (pcw & 0x10000000) { this.newStrip = true; P.strips.push(~this.nv); } i += len; continue; }
      i += 8; }
    return irq; }
  // words of the parameter starting with control word `pcw`
  static size(pcw, ta) { const para = pcw >>> 29; if (para === 7) { const P = ta.poly; return !P ? 8 : P.mod || P.sprite ? 16 : P.vol ? (P.tex ? 16 : 8) : P.col === 1 && P.tex ? 16 : 8; } if (para !== 4) return 8; const t = ta.type < 0 ? pcw >>> 24 & 7 : ta.type; if (t === 1 || t === 3) return 8; return (pcw >>> 4 & 3) === 2 && (pcw >>> 6 & 1 || (pcw & 0xc) === 0xc) ? 16 : 8; }
  sprite(P, u32, f32, i, o, ou) { const A = [f32[i + 1], f32[i + 2], f32[i + 3]], B = [f32[i + 4], f32[i + 5], f32[i + 6]], C = [f32[i + 7], f32[i + 8], f32[i + 9]], Dx = f32[i + 10], Dy = f32[i + 11];
    const det = (B[0] - A[0]) * (C[1] - A[1]) - (B[1] - A[1]) * (C[0] - A[0]); const s = ((Dx - A[0]) * (C[1] - A[1]) - (Dy - A[1]) * (C[0] - A[0])) / det, t = ((B[0] - A[0]) * (Dy - A[1]) - (B[1] - A[1]) * (Dx - A[0])) / det; const mix = (a, b, c) => a + s * (b - a) + t * (c - a);
    const uv = k => { half[0] = u32[i + 13 + k] & 0xffff0000; const u = hf[0]; half[0] = u32[i + 13 + k] << 16; return [u, hf[0]]; }; const ua = P.tex ? uv(0) : [0, 0], ub = P.tex ? uv(1) : [0, 0], uc = P.tex ? uv(2) : [0, 0];
    const V = [[A, ua], [B, ub], [[Dx, Dy, mix(A[2], B[2], C[2])], [mix(ua[0], ub[0], uc[0]), mix(ua[1], ub[1], uc[1])]], [C, uc]]; P.strips.push(this.nv); for (const k of [0, 1, 3, 2]) { const v = this.nv * 8; o.set(V[k][0], v); o.set(V[k][1], v + 3); ou[v + 5] = P.base; ou[v + 6] = P.offs; this.nv++; P.count++; } P.strips.push(~this.nv); }
}
const half = new Uint32Array(1), hf = new Float32Array(half.buffer);
const c8 = x => x <= 0 ? 0 : x >= 1 ? 255 : (x * 255 + 0.5) | 0;
const pack = (f, i) => (c8(f[i]) << 24 | c8(f[i + 1]) << 16 | c8(f[i + 2]) << 8 | c8(f[i + 3])) >>> 0;
const packI = (c, q) => { q = q < 0 ? 0 : q > 1 ? 1 : q; return (c8(c[0]) << 24 | c8(c[1] * q) << 16 | c8(c[2] * q) << 8 | c8(c[3] * q)) >>> 0; };
// the same block of memory as Lists.write in web/ta.js, from this reader's lists
TA.prototype.write = function (b) { const e = this.e, w = new Uint32Array(b.buffer, b.byteOffset, SIZE >> 2), f = new Float32Array(w.buffer, w.byteOffset, w.length), regs = e.win(0xa05f8000), at = (e.u32[regs + 0x20 >> 2] & 0xf00000) + ((e.u32[regs + 0x8c >> 2] >>> 3 & 0x1fffff) << 2) & 0x7ff000; b.set(e.u8.subarray(regs, regs + 0x2000), AT.REGS); b.set(e.u8.subarray(VRAM + 0x1000000 + at, VRAM + 0x1002000 + at), AT.PARAM); w[H.PARAM] = at; w[H.CORNERS] = this.nv; let r = AT.RECS >> 2, m = 0, v = 0; const out = this.out ?? new Float32Array(0);
  this.lists.forEach((L, t) => { w[H.N + t] = L.length; for (const P of L) { w.set([(P.pcw & 0xf8ffffff | t << 24) >>> 0, P.isp, P.tsp, P.tcw, m, 0, v, 0], r); if (P.mod) { const T = P.tri ?? []; f.set(T, (AT.VOLUME >> 2) + v * 9); w[r + 7] = T.length / 9; v += T.length / 9; } else { const m0 = m; let z = 0; P.strips.forEach((a, s) => { if (a < 0) return; const e = s + 1 < P.strips.length ? ~P.strips[s + 1] : P.first + P.count; for (let i = a; i + 2 < e; i++) { const odd = i - a & 1; for (const c of [odd ? i + 1 : i, odd ? i : i + 1, i + 2]) { w[(AT.IDX >> 2) + m++] = c; z += out[c * 8 + 2]; } } }); w[r + 5] = m - m0; f[r + 8] = m > m0 ? z / (m - m0) : 0; } r += 12; } }); w[H.INDICES] = m; w[H.VOLUME] = v; f.set(out.subarray(0, this.nv * 8), AT.CORNERS >> 2); };
// Let engine `e` use this reader (instead of the engine's own); returns it.
export function useReader(e) { const d = e.device, ta = new TA(); ta.e = e; let dq = null; d.direct = p => { const q = dq ??= []; for (let i = 0; i < 8; i++) q.push(e.u32[(p >> 2) + i]); const u = new Uint32Array(q), n = TA.size(u[0], ta); if (q.length < n) return; dq = null; const bits = ta.feed(u, new Float32Array(u.buffer), 0, u.length); if (d.ta === ta) d.pending |= bits; }; if (!d.ta) { d.ta = ta; d.feed = (p, words) => { d.pending |= ta.feed(e.u32, e.f32, p >> 2, words); }; } return ta; }
// Let the native engine read with engine/ta.cpp as always and with this reader too; returns this reader
export function mirror(e) { const R = useReader(e), d = e.device, reset = d.ta.reset.bind(d.ta), feed = d.feed.bind(d); e.u32[e.x.taMirror.value >> 2] = 1; d.ta.reset = () => { reset(); R.reset(); }; d.feed = (p, words) => { R.feed(e.u32, e.f32, p >> 2, words); feed(p, words); }; return R; }
