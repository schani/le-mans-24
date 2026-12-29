// Hand-written equivalents of the compiler's runtime helpers (integer division).
#define NO_FUEL
#include "../build/gen/all.h"
#define DEF(a) 
i32 fn_8c015f54(i32 r0, i32 r1) { return r0 ? (r1 == (i32)0x80000000 && r0 == -1 ? r1 : r1 / r0) : 0; }  // __divls:  r1 / r0
i32 fn_8c016008(i32 r0, i32 r1) { return r0 ? (i32)((u32)r1 / (u32)r0) : 0; }                              // __divlu
i32 fn_8c016100(i32 r0, i32 r1) { return r0 ? (r0 == -1 ? 0 : r1 % r0) : 0; }                              // __modls
i32 fn_8c0161c8(i32 r0, i32 r1) { return r0 ? (i32)((u32)r1 % (u32)r0) : 0; }                              // __modlu
i32 fn_8c017f90(i32 a0, i32 a1) { return a1 ? (a0 == (i32)0x80000000 && a1 == -1 ? a0 : a0 / a1) : a0; }    // signed a0 / a1
i32 fn_8c018030(i32 a0, i32 a1) { return a1 ? (i32)((u32)a0 / (u32)a1) : a0; }                              // unsigned a0 / a1

i32 fn_8c0180c8(i32 a0, i32 a1) { return a1 ? (a1 == -1 ? 0 : a0 % a1) : 0; }                                 // signed a0 % a1
i32 fn_8c01817c(i32 a0, i32 a1) { return a1 ? (i32)((u32)a0 % (u32)a1) : 0; }                              // unsigned a0 % a1
i32 fn_8c0160b0(i32 r0, i32 r1) { return (i16)r0 ? (i16)r1 / (i16)r0 : 0; }                                // 16-bit r1 / r0
void fn_8c010a34(i32 num, i32 den, i32 out) { if (!den) { I(0x8c23d8b8) = 0x44e; return; } i32 q = fn_8c017f90(num, den); I(out) = q; I(out + 4) = num - q * den; } // div()
// inline structure copies and string copy of the compiler runtime
static void words(i32 n, i32 d, i32 s) { for (i32 i = 0; i < n; i += 4) I(d, i) = I(s, i); }
void fn_8c016280(i32 n, i32 d, i32 s) { words(n, d, s); }
void fn_8c01628c(i32 n, i32 d, i32 s) { words(n, d, s); }
void fn_8c016324(i32 n, i32 d, i32 s) { words(n, d, s); }
void fn_8c01644c(i32 n, i32 d, i32 s) { for (i32 i = 0; i < n; i++) U8(d, i) = U8(s, i); }
static void copyStr(i32 d, i32 s) { for (i32 i = 0;; i++) if (!(U8(d, i) = U8(s, i))) return; }
void fn_8c016484(i32 d, i32 s) { copyStr(d, s); }
void fn_8c017f48(i32 d, i32 s) { copyStr(d, s); }                                                      // string copy, no result
void fn_8c21b198(i32 p, i32 n) { do { u32 x = I(p); I(p) = (i32)__builtin_bswap32(x); p += 4; } while (--n); } // byte-swap words
