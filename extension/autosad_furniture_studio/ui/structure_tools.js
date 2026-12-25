/* Transient world-space checks. Only Apply may append a local revision. */
(function(root){
  'use strict';
  const $=id=>document.getElementById(id);
  const keys=['width','depth','height'],labels=['寬','深','高'];
  const rounded=n=>Number(n.toFixed(3));
  const node=(tag,text='')=>{const el=document.createElement(tag);el.textContent=text;return el};
  const color=rgb=>'rgb('+rgb.join(',')+')';
  const sizeText=dims=>dims.map(rounded).join(' × ')+' mm';
  const palette=[[247,119,52],[55,160,219],[179,126,204],[97,195,148]];
  function toMesh(p){
    if(p.kind==='mesh')return p;
    const {id,name,position,rotation,color,opacity}=p;
    return {id,name,position,rotation,color,kind:'mesh',...FurnitureGeometry.meshForPart(p),
      ...(opacity===undefined?{}:{opacity})};
  }
  function init({canvas,locked,notice,known,dimensions,changed}){
    const dialog=$('structureDialog'), apply=$('structureApply'), preview=$('specPreview');
    const fields=Array.from($('specInputs').querySelectorAll('input'));
    const cameras=Array.from(dialog.querySelectorAll('[data-check-view]'));
    const active=()=>canvas.history.current;
    let base,original,view,proposed,links=[],checked=[],selection=[],sized=null;
    let tick=0,edited=false,notes=[],showAfter=false;
    const seat=SeatControls.init({invalidate,locate:highlight});
    const request=$('dimensionRequest'),run=$('runDimension'),table=$('measuredChanges');
    const help=$('textStatus').textContent;
    function textStatus(message=help,warn=false){
      $('textStatus').textContent=message;
      $('textStatus').classList.toggle('warn',warn);
      table.hidden=true;
    }
    function measured(rows){
      const body=table.tBodies[0];body.replaceChildren();
      for(const r of rows){
        const tr=node('tr');tr.classList.toggle('changed',r.changed);
        const d=rounded(r.after-r.before);
        for(const v of [r.label,rounded(r.before),rounded(r.after),d>0?'+'+d:d])tr.append(node('td',v));
        body.append(tr);
      }
      table.hidden=false;
    }
    const alert=$('seatAlert');
    alert.onclick=()=>$('structureNotice').scrollIntoView({block:'nearest'});
    const valid=()=>dialog.open && !locked() && active()===base;
    const report=(message,warn=false)=>{
      seat.report(sized);
      const warnings=sized?.warnings||[];
      alert.hidden=!seat.enabled()||!warnings.length;
      if(!alert.hidden){
        const count=sized.stretched;
        const kind=sized.joints?.warnings.length?sized.joints.warnings.length+' 對接合區可能偏移':
          count?count+' 件局部邊長變化超過 25%':'請檢查變形與接縫';
        alert.textContent=kind+'　查看詳情 ↓';
      }
      $('structureNotice').textContent=message;
      $('structureNotice').classList.toggle('warn',warn);
    };
    const refresh=()=>{
      const legend=$('structureLegend');
      legend.replaceChildren();legend.hidden=!selection.length;
      const scene=showAfter?proposed.scene:original;
      const recipe=showAfter?proposed.recipe:base.recipe;
      scene.parts.forEach((p,i)=>{
        const n=selection.indexOf(p.id);
        const rgb=n>=0 ? palette[n%palette.length] : selection.length?[174,179,184]:recipe.parts[i].color;
        p.color.splice(0,3,...rgb);
      });
      selection.forEach((id,i)=>{
        const dot=node('i');dot.style.backgroundColor=color(palette[i%palette.length]);
        legend.append(dot,document.createTextNode(id));
      });
      if(selection.length===1){
        const dims=s=>s.parts.find(p=>p.id===selection[0]).bounds.size.map(v=>+v.toFixed(1)).join(' × ');
        const text=sized && proposed ? dims(original)+' → '+dims(proposed.scene) : dims(scene);
        legend.append(node('span',text+' mm'));
      }
      if(selection.length)legend.append(document.createTextNode('  ✕'));
      view.scene=scene;
      view.selectPart(null);
      $('structureSize').textContent=sizeText(scene.dimensions);
      seat.readout(showAfter?sized?.values:null);
      $('structureBefore').classList.toggle('on',!showAfter);
      $('structureAfter').classList.toggle('on',showAfter);
      $('structureAfter').disabled=!proposed;
      apply.disabled=!showAfter || edited;
    };
    function display(after){
      showAfter=after && !!proposed;selection=[];refresh();
    }
    function highlight(ids){
      if(!valid())return;
      const clear=selection.join('|')===ids.join('|');
      selection=clear?[]:ids;
      if(!clear){
        const p=view.scene.parts.find(q=>q.id===ids[0]);
        const sign=p.bounds.center[0]<view.scene.bounds.center[0]?-1:1;
        view.setView('front');view.yaw=sign<0?-2.74:-.4;view.pitch=.11;
        cameras.forEach(b=>b.classList.remove('on'));
      }
      refresh();
    }
    function listSegments(recipe){
      const result=LegSegments.analyze(recipe,base.root_transform);
      const list=$('segmentList');list.replaceChildren();
      $('segmentCount').textContent=result.segments.length+' 組';
      for(const s of result.segments){
        const b=node('button',s.ids.join(' ＋ '));
        b.append(node('small',s.gap?'間隙 '+rounded(s.gap)+' mm':'接觸或相交'));
        b.title=s.reason;b.onclick=()=>highlight(s.ids);list.append(b);
      }
      if(!result.segments.length)list.append(node('small','未找到足夠證據判定分段。'));
      for(const message of result.warnings)list.append(node('small',message));
    }
    function listPairs(){
      const result=SymmetrySlots.suggest(base.recipe,base.root_transform);
      links=result.links;notes=result.warnings;
      const list=$('pairList');list.replaceChildren();
      $('pairCount').textContent=links.length+' 件';
      const part=id=>base.recipe.parts.find(p=>p.id===id);
      checked=links.map(l=>{
        const row=node('div');row.className='row';
        const use=node('input');use.type='checkbox';use.checked=true;
        use.setAttribute('aria-label','讓 '+l.id+' 沿用 '+l.source+' 的材質');
        const b=node('button',l.id+' ← '+l.source);
        b.title=part(l.id).name+' ← '+part(l.source).name+'。'+l.reason;
        b.onclick=()=>highlight([l.id,l.source]);
        for(const id of [l.id,l.source]){
          const chip=node('i');chip.style.backgroundColor=color(part(id).color);chip.title=part(id).material_group;
          b.append(chip);
        }
        use.onchange=()=>rebuild();
        row.append(use,b);list.append(row);return use;
      });
      list.append(node('small',links.length?'勾選左欄零件，沿用箭頭右方的材質槽。點編號查看位置。':'沒有足夠依據建議換槽。'));
    }
    function rebuild(){
      if(!valid())return;
      const use=links.filter((_,i)=>checked[i].checked);
      proposed=null;
      if(sized || use.length){
        const input=sized||base,recipe=SymmetrySlots.apply(input.recipe,use);
        const scene=FurnitureGeometry.buildRecipe(recipe,input.root_transform);
        if(scene.warnings.length || scene.triangles.length!==original.triangles.length){
          display(false);report('模型不完整或面數改變，保留原版。',true);return;
        }
        proposed={recipe,root_transform:input.root_transform,scene,count:use.length};
      }
      display(!!proposed);
      const messages=[...notes,...(sized?.warnings||[])];
      if(sized?.contacts)messages.push('已複查 '+sized.contacts+' 對原接觸件，間距皆在 1.2 mm 內。');
      if(sized)messages.push('點模型可查看個別零件的外框變化。');
      if(edited)messages.unshift('尺寸已修改，請先試算或清空。');
      report(messages.join('\n')||'定位色只用於檢視，不會寫入材質。',!!messages.length);
    }
    function read(){
      const targets={},delta=[];
      fields.forEach((el,i)=>{
        if(el.validity.badInput||!el.validity.valid)throw Error('請輸入 1 至 10,000 mm。');
        if(!el.value)return;
        const d=el.valueAsNumber-original.dimensions[i];
        if(Math.abs(d)<.0005)return;
        targets[keys[i]]=el.valueAsNumber;
        delta.push(labels[i]+(d>0?' +':' ')+rounded(d));
      });
      seat.read(targets,delta);
      $('specDelta').textContent=delta.length?delta.join('　')+' mm':
        seat.enabled()?'請輸入至少一項新尺寸。':'留白維持原尺寸，最多校正 ±20%。';
      return targets;
    }
    function invalidate(){
      tick++;
      textStatus();
      const wasSized=!!sized;sized=null;
      if(wasSized)listSegments(base.recipe);
      try{
        edited=Object.keys(read()).length>0;
        preview.disabled=!edited;
        if(edited){
          proposed=null;display(false);report('請按「試算保形定尺」預覽修改。');
        }else rebuild();
      }catch(error){
        edited=true;proposed=null;display(false);preview.disabled=true;
        $('specDelta').textContent=error.message;
        report(error.message,true);
      }
    }
    function pendingText(){
      tick++;edited=true;proposed=sized=null;
      display(false);preview.disabled=true;
      textStatus('按「試算」或 Enter 依原模型計算。');
    }
    request.oninput=()=>{if(request.value.trim())pendingText();else invalidate()};
    request.onkeydown=e=>{
      if(e.key==='Enter'&&!e.isComposing){e.preventDefault();run.click()}
    };
    run.onclick=async()=>{
      if(!valid())return;
      if(Array.from($('profileControls').querySelectorAll('input')).some(el=>el.value||!el.validity.valid)){
        pendingText();textStatus('請先套用或清空支架微調，再執行文字定尺。',true);return;
      }
      if(!$('useSeatSpec').checked)$('useSeatSpec').click();
      pendingText();
      const token=tick;
      textStatus('正在量測原模型與修改結果…');
      await new Promise(resolve=>setTimeout(resolve,0));
      if(token!==tick||!valid())return;
      try{
        const before=seat.measurements();
        const targets=DimensionText.parse(request.value,before);
        const mesh={...base.recipe,parts:base.recipe.parts.map(toMesh)};
        const result=seat.fit(mesh,base.root_transform,targets);
        const rows=DimensionText.compare(before,result.values,targets);
        if(result.integrated)for(const row of rows)row.label=row.label.replace('扶手高','側框頂');
        // Never let stale form values or default slot proposals ride along.
        fields.forEach(el=>el.value='');seat.clear();checked.forEach(el=>el.checked=false);
        $('specDelta').textContent='文字定尺以原模型為準。';
        listSegments(result.recipe);
        sized={...result,targets,command:request.value.trim()};
        edited=false;rebuild();
        if(!proposed)throw Error('預覽不完整，請檢查尺寸。');
        textStatus('已核對 '+rows.length+' 項讀值。未指定的尺寸均維持原值。');
        measured(rows);
      }catch(error){
        pendingText();textStatus(error.message,true);
      }
    };
    preview.onclick=async()=>{
      if(!valid())return;
      const token=++tick;
      preview.disabled=true;apply.disabled=true;
      report('正在核對尺寸與接縫…');
      // An occluded SketchUp HtmlDialog can suspend animation frames.
      // Yield to the event loop without requiring a painted frame to continue.
      await new Promise(resolve=>setTimeout(resolve,0));
      if(token!==tick||!valid())return;
      try{
        const targets=read();
        const mesh={...base.recipe,parts:base.recipe.parts.map(toMesh)};
        const result=seat.enabled()?seat.fit(mesh,base.root_transform,targets):SpecSize.apply(mesh,base.root_transform,targets);
        listSegments(result.recipe);
        sized={...result,targets};
        edited=false;rebuild();
      }catch(error){
        edited=true;sized=proposed=null;display(false);report(error.message,true);
        $('structureNotice').scrollIntoView({block:'nearest'});
      }finally{preview.disabled=false}
    };
    function close(){
      tick++;
      seat.reset(null);
      view?.destroy();view=base=original=proposed=sized=null;
      links=[];checked=[];selection=[];
      if(dialog.open)dialog.close();
    }
    function open(){
      if(!active()||locked()||dialog.open)return;
      base=active();edited=false;
      request.value='';
      seat.reset(base);
      original=FurnitureGeometry.buildRecipe(base.recipe,base.root_transform);
      if(!original.bounds||original.warnings.length){notice('請先確認模型完整。',true);close();return}
      $('structureTitle').textContent='V'+base.seq+' · '+base.recipe.name;
      const targets=known(base)||{};
      let inputs={};
      try{inputs=dimensions()}catch{ /* manual entry remains available */ }
      fields.forEach((el,i)=>{
        const k=keys[i], actual=rounded(original.dimensions[i]);
        el.placeholder=actual;
        const n=inputs[k]!==undefined && Math.abs(inputs[k]-actual)>.0005?inputs[k]:targets[k];
        el.value=n!=null && Math.abs(n-actual)>.0005?n:'';
      });
      dialog.showModal();
      dialog.querySelector('.structure-list').scrollTop=0;
      view=new ModelViewport($('structureCanvas'),{showDimensions:true,frameBounds:original.bounds,drawOverlay:seat.overlay,
        onSelectPart:id=>{selection=id?[id]:[];refresh()}});
      view.resize();cameras[0].click();
      $('inspectWire').classList.remove('on');
      display(false);
      try{listPairs();listSegments(base.recipe);invalidate()}
      catch(error){report(error.message,true);apply.disabled=true}
    }
    for(const field of fields)field.oninput=invalidate;
    for(const b of cameras)b.onclick=()=>{
      view.setView(b.dataset.checkView);
      cameras.forEach(el=>el.classList.toggle('on',el===b));
    };
    $('clearSpec').onclick=()=>{request.value='';fields.forEach(el=>el.value='');seat.clear();invalidate()};
    $('structureLegend').onclick=()=>{selection=[];refresh()};
    $('structureOpen').onclick=open;
    $('structureClose').onclick=close;
    $('structureBefore').onclick=()=>display(false);
    $('structureAfter').onclick=()=>display(true);
    $('inspectWire').onclick=()=>{view.setWireframe(!view.wireframe);$('inspectWire').classList.toggle('on',view.wireframe)};
    dialog.onclose=()=>{if(!dialog.open&&view)close()};
    apply.onclick=()=>{
      if(!valid()||edited||!proposed||!showAfter)return;
      const old=base,{recipe,root_transform,count}=proposed;
      const targets=Object.fromEntries(Object.entries(sized?.targets||{}).filter(([k])=>keys.includes(k)));
      const title=[sized?.command?'文字定尺 · '+sized.command.slice(0,60):sized?(sized.targets.profile?'支架微調 ':sized.values?'座面聯動定尺 ':'原廠定尺 ')+sizeText(sized.after):'',count?'材質聯動 '+count+' 件':''].filter(Boolean).join(' · ');
      try{
        const next=canvas.add({recipe,root_transform,title});
        changed(old,next,targets);notice('已建立 V'+next.seq+'，原模型已保留。');
      }catch(error){report(error.message,true)}
    };
    return {sync(){
      $('structureOpen').hidden=!active();
      $('structureOpen').disabled=locked();
      if(dialog.open&&!valid())close();
    }};
  }
  root.StructureTools={init};
})(globalThis);
