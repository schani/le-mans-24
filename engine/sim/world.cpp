// World stepping, external C API, event log, complete pointer-free save/restore block.
#include "fun.h"

SimWeather sim_weather;

static CarDef defs[CARS];
// (what bananas add lies behind the rest of the world, and is saved with it)
static struct FunWorld { SimWorld world; FunState state[CARS]; SimFun out[CARS]; } all;
static SimWorld &world = all.world;

OUTSIDE(f64, sim_water)(int slot, int wheel, int lift) {
  if ((unsigned)slot >= CARS || (unsigned)wheel >= WHEELS) return 0;
  const auto &t = world.car[slot].tyre[wheel];
  return lift ? t.lift : t.water;
}

// Optional driver.cpp hooks for mode 3 (weak so car builds cleanly before driver.cpp lands)
extern f64 sim_line_length() __attribute__((weak));
extern void sim_driver_car(int slot) __attribute__((weak));
extern void sim_driver_new(int slot, SimDriverState &) __attribute__((weak));
extern void sim_driver(int slot, const SimCarState *, const SimInput *, SimDriverState &, SimInput &) __attribute__((weak));
extern void sim_road_step(f64 dt) __attribute__((weak));

const CarDef *car_def_at(int slot) {
  return (slot >= 0 && slot < CARS && defs[slot].loaded) ? &defs[slot] : nullptr;
}

SimCone *sim_world_cones(int *&count_ptr) {
  count_ptr = &world.cone_n;
  return world.cones;
}

SimRoadState *sim_world_road() { return &world.road; }

FunState &fun_state(int slot) { return all.state[slot]; }
SimFun &fun_out(int slot) { return all.out[slot]; }
int fun_slot(const CarState &c) { return (int)(&c - world.car); }
CarState &fun_car(int slot) { return world.car[slot]; }
const SimCarState *fun_cars() { return world.out_cars; }
OUTSIDE(SimFun *, sim_funs)() { return all.out; }

void sim_event(int car, int other, f64 speed, f64 push, V3 at, V3 normal) {
  if (world.event_n >= MAX_EVENTS) return;
  SimEvent &e = world.events[world.event_n++];
  e.car = car;
  e.other = other;
  e.speed = speed;
  e.push = push;
  e.at = at;
  e.normal = normal;
}

OUTSIDE(void, sim_new)(int inner) {
  sim_clear();
  __builtin_memset(defs, 0, sizeof(defs));
  __builtin_memset(&all, 0, sizeof(all));
  world.weather = {};
  sim_weather = world.weather;
  world.inner = inner > 0 ? inner : INNER;
}

static int start_tyre_compound() {
  return sim_weather.wet >= 0.60 ? 4 : (sim_weather.wet >= 0.25 ? 3 : 1);
}

OUTSIDE(int, sim_car)(int slot, const char *physics, int length, const char *name, int name_length, f64 trim, f64 fuel) {
  if (slot < 0 || slot >= CARS) return 0;
  sim_weather = world.weather;
  f64 def_fuel = 0;
  if (!car_load(defs[slot], physics, length, name, name_length, clamp(trim, 0.0, 1.0), def_fuel)) return 0;
  CarState &c = world.car[slot];
  __builtin_memset(&c, 0, sizeof(c));
  c.active = 1;
  c.fuel = fuel < 0.0 ? defs[slot].spec.fuel_cap : clamp(fuel, 0.0, defs[slot].spec.fuel_cap);
  car_mass_update(defs[slot].spec, c, false);
  car_place(defs[slot], c, 0, 0, 0, 0, 0);
  const int cmp = start_tyre_compound();
  for (int i = 0; i < WHEELS; i++) sim_tyre_fit(defs[slot].tyre[i >> 1], c.tyre[i], sim_weather.tyre_start, cmp);
  world.inputs[slot] = {};
  world.inputs[slot].mode = 1;
  world.inputs[slot].gear = c.gear;
  car_export(defs[slot], c, world.inputs[slot], world.out_cars[slot]);
  fun_new(slot);
  if (sim_driver_car) sim_driver_car(slot);
  return 1;
}

OUTSIDE(f64, sim_lock)(int slot) { SimCarFacts f; return slot >= 0 && slot < CARS && sim_car_facts(slot, f) ? f.lock : 0; }

