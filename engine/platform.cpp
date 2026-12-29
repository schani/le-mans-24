// Platform layer: replacements for the console system library functions the game calls (disc, timer, interrupt chains, exits).
#define NO_FUEL
#include "../build/gen/all.h"
#ifdef LIVE // verification build: memory writes go through the journal, the wrapped original runs in the interpreter
void platWrite(u32 a, u32 v); i32 origCallI(u32 a, i32 x, i32 (*native)(i32)); struct JI { u32 a; operator i32() const { return *(i32 *)hp(a); } void operator=(const JI &o) { *this = (i32)o; } void operator=(i32 v) { platWrite(a, v); } };
#define I(a) JI{(u32)(a)}
#define orig_8c22c420(x) origCallI(0x8c22c420, x, ::orig_8c22c420)
#define orig_8c239f40(x) origCallI(0x8c239f40, x, ::orig_8c239f40)
#endif
extern "C" { i32 js_gd(i32 op, i32 a, i32 b, i32 c); void js_exit(i32 code); i32 js_timer(); void js_chain(i32 op, i32 a, i32 b, i32 c); void hwWrite(u32 a, u32 v, u32 sz); u32 hwRead(u32 a, u32 sz); }
enum { GD_DIRHN, GD_CHDIR, GD_CLOSE, GD_SIZE, GD_SEEK, GD_READ, GD_LOADDIR, GD_SETDIR, GD_OPEN };
// ---- GD-ROM file system (reads complete at once)
i32 fn_8c217374(i32 buf, i32 n) { return js_gd(GD_DIRHN, buf, n, 0); }                 // gdFsCreateDirhn
void fn_8c217380(i32 path) { js_gd(GD_CHDIR, path, 0, 0); }                            // gdFsChangeDir
void fn_8c217398(i32 h) { js_gd(GD_CLOSE, h, 0, 0); }                                  // gdFsClose
i32 fn_8c2173d0(i32 h, i32 out) { i32 n = js_gd(GD_SIZE, h, 0, 0); I(out) = n; return 1; } // gdFsGetFileSize
i32 fn_8c21741e(i32 h, i32 sector, i32 whence) { return js_gd(GD_SEEK, h, sector, whence); } // gdFsSeek
i32 fn_8c217628(i32 h, i32 nsec, i32 buf) { return js_gd(GD_READ, h, nsec, buf); }     // gdFsReqRd32
i32 fn_8c217948(i32 h) { return 1; }                                                   // gdFsGetStat: complete
i32 fn_8c217aa4(i32 h) { return 0; }                                                   // gdFsGetFileError
i32 fn_8c217c22(i32 path, i32 dirhn) { return js_gd(GD_LOADDIR, path, dirhn, 0); }     // gdFsLoadDir
void fn_8c217c4e(i32 dirhn) { js_gd(GD_SETDIR, dirhn, 0, 0); }                         // gdFsSetDir
i32 fn_8c217c7a(i32 name, i32 dirhn) { return js_gd(GD_OPEN, name, dirhn, 0); }        // gdFsOpen
void fn_8c217d02(i32 fn, i32 arg) {}                                                   // gdFsEntryErrFuncAll
i32 fn_8c217d30() { return 1; }                                                        // gdFsGetDrvStat: paused, disc present
// ---- timer, cache, interrupts
i32 fn_8c21e11a() { return js_timer(); }                                               // elapsed ticks of the free-running timer
void fn_8c21e70a(i32 a, i32 n) {}                             // cache maintenance
i32 fn_8c21efc4(i32 ev, i32 fn, i32 prio, i32 arg) { if (ev == 0x900) { Regs g; Frame f(64); g.r[4] = 0x8c21f196; g.r[5] = 0; g.r[15] = g_sp; callAddr(0x8c231b00, g); } js_chain(1, ev, fn, arg); return fn ^ ev << 4; } // add interrupt handler; 0x900 = vertical blank, relayed by the graphics library's callback
void fn_8c21f2cc(i32 id) { js_chain(0, id, 0, 0); }                                    // remove interrupt handler
void fn_8c21d82c(i32 code) { js_exit(code); }                                          // back to the boot menu
// ---- controller bus: commands for a vibration pack go to the host (they would wait forever in the queue of a bus that does not exist)
extern "C" void js_pad(); // the host writes down what is plugged in, as the bus would find out shortly after its start
void fn_8c219430(i32 a, i32 b) { orig_8c219430(a, b); js_pad(); }
extern "C" void js_rumble(i32 unit, i32 op, u32 word); // op 0: vibrate as described by the word (unit/continuous, power, frequency, change); 1: its third byte is the time after which the pack stops by itself
i32 fn_8c219bfc(i32 unit, i32 func, i32 data, i32 n) { if (func != 0x100) return orig_8c219bfc(unit, func, data, n); js_rumble(unit, 0, I(data)); return 0; }
i32 fn_8c219b50(i32 unit, i32 func, i32 a2, i32 a3, i32 a4, i32 data, i32 n) { if (func != 0x100) return orig_8c219b50(unit, func, a2, a3, a4, data, n); js_rumble(unit, 1, I(data)); return 0; }
// ---- graphics chip registers
void fn_8c22f820(i32 r, i32 v) { hwWrite(0xa05f8000 + r, v, 4); }
i32 fn_8c22f82a(i32 r) { return hwRead(0xa05f8000 + r, 4); }
// ---- start-up
void fn_8c21f438() {}                                                                  // bus controller, interrupt vectors, cache mode
i32 fn_8c21848a(i32 n) { return 0; }                                                   // gdFsInit
i32 fn_8c21d7a0() { return 0; }                                                        // television standard: NTSC (the American console)
// ---- graphics library (Kamui): its interrupt handler is called by the host, and only while the library waits
extern "C" { void js_irq(i32 handler); void js_wait(); void js_pump(); }
void fn_8c237f40(i32 handler) { js_irq(handler); I(0x8c2c8b20) = 0x280fec; I(0x8c2c8b24) = 14; I(0x8c2c8b34) = handler; }
void fn_8c237fae() { js_irq(0); }
void fn_8c239b00(i32 reason) { if (reason == 7) js_wait(); else { Regs g; Frame f(64); g.r[4] = reason; g.r[15] = g_sp; callAddr(I(0x8c2c8a88 + reason * 8), g); } } // user callbacks; number 7 = waiting for the hardware
void fn_8c21f196() { js_chain(2, 0x900, 0, 0); }                                        // vertical blank: run the registered handlers
// ---- console settings (flash memory)
i32 fn_8c21d902(i32 out) { I(out) = 0; return 0; }                                     // sound output: stereo
i32 fn_8c21d980(i32 out) { I(out) = I(0x8c00f808); return 0; }                         // language, put there by the host: 1 English, 2 German, 3 French, 4 Spanish, 5 Italian
i32 fn_8c239f40(i32 e) { i32 id = orig_8c239f40(e); js_pump(); return id; }            // submit a list transfer: it completes at once and its interrupts arrive here
i32 fn_8c22c420(i32 scene) { js_wait(); return orig_8c22c420(scene); }                 // render status: polled in a loop
// ---- C runtime
i32 fn_8c011168(i32 buf) { return 0; }                                                 // setjmp: guards C++ try blocks; nothing the game does on a good disc throws (longjmp stops the engine)
// ---- counters: number 6 counts vertical blanks as a float; the main loop spins on it to hold 30 frames per second.
// The third read in a row that sees the same value waits for the next interrupt. (State lives in unused memory below the program.)
f32 fn_8c100340(i32 k) {
  const u32 at = 0x8c2ab318 + k * 4; i32 v = I(at); if (k != 6) return i2f(v);
  if (v != (i32)I(0x8c00f800)) { I(0x8c00f800) = v; I(0x8c00f804) = 1; return i2f(v); }
  i32 n = (i32)I(0x8c00f804) + 1; I(0x8c00f804) = n; if (n > 2) js_wait(); v = I(at); if (v != (i32)I(0x8c00f800)) { I(0x8c00f800) = v; I(0x8c00f804) = 1; } return i2f(v); }
