// Unpacks LZMA and LZMA2 (the usual contents of 7z archives), piece by piece: the page puts packed bytes at input(), calls run(), and finds the new unpacked bytes in the window.
// Written after the format's public description. The window is as large as the archive's dictionary, or as the contents if they are smaller.
typedef unsigned char u8; typedef unsigned short u16; typedef unsigned u32; typedef unsigned long long u64;
extern u8 __heap_base; static const u32 INPUT = 1 << 21, PAD = 64, PIECE = 1 << 20; // a piece: what one call gives at most
enum { MORE = 0, PART = 1, END = 2, DAMAGED = -1 };
struct Len { u16 choice, choice2, low[16][8], mid[16][8], high[256]; };
struct Probs { u16 match[12][16], rep[12], rep0[12], rep1[12], rep2[12], rep0Long[12][16], slot[4][64], special[128], align[16]; Len len, repLen; };
static u8 *in, *win; static Probs* P; static u16* lit; static u32 winSize, pos, used, from; static u64 left, seen; // seen: bytes since the dictionary was last cleared
static u32 rep[4], st, range, code, lc, lp, pb, room, rest, chunkIn, chunkOut; static bool two, started, ended, plain, needDict, needProps, needState; // rest: of a match that did not fit into the piece

static constexpr u8 kLitState[12] = { 0, 0, 0, 0, 1, 2, 3, 4, 5, 6, 4, 5 };
static constexpr u8 kMatchState[12] = { 7, 7, 7, 7, 7, 7, 7, 10, 10, 10, 10, 10 };
static constexpr u8 kRepState[12] = { 8, 8, 8, 8, 8, 8, 8, 11, 11, 11, 11, 11 };
static constexpr u8 kShortRepState[12] = { 9, 9, 9, 9, 9, 9, 9, 11, 11, 11, 11, 11 };

static void clear(u16* p, u32 n) { for (u32 i = 0; i < n; i++) p[i] = 1024; }
static void resetState() { clear((u16*)P, sizeof(Probs) / 2); clear(lit, 0x300u << (lc + lp)); rep[0] = rep[1] = rep[2] = rep[3] = 0; st = 0; rest = 0; }
static bool props(u8 b) { if (b >= 225) return false; lc = b % 9; b /= 9; lp = b % 5; pb = b / 5; return lc + lp <= room; }

#define INLINE __attribute__((always_inline))

static INLINE void copyMatch(u8* __restrict__ w, u32 size, u32& at, u32 r0, u32 k) {
  u32 s = at > r0 ? at - r0 - 1 : at + size - r0 - 1;
  if (s + k <= size) {
    u8* dst = w + at;
    const u8* src = w + s;
    at += k;
    if (r0 == 0) {
      const u8 v = *src;
      if (k <= 16) {
        const u64 v8 = (u64)v * 0x0101010101010101ull;
        u32 i = 0;
        while (i + 8 <= k) { __builtin_memcpy(dst + i, &v8, 8); i += 8; }
        while (i < k) dst[i++] = v;
      } else {
        __builtin_memset(dst, v, k);
      }
    } else if (r0 >= k) {
      if (k <= 32) {
        u32 i = 0;
        while (i + 8 <= k) { __builtin_memcpy(dst + i, src + i, 8); i += 8; }
        if (i + 4 <= k) { __builtin_memcpy(dst + i, src + i, 4); i += 4; }
        while (i < k) { dst[i] = src[i]; i++; }
      } else {
        __builtin_memcpy(dst, src, k);
      }
    } else if (r0 >= 7) {
      u32 i = 0;
      while (i + 8 <= k) { __builtin_memcpy(dst + i, src + i, 8); i += 8; }
      while (i < k) { dst[i] = src[i]; i++; }
    } else {
      for (u32 i = 0; i < k; i++) dst[i] = src[i];
    }
  } else {
    while (k--) { w[at++] = w[s++]; if (s == size) s = 0; }
  }
}

