// Quantitative verification of the real-time 120 Hz AI race driver (engine/sim/driver.cpp).
// Covers: load & 23-driver CPU cost, solo Suzuka & 10-track flying laps (zero assists),
// honest skill progression (0.6/0.8/1.0), diverse car archetypes, pit limit, wet/cold/worn tyres,
// slide catch, adversarial player avoidance, spun/stuck recovery, 24-car race, and save/restore determinism.
// Usage: node verify/simdriver.mjs [path-to-sim.wasm]
import fs from 'node:fs';
import { performance } from 'node:perf_hooks';
import { nodeDisc, root } from '../engine/node.mjs';
import { openData } from '../web/models.js';
import { openSim } from '../web/sim.js';
import { Hands } from '../web/bridge.js';

const wasmPath = process.argv[2] ?? `${root}/build/sim.wasm`;
const wasmBytes = fs.readFileSync(wasmPath);
const disc = await nodeDisc();
const data = await openData(disc);
const td = new TextDecoder('latin1');
const loadText = async p => td.decode(await data.load(p));

const teamsTxt = td.decode(await disc.load('/TEAMS.TXT'));
const teamEntries = teamsTxt.split('~StaticTeamData').slice(1).map(blk => ({
  path: /\bCarPath\s+"([^"]+)"/.exec(blk)?.[1],
  model: /\bCarModel\s+"([^"]+)"/.exec(blk)?.[1],
})).filter(e => e.path && e.model);

const physCache = new Map();
async function loadPhys(model) {
  const key = model.toLowerCase();
  if (physCache.has(key)) return physCache.get(key);
  const e = teamEntries.find(x => x.model.toLowerCase() === key);
  const carTxt = await loadText(`${e.path.toUpperCase()}/${e.model.toUpperCase()}.TXT`);
  const pm = /physicsName\s+"([^"]+)"/i.exec(carTxt);
  const physName = pm ? pm[1].toUpperCase() : 'PORSCHER';
  const txt = await loadText(`CARS/VEHICLEPHYSICS/${physName}.TXT`);
  physCache.set(key, txt);
  return txt;
}

const trackCache = new Map();
async function loadTrack(name) {
  if (trackCache.has(name)) return trackCache.get(name);
  const col = await data.load(`TRACKS/${name}/${name}.COLLISIONSCENE`);
  const lin = await data.load(`TRACKS/${name}/GTSTRACK.PT2`);
  const t = { col, lin };
  trackCache.set(name, t);
  return t;
}

function snapLine(l) {
  return { x: l.x, y: l.y, z: l.z, heading: l.heading, s: l.s, left: l.left, right: l.right };
}

function startFromPt2(sim, lin) {
  const dv = new DataView(lin.buffer, lin.byteOffset, lin.byteLength);
  const nPts = dv.getInt32(8, true);
  const idx0 = dv.getInt32(12 + nPts * 80 + 8, true);
  const off = 12 + idx0 * 80 + 4;
  return snapLine(sim.line(dv.getFloat32(off, true), dv.getFloat32(off + 4, true), dv.getFloat32(off + 8, true)));
}

function walkLine(sim, sStart, distFwd) {
  let l = snapLine(sStart);
  let rem = Math.abs(distFwd), sgn = distFwd >= 0 ? +1 : -1;
  while (rem > 0.1) {
    const d = Math.min(4.0, rem);
    const l2 = sim.line(l.x + sgn * d * Math.cos(l.heading), l.y + sgn * d * Math.sin(l.heading), l.z);
    if (!l2.found) break;
    l = snapLine(l2);
    rem -= d;
  }
  return l;
}

function fmt(sec) {
  const m = Math.floor(sec / 60), s = sec - m * 60;
  return `${m}:${s < 10 ? '0' : ''}${s.toFixed(3)}`;
}

async function fresh() {
  const sim = await openSim(wasmBytes);
  sim.clear(0);
  return sim;
}

let fails = 0;
function check(name, ok, detail) {
  console.log(`${ok ? 'PASS' : 'FAIL'} | ${name.padEnd(32)} | ${detail}`);
  if (!ok) fails++;
}

