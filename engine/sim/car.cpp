// Rigid body, suspension geometry/forces, steering, aerodynamics and wake.
#include "fun.h"

static inline f64 bilinear4(const f64 gx[4], const f64 gy[4], const f64 v[16], f64 x, f64 y) {
  int ix = 0, iy = 0;
  if (x >= gx[2]) ix = 2; else if (x >= gx[1]) ix = 1;
  if (y >= gy[2]) iy = 2; else if (y >= gy[1]) iy = 1;
  f64 tx = clamp((x - gx[ix]) / max(gx[ix + 1] - gx[ix], 1e-6), 0.0, 1.0);
  f64 ty = clamp((y - gy[iy]) / max(gy[iy + 1] - gy[iy], 1e-6), 0.0, 1.0);
  f64 a = mix(v[iy * 4 + ix], v[iy * 4 + ix + 1], tx);
  f64 b = mix(v[(iy + 1) * 4 + ix], v[(iy + 1) * 4 + ix + 1], tx);
  return mix(a, b, ty);
}

void car_mass_update(const CarSpec &s, CarState &c, bool shift_pose) {
  f64 mu_tot = 2.0 * (s.axle[0].unsprung_mass + s.axle[1].unsprung_mass);
  f64 m_dry_tot = s.mass_dry + s.mass_driver;
  f64 m_s0 = max(50.0, m_dry_tot - mu_tot);
  f64 m_fuel = clamp(c.fuel, 0.0, s.fuel_cap);
  f64 m_tot = m_dry_tot + m_fuel;
  f64 m_s = m_s0 + m_fuel;

  // Dry+driver total CG -> shift by fuel mass (with baffled FT3 fuel slosh in realistic mode)
  V3 fpos = s.fuel_pos;
  if (sim_weather.style == 0.0 && m_fuel > 0.1 && s.fuel_cap > 0.5) {
    f64 fill = clamp(m_fuel / s.fuel_cap, 0.0, 1.0);
    f64 f_slosh = 0.38 * 4.0 * fill * (1.0 - fill); // peaks at 38% convective mass at half tank, 0 at empty/full
    fpos.x += f_slosh * c.slosh_x;
    fpos.y += f_slosh * c.slosh_y;
  }
  V3 cm0 = {s.cg_x, 0.0, s.cg_z};
  V3 cm_new = (cm0 * m_dry_tot + fpos * m_fuel) * (1.0 / m_tot);
  if (shift_pose) {
    M3 m = axes(c.q);
    V3 dcm_w = out(m, cm_new - c.cm);
    c.pos += dcm_w;
    c.vel += cross(c.omega, dcm_w);
  }
  c.cm = cm_new;
  c.mass = m_tot;
  c.sprung_mass = m_s;

  // Sprung inertia with fuel parallel-axis shift
  V3 df = fpos - cm_new;
  V3 d0 = cm0 - cm_new;
  f64 ixx_s = s.inertia_sprung.x + m_fuel * (sq(df.y) + sq(df.z)) + m_s0 * (sq(d0.y) + sq(d0.z));
  f64 iyy_s = s.inertia_sprung.y + m_fuel * (sq(df.x) + sq(df.z)) + m_s0 * (sq(d0.x) + sq(d0.z));
  f64 izz_s = s.inertia_sprung.z + m_fuel * (sq(df.x) + sq(df.y)) + m_s0 * (sq(d0.x) + sq(d0.y));

  // Unsprung contributions to full-body inertia (and yaw inertia)
  f64 ixx_u = 0, iyy_u = 0, izz_u = 0;
  for (int i = 0; i < WHEELS; i++) {
    int a = i >> 1;
    f64 side = (i & 1) ? -1.0 : 1.0;
    f64 mu = s.axle[a].unsprung_mass;
    f64 rx = s.axle[a].x - cm_new.x;
    f64 ry = side * 0.5 * s.axle[a].track - cm_new.y;
    f64 rz = s.axle[a].hub_z0 - cm_new.z;
    ixx_u += mu * (sq(ry) + sq(rz));
    iyy_u += mu * (sq(rx) + sq(rz));
    izz_u += mu * (sq(rx) + sq(ry));
  }
  c.inv_inertia_sprung = {1.0 / max(ixx_s, 10.0), 1.0 / max(iyy_s, 10.0), 1.0 / max(izz_s + izz_u, 10.0)};
  c.inv_inertia_body   = {1.0 / max(ixx_s + ixx_u, 10.0), 1.0 / max(iyy_s + iyy_u, 10.0), 1.0 / max(izz_s + izz_u, 10.0)};
}

