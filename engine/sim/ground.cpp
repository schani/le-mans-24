// Ground heightmap, road smoothing, kerbs, ISO 8608 roughness, racing line and wall rays.
// Reads the disc's .COLLISIONSCENE (FISH v107) and .PT2 directly from bytes into sim_take() memory.
#include "tyre.h"

namespace {

struct Reader {
  const uint8_t *p; int len, at;
  bool ok(int n) const { return at >= 0 && at + n <= len; }
  uint32_t u32() { uint32_t v = 0; if (ok(4)) __builtin_memcpy(&v, p + at, 4); at += 4; return v; }
  int32_t  i32() { int32_t  v = 0; if (ok(4)) __builtin_memcpy(&v, p + at, 4); at += 4; return v; }
  uint16_t u16() { uint16_t v = 0; if (ok(2)) __builtin_memcpy(&v, p + at, 2); at += 2; return v; }
  int16_t  i16() { int16_t  v = 0; if (ok(2)) __builtin_memcpy(&v, p + at, 2); at += 2; return v; }
  f64      f32() { float    v = 0; if (ok(4)) __builtin_memcpy(&v, p + at, 4); at += 4; return (f64)v; }
};

struct Grid2D {
  int gx, gy, n_sub, sub_size, shift, mask, n_idx;
  V3 min_c, inv;
  uint16_t *index_grid;
  int16_t  *sub_grids;
  uint32_t *sub_offsets;
  uint16_t *index_list;

