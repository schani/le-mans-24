// Where the road ends: for the poster look (poster.js), which paints a bold line there, so that it is plain to see in every set of inks, in the shade and at night. The game has no such line; it is found from the triangles of the asphalt: a side that no other piece of it continues. Other asphalt may lie beyond (the way to the pits, paddocks): it is not the race track.
// Pieces of road often meet without sharing corners, lie on top of each other, or leave gaps as wide as a hand, so for every side it is looked up whether there is asphalt beyond it.
const CELL = 8, STEP = 2.5, TRACK = 8.5; // metres: squares in which triangles are looked up; longest piece of a side; what is narrower is no race track, but a way for the service cars
const WALL = [0.4, 3]; // metres: how high a wall is that bars the way; what is higher stands there for other reasons (gantries, bridges)
const ACROSS = [1.6, 2.6, 4, 6, 8]; // metres beyond a side that runs across the road: when the road goes on there, only something painted lies across it, such as the line at the start
// X: corners, 8 numbers each, x, height, z first; I: triangles; E: elements; road(k): 0 if element k does not belong to the road, 1 if it does, and with `other`, more: 1 + the side of its texture that has the painted line, see racing() in materials.js; other(k): is it some other asphalt? Between the two there is an edge only along the road, the way that line runs, not across it where the way to the pits branches off. wall(k): is it something that may bar the way? Where a low wall of it stands on the road, its foot is an edge too. Gives pieces: from (x, height, z), to, whether it is wide enough for the race track, element; the road lies to the left of the way
export function roadEdges(X, I, E, road, other = () => false, wall = () => false) {
  const nv = X.length >> 3, vid = new Int32Array(nv).fill(-1), vmap = new Map();
  let nextVid = 0;
  const getVid = i => {
    let id = vid[i]; if (id >= 0) return id;
    const p = i * 8, rx = Math.round(X[p] * 10), ry = Math.round(X[p + 1] * 5), rz = Math.round(X[p + 2] * 10);
    const ox = rx + 0x20000, oy = ry + 0x2000, oz = rz + 0x20000;
    const key = (ox >>> 18 | oy >>> 14 | oz >>> 18) === 0 ? (ox * 0x4000 + oy) * 0x40000 + oz : `${rx},${ry},${rz}`;
    id = vmap.get(key); if (id === undefined) vmap.set(key, id = nextVid++);
    return vid[i] = id;
  };
  let tCap = 1024, tLen = 0;
  let tAx = new Float64Array(tCap), tAy = new Float64Array(tCap), tAz = new Float64Array(tCap);
  let tUx = new Float64Array(tCap), tUz = new Float64Array(tCap), tVx = new Float64Array(tCap), tVz = new Float64Array(tCap);
  let tD = new Float64Array(tCap), tDy1 = new Float64Array(tCap), tDy2 = new Float64Array(tCap);
  let tX0 = new Float64Array(tCap), tX1 = new Float64Array(tCap), tZ0 = new Float64Array(tCap), tZ1 = new Float64Array(tCap);
  let tCx0 = new Int32Array(tCap), tCx1 = new Int32Array(tCap), tCz0 = new Int32Array(tCap), tCz1 = new Int32Array(tCap);
  let tOwn = new Uint8Array(tCap);
  const growT = () => {
    const nc = tCap << 1, g64 = a => { const b = new Float64Array(nc); b.set(a); return b; }, g32 = a => { const b = new Int32Array(nc); b.set(a); return b; };
    tAx = g64(tAx); tAy = g64(tAy); tAz = g64(tAz); tUx = g64(tUx); tUz = g64(tUz); tVx = g64(tVx); tVz = g64(tVz);
    tD = g64(tD); tDy1 = g64(tDy1); tDy2 = g64(tDy2); tX0 = g64(tX0); tX1 = g64(tX1); tZ0 = g64(tZ0); tZ1 = g64(tZ1);
    tCx0 = g32(tCx0); tCx1 = g32(tCx1); tCz0 = g32(tCz0); tCz1 = g32(tCz1);
    const b8 = new Uint8Array(nc); b8.set(tOwn); tOwn = b8; tCap = nc;
  };
  let sCap = 2048, sLen = 0, sN = new Int32Array(sCap), sK = new Int32Array(sCap), sFrom = new Int32Array(sCap), sTo = new Int32Array(sCap);
  const growS = () => {
    const nc = sCap << 1, g32 = a => { const b = new Int32Array(nc); b.set(a); return b; };
    sN = g32(sN); sK = g32(sK); sFrom = g32(sFrom); sTo = g32(sTo); sCap = nc;
  };
  const laid = new Set(), sides = new Map();
  let gx0 = 1e9, gx1 = -1e9, gz0 = 1e9, gz1 = -1e9, hasOwn = false, hasOth = false;
  const roadOf = new Int32Array(E.length);
  for (let k = 0; k < E.length; k++) {
    const own = road(k) | 0; roadOf[k] = own;
    if (!own && !other(k)) continue;
    const e = E[k], end = e.first + e.count;
    for (let i = e.first; i < end; i += 3) {
      const a = I[i], b = I[i + 1], c = I[i + 2], p = a * 8, q = b * 8, r = c * 8;
      const ax = X[p], ay = X[p + 1], az = X[p + 2];
      const bx = X[q], by = X[q + 1], bz = X[q + 2];
      const cx = X[r], cy = X[r + 1], cz = X[r + 2];
      const ux = bx - ax, uy = by - ay, uz = bz - az, vx = cx - ax, vy = cy - ay, vz = cz - az;
      const flat = uz * vx - ux * vz, l = Math.hypot(uy * vz - uz * vy, flat, ux * vy - uy * vx);
      if (l < 1e-3 || Math.abs(flat) < 0.7 * l) continue; // (walls)
      const va = getVid(a), vb = getVid(b), vc = getVid(c);
      let s0 = va, s1 = vb, s2 = vc; if (s0 > s1) { const t = s0; s0 = s1; s1 = t; } if (s1 > s2) { const t = s1; s1 = s2; s2 = t; if (s0 > s1) { const u = s0; s0 = s1; s1 = u; } }
      const same = s2 < 131072 ? ((s0 * 131072 + s1) * 131072 + s2) * 2 + (own ? 1 : 0) : `${s0} ${s1} ${s2}${own ? '' : '-'}`;
      if (laid.has(same)) continue; laid.add(same);
      if (tLen === tCap) growT();
      const t = tLen++, mnX = ax < bx ? (ax < cx ? ax : cx) : (bx < cx ? bx : cx), mxX = ax > bx ? (ax > cx ? ax : cx) : (bx > cx ? bx : cx);
      const mnZ = az < bz ? (az < cz ? az : cz) : (bz < cz ? bz : cz), mxZ = az > bz ? (az > cz ? az : cz) : (bz > cz ? bz : cz);
      const padX = (mxX - mnX) * 0.002 + 1e-4, padZ = (mxZ - mnZ) * 0.002 + 1e-4;
      tAx[t] = ax; tAy[t] = ay; tAz[t] = az; tUx[t] = ux; tUz[t] = uz; tVx[t] = vx; tVz[t] = vz;
      tD[t] = ux * vz - uz * vx; tDy1[t] = by - ay; tDy2[t] = cy - ay;
      tX0[t] = mnX - padX; tX1[t] = mxX + padX; tZ0[t] = mnZ - padZ; tZ1[t] = mxZ + padZ; tOwn[t] = own ? 1 : 0;
      const cx0 = Math.floor(mnX / CELL), cx1 = Math.floor(mxX / CELL), cz0 = Math.floor(mnZ / CELL), cz1 = Math.floor(mxZ / CELL);
      tCx0[t] = cx0; tCx1[t] = cx1; tCz0[t] = cz0; tCz1[t] = cz1;
      if (cx0 < gx0) gx0 = cx0; if (cx1 > gx1) gx1 = cx1; if (cz0 < gz0) gz0 = cz0; if (cz1 > gz1) gz1 = cz1;
      if (own) hasOwn = true; else hasOth = true;
      if (!own) continue;
      const turn = flat > 0;
      for (let j = 0; j < 3; j++) {
        const u = j === 0 ? va : j === 1 ? vb : vc, v = j === 0 ? vb : j === 1 ? vc : va;
        const ek = u < v ? (v < 131072 ? u * 131072 + v : `${u} ${v}`) : (u < 131072 ? v * 131072 + u : `${v} ${u}`);
        const idx = sides.get(ek);
        if (idx !== undefined) sN[idx]++;
        else {
          if (sLen === sCap) growS();
          const from = j === 0 ? p : j === 1 ? q : r, to = j === 0 ? q : j === 1 ? r : p;
          sides.set(ek, sLen); sN[sLen] = 1; sK[sLen] = k; sFrom[sLen] = turn ? to : from; sTo[sLen] = turn ? from : to; sLen++;
        }
      }
    }
  }
  // flat 2D CSR grids for own and other triangles
  const gw = tLen ? gx1 - gx0 + 1 : 0, gh = tLen ? gz1 - gz0 + 1 : 0, gN = gw * gh;
  const ownOff = hasOwn ? new Int32Array(gN + 1) : null, othOff = hasOth ? new Int32Array(gN + 1) : null;
  if (tLen) {
    for (let t = 0; t < tLen; t++) {
      const cx0 = tCx0[t] - gx0, cx1 = tCx1[t] - gx0, cz0 = tCz0[t] - gz0, cz1 = tCz1[t] - gz0;
      const off = tOwn[t] ? ownOff : othOff;
      for (let z = cz0; z <= cz1; z++) { const row = z * gw + 1; for (let x = cx0; x <= cx1; x++) off[row + x]++; }
    }
    if (ownOff) for (let i = 1; i <= gN; i++) ownOff[i] += ownOff[i - 1];
    if (othOff) for (let i = 1; i <= gN; i++) othOff[i] += othOff[i - 1];
  }
  const ownIdx = ownOff ? new Int32Array(ownOff[gN]) : null, othIdx = othOff ? new Int32Array(othOff[gN]) : null;
  if (tLen) {
    const ownCur = ownOff ? ownOff.slice(0, gN) : null, othCur = othOff ? othOff.slice(0, gN) : null;
    for (let t = 0; t < tLen; t++) {
      const cx0 = tCx0[t] - gx0, cx1 = tCx1[t] - gx0, cz0 = tCz0[t] - gz0, cz1 = tCz1[t] - gz0;
      const cur = tOwn[t] ? ownCur : othCur, dst = tOwn[t] ? ownIdx : othIdx;
      for (let z = cz0; z <= cz1; z++) { const row = z * gw; for (let x = cx0; x <= cx1; x++) dst[cur[row + x]++] = t; }
    }
  }
  // is there road at this place, at about this height?
  const there = (x, y, z, near = 1, own = true) => {
    const off = own ? ownOff : othOff; if (!off) return false;
    const cx = Math.floor(x / CELL) - gx0, cz = Math.floor(z / CELL) - gz0;
    if (cx < 0 || cx >= gw || cz < 0 || cz >= gh) return false;
    const ci = cz * gw + cx, idx = own ? ownIdx : othIdx;
    for (let i = off[ci], e = off[ci + 1]; i < e; i++) {
      const t = idx[i];
      if (x < tX0[t] || x > tX1[t] || z < tZ0[t] || z > tZ1[t]) continue;
      const px = x - tAx[t], pz = z - tAz[t], d = tD[t];
      const s = (px * tVz[t] - pz * tVx[t]) / d; if (s <= -1e-3) continue;
      const r = (tUx[t] * pz - tUz[t] * px) / d;
      if (r > -1e-3 && s + r < 1.001 && Math.abs(tAy[t] + s * tDy1[t] + r * tDy2[t] - y) < near) return true;
    }
    return false;
  };
  const broad = (x, y, z, ox, oz) => { for (let d = 1, gap = 0; d < TRACK; d += 0.75) { gap = there(x - ox * d, y, z - oz * d, 2.5) ? 0 : gap + 1; if (gap > 1) return false; } return true; };
  const out = [];
  for (let si = 0; si < sLen; si++) {
    if (sN[si] > 1) continue;
    const k = sK[si], a = sFrom[si], b = sTo[si];
    const ax = X[a], ay = X[a + 1], az = X[a + 2], dx = X[b] - ax, dy = X[b + 1] - ay, dz = X[b + 2] - az, l = Math.hypot(dx, dz);
    if (l < 0.02) continue;
    const m = Math.ceil(l / STEP), ox = dz / l, oz = -dx / l;
    let from = -1, wide = false, side = roadOf[k] - 2, along = side < 0 || Math.abs(X[b + 4 + (side >> 1)] - X[a + 4 + (side >> 1)]) * 6 < 0.6 * l;
    for (let j = 0; j <= m; j++) {
      let open = false, w = wide;
      if (j < m) {
        const f = (j + 0.5) / m, x = ax + dx * f, y = ay + dy * f, z = az + dz * f;
        open = !there(x + ox * 0.12, y, z + oz * 0.12) && !there(x + ox * 0.45, y, z + oz * 0.45) && !there(x + ox * 0.9, y, z + oz * 0.9);
        if (open && !along) for (let ai = 0; ai < ACROSS.length; ai++) { const d = ACROSS[ai]; if (there(x + ox * d, y, z + oz * d)) { open = false; break; } }
        if (open && !along && (there(x + ox * 0.4, y, z + oz * 0.4, 1, false) || there(x + ox * 1.2, y, z + oz * 1.2, 1, false))) open = false;
        if (open) w = broad(x, y, z, ox, oz);
      }
      if (from >= 0 && (!open || w !== wide)) { const f = from / m, g = j / m; out.push([ax + dx * f, ay + dy * f, az + dz * f, ax + dx * g, ay + dy * g, az + dz * g, wide, k]); from = -1; }
      if (open && from < 0) { from = j; wide = w; }
    }
  }
  // walls: triangles that stand on their longer side; there has to be road behind them as well (else the edge is there already)
  const feet = new Set();
  for (let k = 0; k < E.length; k++) {
    if (!wall(k)) continue;
    const e = E[k], end = e.first + e.count;
    for (let i = e.first; i < end; i += 3) {
      let i0 = I[i], i1 = I[i + 1], i2 = I[i + 2];
      let y0 = X[i0 * 8 + 1], y1 = X[i1 * 8 + 1], y2 = X[i2 * 8 + 1];
      if (y0 > y1) { let t = i0; i0 = i1; i1 = t; t = y0; y0 = y1; y1 = t; }
      if (y1 > y2) { let t = i1; i1 = i2; i2 = t; t = y1; y1 = y2; y2 = t; if (y0 > y1) { t = i0; i0 = i1; i1 = t; t = y0; y0 = y1; y1 = t; } }
      const a = i0 * 8, b = i1 * 8, c = i2 * 8, h = y2 - (y0 < y1 ? y0 : y1);
      const ax = X[a], az = X[a + 2], dx = X[b] - ax, dy = y1 - y0, dz = X[b + 2] - az, l = Math.hypot(dx, dz);
      if (h < WALL[0] || h > WALL[1] || l < 1 || Math.abs(dy) > 0.35 * h + 0.05 * l || Math.abs((X[c] - ax) * dz - (X[c + 2] - az) * dx) / l > 0.3 * h) continue;
      const v0 = getVid(i0), v1 = getVid(i1), name = v0 < v1 ? (v1 < 131072 ? v0 * 131072 + v1 : `${v0} ${v1}`) : (v0 < 131072 ? v1 * 131072 + v0 : `${v1} ${v0}`);
      if (feet.has(name)) continue; feet.add(name);
      const m = Math.ceil(l / STEP);
      for (let s = 1; s >= -1; s -= 2) for (let j = 0; j < m; j++) {
        const f = (s > 0 ? j : m - j) / m, g = f + s / m, q = (f + g) / 2, x = ax + dx * q, y = y0 + dy * q, z = az + dz * q, ox = s * dz / l, oz = -s * dx / l;
        if (there(x - ox * 0.5, y, z - oz * 0.5, 0.5) && there(x + ox, y, z + oz) && broad(x, y, z, ox, oz)) out.push([ax + dx * f, y0 + dy * f, az + dz * f, ax + dx * g, y0 + dy * g, az + dz * g, true, k]);
      }
    }
  }
  // the height of the race track at a place, near height y; null where there is none
  out.high = (x, y, z) => {
    if (!ownOff) return null;
    const cx = Math.floor(x / CELL) - gx0, cz = Math.floor(z / CELL) - gz0;
    if (cx < 0 || cx >= gw || cz < 0 || cz >= gh) return null;
    const ci = cz * gw + cx;
    let h = null;
    for (let i = ownOff[ci], e = ownOff[ci + 1]; i < e; i++) {
      const t = ownIdx[i];
      if (x < tX0[t] || x > tX1[t] || z < tZ0[t] || z > tZ1[t]) continue;
      const px = x - tAx[t], pz = z - tAz[t], d = tD[t];
      const s = (px * tVz[t] - pz * tVx[t]) / d; if (s < -1e-3) continue;
      const r = (tUx[t] * pz - tUz[t] * px) / d; if (r < -1e-3 || s + r > 1.001) continue;
      const q = tAy[t] + s * tDy1[t] + r * tDy2[t];
      if (Math.abs(q - y) < 0.6 && (h === null || q > h)) h = q;
    }
    return h;
  };
  return out; }

