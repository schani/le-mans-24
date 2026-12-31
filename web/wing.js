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
  const profile = [[0.018,-0.009], [0.018,0.002], [0.003,0.003], [0.002,0.019], [-0.003,0.019], [-0.004,-0.009]], colours = [0xff22252a,0xff36393c,0xff17191c,0xff81858a,0xff25272b,0xff141516];
  let last;
  for (let i = 0; i < row.length; i++) { const [x,y,z] = row[i], a = row[i-1], b = row[i+1];
    if (a && b && Math.abs(a[0]+b[0]-2*x) + Math.abs(a[1]+b[1]-2*y) < 0.0002) continue;
    const ring = profile.map(([dx,dy], k) => { const [u,v] = profile[(k+1)%6], n = [v-dy,dx-u,0], l = Math.hypot(...n), normal = n.map(t => t/l);
      return [corner([x+dx,y+dy,z], normal, colours[k], dx, dy), corner([x+u,y+v,z], normal, colours[k], u, v)]; });
    if (last) ring.forEach(([c,d], k) => { const [a,b] = last[k]; I.push(a,b,c,c,b,d); });
    if (!last || i === row.length - 1) { const [a,b,c,d,e,f] = profile.map(([u,v]) => corner([x+u,y+v,z], [0,0,last ? 1 : -1], 0xff28292c, u, v)); I.push(a,b,c,a,c,f,c,d,e,c,e,f); }
    last = ring;
  }
}
