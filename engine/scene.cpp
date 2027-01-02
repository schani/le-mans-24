// Notes about the picture that is being drawn: cameras, which object of the game's scene a group of polygons belongs to, and the surface normals of the cars. For web/scene.js; the game itself knows nothing about it.
// The game keeps a list of the visible nodes of its scene (class vlDisplayListPerNode) and lets them draw themselves one after another. All notes live outside of the console's memory.
#define NO_FUEL
#include "../build/gen/all.h"
#include "scene.h"
u32 *const sideNotes = (u32 *)(HEAP + 0x1f40000); // 2 MB, in the 8 MB gap between 0xa4 and 0xa5 VRAM
namespace {
const u32 OBJECTS = 4096, SCENES = 6, GROUPS = 8, CARS = 32, DEVICE = 0x8c23ddc0, GROUP = 0x8c1f1be8, PAINT = 0x8c1efe84, OTHER = 0x8c1e95fc, LAMPS = 0x8c1f1048; // the render device; method tables of lmStaticSceneNodeGroup (the track), lmCarMeshSurfaceReflection3 and lmCarMeshForceOpaque (car bodies), lmTrackCaronaSet (lights beside the track)
struct Object { u32 node, table, colour; } object[OBJECTS]; u32 last; // the numbers go round: parameters for the later lists are sent some time after they were made
struct { u32 scenes, groups, cars, lamps; struct { float view[16], proj[16]; } scene[SCENES]; u32 group[GROUPS]; struct { u32 node, scene, table, pad; float m[12]; } car[CARS]; } extra; // of one picture. Matrices are for row vectors, as in the game
u32 now, geo; const u32 *normals, *normalsStart, *normalsEnd; u32 scratch, source, listed; float rot[9]; // now: 12 bits number, 1, 3 bits scene; geo: 1 lit model, 2 track model, 3 paint, 4 its second layer
inline u32 matrix(u32 which) { return I(I(I(DEVICE), 0x8), which); }
void turn() { u32 m = matrix(0x190); for (u32 r = 0; r < 3; r++) for (u32 c = 0; c < 3; c++) rot[r * 3 + c] = F(m, r * 16 + c * 4).v; }
u32 pack(const float *n) { float x = n[0] * rot[0] + n[1] * rot[3] + n[2] * rot[6], y = n[0] * rot[1] + n[1] * rot[4] + n[2] * rot[7], z = n[0] * rot[2] + n[1] * rot[5] + n[2] * rot[8], l = x * x + y * y + z * z; if (!(l > 1e-12f)) return 0; l = 511.0f / __builtin_sqrtf(l); return ((i32)(x * l) & 1023) | ((i32)(y * l) & 1023) << 10 | ((i32)(z * l) & 1023) << 20 | 1u << 30; }
struct Normals { Normals(u32 p, u32 kind) { normals = normalsStart = (const u32 *)hp(p); listed = kind; turn(); } Normals(u32 p, u32 kind, u32 strips) : Normals(p, kind) { u32 c = 0; for (u32 q = strips; U8(q); q++) c += U8(q) + 2; normalsEnd = normals + c * (kind == 3 ? 8 : 1); } ~Normals() { normals = nullptr; } };
// Models cut by the picture's plane. A corner is recognised by its place in the picture; one made by the cut lies on a side of a triangle, and so does its normal. listed: 3 corners one after another, 4 list of moved corners, 5 list of corners
struct Place { float w, x, y, z; }; const float *cornerOf(const u32 *q) { return listed == 3 ? (const float *)q : (const float *)hp(*q); } const float *normalOf(const u32 *q) { return (listed == 3 ? (const float *)q : (const float *)hp(listed == 5 ? *q : source + (*q - scratch) / 28 * 32)) + 3; }
Place placeOf(const u32 *q) { const float *p = cornerOf(q); f32 x = p[0], y = p[1], z = p[2]; return {ftrv0(x, y, z, 1.0f).v, ftrv3(x, y, z, 1.0f).v, ftrv2(x, y, z, 1.0f).v, ftrv1(x, y, z, 1.0f).v}; }
u32 cut(const float *t) { const i32 step = listed == 3 ? 8 : 1; const u32 *from = normals - normalsStart > 3 * step ? normals - 3 * step : normalsStart; auto off = [](float a, float b) { return __builtin_fabsf(a - b); };
  if (t[2] != 1.0f) for (const u32 *q = from; q < normalsEnd; q += step) { Place p = placeOf(q); float k = p.z / p.w; if (off(k, t[2]) <= 1e-6f * off(k, 0) && off(p.x * k, t[0]) + off(p.y * k, t[1]) < 0.01f) { normals = q; return pack(normalOf(q)); } }
  float best = 0.5f, m[3]; bool found = false; const u32 *to = normals; for (const u32 *q = from; q < normalsEnd && (!found || q < normals + 8 * step); q += step) for (i32 d = 1; d < 3; d++) { const u32 *o = q + d * step; if (o >= normalsEnd) break; Place a = placeOf(q), b = placeOf(o); if ((a.w > 1) == (b.w > 1)) continue; float k = (1 - a.w) / (b.w - a.w), e = off(a.x + (b.x - a.x) * k, t[0]) + off(a.y + (b.y - a.y) * k, t[1]); if (!(e < best)) continue; best = e; found = true; if (q > normals) to = q; const float *n = normalOf(q), *r = normalOf(o); for (u32 i = 0; i < 3; i++) m[i] = n[i] + (r[i] - n[i]) * k; }
  normals = to; return pack(found ? m : normalOf(normals)); }
struct Geo { Geo(u32 g) { geo = g; } ~Geo() { geo = 0; } };
}
extern "C" u32 sceneExtra() { return (u32)&extra; }
void sceneBegin() { extra.scenes = extra.groups = extra.cars = extra.lamps = 0; now = 0; }
u32 sideOf(const u32 *s) { if (s[0] >> 29 != 7) return now | geo << 16; if (!normals) return 0; if (listed > 2) return cut((const float *)s + 1);
  if (!listed) { const float *n = (const float *)(normals + 3); normals += 8; return pack(n); } u32 p = *normals++; if (listed == 2) p = source + (p - scratch) / 28 * 32; return pack((const float *)hp(p + 12)); }
