// Find pairs of black triangles closing a duct. Only cut a complete, nearly rectangular
// patch. Work on the race stream, where a black unpainted face has unused texture coordinates.
export function ducts(parts) {
  const V = [], I = [], used = [], slots = new Map(), key = a => a.map(x => Math.round(x * 1000)).join();
  for (const { v, t, plain } of parts) {
    if (t || !plain) continue;
    for (let i = 0; i < v.length; i += 33) {
      const pts = [0, 11, 22].map(j => [...v.subarray(i+j, i+j+3)]);
      if (pts.some(([x,y]) => x > -1.4 || y > 0.58 || y < 0.035)) continue;
      const [[x,y,z],[a,b,c],[d,e,f]] = pts;
      if (Math.abs((b-y)*(f-z) - (e-y)*(c-z)) < 0.013) continue;
      const tri = { pts, v, i };
      for (let j = 0; j < 3; j++) {
        const k = [key(pts[j]), key(pts[(j+1)%3])].sort().join('|'), other = slots.get(k);
        if (!other) { slots.set(k, tri); continue; }
        if (tri.done || other.done) continue;
        const corners = [...new Map([...pts, ...other.pts].map(p => [key(p),p])).values()].sort((a,b) => a[1]-b[1]);
        if (corners.length !== 4) continue;
        const across = (a,b) => a[2]-b[2], [A,B] = corners.slice(0,2).sort(across), [C,D] = corners.slice(2).sort(across);
        const h = C[1]-A[1], w = B[2]-A[2];
        if (w < 0.17 || h < 0.076 || h > 0.34 || w > 1.35 || Math.abs(A[1]-B[1]) + Math.abs(C[1]-D[1]) > h*0.26 ||
          Math.abs(A[2]-C[2]) + Math.abs(B[2]-D[2]) > w*0.24 || Math.abs(A[0]-B[0]) + Math.abs(C[0]-D[0]) > w*0.35 ||
          Math.abs(C[0]-A[0]) + Math.abs(D[0]-B[0]) > h*1.25) continue;
        const z = (A[2]+B[2])/2, y = (A[1]+C[1])/2;
        if (used.some(([a,b]) => Math.abs(a-z) < w*0.55 && Math.abs(b-y) < h*0.6)) continue;
        used.push([z,y]);
        // Move the back wall forward into the car. The same amount comes off the
        // walls and braces in the vertex shader with distance, closing the hole again.
        const depth = Math.min(h*0.72, 0.14);
        for (const u of [tri,other]) { u.done = true; for (let k = u.i; k < u.i+33; k += 11) { u.v[k+6] = -36; u.v[k+7] = depth; } }
        const point = (u,v,d) => [0,1,2].map(k => (A[k]*(1-u) + B[k]*u)*(1-v) + (C[k]*(1-u) + D[k]*u)*v).concat(d);
        const corner = ([x,y,z,d],colour) => (V.push(x+d,y,z,0,0,0,-35,d,colour), V.length/9-1);
        const quad = (a,b,c,d,col) => { const n = corner(a,col); corner(b,col); corner(c,col); corner(d,col); I.push(n,n+1,n+2,n+2,n+1,n+3); };
        const rect = (u,v,s,t,d,col) => quad(point(u,v,d),point(s,v,d),point(u,t,d),point(s,t,d),col);
        for (const side of [0,1]) {
          quad(point(side,0,0),point(side,1,0),point(side,0,depth),point(side,1,depth),0xff23262b);
          quad(point(0,side,0),point(1,side,0),point(0,side,depth),point(1,side,depth),side ? 0xff17191b : 0xff37393e);
        }
        // Cooler fins behind two tanks, with a round brace across the opening.
        const rows = Math.round(h/0.027);
        for (let k = 1; k < rows; k++) rect(0,(k-0.32)/rows,1,k/rows,depth*0.87,0xff666a6e);
        for (const u of [0,1-0.025/w]) {
          rect(u,0,u+0.025/w,1,depth*0.56,0xff68696a);
          rect(u,0,u+0.006/w,1,depth*0.55,0xffa2a5a8);
        }
        if (Math.abs(z) > 0.42 && w > 0.21 && h > 0.15) {
          // Ribbed cooling hose from the inner wall to the back of the box.
          const hose = (k,a) => { const t = k/14, r = k%2 ? 0.034 : 0.038, angle = t*Math.PI/2;
            const s = (0.095+r*Math.sin(a))*Math.sin(angle);
            return point(z > 0 ? s/w : 1-s/w, 0.32+r*Math.cos(a)/h, depth-(0.095+r*Math.sin(a))*Math.cos(angle)); };
          for (let k = 0; k < 14; k++) for (let j = 0; j < 10; j++) {
            const a = j*Math.PI/5, b = a+Math.PI/5;
            quad(hose(k,a),hose(k,b),hose(k+1,a),hose(k+1,b),k === 2 || k === 11 ? 0xffc7c6bb : k%2 ? 0xff8b351f : 0xffd9642a);
          }
        }
        const n = Math.max(1,Math.round(w/0.32));
        for (let k = 0; k < n; k++) {
          const p = (t,a) => point((k+t)/n, (z < 0 ? 1-t : t) + 0.012*Math.cos(a)/h, depth*0.15+0.010*Math.sin(a));
          for (let j = 0; j < 8; j++) { const a = j*Math.PI/4, b = a+Math.PI/4; quad(p(0,a),p(1,a),p(0,b),p(1,b),0xffa79e89); }
        }
      }
    }
  }
  return { V, I };
}
