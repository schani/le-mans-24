// Quantitative verification of tyres, ground and contacts (unit rig + full integrated car on Suzuka).
// Usage: node verify/simtyre.mjs [path-to-sim.wasm]
import { execFileSync } from 'child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs';
import { createHash } from 'crypto';
import { openSim } from '../web/sim.js';
import { nodeDisc } from '../engine/node.mjs';
import { openData } from '../web/models.js';
import { hollows, roadWeather, SIDE } from '../web/weather.js';

const ROOT = new URL('..', import.meta.url).pathname;
const SIM_WASM_ARG = process.argv[2] ?? null;
const DISC_ROOT = process.env.DISC ?? (existsSync(ROOT + 'Test Drive Le Mans (USA) (En,Fr,Es).cue') ? ROOT : '/home/schani/Work/le-mans-24/');
let fails = 0;

function check(name, ok, detail) {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name.padEnd(32)} ${detail}`);
  if (!ok) fails++;
}

// 1. Build standalone tyre/ground/contact rig WASM + full integrated sim WASM
const rigSrc = `
#include "tyre.h"
SimWeather sim_weather;
static SimTyre g_t; static SimTyreState g_st; static SimWheelOut g_out; static SimWheelState g_ws;
static SimBody g_bodies[CARS]; static SimEvent g_ev[64]; static int g_ev_n = 0;
void sim_event(int car, int other, f64 speed, f64 push, V3 at, V3 normal) {
  if (g_ev_n < 64) g_ev[g_ev_n++] = {(f64)car, (f64)other, speed, push, at, normal};
}
OUTSIDE(void, sim_new)(int) { sim_clear(); sim_weather = {}; g_ev_n = 0; }
OUTSIDE(int, sim_car)(int, const char *, int, const char *, int, f64, f64) { return 1; }
OUTSIDE(void, sim_place)(int, f64, f64, f64, f64, f64) {}
OUTSIDE(void, sim_service)(int, f64, int) {}
static SimInput d_in[CARS]; static SimPose d_po[CARS]; static SimCarState d_ca[CARS];
OUTSIDE(SimWeather *, sim_weathers)() { return &sim_weather; }
OUTSIDE(SimInput *, sim_inputs)() { return d_in; }
OUTSIDE(SimPose *, sim_poses)() { return d_po; }
OUTSIDE(SimCarState *, sim_cars)() { return d_ca; }
OUTSIDE(SimEvent *, sim_events)() { return g_ev; }
OUTSIDE(int, sim_event_count)() { return g_ev_n; }
OUTSIDE(void, sim_step)() {}
OUTSIDE(void *, sim_world)() { return &g_st; }
OUTSIDE(int, sim_world_size)() { return (int)sizeof(g_st); }

OUTSIDE(void, rig_tyre_init)(f64 r, f64 rim, f64 w, f64 load, f64 grip, f64 stiff, f64 best_t, f64 hard, f64 start_t) {
  SimTyreSize sz = {r, rim, w, load, grip, stiff, best_t, hard};
  sim_tyre_make(g_t, sz);
  sim_tyre_new(g_t, g_st, start_t);
  g_st.pressure = g_t.p0;
}
OUTSIDE(void, rig_tyre_set_temp)(f64 ts, f64 tb, f64 tg, f64 p) {
  g_st.T_s = ts; g_st.T_b = tb; g_st.T_g = tg; g_st.pressure = p;
  for (int z = 0; z < 3; z++) { g_st.T_zone[z] = ts; g_st.T_b_zone[z] = tb; }
  g_st.cache_valid = 0;
}
OUTSIDE(void, rig_tyre_set_p)(f64 p) { g_st.pressure = p; g_st.cache_valid = 0; }
OUTSIDE(void, rig_tyre_set_wear)(f64 w) { g_st.wear = w; g_st.cache_valid = 0; }
OUTSIDE(f64, rig_tyre_damage)(int k) { return k == 0 ? g_st.grain : k == 1 ? g_st.blister : g_st.pickup; }
OUTSIDE(f64, rig_zone)(int k) {
  if (k >= 0 && k < 3) return g_st.T_zone[k];
  if (k >= 3 && k < 6) return g_st.T_b_zone[k - 3];
  return 0;
}
OUTSIDE(void, rig_tyre_set_uv)(f64 u, f64 v) { g_st.u = u; g_st.v = v; g_st.prev_rho = 0; }
OUTSIDE(f64, rig_tyre_rho_for_fz)(f64 target_fz) {
  // Solve kz0*(rho + qz2*rho^2) = target_fz at p = p0
  f64 lo = 0, hi = 0.15;
  for (int i = 0; i < 40; i++) {
    f64 m = 0.5 * (lo + hi);
    if (g_t.kz0 * (m + g_t.qz2 * m * m) < target_fz) lo = m; else hi = m;
  }
  return 0.5 * (lo + hi);
}
OUTSIDE(f64, rig_unload_jump)(f64 fz_hi, f64 fz_lo, f64 deg) {
  const f64 rho_hi = rig_tyre_rho_for_fz(fz_hi), rho_lo = rig_tyre_rho_for_fz(fz_lo);
  const f64 a = deg * PI / 180.0, vx = 40.0 * cos(a), vy = -40.0 * sin(a);
  sim_tyre_new(g_t, g_st, 92.0); g_st.pressure = g_t.p0;
  SimWheelIn in = {{0, 0, g_t.r0 - rho_hi}, {vx, vy, 0}, {0, 1, 0}, vx / 0.335, 0, 0};
  for (int i = 0; i < 200; i++) sim_tyre(g_t, g_st, in, 1.0 / 960.0, g_out);
  const f64 a0 = g_out.slip_angle * 180.0 / PI;
  in.hub.z = g_t.r0 - rho_lo;
  sim_tyre(g_t, g_st, in, 1.0 / 960.0, g_out);
  return g_out.slip_angle * 180.0 / PI - a0;
}
OUTSIDE(void, rig_tyre_eval)(f64 hx, f64 hy, f64 hz, f64 vx, f64 vy, f64 vz,
                             f64 ax, f64 ay, f64 az, f64 spin, f64 turned, f64 yaw_r, f64 h, int steps) {
  SimWheelIn in = {{hx, hy, hz}, {vx, vy, vz}, unit(V3{ax, ay, az}), spin, turned, yaw_r};
  for (int i = 0; i < steps; i++) {
    in.turned += spin * h;
    sim_tyre(g_t, g_st, in, h, g_out);
  }
}
OUTSIDE(void, rig_tyre_slow)(f64 spd, f64 brk) { sim_tyre_slow(g_t, g_st, spd, brk); sim_tyre_show(g_t, g_st, g_out, g_ws); }
OUTSIDE(f64, rig_out)(int k) {
  switch (k) {
    case 0: return g_out.load; case 1: return g_out.fx; case 2: return g_out.fy; case 3: return g_out.mz;
    case 4: return g_out.torque; case 5: return g_out.torque_slope; case 6: return g_out.grip;
    case 7: return g_out.slip_ratio; case 8: return g_out.slip_angle; case 9: return g_out.radius_rolling;
    case 10: return g_st.T_s; case 11: return g_st.T_b; case 12: return g_st.T_g; case 13: return g_st.pressure;
    case 14: return g_ws.flat; case 15: return g_st.wear; case 16: return g_out.force.x; case 17: return g_out.force.y;
    case 18: return g_out.force.z; case 19: return (f64)g_out.surface; default: return 0;
  }
}
OUTSIDE(f64, rig_smooth_max_dev)() { return sim_track_smooth_max_dev(); }
static SimLine g_line_at_out;
OUTSIDE(f64, rig_line_length)() { return sim_line_length(); }
OUTSIDE(SimLine *, rig_line_at)(f64 s) { sim_line_at(s, g_line_at_out); return &g_line_at_out; }

// Single-corner 1D/2D dynamic rigs for slope-hold, roll-to-stop, and step-halving convergence
OUTSIDE(void, rig_slope_hold)(f64 deg, f64 mass, f64 seconds, int inner, f64 *res_out) {
  const f64 rad = deg * PI / 180.0;
  const f64 g_par = GRAVITY * sin(rad), g_perp = GRAVITY * cos(rad);
  const f64 fz_eq = mass * g_perp;
  const f64 rho = rig_tyre_rho_for_fz(fz_eq);
  sim_tyre_new(g_t, g_st, 85.0); g_st.pressure = g_t.p0;
  const f64 h = STEP / inner;
  const int n = (int)floor(seconds / h + 0.5);
  f64 x = 0, v = 0, max_v_late = 0, f_sum = 0, f_sq = 0; int n_late = 0;
  for (int i = 0; i < n; i++) {
    SimWheelIn in = {{x, 0, g_t.r0 - rho}, {v, 0, 0}, {0, 1, 0}, 0.0, 0.0, 0.0};
    sim_tyre(g_t, g_st, in, h, g_out);
    const f64 fx = g_out.fx;
    v += (fx / mass - g_par) * h;
    x += v * h;
    if (i * h >= 1.0) {
      max_v_late = max(max_v_late, abs(v));
      const f64 err = fx - mass * g_par;
      f_sum += fx; f_sq += err * err; n_late++;
    }
  }
  res_out[0] = abs(x); res_out[1] = max_v_late;
  res_out[2] = n_late > 0 ? sqrt(f_sq / n_late) : 999;
  res_out[3] = n_late > 0 ? f_sum / n_late : 0;
}

