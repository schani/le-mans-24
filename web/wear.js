// What racing leaves on the asphalt before the race begins: rubber where the cars drive, black marks of locked wheels where they brake, crumbs of rubber beside the line, fallen leaves under the trees, worn kerbs.
// Where the cars drive is no guess: the game has a line for its own drivers in its memory, points about 30 metres apart with the speed to have there (lines() in world.js), and that is where its cars really go.
const ROUND = 270, STEP = 4, CELL = 16, TOP = 88, BRAKE = 13, PULL = 5, GRIP = 17; // metres: length after which the patterns along the road begin again; distance of the points on the finished line; squares for looking them up; metres per second, and per second squared: braking, speeding up, and across in a corner
// a smooth line through the points (x, height, z, speed), all around: points every few metres with direction, metres so far, and how hard the cars brake and corner there, 0 to 1
export function curve(N) { const n = N.length >> 2, P = [], at = i => { i = (i % n + n) % n * 4; return [N[i], N[i + 1], N[i + 2], N[i + 3]]; }; if (n < 8) return null;
  for (let i = 0; i < n; i++) { const [a, b, c, d] = [at(i - 1), at(i), at(i + 1), at(i + 2)], m = Math.max(1, Math.round(Math.hypot(c[0] - b[0], c[2] - b[2]) / STEP)); for (let j = 0; j < m; j++) { const u = j / m; P.push([0, 1, 2].map(k => 0.5 * (2 * b[k] + (c[k] - a[k]) * u + (2 * a[k] - 5 * b[k] + 4 * c[k] - d[k]) * u * u + (3 * b[k] - a[k] - 3 * c[k] + d[k]) * u * u * u))); } }
  const m = P.length, go = P.map((p, i) => { const q = P[(i + 1) % m]; return Math.hypot(q[0] - p[0], q[2] - p[2]); }), way = P.map((_, i) => { const a = P[(i - 1 + m) % m], b = P[(i + 1) % m], l = Math.hypot(b[0] - a[0], b[2] - a[2]) || 1; return [(b[0] - a[0]) / l, (b[2] - a[2]) / l]; });
  // how fast they are: no faster than the bend allows, and braking begins early enough
  const bend = P.map((_, i) => { let t = 0, l = 0; for (let k = -4; k < 4; k++) { const a = way[(i + k + m) % m], b = way[(i + k + 1 + m) % m]; t += Math.atan2(a[0] * b[1] - a[1] * b[0], a[0] * b[0] + a[1] * b[1]); l += go[(i + k + m) % m]; } return Math.abs(t) / (l || 1); }), v = bend.map(b => Math.min(TOP, Math.sqrt(GRIP / Math.max(b, 1e-4)))), was = new Float64Array(m); for (let r = 0; r < 2; r++) for (let i = 0; i < m; i++) { const j = (i + 1) % m; v[j] = Math.min(v[j], Math.sqrt(v[i] ** 2 + 2 * PULL * go[i])); } was.set(v); for (let r = 0; r < 2; r++) for (let i = m - 1; i >= 0; i--) v[i] = Math.min(v[i], Math.sqrt(v[(i + 1) % m] ** 2 + 2 * BRAKE * go[i]));
  const slow = v.map((x, i) => { const j = (i + 1) % m; return Math.max(0, (x * x - v[j] ** 2) / (2 * go[i] * BRAKE)); }), hard = v.map((x, i) => Math.min(1, x * x * bend[i] / GRIP)), soft = (a, k) => a.map((_, i) => { let s = 0; for (let j = -k; j <= k; j++) s += a[(i + j + m) % m]; return s / (2 * k + 1); }); let s = 0; const far = go.map(g => (s += g) - g); return { P, way, far, all: s, brake: soft(slow, 5), corner: soft(hard, 4) }; }
