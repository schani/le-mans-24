// Cameras for the choice of circuit and car (stage.js, scout.js).
export const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], unit = a => { const l = Math.hypot(...a) || 1; return a.map(v => v / l); };
// a camera: eye, direction, 1 / tan of half the opening upwards, width : height, how far the picture is moved on the film (x, y), near, far
export function camera({ eye, to, lens, aspect, shift = [0, 0], near, far }) { const f = unit(to), r = unit(cross(f, [0, 1, 0])), u = cross(r, f), a = lens / aspect, z = (far + near) / (near - far), w = 2 * far * near / (near - far), rows = [[...r.map(v => v * a), -dot(r, eye) * a], [...u.map(v => v * lens), -dot(u, eye) * lens], [...f.map(v => -v * z), dot(f, eye) * z + w], [...f, -dot(f, eye)]]; for (const k of [0, 1, 2, 3]) { rows[0][k] += shift[0] * rows[3][k]; rows[1][k] += shift[1] * rows[3][k]; }
  const m = new Float32Array(16); for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) m[j * 4 + i] = rows[i][j]; return { m, right: r, up: u, to: f, eye, project: p => { const v = rows.map(q => q[0] * p[0] + q[1] * p[1] + q[2] * p[2] + q[3]); return [v[0] / v[3], v[1] / v[3], v[3]]; } }; }
// ---- circuits
export const HIGH = 1.9; const PITCH = 0.66, LENS = 2.1; // how much higher than they are hills are drawn; how steeply the camera looks down; its lens
// The camera for a pose { turn, far, shift, start, strength, centre: [x, height, z], size }: the land bends down from "start" on, see scenery.js. by, back: a little to the side, a little further away
export function stand(q, aspect, by = 0, back = 0) { const turn = q.turn + by, f = [Math.sin(turn), Math.cos(turn)], d = q.far * (1 + back), to = [f[0] * Math.cos(PITCH), -Math.sin(PITCH), f[1] * Math.cos(PITCH)], [cx, low, cz] = q.centre, start = q.start + (cx * f[0] + cz * f[1]), cam = camera({ eye: [cx - to[0] * d, low * HIGH - to[1] * d, cz - to[2] * d], to, lens: LENS, aspect, shift: q.shift, near: d * 0.08, far: d * 6 });
  const bent = p => { const d = Math.max(0, p[0] * f[0] + p[2] * f[1] - start); return [p[0], p[1] * HIGH - q.strength * d * d, p[2]]; }, project = p => cam.project(bent(p)); return { cam, bend: [...f, start, q.strength], turn, project, skyline() { let top = -9; for (let d = 0; d < q.size * 3; d += q.size * 0.05) { const a = q.start + d, s = project([cx + f[0] * a, low, cz + f[1] * a]); if (s[2] > 0) top = Math.max(top, s[1]); } return top; } }; }
// Where the camera must stand so that the whole lap fills the free part of the picture, seen from its best side. free: [left, bottom, right, top], title: [right, bottom], horizon: all from -1 to 1
export function pose(c, aspect, free, title, horizon) { const line = c.line.filter((_, i) => i % 6 === 0), m = line.length, low = c.line.reduce((s, p) => s + p[1], 0) / c.line.length, [cx, cz] = c.centre, cp = Math.cos(PITCH), sp = Math.sin(PITCH), invA = LENS / aspect, size = c.size, stepD = size * 0.05, limD = size * 3, lx = new Float64Array(m), ly = new Float64Array(m), lz = new Float64Array(m), pa = new Float64Array(m), pr = new Float64Array(m);
  for (let k = 0; k < m; k++) { lx[k] = line[k][0] - cx; ly[k] = (line[k][1] - low) * HIGH; lz[k] = line[k][2] - cz; }
  let best;
  for (let n = 0; n < 32; n++) { const turn = n / 32 * 2 * Math.PI, fx = Math.sin(turn), fz = Math.cos(turn); let start = Infinity;
    for (let k = 0; k < m; k++) { const a = lx[k] * fx + lz[k] * fz; pa[k] = a; pr[k] = -lx[k] * fz + lz[k] * fx; if (a < start) start = a; }
    let far = size * 1.6, sx0 = 0, sy0 = 0, strength = 0, bx0, by0, bx1, by1, hidden = 0;
    for (let i = 0; i < 12; i++) { let a = 0, b = 6 / size;
      for (let j = 0; j < 12; j++) { strength = (a + b) * 0.5; let top = -9; for (let d = 0; d < limD; d += stepD) { const al = start + d, dd = strength * d * d, w = al * cp + far + sp * dd; if (w > 0) { const y = (al * sp - cp * dd) * LENS / w + sy0; if (y > top) top = y; } } if (top > horizon) a = strength; else b = strength; }
      bx0 = 9; by0 = 9; bx1 = -9; by1 = -9; hidden = 0;
      for (let k = 0; k < m; k++) { const dd = pa[k] > start ? pa[k] - start : 0, by = ly[k] - strength * dd * dd, w = pa[k] * cp - by * sp + far, x = pr[k] * invA / w + sx0, y = (pa[k] * sp + by * cp) * LENS / w + sy0; if (x < bx0) bx0 = x; if (x > bx1) bx1 = x; if (y < by0) by0 = y; if (y > by1) by1 = y; if (i === 11 && x < title[0] && y > title[1]) hidden++; }
      if (i === 11) break;
      const s = Math.max((bx1 - bx0) / (free[2] - free[0]), (by1 - by0) / (free[3] - free[1])); far *= 1 + (s - 1) * 0.8; sx0 += (free[0] + free[2] - bx0 - bx1) * 0.5; sy0 += (free[1] + free[3] - by0 - by1) * 0.5; }
    hidden /= m; const score = (bx1 - bx0) * (by1 - by0) * (1 - 3 * hidden) - far / size * 0.2;
    if (!best || score > best.score) best = { turn, far, shift: [sx0, sy0], strength, centre: [cx, low, cz], size, start, score, hidden }; } return best; }