OUTSIDE(void, rig_roll_stop)(f64 v0, f64 brake_tq, f64 mass, int inner, f64 *res_out) {
  const f64 rho = rig_tyre_rho_for_fz(mass * GRAVITY);
  sim_tyre_new(g_t, g_st, 85.0); g_st.pressure = g_t.p0;
  const f64 h = STEP / inner, Iw = 1.3;
  f64 x = 0, v = v0, w = v0 / g_t.r0, turned = 0;
  int sign_flips = 0; f64 min_v = v0;
  const int n = (int)floor(6.0 / h + 0.5);
  for (int i = 0; i < n; i++) {
    SimWheelIn in = {{x, 0, g_t.r0 - rho}, {v, 0, 0}, {0, 1, 0}, w, turned, 0.0};
    sim_tyre(g_t, g_st, in, h, g_out);
    // Implicit wheel spin solve with brake clamping at 0 (matches car driveline)
    const f64 denom = Iw - h * g_out.torque_slope;
    const f64 w_free = w + h * g_out.torque / denom;
    const f64 dw_brk = h * brake_tq / denom;
    if (abs(w_free) <= dw_brk) w = 0.0;
    else w = w_free - sign(w_free) * dw_brk;
    const f64 v_prev = v;
    v += (g_out.fx / mass) * h;
    if (v_prev > 1e-4 && v < -1e-4) sign_flips++;
    if (v < min_v) min_v = v;
    x += v * h; turned += w * h;
  }
  res_out[0] = abs(v); res_out[1] = min_v; res_out[2] = (f64)sign_flips; res_out[3] = x;
}

OUTSIDE(void, rig_slalom_conv)(int inner, f64 *res_out) {
  const f64 mass = 350.0, rho = rig_tyre_rho_for_fz(mass * GRAVITY);
  sim_tyre_new(g_t, g_st, 92.0); g_st.pressure = g_t.p0;
  const f64 h = STEP / inner;
  const int n = (int)floor(2.0 / h + 0.5);
  f64 x = 0, y = 0, vx = 35.0, vy = 0, max_fy = 0;
  for (int i = 0; i < n; i++) {
    const f64 tm = i * h;
    const f64 steer = 0.12 * sin(2.0 * PI * 0.75 * tm);
    const SinCos sc = sincos(steer);
    SimWheelIn in = {{x, y, g_t.r0 - rho}, {vx, vy, 0}, {-sc.s, sc.c, 0}, vx / g_t.r0, 0, 0};
    sim_tyre(g_t, g_st, in, h, g_out);
    vx += (g_out.force.x / mass) * h;
    vy += (g_out.force.y / mass) * h;
    x += vx * h; y += vy * h;
    max_fy = max(max_fy, abs(g_out.fy));
  }
  res_out[0] = y; res_out[1] = vy; res_out[2] = max_fy; res_out[3] = vx;
}

OUTSIDE(void, rig_thermal_eq)(f64 p_fric, f64 p_hyst, f64 fz, f64 spd, f64 brk_t, int steps, f64 *res_out) {
  sim_tyre_new(g_t, g_st, 30.0);
  sim_weather.air = 24.0; sim_weather.road = 32.0; sim_weather.wet = 0.0; sim_weather.tyre_wear = 1.0;
  for (int i = 0; i < steps; i++) {
    g_st.acc_p_fric = p_fric * STEP;
    g_st.acc_p_hyst = p_hyst * STEP;
    g_st.acc_fz = fz * STEP;
    g_st.acc_v = spd * STEP;
    g_st.acc_dt = STEP;
    g_st.acc_touch_dt = STEP;
    g_st.acc_wear_mult = STEP;
    sim_tyre_slow(g_t, g_st, spd, brk_t);
  }
  res_out[0] = g_st.T_s; res_out[1] = g_st.T_b; res_out[2] = g_st.T_g; res_out[3] = g_st.pressure;
}

OUTSIDE(void, rig_kerb_quarter_car)(f64 x0, f64 y0, f64 z0, f64 dx, f64 dy, f64 spd, int steps, f64 *res_out) {
  // Realistic quarter-car (m_unsprung=35 kg, k_susp=95 kN/m, c_susp=5500 N s/m) rolling over a real kerb at spd
  const f64 mu = 35.0, ms = 350.0, ks = 95000.0, cs = 5500.0;
  const f64 fz_eq = (mu + ms) * GRAVITY;
  const f64 rho0 = rig_tyre_rho_for_fz(fz_eq);
  sim_tyre_new(g_t, g_st, 85.0); g_st.pressure = g_t.p0;
  f64 x = x0, y = y0, zu = z0 + g_t.r0 - rho0, vu = 0;
  f64 zs = zu + 0.30, vs = 0;
  const f64 z_rest = 0.30 - ms * GRAVITY / ks;
  const f64 h = 1.0 / 960.0;
  f64 max_fz = 0, min_fz = 1e9, sum_fz = 0, sum_fz2 = 0;
  int kerb_hits = 0, n_k = 0;
  for (int i = 0; i < steps; i++) {
    SimWheelIn in = {{x, y, zu}, {spd * dx, spd * dy, vu}, {-dy, dx, 0}, spd / 0.335, i * (spd / 0.335) * h, 0};
    sim_tyre(g_t, g_st, in, h, g_out);
    const f64 fz = g_out.load;
    const f64 comp = z_rest - (zs - zu);
    const f64 f_susp = ks * comp + cs * (vu - vs);
    vu += ((fz - f_susp) / mu - GRAVITY) * h;
    vs += (f_susp / ms - GRAVITY) * h;
    zu += vu * h; zs += vs * h;
    x += spd * dx * h; y += spd * dy * h;
    if (i >= 24) { // after 25 ms initial settle
      if (fz > max_fz) max_fz = fz;
      if (fz > 0 && fz < min_fz) min_fz = fz;
      if (g_out.surface == KERB) { kerb_hits++; sum_fz += fz; sum_fz2 += fz * fz; n_k++; }
    }
  }
  const f64 mean_k = n_k > 0 ? sum_fz / n_k : 0;
  res_out[0] = (f64)kerb_hits; res_out[1] = min_fz; res_out[2] = max_fz;
  res_out[3] = n_k > 0 ? sqrt(max(0.0, sum_fz2 / n_k - mean_k * mean_k)) : 0;
}

// Contact solver rig helpers
static f64 body_ke(const SimBody &b) {
  if (b.mode == 0 || b.inv_mass <= 0) return 0;
  const f64 m = 1.0 / b.inv_mass;
  const M3 rm = axes(b.q);
  const V3 ob = in(rm, b.omega);
  f64 rot = 0;
  if (b.inv_inertia.x > 0) rot += ob.x * ob.x / b.inv_inertia.x;
  if (b.inv_inertia.y > 0) rot += ob.y * ob.y / b.inv_inertia.y;
  if (b.inv_inertia.z > 0) rot += ob.z * ob.z / b.inv_inertia.z;
  return 0.5 * (m * dot(b.vel, b.vel) + rot);
}

