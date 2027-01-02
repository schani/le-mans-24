// Makes small pictures four times larger with the neural network "realesr-general-x4v3" (Xintao Wang et al., Real-ESRGAN, BSD 3-Clause, see web/data/enlarge.LICENSE), and packs pictures for the graphics card (BC3/BC1).
// The network is 34 convolutions of 3 x 3 with 64 channels, worked out with Winograd F(6x6, 3x3) and on-the-fly FP16 weight transform into one shared 1 MB layer buffer. Freestanding: no library, own memory.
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
static inline V vmin(V a, V b) { return wasm_f32x4_relaxed_min(a, b); }
static inline V vmax(V a, V b) { return wasm_f32x4_relaxed_max(a, b); }
#else
static inline V mad(V a, V b, V c) { return wasm_f32x4_add(wasm_f32x4_mul(a, b), c); }
static inline V vmin(V a, V b) { return wasm_f32x4_pmin(a, b); }
static inline V vmax(V a, V b) { return wasm_f32x4_pmax(a, b); }
#endif
#define LD(p) wasm_v128_load(p)
#define ST(p, v) wasm_v128_store(p, v)
#define ADD wasm_f32x4_add
#define SUB wasm_f32x4_sub
#define MUL wasm_f32x4_mul
#define K1(x) wasm_f32x4_const_splat(x)
static inline float absf(float x) { return __builtin_fabsf(x); }

// ---- the network
struct Conv { int ins, rawIns, outs; const u16 *rawW; float *bias, *slope; };
static Conv conv[40]; static int convs; static const int C = 64, WPAD = 16;
static float *layerW; // [64][ins*outs + WPAD], each p-slice packed as [outs/16][ins][16]

static inline float half(u16 h) {
  u32 s = (u32)(h & 0x8000) << 16, e = (h >> 10) & 31, m = h & 1023, bits;
  if (e) bits = s | ((e + 112) << 23) | (m << 13);
  else if (!m) bits = s;
  else { int sh = __builtin_clz(m) - 21; bits = s | ((113 - sh) << 23) | ((m << sh) & 0x7fffff); }
  float f; __builtin_memcpy(&f, &bits, 4); return f;
}

EXPORT("init") int init(const u16 *f, u32 n) {
  layerW = (float *)alloc(64 * (C * C + WPAD) * 4);
  u32 at = 0; int ins = 3;
  for (convs = 0;; convs++) {
    bool last = n - at == 48 * C * 9 + 48;
    int outs = last ? 48 : C;
    Conv &c = conv[convs];
    c.rawIns = ins; c.ins = ins == 3 ? 4 : ins; c.outs = outs;
    c.rawW = f + at;
    c.bias = (float *)alloc(outs * 4); c.slope = (float *)alloc(outs * 4);
    at += outs * ins * 9;
    for (int o = 0; o < outs; o++) c.bias[o] = half(f[at + o]); at += outs;
    if (last) { for (int o = 0; o < outs; o++) c.slope[o] = 1; convs++; return at == n ? convs : -1; }
    for (int o = 0; o < outs; o++) c.slope[o] = half(f[at + o]); at += outs;
    ins = outs; if (convs > 38) return -2;
  }
}

// Winograd F(6x6, 3x3) with Cook-Toom points {0, +-1, +-2, +-1/2, inf}: weight transform G, input BT, output AT
static inline void gRow(V g0, V g1, V g2, V &t0, V &t1, V &t2, V &t3, V &t4, V &t5, V &t6, V &t7) {
  const V c29 = K1(-2.0f / 9.0f), c190 = K1(1.0f / 90.0f), c145 = K1(1.0f / 45.0f), c245 = K1(2.0f / 45.0f);
  const V c3245 = K1(32.0f / 45.0f), c1645 = K1(16.0f / 45.0f), c845 = K1(8.0f / 45.0f);
  V s02 = ADD(g0, g2);
  t0 = g0; t1 = MUL(c29, ADD(s02, g1)); t2 = MUL(c29, SUB(s02, g1));
  V e34 = mad(c245, g2, MUL(c190, g0)), u34 = MUL(c145, g1); t3 = ADD(e34, u34); t4 = SUB(e34, u34);
  V e56 = mad(c845, g2, MUL(c3245, g0)), u56 = MUL(c1645, g1); t5 = ADD(e56, u56); t6 = SUB(e56, u56);
  t7 = g2;
}

