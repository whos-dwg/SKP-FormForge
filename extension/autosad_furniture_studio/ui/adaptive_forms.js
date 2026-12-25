/* Bounded surface primitives. The model adviser selects components, never executable code.
 * Axes: +x right, +y towards the back, +z up. Model space is 1000 units tall. */
(function(root){
'use strict';
const {sqrt,max,min,PI,abs,sin,cos,hypot,sign}=Math;
const lin=(n,fn)=>Array.from({length:n},(_,i)=>fn(i/(n-1),i));
const polar=(n,fn)=>Array.from({length:n},(_,i)=>fn(2*PI*i/n));
const pow=(x,k)=>sign(x)*abs(x)**k;
function interpolate(v,t){
 const r=max(0,min(.999999,t))*(v.length-1),i=Math.floor(r),u=r-i;
 const a=v[i],b=v[i+1],sl=(x,y)=>x*y<=0?0:2*x*y/(x+y);
 const m=i?sl(a-v[i-1],b-a):b-a,n=i+2<v.length?sl(b-a,v[i+2]-b):b-a;
 return a+(b-a)*u*u*(3-2*u)+u*(1-u)*((1-u)*m-u*n)
}
function shape(dims,plan){
 if(/^(sofa[1-4]|pouf|bench)$/.test(plan.body)){
  const seating=typeof module==='object'&&module.exports?require('./seating'):root.SeatingForms;
  return seating.shape(dims,plan);
 }
 const W=dims.width*500/dims.height,D=dims.depth*500/dims.height,S=dims.seat*1000/dims.height;
 if(![W,D,S].every(Number.isFinite)||W<170||W>750||D<170||D>750||S<340||S>685)throw Error('座高與外框比例超出座椅建模範圍。');
 const p={},range={},block={};
 const {body,support,stock,crest,lower}=plan;
 const panels=plan.panel===true||support==='panels';
 const radial=support==='radial',pier=support==='pedestal',split=body==='split',open=body==='open',tub=body==='tub';
 let cat='legs';
 function define(k,v,l,h,s){p[k]=max(l,min(v,h));range[k]=[l,h,s];block[k]=cat}
 const wire=stock==='wire',r=wire?10:stock==='timber'?17:24;
 if(panels){
  define('toe',.92,.74,1,.024);define('heel',.8,.58,1,.024);
  define('front',.96,.72,1.1,.033);define('rear',.94,.60,1.12,.033);
  define('lx',.84,.6,.96,.023);define('ly',.76,.56,.96,.023);
  define('fx',.84,.55,1.03,.03);define('fy',.62,.32,.96,.03);
  define('foot',23,13,58,2);define('thicken',1.2,.8,1.6,.065);
  define('panelArc',8,-20,31,2);define('shoulder',.3,.12,.74,.045);
 }else if(!pier){
  define('toe',.9,.57,1.05,.025);define('heel',.88,.54,1.05,.025);
  define('front',.84,.48,1.05,.03);define('rear',.85,.5,1.05,.03);
  define('foot',r,6,32,1.6);define('thicken',wire?1:1.33,.69,2.2,.1);
 }
 if(!panels&&(radial||pier)){
  define('hub',radial?(tub?.3:.44):.05,.03,.50,.02);
  define('offset',0,-72,72,10);define('shaft',tub?25:16,9,55,2.5);
  if(radial)define('glide',tub?22:6,3,60,3);
  else define('disc',.84,.45,1,.04);
 }else if(!panels){
  define('lx',wire?.70:.53,.29,.98,.03);define('ly',wire?.68:.51,.29,.98,.03);
  define('fx',wire?.65:.52,.20,.91,.03);define('fy',wire?.60:.50,.20,.92,.03);
  define('curve',wire?16:55,4,101,6);
 }
 cat='seat';
 define('depth',.66,.22,.9,.045);define('seatWidth',.95,.7,1.05,.03);
 define('thick',panels?91:tub?72:split?105:38,15,146,6);define('lift',split?8:22,-7,72,5);
 define('pitch',.018,-.08,.14,.013);define('lip',.88,.65,1.18,.03);
 define('nose',.68,.25,1.28,.06);define('tray',.06,0,.28,.018);
 define('edge',.08,.01,.24,.016);
 cat='back';
 define('lean',.27,-.08,.68,.035);
 define('gauge',split||tub?48:19,9,95,4);
 define('bow',tub?.78:.49,.06,1.45,.07);
 define('bloom',.02,-.4,.45,.05);
 define('bend',.015,-.22,.25,.02);
 define('gap',open?95:-9,open?42:-48,open?200:0,10);
 define('cap',crest==='pointed'?.54:crest==='square'?.22:.42,.18,1,.045);
 const wl=lower==='narrow'?.42:lower==='wide'?1:.78;
 const widths=crest==='pointed'?[wl,1,.92,.81,.69,.56,.41,.24,.095]:[wl,(wl+.95)/2,.94,.99,1,.99,.96,.9,crest==='square'?.8:.62];
 widths.forEach((v,i)=>define('w'+i,v,.07,1.15,.055));
 if(tub){define('upper',.65,.38,1.38,.04);define('lower',.76,.55,1,.02);define('slope',.42,.2,.68,.03);define('curl',.2,.05,.4,.02);define('arm',.83,.64,.975,.024);define('extent',.69,.25,1.3,.055);define('softness',.65,.35,1,.055)}
 // Common, smooth control cage. Every piece uses the same displacement
 // field, including contact points between the seat and the underframe.
 cat='back';define('bowMid',0,-54,54,7);define('bowTop',0,-51,51,7);
 define('crown',0,-45,45,7);
 cat='seat';define('noseZ',0,-38,38,6);define('noseY',0,-80,80,10);
 define('edgeZ',0,-41,41,6);define('landing',0,-50,50,7);
 cat='legs';define('ankle',0,-26,26,5);define('rake',0,-23,23,4);
 if(plan.bars){
   cat='back';
   define('frameRadius',11,7,17,1);
   define('barRadius',5.5,3,8,.6);
   define('barLow',.24,.12,.29,.022);define('barHigh',.81,.74,.89,.018);
   define('archSlope',.14,-.27,.38,.04);define('archTurn',22,-40,66,6);
   define('bottomPad',.035,.0,.16,.015);define('railRise',18,0,63,7);
   define('elbow',.2,.11,.34,.02);define('padShift',-.045,-.23,.18,.018);
   define('inner',.61,.34,1.13,.055);
   define('inset',.69,.42,.90,.04);
   define('arch',151,80,241,9);define('bw',.92,.71,1.03,.03);define('tail',.12,-.1,.56,.05);
   define('anchor',.57,.14,.9,.05);
   define('cornerRadius',53,25,115,7);
   define('shoulderWidth',.93,.68,1.05,.027);
   Object.assign(p,{lx:.94,fx:.89,ly:.768,fy:.5,foot:11,front:.94,toe:.96,heel:.82,rear:.75,curve:13,gauge:35,depth:.60,seatWidth:.89,thick:68});
   range.fx[1]=1.04;range.lx[1]=1.05;range.gauge[1]=55;
  }
 const highBack=tub&&radial&&S<500;
 if(highBack){
  // A low arm rest, an independently swept back and a rotating hub.
  cat='legs';define('spin',plan.diagonal?PI/4:0,-.9,.9,.06);
  Object.assign(p,{toe:.91,heel:.91,front:.8,rear:.8,shaft:21,hub:.105,foot:13,glide:14,thicken:1.4,thick:145,arm:.593,bow:.48,depth:.49,cap:.27,gauge:67,lower:.72});
  range.thick[1]=208;range.arm[0]=.49;
  for(const [j,v] of [.81,.76,.72,.69,.72,.84,.98,.97,.82].entries())p['w'+j]=v;
 }
 const lounge=plan.lounge&&(pier||support==='independent'||panels);
 if(lounge){
  cat='seat';
  define('base',pier||panels?.075:.19,.025,.37,.02);
  define('edgeRound',tub?.61:.13,.08,.85,.035);
  define('footprint',tub?.87:.96,.68,1,.035);
  define('armWidth',tub?.24:.19,.09,.38,.03);
  define('armDepth',.94,.59,1.08,.03);
  define('armHeight',.84,.62,.98,.03);
  define('backWidth',.86,.58,1.04,.02);
  define('backDepth',.23,.11,.49,.02);
  define('backSlope',.12,.03,.4,.03);
  if(!pier)Object.assign(p,{toe:.73,heel:.73,front:.76,rear:.8,foot:20,thicken:1.7});
  else Object.assign(p,{disc:.78});
  if(panels){
   Object.assign(p,{toe:.6,heel:.62,front:.68,rear:.7,armHeight:.96,armWidth:.16,edgeRound:.45,footprint:.83});
   define('wrap',.55,.22,1,.06);
   define('flare',.15,-.1,.32,.03);
  }
 }
 const initial={...p};
 let high,n,parts;
 function solid(name,rings,material=0){
  const n=rings[0].length,m=rings.length,verts=rings.flat(),faces=[];
  for(let j=0;j<m-1;j++)for(let i=0;i<n;i++){
   let a=j*n+i,b=j*n+(i+1)%n;faces.push([a,b,a+n],[a+n,b,b+n])
  }
  for(const j of [0,m-1]){
   const k=verts.length;verts.push([0,1,2].map(i=>rings[j].reduce((s,v)=>s+v[i],0)/n));
   for(let i=0;i<n;i++){let a=j*n+i,b=j*n+(i+1)%n;faces.push(j?[k,a,b]:[k,b,a])}
  }
  parts.push({name,material,verts,faces})
 }
 function post(name,stations,material=0,count=n,ex=1){
  solid(name,stations.map(([x,y,z,r,b=r])=>polar(count,a=>[x+r*pow(cos(a),ex),y+b*pow(sin(a),ex),z])),material);
 }
 function tube(name,path,ex=1){
  const A=path[0],B=path.at(-1),dx=B[0]-A[0],dy=B[1]-A[1],l=hypot(dx,dy)||1;
  solid(name,path.map(([x,y,z,r,v=r],i)=>{
   const a=path[max(0,i-1)],b=path[min(i+1,path.length-1)];
   const dh=hypot(a[0]-b[0],a[1]-b[1]),h=b[2]-a[2],len=hypot(dh,h)||1;
   return polar(n,t=>{
    const c=r*pow(cos(t),ex),s=v*pow(sin(t),ex);
    return [x+c*dy/l-s*dx/l*h/len,y-c*dx/l-s*dy/l*h/len,z+s*dh/len]
   })
  }))
 }
 function buildStand(z){
  if(radial||pier){
   const h=pier?29:min(z-30,p.hub*1000),o=p.offset;
   post('中心支柱',[[0,o,h-8,p.shaft],[0,o,h,p.shaft*1.02],[0,o,z-19,p.shaft],[0,o,z-7,p.shaft*1.55],[0,o,z+9,p.shaft*2]]);
   post('座底承盤',[[0,o,z-14,43],[0,o,z-5,86],[0,o,z+10,98]],0,high?60:16);
   if(pier){post('圓盤底座',[[0,o,0,W*p.disc],[0,o,13,W*p.disc],[0,o,22,W*p.disc*.91],[0,o,34,44]],0,high?96:24);return}
   for(let s of [-1,1])for(let dir of [-1,1]){
    const name=highBack?(s<0?(dir<0?'左':'右'):(dir<0?'前':'後')):(s<0?'左':'右')+(dir<0?'前':'後');
    let x=s*W*(dir<0?p.toe:p.heel),y=dir*D*(dir<0?p.front:p.rear);
    if(highBack){
     const r=s<0?W*(dir<0?p.toe:p.heel):D*(dir<0?p.front:p.rear);
     x=dir*r*(s<0?cos(p.spin):-sin(p.spin));y=o+dir*r*(s<0?sin(p.spin):cos(p.spin));
    }
    const k=max(p.glide,p.foot*.89);
    tube(name+'斜支腳',lin(high?12:4,t=>[x*t,o+(y-o)*t,h+(k-h)*t,p.foot*(1+(p.thicken-1)*(1-t)**2)]),wire?1:.56);
    post(name+'腳墊',[[x,y,0,p.foot*.82],[x,y,2,p.foot],[x,y,k+3,p.foot]]);
   }
  }else{
   for(let s of [-1,1])for(let dir of [-1,1]){
    const name=(s<0?'左':'右')+(dir<0?'前':'後'),front=dir<0;
    const x=s*W*(front?p.toe:p.heel),y=dir*D*(front?p.front:p.rear);
    const u=s*W*(front?p.lx:p.ly),v=dir*D*(front?p.fx:p.fy);
    const near=1-p.curve/z,b=p.foot*p.thicken;
    const path=lin(high?9:3,t=>{
     const q=near*t;return [x+(u-x)*q,y+(v-y)*q,z*q,p.foot*(1-q)+b*q];
    });
    const last=path.at(-1);
    const stations=path.concat(lin(high?11:4,t=>{const a=t*PI/2;return [u+(last[0]-u)*(1-sin(a))-s*p.curve*(1-cos(a)),v+(last[1]-v)*(1-sin(a))-dir*p.curve*(1-cos(a)),z-p.curve*(1-sin(a)),b]}).slice(1));
    post(name+'支腳',stations,0,n,wire?1:.55);
   }
   for(let dir of [-1,1]){
    const y=dir*D*(dir<0?p.fx:p.fy),x=W*(dir<0?p.lx:p.ly),r=p.foot*p.thicken;
    const gap=min(p.curve*.56,x*.55);
    tube((dir<0?'前':'後')+'座架',[[gap-x,y-dir*gap,z-4,r],[0,y-dir*gap,z+1,r],[x-gap,y-dir*gap,z-4,r]],.65);
   }
   for(let s of [-1,1]){
    const y1=-D*p.fx,y2=D*p.fy,r=p.foot*p.thicken;
    tube((s<0?'左':'右')+'縱樑',[[s*(W*p.lx-p.curve*.5),y1+p.curve*.5,z-4,r],[s*(W*p.ly-p.curve*.5),y2-p.curve*.5,z-4,r]],.72)
   }
  }
 }
 function upholstered(){
  const z=p.base*1000,r=p.edgeRound,k=p.footprint;
  if(pier)post('隱藏式底座',[[0,0,0,W*p.disc],[0,0,z*.5,W*p.disc],[0,0,z+22,W*p.disc*.95]],0,high?68:28);
  else for(const sign of [-1,1])for(const f of [-1,1]){
   const x=sign*W*(f<0?p.toe:p.heel),y=f*D*(f<0?p.front:p.rear);
   post((sign<0?'左':'右')+(f<0?'前腳':'後腳'),[[x,y,0,p.foot],[x,y,3,p.foot],[x*.985,y*.985,z+37,p.foot*p.thicken]]);
  }
  // Parametric rounded blocks with a separately sloped pad and side arms.
  function block(name,x,y,base,w,d,top,e,tilt=0,raise=0){
   const rings=lin(high?35:13,t=>{
    const a=PI*(t-.5)*.997,l=(1+pow(sin(a),e))/2,f=cos(a)**e;
    return polar(high?72:28,b=>{
     const q=pow(sin(b),e),u=pow(cos(b),e);
     return [x+w*u*f,y+d*q*f+tilt*(l-.5),base+(top-base+raise*q)*l]
    })
   });
   solid(name,rings,1);
  }
  const aw=p.armWidth*W,z1=z+(S-z)*.52;
  block('軟包座架',0,0,z,W*k,D*k,z1+24,r);
  block('獨立座墊',0,-D*.12,z1-10,W-aw*.81,D*.87,S,r*.88);
  if(tub){
   const rings=lin(high?95:32,t=>{
    const a=PI*(t-.5)*1.39,v=cos(a),c=sin(a),l=max(0,v);
    const hi=1000*p.armHeight+(1-p.armHeight)*1000*v,base=z+(S-z)*.15;
    const end=min(1,(min(t,1-t)*9+.001)**.43);
    return polar(high?48:18,b=>{
     const q=pow(sin(b),.69),f=pow(cos(b),.67),w=aw*(.71+.16*l)*f*end;
     const z=(hi+base+(hi-base)*q*end)/2;
     if(panels)return [(W-aw*.64+w)*pow(c,p.wrap)*(1-p.flare*(1-z*.001)),(D-aw*.7+w)*pow(v,p.wrap)*p.armDepth,z];
     return [(W-aw*.64+w)*c,(D-aw*.7+w)*v*p.armDepth,z];
    })
   });solid('弧形包覆椅背',rings,1);
  }else{
   for(const s of [-1,1])block((s<0?'左':'右')+'扶手',s*(W-aw/2),0,z,aw/2,D*p.armDepth,p.armHeight*1000,r);
   block('後框',0,D*.86,z,W-aw*.8,D*.14,1000*p.armHeight,r);
   block('傾斜靠墊',0,D*(.89-p.backDepth),S-46,W*p.backWidth,D*p.backDepth,1000,r*1.37,p.backSlope*D);
  }
 }
 function seat(){
  const end=D*p.depth,mid=(end-D)/2,span=(D+end)/2;
  const rings=lin(high?49:13,t=>{
   const a=(t-.5)*(PI-.018),q=sin(a),y=mid+span*q;
   const w=p.seatWidth*W*(cos(a)**p.nose)*(1+(p.lip-1)*(-q));
   const r=p.thick/2*cos(a)**.63;
   return polar(high?84:24,u=>{
    const x=w*pow(cos(u),.73);
    return [x,y,S-p.thick/2-p.pitch*y+p.lift*(x/W)**2-r*pow(sin(u),.75)+p.thick*(p.tray*q*q-p.edge*q**4)]
   })
  });
  solid('曲面椅座',rings,1);
 }
 function back(){
  const z0=S-p.thick*.50+(open?p.gap:min(0,p.gap)),ww=Array.from({length:9},(_,i)=>p['w'+i]);
  const y0=D*p.depth-max(18,p.gauge*.75),zspan=1000-z0;
  const rings=lin(high?59:19,t=>{
   const u=.00008+.99984*(1-cos(t*PI))/2;
   const h=z0+u*zspan;
   const y=(1-u)*y0+u*(D-p.gauge*.3)+p.bend*D*sin(PI*u)-p.lean*zspan*u*(1-u);
   const w=W*interpolate(ww,min(1,u/.94))*(u<.94?1:Math.pow((1-u)/.06,p.cap))*(1-(1-u)**11)**.21;
   const thick=p.gauge*(1+p.bloom*sin(u*PI))*(1-(1-u)**8)**.31*(1-u**7)**.36;
   return polar(high?116:32,a=>{
    const c=pow(cos(a),.7),x=w*c;
    const q=x/W,dist=p.bow*D*(.7*q*q+.3*q**6);
    return [x,y-dist+thick*pow(sin(a),.55),h];
   })
  });
  solid('自由曲面靠背',rings,1);
  if(open)for(let s of [-1,1]){
    const x=s*W*min(.47,ww[0]*.63);
    tube((s<0?'左':'右')+'背框支撐',[[x,y0-37,S-p.thick*.66,13],[x,y0-22,z0+25,13]],.56)
   }
 }
// A broad support is a continuous ruled panel, not a row of duplicated
 // legs. End stations flare out from the seat and the bottom follows a bevel.
 function sideSupport(){
  for(const side of [-1,1]){
   const top=S-p.thick*p.shoulder;
   const stations=[0,.5,1.5,4,9,...lin(high?24:7,t=>15+(top-35)*t),top-7,top-2,top];
   const rings=stations.map(h=>{
    const t=h/top;
    const edge=min(1,sqrt(max(.12,min((h+1)/9,(top-h+1)/12))));
    const x0=p.toe+(p.lx-p.toe)*t;
    const x1=p.heel+(p.ly-p.heel)*t;
    const front=D*(p.front+(p.fx-p.front)*t);
    const rear=D*(p.rear+(p.fy-p.rear)*t);
    const width=p.foot*(1+(p.thicken-1)*t);
    return polar(high?80:28,a=>{
      const v=pow(sin(a),.25),u=pow(cos(a),.65),k=.5+.5*v;
      const x=W*(x0+(x1-x0)*k)+p.panelArc*(1-v*v)+width*u*edge;
      return [side*x,(rear-front)/2+(front+rear)*v/2,h];
    })
   });
   solid((side<0?'左':'右')+'弧面側板',rings,1);
  }
  const z=S-p.thick+6;
  for(const d of [-1,1]){
   const v=d<0?-.42:.35,x=W*((p.lx+p.ly)/2+(p.ly-p.lx)*v/2)+p.panelArc*(1-v*v);
   tube((d<0?'前':'後')+'座底支撐',[[-x,D*v,z,11],[0,D*v,z,11],[x,D*v,z,11]],.42,1)
  }
 }

// An exposed outer frame shares rails with a separate central back pad.
 function framed(){
  const base=S-p.thick+10,limit=1000-p.frameRadius;
  function side(t){
   const bend=max(0,1-(1-t)/p.elbow);
   const x=W*(p.bw+(p.shoulderWidth-p.bw)*t)-p.cornerRadius*(1-sqrt(max(.000001,1-bend*bend)));
   const y=D*(p.tail+(p.anchor-p.tail)*t)+p.archTurn*4*t*(1-t);
   return [x,y,base+t*(limit-base)];
  }
  for(const s of [-1,1]){
   const rails=lin(high?35:12,t=>{
    const [x,y,z]=side(t);return [s*x,y,z,p.frameRadius];
   });
   const y1=-D*p.fx;
   tube((s<0?'左':'右')+'扶手導管',[[s*W*p.lx,y1,base-10,p.frameRadius],[s*W*p.lx,y1+18,base+p.railRise,p.frameRadius],[s*W*p.bw,D*p.tail-15,base+p.railRise,p.frameRadius],[s*W*p.bw,D*p.tail,base,p.frameRadius]]);
   tube((s<0?'左':'右')+'靠背側管',rails);
  }
  for(let j=0;j<=plan.bars;j++){
   const t=j===0?1:p.barLow+(p.barHigh-p.barLow)*(j-1)/Math.max(1,plan.bars-1);
   const [x,y,z]=side(t);
   tube(j?'背框橫桿 '+j:'靠背頂管',lin(high?22:8,t=>[x*(2*t-1),y+4*t*(1-t)*p.arch*(1+p.archSlope*(1-(z-base)/(limit-base))),z,j?p.barRadius:p.frameRadius]));
  }
  const rings=lin(high?45:15,t=>{
   const b=.0001+.9998*(1-cos(t*PI))/2,z=S-p.thick*.55+b*(1000-(S-p.thick*.55)-p.bottomPad*1000);
   const [,y]=side((z-base)/(limit-base));
   const w=W*p.inset*(1-(1-b)**10)**.21*(1-b**15)**.22;
   return polar(high?80:28,a=>{
    const x=w*pow(cos(a),.65);
    return [x,y+p.arch*(1+p.archSlope*(1-b))*(1-p.inner*(x/(W*p.shoulderWidth))**2)-p.gauge*.8+p.padShift*D+p.bend*D*b*(1-b),z].map((v,i)=>i===1?v+p.gauge*pow(sin(a),.62)*(1-(1-b)**10)**.3*(1-b**12)**.3:v);
   });
  });
  solid('背框軟墊',rings,1);
 }


 function basin(){
  const z=S-p.thick,side=p.arm*1000,end=S-18;
  const rings=[],count=high?148:40;
  for(let [k,t,inner] of [[.2,0,0],[.56,.012,0],[.84,.05,0],[.96,.16,0],[1,.34,0],[1,.6,0],[1,.87,0],[1,.978,0],[.979,1,0],[.94,1,0],[1,.972,1],[1,.84,1],[1,.64,1],[1,.4,1],[1,.17,1],[.95,.07,1],[.75,.012,1],[.4,0,1],[.14,0,1]]){
   rings.push(polar(count,a=>{
    const q=sin(a),v=pow(q,p.softness),c=pow(cos(a),p.softness);
    const top=q>0?side+((highBack?side+29:1000)-side)*(1-(1-q**1.6)**(1/p.upper)):side-(side-end)*(1-(1-(-q)**1.6)**(1+p.extent*2));
    const r=k-inner*.083,base=inner?S-30:z;
    return [W*r*c*(p.lower+(1-p.lower)*t)*(1-.26*max(0,q)**2),D*r*v*(1-(q>0?p.slope:p.curl)*(1-t)**.73)*(highBack&&q>0?p.depth:1),base+(top-base)*t-58*max(0,-v*r)**3]
   }))
  }
  solid('一體扶手椅殼',rings,1);
  if(panels)solid('軟墊',lin(high?33:11,t=>{
    const a=(t-.5)*(PI-.05),r=cos(a)**.60;
    return polar(high?84:24,u=>[.76*W*r*pow(cos(u),.58),D*(.7*r*pow(sin(u),.56)-.14),S-15+23*pow(sin(a),.8)]);
  }),1);
 }
 function clamp01(x){return min(1,max(0,x))}
// Compute the underside from the deformed seat, before converting to mm.
 // Correct a protruding beam with a shared displacement of its junctions.
 function locateSupport(frame,seat){
  const curves=[];
  for(const bar of frame.filter(g=>g.name.endsWith('座架'))){
   const samples=bar.verts.filter(v=>abs(v[0])<.0001);
   if(!samples.length)continue;
   const high=samples.reduce((a,v)=>a[2]>v[2]?a:v),[x,y,z]=high;
   let bottom=Infinity,top=-Infinity;
   for(const f of seat.faces){
    const [[a,b,c],[d,e,g],[h,i,j]]=f.map(n=>seat.verts[n]);
    const det=(e-i)*(a-h)+(h-d)*(b-i);
    if(abs(det)<1e-9)continue;
    const u=((e-i)*(x-h)+(h-d)*(y-i))/det,t=((i-b)*(x-h)+(a-h)*(y-i))/det;
    if(u< -1e-7||t< -1e-7||u+t>1.0000001)continue;
    const q=u*c+t*g+(1-u-t)*j;
    bottom=min(bottom,q);top=max(top,q)
   }
   if(Number.isFinite(bottom)&&top>bottom+1){
    const dz=z-(top-3.5);
    curves.push([y,max(0,min(36,dz))])
   }
  }
  if(curves.length!==2||curves[1][0]-curves[0][0]<1)return;
  const [[y0,a],[y1,b]]=curves;
  for(const g of frame)for(const v of g.verts){
   const delta=a+(b-a)*clamp01((v[1]-y0)/(y1-y0));
   v[2]-=delta*clamp01((v[2]-S+p.thick+145)/112);
  }
 }

 function generate(params,detail=false){
  Object.assign(p,params);parts=[];high=detail;n=high?22:8;
  if(lounge)upholstered();else if(panels)sideSupport();else buildStand(S-p.thick+4);
  // Prevent the top of a metal cross member from coming up through a
  // thin saddle. Keep paired rings together instead of flattening vertices.
  if(high&&!lounge&&!panels&&!tub&&!pier&&!radial){
   const limit=S-p.thick*.43;
   const top=Math.max(...parts.flatMap(g=>g.verts.map(v=>v[2])));
   for(const g of parts){
    const shift= Math.max(0,top-limit);
    if(shift>0)for(const v of g.verts)v[2]-=shift*clamp01((v[2]-(S-p.thick-80))/65);
   }
  }
  if(!lounge){if(plan.bars){seat();framed()}else if(tub){basin();if(highBack)back()}else {seat();back()}}
  for(const g of parts)for(const v of g.verts){
   const x=v[0]/W,y=v[1]/D,z=v[2],t=clamp01((z-S)/(1000-S)),l=clamp01(z/S),q=l*l*(3-2*l)*(1-t)**2;
   const b=4*t*(1-t),front=max(0,-y),tail=max(0,y);
   v[1]+=p.noseY*q*front**2+p.bowMid*b*(1-t)+p.bowTop*t*b+p.landing*q*tail*tail+p.rake*y*4*l*(1-l);
   v[0]+=p.ankle*x*4*l*(1-l);
   v[2]+=q*(p.noseZ*front**2+p.edgeZ*tail**2)+p.crown*b*x*x;
  }
  if(high&&!lounge&&!panels&&!tub&&!pier&&!radial)locateSupport(parts.slice(0,8),parts[8]);
  const lo=[Infinity,Infinity,Infinity],hi=lo.map(x=>-x);
  for(const g of parts)for(const v of g.verts)for(let k=0;k<3;k++){lo[k]=min(lo[k],v[k]);hi[k]=max(hi[k],v[k])}
  const span=[2*W,2*D,1000];
  for(const g of parts)for(const v of g.verts)for(let k=0;k<3;k++)v[k]=((v[k]-lo[k])/(hi[k]-lo[k])-(k===2?0:.5))*span[k];
  return parts
 }
 return {initial,generate,ranges:range,block}
}
const api={shape};
if(typeof module==='object'&&module.exports)module.exports=api;else root.AdaptiveForms=api;
})(globalThis);

