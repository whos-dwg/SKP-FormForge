/* Bounded local solids, independent of file names, catalogues and external services.
 * +Y points to the back. All generator coordinates use height 1000 before scaling. */
(function(root){
'use strict';
const {cos,sin,sqrt,PI,min,max,hypot,abs}=Math;
const sp=(x,k)=>Math.sign(x)*abs(x)**k;
const list=(n,fn)=>Array.from({length:n},(_,i)=>fn(i/(n-1),i));
const arc=(n,fn)=>list(n,(t,i)=>fn(2*PI*i/n));
const names={wrap:'弧背四腳椅',swivel:'單柱旋轉椅',wood:'曲木扶手椅'};
// The bentwood branch reproduces the shell, saddle, tapered legs and rails
// from a reference profile scaled to the requested envelope. No photo-specific
// vertices or camera extrinsics are stored in the extension.
function bentwood(W,D,seat){
const defs={};const groups={};let d;
const sp=(v,p)=>Math.sign(v)*abs(v)**p;
function group(id,gloss,fn){d={id,gloss,fn,params:[]};groups[id]=d}
function set(name,value,l,h,step=1){defs[name]=[value,l,h,step];d.params.push(name)}
const table={};
function ring(n,p){
 const key=n+':'+p;
 return table[key]??=Array.from({length:n},(_,i)=>[sp(cos(i*2*PI/n),p),sp(sin(i*2*PI/n),p)]);
}
let n=12,fine=false,out;
function add(name,rings,col='#AD8B6A'){
 let verts=rings.flat(),faces=[],w=rings[0].length;
 for(let j=0;j<rings.length-1;j++)for(let i=0;i<w;i++){
  let u=j*w+i,v=j*w+(i+1)%w;faces.push([u,v,u+w],[v,v+w,u+w]);
 }
 for(let j of [0,rings.length-1]){
  let c=verts.length;verts.push([0,1,2].map(k=>rings[j].reduce((a,p)=>a+p[k],0)/w));
  for(let i=0;i<w;i++){let u=j*w+i,v=j*w+(i+1)%w;faces.push(j?[c,u,v]:[c,v,u])}
 }
 out.push({name,material:col==='#914A25'?1:0,verts,faces})
}
const lin=(n,a,b)=>Array.from({length:n},(_,i)=>a+(b-a)*i/(n-1));
const side=s=>s<0?'左':'右';
function axis(p,f,z){
 const [x,y,u,v]=f?[300-p.fw,-270+p.fd,p.fx,-p.fy]:[p.rx0,270-p.rd,p.rx,p.ry];
 let b=z/p.join;
 return [x+(u-x)*b+(f?p.fb:p.rb)*4*b*(1-b),y+(v-y)*b];
}
group('legs',1,p=>{
 for(const s of [-1,1])for(const f of [true,false]){
  const height=p.join+(f?0:p.riseArm);
  add(side(s)+(f?'前':'後')+'漸細椅腳',[0,1.8,5,9,...lin(fine?23:5,18,height)].map(z=>{
   let t=z/height,[x,y]=axis(p,f,z),k=.32+.68*sqrt(1-(max(0,1-z/9))**2);
   const w=f?p.fw:p.rw,h=f?p.fd:p.rd;
   let a=w+((f?p.fup:p.rup)-w)*t+p.bulge*4*t*(1-t),b=h+((f?p.fdeep:p.rdeep)-h)*t;
   return ring(n,.8).map(([c,d])=>[x*s+c*a*k,y+d*b*k,z])
  }))
 }
});
set('fw',11,8,15);set('rw',11,8,15);set('fd',12,9,19);set('rd',12,9,19);
set('fx',256,236,272);set('fy',99,69,133);set('rx0',269,235,286);set('rx',245,222,263);set('ry',90,60,131);set('fb',0,-5,5);set('rb',0,-5,5);
set('fup',13,10,22);set('rup',14,10,22);set('fdeep',24,16,36);set('rdeep',23,16,36);set('bulge',.5,-1,3,.5);set('join',650,631,673);set('riseArm',6,0,13)
function barRise(x,f){return (f?19:13)*Math.min(1,(x/222)**2)}
group('rails',1,p=>{
 for(const s of [-1,1]){
  const L=-p.fy,R=p.ry;
  add(side(s)+'扶手下橫檔',lin(fine?42:14,0,1).map(t=>{
   const y=L+(R-L)*t,top=p.join+t*p.riseArm,base=top-p.apron-p.fillet*abs(2*t-1)**6;
   return ring(n,.48).map(([c,d])=>[s*((1-t)*p.fx+t*p.rx)+p.aw*c,y,(top+base)/2+(top-base)/2*d])
  }))
 }
 const ends=[true,false].map(f=>{
  const z=seat-470+(f?p.crossZ:p.crossZ-p.drop);
  let [x,y]=axis(p,f,z);
  y+=f?p.barOff:-p.rearOff;
  const h=f?p.barH:p.rearH;
  add('座框'+(f?'前':'後')+'橫檔',lin(fine?35:13,-x+5,x-5).map(x=>ring(n,.29).map(([c,d])=>[x,y+14*c,z+d*h+(d+1)*.5*barRise(x,f)])));
  return [x-19,y,z,h]
 });
 for(const s of [-1,1]){
  add(side(s)+'座框側樑',ends.map(([x,y,z])=>ring(n,.29).map(([c,d])=>[x*s+11*c,y,z+p.railLift+d*p.railH])));
 }
});
set('crossZ',407,385,442);set('drop',22,5,43);set('barH',16,16,32);set('rearH',20,12,28);
set('railLift',20,-9,9);set('railH',19,12,26);set('barOff',7,-8,16);set('rearOff',5,-8,16);
set('apron',32,15,45);set('aw',12,9,17);set('fillet',24,10,49,2);
function interpolate(cp,steps){
 const h=cp.slice(1).map(([x,y],i)=>hypot(x-cp[i][0],y-cp[i][1]));
 const slope=cp.map((v,i)=>v.map((x,k)=>{
  if(i===0)return (cp[1][k]-x)/h[0];
  if(i===cp.length-1)return (x-cp[i-1][k])/h[i-1];
  const a=(x-cp[i-1][k])/h[i-1],b=(cp[i+1][k]-x)/h[i];
  return a*b<=0?0:2*a*b/(a+b);
 }));
 const result=[];
 for(let j=0;j<h.length;j++)for(let l=0;l<steps;l++){
  const t=l/steps;
  result.push(cp[j].map((a,k)=>a+(cp[j+1][k]-a)*t*t*(3-2*t)+h[j]*t*(1-t)*((1-t)*slope[j][k]-t*slope[j+1][k])));
 }
 return [...result,cp.at(-1)];
}
group('arm',1,p=>{
 const z=p.join+5,arm=(y)=>z+(y+p.fy)/(p.fy+p.ry)*p.riseArm;
 const r=p.halfH,w=p.halfW;
 const half=[[0,p.backY,760-p.h0,p.backT,p.h0],[88,p.backY-4,760-p.h0-3,p.backT,p.h0-1],
 [p.edge-36,p.backY-15,760-p.h0-p.sag,p.backT,p.h0-3],[p.edge-14,p.backY-23,760-p.h0-p.sag-7,p.backT,p.h0-7],
 [p.edge,p.backY-30,660+p.hh,14,p.hh],[p.edge+15,p.backY-42,658+p.hmid,15,p.hmid],
 [p.edge+32,p.backY-59,arm(160)+2,w,r+2],[p.rx-8,139,arm(139),w,r],[p.rx,90,arm(90),w,r],
 [(p.fx+p.rx)*.5,5,arm(5),w,r],[p.fx,-p.fy,arm(-p.fy),w,r],[p.tipX,-p.tip+12,arm(-p.tip),w,r],
 [p.tipX,-p.tip+6,arm(-p.tip),w*.94,r*.94],[p.tipX,-p.tip+2,arm(-p.tip),w*.70,r*.73],[p.tipX,-p.tip,arm(-p.tip),w*.35,r*.35]];
 const cp=half.slice(1).reverse().map(([x,...s])=>[-x,...s]).concat(half);
 let path=interpolate(cp,fine?8:3);
 for(let it=0;it<(fine?14:2);it++){
  path=path.map((v,i)=>i<6||i>=path.length-6?v:v.map((x,j)=>j<2?x:.5*x+.25*(path[i-1][j]+path[i+1][j])));
 }
 const mid=path.length>>1;
 const delta=760-path[mid][2]-path[mid][4];for(let row of path)row[2]+=delta;

 add('弧形靠背與短扶手',path.map(([x,y,z,w,h],i)=>{
  let a=path[max(0,i-1)],b=path[min(i+1,path.length-1)],dx=b[0]-a[0],dy=b[1]-a[1],L=hypot(dx,dy);
  return ring(fine?40:16,.58).map(([c,d])=>[x+dy*c*w/L,y-dx*c*w/L+p.slant*d*h*min(1,max(0,(y-148)/51)),z+d*h]);
 }))
});
set('h0',43,30,56);set('backT',13,9,21);set('backY',229,213,247);set('sag',6,2,17);
set('edge',183,157,199);set('hh',29,19,37);set('hmid',17,11,24);set('tip',183,143,223,1.8);set('tipX',255,242,272);set('halfW',18,12,23);set('halfH',9,6,14);set('slant',.14,.01,.4,.03)
function middle(p,x,y){
 const q=(Math.abs(p.padY)/p.padD)**(2/p.corner);
 return seat-p.padH*(1-q**(p.corner/p.round))**.485-p.tilt*y+p.dish*(x/p.padW)**2+p.bow*((y-p.padY)**2-p.padY**2)/p.padD**2
}
group('pad',1,p=>{
 add('焦糖色弧面座墊',[...lin(fine?11:4,.055,.54).map(q=>-Math.acos(q**(1/p.round))),...lin(fine?53:17,-Math.acos(.6**(1/p.round)),Math.acos(.6**(1/p.round))),...lin(fine?11:4,.54,.055).map(q=>Math.acos(q**(1/p.round)))].map(t=>{
  const rho=cos(t)**p.round;
  return ring(fine?128:48,p.corner).map(([c,d])=>{
   const x=p.padW*c*rho,y=p.padY+p.padD*d*rho;
   return [x,y,middle(p,x,y)+p.padH*sp(sin(t),.97)]
  })
 }),'#914A25');
 const pad=out[out.length-1].verts;
 pad[pad.length-2]=[0,p.padY,middle(p,0,p.padY)-p.padH];
 pad[pad.length-1]=[0,p.padY,middle(p,0,p.padY)+p.padH];
 for(const s of [-1,1])for(const f of [true,false]){
  const z=seat-470+(f?p.crossZ:p.crossZ-p.drop),h=f?p.barH:p.rearH;
  const y=axis(p,f,z)[1]+(f?p.barOff:-p.rearOff);
  const x=s*119,v=min(p.padY+p.padD*.68,max(p.padY-p.padD*.68,y));
  const q=(abs(x/p.padW)**(2/p.corner)+abs((v-p.padY)/p.padD)**(2/p.corner))**(p.corner/2);
  const hi=middle(p,x,v)-p.padH*max(0,1-q**(2/p.round))**.485+3;
  add(side(s)+(f?'前':'後')+'座墊支座',[[x,y,z+h-3+barRise(x,f)],[x,v,hi]].map(([x,y,z])=>ring(fine?24:8,1).map(([c,d])=>[x+6*c,y+6*d,z])),'#76533C')
 }
});
set('padW',235,206,245);set('padD',225,192,245);set('padY',-30,-49,-2);set('padH',24,16,34);
set('dish',29,8,50,1.4);set('tilt',.075,.02,.115,.006);set('corner',.42,.22,.72,.035);set('round',.39,.2,.8,.03);set('bow',0,-8,7)
function normalize(parts){
 let xmin=Infinity,xmax=-Infinity,ymin=Infinity,ymax=-Infinity;
 for(const part of parts)for(const q of part.verts){xmin=min(xmin,q[0]);xmax=max(xmax,q[0]);ymin=min(ymin,q[1]);ymax=max(ymax,q[1])}
 for(const part of parts)for(const q of part.verts){
 q[0]=(q[0]-xmin)*2*W/(xmax-xmin)-W;q[1]=(q[1]-ymin)*2*D/(ymax-ymin)-D;q[2]*=1000/760;}
}
function mesh(p,f=false){
 fine=f;n=fine?32:12;out=[];for(let g of Object.values(groups))g.fn(p);normalize(out);
 return out;
}
for(let [k,lo,hi] of [
 ['crossZ',403,410],['barH',14,19],['rearH',16,20],['drop',20,30],['railLift',8,29],['railH',16,26],['padH',21,25.5],['bow',-3,5],['dish',23,44],
 ['halfH',7,10.5],['backT',12,16],['h0',39,46],['edge',172,193],['slant',.08,.24],['hh',23,33],['hmid',13,21],['halfW',15,21],['padD',210,235],['corner',.3,.5],
 ['backY',219,237],['tilt',.045,.091],['round',.48,.7],['aw',11,15],['apron',24,36]
]){defs[k][1]=lo;defs[k][2]=hi;}

 const initial={},ranges={};
 for(const [k,[v,lo,hi,step]] of Object.entries(defs)){
  initial[k]=max(lo,min(hi,v));ranges[k]=[lo,hi,step*1.2];
 }
 return {ranges,initial,generate:mesh};
}
function shape(family,dims){
 const W=dims.width*500/dims.height,D=dims.depth*500/dims.height,seat=dims.seat*1000/dims.height;
 if(!names[family]||!Object.hasOwn(names,family)||W<170||D<170||W>660||D>660||seat<390||seat>710)throw Error('請檢查餐椅寬深、總高及座高比例。');
 if(family==="wood")return bentwood(W,D,seat*.76);
 const ranges={},p={};
 function set(key,v,a,b,step=1){ranges[key]=[a,b,step];p[key]=v}
 let parts,fine,N;
 function part(name,rings,material=0){
  const n=rings[0].length,m=rings.length,verts=rings.flat(),faces=[];
  for(let j=0;j<m-1;j++)for(let i=0;i<n;i++){
   let a=j*n+i,b=j*n+(i+1)%n;faces.push([a,b,a+n],[a+n,b,b+n]);
  }
  for(const j of [0,m-1]){
   const c=verts.length;
   verts.push([0,1,2].map(k=>rings[j].reduce((s,a)=>s+a[k],0)/n));
   for(let i=0;i<n;i++){let a=j*n+i,b=j*n+(i+1)%n;faces.push(j?[c,a,b]:[c,b,a])}
  }
  parts.push({name,material,verts,faces});
 }
 function post(name,rings,mat=0){
  part(name,rings.map(([x,y,z,r,t=r])=>arc(N,u=>[x+r*cos(u),y+t*sin(u),z])),mat);
 }
 function tube(name,path,r,mat=0,ex=1){
  const d=path.at(-1),a=path[0],dx=d[0]-a[0],dy=d[1]-a[1],l=hypot(dx,dy);
  const left=l?[dy/l,-dx/l,0]:[1,0,0];
  part(name,path.map((v,i)=>{
   const L=path[max(0,i-1)],R=path[min(i+1,path.length-1)],x=R[0]-L[0],y=R[1]-L[1],z=R[2]-L[2];
   const b=[-z*left[1],z*left[0],x*left[1]-y*left[0]],length=hypot(...b);
   return arc(N,u=>v.slice(0,3).map((v0,k)=>v0+(v[3]||r)*left[k]*sp(cos(u),ex)+(v[4]||v[3]||r)*b[k]/length*sp(sin(u),ex)));
  }),mat);
 }
 function pad(w,d,y,h,z,ex,tilt,bowl){
  part('弧面座墊',list(fine?39:11,t=>{
   const a=(t-.5)*(PI-.06),k=cos(a)**.72;
   return arc(fine?112:32,u=>{
    const x=w*k*sp(cos(u),ex),v=d*k*sp(sin(u),ex);
    return [x,y+v,z-h+h*sp(sin(a),.87)-tilt*v+bowl*(x/w)**2-6*(v/d)**2];
   });
  }),1)
 }
 if(family==='wrap'){
  set('spread',.93,.76,1.02,.006);set('rear',.92,.70,1.02,.006);
  set('fDepth',.8,.55,.99,.009);set('rDepth',.86,.61,1,.009);
  set('frontTop',.77,.60,.95,.006);set('rearTop',.76,.60,.95,.006);
  set('frontY',.65,.47,.81,.009);set('rearY',.57,.29,.91,.009);
  set('radius',10.5,7,16,.35);set('taper',1,.7,1.4,.035);
  set('padW',.91,.78,1.01,.007);set('padD',.89,.85,.97,.008);
  set('thick',110,80,145,2);set('round',.68,.39,1,.023);
  set('tilt',.02,-.045,.085,.005);set('dish',6,0,23,1);
  set('curve',.7,.32,1.23,.02);
  set('slope',.29,.04,.55,.012);set('backT',49,28,80,1.6);
  set('backBottom',24,0,65,1.6);set('upper',.8,.44,1.28,.027);set('lower',.95,.77,1.08,.009);
  set('curl',.24,.02,.52,.012);
 }else if(family==='swivel'){
  set('spread',.76,.55,.96,.007);set('rear',.78,.52,.99,.007);
  set('centre',0,-62,68,2);set('hub',292,242,360,2.5);
  set('end',28,17,52,1);set('width',11,7,18,.48);set('gauge',12,7,18,.48);
  set('taper',1.42,1,2,.04);set('shaft',25,17,38,.7);
  set('hip',.74,.64,.88,.008);set('baseZ',76,60,105,2);
  set('arm',.82,.63,.93,.006);set('roll',.47,.10,.98,.027);
  set('open',1.6,.45,4.5,.103);set('bulge',.18,.02,.36,.013);
  set('round',.77,.46,1.18,.025);set('flare',.35,.13,.81,.022);
  set('rim',.66,.32,1.35,.024);set('nose',.015,.012,.021,.001);set('lip',53,22,100,3.5);
  set('tilt',.39,.22,.68,.016);set('slip',-5,-58,38,2);set('hollow',.24,.06,.45,.016);set('bend',.78,.60,1.35,.024);set('reach',.24,.0,.42,.015);set('tip',.31,.08,.6,.019);set('rise',.205,.02,.36,.012);set('peak',.48,.10,1.5,.06);set('scoop',.4,.15,.96,.025);set('heel',.2,.04,.72,.03);
 }
 function wrap(){
  const z=seat-p.thick+14,rad=p.radius;
  const xF=p.frontTop*W,xR=p.rearTop*W,yF=-p.frontY*D,yR=p.rearY*D;
  for(const s of [-1,1]){
   const side=s<0?'左':'右';
   for(const front of [true,false]){
    const x=s*(front?p.spread:p.rear)*W,y=(front?-p.fDepth:p.rDepth)*D;
    const tx=s*(front?xF:xR),ty=front?yF:yR,shift=front?0:120;
    const rings=[0,2,6,z-25,z-10,z,z+4];
    if(shift)rings.push(z+shift-5,z+shift,z+shift+3);
    post(side+(front?'前腳':'後腳與靠背支柱'),rings.map(h=>{
     const t=h/z,r=rad*(1+(p.taper-1)*min(t,1))*(h===0?.84:h>z+shift+1?.8:1);
     return [x+(tx-x)*t,y+(ty-y)*t,h,r];
    }))
   }
   tube(side+'座架縱桿',[[xF*s,yF,z-1],[xF*s,yF+32,z+4],[xR*s,yR,z+5]],rad*.95);
  }
  for(const front of [true,false]){
   const y=front?yF:yR,x=front?xF:xR;
   tube((front?'前':'後')+'座架橫桿',[[-x,y,z],[-x+30,y,z+6],[x-30,y,z+6],[x,y,z]],rad*.95);
  }
  pad(W*p.padW,p.padD*D,D*(p.padD-1),p.thick/2,seat,p.round,p.tilt,p.dish);
  // Closed bowed back with variable width, rounded top and a padded front.
  const bottom=z-p.backBottom,hh=1000-bottom,back=D-p.backT;
  const layers=list(fine?55:17,t=>{
   const angle=(t-.5)*(PI-.012),u=.5+.5*sin(angle),h=bottom+u*hh;
   const cap=(1-Math.pow(u,3.3))**(.43*p.upper)*(1-Math.pow(1-u,6))**.28;
   const w=W*cap*(p.lower+(1-p.lower)*u+0.09*sin(PI*u));
   const bulge=p.backT*cos(angle)**.55;
   return arc(fine?128:44,a=>{
    const x=w*sp(cos(a),.68),v=x/W;
    return [x,back-(1-u)*hh*p.slope-p.curve*D*(v*v*(1-p.curl)+p.curl*v**6)+bulge*sp(sin(a),.48),h];
   });
  });
  part('環抱式軟墊靠背',layers,1);
 }
 function swivel(){
  const c=p.centre,Z=seat-p.baseZ,h=p.hub,stem=p.shaft;
  post('中央旋轉柱',[[0,c,h-9,stem*.87],[0,c,h+5,stem],[0,c,Z-22,stem],[0,c,Z-9,stem*1.4],[0,c,Z-2,stem*2.4],[0,c,Z+7,stem*2.7]]);
  post('座底連接盤',[[0,c,Z-14,47],[0,c,Z-9,82],[0,c,Z+10,105]]);
  for(let s of [-1,1])for(let d of [-1,1]){
   const x=s*W*p.spread,y=c+d*D*p.rear;
   const text=(s<0?'左':'右')+(d<0?'前':'後'),r=p.width;
   const path=list(fine?22:7,t=>{
    const k=1+(p.taper-1)*(1-t)**1.4;
    return [x*t,c+(y-c)*t,h+(p.end-h)*t+6*sin(t*PI),r*k,p.gauge*k];
   });
   tube(text+'放射支腳',path,r,0,.44);
   post(text+'腳墊',[[x,y,0,r*.8],[x,y,2,r],[x,y,p.end+2,r],[x,y,p.end+6,r*.88]]);
  }
  const sections=[],n=fine?160:52;
  // A shell with an open front. Rim height is a continuous function of
  // azimuth; outer and inner walls are joined by a rolled lip.
  // Sweep a rounded shell upwards from its base. The front terminates
  // at the seat, the back reclines and the side lips define arm height.
  function row(k,level,inside=0){
   return arc(n,a=>{
    const v=sin(a),q=sp(v,p.round),s=sp(cos(a),p.round);
    const side=p.arm*1000,front=seat-p.nose*1000;
    const top=v<0?side-(side-front)*(1-(1-(-v)**(1.1+p.roll))**(1.1+p.open)):
     side+(1000-side)*(1-(1-v**1.6)**(1.2/p.rim));
    const h=Z+(seat-Z-28)*inside;
    const z=h+(top-h)*level;
    const offset=k-inside*.066,grow=p.hip+(1-p.hip)*level+p.bulge*level*(1-level);
    const x=W*s*offset*grow*(1-p.flare*max(0,q)**2*.6)*(1-p.tip*max(0,-q)**2);
    const reach=q>0?1-p.tilt*(1-level)**p.bend:1-p.hollow*(1-level)**p.bend-p.reach*(1-q*q)*level;
    const y=D*q*offset*reach+(1-level)*p.slip;
    const forward=max(0,-y/D);
    const bend= -(q<0?100*p.scoop*(1-level)*level*(-q)**.8:0)-p.lip*forward**(1.8+p.peak)+p.rise*100*forward**2*(1-level);
    return [x,y,z+bend-(q>0?p.heel*36*level*(1-level)*q:0)];
   });
  }
  for(const [k,l] of [[.13,0],[.43,.005],[.66,.02],[.81,.057],[.92,.115],[.966,.21],[.989,.33],[1,.52],[1,.7],[1,.87],[1,.965]])sections.push(row(k,l));
  sections.push(row(.994,.992),row(.979,1),row(.961,1),row(.945,.994),row(1,.97,1));
  for(const [k,l] of [[1,.89],[1,.75],[1,.61],[1,.45],[.987,.3],[.955,.16],[.87,.071],[.75,.027],[.6,.009],[.42,.001],[.16,0]])sections.push(row(k,l,1));
  part('包覆式扶手椅殼',sections,1);
  const cushion=list(fine?29:9,t=>{
   const ang=(t-.5)*(PI-.05),rad=cos(ang)**.61;
   return arc(fine?104:32,a=>{
    const s=sp(cos(a),p.round),q=sp(sin(a),p.round);
    const x=W*s*rad*(p.hip*.94)*(1-p.flare*max(0,q)**2*.6)*(1-p.tip*max(0,-q)**2);
    const y=p.slip+D*q*rad*(q>0?(1-p.tilt)*.80:(1-p.hollow)*.84);
    return [x,y,seat-17+17*sp(sin(ang),.86)+rad*rad*(s*s*5-3)-p.lip*max(0,-y/D)**(1.8+p.peak)+p.rise*100*max(0,-y/D)**2];
   });
  });
  part('內嵌軟墊',cushion,1);
 }
 function generate(params,high=false){
  Object.assign(p,params);parts=[];fine=high;N=fine?28:10;
  if(family==='wrap')wrap();else swivel();
  let lo=[Infinity,Infinity,Infinity],hi=[-Infinity,-Infinity,-Infinity];
  for(let part of parts)for(let v of part.verts)for(let j=0;j<3;j++){lo[j]=min(lo[j],v[j]);hi[j]=max(hi[j],v[j])}
  let span=[W*2,D*2,1000];
  for(let part of parts)for(let v of part.verts)for(let j=0;j<3;j++)v[j]=(v[j]-lo[j])/(hi[j]-lo[j])*span[j]-(j===2?0:span[j]/2);
  return parts;
 }
 return {ranges,initial:{...p},generate}
}
const api={shape,names};
if(typeof module==='object'&&module.exports)module.exports=api;else root.ChairForms=api;
})(globalThis);


