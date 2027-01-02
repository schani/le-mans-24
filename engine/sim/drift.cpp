// Bananas: hop, drift and sparks, and what a boost does to the car. See fun.h.
#include "fun.h"

namespace {

// Tunable constants for bananas drift, hop, sparks and boost.
static constexpr f64 HOP_DUR      = 0.155;             // s: hop length (0.15..0.20)
static constexpr f64 HOP_H        = 0.12;              // m: hop height (0.10..0.15)
static constexpr f64 STICK_DEAD   = 0.12;              // stick threshold to choose drift side
static constexpr f64 V_MIN_START  = 55.0 / 3.6;        // m/s: minimum speed to start a drift (55 km/h so tight hairpins work)
static constexpr f64 V_MIN_HOLD   = 40.0 / 3.6;        // m/s: minimum speed to stay in a drift (40 km/h)
static constexpr f64 BLEND_IN     = 0.050;             // s: blend into drift law (50..100 ms)
static constexpr f64 EXIT_DUR     = 0.22;              // s: straighten out after drift (<= 0.25 s)
static constexpr f64 EXIT_LAT_DUR = 0.065;             // s: fade sideways pull on exit (50..100 ms)
static constexpr f64 AIR_ABORT    = 0.65;              // s: airborne too long cancels charge
static constexpr f64 OMEGA_MAX    = 115.0 * (PI / 180.0); // rad/s: low-speed turning rate cap
static constexpr f64 CHG_BLUE     = 0.6;
static constexpr f64 CHG_ORANGE   = 1.2;
static constexpr f64 CHG_PINK     = 2.0;
static constexpr f64 CHG_LOW_RATE = 0.40;              // charge rate when stick <= 0.5 into bend

static constexpr f64 LAT_MID_G    = 2.70;              // g at neutral stick
static constexpr f64 LAT_B_G      = 2.55;              // linear stick term -> 0.90 g away, 6.00 g full in
static constexpr f64 LAT_C_G      = 0.75;              // quadratic stick term
static constexpr f64 LAT_MAX_G    = LAT_MID_G + LAT_B_G + LAT_C_G;
static constexpr f64 DRAG_MAX_G   = 2.50;              // g drift drag at full stick (~2.35 g net speed scrub; ~0.05 g when wide)
static constexpr f64 ANG_MID_DEG  = 27.0;              // deg nose angle at neutral stick
static constexpr f64 ANG_SPAN_DEG = 7.0;               // +-7 deg -> 20..34 deg

static inline f64 wrap_pi(f64 a) {
  while (a > PI) a -= 2.0 * PI;
  while (a < -PI) a += 2.0 * PI;
  return a;
}

static inline f64 drift_lat_accel(f64 s_filt, f64 v_spd, f64 surf_scale) {
  f64 a_g = LAT_MID_G + LAT_B_G * s_filt + LAT_C_G * s_filt * s_filt;
  return min(a_g * GRAVITY * surf_scale, OMEGA_MAX * v_spd);
}

static inline f64 boost_envelope(const Boost &b) {
  if (b.left <= 0.0 || b.whole <= 1e-6) return 0.0;
  f64 elapsed = max(0.0, b.whole - b.left);
  f64 fade_dur = min(0.45, 0.38 * b.whole);
  return smooth(0.0, 0.025, elapsed) * smooth(0.0, max(fade_dur, 0.05), b.left);
}

} // namespace

void drift_new(const CarDef &def, CarState &c, FunState &f) {
  (void)c;
  const CarSpec &s = def.spec;
  DriftState &d = f.drift;
  const int di = (s.drive_layout == DRIVE_FWD) ? 0 : 1;
  const f64 r_drv = max(s.axle[di].hub_z0, 0.05);
  const int top_g = max(1, s.num_gears);
  const f64 G_top = abs(drive_gear_ratio(s, top_g)) * s.final_drive;
  const f64 eta = s.gear_eff[top_g] * s.final_drive_eff;
  const f64 v_gear_max = (s.rpm_cutoff * (PI / 30.0)) * r_drv / max(G_top, 0.1);
  const f64 m_nom = max(100.0, s.mass_dry + s.mass_driver + min(25.0, 0.5 * s.fuel_cap));
  const f64 k_drag = 0.5 * sim_weather.density * s.aero_area * max(0.15, s.aero_cd[5]);
  const f64 f_roll = 0.015 * m_nom * GRAVITY;

  f64 lo = 15.0, hi = max(20.0, v_gear_max);
  for (int it = 0; it < 16; it++) {
    f64 mid = 0.5 * (lo + hi);
    f64 rpm = (mid / r_drv) * G_top * (30.0 / PI);
    f64 t_wot = drive_torque_wot(s, min(rpm, s.rpm_cutoff), s.turbo_max_boost);
    f64 f_whl = (t_wot * G_top * eta) / r_drv;
    if (f_whl > k_drag * mid * mid + f_roll) lo = mid;
    else hi = mid;
  }
  d.v_top = lo;
  d.v_gear_max = v_gear_max;
}

