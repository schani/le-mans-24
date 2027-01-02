// Hybrid MF 6.1/6.2 + Bernard-Clover deflection ODE + 4-cam enveloping + 3-node thermal + wear/flat-spots.
#include "tyre.h"

namespace {

static constexpr f64 P_ATM = 1.01325, T_KELVIN = 273.15, T_COLD_REF = 25.0;

// Compound properties for WORKSHOP.TXT tyre kinds: 1 soft slick, 2 hard slick, 3 intermediate, 4 wet.
// Sources: WORKSHOP.TXT dry/wear ratios, Pacejka (2012), Milliken RCVD, Farroni et al. (2014/2020), NASA Horne hydroplaning.
struct CompoundProps {
  f64 dry_mu, dry_k, wear_mult, t_opt, w_cold, w_hot, t_overheat, loss, drain;
};
static CompoundProps compound_props(const SimTyre &t, int compound) {
  switch (compound) {
    case 2: // Hard slick (WORKSHOP: 0.95 dry grip, 0.75 wear rate, slightly warmer window)
      return {0.95, 1.02, 0.75, t.T_opt + 6.0, t.w_cold + 4.0, t.w_hot + 4.0, 115.0, 0.40, 0.00};
    case 3: // Intermediate (~12-15% voids, ~30 L/s drainage, softer low-Tg compound, T_opt ~65 C)
      return {0.89, 0.90, 1.25, 65.0, 42.0, 30.0, 88.0, 0.09, 0.55};
    case 4: // Full wet (~30% deep grooves & sipes, ~80 L/s drainage, T_opt ~50 C, shreds on dry)
      return {0.80, 0.82, 1.60, 50.0, 38.0, 26.0, 75.0, 0.025, 1.00};
    default: // 1: Soft slick (reference 1998 GT2 endurance slick, 0% voids)
      return {1.00, 1.00, 1.00, t.T_opt, t.w_cold, t.w_hot, 110.0, 0.40, 0.00};
  }
}

// Soft-ground quadratic plowing drag coefficient (N s^2 / m^2 per kN vertical load)
static f64 plow_coef(int surf) {
  switch (surf) {
    case GRASS:       return 0.35;
    case DEEP_GRASS:  return 0.80;
    case GRAVEL:      return 2.20;
    case DEEP_GRAVEL: return 3.80;
    case DIRT:        return 0.60;
    default:          return 0.0;
  }
}

// Arcade: what the original game's own table (WORKSHOP.TXT) lets a tyre hold beside the road, as a share of the road's grip
static const f64 ARCADE_WET_X = 0.26;
static f64 arcade_grip(int surf) {
  switch (surf) {
    case GRASS:       return 0.80;
    case DEEP_GRASS:  return 0.74;
    case GRAVEL:      return 0.70;
    case DEEP_GRAVEL: return 0.62;
    case DIRT:        return 0.78;
    default:          return 0.98;
  }
}

static f64 fun_grip(int surf) {
  switch (surf) {
    case GRASS:       return 0.94;
    case DEEP_GRASS:  return 0.92;
    case GRAVEL:      return 0.90;
    case DEEP_GRAVEL: return 0.88;
    case DIRT:        return 0.94;
    default:          return 0.98;
  }
}

static f64 surface_wear_mult(int surf) {
  switch (surf) {
    case KERB:        return 1.1;
    case GRASS:       return 1.1;
    case DEEP_GRASS:  return 1.2;
    case GRAVEL:      return 1.6;
    case DEEP_GRAVEL: return 1.8;
    case DIRT:        return 1.4;
    default:          return 1.0;
  }
}

static f64 sample_flatspot(const f64 flat[FLAT_BINS], f64 turned) {
  const f64 x = turned * (FLAT_BINS / (2.0 * PI));
  const f64 fl = floor(x);
  const f64 f = x - fl;
  int i0 = (int)((int64_t)fl & (FLAT_BINS - 1));
  if (i0 < 0) i0 += FLAT_BINS;
  const int i1 = (i0 + 1) & (FLAT_BINS - 1);
  return mix(flat[i0], flat[i1], f);
}

static void add_flatspot(f64 flat[FLAT_BINS], f64 turned, f64 depth_add) {
  const f64 x = turned * (FLAT_BINS / (2.0 * PI));
  const f64 fl = floor(x);
  const f64 f = x - fl;
  int i0 = (int)((int64_t)fl & (FLAT_BINS - 1));
  if (i0 < 0) i0 += FLAT_BINS;
  const int i1 = (i0 + 1) & (FLAT_BINS - 1);
  flat[i0] = min(0.0035, flat[i0] + depth_add * (1.0 - f));
  flat[i1] = min(0.0035, flat[i1] + depth_add * f);
}

} // namespace

void sim_tyre_make(SimTyre &t, const SimTyreSize &s) {
  t = {};
  t.r0    = s.radius > 0 ? s.radius : 0.340;
  t.r_rim = s.rim    > 0 ? s.rim    : 0.2286;
  t.width = s.width  > 0 ? s.width  : 0.325;
  t.fz0   = s.load   > 0 ? s.load   : 4000.0;
  const f64 grip_s  = s.grip      > 0 ? s.grip      : 1.0;
  const f64 stiff_s = s.stiffness > 0 ? s.stiffness : 1.0;
  const f64 hard    = clamp(s.hardness, 0.0, 1.0);

  // Dimensional scaling relative to 1998 GT2 rear reference slick (0.340 m rad, 0.325 m width, 4000 N)
  const f64 wr = t.width / 0.325;
  const f64 lr = t.fz0   / 4000.0;
  const f64 rr = t.r0    / 0.340;

  t.p0 = 2.00; t.p_cold = 1.50;
  t.kz0   = 245000.0 * pow(wr, 0.7) * pow(lr, 0.3) * stiff_s;
  t.p_fz1 = 0.70;
  t.qz2   = 2.5;
  t.cz    = 420.0 * sqrt(t.kz0 / 245000.0);
  t.rho0  = t.fz0 / t.kz0;
  t.a_ref = sqrt(max(1e-4, t.r0 * t.r0 - sq(max(t.r_rim, t.r0 - t.rho0))));

  t.ccx0      = 410000.0 * wr * sqrt(1.0 / max(0.25, rr)) * stiff_s;
  t.ccy0      = 260000.0 * wr * sqrt(1.0 / max(0.25, rr)) * stiff_s;
  t.sigma_min = 0.08;

  // MF 6.1/6.2 longitudinal (1998 GT2 endurance slick; Milliken RCVD Ch. 2; Pacejka 2012; Besselink 2010)
  // Peak mu_x0 slightly below mu_y0 (~0.975 ratio) with mild radial-slick load sensitivity (n ~ 0.90)
  t.pCx1 = 1.55;
  t.pDx1 = 1.56 * grip_s;  t.pDx2 = -0.15 * grip_s;  t.pDx3 = 2.0;
  t.pEx1 = 0.15;           t.pEx2 = 0.0;
  t.pKx1 = 34.0 * stiff_s; t.pKx2 = 0.0;             t.pKx3 = 0.18;
  t.ppx1 = 0.35; t.ppx2 = 0.0; t.ppx3 = -0.05; t.ppx4 = -0.45;

  // MF 6.1/6.2 lateral (with vertical camber shift SVyg = Fz*(pVy3 + pVy4*dfz)*gamma; Pacejka 2012 §4.3.2)
  t.pCy1 = 1.55;
  t.pDy1 = 1.60 * grip_s;  t.pDy2 = -0.16 * grip_s;  t.pDy3 = 3.2;
  t.pEy1 = -0.05;          t.pEy2 = -0.10;
  t.pKy1 = 27.5 * stiff_s; t.pKy2 = 2.0; t.pKy3 = 0.12; t.pKy4 = 2.0;
  t.pKy6 = 1.10 * stiff_s; t.pKy7 = -0.15 * stiff_s;
  t.pVy3 = 0.90 * grip_s;  t.pVy4 = -0.12 * grip_s;
  t.ppy1 = 0.35; t.ppy2 = 0.20; t.ppy3 = -0.05; t.ppy4 = -0.45; t.ppy5 = 0.20;

  // Combined-slip weighting functions, pneumatic trail, overturning & rolling resistance
  // Rolling resistance Crr(V) follows Michelin 0-deg cap-ply high-speed radial curve & Pacejka MF 6.1 Eq. 4.E70:
  // ~0.0135 static, 0.0149 @ 100 km/h, 0.0168 @ 200 km/h, 0.0205 @ 300 km/h, 0.0237 @ 350 km/h (V_ref = 300 km/h).
  t.rBx1 = 13.5; t.rBx2 = 9.0; t.rCx1 = 1.02;
  t.rBy1 = 11.5; t.rBy2 = 8.0; t.rCy1 = 1.02;
  t.qDz1 = 0.115; t.qDz2 = -0.02; t.qDz6 = 0.0; t.qDz8 = 0.08;
  t.qBz1 = 11.5;  t.qBz2 = -1.5;  t.qCz1 = 1.25; t.qEz1 = -0.40; t.qpz1 = -0.35;
  t.qsx1 = 0.01;  t.qsx2 = 0.35;
  t.qsy1 = 0.0135; t.qsy3 = 0.0040; t.qsy4 = 0.0030; t.qsy8 = 0.40;

  // Arcade: a loaded tyre loses less, grip stays where it is however far the tyre slides, braking takes less from cornering
  if (const f64 k = clamp(sim_weather.style, 0.0, 1.0); k > 0.0) {
    t.pDx2 *= 1.0 - 0.7 * k; t.pDy2 *= 1.0 - 0.7 * k;
    t.pCx1 = mix(t.pCx1, 1.14, k); t.pCy1 = mix(t.pCy1, 1.12, k);
    t.pEx1 = mix(t.pEx1, -0.6, k); t.pEy1 = mix(t.pEy1, -0.8, k);
    t.rBx1 *= 1.0 - 0.35 * k; t.rBy1 *= 1.0 - 0.35 * k;
    t.pKx1 *= 1.0 + 0.4 * k; t.pKy1 *= 1.0 + 0.6 * k; t.ccx0 *= 1.0 + 0.4 * k; t.ccy0 *= 1.0 + 0.6 * k; // (and answers sooner)
  }

  // 3-node thermal model scaled by surface area (Kelly & Sharp 2012; Farroni et al. 2014/2020)
  t.A_tread = 2.0 * PI * t.r0 * t.width;
  const f64 area_r = t.A_tread / 0.65;
  const f64 side_ref = 0.340 * 0.340 - 0.2286 * 0.2286;
  t.A_side  = 0.35 * max(0.01, t.r0 * t.r0 - t.r_rim * t.r_rim) / side_ref;
  t.C_s     = 1200.0 * area_r;
  t.C_b     = 9800.0 * area_r;
  t.C_g     = 2400.0 * area_r;
  t.G_sb    = 75.0 * area_r;
  t.G_bg    = 14.0 * area_r;
  t.G_ga    = 5.0 * area_r;
  t.G_lat   = 4.0 * area_r;  // lateral tread+belt conduction between inside/middle/outside zones (W/K)
  t.h_road  = 260.0;
  t.G_brake = 0.45;

  t.T_opt    = s.best_temp > 0 ? s.best_temp : 92.0;
  t.w_cold   = 52.0;
  t.w_hot    = 38.0;
  t.mu_floor = 0.72;
  t.k_wear     = 3.5e-9 * mix(1.35, 0.70, hard);
  t.k_overheat = 0.004;
  t.k_flat     = 1.0e-8 * mix(1.30, 0.70, hard);
  t.m_corner   = max(50.0, t.fz0 / GRAVITY);
}

void sim_tyre_fit(const SimTyre &t, SimTyreState &st, f64 temperature, int compound) {
  const int keep_id = st.car_id;
  st = {};
  st.car_id = keep_id > 0 ? keep_id : sim_road_alloc_car_id();
  const int cmp = (compound >= 1 && compound <= 4) ? compound : 1;
  st.compound = cmp;
  const CompoundProps cp = compound_props(t, cmp);
  // Rain tyres (Inter/Wet) are not heated in 80 C slick blankets; cap start temp near their operating window
  const f64 t0 = cmp >= 3 ? min(temperature, cp.t_opt + 5.0) : temperature;
  st.T_s = st.T_b = st.T_g = t0;
  for (int z = 0; z < 3; z++) { st.T_zone[z] = t0; st.T_b_zone[z] = t0; }
  st.pressure = (t.p_cold + P_ATM) * (t0 + T_KELVIN) / (T_COLD_REF + T_KELVIN) - P_ATM;
  for (int i = 0; i < 4; i++) st.area[i] = -1;
  st.line_seg = -1;
  st.road_grip_mult = 1.0;
}

