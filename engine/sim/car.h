#pragma once
// Car physics: specifications, dynamic state (pointer-free for save/restore), and module functions.
#include "sim.h"
#include "tyre.h"

#if __has_include("driver.h")
#include "driver.h"
#else
struct SimDriverState { f64 _stub[8]; };
#endif

enum { DRIVE_RWD = 0, DRIVE_FWD = 1, DRIVE_AWD = 2 };
enum { DIFF_OPEN = 0, DIFF_SALISBURY = 1, DIFF_TORSEN = 2, DIFF_VISCOUS = 3, DIFF_SPOOL = 4 };
enum { SHIFT_H_MANUAL = 0, SHIFT_SEQUENTIAL = 1, SHIFT_CENTRIFUGAL = 2 };
enum { BRAKE_STEEL = 0, BRAKE_CARBON = 1 };

struct AxleSpec {
  f64 x;                 // longitudinal from car's zero (+F, -R) [m]
  f64 track;             // static track width [m]
  f64 ride_height;       // design chassis floor clearance [m]
  f64 unsprung_mass;     // per corner [kg]
  f64 wheel_inertia;     // spin inertia per wheel [kg m^2]
  f64 tyre_radius;       // unloaded radius [m]
  f64 tyre_rim;          // rim radius [m]
  f64 tyre_width;        // section width [m]
  f64 tyre_grip;         // factor on reference compound
  f64 tyre_stiffness;    // factor on reference compound
  f64 tyre_best_temp;    // deg C
  f64 tyre_hardness;     // 0 soft to 1 hard
  f64 hub_z0;            // hub z above car's zero at travel = 0 [m]

  // Kinematics vs travel z (+ compression)
  f64 camber0, camber1, camber2;       // rad, rad/m, rad/m^2 (- top inward)
  f64 toe0, toe1;                      // rad, rad/m (+ toe-in)
  f64 scrub1, recession1;              // m/m
  f64 rc_h0, rc_gain;                  // roll centre height [m], d(h_rc)/dz
  f64 anti_dive, anti_squat;           // tan(SVSA)
  f64 mr0, mr1;                        // motion ratio, d(MR)/dz

  // Springs, stops, 4-slope damper (at shaft), ARB (at wheel)
  f64 spring_k, spring_k2;             // N/m, N/m^2
  f64 travel_bump, travel_droop;       // m (+bump, -droop)
  f64 bs_start, bs_k1, bs_k3, bs_c;    // bump stop at wheel
  f64 ds_k, ds_c;                      // droop stop at wheel
  f64 damp_sb, damp_fb, damp_sr, damp_fr; // N s/m at shaft
  f64 damp_kb, damp_kr;                // knee speed [m/s] at shaft
  f64 arb_k;                           // wheel-rate roll stiffness [N/m]
  f64 comp_camber_fy, comp_toe_fy, comp_toe_fx; // link compliance [rad/N] under lateral Fy and braking -Fx
};

struct CarSpec {
  f64 mass_dry;          // full vehicle dry mass incl. unsprung [kg]
  f64 mass_driver;       // [kg]
  f64 cg_x, cg_z;        // dry+driver CG in car's zero frame [m]
  V3  inertia_sprung;    // (Ixx, Iyy, Izz) of dry sprung + driver about its CG [kg m^2]
  f64 fuel_cap;          // [kg]
  V3  fuel_pos;          // fuel cell position in car's zero frame [m]
  V3  box_min, box_max;  // disc collision box in car's zero frame [m]
  f64 static_load[2];    // nominal static sprung load per corner at design fuel [N]
  f64 chassis_kt;        // body torsional stiffness [N m/rad]
  AxleSpec axle[2];      // 0 front, 1 rear

  // Steering
  f64 steer_ratio, steer_max_wheel, ackermann;
  f64 caster, trail_offset, scrub_radius, kpi;
  f64 tan_caster, sin_kpi;
  f64 steer_k, steer_c, steer_inertia;

  // Aerodynamics: 4x4 ride-height maps over hf_grid x hr_grid
  f64 aero_area, aero_drag_z, aero_side_z;
  f64 aero_hf[4], aero_hr[4];
  f64 aero_clf[16], aero_clr[16], aero_cd[16];
  f64 aero_cy_beta, aero_cn_beta;
  f64 aero_yaw_df_loss, aero_roll_df_loss, aero_yaw_drag_gain;
  f64 aero_stall_h, aero_stall_depth; // underbody ground-effect stall clearance [m] & max DF drop (0 for flat-floor GT)

  // Engine & turbo
  f64 rpm_idle, rpm_redline, rpm_cutoff, rpm_cutoff_hyst;
  f64 engine_inertia, engine_spin_dir; // engine_spin_dir: -1 CW from rear (+X axis), +1 CCW, 0 off/transverse
  f64 torque_wot[32], torque_na[32];   // N m evenly from 0..rpm_cutoff
  f64 eng_fric[3];                     // T0, c1, c2 vs rad/s
  f64 throttle_exp, bsfc, fuel_idle, eng_peak_power;
  f64 turbo_max_boost, turbo_rpm_lo, turbo_rpm_hi, turbo_tau_spool, turbo_tau_bov;

  // Driveline
  int drive_layout, diff_type, shift_type, num_gears, clutch_mat; // clutch_mat: 0 sintered/steel, 1 carbon-carbon
  f64 gear_ratio[8], gear_eff[8], gear_inertia[8]; // 0 = R (<0), 1..N = forward
  f64 final_drive, final_drive_eff, diff_inertia;
  f64 clutch_max, clutch_cap_j, shift_cut_time, shift_engage_time;
  f64 shift_up_rpm, shift_down_rpm;
  f64 halfshaft_k, halfshaft_c;
  f64 diff_power_lock, diff_coast_lock, diff_preload, diff_visc_c;

