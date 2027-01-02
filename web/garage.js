// The garages at the pit lane. In the game they are dark boxes with nothing in them. Here they are found by their walls, and get what belongs there: walls and mats in the colours of a team, lamps, cars under covers, tyres, tools, screens and mechanics.
import { chance } from './plants.js';
const CELL = 16, STEP = 0.7; // metres: side of the squares for looking up walls and floors; steps on the way out of a garage
const cell = (x, z) => Math.floor(x / CELL) * 65536 + Math.floor(z / CELL);
// looks for them: a wall behind, one on each side, a floor, nothing in front, and asphalt there. Result: [{ at: middle of the back wall, on the floor; out: direction towards the lane; w, d, h: inside, metres; slope: how the floor rises towards the lane }]
export function garages(T, X, I) {
  const roads = new Set(), baseCells = new Set(), edges = T.course.edges;
  for (let i = 0, el = edges.length; i < el; i++) {
    const e = edges[i], cx = Math.floor(e[0] / CELL), cz = Math.floor(e[2] / CELL), bk = cx * 65536 + cz;
    if (baseCells.has(bk)) continue; baseCells.add(bk);
    for (let dx = -5; dx <= 5; dx++) for (let dz = -5; dz <= 5; dz++) roads.add((cx + dx) * 65536 + cz + dz);
  }
  // flat floor grid: flI (a, b, d, c), flF (x0, x1, z0, z1, d_det), linked list per cell
  let flI = new Int32Array(2048 * 4), flF = new Float64Array(2048 * 5), flN = 0, flNi = new Int32Array(4096), flNx = new Int32Array(4096), flNn = 0;
  const flHead = new Map();
  // flat wall grid: wlD (x0, z0, x1, z1, lo, hi, m), linked list per cell
  let wlD = new Float64Array(2048 * 7), wlN = 0, wlNi = new Int32Array(4096), wlNx = new Int32Array(4096), wlNn = 0;
  const wlHead = new Map();
  let allW = new Int32Array(1024), allN = 0;
  for (let k = 0, el = T.E.length; k < el; k++) {
    const c = T.classOf[k], e = T.E[k];
    if (c === 6 || c === 7 || (e.pcw >>> 24 & 7) !== 0) continue;
    for (let i = e.first, end = e.first + e.count; i < end; i += 3) {
      const a = I[i] * 8, ax = X[a], az = X[a + 2];
      if (!roads.has(Math.floor(ax / CELL) * 65536 + Math.floor(az / CELL))) continue;
      const b = I[i + 1] * 8, d = I[i + 2] * 8;
      const ay = X[a + 1], bx = X[b], by = X[b + 1], bz = X[b + 2], dx = X[d], dy = X[d + 1], dz = X[d + 2];
      const ux = bx - ax, uy = by - ay, uz = bz - az, vx = dx - ax, vy = dy - ay, vz = dz - az;
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, l2 = nx * nx + ny * ny + nz * nz;
      if (l2 < 1e-6) continue;
      const ny2 = ny * ny;
      if (ny2 > 0.64 * l2) {
        const det = (bz - dz) * (ax - dx) + (dx - bx) * (az - dz);
        if (Math.abs(det) >= 1e-6) {
          const id = flN++;
          if (flN * 4 > flI.length) { const ni = new Int32Array(flI.length * 2), nf = new Float64Array(flF.length * 2); ni.set(flI); nf.set(flF); flI = ni; flF = nf; }
          const x0 = ax < bx ? (ax < dx ? ax : dx) : (bx < dx ? bx : dx), x1 = ax > bx ? (ax > dx ? ax : dx) : (bx > dx ? bx : dx);
          const z0 = az < bz ? (az < dz ? az : dz) : (bz < dz ? bz : dz), z1 = az > bz ? (az > dz ? az : dz) : (bz > dz ? bz : dz);
          const oi = id * 4, of = id * 5, pad = Math.max(x1 - x0, z1 - z0) * 0.002 + 0.01;
          flI[oi] = a; flI[oi + 1] = b; flI[oi + 2] = d; flI[oi + 3] = c;
          flF[of] = x0 - pad; flF[of + 1] = x1 + pad; flF[of + 2] = z0 - pad; flF[of + 3] = z1 + pad; flF[of + 4] = det;
          for (let gx = Math.floor(x0 / CELL), gxe = Math.floor(x1 / CELL); gx <= gxe; gx++) for (let gz = Math.floor(z0 / CELL), gze = Math.floor(z1 / CELL); gz <= gze; gz++) {
            const q = gx * 65536 + gz;
            if (flNn === flNi.length) { const na = new Int32Array(flNn * 2), nb = new Int32Array(flNn * 2); na.set(flNi); nb.set(flNx); flNi = na; flNx = nb; }
            flNi[flNn] = id; flNx[flNn] = flHead.get(q) ?? -1; flHead.set(q, flNn++);
          }
        }
      }
      if (ny2 > 0.0625 * l2) continue;
      const h0 = (ax - bx) * (ax - bx) + (az - bz) * (az - bz), h1 = (bx - dx) * (bx - dx) + (bz - dz) * (bz - dz), h2 = (dx - ax) * (dx - ax) + (dz - az) * (dz - az);
      let p = a, q = b, m2 = h0; if (h1 > m2) { m2 = h1; p = b; q = d; } if (h2 > m2) { m2 = h2; p = d; q = a; }
      const lo = ay < by ? (ay < dy ? ay : dy) : (by < dy ? by : dy), hi = ay > by ? (ay > dy ? ay : dy) : (by > dy ? by : dy);
      if (m2 < 0.01 || hi - lo < 0.5) continue;
      const wx0 = X[p], wz0 = X[p + 2], wx1 = X[q], wz1 = X[q + 2], m = Math.hypot(wx0 - wx1, wz0 - wz1); if (m < 0.1) continue;
      const id = wlN++;
      if (wlN * 7 > wlD.length) { const b2 = new Float64Array(wlD.length * 2); b2.set(wlD); wlD = b2; }
      const ow = id * 7; wlD[ow] = wx0; wlD[ow + 1] = wz0; wlD[ow + 2] = wx1; wlD[ow + 3] = wz1; wlD[ow + 4] = lo; wlD[ow + 5] = hi; wlD[ow + 6] = m;
      const x0 = wx0 < wx1 ? wx0 : wx1, x1 = wx0 > wx1 ? wx0 : wx1, z0 = wz0 < wz1 ? wz0 : wz1, z1 = wz0 > wz1 ? wz0 : wz1;
      for (let gx = Math.floor(x0 / CELL), gxe = Math.floor(x1 / CELL); gx <= gxe; gx++) for (let gz = Math.floor(z0 / CELL), gze = Math.floor(z1 / CELL); gz <= gze; gz++) {
        const ck = gx * 65536 + gz;
        if (wlNn === wlNi.length) { const na = new Int32Array(wlNn * 2), nb = new Int32Array(wlNn * 2); na.set(wlNi); nb.set(wlNx); wlNi = na; wlNx = nb; }
        wlNi[wlNn] = id; wlNx[wlNn] = wlHead.get(ck) ?? -1; wlHead.set(ck, wlNn++);
      }
      if (m > 1 && hi - lo > 2) {
        if (allN === allW.length) { const na = new Int32Array(allN * 2); na.set(allW); allW = na; }
        allW[allN++] = id;
      }
    }
  }
  // the highest floor at a place that is not above y: writes flY, flC
  let flY = 0, flC = 0;
  const floor = (x, z, y) => {
    let found = false, bestY = -1e9, bestC = 0, bestId = 1e9;
    const ck = Math.floor(x / CELL) * 65536 + Math.floor(z / CELL);
    for (let p = flHead.get(ck); p !== undefined && p >= 0; p = flNx[p]) {
      const id = flNi[p], of = id * 5;
      if (x < flF[of] || x > flF[of + 1] || z < flF[of + 2] || z > flF[of + 3]) continue;
      const oi = id * 4, a = flI[oi], b = flI[oi + 1], c = flI[oi + 2], d = flF[of + 4];
      const xc = X[c], zc = X[c + 2], dx = x - xc, dz = z - zc;
      const pp = ((X[b + 2] - zc) * dx + (xc - X[b]) * dz) / d; if (pp < -0.001) continue;
      const qq = ((zc - X[a + 2]) * dx + (X[a] - xc) * dz) / d; if (qq < -0.001 || pp + qq > 1.001) continue;
      const h = X[a + 1] * pp + X[b + 1] * qq + X[c + 1] * (1 - pp - qq);
      if (h <= y && (!found || h > bestY || (h === bestY && id < bestId))) { found = true; bestY = h; bestC = flI[oi + 3]; bestId = id; }
    }
    if (found) { flY = bestY; flC = bestC; }
    return found;
  };
  // metres to the next wall that crosses height y, and up to where that wall goes: writes wayD, wayTop
  let wayD = 0, wayTop = 0;
  const way = (x, z, dx, dz, far, y) => {
    let best = far, top = 0, bestId = 1e9, last = NaN;
    const n = Math.ceil(far / CELL * 2) + 1;
    for (let i = 0; i <= n; i++) {
      const c = Math.floor((x + dx * far * i / n) / CELL) * 65536 + Math.floor((z + dz * far * i / n) / CELL);
      if (c === last) continue; last = c;
      for (let p = wlHead.get(c); p !== undefined && p >= 0; p = wlNx[p]) {
        const id = wlNi[p], ow = id * 7;
        if (wlD[ow + 4] > y || wlD[ow + 5] < y) continue;
        const w0 = wlD[ow], w1 = wlD[ow + 1], ex = wlD[ow + 2] - w0, ez = wlD[ow + 3] - w1, k = dx * ez - dz * ex;
        if (Math.abs(k) < 1e-6) continue;
        const t = ((w0 - x) * ez - (w1 - z) * ex) / k; if (t <= 0.01 || t > best) continue;
        const u = ((w0 - x) * dz - (w1 - z) * dx) / k;
        if (u > -0.02 && u < 1.02 && (t < best || id < bestId)) { best = t; top = wlD[ow + 5]; bestId = id; }
      }
    }
    wayD = best; wayTop = top;
  };
  const found = [], tried = new Set();
  for (let ai = 0; ai < allN; ai++) {
    const ow = allW[ai] * 7, w0 = wlD[ow], w1 = wlD[ow + 1], w2 = wlD[ow + 2], w3 = wlD[ow + 3], w4 = wlD[ow + 4], w5 = wlD[ow + 5], w6 = wlD[ow + 6];
    const tx = (w2 - w0) / w6, tz = (w3 - w1) / w6, n = Math.max(1, Math.round(w6 / 1.6));
    for (let i = 0; i < n; i++) for (let s = 1; s >= -1; s -= 2) {
      const ox = -tz * s, oz = tx * s, f = (i + 0.5) / n * w6, x = w0 + tx * f + ox * 0.9, z = w1 + tz * f + oz * 0.9, key = Math.round(x * 2) * 65536 + Math.round(z * 2);
      if (tried.has(key)) continue; tried.add(key);
      if (!floor(x, z, w4 + 1.2) || flC === 2 || flY < w4 - 1.5 || w5 < flY + 2.2) continue;
      const gy = flY, y = gy + 1;
      way(x, z, tx, tz, 17, y); const r = wayD, ht = wayTop;
      way(x, z, -tx, -tz, 17, y); const l = wayD, hl = wayTop, wide = l + r;
      if (wide < 2.4 || wide > 17 || Math.min(ht, hl) < gy + 2.1) continue;
      const mx = x + tx * (r - l) / 2, mz = z + tz * (r - l) / 2;
      way(mx, mz, -ox, -oz, 2, y); const back = wayD; if (back > 1.5) continue;
      // as far as both side walls go
      const halfW = wide / 2;
      const inside = ff => { way(mx + ox * ff, mz + oz * ff, tx, tz, 17, y); if (Math.abs(wayD - halfW) >= 0.8) return false; way(mx + ox * ff, mz + oz * ff, -tx, -tz, 17, y); return Math.abs(wayD - halfW) < 0.8; };
      let d = 0; while (d < 23 && inside(d + STEP)) d += STEP; for (let e = STEP / 2; e > 0.03; e /= 2) if (inside(d + e)) d += e;
      const deep = back + d; if (d > 22 || deep < 3.5) continue;
      // a hall is shared by two teams; of a deep one only the front part is furnished
      const parts = wide > 9 ? [-0.25, 0.25] : [0];
      for (let pi = 0; pi < parts.length; pi++) {
        const part = parts[pi], px = mx + tx * wide * part, pz = mz + tz * wide * part, use = Math.min(deep, 8), from = deep - use - back;
        way(px, pz, ox, oz, d + 7, y); if (wayD < d + 6.9) continue;
        if (!floor(px + ox * (d + 2.5), pz + oz * (d + 2.5), gy + 0.8) || (flC !== 1 && flC !== 14)) continue;
        if (!floor(px + ox * (d - 0.3), pz + oz * (d - 0.3), gy + 0.8)) continue; const frontY = flY;
        if (!floor(px + ox * (from + 0.3), pz + oz * (from + 0.3), gy + 0.8)) continue; const rearY = flY;
        const slope = (frontY - rearY) / (use - 0.6), ax = px + ox * from, ay = rearY - slope * 0.3, az = pz + oz * from;
        let dup = false; for (let fi = 0; fi < found.length; fi++) { const q = found[fi].at; if (Math.hypot(q[0] - ax, q[2] - az) < 1.2) { dup = true; break; } }
        if (!dup) found.push({ at: [ax, ay, az], out: [ox, oz], w: part ? wide / 2 : wide, d: part ? use - 1.3 : use, h: Math.min(ht, hl, w5) - gy, slope });
      }
    }
  }
  // (pits are a row of them; a single niche is something else)
  const row = found.filter(a => found.reduce((n, b) => n + (a.out[0] * b.out[0] + a.out[1] * b.out[1] > 0.95 && Math.abs((a.at[0] - b.at[0]) * a.out[0] + (a.at[2] - b.at[2]) * a.out[1]) < 1.5 && Math.hypot(a.at[0] - b.at[0], a.at[2] - b.at[2]) < 60), 0) > 3);
  // A low wall parallel to the open doors, with clear pavement behind it.
  // Check both ends as well as the centre to leave gaps and pit exits clear.
  const occupied = [];
  for (const g of row) {
    const { at: [x, y, z], out: [u, v], d } = g, a = x + u * d, b = z + v * d;
    if (!floor(a + 4 * u, b + 4 * v, y + 1) || flC !== 1) continue;
    const laneY = flY;
    way(a, b, u, v, 29, laneY + 0.62); const w = wayD, top = wayTop;
    if (w < 9 || w > 28 || top > laneY + 3.3) continue;
    way(a - 2.1 * v, b + 2.1 * u, u, v, 29, laneY + 0.62); if (Math.abs(wayD - w) > 0.32) continue;
    way(a + 2.1 * v, b - 2.1 * u, u, v, 29, laneY + 0.62); if (Math.abs(wayD - w) > 0.32) continue;
    const px = a + u * (w - 1.05), pz = b + v * (w - 1.05);
    if (!floor(px, pz, laneY + 0.6) || flC !== 1 || Math.abs(flY - laneY) > 0.45 || occupied.some(t => Math.hypot(t[0] - px, t[2] - pz) < 7.5)) continue;
    occupied.push(g.pit = [px, flY, pz]);
  }
  return row; }
