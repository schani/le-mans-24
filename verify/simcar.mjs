// Quantitative verification of the car simulation (engine/sim/) with real tyres and ground.
// Usage: node verify/simcar.mjs [path-to-sim.wasm]
import fs from 'node:fs';
import { performance } from 'node:perf_hooks';
import { nodeDisc, root } from '../engine/node.mjs';
import { openData } from '../web/models.js';
import { openSim } from '../web/sim.js';

const wasmPath = process.argv[2] ?? `${root}/build/sim.wasm`;
const wasmBytes = fs.readFileSync(wasmPath);
const disc = await nodeDisc();
const data = await openData(disc);
const td = new TextDecoder('latin1');

const loadText = async p => td.decode(await data.load(p));
const porscheTxt = await loadText('CARS/VEHICLEPHYSICS/PORSCHER.TXT');
const suzukaCol = await data.load('TRACKS/SUZUKA/SUZUKA.COLLISIONSCENE');
const suzukaLine = await data.load('TRACKS/SUZUKA/GTSTRACK.PT2');

let fails = 0;
function check(name, ok, detail) {
  console.log(`${ok ? 'PASS' : 'FAIL'} | ${name.padEnd(32)} | ${detail}`);
  if (!ok) fails++;
}

async function fresh(inner = 0) {
  const sim = await openSim(wasmBytes);
  sim.clear(inner);
  return sim;
}

const finiteCar = c => Number.isFinite(c.pos[0]) && Number.isFinite(c.pos[1]) && Number.isFinite(c.pos[2]) &&
  Number.isFinite(c.speed) && Number.isFinite(c.rpm) && Number.isFinite(c.wheel[0].load);

// 1. Static equilibrium, weight distribution & fuel CG shift
{
  const sim = await fresh(8);
  sim.car(0, porscheTxt, 'porsche64', { trim: 1.0, fuel: 37.5 });
  sim.place(0, 0, 0, 0, 0, 0);
  sim.inputs[0].brake = 1; sim.inputs[0].handbrake = 1;
  for (let i = 0; i < 600; i++) sim.step();
  const c = sim.cars[0];
  const fzF = c.wheel[0].load + c.wheel[1].load;
  const fzR = c.wheel[2].load + c.wheel[3].load;
  const fFrac = fzF / (fzF + fzR);
  const maxTravelMm = Math.max(...c.wheel.map(w => Math.abs(w.travel))) * 1000;
  const maxDz = Math.max(...c.wheel.map(w => Math.abs(w.travel_speed)));

  // Compare full (75 kg) vs empty (0 kg) fuel front weight fraction
  sim.e.sim_service(0, 75, 0);
  for (let i = 0; i < 240; i++) sim.step();
  const fFull = (c.wheel[0].load + c.wheel[1].load) / (c.wheel[0].load + c.wheel[1].load + c.wheel[2].load + c.wheel[3].load);
  sim.e.sim_service(0, 0, 0);
  for (let i = 0; i < 240; i++) sim.step();
  const fEmpty = (c.wheel[0].load + c.wheel[1].load) / (c.wheel[0].load + c.wheel[1].load + c.wheel[2].load + c.wheel[3].load);
  const shiftPct = (fFull - fEmpty) * 100;

  check('1. Static equilibrium', maxTravelMm < 4.0 && maxDz < 1e-3 && fFrac > 0.39 && fFrac < 0.42 && shiftPct > 2.0 && shiftPct < 4.5,
    `F=${(fFrac * 100).toFixed(2)}% (target ~40%), |z|=${maxTravelMm.toFixed(2)}mm, |dz|=${maxDz.toExponential(1)}, fuelShift=${shiftPct.toFixed(2)}%`);
}

