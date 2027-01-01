// Quantitative verification of the living road lattice and tyre stint/degradation realism.
// Usage: node verify/simroad.mjs [path-to-sim.wasm]
import { existsSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { openSim } from '../web/sim.js';
import { nodeDisc } from '../engine/node.mjs';
import { openData } from '../web/models.js';
import { depth, roadWeather } from '../web/weather.js';

const ROOT = new URL('..', import.meta.url).pathname;
const DISC_ROOT = process.env.DISC ?? (existsSync(ROOT + 'Test Drive Le Mans (USA) (En,Fr,Es).cue') ? ROOT : '/home/schani/Work/le-mans-24/');
const wasmPath = process.argv[2] ?? (ROOT + 'web/data/sim.wasm');
const wasmBytes = readFileSync(wasmPath);

const D = await openData(await nodeDisc(DISC_ROOT));
const td = new TextDecoder('latin1');
const suzCol = await D.load('TRACKS/SUZUKA/SUZUKA.COLLISIONSCENE');
const suzLin = await D.load('TRACKS/SUZUKA/GTSTRACK.PT2');
const lmCol  = await D.load('TRACKS/LEMANS/LEMANS.COLLISIONSCENE');
const lmLin  = await D.load('TRACKS/LEMANS/GTSTRACK.PT2');
const pTxt   = td.decode(await D.load('CARS/VEHICLEPHYSICS/PORSCHER.TXT'));

let fails = 0;
function check(name, ok, detail) {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name.padEnd(32)} ${detail}`);
  if (!ok) fails++;
}

async function fresh(inner = 8) {
  const sim = await openSim(wasmBytes);
  sim.clear(inner);
  return sim;
}

const snapRoad = r => ({ found: r.found, rubber: r.rubber, marbles: r.marbles, dirt: r.dirt, water: r.water, temp: r.temp });

function startFromPt2(sim, lin) {
  const dv = new DataView(lin.buffer, lin.byteOffset, lin.byteLength);
  const nPts = dv.getInt32(8, true);
  const idx0 = dv.getInt32(12 + nPts * 80 + 8, true);
  const off = 12 + idx0 * 80 + 4;
  const l = sim.line(dv.getFloat32(off, true), dv.getFloat32(off + 4, true), dv.getFloat32(off + 8, true));
  return { x: l.x, y: l.y, z: l.z, heading: l.heading, s: l.s, left: l.left, right: l.right };
}

function walkLine(sim, st, dist) {
  let l = { ...st }, rem = Math.abs(dist), sgn = dist >= 0 ? 1 : -1;
  while (rem > 0.1) {
    const step = Math.min(4.0, rem);
    const n = sim.line(l.x + sgn * step * Math.cos(l.heading), l.y + sgn * step * Math.sin(l.heading), l.z);
    if (!n.found) break;
    l = { x: n.x, y: n.y, z: n.z, heading: n.heading, s: n.s, left: n.left, right: n.right, curve: n.curve };
    rem -= step;
  }
  return l;
}

// Find a tight corner apex on Suzuka (Turn 1 / Hairpin) for marble/rubber sampling
function findCorner(sim, s0, sTarget) {
  let best = walkLine(sim, s0, sTarget);
  for (let d = sTarget - 60; d <= sTarget + 60; d += 10) {
    const p = walkLine(sim, s0, d);
    if (Math.abs(p.curve) > Math.abs(best.curve)) best = p;
  }
  return best;
}

// ---- TEST 1: Initial road lattice on Suzuka & Le Mans (13.6 km), SimWorld <= 1 MB ----
{
  const sim = await fresh(8);
  const worldSize = sim.e.sim_world_size();
  sim.track(suzCol, suzLin);
  const s0 = startFromPt2(sim, suzLin);
  const apex = findCorner(sim, s0, 520);
  const lx = -Math.sin(apex.heading), ly = Math.cos(apex.heading);
  const outSgn = apex.curve > 0 ? -1 : 1; // outside of the corner
  const outOff = Math.min(4.2, (outSgn > 0 ? apex.left : apex.right) - 0.5);

  const vals = [];
  for (const r0 of [0.2, 0.5, 0.8]) {
    sim.weather.rubber = r0; sim.weather.road = 32;
    const on = snapRoad(sim.road(apex.x, apex.y, apex.z));
    const off = snapRoad(sim.road(apex.x + outSgn * lx * outOff, apex.y + outSgn * ly * outOff, apex.z));
    vals.push({ r0, on, off });
  }
  // Also verify Le Mans 13.6 km
  sim.clear(8); sim.track(lmCol, lmLin); sim.weather.rubber = 0.5;
  const lm0 = startFromPt2(sim, lmLin);
  const lmR = snapRoad(sim.road(lm0.x, lm0.y, lm0.z));

  const ok = worldSize <= 1048576 &&
    vals[0].on.found === 1 && lmR.found === 1 &&
    Math.abs(vals[0].on.rubber - 0.2) < 0.025 &&
    Math.abs(vals[1].on.rubber - 0.5) < 0.04 &&
    Math.abs(vals[2].on.rubber - 0.8) < 0.05 &&
    vals[2].on.rubber > vals[1].on.rubber + 0.25 &&
    vals[1].on.rubber > vals[0].on.rubber + 0.25 &&
    vals[1].on.rubber > vals[1].off.rubber + 0.35 &&
    vals[1].off.marbles > vals[1].on.marbles + 0.05 &&
    Math.abs(vals[1].on.temp - 32.0) < 0.1 &&
    Math.abs(lmR.rubber - 0.5) < 0.04;
  check('road_init_and_world_size', ok,
    `world=${(worldSize / 1024).toFixed(1)}KB (<=1024) rub(0.2,0.5,0.8)=[${vals.map(v => v.on.rubber.toFixed(2)).join(',')}] offRub=${vals[1].off.rubber.toFixed(2)} offMarb=${vals[1].off.marbles.toFixed(2)} lmRub=${lmR.rubber.toFixed(2)}`);
}

// ---- TEST 2: 24-car track evolution on green Suzuka (rubber, marbles, temp) vs evolve=0 ----
{
  const runPack = async (evolve) => {
    const sim = await fresh(8);
    sim.track(suzCol, suzLin);
    sim.weather.rubber = 0.2; sim.weather.evolve = evolve; sim.weather.road = 30; sim.weather.sun = 0.7;
    const s0 = startFromPt2(sim, suzLin);
    const sPole = walkLine(sim, s0, 160);
    const apex = findCorner(sim, s0, 520);
    const lx = -Math.sin(apex.heading), ly = Math.cos(apex.heading);
    const outSgn = apex.curve > 0 ? -1 : 1;
    const outOff = Math.min(4.0, (outSgn > 0 ? apex.left : apex.right) - 0.6);
    const beforeOn = snapRoad(sim.road(apex.x, apex.y, apex.z));
    const beforeOff = snapRoad(sim.road(apex.x + outSgn * lx * outOff, apex.y + outSgn * ly * outOff, apex.z));

    for (let i = 0; i < 24; i++) {
      sim.car(i, pTxt, 'porsche64', { trim: 1.0, fuel: 25 });
      const li = walkLine(sim, sPole, -(Math.floor(i / 2) * 8 + (i % 2) * 3.5));
      const sd = i % 2 === 0 ? 1.8 : -1.8;
      sim.place(i, li.x - Math.sin(li.heading) * sd, li.y + Math.cos(li.heading) * sd, li.z + 0.05, li.heading, 0);
      sim.inputs[i].mode = 3; sim.inputs[i].skill = 0.95 - (i % 8) * 0.015;
    }
    // Run 40 s so all 24 cars blast through Turn 1 & Turn 2 apexes
    for (let t = 0; t < 40 * 120; t++) sim.step();
    // Sample peak rubber & temp rise across Turn 1 / Turn 2 braking and cornering zone (s = 360..750 m)
    let maxRubGain = -9, maxMarbGain = -9, maxTempGain = -9;
    for (let d = 360; d <= 750; d += 15) {
      const p = walkLine(sim, s0, d);
      const rOn = sim.road(p.x, p.y, p.z);
      maxRubGain = Math.max(maxRubGain, rOn.rubber - 0.2);
      maxTempGain = Math.max(maxTempGain, rOn.temp - 30.0);
      const plx = -Math.sin(p.heading), ply = Math.cos(p.heading);
      for (const sd of [-3.5, -2.5, 2.5, 3.5]) {
        const rO = sim.road(p.x + plx * sd, p.y + ply * sd, p.z);
        if (rO.found) maxMarbGain = Math.max(maxMarbGain, rO.marbles);
      }
    }
    const afterOn = snapRoad(sim.road(apex.x, apex.y, apex.z));
    const afterOff = snapRoad(sim.road(apex.x + outSgn * lx * outOff, apex.y + outSgn * ly * outOff, apex.z));
    return { beforeOn, beforeOff, afterOn, afterOff, maxRubGain, maxMarbGain, maxTempGain };
  };
  const ev1 = await runPack(1.0);
  const ev0 = await runPack(0.0);
  const ok = ev1.maxRubGain > 0.05 && ev1.maxMarbGain > 0.08 && ev1.maxTempGain > 1.5 &&
    Math.abs(ev0.afterOn.rubber - ev0.beforeOn.rubber) < 1e-6 &&
    Math.abs(ev0.afterOff.marbles - ev0.beforeOff.marbles) < 1e-6;
  check('road_24car_evolution_vs_off', ok,
    `evolve=1: +rub=${ev1.maxRubGain.toFixed(3)} peakMarb=${ev1.maxMarbGain.toFixed(3)} +temp=${ev1.maxTempGain.toFixed(1)}C | evolve=0: dRub=${(ev0.afterOn.rubber - ev0.beforeOn.rubber).toExponential(1)}`);
}

// ---- TEST 3: Lap time green (rubber=0.2) vs baseline (0.5) vs rubbered (0.8) & road temp (6 C vs 32 C vs 54 C) ----
{
  const runSolo = async ({ rubber = 0.5, road = 32, air = 22, startT = 80, wear = 1, evolve = 1, fuelUse = 1, lapsTarget = 2 }) => {
    const sim = await fresh(8);
    sim.track(suzCol, suzLin);
    sim.weather.rubber = rubber; sim.weather.road = road; sim.weather.air = air;
    sim.weather.tyre_start = startT; sim.weather.tyre_wear = wear; sim.weather.evolve = evolve; sim.weather.fuel_use = fuelUse;
    sim.car(0, pTxt, 'porsche64', { trim: 1.0, fuel: 25 });
    const s0 = startFromPt2(sim, suzLin);
    const gripLine = sim.ground(s0.x, s0.y, s0.z + 1).grip;
    sim.place(0, s0.x, s0.y, s0.z + 0.05, s0.heading, 0);
    sim.inputs[0].mode = 3; sim.inputs[0].skill = 1.0;
    let laps = 0, prevS = s0.s, maxS = 0, tLap = 0, off3 = 0, walls = 0, maxGrain = 0;
    const times = [], wears = [];
    for (let t = 0; t < lapsTarget * 185 * 120; t++) {
      sim.step();
      const c = sim.cars[0];
      if (c.off_road >= 3) off3++;
      for (let k = 0; k < sim.eventCount(); k++) if (sim.events[k].other === -1) walls++;
      for (let w = 0; w < 4; w++) maxGrain = Math.max(maxGrain, c.wheel[w].grain);
      if (c.line_s > maxS) maxS = c.line_s;
      if (t > 240 && prevS > Math.max(800, maxS * 0.65) && c.line_s < 400) {
        laps++;
        times.push((t - tLap) / 120);
        wears.push(Math.max(...c.wheel.map(w => w.wear)));
        tLap = t;
        if (laps >= lapsTarget) break;
      }
      prevS = c.line_s;
    }
    const c = sim.cars[0];
    const avgTs = c.wheel.reduce((a, w) => a + w.tyre_surface, 0) / 4;
    return { times, wears, avgTs, maxGrain, off3, walls, gripLine };
  };
  const rGreen = await runSolo({ rubber: 0.2 });
  const rMid   = await runSolo({ rubber: 0.5 });
  const rHigh  = await runSolo({ rubber: 0.8 });
  const rCold  = await runSolo({ rubber: 0.5, road: 6, air: 8, startT: 50 });
  const rHot   = await runSolo({ rubber: 0.5, road: 54, air: 32, startT: 80 });

  const gripGainPct = (rHigh.gripLine / rGreen.gripLine - 1) * 100;
  const okRub = rMid.times[1] >= 128 && rMid.times[1] <= 133 &&
    gripGainPct > 3.5 && rGreen.times[1] > rMid.times[1] + 0.25 && rMid.times[1] > rHigh.times[1] + 0.20;
  check('road_rubber_laptime_suzuka', okRub,
    `L2: green(0.2)=${rGreen.times[1].toFixed(2)}s mid(0.5)=${rMid.times[1].toFixed(2)}s high(0.8)=${rHigh.times[1].toFixed(2)}s (delta=${(rGreen.times[1] - rHigh.times[1]).toFixed(2)}s, grip+${gripGainPct.toFixed(1)}%)`);

  const okTemp = rCold.times[1] > rMid.times[1] + 2.0 && rHot.times[1] > rMid.times[1] + 1.0 &&
    rCold.avgTs < rMid.avgTs - 18.0 && rHot.avgTs > rMid.avgTs + 5.0 && rCold.maxGrain > 0.02;
  check('road_temp_6C_32C_54C_suzuka', okTemp,
    `L2: 6C=${rCold.times[1].toFixed(2)}s(Ts=${rCold.avgTs.toFixed(1)}C,gr=${rCold.maxGrain.toFixed(2)}) 32C=${rMid.times[1].toFixed(2)}s(${rMid.avgTs.toFixed(1)}C) 54C=${rHot.times[1].toFixed(2)}s(${rHot.avgTs.toFixed(1)}C)`);

  // ---- TEST 4: Stint arc (cool start -> peak -> gradual fade -> cliff past 78%, still drivable) ----
  // Isolate pure tyre stint (fixed fuel, evolve=0, 12x wear over 5 laps -> ~26%, 48%, 68%, 85%, 99% wear)
  const rStint = await runSolo({ rubber: 0.5, startT: 52, wear: 12, evolve: 0, fuelUse: 0, lapsTarget: 5 });
  const tL = rStint.times, wL = rStint.wears;
  const okStint = tL.length === 5 && tL[0] > tL[1] + 2.0 && tL[2] > tL[1] + 0.4 && tL[4] > tL[2] + 3.0 &&
    wL[4] > 0.90 && rStint.off3 === 0 && rStint.walls === 0;
  check('tyre_stint_arc_and_cliff', okStint,
    `laps=[${tL.map(x => x.toFixed(2)).join(', ')}]s wear=[${wL.map(x => (x * 100).toFixed(0) + '%').join(',')}] off3=${rStint.off3} walls=${rStint.walls}`);
}

// ---- TEST 5: Dirt/gravel carry-back onto asphalt & sweeping by clean traffic ----
{
  const sim = await fresh(8);
  sim.track(suzCol, suzLin);
  sim.weather.rubber = 0.5; sim.weather.evolve = 1.0;
  sim.car(0, pTxt, 'porsche64', { trim: 1.0, fuel: 25 });
  const s0 = startFromPt2(sim, suzLin);
  // Find gravel beside Suzuka, run on it briefly to load tyres with dirt, then place onto clean straight asphalt
  let gx = 0, gy = 0, gz = 0, gh = 0;
  for (let d = 0; d < 2000 && !gx; d += 12) {
    const p = walkLine(sim, s0, d), lx = -Math.sin(p.heading), ly = Math.cos(p.heading);
    for (const sgn of [1, -1]) for (let o = 6; o <= 24; o += 2) {
      const g = sim.ground(p.x + sgn * lx * o, p.y + sgn * ly * o, p.z + 2);
      if (g.surface === 7) { gx = p.x + sgn * lx * o; gy = p.y + sgn * ly * o; gz = g.z; gh = p.heading; break; }
    }
  }
  sim.place(0, gx, gy, gz, gh, 22);
  sim.inputs[0].mode = 1; sim.inputs[0].throttle = 0.3; sim.inputs[0].auto_gear = 1; sim.inputs[0].auto_clutch = 1;
  for (let t = 0; t < 180; t++) sim.step();
  const dirtyTyre = sim.cars[0].wheel[0].dirt;

  // Now move that dirty car onto the clean main straight (without resetting tyres: place resets tyres, so drive onto road or test via pose?
  // Wait: sim_place resets tyres via sim_tyre_fit! Instead, place car just at the edge of the gravel Trap steering back onto the road!)
  // Better: place car on grass/gravel right beside the straight and steer cleanly back onto the road!
  sim.clear(8); sim.track(suzCol, suzLin); sim.weather.rubber = 0.5; sim.weather.evolve = 1.0;
  sim.car(0, pTxt, 'porsche64', { trim: 1.0, fuel: 25 });
  const pStr = walkLine(sim, s0, 80);
  const lx = -Math.sin(pStr.heading), ly = Math.cos(pStr.heading);
  // Find exact grass/road boundary beside pStr
  let offSgn = 1, offD = pStr.left + 2.0;
  const gCheck = sim.ground(pStr.x + lx * offD, pStr.y + ly * offD, pStr.z + 2);
  if (!gCheck.found || gCheck.surface < 5) { offSgn = -1; offD = pStr.right + 2.0; }
  const gStart = sim.ground(pStr.x + offSgn * lx * offD, pStr.y + offSgn * ly * offD, pStr.z + 2);
  const steerIn = -offSgn * 0.12;
  sim.place(0, pStr.x + offSgn * lx * offD, pStr.y + offSgn * ly * offD, gStart.z + 0.05, pStr.heading - offSgn * 0.14, 24);
  sim.inputs[0].mode = 1; sim.inputs[0].throttle = 0.4; sim.inputs[0].auto_gear = 1; sim.inputs[0].auto_clutch = 1;
  // Steer onto the racing line (side ~ 0), recording asphalt points, then inspect the committed trail behind the car
  const asphPts = [];
  for (let t = 0; t < 4 * 120; t++) {
    const c = sim.cars[0];
    sim.inputs[0].steer = Math.abs(c.line_side) > 0.8 ? steerIn : 0.0;
    sim.step();
    if (t % 12 === 0 && c.surface === 1 && Math.abs(c.line_side) < 2.5) asphPts.push([...c.pos]);
  }
  let dirtBeforeSweep = 0, dirtyPt = null;
  for (const pt of asphPts) {
    const r = sim.road(pt[0], pt[1], pt[2]);
    if (r.found && r.dirt > dirtBeforeSweep) { dirtBeforeSweep = r.dirt; dirtyPt = pt; }
  }
  const gripDirty = dirtyPt ? sim.ground(dirtyPt[0], dirtyPt[1], dirtyPt[2] + 1).grip : 1;
  // Clean cars drive directly over the dirty asphalt strip to sweep it clean
  if (dirtyPt) {
    const lnD = sim.line(dirtyPt[0], dirtyPt[1], dirtyPt[2]);
    const dirtySide = lnD.side;
    const pBack = walkLine(sim, { x: lnD.x, y: lnD.y, z: lnD.z, heading: lnD.heading, s: lnD.s }, -25);
    for (let pass = 0; pass < 8; pass++) {
      sim.place(0, pBack.x - Math.sin(pBack.heading) * dirtySide, pBack.y + Math.cos(pBack.heading) * dirtySide, pBack.z + 0.05, pBack.heading, 45);
      sim.inputs[0].mode = 1; sim.inputs[0].steer = 0; sim.inputs[0].throttle = 0.3; sim.inputs[0].auto_gear = 1; sim.inputs[0].auto_clutch = 1;
      for (let t = 0; t < 120; t++) sim.step();
    }
  }
  const dirtAfterSweep = dirtyPt ? sim.road(dirtyPt[0], dirtyPt[1], dirtyPt[2]).dirt : 1;
  const ok = dirtyTyre > 0.5 && dirtBeforeSweep > 0.05 && dirtAfterSweep < dirtBeforeSweep * 0.72;
  check('road_dirt_carryback_and_sweep', ok,
    `tyreDirt=${dirtyTyre.toFixed(2)} roadDirt=${dirtBeforeSweep.toFixed(3)} gripDirty=${gripDirty.toFixed(3)} afterSweep=${dirtAfterSweep.toFixed(3)}`);
}

// ---- TEST 6: Marbles pickup on hot tyres & faster scrub-off when weaving ----
{
  const sim = await fresh(8);
  sim.track(suzCol, suzLin);
  sim.weather.rubber = 0.9; sim.weather.tyre_start = 92; sim.weather.evolve = 1.0;
  sim.car(0, pTxt, 'porsche64', { trim: 1.0, fuel: 25 });
  const s0 = startFromPt2(sim, suzLin);
  // Start on the long main straight (s ~ 10..260 m) off-line in marbles, then scrub straight vs weave down the straight
  let mx = 0, my = 0, mz = 0, mh = 0, mSide = 0, bestM = 0;
  for (let d = 0; d <= 180; d += 10) {
    const p = walkLine(sim, s0, d), lx = -Math.sin(p.heading), ly = Math.cos(p.heading);
    for (const sgn of [1, -1]) {
      const lim = (sgn > 0 ? p.left : p.right) - 1.2;
      if (lim < 3.5) continue;
      const off = Math.min(5.2, lim);
      const px = p.x + sgn * lx * off, py = p.y + sgn * ly * off;
      const g = sim.ground(px, py, p.z + 1.5);
      const r = sim.road(px, py, p.z);
      if (g.surface === 1 && r.found && r.marbles > bestM) {
        bestM = r.marbles; mx = px; my = py; mz = g.z; mh = p.heading; mSide = sgn * off;
      }
    }
  }
  sim.place(0, mx, my, mz + 0.05, mh, 38);
  sim.inputs[0].mode = 3; sim.inputs[0].skill = 1.0; sim.inputs[0].side = mSide;
  let peakPickup = 0;
  for (let t = 0; t < 2 * 120; t++) {
    sim.step();
    for (let w = 0; w < 4; w++) peakPickup = Math.max(peakPickup, sim.cars[0].wheel[w].pickup);
  }
  // Bring cleanly back onto the main straight racing line, save snapshot, then compare straight vs weaving on clean asphalt
  for (let t = 0; t < 120; t++) { sim.inputs[0].mode = 3; sim.inputs[0].skill = 1.0; sim.inputs[0].side = 0; sim.step(); }
  const startScrub = sim.cars[0].wheel.reduce((a, w) => a + w.pickup, 0) / 4;
  const snapPick = sim.save();
  const runScrub = (weave) => {
    sim.restore(snapPick);
    sim.inputs[0].mode = 1; sim.inputs[0].auto_gear = 1; sim.inputs[0].auto_clutch = 1; sim.inputs[0].tc = 0.5;
    for (let t = 0; t < 2 * 120; t++) {
      const c = sim.cars[0];
      sim.inputs[0].throttle = c.speed < 40 ? 0.50 : 0.10;
      sim.inputs[0].brake = 0;
      sim.inputs[0].steer = weave ? 0.14 * Math.sin(t * 0.22) : 0.0;
      sim.step();
    }
    return sim.cars[0].wheel.reduce((a, w) => a + w.pickup, 0) / 4;
  };
  const pStraight = runScrub(false);
  const pWeave = runScrub(true);
  const ok = bestM > 0.10 && peakPickup > 0.08 && pStraight < startScrub * 0.85 && pWeave < pStraight * 0.90;
  check('tyre_marbles_pickup_and_weave', ok,
    `roadMarb=${bestM.toFixed(2)} peakPickup=${peakPickup.toFixed(3)} scrub(${startScrub.toFixed(3)}->straight=${pStraight.toFixed(3)}, weave=${pWeave.toFixed(3)})`);
}

// ---- TEST 7: Water pressed away by passing cars & runback in storm (sim_depth stays base) ----
{
  const sim = await fresh(8);
  sim.track(suzCol, suzLin);
  const sky = roadWeather(sim, { kind: 'storm', seed: 5 });
  sky.update(60);
  sim.weather.evolve = 1.0;
  const s0 = startFromPt2(sim, suzLin);
  const pWet = walkLine(sim, s0, 120);
  const baseDepth = sim.e.sim_depth(pWet.x, -pWet.y, 0);
  const jsDepth = depth(sky.now, pWet.x, -pWet.y, 0);
  const wBefore = sim.road(pWet.x, pWet.y, pWet.z).water;

  // Send 6 wet-tyre cars over pWet at 55 m/s
  for (let i = 0; i < 6; i++) {
    sim.car(i, pTxt, 'porsche64', { trim: 1.0, fuel: 25 });
    const pi = walkLine(sim, pWet, -(12 + i * 10));
    sim.place(i, pi.x, pi.y, pi.z + 0.05, pi.heading, 55);
    sim.inputs[i].mode = 3; sim.inputs[i].skill = 1.0;
  }
  let leadUnder = 0, tailUnder = 0;
  for (let t = 0; t < 2 * 120; t++) {
    sim.step();
    if (Math.abs(sim.cars[0].line_s - pWet.s) < 6 && !leadUnder) leadUnder = sim.cars[0].wheel[0].under;
    if (Math.abs(sim.cars[5].line_s - pWet.s) < 6 && !tailUnder) tailUnder = sim.cars[5].wheel[0].under;
  }
  const wCleared = sim.road(pWet.x, pWet.y, pWet.z).water;
  // Let water run back for 10 s with cars far away
  for (let t = 0; t < 10 * 120; t++) sim.step();
  const wRefill = sim.road(pWet.x, pWet.y, pWet.z).water;

  const ok = baseDepth === jsDepth && Math.abs(wBefore - baseDepth) < 1e-6 &&
    wCleared < wBefore * 0.72 && tailUnder < leadUnder * 0.80 && wRefill > wCleared + (wBefore - wCleared) * 0.55;
  check('road_water_clearing_and_runback', ok,
    `base=${baseDepth.toFixed(2)}mm cleared=${wCleared.toFixed(2)}mm refill10s=${wRefill.toFixed(2)}mm leadUnder=${leadUnder.toFixed(2)}mm tailUnder=${tailUnder.toFixed(2)}mm`);
}

// ---- TEST 8: Lone car must NOT self-feed (dry, rain, storm: evolve=1 vs evolve=0 within 0.5 s every lap) ----
{
  const runLone = async (kind, evolve, lapsTarget) => {
    const sim = await fresh(8);
    sim.track(suzCol, suzLin);
    const sky = kind === 'dry' ? null : roadWeather(sim, { kind, seed: 5 });
    sim.weather.evolve = evolve;
    sim.car(0, pTxt, 'porsche64', { trim: 1.0, fuel: 40 });
    const fit = sim.weather.wet >= 0.6 ? 4 : sim.weather.wet >= 0.25 ? 3 : 1;
    sim.service(0, -1, fit);
    const l = sim.line(0, 0, 0);
    sim.place(0, l.x, l.y, l.z, l.heading, 30);
    Object.assign(sim.inputs[0], { mode: 3, skill: 1, auto_gear: 1, auto_clutch: 1 });
    const me = sim.cars[0];
    let last = me.laps, t0 = 0, waterLeak = 0;
    const times = [];
    for (let k = 0; k < 120 * 260 * lapsTarget && times.length < lapsTarget; k++) {
      sky?.update(k / 120);
      sim.step();
      if (kind === 'storm' && evolve > 0 && (k & 7) === 0) {
        const r = sim.road(me.pos[0], me.pos[1], me.pos[2]);
        const ln = sim.line(me.pos[0], me.pos[1], me.pos[2]);
        const base = sim.e.sim_depth(me.pos[0], -me.pos[1], Math.abs(ln.offset ?? 0));
        if (base - r.water > waterLeak) waterLeak = base - r.water;
      }
      if (me.laps > last) { last = me.laps; times.push((k - t0) / 120); t0 = k; }
    }
    return { times, waterLeak };
  };
  const d1 = await runLone('dry', 1, 2),   d0 = await runLone('dry', 0, 2);
  const r1 = await runLone('rain', 1, 3),  r0 = await runLone('rain', 0, 3);
  const s1 = await runLone('storm', 1, 3), s0 = await runLone('storm', 0, 3);
  const maxDiff = (a, b) => Math.max(...a.map((x, i) => Math.abs(x - b[i])));
  const dd = maxDiff(d1.times, d0.times), dr = maxDiff(r1.times, r0.times), ds = maxDiff(s1.times, s0.times);
  const ok = d1.times.length === 2 && r1.times.length === 3 && s1.times.length === 3
    && dd < 0.35 && dr < 0.50 && ds < 0.50 && s1.waterLeak < 0.01;
  check('road_lone_car_no_self_feed', ok,
    `max|ev1-ev0| dry=${dd.toFixed(2)}s rain=${dr.toFixed(2)}s(${r1.times.map(x=>x.toFixed(1))}/${r0.times.map(x=>x.toFixed(1))}) storm=${ds.toFixed(2)}s(${s1.times.map(x=>x.toFixed(1))}/${s0.times.map(x=>x.toFixed(1))}) leak=${s1.waterLeak.toFixed(3)}mm`);
}

// ---- TEST 9: Following car (0.5 to 1.5 s behind in storm) gains from lead car's cleared water track ----
{
  const runFollow = async (gapS, evolve) => {
    const sim = await fresh(8);
    // Dead-straight 800 m Mulsanne puddle stretch so both cars share the exact same wheel tracks
    sim.track(lmCol, lmLin);
    const sky = roadWeather(sim, { kind: 'storm', seed: 5 });
    sky.update(240);
    sim.weather.evolve = evolve;
    const s0 = startFromPt2(sim, lmLin);
    let bestD = 2000, bestDepth = 0;
    for (let d = 1500; d < 6000; d += 50) {
      let straight = true, sum = 0;
      for (let o = 0; o <= 800; o += 25) {
        const q = walkLine(sim, s0, d + o);
        if (Math.abs(q.curve) > 0.0002) { straight = false; break; }
        sum += sim.e.sim_depth(q.x, -q.y, 0);
      }
      if (straight && sum > bestDepth) { bestDepth = sum; bestD = d; }
    }
    const pStart = walkLine(sim, s0, bestD);
    const pEnd = walkLine(sim, s0, bestD + 800);
    const hdg = Math.atan2(pEnd.y - pStart.y, pEnd.x - pStart.x);
    const gapK = Math.round(gapS * 120);
    sim.car(0, pTxt, 'porsche64', { trim: 0.0, fuel: 25 });
    sim.service(0, -1, 4);
    sim.place(0, pStart.x, pStart.y, pStart.z + 0.05, hdg, 55);
    Object.assign(sim.inputs[0], { mode: 1, auto_gear: 1, auto_clutch: 1, throttle: 1.0, abs: 1 });
    for (let k = 0; k < gapK; k++) { sky.update(240 + k / 120); sim.step(); }
    sim.car(1, pTxt, 'porsche64', { trim: 0.0, fuel: 25 });
    sim.service(1, -1, 4);
    sim.place(1, pStart.x, pStart.y, pStart.z + 0.05, hdg, 55);
    Object.assign(sim.inputs[1], { mode: 1, auto_gear: 1, auto_clutch: 1, throttle: 1.0, abs: 1 });
    const c0 = sim.cars[0], c1 = sim.cars[1];
    let u0Sum = 0, u1Sum = 0, l1Sum = 0, gapSum = 0, n = 0, dist1 = 0, t600 = 0, vEnd = 0;
    for (let k = 0; k < 14 * 120; k++) {
      sky.update(240 + (gapK + k) / 120);
      sim.step();
      if (k >= 12) {
        dist1 += c1.speed / 120;
        if (dist1 >= 600) { t600 = k / 120; vEnd = c1.speed; break; }
        u0Sum += 0.25 * (c0.wheel[0].under + c0.wheel[1].under + c0.wheel[2].under + c0.wheel[3].under);
        u1Sum += 0.25 * (c1.wheel[0].under + c1.wheel[1].under + c1.wheel[2].under + c1.wheel[3].under);
        for (let w = 0; w < 4; w++) l1Sum += 0.25 * sim.e.sim_water(1, w, 1);
        gapSum += Math.hypot(c0.pos[0] - c1.pos[0], c0.pos[1] - c1.pos[1]) / Math.max(10, c1.speed);
        n++;
      }
    }
    return { u0: u0Sum / n, u1: u1Sum / n, lift1: l1Sum / n, gap: gapSum / n, t600, vEnd: vEnd * 3.6 };
  };
  const g06_1 = await runFollow(0.6, 1.0), g06_0 = await runFollow(0.6, 0.0);
  const g12_1 = await runFollow(1.2, 1.0), g12_0 = await runFollow(1.2, 0.0);
  const leadClean = Math.abs(g06_1.u0 - g06_0.u0) < 0.02 && Math.abs(g12_1.u0 - g12_0.u0) < 0.02;
  const inWindow = g06_1.gap >= 0.5 && g06_1.gap <= 1.5 && g12_1.gap >= 0.5 && g12_1.gap <= 1.5;
  const gain06 = g06_1.u1 < g06_0.u1 * 0.70 && g06_1.lift1 < g06_0.lift1 * 0.70 && g06_1.vEnd > g06_0.vEnd + 1.0 && g06_1.t600 < g06_0.t600;
  const gain12 = g12_1.u1 < g12_0.u1 * 0.78 && g12_1.lift1 < g12_0.lift1 * 0.78 && g12_1.vEnd > g12_0.vEnd + 0.8 && g12_1.t600 < g12_0.t600;
  const decaysWithGap = (1 - g06_1.u1 / g06_0.u1) > (1 - g12_1.u1 / g12_0.u1);
  check('road_storm_following_gain', leadClean && inWindow && gain06 && gain12 && decaysWithGap,
    `0.6s(${g06_1.gap.toFixed(2)}s): u=${g06_0.u1.toFixed(2)}->${g06_1.u1.toFixed(2)}mm(-${((1-g06_1.u1/g06_0.u1)*100).toFixed(0)}%) lift=${(g06_0.lift1*100).toFixed(1)}->${(g06_1.lift1*100).toFixed(1)}% v=${g06_0.vEnd.toFixed(1)}->${g06_1.vEnd.toFixed(1)}km/h | 1.2s(${g12_1.gap.toFixed(2)}s): u=${g12_0.u1.toFixed(2)}->${g12_1.u1.toFixed(2)}mm(-${((1-g12_1.u1/g12_0.u1)*100).toFixed(0)}%) lift=${(g12_0.lift1*100).toFixed(1)}->${(g12_1.lift1*100).toFixed(1)}% leadU=${g06_0.u0.toFixed(2)}/${g06_1.u0.toFixed(2)}`);
}

// ---- TEST 10: Whole-world save/restore determinism with live evolving road ----
{
  const sim = await fresh(8);
  sim.track(suzCol, suzLin);
  const sky = roadWeather(sim, { kind: 'rain', seed: 5 }); sky.update(60);
  sim.weather.rubber = 0.4; sim.weather.evolve = 1.0;
  const s0 = startFromPt2(sim, suzLin);
  for (let i = 0; i < 4; i++) {
    sim.car(i, pTxt, 'porsche64', { trim: 1.0, fuel: 25 });
    const pi = walkLine(sim, s0, 40 - i * 12);
    sim.place(i, pi.x, pi.y, pi.z + 0.05, pi.heading, 35);
    sim.inputs[i].mode = 3; sim.inputs[i].skill = 0.95;
  }
  for (let t = 0; t < 120; t++) sim.step();
  const snap = sim.save();
  for (let t = 0; t < 180; t++) sim.step();
  const h1 = createHash('sha256').update(sim.save()).digest('hex').slice(0, 16);
  sim.restore(snap);
  for (let t = 0; t < 180; t++) sim.step();
  const h2 = createHash('sha256').update(sim.save()).digest('hex').slice(0, 16);
  check('road_save_restore_determinism', h1 === h2 && snap.length <= 1048576,
    `hash1=${h1} hash2=${h2} size=${snap.length}B`);
}

if (fails) { console.error(`FAILED ${fails} check(s)`); process.exit(1); }
console.log('ALL ROAD CHECKS PASSED');
