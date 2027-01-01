// Car loader: parses disc CARS/VEHICLEPHYSICS/*.TXT and applies published real-car specifications.
// Disc collision boxes are kept (what one sees is what one hits); real physics dimensions win over arcade disc values.
#include "car.h"

static inline char lowc(char c) { return (c >= 'A' && c <= 'Z') ? (char)(c + 32) : c; }

static bool starts_ci(const char *s, int slen, const char *prefix) {
  int i = 0;
  while (prefix[i]) {
    if (i >= slen || lowc(s[i]) != lowc(prefix[i])) return false;
    i++;
  }
  return true;
}

static bool eq_key(const char *a, int alen, const char *b) {
  int i = 0;
  while (b[i]) {
    if (i >= alen || a[i] != b[i]) return false;
    i++;
  }
  return i == alen;
}

static f64 parse_f64(const char *&p, const char *end) {
  while (p < end && (*p == ' ' || *p == '\t')) p++;
  f64 sgn = 1.0;
  if (p < end && (*p == '-' || *p == '+')) { if (*p == '-') sgn = -1.0; p++; }
  f64 v = 0.0;
  while (p < end && *p >= '0' && *p <= '9') { v = v * 10.0 + (*p - '0'); p++; }
  if (p < end && *p == '.') {
    p++;
    f64 mul = 0.1;
    while (p < end && *p >= '0' && *p <= '9') { v += (*p - '0') * mul; mul *= 0.1; p++; }
  }
  if (p < end && (*p == 'e' || *p == 'E')) {
    p++;
    int esgn = 1, e = 0;
    if (p < end && (*p == '-' || *p == '+')) { if (*p == '-') esgn = -1; p++; }
    while (p < end && *p >= '0' && *p <= '9') { e = e * 10 + (*p - '0'); p++; }
    f64 base = esgn > 0 ? 10.0 : 0.1;
    while (e-- > 0) v *= base;
  }
  return sgn * v;
}

struct DiscPhys {
  char car_name[48] = {};
  int car_name_len = 0;
  f64 mass = 1100;
  V3 inertia_dim = {4.2, 1.9, 1.2};
  V3 cm_off = {0, 0, 0.12};
  f64 df_f = 400, df_r = 400, wind_res = 0.30;
  V3 box_min = {-2.1, -0.95, 0.15}, box_max = {2.1, 0.95, 1.10};
  f64 fuel_cap = 90, max_steer = 30;
  f64 r_f = 0.31, w_f = 0.27, r_r = 0.32, w_r = 0.33;
  f64 camb_f = 3.0, camb_r = 1.5;
  f64 stiff_f = 15, stiff_r = 15, arb_f = 5, arb_r = 5;
  f64 rc_f = 0.05, rc_r = 0.05;
  f64 up_f = 0.04, lo_f = -0.04, up_r = 0.04, lo_r = -0.04;
  int n_gears = 6;
  f64 max_rpm = 8000, idle_rpm = 1000, max_torque = 500, final_drive = 2.5;
  f64 gear[8] = {-3.5, 3.1, 2.1, 1.5, 1.2, 0.98, 0.82, 0.72};
  f64 tcurve[32];
  bool has_tcurve = false;
  bool has_spin_dir = false;
  f64 spin_dir = -1.0;
};

static void parse_disc(const char *txt, int len, DiscPhys &d) {
  for (int i = 0; i < 32; i++) d.tcurve[i] = 0.85;
  if (!txt || len <= 0) return;
  const char *p = txt, *end = txt + len;
  while (p < end) {
    while (p < end && (*p == ' ' || *p == '\t' || *p == '\r' || *p == '\n')) p++;
    if (p >= end) break;
    const char *ks = p;
    while (p < end && *p != ' ' && *p != '\t' && *p != '\r' && *p != '\n') p++;
    int kl = (int)(p - ks);
    const char *le = p;
    while (le < end && *le != '\r' && *le != '\n') le++;

    if (eq_key(ks, kl, "carName")) {
      while (p < le && (*p == ' ' || *p == '\t')) p++;
      if (p < le && *p == '"') {
        p++;
        int n = 0;
        while (p < le && *p != '"' && n < 47) d.car_name[n++] = *p++;
        d.car_name[n] = 0;
        d.car_name_len = n;
      }
    } else if (eq_key(ks, kl, "mass")) d.mass = parse_f64(p, le);
    else if (eq_key(ks, kl, "inertiaDimensions")) { d.inertia_dim.x = parse_f64(p, le); d.inertia_dim.y = parse_f64(p, le); d.inertia_dim.z = parse_f64(p, le); }
    else if (eq_key(ks, kl, "centreMassOffset")) { d.cm_off.x = parse_f64(p, le); d.cm_off.y = parse_f64(p, le); d.cm_off.z = parse_f64(p, le); }
    else if (eq_key(ks, kl, "downForceFront")) d.df_f = parse_f64(p, le);
    else if (eq_key(ks, kl, "downForceRear")) d.df_r = parse_f64(p, le);
    else if (eq_key(ks, kl, "windResistance")) d.wind_res = parse_f64(p, le);
    else if (eq_key(ks, kl, "collisionBoxMin")) { d.box_min.x = parse_f64(p, le); d.box_min.y = parse_f64(p, le); d.box_min.z = parse_f64(p, le); }
    else if (eq_key(ks, kl, "collisionBoxMax")) { d.box_max.x = parse_f64(p, le); d.box_max.y = parse_f64(p, le); d.box_max.z = parse_f64(p, le); }
    else if (eq_key(ks, kl, "fuelTankCapacity")) d.fuel_cap = parse_f64(p, le);
    else if (eq_key(ks, kl, "maxSteerAngle")) d.max_steer = parse_f64(p, le);
    else if (eq_key(ks, kl, "frontWheels.radius")) d.r_f = parse_f64(p, le);
    else if (eq_key(ks, kl, "frontWheels.width")) d.w_f = parse_f64(p, le);
    else if (eq_key(ks, kl, "frontWheels.camber")) d.camb_f = parse_f64(p, le);
    else if (eq_key(ks, kl, "rearWheels.radius")) d.r_r = parse_f64(p, le);
    else if (eq_key(ks, kl, "rearWheels.width")) d.w_r = parse_f64(p, le);
    else if (eq_key(ks, kl, "rearWheels.camber")) d.camb_r = parse_f64(p, le);
    else if (eq_key(ks, kl, "frontSuspensionStiffness")) d.stiff_f = parse_f64(p, le);
    else if (eq_key(ks, kl, "rearSuspensionStiffness")) d.stiff_r = parse_f64(p, le);
    else if (eq_key(ks, kl, "frontSuspensionRollBarStiffness")) d.arb_f = parse_f64(p, le);
    else if (eq_key(ks, kl, "rearSuspensionRollBarStiffness")) d.arb_r = parse_f64(p, le);
    else if (eq_key(ks, kl, "frontWheels.rollCentreHeight")) d.rc_f = parse_f64(p, le);
    else if (eq_key(ks, kl, "rearWheels.rollCentreHeight")) d.rc_r = parse_f64(p, le);
    else if (eq_key(ks, kl, "frontWheels.spring.upperLimit")) d.up_f = parse_f64(p, le);
    else if (eq_key(ks, kl, "frontWheels.spring.lowerLimit")) d.lo_f = parse_f64(p, le);
    else if (eq_key(ks, kl, "rearWheels.spring.upperLimit")) d.up_r = parse_f64(p, le);
    else if (eq_key(ks, kl, "rearWheels.spring.lowerLimit")) d.lo_r = parse_f64(p, le);
    else if (eq_key(ks, kl, "engine.nGears")) d.n_gears = (int)clamp(parse_f64(p, le), 1.0, 7.0);
    else if (eq_key(ks, kl, "engine.maxRPM")) d.max_rpm = parse_f64(p, le);
    else if (eq_key(ks, kl, "engine.idleVel")) d.idle_rpm = parse_f64(p, le);
    else if (eq_key(ks, kl, "engine.torqueCurve.maxTorque")) d.max_torque = parse_f64(p, le);
    else if (eq_key(ks, kl, "engine.finalDriveRatio")) d.final_drive = parse_f64(p, le);
    else if (eq_key(ks, kl, "engineSpinDir")) { d.spin_dir = parse_f64(p, le); d.has_spin_dir = true; }
    else if (kl > 27 && starts_ci(ks, kl, "engine.torqueCurve.aValues")) {
      const char *np = ks + 26;
      int idx = (int)parse_f64(np, ks + kl);
      if (idx >= 0 && idx < 32) { d.tcurve[idx] = parse_f64(p, le); d.has_tcurve = true; }
    } else if (kl > 18 && starts_ci(ks, kl, "engine.aGearRatios")) {
      const char *np = ks + 18;
      int idx = (int)parse_f64(np, ks + kl);
      if (idx >= 0 && idx < 8) d.gear[idx] = parse_f64(p, le);
    }
    p = le;
  }
}

static void build_aero_map(CarSpec &s, f64 clf0, f64 clr0, f64 cd0, f64 ge_gain, f64 pitch_gain, f64 h_stall, f64 hf_nom, f64 hr_nom) {
  s.aero_stall_h = h_stall;
  s.aero_hf[0] = max(0.005, h_stall * 0.5);
  s.aero_hf[1] = max(0.015, h_stall + 0.012);
  s.aero_hf[2] = max(s.aero_hf[1] + 0.015, hf_nom);
  s.aero_hf[3] = hf_nom + 0.060;

  s.aero_hr[0] = max(0.008, h_stall * 0.6);
  s.aero_hr[1] = max(0.020, h_stall + 0.015);
  s.aero_hr[2] = max(s.aero_hr[1] + 0.015, hr_nom);
  s.aero_hr[3] = hr_nom + 0.065;

  for (int iy = 0; iy < 4; iy++) {
    f64 hr = s.aero_hr[iy];
    for (int ix = 0; ix < 4; ix++) {
      f64 hf = s.aero_hf[ix];
      f64 h_avg = 0.5 * (hf + hr);
      f64 h_nom = 0.5 * (hf_nom + hr_nom);
      // Ground-effect suction increases as ride height lowers, then stalls smoothly below h_stall
      f64 stall = smooth(h_stall * 0.6, h_stall + 0.018, hf) * smooth(h_stall * 0.6, h_stall + 0.018, hr);
      f64 ge = 1.0 + ge_gain * ((h_nom + 0.04) / (h_avg + 0.04) - 1.0);
      f64 ge_eff = mix(0.65, max(0.7, ge), stall);
      // Rake (hr - hf) shifts downforce forward
      f64 drake = (hr - hf) - (hr_nom - hf_nom);
      f64 shift = clamp(pitch_gain * drake, -0.25, 0.25);
      f64 tot = (clf0 + clr0) * ge_eff;
      f64 bal = clamp((clf0 / max(clf0 + clr0, 1e-6)) + shift, 0.15, 0.70);
      int idx = iy * 4 + ix;
      s.aero_clf[idx] = tot * bal;
      s.aero_clr[idx] = tot * (1.0 - bal);
      // Drag increases slightly with higher downforce / rake
      s.aero_cd[idx]  = cd0 * (1.0 + 0.12 * max(0.0, ge_eff - 1.0) + 0.8 * abs(drake));
    }
  }
}

