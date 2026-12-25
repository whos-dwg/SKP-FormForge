(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.MaterialMatch = api;
})(typeof window === 'undefined' ? null : window, function () {
  'use strict';
  const textured = p => !!p.finish || Object.keys(p.pbr_textures || {}).length > 0;
  const rgb = a => Array.isArray(a) && a.length === 3 &&
    [0, 1, 2].every(i => Number.isFinite(a[i]) && a[i] >= 0 && a[i] <= 255);
  const hex = a => '#' + a.map(n => Math.round(n).toString(16).padStart(2, '0')).join('');

  function change(recipe, ids, color, slot) {
    if (typeof color === 'string' && /^#[a-f0-9]{6}$/i.test(color)) {
      color = color.slice(1).match(/../g).map(s => parseInt(s, 16));
    }
    if (!rgb(color) || !color.every(Number.isInteger)) throw new Error('請指定有效的 RGB 色碼。');
    const selected = new Set(ids);
    const parts = recipe.parts.map(p => {
      if (!selected.delete(p.id)) return p;
      if (p.kind !== 'mesh') throw new Error('僅能編輯網格零件的材質槽。');
      if (textured(p)) throw new Error('選取範圍含有貼圖，已取消換色。');
      return { ...p, color: color.slice(), ...(slot ? { material_group: slot } : {}) };
    });
    if (selected.size) throw new Error('找不到指定零件。');
    return { ...recipe, parts };
  }

  function assign(recipe, ids, label, color) {
    if (!Array.isArray(ids) || !ids.length) throw new Error('請選取零件。');
    if (typeof label !== 'string' || !label.trim() || label.length > 64 ||
        /[\x00-\x1f\x7f\uD800-\uDFFF]/u.test(label)) throw new Error('材質槽名稱須為 1 至 64 字。');
    const used = new Set(recipe.parts.map(p => p.material_group));
    let slot = label.trim();
    for (let n = 2; used.has(slot); n++) {
      const suffix = ' ' + n;
      slot = label.trim().slice(0, 64 - suffix.length).replace(/[\uD800-\uDBFF]$/, '') + suffix;
    }
    return change(recipe, ids, color, slot);
  }

  function paint(recipe, id, color) {
    const part = recipe.parts.find(p => p.id === id);
    if (!part) throw new Error('找不到指定零件。');
    const ids = part.material_group
      ? recipe.parts.filter(p => p.material_group === part.material_group).map(p => p.id) : [id];
    return change(recipe, ids, color);
  }

  // Recipe vertices are local. Apply X, Y, Z rotations before measuring world bounds.
  function measure(p, sample, matrix) {
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    const pos = p.position || [0, 0, 0];
    const [x, y, z] = (p.rotation || [0, 0, 0]).map(a => a * Math.PI / 180);
    const [cx, cy, cz] = [x, y, z].map(Math.cos), [sx, sy, sz] = [x, y, z].map(Math.sin);
    for (const [u, v, w] of p.vertices) {
      const b = v * cx - w * sx, c = v * sx + w * cx, a = u * cy + c * sy;
      const local = [a * cz - b * sz + pos[0], a * sz + b * cz + pos[1], c * cy - u * sy + pos[2]];
      for (let i = 0; i < 3; i++) {
        const t = matrix ? local[0]*matrix[i]+local[1]*matrix[i+4]+local[2]*matrix[i+8]+matrix[i+12] : local[i];
        lo[i] = Math.min(lo[i], t);
        hi[i] = Math.max(hi[i], t);
      }
    }
    return { id: p.id, lo, hi, size: hi.map((n, i) => n - lo[i]),
      center: hi.map((n, i) => (n + lo[i]) / 2), sample: rgb(sample) ? sample : null };
  }

  function suggest(recipe, partColors = {}, keepSeat = false, matrix=null) {
    const parts = recipe.parts.filter(p => p.kind === 'mesh' && !textured(p) && p.vertices.length)
      .map(p => ({...measure(p, partColors[p.id],matrix),alpha:p.opacity??1}));
    if (!parts.length) return [];
    const min = [0, 1, 2].map(i => Math.min(...parts.map(p => p.lo[i])));
    const span = min.map((n, i) => Math.max(...parts.map(p => p.hi[i])) - n);
    const mid = span.map((s, i) => min[i] + s / 2);
    function mirrors(a, b) {
      return a !== b && a.size.every((s, i) => Math.abs(s - b.size[i]) <= 0.2 * Math.max(s, b.size[i])) &&
        [0, 1].some(axis => Math.abs(a.center[axis] - b.center[axis]) > span[axis] * 0.25 &&
          a.center.every((n, i) => Math.abs((axis === i ? 2 * mid[i] - n : n) - b.center[i]) <= span[i] * 0.08));
    }
    for (const p of parts) {
      const [w, d, h] = p.size, short = Math.min(w, d);
      const level = (p.center[2] - min[2]) / span[2];
      // A broad piece tucked under a wider seat can be a support or apron.
      const covered = parts.some(q => q.size[0] >= w && q.size[1] >= d &&
        q.center[2] > p.center[2] && Math.abs(q.lo[2] - p.hi[2]) <= h * 0.5 &&
        [0, 1].every(i => Math.abs(q.center[i] - p.center[i]) < p.size[i] * 0.2));
      p.pad = !covered && w >= span[0] * 0.55 && d >= span[1] * 0.55 &&
        h >= short * 0.13 && h <= short * 0.48 && level > 0.26 && level < 0.76 &&
        [0, 1].every(i => Math.abs(p.center[i] - mid[i]) <= span[i] * 0.2);
    }
    // Use a mirrored partner only to fill a missing observation. Never read p.color.
    for (const p of parts) {
      p.tone = p.sample || parts.find(q => q.sample && mirrors(p, q))?.sample;
    }
    const groups = [];
    // A dark wood rail and a grey seat may have similar intensity. Compare
    // colour relative to the local grey level, discounting illumination.
    const similar = (a,b) => {
      const delta=a.map((v,i)=>v-b[i]);
      const light=(delta[0]+delta[1]+delta[2])/3;
      return Math.hypot(...delta.map(d=>d-light),light*0.32)<=23;
    };
    // A full-width curved back that wraps around the seat at cushion level
    // differs from a rail separated from the seat by exposed uprights.
    const seats=parts.filter(p=>p.pad);
    const seat=seats.length===1?seats[0]:null;
    const backs=seat ? parts.filter(p=>!p.pad && p.size[0]>=span[0]*.68 &&
      p.size[1]>=span[1]*.17 && p.size[1]<=span[1]*.72 &&
      p.size[2]>=span[2]*.24 && p.hi[2]>=min[2]+span[2]*.88 &&
      Math.abs(p.center[0]-seat.center[0])<span[0]*.14 &&
      Math.abs(p.center[1]-seat.center[1])>=span[1]*.16 &&
      p.lo[2]<=seat.hi[2]+span[2]*.04 && p.lo[2]>=seat.lo[2]-span[2]*.06) : [];
    const back=backs.length===1 ? backs[0] : null;
    const pair=back && !keepSeat && seat.alpha===back.alpha &&
      (!seat.tone || !back.tone || similar(seat.tone,back.tone));
    function compatible(p,q){
      if(p.alpha!==q.alpha)return false;
      if(pair)return (p===seat||p===back)===(q===seat||q===back);
      return !keepSeat || p.pad===q.pad;
    }
    if(pair)groups.push([seat,back]);
    for (const p of parts) {
      if (!p.tone || (pair && (p===seat||p===back))) continue;
      let group = groups.find(g => g.every(q => compatible(p,q) && q.tone && similar(p.tone,q.tone)));
      if (!group) groups.push(group = []);
      group.push(p);
    }
    for (const p of parts) {
      if (p.tone || (pair && (p===seat||p===back))) continue;
      let group = groups.find(g => g.some(q => compatible(p,q) && mirrors(p, q))) ||
        groups.find(g => g.some(q => compatible(p,q) && q.pad === p.pad));
      if (!group) groups.push(group = []);
      group.push(p);
    }
    const labels = new Map();
    return groups.map(g => {
      const samples = g.filter(p => p.sample);
      const pad = g.every(p => p.pad), paired=pair && g.includes(seat);
      const base = paired ? '座背軟包' : groups.length === 1 ? '整體' : pad ? '座墊候選' :
        g.some(p => p.pad) ? '相近色零件' : '框架候選';
      const count = (labels.get(base) || 0) + 1;
      labels.set(base, count);
      const color = samples.length ? hex([0, 1, 2].map(i =>
        samples.reduce((sum, p) => sum + p.sample[i], 0) / samples.length)) :
        paired ? '#b29b85' : pair ? '#bab5aa' : pad ? '#c9ac8e' : '#92745b';
      const shape = paired ? '環抱靠背貼近座面，推測同料' : pad ? '中段寬厚水平件' : groups.length === 1 ? '未明確分出不同材質' : '依外形及相對位置暫分';
      const symmetry = g.some(p => g.some(q => mirrors(p, q))) ? '，含對稱件' : '';
      const source = samples.length ? '參考照片取樣 ' + samples.length + ' 件' : '使用建議色';
      return { label: base + (count > 1 ? ' ' + count : ''), ids: g.map(p => p.id), color,
        reason: shape + symmetry + '，' + source + '。' };
    });
  }

  return { suggest, assign, paint };
});
