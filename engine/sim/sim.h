#pragma once
// The new simulation: what its parts tell each other and the outside. Only the lead changes this file.
//
// WORLD  right-handed, metres, z up, the coordinates of the disc's own files.
// CAR    x forward, y left, z up. Its zero lies in the middle between the axles, on the centre line, at the height of the road when the car stands at its design height.
// WHEELS 0 front left, 1 front right, 2 rear left, 3 rear right.
// UNITS  metre, kilogram, second, newton, radian; temperatures in degrees Celsius, pressures in bar above the air's.
// SIGNS  steer + to the left; spin + rolls forward; travel + wheel pressed up into the car; camber - top leans to the middle of the car; toe + front points to the middle.
//        slip ratio + drives forward; slip angle + makes a force to the left; side of the line + to the left of it.
//
// One step is 1/120 s. In it, "inner" finer steps (8: 960 a second) of h seconds:
//     controls, wake of the cars ahead, mass with the fuel                                          once
//     every car: places of the wheels -> sim_tyre() -> suspension, driveline, air -> new speeds     each finer step
//     sim_contacts() on all bodies                                                                  every second one
//     every car: new places from the new speeds                                                     each finer step
//     sim_tyre_slow(): heat, pressure, wear; brakes' heat; the state for the outside                once
#include "math.h"
#define OUTSIDE(type, name) extern "C" __attribute__((export_name(#name))) type name
static constexpr int CARS = 24, WHEELS = 4, INNER = 8, CONES = 128; static constexpr f64 STEP = 1.0 / 120;

// ---- FOR THE OUTSIDE. Structures between these two lines consist of f64 only (also flags and counters): engine/sim/fields.mjs makes the table of their fields for JavaScript. ----
struct SimWeather { f64 air = 22, road = 32, wet = 0, wind_x = 0, wind_y = 0, density = 1.2, tyre_wear = 1, fuel_use = 1, tyre_start = 80, style = 0, film = 0, pools = 0, line = 0,
  gust = 0, sun = 0.5, rubber = 0.5, evolve = 1; }; // gust: how much the wind swells and turns, 0 steady to 1; sun: how strongly it heats and dries the road, 0 night or cloud to 1; rubber: what lies on the road at the start, 0 green to 1 after a long race; evolve: how fast the road changes while cars drive on it, 0 not at all, 1 as in reality
  // wet 0 to 1; rates 0 off, 1 real; tyre_start: temperature of the tyres when a car is placed (out of their blankets); style: 0 real cars, 1 arcade, to be set before sim_car(): the same simulation with tyres that hold as much as the original game's and do not let go, low and nimble cars (arcade() in cars.cpp, style in tyre.cpp); 2 bananas: arcade cars that drift, bounce and wobble (fun.h). Whoever asks for a share takes clamp(style, 0, 1); only bananas: sim_fun()
