// Powertrain: engine, turbocharger, clutch, gearbox, compliant half-shafts, differential, brakes & thermals.
// Wheel spins are solved implicitly with sim_tyre()'s torque_slope so stiff low-speed tyre damping stays stable.
#include "car.h"

f64 drive_gear_ratio(const CarSpec &s, int gear) {
  if (gear == -1) return s.gear_ratio[0];
  if (gear >= 1 && gear <= s.num_gears) return s.gear_ratio[gear];
  return 0.0;
}

static inline f64 gear_eff(const CarSpec &s, int gear) {
  if (gear == -1) return s.gear_eff[0];
  if (gear >= 1 && gear <= s.num_gears) return s.gear_eff[gear];
  return 1.0;
}

static inline f64 gear_inertia(const CarSpec &s, int gear) {
  if (gear == -1) return s.gear_inertia[0];
  if (gear >= 1 && gear <= s.num_gears) return s.gear_inertia[gear];
  return 0.02;
}

static inline f64 lut32(const f64 tbl[32], f64 x01) {
  f64 u = clamp(x01, 0.0, 1.0) * 31.0;
  int i = (int)u;
  if (i >= 31) return tbl[31];
  return mix(tbl[i], tbl[i + 1], u - i);
}

f64 drive_torque_wot(const CarSpec &s, f64 rpm, f64 boost) {
  f64 u = rpm / max(s.rpm_cutoff, 100.0);
  f64 t_full = lut32(s.torque_wot, u);
  if (s.turbo_max_boost <= 1e-6) return t_full;
  f64 t_na = lut32(s.torque_na, u);
  f64 bf = clamp(boost / s.turbo_max_boost, 0.0, 1.15);
  return t_na + bf * (t_full - t_na);
}

static inline f64 brake_mu_factor(int mat, f64 temp_c) {
  if (mat == BRAKE_CARBON) {
    if (temp_c < 400.0) return mix(0.55, 1.00, clamp((temp_c - 80.0) / 320.0, 0.0, 1.0));
    if (temp_c <= 850.0) return 1.00;
    return max(0.45, 1.00 - (temp_c - 850.0) * (0.45 / 300.0));
  }
  // Cast-iron / steel racing discs with sintered pads
  if (temp_c < 200.0) return mix(0.82, 1.00, clamp((temp_c - 20.0) / 180.0, 0.0, 1.0));
  if (temp_c <= 620.0) return 1.00;
  return max(0.40, 1.00 - (temp_c - 620.0) * (0.55 / 330.0));
}

f64 drive_brake_eff(int mat, f64 t_disc, f64 t_pad, f64 t_fluid) {
  // Interface pad friction driven by disc + pad face temp; caliper fluid vapour lock above ~255 C (DOT 4 / SRF)
  f64 t_if = 0.50 * t_disc + 0.50 * t_pad;
  f64 mu_pad;
  if (mat == BRAKE_CARBON) {
    if (t_if < 380.0) mu_pad = mix(0.58, 1.00, clamp((t_if - 80.0) / 300.0, 0.0, 1.0));
    else if (t_if <= 880.0) mu_pad = 1.00;
    else mu_pad = max(0.48, 1.00 - (t_if - 880.0) * (0.52 / 300.0));
  } else {
    if (t_if < 200.0) mu_pad = mix(0.82, 1.00, clamp((t_if - 20.0) / 180.0, 0.0, 1.0));
    else if (t_if <= 590.0) mu_pad = 1.00;
    else mu_pad = max(0.44, 1.00 - (t_if - 590.0) * (0.56 / 280.0));
  }
  f64 mu_fluid = 1.0 - 0.50 * smooth(250.0, 320.0, t_fluid);
  return mu_pad * mu_fluid;
}

