// A folded Gurney flap along the trailing edge. Find that edge in sections of the actual wing:
// it can be swept, bent up at the ends, or divided down the middle. Don't bridge a gap.
const PROFILE = [[0.018, -0.009], [0.018, 0.002], [0.003, 0.003], [0.002, 0.010], [-0.003, 0.010], [-0.004, -0.009]];
const COLOURS = [0xff22252a, 0xff36393c, 0xff17191c, 0xff81858a, 0xff25272b, 0xff141516];
const PNORM = PROFILE.map(([dx, dy], k) => { const [u, v] = PROFILE[(k + 1) % 6], nx = v - dy, ny = dx - u, l = Math.hypot(nx, ny); return [nx / l, ny / l, 0]; });
const ENDPLATE = [[0, 0.019], [0.015, 0.043], [0.055, 0.059], [0.14, 0.066], [0.5, 0.061], [0.76, 0.049], [0.91, 0.033], [0.99, 0.013], [1, 0.003]];
export function wing(T, corner, I) {
  const ei = [], ej = [];
  for (let i = 0, len = T.length; i < len; i += 9) {
    const x0 = T[i], y0 = T[i + 1], z0 = T[i + 2], x1 = T[i + 3], y1 = T[i + 4], z1 = T[i + 5], x2 = T[i + 6], y2 = T[i + 7], z2 = T[i + 8];
    if (x0 < -1.42 && x1 < -1.42 && y0 > 0.66 && y1 > 0.66 && Math.abs(z0 - z1) > 0.065) { ei.push(i); ej.push(i + 3); }
    if (x1 < -1.42 && x2 < -1.42 && y1 > 0.66 && y2 > 0.66 && Math.abs(z1 - z2) > 0.065) { ei.push(i + 3); ej.push(i + 6); }
    if (x2 < -1.42 && x0 < -1.42 && y2 > 0.66 && y0 > 0.66 && Math.abs(z2 - z0) > 0.065) { ei.push(i + 6); ej.push(i); }
  }
  const en = ei.length;
  function section(z) {
    let best = 0, bx = 0, by = 0, found = false;
    for (let k = 0; k < en; k++) {
      const i = ei[k], j = ej[k], zi = T[i + 2], zj = T[j + 2];
      if ((zi > z && zj > z) || (zi < z && zj < z)) continue;
      const t = (z - zi) / (zj - zi); if (t < 0 || t > 1) continue;
      const x = T[i] + t * (T[j] - T[i]), y = T[i + 1] + t * (T[j + 1] - T[i + 1]), score = y - x * 0.52;
      if (score > best) { best = score; bx = x; by = y; found = true; }
    }
    return found ? [bx, by, z] : undefined;
  }
  const middle = section(0); if (!middle || middle[1] < 0.73) return;
  const row = [middle];
  for (const side of [-1, 1]) {
    let last = middle;
    for (let i = 1; i <= 26; i++) {
      const p = section(i * side * 0.04);
      if (!p || Math.abs(p[0] - last[0]) > 0.035 || Math.abs(p[1] - last[1]) > 0.022) break;
      if (side < 0) row.unshift(p); else row.push(p); last = p;
    }
  }
  if (row[0][2] > -0.56 || row.at(-1)[2] < 0.56) return;
  let last = null;
  for (let i = 0; i < row.length; i++) {
    const [x, y, z] = row[i], a = row[i - 1], b = row[i + 1];
    if (a && b && Math.abs(a[0] + b[0] - 2 * x) + Math.abs(a[1] + b[1] - 2 * y) < 0.0002) continue;
    const ring = new Int32Array(12);
    for (let k = 0; k < 6; k++) {
      const [dx, dy] = PROFILE[k], [u, v] = PROFILE[(k + 1) % 6], normal = PNORM[k], col = COLOURS[k];
      ring[k * 2] = corner([x + dx, y + dy, z], normal, col, dx, dy);
      ring[k * 2 + 1] = corner([x + u, y + v, z], normal, col, u, v);
    }
    if (last) for (let k = 0; k < 6; k++) { const c = ring[k * 2], d = ring[k * 2 + 1], pa = last[k * 2], pb = last[k * 2 + 1]; I.push(pa, pb, c, c, pb, d); }
    if (!last || i === row.length - 1) {
      const nz = last ? 1 : -1, cap = new Int32Array(6);
      for (let k = 0; k < 6; k++) { const [u, v] = PROFILE[k]; cap[k] = corner([x + u, y + v, z], [0, 0, nz], 0xff28292c, u, v); }
      I.push(cap[0], cap[1], cap[2], cap[0], cap[2], cap[5], cap[2], cap[3], cap[4], cap[2], cap[4], cap[5]);
    }
    last = ring;
  }
  // A return on the upper edge of each end plate. The chord is measured at
  // the ends of the flap, not on the centreline (some wings sweep forward).
  const zeroN = [0, 0, 0];
  for (const tip of [row[0], row.at(-1)]) {
    let [x, y, z] = tip;
    for (let step = 0.02; step > 0.0005; step *= 0.5) {
      const p = section(z + Math.sign(z) * step);
      if (p && Math.abs(p[0] - x) < step && Math.abs(p[1] - y) < step) [x, y, z] = p;
    }
    let front = 0, slope = 0;
    for (let k = 0; k < en; k++) {
      const i = ei[k], j = ej[k], zi = T[i + 2], zj = T[j + 2];
      if ((zi > z && zj > z) || (zi < z && zj < z)) continue;
      const t = (z - zi) / (zj - zi); if (t < 0 || t > 1) continue;
      const u = T[i] + t * (T[j] - T[i]) - x, v = T[i + 1] + t * (T[j + 1] - T[i + 1]) - y;
      if (u > front && u < 0.49 && Math.abs(v) < 0.115) { front = u; slope = v / u; }
    }
    if (front < 0.15) continue;
    const side = Math.sign(z), s = z - side * 0.003;
    const mark = (u, v, w) => [x + u * front, y + slope * u * front + v, s - side * w, v];
    const face = (a, b, c, d, col) => {
      const i = corner(a, zeroN, col, 0, a[3]), j = corner(b, zeroN, col, 0, b[3]), k = corner(c, zeroN, col, 0, c[3]), l = corner(d, zeroN, col, 0, d[3]);
      I.push(i, j, k, k, j, l);
    };
    let prev;
    for (let si = 0; si < ENDPLATE.length; si++) {
      const [u, h] = ENDPLATE[si], b = Math.min(0.017, h * 0.36);
      const ring = [mark(u, -0.012, 0), mark(u, h, 0), mark(u, h, 0.008), mark(u, h - 0.005, b), mark(u, h - 0.011, b), mark(u, h - 0.008, 0.008), mark(u, -0.012, 0.008)];
      if (prev) for (let j = 0; j < 7; j++) {
        const k = (j + 1) % 7;
        face(prev[j], prev[k], ring[j], ring[k], j === 1 || j === 2 ? 0xff70757a : j === 3 ? 0xff484f55 : 0xff1b1f26);
      }
      if (!prev || u === 1) face(ring[0], ring[1], ring[6], ring[2], 0xff27292b);
      prev = ring;
    }
    for (const u of [0.14, 0.45, 0.75]) for (const r of [0.014, 0.008]) {
      const col = r > 0.01 ? 0xff080809 : 0xffd0c8b9, w = r > 0.01 ? 0.009 : 0.011;
      const at = a => mark(u + r * Math.cos(a) / front, 0.021 + r * Math.sin(a), w);
      for (let i = 0; i < 3; i++) face(at(i * Math.PI / 4), at(-i * Math.PI / 4), at((i + 1) * Math.PI / 4), at(-(i + 1) * Math.PI / 4), col);
    }
  }
}