  int cell_list(int cx, int cy) const {
    if (cx < 0 || cy < 0 || cx >= gx * sub_size || cy >= gy * sub_size) return 0;
    const uint16_t sub = index_grid[(cy >> shift) * gx + (cx >> shift)];
    if (!sub) return 0;
    const int s = (int)sub - 1;
    const int off = (int)sub_offsets[s] + (int)sub_grids[(s * sub_size + (cy & mask)) * sub_size + (cx & mask)];
    return (off > 0 && off < n_idx) ? off : 0;
  }
};

struct Area {
  f64 ux, uy, u0, vx, vy, v0;
  f64 g_u, g_v, g_w;                    // precomputed |grad(u)|, |grad(v)|, |grad(w)| for edge_paint
  uint32_t flags;
  uint16_t surf_idx, norm_idx;
  int32_t  patch_idx;                   // >= 0: index into cubic road patches
  f64 kerb_tx, kerb_ty;                 // unit tangent along kerb for fluted ribs
  uint8_t surface;                      // mapped SimSurface enum
  uint8_t edge_paint;                   // bitmask: bit 0 (v=0), bit 1 (u+v=1), bit 2 (u=0) borders non-road
};

// 10-coefficient cubic Bezier height patch over triangle (u_b, v_b, w_b) where u_b=1-u-v, v_b=u, w_b=v
struct RoadPatch {
  f64 b300, b030, b003;
  f64 b210, b120, b021, b012, b102, b201, b111;
  f64 det_inv, dx1, dy1, dx2, dy2;      // for world-space gradient from barycentric derivatives
};

struct LineSample {
  V3 pos;
  f64 s, tx, ty, heading, curve, slope, bank, speed, left, right, seg_len;
};

struct LineCell {
  int start, count;
};

struct RoadMeta {
  float left, right, curve, bank, lx, ly;
};

struct Track {
  bool loaded;
  int n_edges, n_faces, n_areas, n_surfaces, n_normals, n_patches;
  f64 face_thickness, def_height, snap_up;
  Grid2D edge_grid, face_grid, hm_grid;
  TrackEdge *edges;
  TrackFace *faces;
  Area *areas;
  V3 *surfaces;                         // z = a*x + b*y + c
  V3 *normals;
  RoadPatch *patches;
  f64 smooth_max_dev;
  // racing line (.PT2) resampled at ~5 m
  int n_line;
  f64 lap_length;
  LineSample *line;
  int lgx, lgy;
  f64 lmin_x, lmin_y, linv;
  LineCell *line_grid;
  int *line_indices;
  RoadMeta *road_meta;                  // ROAD_S stations of precomputed widths/curvature/bank/left-vec
};

static Track g_track;
static SimGround g_ask_ground;
static SimRoad g_ask_road;
static SimLine g_ask_line;
static SimRoadState g_road_fallback;

static inline SimRoadState *road_buf() {
  return sim_world_road ? sim_world_road() : &g_road_fallback;
}

// Surface physics properties (indexed by SimSurface enum)
// wet_drop is the macro-texture wet-asphalt baseline drop (for well-drained rubber);
// slick viscous-film loss and speed-dependent hydroplaning are applied per-tyre in tyre.cpp.
struct SurfProps { f64 grip, drag, rough_mult, wet_drop; };
static constexpr SurfProps SURF[SURFACES] = {
  /* AIR         */ {0.00, 0.000, 0.0, 0.00},
  /* ROAD        */ {1.00, 0.000, 1.0, 0.22},
  /* KERB        */ {0.90, 0.004, 1.0, 0.44},
  /* PIT         */ {0.96, 0.000, 1.0, 0.22},
  /* PAINT       */ {0.88, 0.000, 0.8, 0.48},
  /* GRASS       */ {0.45, 0.055, 3.5, 0.53},
  /* DEEP_GRASS  */ {0.38, 0.095, 4.0, 0.53},
  /* GRAVEL      */ {0.42, 0.160, 4.5, 0.12},
  /* DEEP_GRAVEL */ {0.35, 0.240, 5.0, 0.12},
  /* DIRT        */ {0.48, 0.070, 3.5, 0.53},
};

// 12-wave deterministic ISO 8608 Class A spectrum: n in [0.05, 4.0] cycles/m, Gd(0.1) = 2.5e-6 m^3/cycle, w = 2.0
// Precomputed log-spaced frequencies, golden-angle azimuths, fixed phases; total RMS ~ 1.8 mm on road.
struct IsoWaves { alignas(16) f64 kx[12], ky[12], amp[12], phase[12], slope_w[12]; };
static IsoWaves g_iso;
static bool g_iso_ready = false;

static void init_iso_waves() {
  if (g_iso_ready) return;
  const f64 n_min = 0.05, n_max = 4.0, n0 = 0.1, gd0 = 2.5e-6;
  const f64 ratio = pow(n_max / n_min, 1.0 / 12.0);
  f64 n_lo = n_min;
  for (int i = 0; i < 12; i++) {
    const f64 n_hi = n_lo * ratio;
    const f64 nc = sqrt(n_lo * n_hi);
    const f64 dn = n_hi - n_lo;
    const f64 gd = gd0 * sq(n0 / nc);
    const f64 amp = sqrt(2.0 * gd * dn);
    const f64 theta = (i + 0.5) * 2.399963229728653; // golden angle in radians
    const SinCos sc = sincos(theta);
    const f64 k = 2.0 * PI * nc;
    // taper normal slope contribution above 2 cycles/m because the 4-cam footprint already envelopes short wavelengths
    const f64 sw = 1.0 / (1.0 + sq(nc / 1.5));
    g_iso.kx[i] = k * sc.c; g_iso.ky[i] = k * sc.s; g_iso.amp[i] = amp;
    g_iso.phase[i] = (i * 1.6180339887 + 0.37) * 2.0 * PI; g_iso.slope_w[i] = sw;
    n_lo = n_hi;
  }
  g_iso_ready = true;
}

static void eval_iso(f64 x, f64 y, f64 scale, f64 &dz, f64 &gx, f64 &gy) {
  const v128_t vx = wasm_f64x2_splat(x), vy = wasm_f64x2_splat(y);
  if (sim_weather.style == 0.0) {
    v128_t vz = wasm_f64x2_const_splat(0.0), vdx = wasm_f64x2_const_splat(0.0), vdy = wasm_f64x2_const_splat(0.0);
    for (int i = 0; i < 12; i += 2) {
      const v128_t kx = wasm_v128_load(&g_iso.kx[i]);
      const v128_t ky = wasm_v128_load(&g_iso.ky[i]);
      const v128_t amp = wasm_v128_load(&g_iso.amp[i]);
      const v128_t ph = wasm_v128_load(&g_iso.phase[i]);
      const v128_t sw = wasm_v128_load(&g_iso.slope_w[i]);
      const v128_t arg = wasm_f64x2_add(wasm_f64x2_add(wasm_f64x2_mul(kx, vx), wasm_f64x2_mul(ky, vy)), ph);
      const SinCos2 sc = sincos2_iso(arg);
      vz = wasm_f64x2_add(vz, wasm_f64x2_mul(amp, sc.c));
      const v128_t d = wasm_f64x2_mul(wasm_f64x2_mul(wasm_f64x2_neg(amp), sc.s), sw);
      vdx = wasm_f64x2_add(vdx, wasm_f64x2_mul(d, kx));
      vdy = wasm_f64x2_add(vdy, wasm_f64x2_mul(d, ky));
    }
    dz += (wasm_f64x2_extract_lane(vz, 0) + wasm_f64x2_extract_lane(vz, 1)) * scale;
    gx += (wasm_f64x2_extract_lane(vdx, 0) + wasm_f64x2_extract_lane(vdx, 1)) * scale;
    gy += (wasm_f64x2_extract_lane(vdy, 0) + wasm_f64x2_extract_lane(vdy, 1)) * scale;
    return;
  }
  f64 z = 0, dx = 0, dy = 0;
  for (int i = 0; i < 12; i += 2) {
    const v128_t kx = wasm_v128_load(&g_iso.kx[i]);
    const v128_t ky = wasm_v128_load(&g_iso.ky[i]);
    const v128_t amp = wasm_v128_load(&g_iso.amp[i]);
    const v128_t ph = wasm_v128_load(&g_iso.phase[i]);
    const v128_t sw = wasm_v128_load(&g_iso.slope_w[i]);
    const v128_t arg = wasm_f64x2_add(wasm_f64x2_add(wasm_f64x2_mul(kx, vx), wasm_f64x2_mul(ky, vy)), ph);
    const SinCos2 sc = sincos2(arg);
    const v128_t zv = wasm_f64x2_mul(amp, sc.c);
    const v128_t d = wasm_f64x2_mul(wasm_f64x2_mul(wasm_f64x2_neg(amp), sc.s), sw);
    const v128_t dxv = wasm_f64x2_mul(d, kx);
    const v128_t dyv = wasm_f64x2_mul(d, ky);
    z = (z + wasm_f64x2_extract_lane(zv, 0)) + wasm_f64x2_extract_lane(zv, 1);
    dx = (dx + wasm_f64x2_extract_lane(dxv, 0)) + wasm_f64x2_extract_lane(dxv, 1);
    dy = (dy + wasm_f64x2_extract_lane(dyv, 0)) + wasm_f64x2_extract_lane(dyv, 1);
  }
  dz += z * scale;
  gx += dx * scale;
  gy += dy * scale;
}

static bool read_grid(Reader &r, Grid2D &g) {
  if (!r.ok(44)) return false;
  g.gx = r.i32(); g.gy = r.i32();
  g.n_sub = r.i32(); g.sub_size = r.i32(); g.n_idx = r.i32();
  g.min_c = {r.f32(), r.f32(), r.f32()};
  g.inv   = {r.f32(), r.f32(), r.f32()};
  if (g.gx <= 0 || g.gy <= 0 || g.n_sub < 0 || g.sub_size <= 0 || g.n_idx < 0) return false;
  g.shift = 0; while ((1 << g.shift) < g.sub_size && g.shift < 16) g.shift++;
  g.mask = g.sub_size - 1;
  const int n_ig = g.gx * g.gy;
  const int n_sg = g.n_sub * g.sub_size * g.sub_size;
  if (!r.ok(n_ig * 2 + n_sg * 2 + g.n_sub * 4 + g.n_idx * 2)) return false;
  g.index_grid  = (uint16_t *)sim_take((size_t)n_ig * sizeof(uint16_t));
  g.sub_grids   = (int16_t  *)sim_take((size_t)max(1, n_sg) * sizeof(int16_t));
  g.sub_offsets = (uint32_t *)sim_take((size_t)max(1, g.n_sub) * sizeof(uint32_t));
  g.index_list  = (uint16_t *)sim_take((size_t)max(1, g.n_idx) * sizeof(uint16_t));
  if (n_ig > 0) { __builtin_memcpy(g.index_grid, r.p + r.at, (size_t)n_ig * 2); r.at += n_ig * 2; }
  if (n_sg > 0) { __builtin_memcpy(g.sub_grids, r.p + r.at, (size_t)n_sg * 2); r.at += n_sg * 2; }
  if (g.n_sub > 0) { __builtin_memcpy(g.sub_offsets, r.p + r.at, (size_t)g.n_sub * 4); r.at += g.n_sub * 4; }
  if (g.n_idx > 0) { __builtin_memcpy(g.index_list, r.p + r.at, (size_t)g.n_idx * 2); r.at += g.n_idx * 2; }
  return true;
}

static uint8_t classify_surface(uint32_t flags, V3 n) {
  if (flags & 0x008u) return ROAD;
  if (flags & 0x002u) return PIT;
  if (flags & 0x004u) return KERB;
  if (flags & 0x200u) return DEEP_GRAVEL;
  if (flags & 0x020u) return GRAVEL;
  if (flags & 0x100u) return DEEP_GRASS;
  if (flags & 0x040u) return GRASS;
  if (flags & 0x010u) return DIRT;
  return n.z > 0.90 ? GRASS : DIRT;
}

static V3 area_vertex(const Area &a, V3 surf, f64 u, f64 v) {
  const f64 det = a.ux * a.vy - a.uy * a.vx;
  if (abs(det) < 1e-18) return {0, 0, 0};
  const f64 ru = u - a.u0, rv = v - a.v0;
  const f64 x = (ru * a.vy - a.uy * rv) / det;
  const f64 y = (a.ux * rv - ru * a.vx) / det;
  return {x, y, surf.x * x + surf.y * y + surf.z};
}

// Invert 3x3 matrix whose rows are r0, r1, r2 to solve [r0; r1; r2] * x = rhs
static bool solve3(V3 r0, V3 r1, V3 r2, V3 rhs, V3 &x) {
  const V3 c0 = cross(r1, r2), c1 = cross(r2, r0), c2 = cross(r0, r1);
  const f64 det = dot(r0, c0);
  if (abs(det) < 1e-15) return false;
  const f64 inv = 1.0 / det;
  x = {
    (c0.x * rhs.x + c1.x * rhs.y + c2.x * rhs.z) * inv,
    (c0.y * rhs.x + c1.y * rhs.y + c2.y * rhs.z) * inv,
    (c0.z * rhs.x + c1.z * rhs.y + c2.z * rhs.z) * inv,
  };
  return true;
}

static void build_face_geom(TrackFace &f, f64 thickness) {
  // Plane: dot(p, n) = plane_d + thickness; u = u_off - dot(p, u_axis); v = v_off - dot(p, v_axis)
  const f64 d = f.plane_d + thickness;
  const V3 r0 = f.n, r1 = -f.u_axis, r2 = -f.v_axis;
  const bool quad = (f.flags & 0x08000000u) != 0;
  f.n_verts = quad ? 4 : 3;
  const f64 uv[4][2] = {{0, 0}, {1, 0}, {1, 1}, {0, 1}};
  const f64 tri_uv[3][2] = {{0, 0}, {1, 0}, {0, 1}};
  f.bmin = {1e18, 1e18, 1e18};
  f.bmax = {-1e18, -1e18, -1e18};
  for (int i = 0; i < f.n_verts; i++) {
    const f64 u = quad ? uv[i][0] : tri_uv[i][0];
    const f64 v = quad ? uv[i][1] : tri_uv[i][1];
    V3 pt = {0, 0, 0};
    solve3(r0, r1, r2, {d, u - f.u_off, v - f.v_off}, pt);
    f.verts[i] = pt;
    f.bmin.x = min(f.bmin.x, pt.x); f.bmin.y = min(f.bmin.y, pt.y); f.bmin.z = min(f.bmin.z, pt.z);
    f.bmax.x = max(f.bmax.x, pt.x); f.bmax.y = max(f.bmax.y, pt.y); f.bmax.z = max(f.bmax.z, pt.z);
  }
  // expand AABB behind the face by thickness along -n so thin slabs are never missed by broadphase
  const V3 back = -f.n * thickness;
  for (int i = 0; i < f.n_verts; i++) {
    const V3 pt = f.verts[i] + back;
    f.bmin.x = min(f.bmin.x, pt.x); f.bmin.y = min(f.bmin.y, pt.y); f.bmin.z = min(f.bmin.z, pt.z);
    f.bmax.x = max(f.bmax.x, pt.x); f.bmax.y = max(f.bmax.y, pt.y); f.bmax.z = max(f.bmax.z, pt.z);
  }
}

// Fast open-addressed hash table for vertex welding (road smoothing) and edge-boundary detection
struct WeldVert { V3 p, n_sum; int used; };

static uint32_t hash_vkey(int64_t kx, int64_t ky, int64_t kz) {
  uint64_t h = (uint64_t)kx * 73856093ull ^ (uint64_t)ky * 19349663ull ^ (uint64_t)kz * 83492791ull;
  h ^= h >> 33; h *= 0xff51afd7ed558ccdull; h ^= h >> 33;
  return (uint32_t)h;
}

static int weld_find_or_add(WeldVert *tab, int mask, V3 p) {
  const int64_t kx = (int64_t)floor(p.x * 50.0 + 0.5);
  const int64_t ky = (int64_t)floor(p.y * 50.0 + 0.5);
  const int64_t kz = (int64_t)floor(p.z * 2.0 + 0.5); // 0.5 m Z quantization keeps overpass decks separate
  uint32_t slot = hash_vkey(kx, ky, kz) & (uint32_t)mask;
  for (int probe = 0; probe <= mask; probe++) {
    WeldVert &w = tab[slot];
    if (!w.used) { w.used = 1; w.p = p; w.n_sum = {0, 0, 0}; return (int)slot; }
    if (abs(w.p.x - p.x) < 0.03 && abs(w.p.y - p.y) < 0.03 && abs(w.p.z - p.z) < 0.25) return (int)slot;
    slot = (slot + 1) & (uint32_t)mask;
  }
  return -1;
}

struct EdgeSlot { int v0, v1, count; uint8_t has_road, has_other; };

static uint32_t hash_edge(int a, int b) {
  if (a > b) { int t = a; a = b; b = t; }
  uint32_t h = (uint32_t)a * 2654435761u ^ (uint32_t)b * 2246822519u;
  return h ^ (h >> 16);
}

static EdgeSlot *edge_find_or_add(EdgeSlot *tab, int mask, int a, int b) {
  if (a > b) { int t = a; a = b; b = t; }
  uint32_t slot = hash_edge(a, b) & (uint32_t)mask;
  for (int probe = 0; probe <= mask; probe++) {
    EdgeSlot &e = tab[slot];
    if (!e.count) { e.v0 = a; e.v1 = b; e.count = 1; return &e; }
    if (e.v0 == a && e.v1 == b) { e.count++; return &e; }
    slot = (slot + 1) & (uint32_t)mask;
  }
  return nullptr;
}

static bool edge_has_other(const EdgeSlot *tab, int mask, int a, int b) {
  if (a > b) { int t = a; a = b; b = t; }
  uint32_t slot = hash_edge(a, b) & (uint32_t)mask;
  for (int probe = 0; probe <= mask; probe++) {
    const EdgeSlot &e = tab[slot];
    if (!e.count) return false;
    if (e.v0 == a && e.v1 == b) return e.has_other != 0;
    slot = (slot + 1) & (uint32_t)mask;
  }
  return false;
}

static inline f64 hypot_xy(V3 a) { return sqrt(a.x * a.x + a.y * a.y); }

static void build_road_smoothing(Track &t) {
  // Count road/pit areas to size tables cleanly
  int n_road = 0;
  for (int i = 0; i < t.n_areas; i++) {
    Area &a = t.areas[i];
    a.patch_idx = -1;
    a.edge_paint = 0;
    if (a.surface == ROAD || a.surface == PIT) n_road++;
    if (a.surface == KERB) {
      // Precompute kerb tangent along longest horizontal edge for fluted ribs
      const V3 s = t.surfaces[a.surf_idx];
      const bool quad = (a.flags & 0x08000000u) != 0;
      const V3 p0 = area_vertex(a, s, 0, 0), p1 = area_vertex(a, s, 1, 0), p2 = area_vertex(a, s, 0, 1);
      V3 e0 = p1 - p0, e1 = p2 - p0, e2 = p2 - p1;
      f64 l0 = hypot_xy(e0), l1 = hypot_xy(e1), l2 = hypot_xy(e2);
      V3 best = e0; f64 bl = l0;
      if (l1 > bl) { best = e1; bl = l1; }
      if (!quad && l2 > bl) { best = e2; bl = l2; }
      if (bl > 1e-6) { a.kerb_tx = best.x / bl; a.kerb_ty = best.y / bl; }
      else { a.kerb_tx = 1.0; a.kerb_ty = 0.0; }
    }
  }
  if (!n_road) return;

  // Use sim_room(-1) scratch or temporary sim_take? Wait: sim_room holds input files during sim_track(),
  // so allocate a modest working table via sim_take() — total < 600 KB, well inside the 64 MB fixed arena.
  int v_cap = 1; while (v_cap < t.n_areas * 4) v_cap <<= 1;
  const int v_mask = v_cap - 1;
  WeldVert *vtab = (WeldVert *)sim_take((size_t)v_cap * sizeof(WeldVert));
  int e_cap = 1; while (e_cap < t.n_areas * 6) e_cap <<= 1;
  const int e_mask = e_cap - 1;
  EdgeSlot *etab = (EdgeSlot *)sim_take((size_t)e_cap * sizeof(EdgeSlot));
  int32_t *road_vid = (int32_t *)sim_take((size_t)n_road * 3 * sizeof(int32_t));
  int road_i = 0;

  // Pass 1: weld vertices, accumulate angle-weighted road normals, and tag road/non-road edges for painted lines
  for (int i = 0; i < t.n_areas; i++) {
    const Area &a = t.areas[i];
    const bool is_road = (a.surface == ROAD || a.surface == PIT);
    const bool quad = (a.flags & 0x08000000u) != 0;
    const V3 s = t.surfaces[a.surf_idx];
    V3 p[4];
    int nv = quad ? 4 : 3;
    if (quad) {
      p[0] = area_vertex(a, s, 0, 0); p[1] = area_vertex(a, s, 1, 0);
      p[2] = area_vertex(a, s, 1, 1); p[3] = area_vertex(a, s, 0, 1);
    } else {
      p[0] = area_vertex(a, s, 0, 0); p[1] = area_vertex(a, s, 1, 0);
      p[2] = area_vertex(a, s, 0, 1);
    }
    int vid[4];
    for (int k = 0; k < nv; k++) vid[k] = weld_find_or_add(vtab, v_mask, p[k]);
    for (int k = 0; k < nv; k++) {
      int a0 = vid[k], a1 = vid[(k + 1) % nv];
      if (a0 >= 0 && a1 >= 0 && a0 != a1) {
        EdgeSlot *es = edge_find_or_add(etab, e_mask, a0, a1);
        if (es) { if (is_road) es->has_road = 1; else es->has_other = 1; }
      }
    }
    if (!is_road) continue;
    road_vid[road_i * 3 + 0] = vid[0];
    road_vid[road_i * 3 + 1] = vid[1];
    road_vid[road_i * 3 + 2] = quad ? vid[3] : vid[2];
    road_i++;
    V3 fn = t.normals[a.norm_idx];
    if (fn.z < 0) fn = -fn;
    for (int k = 0; k < nv; k++) {
      if (vid[k] < 0) continue;
      V3 d1 = unit(p[(k + 1) % nv] - p[k]);
      V3 d2 = unit(p[(k + nv - 1) % nv] - p[k]);
      f64 ang = acos(clamp(dot(d1, d2), -1.0, 1.0));
      vtab[vid[k]].n_sum += fn * ang;
    }
  }

  for (int i = 0; i < v_cap; i++) {
    if (vtab[i].used && length(vtab[i].n_sum) > 1e-12) vtab[i].n_sum = unit(vtab[i].n_sum);
  }

  // Pass 2: build 10-coefficient cubic Bezier patches for road triangles, clamped to <= 25 mm lift
  t.patches = (RoadPatch *)sim_take((size_t)max(1, n_road) * sizeof(RoadPatch));
  t.n_patches = 0;
  t.smooth_max_dev = 0;
  static constexpr f64 MAX_DEV = 0.025; // 25 mm cap so wheels stay flush with drawn track
  road_i = 0;

  for (int i = 0; i < t.n_areas; i++) {
    Area &a = t.areas[i];
    if (a.surface != ROAD && a.surface != PIT) continue;
    const int v0 = road_vid[road_i * 3 + 0];
    const int v1 = road_vid[road_i * 3 + 1];
    const int v2 = road_vid[road_i * 3 + 2];
    road_i++;
    const bool quad = (a.flags & 0x08000000u) != 0;
    if (quad || v0 < 0 || v1 < 0 || v2 < 0) continue;

    // Record road-boundary edges for painted white lines (edge 0: p0-p1, edge 1: p1-p2, edge 2: p2-p0)
    if (edge_has_other(etab, e_mask, v0, v1)) a.edge_paint |= 1u;
    if (edge_has_other(etab, e_mask, v1, v2)) a.edge_paint |= 2u;
    if (edge_has_other(etab, e_mask, v2, v0)) a.edge_paint |= 4u;

    const V3 s = t.surfaces[a.surf_idx];
    const V3 p0 = area_vertex(a, s, 0, 0), p1 = area_vertex(a, s, 1, 0), p2 = area_vertex(a, s, 0, 1);

    // Guard sliver triangles (aspect ratio > 10 keeps flat plane to avoid cross-slope oscillations)
    f64 l0 = length(p1 - p0), l1 = length(p2 - p1), l2 = length(p0 - p2);
    f64 lmin = min(l0, min(l1, l2)), lmax = max(l0, max(l1, l2));
    if (lmin < 0.25 || lmax > lmin * 10.0) continue;

    V3 n0 = vtab[v0].n_sum, n1 = vtab[v1].n_sum, n2 = vtab[v2].n_sum;
    if (n0.z < 0.5 || n1.z < 0.5 || n2.z < 0.5) continue;
    const f64 g0x = -n0.x / n0.z, g0y = -n0.y / n0.z;
    const f64 g1x = -n1.x / n1.z, g1y = -n1.y / n1.z;
    const f64 g2x = -n2.x / n2.z, g2y = -n2.y / n2.z;

    RoadPatch rp;
    const f64 z0 = p0.z, z1 = p1.z, z2 = p2.z;
    rp.b300 = z0; rp.b030 = z1; rp.b003 = z2;
    rp.b210 = z0 + (g0x * (p1.x - p0.x) + g0y * (p1.y - p0.y)) / 3.0;
    rp.b120 = z1 + (g1x * (p0.x - p1.x) + g1y * (p0.y - p1.y)) / 3.0;
    rp.b021 = z1 + (g1x * (p2.x - p1.x) + g1y * (p2.y - p1.y)) / 3.0;
    rp.b012 = z2 + (g2x * (p1.x - p2.x) + g2y * (p1.y - p2.y)) / 3.0;
    rp.b102 = z2 + (g2x * (p0.x - p2.x) + g2y * (p0.y - p2.y)) / 3.0;
    rp.b201 = z0 + (g0x * (p2.x - p0.x) + g0y * (p2.y - p0.y)) / 3.0;
    rp.b111 = (rp.b210 + rp.b120 + rp.b021 + rp.b012 + rp.b102 + rp.b201) * 0.25 - (z0 + z1 + z2) / 6.0;

    // Measure peak deviation from linear chord across 15 barycentric samples and clamp to MAX_DEV
    f64 peak = 0;
    for (int iu = 0; iu <= 4; iu++) {
      for (int iv = 0; iv <= 4 - iu; iv++) {
        const f64 u = iu * 0.25, v = iv * 0.25, w = 1.0 - u - v;
        const f64 zc = w*w*w*rp.b300 + u*u*u*rp.b030 + v*v*v*rp.b003
          + 3*w*w*u*rp.b210 + 3*w*u*u*rp.b120 + 3*u*u*v*rp.b021
          + 3*u*v*v*rp.b012 + 3*v*v*w*rp.b102 + 3*v*w*w*rp.b201 + 6*w*u*v*rp.b111;
        const f64 zl = w * z0 + u * z1 + v * z2;
        peak = max(peak, abs(zc - zl));
      }
    }
    if (peak > MAX_DEV) {
      const f64 sc = MAX_DEV / peak;
      auto blend = [&](f64 &b, f64 lin) { b = lin + (b - lin) * sc; };
      blend(rp.b210, (2*z0 + z1) / 3.0); blend(rp.b120, (z0 + 2*z1) / 3.0);
      blend(rp.b021, (2*z1 + z2) / 3.0); blend(rp.b012, (z1 + 2*z2) / 3.0);
      blend(rp.b102, (2*z2 + z0) / 3.0); blend(rp.b201, (z2 + 2*z0) / 3.0);
      blend(rp.b111, (z0 + z1 + z2) / 3.0);
      peak = MAX_DEV;
    }
    t.smooth_max_dev = max(t.smooth_max_dev, peak);
    rp.dx1 = p1.x - p0.x; rp.dy1 = p1.y - p0.y;
    rp.dx2 = p2.x - p0.x; rp.dy2 = p2.y - p0.y;
    const f64 det = rp.dx1 * rp.dy2 - rp.dy1 * rp.dx2;
    if (abs(det) < 1e-12) continue;
    rp.det_inv = 1.0 / det;
    a.patch_idx = t.n_patches;
    t.patches[t.n_patches++] = rp;
  }
}

static void eval_patch_fast(const RoadPatch &rp, f64 u, f64 v, f64 &z, f64 &gx, f64 &gy) {
  const f64 w = 1.0 - u - v;
  const f64 w2 = w * w, u2 = u * u, v2 = v * v;
  const f64 wu2 = 2.0 * w * u, wv2 = 2.0 * w * v, uv2 = 2.0 * u * v;
  const f64 dw0 = w2*rp.b300 + wu2*rp.b210 + u2*rp.b120 + wv2*rp.b201 + v2*rp.b102 + uv2*rp.b111;
  const f64 du0 = u2*rp.b030 + wu2*rp.b120 + w2*rp.b210 + uv2*rp.b021 + v2*rp.b012 + wv2*rp.b111;
  const f64 dv0 = v2*rp.b003 + uv2*rp.b012 + u2*rp.b021 + wv2*rp.b102 + w2*rp.b201 + wu2*rp.b111;
  z = w * dw0 + u * du0 + v * dv0;
  const f64 gu = 3.0 * (du0 - dw0), gv = 3.0 * (dv0 - dw0);
  gx = (gu * rp.dy2 - gv * rp.dy1) * rp.det_inv;
  gy = (-gu * rp.dx2 + gv * rp.dx1) * rp.det_inv;
}

static void eval_patch(const RoadPatch &rp, f64 u, f64 v, f64 &z, f64 &gx, f64 &gy) {
  const f64 w = 1.0 - u - v;
  const f64 w2 = w * w, u2 = u * u, v2 = v * v;
  z = w2*w*rp.b300 + u2*u*rp.b030 + v2*v*rp.b003
    + 3*w*w*u*rp.b210 + 3*w*u*u*rp.b120 + 3*u*u*v*rp.b021
    + 3*u*v*v*rp.b012 + 3*v*v*w*rp.b102 + 3*v*w*w*rp.b201 + 6*w*u*v*rp.b111;
  const f64 dw = 3*(w2*rp.b300 + 2*w*u*rp.b210 + u2*rp.b120 + 2*w*v*rp.b201 + v2*rp.b102 + 2*u*v*rp.b111);
  const f64 du = 3*(u2*rp.b030 + 2*u*w*rp.b120 + w2*rp.b210 + 2*u*v*rp.b021 + v2*rp.b012 + 2*w*v*rp.b111);
  const f64 dv = 3*(v2*rp.b003 + 2*v*u*rp.b012 + u2*rp.b021 + 2*v*w*rp.b102 + w2*rp.b201 + 2*w*u*rp.b111);
  const f64 gu = du - dw, gv = dv - dw;
  gx = (gu * rp.dy2 - gv * rp.dy1) * rp.det_inv;
  gy = (-gu * rp.dx2 + gv * rp.dx1) * rp.det_inv;
}

static bool area_contains(const Area &a, f64 x, f64 y, f64 &u, f64 &v) {
  u = x * a.ux + y * a.uy + a.u0;
  if (u < -1e-6 || u > 1.0 + 1e-6) return false;
  v = x * a.vx + y * a.vy + a.v0;
  if (v < -1e-6) return false;
  if (a.flags & 0x08000000u) return v <= 1.0 + 1e-6;
  return (u + v) <= 1.0 + 1e-6;
}

// Raw heightmap lookup (no line-groove lookup yet) used both during sim_track load and runtime
static bool query_hm_raw(const Track &t, f64 x, f64 y, f64 z, int &area_io, bool fine, SimGround &out, f64 &u_hit, f64 &v_hit) {
  int best_i = -1;
  f64 best_z = t.def_height, best_u = 0, best_v = 0;

  // Fast path: check cached area first (skip if invalid or no_cache/multi_layer)
  if (area_io >= 0 && area_io < t.n_areas) {
    const Area &a = t.areas[area_io];
    if ((a.flags & 0x30000000u) == 0) {
      f64 u, v;
      if (area_contains(a, x, y, u, v)) {
        const V3 s = t.surfaces[a.surf_idx];
        const f64 hz = s.x * x + s.y * y + s.z;
        if (z - hz >= -t.snap_up) {
          best_i = area_io; best_z = hz; best_u = u; best_v = v;
        }
      }
    }
  }

  // Miss or overpass/multi-layer: look up two-level grid
  if (best_i < 0) {
    const int cx = (int)floor((x - t.hm_grid.min_c.x) * t.hm_grid.inv.x);
    const int cy = (int)floor((y - t.hm_grid.min_c.y) * t.hm_grid.inv.y);
    int pos = t.hm_grid.cell_list(cx, cy);
    if (pos) {
      while (pos < t.hm_grid.n_idx) {
        const uint16_t raw = t.hm_grid.index_list[pos++];
        if (!raw) break;
        const int idx = (int)raw - 1;
        if (idx < 0 || idx >= t.n_areas) continue;
        const Area &a = t.areas[idx];
        f64 u, v;
        if (!area_contains(a, x, y, u, v)) continue;
        const V3 s = t.surfaces[a.surf_idx];
        const f64 hz = s.x * x + s.y * y + s.z;
        if (z - hz < -t.snap_up) continue;
        if (hz >= best_z) {
          best_z = hz; best_i = idx; best_u = u; best_v = v;
          if ((a.flags & 0x20000000u) == 0 && (a.flags & 0x10000000u) == 0) break;
        }
      }
    }
  }

  if (best_i < 0) { area_io = -1; out = {}; return false; }

  const Area &a = t.areas[best_i];
  area_io = (a.flags & 0x10000000u) ? -1 : best_i;
  u_hit = clamp(best_u, 0.0, 1.0);
  v_hit = clamp(best_v, 0.0, 1.0);

  f64 hz = best_z, gx = 0, gy = 0;
  if (a.patch_idx >= 0) {
    eval_patch(t.patches[a.patch_idx], u_hit, v_hit, hz, gx, gy);
  } else {
    const V3 s = t.surfaces[a.surf_idx];
    gx = s.x; gy = s.y;
  }

  uint8_t surf = a.surface;
  // Detect painted white track-edge lines within 0.25 m of road-to-non-road boundary edges
  if (surf == ROAD && a.edge_paint) {
    const f64 w = max(0.0, 1.0 - u_hit - v_hit);
    if (((a.edge_paint & 1u) && a.g_v > 1e-9 && v_hit / a.g_v < 0.25) ||
        ((a.edge_paint & 2u) && a.g_w > 1e-9 && w / a.g_w < 0.25) ||
        ((a.edge_paint & 4u) && a.g_u > 1e-9 && u_hit / a.g_u < 0.25)) {
      surf = PAINT;
    }
  }

  if (fine) {
    // Procedural fluted kerb ribs along kerb tangent (12 mm peak-to-peak, 0.42 m pitch)
    if (surf == KERB) {
      const f64 sk = x * a.kerb_tx + y * a.kerb_ty;
      const f64 k1 = 2.0 * PI / 0.42;
      const SinCos sc1 = sincos(k1 * sk), sc2 = sincos(2.0 * k1 * sk);
      const f64 amp = 0.006; // 12 mm peak-to-peak
      hz += amp * (1.0 + sc1.s + 0.28 * sc2.s);
      const f64 ddz = amp * k1 * (sc1.c + 0.56 * sc2.c) * 0.45; // damped slope for enveloping compatibility
      gx += ddz * a.kerb_tx;
      gy += ddz * a.kerb_ty;
    }
    eval_iso(x, y, SURF[surf].rough_mult, hz, gx, gy);
  }

  const V3 n = unit(V3{-gx, -gy, 1.0});
  const f64 wet = clamp(sim_weather.wet, 0.0, 1.0);
  const f64 grip = SURF[surf].grip * (1.0 - SURF[surf].wet_drop * wet);
  out = {1.0, hz, n, grip, SURF[surf].drag, (f64)surf};
  return true;
}

static bool load_raceline(Track &t, const char *buf, int len) {
  if (!buf || len < 16) return false;
  Reader r{(const uint8_t *)buf, len, 0};
  const uint32_t magic = r.u32();
  const int32_t ver = r.i32();
  const int32_t n_pts = r.i32();
  if (magic != 0xc0cac01du || ver != 11 || n_pts < 8 || n_pts > 16384) return false;
  const int br_off = 12 + n_pts * 80;
  if (br_off + 8 > len) return false;

  // Read branch 0 (main racing lap)
  r.at = br_off;
  const int n_br = r.i32();
  const int m = r.i32();
  if (n_br < 1 || m < 8 || !r.ok(m * 4)) return false;

  V3 *raw_p = (V3 *)sim_take((size_t)m * sizeof(V3));
  f64 *raw_spd = (f64 *)sim_take((size_t)m * sizeof(f64));
  int k = 0;
  for (int i = 0; i < m; i++) {
    const int idx = r.i32();
    if (idx < 0 || idx >= n_pts) continue;
    Reader pr{(const uint8_t *)buf, len, 12 + idx * 80 + 4};
    V3 pt = {pr.f32(), pr.f32(), pr.f32()};
    f64 spd = pr.f32();
    if (k > 0 && hypot_xy(pt - raw_p[k - 1]) < 0.5) continue;
    raw_p[k] = pt; raw_spd[k] = spd; k++;
  }
  if (k < 8) return false;
  if (hypot_xy(raw_p[0] - raw_p[k - 1]) < 0.5) k--;

  // Count total resampled points (~5 m step around loop)
  int total = 0;
  for (int i = 0; i < k; i++) {
    const f64 d = hypot_xy(raw_p[(i + 1) % k] - raw_p[i]);
    total += max(1, (int)floor(d / 5.0 + 0.5));
  }
  t.line = (LineSample *)sim_take((size_t)total * sizeof(LineSample));
  t.n_line = total;

  // Catmull-Rom interpolation around the closed loop
  int out_i = 0;
  for (int i = 0; i < k; i++) {
    const V3 a = raw_p[(i + k - 1) % k], b = raw_p[i], c = raw_p[(i + 1) % k], d = raw_p[(i + 2) % k];
    const f64 sb = raw_spd[i], sc = raw_spd[(i + 1) % k];
    const int sub = max(1, (int)floor(hypot_xy(c - b) / 5.0 + 0.5));
    for (int j = 0; j < sub; j++) {
      const f64 u = (f64)j / (f64)sub, u2 = u * u, u3 = u2 * u;
      auto cr = [&](f64 p0, f64 p1, f64 p2, f64 p3) {
        return 0.5 * (2*p1 + (p2 - p0)*u + (2*p0 - 5*p1 + 4*p2 - p3)*u2 + (3*p1 - p0 - 3*p2 + p3)*u3);
      };
      t.line[out_i].pos = {cr(a.x, b.x, c.x, d.x), cr(a.y, b.y, c.y, d.y), cr(a.z, b.z, c.z, d.z)};
      t.line[out_i].speed = mix(sb, sc, u);
      out_i++;
    }
  }

  // Arc length, tangent, heading, curvature (+ left), road slope, bank, and exact road half-widths
  f64 s_acc = 0;
  f64 bmin_x = 1e18, bmin_y = 1e18, bmax_x = -1e18, bmax_y = -1e18;
  for (int i = 0; i < total; i++) {
    LineSample &ls = t.line[i];
    const V3 nxt = t.line[(i + 1) % total].pos;
    const V3 prv = t.line[(i + total - 1) % total].pos;
    ls.s = s_acc;
    ls.seg_len = max(1e-3, hypot_xy(nxt - ls.pos));
    s_acc += ls.seg_len;
    V3 tan_v = nxt - prv;
    const f64 tl = max(1e-6, hypot_xy(tan_v));
    ls.tx = tan_v.x / tl; ls.ty = tan_v.y / tl;
    ls.heading = atan2(ls.ty, ls.tx);
    bmin_x = min(bmin_x, ls.pos.x); bmin_y = min(bmin_y, ls.pos.y);
    bmax_x = max(bmax_x, ls.pos.x); bmax_y = max(bmax_y, ls.pos.y);
  }
  t.lap_length = s_acc;

  int area_hint = -1;
  for (int i = 0; i < total; i++) {
    LineSample &ls = t.line[i];
    // Signed curvature (+ to the left) averaged over +/- 2 samples (~20 m window) for smoothness
    const LineSample &a = t.line[(i + total - 2) % total];
    const LineSample &b = t.line[(i + 2) % total];
    const f64 dtheta = atan2(a.tx * b.ty - a.ty * b.tx, a.tx * b.tx + a.ty * b.ty);
    const f64 ds = t.line[(i + total - 2) % total].seg_len + t.line[(i + total - 1) % total].seg_len
                 + ls.seg_len + t.line[(i + 1) % total].seg_len;
    ls.curve = ds > 1e-3 ? dtheta / ds : 0.0;

    // Ground height, slope, bank, and true road widths left/right via raw heightmap
    SimGround g; f64 uh, vh;
    if (t.loaded && query_hm_raw(t, ls.pos.x, ls.pos.y, ls.pos.z + 1.0, area_hint, false, g, uh, vh)) {
      ls.pos.z = g.z;
      const f64 nz = max(0.2, g.normal.z);
      const f64 lx = -ls.ty, ly = ls.tx; // unit left
      ls.slope = -(g.normal.x * ls.tx + g.normal.y * ls.ty) / nz;
      ls.bank  = -(g.normal.x * lx    + g.normal.y * ly) / nz;
      auto query_road_z = [&](f64 x, f64 y, f64 z, int &area_io, f64 &z_out) -> bool {
        int best_i = -1;
        f64 best_z = t.def_height, best_u = 0, best_v = 0;
        if (area_io >= 0 && area_io < t.n_areas) {
          const Area &a = t.areas[area_io];
          if ((a.flags & 0x30000000u) == 0) {
            f64 u, v;
            if (area_contains(a, x, y, u, v)) {
              const V3 s = t.surfaces[a.surf_idx];
              const f64 hz = s.x * x + s.y * y + s.z;
              if (z - hz >= -t.snap_up) { best_i = area_io; best_z = hz; best_u = u; best_v = v; }
            }
          }
        }
        if (best_i < 0) {
          const int cx = (int)floor((x - t.hm_grid.min_c.x) * t.hm_grid.inv.x);
          const int cy = (int)floor((y - t.hm_grid.min_c.y) * t.hm_grid.inv.y);
          int pos = t.hm_grid.cell_list(cx, cy);
          if (pos) {
            while (pos < t.hm_grid.n_idx) {
              const uint16_t raw = t.hm_grid.index_list[pos++];
              if (!raw) break;
              const int idx = (int)raw - 1;
              if (idx < 0 || idx >= t.n_areas) continue;
              const Area &a = t.areas[idx];
              f64 u, v;
              if (!area_contains(a, x, y, u, v)) continue;
              const V3 s = t.surfaces[a.surf_idx];
              const f64 hz = s.x * x + s.y * y + s.z;
              if (z - hz < -t.snap_up) continue;
              if (hz >= best_z) {
                best_z = hz; best_i = idx; best_u = u; best_v = v;
                if ((a.flags & 0x20000000u) == 0 && (a.flags & 0x10000000u) == 0) break;
              }
            }
          }
        }
        if (best_i < 0) { area_io = -1; return false; }
        const Area &a = t.areas[best_i];
        area_io = (a.flags & 0x10000000u) ? -1 : best_i;
        if (a.surface != ROAD && a.surface != PAINT) return false;
        f64 hz = best_z;
        if (a.patch_idx >= 0) {
          const RoadPatch &rp = t.patches[a.patch_idx];
          const f64 u = clamp(best_u, 0.0, 1.0), v = clamp(best_v, 0.0, 1.0), w = 1.0 - u - v;
          const f64 w2 = w * w, u2 = u * u, v2 = v * v;
          hz = w2*w*rp.b300 + u2*u*rp.b030 + v2*v*rp.b003
             + 3*w*w*u*rp.b210 + 3*w*u*u*rp.b120 + 3*u*u*v*rp.b021
             + 3*u*v*v*rp.b012 + 3*v*v*w*rp.b102 + 3*v*w*w*rp.b201 + 6*w*u*v*rp.b111;
        }
        z_out = hz;
        return true;
      };
      auto measure_edge = [&](f64 dir_x, f64 dir_y) {
        int ah = area_hint;
        // Stop at the nearest wall (e.g. pit wall) or 22 m, and measure strictly to the edge of the asphalt (kerbs begin there)
        const f64 w_lim = sim_wall({ls.pos.x, ls.pos.y, ls.pos.z + 0.5}, dir_x, dir_y, 22.0, nullptr);
        f64 lo = 0.0, hi = w_lim, z_cur = ls.pos.z;
        bool hit_edge = false;
        for (f64 d = 0.5; d <= w_lim; d += 0.5) {
          f64 hz;
          if (!query_road_z(ls.pos.x + dir_x * d, ls.pos.y + dir_y * d, z_cur + 0.5, ah, hz)) {
            hi = d; hit_edge = true; break;
          }
          lo = d; z_cur = hz;
        }
        if (!hit_edge) return w_lim;
        for (int it = 0; it < 4; it++) {
          const f64 mid = 0.5 * (lo + hi);
          f64 hz;
          if (query_road_z(ls.pos.x + dir_x * mid, ls.pos.y + dir_y * mid, z_cur + 0.5, ah, hz)) {
            lo = mid; z_cur = hz; continue;
          }
          hi = mid;
        }
        return min(lo, w_lim);
      };
      ls.left  = measure_edge(lx, ly);
      ls.right = measure_edge(-lx, -ly);
    } else {
      ls.slope = 0; ls.bank = 0; ls.left = 6.0; ls.right = 6.0;
    }
  }

  // Build 16 m uniform grid over line samples for O(1) nearest-segment lookup
  const f64 cell = 16.0;
  t.lmin_x = bmin_x - 32.0; t.lmin_y = bmin_y - 32.0; t.linv = 1.0 / cell;
  t.lgx = max(1, (int)ceil((bmax_x + 32.0 - t.lmin_x) * t.linv));
  t.lgy = max(1, (int)ceil((bmax_y + 32.0 - t.lmin_y) * t.linv));
  const int n_cells = t.lgx * t.lgy;
  t.line_grid = (LineCell *)sim_take((size_t)n_cells * sizeof(LineCell));
  t.line_indices = (int *)sim_take((size_t)total * sizeof(int));
  for (int i = 0; i < total; i++) {
    int cx = clamp((int)floor((t.line[i].pos.x - t.lmin_x) * t.linv), 0, t.lgx - 1);
    int cy = clamp((int)floor((t.line[i].pos.y - t.lmin_y) * t.linv), 0, t.lgy - 1);
    t.line_grid[cy * t.lgx + cx].count++;
  }
  int off = 0;
  for (int i = 0; i < n_cells; i++) { t.line_grid[i].start = off; off += t.line_grid[i].count; t.line_grid[i].count = 0; }
  for (int i = 0; i < total; i++) {
    int cx = clamp((int)floor((t.line[i].pos.x - t.lmin_x) * t.linv), 0, t.lgx - 1);
    int cy = clamp((int)floor((t.line[i].pos.y - t.lmin_y) * t.linv), 0, t.lgy - 1);
    LineCell &c = t.line_grid[cy * t.lgx + cx];
    t.line_indices[c.start + c.count++] = i;
  }

  // Precompute ROAD_S station metadata for O(1) living-road lattice indexing
  t.road_meta = (RoadMeta *)sim_take((size_t)ROAD_S * sizeof(RoadMeta));
  int cur = 0;
  for (int is = 0; is < ROAD_S; is++) {
    const f64 s = ((f64)is + 0.5) * (t.lap_length / ROAD_S);
    while (cur + 1 < total && t.line[cur + 1].s <= s) cur++;
    const LineSample &a = t.line[cur];
    const LineSample &b = t.line[(cur + 1) % total];
    const f64 u = clamp((s - a.s) / a.seg_len, 0.0, 1.0);
    f64 tx = mix(a.tx, b.tx, u), ty = mix(a.ty, b.ty, u);
    const f64 tl = max(1e-9, sqrt(tx * tx + ty * ty));
    tx /= tl; ty /= tl;
    RoadMeta &rm = t.road_meta[is];
    rm.left  = (float)clamp(mix(a.left,  b.left,  u), 4.5, 12.0);
    rm.right = (float)clamp(mix(a.right, b.right, u), 4.5, 12.0);
    rm.curve = (float)mix(a.curve, b.curve, u);
    rm.bank  = (float)mix(a.bank,  b.bank,  u);
    rm.lx    = (float)(-ty);
    rm.ly    = (float)(tx);
  }
  return true;
}

static bool road_ensure_init(const Track &t, SimRoadState &rs) {
  if (!t.n_line || !t.road_meta || t.lap_length <= 0.0) return false;
  const f64 r0_cfg = clamp(sim_weather.rubber, 0.0, 1.0);
  if (rs.init_done && (rs.steps > 0 || (rs.init_rubber == r0_cfg && rs.lap_length == t.lap_length))) return true;
  const int keep_id = rs.next_car_id, keep_fw = rs.fit_wheel;
  __builtin_memset(&rs, 0, sizeof(rs));
  rs.next_car_id = keep_id;
  rs.fit_wheel = keep_fw;
  rs.init_done = 1;
  rs.init_rubber = r0_cfg;
  rs.lap_length = t.lap_length;
  for (int is = 0; is < ROAD_S; is++) {
    const RoadMeta &rm = t.road_meta[is];
    const f64 rspan = rm.right, lspan = rm.left, span = rspan + lspan;
    for (int iw = 0; iw < ROAD_W; iw++) {
      const f64 side = ((f64)iw + 0.5) / ROAD_W * span - rspan;
      const f64 d = abs(side);
      // At rubber=0.5, r0 = 0.5*exp(-(d/1.6)^2) matches the baseline fixed groove exactly
      const f64 rb = clamp(r0_cfg * exp(-sq(d / 1.6)), 0.0, 1.0);
      f64 mb = 0.0;
      if (d > 2.6) {
        const f64 outside = (side * rm.curve < 0.0 && abs(rm.curve) > 0.004) ? 1.8 : 0.7;
        mb = clamp(r0_cfg * 0.42 * min(1.0, (d - 2.6) / 3.5) * outside, 0.0, 0.85);
      }
      f64 dt = 0.0;
      if (d > 3.0) dt = clamp((1.0 - 0.6 * r0_cfg) * 0.14 * min(1.0, (d - 3.0) / 3.5), 0.0, 0.35);
      rs.rubber[is][iw] = (float)rb;
      rs.marbles[is][iw] = (float)mb;
      rs.dirt[is][iw] = (float)dt;
    }
  }
  return true;
}

static f64 road_grip_from_state(f64 rb, f64 mb, f64 dt, f64 td) {
  const f64 wet = clamp(sim_weather.wet, 0.0, 1.0);
  // At rb=0.5, mb=0, dt=0, road=32 C -> mult = 1 + 0.035 - 0.090*wet (identical to baseline groove)
  const f64 r_eff = (0.070 - 0.180 * wet) * rb;
  const f64 m_eff = -0.24 * mb;
  const f64 d_eff = -0.22 * dt;
  // Direct asphalt bitumen temperature factor (neutral 16..42 C so wet feel tests at 18..32 C stay untouched)
  const f64 T_loc = sim_weather.road + td;
  const f64 t_cold = T_loc < 16.0 ? -0.025 * smooth(16.0, 6.0, T_loc) : 0.0;
  const f64 t_hot  = T_loc > 42.0 ? -0.035 * smooth(42.0, 56.0, T_loc) : 0.0;
  return clamp(1.0 + r_eff + m_eff + d_eff + t_cold + t_hot, 0.52, 1.12);
}

static void road_sample(const Track &t, const SimRoadState &rs, f64 s, f64 side, RoadSample &out) {
  const f64 fs = s * (ROAD_S / t.lap_length) - 0.5;
  const f64 fls = floor(fs);
  const int i0 = ((int)fls) & (ROAD_S - 1);
  const int i1 = (i0 + 1) & (ROAD_S - 1);
  const f64 ts = fs - fls;
  const RoadMeta &rm = t.road_meta[i0];
  const f64 fw = (side + rm.right) / (rm.left + rm.right) * ROAD_W - 0.5;
  const int j0 = clamp((int)floor(fw), 0, ROAD_W - 1);
  const int j1 = min(j0 + 1, ROAD_W - 1);
  const f64 tw = clamp(fw - floor(fw), 0.0, 1.0);
  auto bilerp = [&](const float arr[ROAD_S][ROAD_W]) {
    const f64 a = mix((f64)arr[i0][j0], (f64)arr[i0][j1], tw);
    const f64 b = mix((f64)arr[i1][j0], (f64)arr[i1][j1], tw);
    return mix(a, b, ts);
  };
  const f64 rb = bilerp(rs.rubber);
  const f64 mb = bilerp(rs.marbles);
  const f64 dt = bilerp(rs.dirt);
  const f64 wc = bilerp(rs.water_clear);
  const f64 td = bilerp(rs.temp_delta);
  out.valid = 1;
  out.si = ((int)floor(s * (ROAD_S / t.lap_length))) & (ROAD_S - 1);
  out.i0 = i0;
  out.wi = clamp((int)floor((side + rm.right) / (rm.left + rm.right) * ROAD_W), 0, ROAD_W - 1);
  out.rubber = rb;
  out.marbles = mb;
  out.dirt = dt;
  out.water_clear = wc;
  out.temp_delta = td;
  out.off = abs(side);
  out.lx = rm.lx;
  out.ly = rm.ly;
  out.grip_mult = road_grip_from_state(rb, mb, dt, td);
}

} // namespace