void drive_controls(const CarSpec &s, CarState &c, const SimInput &in, f64 dt) {
  if (sim_weather.style > 0.0) {
    c.eng_air_mult = c.eng_therm_mult = c.eng_fric_mult = 1.0;
  } else {
    // Air density & intake temperature: SAE J1349 for NA vs choked ACO/FIA intake restrictor + intercooler for turbo
    f64 t_in_k = max(220.0, sim_weather.air + 6.0 * c.draught + 273.15);
    f64 rho_r = clamp(sim_weather.density / 1.20, 0.70, 1.30);
    if (s.turbo_max_boost <= 1e-6) {
      c.eng_air_mult = clamp(rho_r * sqrt(295.15 / t_in_k), 0.75, 1.20);
    } else {
      f64 choked = rho_r * sqrt(t_in_k / 295.15);
      f64 unchoked = 0.5 + 0.5 * rho_r; // wastegate headroom compensates partly below choke
      f64 bf = smooth(0.45, 0.90, c.boost / s.turbo_max_boost);
      f64 ic = 1.0 - 0.0020 * (t_in_k - 295.15); // intercooler charge heating
      c.eng_air_mult = clamp(mix(unchoked, choked, bf) * ic, 0.78, 1.16);
    }
    // Engine thermal power protection (never fails permanently) & cold/hot oil viscous friction
    f64 hot_w = smooth(102.0, 122.0, c.water_temp);
    f64 hot_o = smooth(124.0, 145.0, c.oil_temp);
    c.eng_therm_mult = 1.0 - 0.08 * hot_w - 0.04 * hot_o;
    c.eng_fric_mult = 1.0 + 0.35 * smooth(75.0, 25.0, c.oil_temp) + 0.15 * hot_o;
  }

  if (c.auto_shift_cd > 0) c.auto_shift_cd = max(0.0, c.auto_shift_cd - dt);
  c.last_shift -= clamp(c.last_shift, -dt, dt); // seconds left of 1.2 after a change, + up, - down

  int req_gear = c.gear;
  bool want_shift = false;

  // Manual gear command: triggers when in.gear changes
  if (abs(in.gear - c.prev_input_gear) > 0.5) {
    int g = (int)(in.gear >= 0 ? floor(in.gear + 0.5) : ceil(in.gear - 0.5));
    if (in.auto_gear > 0.5 && g > 0 && c.gear > 0) g = c.gear; // (the automatic only hears its own gear back, one step late)
    g = clamp((f64)g, -1.0, (f64)s.num_gears);
    c.prev_input_gear = in.gear;
    if (g != c.gear && c.shift_phase == 0) {
      req_gear = g;
      want_shift = true;
    }
  }

  // Automatic gearbox when auto_gear > 0.5
  if (!want_shift && in.auto_gear > 0.5 && c.shift_phase == 0 && c.auto_shift_cd <= 0.0) {
    f64 rpm = c.engine_omega * (30.0 / PI);
    f64 vx = dot(c.vel, axes(c.q).x);
    if (c.gear == 0) {
      if (in.throttle > 0.1) { req_gear = 1; want_shift = true; }
    } else if (c.gear > 0) {
      // It goes by the revs that fit the road: the engine's own run away when the wheels spin or the clutch slips, and a box that
      // believes them shifts to and fro. And it goes down only where the lower gear has room left, so that gas does not take it back at once.
      const int i = s.drive_layout == DRIVE_FWD ? 0 : 1;
      const f64 turn = max(vx, 0.0) / s.axle[i].hub_z0 * s.final_drive * (30.0 / PI), up = s.shift_up_rpm;
      const f64 road = turn * drive_gear_ratio(s, c.gear), lower = turn * drive_gear_ratio(s, c.gear - 1), higher = turn * drive_gear_ratio(s, c.gear + 1);
      const bool brakes = in.brake > 0.15, gas = in.throttle > 0.25;
      c.over_rev = rpm > up && gas ? c.over_rev + dt : 0.0;
      const bool spins = c.over_rev > 0.5 && higher > 0.45 * up; // (ice, wet grass: short shifting calms the wheels)
      if (c.gear < s.num_gears && gas && !brakes && (road > 0.97 * up || spins) && (c.last_shift > -0.8 || road > up)) {
        req_gear = c.gear + 1;
        want_shift = true;
      } else if (c.gear > 1 && (c.last_shift < 0.8 || brakes) && lower < (brakes ? 0.80 : gas ? 0.70 : 0.72) * (c.gear == 2 ? 0.9 : 1.0) * up && (brakes || road < s.shift_down_rpm)) {
        req_gear = c.gear - 1;
        want_shift = true;
      } else if (c.gear == 1 && vx < 0.3 && in.brake > 0.5 && in.throttle < 0.05) {
        req_gear = -1;
        want_shift = true;
      }
    } else if (c.gear == -1) {
      if (vx > -0.3 && in.throttle > 0.1 && in.brake < 0.1) {
        req_gear = 1;
        want_shift = true;
      }
    }
  }

  if (want_shift) {
    c.shift_dir = (req_gear > c.gear) ? 1 : -1;
    c.target_gear = req_gear;
    if (s.shift_type == SHIFT_CENTRIFUGAL) {
      c.gear = req_gear;
      c.shift_dir = 0;
    } else {
      c.shift_phase = 1;
      c.shift_timer = s.shift_cut_time;
      c.auto_shift_cd = 0.28;
      c.last_shift = 1.2 * c.shift_dir;
    }
  }

  // Advance shift state machine
  if (c.shift_phase == 1) {
    c.shift_timer -= dt;
    if (c.shift_timer <= 0.0) {
      c.gear = c.target_gear;
      c.shift_phase = 2;
      c.shift_timer = s.shift_engage_time;
    }
  } else if (c.shift_phase == 2) {
    c.shift_timer -= dt;
    if (c.shift_timer <= 0.0) {
      c.shift_phase = 0;
      c.shift_dir = 0;
      c.shift_timer = 0.0;
    }
  }
}

// Solve one undriven wheel with implicit road torque_slope and static brake clamp
static inline void solve_free_wheel(const CarSpec &s, CarState &c, int i, f64 t_brk_req, f64 h) {
  int a = i >> 1;
  f64 Iw = s.axle[a].wheel_inertia;
  f64 tau_r = c.wout[i].torque;
  f64 dtau = min(0.0, c.wout[i].torque_slope);
  f64 A = Iw - h * dtau; // >= Iw > 0
  f64 w = c.spin[i];
  f64 w_free = w + (h * tau_r) / A;
  f64 t_stop = (A * w_free) / h;
  f64 t_brk = clamp(t_stop, -t_brk_req, t_brk_req);
  c.spin[i] = w_free - (h * t_brk) / A;
  c.brake_torque[i] = abs(t_brk);
  c.brake_work[i] += abs(t_brk * c.spin[i]) * h;
}

