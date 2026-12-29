// Runtime support for code recovered from the SH-4 binary: exact float semantics + memory access helpers.
#pragma once
typedef signed char s8, i8; typedef unsigned char u8; typedef short s16, i16; typedef unsigned short u16; typedef int i32; typedef unsigned u32; typedef long long i64; typedef unsigned long long u64;
#define FLT_MIN_N 1.17549435e-38f
// SH-4 single precision with FPSCR.DN=1, RM=nearest: IEEE ops, denormal results flushed to signed zero.
struct f32 {
  float v; f32() = default; constexpr f32(float x) : v(x) {} constexpr f32(double x) : v((float)x) {} template <class T> requires(__is_integral(T)) explicit f32(T x) : v((float)(i32)x) {}
  static inline float z(float x) { return __builtin_fabsf(x) < FLT_MIN_N ? __builtin_copysignf(0.0f, x) : x; }
  friend f32 operator+(f32 a, f32 b) { return z(a.v + b.v); } friend f32 operator-(f32 a, f32 b) { return z(a.v - b.v); } friend f32 operator*(f32 a, f32 b) { return z(a.v * b.v); } friend f32 operator/(f32 a, f32 b) { return z(a.v / b.v); }
  f32 &operator+=(f32 b) { return *this = *this + b; } f32 &operator-=(f32 b) { return *this = *this - b; } f32 &operator*=(f32 b) { return *this = *this * b; } f32 &operator/=(f32 b) { return *this = *this / b; }
  f32 operator-() const { return -v; }
  friend bool operator<(f32 a, f32 b) { return a.v < b.v; } friend bool operator>(f32 a, f32 b) { return a.v > b.v; } friend bool operator<=(f32 a, f32 b) { return a.v <= b.v; } friend bool operator>=(f32 a, f32 b) { return a.v >= b.v; } friend bool operator==(f32 a, f32 b) { return a.v == b.v; } friend bool operator!=(f32 a, f32 b) { return a.v != b.v; }
};
#define INF f32(__builtin_inff())
#define NAN_ f32(__builtin_nanf(""))
static inline f32 fsqrt(f32 a) { return f32(__builtin_sqrtf(a.v)); }
static inline f32 fabs(f32 a) { return f32(__builtin_fabsf(a.v)); }
static inline f32 fsrra(f32 a) { return f32(1.0f / __builtin_sqrtf(a.v)); }
f32 fma_exact(float a, float b, float c);
static inline f32 fma(f32 a, f32 b, f32 c) { return fma_exact(a.v, b.v, c.v); } // fused multiply-add: a*b+c with a single rounding
static inline f32 fipr(f32 a, f32 b, f32 c, f32 d, f32 e, f32 f, f32 g, f32 h) { return f32(f32::z((float)((double)a.v * e.v + (double)b.v * f.v + (double)c.v * g.v + (double)d.v * h.v))); }
static inline i32 ftoi(f32 a) { float x = a.v; if (x != x) return (i32)0x80000000; if (x >= 2147483648.0f) return 0x7fffffff; if (x < -2147483648.0f) return (i32)0x80000000; return (i32)x; }
static inline i32 f2i(f32 a) { return __builtin_bit_cast(i32, a.v); }
static inline i32 f2i(i32 a) { return a; }
static inline i32 f2i(float a) { return __builtin_bit_cast(i32, a); }
static inline f32 i2f(i32 a) { return f32(__builtin_bit_cast(float, a)); }
#define FB(x) f2i(f32(x))
extern "C" float sinTable[65536]; static inline float sinTab(u32 i) { return sinTable[i]; } // FSCA lookup table (bit-exact copy of the SH-4 table), filled in at start-up
static inline f32 fsin(i32 a) { return sinTab(a & 0xffff); } static inline f32 fcos(i32 a) { return sinTab((a + 0x4000) & 0xffff); }
// memory
// The engine heap is a 16 MB block; engine "addresses" keep the console's numbering (0x8cxxxxxx) so that every structure is byte-identical to the original.
#define HEAP 0x1000000u
#ifdef CHECKED
extern "C" void badAccess(u32 a); static inline u32 hp(u32 a) { u32 t = a >> 24; if (__builtin_expect(t >= 0xa0 && t != 0xac, 0)) { if (t >= 0xe0 && t < 0xe4) return HEAP + 0x1000000 + (a & 0x3f); if (t == 0xa4 || t == 0xa5) return HEAP + 0x3000000 + (a & 0x17fffff); if (a - 0xa0800000 < 0x200000) return HEAP + 0x1100000 + (a & 0x1fffff); if (a - 0xa05f0000 < 0x10000) return HEAP + 0x1400000 + (a & 0xffff); if (a - 0xa0700000 < 0x20000) return HEAP + 0x1410000 + (a & 0x1ffff); } if (__builtin_expect(t != 0x8c && t != 0x0c && t != 0xac, 0)) badAccess(a); return HEAP + (a & 0xffffff); }
#else
static inline u32 hp(u32 a) { return HEAP + (a & 0xffffff); }
#endif
// memory-mapped hardware registers
extern "C" u32 hwRead(u32 a, u32 sz); extern "C" void hwOut(u32 a, u32 v, u32 sz);
template <class T> struct HW { u32 a; HW(u32 a) : a(a) {} HW(const HW &) = default; void operator=(const HW &o) { *this = (i32)(T)o; } operator T() const { return (T)hwRead(a, sizeof(T)); } void operator=(i32 v) { hwOut(a, v, sizeof(T)); } };
static inline bool isReg(u32 a) { return a >= 0xff000000 || a - 0xa05f0000 < 0x10000 || a - 0xa0700000 < 0x20000 || a >> 16 == 0xffa0; }
template <class T> struct HD { u32 a; HD(u32 a) : a(a) {} HD(const HD &) = default; operator T() const; void operator=(i32 v); void operator=(const HD &o) { *this = (i32)(T)o; } void operator|=(i32 v) { *this = (i32)(T)*this | v; } void operator&=(i32 v) { *this = (i32)(T)*this & v; } void operator+=(i32 v) { *this = (i32)(T)*this + v; } };
template <class T> HD<T>::operator T() const { return isReg(a) ? (T)hwRead(a, sizeof(T)) : *(T *)hp(a); } template <class T> void HD<T>::operator=(i32 v) { if (isReg(a)) hwOut(a, v, sizeof(T)); else *(T *)hp(a) = v; } // address known only at run time: memory or a register
#define HI(...) hd_<i32>(__VA_ARGS__)
#define HU16(...) hd_<u16>(__VA_ARGS__)
#define HS16(...) hd_<s16>(__VA_ARGS__)
#define HU8(...) hd_<u8>(__VA_ARGS__)
#define HS8(...) hd_<s8>(__VA_ARGS__)
template <class T> static inline HD<T> hd_(u32 p, i32 o = 0) { return HD<T>(p + o); }
static inline f32 &F(u32 p, i32 o = 0) { return *(f32 *)hp(p + o); } static inline i32 &I(u32 p, i32 o = 0) { return *(i32 *)hp(p + o); }
static inline u16 &U16(u32 p, i32 o = 0) { return *(u16 *)hp(p + o); } static inline s16 &S16(u32 p, i32 o = 0) { return *(s16 *)hp(p + o); }
static inline u8 &U8(u32 p, i32 o = 0) { return *(u8 *)hp(p + o); } static inline s8 &S8(u32 p, i32 o = 0) { return *(s8 *)hp(p + o); }
// store-queue flush: 32 bytes written through the 0xe0000000 window go to the address selected by QACR0/1 (display lists, VRAM)
void sqFlush(u32 a); static inline void PREF(u32 a) { if (a >> 26 == 0x38) sqFlush(a); }
extern f32 XF[16];
static inline f32 xfrow(int i, f32 x, f32 y, f32 z, f32 w) { return f32(f32::z((float)((double)XF[i].v * x.v + (double)XF[i + 4].v * y.v + (double)XF[i + 8].v * z.v + (double)XF[i + 12].v * w.v))); }
#define ftrv0(x, y, z, w) xfrow(0, x, y, z, w)
#define ftrv1(x, y, z, w) xfrow(1, x, y, z, w)
#define ftrv2(x, y, z, w) xfrow(2, x, y, z, w)
#define ftrv3(x, y, z, w) xfrow(3, x, y, z, w)
extern u32 g_sp; struct Frame { u32 s; Frame(u32 n) : s(g_sp) { g_sp = g_sp - n; } ~Frame() { g_sp = s; } };
#define FRAME(n) Frame frame_(n); const i32 sp = (i32)g_sp
// stack arguments of variadic functions / by-value structs, kept in memory for the duration of the call
struct Va { Frame f; template <class... A> Va(A... a) : f(4 * sizeof...(a) + 4) { u32 p = g_sp; ((put(p, a), p += 4), ...); } static void put(u32 p, i32 v) { I(p) = v; } static void put(u32 p, f32 v) { F(p) = v; } operator i32() const { return (i32)g_sp; } };
#define va_(...) Va(__VA_ARGS__)
#define STR(a, s) (i32)(a)
static inline i32 shad(i32 n, i32 m) { return m >= 0 ? n << (m & 31) : (m & 31) ? n >> ((-m) & 31) : n >> 31; }
static inline i32 shld(i32 n, i32 m) { return m >= 0 ? n << (m & 31) : (m & 31) ? (i32)((u32)n >> ((-m) & 31)) : 0; }
static inline i32 rotl(i32 n, i32 k) { return (i32)((u32)n << k | (u32)n >> (32 - k)); }
static inline i32 swapb(i32 x) { return (x & 0xffff0000) | (x & 255) << 8 | ((x >> 8) & 255); }
static inline i32 mulhs(i32 a, i32 b) { return (i32)((i64)a * b >> 32); } static inline i32 mulhu(i32 a, i32 b) { return (i32)((u64)(u32)a * (u32)b >> 32); }
static inline i32 cmpstr(i32 a, i32 b) { i32 x = a ^ b; return !(x & 255) || !(x & 0xff00) || !(x & 0xff0000) || !(x & 0xff000000); }
static inline i32 carry(i32 a, i32 b, i32 t) { return ((u64)(u32)a + (u32)b + (u32)t) >> 32 != 0; } static inline i32 borrow(i32 a, i32 b, i32 t) { return (u64)(u32)a < (u64)(u32)b + (u32)t; }
extern "C" void undefinedUse(); 
// generic register-file calls (virtual dispatch, not yet re-implemented functions)
struct Regs { u32 r[16]; f32 fr[16]; }; void callAddr(u32 addr, Regs &g);
template <class T> struct Stk { T v; }; static inline Stk<i32> stk(i32 x) { return {x}; } static inline Stk<f32> stk(f32 x) { return {x}; } // argument passed on the stack
struct ArgPut { Regs &g; int ni = 4, nf = 4, ns = 0; template <class T> requires(__is_integral(T)) void put(T x) { g.r[ni++] = (i32)x; } void put(f32 x) { g.fr[nf++] = x; } template <class T> void put(HW<T> x) { put((T)x); } template <class T> void put(HD<T> x) { put((T)x); } void put(Stk<i32> x) { I(g.r[15], 4 * ns++) = x.v; } void put(Stk<f32> x) { F(g.r[15], 4 * ns++) = x.v; } };
template <class R> struct Ret { static R get(Regs &g) { return (R)g.r[0]; } }; template <> struct Ret<f32> { static f32 get(Regs &g) { return g.fr[0]; } }; template <> struct Ret<void> { static void get(Regs &) {} };
template <class R, class... A> R vcall(i32 target, A... a) { Frame f(64); Regs g; g.r[15] = g_sp; ArgPut p{g}; (p.put(a), ...); callAddr(target, g); return Ret<R>::get(g); }
