#pragma once
// Arithmetic of the simulation. Own sine, exponential and so on: every browser has its own, and the same input must give the same bits everywhere.
#include <stdint.h>
#include <stddef.h>
typedef double f64;
static constexpr f64 PI = 3.14159265358979323846, GRAVITY = 9.80665;
static inline f64 sqrt(f64 x) { return __builtin_sqrt(x); } static inline f64 abs(f64 x) { return __builtin_fabs(x); } static inline f64 floor(f64 x) { return __builtin_floor(x); } static inline f64 ceil(f64 x) { return __builtin_ceil(x); }
static inline f64 min(f64 a, f64 b) { return a < b ? a : b; } static inline f64 max(f64 a, f64 b) { return a > b ? a : b; } static inline f64 clamp(f64 x, f64 a, f64 b) { return x < a ? a : x > b ? b : x; } static inline f64 sign(f64 x) { return x < 0 ? -1 : 1; }
static inline f64 mix(f64 a, f64 b, f64 t) { return a + (b - a) * t; } static inline f64 smooth(f64 a, f64 b, f64 x) { const f64 t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); } static inline f64 sq(f64 x) { return x * x; }
// sine and cosine in one go: quarter turn taken off (in two parts), then the series
struct SinCos { f64 s, c; };
static inline SinCos sincos(f64 x) { const f64 n = floor(x * (2 / PI) + 0.5), r = x - n * 1.5707963267341256 - n * 6.0771005065061922e-11, q = r * r;
  const f64 s = r + r * q * (-1.6666666666666667e-1 + q * (8.3333333333333333e-3 + q * (-1.9841269841269841e-4 + q * (2.7557319223985891e-6 + q * (-2.5052108385441719e-8 + q * (1.6059043836821615e-10 - q * 7.6471637318198165e-13))))));
  const f64 c = 1 + q * (-0.5 + q * (4.1666666666666667e-2 + q * (-1.3888888888888889e-3 + q * (2.4801587301587302e-5 + q * (-2.7557319223985891e-7 + q * (2.0876756987868099e-9 + q * (-1.1470745597729725e-11 + q * 4.7794773323873853e-14)))))));
  switch ((int64_t)n & 3) { case 0: return {s, c}; case 1: return {c, -s}; case 2: return {-s, -c}; default: return {-c, s}; } }
static inline f64 sin(f64 x) { return sincos(x).s; } static inline f64 cos(f64 x) { return sincos(x).c; } static inline f64 tan(f64 x) { const SinCos a = sincos(x); return a.s / a.c; }
static inline f64 atan(f64 x) { const bool minus = x < 0; if (minus) x = -x; const bool big = x > 1; if (big) x = 1 / x; const bool far = x > 0.2679491924311227; if (far) x = (x * 1.7320508075688773 - 1) / (x + 1.7320508075688773);
  const f64 q = x * x; f64 a = 0; for (int k = 23; k > 0; k -= 2) a = 1.0 / k - q * a; a *= x; if (far) a += PI / 6; if (big) a = PI / 2 - a; return minus ? -a : a; }
static inline f64 atan2(f64 y, f64 x) { if (x == 0 && y == 0) return 0; if (abs(x) >= abs(y)) { const f64 a = atan(y / x); return x > 0 ? a : y < 0 ? a - PI : a + PI; } const f64 a = atan(x / y); return y > 0 ? PI / 2 - a : -PI / 2 - a; }
static inline f64 asin(f64 x) { x = clamp(x, -1, 1); return atan2(x, sqrt((1 - x) * (1 + x))); } static inline f64 acos(f64 x) { x = clamp(x, -1, 1); return atan2(sqrt((1 - x) * (1 + x)), x); }
static inline f64 power2(f64 x, int n) { union { f64 d; int64_t i; } u; u.i = (int64_t)(n + 1023) << 52; return x * u.d; }
static inline f64 exp(f64 x) { if (x > 700) x = 700; if (x < -700) return 0; const f64 n = floor(x * 1.4426950408889634 + 0.5), r = x - n * 0.6931471805521448 - n * 7.8005210291298475e-12; f64 a = 1; for (int k = 13; k > 0; k--) a = 1 + r / k * a; return power2(a, (int)n); }
static inline f64 log(f64 x) { if (x <= 0) return -745; union { f64 d; int64_t i; } u; u.d = x; int n = (int)(u.i >> 52) - 1023; u.i = (u.i & 0xfffffffffffffLL) | 0x3ff0000000000000LL; f64 m = u.d; if (m > 1.4142135623730951) { m *= 0.5; n++; }
  const f64 s = (m - 1) / (m + 1), q = s * s; f64 a = 0; for (int k = 21; k > 0; k -= 2) a = 1.0 / k + q * a; return 2 * s * a + n * 0.6931471805599453; }
