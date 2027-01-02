// Bananas: the body wobbles like jelly, the car under it drives as precisely as ever. Only for the eye: nothing here acts on the car. See fun.h.
#include "fun.h"

// Smooth soft saturation: slope 1 at zero, strictly within (-lim, +lim), derivative <= 1 everywhere.
static inline f64 soft2(f64 x, f64 lim) {
  return x * lim / sqrt(lim * lim + x * x);
}

// Linear through most of the range, then a smooth shoulder into (-lim, +lim); C3-smooth at zero and derivative <= 1.
static inline f64 soft4(f64 x, f64 lim) {
  const f64 q = x / lim, q2 = q * q;
  return x / sqrt(sqrt(1.0 + q2 * q2));
}

// Advance one second-order spring-damper DOF by STEP (two 240 Hz substeps) with natural-frequency speed cap.
static inline f64 step_dof(f64 &x, f64 &v, f64 eq, f64 freq, f64 zeta, f64 lim_p, f64 lim_n, bool quiet) {
  const f64 w = 2.0 * PI * freq;
  const f64 vmax_p = 0.92 * w * lim_p;
  const f64 vmax_n = 0.92 * w * max(lim_n, 0.55 * lim_p);
  eq = eq >= 0.0 ? soft4(eq, 0.92 * lim_p) : -soft4(-eq, 0.92 * lim_n);
  v = clamp(v, -vmax_n, vmax_p);
  const f64 h = 0.5 * STEP;
  for (int k = 0; k < 2; k++) {
    const f64 lim = x >= 0.0 ? lim_p : lim_n;
    const f64 r = x / lim;
    const f64 extra = r * r > 1.0 ? 0.5 * (r * r - 1.0) : 0.0;
    const f64 a = w * w * (eq - x - extra * (x - eq)) - 2.0 * zeta * w * v;
    v = clamp(v + a * h, -vmax_n, vmax_p);
    x += v * h;
  }
  x = clamp(x, -2.0 * lim_n, 2.0 * lim_p);
  if (quiet && abs(x) < 1e-5 && abs(v) < 1e-4) { x = 0.0; v = 0.0; return 0.0; }
  return x >= 0.0 ? soft4(x, lim_p) : -soft4(-x, lim_n);
}

void jelly_new(FunState &f) { f.jelly = {}; }

