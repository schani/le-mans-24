// Reads models from the disc and makes them ready for drawing, for the choice of circuit and car, so that the pictures of stage.js never have to wait. In a worker of its own.
import { openDisc, openKept } from './disc.js'; import { openData } from './models.js'; import { circuit, lap } from './circuit.js'; import { prepare } from './scenery.js'; import { pose, HIGH } from './view.js';
let data, carMod; const pt2s = new Map(), loadCar = () => carMod ??= import('./car.js');
const files = (files, remote) => files.map(f => ({ name: f.name, size: f.size, read: remote ? async (o, n) => new Uint8Array(await (await fetch('/disc/' + encodeURIComponent(f.name), { headers: { Range: `bytes=${o}-${Math.min(f.size, o + n) - 1}` } })).arrayBuffer()) : async (o, n) => new Uint8Array(await f.slice(o, o + n).arrayBuffer()) }));
// a lap as a small drawing, turned so that it lies flat: points from -1 to 1 along its longer side
function small(line) {
  const n = Math.ceil(line.length / 5), px = new Float64Array(n), pz = new Float64Array(n);
  for (let i = 0, j = 0; i < line.length; i += 5, j++) { px[j] = line[i][0]; pz[j] = line[i][2]; }
  let bestScore = -1e9, bestC = 1, bestS = 0, bestLo0 = 0, bestLo1 = 0, bestHi0 = 0, bestHi1 = 0;
  for (let k = 0; k < 24; k++) {
    const a = k / 24 * 2 * Math.PI, c = Math.cos(a), s = Math.sin(a);
    let lo0 = 1e9, lo1 = 1e9, hi0 = -1e9, hi1 = -1e9, q01 = 0;
    for (let j = 0; j < n; j++) {
      const q0 = -pz[j] * c + px[j] * s, q1 = -(px[j] * c + pz[j] * s);
      if (j === 0) q01 = q1;
      if (q0 < lo0) lo0 = q0; if (q0 > hi0) hi0 = q0;
      if (q1 < lo1) lo1 = q1; if (q1 > hi1) hi1 = q1;
    }
    const w = hi0 - lo0, h = hi1 - lo1, score = w / h + 0.25 * ((q01 - lo1) / h);
    if (score > bestScore) { bestScore = score; bestC = c; bestS = s; bestLo0 = lo0; bestLo1 = lo1; bestHi0 = hi0; bestHi1 = hi1; }
  }
  const w = bestHi0 - bestLo0, h = bestHi1 - bestLo1, m0 = (bestLo0 + bestHi0) / 2, m1 = (bestLo1 + bestHi1) / 2, points = new Array(n);
  for (let j = 0; j < n; j++) points[j] = [(-pz[j] * bestC + px[j] * bestS - m0) / w * 2, (-(px[j] * bestC + pz[j] * bestS) - m1) / w * 2];
  return { wide: w / h, points };
}
const jobs = { async open({ source, tracks, first }) { pt2s.clear(); const l = files(source.files, source.remote); data = await openData(await (source.kept ? openKept(l[0], source.kept) : openDisc(l)));
    const pt2Reqs = tracks.map(p => data.load(p.toUpperCase() + '/GTPTRACK.PT2'));
    const firstVbin = first ? data.load(`${first.path.toUpperCase()}/MODEL/${first.model.toUpperCase()}.VBIN`) : null;
    const [rawPt2, v] = await Promise.all([Promise.all(pt2Reqs), firstVbin]);
    for (let i = 0; i < tracks.length; i++) if (rawPt2[i]) pt2s.set(tracks[i].toUpperCase(), rawPt2[i]);
    const maps = rawPt2.map(d => small(lap(d).line));
    let track = null;
    if (first && v) { const q = pt2s.get(first.path.toUpperCase()) ?? await data.load(first.path.toUpperCase() + '/GTPTRACK.PT2'), c = circuit(v, q), p = pose(c, first.aspect, ...first.room); track = { pose: p, line: c.line, ...prepare(c, p.turn, HIGH) }; }
    setTimeout(() => loadCar().catch(() => {}), 80);
    return { maps, track }; },
  async track({ path, model, aspect, room }) { const K = path.toUpperCase(), F = K + '/', qP = pt2s.get(K) ?? data.load(F + 'GTPTRACK.PT2'), [v, q] = await Promise.all([data.load(`${F}MODEL/${model.toUpperCase()}.VBIN`), qP]); if (q && !pt2s.has(K)) pt2s.set(K, q); const c = circuit(v, q), p = pose(c, aspect, ...room); return { pose: p, line: c.line, ...prepare(c, p.turn, HIGH) }; },
  async car({ info, whole }) { return (await loadCar()).car(data, info, whole); } };
// Priority queue: foreground track and hero car loads run before background prefetches and portraits.
const hi = [], lo = []; let runningLo = 0;
async function run(m) {
  try {
    const r = await jobs[m.job](m), vals = [...Object.values(r), ...(r.track ? Object.values(r.track) : []), ...(m.job === 'car' ? r.wheels.map(w => w.v) : [])], move = vals.filter(v => ArrayBuffer.isView(v)).map(v => v.buffer);
    postMessage({ id: m.id, r }, [...new Set(move)]);
  } catch (e) { postMessage({ id: m.id, error: e.message, stack: e.stack }); }
}
function drain() {
  while (hi.length) run(hi.shift());
  while (runningLo < 2 && lo.length && !hi.length) { runningLo++; run(lo.shift()).finally(() => { runningLo--; drain(); }); }
}
onmessage = ({ data: m }) => { if (m.low || (m.job === 'car' && !m.whole)) lo.push(m); else hi.push(m); drain(); };
