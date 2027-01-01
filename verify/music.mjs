// node verify/music.mjs <disc folder> [archive.7z]. The browser reads the same image a visitor supplies.
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import { nodeDisc } from '../engine/node.mjs';
import { stream, sounds } from '../web/music.js';
import { browser } from './frame/cdp.mjs';
const dir = process.argv[2] ?? '.', archive = process.argv[3], out = process.env.OUT ?? 'build/shots';
fs.mkdirSync(out, { recursive: true });
const disc = await nodeDisc(dir), track = stream(await disc.load('/MUSICUI.STREAM')), fx = sounds(await disc.load('/UISOUND.KAT'));
const rms = a => Math.sqrt(a.reduce((s, x) => s + x * x, 0) / a.length);
assert.equal(track.rate, 44100); assert.equal(track.channels.length, 2);
const { start, end } = track;
assert.ok((end - start) / track.rate > 105 && (end - start) / track.rate < 107);
for (const c of track.channels) {
  assert.equal(c.length, 4761463); const level = rms(c); assert.ok(level > 0.24 && level < 0.28);
  assert.equal(Math.abs(c[start] - c[end - 1]), 0); assert.ok(Math.abs(c[start + 1] - c[end - 2]) < 0.001);
  assert.ok(rms(c.subarray(start, start + 2048)) > 0.05 && rms(c.subarray(end - 4096, end)) > 0.002);
  console.log('frames', c.length, 'loop', start, end, 'RMS', level);
}
const difference = rms(track.channels[0].map((v, i) => v - track.channels[1][i])); assert.ok(difference > 0.07 && difference < 0.1);
for (const f of fx) { assert.ok(rms(f.channels[0]) > 0.02); assert.ok(f.channels[0].length / f.rate < 1); }
if (process.env.DECODE) process.exit();
if (archive) process.argv[2] = out;
const { server } = await import('../web/serve.mjs'); await new Promise(r => server.listen(0, '127.0.0.1', r));
const b = await browser(['--autoplay-policy=document-user-activation-required']), url = 'http://127.0.0.1:' + server.address().port + '/';
const key = async code => { for (const type of ['keyDown','keyUp']) await b.send('Input.dispatchKeyEvent', { code, type, key: code === 'KeyM' ? 'm' : code }); };
const wait = ms => new Promise(r => setTimeout(r, ms)), check = async expr => { await b.until(expr, 30000); console.log('ok', expr); };
try {
  await b.send('Page.addScriptToEvaluateOnNewDocument', { source: `
    self.notes = []; self.AudioContext = class extends AudioContext {
      createBufferSource() { const s = super.createBufferSource(), start = s.start; s.start = (...args) => {
        if (s.loop) self.song = s; else notes.push(s.buffer.length); return start.apply(s, args);
      }; return s; }
    };
    const connect = AudioNode.prototype.connect;
    AudioNode.prototype.connect = function(...a) { if (this instanceof AudioBufferSourceNode && this.buffer?.length > 4000000) self.vol = a[0]; return connect.apply(this,a); };
  ` });
  await b.send('Emulation.setDeviceMetricsOverride', {width:1920, height:1080, deviceScaleFactor:1, mobile:false});
  await b.goto(url); await b.until('!!self.startRace');
  if (archive) {
    await b.send('DOM.enable'); const doc = (await b.send('DOM.getDocument')).result.root.nodeId, nodeId = (await b.send('DOM.querySelector', {nodeId:doc,selector:'#pick'})).result.nodeId;
    await b.send('DOM.setFileInputFiles', {nodeId,files:[path.resolve(archive)]});
  }
  await b.until("self.shownPoster?.() === 'track'",120000); await wait(450); assert.equal(await b.eval('!!self.song'), false);
  await key('ArrowRight'); await check("self.song && song.context.state === 'running' && song.loop && song.buffer.length === 4761463");
  await check('vol.gain.value > 0.2');
  assert.equal(await b.eval('Math.round(song.loopStart * song.buffer.sampleRate)'), start);
  assert.equal(await b.eval('Math.round(song.loopEnd * song.buffer.sampleRate)'), end);
  await b.eval('self.firstSong = song; 0');
  await key('ArrowLeft'); await key('ArrowRight'); await check('notes.filter(n => n === 656).length >= 2');
  await key('Enter'); await key('Enter'); await check("shownPoster() === 'race' && song === firstSong && notes.filter(n => n === 36096).length >= 2");
  await key('KeyM'); await check('vol.gain.value < 0.001 && !settings.music'); await key('KeyM'); await check('vol.gain.value > 0.2');
  await b.eval("Object.defineProperty(document,'hidden',{configurable:true,value:true}); document.dispatchEvent(new Event('visibilitychange'))"); await check("song.context.state === 'suspended'");
  await b.eval("delete document.hidden; document.dispatchEvent(new Event('visibilitychange'))"); await check("song.context.state === 'running'");
  await key('Escape'); await key('Escape'); await check("shownPoster() === 'track' && notes.includes(36144)");
  await key('Escape'); await check("posterPanel()?.page === 'settings' && !device.missing"); await wait(600); await b.screenshot(out+'/music-settings.png'); await key('Escape');
  await b.eval("settings.graphics = 'original'; startSelected()"); await check("song.context.state === 'suspended' && vol.gain.value < 0.001"); await check('self.racing');
  await key('Escape'); await b.eval("document.getElementById('quit').click()"); await check("song.context.state === 'running' && vol.gain.value > 0.2 && shownPoster() === 'race'");
  if (archive) {
    const { lba, size } = disc.files.get('/MUSICUI.STREAM');
    await b.eval(`import('./kept.js').then(async k => { const d = await k.load(), lo = ${lba}, hi = ${lba + Math.ceil(size / 2048)};
      d.extents = d.extents.flatMap(([a,n,p]) => a >= hi || a+n <= lo ? [[a,n,p]] : [[a,lo-a,p],[hi,a+n-hi,p+hi-a]].filter(e => e[1]>0)); await k.store(d); })`);
    await b.goto(url); await wait(400); await check("self.shownPoster?.() === 'track' && device.missing"); await key('Escape'); await check("posterPanel()?.page === 'settings' && posterPanel().subtitle.includes('once more') && !self.song"); await wait(800); await b.screenshot(out+'/music-missing.png');
    await key('Escape'); await b.eval("settings.graphics = 'original'; startSelected()"); await check('self.racing && !self.song');
  }
} finally { console.log(b.log.slice(-5)); b.close(); server.close(); }