u32 objectKind(u32 side) { return side & 0xffff ? object[side & 0xfff].table & 0x1fffff | (side >> 13 & 7) << 21 | side >> 16 << 24 : 0; } u32 objectColour(u32 side) { return side & 0xffff ? object[side & 0xfff].colour : 0; } u32 objectNode(u32 side) { return side & 0xffff ? object[side & 0xfff].node : 0; }
// The original's functions, watched (linker option --wrap in build.sh)
#define WATCH(ret, addr, sig, ...) ret o_##addr(__VA_ARGS__) __asm__("__real__Z11fn_" #addr #sig); ret n_##addr(__VA_ARGS__) __asm__("__wrap__Z11fn_" #addr #sig); ret n_##addr(__VA_ARGS__)
static u32 skipNew = 0; extern "C" void setSkipNew(u32 m) { skipNew = m; }
bool sceneSkipped() { return skipNew && extra.groups > 0; }
static inline bool skipNode(u32 vt, u32 sc) {
  if (!skipNew || sc) return false;
  u32 t = vt & 0x1fffff;
  if (t == 0x1f1be8 || t == 0x1ef56c || t == 0x1e936c || t == 0x1e925c || t == 0x1e92b8 || t == 0x1e92e4 || t == 0x1ebc84 || t == 0x1e9710 || t == 0x1e96e4) return true;
  return skipNew == 2 && t == 0x1e9310;
}
WATCH(void, 8c05649c, i, i32 a0) { // vlDisplayListPerNode::v3, draws the list; the same as the original's loop but for the notes
  FRAME(0x58); i32 l = I(a0, 0x4), dev = I(DEVICE), p = I(l, 0x8), end = p + I(l, 0x4) * 56; if (!((u32)end > (u32)p)) return;
  u32 sc = extra.scenes; if (sc < SCENES) { extra.scenes++; __builtin_memcpy(extra.scene[sc].view, (void *)hp(matrix(0x18c)), 64); __builtin_memcpy(extra.scene[sc].proj, (void *)hp(0x8c27aa68), 64); }
  for (;;) { i32 n = I(p); u32 vt = (u32)I(n);
    if (vt == GROUP && extra.groups < GROUPS) extra.group[extra.groups++] = n; if (vt == LAMPS) extra.lamps = n;
    if (skipNode(vt, sc)) { if ((u32)end <= (u32)(p + 56)) break; p += 56; continue; }
    i32 k = fn_8c0b3990(sp + 0x0, p + 4); vcall<void>(I(I(dev), 0xa0), dev, 3, k); vcall<void>(I(I(dev), 0x8c), 0, 0, I(p, 0x34)); i32 b = I(n, 0x20);
    now = (++last & 0xfff) | 0x1000 | sc << 13; object[last & 0xfff] = {(u32)n, vt, 0};
    if ((vt == PAINT || vt == OTHER) && extra.cars < CARS) { auto &c = extra.car[extra.cars++]; c.node = n; c.scene = sc; c.table = vt; u32 m = matrix(0x190); for (u32 i = 0; i < 12; i++) c.m[i] = F(m, i / 3 * 16 + i % 3 * 4).v; }
    if (b) vcall<void>(I(I(b), 0xc), b, 0, 0, 0, f32(0.0f)); vcall<void>(I(I(n), 0x14), n, 0, 0, 0, f32(0.0f)); if (b) vcall<void>(I(I(b), 0x10), b, 0, 0, 0, f32(0.0f)); if ((u32)end <= (u32)(p + 56)) break; p += 56; }
  now = 0; }
