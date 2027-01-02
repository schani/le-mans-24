#pragma once
// Arithmetic of the simulation. Own sine, exponential and so on: every browser has its own, and the same input must give the same bits everywhere.
#include <stdint.h>
#include <stddef.h>
#include <wasm_simd128.h>
typedef double f64;
static constexpr f64 PI = 3.14159265358979323846, GRAVITY = 9.80665;
static inline f64 sqrt(f64 x) { return __builtin_sqrt(x); } static inline f64 abs(f64 x) { return __builtin_fabs(x); } static inline f64 floor(f64 x) { return __builtin_floor(x); } static inline f64 ceil(f64 x) { return __builtin_ceil(x); }
static inline f64 min(f64 a, f64 b) { return a < b ? a : b; } static inline f64 max(f64 a, f64 b) { return a > b ? a : b; } static inline f64 clamp(f64 x, f64 a, f64 b) { return x < a ? a : x > b ? b : x; } static inline f64 sign(f64 x) { return x < 0 ? -1 : 1; }
static inline f64 mix(f64 a, f64 b, f64 t) { return a + (b - a) * t; } static inline f64 smooth(f64 a, f64 b, f64 x) { const f64 t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); } static inline f64 sq(f64 x) { return x * x; }
// sine and cosine in one go: quarter turn taken off (in two parts), then the series
struct SinCos { f64 s, c; };
static inline f64 sin_poly(f64 r) { const f64 q = r * r; return r + r * q * (-1.6666666666666667e-1 + q * (8.3333333333333333e-3 + q * (-1.9841269841269841e-4 + q * (2.7557319223985891e-6 + q * (-2.5052108385441719e-8 + q * (1.6059043836821615e-10 - q * 7.6471637318198165e-13)))))); }
static inline f64 cos_poly(f64 r) { const f64 q = r * r; return 1 + q * (-0.5 + q * (4.1666666666666667e-2 + q * (-1.3888888888888889e-3 + q * (2.4801587301587302e-5 + q * (-2.7557319223985891e-7 + q * (2.0876756987868099e-9 + q * (-1.1470745597729725e-11 + q * 4.7794773323873853e-14))))))); }
static inline SinCos sincos(f64 x) { const f64 n = floor(x * (2 / PI) + 0.5), r = x - n * 1.5707963267341256 - n * 6.0771005065061922e-11;
  const f64 s = sin_poly(r), c = cos_poly(r);
  switch ((int64_t)n & 3) { case 0: return {s, c}; case 1: return {c, -s}; case 2: return {-s, -c}; default: return {-c, s}; } }
static inline f64 sin(f64 x) { const f64 n = floor(x * (2 / PI) + 0.5), r = x - n * 1.5707963267341256 - n * 6.0771005065061922e-11;
  const int q = (int)((int64_t)n & 3); const f64 v = (q & 1) ? cos_poly(r) : sin_poly(r); return (q & 2) ? -v : v; }
static inline f64 cos(f64 x) { const f64 n = floor(x * (2 / PI) + 0.5), r = x - n * 1.5707963267341256 - n * 6.0771005065061922e-11;
  const int q = (int)((int64_t)n & 3); const f64 v = (q & 1) ? sin_poly(r) : cos_poly(r); return (q == 1 || q == 2) ? -v : v; }
static inline f64 tan(f64 x) { const SinCos a = sincos(x); return a.s / a.c; }
static inline f64 atan(f64 x) { const bool minus = x < 0; if (minus) x = -x; const bool big = x > 1; if (big) x = 1 / x; const bool far = x > 0.2679491924311227; if (far) x = (x * 1.7320508075688773 - 1) / (x + 1.7320508075688773);
  const f64 q = x * x; f64 a = 0; for (int k = 23; k > 0; k -= 2) a = 1.0 / k - q * a; a *= x; if (far) a += PI / 6; if (big) a = PI / 2 - a; return minus ? -a : a; }
