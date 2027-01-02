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
      else drive(r, { throttle: 0.4, handbrake: k < 214 ? 1 : 0 }); // a real hop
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

// ---- drift: hop, sideways law, sparks, boost, aborts, rain no-spin, and drift replay
{
  const flat = async (speed = 50, wet = 0) => {
    const sim = await openSim(wasm); sim.clear(8); sim.weather.style = 2; sim.weather.wet = wet;
    const c = B.cars.get('porsche64'); sim.car(0, c.physics, c.name, { trim: 1, fuel: 30 });
    sim.place(0, 0, 0, 0, 0, speed);
    return { sim, car: sim.cars[0], inp: sim.inputs[0], fun: sim.funs[0], hands: new Hands(), wet };
  };
  const step = (r, raw) => {
    r.hands.step({ steer: 0, throttle: 1, brake: 0, handbrake: 0, device: 1, ...raw }, r.car, r.inp, { aids: 'auto', maxSteer: 0.305433, lock: r.sim.lock(0), arcade: true, bananas: true, wet: r.wet });
    r.sim.step();
  };

  // Hop, drift side lock, sideways accel (in/mid/out), nose angle, sparks, exit, boost
  const r = await flat(50);
  for (let k = 0; k < 20; k++) step(r, { steer: 0, handbrake: 0 });
  const z0 = r.car.pos[2];
  let hopSteps = 0, maxHop = 0, maxZ = 0, hopYaw = 0, sideLocked = true, maxAng = 0, limDrift = 0;
  let gIn = 0, gMid = 0, gOut = 0, angIn = 0, angOut = 0, tBlue = -1, tOrange = -1;
  let exitSettled = 0, exitOver = 0, boostDur = 0, maxPush = 0;
  for (let k = 0; k < 540; k++) {
    const steer = k < 120 ? 1 : k < 210 ? 0 : k < 300 ? -1 : k < 360 ? 1 : 0;
    const hb = k < 360 ? 1 : 0;
    step(r, { steer, handbrake: hb });
    if (r.fun.hop > 0.001) { hopSteps++; maxHop = Math.max(maxHop, r.fun.hop); maxZ = Math.max(maxZ, r.car.pos[2] - z0); hopYaw = Math.max(hopYaw, Math.abs(r.car.omega_own[2])); }
    if (k >= 25 && k < 360) {
      if (r.fun.drift !== 1) sideLocked = false;
      maxAng = Math.max(maxAng, Math.abs(r.fun.angle) * 57.3);
      if (r.car.limiter > 0.5) limDrift++;
    }
    const gLat = (r.car.speed * Math.abs(r.car.omega_own[2])) / 9.80665;
    if (k === 115) { gIn = gLat; angIn = r.fun.angle * 57.3; }
    if (k === 205) gMid = gLat;
    if (k === 295) { gOut = gLat; angOut = r.fun.angle * 57.3; }
    if (r.fun.level >= 1 && tBlue < 0) tBlue = k / 120;
    if (r.fun.level >= 2 && tOrange < 0) tOrange = k / 120;
    if (k >= 360 && k < 420) {
      const a = r.fun.angle * 57.3;
      if (a < 0) exitOver = Math.min(exitOver, a);
      if (!exitSettled && Math.abs(a) < 2.0) exitSettled = (k - 360) / 120;
    }
    if (k >= 360 && r.fun.boost > 0) { boostDur++; maxPush = Math.max(maxPush, r.fun.push); if (r.car.limiter > 0.5) limDrift++; }
  }
  ok(hopSteps >= 14 && hopSteps <= 24 && maxHop >= 0.10 && maxHop <= 0.15 && Math.abs(maxZ - maxHop) < 0.02 && hopYaw < 0.05, 'drift hop', `${(hopSteps / 120).toFixed(2)}s ${(maxHop * 100).toFixed(1)}cm (z ${(maxZ * 100).toFixed(1)}cm)`);
  ok(sideLocked && gIn > 5.0 && gMid > 2.0 && gMid < 3.5 && gOut > 0.6 && gOut < 1.5 && angIn >= 28 && angIn <= 35 && angOut >= 18 && angOut <= 24 && maxAng <= 36 && limDrift === 0, 'drift law', `g=${gIn.toFixed(1)}/${gMid.toFixed(1)}/${gOut.toFixed(1)} ang=${angIn.toFixed(1)}/${angOut.toFixed(1)} lim=${limDrift}`);
  ok(tBlue > 0.65 && tBlue < 0.90 && tOrange > 1.7 && tOrange < 2.2 && boostDur >= 120 && maxPush > 0.9, 'drift sparks & boost', `lv1@${tBlue.toFixed(2)}s lv2@${tOrange.toFixed(2)}s dur=${(boostDur / 120).toFixed(2)}s`);
  ok(exitSettled > 0 && exitSettled <= 0.25 && exitOver > -3.5, 'drift exit', `settled=${exitSettled.toFixed(2)}s over=${exitOver.toFixed(1)}deg`);

  // Straight hop -> armed -> drift when stick moves later
  const r2 = await flat(35);
  for (let k = 0; k < 10; k++) step(r2, { steer: 0, handbrake: 0 });
  let hopped2 = 0, driftedAt = -1;
  for (let k = 0; k < 90; k++) {
    step(r2, { steer: k >= 40 ? -1 : 0, handbrake: 1 });
    if (r2.fun.hop > 0.01) hopped2++;
    if (r2.fun.drift !== 0 && driftedAt < 0) driftedAt = k;
  }
  ok(hopped2 >= 12 && driftedAt >= 40 && r2.fun.drift === -1, 'straight hop armed', `hop=${hopped2} drift@${driftedAt} side=${r2.fun.drift}`);

  // Low-speed abort gives no boost
  const r3 = await flat(24);
  for (let k = 0; k < 10; k++) step(r3, { steer: 0, handbrake: 0 });
  let gotLevel = 0, endedNoBoost = false;
  for (let k = 0; k < 240; k++) {
    step(r3, { steer: 1, throttle: 0, brake: k > 100 ? 1 : 0, handbrake: 1 });
    gotLevel = Math.max(gotLevel, r3.fun.level);
    if (k > 100 && r3.fun.drift === 0 && r3.fun.boost === 0) { endedNoBoost = true; break; }
  }
  ok(gotLevel >= 1 && endedNoBoost && r3.fun.boost === 0, 'low-speed abort', `lv=${gotLevel} boost=${r3.fun.boost}`);

  // Pink boost pushes past normal top speed with zero limiter
  const r4 = await flat(75);
  for (let k = 0; k < 120; k++) step(r4, { steer: 0, handbrake: 0 });
  const v0 = r4.car.speed;
  for (let k = 0; k < 640; k++) step(r4, { steer: k < 12 ? 1 : -1, handbrake: 1 });
  let vMax = 0, lim4 = 0, lv4 = r4.fun.level;
  for (let k = 0; k < 240; k++) { step(r4, { steer: 0, handbrake: 0 }); vMax = Math.max(vMax, r4.car.speed); if (r4.car.limiter > 0.5) lim4++; }
  ok(lv4 === 3 && vMax > v0 * 1.14 && lim4 === 0, 'pink top speed', `lv=${lv4} ${(v0 * 3.6).toFixed(0)}->${(vMax * 3.6).toFixed(0)} km/h lim=${lim4}`);

  // Rain hairpin full gas with keys (no drift): never spins
  const r5 = await flat(20, 1.0);
  let maxBeta = 0;
  for (let k = 0; k < 300; k++) {
    step(r5, { steer: k < 200 ? 1 : 0, throttle: 1, handbrake: 0, device: 2 });
    maxBeta = Math.max(maxBeta, Math.abs(Math.atan2(r5.car.speed_own[1], Math.max(r5.car.speed_own[0], 0.5))) * 57.3);
  }
  ok(maxBeta < 20 && r5.car.speed_own[0] > 10, 'rain hairpin keys', `maxBeta=${maxBeta.toFixed(1)}deg`);

  // Drift + boost replay determinism
  const r6 = await flat(45);
  const seq = k => ({ throttle: 1, steer: k < 120 ? 1 : k < 200 ? -1 : 0, handbrake: (k >= 20 && k < 140) || (k >= 180 && k < 260) ? 1 : 0 });
  for (let k = 0; k < 60; k++) step(r6, seq(k));
  const s0 = r6.sim.save(), h0 = r6.hands.save();
  for (let k = 60; k < 320; k++) step(r6, seq(k));
  const sa = r6.sim.save();
  r6.sim.restore(s0); r6.hands.restore(h0);
  for (let k = 60; k < 320; k++) step(r6, seq(k));
  const sb = r6.sim.save();
  ok(Buffer.compare(Buffer.from(sa), Buffer.from(sb)) === 0, 'drift replay', 'identical bits across hop, drift, ess and boost');
}

