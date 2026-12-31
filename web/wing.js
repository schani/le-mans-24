// A folded Gurney flap along the trailing edge. Find that edge in sections of the actual wing:
// it can be swept, bent up at the ends, or divided down the middle. Don't bridge a gap.
export function wing(T, corner, I) {
  const edges = [];
  for (let i = 0; i < T.length; i += 3) { const j = i % 9 === 6 ? i - 6 : i + 3;
    if (T[i] < -1.42 && T[j] < -1.42 && T[i + 1] > 0.66 && T[j + 1] > 0.66 && Math.abs(T[i + 2] - T[j + 2]) > 0.065) edges.push([i, j]); }
  function section(z) { let best = 0, p;
    for (const [i, j] of edges) { const t = (z - T[i + 2]) / (T[j + 2] - T[i + 2]); if (t < 0 || t > 1) continue;
      const x = T[i] + t * (T[j] - T[i]), y = T[i + 1] + t * (T[j + 1] - T[i + 1]), score = y - x * 0.52;
      if (score > best) { best = score; p = [x, y, z]; } }
    return p; }
  const middle = section(0); if (!middle || middle[1] < 0.73) return;
  const row = [middle];
  for (const side of [-1, 1]) { let last = middle;
    for (let i = 1; i <= 26; i++) { const p = section(i * side * 0.04);
      if (!p || Math.abs(p[0] - last[0]) > 0.035 || Math.abs(p[1] - last[1]) > 0.022) break;
      if (side < 0) row.unshift(p); else row.push(p); last = p; } }
  if (row[0][2] > -0.56 || row.at(-1)[2] < 0.56) return;
  const profile = [[0.018,-0.009], [0.018,0.002], [0.003,0.003], [0.002,0.010], [-0.003,0.010], [-0.004,-0.009]], colours = [0xff22252a,0xff36393c,0xff17191c,0xff81858a,0xff25272b,0xff141516];
  let last;
  for (let i = 0; i < row.length; i++) { const [x,y,z] = row[i], a = row[i-1], b = row[i+1];
    if (a && b && Math.abs(a[0]+b[0]-2*x) + Math.abs(a[1]+b[1]-2*y) < 0.0002) continue;
    const ring = profile.map(([dx,dy], k) => { const [u,v] = profile[(k+1)%6], n = [v-dy,dx-u,0], l = Math.hypot(...n), normal = n.map(t => t/l);
      return [corner([x+dx,y+dy,z], normal, colours[k], dx, dy), corner([x+u,y+v,z], normal, colours[k], u, v)]; });
    if (last) ring.forEach(([c,d], k) => { const [a,b] = last[k]; I.push(a,b,c,c,b,d); });
    if (!last || i === row.length - 1) { const [a,b,c,d,e,f] = profile.map(([u,v]) => corner([x+u,y+v,z], [0,0,last ? 1 : -1], 0xff28292c, u, v)); I.push(a,b,c,a,c,f,c,d,e,c,e,f); }
    last = ring;
  }
  // A return on the upper edge of each end plate. The chord is measured at
  // the ends of the flap, not on the centreline (some wings sweep forward).
  for (const tip of [row[0],row.at(-1)]) {
    // The last sample can be up to 4 cm inboard. Walk to the actual end.
    let [x,y,z] = tip;
    for (let step = 0.02; step > 0.0005; step *= 0.5) {
      const p = section(z+Math.sign(z)*step);
      if (p && Math.abs(p[0]-x) < step && Math.abs(p[1]-y) < step) [x,y,z] = p;
    }
    let front = 0, slope = 0;
    for (const [i,j] of edges) {
      const t = (z - T[i+2])/(T[j+2]-T[i+2]); if (t < 0 || t > 1) continue;
      const u = T[i] + t*(T[j]-T[i]) - x, v = T[i+1] + t*(T[j+1]-T[i+1]) - y;
      if (u > front && u < 0.49 && Math.abs(v) < 0.115) { front = u; slope = v/u; }
    }
    if (front < 0.15) continue;
    const side = Math.sign(z), s = z-side*0.003;
    const mark = (u,v,w) => [x+u*front, y+slope*u*front+v, s-side*w, v];
    const face = (a,b,c,d,col) => { const put = ([x,y,z,v]) => corner([x,y,z], [0,0,0], col, 0, v);
      const i = put(a), j = put(b), k = put(c), l = put(d); I.push(i,j,k,k,j,l); };
    let prev;
    for (const [u,h] of [[0,0.019],[0.015,0.043],[0.055,0.059],[0.14,0.066],[0.5,0.061],[0.76,0.049],[0.91,0.033],[0.99,0.013],[1,0.003]]) {
      const b = Math.min(0.017,h*0.36), ring = [mark(u,-0.012,0),mark(u,h,0),mark(u,h,0.008),mark(u,h-0.005,b),mark(u,h-0.011,b),mark(u,h-0.008,0.008),mark(u,-0.012,0.008)];
      if (prev) for (let j = 0; j < ring.length; j++) {
        const k = (j+1)%ring.length;
        face(prev[j],prev[k],ring[j],ring[k],j === 1 || j === 2 ? 0xff70757a : j === 3 ? 0xff484f55 : 0xff1b1f26);
      }
      if (!prev || u === 1) face(ring[0],ring[1],ring[6],ring[2],0xff27292b);
      prev = ring;
    }
    // Adjustment bolts with a dark washer on the inner face.
    for (const u of [0.14,0.45,0.75]) for (const r of [0.014,0.008]) {
      const at = a => mark(u + r*Math.cos(a)/front, 0.021+r*Math.sin(a), r > 0.01 ? 0.009 : 0.011);
      for (let i = 0; i < 3; i++) face(at(i*Math.PI/4),at(-i*Math.PI/4),at((i+1)*Math.PI/4),at(-(i+1)*Math.PI/4),r > 0.01 ? 0xff080809 : 0xffd0c8b9);
    }
  }
}
