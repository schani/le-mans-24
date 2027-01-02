// The sound system: 64-voice synthesis chip with envelopes, filters, low-frequency oscillators, effect processor and timers, plus the processor that runs the
// sound driver (driver.cpp, translated). Everything advances in steps of one output sample (44.1 kHz).
#include "driver.h"
#include "../build/arm/tables.h"
extern "C" void js_log(const char *s, u32 a, u32 b, u32 c); void driverRun();
static u8 *const RAM = (u8 *)(HEAP + 0x1080000); static const u32 RAMMASK = 0x1fffff; // sound memory
alignas(4) static u8 reg[0x8000]; // registers: 16 bits each, 4 bytes apart
static inline u32 g(u32 a) { return *(u16 *)(reg + a); } static inline void p(u32 a, u32 v) { *(u16 *)(reg + a) = v; }
#ifdef LIVE
void platWrite(u32 a, u32 v); static void ramWord(u32 a, u32 v) { platWrite(0xa0800000 + a, v); }
#else
static void ramWord(u32 a, u32 v) { *(u32 *)(RAM + a) = v; }
#endif
static void ramPut(u32 a, u32 v, u32 n) { a &= RAMMASK & ~(n - 1); u32 w = *(u32 *)(RAM + (a & ~3u)), s = (a & 3) * 8, m = n == 4 ? ~0u : (1u << n * 8) - 1; ramWord(a & ~3u, (w & ~(m << s)) | (v & m) << s); }
static inline i32 mul(i32 a, i32 b, int s) { return a * b >> s; } static inline i32 mul64(i64 a, i64 b, int s) { return (i32)(a * b >> s); } static inline i32 clamp(i32 x, i32 lo, i32 hi) { return x < lo ? lo : x > hi ? hi : x; }

// ---- effect processor
static struct { i32 temp[128], mems[32], mixs[16]; u32 base, mask, count; bool stopped, dirty, silent, mixsZero; } fx;
enum { COEF = 0x3000, MADRS = 0x3200, PROG = 0x3400, EFREG = 0x4580, EXTS = 0x45c0 };
struct FxStep { u16 i0, i1, i2, i3; };
struct FxMem { u8 mIdx, isRead, isWrite, flags; }; // flags: bit0=adrl, bit1=nxadr, bit2=table
static u64 activeMask;
static u32 fxLastStep, fxMemCount;
static bool efregZero = true;
static u32 pack(i32 v) { u32 sign = v >> 23 & 1, t = (v ^ v << 1) & 0xffffff; u32 e = t ? __builtin_clz(t) - 8u : 12u; if (e > 12u) e = 12u; v <<= e < 12u ? e : 11u; return (v >> 11 & 0x7ff) | sign << 15 | e << 11; } // 24 bits to 16-bit floating point
static i32 unpack(u32 v) { u32 sign = v >> 15 & 1, e = v >> 11 & 15; u32 u = (v & 0x7ff) << 11 | sign << 22; if (e > 11) e = 11; else u ^= 1 << 22; u |= sign << 23; return (i32)(u << 8) >> 8 >> e; }
static void fxRebuild();
static FxMem *fxMemBuf();
static FxStep *fxStepBuf();
static void effects() {
  if (fx.dirty) fxRebuild();
  if (fx.stopped) return;
#ifndef LIVE
  if (fx.silent && fx.mixsZero && !g(EXTS) && !g(EXTS + 4)) {
    const FxMem *mo = fxMemBuf();
    bool ok = true;
    for (u32 k = 0; k < fxMemCount; k++) {
      u32 a = g(MADRS + mo[k].mIdx * 4);
      if (mo[k].flags & 2) a++;
      a = (mo[k].flags & 4) ? (a & 0xffff) : (a + fx.count & fx.mask);
      a = a * 2 + fx.base & RAMMASK;
      if (*(u16 *)(RAM + a) != 0x6000) { ok = false; break; }
    }
    if (ok) { if (--fx.count == 0) fx.count = fx.mask + 1; return; }
    fx.silent = false;
  }
#endif
  i32 acc = 0, shifted = 0, x = 0, y = 0, b = 0, in = 0, mem[4] = {0, 0, 0, 0}, frc = 0, yreg = 0; u32 adrs = 0;
  const FxStep *st = fxStepBuf();
  u32 nz = fx.mixsZero ? 0 : 1;
  for (u32 s = 0; s <= fxLastStep; s++) { const u32 i0 = st[s].i0, i1 = st[s].i1, i2 = st[s].i2, i3 = st[s].i3;
    if (!(i0 | i1 | i2 | i3)) { x = fx.temp[fx.count & 127]; y = frc; acc = (i32)((i64)x * y >> 12) + x; continue; }
    const u32 tra = i0 >> 9 & 127, ira = i1 >> 7 & 63, sh = i2 >> 4 & 3; in = ira < 32 ? fx.mems[ira] : ira < 48 ? fx.mixs[ira - 32] << 4 : ira < 50 ? (i32)g(EXTS + (ira - 48) * 4) << 8 : 0;
    if (i1 & 0x40) fx.mems[i1 >> 1 & 31] = mem[s & 3];
    if (i2 & 2) b = 0; else { b = i2 & 1 ? acc : fx.temp[tra + fx.count & 127]; if (i2 & 4) b = -b; }
    x = i1 & 0x8000 ? in : fx.temp[tra + fx.count & 127]; switch (i1 >> 13 & 3) { case 0: y = frc; break; case 1: y = (i32)(i16)g(COEF + s * 4) >> 3; break; case 2: y = yreg >> 11; break; case 3: y = yreg >> 4 & 0xfff; } if (i2 & 8) yreg = in;
    shifted = sh == 0 || sh == 3 ? acc : acc << 1; if (sh < 2) shifted = clamp(shifted, -0x800000, 0x7fffff);
    acc = (i32)((i64)x * y >> 12) + b; if (i0 & 0x100) fx.temp[(i0 >> 1 & 127) + fx.count & 127] = shifted; if (i2 & 0x40) frc = sh == 3 ? shifted & 0xfff : shifted >> 11;
    if ((s & 1) && (i2 & 0x6000)) { u32 a = g(MADRS + (i3 >> 9 & 63) * 4); if (i3 & 0x100) a += adrs & 0xfff; if (i3 & 0x80) a++; a = i2 & 0x8000 ? a & 0xffff : a + fx.count & fx.mask; a = a * 2 + fx.base & RAMMASK; if (i2 & 0x2000) { u16 rv = *(u16 *)(RAM + a); if (rv != 0x6000) nz = 1; mem[s + 2 & 3] = unpack(rv); } if (i2 & 0x4000) { u32 pv = pack(shifted); if (*(u16 *)(RAM + a) != pv) nz = 1; ramPut(a, pv, 2); } }
    if (i2 & 0x80) adrs = sh == 3 ? shifted >> 12 : in >> 16;
    if (i2 & 0x1000) { u16 ev = (u16)(shifted >> 8); p(EFREG + (i2 >> 8 & 15) * 4, ev); if (ev) { efregZero = false; nz = 1; } }
    nz |= (u32)(in | b | x | acc | shifted); }
  if (--fx.count == 0) fx.count = fx.mask + 1;
#ifndef LIVE
  if (!nz) {
    u32 z = 0;
    for (u32 i = 0; i < 128; i++) z |= (u32)fx.temp[i];
    for (u32 i = 0; i < 32; i++) z |= (u32)fx.mems[i];
    for (u32 i = 0; i < 16; i++) z |= g(EFREG + i * 4);
    if (!z) { fx.silent = true; efregZero = true; }
  }
#endif
}