extern void sim_driver_track() __attribute__((weak));

OUTSIDE(int, sim_track)(const char *collision, int length, const char *line, int line_length) {
  init_iso_waves();
  g_track = {};
  sim_cones_reset();
  {
    SimRoadState *rs = road_buf();
    const int keep_id = rs->next_car_id, keep_fw = rs->fit_wheel;
    __builtin_memset(rs, 0, sizeof(SimRoadState));
    rs->next_car_id = keep_id;
    rs->fit_wheel = keep_fw;
  }
  if (!collision || length <= 0) { if (sim_driver_track) sim_driver_track(); return 1; } // clean flat-ground mode

  Reader r{(const uint8_t *)collision, length, 0};
  if (!r.ok(12)) return 0;
  if (r.u32() != 0x48534946u) return 0; // "FISH"
  if (r.i32() != 107) return 0;

  // Section 1: Edges
  g_track.n_edges = r.i32();
  if (g_track.n_edges < 0 || !read_grid(r, g_track.edge_grid)) return 0;
  if (!r.ok(g_track.n_edges * 40)) return 0;
  g_track.edges = (TrackEdge *)sim_take((size_t)max(1, g_track.n_edges) * sizeof(TrackEdge));
  for (int i = 0; i < g_track.n_edges; i++) {
    TrackEdge &e = g_track.edges[i];
    e.p0 = {r.f32(), r.f32(), r.f32()};
    e.p1 = {r.f32(), r.f32(), r.f32()};
    V3 n = {r.f32(), r.f32(), r.f32()};
    (void)r.u32(); // flags (contains uninitialized junk on some disc edges)
    e.n = ::length(n) > 1e-6 ? unit(n) : V3{1, 0, 0};
  }

  // Section 2: Faces
  if (!r.ok(8)) return 0;
  g_track.n_faces = r.i32();
  g_track.face_thickness = r.f32();
  if (g_track.n_faces < 0 || !read_grid(r, g_track.face_grid)) return 0;
  if (!r.ok(g_track.n_faces * 52)) return 0;
  g_track.faces = (TrackFace *)sim_take((size_t)max(1, g_track.n_faces) * sizeof(TrackFace));
  for (int i = 0; i < g_track.n_faces; i++) {
    TrackFace &f = g_track.faces[i];
    f.n      = {r.f32(), r.f32(), r.f32()};
    f.u_axis = {r.f32(), r.f32(), r.f32()};
    f.v_axis = {r.f32(), r.f32(), r.f32()};
    // Disc order verified in fn_8c06eb00 and bridge/notes.md: uOff, planeD, vOff
    f.u_off   = r.f32();
    f.plane_d = r.f32();
    f.v_off   = r.f32();
    f.flags   = r.u32();
    build_face_geom(f, g_track.face_thickness);
  }

  // Section 3: HeightMap
  if (!r.ok(20)) return 0;
  g_track.n_areas    = r.i32();
  g_track.n_surfaces = r.i32();
  g_track.n_normals  = r.i32();
  g_track.def_height = r.f32();
  g_track.snap_up    = abs(r.f32());
  if (g_track.n_areas < 0 || g_track.n_surfaces < 0 || g_track.n_normals < 0) return 0;
  if (!read_grid(r, g_track.hm_grid)) return 0;
  if (!r.ok(g_track.n_areas * 32 + g_track.n_surfaces * 12 + g_track.n_normals * 12)) return 0;

  g_track.areas    = (Area *)sim_take((size_t)max(1, g_track.n_areas) * sizeof(Area));
  g_track.surfaces = (V3   *)sim_take((size_t)max(1, g_track.n_surfaces) * sizeof(V3));
  g_track.normals  = (V3   *)sim_take((size_t)max(1, g_track.n_normals) * sizeof(V3));
  for (int i = 0; i < g_track.n_areas; i++) {
    Area &a = g_track.areas[i];
    a.ux = r.f32(); a.uy = r.f32(); a.u0 = r.f32();
    a.vx = r.f32(); a.vy = r.f32(); a.v0 = r.f32();
    a.g_u = sqrt(a.ux * a.ux + a.uy * a.uy);
    a.g_v = sqrt(a.vx * a.vx + a.vy * a.vy);
    a.g_w = sqrt(sq(a.ux + a.vx) + sq(a.uy + a.vy));
    a.flags = r.u32(); a.surf_idx = r.u16(); a.norm_idx = r.u16();
    if ((int)a.surf_idx >= g_track.n_surfaces) a.surf_idx = 0;
    if ((int)a.norm_idx >= g_track.n_normals)  a.norm_idx = 0;
  }
  for (int i = 0; i < g_track.n_surfaces; i++) g_track.surfaces[i] = {r.f32(), r.f32(), r.f32()};
  for (int i = 0; i < g_track.n_normals;  i++) g_track.normals[i]  = {r.f32(), r.f32(), r.f32()};
  for (int i = 0; i < g_track.n_areas; i++) {
    g_track.areas[i].surface = classify_surface(g_track.areas[i].flags, g_track.normals[g_track.areas[i].norm_idx]);
  }

  g_track.loaded = true;
  build_road_smoothing(g_track);
  if (line && line_length > 0) load_raceline(g_track, line, line_length);
  if (sim_driver_track) sim_driver_track();
  return 1;
}

