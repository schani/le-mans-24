// Bananas: the slipstream that slings, and the start. See fun.h.
#include "fun.h"

static constexpr f64 TOW_MIN_SPEED = 100.0 / 3.6; // 100 km/h
static constexpr f64 TOW_MAX_GAP   = 25.0;        // bumper-to-bumper m behind car ahead
static constexpr f64 TOW_FILL_TIME = 1.2;         // seconds to fill from 0 to 1
static constexpr f64 TOW_DRAIN_TIME = 0.6;        // seconds to empty when leaving (2x faster)
static constexpr f64 TOW_BOOST_SEC = 1.2;         // slipstream sling boost duration
static constexpr f64 TOW_BOOST_GAIN = 0.14;       // share of top speed on top

// Rocket start: 3 red lights come on at 3.10 s, 2.07 s and 1.03 s before green.
// Best press is 0.95 s before green (right as/just after the 3rd red light comes on),
// boost window is +/-0.35 s ([0.60, 1.30] s), much too early (> 1.30 s held to green) spins wheels for 0.8 s.
static constexpr f64 LIGHT_BEST    = 0.95;
static constexpr f64 LIGHT_HALF    = 0.35;
static constexpr f64 START_BURN_S  = 0.80;
static constexpr f64 START_HOLD_S  = 0.55;

static f64 ai_start_quality(int slot) {
  // Deterministic per-slot opponent start quality: >0 boost quality, 0 normal, -1 too-early burnout
  static constexpr f64 tbl[24] = {
    0.75, 0.92, 0.45, 0.00, 0.85, -1.0, 0.60, 0.30,
    0.95, 0.50, 0.00, 0.80, -1.0, 0.65, 0.35, 0.88,
    0.20, 0.70, 0.00, -1.0, 0.90, 0.55, 0.40, 0.78
  };
  const int idx = ((slot % 24) + 24) % 24;
  return tbl[idx];
}

void tow_new(FunState &f) {
  f.tow = {};
  f.tow.tow_car = -1.0;
  f.tow.press_at = -1.0;
}

