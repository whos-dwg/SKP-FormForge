/* Native-free, bounded furniture surfaces. All coordinates are millimetres.
 * Only validated numeric parameters and colours enter these constructors. */
(function(root){
'use strict';
const {sin,cos,PI,sign,abs,sqrt,hypot}=Math;
const families={
 chair:{title:'曲木扶手椅',size:[600,540,760],colors:['#b08b68','#984e2a'],fields:{
  seat:['座面高度 %',51,65,57],dish:['座墊起伏 mm',0,55,38],splay:['椅腳外撇 %',55,125,100],back:['靠背高度 %',72,130,100]}},
 table:{title:'鋼桿圓几',size:[450,450,510],colors:['#aaa69e','#b9d4d5'],fields:{
  rods:['鋼桿數量',8,80,48],waist:['束腰直徑 %',18,65,31],top:['桌板厚度 %',1,8,3],opacity:['桌板不透明度 %',5,100,26]}},
 lamp:{title:'立燈／檯燈',size:[380,380,650],colors:['#9a7148','#ead6ac'],fields:{
  shade:['燈罩高度 %',12,62,37],rim:['上口直徑 %',28,100,61],foot:['底座直徑 %',32,94,60],flutes:['燈罩褶數',0,48,24]}}
};
const keys=['width','depth','height'];
function defaults(family){
 if(!Object.hasOwn(families,family))throw Error('不支援的家具類型');
 const def=families[family], [frame,accent]=def.colors;
 return {family,frame,accent,detail:'fine',...Object.fromEntries(keys.map((k,i)=>[k,def.size[i]])),
  ...Object.fromEntries(Object.entries(def.fields).map(([k,v])=>[k,v[3]]))};
}
function validate(input){
 if(!input||typeof input!=='object'||Array.isArray(input))throw Error('缺少家具參數');
 const allowed=defaults(input.family),def=families[input.family];
 if(Object.keys(input).some(k=>!Object.hasOwn(allowed,k)))throw Error('不支援的家具參數');
 for(const k of Object.keys(allowed)){
  const v=input[k];
  if(k==='family')continue;
  if(k==='frame'||k==='accent'){
   if(typeof v!=='string'||!/^#[\da-f]{6}$/i.test(v))throw Error('顏色格式錯誤');
  }else if(k==='detail'){
   if(!['draft','fine'].includes(v))throw Error('請選擇草模或精細');
  }else{
   const [label,min,max]=def.fields[k]||['整體尺寸 mm',100,5000];
   if(!Number.isFinite(v)||v<min||v>max||def.fields[k]&&!Number.isInteger(v))throw Error(label+' 請填 '+min+' 至 '+max+(def.fields[k]?' 的整數':''));
  }
 }
 if(input.family==='chair'&&input.dish>input.height*.12)throw Error('座墊起伏不可超過椅高的 12%。');
 return {...input};
}
const power=(v,p)=>sign(v)*abs(v)**p;
const seq=(n,f)=>Array.from({length:n},(_,i)=>f(i/(n-1),i));
const ring=(n,f)=>Array.from({length:n},(_,i)=>f(2*PI*i/n));
const vec=(a,b,t)=>a.map((x,i)=>x+(b[i]-x)*t);
const rgb=s=>s.slice(1).match(/../g).map(h=>parseInt(h,16));
const round=x=>Math.round(x*1e5)/1e5;
function limits(vs){
 const min=[Infinity,Infinity,Infinity],max=min.map(x=>-x);
 for(const v of vs)for(let i=0;i<3;i++){min[i]=Math.min(min[i],v[i]);max[i]=Math.max(max[i],v[i])}
 return {min,max,center:vec(min,max,.5)};
}
// Capped sweeps or annular, open-ended shells. The signed volume normalizes
// orientation after mirroring, independent of the path's direction.
function surface(name,rings,color,loop=false,opacity=1){
 const n=rings[0].length,verts=rings.flat(),faces=[],m=rings.length;
 for(let j=0;j<(loop?m:m-1);j++)for(let i=0;i<n;i++){
  const l=j*n,h=((j+1)%m)*n,k=(i+1)%n;
  faces.push([l+i,l+k,h+i],[h+i,l+k,h+k]);
 }
 if(!loop)for(const j of [0,m-1]){
  const c=verts.length;verts.push([0,1,2].map(k=>rings[j].reduce((sum,v)=>sum+v[k],0)/n));
  for(let i=0;i<n;i++){const a=j*n+i,b=j*n+(i+1)%n;faces.push(j?[c,a,b]:[c,b,a])}
 }
 let volume=0;
 for(const f of faces){
  const [a,b,c]=f.map(i=>verts[i]);
  volume+=a[0]*(b[1]*c[2]-b[2]*c[1])+a[1]*(b[2]*c[0]-b[0]*c[2])+a[2]*(b[0]*c[1]-b[1]*c[0]);
 }
 if(!Number.isFinite(volume)||Math.abs(volume)<1e-6)throw Error(name+' 曲面無效');
 if(volume<0)for(const f of faces)f.reverse();
 return {kind:'mesh',name,vertices:verts,faces,color:rgb(color),rotation:[0,0,0],...(opacity<1?{opacity}:{})};
}
function generate(input){
 const p=validate(input),parts=[],fine=p.detail==='fine',n=fine?32:12;
 const add=(...args)=>parts.push(surface(...args));
 function bar(name,A,B,U,V,ex=.48,col=p.frame){
  const ends=fine?[0,.004,.012,.04,.96,.988,.996,1]:[0,.025,.975,1];
  add(name,ends.map(t=>{
   const at=vec(A,B,t),scale=.82+.18*sqrt(1-Math.max(0,1-Math.min(t,1-t)/.012)**2);
   return ring(n,u=>at.map((x,i)=>x+scale*(U[i]*power(cos(u),ex)+V[i]*power(sin(u),ex))));
  }),col);
 }
 function lathe(name,profile,color=p.frame,closed=false,opacity=1,flutes=0){
  let count=fine?112:48;
  if(flutes)count=Math.max(count,flutes*(fine?6:4));
  add(name,profile.map(([r,z])=>ring(count,u=>{
   const R=r*(1+(flutes ? .016:0)*cos(flutes*u));
   return [R*cos(u),R*sin(u),z];
  })),color,closed,opacity);
 }
 if(p.family==='chair'){
  const height=760+84*(p.back/100-1),seat=p.seat*height/100,fall=p.dish*height/p.height;
  for(const s of [-1,1]){
   const side=s<0?'左':'右';
   for(const front of [true,false]){
    const end=front?-90:86,foot=front?-257:255;
    // Locate the seat frame on the leg axis even when the seat height changes.
    const leg=z=>[s*(245+(front?42:-2)*(1-z/649)*p.splay/100),end+(foot-end)*(1-z/649)*p.splay/100,z];
    const zs=[0,1,3,6,10,...seq(fine?18:5,t=>20+t*603),637,645,649];
    add(side+(front?'前腳':'後腳'),zs.map(z=>{
     const [x,y]=leg(z),k=.38+.62*sqrt(1-(Math.max(0,10-z)/10)**2);
     return ring(n,u=>[x+k*(12+6*z/649)*power(cos(u),.79),y+k*(12.5+10*z/649)*power(sin(u),.79),z]);
    }),p.frame);
   }
   add(side+'扶手下橫檔',seq(fine?39:13,t=>{
    const y=-93+182*t,bottom=616-34*(2*t-1)**6;
    return ring(n,u=>[s*245+16*power(cos(u),.48),y,(647+bottom)/2+(647-bottom)/2*power(sin(u),.48)]);
   }),p.frame);
  }
  const joints=[-1,1].map(dir=>{
   const end=dir<0?-90:86,foot=dir<0?-257:255,k=(foot-end)*p.splay/100;
   const y=(end+k*(1-(seat-63)/649))/(1-k*.075/649),z=seat-63-y*.075;
   const x=245+(dir<0?42:-2)*(1-z/649)*p.splay/100;
   bar('座框'+(dir<0?'前':'後')+'橫檔',[-x+6,y,z],[x-6,y,z],[0,15,0],[0,0,27]);
   for(const s of [-1,1]){
    // Project the upper support onto the underside of the saddle, allowing
    // a short socket inside the pad instead of an unsupported fixed-height post.
    const xx=142*s,yy=Math.max(-155,Math.min(120,y));
    const rho=(abs(xx/230)**(2/.38)+abs((yy+22)/212)**(2/.38))**(.38/2);
    const underside=seat-yy*.075+fall*(xx/230)**2+3.5*((yy+22)/212)**2-25*(1-rho**4)**.44;
    bar((s<0?'左':'右')+(dir<0?'前':'後')+'座墊支座',[xx,y,z+23],[xx,yy,underside+5],[7,0,0],[0,7,0],1,'#72533d');
   }
   return [x-10,y,z];
  });
  for(const s of [-1,1]){
   const [a,b]=joints.map(([x,y,z])=>[x*s,y,z]);
   bar((s<0?'左':'右')+'座框側樑',a,b,[12,0,0],[0,0,21]);
  }
  // Half of the curved, varying section crest. PCHIP interpolation keeps
  // each station inside its neighbours' limits, including the rounded tips.
  const half=[[0,228,718,13,42],[70,224,716,13,41],[132,211,710,13,39],[164,200,704,13,38],[179,192,696,13,34],[197,180,676,14,23],[216,166,662,16,13],[235,135,657,19,10],[243,95,656,19,10],[245,25,655,19,10],[246,-85,650,19,10],[246,-189,645,19,10],[246,-197,644,18,9],[246,-202,644,16,8],[246,-206,644,11,6],[246,-208,644,6,3]];
  const cp=half.slice(1).reverse().map(([x,...r])=>[-x,...r]).concat(half);
  const points=interpolate(cp,fine?6:3);
  add('一體彎木靠背與扶手',points.map(([x,y,z,w,h],i)=>{
   const a=points[Math.max(0,i-1)],b=points[Math.min(i+1,points.length-1)];
   const dx=b[0]-a[0],dy=b[1]-a[1],L=hypot(dx,dy);
   const f=1+(p.back/100-1)*Math.max(0,Math.min(1,(y-160)/45));
   return ring(fine?40:16,u=>{
    const r=w*power(cos(u),.54),v=h*f*power(sin(u),.54);
    return [x+dy*r/L,y-dx*r/L+.10*v*Math.exp(-((x/173)**4)),z+h*(f-1)+v];
   });
  }),p.frame);
  add('弧面座墊',seq(fine?49:21,t=>{
   const theta=(PI-.16)*(t-.5),q=sqrt(cos(theta));
   return ring(fine?128:48,u=>{
    const x=230*q*power(cos(u),.38),y=212*q*power(sin(u),.38)-22;
    return [x,y,seat-y*.075+fall*(x/230)**2+3.5*((y+22)/212)**2+25*power(sin(theta),.88)];
   });
  }),p.accent);
 }else if(p.family==='table'){
  const z=1000-p.top*10;
  lathe('圓形桌板',[[495,z],[500,z+3],[500,997],[495,1000]],p.accent,false,p.opacity/100);
  const radius=Math.min(4,p.waist*5*2.8/p.rods);
  const r=t=>p.waist*5+(t<.44?365-p.waist*5:464-p.waist*5)*((t-.44)/(t<.44?.44:.56))**2;
  for(let j=0;j<p.rods;j++){
   const a=2*PI*j/p.rods;
   add('弧形鋼桿 '+(j+1),seq(fine?29:14,t=>ring(fine?16:8,u=>{
    const R=r(t)+radius*cos(u),v=radius*sin(u);
    return [R*cos(a)-v*sin(a),R*sin(a)+v*cos(a),12+t*(z-12)];
   })),p.frame);
  }
  lathe('底部護圈',[[352,0],[377,0],[377,16],[352,16]],p.frame,true);
  for(const t of [.08,.44,.92]){
   const R=r(t)-radius-3;
   lathe('鋼製固定環 '+Math.round(t*100),ring(fine?12:8,u=>[R+5*cos(u),12+t*(z-12)+5*sin(u)]),p.frame,true);
  }
 }else{
  const R=p.foot*5,z=1000-10*p.shade,r=p.rim*5;
  lathe('底座',[[R-9,0],[R,4],[R,21],[R-4,25],[R-13,29],[62,30],[42,38],[37,48],[32,51]]);
  lathe('燈柱',[[22,48],[22,z+35]]);
  lathe('燈座',[[39,z+16],[41,z+20],[41,z+48],[35,z+53]]);
  lathe('擴散罩',[[29,z+52],[40,z+60],[46,z+74],[41,z+87],[22,z+98],[9,z+100]],'#fff1d8');
  lathe('開口燈罩',[[500,z],[r,1000],[r-8,1000],[492,z]],p.accent,true,1,p.flutes);
  for(let j=0;j<3;j++){
   const a=2*PI*j/3,c=cos(a),s=sin(a),t=25/(1000-z),L=(500+(r-500)*t)*(1+(p.flutes ? .016:0)*cos(a*p.flutes))-3;
   bar('燈罩支架 '+(j+1),[33*c,33*s,z+25],[L*c,L*s,z+25],[-4*s,4*c,0],[0,0,3],1);
  }
 }
 const {min,max}=limits(parts.flatMap(part=>part.vertices));
 for(const [i,part] of parts.entries()){
  part.id=p.family+'_'+(i+1);
  const world=part.vertices.map(v=>v.map((x,k)=>((x-min[k])/(max[k]-min[k])-(k===2?0:.5))*p[keys[k]]));
  const {center}=limits(world);
  part.position=center.map(round);
  part.vertices=world.map(v=>v.map((x,k)=>round(x-center[k])));
 }
 return {version:1,unit:'mm',name:families[p.family].title,parts};
}
function interpolate(cp,steps){
 const h=cp.slice(1).map(([x,y],i)=>hypot(x-cp[i][0],y-cp[i][1]));
 const slope=cp.map((v,i)=>v.map((x,k)=>{
  if(i===0)return (cp[1][k]-x)/h[0];
  if(i===cp.length-1)return (x-cp[i-1][k])/h[i-1];
  const a=(x-cp[i-1][k])/h[i-1],b=(cp[i+1][k]-x)/h[i];
  return a*b<=0?0:2*a*b/(a+b);
 }));
 const out=[];
 for(let j=0;j<h.length;j++)for(let l=0;l<steps;l++){
  const t=l/steps;
  out.push(cp[j].map((a,k)=>a+(cp[j+1][k]-a)*t*t*(3-2*t)+h[j]*t*(1-t)*((1-t)*slope[j][k]-t*slope[j+1][k])));
 }
 return [...out,cp.at(-1)];
}
const api={families,defaults,generate,validate};
if(typeof module==='object'&&module.exports)module.exports=api;else root.AutosadParams=api;
})(globalThis);
