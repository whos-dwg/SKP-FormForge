(function(root){
'use strict';
const node=typeof module==='object'&&module.exports;
const M=node?require('./multiview'):root.MultiView,F=node?require('./adaptive_forms'):root.AdaptiveForms;
const {PI,min,max,abs,cos,sin,sqrt}=Math;
const clamp=(x,l,h)=>max(l,min(h,x));
function projection(points,z){
 const [a,e,inv,k,dx,dy]=z,s=sin(a),c=cos(a),se=sin(e),ce=cos(e);
 const x=new Float64Array(points.length),y=x.slice();
 for(let i=0;i<points.length;i++){
  const [l,m,h]=points[i],f=l*s-m*c,d=k/(1-inv*(f*ce+(h-500)*se)*.001);
  x[i]=(c*l+s*m)*d+1000*dx;y[i]=(f*se-(h-500)*ce)*d+1000*dy
 }
 return [x,y];
}
function scanlines(src,axis,count){
 const {W,H,h,ref,cx,cy}=src,dim=axis?W:H,other=axis?H:W,center=axis?cx:cy,across=axis?cy:cx;
 const step=max(1,Math.round(h/count));
 const rows=[];
 for(let r=Math.floor(step/2);r<dim;r+=step){
  const hits=[];
  let last=0;
  for(let i=0;i<=other;i++){
   const b=i===other?0:ref[axis?i*W+r:r*W+i];
   if(b!==last)hits.push((i-.5-across)*1000/h);
   last=b;
  }
  rows.push({coord:(r-center)*1000/h,hits});
 }
 return {rows,step:1000*step/h};
}
// Project the shared triangles onto both families of scan lines. Every extreme
// carries the actual edge endpoints, so the residuals have a geometric Jacobian.
function contours([x,y],tri,{rows,step},axis){
 const u=axis?y:x,v=axis?x:y,first=rows[0].coord;
 const bins=rows.map(()=>[]);
 for(let f of tri){
  let [a,b,c]=f,t;
  if(v[a]>v[b]){t=a;a=b;b=t}if(v[b]>v[c]){t=b;b=c;c=t}if(v[a]>v[b]){t=a;a=b;b=t}
  const i0=max(0,Math.ceil((v[a]-first)/step)),i1=min(bins.length,Math.ceil((v[c]-first)/step));
  for(let i=i0;i<i1;i++){
   const h=rows[i].coord;
   const l=h<v[b]?a:b,r=l===a?b:c;
   if(v[c]<=v[a]||v[r]<=v[l])continue;
   const A=u[a]+(h-v[a])/(v[c]-v[a])*(u[c]-u[a]),B=u[l]+(h-v[l])/(v[r]-v[l])*(u[r]-u[l]);
   bins[i].push(A<B?[A,B,a,c,l,r]:[B,A,l,r,a,c]);
  }
 }
 return rows.map(({coord,hits},i)=>{
  let L=null,R=null,edges=[];
  for(let seg of bins[i].sort((a,b)=>a[0]-b[0])){
   if(!L||seg[0]>R[1]+.08){if(L)edges.push([L[0],L[2],L[3]],[R[1],R[4],R[5]]);L=R=seg}
   else if(seg[1]>R[1])R=seg;
  }
  if(L)edges.push([L[0],L[2],L[3]],[R[1],R[4],R[5]]);
  return {coord,hits,edges}
 })
}
function pairs(proj,tri,scan,sigma,focus){
 let result=[];
 for(let axis=0;axis<2;axis++){
  const u=proj[axis],v=proj[1-axis];
  const lines=contours(proj,tri,scan[axis],axis);
  for(const {coord,hits,edges} of lines){
   if(!edges.length||!hits.length)continue;
   function link(j,k){
    const [p,a,b]=edges[j],q=hits[k],t=(coord-v[a])/(v[b]-v[a]),m=(u[b]-u[a])/(v[b]-v[a]);
    const nx=axis?-m:1,ny=axis?1:-m;
    const r=q-p;
    if(abs(r)>sigma*5+25)return;
    const row=axis?q:coord;
    const region=row>40?'legs':row< -180?'back':'seat';
    let w=1/(1+(r/sigma)**2)/(1+m*m);
    if(region===focus)w*=1.65;
    result.push({a,b,t,nx,ny,r,w});
   }
   // Parallel supports can merge in projection. Where all four runs are
   // present, match ordered left/right edges to avoid swapping adjacent legs.
   if(!axis&&coord>78&&edges.length===8&&hits.length===8){
    for(let j=0;j<8;j++){link(j,j);link(j,j)}
    continue;
   }
   for(let j=0;j<edges.length;j++){
    let k=j%2;
    for(let l=k+2;l<hits.length;l+=2)if(abs(edges[j][0]-hits[l])<abs(edges[j][0]-hits[k]))k=l;
    link(j,k)
   }
   for(let k=0;k<hits.length;k++){
    let j=k%2;
    for(let l=j+2;l<edges.length;l+=2)if(abs(edges[l][0]-hits[k])<abs(edges[j][0]-hits[k]))j=l;
    link(j,k)
   }
  }
 }
 return result
}
function linear(A,b){
 const n=b.length;
 for(let i=0;i<n;i++){
  const p=A[i][i];
  if(!(p>1e-10))return new Float64Array(n);
  for(let j=i+1;j<n;j++){
   const q=A[j][i]/p;
   if(!q)continue;
   for(let k=i+1;k<n;k++)A[j][k]-=q*A[i][k];
   b[j]-=q*b[i];
  }
 }
 for(let i=n-1;i>=0;i--){for(let j=i+1;j<n;j++)b[i]-=A[i][j]*b[j];b[i]/=A[i][i]}
 return b
}
const origin={front:0,back:PI,angle:.65,reverse:-.65,side:-PI/2,right:PI/2};
function limits(input,z){
 if(input.strictSide)return [[origin[input.view],origin[input.view],0],[-.06,.46,.024],[0,.50,.052],[.67,1.31,.023],[-.19,.19,.019],[-.19,.19,.019]];
 const a=origin[input.view]??z[0],s=abs(a)===.65?.50:.18;
 return [[a-s,a+s,.025],[-.08,.47,.025],[0,input.wide?.27:.54,.06],[input.wide?.45:.69,1.27,.022],[-.18,.18,.015],[-.18,.18,.016]]
}
function flatten(parts){const vs=[],fs=[];
 for(const g of parts){const n=vs.length;vs.push(...g.verts);for(let f of g.faces)fs.push(f.map(i=>i+n))}
 return {vs,fs}
}
function fitStep(form,p,cams,inputs,scans,sigma,focus,weights){
 const parts=form.generate(p),base=flatten(parts),names=Object.keys(form.ranges);
 const steps=[...Object.values(form.ranges),...cams.flatMap((c,i)=>limits(inputs[i],c))];
 const values=[...names.map(k=>p[k]),...cams.flat()];
 const n=values.length,eps=.001;
 const changes=names.map((k,j)=>form.generate({...p,[k]:p[k]+eps*steps[j][2]}).flatMap(g=>g.verts));
 const A=Array.from({length:n},()=>new Float64Array(n)),b=new Float64Array(n);
 for(let i=0;i<cams.length;i++){
  const orig=projection(base.vs,cams[i]),eq=pairs(orig,base.fs,scans[i],sigma,focus);
  const vars=[...names.map((_,k)=>k),...cams[i].map((_,j)=>names.length+6*i+j)];
  const deriv=vars.map(j=>{
   const z=cams[i].slice();
   if(j>=names.length)z[(j-names.length)%6]+=eps*steps[j][2];
   const [x,y]=projection(changes[j]||base.vs,z);
   for(let k=0;k<x.length;k++){x[k]=(x[k]-orig[0][k])/eps;y[k]=(y[k]-orig[1][k])/eps}
   return [x,y];
  });
  const d=new Float64Array(n),ids=new Int32Array(n);
  for(const e of eq){
   const {a:i0,b:i1,t,nx,ny,r}=e;let k=0;
   for(let u=0;u<vars.length;u++){
    const [x,y]=deriv[u],j=vars[u];
    const v=(1-t)*(x[i0]*nx+y[i0]*ny)+t*(x[i1]*nx+y[i1]*ny);
    if(abs(v)<1e-6)continue;
    ids[k++]=j;d[j]=v;
   }
   for(let u=0;u<k;u++){
    const j=ids[u],v=d[j]*e.w*weights[i];
    b[j]+=v*r;
    for(let h=0;h<=u;h++)A[j][ids[h]]+=v*d[ids[h]];
   }
  }
 }
 for(let j=0;j<n;j++){
  for(let k=0;k<j;k++)A[k][j]=A[j][k];
  const reg=j<names.length?(form.block[names[j]]===focus?.65:1):focus==='camera'?.32:.65;
  A[j][j]+=reg*(sigma*1.5+1)+.0002*A[j][j];
 }
 const step=linear(A,b);
 return fraction=>{
  const v=values.map((a,j)=>clamp(a+clamp(step[j],-2.4,2.4)*steps[j][2]*fraction,steps[j][0],steps[j][1]));
  return {p:Object.fromEntries(names.map((k,j)=>[k,v[j]])),cams:cams.map((_,i)=>v.slice(names.length+i*6,names.length+i*6+6))}
 }
}
function quality(q){return q.reduce((a,b)=>a+b,0)+1.85*min(...q)}
// Spend the restart on a second physically plausible assembly when the
// same family has stalled. Preserve the AI's other component decisions.
function alternative(plan,dims){
 if(plan.lounge)return {...plan,body:plan.body==='tub'?'split':'tub'};
 if(plan.support==='radial'&&plan.body==='tub'&&dims.seat<.5*dims.height)return {...plan,diagonal:true};
 return plan;
}
async function run(inputs,plan,dims,colors,pulse=async()=>{},previous){
 const form=F.shape(dims,plan),focus=plan.focus;
 if(modular(plan))inputs=inputs.map(v=>({...v,wide:true}));
 let p={...form.initial};
 const init=form.generate(p);
 let views=inputs.map(v=>M.makeView(v,400));
 let cams=views.map((v,i)=>M.start(v,init,inputs[i],''));
 if(previous&&min(...previous.reports.map(r=>r.iou))<.92&&!(modular(plan)&&label(previous.plan)===label(plan))){
  // A different basin: use a common initial focal length across the catalogue set.
  cams=cams.map((c,i)=>M.alignment(init,[abs(origin[inputs[i].view])===.65?c[0]:(origin[inputs[i].view]??c[0]),.16,modular(plan)?.12:.3],inputs[i]));
  previous=null;
 } 
 if(previous){
  cams=previous.cams.map(c=>c.slice());
  if(plan.focus!=='rebuild')for(const [k,[l,h]] of Object.entries(form.ranges))if(Number.isFinite(previous.p[k]))p[k]=clamp(previous.p[k],l,h);
 }
 function score(p,cams,parts=form.generate(p)){return views.map((v,i)=>v.score(parts,cams[i]))}
 const scans=inputs.map(src=>[0,1].map(ax=>scanlines(src,ax,208)));
 let q=score(p,cams);
 const initial=q.slice();
 let top={p,cams,q};
 for(let i=0;i<28;i++){
  if(i===14){views=inputs.map(v=>M.makeView(v,740));q=score(p,cams);top={p,cams,q}}
  const sigma=previous?max(2,17*.86**i):max(3,50*.843**i),g=fitStep(form,p,cams,inputs,scans,sigma,focus,q.map(v=>1+max(0,.95-v)*(previous?22:6)));
  let next=null;
  for(let scale of [1,.48,.17]){
   const a=g(scale);a.q=score(a.p,a.cams);
   if(!next||quality(a.q)>quality(next.q))next=a;
   if(quality(a.q)>quality(q)+.01)break;
  }
  if(quality(next.q)>quality(q)||i<12||i%4===0){p=next.p;cams=next.cams;q=next.q}
  if(quality(q)>quality(top.q))top={p,cams,q};
  if(i%6===5){p=top.p;cams=top.cams;q=top.q}
  await pulse('校正截面 '+(i+1)+'/28',q);
 }
 p=top.p;cams=top.cams;q=top.q;
 for(let m of [1,.6,.3]){
  for(let [j,v] of views.entries())cams[j]=M.refineCamera(v,form.generate(p),inputs[j],cams[j],47);
  q=score(p,cams);
  for(let [k,[l,h,d]] of Object.entries(form.ranges)){
   const old=p[k];
   for(let s of [-1,1]){
    const a={...p,[k]:clamp(old+s*m*d,l,h)},r=score(a,cams);
    if(quality(r)>quality(q)){p=a;q=r}
   }
   await pulse('細修控制點',q)
  }
 }
 const parts=form.generate(p,true);
 const recipe=M.recipe(parts,dims,modular(plan)?(plan.body.startsWith('sofa')?'多視角沙發':'多視角矮凳'):'多視角座椅',colors),reports=[];
 const mesh=recipe.parts.map(g=>({faces:g.faces,verts:g.vertices.map(v=>v.map((x,k)=>(x+g.position[k])*1000/dims.height))}));
 for(let [i,src] of inputs.entries()){
  cams[i]=M.refineCamera(views[i],mesh,src,cams[i],80);
  reports.push({...M.makeView(src,src.h).stats(mesh,cams[i]),view:src.view});
  await pulse('驗證精細模型 '+(i+1),q)
 }
 return {recipe,reports,initial,cams,p,plan};
}
// Second-stage smooth cage shared by all parts. Displacements are compact,
// bilateral and bounded. In particular, points on the floor cannot lift off.
function cageForm(model,seed,dims,focus){
 const initial={},ranges={},block={},fields=[];
 const hx=500*dims.width/dims.height,hy=500*dims.depth/dims.height;
 const precise=model.generate(seed,true); const base=[precise,precise];
 for(const z of [100,360,510,610,740,900])for(const y of [-.72,0,.72])for(const axis of [0,1,2]){
  const region=z<400?'legs':z<640?'seat':'back';
  const limit=z<400?14:23;
  const k='c'+fields.length;
  fields.push({k,z,y,axis});ranges[k]=[-limit,limit,region===focus?4:2.8];initial[k]=0;block[k]=region;
 }
 function weight(t){return abs(t)>=1?0:(1+cos(t*PI))*.5}
 const pre=base.map(parts=>parts.map(part=>part.verts.map(([x,y,z])=>{
   const weights=[];
   for(const field of fields){
    if(abs(z-field.z)>=218)continue;
    const v=weight((z-field.z)/218)*weight((y/hy-field.y)/.84);
    const w=v*(field.axis===0?x/hx:field.axis===2?min(1,z/145,(1000-z)/110):1);
    if(abs(w)>.000001)weights.push([field.k,field.axis,w]);
   }
   return weights
 })));
 function generate(p,hi=false){
  const i=Number(hi),lo=[Infinity,Infinity,Infinity],up=lo.map(x=>-x);
  const parts=base[i].map((part,j)=>({...part,verts:part.verts.map((v,t)=>{
   let a=v.slice();
   for(const [k,h,w] of pre[i][j][t])a[h]+=w*p[k];
   for(let m=0;m<3;m++){lo[m]=min(lo[m],a[m]);up[m]=max(up[m],a[m])}
   return a;
  })}));
  const sizes=[hx*2,hy*2,1000];
  for(const g of parts)for(const v of g.verts)for(let j=0;j<3;j++)v[j]=((v[j]-lo[j])/(up[j]-lo[j])-(j===2?0:.5))*sizes[j];
  return parts
 }
 return {initial,ranges,block,generate}
}
async function improve(inputs,prev,dims,colors,focus,pulse){
 if(modular(prev.plan))inputs=inputs.map(v=>({...v,wide:true}));
 const base=F.shape(dims,prev.plan),form=cageForm(base,prev.p,dims,focus);
 const views=inputs.map(v=>M.makeView(v,690)),scans=inputs.map(src=>[0,1].map(ax=>scanlines(src,ax,395)));
 function scores(p,cams){const g=form.generate(p);return views.map((v,i)=>v.score(g,cams[i]))}
 const rank=q=>quality(q)+min(...q)*2;
 let start={p:form.initial,cams:prev.cams.map(c=>c.slice())};start.q=scores(start.p,start.cams);
 let best=start;
 for(let i=0;i<6;i++){
  const w=best.q.map(x=>1+max(0,.965-x)*19),step=fitStep(form,best.p,best.cams,inputs,scans,i<2?11:3,focus,w);
  for(const scale of [1,.5,.2]){
   const a=step(scale);a.q=scores(a.p,a.cams);
   if(rank(a.q)>rank(best.q))best=a;
  }
  await pulse('修正局部曲面 '+(i+1)+'/6',best.q);
  if(i>3&&min(...best.q)>.951)break;
 }
 let parts=form.generate(best.p,true);
 if(prev.plan.bars&&min(...best.q)<.925)parts=await polish(parts,views,best.cams,inputs,dims,pulse);
 const recipe=M.recipe(parts,dims,prev.recipe.name,colors);
 const mesh=recipe.parts.map(g=>({faces:g.faces,verts:g.vertices.map(v=>v.map((x,k)=>(x+g.position[k])*1000/dims.height))}));
 const reports=[];
 for(let [i,s] of inputs.entries()){
  best.cams[i]=M.refineCamera(views[i],mesh,s,best.cams[i],60);
  reports.push({...M.makeView(s,s.h).stats(mesh,best.cams[i]),view:s.view});
  await pulse('複核回修結果',best.q)
 }
 return min(...reports.map(r=>r.iou))>min(...prev.reports.map(r=>r.iou))?{...prev,recipe,reports,cams:best.cams,cage:true}:prev;
}
// Estimate equally spaced, thin rails on both sides of the back pad.
function railCount(front){
 if(!front)return 0;
 const {W,h,cx,span,ref,top}=front;
 const counts=[];
 for(const sign of [-1,1]){
  const votes=[];
  for(let i=25;i<=46;i++){
   const x=Math.round(cx+sign*span*h*i/100);
   let start=-1,bands=[];
   for(let y=0;y<=h*.39;y++){
    if(ref[(top+y)*W+x]){if(start<0)start=y}
    else if(start>=0){
     if((y-start)/h>.003&&(y-start)/h<.021)bands.push((start+y)/2/h);
     start=-1;
    }
   }
   const v=bands.filter(b=>b>.043);
   if(v.length<3)continue;
   const gap=(v.at(-1)-v[0])/(v.length-1);
   if(gap<.032||gap>.115||v.some((t,j)=>abs(t-v[0]-j*gap)>.135*gap))continue;
   votes.push(min(8,v.length+(v.at(-1)+gap<.374?1:0)));
  }
  if(votes.length<2)return 0;
  counts.push(votes.sort((a,b)=>a-b)[votes.length>>1]);
 }
 return counts[0]===counts[1]?counts[0]:0;
}
// Fit connected supports as a unit. Separate upholstery lofts have their
// own thickness, slope and depth degrees of freedom, in object space.
async function polish(parts,views,cams,inputs,dims,pulse){
 const rank=a=>quality(a)+min(...a)*3;
 const score=p=>views.map((v,j)=>v.score(p,cams[j]));
 const hx=500*dims.width/dims.height,hy=500*dims.depth/dims.height;
 const groups=[8,parts.length-1, ...Array.from({length:3},(_,i)=>-i-1)];
 let now=score(parts);
 for(let step of [10,6,3,1.5]){
  for(let key of groups){
   const ids=key>=0?[key]:parts.map((_,j)=>j).filter(j=>key===-1?j>=14&&j<parts.length-1:key===-2?j>=4&&j<8:j===9||j===11);
   const vertices=ids.flatMap(j=>parts[j].verts);
   const bounds=[0,1,2].map(k=>[min(...vertices.map(v=>v[k])),max(...vertices.map(v=>v[k]))]);
   const norm=(c,i)=>(2*c-bounds[i][0]-bounds[i][1])/(bounds[i][1]-bounds[i][0]);
   const ops=key>=0?[[2,()=>1],[1,()=>1],[1,(x,y,z)=>z],[2,(x,y)=>y],[2,(x,y,z)=>z],[1,(x,y)=>y],[0,x=>x],[2,x=>x*x],[1,x=>x*x],[1,(x,y,z)=>z*z],[2,(x,y)=>y*y],[1,(x,y)=>x*x*y]]:key===-1?[[2,()=>1],[2,(x,y,z)=>z],[1,x=>1-x*x]]:[[2,()=>1],[2,(x,y)=>y],[1,()=>1]];
   for(let [axis,fn] of ops){
    const start=parts;
    for(const sign of [-1,1]){
     const next=start.slice();
     for(const j of ids){
      const g=start[j];
      next[j]={...g,verts:g.verts.map(v=>{
       const a=v.slice(),delta=fn(...v.map(norm))*sign*step*(key<0?.46:1);
       const lim=[hx,hy,1000][axis];
       a[axis]+=delta;
       return a;
      })};
     }
     const lim=[hx,hy,1000][axis];
     const b=ids.flatMap(j=>next[j].verts.map(v=>v[axis]));
     const lo=min(...b),hi=max(...b);
     if(lo<(axis===2?0:-lim)-1e-5||hi>lim+1e-5)continue;
     if((bounds[axis][1]>=lim-.001&&hi<lim-.001)||(axis<2&&bounds[axis][0]<=-lim+.001&&lo>-lim+.001))continue;
     const q=score(next);
     if(rank(q)>rank(now)){parts=next;now=q}
    }
   }
   await pulse('微調椅墊與框架',now);
  }
  for(let [i,v] of views.entries())cams[i]=M.refineCamera(v,parts,inputs[i],cams[i],55);
  now=score(parts);
 }
 return parts
}

// Estimate the transition between isolated feet and the underside. Require
// several contiguous rows, so a thin crossbar cannot become the seat base.
function evidenceProfile(inputs){
 const v=inputs.find(s=>s.view==='front')||inputs.find(s=>s.view==='back');
 if(!v)return null;
 const fill=[];
 for(let i=0;i<100;i++){
  const y=v.top+Math.floor(v.h*(i+.5)/100);
  let count=0;
  for(let j=y*v.W;j<(y+1)*v.W;j++)count+=v.ref[j];
  fill.push(count/(v.h*v.span));
 }
 let floor=0;
 for(let i=99;i>28;i--)if(fill[i]>.48&&fill[i-1]>.48&&fill[i-2]>.48){floor=(99-i)/100;break}
 return {floor,full:fill.slice(66,76).every(x=>x>.57),legs:fill.slice(90,96).every(x=>x<.4)};
}
function classify(choice,inputs,dims){
 const q={...choice},profile=evidenceProfile(inputs);
 if(dims.seat>=.89*dims.height&&!['pouf','bench'].includes(q.body))q.body='bench';
 if(!/^(sofa[1-4]|pouf|bench)$/.test(q.body)&&dims.width>1.5*dims.height)
  q.body='sofa'+clamp(Math.round(dims.width/810),1,4);
 if(/^(sofa[1-4]|pouf|bench)$/.test(q.body)){
  delete q.panel;delete q.bars;delete q.lounge;
  const low=['bench','pouf'].includes(q.body);
  if(profile){
   if(profile.legs&&profile.floor>.125&&q.support==='panels')q.support='independent';
   q.floor=clamp(profile.floor+.027,.025,low?.76:.34);
  }
  if(q.support==='radial')q.support='pedestal';
 }
 return q;
}
function modular(plan){return /^(sofa[1-4]|pouf|bench)$/.test(plan.body)}
function label(plan){
 return [plan.panel?'panels':plan.support,plan.body,plan.lounge?'padded':'',plan.diagonal?'diagonal':'',plan.bars?'rails'+plan.bars:'',plan.crest].filter(Boolean).join(' / ');
}
// Rank different structures on ALL views at low resolution. Never report
// these coarse scores. The regular full mesh solver must verify each finalist.
async function shortlist(inputs,choice,dims,avoid,pulse){
 const list=[],profile=evidenceProfile(inputs);
 const push=(change,reset=false)=>{
  const plan={...choice,...change};
  if(reset){delete plan.lounge;delete plan.bars;delete plan.diagonal;delete plan.panel}
  if(!avoid.includes(label(plan))&&!list.some(g=>label(g)===label(plan)))list.push(plan);
 };
 if(modular(choice)){
  const crest=choice.crest==='rounded'?'square':'rounded';
  const support=choice.support==='independent'?'panels':'independent';
  push({crest});push({support});push({support,crest});
 }else{
  const support=choice.support==='radial'?'independent':'radial';
  if(choice.body==='tub'&&dims.seat<.5*dims.height)push({support:'radial',diagonal:true,panel:false,lounge:false});
  if(profile?.full||choice.lounge||choice.panel){
   push({body:'sofa1',floor:clamp((profile?.floor||0)+.03,.03,.34),support:profile?.legs?'independent':'panels'},true);
   push({body:'tub',lounge:true,panel:false,support:'independent'});
   push({body:'split',lounge:true,panel:false,support:'independent'});
  }
  push({support},true);
  if(!choice.bars){
   for(const body of ['shell','split','tub','open'])push({body},true);
   push({body:'tub',support},true);
   push({body:'tub',support:'panels',panel:true,lounge:false});
  }
 }
 const views=inputs.map(src=>M.makeView(src,180)),out=[];
 for(const plan of list){
  let parts;
  try{const form=F.shape(dims,plan);parts=form.generate(form.initial)}catch(e){continue}
  const scores=views.map((v,i)=>v.score(parts,M.start(v,parts,inputs[i],'')));
  out.push({plan,score:quality(scores)});
  await pulse('比較不同結構',scores);
 }
 return out.sort((a,b)=>b.score-a.score).map(x=>x.plan);
}

const api={pairs,linear,run,improve,classify,label,shortlist,evidenceProfile,projection,scanlines,fitStep,flatten,quality,railCount,alternative};
if(node)module.exports=api;else root.FitReview=api
})(globalThis);