void drift_controls(const CarDef &def, CarState &c, FunState &f, SimInput &in) {
  const CarSpec &s = def.spec;
  DriftState &d = f.drift;
  in.handbrake = 0.0;

  const bool btn = in.drift > 0.5;
  const bool pressed = btn && (d.prev_btn < 0.5);
  d.prev_btn = btn ? 1.0 : 0.0;
  const f64 stick = clamp(in.stick, -1.0, 1.0);

  int n_touch = 0, n_off = 0;
  V3 n_sum = {};
  for (int i = 0; i < WHEELS; i++) {
    if (c.wout[i].touching) {
      n_touch++;
      n_sum += c.wout[i].normal;
      if (c.wout[i].surface >= GRASS) n_off++;
    }
  }
  const M3 m = axes(c.q);
  const V3 n_w = (n_touch > 0) ? unit(n_sum) : m.z;
  const V3 v_road = c.vel - n_w * dot(c.vel, n_w);
  const f64 v_spd = length(v_road);
  const V3 t_w = (v_spd > 0.5) ? (v_road * (1.0 / v_spd)) : unit(m.x - n_w * dot(m.x, n_w));
  const V3 l_w = unit(cross(n_w, t_w));
  const f64 nose_angle = (v_spd > 2.0) ? atan2(dot(m.x, l_w), dot(m.x, t_w)) : 0.0;
  d.angle = nose_angle;

  d.hop_cd = max(0.0, d.hop_cd - STEP);
  d.shift_cd = max(0.0, d.shift_cd - STEP);

  auto begin_hop = [&]() {
    d.phase = 1.0;
    d.hop_t = 0.0;
    d.hop_h = 0.0;
    d.hop_cd = 0.06;
    d.side = 0.0;
    d.want_side = (abs(stick) > STICK_DEAD) ? (stick > 0.0 ? 1.0 : -1.0) : 0.0;
    d.charge = 0.0;
    d.level = 0.0;
    d.air_time = 0.0;
    d.blend = 0.0;
    d.exit_lat = 0.0;
  };

  auto begin_drift = [&](f64 side) {
    d.phase = 3.0;
    d.side = side;
    d.blend = 0.0;
    d.s_filt = clamp(stick * side, -1.0, 1.0);
    d.charge = 0.0;
    d.level = 0.0;
    d.air_time = 0.0;
    d.hop_h = 0.0;
  };

  auto end_drift = [&](bool reward) {
    if (reward && d.level >= 1.0) {
      int lv = (int)(d.level + 0.5);
      if (lv == 1) fun_boost(f, 1, 0.5, 0.10);
      else if (lv == 2) fun_boost(f, 2, 1.1, 0.14);
      else fun_boost(f, 3, 1.8, 0.18);
    }
    f64 surf_scale = (1.0 - 0.08 * clamp(sim_weather.wet, 0.0, 1.0)) * (1.0 - 0.12 * (n_off * 0.25));
    d.exit_lat = d.side * drift_lat_accel(d.s_filt, v_spd, surf_scale) * smooth(0.0, 1.0, d.blend);
    d.phase = 4.0;
    d.side = 0.0;
    d.exit_t = 0.0;
    d.charge = 0.0;
    d.level = 0.0;
    d.air_time = 0.0;
  };

  int ph = (int)(d.phase + 0.5);
  if (ph == 0) {
    if (pressed && n_touch >= 2 && d.hop_cd <= 0.0 && in.lights <= 0.0) begin_hop();
  } else if (ph == 4) {
    if (pressed && n_touch >= 2 && d.hop_cd <= 0.0 && in.lights <= 0.0) {
      begin_hop();
    } else if (d.exit_t >= EXIT_DUR) {
      d.phase = 0.0;
      d.blend = 0.0;
      d.exit_lat = 0.0;
    }
  } else if (ph == 1) {
    if (d.want_side == 0.0 && abs(stick) > STICK_DEAD) d.want_side = (stick > 0.0 ? 1.0 : -1.0);
    f64 u = clamp(d.hop_t / HOP_DUR, 0.0, 1.0);
    f64 avg_tr = 0.25 * (c.travel[0] + c.travel[1] + c.travel[2] + c.travel[3]);
    bool landed_early = (u > 0.80 && n_touch >= 2 && avg_tr > 0.020);
    if (d.hop_t >= HOP_DUR || landed_early) {
      d.hop_h = 0.0;
      if (btn) {
        if (d.want_side != 0.0 && v_spd >= V_MIN_START) begin_drift(d.want_side);
        else d.phase = 2.0;
      } else {
        d.phase = 0.0;
      }
    } else {
      d.hop_h = HOP_H * sq(sin(PI * u));
    }
  } else if (ph == 2) {
    if (!btn) d.phase = 0.0;
    else {
      f64 pick = (d.want_side != 0.0) ? d.want_side : ((abs(stick) > STICK_DEAD) ? (stick > 0.0 ? 1.0 : -1.0) : 0.0);
      if (pick != 0.0 && v_spd >= V_MIN_START && n_touch >= 2) begin_drift(pick);
    }
  } else if (ph == 3) {
    if (n_touch < 2) d.air_time += STEP;
    else d.air_time = 0.0;

    if (v_spd < V_MIN_HOLD || d.air_time > AIR_ABORT) {
      end_drift(false);
    } else if (!btn) {
      end_drift(true);
    } else if (n_touch >= 2) {
      f64 s_in = stick * d.side;
      f64 rate = (s_in > 0.5) ? 1.0 : CHG_LOW_RATE;
      d.charge += rate * STEP;
      if (d.charge >= CHG_PINK) d.level = 3.0;
      else if (d.charge >= CHG_ORANGE) d.level = 2.0;
      else if (d.charge >= CHG_BLUE) d.level = 1.0;
    }
  }

  ph = (int)(d.phase + 0.5);
  // Steering, helps and gearbox control during hop, drift and exit
  if (ph == 1) {
    in.steer = 0.0;
    in.tc = 0.0;
    in.stability = 0.0;
    c.over_rev = 0.0;
    if (in.auto_gear > 0.5 && c.gear > 0 && c.shift_phase == 0) {
      in.auto_gear = 0.0;
      in.gear = c.prev_input_gear = (f64)c.gear;
    }
  } else if (ph == 3) {
    f64 cs = clamp(-nose_angle / max(s.steer_max_wheel, 0.15), -1.0, 1.0);
    in.steer = mix(in.steer, cs, smooth(0.0, 1.0, d.blend));
    in.tc = 0.0;
    in.stability = 0.0;
    c.over_rev = 0.0;
    if (in.auto_gear > 0.5 && c.gear > 0 && c.shift_phase == 0) {
      const int di = (s.drive_layout == DRIVE_FWD) ? 0 : 1;
      const f64 turn = v_spd / max(s.axle[di].hub_z0, 0.05) * s.final_drive * (30.0 / PI);
      const f64 up = s.shift_up_rpm;
      const f64 rpm_cur = turn * abs(drive_gear_ratio(s, c.gear));
      int want_g = c.gear;
      if (d.shift_cd <= 0.0) {
        if (c.gear < s.num_gears && rpm_cur > 0.96 * up && in.throttle > 0.25 && in.brake < 0.15) {
          want_g = c.gear + 1;
        } else if (c.gear > 1) {
          f64 rpm_lo = turn * abs(drive_gear_ratio(s, c.gear - 1));
          if (rpm_cur < s.shift_down_rpm * 0.92 && rpm_lo < 0.72 * up) want_g = c.gear - 1;
        }
      }
      in.auto_gear = 0.0;
      if (want_g != c.gear) {
        in.gear = (f64)want_g;
        d.shift_cd = 0.55;
      } else {
        in.gear = c.prev_input_gear = (f64)c.gear;
      }
    }
  } else if (ph == 4) {
    f64 w_ex = smooth(EXIT_DUR, 0.04, d.exit_t);
    f64 cs = clamp(-nose_angle / max(s.steer_max_wheel, 0.15), -1.0, 1.0);
    in.steer = mix(in.steer, cs, w_ex);
    in.tc = 0.0;
    in.stability = 0.0;
    c.over_rev = 0.0;
  } else if (f.boost.left > 0.0) {
    c.over_rev = 0.0;
  }
}

