/* Starting values for the workshop inputs, derived from the current model.
 * Read-only: list() never changes the recipe and never throws. */
(function(root, factory) {
  if (typeof module === 'object' && module.exports)
    module.exports = factory(require('./model_viewport.js').geometry, require('./seat_anchors.js'),
      require('./rail_builder.js'), require('./hardware_split.js'));
  else root.WorkshopPresets = factory(root.FurnitureGeometry, root.SeatAnchors, root.RailBuilder, root.HardwareSplit);
})(typeof window === 'undefined' ? globalThis : window, function(G, A, R, H) {
  'use strict';

  const clamp = (n,lo,hi) => Math.max(lo, Math.min(hi, Math.round(n)));
  const preset = (id,label,ok,note,values) => ({id,label,note,ok,values});
  const identity = m => !m || m.every((v,i) => v === G.identity[i]);

  // Shared requirements of RailBuilder and WorkshopOps.bend.
  function survey(recipe,m) {
    const model = G.buildRecipe(recipe,m);
    if (!model.bounds || model.warnings.length) return {problem:'模型網格不完整，無法推算。'};
    if (!identity(m)) return {model,problem:'模型帶有整體變換，目前只支援未變換的模型。'};
    if (recipe.parts.some(p => p.kind !== 'mesh' || p.rotation?.some(Boolean)))
      return {model,problem:'只支援未旋轉的網格零件。'};
    const roles = A.detect(recipe,m);
    const boxes = new Map(model.parts.map(p => [p.id,p.bounds]));
    const floor = model.bounds.min[2], seat = boxes.get(roles.seatId);
    return {model,boxes,roles,floor,
      seatTop: seat ? seat.max[2] : null,
      problem: seat ? null : '無法辨識座面，請手動輸入數值。'};
  }

  /* ---- rails ---- */

  // Name, rail height as a multiple of the base height, and positions between
  // the lowest (0) and highest (1) usable centre.
  const RAILS = [
    ['rails-single','單道寬靠背檔',1.5,[.35]],
    ['rails-double','中段＋頂部雙檔',1.15,[.3,1]],
    ['rails-ladder','三道梯背',1,[0,2/3,1]],
    ['rails-slats','四道細檔',.7,[0,1/3,2/3,1]]
  ];

  const cut = (spans,[lo,hi]) => spans.flatMap(([a,b]) =>
    hi <= a || lo >= b ? [[a,b]] : [[a,lo],[hi,b]].filter(([x,y]) => y > x));

  // Centre heights where exactly one selected piece spans the whole rail.
  function coverage(pieces,h) {
    return pieces.flatMap((p,i) => pieces.reduce((spans,q,j) =>
      i === j ? spans : cut(spans,[q.min[2],q.max[2]]),
      p.size[2] > h ? [[p.min[2]+h/2, p.max[2]-h/2]] : []));
  }

  function usable(left,right,h,lowest,taken) {
    const other = coverage(right,h);
    let spans = coverage(left,h).flatMap(([a,b]) => other.map(([c,d]) => [Math.max(a,c,lowest),Math.min(b,d)]));
    for (const box of taken) spans = cut(spans,[box.min[2]-h/2-1, box.max[2]+h/2+1]);
    return spans.map(([a,b]) => [Math.ceil(a+.5), Math.floor(b-.5)])
      .filter(([a,b]) => b >= a).sort((a,b) => a[0]-b[0]);
  }

  const snap = (spans,z) => spans
    .map(([a,b]) => Math.max(a,Math.min(b,Math.round(z))))
    .sort((a,b) => Math.abs(a-z)-Math.abs(b-z))[0];

  // Ascending centres with more than one rail height between neighbours.
  function place(spans,h,fractions) {
    if (!spans.length) return null;
    const lo = spans[0][0];
    const hi = Math.max(lo, spans[spans.length-1][1]-Math.round(h*.9));
    const levels = [];
    for (const f of fractions) {
      const floor = levels.length ? levels[levels.length-1]+h+1 : -Infinity;
      const free = spans.filter(s => s[1] >= floor).map(([a,b]) => [Math.max(a,floor),b]);
      if (!free.length) return null;
      levels.push(snap(free,lo+f*(hi-lo)));
    }
    return levels;
  }

  // Run the real builder. On a local failure move only the reported rail.
  function attempt(recipe,m,options,spans) {
    let levels = options.levels, error;
    const start = levels.slice();
    for (const offset of [0,-20,20,-45,45]) {
      if (offset) {
        const i = levels.findIndex(z => error.message.startsWith(z+' mm'));
        if (i < 0) break;
        const z = snap(spans,start[i]+offset);
        if (levels.some((other,j) => j !== i && Math.abs(z-other) <= options.height)) continue;
        levels = levels.map((old,j) => j === i ? z : old);
      }
      try {
        return {levels, result:R.build(recipe,m,{...options,levels})};
      } catch (e) {
        error = e;
      }
    }
    return {levels, error};
  }

  function rails(recipe,m,context) {
    const s = survey(recipe,m);
    const byId = s.boxes || new Map();
    const {leftIds,rightIds} = context;
    const chosen = [leftIds,rightIds].every(ids => Array.isArray(ids) && ids.length);
    const valid = chosen && [...leftIds,...rightIds].every(id => byId.has(id)) &&
      new Set([...leftIds,...rightIds]).size === leftIds.length+rightIds.length;
    const left = valid ? leftIds.map(id => byId.get(id)) : [];
    const right = valid ? rightIds.map(id => byId.get(id)) : [];

    const floor = s.floor ?? 0;
    const seat = s.seatTop ?? floor+(s.model?.bounds?.size[2] ?? 800)*.45;
    const top = valid ? Math.min(...[left,right].map(side => Math.max(...side.map(b => b.max[2]))))
      : s.model?.bounds?.max[2] ?? floor+800;
    const back = Math.max(0,top-seat);
    const base = clamp(back*.076,20,70);
    const span = valid ? Math.min(...right.map(b => b.min[0])) - Math.max(...left.map(b => b.max[0]))
      : (s.model?.bounds?.size[0] ?? 500)*.65;
    const bow = clamp(span*.027,0,Math.min(40,Math.max(0,Math.floor(span/4))));
    const taken = [...byId].filter(([id]) => /^rail_\d+$/.test(id)).map(([,box]) => box);
    const rear = s.model?.bounds?.max[1] ?? 0;

    const problem = s.problem ||
      (!chosen ? '請先選取左框與右框零件。' :
       !valid ? '左右框請分別選取存在且不重複的零件。' :
       back < 100 ? '所選框件高出座面不足 100 mm，沒有可放橫檔的靠背空間。' : null);

    return RAILS.map(([id,label,scale,fractions]) => {
      const h = clamp(base*scale,4,160), d = clamp(h*.35,10,30);
      const values = levels => ({shopN:fractions.length, shopLevels:levels.join(', '),
        shopH:h, shopD:d, shopBow:bow});
      // Rough heights from seat and back, also shown while a preset is unavailable.
      const rough = fractions.map((f,i) => Math.max(Math.ceil(h/2),
        Math.round(seat+h/2+10+Math.max(i*(h+8),f*(back-h*2)))));
      if (problem) return preset(id,label,false,problem,values(rough));

      const spans = usable(left,right,h,seat+h/2+10,taken);
      const levels = place(spans,h,fractions);
      if (!levels) return preset(id,label,false,
        '座面以上的左右框高度放不下 '+fractions.length+' 道橫檔。',values(rough));
      try {
        const built = attempt(recipe,m,{leftIds,rightIds,levels,height:h,depth:d,bow,
          slot:'新增橫檔',color:[197,168,131]},spans);
        if (built.error) return preset(id,label,false,built.error.message,values(built.levels));
        const added = new Set(built.result.ids);
        const extra = Math.max(...built.result.recipe.parts.filter(p => added.has(p.id))
          .flatMap(p => p.vertices.map(v => v[1]+p.position[1]))) - rear;
        // A rail may stick out by its own bow and thickness. Anything further
        // means something pushed it back, and recalibration would distort more.
        if (extra > Math.max(s.model.bounds.size[1]*.05,bow+d)) return preset(id,label,false,
          '橫檔需避開其他零件而凸出背面約 '+Math.ceil(extra)+' mm，請改用其他高度。',values(built.levels));
        return preset(id,label,true,
          '中心高 '+built.levels.join('／')+' mm，檔高 '+h+'、厚 '+d+'、拱 '+bow+' mm'+
          (extra > 0 ? '；後深會增加約 '+Math.ceil(extra)+' mm，建議勾選校回原外框。' : '。'),
          values(built.levels));
      } catch (e) {
        return preset(id,label,false,e.message,values(levels));
      }
    });
  }

  /* ---- bend ---- */

  // Fractions of the free frame length (rise) and of the model depth (sweep).
  const BENDS = [
    ['bend-slight','側框頂微升',.02,0],
    ['bend-relaxed','升高並後移',.043,.01],
    ['bend-deep','大幅升高後移',.085,.02],
    ['bend-low','側框頂降低',-.043,0]
  ];

  // Geometric preflight only. Contact and joint checks run when the draft step
  // is added: they cost several hundred ms per trial on production meshes.
  function bend(recipe,m) {
    const s = survey(recipe,m);
    let problem = s.problem, low = 0, high = 0, room = 0;
    if (!problem && !s.roles.integrated) problem = '這件家具沒有成對的連續曲木側框，無法曲木調整。';
    if (!problem) {
      const arms = s.roles.armIds.map(id => s.boxes.get(id).max[2]-s.floor);
      low = Math.min(...arms);
      high = Math.max(...arms);
      room = Math.min(low-(s.seatTop-s.floor), s.model.bounds.size[2]-high);
      if (!(room >= 4)) problem = '側框可調整的支架跨度不足。';
    }
    const depth = s.model?.bounds?.size[1] ?? 700;
    const limit = problem ? 40 : Math.min(40,Math.floor(room/4));
    return BENDS.map(([id,label,up,back]) => {
      const rise = clamp((room || 230)*up,-limit,limit) || Math.sign(up);
      const sweep = clamp(depth*back,-40,40);
      const values = {shopRise:rise, shopSweep:sweep};
      if (problem) return preset(id,label,false,problem,values);
      return preset(id,label,true,
        '側框頂約 '+Math.round(high)+' → '+Math.round(high+rise)+' mm'+
        (sweep ? '，向後偏移 '+sweep+' mm' : '')+'；接合處於加入草稿時檢查。',values);
    });
  }

  /* ---- metal ---- */

  const SIZES = [
    ['metal-small','小型螺絲頭',5,11],
    ['metal-medium','中型螺栓蓋',12,18],
    ['metal-large','大型裝飾蓋',19,30]
  ];

  function metal(recipe,m) {
    const found = H.detect(recipe,m,{ids:recipe.parts.map(p => p.id),minDiameter:1,maxDiameter:100});
    const heads = found.candidates;
    const fitted = heads.length ? [['metal-fit','符合本模型',
      clamp(Math.floor(Math.min(...heads.map(c => c.diameter)))-1,1,100),
      clamp(Math.ceil(Math.max(...heads.map(c => c.diameter)))+1,1,100)]] : [];
    return fitted.concat(SIZES).map(([id,label,min,max]) => {
      const inside = heads.filter(c => c.diameter >= min && c.diameter <= max);
      const parts = [...new Set(inside.map(c => c.partId))];
      const note = inside.length ?
        '直徑 '+min+' 至 '+max+' mm 找到 '+inside.length+' 處，請先選取 '+parts.slice(0,4).join('、')+
          (parts.length > 4 ? ' 等 '+parts.length+' 件' : '')+' 再搜尋。' :
        !heads.length && found.warnings.length ? '有零件已貼圖、旋轉或非三角網格而略過，其餘未找到外露圓頭。' :
        '沒有找到直徑 '+min+' 至 '+max+' mm 的外露圓頭。';
      return preset(id,label,!!inside.length,note,{shopMin:min,shopMax:max});
    });
  }

  // Used when the recipe itself cannot be read.
  const FALLBACK = {
    rails: () => RAILS.map(([id,label,,f]) => [id,label,
      {shopN:f.length, shopLevels:'', shopH:42, shopD:15, shopBow:12}]),
    bend: () => BENDS.map(([id,label,up,back]) => [id,label,
      {shopRise:Math.sign(up)*5, shopSweep:back ? 5 : 0}]),
    metal: () => SIZES.map(([id,label,min,max]) => [id,label,{shopMin:min, shopMax:max}])
  };

  function list(recipe,root_transform,mode,context={}) {
    if (!Object.hasOwn(FALLBACK,mode)) return [];
    try {
      const m = root_transform ?? null;
      return mode === 'rails' ? rails(recipe,m,context || {}) : mode === 'bend' ? bend(recipe,m) : metal(recipe,m);
    } catch (e) {
      return FALLBACK[mode]().map(([id,label,values]) =>
        preset(id,label,false,'無法讀取這件模型，請手動輸入數值。',values));
    }
  }
  return {list};
});