void car_place(const CarDef &def, CarState &c, f64 x, f64 y, f64 z, f64 heading, f64 speed) {
  const CarSpec &s = def.spec;
  f64 fuel_keep = c.fuel;
  c = {};
  c.active = 1;
  c.fuel = fuel_keep;
  c.q = turn({0, 0, heading});
  car_mass_update(s, c, false);

  // Align to ground if present
  SimGround g;
  int area = -1;
  f64 road_z = z;
  if (sim_ground(x, y, z, area, false, g) && g.found) {
    road_z = g.z;
    V3 n = unit(g.normal);
    V3 fwd_h = {cos(heading), sin(heading), 0};
    V3 fwd = unit(fwd_h - n * dot(fwd_h, n));
    V3 left = cross(n, fwd);
    // Build quaternion from orthonormal basis (fwd, left, n)
    f64 tr = fwd.x + left.y + n.z;
    if (tr > 0) {
      f64 r = sqrt(tr + 1.0) * 2.0;
      c.q = unit({0.25 * r, (left.z - n.y) / r, (n.x - fwd.z) / r, (fwd.y - left.x) / r});
    } else if (fwd.x > left.y && fwd.x > n.z) {
      f64 r = sqrt(1.0 + fwd.x - left.y - n.z) * 2.0;
      c.q = unit({(left.z - n.y) / r, 0.25 * r, (left.x + fwd.y) / r, (n.x + fwd.z) / r});
    } else if (left.y > n.z) {
      f64 r = sqrt(1.0 + left.y - fwd.x - n.z) * 2.0;
      c.q = unit({(n.x - fwd.z) / r, (left.x + fwd.y) / r, 0.25 * r, (n.y + left.z) / r});
    } else {
      f64 r = sqrt(1.0 + n.z - fwd.x - left.y) * 2.0;
      c.q = unit({(fwd.y - left.x) / r, (n.x + fwd.z) / r, (n.y + left.z) / r, 0.25 * r});
    }
  }
  M3 m = axes(c.q);
  V3 zero_w = {x, y, road_z};
  c.pos = zero_w + out(m, c.cm);
  c.vel = m.x * speed;
  c.prev_vel_cg = c.vel;
  c.omega = {};

  for (int i = 0; i < WHEELS; i++) {
    int a = i >> 1;
    c.travel[i] = 0;
    c.travel_speed[i] = 0;
    f64 r = max(0.05, s.axle[a].hub_z0);
    c.spin[i] = speed / r;
    c.turned[i] = 0;
    c.steer[i] = 0;
    c.camber[i] = s.axle[a].camber0;
    c.brake_temp[i] = sim_weather.air + 30.0;
    c.brake_pad[i] = sim_weather.air + 30.0;
    c.brake_fluid[i] = sim_weather.air + 25.0;
    c.brake_eff[i] = drive_brake_eff(s.brake_mat, c.brake_temp[i], c.brake_pad[i], c.brake_fluid[i]);
    sim_tyre_new(def.tyre[a], c.tyre[i], sim_weather.tyre_start);
  }

  // Choose fitting gear for rolling speed
  f64 r_drive = (s.drive_layout == DRIVE_FWD) ? s.axle[0].hub_z0 : s.axle[1].hub_z0;
  f64 w_wheel = speed / max(r_drive, 0.05);
  int best_g = 1;
  if (speed > 0.5) {
    f64 target_w = 0.72 * s.rpm_redline * (PI / 30.0);
    f64 best_err = 1e9;
    for (int g_i = 1; g_i <= s.num_gears; g_i++) {
      f64 we = w_wheel * s.gear_ratio[g_i] * s.final_drive;
      if (we <= s.rpm_redline * (PI / 30.0) && abs(we - target_w) < best_err) {
        best_err = abs(we - target_w);
        best_g = g_i;
      }
    }
  }
  c.gear = best_g;
  c.target_gear = best_g;
  c.prev_input_gear = best_g;
  f64 idle_w = s.rpm_idle * (PI / 30.0);
  f64 sync_w = w_wheel * drive_gear_ratio(s, best_g) * s.final_drive;
  c.engine_omega = max(idle_w, sync_w);
  c.clutch_engage = speed > 1.0 ? 1.0 : 0.0;
  c.diff_omega[0] = c.spin[0];
  c.diff_omega[1] = c.spin[2];
  c.wake_drag = c.wake_df_f = c.wake_df_r = 1.0;
  c.wind_w = {sim_weather.wind_x, sim_weather.wind_y, 0.0};
  c.cool_air = 1.0;
  c.air_speed = speed;
  c.air_side = 0.0;
  c.water_temp = max(sim_weather.air + 10.0, 86.0);
  c.oil_temp = max(sim_weather.air + 15.0, 94.0);
  c.eng_air_mult = c.eng_therm_mult = c.eng_fric_mult = 1.0;
  c.clutch_temp = sim_weather.air + 35.0;
  c.clutch_heat = 0.0;
  c.clutch_fade = 1.0;
  c.h_front = s.axle[0].ride_height;
  c.h_rear = s.axle[1].ride_height;
  c.line_seg = -1;
  c.line_init = 0;

  // Prime wout with one zero-step query so immediate export is populated
  SimLine ln;
  if (sim_line(x, y, road_z, c.line_seg, ln) && ln.found) {
    c.line_s = ln.s;
    c.line_side = ln.side;
    c.line_init = 1;
  }
}

static inline V3 eval_wind_gust(V3 pos, int step_count) {
  V3 w0 = {sim_weather.wind_x, sim_weather.wind_y, 0.0};
  if (sim_weather.style > 0.0) return w0;
  f64 g = clamp(sim_weather.gust, 0.0, 1.0);
  if (g <= 1e-9) return w0;
  // Spatial-temporal gust field: 4 incommensurate harmonic modes advected with mean wind (Watkins & Cooper: L ~ 30-140 m, T ~ 2-7 s)
  f64 t = step_count * STEP;
  f64 wspd = sqrt(w0.x * w0.x + w0.y * w0.y);
  f64 dx = wspd > 0.1 ? w0.x / wspd : 1.0;
  f64 dy = wspd > 0.1 ? w0.y / wspd : 0.0;
  f64 ax = pos.x - w0.x * t, ay = pos.y - w0.y * t;
  SinCos2 sc12 = sincos2(wasm_f64x2_make(0.048 * ax + 0.017 * ay - 0.92 * t, -0.071 * ax + 0.073 * ay - 1.71 * t));
  SinCos2 sc34 = sincos2(wasm_f64x2_make(0.155 * ax - 0.149 * ay - 2.97 * t,  0.051 * ax + 0.053 * ay - 1.28 * t));
  f64 s1 = wasm_f64x2_extract_lane(sc12.s, 0), c1 = wasm_f64x2_extract_lane(sc12.c, 0);
  f64 s2 = wasm_f64x2_extract_lane(sc12.s, 1);
  f64 s3 = wasm_f64x2_extract_lane(sc34.s, 0), c3 = wasm_f64x2_extract_lane(sc34.c, 0);
  f64 s4 = wasm_f64x2_extract_lane(sc34.s, 1);
  f64 smod = 0.50 * s1 + 0.32 * s2 + 0.18 * s3;
  f64 dmod = 0.55 * c1 + 0.30 * s4 + 0.15 * c3;
  f64 dw_par  = g * (0.42 * wspd + 0.8) * smod;
  f64 dw_perp = g * (0.38 * wspd + 1.0) * dmod;
  return {w0.x + dx * dw_par - dy * dw_perp, w0.y + dy * dw_par + dx * dw_perp, 0.0};
}