void drift_forces(const CarDef &def, CarState &c, FunState &f, const SimInput &in, FunForces &to) {
  const CarSpec &s = def.spec;
  DriftState &d = f.drift;
  const M3 &m = to.m;
  V3 &F_b = to.F, &M_b = to.M;
  const f64 h = to.h;
  const V3 v_b = ::in(m, c.vel);
  const V3 om_b = ::in(m, c.omega);
  const f64 Izz = 1.0 / max(c.inv_inertia_sprung.z, 1e-9);

  int n_touch = 0, n_off = 0;
  V3 n_sum = {};
  for (int i = 0; i < WHEELS; i++) {
    if (c.wout[i].touching) {
      n_touch++;
      n_sum += c.wout[i].normal;
      if (c.wout[i].surface >= GRASS) n_off++;
    }
  }
  const V3 n_w = (n_touch > 0) ? unit(n_sum) : m.z;
  const f64 ground_frac = clamp(n_touch * 0.5, 0.0, 1.0);
  const V3 v_road = c.vel - n_w * dot(c.vel, n_w);
  const f64 v_spd = length(v_road);
  const V3 t_w = (v_spd > 0.5) ? (v_road * (1.0 / v_spd)) : unit(m.x - n_w * dot(m.x, n_w));
  const V3 l_w = unit(cross(n_w, t_w));
  const f64 nose_angle = (v_spd > 2.0) ? atan2(dot(m.x, l_w), dot(m.x, t_w)) : 0.0;

  auto calc_propulsion = [&]() -> f64 {
    const int di = (s.drive_layout == DRIVE_FWD) ? 0 : 1;
    const f64 r_drv = max(s.axle[di].hub_z0, 0.05);
    const f64 r_avg = 0.5 * (s.axle[0].hub_z0 + s.axle[1].hub_z0);
    f64 f_prop = 0.0;
    if (c.gear > 0 && c.fuel > 0.0) {
      const f64 G = abs(drive_gear_ratio(s, c.gear)) * s.final_drive;
      const f64 eta = s.gear_eff[c.gear] * s.final_drive_eff;
      const f64 rpm_road = clamp((v_spd / r_drv) * G * (30.0 / PI), s.rpm_idle, s.rpm_redline);
      const f64 b_use = (s.turbo_max_boost > 1e-6) ? max(c.boost, 0.85 * s.turbo_max_boost * clamp(in.throttle, 0.0, 1.0)) : 0.0;
      const f64 t_wot = drive_torque_wot(s, rpm_road, b_use);
      const f64 we = rpm_road * (PI / 30.0);
      const f64 t_fric = (s.eng_fric[0] + s.eng_fric[1] * we + s.eng_fric[2] * we * we) * smooth(0.0, 40.0, we);
      const f64 u = clamp(in.throttle, 0.0, 1.0);
      const f64 f_thr = (u <= 0.0) ? 0.0 : (u >= 1.0 ? 1.0 : pow(u, s.throttle_exp));
      const f64 t_eng = f_thr * t_wot - (1.0 - u) * t_fric;
      const f64 t_use = (u > 0.5 && v_spd > 0.92 * d.v_gear_max) ? max(0.0, t_eng) : t_eng;
      f_prop = clamp((t_use * G * eta) / r_drv, -0.5 * c.mass * GRAVITY, 1.55 * c.mass * GRAVITY);
    }
    const f64 c_rr = 0.015 + (n_off > 0 ? 0.025 * (n_off * 0.25) : 0.0);
    f_prop -= c_rr * c.mass * GRAVITY * smooth(0.0, 3.0, v_spd);
    if (in.brake > 0.01 && v_spd > 0.5) {
      f_prop -= clamp(in.brake, 0.0, 1.0) * min(s.brake_max_torque / max(r_avg, 0.05), 2.1 * c.mass * GRAVITY);
    }
    return f_prop;
  };

  auto remove_tyre_xy = [&](f64 w) {
    if (w <= 1e-6) return;
    for (int i = 0; i < WHEELS; i++) {
      F_b.x -= w * to.tyre[i].x;
      F_b.y -= w * to.tyre[i].y;
      if (c.wout[i].touching) {
        V3 r_cp_b = ::in(m, c.wout[i].at - c.pos);
        M_b -= cross(r_cp_b, {to.tyre[i].x, to.tyre[i].y, 0.0}) * w;
        M_b -= ::in(m, c.wout[i].moment) * w;
      }
    }
  };

  const int ph = (int)(d.phase + 0.5);
  if (ph == 1) {
    // Hop: smooth C1 vertical arc (12 cm over 0.155 s), level body, no turning, never double-bounces on landing
    d.hop_t += h;
    const f64 u = clamp(d.hop_t / HOP_DUR, 0.0, 1.0);
    const f64 v_z_star = (PI * HOP_H / HOP_DUR) * sin(2.0 * PI * u);
    const f64 a_z_star = (2.0 * PI * PI * HOP_H / (HOP_DUR * HOP_DUR)) * cos(2.0 * PI * u);
    const V3 g_b = ::in(m, {0.0, 0.0, -GRAVITY});
    const f64 a_z_now = g_b.z + F_b.z / max(c.sprung_mass, 10.0);
    f64 a_z_want = a_z_star + 28.0 * (v_z_star - v_b.z);
    if (u > 0.55 && v_b.z >= 0.0) a_z_want = min(a_z_want, 0.0);
    F_b.z += c.sprung_mass * (a_z_want - a_z_now);

    const f64 Ixx = 1.0 / max(c.inv_inertia_sprung.x, 1e-9);
    const f64 Iyy = 1.0 / max(c.inv_inertia_sprung.y, 1e-9);
    const f64 roll_err = dot(m.y, n_w);
    const f64 pitch_err = -dot(m.x, n_w);
    M_b.x = Ixx * (-90.0 * roll_err - 20.0 * om_b.x);
    M_b.y = Iyy * (-90.0 * pitch_err - 20.0 * om_b.y);

    remove_tyre_xy(1.0);
    const f64 f_prop = calc_propulsion();
    const V3 F_hop_b = ::in(m, t_w * f_prop);
    F_b.x += F_hop_b.x;
    F_b.y += F_hop_b.y;
    const f64 az_hop = clamp(140.0 * wrap_pi(-nose_angle) - 26.0 * om_b.z, -48.0, 48.0);
    M_b.z = Izz * az_hop;

    // Keep wheels & engine matched to road speed while airborne
    const int di = (s.drive_layout == DRIVE_FWD) ? 0 : 1;
    const f64 r_drv = max(s.axle[di].hub_z0, 0.05);
    const f64 G = abs(drive_gear_ratio(s, max(1, c.gear))) * s.final_drive;
    const f64 alpha_sp = min(1.0, h / 0.025);
    for (int i = 0; i < WHEELS; i++) {
      f64 w_tgt = v_spd / max(s.axle[i >> 1].hub_z0, 0.05);
      c.spin[i] += (w_tgt - c.spin[i]) * alpha_sp;
      c.shaft_twist[i] *= (1.0 - alpha_sp);
    }
    c.diff_omega[0] += (v_spd / max(s.axle[0].hub_z0, 0.05) - c.diff_omega[0]) * alpha_sp;
    c.diff_omega[1] += (v_spd / max(s.axle[1].hub_z0, 0.05) - c.diff_omega[1]) * alpha_sp;
    f64 we_tgt = clamp((v_spd / r_drv) * G, s.rpm_idle * (PI / 30.0), 0.94 * s.rpm_cutoff * (PI / 30.0));
    c.engine_omega += (we_tgt - c.engine_omega) * alpha_sp;
    c.limiter_cut = 0.0;
  } else if (ph == 3) {
    // Active drift: blend smoothly into drift law, acting along ground plane at centre of mass
    d.blend = min(1.0, d.blend + h / BLEND_IN);
    const f64 s_in_raw = clamp(in.stick, -1.0, 1.0) * d.side;
    d.s_filt += (s_in_raw - d.s_filt) * min(1.0, h / 0.035);

    const f64 w_bl = d.blend * d.blend * (3.0 - 2.0 * d.blend);
    const f64 w = w_bl * ground_frac;
    if (w > 1e-6) {
      remove_tyre_xy(w);

      const f64 surf_scale = (1.0 - 0.08 * clamp(sim_weather.wet, 0.0, 1.0)) * (1.0 - 0.12 * (n_off * 0.25));
      const f64 a_lat = drift_lat_accel(d.s_filt, v_spd, surf_scale);
      const f64 omega_path = d.side * (a_lat / max(v_spd, 1.0));

      // Speed loss grows with the square of the sideways share (~2.35 g net speed loss at full stick, next to nothing when wide)
      const f64 share = clamp(a_lat / (LAT_MAX_G * GRAVITY), 0.0, 1.0);
      const f64 sh2 = share * share;
      const f64 a_drag = DRAG_MAX_G * GRAVITY * sh2;

      const f64 f_prop_raw = calc_propulsion();
      const f64 f_prop_eff = (f_prop_raw > 0.0) ? f_prop_raw * (1.0 - 0.80 * sh2) : f_prop_raw;
      const f64 f_long = f_prop_eff - c.mass * a_drag;
      // Follow banking & road slope, but never let a raised inside kerb tilt the 5-6 g inward force upward into a ski jump
      V3 in_w = l_w * d.side;
      if (in_w.z > 0.02) {
        in_w.z = 0.02;
        in_w = unit(in_w - t_w * dot(in_w, t_w));
      }
      const V3 F_drift_w = t_w * f_long + in_w * (c.mass * a_lat);
      const V3 F_drift_b = ::in(m, F_drift_w);
      F_b.x += w * F_drift_b.x;
      F_b.y += w * F_drift_b.y;
      F_b.z += w * clamp(F_drift_b.z * (c.sprung_mass / max(c.mass, 100.0)), -1.5 * c.sprung_mass * GRAVITY, 0.35 * c.sprung_mass * GRAVITY);

      // Nose angle 20..34 deg into bend, critically damped rate-limited cascade (zero overshoot, calm esses)
      const f64 tgt_ang = d.side * (ANG_MID_DEG + ANG_SPAN_DEG * d.s_filt) * (PI / 180.0);
      const f64 ang_err = wrap_pi(tgt_ang - nose_angle);
      const f64 om_tgt = omega_path + clamp(8.5 * ang_err, -2.2, 2.2);
      const f64 az_cmd = clamp(36.0 * (om_tgt - om_b.z), -48.0, 48.0);
      M_b.z = mix(M_b.z, Izz * az_cmd, w);
    }

    // Wheel spin and engine revs: drift slip on rear tyres for smoke/marks/sound, no engine braking or limiter (also prevents mid-air rev-limiter bounce over crests/kerbs)
    if (w_bl > 1e-6) {
      const int di = (s.drive_layout == DRIVE_FWD) ? 0 : 1;
      const f64 r_f = max(s.axle[0].hub_z0, 0.05), r_r = max(s.axle[1].hub_z0, 0.05);
      const f64 G = abs(drive_gear_ratio(s, max(1, c.gear))) * s.final_drive;
      const f64 w_cut = 0.94 * s.rpm_cutoff * (PI / 30.0);
      const f64 thr_u = clamp(in.throttle, 0.0, 1.0);
      const f64 w_rear_tgt = (v_spd / r_r) * (1.0 + w * (0.18 + 0.16 * thr_u));
      const f64 w_front_tgt = (v_spd / r_f);
      const f64 alpha_sp = min(1.0, h / 0.025) * w_bl;
      c.spin[0] += (w_front_tgt - c.spin[0]) * alpha_sp;
      c.spin[1] += (w_front_tgt - c.spin[1]) * alpha_sp;
      c.spin[2] += (w_rear_tgt  - c.spin[2]) * alpha_sp;
      c.spin[3] += (w_rear_tgt  - c.spin[3]) * alpha_sp;
      c.diff_omega[0] += (w_front_tgt - c.diff_omega[0]) * alpha_sp;
      c.diff_omega[1] += (w_rear_tgt  - c.diff_omega[1]) * alpha_sp;
      for (int i = 0; i < WHEELS; i++) c.shaft_twist[i] *= (1.0 - alpha_sp);
      const f64 w_drv_tgt = (di == 0) ? w_front_tgt : w_rear_tgt;
      const f64 we_tgt = clamp(w_drv_tgt * G, s.rpm_idle * (PI / 30.0), w_cut);
      c.engine_omega += (we_tgt - c.engine_omega) * alpha_sp;
      c.limiter_cut = 0.0;
      if (thr_u > 0.5) c.throttle_eff = max(c.throttle_eff, thr_u);
    }
  } else if (ph == 4) {
    // Leaving the drift: fade sideways pull in ~65 ms, straighten nose within ~0.22 s with zero snap/overshoot
    d.exit_t += h;
    const f64 yaw_w = smooth(EXIT_DUR, EXIT_DUR - 0.06, d.exit_t) * ground_frac;
    const f64 lat_w = smooth(EXIT_LAT_DUR, 0.0, d.exit_t);
    if (yaw_w > 1e-6) {
      remove_tyre_xy(yaw_w);
      const f64 f_prop = calc_propulsion();
      f64 a_lat_ex = d.exit_lat * lat_w + (1.0 - lat_w) * clamp(in.stick, -1.0, 1.0) * 1.8 * GRAVITY;
      a_lat_ex = clamp(a_lat_ex, -OMEGA_MAX * v_spd, OMEGA_MAX * v_spd);
      const V3 F_ex_w = t_w * f_prop + l_w * (c.mass * a_lat_ex);
      const V3 F_ex_b = ::in(m, F_ex_w);
      F_b.x += yaw_w * F_ex_b.x;
      F_b.y += yaw_w * F_ex_b.y;

      const f64 omega_path = a_lat_ex / max(v_spd, 1.0);
      const f64 ang_err = wrap_pi(-nose_angle);
      const f64 om_tgt = omega_path + clamp(13.5 * ang_err, -4.2, 4.2);
      const f64 az_cmd = clamp(56.0 * (om_tgt - om_b.z), -72.0, 72.0); // critically damped: <= 0.21 s, zero second swing
      M_b.z = mix(M_b.z, Izz * az_cmd, yaw_w);

      const f64 alpha_sp = min(1.0, h / 0.030) * yaw_w;
      for (int i = 0; i < WHEELS; i++) {
        f64 w_tgt = v_spd / max(s.axle[i >> 1].hub_z0, 0.05);
        c.spin[i] += (w_tgt - c.spin[i]) * alpha_sp;
        c.shaft_twist[i] *= (1.0 - alpha_sp);
      }
      c.diff_omega[0] += (v_spd / max(s.axle[0].hub_z0, 0.05) - c.diff_omega[0]) * alpha_sp;
      c.diff_omega[1] += (v_spd / max(s.axle[1].hub_z0, 0.05) - c.diff_omega[1]) * alpha_sp;
      const f64 w_cut = 0.95 * s.rpm_cutoff * (PI / 30.0);
      c.engine_omega = min(c.engine_omega, w_cut);
      c.limiter_cut = 0.0;
    }
  } else if (ground_frac > 0.0 && v_spd > 4.0) {
    // Normal driving in bananas: easy, direct, and never spins (dry or rain, keys or stick)
    const f64 abs_b = abs(nose_angle);
    if (abs_b > 0.12 && c.gear >= 0) { // (who reverses on purpose looks away from where the car goes)
      const f64 excess = abs_b - 0.12;
      const f64 sgn = (nose_angle > 0.0) ? 1.0 : -1.0;
      const f64 az_stab = -sgn * min(28.0, 100.0 * excess) - 12.0 * clamp(excess * 5.0, 0.0, 1.0) * om_b.z;
      M_b.z += Izz * az_stab * ground_frac;
    }
    const f64 om_lim = OMEGA_MAX * 1.05;
    if (abs(om_b.z) > om_lim) {
      M_b.z -= Izz * 18.0 * (om_b.z - clamp(om_b.z, -om_lim, om_lim)) * ground_frac;
    }
  }

  // Boost push (acts for all boost_of: drift sparks 1/2/3, start 4, slipstream 5)
  const f64 target_push = boost_envelope(f.boost);
  const f64 tau_bp = (target_push > d.boost_push) ? 0.015 : 0.030;
  d.boost_push += (target_push - d.boost_push) * min(1.0, h / tau_bp);
  if (f.boost.left <= 0.0 && d.boost_push < 1e-4) d.boost_push = 0.0;

  if (d.boost_push > 1e-4 && ground_frac > 0.0 && in.lights <= 0.0) {
    const f64 gain = clamp(f.boost.gain, 0.05, 0.30);
    const f64 v_cap = max(d.v_top, 20.0) * (1.0 + gain);
    const f64 a_peak = (0.48 + 3.7 * gain) * GRAVITY; // ~0.85 / 1.00 / 1.15 g for 10 / 14 / 18 %
    const f64 v_drag_a = c.drag_force / max(c.mass, 100.0);
    const f64 head = clamp((v_cap - v_spd) / 6.0, 0.0, 1.0);
    const f64 hold = clamp((v_cap + 0.5 - v_spd) / 2.0, 0.0, 1.0);
    const f64 drag_extra = v_drag_a * (1.0 - 1.0 / sq(1.0 + gain));
    const f64 a_want = max(a_peak * head, drag_extra * hold);
    const f64 thr_ok = (f.boost.of == 4.0) ? smooth(0.05, 0.25, in.throttle) : (1.0 - clamp(in.brake, 0.0, 1.0));
    // Ease boost forward push when cranked tight into a hairpin drift so chicanes stay controllable
    f64 tight_ease = 1.0;
    if (ph == 3) {
      f64 sh = clamp(drift_lat_accel(d.s_filt, v_spd, 1.0) / (LAT_MAX_G * GRAVITY), 0.0, 1.0);
      tight_ease = 1.0 - 0.85 * sh * sh;
    }
    const f64 a_boost = d.boost_push * a_want * ground_frac * thr_ok * tight_ease;
    const V3 dir_w = (v_spd > 1.0) ? t_w : unit(m.x - n_w * dot(m.x, n_w));
    const V3 F_bst_b = ::in(m, dir_w * (c.mass * a_boost));
    F_b.x += F_bst_b.x;
    F_b.y += F_bst_b.y;
  }

  // Let engine, gears and limiter run past usual top speed during boost and smooth coast-down afterwards
  const bool overspeed = (f.boost.left > 0.0) || (d.boost_push > 1e-4) || (v_spd > 1.005 * d.v_gear_max && d.v_gear_max > 10.0);
  if (overspeed && in.throttle > 0.3 && in.brake < 0.05 && c.gear > 0 && ph != 1 && ph != 3 && ph != 4) {
    const int di = (s.drive_layout == DRIVE_FWD) ? 0 : 1;
    const f64 r_drv = max(s.axle[di].hub_z0, 0.05);
    const f64 G = abs(drive_gear_ratio(s, c.gear)) * s.final_drive;
    const f64 w_cut = 0.94 * s.rpm_cutoff * (PI / 30.0);
    const f64 w_road = v_spd / r_drv;
    if (w_road * G > 0.92 * w_cut || c.engine_omega > w_cut || c.limiter_cut > 0.5) {
      int i0 = (s.drive_layout == DRIVE_FWD) ? 0 : (s.drive_layout == DRIVE_RWD ? 2 : 0);
      int i1 = (s.drive_layout == DRIVE_FWD) ? 2 : 4;
      for (int i = i0; i < i1; i++) {
        if (to.tyre[i].x < 0.0) {
          F_b.x -= to.tyre[i].x;
          if (c.wout[i].touching) {
            V3 r_cp_b = ::in(m, c.wout[i].at - c.pos);
            M_b -= cross(r_cp_b, {to.tyre[i].x, 0.0, 0.0});
          }
        }
        c.spin[i] = max(c.spin[i], w_road);
        c.shaft_twist[i] = 0.0;
      }
      c.diff_omega[di] = max(c.diff_omega[di], w_road);
      c.engine_omega = min(c.engine_omega, w_cut);
      c.limiter_cut = 0.0;
      c.throttle_eff = max(c.throttle_eff, in.throttle);
    }
  }
}

