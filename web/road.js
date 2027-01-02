// How the road lies: where it ends (edge.js), and for every piece of it which way of its texture runs along the road, and how many metres one repeat of the texture is along and across. The game knows nothing of the kind; the surface of the road (shaders.js, poster.js) and the trees (wood.js) want to know it.
import { raceTrack } from './edge.js';
const BARS = new Set([5, 8, 9, 12]), SIDE = 12; // classes of which walls are made: concrete, metal, signs, tyres; metres: squares in which the direction of the road is kept
// T: the track as in scene.js, X: its corners, 8 numbers each, I: its triangles
export function course(T, X, I) {
  const track = T.racing.some(x => x), { is, edges } = raceTrack(X, I, T.E, k => track ? T.racing[k] && 1 + T.racing[k] : +(T.classOf[k] === 1), k => track && T.classOf[k] === 1 && !T.racing[k], k => BARS.has(T.classOf[k]));
  let gx0 = 1e9, gx1 = -1e9, gz0 = 1e9, gz1 = -1e9;
  for (let ei = 0; ei < edges.length; ei++) {
    const r = edges[ei], dx = r[3] - r[0], dz = r[5] - r[2], l = Math.hypot(dx, dz); if (l < 0.5) continue;
    const m = Math.ceil(l / 6);
    for (let j = 0; j < m; j++) {
      const f = (j + 0.5) / m, cx = Math.floor((r[0] + dx * f) / SIDE), cz = Math.floor((r[2] + dz * f) / SIDE);
      if (cx < gx0) gx0 = cx; if (cx > gx1) gx1 = cx; if (cz < gz0) gz0 = cz; if (cz > gz1) gz1 = cz;
    }
  }
  const gw = gx1 >= gx0 ? gx1 - gx0 + 1 : 0, gh = gz1 >= gz0 ? gz1 - gz0 + 1 : 0;
  const g0 = new Float64Array(gw * gh), g1 = new Float64Array(gw * gh);
  for (let ei = 0; ei < edges.length; ei++) {
    const r = edges[ei], dx = r[3] - r[0], dz = r[5] - r[2], l = Math.hypot(dx, dz); if (l < 0.5) continue;
    const m = Math.ceil(l / 6), a0 = (dx * dx - dz * dz) / l / m, a1 = 2 * dx * dz / l / m;
    for (let j = 0; j < m; j++) {
      const f = (j + 0.5) / m, idx = (Math.floor((r[2] + dz * f) / SIDE) - gz0) * gw + (Math.floor((r[0] + dx * f) / SIDE) - gx0);
      g0[idx] += a0; g1[idx] += a1;
    }
  }
  let wx = 0, wz = 0, lastC = 1e9, lastD = 1e9;
  const way = (x, z) => {
    const c = Math.floor(x / SIDE), d = Math.floor(z / SIDE);
    if (c === lastC && d === lastD) return;
    lastC = c; lastD = d;
    let p = 0, q = 0;
    for (let r = 0; r < 4 && p * p + q * q < 4; r++) {
      for (let i = -r; i <= r; i++) {
        const ci = c + i - gx0; if (ci < 0 || ci >= gw) continue;
        if (i === -r || i === r) {
          for (let j = -r; j <= r; j++) {
            const dj = d + j - gz0; if (dj < 0 || dj >= gh) continue;
            const idx = dj * gw + ci; p += g0[idx]; q += g1[idx];
          }
        } else {
          let dj = d - r - gz0; if (dj >= 0 && dj < gh) { const idx = dj * gw + ci; p += g0[idx]; q += g1[idx]; }
          dj = d + r - gz0; if (dj >= 0 && dj < gh) { const idx = dj * gw + ci; p += g0[idx]; q += g1[idx]; }
        }
      }
    }
    const w = Math.atan2(q, p) * 0.5; wx = Math.cos(w); wz = Math.sin(w);
  };
  // of element k: does v run across the road (otherwise u)? Repeats per metre of u and v. null: it stands upright
  const lies = new Array(T.E.length);
  for (let k = 0; k < T.E.length; k++) {
    const e = T.E[k]; let u = 0, v = 0, su = 0, sv = 0, area = 0;
    for (let i = e.first, end = e.first + e.count; i < end; i += 3) {
      const a = I[i] * 8, b = I[i + 1] * 8, c = I[i + 2] * 8, ax = X[a], az = X[a + 2], bx = X[b], bz = X[b + 2], cx = X[c], cz = X[c + 2];
      const x1 = bx - ax, z1 = bz - az, x2 = cx - ax, z2 = cz - az, d = x1 * z2 - x2 * z1; if (d > -1e-3 && d < 1e-3) continue;
      const inv = 1 / d, u1 = X[b + 4] - X[a + 4], v1 = X[b + 5] - X[a + 5], u2 = X[c + 4] - X[a + 4], v2 = X[c + 5] - X[a + 5];
      const gu0 = (u1 * z2 - u2 * z1) * inv, gu1 = (x1 * u2 - x2 * u1) * inv, gv0 = (v1 * z2 - v2 * z1) * inv, gv1 = (x1 * v2 - x2 * v1) * inv;
      const lu = Math.hypot(gu0, gu1), lv = Math.hypot(gv0, gv1);
      way((ax + bx + cx) / 3, (az + bz + cz) / 3);
      const A = d < 0 ? -d : d;
      u += A * Math.abs(gu0 * wx + gu1 * wz) / (lu || 1); v += A * Math.abs(gv0 * wx + gv1 * wz) / (lv || 1);
      su += A * lu; sv += A * lv; area += A;
    }
    lies[k] = area ? { turn: u > v, su: su / area, sv: sv / area } : null;
  }
  return { is, edges, track, lies }; }