// ---- voices
enum { ATTACK, DECAY1, DECAY2, RELEASE }; enum { PCM16, PCM8, ADPCM, ADPCM_LONG, NOISE };
static u32 quietAt[1 + 128]; // number of samples in sound memory that shall not be heard, and where they start: the motors, while web/motor.js makes their sound. The chip works on as ever, only its output lacks them
struct Voice {
  u32 base; // register offset
  u32 start, pos, frac, rate; // sample memory address, position in samples, 10-bit fraction, step per output sample
  i32 s0, s1; u32 loopStart, loopEnd; bool on, looped, quiet;
  i32 quant, loopQuant, loopPrev; bool inLoop; u32 noise; // ADPCM decoder, noise generator
  u32 attL, attR, attFx, fxSlot; // attenuations of the outputs, effect input slot
  i32 env; u32 envState, envRate[4], envDecay; // amplitude envelope (16-bit fraction)
  u32 cut, cutState, cutRate[4]; i32 y1, y2, rest, q; bool filter; // filter envelope and state
  u32 lfoCount, lfoStart; u8 lfoStep; u32 tremolo, tremoloShift, vibrato; bool tremoloRandom, vibratoRandom;
  u32 f(u32 r, u32 lo, u32 n) const { return g(base + r) >> lo & (1u << n) - 1; }
  void key(bool k) { p(base, (g(base) & ~0x4000u) | (k ? 0x4000 : 0)); }
  void setEnv(u32 s) { envState = s; if (s == RELEASE) key(false); }
  void setCut(u32 s) { cutState = s; if (s == ATTACK) { cut = f(0x2c, 0, 13) << 16; y1 = y2 = rest = 0; } }
  void stop() { on = false; activeMask &= ~(1ull << (base >> 7)); setEnv(RELEASE); env = 0x3ff << 16; pos = 0; }
  u32 format() const { return f(0, 10, 1) ? NOISE : f(0, 7, 2); } u32 end() const { return format() == ADPCM_LONG ? loopEnd + 3 & ~3u : loopEnd; }
  static i32 adpcm(u32 n, i32 prev, i32 &q) { static const i32 QS[8] = {230, 230, 230, 230, 307, 409, 512, 614}; u32 d = n & 7; i32 v = q * (i32)(d * 2 + 1) >> 3; if (v > 0x7fff) v = 0x7fff; v = n & 8 ? prev - v : prev + v; q = clamp(q * QS[d] >> 8, 127, 24576); return clamp(v, -32768, 32767); }
  void decode(u32 at, bool last) { const u32 fm = format(); if (!last && fm != ADPCM && fm != ADPCM_LONG) return; u32 nx = at + 1; const u32 e = end(); if (nx >= e && e > loopStart) nx = loopStart;
    switch (fm) { case NOISE: noise = noise * 0x41c64e6d + 0x3039; s0 = (i32)noise >> 16; noise = noise * 0x41c64e6d + 0x3039; s1 = (i32)noise >> 16; break;
      case PCM16: s0 = *(i16 *)(RAM + (start + at * 2 & RAMMASK & ~1u)); s1 = *(i16 *)(RAM + (start + nx * 2 & RAMMASK & ~1u)); break;
      case PCM8: s0 = *(i8 *)(RAM + (start + at & RAMMASK)) << 8; s1 = *(i8 *)(RAM + (start + nx & RAMMASK)) << 8; break;
      default: { u32 a = RAM[start + (at >> 1) & RAMMASK] >> (at & 1) * 4 & 15, b = RAM[start + (nx >> 1) & RAMMASK] >> (nx & 1) * 4 & 15; i32 qn = quant;
        if (at == loopStart) { if (!inLoop) { inLoop = true; loopQuant = qn; loopPrev = s0; } else if (fm == ADPCM) { qn = loopQuant; s0 = loopPrev; } }
        i32 v = adpcm(a, s0, qn); quant = qn; if (last) { i32 pv = v; if (fm == ADPCM && nx == loopStart && inLoop) { qn = loopQuant; pv = loopPrev; } s1 = adpcm(b, pv, qn); } else s1 = 0; s0 = v; } } }
  void keyOn() { if (envState != RELEASE) return; on = true; activeMask |= 1ull << (base >> 7); setEnv(ATTACK); env = 0x280 << 16; setCut(ATTACK); pos = frac = 0; looped = false; quant = 127; loopQuant = loopPrev = 0; inLoop = false; s0 = 0; decode(0, true); }
  void keyOff() { if (envState == RELEASE) return; setEnv(RELEASE); setCut(RELEASE); }
  // ---- derived values, renewed when registers change
  u32 effective(u32 rate) const { u32 e = rate * 2, k = f(0x14, 10, 4); if (k < 15) { e += f(0x18, 9, 1); i32 x = (i32)(k + (f(0x18, 11, 4) ^ 8) - 8) * 2; if (x > 0) e += x; } return e < 63 ? e : 63; }
  void upEnv() { envRate[0] = ATTACK_RATE[effective(f(0x10, 0, 5))]; envRate[1] = DECAY_RATE[effective(f(0x10, 6, 5))]; envDecay = f(0x14, 5, 5) << 5; envRate[2] = DECAY_RATE[effective(f(0x10, 11, 5))]; envRate[3] = DECAY_RATE[effective(f(0x14, 0, 5))]; }
  void upCut() { static const i32 Q[32] = {2048, 1536, 1024, 512, 0, -256, -512, -768, -1024, -1280, -1536, -1792, -2048, -2176, -2304, -2432, -2560, -2688, -2816, -2944, -3072, -3136, -3200, -3264, -3328, -3392, -3456, -3520, -3584, -3648, -3712, -3776};
    bool a = f(0x28, 0, 5) != 4; for (u32 i = 0; i < 5; i++) a |= f(0x2c + i * 4, 0, 13) < 0x1ff8; filter = a && !f(0x28, 5, 1); if (!filter) return; q = Q[f(0x28, 0, 5)]; cutRate[0] = DECAY_RATE[effective(f(0x40, 8, 5))]; cutRate[1] = DECAY_RATE[effective(f(0x40, 0, 5))]; cutRate[2] = DECAY_RATE[effective(f(0x44, 8, 5))]; cutRate[3] = DECAY_RATE[effective(f(0x44, 0, 5))]; }
  void upPitch() { u32 o = f(0x18, 11, 4); rate = 1024 | f(0x18, 0, 10); rate = o & 8 ? rate >> (16 - o) : rate << o; }
  void upStart() { start = f(0, 0, 7) << 16 | g(base + 4); if (f(0, 7, 2) == PCM16) start &= ~1u; upQuiet(); }
  void upQuiet() { quiet = false; for (u32 i = 1; i <= quietAt[0]; i++) if (quietAt[i] == start) quiet = true; }
  void upLevels() { static const u8 SEND[16] = {255, 112, 104, 96, 88, 80, 72, 64, 56, 48, 40, 32, 24, 16, 8, 0}; u32 tl = f(0x28, 6, 1) ? 0 : f(0x28, 8, 8), full = tl + SEND[f(0x24, 8, 4)], pan = full + SEND[~f(0x24, 0, 5) & 15]; if (f(0x24, 4, 1)) attL = full, attR = pan; else attL = pan, attR = full; attFx = tl + SEND[f(0x20, 4, 4)]; }
  static u32 wave(u32 type, u32 s) { switch (type) { case 0: return s; case 1: return s & 128 ? 255 : 0; case 2: return ((s & 127) ^ (s & 128 ? 127 : 0)) << 1; default: return s * 0x41c64e6d + 0x3039 & 255; } }
  void lfoA() { tremolo = (wave(f(0x1c, 3, 2), lfoStep) & 255) >> tremoloShift; } void lfoP() { vibrato = VIBRATO[f(0x1c, 5, 3)][wave(f(0x1c, 8, 2), lfoStep) & 255]; }
  void upLfo() { tremoloRandom = f(0x1c, 3, 2) == 3; vibratoRandom = f(0x1c, 8, 2) == 3; if (tremoloRandom && vibratoRandom) lfoStart = lfoCount = 1; else { u32 n = f(0x1c, 10, 5), k = 128 >> (n >> 2); lfoCount = lfoStart = (k - 1 << 2) + k * ((~n & 3) + 1); } tremoloShift = 8 - f(0x1c, 0, 3); if (f(0x1c, 15, 1)) { lfoStep = 0; lfoCount = lfoStart; } lfoA(); lfoP(); }
  void written(u32 r, u32 n);
  // ---- one output sample
  void stepEnv() { switch (envState) {
      case ATTACK: if (envRate[0]) { env -= (i32)((((u64)env << 16) / envRate[0]) + 1); if (env >> 16 <= 0) { if (!f(0x14, 14, 1)) setEnv(DECAY1); env = 0; } } break;
      case DECAY1: env += envRate[1]; if ((u32)(env >> 16) >= envDecay) setEnv(DECAY2); break; case DECAY2: env += envRate[2]; if (env >> 16 >= 0x3ff) { env = 0x3ff << 16; setEnv(RELEASE); } break;
      default: env += envRate[3]; if (env >> 16 >= 0x3ff) stop(); } }
  void stepCut() { if (!filter) return; const u32 t = f(0x30 + cutState * 4, 0, 13) << 16, d = cutRate[cutState]; if (cut < t) cut += d < t - cut ? d : t - cut; else if (cut > t) cut -= d < cut - t ? d : cut - t; else if (cutState < DECAY2) setCut(cutState + 1); }
  void stepWave() { frac += (rate * vibrato) >> 10; u32 n = frac >> 10; frac &= 1023; const u32 e = end(); while (n--) { u32 at = pos + 1; if (f(0x14, 14, 1) && envState == ATTACK && at >= loopStart) setEnv(DECAY1);
      if (at >= e) { if (loopStart > e) { if (at >= loopStart) { looped = true; at = 0; stop(); } } else { looped = true; if (f(0, 9, 1)) at = loopStart; else { at = 0; stop(); } } } pos = at; decode(at, n == 0); } }
  void stepLfo() { if (--lfoCount == 0) { lfoStep++; lfoCount = lfoStart; lfoA(); lfoP(); } else { if (tremoloRandom) lfoA(); if (vibratoRandom) lfoP(); } }
  i32 lowPass(i32 s) { const u32 v = cut >> 16, e = v >> 9, m = (v & 511) | 512; u64 a0 = ((u64)m << 30) >> (15 - e) * 2; a0 *= (m - 1) / 8; a0 >>= 17; i64 k = ((i64)m << e) << 5; k += (i64)q * k / 4096; const i64 b1 = (i64)((128ull << 24) - ((u64)k + a0)), b2 = (64ll << 24) - k; if (!e) rest = 0;
    const i64 acc = (i64)((u64)0 - a0 * (u64)(i64)s + (u64)(b1 * y1) - (u64)(b2 * y2) - (u64)(i64)rest); s = (i32)(acc >> 30); rest = (i32)(((i64)s << 30) - acc); y2 = y1; s = clamp(s, -524288, 524287); y1 = s; return s; }
  void sample(i32 &left, i32 &right) { if (!on) return; i32 s = (mul(s0, 1024 - (i32)frac, 10) + mul(s1, frac, 10)) << 4; if (filter) s = lowPass(s);
    u32 o = 0; if (!f(0x28, 6, 1)) { o = tremolo + (env >> 16 >> 2); if (o > 255) o = 255; } const u32 mx = 255 - o; const i32 *t = LEVEL + o; auto at = [&](u32 a) { return t[a < mx ? a : mx]; };
    if (!quiet) { left += mul64(s, at(attL), 19); right += mul64(s, at(attR), 19); i32 fv = mul64(s, at(attFx), 15); if (fv) { fx.mixs[fxSlot] += fv; fx.mixsZero = false; fx.silent = false; } } stepEnv(); if (on) { stepCut(); stepWave(); stepLfo(); } }
};
static Voice voice[64];
void Voice::written(u32 r, u32 n) { switch (r) { // registers n bytes at r have changed
    case 0x00: case 0x01: if (r == 0 || n == 2) upStart(); if ((r == 1 || n == 2) && (g(base) & 0x8000)) { p(base, g(base) & 0x7fff); for (Voice &v : voice) if (g(v.base) & 0x4000) v.keyOn(); else v.keyOff(); } break;
    case 0x04: case 0x05: upStart(); break; case 0x08: case 0x09: case 0x0c: case 0x0d: loopStart = g(base + 8); loopEnd = g(base + 12); break; case 0x10: case 0x11: case 0x14: case 0x15: upEnv(); break; case 0x18: case 0x19: upPitch(); upEnv(); upCut(); break;
    case 0x1c: case 0x1d: upLfo(); break; case 0x20: fxSlot = f(0x20, 0, 4); upLevels(); break; case 0x24: case 0x25: upLevels(); break; case 0x28: case 0x29: if (n == 2 || r == 0x28) upCut(); upLevels(); break;
    case 0x2c: case 0x2d: case 0x30: case 0x31: case 0x34: case 0x35: case 0x38: case 0x39: case 0x3c: case 0x3d: case 0x40: case 0x41: case 0x44: case 0x45: upCut(); } }