void car_wake(const CarDef defs[], CarState cars[], const SimInput inputs[], int step_count) {
  const bool arcade = sim_weather.style > 0.0;
  M3 mx[CARS];
  f64 spd[CARS];
  for (int i = 0; i < CARS; i++) {
    if (!cars[i].active || inputs[i].mode == 0) continue;
    mx[i] = axes(cars[i].q);
    spd[i] = length(cars[i].vel);
    cars[i].wind_w = eval_wind_gust(cars[i].pos, step_count);
  }
  f64 tb = step_count * STEP;
  for (int i = 0; i < CARS; i++) {
    if (!cars[i].active || inputs[i].mode == 0) continue;
    f64 wd = 1.0, wdf = 1.0, wdr = 1.0;
    f64 wfy = 0.0, wfz = 0.0, wmz = 0.0, wvx = 0.0, wvy = 0.0;
    const CarSpec &si = defs[i].spec;
    f64 wid_i = si.box_max.y - si.box_min.y;
    f64 len_i = si.box_max.x - si.box_min.x;
    f64 qi = 0.5 * sim_weather.density * spd[i] * spd[i];

    for (int j = 0; j < CARS; j++) {
      if (j == i || !cars[j].active || inputs[j].mode == 0) continue;
      f64 vj = spd[j];
      if (arcade) {
        if (vj < 15.0) continue;
        V3 dp = cars[i].pos - cars[j].pos;
        f64 len_j = defs[j].spec.box_max.x - defs[j].spec.box_min.x;
        f64 wid_j = defs[j].spec.box_max.y - defs[j].spec.box_min.y;
        f64 dx = -dot(dp, mx[j].x) - 0.5 * len_j;
        if (dx <= 0.5 || dx >= 60.0) continue;
        f64 dy = abs(dot(dp, mx[j].y));
        if (dy > 4.5) continue;
        f64 sy = 0.55 * wid_j + 0.035 * dx;
        f64 syd = 0.70 * wid_j + 0.045 * dx;
        f64 cda_j = defs[j].spec.aero_area * defs[j].spec.aero_cd[5];
        f64 eta = min(1.0, max(0.3, cda_j) / 0.9) * exp(-dx / 22.0);
        wd  = min(wd,  1.0 - 0.28 * eta * exp(-0.5 * sq(dy / syd)));
        wdf = min(wdf, 1.0 - 0.34 * eta * exp(-0.5 * sq(dy / sy)));
        wdr = min(wdr, 1.0 - 0.22 * eta * exp(-0.5 * sq(dy / sy)));
        continue;
      }

      if (max(spd[i], vj) < 15.0) continue;
      V3 dp = cars[i].pos - cars[j].pos;
      if (abs(dp.x) + abs(dp.y) > 105.0) continue;
      const CarSpec &sj = defs[j].spec;
      f64 len_j = sj.box_max.x - sj.box_min.x;
      f64 wid_j = sj.box_max.y - sj.box_min.y;
      f64 dx_rel = dot(dp, mx[j].x); // + ahead of j, - behind j
      f64 dx = -dx_rel - 0.5 * len_j;
      if (dx >= 90.0 || dx <= -(len_j + 6.0)) continue;
      f64 dy_s = dot(dp, mx[j].y); // + to left of j
      f64 dy = abs(dy_s);
      if (dy > 5.5) continue;

      f64 sgn_y = dot(mx[j].y, mx[i].y); // maps j-left onto i-left

      // A. Trailing wake (Newbon, Sims-Williams & Dominy 2017): up to 90 m reach, front DF hit harder, lateral shear & 4-6 Hz buffeting
      if (dx > 0.4 && vj >= 15.0) {
        f64 sy = 0.55 * wid_j + 0.036 * dx;
        f64 syd = 0.72 * wid_j + 0.048 * dx;
        f64 cda_j = sj.aero_area * sj.aero_cd[5];
        f64 eta = min(1.25, max(0.3, cda_j) / 0.85) * exp(-dx / 28.0);
        f64 gd = exp(-0.5 * sq(dy / syd));
        f64 gf = exp(-0.5 * sq(dy / sy));
        wd  = min(wd,  1.0 - 0.28 * eta * gd);
        wdf = min(wdf, 1.0 - 0.36 * eta * gf);
        wdr = min(wdr, 1.0 - 0.22 * eta * gf);
        wvx = max(wvx, vj * 0.22 * eta * gd);

        if (eta * gf > 0.02 && qi > 50.0) {
          f64 qa = qi * si.aero_area;
          f64 uy = dy_s / sy;
          // Edge shear pulls mildly toward wake core; 3.8 + 6.3 Hz vortex buffeting shakes nose & heave
          f64 cy_shear = -0.065 * eta * uy * gf;
          SinCos2 sc = sincos2(wasm_f64x2_make(24.0 * tb + 0.18 * dx + i * 1.7 + j * 2.9, 39.5 * tb - 0.11 * dx + i * 3.1));
          f64 buf_y = (0.65 * wasm_f64x2_extract_lane(sc.s, 0) + 0.35 * wasm_f64x2_extract_lane(sc.s, 1)) * 0.032 * eta * gf;
          f64 buf_z = (0.60 * wasm_f64x2_extract_lane(sc.c, 0) + 0.40 * wasm_f64x2_extract_lane(sc.c, 1)) * 0.045 * eta * gf;
          f64 fy_j = qa * (cy_shear + buf_y);
          wfy += sgn_y * fy_j;
          wmz += sgn_y * qa * len_i * (0.18 * buf_y + 0.06 * cy_shear);
          wfz += qa * buf_z;
          wvy += sgn_y * vj * (0.05 * eta * uy * gf - 0.03 * buf_y);
        }
      }

      // B. Side-by-side passing wave (Noger et al. 2005): outward bow wave at nose/tail, inward Venturi suction alongside
      if (abs(dx_rel) < 1.6 * len_j && dy > 0.45 * wid_j && dy < 4.5 && max(spd[i], vj) > 25.0) {
        f64 sx = dx_rel / max(0.5 * len_j, 1.5);
        f64 ex = exp(-0.80 * sx * sx);
        f64 f_dip = (2.4 * sx * sx - 1.0) * ex;
        f64 gap = max(0.35, dy - 0.5 * (wid_j + wid_i));
        f64 prox = 1.0 / sq(1.0 + gap / 0.95);
        f64 size_j = clamp((sj.aero_area * len_j) / 9.0, 0.35, 1.8);
        f64 vp = max(spd[i], vj);
        f64 qp = 0.5 * sim_weather.density * vp * vp * si.aero_area;
        f64 out_sgn = dy_s >= 0.0 ? 1.0 : -1.0;
        f64 fy_pass = out_sgn * 0.19 * f_dip * prox * size_j * qp;
        f64 mz_pass = -out_sgn * 0.045 * sx * ex * prox * size_j * qp * len_i;
        wfy += sgn_y * fy_pass;
        wmz += sgn_y * mz_pass;
        wvy -= sgn_y * out_sgn * 0.10 * f_dip * prox * size_j * vp;
      }
    }

    cars[i].wake_drag = wd;
    cars[i].wake_df_f = wdf;
    cars[i].wake_df_r = wdr;
    cars[i].wake_fy = wfy;
    cars[i].wake_fz = wfz;
    cars[i].wake_mz = wmz;
    cars[i].wake_vx_def = wvx;
    cars[i].wake_vy_def = wvy;
    cars[i].draught = clamp((1.0 - wd) / 0.28, 0.0, 1.0);
    cars[i].cool_air = arcade ? 1.0 : clamp(1.0 - 0.35 * cars[i].draught, 0.55, 1.0);
    if (sim_weather.film > 0) for (auto &t : cars[i].tyre) t.wake = 0.18 * cars[i].draught;
  }
}

static inline void damper_eval(const AxleSpec &a, f64 vs, f64 &f_shaft, f64 &c_tangent) {
  if (vs >= 0) {
    if (vs <= a.damp_kb) { f_shaft = a.damp_sb * vs; c_tangent = a.damp_sb; }
    else { f_shaft = a.damp_sb * a.damp_kb + a.damp_fb * (vs - a.damp_kb); c_tangent = a.damp_fb; }
  } else {
    if (vs >= -a.damp_kr) { f_shaft = a.damp_sr * vs; c_tangent = a.damp_sr; }
    else { f_shaft = -a.damp_sr * a.damp_kr + a.damp_fr * (vs + a.damp_kr); c_tangent = a.damp_fr; }
  }
}

