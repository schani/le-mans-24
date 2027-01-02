// What racing leaves on the asphalt before the race begins: rubber where the cars drive, black marks of locked wheels where they brake, crumbs of rubber beside the line, fallen leaves under the trees, worn kerbs.
// Where the cars drive is no guess: the game has a line for its own drivers in its memory, points about 30 metres apart with the speed to have there (lines() in world.js), and that is where its cars really go.
const ROUND = 270, STEP = 4, CELL = 16, TOP = 88, BRAKE = 13, PULL = 5, GRIP = 17; // metres: length after which the patterns along the road begin again; distance of the points on the finished line; squares for looking them up; metres per second, and per second squared: braking, speeding up, and across in a corner
// a smooth line through the points (x, height, z, speed), all around: points every few metres with direction, metres so far, and how hard the cars brake and corner there, 0 to 1
export function curve(N) { const n = N.length >> 2; if (n < 8) return null;
  let m = 0; const counts = new Int32Array(n);
  for (let i = 0; i < n; i++) { const b = i * 4, c = ((i + 1) % n) * 4; m += counts[i] = Math.max(1, Math.round(Math.hypot(N[c] - N[b], N[c + 2] - N[b + 2]) / STEP)); }
  const P = new Array(m), px = new Float64Array(m), py = new Float64Array(m), pz = new Float64Array(m);
  for (let i = 0, p = 0; i < n; i++) {
    const a = ((i - 1 + n) % n) * 4, b = i * 4, c = ((i + 1) % n) * 4, d = ((i + 2) % n) * 4, cm = counts[i];
    const ax = N[a], ay = N[a + 1], az = N[a + 2], bx = N[b], by = N[b + 1], bz = N[b + 2], cx = N[c], cy = N[c + 1], cz = N[c + 2], dx = N[d], dy = N[d + 1], dz = N[d + 2];
    const c1x = cx - ax, c2x = 2 * ax - 5 * bx + 4 * cx - dx, c3x = 3 * bx - ax - 3 * cx + dx;
    const c1y = cy - ay, c2y = 2 * ay - 5 * by + 4 * cy - dy, c3y = 3 * by - ay - 3 * cy + dy;
    const c1z = cz - az, c2z = 2 * az - 5 * bz + 4 * cz - dz, c3z = 3 * bz - az - 3 * cz + dz;
    for (let j = 0; j < cm; j++, p++) { const u = j / cm, u2 = u * u, u3 = u2 * u; const x = 0.5 * (2 * bx + c1x * u + c2x * u2 + c3x * u3), y = 0.5 * (2 * by + c1y * u + c2y * u2 + c3y * u3), z = 0.5 * (2 * bz + c1z * u + c2z * u2 + c3z * u3); px[p] = x; py[p] = y; pz[p] = z; P[p] = [x, y, z]; }
  }
  const go = new Float64Array(m), wx = new Float64Array(m), wz = new Float64Array(m), way = new Array(m);
  for (let i = 0; i < m; i++) { const j = i + 1 < m ? i + 1 : 0; go[i] = Math.hypot(px[j] - px[i], pz[j] - pz[i]); const a = i > 0 ? i - 1 : m - 1, dx = px[j] - px[a], dz = pz[j] - pz[a], l = Math.hypot(dx, dz) || 1; wx[i] = dx / l; wz[i] = dz / l; way[i] = [wx[i], wz[i]]; }
  // how fast they are: no faster than the bend allows, and braking begins early enough
  const bend = new Float64Array(m), v = new Float64Array(m);
  for (let i = 0; i < m; i++) { let t = 0, l = 0; for (let k = -4; k < 4; k++) { const a = (i + k + m) % m, b = a + 1 < m ? a + 1 : 0; t += Math.atan2(wx[a] * wz[b] - wz[a] * wx[b], wx[a] * wx[b] + wz[a] * wz[b]); l += go[a]; } const bd = Math.abs(t) / (l || 1); bend[i] = bd; v[i] = Math.min(TOP, Math.sqrt(GRIP / Math.max(bd, 1e-4))); }
  for (let r = 0; r < 2; r++) for (let i = 0; i < m; i++) { const j = i + 1 < m ? i + 1 : 0; v[j] = Math.min(v[j], Math.sqrt(v[i] * v[i] + 2 * PULL * go[i])); }
  for (let r = 0; r < 2; r++) for (let i = m - 1; i >= 0; i--) { const j = i + 1 < m ? i + 1 : 0; v[i] = Math.min(v[i], Math.sqrt(v[j] * v[j] + 2 * BRAKE * go[i])); }
  const slow = new Float64Array(m), hard = new Float64Array(m), far = new Float64Array(m); let s = 0;
  for (let i = 0; i < m; i++) { const j = i + 1 < m ? i + 1 : 0, vi = v[i]; slow[i] = Math.max(0, (vi * vi - v[j] * v[j]) / (2 * go[i] * BRAKE)); hard[i] = Math.min(1, vi * vi * bend[i] / GRIP); far[i] = s; s += go[i]; }
  const soft = (a, k) => { const o = new Float64Array(m), d = 2 * k + 1; for (let i = 0; i < m; i++) { let sum = 0; for (let j = -k; j <= k; j++) sum += a[(i + j + m) % m]; o[i] = sum / d; } return o; };
  return { P, px, py, pz, way, wx, wz, far, all: s, brake: soft(slow, 5), corner: soft(hard, 4) }; }
