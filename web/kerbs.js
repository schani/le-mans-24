// The striped part of each kerb texture. Across it runs u or v; on the same sheet are often grass, a drain or the run-off. The checker line at Brno and the traffic cones are also class 4.
const U = new Set([0x90bbb7e2, 0x60c3ffad, 0x42929ee9, 0x017c99f7, 0xafccdb5f, 0xd2fc12c4]), V = new Set([0x00c288bf, 0xb18b090c, 0x3c657844, 0x22a5b30b]);
// On the finished drawing mesh: cut each strip twice, leaving both long edges and every open end in place. Share the cuts across triangles. The original track and all its lookups keep their indices.
export function kerbs(gl, T, vertices, I, worn, prints, day) {
  const X = new Float32Array(vertices.buffer), n = vertices.length / 8, faces = [];
  let extA = new Int32Array(1024), extB = new Int32Array(1024), extR = new Uint8Array(1024), extN = 0;
  const addExt = (a, b, rise) => {
    if (extN === extA.length) { const na = new Int32Array(extN * 2), nb = new Int32Array(extN * 2), nr = new Uint8Array(extN * 2); na.set(extA); nb.set(extB); nr.set(extR); extA = na; extB = nb; extR = nr; }
    extA[extN] = a; extB[extN] = b; extR[extN] = rise; extN++;
  };
  let tri = new Int32Array(1024 * 4);
  for (let k = 0, el = T.E.length; k < el; k++) {
    const e = T.E[k], h = prints[day[k]], u = U.has(h) ? 5 : V.has(h) ? 6 : 0;
    if (!u || !T.flat[k] || T.countsKeep[k] !== e.count) continue;
    const edges = new Map(), need = (e.count / 3) * 4;
    if (need > tri.length) tri = new Int32Array(need * 2);
    let tn = 0;
    for (let i = e.first, end = e.first + e.count; i < end; i += 3) {
      let a = I[i], b = I[i + 1], c = I[i + 2];
      // b,c lie on the same side of the strip. a-b and a-c cross it.
      if (Math.abs(X[b * 8 + u] - X[c * 8 + u]) > 0.055) { const t = a; a = b; b = c; c = t; if (Math.abs(X[b * 8 + u] - X[c * 8 + u]) > 0.055) { const t2 = a; a = b; b = c; c = t2; } }
      const xa = X[a * 8 + u], xb = X[b * 8 + u], xc = X[c * 8 + u], mid = (xa + (xb + xc) * 0.5) * 0.5, t = mid - Math.floor(mid);
      const ok = !(Math.abs(xb - xc) > 0.055 || Math.abs(xa - xb) < 0.07 || h === 0x00c288bf && t > 0.29 || h === 0x22a5b30b && t > 0.1);
      tri[tn++] = a; tri[tn++] = b; tri[tn++] = c; tri[tn++] = ok ? 1 : 0;
      if (ok) {
        const q1 = (a < b ? a : b) * n + (a > b ? a : b), q2 = (a < c ? a : c) * n + (a > c ? a : c);
        edges.set(q1, (edges.get(q1) ?? 0) + 1); edges.set(q2, (edges.get(q2) ?? 0) + 1);
      }
    }
    let sp0 = 0, sp1 = 0;
    const split = (a, b) => {
      const q = (a < b ? a : b) * n + (a > b ? a : b);
      let m = edges.get(q);
      if (typeof m === 'number') { const j = n + extN, rise = m === 2 ? 1 : 0; addExt(a, b, rise); addExt(b, a, rise); edges.set(q, m = [a, j, j + 1]); }
      if (a === m[0]) { sp0 = m[1]; sp1 = m[2]; } else { sp0 = m[2]; sp1 = m[1]; }
    };
    const start = faces.length;
    for (let i = 0; i < tn; i += 4) {
      const a = tri[i], b = tri[i + 1], c = tri[i + 2];
      if (!tri[i + 3]) { faces.push(a, b, c); continue; }
      split(a, b); const p = sp0, q = sp1; split(a, c); const r = sp0, s = sp1;
      faces.push(a, p, r, p, q, r, r, q, s, q, b, s, s, b, c);
    }
    T.firsts[k] = I.length + start; T.countsAll[k] = T.countsKeep[k] = faces.length - start; T.ball[k * 4 + 3] += 0.05;
  }
  if (!extN) return worn;
  const grow = (a, l) => { const b = new a.constructor(a.length + l); b.set(a); return b; }, v = grow(vertices, extN * 8), x = new Float32Array(v.buffer), indices = grow(I, faces.length), bytes = grow(new Uint8Array(worn), extN * 16), f = new Float32Array(bytes.buffer), colours = new Uint8Array(v.buffer);
  indices.set(faces, I.length);
  for (let j = 0; j < extN; j++) {
    const a = extA[j], b = extB[j], rise = extR[j], p = n + j, t = 0.14, a8 = a * 8, b8 = b * 8, p8 = p * 8;
    x[p8] = X[a8] * (1 - t) + X[b8] * t; x[p8 + 1] = X[a8 + 1] * (1 - t) + X[b8 + 1] * t; if (rise) x[p8 + 1] += 0.045; x[p8 + 2] = X[a8 + 2] * (1 - t) + X[b8 + 2] * t;
    x[p8 + 5] = X[a8 + 5] * (1 - t) + X[b8 + 5] * t; x[p8 + 6] = X[a8 + 6] * (1 - t) + X[b8 + 6] * t;
    v[p8 + 3] = vertices[a8 + 3]; v[p8 + 7] = vertices[a8 + 7];
    const a16 = a * 16 + 8, b16 = b * 16 + 8, p16 = p * 16 + 8, a32 = a * 32 + 16, b32 = b * 32 + 16, p32 = p * 32 + 16;
    for (let k = 0; k < 4; k++) {
      bytes[p16 + k] = Math.round(bytes[a16 + k] * (1 - t) + bytes[b16 + k] * t);
      colours[p32 + k] = Math.round(colours[a32 + k] * (1 - t) + colours[b32 + k] * t);
    }
    f[p * 4] = f[a * 4] * (1 - t) + f[b * 4] * t; f[p * 4 + 1] = f[a * 4 + 1] * (1 - t) + f[b * 4 + 1] * t;
  }
  if (T.course.strokes) { T.course.strokes = grow(T.course.strokes, extN * 4); T.course.lonely = grow(T.course.lonely, extN); }
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, T.ib); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
  gl.bindBuffer(gl.ARRAY_BUFFER, T.vb); gl.bufferData(gl.ARRAY_BUFFER, v, gl.STATIC_DRAW);
  return bytes.buffer;
}
