// SH-4 interpreter running the ORIGINAL code on the engine heap (a 16 MB RAM image). Reference side of the differential tests.
#include "sh4rt.h"
extern "C" { void js_log(const char *s, u32 a, u32 b, u32 c); }
f32 XF[16]; u32 g_sp; extern "C" { float sinTable[65536]; }
f32 fma_exact(float a, float b, float c) { // correctly rounded via round-to-odd in double precision
  double p = (double)a * b; double s = p + c; double bb = s - p; double e = (p - (s - bb)) + (c - bb);
  if (e != 0) { i64 u = __builtin_bit_cast(i64, s); if (!(u & 1)) { u += ((e > 0) == (s > 0)) ? 1 : -1; s = __builtin_bit_cast(double, u); } }
  return f32(f32::z((float)s)); }
// ---- memory with write journal. A check runs the original with journaling, rolls back, runs the native version and compares; checks nest.
struct J { u32 a; u32 old; }; static J *const jr = (J *)0x8800000; static u32 *const lastIdx = (u32 *)0x7400000; static u32 *const shadow = (u32 *)0x6000000; const u32 JN = 7 << 20, SPAN = 0x1300000; // main RAM, store queues, sound RAM (as laid out behind HEAP)
static inline void cp(void *d, const void *s) { __builtin_memcpy(d, s, SPAN); } static u32 jn, jbase = 1, mark; static bool journaling;
static inline bool isRam(u32 a) { u32 t = a >> 24; return t == 0x8c || t == 0x0c || t == 0xac || (t >= 0xe0 && t < 0xe4) || t == 0xa4 || t == 0xa5 || a - 0xa0800000 < 0x200000; } // RAM or store queue
extern "C" u32 hwRead(u32 a, u32 sz); extern "C" void hwWrite(u32 a, u32 v, u32 sz);
static inline u32 rd32(u32 a) { return isRam(a) ? *(u32 *)hp(a) : hwRead(a, 4); } static inline u32 rd16(u32 a) { return isRam(a) ? *(u16 *)hp(a) : hwRead(a, 2); } static inline u32 rd8(u32 a) { return isRam(a) ? *(u8 *)hp(a) : hwRead(a, 1); }
static void overflow();
static inline void jwi(u32 a) { if (lastIdx[a] >= jbase + mark) return; if (jn >= JN) { overflow(); return; } lastIdx[a] = jbase + jn; jr[jn++] = {a, ((u32 *)HEAP)[a]}; } static inline void jw(u32 a) { jwi((hp(a) - HEAP) >> 2); }
static inline bool inRam(u32 a) { u32 t = a >> 24; return t == 0x8c || t == 0x0c || t == 0xac; } static inline bool inJ(u32 a) { return inRam(a) || a - 0xa0800000 < 0x200000; }
extern "C" void hwOut(u32 a, u32 v, u32 sz);
template <class T> static inline void wr(u32 a, u32 v) { if (!isRam(a)) { hwOut(a, v, sizeof(T)); return; } if (journaling && inJ(a)) jw(a); *(T *)hp(a) = v; }
static inline void wr32(u32 a, u32 v) { wr<u32>(a, v); } static inline void wr16(u32 a, u32 v) { wr<u16>(a, v); } static inline void wr8(u32 a, u32 v) { wr<u8>(a, v); }
// platform code writes RAM directly: it is compiled with a journaling accessor (LIVE in platform.cpp), the host announces its writes with touch()
void platWrite(u32 a, u32 v) { wr32(a, v); } extern "C" void touch(u32 p, u32 n) { if (journaling) for (u32 a = p & ~3u; a < p + n; a += 4) jwi((a - HEAP) >> 2); }
// ---- everything that comes from or goes to the machine outside RAM is an event: recorded during a check of the original, replayed for the native version
#define IMP(name) extern "C" __attribute__((import_module("env"), import_name(#name)))
IMP(hwRead) u32 host_hwRead(u32, u32); IMP(hwWrite) void host_hwWrite(u32, u32, u32); IMP(js_ta) void host_ta(u32); IMP(js_gd) i32 host_gd(i32, i32, i32, i32); IMP(js_timer) i32 host_timer(); IMP(js_chain) void host_chain(i32, i32, i32, i32); IMP(js_irq) void host_irq(i32); IMP(js_wait) void host_wait(); IMP(js_pump) void host_pump(); IMP(js_exit) void host_exit(i32); IMP(js_fatal) void js_fatal(const char *, u32, u32); IMP(tryNative) u32 host_try(u32);
enum { E_READ = 1, E_WRITE, E_TA, E_GD, E_TIMER, E_CHAIN, E_IRQ, E_WAIT }; static u32 *const ev = (u32 *)0xC000000; const u32 EN = 8 << 20; static u32 en, ep, eEnd, evBad; static bool replay;
static void evPut(u32 k, const u32 *a, u32 na, u32 res, u32 m0) { // [size, kind, result, args.., (address, value)..]
  if (!journaling) return; u32 w = jn - m0; if (en + 3 + na + 2 * w + 1 > EN) { overflow(); return; } u32 *p = ev + en; p[0] = 3 + na + 2 * w; p[1] = k | na << 8; p[2] = res; for (u32 i = 0; i < na; i++) p[3 + i] = a[i]; p += 3 + na; u32 lo = (g_sp & 0xffffff) - 0x2000 >> 2, sp = (g_sp & 0xffffff) >> 2; bool irq = k == E_WAIT || k == E_CHAIN || k == E_GD; // (not what interrupt handlers leave below the stack pointer: a native caller may be deeper, because its tail calls keep their frame)
  for (u32 i = 0; i < w; i++) { u32 a = jr[m0 + i].a; if (irq && a >= lo && a < sp) continue; *p++ = a; *p++ = ((u32 *)HEAP)[a]; } ev[en] = p - (ev + en); en = p - ev; }
