// Bananas (SimWeather.style 2) AI race driver (mode 3).
// Drives rivals using the same SimInput stick/drift controls and physics as the player:
// curvature-planned drifts with blue/orange/pink boosts, left-right-left esses,
// rocket starts, slipstream slings, clean crowd racing, and gentle pace-only rubber-banding.
#include "fun.h"

extern int sim_driver_track_gen();

namespace {

static constexpr int MAX_FN = 2048;
static constexpr f64 G_ACC = 9.80665;

struct FunNode {
  f64 cx, cy, cz;   // disc centerline
  f64 nx, ny;       // unit left normal of disc centerline
  f64 x, y, z;      // relaxed bananas drift line
  f64 tx, ty;       // unit tangent along drift line
  f64 heading;      // drift-line heading [rad]
  f64 d_opt;        // offset from disc centerline (+ left) [m]
  f64 clrL, clrR;   // asphalt clearance left/right of drift line [m]
  f64 wallL, wallR; // wall clearance left/right of drift line [m]
  f64 minClrL, minClrR;   // 8-node forward min asphalt clearance
  f64 minWallL, minWallR; // 8-node forward min wall clearance
  f64 k;            // smoothed curvature (+ left) [1/m]
  f64 k_raw;        // local unsmoothed curvature [1/m]
  f64 v_goal;       // target corner speed with drift [m/s]
  f64 v_turn;       // target corner speed without drift [m/s]
  f64 tight_dist;   // distance to next tight corner (|k| > 0.023), 999 if none within 40 nodes
  int tight_side;   // +1 left, -1 right, 0 none
};

struct FunTrack {
  int gen;
  int n;
  f64 length;
  f64 ds;
  f64 inv_ds;
  FunNode p[MAX_FN];
};

static FunTrack g_ftrk;

static inline int maxi(int a, int b) { return a > b ? a : b; }
static inline int mini(int a, int b) { return a < b ? a : b; }
static inline int clampi(int v, int a, int b) { return v < a ? a : (v > b ? b : v); }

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

static inline f64 f_slot_hash(int slot, int salt) {
  unsigned int x = (unsigned int)((slot + 1) * 2654435761u ^ ((salt + 3) * 2246822519u));
  x ^= x >> 13; x *= 1274126177u; x ^= x >> 16;
  return ((f64)(x & 0xFFFFu) / 32767.5) - 1.0;
}

// Invert drift.cpp's lateral g law: a_g(s) = 2.70 + 2.55*s + 0.75*s^2 -> s in [-1, 1]
static inline f64 invert_drift_g(f64 a_g) {
  const f64 a_c = clamp(a_g, 0.90, 6.00);
  const f64 disc = max(0.0, 2.55 * 2.55 - 4.0 * 0.75 * (2.70 - a_c));
  return clamp((-2.55 + sqrt(disc)) / 1.50, -1.0, 1.0);
}

static void build_fun_track() {
  const int gen = sim_driver_track_gen();
  const f64 L = sim_line_length();
  g_ftrk.gen = gen;
  g_ftrk.n = 0;
  if (L < 50.0) return;

  const int K = (int)clamp(floor(L / 5.5 + 0.5), 384.0, (f64)MAX_FN);
  g_ftrk.n = K;
  g_ftrk.length = L;
  g_ftrk.ds = L / K;
  g_ftrk.inv_ds = K / L;

  static f64 u[MAX_FN], lo[MAX_FN], hi[MAX_FN], wL_raw[MAX_FN], wR_raw[MAX_FN], wl_wall[MAX_FN], wr_wall[MAX_FN];
  f64 lastL = 5.5, lastR = 5.5;

  for (int j = 0; j < K; j++) {
    SimLine ln;
    sim_line_at((L * j) / K, ln);
    FunNode &p = g_ftrk.p[j];
    p.cx = ln.x; p.cy = ln.y; p.cz = ln.z;
    const f64 tx = cos(ln.heading), ty = sin(ln.heading);
    p.nx = -ty; p.ny = tx;

    f64 wL = (ln.left  >= 0.25) ? ln.left  : lastL;
    f64 wR = (ln.right >= 0.25) ? ln.right : lastR;
    if (ln.left >= 0.25 && ln.right >= 0.25) { lastL = wL; lastR = wR; }
    wL_raw[j] = wL;
    wR_raw[j] = wR;

    f64 wlw = sim_wall({p.cx, p.cy, p.cz + 0.5},  p.nx,  p.ny, 25.0, nullptr);
    f64 wrw = sim_wall({p.cx, p.cy, p.cz + 0.5}, -p.nx, -p.ny, 25.0, nullptr);
    wl_wall[j] = wlw;
    wr_wall[j] = wrw;

    // Keep generous margin inside asphalt & walls so 20-34 deg drift nose angles clear inside kerbs cleanly
    const f64 lC = min(wL, 10.0), rC = min(wR, 10.0);
    const f64 margin = min(3.4, 0.45 * (lC + rC));
    const f64 maxL = min(lC - margin, wlw - 2.45);
    const f64 maxR = min(rC - margin, wrw - 2.45);
    lo[j] = -maxR;
    hi[j] =  maxL;
    if (lo[j] > hi[j]) {
      const f64 mid = 0.5 * (lo[j] + hi[j]);
      lo[j] = hi[j] = mid;
    }
    u[j] = clamp(0.5 * (lC - rC) * 0.60, lo[j], hi[j]);
  }

  // Bidirectional lateral-slope clamping on lo/hi: prevents diving into wide aprons right before
  // sharp kerb pinch-ins (e.g. Suzuka Casio Triangle, Le Mans Arnage/Mulsanne/Ford, Donington)
  const f64 max_step_d = 0.085 * g_ftrk.ds;
  for (int sw = 0; sw < 2; sw++) {
    for (int j = 0; j < K; j++) {
      const int jm = (j == 0) ? (K - 1) : (j - 1);
      hi[j] = min(hi[j], hi[jm] + max_step_d);
      lo[j] = max(lo[j], lo[jm] - max_step_d);
      if (lo[j] > hi[j]) lo[j] = hi[j] = 0.5 * (lo[j] + hi[j]);
    }
    for (int j = K - 1; j >= 0; j--) {
      const int jp = (j + 1 == K) ? 0 : (j + 1);
      hi[j] = min(hi[j], hi[jp] + max_step_d);
      lo[j] = max(lo[j], lo[jp] - max_step_d);
      if (lo[j] > hi[j]) lo[j] = hi[j] = 0.5 * (lo[j] + hi[j]);
    }
  }
  for (int j = 0; j < K; j++) u[j] = clamp(u[j], lo[j], hi[j]);

  // Smooth relaxation of drift line inside safe bounds
  for (int it = 0; it < 44; it++) {
    for (int j = 0; j < K; j++) {
      const int jm = (j == 0) ? (K - 1) : (j - 1);
      const int jp = (j + 1 == K) ? 0 : (j + 1);
      const FunNode &pm = g_ftrk.p[jm], &pj = g_ftrk.p[j], &pp = g_ftrk.p[jp];
      const f64 mx = 0.5 * (pm.cx + pm.nx * u[jm] + pp.cx + pp.nx * u[jp]);
      const f64 my = 0.5 * (pm.cy + pm.ny * u[jm] + pp.cy + pp.ny * u[jp]);
      const f64 du = (mx - (pj.cx + pj.nx * u[j])) * pj.nx + (my - (pj.cy + pj.ny * u[j])) * pj.ny;
      u[j] = clamp(u[j] + 0.35 * du, lo[j], hi[j]);
    }
  }

  // Light smooth on offset so curvature stays crisp at corner entry & exit
  int ah = -1;
  for (int j = 0; j < K; j++) {
    const int jm = (j == 0) ? (K - 1) : (j - 1);
    const int jp = (j + 1 == K) ? 0 : (j + 1);
    const f64 us = clamp(0.25 * u[jm] + 0.50 * u[j] + 0.25 * u[jp], lo[j], hi[j]);
    FunNode &p = g_ftrk.p[j];
    p.d_opt = us;
    p.x = p.cx + p.nx * us;
    p.y = p.cy + p.ny * us;
    SimGround g;
    p.z = (sim_ground(p.x, p.y, p.cz + 1.5, ah, false, g) && g.found) ? g.z : p.cz;
    p.clrL = max(0.8, wL_raw[j] - us);
    p.clrR = max(0.8, wR_raw[j] + us);
    p.wallL = max(1.2, wl_wall[j] - us);
    p.wallR = max(1.2, wr_wall[j] + us);
  }

  for (int j = 0; j < K; j++) {
    const int jm = (j == 0) ? (K - 1) : (j - 1);
    const int jp = (j + 1 == K) ? 0 : (j + 1);
    const f64 dx = g_ftrk.p[jp].x - g_ftrk.p[jm].x;
    const f64 dy = g_ftrk.p[jp].y - g_ftrk.p[jm].y;
    const f64 len = max(1e-6, sqrt(dx * dx + dy * dy));
    g_ftrk.p[j].tx = dx / len;
    g_ftrk.p[j].ty = dy / len;
    g_ftrk.p[j].heading = atan2(dy, dx);
    // Exact local 3-point Menger curvature (crisp entry/exit without smearing onto straights)
    const f64 ax = g_ftrk.p[j].x - g_ftrk.p[jm].x, ay = g_ftrk.p[j].y - g_ftrk.p[jm].y;
    const f64 bx = g_ftrk.p[jp].x - g_ftrk.p[j].x, by = g_ftrk.p[jp].y - g_ftrk.p[j].y;
    const f64 la = sqrt(ax * ax + ay * ay), lb = sqrt(bx * bx + by * by), lc = len;
    const f64 den = la * lb * lc;
    g_ftrk.p[j].k_raw = (den > 1e-6) ? (2.0 * (ax * by - ay * bx)) / den : 0.0;
  }
  for (int j = 0; j < K; j++) {
    const int jm = (j == 0) ? (K - 1) : (j - 1);
    const int jp = (j + 1 == K) ? 0 : (j + 1);
    g_ftrk.p[j].k = 0.22 * g_ftrk.p[jm].k_raw + 0.56 * g_ftrk.p[j].k_raw + 0.22 * g_ftrk.p[jp].k_raw;
  }

  // Target drift corner speed (4.70 g drift capability + low-speed yaw cap) and non-drift speed (2.0 g)
  for (int j = 0; j < K; j++) {
    FunNode &p = g_ftrk.p[j];
    const f64 ak = max(abs(p.k), 0.80 * abs(p.k_raw));
    const f64 w = min(16.0, p.clrL + p.clrR);
    if (ak > 1e-4) {
      const f64 r_eff = 1.0 / ak + 0.22 * w;
      const f64 v_lat = sqrt(4.70 * G_ACC * r_eff);
      const f64 v_yaw = 1.92 / ak;
      p.v_goal = min(115.0, min(v_lat, v_yaw));
      p.v_turn = min(115.0, sqrt(2.00 * G_ACC * r_eff));
    } else {
      p.v_goal = 115.0;
      p.v_turn = 115.0;
    }
  }
  for (int pass = 0; pass < 2; pass++) {
    for (int j = K - 1; j >= 0; j--) {
      const int jn = (j + 1 == K) ? 0 : (j + 1);
      const f64 ds = g_ftrk.ds;
      const f64 vg = sqrt(sq(g_ftrk.p[jn].v_goal) + 2.0 * 16.5 * ds);
      if (vg < g_ftrk.p[j].v_goal) g_ftrk.p[j].v_goal = vg;
      const f64 vt = sqrt(sq(g_ftrk.p[jn].v_turn) + 2.0 * 14.0 * ds);
      if (vt < g_ftrk.p[j].v_turn) g_ftrk.p[j].v_turn = vt;
    }
  }
  // Precompute 8-node forward clearance minima and next tight bend (0 loops per 120 Hz step)
  for (int j = 0; j < K; j++) {
    FunNode &p = g_ftrk.p[j];
    f64 mcl = p.clrL, mcr = p.clrR, mwl = p.wallL, mwr = p.wallR;
    for (int o = 1; o <= 8; o++) {
      const FunNode &pj = g_ftrk.p[(j + o) % K];
      if (pj.clrL < mcl) mcl = pj.clrL;
      if (pj.clrR < mcr) mcr = pj.clrR;
      if (pj.wallL < mwl) mwl = pj.wallL;
      if (pj.wallR < mwr) mwr = pj.wallR;
    }
    p.minClrL = mcl; p.minClrR = mcr; p.minWallL = mwl; p.minWallR = mwr;
    p.tight_side = 0;
    p.tight_dist = 999.0;
    for (int o = 2; o <= 40; o++) {
      const f64 kk = g_ftrk.p[(j + o) % K].k;
      if (abs(kk) > 0.023) {
        p.tight_side = (kk > 0.0) ? +1 : -1;
        p.tight_dist = o * g_ftrk.ds;
        break;
      }
    }
  }
}

static inline int find_fun_seg(f64 x, f64 y, f64 z, int prev_seg) {
  const int K = g_ftrk.n;
  int best = -1;
  f64 best_d2 = 1e18;
  auto test = [&](int i) {
    const FunNode &p = g_ftrk.p[i];
    if (abs(p.z - z) > 4.8) return;
    const f64 dx = x - p.x, dy = y - p.y;
    const f64 d2 = dx * dx + dy * dy;
    if (d2 < best_d2) { best_d2 = d2; best = i; }
  };
  if (prev_seg >= 0 && prev_seg < K) {
    for (int o = -6; o <= 14; o++) test((prev_seg + o + K) % K);
  }
  if (best < 0 || best_d2 > 350.0) {
    for (int i = 0; i < K; i++) test(i);
    if (best < 0) {
      for (int i = 0; i < K; i++) {
        const f64 dx = x - g_ftrk.p[i].x, dy = y - g_ftrk.p[i].y;
        const f64 d2 = dx * dx + dy * dy;
        if (d2 < best_d2) { best_d2 = d2; best = i; }
      }
    }
  }
  return best >= 0 ? best : 0;
}

static inline f64 avg_k(int seg, f64 m0, f64 m1) {
  const int K = g_ftrk.n;
  const int j0 = maxi(0, (int)(m0 * g_ftrk.inv_ds + 0.5));
  const int j1 = maxi(j0 + 1, (int)(m1 * g_ftrk.inv_ds + 0.5));
  f64 sum = 0.0;
  int cnt = 0;
  for (int j = j0; j <= j1; j++) { sum += g_ftrk.p[(seg + j) % K].k; cnt++; }
  return sum / (f64)maxi(1, cnt);
}

static inline f64 max_k(int seg, f64 m0, f64 m1) {
  const int K = g_ftrk.n;
  const int j0 = maxi(0, (int)(m0 * g_ftrk.inv_ds + 0.5));
  const int j1 = maxi(j0 + 1, (int)(m1 * g_ftrk.inv_ds + 0.5));
  f64 best = 0.0;
  for (int j = j0; j <= j1; j++) {
    const f64 kk = g_ftrk.p[(seg + j) % K].k;
    if (abs(kk) > abs(best)) best = kk;
  }
  return best;
}

// Deterministic per-race start quality: a few perfect, most middling, 1-2 spinning wheels,
// varied across different tracks, lineups, weather, time of day, and difficulty.
static f64 race_start_quality(int slot, const SimCarState *cars, const SimInput *inputs) {
  uint32_t h = 2166136261u;
  auto mix_u = [&](uint32_t v) { h ^= v; h *= 16777619u; };
  mix_u((uint32_t)(g_ftrk.length * 10.0));
  if (g_ftrk.n > 0) {
    mix_u((uint32_t)(int)(g_ftrk.p[0].cx * 10.0));
    mix_u((uint32_t)(int)(g_ftrk.p[0].cy * 10.0));
  }
  mix_u((uint32_t)(sim_weather.wet * 1000.0));
  mix_u((uint32_t)(sim_weather.sun * 1000.0));
  mix_u((uint32_t)(sim_weather.road * 10.0));
  mix_u((uint32_t)(inputs[slot].skill * 100.0));
  f64 mass_sum = 0.0;
  int n_act = 0;
  for (int j = 0; j < CARS; j++) {
    if (inputs[j].mode > 0.5 && cars[j].mass >= 10.0) {
      mass_sum += cars[j].mass;
      n_act++;
    }
  }
  mix_u((uint32_t)n_act);
  mix_u((uint32_t)(mass_sum * 10.0));

  // Bijection over 24 slots guarantees exact field mix in every 24-car race
  const int rank = ((slot * 17 + (int)(h % 24u)) % 24 + 24) % 24;
  static constexpr f64 TBL[24] = {
    -1.00,  0.52,  0.96,  0.34,  0.66,  0.00,  0.48,  0.91,
     0.62,  0.26,  0.74, -1.00,  0.40,  0.00,  0.94,  0.58,
     0.78,  0.30,  0.00,  0.68,  0.89,  0.44,  0.72,  0.00
  };
  return TBL[rank];
}

} // namespace

