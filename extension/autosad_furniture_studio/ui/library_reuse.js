/* Load after model_viewport.js and workspace.js. */
(function(root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./model_viewport.js').geometry, require('./workspace.js'));
  } else root.LibraryReuse = factory(root.FurnitureGeometry, root.CanvasData);
})(typeof window === 'undefined' ? globalThis : window, function(G, Data) {
  'use strict';

  const presets = Object.freeze([
    ['oak', '自然白橡', '木材', '#d7b58b'],
    ['walnut', '深胡桃木', '木材', '#684734'],
    ['teak', '暖柚木', '木材', '#ad7445'],
    ['linen', '米白亞麻', '布料', '#e1d9c9'],
    ['wool', '霧灰羊毛', '布料', '#93918e'],
    ['velvet', '墨綠絨布', '布料', '#31564d'],
    ['tan', '焦糖牛皮', '皮革', '#aa623a'],
    ['black', '黑色皮革', '皮革', '#302e2d'],
    ['brass', '黃銅', '金屬', '#bc995b'],
    ['steel', '不鏽鋼', '金屬', '#b7bdc1'],
    ['clear', '透明玻璃', '玻璃', '#c4e2de', 0.18],
    ['smoke', '茶色玻璃', '玻璃', '#806858', 0.45]
  ].map(([key,name,category,color,opacity = 1]) =>
    Object.freeze({kind:'finish', id:'builtin-' + key, name, category, color, opacity})));

  function unique(base, used) {
    let value = base;
    for (let i = 2; used.has(value); i++) {
      const suffix = '-' + i;
      value = base.slice(0, 64 - suffix.length).replace(/[\uD800-\uDBFF]$/, '') + suffix;
    }
    used.add(value);
    return value;
  }

  // Ruby also uses the part ID as the material key for ungrouped textures.
  const keys = parts => new Set(parts.flatMap(p => [p.id, p.material_group]));

  function finish(recipe, partId, preset, scope = 'slot') {
    if (!preset || preset.kind !== 'finish' || typeof preset.color !== 'string' ||
        !/^#[0-9a-f]{6}$/i.test(preset.color) || !Number.isFinite(preset.opacity) ||
        preset.opacity < 0.05 || preset.opacity > 1 || !['slot','part'].includes(scope)) {
      throw Error('請指定有效的材質色碼、不透明度與套用範圍。');
    }
    const result = Data.validate(recipe).recipe;
    const target = result.parts.find(p => p.id === partId);
    if (!target) throw Error('找不到指定零件。');
    const selected = scope === 'slot' && target.material_group
      ? result.parts.filter(p => p.material_group === target.material_group) : [target];
    if (selected.some(p => p.finish || Object.keys(p.pbr_textures || {}).length)) {
      throw Error('選取範圍含有貼圖，已取消換色。');
    }
    if (scope === 'part' && target.material_group) {
      // Keep a distinct group so dense meshes retain the cloud mesh budget.
      target.material_group = unique(target.material_group, keys(result.parts));
    }
    const color = preset.color.slice(1).match(/../g).map(s => parseInt(s, 16));
    for (const p of selected) {
      p.color = color.slice();
      p.opacity = preset.opacity;
    }
    return result;
  }

  // Flatten independent roots without reordering vertices or dropping UVs.
  // Translation alone can retain the original editable primitives.
  function world({recipe, root_transform: matrix}) {
    const translate = !matrix || matrix.slice(0,12).every((v,i) => v === G.identity[i]);
    const corners = [];
    for (const p of recipe.parts) {
      const mesh = p.kind === 'mesh' ? p : G.meshForPart(p);
      const points = mesh.vertices.map(v => G.transformPoint(v,p.rotation,p.position,matrix));
      const b = G.bounds(points);
      corners.push(b.min,b.max);
      if (translate) {
        if (matrix) p.position = p.position.map((v,i) => v + matrix[12+i]);
      } else {
        for (const key of ['size','radius','height','segments']) delete p[key];
        p.kind = 'mesh';
        p.position = b.center;
        p.rotation = [0,0,0];
        p.vertices = points.map(v => v.map((n,i) => n - b.center[i]));
        p.faces = mesh.faces;
      }
    }
    return G.bounds(corners);
  }

  function place(current, asset, options = {}) {
    if (!options || typeof options !== 'object' || Array.isArray(options)) {
      throw Error('併放設定無效。');
    }
    const {gap = 100, side = 'right'} = options;
    if (!Number.isFinite(gap) || gap < 0 || gap > 5000 || !['left','right'].includes(side)) {
      throw Error('請選擇左側或右側，間距需為 0 至 5000 mm。');
    }
    const a = Data.validate(current.recipe,current.root_transform);
    const b = Data.validate(asset.recipe,asset.root_transform);
    const parts = a.recipe.parts;
    if (parts.length + b.recipe.parts.length > G.limits.parts) {
      throw Error('合併超出零件數量限制，請改為獨立版本。');
    }
    const base = world(a), incoming = world(b);
    const offset = [
      side === 'right' ? base.max[0] + gap - incoming.min[0] : base.min[0] - gap - incoming.max[0],
      base.center[1] - incoming.center[1], base.min[2] - incoming.min[2]
    ];
    const used = keys(parts), groups = new Map();
    for (const p of b.recipe.parts) {
      p.position = p.position.map((n,i) => n + offset[i]);
      p.id = unique(p.id,used);
      const slot = p.material_group;
      if (slot) {
        if (!groups.has(slot)) groups.set(slot,unique(slot,used));
        p.material_group = groups.get(slot);
      }
      parts.push(p);
    }
    try {
      return Data.validate(a.recipe,null);
    } catch (err) {
      throw Error('無法合併，請改為獨立版本。' + err.message);
    }
  }

  return {place, presets, finish};
});