// for every corner of asphalt and kerbs 16 bytes: metres to the right of the line, metres along it; how hard cars brake and corner there, trees nearby, whether all this is known; distances from the two edges in millimetres
export function wear(T, X, I, lines, trees) {
  const n = X.length / 8, buf = new ArrayBuffer(n * 16), f = new Float32Array(buf), b = new Uint8Array(buf), mm = new Uint16Array(buf);
  const C = lines?.length ? curve(lines[0]) : null; if (!C) return { data: buf, all: 1 };
  const { px, py, pz, wx, wz, far, all, brake, corner } = C, m = px.length, scale = Math.max(1, Math.round(all / ROUND)) * ROUND / all; /* (patterns along the road meet at the start) */
  const invC = 1 / CELL, G = new Map(), W = new Map(), bank = new Map();
  const put = (mp, x, z, v) => { const q = Math.floor(x * invC) * 65536 + Math.floor(z * invC), l = mp.get(q); if (l) l.push(v); else mp.set(q, [v]); };
  for (let i = 0; i < m; i++) put(G, px[i], pz[i], i);
  const nt = trees?.length ?? 0, tx = new Float64Array(nt), tz = new Float64Array(nt);
  for (let i = 0; i < nt; i++) { const a = trees[i].at; tx[i] = a[0]; tz[i] = a[2]; put(W, a[0], a[2], i); }
  // The two distances have to be interpolated separately: a single triangle often spans the full road.
  const edges = T.course.edges, ne = edges.length;
  const e0 = new Float64Array(ne), e1 = new Float64Array(ne), e2 = new Float64Array(ne), edx = new Float64Array(ne), edy = new Float64Array(ne), edz = new Float64Array(ne), el2 = new Float64Array(ne);
  for (let i = 0; i < ne; i++) {
    const e = edges[i], dx = e[3] - e[0], dz = e[5] - e[2], l = Math.hypot(dx, dz); if (l < 0.05) continue;
    e0[i] = e[0]; e1[i] = e[1]; e2[i] = e[2]; edx[i] = dx; edy[i] = e[4] - e[1]; edz[i] = dz; el2[i] = dx * dx + dz * dz;
    const cm = Math.ceil(l * invC); for (let j = 0; j < cm; j++) { const t = (j + 0.5) / cm; put(bank, e[0] + t * dx, e[2] + t * dz, i); }
  }
  const margins = (x, y, z, w0, w1, v) => {
    let a = 900, bm = 900; const ci = Math.floor(x * invC), cj = Math.floor(z * invC);
    for (let da = -2; da <= 2; da++) {
      const row = (ci + da) * 65536 + cj;
      for (let dc = -2; dc <= 2; dc++) {
        const list = bank.get(row + dc); if (!list) continue;
        for (let k = 0, L = list.length; k < L; k++) {
          const ei = list[k], dx = edx[ei], dz = edz[ei], l = el2[ei], dot = w0 * dx + w1 * dz;
          if (dot * dot < l * 0.36) continue;
          const u = x - e0[ei], r = z - e2[ei];
          let t = (u * dx + r * dz) / l; if (t < 0) t = 0; else if (t > 1) t = 1;
          if (Math.abs(y - e1[ei] - t * edy[ei]) > 3) continue;
          const ox = u - t * dx, oz = r - t * dz, d = ox * ox + oz * oz;
          if (dot > 0) { if (d < a) a = d; } else { if (d < bm) bm = d; }
        }
      }
    }
    mm[v * 8 + 6] = Math.round(Math.sqrt(a) * 1000); mm[v * 8 + 7] = Math.round(Math.sqrt(bm) * 1000);
    return Math.sqrt(a < bm ? a : bm);
  };
  const stamp = new Uint32Array(n), E = T.E, classOf = T.classOf, courseIs = T.course.is; let gen = 0;
  for (let k = 0, nE = E.length; k < nE; k++) {
    const c = classOf[k]; if (c !== 1 && c !== 2 && c !== 4) continue;
    const e = E[k], end = e.first + e.count, onCourse = courseIs[k]; gen++; let first = null;
    for (let i = e.first; i < end; i++) {
      const v = I[i]; if (stamp[v] === gen) continue; stamp[v] = gen;
      const v8 = v << 3, x = X[v8], y = X[v8 + 1], z = X[v8 + 2], ci = Math.floor(x * invC), cj = Math.floor(z * invC);
      let best = 1e9, at = -1;
      for (let da = -2; da <= 2; da++) {
        const row = (ci + da) * 65536 + cj;
        for (let dc = -2; dc <= 2; dc++) {
          const list = G.get(row + dc); if (!list) continue;
          for (let q = 0, L = list.length; q < L; q++) {
            const j = list[q], dx = px[j] - x, dz = pz[j] - z, d = dx * dx + dz * dz;
            if (d < best && Math.abs(py[j] - y) < 4) { best = d; at = j; }
          }
        }
      }
      if (c === 2) { // on grass, use the two floats for distance from the track and the width trampled bare
        const edge = at < 0 ? 30 : margins(x, y, z, wx[at], wz[at], v);
        f[v * 4] = edge; f[v * 4 + 1] = at < 0 ? 0 : 0.17 + 0.72 * corner[at] * Math.max(0, 1 - best / 22); continue;
      }
      if (at < 0) continue;
      // exactly: between the two points next to it
      let d = 1e9, side = 0, s = 0, j0 = at;
      for (let step = 0; step < 2; step++) {
        const j = step === 0 ? (at > 0 ? at - 1 : m - 1) : at, j1 = j + 1 < m ? j + 1 : 0;
        const dx = px[j1] - px[j], dz = pz[j1] - pz[j], l = dx * dx + dz * dz || 1;
        let t = ((x - px[j]) * dx + (z - pz[j]) * dz) / l; if (t < 0) t = 0; else if (t > 1) t = 1;
        const ox = x - px[j] - dx * t, oz = z - pz[j] - dz * t, o = Math.hypot(ox, oz);
        if (o < d) { d = o; const w0 = wx[j] + (wx[j1] - wx[j]) * t, w1 = wz[j] + (wz[j1] - wz[j]) * t; side = Math.sign(oz * w0 - ox * w1) || 1; s = far[j] + Math.sqrt(l) * t; j0 = j; }
      }
      if (onCourse) margins(x, y, z, wx[j0], wz[j0], v);
      if (first === null) first = s; s += all * Math.round((first - s) / all);
      let wood = 0;
      if (c === 1 && nt) {
        for (let da = -2; da <= 2; da++) {
          const row = (ci + da) * 65536 + cj;
          for (let dc = -2; dc <= 2; dc++) {
            const list = W.get(row + dc); if (!list) continue;
            for (let q = 0, L = list.length; q < L; q++) { const ti = list[q], dx = tx[ti] - x, dz = tz[ti] - z; if (dx * dx + dz * dz < 676) wood++; }
          }
        }
      }
      f[v * 4] = side * d; f[v * 4 + 1] = s * scale;
      const bq = v * 16 + 8; b[bq] = Math.round(brake[j0] * 255); b[bq + 1] = Math.round(corner[j0] * 255); b[bq + 2] = Math.round(Math.min(1, wood / 9) * 255); b[bq + 3] = d < 26 ? 255 : 0;
    }
  }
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
