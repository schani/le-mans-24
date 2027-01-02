// The graphics chip's input: reads the stream of polygon parameters and turns it into corners, triangles and draw records for web/render.js.
// verify/ta.mjs is the same reader in JavaScript, written first and kept as the reference (verify/lists.mjs compares the two).
#include "../verify/sh4rt.h"
#include "scene.h"
extern "C" { void js_ta(u32 p); void js_lists(u32 bits); }
namespace {
const u32 BASE = HEAP + 0x1a80000, CORNERS = 1 << 16, INDICES = CORNERS * 3, RECORDS = 6144, VOLUME = 1 << 13, LOG = 8192; // in the 8 MB gap between 0xa4 and 0xa5 VRAM
struct Rec { u32 pcw, isp, tsp, tcw, i0, n, first, count; f32 z; u32 offs, kind, node; }; // i0, n: triangles (in shadow volumes: first, count = triangles of `volume`); z: mean depth of the triangles' corners; offs: the material's colour before lighting, if known (for sprites the offset colour); kind, node: which object drew it (scene.cpp)
struct Corner { float x, y, z, u, v; u32 base, offs, normal; };
struct Head { u32 corners, indices, volume, over, n[5]; } head; // n: records in each of the five lists
Corner *const corner = (Corner *)BASE; u32 *const idx = (u32 *)(BASE + CORNERS * 32); Rec *const rec = (Rec *)(BASE + CORNERS * 32 + INDICES * 4); float *const volume = (float *)(BASE + CORNERS * 32 + INDICES * 4 + 5 * RECORDS * 48);
struct Write { u32 at, w[8]; }; Write *const writes = (Write *)(BASE + CORNERS * 32 + INDICES * 4 + 5 * RECORDS * 48 + VOLUME * 36); struct { u32 n, full; } log; // what was written to the graphics memory since the last picture; full: more than fits here
i32 type = -1; Rec *cur; u32 inStrip; double depth; bool faceOffSet, curOff, faceUnit = true, faceOffUnit = true; float face[4] = {1, 1, 1, 1}, faceOff[4]; u32 faceA = 0xff000000u, faceFull = 0xffffffffu, faceOffA = 0, faceOffFull = 0; bool faceSet; u32 part[16], parts, partSide, normal;
inline u32 c8(double x) { return x > 0 ? x >= 1 ? 255 : (u32)(x * 255 + 0.5) : 0; }
inline u32 pack(const float *f) { return c8(f[0]) << 24 | c8(f[1]) << 16 | c8(f[2]) << 8 | c8(f[3]); }
inline bool isUnit(const float *c) { return c[1] >= 0 && c[1] < 1 && c[2] >= 0 && c[2] < 1 && c[3] >= 0 && c[3] < 1; }
inline u32 packI(const float *c, float i, u32 a, u32 full, bool unit) {
  if (!(i > 0)) return a;
  if (i >= 1) return full;
  double q = (double)i;
  if (unit) return a | (u32)((double)c[1] * q * 255.0 + 0.5) << 16 | (u32)((double)c[2] * q * 255.0 + 0.5) << 8 | (u32)((double)c[3] * q * 255.0 + 0.5);
  return a | c8((double)c[1] * q) << 16 | c8((double)c[2] * q) << 8 | c8((double)c[3] * q);
}
inline float half(u32 w) { return __builtin_bit_cast(float, w); }
inline bool mod(u32 t) { return t == 1 || t == 3; }
void mean() { if (cur && cur->n) cur->z = f32((float)(depth / cur->n)); } void close() { mean(); cur = nullptr; }
u32 size(u32 pcw) { u32 para = pcw >> 29; if (para == 7) { if (!cur) return 8; u32 h = cur->pcw; if (mod(h >> 24 & 7) || h >> 29 == 5) return 16; bool tex = h >> 3 & 1; return h >> 6 & 1 ? tex ? 16 : 8 : (h >> 4 & 3) == 1 && tex ? 16 : 8; }
  if (para != 4) return 8; u32 t = type < 0 ? pcw >> 24 & 7 : type; return !mod(t) && (pcw >> 4 & 3) == 2 && (pcw >> 6 & 1 || (pcw & 0xc) == 0xc) ? 16 : 8; }
inline void put(float x, float y, float z, float u, float v, u32 base, u32 offs) {
  u32 k = head.corners; if (k >= CORNERS) { head.over = 1; return; } corner[k] = {x, y, z, u, v, base, offs, normal}; head.corners++; cur->count++;
  if (inStrip >= 2) { u32 *o = idx + head.indices, a = k - 2, b = k - 1; if (inStrip & 1) a = k - 1, b = k - 2; o[0] = a; o[1] = b; o[2] = k; head.indices += 3; cur->n += 3; depth += (double)corner[a].z + corner[b].z + z; } inStrip++; }
void sprite(const u32 *w, const float *f) { // three corners and the fourth's position; its depth and texture position follow from the plane
  double ax = f[1], ay = f[2], az = f[3], bx = f[4], by = f[5], bz = f[6], cx = f[7], cy = f[8], cz = f[9], dx = f[10], dy = f[11], det = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax), s = ((dx - ax) * (cy - ay) - (dy - ay) * (cx - ax)) / det, t = ((bx - ax) * (dy - ay) - (by - ay) * (dx - ax)) / det; bool tex = cur->pcw >> 3 & 1; float uv[3][2] = {};
  if (tex) for (int k = 0; k < 3; k++) uv[k][0] = half(w[13 + k] & 0xffff0000), uv[k][1] = half(w[13 + k] << 16); auto mix = [&](double a, double b, double c) { return (float)(a + s * (b - a) + t * (c - a)); };
  u32 base = cur->first, offs = cur->offs; normal = 0; inStrip = 0; put(f[1], f[2], f[3], uv[0][0], uv[0][1], base, offs); put(f[4], f[5], f[6], uv[1][0], uv[1][1], base, offs); put(f[7], f[8], f[9], uv[2][0], uv[2][1], base, offs); put(f[10], f[11], mix(az, bz, cz), mix(uv[0][0], uv[1][0], uv[2][0]), mix(uv[0][1], uv[1][1], uv[2][1]), base, offs); inStrip = 0; }