static void fill_torque_curve(CarSpec &s, int n, const f64 *rpms, const f64 *trqs, f64 na_frac) {
  for (int i = 0; i < 32; i++) {
    f64 r = s.rpm_cutoff * (i / 31.0);
    f64 t = trqs[0];
    if (r >= rpms[n - 1]) {
      t = trqs[n - 1];
    } else if (r > rpms[0]) {
      for (int k = 0; k < n - 1; k++) {
        if (r >= rpms[k] && r <= rpms[k + 1]) {
          t = mix(trqs[k], trqs[k + 1], (r - rpms[k]) / max(rpms[k + 1] - rpms[k], 1.0));
          break;
        }
      }
    }
    s.torque_wot[i] = t;
    s.torque_na[i]  = t * na_frac;
  }
}

static void init_common_gt(CarSpec &s) {
  s.mass_driver = 75.0;
  s.steer_ratio = 15.5;
  s.steer_max_wheel = 30.0 * (PI / 180.0);
  s.ackermann = 0.35;
  s.caster = 6.0 * (PI / 180.0);
  s.trail_offset = 0.005;
  s.scrub_radius = 0.015;
  s.kpi = 11.0 * (PI / 180.0);
  s.steer_k = 9000.0;
  s.steer_c = 160.0;
  s.steer_inertia = 0.06;

  s.aero_cy_beta = (sim_weather.style > 0.0) ? -0.35 : 0.55; // total dCy/dbeta = Cd + 2*cy_beta ~ 1.58/rad (Howell & Garry fastback)
  s.aero_cn_beta = (sim_weather.style > 0.0) ? -0.05 : -0.04; // rear wing endplates keep lateral CP slightly behind CG (weathercock stability)
  s.aero_yaw_df_loss = 0.60;
  s.aero_roll_df_loss = 0.40;
  s.aero_yaw_drag_gain = 0.35;
  s.aero_stall_depth = 0.0;

  s.throttle_exp = 1.10;
  s.engine_spin_dir = -1.0; // CW viewed from rear (+X forward) for standard longitudinal crank
  s.eng_fric[0] = 18.0; s.eng_fric[1] = 0.055; s.eng_fric[2] = 6e-5;
  s.bsfc = 7.6e-8;
  s.fuel_idle = 0.0005;

  s.drive_layout = DRIVE_RWD;
  s.diff_type = DIFF_SALISBURY;
  s.shift_type = SHIFT_H_MANUAL;
  s.clutch_mat = 0; // sintered/metallic multi-plate
  s.clutch_cap_j = 1800.0;
  s.final_drive_eff = 0.965;
  s.diff_inertia = 0.12;
  s.clutch_max = 1100.0;
  s.shift_cut_time = 0.15;
  s.shift_engage_time = 0.06;
  s.halfshaft_k = 16000.0;
  s.halfshaft_c = 85.0;
  s.diff_power_lock = 0.40;
  s.diff_coast_lock = 0.60;
  s.diff_preload = 60.0;
  s.diff_visc_c = 0.0;

  for (int i = 0; i < 8; i++) {
    s.gear_eff[i] = 0.96;
    s.gear_inertia[i] = 0.04;
  }

  s.brake_mat = BRAKE_STEEL;
  s.brake_max_torque = 10500.0;
  s.brake_bias = 0.58;
  s.handbrake_torque = 3200.0;
  s.rotor_cap[0] = 4300.0; s.rotor_cap[1] = 3400.0; // ~9.5 / 7.5 kg cast iron * 450 J/(kg K)
  s.rotor_area[0] = 0.24;  s.rotor_area[1] = 0.20;
  s.rotor_h0[0] = 14.0;    s.rotor_h0[1] = 13.0;
  s.rotor_hv[0] = 2.8;     s.rotor_hv[1] = 2.4;  // Limpert vented iron rotor (~120-140 W/m^2K @ 200 km/h)
  s.rotor_hw[0] = 1.2;     s.rotor_hw[1] = 1.0;
  s.rotor_emissivity = 0.68;

  // Reasonable suspension kinematics defaults
  AxleSpec &f = s.axle[0], &r = s.axle[1];
  f.unsprung_mass = 32; r.unsprung_mass = 38;
  f.wheel_inertia = 1.15; r.wheel_inertia = 1.40;
  f.ride_height = 0.075; r.ride_height = 0.090;
  f.tyre_radius = 0.325; f.tyre_rim = 0.229; f.tyre_width = 0.270; f.tyre_grip = 0.96; f.tyre_stiffness = 1.0; f.tyre_best_temp = 92; f.tyre_hardness = 0.45;
  r.tyre_radius = 0.340; r.tyre_rim = 0.229; r.tyre_width = 0.325; r.tyre_grip = 1.00; r.tyre_stiffness = 1.0; r.tyre_best_temp = 92; r.tyre_hardness = 0.45;

  f.camber0 = -3.2 * (PI / 180.0); f.camber1 = -0.35; f.camber2 = -2.0;
  f.toe0 = -0.05 * (PI / 180.0);   f.toe1 = 0.02;
  f.scrub1 = -0.08; f.recession1 = -0.05;
  f.rc_h0 = 0.055; f.rc_gain = -0.5;
  f.anti_dive = 0.20; f.anti_squat = 0.0;
  f.mr0 = 0.94; f.mr1 = 0.0;

  r.camber0 = -2.5 * (PI / 180.0); r.camber1 = -0.55; r.camber2 = -1.5;
  r.toe0 = +0.20 * (PI / 180.0);   r.toe1 = 0.04;
  r.scrub1 = -0.10; r.recession1 = 0.04;
  r.rc_h0 = 0.110; r.rc_gain = -0.4;
  r.anti_dive = 0.15; r.anti_squat = 0.32;
  r.mr0 = 0.93; r.mr1 = 0.0;

  f.travel_bump = 0.055; f.travel_droop = -0.060; f.bs_start = 0.032; f.bs_k1 = 350e3; f.bs_k3 = 4e8; f.bs_c = 3500; f.ds_k = 300e3; f.ds_c = 2500;
  r.travel_bump = 0.055; r.travel_droop = -0.060; r.bs_start = 0.032; r.bs_k1 = 420e3; r.bs_k3 = 4e8; r.bs_c = 4000; r.ds_k = 300e3; r.ds_c = 2500;
  f.spring_k = 135e3; f.spring_k2 = 0; f.arb_k = 30e3;
  r.spring_k = 180e3; r.spring_k2 = 0; r.arb_k = 28e3;
  f.damp_sb = 9800; f.damp_fb = 4200; f.damp_sr = 14000; f.damp_fr = 5800; f.damp_kb = 0.05; f.damp_kr = 0.05;
  r.damp_sb = 12200; r.damp_fb = 5200; r.damp_sr = 17500; r.damp_fr = 7200; r.damp_kb = 0.05; r.damp_kr = 0.05;
  if (sim_weather.style == 0.0) {
    // Caged steel GT chassis (~18,000 N m/deg = 1.03e6 N m/rad) & race monoball double-wishbone/strut compliance
    constexpr f64 D2R_KN = (PI / 180.0) * 1e-3;
    s.chassis_kt = 1.03e6;
    f.comp_camber_fy = 0.055 * D2R_KN; f.comp_toe_fy = -0.010 * D2R_KN; f.comp_toe_fx = -0.010 * D2R_KN;
    r.comp_camber_fy = 0.050 * D2R_KN; r.comp_toe_fy = +0.015 * D2R_KN; r.comp_toe_fx = +0.012 * D2R_KN;
  }
}

static void init_common_proto(CarSpec &s, bool carbon_brakes) {
  init_common_gt(s);
  s.steer_ratio = 12.5;
  s.steer_max_wheel = 25.0 * (PI / 180.0);
  s.ackermann = 0.15;
  s.caster = 5.5 * (PI / 180.0);
  s.steer_k = 12000.0;
  if (sim_weather.style == 0.0) {
    s.aero_cy_beta = 0.90;  // long sidepods / rear wing endplates -> larger side-force slope
    s.aero_cn_beta = -0.05; // rear wing/tail vertical area -> mild weathercock stability
    s.aero_stall_depth = 0.24; // underbody diffuser stall on ground-effect LMP/LMGTP
  }
  s.shift_type = SHIFT_SEQUENTIAL;
  s.clutch_mat = 1; // carbon-carbon multi-plate on modern LMP/LMGTP
  s.clutch_cap_j = 2400.0;
  s.shift_cut_time = 0.065;
  s.shift_engage_time = 0.025;
  s.halfshaft_k = (sim_weather.style > 0.0) ? 22000.0 : 24000.0;
  s.halfshaft_c = (sim_weather.style > 0.0) ? 100.0 : 105.0;
  s.diff_power_lock = 0.45;
  s.diff_coast_lock = 0.65;
  s.diff_preload = 80.0;

  if (carbon_brakes) {
    s.brake_mat = BRAKE_CARBON;
    s.brake_max_torque = 12500.0;
    s.brake_bias = 0.57;
    s.rotor_cap[0] = 2800.0; s.rotor_cap[1] = 2300.0; // carbon-carbon: lighter, higher specific heat
    s.rotor_emissivity = 0.82;
  } else {
    s.brake_mat = BRAKE_STEEL;
    s.brake_max_torque = 11500.0;
    s.brake_bias = 0.58;
  }

  AxleSpec &f = s.axle[0], &r = s.axle[1];
  f.unsprung_mass = 26; r.unsprung_mass = 30;
  f.wheel_inertia = 1.05; r.wheel_inertia = 1.25;
  f.ride_height = 0.045; r.ride_height = 0.060;
  f.tyre_radius = 0.325; f.tyre_rim = 0.229; f.tyre_width = 0.310; f.tyre_grip = 1.08; f.tyre_stiffness = 1.12; f.tyre_best_temp = 96; f.tyre_hardness = 0.40;
  r.tyre_radius = 0.345; r.tyre_rim = 0.229; r.tyre_width = 0.355; r.tyre_grip = 1.10; r.tyre_stiffness = 1.15; r.tyre_best_temp = 96; r.tyre_hardness = 0.40;

  f.camber0 = -2.8 * (PI / 180.0); f.camber1 = -0.65; f.camber2 = -1.0;
  r.camber0 = -2.0 * (PI / 180.0); r.camber1 = -0.55; r.camber2 = -1.0;
  f.rc_h0 = 0.040; r.rc_h0 = 0.065;
  f.anti_dive = 0.28; r.anti_squat = 0.35;
  f.mr0 = 0.85; r.mr0 = 0.85;
  f.travel_bump = 0.042; f.travel_droop = -0.045; f.bs_start = 0.022; f.bs_k1 = 600e3; f.bs_k3 = 8e8; f.bs_c = 5000;
  r.travel_bump = 0.045; r.travel_droop = -0.045; r.bs_start = 0.024; r.bs_k1 = 700e3; r.bs_k3 = 8e8; r.bs_c = 5500;
  f.spring_k = 330e3; r.spring_k = 380e3; // wheel rates ~240 / 275 kN/m
  f.arb_k = 55e3; r.arb_k = 45e3;
  f.damp_sb = 16000; f.damp_fb = 6500; f.damp_sr = 22000; f.damp_fr = 9000; f.damp_kb = 0.04; f.damp_kr = 0.04;
  r.damp_sb = 18000; r.damp_fb = 7200; r.damp_sr = 25000; r.damp_fr = 10000; r.damp_kb = 0.04; r.damp_kr = 0.04;
  if (sim_weather.style == 0.0) {
    // Carbon monocoque (~38,000 N m/deg = 2.18e6 N m/rad), billet wishbone compliance, Ohlins/Sachs digressive valving
    constexpr f64 D2R_KN = (PI / 180.0) * 1e-3;
    s.chassis_kt = 2.18e6;
    f.comp_camber_fy = 0.030 * D2R_KN; f.comp_toe_fy = -0.006 * D2R_KN; f.comp_toe_fx = -0.006 * D2R_KN;
    r.comp_camber_fy = 0.030 * D2R_KN; r.comp_toe_fy = +0.008 * D2R_KN; r.comp_toe_fx = +0.006 * D2R_KN;
    f.damp_sb = 16800; f.damp_fb = 6000; f.damp_sr = 23000; f.damp_fr = 8200; f.damp_kb = 0.036; f.damp_kr = 0.036;
    r.damp_sb = 18800; r.damp_fb = 6800; r.damp_sr = 26000; r.damp_fr = 9400; r.damp_kb = 0.036; r.damp_kr = 0.036;
  }
}