// For what is drawn along the road, such as brush strokes: per corner of the race track how many metres across and along it lies, and which way across is: four numbers. The texture of the game starts anew, mirrored or shifted from one piece of the road to the next, and strokes would be cut off there; these numbers go on without a gap, all around the circuit.
// Which way the road runs is taken from its edges nearby. Then numbers are looked for that grow by a metre per metre across it (least squares), over all pieces at once
const NEXT = 7, REACH = 21, TILE = 150; // metres: how much an edge at a distance still counts, up to where; along the road the numbers come round to the start after a multiple of TILE, the length of the strokes' picture
export function strokes(T, X, I) {
  const { is, edges } = T.course, nv = X.length >> 3, out = new Float32Array(X.length / 2);
  // points: corners of all pieces at the same place are one
  let pCap = 4096, n = 0, px = new Float64Array(pCap), py = new Float64Array(pCap), pz = new Float64Array(pCap);
  const growP = () => { const nc = pCap << 1, g = a => { const b = new Float64Array(nc); b.set(a); return b; }; px = g(px); py = g(py); pz = g(pz); pCap = nc; };
  let fCap = 8192, nF = 0, fa = new Int32Array(fCap), fb = new Int32Array(fCap), fc = new Int32Array(fCap);
  const growF = () => { const nc = fCap << 1, g = a => { const b = new Int32Array(nc); b.set(a); return b; }; fa = g(fa); fb = g(fb); fc = g(fc); fCap = nc; };
  const of = new Int32Array(nv).fill(-1), spots = new Map();
  const findOrAdd = v => {
    let b = of[v]; if (b >= 0) return b;
    const x = X[v * 8], y = X[v * 8 + 1], z = X[v * 8 + 2], cx = Math.floor(x), cz = Math.floor(z);
    outer: for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) {
      const l = spots.get((cx + i) * 65536 + (cz + j)); if (!l) continue;
      for (let t = 0; t < l.length; t++) { const p = l[t]; if (Math.abs(px[p] - x) < 0.15 && Math.abs(pz[p] - z) < 0.15 && Math.abs(py[p] - y) < 0.5) { b = p; break outer; } }
    }
    if (b < 0) {
      if (n === pCap) growP();
      b = n++; px[b] = x; py[b] = y; pz[b] = z;
      const q = cx * 65536 + cz, l = spots.get(q); if (l) l.push(b); else spots.set(q, [b]);
    }
    return of[v] = b;
  };
  for (let k = 0; k < T.E.length; k++) {
    if (!is[k]) continue;
    const e = T.E[k], end = e.first + e.count;
    for (let i = e.first; i < end; i += 3) {
      const t0 = findOrAdd(I[i]), t1 = findOrAdd(I[i + 1]), t2 = findOrAdd(I[i + 2]);
      if (t0 !== t1 && t1 !== t2 && t2 !== t0) { if (nF === fCap) growF(); fa[nF] = t0; fb[nF] = t1; fc[nF] = t2; nF++; }
    }
  }
  if (!n) return out;
  // which way the road runs there, forwards or backwards (CSR grid of edges at cell size REACH)
  const nE = edges.length, ex = new Float64Array(nE), ey = new Float64Array(nE), ez = new Float64Array(nE), ea = new Float64Array(nE), eb = new Float64Array(nE);
  const ecX = new Int32Array(nE), ecZ = new Int32Array(nE);
  let mE = 0, sx0 = 1e9, sx1 = -1e9, sz0 = 1e9, sz1 = -1e9;
  for (let i = 0; i < nE; i++) {
    const e = edges[i], dx = e[3] - e[0], dz = e[5] - e[2], l = Math.hypot(dx, dz); if (l <= 0.05) continue;
    const mx = (e[0] + e[3]) / 2, my = (e[1] + e[4]) / 2, mz = (e[2] + e[5]) / 2;
    const cx = Math.floor(mx / REACH), cz = Math.floor(mz / REACH);
    ex[mE] = mx; ey[mE] = my; ez[mE] = mz; ea[mE] = (dx * dx - dz * dz) / l; eb[mE] = 2 * dx * dz / l; ecX[mE] = cx; ecZ[mE] = cz; mE++;
    if (cx < sx0) sx0 = cx; if (cx > sx1) sx1 = cx; if (cz < sz0) sz0 = cz; if (cz > sz1) sz1 = cz;
  }
  const sw = mE ? sx1 - sx0 + 1 : 0, sh = mE ? sz1 - sz0 + 1 : 0, sOff = new Int32Array(sw * sh + 1);
  for (let i = 0; i < mE; i++) sOff[(ecZ[i] - sz0) * sw + (ecX[i] - sx0) + 1]++;
  for (let i = 1; i < sOff.length; i++) sOff[i] += sOff[i - 1];
  const sCur = sOff.slice(0, sw * sh), sIdx = new Int32Array(mE);
  for (let i = 0; i < mE; i++) sIdx[sCur[(ecZ[i] - sz0) * sw + (ecX[i] - sx0)]++] = i;
  const wayX = new Float64Array(n), wayZ = new Float64Array(n);
  for (let p = 0; p < n; p++) {
    const x = px[p], y = py[p], z = pz[p], cx = Math.floor(x / REACH) - sx0, cz = Math.floor(z / REACH) - sz0;
    let a = 0, b = 0;
    for (let i = -1; i < 2; i++) {
      const ci = cx + i; if (ci < 0 || ci >= sw) continue;
      for (let j = -1; j < 2; j++) {
        const cj = cz + j; if (cj < 0 || cj >= sh) continue;
        const c = cj * sw + ci;
        for (let t = sOff[c], te = sOff[c + 1]; t < te; t++) {
          const ei = sIdx[t]; if (Math.abs(ey[ei] - y) > 4) continue;
          const dx = ex[ei] - x, dz = ez[ei] - z, w = Math.exp(-(dx * dx + dz * dz) / (2 * NEXT * NEXT));
          a += ea[ei] * w; b += eb[ei] * w;
        }
      }
    }
    const ang = Math.atan2(b, a) / 2; wayX[p] = Math.cos(ang); wayZ[p] = Math.sin(ang);
  }
  // rows: three points with their shares, and what the sum should be, for across. Triangles, and points that lie on a side of another piece without being a corner of it
  let rCap = Math.max(4096, nF * 2 + 1024), rLen = 0;
  let r0 = new Int32Array(rCap), r1 = new Int32Array(rCap), r2 = new Int32Array(rCap);
  let w0 = new Float64Array(rCap), w1 = new Float64Array(rCap), w2 = new Float64Array(rCap), rKind = new Uint8Array(rCap);
  const growR = () => {
    const nc = rCap << 1, g32 = a => { const b = new Int32Array(nc); b.set(a); return b; }, g64 = a => { const b = new Float64Array(nc); b.set(a); return b; };
    r0 = g32(r0); r1 = g32(r1); r2 = g32(r2); w0 = g64(w0); w1 = g64(w1); w2 = g64(w2);
    const b8 = new Uint8Array(nc); b8.set(rKind); rKind = b8; rCap = nc;
  };
  let lCap = Math.max(4096, nF * 6 + 1024), lLen = 0, lkA = new Int32Array(lCap), lkB = new Int32Array(lCap);
  const lkDeg = new Int32Array(n);
  const link = (a, b) => {
    if (lLen + 2 > lCap) { const nc = lCap << 1, g = q => { const r = new Int32Array(nc); r.set(q); return r; }; lkA = g(lkA); lkB = g(lkB); lCap = nc; }
    lkA[lLen] = a; lkB[lLen] = b; lLen++; lkDeg[a]++;
    lkA[lLen] = b; lkB[lLen] = a; lLen++; lkDeg[b]++;
  };
  let uCap = Math.max(4096, nF * 2), uLen = 0, uA = new Int32Array(uCap), uB = new Int32Array(uCap), uCnt = new Int32Array(uCap);
  const growU = () => { const nc = uCap << 1, g = a => { const b = new Int32Array(nc); b.set(a); return b; }; uA = g(uA); uB = g(uB); uCnt = g(uCnt); uCap = nc; };
  const used = new Map();
  const addEdge = (p, q) => {
    link(p, q);
    const lo = p < q ? p : q, hi = p < q ? q : p, s = lo * 1e6 + hi;
    const idx = used.get(s);
    if (idx !== undefined) uCnt[idx]++;
    else { if (uLen === uCap) growU(); used.set(s, uLen); uA[uLen] = lo; uB[uLen] = hi; uCnt[uLen] = 1; uLen++; }
  };
  for (let fi = 0; fi < nF; fi++) {
    const a = fa[fi], b = fb[fi], c = fc[fi];
    const x1 = px[b] - px[a], z1 = pz[b] - pz[a], x2 = px[c] - px[a], z2 = pz[c] - pz[a], d = x1 * z2 - x2 * z1;
    if (Math.abs(d) < 1e-2) continue;
    const m = Math.sqrt(Math.abs(d) / 2) / d;
    if (rLen + 2 > rCap) growR();
    r0[rLen] = a; r1[rLen] = b; r2[rLen] = c; w0[rLen] = (z1 - z2) * m; w1[rLen] = z2 * m; w2[rLen] = -z1 * m; rKind[rLen] = 0; rLen++;
    r0[rLen] = a; r1[rLen] = b; r2[rLen] = c; w0[rLen] = (x2 - x1) * m; w1[rLen] = -x2 * m; w2[rLen] = x1 * m; rKind[rLen] = 1; rLen++;
    addEdge(a, b); addEdge(b, c); addEdge(c, a);
  }
  const metStamp = new Int32Array(n); let metGen = 0;
  for (let ui = 0; ui < uLen; ui++) {
    if (uCnt[ui] > 1) continue;
    const a = uA[ui], b = uB[ui], ax = px[a], ay = py[a], az = pz[a], x = px[b] - ax, dy = py[b] - ay, z = pz[b] - az, l = Math.hypot(x, z), l2 = l * l;
    metGen++;
    for (let d = 0; d < l; d += 1) {
      const cx = Math.floor(ax + x * d / l), cz = Math.floor(az + z * d / l);
      for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) {
        const list = spots.get((cx + i) * 65536 + (cz + j)); if (!list) continue;
        for (let t = 0; t < list.length; t++) {
          const p = list[t]; if (p === a || p === b || metStamp[p] === metGen) continue;
          metStamp[p] = metGen;
          const dxp = px[p] - ax, dzp = pz[p] - az;
          const f = (dxp * x + dzp * z) / l / l, g = Math.abs(dxp * z - dzp * x) / l;
          if (f <= 0 || f >= 1 || g > 0.3 || Math.abs(ay + dy * f - py[p]) > 0.5) continue;
          if (rLen === rCap) growR();
          r0[rLen] = p; r1[rLen] = a; r2[rLen] = b; w0[rLen] = 4; w1[rLen] = -4 * (1 - f); w2[rLen] = -4 * f; rKind[rLen] = 2; rLen++;
          link(p, a); link(p, b);
        }
      }
    }
  }
  // CSR adjacency for links (exact push order per vertex)
  const lkOff = new Int32Array(n + 1);
  for (let i = 0; i < n; i++) lkOff[i + 1] = lkOff[i] + lkDeg[i];
  const lkCur = lkOff.slice(0, n), lkIdx = new Int32Array(lLen);
  for (let i = 0; i < lLen; i++) lkIdx[lkCur[lkA[i]]++] = lkB[i];
  // all directions the same way round: from point to point, those that agree best first; on the way, first numbers
  const across = new Float64Array(n), along = new Float64Array(n), seen = new Uint8Array(n), heaps = Array.from({ length: 65 }, () => []);
  const add = a => {
    seen[a] = 1; const wx = wayX[a], wz = wayZ[a];
    for (let t = lkOff[a], te = lkOff[a + 1]; t < te; t++) {
      const b = lkIdx[t]; if (!seen[b]) heaps[Math.round(64 * Math.abs(wx * wayX[b] + wz * wayZ[b]))].push(a, b);
    }
  };
  for (let first = 0; first < n; first++) {
    if (seen[first]) continue;
    add(first);
    for (let k = 64; k >= 0;) {
      const h = heaps[k]; if (!h.length) { k--; continue; }
      const b = h.pop(), a = h.pop(); if (seen[b]) continue;
      if (wayX[a] * wayX[b] + wayZ[a] * wayZ[b] < 0) { wayX[b] = -wayX[b]; wayZ[b] = -wayZ[b]; }
      const u = wayX[a] + wayX[b], v = wayZ[a] + wayZ[b], l = Math.hypot(u, v) || 1, x = px[b] - px[a], z = pz[b] - pz[a];
      along[b] = along[a] + (x * u + z * v) / l; across[b] = across[a] + (z * u - x * v) / l;
      add(b); k = 64;
    }
  }
  // numbers x for which the rows give what is wanted, as well as possible (conjugate gradients)
  const want = new Float64Array(rLen);
  for (let i = 0; i < rLen; i++) {
    const kind = rKind[i]; if (kind > 1) continue;
    const a = r0[i], b = r1[i], c = r2[i];
    const u = wayX[a] + wayX[b] + wayX[c], v = wayZ[a] + wayZ[b] + wayZ[c];
    const area = Math.abs((px[b] - px[a]) * (pz[c] - pz[a]) - (px[c] - px[a]) * (pz[b] - pz[a])) / 2;
    want[i] = (kind ? u : -v) / (Math.hypot(u, v) || 1) * Math.sqrt(area);
  }
  {
    const m = rLen, r = new Float64Array(m), g = new Float64Array(n), dir = new Float64Array(n), q = new Float64Array(m);
    for (let i = 0; i < m; i++) {
      const ri = want[i] - (w0[i] * across[r0[i]] + w1[i] * across[r1[i]] + w2[i] * across[r2[i]]);
      r[i] = ri; g[r0[i]] += w0[i] * ri; g[r1[i]] += w1[i] * ri; g[r2[i]] += w2[i] * ri;
    }
    dir.set(g);
    let e = 0; for (let i = 0; i < n; i++) e += g[i] * g[i];
    for (let k = 0; k < 600 && e > 1e-3; k++) {
      let sq = 0;
      for (let i = 0; i < m; i++) { const qi = w0[i] * dir[r0[i]] + w1[i] * dir[r1[i]] + w2[i] * dir[r2[i]]; q[i] = qi; sq += qi * qi; }
      const a = e / sq;
      for (let i = 0; i < n; i++) across[i] += a * dir[i];
      g.fill(0);
      for (let i = 0; i < m; i++) { const ri = r[i] - a * q[i]; r[i] = ri; g[r0[i]] += w0[i] * ri; g[r1[i]] += w1[i] * ri; g[r2[i]] += w2[i] * ri; }
      let e1 = 0; for (let i = 0; i < n; i++) e1 += g[i] * g[i];
      const b = e1 / e; e = e1;
      for (let i = 0; i < n; i++) dir[i] = g[i] + b * dir[i];
    }
  }
  // along the road they come round to the start, by several ways where there are short cuts: every round is stretched to a multiple of TILE
  {
    let mCap = Math.max(4096, lLen >> 1), m = 0, p0 = new Int32Array(mCap), p1 = new Int32Array(mCap);
    let pw = new Float64Array(mCap), pWant = new Float64Array(mCap);
    const growM = () => {
      const nc = mCap << 1, g32 = a => { const b = new Int32Array(nc); b.set(a); return b; }, g64 = a => { const b = new Float64Array(nc); b.set(a); return b; };
      p0 = g32(p0); p1 = g32(p1); pw = g64(pw); pWant = g64(pWant); mCap = nc;
    };
    metGen++;
    for (let a = 0; a < n; a++) {
      const stamp = ++metGen, ax = px[a], az = pz[a], wxa = wayX[a], wza = wayZ[a], ala = along[a];
      for (let t = lkOff[a], te = lkOff[a + 1]; t < te; t++) {
        const b = lkIdx[t]; if (metStamp[b] === stamp) continue; metStamp[b] = stamp;
        if (b < a || wxa * wayX[b] + wza * wayZ[b] < 0.5) continue;
        const u = wxa + wayX[b], v = wza + wayZ[b], l = Math.hypot(u, v) || 1, dx = px[b] - ax, dz = pz[b] - az;
        const d = ala + (dx * u + dz * v) / l - along[b], w = 1 / Math.sqrt(2 + Math.hypot(dx, dz));
        if (m === mCap) growM();
        p0[m] = a; p1[m] = b; pw[m] = w; pWant[m] = (d - TILE * Math.round(d / TILE)) * w; m++;
      }
    }
    const x = new Float64Array(n), r = new Float64Array(m), g = new Float64Array(n), dir = new Float64Array(n), q = new Float64Array(m);
    for (let i = 0; i < m; i++) {
      const w = pw[i], ri = pWant[i]; r[i] = ri; // x starts at 0, so on(x) == 0
      g[p0[i]] += (-w) * ri; g[p1[i]] += w * ri;
    }
    dir.set(g);
    let e = 0; for (let i = 0; i < n; i++) e += g[i] * g[i];
    for (let k = 0; k < 1500 && e > 1e-3; k++) {
      let sq = 0;
      for (let i = 0; i < m; i++) { const w = pw[i], qi = (-w) * dir[p0[i]] + w * dir[p1[i]]; q[i] = qi; sq += qi * qi; }
      const a = e / sq;
      for (let i = 0; i < n; i++) x[i] += a * dir[i];
      g.fill(0);
      for (let i = 0; i < m; i++) { const w = pw[i], ri = r[i] - a * q[i]; r[i] = ri; g[p0[i]] += (-w) * ri; g[p1[i]] += w * ri; }
      let e1 = 0; for (let i = 0; i < n; i++) e1 += g[i] * g[i];
      const b = e1 / e; e = e1;
      for (let i = 0; i < n; i++) dir[i] = g[i] + b * dir[i];
    }
    for (let i = 0; i < n; i++) along[i] += x[i];
  }
  // which way across is at a point: on average of the triangles around it
  const toX = new Float64Array(n), toZ = new Float64Array(n), toW = new Float64Array(n);
  for (let fi = 0; fi < nF; fi++) {
    const a = fa[fi], b = fb[fi], c = fc[fi];
    const ax = px[a], az = pz[a], bx = px[b], bz = pz[b], cx = px[c], cz = pz[c];
    const x1 = bx - ax, z1 = bz - az, x2 = cx - ax, z2 = cz - az, d = x1 * z2 - x2 * z1; if (Math.abs(d) < 1e-2) continue;
    const s = across[b] - across[a], t = across[c] - across[a], gx = (s * z2 - t * z1) / d, gz = (x1 * t - x2 * s) / d; if (Math.hypot(gx, gz) > 2) continue;
    let ux = x1, uz = z1, vx = x2, vz = z2, w = Math.abs(Math.atan2(ux * vz - uz * vx, ux * vx + uz * vz));
    toX[a] += gx * w; toZ[a] += gz * w; toW[a] += w;
    ux = cx - bx; uz = cz - bz; vx = ax - bx; vz = az - bz; w = Math.abs(Math.atan2(ux * vz - uz * vx, ux * vx + uz * vz));
    toX[b] += gx * w; toZ[b] += gz * w; toW[b] += w;
    ux = ax - cx; uz = az - cz; vx = bx - cx; vz = bz - cz; w = Math.abs(Math.atan2(ux * vz - uz * vx, ux * vx + uz * vz));
    toX[c] += gx * w; toZ[c] += gz * w; toW[c] += w;
  }
  // within a piece they must not jump by such a multiple
  const elStamp = new Int32Array(n), elHas = new Int32Array(n), elAlong = new Float64Array(n), elDeg = new Int32Array(n);
  let elGen = 0, elOrder = new Int32Array(1024), elOff = new Int32Array(1025), elCur = new Int32Array(1024), elAdj = new Int32Array(4096), elQ = new Int32Array(1024);
  for (let k = 0; k < T.E.length; k++) {
    if (!is[k]) continue;
    const e = T.E[k], first = e.first, end = first + e.count;
    const gen = ++elGen; let nEl = 0, nAdj = 0;
    for (let i = first; i < end; i += 3) {
      const a = of[I[i]], b = of[I[i + 1]], c = of[I[i + 2]];
      if (elStamp[a] !== gen) { elStamp[a] = gen; elDeg[a] = 0; if (nEl === elOrder.length) { const nb = new Int32Array(nEl << 1); nb.set(elOrder); elOrder = nb; } elOrder[nEl++] = a; }
      if (elStamp[b] !== gen) { elStamp[b] = gen; elDeg[b] = 0; if (nEl === elOrder.length) { const nb = new Int32Array(nEl << 1); nb.set(elOrder); elOrder = nb; } elOrder[nEl++] = b; }
      if (elStamp[c] !== gen) { elStamp[c] = gen; elDeg[c] = 0; if (nEl === elOrder.length) { const nb = new Int32Array(nEl << 1); nb.set(elOrder); elOrder = nb; } elOrder[nEl++] = c; }
      elDeg[a] += 2; elDeg[b] += 2; elDeg[c] += 2; nAdj += 6;
    }
    if (nEl + 1 > elOff.length) { const nc = (nEl + 1) << 1; elOff = new Int32Array(nc); elCur = new Int32Array(nc); elQ = new Int32Array(nc); }
    if (nAdj > elAdj.length) elAdj = new Int32Array(nAdj << 1);
    const elId = metStamp; // reuse metStamp for local index 0..nEl-1
    elOff[0] = 0;
    for (let i = 0; i < nEl; i++) { const p = elOrder[i]; elId[p] = i; elCur[i] = elOff[i]; elOff[i + 1] = elOff[i] + elDeg[p]; }
    for (let i = first; i < end; i += 3) {
      const a = of[I[i]], b = of[I[i + 1]], c = of[I[i + 2]], ia = elId[a], ib = elId[b], ic = elId[c];
      elAdj[elCur[ia]++] = b; elAdj[elCur[ib]++] = c; elAdj[elCur[ic]++] = a;
      elAdj[elCur[ib]++] = a; elAdj[elCur[ic]++] = b; elAdj[elCur[ia]++] = c;
    }
    for (let oi = 0; oi < nEl; oi++) {
      const p0 = elOrder[oi]; if (elHas[p0] === gen) continue;
      elHas[p0] = gen; elAlong[p0] = along[p0];
      let head = 0, tail = 0; elQ[tail++] = p0;
      while (head < tail) {
        const a = elQ[head++], ia = elId[a], ala = elAlong[a], ax = px[a], az = pz[a], wxa = wayX[a], wza = wayZ[a];
        for (let t = elOff[ia], te = elOff[ia + 1]; t < te; t++) {
          const b = elAdj[t]; if (elHas[b] === gen) continue;
          elHas[b] = gen;
          const u = wxa + wayX[b], v = wza + wayZ[b], l = Math.hypot(u, v) || 1;
          const step0 = ((px[b] - ax) * u + (pz[b] - az) * v) / l;
          elAlong[b] = along[b] + TILE * Math.round((ala + step0 - along[b]) / TILE);
          elQ[tail++] = b;
        }
      }
    }
    for (let i = first; i < end; i++) {
      const v = I[i], p = of[v], o = v * 4, dW = toW[p] || 1;
      out[o] = across[p]; out[o + 1] = elAlong[p]; out[o + 2] = toX[p] / dW; out[o + 3] = toZ[p] / dW;
    }
  }
  return out; }