void car_step_forces(const CarDef &def, CarState &c, const SimInput &inp, f64 h) {
  const CarSpec &s = def.spec;
  M3 m = axes(c.q);
  V3 g_w = {0, 0, -GRAVITY};
  V3 g_b = in(m, g_w);
  V3 om_b = in(m, c.omega);

  // 1. Steering kinematics: Ackermann from compliant road-wheel angle c.steer_avg
  f64 L = s.axle[0].x - s.axle[1].x;
  f64 tf = s.axle[0].track;
  f64 steer_fl, steer_fr;
  if (sim_weather.style == 0.0 && abs(c.steer_avg) < 0.20) {
    // Exact 7th-order Ackermann expansion for |steer| < 0.20 rad (err < 1e-10 rad; avoids 576 tan/atan2 calls/step)
    f64 sa = c.steer_avg, s2 = sa * sa;
    f64 td = sa * (1.0 + s2 * ((1.0 / 3.0) + s2 * ((2.0 / 15.0) + s2 * (17.0 / 315.0))));
    f64 r = (0.5 * tf / L) * td;
    auto fast_atan = [](f64 u) {
      f64 u2 = u * u;
      return u * (1.0 - u2 * ((1.0 / 3.0) - u2 * ((1.0 / 5.0) - u2 * ((1.0 / 7.0) - u2 * (1.0 / 9.0)))));
    };
    f64 dl_ack = fast_atan(td / (1.0 - r));
    f64 dr_ack = fast_atan(td / (1.0 + r));
    steer_fl = sa + s.ackermann * (dl_ack - sa);
    steer_fr = sa + s.ackermann * (dr_ack - sa);
  } else {
    f64 td = tan(clamp(c.steer_avg, -1.2, 1.2));
    f64 dl_ack = atan2(L * td, L - 0.5 * tf * td);
    f64 dr_ack = atan2(L * td, L + 0.5 * tf * td);
    steer_fl = c.steer_avg + s.ackermann * (dl_ack - c.steer_avg);
    steer_fr = c.steer_avg + s.ackermann * (dr_ack - c.steer_avg);
  }

  V3 hub_local[WHEELS];
  V3 wheel_axis_local[WHEELS];
  f64 sin_steer[WHEELS];
  f64 mr_w[WHEELS], h_rc[WHEELS];
  f64 h_ground_rel[WHEELS];
  SimWheelIn win_all[WHEELS];

  // 2. Wheel poses -> sim_tyre_pair()
  for (int i = 0; i < WHEELS; i++) {
    int a = i >> 1;
    const AxleSpec &ax = s.axle[a];
    f64 side = (i & 1) ? -1.0 : 1.0;
    f64 z = c.travel[i];
    f64 dz = c.travel_speed[i];

    f64 gam = ax.camber0 + ax.camber1 * z + ax.camber2 * z * z;
    f64 toe = ax.toe0 + ax.toe1 * z;
    if (sim_weather.style == 0.0) {
      gam += c.comp_dgam[i];
      toe += c.comp_dtoe[i];
    }
    f64 st_cmd = (i == 0) ? steer_fl : (i == 1) ? steer_fr : 0.0;
    f64 delta = st_cmd - side * toe;
    c.steer[i] = delta;
    c.camber[i] = gam;
    mr_w[i] = max(0.2, ax.mr0 + ax.mr1 * z);
    h_rc[i] = ax.rc_h0 + ax.rc_gain * z;

    hub_local[i] = {
      ax.x + ax.recession1 * z,
      side * (0.5 * ax.track + ax.scrub1 * z),
      ax.hub_z0 + z
    };
    V3 r_hub_b = hub_local[i] - c.cm;
    V3 r_hub_w = out(m, r_hub_b);
    V3 v_susp_b = {ax.recession1 * dz, side * ax.scrub1 * dz, dz};

    f64 sd_s, sd_c, sg_s, sg_c;
    if (sim_weather.style == 0.0 && abs(delta) < 0.25 && abs(gam) < 0.25) {
      f64 d2 = delta * delta, g1 = -side * gam, g2 = g1 * g1;
      sd_s = delta * (1.0 - d2 * ((1.0 / 6.0) - d2 * (1.0 / 120.0)));
      sd_c = 1.0 - d2 * (0.5 - d2 * ((1.0 / 24.0) - d2 * (1.0 / 720.0)));
      sg_s = g1 * (1.0 - g2 * ((1.0 / 6.0) - g2 * (1.0 / 120.0)));
      sg_c = 1.0 - g2 * (0.5 - g2 * ((1.0 / 24.0) - g2 * (1.0 / 720.0)));
    } else {
      const SinCos2 sdg = sincos2(wasm_f64x2_make(delta, -side * gam));
      sd_s = wasm_f64x2_extract_lane(sdg.s, 0); sd_c = wasm_f64x2_extract_lane(sdg.c, 0);
      sg_s = wasm_f64x2_extract_lane(sdg.s, 1); sg_c = wasm_f64x2_extract_lane(sdg.c, 1);
    }
    sin_steer[i] = sd_s;
    // Negative camber leans top inward: rotation about wheel heading by -side*gam tilts +Y axis by +sin(-side*gam) in Z
    V3 left_local = {-sd_s * sg_c, sd_c * sg_c, sg_s};
    wheel_axis_local[i] = left_local;

    win_all[i].hub = c.pos + r_hub_w;
    win_all[i].vel = c.vel + cross(c.omega, r_hub_w) + out(m, v_susp_b);
    win_all[i].axis = (sim_weather.style > 0.0) ? unit(out(m, left_local)) : out(m, left_local);
    win_all[i].spin = c.spin[i];
    win_all[i].turned = c.turned[i];
    win_all[i].yaw_rate = om_b.z + (a == 0 ? c.steer_vel : 0.0);
  }
  sim_tyre_pair(def.tyre[0], c.tyre[0], c.tyre[1], win_all[0], win_all[1], h, c.wout[0], c.wout[1]);
  sim_tyre_pair(def.tyre[1], c.tyre[2], c.tyre[3], win_all[2], win_all[3], h, c.wout[2], c.wout[3]);
  for (int i = 0; i < WHEELS; i++) {
    // Ground height under wheel relative to car's zero (for aero ride heights)
    if (c.wout[i].touching) {
      V3 at_b = in(m, c.wout[i].at - c.pos) + c.cm;
      h_ground_rel[i] = -at_b.z; // car's zero is at design road height -> positive clearance = ax.ride_height + (-at_b.z)
    } else {
      h_ground_rel[i] = 0.25;
    }
  }

  // 3. Record internal rotor angular momentum (wheels + engine crank/flywheel) before driveline step
  V3 H_rot0 = {s.engine_spin_dir * s.engine_inertia * c.engine_omega, 0.0, 0.0};
  for (int i = 0; i < WHEELS; i++) H_rot0 += wheel_axis_local[i] * (s.axle[i >> 1].wheel_inertia * c.spin[i]);

  // Implicit driveline + brakes + wheel spin solve using wout[i].torque & torque_slope
  drive_step(s, c, inp, h);

  V3 H_rot1 = {s.engine_spin_dir * s.engine_inertia * c.engine_omega, 0.0, 0.0};
  for (int i = 0; i < WHEELS; i++) H_rot1 += wheel_axis_local[i] * (s.axle[i >> 1].wheel_inertia * c.spin[i]);
  V3 dH_rot = (H_rot1 - H_rot0) * (1.0 / h);
  V3 H_rot_mid = (H_rot0 + H_rot1) * 0.5;

  // 4. Suspension elastic + ARB + body torsional compliance (Milliken Ch. 18 / Sampo 2011) + geometric link forces + locally implicit damper
  f64 z_tw[WHEELS] = {};
  if (sim_weather.style == 0.0 && s.chassis_kt > 0.0) {
    f64 tf = s.axle[0].track, tr = s.axle[1].track;
    f64 k_phi_f = sq(tf) * (0.5 * s.axle[0].spring_k * sq(mr_w[0]) + s.axle[0].arb_k);
    f64 k_phi_r = sq(tr) * (0.5 * s.axle[1].spring_k * sq(mr_w[2]) + s.axle[1].arb_k);
    f64 m_tw0 = 0.5 * (k_phi_f * ((c.travel[0] - c.travel[1]) / max(tf, 0.2))
                     - k_phi_r * ((c.travel[2] - c.travel[3]) / max(tr, 0.2)));
    c.chassis_twist = clamp(m_tw0 / (s.chassis_kt + 0.25 * (k_phi_f + k_phi_r)), -0.05, 0.05);
    f64 tw_f = 0.25 * tf * c.chassis_twist;
    f64 tw_r = 0.25 * tr * c.chassis_twist;
    z_tw[0] = -tw_f; z_tw[1] = +tw_f;
    z_tw[2] = +tw_r; z_tw[3] = -tw_r;
  }
  f64 f_arb[WHEELS];
  f_arb[0] =  s.axle[0].arb_k * ((c.travel[0] + z_tw[0]) - (c.travel[1] + z_tw[1]));
  f_arb[1] = -f_arb[0];
  f_arb[2] =  s.axle[1].arb_k * ((c.travel[2] + z_tw[2]) - (c.travel[3] + z_tw[3]));
  f_arb[3] = -f_arb[2];

  V3 fb_tyre[WHEELS];
  f64 f_susp_up[WHEELS];
  f64 f_elastic[WHEELS];
  f64 f_jack[WHEELS];
  f64 f_anti[WHEELS];
  f64 c_eff[WHEELS];
  f64 f_dmp_now[WHEELS];

  for (int i = 0; i < WHEELS; i++) {
    int a = i >> 1;
    const AxleSpec &ax = s.axle[a];
    f64 side = (i & 1) ? -1.0 : 1.0;
    f64 z = c.travel[i] + z_tw[i];
    f64 dz = c.travel_speed[i];
    f64 mr = mr_w[i];

    // Spring force at wheel (static preload supports design sprung load at z = 0)
    f64 sd = ax.mr0 * z + 0.5 * ax.mr1 * z * z;
    f64 f_spr = s.static_load[a] + mr * (ax.spring_k * sd + ax.spring_k2 * sd * abs(sd));

    // Progressive bump stop & droop stop
    f64 d_bs = max(0.0, z - ax.bs_start);
    f64 f_bs = ax.bs_k1 * d_bs + ax.bs_k3 * d_bs * d_bs * d_bs;
    f64 c_stop = (d_bs > 0.0) ? ax.bs_c : 0.0;

    f64 d_ds = max(0.0, ax.travel_droop - z);
    f64 f_ds = -ax.ds_k * d_ds;
    if (d_ds > 0.0) c_stop += ax.ds_c;

    f_elastic[i] = f_spr + f_bs + f_ds + f_arb[i];

    // 4-slope damper at wheel
    f64 f_sh = 0, c_sh = 0;
    damper_eval(ax, mr * dz, f_sh, c_sh);
    f_dmp_now[i] = mr * f_sh + c_stop * dz;
    c_eff[i] = mr * mr * c_sh + c_stop;

    // Tyre force in car frame
    fb_tyre[i] = in(m, c.wout[i].force);
    // Geometric roll-center jacking & anti-dive/anti-squat/anti-lift
    f_jack[i] = -side * fb_tyre[i].y * (h_rc[i] / max(0.5 * ax.track, 0.2));
    if (a == 0) {
      f_anti[i] = (fb_tyre[i].x < 0.0) ? (-fb_tyre[i].x * ax.anti_dive) : 0.0;
    } else {
      f_anti[i] = (fb_tyre[i].x >= 0.0) ? (fb_tyre[i].x * ax.anti_squat) : (fb_tyre[i].x * ax.anti_dive);
    }

    // Locally implicit unsprung vertical velocity update (unconditionally stable for any damper stiffness)
    f64 mu = ax.unsprung_mass;
    f64 num = dz + (h / mu) * (fb_tyre[i].z - f_elastic[i] - f_jack[i] - f_anti[i] + mu * g_b.z + c_eff[i] * dz - f_dmp_now[i]);
    f64 den = 1.0 + (h * c_eff[i]) / mu;
    f64 dz_new = num / den;
    // Consistent implicit damper force applied equally and oppositely to chassis
    f64 f_dmp_imp = f_dmp_now[i] + c_eff[i] * (dz_new - dz);
    c.travel_speed[i] = dz_new;
    f_susp_up[i] = f_elastic[i] + f_dmp_imp + f_jack[i] + f_anti[i];
  }

  // 5. Steering compliance (implicit 1-DOF oscillator) + kingpin feedback torque
  f64 m_kp_tot = 0;
  const f64 scrub_sin_kpi = s.scrub_radius * s.sin_kpi;
  for (int i = 0; i < 2; i++) {
    f64 side = (i == 0) ? 1.0 : -1.0;
    const SimWheelOut &wo = c.wout[i];
    if (!wo.touching) continue;
    f64 r_eff = wo.radius > 0.05 ? wo.radius : s.axle[0].tyre_radius;
    f64 tm = r_eff * s.tan_caster - s.trail_offset;
    f64 mkp = wo.mz - wo.fy * tm + side * wo.fx * s.scrub_radius
            - wo.load * s.scrub_radius * s.sin_kpi * sin_steer[i];
    m_kp_tot += mkp;
  }
  (void)scrub_sin_kpi;
  f64 target_avg = clamp(inp.steer, -1.0, 1.0) * s.steer_max_wheel;
  c.steer_wheel = target_avg * s.steer_ratio;
  // Backward-Euler on I*d2d + c*dd + k*d = k*target + m_kp
  f64 I_st = max(s.steer_inertia, 0.02);
  f64 denom_st = I_st + h * s.steer_c + h * h * s.steer_k;
  f64 rhs_st = I_st * c.steer_vel + h * (s.steer_k * (target_avg - c.steer_avg) + m_kp_tot);
  c.steer_vel = rhs_st / denom_st;
  c.steer_avg = clamp(c.steer_avg + c.steer_vel * h, -s.steer_max_wheel * 1.05, s.steer_max_wheel * 1.05);
  c.steer_torque = m_kp_tot / max(s.steer_ratio * 0.92, 1.0);

  // 6. Aerodynamics: 4x4 ride-height map + yaw/roll + wake
  f64 hf = clamp(s.axle[0].ride_height + 0.5 * (h_ground_rel[0] + h_ground_rel[1]), 0.0, 0.30);
  f64 hr = clamp(s.axle[1].ride_height + 0.5 * (h_ground_rel[2] + h_ground_rel[3]), 0.0, 0.30);
  c.h_front = hf;
  c.h_rear = hr;

  V3 v_air_w = c.vel - c.wind_w;
  V3 v_air_b = in(m, v_air_w);
  f64 V2 = dot(v_air_b, v_air_b);
  f64 V = sqrt(V2);
  f64 q_dyn = 0.5 * sim_weather.density * V2;

  V3 f_aero_b = {}, m_aero_b = {};
  c.df_front = c.df_rear = c.drag_force = 0.0;
  c.air_speed = max(0.0, v_air_b.x - c.wake_vx_def);
  c.air_side = v_air_b.y + c.wake_vy_def;
  if (V > 0.2) {
    f64 sin_b2, sin_2b;
    if (sim_weather.style > 0.0) {
      f64 beta = atan2(-v_air_b.y, max(abs(v_air_b.x), 0.5));
      const SinCos2 scb = sincos2(wasm_f64x2_make(beta, 2.0 * beta));
      sin_b2 = sq(wasm_f64x2_extract_lane(scb.s, 0));
      sin_2b = wasm_f64x2_extract_lane(scb.s, 1);
    } else {
      // Exact algebraic identities for beta = atan2(ay, ax): sin^2(beta) = ay^2/(ax^2+ay^2), sin(2*beta) = 2*ax*ay/(ax^2+ay^2)
      f64 ax_a = max(abs(v_air_b.x), 0.5), ay_a = -v_air_b.y;
      f64 inv_r2 = 1.0 / (ax_a * ax_a + ay_a * ay_a);
      sin_b2 = (ay_a * ay_a) * inv_r2;
      sin_2b = (2.0 * ax_a * ay_a) * inv_r2;
    }
    f64 sin_phi2 = sq(clamp(m.y.z, -1.0, 1.0));
    f64 df_att = max(0.2, 1.0 - s.aero_yaw_df_loss * sin_b2 - s.aero_roll_df_loss * sin_phi2);

    int ix = 0, iy = 0;
    if (hf >= s.aero_hf[2]) ix = 2; else if (hf >= s.aero_hf[1]) ix = 1;
    if (hr >= s.aero_hr[2]) iy = 2; else if (hr >= s.aero_hr[1]) iy = 1;
    const f64 tx = clamp((hf - s.aero_hf[ix]) / max(s.aero_hf[ix + 1] - s.aero_hf[ix], 1e-6), 0.0, 1.0);
    const f64 ty = clamp((hr - s.aero_hr[iy]) / max(s.aero_hr[iy + 1] - s.aero_hr[iy], 1e-6), 0.0, 1.0);
    const int i00 = iy * 4 + ix, i10 = (iy + 1) * 4 + ix;
    auto bl4 = [&](const f64 v[16]) { return mix(mix(v[i00], v[i00 + 1], tx), mix(v[i10], v[i10 + 1], tx), ty); };

    f64 clf = bl4(s.aero_clf) * df_att * c.wake_df_f;
    f64 clr = bl4(s.aero_clr) * df_att * c.wake_df_r;
    if (sim_weather.style == 0.0 && s.aero_stall_depth > 0.0) {
      // Ground-effect underbody separation lag (Katz 2006): asymmetric stall/reattachment yields mild 4-6 Hz porpoising when bottoming at high speed
      f64 h_eff = 0.55 * hf + 0.45 * hr;
      f64 tgt = smooth(s.aero_stall_h + 0.012, s.aero_stall_h - 0.002, h_eff) * smooth(40.0, 65.0, V);
      f64 rate = (tgt > c.floor_stall) ? (1.0 / 0.028) : (1.0 / 0.055);
      c.floor_stall = clamp(c.floor_stall + (tgt - c.floor_stall) * min(1.0, h * rate), 0.0, 1.0);
      if (c.floor_stall > 1e-6) {
        clf *= (1.0 - s.aero_stall_depth * 1.15 * c.floor_stall);
        clr *= (1.0 - s.aero_stall_depth * 0.85 * c.floor_stall);
      }
    }
    f64 cd  = (bl4(s.aero_cd) + s.aero_yaw_drag_gain * sin_b2) * c.wake_drag;
    // In realistic mode (style == 0), positive aero_cy_beta pushes leeward (wind from left -> beta < 0 -> Fy < 0 right)
    f64 cy  = (sim_weather.style > 0.0 ? s.aero_cy_beta : abs(s.aero_cy_beta)) * sin_2b;
    f64 cn  = s.aero_cn_beta * sin_2b;

    f64 qa = q_dyn * s.aero_area;
    f64 fd = qa * cd;
    f64 dff = qa * clf;
    f64 dfr = qa * clr;
    c.drag_force = fd;
    c.df_front = dff;
    c.df_rear = dfr;

    V3 drag_dir = v_air_b * (-1.0 / V);
    f64 fy_aero = qa * cy + c.wake_fy;
    f_aero_b = drag_dir * fd + V3{0.0, fy_aero, -(dff + dfr) + c.wake_fz};
    // Pitch/roll/yaw moments from front/rear downforce, drag height, side-CP roll arm, and aero yaw + wake/passing
    f64 xf_cg = s.axle[0].x - c.cm.x;
    f64 xr_cg = s.axle[1].x - c.cm.x;
    m_aero_b.y += xf_cg * dff + xr_cg * dfr; // front DF pushes nose down (+My), rear DF pushes tail down (-My)
    m_aero_b += cross({0.0, 0.0, s.aero_drag_z - c.cm.z}, drag_dir * fd);
    if (sim_weather.style == 0.0) m_aero_b.x -= fy_aero * (s.aero_side_z - c.cm.z);
    m_aero_b.z += qa * L * cn + c.wake_mz;
  }

  // 7. Sum forces and moments on chassis (body frame)
  V3 F_b = f_aero_b;
  V3 M_b = m_aero_b;
  for (int i = 0; i < WHEELS; i++) {
    int a = i >> 1;
    const AxleSpec &ax = s.axle[a];
    f64 side = (i & 1) ? -1.0 : 1.0;

    // Horizontal tyre forces act at contact patch; vertical suspension force acts at mount
    F_b.x += fb_tyre[i].x;
    F_b.y += fb_tyre[i].y;
    F_b.z += f_susp_up[i];

    V3 r_mount_b = {ax.x - c.cm.x, side * 0.5 * ax.track - c.cm.y, 0.0};
    M_b += cross(r_mount_b, {0.0, 0.0, f_susp_up[i]});

    if (c.wout[i].touching) {
      V3 r_cp_b = in(m, c.wout[i].at - c.pos);
      M_b += cross(r_cp_b, {fb_tyre[i].x, fb_tyre[i].y, 0.0});
      M_b += in(m, c.wout[i].moment);
      // Include rolling-resistance couple about wheel axle (omitted from wout.moment per sim.h)
      f64 r_l = c.wout[i].radius > 0.05 ? c.wout[i].radius : ax.tyre_radius;
      f64 my_rr = c.wout[i].torque + r_l * c.wout[i].fx;
      M_b += wheel_axis_local[i] * my_rr;
    }
  }

  // Exact angular momentum reaction of spinning wheels + engine flywheel: M_body = M_ext - dH_rot/dt - omega x H_rot
  M_b -= dH_rot;

  if (sim_fun()) fun_forces(def, c, inp, {m, fb_tyre, F_b, M_b, h});

  // 8. Chassis acceleration in body frame: total mass in XY, sprung mass in Z; sprung Ixx/Iyy + total Izz
  V3 a_b;
  a_b.x = g_b.x + F_b.x / c.mass;
  a_b.y = g_b.y + F_b.y / c.mass;
  a_b.z = g_b.z + F_b.z / c.sprung_mass;

  // Midpoint gyroscopic update including spinning rotors (wheels + crank/flywheel)
  V3 I_s = {1.0 / c.inv_inertia_sprung.x, 1.0 / c.inv_inertia_sprung.y, 1.0 / c.inv_inertia_sprung.z};
  V3 alpha1 = each(M_b - cross(om_b, each(I_s, om_b) + H_rot_mid), c.inv_inertia_sprung);
  V3 om_mid = om_b + alpha1 * (0.5 * h);
  V3 alpha_b = each(M_b - cross(om_mid, each(I_s, om_mid) + H_rot_mid), c.inv_inertia_sprung);

  // Two-way inertial coupling: subtract mount vertical acceleration from unsprung travel_speed
  for (int i = 0; i < WHEELS; i++) {
    int a = i >> 1;
    f64 side = (i & 1) ? -1.0 : 1.0;
    f64 rx = s.axle[a].x - c.cm.x;
    f64 ry = side * 0.5 * s.axle[a].track - c.cm.y;
    f64 a_mount_z = a_b.z + alpha_b.x * ry - alpha_b.y * rx;
    // Already integrated with gravity; add only inertial mount coupling (-a_mount_z + g_b.z is proper z accel)
    // Wait: exact Lagrange eq is m_u*(a_mount_z + ddz) = Fz - F_susp + m_u*g_b.z -> ddz = (Fz-F_susp)/m_u + g_b.z - a_mount_z
    f64 mu = s.axle[a].unsprung_mass;
    f64 den = 1.0 + (h * c_eff[i]) / mu;
    c.travel_speed[i] -= (h * a_mount_z) / den;
  }

  c.vel += out(m, a_b) * h;
  c.omega = out(m, om_b + alpha_b * h);
}