static void setup_porsche_993_gt2(CarSpec &s, const char *name, int nlen, f64 trim) {
  // 1998 Porsche 911 GT2 (993) GT2 R — Roock Racing #64 reference car (and Konrad/Larbre siblings).
  // Sources: ACO/FIA GT2 1998 regs (1150 kg empty, 100 L fuel cell, dual ~33.8 mm restrictors),
  // Porsche 993 factory dimensions (2272 mm WB, widened GT2 R tracks 1520/1590 mm), M64/82 3.6L TT (~480 bhp / 655 Nm),
  // G50/54 6-sp close-ratio + 3.444 FD, ZF 40/60% plate LSD, Racing Sports Cars 1998 Le Mans (#64: 4:06.205, ~285 km/h) & Suzuka (2:08.5-2:09.1).
  init_common_gt(s);
  s.mass_dry = 1150.0;
  s.fuel_cap = 75.0; // 100 L * 0.75 kg/L
  s.fuel_pos = {+0.80, 0.0, 0.35}; // FT3 100L race cell behind front strut towers (inside wheelbase)
  f64 wb = 2.272;
  s.axle[0].x = +0.5 * wb;
  s.axle[1].x = -0.5 * wb;
  s.axle[0].track = 1.520;
  s.axle[1].track = 1.590;
  // Static weight dist 40.0/60.0 F/R at half fuel (37.5 kg) accounting for 140 kg unsprung mass (CG -0.097 m)
  // -> dry sprung CG at -0.276 m (38.8% empty -> 41.2% full, 2.4% shift)
  s.cg_x = -0.276;
  s.cg_z = 0.440;
  s.inertia_sprung = {410.0, 1520.0, 1740.0};

  // Aero: trim 0 = Le Mans low drag (Cd 0.455, Cl 0.58, ~292 km/h), trim 1 = Suzuka high DF (Cd 0.485, Cl 0.80 real ~305 kg @ 200 km/h)
  s.aero_area = 2.02;
  s.aero_drag_z = 0.52;
  f64 cd0 = mix(0.455, 0.485, trim);
  f64 cl_tot = mix(0.58, sim_weather.style > 0.0 ? 0.98 : 0.80, trim);
  f64 bal_f = mix(0.40, 0.43, trim);
  build_aero_map(s, cl_tot * bal_f, cl_tot * (1.0 - bal_f), cd0, 0.25, 1.25, 0.028, 0.075, 0.090);

  // 993 GT2 endurance springs (2.9 / 2.55 Hz wheel rates), MacPherson strut anti-dive (~10%), rear-biased roll balance
  s.axle[0].spring_k = 115e3; s.axle[0].mr0 = 0.92;
  s.axle[1].spring_k = 152e3; s.axle[1].mr0 = 0.90;
  s.axle[0].anti_dive = 0.10; s.axle[1].anti_dive = 0.08;
  s.axle[0].arb_k = 24e3;
  s.axle[1].arb_k = 40e3;
  s.axle[1].toe0 = 0.14 * (PI / 180.0);
  if (sim_weather.style == 0.0) {
    // 993 GT2 caged unibody (~20,000 N m/deg), monoball strut front + LSA Weissach rear toe-in under braking/Fy, Bilstein dampers
    constexpr f64 D2R_KN = (PI / 180.0) * 1e-3;
    s.chassis_kt = 1.15e6;
    s.axle[0].comp_camber_fy = 0.065 * D2R_KN; s.axle[0].comp_toe_fy = -0.010 * D2R_KN; s.axle[0].comp_toe_fx = -0.012 * D2R_KN;
    s.axle[1].comp_camber_fy = 0.048 * D2R_KN; s.axle[1].comp_toe_fy = +0.022 * D2R_KN; s.axle[1].comp_toe_fx = +0.020 * D2R_KN;
    s.axle[0].damp_sb = 9600;  s.axle[0].damp_fb = 4000; s.axle[0].damp_sr = 13800; s.axle[0].damp_fr = 5600; s.axle[0].damp_kb = 0.052; s.axle[0].damp_kr = 0.050;
    s.axle[1].damp_sb = 12600; s.axle[1].damp_fb = 5000; s.axle[1].damp_sr = 18200; s.axle[1].damp_fr = 7200; s.axle[1].damp_kb = 0.048; s.axle[1].damp_kr = 0.045;
  }
  s.diff_power_lock = 0.40;
  s.diff_coast_lock = 0.45;
  s.eng_fric[0] = 28.0; s.eng_fric[1] = 0.095; s.eng_fric[2] = 1.1e-4;

  // M64/82 3.6L twin-turbo flat-six with dual 33.8 mm restrictors (peak 358 kW / 480 bhp @ 5800-6000 rpm, 655 Nm @ 4500 rpm)
  s.rpm_idle = 950.0;
  s.rpm_redline = 7000.0;
  s.rpm_cutoff = 7200.0;
  s.rpm_cutoff_hyst = 160.0;
  s.engine_inertia = 0.22;
  s.turbo_max_boost = 1.05;
  s.turbo_rpm_lo = 2300.0;
  s.turbo_rpm_hi = 4300.0;
  s.turbo_tau_spool = 0.35;
  s.turbo_tau_bov = 0.08;
  s.bsfc = (sim_weather.style > 0.0) ? 8.0e-8 : 9.0e-8; // ~324 g/kWh rich race turbo (~7.5 L/lap at Le Mans)

  // Minor team tune differences reflected on disc (Larbre #72 / Konrad #70 slightly higher top-end)
  f64 t_scale = 1.0;
  if (starts_ci(name, nlen, "porsche72")) t_scale = 1.02;
  else if (starts_ci(name, nlen, "porsche70") || starts_ci(name, nlen, "porsche73")) t_scale = 1.01;

  static const f64 rpms[16] = {0, 1000, 2000, 2500, 3000, 3500, 4000, 4500, 5000, 5500, 5800, 6000, 6200, 6500, 6800, 7200};
  f64 trqs[16] =              {160, 220, 310,  400,  510,  595,  640,  655,  645,  615,  590,  570,  548,  505,  455,  370};
  for (int i = 0; i < 16; i++) trqs[i] *= t_scale;
  fill_torque_curve(s, 16, rpms, trqs, 0.48);

  // G50/54 6-speed Motorsport close-ratio; taller 5th/6th at low trim (Le Mans)
  s.num_gears = 6;
  s.gear_ratio[0] = -3.40;
  s.gear_ratio[1] = 3.15;
  s.gear_ratio[2] = 2.00;
  s.gear_ratio[3] = 1.48;
  s.gear_ratio[4] = 1.18;
  s.gear_ratio[5] = mix(0.94, 0.98, trim);
  s.gear_ratio[6] = mix(0.80, 0.85, trim);
  s.final_drive = 3.444;
  s.shift_up_rpm = 6650.0;
  s.shift_down_rpm = 4100.0;
}

static void setup_viper_gtsr(CarSpec &s, bool chamberlain, f64 trim) {
  // 1998-99 Chrysler Viper GTS-R (ORECA: 600 bhp / 447 kW, 304 km/h LM; Chamberlain privateer: ~575 bhp / 429 kW, ~298 km/h LM), 1150 kg, 2.443 m WB.
  init_common_gt(s);
  s.mass_dry = 1150.0;
  s.fuel_cap = 75.0;
  s.fuel_pos = {-0.85, 0.0, 0.35};
  f64 wb = 2.443;
  s.axle[0].x = +0.5 * wb; s.axle[1].x = -0.5 * wb;
  s.axle[0].track = 1.560; s.axle[1].track = 1.600;
  s.cg_x = +0.05; s.cg_z = 0.44;
  s.inertia_sprung = {430, 1750, 1960};
  s.aero_area = 2.08; s.aero_drag_z = 0.50;
  f64 cd_lm = (sim_weather.style > 0.0) ? 0.49 : 0.510;
  build_aero_map(s, mix(0.24, 0.38, trim), mix(0.36, 0.54, trim), mix(cd_lm, 0.54, trim), 0.28, 0.85, 0.028, 0.075, 0.088);
  s.rpm_idle = 850; s.rpm_redline = 6000; s.rpm_cutoff = 6200; s.rpm_cutoff_hyst = 150;
  s.engine_inertia = 0.32;
  s.turbo_max_boost = 0.0;
  s.bsfc = (sim_weather.style > 0.0) ? 7.4e-8 : 8.2e-8; // ~295 g/kWh 8.0L V10 (~8.2 L/lap at Le Mans)
  if (sim_weather.style == 0.0) { s.eng_fric[0] = 44.0; s.eng_fric[1] = 0.145; s.eng_fric[2] = 1.5e-4; }
  static const f64 rpms[11] = {0, 1000, 2000, 3000, 3800, 4400, 5000, 5400, 5700, 6000, 6200};
  static const f64 trqs_arc[11] = {380, 520, 660, 760, 810, 815, 785, 750, 710, 650, 580};
  static const f64 trqs_real[11] = {390, 535, 675, 775, 815, 820, 795, 770, 748, 695, 620}; // 447 kW (600 bhp) @ 5700 rpm
  f64 trqs[11];
  f64 sc = (sim_weather.style == 0.0 && chamberlain) ? 0.96 : 1.0;
  for (int i = 0; i < 11; i++) trqs[i] = (sim_weather.style > 0.0 ? trqs_arc[i] : trqs_real[i]) * sc;
  fill_torque_curve(s, 11, rpms, trqs, 1.0);
  s.num_gears = 6;
  s.gear_ratio[0] = -3.10; s.gear_ratio[1] = (sim_weather.style > 0.0) ? 2.66 : 2.82; s.gear_ratio[2] = (sim_weather.style > 0.0) ? 1.85 : 1.88; s.gear_ratio[3] = 1.42; s.gear_ratio[4] = 1.14; s.gear_ratio[5] = 0.94; s.gear_ratio[6] = mix(0.77, 0.82, trim);
  s.final_drive = 3.07;
  s.shift_up_rpm = 5850; s.shift_down_rpm = 3500;
  s.axle[0].spring_k = 185e3; s.axle[1].spring_k = 175e3;
  s.axle[0].arb_k = 42e3; s.axle[1].arb_k = 28e3;
  s.brake_bias = 0.62;
  if (sim_weather.style == 0.0) {
    // Viper GTS-R tubular/steel caged frame (~16,000 N m/deg), Borg-Warner T56 heavy-duty H-pattern & Penske/Koni damping
    s.chassis_kt = 0.92e6;
    s.shift_cut_time = 0.165; s.shift_engage_time = 0.065;
    s.halfshaft_k = 18500.0; s.halfshaft_c = 95.0;
    s.axle[0].damp_sb = 12400; s.axle[0].damp_fb = 5000; s.axle[0].damp_sr = 17200; s.axle[0].damp_fr = 6800; s.axle[0].damp_kb = 0.045; s.axle[0].damp_kr = 0.045;
    s.axle[1].damp_sb = 11200; s.axle[1].damp_fb = 4600; s.axle[1].damp_sr = 15800; s.axle[1].damp_fr = 6200; s.axle[1].damp_kb = 0.050; s.axle[1].damp_kr = 0.050;
  }
}