void jelly_after(const CarDef &def, CarState &c, FunState &f, SimFun &o) {
  JellyState &j = f.jelly;
  const CarSpec &s = def.spec;
  const f64 trav_avg = 0.25 * (c.travel[0] + c.travel[1] + c.travel[2] + c.travel[3]);

  if (j.init < 0.5) {
    j = {};
    j.trav_base = trav_avg;
    j.prev_hop = o.hop;
    j.prev_push = o.push;
    j.init = 1.0;
    o.roll = o.pitch = o.heave = o.sway = o.surge = o.squash = 0.0;
    return;
  }

  // Scale with the car: long low prototypes wobble less high but slower and longer; GTs wobble more; short karts scale linear shifts down.
  const f64 wb = max(0.8, s.axle[0].x - s.axle[1].x);
  const f64 trk = max(0.7, 0.5 * (s.axle[0].track + s.axle[1].track));
  const f64 hz = max(0.10, 0.5 * (s.axle[0].hub_z0 + s.axle[1].hub_z0));
  const f64 low = clamp((0.168 - s.cg_z / trk) / 0.045, 0.0, 1.0);
  const f64 lng = clamp((wb / trk - 1.48) / 0.30, 0.0, 1.0);
  const f64 proto = clamp(0.75 * low + 0.25 * lng, 0.0, 1.0);
  const f64 lin = clamp(0.5 * (trk / 1.56 + hz / 0.314), 0.45, 1.15);

  const f64 amp = mix(1.0, 0.72, proto);
  const f64 f_scale = mix(clamp(2.35 / wb, 0.95, 1.12), 0.84, proto);
  const f64 z_scale = mix(1.0, 0.88, proto);

  const f64 lim_roll   = (15.2 * PI / 180.0) * amp;
  const f64 lim_pitch  = (8.8  * PI / 180.0) * amp;
  const f64 lim_h_up   = 0.15 * amp * lin;
  const f64 lim_h_dn   = 0.042 * amp * lin;
  const f64 lim_sway   = 0.105 * amp * lin;
  const f64 lim_surge  = 0.095 * amp * lin;
  const f64 lim_squash = 0.165 * amp;

  int touching = 0;
  bool on_kerb = false;
  for (int w = 0; w < WHEELS; w++) {
    if (c.wout[w].touching) {
      touching++;
      if (c.wout[w].surface == KERB) on_kerb = true;
    }
  }
  const f64 hspd = sqrt(c.vel.x * c.vel.x + c.vel.y * c.vel.y);
  const f64 ts_avg = 0.25 * (c.travel_speed[0] + c.travel_speed[1] + c.travel_speed[2] + c.travel_speed[3]);
  const f64 ts_lr  = 0.5 * ((c.travel_speed[0] + c.travel_speed[2]) - (c.travel_speed[1] + c.travel_speed[3]));
  const f64 ts_fr  = 0.5 * ((c.travel_speed[0] + c.travel_speed[1]) - (c.travel_speed[2] + c.travel_speed[3]));

  const bool quiet = hspd < 0.15 && o.bounce == 0.0 && c.hit < 0.2 && o.hop < 1e-4 && o.push < 1e-4
    && abs(c.accel_cg.x) < 1.5 && abs(c.accel_cg.y) < 1.5 && touching >= 2;

  // Reject single-step rigid-contact acceleration spikes while keeping 2 Hz driving forces crisp.
  const f64 alpha_a = 1.0 - exp(-STEP / 0.025);
  const f64 raw_ax = quiet ? 0.0 : soft2(c.accel_cg.x, 45.0);
  const f64 raw_ay = quiet ? 0.0 : soft2(c.accel_cg.y, 60.0);
  const f64 raw_az = quiet ? 0.0 : soft2(c.accel_cg.z, 40.0);
  j.acc_x += (raw_ax - j.acc_x) * alpha_a;
  j.acc_y += (raw_ay - j.acc_y) * alpha_a;
  j.acc_z += (raw_az - j.acc_z) * alpha_a;

  j.trav_base += (trav_avg - j.trav_base) * (1.0 - exp(-STEP / 0.8));
  const f64 dtrav = quiet ? 0.0 : clamp(trav_avg - j.trav_base, -0.07, 0.07);

  const f64 gx = j.acc_x / GRAVITY, gy = j.acc_y / GRAVITY, gz = j.acc_z / GRAVITY;

  // Equilibrium targets from sustained cornering, drifting, gas, braking, boost, crests and dips.
  const f64 eq_roll   = (0.082 * gy + 0.055 * o.angle) * amp;
  const f64 eq_pitch  = ((gx > 0.0 ? -0.095 : -0.072) * gx - 0.062 * o.push) * amp;
  const f64 eq_sway   = (-0.032 * gy - 0.018 * o.angle) * amp * lin;
  const f64 eq_surge  = ((gx > 0.0 ? -0.045 : -0.038) * gx - 0.030 * o.push) * amp * lin;

  const bool hopping = o.hop > 0.004;
  const bool air = touching == 0 && !hopping;
  f64 eq_heave  = (-0.018 * gz - 0.35 * dtrav) * amp * lin;
  f64 eq_squash = (0.026 * gz + 0.008 * abs(gy) + 0.022 * o.push + 0.45 * dtrav / lin) * amp;
  if (hopping || air) {
    const f64 lift = hopping ? clamp(o.hop / 0.20, 0.2, 1.2) : 0.6;
    eq_heave  += 0.045 * lift * amp * lin;
    eq_squash -= 0.075 * lift * amp;
  }

  // Hop launch and landing kicks (from SimFun.hop).
  const f64 hop_v = (o.hop - j.prev_hop) * (1.0 / STEP);
  if (o.hop > 0.002 && j.prev_hop <= 0.002) {
    const f64 kick = clamp(hop_v, 0.5, 4.0) * 0.30;
    j.v_heave  += kick * 0.90 * amp * lin;
    j.v_squash -= kick * 1.65 * amp;
    j.v_pitch  -= kick * 0.38 * amp;
  } else if (o.hop <= 0.002 && j.prev_hop > 0.002) {
    const f64 impact = clamp(max(-hop_v, -j.prev_hop_v), 0.8, 5.0) * 0.42;
    j.v_heave  -= impact * 0.78 * amp * lin;
    j.v_squash += impact * 2.65 * amp;
    j.v_pitch  += impact * 0.35 * amp;
  }
  j.prev_hop = o.hop;
  j.prev_hop_v = hop_v;

  // Real-world airborne jump landing (wheels off ground then touching down).
  if (air) {
    j.air_time = min(2.0, j.air_time + STEP);
  } else if (j.air_time > 0.05) {
    const f64 impact = clamp(j.air_time * 3.5 + max(0.0, ts_avg) * 0.8, 0.35, 1.8);
    j.v_heave  -= impact * 0.65 * amp * lin;
    j.v_squash += impact * 1.95 * amp;
    j.v_pitch  += clamp(ts_fr, -2.0, 2.0) * 0.22 * amp;
    j.air_time = 0.0;
  } else {
    j.air_time = 0.0;
  }

  // Kerbs and bumps: wheel vertical velocities gently shake the body without high-frequency flutter.
  if (!quiet) {
    const f64 ka = soft2(ts_avg, 1.5);
    const f64 kr = soft2(ts_lr,  1.8);
    const f64 kp = soft2(ts_fr,  1.8);
    const f64 km = on_kerb ? 1.45 : 1.0;
    j.v_heave  += (km * 2.4 * ka * amp * lin) * STEP;
    j.v_squash += (km * 4.5 * ka * amp) * STEP;
    j.v_roll   += (km * 4.2 * kr * amp) * STEP;
    j.v_pitch  -= (km * 3.2 * kp * amp) * STEP;
  }

  // Boost kick on onset (drift boost, rocket start, slipstream sling).
  const f64 dpush = o.push - j.prev_push;
  if (dpush > 0.15) {
    const f64 bk = clamp(dpush, 0.0, 1.0);
    j.v_pitch  -= bk * 1.15 * amp;
    j.v_surge  -= bk * 0.70 * amp * lin;
    j.v_squash += bk * 1.10 * amp;
    j.v_heave  += bk * 0.25 * amp * lin;
  }
  j.prev_push = o.push;

  // Bounces against walls and other cars: directional inertial whip + pudding squash.
  f64 bmag = o.bounce, bx = o.bounce_x, by = o.bounce_y;
  if (bmag <= 0.0 && c.hit > 0.6) {
    bmag = c.hit;
    bx = -c.accel_cg.x;
    by = -c.accel_cg.y;
  }
  if (bmag > 0.25) {
    const f64 blen = sqrt(bx * bx + by * by);
    const f64 dx = blen > 1e-6 ? bx / blen : 0.0;
    const f64 dy = blen > 1e-6 ? by / blen : 0.0;
    const f64 st = soft2(bmag / 10.0, 1.3);
    j.v_surge  += dx * st * 1.25 * amp * lin;
    j.v_pitch  += dx * st * 1.45 * amp;
    j.v_sway   += dy * st * 1.35 * amp * lin;
    j.v_roll   -= dy * st * 2.40 * amp;
    j.v_squash += st * 2.00 * amp;
    j.v_heave  += st * 0.55 * amp * lin;
  }

  o.roll   = step_dof(j.roll,   j.v_roll,   eq_roll,   1.85 * f_scale, 0.21 * z_scale, lim_roll,   lim_roll,   quiet);
  o.pitch  = step_dof(j.pitch,  j.v_pitch,  eq_pitch,  2.05 * f_scale, 0.22 * z_scale, lim_pitch,  lim_pitch,  quiet);
  o.heave  = step_dof(j.heave,  j.v_heave,  eq_heave,  2.15 * f_scale, 0.22 * z_scale, lim_h_up,   lim_h_dn,   quiet);
  o.sway   = step_dof(j.sway,   j.v_sway,   eq_sway,   1.95 * f_scale, 0.22 * z_scale, lim_sway,   lim_sway,   quiet);
  o.surge  = step_dof(j.surge,  j.v_surge,  eq_surge,  2.10 * f_scale, 0.23 * z_scale, lim_surge,  lim_surge,  quiet);
  o.squash = step_dof(j.squash, j.v_squash, eq_squash, 2.20 * f_scale, 0.20 * z_scale, lim_squash, lim_squash, quiet);
}
