// The race poster and the settings sheet share the same values and limits.
import { CHOICE } from './inks.js';
import { usual, called } from './daytime.js';
import { KINDS } from './weather.js';
const WEATHER = globalThis.rain ?? false; // the line "Weather" comes with the wet look; until then only tests see it
const hours = Array.from({ length: 48 }, (_, i) => [String(i * 1800), String(i >> 1).padStart(2, '0') + ':' + (i % 2 ? '30' : '00')]);
const race = {
  mode: ['Type of race', '2', [['2','Race'], ['6','Practice with traffic'], ['1','Time trial']]],
  time: ['Start time', '41400', hours],
  weather: ['Weather', 'dry', Object.entries(KINDS).map(([kind, k]) => [kind, k.text])],
  graphics: ['Graphics', 'new', [['new', 'New'], ['poster', 'Poster'], ['original', 'Original']]],
  sim: ['Simulation', 'original', [['original', 'Original'], ['new', 'New, realistic'], ['arcade', 'New, arcade']]],
  laps: ['Laps', 3, 1, 99], ai: ['Opponents', 11, 0, 23], grid: ['Grid position', 12, 1, 24],
  level: ['Difficulty', '2', [['1', 'Normal'], ['2', 'Intermediate'], ['3', 'Hard']]],
  gears: ['Gears', 'auto', [['auto', 'Automatic'], ['manual', 'Manual']]],
  aids: ['Driving aids', 'auto', [['auto', 'Auto'], ['mild', 'Mild'], ['off', 'Off'], ['strong', 'Strong']]],
};
const sheet = {
  graphics: race.graphics,
  inks: ['Colours', 'track', [['track', 'By circuit'], ...CHOICE.map(c => [c.value, c.text])]],
  shape: ['Shape', 'wide', [['wide', 'Fills the window'], ['4:3', '4:3, as the original']]],
  res: ['Sharpness', 'max', [['max', 'As sharp as the screen'], ['1', '640 × 480'], ['2', '1280 × 960'], ['3', '1920 × 1440']]],
  rate: ['Frame rate', 'max', [['max', 'Smooth, as fast as the screen'], ['30', '30 per second']]],
  motors: ['Motor sound', 'original', [['original', 'Original'], ['simulated', 'Simulated']]],
  music: ['Music (M)', true, [[false, 'Off'], [true, 'On']]],
  volume: ['Volume', '0.8', 0, 1], vibration: ['Vibration', true, [[false, 'Off'], [true, 'On']]]
};
const all = { ...race, ...sheet }, max = (s, id) => id === 'grid' ? s.ai + 1 : all[id][3];
export const tracks = t => t.TrackPath + ' ' + t.TrackModel, cars = c => c.CarPath + ' ' + c.CarModel;
export function settings(info, s) {
  s.time ??= String(usual(s.track ?? info.tracks[0]));
  if (!s.graphics) delete s.res;
  for (const [id, [, initial, values]] of Object.entries(all)) {
    if (Array.isArray(values)) s[id] = values.find(([v]) => v === s[id])?.[0] ?? initial;
    else { const n = Math.max(values, Math.min(max(s, id), isFinite(s[id]) ? +s[id] : +initial)); s[id] = id === 'volume' ? String(n) : Math.round(n); }
  }
  if (!info.tracks.some(t => tracks(t) === s.track)) s.track = tracks(info.tracks[0]);
  s.car ??= 'cars/porsche70 porsche70';
  if (!info.cars.some(c => cars(c) === s.car)) s.car = cars(info.cars[0]);
  if (!WEATHER || s.graphics !== 'new' || s.sim === 'original') s.weather = 'dry';
  if (s.weather === 'dry') delete s.beforeRain;
  return s;
}
export function turn(s, id, d) {
  const values = all[id][2], { weather, graphics, sim } = s;
  if (id === 'time') s.time = String((+s.time + 86400 + d * 1800) % 86400);
  else if (Array.isArray(values)) s[id] = values[values.findIndex(([v]) => v === s[id]) + d]?.[0] ?? s[id];
  else if (id === 'volume') s.volume = String(Math.min(100, Math.max(0, Math.round(100 * s.volume) + d * 5)) / 100);
  else s[id] = Math.min(max(s, id), Math.max(values, s[id] + d));
  s.grid = Math.min(s.grid, s.ai + 1);
  // Only returning to Dry on the weather line undoes the automatic choice.
  if (WEATHER && id === 'weather' && s.weather !== 'dry') {
    if (weather === 'dry') s.beforeRain = { graphics, sim };
    s.graphics = 'new';
    if (sim === 'original') s.sim = 'arcade';
  } else if (id === 'weather' && s.beforeRain) {
    s.graphics = s.beforeRain.graphics; s.sim = s.beforeRain.sim;
  } else if (!WEATHER || s.graphics !== 'new' || s.sim === 'original') s.weather = 'dry';
  if (s.weather === 'dry') delete s.beforeRain;
  const before = { weather, graphics, sim };
  return Object.keys(before).filter(k => k !== id && s[k] !== before[k]);
}
export function fields(s, more = false) {
  const trial = s.mode === '1', modern = s.graphics !== 'original', show = { weather: WEATHER, ai: !trial, grid: !trial, level: !trial, aids: s.sim !== 'original', time: modern || /lemans /.test(s.track), inks: s.graphics === 'poster', shape: modern, res: modern, rate: modern };
  const rows = [];
  for (const [id, [label, , values]] of Object.entries(more ? sheet : race)) {
    if (show[id] === false) continue;
    const value = s[id], menu = Array.isArray(values), at = menu && values.findIndex(([v]) => v === value);
    if (id === 'time') rows.push({ id, label, value, text: values[at][1] + ' ' + called(s.track, +value) });
    else rows.push({ id, label, value, text: menu ? values[at][1] : id === 'volume' ? Math.round(value * 100) + '%' : String(value), first: menu ? !at : +value <= values, last: menu ? at === values.length - 1 : +value >= max(s, id) });
  }
  if (!more) rows.push({ id: 'settings', label: 'Settings', text: 'Open', first: true });
  return rows;
}
export function options(saved) {
  const { mode } = saved, [tp, tm] = saved.track.split(' '), [cp, cm] = saved.car.split(' ');
  const ini = ['[LeMans24 - RC1]', 'm_skipUI 1', `m_raceType ${mode}`, `m_raceLaps ${saved.laps}`, `m_aiCars ${mode === '1' ? 0 : saved.ai}`, `m_gridPosition ${mode === '1' ? 1 : saved.grid}`, `m_difficultyLevel ${saved.level}`, `m_secondsIntoDay ${saved.time}`, `m_track1Path ${tp}`, `m_track1ModelName ${tm}`, `m_carPath ${cp}`, `m_carModelName ${cm}`, ...WEATHER && saved.weather !== 'dry' && saved.graphics === 'new' && saved.sim !== 'original' ? ['# weather ' + saved.weather + ' ' + crypto.getRandomValues(new Uint32Array(1))[0]] : [], ...saved.gears === 'manual' ? ['# gears manual'] : [], ...saved.sim !== 'original' ? ['# sim new', ...saved.sim === 'arcade' ? ['# feel arcade'] : [], `# aids ${saved.aids}`] : [], ''].join('\n');
  const exact = saved.graphics === 'original'; return { ini, graphics: saved.graphics, options: { inks: saved.inks, exact }, exact, motors: saved.motors, wide: !exact && saved.shape !== '4:3', lines: saved.res === 'max' ? 0 : 480 * saved.res, pack: saved.vibration, ...(exact || saved.rate === '30') && { smooth: 1 } }; }