static void setup_gt2_v8(CarSpec &s, bool corvette, f64 trim) {
  // Marcos LM600 (1080 kg, 5.9L V8 403 kW / 540 bhp, ~293 km/h LM) & 1997 Agusta Callaway Corvette LM GT2 (1150 kg, 6.2L V8 385 kW / 516 bhp, ~288 km/h LM).
  init_common_gt(s);
  s.mass_dry = corvette ? 1150.0 : (sim_weather.style > 0.0 ? 1100.0 : 1080.0);
  s.fuel_cap = 75.0; s.fuel_pos = {-0.80, 0.0, 0.35};
  f64 wb = corvette ? 2.455 : 2.380;
  s.axle[0].x = +0.5 * wb; s.axle[1].x = -0.5 * wb;
  s.axle[0].track = 1.560; s.axle[1].track = 1.590;
  s.cg_x = +0.06; s.cg_z = 0.44;
  s.inertia_sprung = {420, 1680, 1880};
  s.aero_area = 2.02; s.aero_drag_z = 0.50;
  f64 cd_lm = (sim_weather.style > 0.0) ? 0.49 : (corvette ? 0.528 : 0.525);
  f64 cd_sz = (sim_weather.style > 0.0) ? 0.54 : 0.55;
  build_aero_map(s, mix(0.24, 0.38, trim), mix(0.36, 0.54, trim), mix(cd_lm, cd_sz, trim), 0.28, 0.85, 0.028, 0.075, 0.088);
  s.rpm_idle = 900; s.rpm_redline = 6400; s.rpm_cutoff = 6600; s.rpm_cutoff_hyst = 150;
  s.engine_inertia = 0.28; s.turbo_max_boost = 0.0;
  if (sim_weather.style == 0.0) { s.bsfc = 8.2e-8; s.eng_fric[0] = 36.0; s.eng_fric[1] = 0.120; s.eng_fric[2] = 1.2e-4; }
  static const f64 rpms[10] = {0, 1000, 2000, 3000, 4000, 4800, 5400, 5800, 6200, 6600};
  static const f64 trqs_base[10] = {300, 420, 550, 640, 695, 705, 675, 640, 585, 510};
  f64 trqs[10];
  f64 sc = (sim_weather.style > 0.0) ? 1.0 : (corvette ? 0.99 : 1.035); // 385 kW Agusta Corvette, 403 kW Marcos LM600
  for (int i = 0; i < 10; i++) trqs[i] = trqs_base[i] * sc;
  fill_torque_curve(s, 10, rpms, trqs, 1.0);
  s.num_gears = 6;
  s.gear_ratio[0] = -3.10; s.gear_ratio[1] = (sim_weather.style > 0.0) ? 2.75 : 2.82; s.gear_ratio[2] = 1.92; s.gear_ratio[3] = 1.46; s.gear_ratio[4] = 1.18; s.gear_ratio[5] = 0.96; s.gear_ratio[6] = mix(0.80, 0.85, trim);
  s.final_drive = 3.23;
  s.shift_up_rpm = 6200; s.shift_down_rpm = 3700;
  s.brake_bias = 0.61;
  if (sim_weather.style == 0.0) {
    s.chassis_kt = 0.95e6;
    s.axle[0].damp_sb = 11200; s.axle[0].damp_fb = 4500; s.axle[0].damp_sr = 15500; s.axle[0].damp_fr = 6200;
    s.axle[1].damp_sb = 10800; s.axle[1].damp_fb = 4400; s.axle[1].damp_sr = 15200; s.axle[1].damp_fr = 6000;
  }
}

static void setup_proto_modern(CarSpec &s, f64 mass, f64 wb, f64 tf, f64 tr, f64 cg_x, f64 peak_kw, f64 peak_trq, f64 rpm_red, f64 rpm_peak_p, bool turbo, f64 area, f64 vmax_lm, f64 cl_lm, f64 cl_sz, f64 cd_lm, f64 cd_sz, int n_gears, f64 trim) {
  init_common_proto(s, true);
  s.mass_dry = mass;
  s.fuel_cap = 67.5; // 90 L ACO prototype tank
  s.fuel_pos = {cg_x - 0.15, 0.0, 0.30};
  s.axle[0].x = +0.5 * wb; s.axle[1].x = -0.5 * wb;
  s.axle[0].track = tf; s.axle[1].track = tr;
  s.cg_x = cg_x; s.cg_z = 0.34;
  s.inertia_sprung = {320 * (mass / 900.0), 1320 * (mass / 900.0), 1520 * (mass / 900.0)};
  s.aero_area = area; s.aero_drag_z = 0.42;
  f64 cl = mix(cl_lm, cl_sz, trim), cd = mix(cd_lm, cd_sz, trim);
  build_aero_map(s, cl * 0.40, cl * 0.60, cd, 0.55, 1.40, 0.018, 0.045, 0.060);

  s.rpm_idle = rpm_red > 10000 ? 1800.0 : 1100.0;
  s.rpm_redline = rpm_red;
  s.rpm_cutoff = rpm_red + 300.0;
  s.rpm_cutoff_hyst = 180.0;
  s.engine_inertia = rpm_red > 10000 ? 0.14 : 0.20;
  if (turbo) {
    s.turbo_max_boost = 1.05; s.turbo_rpm_lo = 0.32 * rpm_red; s.turbo_rpm_hi = 0.58 * rpm_red;
    s.turbo_tau_spool = 0.28; s.turbo_tau_bov = 0.07; s.bsfc = (sim_weather.style > 0.0) ? 7.8e-8 : 9.1e-8;
    if (sim_weather.style == 0.0) { s.eng_fric[0] = 26.0; s.eng_fric[1] = 0.085; s.eng_fric[2] = 9.5e-5; }
  } else {
    s.turbo_max_boost = 0.0; s.bsfc = (sim_weather.style > 0.0) ? 7.0e-8 : 8.1e-8;
    if (sim_weather.style == 0.0) {
      if (rpm_red > 10000) { s.eng_fric[0] = 22.0; s.eng_fric[1] = 0.055; s.eng_fric[2] = 4.5e-5; }
      else                 { s.eng_fric[0] = 34.0; s.eng_fric[1] = 0.115; s.eng_fric[2] = 1.15e-4; }
    }
  }
  f64 trq_at_p = (peak_kw * 1000.0) / (rpm_peak_p * (PI / 30.0));
  if (sim_weather.style > 0.0) {
    f64 r0 = rpm_peak_p;
    f64 rpms[8] = {0, 0.15 * s.rpm_cutoff, 0.35 * s.rpm_cutoff, 0.55 * s.rpm_cutoff, 0.72 * s.rpm_cutoff, r0, rpm_red, s.rpm_cutoff};
    f64 trqs[8] = {0.35 * peak_trq, 0.50 * peak_trq, 0.78 * peak_trq, 0.96 * peak_trq, peak_trq, min(peak_trq, trq_at_p), 0.90 * trq_at_p, 0.78 * trq_at_p};
    for (int i = 1; i < 8; i++) if (rpms[i] <= rpms[i - 1]) rpms[i] = rpms[i - 1] + 100.0;
    fill_torque_curve(s, 8, rpms, trqs, turbo ? 0.45 : 1.0);
  } else {
    // True peak-power curve: peak_kw occurs at rpm_peak_p and rolls off cleanly toward redline (fixes +6..11% over-power bug)
    f64 r_pk_t = min(0.68 * rpm_red, rpm_peak_p - 700.0);
    f64 t_pk_t = min(peak_trq, (peak_kw * 1000.0) / (max(r_pk_t, 1000.0) * (PI / 30.0)));
    f64 t_red  = 0.95 * (peak_kw * 1000.0) / (rpm_red * (PI / 30.0));
    f64 t_cut  = 0.82 * (peak_kw * 1000.0) / (s.rpm_cutoff * (PI / 30.0));
    f64 rpms[8] = {0, 0.15 * rpm_red, 0.35 * rpm_red, 0.52 * rpm_red, r_pk_t, rpm_peak_p, rpm_red, s.rpm_cutoff};
    f64 trqs[8] = {0.36 * t_pk_t, 0.52 * t_pk_t, 0.80 * t_pk_t, 0.96 * t_pk_t, t_pk_t, min(t_pk_t, trq_at_p), min(trq_at_p, t_red), min(t_red, t_cut)};
    for (int i = 1; i < 8; i++) if (rpms[i] <= rpms[i - 1]) rpms[i] = rpms[i - 1] + 100.0;
    fill_torque_curve(s, 8, rpms, trqs, turbo ? 0.46 : 1.0);
  }

  // Gear top speed so Le Mans trim hits published speed trap near peak power / redline
  f64 v_top = mix(vmax_lm + 6.0, min(vmax_lm - 18.0, 305.0), trim) / 3.6;
  f64 r_wheel = s.axle[1].tyre_radius;
  f64 top_tot = (rpm_red * (PI / 30.0)) * r_wheel / v_top;
  f64 g1_tot = top_tot * 3.35;
  s.num_gears = n_gears;
  s.final_drive = 3.40;
  s.gear_ratio[0] = -3.40;
  for (int g = 1; g <= n_gears; g++) {
    f64 u = (f64)(g - 1) / max(n_gears - 1, 1);
    s.gear_ratio[g] = (g1_tot * pow(top_tot / g1_tot, u)) / s.final_drive;
  }
  s.shift_up_rpm = rpm_red * 0.96;
  s.shift_down_rpm = rpm_red * 0.60;
}