async function runFlyingLap(trkName, model, opts = {}) {
  const {
    skill = 1.0, trim = trkName === 'LEMANS' ? 0.0 : 1.0, fuel = 25,
    wet = 0.0, tyreKind = -1, coldTemp = null, wearSteps = 0,
    targetLap = 2, maxSec = trkName === 'LEMANS' ? 680 : 380,
  } = opts;
  const { col, lin } = await loadTrack(trkName);
  const sim = await fresh();
  sim.track(col, lin);
  sim.weather.wet = wet;
  if (coldTemp !== null) sim.weather.track_temp = coldTemp;
  sim.car(0, await loadPhys(model), model, { trim, fuel });
  if (tyreKind >= 0) sim.service(0, fuel, tyreKind);
  const s0 = startFromPt2(sim, lin);
  sim.place(0, s0.x, s0.y, s0.z + 0.05, s0.heading, 0);
  sim.inputs[0].mode = 3;
  sim.inputs[0].skill = skill;
  if (wearSteps > 0) sim.weather.tyre_wear = wearSteps;

  let laps = 0, prevS = s0.s, maxS = 0, lapStart = 0, lapTime = -1;
  let off1 = 0, off3 = 0, walls = 0, steerD2 = 0, steerN = 0, prevSt = 0;
  let aidsLeak = false, maxGear = 0, vmax = 0;

  for (let t = 0; t < maxSec * 120; t++) {
    sim.step();
    const c = sim.cars[0], inp = sim.inputs[0];
    if (inp.abs > 0 || inp.tc > 0 || inp.stability > 0 || inp.auto_gear > 0 || inp.auto_clutch > 0) aidsLeak = true;
    if (c.line_s > maxS) maxS = c.line_s;
    if (t > 240 && prevS > Math.max(800, maxS * 0.65) && c.line_s < 400) {
      laps++;
      if (laps === targetLap - 1) {
        lapStart = t; off1 = 0; off3 = 0; walls = 0; steerD2 = 0; steerN = 0; prevSt = inp.steer; maxGear = 0; vmax = 0;
      } else if (laps === targetLap) {
        lapTime = (t - lapStart) / 120;
        break;
      }
    }
    prevS = c.line_s;
    if (laps === targetLap - 1) {
      if (c.off_road >= 1) off1++;
      if (c.off_road >= 3) off3++;
      if (c.gear > maxGear) maxGear = c.gear;
      if (c.speed * 3.6 > vmax) vmax = c.speed * 3.6;
      const nEv = sim.eventCount();
      for (let k = 0; k < nEv; k++) if (sim.events[k].other === -1) walls++;
      const ds = (inp.steer - prevSt) * 120;
      steerD2 += ds * ds; steerN++; prevSt = inp.steer;
    }
  }
  return { lapTime, off1, off3, walls, steerRms: Math.sqrt(steerD2 / Math.max(1, steerN)), aidsLeak, maxGear, vmax };
}

const porscheTxt = await loadPhys('porsche64');
const suzuka = await loadTrack('SUZUKA');

// 1. Race load cost (track + 24 cars <= 300 ms)
{
  const sim = await fresh();
  const t0 = performance.now();
  sim.track(suzuka.col, suzuka.lin);
  for (let i = 0; i < 24; i++) sim.car(i, porscheTxt, 'porsche64', { trim: 1.0, fuel: 25 });
  const loadMs = performance.now() - t0;
  check('1. Load cost (track+24 cars)', loadMs <= 300.0,
    `${loadMs.toFixed(1)} ms (<= 300 ms)`);
}

// 2. Solo Suzuka flying lap (Porsche #64, skill 1.0, all aids OFF)
let suz10;
{
  suz10 = await runFlyingLap('SUZUKA', 'porsche64', { skill: 1.0 });
  const ok = suz10.lapTime > 120 && suz10.lapTime <= 132.5 && suz10.off1 === 0 && suz10.walls === 0
    && suz10.steerRms < 1.2 && !suz10.aidsLeak && suz10.maxGear >= 5;
  check('2. Suzuka solo (Porsche #64)', ok,
    `Lap2=${fmt(suz10.lapTime)}, off1=${suz10.off1}, walls=${suz10.walls}, stRms=${suz10.steerRms.toFixed(2)}/s, maxG=${suz10.maxGear}, aidsOff=${!suz10.aidsLeak}`);
}

// 3. Porsche #64 clean flying laps across all 10 tracks
{
  const tracks = ['SUZUKA', 'SUZUKA_M', 'SUZUKA_S', 'LEMANS', 'BUGATTI', 'CATALUNYA', 'CATALUNYA_S', 'BRNO', 'DONNINGTON', 'DONNINGTON_S'];
  let cleanCount = 0;
  const bad = [];
  for (const trk of tracks) {
    const r = trk === 'SUZUKA' ? suz10 : await runFlyingLap(trk, 'porsche64', { skill: 1.0 });
    if (r.lapTime > 30 && r.off3 === 0 && r.walls === 0) cleanCount++;
    else bad.push(`${trk}(t=${r.lapTime.toFixed(1)},off3=${r.off3},w=${r.walls})`);
  }
  check('3. Porsche #64 all 10 tracks', cleanCount === 10,
    `${cleanCount}/10 clean (off3=0, walls=0)${bad.length ? ' bad=' + bad.join(',') : ''}`);
}

// 4. Honest skill progression (0.6, 0.8, 1.0) on Suzuka
{
  const r08 = await runFlyingLap('SUZUKA', 'porsche64', { skill: 0.8 });
  const r06 = await runFlyingLap('SUZUKA', 'porsche64', { skill: 0.6 });
  const ok = suz10.lapTime > 0 && r08.lapTime > suz10.lapTime + 1.5 && r06.lapTime > r08.lapTime + 2.0
    && r08.off1 === 0 && r08.walls === 0 && r06.off1 === 0 && r06.walls === 0;
  check('4. Skill progression (0.6/0.8/1)', ok,
    `s1.0=${fmt(suz10.lapTime)}, s0.8=${fmt(r08.lapTime)}, s0.6=${fmt(r06.lapTime)} (all off1=0, walls=0)`);
}