// 2. Suzuka start slope (~4%) standstill in gear 0 with brake=1, handbrake=1, free-revving engine
{
  const sim = await fresh(8);
  const okTrack = sim.track(suzukaCol, suzukaLine);
  const ln = sim.line(0, 0, 0);
  // Find a point near s=0 on Suzuka start/finish straight
  const start = sim.line(ln.x, ln.y, ln.z);
  sim.car(0, porscheTxt, 'porsche64', { trim: 1.0, fuel: 25 });
  sim.place(0, start.x, start.y, start.z, start.heading, 0);
  const inp = sim.inputs[0];
  inp.gear = 0; inp.brake = 1; inp.handbrake = 1; inp.auto_gear = 0; inp.auto_clutch = 0; inp.throttle = 0;
  for (let i = 0; i < 240; i++) sim.step(); // settle 2s
  const p0 = [...sim.cars[0].pos];
  let maxRpm = 0, sawLimiter = 0;
  for (let i = 0; i < 960; i++) { // 8s: rev freely in neutral while held on slope
    inp.throttle = (i > 120 && i < 600) ? 1.0 : 0.0;
    sim.step();
    maxRpm = Math.max(maxRpm, sim.cars[0].rpm);
    if (sim.cars[0].limiter > 0.5) sawLimiter++;
  }
  const c = sim.cars[0];
  const driftMm = Math.hypot(c.pos[0] - p0[0], c.pos[1] - p0[1]) * 1000;
  const maxSpin = Math.max(...c.wheel.map(w => Math.abs(w.spin)));
  check('2. Suzuka slope hold + rev', okTrack === 1 && driftMm < 5.0 && c.speed < 0.005 && maxSpin < 1e-3 && maxRpm > 7000 && sawLimiter > 5,
    `slope=${(start.slope * 100).toFixed(1)}%, drift=${driftMm.toFixed(2)}mm, v=${c.speed.toExponential(1)}, maxRpm=${maxRpm.toFixed(0)}, limTicks=${sawLimiter}`);
}

// 3. Standing acceleration 0-100 & 0-200 km/h (Suzuka trim, 25 kg fuel)
{
  const sim = await fresh(8);
  sim.car(0, porscheTxt, 'porsche64', { trim: 1.0, fuel: 25 });
  sim.place(0, 0, 0, 0, 0, 0);
  const inp = sim.inputs[0];
  inp.auto_gear = 1; inp.auto_clutch = 1; inp.throttle = 1; inp.brake = 0;
  let t100 = 0, t200 = 0, shiftUpTicks = 0, maxBoost = 0;
  for (let i = 1; i <= 2400; i++) {
    sim.step();
    const c = sim.cars[0];
    const kmh = c.speed * 3.6;
    if (!t100 && kmh >= 100) t100 = i / 120;
    if (!t200 && kmh >= 200) t200 = i / 120;
    if (c.shifting > 0.5) shiftUpTicks++;
    if (c.boost > maxBoost) maxBoost = c.boost;
  }
  check('3. Accel 0-100 & 0-200 km/h', t100 >= 2.8 && t100 <= 4.3 && t200 >= 8.5 && t200 <= 12.5 && shiftUpTicks > 10 && maxBoost > 0.9,
    `0-100=${t100.toFixed(2)}s, 0-200=${t200.toFixed(2)}s, boost=${maxBoost.toFixed(2)}bar, shiftUpTicks=${shiftUpTicks}`);
}

// 4. Top speed (Le Mans trim=0 and Suzuka trim=1)
for (const [label, trim, lo, hi] of [['4a. Top speed Le Mans', 0.0, 285, 302], ['4b. Top speed Suzuka', 1.0, 276, 294]]) {
  const sim = await fresh(8);
  sim.car(0, porscheTxt, 'porsche64', { trim, fuel: 25 });
  sim.place(0, 0, 0, 0, 0, 40);
  const inp = sim.inputs[0];
  inp.auto_gear = 1; inp.auto_clutch = 1; inp.throttle = 1;
  for (let i = 0; i < 120 * 45; i++) sim.step();
  const c = sim.cars[0];
  const kmh = c.speed * 3.6;
  const kw = c.torque * (c.rpm * Math.PI / 30) / 1000;
  check(label, kmh >= lo && kmh <= hi,
    `Vmax=${kmh.toFixed(1)} km/h (g${c.gear} @ ${c.rpm.toFixed(0)} rpm, P=${kw.toFixed(0)} kW, drag=${c.drag.toFixed(0)} N, df=${(c.downforce_front + c.downforce_rear).toFixed(0)} N)`);
}