static void setup_group_c(CarSpec &s, f64 mass, f64 wb, f64 tf, f64 tr, f64 peak_kw, f64 peak_trq, f64 rpm_red, f64 rpm_peak_p, bool turbo, f64 vmax_lm, f64 cl_lm, f64 cl_sz, f64 cd_lm, f64 cd_sz, int n_gears, f64 trim, f64 g1_span = 3.10) {
  init_common_proto(s, false); // Group C 1984-93 steel/early carbon; XJR-9/C9/LC2 ran iron or early carbon
  if (sim_weather.style == 0.0) {
    s.aero_stall_depth = 0.30; // deep venturi tunnels of Group C stall harder at extreme compression
    // 1984-93 Group C monocoque (~30,000 N m/deg) & firmer fast-bump Bilstein/Koni era valving
    s.chassis_kt = 1.72e6;
    s.axle[0].damp_sb = 15500; s.axle[0].damp_fb = 7800; s.axle[0].damp_sr = 21000; s.axle[0].damp_fr = 10500; s.axle[0].damp_kb = 0.055; s.axle[0].damp_kr = 0.055;
    s.axle[1].damp_sb = 17500; s.axle[1].damp_fb = 8800; s.axle[1].damp_sr = 23500; s.axle[1].damp_fr = 11800; s.axle[1].damp_kb = 0.055; s.axle[1].damp_kr = 0.055;
  }
  s.shift_type = SHIFT_H_MANUAL;
  s.clutch_mat = 0; // Group C 1984-90 multi-plate sintered (Peugeot 905 overrides to sequential/carbon)
  s.clutch_cap_j = 2000.0;
  s.shift_cut_time = (sim_weather.style > 0.0) ? 0.14 : 0.115; // dog-ring H-pattern throw
  s.shift_engage_time = (sim_weather.style > 0.0) ? 0.05 : 0.042;
  if (sim_weather.style == 0.0) { s.halfshaft_k = 21000.0; s.halfshaft_c = 95.0; }
  s.mass_dry = mass;
  s.fuel_cap = 75.0; // 100 L Group C tank
  s.fuel_pos = {-0.15, 0.0, 0.30};
  s.axle[0].x = +0.5 * wb; s.axle[1].x = -0.5 * wb;
  s.axle[0].track = tf; s.axle[1].track = tr;
  s.cg_x = -0.18; s.cg_z = 0.33;
  s.inertia_sprung = {310, 1340, 1550};
  s.aero_area = 1.88; s.aero_drag_z = 0.40;
  f64 cl = mix(cl_lm, cl_sz, trim), cd = mix(cd_lm, cd_sz, trim);
  build_aero_map(s, cl * 0.38, cl * 0.62, cd, 0.65, 1.50, 0.016, 0.042, 0.056);

  s.rpm_idle = rpm_red > 10000 ? 2000.0 : 1000.0;
  s.rpm_redline = rpm_red;
  s.rpm_cutoff = rpm_red + 300.0;
  s.rpm_cutoff_hyst = 180.0;
  s.engine_inertia = rpm_red > 10000 ? 0.14 : 0.24;
  if (turbo) {
    s.turbo_max_boost = 1.25; s.turbo_rpm_lo = 0.35 * rpm_red; s.turbo_rpm_hi = 0.60 * rpm_red;
    s.turbo_tau_spool = 0.38; s.turbo_tau_bov = 0.08;
    if (sim_weather.style == 0.0) { s.bsfc = 8.4e-8; s.eng_fric[0] = 30.0; s.eng_fric[1] = 0.095; s.eng_fric[2] = 1.0e-4; }
  } else {
    s.turbo_max_boost = 0.0;
    if (sim_weather.style == 0.0) {
      s.bsfc = 7.8e-8;
      if (rpm_red > 10000) { s.eng_fric[0] = 20.0; s.eng_fric[1] = 0.048; s.eng_fric[2] = 3.8e-5; }
      else                 { s.eng_fric[0] = 40.0; s.eng_fric[1] = 0.130; s.eng_fric[2] = 1.3e-4; }
    }
  }
  f64 trq_at_p = (peak_kw * 1000.0) / (rpm_peak_p * (PI / 30.0));
  if (sim_weather.style > 0.0) {
    f64 rpms[8] = {0, 0.15 * s.rpm_cutoff, 0.35 * s.rpm_cutoff, 0.55 * s.rpm_cutoff, 0.72 * s.rpm_cutoff, rpm_peak_p, rpm_red, s.rpm_cutoff};
    f64 trqs[8] = {0.35 * peak_trq, 0.52 * peak_trq, 0.80 * peak_trq, 0.96 * peak_trq, peak_trq, min(peak_trq, trq_at_p), 0.92 * trq_at_p, 0.80 * trq_at_p};
    for (int i = 1; i < 8; i++) if (rpms[i] <= rpms[i - 1]) rpms[i] = rpms[i - 1] + 100.0;
    fill_torque_curve(s, 8, rpms, trqs, turbo ? 0.42 : 1.0);
  } else {
    f64 r_pk_t = min(0.68 * rpm_red, rpm_peak_p - 600.0);
    f64 t_pk_t = min(peak_trq, (peak_kw * 1000.0) / (max(r_pk_t, 1000.0) * (PI / 30.0)));
    f64 t_red  = 0.95 * (peak_kw * 1000.0) / (rpm_red * (PI / 30.0));
    f64 t_cut  = 0.82 * (peak_kw * 1000.0) / (s.rpm_cutoff * (PI / 30.0));
    f64 rpms[8] = {0, 0.15 * rpm_red, 0.35 * rpm_red, 0.52 * rpm_red, r_pk_t, rpm_peak_p, rpm_red, s.rpm_cutoff};
    f64 trqs[8] = {0.36 * t_pk_t, 0.54 * t_pk_t, 0.82 * t_pk_t, 0.96 * t_pk_t, t_pk_t, min(t_pk_t, trq_at_p), min(trq_at_p, t_red), min(t_red, t_cut)};
    for (int i = 1; i < 8; i++) if (rpms[i] <= rpms[i - 1]) rpms[i] = rpms[i - 1] + 100.0;
    fill_torque_curve(s, 8, rpms, trqs, turbo ? 0.44 : 1.0);
  }

  f64 v_top = mix(vmax_lm, 315.0, trim) / 3.6;
  f64 top_tot = (rpm_red * (PI / 30.0)) * s.axle[1].tyre_radius / v_top;
  f64 g1_tot = top_tot * g1_span;
  s.num_gears = n_gears;
  s.final_drive = 3.22;
  s.gear_ratio[0] = -3.20;
  for (int g = 1; g <= n_gears; g++) {
    f64 u = (f64)(g - 1) / max(n_gears - 1, 1);
    s.gear_ratio[g] = (g1_tot * pow(top_tot / g1_tot, u)) / s.final_drive;
  }
  s.shift_up_rpm = rpm_red * 0.96;
  s.shift_down_rpm = rpm_red * 0.58;
}

static void setup_gokart(CarSpec &s) {
  // 200cc 2-stroke shifter/racing kart (vertigo2): 100 kg kart + 75 kg driver = 175 kg, solid rear axle (DIFF_SPOOL).
  init_common_gt(s);
  s.mass_dry = 100.0;
  s.mass_driver = 75.0;
  s.fuel_cap = 6.0;
  s.fuel_pos = {0.10, 0.0, 0.20};
  s.axle[0].x = +0.52; s.axle[1].x = -0.52;
  s.axle[0].track = 0.86; s.axle[1].track = 0.92;
  s.cg_x = -0.06; s.cg_z = 0.26;
  s.inertia_sprung = {18, 36, 44};
  s.steer_ratio = 2.2; s.steer_max_wheel = 28.0 * (PI / 180.0); s.ackermann = 0.65;
  s.caster = 12.0 * (PI / 180.0); s.steer_k = 1800.0; s.steer_c = 40.0; s.steer_inertia = 0.02;

  s.aero_area = 0.65; s.aero_drag_z = 0.45;
  build_aero_map(s, 0.0, 0.0, 0.72, 0.0, 0.0, 0.015, 0.04, 0.04);

  s.rpm_idle = 2000; s.rpm_redline = 11500; s.rpm_cutoff = 12000; s.rpm_cutoff_hyst = 300;
  s.engine_inertia = 0.004; s.engine_spin_dir = 0.0; s.turbo_max_boost = 0.0;
  s.eng_fric[0] = 2.5; s.eng_fric[1] = 0.008; s.eng_fric[2] = 5e-6;
  static const f64 rpms[8] = {0, 2000, 4000, 6000, 8000, 9800, 11200, 12000};
  static const f64 trqs[8] = {6, 10, 16, 22, 26, 28, 25, 19}; // ~29 kW (39 bhp) shifter kart
  fill_torque_curve(s, 8, rpms, trqs, 1.0);

  s.diff_type = DIFF_SPOOL; // solid rear axle
  s.shift_type = SHIFT_SEQUENTIAL;
  s.shift_cut_time = 0.05; s.shift_engage_time = 0.02;
  s.clutch_max = 120.0;
  s.clutch_cap_j = 350.0;
  s.halfshaft_k = 5000.0; s.halfshaft_c = 40.0;
  s.diff_inertia = 0.02;
  s.num_gears = 6;
  if (sim_weather.style > 0.0) {
    s.gear_ratio[0] = -3.0; s.gear_ratio[1] = 2.60; s.gear_ratio[2] = 1.95; s.gear_ratio[3] = 1.55; s.gear_ratio[4] = 1.28; s.gear_ratio[5] = 1.08; s.gear_ratio[6] = 0.94;
  } else {
    s.gear_ratio[0] = -3.0; s.gear_ratio[1] = 3.15; s.gear_ratio[2] = 2.25; s.gear_ratio[3] = 1.72; s.gear_ratio[4] = 1.38; s.gear_ratio[5] = 1.13; s.gear_ratio[6] = 0.94;
  }
  s.final_drive = 3.20;
  s.shift_up_rpm = 11100; s.shift_down_rpm = 7200;

  s.brake_max_torque = 900.0; s.brake_bias = 0.45; s.handbrake_torque = 450.0;
  s.rotor_cap[0] = 600; s.rotor_cap[1] = 800; s.rotor_area[0] = 0.06; s.rotor_area[1] = 0.08;
  if (sim_weather.style == 0.0) {
    // Tubular steel kart frame (~1,800 N m/deg): frame torsion IS the roll suspension
    s.chassis_kt = 1.05e5;
    s.axle[0].comp_camber_fy = s.axle[0].comp_toe_fy = s.axle[0].comp_toe_fx = 0.0;
    s.axle[1].comp_camber_fy = s.axle[1].comp_toe_fy = s.axle[1].comp_toe_fx = 0.0;
  }

  for (int a = 0; a < 2; a++) {
    AxleSpec &ax = s.axle[a];
    ax.unsprung_mass = 6.0; ax.wheel_inertia = 0.14;
    ax.ride_height = 0.04;
    ax.tyre_radius = a == 0 ? 0.135 : 0.145;
    ax.tyre_rim = 0.065;
    ax.tyre_width = a == 0 ? 0.135 : 0.210;
    ax.tyre_grip = 0.88; ax.tyre_stiffness = 0.85; ax.tyre_best_temp = 70;
    ax.camber0 = a == 0 ? -1.5 * (PI / 180.0) : -0.5 * (PI / 180.0);
    ax.camber1 = 0; ax.camber2 = 0; ax.toe0 = 0; ax.toe1 = 0; ax.scrub1 = 0; ax.recession1 = 0;
    ax.rc_h0 = 0.03; ax.rc_gain = 0; ax.anti_dive = 0; ax.anti_squat = 0;
    ax.mr0 = 1.0; ax.mr1 = 0;
    ax.spring_k = 90e3; ax.arb_k = 20e3; // chassis flex equivalent
    ax.travel_bump = 0.015; ax.travel_droop = -0.015; ax.bs_start = 0.008; ax.bs_k1 = 220e3; ax.bs_k3 = 0; ax.bs_c = 1200;
    ax.ds_k = 180e3; ax.ds_c = 1000;
    ax.damp_sb = 1800; ax.damp_fb = 1200; ax.damp_sr = 2200; ax.damp_fr = 1500; ax.damp_kb = 0.05; ax.damp_kr = 0.05;
  }
}