OUTSIDE(void, rig_contact_clear)() { __builtin_memset(g_bodies, 0, sizeof(g_bodies)); g_ev_n = 0; }
OUTSIDE(void, rig_contact_set)(int i, f64 px, f64 py, f64 pz, f64 yaw, f64 vx, f64 vy, f64 vz, f64 mass, int mode) {
  if (i < 0 || i >= CARS) return;
  SimBody &b = g_bodies[i];
  b = {};
  b.pos = {px, py, pz}; b.q = turn({0, 0, yaw}); b.vel = {vx, vy, vz};
  b.inv_mass = 1.0 / mass;
  // Porsche 911 GT2 inertia ~ (450, 1850, 2050) kg m^2 and disc collision box
  b.inv_inertia = {1.0 / 450.0, 1.0 / 1850.0, 1.0 / 2050.0};
  b.box_min = {-2.0, -0.95, -0.35}; b.box_max = {1.95, 0.95, 0.55};
  b.skid[0] = {1.6, 0.7, -0.35}; b.skid[1] = {1.6, -0.7, -0.35};
  b.skid[2] = {-1.6, 0.7, -0.35}; b.skid[3] = {-1.6, -0.7, -0.35};
  b.skids = 4; b.mode = mode;
}
OUTSIDE(void, rig_contact_run)(int n, int steps, f64 h, f64 *res_out) {
  f64 max_de = -1e18, max_vz = 0;
  for (int s = 0; s < steps; s++) {
    f64 ke0 = 0; for (int i = 0; i < n; i++) if (g_bodies[i].mode != 2) ke0 += body_ke(g_bodies[i]);
    sim_contacts(g_bodies, n, h);
    f64 ke1 = 0; for (int i = 0; i < n; i++) if (g_bodies[i].mode != 2) ke1 += body_ke(g_bodies[i]);
    // only check energy delta when all active bodies are dynamic (mode 2 is an infinite-energy moving kinematic ram)
    bool has_m2 = false; for (int i = 0; i < n; i++) if (g_bodies[i].mode == 2) has_m2 = true;
    if (!has_m2) max_de = max(max_de, ke1 - ke0);
    for (int i = 0; i < n; i++) {
      if (g_bodies[i].mode == 1 || g_bodies[i].mode == 3) {
        g_bodies[i].pos += g_bodies[i].vel * h;
        g_bodies[i].q = unit(turn(g_bodies[i].omega * h) * g_bodies[i].q);
        max_vz = max(max_vz, abs(g_bodies[i].vel.z));
      }
    }
  }
  res_out[0] = max_de;
  res_out[1] = max_vz;
  res_out[2] = g_bodies[0].vel.x;
  res_out[3] = g_bodies[0].vel.y;
  res_out[4] = g_bodies[0].pos.x;
  res_out[5] = g_bodies[0].pos.y;
  res_out[6] = g_bodies[1].vel.x;
  res_out[7] = g_bodies[1].pos.x;
}
`;

mkdirSync(ROOT + 'build', { recursive: true });
writeFileSync(ROOT + 'build/simtyre_rig.cpp', rigSrc);
execFileSync('bash', [ROOT + 'engine/sim/build.sh'], {
  env: {
    ...process.env,
    SRC: 'engine/sim/base.cpp engine/sim/ground.cpp engine/sim/water.cpp engine/sim/tyre.cpp engine/sim/contact.cpp build/simtyre_rig.cpp',
    OUT: 'build/simtyre.wasm',
  },
  stdio: 'pipe',
});
const fullWasmPath = SIM_WASM_ARG ?? (ROOT + 'build/sim.wasm');
if (!SIM_WASM_ARG) {
  execFileSync('bash', [ROOT + 'engine/sim/build.sh'], {
    env: { ...process.env, OUT: 'build/sim.wasm' },
    stdio: 'pipe',
  });
}

const rig = await openSim(readFileSync(ROOT + 'build/simtyre.wasm'));
const r = rig.e;
const f64mem = new Float64Array(r.memory.buffer);
const resPtr = r.sim_room(128);
const resIdx = resPtr >> 3;

const D = await openData(await nodeDisc(DISC_ROOT));

// ---- TEST 1: Pure lateral curves, load sensitivity, aligning torque reversal & camber sign ----
{
  rig.clear(0);
  r.rig_tyre_init(0.340, 0.2286, 0.325, 4000, 1.0, 1.0, 92.0, 0.5, 92.0);
  const loads = [2000, 4000, 6000];
  const mus = [], peaksA = [], caNorms = [];
  let mz4 = 0, mz20 = 0;
  for (const fz of loads) {
    const rho = r.rig_tyre_rho_for_fz(fz);
    let bestMu = 0, bestDeg = 0, ca1 = 0;
    for (let deg = 0.5; deg <= 22.0; deg += 0.5) {
      const a = deg * Math.PI / 180;
      const vx = 30 * Math.cos(a), vy = -30 * Math.sin(a);
      // Estimate free-rolling spin from loaded r_e so longitudinal slip kappa ~ 0
      r.rig_tyre_set_uv(0, 0);
      r.rig_tyre_eval(0, 0, 0.340 - rho, vx, vy, 0, 0, 1, 0, vx / 0.335, 0, 0, 1 / 960, 1);
      const re = r.rig_out(9) || 0.335;
      r.rig_tyre_set_uv(0, 0);
      r.rig_tyre_eval(0, 0, 0.340 - rho, vx, vy, 0, 0, 1, 0, vx / re, 0, 0, 1 / 960, 120);
      const actFz = r.rig_out(0), fy = r.rig_out(2), mz = r.rig_out(3);
      if (deg === 1.0) ca1 = (fy / (Math.PI / 180)) / actFz;
      if (fz === 4000 && deg === 4.0) mz4 = mz;
      if (fz === 4000 && deg === 20.0) mz20 = mz;
      const mu = fy / actFz;
      if (mu > bestMu) { bestMu = mu; bestDeg = deg; }
    }
    mus.push(bestMu);
    peaksA.push(bestDeg);
    caNorms.push(ca1);
  }
  // Camber thrust sign & MF 6.1 SVyg peak-grip boost check:
  // Left wheel with -3 deg static camber (axis tilts UP +Z) pushes RIGHT (-Fy) at alpha=0;
  // Right wheel leaning LEFT (+3.3 deg gamma into a left turn) increases peak +Fy vs 0 deg, while 12 deg degrades peak.
  const rho4 = r.rig_tyre_rho_for_fz(4000);
  r.rig_tyre_set_uv(0, 0);
  const g3 = 3 * Math.PI / 180;
  r.rig_tyre_eval(0, 0, 0.340 - rho4, 30, 0, 0, 0, Math.cos(g3), Math.sin(g3), 30 / 0.33, 0, 0, 1 / 960, 120);
  const fyCam = r.rig_out(2);
  const peakFyAtCam = (camDeg) => {
    const gr = camDeg * Math.PI / 180;
    let best = 0;
    for (let deg = 7.0; deg <= 15.0; deg += 0.5) {
      const a = deg * Math.PI / 180, vx = 30 * Math.cos(a), vy = -30 * Math.sin(a);
      r.rig_tyre_set_uv(0, 0);
      r.rig_tyre_eval(0, 0, 0.340 - rho4, vx, vy, 0, 0, Math.cos(gr), -Math.sin(gr), vx / 0.335, 0, 0, 1 / 960, 120);
      best = Math.max(best, r.rig_out(2) / r.rig_out(0));
    }
    return best;
  };
  const muCam0 = peakFyAtCam(0), muCam3 = peakFyAtCam(3.3), muCam12 = peakFyAtCam(12.0);

  const ok = mus[0] > mus[1] && mus[1] > mus[2] &&
    Math.abs(mus[0] - 1.68) < 0.03 && Math.abs(mus[1] - 1.60) < 0.03 && Math.abs(mus[2] - 1.52) < 0.03 &&
    peaksA[1] >= 8.0 && peaksA[1] <= 12.5 && caNorms[1] >= 16 && caNorms[1] <= 27 &&
    mz4 < -50 && mz20 > 0 && fyCam < -120 && muCam3 > muCam0 + 0.02 && muCam12 < muCam3;
  check('tyre_pure_lat_load_sens', ok,
    `mu=[${mus.map(x => x.toFixed(3)).join(',')}] peakDeg=[${peaksA.join(',')}] Ca/Fz@4k=${caNorms[1].toFixed(1)} Mz(4,20)=[${mz4.toFixed(0)},${mz20.toFixed(0)}]Nm FyCam(-3°)=${fyCam.toFixed(0)}N muCam(0,3.3,12)=[${muCam0.toFixed(3)},${muCam3.toFixed(3)},${muCam12.toFixed(3)}]`);

  // ---- TEST 1b: Repaired weak spots (zero-slip camber coin-lean Mz, large-slip combined sign, low-load unload) ----
  r.rig_tyre_set_uv(0, 0);
  r.rig_tyre_eval(0, 0, 0.340 - rho4, 30, 0, 0, 0, Math.cos(g3), Math.sin(g3), 30 / 0.335, 0, 0, 1 / 960, 120);
  const mzCam = r.rig_out(3);
  const a85 = 85 * Math.PI / 180, vx85 = 30 * Math.cos(a85), vy85 = -30 * Math.sin(a85);
  r.rig_tyre_set_uv(0, 0);
  r.rig_tyre_eval(0, 0, 0.340 - rho4, vx85, vy85, 0, 0, 1, 0, 0, 0, 0, 1 / 960, 200);
  const fx85 = r.rig_out(1), fy85 = r.rig_out(2);
  const uJump = Math.abs(r.rig_unload_jump(4000, 400, 6.0));
  check('tyre_camber_mz_unload_comb', mzCam < -4.0 && fx85 < 0 && fy85 > 0 && uJump < 0.5,
    `MzCam(-3°)=${mzCam.toFixed(2)}Nm (< -4) locked85°=[Fx:${fx85.toFixed(0)},Fy:${fy85.toFixed(0)}]N unloadJump(4k->400)=${uJump.toFixed(2)}deg (<0.5)`);
}

// ---- TEST 2: Pure longitudinal curves + torque_slope <= 0 + rolling resistance vs speed ----
{
  rig.clear(0);
  r.rig_tyre_init(0.340, 0.2286, 0.325, 4000, 1.0, 1.0, 92.0, 0.5, 92.0);
  const loads = [2000, 4000, 6000];
  const mus = [], peaksK = [];
  let lockRatio = 0, maxSlope = -1e9;
  for (const fz of loads) {
    const rho = r.rig_tyre_rho_for_fz(fz);
    r.rig_tyre_set_uv(0, 0);
    r.rig_tyre_eval(0, 0, 0.340 - rho, 30, 0, 0, 0, 1, 0, 30 / 0.335, 0, 0, 1 / 960, 1);
    const re = r.rig_out(9) || 0.335;
    let bestMu = 0, bestK = 0, bestFx = 0;
    for (let k = 0.01; k <= 0.30; k += 0.01) {
      r.rig_tyre_set_uv(0, 0);
      r.rig_tyre_eval(0, 0, 0.340 - rho, 30, 0, 0, 0, 1, 0, (30 * (1 + k)) / re, 0, 0, 1 / 960, 120);
      const actFz = r.rig_out(0), fx = r.rig_out(1), sl = r.rig_out(5);
      if (sl > maxSlope) maxSlope = sl;
      const mu = fx / actFz;
      if (mu > bestMu) { bestMu = mu; bestK = k; bestFx = fx; }
    }
    mus.push(bestMu);
    peaksK.push(bestK);
    if (fz === 4000) {
      r.rig_tyre_set_uv(0, 0);
      r.rig_tyre_eval(0, 0, 0.340 - rho, 30, 0, 0, 0, 1, 0, 0.0, 0, 0, 1 / 960, 200);
      lockRatio = Math.abs(r.rig_out(1)) / bestFx;
      maxSlope = Math.max(maxSlope, r.rig_out(5));
    }
  }
  // Free-rolling resistance Crr(V) at 100, 200, 300, 350 km/h (Michelin 0-deg cap-ply / Pacejka MF 6.1 curve)
  const rho4 = r.rig_tyre_rho_for_fz(4000);
  const crrs = [];
  for (const kmh of [100, 200, 300, 350]) {
    const v = kmh / 3.6;
    r.rig_tyre_set_uv(0, 0);
    r.rig_tyre_eval(0, 0, 0.340 - rho4, v, 0, 0, 0, 1, 0, v / 0.335, 0, 0, 1 / 960, 1);
    const re = r.rig_out(9) || 0.335;
    r.rig_tyre_set_uv(0, 0);
    r.rig_tyre_eval(0, 0, 0.340 - rho4, v, 0, 0, 0, 1, 0, v / re, 0, 0, 1 / 960, 120);
    const crr = -(r.rig_out(4) + (0.340 - rho4) * r.rig_out(1)) / ((0.340 - rho4) * r.rig_out(0));
    crrs.push(crr);
  }
  const ok = mus[0] > mus[1] && mus[1] > mus[2] &&
    Math.abs(mus[0] - 1.635) < 0.03 && Math.abs(mus[1] - 1.56) < 0.03 && Math.abs(mus[2] - 1.485) < 0.03 &&
    peaksK[1] >= 0.08 && peaksK[1] <= 0.17 && lockRatio >= 0.70 && lockRatio <= 0.82 && maxSlope <= 0;
  check('tyre_pure_lon_curves', ok,
    `mu=[${mus.map(x => x.toFixed(3)).join(',')}] peakK=[${peaksK.map(x => x.toFixed(2)).join(',')}] lockRatio=${lockRatio.toFixed(2)} maxSlope=${maxSlope.toFixed(2)}`);
  const okCrr = crrs[0] > 0.013 && crrs[0] < 0.017 && crrs[1] > crrs[0] && crrs[2] > 0.018 && crrs[2] < 0.023 && crrs[3] > 0.021 && crrs[3] < 0.027;
  check('tyre_rolling_res_speed', okCrr,
    `Crr(100,200,300,350km/h)=[${crrs.map(x => x.toFixed(4)).join(',')}]`);
}

// ---- TEST 3: Combined-slip friction ellipse ----
{
  rig.clear(0);
  r.rig_tyre_init(0.340, 0.2286, 0.325, 4000, 1.0, 1.0, 92.0, 0.5, 92.0);
  const rho = r.rig_tyre_rho_for_fz(4000);
  const Dx = 1.56 * 4000, Dy = 1.60 * 4000;
  let minEnv = 1e9, maxEnv = 0;
  for (let i = 0; i < 36; i++) {
    const phi = (i * 10) * Math.PI / 180;
    let peakNorm = 0;
    for (let mag = 0.06; mag <= 0.28; mag += 0.02) {
      const k = mag * Math.cos(phi), ta = mag * 1.35 * Math.sin(phi);
      r.rig_tyre_set_uv(0, 0);
      r.rig_tyre_eval(0, 0, 0.340 - rho, 30, -30 * ta, 0, 0, 1, 0, (30 * (1 + k)) / 0.335, 0, 0, 1 / 960, 120);
      const n = Math.hypot(r.rig_out(1) / Dx, r.rig_out(2) / Dy);
      if (n > peakNorm) peakNorm = n;
    }
    if (peakNorm < minEnv) minEnv = peakNorm;
    if (peakNorm > maxEnv) maxEnv = peakNorm;
  }
  const ok = minEnv >= 0.90 && maxEnv <= 1.06;
  check('tyre_combined_ellipse', ok, `normPeakRange=[${minEnv.toFixed(3)}, ${maxEnv.toFixed(3)}]`);
}

// ---- TEST 4: Holding on a 15 deg slope without trembling ----
{
  rig.clear(0);
  r.rig_tyre_init(0.340, 0.2286, 0.325, 4000, 1.0, 1.0, 92.0, 0.5, 85.0);
  r.rig_slope_hold(15.0, 300.0, 10.0, 8, resPtr);
  const creep = f64mem[resIdx], maxV = f64mem[resIdx + 1], rmsF = f64mem[resIdx + 2], meanF = f64mem[resIdx + 3];
  const targetF = 300 * 9.80665 * Math.sin(15 * Math.PI / 180);
  const ok = creep < 0.005 && maxV < 1e-4 && rmsF < 0.5 && Math.abs(meanF - targetF) < 0.5;
  check('tyre_slope_hold_15deg', ok,
    `creep=${(creep * 1000).toFixed(2)}mm maxV=${maxV.toExponential(1)}m/s rmsF=${rmsF.toFixed(3)}N F=${meanF.toFixed(1)}/${targetF.toFixed(1)}N`);
}

// ---- TEST 5: Rolling to a stop under braking ----
{
  rig.clear(0);
  r.rig_tyre_init(0.340, 0.2286, 0.325, 4000, 1.0, 1.0, 92.0, 0.5, 85.0);
  r.rig_roll_stop(20.0, 800.0, 300.0, 8, resPtr);
  const vEnd = f64mem[resIdx], minV = f64mem[resIdx + 1], flips = f64mem[resIdx + 2], dist = f64mem[resIdx + 3];
  // Physical carcass spring release causes a tiny ~0.07 m/s (2 mm) brake-stop rock-back, then decays to 0
  const ok = vEnd < 1e-4 && minV > -0.10 && flips <= 1 && dist > 15 && dist < 45;
  check('tyre_roll_to_stop', ok, `vEnd=${vEnd.toExponential(1)}m/s minV=${minV.toFixed(3)}m/s flips=${flips} stopDist=${dist.toFixed(2)}m`);
}

// ---- TEST 6: Transient relaxation distance & step-halving convergence (4/8/16/32) ----
{
  rig.clear(0);
  r.rig_tyre_init(0.340, 0.2286, 0.325, 4000, 1.0, 1.0, 92.0, 0.5, 92.0);
  const rho = r.rig_tyre_rho_for_fz(4000);
  const a5 = 5 * Math.PI / 180;
  // Steady state at 5 deg
  r.rig_tyre_set_uv(0, 0);
  r.rig_tyre_eval(0, 0, 0.340 - rho, 30 * Math.cos(a5), -30 * Math.sin(a5), 0, 0, 1, 0, 30 / 0.335, 0, 0, 1 / 960, 200);
  const fySS = r.rig_out(2);
  // Step response: distance to reach 63.2% of steady-state
  r.rig_tyre_set_uv(0, 0);
  let d63 = 0;
  for (let s = 1; s <= 100; s++) {
    r.rig_tyre_eval(0, 0, 0.340 - rho, 30 * Math.cos(a5), -30 * Math.sin(a5), 0, 0, 1, 0, 30 / 0.335, 0, 0, 1 / 960, 1);
    if (r.rig_out(2) >= 0.632 * fySS) { d63 = s * (30 / 960); break; }
  }
  const conv = {};
  for (const inner of [4, 8, 16, 32]) {
    r.rig_slalom_conv(inner, resPtr);
    conv[inner] = { y: f64mem[resIdx], vy: f64mem[resIdx + 1], maxFy: f64mem[resIdx + 2] };
  }
  const err8v16 = Math.abs(conv[8].maxFy - conv[16].maxFy) / conv[16].maxFy;
  const err16v32 = Math.abs(conv[16].maxFy - conv[32].maxFy) / conv[32].maxFy;
  const ok = d63 > 0.15 && d63 < 0.45 && err8v16 < 0.005 && err16v32 < 0.0025;
  check('tyre_relax_and_step_halving', ok,
    `d63=${d63.toFixed(3)}m maxFy(4,8,16,32)=[${[4,8,16,32].map(k=>conv[k].maxFy.toFixed(1)).join(',')}]N err8v16=${(err8v16*100).toFixed(3)}%`);
}

// ---- TEST 7: 3-node thermal balance, pressure, grip window & flat-spots ----
{
  rig.clear(0);
  r.rig_tyre_init(0.340, 0.2286, 0.325, 4000, 1.0, 1.0, 92.0, 0.5, 30.0);
  // 600 s at race pace -> steady state (lap-avg p_fric=7097 W -> 0.31*p_fric=2200 W into tread; p_hyst=2727 W -> Q_hyst=600 W; brake=570 C)
  r.rig_thermal_eq(7096.77, 2727.27, 4000.0, 55.0, 570.0, 120 * 600, resPtr);
  const Ts = f64mem[resIdx], Tb = f64mem[resIdx + 1], Tg = f64mem[resIdx + 2], pHot = f64mem[resIdx + 3];
  // Grip vs temperature window check at 30C, 92C, 130C
  const rho = r.rig_tyre_rho_for_fz(4000);
  const muAt = (T) => {
    r.rig_tyre_set_temp(T, T, T, 2.0);
    r.rig_tyre_set_uv(0, 0);
    r.rig_tyre_eval(0, 0, 0.340 - rho, 30, -30 * Math.tan(10 * Math.PI / 180), 0, 0, 1, 0, 30 / 0.335, 0, 0, 1 / 960, 120);
    return r.rig_out(6);
  };
  const mu30 = muAt(30), mu92 = muAt(92), mu130 = muAt(130);
  // Lockup flat-spot check (locked wheel at 40 m/s for 1 s)
  r.rig_tyre_init(0.340, 0.2286, 0.325, 4000, 1.0, 1.0, 92.0, 0.5, 90.0);
  r.rig_tyre_eval(0, 0, 0.340 - rho, 40, 0, 0, 0, 1, 0, 0.0, 0.5, 0, 1 / 960, 960);
  r.rig_tyre_slow(40.0, 300.0);
  const flatMm = r.rig_out(14) * 1000;

  const ok = Ts > 78 && Ts < 98 && Tb > 78 && Tb < 98 && pHot > 1.88 && pHot < 2.12 &&
    mu92 > mu30 * 1.18 && mu92 > mu130 * 1.15 && flatMm > 0.3 && flatMm <= 3.5;
  check('tyre_thermal_window_flatspot', ok,
    `eq(Ts,Tb,Tg)=[${Ts.toFixed(1)},${Tb.toFixed(1)},${Tg.toFixed(1)}]C pHot=${pHot.toFixed(2)}bar mu(30,92,130)=[${mu30.toFixed(2)},${mu92.toFixed(2)},${mu130.toFixed(2)}] flat=${flatMm.toFixed(2)}mm`);
}

// ---- TEST 7b: Real 3-zone tread temperatures (camber, inflation pressure, toe) & zone-weighted grip ----
{
  const runZone = (camDeg, slipDeg, pForce = 0) => {
    rig.clear(0);
    r.rig_tyre_init(0.340, 0.2286, 0.325, 4000, 1.0, 1.0, 92.0, 0.5, 80.0);
    const rho = r.rig_tyre_rho_for_fz(4000);
    const g = camDeg * Math.PI / 180, ay = Math.cos(g), az = Math.sin(g);
    const a = slipDeg * Math.PI / 180, vx = 45 * Math.cos(a), vy = -45 * Math.sin(a);
    for (let s = 0; s < 90 * 120; s++) {
      if (pForce > 0) r.rig_tyre_set_p(pForce);
      r.rig_tyre_eval(0, 0, 0.340 - rho, vx, vy, 0, 0, ay, az, vx / 0.334, 0, 0, 1 / 960, 8);
      r.rig_tyre_slow(45.0, 350.0);
    }
    return {
      ti: r.rig_zone(0), tm: r.rig_zone(1), to: r.rig_zone(2),
      bi: r.rig_zone(3), bm: r.rig_zone(4), bo: r.rig_zone(5),
      mu: r.rig_out(6),
    };
  };
  const zOut = runZone(-3.2, 3.5);
  const zIn  = runZone(-3.2, -3.5);
  const raceSpread = 0.5 * ((zOut.ti - zOut.to) + (zIn.ti - zIn.to));
  const zZero = runZone(0.0, 3.5);
  const zOver = runZone(0.0, 3.5, 2.5);
  const zUnder = runZone(0.0, 3.5, 1.5);
  const zToe0 = runZone(-3.2, 0.0);
  const zToe5 = runZone(-3.2, 0.5);
  const overCrown = zOver.tm - 0.5 * (zOver.ti + zOver.to);
  const underCrown = zUnder.tm - 0.5 * (zUnder.ti + zUnder.to);
  const ok = raceSpread >= 5.0 && raceSpread <= 15.0 &&
    (zZero.ti - zZero.to) < -4.0 &&
    overCrown > 8.0 && zOver.mu < zZero.mu - 0.05 &&
    underCrown < -6.0 &&
    zToe5.ti > zToe0.ti + 0.5;
  check('tyre_3zone_camber_pressure_toe', ok,
    `raceSpread=${raceSpread.toFixed(1)}C (5..15) zeroCam=${(zZero.ti-zZero.to).toFixed(1)}C overCrown=+${overCrown.toFixed(1)}C underCrown=${underCrown.toFixed(1)}C toeHeat=+${(zToe5.ti-zToe0.ti).toFixed(1)}C`);
}

// ---- TEST 7c: Wet slick viscous friction & NASA Horne hydroplaning via weather film/pools ----
{
  // Locate a deep puddle point on the hollows tile once so storm/rain test real standing-water hydroplaning
  const H = hollows();
  let px = 0, py = 0, bestH = -1;
  for (let gx = 0; gx < 64; gx += 2) for (let gy = 0; gy < 64; gy += 2) {
    rig.clear(0); new Uint8Array(r.memory.buffer, r.sim_hollows(), SIDE * SIDE).set(H);
    rig.weather.film = 1.0; rig.weather.pools = 1.0;
    const d = r.sim_depth(gx, -gy, 4);
    if (d > bestH) { bestH = d; px = gx; py = gy; }
  }
  const muWet = (wet, film, pools, kmh) => {
    rig.clear(0);
    new Uint8Array(r.memory.buffer, r.sim_hollows(), SIDE * SIDE).set(H);
    rig.weather.wet = wet; rig.weather.film = film; rig.weather.pools = pools;
    r.rig_tyre_init(0.340, 0.2286, 0.325, 4000, 1.0, 1.0, 92.0, 0.5, 92.0);
    const rho = r.rig_tyre_rho_for_fz(4000), v = kmh / 3.6;
    r.rig_tyre_eval(px, py, 0.340 - rho, v, 0, 0, 0, 1, 0, v / 0.335, 0, 0, 1 / 960, 16);
    return r.rig_out(6);
  };
  const m0 = muWet(0.0, 0.0, 0.0, 120), m3_120 = muWet(0.32, 0.65, 0.25, 120);
  const m7_60 = muWet(0.57, 0.62, 0.60, 60), m7_200 = muWet(0.57, 0.62, 0.60, 200);
  const m10_60 = muWet(0.92, 0.92, 1.0, 60), m10_200 = muWet(0.92, 0.92, 1.0, 200);
  const ok = m0 > 1.55 && m3_120 > 0.70 && m3_120 < 1.25 &&
    m7_60 > 0.50 && m7_60 < 0.95 && m7_200 < m7_60 * 0.65 &&
    m10_60 > 0.30 && m10_60 < 0.80 && m10_200 < 0.35;
  check('tyre_wet_slick_hydroplaning', ok,
    `dry=${m0.toFixed(2)} damp@120=${m3_120.toFixed(2)} rain(60,200)=[${m7_60.toFixed(2)},${m7_200.toFixed(2)}] storm(60,200)=[${m10_60.toFixed(2)},${m10_200.toFixed(2)}] puddle=${bestH.toFixed(1)}mm`);
}

// ---- TEST 7d: Graining (cold tear & warm recovery), permanent blistering, slip-angle shift & worn heating rate ----
{
  rig.clear(0);
  r.rig_tyre_init(0.340, 0.2286, 0.325, 4000, 1.0, 1.0, 92.0, 0.5, 45.0);
  const rho = r.rig_tyre_rho_for_fz(4000);
  // Cold aggressive sliding builds graining
  const a10 = 10 * Math.PI / 180, vx = 35 * Math.cos(a10), vy = -35 * Math.sin(a10);
  for (let s = 0; s < 35 * 120; s++) {
    r.rig_tyre_set_temp(50.0, 48.0, 45.0, 1.8);
    r.rig_tyre_eval(0, 0, 0.340 - rho, vx, vy, 0, 0, 1, 0, vx / 0.335, 0, 0, 1 / 960, 8);
    r.rig_tyre_slow(35.0, 200.0);
  }
  const gPeak = r.rig_tyre_damage(0);
  const muGrained = r.rig_out(6);
  // Warm smooth rolling cleans graining
  const a4 = 4 * Math.PI / 180, vx4 = 40 * Math.cos(a4), vy4 = -40 * Math.sin(a4);
  for (let s = 0; s < 60 * 120; s++) {
    r.rig_tyre_set_temp(94.0, 92.0, 82.0, 2.0);
    r.rig_tyre_eval(0, 0, 0.340 - rho, vx4, vy4, 0, 0, 1, 0, vx4 / 0.335, 0, 0, 1 / 960, 8);
    r.rig_tyre_slow(40.0, 300.0);
  }
  const gAfter = r.rig_tyre_damage(0);
  // Core overheating builds permanent blistering (does not decrease when cooled)
  for (let s = 0; s < 25 * 120; s++) {
    r.rig_tyre_set_temp(130.0, 126.0, 105.0, 2.2);
    r.rig_tyre_eval(0, 0, 0.340 - rho, vx4, vy4, 0, 0, 1, 0, vx4 / 0.335, 0, 0, 1 / 960, 8);
    r.rig_tyre_slow(40.0, 400.0);
  }
  const bPeak = r.rig_tyre_damage(1);
  for (let s = 0; s < 10 * 120; s++) {
    r.rig_tyre_set_temp(85.0, 85.0, 78.0, 2.0);
    r.rig_tyre_eval(0, 0, 0.340 - rho, vx4, vy4, 0, 0, 1, 0, vx4 / 0.335, 0, 0, 1 / 960, 8);
    r.rig_tyre_slow(40.0, 200.0);
  }
  const bCool = r.rig_tyre_damage(1);

  // Peak slip angle shift: worn (W=0.72) shifts lower than fresh (W=0); hot (120 C) shifts higher than cold (45 C)
  const peakDegAt = (T, W) => {
    r.rig_tyre_init(0.340, 0.2286, 0.325, 4000, 1.0, 1.0, 92.0, 0.5, T);
    r.rig_tyre_set_temp(T, T, T, 2.0); r.rig_tyre_set_wear(W);
    let bestFy = 0, bestD = 0;
    for (let d = 3.0; d <= 16.0; d += 0.25) {
      const ar = d * Math.PI / 180, x = 30 * Math.cos(ar), y = -30 * Math.sin(ar);
      r.rig_tyre_set_uv(0, 0);
      r.rig_tyre_eval(0, 0, 0.340 - rho, x, y, 0, 0, 1, 0, x / 0.335, 0, 0, 1 / 960, 120);
      if (r.rig_out(2) > bestFy) { bestFy = r.rig_out(2); bestD = d; }
    }
    return bestD;
  };
  const degFresh = peakDegAt(92, 0.0), degWorn = peakDegAt(92, 0.72), degCold = peakDegAt(45, 0.0), degHot = peakDegAt(120, 0.0);

  // Worn tread (W=0.70) has smaller surface thermal mass -> spikes hotter in a 5 s corner burst than fresh (W=0)
  const heatBurst = (W) => {
    r.rig_tyre_init(0.340, 0.2286, 0.325, 4000, 1.0, 1.0, 92.0, 0.5, 80.0);
    r.rig_tyre_set_wear(W);
    for (let s = 0; s < 5 * 120; s++) {
      r.rig_tyre_eval(0, 0, 0.340 - rho, vx, vy, 0, 0, 1, 0, vx / 0.335, 0, 0, 1 / 960, 8);
      r.rig_tyre_slow(35.0, 300.0);
    }
    return r.rig_out(10) - 80.0;
  };
  const dTFresh = heatBurst(0.0), dTWorn = heatBurst(0.70);

  const ok = gPeak > 0.12 && gAfter < gPeak * 0.65 && bPeak > 0.08 && Math.abs(bCool - bPeak) < 1e-9 &&
    degWorn < degFresh - 1.5 && degHot > degCold + 1.5 && dTWorn > dTFresh * 1.10;
  check('tyre_grain_blister_slip_heat', ok,
    `grain=${gPeak.toFixed(2)}->${gAfter.toFixed(2)} blister=${bPeak.toFixed(2)}(perm) peakDeg(F,W,C,H)=[${degFresh.toFixed(1)},${degWorn.toFixed(1)},${degCold.toFixed(1)},${degHot.toFixed(1)}] dT5s(F,W)=[+${dTFresh.toFixed(1)},+${dTWorn.toFixed(1)}]C`);
}

// ---- TEST 8: All 10 COLLISIONSCENE + PT2 tracks, smoothing <= 25 mm, Suzuka overpass & wall rays ----
{
  const tracks = ['BRNO','BUGATTI','CATALUNYA','CATALUNYA_S','DONNINGTON','DONNINGTON_S','LEMANS','SUZUKA','SUZUKA_M','SUZUKA_S'];
  let allOk = 1, worstDev = 0;
  for (const t of tracks) {
    rig.clear(0);
    const ok = rig.track(await D.load(`TRACKS/${t}/${t}.COLLISIONSCENE`), await D.load(`TRACKS/${t}/GTSTRACK.PT2`));
    if (!ok) allOk = 0;
    worstDev = Math.max(worstDev, r.rig_smooth_max_dev());
  }
  rig.clear(0);
  rig.track(await D.load('TRACKS/SUZUKA/SUZUKA.COLLISIONSCENE'), await D.load('TRACKS/SUZUKA/GTSTRACK.PT2'));
  const gUnder = rig.ground(-589.8, -598.5, 17.5);
  const zUnder = gUnder.z;
  const gOver = rig.ground(-589.8, -598.5, 30.0);
  const zOver = gOver.z;
  const l0 = rig.line(-71.08, 4.83, 6.5);
  const wL = rig.wall(-71.08, 4.83, 7.0, 0, 1, 100);
  const wR = rig.wall(-71.08, 4.83, 7.0, 0, -1, 100);
  const ok = allOk === 1 && worstDev <= 0.0251 &&
    Math.abs(zUnder - 16.73) < 0.5 && Math.abs(zOver - 29.32) < 0.5 &&
    l0.found === 1 && (l0.s < 5.0 || l0.s > 5378.0) && l0.slope < -0.02 && wL > 3 && wL < 20 && wR > 5 && wR < 25;
  check('ground_10tracks_suzuka_overpass', ok,
    `10/10 ok=${allOk} maxLift=${(worstDev*1000).toFixed(1)}mm overpass=[${zUnder.toFixed(2)},${zOver.toFixed(2)}]m startS=${l0.s.toFixed(1)}m walls=[${wL.toFixed(1)},${wR.toFixed(1)}]m`);
}

// ---- TEST 8b: sim_line_length(), sim_line_at(s) loop wraparound & asphalt-only left/right across 5 tracks ----
{
  const readLineAt = (s) => {
    const p = r.rig_line_at(s) >> 3;
    const m = new Float64Array(r.memory.buffer);
    return {
      found: m[p], s: m[p + 1], side: m[p + 2], left: m[p + 3], right: m[p + 4],
      heading: m[p + 5], curve: m[p + 6], slope: m[p + 7], bank: m[p + 8], speed: m[p + 9],
      x: m[p + 10], y: m[p + 11], z: m[p + 12],
    };
  };
  let loopOk = true, totalSamples = 0, insideAsph = 0, edgeOffOrWall = 0, maxWidth = 0, minTotalW = 1e9;
  let suzLen = 0, wrapErr = 0;
  for (const name of ['SUZUKA', 'LEMANS', 'CATALUNYA', 'BRNO', 'BUGATTI']) {
    rig.clear(0);
    rig.track(await D.load(`TRACKS/${name}/${name}.COLLISIONSCENE`), await D.load(`TRACKS/${name}/GTSTRACK.PT2`));
    const L = r.rig_line_length();
    if (L < 3000 || L > 15000) loopOk = false;
    const aWrapPos = readLineAt(L + 123.4), aRef = readLineAt(123.4), aWrapNeg = readLineAt(-50.0), aRefNeg = readLineAt(L - 50.0);
    wrapErr = Math.max(wrapErr, Math.hypot(aWrapPos.x - aRef.x, aWrapPos.y - aRef.y), Math.hypot(aWrapNeg.x - aRefNeg.x, aWrapNeg.y - aRefNeg.y));
    if (name === 'SUZUKA') suzLen = L;
    // Sample 80 points around each circuit (400 total) and verify left/right reach asphalt edge (ROAD=1 or PAINT=4)
    for (let i = 0; i < 80; i++) {
      const la = readLineAt((i / 80) * L);
      minTotalW = Math.min(minTotalW, la.left + la.right);
      const lx = -Math.sin(la.heading), ly = Math.cos(la.heading);
      for (const [w, sgn] of [[la.left, 1], [la.right, -1]]) {
        totalSamples++;
        maxWidth = Math.max(maxWidth, w);
        const wIn = Math.max(0.0, w - 0.35);
        const gIn = rig.ground(la.x + sgn * lx * wIn, la.y + sgn * ly * wIn, la.z + 1.5);
        if (gIn.found && (gIn.surface === 1 || gIn.surface === 4)) insideAsph++;
        const wOut = w + 0.55;
        const gOut = rig.ground(la.x + sgn * lx * wOut, la.y + sgn * ly * wOut, la.z + 1.5);
        const wallD = rig.wall(la.x, la.y, la.z + 0.5, sgn * lx, sgn * ly, wOut + 0.5);
        if (!gOut.found || (gOut.surface !== 1 && gOut.surface !== 4) || wallD <= wOut || w >= 21.9) edgeOffOrWall++;
      }
    }
  }
  // Restore Suzuka for Test 9
  rig.clear(0);
  rig.track(await D.load('TRACKS/SUZUKA/SUZUKA.COLLISIONSCENE'), await D.load('TRACKS/SUZUKA/GTSTRACK.PT2'));
  const ok = loopOk && wrapErr < 1e-6 && suzLen > 5200 && suzLen < 6000 &&
    insideAsph / totalSamples > 0.96 && edgeOffOrWall / totalSamples > 0.95 && minTotalW > 6.0 && maxWidth <= 22.01;
  check('ground_line_loop_asphalt_widths', ok,
    `suzLen=${suzLen.toFixed(1)}m wrapErr=${wrapErr.toExponential(1)}m inAsph=${insideAsph}/${totalSamples} edgeHit=${edgeOffOrWall}/${totalSamples} minRoadW=${minTotalW.toFixed(1)}m maxSide=${maxWidth.toFixed(1)}m`);
}

// ---- TEST 9: Wheel crossing a Suzuka kerb at 40 m/s ----
{
  // Start right beside Suzuka's Turn 1 inside kerb and sweep diagonally across road -> kerb -> grass
  r.rig_tyre_init(0.340, 0.2286, 0.325, 4000, 1.0, 1.0, 92.0, 0.5, 85.0);
  // Follow the Suzuka racing line to Turn 1 to locate the first real kerb, then traverse along it at 40 m/s
  let kx = 0, ky = 0, kz = 0, khdg = 0, foundKerb = false;
  let cx = -71.08, cy = 4.83, cz = 6.5;
  for (let i = 0; i < 400 && !foundKerb; i++) {
    const ln = rig.line(cx, cy, cz);
    if (!ln.found) break;
    const hdg = ln.heading, lx = -Math.sin(hdg), ly = Math.cos(hdg);
    const px = ln.x, py = ln.y, pz = ln.z;
    for (const sgn of [1, -1]) {
      for (let d = 0.5; d <= 18; d += 0.5) {
        const g = rig.ground(px + sgn * lx * d, py + sgn * ly * d, pz + 1.5);
        if (g.surface === 2) { kx = px + sgn * lx * d; ky = py + sgn * ly * d; kz = g.z; khdg = hdg; foundKerb = true; break; }
      }
      if (foundKerb) break;
    }
    cx = px + Math.cos(hdg) * 6.0; cy = py + Math.sin(hdg) * 6.0; cz = pz;
  }
  const dx = Math.cos(khdg), dy = Math.sin(khdg);
  r.rig_kerb_quarter_car(kx, ky, kz, dx, dy, 40.0, 160, resPtr);
  const kerbHits = f64mem[resIdx], minFz = f64mem[resIdx + 1], maxFz = f64mem[resIdx + 2], rmsK = f64mem[resIdx + 3];
  const ok = foundKerb && kerbHits >= 20 && maxFz < 2.5 * 3800 && Number.isFinite(maxFz) && rmsK > 50;
  check('ground_suzuka_kerb_40ms', ok,
    `kerbHits=${kerbHits} Fz=[${minFz.toFixed(0)},${maxFz.toFixed(0)}]N ribRms=${rmsK.toFixed(0)}N`);
}

// ---- TEST 10: Contacts energy conservation & stability (wall crash, rail scrape, car-car, mode-2, 24-car pileup) ----
{
  // A) Head-on wall crash at Suzuka start left wall (y = 4.83 + 9.77 = 14.6) at 50 m/s
  r.rig_contact_clear();
  r.rig_contact_set(0, -71.08, 12.0, 6.8, Math.PI / 2, 0, 50.0, 0, 1220, 1);
  r.rig_contact_run(1, 120, 1 / 480, resPtr);
  const deWall = f64mem[resIdx], vzWall = f64mem[resIdx + 1], vyAfter = f64mem[resIdx + 3];

  // B) 15 deg glancing rail scrape at 60 m/s
  r.rig_contact_clear();
  const a15 = 15 * Math.PI / 180;
  r.rig_contact_set(0, -71.08, 12.5, 6.8, a15, 60 * Math.cos(a15), 60 * Math.sin(a15), 0, 1220, 1);
  r.rig_contact_run(1, 120, 1 / 480, resPtr);
  const deScrape = f64mem[resIdx], vzScrape = f64mem[resIdx + 1], vxScrape = f64mem[resIdx + 2];

  // C) Car-car T-bone at 35 m/s on flat track
  rig.clear(0); // flat ground
  r.rig_contact_clear();
  r.rig_contact_set(0, 0, 0, 0.45, 0, 35.0, 0, 0, 1220, 1);
  r.rig_contact_set(1, 3.2, 0, 0.45, Math.PI / 2, 0, 0, 0, 1220, 1);
  r.rig_contact_run(2, 60, 1 / 480, resPtr);
  const deCar = f64mem[resIdx], vzCar = f64mem[resIdx + 1], v0x = f64mem[resIdx + 2], v1x = f64mem[resIdx + 6];

  // D) Mode-2 external body: car 0 hits kinematic car 1 (mode 2); car 1 must keep vx=0 while car 0 bounces
  r.rig_contact_clear();
  r.rig_contact_set(0, 0, 0, 0.45, 0, 20.0, 0, 0, 1220, 1);
  r.rig_contact_set(1, 3.9, 0, 0.45, 0, 0, 0, 0, 1220, 2);
  r.rig_contact_run(2, 20, 1 / 480, resPtr);
  const m2_v0 = f64mem[resIdx + 2], m2_v1 = f64mem[resIdx + 6], m2_x1 = f64mem[resIdx + 7];

  // E) 24-car pileup: energy strictly non-increasing & no sky-launches
  r.rig_contact_clear();
  for (let i = 0; i < 24; i++) {
    r.rig_contact_set(i, (i % 6) * 4.05, Math.floor(i / 6) * 2.1, 0.45, 0, (i % 6 === 0) ? 25 : 0, 0, 0, 1220, 1);
  }
  r.rig_contact_run(24, 60, 1 / 480, resPtr);
  const de24 = f64mem[resIdx], vz24 = f64mem[resIdx + 1];

  const maxDe = Math.max(deWall, deScrape, deCar, de24);
  const maxVz = Math.max(vzWall, vzScrape, vzCar, vz24);
  // Allow 1e-3 J floating-point rounding on multi-megajoule impacts (~1e-9 relative)
  const ok = maxDe <= 1e-3 && maxVz < 3.0 && vyAfter < 0 && vxScrape > 40 &&
    v1x > 10 && v0x < 25 && m2_v0 < 15 && m2_v1 === 0 && m2_x1 === 3.9;
  check('contact_energy_stability_all', ok,
    `dE=[${[deWall,deScrape,deCar,de24].map(x=>x.toExponential(1)).join(',')}]J maxVz=${maxVz.toFixed(2)}m/s wallVy=${vyAfter.toFixed(1)} scrapeVx=${vxScrape.toFixed(1)} tbone=[${v0x.toFixed(1)},${v1x.toFixed(1)}] m2v1=${m2_v1}`);
}

// ---- TEST 10b: Trackside cones (sim_cones, other = -3 events, launch & ground bounce) ----
{
  const simCone = await openSim(readFileSync(fullWasmPath));
  simCone.clear(8);
  const pTxt = await D.load('CARS/VEHICLEPHYSICS/PORSCHER.TXT');
  simCone.car(0, pTxt, 'porsche64', { trim: 1, fuel: 25 });
  simCone.place(0, 0, 0, 0, 0, 30);
  const cPtr = simCone.e.sim_room(9 * 8);
  new Float64Array(simCone.e.memory.buffer, cPtr, 9).set([6, 0, 0, 8, 0.4, 0, 10, -0.4, 0]);
  const nPlaced = simCone.e.sim_cones(cPtr, 3);
  let coneEv = 0;
  for (let s = 0; s < 120; s++) {
    simCone.step();
    for (let i = 0; i < simCone.eventCount(); i++) if (simCone.events[i].other === -3) coneEv++;
  }
  const stPtr = simCone.e.sim_cone_states();
  const cm = new Float64Array(simCone.e.memory.buffer, stPtr, 3 * 15);
  const allHit = cm[14] === 1 && cm[29] === 1 && cm[44] === 1;
  const maxDist = Math.max(cm[0] - 6, cm[15] - 8, cm[30] - 10);
  const ok = nPlaced === 3 && simCone.e.sim_cone_count() === 3 && coneEv >= 3 && allHit && maxDist > 5.0 && simCone.cars[0].speed > 27.0;
  // Verify cone state lives in SimWorld (whole-world save/restore is bit-for-bit identical with flying cones)
  const snapCone = simCone.save();
  for (let s = 0; s < 30; s++) simCone.step();
  const cAfter1 = Float64Array.from(new Float64Array(simCone.e.memory.buffer, stPtr, 3 * 15));
  simCone.restore(snapCone);
  for (let s = 0; s < 30; s++) simCone.step();
  const cAfter2 = Float64Array.from(new Float64Array(simCone.e.memory.buffer, stPtr, 3 * 15));
  let coneDiff = 0;
  for (let i = 0; i < cAfter1.length; i++) if (cAfter1[i] !== cAfter2[i]) coneDiff++;
  check('contact_cones_launch_events', ok && coneDiff === 0,
    `placed=${nPlaced} events(-3)=${coneEv} allHit=${allHit} maxTravel=${maxDist.toFixed(1)}m carV=${simCone.cars[0].speed.toFixed(1)}m/s saveDiff=${coneDiff}`);
}

// ---- TEST 10c: 4 tyre compounds (Soft/Hard/Inter/Wet) crossover & auto wet start via sim_car / sim_service ----
{
  const simCmp = await openSim(readFileSync(fullWasmPath));
  const pTxt = await D.load('CARS/VEHICLEPHYSICS/PORSCHER.TXT');
  const measureGrip = (kind, cmp, kmh = 120, px = 0) => {
    simCmp.clear(8);
    const sky = roadWeather(simCmp, { kind, seed: 5 });
    sky?.update(60);
    simCmp.weather.tyre_start = 92;
    simCmp.car(0, pTxt, 'porsche64', { trim: 1, fuel: 25 });
    if (cmp > 0) simCmp.service(0, -1, cmp);
    simCmp.place(0, px, 0, 0, 0, kmh / 3.6);
    simCmp.step();
    return simCmp.cars[0].wheel[2].grip;
  };
  // Dry: Soft(1) > Hard(2) > Inter(3) > Wet(4)
  const d1 = measureGrip('dry', 1), d2 = measureGrip('dry', 2), d3 = measureGrip('dry', 3), d4 = measureGrip('dry', 4);
  // Damp (wet~0.32): Inter(3) > Soft(1) and auto fits Inter
  const m1 = measureGrip('damp', 1), m3 = measureGrip('damp', 3), mAuto = measureGrip('damp', 0);
  // Rain (wet~0.57) & Storm puddle @ 180 km/h: Wet(4) > Inter(3) >> Soft(1)
  const r1 = measureGrip('rain', 1, 140), r3 = measureGrip('rain', 3, 140), r4 = measureGrip('rain', 4, 140);
  // Find a deep standing puddle (x, y) and place car so rear-left wheel[2] sits inside it at 240 km/h
  let pxS = 0, pyS = 0, bestS = -1;
  simCmp.clear(8); roadWeather(simCmp, { kind: 'storm', seed: 5 })?.update(60);
  for (let x = 0; x < 64; x += 2) for (let y = 0; y < 64; y += 2) { const d = simCmp.e.sim_depth(x, -y, 4); if (d > bestS) { bestS = d; pxS = x; pyS = y; } }
  const measureAt = (kind, cmp, kmh, px, py) => {
    simCmp.clear(8);
    const sky = roadWeather(simCmp, { kind, seed: 5 });
    sky?.update(60);
    simCmp.weather.tyre_start = 92;
    simCmp.car(0, pTxt, 'porsche64', { trim: 1, fuel: 25 });
    if (cmp > 0) simCmp.service(0, -1, cmp);
    simCmp.place(0, px + 1.1, py - 0.8, 0, 0, kmh / 3.6);
    simCmp.step();
    return simCmp.cars[0].wheel[2].grip;
  };
  const f1 = measureAt('storm', 1, 180, pxS, pyS), f3 = measureAt('storm', 3, 180, pxS, pyS), f4 = measureAt('storm', 4, 180, pxS, pyS), fAuto = measureAt('storm', 0, 180, pxS, pyS);
  const ok = d1 > d2 && d2 > d3 && d3 > d4 &&
    m3 > m1 && Math.abs(mAuto - m3) < 1e-6 &&
    r3 > r1 && r4 > r1 &&
    f4 > f3 && f3 > f1 * 1.5 && Math.abs(fAuto - f4) < 1e-6;
  check('tyre_4compounds_wet_crossover', ok,
    `dry=[${[d1,d2,d3,d4].map(x=>x.toFixed(2)).join(',')}] damp(S,I,auto)=[${m1.toFixed(2)},${m3.toFixed(2)},${mAuto.toFixed(2)}] rain@140(S,I,W)=[${[r1,r3,r4].map(x=>x.toFixed(2)).join(',')}] storm@180(S,I,W,auto)=[${[f1,f3,f4,fAuto].map(x=>x.toFixed(2)).join(',')}]`);
}

// ---- PART B: FULL INTEGRATED CAR TESTS (Porsche 911 GT2 #64 on Suzuka) ----
const sim = await openSim(readFileSync(fullWasmPath));
const suzCol = await D.load('TRACKS/SUZUKA/SUZUKA.COLLISIONSCENE');
const suzPt2 = await D.load('TRACKS/SUZUKA/GTSTRACK.PT2');
const porscheTxt = await D.load('CARS/VEHICLEPHYSICS/PORSCHER.TXT');

function setupSuzuka(nCars = 1, inner = 8) {
  sim.clear(inner);
  sim.track(suzCol, suzPt2);
  const l0 = sim.line(-71.08, 4.83, 6.5);
  for (let i = 0; i < nCars; i++) {
    sim.car(i, porscheTxt, 'porsche64', { trim: 0.9, fuel: 25 });
    const row = Math.floor(i / 2), col = i % 2;
    const x = -71.08 - row * 8.0, y = 4.83 + (col === 0 ? -1.5 : 2.5);
    const g = sim.ground(x, y, 10.0);
    sim.place(i, x, y, g.z, l0.heading, 0);
  }
}

// ---- TEST 11: Real Porsche holding on Suzuka's -3.6% downhill start with engine revving ----
{
  setupSuzuka(1, 8);
  const inp = sim.inputs[0], car = sim.cars[0];
  inp.mode = 1; inp.gear = 0; inp.brake = 1; inp.handbrake = 1; inp.throttle = 0.7;
  const x0 = car.pos[0], y0 = car.pos[1];
  for (let s = 0; s < 120 * 5; s++) sim.step();
  const drift = Math.hypot(car.pos[0] - x0, car.pos[1] - y0);
  const ok = drift < 0.02 && car.speed < 0.01 && car.rpm > 5000;
  check('car_suzuka_start_hold', ok, `drift=${(drift * 1000).toFixed(2)}mm speed=${car.speed.toExponential(1)}m/s rpm=${car.rpm.toFixed(0)}`);
}

// ---- TEST 12: Real Porsche rolling acceleration, hard braking to stop & thermal rise ----
{
  setupSuzuka(1, 8);
  const l0 = sim.line(-71.08, 4.83, 6.5);
  const g0 = sim.ground(-71.08, 4.83, 10.0);
  sim.place(0, -71.08, 4.83, g0.z, l0.heading, 25.0);
  const inp = sim.inputs[0], car = sim.cars[0];
  inp.mode = 1; inp.auto_gear = 1; inp.auto_clutch = 1; inp.throttle = 1; inp.brake = 0; inp.handbrake = 0;
  let maxSpd = 0, maxT = 0;
  for (let s = 0; s < 120 * 5; s++) {
    sim.step();
    if (car.speed > maxSpd) maxSpd = car.speed;
    for (let w = 0; w < 4; w++) if (car.wheel[w].tyre_surface > maxT) maxT = car.wheel[w].tyre_surface;
  }
  // Brake to a complete stop (front tyres heat under 200+ km/h braking)
  inp.throttle = 0; inp.brake = 1; inp.abs = 1;
  for (let s = 0; s < 120 * 5; s++) {
    sim.step();
    for (let w = 0; w < 4; w++) if (car.wheel[w].tyre_surface > maxT) maxT = car.wheel[w].tyre_surface;
  }
  const stopSpd = car.speed;
  const ok = maxSpd > 45 && maxSpd < 70 && stopSpd < 0.02 && maxT > 83 && Number.isFinite(car.pos[0]);
  check('car_suzuka_launch_and_stop', ok,
    `vMax=${(maxSpd * 3.6).toFixed(1)}km/h stopV=${stopSpd.toExponential(1)}m/s peakTs=${maxT.toFixed(1)}C`);
}

// ---- TEST 12b: Real Porsche driving off-track into Suzuka gravel trap (verifies high drag & grip drop) ----
{
  setupSuzuka(1, 8);
  // Find a gravel trap patch on Suzuka
  let gx = 0, gy = 0, gz = 0, ghdg = 0, foundGravel = false;
  let cx = -71.08, cy = 4.83, cz = 6.5;
  for (let i = 0; i < 400 && !foundGravel; i++) {
    const ln = sim.line(cx, cy, cz);
    if (!ln.found) break;
    const hdg = ln.heading, lx = -Math.sin(hdg), ly = Math.cos(hdg);
    const px = ln.x, py = ln.y, pz = ln.z;
    for (const sgn of [1, -1]) {
      for (let d = 5; d <= 30; d += 1.0) {
        const g = sim.ground(px + sgn * lx * d, py + sgn * ly * d, pz + 2.0);
        if (g.surface === 7) { gx = px + sgn * lx * d; gy = py + sgn * ly * d; gz = g.z; ghdg = hdg; foundGravel = true; break; }
      }
      if (foundGravel) break;
    }
    cx = px + Math.cos(hdg) * 8.0; cy = py + Math.sin(hdg) * 8.0; cz = pz;
  }
  sim.place(0, gx, gy, gz, ghdg, 35.0);
  const inp = sim.inputs[0], car = sim.cars[0];
  inp.mode = 1; inp.gear = 0; inp.throttle = 0; inp.brake = 0;
  let gravelSteps = 0;
  for (let s = 0; s < 120 * 2; s++) {
    sim.step();
    if (car.surface === 7 || car.off_road >= 2) gravelSteps++;
  }
  const vAfter = car.speed; // FIA gravel trap coasting decel ~0.5-0.8g -> sheds > 8 m/s in 2 s (vs ~0.6 m/s on asphalt)
  const ok = foundGravel && gravelSteps > 100 && vAfter < 27.0 && Number.isFinite(vAfter);
  check('car_suzuka_gravel_decel', ok, `v0=35.0m/s v2s=${vAfter.toFixed(1)}m/s gravelSteps=${gravelSteps} dirt=${car.wheel[0].dirt.toFixed(2)}`);
}

// ---- TEST 13: Full-car step-halving convergence (4 / 8 / 16 / 32 inner steps) ----
{
  const out = {};
  for (const inner of [4, 8, 16, 32]) {
    setupSuzuka(1, inner);
    const inp = sim.inputs[0], car = sim.cars[0];
    inp.mode = 1; inp.auto_gear = 1; inp.auto_clutch = 1; inp.throttle = 1;
    for (let s = 0; s < 120 * 2; s++) {
      inp.steer = 0.25 * Math.sin(s / 120 * Math.PI);
      sim.step();
    }
    out[inner] = { x: car.pos[0], y: car.pos[1], spd: car.speed };
  }
  const d8v16 = Math.hypot(out[8].x - out[16].x, out[8].y - out[16].y);
  const d16v32 = Math.hypot(out[16].x - out[32].x, out[16].y - out[32].y);
  const ok = d8v16 < 0.15 && d16v32 < 0.08;
  check('car_step_halving_4_8_16_32', ok,
    `spd=[${[4,8,16,32].map(k=>out[k].spd.toFixed(2)).join(',')}]m/s d(8,16)=${(d8v16*1000).toFixed(1)}mm d(16,32)=${(d16v32*1000).toFixed(1)}mm`);
}

// ---- TEST 14: Save/restore bitwise determinism ----
{
  setupSuzuka(2, 8);
  sim.inputs[0].throttle = 0.9; sim.inputs[0].auto_gear = 1; sim.inputs[0].auto_clutch = 1;
  sim.inputs[1].throttle = 0.85; sim.inputs[1].auto_gear = 1; sim.inputs[1].auto_clutch = 1;
  for (let s = 0; s < 60; s++) sim.step();
  const snap = sim.save();
  for (let s = 0; s < 120; s++) sim.step();
  const h1 = createHash('sha256').update(sim.save()).digest('hex').slice(0, 16);
  sim.restore(snap);
  for (let s = 0; s < 120; s++) sim.step();
  const h2 = createHash('sha256').update(sim.save()).digest('hex').slice(0, 16);
  check('car_save_restore_determinism', h1 === h2, `hash1=${h1} hash2=${h2}`);
}

// ---- TEST 15: Cost benchmark (1 car <= 0.1 ms, 24 cars <= 1.5 ms per 1/120 s step) ----
{
  setupSuzuka(1, 8);
  sim.inputs[0].throttle = 1; sim.inputs[0].auto_gear = 1; sim.inputs[0].auto_clutch = 1;
  for (let s = 0; s < 120; s++) sim.step(); // warmup
  const t0 = performance.now();
  for (let s = 0; s < 600; s++) sim.step();
  const ms1 = (performance.now() - t0) / 600;

  setupSuzuka(24, 8);
  for (let i = 0; i < 24; i++) { sim.inputs[i].throttle = 0.8; sim.inputs[i].auto_gear = 1; sim.inputs[i].auto_clutch = 1; }
  for (let s = 0; s < 60; s++) sim.step(); // warmup
  const t1 = performance.now();
  for (let s = 0; s < 240; s++) sim.step();
  const ms24 = (performance.now() - t1) / 240;

  check('perf_cost_1_and_24_cars', ms1 <= 0.10 && ms24 <= 1.50,
    `1car=${(ms1 * 1000).toFixed(1)}us (<=100us) 24cars=${ms24.toFixed(3)}ms (<=1.50ms)`);
}

if (fails) { console.error(`FAILED ${fails} check(s)`); process.exit(1); }
console.log('ALL CHECKS PASSED');