// 5. Braking 100-0 km/h & repeated-stop thermal fade
{
  const sim = await fresh(8);
  sim.car(0, porscheTxt, 'porsche64', { trim: 1.0, fuel: 25 });
  sim.place(0, 0, 0, 0, 0, 100 / 3.6);
  // Warm up brake discs slightly by placing at speed and doing one warm stop first, then fresh 100-0
  const inp = sim.inputs[0];
  inp.auto_gear = 1; inp.auto_clutch = 1; inp.throttle = 0; inp.brake = 0.85; inp.abs = 0.7;
  const x0 = sim.cars[0].pos[0];
  let maxPitchDeg = 0, tStop = 0;
  for (let i = 1; i <= 600; i++) {
    sim.step();
    const c = sim.cars[0];
    // Pitch nose-down angle from quaternion: asin(-2*(xz - wy))
    const q = c.q;
    const pitch = Math.asin(Math.max(-1, Math.min(1, 2 * (q[0] * q[2] - q[1] * q[3])))) * 180 / Math.PI;
    if (pitch > maxPitchDeg) maxPitchDeg = pitch;
    if (c.speed < 0.2) { tStop = i / 120; break; }
  }
  const dist100 = sim.cars[0].pos[0] - x0;

  // Continuous heat test: 6 hard stops from 250 -> 40 km/h
  sim.place(0, 0, 0, 0, 0, 250 / 3.6);
  let maxBrakeT = 0;
  for (let cyc = 0; cyc < 6; cyc++) {
    inp.throttle = 0; inp.brake = 0.95; inp.abs = 0.8;
    for (let i = 0; i < 420 && sim.cars[0].speed > 12; i++) { sim.step(); maxBrakeT = Math.max(maxBrakeT, sim.cars[0].wheel[0].brake_temp); }
    inp.brake = 0; inp.throttle = 1;
    for (let i = 0; i < 1200 && sim.cars[0].speed < 69; i++) sim.step();
  }
  // Now measure hot 100-0 stop
  inp.brake = 0; inp.throttle = 0;
  while (sim.cars[0].speed > 100 / 3.6 + 0.5) { inp.brake = 0.15; sim.step(); }
  const xHot0 = sim.cars[0].pos[0], tHot = sim.cars[0].wheel[0].brake_temp;
  inp.brake = 0.85; inp.abs = 0.7;
  for (let i = 0; i < 600 && sim.cars[0].speed > 0.2; i++) sim.step();
  const distHot = sim.cars[0].pos[0] - xHot0;

  check('5. Braking 100-0 & thermal', dist100 >= 23.0 && dist100 <= 32.0 && maxPitchDeg > 0.6 && maxPitchDeg < 3.5 && maxBrakeT > 550 && distHot > dist100,
    `100-0=${dist100.toFixed(1)}m (${tStop.toFixed(2)}s), dive=${maxPitchDeg.toFixed(2)}deg, peakT=${maxBrakeT.toFixed(0)}C, hotT=${tHot.toFixed(0)}C hotDist=${distHot.toFixed(1)}m`);
}

