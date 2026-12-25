/* Local furniture cleanup. Every proposal starts from the same immutable revision. */
(function(root){
  'use strict';
  const $=id=>document.getElementById(id);
  const fmt=n=>n.toLocaleString('en-US');
  const pct=n=>(100*n).toFixed(1)+'%';
  const views=new Set(['front','back','side','right','angle','reverse']);
  const slotCount=r=>new Set(r.parts.map(p=>p.material_group||p.id)).size;
  const mesh=p=>p.kind==='mesh';
  const textured=p=>!!p.finish||Object.keys(p.pbr_textures||{}).length>0;
  function init({canvas,images,load,uri,locked,notice,changed}){
    const box=$('cleanDialog'), apply=$('cleanApply');
    const controls=['cleanYaw','cleanJoin','cleanFeet','cleanSlots'].map($);
    const cameras=Array.from(box.querySelectorAll('[data-clean-camera]'));
    let view,entry,candidate,cache,photos=[],generation=0;
    let originalReport=null;
    const audit=QualityAudit.init(id=>view?.selectPart(id));
    const customColors=new Map();
    const valid=()=>box.open && !locked() && entry===canvas.history.current;
    function message(text,warn=false){
      $('cleanNotice').textContent=text;
      $('cleanNotice').classList.toggle('warn',warn);
    }
    function display(after){
      if(!valid() || (after&&!candidate))return;
      view.scene=after?candidate.scene:canvas.viewport.scene;
      view.selectPart(null);
      audit.show(after?candidate.report:originalReport);
      $('cleanBefore').classList.toggle('on',!after);
      $('cleanAfter').classList.toggle('on',after);
      $('cleanBefore').setAttribute('aria-pressed',String(!after));
      $('cleanAfter').setAttribute('aria-pressed',String(after));
      $('cleanCount').textContent=view.scene.parts.length+' 件 · '+fmt(view.scene.triangles.length)+' 面';
      apply.disabled=!after;
    }
    function cleanup(){
      generation++;
      view?.destroy();view=null;
      customColors.clear();
      entry=candidate=cache=null;photos=[];
      originalReport=null;audit.clear(true);
      $('cleanRef').removeAttribute('src');
      $('cleanSwatches').replaceChildren();
      if(box.open)box.close();
    }
    async function pixels(photo){
      const img=await load(photo);
      const c=document.createElement('canvas');
      const scale=Math.min(1,360/Math.max(img.naturalHeight,img.naturalWidth));
      c.width=Math.max(1,Math.round(img.naturalWidth*scale));
      c.height=Math.max(1,Math.round(img.naturalHeight*scale));
      const ctx=c.getContext('2d');
      ctx.drawImage(img,0,0,c.width,c.height);
      return {imageData:ctx.getImageData(0,0,c.width,c.height),view:photo.view};
    }
    function swatches(groups){
      for(const group of groups){
        const label=document.createElement('label'),field=document.createElement('input');
        field.type='color';field.value=group.color;
        field.setAttribute('aria-label',group.label+'色票');
        label.title=group.reason;
        label.append(field,document.createTextNode(group.label+' · '+group.ids.length));
        field.oninput=()=>{
          if(!candidate||!valid())return;
          customColors.set(group.ids.join('|'),field.value);
          candidate.recipe=MaterialMatch.paint(candidate.recipe,group.ids[0],field.value);
          const rgb=field.value.slice(1).match(/../g).map(v=>parseInt(v,16));
          const ids=new Set(group.ids);
          for(const part of candidate.scene.parts)if(ids.has(part.id))part.color.splice(0,3,...rgb);
          display(true);
        };
        $('cleanSwatches').append(label);
      }
    }
    async function analyze(){
      if(!valid())return;
      const token=++generation, cancelled=()=>token!==generation||!valid();
      const [orient,join,level,slots]=controls.map(el=>el.checked);
      const original=entry, warnings=[];
      candidate=null;
      audit.clear();
      $('cleanAfter').disabled=true;
      $('cleanSeatChoice').hidden=true;
      $('cleanPairChoice').hidden=true;
      $('cleanSwatches').replaceChildren();
      display(false);
      for(const [i,id] of ['yawInfo','joinInfo','feetInfo','slotsInfo'].entries()){
        $(id).textContent=controls[i].checked?'分析中…':'保留原狀';
      }
      if(!photos.length)$('yawInfo').textContent='請先標示正面、側面、背面或斜視照片。';
      if($('cleanFeet').disabled)$('feetInfo').textContent='此版本含非網格零件，未調整。';
      if($('cleanSlots').disabled)$('slotsInfo').textContent='保留貼圖或非網格材質。';
      message('正在整理本機模型…');
      try{
        // A covered SketchUp HtmlDialog can suspend animation frames.
        await new Promise(resolve=>setTimeout(resolve,0));
        if(cancelled())return;
        let recipe=original.recipe, matrix=original.root_transform, dirty=false, angle=0;
        if(photos.length && !cache){
          const inputs=await Promise.all(photos.map(pixels));
          if(cancelled())return;
          const result=await OrientModel.suggest(recipe,matrix,inputs,{cancelled,
            progress:f=>{if(!cancelled())message('比對照片方向與可見色　'+Math.round(100*f)+'%')}});
          if(cancelled())return;
          cache=result;
        }
        if(orient){
          ({recipe,root_transform:matrix,angle}=cache);
          dirty=!!angle;
          warnings.push(...cache.warnings);
          $('yawInfo').textContent=(angle?'順時針 '+angle+'°':'保留方向')+
            (cache.before==null?'':' · '+pct(cache.before)+' → '+pct(cache.after));
        }
        if(join){
          const result=JoinFragments.apply(recipe,matrix);
          recipe=result.recipe;
          dirty ||= result.merged.length>0;
          const el=$('joinInfo');
          el.textContent=result.merged.length?'併回 '+result.merged.length+' 件 · 沿用主體材質，保留所有面':'沒有適合併回的碎片';
          if(result.skipped.length)el.textContent+=' · 保留 '+result.skipped.length+' 件';
          el.title=result.merged.map(r=>r.id+' → '+r.into).concat(result.warnings).join('\n');
          if(result.warnings.length)warnings.push('部分碎片無法確認歸屬，已保留。');
        }
        if(level){
          let result=LevelFeet.apply(recipe,matrix);
          const runner=result.before.length?null:RunnerFeet.apply(recipe,matrix);
          if(runner?.changed)result=runner;
          const z=result.before;
          $('feetInfo').textContent=runner?.changed?'滑橇後端 '+z.slice(2).map(v=>v.toFixed(2)).join(' / ')+' → 0 / 0 mm，保留前墊':
            z.length?'最大離地偏差 '+Math.max(...z.map(Math.abs)).toFixed(3)+' → '+Math.max(...result.after.map(Math.abs)).toFixed(3)+' mm':'未確認可調整的四足或滑橇';
          $('feetInfo').title=z.map(v=>v.toFixed(3)).join(' / ')+' mm';
          warnings.push(...result.warnings);
          if(result.changed){
            recipe=CanvasData.validate(result.recipe,matrix).recipe;
            if(runner?.changed){
              const scene=FurnitureGeometry.buildRecipe(recipe,matrix);
              const [cx,cy]=scene.bounds.center,low=[Infinity,Infinity];
              for(const [x,y,z] of scene.vertices)if(y>=cy)low[+(x>=cx)]=Math.min(low[+(x>=cx)],z);
              if(low.some(v=>Math.abs(v)>1e-6))throw Error('讀回後的滑橇高度不符，請取消落地校正。');
            }else{
              const check=LevelFeet.apply(recipe,matrix);
              if(check.before.length!==4 || check.before.some(v=>Math.abs(v)>1e-6))throw Error('讀回後的腳端高度不符，請取消四腳落地。');
            }
            dirty=true;
          }
        }
        let groups=[];
        if(slots){
          const colors=cache?.partColors||{}, prev=slotCount(original.recipe);
          const separated=MaterialMatch.suggest(recipe,colors,true,matrix);
          $('cleanSeatChoice').hidden=!separated.some(g=>g.label.startsWith('座墊'));
          groups=$('cleanKeepSeat').checked?separated:MaterialMatch.suggest(recipe,colors,false,matrix);
          const count=Object.keys(colors).length;
          if(groups.length===1&&!count){
            groups=[];
            $('slotsInfo').textContent='缺少可用色樣與分組依據，保留原槽。';
          }else{
            for(const group of groups){
              group.color=customColors.get(group.ids.join('|'))||group.color;
              recipe=MaterialMatch.assign(recipe,group.ids,group.label,group.color);
            }
            const pairing=SymmetrySlots.suggest(recipe,matrix,colors);
            warnings.push(...pairing.warnings);
            if(pairing.links.length){
              $('cleanPairChoice').hidden=false;
              $('cleanPairText').textContent='連動對側框架材質 · '+pairing.links.length+' 件';
              $('cleanPairChoice').title=pairing.links.map(l=>l.id+' ← '+l.source).join('\n');
              if($('cleanPair').checked){
                recipe=SymmetrySlots.apply(recipe,pairing.links);
                for(const {id,source} of pairing.links){
                  const from=groups.find(g=>g.ids.includes(id)),to=groups.find(g=>g.ids.includes(source));
                  from.ids=from.ids.filter(k=>k!==id);
                  to.ids.push(id);
                }
                groups=groups.filter(g=>g.ids.length);
                for(const group of groups){
                  const saved=customColors.get(group.ids.join('|'));
                  if(saved){
                    recipe=MaterialMatch.paint(recipe,group.ids[0],saved);
                    group.color=saved;
                  }
                }
              }
            }
            dirty ||= groups.length>0;
            $('slotsInfo').textContent=prev+' → '+slotCount(recipe)+' 槽 · '+(count?'照片取色 '+count+' 件':'依外形推測，使用示意色');
            if(groups.length===1)warnings.push('同色不一定同料，請確認是否共用單一材質。');
          }
        }
        if(cancelled())return;
        originalReport ||= audit.analyze(original,canvas.viewport.scene.dimensions,cache,false,photos.length);
        if(!dirty){display(false);message([...warnings,'沒有可套用的變更。'].join('\n'),!!warnings.length);return}
        const clean=CanvasData.validate(recipe,matrix);
        const scene=FurnitureGeometry.buildRecipe(clean.recipe,clean.root_transform);
        if(scene.warnings.length || scene.triangles.length!==canvas.viewport.scene.triangles.length)
          throw Error('整理後面數或幾何不符，原版本已保留。');
        candidate={...clean,scene,angle,report:audit.analyze(clean,scene.dimensions,cache,orient,photos.length)};
        swatches(groups);
        $('cleanAfter').disabled=false;
        display(true);
        message(warnings.join('\n')||'可切換原模型比對。變更勾選項目會重新分析。',!!warnings.length);
      }catch(error){
        if(!cancelled()){
          candidate=null;apply.disabled=$('cleanAfter').disabled=true;
          message(error.message,true);
        }
      }
    }
    function open(){
      if(locked()||box.open||!canvas.history.current)return;
      entry=canvas.history.current;
      photos=images().filter(p=>views.has(p.view));
      const parts=entry.recipe.parts;
      $('cleanTitle').textContent='V'+entry.seq+' · '+entry.recipe.name;
      $('cleanYaw').disabled=!photos.length;
      $('cleanJoin').disabled=!parts.some(mesh);
      $('cleanFeet').disabled=!parts.every(mesh);
      $('cleanSlots').disabled=!parts.every(mesh)||parts.some(textured);
      $('cleanKeepSeat').checked=false;
      $('cleanPair').checked=true;
      for(const control of controls)control.checked=!control.disabled;
      if(parts.some(p=>p.material_group&&!/^材質\s*\d+$/.test(p.material_group)) ||
         !parts.some(p=>p.material_group))$('cleanSlots').checked=false;
      $('cleanRef').hidden=!photos.length;
      if(photos.length)$('cleanRef').src=uri(photos[0]);
      box.showModal();
      view=new ModelViewport($('cleanCanvas'),{showDimensions:false});
      view.resize();cameras[0].click();
      $('cleanWire').classList.remove('on');
      analyze();
    }
    for(const control of controls)control.onchange=analyze;
    $('cleanKeepSeat').onchange=analyze;
    $('cleanPair').onchange=analyze;
    for(const b of cameras)b.onclick=()=>{
      view.setView(b.dataset.cleanCamera);
      for(const el of cameras)el.classList.toggle('on',el===b);
    };
    $('cleanWire').onclick=()=>{view.setWireframe(!view.wireframe);$('cleanWire').classList.toggle('on',view.wireframe)};
    $('cleanBefore').onclick=()=>display(false);
    $('cleanAfter').onclick=()=>display(true);
    $('cleanOpen').onclick=open;
    $('cleanClose').onclick=cleanup;
    box.onclose=()=>{if(!box.open&&view)cleanup()};
    apply.onclick=()=>{
      if(!candidate||!valid()||apply.disabled)return;
      const old=entry,{recipe,root_transform,angle}=candidate;
      try{
        const next=canvas.add({recipe,root_transform,title:'自動整理 · '+recipe.parts.length+' 件 · '+slotCount(recipe)+' 槽'});
        changed(old,next,angle);
        notice('已建立 V'+next.seq+'，原模型已保留。');
      }catch(error){message(error.message,true)}
    };
    return {sync(){
      $('cleanOpen').hidden=!canvas.history.current;
      $('cleanOpen').disabled=locked();
      if(box.open && (!valid()||photos.some(p=>!images().includes(p))))cleanup();
    }};
  }
  root.ModelCleanup={init};
})(globalThis);