void car_step_pos(const CarDef &def, CarState &c, f64 h) {
  const CarSpec &s = def.spec;
  c.pos += c.vel * h;
  const V3 a = c.omega * h;
  if (sim_weather.style == 0.0) {
    const f64 t2 = dot(a, a);
    if (t2 < 2.5e-3) {
      // Small-angle exact 6th-order quaternion exp (|a| < 0.05 rad, err < 1e-14; avoids sqrt + sincos + div)
      const f64 ht2 = 0.25 * t2;
      const f64 cs = 1.0 - ht2 * (0.5 - ht2 * (1.0 / 24.0));
      const f64 sc = 0.5 * (1.0 - ht2 * ((1.0 / 6.0) - ht2 * (1.0 / 120.0)));
      c.q = unit(Q{cs, a.x * sc, a.y * sc, a.z * sc} * c.q);
    } else {
      c.q = unit(turn(a) * c.q);
    }
  } else {
    c.q = unit(turn(a) * c.q);
  }
  for (int i = 0; i < WHEELS; i++) {
    int a = i >> 1;
    f64 lo = s.axle[a].travel_droop - 0.015;
    f64 hi = s.axle[a].travel_bump + 0.015;
    c.travel[i] += c.travel_speed[i] * h;
    if (c.travel[i] < lo) { c.travel[i] = lo; if (c.travel_speed[i] < 0) c.travel_speed[i] = 0; }
    if (c.travel[i] > hi) { c.travel[i] = hi; if (c.travel_speed[i] > 0) c.travel_speed[i] = 0; }
    c.turned[i] += c.spin[i] * h;
  }
}

