// A circuit as a poster landscape, for the choice of the track (stage.js): from the game's own model of it on the disc (models.js) come the ground beside the road, the buildings and where trees stand; the line of the lap comes from the line its drivers follow.
// Around it the land goes on, which the original does not have: slopes, fields and woods, always the same ones. Coordinates: metres, y up. On the disc a point of the drivers' line is (x, -z, height).
// what a texture shows, by its name; the first rule that fits
export const KINDS = { ASPHALT: 0, KERB: 1, GRASS: 2, SOIL: 3, SOLID: 4, LEAVES: 5, PEOPLE: 6, THIN: 7, WATER: 8 };
const RULES = [[/crowd|marshal|los+ers/, KINDS.PEOPLE], [/tree|tr[ek]kt|shrub|pines|flower|spindly|talltr/, KINDS.LEAVES], [/lake/, KINDS.WATER], [/^(pit)?rumble|edgesripple/, KINDS.KERB], [/^road|tarmac|pitlane|^skid|startline|whitelines|dotted|stripe_road|oil_conc|sideroad|transition|edgesroad|^bitch|^pits?floor/, KINDS.ASPHALT], [/gras|green$/, KINDS.GRASS], [/gravel|sand|dirt|trapkt|cliff|plow/, KINDS.SOIL], [/fence|cable|rail|post|pole|brace|girder|scaf|crossbeam|alpha|beam|support|armco|barrier/, KINDS.THIN]];
const kindCache = new Map();
export const kind = name => { let k = kindCache.get(name); if (k === undefined) { k = RULES.find(([r]) => r.test(name))?.[1] ?? KINDS.SOLID; kindCache.set(name, k); } return k; };
const hash = (x, y, s = 0) => { let h = Math.imul(x | 0, 0x27d4eb2d) ^ Math.imul(y | 0, 0x165667b1) ^ Math.imul(s, 0x9e3779b1); h = Math.imul(h ^ h >>> 15, 0x85ebca6b); h = Math.imul(h ^ h >>> 13, 0xc2b2ae35); return ((h ^ h >>> 16) >>> 0) * 2.3283064365386963e-10; };
const h1 = (ix, yTerm) => { let h = ix ^ yTerm; h = Math.imul(h ^ h >>> 15, 0x85ebca6b); h = Math.imul(h ^ h >>> 13, 0xc2b2ae35); return ((h ^ h >>> 16) >>> 0) * 2.3283064365386963e-10; };
export const noise = (x, y, s = 0) => { const i = Math.floor(x), j = Math.floor(y), f = x - i, g = y - j, u = f * f * (3 - 2 * f), v = g * g * (3 - 2 * g), st = Math.imul(s, 0x9e3779b1), ix0 = Math.imul(i, 0x27d4eb2d), ix1 = Math.imul(i + 1, 0x27d4eb2d), y0 = Math.imul(j, 0x165667b1) ^ st, y1 = Math.imul(j + 1, 0x165667b1) ^ st; return (h1(ix0, y0) * (1 - u) + h1(ix1, y0) * u) * (1 - v) + (h1(ix0, y1) * (1 - u) + h1(ix1, y1) * u) * v; };
// Minimal VBIN reader for circuit(): reads only node transforms, positions, triangle indices, texture kinds and diffuse colour.
const td = new TextDecoder('latin1'), u32 = (d, o) => (d[o] | d[o + 1] << 8 | d[o + 2] << 16 | d[o + 3] << 24) >>> 0, u16 = (d, o) => d[o] | d[o + 1] << 8;
const SAME = new Float64Array([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]);
const eq = (d, o, e, s) => { if (e - o !== s.length) return false; for (let i = 0; i < s.length; i++) if (d[o + i] !== s.charCodeAt(i)) return false; return true; };
function readModel(d) {
  const f = new DataView(d.buffer, d.byteOffset, d.byteLength), F = o => f.getFloat32(o, true), nodes = [], parts = [], own = new Float64Array(12);
  if (d[0] !== 70 || d[1] !== 73 || d[2] !== 83 || d[3] !== 72) throw new Error('not a model');
  let bko = 0, bke = 0, bns = 0, bne = 0, bat = 0, bend = 0;
  const scan = (o, end) => { if (o + 6 > end || d[o] !== 126) return false; let e = o + 1; while (d[e]) e++; let ns = 0, ne = 0, p = e + 1; if (d[p++]) { const n = u32(d, p); ns = p + 4; ne = p + 4 + n; p += 4 + n; } const size = u32(d, p); bko = o + 1; bke = e; bns = ns; bne = ne; bat = p + 4; bend = p + size; return true; };
  const inside = (A, B) => { const o = new Float64Array(12); for (let c = 0; c < 4; c++) { const b0 = B[c * 3], b1 = B[c * 3 + 1], b2 = B[c * 3 + 2], k = c === 3 ? 1 : 0; o[c * 3] = A[0] * b0 + A[3] * b1 + A[6] * b2 + k * A[9]; o[c * 3 + 1] = A[1] * b0 + A[4] * b1 + A[7] * b2 + k * A[10]; o[c * 3 + 2] = A[2] * b0 + A[5] * b1 + A[8] * b2 + k * A[11]; } return o; };
  const node = (o, end, up) => {
    o += 4; const same = d[o++]; let place = up;
    if ((same & 7) !== 7) {
      let px = 0, py = 0, pz = 0, qx = 0, qy = 0, qz = 0, qw = 1, s = 1;
      if (!(same & 1)) { px = F(o); py = F(o + 4); pz = F(o + 8); o += 12; }
      if (!(same & 2)) { qx = F(o); qy = F(o + 4); qz = F(o + 8); qw = F(o + 12); o += 16; }
      if (!(same & 4)) { s = F(o); o += 4; }
      own[0] = (1 - 2 * (qy * qy + qz * qz)) * s; own[1] = 2 * (qx * qy + qz * qw) * s; own[2] = 2 * (qx * qz - qy * qw) * s;
      own[3] = 2 * (qx * qy - qz * qw) * s; own[4] = (1 - 2 * (qx * qx + qz * qz)) * s; own[5] = 2 * (qy * qz + qx * qw) * s;
      own[6] = 2 * (qx * qz + qy * qw) * s; own[7] = 2 * (qy * qz - qx * qw) * s; own[8] = (1 - 2 * (qx * qx + qy * qy)) * s;
      own[9] = px; own[10] = py; own[11] = pz;
      place = inside(up, own);
    }
    const n = { of: null, place }; nodes.push(n);
    while (scan(o, end)) {
      const ko = bko, ke = bke, ns = bns, ne = bne, at = bat, cend = bend; o = cend;
      if (d[ko] === 83 && eq(d, ko, ke, 'SceneNode')) node(at, cend, place);
      else if (d[ko] === 73 && eq(d, ko, ke, 'Instance')) { const k = u32(d, at + 4), i = node(at + 8 + k, cend, place); i.of = td.decode(d.subarray(at + 8, at + 8 + k)); }
      else if ((ke - ko >= 4 && d[ke - 4] === 77 && eq(d, ke - 4, ke, 'Mesh')) || (ke - ko >= 7 && d[ko] === 67 && eq(d, ko, ko + 7, 'CarSurf'))) mesh(ko, ke, ns, ne, at, cend, place);
    }
    return n;
  };
  const floats = (at, end) => { const n = end - at >> 2; if (((d.byteOffset + at) & 3) === 0) return new Float32Array(d.buffer, d.byteOffset + at, n); const buf = new ArrayBuffer(n * 4); new Uint8Array(buf).set(d.subarray(at, at + n * 4)); return new Float32Array(buf); };
  const mesh = (ko, ke, ns, ne, at, end, up) => {
    const m = { name: ne > ns ? td.decode(d.subarray(ns, ne)) : '', count: 0, position: null, elements: [] };
    let o = at + 4;
    if (d[ko] === 77 && eq(d, ko, ke, 'MultipleMaterialsMesh')) { o += 4; while (scan(o, end)) o = bend; o += 4; }
    while (scan(o, end)) {
      const cko = bko, cke = bke, cat = bat, cend = bend;
      if (d[cko] === 86 && eq(d, cko, cke, 'VertexSet')) { m.count = u32(d, cat); let vo = cat + 12; while (scan(vo, cend)) { if (d[bko] === 80 && eq(d, bko, bke, 'PositionArray')) { m.position = floats(bat, bend); break; } vo = bend; } o = cend; }
      else if (d[cko] === 69 && eq(d, cko, cke, 'ElementArray')) { let eo = cat; while (scan(eo, cend)) { const eat = bat, eend = bend; element(eat, eend, m); eo = eend; } o = cend; break; }
      else break;
    }
    parts.push(m); m.place = node(o, end, up).place;
  };
  const element = (at, end, m) => {
    let index = null, cKind = KINDS.SOLID, d0 = 1, d1 = 1, d2 = 1, ek = 0, faceAt = 0, faceEnd = 0;
    let co = at + 4;
    while (scan(co, end)) {
      const cko = bko, cke = bke, cat = bat, cend = bend; co = cend;
      if (d[cko] === 77 && eq(d, cko, cke, 'MeshFaceSet')) { ek = u32(d, cat + 8); faceAt = cat + 12; faceEnd = cend; }
      else if (d[cko] === 83 && eq(d, cko, cke, 'SurfaceProperties')) {
        const n = u32(d, cat + 4); cKind = kind(td.decode(d.subarray(cat + 8, cat + 8 + n)).toLowerCase());
        let so = cat + 8 + n;
        while (scan(so, cend)) { if (d[bko] === 77 && eq(d, bko, bke, 'Material')) { d0 = F(bat); d1 = F(bat + 4); d2 = F(bat + 8); break; } so = bend; }
      }
    }
    if (!faceEnd || cKind === KINDS.THIN) return;
    if (ek === 1) {
      let total = 0, io = faceAt;
      while (scan(io, faceEnd)) { for (let p = bat; p + 1 < bend;) { const n = u16(d, p); p += 2; if (n > 2) total += (n - 2) * 3; p += n * 2; } io = bend; }
      if (cKind === KINDS.WATER && total > 3000) return;
      const out = new Uint16Array(total); let w = 0; io = faceAt;
      while (scan(io, faceEnd)) {
        for (let p = bat; p + 1 < bend;) {
          const n = u16(d, p); p += 2;
          for (let j = 2; j < n; j++) { const a = u16(d, p + (j - 2) * 2), b2 = u16(d, p + (j - 1) * 2), c2 = u16(d, p + j * 2); if (j & 1) { out[w++] = b2; out[w++] = a; out[w++] = c2; } else { out[w++] = a; out[w++] = b2; out[w++] = c2; } }
          p += n * 2;
        }
        io = bend;
      }
      index = out;
    } else {
      let io = faceAt, lastAt = 0, lastEnd = 0;
      while (scan(io, faceEnd)) { lastAt = bat; lastEnd = bend; io = bend; }
      if (!lastEnd) return;
      const n = (lastEnd - lastAt) >> 1;
      if (cKind === KINDS.WATER && n > 3000) return;
      if (((d.byteOffset + lastAt) & 1) === 0) index = new Uint16Array(d.buffer, d.byteOffset + lastAt, n);
      else { index = new Uint16Array(n); for (let i = 0; i < n; i++) index[i] = u16(d, lastAt + i * 2); }
    }
    if (index) m.elements.push({ index, kind: cKind, bright: cKind === KINDS.PEOPLE ? 2 : 0.3 * d0 + 0.55 * d1 + 0.15 * d2 });
  };
  let o = 4; while (scan(o, d.length)) { const ko = bko, ke = bke, at = bat, cend = bend; o = cend; if (d[ko] === 83 && eq(d, ko, ke, 'SceneNode')) node(at, cend, SAME); }
  return { nodes, parts };
}
// the line of one lap: file .PT2: a head of 12 bytes, points of 80 bytes (from +4 on x, y, height), then lists of point numbers; the first list is the lap, the second the way through the pits
export function lap(d, n = 720) { const v = new DataView(d.buffer, d.byteOffset, d.byteLength), all = v.getUint32(8, true), o = 12 + all * 80, m = v.getUint32(o + 4, true), P = []; for (let i = 0; i < m; i++) { const q = 16 + v.getUint32(o + 8 + i * 4, true) * 80, p = [v.getFloat32(q, true), v.getFloat32(q + 8, true), -v.getFloat32(q + 4, true)]; if (!P.length || Math.hypot(p[0] - P.at(-1)[0], p[2] - P.at(-1)[2]) > 0.5) P.push(p); }
  // the same number of points for every circuit, equally far apart, and without the small swerves of a racing line
  const k = P.length, at = new Float64Array(k + 1); for (let i = 0; i < k; i++) { const a = P[i], b = P[(i + 1) % k]; at[i + 1] = at[i] + Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]); } const long = at[k]; let L = new Array(n), i = 0; for (let q = 0; q < n; q++) { const s = q / n * long; while (at[i + 1] < s) i++; const t = (s - at[i]) / (at[i + 1] - at[i]), t2 = t * t, t3 = t2 * t, a = P[(i - 1 + k) % k], b = P[i], c = P[(i + 1) % k], e = P[(i + 2) % k]; L[q] = [0.5 * (2 * b[0] + (c[0] - a[0]) * t + (2 * a[0] - 5 * b[0] + 4 * c[0] - e[0]) * t2 + (3 * b[0] - a[0] - 3 * c[0] + e[0]) * t3), 0.5 * (2 * b[1] + (c[1] - a[1]) * t + (2 * a[1] - 5 * b[1] + 4 * c[1] - e[1]) * t2 + (3 * b[1] - a[1] - 3 * c[1] + e[1]) * t3), 0.5 * (2 * b[2] + (c[2] - a[2]) * t + (2 * a[2] - 5 * b[2] + 4 * c[2] - e[2]) * t2 + (3 * b[2] - a[2] - 3 * c[2] + e[2]) * t3)]; }
  for (let r = 0; r < 4; r++) { const next = new Array(n); for (let q = 0; q < n; q++) { const p = L[q], a = L[(q + n - 1) % n], b = L[(q + 1) % n]; next[q] = [(a[0] + 2 * p[0] + b[0]) / 4, (a[1] + 2 * p[1] + b[1]) / 4, (a[2] + 2 * p[2] + b[2]) / 4]; } L = next; } return { line: L, long }; }