// up to `end` in the window; without `whole`, only while the longest possible symbol (20 bytes) is surely there. false: damaged
static bool decode(u32 end, const u8*& ptr, const u8* stop, bool whole) {
  const u8* p = ptr;
  u32 range = ::range, code = ::code, st = ::st;
  u32 r0 = rep[0], r1 = rep[1], r2 = rep[2], r3 = rep[3];
  u32 at = pos, len = rest;
  u8* __restrict__ const w = win;
  Probs* __restrict__ const P = ::P;
  u16* __restrict__ const lit = ::lit;
  const u32 size = winSize, lc = ::lc, lcShift = 8 - lc, pm = (1u << pb) - 1, lm = (1u << lp) - 1;
  const u8* const limit = whole ? stop + 8 : stop - 20;
  const u32 atStart = at;
  const u32 seenLo = (u32)seen;
  const u32 nOff = seenLo - atStart;
  const bool full = seen >= size;
  bool ok = true;

  if (len) {
    const u32 k = end - at < len ? end - at : len;
    copyMatch(w, size, at, r0, k);
    len -= k;
    if (at == end) {
      const u32 prod = at - atStart;
      left -= prod; seen += prod; rest = len; pos = at; return true;
    }
  }

  u32 prev = at ? w[at - 1] : (seen ? w[size - 1] : 0);

  auto norm = [&]() INLINE {
    const u32 low = range < (1u << 24);
    const u32 nb = *p;
    p += low;
    range = low ? (range << 8) : range;
    code = low ? ((code << 8) | nb) : code;
  };
  // Branching bit decode for control-flow decisions (match/rep/len choice) with branchless normalize
  auto bit = [&](u16* q) INLINE -> u32 {
    const u32 t = *q, b = (range >> 11) * t;
    if (code < b) { range = b; *q = (u16)(t + ((2048 - t) >> 5)); norm(); return 0; }
    range -= b; code -= b; *q = (u16)(t - (t >> 5)); norm(); return 1;
  };
  // Branchless bit decode with parallel pre-normalized 0/1 outcomes (shortens range/code critical path)
  auto bbit = [&](u16* q) INLINE -> u32 {
    const u32 t = *q, b = (range >> 11) * t;
    const u32 nb = *p;
    const u32 c1 = code - b, r1 = range - b;
    const u32 t0 = t + ((2048 - t) >> 5), t1 = t - (t >> 5);
    const u32 low0 = b < (1u << 24), low1 = r1 < (1u << 24);
    const u32 rn0 = low0 ? (b << 8) : b, rn1 = low1 ? (r1 << 8) : r1;
    const u32 cn0 = low0 ? ((code << 8) | nb) : code, cn1 = low1 ? ((c1 << 8) | nb) : c1;
    const u32 is1 = (code >= b);
    *q = (u16)(is1 ? t1 : t0);
    range = is1 ? rn1 : rn0;
    code = is1 ? cn1 : cn0;
    p += is1 ? low1 : low0;
    return is1;
  };
  // Speculative-load bit step inside a binary probability tree (fetches both children q[2*m] and q[2*m+1] while multiplying)
  auto treeStep = [&](u16* q, u32& m, u32& t) INLINE {
    const u32 b = (range >> 11) * t;
    u32 pair; __builtin_memcpy(&pair, q + (m << 1), 4);
    const u32 nb = *p;
    const u32 c1 = code - b, r1 = range - b;
    const u32 t0 = t + ((2048 - t) >> 5), t1 = t - (t >> 5);
    const u32 low0 = b < (1u << 24), low1 = r1 < (1u << 24);
    const u32 rn0 = low0 ? (b << 8) : b, rn1 = low1 ? (r1 << 8) : r1;
    const u32 cn0 = low0 ? ((code << 8) | nb) : code, cn1 = low1 ? ((c1 << 8) | nb) : c1;
    const u32 is1 = (code >= b);
    q[m] = (u16)(is1 ? t1 : t0);
    range = is1 ? rn1 : rn0;
    code = is1 ? cn1 : cn0;
    p += is1 ? low1 : low0;
    m = (m << 1) | is1;
    t = is1 ? (pair >> 16) : (pair & 0xffffu);
  };
  auto treeLast = [&](u16* q, u32& m, u32 t) INLINE {
    const u32 b = (range >> 11) * t;
    const u32 nb = *p;
    const u32 c1 = code - b, r1 = range - b;
    const u32 t0 = t + ((2048 - t) >> 5), t1 = t - (t >> 5);
    const u32 low0 = b < (1u << 24), low1 = r1 < (1u << 24);
    const u32 rn0 = low0 ? (b << 8) : b, rn1 = low1 ? (r1 << 8) : r1;
    const u32 cn0 = low0 ? ((code << 8) | nb) : code, cn1 = low1 ? ((c1 << 8) | nb) : c1;
    const u32 is1 = (code >= b);
    q[m] = (u16)(is1 ? t1 : t0);
    range = is1 ? rn1 : rn0;
    code = is1 ? cn1 : cn0;
    p += is1 ? low1 : low0;
    m = (m << 1) | is1;
  };
  auto tree3 = [&](u16* q) INLINE -> u32 {
    u32 m = 1, t = q[1];
    treeStep(q, m, t); treeStep(q, m, t); treeLast(q, m, t);
    return m - 8;
  };
  auto tree6 = [&](u16* q) INLINE -> u32 {
    u32 m = 1, t = q[1];
    treeStep(q, m, t); treeStep(q, m, t); treeStep(q, m, t);
    treeStep(q, m, t); treeStep(q, m, t); treeLast(q, m, t);
    return m - 64;
  };
  auto tree8 = [&](u16* q) INLINE -> u32 {
    u32 m = 1, t = q[1];
    treeStep(q, m, t); treeStep(q, m, t); treeStep(q, m, t); treeStep(q, m, t);
    treeStep(q, m, t); treeStep(q, m, t); treeStep(q, m, t); treeLast(q, m, t);
    return m - 256;
  };
  auto length = [&](Len& l, u32 ps) INLINE -> u32 {
    if (!bit(&l.choice)) return tree3(l.low[ps]);
    if (!bit(&l.choice2)) return tree3(l.mid[ps]) + 8;
    return tree8(l.high) + 16;
  };

  while (at < end) {
    if (p > limit) { ok = !whole; break; }
    const u32 ps = (at + nOff) & pm;
    if (!bit(&P->match[st][ps])) { // one byte
      u16* const q = lit + 0x300u * ((((at + nOff) & lm) << lc) + (prev >> lcShift));
      u32 s = 1;
      if (st < 7) {
        u32 t = q[1];
        treeStep(q, s, t); treeStep(q, s, t); treeStep(q, s, t); treeStep(q, s, t);
        treeStep(q, s, t); treeStep(q, s, t); treeStep(q, s, t); treeLast(q, s, t);
      } else {
        u32 m = w[at > r0 ? at - r0 - 1 : at + size - r0 - 1], o = 256;
        #define MBIT do { m <<= 1; const u32 b = m & o, v = bbit(q + o + b + s); s = (s << 1) | v; o &= v ? b : ~b; } while (0)
        MBIT; MBIT; MBIT; MBIT; MBIT; MBIT; MBIT; MBIT;
        #undef MBIT
      }
      prev = s & 0xffu;
      w[at++] = (u8)prev;
      st = kLitState[st];
      continue;
    }
    if (!bit(&P->rep[st])) { // a copy from a new distance
      len = length(P->len, ps);
      const u32 slot = tree6(P->slot[len < 3 ? len : 3]);
      r3 = r2; r2 = r1; r1 = r0;
      st = kMatchState[st];
      r0 = slot;
      if (slot >= 4) {
        u32 bits = (slot >> 1) - 1;
        r0 = (2u | (slot & 1u)) << bits;
        if (slot < 14) {
          u16* const q = P->special + r0 - slot;
          u32 m = 1;
          for (u32 i = 0; i < bits; i++) {
            const u32 v = bbit(q + m);
            m = (m << 1) | v;
            r0 += v << i;
          }
        } else {
          u32 d = 0;
          for (bits -= 4; bits; bits--) {
            range >>= 1;
            code -= range;
            const u32 t = 0u - (code >> 31);
            code += range & t;
            d = (d << 1) + t + 1;
            norm();
          }
          r0 += d << 4;
          u16* const q = P->align;
          u32 m = 1, v;
          v = bbit(q + m); m = (m << 1) | v; r0 += v;
          v = bbit(q + m); m = (m << 1) | v; r0 += v << 1;
          v = bbit(q + m); m = (m << 1) | v; r0 += v << 2;
          v = bbit(q + m); r0 += v << 3;
        }
      }
      if (r0 == 0xffffffffu) { ended = true; len = 0; break; }
    } else { // from one of the last four
      if (!full && (at - atStart) + seenLo == 0) { ok = false; break; }
      if (!bit(&P->rep0[st])) {
        if (!bit(&P->rep0Long[st][ps])) {
          if (r0 >= size || (!full && r0 >= (at - atStart) + seenLo)) { ok = false; break; }
          prev = w[at > r0 ? at - r0 - 1 : at + size - r0 - 1];
          w[at++] = (u8)prev;
          st = kShortRepState[st];
          continue;
        }
      } else {
        u32 d;
        if (!bit(&P->rep1[st])) d = r1;
        else { if (!bit(&P->rep2[st])) d = r2; else { d = r3; r3 = r2; } r2 = r1; }
        r1 = r0; r0 = d;
      }
      len = length(P->repLen, ps);
      st = kRepState[st];
    }
    len += 2;
    if (r0 >= size || (!full && r0 >= (at - atStart) + seenLo)) { ok = false; break; }
    const u32 k = end - at < len ? end - at : len;
    copyMatch(w, size, at, r0, k);
    prev = w[at - 1];
    len -= k;
    if (len) break;
  }
  const u32 prod = at - atStart;
  left -= prod; seen += prod; rest = len; pos = at;
  rep[0] = r0; rep[1] = r1; rep[2] = r2; rep[3] = r3;
  ::st = st; ::range = range; ::code = code; ptr = p;
  return ok;
}