static void fill_line_out(const Track &t, int seg, f64 u, f64 side, SimLine &out) {
  const LineSample &a = t.line[seg];
  const LineSample &b = t.line[(seg + 1) % t.n_line];
  const f64 px = mix(a.pos.x, b.pos.x, u);
  const f64 py = mix(a.pos.y, b.pos.y, u);
  const f64 pz = mix(a.pos.z, b.pos.z, u);
  f64 tx = mix(a.tx, b.tx, u), ty = mix(a.ty, b.ty, u);
  const f64 tl = max(1e-9, sqrt(tx * tx + ty * ty));
  tx /= tl; ty /= tl;
  out.found   = 1.0;
  out.s       = a.s + a.seg_len * u;
  out.side    = side;
  out.left    = mix(a.left, b.left, u);
  out.right   = mix(a.right, b.right, u);
  out.heading = atan2(ty, tx);
  out.curve   = mix(a.curve, b.curve, u);
  out.slope   = mix(a.slope, b.slope, u);
  out.bank    = mix(a.bank, b.bank, u);
  out.speed   = mix(a.speed, b.speed, u);
  out.x = px; out.y = py; out.z = pz;
}

static bool sim_line_proj(f64 x, f64 y, f64 z, int &segment, f64 &out_u, f64 &out_side) {
  const Track &t = g_track;
  if (!t.n_line) { segment = -1; return false; }

  int best = -1;
  f64 best_d2 = 1e18;
  auto test_idx = [&](int idx) {
    const LineSample &ls = t.line[idx];
    if (abs(ls.pos.z - z) > 4.5) return;
    const f64 dx = x - ls.pos.x, dy = y - ls.pos.y, d2 = dx * dx + dy * dy;
    if (d2 < best_d2) { best_d2 = d2; best = idx; }
  };

  // Fast path: search small window around remembered segment
  if (segment >= 0 && segment < t.n_line) {
    const int n = t.n_line;
    for (int d = -4; d <= 4; d++) {
      int idx = segment + d;
      if (idx < 0) idx += n;
      else if (idx >= n) idx -= n;
      test_idx(idx);
    }
  }
  // Fallback: 3x3 cells in 16 m spatial grid (or full scan if far off track)
  if (best < 0 || best_d2 > 225.0) {
    const int cx = (int)floor((x - t.lmin_x) * t.linv);
    const int cy = (int)floor((y - t.lmin_y) * t.linv);
    for (int dy = -1; dy <= 1; dy++) {
      const int gy = cy + dy; if (gy < 0 || gy >= t.lgy) continue;
      for (int dx = -1; dx <= 1; dx++) {
        const int gx = cx + dx; if (gx < 0 || gx >= t.lgx) continue;
        const LineCell &c = t.line_grid[gy * t.lgx + gx];
        for (int k = 0; k < c.count; k++) test_idx(t.line_indices[c.start + k]);
      }
    }
    if (best < 0) {
      for (int i = 0; i < t.n_line; i++) test_idx(i);
    }
  }
  if (best < 0) { segment = -1; return false; }

  // Project onto the best of the two adjacent segments [best, best+1] (checked first so vertex 0 reports s=0) and [best-1, best]
  int best_seg = best;
  f64 best_u = 0, proj_d2 = 1e18;
  for (int pass = 0; pass < 2; pass++) {
    const int i0 = pass == 0 ? best : (best + t.n_line - 1) % t.n_line;
    const int i1 = (i0 + 1) % t.n_line;
    const V3 p0 = t.line[i0].pos, p1 = t.line[i1].pos;
    const f64 dx = p1.x - p0.x, dy = p1.y - p0.y, l2 = dx * dx + dy * dy;
    const f64 u = l2 > 1e-9 ? clamp(((x - p0.x) * dx + (y - p0.y) * dy) / l2, 0.0, 1.0) : 0.0;
    const f64 ox = x - (p0.x + dx * u), oy = y - (p0.y + dy * u);
    const f64 d2 = ox * ox + oy * oy;
    if (d2 < proj_d2) { proj_d2 = d2; best_seg = i0; best_u = u; }
  }

  segment = best_seg;
  out_u = best_u;
  const LineSample &a = t.line[best_seg];
  const LineSample &b = t.line[(best_seg + 1) % t.n_line];
  const f64 px = mix(a.pos.x, b.pos.x, best_u);
  const f64 py = mix(a.pos.y, b.pos.y, best_u);
  f64 tx = mix(a.tx, b.tx, best_u), ty = mix(a.ty, b.ty, best_u);
  const f64 tl = max(1e-9, sqrt(tx * tx + ty * ty));
  tx /= tl; ty /= tl;
  // side: + to the LEFT of the line (left unit vector = (-ty, tx))
  out_side = (x - px) * (-ty) + (y - py) * tx;
  return true;
}