void sim_tyre_new(const SimTyre &t, SimTyreState &st, f64 temperature) {
  sim_tyre_fit(t, st, temperature, 1);
}

template<bool Arcade>
static void sim_tyre_impl(const SimTyre &t, SimTyreState &st, const SimWheelIn &in, f64 h, SimWheelOut &out) {
  // 1. 4-point (2x2) contact-patch enveloping footprint (zero bias on flat/sloped road; envelopes kerbs & cleats)
  const V3 up0 = {0, 0, 1};
  const V3 xw = unit(cross(in.axis, up0));
  const V3 yw = unit(cross(up0, xw));
  const f64 a_s = 0.65 * t.a_ref;
  const f64 b_s = 0.35 * t.width;

  SimGround g[4];
  f64 off = 4;
  const bool refresh_road = (st.acc_dt == 0.0);
  RoadSample rsmp = {st.road_valid, st.road_si, st.road_i0, st.road_wi, st.road_grip_mult, st.road_rubber,
                     st.road_marbles, st.road_dirt, st.road_water_clear, st.road_temp_delta, 4.0,
                     st.road_lx, st.road_ly};
  const int n_hit = sim_ground_patch(in.hub, xw, yw, a_s, b_s, st.area, st.line_seg, true, g, off, Arcade ? nullptr : &rsmp, refresh_road);
  if constexpr (!Arcade) {
    if (refresh_road) {
      st.road_valid = rsmp.valid; st.road_si = rsmp.si; st.road_i0 = rsmp.i0; st.road_wi = rsmp.wi;
      st.road_grip_mult = rsmp.grip_mult; st.road_rubber = rsmp.rubber;
      st.road_marbles = rsmp.marbles; st.road_dirt = rsmp.dirt;
      st.road_water_clear = rsmp.water_clear; st.road_temp_delta = rsmp.temp_delta;
      st.road_lx = rsmp.lx; st.road_ly = rsmp.ly;
    }
  }
  if (sim_weather.film > 0 && st.acc_dt == 0) {
    const f64 base_mm = sim_depth(in.hub.x, -in.hub.y, off);
    st.road_water_base = base_mm;
    const f64 clear_mm = (!Arcade && st.road_valid) ? st.road_water_clear : 0.0;
    st.water = max(0.0, base_mm - clear_mm) * (1 - st.wake);
    st.lift = 0; st.wet_valid = false;
  } else if (sim_weather.film == 0 && st.acc_dt == 0) {
    st.road_water_base = sim_weather.wet > 0 ? sim_weather.wet : 0.0;
    const f64 clear_mm = (!Arcade && st.road_valid) ? st.road_water_clear : 0.0;
    st.water = max(0.0, st.road_water_base - clear_mm);
  }
  f64 w_sum = 0, z_sum = 0, grip_sum = 0, drag_sum = 0;
  V3 n_avg = {0, 0, 0};
  int dom_surf = AIR;
  f64 dom_w = -1.0;

  for (int i = 0; i < 4; i++) {
    if (g[i].found < 0.5) continue;
    const f64 pen = max(0.0, t.r0 - (in.hub.z - g[i].z));
    const f64 wi = 0.05 + pen;
    w_sum += wi;
    z_sum += g[i].z * wi;
    grip_sum += g[i].grip * wi;
    drag_sum += g[i].drag * wi;
    n_avg += g[i].normal * wi;
    if (wi > dom_w) { dom_w = wi; dom_surf = (int)g[i].surface; }
  }

  if (n_hit == 0) {
    out = {};
    const f64 dec = exp(-25.0 * h);
    st.u *= dec; st.v *= dec;
    st.prev_rho = 0; st.prev_sig_x = 0; st.prev_sig_y = 0;
    st.acc_dt += h;
    return;
  }

  const f64 z_eff = z_sum / w_sum;
  const f64 style = Arcade ? clamp(sim_weather.style, 0.0, 1.0) : 0.0;
  const bool fun = Arcade && sim_weather.style > 1.5;
  const f64 grip_r = grip_sum / w_sum;
  const f64 grip_g = fun && dom_surf >= GRASS
    ? fun_grip(dom_surf) * (1.0 - sim_weather.wet * 0.14)
    : (Arcade ? mix(grip_r, max(grip_r, arcade_grip(dom_surf) * (1 - sim_weather.wet * (dom_surf == ROAD ? 0.13 : dom_surf == GRASS || dom_surf == DEEP_GRASS ? 0.36 : 0.21))), style) : grip_r);
  const f64 drag_g = fun && dom_surf >= GRASS
    ? ((dom_surf == GRAVEL || dom_surf == DEEP_GRAVEL) ? 0.025 : 0.015)
    : (Arcade ? (drag_sum / w_sum * (1.0 - 0.5 * style)) : (drag_sum / w_sum));
  n_avg = unit(n_avg);

  // Blend cam finite-difference slope with averaged surface normals when all 4 cams hit
  V3 n_eff = n_avg;
  if (n_hit == 4) {
    const f64 bx = ((g[0].z + g[1].z) - (g[2].z + g[3].z)) / max(1e-4, 4.0 * a_s);
    const f64 by = ((g[0].z + g[2].z) - (g[1].z + g[3].z)) / max(1e-4, 4.0 * b_s);
    const V3 n_cam = unit(up0 - xw * clamp(bx, -0.45, 0.45) - yw * clamp(by, -0.45, 0.45));
    // Clamp cam normal deviation within ~20 deg of averaged surface normal to ignore cliff artefacts
    if (dot(n_cam, n_avg) > 0.94) n_eff = unit(n_avg * 0.5 + n_cam * 0.5);
  }

  // 2. Radial deflection, vertical load Fz, loaded & effective rolling radius
  const f64 flat_d = sample_flatspot(st.flat, in.turned);
  const f64 hub_clear = (in.hub.z - z_eff) * max(0.3, n_eff.z);
  const f64 rho = t.r0 - flat_d - hub_clear;
  if (rho <= 0.0) {
    out = {};
    const f64 dec = exp(-25.0 * h);
    st.u *= dec; st.v *= dec;
    st.prev_rho = 0; st.prev_sig_x = 0; st.prev_sig_y = 0;
    st.acc_dt += h;
    return;
  }

  const f64 dpi = clamp((st.pressure - t.p0) / t.p0, -0.4, 0.6);
  const f64 kz = t.kz0 * (1.0 + t.p_fz1 * dpi);
  // Exact hub velocity along road normal + residual height-step rate from kerbs/bumps/flat-spots (zero O(h) lag on smooth roads)
  const f64 nz_c = max(0.3, n_eff.z);
  const f64 drho_vel = -dot(in.vel, n_eff);
  f64 drho_bump = 0.0;
  if (st.prev_rho > 0.0 && h > 0.0) {
    const f64 z_pred = st.prev_z_eff - ((n_eff.x * in.vel.x + n_eff.y * in.vel.y) / nz_c) * h;
    drho_bump = ((z_eff - z_pred) * nz_c - (flat_d - st.prev_flat)) / h;
  }
  const f64 drho = clamp(drho_vel + drho_bump, -15.0, 15.0);
  st.prev_rho = rho; st.prev_z_eff = z_eff; st.prev_flat = flat_d;

  const f64 fz = max(0.0, kz * (rho + t.qz2 * rho * rho) + t.cz * drho);
  if (fz <= 1e-6) {
    out = {};
    const f64 dec = exp(-25.0 * h);
    st.u *= dec; st.v *= dec;
    st.prev_sig_x = 0; st.prev_sig_y = 0;
    st.acc_dt += h;
    return;
  }

  const f64 r_l = max(t.r_rim, t.r0 - rho - flat_d);
  const f64 rn = rho / max(1e-4, t.rho0);

  // Contact-patch frame (ISO 8855 Z-up: xc forward, yc left, zc road normal up)
  const V3 zc = n_eff;
  const V3 xc = unit(cross(in.axis, zc));
  const V3 yc = cross(zc, xc);
  const V3 at = in.hub - zc * r_l;

  // Camber inclination angle: |ax_z| <= 0.7 < sqrt(1 - ax_z^2), so asin(ax_z) == atan(ax_z / sqrt((1-ax_z)*(1+ax_z)))
  const f64 ax_z = clamp(dot(in.axis, zc), -0.7, 0.7);
  const v128_t at_rg = Arcade
    ? atan2_x2(wasm_f64x2_make(6.0 * rn, ax_z / sqrt((1.0 - ax_z) * (1.0 + ax_z))))
    : atan2_x2_fast(wasm_f64x2_make(6.0 * rn, ax_z / sqrt((1.0 - ax_z) * (1.0 + ax_z))));
  const f64 r_e = max(t.r_rim, t.r0 - t.rho0 * (0.24 * wasm_f64x2_extract_lane(at_rg, 0) + 0.08 * rn));
  const f64 gamma = -wasm_f64x2_extract_lane(at_rg, 1);
  const f64 vx = dot(in.vel, xc);
  const f64 vy = dot(in.vel, yc);

  // 3. 3-zone contact-patch load share (inside, middle, outside) from camber, inflation & lateral load;
  //    zone-weighted temperature multiplier, wear, and dirt multipliers.
  const f64 dfz = clamp((fz - t.fz0) / t.fz0, -0.95, 3.0);
  // Latch wheel side from static camber (> 0.3 deg, above ISO road slope) so inside/outside stays fixed under roll
  if (st.in_sign == 0 && abs(gamma) > 0.005) st.in_sign = gamma < 0.0 ? -1 : 1;
  const f64 in_sgn = st.in_sign ? (f64)st.in_sign : 1.0;
  const f64 gamma_in = in_sgn * gamma; // + when top leans toward inside of car (negative race camber)
  // Inflation pressure crown (+ overinflated -> middle peaks, - underinflated -> shoulders peak)
  const f64 crown = clamp(0.38 * dpi - 0.02 * clamp(dfz, -0.5, 1.5), -0.15, 0.15);
  // Camber shifts pressure inward; outward cornering lateral force rolls carcass outward, flattening the footprint
  const f64 tilt = clamp(2.8 * gamma_in - 0.09 * st.prev_fy_norm, -0.45, 0.45);
  f64 wz[3];
  wz[1] = clamp((1.0 / 3.0) + crown, 0.12, 0.62);
  const f64 w_rem = 1.0 - wz[1];
  const f64 w_half = tilt * 0.5 * w_rem;
  wz[0] = max(0.05, 0.5 * w_rem + w_half); // inside shoulder
  wz[2] = max(0.05, 0.5 * w_rem - w_half); // outside shoulder
  const f64 w_inv = 1.0 / (wz[0] + wz[1] + wz[2]);
  wz[0] *= w_inv; wz[1] *= w_inv; wz[2] *= w_inv;

  const int cmp = (st.compound >= 1 && st.compound <= 4) ? st.compound : 1;
  const CompoundProps cp = compound_props(t, cmp);

  // Refresh slow-state transcendental cache only when T, P, wear or compound changes (once per 1/120 s step instead of 8x)
  if (!st.cache_valid || st.cache_tz[0] != st.T_zone[0] || st.cache_tz[1] != st.T_zone[1] ||
      st.cache_tz[2] != st.T_zone[2] || st.cache_tb != st.T_b || st.cache_p != st.pressure || st.cache_wear != st.wear) {
    if constexpr (!Arcade) {
      f64 earg[4];
      for (int z = 0; z < 3; z++) {
        const f64 Tz = 0.65 * st.T_zone[z] + 0.35 * st.T_b_zone[z];
        const f64 wT = Tz < cp.t_opt ? cp.w_cold : cp.w_hot;
        earg[z] = -sq((Tz - cp.t_opt) / wT);
        st.cache_tz[z] = st.T_zone[z];
      }
      earg[3] = -max(0.0, st.T_b - 25.0) / 110.0;
      const v128_t e01 = exp_x2_fast(wasm_f64x2_make(earg[0], earg[1]));
      const v128_t e23 = exp_x2_fast(wasm_f64x2_make(earg[2], earg[3]));
      const f64 span = 1.0 - t.mu_floor;
      st.cache_lam_z[0] = t.mu_floor + span * wasm_f64x2_extract_lane(e01, 0);
      st.cache_lam_z[1] = t.mu_floor + span * wasm_f64x2_extract_lane(e01, 1);
      st.cache_lam_z[2] = t.mu_floor + span * wasm_f64x2_extract_lane(e23, 0);
      st.cache_lam_k    = 0.72 + 0.48 * wasm_f64x2_extract_lane(e23, 1);
      st.cache_rr_p     = exp_fast(t.qsy8 * log(t.p0 / max(0.5, st.pressure)));
      const f64 w = st.wear;
      const f64 scrub = (w > 0.0 && w < 0.30) ? (0.012 * (w / 0.03) * exp_fast(1.0 - w / 0.03)) : 0.0;
      const f64 fade  = 0.14 * w * (0.45 + 0.55 * w);
      const f64 cliff = 1.15 * max(0.0, w - 0.78);
      st.cache_lam_wear = max(0.58, 1.0 + scrub - fade - cliff);
    } else {
      for (int z = 0; z < 3; z++) {
        const f64 Tz = 0.65 * st.T_zone[z] + 0.35 * st.T_b_zone[z];
        const f64 wT = Tz < cp.t_opt ? cp.w_cold : cp.w_hot;
        st.cache_lam_z[z] = t.mu_floor + (1.0 - t.mu_floor) * exp(-sq((Tz - cp.t_opt) / wT));
        st.cache_tz[z] = st.T_zone[z];
      }
      st.cache_lam_k = 0.85 + 0.30 * exp(-max(0.0, st.T_b - 25.0) / 85.0);
      st.cache_rr_p = pow(t.p0 / max(0.5, st.pressure), t.qsy8);
      st.cache_lam_wear = max(0.35, 1.0 - 0.18 * st.wear * st.wear - 0.35 * max(0.0, st.wear - 0.85));
    }
    st.cache_tb    = st.T_b;
    st.cache_p     = st.pressure;
    st.cache_wear  = st.wear;
    st.cache_valid = 1;
  }

  // (arcade: the tyres are always warm enough, and dirt/graining/blistering/pickup do not apply)
  const f64 lam_temp = Arcade
    ? (style * 0.85 + (1.0 - 0.85 * style) * (wz[0] * st.cache_lam_z[0] + wz[1] * st.cache_lam_z[1] + wz[2] * st.cache_lam_z[2]))
    : (wz[0] * st.cache_lam_z[0] + wz[1] * st.cache_lam_z[1] + wz[2] * st.cache_lam_z[2]);
  const f64 lam_wear = st.cache_lam_wear;
  const f64 lam_dirt = Arcade ? (1.0 - 0.22 * (1.0 - style) * clamp(st.dirt, 0.0, 1.0)) : (1.0 - 0.22 * clamp(st.dirt, 0.0, 1.0));
  const f64 lam_dmg  = Arcade ? 1.0 : ((1.0 - 0.22 * st.grain) * (1.0 - 0.28 * st.blister) * (1.0 - 0.18 * st.pickup));
  f64 lam_wet = 1.0, spray = 0;
  if (sim_weather.wet > 0 && dom_surf <= PAINT) {
    if (!st.wet_valid || sim_weather.film == 0) {
      st.wet_valid = true;
      const f64 mm = sim_weather.film > 0 ? st.water : sim_weather.wet;
      const f64 head = max(0.0, mm - 0.26 - cp.drain * 0.95);
      const f64 ratio = head / (head + 2.7 + 8.5 * cp.drain);
      const f64 speed2 = vx * vx / (311.0 * max(0.5, st.pressure));
      const f64 lift = smooth(0.38, 3.1, speed2 * ratio) * (0.76 - 0.53 * style);
      st.lift = lift;
      const f64 loss = cp.loss * smooth(0.04, 0.94, mm);
      const f64 soak = 1 - 0.11 * smooth(0.0, 0.3, sim_weather.wet) - (0.085 + 0.02 * style) * sim_weather.wet;
      st.wet_grip = (1 + (0.17 - 0.08 * style) * sim_weather.wet) * (1 - loss * (1 - 0.4 * style)) * (1 - lift) * soak;
      st.spray = t.width * mm * vx * vx * (0.031 - 0.019 * style);
    }
    lam_wet = st.wet_grip;
    spray = min(0.13 * fz, st.spray);
  }
  const f64 lam_mu = grip_g * cp.dry_mu * lam_temp * lam_wear * lam_dirt * lam_dmg * lam_wet;
  const f64 lam_mx = Arcade ? (lam_mu * (1.0 - ARCADE_WET_X * style * smooth(0.0, 0.3, sim_weather.wet))) : lam_mu;
  const f64 lam_K = Arcade
    ? (st.cache_lam_k * cp.dry_k * (0.45 + 0.55 * lam_wet))
    : (st.cache_lam_k * cp.dry_k * (0.45 + 0.55 * lam_wet) * (1.0 + 0.24 * min(st.wear, 0.78) - 0.55 * max(0.0, st.wear - 0.78)) * (1.0 - 0.14 * st.grain - 0.10 * st.pickup));

  // 4. MF 6.1/6.2 peak limits & cornering/slip stiffnesses
  const f64 g2 = gamma * gamma;

  const f64 mu_x = max(0.05, (t.pDx1 + t.pDx2 * dfz) * (1.0 + t.ppx3 * dpi + t.ppx4 * dpi * dpi) * max(0.5, 1.0 - t.pDx3 * g2) * lam_mx);
  const f64 Dx = mu_x * fz;
  const f64 exp_kx3 = Arcade ? exp(t.pKx3 * dfz) : exp_fast(t.pKx3 * dfz);
  const f64 Kxk = max(100.0, fz * (t.pKx1 + t.pKx2 * dfz) * exp_kx3 * (1.0 + t.ppx1 * dpi + t.ppx2 * dpi * dpi) * lam_K);

  const f64 mu_y = max(0.05, (t.pDy1 + t.pDy2 * dfz) * (1.0 + t.ppy3 * dpi + t.ppy4 * dpi * dpi) * max(0.5, 1.0 - t.pDy3 * g2) * lam_mu);
  const f64 Dy = mu_y * fz;
  const f64 ky2_cam = Arcade ? t.pKy2 : (t.pKy2 + 1.5 * g2);
  const f64 u_ky = fz / max(1.0, ky2_cam * (1.0 + t.ppy2 * dpi) * t.fz0);
  // Exact identity for pKy4 == 2.0: sin(2 * atan(u)) == 2u / (1 + u^2)
  const f64 sin_kya = (!Arcade && t.pKy4 == 2.0) ? ((2.0 * u_ky) / (1.0 + u_ky * u_ky)) : sin(t.pKy4 * atan(u_ky));
  const f64 Kya = max(100.0, t.pKy1 * t.fz0 * (1.0 + t.ppy1 * dpi) * max(0.5, 1.0 - t.pKy3 * abs(gamma)) * sin_kya * lam_K);
  const f64 Kyg = fz * (t.pKy6 + t.pKy7 * dfz) * (1.0 + t.ppy5 * dpi) * lam_K;
  const f64 SVyg = fz * (t.pVy3 + t.pVy4 * dfz) * gamma * lam_mu;
  const f64 SHy = (Kyg * gamma - SVyg) / (Kya + 1.0);

  // 5. Transient carcass deflection ODE (Bernard & Clover 1995; Pacejka 2012 §7.2.2) — exact exponential step
  const f64 ccx = t.ccx0 * (1.0 + 0.6 * dpi) * lam_K;
  const f64 ccy = t.ccy0 * (1.0 + 0.6 * dpi) * lam_K;
  const f64 v_rim = in.spin * r_e;
  const f64 v_sx = v_rim - vx;          // + drives forward
  const f64 v_roll = max(abs(vx), abs(v_rim));

  // Low-speed critical damping (vanishes smoothly above V_low = 3.0 m/s)
  const f64 w_low = v_roll < 3.0 ? 0.5 * (1.0 + cos(PI * v_roll / 3.0)) : 0.0;

  f64 sig_x0, sig_y0, sig_x, sig_y;
  if constexpr (!Arcade) {
    const f64 a_cp = t.a_ref * sqrt(max(0.04, rn));
    const f64 sig_fl = max(0.025, 0.35 * a_cp);
    sig_x0 = max(sig_fl, 0.25 * a_cp + Kxk / (ccx * 1.08));
    sig_y0 = max(sig_fl, 0.25 * a_cp + Kya / (ccy * 1.08));
    if (st.prev_sig_x > 1e-4 && w_low < 1.0) {
      const f64 blend = 1.0 - w_low;
      st.u *= mix(1.0, sig_x0 / st.prev_sig_x, blend);
      st.v *= mix(1.0, sig_y0 / st.prev_sig_y, blend);
    }
    st.prev_sig_x = sig_x0; st.prev_sig_y = sig_y0;
    sig_x = max(sig_fl, sig_x0 * (1.0 - 0.55 * min(1.0, abs(st.u) / (sig_x0 * 0.14))));
    sig_y = max(sig_fl, sig_y0 * (1.0 - 0.55 * min(1.0, abs(st.v) / (sig_y0 * 0.18))));
  } else {
    sig_x0 = max(t.sigma_min, Kxk / ccx);
    sig_y0 = max(t.sigma_min, Kya / ccy);
    sig_x = max(t.sigma_min, sig_x0 * (1.0 - 0.55 * min(1.0, abs(st.u) / (sig_x0 * 0.14))));
    sig_y = max(t.sigma_min, sig_y0 * (1.0 - 0.55 * min(1.0, abs(st.v) / (sig_y0 * 0.18))));
  }

  const f64 lam_x = v_roll / sig_x, zx = lam_x * h;
  const f64 lam_y = v_roll / sig_y, zy = lam_y * h;
  const v128_t exy = Arcade ? exp_x2(wasm_f64x2_make(-zx, -zy)) : exp_x2_fast(wasm_f64x2_make(-zx, -zy));
  const f64 ex = wasm_f64x2_extract_lane(exy, 0), ey = wasm_f64x2_extract_lane(exy, 1);
  const f64 gx = zx > 1e-4 ? (1.0 - ex) / lam_x : h * (1.0 - 0.5 * zx + zx * zx / 6.0);
  const f64 gy = zy > 1e-4 ? (1.0 - ey) / lam_y : h * (1.0 - 0.5 * zy + zy * zy / 6.0);

  const f64 u0 = st.u, v0 = st.v;
  st.u = clamp(st.u * ex + v_sx * gx, -1.5 * sig_x, 1.5 * sig_x);
  st.v = clamp(st.v * ey - vy   * gy, -3.0 * sig_y, 3.0 * sig_y);
  f64 kvx = 0.0, kvy = 0.0, u_eval = 0.5 * (u0 + st.u), v_eval = 0.5 * (v0 + st.v);
  if (w_low > 0.0) {
    const f64 u_yield = 0.12 * sig_x, v_yield = 0.16 * sig_y;
    const f64 decay = exp(-20.0 * w_low * h);
    if (abs(st.u) > u_yield) st.u = sign(st.u) * (u_yield + (abs(st.u) - u_yield) * decay);
    if (abs(st.v) > v_yield) st.v = sign(st.v) * (v_yield + (abs(st.v) - v_yield) * decay);
    const f64 cdx = 2.0 * 0.9 * sqrt(t.m_corner * ccx);
    const f64 cdy = 2.0 * 0.9 * sqrt(t.m_corner * ccy);
    kvx = w_low * cdx / (Kxk + 1.0);
    kvy = w_low * cdy / (Kya + 1.0);
    u_eval = mix(0.5 * (u0 + st.u), st.u, w_low);
    v_eval = mix(0.5 * (v0 + st.v), st.v, w_low);
  }

  const f64 kappa = u_eval / sig_x + kvx * v_sx;
  const f64 tan_a = v_eval / sig_y - kvy * vy;

  // 6. MF 6.1/6.2 pure & combined forces + moments (paired branchless f64x2 transcendentals)
  const f64 e_shift = Arcade ? 0.0 : (-0.28 * st.wear + 0.12 * clamp((st.T_b - 90.0) / 35.0, -1.0, 1.0));
  const f64 Cx = t.pCx1, Bx = Kxk / (Cx * Dx + 1e-6), Ex = min(1.0, t.pEx1 + t.pEx2 * dfz + e_shift), yx = Bx * kappa;
  const f64 Cy = t.pCy1, By = Kya / (Cy * Dy + 1e-6), Ey = min(1.0, t.pEy1 + t.pEy2 * dfz + e_shift), ay = tan_a + SHy, yy = By * ay;
  const f64 a_eq = sqrt(tan_a * tan_a + sq((Kxk / (Kya + 1.0)) * kappa)) * (tan_a < 0 ? -1.0 : 1.0);
  const f64 Dt = fz * (t.r0 / t.fz0) * (t.qDz1 + t.qDz2 * dfz) * (1.0 + t.qpz1 * dpi);
  const f64 Bt = t.qBz1 + t.qBz2 * dfz, yt = Bt * a_eq;

  f64 alpha, Fx0, dFx0_dk, Fy0, Gxa, Gyk, trail, cos_10ta;
  if constexpr (!Arcade) {
    // Exact algebraic cos(atan(u)) == 1/sqrt(1+u^2) eliminates 3 atans, 1 sincos2, and 2 cosines (~1e-16 identical)
    const v128_t one = wasm_f64x2_const_splat(1.0);
    const v128_t u_bxy = wasm_f64x2_make(t.rBx2 * kappa, t.rBy2 * tan_a);
    const v128_t c_bxy = wasm_f64x2_div(one, wasm_f64x2_sqrt(wasm_f64x2_add(one, wasm_f64x2_mul(u_bxy, u_bxy))));
    const f64 Bxa = t.rBx1 * wasm_f64x2_extract_lane(c_bxy, 0);
    const f64 Byk = t.rBy1 * wasm_f64x2_extract_lane(c_bxy, 1);

    const v128_t at_yxy = atan2_x2_fast(wasm_f64x2_make(yx, yy));
    const f64 at_yx = wasm_f64x2_extract_lane(at_yxy, 0), at_yy = wasm_f64x2_extract_lane(at_yxy, 1);
    const v128_t at_ta_yt = atan2_x2_fast(wasm_f64x2_make(tan_a, yt));
    alpha = wasm_f64x2_extract_lane(at_ta_yt, 0);
    const f64 at_yt = wasm_f64x2_extract_lane(at_ta_yt, 1);

    const f64 zx_mf = yx - Ex * (yx - at_yx);
    const f64 zy_mf = yy - Ey * (yy - at_yy);
    const f64 zt    = yt - t.qEz1 * (yt - at_yt);

    const v128_t at_zxy = atan2_x2_fast(wasm_f64x2_make(zx_mf, zy_mf));
    const f64 at_zx = wasm_f64x2_extract_lane(at_zxy, 0), at_zy = wasm_f64x2_extract_lane(at_zxy, 1);
    const SinCos2 sc_fxy = sincos2(wasm_f64x2_make(Cx * at_zx, Cy * at_zy));
    Fx0 = Dx * wasm_f64x2_extract_lane(sc_fxy.s, 0);
    dFx0_dk = max(0.0, Dx * Cx * Bx * wasm_f64x2_extract_lane(sc_fxy.c, 0) / (1.0 + zx_mf * zx_mf) * (1.0 - Ex * (1.0 - 1.0 / (1.0 + yx * yx))));
    Fy0 = Dy * wasm_f64x2_extract_lane(sc_fxy.s, 1) + SVyg;

    const f64 r_xa = Bxa * tan_a, r_yk = Byk * kappa;
    const v128_t at_gxy = atan2_x2_fast(wasm_f64x2_make(r_xa, r_yk));
    const v128_t z_gxy = wasm_f64x2_sub(wasm_f64x2_make(r_xa, r_yk), wasm_f64x2_mul(wasm_f64x2_const_splat(0.25), wasm_f64x2_sub(wasm_f64x2_make(r_xa, r_yk), at_gxy)));
    const v128_t g_xy = wasm_f64x2_div(one, wasm_f64x2_sqrt(wasm_f64x2_add(one, wasm_f64x2_mul(z_gxy, z_gxy))));
    Gxa = wasm_f64x2_extract_lane(g_xy, 0);
    Gyk = wasm_f64x2_extract_lane(g_xy, 1);

    const f64 ta2 = tan_a * tan_a;
    const v128_t c_a10 = wasm_f64x2_div(one, wasm_f64x2_sqrt(wasm_f64x2_add(one, wasm_f64x2_make(ta2, 100.0 * ta2))));
    const f64 cos_alpha = wasm_f64x2_extract_lane(c_a10, 0);
    cos_10ta = wasm_f64x2_extract_lane(c_a10, 1);
    const f64 at_zt = atan_fast(zt);
    trail = max(-0.025, Dt * cos(t.qCz1 * at_zt) * cos_alpha);
  } else {
    const v128_t at_a10 = atan2_x2(wasm_f64x2_make(tan_a, 10.0 * tan_a));
    alpha = wasm_f64x2_extract_lane(at_a10, 0);
    const f64 at_10ta = wasm_f64x2_extract_lane(at_a10, 1);
    const v128_t at_yxy = atan2_x2(wasm_f64x2_make(yx, yy));
    const f64 at_yx = wasm_f64x2_extract_lane(at_yxy, 0), at_yy = wasm_f64x2_extract_lane(at_yxy, 1);
    const v128_t at_tr  = atan2_x2(wasm_f64x2_make(yt, t.rBx2 * kappa));
    const f64 at_yt = wasm_f64x2_extract_lane(at_tr, 0), at_rBx2k = wasm_f64x2_extract_lane(at_tr, 1);

    const f64 zx_mf = yx - Ex * (yx - at_yx);
    const f64 zy_mf = yy - Ey * (yy - at_yy);
    const f64 zt    = yt - t.qEz1 * (yt - at_yt);

    const v128_t at_zxy = atan2_x2(wasm_f64x2_make(zx_mf, zy_mf));
    const f64 at_zx = wasm_f64x2_extract_lane(at_zxy, 0), at_zy = wasm_f64x2_extract_lane(at_zxy, 1);
    const v128_t at_ztr = atan2_x2(wasm_f64x2_make(zt, t.rBy2 * tan_a));
    const f64 at_zt = wasm_f64x2_extract_lane(at_ztr, 0), at_rBy2ta = wasm_f64x2_extract_lane(at_ztr, 1);

    const SinCos2 sc_fxy = sincos2(wasm_f64x2_make(Cx * at_zx, Cy * at_zy));
    Fx0 = Dx * wasm_f64x2_extract_lane(sc_fxy.s, 0);
    dFx0_dk = max(0.0, Dx * Cx * Bx * wasm_f64x2_extract_lane(sc_fxy.c, 0) / (1.0 + zx_mf * zx_mf) * (1.0 - Ex * (1.0 - 1.0 / (1.0 + yx * yx))));
    Fy0 = Dy * wasm_f64x2_extract_lane(sc_fxy.s, 1) + SVyg;

    const SinCos2 sc_bxy = sincos2(wasm_f64x2_make(at_rBx2k, at_rBy2ta));
    const f64 Bxa = t.rBx1 * wasm_f64x2_extract_lane(sc_bxy.c, 0);
    const f64 Byk = t.rBy1 * wasm_f64x2_extract_lane(sc_bxy.c, 1);

    const v128_t at_gxy = atan2_x2(wasm_f64x2_make(Bxa * tan_a, Byk * kappa));
    const SinCos2 sc_gxy = sincos2(wasm_f64x2_mul(wasm_f64x2_make(t.rCx1, t.rCy1), at_gxy));
    Gxa = wasm_f64x2_extract_lane(sc_gxy.c, 0);
    Gyk = wasm_f64x2_extract_lane(sc_gxy.c, 1);

    const SinCos2 sc_tr = sincos2(wasm_f64x2_make(t.qCz1 * at_zt, alpha));
    trail = max(-0.025, Dt * wasm_f64x2_extract_lane(sc_tr.c, 0) * wasm_f64x2_extract_lane(sc_tr.c, 1));
    cos_10ta = cos(at_10ta);
  }

  const f64 fx = Gxa * Fx0;
  const f64 fy = Gyk * Fy0;

  // Soft-ground plowing resistance (gravel traps / deep grass) acting on chassis via contact patch
  f64 f_plow_x = 0.0, f_plow_y = 0.0;
  if (fun && dom_surf >= GRASS) {
    // Bananas: never holds a car fast at low speed, never spins it, caps top speed to ~75% on grass / ~60% on gravel
    const f64 avx = abs(vx);
    const bool is_gravel = (dom_surf == GRAVEL || dom_surf == DEEP_GRAVEL);
    const f64 c_lin = is_gravel ? 0.42 : 0.16;
    const f64 c_q   = is_gravel ? 4.2e-5 : 1.2e-5;
    const f64 mag = fz * (c_lin * smooth(5.0, is_gravel ? 20.0 : 22.0, avx) + c_q * avx * avx);
    f_plow_x = -sign(vx) * min(mag, 0.75 * fz);
  } else {
    const f64 kp = plow_coef(dom_surf) * (1.0 - 0.5 * style);
    f_plow_x = kp > 0 ? clamp(-kp * (fz * 0.001) * vx * abs(vx), -1.2 * fz, 1.2 * fz) : 0.0;
    f_plow_y = kp > 0 ? clamp(-0.35 * kp * (fz * 0.001) * vy * abs(vy), -0.6 * fz, 0.6 * fz) : 0.0;
  }

  // 7. Moments: aligning torque (pneumatic trail + residual + turn-slip bore), overturning, rolling resistance
  const f64 Mzr = fz * t.r0 * (t.qDz6 + t.qDz8 * gamma) * cos_10ta;
  // MF 6.1 §4.3.2: pneumatic trail acts on slip-angle force only; camber thrust is fore-aft symmetric (zero trail)
  const f64 fy_trail = Arcade ? fy : (fy - Gyk * (SVyg + (Kyg * gamma - SVyg) * cos_10ta));
  f64 Mz_spin = 0.0;
  if (w_low > 0.0) {
    const f64 a_eff = 0.5 * sqrt(sq(t.a_ref * sqrt(max(0.05, rn))) + sq(0.5 * t.width));
    Mz_spin = -w_low * mu_y * fz * (2.0 / 3.0) * a_eff * tanh(2.5 * in.yaw_rate);
  }
  const f64 mz = -trail * fy_trail + Mzr + Mz_spin;

  const f64 mx = t.r0 * fz * (t.qsx1 * (fy / t.fz0) + t.qsx2 * gamma);

  const f64 vr = abs(vx) / 83.333;      // MF 6.1 high-speed reference velocity (300 km/h)
  const f64 crr_tyre = (t.qsy1 + t.qsy3 * vr + t.qsy4 * vr * vr * vr * vr) * st.cache_rr_p;
  // On wet loose ground full sinkage drag can exceed even the driven
  // axle's static traction. Let a stranded car crawl out in first gear.
  f64 rolling = drag_g;
  if (sim_weather.wet > 0 && dom_surf >= GRASS && abs(vx) < 6)
    rolling *= mix(0.22, 1.0, smooth(0, 6, abs(vx)));
  const f64 crr = crr_tyre + rolling + (spray > 0 ? spray / fz : 0);
  const f64 th_rr = tanh(v_rim / 0.15);
  const f64 my = -r_l * fz * crr * th_rr;
  const f64 dmy_dw = -r_l * r_e * fz * crr * (1.0 - th_rr * th_rr) / 0.15;

  // Wheel spin reaction torque and analytical slope d(torque)/d(spin) <= 0
  const f64 torque = -r_l * fx + my;
  const f64 dk_dw = r_e * (gx / sig_x + kvx);
  const f64 torque_slope = min(0.0, -r_l * Gxa * dFx0_dk * dk_dw + dmy_dw);

  // World force and moment (with component about in.axis removed per sim.h)
  out.at = at;
  out.normal = zc;
  out.force = xc * (fx + f_plow_x) + yc * (fy + f_plow_y) + zc * fz;
  const V3 m_world = xc * mx + zc * mz;
  out.moment = m_world - in.axis * dot(m_world, in.axis);
  out.torque = torque;
  out.torque_slope = torque_slope;
  out.load = fz;
  out.fx = fx;
  out.fy = fy;
  out.mz = mz;
  out.radius = r_l;
  out.radius_rolling = r_e;
  out.slip_ratio = kappa;
  out.slip_angle = alpha;
  const f64 slip_spd = sqrt(v_sx * v_sx + vy * vy);
  out.slip_speed = slip_spd;
  out.grip = mu_y;
  out.surface = dom_surf;
  out.touching = true;

  // 8. Accumulate per-zone tread heat, bulk hyst, wear, dirt, flat-spots and spike-free 120 Hz outputs
  st.prev_fy_norm = clamp(in_sgn * (fy / max(100.0, fz)), -2.5, 2.5);
  const f64 p_fric = abs(fx * v_sx) + abs(fy * vy);
  const f64 p_hyst = crr_tyre * fz * abs(vx) + 0.015 * (fx * fx + fy * fy) / max(1e4, kz) * abs(in.spin);
  // Thermal effusivity partition e = sqrt(k*rho*cp): rubber ~719 vs asphalt ~1593 -> eta_r ~ 0.31 enters tread (Farroni et al. 2014)
  // 25% of rolling/carcass hysteresis enters tread surface zones, 75% enters carcass bulk
  const f64 q_surf_tot = 0.31 * p_fric + 0.055 * p_hyst;
  st.acc_p_fric += p_fric * h;
  st.acc_p_hyst += p_hyst * h;
  for (int z = 0; z < 3; z++) {
    st.acc_p_zone[z] += q_surf_tot * wz[z] * h;
    st.acc_wz[z]     += wz[z] * h;
  }
  st.acc_fz     += fz * h;
  st.acc_v      += abs(vx) * h;
  st.acc_wear_mult += surface_wear_mult(dom_surf) * h;
  st.acc_dt     += h;
  st.acc_touch_dt += h;
  st.acc_slip_speed += slip_spd * h;
  st.acc_normal  += zc * h;
  st.acc_contact += at * h;
  if (dom_surf == ROAD || dom_surf == PAINT) {
    st.acc_road_dt += h;
    st.acc_fy_wx += (yc.x * fy) * h;
    st.acc_fy_wy += (yc.y * fy) * h;
  }

  if (dom_surf >= GRASS) st.acc_dirt += abs(vx) * h * 0.08;
  else if (Arcade && dom_surf == ROAD && grip_g < 0.96 * (1.0 - 0.38 * clamp(sim_weather.wet, 0.0, 1.0)))
    st.acc_dirt += abs(vx) * h * 0.012; // arcade path preserved; realistic uses road_marbles -> pickup

  // Flat-spot accumulation under wheel lockup above 8 m/s
  if (sim_weather.tyre_wear > 0.0 && abs(vx) > 8.0 && abs(v_rim) < 0.15 * abs(vx)) {
    add_flatspot(st.flat, in.turned, t.k_flat * sim_weather.tyre_wear * fz * abs(vx) * h);
  }
}

