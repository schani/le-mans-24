import { tap } from './frame/panel.mjs';
// posters.mjs: the choice of circuit, car and race on posters in the real page, with keys, mouse and a (simulated) controller, up to a race that runs, and back, and in a window that changes its size. env OUT=folder for pictures, ANGLE
import { browser } from './frame/cdp.mjs'; import { server } from '../web/serve.mjs'; import fs from 'node:fs';
const out = process.env.OUT ?? 'build/shots'; fs.mkdirSync(out, { recursive: true }); await new Promise(r => server.listen(0, '127.0.0.1', r)); const b = await browser(['--window-size=1280,800', '--autoplay-policy=no-user-gesture-required']), sleep = ms => new Promise(r => setTimeout(r, ms)); let bad = 0; const ok = (t, v, more = '') => { console.log((v ? 'ok     ' : 'FAILED ') + t, v ? '' : more); if (!v) bad++; };
const E = s => b.eval(s), get = n => E(`settings.${n}`), key = async c => { await E(`dispatchEvent(new KeyboardEvent('keydown', { code: '${c}', bubbles: true, cancelable: true })); 0`); await sleep(60); }, spoken = () => E(`document.getElementById('spoken').textContent`), shown = s => b.until(`document.querySelector('#posters canvas') && self.shownPoster?.() === '${s}'`, 15000), vis = id => E(`!document.getElementById('${id}').hidden`), pic = n => b.screenshot(`${out}/posters-${n}.png`);
const step = async (t, f) => { try { await f(); } catch (e) { ok(t + ': ' + e.message.slice(0, 300), false, await E(`self.lastError ?? document.getElementById('error').textContent`).catch(() => '')); } };
await b.goto(`http://127.0.0.1:${server.address().port}/`); const t0 = performance.now();
await step('posters', async () => { await b.until(`document.getElementById('posters')?.hidden === false`, 90000); await shown('track'); console.log('       first poster after', Math.round(performance.now() - t0), 'ms'); ok('the page\'s own menu is hidden', !(await vis('menu'))); const a = await get('track'); await key('ArrowRight'); await sleep(900); const c = await get('track'); ok('arrow: another circuit', a !== c, a); ok('is read aloud: ' + await spoken(), /KM\. Circuit \d+ of 10/.test(await spoken())); await sleep(900); await pic('circuit'); });
await step('car', async () => { await key('Enter'); await shown('car'); const a = await get('car'); await key('ArrowRight'); await sleep(500); const c = await get('car'); ok('arrow: another car', a !== c, a); await key('KeyE'); await sleep(300); ok('E: another class', await get('car') !== c); ok('is read aloud: ' + await spoken(), /Speed \d+/.test(await spoken())); await sleep(2500); await pic('car');
  const d = await get('car'), [w, h] = JSON.parse(await E('JSON.stringify([innerWidth, innerHeight])')), at = { x: w * 0.12, y: h - 140 * Math.min(h / 1080, w / 1300), button: 'left', clickCount: 1 }; for (const type of ['mousePressed', 'mouseReleased']) await b.send('Input.dispatchMouseEvent', { type, ...at }); await sleep(400); ok('a click on a car in the row takes it', await get('car') !== d); });
await step('race', async () => { await key('Enter'); await shown('race'); await sleep(1800); const laps = await E(`settings.laps`); for (let i = 0; i < 9 && !/Laps/.test(await spoken()); i++) await key('ArrowDown'); await key('ArrowRight'); await sleep(200); ok('laps are set on the poster', +(await E(`settings.laps`)) === +laps + 1, await spoken()); ok('is read aloud: ' + await spoken(), /Laps: \d/.test(await spoken())); await key('ArrowDown'); await key('ArrowDown'); const low = await spoken(); await key('ArrowUp'); await key('ArrowUp'); ok('arrow up: from ' + low + ' back to the laps', !/Laps/.test(low) && /Laps: \d/.test(await spoken()), await spoken()); await pic('race'); await key('Escape'); await shown('car'); ok('Esc: back to the car', true); await key('Enter'); await shown('race');
  const [track, car] = [await get('track'), await get('car')]; await sleep(700); await key('Enter'); await b.until(`!document.getElementById('race').hidden`, 8000); await sleep(400); ok('the last poster stays while the race loads', await vis('still')); await pic('loading'); await b.until('self.racing && self.pictures > 60 || self.lastError', 90000); ok('the race runs', await E('!!self.racing && !self.lastError'), await E('self.lastError')); await b.until(`document.getElementById('still').hidden`, 30000); ok('the poster is gone', !(await vis('still')) && !(await vis('posters'))); const s = JSON.parse(await E('localStorage.setup')); ok('with the chosen circuit and car', s.track === track && s.car === car && s.laps === +laps + 1, JSON.stringify([s, track, car])); await pic('racing'); });
