// Makes small pictures four times larger with the neural network "realesr-general-x4v3" (Xintao Wang et al., Real-ESRGAN, BSD 3-Clause, see web/data/enlarge.LICENSE), and packs pictures for the graphics card (BC3).
// The network is 34 convolutions of 3 x 3 with 64 channels. They are worked out after Winograd, F(4x4, 3x3): that takes a quarter of the multiplications. Freestanding: no library, own memory.
#include <wasm_simd128.h>
typedef unsigned char u8; typedef unsigned short u16; typedef unsigned u32; typedef v128_t V;
#define EXPORT(n) extern "C" __attribute__((export_name(n)))
extern u8 __heap_base; static u32 top = 0;
extern "C" void *memset(void *d, int v, __SIZE_TYPE__ n) { return __builtin_memset(d, v, n); }
extern "C" void *memcpy(void *d, const void *s, __SIZE_TYPE__ n) { return __builtin_memcpy(d, s, n); }
EXPORT("alloc") void *alloc(u32 n) { if (!top) top = ((u32)&__heap_base + 63) & ~63u; u32 p = top; top = (top + n + 63) & ~63u; u32 have = __builtin_wasm_memory_size(0) << 16; if (top > have) __builtin_wasm_memory_grow(0, (top - have + 65535) >> 16); return (void *)p; }
EXPORT("mark") u32 mark() { return top; }
EXPORT("release") void release(u32 m) { top = m; }
#ifdef RELAXED
static inline V mad(V a, V b, V c) { return wasm_f32x4_relaxed_madd(a, b, c); } // a * b + c
#else
static inline V mad(V a, V b, V c) { return wasm_f32x4_add(wasm_f32x4_mul(a, b), c); }
#endif
#define LD(p) wasm_v128_load(p)
#define ST(p, v) wasm_v128_store(p, v)
#define ADD wasm_f32x4_add
#define SUB wasm_f32x4_sub
#define MUL wasm_f32x4_mul
#define K1(x) wasm_f32x4_const_splat(x)
static inline float absf(float x) { return __builtin_fabsf(x); }

// ---- the network
struct Conv { int ins, outs; float *w, *bias, *slope; }; // w: [36][panel of 8 out][in][8]
static Conv conv[40]; static int convs; static const int C = 64;
static float half(u16 h) { int e = h >> 10 & 31, m = h & 1023; float v = e ? (1 + m / 1024.0f) : m / 1024.0f; int k = e ? e - 15 : -14; float s = 1; while (k > 0) { s *= 2; k--; } while (k < 0) { s *= 0.5f; k++; } return h & 0x8000 ? -v * s : v * s; }
EXPORT("init") int init(const u16 *f, u32 n) {
  static const float G[6][3] = {{0.25f, 0, 0}, {-1 / 6.f, -1 / 6.f, -1 / 6.f}, {-1 / 6.f, 1 / 6.f, -1 / 6.f}, {1 / 24.f, 1 / 12.f, 1 / 6.f}, {1 / 24.f, -1 / 12.f, 1 / 6.f}, {0, 0, 1}};
  u32 at = 0; int ins = 3; for (convs = 0;; convs++) { bool last = n - at == 48 * C * 9 + 48; int outs = last ? 48 : C; Conv &c = conv[convs]; c.ins = ins == 3 ? 4 : ins; c.outs = outs; c.w = (float *)alloc(36 * c.ins * outs * 4); c.bias = (float *)alloc(outs * 4); c.slope = (float *)alloc(outs * 4); __builtin_memset(c.w, 0, 36 * c.ins * outs * 4);
    for (int o = 0; o < outs; o++) for (int i = 0; i < ins; i++) { float g[3][3], t[6][3]; for (int k = 0; k < 9; k++) g[k / 3][k % 3] = half(f[at + (o * ins + i) * 9 + k]); for (int a = 0; a < 6; a++) for (int b = 0; b < 3; b++) t[a][b] = G[a][0] * g[0][b] + G[a][1] * g[1][b] + G[a][2] * g[2][b]; for (int a = 0; a < 6; a++) for (int b = 0; b < 6; b++) c.w[(a * 6 + b) * c.ins * outs + (o >> 4) * c.ins * 16 + i * 16 + (o & 15)] = t[a][0] * G[b][0] + t[a][1] * G[b][1] + t[a][2] * G[b][2]; }
    at += outs * ins * 9; for (int o = 0; o < outs; o++) c.bias[o] = half(f[at + o]); at += outs; if (last) { for (int o = 0; o < outs; o++) c.slope[o] = 1; convs++; return at == n ? convs : -1; } for (int o = 0; o < outs; o++) c.slope[o] = half(f[at + o]); at += outs; ins = outs; if (convs > 38) return -2; } }