struct TyrePrepReal {
  int dom_surf;
  f64 fz, dfz, dpi, kz, r_l, r_e, rn, gamma, vx, vy, grip_g, drag_g, lam_mu, lam_K, spray, in_sgn;
  f64 wz[3];
  V3 xc, yc, zc, at;
};

struct TyreMFReal {
  f64 mu_y, fx, fy, Gxa, Gyk, dFx0_dk, SVyg, Kyg, Dt, zt, alpha, cos_alpha, cos_10ta;
  f64 kappa, v_rim, v_sx, gx, sig_x, kvx, w_low;
};

static bool tyre_prep_real(const SimTyre &t, SimTyreState &st, const SimWheelIn &in, f64 h, SimWheelOut &out, TyrePrepReal &p) {
  const V3 up0 = {0, 0, 1};
  const V3 xw = unit(cross(in.axis, up0));
  const V3 yw = unit(cross(up0, xw));
  const f64 a_s = 0.65 * t.a_ref;
  const f64 b_s = 0.35 * t.width;

  SimGround g[4];
  f64 off = 4;
  const bool refresh_road = (st.acc_dt == 0.0);
  RoadSample rsmp = {st.road_valid, st.road_si, st.road_i0, st.road_wi, st.road_grip_mult, st.road_rubber,
                     st.road_marbles, st.road_dirt, st.road_water_clear, st.road_temp_delta, 4.0,
                     st.road_lx, st.road_ly};
  const int n_hit = sim_ground_patch(in.hub, xw, yw, a_s, b_s, st.area, st.line_seg, true, g, off, &rsmp, refresh_road);
  if (refresh_road) {
    st.road_valid = rsmp.valid; st.road_si = rsmp.si; st.road_i0 = rsmp.i0; st.road_wi = rsmp.wi;
    st.road_grip_mult = rsmp.grip_mult; st.road_rubber = rsmp.rubber;
    st.road_marbles = rsmp.marbles; st.road_dirt = rsmp.dirt;
    st.road_water_clear = rsmp.water_clear; st.road_temp_delta = rsmp.temp_delta;
    st.road_lx = rsmp.lx; st.road_ly = rsmp.ly;
  }
  if (sim_weather.film > 0 && st.acc_dt == 0) {
    const f64 base_mm = sim_depth(in.hub.x, -in.hub.y, off);
    st.road_water_base = base_mm;
    const f64 clear_mm = st.road_valid ? st.road_water_clear : 0.0;
    st.water = max(0.0, base_mm - clear_mm) * (1 - st.wake);
    st.lift = 0; st.wet_valid = false;
  } else if (sim_weather.film == 0 && st.acc_dt == 0) {
    st.road_water_base = sim_weather.wet > 0 ? sim_weather.wet : 0.0;
    const f64 clear_mm = st.road_valid ? st.road_water_clear : 0.0;
    st.water = max(0.0, st.road_water_base - clear_mm);
  }
  f64 w_sum = 0, z_sum = 0, grip_sum = 0, drag_sum = 0, dom_w = -1.0;
  V3 n_avg = {0, 0, 0};
  int dom_surf = AIR;
  for (int i = 0; i < 4; i++) {
    if (g[i].found < 0.5) continue;
    const f64 pen = max(0.0, t.r0 - (in.hub.z - g[i].z)), wi = 0.05 + pen;
    w_sum += wi; z_sum += g[i].z * wi; grip_sum += g[i].grip * wi; drag_sum += g[i].drag * wi; n_avg += g[i].normal * wi;
    if (wi > dom_w) { dom_w = wi; dom_surf = (int)g[i].surface; }
  }
  if (n_hit == 0) {
    out = {};
    const f64 dec = exp_fast(-25.0 * h);
    st.u *= dec; st.v *= dec; st.prev_rho = 0; st.prev_sig_x = 0; st.prev_sig_y = 0; st.acc_dt += h;
    return false;
  }
  const f64 z_eff = z_sum / w_sum, grip_g = grip_sum / w_sum, drag_g = drag_sum / w_sum;
  n_avg = unit(n_avg);
  V3 n_eff = n_avg;
  if (n_hit == 4) {
    const f64 bx = ((g[0].z + g[1].z) - (g[2].z + g[3].z)) / max(1e-4, 4.0 * a_s);
    const f64 by = ((g[0].z + g[2].z) - (g[1].z + g[3].z)) / max(1e-4, 4.0 * b_s);
    const V3 n_cam = unit(up0 - xw * clamp(bx, -0.45, 0.45) - yw * clamp(by, -0.45, 0.45));
    if (dot(n_cam, n_avg) > 0.94) n_eff = unit(n_avg * 0.5 + n_cam * 0.5);
  }
  const f64 flat_d = sample_flatspot(st.flat, in.turned);
  const f64 hub_clear = (in.hub.z - z_eff) * max(0.3, n_eff.z);
  const f64 rho = t.r0 - flat_d - hub_clear;
  if (rho <= 0.0) {
    out = {};
    const f64 dec = exp_fast(-25.0 * h);
    st.u *= dec; st.v *= dec; st.prev_rho = 0; st.prev_sig_x = 0; st.prev_sig_y = 0; st.acc_dt += h;
    return false;
  }
  const f64 dpi = clamp((st.pressure - t.p0) / t.p0, -0.4, 0.6);
  const f64 kz = t.kz0 * (1.0 + t.p_fz1 * dpi), nz_c = max(0.3, n_eff.z), drho_vel = -dot(in.vel, n_eff);
  f64 drho_bump = 0.0;
  if (st.prev_rho > 0.0 && h > 0.0) {
    const f64 z_pred = st.prev_z_eff - ((n_eff.x * in.vel.x + n_eff.y * in.vel.y) / nz_c) * h;
    drho_bump = ((z_eff - z_pred) * nz_c - (flat_d - st.prev_flat)) / h;
  }
  const f64 drho = clamp(drho_vel + drho_bump, -15.0, 15.0);
  st.prev_rho = rho; st.prev_z_eff = z_eff; st.prev_flat = flat_d;
  const f64 fz = max(0.0, kz * (rho + t.qz2 * rho * rho) + t.cz * drho);
  if (fz <= 1e-6) {
    out = {};
    const f64 dec = exp_fast(-25.0 * h);
    st.u *= dec; st.v *= dec; st.prev_sig_x = 0; st.prev_sig_y = 0; st.acc_dt += h;
    return false;
  }
  const f64 r_l = max(t.r_rim, t.r0 - rho - flat_d), rn = rho / max(1e-4, t.rho0);
  const V3 zc = n_eff, xc = unit(cross(in.axis, zc)), yc = cross(zc, xc), at = in.hub - zc * r_l;
  const f64 ax_z = clamp(dot(in.axis, zc), -0.7, 0.7);
  const v128_t at_rg = atan2_x2_fast(wasm_f64x2_make(6.0 * rn, ax_z / sqrt((1.0 - ax_z) * (1.0 + ax_z))));
  const f64 r_e = max(t.r_rim, t.r0 - t.rho0 * (0.24 * wasm_f64x2_extract_lane(at_rg, 0) + 0.08 * rn));
  const f64 gamma = -wasm_f64x2_extract_lane(at_rg, 1);
  const f64 vx = dot(in.vel, xc), vy = dot(in.vel, yc);
  const f64 dfz = clamp((fz - t.fz0) / t.fz0, -0.95, 3.0);
  if (st.in_sign == 0 && abs(gamma) > 0.005) st.in_sign = gamma < 0.0 ? -1 : 1;
  const f64 in_sgn = st.in_sign ? (f64)st.in_sign : 1.0, gamma_in = in_sgn * gamma;
  const f64 crown = clamp(0.38 * dpi - 0.02 * clamp(dfz, -0.5, 1.5), -0.15, 0.15);
  const f64 tilt = clamp(2.8 * gamma_in - 0.09 * st.prev_fy_norm, -0.45, 0.45);
  p.wz[1] = clamp((1.0 / 3.0) + crown, 0.12, 0.62);
  const f64 w_rem = 1.0 - p.wz[1], w_half = tilt * 0.5 * w_rem;
  p.wz[0] = max(0.05, 0.5 * w_rem + w_half);
  p.wz[2] = max(0.05, 0.5 * w_rem - w_half);
  const f64 w_inv = 1.0 / (p.wz[0] + p.wz[1] + p.wz[2]);
  p.wz[0] *= w_inv; p.wz[1] *= w_inv; p.wz[2] *= w_inv;
  const int cmp = (st.compound >= 1 && st.compound <= 4) ? st.compound : 1;
  const CompoundProps cp = compound_props(t, cmp);
  if (!st.cache_valid || st.cache_tz[0] != st.T_zone[0] || st.cache_tz[1] != st.T_zone[1] ||
      st.cache_tz[2] != st.T_zone[2] || st.cache_tb != st.T_b || st.cache_p != st.pressure || st.cache_wear != st.wear) {
    f64 earg[4];
    for (int z = 0; z < 3; z++) {
      const f64 Tz = 0.65 * st.T_zone[z] + 0.35 * st.T_b_zone[z];
      const f64 wT = Tz < cp.t_opt ? cp.w_cold : cp.w_hot;
      earg[z] = -sq((Tz - cp.t_opt) / wT);
      st.cache_tz[z] = st.T_zone[z];
    }
    earg[3] = -max(0.0, st.T_b - 25.0) / 110.0;
    const v128_t e01 = exp_x2_fast(wasm_f64x2_make(earg[0], earg[1]));
    const v128_t e23 = exp_x2_fast(wasm_f64x2_make(earg[2], earg[3]));
    const f64 span = 1.0 - t.mu_floor;
    st.cache_lam_z[0] = t.mu_floor + span * wasm_f64x2_extract_lane(e01, 0);
    st.cache_lam_z[1] = t.mu_floor + span * wasm_f64x2_extract_lane(e01, 1);
    st.cache_lam_z[2] = t.mu_floor + span * wasm_f64x2_extract_lane(e23, 0);
    st.cache_lam_k    = 0.72 + 0.48 * wasm_f64x2_extract_lane(e23, 1);
    st.cache_rr_p     = exp_fast(t.qsy8 * log(t.p0 / max(0.5, st.pressure)));
    const f64 w = st.wear;
    const f64 scrub = (w > 0.0 && w < 0.30) ? (0.012 * (w / 0.03) * exp_fast(1.0 - w / 0.03)) : 0.0;
    const f64 fade  = 0.14 * w * (0.45 + 0.55 * w);
    const f64 cliff = 1.15 * max(0.0, w - 0.78);
    st.cache_lam_wear = max(0.58, 1.0 + scrub - fade - cliff);
    st.cache_tb = st.T_b; st.cache_p = st.pressure; st.cache_wear = st.wear; st.cache_valid = 1;
  }
  const f64 lam_temp = p.wz[0] * st.cache_lam_z[0] + p.wz[1] * st.cache_lam_z[1] + p.wz[2] * st.cache_lam_z[2];
  const f64 lam_dirt = 1.0 - 0.22 * clamp(st.dirt, 0.0, 1.0);
  const f64 lam_dmg  = (1.0 - 0.22 * st.grain) * (1.0 - 0.28 * st.blister) * (1.0 - 0.18 * st.pickup);
  f64 lam_wet = 1.0, spray = 0;
  if (sim_weather.wet > 0 && dom_surf <= PAINT) {
    if (!st.wet_valid || sim_weather.film == 0) {
      st.wet_valid = true;
      const f64 mm = sim_weather.film > 0 ? st.water : sim_weather.wet;
      const f64 head = max(0.0, mm - 0.26 - cp.drain * 0.95);
      const f64 ratio = head / (head + 2.7 + 8.5 * cp.drain);
      const f64 speed2 = vx * vx / (311.0 * max(0.5, st.pressure));
      const f64 lift = smooth(0.38, 3.1, speed2 * ratio) * 0.76;
      st.lift = lift;
      const f64 loss = cp.loss * smooth(0.04, 0.94, mm);
      const f64 soak = 1 - 0.11 * smooth(0.0, 0.3, sim_weather.wet) - 0.085 * sim_weather.wet;
      st.wet_grip = (1 + 0.17 * sim_weather.wet) * (1 - loss) * (1 - lift) * soak;
      st.spray = t.width * mm * vx * vx * 0.031;
    }
    lam_wet = st.wet_grip; spray = min(0.13 * fz, st.spray);
  }
  p.dom_surf = dom_surf; p.fz = fz; p.dfz = dfz; p.dpi = dpi; p.kz = kz; p.r_l = r_l; p.r_e = r_e; p.rn = rn;
  p.gamma = gamma; p.vx = vx; p.vy = vy; p.grip_g = grip_g; p.drag_g = drag_g; p.spray = spray; p.in_sgn = in_sgn;
  p.lam_mu = grip_g * cp.dry_mu * lam_temp * st.cache_lam_wear * lam_dirt * lam_dmg * lam_wet;
  p.lam_K  = st.cache_lam_k * cp.dry_k * (0.45 + 0.55 * lam_wet) * (1.0 + 0.24 * min(st.wear, 0.78) - 0.55 * max(0.0, st.wear - 0.78)) * (1.0 - 0.14 * st.grain - 0.10 * st.pickup);
  p.xc = xc; p.yc = yc; p.zc = zc; p.at = at;
  return true;
}

