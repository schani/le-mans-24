// The lowest part of the nose at each station carries a carbon splitter.
export function splitter(T,V,I,hit) {
  const row=[];
  for(let j=-11;j<=11;j++){
    const z=j*0.077;let x=1.32,y=0;
    for(let i=0;i<T.length;i+=3) {
      const k=i%9===6?i-6:i+3;
      if(T[i]<1.25||T[k]<1.25||T[i+2]===T[k+2])continue;
      const t=(z-T[i+2])/(T[k+2]-T[i+2]);if(t<0||t>1)continue;
      const a=T[i]+t*(T[k]-T[i]),b=T[i+1]+t*(T[k+1]-T[i+1]);
      if(b>=0.025&&b<0.17&&a>x){x=a;y=b;}
    }
    if(!y)continue;
    row.push([x,y,z]);
  }
  if(row.length<16 || row.some(([x,y,z],i)=>i&&(Math.abs(x-row[i-1][0])>0.19||Math.abs(y-row[i-1][1])>0.068||z-row[i-1][2]>0.08)))return;
  let prev;
  for(const [x,y,z] of row){
    const rim=[[ -0.06,0.004],[0.066,0],[0.071,-0.012],[0.066,-0.024],[-0.06,-0.018]];
    const ring=rim.map(([a,b],i)=>{const col=[0xff20242b,0xff4f5662,0xff161a1d,0xff0f1217,0xff13191b][i];return [[a,b],rim[(i+1)%5]].map(([u,v])=>(V.push(x+u,y+v,z,0,0,0,-32+u,v,col),V.length/9-1));});
    if(prev)ring.forEach(([a,b],i)=>{const [c,d]=prev[i];I.push(a,b,c,c,b,d);});prev=ring;
    if(Math.abs(Math.abs(z)-0.462)>0.005)continue;
    const high=y+0.149, mount=hit([0,high,z],0,-1,0.24);if(mount===null||Math.abs(mount-x)>0.17)continue;
    for(let j=0;j<7;j++)for(const k of [j,j+1]){
      const a=k*Math.PI*2/7, u=0.006*Math.cos(a),s=z+0.006*Math.sin(a),i=V.length/9;
      V.push(x+0.05+u,y,s,Math.cos(a),0,Math.sin(a),-23,0,0xffbbbcc0,mount-0.012+u,high,s,Math.cos(a),0,Math.sin(a),-23,0,0xffbbbcc0);
      if(k>j)I.push(i-2,i-1,i,i,i-1,i+1);
    }
  }
}