static void prepWeights(const Conv &c) {
  int ins = c.ins, rawIns = c.rawIns, outs = c.outs, pStep = ins * outs + WPAD;
  if (rawIns < ins) __builtin_memset(layerW, 0, 64 * pStep * 4);
  const V mSign = wasm_i32x4_const_splat(0x8000), mExp = wasm_i32x4_const_splat(0x7c00), mMant = wasm_i32x4_const_splat(0x03ff);
  const V c112 = wasm_i32x4_const_splat(112), cZero = wasm_i32x4_const_splat(0), cSub = K1(1.0f / 16777216.0f);
  for (int o = 0; o < outs; o += 4) {
    int panelOff = (o >> 4) * ins * 16 + (o & 15);
    const u16 *wo0 = c.rawW + (o * rawIns) * 9, *wo1 = wo0 + rawIns * 9, *wo2 = wo1 + rawIns * 9, *wo3 = wo2 + rawIns * 9;
    for (int i = 0; i < rawIns; i++) {
      const u16 *p0 = wo0 + i * 9, *p1 = wo1 + i * 9, *p2 = wo2 + i * 9, *p3 = wo3 + i * 9;
      V g[9];
      for (int k = 0; k < 9; k++) {
        V h = wasm_u32x4_make(p0[k], p1[k], p2[k], p3[k]);
        V sign = wasm_i32x4_shl(wasm_v128_and(h, mSign), 16);
        V exp = wasm_u32x4_shr(wasm_v128_and(h, mExp), 10);
        V mant = wasm_v128_and(h, mMant);
        V norm = wasm_v128_or(sign, wasm_v128_or(wasm_i32x4_shl(wasm_i32x4_add(exp, c112), 23), wasm_i32x4_shl(mant, 13)));
        V sub = wasm_v128_or(sign, MUL(wasm_f32x4_convert_u32x4(mant), cSub));
        g[k] = wasm_v128_bitselect(sub, norm, wasm_i32x4_eq(exp, cZero));
      }
      V t[8][3];
      for (int b = 0; b < 3; b++) gRow(g[b], g[3 + b], g[6 + b], t[0][b], t[1][b], t[2][b], t[3][b], t[4][b], t[5][b], t[6][b], t[7][b]);
      float *dstBase = layerW + panelOff + i * 16;
      for (int a = 0; a < 8; a++) {
        V u0, u1, u2, u3, u4, u5, u6, u7;
        gRow(t[a][0], t[a][1], t[a][2], u0, u1, u2, u3, u4, u5, u6, u7);
        float *dp = dstBase + (a * 8) * pStep;
        ST(dp, u0); ST(dp + pStep, u1); ST(dp + 2 * pStep, u2); ST(dp + 3 * pStep, u3);
        ST(dp + 4 * pStep, u4); ST(dp + 5 * pStep, u5); ST(dp + 6 * pStep, u6); ST(dp + 7 * pStep, u7);
      }
    }
  }
}

static inline void in8r(V d0, V d1, V d2, V d3, V d4, V d5, V d6, V d7,
                        V &o0, V &o1, V &o2, V &o3, V &o4, V &o5, V &o6, V &o7) {
  o0 = mad(SUB(d4, d2), K1(5.25f), SUB(d0, d6));
  o7 = mad(SUB(d3, d5), K1(5.25f), SUB(d7, d1));
  V e12 = mad(d4, K1(-4.25f), ADD(d2, d6)), u12 = mad(d3, K1(-4.25f), ADD(d1, d5));
  o1 = ADD(e12, u12); o2 = SUB(e12, u12);
  V e34 = mad(d4, K1(-1.25f), mad(d2, K1(0.25f), d6)), u34 = mad(d3, K1(-2.5f), mad(d1, K1(0.5f), MUL(d5, K1(2.0f))));
  o3 = ADD(e34, u34); o4 = SUB(e34, u34);
  V e56 = mad(d4, K1(-5.0f), mad(d2, K1(4.0f), d6)), u56 = mad(d3, K1(-2.5f), mad(d1, K1(2.0f), MUL(d5, K1(0.5f))));
  o5 = ADD(e56, u56); o6 = SUB(e56, u56);
}