static void tyre_mf_real(const SimTyre &t, SimTyreState &st, const SimWheelIn &in, f64 h, const TyrePrepReal &p, f64 exp_kx3, TyreMFReal &m) {
  const f64 fz = p.fz, dfz = p.dfz, dpi = p.dpi, gamma = p.gamma, g2 = gamma * gamma;
  const f64 mu_x = max(0.05, (t.pDx1 + t.pDx2 * dfz) * (1.0 + t.ppx3 * dpi + t.ppx4 * dpi * dpi) * max(0.5, 1.0 - t.pDx3 * g2) * p.lam_mu);
  const f64 Dx = mu_x * fz;
  const f64 Kxk = max(100.0, fz * (t.pKx1 + t.pKx2 * dfz) * exp_kx3 * (1.0 + t.ppx1 * dpi + t.ppx2 * dpi * dpi) * p.lam_K);
  const f64 mu_y = max(0.05, (t.pDy1 + t.pDy2 * dfz) * (1.0 + t.ppy3 * dpi + t.ppy4 * dpi * dpi) * max(0.5, 1.0 - t.pDy3 * g2) * p.lam_mu);
  const f64 Dy = mu_y * fz;
  const f64 ky2_cam = t.pKy2 + 1.5 * g2;
  const f64 u_ky = fz / max(1.0, ky2_cam * (1.0 + t.ppy2 * dpi) * t.fz0);
  const f64 sin_kya = (t.pKy4 == 2.0) ? ((2.0 * u_ky) / (1.0 + u_ky * u_ky)) : sin(t.pKy4 * atan_fast(u_ky));
  const f64 Kya = max(100.0, t.pKy1 * t.fz0 * (1.0 + t.ppy1 * dpi) * max(0.5, 1.0 - t.pKy3 * abs(gamma)) * sin_kya * p.lam_K);
  const f64 Kyg = fz * (t.pKy6 + t.pKy7 * dfz) * (1.0 + t.ppy5 * dpi) * p.lam_K;
  const f64 SVyg = fz * (t.pVy3 + t.pVy4 * dfz) * gamma * p.lam_mu;
  const f64 SHy = (Kyg * gamma - SVyg) / (Kya + 1.0);

  const f64 ccx = t.ccx0 * (1.0 + 0.6 * dpi) * p.lam_K, ccy = t.ccy0 * (1.0 + 0.6 * dpi) * p.lam_K;
  const f64 v_rim = in.spin * p.r_e, v_sx = v_rim - p.vx, v_roll = max(abs(p.vx), abs(v_rim));
  const f64 w_low = v_roll < 3.0 ? 0.5 * (1.0 + cos(PI * v_roll / 3.0)) : 0.0;
  const f64 a_cp = t.a_ref * sqrt(max(0.04, p.rn)), sig_fl = max(0.025, 0.35 * a_cp);
  const f64 sig_x0 = max(sig_fl, 0.25 * a_cp + Kxk / (ccx * 1.08));
  const f64 sig_y0 = max(sig_fl, 0.25 * a_cp + Kya / (ccy * 1.08));
  if (st.prev_sig_x > 1e-4 && w_low < 1.0) {
    const f64 blend = 1.0 - w_low;
    st.u *= mix(1.0, sig_x0 / st.prev_sig_x, blend);
    st.v *= mix(1.0, sig_y0 / st.prev_sig_y, blend);
  }
  st.prev_sig_x = sig_x0; st.prev_sig_y = sig_y0;
  const f64 sig_x = max(sig_fl, sig_x0 * (1.0 - 0.55 * min(1.0, abs(st.u) / (sig_x0 * 0.14))));
  const f64 sig_y = max(sig_fl, sig_y0 * (1.0 - 0.55 * min(1.0, abs(st.v) / (sig_y0 * 0.18))));

  const f64 lam_x = v_roll / sig_x, zx = lam_x * h, lam_y = v_roll / sig_y, zy = lam_y * h;
  const v128_t exy = exp_x2_fast(wasm_f64x2_make(-zx, -zy));
  const f64 ex = wasm_f64x2_extract_lane(exy, 0), ey = wasm_f64x2_extract_lane(exy, 1);
  const f64 gx = zx > 1e-4 ? (1.0 - ex) / lam_x : h * (1.0 - 0.5 * zx + zx * zx / 6.0);
  const f64 gy = zy > 1e-4 ? (1.0 - ey) / lam_y : h * (1.0 - 0.5 * zy + zy * zy / 6.0);
  const f64 u0 = st.u, v0 = st.v;
  st.u = clamp(st.u * ex + v_sx * gx, -1.5 * sig_x, 1.5 * sig_x);
  st.v = clamp(st.v * ey - p.vy * gy, -3.0 * sig_y, 3.0 * sig_y);
  f64 kvx = 0.0, kvy = 0.0, u_eval = 0.5 * (u0 + st.u), v_eval = 0.5 * (v0 + st.v);
  if (w_low > 0.0) {
    const f64 u_yield = 0.12 * sig_x, v_yield = 0.16 * sig_y, decay = exp_fast(-20.0 * w_low * h);
    if (abs(st.u) > u_yield) st.u = sign(st.u) * (u_yield + (abs(st.u) - u_yield) * decay);
    if (abs(st.v) > v_yield) st.v = sign(st.v) * (v_yield + (abs(st.v) - v_yield) * decay);
    const f64 cdx = 2.0 * 0.9 * sqrt(t.m_corner * ccx), cdy = 2.0 * 0.9 * sqrt(t.m_corner * ccy);
    kvx = w_low * cdx / (Kxk + 1.0); kvy = w_low * cdy / (Kya + 1.0);
    u_eval = mix(0.5 * (u0 + st.u), st.u, w_low); v_eval = mix(0.5 * (v0 + st.v), st.v, w_low);
  }
  const f64 kappa = u_eval / sig_x + kvx * v_sx, tan_a = v_eval / sig_y - kvy * p.vy;
  const f64 e_shift = -0.28 * st.wear + 0.12 * clamp((st.T_b - 90.0) / 35.0, -1.0, 1.0);
  const f64 Cx = t.pCx1, Bx = Kxk / (Cx * Dx + 1e-6), Ex = min(1.0, t.pEx1 + t.pEx2 * dfz + e_shift), yx = Bx * kappa;
  const f64 Cy = t.pCy1, By = Kya / (Cy * Dy + 1e-6), Ey = min(1.0, t.pEy1 + t.pEy2 * dfz + e_shift), ay = tan_a + SHy, yy = By * ay;
  const f64 a_eq = sqrt(tan_a * tan_a + sq((Kxk / (Kya + 1.0)) * kappa)) * (tan_a < 0 ? -1.0 : 1.0);
  const f64 Dt = fz * (t.r0 / t.fz0) * (t.qDz1 + t.qDz2 * dfz) * (1.0 + t.qpz1 * dpi);
  const f64 Bt = t.qBz1 + t.qBz2 * dfz, yt = Bt * a_eq;

  const v128_t one = wasm_f64x2_const_splat(1.0);
  const v128_t u_bxy = wasm_f64x2_make(t.rBx2 * kappa, t.rBy2 * tan_a);
  const v128_t c_bxy = wasm_f64x2_div(one, wasm_f64x2_sqrt(wasm_f64x2_add(one, wasm_f64x2_mul(u_bxy, u_bxy))));
  const f64 Bxa = t.rBx1 * wasm_f64x2_extract_lane(c_bxy, 0), Byk = t.rBy1 * wasm_f64x2_extract_lane(c_bxy, 1);

  const v128_t at_yxy = atan2_x2_fast(wasm_f64x2_make(yx, yy));
  const f64 at_yx = wasm_f64x2_extract_lane(at_yxy, 0), at_yy = wasm_f64x2_extract_lane(at_yxy, 1);
  const v128_t at_ta_yt = atan2_x2_fast(wasm_f64x2_make(tan_a, yt));
  const f64 alpha = wasm_f64x2_extract_lane(at_ta_yt, 0), at_yt = wasm_f64x2_extract_lane(at_ta_yt, 1);

  const f64 zx_mf = yx - Ex * (yx - at_yx), zy_mf = yy - Ey * (yy - at_yy), zt = yt - t.qEz1 * (yt - at_yt);
  const v128_t at_zxy = atan2_x2_fast(wasm_f64x2_make(zx_mf, zy_mf));
  const f64 at_zx = wasm_f64x2_extract_lane(at_zxy, 0), at_zy = wasm_f64x2_extract_lane(at_zxy, 1);
  const SinCos2 sc_fxy = sincos2(wasm_f64x2_make(Cx * at_zx, Cy * at_zy));
  const f64 Fx0 = Dx * wasm_f64x2_extract_lane(sc_fxy.s, 0);
  const f64 dFx0_dk = max(0.0, Dx * Cx * Bx * wasm_f64x2_extract_lane(sc_fxy.c, 0) / (1.0 + zx_mf * zx_mf) * (1.0 - Ex * (1.0 - 1.0 / (1.0 + yx * yx))));
  const f64 Fy0 = Dy * wasm_f64x2_extract_lane(sc_fxy.s, 1) + SVyg;

  const f64 r_xa = Bxa * tan_a, r_yk = Byk * kappa;
  const v128_t at_gxy = atan2_x2_fast(wasm_f64x2_make(r_xa, r_yk));
  const v128_t r_gxy = wasm_f64x2_make(r_xa, r_yk);
  const v128_t z_gxy = wasm_f64x2_sub(r_gxy, wasm_f64x2_mul(wasm_f64x2_const_splat(0.25), wasm_f64x2_sub(r_gxy, at_gxy)));
  const v128_t g_xy = wasm_f64x2_div(one, wasm_f64x2_sqrt(wasm_f64x2_add(one, wasm_f64x2_mul(z_gxy, z_gxy))));
  const f64 Gxa = wasm_f64x2_extract_lane(g_xy, 0), Gyk = wasm_f64x2_extract_lane(g_xy, 1);

  const f64 ta2 = tan_a * tan_a;
  const v128_t c_a10 = wasm_f64x2_div(one, wasm_f64x2_sqrt(wasm_f64x2_add(one, wasm_f64x2_make(ta2, 100.0 * ta2))));

  m.mu_y = mu_y; m.fx = Gxa * Fx0; m.fy = Gyk * Fy0; m.Gxa = Gxa; m.Gyk = Gyk; m.dFx0_dk = dFx0_dk;
  m.SVyg = SVyg; m.Kyg = Kyg; m.Dt = Dt; m.zt = zt; m.alpha = alpha;
  m.cos_alpha = wasm_f64x2_extract_lane(c_a10, 0); m.cos_10ta = wasm_f64x2_extract_lane(c_a10, 1);
  m.kappa = kappa; m.v_rim = v_rim; m.v_sx = v_sx; m.gx = gx; m.sig_x = sig_x; m.kvx = kvx; m.w_low = w_low;
}

