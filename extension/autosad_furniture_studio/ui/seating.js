/* Shared solids for upholstered seating. Work in units of 1/1000 of the
 * full object height, with one world-space assembly for all cameras. */
(function(root){
'use strict';
const {abs,max,min,pow,sin,cos,sign,PI}=Math;
const signed=(x,e)=>sign(x)*pow(abs(x)<1e-12?0:abs(x),e);
const line=(n,fn)=>Array.from({length:n},(_,i)=>fn(i/(n-1),i));
const clamp=(v,a,b)=>min(b,max(a,v));

function shape(dims,plan){
 const W=500*dims.width/dims.height,D=500*dims.depth/dims.height;
 const flat=['pouf','bench'].includes(plan.body);
 const seat=flat?1000:1000*dims.seat/dims.height;
 if(![W,D,seat].every(Number.isFinite)||W<140||W>2350||D<130||D>1650||seat<285||(!flat&&seat>815))throw Error('請核對座高、總高、長寬和單位。');
 const pads=flat?1:clamp(parseInt(plan.body.slice(-1),10)||1,1,4);
 const rounded=plan.crest==='rounded',soft=rounded?.45:.21;
 const legs=plan.support==='independent',disc=plan.support==='pedestal';
 const initial={},ranges={},block={};
 let region='legs';
 function add(k,value,low,high,step){
  initial[k]=clamp(value,low,high);ranges[k]=[low,high,step];block[k]=region;
 }
 add('floor',plan.floor??(legs?.19:.05),.014,min(flat?.79:.39,seat/1000-.11),.022);
 if(legs){
  add('legX',.86,.32,.98,.035);add('legY',.74,.24,.97,.04);
  add('foot',plan.stock==='wire'?12:25,6,min(W,D)*.37,2);
  add('taper',1.32,.55,2.25,.12);add('spread',.025,-.08,.13,.018);
 }else{
  add('plinthWidth',disc?.68:.88,.32,1,.04);
  add('plinthDepth',disc?.68:.88,.32,1,.04);
 }
 region='seat';
 add('frame',flat?.53:.45,.13,.80,.05);
 add('baseX',.97,.73,1.05,.018);add('baseY',.97,.66,1.06,.025);
 add('baseRound',soft,.105,.97,.05);add('padRound',max(.33,soft),.13,1,.065);
 add('outline',flat&&rounded?.87:soft,.09,1.03,.06);
 add('tuck',0,-.095,.14,.023);
 add('edge',.01,-.045,.095,.013);
 add('bulge',0,-.065,.10,.015);
 if(!flat){
  region='back';
  add('arm',min(.23,147/W),.033,.345,.018);
  add('armHeight',.83,max(.54,seat/1000+.015),1.04,.035);
  add('ramp',rounded?.11:0,-.17,.30,.035);
  add('armRound',soft,.11,.92,.045);add('armDepth',.965,.60,1.08,.035);
  add('flare',0,-.12,.16,.027);add('arc',0,-.20,.34,.035);
  add('backWidth',.99,.70,1.18,.035);
  add('backTilt',.13,-.04,.45,.032);
  add('backDepth',.225,.095,.38,.024);
  add('crown',soft,.145,.90,.06);add('hump',0,-.12,.13,.02);
  add('rearHeight',.87,max(.59,seat/1000+.015),1,.03);
  add('waist',0,-.09,.18,.02);
 }
 function generate(p,hi=false){
  const parts=[];
  function shell(name,rings,material){
   const verts=rings.flat(),faces=[],n=rings[0].length,last=rings.length-1;
   for(let j=0;j<last;j++)for(let i=0;i<n;i++){
    const a=j*n+i,b=j*n+(i+1)%n;
    faces.push([a,b,b+n],[a,b+n,a+n]);
   }
   for(let j of [0,last]){
    let h=verts.length;
    verts.push([0,1,2].map(k=>rings[j].reduce((s,v)=>s+v[k],0)/n));
    for(let i=0;i<n;i++){
     let a=j*n+i,b=j*n+(i+1)%n;
     faces.push(j?[h,a,b]:[h,b,a]);
    }
   }
   parts.push({name,verts,faces,material});
  }
  function loft(name,x,y,lo,top,rx,ry,e,c,adjust,material=1){
   const n=hi?64:24;
   shell(name,line(hi?29:11,t=>{
    const a=(t-.5)*(PI-.045),z=(1+signed(sin(a),e))/2,f=cos(a)**e;
    return Array.from({length:n},(_,i)=>{
     const b=i*PI*2/n,u=signed(cos(b),c)*f,v=signed(sin(b),c)*f;
     const point=[x+rx*u,y+ry*v,lo+(top-lo)*z];
     return adjust?adjust(point,u,v,z):point;
    })
   }),material);
  }
  const floor=1000*p.floor;
  if(legs){
   for(const s of [-1,1])for(const f of [-1,1]){
    const n=hi?24:12;
    shell((s<0?'左':'右')+(f<0?'前':'後')+'支腳',line(hi?9:4,t=>{
     const r=p.foot*(1+(p.taper-1)*t);
     const anchorX=clamp(p.legX-p.spread,.14,p.baseX*.82);
     const anchorY=clamp(p.legY-p.spread,.14,p.baseY*.8);
     return Array.from({length:n},(_,i)=>{
      const a=2*PI*i/n;
      return [s*W*((1-t)*p.legX+t*anchorX)+r*cos(a),f*D*((1-t)*p.legY+t*anchorY)+r*sin(a),t*(floor+min(38,(seat-floor)*p.frame*.65))];
     })
    }),0);
   }
  }else loft('內縮底座',0,0,0,floor+13,W*p.plinthWidth,D*p.plinthDepth,.18,disc?1:.27,null,0);
  const mid=floor+(seat-floor)*p.frame,arm=flat?0:W*p.arm;
  const inner=W-arm,deep=flat?0:p.backDepth;
  loft('軟包座架',0,0,floor,mid+6,W*p.baseX,D*p.baseY,p.baseRound,p.outline,([x,y,z],u,v,t)=>
   [x*(1-p.tuck*(1-t)),y*(1-p.tuck*(1-t)),z]);
  for(let j=0;j<pads;j++){
   const x=(2*j+1-pads)/pads;
   loft('座墊 '+(j+1),x*inner,-D*deep,mid-6,seat,inner/pads*.999,D*(1-deep+p.edge),p.padRound,p.outline,
    ([a,b,z],u,v,t)=>[a,b,z+clamp(seat*p.bulge,-.27*(seat-mid),.45*(seat-mid))*(1-u*u)*(1-v*v)*t]);
  }
  if(!flat){
   const z0=floor+min(32,(seat-floor)*.15);
   for(const s of [-1,1]){
    loft((s<0?'左':'右')+'扶手',s*(W-arm*.5),0,z0,p.armHeight*1000,arm*.51,D*p.armDepth,p.armRound,min(.85,p.outline),
     ([x,y,z],u,v,t)=>[x+s*arm*(p.flare*(t-.5)*3+p.arc*(1-v*v)),y,z+p.ramp*500*v*t]);
   }
   loft('背框',0,D*(1-deep*.52),mid-13,p.rearHeight*1000,inner*1.02,D*deep*.56,p.armRound,p.outline);
   for(let j=0;j<pads;j++){
    const x=(2*j+1-pads)/pads;
    loft('靠墊 '+(j+1),inner*x,D*(1-1.51*deep),seat-55,1000,inner*p.backWidth/pads,D*deep,p.crown,p.outline,
     ([a,b,z],u,v,t)=>[a*(1-p.waist*(1-t)),b+D*p.backTilt*(t-.5),z+1000*p.hump*t*(1-u*u)]);
   }
  }
  const lo=[Infinity,Infinity,Infinity],up=lo.map(x=>-x),size=[2*W,2*D,1000];
  for(const part of parts)for(const v of part.verts)for(let i=0;i<3;i++){
   lo[i]=min(lo[i],v[i]);up[i]=max(up[i],v[i])
  }
  for(const part of parts)for(const v of part.verts)for(let i=0;i<3;i++)v[i]=size[i]*((v[i]-lo[i])/(up[i]-lo[i])-(i===2?0:.5));
  return parts;
 }
 return {initial,ranges,block,generate};
}
const api={shape};
if(typeof module==='object'&&module.exports)module.exports=api;else root.SeatingForms=api;
})(globalThis);