struct SimInput { // what a driver does; stays until it is changed
  f64 mode;       // 0 no car, 1 simulated, 2 led from outside (SimPose; others collide with it), 3 simulated, with the module's own driver (driver.cpp), who fills in the rest
  f64 throttle, brake, clutch, handbrake; // 0 to 1; clutch 1 pressed
  f64 steer;      // -1 to 1 of the full lock at the steering wheel
  f64 gear;       // wanted: -1, 0, 1 ...; changes when this number changes
  f64 auto_gear, auto_clutch, abs, tc, stability; // helps, 0 off to 1. auto_clutch also lifts and blips when changing by hand
  f64 speed_limit; // the pit lane's, m/s: the engine is cut above it; 0 none
  f64 skill, side; // for mode 3: 0 to 1; metres beside his line that he should keep (to the left; formation, overtaking orders), 0 none
  f64 stick, drift, lights; // bananas only: the stick as the player holds it, -1 to 1, + to the left; the drift button, 0 or 1; seconds until the start, 0 once the race is on
};
struct SimPose { V3 pos; Q q; V3 vel, omega; }; // the car's zero, in the world (omega too)
struct SimWheelState {
  V3 contact, normal, hub;             // where it touches the road and the road's normal (world), its centre (car)
  f64 travel, travel_speed, steer, camber, turned, spin; // turned: sum of the rotation
  f64 load, fx, fy, mz;                // along the wheel's own directions
  f64 slip_ratio, slip_angle, slip_speed, grip; // grip: highest friction it could have now
  f64 tyre_surface, tyre_core, tyre_gas, tyre_zone[3], pressure, wear, dirt, flat; // zone: inside, middle, outside; flat: deepest flat spot, m
  f64 brake_temp, brake_torque, surface, touching;
  f64 grain, blister, pickup, under;   // 0 to 1: torn by sliding cold, bubbles from too hot a core, marbles that stick to it; under: water below it, mm
};
struct SimCarState {
  V3 pos; Q q; V3 vel, omega;          // the car's zero, in the world
  V3 speed_own, omega_own, accel;      // in the car's axes; accel is what a sensor feels, without gravity's 1 g upwards, at the centre of mass
  V3 mass_centre;                      // in the car's axes
  f64 mass, speed;                     // speed over ground
  f64 rpm, rpm_max, gear, gears, clutch, throttle, torque, boost, fuel; // clutch 1 closed; throttle: the flap's, after limiter and helps; rpm_max: the limiter's
  f64 limiter, shifting, abs, tc, stalled, fuel_max; // limiter: cut by revs or pit limit; shifting: +1 while going up (cut), -1 while going down (blip), else 0
  f64 steer_wheel, steer_torque;       // at the steering wheel: rad, N m
  f64 downforce_front, downforce_rear, drag, height_front, height_rear, draught; // draught: 0 clean air to 1
  f64 surface, off_road, hit, scrape;  // off_road: number of wheels on neither road nor kerb; hit: hardest blow of this step (m/s); scrape: speed of sliding along a wall or the ground
  f64 water, oil, clutch_heat, air_speed, air_side; // engine's temperatures, 0 to 1 of what the clutch bears; the air that meets the car, along it and from the left (m/s, with wind and wakes)
  f64 line_s, line_side, laps;         // metres along the racing line, metres beside it, lines crossed
  SimWheelState wheel[WHEELS];
};
struct SimEvent { f64 car, other, speed, push; V3 at, normal; }; // other: a car, -1 wall, -2 ground, -3 cone; push: N s
struct SimGround { f64 found, z; V3 normal; f64 grip, drag, surface; };    // grip: surface, rubbered line, dust and paint together
struct SimRoad { f64 found, rubber, marbles, dirt, water, temp; }; // what lies on the road at a place: 0 to 1, 0 to 1, 0 to 1, mm, degrees
struct SimLine { f64 found, s, side, left, right, heading, curve, slope, bank, speed, x, y, z; };    // the nearest point of the disc's racing line: metres along it, how far beside it, width of the road to each side of the line, its direction, 1/m (+ to the left), rise per metre along and across, the disc's speed there, the point
struct SimCone { V3 pos; Q q; V3 vel, omega; f64 active, hit; };       // a trackside cone: world pose & velocity; active: 1 placed; hit: 1 once struck
struct SimFun { // bananas only (fun.h): what the pictures, the sound and the gamepad's motors need to know of a car
  f64 drift, angle, hop;               // the side it drifts to, + left, 0 no drift; how far the nose points into the bend from the way the car goes (rad, + left); height of the hop, m
  f64 charge, level;                   // seconds of charge in full steering; sparks: 0 none, 1 blue, 2 orange, 3 pink
  f64 boost, boost_of, push;           // seconds left; what gave it: 1, 2, 3 the sparks' levels, 4 the start, 5 a slipstream; 0 to 1: how hard it pushes now
  f64 tow, tow_car;                    // slipstream: 0 to 1, 1 and it slings; the car ahead, -1 none
  f64 start;                           // what became of the start: 0 nothing, 0 to 1 how good the boost was, -1 too early
  f64 bounce, bounce_x, bounce_y;      // hardest bounce of this step (m/s), and from where in the car's axes
  f64 roll, pitch, heave, sway, surge, squash; // jelly: how the body stands beside the place that SimCarState gives it: rad, rad (+ nose down), m up, m to the left, m ahead; squash 0 as it is, + flatter and wider, - taller and thinner (share of the height)
};
// ---- END OF THE OUTSIDE ----

