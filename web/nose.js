// The lowest part of the nose at each station carries a carbon splitter.
const RIM = [[-0.06, 0.004], [0.066, 0], [0.071, -0.012], [0.066, -0.024], [-0.06, -0.018]];
const RIM_COL = [0xff20242b, 0xff4f5662, 0xff161a1d, 0xff0f1217, 0xff13191b];
export function splitter(T, V, I, hit) {
  // Pre-filter nose edges once instead of scanning the entire body 23 times.
  const ex0 = [], ey0 = [], ez0 = [], ex1 = [], ey1 = [], ez1 = [];
  for (let i = 0, len = T.length; i < len; i += 9) {
    const a0 = T[i], b0 = T[i + 3], c0 = T[i + 6];
    if (a0 >= 1.25 && b0 >= 1.25 && T[i + 2] !== T[i + 5]) { ex0.push(a0); ey0.push(T[i + 1]); ez0.push(T[i + 2]); ex1.push(b0); ey1.push(T[i + 4]); ez1.push(T[i + 5]); }
    if (b0 >= 1.25 && c0 >= 1.25 && T[i + 5] !== T[i + 8]) { ex0.push(b0); ey0.push(T[i + 4]); ez0.push(T[i + 5]); ex1.push(c0); ey1.push(T[i + 7]); ez1.push(T[i + 8]); }
    if (c0 >= 1.25 && a0 >= 1.25 && T[i + 8] !== T[i + 2]) { ex0.push(c0); ey0.push(T[i + 7]); ez0.push(T[i + 8]); ex1.push(a0); ey1.push(T[i + 1]); ez1.push(T[i + 2]); }
  }
  const en = ex0.length, row = [];
  for (let j = -11; j <= 11; j++) {
    const z = j * 0.077; let x = 1.32, y = 0;
    for (let i = 0; i < en; i++) {
      const z0 = ez0[i], z1 = ez1[i];
      if ((z0 > z && z1 > z) || (z0 < z && z1 < z)) continue;
      const t = (z - z0) / (z1 - z0); if (t < 0 || t > 1) continue;
      const a = ex0[i] + t * (ex1[i] - ex0[i]), b = ey0[i] + t * (ey1[i] - ey0[i]);
      if (b >= 0.025 && b < 0.17 && a > x) { x = a; y = b; }
    }
    if (!y) continue;
    row.push([x, y, z]);
  }
  if (row.length < 16 || row.some(([x, y, z], i) => i && (Math.abs(x - row[i - 1][0]) > 0.19 || Math.abs(y - row[i - 1][1]) > 0.068 || z - row[i - 1][2] > 0.08))) return;
  let prev = -1;
  for (let ri = 0; ri < row.length; ri++) {
    const [x, y, z] = row[ri], base = V.length / 9;
    for (let i = 0; i < 5; i++) {
      const col = RIM_COL[i], [u0, v0] = RIM[i], [u1, v1] = RIM[(i + 1) % 5];
      V.push(x + u0, y + v0, z, 0, 0, 0, -32 + u0, v0, col, x + u1, y + v1, z, 0, 0, 0, -32 + u1, v1, col);
    }
    if (prev >= 0) for (let i = 0; i < 5; i++) { const a = base + i * 2, b = a + 1, c = prev + i * 2, d = c + 1; I.push(a, b, c, c, b, d); }
    prev = base;
    if (Math.abs(Math.abs(z) - 0.462) > 0.005) continue;
    const high = y + 0.149, mount = hit([0, high, z], 0, -1, 0.24); if (mount === null || Math.abs(mount - x) > 0.17) continue;
    for (let j = 0; j < 7; j++) for (let k = j; k <= j + 1; k++) {
      const a = k * Math.PI * 2 / 7, ca = Math.cos(a), sa = Math.sin(a), u = 0.006 * ca, s = z + 0.006 * sa, idx = V.length / 9;
      V.push(x + 0.05 + u, y, s, ca, 0, sa, -23, 0, 0xffbbbcc0, mount - 0.012 + u, high, s, ca, 0, sa, -23, 0, 0xffbbbcc0);
      if (k > j) I.push(idx - 2, idx - 1, idx, idx, idx - 1, idx + 1);
    }
  }
}
