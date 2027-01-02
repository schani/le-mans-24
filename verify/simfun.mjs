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
// bounce, never-stuck, slipstream and start
{
  const sim = await openSim(wasm), c0 = B.cars.get('porsche64'), upZ = q => 1 - 2 * (q[1] * q[1] + q[2] * q[2]);
  const wrap = a => { a = (a + Math.PI) % (2 * Math.PI); return a < 0 ? a + Math.PI : a - Math.PI; };
  const hOf = q => Math.atan2(2 * (q[1] * q[2] + q[0] * q[3]), 1 - 2 * (q[2] * q[2] + q[3] * q[3]));
  // 1. Shallow & steep wall bounce
  sim.clear(8); sim.weather.style = 2; sim.track(B.track.collision, B.track.line); sim.car(0, c0.physics, c0.name, { trim: 1, fuel: 40 });
  const l0 = sim.line(300, 0, 0), lx = -Math.sin(l0.heading), ly = Math.cos(l0.heading), dL = sim.wall(l0.x, l0.y, l0.z + 0.5, lx, ly, 30);
  const runWall = (deg, kmh) => {
    const rad = deg * Math.PI / 180, dist = Math.min(dL - 2.6, Math.max(2.6, (kmh / 3.6) * 0.08 * Math.sin(rad) + 1.8));
    sim.place(0, l0.x + lx * (dL - dist), l0.y + ly * (dL - dist), l0.z, l0.heading + rad, kmh / 3.6);
    Object.assign(sim.inputs[0], { mode: 1, throttle: 1, brake: 0, steer: 0, auto_gear: 1, auto_clutch: 1, lights: 0 });
    let hit = -1, v0 = 0, vA = 0, maxB = 0, hop = 0, err05 = 99;
    for (let k = 0; k < 160; k++) {
      const pv = sim.cars[0].speed; sim.step();
      if (hit < 0 && sim.funs[0].bounce > 0.8) { hit = k; v0 = pv; }
      if (hit >= 0) {
        maxB = Math.max(maxB, sim.funs[0].bounce);
        const g = sim.ground(sim.cars[0].pos[0], sim.cars[0].pos[1], sim.cars[0].pos[2] + 2);
        if (g.found) hop = Math.max(hop, sim.cars[0].pos[2] - g.z);
        if (k - hit === 6) vA = sim.cars[0].speed;
        if (k - hit === 60) { const cl = sim.line(...sim.cars[0].pos); err05 = Math.abs(wrap(hOf(sim.cars[0].q) - cl.heading)) * 57.3; }
      }
    }
    return { keep: v0 > 1 ? vA / v0 : 0, maxB, hop, err05 };
  };
  const sh = runWall(15, 180), st = runWall(90, 180);
  ok(sh.keep >= 0.90 && sh.maxB > 5 && st.hop > 0.12 && st.err05 < 20, 'bounce-wall', `15deg keep ${(sh.keep * 100).toFixed(0)}% b=${sh.maxB.toFixed(1)}, 90deg hop ${st.hop.toFixed(2)}m err@0.5s ${st.err05.toFixed(0)}deg`);
  // 2. Self-righting from upside down
  sim.place(0, l0.x, l0.y, l0.z, l0.heading, 0);
  sim.poses[0].pos.set([l0.x, l0.y, l0.z + 0.6]); sim.poses[0].q.set([0, 1, 0, 0]); sim.poses[0].vel.set([0, 0, 0]); sim.poses[0].omega.set([0, 0, 0]);
  sim.inputs[0].mode = 2; sim.step(); Object.assign(sim.inputs[0], { mode: 1, throttle: 1, auto_gear: 1, auto_clutch: 1 });
  let tUp = -1; for (let k = 0; k < 180; k++) { sim.step(); if (tUp < 0 && upZ(sim.cars[0].q) > 0.9) tUp = k / 120; }
  ok(tUp > 0 && tUp < 1.1, 'never-stuck-upright', `upside-down upright in ${tUp.toFixed(2)}s`);
  // 3. Slipstream charge, sling and lockout
  sim.car(1, c0.physics, c0.name, { trim: 1, fuel: 40 });
  const fx = Math.cos(l0.heading), fy = Math.sin(l0.heading);
  sim.place(1, l0.x + fx * 18, l0.y + fy * 18, l0.z, l0.heading, 45);
  sim.place(0, l0.x, l0.y, l0.z, l0.heading, 45);
  Object.assign(sim.inputs[0], { mode: 1, throttle: 0.6, brake: 0, auto_gear: 1, auto_clutch: 1, lights: 0 });
  Object.assign(sim.inputs[1], { mode: 1, throttle: 0.7, brake: 0, auto_gear: 1, auto_clutch: 1, lights: 0 });
  let slingT = -1, towCar = -1, locked = true;
  for (let k = 0; k < 240; k++) {
    sim.step(); const f = sim.funs[0];
    if (f.tow_car >= 0) towCar = f.tow_car;
    if (slingT < 0 && f.boost_of === 5 && f.boost > 0) slingT = k / 120;
    else if (slingT >= 0 && f.boost > 0.05 && f.tow > 0.01) locked = false;
  }
  ok(slingT > 1.0 && slingT < 1.5 && towCar === 1 && locked, 'slipstream', `slung at ${slingT.toFixed(2)}s behind car ${towCar} locked=${locked}`);
  // 4. Rocket start (best vs too early)
  const testStart = press => {
    sim.place(0, l0.x, l0.y, l0.z, l0.heading, 0); sim.inputs[1].mode = 0;
    let b0 = 0, of0 = 0, s0 = 0;
    for (let k = 0; k < 300; k++) {
      const rem = Math.max(0, (240 - k) / 120);
      Object.assign(sim.inputs[0], rem > 0
        ? { mode: 1, lights: rem, throttle: rem <= press ? 1 : 0, brake: 1, handbrake: 1, gear: 0, auto_gear: 0, auto_clutch: 1 }
        : { mode: 1, lights: 0, throttle: 1, brake: 0, handbrake: 0, gear: 1, auto_gear: 1, auto_clutch: 1 });
      sim.step(); if (k === 240) { b0 = sim.funs[0].boost; of0 = sim.funs[0].boost_of; s0 = sim.funs[0].start; }
    }
    return { b0, of0, s0 };
  };
  const sg = testStart(0.95), sb = testStart(1.8);
  ok(sg.of0 === 4 && sg.b0 > 1.7 && sg.s0 > 0.95 && sb.s0 === -1 && sb.b0 === 0, 'rocket-start', `best=${sg.b0.toFixed(2)}s(s=${sg.s0.toFixed(2)}) early=${sb.s0}`);
}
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
// noise: computed bananas audio and gamepad haptics (determinism, zero clipping, pause/reset silence, rate limit)
{ const { FunSound, FunTouch } = await import('../web/funsound.js');
  const mkC = () => ({ pos: [0, 0, 0], q: [1, 0, 0, 0], speed: 50, wheel: [0, 1, 2, 3].map(() => ({ travel_speed: 0, surface: 1, touching: 1 })) });
  const mkF = () => ({ drift: 0, angle: 0, hop: 0, charge: 0, level: 0, boost: 0, boost_of: 0, push: 0, tow: 0, tow_car: -1, start: 0, bounce: 0, bounce_x: 0, bounce_y: 0 });
  const runNoise = () => {
    const snd = new FunSound(), tch = new FunTouch(), car = mkC(), fun = mkF();
    snd.masterGain = 1;
    const sim = { cars: [car], funs: [fun] }, meta = [{ slot: 0, isPlayer: true }];
    const bL = new Float32Array(368), bR = new Float32Array(368), out = [];
    let peak = 0, badF = 0, orders = 0, maxS = 0, maxW = 0, pauseRms = 0, pauseN = 0;
    for (let k = 0; k < 360; k++) {
      const t = k / 120;
      fun.bounce = 0; fun.hop = (t >= 0.1 && t < 0.3) ? 0.2 * 4 * ((t - 0.1) / 0.2) * (1 - (t - 0.1) / 0.2) : 0;
      if (t >= 0.3 && t < 1.8) { fun.drift = 1; fun.charge = t - 0.3; fun.level = t >= 1.5 ? 3 : t >= 1.0 ? 2 : t >= 0.6 ? 1 : 0; }
      else { fun.drift = 0; fun.charge = 0; fun.level = 0; }
      if (t >= 1.8 && t < 2.4) { fun.boost = 2.4 - t; fun.boost_of = 3; fun.push = (2.4 - t) / 0.6; }
      else { fun.boost = 0; fun.boost_of = 0; fun.push = 0; }
      if (k === 180) { fun.bounce = 10; fun.bounce_y = 0.6; }
      const paused = t >= 2.5 && t < 2.8;
      snd.step(sim, meta, k, paused);
      snd.renderBlock(bL, bR, 368, false);
      if (!paused) { tch.step(car, fun); const o = tch.order(t * 1000); if (o) { orders++; maxS = Math.max(maxS, o[0]); maxW = Math.max(maxW, o[1]); } }
      else tch.still();
      for (let i = 0; i < 368; i++) {
        const l = bL[i], r = bR[i];
        if (!Number.isFinite(l) || !Number.isFinite(r)) badF++;
        peak = Math.max(peak, Math.abs(l), Math.abs(r));
        if (t >= 2.55 && t < 2.78) { pauseRms += l * l + r * r; pauseN += 2; }
      }
      out.push(bL[0], bR[100]);
    }
    return { peak, badF, orders, maxS, maxW, pauseRms: Math.sqrt(pauseRms / Math.max(1, pauseN)), sig: out.join(',') };
  };
  const a = runNoise(), b = runNoise();
  ok(a.sig === b.sig && a.badF === 0 && a.peak > 0.05 && a.peak < 0.7 && a.pauseRms < 1e-3, 'noise sound', `peak=${a.peak.toFixed(3)} pauseRms=${a.pauseRms.toExponential(1)}`);
  ok(a.orders > 5 && a.orders / 3.0 < 22 && a.maxS > 0.5 && a.maxW > 0.25, 'noise pad', `orders=${a.orders} (${(a.orders / 3).toFixed(1)}/s) strong=${a.maxS.toFixed(2)} weak=${a.maxW.toFixed(2)}`); }
process.exitCode = bad ? 1 : 0;
