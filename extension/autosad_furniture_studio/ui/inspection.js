/* Local registration and material proposals. No calls to the native bridge. */
(function(root){
  'use strict';
  const $ = id => document.getElementById(id);
  const node = (tag,text) => { const n=document.createElement(tag); n.textContent=text; return n; };
  const pct = value => (value*100).toFixed(1)+'%';
  const viewOf = image => ({front:'front',back:'back',side:'side',right:'side',left:'side'})[image.view] || '';
  const editable = p => p.kind==='mesh' && !p.finish && !Object.keys(p.pbr_textures||{}).length;

  function init({canvas, images, load, locked, notice, changed}) {
    const current=()=>canvas.history.current;
    const comparison=$('comparison'), slots=$('slotDialog');
    let serial=0, entry, rows=[], samples=null, slotView, targets=new WeakMap();
    const valid=()=>entry===current() && !locked();
    const chooseAxis=()=>{
      const k=Number($('anchorAxis').value);
      $('anchorSize').value=Number(canvas.viewport.getDimensions()[k].toFixed(3));
    };
    function resetOverlay(){
      $('differenceLayer').width=1;
      $('compareScore').textContent='—';
      $('zoneScores').replaceChildren();
      samples=null;
    }
    async function render(){
      const token=++serial;
      resetOverlay();
      const photo=images()[$('compareImage').selectedIndex], view=$('compareView').value;
      const warning=$('compareWarning'), source=$('referenceLayer');
      source.width=1;
      warning.textContent='正在讀取參考圖…';
      try {
        const img=await load(photo);
        if(token!==serial || !comparison.open || !valid())return;
        const scale=Math.min(1,480/Math.max(img.naturalWidth,img.naturalHeight));
        const w=source.width=Math.max(1,Math.round(scale*img.naturalWidth));
        const h=source.height=Math.max(1,Math.round(scale*img.naturalHeight));
        const ctx=source.getContext('2d',{willReadFrequently:true});
        ctx.drawImage(img,0,0,w,h);
        if(!view){warning.textContent='請指定正、側或背面。斜視照片不適合量測輪廓。';return}
        warning.textContent='正在對齊模型…';
        await new Promise(resolve=>requestAnimationFrame(resolve));
        if(token!==serial || !comparison.open || !valid())return;
        const result=PhotoMatch.analyze(entry.recipe,ctx.getImageData(0,0,w,h),view,entry.root_transform,$('fitCamera').checked);
        const overlay=$('differenceLayer');
        overlay.width=w; overlay.height=h;
        overlay.getContext('2d').putImageData(new ImageData(result.overlay,w,h),0,0);
        $('compareScore').textContent=pct(result.iou);
        const zones=result.zones.filter(z=>z.area>0);
        for(const z of zones){
          const row=node('div',''), meter=node('meter','');
          meter.value=z.iou; meter.max=1;
          row.append(node('span',z.label),meter,node('code',pct(z.iou)));
          $('zoneScores').append(row);
        }
        const worst=zones.slice().sort((a,b)=>a.iou-b.iou)[0];
        warning.textContent=result.warning || (worst && worst.iou<0.98?'優先核對'+worst.label+'的橙色與藍色差異。':'輪廓接近，仍需確認內部細節。');
        warning.textContent=(result.tilt?'估計俯角 '+result.tilt+'° · ':'正交投影 · ')+warning.textContent;
        samples={entry,photo,role:photo.view,colors:result.partColors};
      } catch(error){ if(token===serial)warning.textContent=error.message; }
    }
    function chooseImage(){
      $('compareView').value=viewOf(images()[$('compareImage').selectedIndex]);
      render();
    }
    function compare(){
      if(!current() || locked())return;
      if(!images().length){notice('請先加入家具的正面、側面或背面照片。');return}
      entry=current();
      const picker=$('compareImage');
      picker.replaceChildren();
      images().forEach((photo,i)=>picker.add(new Option((i+1)+' · '+photo.name,String(i))));
      picker.selectedIndex=Math.max(0,images().findIndex(im=>viewOf(im)));
      $('compareTitle').textContent='V'+entry.seq+' · '+entry.recipe.name;
      const dims=canvas.viewport.getDimensions(), target=targets.get(entry);
      let text='寬 × 深 × 高　'+dims.map(n=>+n.toFixed(1)).join(' × ')+' mm';
      if(target){
        const deltas=['width','depth','height'].map((key,i)=>{
          if(!target[key])return null;
          const d=+(dims[i]-target[key]).toFixed(1);
          return ['寬','深','高'][i]+(d>0?'+':'')+d;
        }).filter(Boolean);
        if(deltas.length)text+='\n與已知尺寸差　'+deltas.join(' / ')+' mm';
      }
      $('fitDimensions').textContent=text;
      $('matchSlots').hidden=!entry.recipe.parts.some(editable);
      chooseAxis();
      comparison.showModal();
      chooseImage();
    }
    $('comparePhoto').onclick=compare;
    $('anchorAxis').onchange=chooseAxis;
    $('applyAnchor').onclick=()=>{
      if(!valid())return;
      try {
        const sizes=canvas.viewport.getDimensions(), axis=+$('anchorAxis').value;
        const value=$('anchorSize').valueAsNumber;
        if(!(value>=1 && value<=10000 && sizes[axis]>0))throw Error('請輸入 1 到 10,000 mm 的基準尺寸。');
        if(Math.abs(sizes[axis]-value)<0.00051)throw Error('基準尺寸與目前相同。');
        const ratio=value/sizes[axis];
        const dims=Object.fromEntries(['width','depth','height'].map((k,i)=>[k,i===axis?value:sizes[i]*ratio]));
        const resized=CanvasData.resize(entry.recipe,entry.root_transform,dims);
        const next=canvas.add({...resized,title:'等比定尺 · '+value+' mm'});
        if(targets.has(entry))targets.set(next,targets.get(entry));
        comparison.close(); changed(); notice('已依基準尺寸等比縮放，保留上一版。');
      } catch(error){$('compareWarning').textContent=error.message}
    };
    $('compareImage').onchange=chooseImage;
    $('compareView').onchange=render;
    $('fitCamera').onchange=render;
    $('opacityMix').oninput=()=>{$('differenceLayer').style.opacity=$('opacityMix').value/100};
    $('closeCompare').onclick=()=>comparison.close();
    comparison.onclose=()=>{if(!comparison.open)serial++};
    $('matchSlots').onclick=()=>{comparison.close(); propose()};
    $('suggestSlots').onclick=()=>propose();
    $('keepSeat').onchange=()=>propose(true);
    $('closeSlots').onclick=()=>slots.close();
    slots.onclose=()=>{if(!slots.open){slotView?.destroy();slotView=null;rows=[]}};
    function previewColors(){
      const colors=new Map();
      for(const row of rows){
        const rgb=row.color.value.slice(1).match(/../g).map(v=>parseInt(v,16));
        for(const input of row.inputs)if(input.checked)colors.set(input.value,rgb);
      }
      slotView.scene.parts.forEach((part,i)=>{
        const rgb=colors.get(part.id) || entry.recipe.parts[i].color;
        // Viewport faces share the descriptor's RGB array.
        part.color.splice(0,3,...rgb);
      });
      slotView.requestRender();
    }

    function propose(refresh=false){
      if(!current() || locked())return;
      entry=current();
      const colors=samples?.entry===entry && images().includes(samples.photo) &&
        samples.photo.view===samples.role ? samples.colors : {};
      try{
        if(!refresh)$('keepSeat').checked=false;
        const groups=MaterialMatch.suggest(entry.recipe,colors,$('keepSeat').checked,entry.root_transform);
        if(!groups.length)throw Error('沒有可換色的網格零件。');
        const n=Object.keys(colors).length;
        $('shapeChoice').hidden=!MaterialMatch.suggest(entry.recipe,{},true,entry.root_transform).some(g=>g.label.startsWith('座墊'));
        $('slotSource').textContent=n?'依 '+n+' 件取色與外形推測。同色不一定同材質，請核對後套用。':'依外形與位置推測，色票為示意色。可先用「原圖比對」取得照片取色。';
        $('slotSuggestions').replaceChildren();
        $('slotMessage').textContent='';
        rows=groups.map(group=>{
          const section=node('section',''), head=node('div',''), label=node('input',''), color=node('input','');
          head.className='row'; label.value=group.label; label.maxLength=64; label.setAttribute('aria-label','建議材質槽名稱');
          color.type='color'; color.value=group.color; color.setAttribute('aria-label','建議色');
          head.append(color,label,node('small',group.ids.length+' 件'));
          const choices=node('div',''); choices.className='slot-choices';
          const inputs=group.ids.map(id=>{
            const part=entry.recipe.parts.find(p=>p.id===id);
            const item=node('label',''), check=node('input','');
            check.type='checkbox';check.checked=true;check.value=id;
            item.append(check,document.createTextNode(part.name));choices.append(item);
            item.onmouseenter=()=>slotView.selectPart(id);
            item.onmouseleave=()=>slotView.selectPart(null);
            check.onchange=previewColors;
            return check;
          });
          section.append(head,node('small',group.reason),choices);
          $('slotSuggestions').append(section);
          color.oninput=previewColors;
          return {label,color,inputs};
        });
        if(refresh){previewColors();return}
        slots.showModal();
        slotView=new ModelViewport($('slotPreview'),{showDimensions:false,onSelectPart:id=>{
          const input=rows.flatMap(r=>r.inputs).find(c=>c.value===id);
          if(input){input.focus();input.scrollIntoView({block:'nearest'})}
        }});
        slotView.setRecipe(entry.recipe,entry.root_transform);
        slotView.resize();
        previewColors();
      }catch(error){notice(error.message,true)}
    }
    $('applySlots').onclick=()=>{
      if(!valid())return;
      try{
        let recipe=entry.recipe, count=0;
        for(const row of rows){
          const ids=row.inputs.filter(c=>c.checked).map(c=>c.value);
          if(!ids.length)continue;
          recipe=MaterialMatch.assign(recipe,ids,row.label.value,row.color.value);
          count+=ids.length;
        }
        if(!count)throw Error('請至少選取一件。');
        const next=canvas.add({recipe,root_transform:entry.root_transform,title:'材質分組 · '+count+' 件'});
        if(targets.has(entry))targets.set(next,targets.get(entry));
        slots.close(); changed(); canvas.tab('parts');
        notice('已更新 '+count+' 件，點選零件即可聯動換色。');
      }catch(error){$('slotMessage').textContent=error.message}
    };
    return {setTarget(version,dims){targets.set(version,dims)},target(version){return targets.get(version)},sync(){
      const active=current();
      $('comparePhoto').hidden=!active;
      $('comparePhoto').disabled=locked();
      $('suggestSlots').hidden=!active?.recipe.parts.some(editable);
      $('suggestSlots').disabled=locked();
      if(samples && (active!==samples.entry || !images().includes(samples.photo)))samples=null;
      if(entry!==active && (comparison.open||slots.open)){comparison.close();slots.close()}
    }};
  }
  root.Inspection={init};
})(globalThis);
