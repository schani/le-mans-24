// DISC=... node verify/simstops.mjs: a click of the steering stick while racing and a real rescue, with traffic.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import zlib from 'node:zlib';
import { nodeDisc, root } from '../engine/node.mjs';
import { Engine } from '../web/engine.js';
import { openSim } from '../web/sim.js';
import { openSimData, parseIni } from '../web/simdata.js';
import { Bridge, DEVICE } from '../web/bridge.js';

const disc = await nodeDisc(), data = await openSimData(disc);
const read = name => fs.readFileSync(root + '/web/data/' + name);
const wasm = new WebAssembly.Module(zlib.gunzipSync(read('engine.wasm.gz'))), sinTable = new Uint32Array(read('sin.bin').buffer);
const text = '[LeMans24 - RC1]\nm_skipUI 1\nm_raceType 2\nm_raceLaps 2\nm_difficultyLevel 2\nm_secondsIntoDay 41400\nm_aiCars 3\nm_gridPosition 1\nm_track1Path tracks/suzuka\nm_track1ModelName suzuka\nm_carPath cars/porsche64\nm_carModelName porsche64\n# sim new\n# feel arcade\n';
const ini = parseIni(text), sim = await openSim(read('sim.wasm')), bundle = await data.preload(ini.trackPath, ini.trackModel, ini.carModel);
const br = new Bridge({ sim, bundle, ini }), done = new Error('done');
const e = await new Engine({
  wasm, sinTable, disc, overrides: { '/LEMANS.INI': new TextEncoder().encode(text) }, log() {},
  pad: () => ({ buttons: 0, rt: 255, lt: 0, x: 128, y: 128 }),
  step(game) {
    if (!br.attached && !br.attach(e, game)) return;
    const m = br.meta.find(m => m.isPlayer), c = sim.cars[m.slot];
    for (let k = 0; k < 4; k++) {
      const click = c.speed > 38;
      br.step120(e, game, { device: DEVICE.GAMEPAD, throttle: 1, steer: +click, rescue: +click });
      if (!click) continue;
      assert.ok(c.speed > 37 && !m.rescueCooldown, 'steering stick click reset a moving car');
      const speed = c.speed;
      sim.place(m.slot, ...c.pos, 0, 0);
      br.step120(e, game, { device: DEVICE.KEYBOARD, rescue: 1 });
      assert.ok(m.rescueCooldown && c.speed > 15 && c.speed < 23, 'stopped car did not rejoin at a rolling start');
      console.log('OK stick click', speed.toFixed(1), 'm/s, rescue', c.speed.toFixed(1), 'm/s');
      throw done;
    }
    br.applyToEngine(e, game);
    assert.ok(br.tick < 2400, 'did not reach test speed');
  },
}).init();
e.device.rtc = 0x5bf0c7e5;
try { e.run(); assert.fail('race ended early'); } catch (err) { if (err !== done) throw err; }

// At the Suzuka grid, brush the barrier, another Porsche and a cone. A square hit must still stop us.
for (const [kind, other] of [['wall', -1], ['car', 1], ['cone', -3], ['head-on', -1]]) {
  sim.clear(8); sim.weather.style = 1;
  sim.track(bundle.track.collision, bundle.track.line);
  const put = (slot, x, y, heading, speed) => {
    sim.car(slot, bundle.car('porsche64').physics, 'porsche64', { trim: 1 });
    sim.place(slot, x, y, 6, heading, speed);
    Object.assign(sim.inputs[slot], { throttle: 1, auto_clutch: 1, auto_gear: 1 });
  };
  const x = -71, y = 4.83, wall = y + sim.wall(x, y, 7, 0, 1);
  if (kind === 'cone') sim.cones([x + 6, y, sim.ground(x + 6, y, 7).z]);
  if (kind === 'car') put(1, x + 1, y + 2.5, 0, 48);
  put(0, x, kind === 'wall' ? wall - 1.6 : y, kind === 'head-on' ? Math.PI / 2 : kind === 'cone' ? 0 : 0.12, 50);
  let hit = false, min = Infinity;
  for (let k = 0; k < 45; k++) {
    sim.step(); min = Math.min(min, sim.cars[0].speed);
    for (let j = 0; j < sim.eventCount(); j++) if (sim.events[j].other === other) hit = true;
  }
  assert.ok(hit && (kind === 'head-on' ? min < 10 : min > 45), kind + ' minimum speed ' + min);
  console.log('OK', kind, min.toFixed(1), 'm/s');
}

// Grass at Suzuka and Donington also appears in the wall mesh, facing down.
// Catch the launch itself, before the car lands upside down and needs a rescue.
for (const [track, x, y, z, heading, speed] of [
  ['suzuka', 206, -161.5, -3.6, -2.71, 40],
  ['donnington', -195, -389.5, 63.45, 0, 40],
  ['donnington', -195, -389, 63.45, 0, 12],
]) {
  const tr = await data.track('tracks/' + track, track);
  for (const style of [0, 1]) {
    sim.clear(8); sim.weather.style = style; sim.track(tr.collision, tr.line);
    sim.car(0, bundle.car('porsche64').physics, 'porsche64', { trim: 1 });
    sim.place(0, x, y, z, heading, speed);
    Object.assign(sim.inputs[0], { throttle: 1, auto_clutch: 1, auto_gear: 1 });
    const c = sim.cars[0]; let rise = 0, min = Infinity;
    for (let k = 0; k < (speed === 12 ? 180 : 100); k++) {
      sim.step(); rise = Math.max(rise, c.vel[2]); min = Math.min(min, c.speed);
    }
    assert.ok(rise < 2 && min > 0.85 * speed, track + ' minimum speed ' + min + ', vertical speed ' + rise);
    console.log('OK', track, style, 'min', min.toFixed(1), 'm/s, up', rise.toFixed(1), 'm/s');
  }
}
