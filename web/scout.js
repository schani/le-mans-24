// Reads models from the disc and makes them ready for drawing, for the choice of circuit and car, so that the pictures of stage.js never have to wait. In a worker of its own.
import { openDisc, openKept } from './disc.js'; import { openData } from './models.js'; import { circuit, lap } from './circuit.js'; import { prepare } from './scenery.js'; import { pose, HIGH } from './view.js'; import { car } from './car.js';
let data; const files = (files, remote) => files.map(f => ({ name: f.name, size: f.size, read: remote ? async (o, n) => new Uint8Array(await (await fetch('/disc/' + encodeURIComponent(f.name), { headers: { Range: `bytes=${o}-${Math.min(f.size, o + n) - 1}` } })).arrayBuffer()) : async (o, n) => new Uint8Array(await f.slice(o, o + n).arrayBuffer()) }));
// a lap as a small drawing, turned so that it lies flat: points from -1 to 1 along its longer side
function small(line) { let best; const P = line.filter((_, i) => i % 5 === 0); for (let k = 0; k < 24; k++) { const a = k / 24 * 2 * Math.PI, c = Math.cos(a), s = Math.sin(a), q = P.map(p => [-p[2] * c + p[0] * s, -(p[0] * c + p[2] * s)]), lo = [0, 1].map(i => Math.min(...q.map(v => v[i]))), hi = [0, 1].map(i => Math.max(...q.map(v => v[i]))), w = hi[0] - lo[0], h = hi[1] - lo[1], start = (q[0][1] - lo[1]) / h; const score = w / h + 0.25 * start; if (!best || score > best.score) best = { score, wide: w / h, points: q.map(v => [(v[0] - (lo[0] + hi[0]) / 2) / w * 2, (v[1] - (lo[1] + hi[1]) / 2) / w * 2]) }; } return { wide: best.wide, points: best.points }; }
const jobs = { async open({ source, tracks, first }) { const l = files(source.files, source.remote); data = await openData(await (source.kept ? openKept(l[0], source.kept) : openDisc(l)));
    const pt2s = tracks.map(p => data.load(p.toUpperCase() + '/GTPTRACK.PT2'));
    const firstVbin = first ? data.load(`${first.path.toUpperCase()}/MODEL/${first.model.toUpperCase()}.VBIN`) : null;
    const [rawPt2, v] = await Promise.all([Promise.all(pt2s), firstVbin]);
    const maps = rawPt2.map(d => small(lap(d).line));
    let track = null;
    if (first && v) { const qi = tracks.indexOf(first.path), q = qi >= 0 ? rawPt2[qi] : await data.load(first.path.toUpperCase() + '/GTPTRACK.PT2'), c = circuit(v, q), p = pose(c, first.aspect, ...first.room); track = { pose: p, line: c.line, ...prepare(c, p.turn, HIGH) }; }
    return { maps, track }; },
  async track({ path, model, aspect, room }) { const F = path.toUpperCase() + '/', [v, q] = await Promise.all([data.load(`${F}MODEL/${model.toUpperCase()}.VBIN`), data.load(F + 'GTPTRACK.PT2')]), c = circuit(v, q), p = pose(c, aspect, ...room); return { pose: p, line: c.line, ...prepare(c, p.turn, HIGH) }; },
  car: ({ info, whole }) => car(data, info, whole) };
onmessage = async ({ data: m }) => { try { const r = await jobs[m.job](m), vals = [...Object.values(r), ...(r.track ? Object.values(r.track) : []), ...(m.job === 'car' ? r.wheels.map(w => w.v) : [])], move = vals.filter(v => ArrayBuffer.isView(v)).map(v => v.buffer); postMessage({ id: m.id, r }, [...new Set(move)]); } catch (e) { postMessage({ id: m.id, error: e.message, stack: e.stack }); } };