// Solve a driven axle (wheel L, wheel R) coupled via compliant half-shafts + differential + clutch + engine.
// Uses exact Schur elimination with tyre torque_slope <= 0 for unconditional stability at any step size.
static void solve_driven_axle(
    const CarSpec &s, CarState &c, int wL, int wR, int diff_idx,
    f64 t_eng, f64 t_clutch_max, f64 t_brk_req_L, f64 t_brk_req_R, f64 h) {
  int a = wL >> 1;
  f64 Iw = s.axle[a].wheel_inertia;
  f64 ksh = s.halfshaft_k, csh = s.halfshaft_c;
  f64 Kh = csh + h * ksh; // effective implicit half-shaft coupling [N m s / rad]

  f64 wL0 = c.spin[wL], wR0 = c.spin[wR];
  f64 tauL = c.wout[wL].torque, dL = min(0.0, c.wout[wL].torque_slope);
  f64 tauR = c.wout[wR].torque, dR = min(0.0, c.wout[wR].torque_slope);
  f64 AL = Iw - h * dL;
  f64 AR = Iw - h * dR;

  f64 thL0 = c.shaft_twist[wL], thR0 = c.shaft_twist[wR];
  f64 G = drive_gear_ratio(s, c.gear) * s.final_drive;
  f64 eta = gear_eff(s, c.gear) * s.final_drive_eff;
  f64 Idiff = s.diff_inertia + gear_inertia(s, c.gear) * sq(s.final_drive);

  // Two-pass brake static clamp: pass 0 applies sliding/estimated brake, pass 1 re-clamps if a wheel crosses zero
  f64 t_brkL = 0, t_brkR = 0;
  f64 wL_new = wL0, wR_new = wR0;
  f64 w_diff_new = c.diff_omega[diff_idx];
  f64 dw_diff_new = 0;
  f64 w_eng_new = c.engine_omega;
  f64 t_clutch_used = 0.0;

  // Initial brake direction from current spin (or road+shaft tendency if stationary)
  auto est_brk = [&](f64 w, f64 req, f64 tau, f64 th) {
    if (abs(w) > 0.05) return sign(w) * req;
    return clamp(tau + ksh * th, -req, req);
  };
  t_brkL = est_brk(wL0, t_brk_req_L, tauL, thL0);
  t_brkR = est_brk(wR0, t_brk_req_R, tauR, thR0);

  for (int pass = 0; pass < 2; pass++) {
    // Each wheel equation: (A_i + h*Kh)*w_i - h*Kh*w_out_i = rhs_i
    // => w_i = alpha_i * w_out_i + beta_i
    // => T_sh_i = ksh*th_i0 + Kh*(w_out_i - w_i) = Keff_i * w_out_i + Teff_i
    f64 denomL = AL + h * Kh, denomR = AR + h * Kh;
    f64 rhsL = Iw * wL0 + h * (tauL - dL * wL0 + ksh * thL0 - t_brkL);
    f64 rhsR = Iw * wR0 + h * (tauR - dR * wR0 + ksh * thR0 - t_brkR);
    f64 alphaL = (h * Kh) / denomL, betaL = rhsL / denomL;
    f64 alphaR = (h * Kh) / denomR, betaR = rhsR / denomR;

    f64 KeffL = Kh * (1.0 - alphaL), TeffL = ksh * thL0 - Kh * betaL;
    f64 KeffR = Kh * (1.0 - alphaR), TeffR = ksh * thR0 - Kh * betaR;

    // Exact 2x2 coupled differential solve for (w_diff, dw) with asymmetric KeffL != KeffR:
    //   Sum:  T_shL + T_shR = Kplus*w_diff + 0.5*Kminus*dw + Tplus
    //   Diff: T_shL - T_shR = Kminus*w_diff + 0.5*Kplus*dw + Tminus = -2*T_d
    f64 Kplus = KeffL + KeffR, Kminus = KeffL - KeffR;
    f64 Tplus = TeffL + TeffR, Tminus = TeffL - TeffR;
    f64 Ie = s.engine_inertia;
    f64 we_free = c.engine_omega + (h * t_eng) / Ie;

    auto solve_carrier = [&](f64 K_car, f64 T_car, f64 &we_out, f64 &wd_out, f64 &tc_out) {
      f64 A_diff = Idiff + h * K_car;
      f64 wd_free = (Idiff * c.diff_omega[diff_idx] - h * T_car) / A_diff;
      tc_out = 0.0;
      if (abs(G) > 1e-6 && t_clutch_max > 0.0) {
        f64 eta_eff = (we_free >= G * wd_free) ? eta : (1.0 / max(eta, 0.5));
        f64 dv = we_free - G * wd_free;
        f64 inv_eff = (1.0 / Ie) + (G * G * eta_eff) / A_diff;
        tc_out = clamp(dv / (h * inv_eff), -t_clutch_max, t_clutch_max);
        we_out = we_free - (h * tc_out) / Ie;
        wd_out = wd_free + (h * G * eta_eff * tc_out) / A_diff;
      } else {
        we_out = we_free;
        wd_out = wd_free;
      }
    };

    auto calc_t_lock = [&](f64 t_clutch_val) {
      f64 t_in = abs(G) > 1e-6 ? G * eta * t_clutch_val : 0.0;
      if (s.diff_type == DIFF_SPOOL) return 1e9;
      if (s.diff_type == DIFF_SALISBURY) {
        f64 ramp = (t_in >= 0.0) ? (0.5 * s.diff_power_lock) : (0.5 * s.diff_coast_lock);
        return s.diff_preload + ramp * abs(t_in);
      }
      if (s.diff_type == DIFF_TORSEN) {
        f64 bias = 0.5 * s.diff_power_lock;
        return (c.wout[wL].touching && c.wout[wR].touching) ? (s.diff_preload + bias * abs(t_in)) : s.diff_preload;
      }
      if (s.diff_type == DIFF_VISCOUS) return s.diff_preload + s.diff_visc_c * abs(wL0 - wR0);
      return 0.0;
    };

    // Regime A: test locked differential (dw = 0 => exact carrier load Kplus*w_diff + Tplus)
    f64 t_clutch = 0.0;
    solve_carrier(Kplus, Tplus, w_eng_new, w_diff_new, t_clutch);
    f64 t_lock = calc_t_lock(t_clutch);
    f64 td_req = -0.5 * (Kminus * w_diff_new + Tminus);

    if (abs(td_req) <= t_lock) {
      // Differential is genuinely locked: exact solution with dw = 0
      dw_diff_new = 0.0;
    } else {
      // Regime B: differential slips at T_d = +-t_lock. Eliminate dw exactly into carrier:
      //   K_schur = Kplus - Kminus^2 / Kplus = 4 * KeffL * KeffR / (KeffL + KeffR)
      //   T_schur = Tplus - (Kminus / Kplus) * (2 * td + Tminus)
      f64 K_schur = (4.0 * KeffL * KeffR) / max(Kplus, 1e-12);
      f64 ratio_km = Kminus / max(Kplus, 1e-12);
      f64 td = clamp(td_req, -t_lock, t_lock);
      // 2 fixed-point steps converge torque-sensitive Salisbury lock capacity with exact 2x2 coupling
      for (int it = 0; it < 2; it++) {
        f64 T_schur = Tplus - ratio_km * (2.0 * td + Tminus);
        solve_carrier(K_schur, T_schur, w_eng_new, w_diff_new, t_clutch);
        t_lock = calc_t_lock(t_clutch);
        td_req = -0.5 * (Kminus * w_diff_new + Tminus);
        td = clamp(td_req, -t_lock, t_lock);
      }
      dw_diff_new = (-2.0 * td - Tminus - Kminus * w_diff_new) / max(0.5 * Kplus, 1e-12);
    }
    t_clutch_used = t_clutch;

    f64 w_outL = w_diff_new + 0.5 * dw_diff_new;
    f64 w_outR = w_diff_new - 0.5 * dw_diff_new;
    wL_new = alphaL * w_outL + betaL;
    wR_new = alphaR * w_outR + betaR;

    // Check if either wheel needs exact static brake clamping (reversed through zero or stationary)
    bool redo = false;
    auto check_brk = [&](f64 w_prev, f64 w_cur, f64 w_out, f64 A, f64 tau, f64 d, f64 th, f64 req, f64 &tb) {
      if (req <= 0.0) { tb = 0.0; return; }
      if (w_prev * w_cur <= 0.0 || abs(w_cur) < 1e-3) {
        // Torque needed to hold wheel at exactly w_cur = 0
        f64 t_hold = (Iw * w_prev) / h + tau - d * w_prev + ksh * th + Kh * w_out;
        f64 tb_new = clamp(t_hold, -req, req);
        if (abs(tb_new - tb) > 1e-3) { tb = tb_new; redo = true; }
      } else {
        f64 tb_new = sign(w_cur) * req;
        if (abs(tb_new - tb) > 1e-3) { tb = tb_new; redo = true; }
      }
    };
    check_brk(wL0, wL_new, w_outL, AL, tauL, dL, thL0, t_brk_req_L, t_brkL);
    check_brk(wR0, wR_new, w_outR, AR, tauR, dR, thR0, t_brk_req_R, t_brkR);
    if (!redo) break;
  }

  f64 w_outL = w_diff_new + 0.5 * dw_diff_new;
  f64 w_outR = w_diff_new - 0.5 * dw_diff_new;
  c.engine_omega = max(0.0, w_eng_new);
  c.diff_omega[diff_idx] = w_diff_new;
  c.spin[wL] = wL_new;
  c.spin[wR] = wR_new;
  // Clamp twist only to physical elastic yield (~0.3 rad) as a safeguard
  c.shaft_twist[wL] = clamp(thL0 + h * (w_outL - wL_new), -0.35, 0.35);
  c.shaft_twist[wR] = clamp(thR0 + h * (w_outR - wR_new), -0.35, 0.35);
  c.brake_torque[wL] = abs(t_brkL);
  c.brake_torque[wR] = abs(t_brkR);
  c.brake_work[wL] += abs(t_brkL * wL_new) * h;
  c.brake_work[wR] += abs(t_brkR * wR_new) * h;
  if (abs(G) > 1e-6) {
    c.clutch_work += abs(t_clutch_used * (w_eng_new - G * w_diff_new)) * h;
  }
}

