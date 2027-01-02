// Real-time 120 Hz race driver for up to 23 opponents (mode 3).
// Builds a minimum-curvature racing line at track load and a 3D GGV speed profile per car,
// then drives using only pedals, steering, manual clutch and gears (all aids off).
#include "sim.h"
#include "driver.h"

namespace {

static constexpr int MAX_K = 2048;
static constexpr f64 G_ACC = 9.80665;

struct TrackNode {
  f64 s;           // arc length along disc corridor [m]
  f64 rs;          // arc length along optimised racing line [m]
  f64 rds;         // segment length to next racing-line node [m]
  f64 cx, cy, cz;  // disc centerline point
  f64 nx, ny;      // unit left normal of disc centerline
  f64 rx, ry, rz;  // optimised racing-line point
  f64 tx, ty;      // unit tangent along optimised racing line
  f64 heading;     // racing-line heading [rad]
  f64 kappa;       // smoothed curvature (+ left) for steering feedforward [1/m]
  f64 kappa_peak;  // unsmoothed peak curvature (+ left) for GGV speed limit [1/m]
  f64 slope;       // longitudinal grade (+ uphill)
  f64 bank;        // lateral grade (+ left edge higher, helps right turn)
  f64 d_opt;       // racing-line offset from disc centerline (+ left) [m]
  f64 wL, wR;      // asphalt width left/right of disc centerline [m]
  f64 clrL, clrR;  // asphalt clearance left/right of racing line [m]
  f64 kerbL, kerbR;// extra usable kerb width beyond asphalt (0 if wall/grass/gravel) [m]
  f64 wallL, wallR;// wall clearance left/right of racing line [m]
  f64 cos_eff;     // 1 / sqrt(1 + slope^2 + bank^2)
  f64 k_z;         // crest curvature clamp((slope[jp]-slope[jm])/ds2, -0.006, 0.001)
  f64 dk;          // chicane curvature rate |kappa_peak[jp]-kappa_peak[jm]|/ds2
};

struct DriverTrack {
  int n;
  f64 length_corridor;
  f64 length_race;
  TrackNode p[MAX_K];
};

struct DriverCarProf {
  int valid;
  SimCarFacts f;
  f64 v_max;
  f64 mu_lat;
  f64 mu_brk;
  f64 mu_acc;
  f64 k_df;        // downforce / (m * rho_ratio) per (m/s)^2
  f64 k_d;         // drag / (m * rho_ratio) per (m/s)^2
  f64 mass_ref;
  f64 rho_ref;
  f64 style_ref;
  f64 v[MAX_K];    // dry nominal GGV target speed at each station [m/s]
};

static DriverTrack   g_trk;
static DriverCarProf g_car[CARS];
static int           g_trk_gen = 0;

static inline f64 wrap_pi(f64 a) {
  while (a >  PI) a -= 2.0 * PI;
  while (a < -PI) a += 2.0 * PI;
  return a;
}

static inline f64 wrap_s(f64 ds, f64 L) {
  if (L <= 1.0) return ds;
  while (ds >  0.5 * L) ds -= L;
  while (ds < -0.5 * L) ds += L;
  return ds;
}

static inline f64 mod_s(f64 s, f64 L) {
  if (L <= 1.0) return 0.0;
  s -= floor(s / L) * L;
  if (s >= L || s < 0.0) s = 0.0;
  return s;
}

// Signed Menger curvature of 3 points (x0,y0) -> (x1,y1) -> (x2,y2), + for left turn
static inline f64 menger_kappa(f64 x0, f64 y0, f64 x1, f64 y1, f64 x2, f64 y2, f64 &ds_out) {
  f64 ax = x1 - x0, ay = y1 - y0;
  f64 bx = x2 - x1, by = y2 - y1;
  f64 cx = x2 - x0, cy = y2 - y0;
  f64 la = sqrt(ax * ax + ay * ay);
  f64 lb = sqrt(bx * bx + by * by);
  f64 lc = sqrt(cx * cx + cy * cy);
  ds_out = 0.5 * (la + lb);
  f64 denom = la * lb * lc;
  if (denom < 1e-6) return 0.0;
  f64 cross2 = ax * by - ay * bx;
  return (2.0 * cross2) / denom;
}

static inline f64 node_energy(const DriverTrack &t, const f64 *d, int j) {
  int n = t.n;
  int jm = (j + n - 1) % n;
  int jp = (j + 1) % n;
  f64 x0 = t.p[jm].cx + d[jm] * t.p[jm].nx, y0 = t.p[jm].cy + d[jm] * t.p[jm].ny;
  f64 x1 = t.p[j ].cx + d[j ] * t.p[j ].nx, y1 = t.p[j ].cy + d[j ] * t.p[j ].ny;
  f64 x2 = t.p[jp].cx + d[jp] * t.p[jp].nx, y2 = t.p[jp].cy + d[jp] * t.p[jp].ny;
  f64 ds = 0.0;
  f64 k = menger_kappa(x0, y0, x1, y1, x2, y2, ds);
  return k * k * ds;
}

static inline f64 local_energy(const DriverTrack &t, const f64 *d, int j) {
  int n = t.n;
  int jm = (j + n - 1) % n;
  int jp = (j + 1) % n;
  return node_energy(t, d, jm) + node_energy(t, d, j) + node_energy(t, d, jp);
}

static void build_car_ggv(int slot) {
  if (slot < 0 || slot >= CARS) return;
  DriverCarProf &cp = g_car[slot];
  cp.valid = 0;
  SimCarFacts f;
  if (!sim_car_facts(slot, f)) return;
  cp.f = f;
  if (g_trk.n < 8) return;

  const int n = g_trk.n;
  const f64 rho_now = max(0.2, sim_weather.density);
  const f64 style_now = clamp(sim_weather.style, 0.0, 1.0);
  // Reuse identical GGV profile from another slot with matching physical parameters
  for (int k = 0; k < CARS; k++) {
    if (k == slot || !g_car[k].valid) continue;
    const DriverCarProf &o = g_car[k];
    if (o.rho_ref == rho_now && o.style_ref == style_now &&
        o.f.mass == f.mass && o.f.downforce == f.downforce && o.f.drag == f.drag &&
        o.f.grip == f.grip && o.f.power == f.power && o.f.brake == f.brake && o.f.wheelbase == f.wheelbase) {
      cp.v_max = o.v_max; cp.mu_lat = o.mu_lat; cp.mu_brk = o.mu_brk; cp.mu_acc = o.mu_acc;
      cp.k_df = o.k_df; cp.k_d = o.k_d; cp.mass_ref = o.mass_ref; cp.rho_ref = o.rho_ref; cp.style_ref = o.style_ref;
      __builtin_memcpy(cp.v, o.v, (size_t)n * sizeof(f64));
      cp.valid = 1;
      return;
    }
  }
  const f64 m = max(80.0, f.mass + 25.0);
  cp.mass_ref = m;
  cp.rho_ref = rho_now;
  cp.style_ref = style_now;

  // Normalize aero to standard rho = 1.2 (online step scales if weather.density differs)
  f64 df_12 = f.downforce * (1.2 / rho_now);
  f64 cd_12 = f.drag * (1.2 / rho_now);
  cp.k_df = df_12 / m;
  cp.k_d  = cd_12 / m;

  // Effective steady-state grip factors accounting for lateral load transfer, load sensitivity & non-ABS braking
  f64 mu0 = clamp(f.grip, 0.5, 2.6);
  cp.mu_lat = 0.905 * mu0;
  cp.mu_brk = 0.78 * mu0;
  cp.mu_acc = 0.85 * mu0;

  // No artificial top-speed ceiling in GGV: engine power and aero drag naturally limit straight-line speed
  f64 p_wheel = max(5000.0, f.power * 0.92);
  f64 v_top = 135.0;
  cp.v_max = v_top;

  const f64 r_wheel_est = (f.mass > 2500.0) ? 0.54 : 0.335;
  const f64 a_brk_hw = (f.brake / r_wheel_est) / m;

  // Helper: Pacejka outer-tyre load sensitivity (pDy2 ~ -0.16 under lateral load transfer) reduces effective mu
  // as aero downforce multiplies vertical load on high-DF LMP / Group C prototypes!
  const f64 sens = 0.195 * (1.0 - 0.7 * style_now); // (less in arcade cars, as in sim_tyre_make())
  auto load_sens = [sens](f64 az_over_g) {
    return clamp(1.0 - sens * max(0.0, az_over_g - 1.05), 0.62, 1.0);
  };
  // Longer-wheelbase cars (LMP/Group C, wb 2.7-2.9 m) have higher yaw inertia in rapid chicane reversals than short-wb GT2 (2.27 m)
  const f64 dk_gain = 26.0 + 38.0 * clamp((f.wheelbase - 2.35) / 0.40, 0.0, 1.0);

  // 1. Steady-state lateral speed limit at each node (peak curvature + 3D slope, banking, crest unloading & load sensitivity!)
  for (int j = 0; j < n; j++) {
    const TrackNode &p = g_trk.p[j];
    f64 kp = p.kappa_peak;
    f64 ak = abs(kp);
    if (ak < 1e-5) {
      cp.v[j] = v_top;
      continue;
    }
    f64 cos_eff = p.cos_eff;
    // Vertical crest unloading: k_z = d(slope)/ds < 0 over a hill crest reduces normal force by k_z * v^2
    f64 k_df_eff = cp.k_df + min(0.0, p.k_z);
    // Chicane roll/yaw reversal transition penalty: rapid sign-change in kappa reduces transient peak grip
    f64 mu_base = cp.mu_lat / (1.0 + dk_gain * p.dk);
    f64 s_k = (kp >= 0.0) ? 1.0 : -1.0;

    // 3 fixed-point iterations so mu(az) matches the exact aero load at cornering speed v
    f64 v_cur = 30.0;
    for (int it = 0; it < 3; it++) {
      f64 az_g = cos_eff + max(0.0, k_df_eff) * v_cur * v_cur / G_ACC;
      f64 mu_eff = mu_base * load_sens(az_g);
      f64 denom = ak - mu_eff * k_df_eff;
      f64 num = mu_eff * G_ACC * cos_eff - s_k * G_ACC * p.bank;
      if (denom <= 1e-5) { v_cur = v_top; break; }
      if (num <= 1.0) { v_cur = 5.0; break; }
      v_cur = clamp(sqrt(num / denom), 5.0, v_top);
    }
    cp.v[j] = v_cur;
  }

  // 2. Forward acceleration pass (2 periodic sweeps around loop)
  for (int sweep = 0; sweep < 2; sweep++) {
    for (int j = 0; j < n; j++) {
      int jn = (j + 1) % n;
      const TrackNode &p = g_trk.p[j];
      f64 v = cp.v[j];
      f64 cos_eff = p.cos_eff;
      f64 az = G_ACC * cos_eff + cp.k_df * v * v;
      f64 ls = load_sens(az / G_ACC);
      f64 ay_tyre = p.kappa_peak * v * v + G_ACC * p.bank;
      f64 lat_frac = abs(ay_tyre) / max(1.0, cp.mu_lat * ls * az);
      f64 gamma = sqrt(max(0.0, 1.0 - min(0.99, lat_frac * lat_frac)));
      f64 a_eng = p_wheel / (m * max(v, 8.0));
      f64 a_tr = 0.62 * cp.mu_acc * ls * az * gamma; // driven axle traction share
      f64 a_drag = cp.k_d * v * v + 0.017 * az;
      f64 ax = min(a_eng, a_tr) - a_drag - G_ACC * p.slope;
      f64 v2 = v * v + 2.0 * ax * p.rds;
      if (v2 > 0.0) {
        f64 vn = sqrt(v2);
        if (vn < cp.v[jn]) cp.v[jn] = vn;
      }
    }
  }

  // 3. Backward braking pass (2 periodic sweeps around loop)
  for (int sweep = 0; sweep < 2; sweep++) {
    for (int j = n - 1; j >= 0; j--) {
      int jp = (j + n - 1) % n;
      const TrackNode &p = g_trk.p[jp];
      f64 v = cp.v[j];
      f64 cos_eff = p.cos_eff;
      f64 az = G_ACC * cos_eff + cp.k_df * v * v;
      f64 ls = load_sens(az / G_ACC);
      f64 ay_tyre = p.kappa_peak * v * v + G_ACC * p.bank;
      f64 lat_frac = abs(ay_tyre) / max(1.0, cp.mu_lat * ls * az);
      // Taper braking cleanly as lateral load builds so heavy braking finishes before turn-in
      f64 gamma = sqrt(max(0.0, 1.0 - min(0.99, 1.25 * lat_frac * lat_frac)));
      f64 a_brk = min(a_brk_hw, cp.mu_brk * ls * az * gamma);
      f64 a_drag = cp.k_d * v * v + 0.017 * az;
      // Uphill (+slope) helps braking, downhill (-slope) hurts braking
      f64 ax_dec = max(1.5, a_brk + a_drag + G_ACC * p.slope);
      f64 vp = sqrt(v * v + 2.0 * ax_dec * p.rds);
      if (vp < cp.v[jp]) cp.v[jp] = vp;
    }
  }

  cp.valid = 1;
}

// Find closest station & continuous projection onto the optimised racing line
static void project_on_race_line(f64 x, f64 y, f64 z, int &seg,
                                 f64 &rs_out, f64 &ey_out, f64 &tx_out, f64 &ty_out,
                                 f64 &kappa_out, f64 &clrL_out, f64 &clrR_out,
                                 f64 &kerbL_out, f64 &kerbR_out, f64 &d_opt_out) {
  const int n = g_trk.n;
  int best = -1;
  f64 best_d2 = 1e18;

  auto test = [&](int i) {
    const TrackNode &p = g_trk.p[i];
    if (abs(p.rz - z) > 4.8) return;
    f64 dx = x - p.rx, dy = y - p.ry;
    f64 d2 = dx * dx + dy * dy;
    if (d2 < best_d2) { best_d2 = d2; best = i; }
  };

  if (seg >= 0 && seg < n) {
    for (int o = -8; o <= 14; o++) test((seg + o + n) % n);
  }
  if (best < 0 || best_d2 > 400.0) {
    for (int i = 0; i < n; i++) test(i);
    if (best < 0) {
      // Last resort ignoring z
      for (int i = 0; i < n; i++) {
        f64 dx = x - g_trk.p[i].rx, dy = y - g_trk.p[i].ry;
        f64 d2 = dx * dx + dy * dy;
        if (d2 < best_d2) { best_d2 = d2; best = i; }
      }
    }
  }

  int best_seg = best;
  f64 best_u = 0.0, proj_d2 = 1e18;
  for (int pass = 0; pass < 2; pass++) {
    int i0 = (pass == 0) ? best : (best + n - 1) % n;
    int i1 = (i0 + 1) % n;
    const TrackNode &a = g_trk.p[i0], &b = g_trk.p[i1];
    f64 dx = b.rx - a.rx, dy = b.ry - a.ry;
    f64 l2 = dx * dx + dy * dy;
    f64 u = l2 > 1e-9 ? clamp(((x - a.rx) * dx + (y - a.ry) * dy) / l2, 0.0, 1.0) : 0.0;
    f64 ox = x - (a.rx + dx * u), oy = y - (a.ry + dy * u);
    f64 d2 = ox * ox + oy * oy;
    if (d2 < proj_d2) { proj_d2 = d2; best_seg = i0; best_u = u; }
  }

  seg = best_seg;
  int j1 = (best_seg + 1) % n;
  const TrackNode &a = g_trk.p[best_seg], &b = g_trk.p[j1];
  f64 px = mix(a.rx, b.rx, best_u), py = mix(a.ry, b.ry, best_u);
  f64 tx = mix(a.tx, b.tx, best_u), ty = mix(a.ty, b.ty, best_u);
  f64 tl = max(1e-9, sqrt(tx * tx + ty * ty));
  tx /= tl; ty /= tl;

  rs_out = a.rs + a.rds * best_u;
  ey_out = (x - px) * (-ty) + (y - py) * tx; // + left of racing line
  tx_out = tx; ty_out = ty;
  kappa_out = mix(a.kappa, b.kappa, best_u);
  clrL_out  = mix(a.clrL,  b.clrL,  best_u);
  clrR_out  = mix(a.clrR,  b.clrR,  best_u);
  kerbL_out = mix(a.kerbL, b.kerbL, best_u);
  kerbR_out = mix(a.kerbR, b.kerbR, best_u);
  d_opt_out = mix(a.d_opt, b.d_opt, best_u);
}

// Fast lookup at arc length rs along racing line, starting near hint seg
static void sample_race_line(f64 rs, int hint, f64 &tx, f64 &ty, f64 &kappa, f64 &v_prof, const DriverCarProf &cp) {
  const int n = g_trk.n;
  rs = mod_s(rs, g_trk.length_race);
  int i = (hint >= 0 && hint < n) ? hint : (int)(rs / max(1.0, g_trk.length_race) * n) % n;
  // Walk forward/backward (typically 0..5 steps)
  for (int guard = 0; guard < n; guard++) {
    int inxt = (i + 1) % n;
    f64 s0 = g_trk.p[i].rs;
    f64 ds = g_trk.p[i].rds;
    f64 rel = rs - s0;
    if (rel < -0.5 * g_trk.length_race) rel += g_trk.length_race;
    if (rel >  0.5 * g_trk.length_race) rel -= g_trk.length_race;
    if (rel >= 0.0 && rel <= ds + 1e-6) {
      f64 u = clamp(rel / max(1e-6, ds), 0.0, 1.0);
      tx = mix(g_trk.p[i].tx, g_trk.p[inxt].tx, u);
      ty = mix(g_trk.p[i].ty, g_trk.p[inxt].ty, u);
      f64 tl = max(1e-9, sqrt(tx * tx + ty * ty));
      tx /= tl; ty /= tl;
      kappa = mix(g_trk.p[i].kappa, g_trk.p[inxt].kappa, u);
      v_prof = mix(cp.v[i], cp.v[inxt], u);
      return;
    }
    i = (rel > 0.0) ? inxt : (i + n - 1) % n;
  }
  tx = g_trk.p[0].tx; ty = g_trk.p[0].ty; kappa = g_trk.p[0].kappa; v_prof = cp.v[0];
}

// Fast monotonic speed-profile-only lookup (skips tangent sqrt/div; advances hint across lookahead loop)
static inline f64 sample_v_prof(f64 rs, int &hint, const DriverCarProf &cp) {
  const int n = g_trk.n;
  const f64 L = g_trk.length_race;
  rs = mod_s(rs, L);
  int i = (hint >= 0 && hint < n) ? hint : (int)(rs / max(1.0, L) * n) % n;
  for (int guard = 0; guard < n; guard++) {
    int inxt = (i + 1 == n) ? 0 : (i + 1);
    f64 ds = g_trk.p[i].rds;
    f64 rel = rs - g_trk.p[i].rs;
    if (rel < -0.5 * L) rel += L;
    else if (rel > 0.5 * L) rel -= L;
    if (rel >= 0.0 && rel <= ds + 1e-6) {
      hint = i;
      f64 u = clamp(rel / max(1e-6, ds), 0.0, 1.0);
      return mix(cp.v[i], cp.v[inxt], u);
    }
    i = (rel > 0.0) ? inxt : ((i == 0) ? (n - 1) : (i - 1));
  }
  return cp.v[0];
}

// Deterministic hash in [-1, 1] from slot integer
static inline f64 slot_hash(int slot, int salt) {
  unsigned int x = (unsigned int)(slot * 2654435761u ^ (salt * 2246822519u));
  x ^= x >> 13; x *= 1274126177u; x ^= x >> 16;
  return ((f64)(x & 0xFFFFu) / 32767.5) - 1.0;
}

static inline f64 trait_hash(int slot, int salt) {
  return slot_hash(slot + 17, salt ^ 0x51A7);
}

static inline f64 rand_u01(uint32_t &s) {
  uint32_t x = s ? s : 0x9E3779B9u;
  x ^= x << 13; x ^= x >> 17; x ^= x << 5;
  s = x;
  return (f64)(x & 0xFFFFFFu) * (1.0 / 16777216.0);
}

} // namespace