// The same, and which elements are the race track. Ways to the pits and for the service cars may have its texture too, but most of their sides are too close together; they are left out, and the edge is looked for again without them: so it always runs around just that what is printed as the track
export function raceTrack(X, I, E, road, other, wall) { const slim = new Map(); for (const r of roadEdges(X, I, E, road, other)) slim.set(r[7], (slim.get(r[7]) ?? 0) + Math.hypot(r[3] - r[0], r[5] - r[2]) * (r[6] ? -1 : 1)); const is = E.map((_, k) => !!road(k) && !(slim.get(k) > 0)); return { is, edges: roadEdges(X, I, E, k => is[k] ? road(k) : 0, k => !is[k] && (!!road(k) || other(k)), wall) }; }

// The line along the edge. The road of the game has corners every few metres; painted along them a line would bend like a folding rule. So the pieces are put together to long lines, points are taken every metre and smoothed as far as the line stays near the edge, and then all of it is moved inwards so much that it never leaves the asphalt.
// Gives lines, each a list of points: x, height, z; one metre inwards from there, on the road; where the line goes, up and down too; road to the left of the way, as above
const TURN = Math.cos(55 * Math.PI / 180), LOOK = 3, LEAST = 6, SOFT = [2, 4.5, 9], AWAY = [0.12, 0.35]; // a sharper corner away from the road is no bend, but the tip of an island: the line goes around it; metres before and after a corner over which it is measured; shortest line; how far points are averaged, and how far from the edge that may lead
export function outline(R) {
  const L = []; for (let i = 0; i < R.length; i++) if (R[i][6]) L.push(R[i]);
  const nL = L.length; if (!nL) return [];
  const dx = new Float64Array(nL), dz = new Float64Array(nL);
  let gx0 = 1e9, gx1 = -1e9, gz0 = 1e9, gz1 = -1e9;
  for (let k = 0; k < nL; k++) {
    const r = L[k], x = r[3] - r[0], z = r[5] - r[2], l = Math.hypot(x, z) || 1;
    dx[k] = x / l; dz[k] = z / l;
    const cx = Math.floor(r[0] / 3), cz = Math.floor(r[2] / 3);
    if (cx < gx0) gx0 = cx; if (cx > gx1) gx1 = cx; if (cz < gz0) gz0 = cz; if (cz > gz1) gz1 = cz;
  }
  const gw = gx1 - gx0 + 1, gh = gz1 - gz0 + 1, gOff = new Int32Array(gw * gh + 1);
  for (let k = 0; k < nL; k++) gOff[(Math.floor(L[k][2] / 3) - gz0) * gw + (Math.floor(L[k][0] / 3) - gx0) + 1]++;
  for (let i = 1; i < gOff.length; i++) gOff[i] += gOff[i - 1];
  const gCur = gOff.slice(0, gw * gh), gIdx = new Int32Array(nL);
  for (let k = 0; k < nL; k++) gIdx[gCur[(Math.floor(L[k][2] / 3) - gz0) * gw + (Math.floor(L[k][0] / 3) - gx0)]++] = k;
  const next = new Int32Array(nL).fill(-1), before = new Int32Array(nL).fill(-1), C = [];
  for (let k = 0; k < nL; k++) {
    const r = L[k], rx = r[3], ry = r[4], rz = r[5], dkx = dx[k], dkz = dz[k];
    const cx = Math.floor(rx / 3) - gx0, cz = Math.floor(rz / 3) - gz0;
    const j0 = cz > 0 ? cz - 1 : 0, j1 = cz + 1 < gh ? cz + 1 : gh - 1, i0 = cx > 0 ? cx - 1 : 0, i1 = cx + 1 < gw ? cx + 1 : gw - 1;
    for (let j = j0; j <= j1; j++) {
      const row = j * gw;
      for (let i = i0; i <= i1; i++) {
        const ci = row + i;
        for (let t = gOff[ci], te = gOff[ci + 1]; t < te; t++) {
          const o = gIdx[t]; if (o === k) continue;
          const q = L[o]; if (Math.abs(q[1] - ry) > 0.5) continue;
          const x = q[0] - rx, z = q[2] - rz, g = Math.hypot(x, z), same = dkx * dx[o] + dkz * dz[o];
          if (g < 0.35) C.push([g + 0.2 * (1 - same), k, o]);
          else if (g < 3 && same > 0.9 && x * dkx + z * dkz > 0.85 * g) C.push([1 + g, k, o]);
        }
      }
    }
  }
  C.sort((a, b) => a[0] - b[0]);
  for (let i = 0; i < C.length; i++) { const c = C[i], k = c[1], o = c[2]; if (next[k] < 0 && before[o] < 0) { next[k] = o; before[o] = k; } }
  const done = new Uint8Array(nL), out = [];
  const line = k => {
    const P = []; let round = false;
    for (let i = k; i >= 0; i = next[i]) {
      if (done[i]) { round = i === k; break; }
      done[i] = 1; const r = L[i];
      let o = P.length ? P[P.length - 1] : null;
      if (!o || Math.hypot(r[0] - o[0], r[2] - o[2]) > 0.02) P.push([r[0], r[1], r[2]]);
      o = P[P.length - 1];
      if (Math.hypot(r[3] - o[0], r[5] - o[2]) > 0.02) P.push([r[3], r[4], r[5]]);
    }
    if (round) { const o = P[P.length - 1], p = P[0]; if (Math.hypot(p[0] - o[0], p[2] - o[2]) > 0.02) P.push([p[0], p[1], p[2]]); }
    const l = smooth(P, round, R.high); if (l) out.push(l);
  };
  for (let k = 0; k < nL; k++) if (before[k] < 0) line(k);
  for (let k = 0; k < nL; k++) if (!done[k]) line(k);
  return out; }