// ---- timers and interrupts
enum { SCIEB = 0x289c, SCIPD = 0x28a0, MCIEB = 0x28b4, MCIPD = 0x28b8 }; static struct { i32 left; u32 step; } timer[3];
static u32 held, armReset = 1; static bool request, latched, running; static bool hostIrq; bool irqPending; static u32 heldLevel, level; static bool fiqOn, irqOn; // interrupt controller in front of the driver's processor
static void gate() { irqPending = latched && fiqOn; } static void latch() { if (!latched && request) { latched = true; heldLevel = level; gate(); } }
static void armLines() { u32 w = g(SCIEB) & g(SCIPD), l = 0; if (w) { u32 i = __builtin_ctz(w); if (i > 7) i = 7; l = (g(0x28a8) >> i & 1) | (g(0x28ac) >> i & 1) << 1 | (g(0x28b0) >> i & 1) << 2; } request = w != 0; if (request) level = l; latch(); }
static bool hostLines() { return hostIrq = (g(MCIEB) & g(MCIPD)) != 0; }
static void ticks() { for (u32 i = 0; i < 3; i++) if (--timer[i].left == 0) { timer[i].left = timer[i].step; u32 a = 0x2890 + i * 4, v = g(a); p(a, (v & 0xff00) | (v + 1 & 255)); if ((v & 255) == 255) p(SCIPD, g(SCIPD) | 64 << i), p(MCIPD, g(MCIPD) | 64 << i); } }