extern void sim_driver_fun(int slot, const SimCarState *cars, const SimInput *inputs, SimDriverState &st, SimInput &out) __attribute__((weak));

void sim_driver_track() {
  g_trk.n = 0;
  f64 L = sim_line_length();
  if (L < 50.0) {
    for (int i = 0; i < CARS; i++) g_car[i].valid = 0;
    return;
  }

  int K = (int)clamp(floor(L / 6.8 + 0.5), 384.0, (f64)MAX_K);
  g_trk.n = K;
  g_trk.length_corridor = L;

  f64 d[MAX_K], d_min[MAX_K], d_max[MAX_K];
  int area_hint = -1;

  f64 last_wL = 5.5, last_wR = 5.5;
  for (int j = 0; j < K; j++) {
    SimLine ln;
    f64 s = (L * j) / K;
    sim_line_at(s, ln);
    TrackNode &p = g_trk.p[j];
    p.s = s;
    p.cx = ln.x; p.cy = ln.y; p.cz = ln.z;
    f64 tx = cos(ln.heading), ty = sin(ln.heading);
    p.nx = -ty; p.ny = tx;
    p.slope = ln.slope;
    p.bank  = ln.bank;
    // Guard against bridge/overpass query glitches (where left or right drops to 0.0), while keeping true tight edges (e.g. Donington L=0.6)
    if (ln.left >= 0.25 && ln.right >= 0.25) {
      p.wL = ln.left;
      p.wR = ln.right;
      last_wL = p.wL; last_wR = p.wR;
    } else {
      p.wL = (ln.left >= 0.25) ? ln.left : last_wL;
      p.wR = (ln.right >= 0.25) ? ln.right : last_wR;
    }

    // Probe distance to wall at node and +/-2.5 m along tangent so wall end-posts (e.g. Mulsanne corner) are never skipped
    f64 wl_wall = sim_wall({p.cx, p.cy, p.cz + 0.5},  p.nx,  p.ny, 25.0, nullptr);
    f64 wr_wall = sim_wall({p.cx, p.cy, p.cz + 0.5}, -p.nx, -p.ny, 25.0, nullptr);
    for (int off_s = -1; off_s <= 1; off_s += 2) {
      f64 qx = p.cx + off_s * 2.5 * tx, qy = p.cy + off_s * 2.5 * ty;
      wl_wall = min(wl_wall, sim_wall({qx, qy, p.cz + 0.5},  p.nx,  p.ny, 25.0, nullptr));
      wr_wall = min(wr_wall, sim_wall({qx, qy, p.cz + 0.5}, -p.nx, -p.ny, 25.0, nullptr));
    }

    auto probe_kerb = [&](f64 dir, f64 w_asph, f64 w_wall, bool &tall_kerb) {
      tall_kerb = false;
      if (w_wall < w_asph + 1.8) return 0.0;
      SimGround g_out, g_in;
      int ah = area_hint;
      if (sim_ground(p.cx + dir * p.nx * (w_asph + 0.45), p.cy + dir * p.ny * (w_asph + 0.45), p.cz + 0.8, ah, false, g_out) && g_out.found) {
        area_hint = ah;
        if ((int)g_out.surface == KERB) {
          // Compare kerb height against inner asphalt edge (minus road banking slope!) to detect tall sausage kerbs (>45 mm)
          if (sim_ground(p.cx + dir * p.nx * max(0.0, w_asph - 0.35), p.cy + dir * p.ny * max(0.0, w_asph - 0.35), p.cz + 0.8, ah, false, g_in) && g_in.found) {
            f64 bank_dz = dir * p.bank * 0.80;
            if ((g_out.z - g_in.z) - bank_dz > 0.045) tall_kerb = true;
          }
          return min(0.55, max(0.0, w_wall - w_asph - 1.3));
        }
      }
      return 0.0;
    };
    bool tallL = false, tallR = false;
    p.kerbL = probe_kerb(+1.0, p.wL, wl_wall, tallL);
    p.kerbR = probe_kerb(-1.0, p.wR, wr_wall, tallR);

    // Safe bounds for min-curvature optimisation: use flat painted kerbs cleanly, stay well clear of tall sausage kerbs & walls
    f64 capW = (p.wL + p.wR > 16.0) ? 5.8 : 8.5;
    f64 mL = (p.kerbL > 0.1) ? (tallL ? 1.68 : 1.32) : 1.62;
    f64 mR = (p.kerbR > 0.1) ? (tallR ? 1.68 : 1.32) : 1.62;
    f64 maxL = min(min(p.wL - mL, wl_wall - 2.15), capW);
    f64 maxR = min(min(p.wR - mR, wr_wall - 2.15), capW);
    d_max[j] = maxL;
    d_min[j] = -maxR;
    if (d_min[j] > d_max[j]) {
      f64 mid = 0.5 * (d_min[j] + d_max[j]);
      d_min[j] = d_max[j] = mid;
    }
    d[j] = clamp(0.0, d_min[j], d_max[j]);
    p.wallL = wl_wall;
    p.wallR = wr_wall;
  }

  // Bidirectional lateral-slope clamping on d_min/d_max: prevents diving into dead-end escape roads (Arnage, Mulsanne)
  // or abrupt wall/kerb pinch-ins while never widening past the true road/wall edge!
  const f64 ds_nom = L / K;
  const f64 max_step_d = 0.085 * ds_nom;
  for (int sweep = 0; sweep < 2; sweep++) {
    for (int j = 0; j < K; j++) {
      int jm = (j + K - 1) % K;
      d_max[j] = min(d_max[j], d_max[jm] + max_step_d);
      d_min[j] = max(d_min[j], d_min[jm] - max_step_d);
      if (d_min[j] > d_max[j]) d_min[j] = d_max[j] = 0.5 * (d_min[j] + d_max[j]);
    }
    for (int j = K - 1; j >= 0; j--) {
      int jp = (j + 1) % K;
      d_max[j] = min(d_max[j], d_max[jp] + max_step_d);
      d_min[j] = max(d_min[j], d_min[jp] - max_step_d);
      if (d_min[j] > d_max[j]) d_min[j] = d_max[j] = 0.5 * (d_min[j] + d_max[j]);
    }
  }
  for (int pass = 0; pass < 3; pass++) {
    f64 nmin[MAX_K], nmax[MAX_K];
    for (int j = 0; j < K; j++) {
      int jm = (j + K - 1) % K, jp = (j + 1) % K;
      nmax[j] = min(d_max[j], 0.25 * d_max[jm] + 0.50 * d_max[j] + 0.25 * d_max[jp]);
      nmin[j] = max(d_min[j], 0.25 * d_min[jm] + 0.50 * d_min[j] + 0.25 * d_min[jp]);
      if (nmin[j] > nmax[j]) nmin[j] = nmax[j] = 0.5 * (nmin[j] + nmax[j]);
    }
    for (int j = 0; j < K; j++) { d_min[j] = nmin[j]; d_max[j] = nmax[j]; d[j] = clamp(d[j], d_min[j], d_max[j]); }
  }

  // Iterative coordinate descent minimizing integrated squared Menger curvature sum(kappa^2 * ds).
  // Cache node coordinates, segment lengths and node energies; evaluate (d0+eps, d0-eps) together in f64x2 SIMD (bit-exact).
  f64 px[MAX_K], py[MAX_K], seg_l[MAX_K], e_node[MAX_K];
  for (int j = 0; j < K; j++) {
    px[j] = g_trk.p[j].cx + d[j] * g_trk.p[j].nx;
    py[j] = g_trk.p[j].cy + d[j] * g_trk.p[j].ny;
  }
  for (int j = 0; j < K; j++) {
    int jp = (j + 1 == K) ? 0 : j + 1;
    f64 dx = px[jp] - px[j], dy = py[jp] - py[j];
    seg_l[j] = sqrt(dx * dx + dy * dy);
  }
  auto calc_node_e = [&](int j) {
    int jm = (j == 0) ? K - 1 : j - 1;
    int jp = (j + 1 == K) ? 0 : j + 1;
    f64 ax = px[j] - px[jm], ay = py[j] - py[jm];
    f64 bx = px[jp] - px[j], by = py[jp] - py[j];
    f64 cx = px[jp] - px[jm], cy = py[jp] - py[jm];
    f64 la = seg_l[jm], lb = seg_l[j], lc = sqrt(cx * cx + cy * cy);
    f64 ds = 0.5 * (la + lb);
    f64 denom = la * lb * lc;
    f64 k = denom < 1e-6 ? 0.0 : (2.0 * (ax * by - ay * bx)) / denom;
    return k * k * ds;
  };
  for (int j = 0; j < K; j++) e_node[j] = calc_node_e(j);

  const v128_t v_half = wasm_f64x2_const_splat(0.5);
  const v128_t v_two  = wasm_f64x2_const_splat(2.0);
  const v128_t v_tiny = wasm_f64x2_const_splat(1e-6);
  const v128_t v_zero = wasm_f64x2_const_splat(0.0);
  const f64 eps = 0.04;
  const v128_t v_eps = wasm_f64x2_make(eps, -eps);
  auto menger_e2 = [&](v128_t ax, v128_t ay, v128_t bx, v128_t by, v128_t la, v128_t lb, v128_t lc) {
    v128_t ds = wasm_f64x2_mul(v_half, wasm_f64x2_add(la, lb));
    v128_t denom = wasm_f64x2_mul(wasm_f64x2_mul(la, lb), lc);
    v128_t cross2 = wasm_f64x2_sub(wasm_f64x2_mul(ax, by), wasm_f64x2_mul(ay, bx));
    v128_t k = wasm_v128_bitselect(v_zero, wasm_f64x2_div(wasm_f64x2_mul(v_two, cross2), denom), wasm_f64x2_lt(denom, v_tiny));
    return wasm_f64x2_mul(wasm_f64x2_mul(k, k), ds);
  };
  auto menger_e1 = [](f64 ax, f64 ay, f64 bx, f64 by, f64 la, f64 lb, f64 lc) {
    f64 ds = 0.5 * (la + lb);
    f64 denom = la * lb * lc;
    f64 k = denom < 1e-6 ? 0.0 : (2.0 * (ax * by - ay * bx)) / denom;
    return k * k * ds;
  };

  for (int sweep = 0; sweep < 200; sweep++) {
    for (int j = 0; j < K; j++) {
      int jm  = (j == 0) ? K - 1 : j - 1;
      int jmm = (jm == 0) ? K - 1 : jm - 1;
      int jp  = (j + 1 == K) ? 0 : j + 1;
      int jpp = (jp + 1 == K) ? 0 : jp + 1;

      f64 d0 = d[j];
      f64 e0 = e_node[jm] + e_node[j] + e_node[jp];

      const f64 x_mm = px[jmm], y_mm = py[jmm];
      const f64 x_m  = px[jm],  y_m  = py[jm];
      const f64 x_p  = px[jp],  y_p  = py[jp];
      const f64 x_pp = px[jpp], y_pp = py[jpp];
      const f64 ax_m = x_m - x_mm, ay_m = y_m - y_mm, la_m = seg_l[jmm];
      const f64 bx_p = x_pp - x_p, by_p = y_pp - y_p, lb_p = seg_l[jp];
      const f64 cx_j = x_p - x_m,  cy_j = y_p - y_m,  lc_j = sqrt(cx_j * cx_j + cy_j * cy_j);

      const TrackNode &pj = g_trk.p[j];
      const v128_t vd = wasm_f64x2_add(wasm_f64x2_splat(d0), v_eps);
      const v128_t vx = wasm_f64x2_add(wasm_f64x2_splat(pj.cx), wasm_f64x2_mul(vd, wasm_f64x2_splat(pj.nx)));
      const v128_t vy = wasm_f64x2_add(wasm_f64x2_splat(pj.cy), wasm_f64x2_mul(vd, wasm_f64x2_splat(pj.ny)));

      const v128_t bxm = wasm_f64x2_sub(vx, wasm_f64x2_splat(x_m));
      const v128_t bym = wasm_f64x2_sub(vy, wasm_f64x2_splat(y_m));
      const v128_t bxj = wasm_f64x2_sub(wasm_f64x2_splat(x_p), vx);
      const v128_t byj = wasm_f64x2_sub(wasm_f64x2_splat(y_p), vy);
      const v128_t cxm = wasm_f64x2_sub(vx, wasm_f64x2_splat(x_mm));
      const v128_t cym = wasm_f64x2_sub(vy, wasm_f64x2_splat(y_mm));
      const v128_t cxp = wasm_f64x2_sub(wasm_f64x2_splat(x_pp), vx);
      const v128_t cyp = wasm_f64x2_sub(wasm_f64x2_splat(y_pp), vy);

      const v128_t l_mj = wasm_f64x2_sqrt(wasm_f64x2_add(wasm_f64x2_mul(bxm, bxm), wasm_f64x2_mul(bym, bym)));
      const v128_t l_jp = wasm_f64x2_sqrt(wasm_f64x2_add(wasm_f64x2_mul(bxj, bxj), wasm_f64x2_mul(byj, byj)));
      const v128_t lcm  = wasm_f64x2_sqrt(wasm_f64x2_add(wasm_f64x2_mul(cxm, cxm), wasm_f64x2_mul(cym, cym)));
      const v128_t lcp  = wasm_f64x2_sqrt(wasm_f64x2_add(wasm_f64x2_mul(cxp, cxp), wasm_f64x2_mul(cyp, cyp)));

      const v128_t ev_m = menger_e2(wasm_f64x2_splat(ax_m), wasm_f64x2_splat(ay_m), bxm, bym, wasm_f64x2_splat(la_m), l_mj, lcm);
      const v128_t ev_j = menger_e2(bxm, bym, bxj, byj, l_mj, l_jp, wasm_f64x2_splat(lc_j));
      const v128_t ev_p = menger_e2(bxj, byj, wasm_f64x2_splat(bx_p), wasm_f64x2_splat(by_p), l_jp, wasm_f64x2_splat(lb_p), lcp);
      const v128_t ev_tot = wasm_f64x2_add(wasm_f64x2_add(ev_m, ev_j), ev_p);

      f64 ep = wasm_f64x2_extract_lane(ev_tot, 0);
      f64 em = wasm_f64x2_extract_lane(ev_tot, 1);
      f64 g1 = (ep - em) / (2.0 * eps);
      f64 g2 = (ep - 2.0 * e0 + em) / (eps * eps);
      f64 step = (g2 > 1e-10) ? (-g1 / g2) : (-0.25 * g1);
      step = clamp(step, -0.45, 0.45);
      f64 cand = clamp(d0 + step, d_min[j], d_max[j]);
      if (cand == d0) continue;

      f64 xc = pj.cx + cand * pj.nx, yc = pj.cy + cand * pj.ny;
      f64 bxmc = xc - x_m, bymc = yc - y_m;
      f64 bxjc = x_p - xc, byjc = y_p - yc;
      f64 cxmc = xc - x_mm, cymc = yc - y_mm;
      f64 cxpc = x_pp - xc, cypc = y_pp - yc;
      f64 l_mjc = sqrt(bxmc * bxmc + bymc * bymc);
      f64 l_jpc = sqrt(bxjc * bxjc + byjc * byjc);
      f64 lcmc  = sqrt(cxmc * cxmc + cymc * cymc);
      f64 lcpc  = sqrt(cxpc * cxpc + cypc * cypc);
      f64 ecm = menger_e1(ax_m, ay_m, bxmc, bymc, la_m, l_mjc, lcmc);
      f64 ecj = menger_e1(bxmc, bymc, bxjc, byjc, l_mjc, l_jpc, lc_j);
      f64 ecp = menger_e1(bxjc, byjc, bx_p, by_p, l_jpc, lb_p, lcpc);
      if (ecm + ecj + ecp <= e0) {
        d[j] = cand;
        px[j] = xc; py[j] = yc;
        seg_l[jm] = l_mjc; seg_l[j] = l_jpc;
        e_node[jm] = ecm; e_node[j] = ecj; e_node[jp] = ecp;
      }
    }
  }

  // Finalize racing-line coordinates, heights, tangents, curvature & clearances
  for (int j = 0; j < K; j++) {
    TrackNode &p = g_trk.p[j];
    p.d_opt = d[j];
    p.rx = p.cx + d[j] * p.nx;
    p.ry = p.cy + d[j] * p.ny;
    SimGround g;
    if (sim_ground(p.rx, p.ry, p.cz + 1.5, area_hint, false, g) && g.found) p.rz = g.z;
    else p.rz = p.cz;
    p.clrL = max(0.0, p.wL - d[j]);
    p.clrR = max(0.0, p.wR + d[j]);
    p.wallL = max(0.0, p.wallL - d[j]);
    p.wallR = max(0.0, p.wallR + d[j]);
  }

  f64 rs_acc = 0.0;
  f64 raw_k[MAX_K];
  for (int j = 0; j < K; j++) {
    int jm = (j + K - 1) % K, jp = (j + 1) % K;
    TrackNode &p = g_trk.p[j];
    const TrackNode &pm = g_trk.p[jm], &pp = g_trk.p[jp];
    p.rs = rs_acc;
    p.rds = max(0.1, sqrt(sq(pp.rx - p.rx) + sq(pp.ry - p.ry)));
    rs_acc += p.rds;
    f64 tx = pp.rx - pm.rx, ty = pp.ry - pm.ry;
    f64 tl = max(1e-9, sqrt(tx * tx + ty * ty));
    p.tx = tx / tl; p.ty = ty / tl;
    p.heading = atan2(p.ty, p.tx);
    f64 ds_tmp = 0.0;
    raw_k[j] = menger_kappa(pm.rx, pm.ry, p.rx, p.ry, pp.rx, pp.ry, ds_tmp);
  }
  g_trk.length_race = rs_acc;

  // Keep unsmoothed peak curvature for GGV (so tight hairpins/chicanes aren't underestimated),
  // and lightly smooth curvature for steering feedforward.
  for (int j = 0; j < K; j++) {
    int jm = (j + K - 1) % K, jp = (j + 1) % K;
    f64 k_sm = 0.20 * raw_k[jm] + 0.60 * raw_k[j] + 0.20 * raw_k[jp];
    g_trk.p[j].kappa = k_sm;
    g_trk.p[j].kappa_peak = (abs(raw_k[j]) >= abs(k_sm)) ? raw_k[j] : k_sm;
  }
  // Precompute track-only GGV geometry terms once instead of 24x in build_car_ggv()
  for (int j = 0; j < K; j++) {
    int jm = (j + K - 1) % K, jp = (j + 1) % K;
    TrackNode &p = g_trk.p[j];
    f64 ds2 = max(1.0, p.rds + g_trk.p[jm].rds);
    p.cos_eff = 1.0 / sqrt(1.0 + p.slope * p.slope + p.bank * p.bank);
    p.k_z = clamp((g_trk.p[jp].slope - g_trk.p[jm].slope) / ds2, -0.006, 0.001);
    p.dk  = abs(g_trk.p[jp].kappa_peak - g_trk.p[jm].kappa_peak) / ds2;
  }

  // Rebuild GGV for any cars already loaded before sim_track()
  for (int i = 0; i < CARS; i++) build_car_ggv(i);
  g_trk_gen++;
}

