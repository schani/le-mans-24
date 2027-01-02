// Disc data for the new simulation (engine/sim): carries raw bytes from DATA.ZIP to sim.wasm, plus track aero trim and INI parsing.
import { openData } from './models.js';
const td = new TextDecoder('latin1');
// Aero trim by circuit: 0 low drag (Le Mans) to 1 high downforce (Suzuka, technical circuits).
export const TRIM = { lemans: 0, bugatti: 0.9, brno: 0.95, donnington_s: 0.95, donnington: 0.9, catalunya_s: 0.95, catalunya: 0.85, suzuka_s: 0.95, suzuka_m: 0.95, suzuka: 1 };
export const trimOf = model => TRIM[(model ?? '').toLowerCase()] ?? 0.75;
export function parseIni(ini) {
  const s = typeof ini === 'string' ? ini : td.decode(ini), kv = {};
  for (const m of s.matchAll(/^\s*(m_\w+)\s+(\S+)/gm)) kv[m[1]] = m[2];
  const sim = /^\s*#\s*sim\s+(\S+)/m.exec(s)?.[1]?.toLowerCase() ?? 'original';
  const aids = /^\s*#\s*aids\s+(\S+)/m.exec(s)?.[1]?.toLowerCase() ?? 'auto';
  const bananas = /^\s*#\s*feel\s+bananas\b/m.test(s), arcade = bananas || /^\s*#\s*feel\s+arcade\b/m.test(s); // (bananas are arcade cars, and more)
  const manual = /^\s*#\s*gears\s+manual\b/m.test(s);
  const w = /^\s*#\s*weather\s+(\w+)(?:\s+(\d+))?/m.exec(s), weather = { kind: w?.[1] ?? 'dry', seed: +(w?.[2] ?? 1) };
  const day = +(/^\s*#\s*day\s+(\d+)/m.exec(s)?.[1] ?? weather.seed); // (which day: wind and air of the realistic simulation)
  return { weather, day, seconds: +(kv.m_secondsIntoDay ?? 43200), trackPath: kv.m_track1Path ?? '', trackModel: kv.m_track1ModelName ?? '', carPath: kv.m_carPath ?? '', carModel: kv.m_carModelName ?? '', raceType: +(kv.m_raceType ?? 2), laps: +(kv.m_raceLaps ?? 3), ai: +(kv.m_aiCars ?? 0), difficulty: +(kv.m_difficultyLevel ?? 2), sim, aids, manual, arcade, bananas };
}
const teams = t => {
  const map = new Map();
  for (const b of t.split('~StaticTeamData').slice(1)) {
    const r = Object.fromEntries([...b.matchAll(/^\s*(\w+)[ \t]+(?:"([^"]*)"|(\S+))/gm)].map(m => [m[1], m[2] ?? m[3]]));
    if (r.CarModel) map.set(r.CarModel.toLowerCase(), { path: r.CarPath, model: r.CarModel, cls: r.LeMansClass ?? 'GTP' });
  }
  return map;
};
export async function openSimData(disc) {
  const [data, teamBytes] = await Promise.all([openData(disc), disc.load('/TEAMS.TXT')]);
  const byModel = teams(td.decode(teamBytes)), physCache = new Map(), carCache = new Map(), trackCache = new Map(); let carsP = null;
  const load = async p => { const b = await data.load(p); if (!b) throw new Error('missing in DATA.ZIP: ' + p); return b; };
  return {
    data, teams: byModel, trim: trimOf,
    carClass: model => byModel.get((model ?? '').toLowerCase())?.cls ?? 'GTP',
    async track(trackPath, trackModel, playerClass = 'GTP') {
      const lineFile = playerClass === 'GTS' ? 'GTSTRACK.PT2' : 'GTPTRACK.PT2', key = `${trackPath}:${trackModel}:${lineFile}`;
      if (trackCache.has(key)) return trackCache.get(key);
      const p = Promise.all([load(`${trackPath}/${trackModel}.COLLISIONSCENE`), load(`${trackPath}/${lineFile}`)])
        .then(([collision, line]) => ({ collision, line, trim: trimOf(trackModel), lineFile }));
      if (trackCache.size >= 2) trackCache.delete(trackCache.keys().next().value);
      trackCache.set(key, p); return p;
    },
    async car(carPath, carModel) {
      const info = byModel.get((carModel ?? '').toLowerCase());
      const path = carPath || info?.path, model = carModel || info?.model;
      if (!path || !model) throw new Error('unknown car: ' + carModel);
      const ckey = `${path}:${model}`.toLowerCase();
      if (carCache.has(ckey)) return carCache.get(ckey);
      const p = (async () => {
        const txt = td.decode(await load(`${path}/${model}.TXT`)), m = txt.match(/physicsName\s+"([^"]+)"/i);
        if (!m) throw new Error('no physicsName in ' + `${path}/${model}.TXT`);
        const key = `CARS/VEHICLEPHYSICS/${m[1]}.TXT`.toUpperCase();
        let pp = physCache.get(key);
        if (!pp) physCache.set(key, pp = load(key));
        return { physics: await pp, name: model.toLowerCase(), cls: info?.cls ?? 'GTP', physFile: key };
      })();
      carCache.set(ckey, p);
      return p;
    },
    preloadCars() {
      return carsP ??= Promise.all([...byModel.values()].map(c => this.car(c.path, c.model).then(r => [r.name, r]))).then(list => new Map(list));
    },
    // Preloads track + all cars into a synchronous bundle so js_step can initialize sim.wasm without awaiting.
    async preload(trackPath, trackModel, playerModel) {
      const playerCls = byModel.get((playerModel ?? '').toLowerCase())?.cls ?? 'GTP';
      const [trk, cars] = await Promise.all([this.track(trackPath, trackModel, playerCls), this.preloadCars()]);
      return { track: trk, cars, car: name => cars.get((name ?? '').toLowerCase()) ?? cars.get((playerModel ?? '').toLowerCase()) };
    },
  };
}