// ---- rivals: drift & boost at Suzuka, 24-car crowd never stands still > 2 s, and bit-exact replay
{
  const c0 = B.cars.get('porsche64');
  // 1. Solo rival drifts through Suzuka Turn 1 & Esses and earns drift boosts
  const sim1 = await openSim(wasm);
  sim1.clear(8); sim1.weather.style = 2;
  sim1.track(B.track.collision, B.track.line);
  sim1.car(0, c0.physics, c0.name, { trim: 1, fuel: 30 });
  const l0 = sim1.line(0, 0, 0);
  sim1.place(0, l0.x, l0.y, l0.z + 0.05, l0.heading, 50);
  sim1.inputs[0].mode = 3; sim1.inputs[0].skill = 0.8;
  let driftSteps = 0, maxLv = 0, driftBoosts = 0, prevB = 0;
  for (let k = 0; k < 120 * 22; k++) {
    sim1.step();
    const f = sim1.funs[0];
    if (f.drift !== 0) driftSteps++;
    if (f.level > maxLv) maxLv = f.level;
    if (f.boost > 0 && prevB <= 0 && f.boost_of >= 1 && f.boost_of <= 3) driftBoosts++;
    prevB = f.boost;
  }
  ok(driftSteps >= 240 && maxLv >= 1 && driftBoosts >= 1, 'rivals drift & boost', `drift=${(driftSteps / 120).toFixed(2)}s maxLv=${maxLv} boosts=${driftBoosts}`);

  // 2. 24-car Suzuka start + Turn 1 crowd: rocket starts, drifts, no car stands still > 2 s, and bit-exact replay
  const sim2 = await openSim(wasm);
  sim2.clear(8); sim2.weather.style = 2;
  sim2.track(B.track.collision, B.track.line);
  const walk = (from, dist) => {
    let q = { x: from.x, y: from.y, z: from.z, heading: from.heading };
    let rem = Math.abs(dist), sgn = dist >= 0 ? 1 : -1;
    while (rem > 0.1) {
      const d = Math.min(4.0, rem);
      const a = sim2.line(q.x + sgn * d * Math.cos(q.heading), q.y + sgn * d * Math.sin(q.heading), q.z);
      if (!a.found) break;
      q = { x: a.x, y: a.y, z: a.z, heading: a.heading };
      rem -= d;
    }
    return q;
  };
  const pole = walk(sim2.line(0, 0, 0), +160);
  for (let i = 0; i < 24; i++) {
    sim2.car(i, c0.physics, c0.name, { trim: 1, fuel: 40 });
    const row = Math.floor(i / 2), q = walk(pole, -(row * 8.0 + (i % 2) * 3.5));
    const side = (i % 2 === 0) ? 2.2 : -2.2, nx = -Math.sin(q.heading), ny = Math.cos(q.heading);
    sim2.place(i, q.x + side * nx, q.y + side * ny, q.z + 0.05, q.heading, 0);
    sim2.inputs[i].mode = 3; sim2.inputs[i].skill = 0.8;
  }
  const stuckCur = new Int32Array(24), stuckMax = new Int32Array(24);
  let rPerf = 0, rBurn = 0, packDrift = 0, packBoosts = 0;
  const pB = new Float64Array(24);
  let snap = null;
  for (let k = 0; k < 120 * 18; k++) {
    const rem = Math.max(0, (240 - k) / 120);
    for (let i = 0; i < 24; i++) sim2.inputs[i].lights = rem;
    sim2.step();
    const dtG = k - 240;
    if (dtG === 5) {
      for (let i = 0; i < 24; i++) {
        if (sim2.funs[i].start >= 0.85) rPerf++;
        else if (sim2.funs[i].start < -0.5) rBurn++;
      }
    }
    if (dtG > 0) {
      for (let i = 0; i < 24; i++) {
        const c = sim2.cars[i], f = sim2.funs[i];
        if (f.drift !== 0) packDrift++;
        if (f.boost > 0 && pB[i] <= 0 && f.boost_of >= 1 && f.boost_of <= 5) packBoosts++;
        pB[i] = f.boost;
        if (dtG > 240) {
          if (c.speed < 2.0) { stuckCur[i]++; if (stuckCur[i] > stuckMax[i]) stuckMax[i] = stuckCur[i]; }
          else stuckCur[i] = 0;
        }
      }
    }
    if (k === 120 * 15 - 1) snap = sim2.save();
  }
  const maxStuckSec = Math.max(...stuckMax) / 120;
  const sa = sim2.save();
  sim2.restore(snap);
  for (let k = 0; k < 120 * 3; k++) sim2.step();
  const sb = sim2.save();
  ok(rPerf >= 2 && rBurn >= 1 && packDrift > 0 && packBoosts >= 10 && maxStuckSec <= 2.0, 'rivals 24-car crowd', `starts=${rPerf}perf/${rBurn}burn boosts=${packBoosts} maxStuck=${maxStuckSec.toFixed(2)}s`);
  ok(Buffer.compare(Buffer.from(sa), Buffer.from(sb)) === 0, 'rivals replay', '24 mode-3 cars identical bits after restore');
}

// ---- noise: computed bananas audio and gamepad haptics (determinism, zero clipping, pause/reset silence, rate limit)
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
      fun.bounce = 0; fun.hop = (t >= 0.1 && t < 0.3) ? 0.12 * 4 * ((t - 0.1) / 0.2) * (1 - (t - 0.1) / 0.2) : 0;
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
  ok(a.sig === b.sig && a.badF === 0 && a.peak > 0.05 && a.peak < 0.8 && a.pauseRms < 1e-3, 'noise sound', `peak=${a.peak.toFixed(3)} pauseRms=${a.pauseRms.toExponential(1)}`);
  ok(a.orders > 5 && a.orders / 3.0 < 22 && a.maxS > 0.5 && a.maxW > 0.25, 'noise pad', `orders=${a.orders} (${(a.orders / 3).toFixed(1)}/s) strong=${a.maxS.toFixed(2)} weak=${a.maxW.toFixed(2)}`); }
process.exitCode = bad ? 1 : 0;