await step('back', async () => { await key('Escape'); await sleep(300); await E(`document.getElementById('quit').click()`); await shown('race'); ok('after the race: back at the third poster', true);
  const [w, h] = [900, 1000]; await b.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false }); await sleep(2500); await pic('narrow'); const at = { x: w * 0.25, y: h - (74 + 26 + 46) * Math.min(h / 1080, w / 1300), button: 'left', clickCount: 1 }; for (const type of ['mousePressed', 'mouseReleased']) await b.send('Input.dispatchMouseEvent', { type, ...at }); await b.until(`!document.getElementById('race').hidden`, 5000).catch(() => {}); ok('in a window of another size: a click on START THE RACE starts it', await vis('race')); await b.until('self.racing || self.lastError', 60000); await b.until(`document.getElementById('still').hidden`, 30000); await key('Escape'); await sleep(300); await E(`document.getElementById('quit').click()`); await shown('race'); await b.send('Emulation.clearDeviceMetricsOverride'); await sleep(1500); });
// a controller
await step('controller', async () => { await shown('race'); await E(`self.fake = { id: 'Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 0b13)', index: 0, connected: true, mapping: 'standard', axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0, touched: false })), timestamp: 1 }; navigator.getGamepads = () => [fake]; self.frames = async n => { while (n--) await new Promise(r => requestAnimationFrame(r)); }; self.press = async i => { fake.buttons[i] = { pressed: true, value: 1 }; await frames(4); fake.buttons[i] = { pressed: false, value: 0 }; await frames(4); }; 0`);
  await E('press(1)'); await shown('car'); const a = await get('car'); await E('press(15)'); await sleep(200); ok('controller: another car', await get('car') !== a); await sleep(900); await pic('pad'); await E('press(5)'); await sleep(200); await E('press(1)'); await shown('track'); await E('press(1)'); await sleep(300); ok('B on the first poster opens Settings', await E("posterPanel()?.page === 'settings'") && await vis('posters')); await pic('settings'); await E('press(15)'); ok('controller changes graphics', await E("settings.graphics === 'poster'")); await E('press(14)'); await E('press(1)'); await shown('track'); await E('press(9)'); await b.until('self.racing || self.lastError', 90000); ok('Menu button: quick start', await E('!!self.racing')); });
