import { lenses } from './lamps.js'; import { splitter } from './nose.js';
import { cabin } from './cabin.js';
import { ducts, diffuser } from './ducts.js';
import { wing } from './wing.js';
// Worker that rounds the bodies of the cars for shape.js: it takes one model as the game draws it, and gives back one with curved surfaces through all of the game's own corners.
// How a surface curves is told by the game's normals: where two triangles share an edge and their normals there, the surface goes on smoothly. Where they do not (a crease) or where a part ends, the line itself is what has to be round: it goes on
// smoothly through a corner if it turns only a little there. Every edge has one curve, whatever triangles touch it, so that no gaps can open; stickers lie on the same triangles as the paint and stay on it.
export const EXACT = [0.0012, 0.0035, 0.012], WORDS = 7; const CELLS = 16, MOST = 0.035, TURN = Math.cos(50 * Math.PI / 180); // how exact the levels are (metres); words for each corner of the result; finest division of an edge; furthest that a curve's handles stand away from the edge; how much a line may turn at a corner and still go on
const TOL2_0 = EXACT[0] * EXACT[0], TOL2_1 = EXACT[1] * EXACT[1], TOL2_2 = EXACT[2] * EXACT[2];
// Precomputed dyadic basis tables for CELLS = 16 (exact in IEEE-754)
const U1 = new Float64Array(17), U2 = new Float64Array(17);
const BW0 = new Float64Array(17), BW1 = new Float64Array(17), BW2 = new Float64Array(17), BW3 = new Float64Array(17);
for (let i = 0; i <= CELLS; i++) {
  const t = i / CELLS, r = 1 - t;
  U1[i] = t; U2[i] = t * t;
  BW0[i] = r * r * r; BW1[i] = 3 * r * r * t; BW2[i] = 3 * r * t * t; BW3[i] = t * t * t;
}
// Reusable scratch buffers and module-level state (avoids per-call closures and GC pressure)
const pow2 = n => { let c = 64; while (c < n) c <<= 1; return c; };
const gridStamp = new Int32Array(289), gridX = new Float32Array(289), gridY = new Float32Array(289), gridZ = new Float32Array(289);
const ownStamp = new Int32Array(289), ownVal = new Int32Array(289);
let gStamp = 0, partStamp = 0;

// Shared vertex pool across all 3 LOD levels (L1 and L2 reuse L0 vertices instead of duplicating them);
// scratch buffers start empty so importing rounder.js on the painter thread allocates nothing until used.
let vCap = 0, vBuf = new ArrayBuffer(0), vF = new Float32Array(0), vU = new Uint32Array(0), vNv = 0;
let cVert = new Int32Array(0), cStamp = new Int32Array(0);
let rCap = 0, rKeyLo = new Int32Array(0), rKeyHi = new Int32Array(0), rSlot = new Int32Array(0), rStamp = new Int32Array(0);
let rDataCap = 0, rData = new Int32Array(0), rCount = 0;
const idxOuts = [0, 1, 2].map(() => ({ I: new Int32Array(0), ni: 0, capI: 0 }));

function growV(need) {
  let c = vCap || 8192; while (c < need) c <<= 1;
  const b = new ArrayBuffer(c * WORDS * 4), u = new Uint32Array(b);
  if (vNv) u.set(vU.subarray(0, vNv * WORDS));
  vBuf = b; vF = new Float32Array(b); vU = u; vCap = c;
}
function growI(o, need) {
  let c = o.capI || 32768; while (c < need) c <<= 1;
  const a = new Int32Array(c); if (o.ni) a.set(o.I.subarray(0, o.ni));
  o.I = a; o.capI = c;
}
function ensureRows(needSeen) {
  if (needSeen > cVert.length) { const c = pow2(needSeen); cVert = new Int32Array(c); cStamp = new Int32Array(c); }
  const rNeed = pow2(needSeen * 6 + 64);
  if (rNeed > rCap) {
    rCap = rNeed; rKeyLo = new Int32Array(rNeed); rKeyHi = new Int32Array(rNeed);
    rSlot = new Int32Array(rNeed); rStamp = new Int32Array(rNeed);
  }
}
function growRowData(need) {
  let c = rDataCap || 2048; while (c < need) c <<= 1;
  const a = new Int32Array(c * 15); if (rCount) a.set(rData.subarray(0, rCount * 15));
  rData = a; rDataCap = c;
}

let sAt = new Int32Array(0), sP = new Float64Array(0), sTriE = new Int32Array(0);
let wCap = 0, wKey = new Float64Array(0), wVal = new Int32Array(0), wStamp = new Int32Array(0), wGen = 0;
let eCap = 0, eKeyLo = new Int32Array(0), eKeyHi = new Int32Array(0), eVal = new Int32Array(0), eStamp = new Int32Array(0), eGen = 0;
let eMax = 0, eA = new Int32Array(0), eB = new Int32Array(0), eN = new Int32Array(0), eFlags = new Uint8Array(0);
let eNa = new Float64Array(0), eNb = new Float64Array(0), eG = new Float64Array(0);
let eHa = new Float64Array(0), eHb = new Float64Array(0), eFold = new Float64Array(0);
let eFirst = new Int32Array(0), eLast = new Int32Array(0);
let eUx = new Float64Array(0), eUy = new Float64Array(0), eUz = new Float64Array(0), eLen = new Float64Array(0), eStraight = new Uint8Array(0);
let seenCap = 0, seenHt = new Int32Array(0), seenStamp = new Int32Array(0), seenGen = 0;
let seenAt = new Int32Array(0), seenOff = new Int32Array(0), seenCol = new Float64Array(0);
let rimEdges = new Int32Array(0), endMark = new Uint8Array(0), endsArr = new Int32Array(0), onArr = new Int32Array(128);
let lineDeg = new Int32Array(0), lineHead = new Int32Array(0), lineEdge = new Int32Array(0);
let hitBox = new Float64Array(0);

// Release scratch arrays after a one-off synchronous call on the painter thread.
export function trim() {
  vCap = 0; vBuf = new ArrayBuffer(0); vF = new Float32Array(0); vU = new Uint32Array(0); vNv = 0;
  cVert = new Int32Array(0); cStamp = new Int32Array(0);
  rCap = 0; rKeyLo = new Int32Array(0); rKeyHi = new Int32Array(0); rSlot = new Int32Array(0); rStamp = new Int32Array(0);
  rDataCap = 0; rData = new Int32Array(0); rCount = 0;
  for (const o of idxOuts) { o.I = new Int32Array(0); o.ni = o.capI = 0; }
  sAt = new Int32Array(0); sP = new Float64Array(0); sTriE = new Int32Array(0);
  wCap = 0; wKey = new Float64Array(0); wVal = new Int32Array(0); wStamp = new Int32Array(0); wGen = 0;
  eCap = 0; eKeyLo = new Int32Array(0); eKeyHi = new Int32Array(0); eVal = new Int32Array(0); eStamp = new Int32Array(0); eGen = 0;
  eMax = 0; eA = eB = eN = eFirst = eLast = new Int32Array(0); eFlags = eStraight = new Uint8Array(0);
  eNa = eNb = eG = eHa = eHb = eFold = eUx = eUy = eUz = eLen = new Float64Array(0);
  seenCap = 0; seenHt = seenStamp = seenAt = seenOff = new Int32Array(0); seenCol = new Float64Array(0); seenGen = 0;
  rimEdges = endsArr = lineDeg = lineHead = lineEdge = new Int32Array(0); endMark = new Uint8Array(0);
  hitBox = new Float64Array(0);
}

function ensureEdgeStorage(need) {
  if (need <= eMax) return;
  const c = pow2(need); eMax = c;
  eA = new Int32Array(c); eB = new Int32Array(c); eN = new Int32Array(c); eFlags = new Uint8Array(c);
  eNa = new Float64Array(c * 3); eNb = new Float64Array(c * 3); eG = new Float64Array(c * 3);
  eHa = new Float64Array(c * 3); eHb = new Float64Array(c * 3); eFold = new Float64Array(c);
  eFirst = new Int32Array(c); eLast = new Int32Array(c);
  eUx = new Float64Array(c); eUy = new Float64Array(c); eUz = new Float64Array(c); eLen = new Float64Array(c); eStraight = new Uint8Array(c);
}

