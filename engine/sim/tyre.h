#pragma once
// Tyre model parameters (fixed per axle), mutable state (pointer-free POD inside sim_world),
// and internal wall/edge query declarations shared between ground.cpp and contact.cpp.
#include "sim.h"

struct SimTyre {
  f64 r0, r_rim, width;                 // unloaded radius, rim radius, section width (m)
  f64 fz0, p0, p_cold;                  // nominal load (N), nominal hot & cold gauge pressure (bar)
  f64 kz0, p_fz1, qz2, cz;              // vertical stiffness (N/m), pressure slope, quadratic, damping (N s/m)
  f64 ccx0, ccy0, sigma_min;            // carcass lon/lat stiffness (N/m), minimum relaxation length (m)
  f64 rho0, a_ref;                      // nominal deflection & half contact-patch length at fz0 (m)
  // MF 6.1/6.2 longitudinal
  f64 pCx1, pDx1, pDx2, pDx3, pEx1, pEx2, pKx1, pKx2, pKx3;
  f64 ppx1, ppx2, ppx3, ppx4;
  // MF 6.1/6.2 lateral
  f64 pCy1, pDy1, pDy2, pDy3, pEy1, pEy2, pKy1, pKy2, pKy3, pKy4, pKy6, pKy7, pVy3, pVy4;
  f64 ppy1, ppy2, ppy3, ppy4, ppy5;
  // combined slip, aligning & overturning moments, rolling resistance
  f64 rBx1, rBx2, rCx1, rBy1, rBy2, rCy1;
  f64 qDz1, qDz2, qDz6, qDz8, qBz1, qBz2, qCz1, qEz1, qpz1;
  f64 qsx1, qsx2, qsy1, qsy3, qsy4, qsy8;
  // 3-node thermal + 3-zone tread surface, working window, wear & flat-spots
  f64 C_s, C_b, C_g;                    // heat capacities: surface (total), bulk, gas (J/K)
  f64 A_tread, A_side, G_sb, G_bg, G_ga, G_lat, h_road, G_brake;
  f64 T_opt, w_cold, w_hot, mu_floor;   // working window (C) and cold/hot floor
  f64 k_wear, k_overheat, k_flat;
  f64 m_corner;                         // nominal corner mass for low-speed critical damping (kg)
};

static constexpr int FLAT_BINS = 16;

struct SimTyreState {
  f64 u, v;                             // contact-patch deflection lon/lat (m)
  f64 T_s, T_b, T_g;                    // surface (mean), bulk (mean), gas temperatures (C)
  f64 T_zone[3], T_b_zone[3];           // inner, middle, outer surface & bulk temperatures (C)
  f64 pressure;                         // current gauge pressure (bar)
  f64 wear, dirt;                       // 0..1 tread wear, 0..1 surface contamination
  f64 grain, blister, pickup;           // 0..1 cold-tear graining, permanent core blistering, hot marbles pickup
  f64 flat[FLAT_BINS];                  // circumferential flat-spot depth (m)
  // accumulated over the inner substeps of one 1/120 s step, consumed by sim_tyre_slow() / sim_tyre_show()
  f64 acc_p_fric, acc_p_hyst, acc_fz, acc_v, acc_dt, acc_dirt, acc_wear_mult;
  f64 acc_p_zone[3], acc_wz[3];         // per-zone tread heating power*h (J) and load-share*h
  f64 acc_slip_speed, acc_touch_dt;     // step-averaged slip_speed & touching time for spike-free 120 Hz output
  V3  acc_normal, acc_contact;          // step-averaged road normal & contact point (world)
  f64 show_slip_speed;                  // latched by sim_tyre_slow() for spike-free sim_tyre_show()
  V3  show_normal, show_contact;
  int show_valid;
  int in_sign;                          // +1 if +yc is inside shoulder (right wheels), -1 if -yc (left wheels)
  f64 prev_fy_norm;                     // previous substep outward lateral force ratio (in_sign * fy / fz)
  int area[4];                          // remembered ground area per enveloping cam (-1 none)
  int line_seg;                         // remembered racing-line segment (-1 none)
  f64 prev_rho, prev_z_eff, prev_flat;  // previous radial state for exact bump/flat-spot vertical damping (m)
  f64 prev_sig_x, prev_sig_y;           // previous relaxation lengths for unload-spike-free transient scaling (m)
  // Per-1/120s-step transcendental cache (constant across all 8 inner substeps; invalidated automatically if T, P, wear or compound changes)
  f64 cache_tz[3], cache_tb, cache_p, cache_wear;
  f64 cache_lam_z[3], cache_lam_k, cache_rr_p, cache_lam_wear;
  int cache_valid;
  f64 water, lift, wake, wet_grip, spray;
  bool wet_valid;
  int compound;                         // 1 soft slick, 2 hard slick, 3 intermediate, 4 wet (inside SimWorld)
  // Per-1/120s-step cached living-road lattice sample (read once on substep 0, deposited in sim_tyre_slow)
  int car_id;                           // shared across all 4 wheels of one car to prevent self-feeding
  int road_valid, road_si, road_i0, road_wi;
  f64 road_grip_mult, road_rubber, road_marbles, road_dirt, road_water_clear, road_temp_delta;
  f64 road_water_base, road_lx, road_ly;
  f64 acc_fy_wx, acc_fy_wy;             // world lateral force*h for outward marble fling direction
  f64 acc_road_dt;                      // time spent on ROAD/PAINT this step
};