OUTSIDE(void, sim_place)(int slot, f64 x, f64 y, f64 z, f64 heading, f64 speed) {
  if (slot < 0 || slot >= CARS || !defs[slot].loaded) return;
  sim_weather = world.weather;
  const int prev_cmp = world.car[slot].tyre[0].compound;
  car_place(defs[slot], world.car[slot], x, y, z, heading, speed);
  if (prev_cmp >= 1 && prev_cmp <= 4) {
    for (int i = 0; i < WHEELS; i++) sim_tyre_fit(defs[slot].tyre[i >> 1], world.car[slot].tyre[i], sim_weather.tyre_start, prev_cmp);
  }
  world.inputs[slot].gear = world.car[slot].gear;
  fun_new(slot);
  if (sim_driver_new) sim_driver_new(slot, world.driver[slot]);
  car_export(defs[slot], world.car[slot], world.inputs[slot], world.out_cars[slot]);
}

OUTSIDE(void, sim_service)(int slot, f64 fuel, int tyres) {
  if (slot < 0 || slot >= CARS || !defs[slot].loaded) return;
  sim_weather = world.weather;
  CarState &c = world.car[slot];
  const CarDef &def = defs[slot];
  if (fuel >= 0.0) {
    c.fuel = clamp(fuel, 0.0, def.spec.fuel_cap);
    c.slosh_x = c.slosh_y = c.slosh_vx = c.slosh_vy = 0.0;
    car_mass_update(def.spec, c, true);
  }
  if (tyres > 0) {
    const int cmp = tyres <= 4 ? tyres : 1;
    for (int i = 0; i < WHEELS; i++) {
      sim_tyre_fit(def.tyre[i >> 1], c.tyre[i], sim_weather.tyre_start, cmp);
    }
  }
  car_export(def, c, world.inputs[slot], world.out_cars[slot]);
}

OUTSIDE(SimWeather *, sim_weathers)() { return &world.weather; }
OUTSIDE(SimInput *, sim_inputs)() { return world.inputs; }
OUTSIDE(SimPose *, sim_poses)() { return world.poses; }
OUTSIDE(SimCarState *, sim_cars)() { return world.out_cars; }
OUTSIDE(SimEvent *, sim_events)() { return world.events; }
OUTSIDE(int, sim_event_count)() { return world.event_n; }
OUTSIDE(void *, sim_world)() { return &world; }
OUTSIDE(int, sim_world_size)() { return (int)sizeof(all); }

