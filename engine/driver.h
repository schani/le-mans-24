// Environment of the translated sound driver: processor state and memory as the sound chip's ARM sees them.
#pragma once
#include "../verify/sh4rt.h"
extern u32 r[15], pc, spsr, N, Z, C, V; extern i32 clocks; extern bool irqPending; // N Z C V: 0 or 1
u32 getCpsr(); void setCpsr(u32 v, u32 fields); void setSpsr(u32 v, u32 fields); void returnFromException(); void enterInterrupt(); u32 shiftBy(u32 type, u32 v, u32 n, u32 &carry); void mulTime(u32 m); void unknown(u32 a);
u32 rd32(u32 a); u32 rd8(u32 a); void wr32(u32 a, u32 v); void wr8(u32 a, u32 v);
