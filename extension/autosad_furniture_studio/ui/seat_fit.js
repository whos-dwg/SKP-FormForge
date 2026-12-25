/* Load after model_viewport.js and workspace.js. All anchors are in world mm. */
(function(root, factory) {
  if (typeof module === 'object' && module.exports)
    module.exports = factory(require('./model_viewport.js').geometry, require('./workspace.js'));
  else root.SeatFit = factory(root.FurnitureGeometry, root.CanvasData);
})(typeof window === 'undefined' ? globalThis : window, function(G, Data) {
  'use strict';
  const eps = 1e-6;
  const axes = [[1,0,0],[0,1,0],[0,0,1]];
  const sizes = ['width','depth','height'];
  const fields = [...sizes,'seatWidth','seatDepth','seatHeight','armHeight'];
  const dot = (a,b) => a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
  const world = (p,m) => p.vertices.map(v => G.transformPoint(v,p.rotation,p.position,m));
  const smooth = t => {
    t = Math.max(0,Math.min(1,t));
    return t*t*(3-2*t);
  };

  // Columns of the inverse linear transform, excluding translation.
  function inverse(m) {
    if (!m) return axes;
    const rows = axes.map((_,i) => [m[i],m[i+4],m[i+8]]);
    return axes.map((_,i) => {
      const [a,b,c] = rows[(i+1)%3], [x,y,z] = rows[(i+2)%3];
      const v = [b*z-c*y,c*x-a*z,a*y-b*x];
      const det = dot(rows[i],v);
      if (!det) throw Error('根變換無法反算。');
      return v.map(n => n/det);
    });
  }

  function mapping(knots,warnings) {
    const segments = [];
    let [x,y] = knots[0];
    for (const [u,v] of knots.slice(1)) {
      if (Math.abs(u-x)<eps && Math.abs(v-y)<eps) continue;
      if (u-x<eps || v-y<eps) throw Error('尺寸約束衝突，重合端點必須一起移動，並保持各端點順序。');
      const slope = (v-y)/(u-x);
      if (slope<.25 || slope>4) throw Error('局部伸縮過大，請縮小調整量。');
      if (slope<.65 || slope>1.5) warnings.add('局部伸縮較大，請檢查側框厚度、接縫與貼圖。');
      segments.push({x,y,u,slope});
      x=u; y=v;
    }
    if (!segments.length) throw Error('模型跨度不足。');
    return n => {
      const s = segments.find(k => n<=k.u) || segments[segments.length-1];
      return s.y+(n-s.x)*s.slope;
    };
  }

  function horizontal(i,b,seat,size,span,warnings,points,arms=[],frame=null) {
    const lo=b.min[i], hi=b.max[i], start=b.center[i]-size/2, end=start+size;
    const outer = [[lo,start],[hi,end]];
    const uniform = mapping(outer,warnings);
    if (!seat) return uniform;
    const a=seat.min[i], d=seat.max[i], gap=a-lo+hi-d;
    if (span>size+eps || (gap<eps && Math.abs(size-span)>eps))
      throw Error('座墊尺寸與外框衝突，請檢查寬深與重合端點。');
    // Distribute remaining clearance in the original ratio, including zero.
    const left=start+(gap<eps ? 0 : (a-lo)*(size-span)/gap);
    const anchors=[outer[0],[a,left],[d,left+span],outer[1]];
    if (i===1) {
      const exact=mapping(anchors,warnings);
      if(!frame?.used)return exact;
      // Estimate the rear supports' lean from the outer envelope below
      // the cushion. Give this band a flatter gradient, fixing both ends.
      const clearance=hi-d, delta=end-(left+span)-clearance;
      if(clearance<eps || Math.abs(delta)<eps || Math.abs(delta/clearance)>.21)return exact;
      const rise=seat.min[2]-b.min[2];
      if(rise<eps)return exact;
      const edge=[null,null];
      for(const vs of points)for(const [,y,z] of vs){
        const h=(z-b.min[2])/rise;
        if(y<=d || h>.9 || (h>.15 && h<.6))continue;
        const i=Number(h>.15);
        if(!edge[i] || y>edge[i][0])edge[i]=[y,z];
      }
      if(!edge[0] || !edge[1])return exact;
      const slope=(edge[1][0]-edge[0][0])/(edge[1][1]-edge[0][1]);
      if(Math.abs(slope)>.75)return exact;
      const radius=Math.min(clearance*.12,seat.size[0]*.035);
      const inset=Math.min(.11,Math.abs(delta/clearance)*.65)*Math.sign(-delta);
      return (y,z)=>{
        if(y<=d || y>=hi)return exact(y);
        const t=(y-d)/clearance;
        const axis=edge[0][0]-radius+slope*(z-edge[0][1]);
        const center=Math.max(.2,Math.min(.9,(axis-d)/clearance));
        const v=t-center;
        const ramp=Math.min(1,t/.2,(1-t)/.12);
        return exact(y)+clearance*inset*ramp*v*Math.exp(-v*v/.065);
      };
    }
    // Independent armrests can anchor the outside width. Never fade the
    // legs back out below the cushion, which would create an S bend.
    if(arms.length===2 && span<=size*seat.size[0]/b.size[0]+eps){
      const boxes=arms.map(k=>G.bounds(points[k]));
      const l=boxes[0].min[0]<boxes[1].min[0]?0:1, r=1-l;
      if(Math.abs(boxes[l].min[0]-lo)<eps && Math.abs(boxes[r].max[0]-hi)<eps &&
         boxes[l].max[0]<b.center[0] && boxes[r].min[0]>b.center[0]){
        const inner=mapping([[a,left],[d,left+span]],warnings);
        const fit=x=>x<a ? left+(x-a) : x>d ? left+span+(x-d) : inner(x);
        const correction=arms.map((k,j)=>{
          const box=boxes[j], local=j===l?box.min[0]:box.max[0], edge=j===l?start:end;
          const delta=edge-fit(local);
          if(Math.abs(delta)>box.size[0]*.8)throw Error('扶手外緣與座墊間距變化過大，請縮小調整量。');
          return delta;
        });
        if(frame){
          // The cushion and the outside of each arm have independent anchors.
          // Translate the two side assemblies, stretching only the middle of
          // cross rails. Blend the supports into the arms above the seat.
          const bottom=seat.max[2]-.30*seat.size[2], shoulder=Math.min(...boxes.map(b=>b.min[2]));
          const margin=.1*seat.size[0];
          const band=(x,dl,dr)=>x+dl+(dr-dl)*Math.max(0,Math.min(1,(x-a-margin)/(d-a-2*margin)));
          if(shoulder>seat.max[2] && span>2*margin+eps && boxes.every(box=>box.size[1]>eps)){
            frame.used=true;
            // Estimate the sloping underside of the arm from transverse
            // strips. Use the same displacement on both sides of each joint.
            const profile=arms.map((index,j)=>{
              const vs=points[index], box=boxes[j], levels=Array(10).fill(Infinity);
              const t=y=>Math.min(9,Math.max(0,(y-box.min[1])*10/box.size[1]-.5));
              for(const [,y,z] of vs){
                const n=Math.round(t(y));levels[n]=Math.min(levels[n],z);
              }
              return y=>{
                const u=t(y),n=Math.floor(u);
                const a=levels[n],b=levels[Math.min(9,n+1)];
                return Number.isFinite(a+b)?a+(b-a)*(u-n):shoulder;
              };
            });
            return (x,z,k,y)=>{
              if(k===frame.seat)return inner(x);
              if(k===arms[l])return x+start-lo;
              if(k===arms[r])return x+end-hi;
              const base=band(x,left-a,left+span-d);
              const mix=Math.max(0,Math.min(1,(x-a)/(d-a)));
              const h=profile[l](y)*(1-mix)+profile[r](y)*mix;
              return base+(band(x,start-lo,end-hi)-base)*Math.min(1,Math.max(0,(z-bottom)/(h-bottom)));
            };
          }
        }
        if(correction.some(c=>Math.abs(c)>eps))warnings.add('側框隨座墊平移，扶手保持外框寬度。請確認扶手與立柱的接合位置。');
        return (x,z,k)=>{
          const j=arms.indexOf(k);
          if(j<0)return fit(x);
          const t=(x-boxes[j].min[0])/boxes[j].size[0];
          return fit(x)+correction[j]*(j===l?1-t:t);
        };
      }
    }
    // Outside the cushion fade back to the overall scale to spare legs and arms.
    const fade=Math.max(1,b.size[2]*.16,Math.abs(span-seat.size[i])*1.5);
    const weight=z=>smooth(Math.max(seat.min[2]-z,z-seat.max[2])/fade);
    // When both outer extrema survive outside the fade, translate the
    // side rails inward instead of stretching them to fill the clearance.
    const supported=edge=>points.some(vs=>vs.some(([x,,z])=>Math.abs(x-edge)<1e-9 && weight(z)===1));
    let fit;
    if (left-a>=start-lo && left+span-d<=end-hi && supported(lo) && supported(hi)) {
      const inner=mapping([[a,left],[d,left+span]],warnings);
      fit=x=>x<a ? left+(x-a) : x>d ? left+span+(x-d) : inner(x);
      if (Math.abs(span-seat.size[i])>eps) warnings.add('側框隨座墊橫移，請檢查側框曲度與接縫。');
    } else fit=mapping(anchors,warnings);
    return (x,z) => fit(x)+(uniform(x)-fit(x))*weight(z);
  }

  function vertical(b,seat,arms,height,seatH,armH,warnings) {
    const floor=b.min[2], base=[[floor,floor]];
    if (seat) base.push([seat.max[2],floor+seatH]);
    const top=[b.max[2],floor+height];
    const profile = a => mapping([...base,...(a ? [[a.max[2],armH==null ? a.max[2] : floor+armH]] : []),top],warnings);
    if (!arms.length) return profile();
    const [l,r]=arms.slice().sort((a,b)=>a.center[0]-b.center[0]);
    const left=profile(l);
    if (!r || Math.abs(l.max[2]-r.max[2])<1e-9) return left;
    const right=profile(r), gap=r.min[0]-l.max[0];
    if (gap<eps) {
      // A cantilever frame can share a back rail. Hold both top levels
      // fixed with a common monotone profile, without splitting the rail.
      if(armH!=null)throw Error('左右側框在背面重疊，只能鎖定其原高度。');
      const levels=[l.max[2],r.max[2]].sort((a,b)=>a-b);
      return mapping([...base,...levels.map(z=>[z,z]),top],warnings);
    }
    // Blend entire monotone profiles across the empty span between arm boxes.
    return (z,x) => left(z)+(right(z)-left(z))*smooth((x-l.max[0])/gap);
  }

  // Shared world-space displacement. Keep the seat lip and top fixed, move
  // both ends of a joint together and taper the front-foot offset to zero
  // before it reaches the cushion. The front of the chair faces -Y.
  function supportProfile(profile,b,seat,frame,points) {
    const {setback=0,splay=0,drop=0}=profile;
    if(!frame.used||!seat||Math.abs(seat.min[1]-b.min[1])>.5||
       !Object.keys(profile).length||
       Object.keys(profile).some(k=>!['setback','splay','drop'].includes(k)))
      throw Error('支架微調需要雙扶手界定外寬、座墊前緣界定總深，且正面朝向 −Y。');
    const h=seat.max[2]-b.min[2],d=seat.size[1],w=seat.size[0];
    if(h<eps||d<eps||w<eps||![setback,splay,drop].every(Number.isFinite)||Math.abs(setback)>Math.min(30,d*.05)||
       Math.abs(splay)>Math.min(25,w*.04)||Math.abs(drop)>Math.min(30,h*.06))
      throw Error('支架微調量過大，請減少位移。');
    const limit=t=>Math.max(0,Math.min(1,t));
    const feet=new Set();
    for(const vs of points)for(const [x,y,z] of vs)
      if(z-b.min[2]<1)feet.add((x>b.center[0]?1:0)+(y>b.center[1]?2:0));
    if(feet.size!==4)throw Error('需確認四個象限都有落地支撐。');
    return p=>{
      const x=(p[0]-b.center[0])/w, y=(p[1]-seat.min[1])/d, z=(p[2]-b.min[2])/h;
      const front=limit((.895-y)/.47);
      const lip=1-limit((z-.45)/.15)*(1-limit(y/.217));
      // Flatten the depth gradient near the lower post, otherwise its
      // thickness grows when translating it away from the seat lip.
      const offset=1-.3*limit((z-.23)/.93)-1.35*(y-.16-.16*z)*limit(y/.19);
      p[0]+=splay*front*limit((.636-z)/.614)*Math.max(-1,Math.min(1,x/.43));
      p[1]+=setback*front*lip*offset;
      p[2]-=drop*Math.min(limit(z/.485),limit((1-z)/.337));
    };
  }
  function apply(recipe,root_transform,{seatId,armIds=[],targets={},preserveFrame=false,profile=null}={}) {
    if (!targets || typeof targets!=='object' || Array.isArray(targets) ||
        Object.entries(targets).some(([k,n])=>!fields.includes(k)||!Number.isFinite(n)||n<1||n>10000))
      throw Error('尺寸欄位無效，請輸入 1 至 10000 mm。');
    const clean=Data.validate(recipe,root_transform), parts=clean.recipe.parts, m=clean.root_transform;
    if (parts.some(p=>p.kind!=='mesh')) throw Error('請先將所有零件轉為網格。');
    const index=id=>parts.findIndex(p=>p.id===id);
    const si=seatId==null || seatId==='' ? -1 : index(seatId);
    if (si<0 && (seatId || Object.keys(targets).some(k=>k.startsWith('seat'))))
      throw Error('請選取有效的座墊。');
    if (!Array.isArray(armIds) || armIds.length>2 || new Set(armIds).size!==armIds.length ||
        armIds.some(id=>index(id)<0 || index(id)===si) || (targets.armHeight!=null && !armIds.length))
      throw Error('請選取有效且不重複的扶手。');
    const ai=armIds.map(index), warnings=new Set();
    const points=parts.map(p=>world(p,m)), b=G.bounds(points.flat());
    const seat=si<0 ? null : G.bounds(points[si]);
    const size=sizes.map((key,i)=>targets[key]??b.size[i]);
    if(size.some((n,i)=>Math.abs(n-b.size[i])>b.size[i]*.2+eps))
      throw Error('外框最多校正 ±20%，請確認單位與尺寸。');
    const sw=targets.seatWidth??seat?.size[0], sd=targets.seatDepth??seat?.size[1];
    const sh=targets.seatHeight??(seat?.max[2]-b.min[2]);
    const ah=ai.map(i=>targets.armHeight??(G.bounds(points[i]).max[2]-b.min[2]));
    const frame={seat:si,used:false};
    const X=horizontal(0,b,seat,size[0],sw,warnings,points,ai,preserveFrame?frame:null), Y=horizontal(1,b,seat,size[1],sd,warnings,points,ai,frame);
    const mapped=points.map((vs,k)=>vs.map(([x,y,z])=>[X(x,z,k,y),Y(y,z),z]));
    const Z=vertical(b,seat,ai.map(i=>G.bounds(mapped[i])),size[2],sh,targets.armHeight,warnings);
    if(profile&&Object.keys(targets).length)throw Error('請先套用定尺，再單獨調整支架。');
    const adjust=profile&&supportProfile(profile,b,seat,frame,points);
    const inv=inverse(m);
    parts.forEach((p,i)=>{
      const local=axes.map(e=>inv.map(col=>dot(G.transformPoint(e,p.rotation),col)));
      const vs=p.vertices.map((v,j)=>{
        const q=mapped[i][j];
        q[2]=Z(q[2],q[0]);
        if(adjust)adjust(q);
        const delta=q.map((n,k)=>n-points[i][j][k]);
        return v.map((n,k)=>n+dot(local[k],delta));
      });
      const center=G.bounds(vs).center;
      p.position=G.transformPoint(center,p.rotation,p.position);
      p.vertices=vs.map(v=>v.map((n,k)=>n-center[k]));
    });
    const result=Data.validate(clean.recipe,m);
    const actual=result.recipe.parts.map(p=>world(p,m)), after=G.bounds(actual.flat());
    function check(n,target) {
      if (!(Math.abs(n-target)<=eps)) throw Error('尺寸回驗誤差過大，請檢查根變換或縮小調整量。');
    }
    size.forEach((n,i)=>check(after.size[i],n));
    for (const i of [0,1]) check(after.center[i],b.center[i]);
    check(after.min[2],b.min[2]);
    if (seat) {
      const s=G.bounds(actual[si]);
      check(s.size[0],sw); check(s.size[1],sd); check(s.max[2]-after.min[2],sh);
    }
    ai.forEach((i,j)=>check(G.bounds(actual[i]).max[2]-after.min[2],ah[j]));
    return {...result,warnings:[...warnings],frame:frame.used};
  }
  return {apply};
});

