// The poster and the page take the same steps, including when a line appears or vanishes.
import assert from 'node:assert/strict';
globalThis.rain = true; const { settings, fields, turn, options } = await import('../web/settings.js');
const info = { tracks: ['lemans','brno'].map(TrackModel => ({ TrackPath: 'tracks/' + TrackModel, TrackModel })), cars: [{ CarPath: 'cars/a', CarModel: 'a' }] };
const s = settings(info, { graphics: 'poster', volume: '0.45', gears: 'manual', vibration: false, pads: { wheel: {} }, res: '2', ai: 3, grid: 21 });
const has = id => fields(s).concat(fields(s, true)).some(f => f.id === id);
assert.equal(s.grid, 4); assert.equal(s.volume, '0.45'); assert.equal(options(s).pack, false); assert.equal(options(s).lines, 960);
assert.match(options(s).ini, /# gears manual/); assert.ok(has('inks') && !has('aids')); assert.deepEqual(s.pads, { wheel: {} });
turn(s, 'sim', 1); assert.ok(has('aids')); turn(s, 'ai', -1); assert.equal(s.grid, 3);
turn(s, 'mode', 1); turn(s, 'mode', 1); assert.ok(!has('level') && !has('ai') && !has('grid')); assert.match(options(s).ini, /m_aiCars 0\nm_gridPosition 1/);
turn(s, 'graphics', 1); assert.ok(!has('inks') && !has('shape') && !has('rate') && !has('res'));
assert.ok(has('time')); s.track = 'tracks/brno brno'; assert.ok(!has('time'));
console.log('Saved settings, limits and conditional rows passed');
s.graphics = 'poster'; assert.ok(has('time') && has('weather')); assert.doesNotMatch(options(s).ini, /# weather/);
s.graphics = 'new'; assert.ok(has('weather')); s.time = '0';
for (let i = 0; i < 48; i++) { assert.equal(+s.time, i * 1800); assert.match(options(s).ini, new RegExp('m_secondsIntoDay ' + i * 1800 + '\\n')); turn(s, 'time', 1); }
assert.equal(s.time, '0'); turn(s, 'time', -1); assert.equal(s.time, '84600');
assert.doesNotMatch(options(s).ini, /# weather/); turn(s, 'weather', 1);
for (const kind of ['damp','showers','rain','storm']) {
  const a = options(s).ini; assert.match(a, new RegExp('# weather ' + kind + ' \\d+')); assert.notEqual(a, options(s).ini); turn(s, 'weather', 1);
}
s.graphics = 'original'; assert.doesNotMatch(options(s).ini, /# weather/);
console.log('All hours, weather kinds, fresh seeds and graphics checked');
for (const graphics of ['original','poster','new']) for (const sim of ['original','new','arcade']) {
  const v = settings(info, { graphics, sim, track: 'tracks/brno brno' });
  assert.ok(fields(v).some(f => f.id === 'weather')); assert.doesNotMatch(options(v).ini, /# weather/);
  for (let i = 0; i < 4; i++) {
    turn(v, 'weather', 1); assert.equal(v.graphics, 'new'); assert.equal(v.sim, sim === 'original' ? 'arcade' : sim);
    assert.match(options(v).ini, /# weather/); assert.match(options(v).ini, /# sim new/);
  }
  const back = settings(info, JSON.parse(JSON.stringify(v)));
  for (let i = 0; i < 4; i++) turn(back, 'weather', -1);
  assert.equal(back.graphics, graphics); assert.equal(back.sim, sim); assert.equal(back.weather, 'dry'); assert.doesNotMatch(options(back).ini, /# weather/);
  const manual = structuredClone(v); turn(manual, 'graphics', 1);
  assert.equal(manual.graphics, 'poster'); assert.equal(manual.weather, 'dry'); assert.doesNotMatch(options(manual).ini, /# weather/);
  while (v.sim !== 'original') turn(v, 'sim', -1);
  assert.equal(v.weather, 'dry'); assert.equal(v.graphics, 'new'); assert.doesNotMatch(options(v).ini, /# weather/);
}
console.log('Wet and dry round trips, reloads and overrides passed');
{ globalThis.rain = false; const dry = await import('../web/settings.js?dry'), v = dry.settings(info, { weather: 'storm', graphics: 'new', sim: 'arcade' }); assert.ok(!dry.fields(v).some(f => f.id === 'weather')); assert.equal(v.weather, 'dry'); assert.doesNotMatch(dry.options(v).ini, /# weather/); console.log('Without the line the track is dry'); }

// Feed the poster a clock without waiting for the next flash or needing a graphics card.
const { Race } = await import('../web/race.js'), { inksOf } = await import('../web/inks.js');
let frame;
const stage = { width: 1920, height: 1080, aspect: 16 / 9, W: 1920, H: 1080, info: info.tracks[0], target() {},
  screens: { car: { board() {}, inks: inksOf('miami'), parade: { draw(cars, f) { frame = f; } } } } };
const grid = new Race(stage); grid.own = {}; grid.since = 0;
for (const [weather, cover] of [['dry',0], ['showers',0], ['rain',1], ['storm',2]]) {
  stage.fields = [{ id: 'weather', value: weather }]; stage.reduced = false;
  grid.draw(2); assert.equal(frame.cover, cover); assert.equal(frame.flash, weather === 'storm' ? 0.14 : 0);
  grid.draw(2.5); assert.equal(frame.flash, 0);
  stage.reduced = true; grid.draw(7.6); assert.equal(frame.flash, 0);
}
console.log('Cloud cover and suppression of storm flashes passed');