void drift_after(const CarDef &def, CarState &c, FunState &f, const SimInput &in, SimFun &o) {
  (void)def; (void)in;
  DriftState &d = f.drift;
  // Wall collision during drift cancels charge with no boost
  if ((int)(d.phase + 0.5) == 3) {
    const int slot = fun_slot(c);
    const SimEvent *ev = sim_events();
    const int nev = sim_event_count();
    for (int k = 0; k < nev; k++) {
      if ((int)floor(ev[k].car + 0.5) == slot && (int)floor(ev[k].other + 0.5) == -1 && ev[k].speed > 1.2) {
        d.phase = 4.0;
        d.side = 0.0;
        d.exit_t = 0.0;
        d.exit_lat = 0.0;
        d.charge = 0.0;
        d.level = 0.0;
        d.air_time = 0.0;
        break;
      }
    }
  }

  const int ph = (int)(d.phase + 0.5);
  o.drift  = (ph == 3) ? d.side : 0.0;
  o.angle  = d.angle;
  o.hop    = (ph == 1) ? d.hop_h : 0.0;
  o.charge = (ph == 3) ? d.charge : 0.0;
  o.level  = (ph == 3) ? d.level : 0.0;
  o.push   = (f.boost.left > 0.0) ? d.boost_push : 0.0;
}