// ---- register access (n: 1 or 2 bytes)
static void regWrite(u32 a, u32 v, u32 n); static u32 regRead(u32 a, u32 n);
static void store(u32 a, u32 v, u32 n) { if (n == 1) reg[a] = v; else p(a & ~1u, v); }
static void copyInside() { u32 c = g(0x288c); if (!(c & 1)) return; u32 m = (g(0x2880) >> 9 & 127) << 16 | (g(0x2884) & 0xfffc), t = g(0x2888) & 0x7ffc, len = c >> 2 & 0x1fff; m &= RAMMASK; const bool clear = g(0x2888) >> 15, up = c >> 15;
  for (u32 i = 0; i < len; i++, m += 4, t += 4) if (up) ramPut(m, clear ? 0 : regRead(t & 0x7fff, 2), 4); else regWrite(t & 0x7fff, clear ? 0 : *(u16 *)(RAM + (m & RAMMASK)), 2); p(0x288c, g(0x288c) & ~1u); p(MCIPD, g(MCIPD) | 16); hostLines(); p(SCIPD, g(SCIPD) | 16); armLines(); }
static void part24(i32 &v, u32 a, u32 d, u32 n, u32 s) { // effect memory seen as two registers: low 8 (or 4) bits, high 16
  const u32 lo = (1u << s) - 1; if (a & 4) { if (n == 1) { if (a & 1) v = (v & (i32)((256u << s) - 1)) | (i32)(d << 24) >> (16 - s); else v = (v & ~(i32)(255u << s)) | (d & 255) << s; } else v = (v & lo) | (i32)(d << 16) >> (16 - s); } else if (n != 1 || !(a & 1)) v = (v & ~(i32)lo) | (d & lo); }