void car_slow(const CarSpec &s, CarState &c, f64 dt) {
  if (sim_weather.style > 0.0) return;
  M3 m = axes(c.q);
  f64 alpha = dt / (0.025 + 0.5 * dt);
  for (int i = 0; i < WHEELS; i++) {
    int a = i >> 1;
    const AxleSpec &ax = s.axle[a];
    f64 side = (i & 1) ? -1.0 : 1.0;
    V3 fb = in(m, c.wout[i].force);
    c.comp_fx[i] += (fb.x - c.comp_fx[i]) * alpha;
    c.comp_fy[i] += (fb.y - c.comp_fy[i]) * alpha;
    c.comp_dgam[i] = clamp(-side * ax.comp_camber_fy * c.comp_fy[i], -0.035, 0.035);
    c.comp_dtoe[i] = clamp(-side * ax.comp_toe_fy * c.comp_fy[i] + ax.comp_toe_fx * (-c.comp_fx[i]), -0.015, 0.015);
  }

  // Baffled FIA FT3 fuel-cell slosh (Abramson / Dodge damped oscillator: wn=8 rad/s, zeta=0.40)
  f64 fill = (s.fuel_cap > 0.5) ? clamp(c.fuel / s.fuel_cap, 0.0, 1.0) : 0.0;
  f64 lim_x = 0.24 * (1.0 - fill), lim_y = 0.32 * (1.0 - fill);
  if (fill > 0.01 && fill < 0.99) {
    V3 g_b = in(m, {0.0, 0.0, -GRAVITY});
    f64 fx_drv = clamp(g_b.x - c.accel_cg.x, -30.0, 30.0);
    f64 fy_drv = clamp(g_b.y - c.accel_cg.y, -30.0, 30.0);
    constexpr f64 wn2 = 64.0, c2 = 6.4;
    f64 den = 1.0 + dt * c2 + dt * dt * wn2;
    c.slosh_vx = (c.slosh_vx + dt * (fx_drv - wn2 * c.slosh_x)) / den;
    c.slosh_vy = (c.slosh_vy + dt * (fy_drv - wn2 * c.slosh_y)) / den;
    c.slosh_x += dt * c.slosh_vx;
    c.slosh_y += dt * c.slosh_vy;
    if (c.slosh_x > lim_x) { c.slosh_x = lim_x; if (c.slosh_vx > 0) c.slosh_vx = 0; }
    else if (c.slosh_x < -lim_x) { c.slosh_x = -lim_x; if (c.slosh_vx < 0) c.slosh_vx = 0; }
    if (c.slosh_y > lim_y) { c.slosh_y = lim_y; if (c.slosh_vy > 0) c.slosh_vy = 0; }
    else if (c.slosh_y < -lim_y) { c.slosh_y = -lim_y; if (c.slosh_vy < 0) c.slosh_vy = 0; }
  } else {
    c.slosh_x = c.slosh_y = c.slosh_vx = c.slosh_vy = 0.0;
  }
}