// Active triangle & LOD state at module scope (compiled once by V8, zero closure allocations)
let ta = 0, tb = 0, tc = 0, te0 = 0, te1 = 0, te2 = 0, te0a = 0, te1a = 0, te2a = 0;
let pax = 0, pay = 0, paz = 0, pbx = 0, pby = 0, pbz = 0, pcx = 0, pcy = 0, pcz = 0;
let ab1x = 0, ab1y = 0, ab1z = 0, ab2x = 0, ab2y = 0, ab2z = 0;
let bc1x = 0, bc1y = 0, bc1z = 0, bc2x = 0, bc2y = 0, bc2z = 0;
let ca1x = 0, ca1y = 0, ca1z = 0, ca2x = 0, ca2y = 0, ca2z = 0;
let midx = 0, midy = 0, midz = 0;
let n0x = 0, n0y = 0, n0z = 0, n1x = 0, n1y = 0, n1z = 0, n2x = 0, n2y = 0, n2z = 0;
let b0x = 0, b0y = 0, b0z = 0, b1x = 0, b1y = 0, b1z = 0, b2x = 0, b2y = 0, b2z = 0;
let u0 = 0, v0t = 0, u1 = 0, v1t = 0, u2 = 0, v2t = 0, col0 = 0, col1 = 0, col2 = 0;
let id0 = 0, id1 = 0, id2 = 0, curStamp = 0, curPStamp = 0, curTol2 = 0;
let curOut = idxOuts[0];

function packNormal(nx, ny, nz) {
  const l = Math.sqrt(nx * nx + ny * ny + nz * nz);
  if (l < 0.1) return 0;
  return ((Math.round(nx / l * 511) & 1023) | (Math.round(ny / l * 511) & 1023) << 10 | (Math.round(nz / l * 511) & 1023) << 20 | 0x40000000) >>> 0;
}

function computePoint(i, j, g) {
  gridStamp[g] = curStamp;
  const k = CELLS - i - j;
  if (!k) {
    const s = te0a ? j : CELLS - j;
    const w0 = BW0[s], w1 = BW1[s], w2 = BW2[s], w3 = BW3[s];
    const a3 = eA[te0] * 3, b3 = eB[te0] * 3, e3 = te0 * 3;
    gridX[g] = sP[a3] * w0 + eHa[e3] * w1 + eHb[e3] * w2 + sP[b3] * w3;
    gridY[g] = sP[a3 + 1] * w0 + eHa[e3 + 1] * w1 + eHb[e3 + 1] * w2 + sP[b3 + 1] * w3;
    gridZ[g] = sP[a3 + 2] * w0 + eHa[e3 + 2] * w1 + eHb[e3 + 2] * w2 + sP[b3 + 2] * w3;
    return;
  }
  if (!i) {
    const s = te1a ? k : CELLS - k;
    const w0 = BW0[s], w1 = BW1[s], w2 = BW2[s], w3 = BW3[s];
    const a3 = eA[te1] * 3, b3 = eB[te1] * 3, e3 = te1 * 3;
    gridX[g] = sP[a3] * w0 + eHa[e3] * w1 + eHb[e3] * w2 + sP[b3] * w3;
    gridY[g] = sP[a3 + 1] * w0 + eHa[e3 + 1] * w1 + eHb[e3 + 1] * w2 + sP[b3 + 1] * w3;
    gridZ[g] = sP[a3 + 2] * w0 + eHa[e3 + 2] * w1 + eHb[e3 + 2] * w2 + sP[b3 + 2] * w3;
    return;
  }
  if (!j) {
    const s = te2a ? i : CELLS - i;
    const w0 = BW0[s], w1 = BW1[s], w2 = BW2[s], w3 = BW3[s];
    const a3 = eA[te2] * 3, b3 = eB[te2] * 3, e3 = te2 * 3;
    gridX[g] = sP[a3] * w0 + eHa[e3] * w1 + eHb[e3] * w2 + sP[b3] * w3;
    gridY[g] = sP[a3 + 1] * w0 + eHa[e3 + 1] * w1 + eHb[e3 + 1] * w2 + sP[b3 + 1] * w3;
    gridZ[g] = sP[a3 + 2] * w0 + eHa[e3 + 2] * w1 + eHb[e3 + 2] * w2 + sP[b3 + 2] * w3;
    return;
  }
  const u = U1[i], v = U1[j], w = U1[k];
  gridX[g] = pax * u * u * u + pbx * v * v * v + pcx * w * w * w + 3 * (ab1x * u * u * v + ab2x * u * v * v + bc1x * v * v * w + bc2x * v * w * w + ca1x * w * w * u + ca2x * w * u * u) + 6 * midx * u * v * w;
  gridY[g] = pay * u * u * u + pby * v * v * v + pcy * w * w * w + 3 * (ab1y * u * u * v + ab2y * u * v * v + bc1y * v * v * w + bc2y * v * w * w + ca1y * w * w * u + ca2y * w * u * u) + 6 * midy * u * v * w;
  gridZ[g] = paz * u * u * u + pbz * v * v * v + pcz * w * w * w + 3 * (ab1z * u * u * v + ab2z * u * v * v + bc1z * v * v * w + bc2z * v * w * w + ca1z * w * w * u + ca2z * w * u * u) + 6 * midz * u * v * w;
}

function emitVertex(x, y, z, nx, ny, nz, tu, tv, col) {
  const n = vNv++;
  if (vNv > vCap) growV(vNv);
  const w = n * WORDS;
  vF[w] = x; vF[w + 1] = y; vF[w + 2] = z; vF[w + 3] = tu; vF[w + 4] = tv;
  vU[w + 5] = col;
  const l = Math.sqrt(nx * nx + ny * ny + nz * nz);
  vU[w + 6] = l < 0.1 ? 0 : ((Math.round(nx / l * 511) & 1023) | (Math.round(ny / l * 511) & 1023) << 10 | (Math.round(nz / l * 511) & 1023) << 20 | 0x40000000) >>> 0;
  return n;
}

