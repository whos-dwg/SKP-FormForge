/* Clean tube frames and cord weaving from a few control points. World millimetres,
   front is -Y, Z is up. A path is one half; the other half mirrors across x = 0. */
(function(root,factory){
  if(typeof module==='object'&&module.exports)module.exports=factory(require('./model_viewport').geometry,require('./mesh_contact'),require('./tube_trace'),require('./soft_body'),require('./workspace'));
  else root.TubeWeave=factory(root.FurnitureGeometry,root.MeshContact,root.TubeTrace,root.SoftBody,root.CanvasData);
})(globalThis,function(G,M,T,Soft,Data){
  'use strict';
  const {add,sub,mul,dot,cross,norm,unit}=M,{lerp}=T;
  const fail=s=>{throw Error(s)};
  const flip=([x,y,z,...r])=>[-x,y,z,...r];
  const slots={tube:['黑色管材',[27,27,28]],rope:['編繩',[33,32,31]],glide:['腳墊',[38,36,34]],soft:['軟墊',[122,119,114]],rest:['待重建',[150,150,146]]};

  // Round every corner of the control polygon. The optional fourth value is the bend radius.
  function curve(nodes,closed=false,step=9){
    const n=nodes.length,out=[],push=p=>{if(!out.length||norm(sub(p,out[out.length-1]))>.3)out.push(p)};
    const P=nodes.map(p=>p.slice(0,3));
    for(let i=0;i<n;i++){
      if(!closed&&(i===0||i===n-1)){push(P[i]);continue}
      const a=P[(i+n-1)%n],b=P[i],c=P[(i+1)%n],u=sub(a,b),v=sub(c,b),lu=norm(u),lv=norm(v);
      const bend=Math.PI-Math.acos(Math.max(-1,Math.min(1,dot(u,v)/(lu*lv))));
      if(bend<.004){push(b);continue}
      const t=Math.min(lu/2,lv/2,(nodes[i][3]??Infinity)*Math.tan(bend/2));
      const from=add(b,mul(u,t/lu)),to=add(b,mul(v,t/lv)),r=t/Math.tan(bend/2);
      const mid=unit(add(mul(u,1/lu),mul(v,1/lv))),o=add(b,mul(mid,r/Math.cos(bend/2)));
      const count=Math.max(1,Math.ceil(Math.max(bend/.16,r*bend/(step*4))));
      const A=sub(from,o),B=sub(to,o),s=Math.sin(bend);
      for(let k=0;k<=count;k++){
        const q=k/count;
        push(add(o,add(mul(A,Math.sin((1-q)*bend)/s),mul(B,Math.sin(q*bend)/s))));
      }
    }
    if(closed&&norm(sub(out[0],out[out.length-1]))<.3)out.pop();
    return out;
  }

  function whole(path){
    const half=path.nodes,end=p=>Math.abs(p[0])<.5;
    if(path.loop){
      if(!end(half[0])||!end(half[half.length-1]))fail(path.name+' 的首末控制點必須在中線 x = 0。');
      return [{points:curve([...half,...half.slice(1,-1).reverse().map(flip)],true),closed:true}];
    }
    if(end(half[half.length-1]))return [{points:curve([...half,...half.slice(0,-1).reverse().map(flip)]),closed:false}];
    return [half,half.map(flip)].map(h=>({points:curve(h),closed:false}));
  }

  function measureLine(points,closed){
    const ps=closed?[...points,points[0]]:points,at=[0];
    for(let i=1;i<ps.length;i++)at.push(at[i-1]+norm(sub(ps[i],ps[i-1])));
    return {ps,at,total:at[at.length-1]};
  }
  function locate(line,s,closed){
    if(closed)s=((s%line.total)+line.total)%line.total;
    s=Math.max(0,Math.min(line.total,s));
    let lo=0,hi=line.at.length-1;
    while(hi-lo>1){const m=(lo+hi)>>1;if(line.at[m]<=s)lo=m;else hi=m}
    const span=line.at[hi]-line.at[lo]||1;
    return {p:lerp(line.ps[lo],line.ps[hi],(s-line.at[lo])/span),d:unit(sub(line.ps[hi],line.ps[lo]))};
  }
  // Arc length where the line crosses the symmetry plane, front or back.
  function centre(line,back){
    let best=null;
    for(let i=1;i<line.ps.length;i++){
      const a=line.ps[i-1],b=line.ps[i];
      if((a[0]<=0)===(b[0]<=0)&&Math.abs(a[0])>.01)continue;
      const t=a[0]===b[0]?0:Math.max(0,Math.min(1,a[0]/(a[0]-b[0]))),y=a[1]+(b[1]-a[1])*t;
      if(!best||(back?y>best.y:y<best.y))best={y,s:line.at[i-1]+t*(line.at[i]-line.at[i-1])};
    }
    if(!best)fail('管線沒有通過中線，無法左右對稱編繩。');
    return best.s;
  }

  // Rotation-minimising frames keep the sleeve free of twist.
  function sweep(points,closed,radii,sides){
    const n=points.length,vertices=[],faces=[],dir=points.map((_,i)=>unit(sub(points[closed?(i+1)%n:Math.min(n-1,i+1)],points[closed?(i+n-1)%n:Math.max(0,i-1)])));
    let u=unit(cross(dir[0],Math.abs(dir[0][2])<.9?[0,0,1]:[0,1,0]));const us=[u];
    for(let i=1;i<n;i++){u=unit(sub(u,mul(dir[i],dot(u,dir[i]))));us.push(u)}
    let twist=0;
    if(closed){const e=unit(sub(u,mul(dir[0],dot(u,dir[0]))));twist=Math.atan2(dot(cross(e,us[0]),dir[0]),dot(e,us[0]))}
    for(let i=0;i<n;i++){
      const v=cross(dir[i],us[i]);
      for(let k=0;k<sides;k++){
        const a=2*Math.PI*k/sides+twist*i/n,r=radii(i);
        vertices.push(add(points[i],add(mul(us[i],r*Math.cos(a)),mul(v,r*Math.sin(a)))));
      }
    }
    // A closed sleeve joins its first ring at the vertex nearest in angle.
    const join=(j,k)=>j*sides+k%sides;
    for(let i=0;i<(closed?n:n-1);i++)for(let k=0;k<sides;k++){
      const j=(i+1)%n,a=join(i,k),b=join(i,k+1),c=join(j,k+1),d=join(j,k);
      faces.push([a,b,c],[a,c,d]);
    }
    if(!closed)for(const [i,s] of [[0,-1],[n-1,1]]){
      const c=vertices.length;vertices.push(points[i]);
      for(let k=0;k<sides;k++){const a=join(i,k),b=join(i,k+1);faces.push(s>0?[c,a,b]:[c,b,a])}
    }
    return {vertices,faces};
  }

  // Splayed legs still stand flat: shear the lowest ring onto the floor plane.
  function level(mesh,sides){
    const n=(mesh.vertices.length-2)/sides,v=mesh.vertices;
    for(const [i,j,cap] of [[0,1,n*sides],[n-1,n-2,n*sides+1]]){
      const c=v[cap],mean=k=>mul(v.slice(k*sides,(k+1)*sides).reduce(add,[0,0,0]),1/sides),d=sub(mean(j),mean(i));
      if(c[2]>6||d[2]<=0)continue;
      for(let k=i*sides;k<(i+1)*sides;k++)v[k]=add(v[k],mul(d,(c[2]-v[k][2])/d[2]));
    }
    return mesh;
  }

  function sleeve(line,closed,from,to,radius,cord,pitch,lod){
    if(lod){
      const count=Math.max(8,Math.ceil((to-from)/28)),loop=closed&&to-from>line.total-1;
      const points=Array.from({length:loop?count:count+1},(_,i)=>locate(line,from+(to-from)*i/count,closed).p);
      return sweep(points,loop,()=>radius+cord*.85,6);
    }
    const turns=Math.max(3,Math.round((to-from)/pitch)),points=[],size=[];
    const profile=[[.0,.5],[.3,.96],[.7,.96]];
    for(let i=0;i<turns;i++)for(const [t,h] of profile){
      points.push(locate(line,from+(to-from)*(i+t)/turns,closed).p);size.push(radius+cord*h);
    }
    const loop=closed&&to-from>line.total-1;
    if(!loop){points.push(locate(line,to,closed).p);size.push(radius+cord*.5)}
    return sweep(points,loop,i=>size[i],12);
  }

  function join(meshes){
    const vertices=[],faces=[];
    for(const m of meshes){const k=vertices.length;for(const v of m.vertices)vertices.push(v);for(const f of m.faces)faces.push(f.map(i=>i+k))}
    return {vertices,faces};
  }
  function part(id,name,mesh,kind,extra={}){
    const {lo,hi}=M.bounds(mesh.vertices),position=mul(add(lo,hi),.5);
    return {id,name,kind:'mesh',position,rotation:[0,0,0],color:slots[kind][1].slice(),material_group:slots[kind][0],
      vertices:mesh.vertices.map(v=>sub(v,position)),faces:mesh.faces,...extra};
  }

  const LIMITS={cord:[1,20],strand:[1,30],pitch:[1.5,40],count:[2,160],upper:[50,5000],lower:[50,5000],sleeve:[0,5000],straps:[0,16],strapWidth:[5,120],glide:[0,30]};
  function check(spec){
    if(!spec.paths?.length)fail('請先描管或輸入控制點。');
    for(const p of spec.paths){
      if(p.nodes.length<2||p.nodes.some(n=>n.length<3||n.length>4||n.some(v=>!Number.isFinite(v)||Math.abs(v)>5000)||n[3]<0))
        fail(p.name+' 的控制點需為每行 x, y, z，可加第四個數字指定彎曲半徑。');
      if(!(p.radius>=2&&p.radius<=60))fail(p.name+' 的管徑需為 4 至 120 mm。');
      p.nodes.forEach((n,i)=>{if(i&&norm(sub(n.slice(0,3),p.nodes[i-1].slice(0,3)))<1)fail(p.name+' 有重複的控制點。')});
    }
    for(const [k,[lo,hi]] of Object.entries(LIMITS))if(spec.weave&&spec.weave[k]!==undefined&&!(spec.weave[k]>=lo&&spec.weave[k]<=hi))
      fail('編繩參數超出範圍：'+k+' 需為 '+lo+' 至 '+hi+'。');
  }

  // Where each cord runs: from the top rail (a) over its surface (p, q) down to the seat ring (b).
  function cordLines(frame,ring,w){
    const top=centre(frame,true),back=centre(ring,true),out=[],mid=mul(ring.ps.reduce(add,[0,0,0]),1/ring.ps.length);
    // The ring may run either way round, so match the sides by sign.
    const probe=(l,c,s)=>locate(l,c+s,l.closed).p[0]>0;
    const su=probe(frame,top,40)?1:-1,sl=probe(ring,back,40)?1:-1;
    for(let i=0;i<w.count;i++){
      const t=2*i/(w.count-1)-1;
      const a=locate(frame,top+su*t*w.upper,false),b=locate(ring,back+sl*t*w.lower,true);
      const line=unit(sub(b.p,a.p)),out1=p=>{const v=[p[0]-mid[0],p[1]-mid[1],0];return unit(sub(v,mul(line,dot(v,line))))};
      const p=add(a.p,mul(out1(a.p),frame.radius+w.cord+w.strand*.2)),q=add(b.p,mul(out1(b.p),ring.radius+w.cord+w.strand*.2));
      out.push({a:a.p,p,q,b:b.p});
    }
    return out;
  }

  // paths: [{role:'frame'|'leg'|'ring'|'tube', name, radius, nodes, loop}]
  function meshes(spec){
    check(spec);
    const sides=n=>spec.lod?Math.max(4,Math.round(n*.4)):n;
    const out=[],lines=new Map(),feet=[],w=spec.weave;
    for(const p of spec.paths){
      const list=whole(p);
      lines.set(p.role,{...measureLine(list[0].points,list[0].closed),closed:list[0].closed,radius:p.radius});
      list.forEach((l,i)=>{
        out.push(['tube',p.name+(list.length>1?(i?'左':'右'):''),l.closed?sweep(l.points,true,()=>p.radius,sides(20)):level(sweep(l.points,false,()=>p.radius,sides(20)),sides(20))]);
        for(const [a,b] of l.closed?[]:[[l.points[0],l.points[1]],[l.points.at(-1),l.points.at(-2)]])
          if(a[2]<6&&b[2]>a[2])feet.push({a,d:unit(sub(b,a)),r:p.radius});
      });
    }
    const ring=lines.get('ring'),frame=lines.get('frame');
    if(ring)for(const p of spec.paths)if(p.role==='frame'||p.role==='leg'){
      // Short spigots bridge a leg to the seat ring where they do not already touch.
      const l=whole(p)[0].points,z=ring.ps[0][2];
      for(let i=1;i<l.length;i++){
        if((l[i-1][2]-z)*(l[i][2]-z)>0||l[i-1][2]===l[i][2])continue;
        const from=lerp(l[i-1],l[i],(z-l[i-1][2])/(l[i][2]-l[i-1][2]));
        if(from[0]<0)continue;
        let to=null;
        for(let s=0;s<ring.total;s+=4){const q=locate(ring,s,true).p;if(!to||norm(sub(q,from))<norm(sub(to,from)))to=q}
        if(norm(sub(to,from))<p.radius+ring.radius*.6)continue;
        // Meet the ring square to the leg line when the ring reaches that far.
        const side=(()=>{for(let s=0,b=null;;s+=4){if(s>=ring.total)return b;const q=locate(ring,s,true).p;if(q[0]>0&&Math.abs(q[1]-from[1])<4&&(!b||q[0]>b[0]))b=q}})();
        const end=side||to;
        for(const m of [x=>x,flip])out.push(['tube',(p.role==='frame'?'前':'後')+'座圈短管'+(m===flip?'左':'右'),sweep([m(from),m(end)],false,()=>p.radius*.92,sides(16))]);
      }
    }
    if(w&&frame&&ring){
      const top=centre(frame,true),back=centre(ring,true),front=centre(ring,false);
      if(w.sleeve)out.push(['rope','椅背纏繩',sleeve(frame,false,top-w.sleeve,top+w.sleeve,frame.radius,w.cord,w.pitch,spec.lod)]);
      if(w.sleeve)out.push(['rope','座圈纏繩',sleeve(ring,true,0,ring.total,ring.radius,w.cord,w.pitch,spec.lod)]);
      const strands=cordLines(frame,ring,w).map(({a,p,q,b})=>{
        const wrapTop=add(a,mul(sub(a,b),frame.radius*.4/norm(sub(a,b))));
        return sweep([lerp(p,wrapTop,.35),p,lerp(p,q,.5),q,lerp(q,b,.5)].filter((v,k,all)=>!k||norm(sub(v,all[k-1]))>.5),false,()=>w.strand/2,sides(8));
      });
      out.push(['rope','側背編繩',join(strands)]);
      if(w.straps){
        const list=[],z=ring.ps[0][2]+ring.radius+w.cord*1.05,a=locate(ring,front,true).p,b=locate(ring,back,true).p;
        const half=Math.max(...ring.ps.map(p=>p[0]))-ring.radius-w.strapWidth;
        for(let i=0;i<w.straps;i++){
          const x=w.straps===1?0:half*(2*i/(w.straps-1)-1),c=w.strapWidth/2,v=[];
          for(const y of [a[1],b[1]])for(const [dx,dz] of [[-c,-1.2],[c,-1.2],[c,1.2],[-c,1.2]])v.push([x+dx,y,z+dz]);
          const f=[[0,1,5],[0,5,4],[1,2,6],[1,6,5],[2,3,7],[2,7,6],[3,0,4],[3,4,7],[0,2,1],[0,3,2],[4,5,6],[4,6,7]];
          list.push({vertices:v,faces:f.map(([a,b,c])=>[a,c,b])});
        }
        out.push(['rope','座底織帶',join(list)]);
      }
    }
    if(w?.glide&&feet.length)
      out.push(['glide','腳塞',join(feet.map(({a,d,r})=>level(sweep([a,add(a,mul(d,w.glide))],false,()=>r+.35,sides(20)),sides(20))))]);
    return out;
  }

  const plain=m=>!m||m.every((v,i)=>Math.abs(v-(i%5===0?1:0))<1e-8);

  // Give a loose seat cushion the room the rebuilt frame leaves: on top of the ring,
  // inside the back cords. The visible front edge and crown stay where they were.
  function settle(p,spec){
    const f=spec.paths.find(q=>q.role==='frame'),r=spec.paths.find(q=>q.role==='ring'),w=spec.weave;
    if(!f||!r)return p;
    const o=spec.origin||[0,0,0],lo=[0,1,2].map(k=>Math.min(...p.vertices.map(v=>v[k]))+p.position[k]-o[k]),hi=[0,1,2].map(k=>Math.max(...p.vertices.map(v=>v[k]))+p.position[k]-o[k]);
    const near=(a,b)=>a[1]>=b[1]?a:b;
    const ringBack=r.nodes.reduce(near),railBack=f.nodes.reduce(near),mid=(lo[2]+hi[2])/2;
    const t=Math.max(0,Math.min(1,(mid-ringBack[2])/(railBack[2]-ringBack[2])));
    const rear=ringBack[1]+(railBack[1]-ringBack[1])*t-(w?.strand||0)-6;
    const top=seatLine(spec);
    const half=Math.max(...r.nodes.map(n=>n[0]))+r.radius;
    const to=[[Math.max(lo[0],-half),Math.min(hi[0],half)],[lo[1],Math.min(hi[1],Math.max(rear,lo[1]+.6*(hi[1]-lo[1])))],[top,hi[2]-top<.55*(hi[2]-lo[2])?top+hi[2]-lo[2]:hi[2]]];
    const s=to.map(([a,b],k)=>(b-a)/(hi[k]-lo[k]));
    return {...p,position:to.map(([a,b],k)=>(a+b)/2+o[k]),vertices:p.vertices.map(v=>v.map((x,k)=>(x+p.position[k]-o[k]-(lo[k]+hi[k])/2)*s[k]))};
  }

  // Highest point of a mesh straight above or below (x, y), or -Infinity.
  function surface(mesh){
    const cell=25,grid=new Map(),P=mesh.vertices.map(v=>add(v,mesh.position));
    for(const f of mesh.faces){
      const t=f.map(i=>P[i]),[a,b,c]=t;
      for(let i=Math.floor(Math.min(a[0],b[0],c[0])/cell);i<=Math.floor(Math.max(a[0],b[0],c[0])/cell);i++)
        for(let j=Math.floor(Math.min(a[1],b[1],c[1])/cell);j<=Math.floor(Math.max(a[1],b[1],c[1])/cell);j++){
          const k=i*4096+j;if(!grid.has(k))grid.set(k,[]);grid.get(k).push(t);
        }
    }
    return (x,y)=>{
      let z=-Infinity;
      for(const [a,b,c] of grid.get(Math.floor(x/cell)*4096+Math.floor(y/cell))||[]){
        const d=(b[1]-c[1])*(a[0]-c[0])+(c[0]-b[0])*(a[1]-c[1]);if(d<1e-9&&d>-1e-9)continue;
        const u=((b[1]-c[1])*(x-c[0])+(c[0]-b[0])*(y-c[1]))/d,v=((c[1]-a[1])*(x-c[0])+(a[0]-c[0])*(y-c[1]))/d;
        if(u>-1e-6&&v>-1e-6&&u+v<1+1e-6)z=Math.max(z,u*a[2]+v*b[2]+(1-u-v)*c[2]);
      }
      return z;
    };
  }
  function moved(p,world){
    const b=M.bounds(world),position=mul(add(b.lo,b.hi),.5);
    return {...p,position,vertices:world.map(v=>sub(v,position))};
  }

  // A back cushion rests on the seat. Stretch only its underside, column by column, until none
  // of the width shows daylight.
  function rest(back,seat){
    const cell=30,placed=back.vertices.map(v=>add(v,back.position));
    // It has to stand on the seat, not behind it.
    const rear=Math.max(...seat.vertices.map(v=>v[1]+seat.position[1])),over=Math.max(0,Math.min(...placed.map(v=>v[1]))-rear+40);
    const B=over?placed.map(([x,y,z])=>[x,y-over,z]):placed,zs=B.map(v=>v[2]),lo=Math.min(...zs),mid=lo+.35*(Math.max(...zs)-lo);
    const top=surface(seat),x0=Math.min(...B.map(v=>v[0])),key=v=>Math.round((v[0]-x0)/cell),columns=new Map();
    for(const v of B){
      if(v[2]>=mid)continue;
      const k=key(v),c=columns.get(k)||{low:Infinity,gap:Infinity};columns.set(k,c);
      c.low=Math.min(c.low,v[2]);
      const z=top(v[0],v[1]);if(z>-Infinity)c.gap=Math.min(c.gap,v[2]-z);
    }
    const known=[...columns].filter(([,c])=>c.gap<Infinity);
    if(!known.length||known.every(([,c])=>c.gap<=0))return over?moved(back,B):back;
    for(const [k,c] of columns)if(c.gap===Infinity)c.gap=known.reduce((b,q)=>Math.abs(q[0]-k)<Math.abs(b[0]-k)?q:b)[1].gap;
    return moved(back,B.map(v=>{
      const c=columns.get(key(v));if(!c||v[2]>=mid)return v;
      const t=Math.max(0,Math.min(1,(mid-v[2])/(mid-c.low||1)));
      return [v[0],v[1],v[2]-Math.max(0,c.gap+2)*t*t*(3-2*t)];
    }));
  }

  let last=null;
  // The room inside the cord surface and the upright tubes. A cushion vertex that reaches it is
  // squeezed back along the line from the seat's middle, so the padding stays smooth.
  function envelope(spec){
    const f=spec.paths.find(q=>q.role==='frame'),r=spec.paths.find(q=>q.role==='ring'),w=spec.weave||defaults(spec.paths);
    if(!f||!r||!w)return null;
    const line=p=>{const l=whole(p)[0];return {...measureLine(l.points,l.closed),closed:l.closed,radius:p.radius}};
    const frame=line(f),ring=line(r),cords=cordLines(frame,ring,w);
    // Reach a little past both rails, and run the end cords forward past the seat.
    // The top edge follows the rail's centre, so padding also stays off the inside of the tube.
    const wall=cords.map(({a,q})=>[add(a,mul(sub(a,q),.6)),add(q,mul(sub(q,a),.3))]);
    const ahead=c=>c.map(v=>[v[0],v[1]-900,v[2]]);
    wall.unshift(ahead(wall[0]));wall.push(ahead(wall[wall.length-1]));
    // Horizontal rays leave one upright axis, so file each panel under the headings it covers.
    const ys=ring.ps.map(p=>p[1]),front=Math.min(...ys),yc=(front+Math.max(...ys))/2,low=Math.min(...ring.ps.map(p=>p[2]))+1;
    const SLICES=90,slice=(x,y)=>Math.floor((Math.atan2(y,x)/(2*Math.PI)+.5)*SLICES)%SLICES,files=Array.from({length:SLICES},()=>[]);
    for(let i=1;i<wall.length;i++){
      const [a,b]=wall[i-1],[c,d]=wall[i];
      for(const [p,q,r] of [[a,b,d],[a,d,c]]){
        const e=sub(q,p),g=sub(r,p),tri=[...p,...e,...g];
        const k=[p,q,r].map(v=>slice(v[0],v[1]-yc)),from=Math.min(...k),to=Math.max(...k);
        if(to-from<=SLICES/2)for(let n=from;n<=to;n++)files[n].push(tri);
        else for(let n=0;n<SLICES;n++)if(n<=Math.max(...k.filter(v=>v<SLICES/2))||n>=Math.min(...k.filter(v=>v>=SLICES/2)))files[n].push(tri);
      }
    }
    const posts=[];
    for(const p of spec.paths)if(p.role==='frame'||p.role==='leg')for(const l of whole(p))for(let i=1;i<l.points.length;i++){
      const a=l.points[i-1],b=l.points[i];
      if(Math.abs(b[2]-a[2])>.7*norm(sub(b,a)))posts.push({a,b,r:p.radius});
    }
    const margin=Math.max((w.strand||0)/2+6,f.radius+4),soft=20;
    // What rests on the ring also stays within its centre line at the sides and the back.
    const half=Math.max(...ring.ps.map(v=>v[0])),rear=Math.max(...ys),within=(v,max)=>v>max-soft?max-soft+soft*(1-Math.exp(-(v-max+soft)/soft)):v;
    return ([x,y,z],seated)=>{
      if(seated){x=Math.sign(x)*within(Math.abs(x),half);y=within(y,rear)}
      const d=Math.hypot(x,y-yc);if(d<60)return [x,y,z];
      const oz=Math.max(z,low),ux=x/d,uy=(y-yc)/d,u=[ux,uy];
      let lim=Infinity;
      const file=files[slice(x,y-yc)];
      for(let i=0;i<file.length;i++){
        const t9=file[i],ax=t9[0],ay=t9[1],az=t9[2],ex=t9[3],ey=t9[4],ez=t9[5],gx=t9[6],gy=t9[7],gz=t9[8];
        const hx=uy*gz,hy=-ux*gz,hz=ux*gy-uy*gx,det=ex*hx+ey*hy+ez*hz;if(det<1e-9&&det>-1e-9)continue;
        const sx=-ax,sy=yc-ay,sz=oz-az,m=(sx*hx+sy*hy+sz*hz)/det;if(m<-1e-6||m>1+1e-6)continue;
        const kx=sy*ez-sz*ey,ky=sz*ex-sx*ez,kz=sx*ey-sy*ex,n=(ux*kx+uy*ky)/det;if(n<-1e-6||m+n>1+1e-6)continue;
        const t=(gx*kx+gy*ky+gz*kz)/det;if(t>0&&t-margin<lim)lim=t-margin;
      }
      for(const {a,b,r} of posts){
        if((a[2]-oz)*(b[2]-oz)>0||a[2]===b[2])continue;
        const p=lerp(a,b,(oz-a[2])/(b[2]-a[2])),px=p[0],py=p[1]-yc,along=px*u[0]+py*u[1],side=Math.abs(px*u[1]-py*u[0]);
        if(along>0&&side<r+6)lim=Math.min(lim,along-Math.sqrt((r+6)**2-side*side));
      }
      let k=d;
      if(d>lim-soft)k=lim-soft+soft*(1-Math.exp(-(d-lim+soft)/soft));
      const q=[u[0]*k,yc+u[1]*k,z];
      // Only a slight overhang past the front of the seat ring is believable.
      const edge=front-r.radius-12;
      if(q[1]<edge+soft)q[1]=edge+soft-soft*(1-Math.exp(-(edge+soft-q[1])/soft));
      return q;
    };
  }
  function confine(p,room,origin,seated){
    return moved(p,p.vertices.map(v=>add(room(sub(add(v,p.position),origin),seated),origin)));
  }
  // The height a seat cushion sits at on this ring.
  function seatLine(spec){
    const r=spec.paths.find(q=>q.role==='ring'),w=spec.weave;
    return Math.max(...r.nodes.map(n=>n[2]))+r.radius+(w?.sleeve?w.cord:0)+(w?.straps?3:0)-8;
  }

  // Cushions become closed parts; everything else waits in one skeleton part.
  function split(recipe,root_transform,options){
    if(!plain(root_transform))fail('請先套用轉正後的模型再拆軟墊。');
    const e=Soft.extract(recipe,root_transform,options),ids=new Map(),vertices=[];
    const faces=e.faces.filter((_,i)=>e.owner[i]<0).map(t=>t.map(i=>{if(!ids.has(i)){ids.set(i,vertices.length);vertices.push(e.points[i])}return ids.get(i)}));
    const names={seat:['soft_seat','座墊'],back:['soft_back','靠墊']};
    const parts=e.bodies.map(b=>part(...names[b.role],b,'soft'));
    if(faces.length)parts.push(part('frame_rest','待重建骨架',{vertices,faces},'rest'));
    const r=Data.validate({...recipe,parts},root_transform);
    return {...r,ids:parts.map(p=>p.id),warnings:['軟墊已封閉，其餘面收在「待重建骨架」。請接著描管重建，或直接保留。']};
  }

  // Scale about the part's own middle and shift it, in the chair's own axes.
  function adjust(p,{scale=[1,1,1],shift=[0,0,0]},origin=[0,0,0]){
    if(![...scale,...shift].every(Number.isFinite)||scale.some(s=>!(s>.6&&s<1.6))||shift.some(s=>Math.abs(s)>250))fail('軟墊調整量超出範圍。');
    const position=add(p.position,shift);position[0]=origin[0]+(p.position[0]-origin[0])*scale[0]+shift[0];
    return {...p,position,vertices:p.vertices.map(v=>v.map((x,k)=>x*scale[k]))};
  }
  // Loose cushions follow the rebuilt frame. spec.soft holds optional photo corrections.
  function cushions(parts,spec,{fitSeat=false,backWidth=0}={}){
    const keep=parts.map(p=>fitSeat&&p.id==='soft_seat'?settle(p,spec):p),seat=keep.find(p=>p.id==='soft_seat'),back=keep.findIndex(p=>p.id==='soft_back');
    if(backWidth&&back>=0){
      const p=keep[back],xs=p.vertices.map(v=>v[0]),k=backWidth/(Math.max(...xs)-Math.min(...xs));
      if(!(k>.7&&k<1.4))fail('靠墊寬度調整需在原寬的 70% 至 140% 內。');
      keep[back]={...p,vertices:p.vertices.map(([x,y,z])=>[x*k,y,z])};
    }
    const out=keep.map(p=>spec.soft?.[p.id]?adjust(p,spec.soft[p.id],spec.origin):p);
    const s=out.findIndex(p=>p.id==='soft_seat'),b=out.findIndex(p=>p.id==='soft_back');
    if(!spec.soft){
      if(fitSeat&&s>=0&&b>=0)out[b]=rest(out[b],out[s]);
      return out;
    }
    // Whatever the photos asked for, the frame has the last word.
    const key=JSON.stringify([spec.paths,spec.weave]);
    if(last?.key!==key)last={key,room:envelope(spec)};
    const room=last.room,origin=spec.origin||[0,0,0];
    if(!room)return out;
    if(s>=0){
      const p=out[s],bottom=Math.min(...p.vertices.map(v=>v[2]))+p.position[2];
      out[s]=confine({...p,position:add(p.position,[0,0,seatLine(spec)+origin[2]-bottom])},room,origin,true);
    }
    if(b>=0){
      if(s>=0)out[b]=rest(out[b],out[s]);
      out[b]=confine(out[b],room,origin);
    }
    return out;
  }

  function build(recipe,root_transform,spec,{replace=[],fitSeat=false,backWidth=0}={}){
    if(!plain(root_transform))fail('請先套用轉正後的模型再重建管架。');
    const drop=new Set(replace),keep=cushions(recipe.parts.filter(p=>!drop.has(p.id)),spec,{fitSeat,backWidth}),used=new Set(keep.map(p=>p.id));
    let n=1;const made=meshes(spec).map(([kind,name,mesh])=>{while(used.has('weave_'+n))n++;return part('weave_'+n++,name,{...mesh,vertices:mesh.vertices.map(v=>add(v,spec.origin||[0,0,0]))},kind)});
    const r=Data.validate({...recipe,parts:keep.concat(made)},root_transform);
    return {...r,ids:made.map(p=>p.id),warnings:[]};
  }

  function simplify(points,tol){
    if(points.length<3)return points;
    const [a,b]=[points[0],points.at(-1)],d=unit(sub(b,a));let far=0,k=0;
    points.forEach((p,i)=>{const v=sub(p,a),e=norm(sub(v,mul(d,dot(v,d))));if(e>far){far=e;k=i}});
    return far<tol?[a,b]:[...simplify(points.slice(0,k+1),tol).slice(0,-1),...simplify(points.slice(k),tol)];
  }
  const round=p=>p.map(v=>Math.round(v*10)/10);

  function clusters(mesh,p,d,reach){
    const {pts,u,v}=T.section(mesh.tris,p,d,reach,3),cell=5,grid=new Map(),out=[];
    pts.forEach(q=>{const k=Math.floor(q[0]/cell)+','+Math.floor(q[1]/cell);if(!grid.has(k))grid.set(k,[]);grid.get(k).push(q)});
    for(const start of [...grid.keys()]){
      if(!grid.has(start))continue;
      const queue=[start],all=[];
      while(queue.length){
        const k=queue.pop();if(!grid.has(k))continue;
        all.push(...grid.get(k));grid.delete(k);const [x,y]=k.split(',').map(Number);
        for(let i=-1;i<2;i++)for(let j=-1;j<2;j++)queue.push((x+i)+','+(y+j));
      }
      const xs=all.map(q=>q[0]),ys=all.map(q=>q[1]),lo=[Math.min(...xs),Math.min(...ys)],hi=[Math.max(...xs),Math.max(...ys)],s=[hi[0]-lo[0],hi[1]-lo[1]];
      out.push({p:add(p,add(mul(u,(lo[0]+hi[0])/2),mul(v,(lo[1]+hi[1])/2))),size:s});
    }
    return out;
  }

  // Legs near the floor, then the seat ring across the symmetry plane.
  function detect(recipe,root_transform){
    const mesh=T.index(recipe,root_transform),{min,size:[W,D,H],center:[cx]}=mesh.bounds,floor=min[2],notes=[];
    const roundish=c=>Math.min(...c.size)>8&&Math.max(...c.size)<70&&Math.max(...c.size)<2*Math.min(...c.size);
    const legs=clusters(mesh,[cx,mesh.bounds.center[1],floor+.1*H],[0,0,1],2*(W+D)).filter(roundish);
    if(legs.length!==4)fail('腳端找到 '+legs.length+' 個圓管截面，自動描管需要四支獨立圓腳，請改為手動輸入控制點。');
    const shift=p=>[p[0]-cx,p[1],p[2]-floor],paths=[];
    const traced=legs.map(c=>({c,t:T.trace(mesh,c.p,[0,0,1],Math.max(...c.size)/2)})).filter(x=>x.t);
    // Order each path from the floor and split at the symmetry plane.
    const up=t=>{const ps=t.points.map(shift);return ps[0][2]<=ps.at(-1)[2]||(ps.at(-1)[2]<.1*H&&ps[0][2]<.1*H)?ps:ps.reverse()};
    let frame=null;
    for(const side of [1,-1])for(const {c,t} of traced){
      if(Math.sign(c.p[0]-cx)!==side||frame)continue;
      let ps=up(t);if(Math.sign(ps[0][0])!==side)ps=ps.slice().reverse();
      const k=ps.findIndex((p,i)=>i>8&&p[0]*side<=0);
      if(k<0||ps[0][2]>.1*H)continue;
      frame={radius:t.radius,points:[...ps.slice(0,k),[0,ps[k][1],ps[k][2]]].map(p=>[p[0]*side,p[1],p[2]]),foot:c.p[1]};
    }
    const nodes=(ps,tol)=>simplify([[ps[0][0],ps[0][1],0],...ps.slice(2)],tol).map(round);
    if(frame)paths.push({role:'frame',name:'主框',radius:round([frame.radius])[0],nodes:nodes(frame.points,4)});
    else notes.push('沒有找到跨越左右的連續主框。');
    const rest=traced.filter(({c})=>c.p[0]>cx&&(!frame||Math.abs(c.p[1]-frame.foot)>.2*D));
    for(const {c,t} of rest){
      let ps=up(t);
      const size=ps[0]&&norm(sub(ps[0],shift(t.points[0])))<1e-6?t.radii:t.radii.slice().reverse();
      const stop=ps.findIndex((p,i)=>i>5&&(p[2]<ps[i-1][2]-1||(frame&&frame.points.some(q=>norm(sub(p,q))<frame.radius*2))));
      if(stop>0)ps=ps.slice(0,stop+1);
      const own=size.slice(0,ps.length).sort((a,b)=>a-b);
      paths.push({role:'leg',name:'後腳',radius:round([own[own.length>>1]])[0],nodes:nodes(ps,4)});
    }
    // The ring crosses the symmetry plane at the front and again at the back.
    const cuts=clusters(mesh,[cx,mesh.bounds.center[1],floor+.45*H],[1,0,0],2*(H+D)).filter(c=>roundish(c)&&c.p[2]-floor>.25*H&&c.p[2]-floor<.62*H).sort((a,b)=>a.p[1]-b.p[1]);
    const halves=[];
    for(const c of cuts){
      const t=T.trace(mesh,c.p,[1,0,0],Math.min(...c.size)/2);if(!t)continue;
      const ps=t.points.map(shift),at=ps.reduce((b,p,i)=>Math.abs(p[0])+Math.abs(p[1]-c.p[1])<b[0]?[Math.abs(p[0])+Math.abs(p[1]-c.p[1]),i]:b,[Infinity,0])[1];
      for(const list of [ps.slice(at),ps.slice(0,at+1).reverse()]){
        const s=Math.sign(list[4]?.[0]||0);if(!s)continue;
        const k=list.findIndex((p,j)=>j>8&&p[0]*s<=0),half=(k<0?list:list.slice(0,k)).map(p=>[p[0]*s,p[1],p[2]]).slice(1);
        const line=[[0,list[0][1],list[0][2]],...half],back=k<0?null:[0,list[k][1],list[k][2]];
        // A complete half may have been walked from the back. Always store it front first.
        if(back&&back[1]<line[0][1])halves.push({radius:t.radius,back:line[0],points:[back,...line.slice(1).reverse()]});
        else halves.push({radius:t.radius,back,points:line});
      }
    }
    const spanY=h=>Math.max(...h.points.map(p=>p[1]))-h.points[0][1];
    const front=halves.filter(h=>spanY(h)>.45*D&&Math.max(...h.points.map(p=>p[0]))>.25*W).sort((a,b)=>!!b.back-!!a.back||spanY(b)-spanY(a))[0];
    if(front){
      let half=front.back?[...front.points,front.back]:null;
      if(!half){
        // The tracer lost the back corner where a leg is welded on. Close it with the back run.
        const start=front.points[0][1];
        const rear=halves.filter(h=>h.points[0][1]>start+.45*D&&Math.max(...h.points.map(p=>p[0]))>.2*W).sort((a,b)=>b.points[0][1]-a.points[0][1])[0];
        if(rear){
          const y=rear.points[0][1],side=front.points.filter(p=>p[1]<y-front.radius),x=side.at(-1)[0];
          half=[...side,[x,y,rear.points[0][2]],[0,y,rear.points[0][2]]];
        }
      }
      if(half){
        const z=half.map(p=>p[2]).sort((a,b)=>a-b)[half.length>>1];
        // A wrapped ring traces thicker than its bare tube, which normally matches the frame.
        paths.push({role:'ring',name:'座圈',radius:round([Math.min(front.radius,frame?.radius??Infinity)])[0],loop:true,nodes:simplify(half.map(p=>[p[0],p[1],z]),6).map(round)});
      }
    }
    if(!paths.some(p=>p.role==='ring'))notes.push('沒有找到封閉座圈，可手動輸入。');
    return {paths,notes,origin:[cx,0,floor]};
  }
  // Starting values that follow the traced size instead of one fixed product.
  function defaults(paths){
    const f=paths.find(p=>p.role==='frame'),r=paths.find(p=>p.role==='ring');
    if(!f||!r)return null;
    const half=p=>{const l=measureLine(curve(p.nodes),false);return {total:l.total,line:l}};
    const F=half(f),R=half(r),top=Math.max(...f.nodes.map(n=>n[2]));
    // The sleeve ends just behind the bend that turns the front leg into the arm.
    let s=0;for(let i=1;i<F.line.ps.length;i++){const d=unit(sub(F.line.ps[i],F.line.ps[i-1]));if(Math.abs(d[2])<.35&&F.line.ps[i][2]>.5*top){s=F.line.at[i];break}}
    const sleeve=Math.round(F.total-s-10),clear=f.nodes[0][1]+1.8*f.radius;
    // Cords start just behind the front leg, not on the front run of the ring.
    let from=0;while(from<R.total&&locate(R.line,from,false).p[1]<clear)from+=2;
    const back=R.total-from;
    return {cord:4.5,pitch:5.5,strand:7,count:Math.round(2*sleeve/32),upper:sleeve-20,lower:Math.round(back),sleeve,straps:0,strapWidth:45,glide:8};
  }
  return {curve,whole,meshes,cushions,build,split,detect,defaults,slots,part,sweep,simplify,measureLine,rest};
});
