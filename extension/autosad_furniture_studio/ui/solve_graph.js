(function(root){
'use strict';
const node=typeof module==='object'&&module.exports;
const J=node?require('./junctions'):root.Junctions;
const Q=node?require('./assembly_quality'):root.AssemblyQuality;
const M=node?require('./multiview'):root.MultiView,R=node?require('./refine'):root.FitReview,A=node?require('./assembly'):root.AssemblyGraph;
const {PI,min,max,abs,hypot,cos,sin}=Math;
const angles={front:0,side:-PI/2,right:PI/2,back:PI,angle:.66,reverse:-.66};
const cut=(a,b,c)=>max(b,min(c,a));
const rank=q=>q.reduce((s,x)=>s+x,0)+2.6*min(...q);
function cameras(parts,srcs,views,idx,prev){
 return srcs.map((src,i)=>{
  const a=angles[src.view],base=idx===0&&prev?prev.cams[i].slice():idx===0?M.start(views[i],parts,src,''):M.alignment(parts,[a??0,idx===1?.14:.23,idx===1?.22:.105],src);
  if(src.strictSide)base[0]=a;
  return M.refineCamera(views[i],parts,src,base,55)
 })
}
function scans(inputs,res){return inputs.map(s=>[0,1].map(i=>R.scanlines(s,i,res)))}
function desc(plan){return plan.parts.map(q=>q.id+(q.count*(q.mirror?2:1)>1?'×'+(q.count*(q.mirror?2:1)):'')).join('、')}

// Filled cell interiors are only an initialization aid for open weave. The
// original masks, open cells and real triangle mesh are used for every score
// reported to the user and for the decision to accept.
function weaveRegistration(source){
 const {W,H,ref,h}=source, filled=ref.slice(),seen=new Uint8Array(ref.length);
 const queue=new Int32Array(ref.length),threshold=Math.round(h*h*.0032);
 for(let at=0;at<ref.length;at++){
  if(ref[at]||seen[at])continue;
  let head=0,count=1,open=false;
  seen[at]=1;queue[0]=at;
  function visit(next){
   if(ref[next]||seen[next])return;
   seen[next]=1;queue[count++]=next;
  }
  while(head<count){
   const j=queue[head++],x=j%W;
   if(x>0)visit(j-1);else open=true;
   if(x<W-1)visit(j+1);else open=true;
   if(j>=W)visit(j-W);else open=true;
   if(j+W<ref.length)visit(j+W);else open=true;
  }
  if(!open&&count<=threshold)for(let i=0;i<count;i++)filled[queue[i]]=1;
 }
 return {...source,ref:filled};
}

async function tuneWeave(plan,form,p,cams,views,dims,pulse){
 const initialMesh=form.generate(p);
 let highest=rank(views.map((view,i)=>view.score(initialMesh,cams[i])));
 const decisions=[];
 for(let i=0;i<plan.parts.length;i++){
  if(plan.parts[i].kind!=='weave')continue;
  const initial=[plan.parts[i].count,plan.parts[i].values[15]];
  for(const axis of [0,1]){
   const original=plan.parts[i],current=axis?original.values[15]:original.count;
   let next=null;
   for(const change of [-3,-1,1,3]){
    const count=current+change;
    if(count<3||count>32)continue;
    const member={...original,values:original.values.slice()};
    if(axis)member.values[15]=count;else member.count=count;
    const revised={...plan,parts:plan.parts.map((part,j)=>i===j?member:part)};
    const adapted=A.shape(dims,revised),params={...p};
    const mesh=adapted.generate(params),score=rank(views.map((view,j)=>view.score(mesh,cams[j])));
    if(score>highest+.002){highest=score;next={plan:revised,form:adapted,p:params};}
   }
   if(next)({plan,form,p}=next);
  }
  const end=[plan.parts[i].count,plan.parts[i].values[15]];
  if(end.some((count,j)=>count!==initial[j]))decisions.push({group:plan.parts[i].id,from:initial,to:end});
  const mesh=form.generate(p);
  await pulse('核對編織間距',views.map((view,i)=>view.score(mesh,cams[i])));
 }
 return {plan,form,p,decisions};
}
// Seed only the observable distances between feet. Use multiple horizontal
// scan lines to reject a thin footrest or a ground shadow at one height.
function initialize(form,inputs){
 const p={...form.initial};
 for(const {q,index:i} of form.items){
  if(q.kind!=='post'||q.values[2]>3||!q.mirror)continue;
  const front=q.values[1]<0;
  for(const src of inputs){
   if(!['front','side','right','back'].includes(src.view))continue;
   const side=src.strictSide;
   if(!side&&(src.view==='front')!==front)continue;
   let hits=[];
   for(let r=.70;r<.86;r+=.012){
    const j=Math.floor(src.top+src.h*r)*src.W,ls=[];
    let x0=-1;
    for(let i=0;i<=src.W;i++){
     if(i<src.W&&src.ref[j+i]){if(x0<0)x0=i}
     else if(x0>=0){if(i-x0>src.h*.006)ls.push([(x0+i-1)/2,i-x0]);x0=-1}
    }
    if(ls.length<2||ls.length>4)continue;
    let pair=ls[side?(front===(src.view==='side')?ls.length-1:0):ls.length-1];
    let f=abs(pair[0]-src.cx)/(src.span*src.h)*100;
    if(f>14)hits.push(f)
   }
   if(hits.length<5)continue;
   const key='g'+i+'_'+(side?1:0);
   if(!form.ranges[key])continue;
   const [l,h]=form.ranges[key],sign=Math.sign(p[key]);
   const v=hits.sort((a,b)=>a-b)[hits.length>>1];
   p[key]=cut(.45*p[key]+.55*sign*v,l,h);
  }
 }
 return p
}
// Solve a trilinear 3-D displacement field by sparse least squares. A knot
// is shared by every adjacent part and all views. Ground contacts remain at Z=0.
function field(parts,cams,inputs,samples,spacing,sigma,weights,freedom){
 const {vs,fs}=R.flatten(parts),knots=new Map(),ng=[];
 const basis=vs.map(v=>{
  const a=v.map(x=>Math.floor(x/spacing)),f=v.map((x,j)=>x/spacing-a[j]),res=[];
  for(let k=0;k<8;k++){
   const x=k&1,y=k>>1&1,z=k>>2;
   const w=(x?f[0]:1-f[0])*(y?f[1]:1-f[1])*(z?f[2]:1-f[2]);
   if(w<.00005)continue;
   const key=(x+a[0])*1000000+(y+a[1])*1000+z+a[2];
   if(!knots.has(key))knots.set(key,knots.size*3);
   res.push([knots.get(key),w]);
  }
  return res;
 });
 const n=knots.size*3;
 for(const [key,j] of knots)for(const k of [1,1000,1000000])if(knots.has(key+k))ng.push([j,knots.get(key+k)]);
 const eqs=[],b=new Float64Array(n),diag=new Float64Array(n),reg=3.2;
 diag.fill(reg);
 for(let i=0;i<inputs.length;i++){
  const z=cams[i],proj=R.projection(vs,z),[sa,ca,se,ce]=[sin(z[0]),cos(z[0]),sin(z[1]),cos(z[1])];
  for(const e of R.pairs(proj,fs,samples[i],sigma,'balance')){
   const {a,t,nx,ny,r,w}=e,idx=[],values=[];
   if(!Number.isFinite(t)||!Number.isFinite(r)||w<.000001)continue;
   const den=hypot(nx,ny),weight=w*weights[i]*den**2;
   const residual=cut(r/den,-sigma*2,sigma*2);
   for(const [id,k] of [[a,1-t],[e.b,t]]){
    const [x,y,h]=vs[id],dist=(sa*x-ca*y)*ce+(h-500)*se;
    const scale=k/(den*(1-z[2]*dist*.001));
    const dot=(nx*(proj[0][id]-z[4]*1000)+ny*(proj[1][id]-z[5]*1000))*z[2]*.001;
    const dx=scale*((ca*nx+sa*se*ny)*z[3]+dot*sa*ce);
    const dy=scale*((sa*nx-ca*se*ny)*z[3]-dot*ca*ce);
    const dz=scale*(-ny*ce*z[3]+dot*se)*min(1,max(0,h/58),max(0,(1000-h)/48));
    for(const [j,l] of basis[id]){idx.push(j);values.push(dx*l,dy*l,dz*l)}
   }
   for(let m=0;m<idx.length;m++)for(let k=0;k<3;k++){
    const j=idx[m]+k,v=values[m*3+k];
    b[j]+=weight*v*residual;diag[j]+=weight*v*v;
   }
   eqs.push([idx,values,weight])
  }
 }
 const smooth=1.3;
 for(const [i,j] of ng)for(let k=0;k<3;k++){diag[i+k]+=smooth;diag[j+k]+=smooth}
 const dot=(a,b)=>{let q=0;for(let i=0;i<n;i++)q+=a[i]*b[i];return q};
 const x=new Float64Array(n),v=new Float64Array(n),y=new Float64Array(n);
 let last=0;
 for(let i=0;i<10;i++){
  let norm=0;
  for(let j=0;j<n;j++)norm+=b[j]*b[j]/diag[j];
  if(!(norm>1e-7))break;
  for(let j=0;j<n;j++){v[j]=b[j]/diag[j]+(last?norm/last:0)*v[j];y[j]=v[j]*reg}
  for(const [idx,val,w] of eqs){
   let a=0;for(let m=0;m<idx.length;m++){let j=idx[m];a+=val[m*3]*v[j]+val[m*3+1]*v[j+1]+val[m*3+2]*v[j+2]}
   a*=w;
   for(let m=0;m<idx.length;m++){let j=idx[m];y[j]+=a*val[m*3];y[j+1]+=a*val[m*3+1];y[j+2]+=a*val[m*3+2]}
  }
  for(const [u,t] of ng)for(let k=0;k<3;k++){const r=smooth*(v[u+k]-v[t+k]);y[u+k]+=r;y[t+k]-=r}
  const step=norm/max(1e-8,dot(v,y));
  for(let j=0;j<n;j++){x[j]+=step*v[j];b[j]-=step*y[j]}
  last=norm;
 }
 const cap=min(spacing*.145,12);
 const delta=basis.map((set,i)=>[0,1,2].map(k=>{
  let q=0;for(const [j,t] of set)q+=t*cut(x[j+k],-cap,cap);
  return k!==2?q:q*min(1,max(0,vs[i][2]/58),max(0,(1000-vs[i][2])/48));
 }));
 return fraction=>{
  let pos=0;
  return parts.map((g,i)=>({...g,verts:g.verts.map(a=>{
   const d=delta[pos++],preserveSection=((g.kind==='weave'||g.kind==='row') ? .58 : 1)*freedom(a,i);
   return a.map((x,k)=>x+fraction*d[k]*preserveSection);
  })}))
 }
}
async function run(inputs,plan,dims,colors,pulse=async()=>{},prev=null){
 const src=inputs.map(x=>({...x,strictSide:['side','right'].includes(x.view)}));
 let form=A.shape(dims,plan);
 const woven=plan.parts.some(x=>x.kind==='weave');
 const coarseInputs=woven?src.map(weaveRegistration):src;
 const coarseForm=woven?{...form,generate:p=>form.generate(p,false,true)}:form;
 let views=coarseInputs.map(v=>M.makeView(v,510)),sample=scans(coarseInputs,235);
 const evalAt=(parts,cams)=>views.map((v,i)=>v.score(parts,cams[i]));
 const better=(a,b)=>rank(a.q)>rank(b.q);
 let winner,initial;
 for(let pass=0;pass<2;pass++){
  let p=pass?initialize(form,src):{...form.initial};
  if(prev&&pass===0){
   for(const item of form.items){
    const was=prev.plan.parts.findIndex(e=>e.id===item.q.id&&JSON.stringify(e.values)===JSON.stringify(item.q.values));
    if(was>=0)for(const k of item.keys)if(form.ranges[k]){
     const v=prev.p[k.replace(/^g\d+_/,'g'+was+'_')];
     if(Number.isFinite(v))p[k]=cut(v,...form.ranges[k].slice(0,2));
    }
   }
  }
  let model=coarseForm.generate(p),cams=cameras(model,coarseInputs,views,pass,prev),q=evalAt(model,cams);
  if(!initial)initial=q.slice();
  let top={p,cams,q};
  for(let i=0;i<22;i++){
   const step=R.fitStep(coarseForm,p,cams,coarseInputs,sample,max(3,(pass?52:38)*.845**i),plan.focus,q.map(x=>1+max(0,.94-x)*7));
   let next;
   for(let k of [1,.5,.17]){
    const trial=step(k);trial.q=evalAt(coarseForm.generate(trial.p),trial.cams);
    if(!next||better(trial,next))next=trial;
    if(rank(next.q)>rank(q)+.025)break
   }
   if(i<10||i%4===0||rank(next.q)>rank(q))({p,cams,q}=next);
   if(better(next,top))top=next;
   if(i%6===5)({p,cams,q}=top);
   await pulse((woven?'配準外框':'擬合零件')+' '+(pass+1)+' · '+(i+1),top.q)
  }
  if(!winner||better(top,winner))winner=top;
  if(min(...winner.q)>.936)break;
 }
 let {p,cams}=winner;
 if(woven)views=src.map(v=>M.makeView(v,510));
 const tuned=woven?await tuneWeave(plan,form,p,cams,views,dims,pulse):null;
 if(tuned)({plan,form,p}=tuned);
 let parts=form.generate(p,true);
 if(woven)initial=evalAt(parts,cams);
 if(!plan.links)parts=J.link(parts,plan);
 else parts=Q.repairLocal(parts,plan,dims);
 // Joining endpoints can move a boundary (e.g. the top of a spindle).
 // Always register and ultimately score the same dimensioned mesh that
 // the host will persist, even if no subsequent numerical step is accepted.
 const envelope=mesh=>A.normalize(mesh,1000*dims.width/dims.height,1000*dims.depth/dims.height);
 envelope(parts);
 const pins=Q.lockedPorts(parts,plan,dims);
 const freedom=(point,i)=>Q.freedom(point,pins.get('form_'+(i+1)));
 views=src.map(v=>M.makeView(v,890));
 const samples=[scans(src,382),scans(src,665)];
 let q=evalAt(parts,cams);
 for(let i=0;i<24;i++){
  if(i===12 && min(...q)<.923){
   parts=await J.adjust(parts,plan,cams,src,M,dims,pulse,freedom);
   envelope(parts);
   q=evalAt(parts,cams);
  }
  if(i%3===0){
   for(let [j,v] of views.entries())cams[j]=M.refineCamera(v,parts,src[j],cams[j],50);
   q=evalAt(parts,cams)
  }
  const dense=plan.parts.some(x=>x.kind==='weave');
  const spacing=i<4?172:i<8?94:i<12?55:i<17?38:24;
  const move=field(parts,cams,src,samples[i<6?0:1],dense?max(60,spacing):spacing,i<4?18:i<8?8:i<17?4:2.8,
   q.map(x=>1+max(0,.965-x)*13),freedom);
  let next=null;
  for(let w of [1,.45,.2]){
   const g=move(w);A.normalize(g,1000*dims.width/dims.height,1000*dims.depth/dims.height);
   const score=evalAt(g,cams);if(rank(score)>rank(q)&&(!next||rank(score)>rank(next.score)))next={g,score};
   if(next&&rank(next.score)>rank(q)+.003)break;
  }
  if(next){parts=next.g;q=next.score}
  await pulse('回修共用曲面 '+(i+1),q);
  if(min(...q)>.955||i>=14&&min(...q)>.92)break
 }
 // Compare a finite number of endpoint repairs. Assess the dimensioned
 // deliverable itself, independently of the optimizer's silhouette loss.
 const candidates=[];
 const inspect=(geometry,camera)=>{
  envelope(geometry);
  const recipe=M.recipe(geometry.map(g=>({...g,faces:g.faces.map(face=>face.slice())})),dims,'AI 分件模型',colors);
  const mesh=recipe.parts.map(g=>({faces:g.faces,verts:g.vertices.map(v=>v.map((x,k)=>(x+g.position[k])*1000/dims.height))}));
  const quality=Q.inspect(geometry,recipe,plan,dims);
  return {recipe,mesh,quality,cams:camera.slice()};
 };
 let verified=inspect(parts,cams);
 candidates.push(verified);
 for(let i=0;i<2&&plan.links&&!verified.quality.pass;i++){
  const repaired=Q.regularizeStock(Q.repairLocal(parts,plan,dims),dims);
  if(repaired.every((g,j)=>g===parts[j]))break;
  parts=repaired.map(g=>({...g,verts:g.verts.map(v=>v.slice())}));
  verified=inspect(parts,cams);
  candidates.push(verified);
  await pulse('核對接點與外框 '+(i+1),evalAt(verified.mesh,cams));
 }
 for(const candidate of candidates)candidate.score=evalAt(candidate.mesh,candidate.cams);
 candidates.sort((a,b)=>a.quality.total-b.quality.total||min(...b.score)-min(...a.score));
 const {recipe,mesh,quality}=candidates[0];
 const reports=src.map((s,i)=>{
  cams[i]=M.refineCamera(views[i],mesh,s,cams[i],70);
  if(s.strictSide)cams[i][0]=angles[s.view];
  return {...M.makeView(s,s.h).stats(mesh,cams[i]),view:s.view}
 });
 return {plan,p,cams,initial,reports,recipe,quality,weaveTuning:tuned?.decisions||[]};
}
const api={run,desc,weaveRegistration};
if(node)module.exports=api;else root.SolveGraph=api;
})(globalThis);