// rows of six values, as linear combinations: B for what goes in, A for what comes out
static inline void in6(V *d, int s) { V a = d[0], b = d[s], c = d[2 * s], e = d[3 * s], f = d[4 * s], g = d[5 * s]; V p = mad(c, K1(-4), f), q = mad(b, K1(-4), e), r = SUB(f, c), t = MUL(SUB(e, b), K1(2)); d[0] = mad(c, K1(-5), mad(a, K1(4), f)); d[s] = ADD(p, q); d[2 * s] = SUB(p, q); d[3 * s] = ADD(r, t); d[4 * s] = SUB(r, t); d[5 * s] = mad(e, K1(-5), mad(b, K1(4), g)); }
static inline void out4(const V *d, int s, V *o, int z) { V a = ADD(d[s], d[2 * s]), b = SUB(d[s], d[2 * s]), c = ADD(d[3 * s], d[4 * s]), e = SUB(d[3 * s], d[4 * s]); o[0] = ADD(d[0], ADD(a, c)); o[z] = mad(e, K1(2), b); o[2 * z] = mad(c, K1(4), a); o[3 * z] = ADD(d[5 * s], mad(e, K1(8), b)); }
// n tiles x ins numbers times a matrix; 4x16 microkernel with contiguous 16-output weight cache lines
static void multiply(const float *t, float *o, const float *w, int n, int ins, int outs) {
  for (int p = 0; p < outs; p += 16, w += ins * 16) {
    int i = 0;
    for (; i + 4 <= n; i += 4) {
      const float *a = t + i * ins, *b = a + ins, *c = b + ins, *d = c + ins, *k = w;
      V r0 = K1(0), r1 = r0, r2 = r0, r3 = r0, r4 = r0, r5 = r0, r6 = r0, r7 = r0;
      V r8 = r0, r9 = r0, r10 = r0, r11 = r0, r12 = r0, r13 = r0, r14 = r0, r15 = r0;
      for (int j = 0; j < ins; j += 4, k += 64) {
        V va = LD(a + j), vb = LD(b + j), vc = LD(c + j), vd = LD(d + j);
        #define STEP16(L) { \
          V x0 = LD(k + (L) * 16), y0 = LD(k + (L) * 16 + 4), x1 = LD(k + (L) * 16 + 8), y1 = LD(k + (L) * 16 + 12), s; \
          s = wasm_i32x4_shuffle(va, va, L, L, L, L); r0 = mad(x0, s, r0); r1 = mad(y0, s, r1); r2 = mad(x1, s, r2); r3 = mad(y1, s, r3); \
          s = wasm_i32x4_shuffle(vb, vb, L, L, L, L); r4 = mad(x0, s, r4); r5 = mad(y0, s, r5); r6 = mad(x1, s, r6); r7 = mad(y1, s, r7); \
          s = wasm_i32x4_shuffle(vc, vc, L, L, L, L); r8 = mad(x0, s, r8); r9 = mad(y0, s, r9); r10 = mad(x1, s, r10); r11 = mad(y1, s, r11); \
          s = wasm_i32x4_shuffle(vd, vd, L, L, L, L); r12 = mad(x0, s, r12); r13 = mad(y0, s, r13); r14 = mad(x1, s, r14); r15 = mad(y1, s, r15); \
        }
        STEP16(0); STEP16(1); STEP16(2); STEP16(3);
        #undef STEP16
      }
      float *q = o + i * outs + p;
      ST(q, r0); ST(q + 4, r1); ST(q + 8, r2); ST(q + 12, r3); q += outs;
      ST(q, r4); ST(q + 4, r5); ST(q + 8, r6); ST(q + 12, r7); q += outs;
      ST(q, r8); ST(q + 4, r9); ST(q + 8, r10); ST(q + 12, r11); q += outs;
      ST(q, r12); ST(q + 4, r13); ST(q + 8, r14); ST(q + 12, r15);
    }
    for (; i < n; i++) {
      const float *a = t + i * ins, *k = w;
      V r0 = K1(0), r1 = r0, r2 = r0, r3 = r0;
      for (int j = 0; j < ins; j++, k += 16) {
        V s = wasm_v128_load32_splat(a + j);
        r0 = mad(LD(k), s, r0); r1 = mad(LD(k + 4), s, r1); r2 = mad(LD(k + 8), s, r2); r3 = mad(LD(k + 12), s, r3);
      }
      float *q = o + i * outs + p; ST(q, r0); ST(q + 4, r1); ST(q + 8, r2); ST(q + 12, r3);
    }
  }
}
// one convolution over the whole field, in place. x: [h][w][64]; w and h: multiples of four. Batch up to STRIPS row-strips per weight pass to keep c.w in L2
static const int STRIPS = 2;
static float *above, *T, *O;
static void convolve(const Conv &c, float *x, int w, int h) {
  int n = w / 4, I = c.ins, U = c.outs, row = w * C; __builtin_memset(above, 0, row * 4);
  for (int y0 = 0; y0 < h; y0 += STRIPS * 4) {
    int strips = (h - y0) / 4; if (strips > STRIPS) strips = STRIPS;
    int N = strips * n;
    for (int st = 0; st < strips; st++) {
      int y = y0 + st * 4; const float *rows[6];
      for (int r = 0; r < 6; r++) { int q = y + r - 1; rows[r] = (st == 0 && r == 0) ? above : (q >= 0 && q < h ? x + q * row : 0); }
      bool fullY = rows[0] && rows[5];
      for (int t = 0; t < n; t++) {
        bool inner = fullY && t > 0 && t < n - 1;
        for (int k = 0; k < I; k += 4) {
          V d[36];
          if (inner) {
            int xOff = (t * 4 - 1) * C + k;
            for (int r = 0; r < 6; r++) { const float *rp = rows[r] + xOff; for (int s = 0; s < 6; s++) d[r * 6 + s] = LD(rp + s * C); }
          } else {
            for (int r = 0; r < 6; r++) for (int s = 0; s < 6; s++) { int q = t * 4 + s - 1; d[r * 6 + s] = rows[r] && q >= 0 && q < w ? LD(rows[r] + q * C + k) : K1(0); }
          }
          for (int r = 0; r < 6; r++) in6(d + r * 6, 1);
          for (int s = 0; s < 6; s++) in6(d + s, 6);
          float *tp = T + (st * n + t) * I + k; int step = N * I;
          for (int p = 0; p < 36; p++, tp += step) ST(tp, d[p]);
        }
      }
    }
    __builtin_memcpy(above, x + (y0 + strips * 4 - 1) * row, row * 4);
    for (int p = 0; p < 36; p++) multiply(T + p * N * I, O + p * N * U, c.w + p * I * U, N, I, U);
    for (int st = 0; st < strips; st++) {
      int y = y0 + st * 4;
      for (int t = 0; t < n; t++) for (int k = 0; k < U; k += 4) {
        V d[36], e[24], o[4], b = LD(c.bias + k), sl = LD(c.slope + k);
        const float *op = O + (st * n + t) * U + k; int step = N * U;
        for (int p = 0; p < 36; p++, op += step) d[p] = LD(op);
        for (int s = 0; s < 6; s++) out4(d + s, 6, e + s, 6);
        for (int r = 0; r < 4; r++) {
          out4(e + r * 6, 1, o, 1);
          for (int s = 0; s < 4; s++) { V v = ADD(o[s], b); ST(x + (y + r) * row + (t * 4 + s) * C + k, mad(wasm_f32x4_pmin(K1(0), v), sl, wasm_f32x4_pmax(K1(0), v))); }
        }
      }
    }
  }
}
static inline int at(int i, int n, int mode) { if (mode == 1) return i < 0 ? 0 : i >= n ? n - 1 : i; if (mode == 2) { int m = i & (2 * n - 1); return m < n ? m : 2 * n - 1 - m; } return i & (n - 1); }
static const int PAD = 12, BLOCK = 256;
// a piece of a picture. from: w x h, 4 bytes each; to: four times as large; what goes on beyond the edges: 0 repeats, 1 stays, 2 turns round. alpha: use the fourth byte instead of the colour, as grey
static void piece(const u8 *from, u8 *to, int w, int h, int mu, int mv, int x0, int y0, int bw, int bh, bool alpha) { int W = (bw + 2 * PAD + 3) & ~3, H = (bh + 2 * PAD + 3) & ~3; u32 m = mark(); float *x = (float *)alloc(W * H * C * 4), *base = (float *)alloc(W * H * 16); above = (float *)alloc(W * C * 4); T = (float *)alloc(36 * STRIPS * (W / 4) * C * 4); O = (float *)alloc(36 * STRIPS * (W / 4) * C * 4);
  for (int y = 0; y < H; y++) for (int i = 0; i < W; i++) { const u8 *p = from + (at(y0 + y - PAD, h, mv) * w + at(x0 + i - PAD, w, mu)) * 4; float *q = x + (y * W + i) * C, *b = base + (y * W + i) * 4; for (int k = 0; k < 3; k++) q[k] = b[k] = p[alpha ? 3 : k] / 255.0f; q[3] = 0; }
  for (int k = 0; k < convs; k++) convolve(conv[k], x, W, H);
  for (int y = 0; y < bh * 4; y++) for (int i = 0; i < bw * 4; i++) { int q = ((y >> 2) + PAD) * W + (i >> 2) + PAD, k = (y & 3) * 4 + (i & 3); u8 *o = to + (((y0 * 4 + y) * w * 4) + x0 * 4 + i) * 4; float v[3]; for (int j = 0; j < 3; j++) { float a = (base[q * 4 + j] + x[q * C + j * 16 + k]) * 255 + 0.5f; v[j] = a < 0 ? 0 : a > 255 ? 255 : a; } if (alpha) o[3] = (u8)((v[0] + v[1] + v[2]) / 3); else for (int j = 0; j < 3; j++) o[j] = (u8)v[j]; }
  release(m); }