static void tyre_finish_real(const SimTyre &t, SimTyreState &st, const SimWheelIn &in, f64 h, SimWheelOut &out, const TyrePrepReal &p, const TyreMFReal &m, f64 cos_czt) {
  const f64 fz = p.fz, fx = m.fx, fy = m.fy;
  const f64 kp = plow_coef(p.dom_surf);
  const f64 f_plow_x = kp > 0 ? clamp(-kp * (fz * 0.001) * p.vx * abs(p.vx), -1.2 * fz, 1.2 * fz) : 0.0;
  const f64 f_plow_y = kp > 0 ? clamp(-0.35 * kp * (fz * 0.001) * p.vy * abs(p.vy), -0.6 * fz, 0.6 * fz) : 0.0;

  const f64 trail = max(-0.025, m.Dt * cos_czt * m.cos_alpha);
  const f64 Mzr = fz * t.r0 * (t.qDz6 + t.qDz8 * p.gamma) * m.cos_10ta;
  const f64 fy_trail = fy - m.Gyk * (m.SVyg + (m.Kyg * p.gamma - m.SVyg) * m.cos_10ta);
  f64 Mz_spin = 0.0;
  if (m.w_low > 0.0) {
    const f64 a_eff = 0.5 * sqrt(sq(t.a_ref * sqrt(max(0.05, p.rn))) + sq(0.5 * t.width));
    Mz_spin = -m.w_low * m.mu_y * fz * (2.0 / 3.0) * a_eff * tanh(2.5 * in.yaw_rate);
  }
  const f64 mz = -trail * fy_trail + Mzr + Mz_spin;
  const f64 mx = t.r0 * fz * (t.qsx1 * (fy / t.fz0) + t.qsx2 * p.gamma);

  const f64 vr = abs(p.vx) / 83.333;
  const f64 crr_tyre = (t.qsy1 + t.qsy3 * vr + t.qsy4 * vr * vr * vr * vr) * st.cache_rr_p;
  f64 rolling = p.drag_g;
  if (sim_weather.wet > 0 && p.dom_surf >= GRASS && abs(p.vx) < 6)
    rolling *= mix(0.22, 1.0, smooth(0, 6, abs(p.vx)));
  const f64 crr = crr_tyre + rolling + (p.spray > 0 ? p.spray / fz : 0);
  const f64 th_rr = tanh(m.v_rim / 0.15);
  const f64 my = -p.r_l * fz * crr * th_rr;
  const f64 dmy_dw = -p.r_l * p.r_e * fz * crr * (1.0 - th_rr * th_rr) / 0.15;

  const f64 torque = -p.r_l * fx + my;
  const f64 dk_dw = p.r_e * (m.gx / m.sig_x + m.kvx);
  const f64 torque_slope = min(0.0, -p.r_l * m.Gxa * m.dFx0_dk * dk_dw + dmy_dw);

  out.at = p.at; out.normal = p.zc;
  out.force = p.xc * (fx + f_plow_x) + p.yc * (fy + f_plow_y) + p.zc * fz;
  const V3 m_world = p.xc * mx + p.zc * mz;
  out.moment = m_world - in.axis * dot(m_world, in.axis);
  out.torque = torque; out.torque_slope = torque_slope;
  out.load = fz; out.fx = fx; out.fy = fy; out.mz = mz;
  out.radius = p.r_l; out.radius_rolling = p.r_e;
  out.slip_ratio = m.kappa; out.slip_angle = m.alpha;
  const f64 slip_spd = sqrt(m.v_sx * m.v_sx + p.vy * p.vy);
  out.slip_speed = slip_spd; out.grip = m.mu_y; out.surface = p.dom_surf; out.touching = true;

  st.prev_fy_norm = clamp(p.in_sgn * (fy / max(100.0, fz)), -2.5, 2.5);
  const f64 p_fric = abs(fx * m.v_sx) + abs(fy * p.vy);
  const f64 p_hyst = crr_tyre * fz * abs(p.vx) + 0.015 * (fx * fx + fy * fy) / max(1e4, p.kz) * abs(in.spin);
  const f64 q_surf_tot = 0.31 * p_fric + 0.055 * p_hyst;
  st.acc_p_fric += p_fric * h; st.acc_p_hyst += p_hyst * h;
  for (int z = 0; z < 3; z++) { st.acc_p_zone[z] += q_surf_tot * p.wz[z] * h; st.acc_wz[z] += p.wz[z] * h; }
  st.acc_fz += fz * h; st.acc_v += abs(p.vx) * h; st.acc_wear_mult += surface_wear_mult(p.dom_surf) * h;
  st.acc_dt += h; st.acc_touch_dt += h; st.acc_slip_speed += slip_spd * h;
  st.acc_normal += p.zc * h; st.acc_contact += p.at * h;
  if (p.dom_surf == ROAD || p.dom_surf == PAINT) {
    st.acc_road_dt += h;
    st.acc_fy_wx += (p.yc.x * fy) * h;
    st.acc_fy_wy += (p.yc.y * fy) * h;
  }
  if (p.dom_surf >= GRASS) st.acc_dirt += abs(p.vx) * h * 0.08;
  if (sim_weather.tyre_wear > 0.0 && abs(p.vx) > 8.0 && abs(m.v_rim) < 0.15 * abs(p.vx)) {
    add_flatspot(st.flat, in.turned, t.k_flat * sim_weather.tyre_wear * fz * abs(p.vx) * h);
  }
}

