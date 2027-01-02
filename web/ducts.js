// Find pairs of black triangles closing a duct. Only cut a complete, nearly rectangular
// patch. Work on the race stream, where a black unpainted face has unused texture coordinates.
const pkey = (x, y, z) => (Math.round(x * 1000) + 8192) + (Math.round(y * 1000) + 8192) * 16384 + (Math.round(z * 1000) + 8192) * 268435456;
export function ducts(parts) {
  const V = [], I = [], used = [], slots = new Map();
  for (let pi = 0; pi < parts.length; pi++) {
    const { v, t, plain } = parts[pi];
    if (t || !plain) continue;
    for (let i = 0, len = v.length; i < len; i += 33) {
      if (v[i + 6] || v[i + 7] || v[i + 17] || v[i + 18] || v[i + 28] || v[i + 29]) continue;
      const x0 = v[i], y0 = v[i + 1], z0 = v[i + 2], x1 = v[i + 11], y1 = v[i + 12], z1 = v[i + 13], x2 = v[i + 22], y2 = v[i + 23], z2 = v[i + 24];
      const direction = x0 > 0 ? -1 : 1;
      if (direction * x0 > -1.4 || y0 > 0.58 || y0 < 0.035 || direction * x1 > -1.4 || y1 > 0.58 || y1 < 0.035 || direction * x2 > -1.4 || y2 > 0.58 || y2 < 0.035) continue;
      if (Math.abs((y1 - y0) * (z2 - z0) - (y2 - y0) * (z1 - z0)) < 0.013) continue;
      const pts = [[x0, y0, z0], [x1, y1, z1], [x2, y2, z2]];
      const keys = [pkey(x0, y0, z0), pkey(x1, y1, z1), pkey(x2, y2, z2)];
      const tri = { pts, keys, v, i, done: false };
      for (let j = 0; j < 3; j++) {
        const ka = keys[j], kb = keys[(j + 1) % 3], k = ka < kb ? ka + '|' + kb : kb + '|' + ka, other = slots.get(k);
        if (!other) { slots.set(k, tri); continue; }
        if (tri.done || other.done) continue;
        const uniq = [], uk = [];
        for (const src of [tri, other]) for (let q = 0; q < 3; q++) {
          const kk = src.keys[q];
          let idx = -1;
          for (let u = 0; u < uk.length; u++) if (uk[u] === kk) { idx = u; break; }
          if (idx < 0) { uk.push(kk); uniq.push(src.pts[q]); } else uniq[idx] = src.pts[q];
        }
        if (uniq.length !== 4) continue;
        uniq.sort((a, b) => a[1] - b[1]);
        const A = uniq[0][2] <= uniq[1][2] ? uniq[0] : uniq[1], B = uniq[0][2] <= uniq[1][2] ? uniq[1] : uniq[0];
        const C = uniq[2][2] <= uniq[3][2] ? uniq[2] : uniq[3], D = uniq[2][2] <= uniq[3][2] ? uniq[3] : uniq[2];
        const h = C[1] - A[1], w = B[2] - A[2];
        if (w < 0.17 || h < 0.076 || h > 0.34 || w > 1.35 || Math.abs(A[1] - B[1]) + Math.abs(C[1] - D[1]) > h * 0.26 ||
          Math.abs(A[2] - C[2]) + Math.abs(B[2] - D[2]) > w * 0.24 || Math.abs(A[0] - B[0]) + Math.abs(C[0] - D[0]) > w * 0.35 ||
          Math.abs(C[0] - A[0]) + Math.abs(D[0] - B[0]) > h * 1.25) continue;
        const z = (A[2] + B[2]) / 2, y = (A[1] + C[1]) / 2;
        let overlap = false;
        for (let u = 0; u < used.length; u += 3) if (used[u + 2] === direction && Math.abs(used[u] - z) < w * 0.55 && Math.abs(used[u + 1] - y) < h * 0.6) { overlap = true; break; }
        if (overlap) continue;
        used.push(z, y, direction);
        // Move the back wall forward into the car. The same amount comes off the
        // walls and braces in the vertex shader with distance, closing the hole again.
        const depth = direction * Math.min(h * 0.72, 0.14);
        tri.done = other.done = true;
        for (let k = tri.i; k < tri.i + 33; k += 11) { tri.v[k + 6] = -36; tri.v[k + 7] = depth; }
        for (let k = other.i; k < other.i + 33; k += 11) { other.v[k + 6] = -36; other.v[k + 7] = depth; }
        const ax = A[0], ay = A[1], az = A[2], bx = B[0], by = B[1], bz = B[2], cx = C[0], cy = C[1], cz = C[2], dx = D[0], dy = D[1], dz = D[2];
        const pushPt = (u, v, d, col) => {
          const u0 = 1 - u, v0 = 1 - v;
          const px = (ax * u0 + bx * u) * v0 + (cx * u0 + dx * u) * v;
          const py = (ay * u0 + by * u) * v0 + (cy * u0 + dy * u) * v;
          const pz = (az * u0 + bz * u) * v0 + (cz * u0 + dz * u) * v;
          V.push(px + d, py, pz, 0, 0, 0, -35, d, col);
        };
        const quad = (u0, v0, d0, u1, v1, d1, u2, v2, d2, u3, v3, d3, col) => {
          const n = V.length / 9;
          pushPt(u0, v0, d0, col); pushPt(u1, v1, d1, col); pushPt(u2, v2, d2, col); pushPt(u3, v3, d3, col);
          I.push(n, n + 1, n + 2, n + 2, n + 1, n + 3);
        };
        const rect = (u, v, s, t, d, col) => quad(u, v, d, s, v, d, u, t, d, s, t, d, col);
        for (const side of [0, 1]) {
          quad(side, 0, 0, side, 1, 0, side, 0, depth, side, 1, depth, 0xff23262b);
          quad(0, side, 0, 1, side, 0, 0, side, depth, 1, side, depth, side ? 0xff17191b : 0xff37393e);
        }
        // Cooler fins behind two tanks, with a round brace across the opening.
        const rows = Math.round(h / 0.027);
        for (let k = 1; k < rows; k++) rect(0, (k - 0.32) / rows, 1, k / rows, depth * 0.87, 0xff666a6e);
        for (const u of [0, 1 - 0.025 / w]) {
          rect(u, 0, u + 0.025 / w, 1, depth * 0.56, 0xff68696a);
          rect(u, 0, u + 0.006 / w, 1, depth * 0.55, 0xffa2a5a8);
        }
        if (direction < 0) {
          const bars = Math.ceil(w / 0.026);
          for (let k = 1; k < bars; k++) rect((k - 0.14) / bars, 0, k / bars, 1, depth * 0.64, 0xff676b6f);
          continue;
        }
        if (Math.abs(z) > 0.42 && w > 0.21 && h > 0.15) {
          // Ribbed cooling hose from the inner wall to the back of the box.
          for (let k = 0; k < 14; k++) {
            const col = k === 2 || k === 11 ? 0xffc7c6bb : k % 2 ? 0xff8b351f : 0xffd9642a;
            const t0 = k / 14, r0 = k % 2 ? 0.034 : 0.038, ang0 = t0 * Math.PI / 2, sa0 = Math.sin(ang0), ca0 = Math.cos(ang0);
            const t1 = (k + 1) / 14, r1 = (k + 1) % 2 ? 0.034 : 0.038, ang1 = t1 * Math.PI / 2, sa1 = Math.sin(ang1), ca1 = Math.cos(ang1);
            for (let j = 0; j < 10; j++) {
              const a = j * Math.PI / 5, b = a + Math.PI / 5, sina = Math.sin(a), cosa = Math.cos(a), sinb = Math.sin(b), cosb = Math.cos(b);
              const q0a = 0.095 + r0 * sina, q0b = 0.095 + r0 * sinb, q1a = 0.095 + r1 * sina, q1b = 0.095 + r1 * sinb;
              const s0a = q0a * sa0, s0b = q0b * sa0, s1a = q1a * sa1, s1b = q1b * sa1;
              quad(z > 0 ? s0a / w : 1 - s0a / w, 0.32 + r0 * cosa / h, depth - q0a * ca0,
                   z > 0 ? s0b / w : 1 - s0b / w, 0.32 + r0 * cosb / h, depth - q0b * ca0,
                   z > 0 ? s1a / w : 1 - s1a / w, 0.32 + r1 * cosa / h, depth - q1a * ca1,
                   z > 0 ? s1b / w : 1 - s1b / w, 0.32 + r1 * cosb / h, depth - q1b * ca1, col);
            }
          }
        }
        const n = Math.max(1, Math.round(w / 0.32));
        for (let k = 0; k < n; k++) {
          const uA = k / n, uB = (k + 1) / n, vA0 = z < 0 ? 1 : 0, vB0 = z < 0 ? 0 : 1;
          for (let j = 0; j < 8; j++) {
            const a = j * Math.PI / 4, b = a + Math.PI / 4;
            const ca = 0.012 * Math.cos(a) / h, sa = depth * 0.15 + 0.010 * Math.sin(a);
            const cb = 0.012 * Math.cos(b) / h, sb = depth * 0.15 + 0.010 * Math.sin(b);
            quad(uA, vA0 + ca, sa, uB, vB0 + ca, sa, uA, vA0 + cb, sb, uB, vB0 + cb, sb, 0xffa79e89);
          }
        }
      }
    }
  }
  return { V, I };
}