static u32 regRead(u32 a, u32 n) {
  if (a >= 0x2800 && a < 0x2818) { Voice &v = voice[g(0x280c) >> 8 & 63]; switch (a & ~1u) {
      case 0x2808: p(0x2808, (g(0x2808) & 0xe0ff) | 0x900); break; case 0x2810: { i32 e = v.env >> 16; p(0x2810, (e > 0x3bf ? 0x1fff : (u32)e & 0x1fff) | v.envState << 13 | (u32)v.looped << 15); if (n != 1 || a == 0x2811) v.looped = false; break; }
      case 0x2814: { u32 c = v.pos; if (v.loopEnd > v.loopStart && v.loopEnd > 3 && c > v.loopEnd - 3) c = v.loopEnd - 3; p(0x2814, c); } } }
  else if (a >= 0x4000 && a < 0x4580) { if (a & 2) return 0; u32 i = a - 0x4000 >> 3, w = a < 0x4500 ? (a < 0x4400 ? fx.temp[i] : fx.mems[i - 128]) : fx.mixs[i - 160]; w = a < 0x4500 ? (a & 4 ? w >> 8 & 0xffff : w & 255) : a & 4 ? w >> 4 & 0xffff : w & 15; return n == 1 ? (a & 1 ? w >> 8 : w & 255) : w; }
  return n == 1 ? reg[a] : g(a & ~1u); }
