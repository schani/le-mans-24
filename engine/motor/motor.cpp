// The motors of the cars, simulated by firing-order.cpp (https://github.com/Meenic/firing-order, MIT license, see LICENSE) instead of played from the game's samples. One slot per audible motor.
// Each is a whole engine simulation with its own microphone; here come the distance, the direction and the Doppler effect, which are those the game calculates for the car. Used by web/motor.js.
#include "std.h"
#define private public // an engine measures its loudness at its start, which takes 0.1 s of computing: here that comes from a table (levels.h, see build.sh)
#include "firing-order.inc"
#undef private
#include "cars.h"
#define OUT(type, name) extern "C" __attribute__((export_name(#name))) type name
struct Level { double exhaust, intake, mechanics, drag; }; static const Level LEVELS[] = {
#include "levels.h"
{}};
// ---- memory: one arena for what stays, one for each slot
extern unsigned char __heap_base; struct Arena { unsigned char *at, *start, *end; }; static Arena all, *arena = &all; static size_t top; static const size_t ROOM = 512 << 10;
static unsigned char *take(size_t n) { if (!top) top = (size_t)&__heap_base + 15 & ~(size_t)15; unsigned char *p = (unsigned char *)top; top += n + 15 & ~(size_t)15; const size_t have = __builtin_wasm_memory_size(0) << 16; if (top > have && __builtin_wasm_memory_grow(0, top - have + 65535 >> 16) == (size_t)-1) __builtin_trap(); return p; }
static Arena room(size_t n) { unsigned char *p = take(n); return {p, p, p + n}; }
void *operator new(size_t n) { n = n + 15 & ~(size_t)15; if (arena->at + n > arena->end) __builtin_trap(); void *p = arena->at; arena->at += n; return p; } void *operator new[](size_t n) { return operator new(n); } void operator delete(void *) noexcept {} void operator delete(void *, size_t) noexcept {}
extern "C" int __cxa_atexit(void *, void *, void *) { return 0; }
// ---- the slots
static const int BLOCK = 2048, STORE = 2 * BLOCK + 16; static const std::vector<EngineSpec> *cars;
struct Place { float gain = 0, pan = 0, width = 1, doppler = 1, dull = 1; }; // pan -1 to 1; width of the stereo picture; dull: share of each new sample in the low-pass filter that stands for the air
struct Slot { Arena memory; Engine *engine; Studio *studio; double rpm, gas; bool cut; Place now, next; double fade, at; int have; float store[STORE][2], air[2][2]; }; // fade: starts below 0, for the simulation needs 0.05 s to settle; store: sound at the car, at: how far it has been heard
static Slot *slots; static float mixed[BLOCK][2];
OUT(int, init)(int n) { all = room(256 << 10); arena = &all; cars = new std::vector<EngineSpec>(makeCars()); slots = (Slot *)take(n * sizeof(Slot)); for (int i = 0; i < n; i++) { slots[i].memory = {}; slots[i].engine = nullptr; } return (int)cars->size(); }
OUT(const char *, names)(int car) { return (*cars)[car].name.c_str(); } OUT(const char *, text)(int car) { return (*cars)[car].blurb.c_str(); } OUT(double, redline)(int car) { return (*cars)[car].redline; } OUT(double, idle)(int car) { return (*cars)[car].idle; }
OUT(float *, mix)() { return mixed[0]; } OUT(void, clear)() { for (auto &m : mixed) m[0] = m[1] = 0; }
// how an engine sees itself: for the table
OUT(const Level *, measure)(int car) { static Level l; if (!slots[0].memory.start) slots[0].memory = room(ROOM); slots[0].memory.at = slots[0].memory.start; arena = &slots[0].memory; slots[0].engine = nullptr; Engine *e = new Engine((*cars)[car], true); arena = &all; l = {e->gEx, e->gIn, e->gMech, e->dragK}; return &l; }
// a car comes within earshot. The motor has been running for a moment (speed 0 to 1: rpm as part of its redline)
static void sound(Slot &s, float (*to)[2], int n) { s.engine->hold(s.rpm, s.gas, s.cut, true, n / (double)RATE); s.studio->render(*s.engine, to[0], n); }
OUT(int, begin)(int slot, int car, int seed, double speed, double gas) { Slot &s = slots[slot]; if (!s.memory.start) s.memory = room(ROOM); s.memory.at = s.memory.start; arena = &s.memory; const EngineSpec &spec = (*cars)[car]; const Level &l = LEVELS[car]; Engine *e = s.engine = new Engine(spec, false, seed); s.studio = new Studio(); arena = &all;
  e->gEx = l.exhaust; e->gIn = l.intake; e->gMech = l.mechanics; e->dragK = l.drag; e->warmStart(); s.rpm = __builtin_fmax(0.9 * spec.idle, speed * spec.redline); s.gas = gas; s.cut = false; e->hold(s.rpm, gas); e->heat = 0.8; e->turbo = gas * speed; s.studio->volume = 1; s.fade = -0.6; s.at = 1; s.have = 0; s.now = {}; s.air[0][0] = s.air[0][1] = s.air[1][0] = s.air[1][1] = 0;
  sound(s, s.store, 4); s.have = 4; return (int)(s.memory.at - s.memory.start); }
