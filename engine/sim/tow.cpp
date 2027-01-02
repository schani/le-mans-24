// Bananas: the slipstream that slings, and the start. See fun.h.
#include "fun.h"

static constexpr f64 TOW_MIN_SPEED = 100.0 / 3.6; // 100 km/h
static constexpr f64 TOW_MAX_GAP   = 25.0;        // bumper-to-bumper m behind car ahead
static constexpr f64 TOW_FILL_TIME = 1.2;         // seconds to fill from 0 to 1
static constexpr f64 TOW_DRAIN_TIME = 0.6;        // seconds to empty when leaving (2x faster)
static constexpr f64 TOW_BOOST_SEC = 1.2;         // slipstream sling boost duration
static constexpr f64 TOW_BOOST_GAIN = 0.14;       // share of top speed on top

void tow_new(FunState &f) {
  f.tow = {};
  f.tow.tow_car = -1.0;
  f.tow.press_at = -1.0;
}

void start_controls(int, const CarDef &, CarState &, FunState &, SimInput &) {}

void tow_controls(int slot, const CarDef &def, CarState &c, FunState &f, SimInput &) {
  TowState &t = f.tow;
  if (t.tow_lock > 0.5) {
    if (f.boost.left <= 0.0) {
      t.tow_lock = 0.0;
    } else {
      t.tow = 0.0;
      t.tow_car = -1.0;
      return;
    }
  }

  const M3 m = axes(c.q);
  const f64 v_fwd = dot(c.vel, m.x);
  if (v_fwd < TOW_MIN_SPEED || m.z.z < 0.75) {
    t.tow = max(0.0, t.tow - STEP / TOW_DRAIN_TIME);
    t.tow_car = -1.0;
    return;
  }

  const SimInput *inps = sim_inputs();
  const f64 half_i = 0.5 * (def.spec.box_max.x - def.spec.box_min.x);
  const f64 dy_lim = t.tow > 0.5 ? 2.3 : 2.0; // slightly wider once half-charged so the player can pull out to aim
  int best_j = -1;
  f64 best_gap = 1e9, best_dy = 0.0;

  for (int j = 0; j < CARS; j++) {
    if (j == slot) continue;
    const CarDef *dj = car_def_at(j);
    if (!dj) continue;
    const CarState &cj = fun_car(j);
    if (!cj.active || inps[j].mode < 0.5) continue;
    const V3 dp = cj.pos - c.pos;
    if (abs(dp.x) + abs(dp.y) > 40.0 || abs(dp.z) > 4.0) continue;
    const M3 mj = axes(cj.q);
    if (dot(m.x, mj.x) < 0.70) continue;
    if (dot(cj.vel, mj.x) < 20.0) continue;
    const f64 half_j = 0.5 * (dj->spec.box_max.x - dj->spec.box_min.x);
    const f64 gap = dot(dp, mj.x) - (half_i + half_j);
    if (gap < -0.5 || gap > TOW_MAX_GAP) continue;
    const f64 dy = abs(dot(dp, mj.y));
    if (dy > dy_lim) continue;
    if (gap < best_gap) {
      best_gap = gap;
      best_dy = dy;
      best_j = j;
    }
  }

  if (best_j >= 0) {
    t.tow_car = (f64)best_j;
    const f64 edge_f = mix(1.0, 0.85, smooth(1.6, dy_lim, best_dy)) * mix(1.0, 0.90, smooth(20.0, TOW_MAX_GAP, best_gap));
    t.tow = min(1.0, t.tow + (STEP / TOW_FILL_TIME) * edge_f);
    if (t.tow >= 1.0) {
      fun_boost(f, 5, TOW_BOOST_SEC + STEP, TOW_BOOST_GAIN);
      t.tow_lock = 1.0;
    }
  } else {
    t.tow_car = -1.0;
    t.tow = max(0.0, t.tow - STEP / TOW_DRAIN_TIME);
  }
}

void tow_after(int, CarState &, FunState &f, SimFun &o) {
  o.tow = f.tow.tow;
  o.tow_car = f.tow.tow_car;
  if (o.bounce == 0.0) { o.bounce_x = 0.0; o.bounce_y = 0.0; }
}