// Of all that was built, what can be made out from so far above: at least size/250 (four or five points of the picture) wide both ways and standing up from the ground. Walls, hoardings and paving are thinner than a point: they would glitter as the camera turns.
// Everything is drawn into a plan; what is thinner than three of its cells is worn away, and the rest gets back what was worn off its edges
function buildings(solid, solidLen, size, centre, land, line) { const cell = size / 750, inv = 1 / cell, N = 900, x0 = centre[0] - N * cell / 2, z0 = centre[1] - N * cell / 2, high = Math.min(4, size / 500); let plan = new Uint8Array(N * N), to = new Uint8Array(N * N), minX = N, maxX = -1, minZ = N, maxZ = -1;
  for (let i = 0; i < solidLen; i += 21) { const ax = solid[i], ay = solid[i + 1], az = solid[i + 2], bx = solid[i + 7], by = solid[i + 8], bz = solid[i + 9], cx = solid[i + 14], cy = solid[i + 15], cz = solid[i + 16]; if ((ay > by ? (ay > cy ? ay : cy) : (by > cy ? by : cy)) - land((ax + bx + cx) / 3, (az + bz + cz) / 3) < high) continue; const abx = ax - bx, abz = az - bz, bcx = bx - cx, bcz = bz - cz, cax0 = cx - ax, caz0 = cz - az, d0 = Math.sqrt(abx * abx + abz * abz), d1 = Math.sqrt(bcx * bcx + bcz * bcz), d2 = Math.sqrt(cax0 * cax0 + caz0 * caz0), n = Math.ceil((d0 > d1 ? (d0 > d2 ? d0 : d2) : (d1 > d2 ? d1 : d2)) * inv * 1.5) + 1, invN = 1 / n, bax = (bx - ax) * invN, baz = (bz - az) * invN, cax = cax0 * invN, caz = caz0 * invN;
    for (let u = 0; u <= n; u++) { const ux = ax + bax * u, uz = az + baz * u; for (let v = 0, vm = n - u; v <= vm; v++) { const ci = Math.floor((ux + cax * v - x0) * inv), cj = Math.floor((uz + caz * v - z0) * inv); if (ci > 2 && cj > 2 && ci < N - 3 && cj < N - 3) { plan[cj * N + ci] = 1; if (ci < minX) minX = ci; if (ci > maxX) maxX = ci; if (cj < minZ) minZ = cj; if (cj > maxZ) maxZ = cj; } } } }
  if (maxX < minX) return new Float32Array(0);
  // 2x erosion (step 1, step N) then 2x dilation (step 1, step N), identical to full-grid passes
  for (let pass = 0; pass < 4; pass++) {
    const worn = pass < 2, step = (pass & 1) ? N : 1;
    if (!worn) { if (pass === 2) { minX = Math.max(0, minX - 2); maxX = Math.min(N - 1, maxX + 2); } else { minZ = Math.max(3, minZ - 2); maxZ = Math.min(N - 4, maxZ + 2); } }
    if (worn) { for (let j = minZ; j <= maxZ; j++) { const row = j * N; for (let i = minX; i <= maxX; i++) { const k = row + i; to[k] = plan[k] & plan[k - step] & plan[k + step]; } } }
    else { const s2 = step * 2; for (let j = minZ; j <= maxZ; j++) { const row = j * N; for (let i = minX; i <= maxX; i++) { const k = row + i; to[k] = plan[k - s2] | plan[k - step] | plan[k] | plan[k + step] | plan[k + s2]; } } }
    const tmp = plan; plan = to; to = tmp;
  }
  // what lies mostly under the road, which is drawn much broader than it is, goes as a whole: otherwise its corners look out from under the ribbon
  { const road = new Uint8Array(N * N), r = size / 118 * 1.25 * inv, R = Math.ceil(r), r2 = r * r, off = [];
    for (let b = -R; b <= R; b++) for (let a = -R; a <= R; a++) if (a * a + b * b <= r2) off.push(b * N + a);
    const offLen = off.length;
    for (let li = 0, ll = line.length; li < ll; li++) { const p = line[li], i = Math.round((p[0] - x0) * inv), j = Math.round((p[2] - z0) * inv); if (i > R && j > R && i < N - R - 1 && j < N - R - 1) { const c0 = j * N + i; for (let t = 0; t < offLen; t++) road[c0 + off[t]] = 1; } }
    const heap = new Int32Array((maxZ - minZ + 1) * (maxX - minX + 1));
    for (let j = minZ; j <= maxZ; j++) {
      const row = j * N;
      for (let i = minX; i <= maxX; i++) {
        const k0 = row + i; if (plan[k0] !== 1) continue;
        let head = 0, tail = 1, under = 0; heap[0] = k0; plan[k0] = 2;
        while (head < tail) {
          const k = heap[head++]; under += road[k];
          if (plan[k + 1] === 1) { plan[k + 1] = 2; heap[tail++] = k + 1; }
          if (plan[k - 1] === 1) { plan[k - 1] = 2; heap[tail++] = k - 1; }
          if (plan[k + N] === 1) { plan[k + N] = 2; heap[tail++] = k + N; }
          if (plan[k - N] === 1) { plan[k - N] = 2; heap[tail++] = k - N; }
        }
        if (under > 0.5 * tail) for (let q = 0; q < tail; q++) plan[heap[q]] = 0;
      }
    }
  }
  let count = 0;
  for (let i = 0; i < solidLen; i += 21) { const ci = Math.floor(((solid[i] + solid[i + 7] + solid[i + 14]) / 3 - x0) * inv), cj = Math.floor(((solid[i + 2] + solid[i + 9] + solid[i + 16]) / 3 - z0) * inv); if (ci > 2 && cj > 2 && ci < N - 3 && cj < N - 3 && plan[cj * N + ci]) count += 21; }
  const out = new Float32Array(count); let w = 0;
  for (let i = 0; i < solidLen; i += 21) { const ci = Math.floor(((solid[i] + solid[i + 7] + solid[i + 14]) / 3 - x0) * inv), cj = Math.floor(((solid[i + 2] + solid[i + 9] + solid[i + 16]) / 3 - z0) * inv); if (ci > 2 && cj > 2 && ci < N - 3 && cj < N - 3 && plan[cj * N + ci]) { out.set(solid.subarray(i, i + 21), w); w += 21; } }
  return out; }