enum { AIR, ROAD, KERB, PIT, PAINT, GRASS, DEEP_GRASS, GRAVEL, DEEP_GRAVEL, DIRT, SURFACES }; // SimWheelState.surface

// ---- the ground, the walls and the line: ground.cpp ----
bool sim_ground(f64 x, f64 y, f64 z, int &area, bool fine, SimGround &out); // the surface below z + 2 m; area: remembers where the last hit was, one per asker, starts at -1; fine: with ribs of kerbs and small bumps
f64 sim_wall(V3 from, f64 dx, f64 dy, f64 far, V3 *normal);                 // how far to the next wall in this direction (unit vector), at most far
bool sim_line(f64 x, f64 y, f64 z, int &segment, SimLine &out);             // segment: as area. SimLine.left and right: from the line to the edge of the asphalt; kerbs begin there
f64 sim_line_length(); bool sim_line_at(f64 s, SimLine &out);              // the line as a closed loop: its length, and the same facts at s metres along it

// ---- tyres: tyre.h, tyre.cpp. SimTyre (what a kind of tyre is) and SimTyreState (what changes) are defined in tyre.h by the tyre area ----
struct SimTyre; struct SimTyreState;
struct SimTyreSize { f64 radius, rim, width, load, grip, stiffness, best_temp, hardness; }; // m, m, m; design load N; grip and stiffness: factors on the reference compound; hardness 0 soft to 1 (wear)
void sim_tyre_make(SimTyre &, const SimTyreSize &); void sim_tyre_new(const SimTyre &, SimTyreState &, f64 temperature);
struct SimWheelIn { V3 hub, vel, axis; f64 spin, turned, yaw_rate; }; // centre of the wheel, its speed, the axle's direction to the LEFT (steer, toe and camber in it), all in the world; yaw_rate: of the wheel carrier about the road's normal
struct SimWheelOut {
  V3 at, normal, force, moment;        // where the road pushes, the road's normal as the tyre feels it, force and moment on the wheel (world; moment without the part about the axle)
  f64 torque, torque_slope;            // of the road on the wheel about its axle (+ speeds it up, rolling resistance in it), and its change with spin (never > 0): the driveline must use it to solve for the new spin
  f64 load, fx, fy, mz, radius, radius_rolling, slip_ratio, slip_angle, slip_speed, grip; int surface; bool touching;
};
void sim_tyre(const SimTyre &, SimTyreState &, const SimWheelIn &, f64 h, SimWheelOut &);
void sim_tyre_slow(const SimTyre &, SimTyreState &, f64 speed, f64 brake_temp);                        // once in a step: heat, pressure, wear from what sim_tyre() has added up
void sim_tyre_show(const SimTyre &, const SimTyreState &, const SimWheelOut &, SimWheelState &);       // fills in the tyre's fields

// ---- bodies that touch: contact.cpp ----
struct SimBody { // the sprung body with all masses that move along with it on the plane
  V3 pos; Q q; V3 vel, omega;          // of the CENTRE OF MASS, world
  f64 inv_mass; V3 inv_inertia;        // about its own axes
  V3 box_min, box_max, skid[6]; int skids; // from the centre of mass, own axes: the disc's box (what one sees is what one hits), points of the floor
  int mode; f64 hit, scrape;
};
void sim_contacts(SimBody *, int n, f64 h); // changes speeds by impulses, and places to take bodies out of each other; notes events

// ---- the car: car.h, car.cpp, drive.cpp, cars.cpp; the world and its step: world.cpp ----
extern SimWeather sim_weather;
OUTSIDE(f64, sim_depth)(f64 x, f64 z, f64 off);
void sim_event(int car, int other, f64 speed, f64 push, V3 at, V3 normal);
void *sim_take(size_t bytes); void sim_clear(); // base.cpp: memory that stays until sim_clear(), which sim_new() calls: tracks, tables. Nothing is taken while the world steps

