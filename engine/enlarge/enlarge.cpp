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
// the same quickly, without the network: separable 4x Catmull-Rom, kept between the 2x2 inner neighbours
static inline V loadPx(const u8 *p) { return wasm_f32x4_convert_i32x4(wasm_u32x4_extend_low_u16x8(wasm_u16x8_extend_low_u8x16(wasm_v128_load32_zero(p)))); }
static inline void storePx(u8 *o, V v) { V i = wasm_i32x4_trunc_sat_f32x4(ADD(v, K1(0.5f))); V p16 = wasm_u16x8_narrow_i32x4(i, i); V p8 = wasm_u8x16_narrow_i16x8(p16, p16); wasm_v128_store32_lane(o, p8, 0); }
static constexpr float cr(int k, float f) { return k == 0 ? ((-0.5f * f + 1) * f - 0.5f) * f : k == 1 ? (1.5f * f - 2.5f) * f * f + 1 : k == 2 ? ((-1.5f * f + 2) * f + 0.5f) * f : (0.5f * f - 0.5f) * f * f; }
static constexpr float CW[4][4] = {
  {cr(0, 0.125f), cr(1, 0.125f), cr(2, 0.125f), cr(3, 0.125f)},
  {cr(0, 0.375f), cr(1, 0.375f), cr(2, 0.375f), cr(3, 0.375f)},
  {cr(0, 0.625f), cr(1, 0.625f), cr(2, 0.625f), cr(3, 0.625f)},
  {cr(0, 0.875f), cr(1, 0.875f), cr(2, 0.875f), cr(3, 0.875f)}
};
static void hpass(const u8 *row, V *dst, V *lo, V *hi, int w, int mu) {
  const V w00 = K1(CW[0][0]), w01 = K1(CW[0][1]), w02 = K1(CW[0][2]), w03 = K1(CW[0][3]);
  const V w10 = K1(CW[1][0]), w11 = K1(CW[1][1]), w12 = K1(CW[1][2]), w13 = K1(CW[1][3]);
  const V w20 = K1(CW[2][0]), w21 = K1(CW[2][1]), w22 = K1(CW[2][2]), w23 = K1(CW[2][3]);
  const V w30 = K1(CW[3][0]), w31 = K1(CW[3][1]), w32 = K1(CW[3][2]), w33 = K1(CW[3][3]);
  // ix = -1 gives output x = 0, 1 (f = 0.625, 0.875)
  V p0 = loadPx(row + at(-2, w, mu) * 4), p1 = loadPx(row + at(-1, w, mu) * 4), p2 = loadPx(row), p3 = loadPx(row + at(1, w, mu) * 4);
  lo[0] = wasm_f32x4_pmin(p1, p2); hi[0] = wasm_f32x4_pmax(p1, p2);
  dst[0] = mad(p3, w23, mad(p2, w22, mad(p1, w21, MUL(p0, w20))));
  dst[1] = mad(p3, w33, mad(p2, w32, mad(p1, w31, MUL(p0, w30))));
  for (int ix = 0; ix < w; ix++) {
    p0 = p1; p1 = p2; p2 = p3;
    p3 = loadPx(row + (ix + 2 < w ? ix + 2 : at(ix + 2, w, mu)) * 4);
    lo[ix + 1] = wasm_f32x4_pmin(p1, p2); hi[ix + 1] = wasm_f32x4_pmax(p1, p2);
    int x = ix * 4 + 2;
    dst[x]     = mad(p3, w03, mad(p2, w02, mad(p1, w01, MUL(p0, w00))));
    dst[x + 1] = mad(p3, w13, mad(p2, w12, mad(p1, w11, MUL(p0, w10))));
    if (ix + 1 < w) {
      dst[x + 2] = mad(p3, w23, mad(p2, w22, mad(p1, w21, MUL(p0, w20))));
      dst[x + 3] = mad(p3, w33, mad(p2, w32, mad(p1, w31, MUL(p0, w30))));
    }
  }
}
EXPORT("quick") void quick(const u8 *from, u8 *to, int w, int h, int mu, int mv) {
  u32 m = mark(); int W4 = w * 4, mN = w + 1;
  V *hr[4], *loR[4], *hiR[4];
  for (int k = 0; k < 4; k++) { hr[k] = (V *)alloc(W4 * 16); loR[k] = (V *)alloc(mN * 16); hiR[k] = (V *)alloc(mN * 16); }
  for (int k = 0; k < 4; k++) hpass(from + at(k - 2, h, mv) * w * 4, hr[k], loR[k], hiR[k], w, mu);
  auto emitRow = [&](int y, int fi, const V *h0, const V *h1, const V *h2, const V *h3, const V *l1, const V *l2, const V *u1, const V *u2) {
    V w0 = wasm_f32x4_splat(CW[fi][0]), w1 = wasm_f32x4_splat(CW[fi][1]), w2 = wasm_f32x4_splat(CW[fi][2]), w3 = wasm_f32x4_splat(CW[fi][3]);
    u8 *out = to + y * W4 * 4;
    { V lo = wasm_f32x4_pmin(l1[0], l2[0]), hi = wasm_f32x4_pmax(u1[0], u2[0]);
      for (int x = 0; x < 2; x++) { V s = mad(h3[x], w3, mad(h2[x], w2, mad(h1[x], w1, MUL(h0[x], w0)))); storePx(out + x * 4, wasm_f32x4_pmax(lo, wasm_f32x4_pmin(hi, s))); } }
    for (int ix = 0; ix < w; ix++) {
      V lo = wasm_f32x4_pmin(l1[ix + 1], l2[ix + 1]), hi = wasm_f32x4_pmax(u1[ix + 1], u2[ix + 1]);
      int x = ix * 4 + 2, n = ix + 1 < w ? 4 : 2;
      for (int k = 0; k < n; k++, x++) { V s = mad(h3[x], w3, mad(h2[x], w2, mad(h1[x], w1, MUL(h0[x], w0)))); storePx(out + x * 4, wasm_f32x4_pmax(lo, wasm_f32x4_pmin(hi, s))); }
    }
  };
  emitRow(0, 2, hr[0], hr[1], hr[2], hr[3], loR[1], loR[2], hiR[1], hiR[2]);
  emitRow(1, 3, hr[0], hr[1], hr[2], hr[3], loR[1], loR[2], hiR[1], hiR[2]);
  for (int iy = 0; iy < h; iy++) {
    V *th = hr[0], *tl = loR[0], *tu = hiR[0];
    hr[0] = hr[1]; hr[1] = hr[2]; hr[2] = hr[3]; hr[3] = th;
    loR[0] = loR[1]; loR[1] = loR[2]; loR[2] = loR[3]; loR[3] = tl;
    hiR[0] = hiR[1]; hiR[1] = hiR[2]; hiR[2] = hiR[3]; hiR[3] = tu;
    hpass(from + at(iy + 2, h, mv) * w * 4, hr[3], loR[3], hiR[3], w, mu);
    int y = iy * 4 + 2;
    emitRow(y,     0, hr[0], hr[1], hr[2], hr[3], loR[1], loR[2], hiR[1], hiR[2]);
    emitRow(y + 1, 1, hr[0], hr[1], hr[2], hr[3], loR[1], loR[2], hiR[1], hiR[2]);
    if (iy + 1 < h) {
      emitRow(y + 2, 2, hr[0], hr[1], hr[2], hr[3], loR[1], loR[2], hiR[1], hiR[2]);
      emitRow(y + 3, 3, hr[0], hr[1], hr[2], hr[3], loR[1], loR[2], hiR[1], hiR[2]);
    }
  }
  release(m);
}

