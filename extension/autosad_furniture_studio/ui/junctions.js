(function(root){
'use strict';
const {min,max,sqrt,hypot,abs}=Math;
const sub=(a,b)=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]];
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const mix=(a,b,k)=>a.map((v,i)=>v+(b[i]-v)*k);
const cutoff=(x,l,h)=>min(h,max(x,l));
function triangle(p,a,b,c){
 const ab=sub(b,a),ac=sub(c,a),ap=sub(p,a),d1=dot(ab,ap),d2=dot(ac,ap);
 if(d1<=0&&d2<=0)return a;
 const bp=sub(p,b),d3=dot(ab,bp),d4=dot(ac,bp);
 if(d3>=0&&d4<=d3)return b;
 const vc=d1*d4-d3*d2;
 if(vc<=0&&d1>=0&&d3<=0)return mix(a,b,d1/(d1-d3));
 const cp=sub(p,c),d5=dot(ab,cp),d6=dot(ac,cp);
 if(d6>=0&&d5<=d6)return c;
 const vb=d5*d2-d1*d6;
 if(vb<=0&&d2>=0&&d6<=0)return mix(a,c,d2/(d2-d6));
 const va=d3*d6-d5*d4;
 if(va<=0&&d4>=d3&&d5>=d6)return mix(b,c,(d4-d3)/((d4-d3)+(d5-d6)));
 return a.map((v,j)=>v+(ab[j]*vb+ac[j]*vc)/(va+vb+vc));
}
function limits(g){
 const lo=[Infinity,Infinity,Infinity],hi=lo.map(x=>-x);
 for(const v of g.verts)for(let j=0;j<3;j++){lo[j]=min(lo[j],v[j]);hi[j]=max(hi[j],v[j])}
 return {lo,hi,size:sub(hi,lo),c:mix(lo,hi,.5)}
}
function attach(g,targets,stock=0){
 const a=g.verts.at(-2),b=g.verts.at(-1),L=hypot(...sub(a,b));
 if(L<10||!targets.length)return g;
 const shift=[a,b].map((p,k)=>{
  if(p[2]<1)return [0,0,0];
  const axis=sub(p,k?a:b).map(x=>x/L);
  let best=Infinity,contact=null;
  for(const t of targets){
   const {lo,hi}=t.box;
   if(lo.every((x,i)=>p[i]>=x&&p[i]<=hi[i])&&t.solid)return [0,0,0];
   if(p.some((x,i)=>x<lo[i]-100||x>hi[i]+100))continue;
   for(const [i,j,l] of t.g.faces){
    const point=triangle(p,t.g.verts[i],t.g.verts[j],t.g.verts[l]);
    const delta=sub(point,p),dk=dot(axis,delta),len=dot(delta,delta);
    if(len<best){best=len;contact=delta}
   }
  }
  if(!contact||best<max(2,stock*stock)||best>min(stock?35:100,.40*L)**2)return [0,0,0];
  const dist=sqrt(best);
  return contact.map(x=>x*(1+min(1.8/dist,.5)));
 });
 if(!shift.some(v=>v.some(Boolean)))return g;
 const ba=sub(b,a);
 const verts=g.verts.map(v=>{
  const t=cutoff(dot(sub(v,a),ba)/(L*L),0,1);
  return v.map((n,j)=>n+(1-t)*shift[0][j]+t*shift[1][j])
 });
 return {...g,verts};
}
function link(parts,plan){
 const ids=new Map(plan.parts.map(q=>[q.id,q]));
 const targets=parts.map(g=>({g,box:limits(g),solid:ids.get(g.group)?.kind==='pad'}));
 return parts.map(g=>{
  const q=ids.get(g.group);
  if(!q||!['post','beam','row'].includes(q.kind)||!q.joins.length)return g;
  const joints=targets.filter(o=>o.g.group!==g.group&&ids.get(o.g.group)?.kind!=='row'&&
   (q.joins.includes(o.g.group)||ids.get(o.g.group)?.joins.includes(g.group)));
  return attach(g,joints,q.kind==='row'?0:max(10,min(q.values[6],q.values[7])*4))
 })
}
// Bounded local search on real members, with a shared mesh and one set of
// positions. The worst projection participates in every trial's objective.
async function adjust(parts,plan,cams,inputs,M,dims,pulse,freedom=()=>1){
 const ids=new Map(plan.parts.map(q=>[q.id,q]));
 const views=inputs.map(v=>M.makeView(v,min(v.h,1200))),full=g=>views.map((v,j)=>v.score(g,cams[j]));
 const rank=q=>q.reduce((s,x)=>s+x,0)+1.7*min(...q);
 const X=dims.width*500/dims.height,Y=dims.depth*500/dims.height;
 const lim=[X,Y,1000],lower=[-X,-Y,0];
 let result=parts.slice(),scores=full(result);
 for(let step of [6,3,1.4,.7]){
  for(let i=0;i<result.length;i++){
   const start=result[i],q=ids.get(start.group),row=q.kind==='row',pad=q.kind==='pad',
    horizontal=q.kind==='beam'||q.kind==='sweep';
   if(q.kind==='weave')continue;
   const others=result.filter((_,j)=>j!==i);
   const s=views.map((v,j)=>v.local(others,cams[j]));
   const box=limits(start),bounds=box.size;
   const strengths=start.verts.map(v=>freedom(v,i));
   let best=start;
   function tryPart(g){
    const b=limits(g);
    if(lim.some((maxV,k)=>b.hi[k]>maxV+.000001||b.lo[k]<lower[k]-.000001||
      box.hi[k]>maxV-.00001&&b.hi[k]<maxV-.00001||box.lo[k]<lower[k]+.00001&&b.lo[k]>lower[k]+.00001))return;
    const next=s.map(fn=>fn(g));
    if(rank(next)>rank(scores)+1e-8){best=g;scores=next}
   }
   const vec=start.verts.map(v=>v.map((x,k)=>2*(x-box.c[k])/max(bounds[k],.01)));
   const modal=pad||q.kind==='bow'||horizontal;
   const ops=modal?[[0,()=>1],[1,()=>1],[2,()=>1],[0,x=>x],[1,(x,y)=>y],[2,(x,y,z)=>z],[2,x=>x*x],[1,x=>x*x],[2,(x,y)=>y],[1,(x,y,z)=>z],[0,(x,y,z)=>x*z],[1,(x,y,z)=>y*z],[0,(x,y,z)=>x*z*z],[2,(x,y,z)=>x*x*z]]:[[0,()=>1],[1,()=>1],[0,(x,y,z)=>z],[1,(x,y,z)=>z],[2,(x,y,z)=>1+z]];
   for(const [k,displace] of ops){
    const base=best;
    for(const sign of [-1,1]){
     const f=step*sign*(row?.72:1);
    tryPart({...base,verts:base.verts.map((v,j)=>{
      const u=v.slice();u[k]+=f*strengths[j]*displace(...vec[j]);return u
     })})
    }
   }
   if(!horizontal&&!pad&&q.kind!=='bow'){
    const b=best;
    const cnt=b.verts.length-2,layers=b.sectionCount||4;
    if(cnt%layers===0){
     const n=cnt/layers,avg=listMean(b.verts,n,layers);
     for(const sc of [1+.026*step,1-.025*step])tryPart({...b,verts:b.verts.map((v,j)=>
      j>=cnt?v:mix(avg[Math.floor(j/n)],v,1+strengths[j]*(sc-1)))})
    }
   }
   result[i]=best;
   await pulse('逐件校正 · '+(i+1)+'/'+parts.length,scores);
  }
  for(let [i,v] of views.entries())cams[i]=M.refineCamera(v,result,inputs[i],cams[i],48);
  scores=full(result);
  if(min(...scores)>.959)break;
 }
 return result;
}
function listMean(v,n,k){
 return Array.from({length:k},(_,j)=>[0,1,2].map(l=>v.slice(j*n,j*n+n).reduce((s,w)=>s+w[l],0)/n))
}
const api={link,adjust,limits};
if(typeof module==='object'&&module.exports)module.exports=api;else root.Junctions=api
})(globalThis);
