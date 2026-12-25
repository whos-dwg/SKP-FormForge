'use strict';
// Independent geometry check of loose cushions, read back from the finished meshes: the cords
// and the tubes are whatever was actually built, not the rule that placed the cushions.
const sub=(a,b)=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]],add=(a,b)=>[a[0]+b[0],a[1]+b[1],a[2]+b[2]];
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2],cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const world=p=>p.vertices.map(v=>add(v,p.position));

function hit(o,u,[a,b,c]){
  const e=sub(b,a),g=sub(c,a),h=cross(u,g),det=dot(e,h);if(Math.abs(det)<1e-9)return Infinity;
  const s=sub(o,a),m=dot(s,h)/det;if(m<0||m>1)return Infinity;
  const k=cross(s,e),n=dot(u,k)/det;if(n<0||m+n>1)return Infinity;
  const t=dot(g,k)/det;return t>0?t:Infinity;
}
// Each cord is a tube of 8-sided rings; its middle point is where it lies furthest along the cord.
function cords(mesh){
  const P=world(mesh),parent=P.map((_,i)=>i),find=i=>parent[i]===i?i:(parent[i]=find(parent[i]));
  for(const [a,b,c] of mesh.faces){parent[find(a)]=find(b);parent[find(b)]=find(c)}
  const groups=new Map();P.forEach((v,i)=>{const k=find(i);if(!groups.has(k))groups.set(k,[]);groups.get(k).push(v)});
  return [...groups.values()].map(v=>{
    const rings=[];for(let i=0;i+8<=v.length-2;i+=8)rings.push(v.slice(i,i+8).reduce(add).map(x=>x/8));
    return rings;
  });
}
function panels(cordMesh){
  const lines=cords(cordMesh),tris=[];
  // Rings 1 to 3 are the straight run between the two rails.
  for(let i=1;i<lines.length;i++){
    const a=lines[i-1],b=lines[i];
    for(let k=1;k<Math.min(a.length,b.length)-2;k++)tris.push([a[k],a[k+1],b[k+1]],[a[k],b[k+1],b[k]]);
  }
  return tris;
}
function inside(cushion,{strands,tubes,origin=[0,0,0],middle}){
  const walls=[...(strands?panels(strands):[])];
  for(const t of tubes){const P=world(t);for(const f of t.faces)walls.push(f.map(i=>P[i]))}
  let out=0;
  for(const v of world(cushion)){
    const o=[origin[0],origin[1]+middle,v[2]],d=sub(v,o),len=Math.hypot(...d);
    if(len<60)continue;
    const u=d.map(x=>x/len);
    if(walls.some(t=>hit(o,u,t)<len))out++;
  }
  return out;
}
// Widest daylight under the back cushion, looking column by column across its middle 80%.
function daylight(back,seat){
  const S=world(seat),tris=seat.faces.map(f=>f.map(i=>S[i])),B=world(back),xs=B.map(v=>v[0]),x0=Math.min(...xs),x1=Math.max(...xs),columns=new Map();
  let least=Infinity;
  for(const v of B){
    let z=-Infinity;
    for(const t of tris){const d=hit([v[0],v[1],2000],[0,0,-1],t);if(d<Infinity)z=Math.max(z,2000-d)}
    if(z===-Infinity)continue;
    const gap=v[2]-z;least=Math.min(least,gap);
    if(v[0]<x0+.1*(x1-x0)||v[0]>x1-.1*(x1-x0))continue;
    const k=Math.round(v[0]/40);columns.set(k,Math.min(columns.get(k)??Infinity,gap));
  }
  return {least,widest:Math.max(...columns.values())};
}
module.exports={inside,daylight,world};

// Both loose cushions of a finished model, named the way the weave tool names its parts.
function chair(parts){
  const find=name=>parts.find(p=>p.id===name||p.name===name),ring=world(find('座圈'));
  const middle=k=>(Math.min(...ring.map(v=>v[k]))+Math.max(...ring.map(v=>v[k])))/2;
  const walls={strands:find('側背編繩'),tubes:parts.filter(p=>/^(主框|後腳)/.test(p.name)),origin:[middle(0),0,0],middle:middle(1)};
  return {seat:inside(find('soft_seat'),walls),back:inside(find('soft_back'),walls),daylight:daylight(find('soft_back'),find('soft_seat'))};
}
module.exports.chair=chair;
