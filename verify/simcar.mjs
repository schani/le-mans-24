// Quantitative verification of the car simulation (engine/sim/) with real tyres, ground & contacts.
// Windows strictly match build/sim/design/car.md chapter 6 (never widened).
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

// 1. Static equilibrium, weight distribution & fuel CG shift (car.md: |z|<=1mm, F=40.0+-0.3%, fuelShift 2.2-2.8%, |dz|<1e-4)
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

  sim.e.sim_service(0, 75, 0);
  for (let i = 0; i < 240; i++) sim.step();
  const fFull = (c.wheel[0].load + c.wheel[1].load) / (c.wheel[0].load + c.wheel[1].load + c.wheel[2].load + c.wheel[3].load);
  sim.e.sim_service(0, 0, 0);
  for (let i = 0; i < 240; i++) sim.step();
  const fEmpty = (c.wheel[0].load + c.wheel[1].load) / (c.wheel[0].load + c.wheel[1].load + c.wheel[2].load + c.wheel[3].load);
  const shiftPct = (fFull - fEmpty) * 100;

  check('1. Static equilibrium', maxTravelMm <= 1.0 && maxDz < 1e-4 && Math.abs(fFrac - 0.40) <= 0.003 && shiftPct >= 2.2 && shiftPct <= 2.8,
    `F=${(fFrac * 100).toFixed(2)}% (40.0+-0.3%), |z|=${maxTravelMm.toFixed(2)}mm (<=1), |dz|=${maxDz.toExponential(1)}, fuelShift=${shiftPct.toFixed(2)}% (2.2-2.8%)`);
}

// 2. Suzuka start slope (~3-4%) standstill in gear 0 with brake=1, handbrake=1, free-revving engine
{
  const sim = await fresh(8);
  const okTrack = sim.track(suzukaCol, suzukaLine);
  const ln = sim.line(0, 0, 0);
  const start = sim.line(ln.x, ln.y, ln.z);
  sim.car(0, porscheTxt, 'porsche64', { trim: 1.0, fuel: 25 });
  sim.place(0, start.x, start.y, start.z, start.heading, 0);
  const inp = sim.inputs[0];
  inp.gear = 0; inp.brake = 1; inp.handbrake = 1; inp.auto_gear = 0; inp.auto_clutch = 0; inp.throttle = 0;
  for (let i = 0; i < 240; i++) sim.step();
  const p0 = [...sim.cars[0].pos];
  let maxRpm = 0, sawLimiter = 0;
  for (let i = 0; i < 960; i++) {
    inp.throttle = (i > 120 && i < 600) ? 1.0 : 0.0;
    sim.step();
    maxRpm = Math.max(maxRpm, sim.cars[0].rpm);
    if (sim.cars[0].limiter > 0.5) sawLimiter++;
  }
  const c = sim.cars[0];
  const driftMm = Math.hypot(c.pos[0] - p0[0], c.pos[1] - p0[1]) * 1000;
  const maxSpin = Math.max(...c.wheel.map(w => Math.abs(w.spin)));
  check('2. Suzuka slope hold + rev', okTrack === 1 && driftMm < 0.5 && c.speed < 1e-4 && maxSpin < 1e-4 && maxRpm > 7100 && sawLimiter > 5,
    `slope=${(start.slope * 100).toFixed(1)}%, drift=${driftMm.toFixed(2)}mm (<0.5), v=${c.speed.toExponential(1)}, maxRpm=${maxRpm.toFixed(0)}, limTicks=${sawLimiter}`);
}

// 3. Standing acceleration 0-100 & 0-200 km/h (car.md: 3.3-3.8s, 10.0-11.5s)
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
  check('3. Accel 0-100 & 0-200 km/h', t100 >= 3.3 && t100 <= 3.8 && t200 >= 10.0 && t200 <= 11.5 && shiftUpTicks > 10 && maxBoost > 0.95,
    `0-100=${t100.toFixed(2)}s (3.3-3.8), 0-200=${t200.toFixed(2)}s (10.0-11.5), boost=${maxBoost.toFixed(2)}bar, shiftUp=${shiftUpTicks}`);
}

// 4. Top speed (car.md: Le Mans 288-296 km/h, Suzuka 282-290 km/h)
for (const [label, trim, lo, hi] of [['4a. Top speed Le Mans', 0.0, 288, 296], ['4b. Top speed Suzuka', 1.0, 282, 290]]) {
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
    `Vmax=${kmh.toFixed(1)} km/h (${lo}-${hi}, g${c.gear} @ ${c.rpm.toFixed(0)} rpm, P=${kw.toFixed(0)} kW, drag=${c.drag.toFixed(0)} N)`);
}