static inline void out6r(V m0, V m1, V m2, V m3, V m4, V m5, V m6, V m7,
                         V &o0, V &o1, V &o2, V &o3, V &o4, V &o5) {
  V s1 = ADD(m1, m2), d1 = SUB(m1, m2), s2 = ADD(m3, m4), d2 = SUB(m3, m4), s3 = ADD(m5, m6), d3 = SUB(m5, m6);
  o0 = ADD(ADD(m0, s1), ADD(s2, s3));
  o1 = mad(d3, K1(0.5f), mad(d2, K1(2.0f), d1));
  o2 = mad(s3, K1(0.25f), mad(s2, K1(4.0f), s1));
  o3 = mad(d3, K1(0.125f), mad(d2, K1(8.0f), d1));
  o4 = mad(s3, K1(0.0625f), mad(s2, K1(16.0f), s1));
  o5 = ADD(m7, mad(d3, K1(0.03125f), mad(d2, K1(32.0f), d1)));
}

// n tiles x INS numbers times [INS x OUTS]; 4x16 microkernel with load32_splat to keep FMA pipes free of shuffles
template <int INS, int OUTS>
static void multiplyT(const float *t, float *o, const float *w, int n) {
  for (int p = 0; p < OUTS; p += 16, w += INS * 16) {
    int i = 0;
    for (; i + 4 <= n; i += 4) {
      const float *a = t + i * INS, *b = a + INS, *c = b + INS, *d = c + INS, *k = w;
      V r0 = K1(0), r1 = r0, r2 = r0, r3 = r0, r4 = r0, r5 = r0, r6 = r0, r7 = r0;
      V r8 = r0, r9 = r0, r10 = r0, r11 = r0, r12 = r0, r13 = r0, r14 = r0, r15 = r0;
      for (int j = 0; j < INS; j++, k += 16) {
        V x0 = LD(k), y0 = LD(k + 4), x1 = LD(k + 8), y1 = LD(k + 12), s;
        s = wasm_v128_load32_splat(a + j); r0 = mad(x0, s, r0); r1 = mad(y0, s, r1); r2 = mad(x1, s, r2); r3 = mad(y1, s, r3);
        s = wasm_v128_load32_splat(b + j); r4 = mad(x0, s, r4); r5 = mad(y0, s, r5); r6 = mad(x1, s, r6); r7 = mad(y1, s, r7);
        s = wasm_v128_load32_splat(c + j); r8 = mad(x0, s, r8); r9 = mad(y0, s, r9); r10 = mad(x1, s, r10); r11 = mad(y1, s, r11);
        s = wasm_v128_load32_splat(d + j); r12 = mad(x0, s, r12); r13 = mad(y0, s, r13); r14 = mad(x1, s, r14); r15 = mad(y1, s, r15);
      }
      float *q = o + i * OUTS + p;
      ST(q, r0); ST(q + 4, r1); ST(q + 8, r2); ST(q + 12, r3); q += OUTS;
      ST(q, r4); ST(q + 4, r5); ST(q + 8, r6); ST(q + 12, r7); q += OUTS;
      ST(q, r8); ST(q + 4, r9); ST(q + 8, r10); ST(q + 12, r11); q += OUTS;
      ST(q, r12); ST(q + 4, r13); ST(q + 8, r14); ST(q + 12, r15);
    }
    for (; i + 2 <= n; i += 2) {
      const float *a = t + i * INS, *b = a + INS, *k = w;
      V r0 = K1(0), r1 = r0, r2 = r0, r3 = r0, r4 = r0, r5 = r0, r6 = r0, r7 = r0;
      for (int j = 0; j < INS; j++, k += 16) {
        V x0 = LD(k), y0 = LD(k + 4), x1 = LD(k + 8), y1 = LD(k + 12), s;
        s = wasm_v128_load32_splat(a + j); r0 = mad(x0, s, r0); r1 = mad(y0, s, r1); r2 = mad(x1, s, r2); r3 = mad(y1, s, r3);
        s = wasm_v128_load32_splat(b + j); r4 = mad(x0, s, r4); r5 = mad(y0, s, r5); r6 = mad(x1, s, r6); r7 = mad(y1, s, r7);
      }
      float *q = o + i * OUTS + p;
      ST(q, r0); ST(q + 4, r1); ST(q + 8, r2); ST(q + 12, r3); q += OUTS;
      ST(q, r4); ST(q + 4, r5); ST(q + 8, r6); ST(q + 12, r7);
    }
    for (; i < n; i++) {
      const float *a = t + i * INS, *k = w;
      V r0 = K1(0), r1 = r0, r2 = r0, r3 = r0;
      for (int j = 0; j < INS; j++, k += 16) {
        V s = wasm_v128_load32_splat(a + j);
        r0 = mad(LD(k), s, r0); r1 = mad(LD(k + 4), s, r1); r2 = mad(LD(k + 8), s, r2); r3 = mad(LD(k + 12), s, r3);
      }
      float *q = o + i * OUTS + p; ST(q, r0); ST(q + 4, r1); ST(q + 8, r2); ST(q + 12, r3);
    }
  }
}