// for every corner of asphalt and kerbs 16 bytes: metres to the right of the line, metres along it; how hard cars brake and corner there, trees nearby, whether all this is known; distances from the two edges in millimetres
export function wear(T, X, I, lines, trees) { const n = X.length / 8, buf = new ArrayBuffer(n * 16), f = new Float32Array(buf), b = new Uint8Array(buf), mm = new Uint16Array(buf), bank = new Map(), C = lines?.length ? curve(lines[0]) : null, G = new Map(), W = new Map(), put = (m, x, z, v) => { const q = Math.floor(x / CELL) * 65536 + Math.floor(z / CELL), l = m.get(q); if (l) l.push(v); else m.set(q, [v]); }, near = (m, x, z, r, go) => { const i = Math.floor(x / CELL), j = Math.floor(z / CELL); for (let a = -r; a <= r; a++) for (let c = -r; c <= r; c++) for (const v of m.get((i + a) * 65536 + j + c) ?? []) go(v); };
  if (!C) return { data: buf, all: 1 }; const { P, way, far, all } = C, m = P.length, scale = Math.max(1, Math.round(all / ROUND)) * ROUND / all; /* (patterns along the road meet at the start) */ P.forEach((p, i) => put(G, p[0], p[2], i)); for (const t of trees ?? []) put(W, t.at[0], t.at[2], t.at);
  // The two distances have to be interpolated separately: a single triangle often spans the full road.
  for (const e of T.course.edges) { const dx = e[3] - e[0], dz = e[5] - e[2], l = Math.hypot(dx, dz); if (l < 0.05) continue; const m = Math.ceil(l / CELL); for (let j = 0; j < m; j++) { const t = (j + 0.5) / m; put(bank, e[0] + t * dx, e[2] + t * dz, e); } }
  const margins = (x, y, z, w, v) => { let a = 900, b = 900; near(bank, x, z, 2, e => {
    const dx = e[3] - e[0], dz = e[5] - e[2], u = x - e[0], r = z - e[2], l = dx * dx + dz * dz, dot = w[0] * dx + w[1] * dz;
    if (dot * dot < l * 0.36) return; const t = Math.max(0, Math.min(1, (u * dx + r * dz) / l)); if (Math.abs(y - e[1] - t * (e[4] - e[1])) > 3) return;
    const d = (u - t * dx) ** 2 + (r - t * dz) ** 2; if (dot > 0) a = Math.min(a, d); else b = Math.min(b, d); });
    mm[v * 8 + 6] = Math.round(Math.sqrt(a) * 1000); mm[v * 8 + 7] = Math.round(Math.sqrt(b) * 1000); return Math.sqrt(Math.min(a, b)); };
  T.E.forEach((e, k) => { const c = T.classOf[k]; if (c !== 1 && c !== 2 && c !== 4) return; const done = new Set(); let first = null; for (let i = e.first; i < e.first + e.count; i++) { const v = I[i]; if (done.has(v)) continue; done.add(v); const x = X[v * 8], y = X[v * 8 + 1], z = X[v * 8 + 2]; let best = 1e9, at = -1; near(G, x, z, 2, j => { const p = P[j], d = (p[0] - x) ** 2 + (p[2] - z) ** 2; if (d < best && Math.abs(p[1] - y) < 4) { best = d; at = j; } }); if (c === 2) { // on grass, use the two floats for distance from the track and the width trampled bare
        const edge = at < 0 ? 30 : margins(x, y, z, way[at], v);
        f[v * 4] = edge; f[v * 4 + 1] = at < 0 ? 0 : 0.17 + 0.72 * C.corner[at] * Math.max(0, 1 - best / 22); continue; }
      if (at < 0) continue;
      // exactly: between the two points next to it
      let d = 1e9, side = 0, s = 0, j0 = at; for (const j of [(at - 1 + m) % m, at]) { const p = P[j], q = P[(j + 1) % m], dx = q[0] - p[0], dz = q[2] - p[2], l = dx * dx + dz * dz || 1, t = Math.max(0, Math.min(1, ((x - p[0]) * dx + (z - p[2]) * dz) / l)), ox = x - p[0] - dx * t, oz = z - p[2] - dz * t, o = Math.hypot(ox, oz); if (o < d) { d = o; const w = way[j], u = way[(j + 1) % m], wx = w[0] + (u[0] - w[0]) * t, wz = w[1] + (u[1] - w[1]) * t; side = Math.sign(oz * wx - ox * wz) || 1; s = far[j] + Math.sqrt(l) * t; j0 = j; } }
      if (T.course.is[k]) margins(x, y, z, way[j0], v);
      if (first === null) first = s; s += all * Math.round((first - s) / all); let wood = 0; if (c === 1) near(W, x, z, 2, a => { if (Math.hypot(a[0] - x, a[2] - z) < 26) wood++; }); f[v * 4] = side * d; f[v * 4 + 1] = s * scale; b.set([C.brake[j0] * 255, C.corner[j0] * 255, Math.min(1, wood / 9) * 255, d < 26 ? 255 : 0].map(Math.round), v * 16 + 8); } });
  return { data: buf, all }; }