function smooth(P, round, high) {
  const nP = P.length; if (nP < 2) return null;
  const px = new Float64Array(nP), py = new Float64Array(nP), pz = new Float64Array(nP), way = new Float64Array(nP);
  px[0] = P[0][0]; py[0] = P[0][1]; pz[0] = P[0][2];
  for (let i = 1; i < nP; i++) { px[i] = P[i][0]; py[i] = P[i][1]; pz[i] = P[i][2]; way[i] = way[i - 1] + Math.hypot(px[i] - px[i - 1], pz[i] - pz[i - 1]); }
  const all = way[nP - 1]; if (all < LEAST) return null;
  let sx = 0, sy = 0, sz = 0;
  const S = d => {
    if (round) d = (d % all + all) % all; else if (d <= 0) { sx = px[0]; sy = py[0]; sz = pz[0]; return; }
    if (d >= all) { sx = px[nP - 1]; sy = py[nP - 1]; sz = pz[nP - 1]; return; }
    let a = 0, b = nP - 1; while (b - a > 1) { const m = a + b >> 1; if (way[m] <= d) a = m; else b = m; }
    const f = (d - way[a]) / (way[b] - way[a]);
    sx = px[a] + (px[b] - px[a]) * f; sy = py[a] + (py[b] - py[a]) * f; sz = pz[a] + (pz[b] - pz[a]) * f;
  };
  // tips: the sharpest corner within some metres
  const T = [];
  for (let i = round ? 0 : 1; i < nP - 1; i++) {
    S(round ? way[i] - LOOK : Math.max(0, way[i] - LOOK));
    let ux = px[i] - sx, uz = pz[i] - sz, ul = Math.hypot(ux, uz) || 1; ux /= ul; uz /= ul;
    S(round ? way[i] + LOOK : Math.min(all, way[i] + LOOK));
    let vx = sx - px[i], vz = sz - pz[i], vl = Math.hypot(vx, vz) || 1; vx /= vl; vz /= vl;
    const c = ux * vx + uz * vz; if (c < TURN && ux * vz - uz * vx < 0) T.push([c, i]);
  }
  const tips = []; T.sort((a, b) => a[0] - b[0]);
  for (let k = 0; k < T.length; k++) {
    const i = T[k][1]; let ok = true;
    for (let t = 0; t < tips.length; t++) { const d = Math.abs(way[i] - way[tips[t]]); if (Math.min(d, round ? all - d : d) <= 1.5 * LOOK) { ok = false; break; } }
    if (ok) tips.push(i);
  }
  tips.sort((a, b) => a - b);
  const ends = !tips.length ? [[0, all]] : round ? tips.map((i, k) => [way[i], k + 1 < tips.length ? way[tips[k + 1]] : way[tips[0]] + all]) : [0, ...tips.map(i => way[i]), all].slice(0, -1).map((d, k, a) => [d, k + 1 < a.length ? a[k + 1] : all]);
  const ring = round && !tips.length, out = [];
  const step2 = (a, b, x) => { x = Math.max(0, Math.min(1, (x - a) / (b - a))); return x * x * (3 - 2 * x); };
  const mean1 = (src, dst, n, step, s) => {
    const m = Math.ceil(2.6 * s / step), w = new Float64Array(m + 1);
    let sum = 0; for (let i = 0; i <= m; i++) { const v = Math.exp(-0.5 * (i * step / s) ** 2); w[i] = v; sum += v; }
    sum = sum * 2 - w[0];
    const row = new Float64Array(n + 1 + 2 * m);
    for (let i = -m; i <= n + m; i++) row[i + m] = ring ? src[(i % n + n) % n] : i < 0 ? 2 * src[0] - src[Math.min(n, -i)] : i > n ? 2 * src[n] - src[Math.max(0, 2 * n - i)] : src[i];
    for (let i = 0; i <= n; i++) { let q = w[0] * row[i + m]; for (let k = 1; k <= m; k++) q += w[k] * (row[i + m - k] + row[i + m + k]); dst[i] = q / sum; }
  };
  const wide1 = (src, dst, n, m) => {
    for (let i = 0; i <= n; i++) { let b = -1e9; for (let k = -m; k <= m; k++) { const q = ring ? (i + k + n) % n : Math.max(0, Math.min(n, i + k)); if (src[q] > b) b = src[q]; } dst[i] = b; }
  };
  const sideInto = (qx, qz, nx, nz, n) => {
    for (let i = 0; i <= n; i++) {
      const a = ring ? (i - 1 + n) % n : Math.max(0, i - 1), b = ring ? (i + 1) % n : Math.min(n, i + 1);
      const ux = qx[b] - qx[a], uz = qz[b] - qz[a], l = Math.hypot(ux, uz) || 1;
      nx[i] = -uz / l; nz[i] = ux / l;
    }
  };
  for (let ei = 0; ei < ends.length; ei++) {
    const from = ends[ei][0], to = ends[ei][1], n = Math.max(2, Math.round(to - from)), step = (to - from) / n, len = n + 1;
    const rawX = new Float64Array(len), rawY = new Float64Array(len), rawZ = new Float64Array(len);
    for (let i = 0; i <= n; i++) { S(from + i * step); rawX[i] = sx; rawY[i] = sy; rawZ[i] = sz; }
    if (!round && to === all) { rawX[n] = px[nP - 1]; rawY[n] = py[nP - 1]; rawZ[n] = pz[nP - 1]; }
    const qx = new Float64Array(len), qy = new Float64Array(len), qz = new Float64Array(len);
    const bx = new Float64Array(len), by = new Float64Array(len), bz = new Float64Array(len), tmp0 = new Float64Array(len), tmp1 = new Float64Array(len);
    mean1(rawX, qx, n, step, SOFT[0]); mean1(rawY, qy, n, step, SOFT[0]); mean1(rawZ, qz, n, step, SOFT[0]);
    for (let si = 1; si < SOFT.length; si++) {
      const s = SOFT[si];
      mean1(rawX, bx, n, step, s); mean1(rawY, by, n, step, s); mean1(rawZ, bz, n, step, s);
      for (let i = 0; i <= n; i++) tmp0[i] = Math.hypot(bx[i] - rawX[i], bz[i] - rawZ[i]);
      wide1(tmp0, tmp1, n, 5); mean1(tmp1, tmp0, n, step, 3);
      for (let i = 0; i <= n; i++) { const f = 1 - step2(AWAY[0], AWAY[1], tmp0[i]); qx[i] += (bx[i] - qx[i]) * f; qy[i] += (by[i] - qy[i]) * f; qz[i] += (bz[i] - qz[i]) * f; }
    }
    const nx = new Float64Array(len), nz = new Float64Array(len);
    sideInto(qx, qz, nx, nz, n);
    // how far beyond the edge?
    const turns = round ? [-all, 0, all] : [0];
    for (let i = 0; i <= n; i++) {
      let best = 1e9, o = 0; const here = from + i * step, qxi = qx[i], qzi = qz[i];
      for (let ti = 0; ti < turns.length; ti++) {
        const turn = turns[ti], lo = here - 8 + turn, hi = here + 8 + turn; if (hi < 0 || lo > all) continue;
        let a = 0, b = nP - 1; while (b - a > 1) { const m = a + b >> 1; if (way[m] <= lo) a = m; else b = m; }
        for (let k = a; k < nP - 1 && way[k] < hi; k++) if (ring || way[k + 1] - turn > from + 0.01 && way[k] - turn < to - 0.01) {
          const vx = px[k + 1] - px[k], vz = pz[k + 1] - pz[k], l = vx * vx + vz * vz, wx = qxi - px[k], wz = qzi - pz[k];
          const f = Math.max(0, Math.min(1, (wx * vx + wz * vz) / l)), x = wx - vx * f, z = wz - vz * f, q = Math.hypot(x, z);
          if (q < best) { best = q; o = x * vz - z * vx > 0 ? q : -q; }
        }
      }
      tmp0[i] = Math.max(-0.1, Math.min(1.5, o));
    }
    wide1(tmp0, tmp1, n, 4); mean1(tmp1, tmp0, n, step, 2.5);
    for (let i = 0; i <= n; i++) { const o = Math.max(0, tmp0[i]) * (ring ? 1 : step2(0, 4, Math.min(i, n - i) * step)); qx[i] += nx[i] * o; qz[i] += nz[i] * o; }
    sideInto(qx, qz, nx, nz, n);
    const ay0 = new Float64Array(len), an1 = new Float64Array(len), ay = new Float64Array(len), an = new Float64Array(len);
    for (let i = 0; i <= n; i++) {
      const y = high?.(qx[i], qy[i], qz[i]) ?? qy[i], y1 = high?.(qx[i] + nx[i], y, qz[i] + nz[i]);
      ay0[i] = y; an1[i] = y1 == null ? 0 : Math.max(-0.4, Math.min(0.4, y1 - y));
    }
    for (let i = 0; i <= n; i++) {
      const a = ring ? (i - 1 + n) % n : Math.max(0, i - 1), b = ring ? (i + 1) % n : Math.min(n, i + 1);
      ay[i] = (ay0[a] + 2 * ay0[i] + ay0[b]) / 4; an[i] = (an1[a] + 2 * an1[i] + an1[b]) / 4;
    }
    const tx = new Float64Array(len), ty = new Float64Array(len), tz = new Float64Array(len);
    for (let i = 0; i <= n; i++) {
      const a = ring ? (i - 2 + n) % n : Math.max(0, i - 2), b = ring ? (i + 2) % n : Math.min(n, i + 2);
      const vx = qx[b] - qx[a], vy = ay[b] - ay[a], vz = qz[b] - qz[a], l = Math.hypot(vx, vy, vz) || 1;
      tx[i] = vx / l; ty[i] = vy / l; tz[i] = vz / l;
    }
    if (ring) { qx[n] = qx[0]; ay[n] = ay[0]; qz[n] = qz[0]; nx[n] = nx[0]; an[n] = an[0]; nz[n] = nz[0]; tx[n] = tx[0]; ty[n] = ty[0]; tz[n] = tz[0]; }
    const pt = i => [qx[i], ay[i], qz[i], nx[i], an[i], nz[i], tx[i], ty[i], tz[i]];
    // few points, for curves lie between them, see field()
    const few = [pt(0)];
    const bent = (a, c) => {
      if (tx[a] * tx[c] + tz[a] * tz[c] < 0.96) return true;
      const dx = qx[c] - qx[a], dy = ay[c] - ay[a], dz = qz[c] - qz[a], l = Math.hypot(dx, dy, dz);
      const dnx = nx[c] - nx[a], dan = an[c] - an[a], dnz = nz[c] - nz[a], span = c - a;
      for (let i = a + 1; i < c; i++) {
        const t = (i - a) / span, u = t * t * (3 - 2 * t), v = t * (1 - t) * (1 - t) * l, w = t * t * (t - 1) * l;
        if (Math.abs(qx[a] + dx * u + v * tx[a] + w * tx[c] - qx[i]) > 0.012) return true;
        if (Math.abs(ay[a] + dy * u + v * ty[a] + w * ty[c] - ay[i]) > 0.012) return true;
        if (Math.abs(qz[a] + dz * u + v * tz[a] + w * tz[c] - qz[i]) > 0.012) return true;
        if (Math.abs(nx[a] + dnx * t - nx[i]) > 0.03) return true;
        if (Math.abs(an[a] + dan * t - an[i]) > 0.03) return true;
        if (Math.abs(nz[a] + dnz * t - nz[i]) > 0.03) return true;
      }
      return false;
    };
    for (let a = 0; a < n;) { let b = a + 1; while (b < n && (b + 1 - a) * step < 16 && !bent(a, b + 1)) b++; few.push(pt(b)); a = b; }
    // around a tip
    const last = out.length ? out[out.length - 1] : null;
    if (last) {
      const q = few[0], a = Math.atan2(last[5], last[3]); let b = Math.atan2(q[5], q[3]); while (b > a) b -= 2 * Math.PI;
      const m = Math.ceil((a - b) / 0.35);
      for (let i = 1; i < m; i++) {
        const w = a + (b - a) * i / m, x = Math.cos(w), z = Math.sin(w);
        const y = high?.(q[0], q[1], q[2]) ?? q[1], y1 = high?.(q[0] + x, y, q[2] + z);
        out.push([q[0], q[1], q[2], x, y1 == null ? 0 : Math.max(-0.4, Math.min(0.4, y1 - y)), z, z, 0, -x]);
      }
    }
    for (let i = 0; i < few.length; i++) out.push(few[i]);
  }
  if (round && tips.length) {
    const p = out[out.length - 1], q = out[0], a = Math.atan2(p[5], p[3]); let b = Math.atan2(q[5], q[3]); while (b > a) b -= 2 * Math.PI;
    const m = Math.ceil((a - b) / 0.35);
    for (let i = 1; i < m; i++) { const w = a + (b - a) * i / m; out.push([q[0], q[1], q[2], Math.cos(w), 0, Math.sin(w), Math.sin(w), 0, -Math.cos(w)]); }
    out.push([...q]);
  }
  return out; }