// A rising undertray. Feel for the floor on both sides of the gearbox. Start inside
// it, finish just aft of the body. A tall wing over an empty space is not a floor.
export function diffuser(hit, V, I) {
  let x, y;
  for (let i = 0; i < 21; i++) {
    const p = -2.42 + i * 0.045, a = hit([p, 0, 0.36], 1, 1, 0.38);
    if (a === null || a < 0.085 || a > (p > -1.70 ? 0.26 : 0.34)) continue;
    const b = hit([p, 0, -0.36], 1, 1, 0.38);
    if (b === null || Math.abs(a - b) > 0.066) continue;
    x = p; y = Math.min(a, b); break;
  }
  if (x === undefined) return;
  const h = Math.max(0.105, Math.min(0.155, y - 0.022)), w = 0.53;
  // Fold the whole tray into the floor as it recedes. Offset in the unused UVs.
  const quad = (a0, b0, c0, a1, b1, c1, a2, b2, c2, a3, b3, c3, col) => {
    const i = V.length / 9;
    V.push(x + a0, b0, c0, 0, 0, 0, -40 + a0, b0 - y - 0.018, col,
           x + a1, b1, c1, 0, 0, 0, -40 + a1, b1 - y - 0.018, col,
           x + a2, b2, c2, 0, 0, 0, -40 + a2, b2 - y - 0.018, col,
           x + a3, b3, c3, 0, 0, 0, -40 + a3, b3 - y - 0.018, col);
    I.push(i, i + 1, i + 2, i + 2, i + 1, i + 3);
  };
  const edge = -0.070, black = 0xff191d23, carbon = 0xff333b45, rim = 0xff56595b;
  const rail = (a, b, c, d, col) => quad(a, b, -w, a, b, w, c, d, -w, c, d, w, col);
  rail(0.39, 0.068, 0.12, h * 0.72, black); rail(0.12, h * 0.72, edge, h, carbon);
  rail(edge, h, edge, h - 0.012, rim); rail(edge, h - 0.012, edge + 0.044, h - 0.021, black);
  // The broad cheeks attach at the two floor samples, not at guessed outer corners.
  for (const z of [-0.36, 0.36]) {
    for (const s of [z - 0.034, z + 0.034]) quad(-0.018, h * 0.79, s, 0, y + 0.002, s, 0.175, h * 0.63, s, 0.175, y - 0.03, s, black);
    quad(-0.018, h * 0.79, z - 0.034, 0, y + 0.002, z - 0.034, -0.018, h * 0.79, z + 0.034, 0, y + 0.002, z + 0.034, carbon);
  }
  for (const z of [-w, -0.345, -0.155, 0.155, 0.345, w]) {
    const a = z - 0.006, b = z + 0.006, low = 0.045 + 0.029 * Math.abs(z), aft = edge + 0.024 + 0.047 * Math.abs(z);
    for (const s of [a, b]) {
      quad(0.39, 0.068, s, 0.34, low, s, 0.12, h * 0.72, s, 0.12, low, s, black);
      quad(0.12, h * 0.72, s, 0.12, low, s, edge, h, s, aft, low, s, carbon);
      quad(0.13, h * 0.7, s, 0.13, y - 0.033, s, -0.014, h * 0.84, s, 0, y - 0.012, s, black);
    }
    quad(edge, h, a, edge, h, b, aft, low, a, aft, low, b, rim);
    quad(aft, low, a, aft, low, b, 0.34, low, a, 0.34, low, b, black);
  }
}