static u32 evGet(u32 k, const u32 *a, u32 na) { u32 *p = ev + ep; while (ep < eEnd && (p[1] & 255) == E_READ && !(k == E_READ && p[3] == a[0])) { for (u32 *q = p + 5, *e = p + p[0]; q < e; q += 2) ((u32 *)HEAP)[q[0]] = q[1]; p = ev + (ep += p[0]); } /* a read whose value the original ignores */ bool ok = ep < eEnd && p[1] == (k | na << 8); for (u32 i = 0; ok && i < na; i++) ok = p[3 + i] == a[i];
  if (!ok) { if (!evBad++) { u32 h = ep < eEnd ? p[1] & 255 : 0; js_log("  event (kind, native args)", k, na ? a[0] : 0, na > 1 ? a[1] : 0); js_log("  event (kind, original args)", h, h ? p[3] : 0, h ? p[4] : 0); for (u32 i = 0; i < na && i + 2 < p[0]; i++) if (a[i] != p[i + 3]) js_log("  event word (index, native, original)", i, a[i], p[i + 3]); } js_fatal("different event", k, na ? a[0] : 0); }
  for (u32 *q = p + 3 + na, *e = p + p[0]; q < e; q += 2) ((u32 *)HEAP)[q[0]] = q[1]; ep += p[0]; return p[2]; }