// The line is no thing of its own that lies on the road: it is a property of the asphalt. Each point of the road that is drawn looks up which pieces of the edge are near it and works out how far it is from them; so the line is there where the road is seen, and nowhere else: never on a wheel, a kerb or the grass in front of it.
// It is drawn as with a round pen that follows the edge on the paper: on the screen, that is, not on the ground. (How far away the edge is on the ground, and in which direction, does not tell how far it is on the screen: at the tip of a bend, seen at a flat angle, the nearest piece on the ground and the nearest one in the picture are different ones, and the line got horns there.)
// The pieces are kept in squares with cells in them; squares without an edge are left out. Where roads cross on a bridge, there are two for the same place, one below and one above a height. All of it lies in one table of rows with four numbers each: first the squares (which one below, above, that height in 1/10 m), then their cells (where its pieces begin, in two parts; how many of them are nearer than NEAR[0] and NEAR[1]; how many in all, the nearest first), then the pieces (from, to: x, z, as seen from the middle of the cell; an odd number: the line ends there)
const SQUARE = 16, FINE = 4, CELL_M = SQUARE / FINE, WIDE = 2048, PEN = [0.68, 2.6], NEAR = [1.1, 3], REACH = 2 * PEN[1] + 0.1, UNIT = 4000; // metres; cells along a side of a square; metres; numbers in a row of the picture they are kept in; how far the pen reaches, at least and at most; metres up to which pieces are known; numbers per metre
export function table(lines) {
  // the curves between the points as straight pieces that keep within 4 mm: from, to (x, z), height, whether the line ends there
  let sCap = 4096, sLen = 0;
  let sx0 = new Float64Array(sCap), sz0 = new Float64Array(sCap), sx1 = new Float64Array(sCap), sz1 = new Float64Array(sCap), sy = new Float64Array(sCap);
  let sEnd0 = new Uint8Array(sCap), sEnd1 = new Uint8Array(sCap);
  const growS = () => {
    const nc = sCap << 1, g64 = a => { const b = new Float64Array(nc); b.set(a); return b; }, g8 = a => { const b = new Uint8Array(nc); b.set(a); return b; };
    sx0 = g64(sx0); sz0 = g64(sz0); sx1 = g64(sx1); sz1 = g64(sz1); sy = g64(sy); sEnd0 = g8(sEnd0); sEnd1 = g8(sEnd1); sCap = nc;
  };
  for (let li = 0; li < lines.length; li++) {
    const l = lines[li], a = l[0], z = l[l.length - 1], round = Math.hypot(a[0] - z[0], a[2] - z[2]) < 0.05, first = sLen;
    for (let i = 0; i + 1 < l.length; i++) {
      const p = l[i], q = l[i + 1], dx = q[0] - p[0], dy = q[1] - p[1], dz = q[2] - p[2], long = Math.hypot(dx, dy, dz);
      if (long < 1e-3) continue;
      const lp = Math.hypot(p[6], p[7], p[8]) || 1, lq = Math.hypot(q[6], q[7], q[8]) || 1;
      const op = Math.acos(Math.max(-1, Math.min(1, (p[6] * dx + p[7] * dy + p[8] * dz) / long / lp)));
      const oq = Math.acos(Math.max(-1, Math.min(1, (q[6] * dx + q[7] * dy + q[8] * dz) / long / lq)));
      const m = Math.max(1, Math.min(64, Math.ceil(Math.sqrt(long * 2 * (op > oq ? op : oq) / 0.032))));
      let fx = p[0], fz = p[2];
      for (let k = 0; k < m; k++) {
        const t = (k + 1) / m, u = t * t * (3 - 2 * t), v = t * (1 - t) * long, b = 1 - t;
        const gx = p[0] + dx * u + (p[6] * b - q[6] * t) * v, gz = p[2] + dz * u + (p[8] * b - q[8] * t) * v;
        if (sLen === sCap) growS();
        sx0[sLen] = fx; sz0[sLen] = fz; sx1[sLen] = gx; sz1[sLen] = gz; sy[sLen] = p[1] + dy * (k + 0.5) / m; sEnd0[sLen] = 0; sEnd1[sLen] = 0; sLen++;
        fx = gx; fz = gz;
      }
    }
    if (!round && sLen > first) { sEnd0[first] = 1; sEnd1[sLen - 1] = 1; }
  }
  if (!sLen) return null;
  let x0 = 1e9, z0 = 1e9, x1 = -1e9, z1 = -1e9;
  const sMinX = new Float64Array(sLen), sMaxX = new Float64Array(sLen), sMinZ = new Float64Array(sLen), sMaxZ = new Float64Array(sLen);
  const sDx = new Float64Array(sLen), sDz = new Float64Array(sLen), sD2 = new Float64Array(sLen);
  for (let k = 0; k < sLen; k++) {
    const ax = sx0[k], az = sz0[k], bx = sx1[k], bz = sz1[k];
    const mnX = ax < bx ? ax : bx, mxX = ax > bx ? ax : bx, mnZ = az < bz ? az : bz, mxZ = az > bz ? az : bz;
    sMinX[k] = mnX; sMaxX[k] = mxX; sMinZ[k] = mnZ; sMaxZ[k] = mxZ;
    const dx = bx - ax, dz = bz - az; sDx[k] = dx; sDz[k] = dz; sD2[k] = dx * dx + dz * dz || 1e-9;
    if (mnX < x0) x0 = mnX; if (mxX > x1) x1 = mxX; if (mnZ < z0) z0 = mnZ; if (mxZ > z1) z1 = mxZ;
  }
  x0 = Math.floor((x0 - REACH) / SQUARE) * SQUARE; z0 = Math.floor((z0 - REACH) / SQUARE) * SQUARE;
  const w = Math.floor((x1 + REACH - x0) / SQUARE) + 1, h = Math.floor((z1 + REACH - z0) / SQUARE) + 1, wh = w * h;
  // CSR grid of segments per square, preserving first-touch square order
  const sqOff = new Int32Array(wh + 1), sqOrder = new Int32Array(wh);
  let nSq = 0;
  for (let k = 0; k < sLen; k++) {
    const i0 = Math.floor((sMinX[k] - REACH - x0) / SQUARE), i1 = Math.floor((sMaxX[k] + REACH - x0) / SQUARE);
    const j0 = Math.floor((sMinZ[k] - REACH - z0) / SQUARE), j1 = Math.floor((sMaxZ[k] + REACH - z0) / SQUARE);
    for (let j = j0; j <= j1; j++) {
      const row = j * w;
      for (let i = i0; i <= i1; i++) { const c = row + i; if (sqOff[c + 1]++ === 0) sqOrder[nSq++] = c; }
    }
  }
  for (let i = 1; i <= wh; i++) sqOff[i] += sqOff[i - 1];
  const sqCur = sqOff.slice(0, wh), sqIdx = new Int32Array(sqOff[wh]);
  for (let k = 0; k < sLen; k++) {
    const i0 = Math.floor((sMinX[k] - REACH - x0) / SQUARE), i1 = Math.floor((sMaxX[k] + REACH - x0) / SQUARE);
    const j0 = Math.floor((sMinZ[k] - REACH - z0) / SQUARE), j1 = Math.floor((sMaxZ[k] + REACH - z0) / SQUARE);
    for (let j = j0; j <= j1; j++) { const row = j * w; for (let i = i0; i <= i1; i++) sqIdx[sqCur[row + i]++] = k; }
  }
  // clip segment k to square [x-r, x+r] x [z-r, z+r]; writes clipA, clipB
  let clipA = 0, clipB = 0;
  const clip = (k, x, z, r) => {
    let a = 0, b = 1;
    const px = sx0[k] - x, dx = sDx[k];
    if (Math.abs(dx) < 1e-9) { if (Math.abs(px) > r) return false; }
    else { const u = (-r - px) / dx, v = (r - px) / dx; const lo = u < v ? u : v, hi = u > v ? u : v; if (lo > a) a = lo; if (hi < b) b = hi; }
    const pz = sz0[k] - z, dz = sDz[k];
    if (Math.abs(dz) < 1e-9) { if (Math.abs(pz) > r) return false; }
    else { const u = (-r - pz) / dz, v = (r - pz) / dz; const lo = u < v ? u : v, hi = u > v ? u : v; if (lo > a) a = lo; if (hi < b) b = hi; }
    if (b - a > 1e-6) { clipA = a; clipB = b; return true; }
    return false;
  };
  const HH = CELL_M / 2, REACH2 = REACH * REACH;
  const apart = (k, x, z) => {
    const ex = x < sMinX[k] - HH ? sMinX[k] - HH - x : x > sMaxX[k] + HH ? x - sMaxX[k] - HH : 0;
    if (ex >= REACH) return REACH;
    const ez = z < sMinZ[k] - HH ? sMinZ[k] - HH - z : z > sMaxZ[k] + HH ? z - sMaxZ[k] - HH : 0;
    if (ez >= REACH || ex * ex + ez * ez >= REACH2) return REACH;
    if (clip(k, x, z, HH)) return 0;
    const ax = sx0[k], az = sz0[k], ux = sDx[k], uz = sDz[k], d2 = sD2[k];
    let best = 1e9, cpx, cpz, t, dx0, dz0, q;
    cpx = x - HH - ax; cpz = z - HH - az; t = (cpx * ux + cpz * uz) / d2; t = t < 0 ? 0 : t > 1 ? 1 : t; q = Math.hypot(cpx - ux * t, cpz - uz * t); if (q < best) best = q;
    cpx = x + HH - ax; t = (cpx * ux + cpz * uz) / d2; t = t < 0 ? 0 : t > 1 ? 1 : t; q = Math.hypot(cpx - ux * t, cpz - uz * t); if (q < best) best = q;
    cpz = z + HH - az; t = (cpx * ux + cpz * uz) / d2; t = t < 0 ? 0 : t > 1 ? 1 : t; q = Math.hypot(cpx - ux * t, cpz - uz * t); if (q < best) best = q;
    cpx = x - HH - ax; t = (cpx * ux + cpz * uz) / d2; t = t < 0 ? 0 : t > 1 ? 1 : t; q = Math.hypot(cpx - ux * t, cpz - uz * t); if (q < best) best = q;
    dx0 = Math.abs(ax - x) - HH; if (dx0 < 0) dx0 = 0; dz0 = Math.abs(az - z) - HH; if (dz0 < 0) dz0 = 0; q = Math.hypot(dx0, dz0); if (q < best) best = q;
    dx0 = Math.abs(sx1[k] - x) - HH; if (dx0 < 0) dx0 = 0; dz0 = Math.abs(sz1[k] - z) - HH; if (dz0 < 0) dz0 = 0; q = Math.hypot(dx0, dz0); if (q < best) best = q;
    return best;
  };
  const top = new Int16Array(wh * 4), BOX = HH + REACH + 0.4;
  let cCap = 65536, cLen = 0, cells = new Int16Array(cCap);
  let pCap = 131072, pLen = 0, pieces = new Int16Array(pCap);
  const growC = need => { while (cCap < need) cCap <<= 1; const b = new Int16Array(cCap); b.set(cells.subarray(0, cLen)); cells = b; };
  const growP = need => { while (pCap < need) pCap <<= 1; const b = new Int16Array(pCap); b.set(pieces.subarray(0, pLen)); pieces = b; };
  const whole = v => Math.max(-16383, Math.min(16383, Math.round(v * UNIT / 2))) * 2;
  const own = new Int16Array(FINE * FINE * 4);
  let nearD = new Float64Array(256), nearK = new Int32Array(256);
  const square = (L, Llen, ox, oz) => {
    let any = false, oi = 0;
    for (let j = 0; j < FINE; j++) {
      const z = oz + (j + 0.5) * CELL_M;
      for (let i = 0; i < FINE; i++) {
        const x = ox + (i + 0.5) * CELL_M;
        let nn = 0;
        for (let t = 0; t < Llen; t++) {
          const k = L[t], d = apart(k, x, z);
          if (d < REACH) {
            if (nn === nearD.length) {
              const nd = new Float64Array(nn << 1); nd.set(nearD); nearD = nd;
              const nk = new Int32Array(nn << 1); nk.set(nearK); nearK = nk;
            }
            // stable insertion sort by distance
            let pos = nn++;
            while (pos > 0 && nearD[pos - 1] > d) { nearD[pos] = nearD[pos - 1]; nearK[pos] = nearK[pos - 1]; pos--; }
            nearD[pos] = d; nearK[pos] = k;
          }
        }
        if (nn > 127) nn = 127;
        const at = pLen >> 2;
        if (nn) {
          any = true;
          if (pLen + nn * 4 > pCap) growP(pLen + nn * 4);
          let n0 = 0, n1 = 0;
          for (let t = 0; t < nn; t++) {
            const d = nearD[t], k = nearK[t];
            if (d < NEAR[0]) n0++;
            if (d < NEAR[1]) n1++;
            clip(k, x, z, BOX);
            const a = clipA, b = clipB, dx = sDx[k], dz = sDz[k], ax = sx0[k], az = sz0[k];
            pieces[pLen++] = whole(ax + dx * a - x) + (sEnd0[k] && a === 0 ? 1 : 0);
            pieces[pLen++] = whole(az + dz * a - z);
            pieces[pLen++] = whole(ax + dx * b - x) + (sEnd1[k] && b === 1 ? 1 : 0);
            pieces[pLen++] = whole(az + dz * b - z);
          }
          own[oi++] = at & 32767; own[oi++] = at >> 15; own[oi++] = n0 + n1 * 256; own[oi++] = nn;
        } else {
          own[oi++] = at & 32767; own[oi++] = at >> 15; own[oi++] = 0; own[oi++] = 0;
        }
      }
    }
    if (!any) return 0;
    if (cLen + oi > cCap) growC(cLen + oi);
    cells.set(own, cLen); cLen += oi;
    return cLen / (FINE * FINE * 4);
  };
  let H = new Float64Array(256), lowL = new Int32Array(256), highL = new Int32Array(256);
  for (let si = 0; si < nSq; si++) {
    const c = sqOrder[si], start = sqOff[c], end = sqOff[c + 1], len = end - start;
    if (len > H.length) { H = new Float64Array(len << 1); lowL = new Int32Array(len << 1); highL = new Int32Array(len << 1); }
    for (let t = 0; t < len; t++) H[t] = sy[sqIdx[start + t]];
    const Hs = H.subarray(0, len); Hs.sort();
    let gap = 2.5, split = 0;
    for (let k = 1; k < len; k++) { const g = Hs[k] - Hs[k - 1]; if (g > gap) { gap = g; split = (Hs[k] + Hs[k - 1]) / 2; } }
    const i = c % w, j = (c - i) / w, ox = x0 + i * SQUARE, oz = z0 + j * SQUARE, o = c * 4;
    if (gap > 2.5) {
      let nl = 0, nh = 0;
      for (let t = start; t < end; t++) { const k = sqIdx[t]; if (sy[k] < split) lowL[nl++] = k; else highL[nh++] = k; }
      top[o] = square(lowL, nl, ox, oz); top[o + 1] = square(highL, nh, ox, oz); top[o + 2] = Math.round(split * 10); top[o + 3] = 0;
    } else {
      const n = square(sqIdx.subarray(start, end), len, ox, oz);
      top[o] = n; top[o + 1] = n; top[o + 2] = 0; top[o + 3] = 0;
    }
  }
  const at = [wh, wh + (cLen >> 2)], high = Math.ceil((at[1] + (pLen >> 2)) / WIDE), all = new Int16Array(WIDE * high * 4);
  all.set(top); all.set(cells.subarray(0, cLen), at[0] * 4); all.set(pieces.subarray(0, pLen), at[1] * 4);
  return { all, high, w, h, at, from: [x0, z0] }; }