static inline f64 atan2(f64 y, f64 x) { if (x == 0 && y == 0) return 0; if (abs(x) >= abs(y)) { const f64 a = atan(y / x); return x > 0 ? a : y < 0 ? a - PI : a + PI; } const f64 a = atan(x / y); return y > 0 ? PI / 2 - a : -PI / 2 - a; }
static inline f64 asin(f64 x) { x = clamp(x, -1, 1); return atan2(x, sqrt((1 - x) * (1 + x))); } static inline f64 acos(f64 x) { x = clamp(x, -1, 1); return atan2(sqrt((1 - x) * (1 + x)), x); }
static inline f64 power2(f64 x, int n) { union { f64 d; int64_t i; } u; u.i = (int64_t)(n + 1023) << 52; return x * u.d; }
static inline f64 exp(f64 x) { if (x > 700) x = 700; if (x < -700) return 0; const f64 n = floor(x * 1.4426950408889634 + 0.5), r = x - n * 0.6931471805521448 - n * 7.8005210291298475e-12; f64 a = 1; for (int k = 13; k > 0; k--) a = 1 + r / k * a; return power2(a, (int)n); }
static inline f64 log(f64 x) { if (x <= 0) return -745; union { f64 d; int64_t i; } u; u.d = x; int n = (int)(u.i >> 52) - 1023; u.i = (u.i & 0xfffffffffffffLL) | 0x3ff0000000000000LL; f64 m = u.d; if (m > 1.4142135623730951) { m *= 0.5; n++; }
  const f64 s = (m - 1) / (m + 1), q = s * s; f64 a = 0; for (int k = 21; k > 0; k -= 2) a = 1.0 / k + q * a; return 2 * s * a + n * 0.6931471805599453; }
