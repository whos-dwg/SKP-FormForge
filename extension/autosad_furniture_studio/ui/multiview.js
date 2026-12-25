(function(root){
'use strict';
const Forms=typeof module==='object'&&module.exports?require('./chair_forms.js'):root.ChairForms;
const {abs,min,max,PI}=Math;
const lut=new Uint8Array(65536);for(let i=1;i<65536;i++)lut[i]=lut[i>>1]+(i&1);
function makeView(source,res){
 const ratio=Math.min(res/source.h,1),edge=Math.ceil(res*.1);
 const W=Math.ceil(source.W*ratio)+2*edge,H=Math.ceil(source.H*ratio)+2*edge,M=(W+31)>>5;
 const h=source.h*ratio,cx=source.cx*ratio+edge,cy=source.cy*ratio+edge;
 let mask=new Int32Array(M*H),N=0;
 for(let j=edge;j<H-edge;j++)for(let i=edge;i<W-edge;i++)if(source.ref[Math.min(source.H-1,Math.round((j-edge)/ratio))*source.W+Math.min(source.W-1,Math.round((i-edge)/ratio))]){mask[j*M+(i>>5)]|=1<<(i&31);N++}
 let buf=new Int32Array(mask.length),changed=null;
 function draw(verts,tri,z){
  const [a,e,inv,scl,xoff,yoff]=z,scale=h*scl,dx=cx+h*xoff,dy=cy+h*yoff,s=Math.sin(a),c=Math.cos(a),se=Math.sin(e),ce=Math.cos(e);
  let px=new Float64Array(verts.length),py=new Float64Array(verts.length);
  for(let i=0;i<verts.length;i++){
   const X=verts[i][0]/1000,Y=verts[i][1]/1000,Z=verts[i][2]/1000-.5;
   const f=s*X-c*Y,d=scale/(1-inv*(f*ce+Z*se));
   px[i]=(c*X+s*Y)*d+dx;py[i]=(se*f-ce*Z)*d+dy;
  }
  for(let f of tri){
   let a=f[0],b=f[1],c=f[2],t;
   if(py[b]<py[a]){t=a;a=b;b=t}if(py[c]<py[b]){t=b;b=c;c=t}if(py[b]<py[a]){t=a;a=b;b=t}
   let y0=py[a],y1=py[b],y2=py[c],x0=px[a],x1=px[b],x2=px[c],start=Math.max(0,Math.ceil(y0)),end=Math.min(H,Math.ceil(y2));
   if(start>=end)continue;
   const k=(x2-x0)/(y2-y0),k1=(x1-x0)/(y1-y0),k2=(x2-x1)/(y2-y1);
   for(let y=start;y<end;y++){
    const u=x0+(y-y0)*k,v=y<y1?x0+(y-y0)*k1:x1+(y-y1)*k2;
    const l=Math.max(0,Math.ceil(Math.min(u,v))),r=Math.min(W,Math.ceil(Math.max(u,v)))-1;
    if(l>r)continue;
    let L=y*M+(l>>5),R=y*M+(r>>5),m1=-1<<(l&31),m2=-1>>>(31-(r&31));
    if(changed)for(let j=L;j<=R;j++)if(!buf[j])changed.push(j);
    if(L===R)buf[L]|=m1&m2;
    else{buf[L]|=m1;buf[R]|=m2;for(let j=L+1;j<R;j++)buf[j]=-1}
   }
  }
 }
 function score(parts,z){
  buf.fill(0);for(let g of parts)draw(g.verts,g.faces,z);
  let m=0,n=0;for(let j=0;j<buf.length;j++){
   let d=buf[j],x=d&mask[j];m+=lut[x&65535]+lut[x>>>16];n+=lut[d&65535]+lut[d>>>16];
  }
  return m/(N+n-m)
 }

 function stats(parts,z){
   const iou=score(parts,z);
   return {iou,camera:[...z.slice(0,3),z[3]*source.h,source.cx+source.h*z[4],source.cy+source.h*z[5]]}
 }
 // Cache the union of the other parts; recompute the exact same binary
 // overlap on the scan-line words touched by the trial component.
 function local(other,z){
  score(other,z);
  const base=buf.slice();
  let intersection=0,union=N;
  for(let i=0;i<base.length;i++){
   const a=base[i]&mask[i],b=base[i]&~mask[i];
   intersection+=lut[a&65535]+lut[a>>>16];union+=lut[b&65535]+lut[b>>>16];
  }
  buf.fill(0);
  return g=>{
   const touched=[];changed=touched;
   try{draw(g.verts,g.faces,z)}finally{changed=null}
   let m=intersection,n=union;
   for(let i of touched){
    const d=buf[i]&~base[i],a=d&mask[i],b=d&~mask[i];
    m+=lut[a&65535]+lut[a>>>16];n+=lut[b&65535]+lut[b>>>16];
    buf[i]=0
   }
   return m/n;
  };
 }
 function overlay(parts,z){score(parts,z);return {buf,M,W,H,mask,edge}}; return {score,stats,overlay,local}
}
function prepare(W,H,ref,view){
 let x0=W,y0=H,x1=0,y1=0,n=0;
 for(let j=0;j<H;j++)for(let i=0;i<W;i++)if(ref[j*W+i]){x0=min(i,x0);x1=max(i,x1);y0=min(j,y0);y1=max(j,y1);n++}
 const h=y1-y0+1;
 if(h<100||n<.025*W*H||n>.995*W*H)throw Error('前景不清楚，請改用整件家具的透明或淺色素底圖。');
 return {W,H,h,ref,view,cx:(x1+x0)/2,cy:(y1+y0)/2,top:y0,span:(x1-x0+1)/h}
}
const mid={front:0,back:PI,side:-PI/2,right:PI/2,angle:.66,reverse:-.66};
function alignment(parts,z,src){
 let x=1e5,y=x,b=-x,r=b;const a=z[0],e=z[1],s=Math.sin(a),c=Math.cos(a),se=Math.sin(e),ce=Math.cos(e);
 for(const g of parts)for(const v of g.verts){
  const X=v[0]/1000,Y=v[1]/1000,Z=v[2]/1000-.5,f=X*s-Y*c,k=1/(1-z[2]*(f*ce+se*Z)),u=(c*X+s*Y)*k,w=(se*f-ce*Z)*k;
  x=min(x,u);r=max(r,u);y=min(y,w);b=max(b,w)
 }
 const scale=1/(b-y);
 return [a,e,z[2],scale,-(r+x)*scale*.5,-(b+y)*scale*.5]
}
const moves=[.008,.008,.016,.004,.0026,.0026];
function camera(view,parts,z,steps,reps=2){
 let best=view.score(parts,z);
 for(let mult of steps)for(let rep=0;rep<reps;rep++){
  let changed=false;
  for(let i of [4,5,3,0,1,2]){
   let prev=z[i],win=prev;
   for(let sign of [-1,1]){
    let x=prev+sign*mult*moves[i];
    if(x<[-3.5,-.07,0,.68,-.20,-.18][i]||x>[3.5,.5,.54,1.28,.20,.18][i])continue;
    z[i]=x;let score=view.score(parts,z);
    if(score>best){best=score;win=x;changed=true}
   }
   z[i]=win;
  }
  if(!changed)break;
 }
 return best
}
function start(view,parts,src,type){
 const base=mid[src.view];
 let angles=base===undefined?[.39,-.39,.78,-.78,0,-PI/2,PI]:abs(base)===.66?[.37,.58,.77,.93].map(v=>v*Math.sign(base)):[base];
 let tries=[];
 for(const a of angles)for(const inv of src.wide?[.025,.09,.16,.235]:[.06,.23,.36])for(const e of src.wide?[.04,.105,.17,.26,.34]:[.055,.155,.245]){
   const z=alignment(parts,[a,e,inv],src);
   tries.push({z,score:view.score(parts,z)});
 }
 tries.sort((a,b)=>b.score-a.score);
 for(const t of tries.slice(0,4))t.score=camera(view,parts,t.z,[5,2.5,1.2],2);
 tries.sort((a,b)=>b.score-a.score);return tries[0].z
}
// Joint camera refinement keeps thin legs from being lost when scale & elevation
// have to move together. No distortion or axis-specific stretch is permitted.
function refineCamera(view,parts,source,z,n){
 const centre=mid[source.view], span=source.view==='angle'||source.view==='reverse'?.46:.19;
 const lo=[centre==null?-3.6:centre-span,-.08,0,source.wide?.45:.68,-.20,-.18];
 const hi=[centre==null?3.6:centre+span,.47,source.wide?.27:.54,1.28,.20,.18];
 if(source.strictSide)lo[0]=hi[0]=centre;
 const probe=x=>{
  let a=x.map((v,i)=>max(lo[i],min(hi[i],v)));
  return {v:a,f:view.score(parts,a)};
 };
 const queue=[probe(z)];
 for(let i=0;i<6;i++){
  const row=z.slice();row[i]+=moves[i]*2*(row[i]>hi[i]-moves[i]*2?-1:1);
  queue.push(probe(row));
 }
 for(let count=0;count<n;count++){
  queue.sort((a,b)=>b.f-a.f);
  const worst=queue[6],mean=z.map((_,i)=>queue.slice(0,6).reduce((s,q)=>s+q.v[i],0)/6);
  const line=t=>probe(mean.map((x,i)=>x+t*(x-worst.v[i])));
  let trial=line(1);
  if(trial.f>queue[0].f){
   const expand=line(2);if(expand.f>trial.f)trial=expand;
  }else if(trial.f<=queue[5].f){
   const inner=line(trial.f>worst.f?.5:-.5);
   if(inner.f>trial.f)trial=inner;
   if(trial.f<=worst.f){
    for(let i=1;i<7;i++)queue[i]=probe(queue[i].v.map((x,j)=>(x+queue[0].v[j])*.5));
    continue;
   }
  }
  queue[6]=trial;
 }
 queue.sort((a,b)=>b.f-a.f);
 return queue[0].v;
}

function recipe(parts,dims,title,colors){
 const size=dims.height/1000,round=x=>Math.round(x*1e5)/1e5;
 return {name:title,unit:'mm',version:1,parts:parts.map((g,i)=>{
  const lo=[1e6,1e6,1e6],hi=lo.map(x=>-x);
  for(let v of g.verts)for(let k=0;k<3;k++){lo[k]=min(lo[k],v[k]);hi[k]=max(hi[k],v[k])}
  // Round the world bounds first. Rounding position independently moves
  // halves of the last decimal place across the ground plane.
  const position=lo.map((l,i)=>(round(l*size)+round(hi[i]*size))*.5);
  const vertices=g.verts.map(v=>v.map((x,i)=>Math.round((round(x*size)-position[i])*1e6)/1e6));
  let vol=0;
  for(let f of g.faces){
   const [a,b,c]=f.map(i=>vertices[i]);
   vol+=a[0]*(b[1]*c[2]-b[2]*c[1])+a[1]*(b[2]*c[0]-b[0]*c[2])+a[2]*(b[0]*c[1]-b[1]*c[0]);
  }
  if(vol<0)for(let f of g.faces)f.reverse();
  return {name:g.name,id:'form_'+(i+1),kind:'mesh',color:colors[g.material],vertices,position,rotation:[0,0,0],faces:g.faces};
 })};
}
// Optimise bounded shape and camera parameters jointly, including the
// weakest projection. A local improvement cannot borrow another view's mesh.
async function bundle(F,p,cams,views,inputs,pulse){
 const names=Object.keys(F.ranges);
 const flat=[...names.map(k=>p[k]),...cams.flat()];
 const ranges=[...names.map(k=>F.ranges[k])];
 for(let i=0;i<inputs.length;i++){
  const center=mid[inputs[i].view]??cams[i][0],span=abs(center)===.66?.46:.18;
  ranges.push([center-span,center+span,.008],[-.08,.46,.01],[0,.54,.018],[.69,1.27,.006],[-.18,.18,.003],[-.18,.18,.003]);
 }
 function unpack(x){
  const model={};
  for(let j=0;j<names.length;j++)model[names[j]]=x[j];
  const camera=views.map((_,i)=>x.slice(names.length+6*i,names.length+6*i+6));
  return {model,camera}
 }
 function run(x){
  const {model,camera}=unpack(x);
  const mesh=F.generate(model);
  const q=views.map((v,i)=>v.score(mesh,camera[i]));
  return {x,q,value: q.reduce((s,b)=>s+b,0)+2.1*min(...q)};
 }
 let best=run(flat);
 for(let loop=0;loop<4;loop++){
  // Jacobian of overlap with respect to dimensionless step sizes.
  let sum=0;
  const g=ranges.map(([l,h,delta],j)=>{
    let x=best.x.slice(),m=loop<2?.62:.34;
    x[j]=min(h,best.x[j]+m*delta);const b=run(x).value;
    x[j]=max(l,best.x[j]-m*delta);const a=run(x).value;
    const val=b-a;sum+=val*val;
    return val;
  });
  if(sum>1e-16){
   const start=best.x;
   for(let k of [4,2,1,.5,.25,.12]){
    const t=run(start.map((v,j)=>max(ranges[j][0],min(ranges[j][1],v+k*g[j]*ranges[j][2]/Math.sqrt(sum)))));
    if(t.value>best.value)best=t;
   }
  }
  await pulse('聯合校正 '+(loop+1)+' / 4',best.q);
  // Fit an acceleration direction from successive whole passes.
  let start=best.x;
  for(let j=0;j<ranges.length;j++){
   const [l,h,d]=ranges[j];
   const s=loop<2?1.5:.66;
   const value=best.x[j];
   for(let dir of [-1,1]){
    let x=best.x.slice();x[j]=value+d*dir*s;
    if(x[j]<l||x[j]>h)continue;
    const t=run(x);if(t.value>best.value)best=t;
   }
   if(j%10===0)await pulse('聯合校正 '+(loop+1)+' / 4',best.q);
  }
  const end=best.x;
  for(let k of [1,2,3]){
   const t=run(end.map((v,j)=>max(ranges[j][0],min(ranges[j][1],v+(v-start[j])*k))));
   if(t.value>best.value)best=t;
  }
 }
 const out=unpack(best.x);Object.assign(p,out.model);cams.splice(0,cams.length,...out.camera);
}

async function fit(inputs,type,dims,colors,notify=()=>{},stop=()=>false){
 if(!Array.isArray(inputs)||inputs.length<2||inputs.length>4)throw Error('需 2 至 4 張參考圖。');
 if(!['width','depth','height','seat'].every(k=>Number.isFinite(dims?.[k])&&dims[k]>0))throw Error('餐椅尺寸無效。');
 const F=Forms.shape(type,dims),p=F.initial;
 let coarse=F.generate(p),parts=coarse,views=inputs.map(v=>makeView(v,350)),cams=[];
 let last=Date.now();
 async function pulse(msg,scores){
  if(Date.now()-last>75){notify(msg,scores);await new Promise(r=>setTimeout(r,0));last=Date.now()}
  if(stop())throw Error('已取消校形，未更動版本。')
 }
 for(let [i,v] of views.entries()){
  cams.push(start(v,parts,inputs[i],type));await pulse('比對相機 '+(i+1)+' / '+views.length)
 }
 const measure=g=>views.map((v,i)=>v.score(g,cams[i]));
 let scores=measure(parts);
 const initial=scores.slice();
 const merit=s=>s.reduce((a,b)=>a+b,0)+.55*min(...s);
 const steps=[4,3,2,1.4,1,.7,.45,.3];
 for(let [idx,m] of steps.entries()){
  if(idx===4)views=inputs.map(v=>makeView(v,670));
  for(let rep=0;rep<3;rep++){
   for(let [i,v] of views.entries()){
    camera(v,parts,cams[i],[m,.45*m],2);if(rep===0&&[2,4,6,7].includes(idx))cams[i]=refineCamera(v,parts,inputs[i],cams[i],48);
    await pulse('配準視角 '+(idx+1)+' / '+steps.length,scores)
   }
   scores=measure(parts);
   for(const [k,[lo,hi,s]] of Object.entries(F.ranges)){
    let prev=p[k],win=prev;
    for(let dir of [-1,1]){
     let x=prev+s*m*dir;if(x<lo||x>hi)continue;
     p[k]=x;
     const candidate=F.generate(p),test=measure(candidate);
     if(merit(test)>merit(scores)){scores=test;win=x;parts=candidate}
    }
    p[k]=win;
    await pulse('校正共用幾何 '+(idx+1)+' / '+steps.length,scores);
   }
  }
 }
 if(min(...scores)<.94)await bundle(F,p,cams,views,inputs,pulse);
 parts=F.generate(p,true);
 const generated=recipe(parts,dims,Forms.names[type],colors);
 const finalMesh=generated.parts.map(g=>({faces:g.faces,verts:g.vertices.map(v=>v.map((x,j)=>(x+g.position[j])*1000/dims.height))}));
 const reports=[];
 for(let i=0;i<inputs.length;i++){
   camera(views[i],parts,cams[i],[1,.5,.25,.12],2);cams[i]=refineCamera(views[i],parts,inputs[i],cams[i],65);
   await pulse('精細網格 '+(i+1)+' / '+views.length,scores);
   const exact=makeView(inputs[i],inputs[i].h);
   reports.push({...exact.stats(finalMesh,cams[i]),view:inputs[i].view});
 }
 return {recipe:generated,reports,initial,p,cams};
}
const api={fit,prepare,makeView,recipe,refineCamera,alignment,start,camera};
if(typeof module==='object'&&module.exports)module.exports=api;else root.MultiView=api;
})(globalThis);


