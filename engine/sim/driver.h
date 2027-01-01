#pragma once
// In-module AI race driver state (pointer-free POD embedded inside SimWorld for bit-exact save/restore).
#include "math.h"

struct SimDriverState {
  int seg;               // cached station index on precomputed racing line
  int gear_cmd;          // last commanded gear (-1..gears)
  int overtake_side;     // -1 right, 0 none, +1 left
  int recovery_phase;    // 0 normal, 1 reverse out, 2 rejoin turn
  int tick;              // 120 Hz step counter
  int init;              // 1 once initialized

  f64 steer_prev;        // previous steering wheel output [-1..1]
  f64 thr_prev;          // previous throttle output [0..1]
  f64 brk_prev;          // previous brake output [0..1]
  f64 clutch_prev;       // previous clutch output [0..1] for smooth engagement
  f64 shift_cd;          // cooldown timer after a gear shift [s]
  f64 water_side;       // preference on an open straight
  f64 side_target;       // smoothed lateral offset from racing line [m]
  f64 side_vel;          // rate of change of side_target [m/s]
  f64 overtake_timer;    // hysteresis timer for committed passing lane [s]
  f64 stuck_timer;       // time spent near standstill after race start [s]
  f64 recovery_timer;    // countdown for active recovery manoeuvre [s]
  f64 grip_est;          // smoothed live tyre/surface grip scale (1 = nominal dry warm)
  f64 brk_eff_est;       // adapted braking-efficiency scale (learns rear-bias limit / cold discs / fade)
  f64 kus_est;           // gently adapted understeer gradient [rad/(m/s^2)]
  f64 wander_phase;      // deterministic low-frequency apex imprecision phase (lower skill)
  f64 style_side;        // deterministic per-slot straight/entry lane bias [m]
  f64 style_pace;        // deterministic per-slot slight corner-vs-brake style offset
  f64 launch_timer;      // time since placement/start [s]
  f64 look_clear_timer;  // safety hold before rejoining into oncoming traffic [s]
  // Per-rival character (fixed by slot + seed; active in realistic mode only)
  f64 trait_pace;        // [-1..1] natural raw pace offset
  f64 trait_steady;      // [0..1]  consistency & composure under pressure
  f64 trait_courage;     // [0..1]  overtaking boldness & defensive resolve
  f64 trait_tyre;        // [0..1]  feeling for tyres & brakes
  f64 trait_rain;        // [0..1]  feeling for rain & wet lines
  f64 trait_line;        // [-1..1] personal cornering/apex line preference
};
