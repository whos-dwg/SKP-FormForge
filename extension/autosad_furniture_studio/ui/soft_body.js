/* Lift cushions out of a fused mesh and close them. World millimetres, front is -Y, Z is up. */
(function(root,factory){
  if(typeof module==='object'&&module.exports)module.exports=factory(require('./model_viewport').geometry,require('./mesh_contact'));
  else root.SoftBody=factory(root.FurnitureGeometry,root.MeshContact);
})(globalThis,function(G,M){
  'use strict';
  const {add,sub,mul,dot,cross,norm,unit}=M;

  function weld(recipe,root_transform){
    const scene=G.buildRecipe(recipe,root_transform),ids=new Map(),points=[],faces=[];
    const id=scene.vertices.map(v=>{
      const k=v.map(x=>Math.round(x*10)).join();
      if(!ids.has(k)){ids.set(k,points.length);points.push(v)}
      return ids.get(k);
    });
    for(const t of scene.triangles){
      const f=t.indices.map(i=>id[i]);
      if(f[0]!==f[1]&&f[1]!==f[2]&&f[2]!==f[0])faces.push(f);
    }
    return {points,faces,bounds:scene.bounds};
  }

  // Nearest-hit ray caster on flat arrays. Tens of thousands of faces need a few rays each.
  function caster(points,faces){
    const n=faces.length,T=new Float64Array(n*9),order=Int32Array.from({length:n},(_,i)=>i),mid=new Float64Array(n*3);
    faces.forEach(([a,b,c],i)=>{for(let k=0;k<3;k++){
      const p=points[a][k],q=points[b][k],r=points[c][k];
      T[i*9+k]=p;T[i*9+3+k]=q-p;T[i*9+6+k]=r-p;mid[i*3+k]=p+q+r;
    }});
    const box=[],info=[];
    function split(lo,hi){
      const id=info.length;info.push([lo,hi,0,0]);const b=[1e9,1e9,1e9,-1e9,-1e9,-1e9];
      for(let j=lo;j<hi;j++){const o=order[j]*9;for(let k=0;k<3;k++){
        const p=T[o+k],q=p+T[o+3+k],r=p+T[o+6+k];
        b[k]=Math.min(b[k],p,q,r);b[k+3]=Math.max(b[k+3],p,q,r);
      }}
      box.push(...b);
      if(hi-lo>6){
        const s=[b[3]-b[0],b[4]-b[1],b[5]-b[2]],k=s.indexOf(Math.max(...s)),m=(lo+hi)>>1;
        order.subarray(lo,hi).sort((x,y)=>mid[x*3+k]-mid[y*3+k]);
        info[id][2]=split(lo,m);info[id][3]=split(m,hi);
      }
      return id;
    }
    split(0,n);
    const B=Float64Array.from(box),I=Int32Array.from(info.flat()),stack=new Int32Array(128);
    return (ox,oy,oz,dx,dy,dz,limit)=>{
      const ix=1/(dx||1e-12),iy=1/(dy||1e-12),iz=1/(dz||1e-12);let best=limit,top=1;stack[0]=0;
      while(top){
        const i=stack[--top],b=i*6;
        const a0=(B[b]-ox)*ix,a1=(B[b+3]-ox)*ix,b0=(B[b+1]-oy)*iy,b1=(B[b+4]-oy)*iy,c0=(B[b+2]-oz)*iz,c1=(B[b+5]-oz)*iz;
        if(Math.max(0,Math.min(a0,a1),Math.min(b0,b1),Math.min(c0,c1))>Math.min(best,Math.max(a0,a1),Math.max(b0,b1),Math.max(c0,c1))+1e-7)continue;
        const q=i*4;
        if(I[q+2]){stack[top++]=I[q+2];stack[top++]=I[q+3];continue}
        for(let j=I[q];j<I[q+1];j++){
          const o=order[j]*9,ex=T[o+3],ey=T[o+4],ez=T[o+5],fx=T[o+6],fy=T[o+7],fz=T[o+8];
          const px=dy*fz-dz*fy,py=dz*fx-dx*fz,pz=dx*fy-dy*fx,det=ex*px+ey*py+ez*pz;
          if(Math.abs(det)<1e-12)continue;
          const tx=ox-T[o],ty=oy-T[o+1],tz=oz-T[o+2],u=(tx*px+ty*py+tz*pz)/det;
          if(u<-1e-8||u>1+1e-8)continue;
          const qx=ty*ez-tz*ey,qy=tz*ex-tx*ez,qz=tx*ey-ty*ex,v=(dx*qx+dy*qy+dz*qz)/det;
          if(v<-1e-8||u+v>1+1e-8)continue;
          const t=(fx*qx+fy*qy+fz*qz)/det;
          if(t>1e-6&&t<best)best=t;
        }
      }
      return best;
    };
  }

  // Median inward ray length: a few millimetres on ropes and tubes, far more on cushions.
  function thickness(points,faces,limit){
    const cast=caster(points,faces);
    const normal=faces.map(([a,b,c])=>unit(cross(sub(points[b],points[a]),sub(points[c],points[a]))));
    const center=faces.map(f=>mul(add(add(points[f[0]],points[f[1]]),points[f[2]]),1/3));
    const value=faces.map((f,i)=>{
      const n=normal[i],u=unit(cross(n,Math.abs(n[2])<.9?[0,0,1]:[1,0,0])),v=cross(n,u),c=center[i],out=[];
      for(const [a,b] of [[0,0],[.5,0],[-.5,0],[0,.5],[0,-.5]]){
        const d=unit([u[0]*a+v[0]*b-n[0],u[1]*a+v[1]*b-n[1],u[2]*a+v[2]*b-n[2]]);
        out.push(cast(c[0]+d[0]*.05,c[1]+d[1]*.05,c[2]+d[2]*.05,d[0],d[1],d[2],limit));
      }
      return out.sort((a,b)=>a-b)[2];
    });
    return {value,normal,center};
  }

  function edges(faces){
    const map=new Map(),links=faces.map(()=>[]);
    faces.forEach((f,i)=>{for(let k=0;k<3;k++){
      const a=f[k],b=f[(k+1)%3],key=a<b?a+'_'+b:b+'_'+a;
      if(!map.has(key))map.set(key,[]);
      map.get(key).push(i);
    }});
    for(const list of map.values())if(list.length===2){links[list[0]].push(list[1]);links[list[1]].push(list[0])}
    return links;
  }

  function heap(){
    const a=[];
    return {get size(){return a.length},
      push(x){let i=a.push(x)-1;while(i){const p=(i-1)>>1;if(a[p][0]<=a[i][0])break;[a[p],a[i]]=[a[i],a[p]];i=p}},
      pop(){const top=a[0],x=a.pop();if(a.length){a[0]=x;let i=0;for(;;){let c=2*i+1;if(c>=a.length)break;if(c+1<a.length&&a[c+1][0]<a[c][0])c++;if(a[i][0]<=a[c][0])break;[a[c],a[i]]=[a[i],a[c]];i=c}}return top}};
  }

  // Grow each seed over the surface. Crossing a concave crease is expensive,
  // so neighbouring cushions part along the fold between them.
  function grow(seeds,links,keep,{normal,center}){
    const owner=new Int32Array(keep.length).fill(-1),cost=new Float64Array(keep.length).fill(Infinity),q=heap();
    seeds.forEach((s,k)=>{cost[s]=0;owner[s]=k;q.push([0,s])});
    while(q.size){
      const [c,i]=q.pop();
      if(c>cost[i])continue;
      for(const j of links[i]){
        if(!keep[j])continue;
        const step=sub(center[j],center[i]),fold=dot(normal[i],step)-dot(normal[j],step),d=norm(step)||1e-6;
        const w=c+d*(1+(fold>0?60*Math.min(1,fold/d):0));
        if(w<cost[j]){cost[j]=w;owner[j]=owner[i];q.push([w,j])}
      }
    }
    return owner;
  }

  // Seat: the widest upward region in the middle of the height. Back: the widest
  // steep region facing the front, higher than the seat.
  function seeds(t,keep,faces,points,bounds){
    const [,,floor]=bounds.min,H=bounds.size[2],cx=bounds.center[0];
    const area=faces.map(([a,b,c])=>norm(cross(sub(points[b],points[a]),sub(points[c],points[a])))/2);
    const pick=test=>{
      const bins=new Map();
      faces.forEach((f,i)=>{if(keep[i]&&test(t.normal[i],t.center[i])){
        const h=Math.floor((t.center[i][2]-floor)/(H*.08));bins.set(h,(bins.get(h)||0)+area[i]);
      }});
      const h=[...bins].sort((a,b)=>b[1]-a[1])[0];
      if(!h||h[1]<.02*bounds.size[0]*bounds.size[1])return null;
      const list=faces.map((_,i)=>i).filter(i=>keep[i]&&test(t.normal[i],t.center[i])&&Math.floor((t.center[i][2]-floor)/(H*.08))===h[0]);
      const y=list.reduce((s,i)=>s+t.center[i][1]*area[i],0)/list.reduce((s,i)=>s+area[i],0);
      return list.reduce((b,i)=>{const d=Math.hypot(t.center[i][0]-cx,t.center[i][1]-y);return d<b[0]?[d,i]:b},[Infinity,-1])[1];
    };
    const seat=pick((n,c)=>n[2]>.8&&c[2]-floor>.35*H&&c[2]-floor<.7*H);
    if(seat===null)return [];
    const top=t.center[seat][2];
    const back=pick((n,c)=>n[1]<-.6&&c[2]>top+.08*H);
    return back===null?[seat]:[seat,back];
  }

  // Generalised winding number with a dipole hierarchy, then naive surface nets.
  // Holes left by ropes and by the neighbouring cushion close smoothly.
  function solid(points,faces,h){
    const items=faces.map(f=>{
      const [a,b,c]=f.map(i=>points[i]),n=mul(cross(sub(b,a),sub(c,a)),.5);
      return {a,b,c,n,area:norm(n),m:mul(add(add(a,b),c),1/3)};
    });
    function tree(list){
      let area=0,m=[0,0,0],n=[0,0,0];
      for(const t of list){area+=t.area;m=add(m,mul(t.m,t.area));n=add(n,t.n)}
      m=mul(m,1/(area||1));let r=0;
      for(const t of list)for(const p of [t.a,t.b,t.c])r=Math.max(r,norm(sub(p,m)));
      const node={m,n,r};
      if(list.length<=8)node.list=list;
      else{
        const b=M.bounds(list.map(t=>t.m)),s=sub(b.hi,b.lo),k=s.indexOf(Math.max(...s));
        list.sort((p,q)=>p.m[k]-q.m[k]);const half=list.length>>1;
        node.kids=[tree(list.slice(0,half)),tree(list.slice(half))];
      }
      return node;
    }
    const top=tree(items.slice());
    function winding(x,y,z){
      let w=0;const stack=[top];
      while(stack.length){
        const o=stack.pop(),dx=o.m[0]-x,dy=o.m[1]-y,dz=o.m[2]-z,d2=dx*dx+dy*dy+dz*dz;
        if(d2>4*o.r*o.r){w+=(o.n[0]*dx+o.n[1]*dy+o.n[2]*dz)/(d2*Math.sqrt(d2));continue}
        if(o.kids){stack.push(o.kids[0],o.kids[1]);continue}
        for(const {a,b,c} of o.list){
          const ax=a[0]-x,ay=a[1]-y,az=a[2]-z,bx=b[0]-x,by=b[1]-y,bz=b[2]-z,cx=c[0]-x,cy=c[1]-y,cz=c[2]-z;
          const A=Math.hypot(ax,ay,az),B=Math.hypot(bx,by,bz),C=Math.hypot(cx,cy,cz);
          const det=ax*(by*cz-bz*cy)-ay*(bx*cz-bz*cx)+az*(bx*cy-by*cx);
          w+=2*Math.atan2(det,A*B*C+(ax*bx+ay*by+az*bz)*C+(bx*cx+by*cy+bz*cz)*A+(cx*ax+cy*ay+cz*az)*B);
        }
      }
      return w/(4*Math.PI);
    }
    const box=M.bounds(faces.flat().map(i=>points[i])),lo=box.lo.map(v=>v-2.5*h);
    const [X,Y,Z]=box.hi.map((v,k)=>Math.ceil((v-lo[k])/h)+3),at=(x,y,z)=>x+X*(y+Y*z);
    const field=new Float32Array(X*Y*Z);
    for(let z=0;z<Z;z++)for(let y=0;y<Y;y++)for(let x=0;x<X;x++)
      field[at(x,y,z)]=(x&&y&&z&&x<X-1&&y<Y-1&&z<Z-1)?winding(lo[0]+x*h,lo[1]+y*h,lo[2]+z*h)-.5:-.5;
    // One light blur keeps the jump at the surface from printing the grid.
    const soft=new Float32Array(field);
    for(let z=1;z<Z-1;z++)for(let y=1;y<Y-1;y++)for(let x=1;x<X-1;x++){
      let s=6*field[at(x,y,z)];
      s+=field[at(x-1,y,z)]+field[at(x+1,y,z)]+field[at(x,y-1,z)]+field[at(x,y+1,z)]+field[at(x,y,z-1)]+field[at(x,y,z+1)];
      soft[at(x,y,z)]=s/12;
    }
    const cell=new Map(),out=[],quads=[];
    for(let z=0;z<Z-1;z++)for(let y=0;y<Y-1;y++)for(let x=0;x<X-1;x++){
      const v=[];let inside=0;
      for(let k=0;k<8;k++){const f=soft[at(x+(k&1),y+(k>>1&1),z+(k>>2))];v.push(f);if(f>0)inside++}
      if(!inside||inside===8)continue;
      let s=[0,0,0],n=0;
      for(let a=0;a<8;a++)for(const bit of [1,2,4]){
        const b=a|bit;if(b===a||(v[a]>0)===(v[b]>0))continue;
        const t=v[a]/(v[a]-v[b]);
        for(let k=0;k<3;k++){const p=a>>k&1,q=b>>k&1;s[k]+=p+(q-p)*t}n++;
      }
      cell.set(at(x,y,z),out.length);
      out.push([x,y,z].map((q,k)=>lo[k]+h*(q+s[k]/n)));
    }
    const step=[1,X,X*Y];
    for(let z=1;z<Z-1;z++)for(let y=1;y<Y-1;y++)for(let x=1;x<X-1;x++){
      const i=at(x,y,z),a=soft[i]>0;
      for(let k=0;k<3;k++){
        if((soft[i+step[k]]>0)===a)continue;
        const p=step[(k+1)%3],q=step[(k+2)%3];
        const loop=[i-p-q,i-q,i,i-p].map(j=>cell.get(j));
        quads.push(a?loop:loop.reverse());
      }
    }
    return {vertices:out,quads};
  }

  function triangulate(vertices,quads){
    const d=(a,b)=>norm(sub(vertices[a],vertices[b]));
    return quads.flatMap(([a,b,c,e])=>d(a,c)<=d(b,e)?[[a,b,c],[a,c,e]]:[[a,b,e],[b,c,e]]);
  }

  function smooth(vertices,quads,rounds,target){
    const ring=vertices.map(()=>new Set());
    for(const q of quads)for(let k=0;k<4;k++){ring[q[k]].add(q[(k+1)%4]);ring[q[(k+1)%4]].add(q[k])}
    const pass=w=>{
      const next=vertices.map((v,i)=>{
        let s=[0,0,0];for(const j of ring[i])s=add(s,vertices[j]);
        return add(v,mul(sub(mul(s,1/ring[i].size),v),w));
      });
      for(let i=0;i<vertices.length;i++)vertices[i]=next[i];
    };
    for(let k=0;k<rounds;k++){pass(.5);pass(-.53)}
    if(target)for(let i=0;i<vertices.length;i++){
      const hit=M.nearest(vertices[i],target.tree,target.reach);
      if(hit&&target.trust(hit.point))vertices[i]=add(vertices[i],mul(sub(hit.point,vertices[i]),.8));
    }
    if(target){pass(.35);pass(-.36)}
  }

  // Largest shell only. Stray rope stubs form separate little islands.
  function largest(vertices,faces){
    const p=vertices.map((_,i)=>i),find=x=>{while(p[x]!==x)x=p[x]=p[p[x]];return x};
    for(const [a,b,c] of faces){p[find(a)]=find(b);p[find(b)]=find(c)}
    const n=new Map();for(const f of faces)n.set(find(f[0]),(n.get(find(f[0]))||0)+1);
    const best=[...n].sort((a,b)=>b[1]-a[1])[0][0],ids=new Map(),out=[];
    const list=faces.filter(f=>find(f[0])===best).map(f=>f.map(i=>{if(!ids.has(i)){ids.set(i,out.length);out.push(vertices[i])}return ids.get(i)}));
    return {vertices:out,faces:list};
  }

  const torn=k=>(k?'靠墊':'座墊')+'切割後不完整，保留原模型。可調整厚度門檻再試，薄殼或包布椅可能不適用。';

  function extract(recipe,root_transform,{minThickness=45,cell=10,exclude=()=>false}={}){
    const {points,faces,bounds}=weld(recipe,root_transform);
    const t=thickness(points,faces,260),links=edges(faces);
    let keep=faces.map((_,i)=>t.value[i]>=minThickness&&!exclude(t.center[i]));
    // Majority vote removes speckle from both sides.
    for(let k=0;k<3;k++)keep=keep.map((v,i)=>{let s=v?1:-1;for(const j of links[i])s+=keep[j]?1:-1;return s>0||(s===0&&v)});
    const area=i=>norm(cross(sub(points[faces[i][1]],points[faces[i][0]]),sub(points[faces[i][2]],points[faces[i][0]])));
    let soft=0,all=0;faces.forEach((_,i)=>{const a=area(i);all+=a;if(keep[i])soft+=a});
    if(soft>.93*all)throw Error('幾乎整件家具都比門檻厚，找不到可分離的管架。');
    const start=seeds(t,keep,faces,points,bounds);
    if(!start.length)throw Error('找不到足夠寬厚的座墊，請確認模型方向或降低厚度門檻。');
    const owner=grow(start,links,keep,t);
    const bodies=start.map((_,k)=>{
      const own=faces.filter((_,i)=>owner[i]===k);
      const box=own.length&&M.bounds(own.flat().map(i=>points[i]));
      if(own.length<40)throw Error('座墊候選面太少，無法補成實體。請降低厚度門檻，或確認模型是否有獨立軟墊。');
      // Thick legs or shells are not cushions. Refuse instead of swallowing the frame.
      if(box.lo[2]-bounds.min[2]<.15*bounds.size[2])
        throw Error('厚實部分一路延伸到腳部，無法和軟墊區分。請提高厚度門檻，或保留原模型。');
      const raw=solid(points,own,cell);
      if(raw.quads.length<60)throw Error(torn(k));
      const count=new Map();
      for(const f of own)for(let j=0;j<3;j++){const a=f[j],b=f[(j+1)%3],key=a<b?a+'_'+b:b+'_'+a;count.set(key,(count.get(key)||0)+1)}
      const rim=[...count].filter(([,n])=>n===1).map(([key])=>key.split('_').map(i=>points[i]));
      const rimTree=M.bvh(rim.map(p=>({...M.bounds(p),p:[p[0],p[1],p[1]]})));
      const surface=M.mesh(points,own).tree;
      smooth(raw.vertices,raw.quads,3,{tree:surface,reach:cell*.8,trust:p=>!M.nearest(p,rimTree,cell*1.6)});
      const shell=largest(raw.vertices,triangulate(raw.vertices,raw.quads));
      const sum=(list,f)=>list.reduce((t,x)=>t+f(x),0),size=(vs,[a,b,c])=>cross(sub(vs[b],vs[a]),sub(vs[c],vs[a]));
      const skin=sum(own,f=>norm(size(points,f))/2),cut=sum(rim,([a,b])=>norm(sub(a,b)));
      const outer=sum(shell.faces,f=>norm(size(shell.vertices,f))/2),volume=Math.abs(sum(shell.faces,f=>dot(shell.vertices[f[0]],cross(shell.vertices[f[1]],shell.vertices[f[2]]))/6));
      const quality={ragged:cut/Math.sqrt(skin),plump:36*Math.PI*volume**2/outer**3,cover:skin/outer};
      // Thin upholstery tears into rags near the thickness limit. Never pass that off as a cushion.
      if(quality.plump<.2||quality.cover<.6||quality.cover>1.3)throw Error(torn(k));
      return {...shell,quality,source:own.length,role:k?'back':'seat'};
    });
    return {bodies,owner,faces,points,keep,thickness:t.value};
  }
  return {extract,weld,thickness,solid,edges};
});