OUT(void, end)(int slot) { slots[slot].engine = nullptr; }
// what the driver does, and where the car is: both change evenly over the next block
OUT(void, drive)(int slot, double speed, double gas, int cut) { Slot &s = slots[slot]; if (!s.engine) return; s.rpm = __builtin_fmax(0.9 * s.engine->spec.idle, speed * s.engine->spec.redline); s.gas = gas; s.cut = cut; }
OUT(void, clunk)(int slot, double strength) { if (slots[slot].engine) slots[slot].engine->click(strength); }
OUT(void, place)(int slot, float gain, float pan, float width, float doppler, float hertz) { const float d = 1 - std::exp(-2 * PI * hertz / RATE); slots[slot].next = {gain, pan, width, __builtin_fminf(1.9f, __builtin_fmaxf(0.5f, doppler)), d}; if (slots[slot].fade < 0) slots[slot].now = slots[slot].next; }
// adds n (up to 2048) samples of a motor to the mixture
OUT(void, play)(int slot, int n) { Slot &s = slots[slot]; if (!s.engine) return; const Place a = s.now, b = s.next; const double step = (double)(b.doppler - a.doppler) / n; double at = s.at, speed = a.doppler;
  const int need = (int)(at + n * (a.doppler + b.doppler) / 2.0) + 4, more = need - s.have; if (more > 0) { sound(s, s.store + s.have, more); s.have = need; }
  const float per = 1.0f / n; float (*air)[2] = s.air; auto side = [](float p, int right) { const float x = right ? -p : p; return x <= 0 ? 1.0f : (1 - x) * __builtin_sqrtf(1 - x); };
  const float l0 = a.gain * side(a.pan, 0), l1 = b.gain * side(b.pan, 0), r0 = a.gain * side(a.pan, 1), r1 = b.gain * side(b.pan, 1);
  for (int i = 0; i < n; i++) { const float t = i * per; const int k = (int)at; const float f = at - k; float v[2];
    for (int c = 0; c < 2; c++) { const float p = s.store[k - 1][c], q = s.store[k][c], r = s.store[k + 1][c], u = s.store[k + 2][c]; v[c] = q + 0.5f * f * (r - p + f * (2 * p - 5 * q + 4 * r - u + f * (3 * (q - r) + u - p))); }
    const float mid = (v[0] + v[1]) * 0.5f, wide = (v[0] - v[1]) * 0.5f * (a.width + (b.width - a.width) * t), dull = a.dull + (b.dull - a.dull) * t; v[0] = mid + wide; v[1] = mid - wide;
    for (int c = 0; c < 2; c++) { air[0][c] += dull * (v[c] - air[0][c]); air[1][c] += dull * (air[0][c] - air[1][c]); }
    const float g = __builtin_fmax(0, s.fade); if (s.fade < 1) s.fade += 1.0 / 4410; mixed[i][0] += air[1][0] * g * (l0 + (l1 - l0) * t); mixed[i][1] += air[1][1] * g * (r0 + (r1 - r0) * t); at += speed; speed += step; }
  const int gone = (int)at - 1; for (int i = gone; i < s.have; i++) { s.store[i - gone][0] = s.store[i][0]; s.store[i - gone][1] = s.store[i][1]; } s.have -= gone; s.at = at - gone; s.now = b; }