// ---- what stands in them. As in props.js: x to the right, y up, z towards the lane; what a surface is; and two more: a lamp, a screen
const PAINT = 0, METAL = 1, FIRST = 2, SECOND = 3; export const LAMP = 9, SCREEN = 10;
// the two colours of a team
export const PAIRS = [['d8261c', 'f4f2ea'], ['1d4fb0', 'f6d330'], ['f0a516', '20304f'], ['1f8a56', 'f4f2ea'], ['e0541e', '263a8c'], ['7a2f9a', 'f0c8dc'], ['f4f2ea', 'c8231c'], ['18a0a8', 'f3e7c4']].map(p => p.map(h => parseInt(h, 16)));
const hex = h => [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16)), WHITE = hex('e8e6df'), PALE = hex('c9c8c2'), BLACK = hex('1c1d1f'), RUBBER = hex('26272a'), STEEL = hex('a9adb1'), DARK = hex('4a4e52'), MAT = hex('70757a'), RED = hex('c2231b'), BLUE = hex('2850a8'), YELLOW = hex('f0c020'), GREEN = hex('2e8a44'), WOOD = hex('9a7a52');
const upright = (f, a, b, y0, y1, c, what) => f.quad([[a[0], y0, a[1]], [b[0], y0, b[1]], [b[0], y1, b[1]], [a[0], y1, a[1]]], c, what);
// a car under a cover in the colours of the team. H: its height from tail to nose
const smooth = t => { t = Math.max(0, Math.min(1, t)); return t * t * (3 - 2 * t); }, covered = H => f => { const M = 28, N = 14, L = 2.36, P = [], at = v => { const q = Math.min(H.length - 1.001, Math.max(0, v * (H.length - 1))), i = Math.floor(q), t = q - i, [a, b, c, d] = [-1, 0, 1, 2].map(j => H[Math.max(0, Math.min(H.length - 1, i + j))]); return b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a))); };
  for (let j = 0; j <= M; j++) { const v = j / M, e = Math.abs(v * 2 - 1), W = 0.99 * (1 - 0.24 * e ** 5), h = at(v); for (let i = 0; i <= N; i++) { const a = i / N * Math.PI, c = Math.cos(a), q = Math.sin(a), y = 0.07 + (h - 0.07) * q ** 0.5, fold = (1 - Math.min(1, y / 0.55)) * 0.022 * Math.sin(j * 2.3 + (c > 0 ? 1 : 4)); P.push([Math.sign(c) * Math.abs(c) ** 0.42 * W * (1 - 0.30 * smooth((y - 0.6) / 0.5)) + Math.sign(c) * fold, y, (v * 2 - 1) * L + fold * Math.sign(v - 0.5)]); } }
  const n = P.map((_, k) => { const j = Math.floor(k / (N + 1)), i = k % (N + 1), p = (a, b) => P[Math.max(0, Math.min(M, a)) * (N + 1) + Math.max(0, Math.min(N, b))], u = [0, 1, 2].map(x => p(j + 1, i)[x] - p(j - 1, i)[x]), w = [0, 1, 2].map(x => p(j, i + 1)[x] - p(j, i - 1)[x]), m = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]], l = Math.hypot(...m) || 1, s = m[1] < 0 || m[1] === 0 && m[0] * P[k][0] < 0 ? -1 : 1; return m.map(x => x / l * s); });
  for (let j = 0; j < M; j++) for (let i = 0; i < N; i++) { const q = [j * (N + 1) + i, j * (N + 1) + i + 1, (j + 1) * (N + 1) + i + 1, (j + 1) * (N + 1) + i], band = i === 5 || i === 8 ? SECOND : FIRST, k = q.map(x => f.put(P[x], n[x], WHITE, band)); f.tri.push(k[0], k[1], k[2], k[0], k[2], k[3]); }
  f.quad([[-1.02, 0.062, 2.42], [1.02, 0.062, 2.42], [1.02, 0.062, -2.42], [-1.02, 0.062, -2.42]], BLACK); /* (its shade on the floor) */ for (const e of [0, M]) { const o = f.put([0, 0.07, (e ? 1 : -1) * L], [0, 0, e ? 1 : -1], WHITE, FIRST); let last = -1; for (let i = 0; i <= N; i++) { const k = f.put(P[e * (N + 1) + i], [0, 0, e ? 1 : -1], WHITE, FIRST); if (last >= 0) f.tri.push(o, last, k); last = k; } } };