void sim_tyre(const SimTyre &t, SimTyreState &st, const SimWheelIn &in, f64 h, SimWheelOut &out) {
  if (sim_weather.style > 0.0) { sim_tyre_impl<true>(t, st, in, h, out); return; }
  TyrePrepReal p;
  if (!tyre_prep_real(t, st, in, h, out, p)) return;
  TyreMFReal m;
  tyre_mf_real(t, st, in, h, p, exp_fast(t.pKx3 * p.dfz), m);
  tyre_finish_real(t, st, in, h, out, p, m, cos(t.qCz1 * atan_fast(m.zt)));
}

void sim_tyre_pair(const SimTyre &t, SimTyreState &st0, SimTyreState &st1, const SimWheelIn &in0, const SimWheelIn &in1, f64 h, SimWheelOut &out0, SimWheelOut &out1) {
  if (sim_weather.style > 0.0) {
    sim_tyre_impl<true>(t, st0, in0, h, out0);
    sim_tyre_impl<true>(t, st1, in1, h, out1);
    return;
  }
  TyrePrepReal p0, p1;
  const bool ok0 = tyre_prep_real(t, st0, in0, h, out0, p0);
  const bool ok1 = tyre_prep_real(t, st1, in1, h, out1, p1);
  if (ok0 && ok1) {
    const v128_t ex = exp_x2_fast(wasm_f64x2_make(t.pKx3 * p0.dfz, t.pKx3 * p1.dfz));
    TyreMFReal m0, m1;
    tyre_mf_real(t, st0, in0, h, p0, wasm_f64x2_extract_lane(ex, 0), m0);
    tyre_mf_real(t, st1, in1, h, p1, wasm_f64x2_extract_lane(ex, 1), m1);
    const v128_t at_zt = atan2_x2_fast(wasm_f64x2_make(m0.zt, m1.zt));
    const SinCos2 sc_zt = sincos2(wasm_f64x2_mul(wasm_f64x2_splat(t.qCz1), at_zt));
    tyre_finish_real(t, st0, in0, h, out0, p0, m0, wasm_f64x2_extract_lane(sc_zt.c, 0));
    tyre_finish_real(t, st1, in1, h, out1, p1, m1, wasm_f64x2_extract_lane(sc_zt.c, 1));
  } else {
    if (ok0) { TyreMFReal m0; tyre_mf_real(t, st0, in0, h, p0, exp_fast(t.pKx3 * p0.dfz), m0); tyre_finish_real(t, st0, in0, h, out0, p0, m0, cos(t.qCz1 * atan_fast(m0.zt))); }
    if (ok1) { TyreMFReal m1; tyre_mf_real(t, st1, in1, h, p1, exp_fast(t.pKx3 * p1.dfz), m1); tyre_finish_real(t, st1, in1, h, out1, p1, m1, cos(t.qCz1 * atan_fast(m1.zt))); }
  }
}