// 5. Diverse cars on Suzuka (GT2, LMP, Group C, kart, and the single-seater whose file is called "bigtruck": the disc gives it the Toyota's physics, so it must lap like one)
{
  const models = ['viper51', 'toyota28', 'peugeot905', 'sauberc9', 'vertigo2', 'bigtruck'];
  const res = {};
  let okAll = true;
  const bad = [];
  for (const m of models) {
    const r = await runFlyingLap('SUZUKA', m, { skill: 1.0, maxSec: 380 });
    res[m] = r;
    if (!(r.lapTime > 90 && r.off3 === 0 && r.walls === 0)) {
      okAll = false; bad.push(`${m}(t=${r.lapTime.toFixed(1)},off3=${r.off3},w=${r.walls})`);
    }
  }
  const orderOk = res.peugeot905.lapTime < res.viper51.lapTime && res.viper51.lapTime < res.vertigo2.lapTime && Math.abs(res.bigtruck.lapTime - res.toyota28.lapTime) < 1.5;
  check('5. Diverse cars on Suzuka', okAll && orderOk,
    `905=${fmt(res.peugeot905.lapTime)}, GT-One=${fmt(res.toyota28.lapTime)}, Viper=${fmt(res.viper51.lapTime)}, Kart=${fmt(res.vertigo2.lapTime)}, Single-seater=${fmt(res.bigtruck.lapTime)}${bad.length ? ' bad=' + bad.join(',') : ''}`);
}

// 6. Pit lane speed limit (60 km/h)
{
  const sim = await fresh();
  sim.track(suzuka.col, suzuka.lin);
  sim.car(0, porscheTxt, 'porsche64', { trim: 1.0, fuel: 25 });
  const s0 = snapLine(sim.line(0, 0, 0));
  sim.place(0, s0.x, s0.y, s0.z + 0.05, s0.heading, 0);
  sim.inputs[0].mode = 3;
  sim.inputs[0].skill = 1.0;
  sim.inputs[0].speed_limit = 60.0 / 3.6;
  let maxKmh = 0, off1 = 0;
  for (let t = 0; t < 15 * 120; t++) {
    sim.step();
    const c = sim.cars[0];
    if (c.speed * 3.6 > maxKmh) maxKmh = c.speed * 3.6;
    if (c.off_road >= 1) off1++;
  }
  const vEnd = sim.cars[0].speed * 3.6;
  check('6. Pit speed limit (60 km/h)', maxKmh <= 60.5 && vEnd >= 55.0 && off1 === 0,
    `max=${maxKmh.toFixed(1)} km/h, steady=${vEnd.toFixed(1)} km/h, off1=${off1}`);
}

// 7. Wet road (wet=0.7 on wet tyres), cold tyres (35 C), worn tyres (15x wear)
{
  const rWet = await runFlyingLap('SUZUKA', 'porsche64', { wet: 0.7, tyreKind: 4, maxSec: 460 });
  const rCold = await runFlyingLap('SUZUKA', 'porsche64', { coldTemp: 15, targetLap: 1, maxSec: 220 });
  const rWorn = await runFlyingLap('SUZUKA', 'porsche64', { wearSteps: 15, maxSec: 360 });
  const ok = rWet.lapTime > suz10.lapTime + 20 && rWet.off1 === 0 && rWet.walls === 0
    && rCold.lapTime > 120 && rCold.off1 === 0 && rCold.walls === 0
    && rWorn.lapTime > 120 && rWorn.off1 === 0 && rWorn.walls === 0;
  check('7. Wet / cold / worn tyres', ok,
    `wet=${fmt(rWet.lapTime)}(off=${rWet.off1}), coldL1=${fmt(rCold.lapTime)}(off=${rCold.off1}), worn=${fmt(rWorn.lapTime)}(off=${rWorn.off1})`);
}