EXPORT("enlarge") void enlarge(const u8 *from, u8 *to, int w, int h, int mu, int mv, int holes) { for (int y = 0; y < h; y += BLOCK) for (int x = 0; x < w; x += BLOCK) { int bw = w - x < BLOCK ? w - x : BLOCK, bh = h - y < BLOCK ? h - y : BLOCK; piece(from, to, w, h, mu, mv, x, y, bw, bh, false); if (holes) piece(from, to, w, h, mu, mv, x, y, bw, bh, true); } if (!holes) for (int i = 0; i < w * h * 16; i++) to[i * 4 + 3] = 255; }
// the same quickly, without the network: Catmull-Rom, kept between the neighbours
EXPORT("quick") void quick(const u8 *from, u8 *to, int w, int h, int mu, int mv) { for (int y = 0; y < h * 4; y++) { float fy = (y + 0.5f) / 4 - 0.5f; int iy = (int)(fy + 1) - 1; fy -= iy; float wy[4] = {((-0.5f * fy + 1) * fy - 0.5f) * fy, (1.5f * fy - 2.5f) * fy * fy + 1, ((-1.5f * fy + 2) * fy + 0.5f) * fy, (0.5f * fy - 0.5f) * fy * fy}; const u8 *r[4]; for (int k = 0; k < 4; k++) r[k] = from + at(iy + k - 1, h, mv) * w * 4;
    for (int x = 0; x < w * 4; x++) { float fx = (x + 0.5f) / 4 - 0.5f; int ix = (int)(fx + 1) - 1; fx -= ix; float wx[4] = {((-0.5f * fx + 1) * fx - 0.5f) * fx, (1.5f * fx - 2.5f) * fx * fx + 1, ((-1.5f * fx + 2) * fx + 0.5f) * fx, (0.5f * fx - 0.5f) * fx * fx}; V s = K1(0), lo = K1(255), hi = K1(0); for (int j = 0; j < 4; j++) { V t = K1(0); for (int i = 0; i < 4; i++) { V p = wasm_f32x4_convert_i32x4(wasm_u32x4_extend_low_u16x8(wasm_u16x8_extend_low_u8x16(wasm_v128_load32_zero(r[j] + at(ix + i - 1, w, mu) * 4)))); t = ADD(t, MUL(p, wasm_f32x4_splat(wx[i]))); if (i > 0 && i < 3 && j > 0 && j < 3) { lo = wasm_f32x4_min(lo, p); hi = wasm_f32x4_max(hi, p); } } s = ADD(s, MUL(t, wasm_f32x4_splat(wy[j]))); } V v = wasm_i32x4_trunc_sat_f32x4(ADD(wasm_f32x4_max(lo, wasm_f32x4_min(hi, s)), K1(0.5f))); u8 *o = to + (y * w * 4 + x) * 4; o[0] = wasm_i32x4_extract_lane(v, 0); o[1] = wasm_i32x4_extract_lane(v, 1); o[2] = wasm_i32x4_extract_lane(v, 2); o[3] = wasm_i32x4_extract_lane(v, 3); } } }

