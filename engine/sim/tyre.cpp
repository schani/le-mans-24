// Tyre force, transient deflection, enveloping, thermal, pressure, wear and flat-spots.
// Initial compiling stub behind sim.h; full MF 6.1/6.2 + thermal implementation follows next.
#include "tyre.h"

void sim_tyre_make(SimTyre &t, const SimTyreSize &s) {
  t = {};
  t.r0 = s.radius > 0 ? s.radius : 0.33;
  t.r_rim = s.rim > 0 ? s.rim : 0.2286;
  t.width = s.width > 0 ? s.width : 0.30;
  t.fz0 = s.load > 0 ? s.load : 3500;
  t.p0 = 2.0; t.p_cold = 1.5;
  t.kz0 = 230000 * (s.stiffness > 0 ? s.stiffness : 1.0);
  t.cz = 400;
  t.pDx1 = 1.6 * (s.grip > 0 ? s.grip : 1.0);
  t.pDy1 = 1.58 * (s.grip > 0 ? s.grip : 1.0);
  t.T_opt = s.best_temp > 0 ? s.best_temp : 92.0;
  t.m_corner = t.fz0 / GRAVITY;
}

void sim_tyre_new(const SimTyre &t, SimTyreState &st, f64 temperature) {
  st = {};
  st.T_s = st.T_b = st.T_g = temperature;
  st.T_zone[0] = st.T_zone[1] = st.T_zone[2] = temperature;
  st.pressure = (t.p_cold + 1.01325) * (temperature + 273.15) / (25.0 + 273.15) - 1.01325;
  for (int i = 0; i < 4; i++) st.area[i] = -1;
  st.line_seg = -1;
}

void sim_tyre(const SimTyre &t, SimTyreState &st, const SimWheelIn &in, f64 h, SimWheelOut &out) {
  out = {};
  SimGround g;
  if (!sim_ground(in.hub.x, in.hub.y, in.hub.z, st.area[0], true, g)) return;
  const f64 rho = t.r0 - (in.hub.z - g.z);
  if (rho <= 0) { st.prev_rho = 0; return; }
  const f64 drho = h > 0 ? (rho - st.prev_rho) / h : 0; st.prev_rho = rho;
  const f64 fz = max(0.0, t.kz0 * rho + t.cz * drho);
  const V3 zc = g.normal, xc = unit(cross(in.axis, zc)), yc = cross(zc, xc);
  const f64 rl = max(t.r_rim, t.r0 - rho), vx = dot(in.vel, xc), vy = dot(in.vel, yc);
  const f64 v_sx = in.spin * rl - vx;
  const f64 kv = 12000.0;
  const f64 fx = clamp(kv * v_sx, -t.pDx1 * fz, t.pDx1 * fz);
  const f64 fy = clamp(-kv * vy, -t.pDy1 * fz, t.pDy1 * fz);
  out.at = in.hub - zc * rl; out.normal = zc;
  out.force = xc * fx + yc * fy + zc * fz;
  out.torque = -rl * fx; out.torque_slope = -rl * rl * kv;
  out.load = fz; out.fx = fx; out.fy = fy; out.radius = rl; out.radius_rolling = rl;
  out.grip = t.pDy1 * g.grip; out.surface = (int)g.surface; out.touching = true;
}

void sim_tyre_slow(const SimTyre &t, SimTyreState &st, f64 speed, f64 brake_temp) {
  (void)t; (void)speed; (void)brake_temp;
  st.acc_p_fric = st.acc_p_hyst = st.acc_fz = st.acc_v = st.acc_camber = st.acc_dt = st.acc_dirt = st.acc_wear_mult = 0;
}

void sim_tyre_show(const SimTyre &t, const SimTyreState &st, const SimWheelOut &out, SimWheelState &w) {
  (void)t;
  w.contact = out.at; w.normal = out.normal;
  w.load = out.load; w.fx = out.fx; w.fy = out.fy; w.mz = out.mz;
  w.slip_ratio = out.slip_ratio; w.slip_angle = out.slip_angle; w.slip_speed = out.slip_speed; w.grip = out.grip;
  w.tyre_surface = st.T_s; w.tyre_core = st.T_b; w.tyre_gas = st.T_g;
  for (int i = 0; i < 3; i++) w.tyre_zone[i] = st.T_zone[i];
  w.pressure = st.pressure; w.wear = st.wear; w.dirt = st.dirt;
  f64 mf = 0; for (int i = 0; i < FLAT_BINS; i++) mf = max(mf, st.flat[i]);
  w.flat = mf; w.surface = out.surface; w.touching = out.touching ? 1.0 : 0.0;
}