bool sim_line(f64 x, f64 y, f64 z, int &segment, SimLine &out) {
  f64 best_u = 0, side = 0;
  if (!sim_line_proj(x, y, z, segment, best_u, side)) { out = {}; return false; }
  fill_line_out(g_track, segment, best_u, side, out);
  return true;
}

f64 sim_line_length() {
  return g_track.n_line > 0 ? g_track.lap_length : 0.0;
}

bool sim_line_at(f64 s, SimLine &out) {
  const Track &t = g_track;
  if (!t.n_line || t.lap_length <= 0.0) { out = {}; return false; }
  const f64 L = t.lap_length;
  s -= floor(s / L) * L;
  if (s >= L || s < 0.0) s = 0.0;

  int lo = 0, hi = t.n_line - 1;
  while (lo < hi) {
    const int mid = (lo + hi + 1) >> 1;
    if (t.line[mid].s <= s) lo = mid;
    else hi = mid - 1;
  }
  const LineSample &a = t.line[lo];
  const f64 u = clamp((s - a.s) / a.seg_len, 0.0, 1.0);
  fill_line_out(t, lo, u, 0.0, out);
  out.s = s;
  return true;
}

bool sim_ground(f64 x, f64 y, f64 z, int &area, bool fine, SimGround &out) {
  init_iso_waves();
  if (!g_track.loaded) {
    area = 0;
    if (z < -2.0) { out = {}; return false; }
    const f64 wet = clamp(sim_weather.wet, 0.0, 1.0);
    out = {1.0, 0.0, {0.0, 0.0, 1.0}, SURF[ROAD].grip * (1.0 - SURF[ROAD].wet_drop * wet), 0.0, (f64)ROAD};
    return true;
  }

  f64 u, v;
  if (!query_hm_raw(g_track, x, y, z, area, fine, out, u, v)) return false;

  // Rubbered-in racing groove and off-line marbles/dirt on road asphalt
  if ((int)out.surface == ROAD && g_track.n_line > 0) {
    int seg = -1;
    SimLine sl;
    if (sim_line(x, y, out.z, seg, sl)) {
      if (sim_weather.style == 0.0) {
        SimRoadState *rs = road_buf();
        if (road_ensure_init(g_track, *rs)) {
          RoadSample smp;
          road_sample(g_track, *rs, sl.s, sl.side, smp);
          out.grip *= smp.grip_mult;
        }
      } else {
        const f64 d = abs(sl.side);
        const f64 wet = clamp(sim_weather.wet, 0.0, 1.0);
        const f64 groove = (0.035 - 0.090 * wet) * exp(-sq(d / 1.6));
        f64 dust = 0;
        if (d > 3.2) {
          const f64 outside = (sl.side * sl.curve < 0.0 && abs(sl.curve) > 0.004) ? 1.8 : 1.0;
          dust = -min(0.09, 0.015 * (d - 3.2) * outside);
        }
        out.grip *= (1.0 + groove + dust);
      }
    }
  }
  return true;
}