void one(const u32 *w, u32 side) { // one complete parameter; side: a corner's normal or the object of a header, see scene.cpp
  const float *f = (const float *)w; u32 pcw = w[0], para = pcw >> 29;
  if (para == 7) { if (!cur) return; u32 h = cur->pcw;
    if (mod(h >> 24 & 7)) { if (head.volume >= VOLUME) { head.over = 1; return; } __builtin_memcpy(volume + head.volume++ * 9, f + 1, 36); cur->count++; return; }
    if (h >> 29 == 5) { sprite(w, f); return; }
    bool tex = h >> 3 & 1; u32 col = h >> 4 & 3, base, offs = 0; float u = 0, v = 0; if (tex) { if (h & 1) u = half(w[4] & 0xffff0000), v = half(w[4] << 16); else u = f[4], v = f[5]; }
    if (col == 0) { base = w[6]; if (tex) offs = w[7]; } else if (col == 1) { base = pack(f + (tex ? 8 : 4)); if (tex) offs = pack(f + 12); } else { base = packI(face, f[6], faceA, faceFull, faceUnit); if (h >> 2 & 1 && curOff) offs = packI(faceOff, f[7], faceOffA, faceOffFull, faceOffUnit); }
    normal = side; put(f[1], f[2], f[3], u, v, base, offs); if (pcw & 0x10000000) inStrip = 0; return; }
  if (para == 0) { close(); if (type < 0) type = pcw >> 24 & 7; u32 t = type; type = -1; if (t < 5) { static const u8 done[5] = {7, 8, 9, 10, 21}; js_lists(1u << done[t]); } return; }
  if (para != 4 && para != 5) return;
  close(); if (type < 0) type = pcw >> 24 & 7; if (type > 4) return; u32 &n = head.n[type]; if (n >= RECORDS) { head.over = 1; return; } cur = rec + type * RECORDS + n++; bool m = mod(type), tex = pcw >> 3 & 1, off = pcw >> 2 & 1, vol = pcw >> 6 & 1; u32 col = pcw >> 4 & 3;
  *cur = {(pcw & 0xf8ffffff) | (u32)type << 24, w[1], w[2], w[3], head.indices, 0, m ? head.volume : head.corners, 0, 0.0f, objectColour(side), objectKind(side), objectNode(side)}; inStrip = 0; depth = 0; curOff = false;
  if (!m && para == 4) { if (col == 2) { __builtin_memcpy(face, f + (size(pcw) == 16 && !vol ? 8 : 4), 16); faceA = c8(face[0]) << 24; faceFull = pack(face); faceUnit = isUnit(face); if (tex && off && !vol) { __builtin_memcpy(faceOff, f + 12, 16); faceOffA = c8(faceOff[0]) << 24; faceOffFull = pack(faceOff); faceOffUnit = isUnit(faceOff); faceOffSet = curOff = true; } } else if (col == 3) curOff = faceOffSet; if (col >= 2) cur->offs = faceFull; }
  if (para == 5) { cur->first = w[4]; cur->offs = w[5]; } } // colours of a sprite
}
extern "C" { u32 taMirror; // 1: also report every parameter to the host (for verify/lists.mjs)
  Head *taHead() { return &head; } u32 *vramLog() { return &log.n; } u32 taLayout(u32 k) { const u32 t[] = {(u32)corner, (u32)idx, (u32)rec, (u32)volume, (u32)writes, CORNERS, RECORDS, VOLUME, LOG}; return t[k]; }
  void taDone() { mean(); if (!head.corners && sceneSkipped()) { corner[0] = {}; head.corners = 1; } } void taReset() { head = {}; type = -1; cur = nullptr; inStrip = 0; }
  void taFeed(u32 p, u32 words) { const u32 *w = (const u32 *)p, *e = w + words; while (w < e) { u32 n = size(*w), at = (u32)w - HEAP; one(w, at < 0x1000000 ? sideNotes[at >> 5] : 0); w += n; } } }
void taPiece(const u32 *s) { // 32 bytes from a store queue; long parameters arrive in two pieces
  if (taMirror) js_ta((u32)s); if (!parts) { if (size(s[0]) == 8) { one(s, sideOf(s)); return; } __builtin_memcpy(part, s, 32); partSide = sideOf(s); parts = 1; return; } __builtin_memcpy(part + 8, s, 32); parts = 0; one(part, partSide); }
void vramWrite(u32 d, const u32 *s) { if (log.n >= LOG) { log.full = 1; return; } Write &w = writes[log.n++]; w.at = d & 0x17fffff; __builtin_memcpy(w.w, s, 32); }
// The original's copy routine also writes textures; every call from another file comes through here (linker option --wrap in build.sh).
extern "C" { void copyOriginal(i32, i32, i32) __asm__("__real__Z11fn_8c22f4c0iii"); void copyWatched(i32, i32, i32) __asm__("__wrap__Z11fn_8c22f4c0iii"); }
void copyWatched(i32 to, i32 from, i32 n) { copyOriginal(to, from, n); if ((u32)to >> 24 != 0xa4 || n <= 0) return; for (u32 a = (u32)to & ~31u, e = (u32)to + n; a < e; a += 32) vramWrite(a, (const u32 *)hp(a)); }
