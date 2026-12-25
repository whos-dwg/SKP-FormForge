/* Compare any part-separated model with labelled photos, and correct each part against them.
   One camera per photo comes from PhotoTrace. A part may move, stretch, lean, bend and taper;
   left and right parts share one set of numbers, so the result stays mirrored. Feet stay on the
   floor and the overall size stays at the known size. World millimetres, front is -Y, Z up. */
(function(root,factory){
  if(typeof module==='object'&&module.exports)module.exports=factory(require('./photo_trace'),require('./mesh_contact'),require('./model_viewport').geometry);
  else root.PartFit=factory(root.PhotoTrace,root.MeshContact,root.FurnitureGeometry);
})(globalThis,function(T,M,G){
  'use strict';
  const fail=s=>{throw Error(s)};
  const {sub,norm}=M;
  const AXES=[0,1,2],BINS=8;
  const bounds=list=>{
    const lo=[1e9,1e9,1e9],hi=[-1e9,-1e9,-1e9];
    for(const V of list)for(const p of V)for(const k of AXES){if(p[k]<lo[k])lo[k]=p[k];if(p[k]>hi[k])hi[k]=p[k]}
    return {lo,hi,size:AXES.map(k=>hi[k]-lo[k]),mid:AXES.map(k=>(lo[k]+hi[k])/2)};
  };
  const mean=a=>a.reduce((s,v)=>s+v,0)/a.length;

  function world(recipe,matrix){
    if(!recipe?.parts?.length)fail('目前沒有可比對的模型。');
    return recipe.parts.map(part=>{
      if(part.kind!=='mesh')fail('「'+part.name+'」不是網格零件，照片校正只處理分件網格模型。');
      return {part,V:part.vertices.map(v=>G.transformPoint(v,part.rotation,part.position,matrix)),F:part.faces};
    });
  }
  const layer=list=>T.flat(list.map(p=>({vertices:p.V,faces:p.F})));

  // ---- photos and cameras ----------------------------------------------------
  function photoSets(photos){
    const views=(photos||[]).filter(p=>Object.hasOwn(T.AZIMUTH,p.view));
    if(views.length<2||views.length>4)fail('照片比對需要 2 至 4 張已標示視角的完整照片，目前可用 '+views.length+' 張。');
    return views.map(p=>{
      const full=T.segment(p.image,T.NAMES[p.view]+'照片');
      return {view:p.view,label:T.NAMES[p.view],full,half:T.shrink(full,2),third:T.shrink(full,3)};
    });
  }
  const overlapOf=(set,mesh,cam,target)=>T.scorer(set.full,0,true)([mesh],cam,target);
  // The photos of one product are one shoot: one tilt [1] and one distance [2] for all of them.
  const SHOOT=[1,2],TILT=.18;
  function* cameraFor(set,mesh,target,reach,distance,from,tilt=TILT){
    let cam=from;
    if(!cam){
      cam=T.firstCamera([mesh],set.third,set.view,target,reach);
      cam[1]=tilt;cam[2]=distance;
      cam=(yield* T.fitCamera(T.scorer(set.third,2,true),[mesh],cam,target,set.view,1,30,reach,.3,SHOOT)).cam;
    }
    cam=(yield* T.fitCamera(T.scorer(set.half,0,true),[mesh],cam,target,set.view,from?.25:.4,from?12:18,reach,.3,SHOOT)).cam;
    return framed(set,mesh,cam,target);
  }
  // The outer size is known, so the outline's outer box fixes scale and centre.
  function framed(set,mesh,cam,target){
    const size=Math.max(set.full.w,set.full.h),out=cam.slice();
    for(let turn=0;turn<2;turn++){
      const xy=T.project(mesh,out,target,size),lo=[1e9,1e9],hi=[-1e9,-1e9];
      for(let i=0;i<xy.length;i++){const k=i&1;if(xy[i]<lo[k])lo[k]=xy[i];if(xy[i]>hi[k])hi[k]=xy[i]}
      const box=set.full.box,wide=hi[0]-lo[0],tall=hi[1]-lo[1];
      // Larger sides carry more weight.
      const k=((box[2]-box[0])*wide+(box[3]-box[1])*tall)/(wide*wide+tall*tall),to=T.SIZE/size;
      out[3]*=k;
      out[4]=out[4]+((box[0]+box[2])/2-(out[4]/to+((lo[0]+hi[0])/2-out[4]/to)*k))*to;
      out[5]=out[5]+((box[1]+box[3])/2-(out[5]/to+((lo[1]+hi[1])/2-out[5]/to)*k))*to;
    }
    return out;
  }
  // Distances tried when the feet do not settle it, in multiples of the largest outer dimension.
  const DISTANCES=[4.2,5.5,7.5];
  // Cameras for every photo, at the distance the feet give or the best of the fixed ones.
  function* shoot(sets,items,target,reach){
    const mesh=layer(items),at=function*(distance,tilt){
      const cams=[];
      for(const set of sets){cams.push(yield* cameraFor(set,mesh,target,reach,distance,undefined,tilt));yield {progress:0,stage:'求解相機'}}
      return cams;
    };
    const rough=yield* at(5*reach,TILT),feet=footDistance(sets,rough,items,[target[0],target[1],target[2]],reach);
    if(feet)return {cams:yield* at(feet.distance,feet.tilt),distance:feet.distance,tilt:feet.tilt,from:'feet'};
    let best=null;
    for(const d of DISTANCES){
      const cams=yield* at(d*reach,TILT),value=mean(sets.map((s,i)=>overlapOf(s,mesh,cams[i],target)));
      if(!best||value>best.value)best={value,cams,distance:d*reach,tilt:TILT,from:'outline'};
    }
    return best;
  }
  function modelMask(set,mesh,cam,target){
    const {w,h}=set.full,mask=new Float32Array(w*h);
    T.raster(mask,w,h,T.project(mesh,cam,target,Math.max(w,h)),mesh.F,true);
    return mask;
  }
  function viewReport(sets,mesh,cams,target){
    return sets.map((set,i)=>{
      const overlap=overlapOf(set,mesh,cams[i],target),model=modelMask(set,mesh,cams[i],target);
      return {view:set.view,label:set.label,overlap,width:set.full.w,height:set.full.h,photo:set.full.mask,model,camera:cams[i]};
    });
  }
  function frame(parts){
    const b=bounds(parts.map(p=>p.V));
    return {box:b,target:[b.mid[0],b.mid[1],b.lo[2]+b.size[2]/2],reach:Math.max(...b.size)};
  }
  /* input: {recipe, root_transform, photos:[{view,image}]} */
  function* compare(input){
    const parts=world(input.recipe,input.root_transform),mesh=layer(parts),sets=photoSets(input.photos),{target,reach}=frame(parts);
    const best=yield* shoot(sets,parts,target,reach);
    const views=viewReport(sets,mesh,best.cams,target);
    return {views,mean:mean(views.map(v=>v.overlap)),target,distance:best.distance,from:best.from};
  }

  // ---- distance from the feet -------------------------------------------------
  // Silhouettes barely tell perspective apart from leg spacing. Where the feet touch the floor
  // does: the spread of near against far feet, seen from several sides, gives one distance.
  // A tip is the bottom end of something with nothing just below it, in the lowest part of the photo.
  function footPixels(set){
    const {w,h,mask,box}=set.full,floor=box[3]-(box[3]-box[1])*.3,solid=(x,y)=>x>=0&&y>=0&&x<w&&y<h&&mask[y*w+x]>.5;
    const ends=[];
    for(let y=Math.ceil(floor);y<h-1;y++)for(let x=0;x<w;x++){
      if(!solid(x,y)||solid(x,y+1))continue;
      let free=true;
      for(let dx=-1;dx<=1&&free;dx++)for(let dy=1;dy<=6;dy++)if(solid(x+dx,y+dy)){free=false;break}
      if(free)ends.push([x,y]);
    }
    ends.sort((a,b)=>b[1]-a[1]);
    const tips=[];
    for(const [x,y] of ends){
      const t=tips.find(t=>Math.abs(t.x-x)<12&&t.y-y<12);
      if(!t)tips.push({x,y,sum:x+.5,n:1});else if(y>=t.y-2){t.sum+=x+.5;t.n++}
    }
    return tips.map(t=>[t.sum/t.n,t.y+1]);
  }
  function solveLinear(A,b){
    const n=b.length,M2=A.map((r,i)=>[...r,b[i]]);
    for(let c=0;c<n;c++){
      let p=c;for(let r=c+1;r<n;r++)if(Math.abs(M2[r][c])>Math.abs(M2[p][c]))p=r;
      if(Math.abs(M2[p][c])<1e-12)return null;
      [M2[c],M2[p]]=[M2[p],M2[c]];
      for(let r=0;r<n;r++)if(r!==c){const k=M2[r][c]/M2[c][c];for(let j=c;j<=n;j++)M2[r][j]-=k*M2[c][j]}
    }
    return M2.map((r,i)=>r[n]/r[i]);
  }
  function footDistance(sets,cams,parts,target,reach){
    const feet=parts.filter(p=>bounds([p.V]).lo[2]<3).map(p=>{
      const low=p.V.filter(q=>q[2]<6);return AXES.map(k=>mean(low.map(q=>q[k])));
    });
    if(feet.length!==4)return null;
    const right=feet.filter(f=>f[0]>0).sort((a,b)=>a[1]-b[1]),left=feet.filter(f=>f[0]<0).sort((a,b)=>a[1]-b[1]);
    if(right.length!==2||left.length!==2)return null;
    const spot=(pair,side)=>[side*pair[0],pair[1],0];
    const start=[0,1].flatMap(i=>[(right[i][0]-left[i][0])/2,(right[i][1]+left[i][1])/2]);
    const marks=[[0,1],[0,-1],[1,1],[1,-1]];
    const views=[];
    sets.forEach((set,i)=>{
      const tips=footPixels(set);
      if(tips.length!==4)return;
      const flat={V:marks.flatMap(([f,side])=>spot([start[2*f],start[2*f+1]],side))};
      const xy=T.project(flat,cams[i],target,Math.max(set.full.w,set.full.h));
      const order=marks.map((_,n)=>n).sort((a,b)=>xy[2*a]-xy[2*b]);
      tips.sort((a,b)=>a[0]-b[0]);
      if(tips.some((t,n)=>n&&t[0]-tips[n-1][0]<6))return;
      views.push({i,cam:cams[i],marks:order.map((mark,n)=>({mark,pixel:tips[n]})),size:Math.max(set.full.w,set.full.h),view:set.view});
    });
    if(views.length<2)return null;
    // [log distance, tilt, four foot numbers, then azimuth, scale, centre per view]
    let x=[Math.log(5*reach),.17,...start];
    for(const v of views)x.push(v.cam[0],v.cam[3],v.cam[4],v.cam[5]);
    const residual=x=>{
      const out=[];
      views.forEach((v,n)=>{
        const [az,s,cx,cy]=x.slice(6+4*n,10+4*n),D=Math.exp(x[0]);
        const flat={V:null};
        flat.V=v.marks.flatMap(m=>{const [f,side]=marks[m.mark];return spot([x[2+2*f],x[3+2*f]],side)});
        const xy=T.project(flat,[az,x[1],D,s,cx,cy],target,v.size);
        v.marks.forEach((m,k)=>out.push((xy[2*k]-m.pixel[0])/2,(xy[2*k+1]-m.pixel[1])/2));
        const slant=v.view==='angle'||v.view==='reverse';
        out.push((az-T.AZIMUTH[v.view])/(slant?.15:.03));
      });
      out.push((x[0]-Math.log(5*reach))/.6,(x[1]-.17)/.05);
      start.forEach((s,k)=>out.push((x[2+k]-s)/30));
      return out;
    };
    const cost=r=>r.reduce((t,v)=>t+v*v,0);
    let r=residual(x),lambda=1e-2;
    for(let turn=0;turn<60&&lambda<1e7;turn++){
      const J=x.map((v,k)=>{const h=1e-5*Math.max(1,Math.abs(v)),n=x.slice();n[k]+=h;return residual(n).map((q,j)=>(q-r[j])/h)});
      const A=J.map((a,i)=>J.map((b,j)=>a.reduce((t,v,k)=>t+v*b[k],0)+(i===j?lambda*(1e-9+cost(a)):0)));
      const step=solveLinear(A,J.map(a=>-a.reduce((t,v,k)=>t+v*r[k],0)));
      const next=step&&x.map((v,k)=>v+step[k]),got=next&&residual(next);
      if(got&&cost(got)<cost(r)){x=next;r=got;lambda/=4}else lambda*=8;
    }
    const distance=Math.exp(x[0]),used=views.reduce((t,v)=>t+v.marks.length*2,0);
    const rms=2*Math.sqrt(cost(r.filter((_,k)=>k<r.length-6))/Math.max(1,used));
    if(!(distance>3*reach&&distance<11*reach&&rms<5))return null;
    return {distance,tilt:x[1],views:views.length,rms};
  }

  // ---- left and right ---------------------------------------------------------
  function nearestVertex(a,b,limit){
    let best=limit;
    for(const p of a)for(const q of b){
      const dx=p[0]-q[0];if(dx>=best||-dx>=best)continue;
      const d=Math.hypot(dx,p[1]-q[1],p[2]-q[2]);if(d<best)best=d;
    }
    return best;
  }
  // Which parts mirror each other, which sit on the centre, and which belong with a centre part.
  function groups(parts){
    const all=bounds(parts.map(p=>p.V)),cx=all.mid[0],W=all.size[0];
    const boxes=parts.map(p=>bounds([p.V]));
    const central=i=>boxes[i].lo[0]<cx&&boxes[i].hi[0]>cx&&Math.abs(boxes[i].mid[0]-cx)<.12*W;
    const free=parts.map((_,i)=>i).filter(i=>!central(i)),candidates=[];
    for(const i of free)for(const j of free){
      const a=boxes[i],b=boxes[j];
      if(a.mid[0]<=cx||b.mid[0]>=cx)continue;
      const off=Math.hypot(a.mid[0]+b.mid[0]-2*cx,a.mid[1]-b.mid[1],a.mid[2]-b.mid[2]);
      const alike=AXES.every(k=>{const x=Math.max(30,a.size[k]),y=Math.max(30,b.size[k]);return x/y<1.5&&y/x<1.5});
      if(alike&&off<.1*Math.hypot(...a.size)+25)candidates.push([off,i,j]);
    }
    candidates.sort((a,b)=>a[0]-b[0]);
    const used=new Set(),out=[];
    for(const [,i,j] of candidates)if(!used.has(i)&&!used.has(j)){used.add(i);used.add(j);out.push({kind:'pair',members:[i,j]})}
    const centres=parts.map((_,i)=>i).filter(central).map(i=>({kind:'center',members:[i]}));
    // A rail that the generator split off one side only belongs to the centre part it touches.
    for(const i of free.filter(k=>!used.has(k))){
      let best=null,far=12;
      for(const group of centres){
        const d=nearestVertex(parts[i].V,parts[group.members[0]].V,far);
        if(d<far){far=d;best=group}
      }
      if(!best)fail('「'+parts[i].part.name+'」找不到左右對應的零件，也沒有和中央零件相接，無法保持左右對稱。');
      best.members.push(i);
    }
    return [...out,...centres];
  }
  const flip=(p,cx)=>[2*cx-p[0],p[1],p[2]];
  const mirrored=(item,cx)=>({part:item.part,V:item.V.map(p=>flip(p,cx)),F:item.F.map(([a,b,c])=>[a,c,b]),
    uvs:item.uvs||item.part.uvs});
  // Centre parts: every vertex meets the mirrored surface half way.
  function symmetrize(list,cx){
    const vertices=[],faces=[];
    for(const item of list){const base=vertices.length;vertices.push(...item.V);faces.push(...item.F.map(f=>f.map(i=>i+base)))}
    const tree=M.mesh(vertices,faces).tree;
    return list.map(item=>({...item,V:item.V.map(p=>{
      const hit=M.nearest(flip(p,cx),tree,40);
      if(!hit)return p;
      const q=flip(hit.point,cx);
      return norm(sub(p,q))>25?p:p.map((v,k)=>(v+q[k])/2);
    })}));
  }

  // ---- warp --------------------------------------------------------------------
  const PARAMS=[];
  // T move, S stretch, R thickness, Q taper, P waist, H lean, B bend along the longest axis;
  // G and F are lean and taper along the second longest one; L and U move one face alone.
  for(const k of AXES)PARAMS.push(['T',k,8,60],['S',k,.04,.3],['R',k,.08,.4],['Q',k,.12,.5],['P',k,.08,.2],['H',k,16,110],['B',k,3,8],['G',k,10,60],['F',k,.12,.5],['L',k,8,50],['U',k,8,50]);
  const key=(n,k)=>n+k,BENT=['B','P'];
  // Numbers that would break the mirror or do nothing are never touched.
  function allowed(group,name,k,axis,second,rod){
    if(rod&&BENT.includes(name))return false;
    const cross=name==='R'||name==='Q'||name==='P'||name==='F';
    if(k===axis&&(cross||name==='H'||name==='B'))return false;
    if(k===second&&(name==='G'||name==='F'))return false;
    if(group.kind==='pair')return true;
    if(k===0&&(name==='L'||name==='U'))return false;
    if(second===0&&(name==='G'||name==='F'))return false;
    if(k===0)return axis===0?name==='S':name==='R'||name==='Q'||name==='P'||name==='F';
    if(axis===0)return name!=='H'&&name!=='Q';
    return true;
  }
  // Frame of one group: mirrored local coordinates, long axis and centre line along it.
  function skeleton(group,items,cx){
    const local=item=>{const side=group.kind==='pair'&&bounds([item.V]).mid[0]<cx?-1:1;return {side,V:item.V.map(p=>[(p[0]-cx)*side,p[1],p[2]])}};
    const members=items.map(local),box=bounds(members.map(m=>m.V));
    if(group.kind==='center'){box.mid[0]=0}
    const axis=AXES.reduce((a,k)=>box.size[k]>box.size[a]?k:a,0);
    const second=AXES.filter(k=>k!==axis).reduce((a,k)=>box.size[k]>box.size[a]?k:a,(axis+1)%3);
    const sum=Array.from({length:BINS},()=>[0,0,0,0]);
    for(const m of members)for(const p of m.V){
      const b=Math.min(BINS-1,Math.max(0,Math.floor((p[axis]-box.lo[axis])/(box.size[axis]||1)*BINS)));
      const s=sum[b];s[0]+=p[0];s[1]+=p[1];s[2]+=p[2];s[3]++;
    }
    let line=sum.map(s=>s[3]?[s[0]/s[3],s[1]/s[3],s[2]/s[3]]:null);
    for(let i=0;i<BINS;i++)if(!line[i]){
      let j=1;while(!line[i-j]&&!line[i+j])j++;
      line[i]=(line[i-j]||line[i+j]).slice();
    }
    if(group.kind==='center'){
      for(const p of line)p[0]=0;
      if(axis===0)line=line.map((p,i)=>p.map((v,k)=>(v+line[BINS-1-i][k])/2));
    }
    // A slender part with a straight centre line is a rod or a slat: it stays straight.
    const chord=sub(line[BINS-1],line[0]),length=norm(chord)||1;
    const off=Math.max(...line.map(p=>{const d=sub(p,line[0]),t=M.dot(d,chord)/length**2;return norm(sub(d,chord.map(v=>v*t)))}));
    const rod=box.size[second]<.45*box.size[axis]&&off<.025*length;
    return {members,box,axis,second,line,rod,floor:box.lo[2]<3};
  }
  function centre(line,t){
    // Straight past the outer bins, or a leaning leg would look bent at its ends.
    const s=t*BINS-.5,i=Math.max(0,Math.min(BINS-2,Math.floor(s))),f=s-i;
    return AXES.map(k=>line[i][k]*(1-f)+line[i+1][k]*f);
  }
  // Per vertex numbers that do not change with the parameters.
  function prepare(shape){
    const {box,axis,second,line}=shape;
    for(const m of shape.members)m.pre=m.V.map(p=>{
      const t=(p[axis]-box.lo[axis])/(box.size[axis]||1),u=(p[second]-box.lo[second])/(box.size[second]||1);
      return {t,u,c:centre(line,t),w:AXES.map(k=>(p[k]-box.lo[k])/(box.size[k]||1))};
    });
    return shape;
  }
  function warp(shape,v,cx){
    const {box,axis}=shape,get=(n,k)=>v[key(n,k)]||0;
    const out=shape.members.map(m=>m.V.map((p,i)=>{
      const {t,u,c,w}=m.pre[i],q=[0,0,0];
      for(const k of AXES){
        const o=box.mid[k];
        if(k===axis)q[k]=o+(p[k]-o)*(1+get('S',k))+get('T',k)+get('G',k)*(u-.5);
        else q[k]=o+(c[k]-o)*(1+get('S',k))+(p[k]-c[k])*(1+get('R',k))*(1+get('Q',k)*(t-.5))*(1+get('P',k)*(4*t*(1-t)-.5))*(1+get('F',k)*(u-.5))
          +get('T',k)+get('H',k)*(t-.5)+get('B',k)*4*t*(1-t)+get('G',k)*(u-.5);
        q[k]+=get('L',k)*(1-w[k])+get('U',k)*w[k];
      }
      return q;
    }));
    if(shape.floor){
      const b=bounds(out),top=b.hi[2],k=top/((top-b.lo[2])||1);
      for(const V of out)for(const q of V)q[2]=top-(top-q[2])*k;
    }
    return out.map((V,i)=>V.map(q=>[cx+q[0]*shape.members[i].side,q[1],q[2]]));
  }

  // ---- the fit ------------------------------------------------------------------
  // Vertex pairs where two parts meet. They should not drift apart.
  function joints(items,group){
    const out=[],boxes=items.map(i=>bounds([i.V]));
    for(let a=0;a<items.length;a++)for(let b=a+1;b<items.length;b++){
      if(group[a]===group[b])continue;
      if(AXES.some(k=>boxes[a].lo[k]>boxes[b].hi[k]+6||boxes[b].lo[k]>boxes[a].hi[k]+6))continue;
      const near=[];
      const B=items[b].V.filter(q=>AXES.every(k=>q[k]>boxes[a].lo[k]-6&&q[k]<boxes[a].hi[k]+6));
      items[a].V.forEach((p,i)=>{
        if(AXES.some(k=>p[k]<boxes[b].lo[k]-6||p[k]>boxes[b].hi[k]+6))return;
        let best=36,j=null;
        for(const q of B){const d=(p[0]-q[0])**2+(p[1]-q[1])**2+(p[2]-q[2])**2;if(d<best){best=d;j=q}}
        if(j)near.push([i,items[b].V.indexOf(j),Math.sqrt(best)]);
      });
      if(!near.length)continue;
      const step=Math.max(1,near.length/14);
      out.push({a,b,pairs:Array.from({length:Math.floor(near.length/step)},(_,k)=>near[Math.floor(k*step)])});
    }
    return out;
  }
  const jointGap=(joint,A,B)=>mean(joint.pairs.map(([i,j,d])=>Math.max(0,norm(sub(A[i],B[j]))-d-1.5)));

  // Coverage per view as a count of groups, so changing one group only redraws that group.
  function canvasFor(sets){
    return sets.map(set=>{
      const {w,h,mask}=set.full,goal=new Uint8Array(w*h);
      for(let i=0;i<w*h;i++)goal[i]=mask[i]>.5?1:0;
      return {w,h,goal,count:new Uint8Array(w*h),hit:0,all:goal.reduce((s,v)=>s+v,0),masks:[]};
    });
  }
  function draw(sheet,list,cam,target){
    const {w,h}=sheet,mask=new Float32Array(w*h);let x0=w,y0=h,x1=0,y1=0;
    for(const mesh of list){
      const xy=T.project(mesh,cam,target,Math.max(w,h));
      for(let i=0;i<xy.length;i+=2){x0=Math.min(x0,xy[i]);x1=Math.max(x1,xy[i]);y0=Math.min(y0,xy[i+1]);y1=Math.max(y1,xy[i+1])}
      T.raster(mask,w,h,xy,mesh.F,true);
    }
    return {mask,box:[Math.max(0,Math.floor(x0)-1),Math.max(0,Math.floor(y0)-1),Math.min(w,Math.ceil(x1)+1),Math.min(h,Math.ceil(y1)+1)]};
  }
  // Overlap if group g showed `next`; keeps the old state unless commit is asked for.
  function swap(sheet,g,next,commit){
    const old=sheet.masks[g],{w,count,goal}=sheet;let {hit,all}=sheet;
    const box=old?[0,1].map(k=>Math.min(old.box[k],next.box[k])).concat([2,3].map(k=>Math.max(old.box[k],next.box[k]))):next.box;
    for(let y=box[1];y<box[3];y++)for(let i=y*w+box[0],end=y*w+box[2];i<end;i++){
      const a=old?old.mask[i]:0,b=next.mask[i];
      if(a===b)continue;
      const c=count[i],d=c+b-a;
      if(!c!==!d){const delta=d?1:-1;if(goal[i])hit+=delta;else all+=delta}
      if(commit)count[i]=d;
    }
    if(commit){sheet.hit=hit;sheet.all=all;sheet.masks[g]=next}
    return all?hit/all:0;
  }

  /* input: {recipe, root_transform, photos:[{view,image}], dimensions:{width,depth,height}} */
  // ---- seat tilt ----------------------------------------------------------------
  /* A seat and its rails often rise toward the front, while generated ones come out level. The
     parts cannot each tilt alone without leaving the legs and posts, so one height field moves
     everything: feet stay down, the seat level gets (dz + slope * depth) and it fades out below
     the next part up. Only a side photo shows this, and it is applied only when the outline
     around the seat clearly prefers a slope over the best level height. */
  const SIDE=.7,EVIDENCE=.01,SLOPES=10,RISES=8;
  function seatBand(items,centre,goal){
    const slabs=centre.map(i=>bounds([items[i].V])).filter(b=>b.size[2]<.25*Math.max(b.size[0],b.size[1])&&
      b.mid[2]>.3*goal[2]&&b.mid[2]<.75*goal[2]&&b.size[0]*b.size[1]>.4*goal[0]*goal[1]);
    if(!slabs.length)return null;
    const lo=Math.min(...slabs.map(b=>b.lo[2])),hi=Math.max(...slabs.map(b=>b.hi[2]));
    const above=items.map(i=>bounds([i.V]).lo[2]).filter(z=>z>hi+20);
    const widest=slabs.reduce((a,b)=>b.size[0]*b.size[1]>a.size[0]*a.size[1]?b:a);
    return {lo,hi,top:above.length?Math.min(...above):goal[2],y:widest.mid[1]};
  }
  function raise(items,band,dz,slope){
    const share=z=>z<band.lo?Math.max(0,z/band.lo):z<=band.hi?1:Math.max(0,1-(z-band.hi)/(band.top-band.hi||1));
    return items.map(item=>({...item,V:item.V.map(p=>[p[0],p[1],p[2]+(dz+slope*(p[1]-band.y))*share(p[2])])}));
  }
  // slope is mm of height per mm toward the back: negative means the front is higher.
  function* tilt(items,centre,sets,cams,target,goal){
    const band=seatBand(items,centre,goal),all=sets.map((set,i)=>({set,cam:cams[i]})),views=all.filter(v=>Math.abs(Math.sin(v.cam[0]))>SIDE);
    if(!band||!views.length)return {items,report:{slope:0,reason:band?'沒有側面照':'沒有座面'}};
    // Score only the rows the seat level occupies, so legs and back do not drown the signal.
    const level=new Float64Array(items.flatMap(i=>i.V).filter(p=>p[2]>=band.lo&&p[2]<=band.hi).flat());
    for(const v of all){
      const {w,h}=v.set.full,xy=T.project({V:level,F:new Uint32Array(0)},v.cam,target,Math.max(w,h));
      let top=h,bottom=0;for(let i=1;i<xy.length;i+=2){top=Math.min(top,xy[i]);bottom=Math.max(bottom,xy[i])}
      v.rows=[Math.max(0,Math.floor(top)-12),Math.min(h,Math.ceil(bottom)+12)];
    }
    const score=(moved,from=views)=>{
      const mesh=layer(moved);
      return mean(from.map(({set,cam,rows})=>{
        const {w,mask}=set.full,model=modelMask(set,mesh,cam,target);let hit=0,all=0;
        for(let i=rows[0]*w;i<rows[1]*w;i++){const a=mask[i]>.5,b=model[i]>0;if(a&&b)hit++;if(a||b)all++}
        return all?hit/all:0;
      }));
    };
    let flat=null,best=null;
    for(let k=-SLOPES;k<=SLOPES;k++){
      for(let n=-RISES;n<=RISES;n++){
        const dz=n*4,slope=k/100,value=score(raise(items,band,dz,slope));
        if(k===0&&(!flat||value>flat.value))flat={dz,slope,value};
        if(!best||value>best.value)best={dz,slope,value};
      }
      yield;
    }
    const gain=best.value-flat.value,use=Math.abs(best.slope)>=.02&&gain>=EVIDENCE;
    // Only a side photo shows the slope, but every photo shows the height.
    let height=null;
    if(use)for(let n=-RISES;n<=RISES;n++){
      const value=score(raise(items,band,n*4,best.slope),all);
      if(!height||value>height.value)height={dz:n*4,value};
      yield;
    }
    return {items:use?raise(items,band,height.dz,best.slope):items,
      report:{slope:use?best.slope:0,rise:use?height.dz:0,found:best.slope,foundRise:best.dz,gain,reason:use?'':'側面照沒有明顯支持傾斜'}};
  }

  /* Generated parts are pieces of one skin, cut apart: their open borders coincide. Moving parts
     separately opens those cuts into see-through slits, so the borders are brought together again
     and the surface around them follows. */
  const spot=p=>p.map(x=>Math.round(x*10)).join(',');
  function border({V,F}){
    const id=V.map(spot),edges=new Map();
    for(const f of F)for(let j=0;j<3;j++){
      const a=f[j],b=f[(j+1)%3];if(id[a]===id[b])continue;
      const k=id[a]<id[b]?id[a]+'|'+id[b]:id[b]+'|'+id[a];
      const e=edges.get(k)||{a,b,n:0};e.n++;edges.set(k,e);
    }
    const open=[...edges.values()].filter(e=>e.n===1);
    return {edges:open.map(e=>[e.a,e.b]),spots:new Set(open.flatMap(e=>[id[e.a],id[e.b]]))};
  }
  /* A long straight cut edge cannot follow the curve of the part it meets once either has been
     reshaped. Both sides of a cut start identical, so halving their long edges keeps them so. */
  function refine(item,most=4){
    const V=item.V.slice(),F=item.F.map(f=>f.slice()),uvs=item.uvs?item.uvs.slice():null;
    for(let turn=0;turn<4;turn++){
      const open=border({V,F}).edges,key=(a,b)=>a<b?a+','+b:b+','+a;
      const long=new Set(open.filter(([a,b])=>norm(sub(V[a],V[b]))>most).map(([a,b])=>key(a,b)));
      if(!long.size)break;
      for(let n=F.length-1;n>=0;n--){
        const j=[0,1,2].find(j=>long.has(key(F[n][j],F[n][(j+1)%3])));
        if(j===undefined)continue;
        const a=F[n][j],b=F[n][(j+1)%3],c=F[n][(j+2)%3],m=V.length;
        long.delete(key(a,b));
        V.push(between(V[a],V[b],.5));if(uvs)uvs.push(between(uvs[a],uvs[b],.5));
        F[n]=[a,m,c];F.push([m,b,c]);
      }
    }
    return {...item,V,F,uvs};
  }
  function along(p,a,b){
    const d=sub(b,a);
    return Math.max(0,Math.min(1,d.reduce((s,x,k)=>s+x*(p[k]-a[k]),0)/(d.reduce((s,x)=>s+x*x,0)||1)));
  }
  const between=(a,b,t)=>a.map((x,k)=>x+t*(b[k]-x));
  /* The pairing is read from the reference shape, where the cuts still meet: which border point of
     which neighbour each border vertex belongs to. Looking for the nearest point only after the
     parts have moved would fold the surface wherever a border had slid along. */
  function seams(reference,F,reach=8){
    const borders=reference.map((V,n)=>border({V,F:F[n]})),out=[];
    reference.forEach((V,n)=>{
      const own=[...new Set(borders[n].edges.flat())];
      reference.forEach((W,m)=>{
        if(m===n)return;
        const found=[];
        for(const v of own){
          let best=reach,hit=null;
          for(const [a,b] of borders[m].edges){
            const t=along(V[v],W[a],W[b]),d=norm(sub(between(W[a],W[b],t),V[v]));
            if(d<best){best=d;hit={n,v,m,a,b,t,d}}
          }
          if(hit)found.push(hit);
        }
        // Three points or more make a shared cut rather than two corners passing by.
        if(found.length>=3)out.push(...found);
      });
    });
    // Where three parts meet a vertex has two partners; partners much farther than the closest go.
    const best=new Map();
    for(const s of out){const k=s.n+','+s.v;best.set(k,Math.min(s.d,best.get(k)??s.d))}
    return out.filter(s=>s.d<=best.get(s.n+','+s.v)+3);
  }
  function weld(reference,current,F,spread=18){
    const pairs=seams(reference,F),V=current.map(list=>list.map(p=>p.slice()));
    for(let turn=0;turn<12;turn++){
      // Both sides go half way; the last turns land on the partner to close what remains.
      const share=turn<8?.5:1;
      V.forEach((list,n)=>{
        const targets=new Map();
        for(const s of pairs)if(s.n===n){if(!targets.has(s.v))targets.set(s.v,[]);targets.get(s.v).push(between(V[s.m][s.a],V[s.m][s.b],s.t))}
        const moves=[...targets].map(([v,to])=>({at:list[v],by:AXES.map(k=>(mean(to.map(p=>p[k]))-list[v][k])*share)}));
        if(!moves.length)return;
        V[n]=list.map(p=>{
          let total=0,strongest=0;const by=[0,0,0];
          for(const m of moves){
            const d=norm(sub(p,m.at));if(d>=spread)continue;
            if(d<.05)return p.map((x,k)=>x+m.by[k]);
            const w=(1-d/spread)**2/(d*d);total+=w;strongest=Math.max(strongest,1-d/spread);
            for(let k=0;k<3;k++)by[k]+=w*m.by[k];
          }
          return total?p.map((x,k)=>x+by[k]/total*strongest**2):p;
        });
      });
    }
    return V;
  }
  /* Reshaping can squash a triangle flat. SketchUp drops such faces, which leaves stray edges and
     a grain chart that no longer matches. Removing or merging them would change the mesh, so the
     corner facing the long side is pushed out to 0.03 mm instead, the way it faced before. */
  const cross=(u,v)=>[u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]];
  function inflate(current,reference,F,least=.03){
    return current.map((list,n)=>{
      const V=list.map(p=>p.slice()),twins=new Map();
      V.forEach((p,i)=>{const k=p.map(x=>x.toFixed(3)).join();if(!twins.has(k))twins.set(k,[]);twins.get(k).push(i)});
      const same=V.map(p=>twins.get(p.map(x=>x.toFixed(3)).join()));
      for(let turn=0;turn<4;turn++){
        let flat=0;
        for(const f of F[n]){
          const sides=[0,1,2].map(j=>norm(sub(V[f[(j+1)%3]],V[f[(j+2)%3]]))),j=sides.indexOf(Math.max(...sides));
          const apex=f[j],a=V[f[(j+1)%3]],b=V[f[(j+2)%3]];
          if(norm(cross(sub(a,V[apex]),sub(b,V[apex])))>=least*.7*(sides[j]||1))continue;
          flat++;
          const [p,q,r]=f.map(i=>reference[n][i]),normal=cross(sub(q,p),sub(r,p));
          let out=cross(normal,sub(b,a));
          if(!(norm(out)>1e-9))out=cross(sub(b,a),[0,0,1]);
          if(!(norm(out)>1e-9))out=[1,0,0];
          const foot=between(a,b,along(V[apex],a,b)),length=norm(out);
          const to=foot.map((x,k)=>x+least*out[k]/length);
          for(const i of same[apex])if(i!==f[(j+1)%3]&&i!==f[(j+2)%3])V[i]=to.slice();
        }
        if(!flat)break;
      }
      return V;
    });
  }
  /* The two sides of a mirrored joint are not always exact mirrors, so a few cut edges still stand
     clear of their neighbour. A narrow lip is added from each such edge to 1 mm inside the
     neighbour: the opening is covered and no existing vertex moves. */
  function skirt(items,reach=6){
    const trees=items.map(i=>M.mesh(i.V,i.F).tree);
    return items.map((item,n)=>{
      const others=trees.filter((tree,m)=>m!==n&&tree);
      const near=p=>{let best=null;for(const tree of others){const hit=M.nearest(p,tree,best?best.distance:reach);if(hit)best=hit}return best};
      const V=item.V.slice(),F=item.F.slice(),uvs=item.uvs?item.uvs.slice():item.uvs,made=new Map();
      // A point already on the neighbour goes 1 mm in the same direction as the middle does.
      const into=(p,way)=>{const hit=near(p);return !hit?null:hit.distance<.3?p.map((x,k)=>x+way[k]):p.map((x,k)=>x+(hit.point[k]-x)*(1+1/hit.distance))};
      const add=(p,like)=>{const k=p.map(x=>x.toFixed(3)).join();if(!made.has(k)){made.set(k,V.length);V.push(p);if(uvs)uvs.push(uvs[like])}return made.get(k)};
      const face=(a,b,c)=>{if(norm(cross(sub(V[b],V[a]),sub(V[c],V[a])))>.02)F.push([a,b,c])};
      for(const [u,v] of border(item).edges){
        const mid=between(V[u],V[v],.5),hit=near(mid);
        if(!hit||hit.distance<.3||others.some(tree=>M.inside(mid,tree)))continue;
        const way=sub(hit.point,mid).map(x=>x/hit.distance),ends=[into(V[u],way),into(V[v],way)],m=add(into(mid,way),u);
        // The face that owns the edge runs u to v, so the lip runs v to u.
        face(v,u,m);
        if(ends[0])face(u,add(ends[0],u),m);
        if(ends[1])face(v,m,add(ends[1],v));
      }
      return {...item,V,F,uvs};
    });
  }
  /* A real arris is a line of sharp edges. A cluster shorter than 15 mm is a nick in the surface
     that shows as a stray dash, so its points are eased toward their neighbours, 1.5 mm at most.
     Points on a cut edge stay, because the neighbouring part meets them. */
  function ease(current,F,longest=15,most=1.5){
    return current.map((list,n)=>{
      const V=list.map(p=>p.slice()),held=new Set(border({V:list,F:F[n]}).edges.flat()),around=V.map(()=>new Set());
      for(const f of F[n])for(const i of f)for(const j of f)if(i!==j)around[i].add(j);
      for(let turn=0;turn<6;turn++){
        const edges=new Map();
        for(const f of F[n]){
          const normal=M.unit(cross(sub(V[f[1]],V[f[0]]),sub(V[f[2]],V[f[0]])));
          for(let j=0;j<3;j++){const a=f[j],b=f[(j+1)%3],k=a<b?a+','+b:b+','+a;if(!edges.has(k))edges.set(k,[]);edges.get(k).push(normal)}
        }
        const sharp=[...edges].filter(([,c])=>c.length===2&&M.dot(c[0],c[1])<=.5).map(([k])=>k.split(',').map(Number));
        const root=new Map(),find=i=>root.get(i)===i?i:(root.set(i,find(root.get(i))),root.get(i));
        for(const [a,b] of sharp){for(const i of [a,b])if(!root.has(i))root.set(i,i);root.set(find(a),find(b))}
        const groups=new Map();
        for(const i of root.keys()){const k=find(i);if(!groups.has(k))groups.set(k,[]);groups.get(k).push(i)}
        let moved=false;
        for(const points of groups.values()){
          if(Math.max(...bounds([points.map(i=>V[i])]).size)>=longest)continue;
          for(const i of points){
            if(held.has(i))continue;
            const near=[...around[i]],to=AXES.map(k=>mean(near.map(j=>V[j][k])));
            const by=sub(to,V[i]),far=norm(sub(to,list[i]));
            const step=far>most?AXES.map(k=>list[i][k]+(to[k]-list[i][k])*most/far):V[i].map((x,k)=>x+by[k]);
            V[i]=step;moved=true;
          }
        }
        if(!moved)break;
      }
      return V;
    });
  }
  // Two cut points can land on one spot. The zero-length edge between them is collapsed.
  function collapse(V,reference,F,uvs){
    const root=V.map((_,i)=>i),find=i=>root[i]===i?i:(root[i]=find(root[i]));
    for(const f of F)for(let j=0;j<3;j++){
      const a=find(f[j]),b=find(f[(j+1)%3]);
      if(a!==b&&norm(sub(V[a],V[b]))<.01)root[b]=a;
    }
    const seen=new Set(),used=new Map(),faces=[];
    for(const face of F){
      const f=face.map(find),k=[...f].sort((a,b)=>a-b).join();
      if(new Set(f).size<3||seen.has(k))continue;
      seen.add(k);faces.push(f.map(i=>{if(!used.has(i))used.set(i,used.size);return used.get(i)}));
    }
    const order=[...used.keys()];
    return {V:order.map(i=>V[i]),reference:order.map(i=>reference[i]),F:faces,uvs:uvs?order.map(i=>uvs[i]):uvs};
  }
  function* fit(input){
    const goal=[input.dimensions?.width,input.dimensions?.depth,input.dimensions?.height];
    if(!goal.every(v=>v>100&&v<5000))fail('請先輸入已知的外框寬、深、高（mm）。');
    let items=world(input.recipe,input.root_transform);
    if(items.length<3)fail('照片校正需要至少三個分開的零件。整件黏成一片的模型請先拆件。');
    if(items.length>40)fail('零件超過 40 件，多半是碎片，請先自動整理。');
    const sets=photoSets(input.photos);
    if(!sets.some(s=>['front','back','angle','reverse'].includes(s.view))||sets.every(s=>s.view==='front'||s.view==='back'))
      fail('照片需要同時看得出寬度與深度，請至少提供正面或斜視，加上側面或斜視。');
    const startBox=bounds(items.map(i=>i.V));
    if(startBox.size.some((v,k)=>Math.abs(v/goal[k]-1)>.06))fail('目前外框和已知尺寸差超過 6%，請先用文字定尺定到已知尺寸再校正。');
    // Work around x = 0, floor at 0.
    const shift=[startBox.mid[0],startBox.mid[1],startBox.lo[2]];
    items=items.map(i=>({...i,uvs:i.part.uvs,V:i.V.map(p=>sub(p,shift))}));
    items=items.map(i=>refine(i));
    const before=items.map(i=>({...i}));
    const list=groups(items),cx=0;
    const groupOf=[];list.forEach((g,n)=>g.members.forEach(m=>{groupOf[m]=n}));
    const target=[0,0,goal[2]/2],reach=Math.max(...goal);
    let mesh=layer(items);
    const start=yield* shoot(sets,items,target,reach),{distance}=start;
    const cameras=start.cams,views0=[];
    for(let i=0;i<sets.length;i++){
      const real=overlapOf(sets[i],mesh,cameras[i],target);
      if(real<.45)fail(sets[i].label+'照片與模型的重疊率只有 '+Math.round(real*100)+'%，請確認是同一件家具且視角正確。');
      views0.push(real);
      yield {progress:.02+.1*(i+1)/sets.length,stage:'求解相機'};
    }
    // Mirror each pair from whichever side matches the photos better.
    const score=()=>{const m=layer(items);return mean(sets.map((s,i)=>T.scorer(s.half,0,true)([m],cameras[i],target)))};
    for(const group of list){
      if(group.kind==='pair'){
        const [a,b]=group.members,original=[items[a],items[b]];
        let best=null;
        for(const [from,to] of [[0,1],[1,0]]){
          const next=original.slice();
          next[to]={...mirrored(original[from],cx),part:original[to].part};
          items[a]=next[0];items[b]=next[1];
          const value=score();
          if(!best||value>best.value)best={value,next};
          yield;
        }
        items[a]=best.next[0];items[b]=best.next[1];
      }else{
        const done=symmetrize(group.members.map(m=>items[m]),cx);
        group.members.forEach((m,i)=>{items[m]=done[i]});
        yield;
      }
    }
    const centre=list.flatMap(g=>g.kind==='pair'?[]:g.members);
    const tilted=yield* tilt(items,centre,sets,cameras,target,goal);
    items=tilted.items;
    const links=joints(items,groupOf);
    const shapes=list.map(g=>prepare(skeleton(g,g.members.map(m=>items[m]),cx)));
    const values=list.map(()=>({}));
    const current=items.map(i=>i.V);
    const meshOf=(g,Vs)=>layer(list[g].members.map((m,i)=>({V:Vs[i],F:items[m].F})));
    const reference=list.map((g,n)=>bounds(g.members.map(m=>items[m].V)));
    let boxes=reference.map(b=>b);
    const sizeCost=(g,b)=>{
      let cost=0;
      for(const k of AXES){
        let lo=b.lo[k],hi=b.hi[k];
        boxes.forEach((o,n)=>{if(n!==g){lo=Math.min(lo,o.lo[k]);hi=Math.max(hi,o.hi[k])}});
        // A pair reaches to both sides.
        cost+=Math.max(0,Math.abs(hi-lo-goal[k])-1)/goal[k];
      }
      return cost;
    };
    const priorCost=v=>{
      let cost=0;
      // Curves cost more than moves: a straight leg stays straight unless the photos insist.
      for(const [name,k,step] of PARAMS){const x=v[key(name,k)];if(x)cost+=(x/(step*(BENT.includes(name)?2:6)))**2}
      return cost*.0012;
    };
    const jointCost=(g,Vs)=>{
      let cost=0;
      for(const link of links){
        const ga=groupOf[link.a],gb=groupOf[link.b];
        if(ga!==g&&gb!==g)continue;
        const A=ga===g?Vs[list[g].members.indexOf(link.a)]:current[link.a];
        const B=gb===g?Vs[list[g].members.indexOf(link.b)]:current[link.b];
        cost+=jointGap(link,A,B);
      }
      return cost*.0025;
    };
    function* pass(scale,sweeps,progress){
      const sheets=canvasFor(sets);
      list.forEach((_,g)=>sheets.forEach((s,i)=>swap(s,g,draw(s,[meshOf(g,list[g].members.map(m=>current[m]))],cameras[i],target),true)));
      for(let sweep=0;sweep<sweeps;sweep++){
        let moved=false;
        for(let g=0;g<list.length;g++){
          const Vs=list[g].members.map(m=>current[m]);
          const total=sheets.reduce((s,sheet)=>s+(sheet.all?sheet.hit/sheet.all:0),0)/sheets.length;
          let best=total-priorCost(values[g])-jointCost(g,Vs)-sizeCost(g,boxes[g]);
          for(const [name,k,step,limit] of PARAMS){
            if(!allowed(list[g],name,k,shapes[g].axis,shapes[g].second,shapes[g].rod))continue;
            const id=key(name,k);
            for(const sign of [1,-1]){
              let gained=false;
              for(let again=0;again<5;again++){
                const next={...values[g],[id]:(values[g][id]||0)+sign*step*scale};
                if(Math.abs(next[id])>limit)break;
                const V=warp(shapes[g],next,cx),m=meshOf(g,V),box=bounds(V);
                const drawn=sheets.map((s,i)=>draw(s,[m],cameras[i],target));
                const value=mean(sheets.map((s,i)=>swap(s,g,drawn[i],false)))-priorCost(next)-jointCost(g,V)-sizeCost(g,box);
                yield;
                if(value<=best+2e-5)break;
                best=value;gained=moved=true;values[g]=next;boxes[g]=box;
                list[g].members.forEach((mm,i)=>{current[mm]=V[i]});
                sheets.forEach((s,i)=>swap(s,g,drawn[i],true));
              }
              if(gained)break;
            }
          }
          yield {progress,stage:'校正零件'};
        }
        if(!moved)break;
      }
    }
    const snapshot=()=>items.map((i,n)=>({V:current[n],F:i.F}));
    const plan=[[2,3],[1,4],[1,3],[.5,4],[.5,3],[.25,4]];
    for(let round=0;round<plan.length;round++){
      yield* pass(plan[round][0],plan[round][1],.12+.82*round/plan.length);
      mesh=layer(snapshot());
      for(let i=0;i<sets.length;i++)cameras[i]=yield* cameraFor(sets[i],mesh,target,reach,distance,cameras[i]);
    }
    // Exactly the known size, floor at zero. Closing the borders can nudge it, so size once more.
    const sized=list=>{
      const got=bounds(list),k=AXES.map(a=>goal[a]/got.size[a]);
      return list.map(V=>V.map(p=>[(p[0]-got.mid[0])*k[0],(p[1]-got.mid[1])*k[1],(p[2]-got.lo[2])*k[2]]));
    };
    const faces=items.map(i=>i.F),shape=items.map(i=>i.V);
    const closed=sized(weld(shape,sized(current),faces)).map((V,n)=>collapse(V,shape[n],faces[n],items[n].uvs));
    const done=inflate(ease(closed.map(c=>c.V),closed.map(c=>c.F)),closed.map(c=>c.reference),closed.map(c=>c.F));
    // A side replaced by its mirrored partner has no vertex by vertex counterpart to measure.
    const moved=list.map(g=>Math.max(0,...g.members.flatMap(m=>items[m].F===before[m].F?current[m].map((p,i)=>norm(sub(p,before[m].V[i]))):[])));
    const lipped=skirt(items.map((item,n)=>({...item,V:done[n],F:closed[n].F,uvs:closed[n].uvs})));
    items=lipped;done.splice(0,done.length,...sized(lipped.map(i=>i.V)));
    mesh=layer(items.map((i,n)=>({V:done[n],F:i.F})));
    for(let i=0;i<sets.length;i++)cameras[i]=yield* cameraFor(sets[i],mesh,target,reach,distance,cameras[i]);
    const views=viewReport(sets,mesh,cameras,target);
    const report={distance,distanceFrom:start.from,
      views:views.map((v,i)=>({view:v.view,label:v.label,before:views0[i],after:v.overlap})),
      before:mean(views0),after:mean(views.map(v=>v.overlap)),tilt:tilted.report,
      groups:list.map((g,n)=>({kind:g.kind,parts:g.members.map(m=>items[m].part.name),moved:moved[n]})),
      size:bounds(done).size,
      joints:Math.max(0,...links.map(l=>jointGap(l,current[l.a],current[l.b])))
    };
    const worse=report.views.find(v=>v.after<v.before-.02);
    const reason=report.after-report.before<.01?'校正後的重疊率沒有明顯改善':worse?worse.label+'照片明顯退步':
      report.after<.6?'照片與模型差異過大':report.joints>8?'零件接合處被拉開':'';
    // Parts come back centred where the model stood, with their names and materials.
    const parts=items.map((item,n)=>{
      const V=done[n].map(p=>[p[0]+shift[0],p[1]+shift[1],p[2]+shift[2]]),b=bounds([V]);
      const {rotation,position,vertices,faces,uvs,...keep}=item.part;
      const round=x=>Math.round(x*1000)/1000,position2=b.mid.map(round);
      return {...keep,position:position2,rotation:[0,0,0],vertices:V.map(p=>p.map((x,a)=>round(x-position2[a]))),faces:item.F,
        ...(item.uvs?{uvs:item.uvs}:{})};
    });
    return {ok:!reason,reason:reason?reason+'，保留原模型。':'',recipe:{...input.recipe,parts},root_transform:null,report,views};
  }
  function solve(job){for(;;){const r=job.next();if(r.done)return r.value}}

  return {compare,fit,solve,run:T.run,groups,world,symmetrize,weld,border,refine,ease,skirt,inflate,tilt,seatBand};
});