// one convolution over the whole field, in place. Batch up to STRIPS row-strips (6 rows each) per weight pass
static const int STRIPS = 2;
static float *above, *firstRow, *T, *O;
static void convolve(const Conv &c, float *x, int w, int h, int xRow, bool wrapX, bool wrapY, bool lastLayer) {
  prepWeights(c);
  int n = (w + 5) / 6, I = c.ins, U = c.outs, row = xRow;
  if (wrapY) { __builtin_memcpy(above, x + (h - 1) * row, w * C * 4); __builtin_memcpy(firstRow, x, w * C * 4); }
  else __builtin_memset(above, 0, w * C * 4);
  for (int y0 = 0; y0 < h; y0 += STRIPS * 6) {
    int strips = (h - y0 + 5) / 6; if (strips > STRIPS) strips = STRIPS;
    int N = strips * n, strideT = (N + 1) * I, strideO = (N + 1) * U;
    for (int st = 0; st < strips; st++) {
      int y = y0 + st * 6;
      const float *rows[8];
      for (int r = 0; r < 8; r++) {
        int q = y + r - 1;
        rows[r] = (st == 0 && r == 0) ? above : (q >= 0 && q < h ? x + q * row : (wrapY && q == h ? firstRow : 0));
      }
      bool fullY = (y + 6 < h);
      for (int t = 0; t < n; t++) {
        bool inner = fullY && t > 0 && t * 6 + 6 < w;
        float *tBase = T + (st * n + t) * I;
        for (int k = 0; k < I; k += 4) {
          V h8[64];
          if (inner) {
            int xOff = (t * 6 - 1) * C + k;
            for (int r = 0; r < 8; r++) {
              const float *rp = rows[r] + xOff;
              in8r(LD(rp), LD(rp + C), LD(rp + 2 * C), LD(rp + 3 * C), LD(rp + 4 * C), LD(rp + 5 * C), LD(rp + 6 * C), LD(rp + 7 * C),
                   h8[r * 8], h8[r * 8 + 1], h8[r * 8 + 2], h8[r * 8 + 3], h8[r * 8 + 4], h8[r * 8 + 5], h8[r * 8 + 6], h8[r * 8 + 7]);
            }
          } else {
            for (int r = 0; r < 8; r++) {
              const float *rp = rows[r]; V v[8];
              for (int sv = 0; sv < 8; sv++) {
                int q = t * 6 + sv - 1;
                v[sv] = rp ? (q >= 0 && q < w ? LD(rp + q * C + k) : (wrapX && q <= w ? LD(rp + (q < 0 ? w - 1 : 0) * C + k) : K1(0))) : K1(0);
              }
              in8r(v[0], v[1], v[2], v[3], v[4], v[5], v[6], v[7],
                   h8[r * 8], h8[r * 8 + 1], h8[r * 8 + 2], h8[r * 8 + 3], h8[r * 8 + 4], h8[r * 8 + 5], h8[r * 8 + 6], h8[r * 8 + 7]);
            }
          }
          float *tp = tBase + k;
          for (int sv = 0; sv < 8; sv++) {
            V o0, o1, o2, o3, o4, o5, o6, o7;
            in8r(h8[sv], h8[8 + sv], h8[16 + sv], h8[24 + sv], h8[32 + sv], h8[40 + sv], h8[48 + sv], h8[56 + sv],
                 o0, o1, o2, o3, o4, o5, o6, o7);
            ST(tp + sv * strideT, o0); ST(tp + (8 + sv) * strideT, o1); ST(tp + (16 + sv) * strideT, o2); ST(tp + (24 + sv) * strideT, o3);
            ST(tp + (32 + sv) * strideT, o4); ST(tp + (40 + sv) * strideT, o5); ST(tp + (48 + sv) * strideT, o6); ST(tp + (56 + sv) * strideT, o7);
          }
        }
      }
    }
    if (y0 + strips * 6 < h) __builtin_memcpy(above, x + (y0 + strips * 6 - 1) * row, w * C * 4);
    int wStep = I * U + WPAD;
    if (I == 64 && U == 64) for (int p = 0; p < 64; p++) multiplyT<64, 64>(T + p * strideT, O + p * strideO, layerW + p * wStep, N);
    else if (I == 64 && U == 48) for (int p = 0; p < 64; p++) multiplyT<64, 48>(T + p * strideT, O + p * strideO, layerW + p * wStep, N);
    else for (int p = 0; p < 64; p++) multiplyT<4, 64>(T + p * strideT, O + p * strideO, layerW + p * wStep, N);
    for (int st = 0; st < strips; st++) {
      int y = y0 + st * 6, bh = h - y < 6 ? h - y : 6;
      for (int t = 0; t < n; t++) {
        const float *oBase = O + (st * n + t) * U;
        int tx = t * 6, bw = w - tx < 6 ? w - tx : 6;
        for (int k = 0; k < U; k += 4) {
          V e[48], b = LD(c.bias + k), sl = LD(c.slope + k);
          const float *op = oBase + k;
          for (int sv = 0; sv < 8; sv++) {
            out6r(LD(op + sv * strideO), LD(op + (8 + sv) * strideO), LD(op + (16 + sv) * strideO), LD(op + (24 + sv) * strideO),
                  LD(op + (32 + sv) * strideO), LD(op + (40 + sv) * strideO), LD(op + (48 + sv) * strideO), LD(op + (56 + sv) * strideO),
                  e[sv], e[8 + sv], e[16 + sv], e[24 + sv], e[32 + sv], e[40 + sv]);
          }
          for (int r = 0; r < bh; r++) {
            V o[6];
            out6r(e[r * 8], e[r * 8 + 1], e[r * 8 + 2], e[r * 8 + 3], e[r * 8 + 4], e[r * 8 + 5], e[r * 8 + 6], e[r * 8 + 7],
                  o[0], o[1], o[2], o[3], o[4], o[5]);
            float *dst = x + (y + r) * row + tx * C + k;
            if (lastLayer) { for (int sv = 0; sv < bw; sv++) ST(dst + sv * C, ADD(o[sv], b)); }
            else { for (int sv = 0; sv < bw; sv++) { V v = ADD(o[sv], b); ST(dst + sv * C, mad(vmin(K1(0), v), sl, vmax(K1(0), v))); } }
          }
        }
      }
    }
  }
}