// Fast height+normal-only query for floor/cone contacts (skips ISO roughness, painted lines, and racing-line groove)
bool sim_ground_z(f64 x, f64 y, f64 z, int &area, f64 &hz, V3 &normal) {
  if (!g_track.loaded) {
    area = 0;
    if (z < -2.0) return false;
    hz = 0.0; normal = {0, 0, 1};
    return true;
  }
  SimGround out; f64 u, v;
  if (!query_hm_raw(g_track, x, y, z, area, false, out, u, v)) return false;
  hz = out.z; normal = out.normal;
  return true;
}

// Exact floor-penetration check for contact.cpp:detect_floor(): skips eval_patch & unit() whenever pw_z is strictly above ground.
bool sim_ground_floor(f64 x, f64 y, f64 pw_z, f64 z_above, int &area_io, f64 &hz_out, V3 &n_out) {
  const Track &t = g_track;
  const f64 z = pw_z + z_above;
  if (!t.loaded) {
    area_io = 0;
    if (z < -2.0 || pw_z >= 0.0) return false;
    hz_out = 0.0; n_out = {0, 0, 1};
    return true;
  }
  int best_i = -1;
  f64 best_z = t.def_height, best_u = 0, best_v = 0;
  if (area_io >= 0 && area_io < t.n_areas) {
    const Area &a = t.areas[area_io];
    if ((a.flags & 0x30000000u) == 0) {
      f64 u, v;
      if (area_contains(a, x, y, u, v)) {
        const V3 s = t.surfaces[a.surf_idx];
        const f64 hz = s.x * x + s.y * y + s.z;
        if (z - hz >= -t.snap_up) { best_i = area_io; best_z = hz; best_u = u; best_v = v; }
      }
    }
  }
  if (best_i < 0) {
    const int cx = (int)floor((x - t.hm_grid.min_c.x) * t.hm_grid.inv.x);
    const int cy = (int)floor((y - t.hm_grid.min_c.y) * t.hm_grid.inv.y);
    int pos = t.hm_grid.cell_list(cx, cy);
    if (pos) {
      while (pos < t.hm_grid.n_idx) {
        const uint16_t raw = t.hm_grid.index_list[pos++];
        if (!raw) break;
        const int idx = (int)raw - 1;
        if (idx < 0 || idx >= t.n_areas) continue;
        const Area &a = t.areas[idx];
        f64 u, v;
        if (!area_contains(a, x, y, u, v)) continue;
        const V3 s = t.surfaces[a.surf_idx];
        const f64 hz = s.x * x + s.y * y + s.z;
        if (z - hz < -t.snap_up) continue;
        if (hz >= best_z) {
          best_z = hz; best_i = idx; best_u = u; best_v = v;
          if ((a.flags & 0x20000000u) == 0 && (a.flags & 0x10000000u) == 0) break;
        }
      }
    }
  }
  if (best_i < 0) { area_io = -1; return false; }
  const Area &a = t.areas[best_i];
  area_io = (a.flags & 0x10000000u) ? -1 : best_i;
  if (a.patch_idx >= 0) {
    // Fast conservative reject: cubic Bezier deviation from triangle chord is bounded by smooth_max_dev + margin
    if (pw_z > best_z + t.smooth_max_dev + 0.015) return false;
    f64 hz = best_z, gx = 0, gy = 0;
    eval_patch(t.patches[a.patch_idx], clamp(best_u, 0.0, 1.0), clamp(best_v, 0.0, 1.0), hz, gx, gy);
    if (hz <= pw_z) return false;
    hz_out = hz; n_out = unit(V3{-gx, -gy, 1.0});
    return true;
  }
  if (best_z <= pw_z) return false;
  const V3 s = t.surfaces[a.surf_idx];
  hz_out = best_z; n_out = unit(V3{-s.x, -s.y, 1.0});
  return true;
}

// Fast 4-cam contact-patch query for tyre.cpp: shares one ISO 8608 evaluation and one cached sim_line lookup across all 4 cams,
// and takes a single-triangle fast path when all 4 cams lie cleanly inside one smooth road triangle.
int sim_ground_patch(V3 hub, V3 xw, V3 yw, f64 a_s, f64 b_s, int area[4], int &line_seg, bool fine, SimGround out[4], f64 &off, RoadSample *road_io, bool refresh_road) {
  init_iso_waves();
  const f64 ox[4] = { a_s,  a_s, -a_s, -a_s};
  const f64 oy[4] = { b_s, -b_s,  b_s, -b_s};
  const f64 wet = clamp(sim_weather.wet, 0.0, 1.0);

  if (!g_track.loaded) {
    if (hub.z < -2.0) { for (int i = 0; i < 4; i++) out[i] = {}; return 0; }
    const f64 grip = SURF[ROAD].grip * (1.0 - SURF[ROAD].wet_drop * wet);
    for (int i = 0; i < 4; i++) {
      area[i] = 0;
      out[i] = {1.0, 0.0, {0.0, 0.0, 1.0}, grip, 0.0, (f64)ROAD};
    }
    if (road_io && refresh_road) *road_io = {0, 0, 0, 0, 1.0, 0, 0, 0, 0, 0, 4.0, 0, 1};
    return 4;
  }

  f64 iso_z = 0, iso_gx = 0, iso_gy = 0;
  if (fine) eval_iso(hub.x, hub.y, 1.0, iso_z, iso_gx, iso_gy);

  f64 dx[4], dy[4], px[4], py[4];
  for (int i = 0; i < 4; i++) {
    dx[i] = xw.x * ox[i] + yw.x * oy[i];
    dy[i] = xw.y * ox[i] + yw.y * oy[i];
    px[i] = hub.x + dx[i];
    py[i] = hub.y + dy[i];
  }

  // Single-triangle fast path (~95% of wheel substeps on road asphalt):
  // All 4 cams inside cached non-overpass ROAD triangle with no edge paint -> 1 patch eval + 1 unit() instead of 4 + 8!
  int n_hit = 0;
  bool has_road = false;
  f64 z_ref = hub.z;
  const int a0 = area[0];
  if (a0 >= 0 && a0 < g_track.n_areas) {
    const Area &a = g_track.areas[a0];
    if ((a.flags & 0x30000000u) == 0 && a.surface == ROAD && !a.edge_paint) {
      f64 uc, vc, u_tmp, v_tmp;
      bool inside = false;
      if (sim_weather.style == 0.0 && (a.flags & 0x08000000u) == 0) {
        if (area_contains(a, hub.x, hub.y, uc, vc)) {
          const f64 du = abs(a.ux * xw.x + a.uy * xw.y) * a_s + abs(a.ux * yw.x + a.uy * yw.y) * b_s;
          const f64 dv = abs(a.vx * xw.x + a.vy * xw.y) * a_s + abs(a.vx * yw.x + a.vy * yw.y) * b_s;
          const f64 dw = abs((a.ux + a.vx) * xw.x + (a.uy + a.vy) * xw.y) * a_s + abs((a.ux + a.vx) * yw.x + (a.uy + a.vy) * yw.y) * b_s;
          inside = (uc - du >= -1e-6) && (vc - dv >= -1e-6) && (uc + vc + dw <= 1.0 + 1e-6);
        }
      } else {
        inside = area_contains(a, hub.x, hub.y, uc, vc) &&
                 area_contains(a, px[0], py[0], u_tmp, v_tmp) &&
                 area_contains(a, px[1], py[1], u_tmp, v_tmp) &&
                 area_contains(a, px[2], py[2], u_tmp, v_tmp) &&
                 area_contains(a, px[3], py[3], u_tmp, v_tmp);
      }
      if (inside) {
        const V3 s = g_track.surfaces[a.surf_idx];
        f64 hzc = s.x * hub.x + s.y * hub.y + s.z;
        if (hub.z - hzc >= -g_track.snap_up) {
          f64 gxc = s.x, gyc = s.y;
          if (a.patch_idx >= 0) {
            if (sim_weather.style == 0.0) eval_patch_fast(g_track.patches[a.patch_idx], clamp(uc, 0.0, 1.0), clamp(vc, 0.0, 1.0), hzc, gxc, gyc);
            else eval_patch(g_track.patches[a.patch_idx], clamp(uc, 0.0, 1.0), clamp(vc, 0.0, 1.0), hzc, gxc, gyc);
          }
          const f64 gx_tot = gxc + iso_gx, gy_tot = gyc + iso_gy;
          const V3 n = unit(V3{-gx_tot, -gy_tot, 1.0});
          const f64 grip = SURF[ROAD].grip * (1.0 - SURF[ROAD].wet_drop * wet);
          for (int i = 0; i < 4; i++) {
            area[i] = a0;
            const f64 hz = hzc + iso_z + gx_tot * dx[i] + gy_tot * dy[i];
            out[i] = {1.0, hz, n, grip, 0.0, (f64)ROAD};
          }
          n_hit = 4; has_road = true; z_ref = hzc;
        }
      }
    }
  }

  // General 4-cam path (seams, kerbs, painted lines, off-road, overpasses)
  if (n_hit == 0) {
    const Track &t = g_track;
    for (int i = 0; i < 4; i++) {
      if (sim_weather.style == 0.0) {
        // Direct lookup returning raw (gx, gy) to avoid redundant unit() -> divide-by-nz -> unit()
        int best_i = -1;
        f64 best_z = t.def_height, best_u = 0, best_v = 0;
        int &area_io = area[i];
        const f64 x = px[i], y = py[i], z = hub.z;
        if (area_io >= 0 && area_io < t.n_areas) {
          const Area &a = t.areas[area_io];
          if ((a.flags & 0x30000000u) == 0) {
            f64 u, v;
            if (area_contains(a, x, y, u, v)) {
              const V3 s = t.surfaces[a.surf_idx];
              const f64 hz = s.x * x + s.y * y + s.z;
              if (z - hz >= -t.snap_up) { best_i = area_io; best_z = hz; best_u = u; best_v = v; }
            }
          }
        }
        if (best_i < 0) {
          const int cx = (int)floor((x - t.hm_grid.min_c.x) * t.hm_grid.inv.x);
          const int cy = (int)floor((y - t.hm_grid.min_c.y) * t.hm_grid.inv.y);
          int pos = t.hm_grid.cell_list(cx, cy);
          if (pos) {
            while (pos < t.hm_grid.n_idx) {
              const uint16_t raw = t.hm_grid.index_list[pos++];
              if (!raw) break;
              const int idx = (int)raw - 1;
              if (idx < 0 || idx >= t.n_areas) continue;
              const Area &a = t.areas[idx];
              f64 u, v;
              if (!area_contains(a, x, y, u, v)) continue;
              const V3 s = t.surfaces[a.surf_idx];
              const f64 hz = s.x * x + s.y * y + s.z;
              if (z - hz < -t.snap_up) continue;
              if (hz >= best_z) {
                best_z = hz; best_i = idx; best_u = u; best_v = v;
                if ((a.flags & 0x20000000u) == 0 && (a.flags & 0x10000000u) == 0) break;
              }
            }
          }
        }
        if (best_i < 0) { area_io = -1; out[i] = {}; continue; }
        const Area &a = t.areas[best_i];
        area_io = (a.flags & 0x10000000u) ? -1 : best_i;
        const f64 u_hit = clamp(best_u, 0.0, 1.0), v_hit = clamp(best_v, 0.0, 1.0);
        f64 hz = best_z, gx = 0, gy = 0;
        if (a.patch_idx >= 0) eval_patch_fast(t.patches[a.patch_idx], u_hit, v_hit, hz, gx, gy);
        else { const V3 s = t.surfaces[a.surf_idx]; gx = s.x; gy = s.y; }
        uint8_t surf = a.surface;
        if (surf == ROAD && a.edge_paint) {
          const f64 w = max(0.0, 1.0 - u_hit - v_hit);
          if (((a.edge_paint & 1u) && a.g_v > 1e-9 && v_hit / a.g_v < 0.25) ||
              ((a.edge_paint & 2u) && a.g_w > 1e-9 && w / a.g_w < 0.25) ||
              ((a.edge_paint & 4u) && a.g_u > 1e-9 && u_hit / a.g_u < 0.25)) surf = PAINT;
        }
        n_hit++;
        z_ref = hz;
        if (surf == ROAD) has_road = true;
        if (fine) {
          const f64 rm = SURF[surf].rough_mult;
          hz += (iso_z + iso_gx * dx[i] + iso_gy * dy[i]) * rm;
          gx += iso_gx * rm; gy += iso_gy * rm;
          if (surf == KERB) {
            const f64 sk = x * a.kerb_tx + y * a.kerb_ty;
            const f64 k1 = 2.0 * PI / 0.42;
            const SinCos2 sc12 = sincos2(wasm_f64x2_make(k1 * sk, 2.0 * k1 * sk));
            const f64 amp = 0.006;
            hz += amp * (1.0 + wasm_f64x2_extract_lane(sc12.s, 0) + 0.28 * wasm_f64x2_extract_lane(sc12.s, 1));
            const f64 ddz = amp * k1 * (wasm_f64x2_extract_lane(sc12.c, 0) + 0.56 * wasm_f64x2_extract_lane(sc12.c, 1)) * 0.45;
            gx += ddz * a.kerb_tx; gy += ddz * a.kerb_ty;
          }
        }
        const f64 grip = SURF[surf].grip * (1.0 - SURF[surf].wet_drop * wet);
        out[i] = {1.0, hz, unit(V3{-gx, -gy, 1.0}), grip, SURF[surf].drag, (f64)surf};
        continue;
      }
      f64 uh, vh;
      if (!query_hm_raw(g_track, px[i], py[i], hub.z, area[i], false, out[i], uh, vh)) continue;
      n_hit++;
      z_ref = out[i].z;
      const int surf = (int)out[i].surface;
      if (surf == ROAD) has_road = true;
      if (fine) {
        f64 gx = -out[i].normal.x / max(0.2, out[i].normal.z);
        f64 gy = -out[i].normal.y / max(0.2, out[i].normal.z);
        const f64 rm = SURF[surf].rough_mult;
        out[i].z += (iso_z + iso_gx * dx[i] + iso_gy * dy[i]) * rm;
        gx += iso_gx * rm; gy += iso_gy * rm;
        if (surf == KERB && area[i] >= 0 && area[i] < g_track.n_areas) {
          const Area &a = g_track.areas[area[i]];
          const f64 sk = px[i] * a.kerb_tx + py[i] * a.kerb_ty;
          const f64 k1 = 2.0 * PI / 0.42;
          const SinCos sc1 = sincos(k1 * sk), sc2 = sincos(2.0 * k1 * sk);
          const f64 amp = 0.006;
          out[i].z += amp * (1.0 + sc1.s + 0.28 * sc2.s);
          const f64 ddz = amp * k1 * (sc1.c + 0.56 * sc2.c) * 0.45;
          gx += ddz * a.kerb_tx; gy += ddz * a.kerb_ty;
        }
        out[i].normal = unit(V3{-gx, -gy, 1.0});
      }
    }
  }

  // Apply living-road lattice (style=0, refreshed once per 1/120 s step) or fixed Arcade groove (style>0)
  if (has_road && g_track.n_line > 0) {
    if (sim_weather.style == 0.0 && road_io) {
      if (refresh_road) {
        f64 lu = 0, side = 0;
        SimRoadState *rs = road_buf();
        if (sim_line_proj(hub.x, hub.y, z_ref, line_seg, lu, side) && road_ensure_init(g_track, *rs)) {
          const f64 s = g_track.line[line_seg].s + g_track.line[line_seg].seg_len * lu;
          road_sample(g_track, *rs, s, side, *road_io);
          off = road_io->off;
        } else {
          *road_io = {0, 0, 0, 0, 1.0, 0, 0, 0, 0, 0, 4.0, 0, 1};
        }
      } else {
        off = road_io->off;
      }
      if (road_io->valid) {
        const f64 mult = road_io->grip_mult;
        for (int i = 0; i < 4; i++) {
          if (out[i].found > 0.5 && (int)out[i].surface == ROAD) out[i].grip *= mult;
        }
      }
    } else {
      f64 lu = 0, side = 0;
      if (sim_line_proj(hub.x, hub.y, z_ref, line_seg, lu, side)) {
        const f64 d = off = abs(side);
        const f64 groove = (0.035 - 0.090 * wet) * exp(-sq(d / 1.6));
        f64 dust = 0;
        if (d > 3.2) {
          const f64 curve = mix(g_track.line[line_seg].curve, g_track.line[(line_seg + 1) % g_track.n_line].curve, lu);
          const f64 outside = (side * curve < 0.0 && abs(curve) > 0.004) ? 1.8 : 1.0;
          dust = -min(0.09, 0.015 * (d - 3.2) * outside);
        }
        const f64 mult = 1.0 + groove + dust;
        for (int i = 0; i < 4; i++) {
          if (out[i].found > 0.5 && (int)out[i].surface == ROAD) out[i].grip *= mult;
        }
      }
    }
  } else if (road_io && refresh_road) {
    // Still track road cell when briefly on paint/kerb so water/temp stay coherent
    road_io->valid = 0;
    road_io->grip_mult = 1.0;
    road_io->marbles = 0.0;
    road_io->dirt = 0.0;
    road_io->water_clear = 0.0;
    road_io->temp_delta = 0.0;
  }
  return n_hit;
}

