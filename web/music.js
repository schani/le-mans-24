// Audio from the user's disc. As in engine/sound.cpp, the AICA reads the low nibble first.
// Each channel keeps its own predictor across all the blocks of a stream.
const scale = [230, 230, 230, 230, 307, 409, 512, 614];
function decode(data, start, samples, block, stride) {
  const out = new Float32Array(samples); let q = 127, v = 0, i = 0;
  for (let base = start; i < samples; base += stride) {
    const end = Math.min(samples, i + block * 2);
    for (let j = 0; i < end; j++, i++) {
      const n = data[base + (j >> 1)] >> (4 * (j & 1)) & 15, k = n & 7, d = Math.min(32767, q * (2 * k + 1) >> 3);
      v = Math.max(-32768, Math.min(32767, n & 8 ? v - d : v + d));
      q = Math.max(127, Math.min(24576, q * scale[k] >> 8)); out[i] = v / 32768;
    }
  }
  return out;
}
export function stream(data) {
  const h = new DataView(data.buffer, data.byteOffset, data.byteLength), word = i => h.getUint32(i * 4, true);
  const rate = word(1), block = word(3), count = word(4), samples = word(5);
  if (word(0) !== 1 || word(2) !== 4 || word(6) !== 2 || rate !== 44100 || block !== 4096 || !samples || samples > count * block * 2 || data.length !== 2048 + count * block * 2) throw Error('Unknown menu stream');
  const channels = [0, 1].map(i => decode(data, 2048 + block * i, samples, block, block * 2));
  // The track fades away. Leave that fade, skip the quiet leader and the padding at the end.
  const audible = v => Math.abs(v) > 0.015;
  const start = Math.max(0, Math.min(...channels.map(c => c.findIndex(audible))) - 128);
  const end = Math.min(samples, Math.max(...channels.map(c => c.findLastIndex(audible))) + 256);
  if (end - start < rate) throw Error('Empty menu stream');
  for (const c of channels) for (let i = 0; i < 128; i++) { c[start + i] *= i / 128; c[end - 1 - i] *= i / 128; }
  return { rate, channels, start, end };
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

// Keep one source running across all three posters. Suspend its clock during a race.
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
  reset() { this.show(false); this.source?.stop(); this.clips = this.source = this.track = this.effects = null; }
  load({ track, effects }) { this.track = track; this.effects = effects; this.play(); }
  show(active) {
    this.active = active; clearTimeout(this.stop);
    if (document.hidden) this.ctx?.suspend();
    else if (active) { this.play(); this.level(); }
    else if (this.ctx) { this.level(); this.stop = setTimeout(() => this.ctx.suspend(), 350); }
  }
  level() {
    if (!this.ctx) return;
    const now = this.ctx.currentTime, vol = this.saved.volume ** 2;
    this.gain.gain.setTargetAtTime(this.active && this.saved.music ? vol * 0.39 : 0, now, this.active ? 0.12 : 0.045);
    this.fx.gain.setTargetAtTime(this.active ? vol : 0, now, 0.025);
  }
  buffer({ channels, rate }) {
    const b = this.ctx.createBuffer(channels.length, channels[0].length, rate);
    channels.forEach((c, i) => b.copyToChannel(c, i)); return b;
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
    if (this.effects && !this.clips) { this.clips = this.effects.map(e => this.buffer(e)); this.level(); }
    if (!this.track || this.source) return;
    const { start, end, rate } = this.track, src = this.source = c.createBufferSource();
    src.buffer = this.buffer(this.track); this.track = null; src.loop = true; src.loopStart = start / rate; src.loopEnd = end / rate;
    src.connect(this.gain); this.level(); src.start(0, src.loopStart);
  }
  tap(key) {
    if (!this.active || !this.clips || document.hidden) return;
    const i = key === 'b' ? 2 : key === 'a' || key === 'start' ? 1 : 0, c = this.ctx, src = c.createBufferSource(), g = c.createGain();
    src.buffer = this.clips[i]; src.connect(g); g.connect(this.fx);
    g.gain.value = i ? 0.8 : 0.1; g.gain.setTargetAtTime(0, c.currentTime + 0.11, 0.025);
    src.start(); src.stop(c.currentTime + 0.26);
  }
}
