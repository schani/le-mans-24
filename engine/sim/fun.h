#pragma once
// Bananas (SimWeather.style 2): arcade cars that hop, drift, get boosts, bounce and wobble. Nothing in here runs for the other styles, and they stay as they are, bit for bit.
// Each part has a file and a state of its own; fun.cpp calls them in this order, for every simulated car:
//   once in a step, before the controls     start_controls, tow_controls, drift_controls   may change the driver's orders (a copy for this step)
//   in every finer step, on top of arcade   drift_forces                                   sees and may replace what tyres and air do to the body
//   once in a step, at its end              drift_after, tow_after, jelly_after            fill in SimFun for the outside
// What changes lies in FunState, without pointers: it is saved and restored with the world.
#include "car.h"
static inline bool sim_fun() { return sim_weather.style > 1.5; }

struct DriftState { // drift.cpp: hop, drift, sparks and boost state (24 f64s)
  f64 phase, side, want_side, prev_btn;
  f64 hop_t, hop_h, hop_cd, air_time;
  f64 blend, exit_t, exit_lat, s_filt;
  f64 angle, charge, level, boost_push;
  f64 v_top, v_gear_max, shift_cd, spare[5];
};
struct TowState { // tow.cpp & contact.cpp: slipstream, start and bounce recovery
  f64 tow, tow_car, tow_lock;            // slipstream charge 0..1, car ahead (-1 none), 1 until sling boost ends
  f64 prev_lights, gas_held, press_at;   // countdown tracking: last lights, gas held flag, lights when gas pressed (-1 none)
  f64 start_val, start_t;                // start result (0, 0..1, -1) and remaining launch/burnout timer (s)
  f64 bounce_t, stuck_t, pad[2];         // post-bounce align timer (s), stuck timer (s), spare
};
struct JellyState {
  f64 roll, pitch, heave, sway, surge, squash;
  f64 v_roll, v_pitch, v_heave, v_sway, v_surge, v_squash;
  f64 acc_x, acc_y, acc_z;
  f64 prev_hop, prev_hop_v, prev_push, air_time, trav_base, init;
  f64 pad[3];
};   // jelly.cpp
struct Boost { f64 left, whole, gain, of; }; // seconds left and in all; share of top speed on top; SimFun.boost_of
struct FunState { DriftState drift; TowState tow; JellyState jelly; Boost boost; };

struct FunForces { const M3 &m; V3 (&tyre)[WHEELS]; V3 &F, &M; f64 h; }; // the car's axes; what each tyre does to the car, and the sums of all forces and moments about the centre of mass, in the car's axes: still to be changed here. F.x and F.y act on the whole mass, F.z on the sprung one

// fun.cpp
void fun_new(int slot);                                                                // sim_car(), sim_place()
void fun_controls(int slot, SimInput &in);                                             // in: the copy for this step
void fun_forces(const CarDef &, CarState &, const SimInput &, FunForces);
void fun_after(int slot, const SimInput &in);
void fun_boost(FunState &, int of, f64 seconds, f64 gain);                             // starts one, unless a better one is running
FunState &fun_state(int slot); SimFun &fun_out(int slot); int fun_slot(const CarState &); // world.cpp
CarState &fun_car(int slot); const SimCarState *fun_cars();                            // all CARS as they were at the end of the last step

// drift.cpp: hop, drift, sparks; and what a boost does to the car
void drift_new(const CarDef &, CarState &, FunState &); void drift_controls(const CarDef &, CarState &, FunState &, SimInput &); void drift_forces(const CarDef &, CarState &, FunState &, const SimInput &, FunForces &); void drift_after(const CarDef &, CarState &, FunState &, const SimInput &, SimFun &);
// tow.cpp: slipstream, start
void tow_new(FunState &); void start_controls(int slot, const CarDef &, CarState &, FunState &, SimInput &); void tow_controls(int slot, const CarDef &, CarState &, FunState &, SimInput &); void tow_after(int slot, CarState &, FunState &, SimFun &);
// jelly.cpp: how the body wobbles on a car that drives as precisely as ever
void jelly_new(FunState &); void jelly_after(const CarDef &, CarState &, FunState &, SimFun &);