struct Mark { u32 old, m; Mark() : old(mark), m(jn) { mark = jn; } ~Mark() { mark = old; } };
extern "C" u32 hwRead(u32 a, u32 n) { u32 g[] = {a, n}; if (replay) return evGet(E_READ, g, 2); Mark m; u32 r = host_hwRead(a, n); evPut(E_READ, g, 2, r, m.m); return r; }
extern "C" void hwWrite(u32 a, u32 v, u32 n) { if (n < 4) v &= (1u << n * 8) - 1; u32 g[] = {a, v, n}; if (replay) { evGet(E_WRITE, g, 3); return; } Mark m; host_hwWrite(a, v, n); evPut(E_WRITE, g, 3, 0, m.m); } // (either may let the sound system run, which writes its memory)
extern "C" void js_ta(u32 p) { if (replay) { evGet(E_TA, (u32 *)p, 8); return; } evPut(E_TA, (u32 *)p, 8, 0, jn); host_ta(p); }
extern "C" i32 js_timer() { if (replay) return evGet(E_TIMER, 0, 0); u32 r = host_timer(); evPut(E_TIMER, 0, 0, r, jn); return r; }
static u32 inHost; // interrupt handlers called by the host are played back, not run, in a check
extern "C" i32 js_gd(i32 op, i32 a, i32 b, i32 c) { u32 g[] = {(u32)op, (u32)a, (u32)b, (u32)c}; if (op == 8 || op == 1 || op == 6) g[1] = 0; if (replay) return evGet(E_GD, g, 4); u32 e = en; Mark m; inHost++; u32 r = host_gd(op, a, b, c); inHost--; if (journaling) { en = e; evPut(E_GD, g, 4, r, m.m); } return r; }
extern "C" void js_irq(i32 h) { u32 g[] = {(u32)h}; if (replay) { evGet(E_IRQ, g, 1); return; } evPut(E_IRQ, g, 1, 0, jn); host_irq(h); }
extern "C" void js_wait() { if (replay) { evGet(E_WAIT, 0, 0); return; } u32 e = en; Mark m; inHost++; host_wait(); inHost--; if (journaling) { en = e; evPut(E_WAIT, 0, 0, 0, m.m); } }
extern "C" void js_pump() { if (replay) { evGet(E_WAIT, 0, 0); return; } u32 e = en; Mark m; inHost++; host_pump(); inHost--; if (journaling) { en = e; evPut(E_WAIT, 0, 0, 0, m.m); } }
extern "C" void js_chain(i32 op, i32 a, i32 b, i32 c) { u32 g[] = {(u32)op, (u32)a, (u32)b, (u32)c}; if (replay) { evGet(E_CHAIN, g, 4); return; } u32 e = en; Mark m; inHost++; host_chain(op, a, b, c); inHost--; if (journaling) { en = e; evPut(E_CHAIN, g, 4, 0, m.m); } } // op 2 runs handlers
extern "C" void js_exit(i32 c) { host_exit(c); }
// ---- CPU
struct Cpu { u32 r[16]; f32 fr[16]; u32 T, macl, mach, pr, fpul, gbr, sz, frb, M, Q, dp; }; 
u64 insCount, insLimit = ~0ull; bool interpFault; u32 lastPc, lastSp;
bool hookCall(u32 target, Cpu &c); // returns true if the call was handled natively
static u32 qacr[2]; extern "C" void hwOut(u32 a, u32 v, u32 sz) { if (a == 0xff000038) qacr[0] = v; else if (a == 0xff00003c) qacr[1] = v; else hwWrite(a, v, sz); }
extern "C" u32 hwIn(u32 a, u32 sz) { return hwRead(a, sz); }
void sqFlush(u32 a) { u32 q = a >> 5 & 1, d = (qacr[q] & 0x1c) << 24 | (a & 0x03ffffe0); u32 *s = (u32 *)(HEAP + 0x1000000 + (a & 0x20)); if (d >> 24 >= 0x0c && d >> 24 <= 0x0f) d = 0x8c000000 | (d & 0xffffff); else if (d >> 24 == 4 || d >> 24 == 5) d |= 0xa0000000; else if (d >> 24 == 0x10) { js_ta((u32)s); return; } else { js_fatal("store queue flush", d, a); return; } for (u32 i = 0; i < 8; i++) wr<u32>(d + i * 4, s[i]); }
// call tracing for one function (verify/trace.mjs): the sequence of calls made by the original and by the native version, and a memory comparison at one of them
extern "C" { u32 traceAddr, traceN = ~0u, traceOn, tcO, tcN, traceSp, traceW; } static u32 *const tO = (u32 *)0xE000000, *const tN = (u32 *)0xE800000, *const tSnap = (u32 *)0xF000000; const u32 TMAX = 1 << 21;
static Regs *natRegs; extern "C" void trc(u32 a) { if (traceOn != 2) return; if (tcN < TMAX) tN[tcN] = a; if (tcN++ == traceN && tcN) { u32 n = 0, *h = (u32 *)HEAP, lo = (g_sp & 0xffffff) - 0x6000, hi = g_sp & 0xffffff, top = natRegs->r[15] & 0xffffff; for (u32 i = 0; i < 4 << 20; i++) if (h[i] != tSnap[i] && (i * 4 < lo || i * 4 >= hi) && (!traceW || i == (traceW & 0xffffff) >> 2)) { bool st = i * 4 >= lo && i * 4 < top; n++; static u32 nst, nre; if (st ? nst++ < 20 : nre++ < 20) js_log(st ? "  on stack: (addr, native, original)" : "  at call: (addr, native, original)", 0x8c000000 + i * 4, h[i], tSnap[i]); } js_log("  at call: differences, native sp, original sp", n, g_sp, traceSp); } }
#define RETPC 0x00000002u
#define CODE16(a) (*(u16 *)hp(a))
static void trO(u32 t, u32 sp); static u32 c_sr = 0x40000000; static void step1(Cpu &c, u32 op, u32 pc);
static bool scram; extern "C" { u32 modRegs[16384], scramRun, scramSeed; } static struct { u32 pr, f; } sst[1024]; static u32 ssn; static u32 calleeOf(u32 a); // registers each function may change (bit mask), calls in progress in a scrambled run
static void scramble(u32 sp) { u32 &k = scramSeed; u32 *h = (u32 *)HEAP; for (u32 a = (sp & 0xffffff) - 0x1000; a < (sp & 0xffffff); a += 4) h[a >> 2] = 0x3f000000 + (k += 4099) % 0xc00000; } // rerun: everything below the stack pointer is dead at a call
static void junk(Cpu &c, u32 r0, u32 r1, u32 f0, u32 f1) { static u32 k; for (u32 i = r0; i < r1; i++) c.r[i] = 0x3e000000 + (k += 4099) % 0xc00000; for (u32 i = f0; i < f1; i++) c.fr[i] = f32(__builtin_bit_cast(float, 0x3e000000 + (k += 4099) % 0xc00000)); } // registers that carry nothing across a call or return (the hand-written run-time helpers below 8c018200 have their own conventions)
static void enter(Cpu &c, u32 t, u32 pr) { if (t != 0x8c0a5450) scramble(c.r[15]); /* (that one reads below its stack pointer, a bug of the game) */ if (t >= 0x8c018200) junk(c, 0, 4, 0, 4); if (ssn < 1024) { u32 k = calleeOf(t); sst[ssn].pr = pr; sst[ssn++].f = k ? modRegs[k - 1] : 0; } }
static void run(Cpu &c, u32 pc) {
  while (pc != RETPC) {
    if (pc >> 24 != 0x8c || (pc & 1) || interpFault) { if (!interpFault) js_log("interp: bad pc", pc, lastPc, c.pr); interpFault = true; return; }
    if (++insCount > insLimit) { js_log("interp: instruction limit", pc, c.pr, 0); interpFault = true; return; }
    lastPc = pc; if (scram) lastSp = c.r[15]; u32 op = CODE16(pc); u32 n = op >> 8 & 15, d8 = (i32)(s8)op * 2; u32 t;
    switch (op >> 12) {
    case 0: if ((op & 0xff) == 0x0b) { t = c.pr; step1(c, CODE16(pc + 2), pc + 2); if (scram) { while (ssn && sst[ssn - 1].pr != t) ssn--; if (ssn) { u32 m = sst[--ssn].f; if (m) for (u32 i = 1; i < 12; i++) { if (i < 8 && m >> i & 1) junk(c, i, i + 1, 0, 0); if (m >> (16 + i) & 1) junk(c, 0, 0, i, i + 1); } } } pc = t; continue; } // rts
      if ((op & 0xff) == 0x23) { t = pc + 4 + c.r[n]; step1(c, CODE16(pc + 2), pc + 2); pc = t; continue; } // braf
      if ((op & 0xff) == 0x03) { t = pc + 4 + c.r[n]; step1(c, CODE16(pc + 2), pc + 2); c.pr = pc + 4; pc = t; continue; } break;
    case 4: if ((op & 0xff) == 0x0b) { t = c.r[n]; step1(c, CODE16(pc + 2), pc + 2); t = (t & 0x1fffffff) | 0x80000000; if (scram) enter(c, t, pc + 4); if (traceOn == 1) trO(t, c.r[15]); if (hookCall(t, c)) { pc += 4; continue; } c.pr = pc + 4; pc = t; continue; }
      if ((op & 0xff) == 0x2b) { t = c.r[n]; step1(c, CODE16(pc + 2), pc + 2); t = (t & 0x1fffffff) | 0x80000000; if (traceOn == 1) trO(t, c.r[15]); if (hookCall(t, c)) { pc = c.pr; continue; } pc = t; continue; } break;
    case 8: { u32 k = n; if (k == 9) { pc = c.T ? pc + 4 + d8 : pc + 2; continue; } if (k == 11) { pc = !c.T ? pc + 4 + d8 : pc + 2; continue; }
      if (k == 13 || k == 15) { bool tk = (k == 13) == (c.T != 0); step1(c, CODE16(pc + 2), pc + 2); pc = tk ? pc + 4 + d8 : pc + 4; continue; } break; }
    case 10: t = pc + 4 + (((i32)(op << 20)) >> 19); step1(c, CODE16(pc + 2), pc + 2); pc = t; continue;
    case 11: t = pc + 4 + (((i32)(op << 20)) >> 19); step1(c, CODE16(pc + 2), pc + 2); if (scram) enter(c, t, pc + 4); if (traceOn == 1) trO(t, c.r[15]); if (hookCall(t, c)) { pc += 4; continue; } c.pr = pc + 4; pc = t; continue;
    }
    step1(c, op, pc); pc += 2;
  }
}
static inline f32 &frr(Cpu &c, u32 i) { return c.frb ? XF[i] : c.fr[i]; } static inline f32 &xfr(Cpu &c, u32 i) { return c.frb ? c.fr[i] : XF[i]; }
static inline u32 fb(f32 x) { return __builtin_bit_cast(u32, x.v); } static inline f32 bf(u32 x) { return f32(__builtin_bit_cast(float, x)); }
static void step1(Cpu &c, u32 op, u32 pc) {
  u32 *r = c.r; u32 n = op >> 8 & 15, m = op >> 4 & 15, d = op & 15, i = op & 255; u32 a;
  auto bad = [&]() { js_log("interp: unsupported op", op, pc, 0); interpFault = true; };
  switch (op >> 12) {
  case 0: if (op == 0) return; switch (op & 15) {
    case 4: wr8(r[n] + r[0], r[m]); return; case 5: wr16(r[n] + r[0], r[m]); return; case 6: wr32(r[n] + r[0], r[m]); return; case 7: c.macl = r[n] * r[m]; return;
    case 12: r[n] = (i32)(s8)rd8(r[m] + r[0]); return; case 13: r[n] = (i32)(s16)rd16(r[m] + r[0]); return; case 14: r[n] = rd32(r[m] + r[0]); return;
    case 15: { i64 x = (i64)(i32)rd32(r[n]); r[n] += 4; i64 y = (i64)(i32)rd32(r[m]); r[m] += 4; i64 mac = ((i64)c.mach << 32 | c.macl) + x * y; c.macl = mac; c.mach = mac >> 32; return; }
    case 2: if (m == 1) { r[n] = c.gbr; return; } if (m == 0) { r[n] = (c_sr & ~1u) | c.T; return; } bad(); return;
    case 3: if (m == 8) { PREF(r[n]); return; } if (m > 8 && m != 12) return; /* ocb */ if (m == 12) { wr32(r[n], r[0]); return; } bad(); return;
    case 8: if (m == 0) c.T = 0; else if (m == 1) c.T = 1; else if (m == 2) c.macl = c.mach = 0; else if (m == 4 || m == 5) {} else bad(); return;
    case 9: if (op == 9) return; if (m == 1) { c.M = c.Q = c.T = 0; return; } if (m == 2) { r[n] = c.T; return; } bad(); return;
    case 10: if (m == 0) r[n] = c.mach; else if (m == 1) r[n] = c.macl; else if (m == 2) r[n] = c.pr; else if (m == 5) r[n] = c.fpul; else if (m == 6) r[n] = 0x40000 | c.dp << 19 | c.sz << 20 | c.frb << 21; else bad(); return;
    } bad(); return;
  case 1: wr32(r[n] + d * 4, r[m]); return;
  case 2: switch (d) { case 0: wr8(r[n], r[m]); return; case 1: wr16(r[n], r[m]); return; case 2: wr32(r[n], r[m]); return; case 4: a = r[m]; r[n] -= 1; wr8(r[n], a); return; case 5: a = r[m]; r[n] -= 2; wr16(r[n], a); return; case 6: a = r[m]; r[n] -= 4; wr32(r[n], a); return;
    case 7: c.Q = r[n] >> 31; c.M = r[m] >> 31; c.T = c.Q ^ c.M; return; case 8: c.T = !(r[n] & r[m]); return; case 9: r[n] &= r[m]; return; case 10: r[n] ^= r[m]; return; case 11: r[n] |= r[m]; return; case 12: c.T = cmpstr(r[n], r[m]); return; case 13: r[n] = r[m] << 16 | r[n] >> 16; return; case 14: c.macl = (u32)(u16)r[n] * (u16)r[m]; return; case 15: c.macl = (i32)(s16)r[n] * (i32)(s16)r[m]; return; } bad(); return;
  case 3: switch (d) { case 0: c.T = r[n] == r[m]; return; case 2: c.T = r[n] >= r[m]; return; case 3: c.T = (i32)r[n] >= (i32)r[m]; return; case 6: c.T = r[n] > r[m]; return; case 7: c.T = (i32)r[n] > (i32)r[m]; return; case 8: r[n] -= r[m]; return; case 12: r[n] += r[m]; return;
    case 4: { u32 oq = c.Q; c.Q = r[n] >> 31; r[n] = r[n] << 1 | c.T; u32 t0 = r[n]; if (oq == c.M) { r[n] -= r[m]; bool t1 = r[n] > t0; c.Q = c.M ? !(c.Q ^ t1) & 1 : c.Q ^ t1; c.Q = c.M ? (u32)((oq = 0), c.Q) : c.Q; } else { r[n] += r[m]; bool t1 = r[n] < t0; c.Q = c.M ? !(c.Q ^ t1) & 1 : c.Q ^ t1; } /* Q = Q ^ M ^ carry */ c.T = c.Q == c.M; return; }
    case 5: { u64 x = (u64)r[n] * r[m]; c.macl = x; c.mach = x >> 32; return; } case 13: { i64 x = (i64)(i32)r[n] * (i32)r[m]; c.macl = x; c.mach = x >> 32; return; }
    case 10: { u32 x = r[n] - r[m] - c.T; c.T = borrow(r[n], r[m], c.T); r[n] = x; return; } case 14: { u32 x = r[n] + r[m] + c.T; c.T = carry(r[n], r[m], c.T); r[n] = x; return; } } bad(); return;
  case 4: switch (i) {
    case 0x00: case 0x20: c.T = r[n] >> 31; r[n] <<= 1; return; case 0x01: c.T = r[n] & 1; r[n] >>= 1; return; case 0x21: c.T = r[n] & 1; r[n] = (i32)r[n] >> 1; return; case 0x10: r[n]--; c.T = !r[n]; return; case 0x11: c.T = (i32)r[n] >= 0; return; case 0x15: c.T = (i32)r[n] > 0; return;
    case 0x04: c.T = r[n] >> 31; r[n] = r[n] << 1 | c.T; return; case 0x05: c.T = r[n] & 1; r[n] = r[n] >> 1 | c.T << 31; return; case 0x24: a = r[n] >> 31; r[n] = r[n] << 1 | c.T; c.T = a; return; case 0x25: a = r[n] & 1; r[n] = r[n] >> 1 | c.T << 31; c.T = a; return;
    case 0x08: r[n] <<= 2; return; case 0x18: r[n] <<= 8; return; case 0x28: r[n] <<= 16; return; case 0x09: r[n] >>= 2; return; case 0x19: r[n] >>= 8; return; case 0x29: r[n] >>= 16; return;
    case 0x02: r[n] -= 4; wr32(r[n], c.mach); return; case 0x12: r[n] -= 4; wr32(r[n], c.macl); return; case 0x22: r[n] -= 4; wr32(r[n], c.pr); return; case 0x52: r[n] -= 4; wr32(r[n], c.fpul); return; case 0x62: r[n] -= 4; wr32(r[n], 0x40000 | c.dp << 19 | c.sz << 20 | c.frb << 21); return; case 0x13: r[n] -= 4; wr32(r[n], c.gbr); return;
    case 0x06: c.mach = rd32(r[n]); r[n] += 4; return; case 0x16: c.macl = rd32(r[n]); r[n] += 4; return; case 0x26: c.pr = rd32(r[n]); r[n] += 4; return; case 0x56: c.fpul = rd32(r[n]); r[n] += 4; return; case 0x66: a = rd32(r[n]); r[n] += 4; c.sz = a >> 20 & 1; c.dp = a >> 19 & 1; c.frb = a >> 21 & 1; return; case 0x17: c.gbr = rd32(r[n]); r[n] += 4; return;
    case 0x0a: c.mach = r[n]; return; case 0x1a: c.macl = r[n]; return; case 0x2a: c.pr = r[n]; return; case 0x5a: c.fpul = r[n]; return; case 0x6a: c.sz = r[n] >> 20 & 1; c.dp = r[n] >> 19 & 1; c.frb = r[n] >> 21 & 1; return; case 0x0e: c.T = r[n] & 1; return; case 0x1e: c.gbr = r[n]; return; case 0x1b: a = rd8(r[n]); c.T = a == 0; wr8(r[n], a | 0x80); return; }
    if (d == 12) { r[n] = shad(r[n], r[m]); return; } if (d == 13) { r[n] = shld(r[n], r[m]); return; } if (d == 15) { i32 x = (s16)rd16(r[n]); r[n] += 2; i32 y = (s16)rd16(r[m]); r[m] += 2; c.macl += x * y; return; } bad(); return;
  case 5: r[n] = rd32(r[m] + d * 4); return;
  case 6: switch (d) { case 0: r[n] = (i32)(s8)rd8(r[m]); return; case 1: r[n] = (i32)(s16)rd16(r[m]); return; case 2: r[n] = rd32(r[m]); return; case 3: r[n] = r[m]; return; case 4: a = (i32)(s8)rd8(r[m]); if (n != m) r[m] += 1; r[n] = a; return; case 5: a = (i32)(s16)rd16(r[m]); if (n != m) r[m] += 2; r[n] = a; return; case 6: a = rd32(r[m]); if (n != m) r[m] += 4; r[n] = a; return;
    case 7: r[n] = ~r[m]; return; case 8: r[n] = swapb(r[m]); return; case 9: r[n] = r[m] << 16 | r[m] >> 16; return; case 10: { u32 x = 0 - r[m] - c.T; c.T = borrow(0, r[m], c.T); r[n] = x; return; } case 11: r[n] = 0 - r[m]; return; case 12: r[n] = (u8)r[m]; return; case 13: r[n] = (u16)r[m]; return; case 14: r[n] = (i32)(s8)r[m]; return; case 15: r[n] = (i32)(s16)r[m]; return; } return;
  case 7: r[n] += (i32)(s8)op; return;
  case 8: switch (n) { case 0: wr8(r[m] + d, r[0]); return; case 1: wr16(r[m] + d * 2, r[0]); return; case 4: r[0] = (i32)(s8)rd8(r[m] + d); return; case 5: r[0] = (i32)(s16)rd16(r[m] + d * 2); return; case 8: c.T = r[0] == (u32)(i32)(s8)op; return; } bad(); return;
  case 9: r[n] = (i32)(s16)CODE16(pc + 4 + i * 2); return;
  case 12: switch (n) { case 0: wr8(c.gbr + i, r[0]); return; case 1: wr16(c.gbr + i * 2, r[0]); return; case 2: wr32(c.gbr + i * 4, r[0]); return; case 4: r[0] = (i32)(s8)rd8(c.gbr + i); return; case 5: r[0] = (i32)(s16)rd16(c.gbr + i * 2); return; case 6: r[0] = rd32(c.gbr + i * 4); return; case 7: r[0] = (pc & ~3u) + 4 + i * 4; return; case 8: c.T = !(r[0] & i); return; case 9: r[0] &= i; return; case 10: r[0] ^= i; return; case 11: r[0] |= i; return; } bad(); return;
  case 13: r[n] = *(u32 *)hp((pc & ~3u) + 4 + i * 4); return;
  case 14: r[n] = (i32)(s8)op; return;
  case 15: { auto FR = [&](u32 k) -> f32 & { return frr(c, k); }; auto ld = [&](u32 ad, u32 k) { if (!c.sz) FR(k) = bf(rd32(ad)); else { auto &x = (k & 1) ? xfr(c, k & 14) : frr(c, k), &y = (k & 1) ? xfr(c, k) : frr(c, k + 1); x = bf(rd32(ad)); y = bf(rd32(ad + 4)); } }; auto st = [&](u32 ad, u32 k) { if (!c.sz) wr32(ad, fb(FR(k))); else { wr32(ad, fb((k & 1) ? xfr(c, k & 14) : frr(c, k))); wr32(ad + 4, fb((k & 1) ? xfr(c, k) : frr(c, k + 1))); } }; u32 sz = c.sz ? 8 : 4;
    if (c.dp) { auto DR = [&](u32 k) { return __builtin_bit_cast(double, (u64)fb(FR(k & 14)) << 32 | fb(FR(k | 1))); }; auto put = [&](double v) { u64 q = __builtin_bit_cast(u64, v); FR(n & 14) = bf((u32)(q >> 32)); FR(n | 1) = bf((u32)q); }; // double precision (only used by the C library's %f)
      switch (d) { case 0: put(DR(n) + DR(m)); return; case 1: put(DR(n) - DR(m)); return; case 2: put(DR(n) * DR(m)); return; case 3: put(DR(n) / DR(m)); return; case 4: c.T = DR(n) == DR(m); return; case 5: c.T = DR(n) > DR(m); return;
        case 13: if (m == 2) { put((double)(i32)c.fpul); return; } if (m == 3) { double v = DR(n); c.fpul = v != v ? 0x80000000 : v >= 2147483647.0 ? 0x7fffffff : v <= -2147483648.0 ? 0x80000000 : (u32)(i32)v; return; } if (m == 10) { put((double)__builtin_bit_cast(float, c.fpul)); return; } } }
    switch (d) { case 0: FR(n) = FR(n) + FR(m); return; case 1: FR(n) = FR(n) - FR(m); return; case 2: FR(n) = FR(n) * FR(m); return; case 3: FR(n) = FR(n) / FR(m); return; case 4: c.T = FR(n) == FR(m); return; case 5: c.T = FR(n) > FR(m); return;
      case 6: ld(r[m] + r[0], n); return; case 7: st(r[n] + r[0], m); return; case 8: ld(r[m], n); return; case 9: ld(r[m], n); r[m] += sz; return; case 10: st(r[n], m); return; case 11: r[n] -= sz; st(r[n], m); return;
      case 12: if (!c.sz) FR(n) = FR(m); else { f32 x = (m & 1) ? xfr(c, m & 14) : frr(c, m), y = (m & 1) ? xfr(c, m) : frr(c, m + 1); ((n & 1) ? xfr(c, n & 14) : frr(c, n)) = x; ((n & 1) ? xfr(c, n) : frr(c, n + 1)) = y; } return;
      case 14: FR(n) = fma(FR(0), FR(m), FR(n)); return;
      case 13: switch (m) { case 0: FR(n) = bf(c.fpul); return; case 1: c.fpul = fb(FR(n)); return; case 2: FR(n) = f32((float)(i32)c.fpul); return; case 3: c.fpul = ftoi(FR(n)); return; case 4: FR(n) = bf(fb(FR(n)) ^ 0x80000000); return; case 5: FR(n) = bf(fb(FR(n)) & 0x7fffffff); return; case 6: FR(n) = fsqrt(FR(n)); return; case 7: FR(n) = fsrra(FR(n)); return; case 8: FR(n) = f32(0.0f); return; case 9: FR(n) = f32(1.0f); return;
        case 14: { u32 x = n & 12, y = (n & 3) << 2; FR(x + 3) = fipr(FR(x), FR(x + 1), FR(x + 2), FR(x + 3), FR(y), FR(y + 1), FR(y + 2), FR(y + 3)); return; }
        case 15: if (n == 11) { c.frb ^= 1; return; } if (n == 3) { c.sz ^= 1; return; } if ((n & 3) == 1) { u32 x = n & 12; f32 v[4] = {FR(x), FR(x + 1), FR(x + 2), FR(x + 3)}, o[4]; for (u32 k = 0; k < 4; k++) { double s = 0; for (u32 q = 0; q < 4; q++) s = q ? s + (double)xfr(c, k + q * 4).v * v[q].v : (double)xfr(c, k).v * v[0].v; o[k] = f32(f32::z((float)s)); } for (u32 k = 0; k < 4; k++) FR(x + k) = o[k]; return; }
          if (!(n & 1)) { f32 s = fsin(c.fpul), co = fcos(c.fpul); FR(n) = s; FR(n + 1) = co; return; } } } } bad(); return;
  } bad();
}
static u32 depth;
void interpCall(u32 addr, Regs &g) { Cpu c; __builtin_memset(&c, 0, sizeof c); for (int i = 0; i < 16; i++) c.r[i] = g.r[i], c.fr[i] = g.fr[i]; c.pr = RETPC; depth++; run(c, addr); depth--; for (int i = 0; i < 8; i++) g.r[i] = c.r[i]; for (int i = 0; i < 12; i++) g.fr[i] = c.fr[i]; if (interpFault) js_fatal("fault in the original", addr, lastPc); }
// ---- native registry and verification
typedef void (*Wrap)(Regs &); struct Native { u32 addr; Wrap w; u8 ret; const char *name; }; extern const Native natives[]; extern const u32 nativeCount; // ret: 1 r0, 2 fr0, 0x80 platform function
static u16 nidx[0x240000 / 2]; // code address -> native index+1
const u32 NF = 16384; static bool native; // native: generated code is running (in a replay)
extern "C" { u32 seen[NF], calls[NF], fails[NF], benign[NF], big[NF], failSeq[NF], maxChecks = 3, checking = 1, forceRerun, uninit[NF], useNative = 0, nChecks; u32 fuel; u32 lastCall; Regs entry; }
static inline u32 find(u32 a);
static void trO(u32 t, u32 sp) { if (!find(t) || inHost) return; if (tcO < TMAX) tO[tcO] = t; if (tcO++ == traceN) { __builtin_memcpy(tSnap, (void *)HEAP, 16 << 20); traceSp = sp; } }
static u32 calleeOf(u32 a);
static inline u32 find(u32 a) { a &= 0xffffff; return a < 0x240000 ? nidx[a >> 1] : 0; }
static u32 calleeOf(u32 a) { return find(a); }
extern "C" void initNatives() { for (u32 i = 0; i < nativeCount; i++) nidx[(natives[i].addr & 0xffffff) >> 1] = i + 1; __builtin_memset(lastIdx, 0, SPAN); }
static void platCall(u32 k, Cpu &c) { Regs g; for (int i = 0; i < 16; i++) g.r[i] = c.r[i], g.fr[i] = c.fr[i]; u32 s = g_sp; g_sp = c.r[15]; natives[k].w(g); g_sp = s; for (int i = 0; i < 8; i++) c.r[i] = g.r[i]; for (int i = 0; i < 12; i++) c.fr[i] = g.fr[i]; }
static void origCall(u32 a, Regs &g, bool hook) { Cpu c; __builtin_memset(&c, 0, sizeof c); for (int i = 0; i < 16; i++) c.r[i] = g.r[i], c.fr[i] = g.fr[i]; c.pr = RETPC; if (!hook || !hookCall(a, c)) { depth++; run(c, a); depth--; } if (interpFault) js_fatal("fault in the original", a, lastPc); for (int i = 0; i < 8; i++) g.r[i] = c.r[i]; for (int i = 0; i < 12; i++) g.fr[i] = c.fr[i]; }
void callAddr(u32 a, Regs &g) { a = (a & 0x1fffffff) | 0x80000000; if (!native) { origCall(a, g, true); return; } lastCall = a; u32 k = find(a); if (!k) { js_fatal("call to unknown function", a, g_sp); return; } natives[k - 1].w(g); }
i32 origCallI(u32 a, i32 x, i32 (*nat)(i32)) { if (native) return nat(x); Regs g; __builtin_memset(&g, 0, sizeof g); g.r[4] = x; Frame f(64); g.r[15] = g_sp; origCall(a, g, false); return g.r[0]; } // originals that platform functions wrap
static bool feq(f32 a, f32 b) { return fb(a) == fb(b) || (a.v != a.v && b.v != b.v); }
struct Check { u32 k, m, e; bool dead; Check *up; }; static Check *top;
static void overflow() { for (Check *c = top; c; c = c->up) { c->dead = true; big[c->k]++; } journaling = false; jbase += jn; jn = en = mark = 0; } // too much for one check: give up on all functions being checked
static u32 natAddr; extern "C" void runNative(u32 k) { if (k == ~0u) origCall(natAddr, *natRegs, false); else natives[k].w(*natRegs); }
bool hookCall(u32 t, Cpu &c) {
  u32 k = find(t); if (!k) return false; k--; const Native &N = natives[k]; if (N.ret & 0x80) { platCall(k, c); return true; }
  if (!checking || (traceAddr && t != traceAddr) || replay || big[k] || calls[k] >= maxChecks) return false; u32 q = ++seen[k]; if (q > 2 && (q & (q - 1))) return false;
  calls[k]++; nChecks++; Check me = {k, jn, en, false, top}; top = &me; bool j0 = journaling; u32 mk0 = mark; mark = jn; journaling = true;
  Regs g; for (int i = 0; i < 16; i++) g.r[i] = c.r[i], g.fr[i] = c.fr[i]; f32 xf0[16], xf1[16]; u32 q0[2] = {qacr[0], qacr[1]}, sq0[16], sq1[16], *sq = (u32 *)(HEAP + 0x1000000); __builtin_memcpy(xf0, XF, 64); __builtin_memcpy(sq0, sq, 64);
  Regs o = g; Cpu d = c; { d.pr = RETPC; if (t == traceAddr && !traceOn) traceOn = 1; run(d, t); if (traceOn == 1 && t == traceAddr) traceOn = 3; if (interpFault) js_fatal("fault in the original", t, lastPc); for (int i = 0; i < 16; i++) o.r[i] = d.r[i], o.fr[i] = d.fr[i]; }
  auto back = [&]() { u32 pr = c.pr; c = d; c.pr = pr; }; top = me.up; if (me.dead) { back(); return true; } // journaling stays off, or on for a check started since
  u32 *h = (u32 *)HEAP; auto undo = [&]() { for (u32 i = jn; i-- > me.m;) h[jr[i].a] = jr[i].old; __builtin_memcpy(XF, xf0, 64); __builtin_memcpy(sq, sq0, 64); qacr[0] = q0[0]; qacr[1] = q0[1]; ep = me.e; eEnd = en; evBad = 0; replay = true; };
  cp(shadow, h); __builtin_memcpy(xf1, XF, 64); __builtin_memcpy(sq1, sq, 64); undo();
  u32 s = g_sp; g_sp = c.r[15]; Regs nr = g; natRegs = &nr; native = true; journaling = false; fuel = 400000000; if (traceOn == 3 && t == traceAddr) traceOn = 2, tcN = ~0u; u32 bad = host_try(k); if (traceOn == 2) traceOn = 4; native = false; g_sp = s; replay = false; bool died = bad;
  while (!died && ep < eEnd && (ev[ep + 1] & 255) == E_READ) ep += ev[ep]; if (!died && ep != eEnd) { bad++; js_log("  events left over (count, next kind, address)", eEnd - ep, ev[ep + 1] & 255, ev[ep + 3]); }
  static u32 dl[4096], natv[4096]; u32 dn = 0; u32 lo = (c.r[15] & 0xffffff) - 0x6000, hi = c.r[15] & 0xffffff; const u64 *A = (const u64 *)HEAP, *B = (const u64 *)shadow;
  for (u32 i = 0; i < SPAN / 8; i++) if (A[i] != B[i] && i - 0x200000 >= 0x20000) for (u32 q = 0; q < 2; q++) { u32 ad = i * 8 + q * 4; u32 &va = h[ad >> 2], vb = shadow[ad >> 2]; if (va == vb) continue; bool st = ad >= lo && ad < hi; bool nan = (va & 0x7fffffff) > 0x7f800000 && (vb & 0x7fffffff) > 0x7f800000; bool sptr = inRam(va) && inRam(vb) && (va & 0xffffff) - lo < hi - lo && (vb & 0xffffff) - lo < hi - lo; if (!sptr && inRam(va) && inRam(vb)) { u32 x = va & 0xffffff, y = vb & 0xffffff; sptr = x > 0x9000 && x < 0xf400 && y > 0x9000 && y < 0xf400 && x - y + 64 < 128; } if (!st && !nan && !sptr) { if (dn < 4096) dl[dn] = ad, natv[dn] = va; dn++; bad++; if (died && bad < 6 && fails[k] < 2) js_log("  mem diff (addr, native, original)", ad < 0x1000000 ? 0x8c000000 | ad : 0xa0800000 + ad - 0x1100000, va, vb); } va = vb; }
  if (dn && dn <= 4096 && !died) { // do the differing words depend on uninitialised stack memory? run the original again on a scrambled stack and see whether it disagrees with itself there
    // (up to three times with different rubbish; from the second time on with the caller's registers intact)
    static bool amb[4096]; __builtin_memset(amb, 0, dn); u32 real = dn, ok = 0;
    for (int tryNo = 0; tryNo < 3 && real; tryNo++) { if (tryNo) cp(h, shadow); undo(); ssn = 0; scram = true; interpFault = false; scramble(hi); Regs o2 = g; if (t >= 0x8c018200 && !tryNo) { Cpu q; for (int i = 0; i < 16; i++) q.r[i] = o2.r[i], q.fr[i] = o2.fr[i]; junk(q, 0, 4, 0, 4); junk(q, 8, 15, 12, 16); for (int i = 0; i < 16; i++) o2.r[i] = q.r[i], o2.fr[i] = q.fr[i]; }
      natRegs = &o2; natAddr = t; if (host_try(~0u)) js_log("  rerun stopped (at, sp)", lastPc, lastSp, tryNo); else { ok++; real = 0; for (u32 i = 0; i < dn; i++) { if (h[dl[i] >> 2] != shadow[dl[i] >> 2]) amb[i] = true; if (!amb[i]) real++; } } }
    replay = scram = interpFault = false; if (real && fails[k] < 2) for (u32 i = 0, m = 0; i < dn && m < 4; i++) if (!amb[i]) m++, js_log("  mem diff (addr, native, original)", dl[i] < 0x1000000 ? 0x8c000000 | dl[i] : 0xa0800000 + dl[i] - 0x1100000, natv[i], shadow[dl[i] >> 2]);
    if (!ok) js_log("  rerun failed", t, 0, 0); bad = bad - dn + real; if (!real) benign[k]++; cp(h, shadow); }
  if (forceRerun && !died && t >= 0x8c018200) { // does the ORIGINAL depend on dead stack memory or registers?
    undo(); ssn = 0; scram = true; interpFault = false; scramble(hi); Regs o2 = g; Cpu q; for (int i = 0; i < 16; i++) q.r[i] = o2.r[i], q.fr[i] = o2.fr[i]; junk(q, 0, 4, 0, 4); junk(q, 8, 15, 12, 16); for (int i = 0; i < 16; i++) o2.r[i] = q.r[i], o2.fr[i] = q.fr[i]; natRegs = &o2; natAddr = t; u32 r = host_try(~0u); replay = scram = false; interpFault = false;
    if (r) { uninit[k]++; js_log("UNINIT stopped", t, lastPc, lastSp); js_log(N.name, t, 0, 0); } else { u32 c = 0, fa = 0; for (u32 i = 0; i < SPAN / 4; i++) if (h[i] != shadow[i] && !(i * 4 >= lo && i * 4 < hi)) if (!c++) fa = i * 4; if (c) { uninit[k] += 0x10000; js_log("UNINIT memory", t, c, fa); } } cp(h, shadow); }
  __builtin_memcpy(XF, xf1, 64); __builtin_memcpy(sq, sq1, 64); // (the write-back address registers QACR are left as the original set them)
  if ((N.ret & 1) && nr.r[0] != o.r[0] && !died && !(find(o.r[0]) && o.r[0] >> 24 == 0x8c)) { // (a function address in r0 is a leftover, not a result)
    bool st = (o.r[0] & 0xffffff) - lo < hi - lo && isRam(o.r[0]); if (!st && bad++ < 4 && fails[k] < 2) js_log("  r0 diff (native, original)", nr.r[0], o.r[0], 0); } if ((N.ret & 2) && !died && !feq(nr.fr[0], o.fr[0])) { if (bad++ < 4 && fails[k] < 2) js_log("  fr0 diff (native, original)", fb(nr.fr[0]), fb(o.fr[0]), 0); }
  if (bad) { if (fails[k]++ < 2) js_log(N.name, t, bad, calls[k]); if (!failSeq[k]) failSeq[k] = nChecks; }
  journaling = j0; mark = mk0; if (!j0) { jbase += jn; jn = en = mark = 0; if (jbase > 0xe0000000) { __builtin_memset(lastIdx, 0, SPAN); jbase = 1; } } back(); return true;
}
extern "C" void callIrq(u32 a, u32 arg) { Regs g; __builtin_memset(&g, 0, sizeof g); g.r[4] = arg; Frame f(256); g.r[15] = g_sp; callAddr(a, g); }
extern "C" void runMain(u32 sp) { scram = scramRun; g_sp = sp; Regs g; __builtin_memset(&g, 0, sizeof g); g.r[15] = sp; origCall(0x8c018854, g, true); }
extern "C" u32 runOriginal(u32 a, u32 chk) { checking = chk; insLimit = ~0ull; g_sp = entry.r[15]; origCall(a, entry, true); return 0; }
extern "C" u32 nameOf(u32 k) { return (u32)natives[k].name; } extern "C" u32 addrOf(u32 k) { return natives[k].addr; } extern "C" u32 nNatives() { return nativeCount; } extern "C" f32 *xfPtr() { return XF; } extern "C" u32 *fuelPtr() { return &fuel; } extern "C" u32 *spPtr() { return &g_sp; }
extern "C" u64 insLo() { return insCount; } extern "C" void badAccess(u32 a) { js_fatal("access outside memory", a, native ? lastCall : lastPc); } void fuelOut() { js_fatal("out of fuel: endless loop?", lastCall, g_sp); }
extern "C" void *memcpy(void *d, const void *s, unsigned long n) { u8 *a = (u8 *)d; const u8 *b = (const u8 *)s; while (n--) *a++ = *b++; return d; } extern "C" void *memset(void *d, int v, unsigned long n) { u8 *a = (u8 *)d; while (n--) *a++ = v; return d; }
