// The poster and the page take the same steps, including when a line appears or vanishes.
import assert from 'node:assert/strict';
import { settings, fields, turn, options } from '../web/settings.js';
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
s.graphics = 'poster'; assert.ok(has('time') && !has('weather')); assert.doesNotMatch(options(s).ini, /# weather/);
s.graphics = 'new'; assert.ok(has('weather')); s.time = '0';
for (let i = 0; i < 48; i++) { assert.equal(+s.time, i * 1800); assert.match(options(s).ini, new RegExp('m_secondsIntoDay ' + i * 1800 + '\\n')); turn(s, 'time', 1); }
assert.equal(s.time, '0'); turn(s, 'time', -1); assert.equal(s.time, '84600');
for (const kind of ['dry','damp','showers','rain','storm']) {
  const a = options(s).ini; assert.match(a, new RegExp('# weather ' + kind + ' \\d+')); assert.notEqual(a, options(s).ini); turn(s, 'weather', 1);
}
s.graphics = 'original'; assert.doesNotMatch(options(s).ini, /# weather/);
console.log('All hours, weather kinds, fresh seeds and graphics checked');