// 6. Steady cornering at 50 & 200 km/h with and without downforce
async function measureSkidpad(vKmh, withAero) {
  const sim = await fresh(8);
  sim.weather.density = withAero ? 1.2 : 0.0;
  sim.car(0, porscheTxt, 'porsche64', { trim: 1.0, fuel: 25 });
  const vTgt = vKmh / 3.6;
  sim.place(0, 0, 0, 0, 0, vTgt);
  const inp = sim.inputs[0];
  inp.auto_gear = 1; inp.auto_clutch = 1; inp.tc = 0.5;
  // Ramp steer smoothly up to find peak sustained lateral g at target speed
  let bestG = 0, rollAtBest = 0, steerAtBest = 0;
  for (let step = 0; step < 120 * 12; step++) {
    const c = sim.cars[0];
    const vErr = vTgt - c.speed;
    inp.throttle = Math.max(0, Math.min(1, 0.35 + vErr * 0.5));
    inp.brake = Math.max(0, Math.min(1, -vErr * 0.15));
    // Slow steer ramp; cap if yaw rate spikes (spin)
    const maxSteer = vKmh < 100 ? 0.55 : 0.22;
    const ramp = Math.min(1, step / (120 * 9));
    inp.steer = ramp * maxSteer;
    sim.step();
    const slipBody = Math.abs(Math.atan2(c.speed_own[1], Math.max(c.speed_own[0], 1)));
    if (step > 120 && slipBody < 0.14 && Math.abs(c.speed - vTgt) < 3.0) {
      const ayG = c.accel[1] / 9.80665;
      if (ayG > bestG) {
        bestG = ayG;
        const q = c.q;
        rollAtBest = Math.atan2(2 * (q[0] * q[1] + q[2] * q[3]), 1 - 2 * (q[1] * q[1] + q[2] * q[2])) * 180 / Math.PI;
        steerAtBest = inp.steer;
      }
    }
    if (slipBody > 0.35) break;
  }
  return { bestG, rollAtBest, steerAtBest };
}
{
  const s50off = await measureSkidpad(50, false);
  const s50on  = await measureSkidpad(50, true);
  const s200off = await measureSkidpad(200, false);
  const s200on  = await measureSkidpad(200, true);
  const diff50 = Math.abs(s50on.bestG - s50off.bestG) / Math.max(s50off.bestG, 0.1);
  const gain200 = (s200on.bestG - s200off.bestG) / Math.max(s200off.bestG, 0.1);
  check('6. Steady cornering 50 & 200',
    s50off.bestG > 1.25 && s50off.bestG < 1.75 && diff50 < 0.06 &&
    s200off.bestG > 1.20 && s200on.bestG > s200off.bestG + 0.15 && gain200 > 0.12 && Math.abs(s200on.rollAtBest) > 0.8 && Math.abs(s200on.rollAtBest) < 4.0,
    `50: ${s50off.bestG.toFixed(2)}g -> ${s50on.bestG.toFixed(2)}g (DF), 200: ${s200off.bestG.toFixed(2)}g -> ${s200on.bestG.toFixed(2)}g (+${(gain200 * 100).toFixed(1)}%), roll=${s200on.rollAtBest.toFixed(2)}deg`);
}

// 7. Step steer (ISO 7401 at 100 km/h)
{
  const sim = await fresh(8);
  sim.car(0, porscheTxt, 'porsche64', { trim: 1.0, fuel: 25 });
  const v0 = 100 / 3.6;
  sim.place(0, 0, 0, 0, 0, v0);
  const inp = sim.inputs[0];
  inp.auto_gear = 1; inp.auto_clutch = 1;
  for (let i = 0; i < 60; i++) { inp.throttle = 0.18; sim.step(); }
  const yawHist = [];
  let steerTrq = 0;
  for (let i = 0; i < 300; i++) {
    inp.throttle = Math.max(0, Math.min(1, 0.20 + (v0 - sim.cars[0].speed) * 0.2));
    inp.steer = Math.min(1, i / 12) * 0.085; // 0.1 s ramp to moderate corner (~0.6g)
    sim.step();
    yawHist.push(sim.cars[0].omega_own[2]);
    if (i === 180) steerTrq = sim.cars[0].steer_torque;
  }
  const ssYaw = yawHist.slice(220, 290).reduce((a, b) => a + b, 0) / 70;
  const peakYaw = Math.max(...yawHist);
  const riseIdx = yawHist.findIndex(y => y >= 0.9 * ssYaw);
  const riseT = riseIdx / 120;
  const overshoot = (peakYaw - ssYaw) / Math.max(ssYaw, 1e-4) * 100;
  const aySteady = sim.cars[0].accel[1] / 9.80665;
  check('7. Step steer (100 km/h)', ssYaw > 0.15 && riseT > 0.05 && riseT < 0.35 && overshoot > -2 && overshoot < 35 && steerTrq < -0.5,
    `ay=${aySteady.toFixed(2)}g, yaw_ss=${ssYaw.toFixed(3)} rad/s, t90=${riseT.toFixed(3)}s, overshoot=${overshoot.toFixed(1)}%, FFB=${steerTrq.toFixed(1)} Nm`);
}

