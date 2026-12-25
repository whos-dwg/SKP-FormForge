/* Back rails in world mm. Front is -Y, vertical is Z. */
(function(root, factory) {
  if (typeof module === 'object' && module.exports)
    module.exports = factory(require('./workspace.js'), require('./mesh_contact.js'));
  else root.RailBuilder = factory(root.CanvasData, root.MeshContact);
})(typeof window === 'undefined' ? globalThis : window, function(Data, M) {
  'use strict';
  const fail = message => { throw new Error(message); };
  const steps = 32, ring = 16;
  const world = p => p.vertices.map(v => M.add(v,p.position));

  // Intersect actual triangle edges, including horizontal edges at the cut.
  function section(piece,z) {
    const points = [];
    for (const face of piece.faces) {
      for (let i=0;i<3;i++) {
        const a = piece.points[face[i]], b = piece.points[face[(i+1)%3]];
        if (a[2]===z) points.push(a);
        if ((a[2]-z)*(b[2]-z)<0)
          points.push(M.add(a,M.mul(M.sub(b,a),(z-a[2])/(b[2]-a[2]))));
      }
    }
    return M.bounds(points);
  }

  function anchor(group,z,height,side) {
    const candidates = group.map(piece => ({piece,cut:section(piece,z)}))
      .filter(({cut}) => cut.hi[0]>cut.lo[0] && cut.hi[1]>cut.lo[1]);
    if (candidates.length!==1) fail(z+' mm 的'+(side===1?'左':'右')+'框截面缺失或重疊，請調整高度或選取。');
    const [{piece,cut}] = candidates;
    const low = section(piece,z-height/2), high = section(piece,z+height/2);
    const slope = (high.hi[1]-low.hi[1])/height;
    if (!Number.isFinite(slope) || Math.abs(slope)>1)
      fail(z+' mm 的框件未涵蓋整個檔高或傾斜過大。');
    const inset = Math.min(6,(cut.hi[0]-cut.lo[0])*.3);
    const x = (side===1 ? cut.hi[0] : cut.lo[0])-side*inset;
    return {piece,x,slope,inner:x+side*inset,rear:cut.hi[1],thickness:cut.hi[1]-cut.lo[1]};
  }

  function clip(poly,axis,limit,sign) {
    const result = [];
    for (let i=0;i<poly.length;i++) {
      const a = poly[i], b = poly[(i+1)%poly.length];
      const da = sign*(a[axis]-limit), db = sign*(b[axis]-limit);
      if (da>=0) result.push(a);
      if (da*db<0) result.push(M.add(a,M.mul(M.sub(b,a),da/(da-db))));
    }
    return result;
  }

  // The parabolic front is concave in X and linear in Z. Maximum intrusion
  // occurs at a clipped polygon vertex. Include the chord error of the mesh.
  function clearance(pieces,left,right,z,height,front,bow) {
    let shift = 0;
    for (const p of pieces) {
      if (p===left.piece || p===right.piece || p.hi[2]<z-height/2 || p.lo[2]>z+height/2) continue;
      for (const face of p.faces) {
        let poly = face.map(i=>p.points[i]);
        if (poly.every(v=>v[2]<z-height/2) || poly.every(v=>v[2]>z+height/2)) continue;
        poly = clip(clip(poly,2,z-height/2,1),2,z+height/2,-1);
        poly = clip(clip(poly,0,left.x,1),0,right.x,-1);
        for (const [x,y,h] of poly)
          shift = Math.max(shift,y-front(x,h-z)+bow/(steps*steps)+.25);
      }
    }
    return shift;
  }

  function rail(id,z,left,right,pieces,{height,depth,bow,slot,color}) {
    const span = right.x-left.x;
    if (left.inner>=right.inner || span<=depth || bow>span/4 || Math.abs(left.rear-right.rear)>span/4 ||
        Math.abs(left.slope-right.slope)>.35)
      fail(z+' mm 的左右框方向、跨度或拱度不相容。');
    const slope = (left.slope+right.slope)/2;
    const overlap = Math.min(4,depth*.35,left.thickness*.35,right.thickness*.35);
    function front(x,h) {
      const t = (x-left.x)/span;
      return left.rear+(right.rear-left.rear)*t-overlap+slope*h+4*bow*t*(1-t);
    }
    const shift = clearance(pieces,left,right,z,height,front,bow);
    const vertices = [], faces = [], radius = Math.min(3,.4*depth,.4*height);
    for (let i=0;i<=steps;i++) {
      const x = left.x+span*i/steps;
      for (let c=0;c<4;c++) for (let j=0;j<=3;j++) {
        const a = (c+j/3)*Math.PI/2;
        const h = (c<2?1:-1)*(height/2-radius)+radius*Math.sin(a);
        const y = front(x,h)+shift+(c===0||c===3?depth-radius:radius);
        vertices.push([x,y+radius*Math.cos(a),z+h]);
      }
      if (i<steps) for (let j=0;j<ring;j++) {
        const a = i*ring+j, b = i*ring+(j+1)%ring;
        faces.push([a,b,b+ring],[a,b+ring,a+ring]);
      }
    }
    const end = steps*ring;
    for (let j=1;j<ring-1;j++) faces.push([0,j+1,j],[end,end+j,end+j+1]);
    const tree = M.mesh(vertices,faces).tree;
    for (const {piece} of [left,right]) {
      piece.tree ||= M.mesh(piece.points,piece.faces).tree;
      if (!M.contact(tree,piece.tree,1e-6))
        fail(z+' mm 避開背墊後無法接觸 '+piece.id+'，請調整拱度或高度。');
    }
    const {lo,hi} = M.bounds(vertices), position = M.mul(M.add(lo,hi),.5);
    return {id,name:'背橫檔 '+z+' mm',kind:'mesh',position,rotation:[0,0,0],
      color,material_group:slot,vertices:vertices.map(v=>M.sub(v,position)),faces};
  }

  function build(recipe,root_transform,{leftIds,rightIds,levels,height,depth,bow,slot,color}) {
    const input = Data.validate(recipe,root_transform);
    if (input.root_transform?.some((v,i)=>v!==(i%5===0?1:0)) ||
        recipe.parts.some(p=>p.kind!=='mesh'||p.faces.some(f=>f.length!==3)) ||
        input.recipe.parts.some(p=>p.rotation.some(v=>v!==0)))
      fail('僅支援無旋轉的三角網格與單位根變換。');
    if (![height,depth,bow].every(Number.isFinite) || height<=0 || depth<=0 || bow<0 ||
        !Array.isArray(levels) || !levels.length || levels.length>6 ||
        Array.from(levels).some((z,i)=>!Number.isFinite(z)||z<height/2 ||
          levels.slice(0,i).some(other=>Math.abs(z-other)<=height)))
      fail('請指定有效截面、非負拱度與 1 至 6 個不重疊的距地高度。');
    if (typeof slot!=='string'||!slot.trim()||!Array.isArray(color)) fail('請指定材質槽與 RGB 顏色。');
    const pieces = input.recipe.parts.map(p=>{
      const points = world(p);
      return {id:p.id,points,faces:p.faces,...M.bounds(points)};
    });
    const byId = new Map(pieces.map(p=>[p.id,p]));
    if (![leftIds,rightIds].every(ids=>Array.isArray(ids)&&ids.length&&Array.from(ids).every(id=>byId.has(id))) ||
        new Set([...leftIds,...rightIds]).size!==leftIds.length+rightIds.length)
      fail('左右框請分別選取存在且不重複的零件。');
    const left = leftIds.map(id=>byId.get(id)), right = rightIds.map(id=>byId.get(id));
    const rear = Math.max(...pieces.map(p=>p.hi[1])), warnings = [];
    let serial = 1;
    const rails = levels.map(z=>{
      while (byId.has('rail_'+serial)) serial++;
      return rail('rail_'+serial++,z,anchor(left,z,height,1),anchor(right,z,height,-1),
        pieces,{height,depth,bow,slot,color});
    });
    const extra = Math.max(...rails.map(p=>M.bounds(world(p)).hi[1]))-rear;
    if (extra>0) warnings.push('橫檔使模型後深增加 '+(Math.ceil(extra*10)/10)+' mm，請核對整體尺寸。');
    const result = Data.validate({...recipe,parts:recipe.parts.concat(rails)},input.root_transform);
    return {...result,ids:rails.map(p=>p.id),warnings};
  }
  return {build};
});