const GRID = 256; // cells of the land along each side
const grow = (a, need) => { let n = a.length; while (n < need) n *= 2; const b = new Float32Array(n); b.set(a); return b; };
// Precomputed 1D grid noise indices and smoothstep weights for the 257-point heightmap octaves
const OCT = [1, 2.3, 6].map((scale, oi) => {
  const N = GRID + 1, ix0 = new Int32Array(N), ix1 = new Int32Array(N), u = new Float64Array(N), y0 = new Int32Array(N), y1 = new Int32Array(N), v = new Float64Array(N), st = Math.imul(oi + 1, 0x9e3779b1);
  for (let k = 0; k < N; k++) { const c = (k / GRID * 9) * scale, q = Math.floor(c), f = c - q, t = f * f * (3 - 2 * f); ix0[k] = Math.imul(q, 0x27d4eb2d); ix1[k] = Math.imul(q + 1, 0x27d4eb2d); u[k] = t; y0[k] = Math.imul(q, 0x165667b1) ^ st; y1[k] = Math.imul(q + 1, 0x165667b1) ^ st; v[k] = t; }
  return { ix0, ix1, u, y0, y1, v };
});
export function circuit(vbin, pt2) {
  const { nodes, parts } = readModel(vbin), { line, long } = lap(pt2), byName = new Map();
  for (let i = 0; i < parts.length; i++) byName.set(parts[i].name, parts[i]);
  const mid = p => { if (!p.mid) { let lo0 = 1e9, lo1 = 1e9, lo2 = 1e9, hi0 = -1e9, hi1 = -1e9, hi2 = -1e9; const q = p.position; for (let i = 0, l = q.length; i < l; i += 3) { const x = q[i], y = q[i + 1], z = q[i + 2]; if (x < lo0) lo0 = x; if (x > hi0) hi0 = x; if (y < lo1) lo1 = y; if (y > hi1) hi1 = y; if (z < lo2) lo2 = z; if (z > hi2) hi2 = z; } p.mid = [(lo0 + hi0) / 2, (lo1 + hi1) / 2, (lo2 + hi2) / 2]; } return p.mid; };
  // the size of everything that is drawn larger than it is depends on the size of the circuit
  let lo0 = 1e9, lo1 = 1e9, hi0 = -1e9, hi1 = -1e9; for (let i = 0; i < line.length; i++) { const x = line[i][0], z = line[i][2]; if (x < lo0) lo0 = x; if (x > hi0) hi0 = x; if (z < lo1) lo1 = z; if (z > hi1) hi1 = z; }
  const size = Math.hypot(hi0 - lo0, hi1 - lo1), centre = [(lo0 + hi0) / 2, (lo1 + hi1) / 2], wide = size * 2.6, from0 = centre[0] - wide / 2, from1 = centre[1] - wide / 2, from = [from0, from1], cell = wide / GRID, invCell = 1 / cell, N = GRID + 1;
  const height = new Float32Array(N * N).fill(1e9);
  let ground = new Float32Array(163840), groundLen = 0, solid = new Float32Array(524288), solidLen = 0, trees = new Float32Array(163840), treesLen = 0, W = new Float32Array(4096);
  const put = (x, y, z) => { const i = Math.round((x - from0) * invCell), j = Math.round((z - from1) * invCell); if (i >= 0 && j >= 0 && i < N && j < N) { const k = j * N + i; if (y < height[k]) height[k] = y; } };
  const treeStep = size / 260, invTreeStep = 1 / treeStep;
  const SSIZE = 131072, SMASK = SSIZE - 1, spots = new Int32Array(SSIZE).fill(-2147483648);
  const tree = (x, y, z, h, s) => {
    const key = (Math.round(x * invTreeStep) * 100003 + Math.round(z * invTreeStep)) | 0;
    let slot = Math.imul(key, 0x9e3779b1) >>> 15 & SMASK;
    while (true) { const v = spots[slot]; if (v === key) return; if (v === -2147483648) { spots[slot] = key; break; } slot = (slot + 1) & SMASK; }
    if (treesLen + 5 > trees.length) trees = grow(trees, treesLen + 5);
    trees[treesLen++] = x; trees[treesLen++] = y; trees[treesLen++] = z; trees[treesLen++] = h; trees[treesLen++] = s;
  };
  const take = (p, M, shift) => { const q = p.position, n = p.count; if (n * 3 > W.length) W = new Float32Array(n * 3);
    const sx = shift[0], sy = shift[1], sz = shift[2], m0 = M[0], m1 = M[1], m2 = M[2], m3 = M[3], m4 = M[4], m5 = M[5], m6 = M[6], m7 = M[7], m8 = M[8], m9 = M[9], m10 = M[10], m11 = M[11];
    for (let i = 0, o = 0; i < n; i++, o += 3) { const x = q[o] - sx, y = q[o + 1] - sy, z = q[o + 2] - sz; W[o] = m0 * x + m3 * y + m6 * z + m9; W[o + 1] = m1 * x + m4 * y + m7 * z + m10; W[o + 2] = m2 * x + m5 * y + m8 * z + m11; }
    const elems = p.elements;
    for (let ei = 0, el = elems.length; ei < el; ei++) { const e = elems[ei], c = e.kind, I = e.index, bright = e.bright;
      for (let t = 0, il = I.length; t + 2 < il; t += 3) { const a = I[t] * 3, b = I[t + 1] * 3, d = I[t + 2] * 3, ax = W[a], ay = W[a + 1], az = W[a + 2], bx = W[b], by = W[b + 1], bz = W[b + 2], dx = W[d], dy = W[d + 1], dz = W[d + 2], ux = bx - ax, uy = by - ay, uz = bz - az, vx = dx - ax, vy = dy - ay, vz = dz - az, gx = uy * vz - uz * vy, gy = uz * vx - ux * vz, gz = ux * vy - uy * vx, l = Math.sqrt(gx * gx + gy * gy + gz * gz); if (l < 1e-6) continue;
        if (c === KINDS.LEAVES) { const y = ay < by ? (ay < dy ? ay : dy) : (by < dy ? by : dy), h = (ay > by ? (ay > dy ? ay : dy) : (by > dy ? by : dy)) - y, lu = Math.sqrt(ux * ux + uz * uz), lv = Math.sqrt(vx * vx + vz * vz), long = lu > lv ? lu : lv, fx = lu > lv ? bx : dx, fz = lu > lv ? bz : dz, denom = long > 1 ? long : 1; for (let s = 0; s <= long; s += 9) { const f = s / denom; tree(ax + (fx - ax) * f, y, az + (fz - az) * f, h, hash(a, t, s)); } continue; }
        if (c <= KINDS.SOIL || c === KINDS.WATER) { if (Math.abs(gy) > 0.4 * l) { put(ax, ay, az); put(bx, by, bz); put(dx, dy, dz); if (groundLen + 9 > ground.length) ground = grow(ground, groundLen + 9); ground[groundLen++] = ax; ground[groundLen++] = az; ground[groundLen++] = c; ground[groundLen++] = bx; ground[groundLen++] = bz; ground[groundLen++] = c; ground[groundLen++] = dx; ground[groundLen++] = dz; ground[groundLen++] = c; put((ax + bx + dx) / 3, (ay + by + dy) / 3, (az + bz + dz) / 3); } continue; }
        const iln = 1 / l, mx = gx * iln, my = gy * iln, mz = gz * iln; if (solidLen + 21 > solid.length) solid = grow(solid, solidLen + 21);
        solid[solidLen++] = ax; solid[solidLen++] = ay; solid[solidLen++] = az; solid[solidLen++] = mx; solid[solidLen++] = my; solid[solidLen++] = mz; solid[solidLen++] = bright;
        solid[solidLen++] = bx; solid[solidLen++] = by; solid[solidLen++] = bz; solid[solidLen++] = mx; solid[solidLen++] = my; solid[solidLen++] = mz; solid[solidLen++] = bright;
        solid[solidLen++] = dx; solid[solidLen++] = dy; solid[solidLen++] = dz; solid[solidLen++] = mx; solid[solidLen++] = my; solid[solidLen++] = mz; solid[solidLen++] = bright; } } };
  const protos = new Set(); for (let i = 0; i < nodes.length; i++) if (nodes[i].of) protos.add(nodes[i].of);
  const ZERO = [0, 0, 0], scaled = new Float64Array(12);
  for (let i = 0; i < parts.length; i++) { const p = parts[i]; if (p.position && p.elements.length && !protos.has('proto_' + p.name)) take(p, p.place, ZERO); } // (the size of an instance is written down together with that of its original, whose shape already has it: only the difference to the largest one counts)
  const most = new Map(); for (let i = 0; i < nodes.length; i++) { const n = nodes[i]; if (n.of) { const M = n.place, L = Math.hypot(M[0], M[1], M[2]); if (L > (most.get(n.of) ?? 0)) most.set(n.of, L); } }
  for (let i = 0; i < nodes.length; i++) { const n = nodes[i]; if (n.of) { const p = byName.get(n.of.replace(/^proto_/, '')), k = 1 / (most.get(n.of) || 1); if (p?.position && p.elements.length) { const M = n.place; for (let j = 0; j < 9; j++) scaled[j] = M[j] * k; scaled[9] = M[9]; scaled[10] = M[10]; scaled[11] = M[11]; take(p, scaled, mid(p)); } } }
  // the land: known heights go on outwards, evened out; further away hills rise
  for (let i = 0; i < line.length; i++) put(line[i][0], line[i][1], line[i][2]);
  const NN = N * N, near = new Float32Array(NN); for (let i = 0; i < NN; i++) near[i] = height[i] < 1e8 ? 0 : 1e9;
  for (let j = 0; j < N; j++) { const row = j * N, prev = row - N; for (let i = 0; i < N; i++) { const k = row + i;
    if (i > 0) { const o = k - 1; if (near[o] + 1 < near[k]) { near[k] = near[o] + 1; height[k] = height[o]; } }
    if (j > 0) { const o = prev + i; if (near[o] + 1 < near[k]) { near[k] = near[o] + 1; height[k] = height[o]; }
      if (i > 0) { const o2 = o - 1; if (near[o2] + 1.414 < near[k]) { near[k] = near[o2] + 1.414; height[k] = height[o2]; } }
      if (i + 1 < N) { const o3 = o + 1; if (near[o3] + 1.414 < near[k]) { near[k] = near[o3] + 1.414; height[k] = height[o3]; } } } } }
  for (let j = N - 1; j >= 0; j--) { const row = j * N, next = row + N; for (let i = N - 1; i >= 0; i--) { const k = row + i;
    if (i + 1 < N) { const o = k + 1; if (near[o] + 1 < near[k]) { near[k] = near[o] + 1; height[k] = height[o]; } }
    if (j + 1 < N) { const o = next + i; if (near[o] + 1 < near[k]) { near[k] = near[o] + 1; height[k] = height[o]; }
      if (i + 1 < N) { const o2 = o + 1; if (near[o2] + 1.414 < near[k]) { near[k] = near[o2] + 1.414; height[k] = height[o2]; } }
      if (i > 0) { const o3 = o - 1; if (near[o3] + 1.414 < near[k]) { near[k] = near[o3] + 1.414; height[k] = height[o3]; } } } } }
  let H = height, G = new Float32Array(H);
  for (let r = 0; r < 24; r++) {
    const th = r * 0.4;
    if (r < 3) {
      for (let j = 1; j < N - 1; j++) { const row = j * N; for (let i = 1; i < N - 1; i++) { const k = row + i; G[k] = (H[k] * 2 + H[k - 1] + H[k + 1] + H[k - N] + H[k + N]) / 6; } }
    } else {
      for (let j = 1; j < N - 1; j++) { const row = j * N; for (let i = 1; i < N - 1; i++) { const k = row + i; G[k] = near[k] > th ? (H[k] * 2 + H[k - 1] + H[k + 1] + H[k - N] + H[k + N]) / 6 : H[k]; } }
    }
    const t = H; H = G; G = t;
  }
  let base = 0; for (let i = 0; i < line.length; i++) base += line[i][1]; base /= line.length;
  const rise = size * 0.055, [o0, o1, o2] = OCT;
  const smooth = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  for (let j = 0; j < N; j++) {
    const row = j * N, y00 = o0.y0[j], y01 = o0.y1[j], v0 = o0.v[j], mv0 = 1 - v0, y10 = o1.y0[j], y11 = o1.y1[j], v1 = o1.v[j], mv1 = 1 - v1, y20 = o2.y0[j], y21 = o2.y1[j], v2 = o2.v[j], mv2 = 1 - v2;
    for (let i = 0; i < N; i++) {
      const k = row + i, d = near[k] * cell / size;
      if (d <= 0.03) continue;
      const u0 = o0.u[i], n0 = (h1(o0.ix0[i], y00) * (1 - u0) + h1(o0.ix1[i], y00) * u0) * mv0 + (h1(o0.ix0[i], y01) * (1 - u0) + h1(o0.ix1[i], y01) * u0) * v0;
      const u1 = o1.u[i], n1 = (h1(o1.ix0[i], y10) * (1 - u1) + h1(o1.ix1[i], y10) * u1) * mv1 + (h1(o1.ix0[i], y11) * (1 - u1) + h1(o1.ix1[i], y11) * u1) * v1;
      const u2 = o2.u[i], n2 = (h1(o2.ix0[i], y20) * (1 - u2) + h1(o2.ix1[i], y20) * u2) * mv2 + (h1(o2.ix0[i], y21) * (1 - u2) + h1(o2.ix1[i], y21) * u2) * v2;
      H[k] += (base - H[k]) * smooth(0.05, 0.5, d) + rise * smooth(0.03, 0.75, d) * (1.5 * n0 + 0.9 * n1 + 0.35 * n2 - 0.45);
    }
  }
  const land = (x, z) => { const u = Math.max(0, Math.min(GRID - 1e-3, (x - from0) / cell)), v = Math.max(0, Math.min(GRID - 1e-3, (z - from1) / cell)), i = u | 0, j = v | 0, f = u - i, g = v - j, k = j * N + i; return (H[k] * (1 - f) + H[k + 1] * f) * (1 - g) + (H[k + N] * (1 - f) + H[k + N + 1] * f) * g; };
  // woods
  const step = size / 88, minDist = size / 60;
  for (let j = 0; j * step < wide; j++) for (let i = 0; i * step < wide; i++) { const x = from0 + (i + hash(i, j, 5)) * step, z = from1 + (j + hash(i, j, 6)) * step, u = Math.round((x - from0) / cell), v = Math.round((z - from1) / cell), d = near[(v < GRID ? v : GRID) * N + (u < GRID ? u : GRID)] * cell; if (d < minDist) continue; if (noise(x / size * 9, z / size * 9, 7) + 0.4 * noise(x / size * 26, z / size * 26, 8) < 0.72) continue; tree(x, land(x, z), z, 0, hash(i, j, 9)); }
  return { line, long, size, centre, from, wide, grid: N, height: H, ground: ground.slice(0, groundLen), solid: buildings(solid, solidLen, size, centre, land, line), trees: trees.slice(0, treesLen) }; }