void car_to_body(const CarSpec &s, const CarState &c, const SimInput &in, SimBody &b) {
  b.pos = c.pos;
  b.q = c.q;
  b.vel = c.vel;
  b.omega = c.omega;
  b.inv_mass = 1.0 / max(c.mass, 10.0);
  b.inv_inertia = c.inv_inertia_body;
  b.box_min = s.box_min - c.cm;
  b.box_max = s.box_max - c.cm;

  // 6 floor/underbody skid points (front splitter, mid plank, rear diffuser; left & right) from CG in own axes
  f64 x0 = s.box_min.x + 0.20, x2 = s.box_max.x - 0.20, x1 = 0.5 * (x0 + x2);
  f64 yw = 0.42 * (s.box_max.y - s.box_min.y);
  f64 zf_f, zf_m, zf_r;
  if (sim_weather.style > 0.0) {
    zf_f = zf_m = zf_r = max(0.02, 0.5 * (s.axle[0].ride_height + s.axle[1].ride_height) * 0.6);
  } else {
    zf_f = max(0.015, s.axle[0].ride_height * 0.85);
    zf_r = max(0.018, s.axle[1].ride_height * 0.90);
    zf_m = 0.5 * (zf_f + zf_r);
  }
  b.skid[0] = V3{x2,  yw, zf_f} - c.cm;
  b.skid[1] = V3{x2, -yw, zf_f} - c.cm;
  b.skid[2] = V3{x1,  yw, zf_m} - c.cm;
  b.skid[3] = V3{x1, -yw, zf_m} - c.cm;
  b.skid[4] = V3{x0,  yw, zf_r} - c.cm;
  b.skid[5] = V3{x0, -yw, zf_r} - c.cm;
  b.skids = 6;
  b.mode = (int)in.mode;
  b.hit = 0;
  b.scrape = 0;
}