// A line along the side of the road is painted in its texture, and where the road ends edge.js draws a smooth one in its place. Often, though, the road goes on beyond the painted line: another lane, a turning, the way to the pits. There is no smooth line there, and the painted one has to stay. Per corner of the track: 1 where it stays, 0 where a smooth one lies nearby
export function lonely(T, X, I) {
  const { is, edges } = T.course, nv = X.length >> 3, out = new Uint8Array(nv);
  let pCap = 4096, pLen = 0, ex = new Float64Array(pCap), ey = new Float64Array(pCap), ez = new Float64Array(pCap);
  let ecx = new Int32Array(pCap), ecz = new Int32Array(pCap);
  const grow = () => {
    const nc = pCap << 1, g64 = a => { const b = new Float64Array(nc); b.set(a); return b; }, g32 = a => { const b = new Int32Array(nc); b.set(a); return b; };
    ex = g64(ex); ey = g64(ey); ez = g64(ez); ecx = g32(ecx); ecz = g32(ecz); pCap = nc;
  };
  let gx0 = 1e9, gx1 = -1e9, gz0 = 1e9, gz1 = -1e9;
  for (let ei = 0; ei < edges.length; ei++) {
    const e = edges[ei], dx = e[3] - e[0], dy = e[4] - e[1], dz = e[5] - e[2], m = Math.ceil(Math.hypot(dx, dz));
    for (let i = 0; i < m; i++) {
      const f = (i + 0.5) / m, x = e[0] + dx * f, y = e[1] + dy * f, z = e[2] + dz * f;
      const cx = Math.floor(x / 4), cz = Math.floor(z / 4);
      if (pLen === pCap) grow();
      ex[pLen] = x; ey[pLen] = y; ez[pLen] = z; ecx[pLen] = cx; ecz[pLen] = cz; pLen++;
      if (cx < gx0) gx0 = cx; if (cx > gx1) gx1 = cx; if (cz < gz0) gz0 = cz; if (cz > gz1) gz1 = cz;
    }
  }
  const gw = pLen ? gx1 - gx0 + 1 : 0, gh = pLen ? gz1 - gz0 + 1 : 0, gOff = new Int32Array(gw * gh + 1);
  for (let i = 0; i < pLen; i++) gOff[(ecz[i] - gz0) * gw + (ecx[i] - gx0) + 1]++;
  for (let i = 1; i < gOff.length; i++) gOff[i] += gOff[i - 1];
  const gCur = gOff.slice(0, gw * gh), gIdx = new Int32Array(pLen);
  for (let i = 0; i < pLen; i++) gIdx[gCur[(ecz[i] - gz0) * gw + (ecx[i] - gx0)]++] = i;
  const near = (x, y, z) => {
    if (!pLen) return false;
    const cx = Math.floor(x / 4) - gx0, cz = Math.floor(z / 4) - gz0;
    for (let i = -1; i < 2; i++) {
      const ci = cx + i; if (ci < 0 || ci >= gw) continue;
      for (let j = -1; j < 2; j++) {
        const cj = cz + j; if (cj < 0 || cj >= gh) continue;
        const c = cj * gw + ci;
        for (let t = gOff[c], te = gOff[c + 1]; t < te; t++) {
          const p = gIdx[t];
          if (Math.abs(ex[p] - x) < 1.2 && Math.abs(ez[p] - z) < 1.2 && Math.abs(ey[p] - y) < 1) return true;
        }
      }
    }
    return false;
  };
  const all = new Float32Array(nv), free = new Float32Array(nv);
  for (let k = 0; k < T.E.length; k++) {
    const side = is[k] ? T.racing[k] : 0; if (!side) continue;
    const e = T.E[k], w = side > 2 ? 5 : 4, end = e.first + e.count;
    for (let i = e.first; i < end; i += 3) {
      for (let j = 0; j < 3; j++) {
        const u = I[i + j], v = I[i + (j === 2 ? 0 : j + 1)], a = u * 8, b = v * 8;
        if (Math.abs(X[a + w] - X[b + w]) > 0.05) continue;
        const ax = X[a], ay = X[a + 1], az = X[a + 2], dx = X[b] - ax, dy = X[b + 1] - ay, dz = X[b + 2] - az;
        const l = Math.hypot(dx, dz), m = Math.max(1, Math.ceil(l / 2));
        let n = 0;
        for (let q = 0; q < m; q++) { const f = (q + 0.5) / m; if (!near(ax + dx * f, ay + dy * f, az + dz * f)) n++; }
        const lf = l * n / m;
        all[u] += l; free[u] += lf; all[v] += l; free[v] += lf;
      }
    }
    for (let i = e.first; i < end; i++) { const v = I[i]; out[v] = all[v] ? +(free[v] > 0.45 * all[v]) : +!near(X[v * 8], X[v * 8 + 1], X[v * 8 + 2]); }
  }
  return out; }