const tyre = (f, x, y, z) => { f.tube([x, y + 0.03, z], [x, y + 0.24, z], 0.335, RUBBER, PAINT, { sides: 14 }); f.tube([x, y + 0.24, z], [x, y + 0.27, z], 0.335, RUBBER, PAINT, { sides: 14, r2: 0.3 }); f.tube([x, y, z], [x, y + 0.03, z], 0.3, RUBBER, PAINT, { sides: 14, r2: 0.335 }); f.tube([x, y + 0.26, z], [x, y + 0.27, z], 0.3, RUBBER, PAINT, { sides: 14, caps: true }); };
export const GEAR = {
  timing: f => {
    f.box(-1.85, 1.85, 0.47, 0.62, -0.74, 0.78, DARK);
    for (const x of [-1.74, 1.74]) for (const z of [-0.64, 0.68]) f.box(x - 0.047, x + 0.047, -0.21, 2.98, z - 0.05, z + 0.05, STEEL, METAL);
    f.box(-2.04, 2.04, 2.87, 3.27, -0.9, 0.96, WHITE, FIRST);
    f.box(-2.06, 2.06, 3.27, 3.36, -0.92, 0.98, WHITE, SECOND);
    f.box(-1.76, 1.76, 0.61, 1.68, 0.63, 0.75, WHITE, FIRST);
    f.box(-1.79, 1.79, 1.66, 1.74, 0.16, 0.79, BLACK);
    for (const x of [-1.1, 0, 1.1]) {
      f.box(x - 0.28, x + 0.28, 1.74, 2.13, 0.26, 0.62, DARK);
      f.quad([[x + 0.25, 1.77, 0.25], [x - 0.25, 1.77, 0.25], [x - 0.25, 2.1, 0.25], [x + 0.25, 2.1, 0.25]], WHITE, SCREEN, [0, 0, -1], [[0, 0], [1, 0], [1, 1], [0, 1]]);
    }
    f.box(-1.65, -1.61, 3.35, 5.06, -0.48, -0.44, BLACK);
    f.box(1.12, 1.5, 3.35, 3.52, -0.4, -0.04, WHITE);
    f.tube([1.32, 3.48, -0.2], [1.32, 4.7, -0.2], 0.02, BLACK);
    f.box(1.78, 1.89, 1.29, 2.8, -0.16, 0.68, BLACK);
    for (let i = 0; i < 3; i++) f.box(1.76, 1.91, 1.48 + 0.46 * i, 1.59 + 0.46 * i, -0.06, 0.58, YELLOW);
    f.tube([-1.55, 0.6, -0.37], [-1.55, 1.41, -0.37], 0.13, RED, PAINT, { caps: true });
  },
  boom: f => {
    f.box(-0.1, 0.1, -0.13, 3.28, -0.1, 0.1, STEEL);
    f.box(-0.08, 0.08, 3.06, 3.32, -0.1, 3.75, WHITE, FIRST);
    f.tube([0, 2.22, 0], [0, 3.09, 1.42], 0.045, STEEL);
    for (const x of [-0.055, 0.055]) {
      const p = i => [x, 3.07 - Math.sin(i * Math.PI / 10) * 0.72, i * 0.36];
      for (let i = 0; i < 10; i++) f.tube(p(i), p(i + 1), 0.032, x > 0 ? RED : BLACK, PAINT, { sides: 4 });
    }
    f.box(-0.24, 0.24, 2.8, 3.35, 3.56, 3.89, WHITE, SECOND);
  },
  // walls, mat and lamps: for a garage 1 m wide and 1 m deep, stretched to the size of the real one
  lining: f => { f.quad([[-0.47, 0.05, 0.97], [0.47, 0.05, 0.97], [0.47, 0.05, 0.01], [-0.47, 0.05, 0.01]], MAT); f.quad([[-0.47, 0.055, 0.975], [0.47, 0.055, 0.975], [0.47, 0.055, 0.945], [-0.47, 0.055, 0.945]], WHITE, FIRST); for (const s of [-1, 1]) f.quad([[s * 0.44 - 0.006, 0.055, 0.94], [s * 0.44 + 0.006, 0.055, 0.94], [s * 0.44 + 0.006, 0.055, 0.05], [s * 0.44 - 0.006, 0.055, 0.05]], WHITE, SECOND);
    for (const [a, b] of [[[-0.485, 0.012], [0.485, 0.012]], [[-0.485, 0.93], [-0.485, 0.012]], [[0.485, 0.012], [0.485, 0.93]]]) { upright(f, a, b, 0, 0.12, DARK); upright(f, a, b, 0.12, 1.62, WHITE); upright(f, a, b, 1.62, 1.7, WHITE, SECOND); upright(f, a, b, 1.7, 2.3, WHITE, FIRST); } for (const x of [-0.485, 0.485]) f.box(x - 0.006, x + 0.006, 0, 2.3, 0.93, 0.936, PALE);
    f.box(-0.5, 0.5, 2.72, 3.0, 0.955, 0.985, BLACK); /* (above the opening, for the cracks between ceiling and front) */ for (const x of [-0.24, 0.24]) { f.box(x - 0.022, x + 0.022, 2.62, 2.66, 0.14, 0.44, WHITE, LAMP); f.box(x - 0.022, x + 0.022, 2.62, 2.66, 0.56, 0.86, WHITE, LAMP); } },
  gt: covered([0.62, 0.99, 0.93, 1.02, 1.18, 1.21, 1.13, 0.92, 0.76, 0.72, 0.64, 0.36]), proto: covered([0.70, 1.02, 0.80, 0.72, 0.80, 0.99, 1.02, 0.84, 0.62, 0.68, 0.60, 0.26]),
  tyres: f => { for (let k = 0; k < 4; k++) tyre(f, 0.02 * (k & 1), k * 0.275, -0.36); for (let k = 0; k < 3; k++) tyre(f, -0.02 * (k & 1), k * 0.275, 0.36); },
  // a chest of drawers for tools, some of them on top
  chest: f => { f.box(-0.5, 0.5, 0.1, 0.95, -0.25, 0.25, WHITE, FIRST); f.box(-0.52, 0.52, 0.95, 0.98, -0.27, 0.27, BLACK); for (let k = 0; k < 5; k++) { const y = 0.16 + k * 0.155; f.box(-0.46, 0.46, y, y + 0.135, 0.25, 0.262, WHITE, k === 4 ? SECOND : FIRST); f.box(-0.4, 0.4, y + 0.1, y + 0.115, 0.262, 0.28, STEEL, METAL); } for (const x of [-0.42, 0.42]) for (const z of [-0.18, 0.18]) f.tube([x - 0.02, 0.05, z], [x + 0.02, 0.05, z], 0.05, BLACK, PAINT, { sides: 7, caps: true }); f.box(-0.4, -0.1, 0.98, 1.1, -0.12, 0.1, RED); f.tube([0.05, 1.0, 0.1], [0.38, 1.0, -0.02], 0.018, STEEL, METAL); f.tube([0.2, 0.98, -0.15], [0.2, 1.14, -0.15], 0.045, BLUE, PAINT, { sides: 8, caps: true }); f.tube([0.33, 0.98, -0.14], [0.33, 1.1, -0.14], 0.035, YELLOW, PAINT, { sides: 8, caps: true }); },
  // a table with the screens of the engineers
  bench: f => { f.box(-0.95, 0.95, 0.86, 0.9, -0.3, 0.3, PALE); for (const x of [-0.88, 0.88]) for (const z of [-0.24, 0.24]) f.tube([x, 0, z], [x, 0.86, z], 0.02, STEEL, METAL, { sides: 5 }); for (const [x, a] of [[-0.58, 0.12], [0, 0], [0.58, -0.12]]) { f.box(x - 0.26, x + 0.26, 1.02, 1.36, -0.12, -0.09, BLACK); f.quad([[x - 0.24, 1.04, -0.088], [x + 0.24, 1.04, -0.088], [x + 0.24, 1.34, -0.088], [x - 0.24, 1.34, -0.088]], WHITE, SCREEN, [0, 0, 1], [[a + 0.2, 0], [a + 1.2, 0], [a + 1.2, 1], [a + 0.2, 1]]); f.box(x - 0.03, x + 0.03, 0.9, 1.04, -0.13, -0.1, BLACK); f.box(x - 0.2, x + 0.2, 0.9, 0.92, 0.04, 0.18, DARK); } f.box(-0.9, 0.9, 0.3, 0.86, -0.29, -0.27, WHITE, FIRST); },
  shelf: f => { for (const x of [-0.8, 0.8]) for (const z of [-0.2, 0.2]) f.tube([x, 0, z], [x, 2.0, z], 0.018, STEEL, METAL, { sides: 4 }); [0.15, 0.75, 1.35, 1.95].forEach((y, k) => { f.box(-0.8, 0.8, y, y + 0.025, -0.21, 0.21, STEEL, METAL); let x = -0.74; const S = [[0.34, 0.3, RED], [0.28, 0.22, WOOD], [0.4, 0.34, DARK], [0.26, 0.26, BLUE], [0.3, 0.2, PALE], [0.36, 0.32, WOOD], [0.24, 0.28, YELLOW], [0.38, 0.24, BLACK], [0.3, 0.3, GREEN], [0.34, 0.2, WOOD], [0.28, 0.3, PALE], [0.42, 0.18, RED]]; if (k < 3) for (let i = 0; i < 4; i++) { const [w, h, c] = S[(k * 4 + i * 5) % 12]; if (x + w > 0.78) break; f.box(x, x + w, y + 0.025, y + 0.025 + h, -0.17, 0.15, c); x += w + 0.05; } }); },
  // bottles with compressed air on a cart, cans
  bottles: f => { for (const [x, c] of [[-0.13, BLUE], [0.13, BLACK]]) { f.tube([x, 0.1, 0], [x, 1.3, 0], 0.105, c, PAINT, { sides: 10, caps: true }); f.tube([x, 1.3, 0], [x, 1.42, 0], 0.1, c, PAINT, { sides: 10, r2: 0.035 }); f.tube([x, 1.42, 0], [x, 1.5, 0], 0.03, STEEL, METAL, { caps: true }); } f.box(-0.28, 0.28, 0.06, 0.1, -0.14, 0.14, RED); for (const x of [-0.27, 0.27]) f.tube([x, 0.08, -0.16], [x, 1.1, -0.16], 0.016, RED); f.tube([-0.27, 1.1, -0.16], [0.27, 1.1, -0.16], 0.016, RED); for (const [z, c] of [[0.42, RED], [0.66, RED], [0.9, WHITE]]) { f.box(-0.17, 0.17, 0, 0.38, z - 0.08, z + 0.08, c); f.box(-0.1, 0.06, 0.38, 0.43, z - 0.02, z + 0.02, c); f.tube([0.1, 0.38, z], [0.15, 0.46, z], 0.025, BLACK); } } };
