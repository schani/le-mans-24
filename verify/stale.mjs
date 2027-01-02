// stale.mjs: the browser keeps finished things of the posters next to the disc: outlines and landscapes (web/scout.js), the tables of circuits and cars (web/main.js, web/kept.js).
// Whoever changes how they are made must raise CACHE_VER (scout.js) or META_VER (kept.js), or players go on seeing the old ones. This test makes the same things
// and compares their fingerprint with the one written down here for the present number. After raising a number: add the new fingerprint (it is printed).
import fs from 'node:fs'; import crypto from 'node:crypto';
import { openDisc } from '../web/disc.js'; import { openData } from '../web/models.js'; import { circuit, lap } from '../web/circuit.js'; import { prepare } from '../web/scenery.js'; import { pose, HIGH } from '../web/view.js';
const KNOWN = { CACHE_VER: { 1: '0e9cf9a5647db693' }, META_VER: { 1: '51d456aab5644990' } };

const dir = process.env.DISC ?? (fs.readdirSync('.').some(f => /\.cue$/i.test(f)) ? '.' : '/home/schani/Work/le-mans-24');
const source = f => fs.readFileSync(new URL('../web/' + f, import.meta.url), 'utf8');
// the text of one thing in a module, from `from` to the next `to`: what the modules do not export is run or compared as text
const part = (file, from, to) => { const s = source(file), a = s.indexOf(from), b = s.indexOf(to, a); if (a < 0 || b < 0) throw new Error(`${file}: "${from}" not found, please adapt this test`); return s.slice(a, b + to.length); };
const disc = await openDisc(fs.readdirSync(dir).filter(f => /\.(cue|bin)$/i.test(f)).map(name => {
  const fd = fs.openSync(`${dir}/${name}`, 'r'), size = fs.fstatSync(fd).size;
  return { name, size, read(o, n) { const b = new Uint8Array(Math.max(0, Math.min(n, size - o))); return b.subarray(0, fs.readSync(fd, b, 0, b.length, o)); } };
}));
// numbers are rounded to four digits, so that another version of Node gives the same fingerprint
function put(h, v) {
  if (ArrayBuffer.isView(v)) { const k = v instanceof Float32Array || v instanceof Float64Array ? 1e4 : 1, o = new Float64Array(v.length); for (let i = 0; i < v.length; i++) o[i] = Math.round(v[i] * k) + 0; h.update(v.constructor.name + v.length).update(o); }
  else if (v && typeof v === 'object') for (const k of Object.keys(v).sort()) { h.update(k); put(h, v[k]); }
  else h.update(typeof v === 'number' ? String(Math.round(v * 1e4) + 0) : String(v));
}
const print = f => { const h = crypto.createHash('sha1'); f(h); return h.digest('hex').slice(0, 16); };

const records = new Function(part('worker.js', 'const records = ', '\n') + 'return records;')(), td = new TextDecoder('latin1');
const tables = { tracks: records(td.decode(await disc.load('/TRACKS.TXT')), 'lmTrackInfo'), cars: records(td.decode(await disc.load('/TEAMS.TXT')), 'StaticTeamData') };
const small = new Function(part('scout.js', 'function small(', '\n}') + '; return small;')(), data = await openData(disc), made = [];
for (const name of ['lemans', 'suzuka']) {
  const t = tables.tracks.find(t => t.TrackModel.toLowerCase() === name), F = t.TrackPath.toUpperCase() + '/';
  const q = await data.load(F + 'GTPTRACK.PT2'), v = await data.load(`${F}MODEL/${t.TrackModel.toUpperCase()}.VBIN`), c = circuit(v, q), p = pose(c, 16 / 9, [0.1, 0.9], [0.1, 0.3], 0.3);
  made.push({ map: small(lap(q).line), pose: p, line: c.line, ...prepare(c, p.turn, HIGH) });
}
const now = { CACHE_VER: print(h => put(h, made)), META_VER: print(h => put(h, tables)) }, number = { CACHE_VER: +/CACHE_VER = (\d+)/.exec(source('scout.js'))[1], META_VER: +/META_VER = (\d+)/.exec(source('kept.js'))[1] };
let bad = 0;
for (const k in now) { const want = KNOWN[k][number[k]], ok = want === now[k]; if (!ok) bad++; console.log(`${ok ? 'OK  ' : 'FAIL'} ${k} ${number[k]}: ${now[k]}${ok ? '' : want ? `, but ${want} is written down: raise ${k}` : ', not written down yet in KNOWN'}`); }
process.exit(bad ? 1 : 0);
