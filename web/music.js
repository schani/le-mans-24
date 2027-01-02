// Audio from the user's disc. As in engine/sound.cpp, the AICA reads the low nibble first.
// Each channel keeps its own predictor across all the blocks of a stream.
const scale = [230, 230, 230, 230, 307, 409, 512, 614], INV = 1 / 32768;
function decode(data, start, samples, block, stride) {
  const out = new Float32Array(samples); let q = 127, v = 0, i = 0;
  for (let base = start; i < samples; base += stride) {
    const end = i + block * 2 < samples ? i + block * 2 : samples, pairs = base + ((end - i) >> 1);
    for (let p = base; p < pairs; p++) {
      const b = data[p];
      let n = b & 15, k = n & 7, d = (q * (2 * k + 1)) >> 3; if (d > 32767) d = 32767;
      v = n & 8 ? v - d : v + d; if (v < -32768) v = -32768; else if (v > 32767) v = 32767;
      q = (q * scale[k]) >> 8; if (q < 127) q = 127; else if (q > 24576) q = 24576;
      out[i++] = v * INV;
      n = b >> 4; k = n & 7; d = (q * (2 * k + 1)) >> 3; if (d > 32767) d = 32767;
      v = n & 8 ? v - d : v + d; if (v < -32768) v = -32768; else if (v > 32767) v = 32767;
      q = (q * scale[k]) >> 8; if (q < 127) q = 127; else if (q > 24576) q = 24576;
      out[i++] = v * INV;
    }
    if (i < end) {
      const n = data[pairs] & 15, k = n & 7; let d = (q * (2 * k + 1)) >> 3; if (d > 32767) d = 32767;
      v = n & 8 ? v - d : v + d; if (v < -32768) v = -32768; else if (v > 32767) v = 32767;
      q = (q * scale[k]) >> 8; if (q < 127) q = 127; else if (q > 24576) q = 24576;
      out[i++] = v * INV;
    }
  }
  return out;
}
function findBounds(channels, samples) {
  let first = samples, last = -1;
  for (let ch = 0; ch < channels.length; ch++) {
    const c = channels[ch];
    for (let i = 0; i < first; i++) { const v = c[i]; if (v > 0.015 || v < -0.015) { first = i; break; } }
    for (let i = samples - 1; i > last; i--) { const v = c[i]; if (v > 0.015 || v < -0.015) { last = i; break; } }
  }
  return [first === samples ? -1 : first, last];
}
export function stream(data) {
  const h = new DataView(data.buffer, data.byteOffset, data.byteLength), word = i => h.getUint32(i * 4, true);
  const rate = word(1), block = word(3), count = word(4), samples = word(5);
  if (word(0) !== 1 || word(2) !== 4 || word(6) !== 2 || rate !== 44100 || block !== 4096 || !samples || samples > count * block * 2 || data.length !== 2048 + count * block * 2) throw Error('Unknown menu stream');
  const channels = [decode(data, 2048, samples, block, block * 2), decode(data, 2048 + block, samples, block, block * 2)];
  // The track fades away. Leave that fade, skip the quiet leader and the padding at the end.
  const [f, l] = findBounds(channels, samples);
  const start = Math.max(0, f - 128), end = Math.min(samples, l + 256);
  if (end - start < rate) throw Error('Empty menu stream');
  for (const c of channels) for (let i = 0; i < 128; i++) { c[start + i] *= i / 128; c[end - 1 - i] *= i / 128; }
  const raw = data.byteOffset === 0 && data.byteLength === data.buffer.byteLength ? data : data.slice();
  return { rate, channels, start, end, raw };
}
export function sounds(data) {
  const h = new DataView(data.buffer, data.byteOffset, data.byteLength);
  return [10, 4, 5].map(i => {
    const word = k => h.getUint32(4 + i * 44 + k * 4, true), offset = word(1), bytes = word(2), rate = word(3);
    if (word(5) !== 4 || offset + bytes > data.length || !bytes) throw Error('Unknown menu sound');
    const c = decode(data, offset, bytes * 2, bytes, bytes);
    for (let j = 0; j < 64; j++) { c[j] *= j / 64; c[c.length - 1 - j] *= j / 64; }
    return { rate, channels: [c] };
  });
}
const drop = ch => { for (const c of ch) try { c.buffer.transfer(0); } catch {} };

