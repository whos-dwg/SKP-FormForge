/* Re-upholster a lumpy cushion mesh as a boxed or pillow cushion with welt or seam.
   World millimetres, Z is up. The cushion is read as two height fields over its own plan
   outline, then rebuilt as one closed surface of radial sections, so it cannot self-intersect. */
(function(root,factory){
  if(typeof module==='object'&&module.exports)module.exports=factory(require('./mesh_contact'),require('./workspace'),require('./tube_weave'));
  else root.CushionShape=factory(root.MeshContact,root.CanvasData,root.TubeWeave);
})(globalThis,function(M,Data,Weave){
  'use strict';
  const {add,sub,mul,dot,cross,norm,unit}=M;
  const fail=s=>{throw Error(s)};
  const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
  const half=x=>Math.round(x*2)/2;
  const TYPES={box:'盒型墊',pillow:'枕型墊'};
  const SECTORS=360;

  // Cushions are upholstered meshes. Frames, cords and hard parts are not offered.
  const candidates=recipe=>recipe.parts.filter(p=>p.kind==='mesh'&&(/^soft_/.test(p.id)||p.finish==='linen'||p.finish==='charcoal'||p.finish==='darkgrey'||
    /軟墊|座墊|靠墊|布|皮|upholster|cushion|fabric|leather/i.test((p.material_group||'')+' '+p.name)));

  function weld(p){
    const ids=new Map(),points=[],faces=[];
    const id=p.vertices.map(v=>{
      const w=add(v,p.position),k=w.map(x=>Math.round(x*100)).join();
      if(!ids.has(k)){ids.set(k,points.length);points.push(w)}
      return ids.get(k);
    });
    for(const f of p.faces){const t=f.map(i=>id[i]);if(new Set(t).size===3)faces.push(t)}
    return {points,faces};
  }

  // Principal axes of the surface. w is the thinnest one, u stays as close to world X as it can.
  function axes(points,faces){
    let area=0,mean=[0,0,0];
    const items=faces.map(f=>{
      const [a,b,c]=f.map(i=>points[i]),s=norm(cross(sub(b,a),sub(c,a)))/2,m=mul(add(add(a,b),c),1/3);
      area+=s;mean=add(mean,mul(m,s));return [s,m];
    });
    mean=mul(mean,1/area);
    const C=[[0,0,0],[0,0,0],[0,0,0]];
    for(const [s,m] of items){const d=sub(m,mean);for(let i=0;i<3;i++)for(let j=0;j<3;j++)C[i][j]+=s*d[i]*d[j]/area}
    const V=[[1,0,0],[0,1,0],[0,0,1]];
    for(let sweep=0;sweep<40;sweep++)for(const [p,q] of [[0,1],[0,2],[1,2]]){
      if(Math.abs(C[p][q])<1e-9)continue;
      const t=.5*Math.atan2(2*C[p][q],C[q][q]-C[p][p]),c=Math.cos(t),s=Math.sin(t);
      for(const A of [C,V])for(let k=0;k<3;k++){const x=A[k][p],y=A[k][q];A[k][p]=c*x-s*y;A[k][q]=s*x+c*y}
      for(let k=0;k<3;k++){const x=C[p][k],y=C[q][k];C[p][k]=c*x-s*y;C[q][k]=s*x+c*y}
    }
    const thin=[0,1,2].sort((a,b)=>C[a][a]-C[b][b])[0];
    let w=unit([V[0][thin],V[1][thin],V[2][thin]]);
    if(w[2]<-.3||(Math.abs(w[2])<=.3&&w[1]>0))w=mul(w,-1);
    const x=Math.abs(w[0])<.9?[1,0,0]:[0,1,0],u=unit(sub(x,mul(w,dot(x,w))));
    return {o:mean,u,v:cross(w,u),w,area};
  }

  function mainShell(local,faces){
    const parent=local.map((_,i)=>i),find=i=>{while(parent[i]!==i)i=parent[i]=parent[parent[i]];return i};
    for(const [a,b,c] of faces){parent[find(a)]=find(b);parent[find(b)]=find(c)}
    const size=new Map();let all=0;
    for(const f of faces){
      const [a,b,c]=f.map(i=>local[i]),s=norm(cross(sub(b,a),sub(c,a)))/2,k=find(f[0]);
      size.set(k,(size.get(k)||0)+s);all+=s;
    }
    const best=[...size].sort((a,b)=>b[1]-a[1])[0];
    return {share:best[1]/all,faces:faces.filter(f=>find(f[0])===best[0])};
  }

  // All surface crossings along w at (x, y): lowest, highest and how many separate layers.
  function caster(local,faces){
    const cell=20,grid=new Map();
    for(const f of faces){
      const t=f.map(i=>local[i]),[a,b,c]=t;
      for(let i=Math.floor(Math.min(a[0],b[0],c[0])/cell);i<=Math.floor(Math.max(a[0],b[0],c[0])/cell);i++)
        for(let j=Math.floor(Math.min(a[1],b[1],c[1])/cell);j<=Math.floor(Math.max(a[1],b[1],c[1])/cell);j++){
          const k=i*4096+j;if(!grid.has(k))grid.set(k,[]);grid.get(k).push(t);
        }
    }
    return (x,y)=>{
      const hits=[];
      for(const [a,b,c] of grid.get(Math.floor(x/cell)*4096+Math.floor(y/cell))||[]){
        const d=(b[1]-c[1])*(a[0]-c[0])+(c[0]-b[0])*(a[1]-c[1]);if(d<1e-9&&d>-1e-9)continue;
        const s=((b[1]-c[1])*(x-c[0])+(c[0]-b[0])*(y-c[1]))/d,t=((c[1]-a[1])*(x-c[0])+(a[0]-c[0])*(y-c[1]))/d;
        if(s>-1e-7&&t>-1e-7&&s+t<1+1e-7)hits.push(s*a[2]+t*b[2]+(1-s-t)*c[2]);
      }
      if(!hits.length)return null;
      hits.sort((a,b)=>a-b);
      let layers=1;for(let i=1;i<hits.length;i++)if(hits[i]-hits[i-1]>1)layers++;
      return {lo:hits[0],hi:hits[hits.length-1],layers};
    };
  }

  // Farthest silhouette point in each direction from the middle of the plan view.
  function outline(local,faces,centre){
    const r=new Float64Array(SECTORS),height=new Float64Array(SECTORS),step=2*Math.PI/SECTORS,seen=new Set();
    for(const f of faces)for(let k=0;k<3;k++){
      const a=f[k],b=f[(k+1)%3],key=a<b?a*1e7+b:b*1e7+a;if(seen.has(key))continue;seen.add(key);
      const p=local[a],q=local[b],px=p[0]-centre[0],py=p[1]-centre[1],qx=q[0]-centre[0],qy=q[1]-centre[1];
      const t0=Math.atan2(py,px);let d=Math.atan2(qy,qx)-t0;
      if(d>Math.PI)d-=2*Math.PI;if(d<-Math.PI)d+=2*Math.PI;
      const from=Math.ceil(Math.min(t0,t0+d)/step),to=Math.floor(Math.max(t0,t0+d)/step);
      for(let i=from;i<=to;i++){
        const c=Math.cos(i*step),s=Math.sin(i*step),ex=qx-px,ey=qy-py,det=c*ey-s*ex;if(Math.abs(det)<1e-12)continue;
        const m=(px*s-py*c)/det;if(m<-1e-6||m>1+1e-6)continue;
        const dist=(px*ey-py*ex)/det,n=((i%SECTORS)+SECTORS)%SECTORS;
        if(dist>r[n]){r[n]=dist;height[n]=p[2]+(q[2]-p[2])*m}
      }
    }
    return {r,height};
  }
  const around=(a,i)=>a[((i%a.length)+a.length)%a.length];
  const blur=(a,rounds)=>{let out=Array.from(a);for(let k=0;k<rounds;k++)out=out.map((v,i)=>(around(out,i-1)+2*v+around(out,i+1))/4);return out};

  // Read the cushion and decide whether it can honestly be rebuilt.
  function analyse(p){
    if(p.kind!=='mesh')fail('只能整形網格軟墊。');
    if(p.rotation.some(x=>x!==0))fail('請先套用零件旋轉再整形。');
    if(Object.keys(p.pbr_textures||{}).length)fail('這件軟墊帶有外部貼圖圖集，重建網格會讓貼圖錯位，保留原形。');
    const {points,faces}=weld(p);
    if(faces.length<80)fail('面數太少，輪廓不可靠，保留原形。');
    const frame=axes(points,faces),{o,u,v,w}=frame;
    const local=points.map(q=>{const d=sub(q,o);return [dot(d,u),dot(d,v),dot(d,w)]});
    const shell=mainShell(local,faces);
    if(shell.share<.85)fail('網格分成多塊，最大的一塊只占 '+Math.round(100*shell.share)+'%，保留原形。');
    const used=shell.faces.flat(),ext=k=>used.reduce((r,i)=>[Math.min(r[0],local[i][k]),Math.max(r[1],local[i][k])],[Infinity,-Infinity]);
    const U=ext(0),Vx=ext(1),centre=[(U[0]+U[1])/2,(Vx[0]+Vx[1])/2],size=[U[1]-U[0],Vx[1]-Vx[0]];
    const cast=caster(local,shell.faces),rim=outline(local,shell.faces,centre);
    if(rim.r.some(r=>r<=0))fail('平面輪廓有缺口，輪廓不可靠，保留原形。');
    // The plan view must be one solid star: no holes, notches or second layers.
    let inside=0,hit=0,layered=0,thick=[];
    const n=48;
    for(let i=0;i<n;i++)for(let j=0;j<n;j++){
      const x=U[0]+size[0]*(i+.5)/n,y=Vx[0]+size[1]*(j+.5)/n;
      const t=Math.atan2(y-centre[1],x-centre[0]),r=rim.r[((Math.round(t/(2*Math.PI)*SECTORS)%SECTORS)+SECTORS)%SECTORS];
      if(Math.hypot(x-centre[0],y-centre[1])>.93*r)continue;
      inside++;const h=cast(x,y);if(!h)continue;
      hit++;thick.push(h.hi-h.lo);if(h.layers>2)layered++;
    }
    if(!inside||hit/inside<.95)fail('平面輪廓內有缺口或凹陷（覆蓋 '+Math.round(100*hit/(inside||1))+'%），輪廓不可靠，保留原形。');
    if(layered/hit>.12)fail('厚度方向有多層或內折面（'+Math.round(100*layered/hit)+'%），不是單一軟墊，保留原形。');
    const flat=thick.filter(t=>t<2).length/thick.length;
    if(flat>.08)fail('平面內 '+Math.round(100*flat)+'% 的位置只有單層面（缺底面或破洞），輪廓不可靠，保留原形。');
    thick.sort((a,b)=>a-b);
    const T=thick[Math.floor(.75*thick.length)],deep=thick[Math.floor(.97*thick.length)],least=Math.min(...size);
    if(T<28||T<.07*least)fail('厚度約 '+Math.round(T)+' mm，太薄，整形後會失真，保留原形。');
    if(T>.85*least)fail('厚度接近寬度，不是扁平軟墊，保留原形。');
    return {points,faces:shell.faces,local,frame,centre,size,cast,rim,thickness:T,deep};
  }

  // What a boxed cushion stands on (a plane through the underside round its edge) and how high
  // its middle is. Both come from the source, so changing the side band moves neither.
  function levels(a){
    const {cast,centre,rim}=a,under=[],middle=[];
    for(let i=0;i<SECTORS;i+=4){
      const c=Math.cos(2*Math.PI*i/SECTORS),s=Math.sin(2*Math.PI*i/SECTORS),r=rim.r[i]-Math.min(.45*a.thickness,.3*rim.r[i]);
      const h=cast(centre[0]+c*r,centre[1]+s*r);if(h)under.push([c*r,s*r,h.lo]);
      for(const q of [.05,.15]){const m=cast(centre[0]+c*rim.r[i]*q,centre[1]+s*rim.r[i]*q);if(m)middle.push(m.hi)}
    }
    middle.sort((x,y)=>x-y);
    return {under:solve(under,(x,y)=>[1,x,y]),top:middle[middle.length>>1]};
  }

  // Defaults come from this cushion's own thickness.
  function defaults(a,type){
    const T=a.thickness,sorted=[],m=a.rim;
    for(let i=0;i<SECTORS;i+=4){
      const c=Math.cos(2*Math.PI*i/SECTORS),s=Math.sin(2*Math.PI*i/SECTORS),r=m.r[i]-Math.min(.45*T,.3*m.r[i]);
      const h=a.cast(a.centre[0]+c*r,a.centre[1]+s*r);if(h)sorted.push(h.hi-h.lo);
    }
    sorted.sort((x,y)=>x-y);
    const edge=sorted[sorted.length>>1]||T;
    if(type==='box'){
      const {under,top}=levels(a),depth=half(edge);
      return {radius:half(clamp(.1*T,5,16)),depth,bulge:half(clamp(top-under(0,0)-depth,0,200)),piping:half(clamp(.085*T,5,10))};
    }
    return {radius:half(clamp(.12*Math.min(...a.size)/3,6,24)),depth:half(a.deep),piping:half(clamp(.04*T,4,7))};
  }
  // Unless chosen, the bulge takes up whatever the side band gives or takes.
  const linked=(base,depth)=>clamp(base.depth+base.bulge-depth,0,200);
  function options(a,type,given={}){
    const base=defaults(a,type),o={...base,...given};
    if(type==='box'&&given.bulge===undefined)o.bulge=linked(base,o.depth);
    for(const k of Object.keys(base))if(!Number.isFinite(o[k]))fail('整形參數必須是數字。');
    const least=type==='pillow'?6:0;
    if(o.radius<least||o.radius>80)fail((type==='pillow'?'轉角半徑':'圓角半徑')+'需在 '+least+' 至 80 mm。');
    if(o.depth<10||o.depth>400)fail((type==='box'?'側帶高度':'鼓起厚度')+'需在 10 至 400 mm。');
    if(type==='box'&&!(o.bulge>=0&&o.bulge<=200))fail('中央鼓起需在 0 至 200 mm。');
    if(o.piping<0||o.piping>20||(o.piping>0&&o.piping<3))fail('滾邊直徑需為 0（無），或 3 至 20 mm。');
    return o;
  }

  // Extend the two sides past a rounded corner and fillet the meeting point with the given radius.
  function sharpen(ring,radius,size){
    const n=ring.length,len=ring.map((p,i)=>norm(sub(around(ring,i+1),p))),total=len.reduce((a,b)=>a+b,0);
    const reach=.17*Math.min(...size);
    const walk=(i,dir,dist)=>{let k=i;for(let d=0;d<dist;k+=dir)d+=around(len,dir>0?k:k-1);return k};
    let out=ring.map(p=>p.slice());
    const corners=[[1,1],[-1,1],[-1,-1],[1,-1]].map(([a,b])=>ring.reduce((best,p,i)=>{
      const s=a*p[0]/size[0]+b*p[1]/size[1];return s>best[0]?[s,i]:best},[-Infinity,0])[1]);
    for(const i of corners){
      const a=walk(i,-1,reach),b=walk(i,1,reach),A=around(ring,a),B=around(ring,b);
      const tan=(k,dir)=>unit(sub(around(ring,walk(k,dir,reach*.6)),around(ring,k)));
      // Tangents point from the side toward the corner.
      const da=mul(tan(a,-1),-1),db=mul(tan(b,1),-1),det=da[0]*db[1]-da[1]*db[0];
      const turn=Math.acos(clamp(-dot(da,db),-1,1));
      if(Math.abs(det)<.5||turn<.9||turn>2.3)continue;
      const s=((B[0]-A[0])*db[1]-(B[1]-A[1])*db[0])/det,I=[A[0]+da[0]*s,A[1]+da[1]*s,0];
      if(s<=0||norm(sub(I,around(ring,i)))>reach*.7||Math.abs(I[0])>size[0]/2||Math.abs(I[1])>size[1]/2)continue;
      const la=norm(sub(I,A)),lb=norm(sub(I,B)),ua=unit(sub(A,I)),ub=unit(sub(B,I));
      const open=Math.acos(clamp(dot(ua,ub),-1,1)),t=Math.min(radius/Math.tan(open/2),.8*la,.8*lb);
      const P=add(I,mul(ua,t)),Q=add(I,mul(ub,t)),path=[A,P];
      for(let k=1;k<8;k++){const q=k/8;path.push(add(add(mul(P,(1-q)**2),mul(I,2*q*(1-q))),mul(Q,q*q)))}
      path.push(Q,B);
      const span=(b-a+2*n)%n;
      for(let k=1;k<span;k++){
        const at=[0];for(let j=1;j<path.length;j++)at.push(at[j-1]+norm(sub(path[j],path[j-1])));
        const want=k/span*at.at(-1);let j=1;while(j<at.length-1&&at[j]<want)j++;
        const f=(want-at[j-1])/(at[j]-at[j-1]||1);
        out[(a+k+n)%n]=add(path[j-1],mul(sub(path[j],path[j-1]),f));
      }
    }
    return {ring:out,total};
  }

  // Ring samples spaced by length and turning, so corners never fold faces sharply.
  function stations(ring,count){
    const n=ring.length,dir=ring.map((p,i)=>unit(sub(around(ring,i+1),p)));
    const total=ring.reduce((s,p,i)=>s+norm(sub(around(ring,i+1),p)),0);
    const weight=ring.map((p,i)=>{
      const turn=Math.acos(clamp(dot(dir[i],around(dir,i-1)),-1,1));
      return norm(sub(around(ring,i+1),p))/total+turn/(2*Math.PI)*.8;
    });
    const sum=weight.reduce((a,b)=>a+b,0),out=[];
    let i=0,before=0;
    for(let k=0;k<count;k++){
      const want=sum*k/count;
      while(before+weight[i]<want){before+=weight[i];i++}
      out.push(add(ring[i],mul(sub(around(ring,i+1),ring[i]),(want-before)/weight[i])));
    }
    return out;
  }

  const lengths=p=>{const at=[0];for(let i=1;i<p.length;i++)at.push(at[i-1]+Math.hypot(p[i][0]-p[i-1][0],p[i][1]-p[i-1][1]));return at};
  function sample(p,n,spacing=q=>q){
    const at=lengths(p),total=at.at(-1);let j=1;
    return Array.from({length:n+1},(_,i)=>{
      const want=spacing(i/n)*total;while(j<at.length-1&&at[j]<want)j++;
      const f=(want-at[j-1])/(at[j]-at[j-1]||1);
      return [p[j-1][0]+(p[j][0]-p[j-1][0])*f,p[j-1][1]+(p[j][1]-p[j-1][1])*f];
    });
  }
  // Where a section leaves the welt circle, searching from one end of the run.
  function cut(path,c,r,from,to,step){
    for(let i=from;i!==to;i+=step){
      const a=path[i],b=path[i+step];if(Math.hypot(b[0]-c[0],b[1]-c[1])>r)continue;
      let lo=0,hi=1;
      for(let k=0;k<30;k++){const m=(lo+hi)/2;if(Math.hypot(a[0]+(b[0]-a[0])*m-c[0],a[1]+(b[1]-a[1])*m-c[1])>r)lo=m;else hi=m}
      return {i,point:[a[0]+(b[0]-a[0])*hi,a[1]+(b[1]-a[1])*hi]};
    }
    return null;
  }
  const WELT=11;
  // The welt bead from entry to exit, going round the outside (clockwise in s right, w up).
  function bead(c,r,entry,exit){
    const a=Math.atan2(entry[1]-c[1],entry[0]-c[0]);let b=Math.atan2(exit[1]-c[1],exit[0]-c[0]);
    while(b>a)b-=2*Math.PI;
    return Array.from({length:WELT+1},(_,i)=>{const t=a+(b-a)*i/WELT;return [c[0]+r*Math.cos(t),c[1]+r*Math.sin(t)]});
  }
  const arc=(cs,cw,r,from,to,n)=>Array.from({length:n+1},(_,i)=>{const t=from+(to-from)*i/n;return [cs+r*Math.cos(t),cw+r*Math.sin(t)]});

  const CAP=18,BAND=5,FILLET=4,edgeward=q=>1-(1-q)**1.7,middleward=q=>q**1.7;

  // How far the welt pushes the outline in so that it stays inside the source.
  const lipOf=(type,o)=>o.piping?o.piping/2*(type==='box'?.3:1):0;
  // A panel curving into a seam: quadratic from a to b with the corner of the box as control.
  const bend=(a,c,b,n=12)=>Array.from({length:n+1},(_,i)=>{const q=i/n;return [(1-q)**2*a[0]+2*q*(1-q)*c[0]+q*q*b[0],(1-q)**2*a[1]+2*q*(1-q)*c[1]+q*q*b[1]]});

  // One radial section from the top centre to the bottom centre as [s, w] pairs.
  // A welt is a bead centred on the seam point, so the panels meet it square and its
  // roots come out as two clean rings.
  function section(type,o,edge,top,bottom,seam){
    const r=o.piping/2,dense=48;
    // Top and bottom centre parts, both listed from the seam end towards the other end.
    const bead2=(head,tail,c,count)=>{
      const a=cut(head,c,r,0,head.length-1,1),b=cut(tail,c,r,tail.length-1,0,-1);
      if(!a||!b)fail('滾邊直徑對這件軟墊太大。');
      return {head:[...head.slice(0,a.i+1),a.point],arc:bead(c,r,a.point,b.point),tail:[b.point,...tail.slice(b.i)]};
    };
    if(type==='pillow'){
      const up=Array.from({length:dense+1},(_,i)=>{const q=edgeward(i/dense);return [edge*q,top(q)]});
      const down=Array.from({length:dense+1},(_,i)=>{const q=edgeward(1-i/dense);return [edge*q,bottom(q)]});
      up[dense]=down[0]=[edge,seam];
      if(!r)return [...sample(up,CAP+4,edgeward),...sample(down,CAP+4,middleward).slice(1)];
      const w=bead2(up,down,[edge,seam]);
      return [...sample(w.head,CAP,edgeward),...w.arc.slice(1),...sample(w.tail,CAP,middleward).slice(1)];
    }
    const zt=top(1),zb=bottom(1),R=Math.min(o.radius,.4*(zt-zb),.3*edge);
    if(r>.22*(zt-zb))fail('滾邊直徑對側帶高度太大。');
    const reach=R+2*r,flat=edge-(r?.7*r+reach:R);
    const cap=f=>Array.from({length:dense+1},(_,i)=>[flat*i/dense,f(flat*i/dense/edge)]);
    const up=cap(top),down=cap(bottom).reverse(),za=up[dense][1],zu=down[0][1];
    if(!r){
      const high=arc(flat,za-R,R,Math.PI/2,0,FILLET),low=arc(flat,zu+R,R,0,-Math.PI/2,FILLET);
      return [...sample(up,CAP,edgeward),...high.slice(1),...sample([high.at(-1),low[0]],BAND+3).slice(1),...low.slice(1),...sample(down,CAP,middleward).slice(1)];
    }
    // The bead sits just inside the corner and both panels fold down into it.
    const x=edge-.7*r,S=[x,zt-1.1*r],Q=[x,zb+1.1*r],inner=x-.6*r;
    const over=[...up,...bend([flat,za],[inner,zt],S,24).slice(1)];
    const side=[...bend(S,[edge,zt-.5*r],[edge,zt-reach],24),...sample([[edge,zt-reach],[edge,zb+reach]],24).slice(1),...bend([edge,zb+reach],[edge,zb+.5*r],Q,24).slice(1)];
    const under=[...bend(Q,[inner,zb],[flat,zu],24),...down.slice(1)];
    const high=bead2(over,side,S);
    const low=bead2(high.tail,under,Q);
    return [...sample(high.head,CAP,edgeward),...high.arc.slice(1),...sample(low.head,BAND).slice(1),
      ...low.arc.slice(1),...sample(low.tail,CAP,middleward).slice(1)];
  }

  // Least-squares surface through [x, y, value] samples, on the given terms.
  function solve(samples,basis){
    const n=basis(0,0).length,A=Array.from({length:n},()=>Array(n+1).fill(0));
    for(const [x,y,v] of samples){const b=basis(x,y);for(let i=0;i<n;i++){for(let j=0;j<n;j++)A[i][j]+=b[i]*b[j];A[i][n]+=b[i]*v}}
    for(let i=0;i<n;i++)for(let k=i+1;k<n;k++){const m=A[k][i]/A[i][i];for(let j=i;j<=n;j++)A[k][j]-=m*A[i][j]}
    const c=Array(n).fill(0);
    for(let i=n-1;i>=0;i--)c[i]=(A[i][n]-c.reduce((s,v,j)=>j>i?s+A[i][j]*v:s,0))/A[i][i];
    return (x,y)=>basis(x,y).reduce((s,v,i)=>s+v*c[i],0);
  }
  const fit=samples=>solve(samples,(x,y)=>[1,x,y,x*x,x*y,y*y]);
  // An inflated membrane pinned along the outline: 0 at the seam, 1 at the fullest point.
  function membrane(ring){
    const N=64,b=M.bounds(ring),span=Math.max(b.hi[0]-b.lo[0],b.hi[1]-b.lo[1])/(N-2),x0=b.lo[0]-span,y0=b.lo[1]-span;
    const W=Math.ceil((b.hi[0]-x0)/span)+2,H=Math.ceil((b.hi[1]-y0)/span)+2,inside=new Uint8Array(W*H),h=new Float64Array(W*H);
    for(let j=0;j<H;j++){
      const y=y0+j*span,xs=[];
      ring.forEach((p,i)=>{const q=around(ring,i+1);if((p[1]>y)!==(q[1]>y))xs.push(p[0]+(q[0]-p[0])*(y-p[1])/(q[1]-p[1]))});
      xs.sort((a,b)=>a-b);
      for(let i=0;i<W;i++){const x=x0+i*span;inside[j*W+i]=xs.filter(v=>v<x).length%2}
    }
    for(let it=0;it<400;it++)for(let j=1;j<H-1;j++)for(let i=1;i<W-1;i++){
      const k=j*W+i;if(!inside[k])continue;
      h[k]+=1.85*((h[k-1]+h[k+1]+h[k-W]+h[k+W]+1)/4-h[k]);
    }
    const top=h.reduce((a,b)=>Math.max(a,b),0);
    return (x,y)=>{
      const u=clamp((x-x0)/span,0,W-1.001),v=clamp((y-y0)/span,0,H-1.001),i=Math.floor(u),j=Math.floor(v),a=u-i,c=v-j,k=j*W+i;
      return ((h[k]*(1-a)+h[k+1]*a)*(1-c)+(h[k+W]*(1-a)+h[k+W+1]*a)*c)/top;
    };
  }

  // The new closed surface in world millimetres.
  function surface(a,type,o){
    const {frame,centre,cast,rim}=a,lip=lipOf(type,o);
    const smooth=blur(rim.r,4),polar=smooth.map((r,i)=>{const t=2*Math.PI*i/SECTORS;return [r*Math.cos(t),r*Math.sin(t),0]});
    const boxed=type==='pillow'?sharpen(polar,o.radius,a.size).ring:polar;
    const ring=stations(boxed,150),count=ring.length;
    const dirs=ring.map(p=>unit(p)),far=ring.map(p=>norm(p));
    let sections;
    if(type==='box'){
      // The underside stays where the source had it; round the edge it runs true to the support
      // plane, and the top starts one band height above and swells to the middle.
      const J=14,reach=far.map(f=>Math.max(.55,1-.5*a.thickness/f)),bot=[];
      for(let i=0;i<count;i++){
        bot.push([]);
        for(let j=0;j<=J;j++){
          let q=reach[i]*j/J,h=null;
          for(;!h&&q>=0;q-=.05)h=cast(centre[0]+dirs[i][0]*far[i]*q,centre[1]+dirs[i][1]*far[i]*q);
          h=h||cast(centre[0],centre[1]);
          if(!h)fail('軟墊中心沒有表面，保留原形。');
          bot[i].push(h.lo);
        }
      }
      let Bot=bot;
      for(let k=0;k<14;k++){
        Bot=Bot.map((row,i)=>row.map((v,j)=>j?(2*v+around(Bot,i-1)[j]+around(Bot,i+1)[j]+row[Math.min(J,j+1)]+row[j-1])/6:v));
        const mid=Bot.reduce((s,row)=>s+row[1],0)/count;
        for(const row of Bot)row[0]=mid;
      }
      const {under}=levels(a),full=membrane(boxed.map(p=>mul(unit(p),norm(p)-lip))),most=full(0,0);
      sections=far.map((f,i)=>{
        const edge=f-lip,point=q=>[dirs[i][0]*edge*q,dirs[i][1]*edge*q];
        const field=q=>{const x=clamp(q/reach[i],0,1)*J,j=Math.min(J-1,Math.floor(x));return Bot[i][j]+(Bot[i][j+1]-Bot[i][j])*(x-j)};
        const top=q=>{const [x,y]=point(q);return under(x,y)+o.depth+(q<1?o.bulge*clamp(full(x,y)/most,0,1)**.7:0)};
        const bottom=q=>{const x=clamp((q-.6)/.4,0,1),t=x*x*(3-2*x),[u,v]=point(q);return Math.min(field(q)*(1-t)+under(u,v)*t,top(q)-8)};
        return section(type,o,edge,top,bottom);
      });
    }else{
      // Pillow: the source's broad lean and fullness, inflated from a seam round the outline.
      const thick=[],mids=[],scale=[a.size[0]/2,a.size[1]/2];
      for(let i=0;i<count;i+=3)for(const q of [0,.2,.35,.5,.62,.72]){
        if(!q&&i)continue;
        const x=dirs[i][0]*far[i]*q,y=dirs[i][1]*far[i]*q,h=cast(centre[0]+x,centre[1]+y);
        if(!h)continue;
        thick.push([x/scale[0],y/scale[1],h.hi-h.lo]);mids.push([x/scale[0],y/scale[1],(h.hi+h.lo)/2]);
      }
      const T=fit(thick),Mid=fit(mids),full=membrane(boxed.map(p=>mul(unit(p),norm(p)-lip)));
      const inner=thick.map(([x,y])=>T(x,y)),most=Math.max(...inner),least=.6*most;
      sections=far.map((f,i)=>{
        const edge=f-lip,point=q=>[dirs[i][0]*edge*q,dirs[i][1]*edge*q];
        const m=q=>{const [x,y]=point(q);return Mid(x/scale[0],y/scale[1])};
        const t=q=>{const [x,y]=point(q);return clamp(T(x/scale[0],y/scale[1]),least,most)/most*o.depth*Math.max(0,full(x,y))**.4};
        const low=q=>q>=1?0:t(q);
        return section(type,o,edge,q=>m(q)+low(q)/2,q=>m(q)-low(q)/2,m(1));
      });
    }
    // Widen the welt where the section plane cuts the outline at a slant.
    const slant=ring.map((p,i)=>{
      const tangent=unit(sub(around(ring,i+1),around(ring,i-1))),out=[tangent[1],-tangent[0],0];
      return 1/clamp(Math.abs(dot(out,dirs[i])),.65,1);
    });
    const L=sections[0].length,vertices=[],world=(x,y,z)=>add(add(add(frame.o,mul(frame.u,x)),mul(frame.v,y)),mul(frame.w,z));
    const mean=j=>sections.reduce((s,p)=>s+p[j][1],0)/count;
    vertices.push(world(centre[0],centre[1],mean(0)));
    sections.forEach((s,i)=>{
      const edge=far[i]-lip,zone=Math.min(.45*edge,3*o.radius+2*o.piping+10);
      for(let j=1;j<L-1;j++){
        const d=edge-s[j][0],x=edge-d*(1+(slant[i]-1)*clamp(1-d/zone,0,1));
        vertices.push(world(centre[0]+dirs[i][0]*x,centre[1]+dirs[i][1]*x,s[j][1]));
      }
    });
    vertices.push(world(centre[0],centre[1],mean(L-1)));
    const id=(i,j)=>j===0?0:j===L-1?vertices.length-1:1+(i%count)*(L-2)+j-1,faces=[];
    const push=f=>{if(new Set(f).size===3)faces.push(f)};
    for(let i=0;i<count;i++)for(let j=0;j<L-1;j++){
      const p=id(i,j),q=id(i,j+1),r=id(i+1,j+1),s=id(i+1,j),d=(x,y)=>norm(sub(vertices[x],vertices[y]));
      if(j===0){push([p,q,r]);continue}
      if(j===L-2){push([p,q,s]);continue}
      if(d(p,r)<=d(q,s)){push([p,q,r]);push([p,r,s])}else{push([p,q,s]);push([q,r,s])}
    }
    let volume=0;
    for(const f of faces){const [x,y,z]=f.map(i=>sub(vertices[i],frame.o));volume+=dot(x,cross(y,z))/6}
    if(volume<0)for(const f of faces)[f[1],f[2]]=[f[2],f[1]];
    return {vertices,faces,count,rows:L};
  }

  // SketchUp draws an edge where neighbouring faces differ sharply. Make every welt root a
  // whole ring (deepen its few soft spots) and relax any other stray sharp edge.
  function polish(vertices,faces,count,L){
    const edges=new Map(),near=vertices.map(()=>new Set());
    faces.forEach((f,i)=>{for(let k=0;k<3;k++){
      const a=f[k],b=f[(k+1)%3],key=a<b?a+'_'+b:b+'_'+a;
      if(!edges.has(key))edges.set(key,{a,b,faces:[]});edges.get(key).faces.push(i);near[a].add(b);near[b].add(a);
    }});
    const row=i=>i>0&&i<vertices.length-1?(i-1)%(L-2)+1:-1;
    const list=[...edges.values()].map(e=>({...e,row:row(e.a)===row(e.b)?row(e.a):-1}));
    const normal=f=>{const [a,b,c]=faces[f].map(i=>vertices[i]);return unit(cross(sub(b,a),sub(c,a)))};
    let roots=null;
    for(let pass=0;pass<150;pass++){
      const n=faces.map((_,i)=>normal(i)),cos=e=>dot(n[e.faces[0]],n[e.faces[1]]),sharp=e=>cos(e)<=.55;
      if(!roots){
        const hard=new Map();
        for(const e of list)if(e.row>0&&sharp(e))hard.set(e.row,(hard.get(e.row)||0)+1);
        roots=new Set([...hard].filter(([,k])=>k>.5*count).map(([j])=>j));
      }
      // A root that will not close into a whole ring is smoothed away instead.
      if(pass===45)for(const e of list)if(roots.has(e.row)&&cos(e)>.5)roots.delete(e.row);
      let changed=false;
      const moved=new Set();
      for(const e of list){
        if(roots.has(e.row)){
          if(cos(e)<=.45)continue;
          // A concave root sharpens by going deeper, a convex one by standing prouder.
          const far=faces[e.faces[1]].find(i=>i!==e.a&&i!==e.b);
          const way=mul(unit(add(n[e.faces[0]],n[e.faces[1]])),dot(n[e.faces[0]],sub(vertices[far],vertices[e.a]))>0?1:-1);
          for(const i of [e.a,e.b])if(!moved.has(i)){moved.add(i);vertices[i]=add(vertices[i],mul(way,-.15))}
        }else{
          if(!sharp(e))continue;
          for(const i of [e.a,e.b])if(!moved.has(i)&&!roots.has(row(i))){
            moved.add(i);let sum=[0,0,0];for(const j of near[i])sum=add(sum,vertices[j]);
            vertices[i]=add(vertices[i],mul(sub(mul(sum,1/near[i].size),vertices[i]),.3));
          }
        }
        changed=true;
      }
      if(!changed&&pass>45)break;
    }
  }

  const box=vs=>M.bounds(vs);
  // A pillow keeps the source's world box; a boxed cushion keeps its plan, support and middle height.
  function shape(p,type,given={}){
    if(!Object.hasOwn(TYPES,type))fail('未知的軟墊型式。');
    const a=analyse(p),o=options(a,type,given),base=defaults(a,type);
    const source=box(a.faces.flat().map(i=>a.points[i]));
    const standard=surface(a,type,base),made=Object.keys(base).every(k=>o[k]===base[k])?standard:surface(a,type,o);
    const from=box(standard.vertices),w=a.frame.w.map(Math.abs);
    const thick=type==='box'?w.indexOf(Math.max(...w)):-1;
    const scale=[0,1,2].map(k=>k===thick?1:(source.hi[k]-source.lo[k])/(from.hi[k]-from.lo[k]));
    if(scale.some(s=>!(s>.8&&s<1.25)))fail('整形結果和原外形相差超過兩成，輪廓不可靠，保留原形。');
    const world=made.vertices.map(v=>v.map((x,k)=>k===thick?x:source.lo[k]+(x-from.lo[k])*scale[k]));
    // Clean the edges on the final proportions; the fit above changes face angles.
    const target=box(world);
    polish(world,made.faces,made.count,made.rows);
    const now=box(world),position=mul(add(target.lo,target.hi),.5);
    const fitted=world.map(v=>v.map((x,k)=>target.lo[k]+(x-now.lo[k])*(target.hi[k]-target.lo[k])/(now.hi[k]-now.lo[k])));
    const {uvs,...rest}=p;
    const q={...rest,position,vertices:fitted.map(v=>sub(v,position)),faces:made.faces};
    if(stray(q).loose)fail('這組數值會讓整形後出現零碎銳邊，請調整圓角或滾邊，或保留原形。');
    return q;
  }

  // Edges SketchUp would draw (face normals dot <= 0.5) that are not part of one closed welt ring.
  function stray(p){
    const {points,faces}=weld(p),edges=new Map();
    const normal=faces.map(([a,b,c])=>unit(cross(sub(points[b],points[a]),sub(points[c],points[a]))));
    faces.forEach((f,i)=>{for(let k=0;k<3;k++){
      const a=f[k],b=f[(k+1)%3],key=a<b?a+'_'+b:b+'_'+a;
      if(!edges.has(key))edges.set(key,{a,b,faces:[]});edges.get(key).faces.push(i);
    }});
    const hard=[...edges.values()].filter(e=>e.faces.length!==2||dot(normal[e.faces[0]],normal[e.faces[1]])<=.5);
    const at=new Map();
    for(const e of hard)for(const v of [e.a,e.b]){if(!at.has(v))at.set(v,[]);at.get(v).push(e)}
    const seen=new Set(),all=box(points),around=all.hi.map((x,k)=>x-all.lo[k]).sort((a,b)=>b-a);
    let loose=0,rings=0;
    for(const start of hard){
      if(seen.has(start))continue;
      const group=[start],queue=[start];seen.add(start);let cycle=true;
      while(queue.length){
        const e=queue.pop();
        for(const v of [e.a,e.b]){
          if(at.get(v).length!==2)cycle=false;
          for(const n of at.get(v))if(!seen.has(n)){seen.add(n);group.push(n);queue.push(n)}
        }
      }
      // A welt ring is closed, unbranched and runs round the whole cushion.
      const length=group.reduce((s,e)=>s+norm(sub(points[e.a],points[e.b])),0);
      if(cycle&&length>2*around[1])rings++;else loose+=group.length;
    }
    return {loose,rings,open:[...edges.values()].filter(e=>e.faces.length!==2).length};
  }

  // Highest point of a cushion straight above or below (x, y), or -Infinity.
  function heights(p){
    const local=p.vertices.map(v=>add(v,p.position)),cast=caster(local,p.faces);
    return (x,y)=>cast(x,y)?.hi??-Infinity;
  }
  // Lowest daylight between the underside of one cushion and the top of another.
  function gap(upper,lower){
    const top=heights(lower);
    return upper.vertices.reduce((least,v)=>{const [x,y,z]=add(v,upper.position);return Math.min(least,z-top(x,y))},Infinity);
  }

  // Where the upper cushion now sinks deeper than it used to, raise its underside smoothly,
  // column by column across the width.
  function lift(upper,lower,limit){
    const top=heights(lower),cell=30,world=upper.vertices.map(v=>add(v,upper.position));
    const b=box(world),mid=b.lo[2]+.4*(b.hi[2]-b.lo[2]),column=v=>Math.round((v[0]-b.lo[0])/cell);
    const need=Array(column([b.hi[0]])+1).fill(0);
    for(const v of world){
      const d=top(v[0],v[1])+limit-v[2],k=column(v);
      if(v[2]<mid&&d>0)need[k]=Math.max(need[k],d);
    }
    if(!need.some(x=>x))return upper;
    const wide=need.map((_,k)=>Math.max(need[k-1]??0,need[k],need[k+1]??0));
    const soft=wide.map((v,k)=>((wide[k-1]??v)+2*v+(wide[k+1]??v))/4);
    const at=x=>{const q=clamp((x-b.lo[0])/cell,0,soft.length-1),i=Math.min(soft.length-2,Math.floor(q));return soft[i]+(soft[i+1]-soft[i])*(q-i)};
    const moved=world.map(([x,y,z])=>{
      const t=clamp((mid-z)/(mid-b.lo[2]),0,1);
      return [x,y,z+Math.min(at(x),.6*(mid-b.lo[2]))*t*t*(3-2*t)];
    });
    const n=box(moved),position=mul(add(n.lo,n.hi),.5);
    return {...upper,position,vertices:moved.map(v=>sub(v,position))};
  }

  // choices: {part id: {type:'box'|'pillow'|'keep', radius, depth, piping}}. Refused parts keep their form.
  function apply(recipe,root_transform,choices){
    if(root_transform&&root_transform.some((v,i)=>Math.abs(v-(i%5===0?1:0))>1e-8))fail('請先套用轉正後的模型再整形。');
    const ids=[],notes=[];
    let parts=recipe.parts.map(p=>{
      const c=choices[p.id];
      if(!c||c.type==='keep')return p;
      const {type,...given}=c;
      try{const q=shape(p,type,given);ids.push(p.id);return q}
      catch(e){notes.push(p.name+'：'+e.message);return p}
    });
    if(!ids.length)fail(notes.join(' ')||'請先為軟墊選擇盒型墊或枕型墊。');
    // Cushions that rested on one another keep touching.
    const soft=candidates(recipe),height=p=>p.position[2];
    for(const upper of soft)for(const lower of soft){
      if(upper===lower||height(upper)<=height(lower)||!(ids.includes(upper.id)||ids.includes(lower.id)))continue;
      if(!(gap(upper,lower)<=1))continue;
      const i=parts.findIndex(p=>p.id===upper.id),low=parts.find(p=>p.id===lower.id);
      parts[i]=lift(parts[i],low,Math.min(0,gap(upper,lower))-2);
      if(gap(parts[i],low)>0)parts[i]=Weave.rest(parts[i],low);
    }
    const r=Data.validate({...recipe,parts},root_transform);
    return {...r,ids,warnings:notes};
  }
  return {TYPES,candidates,analyse,defaults:(p,type)=>defaults(analyse(p),type),linked,shape,apply,stray,gap};
});
