// Wild plants beside the track: tall grass, flowers, ferns, reeds and shrubs, as real leaves and petals. The game has none of them; there its ground is a flat green picture.
// They grow where nobody mows: at the feet of the guard rails, behind them, on slopes; on the grass next to the road only low ones, in patches. Every circuit has a flora of its own.
// Nothing is worked out while the track is loaded: the ground is divided into squares, and what grows in a square is decided when the camera first comes near it, always in the same way.
import { PLACE, SKYMAP, HAZE, SHADOW, LIGHT } from './glsl.js'; import { VOLUME } from './surround.js'; import { F, BEAMS } from './shaders.js';
const SQ = 16, WORDS = 8, STEP = 0.72, REACH = 250; // metres: side of a square; numbers for each plant; metres: distance between two places where something may grow; up to where plants are drawn
// The farther away, the fewer stems of a plant, but wider ones: as much of the ground stays covered, so a meadow looks the same from everywhere. Nothing ever grows: a stem that comes in has its full height, and gets its width.
// keepAt: the largest share of the stems at a distance (in the shader every plant has a share of its own, so that no line of change runs along with the camera); RINGS: distances with an amount of stems each
export const RINGS = [[0, 16], [16, 30], [30, 52], [52, 85], [85, 140], [140, REACH + 12]], COARSE = 85;
const keepAt = d => Math.min(1, 11 / Math.max(d, 1));
// ---- the forms. Corners: place on the middle line of a leaf (metres), offset from there to its rim, normal, colour, part (0 blade or stem, 1 petal, 2 middle of a flower, 3 dry, 4 broad leaf) + rank (0…1: the higher, the earlier it goes with the distance)
const random = seed => () => (seed = Math.imul(seed ^ seed >>> 15, 0x2c1b3c6d) + 0x9e3779b9 | 0, ((seed ^ seed >>> 13) >>> 8 & 0xffff) / 65536);
const hex = h => [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16));
const G0 = hex('2c4218'), G1 = hex('6f8a34'), G2 = hex('97a44c'), DRY = hex('c2ab6a'), DRY1 = hex('e0cf98'), DEEP = hex('1f3314'), FRESH = hex('5d8a2e');
const C_REED0 = hex('d9cba6'), C_REED1 = hex('fbf4e2'), C_UMBEL = hex('f7f7ea'), C_POPPY = hex('e8260f'), C_POPPYH = hex('1c1210'), C_DAISY = hex('fbfaf2'), C_DAISYH = hex('f0b818'), C_BUTTER = hex('ffd21a');
const C_LUP0 = hex('6a3fc0'), C_LUP1 = hex('d05fb4'), C_LUP2 = hex('f0dcf4'), C_LAV0 = hex('5a6b4c'), C_LAV1 = hex('8b9a78'), C_LAV2 = hex('6b4fc4'), C_LAV3 = hex('a48be6'), C_LAV4 = hex('4c5c42'), C_LAV5 = hex('8c9a78');
const C_GOLD0 = hex('d99a10'), C_GOLD1 = hex('ffd83a'), C_LILY0 = hex('c4101c'), C_LILY1 = hex('ff3a2a'), C_LILY2 = hex('d61f24'), C_LILY3 = hex('ff7a5a');
const C_SHRUB0 = hex('4a3826'), C_SHRUB1 = hex('5a4a30'), C_BROOM = hex('ffcf1c'), C_STONE = hex('9a9184');
const SHRUB_B = [0, 1.9, 3.14, 4.4], STONE_R = [0.15, 0.135, 0.07], STONE_Y = [-0.02, 0.055, 0.1];
class Form {
  constructor(seed, coarse, fl, by, vBase, triRank, triIdx) {
    this.coarse = coarse; this.rnd = random(seed); this.rank = 0; this.part = this.base = 0;
    this.fl = fl; this.by = by; this.vBase = vBase; this.vLen = 0;
    this.triRank = triRank; this.triIdx = triIdx; this.tLen = 0;
  }
  put(px, py, pz, ox, oy, oz, nx, ny, nz, cr, cg, cb) {
    const idx = this.vLen++, vi = this.vBase + idx, f = vi * 11, b = vi * 44, fl = this.fl, by = this.by;
    fl[f] = px; fl[f + 1] = py; fl[f + 2] = pz; fl[f + 3] = ox; fl[f + 4] = oy; fl[f + 5] = oz; fl[f + 6] = nx; fl[f + 7] = ny; fl[f + 8] = nz;
    let r = Math.round(cr), g = Math.round(cg), bl = Math.round(cb);
    by[b + 36] = r < 0 ? 0 : r > 255 ? 255 : r; by[b + 37] = g < 0 ? 0 : g > 255 ? 255 : g; by[b + 38] = bl < 0 ? 0 : bl > 255 ? 255 : bl; by[b + 39] = 0;
    fl[f + 10] = this.part + (this.rank < 0.999 ? this.rank : 0.999);
    return idx;
  }
  face(a, b, c) { const t = this.tLen++, o = t * 3; this.triRank[t] = this.rank; this.triIdx[o] = a; this.triIdx[o + 1] = b; this.triIdx[o + 2] = c; }
  // coarse: the same plant for places so far away that a leaf is a few points of the picture high: one triangle for each leaf, three for each flower
  // a leaf like a ribbon: from (px,py,pz), bent over towards direction a, h high, w half as wide as it is; belly: where it is widest (0 at the foot)
  blade(px, py, pz, a, lean, h, w, c0r, c0g, c0b, c1r, c1g, c1b, segs = 2, belly = 0, drop = 0.2, out) {
    const dx = Math.cos(a), dz = Math.sin(a), b = a + (this.rnd() - 0.5) * 1.6 + 1.57, sx = Math.cos(b), sz = Math.sin(b);
    let l0 = -1, l1 = -1;
    if (this.coarse) { segs = 1; if (belly) w *= 0.8; belly = 0; }
    for (let k = 0; k <= segs; k++) {
      const t = k / segs, tt = t * t, qx = px + dx * lean * h * tt, qy = py + h * (t - drop * lean * tt), qz = pz + dz * lean * h * tt;
      const nx0 = dx * -lean * t + 0.0, nz0 = dz * -lean * t, nl = Math.hypot(nx0, 1, nz0) || 1, nx = nx0 / nl, ny = 1 / nl, nz = nz0 / nl;
      const cr = c0r + (c1r - c0r) * t, cg = c0g + (c1g - c0g) * t, cb = c0b + (c1b - c0b) * t;
      const wide = belly ? Math.max(0.12, 1 - ((t - belly) / (t < belly ? belly : 1 - belly)) ** 2) : 1 - t * 0.55;
      if (k === segs) { const e = this.put(qx, qy, qz, 0, 0, 0, nx, ny, nz, cr, cg, cb); this.face(l0, l1, e); }
      else {
        const ww = w * wide, ox = sx * ww, oz = sz * ww;
        const n0 = this.put(qx, qy, qz, -ox, -0, -oz, nx, ny, nz, cr, cg, cb);
        const n1 = this.put(qx, qy, qz, ox, 0, oz, nx, ny, nz, cr, cg, cb);
        if (l0 >= 0) { this.face(l0, l1, n1); this.face(l0, n1, n0); }
        l0 = n0; l1 = n1;
      }
    }
    if (out) { out[0] = px + dx * lean * h; out[1] = py + h * (1 - drop * lean); out[2] = pz + dz * lean * h; }
  }
  // a flower seen from above: n petals around (qx,qy,qz), tilted towards (tx,ty,tz)
  petals(qx, qy, qz, tx, ty, tz, r, n, cr, cg, cb, width = 0.8, cup = 0, turn = 0) {
    if (this.coarse) { width = Math.min(1, width) * 0.9; n = 3; }
    const ul = Math.hypot(tx, ty, tz) || 1, ux = tx / ul, uy = ty / ul, uz = tz / ul;
    const xx0 = uy * 1 - uz * 0.1, xy0 = uz * 0.3 - ux * 1, xz0 = ux * 0.1 - uy * 0.3, xl = Math.hypot(xx0, xy0, xz0) || 1, xx = xx0 / xl, xy = xy0 / xl, xz = xz0 / xl;
    const zx = uy * xz - uz * xy, zy = uz * xx - ux * xz, zz = ux * xy - uy * xx;
    this.part = 1;
    const c8r = cr * 0.8, c8g = cg * 0.8, c8b = cb * 0.8, ur = cup * r;
    for (let i = 0; i < n; i++) {
      const a = turn + i / n * 6.283, e = width * 3.1416 / n, ca = Math.cos(a), sa = Math.sin(a);
      const nnx0 = ux + (xx * ca + zx * sa) * -cup, nny0 = uy + (xy * ca + zy * sa) * -cup, nnz0 = uz + (xz * ca + zz * sa) * -cup, nnl = Math.hypot(nnx0, nny0, nnz0) || 1;
      const nnx = nnx0 / nnl, nny = nny0 / nnl, nnz = nnz0 / nnl;
      const k = 0.88 + 0.12 * ((i * 7) % 3) / 2, dr = cr * k, dg = cg * k, db = cb * k;
      const m = this.put(qx, qy, qz, 0, 0, 0, ux, uy, uz, c8r, c8g, c8b);
      const b1 = a - e, c1 = Math.cos(b1) * r, s1 = Math.sin(b1) * r, b2 = a + e, c2 = Math.cos(b2) * r, s2 = Math.sin(b2) * r;
      const v1 = this.put(qx, qy, qz, xx * c1 + zx * s1 + ux * ur, xy * c1 + zy * s1 + uy * ur, xz * c1 + zz * s1 + uz * ur, nnx, nny, nnz, dr, dg, db);
      const v2 = this.put(qx, qy, qz, xx * c2 + zx * s2 + ux * ur, xy * c2 + zy * s2 + uy * ur, xz * c2 + zz * s2 + uz * ur, nnx, nny, nnz, dr, dg, db);
      this.face(m, v1, v2);
    }
    this.part = this.base;
  }
  heart(qx, qy, qz, tx, ty, tz, r, cr, cg, cb, n = 4) {
    if (this.coarse) return;
    const ul = Math.hypot(tx, ty, tz) || 1, ux = tx / ul, uy = ty / ul, uz = tz / ul;
    const xx0 = uy * 1 - uz * 0.1, xy0 = uz * 0.3 - ux * 1, xz0 = ux * 0.1 - uy * 0.3, xl = Math.hypot(xx0, xy0, xz0) || 1, xx = xx0 / xl, xy = xy0 / xl, xz = xz0 / xl;
    const zx = uy * xz - uz * xy, zy = uz * xx - ux * xz, zz = ux * xy - uy * xx;
    this.part = 2;
    const px = qx + ux * 0.006, py = qy + uy * 0.006, pz = qz + uz * 0.006;
    let g0 = 0, gp = 0;
    for (let i = 0; i < n; i++) {
      const a = i / n * 6.283, c = Math.cos(a) * r, s = Math.sin(a) * r;
      const vi = this.put(px, py, pz, xx * c + zx * s, xy * c + zy * s, xz * c + zz * s, ux, uy, uz, cr, cg, cb);
      if (i === 0) g0 = vi; else if (i > 1) this.face(g0, gp, vi);
      gp = vi;
    }
    this.part = this.base;
  }
}
const _tip = [0, 0, 0], _stPx = new Float64Array(22), _stPy = new Float64Array(22), _stPz = new Float64Array(22);
// n stems, spread over a circle; each with a rank of its own
const stems = (f, n, spread, make, from = 0) => { for (let i = 0; i < n; i++) { f.rank = from + (1 - from) * ((i * 0.618 + 0.05) % 1); const a = f.rnd() * 6.283, r = spread * Math.sqrt(f.rnd()); make(r * Math.cos(a), -0.02, r * Math.sin(a), a + (f.rnd() - 0.5) * 2, i); } };
const leaves = (f, n, spread, h, w, c0 = G0, c1 = G1, lean = 0.7) => stems(f, n, spread, (px, py, pz, a) => { const ln = lean * (0.4 + f.rnd()), hh = h * (0.6 + 0.6 * f.rnd()), t = f.rnd() * 0.6; f.blade(px, py, pz, a, ln, hh, w, c0[0], c0[1], c0[2], c1[0] + (G2[0] - c1[0]) * t, c1[1] + (G2[1] - c1[1]) * t, c1[2] + (G2[2] - c1[2]) * t); });
const KINDS = {
  grass: f => { leaves(f, 15, 0.16, 0.5, 0.0045); stems(f, 5, 0.12, (px, py, pz, a) => { const h = 0.6 + 0.3 * f.rnd(); f.blade(px, py, pz, a, 0.25, h, 0.0022, G1[0], G1[1], G1[2], DRY[0], DRY[1], DRY[2], 2, 0, 0.2, _tip); f.part = 3; f.blade(_tip[0], _tip[1] - 0.02, _tip[2], a, 0.5, 0.15, 0.008, DRY[0], DRY[1], DRY[2], DRY1[0], DRY1[1], DRY1[2], 2, 0.4, 0.2); f.part = 0; }, 0.1); },
  weed: f => { leaves(f, 13, 0.09, 0.15, 0.005, G0, FRESH, 1.3); },
  reed: f => { stems(f, 17, 0.22, (px, py, pz, a) => { const ln = 0.55 + 0.7 * f.rnd(), hh = 1.0 + 0.5 * f.rnd(), t = f.rnd(); f.blade(px, py, pz, a, ln, hh, 0.0075, G0[0], G0[1], G0[2], G2[0] + (DRY[0] - G2[0]) * t, G2[1] + (DRY[1] - G2[1]) * t, G2[2] + (DRY[2] - G2[2]) * t, 3, 0, 0.35); }); stems(f, 6, 0.14, (px, py, pz, a) => { f.blade(px, py, pz, a, 0.16, 1.45 + 0.45 * f.rnd(), 0.004, G1[0], G1[1], G1[2], DRY[0], DRY[1], DRY[2], 2, 0, 0.2, _tip); const qx = _tip[0], qy = _tip[1], qz = _tip[2]; f.part = 3; for (let k = 0; k < 4; k++) f.blade(qx, qy - 0.05 - 0.03 * k, qz, a + (k - 1.5) * 0.22, 1.1 + 0.25 * k, 0.26, 0.017, C_REED0[0], C_REED0[1], C_REED0[2], C_REED1[0], C_REED1[1], C_REED1[2], 2, 0.4, 0.55); f.part = 0; }); },
  dock: f => { f.base = f.part = 4; stems(f, 3, 0.12, (px, py, pz, a) => { const h = 0.5 + 0.35 * f.rnd(); f.blade(px, py, pz, a, 0.12, h, 0.006, DEEP[0], DEEP[1], DEEP[2], G0[0], G0[1], G0[2]); for (let k = 0; k < 7; k++) { const t = (k + 0.6) / 7; f.blade(px, h * t, pz, a + k * 2.4, 1.5, 0.17 * (1.25 - t * 0.7), 0.036 * (1.2 - t * 0.7), DEEP[0], DEEP[1], DEEP[2], G0[0] + (FRESH[0] - G0[0]) * t, G0[1] + (FRESH[1] - G0[1]) * t, G0[2] + (FRESH[2] - G0[2]) * t, 2, 0.45, 0.35); } }); },
  umbel: f => { stems(f, 4, 0.16, (px, py, pz, a) => { const h = 0.75 + 0.35 * f.rnd(); f.blade(px, py, pz, a, 0.12, h, 0.0045, G0[0], G0[1], G0[2], G1[0], G1[1], G1[2], 2, 0, 0.2, _tip); const qx = _tip[0], qy = _tip[1], qz = _tip[2]; for (let k = 0; k < 6; k++) { const b = k * 1.05 + a, r = k ? 0.075 : 0, cb = Math.cos(b), sb = Math.sin(b), ex = qx + cb * r, ey = qy + 0.05 - 0.015 * (k & 1), ez = qz + sb * r; f.blade(qx, qy - 0.06, qz, b, k ? 0.7 : 0, 0.1, 0.002, G1[0], G1[1], G1[2], G1[0], G1[1], G1[2]); f.petals(ex, ey, ez, cb * 0.3 * (k ? 1 : 0), 1, sb * 0.3 * (k ? 1 : 0), 0.036, 5, C_UMBEL[0], C_UMBEL[1], C_UMBEL[2], 0.72, 0, k); } for (let k = 0; k < 3; k++) f.blade(px, h * (0.15 + 0.2 * k), pz, a + k * 2.2, 1.4, 0.18, 0.02, G0[0], G0[1], G0[2], G1[0], G1[1], G1[2], 2, 0.4, 0.2); }); },
  poppy: f => { leaves(f, 7, 0.14, 0.24, 0.006); stems(f, 6, 0.17, (px, py, pz, a) => { const ln = 0.3 * f.rnd(), hh = 0.38 + 0.25 * f.rnd(); f.blade(px, py, pz, a, ln, hh, 0.0028, G0[0], G0[1], G0[2], G1[0], G1[1], G1[2], 2, 0, 0.2, _tip); const tx = Math.cos(a) * 0.6, tz = Math.sin(a) * 0.6; f.petals(_tip[0], _tip[1], _tip[2], tx, 1, tz, 0.042, 4, C_POPPY[0], C_POPPY[1], C_POPPY[2], 1.15, 0.45, a); f.heart(_tip[0], _tip[1], _tip[2], tx, 1, tz, 0.012, C_POPPYH[0], C_POPPYH[1], C_POPPYH[2]); }); },
  daisy: f => { leaves(f, 8, 0.12, 0.17, 0.007); stems(f, 6, 0.17, (px, py, pz, a) => { const ln = 0.3 * f.rnd(), hh = 0.3 + 0.2 * f.rnd(); f.blade(px, py, pz, a, ln, hh, 0.0024, G0[0], G0[1], G0[2], G1[0], G1[1], G1[2], 2, 0, 0.2, _tip); const tx = Math.cos(a) * 0.7, tz = Math.sin(a) * 0.7; f.petals(_tip[0], _tip[1], _tip[2], tx, 1, tz, 0.03, 9, C_DAISY[0], C_DAISY[1], C_DAISY[2], 0.8, 0, a); f.heart(_tip[0], _tip[1], _tip[2], tx, 1, tz, 0.011, C_DAISYH[0], C_DAISYH[1], C_DAISYH[2]); }); },
  butter: f => { leaves(f, 8, 0.11, 0.13, 0.007, G0, FRESH, 1.1); stems(f, 7, 0.17, (px, py, pz, a) => { const ln = 0.35 * f.rnd(), hh = 0.17 + 0.17 * f.rnd(); f.blade(px, py, pz, a, ln, hh, 0.0022, G0[0], G0[1], G0[2], G1[0], G1[1], G1[2], 2, 0, 0.2, _tip); f.petals(_tip[0], _tip[1], _tip[2], Math.cos(a) * 0.4, 1, Math.sin(a) * 0.4, 0.021, 5, C_BUTTER[0], C_BUTTER[1], C_BUTTER[2], 0.95, 0.3, a); }); },
  lupin: f => { stems(f, 5, 0.17, (px, py, pz, a, i) => { const h = 0.5 + 0.25 * f.rnd(); f.blade(px, py, pz, a, 0.1, h, 0.005, G0[0], G0[1], G0[2], G1[0], G1[1], G1[2], 2, 0, 0.2, _tip); const qx = _tip[0], qy = _tip[1], qz = _tip[2], mi = (i * 0.37) % 1, cr = C_LUP0[0] + (C_LUP1[0] - C_LUP0[0]) * mi, cg = C_LUP0[1] + (C_LUP1[1] - C_LUP0[1]) * mi, cb = C_LUP0[2] + (C_LUP1[2] - C_LUP0[2]) * mi; for (let k = 0; k < 7; k += f.coarse ? 2 : 1) { const t = k / 6, u = t * 0.35; f.petals(qx, qy - 0.16 + 0.27 * t, qz, Math.cos(k * 2.1) * 0.35, 1, Math.sin(k * 2.1) * 0.35, 0.034 * (1.1 - 0.85 * t), 4, cr + (C_LUP2[0] - cr) * u, cg + (C_LUP2[1] - cg) * u, cb + (C_LUP2[2] - cb) * u, 0.9, -0.5, k * 0.7); } for (let k = 0; k < 4; k++) f.blade(px, h * (0.2 + 0.13 * k), pz, a + k * 2.4, 1.3, 0.13, 0.017, G0[0], G0[1], G0[2], FRESH[0], FRESH[1], FRESH[2], 2, 0.6, 0.2); }); },
  lavender: f => { stems(f, 15, 0.16, (px, py, pz, a) => { f.blade(px, py, pz, a, 0.55, 0.34 + 0.12 * f.rnd(), 0.0022, C_LAV0[0], C_LAV0[1], C_LAV0[2], C_LAV1[0], C_LAV1[1], C_LAV1[2], 2, 0, 0.2, _tip); const qx = _tip[0], qy = _tip[1] - 0.02, qz = _tip[2]; f.part = 1; for (let k = 0; k < 2; k++) f.blade(qx, qy, qz, a + k * 1.57, 0.35, 0.09, 0.0085, C_LAV2[0], C_LAV2[1], C_LAV2[2], C_LAV3[0], C_LAV3[1], C_LAV3[2], 2, 0.45, 0.2); f.part = 0; }); leaves(f, 8, 0.14, 0.2, 0.004, C_LAV4, C_LAV5); },
  golden: f => { stems(f, 5, 0.18, (px, py, pz, a) => { const h = 0.7 + 0.35 * f.rnd(); f.blade(px, py, pz, a, 0.16, h, 0.0045, G0[0], G0[1], G0[2], G1[0], G1[1], G1[2], 2, 0, 0.2, _tip); const qx = _tip[0], qy = _tip[1], qz = _tip[2]; f.part = 1; for (let k = 0; k < 8; k++) f.blade(qx, qy - 0.17 + 0.025 * k, qz, a + k * 2.3, 1.5, 0.12 * (1.15 - k * 0.09), 0.013, C_GOLD0[0], C_GOLD0[1], C_GOLD0[2], C_GOLD1[0], C_GOLD1[1], C_GOLD1[2], 2, 0.5, 0.1); f.part = 0; for (let k = 0; k < 5; k++) f.blade(px, h * (0.12 + 0.13 * k), pz, a + k * 2.4, 1.2, 0.13, 0.011, G0[0], G0[1], G0[2], G1[0], G1[1], G1[2], 2, 0.4, 0.2); }); },
  lily: f => { stems(f, 6, 0.15, (px, py, pz, a) => { f.blade(px, py, pz, a, 0.08, 0.36 + 0.12 * f.rnd(), 0.0045, G1[0], G1[1], G1[2], G1[0], G1[1], G1[2], 2, 0, 0.2, _tip); const qx = _tip[0], qy = _tip[1], qz = _tip[2]; f.part = 1; for (let k = 0; k < 8; k++) f.blade(qx, qy, qz, a + k * 0.785, 1.5, 0.058, 0.0068, C_LILY0[0], C_LILY0[1], C_LILY0[2], C_LILY1[0], C_LILY1[1], C_LILY1[2], 2, 0.55, 0.35); if (!f.coarse) for (let k = 0; k < 6; k++) f.blade(qx, qy, qz, a + k * 1.047 + 0.4, 1.1, 0.1, 0.0016, C_LILY2[0], C_LILY2[1], C_LILY2[2], C_LILY3[0], C_LILY3[1], C_LILY3[2]); f.part = 0; }); leaves(f, 5, 0.1, 0.12, 0.004); },
  fern: f => { f.base = f.part = 4; for (let i = 0; i < 8; i++) { f.rank = (i * 0.618 + 0.05) % 1; const a = i * 0.785 + f.rnd() * 0.5, dx = Math.cos(a), dz = Math.sin(a), sx = -dz, sz = dx, L = 0.55 + 0.25 * f.rnd(), nl = Math.hypot(dx * -0.5, 1, dz * -0.5) || 1, nx = dx * -0.5 / nl, ny = 1 / nl, nz = dz * -0.5 / nl, dt = f.coarse ? 0.3 : 0.13; for (let k = 0; k < 9; k += f.coarse ? 3 : 1) { const t = 0.12 + k * 0.1, t2 = t + dt, px = dx * L * t, py = 0.02 + L * (0.95 * t - 0.62 * t * t), pz = dz * L * t, qx = dx * L * t2, qy = 0.02 + L * (0.95 * t2 - 0.62 * t2 * t2), qz = dz * L * t2, w = 0.13 * Math.sin(Math.min(1, t * 1.25) * 2.6) + 0.012, cr = DEEP[0] + (FRESH[0] - DEEP[0]) * t, cg = DEEP[1] + (FRESH[1] - DEEP[1]) * t, cb = DEEP[2] + (FRESH[2] - DEEP[2]) * t, mr = cr + (DEEP[0] - cr) * 0.4, mg = cg + (DEEP[1] - cg) * 0.4, mb = cb + (DEEP[2] - cb) * 0.4; for (let x = -1; x <= 1; x += 2) { const m = f.put(px, py, pz, 0, 0, 0, nx, ny, nz, mr, mg, mb); f.face(m, f.put(qx, qy, qz, 0, 0, 0, nx, ny, nz, cr, cg, cb), f.put(qx + dx * 0.02, qy, qz + dz * 0.02, sx * w * x, -w * 0.25, sz * w * x, nx, ny, nz, cr, cg, cb)); } } } },
  shrub: f => { f.base = f.part = 4; for (let i = 0; i < 5; i++) { f.rank = 0; f.blade(0, -0.03, 0, i * 1.26, 0.5, 0.6, 0.012, C_SHRUB0[0], C_SHRUB0[1], C_SHRUB0[2], C_SHRUB1[0], C_SHRUB1[1], C_SHRUB1[2]); } for (let i = 0; i < 84; i++) { f.rank = (i * 0.618) % 1; const a = i * 2.4, u = 1 - (i + 0.5) / 84 * 1.25, r = Math.sqrt(Math.max(0, 1 - u * u)), k = 0.8 + 0.35 * f.rnd(), nx = Math.cos(a) * r, ny = Math.max(-0.2, u), nz = Math.sin(a) * r, px = nx * 0.46 * k, py = 0.4 + ny * 0.38 * k, pz = nz * 0.46 * k, ct = 0.25 + 0.5 * f.rnd() + 0.25 * u, cr = DEEP[0] + (G1[0] - DEEP[0]) * ct, cg = DEEP[1] + (G1[1] - DEEP[1]) * ct, cb = DEEP[2] + (G1[2] - DEEP[2]) * ct; const xx0 = ny * 0.1 - nz * 1, xy0 = nz * 0.2 - nx * 0.1, xz0 = nx * 1 - ny * 0.2, xl = Math.hypot(xx0, xy0, xz0) || 1, xx = xx0 / xl, xy = xy0 / xl, xz = xz0 / xl, zx = ny * xz - nz * xy, zy = nz * xx - nx * xz, zz = nx * xy - ny * xx, w = 0.055 + 0.04 * f.rnd(), e = f.rnd() * 6.283, nl = Math.hypot(nx, ny + 0.4, nz) || 1, nnx = nx / nl, nny = (ny + 0.4) / nl, nnz = nz / nl; let g0 = 0, g1 = 0, g2 = 0, g3 = 0; for (let j = 0; j < 4; j++) { const b = SHRUB_B[j] + e, cb0 = Math.cos(b) * w, sb0 = Math.sin(b) * w * 0.8, vi = f.put(px, py, pz, xx * cb0 + zx * sb0, xy * cb0 + zy * sb0, xz * cb0 + zz * sb0, nnx, nny, nnz, cr, cg, cb); if (j === 0) g0 = vi; else if (j === 1) g1 = vi; else if (j === 2) g2 = vi; else g3 = vi; } f.face(g0, g1, g2); f.face(g0, g2, g3); } },
  broom: f => { KINDS.shrub(f); for (let i = 0; i < 46; i++) { f.rank = (i * 0.618 + 0.3) % 1; const a = i * 2.4 + 1, u = 1 - (i + 0.5) / 46 * 1.05, r = Math.sqrt(Math.max(0, 1 - u * u)), nx = Math.cos(a) * r, nz = Math.sin(a) * r; f.petals(nx * 0.53, 0.42 + u * 0.45, nz * 0.53, nx, u, nz, 0.026, 4, C_BROOM[0], C_BROOM[1], C_BROOM[2], 0.85, 0, i); } },
  stone: f => { f.part = 3; f.rank = 0; const n = 7; for (let j = 0; j < 3; j++) for (let i = 0; i < n; i++) { const a = (i + j * 0.5) / n * 6.283, r = STONE_R[j] * (0.75 + 0.5 * f.rnd()), idx = j * n + i; _stPx[idx] = Math.cos(a) * r; _stPy[idx] = STONE_Y[j] * (0.8 + 0.4 * f.rnd()); _stPz[idx] = Math.sin(a) * r * 0.8; } _stPx[21] = 0; _stPy[21] = 0.115; _stPz[21] = 0; const face = (a, b, c) => { const ux = _stPx[b] - _stPx[a], uy = _stPy[b] - _stPy[a], uz = _stPz[b] - _stPz[a], vx = _stPx[c] - _stPx[a], vy = _stPy[c] - _stPy[a], vz = _stPz[c] - _stPz[a], cx = uy * vz - uz * vy, cy = uz * vx - ux * vz, cz = ux * vy - uy * vx, cl = Math.hypot(cx, cy, cz) || 1, s = cy / cl < -0.2 ? -1 / cl : 1 / cl, mx = cx * s, my = cy * s, mz = cz * s, k = 0.85 + 0.3 * f.rnd(), cr = C_STONE[0] * k, cg = C_STONE[1] * k, cb = C_STONE[2] * k; f.face(f.put(0, 0, 0, _stPx[a], _stPy[a], _stPz[a], mx, my, mz, cr, cg, cb), f.put(0, 0, 0, _stPx[b], _stPy[b], _stPz[b], mx, my, mz, cr, cg, cb), f.put(0, 0, 0, _stPx[c], _stPy[c], _stPz[c], mx, my, mz, cr, cg, cb)); }; for (let j = 0; j < 2; j++) for (let i = 0; i < n; i++) { const a = j * n + i, b = j * n + (i + 1) % n, c = a + n, d = b + n; face(a, c, b); face(b, c, d); } for (let i = 0; i < n; i++) face(2 * n + i, 3 * n, 2 * n + (i + 1) % n); },
};
// what grows where on a circuit, with shares. foot: along the rails, field: where nobody mows (flowers grow in patches of one kind), lawn: low, next to the road, slope: on steep ground
const FLORA = {
  france: { foot: { grass: 10, dock: 3, umbel: 3, poppy: 3 }, field: { poppy: 6, daisy: 4, umbel: 4, grass: 6 }, lawn: { daisy: 3, butter: 3, weed: 2 }, slope: { grass: 5, shrub: 1, poppy: 2 }, rest: 'grass' },
  moravia: { foot: { grass: 9, dock: 4, fern: 3, lupin: 2 }, field: { lupin: 5, daisy: 4, fern: 3, butter: 3 }, lawn: { daisy: 2, butter: 4, weed: 2 }, slope: { fern: 4, shrub: 2, grass: 3, lupin: 1 }, rest: 'grass' },
  england: { foot: { grass: 9, dock: 4, umbel: 5 }, field: { butter: 5, umbel: 5, daisy: 5, golden: 2 }, lawn: { daisy: 5, butter: 5, weed: 2 }, slope: { grass: 5, umbel: 2, shrub: 1, daisy: 2 }, rest: 'grass' },
  catalonia: { foot: { grass: 8, lavender: 3, broom: 1, dock: 2 }, field: { lavender: 6, poppy: 4, broom: 1, grass: 3 }, lawn: { poppy: 1, butter: 2, weed: 4 }, slope: { broom: 2, lavender: 4, grass: 5, shrub: 1, stone: 1 }, rest: 'grass', hedge: 'broom' },
  japan: { foot: { grass: 7, reed: 4, lily: 3, golden: 2 }, field: { reed: 5, golden: 3, lily: 5, grass: 3 }, lawn: { weed: 5, butter: 2, daisy: 1 }, slope: { reed: 5, grass: 5, golden: 2, shrub: 2, lily: 1 }, rest: 'grass' } };
