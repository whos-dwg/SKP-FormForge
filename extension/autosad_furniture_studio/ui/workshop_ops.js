/* Reversible local operations on validated mesh revisions. */
(function(root,factory){
  if(typeof module==='object'&&module.exports)module.exports=factory(require('./model_viewport').geometry,require('./workspace'),require('./seat_anchors'),require('./seat_guard'),require('./joint_check'),require('./wood_path'),require('./rail_builder'),require('./spec_size'),require('./rope_uv'));
  else root.WorkshopOps=factory(root.FurnitureGeometry,root.CanvasData,root.SeatAnchors,root.SeatGuard,root.JointCheck,root.WoodPath,root.RailBuilder,root.SpecSize,root.RopeUV);
})(globalThis,function(G,D,A,S,J,W,R,Spec,Rope){
  'use strict';
  const colors={birch:[223,198,156],walnut:[83,60,45],blackash:[33,34,38],linen:[214,200,183],charcoal:[37,36,40],darkgrey:[56,56,56],metal:[151,149,145],pad:[38,36,34],tube:[27,27,28],rope:[33,32,31],cord_charcoal:[36,35,34],cord_natural:[190,171,140]};
  const slots={birch:'樺木',walnut:'胡桃木',blackash:'黑梣木',linen:'亞麻布',charcoal:'炭黑布',darkgrey:'深灰布',metal:'五金',pad:'腳墊',tube:'黑色管材',rope:'編繩',cord_charcoal:'編繩',cord_natural:'本色編繩'};
  const labels={...slots,rope:'編繩（純色）',cord_charcoal:'炭黑編繩',cord_natural:'本色編繩'};
  const woods=['birch','walnut','blackash'];
  const braided=name=>/^cord_/.test(name);
  // The texture a finish uses: wood keeps its direction after the underscore, cords do not.
  const tileName=finish=>braided(finish)?finish:finish.split('_')[0];
  const fail=s=>{throw Error(s)};
  function chart(p){
    if(!p.finish)return null;
    const kind=tileName(p.finish),mode=braided(kind)?'':p.finish.split('_')[1];
    if(!Object.hasOwn(colors,kind))fail('未知的材質。');
    let uv;
    if(braided(kind))uv=Rope.chart(p);
    else if(mode)uv=W.project(p,{mode,length:780,width:205});
    else uv=p.faces.map(face=>{
      const [a,b,c]=face.map(i=>p.vertices[i]);
      const e=b.map((n,i)=>n-a[i]),f=c.map((n,i)=>n-a[i]);
      const abs=e.map((_,i)=>Math.abs(e[(i+1)%3]*f[(i+2)%3]-e[(i+2)%3]*f[(i+1)%3]));
      const k=abs.indexOf(Math.max(...abs)),x=k===0?1:0;
      return [a,b,c].map(v=>[v[x]/226,v[3-k-x]/226]);
    });
    if(!uv||uv.length!==p.faces.length||uv.some(t=>t.some(pair=>pair.some(n=>!Number.isFinite(n)||Math.abs(n)>1000))))
      fail(p.id+' 無法展開，請改用直紋或確認零件方向。');
    return uv;
  }
  function charts(r){
    return Object.fromEntries(r.parts.filter(p=>p.finish).map(p=>[p.id,chart(p)]));
  }
  // slot names a separately swappable group; parts sharing a name must share the finish.
  function finish(r,m,ids,kind,mode,slot){
    if(!ids.length||!Object.hasOwn(colors,kind))fail('請先選取零件和材料。');
    const wood=woods.includes(kind);
    if(wood&&!['bent','straight'].includes(mode))fail('請指定紋理方向。');
    const name=(slot??'').trim()||slots[kind];
    if(name.length>64||/[\x00-\x1f\x7f]/.test(name))fail('材質槽名稱須為 1 至 64 字。');
    const set=new Set(ids),wanted=wood?kind+'_'+mode:['linen','charcoal','darkgrey'].includes(kind)||braided(kind)?kind:undefined;
    if(name!==slots[kind]&&r.parts.some(p=>!set.has(p.id)&&p.material_group===name&&tileName(p.finish||'')!==kind))
      fail('材質槽「'+name+'」已有其他材料，請換一個名稱或一併選取。');
    const parts=r.parts.map(p=>{
      if(!set.delete(p.id))return p;
      if(p.kind!=='mesh'||p.opacity<1||Object.keys(p.pbr_textures||{}).length)fail(p.id+' 無法覆蓋既有貼圖、透明或非網格件。');
      const q={...p,material_group:name,color:colors[kind].slice()};
      if(wanted)q.finish=wanted;
      else delete q.finish;
      if(q.finish)chart(q);
      return q;
    });
    if(set.size)fail('選取的零件已不存在。');
    return {...D.validate({...r,parts},m),ids,warnings:[]};
  }
  function rails(r,m,opts){
    const initial=G.buildRecipe(r,m).bounds;
    let q=R.build(r,m,{...opts,slot:'新增橫檔',color:[197,168,131]});
    if(opts.lock){
      const b=G.buildRecipe(q.recipe,m).bounds;
      const delta=initial.center.map((v,i)=>v-b.center[i]);
      const aligned={...q.recipe,parts:q.recipe.parts.map(p=>({...p,position:p.position.map((x,i)=>x+delta[i])}))};
      const [width,depth,height]=initial.size;
      const fit=Spec.apply(aligned,m,{width,depth,height});
      S.check(aligned,fit.recipe,m);
      q={...q,recipe:fit.recipe,warnings:[...fit.warnings,'已將補件後的模型校回原外框。']};
    }
    return q;
  }
  function bend(r,m,rise,sweep){
    if(![rise,sweep].every(v=>Number.isFinite(v)&&Math.abs(v)<=40)||(!rise&&!sweep))fail('請輸入 ±40 mm 內的調整量。');
    const roles=A.detect(r,m);
    if(!roles.integrated||m&&m.some((n,i)=>Math.abs(n-G.identity[i])>1e-8)||r.parts.some(p=>p.kind!=='mesh'||p.rotation.some(Boolean)))
      fail('需要正面朝 −Y 的連續雙側曲木支架，請先確認座墊與零件方向。');
    const a=A.measure(r,m,roles),bounds=G.buildRecipe(r,m).bounds,floor=bounds.min[2];
    const seat=a.seatHeight,low=Math.min(...a.armHeights),high=Math.max(...a.armHeights);
    if(low-seat<Math.abs(rise)*4||a.height-high<Math.abs(rise)*4||low<=seat||high>=a.height)
      fail('可調整的支架跨度不足。');
    // One continuous deformation field on the entire connected upper
    // assembly, so that the arm joints and back follow the same motion.
    const parts=r.parts.map(p=>{
      const vertices=p.vertices.map(([x,y,z])=>{
        const h=z+p.position[2]-floor;
        const t=Math.max(0,Math.min(1,(h-seat)/(low-seat),(a.height-h)/(a.height-high)));
        const depth=y+p.position[1];
        const fade=Math.min(1,(bounds.max[1]-depth)/(a.depth*.23),(depth-bounds.min[1])/(a.depth*.23));
        return [x,y+sweep*t*fade,z+rise*t];
      });
      const center=G.bounds(vertices).center;
      return {...p,position:p.position.map((v,i)=>v+center[i]),vertices:vertices.map(v=>v.map((x,i)=>x-center[i]))};
    });
    const q=D.validate({...r,parts},m),b=A.measure(q.recipe,m,roles);
    if(['width','depth','height','seatWidth','seatDepth','seatHeight'].some(k=>Math.abs(a[k]-b[k])>.001)||
      b.armHeights.some((v,i)=>Math.abs(v-a.armHeights[i]-rise)>.001))
      fail('變形超出原外框或移動了座面，請縮小調整。');
    const check=S.check(r,q.recipe,m,p=>J.inspect(p,roles));
    if(check.joints.warnings.length)fail(check.joints.warnings[0]);
    return {...q,ids:roles.armIds,warnings:check.warnings,contacts:check.contacts,from:a.armHeights,to:b.armHeights};
  }
  return {woods,chart,charts,finish,rails,bend,colors,slots,labels,tileName};
});