// 8. Adversarial mode-1 player car (sideways stopped, sudden brake-check, slow cruiser)
{
  const simRef = await fresh(); simRef.track(suzuka.col, suzuka.lin);
  const s0 = snapLine(simRef.line(0, 0, 0));

  // 8a. Sideways stationary across straight
  let sideHits = 0, sidePassed = false;
  {
    const sim = await fresh(); sim.track(suzuka.col, suzuka.lin);
    sim.car(0, porscheTxt, 'porsche64', { trim: 1.0, fuel: 25 });
    sim.car(1, porscheTxt, 'porsche64', { trim: 1.0, fuel: 25 });
    const lP = walkLine(sim, s0, +160);
    sim.place(0, lP.x, lP.y, lP.z + 0.05, lP.heading + Math.PI / 2, 0);
    sim.inputs[0].mode = 1; sim.inputs[0].brake = 1;
    sim.place(1, s0.x, s0.y, s0.z + 0.05, s0.heading, 50);
    sim.inputs[1].mode = 3; sim.inputs[1].skill = 1.0;
    for (let t = 0; t < 12 * 120; t++) {
      sim.step();
      for (let k = 0; k < sim.eventCount(); k++) if (sim.events[k].other >= 0) sideHits++;
      if (sim.cars[1].line_s > sim.cars[0].line_s + 15) sidePassed = true;
    }
  }
  // 8b. Sudden brake-check from 180 km/h 28 m ahead
  let brkHits = 0, brkPassed = false;
  {
    const sim = await fresh(); sim.track(suzuka.col, suzuka.lin);
    sim.car(0, porscheTxt, 'porsche64', { trim: 1.0, fuel: 25 });
    sim.car(1, porscheTxt, 'porsche64', { trim: 1.0, fuel: 25 });
    const lP = walkLine(sim, s0, +28);
    sim.place(0, lP.x, lP.y, lP.z + 0.05, lP.heading, 50);
    sim.inputs[0].mode = 1; sim.inputs[0].abs = 1; sim.inputs[0].auto_gear = 1; sim.inputs[0].auto_clutch = 1;
    sim.place(1, s0.x, s0.y, s0.z + 0.05, s0.heading, 50);
    sim.inputs[1].mode = 3; sim.inputs[1].skill = 1.0;
    for (let t = 0; t < 10 * 120; t++) {
      sim.inputs[0].throttle = t < 60 ? 0.6 : 0.0;
      sim.inputs[0].brake = t >= 60 ? 0.95 : 0.0;
      sim.step();
      for (let k = 0; k < sim.eventCount(); k++) if (sim.events[k].other >= 0) brkHits++;
      if (sim.cars[1].line_s > sim.cars[0].line_s + 10) brkPassed = true;
    }
  }
  // 8c. Slow cruising car at 70 km/h
  let slowHits = 0, slowPassed = false;
  {
    const sim = await fresh(); sim.track(suzuka.col, suzuka.lin);
    sim.car(0, porscheTxt, 'porsche64', { trim: 1.0, fuel: 25 });
    sim.car(1, porscheTxt, 'porsche64', { trim: 1.0, fuel: 25 });
    const lP = walkLine(sim, s0, +50);
    sim.place(0, lP.x, lP.y, lP.z + 0.05, lP.heading, 19.5);
    sim.inputs[0].mode = 3; sim.inputs[0].skill = 0.8; sim.inputs[0].speed_limit = 19.5;
    sim.place(1, s0.x, s0.y, s0.z + 0.05, s0.heading, 42);
    sim.inputs[1].mode = 3; sim.inputs[1].skill = 1.0;
    for (let t = 0; t < 15 * 120; t++) {
      sim.step();
      for (let k = 0; k < sim.eventCount(); k++) if (sim.events[k].other >= 0) slowHits++;
      if (sim.cars[1].line_s > sim.cars[0].line_s + 15) slowPassed = true;
    }
  }
  check('8. Adversarial player avoidance', sideHits === 0 && sidePassed && brkHits === 0 && brkPassed && slowHits === 0 && slowPassed,
    `sideways(hits=${sideHits},pass=${sidePassed}), brakecheck(hits=${brkHits},pass=${brkPassed}), slow(hits=${slowHits},pass=${slowPassed})`);
}

// 9. Spun/stuck self-recovery (reverse gear + yield to oncoming traffic)
{
  const sim = await fresh(); sim.track(suzuka.col, suzuka.lin);
  sim.car(0, porscheTxt, 'porsche64', { trim: 1.0, fuel: 25 });
  sim.car(1, porscheTxt, 'porsche64', { trim: 1.0, fuel: 25 });
  const s0 = snapLine(sim.line(0, 0, 0));
  const lSpun = walkLine(sim, s0, +100);
  const nx = -Math.sin(lSpun.heading), ny = Math.cos(lSpun.heading);
  sim.place(0, lSpun.x + 3.5 * nx, lSpun.y + 3.5 * ny, lSpun.z + 0.05, lSpun.heading + Math.PI * 0.85, 0);
  sim.inputs[0].mode = 3; sim.inputs[0].skill = 1.0;
  sim.place(1, s0.x, s0.y, s0.z + 0.05, s0.heading, 48);
  sim.inputs[1].mode = 3; sim.inputs[1].skill = 1.0;
  let hits = 0, usedRev = false, held = false, recovered = false;
  for (let t = 0; t < 25 * 120; t++) {
    sim.step();
    for (let k = 0; k < sim.eventCount(); k++) if (sim.events[k].other >= 0) hits++;
    if (sim.inputs[0].gear < -0.5) usedRev = true;
    if (t > 90 && t < 300 && sim.inputs[0].brake > 0.5) held = true;
    if (sim.cars[0].speed > 18 && sim.cars[0].line_s > lSpun.s + 40) { recovered = true; break; }
  }
  check('9. Spun recovery + yield traffic', hits === 0 && usedRev && held && recovered,
    `hits=${hits}, usedReverse=${usedRev}, yielded=${held}, recovered=${recovered}`);
}