// the low ones are too small to be made out from as far away as the others
const low = { weed: 0.5, butter: 0.6, daisy: 0.75, lavender: 0.75, lily: 0.75, poppy: 0.85, stone: 0.4 };
// the tracks, known by how many pieces they have, as in inks.js
const TRACKS = { 6160: 'france', 1849: 'france', 1983: 'moravia', 1621: 'england', 1614: 'england', 2589: 'catalonia', 2141: 'catalonia', 1561: 'japan', 936: 'japan', 1000: 'japan' };
// ---- drawing
export const PLANT = `layout(location = 0) in vec3 aAt; layout(location = 1) in vec3 aOut; layout(location = 2) in vec3 aNormal; layout(location = 3) in vec4 aColour; layout(location = 4) in float aPart; layout(location = 5) in vec4 iAt; layout(location = 6) in vec4 iForm; // iAt: place, cos(turn); iForm: size, up to where it is drawn, shade, sin(turn)
// shown: 0 when this part of the plant is not there; n: normal
vec3 plant(out vec3 n, out float shown) { vec3 root = iAt.xyz - uEye.xyz; float k = iForm.x, rad = 1.45 * k; vec3 eC = mat3(uView) * (root + vec3(0.0, 1.1 * k, 0.0));
  if (eC.z < -rad || abs(eC.x) * uProj.x > eC.z + rad * length(vec2(uProj.x, 1.0)) || abs(eC.y) * uProj.y > eC.z + rad * length(vec2(uProj.y, 1.0))) { shown = 0.0; n = vec3(0.0, 1.0, 0.0); return vec3(0.0); }
  float d = length(root), rank = fract(aPart), keep = min(1.0, 11.0 / (max(d, 1.0) * (1.0 + 0.4 * fract(iForm.z * 7.0)))); keep *= 1.0 - smoothstep(iForm.y * 0.45, iForm.y, d); shown = keep > 0.999 ? 1.0 : smoothstep(keep, keep * 0.72, rank);
  if (shown < 0.02) { n = vec3(0.0, 1.0, 0.0); return vec3(0.0); }
  int part = int(aPart); float c = iAt.w, s = iForm.w, wide = length(aOut); vec3 o = (part == 3 && rank == 0.0 || wide < 1e-5 ? aOut : aOut * (BOLD + 0.0006 * d / wide)) * shown, p = aAt + o; // (never much thinner than a point of the picture)
  p = vec3(p.x * c - p.z * s, p.y, p.x * s + p.z * c) * k; n = vec3(aNormal.x * c - aNormal.z * s, aNormal.y, aNormal.x * s + aNormal.z * c);
  float t = p.y; if (t > 0.0) { float wind = sin(uEye.w * 1.9 + iAt.x * 0.35 + iAt.z * 0.22) * 0.55 + sin(uEye.w * 4.7 + iAt.x * 1.9 + aAt.x * 9.0) * 0.22 + 0.25, bend = min(t * t * 0.32, 0.5) * wind; p.xz += vec2(0.8, 0.35) * bend; p.y -= bend * bend * 0.6; } return root + p; }
`;
const PLANT_SHADOW = SHADOW.replace('soft(c, float(k))', 'texture(uShadowMap, vec4(c.xy, float(k), c.z))').replace('float bySun(vec3 p, vec3 n)', 'float bySun(vec3 p, vec3 n, float d)').replace('for (int k = 0; k < 4; k++)', 'for (int k = d > 140.0 ? 2 : d > 42.0 ? 1 : 0; k < 4; k++)').replace('float sunlight(vec3 p, vec3 n) { float s = bySun(p, n);', 'float sunlight(vec3 p, vec3 n, float d) { float s = bySun(p, n, d);');
const VS = F + 'const float BOLD = 1.0;\n' + PLACE + SKYMAP + HAZE + PLANT_SHADOW + LIGHT + VOLUME + BEAMS + PLANT + `uniform sampler2D uNear; out vec3 vC;
vec3 linFast(vec3 c) { return c * (c * (c * 0.305306011 + 0.682171111) + 0.012522878); }
void main() { vec3 n; float shown; vec3 p = plant(n, shown); if (shown < 0.02) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); vC = vec3(0.0); return; }
  vec3 root = iAt.xyz - uEye.xyz; float d = length(root);
  if (d > 28.0) { float rad = 1.45 * iForm.x; vec3 eC = mat3(uView) * (root + vec3(0.0, 1.1 * iForm.x, 0.0)); float zMin = eC.z - rad; if (zMin > 1.0) { vec2 uvC = (eC.xy * uProj.xy / eC.z) * 0.5 + 0.5, dUv = (rad * uProj.xy / zMin) * 0.5 + uSize.zw * 2.5; if (max(dUv.x, dUv.y) < 0.04) { float nZ = uProj.z / zMin; if (NEAR(textureLod(uNear, uvC, 0.0).r) > nZ && NEAR(textureLod(uNear, uvC - dUv, 0.0).r) > nZ && NEAR(textureLod(uNear, uvC + dUv, 0.0).r) > nZ && NEAR(textureLod(uNear, uvC + vec2(dUv.x, -dUv.y), 0.0).r) > nZ && NEAR(textureLod(uNear, uvC + vec2(-dUv.x, dUv.y), 0.0).r) > nZ) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); vC = vec3(0.0); return; } } } }
  int part = int(aPart); float py = p.y - root.y, h = clamp(py / (0.45 * iForm.x), 0.0, 1.0); vec3 v = -normalize(p), c = linFast(aColour.rgb); c *= part == 1 || part == 2 ? vec3(0.9 + 0.2 * iForm.z) : mix(vec3(0.78, 0.86, 0.8), vec3(1.25, 1.12, 0.85), iForm.z);
  vec3 cp = vec3((p.xz + uEye.xz - uVolume.xy) * uVolume.z, (log2(1.0 + max(py, 0.0) / 1.3) * 0.885 + 0.5) / 6.0);
  vec4 sky = textureLod(uVolumeMap, cp, 0.0); float open = skyShare(sky, n), s = sunlight(vec3(root.x, p.y, root.z), vec3(0, 1, 0), d), b0 = clamp(dot(-v, uSun.xyz), 0.0, 1.0), back = b0 * b0, nl = dot(n, uSun.xyz), ao = mix(0.35, 1.15, h); if (dot(n, v) < 0.0) nl = mix(nl, -nl, 0.5);
  vec3 light = uSunCol.rgb / PI * s * (clamp(nl, 0.0, 1.0) * 0.8 + 0.18 + back * 0.8 * h * vec3(1.1, 1.15, 0.6)) + ambient(n) * mix(vec3(0.16, 0.14, 0.12), vec3(1.0), open); if (uHaze.w > 0.0) light += textureLod(uLampMap, cp, 0.0).rgb * uHaze.w; if (uLamps.x > 0.5) light += beams(p, v) * 0.8; vC = squeeze(hazed(c * light * ao, p) * uMisc.x); gl_Position = clip(p); }`;