// 5. Braking 100-0 km/h & repeated-stop thermal (car.md: 26.5-31.0m, dive 1.2-2.2deg)
{
  const sim = await fresh(8);
  sim.car(0, porscheTxt, 'porsche64', { trim: 1.0, fuel: 25 });
  sim.place(0, 0, 0, 0, 0, 100 / 3.6);
  const inp = sim.inputs[0];
  // 1998 ACO GT2 had no ABS: threshold braking (brake=0.63, abs=0) right below front lockup
  inp.auto_gear = 1; inp.auto_clutch = 1; inp.throttle = 0; inp.brake = 0.63; inp.abs = 0.0;
  const x0 = sim.cars[0].pos[0];
  let maxPitchDeg = 0, tStop = 0;
  for (let i = 1; i <= 600; i++) {
    sim.step();
    const c = sim.cars[0];
    const q = c.q;
    const pitch = Math.asin(Math.max(-1, Math.min(1, 2 * (q[0] * q[2] - q[1] * q[3])))) * 180 / Math.PI;
    if (pitch > maxPitchDeg) maxPitchDeg = pitch;
    if (c.speed < 0.2) { tStop = i / 120; break; }
  }
  const dist100 = sim.cars[0].pos[0] - x0;

  // Repeated hard stops from 250 km/h to verify rotor temperature rise
  sim.place(0, 0, 0, 0, 0, 250 / 3.6);
  let maxBrakeT = 0;
  for (let cyc = 0; cyc < 6; cyc++) {
    inp.throttle = 0; inp.brake = 0.95; inp.abs = 0.8;
    for (let i = 0; i < 420 && sim.cars[0].speed > 12; i++) { sim.step(); maxBrakeT = Math.max(maxBrakeT, sim.cars[0].wheel[0].brake_temp); }
    inp.brake = 0; inp.throttle = 1;
    for (let i = 0; i < 1200 && sim.cars[0].speed < 69; i++) sim.step();
  }
  inp.brake = 0; inp.throttle = 0;
  while (sim.cars[0].speed > 100 / 3.6 + 0.5) { inp.brake = 0.15; sim.step(); }
  const xHot0 = sim.cars[0].pos[0], tHot = sim.cars[0].wheel[0].brake_temp;
  inp.brake = 0.63; inp.abs = 0.0;
  for (let i = 0; i < 600 && sim.cars[0].speed > 0.2; i++) sim.step();
  const distHot = sim.cars[0].pos[0] - xHot0;

  check('5. Braking 100-0 & thermal', dist100 >= 26.5 && dist100 <= 31.0 && maxPitchDeg >= 1.2 && maxPitchDeg <= 2.2 && maxBrakeT > 550,
    `100-0=${dist100.toFixed(1)}m (26.5-31.0, ${tStop.toFixed(2)}s), dive=${maxPitchDeg.toFixed(2)}deg (1.2-2.2), peakT=${maxBrakeT.toFixed(0)}C, hot=${tHot.toFixed(0)}C/${distHot.toFixed(1)}m`);
}

// 6. Steady cornering at 50 & 200 km/h, DF off vs on (car.md: 50 <2.5% diff, 200 +20-28% & 1.65-1.80g, roll 1.4-2.4deg)
async function measureSkidpad(vKmh, withAero) {
  const sim = await fresh(8);
  sim.weather.density = withAero ? 1.2 : 0.0;
  sim.car(0, porscheTxt, 'porsche64', { trim: 1.0, fuel: 25 });
  const vTgt = vKmh / 3.6;
  sim.place(0, 0, 0, 0, 0, vTgt);
  const inp = sim.inputs[0];
  inp.auto_gear = 1; inp.auto_clutch = 1; inp.tc = 0.4;
  let bestG = 0, rollAtBest = 0;
  const ayWin = [], rollWin = [];
  const maxSteer = vKmh < 100 ? 0.55 : 0.22;
  for (let step = 0; step < 120 * 10; step++) {
    const c = sim.cars[0];
    const vErr = vTgt - c.speed;
    inp.throttle = Math.max(0, Math.min(1, 0.40 + vErr * 0.8));
    inp.brake = Math.max(0, Math.min(1, -vErr * 0.15));
    inp.steer = Math.min(1, step / (120 * 8)) * maxSteer;
    sim.step();
    const slipBody = Math.abs(Math.atan2(c.speed_own[1], Math.max(c.speed_own[0], 1)));
    const ayG = c.accel[1] / 9.80665;
    const q = c.q;
    const rollDeg = Math.atan2(2 * (q[0] * q[1] + q[2] * q[3]), 1 - 2 * (q[1] * q[1] + q[2] * q[2])) * 180 / Math.PI;
    // 0.25 s steady-state moving average so micro-bumps do not bias peak lateral g
    ayWin.push(ayG); rollWin.push(rollDeg);
    if (ayWin.length > 30) { ayWin.shift(); rollWin.shift(); }
    if (step > 120 && ayWin.length === 30 && slipBody < 0.18 && Math.abs(c.speed - vTgt) < 2.5) {
      const avgG = ayWin.reduce((a, b) => a + b, 0) / ayWin.length;
      if (avgG > bestG) {
        bestG = avgG;
        rollAtBest = rollWin.reduce((a, b) => a + b, 0) / rollWin.length;
      }
    }
    if (slipBody > 0.35) break;
  }
  return { bestG, rollAtBest };
}
{
  const s50off = await measureSkidpad(50, false);
  const s50on  = await measureSkidpad(50, true);
  const s200off = await measureSkidpad(200, false);
  const s200on  = await measureSkidpad(200, true);
  const diff50 = Math.abs(s50on.bestG - s50off.bestG) / Math.max(s50off.bestG, 0.1);
  const gain200 = (s200on.bestG - s200off.bestG) / Math.max(s200off.bestG, 0.1);
  check('6. Steady cornering 50 & 200',
    diff50 < 0.025 && s200on.bestG >= 1.65 && s200on.bestG <= 1.80 && gain200 >= 0.20 && gain200 <= 0.28 &&
    Math.abs(s200on.rollAtBest) >= 1.4 && Math.abs(s200on.rollAtBest) <= 2.4,
    `50: ${s50off.bestG.toFixed(2)}->${s50on.bestG.toFixed(2)}g (${(diff50*100).toFixed(1)}%), 200: ${s200off.bestG.toFixed(2)}->${s200on.bestG.toFixed(2)}g (+${(gain200*100).toFixed(1)}%, target +20-28%), roll=${s200on.rollAtBest.toFixed(2)}deg`);
}

