/* Exposed screw heads on axis-aligned side frames. All measurements in world mm. */
(function(root, factory) {
  if (typeof module === 'object' && module.exports)
    module.exports = factory(require('./model_viewport.js').geometry, require('./workspace.js'));
  else root.HardwareSplit = factory(root.FurnitureGeometry, root.CanvasData);
})(typeof window === 'undefined' ? globalThis : window, function(G, Data) {
  'use strict';

  function heads(part, points, side) {
    const box = G.bounds(points);
    const edge = side > 0 ? box.max[0] : box.min[0];
    const depth = points.map(v => side * (edge - v[0]));
    // Estimate the frame skin by projected area in 1 mm depth bands.
    // Fine triangulation on a head must not outweigh a broad flat frame.
    const bands = new Map();
    const areas = part.faces.map(([i,j,k]) => {
      const [a,b,c] = [points[i],points[j],points[k]];
      const area = Math.abs((b[1]-a[1])*(c[2]-a[2])-(b[2]-a[2])*(c[1]-a[1]))/2;
      const band = Math.floor((depth[i]+depth[j]+depth[k])/3);
      bands.set(band,(bands.get(band)||0)+area);
      return area;
    });
    let skin = 0, support = 0;
    for (const [band,area] of bands) {
      if (band <= box.size[0]/2 && area > support) {
        skin = band;
        support = area;
      }
    }
    // A second, wider rail can sit farther inboard on the same part.
    const threshold = support*.25;
    for (const [band,area] of bands) {
      if (band < skin && area >= threshold) {
        skin = band;
        support = area;
      }
    }
    if (skin < 1) return [];

    // Weld coincident UV seams for connectivity only. Each triangle incident
    // to an exposed vertex belongs to exactly one connected component.
    const keys = points.map((v,i) => depth[i] < skin-.6 ? v.join(',') : null);
    const adjacent = new Map();
    part.faces.forEach((face,i) => {
      for (const j of face) {
        const key = keys[j];
        if (!key) continue;
        if (!adjacent.has(key)) adjacent.set(key,[]);
        adjacent.get(key).push(i);
      }
    });
    const result = [];
    for (const key of adjacent.keys()) {
      const queue = [key], faces = new Set(), tips = new Set();
      while (queue.length) {
        const next = queue.pop(), incident = adjacent.get(next);
        if (!incident) continue;
        adjacent.delete(next);
        for (const i of incident) {
          if (faces.has(i)) continue;
          faces.add(i);
          for (const j of part.faces[i]) if (keys[j]) {
            tips.add(points[j]);
            queue.push(keys[j]);
          }
        }
      }
      if (faces.size < 6 || faces.size === part.faces.length) continue;
      const {center,size:[,w,h]} = G.bounds([...tips]);
      const diameter = (w+h)/2, height = skin-side*(edge-center[0]);
      if (!diameter || Math.min(w,h)<.72*Math.max(w,h) || support<2*diameter**2 ||
          height < .06*diameter || height > diameter) continue;
      const indices = [...faces].sort((a,b)=>a-b);
      const area = indices.reduce((sum,i)=>sum+areas[i],0);
      if (area < .4*diameter**2 || area > 1.45*diameter**2) continue;
      const radius = v => Math.hypot(v[1]-center[1],v[2]-center[2]);
      if ([...tips].some(v=>radius(v)>.64*diameter) ||
          indices.some(i=>part.faces[i].some(j=>radius(points[j])>.85*diameter ||
            depth[j]>skin+.25*diameter))) continue;
      result.push({id:part.id+'_'+(side>0?'R':'L')+indices[0],partId:part.id,
        center:G.bounds(indices.flatMap(i=>part.faces[i].map(j=>points[j]))).center,
        diameter,side,faceCount:indices.length,indices});
    }
    return result;
  }

  function scan(recipe,m,{ids,minDiameter=8,maxDiameter=26}={}) {
    const candidates = [], warnings = [];
    if (!Array.isArray(ids) || !ids.length || ![minDiameter,maxDiameter].every(Number.isFinite) ||
        minDiameter<=0 || maxDiameter<minDiameter)
      return {candidates,warnings:['請選取側框並確認直徑範圍。']};
    if (m && (m.length!==16 || !m.every(Number.isFinite) || m[15]!==1 ||
        [1,2,3,4,6,7,8,9,11].some(i=>m[i]!==0) || [0,5,10].some(i=>m[i]<=0)))
      return {candidates,warnings:['只支援沿世界軸正向縮放及平移的模型。']};
    for (const id of new Set(ids)) {
      const p = recipe.parts.find(part=>part.id===id);
      if (p?.finish || p?.pbr_textures || p?.texture || p?.textures) {
        warnings.push(id+' 已有貼圖，略過。');
        continue;
      }
      if (p?.kind!=='mesh' || p.rotation?.some(a=>a!==0) || !p.vertices.length ||
          p.faces.some(f=>f.length!==3)) {
        warnings.push(id+' 須為未旋轉的三角網格。');
        continue;
      }
      const points = p.vertices.map(v=>G.transformPoint(v,p.rotation,p.position,m));
      for (const side of [-1,1]) for (const head of heads(p,points,side))
        if (head.diameter>=minDiameter && head.diameter<=maxDiameter) candidates.push(head);
    }
    return {candidates,warnings};
  }

  function detect(recipe,m=null,options) {
    const {candidates,warnings} = scan(recipe,m,options);
    return {candidates:candidates.map(({indices,...head})=>head),warnings};
  }

  function subset(p,indices) {
    const ids = [...new Set(indices.flatMap(i=>p.faces[i]))];
    const remap = new Map(ids.map((id,i)=>[id,i]));
    const points = ids.map(i=>p.vertices[i]), {center} = G.bounds(points);
    return {...p,position:center.map((x,k)=>x+(p.position?.[k]??0)),
      vertices:points.map(v=>v.map((x,k)=>x-center[k])),
      faces:indices.map(i=>p.faces[i].map(j=>remap.get(j))),
      ...(p.uvs ? {uvs:ids.map(i=>p.uvs[i].slice())} : {})};
  }

  function apply(recipe,root_transform=null,candidates=[],{slot='Hardware',color=[151,149,145]}={}) {
    const skip = (...warnings)=>({recipe,root_transform,ids:[],warnings});
    if (!Array.isArray(candidates) || !candidates.length) return skip('請勾選五金候選。');
    if (typeof slot!=='string' || !slot.trim() || slot.trim().length>64 ||
        !Array.isArray(color) || color.length!==3 || !color.every(v=>Number.isInteger(v)&&v>=0&&v<=255))
      return skip('請確認材質槽名稱及 RGB 色碼。');
    // Recompute membership from the current model. Never trust caller-supplied face lists.
    const {candidates:current,warnings} = scan(recipe,root_transform,{
      ids:candidates.map(c=>c.partId),minDiameter:Number.MIN_VALUE,maxDiameter:Number.MAX_VALUE});
    const selected = new Map(), used = new Set(recipe.parts.map(p=>p.id));
    for (const c of candidates) {
      const head = current.find(h=>h.id===c.id && h.partId===c.partId && h.diameter===c.diameter &&
        h.faceCount===c.faceCount && h.center.every((v,k)=>v===c.center?.[k]));
      if (!head) return skip(...warnings,'候選已失效，請重新偵測。');
      selected.set(head.id,head);
    }
    const parts = [], hardware = [];
    let serial = 1;
    for (const p of recipe.parts) {
      const chosen = [...selected.values()].filter(h=>h.partId===p.id);
      if (!chosen.length) { parts.push(p); continue; }
      const removed = new Set();
      for (const head of chosen) {
        for (const i of head.indices) {
          if (removed.has(i)) return skip('候選面重疊，未拆分。');
          removed.add(i);
        }
        let id;
        do { id='stud_'+String(serial++).padStart(2,'0'); } while (used.has(id));
        used.add(id);
        hardware.push({...subset(p,head.indices),id,name:'Hardware '+id,
          material_group:slot.trim(),color:color.slice()});
      }
      if (removed.size===p.faces.length) return skip('拆分後框件將沒有剩餘面。');
      parts.push(subset(p,p.faces.map((_,i)=>i).filter(i=>!removed.has(i))));
    }
    const output = {...recipe,parts:parts.concat(hardware)};
    try { Data.validate(output,root_transform); }
    catch (error) { return skip(error.message); }
    return {recipe:output,root_transform,ids:hardware.map(p=>p.id),warnings};
  }
  return {detect,apply};
});
