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
  // Delayed grip perception & wind/gust feel (realistic mode; never reads wheel.grip or wind)
  f64 grip_raw;          // instantaneous grip inferred from car motion (slip/accel)
  f64 lat_trim;          // steady lateral disturbance steering trim (crosswinds)
  f64 gust_feel;         // [0..1] perceived high-speed aero/gust disturbance
  f64 aero_feel;         // perceived aero ratio (v_air/v)^2 from straight-line pull/braking
  f64 wet_vis;           // smoothed visual road wetness prior [0..1]
  f64 rub_vis;           // smoothed visual road rubber level [0..1]
  // Stint thermal/wear management (realistic mode)
  f64 tyre_manage;       // [0..1] tyre heat/wear/blister conservation level
  f64 brk_manage;        // [0..1] brake temperature lift-and-coast level
  // Human mistakes & catches (realistic mode; deterministic PRNG inside SimWorld)
  uint32_t rng;          // xorshift32 state
  int mistake_kind;      // 0 none, 1 brake late, 2 lock wheel, 3 run wide, 4 miss gear
  f64 mistake_timer;     // remaining time in active mistake [s]
  f64 mistake_dur;       // initial duration of active mistake [s]
  f64 mistake_cd;        // cooldown between mistakes [s]
  f64 mistake_mag;       // intensity/offset of current mistake
  f64 pressure;          // [0..1] rival battle pressure
  // Racecraft defence state (realistic mode: FIA one-move rule, never under braking)
  int defend_state;      // 0 ready, 1 holding one defensive move, 2 corner cooldown
  f64 defend_side;       // lateral offset of defensive move [m]
  f64 defend_timer;      // remaining time in current defence phase [s]
  // Bananas mode (style 2) rival state (zeroed and untouched in styles 0 and 1)
  int fun_want_drift;    // 1 while holding drift button
  int fun_drift_side;    // -1 right, 0 none, +1 left
  int fun_pass_side;     // -1 right, 0 none, +1 left committed pass lane
  int fun_braking;       // 1 during rare emergency hairpin brake
  f64 fun_drift_t;       // time since drift press [s]
  f64 fun_drift_cd;      // cooldown before next drift [s]
  f64 fun_stick;         // smoothed stick output [-1..1]
  f64 fun_pass_t;        // remaining pass commitment timer [s]
  f64 fun_rb;            // smoothed rubber-band effort [-1 easier .. +1 harder]
  f64 fun_tow_side;      // committed slipstream pull-out side (-1, 0, +1)
};
