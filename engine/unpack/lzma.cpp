// Unpacks LZMA and LZMA2 (the usual contents of 7z archives), piece by piece: the page puts packed bytes at input(), calls run(), and finds the new unpacked bytes in the window.
// Written after the format's public description. The window is as large as the archive's dictionary, or as the contents if they are smaller.
typedef unsigned char u8; typedef unsigned short u16; typedef unsigned u32; typedef unsigned long long u64;
extern u8 __heap_base; static const u32 INPUT = 1 << 21, PAD = 64, PIECE = 1 << 20; // a piece: what one call gives at most
enum { MORE = 0, PART = 1, END = 2, DAMAGED = -1 };
struct Len { u16 choice, choice2, low[16][8], mid[16][8], high[256]; };
struct Probs { u16 match[12][16], rep[12], rep0[12], rep1[12], rep2[12], rep0Long[12][16], slot[4][64], special[128], align[16]; Len len, repLen; };
static u8 *in, *win; static Probs* P; static u16* lit; static u32 winSize, pos, used, from; static u64 left, seen; // seen: bytes since the dictionary was last cleared
static u32 rep[4], st, range, code, lc, lp, pb, room, rest, chunkIn, chunkOut; static bool two, started, ended, plain, needDict, needProps, needState; // rest: of a match that did not fit into the piece

static void clear(u16* p, u32 n) { for (u32 i = 0; i < n; i++) p[i] = 1024; }
static void resetState() { clear((u16*)P, sizeof(Probs) / 2); clear(lit, 0x300u << (lc + lp)); rep[0] = rep[1] = rep[2] = rep[3] = 0; st = 0; rest = 0; }
static bool props(u8 b) { if (b >= 225) return false; lc = b % 9; b /= 9; lp = b % 5; pb = b / 5; return lc + lp <= room; }

