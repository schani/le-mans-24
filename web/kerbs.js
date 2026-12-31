// The striped part of each kerb texture. Across it runs u or v; on the same sheet are often grass, a drain or the run-off. The checker line at Brno and the traffic cones are also class 4.
const U = new Set([0x90bbb7e2, 0x60c3ffad, 0x42929ee9, 0x017c99f7, 0xafccdb5f, 0xd2fc12c4]), V = new Set([0x00c288bf, 0xb18b090c, 0x3c657844, 0x22a5b30b]);
// On the finished drawing mesh: cut each strip twice, leaving both long edges and every open end in place. Share the cuts across triangles. The original track and all its lookups keep their indices.
export function kerbs(gl, T, vertices, I, worn, prints, day) {
  const X = new Float32Array(vertices.buffer), extra = [], faces = [], n = vertices.length / 8;
  T.E.forEach((e, k) => {
    const h = prints[day[k]], u = U.has(h) ? 5 : V.has(h) ? 6 : 0; if (!u || !T.flat[k] || T.countsKeep[k] !== e.count) return;
    const triangles = [], edges = new Map(), key = (a, b) => Math.min(a, b) * n + Math.max(a, b), at = a => X[a * 8 + u];
    for (let i = e.first; i < e.first + e.count; i += 3) {
      let a = I[i], b = I[i + 1], c = I[i + 2];
      // b,c lie on the same side of the strip. a-b and a-c cross it.
      for (let j = 0; j < 2 && Math.abs(at(b) - at(c)) > 0.055; j++) [a, b, c] = [b, c, a];
      const mid = (at(a) + (at(b) + at(c)) * 0.5) * 0.5, t = mid - Math.floor(mid);
      if (Math.abs(at(b) - at(c)) > 0.055 || Math.abs(at(a) - at(b)) < 0.07 || h === 0x00c288bf && t > 0.29 || h === 0x22a5b30b && t > 0.1) { triangles.push([a, b, c, false]); continue; }
      triangles.push([a, b, c, true]); for (const p of [b, c]) { const q = key(a, p); edges.set(q, (edges.get(q) ?? 0) + 1); }
    }
    const split = (a, b) => { const q = key(a, b); let m = edges.get(q); if (typeof m === 'number') {
      const j = n + extra.length, rise = m === 2 ? 0.045 : 0; extra.push([a, b, rise], [b, a, rise]); edges.set(q, m = [a, j, j + 1]); }
      return a === m[0] ? [m[1], m[2]] : [m[2], m[1]]; };
    const start = faces.length;
    for (const [a, b, c, ok] of triangles) { if (!ok) { faces.push(a, b, c); continue; }
      const [p, q] = split(a, b), [r, s] = split(a, c); faces.push(a, p, r, p, q, r, r, q, s, q, b, s, s, b, c); }
    T.firsts[k] = I.length + start; T.countsAll[k] = T.countsKeep[k] = faces.length - start; T.ball[k * 4 + 3] += 0.05;
  });
  if (!extra.length) return worn;
  const grow = (a, l) => { const b = new a.constructor(a.length + l); b.set(a); return b; }, v = grow(vertices, extra.length * 8), x = new Float32Array(v.buffer), indices = grow(I, faces.length), bytes = grow(new Uint8Array(worn), extra.length * 16), f = new Float32Array(bytes.buffer), colours = new Uint8Array(v.buffer);
  indices.set(faces, I.length);
  extra.forEach(([a, b, rise], j) => { const p = n + j, t = 0.14;
    for (const k of [0, 1, 2, 5, 6]) x[p * 8 + k] = X[a * 8 + k] * (1 - t) + X[b * 8 + k] * t;
    x[p * 8 + 1] += rise; v[p * 8 + 3] = vertices[a * 8 + 3]; v[p * 8 + 7] = vertices[a * 8 + 7];
    for (let k = 0; k < 4; k++) {
      bytes[p * 16 + 8 + k] = Math.round(bytes[a * 16 + 8 + k] * (1 - t) + bytes[b * 16 + 8 + k] * t);
      colours[p * 32 + 16 + k] = Math.round(colours[a * 32 + 16 + k] * (1 - t) + colours[b * 32 + 16 + k] * t); }
    for (let k = 0; k < 2; k++) f[p * 4 + k] = f[a * 4 + k] * (1 - t) + f[b * 4 + k] * t;
  });
  if (T.course.strokes) { T.course.strokes = grow(T.course.strokes, extra.length * 4); T.course.lonely = grow(T.course.lonely, extra.length); }
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, T.ib); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
  gl.bindBuffer(gl.ARRAY_BUFFER, T.vb); gl.bufferData(gl.ARRAY_BUFFER, v, gl.STATIC_DRAW);
  return bytes.buffer;
}