static i32 extra; // clock cycles granted to the driver when it interrupts the host
static void regWrite(u32 a, u32 v, u32 n) {
  if (a < 0x2000) { store(a, v, n); voice[a >> 7].written(a & 127, n); return; } if (a < 0x2800) { store(a, v, n); return; }
  if (a < 0x2818) { store(a, v, n); if ((a & ~1u) == 0x2804) { fx.mask = (8192 << (g(0x2804) >> 13 & 3)) - 1; fx.base = (g(0x2804) & 0xfff) * 2048 & RAMMASK; fx.dirty = true; fx.silent = false; } return; }
  if (a >= 0x3000) { if (a & 2) return; if (a >= 0x4000 && a < 0x4580) { fx.silent = false; u32 i = a - 0x4000 >> 3; if (a < 0x4500) part24(a < 0x4400 ? fx.temp[i] : fx.mems[i - 128], a, v, n, 8); else { fx.mixsZero = false; part24(fx.mixs[i - 160], a, v, n, 4); } return; } store(a, v, n); if (a >= PROG && a < 0x3c00) { fx.dirty = true; fx.silent = false; } else if (a >= EFREG && a < EFREG + 64) { fx.silent = false; efregZero = false; } return; }
  switch (a) { case SCIEB: p(a, v & 0x7ff); armLines(); return; case SCIPD: if (v & 32) p(a, g(a) | 32), armLines(); return; case 0x28a4: p(SCIPD, g(SCIPD) & ~v); armLines(); return;
    case MCIEB: p(a, v & 0x7ff); if (hostLines()) extra = 1; return; case MCIPD: if (v & 32) { p(a, g(a) | 32); if (hostLines()) extra = 1; } return; case 0x28bc: p(MCIPD, g(MCIPD) & ~v); hostLines(); return;
    case 0x2890: case 0x2894: case 0x2898: { store(a, v, n); auto &t = timer[a - 0x2890 >> 2]; u32 s = 1 << (g(a) >> 8 & 7); if (s != t.step) t.step = s, t.left = s; return; } case 0x288c: store(a, v, n); copyInside(); return; default: store(a, v, n); } }

