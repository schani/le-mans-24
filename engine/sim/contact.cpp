// Rigid-body contacts: track walls (Faces + Edges), car-car OBBs (SAT + clipped manifold),
// and underbody skid points, solved with Erin Catto Sequential Impulses + Split Impulse.
// Stateless per substep (100% snapshot-safe for sim_world save/restore) and energy non-creating.
#include "tyre.h"

namespace {

static constexpr int MAX_CONTACTS = 1024;
static constexpr f64 V_REST_THRESH = 1.0; // m/s: below this, restitution = 0 (no resting bounce)
static constexpr f64 PEN_SLOP = 0.004;    // 4 mm penetration slop for position solver
static constexpr f64 CHAMFER_R = 0.08;    // 8 cm vertical corner chamfer on car OBBs

struct Contact {
  int a, b;                             // a: body index 0..n-1; b: body index >=0, -1 wall, -2 ground
  V3 point, normal;                     // normal points from B to A (pushing A)
  V3 t1, t2;                            // orthonormal tangent basis
  V3 ra, rb;                            // lever arms from CoM of A and B
  f64 pen, mu, rest;
  f64 kn, kt1, kt2;                     // inverse effective masses
  f64 vn0;                              // initial normal approach velocity
  f64 jn, jt1, jt2;                     // accumulated velocity impulses
  f64 jn_pos;                           // accumulated split-impulse position correction
};

struct BodyCache {
  M3 m;
  V3 center_w, half_ext;
  f64 radius;
  SimBody saved;                        // for restoring mode == 2 bodies after impulse calculation
};

static inline V3 inv_i_mul(const M3 &m, V3 inv_i, V3 v) {
  return out(m, each(inv_i, in(m, v)));
}

static inline void make_basis(V3 n, V3 &t1, V3 &t2) {
  V3 ref = abs(n.z) < 0.9 ? V3{0, 0, 1} : V3{1, 0, 0};
  t1 = unit(cross(ref, n));
  t2 = cross(n, t1);
}

static inline f64 eff_mass(const SimBody &a, const M3 &ma, V3 ra,
                           const SimBody *b, const M3 *mb, V3 rb, V3 dir) {
  f64 k = a.inv_mass;
  const V3 rxa = cross(ra, dir);
  k += dot(cross(inv_i_mul(ma, a.inv_inertia, rxa), ra), dir);
  if (b) {
    k += b->inv_mass;
    const V3 rxb = cross(rb, dir);
    k += dot(cross(inv_i_mul(*mb, b->inv_inertia, rxb), rb), dir);
  }
  return k > 1e-12 ? 1.0 / k : 0.0;
}

static void push_contact(Contact *cs, int &nc, int a, int b, V3 pt, V3 n, f64 pen, f64 mu, f64 rest) {
  if (nc >= MAX_CONTACTS) return;
  Contact &c = cs[nc++];
  c = {};
  c.a = a; c.b = b; c.point = pt; c.normal = n; c.pen = pen; c.mu = mu; c.rest = rest;
  make_basis(n, c.t1, c.t2);
}

// Compute OBB world AABB
static void obb_aabb(const BodyCache &bc, f64 pad, V3 &bmin, V3 &bmax) {
  const V3 ex = {abs(bc.m.x.x) * bc.half_ext.x + abs(bc.m.y.x) * bc.half_ext.y + abs(bc.m.z.x) * bc.half_ext.z + pad,
                 abs(bc.m.x.y) * bc.half_ext.x + abs(bc.m.y.y) * bc.half_ext.y + abs(bc.m.z.y) * bc.half_ext.z + pad,
                 abs(bc.m.x.z) * bc.half_ext.x + abs(bc.m.y.z) * bc.half_ext.y + abs(bc.m.z.z) * bc.half_ext.z + pad};
  bmin = bc.center_w - ex;
  bmax = bc.center_w + ex;
}

// ---- 1. Underbody skid points (and roof corners when rolled/inverted) against smoothed ground ----
static void detect_floor(const SimBody &b, const BodyCache &bc, int idx, Contact *cs, int &nc) {
  const int sk = min(6, max(0, b.skids));
  int area = -1;
  for (int i = 0; i < sk; i++) {
    const V3 pw = b.pos + out(bc.m, b.skid[i]);
    f64 gz; V3 gn;
    if (!sim_ground_floor(pw.x, pw.y, pw.z, 0.5, area, gz, gn)) continue;
    const f64 pen = (gz - pw.z) * max(0.3, gn.z);
    if (pen > 0.0) {
      push_contact(cs, nc, idx, -2, {pw.x, pw.y, gz}, gn, pen, 0.35, 0.05);
    }
  }
  // When tilted/inverted, test the 4 upper OBB corners so an upside-down car rests on its roof instead of sinking
  if (bc.m.z.z < 0.85) {
    const V3 c_loc = (b.box_min + b.box_max) * 0.5;
    for (int k = 0; k < 4; k++) {
      const V3 loc = {c_loc.x + ((k & 1) ? bc.half_ext.x : -bc.half_ext.x),
                      c_loc.y + ((k & 2) ? bc.half_ext.y : -bc.half_ext.y),
                      c_loc.z + bc.half_ext.z};
      const V3 pw = b.pos + out(bc.m, loc);
      f64 gz; V3 gn;
      if (!sim_ground_floor(pw.x, pw.y, pw.z, 0.8, area, gz, gn)) continue;
      const f64 pen = (gz - pw.z) * max(0.3, gn.z);
      if (pen > 0.0) {
        push_contact(cs, nc, idx, -2, {pw.x, pw.y, gz}, gn, pen, 0.42, 0.05);
      }
    }
  }
}

// ---- 2. Chamfered OBB against track wall Faces and crease Edges ----
static void detect_walls(const SimBody &b, const BodyCache &bc, int idx, Contact *cs, int &nc) {
  V3 bmin, bmax;
  obb_aabb(bc, 0.40, bmin, bmax);
  const TrackFace *faces[64];
  f64 thickness = 0.20;
  const int nf = sim_query_faces(bmin, bmax, faces, 64, thickness);

  const f64 r_ch = min(CHAMFER_R, 0.25 * min(bc.half_ext.x, bc.half_ext.y));
  const V3 he_in = {max(0.05, bc.half_ext.x - r_ch), max(0.05, bc.half_ext.y - r_ch), bc.half_ext.z};

  if (nf > 0) {
    const V3 c_loc = (b.box_min + b.box_max) * 0.5;
    // 8 OBB corners + 4 mid-height bumper/side points + car center (catches narrow wall panels & seam crossings)
    V3 pts[13];
    for (int k = 0; k < 8; k++) {
      const V3 loc = {c_loc.x + ((k & 1) ? he_in.x : -he_in.x),
                      c_loc.y + ((k & 2) ? he_in.y : -he_in.y),
                      c_loc.z + ((k & 4) ? he_in.z : -he_in.z)};
      pts[k] = b.pos + out(bc.m, loc);
    }
    pts[8]  = b.pos + out(bc.m, {c_loc.x + he_in.x, c_loc.y,           c_loc.z});
    pts[9]  = b.pos + out(bc.m, {c_loc.x - he_in.x, c_loc.y,           c_loc.z});
    pts[10] = b.pos + out(bc.m, {c_loc.x,           c_loc.y + he_in.y, c_loc.z});
    pts[11] = b.pos + out(bc.m, {c_loc.x,           c_loc.y - he_in.y, c_loc.z});
    pts[12] = bc.center_w;

    for (int fi = 0; fi < nf; fi++) {
      const TrackFace &f = *faces[fi];
      const f64 plane_front = f.plane_d + thickness;
      // Center-side slab check: skip walls whose back clearly faces the car (e.g. pit lane behind a thin pit wall),
      // but NEVER drop penetrating corners when the car center is on the track side or wedged up to 0.75 m into the wall.
      const f64 dc = dot(bc.center_w, f.n) - plane_front;
      if (dc < -thickness - 0.65 || dc > bc.radius + r_ch) continue;
      // At Suzuka and Donington some grass triangles also have downward-facing undersides.
      // A car above one must not be pushed through the ground by its roof.
      if (f.n.z < -0.5 && dc < 0.0) continue;
      const f64 u_pad = (r_ch + 0.12) * length(f.u_axis);
      const f64 v_pad = (r_ch + 0.12) * length(f.v_axis);
      const bool quad = (f.flags & 0x08000000u) != 0;

      // Keep up to the 4 deepest penetrating sample points per wall face (symmetric on flat head-on hits, bounded in piles)
      int best_k[4] = {-1, -1, -1, -1};
      f64 best_pen[4] = {0.0, 0.0, 0.0, 0.0};
      V3 best_proj[4] = {};
      for (int k = 0; k < 13; k++) {
        const f64 d_plane = dot(pts[k], f.n) - plane_front;
        const f64 d = d_plane - r_ch;
        if (d >= 0.0) continue;
        const f64 pen = -d;
        if (pen > 3.5) continue;
        const V3 proj = pts[k] - f.n * d_plane;
        const f64 u = f.u_off - dot(proj, f.u_axis);
        if (u < -u_pad || u > 1.0 + u_pad) continue;
        const f64 v = f.v_off - dot(proj, f.v_axis);
        if (v < -v_pad) continue;
        if (quad) { if (v > 1.0 + v_pad) continue; }
        else      { if (u + v > 1.0 + max(u_pad, v_pad)) continue; }
        for (int j = 0; j < 4; j++) {
          if (best_k[j] < 0 || pen > best_pen[j]) {
            for (int m = 3; m > j; m--) {
              best_pen[m] = best_pen[m - 1]; best_k[m] = best_k[m - 1]; best_proj[m] = best_proj[m - 1];
            }
            best_pen[j] = pen; best_k[j] = k; best_proj[j] = proj;
            break;
          }
        }
      }
      for (int j = 0; j < 4; j++) {
        if (best_k[j] < 0) continue;
        // Deduplicate near-identical wall contacts across adjacent triangle seams (prevents double restitution kicks)
        bool merged = false;
        for (int c_i = nc - 1; c_i >= 0 && cs[c_i].a == idx && cs[c_i].b == -1; c_i--) {
          if (dot(cs[c_i].normal, f.n) > 0.95 && dot(cs[c_i].point - best_proj[j], cs[c_i].point - best_proj[j]) < 0.04) {
            if (best_pen[j] > cs[c_i].pen) { cs[c_i].pen = best_pen[j]; cs[c_i].point = best_proj[j]; cs[c_i].normal = f.n; make_basis(f.n, cs[c_i].t1, cs[c_i].t2); }
            merged = true; break;
          }
        }
        if (!merged) push_contact(cs, nc, idx, -1, best_proj[j], f.n, best_pen[j], 0.25, 0.12);
      }
    }
  }

  // Crease bevel Edges: smooths snagging at convex wall corners
  const TrackEdge *edges[32];
  const int ne = sim_query_edges(bmin, bmax, edges, 32);
  for (int ei = 0; ei < ne; ei++) {
    const TrackEdge &e = *edges[ei];
    const V3 seg = e.p1 - e.p0;
    const f64 sl2 = dot(seg, seg);
    if (sl2 < 1e-8) continue;
    // Closest point on edge to car centre
    const f64 t = clamp(dot(bc.center_w - e.p0, seg) / sl2, 0.0, 1.0);
    const V3 pe = e.p0 + seg * t;
    // Transform edge point into car OBB local space
    const V3 pl = in(bc.m, pe - bc.center_w);
    const V3 clamped = {clamp(pl.x, -he_in.x, he_in.x), clamp(pl.y, -he_in.y, he_in.y), clamp(pl.z, -he_in.z, he_in.z)};
    const V3 diff_l = pl - clamped;
    const f64 dist = length(diff_l);
    if (dist < r_ch) {
      // Only activate if car centre is on the positive (track) side of the crease normal
      if (dot(bc.center_w - pe, e.n) >= -0.25) {
        push_contact(cs, nc, idx, -1, pe, e.n, r_ch - dist, 0.25, 0.12);
      }
    }
  }
}

// ---- 3. Car-Car OBB vs OBB: 3D SAT + Sutherland-Hodgman clipped manifold ----
static inline f64 obb_proj_radius(const M3 &m, V3 he, V3 axis) {
  return abs(dot(m.x, axis)) * he.x + abs(dot(m.y, axis)) * he.y + abs(dot(m.z, axis)) * he.z;
}

static inline V3 obb_axis(const M3 &m, int i) { return i == 0 ? m.x : (i == 1 ? m.y : m.z); }
static inline f64 vec_comp(V3 v, int i) { return i == 0 ? v.x : (i == 1 ? v.y : v.z); }

static int clip_poly_plane(const V3 *in_pts, int n_in, V3 *out_pts, V3 plane_n, f64 plane_d) {
  if (n_in <= 0) return 0;
  int n_out = 0;
  V3 a = in_pts[n_in - 1];
  f64 da = dot(a, plane_n) - plane_d;
  for (int i = 0; i < n_in; i++) {
    const V3 b = in_pts[i];
    const f64 db = dot(b, plane_n) - plane_d;
    if (da <= 0.0) {
      if (n_out < 8) out_pts[n_out++] = a;
      if (db > 0.0) {
        const f64 t = da / (da - db);
        if (n_out < 8) out_pts[n_out++] = a + (b - a) * t;
      }
    } else if (db <= 0.0) {
      const f64 t = da / (da - db);
      if (n_out < 8) out_pts[n_out++] = a + (b - a) * t;
    }
    a = b; da = db;
  }
  return n_out;
}

static void support_edge(const BodyCache &bc, V3 dir, V3 &e0, V3 &e1, int edge_axis) {
  const V3 d_loc = in(bc.m, dir);
  V3 p = {d_loc.x >= 0 ? bc.half_ext.x : -bc.half_ext.x,
          d_loc.y >= 0 ? bc.half_ext.y : -bc.half_ext.y,
          d_loc.z >= 0 ? bc.half_ext.z : -bc.half_ext.z};
  V3 p0 = p, p1 = p;
  if (edge_axis == 0) { p0.x = -bc.half_ext.x; p1.x = bc.half_ext.x; }
  else if (edge_axis == 1) { p0.y = -bc.half_ext.y; p1.y = bc.half_ext.y; }
  else { p0.z = -bc.half_ext.z; p1.z = bc.half_ext.z; }
  e0 = bc.center_w + out(bc.m, p0);
  e1 = bc.center_w + out(bc.m, p1);
}

static V3 closest_pt_edges(V3 p1, V3 q1, V3 p2, V3 q2) {
  const V3 d1 = q1 - p1, d2 = q2 - p2, r = p1 - p2;
  const f64 a = dot(d1, d1), e = dot(d2, d2), f = dot(d2, r);
  const f64 c = dot(d1, r), b = dot(d1, d2);
  const f64 denom = a * e - b * b;
  f64 s = denom > 1e-12 ? clamp((b * f - c * e) / denom, 0.0, 1.0) : 0.0;
  f64 t = e > 1e-12 ? (b * s + f) / e : 0.0;
  if (t < 0.0) { t = 0.0; s = a > 1e-12 ? clamp(-c / a, 0.0, 1.0) : 0.0; }
  else if (t > 1.0) { t = 1.0; s = a > 1e-12 ? clamp((b - c) / a, 0.0, 1.0) : 0.0; }
  return (p1 + d1 * s + p2 + d2 * t) * 0.5;
}

static void detect_obb_obb(const BodyCache &ca, const BodyCache &cb, int ia, int ib, Contact *cs, int &nc) {
  const V3 d = ca.center_w - cb.center_w;
  if (dot(d, d) > sq(ca.radius + cb.radius + 0.05)) return;

  const bool same_level = ca.m.z.z > 0.70 && cb.m.z.z > 0.70 && abs(d.z) < 0.50;
  f64 min_pen = 1e18;
  f64 best_score = 1e18;
  V3 best_axis = {0, 0, 1};
  int best_type = -1; // 0..2 face of A, 3..5 face of B, 6..14 edge-edge (i*3+j)

  auto test_axis = [&](V3 ax, int type, f64 bias) -> bool {
    const f64 l2 = dot(ax, ax);
    if (l2 < 1e-10) return true;
    ax = ax * (1.0 / sqrt(l2));
    const f64 ra = obb_proj_radius(ca.m, ca.half_ext, ax);
    const f64 rb = obb_proj_radius(cb.m, cb.half_ext, ax);
    const f64 pen = ra + rb - abs(dot(d, ax));
    if (pen <= 0.0) return false;
    // Prevent cars on the same road level from choosing a steep/vertical separating axis and climbing onto each other
    f64 score = pen * bias;
    if (same_level && abs(ax.z) > 0.35) score *= 3.0;
    if (score < best_score) {
      best_score = score;
      min_pen = pen;
      best_axis = dot(d, ax) >= 0.0 ? ax : -ax; // points from B to A
      best_type = type;
    }
    return true;
  };

  for (int i = 0; i < 3; i++) if (!test_axis(obb_axis(ca.m, i), i, 1.0)) return;
  for (int i = 0; i < 3; i++) if (!test_axis(obb_axis(cb.m, i), 3 + i, 1.0)) return;
  for (int i = 0; i < 3; i++) {
    for (int j = 0; j < 3; j++) {
      if (!test_axis(cross(obb_axis(ca.m, i), obb_axis(cb.m, j)), 6 + i * 3 + j, 1.05)) return;
    }
  }
  if (best_type < 0) return;

  // Flatten slightly pitched normals on same-level touches so low noses/rolled fenders push horizontally instead of wedging
  V3 contact_n = best_axis;
  if (same_level && abs(contact_n.z) < 0.65) {
    const f64 hlen = sqrt(contact_n.x * contact_n.x + contact_n.y * contact_n.y);
    if (hlen > 1e-6) contact_n = {contact_n.x / hlen, contact_n.y / hlen, 0.0};
  }

  if (best_type >= 6) {
    const int ea = (best_type - 6) / 3, eb = (best_type - 6) % 3;
    V3 a0, a1, b0, b1;
    support_edge(ca, -best_axis, a0, a1, ea);
    support_edge(cb,  best_axis, b0, b1, eb);
    const V3 pt = closest_pt_edges(a0, a1, b0, b1);
    push_contact(cs, nc, ia, ib, pt, contact_n, min_pen, 0.22, 0.15);
    return;
  }

  // Face-face manifold via Sutherland-Hodgman clipping
  const bool ref_is_a = (best_type < 3);
  const BodyCache &ref = ref_is_a ? ca : cb;
  const BodyCache &inc = ref_is_a ? cb : ca;
  const int ref_ax_i = ref_is_a ? best_type : (best_type - 3);
  // Reference outward face normal points from ref toward inc
  const V3 ref_n = ref_is_a ? -best_axis : best_axis;
  const V3 ref_u = obb_axis(ref.m, (ref_ax_i + 1) % 3);
  const V3 ref_v = obb_axis(ref.m, (ref_ax_i + 2) % 3);
  const f64 ref_h = vec_comp(ref.half_ext, ref_ax_i);
  const f64 ref_hu = vec_comp(ref.half_ext, (ref_ax_i + 1) % 3);
  const f64 ref_hv = vec_comp(ref.half_ext, (ref_ax_i + 2) % 3);
  const V3 ref_face_c = ref.center_w + ref_n * ref_h;

  // Find most anti-parallel face on incident box
  int inc_ax_i = 0; f64 min_dot = 1e18;
  for (int i = 0; i < 3; i++) {
    const V3 ax = obb_axis(inc.m, i);
    const f64 dp = dot(ax, ref_n);
    if (dp < min_dot) { min_dot = dp; inc_ax_i = i; }
    if (-dp < min_dot) { min_dot = -dp; inc_ax_i = i + 3; }
  }
  const int iax = inc_ax_i % 3;
  const f64 isign = inc_ax_i < 3 ? 1.0 : -1.0;
  const V3 inc_n = obb_axis(inc.m, iax) * isign;
  const V3 inc_u = obb_axis(inc.m, (iax + 1) % 3) * vec_comp(inc.half_ext, (iax + 1) % 3);
  const V3 inc_v = obb_axis(inc.m, (iax + 2) % 3) * vec_comp(inc.half_ext, (iax + 2) % 3);
  const V3 inc_c = inc.center_w + inc_n * vec_comp(inc.half_ext, iax);

  V3 poly_a[8], poly_b[8];
  poly_a[0] = inc_c - inc_u - inc_v;
  poly_a[1] = inc_c + inc_u - inc_v;
  poly_a[2] = inc_c + inc_u + inc_v;
  poly_a[3] = inc_c - inc_u + inc_v;

  int np = 4;
  np = clip_poly_plane(poly_a, np, poly_b,  ref_u, dot(ref_face_c,  ref_u) + ref_hu);
  np = clip_poly_plane(poly_b, np, poly_a, -ref_u, dot(ref_face_c, -ref_u) + ref_hu);
  np = clip_poly_plane(poly_a, np, poly_b,  ref_v, dot(ref_face_c,  ref_v) + ref_hv);
  np = clip_poly_plane(poly_b, np, poly_a, -ref_v, dot(ref_face_c, -ref_v) + ref_hv);

  const f64 ref_d = dot(ref_face_c, ref_n);
  int added = 0;
  for (int i = 0; i < np && added < 4; i++) {
    const f64 sep = dot(poly_a[i], ref_n) - ref_d;
    if (sep <= 0.002) {
      const f64 pen = max(0.0, -sep);
      const V3 pt = poly_a[i] - ref_n * (0.5 * sep);
      push_contact(cs, nc, ia, ib, pt, contact_n, pen, 0.22, 0.15);
      added++;
    }
  }
  if (added == 0) {
    push_contact(cs, nc, ia, ib, (ca.center_w + cb.center_w) * 0.5, contact_n, min_pen, 0.22, 0.15);
  }
}

static BodyCache g_bc[CARS];
static Contact g_cs[MAX_CONTACTS];

// Lightweight dynamic trackside cones (mass ~2.0 kg, base radius 0.19 m, height 0.66 m matching web/props.js)
// Stored in SimWorld via sim_world_cones() when linked with world.cpp (bit-for-bit save/restore),
// with a fallback buffer for standalone tyre/contact rig builds.
static constexpr f64 CONE_MASS = 2.0, CONE_RADIUS = 0.20, CONE_HALF_H = 0.30, CONE_INERTIA = 0.08;
static SimCone g_cones_fallback[CONES];
static int g_n_cones_fallback = 0;

static inline SimCone *cone_buf(int *&count_ptr) {
  if (sim_world_cones) return sim_world_cones(count_ptr);
  count_ptr = &g_n_cones_fallback;
  return g_cones_fallback;
}

static void step_cones(SimBody *bodies, const BodyCache *bc, int n, f64 h) {
  int *n_ptr = nullptr;
  SimCone *cones = cone_buf(n_ptr);
  const int n_cones = *n_ptr;
  if (n_cones <= 0) return;
  for (int ci = 0; ci < n_cones; ci++) {
    SimCone &cone = cones[ci];
    if (cone.active < 0.5) continue;

    // 1. Check collision against all active car OBBs
    const V3 pc = {cone.pos.x, cone.pos.y, cone.pos.z + CONE_HALF_H};
    for (int i = 0; i < n; i++) {
      if (bodies[i].mode == 0) continue;
      const V3 dc = pc - bc[i].center_w;
      const f64 r_sum = bc[i].radius + CONE_RADIUS;
      if (dot(dc, dc) > r_sum * r_sum) continue;
      const V3 pl = in(bc[i].m, dc);
      const V3 he = bc[i].half_ext;
      const V3 cl = {clamp(pl.x, -he.x, he.x), clamp(pl.y, -he.y, he.y), clamp(pl.z, -he.z, he.z)};
      const V3 diff_l = pl - cl;
      const f64 d2 = dot(diff_l, diff_l);
      if (d2 >= CONE_RADIUS * CONE_RADIUS) continue;

      const f64 dist = sqrt(d2);
      V3 n_w;
      f64 pen;
      if (dist > 1e-6) {
        n_w = out(bc[i].m, diff_l * (1.0 / dist));
        pen = CONE_RADIUS - dist;
      } else {
        // Cone center inside car box: push outward horizontally along shortest local exit
        const f64 dx = he.x - abs(pl.x), dy = he.y - abs(pl.y);
        V3 nl = dx < dy ? V3{pl.x >= 0 ? 1.0 : -1.0, 0, 0} : V3{0, pl.y >= 0 ? 1.0 : -1.0, 0};
        n_w = out(bc[i].m, nl);
        pen = CONE_RADIUS + min(dx, dy);
      }

      const V3 ra = pc - bodies[i].pos;
      const V3 v_car = bodies[i].vel + cross(bodies[i].omega, ra);
      const f64 vn = dot(cone.vel - v_car, n_w);
      const f64 impact = max(0.0, -vn);
      const f64 inv_m_car = (bodies[i].mode == 1 || bodies[i].mode == 3) ? bodies[i].inv_mass : 0.0;
      const f64 jn = vn < 0.0 ? -(1.0 + 0.35) * vn / (1.0 / CONE_MASS + inv_m_car) : 0.0;

      if (jn > 0.0) {
        // Cone bounces off bumper with realistic upward kick & tumble
        cone.vel += n_w * (jn / CONE_MASS);
        cone.vel.z += min(5.0, 0.28 * impact);
        const V3 spin_add = cross(V3{0, 0, -0.18}, n_w * (jn / CONE_INERTIA));
        cone.omega += spin_add;
        const f64 om_len = length(cone.omega);
        if (om_len > 35.0) cone.omega = cone.omega * (35.0 / om_len);
        // Physical reaction impulse on car (tiny ~0.16% of car mass)
        if (inv_m_car > 0.0) {
          bodies[i].vel   -= n_w * (jn * inv_m_car);
          bodies[i].omega -= inv_i_mul(bc[i].m, bodies[i].inv_inertia, cross(ra, n_w * jn));
        }
        if (cone.hit < 0.5 || impact > 1.5) {
          sim_event(i, -3, impact, jn, pc, n_w);
        }
        cone.hit = 1.0;
      }
      // Push cone clear of car bumper
      cone.pos += n_w * (pen + 0.01);
    }

    // 2. Integrate struck/moving cones under gravity, ground bounce/friction, and wall bounce
    if (cone.hit < 0.5) continue;
    const f64 v2 = dot(cone.vel, cone.vel), w2 = dot(cone.omega, cone.omega);
    if (v2 < 1e-4 && w2 < 1e-3) {
      int ah = -1; f64 gz; V3 gn;
      if (sim_ground_z(cone.pos.x, cone.pos.y, cone.pos.z + 0.5, ah, gz, gn) && cone.pos.z <= gz + 0.02) {
        cone.vel = {}; cone.omega = {};
        continue;
      }
    }
    cone.vel.z -= GRAVITY * h;
    // Aerodynamic drag on flying hollow cone (Cd*A ~ 0.14 m^2, rho = 1.2)
    const f64 v_spd = sqrt(v2);
    if (v_spd > 0.5) {
      const f64 drag_f = min(0.5, (0.5 * 1.2 * 0.14 / CONE_MASS) * v_spd * h);
      cone.vel = cone.vel * (1.0 - drag_f);
    }
    cone.pos += cone.vel * h;
    if (w2 > 1e-12) cone.q = unit(turn(cone.omega * h) * cone.q);

    // Ground contact (cone base or side resting radius ~0.14 m when tumbled)
    int ah = -1; f64 gz; V3 gn;
    if (sim_ground_z(cone.pos.x, cone.pos.y, cone.pos.z + 1.0, ah, gz, gn)) {
      const f64 up_z = abs(1.0 - 2.0 * (cone.q.x * cone.q.x + cone.q.y * cone.q.y));
      const f64 rest_h = mix(0.14, 0.0, up_z);
      if (cone.pos.z < gz + rest_h) {
        cone.pos.z = gz + rest_h;
        const f64 vn = dot(cone.vel, gn);
        if (vn < 0.0) {
          const f64 rest = vn < -1.0 ? 0.28 : 0.0;
          cone.vel -= gn * ((1.0 + rest) * vn);
        }
        // Sliding friction & spin damping on ground
        const V3 vt = cone.vel - gn * dot(cone.vel, gn);
        const f64 vt_l = length(vt);
        if (vt_l > 1e-6) {
          const f64 drop = min(vt_l, 0.65 * GRAVITY * h);
          cone.vel -= vt * (drop / vt_l);
        }
        cone.omega = cone.omega * exp(-6.0 * h);
      }
    }

    // Track wall bounce for flying cones
    const TrackFace *faces[16]; f64 thk = 0.20;
    const V3 cbmin = cone.pos - V3{0.4, 0.4, 0.4}, cbmax = cone.pos + V3{0.4, 0.4, 0.8};
    const int nf = sim_query_faces(cbmin, cbmax, faces, 16, thk);
    for (int fi = 0; fi < nf; fi++) {
      const TrackFace &f = *faces[fi];
      const f64 d = dot(cone.pos, f.n) - (f.plane_d + thk);
      if (d < CONE_RADIUS && d > -thk - 0.5) {
        const V3 proj = cone.pos - f.n * d;
        const f64 u = f.u_off - dot(proj, f.u_axis);
        const f64 v = f.v_off - dot(proj, f.v_axis);
        const bool quad = (f.flags & 0x08000000u) != 0;
        if (u >= -0.05 && u <= 1.05 && v >= -0.05 && (quad ? v <= 1.05 : u + v <= 1.05)) {
          cone.pos += f.n * (CONE_RADIUS - d);
          const f64 vn = dot(cone.vel, f.n);
          if (vn < 0.0) cone.vel -= f.n * (1.35 * vn);
        }
      }
    }
  }
}

} // namespace