function corner(i, j) {
  const k = CELLS - i - j;
  if (k && i && j) {
    const g = i * 17 + j;
    if (ownStamp[g] === curStamp) return ownVal[g];
    ownStamp[g] = curStamp;
    if (gridStamp[g] !== curStamp) computePoint(i, j, g);
    const u = U1[i], w1 = U1[j], w = U1[k], u2s = U2[i], w12 = U2[j], w2 = U2[k], uw1 = u * w1, w1w = w1 * w, wu = w * u;
    const n = emitVertex(gridX[g], gridY[g], gridZ[g],
      n0x * u2s + n1x * w12 + n2x * w2 + 2 * (b0x * uw1 + b1x * w1w + b2x * wu),
      n0y * u2s + n1y * w12 + n2y * w2 + 2 * (b0y * uw1 + b1y * w1w + b2y * wu),
      n0z * u2s + n1z * w12 + n2z * w2 + 2 * (b0z * uw1 + b1z * w1w + b2z * wu),
      u0 * u + u1 * w1 + u2 * w, v0t * u + v1t * w1 + v2t * w,
      i >= j && i >= k ? col0 : j >= k ? col1 : col2);
    ownVal[g] = n;
    return n;
  }
  let x, y, s;
  if (!k) { x = id0; y = id1; s = j; } else if (!i) { x = id1; y = id2; s = k; } else { x = id2; y = id0; s = i; }
  if (s === 0 || s === CELLS) {
    const id = s ? y : x;
    if (cStamp[id] === curPStamp) return cVert[id];
    cStamp[id] = curPStamp;
    let n;
    if (i === CELLS) n = emitVertex(Math.fround(pax), Math.fround(pay), Math.fround(paz), n0x, n0y, n0z, u0, v0t, col0);
    else if (j === CELLS) n = emitVertex(Math.fround(pbx), Math.fround(pby), Math.fround(pbz), n1x, n1y, n1z, u1, v1t, col1);
    else n = emitVertex(Math.fround(pcx), Math.fround(pcy), Math.fround(pcz), n2x, n2y, n2z, u2, v2t, col2);
    cVert[id] = n;
    return n;
  }
  const lo = x < y ? x : y, hi = x < y ? y : x, es = (x < y ? s : CELLS - s) - 1;
  const mask = rCap - 1;
  let slot = ((Math.imul(lo, 0x9e3779b1) ^ Math.imul(hi, 0x85ebca6b)) >>> 0) & mask;
  while (rStamp[slot] === curPStamp && (rKeyLo[slot] !== lo || rKeyHi[slot] !== hi)) slot = (slot + 1) & mask;
  let ri;
  if (rStamp[slot] !== curPStamp) {
    rStamp[slot] = curPStamp; rKeyLo[slot] = lo; rKeyHi[slot] = hi; ri = rCount++;
    rSlot[slot] = ri;
    if (rCount > rDataCap) growRowData(rCount);
    const base = ri * 15;
    for (let q = 0; q < 15; q++) rData[base + q] = -1;
  } else ri = rSlot[slot];
  const di = ri * 15 + es, existing = rData[di];
  if (existing >= 0) return existing;
  const g = i * 17 + j;
  if (gridStamp[g] !== curStamp) computePoint(i, j, g);
  let nx, ny, nz, tu, tv, col;
  if (!k) {
    const u = U1[i], w1 = U1[j], u2s = U2[i], w12 = U2[j], uw = 2 * (u * w1);
    nx = n0x * u2s + n1x * w12 + b0x * uw; ny = n0y * u2s + n1y * w12 + b0y * uw; nz = n0z * u2s + n1z * w12 + b0z * uw;
    tu = u0 * u + u1 * w1; tv = v0t * u + v1t * w1; col = i >= j ? col0 : col1;
  } else if (!i) {
    const w1 = U1[j], w = U1[k], w12 = U2[j], w2 = U2[k], ww = 2 * (w1 * w);
    nx = n1x * w12 + n2x * w2 + b1x * ww; ny = n1y * w12 + n2y * w2 + b1y * ww; nz = n1z * w12 + n2z * w2 + b1z * ww;
    tu = u1 * w1 + u2 * w; tv = v1t * w1 + v2t * w; col = j >= k ? col1 : col2;
  } else {
    const u = U1[i], w = U1[k], u2s = U2[i], w2 = U2[k], wu = 2 * (w * u);
    nx = n0x * u2s + n2x * w2 + b2x * wu; ny = n0y * u2s + n2y * w2 + b2y * wu; nz = n0z * u2s + n2z * w2 + b2z * wu;
    tu = u0 * u + u2 * w; tv = v0t * u + v2t * w; col = i >= k ? col0 : col2;
  }
  const n = emitVertex(gridX[g], gridY[g], gridZ[g], nx, ny, nz, tu, tv, col);
  rData[di] = n;
  return n;
}

function open(i, j, m, n) {
  const di = m - i, dj = n - j;
  if ((di | dj) & 1) return 0;
  const g0 = i * 17 + j, g1 = m * 17 + n;
  if (gridStamp[g0] !== curStamp) computePoint(i, j, g0);
  if (gridStamp[g1] !== curStamp) computePoint(m, n, g1);
  const x0 = gridX[g0], y0 = gridY[g0], z0 = gridZ[g0];
  const dx = gridX[g1] - x0, dy = gridY[g1] - y0, dz = gridZ[g1] - z0;
  const mi = i + (di >> 1), mj = j + (dj >> 1), gm = mi * 17 + mj;
  if (gridStamp[gm] !== curStamp) computePoint(mi, mj, gm);
  let ex = gridX[gm] - x0 - dx * 0.5, ey = gridY[gm] - y0 - dy * 0.5, ez = gridZ[gm] - z0 - dz * 0.5;
  if (ex * ex + ey * ey + ez * ez > curTol2) return 1;
  if ((di | dj) & 3) return 0;
  const di4 = di >> 2, dj4 = dj >> 2;
  const q1i = i + di4, q1j = j + dj4, gq1 = q1i * 17 + q1j;
  if (gridStamp[gq1] !== curStamp) computePoint(q1i, q1j, gq1);
  ex = gridX[gq1] - x0 - dx * 0.25; ey = gridY[gq1] - y0 - dy * 0.25; ez = gridZ[gq1] - z0 - dz * 0.25;
  if (ex * ex + ey * ey + ez * ez > curTol2) return 1;
  const q3i = i + di4 * 3, q3j = j + dj4 * 3, gq3 = q3i * 17 + q3j;
  if (gridStamp[gq3] !== curStamp) computePoint(q3i, q3j, gq3);
  ex = gridX[gq3] - x0 - dx * 0.75; ey = gridY[gq3] - y0 - dy * 0.75; ez = gridZ[gq3] - z0 - dz * 0.75;
  return ex * ex + ey * ey + ez * ez > curTol2 ? 1 : 0;
}

function cut(ai, aj, bi, bj, ci, cj) {
  const ab = open(ai, aj, bi, bj), bc = open(bi, bj, ci, cj), ca = open(ci, cj, ai, aj), n = ab + bc + ca;
  if (!n) {
    const o = curOut, i0 = corner(ai, aj), i1 = corner(bi, bj), i2 = corner(ci, cj);
    const ni = o.ni; if (ni + 3 > o.capI) growI(o, ni + 3);
    o.I[ni] = i0; o.I[ni + 1] = i1; o.I[ni + 2] = i2; o.ni = ni + 3;
    return;
  }
  if (n === 3) {
    const xi = (ai + bi) >> 1, xj = (aj + bj) >> 1, yi = (bi + ci) >> 1, yj = (bj + cj) >> 1, zi = (ci + ai) >> 1, zj = (cj + aj) >> 1;
    cut(ai, aj, xi, xj, zi, zj); cut(xi, xj, bi, bj, yi, yj); cut(zi, zj, yi, yj, ci, cj); cut(xi, xj, yi, yj, zi, zj);
    return;
  }
  if (n === 1) {
    let pi, pj, qi, qj, ri, rj;
    if (ab) { pi = ai; pj = aj; qi = bi; qj = bj; ri = ci; rj = cj; }
    else if (bc) { pi = bi; pj = bj; qi = ci; qj = cj; ri = ai; rj = aj; }
    else { pi = ci; pj = cj; qi = ai; qj = aj; ri = bi; rj = bj; }
    const mi = (pi + qi) >> 1, mj = (pj + qj) >> 1;
    cut(pi, pj, mi, mj, ri, rj); cut(mi, mj, qi, qj, ri, rj);
    return;
  }
  let pi, pj, qi, qj, ri, rj;
  if (!ab) { pi = ci; pj = cj; qi = ai; qj = aj; ri = bi; rj = bj; }
  else if (!bc) { pi = ai; pj = aj; qi = bi; qj = bj; ri = ci; rj = cj; }
  else { pi = bi; pj = bj; qi = ci; qj = cj; ri = ai; rj = aj; }
  const xi = (pi + qi) >> 1, xj = (pj + qj) >> 1, yi = (ri + pi) >> 1, yj = (rj + pj) >> 1;
  cut(pi, pj, xi, xj, yi, yj); cut(xi, xj, qi, qj, ri, rj); cut(xi, xj, ri, rj, yi, yj);
}

function pushTri(o, v0, v1, v2) {
  const ni = o.ni; if (ni + 3 > o.capI) growI(o, ni + 3);
  o.I[ni] = v0; o.I[ni + 1] = v1; o.I[ni + 2] = v2; o.ni = ni + 3;
}