// 8. Coast-down 200 -> 50 km/h in neutral vs analytical ODE
{
  const sim = await fresh(8);
  sim.car(0, porscheTxt, 'porsche64', { trim: 0.0, fuel: 25 });
  sim.place(0, 0, 0, 0, 0, 200 / 3.6);
  const inp = sim.inputs[0];
  inp.auto_gear = 0; inp.auto_clutch = 0; inp.gear = 0; inp.clutch = 1; inp.throttle = 0; inp.brake = 0;
  // Wait 0.5 s for shift to neutral
  for (let i = 0; i < 60; i++) sim.step();
  const c0 = sim.cars[0];
  const vStart = c0.speed;
  const mEff = c0.mass + 2 * (1.15 / (0.325 * 0.325) + 1.40 / (0.340 * 0.340));
  // Measure initial aero drag coefficient k2 = drag / v^2 and crr from wheel loads
  const k2_aero = c0.drag / (vStart * vStart);
  const clA_half_rho = (c0.downforce_front + c0.downforce_rear) / (vStart * vStart);
  const crr = 0.014;
  const c0_rr = crr * c0.mass * 9.80665;
  const c2_tot = k2_aero + crr * clA_half_rho;

  let vAna = vStart, maxErr = 0, tCoast = 0;
  const dt = 1 / 120;
  while (sim.cars[0].speed > 50 / 3.6 && tCoast < 140) {
    sim.step();
    vAna -= ((c0_rr + c2_tot * vAna * vAna) / mEff) * dt;
    tCoast += dt;
    const err = Math.abs(sim.cars[0].speed - vAna) / vStart;
    if (err > maxErr) maxErr = err;
  }
  check('8. Coast-down 200->50 km/h', tCoast > 45 && tCoast < 110 && maxErr < 0.03,
    `t=${tCoast.toFixed(1)}s, vEnd=${(sim.cars[0].speed * 3.6).toFixed(1)} km/h, maxErrVsAnalytic=${(maxErr * 100).toFixed(2)}%`);
}

// 9. Pit speed limiter & pit stop (sim_service)
{
  const sim = await fresh(8);
  sim.car(0, porscheTxt, 'porsche64', { trim: 1.0, fuel: 15 });
  sim.place(0, 0, 0, 0, 0, 15);
  const inp = sim.inputs[0];
  inp.auto_gear = 1; inp.auto_clutch = 1; inp.throttle = 1; inp.speed_limit = 80 / 3.6;
  let limTicks = 0;
  for (let i = 0; i < 600; i++) { sim.step(); if (sim.cars[0].limiter > 0.5) limTicks++; }
  const vPit = sim.cars[0].speed * 3.6;
  const fuelBefore = sim.cars[0].fuel;
  sim.e.sim_service(0, 60, 1);
  const fuelAfter = sim.cars[0].fuel;
  check('9. Pit limiter & sim_service', vPit >= 77 && vPit <= 83 && limTicks > 30 && Math.abs(fuelAfter - 60) < 1e-6 && fuelBefore < 15,
    `vPit=${vPit.toFixed(1)} km/h, limTicks=${limTicks}, fuel ${fuelBefore.toFixed(2)}->${fuelAfter.toFixed(1)} kg`);
}

