// Memory: one arena, emptied by sim_new(); a separate room for files on their way in, so that they need not stay.
#include "sim.h"
extern unsigned char __heap_base; static size_t top; static const size_t ROOM = 8 << 20, START = 16;
static unsigned char *room() { return (unsigned char *)(((size_t)&__heap_base + START) & ~(size_t)15); }
void sim_clear() { top = (size_t)room() + ROOM; }
void *sim_take(size_t n) { if (!top) sim_clear(); void *p = (void *)top; top += (n + 15) & ~(size_t)15; if (top > (size_t)__builtin_wasm_memory_size(0) << 16) __builtin_trap(); __builtin_memset(p, 0, n); return p; }
static size_t filled; OUTSIDE(void *, sim_room)(int n) { if (n < 0) { filled = 0; return nullptr; } n = (n + 15) & ~15; if (filled + n > ROOM) __builtin_trap(); void *p = room() + filled; filled += n; return p; } // -1: the room is free again
