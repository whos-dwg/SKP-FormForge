/* Fit a traced tube frame to the photos of the same chair. One camera per photo and a small
   set of physical dimensions are solved from silhouettes alone. The frame stays mirrored,
   the feet stay on the floor. World millimetres, front is -Y, Z is up. */
(function(root,factory){
  if(typeof module==='object'&&module.exports)module.exports=factory(require('./mesh_contact'),require('./tube_weave'));
  else root.PhotoTrace=factory(root.MeshContact,root.TubeWeave);
})(globalThis,function(M,W){
  'use strict';
  const {add,sub,mul,dot,cross,norm,unit}=M;
  const SIZE=500,HALF=Math.PI/2;
  const fail=s=>{throw Error(s)};
  const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
  // Azimuth of the camera for each view label of the canvas.
  const AZIMUTH={front:0,back:Math.PI,right:HALF,side:-HALF,reverse:-.6,angle:.6};
  const NAMES={front:'正面',back:'背面',right:'側面・朝左',side:'側面・朝右',reverse:'斜視・背靠左',angle:'斜視・背靠右'};

  // ---- photos ----------------------------------------------------------------
  function segment({width:w,height:h,data:d},label='照片'){
    const n=w*h;
    if(!(w>=64&&h>=64&&w<=2048&&h<=2048)||d?.length!==n*4)fail(label+'讀取失敗。');
    const border=[];
    for(let i=0;i<n;i++)if(i<w*2||i>=n-w*2||i%w<2||i%w>=w-2)border.push(i*4);
    const clear=border.filter(i=>d[i+3]<32).length>border.length*.75;
    const bg=[0,1,2].map(c=>border.map(i=>d[i+c]).sort((a,b)=>a-b)[border.length>>1]);
    const far=i=>clear?d[i+3]:Math.max(Math.abs(d[i]-bg[0]),Math.abs(d[i+1]-bg[1]),Math.abs(d[i+2]-bg[2]));
    const plain=border.filter(i=>far(i)<=(clear?32:28)).length/border.length;
    if(!clear&&(Math.min(...bg)<200||Math.max(...bg)-Math.min(...bg)>25||plain<.94))
      fail(label+'的背景太複雜，請使用白底或透明底的單件家具照片。');
    // Otsu split between background and furniture, so a soft floor shadow stays out.
    const hist=new Float64Array(256);let total=0;
    for(let i=0;i<n;i++){hist[far(i*4)]++;total+=far(i*4)}
    let cut=40,best=0,count=0,sum=0;
    for(let t=0;t<255;t++){
      count+=hist[t];sum+=t*hist[t];
      if(!count||count===n)continue;
      const gap=sum/count-(total-sum)/(n-count),score=count*(n-count)*gap*gap;
      if(score>best){best=score;cut=t}
    }
    cut=clamp(cut,30,130);
    const mask=new Float32Array(n),box=[w,h,0,0];let area=0;
    for(let y=0;y<h;y++)for(let x=0;x<w;x++)if(far((y*w+x)*4)>cut){
      mask[y*w+x]=1;area++;
      box[0]=Math.min(box[0],x);box[1]=Math.min(box[1],y);box[2]=Math.max(box[2],x+1);box[3]=Math.max(box[3],y+1);
    }
    if(area<n*.02||area>n*.75)fail(label+'抓不到清楚的家具輪廓，請確認背景與對比。');
    if(box[0]<=1||box[1]<=1||box[2]>=w-1||box[3]>=h-1)fail(label+'的家具碰到照片邊界，請使用完整入鏡的照片。');
    return {w,h,mask,box,area};
  }
  // Area-average RGBA to a long side of 500 px, the same in every browser.
  function downscale({width,height,data},size=SIZE){
    const k=Math.max(width,height)/size;
    if(k<=1)return {width,height,data};
    const w=Math.round(width/k),h=Math.round(height/k),out=new Uint8ClampedArray(w*h*4);
    const spans=(n,m)=>Array.from({length:m},(_,i)=>{const lo=i*n/m,hi=(i+1)*n/m,list=[];for(let s=Math.floor(lo);s<Math.ceil(hi)&&s<n;s++)list.push([s,Math.min(hi,s+1)-Math.max(lo,s)]);return list});
    const xs=spans(width,w),ys=spans(height,h);
    for(let y=0;y<h;y++)for(let x=0;x<w;x++){
      let r=0,g=0,b=0,a=0,total=0;
      for(const [j,v] of ys[y])for(const [i,u] of xs[x]){const o=(j*width+i)*4,f=u*v;r+=data[o]*f;g+=data[o+1]*f;b+=data[o+2]*f;a+=data[o+3]*f;total+=f}
      const o=(y*w+x)*4;out[o]=r/total;out[o+1]=g/total;out[o+2]=b/total;out[o+3]=a/total;
    }
    return {width:w,height:h,data:out};
  }
  // Area-average by a whole factor. Coverage stays fractional.
  function shrink({w,h,mask,box},k){
    const W2=Math.floor(w/k),H2=Math.floor(h/k),out=new Float32Array(W2*H2);
    for(let y=0;y<H2*k;y++)for(let x=0;x<W2*k;x++)out[Math.floor(y/k)*W2+Math.floor(x/k)]+=mask[y*w+x]/(k*k);
    return {w:W2,h:H2,mask:out,box:box.map(v=>v/k)};
  }
  function blur(src,w,h,r,out,tmp){
    const k=1/(2*r+1);
    for(let y=0;y<h;y++){
      let s=0;const o=y*w;
      for(let x=0;x<=r&&x<w;x++)s+=src[o+x];
      for(let x=0;x<w;x++){tmp[o+x]=s*k;if(x+r+1<w)s+=src[o+x+r+1];if(x>=r)s-=src[o+x-r]}
    }
    for(let x=0;x<w;x++){
      let s=0;
      for(let y=0;y<=r&&y<h;y++)s+=tmp[y*w+x];
      for(let y=0;y<h;y++){out[y*w+x]=s*k;if(y+r+1<h)s+=tmp[(y+r+1)*w+x];if(y>=r)s-=tmp[(y-r)*w+x]}
    }
    return out;
  }

  // ---- projection ------------------------------------------------------------
  function project(mesh,cam,target,size){
    const [az,el,D,s,cx,cy]=cam,k=size/SIZE;
    const d=[-Math.sin(az)*Math.cos(el),Math.cos(az)*Math.cos(el),-Math.sin(el)],r=[Math.cos(az),Math.sin(az),0],u=cross(r,d);
    const P=mesh.V,n=P.length/3,out=new Float64Array(n*2);
    for(let i=0;i<n;i++){
      const x=P[3*i]-target[0],y=P[3*i+1]-target[1],z=P[3*i+2]-target[2];
      const f=s*D*k/(x*d[0]+y*d[1]+z*d[2]+D);
      out[2*i]=cx*k+f*(x*r[0]+y*r[1]);out[2*i+1]=cy*k-f*(x*u[0]+y*u[1]+z*u[2]);
    }
    return out;
  }
  // Meshes are closed with outward faces, so faces turned away never add to the outline.
  function raster(mask,w,h,xy,F,both=false){
    for(let t=0;t<F.length;t+=3){
      const a=F[t]*2,b=F[t+1]*2,c=F[t+2]*2;
      let x0=xy[a],y0=xy[a+1],x1=xy[b],y1=xy[b+1],x2=xy[c],y2=xy[c+1],q;
      if(!both&&(x1-x0)*(y2-y0)-(y1-y0)*(x2-x0)>=0)continue;
      if(y0>y1){q=x0;x0=x1;x1=q;q=y0;y0=y1;y1=q}
      if(y1>y2){q=x1;x1=x2;x2=q;q=y1;y1=y2;y2=q}
      if(y0>y1){q=x0;x0=x1;x1=q;q=y0;y0=y1;y1=q}
      const top=Math.max(0,Math.ceil(y0-.5)),end=Math.min(h-1,Math.floor(y2-.5));
      for(let y=top;y<=end;y++){
        const p=y+.5,long=x0+(x2-x0)*(p-y0)/(y2-y0||1),short=p<y1?x0+(x1-x0)*(p-y0)/(y1-y0||1):x1+(x2-x1)*(p-y1)/(y2-y1||1);
        const from=Math.max(0,Math.ceil(Math.min(long,short)-.5)),to=Math.min(w,Math.floor(Math.max(long,short)-.5)+1);
        const row=y*w;
        for(let x=from;x<to;x++)mask[row+x]=1;
      }
    }
  }
  // Overlap between the model layers and one photo, optionally softened.
  function scorer(photo,soft,both){
    const {w,h}=photo,n=w*h,mask=new Float32Array(n),a=new Float32Array(n),tmp=new Float32Array(n);
    const goal=soft?blur(photo.mask,w,h,soft,new Float32Array(n),tmp):photo.mask;
    return (layers,cam,target)=>{
      mask.fill(0);
      for(const layer of layers)raster(mask,w,h,project(layer,cam,target,Math.max(w,h)),layer.F,both);
      const got=soft?blur(mask,w,h,soft,a,tmp):mask;
      let hit=0,all=0;
      for(let i=0;i<n;i++){const p=got[i],q=goal[i];if(p<q){hit+=p;all+=q}else{hit+=q;all+=p}}
      return all?hit/all:0;
    };
  }

  // ---- cameras ---------------------------------------------------------------
  // [azimuth, tilt, distance, pixels per mm at the target, centre x, centre y] in 500 px units.
  const CAMERA_STEPS=[.12,.06,500,.012,8,8];
  function firstCamera(layers,photo,label,target,reach){
    const cam=[AZIMUTH[label],.17,6*reach,1,0,0],k=SIZE/Math.max(photo.w,photo.h),box=photo.box.map(v=>v*k);
    const lo=[1e9,1e9],hi=[-1e9,-1e9];
    for(const layer of layers){
      const xy=project(layer,cam,target,SIZE);
      for(let i=0;i<xy.length;i++){const j=i&1;lo[j]=Math.min(lo[j],xy[i]);hi[j]=Math.max(hi[j],xy[i])}
    }
    cam[3]=((box[2]-box[0])/(hi[0]-lo[0])+(box[3]-box[1])/(hi[1]-lo[1]))/2;
    cam[4]=(box[0]+box[2])/2-cam[3]*(lo[0]+hi[0])/2;cam[5]=(box[1]+box[3])/2-cam[3]*(lo[1]+hi[1])/2;
    return cam;
  }
  function bounded(c,label,reach,wide){
    const az=AZIMUTH[label],span=label==='angle'||label==='reverse'?.45:wide||.05;
    c[0]=clamp(c[0],az-span,az+span);c[1]=clamp(c[1],.02,.45);c[2]=clamp(c[2],4*reach,12*reach);return c;
  }
  // wide relaxes the azimuth of front, back and side views for photos that are not quite square on.
  function* fitCamera(judge,layers,cam,target,label,scale,rounds,reach,wide,locked){
    const score=(l,c,t)=>judge(l,c,t)-(c[1]-.17)**2*2.5-(c[0]-AZIMUTH[label])**2*(label==='angle'||label==='reverse'?0:wide?.3:4)-Math.log(c[2]/(6.5*reach))**2*.03;
    let best=score(layers,cam,target),steps=CAMERA_STEPS.map(s=>s*scale);
    for(let round=0;round<rounds;round++){
      let moved=false;
      for(let i=0;i<6;i++)for(const sign of [1,-1]){
        if(locked?.includes(i))break;
        let gained=false;
        for(let again=0;again<6;again++){
          const next=cam.slice();next[i]+=sign*steps[i];bounded(next,label,reach,wide);
          const value=score(layers,next,target);
          yield;
          if(value<=best+1e-5)break;
          best=value;cam=next;gained=moved=true;
        }
        if(gained)break;
      }
      if(!moved){steps=steps.map(s=>s/2);if(steps[4]<.4)break}
    }
    return {cam,value:judge(layers,cam,target)};
  }

  // ---- joint solve -----------------------------------------------------------
  // Outline points of the model are matched to the nearest photo edge facing the same way,
  // then all cameras and all dimensions move together to close the gaps.
  const viewer=(cam,target)=>{
    const [az,el,D,s,cx,cy]=cam;
    const d=[-Math.sin(az)*Math.cos(el),Math.cos(az)*Math.cos(el),-Math.sin(el)],r=[Math.cos(az),Math.sin(az),0],u=cross(r,d);
    return {d,eye:sub(target,mul(d,D)),at:p=>{const q=sub(p,target),f=s*D/(dot(q,d)+D);return [cx+f*dot(q,r),cy-f*dot(q,u)]}};
  };
  function polyline(nodes){
    const points=W.curve(nodes),at=[0];
    for(let i=1;i<points.length;i++)at.push(at[i-1]+norm(sub(points[i],points[i-1])));
    return {points,at,total:at.at(-1)};
  }
  function on(line,t){
    const s=clamp(t,0,1)*line.total;let i=1;
    while(i<line.at.length-1&&line.at[i]<s)i++;
    const a=line.points[i-1],b=line.points[i],l=line.at[i]-line.at[i-1]||1;
    return add(a,mul(sub(b,a),(s-line.at[i-1])/l));
  }
  const sample=(mask,w,h,x,y)=>{
    x-=.5;y-=.5;const i=Math.floor(x),j=Math.floor(y),fx=x-i,fy=y-j;
    const at=(a,b)=>a<0||b<0||a>=w||b>=h?0:mask[b*w+a];
    return (at(i,j)*(1-fx)+at(i+1,j)*fx)*(1-fy)+(at(i,j+1)*(1-fx)+at(i+1,j+1)*fx)*fy;
  };
  // Signed distance along n from p to where the photo turns from furniture into background.
  function edge(photo,p,n,reach){
    const {mask,w,h}=photo;
    let best=null,last=sample(mask,w,h,p[0]-n[0]*reach,p[1]-n[1]*reach);
    for(let s=-reach+1;s<=reach;s++){
      const v=sample(mask,w,h,p[0]+n[0]*s,p[1]+n[1]*s);
      if(last>=.5&&v<.5){const hit=s-1+(last-.5)/(last-v||1);if(best===null||Math.abs(hit)<Math.abs(best))best=hit}
      last=v;
    }
    return best;
  }
  function vertexNormals(part){
    const n=part.vertices.map(()=>[0,0,0]);
    for(const [a,b,c] of part.faces){
      const v=part.vertices,f=cross(sub(v[b],v[a]),sub(v[c],v[a]));
      for(const i of [a,b,c])n[i]=add(n[i],f);
    }
    return n.map(v=>norm(v)?unit(v):[0,0,1]);
  }
  // Outline points of the photo with their outward direction. Cord-thin strands are left out.
  function outline(photo){
    const {w,h,mask}=photo,out=[];
    const soft=blur(mask,w,h,1,new Float32Array(w*h),new Float32Array(w*h));
    for(let y=2;y<h-2;y++)for(let x=2;x<w-2;x++){
      const i=y*w+x;
      if(mask[i]<.5||(mask[i-1]>=.5&&mask[i+1]>=.5&&mask[i-w]>=.5&&mask[i+w]>=.5))continue;
      const gx=soft[i+1]-soft[i-1],gy=soft[i+w]-soft[i-w],len=Math.hypot(gx,gy);
      if(len<.15)continue;
      const n=[-gx/len,-gy/len],p=[x+.5+n[0]*.5,y+.5+n[1]*.5];
      if([2,4,6].every(d=>sample(mask,w,h,p[0]-n[0]*d,p[1]-n[1]*d)>.5))out.push({p,n});
    }
    const step=Math.max(1,out.length/260);
    return Array.from({length:Math.floor(out.length/step)},(_,k)=>out[Math.floor(k*step)]);
  }
  // Correspondences for one view under the current shape and camera.
  function matches(shape,cam,target,photo,mask,reach){
    const eye=viewer(cam,target),out=[],seen=[],w=photo.w,h=photo.h;
    const add2=(source,p3,side)=>{
      const p=eye.at(p3),q=eye.at(add(p3,mul(side,6))),len=Math.hypot(q[0]-p[0],q[1]-p[1]);
      if(len<.5)return;
      const n=[(q[0]-p[0])/len,(q[1]-p[1])/len];
      // Only true outline points: empty just outside, solid just inside.
      if(sample(mask,w,h,p[0]+n[0]*2.2,p[1]+n[1]*2.2)>.5||sample(mask,w,h,p[0]-n[0]*1.5,p[1]-n[1]*1.5)<.5)return;
      seen.push({source,p,n});
      const hit=edge(photo,p,n,reach);
      if(hit!==null)out.push({...source,n,q:[p[0]+n[0]*hit,p[1]+n[1]*hit]});
    };
    shape.lines.forEach((line,path)=>{
      const count=Math.ceil(line.total/16),mirrors=[1,-1];
      for(const mirror of mirrors)for(let i=0;i<=count;i++){
        const t=i/count,c=on(line,t),ahead=sub(on(line,t+.01),on(line,t-.01));
        const radius=shape.radius(path,t),centre=[c[0]*mirror,c[1],c[2]],dir=[ahead[0]*mirror,ahead[1],ahead[2]];
        const view=sub(centre,eye.eye),normal=cross(dir,view);
        if(norm(normal)<1e-6)continue;
        for(const sign of [1,-1]){
          const off=mul(unit(normal),sign*radius);
          add2({tube:path,t,mirror,off},add(centre,off),mul(unit(normal),sign));
        }
      }
    });
    shape.cushions.forEach((part,index)=>{
      const normals=vertexNormals(part),found=[];
      for(let i=0;i<part.vertices.length;i++){
        const v=add(part.vertices[i],part.position);
        if(Math.abs(dot(normals[i],unit(sub(v,eye.eye))))<.3)found.push([i,v]);
      }
      const step=Math.max(1,found.length/110);
      for(let k=0;k<found.length;k+=step){const [i,v]=found[Math.floor(k)];add2({part:index,vertex:i},v,normals[i])}
    });
    // And the other way round, so a leg the model has not reached yet still pulls.
    for(const {p,n} of photo.outline){
      let best=null,far=reach*reach;
      for(const m of seen){
        const dx=p[0]-m.p[0],dy=p[1]-m.p[1],d=dx*dx+dy*dy;
        if(d<far&&m.n[0]*n[0]+m.n[1]*n[1]>.8){far=d;best=m}
      }
      if(best)out.push({...best.source,n,q:p});
    }
    return out;
  }
  const locate3=(shape,m)=>{
    if(m.part!==undefined){const p=shape.cushions[m.part];return add(p.vertices[m.vertex],p.position)}
    const c=on(shape.lines[m.tube],m.t);
    return add([c[0]*m.mirror,c[1],c[2]],m.off);
  };
  function cholesky(A,b){
    const n=b.length,L=A.map(r=>r.slice());
    for(let j=0;j<n;j++){
      for(let k=0;k<j;k++)L[j][j]-=L[j][k]**2;
      if(!(L[j][j]>1e-12))return null;
      L[j][j]=Math.sqrt(L[j][j]);
      for(let i=j+1;i<n;i++){for(let k=0;k<j;k++)L[i][j]-=L[i][k]*L[j][k];L[i][j]/=L[j][j]}
    }
    const y=b.slice();
    for(let i=0;i<n;i++){for(let k=0;k<i;k++)y[i]-=L[i][k]*y[k];y[i]/=L[i][i]}
    for(let i=n-1;i>=0;i--){for(let k=i+1;k<n;k++)y[i]-=L[k][i]*y[k];y[i]/=L[i][i]}
    return y;
  }

  // ---- shape -----------------------------------------------------------------
  const flat=meshes=>{
    let nv=0,nf=0;
    for(const m of meshes){nv+=m.vertices.length;nf+=m.faces.length}
    const V=new Float64Array(nv*3),F=new Int32Array(nf*3);let v=0,f=0;
    for(const m of meshes){
      const base=v/3;
      for(const p of m.vertices){V[v++]=p[0];V[v++]=p[1];V[v++]=p[2]}
      for(const t of m.faces){F[f++]=t[0]+base;F[f++]=t[1]+base;F[f++]=t[2]+base}
    }
    return {V,F};
  };
  // Vertex clustering keeps cushion silhouettes while drawing many times faster.
  function thin(part,cell){
    const ids=new Map(),sum=[],map=part.vertices.map(v=>{
      const k=v.map(x=>Math.round(x/cell)).join();
      if(!ids.has(k)){ids.set(k,sum.length);sum.push([0,0,0,0])}
      const s=sum[ids.get(k)];s[0]+=v[0];s[1]+=v[1];s[2]+=v[2];s[3]++;
      return ids.get(k);
    });
    const vertices=sum.map(s=>[s[0]/s[3],s[1]/s[3],s[2]/s[3]]);
    const faces=part.faces.map(f=>f.map(i=>map[i])).filter(([a,b,c])=>a!==b&&b!==c&&a!==c);
    return {...part,vertices,faces};
  }
  const length=ps=>ps.reduce((s,p,i)=>i?s+norm(sub(p,ps[i-1])):0,0);
  function along(ps,s){
    for(let i=1;i<ps.length;i++){const l=norm(sub(ps[i],ps[i-1]));if(s<=l)return add(ps[i-1],mul(sub(ps[i],ps[i-1]),s/(l||1)));s-=l}
    return ps.at(-1);
  }
  function gap(p,line){
    let best=1e18;
    for(let i=1;i<line.length;i++){
      const a=line[i-1],d=sub(line[i],a),t=clamp(dot(sub(p,a),d)/(dot(d,d)||1),0,1);
      best=Math.min(best,norm(sub(p,add(a,mul(d,t)))));
    }
    return best;
  }

  /* Rewrite the traced centre lines as a few named dimensions. The frame is a straight front
     leg, one corner, four points round the arm and back, and a level run into the middle. */
  function describe(paths){
    const frame=paths.find(p=>p.role==='frame'),ring=paths.find(p=>p.role==='ring'),legs=paths.filter(p=>p.role==='leg');
    if(!frame||!ring||legs.length>1||paths.length!==2+legs.length)fail('照片校正需要一條主框、一個座圈與最多一組後腳，請先描管或補齊管件。');
    const x={},line=W.curve(frame.nodes),foot=line[0],end=line.at(-1),height=Math.max(...line.map(p=>p[2]));
    if(foot[2]>5||Math.abs(end[0])>.5||foot[0]<40)fail('主框需從右側腳端走到中線，才能對照片校正。');
    const reach=3*frame.radius;
    let corner=line.findIndex(p=>Math.hypot(p[0]-foot[0],p[1]-foot[1])>reach&&p[2]>.45*height);
    if(corner<0)fail('主框看不出前腳與扶手的轉折，無法校正。');
    const upright=line.slice(0,corner).filter(p=>p[2]>.35*height&&p[2]<.8*height),stem=upright.at(-1)||foot;
    Object.assign(x,{fx:foot[0],fy:foot[1],cx:stem[0],cy:stem[1],cz:line[corner][2]});
    const rest=line.slice(corner),total=length(rest),mids=[.22,.45,.66,.83].map(t=>along(rest,t*total));
    mids.forEach((p,i)=>Object.assign(x,{['x'+i]:p[0],['y'+i]:p[1],['z'+i]:p[2]}));
    Object.assign(x,{x4:Math.max(30,along(rest,.95*total)[0]),ey:end[1],ez:end[2]});
    let leg=null;
    if(legs.length){
      const l=W.curve(legs[0].nodes),peak=Math.max(...l.map(p=>p[2]));
      const knee=l.find(p=>p[2]>=.82*peak),top=l.find(p=>p[2]>=.97*peak);
      Object.assign(x,{lx:l[0][0],ly:l[0][1],kx:knee[0],ky:knee[1],kz:knee[2],ty:top[1]});
      leg=legs[0];
    }
    const xs=ring.nodes.map(n=>n[0]),ys=ring.nodes.map(n=>n[1]),yf=Math.min(...ys),yb=Math.max(...ys),mid=(yf+yb)/2;
    const widest=side=>Math.max(...ring.nodes.filter(n=>side(n[1])&&n[0]>1).map(n=>n[0]),.6*Math.max(...xs));
    Object.assign(x,{rz:ring.nodes[0][2],yf,yb,xf:widest(y=>y<mid),xb:widest(y=>y>=mid),rf:45,rb:36,tube:1});
    Object.assign(x,{bsx:1,bsz:1,bdy:0,bdz:0,ssx:1,ssy:1,ssz:1,sdy:0});
    const make=v=>{
      const r=v.tube,n=a=>a.map(q=>Math.round(q*10)/10);
      const f=[[v.fx,v.fy,0],[v.cx,v.cy,v.cz,50],...[0,1,2,3].map(i=>[v['x'+i],v['y'+i],v['z'+i]]),[v.x4,v.ey,v.ez],[0,v.ey,v.ez]].map(n);
      const out=[{...frame,radius:n([frame.radius*r])[0],nodes:f}];
      if(leg){
        const back=W.curve(f).slice(2).filter(p=>p[2]>.6*v.cz),top=back.reduce((a,p)=>Math.abs(p[1]-v.ty)<Math.abs(a[1]-v.ty)?p:a);
        out.push({...leg,radius:n([leg.radius*r])[0],nodes:[n([v.lx,v.ly,0]),n([v.kx,v.ky,Math.min(v.kz,top[2]-25),200]),n(top)]});
      }
      out.push({...ring,loop:true,radius:n([ring.radius*r])[0],nodes:[[0,v.yf,v.rz],[v.xf,v.yf,v.rz,v.rf],[v.xb,v.yb,v.rz,v.rb],[0,v.yb,v.rz]].map(n)});
      return out;
    };
    // Bring the control points onto the traced line before looking at any photo.
    const error=v=>{const nodes=make(v)[0].nodes,got=W.curve(nodes);let s=nodes.reduce((t,n,i)=>t+(i?Math.max(0,30-norm(sub(n.slice(0,3),nodes[i-1].slice(0,3))))**2*20:0),0);for(let i=0;i<=30;i++){const g=gap(along(line,length(line)*i/30),got),k=gap(along(got,length(got)*i/30),line);s+=g*g+k*k}return s};
    let best=error(x);
    const free=['cx','cy','cz','x4',...[0,1,2,3].flatMap(i=>['x'+i,'y'+i,'z'+i])];
    for(let step=24;step>2;step/=2)for(let pass=0;pass<4;pass++)for(const k of free)for(const s of [step,-step]){
      const next={...x,[k]:x[k]+s},value=error(next);
      if(value<best){best=value;x[k]=next[k];break}
    }
    return {x,make,leg:!!leg};
  }

  function limits(x){
    const out={};
    for(const [k,v] of Object.entries(x)){
      const range=k==='tube'?[.78,1.08]:/^(bs|ss)/.test(k)?[.9,1.12]:/^(bd|sd)/.test(k)?[-70,70]:k==='rf'||k==='rb'?[20,90]:
        k==='ty'?[v-60,v+60]:[v-110,v+110];
      out[k]={lo:range[0],hi:range[1],step:k==='tube'?.06:/^(bs|ss)/.test(k)?.05:30};
    }
    return out;
  }
  function sane(paths){
    const f=paths[0].nodes,r=paths.at(-1);
    // From the corner back to the middle the frame only travels rearwards and inwards.
    for(let i=2;i<f.length;i++)if(f[i][1]<f[i-1][1]-12||f[i][0]>f[i-1][0]+(i>3?22:60))return false;
    if(paths.some(p=>p.nodes.some((n,i)=>i&&norm(sub(n.slice(0,3),p.nodes[i-1].slice(0,3)))<8)))return false;
    if(f[0][0]<40||r.nodes[1][0]<60||r.nodes[2][0]<60||r.nodes[2][1]-r.nodes[0][1]<150)return false;
    const leg=paths.length===3&&paths[1].nodes;
    return !leg||(leg[0][0]>40&&leg[1][2]>.4*f[1][2]&&leg[2][2]>=leg[1][2]);
  }

  // What a bent tube does not do: hollow the plan view, dip along the rising arm, or kink
  // where the rear leg meets the frame. One value per place, zero when fine.
  function bends(paths){
    const n=paths[0].nodes,seg=i=>sub(n[i].slice(0,3),n[i-1].slice(0,3)),out=[];
    for(let i=2;i<n.length-1;i++){
      const a=seg(i),b=seg(i+1),flat=Math.hypot(a[0],a[1])*Math.hypot(b[0],b[1])||1;
      out.push(Math.max(0,-(a[0]*b[1]-a[1]*b[0])/flat-.04),Math.max(0,.8-dot(unit(a),unit(b))));
    }
    for(let i=2;i<n.length;i++)out.push(Math.max(0,n[i-1][2]-n[i][2]-6)/60);
    if(paths.length===3){
      const [foot,knee,top]=paths[1].nodes.map(q=>q.slice(0,3));
      out.push(Math.max(0,.85-dot(unit(sub(knee,foot)),unit(sub(top,knee)))));
    }else out.push(0);
    // The seat ring sits inside the legs: front spread against the front leg, back against the rear.
    const ring=paths.at(-1).nodes,legAt=(line,z)=>{for(let i=1;i<line.length;i++)if((line[i-1][2]-z)*(line[i][2]-z)<=0&&line[i][2]!==line[i-1][2])return line[i-1][0]+(line[i][0]-line[i-1][0])*(z-line[i-1][2])/(line[i][2]-line[i-1][2]);return line[0][0]};
    out.push(Math.max(0,ring[1][0]-legAt(n,ring[0][2]))/20,paths.length===3?Math.max(0,ring[2][0]-legAt(paths[1].nodes,ring[0][2]))/20:0);
    return out;
  }

  function defaultWeave(paths,weave){
    if(!weave)return null;
    const d=W.defaults(paths)||{},out={...d,...weave};
    // Lengths left on automatic follow the new centre lines.
    for(const k of ['sleeve','upper','lower','count'])if(weave.auto?.includes(k)&&d[k]!==undefined)out[k]=d[k];
    delete out.auto;
    return out;
  }

  function measures(shape,size){
    const [f]=shape.paths,leg=shape.paths.length===3?shape.paths[1]:null,ring=shape.paths.at(-1);
    return {width:size[0],depth:size[1],height:size[2],frontFoot:f.nodes[0][0],frontFootY:f.nodes[0][1],
      rearFoot:leg?leg.nodes[0][0]:null,rearFootY:leg?leg.nodes[0][1]:null,armHeight:f.nodes[1][2],
      backHeight:f.at?f.at(-1)[2]:f.nodes.at(-1)[2],seatRingWidth:2*Math.max(ring.nodes[1][0],ring.nodes[2][0])};
  }

  function softOf(x){
    return {soft_back:{scale:[x.bsx,1,x.bsz],shift:[0,x.bdy,x.bdz]},soft_seat:{scale:[x.ssx,x.ssy,x.ssz],shift:[0,x.sdy,0]}};
  }

  /* input: {parts, plan:{paths,origin}, weave|null, options:{fitSeat,backWidth},
     dimensions:{width,depth,height}, photos:[{view,image}]} */
  function* calibrate(input){
    const {plan,dimensions,options={},photos}=input,origin=plan.origin||[0,0,0];
    const goal=[dimensions?.width,dimensions?.depth,dimensions?.height];
    if(!goal.every(v=>v>100&&v<5000))fail('請先輸入已知的外框寬、深、高（mm）。');
    const views=(photos||[]).filter(p=>Object.hasOwn(AZIMUTH,p.view));
    if(views.length<2||views.length>4)fail('照片校正需要 2 至 4 張已標示視角的完整照片，目前可用 '+views.length+' 張。');
    if(!views.some(p=>p.view==='front'||p.view==='back')&&!views.some(p=>p.view==='angle'||p.view==='reverse'))
      fail('缺少正面、背面或斜視照片，無法判斷寬度。');
    if(views.every(p=>p.view==='front'||p.view==='back'))fail('缺少側面或斜視照片，無法判斷深度。');
    const sets=views.map(p=>{const full=segment(p.image,NAMES[p.view]+'照片');full.outline=outline(full);return {view:p.view,full,half:shrink(full,2),third:shrink(full,3)}});

    const start=describe(plan.paths),keep=input.parts.map(p=>thin(p,24)),target=[0,0,goal[2]/2];
    let cushionKey='',cushionLayer=null,cushionParts=null,drawnKey='',drawn=null;
    function shape(x){
      const paths=start.make(x),spec={paths,origin,soft:softOf(x)},weave=defaultWeave(paths,input.weave);
      const frameKey=JSON.stringify([paths,weave]);
      if(frameKey!==drawnKey){drawn=flat(W.meshes({paths,weave,lod:true}).map(m=>m[2]));drawnKey=frameKey}
      const frame=drawn;
      const key=JSON.stringify([spec.soft,frameKey]);
      if(key!==cushionKey){
        cushionParts=W.cushions(keep,{...spec,weave},options).map(p=>({...p,position:sub(p.position,origin)}));
        cushionLayer=flat(cushionParts.map(p=>({vertices:p.vertices.map(v=>add(v,p.position)),faces:p.faces})));
        cushionKey=key;
      }
      const lines=paths.map(p=>polyline(p.nodes)),wrap=weave?.sleeve?weave.cord*.85:0;
      // Wrapped stretches of the frame and ring look thicker than the bare tube.
      const radius=(i,t)=>paths[i].radius+(paths[i].role==='ring'||paths[i].role==='frame'&&(1-t)*lines[i].total<(weave?.sleeve||0)?wrap:0);
      return {paths,lines,radius,soft:spec.soft,cushions:cushionParts,layers:[frame,cushionLayer]};
    }
    const initial={...start.x},first=shape(initial);
    const reach=Math.max(...goal),bound=limits(initial),keys=Object.keys(initial);

    // Cameras for the traced shape, including a check that each label really fits best.
    const cameras=[],before=[];
    for(let i=0;i<sets.length;i++){
      const {view,third,half,full}=sets[i],soft=scorer(third,2);
      let got=yield* fitCamera(soft,first.layers,firstCamera(first.layers,third,view,target,reach),target,view,1,30,reach);
      for(const other of ['front','back','right','side']){
        // Front and back outlines, like the two sides, are too alike to tell apart.
        if(Math.abs(Math.sin(AZIMUTH[other]-AZIMUTH[view]))<.7)continue;
        const trial=yield* fitCamera(soft,first.layers,firstCamera(first.layers,third,other,target,reach),target,other,1,8,reach);
        if(scorer(third,0)(first.layers,trial.cam,target)>scorer(third,0)(first.layers,got.cam,target)+.08)
          fail(NAMES[view]+'照片的輪廓比較像「'+NAMES[other]+'」，視角標示可能矛盾。');
      }
      const exact=yield* fitCamera(scorer(half,0),first.layers,got.cam,target,view,.4,16,reach);
      const real=scorer(full,0)(first.layers,exact.cam,target);
      if(real<.45)fail(NAMES[view]+'照片與模型的重疊率只有 '+Math.round(real*100)+'%，請確認是同一件家具且視角正確。');
      if(view==='front'||view==='back'){exact.cam[0]=AZIMUTH[view];exact.cam[4]=(full.box[0]+full.box[2])/2}
      cameras.push(exact.cam);before.push(real);
      yield {progress:.02+.18*(i+1)/sets.length,stage:'求解相機'};
    }

    const size=s=>{
      const lo=[1e9,1e9,1e9],hi=[-1e9,-1e9,-1e9];
      for(const {V} of s.layers)for(let i=0;i<V.length;i++){const k=i%3;if(V[i]<lo[k])lo[k]=V[i];if(V[i]>hi[k])hi[k]=V[i]}
      return {size:hi.map((v,k)=>v-lo[k]),mid:hi.map((v,k)=>(v+lo[k])/2)};
    };
    // Residuals that do not come from the photos: known size, mild memory of the traced
    // shape, smooth tubes and ordinary product photography.
    function priors(s,x,cams){
      const out=[],{size:got,mid}=size(s);
      got.forEach((d,k)=>out.push((d-goal[k])/1.2));
      out.push(mid[1]/5);
      for(const k of keys)out.push((x[k]-initial[k])/(bound[k].step*4));
      for(const b of bends(s.paths))out.push(b*60);
      cams.forEach((c,i)=>{
        const view=sets[i].view,slant=view==='angle'||view==='reverse';
        out.push((c[0]-AZIMUTH[view])/(slant?.06:.003),(c[1]-.17)/.06,Math.log(c[2]/(6.5*reach))/.25);
      });
      // Photos of one product are usually one shoot: similar height and distance.
      const level=cams.reduce((t,c)=>t+c[1],0)/cams.length,far=cams.reduce((t,c)=>t+Math.log(c[2]),0)/cams.length;
      for(const c of cams)out.push((c[1]-level)/.006,(Math.log(c[2])-far)/.05);
      // The furniture is mirrored, so a head-on photo is centred on its own middle.
      cams.forEach((c,i)=>{const {view,full}=sets[i];if(view==='front'||view==='back')out.push((c[4]-(full.box[0]+full.box[2])/2)/.15)});
      return out;
    }

    const CAMERA_EPS=[.002,.002,25,.0004,.25,.25];
    const eps=k=>/^(bs|ss)/.test(k)||k==='tube'?.008:2;
    function* solve(x,cams,schedule,progress){
      let lambda=1e-2,now=shape(x);
      for(let turn=0;turn<schedule.length;turn++){
        const gapLimit=schedule[turn],sets2=[];
        for(let i=0;i<sets.length;i++){
          const photo=sets[i].full,mask=new Float32Array(photo.w*photo.h);
          for(const layer of now.layers)raster(mask,photo.w,photo.h,project(layer,cams[i],target,SIZE),layer.F);
          sets2.push(matches(now,cams[i],target,photo,mask,gapLimit));
        }
        yield;
        const soft=Math.max(2,gapLimit*.2);
        // Views count equally however many outline points each one has.
        const weight=sets2.map(list=>Math.sqrt(400/Math.max(120,list.length)));
        const gaps=(s,cam,i)=>{const eye=viewer(cam,target);return sets2[i].map(m=>{const p=eye.at(locate3(s,m));return ((p[0]-m.q[0])*m.n[0]+(p[1]-m.q[1])*m.n[1])*weight[i]/2})};
        const base=sets2.map((_,i)=>gaps(now,cams[i],i)),prior=priors(now,x,cams);
        const scale=base.map(list=>list.map(r=>{const a=Math.abs(r)/(soft/2);return a>1?1/Math.sqrt(a):1}));
        const stack=(data,extra)=>{const out=[];data.forEach((l,i)=>l.forEach((r,k)=>out.push(r*scale[i][k])));for(const r of extra)out.push(r);return out};
        const r0=stack(base,prior),columns=[],steps=[];
        for(const k of keys){
          const h=x[k]+eps(k)>bound[k].hi?-eps(k):eps(k),next={...x,[k]:x[k]+h},s=shape(next);
          const r=stack(sets2.map((_,i)=>gaps(s,cams[i],i)),priors(s,next,cams));
          columns.push(r.map((v,j)=>(v-r0[j])/h));steps.push(h);
          yield;
        }
        for(let c=0;c<cams.length;c++)for(let j=0;j<6;j++){
          const h=CAMERA_EPS[j],moved=cams.slice();moved[c]=cams[c].slice();moved[c][j]+=h;
          const r=stack(sets2.map((_,i)=>i===c?gaps(now,moved[c],i):base[i]),priors(now,x,moved));
          columns.push(r.map((v,k)=>(v-r0[k])/h));
        }
        const n=columns.length,JtJ=columns.map(()=>new Array(n).fill(0)),g=new Array(n).fill(0);
        for(let a=0;a<n;a++){
          const A=columns[a];
          for(let j=0;j<r0.length;j++)g[a]-=A[j]*r0[j];
          for(let b=0;b<=a;b++){const B=columns[b];let s=0;for(let j=0;j<r0.length;j++)s+=A[j]*B[j];JtJ[a][b]=JtJ[b][a]=s}
        }
        yield;
        const cost=r=>r.reduce((s,v)=>s+v*v,0),old=cost(r0);
        for(let attempt=0;attempt<5;attempt++){
          const damped=JtJ.map((row,a)=>row.map((v,b)=>a===b?v*(1+lambda)+1e-6:v)),step=cholesky(damped,g);
          if(step){
            const next={...x};
            keys.forEach((k,a)=>{next[k]=clamp(x[k]+clamp(step[a],-bound[k].step*1.5,bound[k].step*1.5),bound[k].lo,bound[k].hi)});
            const moved=cams.map((c,i)=>bounded(c.map((v,j)=>v+step[keys.length+i*6+j]),sets[i].view,reach));
            if(sane(start.make(next))){
              const s=shape(next),value=cost(stack(sets2.map((_,i)=>gaps(s,moved[i],i)),priors(s,next,moved)));
              yield;
              if(value<old){x=next;cams=moved;now=s;lambda=Math.max(1e-4,lambda/4);break}
            }
          }
          lambda*=8;
        }
        yield progress(turn/schedule.length);
      }
      return {x,cams,shape:now};
    }
    const overlap=(s,cams)=>sets.map((set,i)=>scorer(set.full,0)(s.layers,cams[i],target));
    const mean=a=>a.reduce((s,v)=>s+v,0)/a.length;

    // Generated models get leg spacing most wrong. Solve from a few different starting
    // widths and keep whichever ends up matching the photos best.
    let best=null;
    const starts=[[0,0],[35,-35],[45,0],[0,-45]];
    for(let k=0;k<starts.length;k++){
      const seed={...initial};
      for(const [names,offset] of [[['fx','cx'],starts[k][0]],[['lx','kx'],starts[k][1]]])for(const n of names)if(n in seed)seed[n]=clamp(seed[n]+offset,bound[n].lo,bound[n].hi);
      if(!sane(start.make(seed)))continue;
      const got=yield* solve(seed,cameras.map(c=>c.slice()),[32,26,20,16,12],t=>({progress:.2+.45*(k+t)/starts.length,stage:'比對腳位'}));
      const value=mean(overlap(got.shape,got.cams));
      if(!best||value>best.value)best={...got,value};
    }
    let long=yield* solve(best.x,best.cams,[24,20,16,13,11,9,8,7,6,5,4,4],t=>({progress:.65+.16*t,stage:'調整管架'}));
    long.value=mean(overlap(long.shape,long.cams));
    // A second pass with a wider search recovers edges that were out of reach the first time.
    const again=yield* solve(long.x,long.cams,[16,12,9,7,5,4],t=>({progress:.81+.16*t,stage:'精修'}));
    if(mean(overlap(again.shape,again.cams))>long.value)long=again;
    // Cushions and cords hide most of the seat ring, so the photos barely place it. Two tubes
    // cannot share space: keep its corners at least both radii inside the legs.
    const x={...long.x},fitted=start.make(x),ring=fitted.at(-1);
    for(const [key,leg] of [['xf',fitted[0]],['xb',fitted.length===3?fitted[1]:null]]){
      if(!leg)continue;
      const line=leg.nodes,z=ring.nodes[0][2];
      for(let i=1;i<line.length;i++)if((line[i-1][2]-z)*(line[i][2]-z)<=0&&line[i][2]!==line[i-1][2]){
        const at=line[i-1][0]+(line[i][0]-line[i-1][0])*(z-line[i-1][2])/(line[i][2]-line[i-1][2]);
        x[key]=Math.max(bound[key].lo,Math.min(x[key],at-ring.radius-leg.radius));
        break;
      }
    }
    const last=shape(x),after=[];
    for(let i=0;i<sets.length;i++){
      cameras[i]=(yield* fitCamera(scorer(sets[i].half,0),last.layers,long.cams[i],target,sets[i].view,.2,14,reach)).cam;
      after.push(scorer(sets[i].full,0)(last.layers,cameras[i],target));
    }
    const report={views:sets.map((s,i)=>({view:s.view,label:NAMES[s.view],before:before[i],after:after[i]})),before:mean(before),after:mean(after),
      dimensions:{before:measures(first,size(first).size),after:measures(last,size(last).size),target:goal}};
    const worse=report.views.find(v=>v.after<v.before-.03),off=size(last).size.findIndex((d,k)=>Math.abs(d/goal[k]-1)>.04);
    const reason=report.after-report.before<.015?'校正後的重疊率沒有明顯改善':worse?worse.label+'照片明顯退步':
      report.after<.6?'照片與模型差異過大':off>=0?'無法同時符合照片與已知的外框'+'寬深高'[off]:'';
    return {ok:!reason,reason:reason?reason+'，保留原線。':'',paths:last.paths,soft:last.soft,origin,report,cameras};
  }

  // Run the generator in short slices so the page stays responsive and can cancel.
  function run(job,{progress,cancelled=()=>false,slice=40,pause=fn=>setTimeout(fn,0)}={}){
    return new Promise((resolve,reject)=>{
      const step=()=>{
        try{
          if(cancelled())return resolve(null);
          const until=Date.now()+slice;let note=null;
          for(;;){
            const r=job.next();
            if(r.done)return resolve(r.value);
            if(r.value)note=r.value;
            if(Date.now()>=until)break;
          }
          if(note)progress?.(note);
          pause(step);
        }catch(e){reject(e)}
      };
      pause(step);
    });
  }
  function solve(input){const job=calibrate(input);for(;;){const r=job.next();if(r.done)return r.value}}

  return {downscale,segment,shrink,project,raster,scorer,firstCamera,fitCamera,flat,describe,calibrate,run,solve,AZIMUTH,NAMES,SIZE};
});
