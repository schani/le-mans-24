// Bananas: jelly suspension body transform for New (scene.js) and Poster (poster.js) looks.
// Reads SimFun from pic.wheels and builds one per-car body matrix (low pivot, wheel-arch clearance lift, volume-preserving squash) so bodywork, glass, driver, lamps, glows, panel lines, dirt and shadows move together while wheels stay on the road.
import { SIM_WHEEL_WORDS } from './ta.js';

const OFF_ROLL = 14; // roll, pitch, heave, sway, surge, squash in SimFun (engine/sim/sim.h)
const CAR_GLOW_A = 0x1ef18c, CAR_GLOW_B = 0x1f0354; // Dreamcast car lamp glow sprites
const mkBuf = () => ({
  ahead: [0, 0, 0], up: [0, 0, 0], right: [0, 0, 0], at: [0, 0, 0],
  uAh: [0, 0, 0], uUp: [0, 0, 0], uRt: [0, 0, 0],
  iAh: [0, 0, 0], iUp: [0, 0, 0], iRt: [0, 0, 0],
});
const pool = [];
let wU32 = null, wBuf = null, wOff = -1;
let vStamp = new Uint32Array(8192), vGen = 0;

function readU32(W) {
  if (wBuf !== W.buffer || wOff !== W.byteOffset) {
    wBuf = W.buffer; wOff = W.byteOffset;
    wU32 = new Uint32Array(W.buffer, W.byteOffset, W.length);
  }
  return wU32;
}

// Compute c.jelly for every car in `cars` when bananas SimFun data is present. Returns true if any car is deformed.
export function applyJelly(pic, cars, cam, wheels) {
  const W = pic.wheels;
  let has = false;
  if (!W || W.length <= 4) {
    for (let i = 0, L = cars.length; i < L; i++) cars[i].jelly = null;
    return false;
  }
  const WU = readU32(W), sn = WU[2], sOff = WU[3], fAt = sOff + sn * SIM_WHEEL_WORDS;
  const fw = sn > 0 && fAt < W.length ? WU[fAt] : 0;
  if (!fw || fAt + 1 + sn * fw > W.length || fw < OFF_ROLL + 6) {
    for (let i = 0, L = cars.length; i < L; i++) cars[i].jelly = null;
    return false;
  }

  const ex = cam.eye[0], ey = cam.eye[1], ez = cam.eye[2], shapes = wheels?.shapes;
  let pn = 0;
  for (let i = 0, L = cars.length; i < L; i++) {
    const c = cars[i];
    c.jelly = null;
    // Calm the player's own car when the camera sits inside or on the bonnet to avoid seasickness.
    if (c.own && (cam.inside || c.d < 3.2)) continue;
    const cx = c.at[0] + ex, cy = c.at[1] + ey, cz = c.at[2] + ez;
    let best = -1, bestD = 9;
    for (let j = 0; j < sn; j++) {
      const o = sOff + j * SIM_WHEEL_WORDS, dx = W[o] - cx, dy = W[o + 1] - cy, dz = W[o + 2] - cz, d2 = dx * dx + dy * dy + dz * dz;
      if (d2 < bestD) { bestD = d2; best = j; }
    }
    if (best < 0) continue;
    const fb = fAt + 1 + best * fw + OFF_ROLL;
    const roll = W[fb], pitch = W[fb + 1], heave = W[fb + 2], sway = W[fb + 3], surge = W[fb + 4], squash = W[fb + 5];
    if (Math.abs(roll) + Math.abs(pitch) + Math.abs(heave) + Math.abs(sway) + Math.abs(surge) + Math.abs(squash) < 1e-5) continue;

    const sh = shapes?.get(c.id), floor = sh?.floor ?? 0;
    const wTrack = sh?.shape ? Math.max(0.4, sh.shape[6]) : 0.78;
    const lAxle = sh?.shape ? Math.max(0.45, 0.5 * (sh.shape[4] - sh.shape[5])) : 1.25;
    const xMax = sh?.shape ? Math.max(lAxle, Math.max(-sh.shape[0], sh.shape[1])) : 2.1;

    // Volume-preserving squash around wheel-hub height so the upper body squishes while arches stay above the tyres.
    const sy = Math.max(0.78, Math.min(1.24, 1 - squash));
    const sz = Math.pow(sy, -0.65);
    const sx = 1 / (sy * sz);

    const cr = Math.cos(roll), sr = Math.sin(roll), cp = Math.cos(pitch), sp = Math.sin(pitch);
    // R = R_pitch(pitch) * R_roll(roll) in car local (x ahead, y up, z right).
    const r00 = cp,      r10 = -sp,      r20 = 0;
    const r01 = sp * cr, r11 = cp * cr,  r21 = sr;
    const r02 = -sp * sr, r12 = -cp * sr, r22 = cr;

    // Pivot low in the car and lift with roll/pitch so the dipping fender and splitter clear the tyres and tarmac.
    const yPiv = floor + 0.18, ySq = floor + 0.33, dy0 = ySq * (1 - sy) - yPiv;
    const lift = 0.92 * wTrack * Math.abs(sr) + Math.max(0.92 * lAxle, 0.76 * xMax) * Math.abs(sp);
    const tx = surge + r01 * dy0;
    const ty = yPiv + heave + lift + r11 * dy0;
    const tz = -sway + r21 * dy0;

    let j = pool[pn]; if (!j) pool[pn] = j = mkBuf(); pn++;
    const ah = c.ahead, up = c.up, rt = c.right, at = c.at;
    const u0x = r00 * ah[0] + r10 * up[0] + r20 * rt[0], u0y = r00 * ah[1] + r10 * up[1] + r20 * rt[1], u0z = r00 * ah[2] + r10 * up[2] + r20 * rt[2];
    const u1x = r01 * ah[0] + r11 * up[0] + r21 * rt[0], u1y = r01 * ah[1] + r11 * up[1] + r21 * rt[1], u1z = r01 * ah[2] + r11 * up[2] + r21 * rt[2];
    const u2x = r02 * ah[0] + r12 * up[0] + r22 * rt[0], u2y = r02 * ah[1] + r12 * up[1] + r22 * rt[1], u2z = r02 * ah[2] + r12 * up[2] + r22 * rt[2];
    j.uAh[0] = u0x; j.uAh[1] = u0y; j.uAh[2] = u0z;
    j.uUp[0] = u1x; j.uUp[1] = u1y; j.uUp[2] = u1z;
    j.uRt[0] = u2x; j.uRt[1] = u2y; j.uRt[2] = u2z;
    j.ahead[0] = u0x * sx; j.ahead[1] = u0y * sx; j.ahead[2] = u0z * sx;
    j.up[0] = u1x * sy; j.up[1] = u1y * sy; j.up[2] = u1z * sy;
    j.right[0] = u2x * sz; j.right[1] = u2y * sz; j.right[2] = u2z * sz;
    const isx = 1 / sx, isy = 1 / sy, isz = 1 / sz;
    j.iAh[0] = u0x * isx; j.iAh[1] = u0y * isx; j.iAh[2] = u0z * isx;
    j.iUp[0] = u1x * isy; j.iUp[1] = u1y * isy; j.iUp[2] = u1z * isy;
    j.iRt[0] = u2x * isz; j.iRt[1] = u2y * isz; j.iRt[2] = u2z * isz;
    j.at[0] = at[0] + tx * ah[0] + ty * up[0] + tz * rt[0];
    j.at[1] = at[1] + tx * ah[1] + ty * up[1] + tz * rt[1];
    j.at[2] = at[2] + tx * ah[2] + ty * up[2] + tz * rt[2];
    c.jelly = j;
    has = true;
  }
  return has;
}