// up to `end` in the window; without `whole`, only while the longest possible symbol (20 bytes) is surely there. false: damaged
static bool decode(u32 end, const u8*& ptr, const u8* stop, bool whole) {
  const u8* p = ptr; u32 range = ::range, code = ::code, st = ::st, r0 = rep[0], at = pos, len = rest; u8* const w = win; const u32 size = winSize, pm = (1u << pb) - 1, lm = (1u << lp) - 1; const u8* limit = whole ? stop + 8 : stop - 20; u64 n = seen; bool ok = true;
#define INLINE __attribute__((always_inline))
  auto fill = [&]() INLINE { if (range < 1u << 24) { range <<= 8; code = code << 8 | *p++; } };
  auto bit = [&](u16* q) INLINE -> u32 { fill(); const u32 t = *q, b = (range >> 11) * t; if (code < b) { range = b; *q = t + ((2048 - t) >> 5); return 0; } range -= b; code -= b; *q = t - (t >> 5); return 1; };
  auto tree = [&](u16* q, u32 bits) INLINE -> u32 { u32 m = 1; for (u32 i = 0; i < bits; i++) m = m << 1 | bit(q + m); return m - (1u << bits); };
  auto length = [&](Len& l, u32 ps) INLINE -> u32 { return !bit(&l.choice) ? tree(l.low[ps], 3) : !bit(&l.choice2) ? tree(l.mid[ps], 3) + 8 : tree(l.high, 8) + 16; };
  while (at < end) {
    if (!len) {
      if (p > limit) { ok = !whole; break; } const u32 ps = (u32)n & pm;
      if (!bit(&P->match[st][ps])) { // one byte
        const u32 before = at ? w[at - 1] : n ? w[size - 1] : 0; u16* q = lit + 0x300 * ((((u32)n & lm) << lc) + (before >> (8 - lc))); u32 s = 1;
        if (st < 7) do s = s << 1 | bit(q + s); while (s < 256);
        else { u32 m = w[at > r0 ? at - r0 - 1 : at + size - r0 - 1], o = 256; do { m <<= 1; const u32 b = m & o, v = bit(q + o + b + s); s = s << 1 | v; o &= v ? b : ~b; } while (s < 256); }
        w[at++] = (u8)s; n++; st = st < 4 ? 0 : st < 10 ? st - 3 : st - 6; continue; }
      if (!bit(&P->rep[st])) { // a copy from a new distance
        len = length(P->len, ps); const u32 slot = tree(P->slot[len < 3 ? len : 3], 6); rep[3] = rep[2]; rep[2] = rep[1]; rep[1] = r0; st = st < 7 ? 7 : 10; r0 = slot;
        if (slot >= 4) { u32 bits = (slot >> 1) - 1; r0 = (2 | (slot & 1)) << bits; u16* q = P->align;
          if (slot < 14) q = P->special + r0 - slot; else { u32 d = 0; for (bits -= 4; bits; bits--) { fill(); range >>= 1; code -= range; const u32 t = 0 - (code >> 31); code += range & t; d = (d << 1) + t + 1; } r0 += d << 4; bits = 4; }
          u32 m = 1; for (u32 i = 0; i < bits; i++) { const u32 v = bit(q + m); m = m << 1 | v; r0 += v << i; } }
        if (r0 == 0xffffffff) { ended = true; len = 0; break; } }
      else { // from one of the last four
        if (!n) { ok = false; break; }
        if (!bit(&P->rep0[st])) { if (!bit(&P->rep0Long[st][ps])) { if (r0 >= n || r0 >= size) { ok = false; break; } w[at] = w[at > r0 ? at - r0 - 1 : at + size - r0 - 1]; at++; n++; st = st < 7 ? 9 : 11; continue; } }
        else { u32 d; if (!bit(&P->rep1[st])) d = rep[1]; else { if (!bit(&P->rep2[st])) d = rep[2]; else { d = rep[3]; rep[3] = rep[2]; } rep[2] = rep[1]; } rep[1] = r0; r0 = d; }
        len = length(P->repLen, ps); st = st < 7 ? 8 : 11; }
      len += 2; if (r0 >= n || r0 >= size) { ok = false; break; } }
    u32 k = end - at < len ? end - at : len; len -= k; n += k; u32 s = at > r0 ? at - r0 - 1 : at + size - r0 - 1;
    if (r0 >= k && s + k <= size) { __builtin_memcpy(w + at, w + s, k); at += k; } else while (k--) { w[at++] = w[s++]; if (s == size) s = 0; } }
  left -= n - seen; seen = n; rest = len; pos = at; rep[0] = r0; ::st = st; ::range = range; ::code = code; ptr = p; return ok; }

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
// n packed bytes are there, last: no more will come. MORE: needs more (those not `used` first, then new ones), PART: call again, END, or DAMAGED
__attribute__((export_name("run"))) int run(u32 n, int last) {
  const u8 *p = in, *stop = in + n; for (u32 i = 0; i < PAD; i++) in[n + i] = 0; if (pos == winSize) pos = 0; from = pos; used = 0; if (!left || ended) return END;
  u32 end = winSize - pos < PIECE ? winSize : pos + PIECE; if (end - pos > left) end = pos + (u32)left; int r = PART;
  if (!two) { if (!started) { if (n < 5) return last ? DAMAGED : MORE; if (p[0]) return DAMAGED; code = p[1] << 24 | p[2] << 16 | p[3] << 8 | p[4]; range = 0xffffffff; p += 5; started = true; } if (!decode(end, p, stop, last)) return DAMAGED; if (pos < end && !ended) r = last ? DAMAGED : MORE; }
  else while (pos < end) {
    if (!chunkOut) { const u32 have = stop - p; if (!have) { r = MORE; break; } const u8 c = p[0]; if (!c) { ended = true; p++; break; } const bool packed = c & 0x80; if (!packed && c > 2) return DAMAGED; const u32 head = !packed ? 3 : c >= 0xc0 ? 6 : 5; if (have < head) { r = MORE; break; }
      const u32 out = (packed ? (c & 0x1f) << 16 : 0) + (p[1] << 8 | p[2]) + 1, size = packed ? (p[3] << 8 | p[4]) + 1 : out; if (have < head + size) { r = MORE; break; }
      if (c == 1 || c >= 0xe0) { needDict = false; seen = 0; } else if (needDict) return DAMAGED;
      if (packed) { if (c >= 0xc0) { if (!props(p[5])) return DAMAGED; needProps = false; } else if (needProps) return DAMAGED; if (c >= 0xa0) { resetState(); needState = false; } else if (needState) return DAMAGED; const u8* q = p + head; if (size < 5 || q[0]) return DAMAGED; code = q[1] << 24 | q[2] << 16 | q[3] << 8 | q[4]; range = 0xffffffff; p += head + 5; chunkIn = size - 5; } else { p += head; chunkIn = size; }
      plain = !packed; chunkOut = out; }
    const u32 k = end - pos < chunkOut ? end - pos : chunkOut, was = pos; const u8* q = p;
    if (plain) { __builtin_memcpy(win + pos, p, k); p += k; pos += k; seen += k; left -= k; } else if (!decode(pos + k, p, p + chunkIn, true) || ended) return DAMAGED;
    if ((u32)(p - q) > chunkIn) return DAMAGED; chunkIn -= p - q; chunkOut -= pos - was; if (!chunkOut) { if (rest) return DAMAGED; p += chunkIn; chunkIn = 0; } }
  used = p - in; if (r == MORE && last) return DAMAGED; return ended || !left ? END : r; }
}