int sim_driver_track_gen() { return g_trk_gen; }

void sim_driver_car(int slot) {
  build_car_ggv(slot);
}

void sim_driver_new(int slot, SimDriverState &st) {
  __builtin_memset(&st, 0, sizeof(st));
  st.seg = -1;
  st.gear_cmd = 1;
  st.grip_est = 1.0;
  st.brk_eff_est = 1.0;
  st.kus_est = 0.0025;
  st.wander_phase = 3.14159 * slot_hash(slot, 1);
  st.style_side = 0.65 * slot_hash(slot, 2);
  st.style_pace = 0.012 * slot_hash(slot, 3);
  st.trait_pace    = trait_hash(slot, 11);
  st.trait_steady  = 0.5 * (trait_hash(slot, 12) + 1.0);
  st.trait_courage = 0.5 * (trait_hash(slot, 13) + 1.0);
  st.trait_tyre    = 0.5 * (trait_hash(slot, 14) + 1.0);
  st.trait_rain    = 0.5 * (trait_hash(slot, 15) + 1.0);
  st.trait_line    = trait_hash(slot, 16);
  st.grip_raw      = 1.0;
  st.lat_trim      = 0.0;
  st.gust_feel     = 0.0;
  st.aero_feel     = 1.0;
  st.wet_vis       = clamp(sim_weather.wet, 0.0, 1.0);
  st.rub_vis       = clamp(sim_weather.rubber, 0.0, 1.0);
  st.tyre_manage   = 0.0;
  st.brk_manage    = 0.0;
  st.rng           = 0x9E3779B9u ^ ((uint32_t)(slot + 1) * 0x85EBCA6Bu);
  st.mistake_kind  = 0;
  st.mistake_timer = 0.0;
  st.mistake_dur   = 0.0;
  st.mistake_cd    = 3.0;
  st.mistake_mag   = 0.0;
  st.pressure      = 0.0;
  st.defend_state  = 0;
  st.defend_side   = 0.0;
  st.defend_timer  = 0.0;
  st.init = 1;
}