// 10. Save/restore bit-for-bit determinism
{
  const sim = await fresh(8);
  sim.car(0, porscheTxt, 'porsche64', { trim: 1.0, fuel: 25 });
  sim.place(0, 0, 0, 0, 0, 30);
  const inp = sim.inputs[0];
  inp.auto_gear = 1; inp.auto_clutch = 1; inp.throttle = 0.8; inp.steer = 0.12;
  for (let i = 0; i < 120; i++) sim.step();
  const snap = sim.save();
  for (let i = 0; i < 240; i++) sim.step();
  const runA = Float64Array.from(sim.cars[0].numbers);
  sim.restore(snap);
  for (let i = 0; i < 240; i++) sim.step();
  const runB = Float64Array.from(sim.cars[0].numbers);
  let diffBits = 0;
  const aB = new Uint8Array(runA.buffer), bB = new Uint8Array(runB.buffer);
  for (let i = 0; i < aB.length; i++) if (aB[i] !== bB[i]) diffBits++;
  check('10. Save/restore determinism', diffBits === 0, `byteDiff=${diffBits} over ${aB.length} bytes`);
}

// 11. Step-halving convergence (inner = 4, 8, 16, 32)
{
  const runInner = async inner => {
    const sim = await fresh(inner);
    sim.car(0, porscheTxt, 'porsche64', { trim: 1.0, fuel: 25 });
    sim.place(0, 0, 0, 0, 0, 35);
    const inp = sim.inputs[0];
    inp.auto_gear = 1; inp.auto_clutch = 1;
    for (let i = 0; i < 480; i++) { // 4s combined accel + turn + brake
      inp.throttle = i < 240 ? 0.9 : 0.0;
      inp.brake = i >= 300 ? 0.7 : 0.0;
      inp.steer = (i >= 120 && i < 360) ? 0.08 : 0.0;
      sim.step();
    }
    return { pos: [...sim.cars[0].pos], v: sim.cars[0].speed };
  };
  const r4 = await runInner(4), r8 = await runInner(8), r16 = await runInner(16), r32 = await runInner(32);
  const d4_32 = Math.hypot(r4.pos[0] - r32.pos[0], r4.pos[1] - r32.pos[1]);
  const d8_32 = Math.hypot(r8.pos[0] - r32.pos[0], r8.pos[1] - r32.pos[1]);
  const d16_32 = Math.hypot(r16.pos[0] - r32.pos[0], r16.pos[1] - r32.pos[1]);
  check('11. Step-halving 4/8/16/32', d8_32 < 0.05 && d16_32 < d8_32 && d8_32 < d4_32,
    `err vs 32: 4=${(d4_32 * 1000).toFixed(2)}mm, 8=${(d8_32 * 1000).toFixed(2)}mm, 16=${(d16_32 * 1000).toFixed(2)}mm`);
}

// 12. Wake / slipstream
{
  const sim = await fresh(8);
  sim.car(0, porscheTxt, 'porsche64', { trim: 0.0, fuel: 25 });
  sim.car(1, porscheTxt, 'porsche64', { trim: 0.0, fuel: 25 });
  sim.place(0, 15, 0, 0, 0, 70);
  sim.place(1, 0, 0, 0, 0, 70);
  sim.inputs[0].throttle = 1; sim.inputs[1].throttle = 1;
  sim.step();
  const lead = sim.cars[0], trail = sim.cars[1];
  const dragDrop = (lead.drag - trail.drag) / lead.drag * 100;
  const dfDropF = (lead.downforce_front - trail.downforce_front) / lead.downforce_front * 100;
  const dfDropR = (lead.downforce_rear - trail.downforce_rear) / lead.downforce_rear * 100;
  check('12. Wake / slipstream (15m)', trail.draught > 0.3 && dragDrop > 8 && dfDropF > dfDropR,
    `draught=${trail.draught.toFixed(2)}, drag -${dragDrop.toFixed(1)}%, dfF -${dfDropF.toFixed(1)}%, dfR -${dfDropR.toFixed(1)}%`);
}

