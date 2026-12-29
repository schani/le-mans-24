// Timer, interrupt and graphics-chip registers, as far as the engine's system code uses them.
// Interrupts are delivered only when the engine waits for something, so a run is reproducible.
const IRQ = { RENDER: 2, VBLANK: 3, TEXDMA: 11, LISTDMA: 19 };
export class Device {
  constructor(engine) { this.e = engine; this.ticks = 0; this.pending = 0; this.handler = 0; this.ta = null; this.vblanks = 0; this.renders = 0; this.base = 0; this.soundAt = 0; this.rtc = 0x5bf0c7e5; } // free-running 12.5 MHz timer; advances with frames and a little with every look at it
  timer() { return (this.ticks += 25) | 0; }
  read(a, n) {
    if (a === 0xffd8000c) return -1 - this.timer() | 0;
    if (a === 0xa05f688c) { this.ticks += this.soundStart ? 4e6 : 5; if (this.soundStart) { this.base += 4e6; this.soundStart = false; } this.sound(); return 0; } // sound bus queue: read before every access to the sound system, which is brought up to date here
    if (a - 0xa0700000 < 0x8000 && a >= 0xa0700000) return this.e.x.soundRead(a & 0x7fff, n);
    if (a === 0xa05f6900) return this.pending; if (a === 0xa05f6904 || a === 0xa05f6908) return 0;
    if (a === 0xa05f8000) return 0x17fd11db; if (a === 0xa05f8004) return 0x11; if (a === 0xa05f689c) return 0x0b;
    if (a === 0xa05f810c) { const line = Math.floor(this.timer() / 396.8) % 525; return line | (line < 3 ? 0x2000 : 0); } // scan line counter
    if (a === 0xa05f7c18 || a === 0xa05f6808) return 0; // transfers finish at once
    if (a === 0xa05f7818) { if (this.soundDone === true) { this.soundDone = 1; return 1; } return 0; } // the music code would send a block twice if it saw the transfer finished before its interrupt has been handled
  }
  write(a, v, n) {
    if (a - 0xa0700000 < 0x8000 && a >= 0xa0700000) { const x = this.e.x, off = (a & 0x7fff) === 0x2c00; const was = off && x.soundRead(0x2c00, 2) & 1; x.soundWrite(a & 0x7fff, v, n); if (was && !(v & 1)) this.soundStart = true; return true; } // (the driver gets time to set itself up when it is started)
    switch (a) {
      case 0xa05f6900: this.pending &= ~v; return true; // acknowledge
      case 0xa05f6908: return true;
      case 0xa05f6808: if (v & 1) this.listDma(); return true;
      case 0xa05f7c18: if (v & 1) { const e = this.e, dst = e.win32(0xa05f7c00), src = e.win32(0xa05f7c04), len = e.win32(0xa05f7c08); e.u8.copyWithin(e.phys(dst), e.phys(src), e.phys(src) + len); this.touched(); this.raise(IRQ.TEXDMA); } return true;
      case 0xa05f7818: if (v & 1 && this.e.win32(0xa05f7814) & 1) this.soundDma(); return true;
      case 0xa05f8144: if (v >>> 31) this.ta.reset(); return true;
      case 0xa05f8014: this.renders++; this.e.render?.(this.ta, this); this.pending |= 7; return true;
    }
    return false;
  }
  // sound up to the present: 44100 samples per second of the 12.5 MHz timer
  sound() { const to = Math.floor(this.ticks * 44100 / 12.5e6), n = to - this.soundAt; if (n > 0) { this.soundAt = to; this.e.x.soundRun(n); } }
  soundDma() { const e = this.e, r = a => e.win32(a), w = (a, v) => { e.u32[e.win(a) >> 2] = v; }, len = r(0xa05f7808), n = len & 0x7fffffff, dst = r(0xa05f7800), src = r(0xa05f7804); this.sound(); if ((dst & 0x1f800000) !== 0x800000) e.log('sound DMA to', dst.toString(16));
    else { const d = e.srm(dst), s = e.phys(src); e.x.touch?.(d, n); e.u8.copyWithin(d, s, s + n); } w(0xa05f7800, dst + n); w(0xa05f7804, src + n); w(0xa05f7808, 0); if (len >>> 31) w(0xa05f7814, 0); this.soundDone = true; }
  touched() { const x = this.e.x; if (x.vramLog) this.e.u32[(x.vramLog() >> 2) + 1] = 1; } // the whole graphics memory counts as changed
  raise(bit) { this.pending |= 1 << bit; }
  listDma() { const e = this.e; const dst = e.win32(0xa05f6800), len = e.win32(0xa05f6804), src = e.regs.get(0xffa00020) >>> 0; const p = e.phys(src);
    if ((dst >>> 24 & 0x1f) === 0x10 && (dst & 0xffffff) < 0x800000) this.feed(p, len >> 2); else if ((dst >>> 24 & 0x1f) === 0x11 || (dst >>> 24 & 0x1f) === 0x13) { e.u8.copyWithin(e.phys(0xa4000000 | dst & 0x7fffff), p, p + len); this.touched(); } else e.log('list DMA to', dst.toString(16)); this.raise(IRQ.LISTDMA); }
  // polygon data sent as a block; what comes through the store queues is read by the engine itself (engine/ta.cpp), which reports finished lists here
  feed(p, words) { this.e.x.taFeed(p, words); } lists(bits) { this.pending |= bits; }
  // run the graphics library's interrupt handler until nothing is pending
  pump() { if (this.inIrq) return 0; this.inIrq = true; let n = 0; try { while (this.handler && this.pending & 0x280fec && n++ < 1000) this.e.x.callIrq(this.handler); while (n < 1000 && (this.soundDone || this.e.x.soundIrq())) { n++; if (this.soundDone) { this.soundDone = false; this.e.chain(0xa60); } else this.e.chain(0xb20); } } finally { this.inIrq = false; } this.pending &= 0x280fec; return n; }
  // the time up to the next vertical blank passes; the sound chip works in the meantime, and what it reports (commands done, sounds finished) is answered at once
  vblank() { const end = Math.max(this.ticks, this.base + Math.floor((this.vblanks + 1) * 12.5e6 * 1001 / 60000)); while (this.ticks < end) { this.ticks = Math.min(end, this.ticks + 2268); this.sound(); if (this.soundDone || this.e.x.soundIrq()) this.pump(); } this.vblanks++; this.e.writePad(); this.raise(IRQ.VBLANK); }
  // time that passes on the console while it reads and unpacks a file; matters for the loading bar only, which is redrawn from time to time (and leaves its colour behind in the renderer)
  spend(ms) { const to = this.ticks + ms * 12500, end = v => this.base + Math.floor(v * 12.5e6 * 1001 / 60000); while (end(this.vblanks + 1) <= to) { this.vblank(); this.pump(); } this.ticks = Math.max(this.ticks, to); }
  // the engine has nothing to do until some interrupt arrives
  wait() { if (this.pump()) return; const go = () => { this.vblank(); this.pump(); }; if (this.e.manual) this.e.gears(); const r = this.e.frame?.(); return r instanceof Promise ? r.then(go) : go(); }
}