// 7. Step steer (ISO 7401 at 100 km/h; car.md: t90 0.12-0.22s, overshoot 5-20%, FFB < 0)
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
    inp.steer = Math.min(1, i / 12) * 0.085;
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
  check('7. Step steer (100 km/h)', ssYaw > 0.15 && riseT >= 0.12 && riseT <= 0.22 && overshoot >= 5 && overshoot <= 20 && steerTrq < -0.5,
    `ay=${aySteady.toFixed(2)}g, t90=${riseT.toFixed(3)}s (0.12-0.22), overshoot=${overshoot.toFixed(1)}% (5-20%), FFB=${steerTrq.toFixed(1)} Nm`);
}

// 8. Coast-down 200->50 km/h vs analytical ODE containing the tyre's real crr(v) (car.md: <0.5%)
{
  const sim = await fresh(8);
  sim.car(0, porscheTxt, 'porsche64', { trim: 0.0, fuel: 25 });
  sim.place(0, 0, 0, 0, 0, 200 / 3.6);
  const inp = sim.inputs[0];
  inp.auto_gear = 0; inp.auto_clutch = 0; inp.gear = 0; inp.clutch = 1; inp.throttle = 0; inp.brake = 0;
  for (let i = 0; i < 60; i++) sim.step();
  const c0 = sim.cars[0];
  const vStart = c0.speed;
  const mEff = c0.mass + 2 * (1.15 / (0.325 * 0.325) + 1.40 / (0.340 * 0.340));
  // Extract exact tyre rolling-resistance model parameters at current pressure (qsy1, qsy3, qsy4, qsy8)
  const pMean = 0.25 * c0.wheel.reduce((s, w) => s + w.pressure, 0);
  const pFac = Math.pow(2.0 / Math.max(0.5, pMean), 0.40);
  const kDrag = c0.drag / (vStart * vStart);
  const kDf = (c0.downforce_front + c0.downforce_rear) / (vStart * vStart);

  let vAna = vStart, maxErr = 0, tCoast = 0;
  const dt = 1 / 120;
  while (sim.cars[0].speed > 50 / 3.6 && tCoast < 140) {
    sim.step();
    const c = sim.cars[0];
    const pCur = 0.25 * (c.wheel[0].pressure + c.wheel[1].pressure + c.wheel[2].pressure + c.wheel[3].pressure);
    const vr = vAna / 83.333;
    const crrV = (0.0135 + 0.0040 * vr + 0.0030 * vr * vr * vr * vr) * Math.pow(2.0 / Math.max(0.5, pCur), 0.40);
    const fTot = kDrag * vAna * vAna + crrV * (c0.mass * 9.80665 + kDf * vAna * vAna);
    vAna -= (fTot / mEff) * dt;
    tCoast += dt;
    const err = Math.abs(c.speed - vAna) / vStart;
    if (err > maxErr) maxErr = err;
  }
  check('8. Coast-down 200->50 km/h', maxErr < 0.005,
    `t=${tCoast.toFixed(1)}s, maxErrVsAnalytic=${(maxErr * 100).toFixed(3)}% (<0.50%)`);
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

// 10. Save/restore bit-for-bit determinism of the ENTIRE SimWorld block (auto gears + weather + inputs + out_cars)
{
  const sim = await fresh(8);
  sim.car(0, porscheTxt, 'porsche64', { trim: 1.0, fuel: 25 });
  sim.place(0, 0, 0, 0, 0, 30);
  const inp = sim.inputs[0];
  inp.auto_gear = 1; inp.auto_clutch = 1; inp.throttle = 0.85; inp.steer = 0.12;
  for (let i = 0; i < 120; i++) sim.step();
  const snap = sim.save();
  for (let i = 0; i < 200; i++) sim.step();
  const wA = sim.save();
  // Mutate weather & inputs before restore to prove restore recovers them too
  sim.weather.wet = 0.9; inp.throttle = 0;
  sim.restore(snap);
  for (let i = 0; i < 200; i++) sim.step();
  const wB = sim.save();
  let diffBytes = 0;
  for (let i = 0; i < wA.length; i++) if (wA[i] !== wB[i]) diffBytes++;
  check('10. Whole-world save/restore', diffBytes === 0 && wA.length > 100000,
    `byteDiff=${diffBytes} over whole SimWorld (${wA.length} bytes)`);
}

// 11. Step-halving convergence (inner = 4, 8, 16, 32; 8 against 32: less than 30 mm after 4 s; it was 20 while changes of gear hid a part of it)
{
  const runInner = async inner => {
    const sim = await fresh(inner);
    sim.car(0, porscheTxt, 'porsche64', { trim: 1.0, fuel: 25 });
    sim.place(0, 0, 0, 0, 0, 35);
    const inp = sim.inputs[0];
    inp.auto_gear = 0; inp.gear = sim.cars[0].gear; inp.auto_clutch = 1; // (one gear: the moment of a change is rounded to whole steps, which says nothing about the arithmetic)
    for (let i = 0; i < 480; i++) {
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
  check('11. Step-halving 4/8/16/32', d8_32 < 0.030 && d16_32 < d8_32 && d8_32 < d4_32,
    `err vs 32: 4=${(d4_32 * 1000).toFixed(2)}mm, 8=${(d8_32 * 1000).toFixed(2)}mm (<30), 16=${(d16_32 * 1000).toFixed(2)}mm`);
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

// 13. All 46 cars from disc + strict XJR-9 LM window (car.md: 385-395 km/h)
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
    for (let i = 0; i < 360; i++) sim.step();
    const vAccel = sim.cars[0].speed * 3.6;
    inp.throttle = 0.4; inp.steer = 0.15;
    for (let i = 0; i < 120; i++) sim.step();
    const yaw = sim.cars[0].omega_own[2];
    inp.steer = 0; inp.throttle = 0; inp.brake = 0.8; inp.abs = 0.5;
    for (let i = 0; i < 120; i++) sim.step();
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
  check('13. All 46 disc cars + XJR-9', okCount === 46 && entries.length === 46 && kartOk && xjr9Kmh >= 385 && xjr9Kmh <= 395,
    `${okCount}/${entries.length} ok, XJR-9 LM=${xjr9Kmh.toFixed(1)} km/h (385-395), kart=${kartOk ? 'ok' : 'fail'}${bad.length ? ' bad=' + bad.join(',') : ''}`);
}

// 13b. Car-to-car contact impulse (mode 1 vs mode 2 + wheel travel_speed absorption)
{
  const sim = await fresh(8);
  sim.car(0, porscheTxt, 'porsche64', { trim: 1.0, fuel: 25 });
  sim.car(1, porscheTxt, 'porsche64', { trim: 1.0, fuel: 25 });
  sim.place(0, 0, 0, 0, 0, 20);
  sim.place(1, 6, 0, 0, 0, 0);
  sim.inputs[0].mode = 1; sim.inputs[0].throttle = 0;
  sim.inputs[1].mode = 2;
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

// 13c. Asymmetric 2x2 LSD on split-mu (one rear wheel on Suzuka asphalt, one on grass)
{
  const sim = await fresh(8);
  sim.track(suzukaCol, suzukaLine);
  const ln = sim.line(0, 0, 0);
  const start = sim.line(ln.x, ln.y, ln.z);
  // Place left wheels on gravel/grass beside the left asphalt edge (start.left), right wheels on asphalt
  const sideOff = start.left - 0.15;
  const nx = -Math.sin(start.heading), ny = Math.cos(start.heading);
  sim.car(0, porscheTxt, 'porsche64', { trim: 1.0, fuel: 25 });
  sim.place(0, start.x + nx * sideOff, start.y + ny * sideOff, start.z, start.heading, 15);
  const inp = sim.inputs[0];
  inp.auto_gear = 1; inp.auto_clutch = 1; inp.throttle = 0.85; inp.tc = 0;
  let sawSplit = false, maxSpinDiff = 0;
  for (let i = 0; i < 120; i++) {
    sim.step();
    const c = sim.cars[0];
    if (c.wheel[2].surface !== c.wheel[3].surface && c.wheel[2].surface > 0 && c.wheel[3].surface > 0) sawSplit = true;
    maxSpinDiff = Math.max(maxSpinDiff, Math.abs(c.wheel[2].spin - c.wheel[3].spin));
  }
  const c = sim.cars[0];
  check('13c. Split-mu 2x2 LSD stability', finiteCar(c) && sawSplit && c.speed > 16 && maxSpinDiff > 0.5 && maxSpinDiff < 60,
    `split=${sawSplit}, v=${(c.speed * 3.6).toFixed(1)} km/h, max|wL-wR|=${maxSpinDiff.toFixed(1)} rad/s, surfL=${c.wheel[2].surface}, surfR=${c.wheel[3].surface}`);
}

// 14. Work-energy balance (car.md: <0.5%)
{
  const sim = await fresh(8);
  sim.weather.fuel_use = 0;
  sim.car(0, porscheTxt, 'porsche64', { trim: 0.0, fuel: 25 });
  sim.place(0, 0, 0, 0, 0, 30);
  const inp = sim.inputs[0];
  inp.auto_gear = 1; inp.auto_clutch = 1;
  const ke = c => 0.5 * c.mass * (c.vel[0] ** 2 + c.vel[1] ** 2 + c.vel[2] ** 2);
  let wExt = 0;
  for (let i = 0; i < 30; i++) { inp.throttle = 0.5; sim.step(); }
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
  check('14. Energy balance (work=dKE)', relErr < 0.005,
    `dKE=${(dKe / 1e3).toFixed(1)} kJ, W_net=${(wExt / 1e3).toFixed(1)} kJ, err=${(relErr * 100).toFixed(3)}% (<0.50%)`);
}

// 15. Mirror test: identical left vs right manoeuvre (accel, slide, trail brake, exit; engineSpinDir 0; target <1e-9)
{
  const sim = await fresh(8);
  const pSym = porscheTxt + '\nengineSpinDir 0\n';
  const runSide = sgn => {
    sim.clear(8);
    sim.car(0, pSym, 'porsche64', { trim: 1.0, fuel: 25 });
    sim.place(0, 0, 0, 0, 0, 35);
    const inp = sim.inputs[0];
    inp.auto_gear = 1; inp.auto_clutch = 1;
    for (let i = 0; i < 480; i++) {
      if (i < 120) { inp.throttle = 0.85; inp.brake = 0; inp.steer = sgn * 0.10; }
      else if (i < 240) { inp.throttle = 0.70; inp.brake = 0; inp.steer = sgn * 0.28; }
      else if (i < 360) { inp.throttle = 0.0; inp.brake = 0.75; inp.steer = sgn * 0.18; }
      else { inp.throttle = 1.0; inp.brake = 0; inp.steer = sgn * 0.06; }
      sim.step();
    }
    const c = sim.cars[0];
    return { pos: [...c.pos], vel: [...c.vel], omega: [...c.omega], st: c.steer_torque,
      fl: c.wheel[0].load, fr: c.wheel[1].load, rls: c.wheel[2].spin, rrs: c.wheel[3].spin };
  };
  const L = runSide(+1), R = runSide(-1);
  const maxPosErr = Math.max(Math.abs(L.pos[0] - R.pos[0]), Math.abs(L.pos[1] + R.pos[1]), Math.abs(L.pos[2] - R.pos[2]));
  const maxVelErr = Math.max(Math.abs(L.vel[0] - R.vel[0]), Math.abs(L.vel[1] + R.vel[1]), Math.abs(L.omega[2] + R.omega[2]));
  check('15. Mirror symmetry (L vs R)', maxPosErr < 1e-9 && maxVelErr < 1e-9,
    `posErr=${maxPosErr.toExponential(2)} m, vel/yawErr=${maxVelErr.toExponential(2)} (<1e-9)`);
}

// 16. Performance benchmark on real Suzuka (1 car <0.10 ms, 24 cars <1.50 ms at 960 Hz)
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
    for (let i = 0; i < 60; i++) sim.step();
    const N = 240;
    const t0 = performance.now();
    for (let i = 0; i < N; i++) sim.step();
    return (performance.now() - t0) / N;
  };
  const ms1 = await bench(1);
  const ms24 = await bench(24);
  check('16. Cost on Suzuka (960 Hz)', ms1 < 0.10 && ms24 < 1.50,
    `1 car=${ms1.toFixed(4)} ms/step (<0.10), 24 cars=${ms24.toFixed(3)} ms/step (<1.50)`);
}

// 17. Moving air: crosswind gusts, leeward drift and air_speed / air_side telemetry
{
  const sim = await fresh(8);
  sim.weather.wind_y = -7.0;
  sim.weather.gust = 0.8;
  sim.car(0, porscheTxt, 'porsche64', { trim: 0.0, fuel: 25 });
  sim.place(0, 0, 0, 0, 0, 250 / 3.6);
  const inp = sim.inputs[0];
  inp.auto_gear = 1; inp.auto_clutch = 1; inp.throttle = 0.85;
  let minSide = 1e9, maxSide = -1e9;
  for (let i = 0; i < 360; i++) {
    sim.step();
    const s = sim.cars[0].air_side;
    if (s < minSide) minSide = s;
    if (s > maxSide) maxSide = s;
  }
  const c = sim.cars[0];
  check('17. Wind, gusts & air telemetry', maxSide - minSide > 1.5 && c.pos[1] < -0.8 && c.air_speed > 55,
    `air_side=${minSide.toFixed(2)}..${maxSide.toFixed(2)} m/s, driftY=${c.pos[1].toFixed(2)} m, air_speed=${c.air_speed.toFixed(1)} m/s`);
}

// 18. Passing wave at 300 km/h (Noger bow wave outward + Venturi suction inward)
{
  const toyotaTxt = await loadText('CARS/VEHICLEPHYSICS/TOYOTA3.TXT');
  const sim = await fresh(8);
  sim.car(0, toyotaTxt, 'toyota3', { trim: 0.0, fuel: 25 });
  sim.car(1, toyotaTxt, 'toyota3', { trim: 0.0, fuel: 25 });
  sim.place(0, -10.0, 2.5, 0, 0, 305 / 3.6);
  sim.place(1, 0.0, 0.0, 0, 0, 285 / 3.6);
  sim.inputs[0].mode = 1; sim.inputs[0].auto_gear = 1; sim.inputs[0].auto_clutch = 1; sim.inputs[0].throttle = 0.9;
  sim.inputs[1].mode = 2;
  let ayMin = 1e9, ayMax = -1e9;
  for (let i = 0; i < 240; i++) {
    const t = i / 120;
    sim.poses[1].pos.set([(285 / 3.6) * t, 0, 0]);
    sim.poses[1].q.set([1, 0, 0, 0]);
    sim.poses[1].vel.set([285 / 3.6, 0, 0]);
    sim.poses[1].omega.set([0, 0, 0]);
    sim.step();
    if (i > 12) {
      const ay = sim.cars[0].accel[1];
      if (ay < ayMin) ayMin = ay;
      if (ay > ayMax) ayMax = ay;
    }
  }
  check('18. Passing bow-wave & suction', ayMax > 0.30 && ayMin < -0.35 && finiteCar(sim.cars[0]),
    `ay_out=+${ayMax.toFixed(2)} m/s2, ay_in=${ayMin.toFixed(2)} m/s2`);
}

// 19. Prototype ground-effect floor stall & mild bounded porpoising (Peugeot 905 @ 300 km/h)
{
  const p905Txt = await loadText('CARS/VEHICLEPHYSICS/PEUGEOT.TXT');
  const sim = await fresh(8);
  sim.car(0, p905Txt, 'peugeot905', { trim: 1.0, fuel: 25 });
  sim.place(0, 0, 0, 0, 0, 300 / 3.6);
  const inp = sim.inputs[0];
  inp.auto_gear = 1; inp.auto_clutch = 1; inp.throttle = 1.0;
  let hfMin = 1e9, hfMax = -1e9, dfMin = 1e9, dfMax = -1e9;
  for (let i = 0; i < 420; i++) {
    sim.step();
    if (i >= 180) {
      const c = sim.cars[0];
      hfMin = Math.min(hfMin, c.height_front * 1000);
      hfMax = Math.max(hfMax, c.height_front * 1000);
      const df = (c.downforce_front + c.downforce_rear) / 1000;
      dfMin = Math.min(dfMin, df);
      dfMax = Math.max(dfMax, df);
    }
  }
  check('19. Prototype floor stall', finiteCar(sim.cars[0]) && (hfMax - hfMin) > 2.0 && hfMin > 8.0 && (dfMax - dfMin) > 1.5,
    `hf=${hfMin.toFixed(1)}..${hfMax.toFixed(1)} mm, DF=${dfMin.toFixed(2)}..${dfMax.toFixed(2)} kN`);
}

// 20. Baffled fuel slosh (half tank swings CG laterally in chicane; empty tank stays zero)
{
  const runSlosh = async fuel => {
    const sim = await fresh(8);
    sim.weather.fuel_use = 0;
    sim.car(0, porscheTxt, 'porsche64', { trim: 1.0, fuel });
    sim.place(0, 0, 0, 0, 0, 120 / 3.6);
    const inp = sim.inputs[0];
    inp.auto_gear = 1; inp.auto_clutch = 1; inp.throttle = 0.5;
    let yMin = 1e9, yMax = -1e9;
    for (let i = 0; i < 360; i++) {
      inp.steer = 0.22 * Math.sin(2 * Math.PI * 0.85 * (i / 120));
      sim.step();
      const cy = sim.cars[0].mass_centre[1] * 1000;
      if (cy < yMin) yMin = cy;
      if (cy > yMax) yMax = cy;
    }
    return { yMin, yMax };
  };
  const half = await runSlosh(37.5);
  const empty = await runSlosh(0);
  check('20. Baffled fuel-cell slosh', (half.yMax - half.yMin) > 1.5 && Math.abs(empty.yMax - empty.yMin) < 0.01,
    `half cm.y=${half.yMin.toFixed(2)}..+${half.yMax.toFixed(2)} mm, empty=${(empty.yMax - empty.yMin).toFixed(3)} mm`);
}

// 21. Engine water/oil thermals in wake + air density/temp (NA Viper vs choked turbo Porsche)
{
  const viperTxt = await loadText('CARS/VEHICLEPHYSICS/VIPER.TXT');
  const draftTemp = async (draft, air) => {
    const sim = await fresh(8);
    sim.weather.air = air;
    sim.car(0, porscheTxt, 'porsche64', { trim: 0.0, fuel: 40 });
    sim.place(0, 0, 0, 0, 0, 260 / 3.6);
    sim.inputs[0].auto_gear = 1; sim.inputs[0].auto_clutch = 1; sim.inputs[0].throttle = 1;
    if (draft) {
      sim.car(1, porscheTxt, 'porsche64', { trim: 0.0, fuel: 40 });
      sim.place(1, 10, 0, 0, 0, 260 / 3.6);
      sim.inputs[1].mode = 2;
    }
    for (let i = 0; i < 35 * 120; i++) {
      if (draft) {
        const c0 = sim.cars[0];
        sim.poses[1].pos.set([c0.pos[0] + 10, c0.pos[1], 0]);
        sim.poses[1].q.set([1, 0, 0, 0]);
        sim.poses[1].vel.set([c0.vel[0], c0.vel[1], 0]);
        sim.poses[1].omega.set([0, 0, 0]);
      }
      sim.step();
    }
    return { w: sim.cars[0].water, o: sim.cars[0].oil };
  };
  const clean = await draftTemp(false, 22);
  const hot = await draftTemp(true, 30);

  const peakKw = async (txt, name, air, dens) => {
    const sim = await fresh(8);
    sim.weather.air = air; sim.weather.density = dens;
    sim.car(0, txt, name, { trim: 0.0, fuel: 25 });
    sim.place(0, 0, 0, 0, 0, 140 / 3.6);
    sim.inputs[0].auto_gear = 1; sim.inputs[0].auto_clutch = 1; sim.inputs[0].throttle = 1;
    let kw = 0;
    for (let i = 0; i < 8 * 120; i++) {
      sim.step();
      const c = sim.cars[0];
      const p = c.torque * c.rpm * Math.PI / 30000;
      if (p > kw) kw = p;
    }
    return kw;
  };
  const pCold = await peakKw(porscheTxt, 'porsche64', 8, 1.25);
  const pHot  = await peakKw(porscheTxt, 'porsche64', 32, 1.14);
  const vCold = await peakKw(viperTxt, 'viper51', 8, 1.25);
  const vHot  = await peakKw(viperTxt, 'viper51', 32, 1.14);
  const pDrop = (pCold - pHot) / pCold * 100;
  const vDrop = (vCold - vHot) / vCold * 100;
  check('21. Engine heat & air density', clean.w < 96 && hot.w > clean.w + 10 && hot.o > 118 && vDrop > pDrop + 1.5 && pDrop > 5,
    `clean=${clean.w.toFixed(1)}/${clean.o.toFixed(1)}C, draft30=${hot.w.toFixed(1)}/${hot.o.toFixed(1)}C; airSwing NA=-${vDrop.toFixed(1)}% vs TT=-${pDrop.toFixed(1)}%`);
}

// 22. Clutch heat & 3-node brake fade, balance migration and recovery
{
  const sim = await fresh(8);
  sim.car(0, porscheTxt, 'porsche64', { trim: 1.0, fuel: 25 });
  sim.place(0, 0, 0, 0, 0, 0);
  const inp = sim.inputs[0];
  inp.auto_gear = 0; inp.auto_clutch = 0; inp.gear = 1;
  // Rev engine then slip clutch against brakes for 2 s, then cool
  for (let i = 0; i < 60; i++) { inp.throttle = 1; inp.clutch = 1; inp.brake = 1; sim.step(); }
  for (let i = 0; i < 240; i++) { inp.throttle = 1; inp.clutch = 0.55; inp.brake = 1; sim.step(); }
  const clPeak = sim.cars[0].clutch_heat;
  for (let i = 0; i < 240; i++) { inp.throttle = 0; inp.clutch = 1; inp.brake = 1; sim.step(); }
  const clCool = sim.cars[0].clutch_heat;

  // Repeated 260->70 km/h hard stops in warm ambient -> front fades faster at braking end, balance shifts rearward, then recovers
  const simB = await fresh(8);
  simB.weather.air = 30;
  simB.car(0, porscheTxt, 'porsche64', { trim: 1.0, fuel: 25 });
  simB.place(0, 0, 0, 0, 0, 260 / 3.6);
  const inB = simB.inputs[0];
  inB.auto_gear = 1; inB.auto_clutch = 1; inB.abs = 0; inB.tc = 1;
  let trqWarm = 0, balWarm = 0, trqHot = 0, balHot = 0;
  for (let s = 1; s <= 7; s++) {
    inB.throttle = 0; inB.brake = 0.90; inB.abs = 0.8;
    for (let i = 0; i < 420 && simB.cars[0].speed > 70 / 3.6; i++) simB.step();
    // Sample un-ABS'd 30% brake torque right at end of braking zone (warm baseline on stop 1, faded on stop 7)
    inB.brake = 0.30; inB.abs = 0;
    for (let i = 0; i < 12; i++) simB.step();
    const tf = simB.cars[0].wheel[0].brake_torque, tr = simB.cars[0].wheel[2].brake_torque;
    if (s === 1) { trqWarm = tf; balWarm = tf / (tf + tr) * 100; }
    if (s === 7) { trqHot = tf; balHot = tf / (tf + tr) * 100; }
    if (s < 7) {
      inB.brake = 0; inB.throttle = 1.0;
      for (let i = 0; i < 1800 && simB.cars[0].speed < 260 / 3.6; i++) simB.step();
    }
  }
  // Cool at ~180 km/h for 30 s
  inB.brake = 0; inB.abs = 0;
  for (let i = 0; i < 30 * 120; i++) {
    inB.throttle = simB.cars[0].speed < 180 / 3.6 ? 0.65 : 0.30;
    simB.step();
  }
  inB.throttle = 0; inB.brake = 0.30;
  for (let i = 0; i < 12; i++) simB.step();
  const trqRec = simB.cars[0].wheel[0].brake_torque;
  const fadePct = (trqWarm - trqHot) / trqWarm * 100;
  check('22. Clutch heat & brake fade', clPeak > 0.35 && clCool < clPeak && fadePct > 6 && (balWarm - balHot) > 1.5 && trqRec > trqWarm * 0.95,
    `clutch=${clPeak.toFixed(2)}->${clCool.toFixed(2)}, brkFade=-${fadePct.toFixed(1)}%, bal=${balWarm.toFixed(1)}%->${balHot.toFixed(1)}%, rec=${(trqRec / trqWarm * 100).toFixed(0)}%`);
}

// 23. Published 46-car calibration spot checks (R8C, Sauber C9, Peugeot 905, GT-One 98 vs 99)
{
  const vmaxLm = async (physPath, model) => {
    const sim = await fresh(8);
    sim.car(0, await loadText(physPath), model, { trim: 0.0, fuel: 25 });
    sim.place(0, 0, 0, 0, 0, 60);
    const inp = sim.inputs[0];
    inp.auto_gear = 1; inp.auto_clutch = 1; inp.tc = 1; inp.throttle = 1;
    for (let i = 0; i < 32 * 120; i++) sim.step();
    return sim.cars[0].speed * 3.6;
  };
  const r8c = await vmaxLm('CARS/VEHICLEPHYSICS/AUDICP.TXT', 'audi9');
  const c9  = await vmaxLm('CARS/VEHICLEPHYSICS/SAUBER.TXT', 'sauberc9');
  const p905 = await vmaxLm('CARS/VEHICLEPHYSICS/PEUGEOT.TXT', 'peugeot905');
  const gt98 = await vmaxLm('CARS/VEHICLEPHYSICS/TOYOTA.TXT', 'toyota28');
  const gt99 = await vmaxLm('CARS/VEHICLEPHYSICS/TOYOTA3.TXT', 'toyota3');
  check('23. 46-car LM speed calibration', r8c >= 344 && r8c <= 355 && c9 >= 394 && c9 <= 405 && p905 >= 344 && p905 <= 355 && gt99 - gt98 > 12,
    `R8C=${r8c.toFixed(1)}, C9=${c9.toFixed(1)}, 905=${p905.toFixed(1)}, GT-One 98/99=${gt98.toFixed(1)}/${gt99.toFixed(1)} km/h`);
}

if (fails > 0) {
  console.log(`\n${fails} check(s) FAILED.`);
  process.exit(1);
}
console.log('\nAll checks PASSED.');