static inline f64 pow(f64 x, f64 y) { return x <= 0 ? 0 : exp(y * log(x)); } static inline f64 tanh(f64 x) { if (x > 20) return 1; if (x < -20) return -1; const f64 a = exp(2 * x); return (a - 1) / (a + 1); }
// 2-wide IEEE-754 bit-exact SIMD transcendentals (branchless f64x2)
struct SinCos2 { v128_t s, c; };
static inline SinCos2 sincos2(v128_t x) {
  const v128_t n = wasm_f64x2_floor(wasm_f64x2_add(wasm_f64x2_mul(x, wasm_f64x2_const_splat(2.0 / PI)), wasm_f64x2_const_splat(0.5)));
  const v128_t r = wasm_f64x2_sub(wasm_f64x2_sub(x, wasm_f64x2_mul(n, wasm_f64x2_const_splat(1.5707963267341256))), wasm_f64x2_mul(n, wasm_f64x2_const_splat(6.0771005065061922e-11)));
  const v128_t q = wasm_f64x2_mul(r, r);
  v128_t s = wasm_f64x2_sub(wasm_f64x2_const_splat(1.6059043836821615e-10), wasm_f64x2_mul(q, wasm_f64x2_const_splat(7.6471637318198165e-13)));
  s = wasm_f64x2_add(wasm_f64x2_const_splat(-2.5052108385441719e-8), wasm_f64x2_mul(q, s));
  s = wasm_f64x2_add(wasm_f64x2_const_splat(2.7557319223985891e-6), wasm_f64x2_mul(q, s));
  s = wasm_f64x2_add(wasm_f64x2_const_splat(-1.9841269841269841e-4), wasm_f64x2_mul(q, s));
  s = wasm_f64x2_add(wasm_f64x2_const_splat(8.3333333333333333e-3), wasm_f64x2_mul(q, s));
  s = wasm_f64x2_add(wasm_f64x2_const_splat(-1.6666666666666667e-1), wasm_f64x2_mul(q, s));
  s = wasm_f64x2_add(r, wasm_f64x2_mul(wasm_f64x2_mul(r, q), s));
  v128_t c = wasm_f64x2_add(wasm_f64x2_const_splat(-1.1470745597729725e-11), wasm_f64x2_mul(q, wasm_f64x2_const_splat(4.7794773323873853e-14)));
  c = wasm_f64x2_add(wasm_f64x2_const_splat(2.0876756987868099e-9), wasm_f64x2_mul(q, c));
  c = wasm_f64x2_add(wasm_f64x2_const_splat(-2.7557319223985891e-7), wasm_f64x2_mul(q, c));
  c = wasm_f64x2_add(wasm_f64x2_const_splat(2.4801587301587302e-5), wasm_f64x2_mul(q, c));
  c = wasm_f64x2_add(wasm_f64x2_const_splat(-1.3888888888888889e-3), wasm_f64x2_mul(q, c));
  c = wasm_f64x2_add(wasm_f64x2_const_splat(4.1666666666666667e-2), wasm_f64x2_mul(q, c));
  c = wasm_f64x2_add(wasm_f64x2_const_splat(-0.5), wasm_f64x2_mul(q, c));
  c = wasm_f64x2_add(wasm_f64x2_const_splat(1.0), wasm_f64x2_mul(q, c));
  const v128_t q64 = wasm_i64x2_extend_low_i32x4(wasm_i32x4_trunc_sat_f64x2_zero(n));
  const v128_t swap = wasm_i64x2_shr(wasm_i64x2_shl(q64, 63), 63);
  const v128_t sign_bit = wasm_i64x2_const_splat((int64_t)0x8000000000000000ULL);
  const v128_t neg_s = wasm_v128_and(wasm_i64x2_shl(q64, 62), sign_bit);
  const v128_t neg_c = wasm_i64x2_shl(wasm_v128_xor(q64, wasm_i64x2_shr(q64, 1)), 63);
  return {
    wasm_v128_xor(wasm_v128_bitselect(c, s, swap), neg_s),
    wasm_v128_xor(wasm_v128_bitselect(s, c, swap), neg_c)
  };
}
static inline v128_t atan2_x2(v128_t x) {
  const v128_t sign_bit = wasm_i64x2_const_splat((int64_t)0x8000000000000000ULL);
  const v128_t minus = wasm_f64x2_lt(x, wasm_f64x2_const_splat(0.0));
  x = wasm_v128_bitselect(wasm_f64x2_neg(x), x, minus);
  const v128_t one = wasm_f64x2_const_splat(1.0);
  const v128_t big = wasm_f64x2_gt(x, one);
  const bool any_big = wasm_v128_any_true(big);
  if (any_big) x = wasm_v128_bitselect(wasm_f64x2_div(one, x), x, big);
  const v128_t far = wasm_f64x2_gt(x, wasm_f64x2_const_splat(0.2679491924311227));
  const bool any_far = wasm_v128_any_true(far);
  if (any_far) {
    const v128_t s3 = wasm_f64x2_const_splat(1.7320508075688773);
    x = wasm_v128_bitselect(wasm_f64x2_div(wasm_f64x2_sub(wasm_f64x2_mul(x, s3), one), wasm_f64x2_add(x, s3)), x, far);
  }
  const v128_t q = wasm_f64x2_mul(x, x);
  v128_t a = wasm_f64x2_const_splat(0.0);
  for (int k = 23; k > 0; k -= 2) a = wasm_f64x2_sub(wasm_f64x2_splat(1.0 / k), wasm_f64x2_mul(q, a));
  a = wasm_f64x2_mul(a, x);
  if (any_far) a = wasm_v128_bitselect(wasm_f64x2_add(a, wasm_f64x2_const_splat(PI / 6.0)), a, far);
  if (any_big) a = wasm_v128_bitselect(wasm_f64x2_sub(wasm_f64x2_const_splat(PI / 2.0), a), a, big);
  return wasm_v128_xor(a, wasm_v128_and(minus, sign_bit));
}
static inline v128_t exp_x2(v128_t x) {
  const v128_t under = wasm_f64x2_lt(x, wasm_f64x2_const_splat(-700.0));
  const v128_t over = wasm_f64x2_gt(x, wasm_f64x2_const_splat(700.0));
  x = wasm_v128_bitselect(wasm_f64x2_const_splat(700.0), x, over);
  x = wasm_v128_bitselect(wasm_f64x2_const_splat(0.0), x, under);
  const v128_t n = wasm_f64x2_floor(wasm_f64x2_add(wasm_f64x2_mul(x, wasm_f64x2_const_splat(1.4426950408889634)), wasm_f64x2_const_splat(0.5)));
  const v128_t r = wasm_f64x2_sub(wasm_f64x2_sub(x, wasm_f64x2_mul(n, wasm_f64x2_const_splat(0.6931471805521448))), wasm_f64x2_mul(n, wasm_f64x2_const_splat(7.8005210291298475e-12)));
  const v128_t one = wasm_f64x2_const_splat(1.0);
  v128_t a = one;
  for (int k = 13; k > 0; k--) a = wasm_f64x2_add(one, wasm_f64x2_mul(wasm_f64x2_div(r, wasm_f64x2_splat((f64)k)), a));
  const v128_t p2 = wasm_i64x2_shl(wasm_i64x2_add(wasm_i64x2_extend_low_i32x4(wasm_i32x4_trunc_sat_f64x2_zero(n)), wasm_i64x2_const_splat(1023)), 52);
  return wasm_v128_bitselect(wasm_f64x2_const_splat(0.0), wasm_f64x2_mul(a, p2), under);
}
// Fast realistic-mode transcendentals (< 2e-14 error, division-free Estrin polynomials; Arcade keeps exact originals above)
static inline v128_t atan2_x2_fast(v128_t x) {
  const v128_t sign_bit = wasm_i64x2_const_splat((int64_t)0x8000000000000000ULL);
  const v128_t minus = wasm_f64x2_lt(x, wasm_f64x2_const_splat(0.0));
  x = wasm_v128_bitselect(wasm_f64x2_neg(x), x, minus);
  const v128_t one = wasm_f64x2_const_splat(1.0);
  const v128_t big = wasm_f64x2_gt(x, one);
  const bool any_big = wasm_v128_any_true(big);
  if (any_big) x = wasm_v128_bitselect(wasm_f64x2_div(one, x), x, big);
  const v128_t far = wasm_f64x2_gt(x, wasm_f64x2_const_splat(0.2679491924311227));
  const bool any_far = wasm_v128_any_true(far);
  if (any_far) {
    const v128_t s3 = wasm_f64x2_const_splat(1.7320508075688773);
    x = wasm_v128_bitselect(wasm_f64x2_div(wasm_f64x2_sub(wasm_f64x2_mul(x, s3), one), wasm_f64x2_add(x, s3)), x, far);
  }
  const v128_t q = wasm_f64x2_mul(x, x), q2 = wasm_f64x2_mul(q, q), q4 = wasm_f64x2_mul(q2, q2);
  const v128_t p0 = wasm_f64x2_add(wasm_f64x2_const_splat(0.99999999999993539), wasm_f64x2_mul(q, wasm_f64x2_const_splat(-0.33333333324523801)));
  const v128_t p1 = wasm_f64x2_add(wasm_f64x2_const_splat(0.19999998030461053), wasm_f64x2_mul(q, wasm_f64x2_const_splat(-0.14285548626168010)));
  const v128_t p2 = wasm_f64x2_add(wasm_f64x2_const_splat(0.11104442572811381), wasm_f64x2_mul(q, wasm_f64x2_const_splat(-0.089518046118699471)));
  const v128_t p3 = wasm_f64x2_add(p2, wasm_f64x2_mul(q2, wasm_f64x2_const_splat(0.062203255575709104)));
  v128_t a = wasm_f64x2_mul(x, wasm_f64x2_add(wasm_f64x2_add(p0, wasm_f64x2_mul(q2, p1)), wasm_f64x2_mul(q4, p3)));
  if (any_far) a = wasm_v128_bitselect(wasm_f64x2_add(a, wasm_f64x2_const_splat(PI / 6.0)), a, far);
  if (any_big) a = wasm_v128_bitselect(wasm_f64x2_sub(wasm_f64x2_const_splat(PI / 2.0), a), a, big);
  return wasm_v128_xor(a, wasm_v128_and(minus, sign_bit));
}
static inline f64 atan_fast(f64 x) {
  const bool minus = x < 0; if (minus) x = -x;
  const bool big = x > 1; if (big) x = 1 / x;
  const bool far = x > 0.2679491924311227;
  if (far) x = (x * 1.7320508075688773 - 1) / (x + 1.7320508075688773);
  const f64 q = x * x, q2 = q * q, q4 = q2 * q2;
  const f64 p0 = 0.99999999999993539 + q * -0.33333333324523801;
  const f64 p1 = 0.19999998030461053 + q * -0.14285548626168010;
  const f64 p2 = 0.11104442572811381 + q * -0.089518046118699471;
  f64 a = x * ((p0 + q2 * p1) + q4 * (p2 + q2 * 0.062203255575709104));
  if (far) a += PI / 6;
  if (big) a = PI / 2 - a;
  return minus ? -a : a;
}
static inline v128_t exp_x2_fast(v128_t x) {
  const v128_t under = wasm_f64x2_lt(x, wasm_f64x2_const_splat(-700.0));
  const v128_t over = wasm_f64x2_gt(x, wasm_f64x2_const_splat(700.0));
  x = wasm_v128_bitselect(wasm_f64x2_const_splat(700.0), x, over);
  x = wasm_v128_bitselect(wasm_f64x2_const_splat(0.0), x, under);
  const v128_t n = wasm_f64x2_floor(wasm_f64x2_add(wasm_f64x2_mul(x, wasm_f64x2_const_splat(1.4426950408889634)), wasm_f64x2_const_splat(0.5)));
  const v128_t r = wasm_f64x2_sub(wasm_f64x2_sub(x, wasm_f64x2_mul(n, wasm_f64x2_const_splat(0.6931471805521448))), wasm_f64x2_mul(n, wasm_f64x2_const_splat(7.8005210291298475e-12)));
  const v128_t r2 = wasm_f64x2_mul(r, r), r4 = wasm_f64x2_mul(r2, r2), r8 = wasm_f64x2_mul(r4, r4);
  const v128_t p0 = wasm_f64x2_add(wasm_f64x2_const_splat(1.0), r);
  const v128_t p1 = wasm_f64x2_add(wasm_f64x2_const_splat(0.5), wasm_f64x2_mul(r, wasm_f64x2_const_splat(1.0 / 6.0)));
  const v128_t p2 = wasm_f64x2_add(wasm_f64x2_const_splat(1.0 / 24.0), wasm_f64x2_mul(r, wasm_f64x2_const_splat(1.0 / 120.0)));
  const v128_t p3 = wasm_f64x2_add(wasm_f64x2_const_splat(1.0 / 720.0), wasm_f64x2_mul(r, wasm_f64x2_const_splat(1.0 / 5040.0)));
  const v128_t p4 = wasm_f64x2_add(wasm_f64x2_const_splat(1.0 / 40320.0), wasm_f64x2_mul(r, wasm_f64x2_const_splat(1.0 / 362880.0)));
  const v128_t p5 = wasm_f64x2_add(wasm_f64x2_const_splat(1.0 / 3628800.0), wasm_f64x2_mul(r, wasm_f64x2_const_splat(1.0 / 39916800.0)));
  const v128_t a = wasm_f64x2_add(
                   wasm_f64x2_add(wasm_f64x2_add(p0, wasm_f64x2_mul(r2, p1)),
                                  wasm_f64x2_mul(r4, wasm_f64x2_add(p2, wasm_f64x2_mul(r2, p3)))),
                   wasm_f64x2_mul(r8, wasm_f64x2_add(p4, wasm_f64x2_mul(r2, p5))));
  const v128_t p2s = wasm_i64x2_shl(wasm_i64x2_add(wasm_i64x2_extend_low_i32x4(wasm_i32x4_trunc_sat_f64x2_zero(n)), wasm_i64x2_const_splat(1023)), 52);
  return wasm_v128_bitselect(wasm_f64x2_const_splat(0.0), wasm_f64x2_mul(a, p2s), under);
}
static inline f64 exp_fast(f64 x) {
  if (x > 700) x = 700; if (x < -700) return 0;
  const f64 n = floor(x * 1.4426950408889634 + 0.5), r = x - n * 0.6931471805521448 - n * 7.8005210291298475e-12;
  const f64 r2 = r * r, r4 = r2 * r2, r8 = r4 * r4;
  const f64 a = (1.0 + r + r2 * (0.5 + r * (1.0 / 6.0)))
              + r4 * ((1.0 / 24.0 + r * (1.0 / 120.0)) + r2 * (1.0 / 720.0 + r * (1.0 / 5040.0)))
              + r8 * ((1.0 / 40320.0 + r * (1.0 / 362880.0)) + r2 * (1.0 / 3628800.0 + r * (1.0 / 39916800.0)));
  return power2(a, (int)n);
}
static inline SinCos2 sincos2_iso(v128_t x) {
  const v128_t n = wasm_f64x2_floor(wasm_f64x2_add(wasm_f64x2_mul(x, wasm_f64x2_const_splat(2.0 / PI)), wasm_f64x2_const_splat(0.5)));
  const v128_t r = wasm_f64x2_sub(x, wasm_f64x2_mul(n, wasm_f64x2_const_splat(1.5707963267948966)));
  const v128_t q = wasm_f64x2_mul(r, r), q2 = wasm_f64x2_mul(q, q);
  const v128_t s0 = wasm_f64x2_add(wasm_f64x2_const_splat(-1.6666666666666667e-1), wasm_f64x2_mul(q, wasm_f64x2_const_splat(8.3333333333333333e-3)));
  const v128_t s1 = wasm_f64x2_add(wasm_f64x2_const_splat(-1.9841269841269841e-4), wasm_f64x2_mul(q, wasm_f64x2_const_splat(2.7557319223985891e-6)));
  const v128_t s = wasm_f64x2_add(r, wasm_f64x2_mul(wasm_f64x2_mul(r, q), wasm_f64x2_add(s0, wasm_f64x2_mul(q2, s1))));
  const v128_t c0 = wasm_f64x2_add(wasm_f64x2_const_splat(1.0), wasm_f64x2_mul(q, wasm_f64x2_const_splat(-0.5)));
  const v128_t c1 = wasm_f64x2_add(wasm_f64x2_const_splat(4.1666666666666667e-2), wasm_f64x2_mul(q, wasm_f64x2_const_splat(-1.3888888888888889e-3)));
  const v128_t c = wasm_f64x2_add(c0, wasm_f64x2_mul(q2, wasm_f64x2_add(c1, wasm_f64x2_mul(q2, wasm_f64x2_const_splat(2.4801587301587302e-5)))));
  const v128_t q64 = wasm_i64x2_extend_low_i32x4(wasm_i32x4_trunc_sat_f64x2_zero(n));
  const v128_t swap = wasm_i64x2_shr(wasm_i64x2_shl(q64, 63), 63);
  const v128_t sign_bit = wasm_i64x2_const_splat((int64_t)0x8000000000000000ULL);
  const v128_t neg_s = wasm_v128_and(wasm_i64x2_shl(q64, 62), sign_bit);
  const v128_t neg_c = wasm_i64x2_shl(wasm_v128_xor(q64, wasm_i64x2_shr(q64, 1)), 63);
  return {
    wasm_v128_xor(wasm_v128_bitselect(c, s, swap), neg_s),
    wasm_v128_xor(wasm_v128_bitselect(s, c, swap), neg_c)
  };
}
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
