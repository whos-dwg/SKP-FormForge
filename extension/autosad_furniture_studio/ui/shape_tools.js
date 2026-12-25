/* All previews stay in this dialog. Only the explicit apply action creates a revision. */
(function(root){
  'use strict';
  const $=id=>document.getElementById(id);
  const list=selector=>Array.from(document.querySelectorAll(selector));
  const format=n=>n.toLocaleString('en-US');
  const dims=v=>v.map(x=>+x.toFixed(2)).join(' × ');
  const names={span:'保形跨距',local:'局部修形',reduce:'網格減面',fit:'依圖校正'};
  const roles={front:'正面',back:'背面',side:'側面',right:'側面'};
  function meshRecipe(recipe,only){
    const parts=recipe.parts.map(p=>{
      if(p.kind==='mesh' || (only && p.id!==only))return p;
      const {id,name,position,rotation,color,opacity}=p;
      return {id,name,position,rotation,color,kind:'mesh',...FurnitureGeometry.meshForPart(p),
        ...(opacity===undefined?{}:{opacity})};
    });
    return {...recipe,parts};
  }
  function init({canvas,locked,changed,notice,images,load,known}){
    const box=$('shapeDialog'), part=$('shapePart'), apply=$('shapeApply'), run=$('shapeRun');
    const current=()=>canvas.history.current;
    let entry, view, source, candidate, tool, generation=0;
    let heat=true, fitting=false;
    const references=()=>images().filter(p=>Object.hasOwn(roles,p.view));
    const rememberedLocks=new WeakMap();
    async function fit(token){
      const refs=references(), photos=[], fixed=[2];
      const stopped=()=>token!==generation||!box.open||entry!==current()||locked();
      if($('lockWidth').checked)fixed.push(0);
      if($('lockDepth').checked)fixed.push(1);
      if(fixed.length===3)throw Error('寬深已鎖定。只在尺寸未知時取消對應勾選。');
      if(!refs.some(p=>p.view==='side'||p.view==='right') || !refs.some(p=>p.view==='front'||p.view==='back'))
        throw Error('請在參考圖片標示正面或背面，再加一張側面。');
      for(const p of refs){
        const img=await load(p);
        if(stopped())return;
        const frame=document.createElement('canvas'), scale=Math.min(1,320/Math.max(img.naturalWidth,img.naturalHeight));
        frame.width=Math.max(1,Math.round(img.naturalWidth*scale));
        frame.height=Math.max(1,Math.round(img.naturalHeight*scale));
        const ctx=frame.getContext('2d');
        ctx.drawImage(img,0,0,frame.width,frame.height);
        photos.push({view:p.view,imageData:ctx.getImageData(0,0,frame.width,frame.height)});
      }
      const result=await ProportionFit.suggest(meshRecipe(entry.recipe),entry.root_transform,photos,{
        locked:fixed,cancelled:stopped,progress:f=>{if(!stopped())$('shapeNote').textContent='正在比對輪廓　'+Math.round(f*100)+'%'}
      });
      if(stopped())return;
      const pct=n=>(n*100).toFixed(1)+'%';
      result.before.forEach((v,i)=>{
        const row=document.createElement('div'), score=document.createElement('span');
        row.className='row';row.textContent=roles[refs[i].view];
        const next=result.after[i];
        score.textContent=pct(v)+(result.candidate?' → '+pct(next):'');
        score.className=next>v?'better':next<v?'lower':'';
        row.append(score);$('fitScores').append(row);
      });
      if(!result.candidate)throw Error([result.reason,...result.warnings].join(' '));
      return {...result.candidate,warnings:[result.reason,...result.warnings],
        caption:result.changes.map(c=>(c.axis?'深':'寬')+' '+c.from.toFixed(1)+' → '+c.to.toFixed(1)+' mm').join(' · ')};
    }
    function displacement(scene,axis){
      let max=0;
      const shifts=scene.vertices.map((p,i)=>{
        const value=Math.abs(p[axis]-source.vertices[i][axis]);
        max=Math.max(max,value);
        return value;
      });
      const stops=[[90,148,181],[244,220,135],[245,107,50]];
      const colors=scene.triangles.map(face=>{
        if(face.partId!==part.value)return [157,162,164];
        const [a,b,c]=face.indices;
        const t=2*(shifts[a]+shifts[b]+shifts[c])/(3*max||1);
        const k=t>1?1:0;
        return stops[k].map((v,i)=>Math.round(v+(t-k)*(stops[k+1][i]-v)));
      });
      return {max,colors,original:scene.triangles.map(f=>f.color)};
    }
    function select(id){
      if(!id || tool!=='local' || part.value===id){view.selectPart(tool==='local'&&!heat?part.value:null);return}
      part.value=id; invalidate();
    }
    function display(after){
      const scene=after?candidate.scene:source;
      const map=after && candidate.map;
      $('shapeHeat').hidden=!map;
      $('shapeHeat').classList.toggle('on',heat);
      $('shapeHeat').setAttribute('aria-pressed',String(heat));
      $('moveLegend').hidden=!(map && heat);
      if(map){
        $('moveMax').textContent=map.max.toFixed(2)+' mm';
        scene.triangles.forEach((face,i)=>{face.color=heat?map.colors[i]:map.original[i]});
      }
      // Cache both scenes; a switch retains camera, zoom and scale.
      view.scene=scene;
      view.selectPart(tool==='local'&&!(map&&heat)?part.value:null);
      apply.disabled=!after;
      $('shapeBefore').classList.toggle('on',!after);
      $('shapeAfter').classList.toggle('on',after);
      $('shapeBefore').setAttribute('aria-pressed',String(!after));
      $('shapeAfter').setAttribute('aria-pressed',String(after));
      $('shapeDimensions').textContent=dims(scene.dimensions);
      $('shapeStats').textContent=after?candidate.caption:format(scene.triangles.length)+' 個三角面 · '+scene.parts.length+' 件';
    }
    function invalidate(){
      generation++;
      fitting=false;
      run.textContent='計算預覽';
      $('fitScores').replaceChildren();
      candidate=null;
      run.disabled=false;
      apply.disabled=$('shapeAfter').disabled=true;
      $('shapeNote').textContent='';
      $('spanValue').textContent=$('spanProtect').value+'%';
      $('depthValue').textContent=$('shapeDepth').value+'%';
      $('ratioValue').textContent=$('shapeRatio').value+'%';
      $('faceTarget').textContent='目標約 '+format(Math.ceil(source.triangles.length*Number($('shapeRatio').value)/100))+' 面';
      box.style.setProperty('--protect',$('spanProtect').value+'%');
      display(false);
    }
    function resetTarget(){
      $('spanTarget').value=+source.dimensions[+$('spanAxis').value].toFixed(3);
    }
    function switchTool(next){
      tool=next;
      for(const button of list('[data-shape]')){
        button.classList.toggle('on',button.dataset.shape===tool);
        button.setAttribute('aria-pressed',String(button.dataset.shape===tool));
      }
      for(const panel of list('[data-tool]'))panel.hidden=panel.dataset.tool!==tool;
      invalidate();
    }
    function open(){
      if(locked()||!current()||box.open)return;
      entry=current();
      const constraints=rememberedLocks.get(entry)||known(entry);
      $('lockWidth').checked=!!constraints?.width;
      $('lockDepth').checked=!!constraints?.depth;
      $('fitSources').textContent='已標示 '+(references().map(p=>roles[p.view]).join('、')||'0 張')+' · 輪廓重合率只供比對';
      source=canvas.viewport.scene;
      if(!source.bounds || source.warnings.length){notice('請先檢查模型是否完整。',true);return}
      $('shapeTitle').textContent='V'+entry.seq+' · '+entry.recipe.name;
      part.replaceChildren();
      for(const p of source.parts)part.add(new Option(p.name+' · '+dims(p.bounds.size),p.id));
      const selected=canvas.viewport.selectedPart;
      if(selected)part.value=selected;
      else part.value=source.parts.reduce((a,b)=>a.bounds.size[0]*a.bounds.size[1]>b.bounds.size[0]*b.bounds.size[1]?a:b).id;
      box.showModal();
      view=new ModelViewport($('shapeCanvas'),{showDimensions:true,frameBounds:source.bounds,onSelectPart:select});
      $('shapeWire').setAttribute('aria-pressed','false');
      $('shapeWire').classList.remove('on');
      resetTarget();
      switchTool(selected?'local':'span');
      list('[data-camera]')[0].click();
      view.resize();
    }
    $('shapeOpen').onclick=open;
    $('shapeFromImage').onclick=()=>{$('comparison').close();open()};
    $('shapeClose').onclick=()=>box.close();
    box.onclose=()=>{
      if(box.open)return;
      generation++;
      view?.destroy();
      source=view=entry=candidate=null;
    };
    for(const b of list('[data-camera]'))b.onclick=()=>{
      view.setView(b.dataset.camera);
      for(const other of list('[data-camera]'))other.classList.toggle('on',other===b);
    };
    for(const b of list('[data-shape]'))b.onclick=()=>switchTool(b.dataset.shape);
    $('shapeWire').onclick=()=>{
      view.setWireframe(!view.wireframe);
      $('shapeWire').classList.toggle('on',view.wireframe);
      $('shapeWire').setAttribute('aria-pressed',String(view.wireframe));
    };
    $('shapeBefore').onclick=()=>display(false);
    $('shapeAfter').onclick=()=>{if(candidate)display(true)};
    $('shapeHeat').onclick=()=>{heat=!heat;display(true)};
    for(const field of list('#shapeDialog input,#shapeDialog select'))field.oninput=()=>{
      if(field.id==='spanAxis')resetTarget();
      invalidate();
    };
    function compute(){
      const {recipe,root_transform:m}=entry;
      if(tool==='span'){
        const axis=+$('spanAxis').value, target=$('spanTarget').valueAsNumber;
        if(Math.abs(target-source.dimensions[axis])<.00051)throw Error('請輸入與原尺寸不同的目標。');
        const result=SpanEdit.apply(meshRecipe(recipe),m,{axis,target,protect:+$('spanProtect').value/100});
        result.caption=(axis?'深':'寬')+' '+(+source.dimensions[axis].toFixed(2))+' → '+target+' mm · 保護 '+format(result.stats.protected)+' 點';
        return result;
      }
      if(tool==='local'){
        const id=part.value, end=+$('shapeEnd').value;
        const result=LocalShape.apply(meshRecipe(recipe,id),m,{id,axis:Math.abs(end)-1,side:Math.sign(end),
          delta:$('shapeDelta').valueAsNumber,depth:+$('shapeDepth').value/100});
        result.caption='移動 '+format(result.stats.moved)+' 點 · 鎖定 '+format(result.stats.locked)+' 點';
        return result;
      }
      const result=MeshReduce.apply(meshRecipe(recipe),m,{ratio:+$('shapeRatio').value/100});
      const {before,after}=result.stats;
      if(before===after)throw Error('目前沒有可安全刪減的三角面，原模型已保留。');
      result.caption=format(before)+' → '+format(after)+' 面 · −'+((1-after/before)*100).toFixed(1)+'%';
      return result;
    }
    run.onclick=async()=>{
      if(!box.open||locked()||entry!==current())return;
      if(fitting){invalidate();$('shapeNote').textContent='已停止分析，保留原模型。';return}
      invalidate();
      const token=generation;
      fitting=tool==='fit';
      if(fitting)run.textContent='停止分析';
      run.disabled=!fitting;
      $('shapeNote').textContent='正在本機計算，原版本保留中…';
      await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
      if(token!==generation||!box.open||entry!==current()||locked())return;
      try{
        const result=fitting?await fit(token):compute();
        if(!result||token!==generation||!box.open||entry!==current()||locked())return;
        const scene=FurnitureGeometry.buildRecipe(result.recipe,result.root_transform);
        if(scene.warnings.length || scene.parts.length!==source.parts.length)throw Error('預覽零件不完整，請減少調整量。');
        if(tool==='local'){
          const axis=Math.abs(+$('shapeEnd').value)-1;
          const size=s=>+s.parts.find(p=>p.id===part.value).bounds.size[axis].toFixed(2);
          result.map=displacement(scene,axis);
          result.caption+='\n零件 '+size(source)+' → '+size(scene)+' mm · 最大位移 '+result.map.max.toFixed(2)+' mm';
          if(result.map.max+.01<Math.abs($('shapeDelta').valueAsNumber))result.warnings.push('受接點或落地限制，局部位移未達輸入值。');
        }
        candidate={...result,scene};
        display(true);
        $('shapeNote').textContent=result.warnings.join(' ') || '可切換原模型檢查外形與接點。';
        apply.disabled=$('shapeAfter').disabled=false;
      }catch(error){if(token===generation)$('shapeNote').textContent=error.message}
      finally{if(token===generation){run.disabled=false;fitting=false;run.textContent='計算預覽'}}
    };
    apply.onclick=()=>{
      if(!candidate||entry!==current()||locked()||!box.open)return;
      try{
        const {recipe,root_transform,caption}=candidate;
        const next=canvas.add({recipe,root_transform,title:names[tool]+' · '+caption.replace('\n',' · ')},'local',tool==='local'?part.value:null);
        if(tool==='fit')rememberedLocks.set(next,{width:$('lockWidth').checked,depth:$('lockDepth').checked});
        box.close();changed();notice('已建立 V'+current().seq+'，可在版本紀錄切回原模型。');
      }catch(error){$('shapeNote').textContent=error.message}
    };
    return {sync(){
      $('shapeOpen').hidden=!current();
      $('shapeOpen').disabled=locked();
      if(box.open && (entry!==current()||locked()))box.close();
    }};
  }
  root.ShapeTools={init};
})(globalThis);