// ---- the processor the driver runs on
u32 r[15], pc, spsr, N, Z, C, V; i32 clocks; static u32 mode, bank[4][8]; // banks: user, interrupt, fast interrupt, supervisor: r13, r14, spsr, r8..r12 (fast interrupt only)
static u32 bankOf(u32 m) { return m == 0x11 ? 2 : m == 0x12 ? 1 : m == 0x13 ? 3 : 0; }
u32 getCpsr() { return N << 31 | Z << 30 | C << 29 | V << 28 | (irqOn ? 0 : 0x80) | (fiqOn ? 0 : 0x40) | mode; }
static void flags(u32 v) { N = v >> 31; Z = v >> 30 & 1; C = v >> 29 & 1; V = v >> 28 & 1; irqOn = !(v & 0x80); fiqOn = !(v & 0x40); gate(); }
static void swapHigh() { for (u32 i = 0; i < 5; i++) { u32 t = r[8 + i]; r[8 + i] = bank[2][3 + i]; bank[2][3 + i] = t; } }
static void setMode(u32 m) { u32 o = bankOf(mode), k = bankOf(m); bank[o][0] = r[13]; bank[o][1] = r[14]; bank[o][2] = spsr; if (o == 2) swapHigh(); if (k == 2) swapHigh(); r[13] = bank[k][0]; r[14] = bank[k][1]; spsr = bank[k][2]; mode = m; }
static u32 mix(u32 o, u32 v, u32 f) { u32 m = (f & 1 ? 255 : 0) | (f & 2 ? 0xff00 : 0) | (f & 4 ? 0xff0000 : 0) | (f & 8 ? 0xff000000 : 0); return (o & ~m) | (v & m); }
void setCpsr(u32 v, u32 f) { v = mix(getCpsr(), v, mode > 0x10 ? f : f & 8) | 0x10; setMode(v & 31); flags(v); } void setSpsr(u32 v, u32 f) { if (mode > 0x10 && mode < 0x1f) spsr = mix(spsr, v, f); }
void returnFromException() { u32 v = spsr; setMode(v & 31); flags(v); } void enterInterrupt() { u32 v = getCpsr(), ret = pc + 4; setMode(0x11); spsr = v; r[14] = ret; irqOn = fiqOn = false; gate(); pc = 0x1c; }
u32 shiftBy(u32 t, u32 v, u32 n, u32 &c) { if (!n) return v; switch (t) { case 0: c = n < 33 ? v >> (32 - n) & 1 : 0; return n < 32 ? v << n : 0; case 1: c = n < 33 ? v >> (n - 1) & 1 : 0; return n < 32 ? v >> n : 0; case 2: if (n > 31) { c = v >> 31; return (i32)v >> 31; } c = (i32)v >> (n - 1) & 1; return (i32)v >> n; default: n &= 31; if (!n) { c = v >> 31; return v; } c = v >> (n - 1) & 1; return v >> n | v << (32 - n); } }
void mulTime(u32 m) { if ((i32)m < 0) m = ~m; clocks += m < 0x100 ? 2 : m < 0x10000 ? 3 : m < 0x1000000 ? 4 : 5; }
void unknown(u32 a) { js_log("sound driver: not an instruction", a, r[14], getCpsr()); running = false; clocks = 0; }
u32 rd32(u32 a) { a &= 0xffffff; if (a < 0x800000) { u32 v = *(u32 *)(RAM + (a & RAMMASK & ~3u)), s = (a & 3) * 8; return s ? v >> s | v << (32 - s) : v; } a &= 0x7fff; return a == 0x2d00 ? heldLevel : a == 0x2d04 ? 0 : regRead(a, 2); }
u32 rd8(u32 a) { a &= 0xffffff; if (a < 0x800000) return RAM[a & RAMMASK]; a &= 0x7fff; return a == 0x2d00 ? heldLevel & 255 : a == 0x2d04 ? 0 : regRead(a, 1); }
static void regFromDriver(u32 a, u32 v, u32 n) { if (a == 0x2d00) return; if (a == 0x2d04) { if (v & 1) { latched = false; latch(); gate(); } return; } extra = 0; regWrite(a, v, n); if (extra && clocks > -50) clocks = -50; }
void wr32(u32 a, u32 v) { a &= 0xffffff; if (a < 0x800000) ramPut(a, v, 4); else regFromDriver(a & 0x7fff, v & 0xffff, 2); } void wr8(u32 a, u32 v) { a &= 0xffffff; if (a < 0x800000) ramPut(a, v, 1); else regFromDriver(a & 0x7fff, v & 255, 1); }
static const u32 IDLE = 0xeafffffe; static void powerOn() { request = latched = false; level = heldLevel = 0; for (u32 &x : r) x = 0; for (auto &b : bank) for (u32 &x : b) x = 0; mode = 0x13; r[13] = 0x03007f00; bank[1][0] = 0x03007fa0; bank[3][0] = 0x03007fe0; spsr = pc = N = Z = C = V = 0; irqOn = true; fiqOn = false; gate(); }

static bool idle; static void start() { powerOn(); idle = *(u32 *)RAM == IDLE; } // the console's boot program leaves an endless loop in place of a driver