// Keep one source running across all three posters. Release the 36 MB decoded AudioBuffer during a race
// and rebuild it from the 4.5 MB ADPCM stream when returning to the posters.
export class MenuSound {
  constructor(saved) {
    this.saved = saved; this.active = false;
    const unlock = e => {
      if (!e.isTrusted) return;
      this.unlocked = true;
      if (this.active) this.play();
    };
    for (const event of ['pointerdown', 'keydown', 'click']) addEventListener(event, unlock, true);
    document.addEventListener('visibilitychange', () => this.show(this.active));
  }
  reset() { this.show(false); this.release(); this.clips = this.track = this.effects = this.raw = null; }
  release() {
    if (!this.source) return;
    if (this.ctx && this.startedAt != null && this.loopLen > 0) {
      this.resumeAt = this.loopStart + ((this.resumeAt - this.loopStart + Math.max(0, this.ctx.currentTime - this.startedAt)) % this.loopLen);
    }
    try { this.source.stop(); } catch {}
    this.source.disconnect(); this.source.buffer = null; this.source = null; this.startedAt = null;
  }
  load({ track, effects }) {
    this.effects = effects;
    if (track?.raw) this.raw = track.raw;
    if (this.active && this.unlocked && !document.hidden && this.saved.music && self.AudioContext) {
      this.track = track; this.play();
    } else {
      if (track?.channels) drop(track.channels);
      this.track = track?.raw ? null : track;
      this.play();
    }
  }
  show(active) {
    this.active = active; clearTimeout(this.stop);
    if (document.hidden) this.ctx?.suspend();
    else if (active) { this.play(); this.level(); }
    else if (this.ctx) { this.level(); this.stop = setTimeout(() => { if (!this.active && !document.hidden) { if (this.raw) this.release(); this.ctx.suspend(); } }, 350); }
  }
  level() {
    if (!this.ctx) return;
    const now = this.ctx.currentTime, vol = this.saved.volume ** 2;
    this.gain.gain.setTargetAtTime(this.active && this.saved.music ? vol * 0.39 : 0, now, this.active ? 0.12 : 0.045);
    this.fx.gain.setTargetAtTime(this.active ? vol : 0, now, 0.025);
    if (this.active && this.saved.music && !this.source && this.raw) this.play();
  }
  buffer({ channels, rate }, free = false) {
    const b = this.ctx.createBuffer(channels.length, channels[0].length, rate);
    channels.forEach((c, i) => { b.copyToChannel(c, i); if (free) try { c.buffer.transfer(0); } catch {} }); return b;
  }
  play() {
    if (!this.active || !this.unlocked || document.hidden || !self.AudioContext) return;
    if (!this.ctx) {
      const c = this.ctx = new AudioContext({ latencyHint: 'interactive' });
      this.gain = c.createGain(); this.gain.gain.value = 0; this.gain.connect(c.destination);
      this.fx = c.createGain(); this.fx.connect(c.destination);
    }
    const c = this.ctx;
    if (c.state === 'suspended') c.resume();
    if (this.effects && !this.clips) { this.clips = this.effects.map(e => this.buffer(e, true)); this.effects = null; this.level(); }
    if (this.source) return;
    if (!this.track) {
      if (!this.raw || !this.saved.music) return;
      this.track = stream(this.raw);
    }
    const tr = this.track; this.track = null;
    const { start, end, rate } = tr, src = this.source = c.createBufferSource();
    src.buffer = this.buffer(tr, true); src.loop = true; src.loopStart = start / rate; src.loopEnd = end / rate;
    this.loopStart = src.loopStart; this.loopLen = (end - start) / rate;
    const at = this.resumeAt != null ? this.resumeAt : src.loopStart;
    this.resumeAt = at; this.startedAt = c.currentTime;
    src.connect(this.gain); this.level(); src.start(0, at);
  }
  tap(key) {
    if (!this.active || !this.clips || document.hidden) return;
    const i = key === 'b' ? 2 : key === 'a' || key === 'start' ? 1 : 0, c = this.ctx, src = c.createBufferSource(), g = c.createGain();
    src.buffer = this.clips[i]; src.connect(g); g.connect(this.fx);
    g.gain.value = i ? 0.8 : 0.1; g.gain.setTargetAtTime(0, c.currentTime + 0.11, 0.025);
    src.start(); src.stop(c.currentTime + 0.26);
  }
}