// ---- for the graphics card
// to another size, powers of two in each direction: smaller by averages, larger in straight lines (repeating at the edges)
EXPORT("resize") void resize(const u8 *a, int w, int h, u8 *b, int W, int H) { int sx = w > W ? w / W : 1, sy = h > H ? h / H : 1; for (int y = 0; y < H; y++) for (int x = 0; x < W; x++) { u32 s[4] = {0, 0, 0, 0}, n = 0; if (w >= W && h >= H) { for (int j = 0; j < sy; j++) for (int i = 0; i < sx; i++) { const u8 *p = a + ((y * sy + j) * w + x * sx + i) * 4; for (int k = 0; k < 4; k++) s[k] += p[k]; } n = sx * sy; } else { float fx = (x + 0.5f) * w / W - 0.5f, fy = (y + 0.5f) * h / H - 0.5f; int ix = (int)(fx + 1) - 1, iy = (int)(fy + 1) - 1; fx -= ix; fy -= iy; for (int j = 0; j < 2; j++) for (int i = 0; i < 2; i++) { const u8 *p = a + (((iy + j) & (h - 1)) * w + ((ix + i) & (w - 1))) * 4; int q = (int)((i ? fx : 1 - fx) * (j ? fy : 1 - fy) * 256 + 0.5f); for (int k = 0; k < 4; k++) s[k] += p[k] * q; n += q; } } for (int k = 0; k < 4; k++) b[(y * W + x) * 4 + k] = (u8)((s[k] + n / 2) / n); } }
static inline float root(float x) { return __builtin_sqrtf(x); }
// half as large; colours added up as light, weighted by how solid the points are
static void halve(const u8 *a, int w, int h, u8 *b) { int W = w > 1 ? w / 2 : 1, H = h > 1 ? h / 2 : 1; for (int y = 0; y < H; y++) for (int x = 0; x < W; x++) { float s[3] = {0, 0, 0}, n = 0, al = 0; for (int j = 0; j < 2; j++) for (int i = 0; i < 2; i++) { int q = (y * 2 + j) % h, p = (x * 2 + i) % w; const u8 *c = a + (q * w + p) * 4; float g = c[3] + 1.0f; for (int k = 0; k < 3; k++) s[k] += (float)c[k] * c[k] * g; n += g; al += c[3]; } u8 *o = b + (y * W + x) * 4; for (int k = 0; k < 3; k++) o[k] = (u8)(root(s[k] / n) + 0.5f); o[3] = (u8)(al / 4 + 0.5f); } }
static inline u32 to565(const float *c) { int r = (int)(c[0] * 31 / 255 + 0.5f), g = (int)(c[1] * 63 / 255 + 0.5f), b = (int)(c[2] * 31 / 255 + 0.5f); r = r < 0 ? 0 : r > 31 ? 31 : r; g = g < 0 ? 0 : g > 63 ? 63 : g; b = b < 0 ? 0 : b > 31 ? 31 : b; return r << 11 | g << 5 | b; }
static inline void from565(u32 v, float *c) { int r = v >> 11, g = v >> 5 & 63, b = v & 31; c[0] = (r << 3 | r >> 2); c[1] = (g << 2 | g >> 4); c[2] = (b << 3 | b >> 2); }
static float choose(const float p[16][3], u32 a, u32 b, u32 *bits) { float c[4][3], e = 0; from565(a, c[0]); from565(b, c[1]); for (int k = 0; k < 3; k++) { c[2][k] = (2 * c[0][k] + c[1][k]) / 3; c[3][k] = (c[0][k] + 2 * c[1][k]) / 3; } u32 o = 0; for (int i = 0; i < 16; i++) { float best = 1e9f; int at = 0; for (int k = 0; k < 4; k++) { float x = p[i][0] - c[k][0], y = p[i][1] - c[k][1], z = p[i][2] - c[k][2], d = x * x * 0.7f + y * y + z * z * 0.4f; if (d < best) { best = d; at = k; } } o |= at << i * 2; e += best; } *bits = o; return e; }
static void block(const u8 *a, int w, int h, int bx, int by, u8 *o) { float p[16][3], m[3] = {0, 0, 0}, lo = 255, hi = 0; u8 al[16]; for (int i = 0; i < 16; i++) { const u8 *c = a + (((by + (i >> 2)) % h) * w + (bx + (i & 3)) % w) * 4; for (int k = 0; k < 3; k++) { p[i][k] = c[k]; m[k] += c[k] / 16.0f; } al[i] = c[3]; if (al[i] < lo) lo = al[i]; if (al[i] > hi) hi = al[i]; }
  // solidity: eight steps between the least and the most
  o[0] = (u8)hi; o[1] = (u8)lo; unsigned long long ab = 0; if (hi > lo) for (int i = 0; i < 16; i++) { int q = (int)((hi - al[i]) * 7 / (hi - lo) + 0.5f); ab |= (unsigned long long)(q == 0 ? 0 : q == 7 ? 1 : q + 1) << i * 3; } for (int k = 0; k < 6; k++) o[2 + k] = (u8)(ab >> k * 8);
  // colour: a line through the 16 colours, then the two ends that fit best
  float c[6] = {0, 0, 0, 0, 0, 0}; for (int i = 0; i < 16; i++) { float x = p[i][0] - m[0], y = p[i][1] - m[1], z = p[i][2] - m[2]; c[0] += x * x; c[1] += x * y; c[2] += x * z; c[3] += y * y; c[4] += y * z; c[5] += z * z; } float v[3] = {0.6f, 1, 0.5f}; if (c[1] < 0 && c[0] > c[3]) v[1] = -1; for (int k = 0; k < 5; k++) { float x = v[0] * c[0] + v[1] * c[1] + v[2] * c[2], y = v[0] * c[1] + v[1] * c[3] + v[2] * c[4], z = v[0] * c[2] + v[1] * c[4] + v[2] * c[5], n = absf(x) > absf(y) ? absf(x) : absf(y); if (absf(z) > n) n = absf(z); if (n < 1e-4f) break; v[0] = x / n; v[1] = y / n; v[2] = z / n; }
  float l = v[0] * v[0] + v[1] * v[1] + v[2] * v[2], t0 = 1e9f, t1 = -1e9f; for (int i = 0; i < 16; i++) { float t = ((p[i][0] - m[0]) * v[0] + (p[i][1] - m[1]) * v[1] + (p[i][2] - m[2]) * v[2]) / l; if (t < t0) t0 = t; if (t > t1) t1 = t; } float in = (t1 - t0) / 24, A[3], B[3]; for (int k = 0; k < 3; k++) { A[k] = m[k] + v[k] * (t1 - in); B[k] = m[k] + v[k] * (t0 + in); }
  u32 a5 = to565(A), b5 = to565(B), bits = 0; float e = choose(p, a5, b5, &bits); for (int r = 0; r < 2 && e > 8; r++) { static const float wa[4] = {1, 0, 2 / 3.f, 1 / 3.f}; float aa = 0, ab2 = 0, bb = 0, x[3] = {0, 0, 0}, y[3] = {0, 0, 0}; for (int i = 0; i < 16; i++) { float s = wa[bits >> i * 2 & 3], t = 1 - s; aa += s * s; ab2 += s * t; bb += t * t; for (int k = 0; k < 3; k++) { x[k] += s * p[i][k]; y[k] += t * p[i][k]; } } float d = aa * bb - ab2 * ab2; if (absf(d) < 1e-3f) break; for (int k = 0; k < 3; k++) { A[k] = (x[k] * bb - y[k] * ab2) / d; B[k] = (y[k] * aa - x[k] * ab2) / d; } u32 na = to565(A), nb = to565(B), nbits; float ne = choose(p, na, nb, &nbits); if (ne >= e) break; e = ne; a5 = na; b5 = nb; bits = nbits; }
  o[8] = a5; o[9] = a5 >> 8; o[10] = b5; o[11] = b5 >> 8; for (int k = 0; k < 4; k++) o[12 + k] = bits >> k * 8; }
// all sizes of a picture, from w x h down to 1 x 1, one after the other. Returns the number of bytes. The picture is overwritten
EXPORT("pack") int pack(u8 *a, int w, int h, u8 *o) { u8 *from = o; for (;;) { for (int y = 0; y < h; y += 4) for (int x = 0; x < w; x += 4, o += 16) block(a, w, h, x, y, o); if (w == 1 && h == 1) break; halve(a, w, h, a); w = w > 1 ? w / 2 : 1; h = h > 1 ? h / 2 : 1; } return (int)(o - from); }