extern "C" {
__attribute__((export_name("input"))) u8* input() { return in; }
__attribute__((export_name("window"))) u8* window() { return win; }
__attribute__((export_name("used"))) u32 usedBytes() { return used; } // of the input
__attribute__((export_name("from"))) u32 fromByte() { return from; } // the new bytes in the window: from `from`
__attribute__((export_name("to"))) u32 toByte() { return pos; } // to `to`
// second: LZMA2; b: the first byte of LZMA's properties; contents: size when unpacked. 0: not possible, too little memory for example
__attribute__((export_name("init"))) int init(int second, u32 b, u32 dictionary, double contents) {
  two = second; left = (u64)contents; started = ended = false; needDict = needProps = needState = true; pos = used = from = rest = chunkIn = chunkOut = 0; seen = 0; u64 size = dictionary < 1 << 16 ? 1 << 16 : dictionary; if (size > left) size = left < 1 << 16 ? 1 << 16 : left; winSize = (u32)size;
  room = two ? 4 : 12; if (!two) { if (!props((u8)b)) return 0; room = lc + lp; } u64 a = ((u64)(unsigned long)&__heap_base + 63) & ~63ull; P = (Probs*)a; a += sizeof(Probs) + 63 & ~63ull; lit = (u16*)a; a += (0x600ull << room) + 63 & ~63ull; in = (u8*)a; a += INPUT + PAD; win = (u8*)a; a += size;
  const u64 have = (u64)__builtin_wasm_memory_size(0) << 16; if (a > 0xffff0000ull) return 0; if (a > have && __builtin_wasm_memory_grow(0, (a - have + 65535) >> 16) == (unsigned long)-1) return 0; if (!two) resetState(); return 1; }

// Run starting at `in + off` with `n` packed bytes available, producing up to `maxOut` bytes (clamped to window wrap)
__attribute__((export_name("runAt"))) int runAt(u32 off, u32 n, int last, u32 maxOut) {
  const u8 *start = in + off, *p = start, *stop = start + n;
  __builtin_memset(in + off + n, 0, PAD);
  if (pos == winSize) pos = 0;
  from = pos; used = 0;
  if (!left || ended) return END;
  u32 cap = maxOut ? maxOut : PIECE;
  u32 end = winSize - pos < cap ? winSize : pos + cap;
  if (end - pos > left) end = pos + (u32)left;
  int r = PART;
  if (!two) {
    if (!started) {
      if (n < 5) return last ? DAMAGED : MORE;
      if (p[0]) return DAMAGED;
      code = p[1] << 24 | p[2] << 16 | p[3] << 8 | p[4];
      range = 0xffffffffu; p += 5; started = true;
    }
    if (!decode(end, p, stop, last)) return DAMAGED;
    if (pos < end && !ended) r = last ? DAMAGED : MORE;
  } else {
    while (pos < end) {
      if (!chunkOut) {
        const u32 have = stop - p; if (!have) { r = MORE; break; }
        const u8 c = p[0]; if (!c) { ended = true; p++; break; }
        const bool packed = c & 0x80; if (!packed && c > 2) return DAMAGED;
        const u32 head = !packed ? 3 : c >= 0xc0 ? 6 : 5; if (have < head) { r = MORE; break; }
        const u32 out = (packed ? (c & 0x1f) << 16 : 0) + (p[1] << 8 | p[2]) + 1;
        const u32 size = packed ? (p[3] << 8 | p[4]) + 1 : out;
        if (have < head + size) { r = MORE; break; }
        if (c == 1 || c >= 0xe0) { needDict = false; seen = 0; } else if (needDict) return DAMAGED;
        if (packed) {
          if (c >= 0xc0) { if (!props(p[5])) return DAMAGED; needProps = false; } else if (needProps) return DAMAGED;
          if (c >= 0xa0) { resetState(); needState = false; } else if (needState) return DAMAGED;
          const u8* q = p + head; if (size < 5 || q[0]) return DAMAGED;
          code = q[1] << 24 | q[2] << 16 | q[3] << 8 | q[4];
          range = 0xffffffffu; p += head + 5; chunkIn = size - 5;
        } else { p += head; chunkIn = size; }
        plain = !packed; chunkOut = out;
      }
      const u32 k = end - pos < chunkOut ? end - pos : chunkOut, was = pos; const u8* q = p;
      if (plain) { __builtin_memcpy(win + pos, p, k); p += k; pos += k; seen += k; left -= k; }
      else if (!decode(pos + k, p, p + chunkIn, true) || ended) return DAMAGED;
      if ((u32)(p - q) > chunkIn) return DAMAGED;
      chunkIn -= p - q; chunkOut -= pos - was;
      if (!chunkOut) { if (rest) return DAMAGED; p += chunkIn; chunkIn = 0; }
    }
  }
  used = p - start;
  if (r == MORE && last) return DAMAGED;
  return ended || !left ? END : r;
}

// n packed bytes are there, last: no more will come. MORE: needs more (those not `used` first, then new ones), PART: call again, END, or DAMAGED
__attribute__((export_name("run"))) int run(u32 n, int last) { return runAt(0, n, last, PIECE); }
}