  // Brakes
  int brake_mat;
  f64 brake_max_torque, brake_bias, handbrake_torque;
  f64 rotor_cap[2], rotor_area[2], rotor_h0[2], rotor_hv[2], rotor_hw[2], rotor_emissivity;
};

struct CarDef {
  CarSpec spec;
  SimTyre tyre[2];
  int loaded;
};

struct CarState {
  int active;
  V3 pos, vel, omega;    // CG in world frame
  Q  q;                  // car -> world
  V3 cm;                 // CG from car's zero in car frame
  f64 fuel, mass, sprung_mass;
  f64 slosh_x, slosh_y, slosh_vx, slosh_vy; // baffled fuel-cell slosh offset & velocity in car frame [m, m/s]
  V3 inv_inertia_sprung; // (1/Ixx_s, 1/Iyy_s, 1/Izz_tot) for chassis dynamics
  V3 inv_inertia_body;   // (1/Ixx_tot, 1/Iyy_tot, 1/Izz_tot) for SimBody contacts

  f64 travel[WHEELS], travel_speed[WHEELS];
  f64 spin[WHEELS], turned[WHEELS];
  f64 steer[WHEELS], camber[WHEELS];
  f64 comp_fx[WHEELS], comp_fy[WHEELS]; // filtered tyre forces for link compliance [N]
  f64 comp_dgam[WHEELS], comp_dtoe[WHEELS]; // precomputed 120 Hz link compliance camber/toe offsets [rad]
  f64 chassis_twist;     // front-relative-to-rear body torsional twist [rad]
  f64 steer_avg, steer_vel, steer_wheel, steer_torque;

  f64 engine_omega, boost, clutch_engage;
  f64 clutch_temp, clutch_work, clutch_heat, clutch_fade;
  f64 shaft_twist[WHEELS];
  f64 diff_omega[2];     // 0 front diff, 1 rear diff
  int gear, target_gear, shift_phase, shift_dir; // shift_phase: 0 idle, 1 cut/disengage, 2 engage; shift_dir: +1 up, -1 down
  f64 shift_timer, prev_input_gear, auto_shift_cd, over_rev, last_shift;
  f64 throttle_eff, engine_torque, limiter_cut, stalled;
  f64 water_temp, oil_temp, eng_heat_w, eng_heat_o;
  f64 eng_air_mult, eng_therm_mult, eng_fric_mult;
  f64 abs_act, tc_act;

  f64 brake_temp[WHEELS], brake_pad[WHEELS], brake_fluid[WHEELS], brake_eff[WHEELS];
  f64 brake_torque[WHEELS], brake_work[WHEELS];
  f64 draught, wake_drag, wake_df_f, wake_df_r;
  V3  wind_w;            // local wind + spatial/temporal gusts in world frame [m/s]
  f64 wake_fy, wake_fz, wake_mz; // extra body-frame wake side-push, buffeting & passing wave
  f64 wake_vx_def, wake_vy_def;  // wake air velocity shift for air_speed / air_side [m/s]
  f64 cool_air;          // cooling airflow factor [0.55..1.0], lowered in dirty air
  f64 air_speed, air_side; // exported onset airspeed along car and from left [m/s]
  f64 df_front, df_rear, drag_force, h_front, h_rear;
  f64 floor_stall;       // lagged underbody separation fraction [0..1] (prototypes)
  f64 hit, scrape;
  V3  accel_cg, prev_vel_cg;

  int line_seg, line_init;
  f64 line_s, line_side, laps;

  SimTyreState tyre[WHEELS];
  SimWheelOut  wout[WHEELS];
};

static constexpr int MAX_EVENTS = 64;

// Entire mutable state of the world in one flat pointer-free block (save/restore bit-for-bit).
struct SimWorld {
  int inner;
  int step_count;
  int event_n;
  int cone_n;
  SimWeather     weather;
  SimInput       inputs[CARS];
  SimPose        poses[CARS];
  SimCarState    out_cars[CARS];
  SimEvent       events[MAX_EVENTS];
  SimCone        cones[CONES];
  SimDriverState driver[CARS];
  CarState       car[CARS];
  SimRoadState   road;
};

// world.cpp accessor for read-only car specs
const CarDef *car_def_at(int slot);

// cars.cpp
bool car_load(CarDef &def, const char *txt, int len, const char *name, int name_len, f64 trim, f64 &default_fuel);

// car.cpp
void car_mass_update(const CarSpec &s, CarState &c, bool shift_pose);
void car_place(const CarDef &def, CarState &c, f64 x, f64 y, f64 z, f64 heading, f64 speed);
void car_wake(const CarDef defs[], CarState cars[], const SimInput inputs[], int step_count);
void car_step_forces(const CarDef &def, CarState &c, const SimInput &in, f64 h);
void car_step_pos(const CarDef &def, CarState &c, f64 h);
void car_slow(const CarSpec &s, CarState &c, f64 dt);
void car_to_body(const CarSpec &s, const CarState &c, const SimInput &in, SimBody &b);
void car_from_body(const CarSpec &s, CarState &c, const SimInput &in, const SimBody &b);
void car_export(const CarDef &def, CarState &c, const SimInput &in, SimCarState &out);

// drive.cpp
void drive_controls(const CarSpec &s, CarState &c, const SimInput &in, f64 dt);
void drive_step(const CarSpec &s, CarState &c, const SimInput &in, f64 h);
void drive_slow(const CarSpec &s, CarState &c, f64 dt);
f64  drive_brake_eff(int mat, f64 t_disc, f64 t_pad, f64 t_fluid);
f64  drive_gear_ratio(const CarSpec &s, int gear);
f64  drive_torque_wot(const CarSpec &s, f64 rpm, f64 boost);