// keys pressed before the lists of the disc are here
await step('early keys', async () => { await b.goto(`http://127.0.0.1:${server.address().port}/`); const all = `tables.tracks`; await b.until(`document.querySelector('#posters canvas')`, 90000); const at = () => E(`${all}.findIndex(t => t.TrackPath + ' ' + t.TrackModel === settings.track)`), from = await at(), n = await E(`${all}.length`); await E(`for (const c of ['ArrowRight', 'ArrowRight']) dispatchEvent(new KeyboardEvent('keydown', { code: c, bubbles: true, cancelable: true })); 0`); await sleep(2500); await shown('track').catch(() => {}); ok('two arrows pressed before the first poster is there: they count', await vis('posters') && await at() !== from && !(await vis('menu')), JSON.stringify([from, await at(), n, await vis('posters')])); });
const rapid = (...keys) => E(`for (const code of ${JSON.stringify(keys)}) dispatchEvent(new KeyboardEvent('keydown', { code, cancelable: true })); 0`);
const size = (width, height) => b.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
await step('settings', async () => {
  await shown('track'); await size(1920, 1080); await sleep(1300); await pic('before');
  await rapid('Escape', 'ArrowRight', 'ArrowDown', 'ArrowRight'); await b.until("posterPanel()?.page === 'settings' && settings.graphics === 'poster' && settings.inks !== 'track'", 4000);
  await key('KeyM'); ok('M mutes music and saves the choice', await E("!settings.music && JSON.parse(localStorage.setup).music === false"));
  await key('KeyM'); ok('M restores music', await E("settings.music && posterPanel().rows.some(f => f.id === 'music' && f.text === 'On')"));
  await sleep(650); await pic('inks'); ok('rapid keys across the settings sheet', await E("posterPanel().focus === 'inks'"));
  await rapid('ArrowLeft', 'ArrowUp', 'ArrowLeft'); await size(390, 844); await sleep(500); await pic('phone');
  await tap(b,'volume',0.46); await tap(b,'vibration',0.46); await sleep(160);
  ok('mouse changes volume and vibration', await E('settings.volume === "0.75" && !settings.vibration'));
  await tap(b,'volume',0.94); await tap(b,'vibration',0.94);
  await b.send('Emulation.setTouchEmulationEnabled',{enabled:true}); await tap(b,'controls',0.5,true);
  await b.until("posterPanel()?.page === 'controls'"); await b.send('Emulation.setTouchEmulationEnabled',{enabled:false});
  await sleep(850); await pic('controls-phone'); await size(1920, 1080); await sleep(950); await pic('controls');
  ok('keyboard and controller guide', await E("posterPanel()?.page === 'controls' && /manual gears/i.test(posterPanel().text)"));
  await rapid('Escape','Escape'); await b.until('!posterPanel()');
  await size(1100,700); await sleep(800); await rapid('Escape'); await sleep(900); await pic('settings-small');
  await tap(b,'controls'); await sleep(900); await pic('controls-small');
  await rapid('Escape','Escape'); await b.until('!posterPanel()'); await b.send('Emulation.clearDeviceMetricsOverride'); await sleep(700);
});
if (!await E(`import('./settings.js').then(m => m.fields(settings).some(f => f.id === 'weather'))`)) console.log('       no weather line in this version'); else await step('weather and hour', async () => {
  await size(1920,1080); await sleep(600); await rapid('Enter','Enter','ArrowDown','ArrowDown'); await shown('race'); await sleep(1900);
  const turn = (n, code = 'ArrowRight') => rapid(...Array(n).fill(code));
  await pic('midday'); await turn(16); await sleep(450); await pic('evening');
  await turn(8); await sleep(450); await pic('moon');
  await rapid('ArrowDown','ArrowRight'); await sleep(450); await pic('damp');
  for (const kind of ['showers','rain','storm']) { await key('ArrowRight'); await sleep(450); ok('weather ' + kind, await get('weather') === kind); await pic(kind); }
  await rapid('ArrowUp','ArrowRight'); await sleep(250); ok('midnight wraps around', await get('time') === '0');
  await turn(23); await sleep(350); await pic('storm-day');
  await rapid('KeyE','ArrowUp','Enter'); await b.until("posterPanel()?.page === 'settings'"); await rapid('ArrowRight','ArrowDown','ArrowRight','Escape'); await sleep(600);
  await rapid('KeyE','ArrowDown','ArrowDown','ArrowDown'); await sleep(300); ok('Poster dries the track and keeps Weather', /Weather: Dry/.test(await spoken()) && await get('graphics') === 'poster'); await pic('other-ink');
  await rapid('KeyE','ArrowUp','Enter'); await b.until("posterPanel()?.page === 'settings'"); await rapid('ArrowRight','Escape'); await sleep(300);
  await rapid('KeyE','ArrowDown','ArrowDown'); await sleep(300); ok('Original omits the hour outside Le Mans', /Weather: Dry/.test(await spoken()), await spoken()); await pic('original');
  await rapid('ArrowDown','ArrowDown','ArrowLeft','ArrowLeft','ArrowUp','ArrowUp','ArrowRight'); await sleep(300);
  ok('wet choice switches both settings and announces them', /Weather: After the rain.*Graphics: New.*Simulation: New, arcade/.test(await spoken()), await spoken()); await pic('auto-wet');
  await rapid('ArrowRight','ArrowLeft','ArrowLeft'); await sleep(300);
  ok('Dry restores both choices and keeps focus', /Weather: Dry.*Graphics: Original.*Simulation: Original/.test(await spoken()), await spoken()); await pic('restore-dry');
  await rapid('ArrowRight','ArrowDown','ArrowDown','ArrowLeft','ArrowLeft'); await sleep(300);
  ok('Original simulation dries the track', /Simulation: Original.*Weather: Dry/.test(await spoken()) && await get('weather') === 'dry'); await pic('auto-dry');
});
await step('without canvas', async () => {
  await b.send('Page.addScriptToEvaluateOnNewDocument', {source: 'self.OffscreenCanvas = undefined'});
  await b.goto(`http://127.0.0.1:${server.address().port}/`); await sleep(500);
  await b.until("document.getElementById('error')?.textContent.includes('OffscreenCanvas')", 15000);
  ok('plain explanation when the posters are unavailable', await vis('menu') && !(await vis('posters')) && await E("!document.querySelector('form')")); await pic('unsupported');
});
console.log(bad ? bad + ' FAILED' : 'all right'); b.close(); process.exit(bad ? 1 : 0);