int sim_road_alloc_car_id() {
  SimRoadState *rs = road_buf();
  if (rs->fit_wheel == 0) rs->next_car_id++;
  const int id = rs->next_car_id;
  rs->fit_wheel = (rs->fit_wheel + 1) & 3;
  return id;
}

static void road_commit_cell(SimRoadState &rs, const RoadPendCell &p) {
  const int si = p.si, wi = p.wi;
  if ((unsigned)si >= ROAD_S || (unsigned)wi >= ROAD_W) return;

  if (p.d_rub > 0.0f) {
    rs.rubber[si][wi] = (float)min(1.0, (f64)rs.rubber[si][wi] + 0.70 * p.d_rub);
    if (wi > 0) rs.rubber[si][wi - 1] = (float)min(1.0, (f64)rs.rubber[si][wi - 1] + 0.15 * p.d_rub);
    if (wi + 1 < ROAD_W) rs.rubber[si][wi + 1] = (float)min(1.0, (f64)rs.rubber[si][wi + 1] + 0.15 * p.d_rub);
  }
  if (p.d_marb > 0.0f) {
    if (p.w1 >= 0 && p.w1 < ROAD_W && p.w1 != wi)
      rs.marbles[si][p.w1] = (float)min(1.0, (f64)rs.marbles[si][p.w1] + 0.55 * p.d_marb);
    if (p.w2 >= 0 && p.w2 < ROAD_W && p.w2 != wi)
      rs.marbles[si][p.w2] = (float)min(1.0, (f64)rs.marbles[si][p.w2] + 0.45 * p.d_marb);
  }
  if (p.d_marb_sweep > 0.0f) {
    const f64 m_here = (f64)rs.marbles[si][wi];
    const f64 swept = min(m_here, (f64)p.d_marb_sweep);
    rs.marbles[si][wi] = (float)max(0.0, m_here - swept);
    if (p.out_dir != 0) {
      const int wn = clamp(wi + (int)p.out_dir, 0, ROAD_W - 1);
      if (wn != wi) rs.marbles[si][wn] = (float)min(1.0, (f64)rs.marbles[si][wn] + 0.45 * swept);
    }
  }
  if (p.d_dirt_add > 0.0f) {
    rs.dirt[si][wi] = (float)min(1.0, (f64)rs.dirt[si][wi] + 0.70 * p.d_dirt_add);
    if (wi > 0) rs.dirt[si][wi - 1] = (float)min(1.0, (f64)rs.dirt[si][wi - 1] + 0.15 * p.d_dirt_add);
    if (wi + 1 < ROAD_W) rs.dirt[si][wi + 1] = (float)min(1.0, (f64)rs.dirt[si][wi + 1] + 0.15 * p.d_dirt_add);
  }
  if (p.d_dirt_sweep > 0.0f) {
    rs.dirt[si][wi] = (float)max(0.0, (f64)rs.dirt[si][wi] - p.d_dirt_sweep);
    if (wi > 0) rs.dirt[si][wi - 1] = (float)max(0.0, (f64)rs.dirt[si][wi - 1] - 0.30 * p.d_dirt_sweep);
    if (wi + 1 < ROAD_W) rs.dirt[si][wi + 1] = (float)max(0.0, (f64)rs.dirt[si][wi + 1] - 0.30 * p.d_dirt_sweep);
  }
  if (p.d_water_clear > 0.0f) {
    rs.water_clear[si][wi] = (float)min(0.85 * p.water_base, (f64)rs.water_clear[si][wi] + p.d_water_clear);
  }
  if (p.d_temp != 0.0f) {
    rs.temp_delta[si][wi] = (float)clamp((f64)rs.temp_delta[si][wi] + p.d_temp, -4.0, 14.0);
  }
}

void sim_road_deposit(int car_id, int si, int i0, int wi, f64 dt, f64 p_fric, f64 q_to_road, f64 fz, f64 fy_abs,
                      f64 v_spd, f64 wear_fac, f64 dirt_drop, f64 dirt_tyre,
                      f64 water_base, f64 drain, f64 pickup_take, f64 T_s,
                      int outward_dir, f64 &dirt_pickup_out) {
  dirt_pickup_out = 0.0;
  if (sim_weather.style > 0.0 || sim_weather.evolve <= 0.0) return;
  if (!g_track.n_line || !g_track.road_meta || g_track.lap_length <= 0.0) return;
  if ((unsigned)si >= ROAD_S || (unsigned)wi >= ROAD_W) return;
  SimRoadState *rs = road_buf();
  if (!road_ensure_init(g_track, *rs)) return;

  // Stage every deposit in this car's own pending trail so neither this wheel nor the other wheels
  // of the same car (nor bilinear interpolation onto the cell) can ever read what this car just wrote.
  // Entries commit into the live lattice in sim_road_step() as soon as all 4 wheels leave station si.
  const int cid = car_id > 0 ? car_id : 1;
  RoadCarTrail &tr = rs->trails[(cid - 1) % ROAD_CARS];
  if (tr.car_id != cid) {
    for (int k = 0; k < tr.n_pend; k++) road_commit_cell(*rs, tr.cell[k]);
    tr = {};
    tr.car_id = cid;
  }
  const int i0w = i0 & (ROAD_S - 1);
  if (tr.step_stamp != rs->steps) {
    tr.step_stamp = rs->steps;
    tr.min_i0 = i0w;
  } else {
    const int d = ((i0w - tr.min_i0 + ROAD_S / 2) & (ROAD_S - 1)) - ROAD_S / 2;
    if (d < 0) tr.min_i0 = i0w;
  }

  int idx = -1;
  for (int k = 0; k < tr.n_pend; k++) {
    if (tr.cell[k].si == si && tr.cell[k].wi == wi) { idx = k; break; }
  }
  if (idx < 0) {
    if (tr.n_pend >= ROAD_PEND) {
      road_commit_cell(*rs, tr.cell[0]);
      for (int k = 1; k < tr.n_pend; k++) tr.cell[k - 1] = tr.cell[k];
      tr.n_pend--;
    }
    idx = tr.n_pend++;
    tr.cell[idx] = {};
    tr.cell[idx].si = (int16_t)si;
    tr.cell[idx].wi = (int16_t)wi;
    tr.cell[idx].w1 = tr.cell[idx].w2 = -1;
  }
  RoadPendCell &pc = tr.cell[idx];
  pc.age = 0;

  const f64 ev = clamp(sim_weather.evolve, 0.0, 5.0);
  const f64 wet = clamp(sim_weather.wet, 0.0, 1.0);
  const RoadMeta &rm = g_track.road_meta[si];
  const f64 cell_len = g_track.lap_length / ROAD_S;
  const f64 cell_w = (rm.left + rm.right) / ROAD_W;
  const f64 len_scale = 6.0 / max(1.0, cell_len);
  const f64 pass_frac = min(0.6, (v_spd * dt) / max(1.0, cell_len));

  // 1. Rubber laydown from warm sliding tyres on dry/damp asphalt
  const f64 dry_f = clamp(1.0 - wet * 1.6, 0.0, 1.0);
  if (dry_f > 0.0 && p_fric > 50.0 && T_s > 40.0) {
    const f64 warm_f = smooth(40.0, 75.0, T_s);
    const f64 r_eff = min(1.0, (f64)rs->rubber[si][wi] + 0.70 * pc.d_rub);
    const f64 d_rub = ev * len_scale * 1.8e-6 * p_fric * dt * warm_f * dry_f * wear_fac * max(0.0, 1.0 - r_eff);
    if (d_rub > 0.0) pc.d_rub += (float)d_rub;
  }

  // 2. Marbles flung radially outward during loaded cornering, plus sweeping/pickup on the driven cell
  if (outward_dir != 0 && fy_abs > 0.25 * max(500.0, fz) && p_fric > 1500.0 && sim_weather.tyre_wear > 0.0) {
    const f64 d_marb = ev * len_scale * 2.2e-6 * p_fric * dt * wear_fac * (1.0 - 0.7 * wet);
    pc.w1 = (int16_t)clamp(wi + outward_dir * 2, 0, ROAD_W - 1);
    pc.w2 = (int16_t)clamp(wi + outward_dir * 3, 0, ROAD_W - 1);
    pc.d_marb += (float)d_marb;
  }
  const f64 m_here = max(0.0, (f64)rs->marbles[si][wi] - pc.d_marb_sweep);
  if (m_here > 1e-4) {
    const f64 swept = min(m_here, ev * (0.08 * pass_frac * m_here + 0.25 * pickup_take));
    pc.d_marb_sweep += (float)swept;
    if (outward_dir != 0) pc.out_dir = (int16_t)outward_dir;
  }

  // 3. Dirt & gravel carry-back along concentration gradient, and sweeping by cleaner traffic & car wake
  const f64 d_cell = clamp((f64)rs->dirt[si][wi] + 0.70 * pc.d_dirt_add - pc.d_dirt_sweep, 0.0, 1.0);
  if (dirt_drop > 0.0 && dirt_tyre > d_cell) {
    pc.d_dirt_add += (float)(ev * len_scale * 1.6 * dirt_drop);
  } else if (d_cell > dirt_tyre + 0.01 && pass_frac > 0.0) {
    const f64 sweep = ev * 0.35 * pass_frac * (d_cell - dirt_tyre);
    pc.d_dirt_sweep += (float)sweep;
    dirt_pickup_out = 0.20 * sweep;
  }

  // 4. Water pressed away from the wheel track (base depth stays in sim_depth())
  if (water_base > 0.02 && v_spd > 2.0) {
    const f64 wc_live = (f64)rs->water_clear[si][wi];
    const f64 wc_eff = wc_live + pc.d_water_clear;
    const f64 rem = max(0.0, water_base - wc_eff);
    const f64 clr = ev * rem * min(0.55, pass_frac * (0.55 + 1.45 * drain));
    pc.water_base = (float)max((f64)pc.water_base, water_base);
    pc.d_water_clear = (float)min(max(0.0, 0.85 * water_base - wc_live), (f64)pc.d_water_clear + clr);
  }

  // 5. Two-way road skin heating from tyre friction & contact conduction (top 2 mm asphalt ~4700 J/(m^2 K))
  const f64 c_cell = 4700.0 * max(2.0, cell_len * cell_w);
  pc.d_temp += (float)(ev * (q_to_road * dt) / c_cell);
}