static void setup_from_disc(CarSpec &s, const DiscPhys &d, f64 trim) {
  // Fallback converter from disc VEHICLEPHYSICS/*.TXT for any unknown car
  bool proto = d.mass < 1000.0 && d.mass > 600.0;
  if (proto) init_common_proto(s, true); else init_common_gt(s);
  s.mass_dry = clamp(d.mass, 100.0, 6000.0);
  s.fuel_cap = clamp(d.fuel_cap * 0.75, 5.0, 200.0);
  f64 wb = clamp(d.inertia_dim.x * 0.60, 1.0, 3.8);
  s.axle[0].x = +0.5 * wb; s.axle[1].x = -0.5 * wb;
  s.axle[0].track = clamp(d.inertia_dim.y * 0.82, 0.75, 2.0);
  s.axle[1].track = clamp(d.inertia_dim.y * 0.84, 0.75, 2.0);
  s.cg_x = clamp(d.cm_off.x, -0.5, 0.5);
  s.cg_z = proto ? 0.35 : 0.44;
  s.fuel_pos = {s.cg_x < -0.1 ? +0.9 : -0.4, 0.0, 0.32};
  s.inertia_sprung = {
    s.mass_dry * (sq(d.inertia_dim.y) + sq(d.inertia_dim.z)) / 14.0,
    s.mass_dry * (sq(d.inertia_dim.x) + sq(d.inertia_dim.z)) / 14.0,
    s.mass_dry * (sq(d.inertia_dim.x) + sq(d.inertia_dim.y)) / 14.0
  };
  s.axle[0].tyre_radius = clamp(d.r_f, 0.12, 0.55); s.axle[0].tyre_width = clamp(d.w_f, 0.12, 0.45);
  s.axle[1].tyre_radius = clamp(d.r_r, 0.12, 0.55); s.axle[1].tyre_width = clamp(d.w_r, 0.12, 0.45);
  s.aero_area = proto ? 1.85 : 2.00;
  s.aero_drag_z = proto ? 0.42 : 0.50;
  f64 cl = proto ? mix(1.5, 2.4, trim) : mix(0.6, 0.9, trim);
  f64 cd = clamp(d.wind_res * 1.45, 0.30, 0.70) * mix(0.95, 1.08, trim);
  build_aero_map(s, cl * 0.40, cl * 0.60, cd, proto ? 0.50 : 0.25, proto ? 1.2 : 0.8, proto ? 0.018 : 0.028, s.axle[0].ride_height, s.axle[1].ride_height);

  s.rpm_idle = clamp(d.idle_rpm, 700.0, 2500.0);
  s.rpm_redline = clamp(d.max_rpm * 0.92, 2500.0, 12500.0);
  s.rpm_cutoff = clamp(d.max_rpm, 3000.0, 13000.0);
  s.rpm_cutoff_hyst = 180.0;
  s.engine_inertia = proto ? 0.20 : 0.24;
  s.turbo_max_boost = 0.0;
  f64 t_peak = clamp(d.max_torque * 1.25, 25.0, 4500.0);
  for (int i = 0; i < 32; i++) {
    s.torque_wot[i] = t_peak * clamp(d.tcurve[i], 0.2, 1.2);
    s.torque_na[i] = s.torque_wot[i];
  }
  s.num_gears = d.n_gears;
  s.final_drive = clamp(d.final_drive * 1.45, 2.0, 4.5);
  s.gear_ratio[0] = -3.4;
  for (int g = 1; g <= s.num_gears; g++) s.gear_ratio[g] = clamp(d.gear[g] * 0.85, 0.6, 4.5);
  s.shift_up_rpm = s.rpm_redline * 0.95;
  s.shift_down_rpm = s.rpm_redline * 0.55;
}

// Arcade (SimWeather.style): what the original game does to its cars. Its tyres hold 2.1 times their load, half more than a slick of 1998, and it never lets a car lie on its side:
// so the masses lie low here, the car turns more readily, brakes can use the grip, and the turbo is there at once. All its cars press themselves to the road about equally: here a prototype still does it more than a GT, but not twice as much.
static void arcade(CarSpec &s, f64 k) {
  for (AxleSpec &a : s.axle) { a.tyre_grip *= 1.0 + 0.60 * k; a.arb_k *= 1.0 + 0.3 * k; a.spring_k *= 1.0 + 0.3 * k; a.damp_sb *= 1.0 + 0.15 * k; a.damp_sr *= 1.0 + 0.15 * k; }
  s.cg_z *= 1.0 - 0.42 * k; s.inertia_sprung.x *= 1.0 - 0.3 * k; s.inertia_sprung.y *= 1.0 - 0.2 * k; s.inertia_sprung.z *= 1.0 - 0.25 * k;
  const f64 press = 0.5 * 1.2 * sq(200.0 / 3.6) * s.aero_area * (s.aero_clf[10] + s.aero_clr[10]) / (max(100.0, s.mass_dry + s.mass_driver) * GRAVITY), wing = press > 0.5 ? (0.5 + 0.35 * (press - 0.5)) / press : 1.0; // (in g at 200 km/h)
  for (int i = 0; i < 16; i++) { s.aero_clf[i] *= 1.0 + (wing - 1.0) * k; s.aero_clr[i] *= 1.0 + (wing - 1.0) * k; }
  // its brakes: about 2 g, whatever the tyres could hold (measured in the original: 19 m from 100 km/h, 53 to 59 m from 170, 99 to 110 m from 250)
  s.brake_max_torque = mix(s.brake_max_torque, (press > 0.5 ? 2.1 : 1.95) * GRAVITY * (s.mass_dry + s.mass_driver + 50.0) * 0.5 * (s.axle[0].tyre_radius + s.axle[1].tyre_radius), k); s.turbo_tau_spool *= 1.0 - 0.8 * k;
}

