// Use the same anchors as the scenery. At night the ground and cars see
// their pools of light in the existing lamp volume, even off camera.
const bulb = 11, steel = [116, 123, 128], white = [255, 249, 226];
export const fittings = {
  flood: f => {
    f.tube([0, 4.85, 0], [0, 9.2, 0], 0.055, steel, 1);
    f.box(-1.1, 1.1, 8.9, 9, -0.08, 0.08, steel);
    for (const x of [-0.81, -0.27, 0.27, 0.81]) {
      f.box(x - 0.25, x + 0.25, 8.75, 9.22, 0, 0.23, steel);
      f.quad([[x - 0.21, 8.69, 0.09], [x + 0.21, 8.69, 0.09], [x + 0.21, 9.15, 0.41], [x - 0.21, 9.15, 0.41]], white, bulb);
    }
  },
  strip: f => f.box(-0.88, 0.88, -0.07, 0.01, -0.09, 0.09, white, bulb)
};
export function illuminate(T, X, I, list, put, lamps) {
  const cold = [0.88, 0.91, 1], warm = [0.42, 0.30, 0.16], strip = (at, ox, oz) => put('strip', ...at, ox, oz, { far: 550 });
  for (const { form, at: [x, y, z], data } of list) {
    const ox = Math.sin(data[3]), oz = -Math.cos(data[3]), point = (h, d) => [x - d * ox, y + h, z - d * oz];
    if (form === 'horn') {
      put('flood', x, y, z, ox, oz, { far: 740 });
      lamps.push({ at: point(9, 0.4), to: [-ox * 0.8, -0.6, -oz * 0.8], range: 52, colour: cold });
    } else if (form === 'roof') {
      lamps.push({ at: point(4.9, 9), to: [-ox * 0.75, -0.66, -oz * 0.75], range: 58, colour: [0.56, 0.59, 0.68] });
    } else if (form === 'post' || form === 'timing') {
      const at = point(form === 'post' ? 2.97 : 2.86, 0.72);
      strip(at, ox, oz);
      lamps.push({ at, to: [-ox * 0.35, -0.94, -oz * 0.35], range: 16, colour: warm });
    }
  }
  // Long horizontal lower edges of overhead boards. Check against the road
  // edges below, to leave the advertisements on the barriers alone.
  const found = [];
  T.E.forEach((e, k) => {
    if (T.classOf[k] !== 9) return;
    for (let i = e.first; i < e.first + e.count; i += 3) {
      const [a, b, c] = [I[i] * 8, I[i + 1] * 8, I[i + 2] * 8].sort((u, v) => X[u + 1] - X[v + 1]);
      const y = X[a + 1], dx = X[b] - X[a], dz = X[b + 2] - X[a + 2], w = Math.hypot(dx, dz);
      if (w < 8 || w > 55 || X[b + 1] - y > 0.25 || X[c + 1] - y < 0.7) continue;
      const x = X[a] + dx / 2, z = X[a + 2] + dz / 2;
      if (found.some(p => Math.hypot(x - p[0], z - p[1]) < 8)) continue;
      if (!T.course.edges.some(p => p[6] && y - p[1] > 4 && y - p[1] < 10 && Math.hypot(p[0] - x, p[2] - z) < 13 && Math.abs((p[3] - p[0]) * dx + (p[5] - p[2]) * dz) < 0.4 * w * Math.hypot(p[3] - p[0], p[5] - p[2]))) continue;
      found.push([x, z]);
      for (const t of [-0.28, 0, 0.28]) strip([x + t * dx, y, z + t * dz], dz / w, -dx / w);
      lamps.push({ at: [x, y, z], to: [0, -1, 0], range: 28, colour: warm });
    }
  });
}