// 13. All 46 cars from disc: load, accelerate, steer, brake (no NaNs; check XJR-9 & Go-Kart bounds)
{
  const teamsTxt = td.decode(await disc.load('/TEAMS.TXT'));
  const entries = teamsTxt.split('~StaticTeamData').slice(1).map(blk => ({
    path: /\bCarPath\s+"([^"]+)"/.exec(blk)?.[1],
    model: /\bCarModel\s+"([^"]+)"/.exec(blk)?.[1],
  })).filter(e => e.path && e.model);
  let okCount = 0, bad = [], xjr9Kmh = 0, kartOk = false;
  const sim = await fresh(8);
  for (const e of entries) {
    const carTxt = await loadText(`${e.path.toUpperCase()}/${e.model.toUpperCase()}.TXT`);
    const pm = /physicsName\s+"([^"]+)"/i.exec(carTxt);
    const physName = pm ? pm[1].toUpperCase() : 'PORSCHER';
    const physTxt = await loadText(`CARS/VEHICLEPHYSICS/${physName}.TXT`);
    sim.clear(8);
    const loaded = sim.car(0, physTxt, e.model, { trim: 0.0, fuel: -1 });
    sim.place(0, 0, 0, 0, 0, 10);
    const inp = sim.inputs[0];
    inp.auto_gear = 1; inp.auto_clutch = 1; inp.tc = 0.3; inp.throttle = 1; inp.brake = 0; inp.steer = 0;
    for (let i = 0; i < 360; i++) sim.step(); // 3s accel
    const vAccel = sim.cars[0].speed * 3.6;
    inp.throttle = 0.4; inp.steer = 0.15;
    for (let i = 0; i < 120; i++) sim.step(); // 1s turn
    const yaw = sim.cars[0].omega_own[2];
    inp.steer = 0; inp.throttle = 0; inp.brake = 0.8; inp.abs = 0.5;
    for (let i = 0; i < 120; i++) sim.step(); // 1s brake
    const ok = loaded === 1 && finiteCar(sim.cars[0]) && vAccel > 50 && yaw > 0.05;
    if (ok) okCount++; else bad.push(`${e.model}(v=${vAccel.toFixed(0)},y=${yaw.toFixed(2)})`);
    if (e.model.toLowerCase() === 'vertigo2') kartOk = ok;
    if (e.model.toLowerCase() === 'jaguarxjr9') {
      sim.place(0, 0, 0, 0, 0, 60);
      inp.throttle = 1; inp.brake = 0; inp.steer = 0; inp.tc = 0;
      for (let i = 0; i < 120 * 35; i++) sim.step();
      xjr9Kmh = sim.cars[0].speed * 3.6;
    }
  }
  check('13. All 46 disc cars + bounds', okCount === entries.length && entries.length === 46 && kartOk && xjr9Kmh > 350 && xjr9Kmh < 415,
    `${okCount}/${entries.length} ok, XJR-9 LM=${xjr9Kmh.toFixed(1)} km/h, kart=${kartOk ? 'ok' : 'fail'}${bad.length ? ' bad=' + bad.join(',') : ''}`);
}

// 13b. Car-to-car contact impulse (mode 1 hitting mode 2 led car)
{
  const sim = await fresh(8);
  sim.car(0, porscheTxt, 'porsche64', { trim: 1.0, fuel: 25 });
  sim.car(1, porscheTxt, 'porsche64', { trim: 1.0, fuel: 25 });
  sim.place(0, 0, 0, 0, 0, 20);
  sim.place(1, 6, 0, 0, 0, 0);
  sim.inputs[0].mode = 1; sim.inputs[0].throttle = 0;
  sim.inputs[1].mode = 2; // led from outside: stays at pose, car 0 bounces off it
  sim.poses[1].pos.set([6, 0, 0]);
  sim.poses[1].q.set([1, 0, 0, 0]);
  sim.poses[1].vel.set([0, 0, 0]);
  sim.poses[1].omega.set([0, 0, 0]);
  let maxHit0 = 0, maxHit1 = 0, evCount = 0;
  for (let i = 0; i < 60; i++) {
    sim.step();
    maxHit0 = Math.max(maxHit0, sim.cars[0].hit);
    maxHit1 = Math.max(maxHit1, sim.cars[1].hit);
    evCount += sim.eventCount();
  }
  const c0 = sim.cars[0], c1 = sim.cars[1];
  check('13b. Car-car contact (mode 1/2)', maxHit0 > 2.0 && c0.speed < 15.0 && Math.abs(c1.pos[0] - 6.0) < 1e-6 && evCount > 0,
    `hit0=${maxHit0.toFixed(1)} m/s, hit1=${maxHit1.toFixed(1)} m/s, v0_after=${c0.speed.toFixed(1)} m/s, c1.x=${c1.pos[0].toFixed(3)}, events=${evCount}`);
}

