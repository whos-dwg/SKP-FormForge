/* Follow round tubes through fused triangle meshes. World millimetres, front is -Y, Z is up. */
(function(root,factory){
  if(typeof module==='object'&&module.exports)module.exports=factory(require('./model_viewport').geometry,require('./mesh_contact'));
  else root.TubeTrace=factory(root.FurnitureGeometry,root.MeshContact);
})(globalThis,function(G,M){
  'use strict';
  const {add,sub,mul,dot,cross,norm,unit}=M;
  const BINS=24;
  const lerp=(a,b,t)=>add(a,mul(sub(b,a),t));

  function index(recipe,root_transform){
    const scene=G.buildRecipe(recipe,root_transform),cell=30,grid=new Map();
    const tris=scene.triangles.map(t=>t.indices.map(i=>scene.vertices[i]));
    tris.forEach((t,n)=>{
      const lo=[0,1,2].map(k=>Math.floor(Math.min(t[0][k],t[1][k],t[2][k])/cell));
      const hi=[0,1,2].map(k=>Math.floor(Math.max(t[0][k],t[1][k],t[2][k])/cell));
      for(let x=lo[0];x<=hi[0];x++)for(let y=lo[1];y<=hi[1];y++)for(let z=lo[2];z<=hi[2];z++){
        const key=x+','+y+','+z;
        if(!grid.has(key))grid.set(key,[]);
        grid.get(key).push(n);
      }
    });
    function near(p,r){
      const out=new Set(),lo=p.map(v=>Math.floor((v-r)/cell)),hi=p.map(v=>Math.floor((v+r)/cell));
      for(let x=lo[0];x<=hi[0];x++)for(let y=lo[1];y<=hi[1];y++)for(let z=lo[2];z<=hi[2];z++)
        for(const n of grid.get(x+','+y+','+z)||[])out.add(n);
      return [...out].map(n=>tris[n]);
    }
    return {tris,near,bounds:scene.bounds,parts:scene.triangles.map(t=>t.partId)};
  }

  function frame(d){
    const u=unit(cross(d,Math.abs(d[2])<.9?[0,0,1]:[0,1,0]));
    return [u,cross(d,u)];
  }

  // Cut the surface with a plane and sample the cut near the expected axis.
  function section(tris,p,d,reach,space){
    const [u,v]=frame(d),pts=[];
    for(const t of tris){
      const h=t.map(q=>dot(sub(q,p),d)),cut=[];
      for(let i=0;i<3;i++){
        const j=(i+1)%3;
        if((h[i]<0)!==(h[j]<0))cut.push(lerp(t[i],t[j],h[i]/(h[i]-h[j])));
      }
      if(cut.length<2)continue;
      const n=Math.max(1,Math.ceil(norm(sub(cut[1],cut[0]))/space));
      for(let i=0;i<=n;i++){
        const q=sub(lerp(cut[0],cut[1],i/n),p),a=dot(q,u),b=dot(q,v);
        if(a*a+b*b<reach*reach)pts.push([a,b]);
      }
    }
    return {pts,u,v};
  }

  function score(pts,a,b,r,band){
    const bins=new Uint8Array(BINS);let inner=0;
    for(const [x,y] of pts){
      const d=Math.hypot(x-a,y-b);
      if(Math.abs(d-r)<band)bins[Math.floor((Math.atan2(y-b,x-a)/Math.PI+1)*BINS/2)%BINS]=1;
      else if(d<r*.6)inner++;
    }
    let n=0;for(const x of bins)n+=x;
    return n-Math.min(8,inner*.5);
  }

  // Deterministic circle search. Clutter from ropes or cushions is ignored.
  function circle(pts,r0,free){
    if(pts.length<8)return null;
    let best=null;const n=pts.length,tries=150;
    for(let k=0;k<tries;k++){
      const [p,q,s]=[pts[(k*7919)%n],pts[(k*104729+Math.floor(n/3))%n],pts[(k*1299709+Math.floor(2*n/3))%n]];
      const ax=q[0]-p[0],ay=q[1]-p[1],bx=s[0]-p[0],by=s[1]-p[1],det=2*(ax*by-ay*bx);
      if(Math.abs(det)<1e-3)continue;
      const A=ax*ax+ay*ay,B=bx*bx+by*by,cx=(by*A-ay*B)/det,cy=(ax*B-bx*A)/det,r=Math.hypot(cx,cy);
      if(r<r0*(free?.5:.72)||r>r0*(free?1.8:1.32))continue;
      const a=p[0]+cx,b=p[1]+cy;
      const f=score(pts,a,b,r,Math.max(.7,r*.13))-(free?0:2*Math.abs(r/r0-1))-.15*Math.hypot(a,b)/r0;
      if(!best||f>best.f)best={f,a,b,r};
    }
    if(!best)return null;
    // Least-squares refinement on the supporting points only.
    for(let k=0;k<4;k++){
      let sx=0,sy=0,sr=0,m=0;const band=Math.max(.8,best.r*.15);
      const use=pts.filter(([x,y])=>Math.abs(Math.hypot(x-best.a,y-best.b)-best.r)<band);
      if(use.length<8)break;
      for(const [x,y] of use){const d=Math.hypot(x-best.a,y-best.b)||1;sr+=d;m++}
      const r=sr/m;
      for(const [x,y] of use){const d=Math.hypot(x-best.a,y-best.b)||1;sx+=(x-best.a)*(1-r/d);sy+=(y-best.b)*(1-r/d)}
      best={...best,a:best.a+1.6*sx/m,b:best.b+1.6*sy/m,r};
    }
    best.bins=score(pts,best.a,best.b,best.r,Math.max(.9,best.r*.16));
    return best;
  }

  function fit(mesh,p,d,r,free=false){
    const s=section(mesh.near(p,r*2.4),p,d,r*(free?2.6:2.1),r/5);
    const c=circle(s.pts,r,free);
    return c&&{point:add(p,add(mul(s.u,c.a),mul(s.v,c.b))),r:c.r,bins:c.bins};
  }

  function march(mesh,start,dir,r0,stop,limit){
    const path=[];let p=start,d=unit(dir),r=r0,turn=[0,0,0],lost=0;
    for(let k=0;k<limit;k++){
      const step=r*.8,ahead=unit(add(d,turn)),[u,v]=frame(ahead);
      let best=null;
      for(const [a,b] of [[0,0],[.22,0],[-.22,0],[0,.22],[0,-.22],[.45,0],[-.45,0],[0,.45],[0,-.45]]){
        const e=unit(add(ahead,add(mul(u,a),mul(v,b))));
        const f=fit(mesh,add(p,mul(e,step)),e,r);
        if(!f)continue;
        const move=sub(f.point,p),len=norm(move);
        if(len<step*.45||len>step*1.8||dot(move,d)<len*.55)continue;
        const value=f.bins-6*(1-dot(unit(move),ahead))-4*(Math.abs(a)+Math.abs(b));
        if(!best||value>best.value)best={...f,value,move:unit(move)};
        if(!a&&!b&&f.bins>=17)break;
      }
      if(!best||best.bins<8){
        if(++lost>4)break;
        p=add(p,mul(ahead,step));d=ahead;turn=mul(turn,.5);continue;
      }
      const next=unit(add(mul(d,.45),mul(best.move,.55)));
      turn=mul(add(turn,sub(next,d)),.5);d=next;p=best.point;lost=0;
      r=r*.9+.1*Math.max(r0*.8,Math.min(r0*1.25,best.r));
      path.push({p,r:best.r,bins:best.bins,d});
      if(stop&&stop(p,k))break;
    }
    return path;
  }

  function trace(mesh,seed,dir,r0,limit=400){
    const first=fit(mesh,seed,unit(dir),r0,true);
    if(!first||first.bins<11)return null;
    let closed=false;
    const back=(p,k)=>k>12&&norm(sub(p,first.point))<first.r*1.1&&(closed=true);
    const ahead=march(mesh,first.point,dir,first.r,back,limit);
    const behind=closed?[]:march(mesh,first.point,mul(dir,-1),first.r,null,limit);
    const nodes=[...behind.reverse(),{p:first.point,r:first.r,bins:first.bins},...ahead];
    const sizes=nodes.map(n=>n.r).sort((a,b)=>a-b);
    return {points:nodes.map(n=>n.p),radii:nodes.map(n=>n.r),radius:sizes[sizes.length>>1],closed,support:nodes.reduce((s,n)=>s+n.bins,0)/nodes.length/BINS};
  }
  const length=ps=>ps.slice(1).reduce((s,p,i)=>s+norm(sub(p,ps[i])),0);
  return {index,section,fit,trace,length,lerp};
});