bool car_load(CarDef &def, const char *txt, int len, const char *name, int name_len, f64 trim, f64 &default_fuel) {
  DiscPhys d;
  parse_disc(txt, len, d);
  CarSpec &s = def.spec;
  s = {};

  // Match real-car table by disc's physics carName/physicsName first (so file names like "bigtruck" or "vertigo2" never mislead),
  // falling back to CarModel only to disambiguate year/chassis variants that share a generic carName on the disc.
  const char *cn = d.car_name; int cl = d.car_name_len;
  const bool arc = sim_weather.style > 0.0;
  if (arc) {
    if (starts_ci(name, name_len, "porsche")) {
      setup_porsche_993_gt2(s, name, name_len, trim);
    } else if (starts_ci(name, name_len, "viper")) {
      setup_viper_gtsr(s, false, trim);
    } else if (starts_ci(name, name_len, "marcos")) {
      setup_gt2_v8(s, false, trim);
    } else if (starts_ci(name, name_len, "agusta")) {
      setup_gt2_v8(s, true, trim);
    } else if (starts_ci(name, name_len, "toyota") || starts_ci(name, name_len, "bigtruck")) {
      setup_proto_modern(s, 900, 2.800, 1.60, 1.64, -0.15, 447, 650, 8000, 6500, true, 1.85, 345, 1.85, 2.65, 0.375, 0.49, 6, trim);
    } else if (starts_ci(name, name_len, "bmw")) {
      setup_proto_modern(s, 900, 2.790, 1.65, 1.61, -0.12, 433, 670, 7800, 6500, false, 1.88, 336, 1.80, 2.60, 0.405, 0.51, 6, trim);
    } else if (starts_ci(name, name_len, "nissan22")) {
      setup_proto_modern(s, 900, 2.750, 1.65, 1.62, -0.14, 447, 650, 7800, 6500, false, 1.90, 326, 1.80, 2.55, 0.445, 0.54, 6, trim);
    } else if (starts_ci(name, name_len, "nissan13") || starts_ci(name, name_len, "courage")) {
      setup_proto_modern(s, 900, 2.710, 1.64, 1.60, -0.15, 418, 630, 7800, 6400, true, 1.88, 329, 1.75, 2.45, 0.415, 0.51, 6, trim);
    } else if (starts_ci(name, name_len, "nissan")) {
      setup_proto_modern(s, 1000, 2.720, 1.64, 1.60, -0.16, 477, 700, 7600, 6400, true, 1.95, 326, 1.70, 2.40, 0.460, 0.55, 6, trim);
    } else if (starts_ci(name, name_len, "mclaren")) {
      setup_proto_modern(s, 915, 2.718, 1.59, 1.56, -0.14, 447, 650, 7800, 6800, false, 1.92, 315, 1.60, 2.30, 0.490, 0.57, 6, trim);
    } else if (starts_ci(name, name_len, "mercedes")) {
      setup_proto_modern(s, 940, 2.670, 1.64, 1.60, -0.15, 447, 640, 7600, 6600, false, 1.92, 332, 1.75, 2.50, 0.420, 0.52, 6, trim);
    } else if (starts_ci(name, name_len, "audi9") || starts_ci(name, name_len, "audi10")) {
      setup_proto_modern(s, 900, 2.740, 1.64, 1.60, -0.14, 455, 700, 7400, 6200, true, 1.88, 331, 1.80, 2.55, 0.435, 0.53, 6, trim);
    } else if (starts_ci(name, name_len, "audi")) {
      setup_proto_modern(s, 900, 2.740, 1.64, 1.60, -0.14, 455, 700, 7400, 6200, true, 1.90, 328, 1.80, 2.55, 0.445, 0.54, 6, trim);
    } else if (starts_ci(name, name_len, "panoz44") || starts_ci(name, name_len, "panoz45")) {
      setup_proto_modern(s, 960, 2.700, 1.62, 1.58, 0.00, 447, 680, 7200, 6200, false, 1.98, 320, 1.60, 2.30, 0.460, 0.55, 6, trim);
    } else if (starts_ci(name, name_len, "panoz")) {
      setup_proto_modern(s, 900, 2.720, 1.66, 1.60, -0.04, 447, 680, 7200, 6200, false, 1.92, 333, 1.75, 2.50, 0.420, 0.52, 6, trim);
    } else if (starts_ci(name, name_len, "ferrari") || starts_ci(name, name_len, "pilot")) {
      setup_proto_modern(s, 900, 2.750, 1.64, 1.60, -0.15, 477, 450, 11200, 10600, false, 1.92, 322, 1.75, 2.50, 0.475, 0.56, 5, trim);
    } else if (starts_ci(name, name_len, "joest")) {
      setup_proto_modern(s, 900, 2.720, 1.63, 1.59, -0.16, 410, 620, 7800, 6600, true, 1.88, 319, 1.75, 2.50, 0.440, 0.53, 5, trim);
    } else if (starts_ci(name, name_len, "lola")) {
      setup_proto_modern(s, 900, 2.740, 1.65, 1.60, -0.14, 433, 670, 7200, 6200, false, 1.88, 331, 1.70, 2.45, 0.425, 0.52, 6, trim);
    } else if (starts_ci(name, name_len, "rileyscott")) {
      setup_proto_modern(s, 900, 2.740, 1.65, 1.60, -0.14, 433, 670, 7200, 6200, false, 1.92, 324, 1.70, 2.45, 0.445, 0.54, 6, trim);
    } else if (starts_ci(name, name_len, "lister")) {
      setup_proto_modern(s, 1100, 2.600, 1.66, 1.64, 0.00, 447, 760, 7200, 6000, false, 2.08, 306, 1.40, 2.10, 0.495, 0.57, 6, trim);
    } else if (starts_ci(name, name_len, "jaguar")) {
      setup_group_c(s, 880, 2.780, 1.50, 1.50, 560, 828, 7200, 6800, false, 392.0, 1.45, 2.70, 0.30, 0.65, 5, trim);
    } else if (starts_ci(name, name_len, "peugeot")) {
      setup_group_c(s, 750, 2.800, 1.62, 1.56, 485, 420, 12600, 12000, false, 348.0, 1.95, 3.10, 0.385, 0.62, 6, trim);
    } else if (starts_ci(name, name_len, "sauber")) {
      setup_group_c(s, 905, 2.700, 1.58, 1.50, 537, 810, 7000, 6500, true, 402.0, 1.40, 2.60, 0.285, 0.62, 5, trim);
    } else if (starts_ci(name, name_len, "lancia")) {
      setup_group_c(s, 850, 2.660, 1.62, 1.56, 507, 680, 8800, 8000, true, 366.0, 1.45, 2.55, 0.355, 0.60, 5, trim);
    } else if (starts_ci(name, name_len, "vertigo") || starts_ci(name, name_len, "gokart")) {
      setup_gokart(s);
    } else {
      setup_from_disc(s, d, trim);
    }
  } else if (starts_ci(cn, cl, "porsche 911") || starts_ci(name, name_len, "porsche")) {
    setup_porsche_993_gt2(s, name, name_len, trim);
  } else if (starts_ci(cn, cl, "viper") || starts_ci(name, name_len, "viper")) {
    bool chamb = starts_ci(cn, cl, "viper gts-r chamberlain") || starts_ci(name, name_len, "viper55") || starts_ci(name, name_len, "viper56");
    setup_viper_gtsr(s, chamb, trim);
  } else if (starts_ci(cn, cl, "marcos") || starts_ci(name, name_len, "marcos")) {
    setup_gt2_v8(s, false, trim);
  } else if (starts_ci(cn, cl, "agusta") || starts_ci(name, name_len, "agusta")) {
    setup_gt2_v8(s, true, trim);
  } else if (starts_ci(cn, cl, "toyota gt1") || starts_ci(name, name_len, "toyota")) {
    // 1998 GT-One (#28/#29 & Team Infogrames single-seater sharing TOYOTA.TXT: 447 kW, ~333 km/h LM) vs 1999 GT-One (#3 TOYOTA3.TXT: 455 kW, 350 km/h LM)
    bool lm99 = (d.max_torque >= 548.0) || starts_ci(name, name_len, "toyota3");
    if (lm99) setup_proto_modern(s, 900, 2.800, 1.60, 1.64, -0.15, 455, 660, 8000, 6600, true, 1.84, 351, 1.85, 2.65, 0.336, 0.48, 6, trim);
    else      setup_proto_modern(s, 900, 2.800, 1.60, 1.64, -0.15, 447, 650, 8000, 6500, true, 1.86, 336, 1.85, 2.65, 0.396, 0.49, 6, trim);
  } else if (starts_ci(cn, cl, "bmw") || starts_ci(name, name_len, "bmw")) {
    // 1999 BMW V12 LMR: 900 kg, 6.0L NA V12 580 bhp (433 kW), 1999 LM trap 341-342 km/h (#15 winner slight tune)
    f64 kw = (d.max_torque >= 553.0 || starts_ci(name, name_len, "bmw15")) ? 436.0 : 433.0;
    setup_proto_modern(s, 900, 2.790, 1.65, 1.61, -0.12, kw, 670, 7800, 6600, false, 1.86, 343, 1.80, 2.60, 0.347, 0.50, 6, trim);
  } else if (starts_ci(cn, cl, "nissan") || starts_ci(name, name_len, "nissan")) {
    if (starts_ci(name, name_len, "nissan22")) {
      // 1999 Nissan R391: 900 kg, 5.0L NA V8 600 bhp (447 kW), 1999 LM trap 336 km/h
      setup_proto_modern(s, 900, 2.750, 1.65, 1.62, -0.14, 447, 650, 7800, 6600, false, 1.88, 337, 1.80, 2.55, 0.376, 0.52, 6, trim);
    } else if (starts_ci(name, name_len, "nissan13")) {
      // 1999 Courage C52 Nissan: 900 kg, 3.5L TT V8 600 bhp (447 kW), 6-sp sequential, 1999 LM trap 331 km/h
      setup_proto_modern(s, 900, 2.710, 1.64, 1.60, -0.15, 447, 660, 7800, 6500, true, 1.88, 332, 1.75, 2.45, 0.394, 0.51, 6, trim);
    } else {
      // 1998 Nissan R390 GT1 (#30/#32/#33): 1000 kg, 3.5L TT V8 640 bhp (477 kW), 1998 LM trap 326 km/h
      f64 kw = (d.max_torque >= 533.0 || starts_ci(name, name_len, "nissan30")) ? 480.0 : 477.0;
      setup_proto_modern(s, 1000, 2.720, 1.64, 1.60, -0.16, kw, 700, 7600, 6500, true, 1.94, 327, 1.70, 2.40, 0.432, 0.54, 6, trim);
    }
  } else if (starts_ci(cn, cl, "courage") || starts_ci(name, name_len, "courage")) {
    if (starts_ci(name, name_len, "nissan13")) {
      // 1999 Courage C52 Nissan (carName="COURAGE"): 3.5L TT V8 600 bhp (447 kW), 6-sp, 331 km/h LM
      setup_proto_modern(s, 900, 2.710, 1.64, 1.60, -0.15, 447, 660, 7800, 6500, true, 1.88, 332, 1.75, 2.45, 0.394, 0.51, 6, trim);
    } else {
      // 1998 Courage C36 Porsche: 900 kg, 3.0L Porsche flat-6 TT 540 bhp (403 kW), 5-speed, ~324 km/h LM
      setup_proto_modern(s, 900, 2.710, 1.64, 1.60, -0.15, 403, 600, 7800, 6600, true, 1.88, 325, 1.70, 2.40, 0.383, 0.51, 5, trim);
    }
  } else if (starts_ci(cn, cl, "mclaren") || starts_ci(name, name_len, "mclaren")) {
    // 1997-98 McLaren F1 GTR Longtail: 915 kg, 6.0L NA V12 600 bhp (447 kW), 6-sp Xtrac sequential, 315 km/h LM
    f64 kw = (d.max_torque >= 530.0 || starts_ci(name, name_len, "mclaren40")) ? 450.0 : 447.0;
    setup_proto_modern(s, 915, 2.718, 1.59, 1.56, -0.14, kw, 650, 7800, 6800, false, 1.92, 316, 1.60, 2.30, 0.456, 0.56, 6, trim);
  } else if (starts_ci(cn, cl, "mercedes") || starts_ci(name, name_len, "mercedes")) {
    // 1998 Mercedes-Benz CLK-LM: 940 kg, 5.0L NA V8 600 bhp (447 kW), 1998 LM trap ~332 km/h
    setup_proto_modern(s, 940, 2.670, 1.64, 1.60, -0.15, 447, 640, 7600, 6600, false, 1.90, 333, 1.75, 2.50, 0.388, 0.51, 6, trim);
  } else if (starts_ci(cn, cl, "audi r8c") || starts_ci(name, name_len, "audi9") || starts_ci(name, name_len, "audi10")) {
    // 1999 Audi R8C (closed LMGTP): 900 kg, 3.6L TT V8 610 bhp (455 kW), 1999 LM trap 349 km/h
    setup_proto_modern(s, 900, 2.740, 1.64, 1.60, -0.14, 455, 700, 7400, 6200, true, 1.86, 349, 1.80, 2.55, 0.337, 0.50, 6, trim);
  } else if (starts_ci(cn, cl, "audi") || starts_ci(name, name_len, "audi")) {
    // 1999 Audi R8R (open LMP): 900 kg, 3.6L TT V8 610 bhp (455 kW), 1999 LM trap 335 km/h
    f64 kw = (d.max_torque >= 545.0 || starts_ci(name, name_len, "audi7")) ? 458.0 : 455.0;
    setup_proto_modern(s, 900, 2.740, 1.64, 1.60, -0.14, kw, 700, 7400, 6200, true, 1.88, 336, 1.80, 2.55, 0.388, 0.52, 6, trim);
  } else if (starts_ci(cn, cl, "panoz esperante") || starts_ci(name, name_len, "panoz44") || starts_ci(name, name_len, "panoz45")) {
    // 1998 Panoz Esperante GTR-1: 960 kg, front-mid 6.0L Ford V8 600 bhp (447 kW), 50/50 F/R, 1998 LM trap 320 km/h
    setup_proto_modern(s, 960, 2.700, 1.62, 1.58, 0.00, 447, 680, 7200, 6200, false, 1.96, 321, 1.60, 2.30, 0.426, 0.54, 6, trim);
    s.axle[0].damp_sb = 18000; s.axle[0].damp_sr = 24500; s.axle[1].damp_sb = 16500; s.axle[1].damp_sr = 22500;
  } else if (starts_ci(cn, cl, "panoz") || starts_ci(name, name_len, "panoz")) {
    // 1999 Panoz LMP-1 Roadster S: 900 kg, front-mid 6.0L Ford V8 600 bhp (447 kW), 1999 LM trap 339 km/h
    f64 kw = (d.max_torque >= 533.0 || starts_ci(name, name_len, "panoz11")) ? 450.0 : 447.0;
    setup_proto_modern(s, 900, 2.720, 1.66, 1.60, -0.04, kw, 680, 7200, 6200, false, 1.90, 340, 1.75, 2.50, 0.366, 0.51, 6, trim);
    s.axle[0].damp_sb = 18000; s.axle[0].damp_sr = 24500; s.axle[1].damp_sb = 16500; s.axle[1].damp_sr = 22500;
  } else if (starts_ci(cn, cl, "ferrari") || starts_ci(name, name_len, "ferrari")) {
    // 1999 Ferrari 333 SP (JMB): 885 kg, 4.0L NA V12 600 bhp (447 kW) @ 11000 rpm, 5-sp sequential, 1999 LM trap 328-331 km/h
    setup_proto_modern(s, 885, 2.750, 1.64, 1.60, -0.15, 447, 440, 11200, 10600, false, 1.90, 330, 1.75, 2.50, 0.398, 0.53, 5, trim);
  } else if (starts_ci(cn, cl, "pilot") || starts_ci(name, name_len, "pilot")) {
    // 1998 Ferrari 333 SP (Pilot Racing): 900 kg, 4.0L NA V12 570 bhp (425 kW), 5-sp sequential, 1998 LM trap 315 km/h
    setup_proto_modern(s, 900, 2.750, 1.64, 1.60, -0.15, 425, 425, 11200, 10600, false, 1.92, 318, 1.75, 2.50, 0.422, 0.55, 5, trim);
  } else if (starts_ci(cn, cl, "joest") || starts_ci(name, name_len, "joest")) {
    // 1997 TWR-Porsche WSC-95: 900 kg, 3.0L TT flat-6 550 bhp (410 kW), 5-sp, 1997 LM trap 320 km/h
    setup_proto_modern(s, 900, 2.720, 1.63, 1.59, -0.16, 410, 620, 7800, 6600, true, 1.88, 321, 1.75, 2.50, 0.405, 0.52, 5, trim);
  } else if (starts_ci(cn, cl, "kremer") || starts_ci(name, name_len, "lola")) {
    // 1999 Lola B98/10 (Kremer Racing): 900 kg, 6.0L Ford V8 600 bhp (447 kW), 6-sp, 1999 LM trap 335 km/h
    setup_proto_modern(s, 900, 2.740, 1.65, 1.60, -0.14, 447, 670, 7200, 6200, false, 1.88, 336, 1.70, 2.45, 0.381, 0.51, 6, trim);
  } else if (starts_ci(cn, cl, "riley") || starts_ci(name, name_len, "rileyscott")) {
    // 1999 Riley & Scott Mk III: 900 kg, 6.0L Ford V8 590 bhp (440 kW), 6-sp, 1999 LM trap 331 km/h
    setup_proto_modern(s, 900, 2.740, 1.65, 1.60, -0.14, 440, 660, 7200, 6200, false, 1.90, 332, 1.70, 2.45, 0.388, 0.52, 6, trim);
  } else if (starts_ci(cn, cl, "lister") || starts_ci(name, name_len, "lister")) {
    // 1997 Lister Storm GTL: 1100 kg, front-mid 7.0L Jaguar V12 600 bhp (447 kW), aluminium honeycomb GT1, steel brakes, 306 km/h LM
    setup_proto_modern(s, 1100, 2.600, 1.66, 1.64, +0.02, 447, 760, 7200, 6000, false, 2.06, 307, 1.35, 2.05, 0.464, 0.56, 6, trim);
    s.chassis_kt = 1.50e6; s.aero_stall_depth = 0.14;
    s.brake_mat = BRAKE_STEEL; s.rotor_cap[0] = 4300.0; s.rotor_cap[1] = 3400.0; s.rotor_emissivity = 0.68;
    s.axle[0].ride_height = 0.060; s.axle[1].ride_height = 0.072;
    s.axle[0].damp_sb = 15000; s.axle[0].damp_sr = 21000; s.axle[1].damp_sb = 14000; s.axle[1].damp_sr = 19500;
  } else if (starts_ci(cn, cl, "jaguar") || starts_ci(name, name_len, "jaguar")) {
    // 1988-89 Jaguar XJR-9 LM (TWR): 880 kg, 7.0L NA V12 750 bhp (560 kW) / 828 Nm, 5-sp, 394 km/h LM (Mulsanne's Corner)
    setup_group_c(s, 880, 2.780, 1.50, 1.50, 560, 828, 7200, 6800, false, 394.0, 1.45, 2.70, 0.278, 0.62, 5, trim, 3.15);
  } else if (starts_ci(cn, cl, "peugeot") || starts_ci(name, name_len, "peugeot")) {
    // 1993 Peugeot 905 Evo 1B: 750 kg, 3.5L NA V10 650 bhp (485 kW) @ 12500 rpm, 6-sp sequential, carbon brakes, 348 km/h LM
    setup_group_c(s, 750, 2.800, 1.62, 1.56, 485, 420, 12600, 12000, false, 351.0, 1.95, 3.10, 0.333, 0.59, 6, trim, 3.25);
    s.shift_type = SHIFT_SEQUENTIAL; s.shift_cut_time = 0.070; s.shift_engage_time = 0.025;
    s.clutch_mat = 1; s.clutch_cap_j = 2200.0;
    s.brake_mat = BRAKE_CARBON; s.rotor_cap[0] = 2800.0; s.rotor_cap[1] = 2300.0; s.rotor_emissivity = 0.82;
  } else if (starts_ci(cn, cl, "sauber") || starts_ci(name, name_len, "sauber")) {
    // 1989 Sauber-Mercedes C9: 905 kg, 5.0L TT V8 720 bhp (537 kW) / 810 Nm, 5-sp, 400 km/h LM
    setup_group_c(s, 905, 2.700, 1.58, 1.50, 537, 810, 7000, 6500, true, 402.0, 1.40, 2.60, 0.252, 0.59, 5, trim, 3.25);
  } else if (starts_ci(cn, cl, "lancia") || starts_ci(name, name_len, "lancia")) {
    // 1984 Lancia LC2: 850 kg, 3.0L TT Ferrari V8 680 bhp (507 kW) / 680 Nm, 5-sp, 365 km/h LM
    setup_group_c(s, 850, 2.660, 1.62, 1.56, 507, 680, 8800, 8000, true, 366.0, 1.45, 2.55, 0.318, 0.58, 5, trim, 3.55);
    s.turbo_rpm_lo = 0.25 * 8800.0; s.turbo_rpm_hi = 0.52 * 8800.0; s.turbo_tau_spool = 0.28;
  } else if (starts_ci(cn, cl, "go kart") || starts_ci(name, name_len, "vertigo") || starts_ci(name, name_len, "gokart")) {
    setup_gokart(s);
  } else {
    setup_from_disc(s, d, trim);
  }

  // Always keep disc collision box (what one sees is what one hits — DECISIONS.md)
  s.box_min = d.box_min;
  s.box_max = d.box_max;
  if (d.has_spin_dir) s.engine_spin_dir = d.spin_dir;
  if (sim_weather.style > 0.0) arcade(s, clamp(sim_weather.style, 0.0, 1.0));

  // Compute design static corner loads (at 25 kg or half-tank design fuel) and static tyre hub heights
  f64 m_fuel_des = min(25.0, 0.5 * s.fuel_cap);
  f64 m_dry_tot = s.mass_dry + s.mass_driver;
  f64 m_tot = m_dry_tot + m_fuel_des;
  f64 cg_x_des = (s.cg_x * m_dry_tot + s.fuel_pos.x * m_fuel_des) / m_tot;
  f64 wb = max(0.5, s.axle[0].x - s.axle[1].x);
  f64 frac_f = clamp((cg_x_des - s.axle[1].x) / wb, 0.15, 0.85);
  f64 fz_corner[2] = { 0.5 * m_tot * GRAVITY * frac_f, 0.5 * m_tot * GRAVITY * (1.0 - frac_f) };

  for (int a = 0; a < 2; a++) {
    AxleSpec &ax = s.axle[a];
    s.static_load[a] = max(50.0, fz_corner[a] - ax.unsprung_mass * GRAVITY);
    SimTyreSize ts;
    ts.radius = ax.tyre_radius;
    ts.rim = ax.tyre_rim;
    ts.width = ax.tyre_width;
    ts.load = max(fz_corner[a] * 1.25, 400.0);
    ts.grip = ax.tyre_grip;
    ts.stiffness = ax.tyre_stiffness;
    ts.best_temp = ax.tyre_best_temp;
    ts.hardness = ax.tyre_hardness;
    sim_tyre_make(def.tyre[a], ts);
    // Estimate static tyre deflection so travel = 0 corresponds to design ride height on flat ground
    f64 kz_est = 230000.0 * ts.stiffness * pow(max(ts.width, 0.1) / 0.30, 0.7) * pow(ts.load / 3500.0, 0.3);
    f64 rho0 = clamp(fz_corner[a] / max(kz_est, 20000.0), 0.002, 0.045);
    ax.hub_z0 = max(ax.tyre_rim + 0.01, ax.tyre_radius - rho0);
  }

  s.tan_caster = tan(s.caster);
  s.sin_kpi = sin(s.kpi);
  s.aero_side_z = s.cg_z + 0.14;
  f64 p_peak = 0.0;
  for (int i = 0; i < 32; i++) p_peak = max(p_peak, s.torque_wot[i] * (s.rpm_cutoff * (i / 31.0) * (PI / 30.0)));
  s.eng_peak_power = max(p_peak, 15000.0);
  default_fuel = s.fuel_cap;
  def.loaded = 1;
  return true;
}

