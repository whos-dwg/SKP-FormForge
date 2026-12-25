'use strict';
// Synthetic cushions and an independent self-intersection check.
const sub=(a,b)=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]],dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];

// A rounded, slightly wrinkled upholstery lump: size [w, d, t], optionally tilted about X.
function lump(size,{power=.45,thickness=.8,wrinkle=1.5,tilt=0,at=[0,0,500],open=0,n=72,m=40,id='soft_seat',name='座墊'}={}){
  const f=(v,p)=>Math.sign(v)*Math.abs(v)**p,vertices=[],faces=[],c=Math.cos(tilt),s=Math.sin(tilt);
  for(let j=0;j<=m;j++){
    const v=-Math.PI/2+Math.PI*j/m;
    for(let i=0;i<n;i++){
      const u=2*Math.PI*i/n,k=1+wrinkle*Math.sin(9*u)*Math.sin(7*v)*Math.cos(v)/Math.min(...size);
      const x=size[0]/2*f(Math.cos(v),thickness)*f(Math.cos(u),power)*k,y=size[1]/2*f(Math.cos(v),thickness)*f(Math.sin(u),power)*k,z=size[2]/2*f(Math.sin(v),thickness)*k;
      vertices.push([x,y*c-z*s,y*s+z*c]);
    }
  }
  const at2=(i,j)=>j===0?0:j===m?n*m:j*n+i%n;
  for(let j=0;j<m;j++)for(let i=0;i<n;i++){
    for(const t of [[at2(i,j),at2(i+1,j),at2(i+1,j+1)],[at2(i,j),at2(i+1,j+1),at2(i,j+1)]])if(new Set(t).size===3)faces.push(t);
  }
  // Drop the underside to imitate an open shell.
  const kept=open?faces.filter(t=>t.some(i=>vertices[i][2]>-open)):faces;
  return {id,name,kind:'mesh',position:at,rotation:[0,0,0],color:[120,120,120],material_group:'布',vertices,faces:kept};
}

// Pairs of faces that share no vertex but cross each other.
function crossings(part,cell=12){
  const P=part.vertices,T=part.faces.map(f=>f.map(i=>P[i])),grid=new Map();
  T.forEach((t,i)=>{
    const lo=[0,1,2].map(k=>Math.floor(Math.min(t[0][k],t[1][k],t[2][k])/cell)),hi=[0,1,2].map(k=>Math.floor(Math.max(t[0][k],t[1][k],t[2][k])/cell));
    for(let x=lo[0];x<=hi[0];x++)for(let y=lo[1];y<=hi[1];y++)for(let z=lo[2];z<=hi[2];z++){
      const key=x+','+y+','+z;if(!grid.has(key))grid.set(key,[]);grid.get(key).push(i);
    }
  });
  const pierces=(p,q,[a,b,c])=>{
    const d=sub(q,p),e=sub(b,a),g=sub(c,a),h=cross(d,g),det=dot(e,h);if(Math.abs(det)<1e-9)return false;
    const s=sub(p,a),u=dot(s,h)/det,k=cross(s,e),v=dot(d,k)/det,t=dot(g,k)/det;
    return u>1e-6&&v>1e-6&&u+v<1-1e-6&&t>1e-6&&t<1-1e-6;
  };
  const seen=new Set();let found=0;
  for(const list of grid.values())for(let x=0;x<list.length;x++)for(let y=x+1;y<list.length;y++){
    const i=list[x],j=list[y],key=i*1e6+j;if(seen.has(key))continue;seen.add(key);
    if(part.faces[i].some(v=>part.faces[j].includes(v)))continue;
    if([0,1,2].some(k=>pierces(T[i][k],T[i][(k+1)%3],T[j])||pierces(T[j][k],T[j][(k+1)%3],T[i])))found++;
  }
  return found;
}
module.exports={lump,crossings};