WATCH(i32, 8c0e4cc0, ii, i32 a0, i32 a1) { Geo g(1); return o_8c0e4cc0(a0, a1); } // vlKamuiGeometrySet_PNT::v3
WATCH(i32, 8c0e4a7c, ii, i32 a0, i32 a1) { Geo g(2); return o_8c0e4a7c(a0, a1); } // vlKamuiGeometrySet_PIT::v3
WATCH(i32, 8c0e1f6c, ii, i32 a0, i32 a1) { Geo g(3); source = I(a0, 0x44); scratch = I(0x8c2b2788); return o_8c0e1f6c(a0, a1); } // vlxKamuiReflectiveGeometrySet::v3: paint with a reflection, then a second layer
WATCH(i32, 8c061d40, i, i32 a0) { Normals n(I(a0, 0x4), 0); return o_8c061d40(a0); } // the loops over the corners
WATCH(i32, 8c165b80, i, i32 a0) { Normals n(I(a0, 0x4), 2); return o_8c165b80(a0); }
WATCH(i32, 8c061ee0, i, i32 a0) { u32 g = geo; geo = 4; i32 r; { Normals n(I(a0, 0x4), 1); r = o_8c061ee0(a0); } geo = g; return r; }
WATCH(i32, 8c0b0260, iii, i32 a0, i32 a1, i32 a2) { if (geo != 1) return o_8c0b0260(a0, a1, a2); Normals n(I(a0, 0x4), 3, I(a0)); return o_8c0b0260(a0, a1, a2); } // the same three for models cut by the picture's plane
WATCH(i32, 8c164b40, iii, i32 a0, i32 a1, i32 a2) { Normals n(I(a0, 0x4), 4, I(a0)); return o_8c164b40(a0, a1, a2); }
WATCH(i32, 8c0cde20, iii, i32 a0, i32 a1, i32 a2) { u32 g = geo; geo = 4; i32 r; { Normals n(I(a0, 0x4), 5, I(a0)); r = o_8c0cde20(a0, a1, a2); } geo = g; return r; }
WATCH(void, 8c165c88, i, i32 a0) { if (now) { Object o = object[now & 0xfff]; o.colour = 0; for (u32 k = 0; k < 4; k++) { float v = F(a0, 0x28 + k * 4).v; o.colour = o.colour << 8 | (v > 0 ? v < 1 ? (u32)(v * 255 + 0.5f) : 255 : 0); } o.colour |= 1; object[++last & 0xfff] = o; now = (last & 0xfff) | (now & 0xf000); } o_8c165c88(a0); } // one material of a painted body: its colour before lighting
// Wider pictures than the original's 4:3, only for engines whose memory is thrown away after the picture (web/between.js): the volume in which things are visible, and the projection. The picture is still 640 wide; web/scene.js spreads it out
static float wide = 1; extern "C" void setWide(float w) { wide = w; }
WATCH(void, 8c061088, iii, i32 a0, i32 a1, i32 a2) { o_8c061088(a0, a1, a2); if (wide == 1) return; float c = F(a0, 0x8).v, s = F(a0, 0xc).v * wide, l = 1 / __builtin_sqrtf(c * c + s * s); F(a0, 0x8) = f32(c * l); F(a0, 0xc) = f32(s * l); }
WATCH(void, 8c0e3aa0, iii, i32 a0, i32 a1, i32 a2) { if (wide == 1 || a1 != 2 || F(a2, 0x2c).v == 0) { o_8c0e3aa0(a0, a1, a2); return; } FRAME(0x40); for (u32 i = 0; i < 16; i++) F(sp, i * 4) = i % 4 ? F(a2, i * 4) : f32(F(a2, i * 4).v / wide); o_8c0e3aa0(a0, a1, sp); }