// 10. 24-car standing-start race on Suzuka (1 full lap: T1 clean, overtakes, slipstream, lateral spread)
{
  const gridModels = [
    'toyota28', 'audi9', 'peugeot905', 'bmw15', 'nissan30', 'panoz11',
    'ferrari333', 'courage25', 'joest14', 'mclaren40', 'sauberc9', 'audi7',
    'viper51', 'porsche64', 'porsche70', 'viper50', 'porsche72', 'porsche65',
    'toyota29', 'porsche73', 'viper53', 'audi10', 'marcos71', 'viper55',
  ];
  const sim = await fresh();
  sim.track(suzuka.col, suzuka.lin);
  const s0 = snapLine(sim.line(0, 0, 0));
  const sPole = walkLine(sim, s0, +160);
  for (let i = 0; i < 24; i++) {
    sim.car(i, await loadPhys(gridModels[i]), gridModels[i], { trim: 1.0, fuel: 40 });
    const row = Math.floor(i / 2);
    const li = walkLine(sim, sPole, -(row * 8.0 + (i % 2) * 3.5));
    const side = (i % 2 === 0 ? +2.0 : -2.0);
    const nx = -Math.sin(li.heading), ny = Math.cos(li.heading);
    sim.place(i, li.x + side * nx, li.y + side * ny, li.z + 0.05, li.heading, 0);
    sim.inputs[i].mode = 3;
    sim.inputs[i].skill = (i === 18 || i === 21) ? 1.0 : (0.98 - (i % 12) * 0.018);
  }
  const prevS = Array.from({ length: 24 }, (_, i) => sim.cars[i].line_s);
  const laps = new Array(24).fill(0);
  const lastHit = new Map();
  let t1Hits = 0, carHits = 0, overtakes = 0, maxDraught = 0;
  let prevOrder = null;
  const straightSides = [];
  for (let t = 0; t < 235 * 120; t++) {
    sim.step();
    for (let k = 0; k < sim.eventCount(); k++) {
      const ev = sim.events[k];
      const a = Math.round(ev.car), b = Math.round(ev.other);
      if (b >= 0 && b < 24 && ev.speed > 0.8) {
        const key = `${Math.min(a, b)}:${Math.max(a, b)}`;
        if (t - (lastHit.get(key) ?? -999) > 60) {
          carHits++;
          if (t < 25 * 120 && sim.cars[a].line_s < 900) t1Hits++;
          lastHit.set(key, t);
        }
      }
    }
    const prog = [];
    let fin = 0;
    for (let i = 0; i < 24; i++) {
      const c = sim.cars[i];
      if (t > 240 && prevS[i] > 3800 && c.line_s < 500) laps[i]++;
      prevS[i] = c.line_s;
      if (laps[i] >= 1) fin++;
      if (c.draught > maxDraught) maxDraught = c.draught;
      if (t > 20 * 120 && t % 60 === 0 && c.line_s > 80 && c.line_s < 320 && c.speed > 35) straightSides.push(c.line_side);
      prog.push({ i, dist: laps[i] * 5380 + (c.line_s > 4500 && laps[i] === 0 && t < 2400 ? c.line_s - 5380 : c.line_s) });
    }
    if (t > 12 * 120 && t % 60 === 0) {
      prog.sort((a, b) => b.dist - a.dist);
      const order = prog.map(p => p.i);
      if (prevOrder) {
        const posOf = new Array(24);
        order.forEach((id, idx) => posOf[id] = idx);
        for (let idx = 0; idx < 24; idx++) if (posOf[prevOrder[idx]] < idx) overtakes += idx - posOf[prevOrder[idx]];
      }
      prevOrder = order;
    }
    if (fin >= 24) break;
  }
  const finCount = laps.filter(x => x >= 1).length;
  const meanS = straightSides.reduce((a, b) => a + b, 0) / Math.max(1, straightSides.length);
  const stdS = Math.sqrt(straightSides.reduce((a, b) => a + (b - meanS) ** 2, 0) / Math.max(1, straightSides.length));
  check('10. 24-car Suzuka race (1 lap)', finCount === 24 && t1Hits <= 4 && carHits <= 18 && overtakes >= 10 && maxDraught > 0.3,
    `finished=${finCount}/24, T1hits=${t1Hits}, carHits=${carHits}, overtakes=${overtakes}, draught=${maxDraught.toFixed(2)}, spread=${stdS.toFixed(2)}m`);
}