static inline int at(int i, int n, int mode) { if (mode == 1) return i < 0 ? 0 : i >= n ? n - 1 : i; if (mode == 2) { int m = i & (2 * n - 1); return m < n ? m : 2 * n - 1 - m; } return i & (n - 1); }
static const int PAD = 12, BLOCK = 256;
// a piece of a picture. down2: halve each 2x2 of the 4x output directly into `to` (saves 16 MB for 512x512 -> 1024x1024)
static void piece(const u8 *from, u8 *to, int w, int h, int mu, int mv, int x0, int y0, int bw, int bh, bool alpha, bool down2) {
  bool wrapX = (bw == w && mu == 0), wrapY = (bh == h && mv == 0);
  int px = wrapX ? 0 : PAD, py = wrapY ? 0 : PAD;
  int W = bw + 2 * px, H = bh + 2 * py, xRow = (W + 1) * C;
  u32 m = mark();
  float *x = (float *)alloc(H * xRow * 4), *base = (float *)alloc(W * H * 16);
  above = (float *)alloc(W * C * 4); firstRow = (float *)alloc(W * C * 4);
  int maxN = STRIPS * ((W + 5) / 6) + 1;
  T = (float *)alloc(64 * maxN * C * 4); O = (float *)alloc(64 * maxN * C * 4);
  for (int y = 0; y < H; y++) for (int i = 0; i < W; i++) {
    const u8 *p = from + (at(y0 + y - py, h, mv) * w + at(x0 + i - px, w, mu)) * 4;
    float *q = x + y * xRow + i * C, *b = base + (y * W + i) * 4;
    for (int k = 0; k < 3; k++) q[k] = b[k] = p[alpha ? 3 : k] / 255.0f; q[3] = 0;
  }
  for (int k = 0; k < convs; k++) convolve(conv[k], x, W, H, xRow, wrapX, wrapY, k == convs - 1);
  if (down2) {
    int dstW = w * 2;
    for (int y = 0; y < bh * 2; y++) for (int i = 0; i < bw * 2; i++) {
      int ry = (y >> 1) + py, rx = (i >> 1) + px, q = ry * W + rx;
      const float *xp = x + ry * xRow + rx * C, *bp = base + q * 4;
      int k0 = ((y & 1) * 2) * 4 + (i & 1) * 2;
      int ks[4] = { k0, k0 + 1, k0 + 4, k0 + 5 };
      u8 *o = to + ((y0 * 2 + y) * dstW + x0 * 2 + i) * 4;
      if (alpha) {
        u32 s = 0;
        for (int t = 0; t < 4; t++) {
          float sum3 = 0;
          for (int j = 0; j < 3; j++) { float a = (bp[j] + xp[j * 16 + ks[t]]) * 255 + 0.5f; sum3 += a < 0 ? 0 : a > 255 ? 255 : a; }
          s += (u8)(sum3 / 3);
        }
        o[3] = (u8)((s + 2) >> 2);
      } else {
        for (int j = 0; j < 3; j++) {
          u32 s = 0;
          for (int t = 0; t < 4; t++) { float a = (bp[j] + xp[j * 16 + ks[t]]) * 255 + 0.5f; s += (u8)(a < 0 ? 0 : a > 255 ? 255 : a); }
          o[j] = (u8)((s + 2) >> 2);
        }
      }
    }
  } else {
    for (int y = 0; y < bh * 4; y++) for (int i = 0; i < bw * 4; i++) {
      int ry = (y >> 2) + py, rx = (i >> 2) + px, q = ry * W + rx, k = (y & 3) * 4 + (i & 3);
      u8 *o = to + (((y0 * 4 + y) * w * 4) + x0 * 4 + i) * 4;
      float v[3];
      for (int j = 0; j < 3; j++) { float a = (base[q * 4 + j] + x[ry * xRow + rx * C + j * 16 + k]) * 255 + 0.5f; v[j] = a < 0 ? 0 : a > 255 ? 255 : a; }
      if (alpha) o[3] = (u8)((v[0] + v[1] + v[2]) / 3); else for (int j = 0; j < 3; j++) o[j] = (u8)v[j];
    }
  }
  release(m);
}
EXPORT("enlargeTo") void enlargeTo(const u8 *from, u8 *to, int w, int h, int W, int H, int mu, int mv, int holes) {
  bool down2 = (W == w * 2 && H == h * 2);
  for (int y = 0; y < h; y += BLOCK) for (int x = 0; x < w; x += BLOCK) {
    int bw = w - x < BLOCK ? w - x : BLOCK, bh = h - y < BLOCK ? h - y : BLOCK;
    piece(from, to, w, h, mu, mv, x, y, bw, bh, false, down2);
    if (holes) piece(from, to, w, h, mu, mv, x, y, bw, bh, true, down2);
  }
  int n = down2 ? w * h * 4 : w * h * 16;
  if (!holes) for (int i = 0; i < n; i++) to[i * 4 + 3] = 255;
}
EXPORT("enlarge") void enlarge(const u8 *from, u8 *to, int w, int h, int mu, int mv, int holes) { enlargeTo(from, to, w, h, w * 4, h * 4, mu, mv, holes); }