void sim_cones_reset() {
  int *n_ptr = nullptr;
  SimCone *cones = cone_buf(n_ptr);
  __builtin_memset(cones, 0, sizeof(SimCone) * CONES);
  *n_ptr = 0;
}

OUTSIDE(int, sim_cones)(const f64 *xyz, int count) {
  sim_cones_reset();
  if (!xyz || count <= 0) return 0;
  int *n_ptr = nullptr;
  SimCone *cones = cone_buf(n_ptr);
  const int n = min(count, CONES);
  int ah = -1;
  for (int i = 0; i < n; i++) {
    f64 x = xyz[i * 3 + 0], y = xyz[i * 3 + 1], z = xyz[i * 3 + 2];
    f64 gz; V3 gn;
    if (sim_ground_z(x, y, z + 1.0, ah, gz, gn)) z = gz;
    cones[i] = {{x, y, z}, {1, 0, 0, 0}, {0, 0, 0}, {0, 0, 0}, 1.0, 0.0};
  }
  *n_ptr = n;
  return n;
}

OUTSIDE(SimCone *, sim_cone_states)() {
  int *n_ptr = nullptr;
  return cone_buf(n_ptr);
}
OUTSIDE(int, sim_cone_count)() {
  int *n_ptr = nullptr;
  (void)cone_buf(n_ptr);
  return *n_ptr;
}