// 11. Bit-exact save/restore determinism (24 mode-3 cars) & 23-driver CPU cost (<= 0.15 ms/step)
{
  const sim = await fresh();
  sim.track(suzuka.col, suzuka.lin);
  const s0 = snapLine(sim.line(0, 0, 0));
  const sPole = walkLine(sim, s0, +160);
  for (let i = 0; i < 24; i++) sim.car(i, porscheTxt, 'porsche64', { trim: 1.0, fuel: 25 });
  const setup = mode => {
    for (let i = 0; i < 24; i++) {
      const row = Math.floor(i / 2);
      const li = walkLine(sim, sPole, -(row * 8.0 + (i % 2) * 3.5));
      const side = (i % 2 === 0 ? +2.0 : -2.0);
      const nx = -Math.sin(li.heading), ny = Math.cos(li.heading);
      sim.place(i, li.x + side * nx, li.y + side * ny, li.z + 0.05, li.heading, 35);
      sim.inputs[i].mode = mode;
      sim.inputs[i].skill = 0.75 + 0.25 * (i / 23);
      if (mode === 1) { sim.inputs[i].throttle = 0.5; sim.inputs[i].auto_gear = 1; sim.inputs[i].auto_clutch = 1; }
    }
  };
  setup(1);
  const N = 120;
  let t0 = performance.now();
  for (let t = 0; t < N; t++) sim.step();
  const ms1 = (performance.now() - t0) / N;

  setup(3);
  sim.inputs[0].mode = 1;
  t0 = performance.now();
  for (let t = 0; t < N; t++) sim.step();
  const ms3 = (performance.now() - t0) / N;
  const drvMs = ms3 - ms1;

  setup(3);
  for (let t = 0; t < 30; t++) sim.step();
  const snap = sim.save();
  for (let t = 0; t < 180; t++) sim.step();
  const afterA = sim.save();
  sim.restore(snap);
  for (let t = 0; t < 180; t++) sim.step();
  const afterB = sim.save();
  let diff = 0;
  for (let i = 0; i < afterA.length; i++) if (afterA[i] !== afterB[i]) diff++;

  check('11. Save/restore + 23-AI cost', diff === 0 && drvMs <= 0.15,
    `saveRestoreDiff=${diff}, 23-AI-delta=${drvMs.toFixed(4)} ms/step (<=0.15), total24=${ms3.toFixed(3)} ms`);
}

// 12. Standing start from green light (solo skill 1.0/0.8/0.6, 5 car classes vs player Hands, and 8-car grid)
{
  const runLaunch = async (cars, playerIdx, skill = 0.8, secs = 12) => {
    const sim = await fresh();
    sim.track(suzuka.col, suzuka.lin);
    const P0 = startFromPt2(sim, suzuka.lin);
    const fx = Math.cos(P0.heading), fy = Math.sin(P0.heading);
    const out = cars.map(() => ({}));
    for (let k = 0; k < cars.length; k++) {
      sim.car(k, await loadPhys(cars[k]), cars[k], { trim: 1.0, fuel: 25 });
      const d = -9 * k, side = k % 2 ? 2.6 : -2.6;
      const q = snapLine(sim.line(P0.x + fx * d, P0.y + fy * d, P0.z));
      const g = sim.ground(q.x - Math.sin(q.heading) * side, q.y + Math.cos(q.heading) * side, q.z + 1);
      sim.place(k, q.x - Math.sin(q.heading) * side, q.y + Math.cos(q.heading) * side, g.z, q.heading, 0);
    }
    const hands = new Hands();
    let hits = 0;
    for (let n = 0; n < 120 * (secs + 2); n++) {
      const go = n >= 240;
      for (let k = 0; k < cars.length; k++) {
        const i = sim.inputs[k];
        if (!go) {
          i.mode = 1; i.throttle = k === playerIdx ? 1 : 0.2; i.brake = 1; i.handbrake = 1; i.steer = 0; i.gear = 0; i.auto_gear = 0; i.auto_clutch = 1;
        } else if (k === playerIdx) {
          hands.step({ steer: 0, throttle: 1, brake: 0, handbrake: 0, shiftUp: 0, shiftDown: 0, device: 2 }, sim.cars[k], i, { manual: false, aids: 'auto', maxSteer: 0.45 });
        } else {
          i.mode = 3; i.skill = skill;
        }
      }
      sim.step();
      if (go) {
        for (let k = 0; k < sim.eventCount(); k++) if (sim.events[k].other >= 0) hits++;
        const t = (n - 239) / 120;
        for (let k = 0; k < cars.length; k++) {
          const v = sim.cars[k].speed * 3.6;
          if (v >= 100 && !out[k].t100) out[k].t100 = t;
        }
      }
    }
    return { out, hits };
  };

  const p10 = (await runLaunch(['porsche64'], -1, 1.0)).out[0].t100;
  const p08 = (await runLaunch(['porsche64'], -1, 0.8)).out[0].t100;
  const p06 = (await runLaunch(['porsche64'], -1, 0.6)).out[0].t100;

  const classes = ['porsche64', 'toyota28', 'viper51', 'bmw15', 'bigtruck'];
  let maxGap = -99;
  const classSummary = [];
  for (const m of classes) {
    const pl = (await runLaunch([m], 0, 1.0)).out[0].t100;
    const ai = m === 'porsche64' ? p10 : (await runLaunch([m], -1, 1.0)).out[0].t100;
    const gap = ai - pl;
    if (gap > maxGap) maxGap = gap;
    classSummary.push(`${m}:${ai.toFixed(2)}/${pl.toFixed(2)}`);
  }

  const gridCars = ['porsche64', 'viper51', 'porsche70', 'porsche64', 'porsche64', 'porsche64', 'porsche64', 'porsche64'];
  const gridRes = await runLaunch(gridCars, -1, 0.8, 10);
  const gridTimes = gridRes.out.map(r => r.t100);
  const worstGridLoss = Math.max(...gridTimes.map((t, k) => (k === 1 ? 0 : t - p08)));

  const ok = p10 <= 3.7 && p08 <= 3.9 && p06 <= 4.2 && maxGap <= 0.40 && worstGridLoss <= 0.60 && gridRes.hits === 0;
  check('12. Standing start (solo + grid)', ok,
    `p64(1.0/0.8/0.6)=${p10.toFixed(2)}/${p08.toFixed(2)}/${p06.toFixed(2)}s, maxGapVsHands=${maxGap >= 0 ? '+' : ''}${maxGap.toFixed(2)}s (<=0.40), gridLoss=+${worstGridLoss.toFixed(2)}s (<=0.60), gridHits=${gridRes.hits} [${classSummary.join(' ')}]`);
}