// what a driver must know of his car, without looking into it: cars.cpp
struct SimCarFacts { f64 wheelbase, width, length, lock, mass, power, downforce, downforce_front, drag, grip, brake; int gears; f64 up_speed[8]; }; // lock: road wheels at steer 1, rad; mass without fuel, driver in it; W; downforce and drag per (m/s)^2, downforce_front: the front's share; grip: of the tyres at their design load, warm; brake: greatest torque at the wheels, N m; up_speed[g]: where the next gear pulls more than g
bool sim_car_facts(int slot, SimCarFacts &);

// ---- the module's own driver (mode 3): driver.cpp. SimDriverState is defined in driver.h and lies in the world's block ----
struct SimDriverState;
void sim_driver_track();                                                   // at the end of sim_track(): his line
void sim_driver_car(int slot);                                             // at the end of sim_car(): how fast this car can go where
void sim_driver_new(int slot, SimDriverState &);                           // in sim_place()
void sim_driver(int slot, const SimCarState *cars, const SimInput *inputs, SimDriverState &, SimInput &out); // once in a step, before anything moves; cars, inputs: all CARS of them

// ---- what the outside calls ----
OUTSIDE(void *, sim_room)(int bytes);                                  // room for a file that the next call reads; -1: all this room is free again
OUTSIDE(void, sim_new)(int inner);                                     // empties the world; inner: finer steps, 0 for INNER
OUTSIDE(int, sim_track)(const char *collision, int length, const char *line, int line_length);   // *.COLLISIONSCENE and G?PTRACK.PT2 as they are on the disc; 1 if understood
OUTSIDE(int, sim_car)(int slot, const char *physics, int length, const char *name, int name_length, f64 trim, f64 fuel); // physics: CARS/VEHICLEPHYSICS/*.TXT; name: the CarModel ("porsche64"), finds the real car's figures; trim 0 little air resistance (Le Mans) to 1 most downforce; fuel kg, below 0: full
OUTSIDE(void, sim_place)(int slot, f64 x, f64 y, f64 z, f64 heading, f64 speed); // on its wheels, at rest in itself, rolling at this speed in the fitting gear
OUTSIDE(void, sim_service)(int slot, f64 fuel, int tyres);             // in the pits: this much fuel in the tank (kg, below 0: as it is); tyres: 0 keep, 1 soft slick, 2 hard slick, 3 intermediate, 4 wet
OUTSIDE(SimWeather *, sim_weathers)(); OUTSIDE(SimInput *, sim_inputs)(); OUTSIDE(SimPose *, sim_poses)(); OUTSIDE(SimCarState *, sim_cars)(); OUTSIDE(SimEvent *, sim_events)(); OUTSIDE(int, sim_event_count)(); // since the last step
OUTSIDE(SimFun *, sim_funs)();                                         // bananas: all CARS of them
OUTSIDE(f64, sim_lock)(int slot);                                     // how far the road wheels of this car turn at steer 1 (rad)
OUTSIDE(void, sim_step)();                                             // 1/120 s
OUTSIDE(void *, sim_world)(); OUTSIDE(int, sim_world_size)();          // all that changes, in one block without pointers: copy it to remember a moment, write it back to return to it, bit for bit
OUTSIDE(SimGround *, sim_ask_ground)(f64 x, f64 y, f64 z); OUTSIDE(SimRoad *, sim_ask_road)(f64 x, f64 y, f64 z); OUTSIDE(SimLine *, sim_ask_line)(f64 x, f64 y, f64 z); OUTSIDE(f64, sim_ask_wall)(f64 x, f64 y, f64 z, f64 dx, f64 dy, f64 far);
OUTSIDE(int, sim_cones)(const f64 *xyz, int count); OUTSIDE(SimCone *, sim_cone_states)(); OUTSIDE(int, sim_cone_count)(); // trackside cones: place up to CONES world (x, y, z) triples, read live poses