// ---- worker helpers (bleed, cache key hash, lossless BC3 <-> BC1 conversion)
// exact match to bleed() in web/textures.js so cache keys stay identical
#pragma clang optimize off
static double exactDiv(double a, double b) { return a / b; }
static float exactSum4(float a, float b, float c, float d) { return (float)((((double)a + (double)b) + (double)c) + (double)d); }
#pragma clang optimize on
EXPORT("bleed") void bleed(u32 *px, int w, int h) {
  int n = w * h; bool any = false;
  for (int i = 0; i < n; i++) if ((px[i] >> 24) < 8) { any = true; break; }
  if (!any) return;
  u32 m = mark();
  int total = 0, lw[16], lh[16], loff[16], nl = 0;
  for (int sw = w, sh = h;; sw >>= 1, sh >>= 1) {
    lw[nl] = sw; lh[nl] = sh; loff[nl] = total; nl++; total += sw * sh * 4;
    if (sw <= 1 || sh <= 1) break;
  }
  float *buf = (float *)alloc(total * 4);
  for (int i = 0; i < n; i++) {
    u32 p = px[i]; double a = exactDiv((double)(p >> 24), 255.0);
    buf[i * 4] = (float)((double)(p & 255) * a);
    buf[i * 4 + 1] = (float)((double)((p >> 8) & 255) * a);
    buf[i * 4 + 2] = (float)((double)((p >> 16) & 255) * a);
    buf[i * 4 + 3] = (float)a;
  }
  for (int l = 1; l < nl; l++) {
    int sw = lw[l - 1], nw = lw[l], nh = lh[l];
    const float *s = buf + loff[l - 1]; float *d = buf + loff[l];
    for (int y = 0; y < nh; y++) for (int x = 0; x < nw; x++) {
      int q = (y * 2 * sw + x * 2) * 4, o = (y * nw + x) * 4;
      for (int k = 0; k < 4; k++) d[o + k] = exactSum4(s[q + k], s[q + 4 + k], s[q + sw * 4 + k], s[q + sw * 4 + 4 + k]);
    }
  }
  for (int y = 0; y < h; y++) for (int x = 0; x < w; x++) {
    int i = y * w + x; u32 p = px[i];
    if ((p >> 24) >= 128) continue;
    for (int l = 0; l < nl; l++) {
      const float *s = buf + loff[l]; int q = ((y >> l) * lw[l] + (x >> l)) * 4;
      double a = (double)s[q + 3];
      if (a < 0.5) continue;
      int r = (int)exactDiv((double)s[q], a), g = (int)exactDiv((double)s[q + 1], a), b = (int)exactDiv((double)s[q + 2], a);
      if (r > 255) r = 255; if (g > 255) g = 255; if (b > 255) b = 255;
      px[i] = (p & 0xff000000u) | ((u32)b << 16) | ((u32)g << 8) | (u32)r;
      break;
    }
  }
  release(m);
}
EXPORT("hashKey") void hashKey(const u32 *px, int n, u32 *out) {
  u32 h1 = 0x811c9dc5u, h2 = 0x9e3779b9u;
  for (int i = 0; i < n; i++) {
    u32 v = px[i];
    h1 = (h1 ^ v) * 0x01000193u; h1 ^= h1 >> 15;
    h2 = (h2 + v) * 0x85ebca6bu; h2 ^= h2 >> 13;
  }
  out[0] = h1; out[1] = h2;
}
EXPORT("toBC1") int toBC1(const u8 *d, int len, u8 *o) {
  int n = len >> 4;
  for (int i = 0; i < n; i++) {
    const u8 *s = d + i * 16 + 8; u8 *t = o + i * 8;
    u32 a = s[0] | (u32)s[1] << 8, b = s[2] | (u32)s[3] << 8;
    u32 bits = s[4] | (u32)s[5] << 8 | (u32)s[6] << 16 | (u32)s[7] << 24;
    if (a < b) { u32 m = a; a = b; b = m; bits ^= 0x55555555u; } else if (a == b) bits = 0;
    t[0] = a; t[1] = a >> 8; t[2] = b; t[3] = b >> 8;
    t[4] = bits; t[5] = bits >> 8; t[6] = bits >> 16; t[7] = bits >> 24;
  }
  return n << 3;
}
EXPORT("fromBC1") int fromBC1(const u8 *d, int len, u8 *o) {
  int n = len >> 3;
  for (int i = 0; i < n; i++) {
    const u8 *s = d + i * 8; u8 *t = o + i * 16;
    t[0] = 255; t[1] = 255; t[2] = t[3] = t[4] = t[5] = t[6] = t[7] = 0;
    __builtin_memcpy(t + 8, s, 8);
  }
  return n << 4;
}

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
  V p0 = loadPx(row + at(-2, w, mu) * 4), p1 = loadPx(row + at(-1, w, mu) * 4), p2 = loadPx(row), p3 = loadPx(row + at(1, w, mu) * 4);
  lo[0] = vmin(p1, p2); hi[0] = vmax(p1, p2);
  dst[0] = mad(p3, w23, mad(p2, w22, mad(p1, w21, MUL(p0, w20))));
  dst[1] = mad(p3, w33, mad(p2, w32, mad(p1, w31, MUL(p0, w30))));
  for (int ix = 0; ix < w; ix++) {
    p0 = p1; p1 = p2; p2 = p3;
    p3 = loadPx(row + (ix + 2 < w ? ix + 2 : at(ix + 2, w, mu)) * 4);
    lo[ix + 1] = vmin(p1, p2); hi[ix + 1] = vmax(p1, p2);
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
    { V lo = vmin(l1[0], l2[0]), hi = vmax(u1[0], u2[0]);
      for (int x = 0; x < 2; x++) { V s = mad(h3[x], w3, mad(h2[x], w2, mad(h1[x], w1, MUL(h0[x], w0)))); storePx(out + x * 4, vmax(lo, vmin(hi, s))); } }
    for (int ix = 0; ix < w; ix++) {
      V lo = vmin(l1[ix + 1], l2[ix + 1]), hi = vmax(u1[ix + 1], u2[ix + 1]);
      int x = ix * 4 + 2, n = ix + 1 < w ? 4 : 2;
      for (int k = 0; k < n; k++, x++) { V s = mad(h3[x], w3, mad(h2[x], w2, mad(h1[x], w1, MUL(h0[x], w0)))); storePx(out + x * 4, vmax(lo, vmin(hi, s))); }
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
static inline float hmin4(V v) { V s = vmin(v, wasm_i32x4_shuffle(v, v, 2, 3, 0, 1)); s = vmin(s, wasm_i32x4_shuffle(s, s, 1, 0, 3, 2)); return wasm_f32x4_extract_lane(s, 0); }
static inline float hmax4(V v) { V s = vmax(v, wasm_i32x4_shuffle(v, v, 2, 3, 0, 1)); s = vmax(s, wasm_i32x4_shuffle(s, s, 1, 0, 3, 2)); return wasm_f32x4_extract_lane(s, 0); }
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
  float rlo = hmin4(vmin(vmin(pr[0], pr[1]), vmin(pr[2], pr[3])));
  float rhi = hmax4(vmax(vmax(pr[0], pr[1]), vmax(pr[2], pr[3])));
  float glo = hmin4(vmin(vmin(pg[0], pg[1]), vmin(pg[2], pg[3])));
  float ghi = hmax4(vmax(vmax(pg[0], pg[1]), vmax(pg[2], pg[3])));
  float blo = hmin4(vmin(vmin(pb[0], pb[1]), vmin(pb[2], pb[3])));
  float bhi = hmax4(vmax(vmax(pb[0], pb[1]), vmax(pb[2], pb[3])));
  if (rlo == rhi && glo == ghi && blo == bhi) {
    float c0[3] = { rlo, glo, blo }; u32 a5 = to565(c0);
    co[0] = a5; co[1] = a5 >> 8; co[2] = a5; co[3] = a5 >> 8; co[4] = co[5] = co[6] = co[7] = 0;
    return;
  }
  u32 a5, b5, bits = 0;
  if constexpr (FAST) {
    float ir = (rhi - rlo) * (1.0f / 16.0f), ig = (ghi - glo) * (1.0f / 16.0f), ib = (bhi - blo) * (1.0f / 16.0f);
    float A[3] = { rhi - ir, ghi - ig, bhi - ib }, B[3] = { rlo + ir, glo + ig, blo + ib };
    a5 = to565(A); b5 = to565(B);
    choose(pr, pg, pb, a5, b5, &bits);
  } else {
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
    for (int g = 0; g < 4; g++) { V t = mad(db[g], vz, mad(dg[g], vy, MUL(dr[g], vx))); tmin = vmin(tmin, t); tmax = vmax(tmax, t); }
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