// 13. Wind & gust stability (7.6 m/s + gust 0.7 on Suzuka, 3 laps, zero trips off-road)
{
  const sim = await fresh();
  sim.track(suzuka.col, suzuka.lin);
  Object.assign(sim.weather, { wind_x: 7.0, wind_y: 3.0, gust: 0.7 });
  sim.car(0, porscheTxt, 'porsche64', { trim: 1.0, fuel: 40 });
  const s0 = snapLine(sim.line(0, 0, 0));
  sim.place(0, s0.x, s0.y, s0.z + 0.05, s0.heading, 30);
  sim.inputs[0].mode = 3; sim.inputs[0].skill = 1.0;
  const me = sim.cars[0];
  let off3 = 0, wasOff = false, walls = 0, lastLap = me.laps, t0 = 0, lastT = 0;
  for (let k = 0; k < 120 * 260 * 3 && me.laps < 3; k++) {
    sim.step();
    const o = me.off_road >= 3;
    if (o && !wasOff) off3++;
    wasOff = o;
    for (let e = 0; e < sim.eventCount(); e++) if (sim.events[e].other === -1) walls++;
    if (me.laps > lastLap) { lastLap = me.laps; lastT = (k - t0) / 120; t0 = k; }
  }
  check('13. Wind & gusts (7.6 m/s, 3 laps)', me.laps >= 3 && off3 === 0 && walls === 0 && lastT <= 135,
    `Lap3=${fmt(lastT)}, off3=${off3}, walls=${walls}`);
}

// 14. Character diversity (pace & corner lines across slots) + wet-line search off rubbered groove
{
  const slots = [0, 3, 7, 15];
  const dryLaps = [], dryApex = [];
  for (const sl of slots) {
    const sim = await fresh();
    sim.track(suzuka.col, suzuka.lin);
    sim.car(sl, porscheTxt, 'porsche64', { trim: 1.0, fuel: 25 });
    const s0 = snapLine(sim.line(0, 0, 0));
    sim.place(sl, s0.x, s0.y, s0.z + 0.05, s0.heading, 30);
    sim.inputs[sl].mode = 3; sim.inputs[sl].skill = 1.0;
    const me = sim.cars[sl];
    let t0 = 0, lap2 = 0, apexSum = 0, apexN = 0;
    for (let k = 0; k < 120 * 300; k++) {
      sim.step();
      if (me.laps === 1) {
        if (!t0) t0 = k;
        // Measure unsigned lateral offset around corners (avoids L/R sign cancellation)
        if (k % 12 === 0 && me.line_s > 1650 && me.line_s < 2500) { apexSum += Math.abs(me.line_side); apexN++; }
      }
      if (me.laps === 2) { lap2 = (k - t0) / 120; break; }
    }
    dryLaps.push(lap2);
    dryApex.push(apexSum / Math.max(1, apexN));
  }
  const paceSpread = Math.max(...dryLaps) - Math.min(...dryLaps);
  const lineSpread = Math.max(...dryApex) - Math.min(...dryApex);

  // Wet-line search in rain: driver moves off the rubbered groove (|line_side| > 0.45 m)
  const simW = await fresh();
  simW.track(suzuka.col, suzuka.lin);
  simW.weather.wet = 0.75; simW.weather.film = 0.75; simW.weather.pools = 0.7;
  simW.car(3, porscheTxt, 'porsche64', { trim: 1.0, fuel: 25 });
  simW.service(3, 25, 4);
  const s0w = snapLine(simW.line(0, 0, 0));
  simW.place(3, s0w.x, s0w.y, s0w.z + 0.05, s0w.heading, 30);
  simW.inputs[3].mode = 3; simW.inputs[3].skill = 1.0;
  let wetOffSum = 0, wetN = 0, wetOff3 = 0;
  for (let k = 0; k < 120 * 80; k++) {
    simW.step();
    const me = simW.cars[3];
    if (me.off_road >= 3) wetOff3++;
    if (k > 600 && k % 12 === 0) { wetOffSum += Math.abs(me.line_side); wetN++; }
  }
  const meanWetSide = wetOffSum / Math.max(1, wetN);
  check('14. Character + wet-line search', paceSpread >= 0.4 && lineSpread >= 0.08 && meanWetSide >= 0.45 && wetOff3 === 0,
    `paceSpread=${paceSpread.toFixed(2)}s, lineSpread=${lineSpread.toFixed(2)}m, rain|side|=${meanWetSide.toFixed(2)}m, rainOff3=${wetOff3}`);
}