// Keep raw stream records that belong to a jellied car (lamp glow sprites, exhaust flames, unrounded distant bodies, raw helmets) locked to its jellied body.
export function jellyStream(pic, lists, cars, cam, stV, stI, nv) {
  const R = pic.recs, M = cam.M, gx = 1 / cam.px, gy = 1 / cam.py, gz = 1 / cam.w;
  const m0 = M[0], m1 = M[1], m2 = M[2], m3 = M[3], m4 = M[4], m5 = M[5], m6 = M[6], m7 = M[7], m8 = M[8];
  const jCars = [];
  for (let i = 0, L = cars.length; i < L; i++) if (cars[i].jelly) jCars.push(cars[i]);
  if (!jCars.length) return;
  if (nv > vStamp.length) vStamp = new Uint32Array(Math.max(nv, vStamp.length * 2));
  if (++vGen === 0xffffffff) { vStamp.fill(0); vGen = 1; }
  const F = new Float32Array(stV.buffer, stV.byteOffset, nv * 7);

  const findCar = (wx, wy, wz) => {
    for (let ci = 0, cl = jCars.length; ci < cl; ci++) {
      const c = jCars[ci], ca = c.at, dx = wx - ca[0], dy = wy - ca[1], dz = wz - ca[2];
      if (dx * dx + dy * dy + dz * dz > 10.5) continue;
      const ah = c.ahead, up = c.up, rt = c.right;
      const lx = dx * ah[0] + dy * ah[1] + dz * ah[2];
      const ly = dx * up[0] + dy * up[1] + dz * up[2];
      const lz = dx * rt[0] + dy * rt[1] + dz * rt[2];
      if (Math.abs(lx) < 2.8 && ly > -0.35 && ly < 1.85 && Math.abs(lz) < 1.45) return c;
    }
    return null;
  };

  const toWorld = (o, out) => {
    const ww = gz / Math.max(F[o + 2], 1e-9);
    const pa = (F[o] / 320 - 1) * ww * gx, pb = (1 - F[o + 1] / 240) * ww * gy;
    out[0] = m0 * pa + m1 * pb + m2 * ww;
    out[1] = m3 * pa + m4 * pb + m5 * ww;
    out[2] = m6 * pa + m7 * pb + m8 * ww;
  };
  const fromWorld = (wx, wy, wz, o) => {
    const ez = m2 * wx + m5 * wy + m8 * wz;
    if (ez <= 0.05) return;
    const ex = m0 * wx + m3 * wy + m6 * wz, ey = m1 * wx + m4 * wy + m7 * wz;
    F[o] = (ex / (ez * gx) + 1) * 320;
    F[o + 1] = (1 - ey / (ez * gy)) * 240;
    F[o + 2] = gz / ez;
  };
  const tmp = [0, 0, 0];

  for (let li = 0; li < 3; li++) {
    const list = li === 0 ? lists.solid : li === 1 ? lists.stickers : lists.glass;
    for (let i = 0, L = list.length; i < L; i++) {
      const r = list[i];
      if (r.body || r.skip) continue;
      const q = r.q, count = R[q + 5];
      if (!count) continue;
      const tbl = R[q + 10] & 0x1fffff;
      const isSprite = (r.c === 6 && (tbl === CAR_GLOW_A || tbl === CAR_GLOW_B)) || r.c === 9;
      const isBody = r.car || (r.c === 2 && tbl !== 0x1eb2f0 && tbl !== 0x1e9584);
      if (!isSprite && !isBody) continue;

      const at = r.at;
      if (isSprite) {
        // Transform each sprite quad's center so lamp flares keep their billboard size and stay glued to the lamp.
        for (let k = 0; k < count; k += 6) {
          const end = Math.min(count, k + 6);
          let sx = 0, sy = 0, sz = 0, m = 0;
          for (let j = k; j < end; j++) {
            const vi = stI[at + j];
            toWorld(vi * 7, tmp); sx += tmp[0]; sy += tmp[1]; sz += tmp[2]; m++;
          }
          if (!m) continue;
          sx /= m; sy /= m; sz /= m;
          const c = findCar(sx, sy, sz);
          if (!c) continue;
          const ca = c.at, ah = c.ahead, up = c.up, rt = c.right, jb = c.jelly;
          const dx = sx - ca[0], dy = sy - ca[1], dz = sz - ca[2];
          const lx = dx * ah[0] + dy * ah[1] + dz * ah[2];
          const ly = dx * up[0] + dy * up[1] + dz * up[2];
          const lz = dx * rt[0] + dy * rt[1] + dz * rt[2];
          const nx = jb.at[0] + lx * jb.ahead[0] + ly * jb.up[0] + lz * jb.right[0] - sx;
          const ny = jb.at[1] + lx * jb.ahead[1] + ly * jb.up[1] + lz * jb.right[1] - sy;
          const nz = jb.at[2] + lx * jb.ahead[2] + ly * jb.up[2] + lz * jb.right[2] - sz;
          for (let j = k; j < end; j++) {
            const vi = stI[at + j];
            if (vStamp[vi] === vGen) continue;
            vStamp[vi] = vGen;
            toWorld(vi * 7, tmp);
            fromWorld(tmp[0] + nx, tmp[1] + ny, tmp[2] + nz, vi * 7);
          }
        }
      } else {
        // Unrounded car body (beyond FAR or before rounder finishes) or raw distant helmet.
        let c = null;
        if (r.car) {
          const id = R[q + 11];
          for (let ci = 0, cl = jCars.length; ci < cl; ci++) if (jCars[ci].id === id) { c = jCars[ci]; break; }
        } else {
          toWorld(stI[at] * 7, tmp);
          c = findCar(tmp[0], tmp[1], tmp[2]);
        }
        if (!c) continue;
        const ca = c.at, ah = c.ahead, up = c.up, rt = c.right, jb = c.jelly;
        for (let j = 0; j < count; j++) {
          const vi = stI[at + j];
          if (vStamp[vi] === vGen) continue;
          vStamp[vi] = vGen;
          toWorld(vi * 7, tmp);
          const dx = tmp[0] - ca[0], dy = tmp[1] - ca[1], dz = tmp[2] - ca[2];
          const lx = dx * ah[0] + dy * ah[1] + dz * ah[2];
          const ly = dx * up[0] + dy * up[1] + dz * up[2];
          const lz = dx * rt[0] + dy * rt[1] + dz * rt[2];
          fromWorld(
            jb.at[0] + lx * jb.ahead[0] + ly * jb.up[0] + lz * jb.right[0],
            jb.at[1] + lx * jb.ahead[1] + ly * jb.up[1] + lz * jb.right[1],
            jb.at[2] + lx * jb.ahead[2] + ly * jb.up[2] + lz * jb.right[2],
            vi * 7
          );
        }
      }
    }
  }
}