// ---- interface to the host
static i16 *const OUT = (i16 *)(HEAP + 0x1040000); enum { OUTN = 32768 }; // ring buffer of stereo samples
extern "C" { u32 soundPc() { return pc; } i32 soundClocks() { return clocks; } u32 soundSamples; u32 soundOut() { return (u32)OUT; } u32 soundIrq() { return hostIrq; } u32 soundRegs() { return (u32)reg; }
  u32 soundQuiet() { for (Voice &v : voice) v.upQuiet(); return (u32)quietAt; } } // where to write the list above; call it again afterwards
extern "C" void soundReset() { __builtin_memset(reg, 0, sizeof reg); __builtin_memset(voice, 0, sizeof voice); __builtin_memset(&fx, 0, sizeof fx); fx.mask = 0x7fff; fx.count = 1; fx.dirty = true; fx.mixsZero = true; activeMask = 0; efregZero = true; hostIrq = running = false; armReset = 0; clocks = 0; for (auto &t : timer) t = {1, 1};
  for (u32 i = 0; i < 64; i++) voice[i].base = i * 128; for (Voice &v : voice) { for (u32 a = 0; a < 0x80; a += 2) v.written(a, 2); v.stop(); } *(u32 *)RAM = IDLE; start(); running = true; p(SCIEB, 0x48); p(0x28a8, 0x18); p(0x28ac, 0x50); p(0x28b0, 8); soundSamples = 0; }
extern "C" u32 soundRead(u32 a, u32 n) { a &= 0x7fff; if (a == 0x2c00) return n == 1 ? armReset & 255 : armReset; if (a == 0x2c01) return armReset >> 8; return regRead(a, n == 1 ? 1 : 2); }
extern "C" void soundWrite(u32 a, u32 v, u32 n) { a &= 0x7fff; if (a == 0x2c00) { armReset = n == 1 ? (armReset & 0xff00) | (v & 1) : v & 0xff01; bool on = !(armReset & 1); if (on && !running) start(); running = on; return; } if (a == 0x2c01) { armReset = (armReset & 255) | (v & 255) << 8; return; } regWrite(a, n == 1 ? v & 255 : v & 0xffff, n == 1 ? 1 : 2); }
extern "C" void soundRun(u32 n) { while (n--) {
    if (running) { clocks -= 512; if (idle) { if (clocks < 0) clocks += ((-clocks + 8) / 9) * 9; } else if (clocks < 0) driverRun(); } ticks(); p(SCIPD, g(SCIPD) | 1024); p(MCIPD, g(MCIPD) | 1024);
    i32 l = 0, rr = 0;
    if (!fx.mixsZero) { __builtin_memset(fx.mixs, 0, sizeof fx.mixs); fx.mixsZero = true; }
    for (u64 am = activeMask; am; am &= am - 1) voice[__builtin_ctzll(am)].sample(l, rr);
    p(EXTS, 0); p(EXTS + 4, 0); effects();
    if (!efregZero) { for (u32 i = 0; i < 16; i++) { u32 w = g(0x2000 + i * 4), pan = w & 31; i32 s = mul((i16)g(EFREG + i * 4), VOLUME[w >> 8 & 15], 15), o = mul(s, VOLUME[15 - (pan & 15)], 15); if (pan & 16) l += s, rr += o; else l += o, rr += s; } }
    i16 *o = OUT + (soundSamples++ % OUTN) * 2;
    if (l | rr) {
      if (g(0x2800) >> 15) l = rr = l + rr >> 1; const i32 m = VOLUME[g(0x2800) & 15]; l = mul64(l, m, 15); rr = mul64(rr, m, 15); if (g(0x2800) >> 8 & 1) l >>= 2, rr >>= 2;
      o[0] = clamp(l, -32768, 32767); o[1] = clamp(rr, -32768, 32767);
    } else { o[0] = 0; o[1] = 0; }
    armLines(); hostLines(); } }
static FxStep fxSteps[128];
static FxMem fxMems[64];
static FxStep *fxStepBuf() { return fxSteps; }
static FxMem *fxMemBuf() { return fxMems; }
static void fxRebuild() {
  fx.dirty = false; fx.stopped = true; fx.silent = false; fxLastStep = 0; fxMemCount = 0;
  for (u32 s = 0; s < 128; s++) {
    u16 i0 = g(PROG + s * 16), i1 = g(PROG + s * 16 + 4), i2 = g(PROG + s * 16 + 8), i3 = g(PROG + s * 16 + 12);
    fxSteps[s] = {i0, i1, i2, i3};
    if (i0 | i1 | i2 | i3) {
      fx.stopped = false; fxLastStep = s;
      if ((s & 1) && (i2 & 0x6000)) {
        fxMems[fxMemCount++] = {(u8)(i3 >> 9 & 63), (u8)((i2 & 0x2000) != 0), (u8)((i2 & 0x4000) != 0), (u8)((i3 >> 8 & 1) | (i3 >> 6 & 2) | (i2 >> 13 & 4))};
      }
    }
  }
}