const FS = F + `in vec3 vC; layout(location = 0) out vec4 o; void main() { o = vec4(vC, 1.0); }`;
const whole = (x, z) => Math.floor(x / SQ) * 65536 + Math.floor(z / SQ);
// even noise between 0 and 1, from fixed random numbers at whole places
export const chance = (x, z, k = 0) => { let h = Math.imul(x | 0, 0x27d4eb2d) ^ Math.imul(z | 0, 0x165667b1) ^ Math.imul(k, 0x9e3779b1); h = Math.imul(h ^ h >>> 15, 0x2c1b3c6d); h = Math.imul(h ^ h >>> 12, 0x297a2d39); return ((h ^ h >>> 15) >>> 0) / 4294967296; }, noise = (x, z, k) => { const i = Math.floor(x), j = Math.floor(z), s = t => t * t * (3 - 2 * t), u = s(x - i), v = s(z - j); return (chance(i, j, k) * (1 - u) + chance(i + 1, j, k) * u) * (1 - v) + (chance(i, j + 1, k) * (1 - u) + chance(i + 1, j + 1, k) * u) * v; };
// how green a picture of the ground is, in 24 x 24 fields: not everywhere on a picture of grass is grass
export function green(px, w, h) { const N = 24, g = new Float32Array(N * N), lin = v => (v / 255) ** 2.2; for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { let r = 0, e = 0, b = 0, n = 0; for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) { const p = px[Math.min(h - 1, Math.floor((j + (y + 0.5) / 4) / N * h)) * w + Math.min(w - 1, Math.floor((i + (x + 0.5) / 4) / N * w))]; r += lin(p & 255); e += lin(p >> 8 & 255); b += lin(p >> 16 & 255); n++; } g[j * N + i] = b < 0.88 * e ? (e - Math.max(r * 0.93, b * 1.15)) / n : -1; } return g; }
let PLANTS_MESH = null;
function buildPlants() {
  if (PLANTS_MESH) return PLANTS_MESH;
  const kinds = Object.keys(KINDS), buf = new ArrayBuffer(20000 * 44), fl = new Float32Array(buf), by = new Uint8Array(buf);
  const idx = new Uint16Array(28000), triRank = new Float64Array(2048), triIdx = new Uint16Array(2048 * 3), ord = new Int32Array(2048);
  const forms = {}, formId = new Map(), fList = [];
  let vLen = 0, iLen = 0, seed = 11;
  for (const k of kinds) {
    const pair = [];
    for (let v = 0; v < 2; v++) {
      seed += 101;
      const lods = [null, null];
      for (let far = 0; far < 2; far++) {
        const base = vLen, first = iLen, f = new Form(seed, far === 1, fl, by, base, triRank, triIdx);
        KINDS[k](f);
        const tn = f.tLen, sub = ord.subarray(0, tn);
        for (let i = 0; i < tn; i++) sub[i] = i;
        sub.sort((a, b) => triRank[a] - triRank[b]);
        const ranks = new Float64Array(tn);
        for (let i = 0; i < tn; i++) {
          const t = sub[i], o = t * 3;
          ranks[i] = triRank[t];
          idx[iLen++] = base + triIdx[o]; idx[iLen++] = base + triIdx[o + 1]; idx[iLen++] = base + triIdx[o + 2];
        }
        vLen += f.vLen;
        lods[far] = { ranks, first };
      }
      const of = RINGS.map(([d]) => {
        const { ranks, first } = d < COARSE ? lods[0] : lods[1], m = keepAt(d);
        let lo = 0, hi = ranks.length; while (lo < hi) { const mid = (lo + hi) >>> 1; if (ranks[mid] <= m) lo = mid + 1; else hi = mid; }
        return { first2: first * 2, share: lo * 3 };
      });
      const entry = { of };
      pair.push(entry);
      formId.set(k + v, fList.length);
      fList.push(entry);
    }
    forms[k] = pair;
  }
  return PLANTS_MESH = { kinds, forms, formId, fList, corners: vLen, buf: buf.slice(0, vLen * 44), I: idx.slice(0, iLen) };
}
const OFF4X = [0.16, -0.16, 0, 0], OFF4Z = [0, 0, 0.16, -0.16];
function packSegs(list) {
  const n = list.length, a = new Float64Array(n * 9);
  for (let i = 0; i < n; i++) {
    const e = list[i], o = i * 9, x0 = e[0], z0 = e[2], dx = e[3] - x0, dz = e[5] - z0, l2 = dx * dx + dz * dz;
    a[o] = x0; a[o + 1] = z0; a[o + 2] = dx; a[o + 3] = dz; a[o + 4] = l2 ? 1 / l2 : 1;
    a[o + 5] = (x0 + e[3]) * 0.5; a[o + 6] = (z0 + e[5]) * 0.5; a[o + 7] = Math.sqrt(l2) * 0.5; a[o + 8] = -1;
  }
  return a;
}
function awayFlat(a, x, z, outIdx) {
  let b = 1e9, b2 = 1e18, best = -1;
  for (let o = 0, len = a.length; o < len; o += 9) {
    const h = a[o + 7], mx = Math.abs(x - a[o + 5]) - h;
    if (mx > b) continue;
    const mz = Math.abs(z - a[o + 6]) - h;
    if (mz > b) continue;
    const dx = a[o + 2], dz = a[o + 3], ux = x - a[o], uz = z - a[o + 1];
    let t = (ux * dx + uz * dz) * a[o + 4];
    if (t < 0) t = 0; else if (t > 1) t = 1;
    const px = ux - dx * t, pz = uz - dz * t, d2 = px * px + pz * pz;
    if (d2 < b2) { b2 = d2; b = Math.sqrt(d2); best = o; }
  }
  if (outIdx) outIdx[0] = best;
  return b;
}
const _best = [0];
export class Plants {
  constructor(s) { this.s = s; const { gl } = s; this.p = s.program(s.style?.plant.vs ?? VS, s.style?.plant.fs ?? FS, s.style?.units);
    const M = buildPlants(); this.kinds = M.kinds; this.forms = M.forms; this.formId = M.formId; this.corners = M.corners; this.nForms = M.fList.length;
    this.vao = gl.createVertexArray(); gl.bindVertexArray(this.vao); gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, M.buf, gl.STATIC_DRAW); [[3, gl.FLOAT, 0], [3, gl.FLOAT, 12], [3, gl.FLOAT, 24], [4, gl.UNSIGNED_BYTE, 36], [1, gl.FLOAT, 40]].forEach(([n, t, at], k) => { gl.enableVertexAttribArray(k); gl.vertexAttribPointer(k, n, t, t !== gl.FLOAT, 44, at); }); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, M.I, gl.STATIC_DRAW); this.places = gl.createBuffer(); for (const k of [5, 6]) { gl.enableVertexAttribArray(k); gl.vertexAttribDivisor(k, 1); } gl.bindVertexArray(null); this.known = new Map();
    // one group for each form at each distance, always drawn in this order, the farthest first: the poster look draws plants over each other without distances, and an order that changes from picture to picture would show
    this.groups = []; for (let l = RINGS.length - 1; l >= 0; l--) for (let fi = 0; fi < M.fList.length; fi++) this.groups.push({ ...M.fList[fi].of[l], l, n: 0, at: 0, count: 0, list: [] });
    this.shown = []; this.sent = []; this._sy = 0; this._sup = 0; this._bk = Array.from({ length: this.nForms }, () => []); }
  // keeps what is needed to find out later what grows where: the ground, what lies over it, the edges of the road and the rails, all by squares. fields: per element green() of its picture, or null
  track(T, X, I, fields) { this.country = TRACKS[T.E.length] ?? 'france'; this.flora = FLORA[this.country]; this.known = new Map(); this.last = null; const G = new Map(), put = (m, q, v) => { const l = m.get(q); if (l) l.push(v); else m.set(q, [v]); }, over = (m, x0, x1, z0, z1, v) => { for (let x = Math.floor(x0 / SQ); x <= Math.floor(x1 / SQ); x++) for (let z = Math.floor(z0 / SQ); z <= Math.floor(z1 / SQ); z++) put(m, x * 65536 + z, v); }; this.X = X; this.TD = T.D;
    let cap = 4096, nt = 0, triI = new Int32Array(cap * 5), triF = new Float32Array(cap * 6);
    T.E.forEach((e, k) => { const c = T.classOf[k], soil = c === 2 && fields[k]; for (let i = e.first; i < e.first + (e.keep ?? e.count); i += 3) { const a = I[i] * 8, b = I[i + 1] * 8, d = I[i + 2] * 8, ux = X[b] - X[a], uy = X[b + 1] - X[a + 1], uz = X[b + 2] - X[a + 2], vx = X[d] - X[a], vy = X[d + 1] - X[a + 1], vz = X[d + 2] - X[a + 2], ny = uz * vx - ux * vz, l = Math.hypot(uy * vz - uz * vy, ny, ux * vy - uy * vx), up = Math.abs(ny) / (l || 1); if (l < 1e-3 || up < (soil ? 0.4 : 0.3)) continue; const x0 = Math.min(X[a], X[b], X[d]), x1 = Math.max(X[a], X[b], X[d]), z0 = Math.min(X[a + 2], X[b + 2], X[d + 2]), z1 = Math.max(X[a + 2], X[b + 2], X[d + 2]); if (Math.abs(ny) > 1e-6) { if (nt === cap) { cap *= 2; const ni = new Int32Array(cap * 5), nf = new Float32Array(cap * 6); ni.set(triI); nf.set(triF); triI = ni; triF = nf; } const i5 = nt * 5, f6 = nt * 6; triI[i5] = a; triI[i5 + 1] = b; triI[i5 + 2] = d; triI[i5 + 3] = k; triI[i5 + 4] = c; triF[f6] = soil ? up : 0; triF[f6 + 1] = x0; triF[f6 + 2] = x1; triF[f6 + 3] = z0; triF[f6 + 4] = z1; triF[f6 + 5] = 1 / ((X[b + 2] - X[d + 2]) * (X[a] - X[d]) + (X[d] - X[b]) * (X[a + 2] - X[d + 2])); over(G, x0, x1, z0, z1, nt++); } } });
    this.triI = triI.slice(0, nt * 5); this.triF = triF.slice(0, nt * 6); this.ground = new Map(); for (const [q, l] of G) this.ground.set(q, Int32Array.from(l)); this.fields = fields;
    const R0 = new Map(), L0 = new Map(); for (const e of T.course.edges) over(R0, Math.min(e[0], e[3]) - 26, Math.max(e[0], e[3]) + 26, Math.min(e[2], e[5]) - 26, Math.max(e[2], e[5]) + 26, e); for (const q of this.s.things?.squares ?? []) for (const { kind, a } of q.of) if (kind === 'rail' || kind === 'post') for (let i = 0; i < a.length; i += 16) { const r = [a[i], a[i + 1], a[i + 2], a[i + 4], a[i + 5], a[i + 6]]; over(L0, Math.min(r[0], r[3]) - 14, Math.max(r[0], r[3]) + 14, Math.min(r[2], r[5]) - 14, Math.max(r[2], r[5]) + 14, r); }
    this.roads = new Map(); for (const [q, l] of R0) this.roads.set(q, packSegs(l));
    this.rails = new Map(); for (const [q, l] of L0) this.rails.set(q, packSegs(l)); }
  // height of the grass at a place, and how steep it is; false if none grows there, or if something lies over it (writes this._sy, this._sup)
  soil(list, x, z, any = false) { const { X, triI, triF, fields, TD } = this; let by = -1e9, bup = 0, bt = -1, hn = 0; let hy = this._hy ??= new Float64Array(64), ht = this._ht ??= new Int32Array(64);
    for (let li = 0, ll = list.length; li < ll; li++) { const t = list[li], f6 = t * 6; if (x < triF[f6 + 1] || x > triF[f6 + 2] || z < triF[f6 + 3] || z > triF[f6 + 4]) continue; const i5 = t * 5, a = triI[i5], b = triI[i5 + 1], c = triI[i5 + 2], k = triI[i5 + 3], d = triF[f6 + 5], p = ((X[b + 2] - X[c + 2]) * (x - X[c]) + (X[c] - X[b]) * (z - X[c + 2])) * d, q = ((X[c + 2] - X[a + 2]) * (x - X[c]) + (X[a] - X[c]) * (z - X[c + 2])) * d, r = 1 - p - q; if (p < -0.001 || q < -0.001 || r < -0.001) continue; const y = X[a + 1] * p + X[b + 1] * q + X[c + 1] * r; if (hn === hy.length) { const ny = new Float64Array(hn * 2), nt = new Int32Array(hn * 2); ny.set(hy); nt.set(ht); hy = this._hy = ny; ht = this._ht = nt; } hy[hn] = y; ht[hn++] = t;
      if (any && triI[i5 + 4] === 1) { if (bt < 0 || y > by) { by = y; bup = 1; bt = t; } } else if (triF[f6]) { const f = fields[k], g = TD[((k >> 8) * 1024 + (k & 255) * 4) * 4 + 3]; let u = X[a + 4] * p + X[b + 4] * q + X[c + 4] * r, v = X[a + 5] * p + X[b + 5] * q + X[c + 5] * r;
        if (g & 2) u = u < 0 ? 0 : u > 0.999 ? 0.999 : u; else { const m = u - 2 * Math.floor(u * 0.5); u = g & 8 && m > 1 ? 1.999 - m : u - Math.floor(u); }
        if (g & 4) v = v < 0 ? 0 : v > 0.999 ? 0.999 : v; else { const m = v - 2 * Math.floor(v * 0.5); v = g & 16 && m > 1 ? 1.999 - m : v - Math.floor(v); }
        if (f[Math.floor(v * 24) * 24 + Math.floor(u * 24)] > -0.05 && (bt < 0 || y > by)) { by = y; bup = triF[f6]; bt = t; } } }
    if (bt < 0) return false; for (let i = 0; i < hn; i++) { const t = ht[i], y = hy[i]; if (t !== bt && y > by - 0.04 && y < by + 16 && (triF[t * 6] ? y > by + 0.05 : true)) return false; } this._sy = by; this._sup = bup; return true; }
  // what grows in a square: per kind the numbers of its plants
  grow(cx, cz) { const q = cx * 65536 + cz, list = this.ground.get(q), none = { m: [0, 0, 0], r: 0, of: [] }; if (!list) return none; let hasSoil = false; const { triF, formId, _bk: bk } = this; for (let i = 0; i < list.length; i++) if (triF[list[i] * 6]) { hasSoil = true; break; } if (!hasSoil) return none; const roads = this.roads.get(q); if (!roads || !roads.length) return none; const rails = this.rails.get(q), x0 = cx * SQ, z0 = cz * SQ, { flora } = this;
    const used = [];
    const pick = (shares, v) => { let sum = 0; for (const k in shares) sum += shares[k]; v *= sum; for (const k in shares) if ((v -= shares[k]) <= 0) return k; return flora.rest; };
    let lo = 1e9, hi = -1e9;
    const set = (kind, x, z, size, n, any) => {
      if (!this.soil(list, x, z, any)) return false;
      const gy = this._sy;
      if (!any) for (let ni = 0; ni < 4; ni++) { const nx = x + OFF4X[ni], nz = z + OFF4Z[ni]; if (!this.soil(list, nx, nz) && Math.floor(nx / SQ) === cx && Math.floor(nz / SQ) === cz) return false; }
      const v = chance(Math.floor(x * 50), Math.floor(z * 50), 5), s = kind === 'stone' ? 1 : 1 + 0.12 * (noise(x / 7, z / 7, 9) - 0.5);
      const fid = formId.get(kind + (v * 97 % 1 < 0.5 ? 0 : 1)), arr = bk[fid];
      if (!arr.length) used.push(fid);
      const ang = v * 6.283; arr.push(x, gy, z, Math.cos(ang), size * s, REACH * (low[kind] ?? 1) * (0.7 + 0.3 * n), (v * 31) % 1, Math.sin(ang));
      if (gy < lo) lo = gy; if (gy > hi) hi = gy; return true;
    };
    const M = Math.floor(SQ / STEP); for (let j = 0; j < M; j++) for (let i = 0; i < M; i++) { const a = cx * M + i, b = cz * M + j, x = x0 + (i + chance(a, b, 1)) * STEP * SQ / (M * STEP), z = z0 + (j + chance(a, b, 2)) * STEP * SQ / (M * STEP), v = chance(a, b, 3), w = chance(a, b, 4), n = chance(a, b, 6), dr = awayFlat(roads, x, z, null); if (dr > 25.5 || dr < 0.25) continue; if (!this.soil(list, x, z)) continue; const gup = this._sup, rl = rails ? awayFlat(rails, x, z, _best) : 1e9; let behind; if (rl < 14) { const bo = _best[0]; let ro = rails[bo + 8]; if (ro < 0) ro = rails[bo + 8] = awayFlat(roads, rails[bo + 5], rails[bo + 6], null); behind = dr > ro + 0.02; } else behind = dr > 11; const clump = noise(x / 5, z / 5, 1), wide = noise(x / 17, z / 17, 2), which = noise(x / 11 + 40, z / 11, 3) * 1.3 - 0.15, thin = Math.min(1, 1.25 - dr / 26);
      if (gup < 0.95) { if (v < (0.25 + 0.75 * clump) * thin) { const k = pick(flora.slope, (which * 3 + w * 0.8) % 1); set(k, x, z, 0.85 + 0.6 * w, n); } }
      else if (rl < 0.5) { if (v < 0.6 && (behind || rl > 0.12)) set(pick(flora.foot, (which * 2.3 + w * 0.7) % 1), x, z, (behind ? 1.15 : 0.6) + 0.45 * w, n); }
      else if (behind) { const patch = Math.max(0, Math.min(1, (clump * 0.65 + wide * 0.55 - 0.42) * 5)); if (v < (0.22 + 0.68 * patch) * thin) set(patch > 0.3 ? w < 0.8 ? pick(flora.field, Math.max(0, Math.min(0.999, which))) : flora.rest : flora.rest, x, z, 1.0 + 0.6 * (w * 7 % 1), n); }
      else { const patch = Math.max(0, Math.min(1, (clump * 0.6 + wide * 0.6 - 0.52) * 5)); if (v < (0.14 + 0.62 * patch) * Math.min(1, dr / 0.9)) set(patch > 0.2 && w < 0.8 ? pick(flora.lawn, Math.max(0, Math.min(0.999, which))) : 'weed', x, z, (0.6 + 0.35 * (w * 7 % 1)) * Math.min(1, 0.5 + dr * 0.25), n); } }
    // more along the feet of the rails
    if (rails) for (let ro = 0, rlen = rails.length; ro < rlen; ro += 9) { const l = rails[ro + 7] * 2; if (l < 0.5) continue; const rx0 = rails[ro], rz0 = rails[ro + 1], rdx = rails[ro + 2], rdz = rails[ro + 3], mx = -rdz / l, mz = rdx / l; for (let t = 0.2; t < l; t += 0.36) { const px = rx0 + rdx * t / l, pz = rz0 + rdz * t / l; if (Math.floor(px / SQ) !== cx || Math.floor(pz / SQ) !== cz) continue; const a = Math.floor(px * 20), b = Math.floor(pz * 20), v = chance(a, b, 7), w = chance(a, b, 8), side = awayFlat(roads, px + mx, pz + mz, null) > awayFlat(roads, px - mx, pz - mz, null) ? 1 : -1, dens = 0.35 + 0.75 * noise(px / 6, pz / 6, 4), hedge = noise(px / 9, pz / 9, 11) > 0.6 && v < 0.3, off0 = side * (hedge ? 0.75 + 0.5 * w : 0.2 + 0.35 * w); if (v > dens) continue; const x = px + mx * off0, z = pz + mz * off0, n = v * 7 % 1; if (awayFlat(roads, x, z, null) < 0.5) continue; if (hedge) set(flora.hedge ?? 'shrub', x, z, 1.3 + 0.7 * n, 0.6 + 0.4 * n); else set(pick(flora.foot, (noise(x / 9, z / 9, 5) * 2.7 + w * 0.6) % 1), x, z, 1.15 + 0.5 * w, n); const g = 0.06 + 0.1 * w; if (chance(a, b, 9) < 0.75 * dens) set(w < 0.55 ? 'weed' : 'grass', px - mx * side * g, pz - mz * side * g, w < 0.55 ? 0.9 + n : 0.45 + 0.35 * n, n, true); } }
    if (!used.length) return none;
    const out = used.map(fid => { const arr = bk[fid], copy = new Float32Array(arr); arr.length = 0; return [fid, copy]; });
    return { m: [x0 + SQ / 2, (lo + hi) / 2, z0 + SQ / 2], r: Math.hypot(SQ * 0.75, (hi - lo) / 2 + 1), of: out }; }
  draw(eye, seen) {
    if (!this.ground) return;
    const { gl } = this.s, ex = eye[0], ey = eye[1], ez = eye[2], cx = Math.floor(ex / SQ), cz = Math.floor(ez / SQ), n = Math.ceil((REACH + SQ) / SQ), G = this.groups, NF = this.nForms, RL = RINGS.length, shown = this.shown;
    for (const g of G) g.n = 0;
    let sn = 0, all = 0, next = 1e9, todoQ = 0, todoX = 0, todoZ = 0, hasTodo = false, late = 0; const began = performance.now();
    const start = !this.last || (ex - this.last[0]) * (ex - this.last[0]) + (ez - this.last[1]) * (ez - this.last[1]) > 900;
    if (!this.last) this.last = [ex, ez]; else { this.last[0] = ex; this.last[1] = ez; }
    const vf = seen.k === 1, ox = seen.ox, oy = seen.oy, oz = seen.oz, rx = seen.rx, ry = seen.ry, rz = seen.rz, ux = seen.ux, uy = seen.uy, uz = seen.uz, fx = seen.fx, fy = seen.fy, fz = seen.fz, tx = seen.tx, ty = seen.ty, sx = seen.sx, sy = seen.sy, fd = seen.d;
    const maxFar = REACH + SQ + SQ * 0.71, maxFar2 = maxFar * maxFar, known = this.known;
    for (let j = -n; j <= n; j++) {
      const qz = cz + j, mz = (qz + 0.5) * SQ - ez, mz2 = mz * mz;
      if (mz2 > maxFar2) continue;
      for (let i = -n; i <= n; i++) {
        const qx = cx + i, mx = (qx + 0.5) * SQ - ex, d2 = mx * mx + mz2;
        if (d2 > maxFar2) continue;
        const far = Math.sqrt(d2) - SQ * 0.71;
        const q = qx * 65536 + qz;
        let s = known.get(q);
        if (!s) {
          if (!this.ground.has(q) || !this.roads.has(q)) known.set(q, s = { r: 0, of: [] });
          else if (far < (start ? 105 : 30) || this.more && far < REACH && late < 24 && performance.now() - began < 4) { known.set(q, s = this.grow(qx, qz)); late++; }
          else { if (far < next) { next = far; todoQ = q; todoX = qx; todoZ = qz; hasTodo = true; } continue; }
        }
        const sr = s.r; if (!sr) continue;
        const sm = s.m, smx = sm[0], smy = sm[1], smz = sm[2];
        if (vf) { const px = smx - ox, py = smy - oy, pz = smz - oz, a = fx * px + fy * py + fz * pz; if (a < -sr || a > fd + sr) continue; const vx = rx * px + ry * py + rz * pz; if ((vx < 0 ? -vx : vx) - a * tx > sr * sx) continue; const vy = ux * px + uy * py + uz * pz; if ((vy < 0 ? -vy : vy) - a * ty > sr * sy) continue; }
        else if (!seen(smx, smy, smz, sr)) continue;
        const dx = smx - ex, dy = smy - ey, dz = smz - ez, d = Math.max(0, Math.sqrt(dx * dx + dy * dy + dz * dz) - sr);
        const l = d < 16 ? 0 : d < 30 ? 1 : d < 52 ? 2 : d < 85 ? 3 : d < 140 ? 4 : d < REACH + 12 ? 5 : -1;
        if (l >= 0) { const e = shown[sn] ?? (shown[sn] = { d: 0, l: 0, of: null }); e.d = d; e.l = l; e.of = s.of; sn++; }
      }
    }
    if (hasTodo) known.set(todoQ, this.grow(todoX, todoZ)); this.more = start || this.more && hasTodo && next < REACH; // (one new square per picture, the nearest; after a jump as many as fit into 4 ms)
    // insertion sort shown[0..sn) by d descending (sn is small, typically 10-40)
    for (let i = 1; i < sn; i++) { const cur = shown[i], cd = cur.d; let j = i - 1; while (j >= 0 && shown[j].d < cd) { shown[j + 1] = shown[j]; j--; } shown[j + 1] = cur; }
    for (let i = 0; i < sn; i++) {
      const e = shown[i], l = e.l, base = (RL - 1 - l) * NF, of = e.of;
      for (let j = 0, ol = of.length; j < ol; j++) { const pair = of[j], g = G[base + pair[0]]; g.list[g.n++] = pair[1]; all += pair[1].length; }
    }
    this.count = all / WORDS; if (!all) return;
    // the same squares in the same rings as in the last picture: their plants are there already
    const sent = this.sent; let at = 0, m = 0, same = true; for (const g of G) { g.at = at; for (let j = 0; j < g.n; j++) { const a = g.list[j]; if (sent[m] !== a) { sent[m] = a; same = false; } m++; at += a.length; } g.count = (at - g.at) / WORDS; } if (sent.length !== m) { sent.length = m; same = false; }
    gl.bindVertexArray(this.vao); gl.bindBuffer(gl.ARRAY_BUFFER, this.places);
    if (!same) { if (!this.data || this.data.length < all) this.data = new Float32Array(Math.ceil(all * 1.5)); let k = 0; for (const a of sent) { this.data.set(a, k); k += a.length; } gl.bufferData(gl.ARRAY_BUFFER, this.data.subarray(0, all), gl.STREAM_DRAW); } gl.useProgram(this.p.p); this.corner = 0;
    for (const g of G) { if (!g.count) continue; const base = g.at * 4; gl.vertexAttribPointer(5, 4, gl.FLOAT, false, WORDS * 4, base); gl.vertexAttribPointer(6, 4, gl.FLOAT, false, WORDS * 4, base + 16); gl.drawElementsInstanced(gl.TRIANGLES, g.share, gl.UNSIGNED_SHORT, g.first2, g.count); this.s.stats.draws++; this.corner += g.share * g.count; }
    gl.bindVertexArray(null);
  }
}