// ---- for the graphics card
// to another size, powers of two in each direction: smaller by averages, larger in straight lines (repeating at the edges)
EXPORT("resize") void resize(const u8 *a, int w, int h, u8 *b, int W, int H) { int sx = w > W ? w / W : 1, sy = h > H ? h / H : 1; for (int y = 0; y < H; y++) for (int x = 0; x < W; x++) { u32 s[4] = {0, 0, 0, 0}, n = 0; if (w >= W && h >= H) { for (int j = 0; j < sy; j++) for (int i = 0; i < sx; i++) { const u8 *p = a + ((y * sy + j) * w + x * sx + i) * 4; for (int k = 0; k < 4; k++) s[k] += p[k]; } n = sx * sy; } else { float fx = (x + 0.5f) * w / W - 0.5f, fy = (y + 0.5f) * h / H - 0.5f; int ix = (int)(fx + 1) - 1, iy = (int)(fy + 1) - 1; fx -= ix; fy -= iy; for (int j = 0; j < 2; j++) for (int i = 0; i < 2; i++) { const u8 *p = a + (((iy + j) & (h - 1)) * w + ((ix + i) & (w - 1))) * 4; int q = (int)((i ? fx : 1 - fx) * (j ? fy : 1 - fy) * 256 + 0.5f); for (int k = 0; k < 4; k++) s[k] += p[k] * q; n += q; } } for (int k = 0; k < 4; k++) b[(y * W + x) * 4 + k] = (u8)((s[k] + n / 2) / n); } }
static inline float root(float x) { return __builtin_sqrtf(x); }
static inline float hsum4(V v) { V s = ADD(v, wasm_i32x4_shuffle(v, v, 2, 3, 0, 1)); s = ADD(s, wasm_i32x4_shuffle(s, s, 1, 0, 3, 2)); return wasm_f32x4_extract_lane(s, 0); }
static inline float hmin4(V v) { V s = wasm_f32x4_pmin(v, wasm_i32x4_shuffle(v, v, 2, 3, 0, 1)); s = wasm_f32x4_pmin(s, wasm_i32x4_shuffle(s, s, 1, 0, 3, 2)); return wasm_f32x4_extract_lane(s, 0); }
static inline float hmax4(V v) { V s = wasm_f32x4_pmax(v, wasm_i32x4_shuffle(v, v, 2, 3, 0, 1)); s = wasm_f32x4_pmax(s, wasm_i32x4_shuffle(s, s, 1, 0, 3, 2)); return wasm_f32x4_extract_lane(s, 0); }
// half as large; colours added up as light, weighted by how solid the points are
template <bool OPAQUE>
static void halve(const u8 *a, int w, int h, u8 *b) {
  int W = w > 1 ? w / 2 : 1, H = h > 1 ? h / 2 : 1;
  if (w >= 2 && h >= 2) {
    int stride = w * 4;
    for (int y = 0; y < H; y++) {
      const u8 *r0 = a + (y * 2) * stride, *r1 = r0 + stride;
      u8 *out = b + y * W * 4;
      for (int x = 0; x < W; x++, r0 += 8, r1 += 8, out += 4) {
        V c0 = loadPx(r0), c1 = loadPx(r0 + 4), c2 = loadPx(r1), c3 = loadPx(r1 + 4);
        if constexpr (OPAQUE) {
          V s = mad(c3, c3, mad(c2, c2, mad(c1, c1, MUL(c0, c0))));
          storePx(out, wasm_f32x4_sqrt(MUL(s, K1(0.25f))));
          out[3] = 255;
        } else {
          float g0 = r0[3] + 1.0f, g1 = r0[7] + 1.0f, g2 = r1[3] + 1.0f, g3 = r1[7] + 1.0f;
          V s = mad(MUL(c3, c3), wasm_f32x4_splat(g3), mad(MUL(c2, c2), wasm_f32x4_splat(g2), mad(MUL(c1, c1), wasm_f32x4_splat(g1), MUL(MUL(c0, c0), wasm_f32x4_splat(g0)))));
          u8 al = (u8)(((int)r0[3] + r0[7] + r1[3] + r1[7] + 2) >> 2); // before anything is written: out may be r0
          storePx(out, wasm_f32x4_sqrt(MUL(s, wasm_f32x4_splat(1.0f / (g0 + g1 + g2 + g3)))));
          out[3] = al;
        }
      }
    }
    return;
  }
  for (int y = 0; y < H; y++) for (int x = 0; x < W; x++) { float s[3] = {0, 0, 0}, n = 0, al = 0; for (int j = 0; j < 2; j++) for (int i = 0; i < 2; i++) { int q = (y * 2 + j) % h, p = (x * 2 + i) % w; const u8 *c = a + (q * w + p) * 4; float g = c[3] + 1.0f; for (int k = 0; k < 3; k++) s[k] += (float)c[k] * c[k] * g; n += g; al += c[3]; } u8 *o = b + (y * W + x) * 4; for (int k = 0; k < 3; k++) o[k] = (u8)(root(s[k] / n) + 0.5f); o[3] = OPAQUE ? 255 : (u8)(al / 4 + 0.5f); }
}
static inline u32 to565(const float *c) { int r = (int)(c[0] * 31 / 255 + 0.5f), g = (int)(c[1] * 63 / 255 + 0.5f), b = (int)(c[2] * 31 / 255 + 0.5f); r = r < 0 ? 0 : r > 31 ? 31 : r; g = g < 0 ? 0 : g > 63 ? 63 : g; b = b < 0 ? 0 : b > 31 ? 31 : b; return r << 11 | g << 5 | b; }
static inline void from565(u32 v, float *c) { int r = v >> 11, g = v >> 5 & 63, b = v & 31; c[0] = (r << 3 | r >> 2); c[1] = (g << 2 | g >> 4); c[2] = (b << 3 | b >> 2); }
static float choose(const V pr[4], const V pg[4], const V pb[4], u32 a, u32 b, u32 *bits) {
  float c[4][3]; from565(a, c[0]); from565(b, c[1]);
  for (int k = 0; k < 3; k++) { c[2][k] = (2 * c[0][k] + c[1][k]) / 3; c[3][k] = (c[0][k] + 2 * c[1][k]) / 3; }
  V r0 = wasm_f32x4_splat(c[0][0]), g0 = wasm_f32x4_splat(c[0][1]), b0 = wasm_f32x4_splat(c[0][2]);
  V r1 = wasm_f32x4_splat(c[1][0]), g1 = wasm_f32x4_splat(c[1][1]), b1 = wasm_f32x4_splat(c[1][2]);
  V r2 = wasm_f32x4_splat(c[2][0]), g2 = wasm_f32x4_splat(c[2][1]), b2 = wasm_f32x4_splat(c[2][2]);
  V r3 = wasm_f32x4_splat(c[3][0]), g3 = wasm_f32x4_splat(c[3][1]), b3 = wasm_f32x4_splat(c[3][2]);
  const V wr = K1(0.7f), wb = K1(0.4f);
  const V i0 = wasm_i32x4_const_splat(0), i1 = wasm_i32x4_const_splat(1), i2 = wasm_i32x4_const_splat(2), i3 = wasm_i32x4_const_splat(3);
  V err = K1(0); u32 out = 0;
  for (int g = 0; g < 4; g++) {
    V R = pr[g], G = pg[g], B = pb[g];
    auto dist = [&](V cr, V cg, V cb) -> V { V x = SUB(R, cr), y = SUB(G, cg), z = SUB(B, cb); return mad(MUL(z, z), wb, mad(MUL(x, x), wr, MUL(y, y))); };
    V best = dist(r0, g0, b0), idx = i0;
    V d = dist(r1, g1, b1), m = wasm_f32x4_lt(d, best); best = wasm_v128_bitselect(d, best, m); idx = wasm_v128_bitselect(i1, idx, m);
    d = dist(r2, g2, b2); m = wasm_f32x4_lt(d, best); best = wasm_v128_bitselect(d, best, m); idx = wasm_v128_bitselect(i2, idx, m);
    d = dist(r3, g3, b3); m = wasm_f32x4_lt(d, best); best = wasm_v128_bitselect(d, best, m); idx = wasm_v128_bitselect(i3, idx, m);
    err = ADD(err, best);
    u32 b4 = (u32)wasm_i32x4_extract_lane(idx, 0) | ((u32)wasm_i32x4_extract_lane(idx, 1) << 2) | ((u32)wasm_i32x4_extract_lane(idx, 2) << 4) | ((u32)wasm_i32x4_extract_lane(idx, 3) << 6);
    out |= b4 << (g * 8);
  }
  *bits = out;
  return hsum4(err);
}
template <bool BC1, bool OPAQUE, bool FAST>
static void block(const u8 *a, int w, int h, int bx, int by, u8 *o) {
  V pr[4], pg[4], pb[4]; u8 al[16]; u8 lo = 255, hi = 0;
  float p[16][3];
  if (w >= 4 && h >= 4) {
    int stride = w * 4;
    const V mask = wasm_i32x4_const_splat(255);
    for (int r = 0; r < 4; r++) {
      const u8 *row = a + (by + r) * stride + bx * 4;
      V v = LD(row);
      pr[r] = wasm_f32x4_convert_i32x4(wasm_v128_and(v, mask));
      pg[r] = wasm_f32x4_convert_i32x4(wasm_v128_and(wasm_u32x4_shr(v, 8), mask));
      pb[r] = wasm_f32x4_convert_i32x4(wasm_v128_and(wasm_u32x4_shr(v, 16), mask));
      if constexpr (!FAST) {
        for (int c = 0; c < 4; c++) { int i = r * 4 + c; p[i][0] = row[c * 4]; p[i][1] = row[c * 4 + 1]; p[i][2] = row[c * 4 + 2]; }
      }
      if constexpr (!OPAQUE) {
        for (int c = 0; c < 4; c++) { u8 av = row[c * 4 + 3]; al[r * 4 + c] = av; if (av < lo) lo = av; if (av > hi) hi = av; }
      }
    }
  } else {
    for (int i = 0; i < 16; i++) {
      const u8 *c = a + (((by + (i >> 2)) % h) * w + (bx + (i & 3)) % w) * 4;
      p[i][0] = c[0]; p[i][1] = c[1]; p[i][2] = c[2];
      if constexpr (!OPAQUE) { u8 av = c[3]; al[i] = av; if (av < lo) lo = av; if (av > hi) hi = av; }
    }
    for (int r = 0; r < 4; r++) {
      int i = r * 4;
      pr[r] = wasm_f32x4_make(p[i][0], p[i + 1][0], p[i + 2][0], p[i + 3][0]);
      pg[r] = wasm_f32x4_make(p[i][1], p[i + 1][1], p[i + 2][1], p[i + 3][1]);
      pb[r] = wasm_f32x4_make(p[i][2], p[i + 1][2], p[i + 2][2], p[i + 3][2]);
    }
  }
  u8 *co = o;
  if constexpr (!BC1) {
    if constexpr (OPAQUE) {
      o[0] = 255; o[1] = 255; o[2] = o[3] = o[4] = o[5] = o[6] = o[7] = 0;
    } else {
      o[0] = hi; o[1] = lo; unsigned long long ab = 0;
      if (hi > lo) { float inv = 7.0f / (hi - lo); for (int i = 0; i < 16; i++) { int q = (int)((hi - al[i]) * inv + 0.5f); ab |= (unsigned long long)(q == 0 ? 0 : q == 7 ? 1 : q + 1) << i * 3; } }
      for (int k = 0; k < 6; k++) o[2 + k] = (u8)(ab >> k * 8);
    }
    co = o + 8;
  }
  float rlo = hmin4(wasm_f32x4_pmin(wasm_f32x4_pmin(pr[0], pr[1]), wasm_f32x4_pmin(pr[2], pr[3])));
  float rhi = hmax4(wasm_f32x4_pmax(wasm_f32x4_pmax(pr[0], pr[1]), wasm_f32x4_pmax(pr[2], pr[3])));
  float glo = hmin4(wasm_f32x4_pmin(wasm_f32x4_pmin(pg[0], pg[1]), wasm_f32x4_pmin(pg[2], pg[3])));
  float ghi = hmax4(wasm_f32x4_pmax(wasm_f32x4_pmax(pg[0], pg[1]), wasm_f32x4_pmax(pg[2], pg[3])));
  float blo = hmin4(wasm_f32x4_pmin(wasm_f32x4_pmin(pb[0], pb[1]), wasm_f32x4_pmin(pb[2], pb[3])));
  float bhi = hmax4(wasm_f32x4_pmax(wasm_f32x4_pmax(pb[0], pb[1]), wasm_f32x4_pmax(pb[2], pb[3])));
  if (rlo == rhi && glo == ghi && blo == bhi) {
    float c0[3] = { rlo, glo, blo }; u32 a5 = to565(c0);
    co[0] = a5; co[1] = a5 >> 8; co[2] = a5; co[3] = a5 >> 8; co[4] = co[5] = co[6] = co[7] = 0;
    return;
  }
  u32 a5, b5, bits = 0;
  if constexpr (FAST) {
    // bounding-box endpoints with 1/16 inset (fast path for temporary quick placeholders)
    float ir = (rhi - rlo) * (1.0f / 16.0f), ig = (ghi - glo) * (1.0f / 16.0f), ib = (bhi - blo) * (1.0f / 16.0f);
    float A[3] = { rhi - ir, ghi - ig, bhi - ib }, B[3] = { rlo + ir, glo + ig, blo + ib };
    a5 = to565(A); b5 = to565(B);
    choose(pr, pg, pb, a5, b5, &bits);
  } else {
    // colour: a line through the 16 colours, then the two ends that fit best
    float m[3] = { hsum4(ADD(ADD(pr[0], pr[1]), ADD(pr[2], pr[3]))) * (1.0f / 16.0f),
                   hsum4(ADD(ADD(pg[0], pg[1]), ADD(pg[2], pg[3]))) * (1.0f / 16.0f),
                   hsum4(ADD(ADD(pb[0], pb[1]), ADD(pb[2], pb[3]))) * (1.0f / 16.0f) };
    V mr = wasm_f32x4_splat(m[0]), mg = wasm_f32x4_splat(m[1]), mb = wasm_f32x4_splat(m[2]);
    V c0 = K1(0), c1 = c0, c2 = c0, c3 = c0, c4 = c0, c5 = c0;
    V dr[4], dg[4], db[4];
    for (int g = 0; g < 4; g++) {
      V x = SUB(pr[g], mr), y = SUB(pg[g], mg), z = SUB(pb[g], mb);
      dr[g] = x; dg[g] = y; db[g] = z;
      c0 = mad(x, x, c0); c1 = mad(x, y, c1); c2 = mad(x, z, c2);
      c3 = mad(y, y, c3); c4 = mad(y, z, c4); c5 = mad(z, z, c5);
    }
    float c[6] = { hsum4(c0), hsum4(c1), hsum4(c2), hsum4(c3), hsum4(c4), hsum4(c5) };
    float v[3] = {0.6f, 1, 0.5f}; if (c[1] < 0 && c[0] > c[3]) v[1] = -1;
    for (int k = 0; k < 5; k++) { float x = v[0] * c[0] + v[1] * c[1] + v[2] * c[2], y = v[0] * c[1] + v[1] * c[3] + v[2] * c[4], z = v[0] * c[2] + v[1] * c[4] + v[2] * c[5], n = absf(x) > absf(y) ? absf(x) : absf(y); if (absf(z) > n) n = absf(z); if (n < 1e-4f) break; v[0] = x / n; v[1] = y / n; v[2] = z / n; }
    float l = v[0] * v[0] + v[1] * v[1] + v[2] * v[2], invl = 1.0f / l;
    V vx = wasm_f32x4_splat(v[0] * invl), vy = wasm_f32x4_splat(v[1] * invl), vz = wasm_f32x4_splat(v[2] * invl);
    V tmin = K1(1e9f), tmax = K1(-1e9f);
    for (int g = 0; g < 4; g++) { V t = mad(db[g], vz, mad(dg[g], vy, MUL(dr[g], vx))); tmin = wasm_f32x4_pmin(tmin, t); tmax = wasm_f32x4_pmax(tmax, t); }
    float t0 = hmin4(tmin), t1 = hmax4(tmax), in = (t1 - t0) / 24, A[3], B[3];
    for (int k = 0; k < 3; k++) { A[k] = m[k] + v[k] * (t1 - in); B[k] = m[k] + v[k] * (t0 + in); }
    a5 = to565(A); b5 = to565(B); float e = choose(pr, pg, pb, a5, b5, &bits);
    for (int r = 0; r < 2 && e > 8; r++) {
      static const float wa[4] = {1, 0, 2 / 3.f, 1 / 3.f};
      float aa = 0, ab2 = 0, bb = 0, x[3] = {0, 0, 0}, y[3] = {0, 0, 0};
      for (int i = 0; i < 16; i++) { float s = wa[bits >> i * 2 & 3], t = 1 - s; aa += s * s; ab2 += s * t; bb += t * t; x[0] += s * p[i][0]; x[1] += s * p[i][1]; x[2] += s * p[i][2]; y[0] += t * p[i][0]; y[1] += t * p[i][1]; y[2] += t * p[i][2]; }
      float d = aa * bb - ab2 * ab2; if (absf(d) < 1e-3f) break;
      float invd = 1.0f / d;
      for (int k = 0; k < 3; k++) { A[k] = (x[k] * bb - y[k] * ab2) * invd; B[k] = (y[k] * aa - x[k] * ab2) * invd; }
      u32 na = to565(A), nb = to565(B), nbits; float ne = choose(pr, pg, pb, na, nb, &nbits);
      if (ne >= e) break; e = ne; a5 = na; b5 = nb; bits = nbits;
    }
  }
  if constexpr (BC1) { if (a5 < b5) { u32 tmp = a5; a5 = b5; b5 = tmp; bits ^= 0x55555555u; } else if (a5 == b5) bits = 0; }
  co[0] = a5; co[1] = a5 >> 8; co[2] = b5; co[3] = b5 >> 8;
  co[4] = bits; co[5] = bits >> 8; co[6] = bits >> 16; co[7] = bits >> 24;
}
template <bool BC1, bool OPAQUE, bool FAST>
static int packT(u8 *a, int w, int h, u8 *o) {
  u8 *from = o; const int step = BC1 ? 8 : 16;
  for (;;) {
    for (int y = 0; y < h; y += 4) for (int x = 0; x < w; x += 4, o += step) block<BC1, OPAQUE, FAST>(a, w, h, x, y, o);
    if (w == 1 && h == 1) break;
    halve<OPAQUE>(a, w, h, a);
    w = w > 1 ? w / 2 : 1; h = h > 1 ? h / 2 : 1;
  }
  return (int)(o - from);
}
// all sizes of a picture, from w x h down to 1 x 1, one after the other. Returns the number of bytes. The picture is overwritten
// mode: bit0..1: 0 = BC3 alpha, 1 = BC3 opaque, 2 = BC1 opaque; bit2 (+4): fast bounding-box endpoints for quick placeholders
EXPORT("packMode") int packMode(u8 *a, int w, int h, u8 *o, int mode) {
  switch (mode) {
    case 1: return packT<false, true, false>(a, w, h, o);
    case 2: return packT<true, true, false>(a, w, h, o);
    case 4: return packT<false, false, true>(a, w, h, o);
    case 5: return packT<false, true, true>(a, w, h, o);
    case 6: return packT<true, true, true>(a, w, h, o);
    default: return packT<false, false, false>(a, w, h, o);
  }
}
EXPORT("pack") int pack(u8 *a, int w, int h, u8 *o) { return packT<false, false, false>(a, w, h, o); }