// 14. Energy balance (power integral vs kinetic energy over accel + brake cycle)
{
  const sim = await fresh(8);
  sim.weather.fuel_use = 0; // constant mass for exact KE balance
  sim.car(0, porscheTxt, 'porsche64', { trim: 0.0, fuel: 25 });
  sim.place(0, 0, 0, 0, 0, 30);
  const inp = sim.inputs[0];
  inp.auto_gear = 1; inp.auto_clutch = 1;
  const ke = c => 0.5 * c.mass * (c.vel[0] ** 2 + c.vel[1] ** 2 + c.vel[2] ** 2);
  let wExt = 0;
  for (let i = 0; i < 30; i++) { inp.throttle = 0.5; sim.step(); } // settle rolling
  const ke0 = ke(sim.cars[0]);
  const dt = 1 / 120;
  for (let i = 0; i < 600; i++) {
    inp.throttle = i < 360 ? 0.85 : 0.0;
    inp.brake = i >= 380 ? 0.65 : 0.0;
    inp.abs = 0.6;
    sim.step();
    const c = sim.cars[0];
    let fxTot = 0;
    for (let w = 0; w < 4; w++) fxTot += c.wheel[w].fx;
    wExt += (fxTot - c.drag) * c.speed_own[0] * dt;
  }
  const dKe = ke(sim.cars[0]) - ke0;
  const relErr = Math.abs(dKe - wExt) / Math.max(Math.abs(wExt), 1e5);
  check('14. Energy balance (work=dKE)', relErr < 0.03,
    `dKE=${(dKe / 1e3).toFixed(1)} kJ, W_net=${(wExt / 1e3).toFixed(1)} kJ, err=${(relErr * 100).toFixed(2)}%`);
}

// 15. Performance benchmark on real Suzuka (1 car & 24 cars at 960 Hz inner)
{
  const bench = async nCars => {
    const sim = await fresh(8);
    sim.track(suzukaCol, suzukaLine);
    const l0 = sim.line(0, 0, 0);
    for (let i = 0; i < nCars; i++) {
      sim.car(i, porscheTxt, 'porsche64', { trim: 1.0, fuel: 25 });
      const offX = -i * 8 * Math.cos(l0.heading), offY = -i * 8 * Math.sin(l0.heading);
      const li = sim.line(l0.x + offX, l0.y + offY, l0.z);
      sim.place(i, li.x, li.y, li.z, li.heading, 45);
      sim.inputs[i].auto_gear = 1; sim.inputs[i].auto_clutch = 1; sim.inputs[i].throttle = 0.8;
    }
    for (let i = 0; i < 60; i++) sim.step(); // warmup
    const N = 240;
    const t0 = performance.now();
    for (let i = 0; i < N; i++) sim.step();
    return (performance.now() - t0) / N;
  };
  const ms1 = await bench(1);
  const ms24 = await bench(24);
  check('15. Cost on Suzuka (960 Hz)', ms1 < 0.10 && ms24 < 1.50,
    `1 car=${ms1.toFixed(4)} ms/step (<0.10), 24 cars=${ms24.toFixed(3)} ms/step (<1.50)`);
}

if (fails > 0) {
  console.log(`\n${fails} check(s) FAILED.`);
  process.exit(1);
}
console.log('\nAll checks PASSED.');