void sim_contacts(SimBody *bodies, int n, f64 h) {
  if (!bodies || n <= 0) return;
  if (n > CARS) n = CARS;

  BodyCache *bc = g_bc;
  for (int i = 0; i < n; i++) {
    if (bodies[i].mode == 0) continue;
    bc[i].saved = bodies[i];
    bc[i].m = axes(bodies[i].q);
    const V3 c_loc = (bodies[i].box_min + bodies[i].box_max) * 0.5;
    bc[i].half_ext = (bodies[i].box_max - bodies[i].box_min) * 0.5;
    bc[i].center_w = bodies[i].pos + out(bc[i].m, c_loc);
    bc[i].radius = length(bc[i].half_ext);
  }

  // Trackside cones (other = -3); zero cost when no cones placed
  step_cones(bodies, bc, n, h);

  Contact *cs = g_cs;
  int nc = 0;

  // 1. Floor & wall contacts for simulated cars (mode 1 or 3)
  for (int i = 0; i < n; i++) {
    if (bodies[i].mode != 1 && bodies[i].mode != 3) continue;
    detect_floor(bodies[i], bc[i], i, cs, nc);
    detect_walls(bodies[i], bc[i], i, cs, nc);
  }

  // 2. Car-car contacts (all pairs where both exist and at least one is simulated)
  for (int i = 0; i < n; i++) {
    if (bodies[i].mode == 0) continue;
    for (int j = i + 1; j < n; j++) {
      if (bodies[j].mode == 0) continue;
      if (bodies[i].mode == 2 && bodies[j].mode == 2) continue;
      detect_obb_obb(bc[i], bc[j], i, j, cs, nc);
    }
  }
  if (nc == 0) return;

  // 3. Precompute effective masses & initial relative velocities
  for (int k = 0; k < nc; k++) {
    Contact &c = cs[k];
    const SimBody &a = bodies[c.a];
    const SimBody *b = c.b >= 0 ? &bodies[c.b] : nullptr;
    const M3 *mb = c.b >= 0 ? &bc[c.b].m : nullptr;
    c.ra = c.point - a.pos;
    c.rb = b ? (c.point - b->pos) : V3{};
    c.kn  = eff_mass(a, bc[c.a].m, c.ra, b, mb, c.rb, c.normal);
    c.kt1 = eff_mass(a, bc[c.a].m, c.ra, b, mb, c.rb, c.t1);
    c.kt2 = eff_mass(a, bc[c.a].m, c.ra, b, mb, c.rb, c.t2);
    const V3 va = a.vel + cross(a.omega, c.ra);
    const V3 vb = b ? (b->vel + cross(b->omega, c.rb)) : V3{};
    c.vn0 = dot(va - vb, c.normal);
  }

  auto apply_vel_impulse = [&](const Contact &c, V3 imp) {
    SimBody &a = bodies[c.a];
    a.vel   += imp * a.inv_mass;
    a.omega += inv_i_mul(bc[c.a].m, a.inv_inertia, cross(c.ra, imp));
    if (c.b >= 0) {
      SimBody &b = bodies[c.b];
      b.vel   -= imp * b.inv_mass;
      b.omega -= inv_i_mul(bc[c.b].m, b.inv_inertia, cross(c.rb, imp));
    }
  };

  // 4. Velocity PGS (Sequential Impulses): 10 iterations, zero Baumgarte bias -> strictly energy non-creating
  for (int iter = 0; iter < 10; iter++) {
    for (int k = 0; k < nc; k++) {
      Contact &c = cs[k];
      const SimBody &a = bodies[c.a];
      const SimBody *b = c.b >= 0 ? &bodies[c.b] : nullptr;
      const V3 vrel = (a.vel + cross(a.omega, c.ra)) - (b ? (b->vel + cross(b->omega, c.rb)) : V3{});

      // Normal impulse with restitution threshold
      const f64 vn = dot(vrel, c.normal);
      const f64 bias_e = c.vn0 < -V_REST_THRESH ? -c.rest * c.vn0 : 0.0;
      const f64 djn = -(vn - bias_e) * c.kn;
      const f64 jn_new = max(0.0, c.jn + djn);
      const f64 inc_n = jn_new - c.jn;
      c.jn = jn_new;
      if (inc_n != 0.0) apply_vel_impulse(c, c.normal * inc_n);

      // Isotropic 2D Coulomb friction cone
      const V3 vrel2 = (a.vel + cross(a.omega, c.ra)) - (b ? (b->vel + cross(b->omega, c.rb)) : V3{});
      const f64 djt1 = -dot(vrel2, c.t1) * c.kt1;
      const f64 djt2 = -dot(vrel2, c.t2) * c.kt2;
      f64 jt1_new = c.jt1 + djt1;
      f64 jt2_new = c.jt2 + djt2;
      const f64 max_f = c.mu * c.jn;
      const f64 mag2 = jt1_new * jt1_new + jt2_new * jt2_new;
      if (mag2 > max_f * max_f) {
        const f64 sc = max_f / sqrt(mag2);
        jt1_new *= sc;
        jt2_new *= sc;
      }
      const f64 inc_t1 = jt1_new - c.jt1, inc_t2 = jt2_new - c.jt2;
      c.jt1 = jt1_new; c.jt2 = jt2_new;
      if (inc_t1 != 0.0 || inc_t2 != 0.0) {
        apply_vel_impulse(c, c.t1 * inc_t1 + c.t2 * inc_t2);
      }
    }
  }

  // 5. Split-Impulse position correction: resolves penetration via pseudo-velocities (zero kinetic energy added)
  V3 pv[CARS] = {}, pw[CARS] = {};
  for (int iter = 0; iter < 4; iter++) {
    for (int k = 0; k < nc; k++) {
      Contact &c = cs[k];
      const f64 target = max(0.0, c.pen - PEN_SLOP) * 0.35;
      if (target <= 0.0) continue;
      const V3 dpa = pv[c.a] + cross(pw[c.a], c.ra);
      const V3 dpb = c.b >= 0 ? (pv[c.b] + cross(pw[c.b], c.rb)) : V3{};
      const f64 sep = dot(dpa - dpb, c.normal);
      const f64 dj = (target - sep) * c.kn;
      const f64 j_new = max(0.0, c.jn_pos + dj);
      const f64 inc = j_new - c.jn_pos;
      c.jn_pos = j_new;
      if (inc == 0.0) continue;
      const V3 imp = c.normal * inc;
      pv[c.a] += imp * bodies[c.a].inv_mass;
      pw[c.a] += inv_i_mul(bc[c.a].m, bodies[c.a].inv_inertia, cross(c.ra, imp));
      if (c.b >= 0) {
        pv[c.b] -= imp * bodies[c.b].inv_mass;
        pw[c.b] -= inv_i_mul(bc[c.b].m, bodies[c.b].inv_inertia, cross(c.rb, imp));
      }
    }
  }
  for (int i = 0; i < n; i++) {
    if (bodies[i].mode != 1 && bodies[i].mode != 3) continue;
    const f64 pl = length(pv[i]);
    if (pl > 0.15) pv[i] = pv[i] * (0.15 / pl);
    bodies[i].pos += pv[i];
    const f64 wl = length(pw[i]);
    if (wl > 1e-12) {
      const V3 w_clamped = wl > 0.06 ? pw[i] * (0.06 / wl) : pw[i];
      const Q dq = turn(w_clamped);
      // Co-rotate world omega with the positional depenetration so rotational KE (0.5 * ob^T I ob) is strictly invariant
      bodies[i].omega = out(axes(dq), bodies[i].omega);
      bodies[i].q = unit(dq * bodies[i].q);
    }
  }

  // 6. Restore mode-2 ("led from outside") bodies so their kinematics remain untouched
  for (int i = 0; i < n; i++) {
    if (bodies[i].mode == 2) {
      bodies[i].pos   = bc[i].saved.pos;
      bodies[i].q     = bc[i].saved.q;
      bodies[i].vel   = bc[i].saved.vel;
      bodies[i].omega = bc[i].saved.omega;
    }
  }

  // 7. Record strongest contact event per colliding pair and update hit / scrape diagnostics
  for (int k = 0; k < nc; k++) {
    const Contact &c = cs[k];
    if (c.jn <= 1e-6) continue;
    const SimBody &a = bodies[c.a];
    const SimBody *b = c.b >= 0 ? &bodies[c.b] : nullptr;
    const V3 vrel = (a.vel + cross(a.omega, c.ra)) - (b ? (b->vel + cross(b->omega, c.rb)) : V3{});
    const f64 vt = sqrt(sq(dot(vrel, c.t1)) + sq(dot(vrel, c.t2)));
    const f64 impact = max(0.0, -c.vn0);
    bodies[c.a].hit    = max(bodies[c.a].hit, impact);
    bodies[c.a].scrape = max(bodies[c.a].scrape, vt);
    if (c.b >= 0) {
      bodies[c.b].hit    = max(bodies[c.b].hit, impact);
      bodies[c.b].scrape = max(bodies[c.b].scrape, vt);
    }
    // Emit one event per (a, b) pair for the strongest contact in the manifold
    bool best_for_pair = true;
    for (int m = 0; m < nc; m++) {
      if (m == k) continue;
      if (cs[m].a == c.a && cs[m].b == c.b && (cs[m].jn > c.jn || (cs[m].jn == c.jn && m < k))) {
        best_for_pair = false; break;
      }
    }
    if (best_for_pair && (impact > 0.25 || c.jn > 50.0)) {
      sim_event(c.a, c.b, impact, c.jn, c.point, c.normal);
    }
  }
}
