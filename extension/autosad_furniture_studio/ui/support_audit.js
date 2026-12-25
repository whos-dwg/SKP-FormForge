/* Advisory part-level connectivity in world mm. A contact does not prove load capacity. */
(function(root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./model_viewport.js').geometry, require('./mesh_contact.js'));
  } else root.SupportAudit = factory(root.FurnitureGeometry, root.MeshContact);
})(typeof window === 'undefined' ? globalThis : window, function(G, M) {
  'use strict';
  const band = 1.5;
  const unknown = summary => ({status:'unknown', summary, issues:[]});

  // Only referenced vertices count as floor or contact evidence.
  function prepare(scene) {
    const parts = new Map(scene.parts.map(({id}) => [id, {id, faces:[], points:[]}]));
    const used = new Uint8Array(scene.vertices.length);
    for (const {indices, partId} of scene.triangles) {
      const p = parts.get(partId);
      p.faces.push(indices);
      for (const i of indices) if (!used[i]) {
        used[i] = 1;
        p.points.push(scene.vertices[i]);
      }
    }
    for (const p of parts.values()) {
      p.box = M.bounds(p.points);
      p.parent = p;
      p.tree = () => p.index ||= M.mesh(scene.vertices, p.faces).tree;
    }
    return [...parts.values()];
  }

  function find(p) {
    while (p !== p.parent) p = p.parent;
    return p;
  }

  // A shared cell proves distance <= band. Misses still require triangle checks.
  function cellsTouch(a,b) {
    const scale = Math.sqrt(3)/band;
    const key = v => Math.floor(v[0]*scale)+','+Math.floor(v[1]*scale)+','+Math.floor(v[2]*scale);
    if (!a.cells) a.cells = new Set(a.points.map(key));
    return b.points.some(v => a.cells.has(key(v)));
  }

  function connect(parts) {
    const pairs = [];
    for (const a of parts) for (const b of parts) {
      if (a.id >= b.id || M.separation(a.box,b.box)>band*band) continue;
      pairs.push(a.points.length>b.points.length ? [a,b] : [b,a]);
    }
    // Resolve nearby frame members before broad overlapping cushion boxes.
    // Once joined, these pairs no longer need expensive surface searches.
    const cost=([a,b])=>Math.max(a.faces.length,b.faces.length);
    pairs.sort((a,b)=>cost(a)-cost(b));
    // Bound the work even for overlapping meshes with densely interleaved faces.
    let visits = 30000;
    function touches(a,b) {
      if (--visits < 0) throw new RangeError('contact budget');
      if (M.separation(a,b)>band*band) return false;
      if (a.faces && b.faces) {
        visits -= a.faces.length*b.faces.length;
        if (visits < 0) throw new RangeError("contact budget");
        return !!M.contact(a,b,band);
      }
      if (!a.faces && (b.faces || M.norm(M.sub(a.hi,a.lo)) >= M.norm(M.sub(b.hi,b.lo)))) {
        return a.children.some(child => touches(child,b));
      }
      return b.children.some(child => touches(a,child));
    }
    for (const test of [cellsTouch, (a,b) => touches(a.tree(),b.tree())]) {
      for (const [a,b] of pairs) {
        const x = find(a), y = find(b);
        if (x !== y && test(a,b)) x.parent = y;
      }
    }
  }

  function inspect(parts) {
    const issues = [];
    function report(group,text,severity='review') {
      issues.push({ids:group.map(p=>p.id), text, severity});
    }
    const bottom = p => p.box.lo[2];
    const z = Math.min(...parts.map(bottom));
    if (z > band) report(parts, '整體離地約 '+z.toFixed(1)+' mm，請確認安裝高度。', z>10?'fail':'review');
    if (z < -band) report(parts.filter(p=>bottom(p)<-band), '零件低於地面，請確認基準高度。');
    if (parts.length>1) {
      connect(parts);
      const groups = new Map();
      for (const p of parts) {
        const root = find(p);
        if (!groups.has(root)) groups.set(root,[]);
        groups.get(root).push(p);
      }
      const span = p => Math.max(...M.sub(p.box.hi,p.box.lo));
      const largest = Math.max(...parts.map(span));
      for (const group of groups.values()) {
        const low = Math.min(...group.map(bottom));
        const large = Math.max(...group.map(span)) >= largest*.25;
        if (low > Math.max(z,0)+band) {
          // Surface tests can miss containment. Reserve failure for a clear box gap.
          const isolated = group.every(a=>parts.every(b=>find(a)===find(b) || M.separation(a.box,b.box)>100));
          report(group, large?'大件未找到通往地面的接觸，疑似懸浮。':'小件孤立，請確認接合。',
            large && isolated && low>10 ? 'fail':'review');
        } else if (!large && groups.size>1) report(group,'小件獨立落地，請確認是否為碎件。');
      }
    }
    const status = issues.some(i=>i.severity==='fail')?'fail':issues.length?'review':'ok';
    return {status, summary:issues.length?'有 '+issues.length+' 處落地或接合疑慮。':'零件可連至地面，未驗證承重。', issues};
  }

  function check(recipe, root_transform) {
    try {
      if (!G || !M || !recipe?.parts?.length) return unknown('缺少幾何資料或檢查工具。');
      if (recipe.parts.length>G.limits.parts) return unknown("零件數超出檢查上限。");
      if (root_transform) {
        const axis = i => root_transform.slice(i,i+3);
        if (!M.dot(axis(0),M.cross(axis(4),axis(8)))) return unknown("模型變換無效。");
      }
      let faces=0, vertices=0;
      for (const p of recipe.parts) {
        faces += p.faces?.length || 0;
        vertices += p.vertices?.length || 0;
      }
      if (faces>G.limits.triangles || vertices>G.limits.vertices)
        return unknown('模型超出檢查上限。');
      const scene = G.buildRecipe(recipe,root_transform);
      if (scene.warnings.length || !scene.parts.length ||
          scene.parts.reduce((n,p)=>n+p.triangleCount,0)!==scene.triangles.length)
        return unknown('幾何不完整，無法判斷。');
      return inspect(prepare(scene));
    } catch (e) {
      return unknown(e.message==='contact budget'?'接觸檢查超出上限。':'無法判斷模型接合。');
    }
  }
  return {check};
});
