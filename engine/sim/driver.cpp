// Real-time 120 Hz race driver for up to 23 opponents (mode 3).
// Builds a minimum-curvature racing line at track load and a 3D GGV speed profile per car,
// then drives using only pedals, steering, manual clutch and gears (all aids off).
#include "sim.h"
#include "driver.h"

namespace {

static constexpr int MAX_K = 1024;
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
  f64 v[MAX_K];    // dry nominal GGV target speed at each station [m/s]
};

static DriverTrack   g_trk;
static DriverCarProf g_car[CARS];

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
  const f64 m = max(80.0, f.mass + 25.0);
  cp.mass_ref = m;

  // Normalize aero to standard rho = 1.2 (online step scales if weather.density differs)
  f64 rho_now = max(0.2, sim_weather.density);
  f64 df_12 = f.downforce * (1.2 / rho_now);
  f64 cd_12 = f.drag * (1.2 / rho_now);
  cp.k_df = df_12 / m;
  cp.k_d  = cd_12 / m;

  // Effective steady-state grip factors accounting for lateral load transfer, load sensitivity & non-ABS braking
  f64 mu0 = clamp(f.grip, 0.5, 2.6);
  cp.mu_lat = 0.88 * mu0;
  cp.mu_brk = 0.80 * mu0;
  cp.mu_acc = 0.78 * mu0;

  // Estimate aero+drivetrain top speed on flat straight
  f64 p_wheel = max(5000.0, f.power * 0.89);
  f64 v_top = 40.0;
  for (int it = 0; it < 20; it++) {
    f64 az = G_ACC + cp.k_df * v_top * v_top;
    f64 f_res = m * (cp.k_d * v_top * v_top + 0.017 * az);
    f64 f_drv = p_wheel / max(v_top, 5.0);
    f64 dfdv = -p_wheel / max(v_top * v_top, 25.0) - m * (2.0 * cp.k_d + 0.034 * cp.k_df) * v_top;
    f64 dv = clamp((f_res - f_drv) / min(-1.0, dfdv), -25.0, 25.0);
    v_top = clamp(v_top + dv, 15.0, 125.0);
  }
  if (f.gears >= 2 && f.gears <= 7 && f.up_speed[f.gears - 1] > 10.0) {
    v_top = min(v_top, f.up_speed[f.gears - 1] * 1.32);
  }
  cp.v_max = v_top;

  const f64 a_brk_hw = (f.brake / 0.335) / m;

  // 1. Steady-state lateral speed limit at each node (using unsmoothed peak curvature + exact 3D slope & banking!)
  for (int j = 0; j < n; j++) {
    const TrackNode &p = g_trk.p[j];
    f64 kp = p.kappa_peak;
    f64 ak = abs(kp);
    if (ak < 1e-5) {
      cp.v[j] = v_top;
      continue;
    }
    f64 cos_eff = 1.0 / sqrt(1.0 + p.slope * p.slope + p.bank * p.bank);
    // Chicane roll/yaw reversal transition penalty: rapid sign-change in kappa reduces transient peak grip
    int jm = (j + n - 1) % n, jp = (j + 1) % n;
    f64 dk = abs(g_trk.p[jp].kappa_peak - g_trk.p[jm].kappa_peak) / max(1.0, p.rds + g_trk.p[jm].rds);
    f64 mu_eff = cp.mu_lat / (1.0 + 45.0 * dk);
    // ground.cpp sign: +bank = left edge higher -> gravity pulls right (-y) -> helps right turn (kappa < 0)
    f64 s_k = (kp >= 0.0) ? 1.0 : -1.0;
    f64 denom = ak - mu_eff * cp.k_df;
    f64 num = mu_eff * G_ACC * cos_eff - s_k * G_ACC * p.bank;
    if (denom <= 1e-5) {
      cp.v[j] = v_top;
    } else if (num <= 1.0) {
      cp.v[j] = 5.0;
    } else {
      cp.v[j] = clamp(sqrt(num / denom), 5.0, v_top);
    }
  }

  // 2. Forward acceleration pass (2 periodic sweeps around loop)
  for (int sweep = 0; sweep < 2; sweep++) {
    for (int j = 0; j < n; j++) {
      int jn = (j + 1) % n;
      const TrackNode &p = g_trk.p[j];
      f64 v = cp.v[j];
      f64 cos_eff = 1.0 / sqrt(1.0 + p.slope * p.slope + p.bank * p.bank);
      f64 az = G_ACC * cos_eff + cp.k_df * v * v;
      f64 ay_tyre = p.kappa_peak * v * v + G_ACC * p.bank;
      f64 lat_frac = abs(ay_tyre) / max(1.0, cp.mu_lat * az);
      f64 gamma = sqrt(max(0.0, 1.0 - min(0.99, lat_frac * lat_frac)));
      f64 a_eng = p_wheel / (m * max(v, 8.0));
      f64 a_tr = 0.62 * cp.mu_acc * az * gamma; // driven axle traction share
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
      f64 cos_eff = 1.0 / sqrt(1.0 + p.slope * p.slope + p.bank * p.bank);
      f64 az = G_ACC * cos_eff + cp.k_df * v * v;
      f64 ay_tyre = p.kappa_peak * v * v + G_ACC * p.bank;
      f64 lat_frac = abs(ay_tyre) / max(1.0, cp.mu_lat * az);
      // Taper braking cleanly as lateral load builds so heavy braking finishes before turn-in
      f64 gamma = sqrt(max(0.0, 1.0 - min(0.99, 1.25 * lat_frac * lat_frac)));
      f64 a_brk = min(a_brk_hw, cp.mu_brk * az * gamma);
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

// Deterministic hash in [-1, 1] from slot integer
static inline f64 slot_hash(int slot, int salt) {
  unsigned int x = (unsigned int)(slot * 2654435761u ^ (salt * 2246822519u));
  x ^= x >> 13; x *= 1274126177u; x ^= x >> 16;
  return ((f64)(x & 0xFFFFu) / 32767.5) - 1.0;
}

} // namespace

void sim_driver_track() {
  g_trk.n = 0;
  f64 L = sim_line_length();
  if (L < 50.0) {
    for (int i = 0; i < CARS; i++) g_car[i].valid = 0;
    return;
  }

  int K = (int)clamp(floor(L / 7.5 + 0.5), 384.0, (f64)MAX_K);
  g_trk.n = K;
  g_trk.length_corridor = L;

  f64 d[MAX_K], d_min[MAX_K], d_max[MAX_K];
  int area_hint = -1;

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
    p.wL = max(1.5, ln.left);
    p.wR = max(1.5, ln.right);

    // Probe surface just outside asphalt edge and distance to wall
    f64 wl_wall = sim_wall({p.cx, p.cy, p.cz + 0.5},  p.nx,  p.ny, 25.0, nullptr);
    f64 wr_wall = sim_wall({p.cx, p.cy, p.cz + 0.5}, -p.nx, -p.ny, 25.0, nullptr);

    auto probe_kerb = [&](f64 dir, f64 w_asph, f64 w_wall) {
      if (w_wall < w_asph + 1.8) return 0.0;
      SimGround g;
      int ah = area_hint;
      if (sim_ground(p.cx + dir * p.nx * (w_asph + 0.45), p.cy + dir * p.ny * (w_asph + 0.45), p.cz + 0.8, ah, false, g) && g.found) {
        area_hint = ah;
        if ((int)g.surface == KERB) return min(0.55, max(0.0, w_wall - w_asph - 1.3));
      }
      return 0.0;
    };
    p.kerbL = probe_kerb(+1.0, p.wL, wl_wall);
    p.kerbR = probe_kerb(-1.0, p.wR, wr_wall);

    // Safe bounds for min-curvature optimisation: keep all wheels strictly on asphalt/inner kerb with tracking margin.
    // On kerb edges keep 1.25 m margin from asphalt edge; on grass/gravel edges keep 1.45 m margin.
    f64 mL = (p.kerbL > 0.1) ? 1.25 : 1.45;
    f64 mR = (p.kerbR > 0.1) ? 1.25 : 1.45;
    f64 maxL = min(min(p.wL - mL, wl_wall - 1.65), 8.5);
    f64 maxR = min(min(p.wR - mR, wr_wall - 1.65), 8.5);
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

  // Smooth d_min/d_max slightly so sudden apron openings don't create kinks
  for (int pass = 0; pass < 2; pass++) {
    f64 nmin[MAX_K], nmax[MAX_K];
    for (int j = 0; j < K; j++) {
      int jm = (j + K - 1) % K, jp = (j + 1) % K;
      // Only tighten outward jumps (never widen past true road/wall edge!)
      nmax[j] = min(d_max[j], 0.25 * d_max[jm] + 0.50 * d_max[j] + 0.25 * d_max[jp]);
      nmin[j] = max(d_min[j], 0.25 * d_min[jm] + 0.50 * d_min[j] + 0.25 * d_min[jp]);
      if (nmin[j] > nmax[j]) nmin[j] = nmax[j] = 0.5 * (nmin[j] + nmax[j]);
    }
    for (int j = 0; j < K; j++) { d_min[j] = nmin[j]; d_max[j] = nmax[j]; d[j] = clamp(d[j], d_min[j], d_max[j]); }
  }

  // Iterative coordinate descent minimizing integrated squared Menger curvature sum(kappa^2 * ds)
  const f64 eps = 0.04;
  for (int sweep = 0; sweep < 200; sweep++) {
    for (int j = 0; j < K; j++) {
      f64 d0 = d[j];
      f64 e0 = local_energy(g_trk, d, j);
      d[j] = d0 + eps;
      f64 ep = local_energy(g_trk, d, j);
      d[j] = d0 - eps;
      f64 em = local_energy(g_trk, d, j);
      d[j] = d0;
      f64 g1 = (ep - em) / (2.0 * eps);
      f64 g2 = (ep - 2.0 * e0 + em) / (eps * eps);
      f64 step = (g2 > 1e-10) ? (-g1 / g2) : (-0.25 * g1);
      step = clamp(step, -0.45, 0.45);
      f64 cand = clamp(d0 + step, d_min[j], d_max[j]);
      d[j] = cand;
      if (local_energy(g_trk, d, j) > e0) d[j] = d0;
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

  // Rebuild GGV for any cars already loaded before sim_track()
  for (int i = 0; i < CARS; i++) build_car_ggv(i);
}

void sim_driver_car(int slot) {
  build_car_ggv(slot);
}

void sim_driver_new(int slot, SimDriverState &st) {
  __builtin_memset(&st, 0, sizeof(st));
  st.seg = -1;
  st.gear_cmd = 1;
  st.grip_est = 1.0;
  st.kus_est = 0.0018;
  st.wander_phase = 3.14159 * slot_hash(slot, 1);
  st.style_side = 0.30 * slot_hash(slot, 2);
  st.style_pace = 0.012 * slot_hash(slot, 3);
  st.init = 1;
}

void sim_driver(int slot, const SimCarState *cars, const SimInput *inputs, SimDriverState &st, SimInput &out) {
  if (slot < 0 || slot >= CARS || !cars || !inputs) return;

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
  st.tick++;
  st.launch_timer += dt;
  if (st.shift_cd > 0.0) st.shift_cd = max(0.0, st.shift_cd - dt);
  if (st.overtake_timer > 0.0) st.overtake_timer = max(0.0, st.overtake_timer - dt);
  if (st.look_clear_timer > 0.0) st.look_clear_timer = max(0.0, st.look_clear_timer - dt);

  const f64 skill = clamp(inputs[slot].skill, 0.0, 1.0);
  const f64 v = c.speed;
  const f64 vx = c.speed_own.x;
  const f64 vy = c.speed_own.y;
  const M3 m_car = axes(c.q);
  const f64 car_heading = atan2(m_car.x.y, m_car.x.x);

  // 1. Project onto optimised racing line
  f64 rs, ey, tx_now, ty_now, kappa_now, clrL, clrR, kerbL, kerbR, d_opt;
  project_on_race_line(c.pos.x, c.pos.y, c.pos.z, st.seg, rs, ey, tx_now, ty_now, kappa_now, clrL, clrR, kerbL, kerbR, d_opt);
  const f64 psi_p_now = atan2(ty_now, tx_now);
  const f64 head_diff = wrap_pi(psi_p_now - car_heading);

  // 2. Live grip estimate (tyre temperature, wear, wetness, off-road dirt)
  f64 g_sum = 0.0, w_sum = 0.0;
  for (int w = 0; w < WHEELS; w++) {
    if (c.wheel[w].touching > 0.5 && c.wheel[w].load > 50.0) {
      f64 lw = c.wheel[w].load;
      g_sum += c.wheel[w].grip * lw;
      w_sum += lw;
    }
  }
  f64 grip_inst = (w_sum > 100.0) ? (g_sum / w_sum) / max(0.3, f.grip) : (1.0 - 0.35 * clamp(sim_weather.wet, 0.0, 1.0));
  // If wet track, ensure grip_inst respects wet drop immediately on lap 1
  grip_inst = min(grip_inst, 1.05 - 0.30 * clamp(sim_weather.wet, 0.0, 1.0));
  grip_inst = clamp(grip_inst, 0.32, 1.08);
  st.grip_est = mix(st.grip_est, grip_inst, 0.04);

  // 3. Stuck / spun detection & self-recovery (reverse gear + look before rejoining)
  bool pit_stop_hold = (inputs[slot].speed_limit > 0.0 && inputs[slot].speed_limit < 0.5);
  if (st.recovery_phase == 0) {
    bool facing_wrong = (cos(head_diff) < -0.35 && v < 6.0 && st.launch_timer > 3.0);
    if (!pit_stop_hold && st.launch_timer > 3.0 && v < 1.3) st.stuck_timer += dt;
    else st.stuck_timer = max(0.0, st.stuck_timer - 2.0 * dt);

    if (st.stuck_timer > 1.8 || facing_wrong) {
      st.recovery_phase = 1;
      st.recovery_timer = 1.4;
      st.stuck_timer = 0.0;
    }
  }

  if (st.recovery_phase > 0) {
    // Check if an oncoming car is close behind before reversing/crossing track
    bool traffic_close = false;
    for (int j = 0; j < CARS; j++) {
      if (j == slot || inputs[j].mode == 0 || cars[j].mass < 10.0) continue;
      f64 ds = wrap_s(cars[j].line_s - c.line_s, g_trk.length_corridor);
      if (ds < 0.0 && ds > -35.0 && cars[j].speed > 12.0) {
        f64 dist2 = sq(cars[j].pos.x - c.pos.x) + sq(cars[j].pos.y - c.pos.y);
        if (dist2 < 900.0) { traffic_close = true; break; }
      }
    }
    st.recovery_timer -= dt;
    if (st.recovery_phase == 1) {
      // Reverse away from wall / turn nose toward track heading
      f64 steer_rev = (ey > 0.0) ? +0.85 : -0.85; // reversing with +steer swings nose right (toward center if ey > 0)
      if (cos(head_diff) < 0.0) steer_rev = (head_diff > 0.0) ? -0.9 : +0.9;
      out.gear = -1.0;
      out.steer = clamp(steer_rev, -1.0, 1.0);
      out.brake = traffic_close ? 0.8 : 0.0;
      out.throttle = traffic_close ? 0.0 : (c.off_road >= 2.5 ? 0.85 : 0.45);
      out.clutch = (v < 4.0 && c.rpm < 0.35 * c.rpm_max) ? 0.45 : 0.0;
      if (c.shifting < -0.5 || c.shifting > 0.5) out.clutch = 1.0;
      if (st.recovery_timer <= 0.0 || (cos(head_diff) > 0.5 && abs(ey) < 4.0)) {
        st.recovery_phase = 2;
        st.recovery_timer = 1.6;
      }
      st.steer_prev = out.steer;
      st.clutch_prev = out.clutch;
      return;
    } else {
      // Forward straighten onto track
      out.gear = 1.0;
      out.steer = clamp(head_diff * 1.4, -1.0, 1.0);
      out.brake = traffic_close ? 0.7 : 0.0;
      out.throttle = traffic_close ? 0.0 : (c.off_road >= 2.5 ? 0.90 : 0.55);
      out.clutch = (c.rpm < 0.38 * c.rpm_max && v < 6.0) ? 0.45 : 0.0;
      if (c.shifting < -0.5 || c.shifting > 0.5) out.clutch = 1.0;
      if (st.recovery_timer <= 0.0 || (cos(head_diff) > 0.82 && v > 8.0)) {
        st.recovery_phase = 0;
        st.gear_cmd = 1;
      }
      st.steer_prev = out.steer;
      st.clutch_prev = out.clutch;
      return;
    }
  }

  // 4. Multi-car traffic, slipstream, overtaking & side-by-side etiquette
  const f64 half_w = 0.5 * max(1.4, f.width);
  const f64 limL = max(0.0, clrL + kerbL - half_w - 0.15);
  const f64 limR = max(0.0, clrR + kerbR - half_w - 0.15);
  // Strict bounds that never cross into grass/gravel or walls even when overtaking
  const f64 passLimL = min(limL, max(0.0, g_trk.p[st.seg].wallL - half_w - 0.55));
  const f64 passLimR = min(limR, max(0.0, g_trk.p[st.seg].wallR - half_w - 0.55));

  f64 v_traffic = 1e9;
  f64 desired_side = 0.0;

  if (abs(inputs[slot].side) > 1e-4) {
    // External commanded lateral offset overrides tactical offset (relative to disc line -> convert to racing line)
    desired_side = clamp(inputs[slot].side - d_opt, -passLimR, passLimL);
  } else {
    // Natural low-frequency wander for lower skill + slight deterministic straight bias to break trains
    st.wander_phase += dt * (0.55 + 0.25 * (1.0 - skill));
    f64 wander = (1.0 - skill) * 0.38 * sin(st.wander_phase);
    f64 corner_w = clamp(1.0 - abs(kappa_now) * 80.0, 0.0, 1.0); // fade style offset out in tight corners
    desired_side = clamp(wander + st.style_side * corner_w, -passLimR, passLimL);

    // Keep grid lane smoothly during first 1.5 s of standing start to prevent launch swerves
    if (st.launch_timer < 1.8) {
      f64 hold_w = 1.0 - smooth(0.4, 1.8, st.launch_timer);
      desired_side = mix(desired_side, clamp(ey, -passLimR, passLimL), hold_w);
    }

    // Scan active neighbors
    f64 closest_ahead_ds = 1e9;
    int closest_ahead = -1;
    f64 ahead_dn = 0.0, ahead_v = 0.0, ahead_n = 0.0;
    bool overlap_L = false, overlap_R = false;
    f64 clampL = passLimL, clampR = -passLimR;

    const f64 L_trk = g_trk.length_corridor;
    const f64 my_n = ey; // offset from racing line (+ left)

    for (int j = 0; j < CARS; j++) {
      if (j == slot || inputs[j].mode == 0 || cars[j].mass < 10.0) continue;
      const SimCarState &oc = cars[j];
      if (abs(oc.pos.z - c.pos.z) > 4.5) continue;

      f64 ds = wrap_s(oc.line_s - c.line_s, L_trk);
      if (ds < -18.0 || ds > 90.0) continue;

      // Approximate other car's offset relative to our racing line
      // At close range, use exact 2D projection onto our local tangent/normal!
      f64 dx = oc.pos.x - c.pos.x, dy = oc.pos.y - c.pos.y;
      f64 s_loc = dx * tx_now + dy * ty_now;
      f64 n_rel = dx * (-ty_now) + dy * tx_now; // + means other car is to OUR left
      f64 oc_n = my_n + n_rel;
      f64 o_len = max(4.3, f.length);
      f64 o_wid = max(1.9, f.width);

      // Side-by-side overlap etiquette: leave a full car's width!
      if (abs(s_loc) < o_len + 1.8) {
        if (n_rel > 0.0 && n_rel < o_wid + 3.0) {
          overlap_L = true;
          clampL = min(clampL, oc_n - (o_wid + 0.65));
        } else if (n_rel <= 0.0 && n_rel > -(o_wid + 3.0)) {
          overlap_R = true;
          clampR = max(clampR, oc_n + (o_wid + 0.65));
        }
      }

      // Car ahead in longitudinal corridor
      if (s_loc > 1.5 && s_loc < 85.0) {
        if (s_loc < closest_ahead_ds && abs(n_rel) < o_wid + 2.8) {
          closest_ahead_ds = s_loc;
          closest_ahead = j;
          ahead_dn = n_rel;
          ahead_v = oc.speed;
          ahead_n = oc_n;
        }
      }
    }

    if (closest_ahead >= 0) {
      f64 o_wid = max(1.9, f.width);
      f64 o_len = max(4.3, f.length);
      f64 closing = v - ahead_v;
      bool slow_obstacle = (ahead_v < max(6.0, 0.55 * v)) || (closing > 8.0);
      bool want_pass = slow_obstacle || (closing > 1.0 && closest_ahead_ds < 32.0) || (closest_ahead_ds < 16.0);

      // Slipstream approach on straight if 16..42 m behind a normal racing car
      if (!slow_obstacle && closest_ahead_ds > 15.0 && closest_ahead_ds < 42.0 && abs(kappa_now) < 0.005) {
        desired_side = clamp(ahead_n, -passLimR, passLimL);
      } else if (want_pass) {
        f64 candL = ahead_n + (o_wid + 1.05);
        f64 candR = ahead_n - (o_wid + 1.05);
        bool okL = !overlap_L && (candL <= passLimL);
        bool okR = !overlap_R && (candR >= -passLimR);

        // Check if any third car blocks candL or candR
        for (int k = 0; k < CARS; k++) {
          if (k == slot || k == closest_ahead || inputs[k].mode == 0 || cars[k].mass < 10.0) continue;
          f64 dx = cars[k].pos.x - c.pos.x, dy = cars[k].pos.y - c.pos.y;
          f64 sl = dx * tx_now + dy * ty_now;
          if (sl > -8.0 && sl < closest_ahead_ds + 18.0) {
            f64 kn = my_n + dx * (-ty_now) + dy * tx_now;
            if (abs(kn - candL) < o_wid + 0.55) okL = false;
            if (abs(kn - candR) < o_wid + 0.55) okR = false;
          }
        }

        // Choose side with hysteresis (prefer inside of upcoming turn, or wider gap for obstacle)
        if (st.overtake_timer <= 0.0 || (st.overtake_side > 0 && !okL) || (st.overtake_side < 0 && !okR)) {
          f64 tx_up, ty_up, k_up, vp_up;
          sample_race_line(rs + clamp(v * 2.2, 40.0, 140.0), st.seg, tx_up, ty_up, k_up, vp_up, cp);
          if (okL && okR) {
            if (slow_obstacle) {
              st.overtake_side = (passLimL - candL > candR + passLimR) ? +1 : -1;
            } else {
              // Prefer inside of next corner if appreciable curvature, else side we are already nearer
              if (abs(k_up) > 0.004) st.overtake_side = (k_up > 0.0) ? +1 : -1;
              else st.overtake_side = (ahead_dn <= 0.0) ? +1 : -1;
            }
          } else if (okL) {
            st.overtake_side = +1;
          } else if (okR) {
            st.overtake_side = -1;
          } else {
            st.overtake_side = 0;
          }
          if (st.overtake_side != 0) st.overtake_timer = 1.4;
        }

        if (st.overtake_side > 0 && okL) desired_side = clamp(candL, -passLimR, passLimL);
        else if (st.overtake_side < 0 && okR) desired_side = clamp(candR, -passLimR, passLimL);
      }

      // Collision-avoidance braking ceiling if obstacle still overlaps our current or target corridor
      bool in_path = (abs(ahead_dn) < o_wid + 0.45) && (abs(ahead_n - desired_side) < o_wid + 0.35 || closest_ahead_ds < o_len + 5.0);
      if (in_path) {
        f64 d_buf = 2.0 + 0.18 * v;
        f64 gap = max(0.0, closest_ahead_ds - o_len - d_buf);
        f64 a_safe = max(4.0, 0.78 * cp.mu_brk * st.grip_est * G_ACC);
        v_traffic = min(v_traffic, sqrt(max(0.0, ahead_v * ahead_v + 2.0 * a_safe * gap)));
        if (closest_ahead_ds < o_len + 2.0 && abs(ahead_dn) < o_wid + 0.25) v_traffic = min(v_traffic, max(0.0, ahead_v - 3.0));
      }
    } else {
      if (st.overtake_timer <= 0.0) st.overtake_side = 0;
    }

    // Apply side-by-side safety clamps
    if (clampR <= clampL) desired_side = clamp(desired_side, clampR, clampL);
    else desired_side = clamp(0.5 * (clampL + clampR), -passLimR, passLimL);
  }

  // Smooth lateral target so lane changes never jerk steering
  f64 max_lat_v = (v > 15.0) ? 3.2 : 2.0;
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
  f64 beta = (vx > 2.5) ? atan2(vy, vx) : 0.0;
  f64 dr = c.omega_own.z - vx * kappa_now;
  f64 beta_abs = abs(beta);
  // As sideslip builds past 4 deg, fade turn-in feedforward & cross-track aggression so countersteer wins
  f64 slide_fade = smooth(0.06, 0.18, beta_abs);
  f64 track_w = 1.0 - 0.70 * slide_fade;

  // Feedforward (road wheel angle -> normalized steering wheel)
  f64 delta_ff = (1.0 - 0.85 * slide_fade) * (f.wheelbase * kappa_prev + st.kus_est * kappa_prev * v * v) / lock_rad;

  // Feedback (Stanley cross-track + heading + analytical lateral-velocity damping)
  f64 k_psi = 1.25 * track_w;
  f64 k_c   = 0.95 * track_w;
  f64 k_e   = 2.2;
  f64 k_d   = 0.036;
  f64 delta_fb = k_psi * e_psi - k_c * atan2(k_e * e_y, v + 6.5) - k_d * edot_y;

  // Goh-Gerdes road-wheel countersteer:
  // Front slip alpha_f = delta_wheel - beta - a*r/vx. To neutralize & catch oversteer, road wheel must turn
  // PAST +beta (normalized by lock_rad -> ~1.55 / lock_rad * beta_ex) plus yaw-rate damping -k_r * dr!
  f64 beta_thr = 0.040;
  f64 beta_ex = (beta_abs > beta_thr) ? ((beta >= 0.0 ? 1.0 : -1.0) * (beta_abs - beta_thr)) : 0.0;
  f64 delta_catch = 0.0;
  bool catching = false;
  if (v > 6.0) {
    delta_catch = (+1.55 * beta_ex - 0.16 * dr) / lock_rad;
    catching = (beta_abs > 0.075 || abs(dr) > 0.35);
  }

  f64 steer_raw = clamp(delta_ff + delta_fb + delta_catch, -1.0, 1.0);
  // Exact geometric front-slip cap: alpha_f = delta_wheel - beta - a*r/vx -> keep |alpha_f| <= 0.24 rad (~13.8 deg)
  if (!catching && vx > 10.0) {
    f64 base_w = beta + (0.5 * f.wheelbase) * c.omega_own.z / vx;
    f64 max_a = 0.24;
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
  f64 grip_speed_fac = sqrt(clamp(st.grip_est, 0.32, 1.06));
  f64 v_scale = grip_speed_fac * pace_skill;

  f64 tx_t, ty_t, k_t, vp_now, vp_nxt;
  sample_race_line(rs, st.seg, tx_t, ty_t, k_t, vp_now, cp);
  f64 d_ff = clamp(v * 0.28, 6.0, 22.0);
  sample_race_line(rs + d_ff, st.seg, tx_t, ty_t, k_t, vp_nxt, cp);
  f64 v_now_tgt = vp_now * v_scale;
  f64 v_nxt_tgt = vp_nxt * v_scale;
  // Direct feedforward longitudinal acceleration of the precomputed GGV profile
  f64 a_ff_ggv = (v_nxt_tgt * v_nxt_tgt - v_now_tgt * v_now_tgt) / (2.0 * d_ff);

  // Additional dense lookahead braking check (for lower-skill earlier braking, wet/cold tyres, or overspeed)
  f64 brk_skill = 0.72 + 0.28 * skill;
  f64 a_brk_eff = max(3.5, cp.mu_brk * st.grip_est * brk_skill * (G_ACC + cp.k_df * v * v));
  f64 a_drag = cp.k_d * v * v + 0.017 * (G_ACC + cp.k_df * v * v) + G_ACC * g_trk.p[st.seg].slope;
  f64 v_ref = min(v_now_tgt, v_nxt_tgt + max(0.0, -a_ff_ggv) * 0.12);
  f64 a_dec_look = 0.0;

  static const f64 LOOK_D[12] = {10.0, 20.0, 34.0, 50.0, 70.0, 95.0, 125.0, 160.0, 200.0, 245.0, 295.0, 350.0};
  for (int m = 0; m < 12; m++) {
    f64 d_ahead = LOOK_D[m];
    if (d_ahead > max(40.0, v * v / max(6.0, 1.4 * a_brk_eff) + 30.0)) break;
    f64 vp_m;
    sample_race_line(rs + d_ahead, st.seg, tx_t, ty_t, k_t, vp_m, cp);
    f64 v_tgt = vp_m * v_scale;
    if (v_tgt < v) {
      f64 dec_req = (v * v - v_tgt * v_tgt) / (2.0 * d_ahead);
      if (dec_req > a_dec_look) a_dec_look = dec_req;
      f64 v_allow = sqrt(v_tgt * v_tgt + 2.0 * max(2.5, a_brk_eff + a_drag) * d_ahead);
      if (v_allow < v_ref) v_ref = v_allow;
    }
  }

  // Slow down smoothly if car has wandered off-road
  if (c.off_road >= 2.5) v_ref = min(v_ref, max(12.0, 0.55 * v_ref));
  if (inputs[slot].speed_limit > 0.1) v_ref = min(v_ref, max(0.0, inputs[slot].speed_limit - 0.35));
  v_ref = min(v_ref, v_traffic);

  // Combine GGV feedforward deceleration with crisp velocity feedback
  f64 dv = v_ref - v;
  f64 a_cmd = dv * 3.0;
  if (a_ff_ggv < -0.8 && dv < 1.5) a_cmd = min(a_cmd, a_ff_ggv + dv * 2.2);
  if (a_dec_look > a_brk_eff + a_drag - 0.5) a_cmd = min(a_cmd, -a_dec_look * 1.05);

  f64 u_thr = 0.0, u_brk = 0.0;
  f64 a_brk_hw = max(10.0, (f.brake / 0.335) / max(100.0, c.mass));
  f64 a_lat_est = abs(kappa_now) * v * v;
  if (a_cmd >= -a_drag - 0.30) {
    if (dv >= -0.35) {
      u_thr = clamp(0.18 + dv * 0.65, 0.0, 1.0);
      if (inputs[slot].speed_limit > 0.1 && dv < 0.2) u_thr = clamp(0.08 + dv * 0.35, 0.0, 0.45);
    } else if (a_lat_est > 5.0 && a_dec_look < 4.5) {
      // Gentle maintenance throttle in fast corners prevents 911 lift-off snap oversteer
      u_thr = 0.12;
    }
  } else {
    f64 a_brk_ped = max(0.0, (-a_cmd) - a_drag);
    u_brk = clamp(a_brk_ped / a_brk_hw, 0.0, 1.0);
  }

  // Driver threshold braking modulation (NO ABS flag: ease pedal as tyre approaches lockup)
  if (u_brk > 0.03 && v > 3.0) {
    f64 min_slip = 0.0;
    for (int w = 0; w < WHEELS; w++) {
      if (c.wheel[w].touching > 0.5) min_slip = min(min_slip, c.wheel[w].slip_ratio);
    }
    if (min_slip < -0.10) {
      f64 ease = clamp((-0.10 - min_slip) * 5.0, 0.0, 0.85);
      u_brk *= (1.0 - ease);
    }
    // Bleed brake quickly if tail steps out so rear tyres immediately recover lateral grip
    if (beta_abs > 0.055) {
      u_brk *= max(0.0, 1.0 - (beta_abs - 0.055) * 12.0);
    }
  }

  // Driver throttle traction, friction-circle & slide modulation (NO TC flag: smooth right foot)
  if (u_thr > 0.12 && v > 2.0) {
    // Respect friction ellipse when near peak lateral load (prevents apex/exit understeer & snap oversteer)
    f64 ay_cap = max(5.0, cp.mu_lat * st.grip_est * (G_ACC + cp.k_df * v * v));
    f64 lat_use = abs(c.accel.y) / ay_cap;
    if (lat_use > 0.80 && abs(steer_cmd) > 0.10) {
      f64 cap_thr = mix(1.0, 0.32, clamp((lat_use - 0.80) / 0.25, 0.0, 1.0));
      u_thr = min(u_thr, cap_thr);
    }
    f64 max_slip = 0.0;
    for (int w = 0; w < WHEELS; w++) {
      if (c.wheel[w].touching > 0.5) max_slip = max(max_slip, c.wheel[w].slip_ratio);
    }
    if (max_slip > 0.09) {
      f64 ease = clamp((max_slip - 0.09) * 5.0, 0.0, 0.80);
      u_thr *= (1.0 - ease);
    }
    if (beta_abs > 0.075) {
      f64 trim = clamp((beta_abs - 0.075) * 5.0, 0.0, 0.80);
      u_thr = max(min(u_thr, 0.14), u_thr * (1.0 - trim));
    }
  }

  // Lower skill rolls onto throttle/brake slightly softer
  f64 ped_slew = mix(4.5, 16.0, skill) * dt;
  u_thr = clamp(u_thr, st.thr_prev - 20.0 * dt, st.thr_prev + ped_slew);
  u_brk = clamp(u_brk, st.brk_prev - 20.0 * dt, st.brk_prev + ped_slew);
  st.thr_prev = u_thr;
  st.brk_prev = u_brk;

  // 7. Manual gear selection & smooth manual clutch (launch + shift lift / heel-and-toe blip)
  int cur_g = (int)(c.gear >= 0 ? floor(c.gear + 0.5) : ceil(c.gear - 0.5));
  int max_g = max(1, min(7, f.gears));
  int want_g = cur_g;

  if (cur_g <= 0) {
    want_g = 1;
  } else if (st.shift_cd <= 0.0 && abs(c.shifting) < 0.1) {
    f64 v_up = (cur_g < max_g && f.up_speed[cur_g] > 2.0) ? f.up_speed[cur_g] : 1e9;
    if (cur_g < max_g && u_thr > 0.25 && (v >= v_up * 0.995 || c.rpm >= 0.955 * c.rpm_max)) {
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
    st.gear_cmd = want_g;
    st.shift_cd = 0.24;
  } else if (st.gear_cmd < 1) {
    st.gear_cmd = max(1, cur_g);
  }
  out.gear = (f64)st.gear_cmd;

  // Manual clutch control with smooth re-engagement after shift (prevents rear shift-lock)
  f64 u_clutch = 0.0;
  if (c.shifting > 0.5) {
    u_clutch = 1.0;
    u_thr = 0.0;
  } else if (c.shifting < -0.5) {
    u_clutch = 1.0;
    u_thr = max(u_thr, 0.70); // heel-and-toe rev-match blip
  } else if (cur_g == 1 && v < 14.0) {
    f64 rpm_n = c.rpm / max(1000.0, c.rpm_max);
    if (u_brk > 0.25 && u_thr < 0.05) {
      u_clutch = 1.0;
    } else if (v < 8.0) {
      f64 bite = smooth(0.38, 0.58, rpm_n) * smooth(0.05, 0.25, u_thr);
      f64 catchup = smooth(3.0, 9.0, v);
      u_clutch = 1.0 - max(bite, catchup);
    }
  } else {
    // Smooth clutch release over ~0.08 s after shift completes
    u_clutch = max(0.0, st.clutch_prev - 12.0 * dt);
  }
  st.clutch_prev = u_clutch;

  out.throttle = clamp(u_thr, 0.0, 1.0);
  out.brake    = clamp(u_brk, 0.0, 1.0);
  out.clutch   = clamp(u_clutch, 0.0, 1.0);
}