void sim_tyre_slow(const SimTyre &t, SimTyreState &st, f64 speed, f64 brake_temp) {
  const f64 dt = st.acc_dt > 1e-9 ? st.acc_dt : STEP;
  const f64 p_fric = st.acc_p_fric / dt;
  const f64 p_hyst = st.acc_p_hyst / dt;
  const f64 fz_avg = st.acc_fz / dt;
  const f64 v_avg  = max(abs(speed), st.acc_v / dt);
  const f64 wear_m = st.acc_touch_dt > 1e-9 ? (st.acc_wear_mult / st.acc_touch_dt) : 1.0;

  // Latch spike-free step averages for sim_tyre_show() before zeroing accumulators
  if (st.acc_touch_dt > 1e-9) {
    const f64 inv = 1.0 / st.acc_touch_dt;
    st.show_slip_speed = st.acc_slip_speed * inv;
    st.show_normal     = unit(st.acc_normal);
    st.show_contact    = st.acc_contact * inv;
    st.show_valid      = 1;
  } else {
    st.show_slip_speed = 0;
    st.show_valid      = 0;
  }

  // 7-node coupled implicit Backward Euler thermal step:
  // 3 tread surface zones T_zone[0..2] + 3 corresponding carcass bulk bands T_b_zone[0..2]
  // with lateral conduction (G_lat_s, G_lat_b) between inside/middle/outside, coupled to shared inner gas Tg.
  const f64 wet = clamp(sim_weather.wet, 0.0, 1.0);
  const f64 T_air = sim_weather.air;
  const f64 T_road = sim_weather.road + (sim_weather.style == 0.0 && st.road_valid ? st.road_temp_delta : 0.0);
  // Two-way road temperature coupling (style=0): ~45% road conduction / ~55% air convection at 55 m/s
  // (Farroni et al. 2014; Kelly & Sharp 2012), preserving the ~84 C equilibrium at 32 C road / 24 C air
  // while doubling sensitivity to cold (6 C) and hot (54 C) asphalt.
  const f64 h_air_base = sim_weather.style == 0.0
    ? (4.5 + 0.68 * (v_avg > 0.0 ? exp_fast(0.8 * log(v_avg)) : 0.0))
    : (6.5 + 1.15 * pow(max(0.0, v_avg), 0.8));
  const f64 h_air = h_air_base + (sim_weather.film > 0 ? 95.0 * min(1.6, st.water) : 25.0 * wet);
  const f64 G_sa = h_air * t.A_tread;
  const f64 G_ba = 0.45 * h_air * t.A_side;
  const f64 a_cp = fz_avg > 1.0 ? (2.0 * t.a_ref * sqrt(clamp(fz_avg / t.fz0, 0.05, 3.0)) * t.width * 0.72) : 0.0;
  const f64 h_road_eff = sim_weather.style == 0.0 ? 480.0 : t.h_road;
  const f64 G_sr = h_road_eff * a_cp * (st.acc_touch_dt / dt);

  // Per-zone tread heat input and load share (fall back to uniform 1/3 if called from synthetic rig with only acc_p_fric)
  f64 Qz[3], wz_avg[3];
  const f64 wz_tot = st.acc_wz[0] + st.acc_wz[1] + st.acc_wz[2];
  if (wz_tot > 1e-12) {
    for (int z = 0; z < 3; z++) {
      Qz[z] = st.acc_p_zone[z] / dt;
      wz_avg[z] = st.acc_wz[z] / wz_tot;
    }
  } else {
    const f64 q_surf_tot = 0.31 * p_fric + 0.055 * p_hyst;
    for (int z = 0; z < 3; z++) {
      Qz[z] = q_surf_tot * (1.0 / 3.0);
      wz_avg[z] = 1.0 / 3.0;
    }
  }
  // Worn tread has less rubber mass (heats/cools faster on surface, conducts faster to core, less tread hysteresis)
  const f64 w_th = sim_weather.style == 0.0 ? st.wear : 0.0;
  const f64 Q_hyst_b = 0.165 * p_hyst * (1.0 - 0.38 * w_th);
  const f64 Q_brk    = t.G_brake * max(0.0, brake_temp - st.T_g);

  const f64 C_sz  = t.C_s * (1.0 - 0.50 * w_th) * (1.0 / 3.0);
  const f64 C_bz  = t.C_b * (1.0 - 0.18 * w_th) * (1.0 / 3.0);
  const f64 G_sbz = (t.G_sb / (1.0 - 0.35 * w_th)) * (1.0 / 3.0);
  const f64 G_bgz = t.G_bg * (1.0 / 3.0);
  const f64 G_saz = G_sa * (1.0 / 3.0);
  const f64 G_baz = G_ba * (1.0 / 3.0);
  const f64 G_ls  = 0.65 * t.G_lat; // surface tread lateral conduction (W/K)
  const f64 G_lb  = 0.65 * t.G_lat; // belt/carcass lateral conduction (W/K)

  // Mild contact-area weighting for road conduction (scales ~sqrt(wz) so loaded zone conducts slightly more)
  f64 sr_w[3] = {sqrt(max(0.01, wz_avg[0])), sqrt(max(0.01, wz_avg[1])), sqrt(max(0.01, wz_avg[2]))};
  const f64 sr_inv = 1.0 / (sr_w[0] + sr_w[1] + sr_w[2]);
  f64 G_srz[3] = {G_sr * sr_w[0] * sr_inv, G_sr * sr_w[1] * sr_inv, G_sr * sr_w[2] * sr_inv};

  // Backward Euler via 3 exact block-Gauss-Seidel sweeps over the 3 (Ts_z, Tb_z) pairs + Tg
  // (diagonal dominance factor > 20x at dt=1/120s -> converges to < 1e-12 in 3 sweeps, unconditionally stable)
  f64 Ts[3] = {st.T_zone[0], st.T_zone[1], st.T_zone[2]};
  f64 Tb[3] = {st.T_b_zone[0], st.T_b_zone[1], st.T_b_zone[2]};
  f64 Tg    = st.T_g;
  const f64 cs_dt = C_sz / dt, cb_dt = C_bz / dt, cg_dt = t.C_g / dt;
  const f64 ag = cg_dt + t.G_bg + t.G_ga;
  const f64 rg_base = cg_dt * st.T_g + Q_brk + t.G_ga * T_air;

  for (int sweep = 0; sweep < 3; sweep++) {
    for (int z = 0; z < 3; z++) {
      const f64 deg_lat = (z == 1) ? 2.0 : 1.0;
      const f64 s_nb = (z == 1) ? (Ts[0] + Ts[2]) : Ts[1];
      const f64 b_nb = (z == 1) ? (Tb[0] + Tb[2]) : Tb[1];
      const f64 as = cs_dt + G_srz[z] + G_saz + G_sbz + deg_lat * G_ls;
      const f64 ab = cb_dt + G_sbz + G_baz + G_bgz + deg_lat * G_lb;
      const f64 rs = cs_dt * st.T_zone[z] + Qz[z] + G_srz[z] * T_road + G_saz * T_air + G_ls * s_nb;
      const f64 rb = cb_dt * st.T_b_zone[z] + Q_hyst_b * wz_avg[z] + G_baz * T_air + G_bgz * Tg + G_lb * b_nb;
      const f64 det = as * ab - G_sbz * G_sbz;
      Ts[z] = (rs * ab + G_sbz * rb) / det;
      Tb[z] = (as * rb + G_sbz * rs) / det;
    }
    Tg = (rg_base + G_bgz * (Tb[0] + Tb[1] + Tb[2])) / ag;
  }

  for (int z = 0; z < 3; z++) { st.T_zone[z] = Ts[z]; st.T_b_zone[z] = Tb[z]; }
  st.T_s = (Ts[0] + Ts[1] + Ts[2]) * (1.0 / 3.0);
  st.T_b = (Tb[0] + Tb[1] + Tb[2]) * (1.0 / 3.0);
  st.T_g = Tg;
  const f64 T0 = Ts[0], T1 = Ts[1], T2 = Ts[2];

  // Ideal-gas pressure from gas temperature
  st.pressure = (t.p_cold + P_ATM) * (st.T_g + T_KELVIN) / (T_COLD_REF + T_KELVIN) - P_ATM;

  // Archard + overheat wear, graining, blistering & marbles pickup
  const int cmp = (st.compound >= 1 && st.compound <= 4) ? st.compound : 1;
  const CompoundProps cp = compound_props(t, cmp);

  if (sim_weather.style == 0.0 && sim_weather.tyre_wear > 0.0) {
    // Graining: cold-shear tearing below operating window; cleans reversibly when warm and rolling smoothly
    const f64 cold_s = clamp((cp.t_opt - 18.0 - st.T_s) / 26.0, 0.0, 1.0);
    const f64 cold_b = clamp((cp.t_opt - 22.0 - st.T_b) / 26.0, 0.0, 1.0);
    const f64 cold_f = max(cold_s, 0.65 * cold_b);
    if (cold_f > 0.0 && p_fric > 3500.0) {
      const f64 dg = 1.8e-7 * sim_weather.tyre_wear * cp.wear_mult * cold_f * (p_fric - 3500.0) * dt;
      st.grain = min(1.0, st.grain + dg);
    } else if (st.grain > 0.0 && st.acc_touch_dt > 0.0) {
      const f64 warm_f = smooth(cp.t_opt - 12.0, cp.t_opt - 2.0, st.T_s)
                       * smooth(cp.t_opt - 16.0, cp.t_opt - 6.0, st.T_b);
      if (warm_f > 0.0) {
        const f64 dc = 0.0028 * warm_f * clamp(p_fric / 6000.0, 0.25, 1.5) * dt;
        st.grain = max(0.0, st.grain - dc);
      }
    }

    // Blistering: irreversible subsurface carcass overheating (hottest bulk zone + mean core)
    const f64 T_b_max = max(Tb[0], max(Tb[1], Tb[2]));
    const f64 T_b_hot = 0.55 * st.T_b + 0.45 * T_b_max;
    const f64 over_b = max(0.0, T_b_hot - (cp.t_overheat + 2.0));
    if (over_b > 0.0) {
      const f64 load_f = 0.45 + 0.55 * clamp(fz_avg / t.fz0, 0.0, 2.5);
      const f64 db = 2.8e-5 * sim_weather.tyre_wear * cp.wear_mult * over_b * over_b * load_f * dt;
      st.blister = min(1.0, st.blister + db);
    }
  }

  if (sim_weather.tyre_wear > 0.0) {
    const f64 T_hot = max(st.T_s, max(T0, max(T1, T2)));
    const f64 over = max(0.0, 0.5 * (st.T_s + T_hot) - cp.t_overheat);
    // Calibrated so a 1998 GT2 soft slick reaches the 78% cliff in ~28-32 Suzuka laps (~60 min; hard slick ~40 laps)
    const f64 real_wear_scale = sim_weather.style == 0.0 ? 4.2 : 1.0;
    const f64 dmg_wear = sim_weather.style == 0.0 ? (1.0 + 0.5 * st.blister + 0.25 * st.grain) : 1.0;
    const f64 dw = t.k_wear * real_wear_scale * cp.wear_mult * dmg_wear * sim_weather.tyre_wear * wear_m * p_fric * (1.0 + t.k_overheat * over * over) * dt;
    st.wear = min(1.0, st.wear + dw);
    // Slow flat-spot rounding as tread wears
    if (dw > 0.0) {
      const f64 round_off = dw * 0.002;
      for (int i = 0; i < FLAT_BINS; i++) st.flat[i] = max(0.0, st.flat[i] - round_off);
    }
  }

  // Contamination buildup & scrub-off over ~45 m of clean rolling (and transfer to living road lattice)
  const f64 dirt_before = st.dirt;
  st.dirt = clamp(st.dirt + st.acc_dirt, 0.0, 1.0);
  f64 dirt_scrubbed = 0.0;
  if (st.dirt > 0.0 && st.acc_dirt <= 0.0 && st.acc_touch_dt > 0.0) {
    const f64 dec = sim_weather.style == 0.0 ? exp_fast(-v_avg * st.acc_touch_dt / 45.0) : exp(-v_avg * st.acc_touch_dt / 45.0);
    const f64 dirt_after = st.dirt * dec;
    dirt_scrubbed = max(0.0, st.dirt - dirt_after);
    st.dirt = dirt_after;
  }

  // Marbles pickup on hot tyres rolling over off-line marbles, scrubbing off over ~150-300 m (faster when weaving/cornering)
  f64 pickup_take = 0.0;
  if (sim_weather.style == 0.0 && st.acc_touch_dt > 0.0) {
    if (st.pickup > 0.0) {
      const f64 slip_boost = 0.50 + 2.20 * smooth(0.25, 2.2, st.show_slip_speed) + 0.45 * smooth(30.0, 70.0, v_avg);
      st.pickup *= exp_fast(-v_avg * st.acc_touch_dt * slip_boost / 240.0);
      if (st.pickup < 1e-5) st.pickup = 0.0;
    }
    if (st.road_valid && st.road_marbles > 0.04 && st.acc_road_dt > 0.0) {
      const f64 sticky = smooth(50.0, 88.0, st.T_s);
      pickup_take = 0.016 * st.road_marbles * sticky * v_avg * st.acc_road_dt * max(0.0, 1.0 - st.pickup);
      st.pickup = min(1.0, st.pickup + pickup_take);
    }
  }

  // Deposit rubber, marbles, dirt, water clearing, and heat into the living road lattice (style=0)
  if (sim_weather.style == 0.0 && st.road_valid && st.acc_road_dt > 1e-9 && sim_weather.evolve > 0.0) {
    const f64 fy_wx = st.acc_fy_wx / st.acc_road_dt, fy_wy = st.acc_fy_wy / st.acc_road_dt;
    const f64 fy_abs = sqrt(fy_wx * fy_wx + fy_wy * fy_wy);
    const f64 out_proj = -(fy_wx * st.road_lx + fy_wy * st.road_ly);
    const int out_dir = out_proj > 200.0 ? 1 : (out_proj < -200.0 ? -1 : 0);
    const f64 q_cond = G_sr * (st.T_s - T_road);
    const f64 q_to_road = 0.69 * p_fric + q_cond;
    const f64 w_fac = cp.wear_mult * max(0.2, sim_weather.tyre_wear) * (1.0 + 1.5 * st.grain + 2.0 * st.blister);
    f64 dirt_from_road = 0.0;
    sim_road_deposit(st.car_id, st.road_si, st.road_i0, st.road_wi, dt, p_fric, q_to_road, fz_avg, fy_abs, v_avg,
                     w_fac, dirt_scrubbed, dirt_before, st.road_water_base, cp.drain, pickup_take,
                     st.T_s, out_dir, dirt_from_road);
    if (dirt_from_road > 0.0) st.dirt = min(1.0, st.dirt + dirt_from_road);
  }

  // Reset step accumulators
  st.acc_p_fric = st.acc_p_hyst = st.acc_fz = st.acc_v = 0;
  st.acc_dt = st.acc_dirt = st.acc_wear_mult = 0;
  for (int z = 0; z < 3; z++) { st.acc_p_zone[z] = 0; st.acc_wz[z] = 0; }
  st.acc_slip_speed = st.acc_touch_dt = 0;
  st.acc_normal = {}; st.acc_contact = {};
  st.acc_fy_wx = st.acc_fy_wy = st.acc_road_dt = 0;
}

