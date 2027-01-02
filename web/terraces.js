// The stands are sloping slabs on these tracks. Find their high edges and
// the fall towards the spectators' feet. One triangle has both high corners.
const FIRST = 2, SECOND = 3, ivory = [242, 241, 230], steel = [148, 156, 168], dark = [45, 53, 64], concrete = [162, 159, 152];
export function terrace(P, banks) {
  const [a, b, c] = P.sort((p, q) => q[1] - p[1]), h = b[1] - c[1], dx = b[0] - a[0], dz = b[2] - a[2], l = Math.hypot(dx, dz);
  if (h < 5 || l < 18 || a[1] - b[1] > 0.08) return;
  const d = ((c[0] - a[0]) * dz - (c[2] - a[2]) * dx) / l, depth = Math.abs(d);
  if (depth < 10 || depth > 21 || depth < h) return;
  banks.push({ a, dx, dz, l, h, depth, ox: -Math.sign(d) * dz / l, oz: Math.sign(d) * dx / l });
}
// A cantilever over the back rows, with a deep lattice beam, floodlights
// and two outriggers. The width is stretched to fit a bay.
function roof(f) {
  const w = 0.5, y = z => 4.4 + z * 0.13;
  for (const [e, colour] of [[0, dark], [0.16, ivory]]) f.quad([[-w, y(-1) + e, -1], [w, y(-1) + e, -1], [w, y(9) + e, 9], [-w, y(9) + e, 9]], colour);
  f.box(-w, w, y(9) - 0.46, y(9) + 0.18, 8.9, 9.1, ivory, FIRST);
  f.box(-w, w, y(9) + 0.18, y(9) + 0.28, 8.9, 9.1, ivory);
  for (const x of [-0.42, 0.42]) {
    f.box(x - 0.015, x + 0.015, -0.7, 4.5, 0, 0.31, steel);
    const beam = (z, v, t, u, r) => f.quad([[x, v - r, z], [x, v + r, z], [x, u + r, t], [x, u - r, t]], steel);
    beam(0, 2.1, 9, y(9) - 0.25, 0.11);
    for (let i = 0; i < 8; i++) beam(i, i % 2 ? y(i) : 2.1 + i * 0.36, i + 1, i % 2 ? 2.1 + (i + 1) * 0.36 : y(i + 1), 0.09);
  }
  for (const x of [-0.24, 0.24]) {
    f.box(x - 0.087, x + 0.087, 4.65, 5.2, 8.52, 8.95, dark);
    for (const s of [-0.04, 0.04]) f.box(x + s - 0.032, x + s + 0.032, 4.73, 5.09, 8.94, 8.99, ivory, 11);
  }
  f.box(-0.005, 0.005, 4.45, 8.6, 1, 1.09, ivory);
  for (let i = 0; i < 8; i++) {
    const p = (k, h) => [k * 0.032, h - k * 0.025, 1.05 + 0.19 * Math.sin(k * 1.3)];
    for (const [lo, hi, dye] of [[7, 7.48, SECOND], [7.48, 8.5, FIRST]]) f.quad([p(i, lo), p(i + 1, lo), p(i + 1, hi), p(i, hi)], ivory, dye);
  }
}
// Four rows, a flight of steps and a handrail. Sizes below are fractions
// of a bay so the treads meet the slope again at every riser.
function seats(f) {
  for (let i = 0; i < 4; i++) {
    const y = 1 - i / 4, z = i / 4;
    f.quad([[-0.5, y, z], [-0.5, y, z + 0.25], [0.5, y, z + 0.25], [0.5, y, z]], concrete);
    f.quad([[-0.39, y - 0.25, z + 0.25], [0.5, y - 0.25, z + 0.25], [0.5, y, z + 0.25], [-0.39, y, z + 0.25]], dark);
    f.quad([[-0.39, y, z + 0.15], [0.5, y, z + 0.15], [0.5, y + 0.21, z + 0.1], [-0.39, y + 0.21, z + 0.1]], ivory, FIRST);
    f.quad([[-0.39, y + 0.21, z + 0.1], [0.5, y + 0.21, z + 0.1], [0.5, y + 0.21, z], [-0.39, y + 0.21, z]], ivory, FIRST);
    f.quad([[-0.5, y - 0.25, z + 0.25], [-0.39, y - 0.25, z + 0.25], [-0.39, y, z + 0.25], [-0.5, y, z + 0.25]], ivory);
  }
  f.quad([[-0.4, 1.55, 0], [-0.4, 1.51, 0], [-0.4, 0.51, 1], [-0.4, 0.55, 1]], ivory);
  f.box(-0.403, -0.397, 0.5, 1.04, 0.49, 0.51, ivory);
}
export const STANDS = { roof, seats };
// Do not build over an existing canopy. Test the vertical through a place
// in the upper rows against the track, including roofs above the ground map.
export function stands(T, X, I, put, pairs) {
  const banks = T.banks; if (!banks?.length) return;
  const nb = banks.length, qx = new Float64Array(nb), qy = new Float64Array(nb), qz = new Float64Array(nb), cov = new Uint8Array(nb);
  let minX = 1e9, maxX = -1e9, minZ = 1e9, maxZ = -1e9, minY = 1e9, maxY = -1e9;
  for (let b = 0; b < nb; b++) {
    const { a, dx, dz, ox, oz } = banks[b], x = a[0] + dx / 2 - ox * 3, y = a[1], z = a[2] + dz / 2 - oz * 3;
    qx[b] = x; qy[b] = y; qz[b] = z;
    if (x < minX) minX = x; if (x > maxX) maxX = x; if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
    if (y + 1 < minY) minY = y + 1; if (y + 18 > maxY) maxY = y + 18;
  }
  const ball = T.ball, E = T.E, hit = new Int32Array(nb);
  for (let k = 0, el = E.length; k < el; k++) {
    const q = k << 2, bx = ball[q], by = ball[q + 1], bz = ball[q + 2], br = ball[q + 3] + 0.01;
    if (bx + br < minX || bx - br > maxX || bz + br < minZ || bz - br > maxZ || by + br < minY || by - br > maxY) continue;
    let hn = 0; const br2 = br * br;
    for (let b = 0; b < nb; b++) {
      if (cov[b]) continue;
      const dx = bx - qx[b], dz = bz - qz[b];
      if (dx * dx + dz * dz <= br2 && by + br >= qy[b] + 1 && by - br <= qy[b] + 18) hit[hn++] = b;
    }
    if (!hn) continue;
    const e = E[k];
    for (let i = e.first, end = e.first + e.count; i < end; i += 3) {
      const a = I[i] * 8, ay = X[a + 1];
      if (ay < minY || ay > maxY) continue;
      const ax = X[a], az = X[a + 2], b2 = I[i + 1] * 8, c2 = I[i + 2] * 8;
      const u = X[b2] - ax, v = X[b2 + 2] - az, w = X[c2] - ax, t = X[c2 + 2] - az, d = u * t - w * v;
      if (Math.abs(d) < 0.5) continue;
      const minBC = X[b2 + 1] < X[c2 + 1] ? X[b2 + 1] : X[c2 + 1];
      for (let hi = 0; hi < hn; hi++) {
        const bi = hit[hi]; if (cov[bi]) continue;
        const y = qy[bi]; if (ay < y + 1 || ay > y + 18 || minBC <= y) continue;
        const p = ((qx[bi] - ax) * t - (qz[bi] - az) * w) / d, r = ((qz[bi] - az) * u - (qx[bi] - ax) * v) / d;
        if (p >= 0 && r >= 0 && p + r <= 1) cov[bi] = 1;
      }
    }
  }
  for (let b = 0; b < nb; b++) {
    const { a, dx, dz, l, h, depth, ox, oz } = banks[b], open = !cov[b], n = Math.round(l / 10), m = Math.max(Math.ceil(h / 2.5), Math.round(depth / 3.6));
    for (let j = 0; j < n; j++) {
      const x = a[0] + dx * (j + 0.5) / n, z = a[2] + dz * (j + 0.5) / n, width = l / n;
      if (open) put('roof', x, a[1], z, ox, oz, { stretch: [width, 1, 1], pair: pairs[j % 2 ? 1 : 0], far: 1000 });
      for (let i = 0; i < m; i++) put('seats', x - ox * depth * i / m, a[1] - h * (i + 1) / m, z - oz * depth * i / m, ox, oz, { stretch: [width, h / m, depth / m], pair: pairs[(i + j) % 4 === 0 ? 2 : j % 2], far: 1000 });
    }
  }
  T.banks = null;
}
