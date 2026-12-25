/* Load after PhotoMatch, SpanEdit and FurnitureGeometry. */
(function(root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./photo_match.js'), require('./span_edit.js'), require('./model_viewport.js').geometry);
  } else root.ProportionFit = factory(root.PhotoMatch, root.SpanEdit, root.FurnitureGeometry);
})(typeof window === 'undefined' ? globalThis : window, function(Match, Span, G) {
  'use strict';
  const axisOf = view => view === 'front' || view === 'back' ? 0 : 1;
  const mean = values => values.reduce((a,b)=>a+b,0)/values.length;

  function estimate({registration,view},size) {
    const {photoWidth,photoHeight,photoArea,modelWidth,modelHeight,clipped}=registration;
    if(clipped || modelWidth<=0 || modelHeight<=0)return NaN;
    const aspect=photoWidth/photoHeight;
    // A solid rectangle has no internal features to constrain tilt. An
    // oblique fit can reverse the inferred correction even for a true box.
    if(photoArea >= .995*photoWidth*photoHeight)
      return aspect*size[2]/size[axisOf(view)]-1;
    return aspect*modelHeight/modelWidth-1;
  }

  async function suggest(recipe,root_transform,photos,options={}) {
    const {locked=[],progress=()=>{},cancelled=()=>false}=options;
    const warnings=new Set(), before=[];
    const stop = reason => ({candidate:null,before,after:before.slice(),warnings:[...warnings],reason,changes:[]});
    const cancel = () => stop('已取消比例分析。');
    const pause = async fraction => {
      progress(fraction);
      await new Promise(resolve=>setTimeout(resolve,0));
      return cancelled();
    };
    if(cancelled()) return cancel();
    const axes=[0,1].filter(axis=>!locked.includes(axis));
    if(!axes.length) return stop('寬與深均已鎖定，高度保持不變，沒有可調整的軸。');
    if(!Array.isArray(photos) || photos.some(p=>!['front','back','side','right'].includes(p?.view)) ||
        new Set(photos.map(p=>p.view==='side'?'right':p.view)).size<2)
      return stop('請提供至少兩個不同的有效視角。');
    if(!axes.some(axis=>photos.some(p=>axisOf(p.view)===axis)))
      return stop('照片對應的軸已鎖定，請補充未鎖定方向的照片。');
    if(!recipe?.parts?.length || recipe.parts.some(p=>p.kind!=='mesh'))
      return stop('請先把所有零件轉為網格。');

    const hints=[[],[]], count=photos.length;
    // Ambiguous side direction only affects colour sampling for symmetric views.
    function score(input,p) {
      const match=Match.analyze(input.recipe,p.imageData,p.view,input.root_transform,true);
      const warning=match.warning.replace('左右輪廓相近，請指定側面方向再取色。','').trim();
      if(warning || !(match.iou>=.6 && match.iou<=1))
        throw Error(warning || '照片與模型輪廓重合度不足。');
      return match;
    }
    try {
      const size=G.buildRecipe(recipe,root_transform).bounds.size;
      for(const p of photos) {
        if(await pause(.18*before.length/count)) return cancel();
        const match=score({recipe,root_transform},p);
        before.push(match.iou);
        hints[axisOf(p.view)].push(estimate(match,size));
      }
      const changes=[];
      let candidate={recipe,root_transform},after=before.slice();
      for(const [index,axis] of axes.entries()) {
        const values=hints[axis];
        if(!values.length) continue;
        const delta=mean(values);
        if(!Number.isFinite(delta) || Math.abs(delta)>.25 ||
           (Math.min(...values)<-.06 && Math.max(...values)>.06)) {
          warnings.add((axis?'深度':'寬度')+'的輪廓可能裁切、差距過大或視角間不一致，已略過。');
          continue;
        }
        // Perspective, cast shadows and occlusion make the silhouette box a
        // weak estimator. Rank actual bounded edits, checking all views.
        const main=[],rest=[];
        photos.forEach((p,i)=>(axisOf(p.view)===axis?main:rest).push(i));
        if(main.every(i=>after[i]>.99))continue;
        const offsets=[];
        for(const step of [delta,-.04,.04,-.09,.09]){
          const d=Math.max(-.1,Math.min(.1,step));
          if(Math.abs(d)>=.015 && offsets.every(x=>Math.abs(x-d)>.012))offsets.push(d);
        }
        const from=size[axis];
        let best=null;
        for(const [k,d] of offsets.entries()){
          const to=from*(1+d);
          const tick=j=>pause(.18+.81*(index+(k+j/(count+1))/offsets.length)/axes.length);
          if(await tick(0))return cancel();
          let edit;
          try{edit=Span.apply(candidate.recipe,candidate.root_transform,{axis,target:to})}
          catch{continue}
          const scores=after.slice();
          let valid=true, j=0;
          for(const i of [...main,...rest]){
            if(await tick(++j))return cancel();
            try{scores[i]=score(edit,photos[i]).iou}
            catch{valid=false;break}
            if(scores[i]<before[i]-.01 || (j===main.length &&
              mean(main.map(n=>scores[n]-after[n]))<.005)){valid=false;break}
          }
          if(!valid || mean(scores)-mean(after)<.005)continue;
          const rank=mean(scores)-.025*Math.abs(d);
          if(!best || rank>best.rank)best={rank,edit,to,scores};
        }
        if(!best)continue;
        candidate={recipe:best.edit.recipe,root_transform:best.edit.root_transform};
        best.edit.warnings.forEach(w=>warnings.add(w));
        changes.push({axis,from,to:best.to});
        after=best.scores;
      }
      if(!changes.length) return stop('未找到可靠且值得調整的比例差異。');
      if(await pause(1)) return cancel();
      const gains=after.map((s,i)=>s-before[i]);
      if(Math.min(...gains)<-.01 || mean(gains)<.005 ||
         changes.some(c=>mean(gains.filter((_,i)=>axisOf(photos[i].view)===c.axis))<.005))
        return stop('調整後改善不足或有視角退步，保留原模型。');
      return {candidate,before,after,warnings:[...warnings],changes,reason:'輪廓重合度提高，請預覽並確認尺寸與接點。'};
    } catch(error) {
      if(cancelled()) return cancel();
      if(/[一-鿿]/.test(error.message)) warnings.add(error.message);
      return stop('無法可靠比對，請檢查照片、網格與尺寸。');
    }
  }
  return {suggest};
});