// For the shader of the road. stripe: how much of a point of the picture is the dark band along the edge (x) and the white line in it (y); n: which way the road faces; px, py: from this point to the next in the picture, metres
// The tip of the pen is a circle of 6.8 points on a screen of 1080 rows. On the road that is an ellipse, long in the direction of sight; it is at least as wide as painted lines are and at most as long as PEN allows. Everything is measured in this ellipse: 1 is as far as the pen reaches from the edge. And what is narrower than a point of the picture covers just its share of it, so nothing breaks up into dots
export const STRIPE = `uniform highp isampler2D uEdgeAt; uniform vec4 uEdge; uniform ivec2 uEdgeOf; // where the squares begin (x, z), how many there are; where in the table the cells and the pieces begin
ivec4 edgeAt(int n) { return texelFetch(uEdgeAt, ivec2(n % ${WIDE}, n / ${WIDE}), 0); }
vec2 stripe(vec3 p, vec3 n, vec2 px, vec2 py) {
  vec2 q = (p.xz + (uEye.xz - uEdge.xy)) / ${SQUARE}.0; ivec2 c = ivec2(floor(q)), of = ivec2(uEdge.zw); if (any(lessThan(c, ivec2(0))) || any(greaterThanEqual(c, of))) return vec2(0.0); ivec4 e = edgeAt(c.y * of.x + c.x); int k = (p.y + uEye.y) * 10.0 < float(e.z) ? e.x : e.y; if (k == 0) return vec2(0.0);
  vec2 f = (q - vec2(c)) * ${FINE}.0; ivec2 i = min(ivec2(f), ${FINE - 1}); f = (f - vec2(i) - 0.5) * ${CELL_M.toFixed(1)}; e = edgeAt(uEdgeOf.x + (k - 1) * ${FINE * FINE} + i.y * ${FINE} + i.x); if (e.w == 0) return vec2(0.0);
  vec2 r = p.xz / max(length(p.xz), 1e-3), l = vec2(-r.y, r.x); float one = 6.8 * abs(dot(px, l)) * uSize.y / 1080.0; vec2 pen = clamp(vec2(one / max(dot(n, -normalize(p)), 1e-3), one), ${PEN[0]}, ${PEN[1]}); mat2 T = mat2(r.x / pen.x, l.x / pen.y, r.y / pen.x, l.y / pen.y); vec2 X = T * px, Y = T * py; // the ellipse; from metres to what is measured in it
  float far = pen.x * (1.0 + min(0.5 * (length(X) + length(Y)), 1.0)); int m = far < ${NEAR[0].toFixed(2)} ? e.z & 255 : far < ${NEAR[1].toFixed(2)} ? e.z >> 8 : e.w, at = uEdgeOf.y + e.x + (e.y << 15); vec3 road = vec3(vec2(1.0, 0.0), 1e9), off = road; // the nearest place of the edge, seen from here, and its distance (squared): of the pieces that have this point on their road side, and of the others
  for (int j = 0; j < m; j++) { ivec4 g = edgeAt(at + j); vec2 a = T * (vec2(g.xy) / ${UNIT}.0 - f), b = T * (vec2(g.zw) / ${UNIT}.0 - f), d = b - a; float dd = max(dot(d, d), 1e-12), t = -dot(a, d) / dd; if (t < 0.0 && (g.x & 1) != 0 || t > 1.0 && (g.z & 1) != 0) continue; vec2 o = a + d * clamp(t, 0.0, 1.0); float w = dot(o, o); vec3 to = vec3(w < 1e-6 ? vec2(-d.y, d.x) / sqrt(dd) : o / sqrt(w), w); if (o.x * d.y >= o.y * d.x) { if (w < road.z) road = to; } else if (w < off.z) off = to; }
  // (a wall may stand on the road: then there are two edges at the same place, back to back, and what counts is the one that faces this point, even if the other seems to be a little nearer)
  float s = sqrt(road.z), o = sqrt(off.z), tight = 1.0 / length(off.xy * pen); vec2 u = road.xy; if (s > o + 0.35 * tight) { s = -o; u = off.xy; } if (abs(s) > 2.1) return vec2(0.0); float h = clamp(0.5 * length(vec2(dot(u, X), dot(u, Y))), 1e-4, 1.0), out1 = -0.3 * tight;
  return clamp((min(vec2(1.0, 0.78), vec2(s + h)) - max(vec2(out1, 0.22), vec2(s - h))) / (2.0 * h), 0.0, 1.0); }
`;
export class Edge {
  constructor(s) { this.s = s; this.at = [0, 0, 0, 0]; this.of = [0, 0]; }
  track(R) { const { gl } = this.s, F = table(outline(R)); if (this.all) gl.deleteTexture(this.all); this.all = null; this.at = F ? [...F.from, F.w, F.h] : [0, 0, 0, 0]; this.of = F?.at ?? [0, 0]; if (!F) return; const t = this.all = this.s.make(gl.TEXTURE_2D, gl.RGBA16I, WIDE, F.high, { filter: gl.NEAREST }); gl.bindTexture(gl.TEXTURE_2D, t); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, WIDE, F.high, gl.RGBA_INTEGER, gl.SHORT, F.all); }
  bind(unit) { const { gl } = this.s; gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, this.all); gl.activeTexture(gl.TEXTURE0); }
}
