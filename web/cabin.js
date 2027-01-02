// Glass is separate in the race stream. Measure it before the rounder interpolates
// the corners. Negative texture coordinates mark untextured fittings for place().
const pkey = (x, y, z) => (Math.round(x * 1000) + 8192) + (Math.round(y * 1000) + 8192) * 16384 + (Math.round(z * 1000) + 8192) * 268435456;
export function cabin(parts, V, I) {
  const black = 0xff14181d, silver = 0xff9da4a7, red = 0xffdf4022;
  let px0 = 0, py0 = 0, pz0 = 0, hasPivot = false;
  function vertex(px, py, pz, nx, ny, nz, col) {
    const u = hasPivot && px > px0 - 0.10 ? -24 + py - py0 : -23;
    const v = hasPivot && px > px0 - 0.10 ? pz - pz0 : 0;
    const idx = V.length / 9;
    V.push(px, py, pz, nx, ny, nz, u, v, col);
    return idx;
  }
  function rod(ax, ay, az, bx, by, bz, r, col, m = 6) {
    const dx = bx - ax, dy = by - ay, dz = bz - az, l = Math.hypot(dx, dy, dz);
    if (l < 0.0001) return;
    const x = dx / l, y = dy / l, z = dz / l;
    let ex, ey, ez;
    if (Math.abs(y) > 0.9) { ex = y; ey = -x; ez = 0; } else { ex = z; ey = 0; ez = -x; }
    const el = Math.hypot(ex, ey, ez), ux = ex / el, uy = ey / el, uz = ez / el;
    const vx = y * uz - z * uy, vy = z * ux - x * uz, vz = x * uy - y * ux;
    const a0 = V.length / 9;
    for (let j = 0; j <= m; j++) {
      const t = j * 2 * Math.PI / m, ct = Math.cos(t), st = Math.sin(t), nx = ux * ct + vx * st, ny = uy * ct + vy * st, nz = uz * ct + vz * st;
      vertex(ax + r * nx, ay + r * ny, az + r * nz, nx, ny, nz, col);
    }
    const b0 = V.length / 9;
    for (let j = 0; j <= m; j++) {
      const t = j * 2 * Math.PI / m, ct = Math.cos(t), st = Math.sin(t), nx = ux * ct + vx * st, ny = uy * ct + vy * st, nz = uz * ct + vz * st;
      vertex(bx + r * nx, by + r * ny, bz + r * nz, nx, ny, nz, col);
    }
    for (let k = 1; k <= m; k++) I.push(a0 + k - 1, b0 + k - 1, a0 + k, a0 + k, b0 + k - 1, b0 + k);
  }
  function oval(cx, cy, cz, rx, ry, rz, col, m = 10, h = 6) {
    let old0 = -1;
    const m1 = m + 1;
    for (let j = 0; j <= h; j++) {
      const t = Math.PI * j / h, st = Math.sin(t), ct = Math.cos(t), row0 = V.length / 9;
      for (let k = 0; k <= m; k++) {
        const a = k * 2 * Math.PI / m, nx = Math.cos(a) * st, ny = ct, nz = Math.sin(a) * st;
        vertex(cx + rx * nx, cy + ry * ny, cz + rz * nz, nx, ny, nz, col);
      }
      if (old0 >= 0) for (let k = 1; k < m1; k++) I.push(old0 + k - 1, row0 + k - 1, old0 + k, old0 + k, row0 + k - 1, row0 + k);
      old0 = row0;
    }
  }
  let glass;
  for (let pi = 0; pi < parts.length; pi++) {
    const { v, n, t, tcw } = parts[pi];
    if (t !== 2 || tcw === undefined || n < 48) continue;
    let lo0 = Infinity, hi0 = -Infinity, lo1 = Infinity, hi1 = -Infinity, lo2 = Infinity, hi2 = -Infinity;
    for (let i = 0, o = 0; i < n; i++, o += 11) {
      const x = v[o], y = v[o + 1], z = v[o + 2];
      if (x < lo0) lo0 = x; if (x > hi0) hi0 = x;
      if (y < lo1) lo1 = y; if (y > hi1) hi1 = y;
      if (z < lo2) lo2 = z; if (z > hi2) hi2 = z;
    }
    const front = hi0, top = hi1, bottom = lo1, w = (hi2 - lo2) / 2;
    if (top < 0.82 || bottom < 0.48 || w < 0.37 || front > 1.75) continue;
    // Border and cage follow the edges that do not have another pane next to them.
    const edges = new Map();
    for (let i = 0; i < n; i += 3) {
      const o0 = i * 11, o1 = o0 + 11, o2 = o0 + 22;
      const k0 = pkey(v[o0], v[o0 + 1], v[o0 + 2]), k1 = pkey(v[o1], v[o1 + 1], v[o1 + 2]), k2 = pkey(v[o2], v[o2 + 1], v[o2 + 2]);
      const e0 = k0 < k1 ? k0 + '|' + k1 : k1 + '|' + k0;
      if (edges.has(e0)) edges.delete(e0); else edges.set(e0, [o0, o1]);
      const e1 = k1 < k2 ? k1 + '|' + k2 : k2 + '|' + k1;
      if (edges.has(e1)) edges.delete(e1); else edges.set(e1, [o1, o2]);
      const e2 = k2 < k0 ? k2 + '|' + k0 : k0 + '|' + k2;
      if (edges.has(e2)) edges.delete(e2); else edges.set(e2, [o2, o0]);
      v[o0 + 6] = -12; v[o0 + 7] = 0; v[o1 + 6] = -12; v[o1 + 7] = 0; v[o2 + 6] = -12; v[o2 + 7] = 0;
    }
    const x = (lo0 + front) / 2;
    for (const [oa, ob] of edges.values()) {
      const ax = v[oa], ay = v[oa + 1], az = v[oa + 2], bx = v[ob], by = v[ob + 1], bz = v[ob + 2];
      rod(ax, ay, az, bx, by, bz, 0.014, black, 4);
      if (Math.abs(az) > w * 0.58 && Math.abs(bz) > w * 0.58 && Math.max(ay, by) > bottom + 0.065) {
        rod(ax + (x - ax) * 0.05, ay - 0.027, az * 0.88, bx + (x - bx) * 0.05, by - 0.027, bz * 0.88, 0.023, silver, 5);
      }
    }
    // A blade resting on the measured windscreen. Only span a continuous run.
    let last = null;
    for (let j = 0; j <= 12; j++) {
      const q = w * (j / 10 - 0.64), h = bottom + 0.051 + j * 0.004; let px = -Infinity;
      for (let i = 0, o0 = 0; i < n; i += 3, o0 += 33) {
        const o1 = o0 + 11, o2 = o0 + 22, ay = v[o0 + 1], az = v[o0 + 2];
        const u = v[o1 + 1] - ay, s = v[o1 + 2] - az, r = v[o2 + 1] - ay, t = v[o2 + 2] - az, det = u * t - s * r;
        if (Math.abs(det) < 1e-7) continue;
        const k = ((h - ay) * t - (q - az) * r) / det, l = ((q - az) * u - (h - ay) * s) / det;
        if (k >= 0 && l >= 0 && k + l <= 1) {
          const ax = v[o0], val = ax + k * (v[o1] - ax) + l * (v[o2] - ax);
          if (val > px) px = val;
        }
      }
      const p = px > front - 0.55 ? [px + 0.008, h + 0.006, q] : null;
      if (last && p && Math.abs(last[0] - px) < 0.15) rod(last[0], last[1], last[2], p[0], p[1], p[2], 0.012, black, 5);
      last = p;
    }
    glass = { front, bottom, w }; break;
  }
  if (parts[0].head) {
    const [x, y, z] = parts[0].head.at;
    oval(x - 0.15, y - 0.14, z, 0.069, 0.285, 0.19, black);
    oval(x, y - 0.235, z, 0.13, 0.19, 0.196, 0xff2b3749);
    oval(x, y, z, 0.158, 0.15, 0.145, 0xfff8db71, 14, 10);
    oval(x + 0.053, y + 0.003, z, 0.118, 0.064, 0.144, 0xff101927, 14);
    px0 = x + 0.26; py0 = y - 0.19; pz0 = z; hasPivot = true;
    for (const side of [-1, 1]) {
      rod(x - 0.07, y - 0.091, z + side * 0.121, x + 0.133, y - 0.26, z + side * 0.07, 0.026, red);
      rod(x, y - 0.19, z + side * 0.154, x + 0.235, y - 0.21, z + side * 0.124, 0.047, 0xff30384a);
    }
    hasPivot = false;
    if (glass) {
      const { front, bottom, w } = glass;
      rod(front - 0.14, bottom - 0.071, -w * 0.78, front - 0.14, bottom - 0.071, w * 0.78, 0.073, black, 8);
    } else {
      // Join the low screen to the existing transparent draw, in front of the wheel.
      const pane = parts.find(p => p.t === 2 && p.tcw !== undefined);
      if (pane) {
        const strip = [];
        let la0, la1, la2, lb0, lb1, lb2, hasLast = false;
        for (let i = -6; i <= 6; i++) {
          const u = i / 6, dx = 0.52 - 0.23 * u * u;
          const ax = x + dx, ay = y - 0.26, az = z + u * 0.29;
          const bx = x + (dx - 0.084), by = y + (-0.043 - 0.08 * u * u), bz = z + u * 0.29;
          if (hasLast) {
            strip.push(la0, la1, la2, 0.79, 0.41, (la2 - z) * 2, -12, 0, 0xff759aaa, 0, 0,
                       lb0, lb1, lb2, 0.79, 0.41, (lb2 - z) * 2, -12, 0, 0xff759aaa, 0, 0,
                       ax, ay, az, 0.79, 0.41, (az - z) * 2, -12, 0, 0xff759aaa, 0, 0,
                       ax, ay, az, 0.79, 0.41, (az - z) * 2, -12, 0, 0xff759aaa, 0, 0,
                       lb0, lb1, lb2, 0.79, 0.41, (lb2 - z) * 2, -12, 0, 0xff759aaa, 0, 0,
                       bx, by, bz, 0.79, 0.41, (bz - z) * 2, -12, 0, 0xff759aaa, 0, 0);
            rod(lb0, lb1, lb2, bx, by, bz, 0.006, black, 4);
          }
          la0 = ax; la1 = ay; la2 = az; lb0 = bx; lb1 = by; lb2 = bz; hasLast = true;
        }
        const v = new Float64Array(pane.v.length + strip.length);
        v.set(pane.v); v.set(strip, pane.v.length); pane.v = v; pane.n = v.length / 11;
      }
      const hoop = [[-0.18, -0.17], [-0.18, 0.09], [-0.15, 0.17], [-0.09, 0.20], [0.09, 0.20], [0.15, 0.17], [0.18, 0.09], [0.18, -0.17]];
      for (let i = 1; i < hoop.length; i++) rod(x - 0.204, y + hoop[i - 1][1], z + hoop[i - 1][0], x - 0.204, y + hoop[i][1], z + hoop[i][0], 0.021, black);
    }
    px0 = x + 0.26; py0 = y - 0.19; pz0 = z; hasPivot = true;
    for (let j = 0; j < 16; j++) {
      const a0 = j * Math.PI / 8, a1 = (j + 1) * Math.PI / 8;
      rod(px0, py0 + 0.135 * Math.cos(a0), pz0 + 0.135 * Math.sin(a0), px0, py0 + 0.135 * Math.cos(a1), pz0 + 0.135 * Math.sin(a1), 0.016, black, 5);
    }
    for (const a of [0.5, 1, 1.5]) rod(px0, py0, pz0, px0, py0 + 0.135 * Math.cos(a * Math.PI), pz0 + 0.135 * Math.sin(a * Math.PI), 0.015, silver, 4);
    for (const s of [-1, 1]) oval(px0, py0 + 0.135 * Math.cos(s * Math.PI / 2), pz0 + 0.135 * Math.sin(s * Math.PI / 2), 0.047, 0.051, 0.041, 0xffe1dbcb, 7, 4);
    hasPivot = false;
  }
}