void sim_tyre_show(const SimTyre &t, const SimTyreState &st, const SimWheelOut &out, SimWheelState &w) {
  (void)t;
  if (st.show_valid && out.touching) {
    w.contact    = st.show_contact;
    w.normal     = st.show_normal;
    w.slip_speed = st.show_slip_speed;
  } else {
    w.contact    = out.at;
    w.normal     = out.normal;
    w.slip_speed = out.slip_speed;
  }
  w.load = out.load; w.fx = out.fx; w.fy = out.fy; w.mz = out.mz;
  w.slip_ratio = out.slip_ratio; w.slip_angle = out.slip_angle; w.grip = out.grip;
  w.tyre_surface = st.T_s; w.tyre_core = st.T_b; w.tyre_gas = st.T_g;
  for (int i = 0; i < 3; i++) w.tyre_zone[i] = st.T_zone[i];
  w.pressure = st.pressure; w.wear = st.wear; w.dirt = st.dirt;
  f64 mf = 0; for (int i = 0; i < FLAT_BINS; i++) mf = max(mf, st.flat[i]);
  w.flat = mf;
  w.surface = (f64)out.surface;
  w.touching = out.touching ? 1.0 : 0.0;
  w.grain = st.grain; w.blister = st.blister; w.pickup = st.pickup;
  w.under = st.water;
}
