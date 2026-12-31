#pragma once
// Tyre model parameters (fixed per axle) and mutable state (pointer-free POD inside sim_world).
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
  f64 pCy1, pDy1, pDy2, pDy3, pEy1, pEy2, pKy1, pKy2, pKy3, pKy4, pKy6, pKy7;
  f64 ppy1, ppy2, ppy3, ppy4, ppy5;
  // combined slip, aligning & overturning moments, rolling resistance
  f64 rBx1, rBx2, rCx1, rBy1, rBy2, rCy1;
  f64 qDz1, qDz2, qDz6, qDz8, qBz1, qBz2, qCz1, qEz1, qpz1;
  f64 qsx1, qsx2, qsy1, qsy3, qsy4, qsy8;
  // 3-node thermal, working window, wear & flat-spots
  f64 C_s, C_b, C_g;                    // heat capacities: surface, bulk, gas (J/K)
  f64 A_tread, A_side, G_sb, G_bg, G_ga, h_road, G_brake;
  f64 T_opt, w_cold, w_hot, mu_floor;   // working window (C) and cold/hot floor
  f64 k_wear, k_overheat, k_flat;
  f64 m_corner;                         // nominal corner mass for low-speed critical damping (kg)
};

static constexpr int FLAT_BINS = 16;

struct SimTyreState {
  f64 u, v;                             // contact-patch deflection lon/lat (m)
  f64 T_s, T_b, T_g;                    // surface, bulk, gas temperatures (C)
  f64 T_zone[3];                        // inner, middle, outer surface temperatures (C)
  f64 pressure;                         // current gauge pressure (bar)
  f64 wear, dirt;                       // 0..1 tread wear, 0..1 surface contamination
  f64 flat[FLAT_BINS];                  // circumferential flat-spot depth (m)
  // accumulated over the inner substeps of one 1/120 s step, consumed by sim_tyre_slow()
  f64 acc_p_fric, acc_p_hyst, acc_fz, acc_v, acc_camber, acc_dt, acc_dirt, acc_wear_mult;
  int area[4];                          // remembered ground area per enveloping cam (-1 none)
  int line_seg;                         // remembered racing-line segment (-1 none)
  f64 prev_rho;                         // previous radial compression for vertical damping (m)
};