void sim_driver_fun(int slot, const SimCarState *cars, const SimInput *inputs, SimDriverState &st, SimInput &out) {
  if (!st.init) sim_driver_new(slot, st);

  // Lazy track table rebuild when track changes
  if (g_ftrk.n == 0 || g_ftrk.gen != sim_driver_track_gen()) build_fun_track();
  if (g_ftrk.n < 8 || sim_line_length() < 50.0) {
    out.auto_gear = 1.0; out.auto_clutch = 1.0;
    out.throttle = 0.0; out.brake = 1.0; out.steer = 0.0;
    out.stick = 0.0; out.drift = 0.0; out.handbrake = 0.0;
    return;
  }

  const CarDef *car_def = car_def_at(slot);
  if (!car_def) return;
  const CarSpec &sp = car_def->spec;
  const f64 car_wb   = sp.axle[0].x - sp.axle[1].x;
  const f64 car_wid  = max(sp.box_max.y - sp.box_min.y, max(sp.axle[0].track, sp.axle[1].track));
  const f64 car_len  = sp.box_max.x - sp.box_min.x;
  const f64 car_lock = sp.steer_max_wheel;

  const SimCarState &c = cars[slot];
  const f64 dt = STEP;
  const f64 wet = clamp(sim_weather.wet, 0.0, 1.0);
  const f64 skill = clamp(inputs[slot].skill, 0.0, 1.0);

  // Same bananas driving helpers as player's Hands (no hidden physics)
  out.auto_gear = 1.0;
  out.auto_clutch = 1.0;
  out.abs = 0.80;
  out.tc = wet > 0.01 ? 0.85 : 0.65;
  out.stability = wet > 0.01 ? 0.45 : 0.15;
  out.handbrake = 0.0;
  out.clutch = 0.0;

  FunState &fs = fun_state(slot);
  const SimFun &fo = fun_out(slot);
  TowState &tw = fs.tow;

  // Countdown hold when mode 3 is active during lights > 0
  if (inputs[slot].lights > 0.0) {
    const f64 q = race_start_quality(slot, cars, inputs);
    out.mode = 3.0;
    out.gear = 0.0;
    out.auto_gear = 0.0;
    out.brake = 1.0;
    out.handbrake = 1.0;
    out.steer = 0.0;
    out.stick = 0.0;
    out.drift = 0.0;
    out.throttle = (q < 0.0 && inputs[slot].lights < 2.1) ? 0.95
                 : (q > 0.0 && inputs[slot].lights < 1.05) ? 0.85 : 0.25;
    return;
  }

  // Exact green-light transition: apply deterministic race-varied rocket start via tow.cpp's exact boost/burnout law
  if (tw.prev_lights > 0.0) {
    const f64 q = race_start_quality(slot, cars, inputs);
    tw.prev_lights = 0.0;
    tw.gas_held = 0.0;
    tw.press_at = -1.0;
    CarState &cs = fun_car(slot);
    const CarDef *def = car_def_at(slot);
    if (q > 0.0) {
      const f64 shape = clamp((q - 0.15) / 0.85, 0.0, 1.0);
      const f64 dur = 0.6 + 1.2 * shape;
      fun_boost(fs, 4, dur + STEP, 0.15);
      tw.start_val = q;
      tw.start_t = 0.55;
      if (cs.gear == 0) { cs.gear = 1; cs.target_gear = 1; cs.shift_phase = 0; cs.shift_timer = 0.0; }
      if (def) {
        const f64 w_launch = 0.56 * def->spec.rpm_redline * (PI / 30.0);
        cs.engine_omega = clamp(cs.engine_omega, w_launch * 0.85, w_launch * 1.05);
        if (def->spec.turbo_max_boost > 0.0) cs.boost = max(cs.boost, def->spec.turbo_max_boost * 0.9);
      }
    } else if (q < 0.0) {
      tw.start_val = -1.0;
      tw.start_t = 0.80;
      if (cs.gear == 0) { cs.gear = 1; cs.target_gear = 1; cs.shift_phase = 0; cs.shift_timer = 0.0; }
    } else {
      tw.start_val = 0.0;
      tw.start_t = 0.0;
    }
  }

  st.tick++;
  st.launch_timer += dt;
  if (st.fun_drift_cd > 0.0) st.fun_drift_cd = max(0.0, st.fun_drift_cd - dt);
  if (st.fun_pass_t > 0.0) {
    st.fun_pass_t = max(0.0, st.fun_pass_t - dt);
    if (st.fun_pass_t <= 0.0) st.fun_pass_side = 0;
  }

  const f64 v = c.speed;
  const f64 v_xy = sqrt(c.vel.x * c.vel.x + c.vel.y * c.vel.y);
  const M3 m_car = axes(c.q);
  const f64 car_h = atan2(m_car.x.y, m_car.x.x);
  const f64 vel_h = (v_xy > 1.5) ? atan2(c.vel.y, c.vel.x) : car_h;

  // 1. Continuous projection onto bananas drift line (eliminates discrete node jitter)
  const int K = g_ftrk.n;
  const f64 L = g_ftrk.length;
  st.seg = find_fun_seg(c.pos.x, c.pos.y, c.pos.z, st.seg);
  int best_i0 = st.seg;
  f64 best_u = 0.0, best_pd2 = 1e18;
  for (int pass = 0; pass < 2; pass++) {
    const int i0 = (pass == 0) ? st.seg : ((st.seg == 0) ? (K - 1) : (st.seg - 1));
    const int i1 = (i0 + 1 == K) ? 0 : (i0 + 1);
    const FunNode &a = g_ftrk.p[i0], &b = g_ftrk.p[i1];
    const f64 dx = b.x - a.x, dy = b.y - a.y;
    const f64 l2 = dx * dx + dy * dy;
    const f64 u = (l2 > 1e-9) ? clamp(((c.pos.x - a.x) * dx + (c.pos.y - a.y) * dy) / l2, 0.0, 1.0) : 0.0;
    const f64 ox = c.pos.x - (a.x + dx * u), oy = c.pos.y - (a.y + dy * u);
    const f64 d2 = ox * ox + oy * oy;
    if (d2 < best_pd2) { best_pd2 = d2; best_i0 = i0; best_u = u; }
  }
  st.seg = best_i0;
  const FunNode &pn = g_ftrk.p[best_i0];
  const FunNode &pn1 = g_ftrk.p[(best_i0 + 1 == K) ? 0 : (best_i0 + 1)];
  const f64 px = mix(pn.x, pn1.x, best_u), py = mix(pn.y, pn1.y, best_u);
  f64 ptx = mix(pn.tx, pn1.tx, best_u), pty = mix(pn.ty, pn1.ty, best_u);
  const f64 ptl = max(1e-9, sqrt(ptx * ptx + pty * pty));
  ptx /= ptl; pty /= ptl;
  const f64 phead = atan2(pty, ptx);
  const f64 nx_l = -pty, ny_l = ptx;
  const f64 ey = (c.pos.x - px) * nx_l + (c.pos.y - py) * ny_l; // + left of drift line
  const f64 head_diff = wrap_pi(phead - car_h);
  const f64 err_vel_h = wrap_pi(vel_h - phead);
  const f64 v_lat = v_xy * sin(err_vel_h);

  const bool has_limit = (inputs[slot].speed_limit > 0.1);
  const bool pit_hold = (inputs[slot].speed_limit > 0.0 && inputs[slot].speed_limit < 0.5);
  const bool in_burnout = (tw.start_val < 0.0 && tw.start_t > 0.0);

  // 2. Fast unstuck / wrong-way recovery (never stand still > ~1.5 s)
  if (st.recovery_phase == 0) {
    const bool wrong_way = (cos(head_diff) < -0.35 && v < 6.0 && fo.drift == 0.0 && st.launch_timer > 1.0);
    if (!pit_hold && !in_burnout && st.launch_timer > 1.4 && v < 2.2) st.stuck_timer += dt;
    else st.stuck_timer = max(0.0, st.stuck_timer - 3.0 * dt);
    if (st.stuck_timer > 0.70 || wrong_way) {
      st.recovery_phase = 1;
      st.recovery_timer = 0.75;
      st.stuck_timer = 0.0;
      st.fun_want_drift = 0;
      st.fun_drift_side = 0;
      st.fun_drift_cd = 0.5;
    }
  }
  if (st.recovery_phase > 0) {
    st.recovery_timer -= dt;
    out.drift = 0.0;
    out.stick = 0.0;
    if (st.recovery_phase == 1) {
      f64 rev_st = (ey > 0.0) ? +0.90 : -0.90;
      if (cos(head_diff) < 0.0) rev_st = (head_diff > 0.0) ? -0.95 : +0.95;
      out.auto_gear = 0.0;
      out.gear = -1.0;
      out.steer = rev_st;
      out.throttle = (v < 7.0) ? 0.85 : 0.0;
      out.brake = 0.0;
      if (st.recovery_timer <= 0.0 || (cos(head_diff) > 0.30 && abs(ey) < 5.5)) {
        st.recovery_phase = 2;
        st.recovery_timer = 1.2;
      }
      st.steer_prev = out.steer;
      return;
    } else {
      const f64 aim = clamp(-ey * 0.12, -0.70, 0.70);
      const f64 err = wrap_pi(phead + aim - car_h);
      out.auto_gear = 1.0;
      out.gear = 1.0;
      out.steer = clamp(err * 1.8, -1.0, 1.0);
      out.throttle = 0.90;
      out.brake = 0.0;
      if (st.recovery_timer <= 0.0 || (cos(head_diff) > 0.78 && v > 6.5)) {
        st.recovery_phase = 0;
      }
      st.steer_prev = out.steer;
      return;
    }
  }

  // 3. Per-rival character (deterministic from slot) & gentle rubber-banding vs player
  // Low-discrepancy rank across 24 slots guarantees clean field spread while slot 0 sits mid-upper (0.565)
  const f64 talent = (f64)((slot * 11 + 13) % 24) / 23.0;
  const f64 entry_bias = f_slot_hash(slot, 11);  // [-1..1] earlier/later drift entry
  const f64 depth_bias = f_slot_hash(slot, 12);  // [-1..1] tighter/wider drift depth
  const f64 chg_pref   = 0.5 * (f_slot_hash(slot, 13) + 1.0); // [0..1] spark tier patience
  const f64 lane_bias  = f_slot_hash(slot, 14);  // [-1..1] straight-line lateral spread

  // Find player car (mode 1) for gentle pace-only rubber-banding (<= 4% lap time at extremes)
  f64 rb_tgt = 0.0;
  int player_slot = -1;
  f64 player_gap = 0.0; // + = this rival is ahead of the player [m]
  if (!has_limit && abs(inputs[slot].side) < 1e-4) {
    for (int j = 0; j < CARS; j++) {
      if (j != slot && (int)inputs[j].mode == 1 && cars[j].mass >= 10.0) {
        player_slot = j;
        break;
      }
    }
    if (player_slot >= 0) {
      const SimCarState &pc = cars[player_slot];
      const f64 my_prog = c.laps * L + c.line_s;
      const f64 pl_prog = pc.laps * L + pc.line_s;
      const f64 gap_m = my_prog - pl_prog; // + = rival is ahead of player
      player_gap = gap_m;
      if (gap_m > 65.0) rb_tgt = -smooth(65.0, 420.0, gap_m);
      else if (gap_m < -65.0) rb_tgt = smooth(65.0, 420.0, -gap_m);
    }
  }
  st.fun_rb = (st.tick <= 2) ? rb_tgt : mix(st.fun_rb, rb_tgt, dt * 0.8);

  // Effective effort in [0..1]: skill (Easy 0.6, Normal 0.8, Hard 1.0), per-slot talent spread, and gentle rubber-band
  // Easy (0.6): [0.00..0.41]; Normal (0.8): [0.12..0.72]; Hard (1.0): [0.43..1.00]
  const f64 base_eff = clamp((skill - 0.55) * 1.55 + (talent - 0.45) * 0.60, 0.0, 1.0);
  const f64 eff = clamp(base_eff + 0.16 * st.fun_rb, 0.0, 1.0);
  // Easy is for people who have never drifted: who is ahead of the player lifts here and there, and waits for blue sparks only
  const f64 easy = clamp((0.80 - skill) / 0.20, 0.0, 1.0);
  const f64 relax = easy * (player_slot >= 0 ? smooth(-170.0, 110.0, player_gap) : 0.0);

  // 4. Local road clearance & upcoming curvature (precomputed in FunTrack)
  const f64 min_clrL = pn.minClrL, min_clrR = pn.minClrR;
  const f64 min_wallL = pn.minWallL, min_wallR = pn.minWallR;

  const f64 half_w = 0.5 * max(1.4, car_wid);
  const f64 my_len = max(4.2, car_len);
  const f64 my_wid = max(1.85, car_wid);
  const f64 limL = max(0.0, min(min_clrL - half_w - 0.80, min_wallL - half_w - 1.05));
  const f64 limR = max(0.0, min(min_clrR - half_w - 0.80, min_wallR - half_w - 1.05));

  const f64 k_now = mix(pn.k, pn1.k, best_u);
  const f64 land_t = 0.16 + 0.025 * entry_bias;
  const f64 land_m = max(5.0, v * land_t);
  const f64 k_land = avg_k(st.seg, land_m, land_m + max(10.0, v * 0.18));
  const f64 k_peak = max_k(st.seg, land_m, land_m + max(18.0, v * 0.34));
  const f64 k_exit = avg_k(st.seg, max(7.0, v * 0.12), max(16.0, v * 0.26));
  const f64 k_imm  = avg_k(st.seg, 0.0, max(8.0, v * 0.11));

  // Target corner speed ahead (lookahead for rare LMP hairpin brake & overspeed scrub)
  const int j_look_s = (st.seg + maxi(1, (int)((v * 0.30 + 10.0) * g_ftrk.inv_ds + 0.5))) % K;
  const int j_look_m = (st.seg + maxi(2, (int)((v * 0.55 + 16.0) * g_ftrk.inv_ds + 0.5))) % K;
  const f64 wet_v = 1.0 - 0.07 * wet;
  const f64 v_goal_near = min(g_ftrk.p[st.seg].v_goal, min(g_ftrk.p[j_look_s].v_goal, g_ftrk.p[j_look_m].v_goal)) * wet_v;
  const f64 v_turn_near = min(g_ftrk.p[st.seg].v_turn, g_ftrk.p[j_look_s].v_turn) * wet_v;

  // Next tight corner (R < 42 m), precomputed at track load
  const f64 scan_m = min(40.0 * g_ftrk.ds, max(10.0 * g_ftrk.ds, v * 1.5 + 30.0));
  const int next_tight_side = (pn.tight_dist <= scan_m) ? pn.tight_side : 0;
  const f64 next_tight_dist = (next_tight_side != 0) ? pn.tight_dist : 999.0;

  // 5. Traffic, slipstream & crowd awareness (single fast scan over CARS)
  struct NearCar {
    int idx;
    f64 s_loc;
    f64 n_rel;
    f64 oc_n;
    f64 speed;
    f64 ax;
    f64 eff_w;
    f64 o_len;
    bool is_player;
  };
  NearCar near[CARS];
  int n_near = 0;

  f64 clampL = limL, clampR = -limR;
  bool overlap_L = false, overlap_R = false;
  bool player_overlap_L = false, player_overlap_R = false;
  int blocker_k = -1;
  f64 best_block_s = 1e9;
  int tow_cand_k = -1;
  f64 best_tow_s = 1e9;
  int n_rivals = 0;

  for (int j = 0; j < CARS; j++) {
    if (j == slot || inputs[j].mode < 0.5 || cars[j].mass < 10.0) continue;
    n_rivals++;
    const SimCarState &oc = cars[j];
    if (abs(oc.pos.z - c.pos.z) > 4.5) continue;
    const f64 ds = wrap_s(oc.line_s - c.line_s, L);
    if (ds < -18.0 || ds > 115.0) continue;

    f64 s_loc, n_rel, oc_n;
    if (abs(ds) <= 22.0) {
      const f64 dx = oc.pos.x - c.pos.x, dy = oc.pos.y - c.pos.y;
      s_loc = dx * ptx + dy * pty;
      n_rel = dx * nx_l + dy * ny_l;
      oc_n = ey + n_rel;
    } else {
      s_loc = ds;
      const int o_seg = clampi((int)(mod_s(oc.line_s, L) * g_ftrk.inv_ds), 0, K - 1);
      oc_n = oc.line_side - g_ftrk.p[o_seg].d_opt;
      n_rel = oc_n - ey;
    }

    const f64 eff_w = my_wid + 0.15;
    const f64 o_len = 4.5;
    const bool is_pl = ((int)inputs[j].mode == 1);
    near[n_near] = { j, s_loc, n_rel, oc_n, oc.speed, oc.accel.x, eff_w, o_len, is_pl };

    // Side-by-side courtesy margin (extra care around player)
    const f64 sbs_pad = is_pl ? 1.15 : 0.78;
    if (abs(s_loc) < 0.5 * (my_len + o_len) + (is_pl ? 2.8 : 1.8)) {
      if (n_rel > 0.0 && n_rel < eff_w + 3.4) {
        overlap_L = true;
        if (is_pl) player_overlap_L = true;
        clampL = min(clampL, oc_n - (eff_w + sbs_pad));
      } else if (n_rel <= 0.0 && n_rel > -(eff_w + 3.4)) {
        overlap_R = true;
        if (is_pl) player_overlap_R = true;
        clampR = max(clampR, oc_n + (eff_w + sbs_pad));
      }
    }

    if (s_loc > 0.5 * my_len && s_loc < 105.0) {
      const f64 tol = (oc.speed < 0.55 * v || is_pl) ? (eff_w + 1.10) : (eff_w + 0.65);
      if (abs(n_rel) < tol && s_loc < best_block_s) {
        best_block_s = s_loc;
        blocker_k = n_near;
      }
      if (s_loc > 7.5 && s_loc < 27.0 && oc.speed > 22.0 && abs(n_rel) < 3.4 && s_loc < best_tow_s) {
        best_tow_s = s_loc;
        tow_cand_k = n_near;
      }
    }
    n_near++;
  }

  // 6. Desired lateral offset: personal spread, slipstream, overtaking & side-by-side safety
  f64 desired_side = 0.0;
  f64 v_traffic = 1e9;
  bool emergency_evade = false;
  const f64 straight_w = clamp(1.0 - max(abs(k_now), abs(k_land)) * 180.0, 0.0, 1.0);

  if (abs(inputs[slot].side) > 1e-4) {
    desired_side = clamp(inputs[slot].side - pn.d_opt, -limR, limL);
  } else {
    st.wander_phase += dt * (0.45 + 0.25 * (1.0 - skill));
    const f64 wander = 0.20 * (1.0 - 0.5 * skill) * sin(st.wander_phase);
    const f64 spread = (n_rivals > 0) ? (lane_bias * 1.45 * straight_w) : (lane_bias * 0.30 * straight_w);
    desired_side = clamp(wander + spread, -limR, limL);

    // Swing gently outside before a tight hairpin when not drifting and road is clear
    if (!st.fun_want_drift && next_tight_side != 0 && next_tight_dist < 105.0 && v > v_goal_near + 1.0 && blocker_k < 0) {
      const f64 avail_out = (next_tight_side > 0) ? (limR - 0.3) : (limL - 0.3);
      if (avail_out > 0.8) desired_side = clamp(-next_tight_side * min(avail_out, 3.0), -limR, limL);
    }

    // Hold grid column cleanly on initial launch unless dodging a burning-out / slow car
    if (st.launch_timer < 3.6 && n_rivals > 0 && straight_w > 0.5) {
      const f64 hw = 1.0 - smooth(2.2, 3.6, st.launch_timer);
      desired_side = mix(desired_side, clamp(ey, -limR, limL), hw);
    }

    // Helper: pick best passing side around target car `tk`
    auto pick_pass = [&](const NearCar &bl, f64 gap_pad, int &side_out) -> f64 {
      const f64 candL = bl.oc_n + bl.eff_w + gap_pad;
      const f64 candR = bl.oc_n - bl.eff_w - gap_pad;
      bool okL = !overlap_L && (candL <= limL + 0.35);
      bool okR = !overlap_R && (candR >= -(limR + 0.35));
      for (int k = 0; k < n_near; k++) {
        if (near[k].idx == bl.idx) continue;
        if (near[k].s_loc > -6.0 && near[k].s_loc < bl.s_loc + 16.0) {
          if (abs(near[k].oc_n - candL) < near[k].eff_w + 0.50) okL = false;
          if (abs(near[k].oc_n - candR) < near[k].eff_w + 0.50) okR = false;
        }
      }
      if (side_out > 0 && !okL) side_out = 0;
      if (side_out < 0 && !okR) side_out = 0;
      if (side_out == 0) {
        if (okL && okR) {
          if (abs(k_land) > 0.005) side_out = (k_land > 0.0) ? +1 : -1;
          else side_out = (limL - candL >= candR + limR) ? +1 : -1;
        } else if (okL) side_out = +1;
        else if (okR) side_out = -1;
      }
      if (side_out > 0 && okL) return clamp(candL, -limR, limL);
      if (side_out < 0 && okR) return clamp(candR, -limR, limL);
      return desired_side;
    };

    // Slipstream tuck & pull-out sling!
    const bool slung = (fo.boost > 0.0 && fo.boost_of == 5.0);
    if (!has_limit && !st.fun_want_drift && straight_w > 0.35 && v > 27.0) {
      if (slung || fo.tow > 0.72) {
        // Pull out crisply to sling past the car ahead!
        const int target_k = (blocker_k >= 0) ? blocker_k : tow_cand_k;
        if (target_k >= 0) {
          int ps = (st.fun_tow_side > 0.5) ? +1 : ((st.fun_tow_side < -0.5) ? -1 : st.fun_pass_side);
          desired_side = pick_pass(near[target_k], near[target_k].is_player ? 1.35 : 1.05, ps);
          if (ps != 0) {
            st.fun_tow_side = (f64)ps;
            st.fun_pass_side = ps;
            st.fun_pass_t = 1.6;
          }
        }
      } else if (tow_cand_k >= 0 && st.fun_pass_side == 0) {
        const NearCar &tc = near[tow_cand_k];
        const f64 closing = v - tc.speed;
        if (tc.s_loc > 10.0 && closing < 6.0) {
          desired_side = clamp(tc.oc_n, -limR, limL);
        }
      }
    }
    if (!slung && fo.tow < 0.20) st.fun_tow_side = 0.0;

    // Active overtaking & slow-car / burnout / player avoidance
    if (blocker_k >= 0) {
      const NearCar &bl = near[blocker_k];
      const f64 closing = v - bl.speed;
      const bool slow_obs = (bl.speed < max(7.0, 0.55 * v)) || (st.launch_timer > 0.4 && bl.speed < 4.5 && v > bl.speed + 2.0);
      const bool want_pass = slow_obs || slung || fo.tow > 0.70
        || (bl.is_player && ((closing > 0.25 && bl.s_loc < 50.0) || bl.s_loc < 28.0))
        || (closing > 0.6 && bl.s_loc < 38.0) || (bl.s_loc < 18.0);
      if (want_pass) {
        if (slow_obs && bl.s_loc < 85.0) emergency_evade = true;
        int ps = st.fun_pass_side;
        const f64 pad = slow_obs ? 1.45 : (bl.is_player ? 1.30 : 1.00);
        desired_side = pick_pass(bl, pad, ps);
        if (ps != 0) {
          st.fun_pass_side = ps;
          st.fun_pass_t = max(st.fun_pass_t, 1.4);
        }
      }
    } else if (st.fun_pass_side != 0 && st.fun_pass_t > 0.0) {
      // Hold committed passing lane until clear of car we pulled out around
      for (int k = 0; k < n_near; k++) {
        const NearCar &nk = near[k];
        if (nk.s_loc > -2.5 && nk.s_loc < 20.0 && abs(nk.n_rel) < nk.eff_w + 2.5) {
          const f64 hold = clamp(nk.oc_n + st.fun_pass_side * (nk.eff_w + 1.05), -limR, limL);
          if (st.fun_pass_side > 0) desired_side = max(desired_side, hold);
          else desired_side = min(desired_side, hold);
        }
      }
    }

    // Apply side-by-side safety clamps
    if (clampR <= clampL) desired_side = clamp(desired_side, clampR, clampL);
    else desired_side = clamp(0.5 * (clampL + clampR), -limR, limL);

    // Collision-avoidance speed ceiling (never plow into the back of the player or a stopped pile)
    const f64 a_safe = 11.5 * (1.0 - 0.15 * wet);
    for (int k = 0; k < n_near; k++) {
      const NearCar &nk = near[k];
      if (nk.s_loc <= 0.5 * my_len || nk.s_loc > 95.0) continue;
      const bool in_cur = (abs(nk.n_rel) < nk.eff_w + (nk.is_player ? 0.65 : 0.45));
      const bool in_tgt = (abs(nk.oc_n - desired_side) < nk.eff_w + (nk.is_player ? 0.55 : 0.40));
      const f64 v_ahead = max(0.0, nk.speed + min(0.0, nk.ax) * 0.30);
      const f64 dv_c = max(0.0, v - v_ahead);
      const f64 clear_d = 0.5 * (my_len + nk.o_len) + (nk.is_player ? 4.2 : 2.8) + 0.16 * dv_c;
      bool cant_clear = false;
      if (in_cur && dv_c > 4.0) {
        const f64 t_hit = max(0.05, (nk.s_loc - 0.5 * (my_len + nk.o_len)) / dv_c);
        const f64 lat_need = max(0.0, (nk.eff_w + 0.65) - abs(nk.n_rel));
        if (lat_need / 3.8 > t_hit * 0.85) cant_clear = true;
      }
      if (in_tgt || (in_cur && (nk.s_loc < clear_d || cant_clear))) {
        const bool launch_acc = (st.launch_timer < 4.0 && nk.ax > -1.0 && straight_w > 0.5 && nk.speed > 4.0);
        const f64 buf = launch_acc ? (1.4 + 0.08 * v) : ((nk.is_player ? 3.2 : 2.0) + 0.14 * v);
        const f64 gap = max(0.0, nk.s_loc - 0.5 * (my_len + nk.o_len) - buf);
        f64 v_allow = sqrt(max(0.0, v_ahead * v_ahead + 2.0 * a_safe * gap));
        if (nk.s_loc < 0.5 * (my_len + nk.o_len) + (nk.is_player ? 2.8 : 1.8) && in_cur) {
          v_allow = min(v_allow, max(0.0, v_ahead - 2.5));
        }
        v_traffic = min(v_traffic, v_allow);
      }
    }
  }

  // Smooth lateral target
  const f64 max_lat_v = emergency_evade ? 7.0 : ((v > 15.0) ? 4.2 : 2.4);
  st.side_target += clamp(desired_side - st.side_target, -max_lat_v * dt, max_lat_v * dt);

  // 7. Drift decision state machine (curvature-planned, esses, spark tiers, player safety)
  const f64 lat_land = (v * v * abs(k_land)) / G_ACC;
  const f64 lat_peak = (v * v * abs(k_peak)) / G_ACC;
  const f64 over_speed = v - v_goal_near;

  // Higher effort -> lower trigger threshold (drifts sweepers too); lower effort -> drifts only real corners
  const f64 lat_trig      = mix(2.55, 1.15, eff);
  const f64 k_trig        = mix(0.0085, 0.0036, eff);
  const f64 lat_peak_trig = mix(3.40, 1.80, eff);

  // Desired max spark tier (1 blue, 2 orange, 3 pink) from effort + per-driver spark patience
  const f64 tier_score = eff + 0.22 * (chg_pref - 0.5) + 0.20 * st.fun_rb;
  const int want_max_lv = (relax > 0.5) ? 1 : (tier_score > 0.72) ? 3 : ((tier_score > 0.38) ? 2 : 1);

  if (!st.fun_want_drift) {
    if (!has_limit && !in_burnout && st.launch_timer > 2.2 && v > 16.5 && c.off_road < 1.5 && st.fun_drift_cd <= 0.0) {
      int start_side = 0;
      if (lat_land > lat_trig && abs(k_land) > k_trig) {
        start_side = (k_land > 0.0) ? +1 : -1;
      } else if (lat_peak > lat_peak_trig && abs(k_land) > 0.0032 && k_land * k_peak > 0.0) {
        start_side = (k_peak > 0.0) ? +1 : -1;
      } else if (next_tight_side != 0 && over_speed > 3.5 && next_tight_dist < land_m + 18.0) {
        const f64 d_in = (next_tight_side > 0) ? (min_clrL - ey) : (min_clrR + ey);
        if (d_in > 4.2) start_side = next_tight_side;
      }
      // Do not initiate a drift directly into the player if alongside on the inside of a mild bend,
      // and ensure enough inside room so 0.9 g minimum drift pull never clips the inside edge on entry.
      if (start_side != 0) {
        const bool pl_in = (start_side > 0) ? player_overlap_L : player_overlap_R;
        if (pl_in && lat_land < 1.95) start_side = 0;
        const f64 d_in_now = (start_side > 0) ? (min_clrL - ey) : (min_clrR + ey);
        if (d_in_now < 2.35 && lat_land < 2.0) start_side = 0;
      }
      if (start_side != 0) {
        st.fun_want_drift = 1;
        st.fun_drift_side = start_side;
        st.fun_drift_t = 0.0;
      }
    }
  } else {
    st.fun_drift_t += dt;
    const f64 dsgn = (f64)st.fun_drift_side;
    const f64 same_exit = k_exit * dsgn;
    const f64 lat_exit = (v * v * max(0.0, same_exit)) / G_ACC;
    const f64 lat_imm  = (v * v * max(0.0, k_imm * dsgn)) / G_ACC;
    const f64 d_in = (st.fun_drift_side > 0) ? (min_clrL - ey) : (min_clrR + ey);
    const f64 v_in = v_lat * dsgn;

    if (has_limit || v < 12.0) {
      st.fun_want_drift = 0;
      st.fun_drift_cd = 0.25;
    } else if (st.fun_drift_t > 0.30) {
      // Aborted by physics (wall hit, airborne, low speed)
      if (st.fun_drift_t > 0.36 && fo.drift == 0.0 && fo.hop == 0.0) {
        st.fun_want_drift = 0;
        st.fun_drift_cd = 0.08;
      }
      // Left-right-left ess transition: release promptly with tiny cooldown so opposite hop chains immediately
      else if (same_exit < -0.0028 && k_imm * dsgn < 0.007) {
        st.fun_want_drift = 0;
        st.fun_drift_cd = 0.05;
      } else if (same_exit < -0.0075 && k_imm * dsgn < 0.015) {
        st.fun_want_drift = 0;
        st.fun_drift_cd = 0.05;
      }
      // Inside kerb safety release ONLY when corner is already opening out
      else if (d_in < 1.35 && v_in > 1.2 && lat_imm < 1.05 && lat_exit < 1.05) {
        st.fun_want_drift = 0;
        st.fun_drift_cd = 0.14;
      }
      // Corner exit onto straight -> release only once the bend actually opens so boost goes down the straight!
      else {
        const int lv_now = (int)(fo.level + 0.5);
        const f64 next_thr = (lv_now == 0) ? 0.60 : ((lv_now == 1) ? 1.20 : 2.00);
        const f64 rem_chg = next_thr - fo.charge;
        const bool hold_for_tier = (lv_now < want_max_lv) && (rem_chg > 0.0 && rem_chg < mix(0.06, 0.24, eff * chg_pref))
          && (d_in > 2.5) && (abs(err_vel_h) < 0.25) && (same_exit > -0.0015);
        const f64 exit_g = mix(0.95, 0.78, eff);
        const bool hit_cap_exit = (lv_now >= want_max_lv) && (lat_exit < 1.05 && lat_imm < 1.25);
        if (hit_cap_exit || (!hold_for_tier && lat_exit < exit_g && lat_imm < exit_g + 0.25)) {
          st.fun_want_drift = 0;
          st.fun_drift_cd = 0.14;
        }
      }
    }
  }

  // 8. Steering & stick output
  const f64 surf_scale = (1.0 - 0.08 * wet) * (1.0 - 0.12 * clamp(c.off_road * 0.25, 0.0, 1.0));
  if (st.fun_want_drift) {
    const f64 dsgn = (f64)st.fun_drift_side;
    out.drift = 1.0;
    if (st.fun_drift_t < 0.10 || (fo.hop > 0.001 && fo.drift == 0.0)) {
      // During hop initiation, hold stick into the bend so drift.cpp locks side cleanly
      st.fun_stick = dsgn * 0.75;
      out.stick = st.fun_stick;
      out.steer = 0.0;
    } else {
      // Personal drift depth (+ wider for lower effort / rubber-band ahead) + traffic clamp
      const f64 depth_off = -dsgn * (0.45 * depth_bias + 0.85 * (1.0 - eff));
      f64 y_tgt = clamp(st.side_target + depth_off, -limR, limL);
      if (clampR <= clampL) y_tgt = clamp(y_tgt, clampR, clampL);
      // Avoid drifting into a player directly ahead in the corner
      if (blocker_k >= 0 && near[blocker_k].is_player && near[blocker_k].s_loc < 20.0) {
        const NearCar &pl = near[blocker_k];
        if (abs(pl.oc_n - y_tgt) < pl.eff_w + 1.1) {
          const f64 altL = pl.oc_n + pl.eff_w + 1.25, altR = pl.oc_n - pl.eff_w - 1.25;
          if (altL <= limL && (!overlap_L) && (limL - altL >= altR + limR || altR < -limR)) y_tgt = altL;
          else if (altR >= -limR && !overlap_R) y_tgt = altR;
        }
      }

      // Feedforward curvature + lateral PD control mapped through exact inverse of drift_lat_accel
      const f64 d_ff = clamp(v * 0.10, 4.0, 14.0);
      const f64 k_ff_avg = avg_k(st.seg, d_ff, d_ff + max(8.0, v * 0.15));
      const f64 k_ff_pk  = max_k(st.seg, d_ff, d_ff + max(14.0, v * 0.24));
      const f64 k_ff = (k_ff_avg * k_ff_pk > 0.0 && abs(k_ff_pk) > abs(k_ff_avg))
        ? ((k_ff_avg >= 0.0 ? 1.0 : -1.0) * max(abs(k_ff_avg), 0.85 * abs(k_ff_pk)))
        : k_ff_avg;

      const f64 a_ff = v * v * k_ff;
      const f64 err_y = clamp(y_tgt - ey, -4.5, 4.5);
      const f64 a_fb = 2.40 * err_y - 2.95 * v_lat;
      f64 a_want_g = ((a_ff + a_fb) * dsgn) / max(1.0, G_ACC * surf_scale);

      const f64 d_in  = (st.fun_drift_side > 0) ? (min_clrL - ey) : (min_clrR + ey);
      const f64 d_out = (st.fun_drift_side > 0) ? (min_clrR + ey) : (min_clrL - ey);
      const f64 v_in = v_lat * dsgn;
      const f64 d_in_fut  = d_in  - max(0.0, v_in) * 0.22;
      const f64 d_out_fut = d_out + min(0.0, v_in) * 0.22;

      // Scrub speed in tight hairpins on full gas when plenty of inside room exists
      if (over_speed > 2.0 && d_in > 3.0 && d_in_fut > 2.8 && err_vel_h * dsgn < 0.16) {
        a_want_g = max(a_want_g, 5.85);
      }
      // Hard road-edge guard keeps rivals off grass & walls
      if (d_out_fut < 2.3 && v_in < 3.5) a_want_g += (2.3 - d_out_fut) * 2.5;
      if (d_in_fut  < 2.4 && v_in > -3.5) a_want_g -= (2.4 - d_in_fut) * 2.8;

      f64 s_in = invert_drift_g(a_want_g);
      // High-effort drivers lean slightly further into the bend for 100% spark charge when safe
      if (eff > 0.55 && s_in > 0.32 && s_in < 0.55 && d_in_fut > 2.9 && (int)(fo.level + 0.5) < want_max_lv) {
        s_in = min(0.56, s_in + 0.20 * eff);
      }
      // Lower-effort / ahead-of-player drivers hold slightly wider drifts (charges slower -> fewer/lower boosts)
      if (eff < 0.55 && d_out_fut > 3.0) {
        s_in = max(-0.85, s_in - 0.28 * (0.55 - eff));
      }

      const f64 tgt_stick = clamp(s_in * dsgn, -1.0, 1.0);
      st.fun_stick += clamp(tgt_stick - st.fun_stick, -14.0 * dt, 14.0 * dt);
      out.stick = st.fun_stick;
      out.steer = st.fun_stick;
      st.steer_prev = out.steer;
    }
  } else {
    out.drift = 0.0;
    // Direct front-tyre slip-angle control: front wheels align with axle velocity (`way`) + exact slip for a_cmd
    const f64 d_prev = clamp(v * 0.14, 4.0, 18.0);
    const int j_prev = (st.seg + maxi(1, (int)(d_prev * g_ftrk.inv_ds + 0.5))) % K;
    const f64 psi_prev = g_ftrk.p[j_prev].heading;
    const f64 k_prev = g_ftrk.p[j_prev].k;

    const f64 vel_w = smooth(1.5, 6.0, v);
    const f64 psi_eff = wrap_pi(car_h + vel_w * wrap_pi(vel_h - car_h));
    const f64 e_psi = wrap_pi(psi_prev - psi_eff);
    const f64 err_y = clamp(st.side_target - ey, -12.0, 12.0);
    const f64 lock_rad = max(0.25, car_lock);

    f64 steer_raw = 0.0;
    if (c.speed_own.x > 6.0) {
      const f64 a_ff = v * v * k_prev;
      const f64 kp_y = (c.off_road >= 1.5) ? 3.2 : 2.1;
      const f64 kd_y = 2.6;
      const f64 a_fb = kp_y * err_y - kd_y * v_lat;
      const f64 a_cmd = a_ff + a_fb;
      const f64 a_max_lat = G_ACC * 2.05 * (1.0 - 0.18 * wet) * (c.off_road >= 2.0 ? 0.80 : 1.0);
      const f64 frac = clamp(a_cmd / max(4.0, a_max_lat), -1.0, 1.0);
      const f64 way = atan2(c.speed_own.y + 0.5 * car_wb * c.omega_own.z, c.speed_own.x);
      const f64 max_a = (c.off_road >= 2.0) ? 0.19 : mix(0.155, 0.125, wet);
      const f64 delta_rad = way + frac * max_a;
      steer_raw = clamp(delta_rad / lock_rad, -1.0, 1.0);
    } else {
      const f64 delta_rad = car_wb * k_prev + 0.90 * e_psi + 0.65 * atan2(2.5 * err_y, v + 3.0);
      steer_raw = clamp(delta_rad / lock_rad, -1.0, 1.0);
    }

    const f64 steer_cmd = clamp(steer_raw, st.steer_prev - 8.5 * dt, st.steer_prev + 8.5 * dt);
    st.steer_prev = steer_cmd;
    st.fun_stick = steer_cmd;
    out.steer = steer_cmd;
    out.stick = steer_cmd;
  }

  // 9. Longitudinal control (full gas on straights & most corners; rare LMP hairpin tap; strict pit/traffic limit)
  f64 u_thr = 1.0, u_brk = 0.0;

  if (has_limit) {
    // Pit lane / post-finish cruise: smooth speed regulation
    const f64 v_lim = max(0.0, inputs[slot].speed_limit - 0.35);
    const f64 v_tgt = min(v_lim, min(v_turn_near, v_traffic));
    const f64 dv = v_tgt - v;
    if (dv >= -0.3) {
      u_thr = clamp(0.15 + dv * 0.65, 0.0, 0.85);
      u_brk = 0.0;
    } else {
      u_thr = 0.0;
      u_brk = clamp((-dv) * 0.22, 0.0, 0.85);
    }
  } else {
    // Full gas on straights; pace-scaled corner commitment & rare emergency brake for fast LMP hairpins
    const f64 corner_scale = mix(0.80, 1.06, eff) * (1.0 - 0.14 * relax);
    const f64 v_corner_cap = v_goal_near * corner_scale;
    const f64 over_c = v - v_corner_cap;

    const f64 brk_on  = mix(7.5, 14.0, eff);
    const f64 brk_off = 3.8;
    if (!st.fun_braking && over_c > brk_on) st.fun_braking = 1;
    else if (st.fun_braking && over_c < brk_off) st.fun_braking = 0;

    if (st.fun_braking) {
      u_thr = 0.0;
      u_brk = clamp((over_c - brk_off) / 13.0, 0.20, 0.92);
    } else if (st.fun_want_drift && eff < 0.45 && over_c > 0.0) {
      // Lower-effort / ahead-of-player drivers ease slightly inside bends instead of holding 100% flat-out
      u_thr = clamp(1.0 - (0.45 - eff) * 0.75 * smooth(0.0, 4.5, over_c), 0.48, 1.0);
    } else if (!st.fun_want_drift && abs(k_now) > 0.005 && v > v_turn_near * mix(0.88, 1.14, eff)) {
      // Mild lift ONLY if actually inside a bend without drifting (never on straights!)
      const f64 ov_nd = v - v_turn_near * mix(0.88, 1.14, eff);
      u_thr = clamp(1.0 - ov_nd * 0.12, 0.28, 1.0);
    }

    // Off-road recovery lift (avoid blasting full speed into outer barrier when 3+ wheels in gravel)
    if (c.off_road >= 3.0 && v > 28.0) {
      u_thr = min(u_thr, 0.50);
    }

    if (relax > 0.0 && st.launch_timer > 6.0) u_thr = min(u_thr, 1.0 - 0.45 * relax);

    // Traffic avoidance speed limit
    if (v > v_traffic + 0.5) {
      const f64 dv = v - v_traffic;
      u_thr = 0.0;
      u_brk = max(u_brk, clamp(dv * 0.18, 0.10, 0.95));
    } else if (v > v_traffic - 1.5) {
      u_thr = min(u_thr, clamp((v_traffic + 0.5 - v) * 0.5, 0.0, 1.0));
    }
  }

  out.throttle = clamp(u_thr, 0.0, 1.0);
  out.brake    = clamp(u_brk, 0.0, 1.0);
  out.gear     = max(1.0, (f64)(c.gear > 0.5 ? floor(c.gear + 0.5) : 1.0));
}