void sim_driver(int slot, const SimCarState *cars, const SimInput *inputs, SimDriverState &st, SimInput &out) {
  if (slot < 0 || slot >= CARS || !cars || !inputs) return;
  if (sim_weather.style > 1.5 && sim_driver_fun) {
    sim_driver_fun(slot, cars, inputs, st, out);
    return;
  }

  // Clear all driving aids: driver uses only pedals, steering, manual clutch and gears
  out.auto_gear = 0.0;
  out.auto_clutch = 0.0;
  out.abs = 0.0;
  out.tc = 0.0;
  out.stability = 0.0;
  out.handbrake = 0.0;

  if (!st.init) sim_driver_new(slot, st);
  if (g_trk.n < 8) {
    // No track loaded: hold stationary safely
    out.throttle = 0.0; out.brake = 1.0; out.clutch = 1.0; out.steer = 0.0;
    return;
  }
  if (!g_car[slot].valid) build_car_ggv(slot);
  const DriverCarProf &cp = g_car[slot];
  if (!cp.valid) return;

  const SimCarState &c = cars[slot];
  const SimCarFacts &f = cp.f;
  const f64 dt = STEP;
  const bool realistic = (sim_weather.style <= 0.0);
  st.tick++;
  st.launch_timer += dt;
  if (st.shift_cd > 0.0) st.shift_cd = max(0.0, st.shift_cd - dt);
  if (st.overtake_timer > 0.0) st.overtake_timer = max(0.0, st.overtake_timer - dt);
  if (st.look_clear_timer > 0.0) st.look_clear_timer = max(0.0, st.look_clear_timer - dt);
  if (realistic) {
    if (st.mistake_cd > 0.0) st.mistake_cd = max(0.0, st.mistake_cd - dt);
    if (st.mistake_timer > 0.0) {
      st.mistake_timer = max(0.0, st.mistake_timer - dt);
      if (st.mistake_timer <= 0.0) st.mistake_kind = 0;
    }
    if (st.defend_timer > 0.0) {
      st.defend_timer = max(0.0, st.defend_timer - dt);
      if (st.defend_timer <= 0.0) {
        if (st.defend_state == 1) { st.defend_state = 2; st.defend_timer = 2.5; }
        else st.defend_state = 0;
      }
    }
  }

  const f64 skill = clamp(inputs[slot].skill, 0.0, 1.0);
  const f64 v = c.speed;
  const f64 vx = c.speed_own.x;
  const f64 vy = c.speed_own.y;
  const f64 beta_pre = (vx > 2.5) ? atan2(vy, vx) : 0.0;
  const f64 beta_abs_pre = abs(beta_pre);
  const M3 m_car = axes(c.q);
  const f64 car_heading = atan2(m_car.x.y, m_car.x.x);

  // Human-like green-light reaction delay (0.05..0.30 s, depends on skill and slot) when starting from standstill in neutral
  int cur_g_pre = (int)(c.gear >= 0 ? floor(c.gear + 0.5) : ceil(c.gear - 0.5));
  f64 u_slot_react = 0.5 * (slot_hash(slot, 4) + 1.0);
  f64 t_react = mix(0.24, 0.05, skill) + mix(0.06, 0.04, skill) * u_slot_react;
  if (st.launch_timer <= t_react && v < 1.0 && cur_g_pre == 0) {
    out.gear = 0.0;
    out.throttle = 0.20;
    out.brake = 0.60;
    out.clutch = 1.0;
    out.steer = 0.0;
    st.thr_prev = out.throttle;
    st.brk_prev = out.brake;
    st.clutch_prev = out.clutch;
    return;
  }

  // 1. Project onto optimised racing line
  f64 rs, ey, tx_now, ty_now, kappa_now, clrL, clrR, kerbL, kerbR, d_opt;
  project_on_race_line(c.pos.x, c.pos.y, c.pos.z, st.seg, rs, ey, tx_now, ty_now, kappa_now, clrL, clrR, kerbL, kerbR, d_opt);
  const f64 psi_p_now = atan2(ty_now, tx_now);
  const f64 head_diff = wrap_pi(psi_p_now - car_heading);

  // 2. Live grip estimate & stint thermal/wear awareness
  f64 wet_now = clamp(sim_weather.wet, 0.0, 1.0);
  f64 cold_lvl = 0.0, pickup_lvl = 0.0, eng_hot = 0.0, tyre_stress = 0.0, wear_fade = 0.0, wear_cliff = 0.0;
  if (realistic) {
    f64 vis_target = max(wet_now, max(0.58 * clamp(sim_weather.film, 0.0, 1.0), 0.58 * clamp(sim_weather.pools, 0.0, 1.0)));
    st.wet_vis = (st.tick <= 2) ? vis_target : mix(st.wet_vis, vis_target, dt * 0.65);

    f64 t_surf_sum = 0.0, t_core_sum = 0.0, t_surf_max = 0.0, t_core_max = 0.0;
    f64 w_max = 0.0, g_max = 0.0, bl_max = 0.0, pu_max = 0.0, b_max = 0.0;
    for (int w = 0; w < WHEELS; w++) {
      t_surf_sum += c.wheel[w].tyre_surface;
      t_core_sum += c.wheel[w].tyre_core;
      t_surf_max = max(t_surf_max, c.wheel[w].tyre_surface);
      t_core_max = max(t_core_max, c.wheel[w].tyre_core);
      w_max  = max(w_max,  c.wheel[w].wear);
      g_max  = max(g_max,  c.wheel[w].grain);
      bl_max = max(bl_max, c.wheel[w].blister);
      pu_max = max(pu_max, c.wheel[w].pickup);
      b_max  = max(b_max,  c.wheel[w].brake_temp);
    }
    f64 t_surf_avg = 0.25 * t_surf_sum;
    f64 t_core_avg = 0.25 * t_core_sum;
    f64 t_eff_avg = 0.65 * t_surf_avg + 0.35 * t_core_avg;
    f64 t_warm = (st.wet_vis > 0.45) ? 26.0 : (st.wet_vis > 0.18 ? 46.0 : 78.0);
    cold_lvl = clamp((t_warm - t_eff_avg) / 36.0, 0.0, 1.0);
    if (c.laps < 0.85 && cold_lvl > 0.05) cold_lvl = clamp(cold_lvl * (1.0 + 0.22 * st.trait_tyre), 0.0, 1.0);
    cold_lvl = clamp(cold_lvl + 0.60 * clamp(g_max - 0.04, 0.0, 1.0), 0.0, 1.0);
    pickup_lvl = clamp(pu_max - 0.08, 0.0, 1.0);
    wear_fade  = smooth(0.32, 0.78, w_max);
    wear_cliff = smooth(0.75, 0.98, w_max);

    f64 care_gain = mix(0.55, 1.15, st.trait_tyre);
    f64 t_core_lo = (st.wet_vis > 0.45) ? 58.0 : (st.wet_vis > 0.18 ? 78.0 : 103.5);
    f64 t_surf_lo = (st.wet_vis > 0.45) ? 65.0 : (st.wet_vis > 0.18 ? 86.0 : 126.0);
    f64 t_hot = smooth(t_surf_lo, t_surf_lo + 24.0, t_surf_max) * 0.55
              + smooth(t_core_lo, t_core_lo + 11.0, t_core_max) * 0.85
              + 0.85 * clamp(bl_max, 0.0, 1.0)
              + 0.55 * smooth(0.35, 0.85, w_max);
    f64 tm_tgt = clamp(t_hot * care_gain, 0.0, 1.0);
    st.tyre_manage = mix(st.tyre_manage, tm_tgt, dt * 0.65);
    tyre_stress = clamp(smooth(0.28, 0.85, w_max) + 0.75 * st.tyre_manage, 0.0, 1.0);

    bool carbon_brk = (cp.mass_ref < 1030.0 && cp.k_df > 0.0013);
    f64 brk_hot_lo = carbon_brk ? 745.0 : 555.0; // start managing before fast-spiking iron pads (>640 C) or carbon (>880 C) fade
    f64 bm_tgt = clamp(smooth(brk_hot_lo, brk_hot_lo + 85.0, b_max) * mix(0.85, 1.15, st.trait_tyre), 0.0, 1.0);
    st.brk_manage = mix(st.brk_manage, bm_tgt, dt * 0.90);

    // Engine coolant/oil heat: react early before 103 C water / 125 C oil power derate
    eng_hot = max(smooth(96.5, 105.0, c.water), smooth(115.0, 125.0, c.oil));
  }

  if (!realistic) {
    // Arcade: keep exact bit-for-bit original grip lookup
    f64 g_sum = 0.0, w_sum = 0.0;
    for (int w = 0; w < WHEELS; w++) {
      if (c.wheel[w].touching > 0.5 && c.wheel[w].load > 50.0) {
        f64 lw = c.wheel[w].load;
        g_sum += c.wheel[w].grip * lw;
        w_sum += lw;
      }
    }
    f64 grip_inst = (w_sum > 100.0) ? (g_sum / w_sum) / max(0.3, f.grip) : (1.0 - 0.40 * wet_now);
    grip_inst = clamp(grip_inst, 0.14, 1.08);
    if (st.tick <= 2) {
      st.grip_est = grip_inst;
    } else {
      f64 alpha_g = (grip_inst < st.grip_est) ? 0.12 : 0.025;
      if (sim_weather.pools > 0 && v > 32 && grip_inst < st.grip_est) alpha_g = 0.032;
      st.grip_est = mix(st.grip_est, grip_inst, alpha_g);
    }
  } else {
    // Realistic: feel grip with human delay from what the car does (never reads wheel.grip or wind)
    // Visual prior sees rain, standing pools, and dry rubber groove appearance via sim_ask_road
    if (wet_now < 0.20 && c.off_road < 0.5 && (st.tick <= 2 || ((st.tick + slot) & 31) == 0)) {
      const TrackNode &rn = g_trk.p[(st.seg + 5) % g_trk.n];
      SimRoad *rd = sim_ask_road(rn.cx, rn.cy, rn.cz);
      if (rd && rd->found > 0.5) {
        st.rub_vis = (st.tick <= 2) ? clamp(rd->rubber, 0.0, 1.0) : mix(st.rub_vis, clamp(rd->rubber, 0.0, 1.0), 0.03);
      }
    }
    f64 dry_rub_vis = 1.0 + 0.095 * (st.rub_vis - 0.52) * (1.0 - smooth(0.0, 0.20, st.wet_vis));
    f64 mu_vis = dry_rub_vis - 0.13 * smooth(0.0, 0.30, st.wet_vis) - 0.25 * st.wet_vis
               - 0.03 * clamp(sim_weather.pools, 0.0, 1.0) * smooth(0.45, 0.90, st.wet_vis);
    if (st.wet_vis > 0.15) mu_vis *= (1.0 + 0.03 * (st.trait_rain - 0.5) * st.wet_vis);
    mu_vis = clamp(mu_vis, 0.50, 1.05);
    f64 tyre_cap = clamp(1.0 - 0.08 * cold_lvl - 0.08 * wear_fade - 0.30 * wear_cliff, 0.55, 1.0);
    f64 mu_tgt = clamp(mu_vis * tyre_cap, 0.18, 1.055);

    if (st.tick <= 2) {
      st.grip_raw = mu_tgt;
      st.grip_est = mu_tgt;
    } else {
      f64 m_ratio = cp.mass_ref / max(100.0, c.mass);
      f64 k_df_a = cp.k_df * m_ratio * clamp(st.aero_feel, 0.65, 1.10);
      f64 az_g = G_ACC + k_df_a * v * v;
      f64 ls_g = clamp(1.0 - 0.195 * max(0.0, az_g / G_ACC - 1.05), 0.62, 1.0);
      f64 a_drag_still = cp.k_d * m_ratio * v * v;
      f64 a_drag_g = a_drag_still * clamp(st.aero_feel, 0.65, 1.15) + 0.015 * az_g + G_ACC * g_trk.p[st.seg].slope;
      f64 fz_tot_g = c.wheel[0].load + c.wheel[1].load + c.wheel[2].load + c.wheel[3].load;
      f64 fz_min_g = 0.16 * fz_tot_g;
      f64 min_sl = 0.0, max_sl = 0.0, sa_f = 0.0, sa_r = 0.0, w_wear_sum = 0.0;
      for (int w = 0; w < WHEELS; w++) {
        w_wear_sum += c.wheel[w].wear;
        if (c.wheel[w].touching > 0.5 && c.wheel[w].load >= fz_min_g) {
          min_sl = min(min_sl, c.wheel[w].slip_ratio);
          max_sl = max(max_sl, c.wheel[w].slip_ratio);
          f64 asa = abs(c.wheel[w].slip_angle);
          if (w < 2) sa_f = max(sa_f, asa); else sa_r = max(sa_r, asa);
        }
      }
      f64 sa_max = max(sa_f, sa_r);
      f64 beta_g = beta_abs_pre;
      f64 w_wear_avg = 0.25 * w_wear_sum;
      // Wet front-slip cap is 0.155 rad, so set wet sa_sat=0.142 below max_a so Sensation 2 always feels wet saturation!
      f64 sa_sat = mix(0.178, 0.142, wet_now) * (1.0 - 0.25 * clamp(w_wear_avg, 0.0, 1.0));

      // Seat-of-the-pants aero feel (tailwind/headwind/thin air) from straight-line full-throttle acceleration!
      if (v > 42.0 && st.thr_prev > 0.90 && abs(c.shifting) < 0.1 && c.limiter < 0.5 && c.clutch > 0.95
          && c.draught < 0.05 && c.off_road < 0.5 && abs(c.accel.y) < 3.0 && max_sl < 0.08 && a_drag_still > 0.45) {
        // 0.88 accounts for drivetrain efficiency (~0.926) and rotational inertia during high-gear pull
        f64 p_eng = max(0.0, c.torque) * (c.rpm * (PI / 30.0)) * 0.88;
        f64 a_exp = p_eng / (max(100.0, c.mass) * v) - a_drag_still - 0.015 * (G_ACC + cp.k_df * m_ratio * v * v) - G_ACC * g_trk.p[st.seg].slope;
        f64 aero_obs = clamp((a_drag_still - (c.accel.x - a_exp)) / a_drag_still, 0.62, 1.25);
        st.aero_feel = mix(st.aero_feel, aero_obs, 0.035);
      } else if (v < 30.0) {
        st.aero_feel = mix(st.aero_feel, 1.0, dt * 0.25);
      }

      if (c.off_road >= 1.5) {
        st.grip_raw = mix(st.grip_raw, 0.50, 0.10);
      } else if (v > 10.0) {
        // On dry roads, only infer grip from acceleration when tyres are planted (not unloaded going light over a crest/bump!)
        bool planted = (wet_now > 0.25) || (fz_tot_g > 0.76 * max(100.0, c.mass) * az_g);
        // Sensation 1: straight-line threshold lockup reveals true braking adhesion
        if (planted && st.brk_prev > 0.25 && min_sl < -0.16 && abs(c.accel.y) < 3.5) {
          f64 a_brk_obs = max(1.5, (-c.accel.x) - a_drag_g);
          f64 g_obs = clamp(a_brk_obs / max(3.0, cp.mu_brk * ls_g * az_g), 0.16, mu_tgt);
          st.grip_raw = mix(st.grip_raw, g_obs, 0.14);
        }
        // Sensation 2: loaded tyre past peak slip angle or body slide reveals true cornering adhesion
        if (planted && abs(c.accel.y) > 3.5) {
          f64 ax_b = max(0.0, (-c.accel.x) - a_drag_g);
          f64 a_comb = sqrt(ax_b * ax_b + c.accel.y * c.accel.y);
          if (sa_max > sa_sat || beta_g > 0.085) {
            f64 g_obs = clamp(a_comb / max(3.0, cp.mu_lat * ls_g * az_g), 0.16, mu_tgt);
            if (g_obs < st.grip_raw) st.grip_raw = mix(st.grip_raw, g_obs, 0.14);
            else st.grip_raw = mix(st.grip_raw, min(mu_tgt, g_obs), 0.05);
          } else if (abs(c.accel.y) > 4.5 * max(0.60, st.grip_est) && sa_max < sa_sat * 0.78 && beta_g < 0.045) {
            // Clean cornering below saturation rebuilds confidence toward visual + tyre-state prior
            // (requiring >= 0.28 g stops slicks in heavy rain from resetting upward on mild 0.2g bends!)
            st.grip_raw = mix(st.grip_raw, mu_tgt, 0.025);
          }
        }
        // Sensation 3: driven wheelspin under power reveals low rear traction
        if (planted && st.thr_prev > 0.45 && max_sl > 0.15 && abs(c.accel.y) < 5.0) {
          f64 a_acc_obs = max(0.8, c.accel.x + a_drag_g);
          f64 g_obs = clamp(a_acc_obs / max(2.5, 0.62 * cp.mu_acc * ls_g * az_g), 0.18, mu_tgt);
          if (g_obs < st.grip_raw) st.grip_raw = mix(st.grip_raw, g_obs, 0.07);
        }
        // Sensation 4: hydroplaning drag/float in standing water (temporary dip, recovers once clear)
        bool hydro = ((wet_now > 0.15 || sim_weather.pools > 0.25) && v > 22.0 && st.brk_prev < 0.05 && min_sl < -0.055);
        if (hydro) {
          st.grip_raw = mix(st.grip_raw, min(st.grip_raw, 0.44), 0.10);
        }
        // Worsening conditions (rain or tyre cliff) lower belief immediately; when puddles exist, clear straights recover puddle dips
        if (mu_tgt < st.grip_raw) {
          st.grip_raw = mix(st.grip_raw, mu_tgt, 0.025);
        } else if (sim_weather.pools > 0.25 && !hydro && st.grip_raw < min(0.58, mu_tgt) && abs(c.accel.y) < 2.0 && st.brk_prev < 0.05) {
          st.grip_raw = mix(st.grip_raw, min(0.58, mu_tgt), 0.012);
        }
      }

      // Human perception lag (140..280 ms dropping, slower confidence rebuild)
      f64 feel_skill = 0.6 * skill + 0.4 * (st.wet_vis > 0.20 ? st.trait_rain : st.trait_tyre);
      f64 tau_drop = mix(0.28, 0.14, feel_skill);
      f64 alpha_drop = dt / tau_drop;
      if (sim_weather.pools > 0 && v > 32.0) alpha_drop = min(alpha_drop, 0.032);
      f64 alpha_rise = dt / mix(2.6, 1.4, feel_skill);
      f64 alpha_g = (st.grip_raw < st.grip_est) ? alpha_drop : alpha_rise;
      st.grip_est = clamp(mix(st.grip_est, st.grip_raw, alpha_g), 0.16, 1.06);
    }
  }

  // 3. Stuck / spun detection & self-recovery (reverse gear + look before rejoining)
  bool pit_stop_hold = (inputs[slot].speed_limit > 0.0 && inputs[slot].speed_limit < 0.5);
  if (st.recovery_phase == 0) {
    bool facing_wrong = (cos(head_diff) < -0.35 && v < 8.0 && st.launch_timer > 0.6);
    if (!pit_stop_hold && st.launch_timer > 2.5 && v < 1.3) st.stuck_timer += dt;
    else st.stuck_timer = max(0.0, st.stuck_timer - 2.0 * dt);

    if (st.stuck_timer > 1.5 || facing_wrong) {
      st.recovery_phase = 1;
      st.recovery_timer = 1.7;
      st.stuck_timer = 0.0;
    }
  }

  if (st.recovery_phase > 0) {
    // Look before driving on / crossing track: check oncoming cars behind within 70 m
    bool traffic_close = false;
    for (int j = 0; j < CARS; j++) {
      if (j == slot || inputs[j].mode == 0 || cars[j].mass < 10.0) continue;
      if (abs(cars[j].pos.z - c.pos.z) > 4.5) continue;
      f64 ds = wrap_s(cars[j].line_s - c.line_s, g_trk.length_corridor);
      if (ds < -1.5 && ds > -70.0 && cars[j].speed > 10.0) {
        f64 tta = (-ds) / max(1.0, cars[j].speed);
        f64 lat_gap = abs(cars[j].line_side - c.line_side);
        if (tta < 2.6 && (lat_gap < 6.0 || (abs(ey) > 3.0 && (!realistic || abs(ey) < 8.5)))) {
          traffic_close = true;
          break;
        }
      }
    }
    // Pause manoeuvre timer while politely holding for oncoming traffic to pass
    if (!traffic_close) st.recovery_timer -= dt;
    f64 rpm_n = c.rpm / max(1000.0, c.rpm_max);
    // Smooth bite-point clutch so engine never stalls during 3-point recovery!
    auto rec_clutch = [&](f64 thr_cmd) {
      if (traffic_close) return 1.0;
      if (c.shifting < -0.5 || c.shifting > 0.5) return 1.0;
      f64 bite = smooth(0.32, 0.52, rpm_n) * smooth(0.05, 0.25, thr_cmd);
      f64 catchup = smooth(3.0, 8.0, v);
      return 1.0 - max(bite, catchup);
    };
    if (st.recovery_phase == 1) {
      // Reverse away from wall / swing nose toward forward track direction
      f64 steer_rev = (ey > 0.0) ? +0.90 : -0.90;
      if (cos(head_diff) < 0.0) steer_rev = (head_diff > 0.0) ? -0.95 : +0.95;
      f64 thr_rec = (c.off_road >= 2.5) ? 0.72 : 0.60;
      f64 max_s = 0.0;
      for (int w = 0; w < WHEELS; w++) max_s = max(max_s, abs(c.wheel[w].slip_ratio));
      if (max_s > 0.22) thr_rec *= max(0.35, 1.0 - (max_s - 0.22) * 1.4);
      if (v > 6.5) thr_rec = 0.0;
      out.gear = -1.0;
      out.steer = clamp(steer_rev, -1.0, 1.0);
      out.brake = traffic_close ? 0.85 : 0.0;
      out.throttle = traffic_close ? 0.0 : thr_rec;
      out.clutch = rec_clutch(out.throttle);
      if (!traffic_close && (st.recovery_timer <= 0.0 || (cos(head_diff) > 0.35 && abs(ey) < 5.5))) {
        st.recovery_phase = 2;
        st.recovery_timer = 2.6;
      }
      st.steer_prev = out.steer;
      st.clutch_prev = out.clutch;
      return;
    } else {
      // Forward straighten back toward track centerline
      f64 aim_ang = clamp(-ey * 0.10, -0.75, 0.75);
      f64 err_ang = wrap_pi(psi_p_now + aim_ang - car_heading);
      f64 thr_rec = (c.off_road >= 2.5) ? 0.75 : 0.65;
      f64 max_s = 0.0;
      for (int w = 0; w < WHEELS; w++) max_s = max(max_s, abs(c.wheel[w].slip_ratio));
      if (max_s > 0.22) thr_rec *= max(0.35, 1.0 - (max_s - 0.22) * 1.4);
      out.gear = 1.0;
      out.steer = clamp(err_ang * 1.6, -1.0, 1.0);
      out.brake = traffic_close ? 0.80 : 0.0;
      out.throttle = traffic_close ? 0.0 : thr_rec;
      out.clutch = rec_clutch(out.throttle);
      if (!traffic_close && (st.recovery_timer <= 0.0 || (cos(head_diff) > 0.82 && abs(ey) < 5.5 && v > 5.5))) {
        st.recovery_phase = 0;
        st.gear_cmd = 1;
      }
      st.steer_prev = out.steer;
      st.clutch_prev = out.clutch;
      return;
    }
  }

  // 4. Multi-car traffic, slipstream, overtaking, side-by-side etiquette & obstacle avoidance
  const f64 half_w = 0.5 * max(1.4, f.width);
  const f64 limL = max(0.0, clrL - half_w - 0.45);
  const f64 limR = max(0.0, clrR - half_w - 0.45);
  // Strict bounds that never cross into grass/gravel or walls even when overtaking
  f64 passLimL = min(limL, max(0.0, g_trk.p[st.seg].wallL - half_w - 0.65));
  f64 passLimR = min(limR, max(0.0, g_trk.p[st.seg].wallR - half_w - 0.65));
  if (realistic) {
    // Prevent pulling out into wide dead-end pit-exit aprons (>6.2 m from racing line) that pinch away ahead!
    int s4 = (st.seg + 4) % g_trk.n, s8 = (st.seg + 8) % g_trk.n;
    f64 aheadL = max(0.0, min(g_trk.p[s4].clrL, g_trk.p[s8].clrL) - half_w - 0.55);
    f64 aheadR = max(0.0, min(g_trk.p[s4].clrR, g_trk.p[s8].clrR) - half_w - 0.55);
    if (passLimL > 6.2) passLimL = min(passLimL, max(6.2, aheadL));
    if (passLimR > 6.2) passLimR = min(passLimR, max(6.2, aheadR));
  }

  f64 v_traffic = 1e9;
  f64 crowd = 0;
  f64 desired_side = 0.0;
  bool emergency_evade = false;
  bool overlap_any = false;
  f64 ahead_in_lane = 1e9;
  f64 behind_close = 1e9;
  f64 press_inst = 0.0;
  bool late_brake_duel = false;
  bool yield_faster_class = false;

  if (abs(inputs[slot].side) > 1e-4) {
    // External commanded lateral offset overrides tactical offset (relative to disc line -> convert to racing line)
    desired_side = clamp(inputs[slot].side - d_opt, -passLimR, passLimL);
  } else {
    // Single pass over active rivals in realistic mode (saves 2 full CARS loops!)
    int n_rivals = 0;
    bool fast_behind_rejoin = false;
    bool faster_class_behind = false;
    bool faster_class_alongside = false;
    bool same_class_attack = false;
    f64 attacker_n_rel = 0.0;
    const f64 L_trk = g_trk.length_corridor;
    const f64 my_n = ey; // offset from racing line (+ left)
    const f64 my_len = max(4.3, f.length);
    const f64 my_wid = max(1.85, f.width);
    const f64 my_pw = f.power / max(100.0, cp.mass_ref);

    if (!realistic) {
      for (int j = 0; j < CARS; j++) {
        if (j != slot && inputs[j].mode != 0 && cars[j].mass >= 10.0) n_rivals++;
      }
    }

    // Precompute relative curvilinear/local coordinates for active cars within [-55, +165] m
    struct NearCar {
      int idx;
      f64 s_loc;
      f64 n_rel;
      f64 oc_n;
      f64 speed;
      f64 ax;
      f64 eff_w; // combined lateral clearance half-sum (accounts for sideways/spun cars!)
      f64 o_len;
    };
    NearCar near[CARS];
    int n_near = 0;

    f64 closest_block_ds = 1e9;
    int blocker_k = -1;
    bool overlap_L = false, overlap_R = false;
    f64 clampL = passLimL, clampR = -passLimR;

    if (realistic) {
      const f64 inv_L_n = g_trk.n / max(1.0, L_trk);
      for (int j = 0; j < CARS; j++) {
        if (j == slot || inputs[j].mode == 0 || cars[j].mass < 10.0) continue;
        const SimCarState &oc = cars[j];
        n_rivals++;
        if (abs(oc.pos.z - c.pos.z) > 4.8) continue;

        f64 ds = wrap_s(oc.line_s - c.line_s, L_trk);
        if (ds < -1.0 && ds > -65.0 && oc.speed > v + 9.0) fast_behind_rejoin = true;

        int o_seg = (int)(mod_s(oc.line_s, L_trk) * inv_L_n);
        if (o_seg < 0) o_seg = 0; else if (o_seg >= g_trk.n) o_seg = g_trk.n - 1;

        // Multi-class & attacker detection behind us (up to 55 m back)
        if (ds < -2.0 && ds > -55.0) {
          f64 o_pw = g_car[j].valid ? (g_car[j].f.power / max(100.0, g_car[j].mass_ref)) : my_pw;
          bool much_faster = (o_pw > my_pw * 1.18) || (inputs[slot].speed_limit > 0.1 && oc.speed > v + 3.0);
          if (much_faster && oc.speed > v + 1.5) {
            faster_class_behind = true;
          } else if (!much_faster && ds > -26.0 && ds < -5.0 && oc.speed > v + 0.35) {
            f64 nr = (oc.line_side - g_trk.p[o_seg].d_opt) - my_n;
            if (abs(nr) < 4.8) { same_class_attack = true; attacker_n_rel = nr; }
          }
        }
        if (ds < -20.0 || ds > 165.0) continue;

        f64 s_loc, n_rel, oc_n;
        if (abs(ds) <= 20.0) {
          f64 dx = oc.pos.x - c.pos.x, dy = oc.pos.y - c.pos.y;
          s_loc = dx * tx_now + dy * ty_now;
          n_rel = dx * (-ty_now) + dy * tx_now;
          oc_n = my_n + n_rel;
        } else {
          s_loc = ds;
          oc_n = oc.line_side - g_trk.p[o_seg].d_opt;
          n_rel = oc_n - my_n;
        }

        f64 o_wid = g_car[j].valid ? max(1.8, g_car[j].f.width) : 2.0;
        f64 o_len = g_car[j].valid ? max(4.3, g_car[j].f.length) : 4.6;
        f64 o_proj_w = o_wid;
        // Only compute projected sideways footprint when car is slow/spun or close
        if (oc.speed < 25.0 || abs(ds) < 35.0) {
          const Q &oq = oc.q;
          f64 ox_x = 1.0 - 2.0 * (oq.y * oq.y + oq.z * oq.z);
          f64 ox_y = 2.0 * (oq.x * oq.y + oq.w * oq.z);
          f64 cos_o = abs(ox_x * g_trk.p[o_seg].tx + ox_y * g_trk.p[o_seg].ty);
          f64 sin_o = sqrt(max(0.0, 1.0 - min(1.0, cos_o * cos_o)));
          o_proj_w = o_wid * cos_o + o_len * sin_o;
        }
        f64 eff_w = 0.5 * (my_wid + o_proj_w);

        near[n_near] = { j, s_loc, n_rel, oc_n, oc.speed, oc.accel.x, eff_w, o_len };

        // Faster class pulled out beside us on a straight -> subtle throttle ease so pass finishes cleanly
        if (s_loc > -14.0 && s_loc < 5.0 && abs(n_rel) > eff_w + 0.35 && abs(n_rel) < eff_w + 4.5) {
          f64 o_pw = g_car[j].valid ? (g_car[j].f.power / max(100.0, g_car[j].mass_ref)) : my_pw;
          if (o_pw > my_pw * 1.18 && oc.speed > v + 0.5) faster_class_alongside = true;
        }

        // Side-by-side overlap etiquette: always leave a full car's width plus safety margin
        f64 sbs_margin = 0.80 + 0.08 * wet_now;
        if (abs(s_loc) < 0.5 * (my_len + o_len) + 2.0) {
          if (n_rel > 0.0 && n_rel < eff_w + 3.2) {
            overlap_L = true;
            clampL = min(clampL, oc_n - (eff_w + sbs_margin));
          } else if (n_rel <= 0.0 && n_rel > -(eff_w + 3.2)) {
            overlap_R = true;
            clampR = max(clampR, oc_n + (eff_w + sbs_margin));
          }
        }

        if (s_loc > 0.5 * my_len && s_loc < 155.0) {
          bool slow_obs = (oc.speed < max(8.0, 0.55 * v));
          f64 lane_tol = slow_obs ? (eff_w + 1.05) : (eff_w + 0.65);
          if (abs(n_rel) < lane_tol && s_loc < closest_block_ds) {
            closest_block_ds = s_loc;
            blocker_k = n_near;
          }
          if (abs(n_rel) < eff_w + 0.90) ahead_in_lane = min(ahead_in_lane, s_loc);
        }
        if (s_loc < -1.0 && s_loc > -22.0 && abs(n_rel) < 4.5) {
          behind_close = min(behind_close, -s_loc);
          press_inst = max(press_inst, smooth(22.0, 5.0, -s_loc));
        }
        if (abs(s_loc) < 8.0 && abs(n_rel) < 4.5) press_inst = max(press_inst, 0.85);
        if (wet_now > 0 && s_loc > -8 && s_loc < 38) crowd = max(crowd, smooth(38, 6, s_loc));
        n_near++;
      }
    }

    st.wander_phase += dt * (0.55 + 0.25 * (1.0 - skill));
    f64 wander = (1.0 - skill) * 0.38 * sin(st.wander_phase);
    if (realistic) wander *= (1.35 - 0.70 * st.trait_steady);
    f64 tx_sp, ty_sp, k_sp, vp_sp;
    sample_race_line(rs + clamp(v * 2.0, 50.0, 120.0), st.seg, tx_sp, ty_sp, k_sp, vp_sp, cp);
    f64 straight_w = clamp(1.0 - max(abs(kappa_now), abs(k_sp)) * 200.0, 0.0, 1.0);
    f64 race_spread = (n_rivals > 0) ? (st.style_side * 1.9 * straight_w) : (0.0);
    if (realistic) {
      // Slower class letting faster class pass: hold a rock-steady predictable racing line without jumping aside!
      if (faster_class_behind) {
        wander *= 0.15;
        race_spread *= 0.20;
      } else {
        // Personal cornering line: some hug the apex kerb, others run a slightly wider arc (~0..0.48 m), staying clear of outer grass
        f64 k_ref_dir = (abs(kappa_now) >= abs(k_sp)) ? kappa_now : k_sp;
        f64 corner_w = smooth(0.002, 0.012, max(abs(kappa_now), abs(k_sp)));
        f64 sgn_k = (k_ref_dir >= 0.0) ? 1.0 : -1.0;
        f64 apex_margin = 0.24 * (st.trait_line + 1.0); // [0..0.48 m] wider than tightest kerb apex
        f64 line_pref = (-apex_margin * sgn_k) * corner_w + (n_rivals == 0 ? 0.35 * st.trait_line * straight_w : 0.0);
        f64 safeL = max(0.0, passLimL - 0.45), safeR = max(0.0, passLimR - 0.45);
        race_spread += clamp(line_pref, -safeR, safeL);
      }
      if (faster_class_alongside && straight_w > 0.45 && v > 25.0) yield_faster_class = true;
    }
    if (wet_now > 0) race_spread *= 1 - 0.55 * wet_now;
    if (!realistic) {
      if (sim_weather.pools > 0.4 && straight_w > 0 && v > 18) {
        if ((st.tick & 7) == 0) {
          const int ahead = (st.seg + int(v * g_trk.n / g_trk.length_race)) % g_trk.n;
          const auto &p = g_trk.p[ahead];
          auto water = [&](f64 d) { return sim_depth(p.rx + p.nx*d, -p.ry - p.ny*d, p.d_opt + d); };
          f64 here = water(race_spread), shift = 0;
          if (here > 2.0) {
            f64 l = water(race_spread + 1), r = water(race_spread - 1);
            if (min(l, r) + 0.5 < here) shift = l < r ? 1 : -1;
          }
          st.water_side = mix(st.water_side, shift, 0.28);
        }
        race_spread += st.water_side * straight_w;
      }
    } else {
      const f64 wet_search = smooth(0.28, 0.58, max(wet_now, 0.85 * clamp(sim_weather.pools, 0.0, 1.0)));
      if (wet_search > 0.05 && v > 14.0) {
        if (((st.tick + slot) & 31) == 0) {
          const f64 d_scan = clamp(v * 0.85, 18.0, 52.0);
          const int ahead = (st.seg + (int)(d_scan * g_trk.n / max(1.0, g_trk.length_race))) % g_trk.n;
          const auto &p = g_trk.p[ahead];
          const f64 wLimL = min(max(0.0, p.clrL - half_w - 0.85), max(0.0, p.wallL - half_w - 1.10));
          const f64 wLimR = min(max(0.0, p.clrR - half_w - 0.85), max(0.0, p.wallR - half_w - 1.10));
          const f64 max_shift = mix(2.25, 1.35, smooth(0.008, 0.025, abs(p.kappa)));
          f64 cands[3] = { 0.0, min(wLimL, max_shift), -min(wLimR, max_shift) };
          f64 best_d = 0.0, best_sc = -1e9;
          for (int ci = 0; ci < 3; ci++) {
            f64 d = cands[ci];
            if (ci > 0 && abs(d) < 0.65) continue;
            f64 wx = p.rx + p.nx * d, wy = p.ry + p.ny * d, d_disc = p.d_opt + d;
            f64 w_mm = sim_depth(wx, -wy, d_disc);
            f64 rub_pen = 0.0, marb_pen = 0.0;
            SimRoad *rd = sim_ask_road(wx, wy, p.rz);
            if (rd && rd->found > 0.5) {
              w_mm = max(w_mm, rd->water);
              rub_pen = rd->rubber * wet_now * 0.095;
              marb_pen = rd->marbles * 0.065 + rd->dirt * 0.10;
            } else {
              f64 ad = abs(d_disc);
              rub_pen = max(0.0, 0.090 * wet_now - 0.035) / (1.0 + 0.39 * ad * ad);
              if (ad > 3.2) marb_pen = min(0.08, 0.015 * (ad - 3.2));
            }
            f64 water_pen = 0.024 * w_mm + 0.075 * max(0.0, w_mm - 1.8);
            f64 geo_pen = 0.006 * abs(d);
            if (abs(p.kappa) > 0.005 && d * p.kappa < 0.0) geo_pen *= 0.55;
            // Small stickiness prevents tiny road-washout noise from flipping left<->right across the track
            f64 stick = 0.014 * clamp(1.0 - abs(d - st.water_side) * 0.5, 0.0, 1.0);
            f64 sc = stick - (rub_pen + marb_pen + water_pen + geo_pen);
            if (sc > best_sc) { best_sc = sc; best_d = d; }
          }
          f64 rain_skill = mix(0.35, 1.0, st.trait_rain) * wet_search;
          st.water_side = mix(st.water_side, best_d * rain_skill, 0.24);
        }
        f64 safeWL = max(0.0, passLimL - 0.45), safeWR = max(0.0, passLimR - 0.45);
        race_spread += clamp(st.water_side, -safeWR, safeWL);
      } else if (abs(st.water_side) > 1e-4) {
        st.water_side *= (1.0 - dt * 0.8);
      }
    }
    desired_side = clamp(wander + race_spread, -passLimR, passLimL);

    // Hold grid column cleanly during standing-start acceleration sprint so staggered rows never cut into adjacent column
    if (st.launch_timer < 5.2 && n_rivals > 0 && abs(kappa_now) < 0.004 && abs(k_sp) < 0.005) {
      f64 hold_w = 1.0 - smooth(3.6, 5.2, st.launch_timer);
      desired_side = mix(desired_side, clamp(ey, -passLimR, passLimL), hold_w);
    } else if (st.launch_timer < 2.0) {
      f64 hold_w = 1.0 - smooth(0.5, 2.0, st.launch_timer);
      desired_side = mix(desired_side, clamp(ey, -passLimR, passLimL), hold_w);
    }

    if (!realistic) {
      for (int j = 0; j < CARS; j++) {
        if (j == slot || inputs[j].mode == 0 || cars[j].mass < 10.0) continue;
        const SimCarState &oc = cars[j];
        if (abs(oc.pos.z - c.pos.z) > 4.8) continue;

        f64 ds = wrap_s(oc.line_s - c.line_s, L_trk);
        if (ds < -20.0 || ds > 165.0) continue;

        f64 s_loc, n_rel, oc_n;
        if (abs(ds) <= 20.0) {
          f64 dx = oc.pos.x - c.pos.x, dy = oc.pos.y - c.pos.y;
          s_loc = dx * tx_now + dy * ty_now;
          n_rel = dx * (-ty_now) + dy * tx_now;
          oc_n = my_n + n_rel;
        } else {
          s_loc = ds;
          int j_seg = (int)(mod_s(oc.line_s, L_trk) / max(1.0, L_trk) * g_trk.n);
          if (j_seg < 0) j_seg = 0;
          if (j_seg >= g_trk.n) j_seg = g_trk.n - 1;
          oc_n = oc.line_side - g_trk.p[j_seg].d_opt;
          n_rel = oc_n - my_n;
        }

        f64 o_wid = g_car[j].valid ? max(1.8, g_car[j].f.width) : 2.0;
        f64 o_len = g_car[j].valid ? max(4.3, g_car[j].f.length) : 4.6;
        M3 om = axes(oc.q);
        int o_seg = (int)(mod_s(oc.line_s, L_trk) / max(1.0, L_trk) * g_trk.n);
        if (o_seg < 0 || o_seg >= g_trk.n) o_seg = st.seg;
        f64 cos_o = abs(om.x.x * g_trk.p[o_seg].tx + om.x.y * g_trk.p[o_seg].ty);
        f64 sin_o = sqrt(max(0.0, 1.0 - min(1.0, cos_o * cos_o)));
        f64 o_proj_w = o_wid * cos_o + o_len * sin_o;
        f64 eff_w = 0.5 * (my_wid + o_proj_w);

        near[n_near] = { j, s_loc, n_rel, oc_n, oc.speed, oc.accel.x, eff_w, o_len };

        if (abs(s_loc) < 0.5 * (my_len + o_len) + 2.0) {
          if (n_rel > 0.0 && n_rel < eff_w + 3.2) {
            overlap_L = true;
            clampL = min(clampL, oc_n - (eff_w + 0.72));
          } else if (n_rel <= 0.0 && n_rel > -(eff_w + 3.2)) {
            overlap_R = true;
            clampR = max(clampR, oc_n + (eff_w + 0.72));
          }
        }

        if (s_loc > 0.5 * my_len && s_loc < 155.0) {
          bool slow_obs = (oc.speed < max(8.0, 0.55 * v));
          f64 lane_tol = slow_obs ? (eff_w + 1.05) : (eff_w + 0.65);
          if (abs(n_rel) < lane_tol && s_loc < closest_block_ds) {
            closest_block_ds = s_loc;
            blocker_k = n_near;
          }
        }
        if (wet_now > 0 && s_loc > -8 && s_loc < 38) crowd = max(crowd, smooth(38, 6, s_loc));
        n_near++;
      }
    }
    overlap_any = (overlap_L || overlap_R);
    if (realistic) st.pressure = mix(st.pressure, press_inst, dt * (press_inst > st.pressure ? 1.2 : 0.4));

    // FIA one defensive move (realistic mode: cover inside once on straight when challenged by same-class rival;
    // NEVER move under braking, NEVER weave, NEVER block a faster class, always leave a car's width!)
    if (realistic && !faster_class_behind && blocker_k < 0 && st.launch_timer > 8.0 && wet_now < 0.55 && inputs[slot].speed_limit < 0.1) {
      f64 tx_d, ty_d, k_d_up, vp_d;
      sample_race_line(rs + clamp(v * 2.4, 65.0, 210.0), st.seg, tx_d, ty_d, k_d_up, vp_d, cp);
      if (st.defend_state == 0 && same_class_attack && !overlap_any && st.brk_prev < 0.05
          && v > 25.0 && abs(kappa_now) < 0.006 && abs(k_d_up) > 0.005 && st.trait_courage > 0.22) {
        f64 in_sgn = (k_d_up > 0.0) ? +1.0 : -1.0;
        // Leave at least one car's width on the outside of the track for the attacker
        f64 avail_in = (in_sgn > 0.0) ? max(0.0, passLimL - 0.30) : max(0.0, passLimR - 0.30);
        f64 avail_out = (in_sgn > 0.0) ? passLimR : passLimL;
        if (avail_in > 0.80 && (avail_in + avail_out) > my_wid + 1.0) {
          f64 def_off = in_sgn * min(2.3, avail_in);
          // Don't move directly across an attacker who already pulled fully alongside/past
          if ((in_sgn * attacker_n_rel) < 1.2) {
            st.defend_state = 1;
            st.defend_side = def_off;
            st.defend_timer = 4.2;
          }
        }
      } else if (st.defend_state == 1) {
        // Hold the one defensive line firmly; transition to cooldown once braking or cornering starts
        if (st.brk_prev > 0.12 || abs(kappa_now) > 0.007 || !same_class_attack) {
          st.defend_state = 2;
          st.defend_timer = 2.5;
        } else {
          desired_side = clamp(st.defend_side, -passLimR, passLimL);
        }
      }
    } else if (realistic && st.defend_state == 1 && (faster_class_behind || st.brk_prev > 0.12)) {
      st.defend_state = 2;
      st.defend_timer = 2.5;
    }

    // Slight corner-speed prudence when running genuinely side-by-side into a high-g bend
    f64 ay_now_est = abs(kappa_now) * v * v;
    f64 ay_avail_est = cp.mu_lat * st.grip_est * (G_ACC + cp.k_df * v * v);
    if ((overlap_L || overlap_R) && (ay_now_est > 0.45 * ay_avail_est || abs(kappa_now) > 0.010) && v > 20.0) {
      f64 tx_c, ty_c, k_c_tmp, vp_c;
      sample_race_line(rs + 10.0, st.seg, tx_c, ty_c, k_c_tmp, vp_c, cp);
      f64 sbs_scale = realistic ? (sqrt(clamp(st.grip_est, 0.16, 1.04)) * (0.94 - 0.05 * wet_now)) : 0.94;
      v_traffic = min(v_traffic, vp_c * sbs_scale);
    }

    if (blocker_k >= 0) {
      const NearCar &bl = near[blocker_k];
      f64 closing = v - bl.speed;
      // On a standing-start grid (cars spaced ~18 m apart in each column), don't swerve out at low speed
      // unless the car ahead is genuinely stalled or noticeably slower!
      bool in_launch = (st.launch_timer < 4.5 && abs(kappa_now) < 0.004 && (!realistic || v < 36.0));
      bool stalled_ahead = (st.launch_timer > 1.2 && bl.speed < 2.5 && v > bl.speed + 2.0);
      f64 tx_up, ty_up, k_up, vp_up;
      sample_race_line(rs + clamp(v * 1.6, 25.0, 110.0), st.seg, tx_up, ty_up, k_up, vp_up, cp);
      bool slow_obstacle = realistic
        ? ((!in_launch && (bl.speed < min(max(8.0, 0.55 * v), 0.72 * vp_up)
                           || (closing > 7.5 && bl.speed < 0.75 * vp_up && abs(k_up) < 0.012))) || stalled_ahead)
        : ((!in_launch && (bl.speed < max(8.0, 0.55 * v) || closing > 7.5)) || stalled_ahead);
      bool want_pass = slow_obstacle
        || (in_launch ? (closing > 2.8 && bl.s_loc < 24.0 && v > 14.0)
                      : (realistic && wet_now < 0.25 ? ((closing > 0.35 && bl.s_loc < 48.0) || (bl.s_loc < 26.0))
                                                     : ((closing > 0.6 && bl.s_loc < 38.0) || (bl.s_loc < 20.0))));

      // Do not initiate a new pass in a high-g corner or right into a tight hairpin/chicane
      f64 ay_demand = max(abs(kappa_now), abs(k_up)) * v * v;
      f64 ay_avail = cp.mu_lat * st.grip_est * (G_ACC + cp.k_df * v * v);
      f64 hi_g_lim = (realistic && wet_now < 0.25) ? 0.50 : 0.48;
      bool tight_entry = (realistic && abs(k_up) > 0.022 && bl.s_loc > 9.0);
      bool high_g_corner = (!slow_obstacle && (ay_demand > hi_g_lim * ay_avail || abs(kappa_now) > 0.012 || abs(k_up) > 0.016 || tight_entry) && bl.s_loc > 6.0);
      if (wet_now > 0.25 && !slow_obstacle && (closing < 1.8 || ay_demand > 0.27 * ay_avail)) want_pass = false;
      f64 pull_dist = (realistic && wet_now < 0.25) ? max(mix(20.0, 14.0, st.trait_courage), 0.26 * v + 5.5) : 18.0;
      f64 tow_max = (realistic && wet_now < 0.25) ? 80.0 : 48.0;
      bool can_tow = !realistic || wet_now > 0.25 || (v > 27.0 && bl.speed > 25.0);
      if (!slow_obstacle && can_tow && bl.s_loc > pull_dist && bl.s_loc < tow_max && closing < 3.5 && ay_demand < 0.30 * ay_avail) {
        if (realistic && eng_hot > 0.10) {
          // Engine running hot in 90 m wake: pull laterally into clean air to cool radiators!
          f64 cool_L = bl.oc_n + bl.eff_w + 1.05;
          f64 cool_R = bl.oc_n - bl.eff_w - 1.05;
          bool okCL = !overlap_L && (cool_L <= passLimL);
          bool okCR = !overlap_R && (cool_R >= -passLimR);
          if (okCL && (!okCR || (passLimL - cool_L >= cool_R + passLimR))) desired_side = clamp(cool_L, -passLimR, passLimL);
          else if (okCR) desired_side = clamp(cool_R, -passLimR, passLimL);
        } else {
          desired_side = clamp(bl.oc_n, -passLimR, passLimL);
        }
      } else if (want_pass && !high_g_corner) {
        // Give up cleanly if we reach corner entry/braking without real overlap against a competitive-pace rival
        bool give_up = false;
        if (realistic && !slow_obstacle && bl.speed > 24.0) {
          bool into_corner = (abs(kappa_now) > 0.009 || (st.brk_prev > 0.20 && abs(k_up) > 0.010));
          if (into_corner && bl.s_loc > 0.5 * (my_len + bl.o_len) + 1.2 && closing < 2.5) give_up = true;
          if (st.overtake_side != 0 && (st.overtake_side * kappa_now < -0.007) && bl.s_loc > 2.5 && closing < 0.2) give_up = true;
        }
        if (give_up) {
          st.overtake_side = 0;
          st.overtake_timer = 0.0;
        } else {
          if (slow_obstacle && bl.s_loc < 145.0) emergency_evade = true;
          f64 pass_gap = bl.eff_w + (slow_obstacle ? 1.55 : (realistic ? (0.88 + 0.35 * wet_now) : 1.05));
          f64 candL = bl.oc_n + pass_gap;
          f64 candR = bl.oc_n - pass_gap;
          f64 limL_use = (slow_obstacle && (!realistic || (wet_now <= 0.25 && bl.speed < 6.0))) ? (passLimL + kerbL + 0.70) : passLimL;
          f64 limR_use = (slow_obstacle && (!realistic || (wet_now <= 0.25 && bl.speed < 6.0))) ? (passLimR + kerbR + 0.70) : passLimR;
          bool okL = !overlap_L && (candL <= limL_use);
          bool okR = !overlap_R && (candR >= -limR_use);

          for (int k = 0; k < n_near; k++) {
            if (k == blocker_k) continue;
            const NearCar &nk = near[k];
            if (nk.s_loc > -8.0 && nk.s_loc < bl.s_loc + 20.0) {
              if (abs(nk.oc_n - candL) < nk.eff_w + 0.55) okL = false;
              if (abs(nk.oc_n - candR) < nk.eff_w + 0.55) okR = false;
            }
          }

          if (st.overtake_timer <= 0.0 || (st.overtake_side > 0 && !okL) || (st.overtake_side < 0 && !okR)) {
            if (okL && okR) {
              if (slow_obstacle) {
                st.overtake_side = (limL_use - candL > candR + limR_use) ? +1 : -1;
              } else if (abs(k_up) > 0.004) {
                st.overtake_side = (k_up > 0.0) ? +1 : -1; // prefer inside of upcoming corner
              } else {
                st.overtake_side = (bl.n_rel <= 0.0) ? +1 : -1;
              }
            } else if (okL) {
              st.overtake_side = +1;
            } else if (okR) {
              st.overtake_side = -1;
            } else {
              st.overtake_side = 0;
            }
            if (st.overtake_side != 0) st.overtake_timer = 1.6;
          }

          if (st.overtake_side > 0 && okL) desired_side = clamp(candL, -limR_use, limL_use);
          else if (st.overtake_side < 0 && okR) desired_side = clamp(candR, -limR_use, limL_use);

          // Courageous late braking on the inside only once clearly pulled out alongside (never diving from behind!)
          if (realistic && !slow_obstacle && st.overtake_side != 0 && (st.overtake_side * k_up > 0.006)
              && bl.s_loc < 8.5 && abs(bl.n_rel) > bl.eff_w + 0.35 && wet_now < 0.35 && st.tyre_manage < 0.40 && st.brk_manage < 0.40) {
            late_brake_duel = true;
          }
        }
      }
    } else {
      // Hold committed passing lane until we draw alongside or clear the car we pulled out to pass
      if (realistic && st.overtake_side != 0 && st.overtake_timer > 0.0) {
        for (int k = 0; k < n_near; k++) {
          const NearCar &nk = near[k];
          if (nk.s_loc > -2.0 && nk.s_loc < 24.0 && abs(nk.n_rel) < nk.eff_w + 2.4) {
            f64 hold_gap = nk.eff_w + 0.85 + 0.30 * wet_now;
            f64 hold_side = clamp(nk.oc_n + st.overtake_side * hold_gap, -passLimR, passLimL);
            if (st.overtake_side > 0) desired_side = max(desired_side, hold_side);
            else                      desired_side = min(desired_side, hold_side);
          }
        }
      }
      if (st.overtake_timer <= 0.0) st.overtake_side = 0;
    }

    // Apply side-by-side safety clamps
    if (clampR <= clampL) desired_side = clamp(desired_side, clampR, clampL);
    else desired_side = clamp(0.5 * (clampL + clampR), -passLimR, passLimL);

    // If engine is running hot in a 90 m wake on a straight, step out into clean air to cool radiators
    if (realistic && eng_hot > 0.15 && c.draught > 0.10 && abs(kappa_now) < 0.006 && !overlap_any && st.overtake_side == 0) {
      f64 cool_off = (passLimL - desired_side >= desired_side + passLimR) ? +2.2 : -2.2;
      desired_side = clamp(desired_side + cool_off * smooth(0.15, 0.55, eng_hot), -passLimR, passLimL);
      if (clampR <= clampL) desired_side = clamp(desired_side, clampR, clampL);
    }

    // Mistake type 3 (run wide): smooth outward excursion toward outer kerb (stays on-road/kerb, not 3 wheels into grass!)
    if (realistic && st.mistake_kind == 3 && st.mistake_dur > 0.05) {
      if (overlap_any || c.off_road >= 0.5) {
        st.mistake_kind = 0; st.mistake_timer = 0.0;
      } else {
        f64 frac = 1.0 - clamp(st.mistake_timer / st.mistake_dur, 0.0, 1.0);
        f64 bump = 4.0 * frac * (1.0 - frac); // smooth arch 0 -> 1 -> 0
        f64 safeML = max(0.0, passLimL - 0.55), safeMR = max(0.0, passLimR - 0.55);
        desired_side = clamp(desired_side + st.mistake_mag * bump, -safeMR, safeML);
        if (clampR <= clampL) desired_side = clamp(desired_side, clampR, clampL);
      }
    }

    if (wet_now > 0.25 && (!emergency_evade || realistic)) desired_side = clamp(desired_side, -passLimR, passLimL);

    // Safe rejoin after off-road excursion or spin: stay near the road edge until fast oncoming traffic passes!
    if ((c.off_road >= 1.0 || (v < 15.0 && st.launch_timer > 6.0 && abs(ey) > 1.8)) && n_rivals > 0) {
      bool fast_behind = fast_behind_rejoin;
      if (!realistic) {
        for (int j = 0; j < CARS; j++) {
          if (j == slot || inputs[j].mode == 0 || cars[j].mass < 10.0) continue;
          f64 ds = wrap_s(cars[j].line_s - c.line_s, L_trk);
          if (ds < -1.0 && ds > -65.0 && cars[j].speed > v + 9.0) { fast_behind = true; break; }
        }
      }
      if (fast_behind) {
        if (ey > 0.0) desired_side = max(desired_side, passLimL);
        else desired_side = min(desired_side, -passLimR);
      }
    }

    // Universal collision-avoidance braking check across ALL cars ahead (never blindsided by a 2nd car!)
    f64 a_safe_base = realistic
      ? max(2.2, 0.66 * cp.mu_brk * st.grip_est * st.brk_eff_est * G_ACC * (1.0 - 0.16 * wet_now))
      : max(4.0, 0.72 * cp.mu_brk * st.grip_est * st.brk_eff_est * G_ACC);
    for (int k = 0; k < n_near; k++) {
      const NearCar &nk = near[k];
      if (nk.s_loc <= 0.5 * my_len || nk.s_loc > 155.0) continue;
      bool in_cur_lane = (abs(nk.n_rel) < nk.eff_w + 0.50);
      bool in_tgt_lane = (abs(nk.oc_n - desired_side) < nk.eff_w + 0.45);
      // React to brake lights of the car ahead (decelerating car will be slower 0.4 s from now)
      f64 v_ahead_eff = max(0.0, nk.speed + min(0.0, nk.ax) * 0.40);
      f64 dv_close = max(0.0, v - v_ahead_eff);
      f64 clear_dist = 0.5 * (my_len + nk.o_len) + 3.5 + 0.20 * dv_close;
      // Check if we can actually clear laterally before reaching a much slower/stopped car
      bool cant_clear_lat = false;
      if (in_cur_lane && dv_close > 5.0) {
        f64 t_reach = max(0.05, (nk.s_loc - 0.5 * (my_len + nk.o_len)) / dv_close);
        f64 lat_need = max(0.0, (nk.eff_w + 0.70) - abs(nk.n_rel));
        if (lat_need / 3.0 > t_reach * 0.85) cant_clear_lat = true;
      }
      bool in_path = in_tgt_lane || (in_cur_lane && (nk.s_loc < clear_dist || cant_clear_lat));
      if (in_path) {
        // During straight launch acceleration (car ahead accelerating, not braking), keep tight launch spacing so
        // rear grid rows don't lift off unnecessarily; engage full T1 accordion cushion once approaching T1 or braking!
        bool launch_accel = (st.launch_timer < 6.0 && nk.ax > -1.5 && abs(kappa_now) < 0.004 && nk.speed > 1.0);
        f64 t1_extra = (!launch_accel && st.launch_timer < (realistic ? 22.0 : 16.0)) ? 3.2 : 0.0;
        f64 d_buf = launch_accel ? (1.5 + 0.12 * v) : (2.4 + 0.20 * v + t1_extra);
        if (!launch_accel) d_buf += (realistic ? 0.25 : 0.16) * wet_now * v;
        f64 gap = max(0.0, nk.s_loc - 0.5 * (my_len + nk.o_len) - d_buf);
        f64 v_allow = sqrt(max(0.0, v_ahead_eff * v_ahead_eff + 2.0 * a_safe_base * gap));
        if (wet_now > 0.25 && !launch_accel && in_cur_lane) {
          f64 shortfall = d_buf + 0.5 * (my_len + nk.o_len) - nk.s_loc;
          if (shortfall > 0) v_allow = max(0, v_allow - min(4.0, 0.45 * shortfall));
        }
        if (nk.s_loc < 0.5 * (my_len + nk.o_len) + (launch_accel ? 1.5 : 2.5) && in_cur_lane) {
          v_allow = min(v_allow, max(0.0, v_ahead_eff - 3.0));
        }
        v_traffic = min(v_traffic, v_allow);
      }
    }
  }

  // Smooth lateral target so lane changes never jerk steering (faster when evading a sudden obstacle)
  f64 max_lat_v = emergency_evade ? 6.5 : ((v > 15.0) ? 3.4 : 2.0);
  f64 ds_side = clamp(desired_side - st.side_target, -max_lat_v * dt, max_lat_v * dt);
  st.side_target += ds_side;

  // 5. Lateral steering control (Gerdes-Kapania nonlinear FF + Stanley/tangent FB + Goh-Gerdes slide catch)
  f64 t_prev = mix(0.16, 0.11, skill);
  f64 d_prev = clamp(v * t_prev, 2.5, 22.0);
  f64 tx_p, ty_p, kappa_prev, v_prof_prev;
  sample_race_line(rs + d_prev, st.seg, tx_p, ty_p, kappa_prev, v_prof_prev, cp);
  f64 psi_prev = atan2(ty_p, tx_p);

  // Velocity heading blended with chassis heading at low speed
  f64 psi_vel = (v > 1.5) ? atan2(c.vel.y, c.vel.x) : car_heading;
  f64 vel_w = smooth(1.5, 6.0, v);
  f64 psi_eff = wrap_pi(car_heading + vel_w * wrap_pi(psi_vel - car_heading));

  f64 e_psi = wrap_pi(psi_prev - psi_eff);
  f64 e_y = ey - st.side_target; // + = car is left of target -> need right (-) steer
  f64 edot_y = v * sin(wrap_pi(psi_eff - psi_p_now));

  // Slides & yaw-rate damping (road-wheel-scaled so front slip angle actually reverses during oversteer!)
  f64 lock_rad = max(0.25, f.lock);
  f64 beta = beta_pre;
  f64 dr = c.omega_own.z - vx * kappa_now;
  f64 beta_abs = beta_abs_pre;
  // As sideslip builds past 4 deg, fade turn-in feedforward & cross-track aggression so countersteer wins
  f64 slide_fade = smooth(0.06, 0.18, beta_abs);
  f64 track_w = 1.0 - 0.70 * slide_fade;

  // Feedforward (road wheel angle -> normalized steering wheel)
  f64 delta_ff = (1.0 - 0.85 * slide_fade) * (f.wheelbase * kappa_prev + st.kus_est * kappa_prev * v * v) / lock_rad;

  // Gently adapt understeer gradient online during clean steady cornering (works for all 46 cars!)
  if (v > 14.0 && abs(c.accel.y) > 4.0 && beta_abs < 0.07 && c.off_road < 0.5 && abs(kappa_now) > 0.003) {
    f64 road_st = 0.5 * (c.wheel[0].steer + c.wheel[1].steer);
    f64 cur_k = c.omega_own.z / max(5.0, vx);
    f64 kus_obs = (road_st - f.wheelbase * cur_k) / (c.accel.y + (c.accel.y >= 0.0 ? 0.5 : -0.5));
    if (kus_obs > -0.002 && kus_obs < 0.012) {
      st.kus_est = mix(st.kus_est, clamp(kus_obs, 0.0, 0.008), 0.004);
    }
  }

  // Feedback (Stanley cross-track + heading + analytical lateral-velocity damping)
  f64 k_psi = 1.40 * track_w;
  f64 k_c   = 1.30 * track_w;
  f64 k_e   = 4.8;
  f64 k_d   = 0.046;
  f64 delta_fb = k_psi * e_psi - k_c * atan2(k_e * e_y, v + 5.5) - k_d * edot_y;

  // Goh-Gerdes road-wheel countersteer:
  // Front slip alpha_f = delta_wheel - beta - a*r/vx. To neutralize & catch oversteer, road wheel must turn
  // PAST +beta (normalized by lock_rad -> ~1.55 / lock_rad * beta_ex) plus yaw-rate damping -k_r * dr!
  f64 beta_thr = 0.040;
  f64 beta_ex = (beta_abs > beta_thr) ? ((beta >= 0.0 ? 1.0 : -1.0) * (beta_abs - beta_thr)) : 0.0;
  f64 delta_catch = 0.0;
  bool catching = false;
  bool understeering = false;
  if (v > 6.0) {
    if (!realistic) {
      delta_catch = (+1.55 * beta_ex - 0.16 * dr) / lock_rad;
      catching = (beta_abs > 0.075 || abs(dr) > 0.35);
    } else {
      // Distinguish true oversteer / crosswind yaw gust from front-end understeer:
      // in a corner, dr opposing kappa (with small beta) means front tyres are already saturated!
      understeering = (abs(kappa_now) > 0.002 && dr * kappa_now < -0.05 && beta_abs < 0.065);
      f64 dr_use = understeering ? 0.0 : dr;
      delta_catch = (+1.55 * beta_ex - 0.16 * dr_use) / lock_rad;
      catching = (beta_abs > 0.075 || (!understeering && abs(dr) > 0.35));

      // Feel steady crosswinds & gusts purely from chassis drift and yaw perturbations
      if (c.off_road < 0.5 && v > 16.0) {
        if (beta_abs < 0.055 && !understeering && abs(kappa_now) < 0.012) {
          f64 trim_rate = -0.018 * clamp(e_y, -1.5, 1.5) + 0.030 * clamp(e_psi, -0.15, 0.15);
          st.lat_trim = clamp(st.lat_trim + trim_rate * dt, -0.065, 0.065);
          if (abs(e_y) < 0.12) st.lat_trim *= (1.0 - 0.30 * dt);
        } else {
          st.lat_trim *= (1.0 - 1.2 * dt);
        }
        // Unexpected yaw/lateral buffeting at high speed signals gusty wind -> carry slightly more margin
        f64 yaw_gust = (abs(kappa_now) < 0.008 && beta_abs < 0.05) ? max(0.0, abs(dr) - 0.045) : 0.0;
        f64 lat_gust = (abs(kappa_now) < 0.006 && abs(st.side_target) < 0.3) ? max(0.0, abs(edot_y) - 0.65) * 0.18 : 0.0;
        f64 gust_sig = clamp((yaw_gust * 4.5 + lat_gust) * smooth(25.0, 55.0, v), 0.0, 1.0);
        if (gust_sig > st.gust_feel) st.gust_feel = mix(st.gust_feel, gust_sig, 0.06);
        else st.gust_feel = max(0.0, st.gust_feel - dt * 0.07);
      }
    }
  }

  f64 steer_raw = clamp(delta_ff + delta_fb + delta_catch + (realistic ? st.lat_trim : 0.0), -1.0, 1.0);
  // Exact geometric front-slip cap: alpha_f = delta_wheel - beta - a*r/vx -> keep |alpha_f| <= peak window
  if (!catching && vx > 5.0) {
    f64 base_w = beta + (0.5 * f.wheelbase) * c.omega_own.z / vx;
    f64 max_a = (c.off_road >= 2.5) ? 0.28 : (realistic ? mix(0.24, 0.155, wet_now) : 0.24);
    if (realistic && understeering && c.off_road < 1.5) max_a = min(max_a, mix(0.19, 0.140, wet_now));
    if (realistic && c.off_road < 1.5) max_a = min(max_a, 0.24 - 0.045 * max(cold_lvl, st.tyre_manage) - 0.065 * wear_cliff);
    f64 lo = (base_w - max_a) / lock_rad;
    f64 hi = (base_w + max_a) / lock_rad;
    steer_raw = clamp(steer_raw, max(-1.0, lo), min(1.0, hi));
  }
  f64 max_slew = (catching ? 11.0 : 4.5) * dt;
  f64 steer_cmd = clamp(steer_raw, st.steer_prev - max_slew, st.steer_prev + max_slew);
  st.steer_prev = steer_cmd;
  out.steer = steer_cmd;

  // 6. Longitudinal target speed, GGV feedforward braking & pedal modulation (zero ABS / TC flags)
  f64 pace_skill = (0.82 + 0.18 * skill) * (1.0 + st.style_pace * (1.0 - 0.5 * skill));
  if (realistic) {
    f64 rain_trait = (wet_now > 0.10) ? (0.024 * wet_now * (st.trait_rain - 0.5)) : 0.0;
    pace_skill = (0.800 + 0.200 * skill) * (1.0 + 0.011 * st.trait_pace + rain_trait);
  }
  f64 grip_speed_fac = sqrt(clamp(st.grip_est, 0.14, 1.06));
  // Extra hydroplaning caution in standing water (especially on slicks / low grip)
  if (wet_now > 0.25) {
    grip_speed_fac *= (1.0 - 0.025 * smooth(0.0, 0.3, wet_now) - 0.025 * wet_now - 0.023 * smooth(0.7, 0.9, wet_now));
    if (st.grip_est < 0.55) grip_speed_fac *= clamp(0.84 + 0.28 * st.grip_est, 0.85, 1.0);
  }
  // Account for extra race fuel mass, dirty-air downforce loss (draught), and tighter off-line corner radius
  f64 mass_fac = sqrt(clamp(cp.mass_ref / max(100.0, c.mass), 0.92, 1.01));
  f64 offline_m = max(abs(ey), abs(st.side_target));
  f64 offline_for_wet = realistic ? max(abs(ey - st.water_side), abs(st.side_target - st.water_side)) : offline_m;
  f64 offline_for_rad = (realistic && wet_now > 0.25) ? max(0.0, offline_m - 0.65 * abs(st.water_side)) : offline_m;
  f64 corner_urg = smooth(0.003, 0.015, abs(kappa_now) + abs(kappa_prev));
  f64 offline_fac = 1.0 - clamp((offline_for_rad - 0.9) * 0.036, 0.0, 0.15) * corner_urg;
  f64 draught_fac = 1.0 - (realistic ? 0.072 : 0.055) * clamp(c.draught, 0.0, 1.0) * smooth(25.0, realistic ? 62.0 : 65.0, v) * corner_urg;
  f64 v_scale = grip_speed_fac * pace_skill * mass_fac * offline_fac * draught_fac;
  if (realistic) {
    if (st.aero_feel < 0.98 && v > 30.0) {
      f64 az_nom = G_ACC + cp.k_df * v * v;
      f64 az_felt = G_ACC + cp.k_df * clamp(st.aero_feel, 0.65, 1.0) * v * v;
      v_scale *= sqrt(az_felt / max(1.0, az_nom));
    }
    if (st.gust_feel > 0.02) {
      v_scale *= (1.0 - 0.028 * st.gust_feel * smooth(32.0, 58.0, v) * corner_urg);
    }
    if (cold_lvl > 0.01) v_scale *= (1.0 - 0.055 * cold_lvl);
    if (st.tyre_manage > 0.02) v_scale *= (1.0 - 0.022 * st.tyre_manage * corner_urg);
    if (wear_cliff > 0.01) v_scale *= (1.0 - 0.08 * wear_cliff);
    if (pickup_lvl > 0.01) v_scale *= (1.0 - 0.06 * pickup_lvl);
  }
  if (wet_now > 0) v_scale *= 1 - wet_now * (0.07 * c.draught + 0.045 * min(1.0, offline_for_wet) + 0.06 * crowd * corner_urg);

  f64 tx_t, ty_t, k_t, vp_now, vp_nxt;
  int vp_hint = st.seg;
  if (realistic) {
    vp_now = sample_v_prof(rs, vp_hint, cp);
  } else {
    sample_race_line(rs, st.seg, tx_t, ty_t, k_t, vp_now, cp);
  }
  f64 d_ff = clamp(v * 0.22, 5.0, 18.0);
  if (realistic) {
    vp_nxt = sample_v_prof(rs + d_ff, vp_hint, cp);
  } else {
    sample_race_line(rs + d_ff, st.seg, tx_t, ty_t, k_t, vp_nxt, cp);
  }
  f64 v_now_tgt = vp_now * v_scale;
  f64 v_nxt_tgt = vp_nxt * v_scale;
  // Direct feedforward longitudinal acceleration of the precomputed GGV profile
  f64 a_ff_ggv = (v_nxt_tgt * v_nxt_tgt - v_now_tgt * v_now_tgt) / (2.0 * d_ff);

  // Additional dense lookahead braking check (for lower-skill earlier braking, wet/cold tyres, brake bias/fade, or overspeed)
  f64 brk_skill = 0.72 + 0.28 * skill;
  if (realistic) brk_skill *= (1.0 + 0.030 * (st.trait_courage - 0.5));
  f64 aero_use = realistic ? clamp(st.aero_feel, 0.65, 1.06) : 1.0;
  f64 k_df_live = cp.k_df * (1.0 - 0.28 * clamp(c.draught, 0.0, 1.0)) * aero_use;
  f64 az_now = G_ACC + k_df_live * v * v;
  f64 ls_now = clamp(1.0 - 0.195 * (1.0 - 0.7 * clamp(sim_weather.style, 0.0, 1.0)) * max(0.0, az_now / G_ACC - 1.05), 0.62, 1.0);
  f64 a_brk_eff = max(1.8, cp.mu_brk * ls_now * st.grip_est * st.brk_eff_est * brk_skill * az_now);
  if (realistic && late_brake_duel) a_brk_eff *= (1.0 + mix(0.010, 0.035, st.trait_courage));
  if (realistic && st.brk_manage > 0.05) a_brk_eff *= (1.0 - 0.14 * st.brk_manage);
  if (realistic && wear_cliff > 0.01) a_brk_eff *= (1.0 - 0.12 * wear_cliff);
  if (realistic && st.gust_feel > 0.02) a_brk_eff *= (1.0 - 0.08 * st.gust_feel * smooth(35.0, 62.0, v));
  if (wet_now > 0) a_brk_eff *= 1 - 0.07 * smooth(0.0, 0.3, wet_now) - 0.08 * wet_now - (realistic ? 0.08 * wet_now * crowd : 0.0);
  f64 a_drag = cp.k_d * (1.0 - 0.35 * clamp(c.draught, 0.0, 1.0)) * aero_use * v * v + 0.017 * az_now + G_ACC * g_trk.p[st.seg].slope;
  f64 v_ref = min(v_now_tgt, v_nxt_tgt + max(0.0, -a_ff_ggv) * 0.10);
  f64 a_dec_look = 0.0;

  static const f64 LOOK_D[14] = {10.0, 20.0, 32.0, 48.0, 68.0, 92.0, 120.0, 155.0, 195.0, 240.0, 290.0, 345.0, 410.0, 480.0};
  int look_hint = st.seg;
  f64 look_max = max(45.0, v * v / max(2.5, 1.3 * a_brk_eff) + 35.0);
  f64 dec_base = max(1.5, a_brk_eff + a_drag);
  for (int m = 0; m < 14; m++) {
    f64 d_ahead = LOOK_D[m];
    if (d_ahead > look_max) break;
    f64 vp_m;
    if (realistic) vp_m = sample_v_prof(rs + d_ahead, look_hint, cp);
    else sample_race_line(rs + d_ahead, st.seg, tx_t, ty_t, k_t, vp_m, cp);
    f64 v_tgt = vp_m * v_scale;
    if (v_tgt < v) {
      f64 dec_req = (v * v - v_tgt * v_tgt) / (2.0 * d_ahead);
      if (dec_req > a_dec_look) a_dec_look = dec_req;
      f64 v_allow = sqrt(v_tgt * v_tgt + 2.0 * dec_base * d_ahead);
      if (v_allow < v_ref) v_ref = v_allow;
    }
  }

  // Slow down smoothly if car has wandered off-road (already lift at 2 wheels off so we never blast into gravel walls!)
  if (c.off_road >= 3.5) v_ref = min(v_ref, 9.5);
  else if (c.off_road >= 2.5) v_ref = min(v_ref, max(11.0, 0.48 * v_ref));
  else if (c.off_road >= 1.5) v_ref = min(v_ref, max(15.0, 0.72 * v_ref));
  if (inputs[slot].speed_limit > 0.1) v_ref = min(v_ref, max(0.0, inputs[slot].speed_limit - 0.35));
  v_ref = min(v_ref, v_traffic);

  // Combine GGV feedforward deceleration with crisp velocity feedback
  f64 dv = v_ref - v;
  f64 a_cmd = dv * 3.2;
  if (a_ff_ggv < -0.7 && dv < 1.8) a_cmd = min(a_cmd, a_ff_ggv + dv * 2.4);
  if (a_dec_look > a_brk_eff + a_drag - 0.8) a_cmd = min(a_cmd, -a_dec_look * 1.08);

  f64 u_thr = 0.0, u_brk = 0.0;
  f64 r_w_est = (f.mass > 2500.0) ? 0.54 : 0.335;
  f64 a_brk_hw = max(8.0, (f.brake / r_w_est) / max(100.0, c.mass));
  f64 a_lat_est = abs(kappa_now) * v * v;
  if (a_cmd >= -a_drag - 0.25) {
    if (dv >= -0.35) {
      f64 thr_ff = 0.26 + max(0.0, a_ff_ggv) * 0.14;
      u_thr = clamp(thr_ff + dv * 1.25, 0.0, 1.0);
      if (inputs[slot].speed_limit > 0.1 && dv < 0.2) u_thr = clamp(0.08 + dv * 0.35, 0.0, 0.45);
    } else if (a_lat_est > 5.0 && a_dec_look < 4.5) {
      // Gentle maintenance throttle in fast corners prevents 911 lift-off snap oversteer
      u_thr = 0.12;
    }
  } else {
    // Feedforward brake pedal + closed-loop deceleration boost (compensates cold carbon discs, brake fade, or large truck tyres!)
    f64 a_brk_ped = max(0.0, (-a_cmd) - a_drag);
    f64 u_ff = a_brk_ped / (0.76 * a_brk_hw) + max(0.0, -dv) * 0.10;
    f64 dec_short = max(0.0, (-a_cmd) - (-c.accel.x) - 0.6);
    u_brk = clamp(u_ff + dec_short * 0.075, 0.0, 1.0);
  }

  // Endurance thermal management: lift-and-coast before heavy braking zones when brakes or tyres are hot,
  // and ease throttle on straights when engine coolant/oil is overheating behind traffic
  if (realistic && u_brk < 0.05 && v > 32.0 && c.off_road < 0.5) {
    f64 coast_need = max(st.brk_manage, 0.65 * st.tyre_manage);
    if (coast_need > 0.05 && st.overtake_side == 0) {
      f64 trig = mix(0.84, 0.42, coast_need) * (a_brk_eff + a_drag);
      if (a_dec_look > trig) {
        u_thr *= max(0.0, 1.0 - 1.7 * coast_need);
      }
    }
    if (eng_hot > 0.10 && (c.draught > 0.06 || eng_hot > 0.25)) {
      u_thr = min(u_thr, 1.0 - 0.48 * eng_hot);
    }
    if (yield_faster_class && u_thr > 0.5) {
      // Polite slight throttle ease on a straight once a faster class pulls alongside
      u_thr *= 0.93;
    }
  }

  // Human mistake trigger (realistic mode only; zero solo coin-toss noise at skill 1 on fresh tyres,
  // small mistakes stay visibly on-road / over the kerb rather than sending cars 3 wheels off into grass)
  f64 err_rate = 0.0;
  if (realistic) {
    f64 skill_inv = 1.0 - skill;
    f64 steady_m = 1.35 - 0.75 * st.trait_steady;
    f64 rain_surp = clamp(max(0.0, st.grip_est - st.grip_raw) * 4.5 + 0.35 * wet_now * (1.0 - st.trait_rain), 0.0, 1.0);
    f64 stress_push = max(0.0, st.pressure - 0.20) * 1.2 + max(0.0, tyre_stress - 0.45) * 0.9
                    + ((st.pressure > 0.15 || skill < 0.98) ? max(0.0, rain_surp - 0.35) * 0.9 : 0.0);
    f64 base_err = (0.14 * skill_inv + 1.20 * skill_inv * skill_inv + 0.014 * stress_push) * steady_m;
    err_rate = base_err * (1.0 + 1.1 * st.pressure + 0.85 * tyre_stress + 0.80 * rain_surp);

    if (st.mistake_kind == 0 && st.mistake_cd <= 0.0 && ((st.tick + slot) & 7) == 0
        && c.off_road < 0.5 && st.launch_timer > 7.0 && v > 16.0 && inputs[slot].speed_limit < 0.1
        && wet_now < 0.65 && abs(inputs[slot].side) < 1e-4) {
      f64 r_roll = rand_u01(st.rng);
      // 1. Brake slightly late (2..5 m deep into a medium/fast braking zone, caught cleanly on-road!)
      if (ahead_in_lane > 55.0 && st.brk_prev < 0.12 && v > 28.0 && abs(kappa_prev) < 0.022
          && a_dec_look > 0.68 * (a_brk_eff + a_drag)) {
        if (r_roll < err_rate * 0.38) {
          st.mistake_kind = 1;
          st.mistake_dur = st.mistake_timer = mix(0.10, 0.05, skill);
          st.mistake_mag = 1.0;
          st.mistake_cd = mix(5.5, 16.0, skill);
        }
      }
      // 2. Lock a wheel briefly under heavy braking (visible puff of smoke, then catch/unlock on-road)
      else if (ahead_in_lane > 38.0 && u_brk > 0.30 && v > 20.0 && abs(c.accel.y) < 5.0
               && min(clrL - ey - half_w, clrR + ey - half_w) > 1.2) {
        if (r_roll < err_rate * 0.38) {
          st.mistake_kind = 2;
          st.mistake_dur = st.mistake_timer = mix(0.30, 0.16, skill);
          st.mistake_mag = mix(0.32, 0.18, skill);
          st.mistake_cd = mix(5.0, 15.0, skill);
        }
      }
      // 3. Run wide onto the outer kerb (stays on asphalt/kerb, never puts 3 wheels onto grass!)
      else if (!overlap_any && abs(kappa_now) > 0.006 && v > 18.0 && u_brk < 0.25) {
        f64 out_sgn = (kappa_now >= 0.0) ? -1.0 : +1.0;
        f64 out_room = (out_sgn > 0.0) ? max(0.0, passLimL - 0.55 - desired_side) : max(0.0, passLimR - 0.55 + desired_side);
        if (out_room > 0.75 && r_roll < err_rate * 0.24) {
          st.mistake_kind = 3;
          st.mistake_dur = st.mistake_timer = mix(1.15, 0.68, skill);
          st.mistake_mag = out_sgn * min(out_room - 0.20, mix(0.95, 0.50, skill));
          st.mistake_cd = mix(5.5, 16.0, skill);
        }
      }
    }

    // Apply active braking/lockup mistakes (with immediate abort if traffic closes in or road edge nears!)
    if (st.mistake_kind == 1) {
      if (ahead_in_lane < 42.0 || c.off_road >= 0.5) {
        st.mistake_kind = 0; st.mistake_timer = 0.0;
      } else {
        u_thr = 0.0;
        u_brk *= 0.45;
      }
    } else if (st.mistake_kind == 2) {
      if (ahead_in_lane < 30.0 || c.off_road >= 0.5 || min(clrL - ey - half_w, clrR + ey - half_w) < 0.90) {
        st.mistake_kind = 0; st.mistake_timer = 0.0;
      } else {
        u_brk = min(1.0, u_brk + st.mistake_mag);
      }
    }
  }

  // Driver threshold braking modulation (NO ABS flag): protect loaded wheels at -0.11 and
  // in realistic mode also release promptly when an unloaded inside wheel locks past -0.22
  // so wheels unlock within 0.15-0.25 s instead of flat-spotting for a full second!
  bool unlock_fast = false;
  if (u_brk > 0.03 && v > 3.0) {
    f64 fz_tot = c.wheel[0].load + c.wheel[1].load + c.wheel[2].load + c.wheel[3].load;
    f64 fz_min = 0.14 * fz_tot;
    f64 fz_inside = 0.035 * fz_tot;
    f64 min_slip = 0.0, min_slip_in = 0.0;
    for (int w = 0; w < WHEELS; w++) {
      if (c.wheel[w].touching > 0.5) {
        if (c.wheel[w].load >= fz_min) min_slip = min(min_slip, c.wheel[w].slip_ratio);
        if (realistic && c.wheel[w].load >= fz_inside) min_slip_in = min(min_slip_in, c.wheel[w].slip_ratio);
      }
    }
    // During an active lockup mistake (first 70% of its brief window), human hasn't caught the lockup yet
    bool lock_blind = (realistic && st.mistake_kind == 2 && st.mistake_timer > 0.30 * st.mistake_dur);
    // On dry roads unlock inside wheels cleanly up to 10.5 m/s^2 (eliminates flat-spotting); on wet/storm roads
    // keep trail-braking corner threshold low (3.2 m/s^2) so unloaded inside wheels never dump corner braking!
    bool mod_brk = (wet_now < 0.25) ? (abs(c.accel.y) < 10.5) : (abs(c.accel.y) < 3.2);
    f64 slip_eff = min_slip;
    f64 in_off = (wet_now < 0.25) ? 0.045 : 0.08;
    if (realistic && mod_brk && min_slip_in < -(0.11 + in_off)) {
      slip_eff = min(slip_eff, min_slip_in + in_off);
    }
    if (slip_eff < -0.11 && !lock_blind) {
      // On a wet road even a fifth of the pedal keeps a wheel locked that has stopped: let go
      const f64 wet_foot = smooth(0.0, 0.3, wet_now);
      f64 cap_ease = 0.80 + 0.19 * wet_foot;
      if (realistic && slip_eff < -0.18) {
        f64 hi_cap = (abs(c.accel.y) < 4.5 || min_slip < -0.18) ? 0.98 : 0.92;
        cap_ease = max(cap_ease, mix(0.84, hi_cap, clamp((-0.18 - slip_eff) / 0.16, 0.0, 1.0)));
        unlock_fast = true;
      }
      f64 gain_s = realistic ? (5.8 + 2.2 * wet_foot) : (4.5 + 2.5 * wet_foot);
      f64 ease = clamp((-0.11 - slip_eff) * gain_s, 0.0, cap_ease);
      u_brk *= (1.0 - ease);
      // Online braking-efficiency learning: if straight-line threshold braking locks early (e.g. rear-biased front-engine
      // car like Viper, tailwind aero loss, or fading/cold brakes), adapt st.brk_eff_est down so subsequent braking zones brake earlier!
      if (min_slip < -0.11 && v > 18.0 && abs(c.accel.y) < 3.5 && c.off_road < 0.5) {
        f64 actual_a_brk = max(2.0, (-c.accel.x) - a_drag);
        f64 expected_a_brk = max(4.0, cp.mu_brk * ls_now * st.grip_est * az_now);
        f64 ratio = clamp(actual_a_brk / expected_a_brk, 0.55, 1.02);
        if (ratio < st.brk_eff_est) st.brk_eff_est = mix(st.brk_eff_est, ratio, 0.08);
      }
      // Feel high-speed braking shortfall (tailwind / gust) even when turning in
      if (realistic && min_slip < -0.28 && v > 42.0 && c.off_road < 0.5) {
        st.gust_feel = clamp(st.gust_feel + 0.12 * dt * 10.0, 0.0, 1.0);
      }
    } else if (realistic && !mod_brk && min_slip_in < (wet_now < 0.25 ? -0.19 : -0.22) && !lock_blind) {
      // High-g trail-braking feather when inside unloaded wheel locks deeply, preserving outer-wheel stopping power
      f64 thr_in = (wet_now < 0.25) ? -0.19 : -0.22;
      f64 ease_in = clamp((thr_in - min_slip_in) * (wet_now < 0.25 ? 3.2 : 1.8), 0.0, (wet_now < 0.25 ? 0.80 : 0.30));
      if (wet_now < 0.25 && min_slip_in < -0.23) unlock_fast = true;
      u_brk *= (1.0 - ease_in);
    } else if (u_brk > 0.55 && v > 18.0 && abs(c.accel.y) < 3.5 && c.off_road < 0.5) {
      // Only relax brk_eff_est upward if hard threshold braking actually achieves higher decel without locking
      f64 actual_a_brk = max(0.0, (-c.accel.x) - a_drag);
      f64 expected_a_brk = max(4.0, cp.mu_brk * ls_now * st.grip_est * az_now);
      if (actual_a_brk > expected_a_brk * st.brk_eff_est * 0.96) {
        st.brk_eff_est = mix(st.brk_eff_est, 1.0, 0.004);
      } else if (realistic && u_brk > (wet_now > 0.15 ? 0.55 : 0.86) && actual_a_brk < expected_a_brk * 0.86) {
        // Genuine brake fade (full pedal on dry, or wet shortfall) / high-speed tailwind reduces decel without locking
        f64 ratio = clamp(actual_a_brk / expected_a_brk, 0.62, 1.0);
        st.brk_eff_est = mix(st.brk_eff_est, ratio, 0.045);
        if (v > 42.0) st.gust_feel = clamp(st.gust_feel + 0.04, 0.0, 1.0);
      }
    }
    // Bleed brake quickly if tail steps out so rear tyres immediately recover lateral grip
    if (beta_abs > 0.055) {
      u_brk *= max(0.0, 1.0 - (beta_abs - 0.055) * 12.0);
    }
    // In realistic mode, also ease brake gently if front tyres are ploughing hard in corner entry understeer
    if (realistic && understeering && abs(c.accel.y) > 4.0) {
      u_brk *= 0.82;
    }
  }

  // Driver throttle traction, friction-circle & slide modulation (NO TC flag: smooth right foot)
  if (u_thr > 0.12 && v > 2.0) {
    // Respect friction ellipse when near peak lateral load (prevents apex/exit understeer & snap oversteer)
    f64 ay_cap = max(5.0, cp.mu_lat * st.grip_est * (G_ACC + cp.k_df * v * v));
    f64 lat_use = abs(c.accel.y) / ay_cap;
    if (lat_use > 0.87 && abs(steer_cmd) > 0.10) {
      f64 cap_thr = mix(1.0, 0.38, clamp((lat_use - 0.87) / 0.18, 0.0, 1.0));
      u_thr = min(u_thr, cap_thr);
    }
    f64 max_slip = 0.0;
    for (int w = 0; w < WHEELS; w++) {
      if (c.wheel[w].touching > 0.5) max_slip = max(max_slip, c.wheel[w].slip_ratio);
    }
    // During straight standing launch, allow peak Pacejka longitudinal slip (~0.15); everywhere else keep strict 0.095
    bool straight_launch = (st.launch_timer < 8.0 && abs(kappa_now) < 0.004 && abs(steer_cmd) < 0.25 && abs(c.accel.y) < 3.0 && c.off_road < 0.5);
    f64 slip_thr = straight_launch ? mix(0.125, 0.160, skill) : 0.095 - 0.023 * wet_now;
    if (realistic && !straight_launch) slip_thr -= 0.016 * max(cold_lvl, st.tyre_manage);
    if (max_slip > slip_thr) {
      f64 slip_gain = straight_launch ? 4.2 : 5.5;
      f64 slip_cap = straight_launch ? 0.72 : 0.94;
      f64 ease = clamp((max_slip - slip_thr) * slip_gain, 0.0, slip_cap);
      u_thr *= (1.0 - ease);
    }
    if (beta_abs > 0.075) {
      f64 trim = clamp((beta_abs - 0.075) * 5.0, 0.0, 0.80);
      u_thr = max(min(u_thr, 0.14), u_thr * (1.0 - trim));
    }
    // Lift gently on front washout/understeer so weight transfers back onto front tyres (huge help in rain!)
    if (realistic && c.off_road < 1.5 && abs(kappa_now) > 0.004) {
      f64 sa_f_now = max(abs(c.wheel[0].slip_angle), abs(c.wheel[1].slip_angle));
      f64 sa_lim = mix(0.185, 0.125, wet_now);
      if (sa_f_now > sa_lim && beta_abs < 0.065) {
        u_thr *= max(0.0, 1.0 - (sa_f_now - sa_lim) * 8.0);
      }
    }
  }

  // Time-to-edge outside safeguard: only active when moving TOWARD the road edge (never brakes on straights!)
  f64 edgeL = clrL + kerbL - ey - half_w;
  f64 edgeR = clrR + kerbR + ey - half_w;
  f64 t_edgeL = (edot_y > 0.20) ? (edgeL / edot_y) : 99.0;
  f64 t_edgeR = (edot_y < -0.20) ? (edgeR / (-edot_y)) : 99.0;
  bool driftL = (t_edgeL < 0.52 || (edgeL < 0.50 && edot_y > 0.12));
  bool driftR = (t_edgeR < 0.52 || (edgeR < 0.50 && edot_y < -0.12));
  if ((driftL || driftR) && v > 12.0 && c.off_road < 1.5) {
    f64 em = driftL ? edgeL : edgeR;
    f64 te = driftL ? t_edgeL : t_edgeR;
    f64 urg = max(clamp((0.55 - em) / 0.55, 0.0, 1.0), clamp((0.52 - te) / 0.42, 0.0, 1.0));
    u_thr *= (1.0 - 0.90 * urg);
    if (em < 0.22 || te < 0.22) u_brk = max(u_brk, 0.26 * urg);
  }

  // Lower skill rolls onto throttle/brake slightly softer (crisp initial launch application on green)
  f64 ped_slew = mix(4.5, 16.0, skill) * dt;
  f64 thr_slew = (st.launch_timer < 2.0 && u_brk < 0.05) ? (mix(10.0, 30.0, skill) * dt) : ped_slew;
  f64 brk_rel = (realistic && unlock_fast) ? (48.0 * dt) : (20.0 * dt);
  u_thr = clamp(u_thr, st.thr_prev - 20.0 * dt, st.thr_prev + thr_slew);
  u_brk = clamp(u_brk, st.brk_prev - brk_rel, st.brk_prev + ped_slew);
  st.thr_prev = u_thr;
  st.brk_prev = u_brk;

  // 7. Manual gear selection & smooth manual clutch (launch + shift lift / heel-and-toe blip)
  int cur_g = (int)(c.gear >= 0 ? floor(c.gear + 0.5) : ceil(c.gear - 0.5));
  int max_g = max(1, min(7, f.gears));
  if (st.tick == 1 && cur_g >= 1) st.gear_cmd = cur_g;
  int want_g = cur_g;

  if (cur_g <= 0) {
    want_g = 1;
  } else if (st.shift_cd <= 0.0 && abs(c.shifting) < 0.1) {
    f64 v_up = (cur_g < max_g && f.up_speed[cur_g] > 2.0) ? f.up_speed[cur_g] : 1e9;
    f64 up_scale = (realistic && eng_hot > 0.25) ? (1.0 - 0.07 * eng_hot) : 1.0;
    // Require actual road speed (never upshift on pure wheelspin in gravel/launch!)
    if (cur_g < max_g && u_thr > 0.25 && v >= v_up * 0.80 && (v >= v_up * 0.992 * up_scale || c.rpm >= 0.96 * up_scale * c.rpm_max)) {
      want_g = cur_g + 1;
    } else if (cur_g > 1) {
      f64 v_dn_ref = (f.up_speed[cur_g - 1] > 2.0) ? f.up_speed[cur_g - 1] : 1e9;
      f64 ratio_est = (cur_g < max_g && f.up_speed[cur_g] > v_dn_ref) ? (f.up_speed[cur_g] / max(1.0, v_dn_ref)) : 1.32;
      f64 pred_rpm = c.rpm * ratio_est;
      bool want_dn = (v < v_dn_ref * 0.84) || (u_brk > 0.20 && v < v_dn_ref * 0.88);
      // Avoid unsettling downshifts while already sliding at high lateral acceleration
      if (want_dn && pred_rpm < 0.85 * c.rpm_max && beta_abs < 0.09) {
        want_g = cur_g - 1;
      }
    }
  }

  if (want_g != cur_g && st.shift_cd <= 0.0) {
    // Mistake type 4: occasional missed shift / gate hesitation (very rare at skill 1 solo, visible at lower skill)
    f64 shift_err = err_rate * (0.015 + 0.55 * (1.0 - skill));
    if (realistic && st.mistake_kind == 0 && st.mistake_cd <= 2.5 && st.launch_timer > 8.0
        && cur_g >= 1 && v > 22.0 && u_brk < 0.35 && behind_close > 12.0 && wet_now < 0.65
        && rand_u01(st.rng) < shift_err) {
      st.mistake_kind = 4;
      st.mistake_dur = st.mistake_timer = mix(0.32, 0.18, skill);
      st.mistake_mag = (f64)want_g;
      st.mistake_cd = mix(7.0, 18.0, skill);
    } else if (!realistic || st.mistake_kind != 4) {
      st.gear_cmd = want_g;
      st.shift_cd = 0.24;
    }
  } else if (st.shift_cd <= 0.0 && abs(c.shifting) < 0.1) {
    st.gear_cmd = max(1, cur_g);
  }
  out.gear = (f64)st.gear_cmd;

  // Manual clutch control: high-rev slip-controlled standing launch + smooth re-engagement after shifts
  f64 u_clutch = 0.0;
  if (c.shifting > 0.5) {
    u_clutch = 1.0;
    // Keep throttle open when engaging 1st from neutral at standstill so engine/turbo spools on the clutch!
    if (cur_g >= 1 && v > 2.0) u_thr = 0.0;
    else u_thr = max(u_thr, mix(0.75, 1.0, skill));
  } else if (c.shifting < -0.5) {
    u_clutch = 1.0;
    u_thr = max(u_thr, 0.70); // heel-and-toe rev-match blip
  } else if (cur_g == 1) {
    f64 rpm_n = c.rpm / max(1000.0, c.rpm_max);
    // Estimate wheel-speed-equivalent normalized RPM in 1st gear so clutch never locks early and bogs!
    f64 v_1st_max = (f.up_speed[1] > 3.0) ? f.up_speed[1] : 46.0;
    f64 wheel_rpm_n = clamp((v / v_1st_max) * 0.95, 0.0, 1.0);
    // Slip clutch in each engine's peak torque/boost band on asphalt (tiny 2-stroke kart peaks higher at 76-88% redline);
    // in gravel/off-road use lower bite RPM so tyres pull out smoothly instead of digging in.
    bool tiny_2stroke = (c.rpm_max > 9500.0 && f.power < 60000.0);
    f64 rpm_lo = (c.off_road >= 1.5) ? 0.35 : (tiny_2stroke ? mix(0.58, 0.76, skill) : mix(0.36, 0.65, skill));
    f64 rpm_hi = (c.off_road >= 1.5) ? 0.52 : (tiny_2stroke ? mix(0.72, 0.88, skill) : mix(0.52, 0.79, skill));
    if (u_brk > 0.25 && u_thr < 0.05 && v < 10.0) {
      u_clutch = 1.0;
    } else if (wheel_rpm_n < rpm_hi * 0.95 && u_thr > 0.05) {
      // Slip clutch in power/boost band until wheels catch up, regulating driven wheel slip near peak Pacejka grip
      f64 bite = smooth(rpm_lo, rpm_hi, rpm_n) * smooth(0.05, 0.22, u_thr);
      f64 max_drv_s = 0.0;
      for (int w = 0; w < WHEELS; w++) if (c.wheel[w].touching > 0.5) max_drv_s = max(max_drv_s, c.wheel[w].slip_ratio);
      f64 slip_tgt = mix(0.10, 0.155, skill);
      if (max_drv_s > slip_tgt && wheel_rpm_n < rpm_lo) {
        bite *= clamp(1.0 - (max_drv_s - slip_tgt) * 2.8, 0.35, 1.0);
      }
      f64 catchup = smooth(rpm_lo * 0.88, rpm_hi * 0.95, wheel_rpm_n);
      u_clutch = 1.0 - clamp(max(bite, catchup), 0.0, 1.0);
      if (realistic && c.clutch_heat > 0.55) {
        // Protect overheating clutch: engage fully sooner and ease throttle slightly instead of slipping
        u_clutch *= clamp(1.0 - (c.clutch_heat - 0.55) * 3.0, 0.0, 1.0);
        if (c.clutch_heat > 0.72) u_thr *= 0.75;
      }
    } else {
      u_clutch = max(0.0, st.clutch_prev - 12.0 * dt);
    }
  } else {
    // Smooth clutch release over ~0.08 s after shift completes
    u_clutch = max(0.0, st.clutch_prev - 12.0 * dt);
  }
  st.clutch_prev = u_clutch;
  if (realistic && st.mistake_kind == 4) {
    // Missed gear gate: brief lift & clutch dip before slotting cleanly once mistake_timer expires
    u_thr *= 0.18;
    u_clutch = max(u_clutch, 0.85);
    st.clutch_prev = u_clutch;
  }

  out.throttle = clamp(u_thr, 0.0, 1.0);
  out.brake    = clamp(u_brk, 0.0, 1.0);
  out.clutch   = clamp(u_clutch, 0.0, 1.0);
}
