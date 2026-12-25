(function (root, factory) {
  if (typeof module === 'object' && module.exports)
    module.exports = factory(require('./symmetry_slots.js'));
  else root.SlotAudit = factory(root.SymmetrySlots);
})(globalThis, function (symmetry) {
  'use strict';

  const rgb = a => Array.isArray(a) && a.length === 3 &&
    [0,1,2].every(i => Number.isFinite(a[i]) && a[i] >= 0 && a[i] <= 255);

  // Allow ordinary shading. Flag extreme brightness or a large chromatic shift
  // only for review, since a photo sample can include shadow or background.
  function conflict(a,b) {
    const delta = a.map((v,i) => v-b[i]);
    const light = delta.reduce((s,d) => s+d,0)/3;
    return Math.abs(light) >= 110 || delta.some(d => Math.abs(d-light) >= 75);
  }

  function check(recipe, root_transform, {partColors = {}} = {}) {
    const issues = [];
    const report = (status,summary) => ({status,summary,issues});
    const review = (ids,text) => issues.push({ids,text,severity:'review'});
    const parts = recipe?.parts;
    if (!Array.isArray(parts) || !parts.length) return report('unknown','缺少可檢查的零件。');
    const ids = new Set(parts.map(p => p?.id));
    if (ids.size !== parts.length || [...ids].some(id => typeof id !== 'string' || !id.trim()))
      return report('unknown','零件識別碼缺漏或重複。');
    if (parts.length === 1 && parts[0].kind === 'mesh') {
      issues.push({ids:[parts[0].id],text:'整件只有一個網格，無法分件編輯。',severity:'fail'});
      return report('fail','未分件，無法獨立編輯。');
    }

    const groups = new Map(), missing = [], samples = Object.create(null);
    let complete = true, compared = false;
    for (const p of parts) {
      if (p.kind !== 'mesh' || p.finish || Object.keys(p.pbr_textures || {}).length) {
        complete = false;
        continue;
      }
      const slot = p.material_group;
      if (typeof slot !== 'string' || !slot.trim() || slot.trim() === '未歸類') {
        missing.push(p.id);
        continue;
      }
      if (!groups.has(slot)) groups.set(slot,[]);
      const color = partColors?.[p.id];
      if (rgb(color)) {
        samples[p.id] = color;
        groups.get(slot).push(p.id);
      } else complete = false;
    }
    if (missing.length) review(missing,'零件尚未歸入材質槽。');

    // One witness pair per slot keeps a single outlier from flooding the UI.
    for (const group of groups.values()) {
      if (group.length < 2) continue;
      compared = true;
      pairs: for (let i=1;i<group.length;i++) {
        for (let j=0;j<i;j++) {
          const a = group[j], b = group[i];
          if (!conflict(samples[a],samples[b])) continue;
          review([a,b],'同槽零件的照片色差明顯，請核對分槽與光影。');
          break pairs;
        }
      }
    }

    if (groups.size > 1 && symmetry) {
      const {links,warnings} = symmetry.suggest(recipe,root_transform,samples);
      for (const {id,source} of links)
        review([id,source],'鏡像貼合且對側與主要支撐同槽，請核對兩側用料。');
      if (warnings.length) complete = false;
    }
    if (issues.length) return report('review', '有 '+issues.length+' 項材質槽疑點待核對。');
    return complete && compared ? report('ok','同槽照片色樣未見明顯衝突，用料仍待確認。')
      : report('unknown','分槽比對證據不足。');
  }
  return {check};
});