void start_controls(int slot, const CarDef &def, CarState &c, FunState &f, SimInput &in) {
  TowState &t = f.tow;
  const bool is_ai = (in.mode > 2.5) || (in.skill > 0.05);

  if (in.lights > 0.0) {
    if (!is_ai) {
      if (in.throttle >= 0.25) {
        if (t.gas_held < 0.5) {
          t.gas_held = 1.0;
          t.press_at = in.lights;
        }
      } else if (in.throttle < 0.15) {
        t.gas_held = 0.0;
        t.press_at = -1.0;
      }
    } else {
      // Let opponents rev audibly according to their deterministic start quality while held on the grid
      const f64 q = ai_start_quality(slot);
      if (q < 0.0 && in.lights < 2.1) in.throttle = 0.95;
      else if (q > 0.0 && in.lights < LIGHT_BEST + 0.1) in.throttle = 0.85;
    }
    t.prev_lights = in.lights;
    return;
  }

  // Exact transition from countdown (lights > 0) to green (lights == 0)
  if (t.prev_lights > 0.0) {
    t.prev_lights = 0.0;
    f64 q = 0.0;
    if (is_ai) {
      q = ai_start_quality(slot);
    } else if (t.gas_held > 0.5 && t.press_at > 0.0 && in.throttle >= 0.15) {
      if (t.press_at > LIGHT_BEST + LIGHT_HALF) {
        q = -1.0;
      } else if (t.press_at >= LIGHT_BEST - LIGHT_HALF) {
        const f64 u = (t.press_at - LIGHT_BEST) / LIGHT_HALF;
        const f64 shape = max(0.0, 1.0 - u * u);
        q = 0.15 + 0.85 * shape;
      }
    }
    t.gas_held = 0.0;
    t.press_at = -1.0;

    if (q > 0.0) {
      const f64 shape = clamp((q - 0.15) / 0.85, 0.0, 1.0);
      const f64 dur = 0.6 + 1.2 * shape;
      fun_boost(f, 4, dur + STEP, 0.15);
      t.start_val = q;
      t.start_t = START_HOLD_S;
      if (c.gear == 0) {
        c.gear = 1; c.target_gear = 1; c.shift_phase = 0; c.shift_timer = 0.0;
      }
      // Prime turbo and keep revs in the clutch bite band for an instant clean launch
      const f64 w_launch = 0.56 * def.spec.rpm_redline * (PI / 30.0);
      c.engine_omega = clamp(c.engine_omega, w_launch * 0.85, w_launch * 1.05);
      if (def.spec.turbo_max_boost > 0.0) c.boost = max(c.boost, def.spec.turbo_max_boost * 0.9);
    } else if (q < 0.0) {
      t.start_val = -1.0;
      t.start_t = START_BURN_S;
      if (c.gear == 0) {
        c.gear = 1; c.target_gear = 1; c.shift_phase = 0; c.shift_timer = 0.0;
      }
    } else {
      t.start_val = 0.0;
      t.start_t = 0.0;
    }
  }

  // Active post-green launch (clean grip) or too-early burnout (0.8 s wheelspin & smoke while creeping)
  if (t.start_t > 0.0) {
    t.start_t = max(0.0, t.start_t - STEP);
    const M3 m = axes(c.q);
    const f64 v_fwd = dot(c.vel, m.x);
    const int i0 = (def.spec.drive_layout == DRIVE_FWD || def.spec.drive_layout == DRIVE_AWD) ? 0 : 2;
    const int i1 = (def.spec.drive_layout == DRIVE_FWD) ? 2 : 4;

    if (t.start_val > 0.0) {
      // Rocket launch: peak-grip traction without wheelspin or bogging
      if (in.gear < 0.5) in.gear = 1.0;
      in.tc = 1.0;
      in.handbrake = 0.0;
      if (in.brake < 0.3) in.brake = 0.0;
      for (int w = i0; w < i1; w++) {
        const f64 r = max(0.15, def.spec.axle[w >> 1].hub_z0);
        const f64 max_w = (max(0.0, v_fwd) * 1.08 + 0.95) / r;
        if (c.spin[w] > max_w) c.spin[w] = max_w;
      }
    } else if (t.start_val < 0.0) {
      // Much too early: driven wheels spin and smoke while the car creeps for 0.8 s
      in.tc = 0.0;
      in.auto_gear = 0.0;
      in.gear = 1.0;
      in.throttle = max(in.throttle, 0.95);
      in.brake = 0.0;
      in.handbrake = 0.0;
      const f64 w_rev = 0.84 * def.spec.rpm_redline * (PI / 30.0);
      if (c.engine_omega < w_rev) c.engine_omega = mix(c.engine_omega, w_rev, 0.35);
      for (int w = i0; w < i1; w++) {
        const f64 r = max(0.15, def.spec.axle[w >> 1].hub_z0);
        const f64 spin_tgt = (max(0.0, v_fwd) + 15.0) / r;
        c.spin[w] = max(c.spin[w], spin_tgt);
      }
      // Keep car creeping slowly (~2.5-3.5 m/s) during the burnout
      const f64 v_cap = 3.2;
      if (v_fwd > v_cap) {
        c.vel -= m.x * ((v_fwd - v_cap) * 0.45);
      }
      if (t.start_t <= 0.0) t.start_val = 0.0;
    }
  }
}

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
  if (f.tow.start_val < 0.0) {
    o.start = f.tow.start_t > 0.0 ? -1.0 : 0.0;
  } else if (f.tow.start_val > 0.0) {
    o.start = (f.boost.left > 0.0 && f.boost.of == 4.0) ? f.tow.start_val : 0.0;
    if (o.start == 0.0 && f.tow.start_t <= 0.0) f.tow.start_val = 0.0;
  } else {
    o.start = 0.0;
  }
  if (o.bounce == 0.0) { o.bounce_x = 0.0; o.bounce_y = 0.0; }
}
