// Bananas: calls the parts in their order, and keeps the boosts. See fun.h.
#include "fun.h"

void fun_new(int slot) {
  FunState &f = fun_state(slot);
  f = {}; fun_out(slot) = {}; fun_out(slot).tow_car = -1;
  const CarDef *def = car_def_at(slot);
  if (!def || !sim_fun()) return;
  drift_new(*def, fun_car(slot), f); tow_new(f); jelly_new(f);
}

void fun_boost(FunState &f, int of, f64 seconds, f64 gain) {
  if (seconds <= 0.0 || gain <= 0.0) return;
  if (f.boost.left * f.boost.gain > seconds * gain) return;
  f.boost = {seconds, seconds, gain, (f64)of};
}

void fun_controls(int slot, SimInput &in) {
  const CarDef &def = *car_def_at(slot); CarState &c = fun_car(slot); FunState &f = fun_state(slot);
  start_controls(slot, def, c, f, in);
  tow_controls(slot, def, c, f, in);
  drift_controls(def, c, f, in);
}

void fun_forces(const CarDef &def, CarState &c, const SimInput &in, FunForces to) { drift_forces(def, c, fun_state(fun_slot(c)), in, to); }

void fun_after(int slot, const SimInput &in) {
  const CarDef &def = *car_def_at(slot); CarState &c = fun_car(slot); FunState &f = fun_state(slot); SimFun &o = fun_out(slot);
  f.boost.left = max(0.0, f.boost.left - STEP);
  o.boost = f.boost.left; o.boost_of = f.boost.left > 0.0 ? f.boost.of : 0.0; o.push = f.boost.left > 0.0 ? 1.0 : 0.0;
  drift_after(def, c, f, in, o); tow_after(slot, c, f, o); jelly_after(def, c, f, o);
}
