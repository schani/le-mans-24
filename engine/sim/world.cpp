// World stepping, external C API, event log, save/restore block (zero pointers).
#include "car.h"

SimWeather sim_weather;

static CarDef defs[CARS];
static SimInput inputs[CARS];
static SimPose poses[CARS];
static SimCarState out_cars[CARS];
static SimWorld world;

// Optional driver.cpp hook for mode 3 (weak so car builds cleanly before driver.cpp lands)
extern void sim_driver(int slot, const SimCarState &, SimInput &) __attribute__((weak));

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
  sim_weather = {};
  __builtin_memset(defs, 0, sizeof(defs));
  __builtin_memset(inputs, 0, sizeof(inputs));
  __builtin_memset(poses, 0, sizeof(poses));
  __builtin_memset(out_cars, 0, sizeof(out_cars));
  __builtin_memset(&world, 0, sizeof(world));
  world.inner = inner > 0 ? inner : INNER;
}

OUTSIDE(int, sim_car)(int slot, const char *physics, int length, const char *name, int name_length, f64 trim, f64 fuel) {
  if (slot < 0 || slot >= CARS) return 0;
  f64 def_fuel = 0;
  if (!car_load(defs[slot], physics, length, name, name_length, clamp(trim, 0.0, 1.0), def_fuel)) return 0;
  CarState &c = world.car[slot];
  __builtin_memset(&c, 0, sizeof(c));
  c.active = 1;
  c.fuel = fuel < 0.0 ? defs[slot].spec.fuel_cap : clamp(fuel, 0.0, defs[slot].spec.fuel_cap);
  car_mass_update(defs[slot].spec, c, false);
  car_place(defs[slot], c, 0, 0, 0, 0, 0);
  inputs[slot] = {};
  inputs[slot].mode = 1;
  inputs[slot].gear = c.gear;
  car_export(defs[slot], c, inputs[slot], out_cars[slot]);
  return 1;
}

OUTSIDE(void, sim_place)(int slot, f64 x, f64 y, f64 z, f64 heading, f64 speed) {
  if (slot < 0 || slot >= CARS || !defs[slot].loaded) return;
  car_place(defs[slot], world.car[slot], x, y, z, heading, speed);
  inputs[slot].gear = world.car[slot].gear;
  car_export(defs[slot], world.car[slot], inputs[slot], out_cars[slot]);
}

OUTSIDE(void, sim_service)(int slot, f64 fuel, int tyres) {
  if (slot < 0 || slot >= CARS || !defs[slot].loaded) return;
  CarState &c = world.car[slot];
  const CarDef &def = defs[slot];
  if (fuel >= 0.0) {
    c.fuel = clamp(fuel, 0.0, def.spec.fuel_cap);
    car_mass_update(def.spec, c, true);
  }
  if (tyres) {
    for (int i = 0; i < WHEELS; i++) {
      sim_tyre_new(def.tyre[i >> 1], c.tyre[i], sim_weather.tyre_start);
    }
  }
  car_export(def, c, inputs[slot], out_cars[slot]);
}

OUTSIDE(SimWeather *, sim_weathers)() { return &sim_weather; }
OUTSIDE(SimInput *, sim_inputs)() { return inputs; }
OUTSIDE(SimPose *, sim_poses)() { return poses; }
OUTSIDE(SimCarState *, sim_cars)() { return out_cars; }
OUTSIDE(SimEvent *, sim_events)() { return world.events; }
OUTSIDE(int, sim_event_count)() { return world.event_n; }
OUTSIDE(void *, sim_world)() { return &world; }
OUTSIDE(int, sim_world_size)() { return (int)sizeof(world); }