void sim_tyre_fit(const SimTyre &, SimTyreState &, f64 temperature, int compound); // fit compound 1..4
void sim_tyre_pair(const SimTyre &t, SimTyreState &st0, SimTyreState &st1, const SimWheelIn &in0, const SimWheelIn &in1, f64 h, SimWheelOut &out0, SimWheelOut &out1);

// Internal barrier primitives exposed by ground.cpp to contact.cpp (read-only after sim_track)
struct TrackFace {
  V3 n, u_axis, v_axis;
  f64 u_off, v_off, plane_d;
  V3 verts[4];
  V3 bmin, bmax;
  int n_verts;                          // 3 triangle, 4 quad
  uint32_t flags;
};

struct TrackEdge {
  V3 p0, p1, n;                         // n is normalized crease bisector
};

int sim_query_faces(V3 bmin, V3 bmax, const TrackFace **out, int max_out, f64 &thickness);
int sim_query_edges(V3 bmin, V3 bmax, const TrackEdge **out, int max_out);
f64 sim_track_smooth_max_dev();         // max vertical lift of cubic smoothing over road triangles (m)
struct RoadSample {
  int valid, si, i0, wi;
  f64 grip_mult, rubber, marbles, dirt, water_clear, temp_delta, off, lx, ly;
};

int sim_road_alloc_car_id();
int sim_ground_patch(V3 hub, V3 xw, V3 yw, f64 a_s, f64 b_s, int area[4], int &line_seg, bool fine, SimGround out[4], f64 &off, RoadSample *road_io = nullptr, bool refresh_road = true);
void sim_road_deposit(int car_id, int si, int i0, int wi, f64 dt, f64 p_fric, f64 q_to_road, f64 fz, f64 fy_abs,
                      f64 v_spd, f64 wear_fac, f64 dirt_drop, f64 dirt_tyre,
                      f64 water_base, f64 drain, f64 pickup_take, f64 T_s,
                      int outward_dir, f64 &dirt_pickup_out);
bool sim_ground_z(f64 x, f64 y, f64 z, int &area, f64 &hz, V3 &normal); // fast height+normal query (no ISO, no racing line)
bool sim_ground_floor(f64 x, f64 y, f64 pw_z, f64 z_above, int &area, f64 &hz, V3 &normal); // exact floor penetration test (skips patch+unit when well above ground)
// Living road lattice along the racing line (pointer-free POD inside SimWorld, ~340 KB)
static constexpr int ROAD_S = 1024, ROAD_W = 16, ROAD_CARS = CARS, ROAD_PEND = 16;

struct RoadPendCell {
  int16_t si, wi, w1, w2;
  int16_t out_dir, age;
  float d_rub, d_marb, d_marb_sweep, d_dirt_add, d_dirt_sweep, d_water_clear, water_base, d_temp;
};

struct RoadCarTrail {
  int car_id, step_stamp, min_i0, n_pend;
  RoadPendCell cell[ROAD_PEND];
};

struct SimRoadState {
  int init_done, sweep_idx, steps, next_car_id;
  int fit_wheel, _pad;
  f64 init_rubber, lap_length;
  float rubber[ROAD_S][ROAD_W];
  float marbles[ROAD_S][ROAD_W];
  float dirt[ROAD_S][ROAD_W];
  float water_clear[ROAD_S][ROAD_W];
  float temp_delta[ROAD_S][ROAD_W];
  RoadCarTrail trails[ROAD_CARS];
};

extern SimRoadState *sim_world_road() __attribute__((weak)); // world.cpp storage inside SimWorld
void sim_road_step(f64 dt);                                  // once per 120 Hz step relaxation sweep

void sim_cones_reset();                 // clears placed trackside cones (called by sim_track)
extern SimCone *sim_world_cones(int *&count_ptr) __attribute__((weak)); // world.cpp storage inside SimWorld