OUTSIDE(void, sim_step)() {
  sim_weather = world.weather;
  int inner = world.inner > 0 ? world.inner : INNER;
  f64 h = STEP / inner;
  world.event_n = 0;

  // 1a. Update mode 2 (externally led) poses & export them so all out_cars[] are current before drivers run
  for (int i = 0; i < CARS; i++) {
    CarState &c = world.car[i];
    if (!c.active || !defs[i].loaded) continue;
    int mode = (int)world.inputs[i].mode;
    if (mode == 0) continue;
    c.hit = 0;
    c.scrape = 0;
    c.eng_heat_w = c.eng_heat_o = 0;
    c.clutch_work = 0;
    for (int w = 0; w < WHEELS; w++) c.brake_work[w] = 0;
    if (mode == 2) {
      Q q = unit(world.poses[i].q);
      M3 m = axes(q);
      V3 cm_w = out(m, c.cm);
      c.q = q;
      c.pos = world.poses[i].pos + cm_w;
      c.omega = world.poses[i].omega;
      c.vel = world.poses[i].vel + cross(c.omega, cm_w);
      c.prev_vel_cg = c.vel;
      car_export(defs[i], c, world.inputs[i], world.out_cars[i]);
    }
  }

  // 1b. Run module's own driver for all cars in mode 3 (sees all up-to-date out_cars & inputs)
  if (sim_driver) {
    for (int i = 0; i < CARS; i++) {
      if (!world.car[i].active || !defs[i].loaded) continue;
      if ((int)world.inputs[i].mode == 3) {
        sim_driver(i, world.out_cars, world.inputs, world.driver[i], world.inputs[i]);
      }
    }
  }

  // Bananas: the drivers' orders as hop, drift, start and slipstream leave them, for this step only
  const bool is_fun = sim_fun(); SimInput changed[CARS]; const SimInput *orders = world.inputs;
  if (is_fun) {
    orders = changed;
    for (int i = 0; i < CARS; i++) {
      changed[i] = world.inputs[i]; all.out[i].bounce = 0;
      const int mode = (int)changed[i].mode;
      if (world.car[i].active && defs[i].loaded && (mode == 1 || mode == 3)) fun_controls(i, changed[i]);
    }
  }

  // 1c. Once per 120 Hz step: mass with fuel, controls, wake
  for (int i = 0; i < CARS; i++) {
    CarState &c = world.car[i];
    if (!c.active || !defs[i].loaded) continue;
    int mode = (int)world.inputs[i].mode;
    if (mode != 1 && mode != 3) continue;
    c.prev_vel_cg = c.vel;
    car_mass_update(defs[i].spec, c, true);
    drive_controls(defs[i].spec, c, orders[i], STEP);
  }

  car_wake(defs, world.car, world.inputs, world.step_count);

  // 2. Inner steps (default 8 -> 960 Hz)
  SimBody bodies[CARS];
  int body_slot[CARS];

  for (int k = 0; k < inner; k++) {
    for (int i = 0; i < CARS; i++) {
      CarState &c = world.car[i];
      int mode = (int)world.inputs[i].mode;
      if (!c.active || !defs[i].loaded || (mode != 1 && mode != 3)) continue;
      car_step_forces(defs[i], c, orders[i], h);
    }

    // Contacts every second finer step
    if ((k & 1) == 1) {
      int nb = 0;
      for (int i = 0; i < CARS; i++) {
        CarState &c = world.car[i];
        int mode = (int)world.inputs[i].mode;
        if (!c.active || !defs[i].loaded || mode == 0) continue;
        car_to_body(defs[i].spec, c, orders[i], bodies[nb]);
        body_slot[nb++] = i;
      }
      if (nb > 0) {
        sim_contacts(bodies, nb, 2.0 * h);
        for (int b = 0; b < nb; b++) {
          int slot = body_slot[b];
          car_from_body(defs[slot].spec, world.car[slot], orders[slot], bodies[b]);
        }
      }
    }

    for (int i = 0; i < CARS; i++) {
      CarState &c = world.car[i];
      int mode = (int)world.inputs[i].mode;
      if (!c.active || !defs[i].loaded || (mode != 1 && mode != 3)) continue;
      car_step_pos(defs[i], c, h);
    }
  }

  // 3. Slow updates once per 120 Hz step: tyre thermals/wear, brake thermals, racing line, state export
  for (int i = 0; i < CARS; i++) {
    CarState &c = world.car[i];
    int mode = (int)world.inputs[i].mode;
    if (!c.active || !defs[i].loaded || mode == 0) continue;

    M3 m = axes(c.q);
    c.accel_cg = in(m, (c.vel - c.prev_vel_cg) * (1.0 / STEP));

    if (mode == 1 || mode == 3) {
      f64 spd = length(c.vel);
      for (int w = 0; w < WHEELS; w++) {
        sim_tyre_slow(defs[i].tyre[w >> 1], c.tyre[w], spd, c.brake_temp[w]);
      }
      car_slow(defs[i].spec, c, STEP);
      drive_slow(defs[i].spec, c, STEP);
    }

    // Track racing line & lap crossing
    V3 zero_w = c.pos - out(m, c.cm);
    SimLine ln;
    if (sim_line(zero_w.x, zero_w.y, zero_w.z, c.line_seg, ln) && ln.found) {
      if (c.line_init) {
        f64 ds = ln.s - c.line_s;
        f64 lap_len = sim_line_length ? sim_line_length() : 0.0;
        f64 wrap = lap_len > 200.0 ? 0.5 * lap_len : 1000.0;
        if (ds < -wrap) c.laps += 1.0;
        else if (ds > wrap) c.laps -= 1.0;
      }
      c.line_s = ln.s;
      c.line_side = ln.side;
      c.line_init = 1;
    }

    car_export(defs[i], c, world.inputs[i], world.out_cars[i]);
    if (is_fun && mode != 2) fun_after(i, orders[i]);
  }
  if (sim_road_step) sim_road_step(STEP);
  world.step_count++;
}
