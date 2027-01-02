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
  const CELL = 16, edgeGrid = new Map(), edges = T.course.edges;
  for (let i = 0, el = edges.length; i < el; i++) {
    const p = edges[i]; if (!p[6]) continue;
    const q = Math.floor(p[0] / CELL) * 65536 + Math.floor(p[2] / CELL);
    let l = edgeGrid.get(q); if (!l) edgeGrid.set(q, l = []); l.push(p);
  }
  const found = [];
  for (let k = 0, el = T.E.length; k < el; k++) {
    if (T.classOf[k] !== 9) continue;
    const e = T.E[k];
    for (let i = e.first, end = e.first + e.count; i < end; i += 3) {
      let a = I[i] * 8, b = I[i + 1] * 8, c = I[i + 2] * 8;
      if (X[b + 1] < X[a + 1]) { const t = a; a = b; b = t; }
      if (X[c + 1] < X[b + 1]) { const t = b; b = c; c = t; if (X[b + 1] < X[a + 1]) { const t2 = a; a = b; b = t2; } }
      const y = X[a + 1], dx = X[b] - X[a], dz = X[b + 2] - X[a + 2], w = Math.hypot(dx, dz);
      if (w < 8 || w > 55 || X[b + 1] - y > 0.25 || X[c + 1] - y < 0.7) continue;
      const x = X[a] + dx / 2, z = X[a + 2] + dz / 2;
      let dup = false; for (let j = 0; j < found.length; j += 2) { const fx = x - found[j], fz = z - found[j + 1]; if (fx * fx + fz * fz < 64.001 && Math.hypot(fx, fz) < 8) { dup = true; break; } }
      if (dup) continue;
      let overRoad = false;
      const cx = Math.floor(x / CELL), cz = Math.floor(z / CELL);
      for (let ix = cx - 1; ix <= cx + 1 && !overRoad; ix++) for (let iz = cz - 1; iz <= cz + 1 && !overRoad; iz++) {
        const l = edgeGrid.get(ix * 65536 + iz); if (!l) continue;
        for (let j = 0, ll = l.length; j < ll; j++) {
          const p = l[j], dy = y - p[1]; if (dy <= 4 || dy >= 10) continue;
          const ex = p[0] - x, ez = p[2] - z; if (ex * ex + ez * ez >= 169.001 || Math.hypot(ex, ez) >= 13) continue;
          const px = p[3] - p[0], pz = p[5] - p[2];
          if (Math.abs(px * dx + pz * dz) < 0.4 * w * Math.hypot(px, pz)) { overRoad = true; break; }
        }
      }
      if (!overRoad) continue;
      found.push(x, z);
      for (const t of [-0.28, 0, 0.28]) strip([x + t * dx, y, z + t * dz], dz / w, -dx / w);
      lamps.push({ at: [x, y, z], to: [0, -1, 0], range: 28, colour: warm });
    }
  }
}