// First pair of grid boxes (x,z), pitch, rows, slope in plan, and the last pair. At the back the cars stand closer together. The French tracks share a straight.
const france = [17.8, -4.5, 11.7, 3.75, 23.4, 9, 0, 0, -161.1, -2.1, -163.6, 2.87], england = [1.5, -2.8, -1.6, 3.15, 20.8, 8, 0.008, 0, -149.1, -4.57, -152.7, 1.9],
  spain = [-6, -13, -14, -7, 20, 10, 0.0167, 0, -186, -16.1, -194, -10.24], japan = [-6, -5, -11, 3.3, 23.8, 8, 0.008, 0, -161.1, -2.1, -163.5, 2.86];
const grids = { 6160: france, 1849: france, 1983: [29, -4.8, 22.5, 2.94, 20.8, 6, 0, 0, -75.1, -4.8, -81.8, 4.29], 1621: england, 1614: england, 2589: spain, 2141: spain, 1561: japan, 936: japan };
export function grid(gl, p, n) { if (!p.u.uGrid) return; gl.useProgram(p.p); gl.uniform4fv(p.u.uGrid, grids[n] ?? new Float32Array(12)); }
// the same for both looks. at: metres to the side and along; k: braking, cornering; px: size of a point across and along, metres
export const WEAR = `float cover(float a, float h, float px) { return clamp((h - a) / px + 0.5, 0.0, 1.0) * min(1.0, 2.0 * h / px + 0.15); }
// Two pulls of the paver along the edges. A ragged tar joint with a worn shoulder and a slight change of aggregate across it.
vec2 joint(vec2 bank, float d, float grain, float blot) {
  float x = min(bank.x, bank.y) - 3.65, px = max(fwidth(x), 0.002); if (d >= 68.0) return vec2(0.0);
  float fade = 1.0 - smoothstep(22.0, 68.0, d);
  x += 0.062 * blot + 0.024 * grain;
  float seam = cover(abs(x), 0.017, px) * (0.84 + grain * 0.6) + cover(abs(x), 0.078, px) * (0.24 + blot * 0.32);
  return vec2(seam, (1.0 - smoothstep(-0.035, 0.035, x)) * smoothstep(0.0, 1.0, x + 3.65)) * fade; }
// Open boxes, a short yellow reference for the front axle, and the start of two tyre marks. Paint belongs to the asphalt itself, also on a slope.
uniform vec4 uGrid[3];
vec3 boxes(vec2 p, float d) {
  vec4 row = uGrid[0], pitch = uGrid[1], last = uGrid[2]; vec2 px = max(fwidth(p), vec2(0.001));
  if (pitch.y == 0.0 || p.x > 40.0 || p.x < -205.0 || abs(p.y) > 20.0 || d > 95.0) return vec3(0);
  bool left = p.y - p.x * pitch.z < (row.y + row.w) * 0.5; vec2 first = left ? row.xy : row.zw, tail = left ? last.xy : last.zw;
  float i = clamp(floor((first.x - p.x) / pitch.x + 0.5), 0.0, pitch.y - 2.0);
  vec2 a = first - vec2(1.0, pitch.z) * (pitch.x * i); if (abs(p.x - tail.x) < abs(p.x - a.x)) a = tail;
  float x = p.x - a.x, y = abs(p.y - a.y - x * pitch.z), front = cover(abs(x - 2.75), 0.075, px.x) * cover(y, 1.41, px.y);
  float side = cover(abs(y - 1.35), 0.06, px.y) * cover(abs(x - 0.1), 2.65, px.x), tick = cover(abs(x - 1.42), 0.075, px.x) * cover(abs(y - 1.5), 0.24, px.y);
  float rubber = cover(abs(y - 0.79), 0.15, px.y) * smoothstep(-1.55, -1.05, x) * (1.0 - smoothstep(0.0, 6.0, x));
  return vec3(max(side, front), tick, rubber) * (1.0 - smoothstep(48.0, 95.0, d)); }
// marks of locked wheels: three layers of pieces of the road, in each a pair of marks, at random places, as often as cars brake there
float skids(vec2 at, vec2 k, vec2 px) { float m = max(k.x, k.y * 0.45); if (m <= 1e-4) return 0.0; float sum = 0.0, fine = 1.0 - smoothstep(0.008, 0.02, px.x); for (int i = 0; i < 4; i++) { float fi = float(i), L = 47.0 + 19.0 * fi, q = at.y / L + 0.37 * fi, c = floor(q), t = q - c, e = hash12(vec2(c + 113.0, 5.1 + 5.0 * fi)), much = smoothstep(e * 0.8, e * 0.8 + 0.25, m); if (much <= 0.0) continue;
    float a = hash12(vec2(c, 3.7 + 11.0 * fi)), b = hash12(vec2(c + 57.0, 1.3 + 7.0 * fi)), from = 0.04 + 0.4 * b, to = min(from + 0.18 + 0.45 * a, 0.97); if (t <= from || t >= to) continue;
    float x = (a - 0.5) * 3.6 + (t - from) * (b - 0.5) * 4.0 * (0.4 + k.y), u = abs(abs(at.x - x) - 0.77), w = 0.075 + 0.065 * b; if (u >= w + 2.0 * px.x) continue;
    float on = smoothstep(from, from + 0.06, t) * (1.0 - smoothstep(to - 0.02, to, t)), line = floor((u + 1.0) * 55.0); sum = max(sum, much * on * (0.35 + 0.65 * e) * cover(u, w, px.x) * mix(0.85, 0.55 + 0.45 * hash12(vec2(line, c)) + 0.2 * smoothstep(0.4, 0.9, u / w), fine) * (0.75 + 0.35 * sin(at.y * (0.5 + a) + e * 40.0) * sin(at.y * 0.23))); } return min(sum, 1.0); }
// how much rubber the many wheels have left; streak: 0 to 1, a pattern that runs along the road
float groove(vec2 at, vec2 k, float streak) { float a = abs(at.x), body = exp(-a * a / 6.5), feet = exp(-sq((a - 0.8) / 0.55)); return body * (0.6 + 0.4 * feet) * (0.5 + 0.5 * clamp(k.x + k.y, 0.0, 1.0)) * smoothstep(0.12, 0.72, streak + 0.12); }
// fallen leaves: one in some of the squares of 0.4 metres. q: place on the ground; result: how much of the point it covers, and its number
vec2 leaf(vec2 q, float often, float px) { vec2 c = floor(q / 0.4), f = q - (c + 0.5) * 0.4; float h = hash12(c), g = hash12(c + 71.0); if (h > often) return vec2(0.0); f += (vec2(g, hash12(c + 31.0)) - 0.5) * 0.26; float a = g * 40.0; f = vec2(f.x * cos(a) - f.y * sin(a), f.x * sin(a) + f.y * cos(a)); float l = 0.034 + 0.03 * fract(g * 17.0), w = l * 0.55 * (1.0 - sq(f.x / l) * 0.8) ; return vec2(abs(f.x) < l + px ? cover(abs(f.y), max(w, 0.001), px) : 0.0, g); }
`;