void drive_step(const CarSpec &s, CarState &c, const SimInput &in, f64 h) {
  f64 rpm = c.engine_omega * (30.0 / PI);
  f64 thr = clamp(in.throttle, 0.0, 1.0);
  f64 brk = clamp(in.brake, 0.0, 1.0);
  f64 hb  = clamp(in.handbrake, 0.0, 1.0);

  // Shift lift / auto-blip & clutch engagement
  f64 clutch_pedal = clamp(in.clutch, 0.0, 1.0);
  bool auto_c = (in.auto_clutch > 0.5) || (in.auto_gear > 0.5);

  if (c.shift_phase == 1) {
    bool upshift = c.target_gear > c.gear && c.gear > 0;
    if (upshift) {
      thr = 0.0;
      if (s.shift_type == SHIFT_H_MANUAL && auto_c) clutch_pedal = 1.0;
    } else {
      // Downshift blip to rev-match
      if (auto_c) {
        clutch_pedal = 1.0;
        f64 r_tgt = abs(drive_gear_ratio(s, c.target_gear)) * s.final_drive;
        f64 w_wheel = 0.5 * (c.spin[2] + c.spin[3]);
        if (s.drive_layout == DRIVE_FWD) w_wheel = 0.5 * (c.spin[0] + c.spin[1]);
        f64 w_tgt = max(s.rpm_idle * (PI / 30.0), w_wheel * r_tgt);
        if (c.engine_omega < w_tgt) thr = max(thr, 0.65);
      }
    }
  } else if (c.shift_phase == 2 && auto_c && s.shift_type == SHIFT_H_MANUAL) {
    f64 frac = clamp(c.shift_timer / max(s.shift_engage_time, 1e-3), 0.0, 1.0);
    clutch_pedal = max(clutch_pedal, frac);
  } else if (auto_c) {
    // Launch & anti-stall auto-clutch
    f64 idle_rpm = s.rpm_idle;
    if (c.gear == 0) {
      clutch_pedal = 1.0;
    } else {
      f64 r_tot = abs(drive_gear_ratio(s, c.gear)) * s.final_drive;
      f64 w_w = (s.drive_layout == DRIVE_FWD) ? 0.5 * (c.spin[0] + c.spin[1]) : 0.5 * (c.spin[2] + c.spin[3]);
      f64 wheel_rpm = abs(w_w) * r_tot * (30.0 / PI);
      const bool kart = s.clutch_max < 200.0; // (a small two-stroke pulls only near its highest revs: a clutch that bites at 3400 rpm leaves it crawling)
      f64 launch_hi = kart ? 0.86 * s.rpm_redline : clamp(0.62 * s.rpm_redline, idle_rpm * 2.0, 4800.0);
      f64 launch_lo = kart ? 0.60 * s.rpm_redline : clamp(0.42 * s.rpm_redline, idle_rpm * 1.3, 3000.0);
      if (wheel_rpm < launch_hi * 0.95) {
        // Race standing launch: let engine rev into torque/boost band before biting, avoid bogging
        f64 bite = smooth(launch_lo, launch_hi, rpm) * smooth(0.02, 0.20, thr);
        if (brk > 0.2 && thr < 0.05) bite = 0.0;
        // Blend smoothly to full lock as wheel speed catches up to engine speed
        f64 catchup = smooth(launch_lo * 0.75, launch_hi * 0.95, wheel_rpm);
        f64 eng = max(bite, catchup * smooth(0.02, 0.15, thr));
        clutch_pedal = max(clutch_pedal, 1.0 - eng);
      }
    }
  }

  if (s.shift_type == SHIFT_CENTRIFUGAL) {
    f64 cent = smooth(s.rpm_idle * 1.2, s.rpm_idle * 2.2, rpm);
    clutch_pedal = 1.0 - cent;
  }

  c.clutch_engage = 1.0 - clamp(clutch_pedal, 0.0, 1.0);

  // Traction control (gentle throttle trim on excess driven wheel slip)
  c.tc_act = 0.0;
  if (in.tc > 0.05 && thr > 0.1 && c.gear > 0) {
    f64 max_slip = 0.0;
    int i0 = (s.drive_layout == DRIVE_FWD) ? 0 : 2;
    int i1 = (s.drive_layout == DRIVE_AWD) ? 4 : i0 + 2;
    if (s.drive_layout == DRIVE_AWD) i0 = 0;
    for (int i = i0; i < i1; i++) max_slip = max(max_slip, c.wout[i].slip_ratio);
    f64 slip_thr = mix(0.18, 0.08, in.tc);
    if (max_slip > slip_thr) {
      f64 cut = clamp((max_slip - slip_thr) * 6.0 * in.tc, 0.0, 0.85);
      thr *= (1.0 - cut);
      c.tc_act = cut;
    }
  }

  // Idle governor, rev limiter & pit speed limiter with hysteresis
  f64 idle_u = clamp((s.rpm_idle - rpm) / 500.0, 0.0, 0.35);
  f64 u_eff = max(thr, idle_u);
  if (rpm >= s.rpm_cutoff) c.limiter_cut = 1.0;
  else if (rpm <= s.rpm_cutoff - s.rpm_cutoff_hyst) c.limiter_cut = 0.0;
  if (in.speed_limit > 0.5) {
    f64 v_cur = length(c.vel);
    if (v_cur >= in.speed_limit) c.limiter_cut = 1.0;
    else if (v_cur <= in.speed_limit - 0.4 && rpm < s.rpm_cutoff - s.rpm_cutoff_hyst) c.limiter_cut = 0.0;
  }
  if (c.fuel <= 0.0) { u_eff = 0.0; c.stalled = 1.0; } else { c.stalled = (rpm < 300.0) ? 1.0 : 0.0; }
  c.throttle_eff = (c.limiter_cut > 0.5) ? 0.0 : u_eff;

  // Turbocharger boost lag dynamics
  if (s.turbo_max_boost > 1e-6) {
    const f64 u = c.throttle_eff;
    const f64 thr_t = u <= 0.0 ? 0.0 : u >= 1.0 ? 1.0 : (sim_weather.style == 0.0 ? exp_fast(0.85 * log(u)) : pow(u, 0.85));
    f64 p_tgt = s.turbo_max_boost * smooth(s.turbo_rpm_lo, s.turbo_rpm_hi, rpm) * thr_t;
    f64 tau = (p_tgt >= c.boost)
      ? s.turbo_tau_spool * (1.0 + 0.6 * (4500.0 / max(rpm, s.rpm_idle)))
      : s.turbo_tau_bov;
    const f64 ex = sim_weather.style == 0.0 ? exp_fast(-h / max(tau, 0.01)) : exp(-h / max(tau, 0.01));
    c.boost += (p_tgt - c.boost) * (1.0 - ex);
    c.boost = clamp(c.boost, 0.0, s.turbo_max_boost * 1.05);
  } else {
    c.boost = 0.0;
  }

  // Engine torque = combusted torque - friction/pumping loss
  f64 t_wot = drive_torque_wot(s, rpm, c.boost);
  if (sim_weather.style == 0.0) t_wot *= c.eng_air_mult * c.eng_therm_mult;
  f64 we = c.engine_omega;
  f64 t_fric = (s.eng_fric[0] + s.eng_fric[1] * we + s.eng_fric[2] * we * we) * smooth(0.0, 40.0, we);
  if (sim_weather.style == 0.0) t_fric *= c.eng_fric_mult;
  const f64 u_t = c.throttle_eff;
  f64 f_thr = u_t <= 0.0 ? 0.0
            : u_t >= 1.0 ? 1.0
            : (sim_weather.style == 0.0 ? (s.throttle_exp == 1.0 ? u_t : exp_fast(s.throttle_exp * log(u_t))) : pow(u_t, s.throttle_exp));
  f64 t_eng = f_thr * t_wot - (1.0 - c.throttle_eff) * t_fric;
  if (c.limiter_cut > 0.5) t_eng = -t_fric;
  if (c.fuel <= 0.0) t_eng = -t_fric;
  c.engine_torque = t_eng;

  // Accumulate combustion & friction heat for 120 Hz coolant/oil thermal model
  f64 p_comb = (c.limiter_cut > 0.5 || c.fuel <= 0.0) ? 0.0 : max(0.0, f_thr * t_wot * we);
  f64 p_fric = t_fric * we;
  c.eng_heat_w += (0.62 * p_comb + 0.35 * p_fric + 2200.0) * h;
  c.eng_heat_o += (0.14 * p_comb + 0.65 * p_fric + 500.0) * h;

  // Fuel burn
  if (sim_weather.fuel_use > 0.0 && c.fuel > 0.0) {
    f64 p_pos = max(0.0, t_eng * we);
    f64 dm = (s.bsfc * p_pos + (we > 10.0 ? s.fuel_idle : 0.0)) * sim_weather.fuel_use * h;
    c.fuel = max(0.0, c.fuel - dm);
  }

  // Brake torque requests per corner (bias + thermal pad mu + optional ABS + optional ESP yaw stability)
  f64 t_brk_req[WHEELS];
  c.abs_act = 0.0;
  f64 esp_brk[WHEELS] = {};
  if (in.stability > 0.05) {
    M3 m = axes(c.q);
    V3 vb = ::in(m, c.vel);
    V3 omb = ::in(m, c.omega);
    if (vb.x > 8.0) {
      f64 L = max(0.5, s.axle[0].x - s.axle[1].x);
      f64 yaw_ref = (vb.x * tan(clamp(c.steer_avg, -0.7, 0.7))) / (L + 0.0012 * vb.x * vb.x);
      f64 yaw_err = omb.z - yaw_ref;
      f64 beta = atan2(vb.y, vb.x);
      // Oversteer: yaw rate exceeds reference in spin direction -> brake outer front wheel
      if (abs(yaw_err) > 0.18 || abs(beta) > 0.12) {
        f64 mag = clamp((abs(yaw_err) - 0.15) * 1.4 + max(0.0, abs(beta) - 0.10) * 2.5, 0.0, 1.0) * in.stability;
        f64 t_esp = mag * 0.35 * s.brake_bias * s.brake_max_torque;
        if (yaw_err > 0.0) esp_brk[1] = t_esp; // spinning left -> brake front-right
        else               esp_brk[0] = t_esp; // spinning right -> brake front-left
      }
    }
  }
  for (int i = 0; i < WHEELS; i++) {
    int a = i >> 1;
    f64 bias = (a == 0) ? s.brake_bias : (1.0 - s.brake_bias);
    f64 mu_f = (sim_weather.style > 0.0)
      ? mix(brake_mu_factor(s.brake_mat, c.brake_temp[i]), 1.0, clamp(sim_weather.style, 0.0, 1.0)) // (arcade: brakes are always warm enough)
      : c.brake_eff[i];
    f64 req = (brk * 0.5 * bias * s.brake_max_torque + esp_brk[i]) * mu_f;
    if (a == 1) req += hb * 0.5 * s.handbrake_torque * mu_f;
    if (in.abs > 0.05 && brk > 0.1 && c.wout[i].touching && length(c.vel) > 3.0) {
      f64 slip_lim = mix(-0.18, -0.09, in.abs);
      if (c.wout[i].slip_ratio < slip_lim) {
        f64 rel = clamp((slip_lim - c.wout[i].slip_ratio) * 8.0 * in.abs, 0.0, 0.90);
        req *= (1.0 - rel);
        c.abs_act = max(c.abs_act, rel);
      }
    }
    t_brk_req[i] = req;
  }

  // Solve driven and free axles implicitly
  f64 t_clutch_max = s.clutch_max * c.clutch_engage;
  if (sim_weather.style == 0.0) t_clutch_max *= c.clutch_fade;
  if (s.drive_layout == DRIVE_RWD) {
    solve_free_wheel(s, c, 0, t_brk_req[0], h);
    solve_free_wheel(s, c, 1, t_brk_req[1], h);
    solve_driven_axle(s, c, 2, 3, 1, t_eng, t_clutch_max, t_brk_req[2], t_brk_req[3], h);
  } else if (s.drive_layout == DRIVE_FWD) {
    solve_driven_axle(s, c, 0, 1, 0, t_eng, t_clutch_max, t_brk_req[0], t_brk_req[1], h);
    solve_free_wheel(s, c, 2, t_brk_req[2], h);
    solve_free_wheel(s, c, 3, t_brk_req[3], h);
  } else {
    // AWD: split engine torque 40/60 F/R across two axle solves (engine updated on rear, synced via average)
    f64 we_saved = c.engine_omega;
    solve_driven_axle(s, c, 0, 1, 0, 0.4 * t_eng, 0.4 * t_clutch_max, t_brk_req[0], t_brk_req[1], h);
    f64 we_f = c.engine_omega;
    c.engine_omega = we_saved;
    solve_driven_axle(s, c, 2, 3, 1, 0.6 * t_eng, 0.6 * t_clutch_max, t_brk_req[2], t_brk_req[3], h);
    c.engine_omega = 0.4 * we_f + 0.6 * c.engine_omega;
  }
}