static inline f64 pow(f64 x, f64 y) { return x <= 0 ? 0 : exp(y * log(x)); } static inline f64 tanh(f64 x) { if (x > 20) return 1; if (x < -20) return -1; const f64 a = exp(2 * x); return (a - 1) / (a + 1); }
// vectors
struct V3 { f64 x = 0, y = 0, z = 0; };
static inline V3 operator+(V3 a, V3 b) { return {a.x + b.x, a.y + b.y, a.z + b.z}; } static inline V3 operator-(V3 a, V3 b) { return {a.x - b.x, a.y - b.y, a.z - b.z}; } static inline V3 operator-(V3 a) { return {-a.x, -a.y, -a.z}; } static inline V3 operator*(V3 a, f64 k) { return {a.x * k, a.y * k, a.z * k}; } static inline V3 operator*(f64 k, V3 a) { return a * k; }
static inline V3 &operator+=(V3 &a, V3 b) { a = a + b; return a; } static inline V3 &operator-=(V3 &a, V3 b) { a = a - b; return a; }
static inline f64 dot(V3 a, V3 b) { return a.x * b.x + a.y * b.y + a.z * b.z; } static inline V3 cross(V3 a, V3 b) { return {a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x}; } static inline V3 each(V3 a, V3 b) { return {a.x * b.x, a.y * b.y, a.z * b.z}; }
static inline f64 length(V3 a) { return sqrt(dot(a, a)); } static inline V3 unit(V3 a) { const f64 l = length(a); return l > 1e-12 ? a * (1 / l) : V3{0, 0, 1}; }
// turns: from the car's axes to the world's
struct Q { f64 w = 1, x = 0, y = 0, z = 0; };
static inline Q operator*(Q a, Q b) { return {a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z, a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y, a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x, a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w}; }
static inline Q unit(Q q) { const f64 k = 1 / sqrt(q.w * q.w + q.x * q.x + q.y * q.y + q.z * q.z); return {q.w * k, q.x * k, q.y * k, q.z * k}; }
static inline Q turn(V3 a) { const f64 t = length(a); if (t < 1e-9) return unit(Q{1, a.x / 2, a.y / 2, a.z / 2}); const SinCos h = sincos(t / 2); return {h.c, a.x * h.s / t, a.y * h.s / t, a.z * h.s / t}; } // by |a| about a
struct M3 { V3 x, y, z; }; // the car's axes in the world: forward, left, up
static inline M3 axes(Q q) { const f64 xx = q.x * q.x, yy = q.y * q.y, zz = q.z * q.z, xy = q.x * q.y, xz = q.x * q.z, yz = q.y * q.z, wx = q.w * q.x, wy = q.w * q.y, wz = q.w * q.z; return {{1 - 2 * (yy + zz), 2 * (xy + wz), 2 * (xz - wy)}, {2 * (xy - wz), 1 - 2 * (xx + zz), 2 * (yz + wx)}, {2 * (xz + wy), 2 * (yz - wx), 1 - 2 * (xx + yy)}}; }
static inline V3 out(const M3 &m, V3 a) { return m.x * a.x + m.y * a.y + m.z * a.z; } static inline V3 in(const M3 &m, V3 a) { return {dot(m.x, a), dot(m.y, a), dot(m.z, a)}; } // car to world, world to car
