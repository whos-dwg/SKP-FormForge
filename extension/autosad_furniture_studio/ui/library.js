/* The library stores a single design at a time, independently of board history. */
(function(root){
  'use strict';
  const $=id=>document.getElementById(id);
  const node=(tag,text='')=>{const el=document.createElement(tag);el.textContent=text;return el};
  const builtin=item=>item.id.startsWith('builtin-');
  const hex=rgb=>'#'+rgb.map(n=>n.toString(16).padStart(2,'0')).join('');
  const sizeText=d=>d.map(n=>+n.toFixed(1)).join(' × ')+' mm';
  const kinds=['furniture','finish'];
  function makeThumbnail(scene){
    const element=node('canvas');
    element.style.width='324px';element.style.height='240px';
    element.style.position='fixed';element.style.left='-1000px';
    document.body.append(element);
    const view=new ModelViewport(element,{inspection:true,showDimensions:false});
    try{
      view.scene=scene;
      view.zoom=1.16;
      view.render();
      return element.toDataURL('image/jpeg',.82);
    }finally{view.destroy();element.remove()}
  }
  function fromVersion(entry,name,category,scene){
    return {kind:'furniture',name,category,thumbnail:makeThumbnail(scene),
      recipe:entry.recipe,root_transform:entry.root_transform??null,
      dimensions:scene.dimensions,partCount:entry.recipe.parts.length,
      ...(entry.parameters?{parameters:entry.parameters}:{})};
  }
  let examples;
  function starter(){
    if(!examples)examples=['chair','table','lamp'].map((family,i)=>{
      const parameters=AutosadParams.defaults(family), recipe=AutosadParams.generate(parameters);
      const scene=FurnitureGeometry.buildRecipe(recipe);
      return {id:'builtin-'+family,...fromVersion({recipe,parameters},
        ['曲木扶手椅','鋼桿圓几','褶罩檯燈'][i],['座椅','桌几','燈具'][i],scene)};
    });
    return examples;
  }
  function init({canvas,locked,request,notice,dialog,changed,download}){
    const db=LibraryData.create(request);
    const box=$('library'), form=$('libForm'), target=$('libTarget'), scope=$('libScope');
    const current=()=>canvas.history.current;
    let entry, kind, records=[], active=null, view, preview=null, ticket=0, session=0, saving=false, storageError='';
    function status(text='',error=false){
      $('libStatus').textContent=text;
      $('libStatus').classList.toggle('error',error);
    }
    function ready(){return box.open && !locked() && entry===current()}
    function isFinish(){return kind==='finish'}
    function close(){
      ticket++;session++;
      view?.destroy(); view=null;
      active=entry=preview=null;
      if(form.open)form.close();
      if(box.open)box.close();
    }
    function sync(){
      $('libraryOpen').disabled=locked();
      if(box.open && (locked()||entry!==current()))close();
    }
    function refreshPreview(){
      if(!active||!ready())return;
      const finish=isFinish(), combine=!finish && $('libAction').value!=='version';
      $('libDistance').hidden=!combine;
      $('libHint').textContent='';
      $('libCanvas').hidden=finish&&!entry;
      $('libChip').hidden=!$('libCanvas').hidden;
      $('libApply').disabled=true;
      preview=null;
      try{
        if(finish){
          const alpha=+(active.opacity*100).toFixed(2);
          $('libInfo').textContent=active.category+' · '+active.color.toUpperCase()+' · 不透明度 '+alpha+'%';
          if(!entry){
            $('libChip').style.background=active.color;
            $('libChip').style.opacity=active.opacity;
            status('請先載入一件家具，再選擇要換色的零件。');return;
          }
          const p=entry.recipe.parts.find(p=>p.id===target.value);
          const count=scope.value==='slot'&&p.material_group?
            entry.recipe.parts.filter(q=>q.material_group===p.material_group).length:1;
          $('libHint').textContent='點模型換選零件 · 將更新 '+count+' 件';
          preview={recipe:LibraryReuse.finish(entry.recipe,p.id,active,scope.value),root_transform:entry.root_transform};
        }else{
          const item=active;
          preview=combine ? LibraryReuse.place(entry,item,{side:$('libAction').value,gap:$('libGap').valueAsNumber}) :
            {recipe:item.recipe,root_transform:item.root_transform,...(item.parameters?{parameters:item.parameters}:{})};
          $('libHint').textContent=combine?'併放預覽 · 底部齊平':'拖曳旋轉 · 滾輪縮放';
        }
        const scene=view.setRecipe(preview.recipe,preview.root_transform);
        if(scene.warnings.length)throw Error('預覽未能完整顯示家具。');
        if(!finish)$('libInfo').textContent=sizeText(scene.dimensions)+' · '+scene.parts.length+' 件 · '+scene.triangles.length.toLocaleString('en-US')+' 面';
        view.resize();
        $('libApply').disabled=false;
        status(storageError || (finish?'預設套用代表色與不透明度，不包含貼圖。':'加入後會保留舊版本，畫布中的參考圖與文字不變。'),!!storageError);
      }catch(error){
        preview=null;
        view.setRecipe(finish?entry?.recipe:active.recipe,finish?entry?.root_transform:active.root_transform);
        $('libHint').textContent='未套用變更';
        if(!finish)$('libInfo').textContent=sizeText(active.dimensions);
        status(error.message,true);
      }
    }
    function empty(){
      ticket++;
      active=preview=null;
      $('libName').textContent='尚未選取';
      $('libInfo').textContent=$('libHint').textContent='';
      $('libApply').disabled=$('libExport').disabled=true;
      $('libRemove').hidden=$('libChip').hidden=$('libCanvas').hidden=true;
      view?.setRecipe(null);
    }
    async function select(item){
      if(!ready())return;
      empty();
      const key=ticket;
      for(const b of $('libItems').children){
        if(b.tagName!=='BUTTON')continue;
        b.classList.toggle('on',b.dataset.id===item.id);
        b.setAttribute('aria-pressed',String(b.dataset.id===item.id));
      }
      $('libName').textContent=item.name;
      $('libName').title=item.name;
      $('libRemove').hidden=builtin(item);
      status('正在讀取…');
      try{
        const record=builtin(item)?item:await db.get(item.id);
        if(key!==ticket||!ready())return;
        active=record;
        $('libExport').disabled=false;
        refreshPreview();
      }catch(error){if(key===ticket)status(error.message,true)}
    }
    function filter(preferred){
      const term=$('libSearch').value.trim().toLowerCase(), category=$('libCategory').value;
      const items=records.filter(it=>it.kind===kind && (!$('libMine').checked || !builtin(it))
        && (!category||category===it.category) && (it.name+' '+it.category).toLowerCase().includes(term));
      const grid=$('libItems');
      grid.replaceChildren();
      $('libCount').textContent=items.length+' 項 · '+items.filter(it=>!builtin(it)).length+' 項收藏';
      for(const item of items){
        const b=node('button'); b.dataset.id=item.id;b.title=item.name;
        if(item.kind==='furniture' && item.thumbnail){
          const img=node('img');img.alt='';img.loading='lazy';img.src=item.thumbnail;b.append(img);
        }else{
          const chip=node('span');chip.className='lib-swatch';
          chip.style.backgroundColor=item.color||'#545955';b.append(chip);
        }
        b.append(node('strong',item.name),node('small',item.category+' · '+(builtin(item)?'內建':'收藏')));
        b.onclick=()=>select(item);grid.append(b);
      }
      if(!items.length){
        empty();
        grid.append(node('p',term||category?'找不到符合的項目。':'還沒有收藏，按上方按鈕新增。'));
        status(storageError,!!storageError);return;
      }
      const match=items.find(it=>it.id===(preferred||active?.id))||items[0];
      if(active?.id===match.id){
        const button=Array.from(grid.children).find(b=>b.dataset.id===match.id);
        button.classList.add('on');button.setAttribute('aria-pressed','true');
      }else select(match);
    }
    function tab(next,preferred){
      kind=next;
      const finish=isFinish();
      $('libFinish').classList.toggle('on',finish);
      $('libFurniture').classList.toggle('on',!finish);
      $('libPlace').hidden=finish;
      $('libPaint').hidden=!finish||!entry;
      $('libSave').textContent=finish?'新增材質預設':'收藏目前家具';
      $('libSave').disabled=!!storageError||(!finish&&!entry);
      $('libApply').textContent=finish?'套用為新版本':'加入畫布';
      $('libAction').value='version';
      for(const opt of $('libAction').options)opt.disabled=!entry&&opt.value!=='version';
      $('libSearch').value='';
      $('libCategory').replaceChildren(new Option('全部分類',''));
      $('libTags').replaceChildren();
      for(const label of new Set(records.filter(it=>it.kind===kind).map(it=>it.category))){
        $('libCategory').add(new Option(label,label));
        $('libTags').append(new Option(label,label));
      }
      empty();filter(preferred);
    }
    async function open(initial){
      if(box.open||locked())return;
      const key=++session;
      entry=current();storageError='';
      $('libMine').checked=false;
      $('libGap').value='100';
      $('libStorage').textContent=request?'本機 · SketchUp':'本機 · 此瀏覽器';
      target.replaceChildren();
      for(const p of entry?.recipe.parts||[])target.add(new Option(p.name+(p.material_group?' · '+p.material_group:''),p.id));
      if(canvas.viewport.selectedPart)target.value=canvas.viewport.selectedPart;
      scope.value='slot';
      box.showModal();
      view=new ModelViewport($('libCanvas'),{showDimensions:false,onSelectPart:id=>{
        if(isFinish()&&id&&entry&&ready()){target.value=id;refreshPreview()}
      }});
      records=[];
      $('libItems').replaceChildren();
      empty();status('正在開啟本機收藏…');
      $('libSave').disabled=$('libImport').disabled=true;
      kind=initial;
      try{records=await db.list()}catch(error){storageError='本機收藏讀取失敗，暫時只顯示內建項目。'+error.message}
      if(!ready()||key!==session)return;
      records.push(...starter(),...LibraryReuse.presets);
      $('libImport').disabled=!!storageError;
      tab(kind);
    }
    function hint(message,error=false){
      $('libFormHint').textContent=message;$('libFormHint').classList.toggle('error',error);
    }
    function saveForm(){
      if(!ready()||saving||(!entry&&!isFinish()))return;
      const finish=isFinish(), p=entry?.recipe.parts.find(p=>p.id===target.value);
      $('libFormTitle').textContent=finish?'新增材質預設':'收藏目前家具';
      $('libSwatch').hidden=!finish;
      $('libLabel').value=(finish?(p?.material_group||''):(entry.recipe.name||'')).slice(0,80);
      $('libTag').value=finish?'自訂':'家具';
      $('libColor').value=p?hex(p.color):active?.color||'#ac8964';
      $('libAlpha').value=+((p?(p.opacity??1):(active?.opacity??1))*100).toFixed(3);
      hint(finish?'取用畫布目前零件的代表色與不透明度，可在此修改。':'只收藏目前版本的模型、材質槽、變換與可用參數。照片、對話及歷史不會加入。');
      form.showModal();$('libLabel').select();
    }
    async function store(item){
      const key=session;
      const meta=await db.add(item);
      if(!ready()||key!==session)return;
      records.unshift(meta);
      if(form.open)form.close();
      tab(meta.kind,meta.id);
    }
    $('libEntry').onsubmit=async event=>{
      event.preventDefault();
      if(!ready()||saving)return;
      saving=true;$('libConfirm').disabled=true;
      try{
        const name=$('libLabel').value.trim(), category=$('libTag').value.trim();
        const item=isFinish()?{kind,name,category,color:$('libColor').value,opacity:$('libAlpha').valueAsNumber/100}:
          fromVersion(entry,name,category,canvas.viewport.scene);
        await store(item);
      }catch(error){hint(error.message,true)}
      finally{saving=false;$('libConfirm').disabled=false}
    };
    $('libCancel').onclick=()=>form.close();
    $('libImport').onclick=()=>{$('libFile').value='';$('libFile').click()};
    $('libFile').onchange=async()=>{
      const file=$('libFile').files[0], key=session;
      if(!file||!ready()||saving)return;
      saving=true;$('libImport').disabled=true;
      try{
        if(file.size>24*1024*1024)throw Error('可攜檔超過 24 MiB。');
        const obj=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer()));
        if(!ready()||key!==session)return;
        const item=LibraryData.unpack(obj);
        // Generate the cover from actual geometry, not an imported image.
        if(item.kind==='furniture')item.thumbnail=makeThumbnail(FurnitureGeometry.buildRecipe(item.recipe,item.root_transform));
        await store(item);
      }catch(error){status(error instanceof SyntaxError?'無法讀取可攜 JSON。':error.message,true)}
      finally{saving=false;$('libImport').disabled=false}
    };
    $('libExport').onclick=async()=>{
      if(!active||!ready())return;
      try{
        const item=LibraryData.pack(active);
        if(request){
          const result=await request('library_export',{item});
          if(result.saved)status('已匯出 '+result.name);
        }else download(item.name+'.autosad-asset.json',item);
      }catch(error){status(error.message,true)}
    };
    $('libRemove').onclick=async()=>{
      const id=$('libItems').querySelector('button.on')?.dataset.id;
      const item=records.find(it=>it.id===id);
      if(!item||builtin(item)||!ready())return;
      if(!await dialog('移除收藏','將從本機資產庫移除「'+item.name+'」。已加入畫布的版本不受影響。',true)||!ready())return;
      try{
        await db.remove(id);
        records=records.filter(it=>it.id!==id);
        if(ready())tab(kind);
      }catch(error){status(error.message,true)}
    };
    $('libApply').onclick=()=>{
      if(!ready()||!active||!preview)return;
      try{
        const title=(isFinish()?'材質 · ':$('libAction').value==='version'?'收藏 · ':'併放 · ')+active.name;
        const version=canvas.add({...preview,title},'local',isFinish()?target.value:null);
        changed();notice('已建立 V'+version.seq+'，原版本保留。');
      }catch(error){status(error.message,true)}
    };
    $('libSave').onclick=saveForm;
    $('libFurniture').onclick=()=>tab(kinds[0]);
    $('libFinish').onclick=()=>tab(kinds[1]);
    $('libSearch').oninput=$('libCategory').onchange=$('libMine').onchange=()=>filter();
    $('libAction').onchange=target.onchange=scope.onchange=refreshPreview;
    $('libGap').oninput=refreshPreview;
    $('libClose').onclick=close;
    box.onclose=()=>{if(!box.open&&view)close()};
    $('libraryOpen').onclick=()=>open('furniture');
    $('finishOpen').onclick=()=>open('finish');
    return {sync};
  }
  root.AssetLibrary={init};
})(globalThis);
