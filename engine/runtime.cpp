// Engine runtime: float helpers, virtual dispatch and the memory-mapped devices the recovered code still talks to.
#include "../verify/sh4rt.h"
extern "C" { void js_log(const char *s, u32 a, u32 b, u32 c); void js_fatal(const char *s, u32 a, u32 b); u32 hwRead(u32 a, u32 sz); void hwWrite(u32 a, u32 v, u32 sz); float sinTable[65536]; }
f32 XF[16]; u32 g_sp;
f32 fma_exact(float a, float b, float c) { // correctly rounded via round-to-odd in double precision
  double p = (double)a * b; double s = p + c; double bb = s - p; double e = (p - (s - bb)) + (c - bb);
  if (e != 0) { i64 u = __builtin_bit_cast(i64, s); if (!(u & 1)) { u += ((e > 0) == (s > 0)) ? 1 : -1; s = __builtin_bit_cast(double, u); } }
  return f32(f32::z((float)s)); }
// store queues
#include "scene.h"
void taPiece(const u32 *s); void vramWrite(u32 d, const u32 *s); // ta.cpp
extern "C" u32 lastCall; static u32 qacr[2]; extern "C" void hwOut(u32 a, u32 v, u32 sz) { if (a == 0xff000038) qacr[0] = v; else if (a == 0xff00003c) qacr[1] = v; else hwWrite(a, v, sz); }
void sqFlush(u32 a) { u32 q = a >> 5 & 1, d = (qacr[q] & 0x1c) << 24 | (a & 0x03ffffe0); u32 *s = (u32 *)(HEAP + 0x1000000 + (a & 0x20)); u32 t = d >> 24;
  if (t >= 0x0c && t <= 0x0f) { d = 0x8c000000 | (d & 0xffffff); sideNotes[(d & 0xffffff) >> 5] = sideOf(s); } else if (t == 4 || t == 5) { d |= 0xa0000000; vramWrite(d, s); } else if (t >= 0x10 && t < 0x11) { taPiece(s); return; } else { js_fatal("store queue flush", d, a); return; }
  u32 *o = (u32 *)hp(d); for (u32 i = 0; i < 8; i++) o[i] = s[i]; }
u32 fuel = 400000000; void fuelOut() { js_fatal("out of fuel: endless loop?", lastCall, g_sp); }
// dispatch by the original code address (virtual methods and callbacks are stored as such in the game's data)
typedef void (*Wrap)(Regs &); struct Native { u32 addr; Wrap w; u8 ret; const char *name; }; extern const Native natives[]; extern const u32 nativeCount;
static u16 nidx[0x240000 / 2]; extern "C" { u32 lastCall; Regs entry; }
extern "C" void initNatives() { for (u32 i = 0; i < nativeCount; i++) nidx[(natives[i].addr & 0xffffff) >> 1] = i + 1; }
extern "C" void js_step(u32 game), js_draw(u32 game); // the next simulation step is about to begin; the picture after it is about to be drawn
void callAddr(u32 a, Regs &g) { lastCall = a; if (__builtin_expect(a - 0x8c01ad60 <= 0xad4, 0)) { if (a == 0x8c01ad60) js_step(g.r[4]); else if (a == 0x8c01b834) { sceneBegin(); js_draw(g.r[4]); } } u32 o = a & 0xffffff, k = (a >> 24 & 0x1f) == 0x0c && o < 0x240000 ? nidx[o >> 1] : 0; if (!k) { js_fatal("call to unknown function", a, g_sp); return; } natives[k - 1].w(g); }
extern "C" void callFn(u32 a) { g_sp = entry.r[15]; callAddr(a, entry); }
extern "C" void callIrq(u32 a, u32 arg) { Regs g; __builtin_memset(&g, 0, sizeof g); g.r[4] = arg; Frame f(256); g.r[15] = g_sp; callAddr(a, g); } // interrupt handler, on top of the current stack
extern "C" void runMain(u32 sp) { g_sp = sp; Regs g; __builtin_memset(&g, 0, sizeof g); g.r[15] = sp; callAddr(0x8c018854, g); }
extern "C" f32 *xfPtr() { return XF; } extern "C" u32 *fuelPtr() { return &fuel; } extern "C" u32 *spPtr() { return &g_sp; }
extern "C" void badAccess(u32 a) { js_fatal("access outside memory", a, lastCall); }
extern "C" void undefinedUse() {}
extern "C" void *memcpy(void *d, const void *s, unsigned long n) { u8 *a = (u8 *)d; const u8 *b = (const u8 *)s; while (n--) *a++ = *b++; return d; }
extern "C" void *memset(void *d, int v, unsigned long n) { u8 *a = (u8 *)d; while (n--) *a++ = v; return d; }
// ---- pictures between two simulation steps (web/between.js): on a copy of the console's memory, taken when js_step was called, one step of a shorter length is run and drawn; the copy is then thrown away.
// The length of a step, 1/30 s, is stored in many places: the game's own, one per camera, car and effect. All are changed; the list is made anew when one of them no longer holds it.
// (The list lies outside of what is copied.)
static u32 &placed = *(u32 *)(HEAP + 0x1060000), *const places = (u32 *)(HEAP + 0x1060004); extern "C" u32 stepScan() { placed = 0; for (u32 *p = (u32 *)(HEAP + 0x10000), *e = (u32 *)(HEAP + 0x1000000); p < e; p += 4) { typedef u32 V __attribute__((vector_size(16))); V v; __builtin_memcpy(&v, p, 16); v = (V)(v == 0x3d088889); if (!(v[0] | v[1] | v[2] | v[3])) continue; for (u32 k = 0; k < 4; k++) if (p[k] == 0x3d088889 && placed < 1024) places[placed++] = (u32)(p + k); } return placed; }
void fn_8c0851f8(i32 a0, f32 f4); void fn_8c09100c(i32 a0);
// (Taken before the picture, the copy still says which buttons have just been pressed or let go. The last step has seen to that; without forgetting it they would act once more in the copy, and the view would jump there and back.)
extern "C" void stepPart(u32 game, float part, i32 early) { if (early) { for (u32 k = 0; k < 4; k++) if (u32 d = I(I(0x8c264da8) + k * 4, 0x10)) if (u32 s = I(d, 0x8)) I(s, 0x14) = I(s, 0x18) = 0; fn_8c0851f8(I(game, 0x9c), F(I(0x8c23dab0), 0xa4)); fn_8c09100c(I(game, 0x44)); }
  if (!placed) stepScan(); else for (u32 k = 0; k < placed; k++) if (*(u32 *)places[k] != 0x3d088889) { stepScan(); break; } f32 dt = f32(part / 30.0f); for (u32 k = 0; k < placed; k++) *(f32 *)places[k] = dt;
  Regs g; __builtin_memset(&g, 0, sizeof g); g.r[4] = game; g.fr[4] = dt.v; Frame f(256); g.r[15] = g_sp; callAddr(0x8c01ad60, g); }