OUTSIDE(void, sim_step)() {
  int inner = world.inner > 0 ? world.inner : INNER;
  f64 h = STEP / inner;
  world.event_n = 0;

  // 1. Once per 120 Hz step: mode 3 driver, mode 2 external poses, mass with fuel, controls, wake
  for (int i = 0; i < CARS; i++) {
    CarState &c = world.car[i];
    if (!c.active || !defs[i].loaded) continue;
    int mode = (int)inputs[i].mode;
    if (mode == 0) continue;
    c.hit = 0;
    c.scrape = 0;
    for (int w = 0; w < WHEELS; w++) c.brake_work[w] = 0;

    if (mode == 2) {
      Q q = unit(poses[i].q);
      M3 m = axes(q);
      V3 cm_w = out(m, c.cm);
      c.q = q;
      c.pos = poses[i].pos + cm_w;
      c.omega = poses[i].omega;
      c.vel = poses[i].vel + cross(c.omega, cm_w);
      c.prev_vel_cg = c.vel;
      continue;
    }
    if (mode == 3 && sim_driver) {
      sim_driver(i, out_cars[i], inputs[i]);
    }
    c.prev_vel_cg = c.vel;
    car_mass_update(defs[i].spec, c, true);
    drive_controls(defs[i].spec, c, inputs[i], STEP);
  }

  car_wake(defs, world.car, inputs);

  // 2. Inner steps (default 8 -> 960 Hz)
  SimBody bodies[CARS];
  int body_slot[CARS];

  for (int k = 0; k < inner; k++) {
    for (int i = 0; i < CARS; i++) {
      CarState &c = world.car[i];
      int mode = (int)inputs[i].mode;
      if (!c.active || !defs[i].loaded || (mode != 1 && mode != 3)) continue;
      car_step_forces(defs[i], c, inputs[i], h);
    }

    // Contacts every second finer step
    if ((k & 1) == 1) {
      int nb = 0;
      for (int i = 0; i < CARS; i++) {
        CarState &c = world.car[i];
        int mode = (int)inputs[i].mode;
        if (!c.active || !defs[i].loaded || mode == 0) continue;
        car_to_body(defs[i].spec, c, inputs[i], bodies[nb]);
        body_slot[nb++] = i;
      }
      if (nb > 0) {
        sim_contacts(bodies, nb, 2.0 * h);
        for (int b = 0; b < nb; b++) {
          int slot = body_slot[b];
          car_from_body(defs[slot].spec, world.car[slot], inputs[slot], bodies[b]);
        }
      }
    }

    for (int i = 0; i < CARS; i++) {
      CarState &c = world.car[i];
      int mode = (int)inputs[i].mode;
      if (!c.active || !defs[i].loaded || (mode != 1 && mode != 3)) continue;
      car_step_pos(defs[i], c, h);
    }
  }

  // 3. Slow updates once per 120 Hz step: tyre thermals/wear, brake thermals, racing line, state export
  for (int i = 0; i < CARS; i++) {
    CarState &c = world.car[i];
    int mode = (int)inputs[i].mode;
    if (!c.active || !defs[i].loaded || mode == 0) continue;

    M3 m = axes(c.q);
    c.accel_cg = in(m, (c.vel - c.prev_vel_cg) * (1.0 / STEP));

    if (mode == 1 || mode == 3) {
      f64 spd = length(c.vel);
      for (int w = 0; w < WHEELS; w++) {
        sim_tyre_slow(defs[i].tyre[w >> 1], c.tyre[w], spd, c.brake_temp[w]);
      }
      drive_slow(defs[i].spec, c, STEP);
    }

    // Track racing line & lap crossing
    V3 zero_w = c.pos - out(m, c.cm);
    SimLine ln;
    if (sim_line(zero_w.x, zero_w.y, zero_w.z, c.line_seg, ln) && ln.found) {
      if (c.line_init) {
        f64 ds = ln.s - c.line_s;
        if (ds < -1000.0) c.laps += 1.0;
        else if (ds > 1000.0) c.laps -= 1.0;
      }
      c.line_s = ln.s;
      c.line_side = ln.side;
      c.line_init = 1;
    }

    car_export(defs[i], c, inputs[i], out_cars[i]);
  }
  world.step_count++;
}
