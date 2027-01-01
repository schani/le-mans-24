// DISC=... node verify/simwet.mjs. GRID=1 for a full storm lap with 24 cars on each track (slow), TRACK=lemans for one, ARC=1 for arcade, SIM=another sim.wasm.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { nodeDisc, root } from '../engine/node.mjs';
import { openSim } from '../web/sim.js';
import { openSimData, TRIM } from '../web/simdata.js';
import { Bridge } from '../web/bridge.js';
import { Showers } from '../web/showers.js';
import { depth, roadWeather } from '../web/weather.js';
const data = await openSimData(await nodeDisc()), sim = await openSim(fs.readFileSync(process.env.SIM ?? root + '/web/data/sim.wasm'));
const model = 'porsche64', car = await data.car(null, model), seed = 5;
sim.clear();
const storm = roadWeather(sim, { kind: 'storm', seed });
sim.car(0, car.physics, model);
for (const sky of [storm, roadWeather(sim, { kind: 'damp', seed })]) {
  sky.update(95);
  sim.step();
  for (let i = 0; i < 10000; i++) {
    const x = Math.sin(i) * 3511, z = Math.cos(i) * 2123, off = i % 82 / 10 - 4;
    assert.equal(sim.e.sim_depth(x, z, off), depth(sky.now, x, z, off));
  }
}
storm.update(0);
// Silent road, one bolt at 680 m. The sound starts two seconds after the flash.
{
  const rain = { sky: { seed, strikes: [{ t: 2, far: 680, turn: 0, seed }] }, now: { rain: 0 } };
  const sound = new Showers(rain), ring = new Int16Array(1470), e = { x: { sceneExtra: () => 0 }, f32: new Float32Array(20) };
  const bridge = { rain, sim: { cars: [{ speed: 0, pos: [0,0,0] }], e: { sim_water: () => 0 } }, meta: [{ isPlayer: true, slot: 0 }] };
  for (const clock of [479, 480]) {
    sound.mix(ring, 0, 735, { ...bridge, clock }, e);
    assert.equal(ring.some(Boolean), clock === 480);
  }
}
const peaks = [];
for (const cmp of [1, 2, 3, 4]) for (const speed of [60, 120, 180, 240, 300]) {
  sim.place(0, -80, 0, 0, 0, speed / 3.6); sim.service(0, -1, cmp);
  const peak = Array(9).fill(0);
  for (let i = 0; i < 360; i++) {
    sim.step();
    for (let w = 0; w < 4; w++) {
      const mm = Math.min(8, Math.floor(sim.e.sim_water(0, w, 0)));
      peak[mm] = Math.max(peak[mm], sim.e.sim_water(0, w, 1));
    }
  }
  peaks[cmp] ??= {}; peaks[cmp][speed] = peak;
  if (!process.env.GRID) console.log('tyre', cmp, speed, 'km/h, peak lift % by mm', peak.map(x => Math.round(x * 100)).join(' '));
}
for (let i = 1; i <= 4; i++) assert(peaks[i][60][4] < peaks[i][180][4] && peaks[i][180][4] < peaks[i][240][4]);
assert(peaks[1][180][4] > peaks[3][180][4] && peaks[3][180][4] > peaks[4][180][4]);
// Straight-line ABS braking through the same stretch of standing water.
if (!process.env.GRID) for (const kind of ['dry', 'rain', 'storm']) {
  const metres = [];
  for (let cmp = 1; cmp <= 4; cmp++) {
    sim.clear(); roadWeather(sim, { kind, seed });
    sim.car(0, car.physics, model, { trim: 1, fuel: 25 });
    sim.place(0, -80, 0, 0, 0, 50); sim.service(0, -1, cmp);
    Object.assign(sim.inputs[0], { mode: 1, brake: 1, abs: 1, auto_clutch: 1, auto_gear: 1 });
    let distance = 0;
    for (let k = 0; k < 1200 && sim.cars[0].speed > 50 / 3.6; k++) {
      sim.step(); distance += sim.cars[0].speed / 120;
    }
    assert(sim.cars[0].speed <= 50 / 3.6);
    metres.push(+distance.toFixed(1));
  }
  console.log(kind, '180 to 50 km/h, metres by compound', metres);
  if (kind === 'dry') assert(metres[0] < metres[2] && metres[2] < metres[3]);
  if (kind === 'rain') assert(metres[2] < metres[0]);
  if (kind === 'storm') assert(metres[3] < metres[0]);
}
for (const track of process.env.TRACK?.split(',') ?? Object.keys(TRIM)) {
  const b = await data.preload('TRACKS/' + track, track, model), { collision, line, trim } = b.track;
  const dv = new DataView(line.buffer, line.byteOffset, line.byteLength), start = 16 + 80 * dv.getInt32(20 + dv.getInt32(8, true) * 80, true);
  // The disc marks two columns of ten. Fit twelve rows between their ends
  // for a full field, keeping both columns clear of the verge.
  const positions = new TextDecoder().decode(await data.data.load('TRACKS/' + track + '/' + track + '_GRIDPOSITION.VTXT'));
  const grid = [...positions.matchAll(/Position:\s*\(([^)]+)\)/g)].map(m => m[1].trim().split(/\s+/).map(Number));
  function run(kind, n, steps) {
    sim.clear(); assert(sim.track(collision, line));
    const rain = roadWeather(sim, { kind, seed });
    sim.weather.style = +process.env.ARC || 0;
    const pole = [0,4,8].map(i => dv.getFloat32(start + i, true));
    for (let i = 0; i < n; i++) {
      const c = n > 1 ? [...b.cars.values()][i] : car;
      const row = Math.floor(i / 2) * 9 / 11, index = Math.floor(row) * 2 + i % 2;
      const xyz = n === 1 ? pole : grid[index].map((a, j) => a + ((grid[index + 2]?.[j] ?? a) - a) * (row % 1));
      const p = sim.line(...xyz);
      assert(sim.car(i, c.physics, c.name, { trim, fuel: 25 }));
      if (kind === 'showers') sim.service(i, -1, 3); // the fixed AI choice in bridge.js
      if (n === 1) sim.place(i, p.x, p.y, p.z, p.heading, 40);
      else sim.place(i, ...xyz, p.heading, 0);
      Object.assign(sim.inputs[i], { mode: 3, skill: 1 });
    }
    // As in Bridge.step120, a marshal moves a stranded opponent after
    // four seconds. No human on this grid, so no camera exclusion zone.
    const field = { sim, ini: { arcade: sim.weather.style > 0 }, rescues: 0, meta: Array.from({ length: n }, (_, slot) => ({ slot, stuckTicks: 0, rescueCooldown: 0 })) };
    const off = new Set(), hits = new Set(), prev = sim.cars.map(c => c.line_s), done = new Set(), away = new Set();
    let begin = performance.now(), k = 0;
    for (; k < steps; k++) {
      rain?.update(k / 120); sim.step();
      for (let i = 0; i < n; i++) {
        const c = sim.cars[i];
        if (done.has(i)) continue;
        if (c.hit > 4) hits.add(i);
        if (c.off_road >= 3) {
          if (process.env.TRACE && !off.has(i)) console.log('off', i, Math.round(k / 120), Math.round(c.line_s), Math.round(c.speed), c.hit);
          off.add(i);
        }
        if (c.line_s > 400 && c.line_s < 1500) away.add(i);
        if (away.has(i) && prev[i] - c.line_s > 1000) done.add(i);
        if (n > 1 && steps > 1000 && !process.env.NO_RESCUE) {
          const m = field.meta[i];
          if (m.rescueCooldown > 0) m.rescueCooldown--;
          else if (c.speed >= 1.5) m.stuckTicks = 0;
          else if (++m.stuckTicks >= 480) Bridge.prototype.rescueCar.call(field, m);
        }
        prev[i] = c.line_s;
      }
      if (done.size === n) break;
    }
    if (process.env.TRACE && n > 1) for (let i = 0; i < n; i++) if (!done.has(i)) console.log('unfinished', i, sim.cars[i].line_s, sim.cars[i].speed);
    const ms = (performance.now() - begin) / k;
    return { time: +(k / 120).toFixed(2), finished: done.size, off: off.size, hits: hits.size, rescues: field.rescues, ms: +ms.toFixed(4) };
  }
  if (process.env.GRID) {
    const result = run('storm', 24, track === 'lemans' ? 60000 : 33000);
    console.log(track, JSON.stringify(result));
    if (result.finished !== 24) process.exitCode = 1;
    continue;
  }
  if (track === 'suzuka' || process.env.BENCH) for (let i = 0; i < 3; i++) console.log('24 cars', run('dry', 24, 650).ms, run('storm', 24, 650).ms);
  for (const kind of process.env.KINDS?.split(',') ?? ['dry', 'damp', 'showers', 'rain', 'storm']) {
    const r = run(kind, 1, 48000);
    console.log(track, kind, JSON.stringify(r)); if (!r.finished) process.exitCode = 1;
  }
}