// put(form, x, y, z, ox, oz, { turn, pair, n, inside, stretch, slope, far }), person(x, y, z, ox, oz, team): as in props.js
export function furnish(rooms, put, person) { const along = ({ at, out }) => Math.round((at[0] * out[0] + at[2] * out[1]) / 6) * 1e4 + at[0] * out[1] - at[2] * out[0]; [...rooms].sort((a, b) => along(a) - along(b)).forEach(({ at, out: [ox, oz], w, d, h, slope, pit }, i) => { const v = k => chance(Math.floor(at[0] * 2), Math.floor(at[2] * 2), 60 + k), team = (i * 3 + (v(0) < 0.3 ? 1 : 0)) % 8, pair = PAIRS[team], n = v(1), side = v(2) < 0.5 ? 1 : -1, set = (form, x, z, more = {}) => put(form, at[0] + oz * x + ox * z, at[1] + slope * z, at[2] - ox * x + oz * z, -ox, -oz, { pair, n, inside: 1, far: 170, slope: more.turn ? 0 : slope, ...more }), man = (x, z, turn) => { const a = Math.atan2(oz, ox) + turn; person(at[0] + oz * x + ox * z, at[1] + slope * z + 0.04, at[2] - ox * x + oz * z, Math.cos(a), Math.sin(a), team); };
  if (pit) {
    put('timing', ...pit, -ox, -oz, { pair, n, far: 650 });
    for (const x of [-1.1, 0, 1.1]) if (x || v(11) > 0.3) person(pit[0] + oz * x - ox * 0.12, pit[1] + 0.62, pit[2] - ox * x - oz * 0.12, ox, oz, team);
  }
  if (w > 4) set('boom', w / 2 - 0.32, d + 0.38, { far: 420, inside: 0 });
  set('lining', 0, 0, { stretch: [w, Math.min(1.35, h / 2.75), d], far: 420 }); const half = w / 2, car = d > 5 && v(3) < 0.68;
  if (d > 4) { set('bench', side * (half - 1.15), 0.42); if (w > 3.6) set(v(4) < 0.6 ? 'shelf' : 'chest', -side * (half - 0.98), 0.34); }
  if (car) { set(v(5) < 0.5 ? 'gt' : 'proto', 0, d - 2.75, { turn: (v(6) - 0.5) * 0.06, slope }); set('tyres', -side * (half - 0.42), d * 0.42); set('chest', side * (half - 0.34), d * 0.5, { turn: side * Math.PI / 2 }); if (v(7) < 0.6) set('bottles', -side * (half - 0.36), d - 1.7); man(side * (half - 0.45), d - 0.35, side * 0.7); if (v(8) < 0.6) man(-side * (half - 0.42), d + 0.35, -side * 0.5); if (d > 5.5) man(-side * 0.3, 1.0, 2.6); }
  else { set('tyres', -side * (half - 0.42), d * 0.35); set('tyres', -side * (half - 0.42), d * 0.35 + 1.5); set('chest', side * 0.35, d * 0.45, { turn: (v(6) - 0.5) * 1.2 }); set('bottles', side * (half - 0.36), d * 0.55); man(side * 0.3, d * 0.45 + 0.75, Math.PI + 0.3 * side); man(-side * 0.6, d - 0.9, 0.5 * side); if (v(8) < 0.7) man(side * (half - 0.6), d - 0.2, -side * 0.6); if (v(9) < 0.5) man(side * (half - 1.2), 1.0, Math.PI); } }); }
