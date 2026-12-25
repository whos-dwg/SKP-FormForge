/* AI-authored assembly graph. Geometry is evaluated by bounded numeric
 * operators, never by executing model output. All rings have shared indices. */
(function(root){
'use strict';
const {sin,cos,PI,max,min,hypot,abs,sign}=Math,clamp=(x,l,h)=>max(l,min(h,x));
const sp=(x,p)=>sign(x)*abs(x)**p;
const list=(n,f)=>Array.from({length:n},(_,i)=>f(i/(n-1),i));
const mix=(a,b,t)=>a.map((x,i)=>x+(b[i]-x)*t);
const sub=(a,b)=>a.map((x,i)=>x-b[i]);
const unit=a=>{const length=hypot(...a)||1;return a.map(x=>x/length)};
const cross=([x,y,z],[a,b,c])=>[y*c-z*b,z*a-x*c,x*b-y*a];
const dot=(a,b)=>a.reduce((s,x,i)=>s+x*b[i],0);
const types={pad:9,post:11,beam:9,bow:9,row:15,sweep:18,weave:16};
function roundedEnd(t,length){
 const edge=1-clamp(min(t,1-t)/length,0,1);
 return Math.sqrt(1-.9975*edge*edge);
}
function stations(count,cap,topOnly=false){
 const points=list(count,t=>t).filter(t=>t===0||t===1||(t<1-cap&&(topOnly||t>cap)));
 points.push(1-cap,1-cap*.35,1-cap*.09);
 if(!topOnly)points.push(cap,cap*.35,cap*.09);
 return points.sort((a,b)=>a-b);
}
const cache=new Map();
function grid(n,k){
 const key=n+':'+k;if(cache.has(key))return cache.get(key);
 const f=[];
 for(let j=0;j<k-1;j++)for(let i=0;i<n;i++){
  const a=j*n+i,b=j*n+(i+1)%n;f.push([a,b,a+n],[a+n,b,b+n]);
 }
 for(let j of [0,k-1])for(let i=0;i<n;i++){
  const a=j*n+i,b=j*n+(i+1)%n,c=k*n+Number(j>0);
  f.push(j?[c,a,b]:[c,b,a]);
 }
 cache.set(key,f);return f;
}
function shape(dims,plan){
 if(!plan||!Array.isArray(plan.parts)||!plan.parts.length||plan.parts.length>24)throw Error('沒有可建模的零件。');
 const X=1000*dims.width/dims.height,Y=1000*dims.depth/dims.height,Z=1000;
 const units=[X*.01,Y*.01,Z*.01];
 if(![X,Y].every(t=>Number.isFinite(t)&&t>=180&&t<=6000))throw Error('外框比例超出建模範圍。');
 const ranges={},initial={},block={},items=[],ids=new Set();
 let total=0;
 for(const [i,q] of plan.parts.entries()){
  const {id,kind,mirror,material,values:v,count}=q;
  const validCount=Number.isInteger(count)&&(kind==='row'?count>=2&&count<=32:
   kind==='weave'?count>=3&&count<=32&&!mirror:count===1);
  if(ids.has(id)||typeof id!=='string'||!/^[-\w]{1,48}$/.test(id)||!Object.hasOwn(types,kind)||!Array.isArray(v)||v.length!==types[kind]||
     v.some(a=>!Number.isFinite(a)||abs(a)>150)||!Array.isArray(q.joins)||!validCount||typeof mirror!=='boolean')throw Error('無效的零件資料。');
  ids.add(id);total+=(kind==='weave'?2:count)*(mirror?2:1);
  if(total>96)throw Error('實體零件超過上限。');
  const group=kind==='pad'||kind==='bow'?v[2]:.5*(v[2]+v[5]);
  const keys=[];
  function param(j,width,low=-80,high=120,step=.8){
   const key='g'+i+'_'+j,base=v[j];
   if(low===0&&abs(base)<.0001){keys[j]=0;return}
   const a=max(low,base-width),b=min(high,base+width);
   if(b<=a)throw Error('零件尺寸或位置超出限制。');
   keys[j]=key;ranges[key]=[a,b,step];initial[key]=clamp(base,a,b);
   block[key]=group<37?'legs':group>65?'back':'seat';
  }
  function point(j){
   if(!mirror&&abs(v[j])<.02&&kind!=='row')keys[j]=0;else param(j,16,-63,63);
   param(j+1,22,-64,64);param(j+2,15,0,106);
  }
  function size(j){if(v[j]<=0)throw Error('截面尺寸必須大於零。');param(j,max(v[j]*.68,3),max(.23,v[j]*.32),125,min(1.6,max(.15,v[j]*.062)))}
  point(0);
  if(kind==='pad'){
   [3,4,5].forEach(size);param(6,.36,.14,1.4,.045);param(7,20,-48,48,1);param(8,23,-45,45,1);
  }else if(kind==='bow'){
   size(3);param(4,25,-8,100,1.5);size(5);size(6);param(7,.4,.2,1.3,.045);param(8,15,-40,40);
  }else if(kind==='sweep'){
   [3,6,9].forEach(point);
   [12,13,14,15].forEach(size);
   param(16,.25,.2,1.3,.04);
   param(17,.2,0,1,.035);
  }else if(kind==='weave'){
   [3,6,9].forEach(point);
   [12,13].forEach(size);
   param(14,8,-28,28,.6);
   if(!Number.isInteger(v[15])||v[15]<3||v[15]>32)throw Error('經緯繩數量無效。');
   keys[15]=0; // The course count belongs to the plan, not the continuous solver.
  }else{
   point(3);
   if(kind==='row'){point(6);point(9);size(12);size(13);param(14,.35,.2,1.3,.04)}
   else {size(6);size(7);if(kind==='post'){size(8);size(9);param(10,.35,.2,1.3,.04)}else param(8,.35,.2,1.3,.04)}
  }
  items.push({q,keys,index:i});
 }
 const large=total>55||items.some(item=>item.q.kind==='weave');
 function generate(p,high=false,solidWeave=false){
  const out=[];
  for(const {q,keys} of items){
   const v=keys.map(k=>k===0?0:p[k]);
   if(q.kind==='weave')v[15]=q.values[15];
   const mat=Number(q.material==='upholstery'),n=high?(large?12:20):8;
   function append(rings,idx,side,strands=null,stationFractions=null){
    const m=rings[0].length,k=rings.length,verts=rings.flat();
    for(const j of [0,k-1])verts.push([0,1,2].map(a=>rings[j].reduce((s,r)=>s+r[a],0)/m));
    for(const u of verts){u[0]*=X*.01*side;u[1]*=Y*.01;u[2]*=10}
    if(strands){
     const offset=strands.verts.length;
     strands.verts.push(...verts);
     for(const face of grid(m,k))strands.faces.push(face.map(s=>s+offset));
     return;
    }
    const name=q.id+(q.mirror?(side<0?' 左':' 右'):'')+(q.count>1?' '+(idx+1):'');
    const faces=grid(m,k);
    out.push({name,verts,faces:high?faces.map(f=>f.slice()):faces,material:mat,group:q.id,side,kind:q.kind,
     sectionSize:m,sectionCount:k,stationFractions,instance:idx});
   }
   function circle(N,fn){return Array.from({length:N},(_,i)=>fn(2*PI*i/N))}
   function tube(center,width,depth,power,steps,sections,circular=false){
    let last=null;
    return list(steps,t=>{
     const mid=center(t), direction=sub(center(min(1,t+.001)),center(max(0,t-.001)));
     const axis=unit(direction.map((x,i)=>x*units[i]));
     const transported=last&&last.map((x,i)=>x-dot(last,axis)*axis[i]);
     const across=transported&&hypot(...transported)>.04?unit(transported):unit(cross(axis,abs(axis[2])>.9?[0,1,0]:[0,0,1]));
     last=across;
     const up=cross(across,axis);
     const halfW=width(t)*.5*units[circular?2:0],halfH=depth(t)*.5*units[2];
     return circle(sections,u=>mid.map((x,k)=>x+(across[k]*halfW*sp(cos(u),power)+up[k]*halfH*sp(sin(u),power))/units[k]));
    });
   }
   for(let side of (q.mirror?[1,-1]:[1])){
    if(q.kind==='pad'){
     const [x,y,z,w,d,h,b,tilt,lean]=v;
     const rings=list(high?(large?18:27):8,t=>{
      const a=(PI-.10)*(t-.5),q=sp(sin(a),b),r=cos(a)**b;
      return circle(high?(large?36:56):16,u=>{
       const i=sp(cos(u),b)*r,j=sp(sin(u),b)*r;
       return [x+w*i/2,y+d*j/2+lean*q/2,z+h*q/2+tilt*j/2]
      })
     });append(rings,0,side);
    }else if(q.kind==='bow'){
     const [x,y,z,w,d,r,h,power,rise]=v;
     const sweep=clamp(abs(d)/w*3,.02,1.55);
     const capLength=mat ? .045 : 0;
     const fractions=capLength?stations(high?31:11,capLength):list(high?31:11,t=>t);
     const rings=fractions.map(t=>{
      const a=(2*t-1)*sweep,dx=sin(a)/sin(sweep),dy=(1-cos(a))/(1-cos(sweep));
      const nx=d*sin(a)/(1-cos(sweep)),ny=w*.5*cos(a)/sin(sweep),len=hypot(nx,ny);
      const taper=capLength ? .73+.27*roundedEnd(t,capLength) : 1;
      return circle(n,u=>[x+w*.5*dx+taper*r*.5*sp(cos(u),power)*nx/len,y-d*dy+taper*r*.5*sp(cos(u),power)*ny/len,z+rise*dy+taper*h*.5*sp(sin(u),power)]);
     });append(rings,0,side,null,fractions);
    }else if(q.kind==='sweep'){
     const points=[0,3,6,9].map(i=>v.slice(i,i+3));
     const distance=points.slice(1).reduce((s,p,i)=>s+hypot(...sub(p,points[i])),0);
     if(distance<.1)throw Error(q.id+' 的路徑過短。');
     const cap=min(.23,max(v[12],v[13],v[14],v[15])*v[17]/max(1,distance));
     const extent=(a,b,t)=>(a+(b-a)*t)*(cap>0?roundedEnd(t,cap):1);
     const center=t=>{
      const u=1-t,weights=[u**3,3*u*u*t,3*u*t*t,t**3];
      return [0,1,2].map(k=>points.reduce((s,p,i)=>s+weights[i]*p[k],0));
     };
     append(tube(center,t=>extent(v[12],v[14],t),t=>extent(v[13],v[15],t),v[16],high?29:9,n),0,side);
    }else if(q.kind==='weave'){
     const [a,b,c,d]=[0,3,6,9].map(i=>v.slice(i,i+3));
     const edge=(p,q)=>sub(p,q).map((x,i)=>x*units[i]);
     const normal=unit(cross(edge(b,a),edge(c,a))).map((x,i)=>x*units[2]/units[i]);
     const surface=(u,t)=>mix(mix(a,b,u),mix(c,d,u),t).map((x,k)=>x+normal[k]*16*u*(1-u)*t*(1-t)*v[14]);
     if(solidWeave){
      const n=6, verts=[],faces=[];
      for(let y=0;y<n;y++)for(let x=0;x<n;x++){
       const [u,t,z]=surface(x/(n-1),y/(n-1));
       verts.push([u*X*.01*side,t*Y*.01,z*10]);
       if(x&&y){const i=y*n+x;faces.push([i-n-1,i-n,i],[i-n-1,i,i-1]);}
      }
      out.push({name:q.id,verts,faces,material:mat,group:q.id,side,kind:q.kind});
      continue;
     }
     for(let dir=0;dir<2;dir++){
      const count=dir?v[15]:q.count,other=dir?q.count:v[15],diameter=v[12+dir];
      const strand={name:q.id+(dir?' 緯繩':' 經繩'),group:q.id,kind:'weave',side,
       instance:dir,material:mat,verts:[],faces:[],strandCount:count};
      for(let i=0;i<count;i++){
       const coord=i/(count-1);
       const center=t=>{
        const mid=dir?surface(t,coord):surface(coord,t);
        if(!high)return mid;
        const wave=(i%2===dir?1:-1)*.24*min(v[12],v[13])*cos(PI*t*(other-1))*Math.sin(PI*t)**.4;
        return mid.map((x,k)=>x+normal[k]*wave);
       };
       const width=()=>diameter;
       append(tube(center,width,width,1,high?other:4,high?8:5,true),i,side,strand);
      }
      out.push(strand);
     }
    }else for(let i=0;i<q.count;i++){
     let [x,y,z,a,b,c,w,d,t,h,power]=v;
     if(q.kind==='row'){
      const k=i/(q.count-1),mix=j=>v[j]*(1-k)+v[j+3]*k;
      [x,y,z,a,b,c]=[0,1,2,6,7,8].map(mix);w=t=v[12];d=h=v[13];power=v[14];
     }
     const beam=q.kind==='beam',L=hypot(a-x,b-y),R=hypot(L,c-z);
     if(R<.01)throw Error(q.id+' 的路徑過短。');
     if(beam){power=t;t=w;h=d}
     if(!beam&&c-z<.12)c=z+.12;
     const u0=beam&&L>.01?[(b-y)/L,(x-a)/L,0]:[1,0,0];
     const u1=beam&&L>.01?[(a-x)*(c-z)/(R*L),(b-y)*(c-z)/(R*L),-L/R]:[0,1,0];
     const capLength=q.kind==='post'&&mat?clamp(min(t*X*.01,h*Y*.01)/max(1,(c-z)*10)*.53,.014,.12):0;
     const fractions=capLength?stations(high?9:5,capLength,true):list(high?(large?4:7):3,s=>s);
     const rings=fractions.map(s=>{
      const trim=capLength ? .56+.44*roundedEnd(max(.5,s),capLength) : 1;
      const mid=[x+s*(a-x),y+s*(b-y),z+s*(c-z)],width=((1-s)*w+s*t)*trim,depth=((1-s)*d+s*h)*trim;
      return circle(n,u=>mid.map((p,j)=>p+u0[j]*width*.5*sp(cos(u),power)+u1[j]*depth*.5*sp(sin(u),power)));
     });append(rings,i,side,null,fractions);
    }
   }
  }
  normalize(out,X,Y);
  return out;
 }
 return {ranges,initial,block,generate,items};
}
function normalize(parts,X,Y){
 const lo=[Infinity,Infinity,Infinity],hi=lo.map(x=>-x);
 for(const part of parts)for(const v of part.verts)for(let k=0;k<3;k++){lo[k]=min(lo[k],v[k]);hi[k]=max(hi[k],v[k])}
 const ratio=[X,Y,1000].map((x,k)=>x/(hi[k]-lo[k]));
 for(const g of parts)for(const v of g.verts)for(let k=0;k<3;k++)v[k]=(v[k]-(k===2?lo[k]:(lo[k]+hi[k])*.5))*ratio[k]
}
const api={shape,normalize};
if(typeof module==='object'&&module.exports)module.exports=api;else root.AssemblyGraph=api;
})(globalThis);
