/* Check connections on the dimensioned mesh. The topology in the plan is an
   intent, while distances, interferences and connected groups come from faces. */
(function (root) {
  'use strict';
  const C=typeof module==='object'&&module.exports?require('./mesh_contact'):root.MeshContact;
  const {sub,add,mul,norm,unit}=C;
  const tolerance=Object.freeze({contact:1.2, clearance:0.35, ground:2, protrusion:1.5,
    unplanned:3.5, dimension:0.2, rodBendDegrees:24, sectionVariationRatio:.28});
  const tidy=n=>Math.round(n*100)/100;
  const mid=(a,b)=>mul(add(a,b),.5);
  const endNumber=port=>port==='end'?1:0;
  const center=box=>mid(box.lo,box.hi);

  function jointRegion(link,part,dims){
    if(!link.zone?.length)return null;
    const [x,y,z,radius]=link.zone;
    return {point:[x*(part.mirrored?part.side:1)*dims.width/100,y*dims.depth/100,z*dims.height/100],radius};
  }

  function inRegion(point, region){
    return !region||norm(sub(point,region.point))<=region.radius;
  }

  function build(parts, scale, recipe) {
    return parts.map((part,i)=>{
      const authored=recipe?.parts[i];
      const vertices=authored ? authored.vertices.map(v=>add(v,authored.position)) : part.verts.map(v=>mul(v,scale));
      const index=C.mesh(vertices,authored?.faces||part.faces);
      return {...part,...index,id:authored?.id||'form_'+(i+1),ports:new Map()};
    });
  }

  function cap(part,name) {
    if (name==='surface'||!part.sectionSize||['pad','weave'].includes(part.kind))return null;
    if (part.ports.has(name))return part.ports.get(name);
    const end=endNumber(name), n=part.sectionSize, rings=part.sectionCount;
    const tipIndex=n*rings+end;
    const point=part.vertices[tipIndex], other=part.vertices[n*rings+1-end];
    const slice=(end?rings-1:0)*n, rim=part.vertices.slice(slice,slice+n);
    const innerStart=(end?rings-2:1)*n;
    const inner=part.vertices.slice(innerStart,innerStart+n).reduce((sum,p)=>add(sum,mul(p,1/n)),[0,0,0]);
    const axis=unit(sub(point,inner));
    const result={point,other,axis,rim,radius:Math.max(...rim.map(p=>norm(sub(p,point)))),
      mesh:C.bvh(part.triangles.filter(triangle=>triangle.indices.includes(tipIndex)))};
    part.ports.set(name,result);
    return result;
  }

  function mapGroups(parts) {
    const groups=new Map();
    for(const p of parts) {
      if(!groups.has(p.group))groups.set(p.group,[]);
      groups.get(p.group).push(p);
    }
    return groups;
  }

  function peers(part, targets) {
    return targets.filter(b=>part.id!==b.id &&
      (part.side===b.side || !part.mirrored || !b.mirrored));
  }

  function axialContact(src, dst) {
    if (!src || !dst || norm(src.axis)<.95)return null;
    const reach=Math.min(Math.max(10,src.radius*2.6), norm(sub(src.point,src.other))*.40)+tolerance.protrusion;
    const start=add(src.point,mul(src.axis,-reach));
    const surfaces=C.hits(start,src.axis,dst,reach*2).map(t=>t-reach);
    if (surfaces.length<2 || (surfaces.length%2))return null;
    const [entry,exit]=surfaces;
    if (exit < -reach+.01)return null;
    return {entry,exit};
  }

  function rimContacts(src,dst,shift=[0,0,0]){
    return src.rim.map(rim=>{
      const point=mid(rim,mid(rim,src.point));
      return axialContact({...src,point:add(point,shift),other:add(src.other,sub(point,src.point))},dst);
    });
  }

  function trimRim(src,target,shift,link){
    const angles=rimContacts(src,target,shift),range=Math.min(22,src.radius*.80+6);
    if(angles.filter(Boolean).length<angles.length*.55)return null;
    const delta=angles.map(hit=>{
      if(!hit||hit.exit>=-tolerance.protrusion&&hit.entry>=-link.depth-tolerance.protrusion)return 0;
      const inlay=Math.min(2.2,link.depth*.38,(hit.exit-hit.entry)*.4);
      return Math.max(-range,hit.entry+inlay);
    });
    if(!delta.some(x=>x<-.2))return null;
    return delta.map((x,i)=>.75*x+.125*delta[(i+1)%delta.length]+.125*delta.at(i-1));
  }

  function portGap(src, target) {
    let best=null;
    for (const point of [src.point,...src.rim]) {
      const near=C.nearest(point,target,best?.distance);
      if(near&&(!best||near.distance<best.distance))best={...near,from:point};
    }
    return best;
  }

  function repairLocal(parts,plan,dims) {
    if (!plan.links?.some(l=>l.kind!=='gap'))return parts;
    const scale=dims.height/1000;
    const mirror=new Map(plan.parts.map(p=>[p.id,p.mirror]));
    const indexed=build(parts,scale);
    indexed.forEach(p=>{p.mirrored=mirror.get(p.group)});
    const groups=mapGroups(indexed);
    const deformation=new Map();
    for(const link of plan.links){
      if(link.port!=='surface'||link.mate!=='surface'||!['fit','lap','touch'].includes(link.kind))continue;
      for(const a of groups.get(link.a)||[]){
        const region=jointRegion(link,a,dims);
        const options=peers(a,groups.get(link.b)||[]);
        if(options.some(b=>C.contact(a.tree,b.tree,tolerance.contact,region)))continue;
        let best=null;
        for(const b of options){
          const near=C.gap(a.tree,b.tree,Math.min(23,dims.height*.032),
            (from,to)=>inRegion(mid(from,to),region));
          if(near&&near.distance>.001&&(!best||near.distance<best.near.distance))best={b,near};
        }
        if(!best)continue;
        const {b,near}=best, moveReceiver=b.kind==='pad'||b.kind==='bow';
        const receiver=moveReceiver?b:a, anchor=moveReceiver?near.to:near.from;
        const flow=moveReceiver?sub(near.from,near.to):sub(near.to,near.from);
        const radius=Math.max(34,Math.min(dims.height*.24,norm(sub(receiver.tree.hi,receiver.tree.lo))*.36));
        const local=deformation.get(receiver.id)||[];
        local.push({anchor,flow:mul(flow,1+Math.min(1.8,link.depth*.3)/near.distance),radius});
        deformation.set(receiver.id,local);
      }
    }
    return parts.map((part,index)=>{
      const source=indexed[index], shifts={};
      for(const link of plan.links) {
        if(link.a!==part.group || link.kind==='gap')continue;
        const end=cap(source,link.port);
        if(!end||end.point[2]<.6)continue;
        const length=norm(sub(end.point,end.other));
        const reach=Math.min(62,dims.height*.074,length*.32);
        const inlay=link.kind==='fit'?Math.min(Math.max(.4,link.depth*.45),3.5):.05;
        const region=jointRegion(link,source,dims);
        let choice=null;
        for(const other of peers(source,groups.get(link.b)||[])) {
          const target=cap(other,link.mate)?.mesh||other.tree;
          const nearest=C.nearest(end.point,target,reach);
          if(!nearest||!inRegion(nearest.point,region))continue;
          if(link.kind==='lap'&&C.contact(end.mesh,target,tolerance.contact,region))continue;
          const axis=link.mate==='surface'?axialContact(end,target):null;
          if(axis && axis.entry<=tolerance.contact && axis.exit>=-tolerance.protrusion &&
             axis.entry>=-link.depth-tolerance.protrusion) {
            choice={shift:[0,0,0],rank:0,trim:link.kind==='lap'?null:trimRim(end,target,[0,0,0],link)};
            break;
          }
          if(link.mate==='surface'&&!axis&&nearest.distance<=tolerance.contact &&
              C.contact(end.mesh,target,tolerance.contact*.75,region)) {
            choice={shift:[0,0,0],rank:0};
            break;
          }
          let aim=nearest.point;
          if(axis) {
            const seam=axis.entry+Math.min(inlay,(axis.exit-axis.entry)*.45);
            aim=add(end.point,mul(end.axis,seam));
          } else {
            const delta=sub(aim,end.point);
            if(!C.inside(end.point,other.tree))aim=add(aim,mul(unit(delta),inlay));
          }
          const shift=sub(aim,end.point);
          const rank=norm(shift);
          if(rank<reach&&(!choice||rank<choice.rank))choice={shift,rank,
            trim:link.mate==='surface'&&link.kind!=='lap'?trimRim(end,target,shift,link):null};
        }
        if(choice&&(!shifts[link.port]||shifts[link.port].rank>choice.rank))shifts[link.port]=choice;
      }
      const start=shifts.start?.shift||[0,0,0],finish=shifts.end?.shift||[0,0,0];
      const pulls=deformation.get(source.id)||[];
      if(norm(start)+norm(finish)<.005&&!pulls.length&&!shifts.start?.trim&&!shifts.end?.trim)return part;
      const rings=part.sectionCount,n=part.sectionSize,curved=['bow','sweep'].includes(part.kind);
      const verts=part.verts.map((v,i)=>{
        const row=Math.floor(i/n),t=i<n*rings?(part.stationFractions?.[row]??row/(rings-1)):i-n*rings;
        const a=curved?(1-t)**3:1-t, b=curved?t**3:t;
        const offset=rings?add(mul(start,a),mul(finish,b)):[0,0,0];
        if(i<n*rings){
          for(const [port,weight] of [['start',(1-t)**4],['end',t**4]]){
            const trim=shifts[port]?.trim;
            if(!trim)continue;
            const dir=cap(source,port).axis;
            for(let k=0;k<3;k++)offset[k]+=dir[k]*trim[i%n]*weight;
          }
        }
        const at=mul(v,scale);
        for(const pull of pulls){
          const q=Math.max(0,1-norm(sub(at,pull.anchor))/pull.radius);
          const f=q*q*(3-2*q)*Math.min(1,at[2]/14);
          for(let k=0;k<3;k++)offset[k]+=pull.flow[k]*f;
        }
        return add(v,mul(offset,1/scale));
      });
      for (const [port,r] of [['start',0],['end',1]]){
        if(!shifts[port]?.trim)continue;
        const pivot=r?(rings-1)*n:0;
        verts[n*rings+r]=verts.slice(pivot,pivot+n).reduce((sum,p)=>add(sum,mul(p,1/n)),[0,0,0]);
      }
      return {...part,verts};
    });
  }

  function lockedPorts(parts,plan,dims){
    const pins=new Map();
    if(!plan.links?.length)return pins;
    const mm=dims.height/1000,indexed=build(parts,mm),groups=mapGroups(indexed);
    const mirrors=new Map(plan.parts.map(p=>[p.id,p.mirror]));
    indexed.forEach(p=>{p.mirrored=mirrors.get(p.group);});
    const pin=(part,point,radius)=>{
      const list=pins.get(part.id)||[];
      list.push({point:mul(point,1/mm),radius:radius/mm});
      pins.set(part.id,list);
    };
    for(const link of plan.links){
      if(link.kind==='gap')continue;
      const targets=groups.get(link.b)||[];
      for(const src of groups.get(link.a)||[]){
        const port=cap(src,link.port);
        if(!port)continue;
        const region=jointRegion(link,src,dims);
        for(const dst of peers(src,targets)){
          const receiver=cap(dst,link.mate)?.mesh||dst.tree;
          const margin=Math.max(3,Math.min(14,link.depth+2));
          const near=C.nearest(port.point,receiver,margin);
          if(!near||!inRegion(near.point,region))continue;
          const radius=Math.max(12,Math.min(85,port.radius+norm(sub(port.point,near.point))+14));
          pin(src,port.point,radius);
          pin(dst,near.point,radius);
          break;
        }
      }
    }
    return pins;
  }

  function freedom(point,pins) {
    let freedom=1;
    for(const pin of pins||[]){
      const ratio=norm(sub(point,pin.point))/pin.radius;
      if(ratio<1)freedom=Math.min(freedom,ratio**3);
    }
    return freedom;
  }

  function topology(part) {
    const edgeUses=new Map();
    let tiny=0;
    for(const tri of part.triangles) {
      const [a,b,c]=tri.p;
      if(norm(C.cross(sub(b,a),sub(c,a)))<.002)tiny++;
      for(let k=0;k<3;k++) {
        const i=tri.indices[k],j=tri.indices[(k+1)%3];
        const key=Math.min(i,j)*12000+Math.max(i,j);
        edgeUses.set(key,(edgeUses.get(key)||0)+1);
      }
    }
    return {boundary:[...edgeUses.values()].filter(k=>k!==2).length,tiny};
  }

  // Straight stock can taper, but individual rings must not kink or bulge
  // after silhouette fitting. Rounded upholstered ends are judged visually.
  function stockCheck(part) {
    if(!['post','beam','row'].includes(part.kind)||part.material||part.sectionCount<4)return [];
    const n=part.sectionSize;
    const rings=Array.from({length:part.sectionCount},(_,i)=>{
      const pts=part.vertices.slice(i*n,(i+1)*n);
      const axis=pts.reduce((sum,p)=>add(sum,mul(p,1/n)),[0,0,0]);
      return {axis,r:pts.reduce((sum,p)=>sum+norm(sub(p,axis))/n,0)};
    });
    const first=rings[0],last=rings.at(-1),result=[];
    const length=norm(sub(last.axis,first.axis));
    if(length<30)return [];
    let worstAngle=0,worstRatio=0,kink=null,bulge=null;
    for(let i=1;i<rings.length-1;i++){
      const cur=rings[i],t=part.stationFractions?.[i]??i/(rings.length-1);
      const expected=first.r+(last.r-first.r)*t;
      const ratio=Math.abs(cur.r-expected)/Math.max(3,expected);
      if(ratio>worstRatio){worstRatio=ratio;bulge=cur.axis;}
      const lower=sub(cur.axis,rings[i-1].axis),upper=sub(rings[i+1].axis,cur.axis);
      if(norm(lower)<3||norm(upper)<3)continue;
      const s=Math.min(1,Math.max(-1,C.dot(unit(lower),unit(upper))));
      const angle=Math.acos(s)*180/Math.PI;
      if(angle>worstAngle){worstAngle=angle;kink=cur.axis;}
    }
    if(worstAngle>tolerance.rodBendDegrees)result.push(['rod_kink',kink,worstAngle,tolerance.rodBendDegrees,'°']);
    if(worstRatio>tolerance.sectionVariationRatio)result.push(['section_jump',bulge,worstRatio*100,tolerance.sectionVariationRatio*100,'%']);
    return result;
  }

  function regularizeStock(parts,dims){
    const convert=dims.height/1000;
    return parts.map(part=>{
      if(!['post','beam','row'].includes(part.kind)||part.material||part.sectionCount<4)return part;
      const mm={...part,vertices:part.verts.map(v=>mul(v,convert))};
      if(!stockCheck(mm).length)return part;
      const n=part.sectionSize,num=part.sectionCount;
      const a=part.verts[n*num],b=part.verts[n*num+1];
      const verts=part.verts.map((point,index)=>{
        const ring=Math.floor(index/n);
        if(ring===0||ring>=num-1)return point.slice();
        const t=part.stationFractions?.[ring]??ring/(num-1);
        return add(mul(part.verts[index%n],1-t),mul(part.verts[(num-1)*n+index%n],t));
      });
      verts[n*num]=a.slice();verts[n*num+1]=b.slice();
      return {...part,verts};
    });
  }

  function penetration(a,b,allowance) {
    if(!a.tree||!b.tree)return null;
    let excess=0,violation=null,count=0;
    const step=Math.max(1,Math.floor(a.vertices.length/100));
    const samples=a.vertices.filter((_,i)=>i%step===0);
    for(const p of a.vertices.slice(-2))samples.push(p);
    for(const point of samples) {
      const limit=allowance(point);
      if(point.some((x,i)=>x<=b.tree.lo[i]+limit||x>=b.tree.hi[i]-limit)||!C.inside(point,b.tree))continue;
      const hit=C.nearest(point,b.tree);
      if(!hit||hit.distance<=limit)continue;
      count++;
      if(hit.distance-limit>excess){excess=hit.distance-limit;violation={value:hit.distance,at:point,limit};}
    }
    return count>=3||violation&&excess>violation.limit*.65?violation:null;
  }

  function inspect(parts,recipe,plan,dims) {
    const indexed=build(parts,dims.height/1000,recipe), groups=mapGroups(indexed);
    const m=new Map(plan.parts.map(p=>[p.id,p]));
    const allowed=new Map(), links=plan.links||[];
    const pairs=new Set(), graph=new Map(indexed.map(p=>[p.id,new Set()]));
    const issues=[], joints=[];
    const byType={};
    const key=(a,b)=>[a,b].sort().join('/');
    const addIssue=(code,a,b,at,value,limit,unit='mm')=>{
      byType[code]=(byType[code]||0)+1;
      issues.push({code,part:a.id,mate:b?.id||'',group:a.group,mate_group:b?.group||'',
        at_mm:at.map(tidy),value_mm:unit==='mm'&&value!=null?tidy(value):null,limit_mm:unit==='mm'?limit:null,
        ...(unit==='mm'?{}:{value:tidy(value),limit,unit})});
    };
    const connected=(a,b)=>{
      pairs.add(key(a.id,b.id)); graph.get(a.id).add(b.id); graph.get(b.id).add(a.id);
    };
    indexed.forEach(part=>{part.mirrored=m.get(part.group)?.mirror;});
    for(const link of links) {
      const jointKey=key(link.a,link.b);
      if(link.kind!=='gap'){
        const prior=allowed.get(jointKey)||[];
        prior.push(link);allowed.set(jointKey,prior);
      }
    }

    for(const link of links) {
      const sources=groups.get(link.a)||[], targets=groups.get(link.b)||[];
      if(link.kind==='gap'){
        let checked=0,pass=true;
        for(const a of sources)for(const b of peers(a,targets)) {
          const region=jointRegion(link,a,dims);
          const sender=cap(a,link.port)?.mesh||a.tree, receiver=cap(b,link.mate)?.mesh||b.tree;
          const clearance=Math.max(tolerance.clearance,link.depth-tolerance.clearance);
          const hit=C.contact(sender,receiver,clearance,region);
          if(hit){addIssue('clearance',a,b,hit,null,link.depth);pass=false;}
          checked++;
        }
        joints.push({...link,checked,pass:checked>0&&pass,maximum_mm:null});
        continue;
      }
      const tests=[];
      for(const a of sources) {
        const port=cap(a,link.port);
        const region=jointRegion(link,a,dims);
        let best=null;
        for(const b of peers(a,targets)) {
          const mate=cap(b,link.mate);
          if((link.port!=='surface'&&!port)||(link.mate!=='surface'&&!mate))continue;
          const receiver=mate?.mesh||b.tree, sender=port?.mesh||a.tree;
          const meet=C.contact(sender,receiver,tolerance.contact,region);
          const axis=port&&!mate?axialContact(port,receiver):null;
          const embedded=port&&!mate&&inRegion(port.point,region)&&C.inside(port.point,receiver);
          const reachable=meet||embedded;
          const offset=port&&mate?norm(sub(port.point,mate.point)):0;
          const nearest=port?portGap(port,receiver):null;
          const gap=!reachable&&!nearest?C.gap(sender,receiver,90,(x,y)=>inRegion(mid(x,y),region)):null;
          const distance=reachable?0:nearest?.distance??gap?.distance??null;
          let code=reachable?'':'joint_gap',value=distance,limit=tolerance.contact;
          const rim=axis&&link.kind!=='lap'?rimContacts(port,receiver).filter(hit=>hit&&hit.exit< -tolerance.protrusion):[];
          const extrusion=axis&&link.kind!=='lap'?Math.max(-axis.exit,rim.length>=2?Math.max(...rim.map(r=>-r.exit)):0):0;
          if(extrusion>tolerance.protrusion) {
            code='through_cap';value=extrusion;limit=tolerance.protrusion;
          } else if(embedded && nearest && nearest.distance>link.depth+tolerance.contact){
            code='overlap';value=nearest.distance;limit=link.depth+tolerance.contact;
          }
          const rank=(code?10000+(value??1000):0)+offset;
          if(!best||rank<best.rank)best={a,b,code,value,limit,point:port?.point||meet||gap?.from||center(a.tree),rank};
          if(reachable&&!code)connected(a,b);
        }
        tests.push(best||{a,b:null,code:'joint_unlocated',value:null,limit:null,point:port?.point||center(a.tree),rank:100000});
      }
      const relevant=sources[0]?.kind==='weave'?tests.slice().sort((a,b)=>a.rank-b.rank).slice(0,1):tests;
      const failed=relevant.filter(t=>t.code);
      for(const t of failed)addIssue(t.code,t.a,t.b,t.point,t.value,t.limit);
      joints.push({...link,checked:relevant.length,pass:relevant.length>0&&!failed.length,
        maximum_mm:relevant.length?Math.max(...relevant.map(t=>t.value||0)):null});
    }

    for(const part of indexed) {
      const t=topology(part);
      if(t.boundary||t.tiny)addIssue('invalid_faces',part,null,center(part.tree),null,null);
      for(const [code,at,value,limit,unit] of stockCheck(part))addIssue(code,part,null,at,value,limit,unit);
      const q=m.get(part.group);
      if(q?.kind==='post'&&q.values[2]===0&&part.tree.lo[2]>tolerance.ground)
        addIssue('raised_foot',part,null,part.vertices.at(-2),part.tree.lo[2],tolerance.ground);
    }

    for(let i=0;i<indexed.length;i++)for(let j=0;j<i;j++) {
      const a=indexed[i],b=indexed[j],joint=key(a.group,b.group);
      if(C.separation(a.tree,b.tree)>tolerance.contact**2)continue;
      const intersection=C.contact(a.tree,b.tree,tolerance.contact);
      if(!intersection&&!pairs.has(key(a.id,b.id)))continue;
      connected(a,b);
      if(a.group===b.group&&a.kind==='weave')continue;
      // Deep interferences outside the known joint allowance are inspected in both directions.
      const regions=(allowed.get(joint)||[]).map(link=>{
        const part=link.a===a.group?a:b,port=cap(part,link.port);
        const region=jointRegion(link,part,dims)||(port?{point:port.point,radius:port.radius+Math.max(10,link.depth*2)}:null);
        return {region,depth:link.kind==='touch'?tolerance.contact:link.depth};
      });
      const allowance=point=>Math.max(tolerance.unplanned,
        ...regions.filter(zone=>inRegion(point,zone.region)).map(zone=>zone.depth))+tolerance.contact;
      const clash=penetration(a,b,allowance)||penetration(b,a,allowance);
      if(clash)addIssue(allowed.has(joint)?'overlap':'collision',a,b,clash.at,clash.value,clash.limit);
    }

    const components=[];
    const unvisited=new Set(indexed.map(p=>p.id));
    while(unvisited.size){
      const cluster=[], stack=[unvisited.values().next().value];
      while(stack.length){
        const id=stack.pop();if(!unvisited.delete(id))continue;
        cluster.push(id);stack.push(...graph.get(id));
      }
      components.push(cluster);
    }
    components.sort((a,b)=>b.length-a.length);
    for(const cluster of components.slice(1)){
      const part=indexed.find(p=>p.id===cluster[0]);
      addIssue('detached',part,null,center(part.tree),null,null);
    }

    const box=C.bounds(indexed.flatMap(p=>[p.tree.lo,p.tree.hi]));
    const dimensions=box.hi.map((x,i)=>x-box.lo[i]);
    if(dimensions.some((x,i)=>Math.abs(x-[dims.width,dims.depth,dims.height][i])>tolerance.dimension) ||
       Math.abs(box.lo[2])>tolerance.dimension)
      addIssue('envelope',indexed[0],null,center(box),null,tolerance.dimension);
    issues.sort((a,b)=>(b.value_mm||0)-(a.value_mm||0));
    const partMap=indexed.map(p=>({id:p.id,group:p.group,kind:p.kind,side:p.side,name:p.name,
      section_size:p.sectionSize||null,section_count:p.sectionCount||null,at_mm:center(p.tree).map(tidy)}));
    return {pass:issues.length===0,byType,total:issues.length,issues:issues.slice(0,32),components,joints,dimensions,partMap,tolerance};
  }

  const api={inspect,repairLocal,regularizeStock,lockedPorts,freedom,tolerance};
  if(typeof module==='object'&&module.exports)module.exports=api;else root.AssemblyQuality=api;
})(globalThis);