void car_from_body(const CarSpec &s, CarState &c, const SimInput &in, const SimBody &b) {
  c.hit = max(c.hit, b.hit);
  c.scrape = max(c.scrape, b.scrape);
  if ((int)in.mode == 1 || (int)in.mode == 3) {
    // A knock changes the chassis velocity/pose, not the wheels' world vertical motion:
    // subtract each mount's vertical jump so suspension absorbs the impact rather than dragging wheels for free.
    V3 dv_w = b.vel - c.vel;
    V3 dom_w = b.omega - c.omega;
    V3 dp_w = b.pos - c.pos;
    if (dot(dv_w, dv_w) + dot(dom_w, dom_w) + dot(dp_w, dp_w) > 0.0) {
      M3 m = axes(c.q);
      for (int i = 0; i < WHEELS; i++) {
        int a = i >> 1;
        f64 side = (i & 1) ? -1.0 : 1.0;
        V3 rm_w = out(m, {s.axle[a].x - c.cm.x, side * 0.5 * s.axle[a].track - c.cm.y, 0.0});
        f64 dv_mz = dot(dv_w + cross(dom_w, rm_w), m.z);
        f64 dp_mz = dot(dp_w, m.z);
        c.travel_speed[i] -= dv_mz;
        f64 lo = s.axle[a].travel_droop - 0.015, hi = s.axle[a].travel_bump + 0.015;
        c.travel[i] = clamp(c.travel[i] - dp_mz, lo, hi);
      }
    }
    c.pos = b.pos;
    c.q = unit(b.q);
    c.vel = b.vel;
    c.omega = b.omega;
  }
}

void car_export(const CarDef &def, CarState &c, const SimInput &inp, SimCarState &st) {
  (void)inp;
  const CarSpec &s = def.spec;
  M3 m = axes(c.q);
  V3 cm_w = out(m, c.cm);
  st.pos = c.pos - cm_w;
  st.q = c.q;
  st.vel = c.vel - cross(c.omega, cm_w);
  st.omega = c.omega;
  st.speed_own = in(m, st.vel);
  st.omega_own = in(m, c.omega);
  st.accel = c.accel_cg;
  st.mass_centre = c.cm;
  st.mass = c.mass;
  st.speed = length(st.vel);

  st.rpm = c.engine_omega * (30.0 / PI);
  st.rpm_max = s.rpm_cutoff;
  st.gear = c.gear;
  st.gears = s.num_gears;
  st.clutch = c.clutch_engage;
  st.throttle = c.throttle_eff;
  st.torque = c.engine_torque;
  st.boost = c.boost;
  st.fuel = c.fuel;
  st.fuel_max = s.fuel_cap;
  st.limiter = c.limiter_cut;
  st.shifting = (c.shift_phase == 1) ? (f64)c.shift_dir : 0.0;
  st.abs = c.abs_act;
  st.tc = c.tc_act;
  st.stalled = c.stalled;

  st.steer_wheel = c.steer_wheel;
  st.steer_torque = c.steer_torque;
  st.downforce_front = c.df_front;
  st.downforce_rear = c.df_rear;
  st.drag = c.drag_force;
  st.height_front = c.h_front;
  st.height_rear = c.h_rear;
  st.draught = c.draught;

  int off = 0;
  int main_surf = AIR;
  for (int i = 0; i < WHEELS; i++) {
    int a = i >> 1;
    const AxleSpec &ax = s.axle[a];
    f64 side = (i & 1) ? -1.0 : 1.0;
    const SimWheelOut &wo = c.wout[i];
    SimWheelState &ws = st.wheel[i];
    ws.contact = wo.at;
    ws.normal = wo.normal;
    ws.hub = {ax.x + ax.recession1 * c.travel[i], side * (0.5 * ax.track + ax.scrub1 * c.travel[i]), ax.hub_z0 + c.travel[i]};
    ws.travel = c.travel[i];
    ws.travel_speed = c.travel_speed[i];
    ws.steer = c.steer[i];
    ws.camber = c.camber[i];
    ws.turned = c.turned[i];
    ws.spin = c.spin[i];
    ws.load = wo.load;
    ws.fx = wo.fx;
    ws.fy = wo.fy;
    ws.mz = wo.mz;
    ws.slip_ratio = wo.slip_ratio;
    ws.slip_angle = wo.slip_angle;
    ws.slip_speed = wo.slip_speed;
    ws.grip = wo.grip;
    sim_tyre_show(def.tyre[a], c.tyre[i], wo, ws);
    ws.brake_temp = c.brake_temp[i];
    ws.brake_torque = c.brake_torque[i];
    ws.surface = wo.surface;
    ws.touching = wo.touching ? 1.0 : 0.0;
    if (wo.touching) {
      if (wo.surface != ROAD && wo.surface != KERB && wo.surface != PIT && wo.surface != PAINT) off++;
      if (main_surf == AIR || wo.surface > main_surf) main_surf = wo.surface;
    }
  }
  st.surface = main_surf;
  st.off_road = off;
  st.hit = c.hit;
  st.scrape = c.scrape;
  st.water = c.water_temp;
  st.oil = c.oil_temp;
  st.clutch_heat = c.clutch_heat;
  st.air_speed = c.air_speed;
  st.air_side = c.air_side;
  st.line_s = c.line_s;
  st.line_side = c.line_side;
  st.laps = c.laps;
}