bool sim_car_facts(int slot, SimCarFacts &out) {
  const CarDef *def = car_def_at(slot);
  if (!def) return false;
  const CarSpec &s = def->spec;
  out = {};
  out.wheelbase = s.axle[0].x - s.axle[1].x;
  out.width = max(s.box_max.y - s.box_min.y, max(s.axle[0].track, s.axle[1].track));
  out.length = s.box_max.x - s.box_min.x;
  out.lock = s.steer_max_wheel;
  out.mass = s.mass_dry + s.mass_driver;

  f64 p_max = 0.0;
  for (int i = 0; i < 32; i++) {
    f64 w = s.rpm_cutoff * (i / 31.0) * (PI / 30.0);
    p_max = max(p_max, s.torque_wot[i] * w);
  }
  out.power = p_max;

  // Nominal ride-height aero coefficients sit at grid index (2, 2) = 10
  f64 clf = s.aero_clf[10], clr = s.aero_clr[10], cd = s.aero_cd[10];
  f64 q1 = 0.5 * sim_weather.density * s.aero_area;
  out.downforce = q1 * (clf + clr);
  out.downforce_front = (clf + clr > 1e-9) ? (clf / (clf + clr)) : 0.5;
  out.drag = q1 * cd;
  out.grip = 0.5 * (s.axle[0].tyre_grip + s.axle[1].tyre_grip) * 1.62;
  out.brake = s.brake_max_torque;
  out.gears = s.num_gears;

  // Optimal upshift speed for each gear g: where gear g+1 pulls more wheel torque than gear g (capped at redline)
  f64 r_drv = (s.drive_layout == DRIVE_FWD) ? s.axle[0].hub_z0 : s.axle[1].hub_z0;
  for (int g = 1; g < s.num_gears && g < 8; g++) {
    f64 rg = s.gear_ratio[g] * s.final_drive;
    f64 rn = s.gear_ratio[g + 1] * s.final_drive;
    f64 v_red = (s.rpm_redline * (PI / 30.0)) * r_drv / max(rg, 0.1);
    f64 v_best = v_red;
    for (int k = 1; k <= 80; k++) {
      f64 v = v_red * (0.55 + 0.45 * (k / 80.0));
      f64 rpm_g = (v / r_drv) * rg * (30.0 / PI);
      f64 rpm_n = (v / r_drv) * rn * (30.0 / PI);
      f64 f_g = drive_torque_wot(s, rpm_g, s.turbo_max_boost) * rg;
      f64 f_n = drive_torque_wot(s, rpm_n, s.turbo_max_boost) * rn;
      if (f_n >= f_g) { v_best = v; break; }
    }
    out.up_speed[g] = v_best;
  }
  return true;
}