void drive_slow(const CarSpec &s, CarState &c, f64 dt) {
  static constexpr f64 SIGMA_SB = 5.670374419e-8;
  f64 v = length(c.vel);
  f64 t_amb_k = sim_weather.air + 273.15;
  f64 t_amb_k4 = sq(sq(t_amb_k));
  if (sim_weather.style > 0.0) {
    for (int i = 0; i < WHEELS; i++) {
      int a = i >> 1;
      f64 tk = c.brake_temp[i] + 273.15;
      f64 tk4 = sq(sq(tk));
      f64 h_conv = s.rotor_h0[a] + s.rotor_hv[a] * pow(max(v, 0.0), 0.8) + s.rotor_hw[a] * pow(abs(c.spin[i]), 0.7);
      f64 q_conv = h_conv * s.rotor_area[a] * (c.brake_temp[i] - sim_weather.air) * dt;
      f64 q_rad  = s.rotor_emissivity * SIGMA_SB * s.rotor_area[a] * (tk4 - t_amb_k4) * dt;
      f64 q_in   = 0.90 * c.brake_work[i];
      c.brake_work[i] = 0.0;
      c.brake_temp[i] = clamp(c.brake_temp[i] + (q_in - q_conv - q_rad) / max(s.rotor_cap[a], 500.0), sim_weather.air, 1300.0);
    }
  } else {
    // 3-node thermal brakes per corner (Limpert 2011): disc, pad friction face, caliper fluid; cooling cut by dirty-air wake
    f64 t_cool_b = sim_weather.air + 6.0 * c.draught;
    f64 t_cool_k4 = sq(sq(t_cool_b + 273.15));
    f64 v_cool_b = max(0.0, c.air_speed) * c.cool_air;
    f64 v_s = sqrt(v_cool_b);
    f64 v_pow = 1.20 * v_s * sqrt(v_s); // fast accurate approx for v^0.8 (within ~1% over 10-350 km/h)
    f64 eta_d = (s.brake_mat == BRAKE_CARBON) ? 0.85 : 0.86;
    f64 eta_p = (s.brake_mat == BRAKE_CARBON) ? 0.15 : 0.14;
    f64 g_pf = (s.brake_mat == BRAKE_CARBON) ? 1.15 : 2.60; // titanium pistons on carbon setups insulate fluid better
    f64 g_pa = 2.4 + 0.12 * v_cool_b;
    f64 g_fa = 1.6 + 0.085 * v_cool_b;
    for (int i = 0; i < WHEELS; i++) {
      int a = i >> 1;
      f64 w_brk = c.brake_work[i];
      c.brake_work[i] = 0.0;
      f64 td = c.brake_temp[i], tp = c.brake_pad[i], tf = c.brake_fluid[i];
      f64 tk4 = sq(sq(td + 273.15));
      f64 ws = sqrt(abs(c.spin[i]));
      f64 h_conv = s.rotor_h0[a] + s.rotor_hv[a] * v_pow + s.rotor_hw[a] * (0.80 * ws * sqrt(ws));
      f64 q_conv_d = h_conv * s.rotor_area[a] * (td - t_cool_b) * dt;
      f64 q_rad_d  = s.rotor_emissivity * SIGMA_SB * s.rotor_area[a] * (tk4 - t_cool_k4) * dt;
      f64 g_dp = (w_brk > 1.0) ? 11.0 : 4.2;
      f64 q_dp = g_dp * (tp - td) * dt;
      f64 q_pa = g_pa * (tp - t_cool_b) * dt;
      f64 q_pf = g_pf * (tp - tf) * dt;
      f64 q_df = 0.55 * (td - tf) * dt;
      f64 q_fa = g_fa * (tf - t_cool_b) * dt;
      f64 c_pad = (s.brake_mat == BRAKE_CARBON) ? (a == 0 ? 150.0 : 130.0) : (a == 0 ? 160.0 : 140.0);

      td = clamp(td + (eta_d * w_brk + q_dp - q_conv_d - q_rad_d) / max(s.rotor_cap[a], 500.0), sim_weather.air, 1300.0);
      tp = clamp(tp + (eta_p * w_brk - q_dp - q_pa - q_pf) / c_pad, sim_weather.air, 1250.0);
      tf = clamp(tf + (q_pf + q_df - q_fa) / 200.0, sim_weather.air, 360.0);

      c.brake_temp[i] = td;
      c.brake_pad[i] = tp;
      c.brake_fluid[i] = tf;
      c.brake_eff[i] = drive_brake_eff(s.brake_mat, td, tp, tf);
    }
  }

  // Engine coolant & oil thermal balance (radiator + thermostat + oil-water exchanger + oil cooler, cooled by onset air_speed * cool_air)
  f64 p_ref = max(s.eng_peak_power, 20000.0);
  f64 p_scale = clamp(p_ref / 360000.0, 0.25, 1.8);
  f64 cap_w = 55000.0 * p_scale, cap_o = 26000.0 * p_scale;
  f64 k_rad = (0.64 * p_ref) / 68.0;
  f64 t_cool = sim_weather.air + 6.0 * c.draught;
  f64 v_rad = (s.eng_peak_power < 60000.0) ? 34.0 : 55.0;
  f64 vr_u = clamp(c.air_speed / v_rad, 0.0, 1.5);
  f64 vr_s = sqrt(vr_u);
  f64 air_f = (0.18 + 0.82 * vr_s * sqrt(vr_s)) * c.cool_air * clamp(sim_weather.density / 1.20, 0.7, 1.3);
  f64 thermo = 0.08 + 0.92 * smooth(78.0, 90.0, c.water_temp);
  f64 q_rad = k_rad * air_f * thermo * max(0.0, c.water_temp - t_cool) * dt;
  f64 q_ow = 0.36 * k_rad * (c.oil_temp - c.water_temp) * dt;
  f64 q_oil_air = 0.28 * k_rad * air_f * max(0.0, c.oil_temp - t_cool) * dt;
  c.water_temp = clamp(c.water_temp + (c.eng_heat_w + q_ow - q_rad) / cap_w, sim_weather.air, 130.0);
  c.oil_temp   = clamp(c.oil_temp   + (c.eng_heat_o - q_ow - q_oil_air) / cap_o, sim_weather.air, 150.0);
  c.eng_heat_w = c.eng_heat_o = 0.0;

  // Clutch pack thermal balance & sintered/carbon friction fade (Tilton / AP Racing)
  f64 t_lim = (s.clutch_mat == 1) ? 620.0 : 400.0;
  f64 g_cl = 8.0 + 0.035 * c.engine_omega + 0.22 * max(0.0, c.air_speed) * c.cool_air;
  c.clutch_temp = clamp(c.clutch_temp + (c.clutch_work - g_cl * (c.clutch_temp - sim_weather.air) * dt) / max(s.clutch_cap_j, 200.0), sim_weather.air, t_lim + 100.0);
  c.clutch_work = 0.0;
  c.clutch_heat = clamp((c.clutch_temp - sim_weather.air) / max(t_lim - sim_weather.air, 100.0), 0.0, 1.0);
  if (sim_weather.style > 0.0) {
    c.clutch_fade = 1.0;
  } else if (s.clutch_mat == 1) {
    // Carbon-carbon multi-plate: slightly gentler bite dead cold, huge fade resistance up to ~550 C
    f64 cold = mix(0.94, 1.0, smooth(60.0, 140.0, c.clutch_temp));
    f64 hot = 1.0 - 0.25 * smooth(0.85, 1.0, c.clutch_heat);
    c.clutch_fade = cold * hot;
  } else {
    // Sintered metallic race clutch: crisp cold bite, fades above ~285 C (clutch_heat > 0.70), recovers as it cools
    c.clutch_fade = 1.0 - 0.45 * smooth(0.70, 1.0, c.clutch_heat);
  }
}
