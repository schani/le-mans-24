// DISC=... node verify/simfun.mjs [sim.wasm]: bananas (SimWeather.style 2). The plan of the numbers that the pictures get, and that a moment can be brought back bit for bit
import fs from 'node:fs'; import { nodeDisc } from '../engine/node.mjs'; import { openSimData } from '../web/simdata.js'; import { openSim } from '../web/sim.js'; import { Hands, packSim, SIM_FUN_WORDS, SIM_FUN_OFF, SIM_SLOT_WORDS } from '../web/bridge.js'; import * as TA from '../web/ta.js';
let bad = 0; const ok = (good, what, more = '') => { console.log(`${good ? 'ok  ' : 'FAIL'} ${what} ${more}`); if (!good) bad++; };
ok(TA.SIM_FUN_WORDS === SIM_FUN_WORDS && TA.SIM_FUN_AT === SIM_FUN_OFF, 'plan', `${SIM_FUN_WORDS} words at ${SIM_FUN_OFF}`);
const D = await openSimData(await nodeDisc()), B = await D.preload('TRACKS/SUZUKA', 'suzuka', 'porsche64'), wasm = fs.readFileSync(process.argv[2] ?? 'web/data/sim.wasm');
export async function start(style = 2, at = [0, 0, 0], speed = 40) { const sim = await openSim(wasm); sim.clear(8); sim.weather.style = style; sim.track(B.track.collision, B.track.line); const c = B.cars.get('porsche64'); sim.car(0, c.physics, c.name, { trim: 1, fuel: 40 }); const l = sim.line(...at); sim.place(0, l.x, l.y, l.z, l.heading, speed); return { sim, car: sim.cars[0], inp: sim.inputs[0], fun: sim.funs[0], hands: new Hands() }; }
const drive = (r, raw) => { r.hands.step({ steer: 0, throttle: 0, brake: 0, handbrake: 0, device: 1, ...raw }, r.car, r.inp, { aids: 'auto', maxSteer: 0.305433, lock: r.sim.lock(0), arcade: true, bananas: true }); r.sim.step(); };
{ const r = await start(), script = k => ({ throttle: 1, steer: Math.sin(k / 40), handbrake: k % 300 > 120 ? 1 : 0 }); for (let k = 0; k < 400; k++) drive(r, script(k)); const t0 = r.sim.save(), h0 = r.hands.save(); for (let k = 400; k < 900; k++) drive(r, script(k)); const a = r.sim.save(); r.sim.restore(t0); r.hands.restore(h0); for (let k = 400; k < 900; k++) drive(r, script(k)); const b = r.sim.save();
  ok(Buffer.compare(Buffer.from(a), Buffer.from(b)) === 0, 'replay', 'the same bits after going back 500 steps');
  const f32 = new Float32Array(SIM_SLOT_WORDS), u32 = new Uint32Array(f32.buffer); packSim(r.sim, 1, [{ raceIdx: 0, carPtr: 0 }], f32, u32, 0, 1, 1); ok(u32[SIM_FUN_OFF] === SIM_FUN_WORDS && f32[SIM_FUN_OFF + 1 + 10 - 1] === Math.fround(r.fun.tow_car), 'packed', 'SimFun reaches the ring'); }
// jelly suspension: still at rest, signs right, GT wobbles higher and faster than a prototype, soft limits and no jump
{ const run = async (name, speed, fn) => { const sim = await openSim(wasm); sim.clear(8); sim.weather.style = 2; sim.track(B.track.collision, B.track.line); const c = B.cars.get(name); sim.car(0, c.physics, c.name, { trim: 1, fuel: 40 }); const l = sim.line(0, 0, 0); sim.place(0, l.x, l.y, l.z, l.heading, speed); return fn({ sim, car: sim.cars[0], inp: sim.inputs[0], fun: sim.funs[0], hands: new Hands() }); };
  const rest = await run('porsche64', 0, r => { r.inp.mode = 1; r.inp.brake = 1; r.inp.handbrake = 1; r.inp.gear = 0; r.inp.auto_clutch = 1; let m = 0; for (let k = 0; k < 180; k++) { r.sim.step(); const f = r.fun; m = Math.max(m, Math.abs(f.roll), Math.abs(f.pitch), Math.abs(f.heave), Math.abs(f.sway), Math.abs(f.surge), Math.abs(f.squash)); } return m; });
  ok(rest === 0, 'jelly rest', `max=${rest}`);
  const testCar = name => run(name, 45, r => { let mr = 0, mp = 0, mdr = 0, mds = 0, pr = 0, ps = 0, landSq = 0, swings = 0, ls = 0;
    for (let k = 0; k < 420; k++) {
      if (k < 120) drive(r, { throttle: 1, steer: 0.9 });
      else if (k < 210) drive(r, { throttle: 0, brake: 1 });
      else { const t = (k - 210) / 120; r.fun.hop = t < 0.25 ? 0.22 * 4 * (t / 0.25) * (1 - t / 0.25) : 0; drive(r, { throttle: 0.4 }); }
      const f = r.fun;
      if (k < 120) mr = Math.max(mr, f.roll);
      if (k >= 120 && k < 210) mp = Math.max(mp, f.pitch);
      if (k >= 240) { landSq = Math.max(landSq, f.squash); if (Math.abs(f.squash) > 0.015) { const s = Math.sign(f.squash); if (ls && s !== ls) swings++; ls = s; } }
      mdr = Math.max(mdr, Math.abs(f.roll - pr) * 120); mds = Math.max(mds, Math.abs(f.squash - ps) * 120); pr = f.roll; ps = f.squash;
    } return { mr, mp, mdr, mds, landSq, swings }; });
  const gt = await testCar('porsche64'), pr = await testCar('toyota3');
  ok(gt.mr > 0.12 && gt.mr < 0.28 && gt.mp > 0.08 && gt.mp < 0.16 && gt.landSq > 0.07 && gt.swings >= 2, 'jelly gt', `roll=${(gt.mr * 57.3).toFixed(1)}° pitch=${(gt.mp * 57.3).toFixed(1)}° sq=${(gt.landSq * 100).toFixed(1)}% swings=${gt.swings}`);
  ok(pr.mr > 0.08 && pr.mr < gt.mr && pr.landSq < gt.landSq * 0.85 && pr.mp < gt.mp * 0.92, 'jelly proto', `roll=${(pr.mr * 57.3).toFixed(1)}° < ${(gt.mr * 57.3).toFixed(1)}° sq=${(pr.landSq * 100).toFixed(1)}% < ${(gt.landSq * 100).toFixed(1)}%`);
  ok(gt.mdr < 3.6 && gt.mds < 2.6 && pr.mdr < 2.4, 'jelly smooth', `dRoll=${(gt.mdr * 57.3).toFixed(0)}°/s dSq=${(gt.mds * 100).toFixed(0)}%/s`); }
process.exitCode = bad ? 1 : 0;