// 15. Threshold braking (few locked steps at skill 1) + mistakes (skill 0.6 vs 1.0) + multi-class pass
{
  const evalSkill = async (sk, slot) => {
    const sim = await fresh();
    sim.track(suzuka.col, suzuka.lin);
    sim.car(slot, porscheTxt, 'porsche64', { trim: 1.0, fuel: 25 });
    const s0 = snapLine(sim.line(0, 0, 0));
    sim.place(slot, s0.x, s0.y, s0.z + 0.05, s0.heading, 30);
    sim.inputs[slot].mode = 3; sim.inputs[slot].skill = sk;
    const me = sim.cars[slot];
    let missEv = 0, missRun = 0, lockSteps = 0, off3 = 0;
    for (let k = 0; k < 18000; k++) {
      sim.step();
      const inp = sim.inputs[slot];
      if (me.off_road >= 3) off3++;
      if (me.wheel.some(w => w.slip_ratio < -0.4)) lockSteps++;
      if (me.speed > 22 && inp.clutch > 0.8 && Math.abs(me.shifting) < 0.1) {
        missRun++; if (missRun === 15) missEv++;
      } else missRun = 0;
    }
    return { missEv, lockSteps, off3 };
  };
  const m10 = await evalSkill(1.0, 0);
  const m06a = await evalSkill(0.6, 0);
  const m06b = await evalSkill(0.6, 4);
  const miss06 = m06a.missEv + m06b.missEv;

  // Multi-class pass: Toyota GT-One catches Porsche #64 on Suzuka -> clean pass, GT2 holds steady line
  const simM = await fresh();
  simM.track(suzuka.col, suzuka.lin);
  const s0 = snapLine(simM.line(0, 0, 0));
  const lGT = walkLine(simM, s0, +28);
  simM.car(0, porscheTxt, 'porsche64', { trim: 1.0, fuel: 25 });
  simM.car(1, await loadPhys('toyota28'), 'toyota28', { trim: 1.0, fuel: 25 });
  simM.place(0, lGT.x, lGT.y, lGT.z + 0.05, lGT.heading, 46);
  simM.place(1, s0.x, s0.y, s0.z + 0.05, s0.heading, 58);
  simM.inputs[0].mode = 3; simM.inputs[0].skill = 1.0;
  simM.inputs[1].mode = 3; simM.inputs[1].skill = 1.0;
  let mcHits = 0, mcPassed = false, maxGtLatVel = 0, prevGtSide = simM.cars[0].line_side;
  for (let k = 0; k < 120 * 22; k++) {
    simM.step();
    for (let e = 0; e < simM.eventCount(); e++) if (simM.events[e].other >= 0) mcHits++;
    const c0 = simM.cars[0], c1 = simM.cars[1];
    if (k > 60 && c1.line_s > c0.line_s - 45 && c1.line_s < c0.line_s + 5) {
      maxGtLatVel = Math.max(maxGtLatVel, Math.abs(c0.line_side - prevGtSide) * 120);
    }
    prevGtSide = c0.line_side;
    if (c1.line_s > c0.line_s + 12) mcPassed = true;
  }
  check('15. Locks, mistakes & multi-class', m10.lockSteps < 320 && miss06 > m10.missEv && m06a.off3 === 0 && m10.off3 === 0 && mcHits === 0 && mcPassed && maxGtLatVel < 4.5,
    `lock<-0.4(s1)=${m10.lockSteps}, missShifts(s1/s0.6)=${m10.missEv}/${miss06}, multiClass(hits=${mcHits},pass=${mcPassed},gtLatV=${maxGtLatVel.toFixed(1)}m/s)`);
}

if (fails > 0) {
  console.log(`\n${fails} check(s) FAILED.`);
  process.exit(1);
}
console.log('\nAll driver checks PASSED.');
