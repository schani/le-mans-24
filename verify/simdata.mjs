// simdata.mjs: checks web/simdata.js across all tracks and cars on the disc (unpacked or KEPT=).
import fs from 'node:fs';
import { openDisc, openKept } from '../web/disc.js';
import { openSimData, parseIni, trimOf } from '../web/simdata.js';

const dir = process.env.DISC ?? (fs.existsSync('LEMANS.CUE') || fs.readdirSync('.').some(f => /\.cue$/i.test(f)) ? '.' : '/home/schani/Work/le-mans-24');
const disc = process.env.KEPT
  ? (() => { const d = fs.readFileSync(process.env.KEPT), n = d.readUInt32LE(d.length - 4); return openKept({ read: (o, n) => d.subarray(o, o + n) }, JSON.parse(d.subarray(d.length - 4 - n, d.length - 4))); })()
  : await openDisc(fs.readdirSync(dir).filter(f => /\.(cue|bin)$/i.test(f)).map(name => {
    const fd = fs.openSync(`${dir}/${name}`, 'r'), size = fs.statSync(`${dir}/${name}`).size;
    return { name, size, read(o, n) { const b = new Uint8Array(Math.max(0, Math.min(n, size - o))); const k = fs.readSync(fd, b, 0, b.length, o); return b.subarray(0, k); } };
  }));

const td = new TextDecoder('latin1');
const recs = (t, name) => t.split('~' + name).slice(1).map(b => Object.fromEntries([...b.matchAll(/^\s*(\w+)[ \t]+(?:"([^"]*)"|(\S+))/gm)].map(m => [m[1], m[2] ?? m[3]])));
const tracks = recs(td.decode(await disc.load('/TRACKS.TXT')), 'lmTrackInfo');
const cars = recs(td.decode(await disc.load('/TEAMS.TXT')), 'StaticTeamData');
const sd = await openSimData(disc);
const u32 = (b, o) => (b[o] | b[o + 1] << 8 | b[o + 2] << 16 | b[o + 3] << 24) >>> 0;

let fail = 0;
const check = (ok, label, detail) => { console.log(`${ok ? 'OK  ' : 'FAIL'} ${label}: ${detail}`); if (!ok) fail++; };

let trackOk = 0, totalColl = 0, totalLine = 0;
for (const t of tracks) {
  for (const cls of ['GTS', 'GTP']) {
    const r = await sd.track(t.TrackPath, t.TrackModel, cls);
    const fish = td.decode(r.collision.subarray(0, 4)) === 'FISH' && u32(r.collision, 4) === 107;
    const pt2 = u32(r.line, 0) === 0xc0cac01d && u32(r.line, 4) === 11;
    const wantLine = cls === 'GTS' ? 'GTSTRACK.PT2' : 'GTPTRACK.PT2';
    if (fish && pt2 && r.lineFile === wantLine && r.trim >= 0 && r.trim <= 1) trackOk++;
    totalColl += r.collision.length; totalLine += r.line.length;
  }
}
check(trackOk === tracks.length * 2, 'tracks', `${trackOk}/${tracks.length * 2} (coll ${(totalColl / 2e6).toFixed(2)} MB, lines ${(totalLine / 1e6).toFixed(2)} MB)`);
check(trimOf('lemans') === 0 && trimOf('suzuka') === 1, 'trim', `lemans=${trimOf('lemans')} suzuka=${trimOf('suzuka')}`);

let carOk = 0, uniquePhys = new Set();
for (const c of cars) {
  const a = await sd.car(c.CarPath, c.CarModel);
  const b = await sd.car('', c.CarModel);
  if (a.physics.length > 500 && a.physics === b.physics && a.name === c.CarModel.toLowerCase()) { carOk++; uniquePhys.add(a.physFile); }
}
check(carOk === cars.length, 'cars', `${carOk}/${cars.length} resolved, ${uniquePhys.size} unique physics files`);

const p = parseIni('[LeMans24 - RC1]\nm_raceType 2\nm_difficultyLevel 3\nm_track1Path tracks/suzuka\nm_track1ModelName suzuka\nm_carPath cars/porsche64\nm_carModelName porsche64\n# sim new\n# aids mild\n# gears manual\n');
check(p.sim === 'new' && p.aids === 'mild' && p.manual && p.difficulty === 3 && p.trackModel === 'suzuka' && p.carModel === 'porsche64' && !p.arcade && parseIni('# sim new\n# feel arcade\n').arcade, 'parseIni', JSON.stringify(p));

process.exit(fail ? 1 : 0);