// `parts`: for each part of the body its corners, three for each triangle, as 11 numbers: place, normal, place in the picture, colour; `over`: whether it lies on other triangles
export function rounded(parts, { needEdges = true, lods = needEdges ? 1 : 3 } = {}) {
  const lamps = lenses(parts), rear = ducts(parts); cabin(parts, rear.V, rear.I);
  let all = 0;
  for (let k = 0; k < parts.length; k++) { parts[k].k = k; all += parts[k].n; }
  if (all > sAt.length) { const c = pow2(all); sAt = new Int32Array(c); sP = new Float64Array(c * 3); sTriE = new Int32Array(c); }
  const at = sAt, P = sP;
  const wn = pow2(all * 2 + 16);
  if (wn > wCap) { wCap = wn; wKey = new Float64Array(wn); wVal = new Int32Array(wn); wStamp = new Int32Array(wn); wGen = 0; }
  const wg = ++wGen; if (wg === 0x7fffffff) { wStamp.fill(0); wGen = 1; }
  const wMask = wCap - 1;
  let count = 0, c = 0;
  for (let pi = 0; pi < parts.length; pi++) {
    const p = parts[pi], pv = p.v, pn = p.n; p.from = c;
    for (let i = 0; i < pn; i++, c++) {
      const o = i * 11, x = pv[o], y = pv[o + 1], z = pv[o + 2];
      const qx = Math.round(x * 1024) + 4096, qy = Math.round(y * 1024) + 4096, qz = Math.round(z * 1024) + 4096;
      const key = qx + qy * 16384 + qz * 268435456;
      let slot = ((Math.imul(qx, 73856093) ^ Math.imul(qy, 19349663) ^ Math.imul(qz, 83492791)) >>> 0) & wMask;
      while (wStamp[slot] === wg && wKey[slot] !== key) slot = (slot + 1) & wMask;
      let k;
      if (wStamp[slot] !== wg) {
        wStamp[slot] = wg; wKey[slot] = key; wVal[slot] = k = count++;
        const p3 = k * 3; P[p3] = x; P[p3 + 1] = y; P[p3 + 2] = z;
      } else k = wVal[slot];
      at[c] = k;
    }
  }
  // edges: which triangles touch them, and whether their normals agree at both ends
  ensureEdgeStorage(all + 16);
  const en = pow2(all * 2 + 16);
  if (en > eCap) { eCap = en; eKeyLo = new Int32Array(en); eKeyHi = new Int32Array(en); eVal = new Int32Array(en); eStamp = new Int32Array(en); eGen = 0; }
  const eg = ++eGen; if (eg === 0x7fffffff) { eStamp.fill(0); eGen = 1; }
  const eMask = eCap - 1;
  let eCount = 0;
  const findEdge = (a, b) => {
    const lo = a < b ? a : b, hi = a < b ? b : a;
    let slot = ((Math.imul(lo, 0x9e3779b1) ^ Math.imul(hi, 0x85ebca6b)) >>> 0) & eMask;
    while (eStamp[slot] === eg) { if (eKeyLo[slot] === lo && eKeyHi[slot] === hi) return eVal[slot]; slot = (slot + 1) & eMask; }
    return -1;
  };
  for (let pi = 0; pi < parts.length; pi++) {
    const p = parts[pi], pv = p.v, pn = p.n, pfrom = p.from, over = p.over;
    for (let t = 0; t < pn; t += 3) {
      const k0 = pfrom + t, a = at[k0], b = at[k0 + 1], d = at[k0 + 2];
      sTriE[k0] = -1;
      if (a === b || b === d || a === d) continue;
      const a3 = a * 3, b3 = b * 3, d3 = d * 3;
      const ux = P[b3] - P[a3], uy = P[b3 + 1] - P[a3 + 1], uz = P[b3 + 2] - P[a3 + 2];
      const vx = P[d3] - P[a3], vy = P[d3 + 1] - P[a3 + 1], vz = P[d3 + 2] - P[a3 + 2];
      let gx = uy * vz - uz * vy, gy = uz * vx - ux * vz, gz = ux * vy - uy * vx;
      const l = Math.hypot(gx, gy, gz); if (l < 1e-9) continue;
      gx /= l; gy /= l; gz /= l;
      for (let j = 0; j < 3; j++) {
        const i = t + j, k = t + (j === 2 ? 0 : j + 1), va = at[pfrom + i], vb = at[pfrom + k];
        const turned = va > vb, lo = turned ? vb : va, hi = turned ? va : vb;
        let slot = ((Math.imul(lo, 0x9e3779b1) ^ Math.imul(hi, 0x85ebca6b)) >>> 0) & eMask;
        while (eStamp[slot] === eg && (eKeyLo[slot] !== lo || eKeyHi[slot] !== hi)) slot = (slot + 1) & eMask;
        let ei;
        if (eStamp[slot] !== eg) {
          eStamp[slot] = eg; eKeyLo[slot] = lo; eKeyHi[slot] = hi; eVal[slot] = ei = eCount++;
          eA[ei] = lo; eB[ei] = hi; eN[ei] = 0; eFlags[ei] = 1;
          const e3 = ei * 3; eG[e3] = gx; eG[e3 + 1] = gy; eG[e3 + 2] = gz;
          eFold[ei] = 1; eFirst[ei] = pi; eLast[ei] = -1;
        } else {
          ei = eVal[slot];
          if (!over) {
            const e3 = ei * 3, dg = eG[e3] * gx + eG[e3 + 1] * gy + eG[e3 + 2] * gz;
            eFold[ei] = Math.min(eFold[ei], dg);
            eLast[ei] = pi;
          }
        }
        sTriE[k0 + j] = ei;
        if (over && eN[ei]) continue;
        const ia = (turned ? k : i) * 11 + 3, ib = (turned ? i : k) * 11 + 3;
        const nax = pv[ia], nay = pv[ia + 1], naz = pv[ia + 2];
        const nbx = pv[ib], nby = pv[ib + 1], nbz = pv[ib + 2];
        const e3 = ei * 3;
        if (eN[ei]++ === 0) {
          eNa[e3] = nax; eNa[e3 + 1] = nay; eNa[e3 + 2] = naz;
          eNb[e3] = nbx; eNb[e3 + 1] = nby; eNb[e3 + 2] = nbz;
          if (nax * nax + nay * nay + naz * naz < 0.5 || nbx * nbx + nby * nby + nbz * nbz < 0.5) eFlags[ei] = 0;
        } else if (eFlags[ei]) {
          if (eNa[e3] * nax + eNa[e3 + 1] * nay + eNa[e3 + 2] * naz < 0.985 ||
              eNb[e3] * nbx + eNb[e3 + 1] * nby + eNb[e3 + 2] * nbz < 0.985 ||
              Math.abs(eG[e3] * gx + eG[e3 + 1] * gy + eG[e3 + 2] * gz) < 0.4) eFlags[ei] = 0;
        }
      }
    }
  }
  // a line that ends in the middle of another one must stay on it: such edges stay straight
  if (eCount > rimEdges.length) rimEdges = new Int32Array(pow2(eCount));
  if (count > endMark.length) { const nc = pow2(count); endMark = new Uint8Array(nc); endsArr = new Int32Array(nc); }
  endMark.fill(0, 0, count);
  let rimN = 0, endsN = 0;
  for (let ei = 0; ei < eCount; ei++) if (eN[ei] < 2) {
    rimEdges[rimN++] = ei;
    const ea = eA[ei], eb = eB[ei];
    if (!endMark[ea]) { endMark[ea] = 1; endsArr[endsN++] = ea; }
    if (!endMark[eb]) { endMark[eb] = 1; endsArr[endsN++] = eb; }
  }
  const endsSlice = endsArr.subarray(0, endsN);
  endsSlice.sort((u, v) => P[u * 3] - P[v * 3]);
  for (let ri = 0; ri < rimN; ri++) {
    const ei = rimEdges[ri], ea = eA[ei], eb = eB[ei], a3 = ea * 3, b3 = eb * 3;
    const ax = P[a3], ay = P[a3 + 1], az = P[a3 + 2], bx = P[b3], by = P[b3 + 1], bz = P[b3 + 2];
    const dx = bx - ax, dy = by - ay, dz = bz - az, l = dx * dx + dy * dy + dz * dz;
    const xLo = (ax < bx ? ax : bx) - 0.0031, xHi = (ax > bx ? ax : bx) + 0.0031;
    const yLo = (ay < by ? ay : by) - 0.0031, yHi = (ay > by ? ay : by) + 0.0031;
    const zLo = (az < bz ? az : bz) - 0.0031, zHi = (az > bz ? az : bz) + 0.0031;
    let lo = 0, hi = endsN;
    while (lo < hi) { const mid = (lo + hi) >>> 1; if (P[endsArr[mid] * 3] < xLo) lo = mid + 1; else hi = mid; }
    let onN = 0;
    for (let k = lo; k < endsN; k++) {
      const q = endsArr[k], q3 = q * 3, qx = P[q3];
      if (qx > xHi) break;
      if (q === ea || q === eb) continue;
      const qy = P[q3 + 1]; if (qy < yLo || qy > yHi) continue;
      const qz = P[q3 + 2]; if (qz < zLo || qz > zHi) continue;
      const x = qx - ax, y = qy - ay, z = qz - az, s = (x * dx + y * dy + z * dz) / l;
      if (s <= 0.001 || s >= 0.999) continue;
      const rx = x - s * dx, ry = y - s * dy, rz = z - s * dz;
      if (rx * rx + ry * ry + rz * rz < 9e-6) {
        if (onN + 2 >= onArr.length) { const na = new Int32Array(onArr.length * 2); na.set(onArr); onArr = na; }
        onArr[onN++] = q;
      }
    }
    if (onN) {
      onArr[onN++] = ea; onArr[onN++] = eb;
      for (let i = 0; i < onN; i++) for (let j = 0; j < i; j++) {
        const f = findEdge(onArr[i], onArr[j]);
        if (f >= 0) eFlags[f] |= 2;
      }
    }
  }
  // the curves: a cubic for each edge, given by its handles, a third of its length away from its ends
  if (count > lineDeg.length) { const nc = pow2(count); lineDeg = new Int32Array(nc); lineHead = new Int32Array(nc + 1); }
  lineDeg.fill(0, 0, count);
  let totalLines = 0;
  for (let ei = 0; ei < eCount; ei++) {
    const a3 = eA[ei] * 3, b3 = eB[ei] * 3;
    const dx = P[b3] - P[a3], dy = P[b3 + 1] - P[a3 + 1], dz = P[b3 + 2] - P[a3 + 2];
    const l = Math.hypot(dx, dy, dz);
    eUx[ei] = dx / l; eUy[ei] = dy / l; eUz[ei] = dz / l; eLen[ei] = l;
    if (eN[ei] < 2 || !(eFlags[ei] & 1)) { lineDeg[eA[ei]]++; lineDeg[eB[ei]]++; totalLines += 2; }
  }
  if (totalLines > lineEdge.length) lineEdge = new Int32Array(pow2(totalLines));
  lineHead[0] = 0;
  for (let q = 0; q < count; q++) lineHead[q + 1] = lineHead[q] + lineDeg[q];
  lineDeg.fill(0, 0, count);
  for (let ei = 0; ei < eCount; ei++) if (eN[ei] < 2 || !(eFlags[ei] & 1)) {
    const a = eA[ei], b = eB[ei];
    lineEdge[lineHead[a] + lineDeg[a]++] = ei;
    lineEdge[lineHead[b] + lineDeg[b]++] = ei;
  }
  const nextLine = (ei, q) => {
    const s = eA[ei] === q ? 1 : -1, ux = eUx[ei] * s, uy = eUy[ei] * s, uz = eUz[ei] * s;
    let best = -1, k = -TURN;
    for (let idx = lineHead[q], end = lineHead[q + 1]; idx < end; idx++) {
      const f = lineEdge[idx]; if (f === ei) continue;
      const fs = eA[f] === q ? 1 : -1;
      const c = ux * (eUx[f] * fs) + uy * (eUy[f] * fs) + uz * (eUz[f] * fs);
      if (c < k) { k = c; best = f; }
    }
    return best;
  };
  for (let ei = 0; ei < eCount; ei++) {
    const fl = eFlags[ei], stiff = (fl & 2) !== 0, smooth = (fl & 1) !== 0 && eN[ei] > 1;
    const e3 = ei * 3, l = eLen[ei];
    const lim = l * 0.14 < MOST ? l * 0.14 : MOST;
    const smoothCurved = smooth && (eNa[e3] * eNb[e3] + eNa[e3 + 1] * eNb[e3 + 1] + eNa[e3 + 2] * eNb[e3 + 2]) < 0.9995;
    let straight = 1;
    for (let end = 0; end < 2; end++) {
      const q = end === 0 ? eA[ei] : eB[ei], s = end === 0 ? 1 : -1;
      const ux = eUx[ei] * s, uy = eUy[ei] * s, uz = eUz[ei] * s;
      let hx = 0, hy = 0, hz = 0;
      if (!stiff) {
        if (smooth) {
          if (smoothCurved) {
            const n = end === 0 ? eNa : eNb;
            const nx = n[e3], ny = n[e3 + 1], nz = n[e3 + 2];
            const dp = ux * nx + uy * ny + uz * nz;
            hx = -dp * nx; hy = -dp * ny; hz = -dp * nz;
          }
        } else {
          const f = nextLine(ei, q);
          if (f >= 0 && nextLine(f, q) === ei) {
            const fs = eA[f] === q ? 1 : -1, flen = eLen[f];
            const vx = eUx[f] * fs, vy = eUy[f] * fs, vz = eUz[f] * fs;
            const tx = ux * l - vx * flen, ty = uy * l - vy * flen, tz = uz * l - vz * flen;
            const m = Math.hypot(tx, ty, tz) || 1;
            const dp = (tx * ux + ty * uy + tz * uz) / m;
            hx = tx / m - ux * dp; hy = ty / m - uy * dp; hz = tz / m - uz * dp;
          }
        }
      }
      const q3 = q * 3, dst = end === 0 ? eHa : eHb;
      if (hx === 0 && hy === 0 && hz === 0) {
        dst[e3] = P[q3] + ux * l / 3; dst[e3 + 1] = P[q3 + 1] + uy * l / 3; dst[e3 + 2] = P[q3 + 2] + uz * l / 3;
      } else {
        straight = 0;
        const m = Math.hypot(hx, hy, hz) * l / 3, k = l / 3 / Math.sqrt(1 + (m / lim) ** 2);
        dst[e3] = P[q3] + ux * l / 3 + hx * k; dst[e3 + 1] = P[q3 + 1] + uy * l / 3 + hy * k; dst[e3 + 2] = P[q3 + 2] + uz * l / 3 + hz * k;
      }
    }
    eStraight[ei] = straight;
  }
  // division of the triangles, as fine as their curves need it (all LODs share one vertex buffer)
  const I0 = idxOuts[0], I1 = idxOuts[1], I2 = idxOuts[2], allLods = lods > 1;
  vNv = I0.ni = I1.ni = I2.ni = 0;
  const ranges0 = new Array(parts.length), ranges1 = allLods ? new Array(parts.length) : null, ranges2 = allLods ? new Array(parts.length) : null;

  for (let pi = 0; pi < parts.length; pi++) {
    const p = parts[pi], pv = p.v, pn = p.n, pfrom = p.from, pFlat = !!p.flat;
    const s0 = I0.ni, s1 = I1.ni, s2 = I2.ni;
    curPStamp = ++partStamp; if (curPStamp === 0x7fffffff) { cStamp.fill(0); rStamp.fill(0); curPStamp = partStamp = 1; }
    ensureRows(pn);
    rCount = 0;
    const sn = pow2(pn * 2 + 16);
    if (sn > seenCap) { seenCap = sn; seenHt = new Int32Array(sn); seenStamp = new Int32Array(sn); seenGen = 0; }
    if (pn > seenAt.length) { const nc = pow2(pn); seenAt = new Int32Array(nc); seenOff = new Int32Array(nc); seenCol = new Float64Array(nc); }
    const sg = ++seenGen; if (sg === 0x7fffffff) { seenStamp.fill(0); seenGen = 1; }
    const sMask = seenCap - 1;
    let seenN = 0;

    for (let t = 0; t < pn; t += 3) {
      const k0 = pfrom + t;
      ta = at[k0]; tb = at[k0 + 1]; tc = at[k0 + 2];
      if (ta === tb || tb === tc || ta === tc) continue;
      te0 = sTriE[k0];
      if (te0 >= 0) { te1 = sTriE[k0 + 1]; te2 = sTriE[k0 + 2]; }
      else { te0 = findEdge(ta, tb); if (te0 < 0) continue; te1 = findEdge(tb, tc); if (te1 < 0) continue; te2 = findEdge(tc, ta); if (te2 < 0) continue; }
      const O0 = t * 11, O1 = O0 + 11, O2 = O0 + 22;
      col2 = pv[O2 + 8];
      col0 = pFlat ? col2 : pv[O0 + 8];
      col1 = pFlat ? col2 : pv[O1 + 8];
      n0x = pv[O0 + 3]; n0y = pv[O0 + 4]; n0z = pv[O0 + 5]; u0 = pv[O0 + 6]; v0t = pv[O0 + 7];
      n1x = pv[O1 + 3]; n1y = pv[O1 + 4]; n1z = pv[O1 + 5]; u1 = pv[O1 + 6]; v1t = pv[O1 + 7];
      n2x = pv[O2 + 3]; n2y = pv[O2 + 4]; n2z = pv[O2 + 5]; u2 = pv[O2 + 6]; v2t = pv[O2 + 7];
      for (let j = 0; j < 3; j++) {
        const av = j === 0 ? ta : j === 1 ? tb : tc;
        const o = j === 0 ? O0 : j === 1 ? O1 : O2;
        const col = j === 0 ? col0 : j === 1 ? col1 : col2;
        const nx = pv[o + 3], ny = pv[o + 4], nz = pv[o + 5], tu = pv[o + 6], tv = pv[o + 7];
        let slot = ((Math.imul(av, 0x9e3779b1) ^ Math.imul((nx * 1024) | 0, 73856093) ^ Math.imul((ny * 1024) | 0, 19349663) ^ Math.imul((nz * 1024) | 0, 83492791) ^ Math.imul((tu * 1024) | 0, 2654435761) ^ Math.imul((tv * 1024) | 0, 2246822519) ^ (col | 0)) >>> 0) & sMask;
        let k = -1;
        while (seenStamp[slot] === sg) {
          const kk = seenHt[slot], so = seenOff[kk];
          if (seenAt[kk] === av && seenCol[kk] === col && pv[so + 3] === nx && pv[so + 4] === ny && pv[so + 5] === nz && pv[so + 6] === tu && pv[so + 7] === tv) { k = kk; break; }
          slot = (slot + 1) & sMask;
        }
        if (k < 0) { k = seenN++; seenStamp[slot] = sg; seenHt[slot] = k; seenAt[k] = av; seenOff[k] = o; seenCol[k] = col; }
        if (j === 0) id0 = k; else if (j === 1) id1 = k; else id2 = k;
      }
      const a3 = ta * 3, b3 = tb * 3, c3 = tc * 3;
      pax = P[a3]; pay = P[a3 + 1]; paz = P[a3 + 2];
      pbx = P[b3]; pby = P[b3 + 1]; pbz = P[b3 + 2];
      pcx = P[c3]; pcy = P[c3 + 1]; pcz = P[c3 + 2];
      // Fast path: all three edges are straight -> open() is always false for all 3 LODs
      if (eStraight[te0] && eStraight[te1] && eStraight[te2]) {
        let v0, v1, v2;
        if (cStamp[id0] === curPStamp) v0 = cVert[id0];
        else { cStamp[id0] = curPStamp; v0 = cVert[id0] = emitVertex(Math.fround(pax), Math.fround(pay), Math.fround(paz), n0x, n0y, n0z, u0, v0t, col0); }
        if (cStamp[id1] === curPStamp) v1 = cVert[id1];
        else { cStamp[id1] = curPStamp; v1 = cVert[id1] = emitVertex(Math.fround(pbx), Math.fround(pby), Math.fround(pbz), n1x, n1y, n1z, u1, v1t, col1); }
        if (cStamp[id2] === curPStamp) v2 = cVert[id2];
        else { cStamp[id2] = curPStamp; v2 = cVert[id2] = emitVertex(Math.fround(pcx), Math.fround(pcy), Math.fround(pcz), n2x, n2y, n2z, u2, v2t, col2); }
        pushTri(I0, v0, v1, v2); if (allLods) { pushTri(I1, v0, v1, v2); pushTri(I2, v0, v1, v2); }
        continue;
      }
      const e03 = te0 * 3, e13 = te1 * 3, e23 = te2 * 3;
      te0a = eA[te0] === ta ? 1 : 0;
      if (te0a) { ab1x = eHa[e03]; ab1y = eHa[e03 + 1]; ab1z = eHa[e03 + 2]; ab2x = eHb[e03]; ab2y = eHb[e03 + 1]; ab2z = eHb[e03 + 2]; }
      else { ab1x = eHb[e03]; ab1y = eHb[e03 + 1]; ab1z = eHb[e03 + 2]; ab2x = eHa[e03]; ab2y = eHa[e03 + 1]; ab2z = eHa[e03 + 2]; }
      te1a = eA[te1] === tb ? 1 : 0;
      if (te1a) { bc1x = eHa[e13]; bc1y = eHa[e13 + 1]; bc1z = eHa[e13 + 2]; bc2x = eHb[e13]; bc2y = eHb[e13 + 1]; bc2z = eHb[e13 + 2]; }
      else { bc1x = eHb[e13]; bc1y = eHb[e13 + 1]; bc1z = eHb[e13 + 2]; bc2x = eHa[e13]; bc2y = eHa[e13 + 1]; bc2z = eHa[e13 + 2]; }
      te2a = eA[te2] === tc ? 1 : 0;
      if (te2a) { ca1x = eHa[e23]; ca1y = eHa[e23 + 1]; ca1z = eHa[e23 + 2]; ca2x = eHb[e23]; ca2y = eHb[e23 + 1]; ca2z = eHb[e23 + 2]; }
      else { ca1x = eHb[e23]; ca1y = eHb[e23 + 1]; ca1z = eHb[e23 + 2]; ca2x = eHa[e23]; ca2y = eHa[e23 + 1]; ca2z = eHa[e23 + 2]; }
      midx = (eHa[e03] + eHb[e03] + eHa[e13] + eHb[e13] + eHa[e23] + eHb[e23]) / 4 - (pax + pbx + pcx) / 6;
      midy = (eHa[e03 + 1] + eHb[e03 + 1] + eHa[e13 + 1] + eHb[e13 + 1] + eHa[e23 + 1] + eHb[e23 + 1]) / 4 - (pay + pby + pcy) / 6;
      midz = (eHa[e03 + 2] + eHb[e03 + 2] + eHa[e13 + 2] + eHb[e13 + 2] + eHa[e23 + 2] + eHb[e23 + 2]) / 4 - (paz + pbz + pcz) / 6;
      for (let j = 0; j < 3; j++) {
        const ei = j === 0 ? te0 : j === 1 ? te1 : te2;
        const oa = (j === 0 ? O0 : j === 1 ? O1 : O2) + 3, ob = (j === 0 ? O1 : j === 1 ? O2 : O0) + 3;
        const nx = pv[oa] + pv[ob], ny = pv[oa + 1] + pv[ob + 1], nz = pv[oa + 2] + pv[ob + 2];
        const l = Math.sqrt(nx * nx + ny * ny + nz * nz);
        let rx, ry, rz;
        if (l < 0.2 || (eFlags[ei] & 2) || !(eFlags[ei] & 1) || eN[ei] < 2 || pv[oa] * pv[ob] + pv[oa + 1] * pv[ob + 1] + pv[oa + 2] * pv[ob + 2] > 0.9995) {
          if (l < 0.2) { rx = nx; ry = ny; rz = nz; } else { rx = nx * 0.5; ry = ny * 0.5; rz = nz * 0.5; }
        } else {
          const f3 = j === 0 ? a3 : j === 1 ? b3 : c3, g3 = j === 0 ? b3 : j === 1 ? c3 : a3;
          const dx = P[g3] - P[f3], dy = P[g3 + 1] - P[f3 + 1], dz = P[g3 + 2] - P[f3 + 2];
          const dl = Math.sqrt(dx * dx + dy * dy + dz * dz);
          let s = (dx * nx + dy * ny + dz * nz) / l / dl;
          if (s < -0.35) s = -0.35; else if (s > 0.35) s = 0.35;
          s = s * 2 / dl;
          const mx = nx / l - s * dx, my = ny / l - s * dy, mz = nz / l - s * dz, h = Math.sqrt(mx * mx + my * my + mz * mz) || 1;
          rx = mx / h; ry = my / h; rz = mz / h;
        }
        if (j === 0) { b0x = rx; b0y = ry; b0z = rz; } else if (j === 1) { b1x = rx; b1y = ry; b1z = rz; } else { b2x = rx; b2y = ry; b2z = rz; }
      }
      curStamp = ++gStamp; if (curStamp === 0x7fffffff) { gridStamp.fill(0); ownStamp.fill(0); curStamp = gStamp = 1; }
      gridStamp[272] = curStamp; gridX[272] = pax; gridY[272] = pay; gridZ[272] = paz;
      gridStamp[16] = curStamp; gridX[16] = pbx; gridY[16] = pby; gridZ[16] = pbz;
      gridStamp[0] = curStamp; gridX[0] = pcx; gridY[0] = pcy; gridZ[0] = pcz;
      const pre0 = I0.ni;
      curOut = I0; curTol2 = TOL2_0; cut(CELLS, 0, 0, CELLS, 0, 0);
      if (allLods) {
        if (I0.ni === pre0 + 3) {
          const v0 = I0.I[pre0], v1 = I0.I[pre0 + 1], v2 = I0.I[pre0 + 2];
          pushTri(I1, v0, v1, v2); pushTri(I2, v0, v1, v2);
        } else {
          const pre1 = I1.ni;
          curOut = I1; curTol2 = TOL2_1; cut(CELLS, 0, 0, CELLS, 0, 0);
          if (I1.ni === pre1 + 3) pushTri(I2, I1.I[pre1], I1.I[pre1 + 1], I1.I[pre1 + 2]);
          else { curOut = I2; curTol2 = TOL2_2; cut(CELLS, 0, 0, CELLS, 0, 0); }
        }
      }
    }
    ranges0[pi] = [s0, I0.ni - s0];
    if (allLods) { ranges1[pi] = [s1, I1.ni - s1]; ranges2[pi] = [s2, I2.ni - s2]; }
  }
  const offI1 = I0.ni, offI2 = I0.ni + I1.ni;
  if (allLods) for (let pi = 0; pi < parts.length; pi++) { ranges1[pi][0] += offI1; ranges2[pi][0] += offI2; }
  const levels = allLods ? [ranges0, ranges1, ranges2] : [ranges0];

  let tLen = 0;
  for (let pi = 0; pi < parts.length; pi++) if (parts[pi].t === 0) tLen += parts[pi].n * 3;
  const T = new Float64Array(tLen);
  let to = 0;
  for (let pi = 0; pi < parts.length; pi++) {
    const p = parts[pi]; if (p.t !== 0) continue;
    const pv = p.v, pn = p.n;
    for (let i = 0, o = 0; i < pn; i++, o += 11) { T[to++] = pv[o]; T[to++] = pv[o + 1]; T[to++] = pv[o + 2]; }
  }
  const own = fittings(T);
  const nvOwn = own.V.length / 9, nvRear = rear.V.length / 9;
  const firstOwn = vNv, firstRear = firstOwn + nvOwn, totalV = firstRear + nvRear;
  const totalI = offI2 + I2.ni + own.I.length + rear.I.length;
  const extra = [offI2 + I2.ni, own.I.length + rear.I.length];

  const B = new ArrayBuffer(totalV * WORDS * 4), F = new Float32Array(B), U = new Uint32Array(B);
  U.set(vU.subarray(0, vNv * WORDS), 0);
  let vo = firstOwn * WORDS;
  for (const src of [own.V, rear.V]) {
    for (let i = 0; i < src.length; i += 9, vo += WORDS) {
      F[vo] = src[i]; F[vo + 1] = src[i + 1]; F[vo + 2] = src[i + 2];
      F[vo + 3] = src[i + 6]; F[vo + 4] = src[i + 7];
      U[vo + 5] = src[i + 8]; U[vo + 6] = packNormal(src[i + 3], src[i + 4], src[i + 5]);
    }
  }
  const index = totalV > 65535 ? new Uint32Array(totalI) : new Uint16Array(totalI);
  index.set(I0.I.subarray(0, I0.ni), 0);
  if (allLods) { index.set(I1.I.subarray(0, I1.ni), offI1); index.set(I2.I.subarray(0, I2.ni), offI2); }
  let io = offI2 + I2.ni;
  for (let i = 0, n = own.I.length, src = own.I; i < n; i++) index[io++] = src[i] + firstOwn;
  for (let i = 0, n = rear.I.length, src = rear.I; i < n; i++) index[io++] = src[i] + firstRear;

  if (!needEdges) return { data: U, index, levels, extra, lamps };
  const edges = new Array(eCount);
  for (let ei = 0; ei < eCount; ei++) {
    const e3 = ei * 3;
    edges[ei] = {
      a: eA[ei], b: eB[ei], n: eN[ei], smooth: (eFlags[ei] & 1) !== 0,
      fold: eFold[ei], first: eFirst[ei], last: eLast[ei] < 0 ? undefined : eLast[ei],
      ha: [eHa[e3], eHa[e3 + 1], eHa[e3 + 2]], hb: [eHb[e3], eHb[e3 + 1], eHb[e3 + 2]],
    };
  }
  return { data: U, index, levels, extra, lamps, edges, P: P.slice(0, count * 3) };
}
// Parts that the original's cars do not have: an antenna and hooks to tow the car away by. Where they go is found by feeling along the body: `T`: its triangles, nine numbers each. Gives corners as in rounded() above and triangles
export function fittings(T) {
  const V = [], I = [], n = T.length, nTri = n / 9;
  if (nTri * 6 > hitBox.length) hitBox = new Float64Array(pow2(nTri) * 6);
  const hb = hitBox;
  for (let t = 0, i = 0, bo = 0; t < nTri; t++, i += 9, bo += 6) {
    const x0 = T[i], x1 = T[i + 3], x2 = T[i + 6], y0 = T[i + 1], y1 = T[i + 4], y2 = T[i + 7], z0 = T[i + 2], z1 = T[i + 5], z2 = T[i + 8];
    hb[bo] = x0 < x1 ? (x0 < x2 ? x0 : x2) : (x1 < x2 ? x1 : x2);
    hb[bo + 1] = x0 > x1 ? (x0 > x2 ? x0 : x2) : (x1 > x2 ? x1 : x2);
    hb[bo + 2] = y0 < y1 ? (y0 < y2 ? y0 : y2) : (y1 < y2 ? y1 : y2);
    hb[bo + 3] = y0 > y1 ? (y0 > y2 ? y0 : y2) : (y1 > y2 ? y1 : y2);
    hb[bo + 4] = z0 < z1 ? (z0 < z2 ? z0 : z2) : (z1 < z2 ? z1 : z2);
    hb[bo + 5] = z0 > z1 ? (z0 > z2 ? z0 : z2) : (z1 > z2 ? z1 : z2);
  }
  const hit = (o, k, way, face) => {
    let bestS = 0, bestFlat = 0, hasBest = false;
    if (k === 1) {
      const ox = o[0], oz = o[2];
      for (let t = 0, i = 0, bo = 0; t < nTri; t++, i += 9, bo += 6) {
        if (oz < hb[bo + 4] || oz > hb[bo + 5] || ox < hb[bo] || ox > hb[bo + 1]) continue;
        const x0 = T[i + 2] - oz, y0 = T[i] - ox, x1 = T[i + 5] - oz, y1 = T[i + 3] - ox, x2 = T[i + 8] - oz, y2 = T[i + 6] - ox;
        const w2 = x0 * y1 - x1 * y0, w0 = x1 * y2 - x2 * y1, w1 = x2 * y0 - x0 * y2, all = w0 + w1 + w2;
        if (Math.abs(all) < 1e-9 || w0 * all < 0 || w1 * all < 0 || w2 * all < 0) continue;
        const s = (w0 * T[i + 1] + w1 * T[i + 4] + w2 * T[i + 7]) / all;
        if (hasBest && (s - bestS) * way > 0) continue;
        const ux = T[i + 3] - T[i], uy = T[i + 4] - T[i + 1], uz = T[i + 5] - T[i + 2];
        const vx = T[i + 6] - T[i], vy = T[i + 7] - T[i + 1], vz = T[i + 8] - T[i + 2];
        const gx = uy * vz - uz * vy, gy = uz * vx - ux * vz, gz = ux * vy - uy * vx;
        bestS = s; bestFlat = Math.abs(gy) / (Math.sqrt(gx * gx + gy * gy + gz * gz) || 1); hasBest = true;
      }
    } else if (k === 0) {
      const oy = o[1], oz = o[2];
      for (let t = 0, i = 0, bo = 0; t < nTri; t++, i += 9, bo += 6) {
        if (oz < hb[bo + 4] || oz > hb[bo + 5] || oy < hb[bo + 2] || oy > hb[bo + 3]) continue;
        const x0 = T[i + 1] - oy, y0 = T[i + 2] - oz, x1 = T[i + 4] - oy, y1 = T[i + 5] - oz, x2 = T[i + 7] - oy, y2 = T[i + 8] - oz;
        const w2 = x0 * y1 - x1 * y0, w0 = x1 * y2 - x2 * y1, w1 = x2 * y0 - x0 * y2, all = w0 + w1 + w2;
        if (Math.abs(all) < 1e-9 || w0 * all < 0 || w1 * all < 0 || w2 * all < 0) continue;
        const s = (w0 * T[i] + w1 * T[i + 3] + w2 * T[i + 6]) / all;
        if (hasBest && (s - bestS) * way > 0) continue;
        const ux = T[i + 3] - T[i], uy = T[i + 4] - T[i + 1], uz = T[i + 5] - T[i + 2];
        const vx = T[i + 6] - T[i], vy = T[i + 7] - T[i + 1], vz = T[i + 8] - T[i + 2];
        const gx = uy * vz - uz * vy, gy = uz * vx - ux * vz, gz = ux * vy - uy * vx;
        bestS = s; bestFlat = Math.abs(gx) / (Math.sqrt(gx * gx + gy * gy + gz * gz) || 1); hasBest = true;
      }
    } else {
      const ox = o[0], oy = o[1];
      for (let t = 0, i = 0, bo = 0; t < nTri; t++, i += 9, bo += 6) {
        if (ox < hb[bo] || ox > hb[bo + 1] || oy < hb[bo + 2] || oy > hb[bo + 3]) continue;
        const x0 = T[i] - ox, y0 = T[i + 1] - oy, x1 = T[i + 3] - ox, y1 = T[i + 4] - oy, x2 = T[i + 6] - ox, y2 = T[i + 7] - oy;
        const w2 = x0 * y1 - x1 * y0, w0 = x1 * y2 - x2 * y1, w1 = x2 * y0 - x0 * y2, all = w0 + w1 + w2;
        if (Math.abs(all) < 1e-9 || w0 * all < 0 || w1 * all < 0 || w2 * all < 0) continue;
        const s = (w0 * T[i + 2] + w1 * T[i + 5] + w2 * T[i + 8]) / all;
        if (hasBest && (s - bestS) * way > 0) continue;
        const ux = T[i + 3] - T[i], uy = T[i + 4] - T[i + 1], uz = T[i + 5] - T[i + 2];
        const vx = T[i + 6] - T[i], vy = T[i + 7] - T[i + 1], vz = T[i + 8] - T[i + 2];
        const gx = uy * vz - uz * vy, gy = uz * vx - ux * vz, gz = ux * vy - uy * vx;
        bestS = s; bestFlat = Math.abs(gz) / (Math.sqrt(gx * gx + gy * gy + gz * gz) || 1); hasBest = true;
      }
    }
    return hasBest && bestFlat > face ? bestS : null;
  };
  const tube = (P, R, col, side) => {
    const ex = side[0], ey = side[1], ez = side[2], lastIdx = P.length - 1;
    let old0 = -1;
    for (let i = 0; i <= lastIdx; i++) {
      const q = P[i > 0 ? i - 1 : 0], z = P[i < lastIdx ? i + 1 : lastIdx], p = P[i], rad = R[i];
      const dx = z[0] - q[0], dy = z[1] - q[1], dz = z[2] - q[2], l = Math.sqrt(dx * dx + dy * dy + dz * dz);
      const tx = dx / l, ty = dy / l, tz = dz / l;
      const fx = ty * ez - tz * ey, fy = tz * ex - tx * ez, fz = tx * ey - ty * ex;
      const ring0 = V.length / 9;
      for (let k = 0; k < 6; k++) {
        const ca = Math.cos(k / 6 * 2 * Math.PI), sa = Math.sin(k / 6 * 2 * Math.PI);
        const mx = ex * ca + fx * sa, my = ey * ca + fy * sa, mz = ez * ca + fz * sa;
        V.push(p[0] + mx * rad, p[1] + my * rad, p[2] + mz * rad, mx, my, mz, 0, 0, col);
      }
      if (old0 >= 0) for (let k = 0; k < 6; k++) { const k1 = (k + 1) % 6; I.push(old0 + k, old0 + k1, ring0 + k, ring0 + k, old0 + k1, ring0 + k1); }
      old0 = ring0;
    }
  };
  // In place of texture coordinates, the offset from the edge, marked for place() in shaders.js.
  wing(T, (p, m, col, x, y) => (V.push(p[0], p[1], p[2], m[0], m[1], m[2], x - 32, y, col), V.length / 9 - 1), I);
  // a rising floor under the tail, but not on the 911: its engine hangs behind the rear axle, where the floor would have to rise. It is the only racing car here that ends so soon (2 m from its middle)
  let tail = 0; for (let i = 0; i < n; i += 3) if (T[i] < tail) tail = T[i];
  if (tail < -2.01) diffuser(hit, V, I); splitter(T, V, I, hit);
  // antenna: on the roof behind its highest point, on open cars on the deck in front of the driver
  let top = null, x0 = 0; for (let x = -0.9; x <= 0.9; x += 0.1) { const y = hit([x, 0, 0.02], 1, -1, 0.8); if (y !== null && (top === null || y > top)) { top = y; x0 = x; } } if (top !== null) { const wide = [-0.28, 0.28].every(z => { const y = hit([x0, 0, z], 1, -1, 0.7); return y !== null && y > top - 0.09; }); for (const [x, z] of wide ? [[x0 - 0.22, 0.13], [x0 - 0.1, 0.1], [x0, 0.02]] : [[1.25, 0.2], [1.05, 0.2], [1.45, 0.12]]) { const y = hit([x, 0, z], 1, -1, 0.85); if (y === null) continue; const l = wide ? 0.36 : 0.30; tube([[x, y - 0.01, z], [x, y + 0.012, z], [x - 0.003, y + 0.03, z]], [0.021, 0.017, 0.007], 0xff141414, [0, 0, 1]); tube([0, 0.33, 0.66, 1].map(t => [x - 0.003 - l * 0.30 * t - 0.03 * t * t, y + 0.03 + l * t, z]), [0.0042, 0.0036, 0.003, 0.0022], 0xff101010, [0, 0, 1]); break; } }
  // hooks at the tail on the right and at the nose on the left, far out: in the middle there are names
  for (const [way, side] of [[-1, 1], [1, -1]]) { let at = null; for (const q of [0.62, 0.68, 0.56, 0.5, 0.44].map(z => z * side)) for (let y = 0.22; y < 0.5 && !at; y += 0.04) { const x = hit([0, y, q], 0, -way, 0.55); if (x !== null && x * way > 1.6 && [[0.05, 0], [-0.05, 0], [0, 0.06], [0, -0.06]].every(([a, b]) => { const n = hit([0, y + a, q + b], 0, -way, 0.4); return n !== null && Math.abs(n - x) < 0.08; })) at = [x, y, q]; } if (!at) continue; const [x, y, q] = at; tube(Array.from({ length: 9 }, (_, i) => { const a = i / 8 * Math.PI; return [x + way * (Math.sin(a) * 0.055 - 0.008), y + 0.034 * Math.cos(a), q]; }), Array(9).fill(0.0085), 0xffc81e10, [0, 0, 1]); }
  return { V, I };
}
if (globalThis.WorkerGlobalScope && self.name === 'rounder') onmessage = ({ data: { id, parts } }) => { try { const { data, index, levels, extra, lamps } = rounded(parts, { needEdges: false }); postMessage({ id, data, index, levels, extra, lamps }, [data.buffer, index.buffer]); } catch (e) { console.warn('A car stays as it is: ' + e.message); postMessage({ id }); } };
