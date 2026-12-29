// The little of the C++ standard library that firing-order.cpp needs, for WebAssembly without a runtime library.
// Memory comes from the arena of the motor that is being built (motor.cpp) and is given back with the whole arena.
#pragma once
typedef __SIZE_TYPE__ size_t; typedef unsigned char uint8_t; typedef int int32_t; typedef unsigned uint32_t; typedef unsigned long long uint64_t;
void *operator new(size_t n); void *operator new[](size_t n);
inline void *operator new(size_t, void *p) noexcept { return p; }
extern "C" { void *memset(void *, int, size_t); void *memcpy(void *, const void *, size_t); void *memmove(void *, const void *, size_t); }
namespace std {
// ---- mathematics: sine and cosine for the small angles used here, errors around the last digit of a double (the polynomials are the well-known ones of fdlibm)
inline double sqrt(double x) { return __builtin_sqrt(x); } inline double fabs(double x) { return __builtin_fabs(x); } inline double floor(double x) { return __builtin_floor(x); }
inline double round(double x) { return __builtin_copysign(__builtin_floor(__builtin_fabs(x) + 0.5), x); } inline double fmod(double x, double y) { return x - __builtin_trunc(x / y) * y; }
inline double wave(double x, int turn) { const double k = __builtin_floor(x * 0.63661977236758134308 + 0.5), r = (x - k * 1.57079632673412561417) - k * 6.07710050650619224932e-11, z = r * r; const int q = (int)k + turn;
  const double y = q & 1 ? 1 - 0.5 * z + z * z * (4.16666666666666019037e-02 + z * (-1.38888888888741095749e-03 + z * (2.48015872894767294178e-05 + z * (-2.75573143513906633035e-07 + z * (2.08757232129817482790e-09 + z * -1.13596475577881948265e-11)))))
                         : r + r * z * (-1.66666666666666324348e-01 + z * (8.33333333332248946124e-03 + z * (-1.98412698298579493134e-04 + z * (2.75573137070700676789e-06 + z * (-2.50507602534068634195e-08 + z * 1.58969099521155010221e-10)))));
  return q & 2 ? -y : y; }
inline double sin(double x) { return wave(x, 0); } inline double cos(double x) { return wave(x, 1); }
inline double exp(double x) { if (x < -708) return 0; if (x > 709) x = 709; const double k = __builtin_floor(x * 1.44269504088896338700 + 0.5), hi = x - k * 6.93147180369123816490e-01, lo = k * 1.90821492927058770002e-10, r = hi - lo, t = r * r;
  const double c = r - t * (1.66666666666666019037e-01 + t * (-2.77777777770155933842e-03 + t * (6.61375632143793436117e-05 + t * (-1.65339022054652515390e-06 + t * 4.13813679705723846039e-08))));
  return (1 - ((lo - r * c / (2 - c)) - hi)) * __builtin_bit_cast(double, (uint64_t)(1023 + (long long)k) << 52); }
inline double log(double x) { if (!(x > 0)) return -1e300; uint64_t b = __builtin_bit_cast(uint64_t, x); int k = 0; if (b < 1ull << 52) { b = __builtin_bit_cast(uint64_t, x * 18014398509481984.0); k = -54; }
  k += (int)(b >> 52) - 1023; double m = __builtin_bit_cast(double, (b & 0xfffffffffffffull) | 0x3ff0000000000000ull); if (m > 1.41421356237309504880) { m *= 0.5; k++; }
  const double f = m - 1, s = f / (2 + f), z = s * s, w = z * z, h = 0.5 * f * f, R = z * (6.666666666666735130e-01 + w * (2.857142874366239149e-01 + w * (1.818357216161805012e-01 + w * 1.479819860511658591e-01))) + w * (3.999999999940941908e-01 + w * (2.222219843214978396e-01 + w * 1.531383769920937332e-01));
  return k * 6.93147180369123816490e-01 - ((h - (s * (h + R) + k * 1.90821492927058770002e-10)) - f); }
inline double pow(double x, double y) { return y == 0 ? 1 : x == 1 ? 1 : x <= 0 ? 0 : exp(y * log(x)); } inline double cbrt(double x) { return x < 0 ? -pow(-x, 1.0 / 3) : pow(x, 1.0 / 3); }
inline double tanh(double x) { const double e = exp(-2 * fabs(x)); return __builtin_copysign((1 - e) / (1 + e), x); }
inline double atan(double x) { const double a = fabs(x); double base = 0, t = a; if (a > 2.414213562373095) { base = 1.57079632679489661923; t = -1 / a; } else if (a > 0.41421356237309503) { base = 0.78539816339744830962; t = (a - 1) / (a + 1); } const double z = t * t; double s = 0; for (int k = 21; k >= 0; k--) s = 1.0 / (2 * k + 1) - z * s; return __builtin_copysign(base + t * s, x); }
// ---- containers and the rest
template <class T> constexpr const T &max(const T &a, const T &b) { return a < b ? b : a; } template <class T> constexpr const T &min(const T &a, const T &b) { return b < a ? b : a; }
template <class T, size_t N> struct array { T v[N]; constexpr T &operator[](size_t i) { return v[i]; } constexpr const T &operator[](size_t i) const { return v[i]; } constexpr T *begin() { return v; } constexpr T *end() { return v + N; } };
template <class T> struct atomic { T v; atomic(T x = {}) : v(x) {} T load() const { return v; } void store(T x) { v = x; } T operator=(T x) { return v = x; } operator T() const { return v; } };
template <class E> class initializer_list { const E *p; size_t n; constexpr initializer_list(const E *a, size_t b) : p(a), n(b) {} public: constexpr initializer_list() : p(nullptr), n(0) {} constexpr size_t size() const { return n; } constexpr const E *begin() const { return p; } constexpr const E *end() const { return p + n; } };
template <class T> class vector { T *p = nullptr; size_t n = 0, room = 0;
  void grow(size_t want) { if (want <= room) return; size_t r = room * 2 > want ? room * 2 : want; T *q = (T *)operator new(r * sizeof(T)); for (size_t i = 0; i < n; i++) { new (q + i) T(p[i]); p[i].~T(); } p = q; room = r; }
public: vector() {} vector(initializer_list<T> l) { grow(l.size()); for (const T &x : l) new (p + n++) T(x); } vector(const vector &o) { *this = o; } ~vector() { clear(); }
  vector &operator=(const vector &o) { if (this == &o) return *this; clear(); grow(o.n); for (size_t i = 0; i < o.n; i++) new (p + n++) T(o.p[i]); return *this; }
  void clear() { while (n) p[--n].~T(); } void push_back(const T &x) { T y(x); grow(n + 1); new (p + n++) T(y); } void emplace_back() { grow(n + 1); new (p + n++) T(); } void resize(size_t k) { while (n > k) p[--n].~T(); grow(k); while (n < k) new (p + n++) T(); } void assign(size_t k, const T &x) { clear(); grow(k); while (n < k) new (p + n++) T(x); }
  T &operator[](size_t i) { return p[i]; } const T &operator[](size_t i) const { return p[i]; } T &at(size_t i) { return p[i < n ? i : 0]; } T &back() { return p[n - 1]; } const T &back() const { return p[n - 1]; } size_t size() const { return n; } bool empty() const { return !n; } T *begin() { return p; } T *end() { return p + n; } const T *begin() const { return p; } const T *end() const { return p + n; } };
struct string { const char *s; string(const char *t = "") : s(t) {} const char *c_str() const { return s; } };
template <class F> struct function; template <class R, class... A> struct function<R(A...)> { R (*f)(A...); template <class G> function(G g) : f(g) {} R operator()(A... a) const { return f(a...); } };
template <class T, class L> void sort(T *a, T *b, L less) { for (T *i = a; i < b; i++) for (T *j = i; j > a && less(*j, j[-1]); j--) { T t(*j); *j = j[-1]; j[-1] = t; } }
}