void sim_road_step(f64 dt) {
  if (sim_weather.style > 0.0) return;
  if (!g_track.n_line || !g_track.road_meta || g_track.lap_length <= 0.0) return;
  SimRoadState *rs = road_buf();
  if (!road_ensure_init(g_track, *rs)) return;
  const int cur_step = rs->steps;
  rs->steps++;
  if (sim_weather.evolve <= 0.0) return;

  // Commit staged per-car deposits once all 4 wheels of that car have strictly left station si's bilinear support
  for (int c = 0; c < ROAD_CARS; c++) {
    RoadCarTrail &tr = rs->trails[c];
    if (tr.n_pend <= 0) continue;
    const bool active = (tr.step_stamp == cur_step);
    int keep = 0;
    for (int k = 0; k < tr.n_pend; k++) {
      RoadPendCell &p = tr.cell[k];
      bool commit = false;
      if (!active) {
        if (++p.age >= 90) commit = true;
      } else {
        const int fwd = (tr.min_i0 - (int)p.si) & (ROAD_S - 1);
        // fwd in [1, ROAD_S/2): rear-most wheel strictly past station si (zero bilinear overlap)
        // fwd in [ROAD_S/2, ROAD_S-16): car was placed/teleported elsewhere on the track
        if ((fwd >= 1 && fwd < ROAD_S / 2) || (fwd >= ROAD_S / 2 && fwd < ROAD_S - 16)) commit = true;
      }
      if (commit) road_commit_cell(*rs, p);
      else tr.cell[keep++] = p;
    }
    tr.n_pend = keep;
  }

  static constexpr int STRIDE = 32; // 32 stations / step -> full 1024-station lap every 0.267 s
  const int s0 = rs->sweep_idx & (ROAD_S - 1);
  rs->sweep_idx = (s0 + STRIDE) & (ROAD_S - 1);

  const f64 ev = clamp(sim_weather.evolve, 0.0, 5.0);
  const f64 dt_sw = dt * (ROAD_S / STRIDE);
  const f64 wet = clamp(sim_weather.wet, 0.0, 1.0);
  const f64 sun = clamp(sim_weather.sun, 0.0, 1.0);
  const f64 film = clamp(sim_weather.film, 0.0, 1.0);
  const bool has_water = (wet > 0.0 || film > 0.0);
  const float dec_t = (float)exp(-dt_sw / 45.0);
  // Dark rubber absorbs slightly more sun when dry; wet road cooling is already in weather.js (-2*film)
  const float sun_rub_k = (float)(2.5 * sun * (1.0 - wet));
  const f64 wind_spd = sqrt(sim_weather.wind_x * sim_weather.wind_x + sim_weather.wind_y * sim_weather.wind_y);
  const float dec_dirt = (float)exp(-dt_sw * ev / max(40.0, 180.0 - 8.0 * wind_spd));
  // Heavy rain washes vulcanized rubber out over hours (~6 h downpour), loose marbles faster (~30 min)
  const float dec_wash_r = wet > 0.35 ? (float)exp(-dt_sw * ev * wet / 21600.0) : 1.0f;
  const float dec_wash_m = wet > 0.35 ? (float)exp(-dt_sw * ev * wet / 1800.0) : 1.0f;

  for (int k = 0; k < STRIDE; k++) {
    const int si = (s0 + k) & (ROAD_S - 1);
    const RoadMeta &rm = g_track.road_meta[si];
    float *rb = rs->rubber[si], *mb = rs->marbles[si], *dr = rs->dirt[si], *td = rs->temp_delta[si];

    if (has_water) {
      float *wc = rs->water_clear[si];
      // Runback time constant: ~2.5-3.5 s in heavy storm, ~14-20 s in damp/sunny drying conditions
      const f64 tau_w = (2.5 + 14.0 * sq(1.0 - wet) * (0.4 + 0.6 * sun)) / (1.0 + 4.0 * abs(rm.bank));
      const float dec_w = (float)exp(-dt_sw * ev / max(1.0, tau_w));
      float prev = wc[0];
      for (int iw = 0; iw < ROAD_W; iw++) {
        const float cur = wc[iw];
        const float nxt = iw + 1 < ROAD_W ? wc[iw + 1] : cur;
        // Lateral sheet-flow runback from wetter neighboring bins + rain refill decay
        wc[iw] = (cur * 0.86f + (prev + nxt) * 0.07f) * dec_w;
        prev = cur;
      }
    }

    for (int iw = 0; iw < ROAD_W; iw++) {
      const float tgt_t = sun_rub_k * rb[iw];
      td[iw] = tgt_t + (td[iw] - tgt_t) * dec_t;
      dr[iw] *= dec_dirt;
      if (dec_wash_r < 1.0f) {
        rb[iw] *= dec_wash_r;
        mb[iw] *= dec_wash_m;
      }
    }
  }
}

// 2D DDA raycast against wall Faces (extruded by face_thickness) through face_grid
f64 sim_wall(V3 from, f64 dx, f64 dy, f64 far, V3 *normal) {
  if (!g_track.loaded || g_track.n_faces <= 0 || far <= 0) return far;
  const f64 len = sqrt(dx * dx + dy * dy);
  if (len < 1e-12) return far;
  dx /= len; dy /= len;

  const Grid2D &g = g_track.face_grid;
  const f64 fx0 = (from.x - g.min_c.x) * g.inv.x;
  const f64 fy0 = (from.y - g.min_c.y) * g.inv.y;
  int cx = (int)floor(fx0), cy = (int)floor(fy0);
  const int sx = dx > 0 ? 1 : (dx < 0 ? -1 : 0);
  const int sy = dy > 0 ? 1 : (dy < 0 ? -1 : 0);
  const f64 rx = abs(dx) > 1e-12 ? 1.0 / (abs(dx) * g.inv.x) : 1e18;
  const f64 ry = abs(dy) > 1e-12 ? 1.0 / (abs(dy) * g.inv.y) : 1e18;
  f64 tx_next = sx > 0 ? (floor(fx0) + 1.0 - fx0) * rx : (sx < 0 ? (fx0 - floor(fx0)) * rx : 1e18);
  f64 ty_next = sy > 0 ? (floor(fy0) + 1.0 - fy0) * ry : (sy < 0 ? (fy0 - floor(fy0)) * ry : 1e18);

  f64 best_t = far;
  V3 best_n = {0, 0, 0};
  f64 t_cur = 0;
  const int max_cx = g.gx * g.sub_size, max_cy = g.gy * g.sub_size;
  const f64 thk = g_track.face_thickness;

  for (int step = 0; step < 256 && t_cur <= best_t; step++) {
    if (cx >= 0 && cy >= 0 && cx < max_cx && cy < max_cy) {
      int pos = g.cell_list(cx, cy);
      if (pos) {
        while (pos < g.n_idx) {
          const uint16_t raw = g.index_list[pos++];
          if (!raw) break;
          const int fi = (int)raw - 1;
          if (fi < 0 || fi >= g_track.n_faces) continue;
          const TrackFace &f = g_track.faces[fi];
          const f64 dn = dx * f.n.x + dy * f.n.y;
          if (dn >= -1e-7) continue; // only hit track-facing front of barrier
          const f64 dist0 = dot(from, f.n) - (f.plane_d + thk);
          if (dist0 < -thk) continue; // started behind wall
          const f64 t = dist0 > 0 ? -dist0 / dn : 0.0;
          if (t >= best_t) continue;
          const V3 p = {from.x + dx * t, from.y + dy * t, from.z};
          const f64 u = f.u_off - dot(p, f.u_axis);
          if (u < -1e-4 || u > 1.0 + 1e-4) continue;
          const f64 v = f.v_off - dot(p, f.v_axis);
          if (v < -1e-4) continue;
          if (f.flags & 0x08000000u) { if (v > 1.0 + 1e-4) continue; }
          else { if (u + v > 1.0 + 1e-4) continue; }
          best_t = t;
          best_n = f.n;
        }
      }
    }
    if (tx_next < ty_next) { t_cur = tx_next; tx_next += rx; cx += sx; }
    else                   { t_cur = ty_next; ty_next += ry; cy += sy; }
  }
  if (best_t < far && normal) *normal = best_n;
  return best_t;
}

int sim_query_faces(V3 bmin, V3 bmax, const TrackFace **out, int max_out, f64 &thickness) {
  thickness = g_track.face_thickness;
  if (!g_track.loaded || g_track.n_faces <= 0 || max_out <= 0) return 0;
  const Grid2D &g = g_track.face_grid;
  const int max_cx = g.gx * g.sub_size - 1, max_cy = g.gy * g.sub_size - 1;
  const int x0 = clamp((int)floor((bmin.x - g.min_c.x) * g.inv.x), 0, max_cx);
  const int y0 = clamp((int)floor((bmin.y - g.min_c.y) * g.inv.y), 0, max_cy);
  const int x1 = clamp((int)floor((bmax.x - g.min_c.x) * g.inv.x), 0, max_cx);
  const int y1 = clamp((int)floor((bmax.y - g.min_c.y) * g.inv.y), 0, max_cy);
  int n = 0;
  for (int cy = y0; cy <= y1; cy++) {
    for (int cx = x0; cx <= x1; cx++) {
      int pos = g.cell_list(cx, cy);
      if (!pos) continue;
      while (pos < g.n_idx) {
        const uint16_t raw = g.index_list[pos++];
        if (!raw) break;
        const int fi = (int)raw - 1;
        if (fi < 0 || fi >= g_track.n_faces) continue;
        const TrackFace *f = &g_track.faces[fi];
        if (f->bmax.x < bmin.x || f->bmin.x > bmax.x ||
            f->bmax.y < bmin.y || f->bmin.y > bmax.y ||
            f->bmax.z < bmin.z || f->bmin.z > bmax.z) continue;
        bool dup = false;
        for (int k = 0; k < n; k++) if (out[k] == f) { dup = true; break; }
        if (!dup && n < max_out) out[n++] = f;
      }
    }
  }
  return n;
}

int sim_query_edges(V3 bmin, V3 bmax, const TrackEdge **out, int max_out) {
  if (!g_track.loaded || g_track.n_edges <= 0 || max_out <= 0) return 0;
  const Grid2D &g = g_track.edge_grid;
  const int max_cx = g.gx * g.sub_size - 1, max_cy = g.gy * g.sub_size - 1;
  const int x0 = clamp((int)floor((bmin.x - g.min_c.x) * g.inv.x), 0, max_cx);
  const int y0 = clamp((int)floor((bmin.y - g.min_c.y) * g.inv.y), 0, max_cy);
  const int x1 = clamp((int)floor((bmax.x - g.min_c.x) * g.inv.x), 0, max_cx);
  const int y1 = clamp((int)floor((bmax.y - g.min_c.y) * g.inv.y), 0, max_cy);
  int n = 0;
  for (int cy = y0; cy <= y1; cy++) {
    for (int cx = x0; cx <= x1; cx++) {
      int pos = g.cell_list(cx, cy);
      if (!pos) continue;
      while (pos < g.n_idx) {
        const uint16_t raw = g.index_list[pos++];
        if (!raw) break;
        const int ei = (int)raw - 1;
        if (ei < 0 || ei >= g_track.n_edges) continue;
        const TrackEdge *e = &g_track.edges[ei];
        bool dup = false;
        for (int k = 0; k < n; k++) if (out[k] == e) { dup = true; break; }
        if (!dup && n < max_out) out[n++] = e;
      }
    }
  }
  return n;
}

f64 sim_track_smooth_max_dev() { return g_track.smooth_max_dev; }

OUTSIDE(SimGround *, sim_ask_ground)(f64 x, f64 y, f64 z) {
  sim_weather = *sim_weathers();
  int a = -1; sim_ground(x, y, z, a, true, g_ask_ground); return &g_ask_ground;
}

OUTSIDE(SimRoad *, sim_ask_road)(f64 x, f64 y, f64 z) {
  sim_weather = *sim_weathers();
  g_ask_road = {};
  if (!g_track.loaded || !g_track.n_line) return &g_ask_road;
  int seg = -1; f64 lu = 0, side = 0;
  if (!sim_line_proj(x, y, z, seg, lu, side)) return &g_ask_road;
  SimRoadState *rs = road_buf();
  if (!road_ensure_init(g_track, *rs)) return &g_ask_road;
  const f64 s = g_track.line[seg].s + g_track.line[seg].seg_len * lu;
  RoadSample smp;
  road_sample(g_track, *rs, s, side, smp);
  const f64 base_mm = sim_weather.film > 0 ? sim_depth(x, -y, abs(side)) : (sim_weather.wet > 0 ? sim_weather.wet : 0.0);
  g_ask_road.found   = 1.0;
  g_ask_road.rubber  = smp.rubber;
  g_ask_road.marbles = smp.marbles;
  g_ask_road.dirt    = smp.dirt;
  g_ask_road.water   = max(0.0, base_mm - smp.water_clear);
  g_ask_road.temp    = sim_weather.road + smp.temp_delta;
  return &g_ask_road;
}
OUTSIDE(SimLine *, sim_ask_line)(f64 x, f64 y, f64 z) {
  int s = -1; sim_line(x, y, z, s, g_ask_line); return &g_ask_line;
}

OUTSIDE(f64, sim_ask_wall)(f64 x, f64 y, f64 z, f64 dx, f64 dy, f64 far) {
  return sim_wall({x, y, z}, dx, dy, far, nullptr);
}
