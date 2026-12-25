/* Controller for geometry and board interactions. The transport owns all native writes. */
(function(root){
'use strict';
const $=id=>document.getElementById(id);
const all=sel=>[...document.querySelectorAll(sel)];
const el=(tag,text)=>{const node=document.createElement(tag);node.textContent=text;return node};
const num=n=>Math.round(n*1000)/1000;
const dims=arr=>arr.map(n=>Math.round(n*10)/10).join(' × ')+' mm';
const fields=(id,labels,min)=>{
 const parent=$(id);parent.replaceChildren();
 return labels.map((label,i)=>{
  const row=el('label',label),input=document.createElement('input');
  input.type='number';input.step='any';input.required=id!=='dimensions';
  input.id=id+i;input.placeholder='—';
  if(min!==undefined)input.min=min;
  row.append(input);parent.append(row);return input;
 });
};
function init(opts){
 const history=new AutosadRevisions.Revisions(opts.validate);
 const board=new AutosadBoard.Board($('board'),()=>opts.dirty());
 const size=fields('partSize',['W','D','H'],.001),center=fields('partPosition',['X','Y','Z']);
 const inputs=fields('dimensions',['W','D','H'],1);
 const viewport=new ModelViewport($('modelCanvas'),{onSelectPart:id=>{if(id){if(expanded)$('expand').click();tab('parts')}select(id)},showDimensions:true});
 let timer;
 board.onScale=()=>{clearTimeout(timer);timer=setTimeout(()=>viewport.resize(),110)};
 const aside=document.querySelector('aside');
 let sel=null,geo=null,wire=false,measure=true,source='local',expanded=false;
 const checkedParts=new Set();
 const labels={local:'本機版本',example:'示範',host:'SketchUp 候選',accepted:'已接受',ai:'Codex 候選',cloud3d:'Tripo3D 雲端'};
 const duration=s=>s<60?s+' 秒':Math.floor(s/60)+' 分 '+s%60+' 秒';
 const parseHex=hex=>hex.slice(1).match(/../g).map(v=>parseInt(v,16));
 const normDeg=a=>{const n=((a+180)%360+360)%360-180;return Math.abs(n)<1e-9?0:n};
 function ensureMesh(piece){
  if(piece.kind==='mesh')return {...piece};
  const mesh=FurnitureGeometry.meshForPart(piece);
  const out={id:piece.id,name:piece.name,kind:'mesh',position:(piece.position||[0,0,0]).slice(),rotation:(piece.rotation||[0,0,0]).slice(),color:(piece.color||[190,156,112]).slice(),vertices:mesh.vertices,faces:mesh.faces};
  if(piece.opacity!==undefined)out.opacity=piece.opacity;
  return out;
 }
 function syncBatch(){
  if(geo){for(const id of [...checkedParts])if(!geo.parts.some(p=>p.id===id))checkedParts.delete(id)}
  else checkedParts.clear();
  const count=checkedParts.size;
  $('materialBatch').hidden=!geo||count<1;
  $('batchCount').textContent='已選 '+count+' 件';
  const disabled=opts.locked();
  for(const id of ['batchSlotName','batchSlotColor','batchApplySlot','batchClearSel'])$(id).disabled=disabled;
 }
 function tab(name){
  aside.hidden=false;
  all('[data-tab]').forEach(e=>e.classList.toggle('on',e.dataset.tab===name));
  all('[data-panel]').forEach(e=>e.hidden=e.dataset.panel!==name);
 }
 function select(id){
  const p=geo?.parts.find(piece=>piece.id===id);
  sel=p?.id??null;viewport.selectPart(sel);
  all('#parts button').forEach(b=>b.classList.toggle('on',b.dataset.id===sel));
  if(sel)requestAnimationFrame(()=>$('parts').querySelector('.on')?.scrollIntoView({block:'nearest'}));
  $('editor').hidden=!p;if(!p)return;
  $('partName').value=p.name;
  $('partMaterialGroup').value=p.material_group||'';
  const count=p.material_group?geo.parts.filter(piece=>piece.material_group===p.material_group).length:0;
  $('linkedSlot').hidden=count<2;
  $('linkedCount').textContent=count+' 件共用顏色與透明度';
  const hex=Array.isArray(p.color)?'#'+p.color.slice(0,3).map(n=>n.toString(16).padStart(2,'0')).join(''):p.color;
  $('partColor').value=hex;$('colorCode').textContent=hex;
  $('partOpacity').value=num((p.opacity??1)*100);
  [size,center].forEach((group,index)=>group.forEach((input,i)=>{
   const value=(index?p.bounds.center:p.bounds.size)[i];
   input.disabled=!index&&value===0;input.value=num(value);input.dataset.original=String(value);
  }));
 }
 function show(keep=null){
  const e=history.current;
  checkedParts.clear();
  $('renameVersion').disabled=!e||opts.locked();
  $('removeVersion').disabled=!e||opts.locked()||history.entries.length<2;
  $('rotate90').disabled=!e||opts.locked();
  $('parts').replaceChildren();$('versions').replaceChildren();
  $('revision').textContent=e?'V'+String(e.seq).padStart(2,'0'):'';
  $('origin').textContent=e?(e.accepted&&source==='local'?'本機版本 · 曾接受':labels[source]):'';
  $('modelEmpty').hidden=!!e;$('modelCanvas').hidden=!e;$('exportRecipe').disabled=!e;
  $('showParts').disabled=!e;
  if(e){
    geo=viewport.setRecipe(e.recipe,e.root_transform);viewport.resize();
    $('meshStats').textContent=geo.parts.length+' 件 · '+geo.triangles.length.toLocaleString('en-US')+' 個三角面';
    $('extent').textContent=dims(geo.dimensions);$('modelName').textContent=geo.name;
    for(const p of geo.parts){
      const wrap=el('div','');wrap.className='part-row';
      const check=document.createElement('input');
      check.type='checkbox';check.className='part-check';check.checked=checkedParts.has(p.id);
      check.disabled=opts.locked();check.setAttribute('aria-label','選取 '+p.name);
      check.onchange=()=>{if(check.checked)checkedParts.add(p.id);else checkedParts.delete(p.id);syncBatch()};
      const row=el('button',''),swatch=el('i','');
      row.dataset.id=p.id;swatch.style.backgroundColor=Array.isArray(p.color)?'rgb('+p.color.join(',')+')':p.color;
      if(p.opacity<1){
        row.title='不透明度 '+num(p.opacity*100)+'%';
        swatch.style.setProperty('--tint','rgba('+p.color.join(',')+','+p.opacity+')');
        swatch.className='translucent';
      }
      const info=el('span','');info.className='part-label';
      info.append(el('span',p.name));
      if(p.material_group){const slot=el('em',p.material_group);slot.className='slot-tag';info.append(slot)}
      const faces=el('small',p.triangleCount.toLocaleString('en-US')+' 面');faces.className='push';
      row.append(swatch,info,faces);row.onclick=()=>select(p.id);
      wrap.append(check,row);$('parts').append(wrap);
    }
    select(keep&&geo.parts.some(p=>p.id===keep)?keep:null);
  }else{
    geo=null;sel=null;$('editor').hidden=true;$('extent').textContent='—';$('meshStats').textContent='';
    $('modelName').textContent='尚無模型';$('parts').append(el('p','建立模型後，可調整各零件。'));
  }
  syncBatch();
  $('count').textContent=geo?.parts.length??0;
  for(const entry of history.list){
   const b=el('button',''),tag=el('span','V'+String(entry.seq).padStart(2,'0'));
   tag.className='badge';b.classList.toggle('on',entry===e);
   const name=el('span',entry.title);
   name.append(el('small',new Date(entry.createdAt).toLocaleString('zh-TW')+(entry.elapsed==null?'':' · 花費 '+duration(entry.elapsed))+(entry.accepted?' · 已接受':'')));
   b.append(tag,name);
   b.onclick=()=>{
    if(opts.locked()||e===entry)return;
    history.activate(history.entries.indexOf(entry));source='local';show();opts.changedModel();opts.dirty();
   };
   $('versions').append(b);
  }
  if(!history.entries.length)$('versions').append(el('p','尚無版本。'));
  opts.update(history.current,history.canAccept);
 }
 function add(data,type='local',part=null){
  const entry=history.add(data);source=type;
  if(type==='host'||type==='ai')history.link(entry,data.can_accept);
  show(part);opts.dirty();return entry;
 }
 $('editor').onsubmit=event=>{
  event.preventDefault();if(opts.locked()||!sel||!history.current)return;
  try{
    const read=group=>group.map(input=>num(+input.dataset.original)===input.valueAsNumber?+input.dataset.original:input.valueAsNumber);
    const old=history.current,p=geo.parts.find(piece=>piece.id===sel);
    const name=$('partName').value.trim(),color=$('partColor').value;
    if(!name)throw Error('請輸入零件名稱');
    const recipe={...old.recipe,parts:old.recipe.parts.slice()};
    const index=recipe.parts.findIndex(piece=>piece.id===sel);
    const oldPart=old.recipe.parts[index];
    let part=AutosadRevisions.editPart(FurnitureGeometry,oldPart,old.root_transform,p.bounds,read(size),read(center));
    if(oldPart.kind==='mesh'){
      if(oldPart.uvs&&!part.uvs&&part.vertices&&part.vertices.length===oldPart.uvs.length)part.uvs=oldPart.uvs;
      if(oldPart.pbr_textures&&!part.pbr_textures)part.pbr_textures=oldPart.pbr_textures;
      if(oldPart.finish)part.finish=oldPart.finish;
    }
    part.name=name;
    part.color=Array.isArray(part.color)?parseHex(color):color;
    const percent=$('partOpacity').valueAsNumber;
    if(percent!==num((p.opacity??1)*100))part.opacity=percent/100;
    const mg=$('partMaterialGroup').value.trim();
    if(mg){part=ensureMesh(part);part.material_group=mg}
    else delete part.material_group;
    if(JSON.stringify(part)===JSON.stringify(oldPart))throw Error('零件尚無變更');
    recipe.parts[index]=part;
    const repaint=JSON.stringify(part.color)!==JSON.stringify(oldPart.color) || percent!==num((p.opacity??1)*100);
    if(oldPart.finish&&(repaint||mg!==oldPart.material_group))throw Error('此件使用內建紋理，請到曲木工坊更換材料。');
    if(repaint && oldPart.pbr_textures && Object.keys(oldPart.pbr_textures).length)throw Error('此件已有貼圖，請在 SketchUp 編輯貼圖材質。');
    if(mg && (repaint || mg!==oldPart.material_group)){
      recipe.parts=MaterialMatch.paint(recipe,sel,part.color).parts.map(piece=>
        piece.material_group===mg ? {...piece,opacity:part.opacity??1} : piece);
    }
    add({recipe,root_transform:old.root_transform,title:'調整 '+name},'local',sel);
    opts.changedModel();opts.notice('已建立 V'+history.current.seq);
  }catch(error){opts.notice(error.message,true)}
 };
 $('detachSlot').onclick=()=>{
  if(opts.locked()||!history.current||!sel)return;
  try{
    const old=history.current, piece=old.recipe.parts.find(p=>p.id===sel);
    const recipe=MaterialMatch.assign(old.recipe,[sel],'獨立材質',piece.color);
    add({recipe,root_transform:old.root_transform,title:'解除聯動 · '+piece.name},'local',sel);
    opts.changedModel();opts.notice('已獨立此件材質，其他零件保持原色。');
  }catch(error){opts.notice(error.message,true)}
 };
 $('batchClearSel').onclick=()=>{
  checkedParts.clear();
  all('#parts .part-check').forEach(c=>{c.checked=false});
  syncBatch();
 };
 $('batchApplySlot').onclick=()=>{
  if(opts.locked()||!history.current||!checkedParts.size)return;
  try{
    const slotName=$('batchSlotName').value.trim();
    if(!slotName){opts.notice('請輸入材質槽名稱',true);$('batchSlotName').focus();return}
    const rgb=parseHex($('batchSlotColor').value);
    const old=history.current,selectedIds=new Set(checkedParts);
    const converted=old.recipe.parts.map(p=>selectedIds.has(p.id)?ensureMesh(p):p);
    const merged=MaterialMatch.assign({...old.recipe,parts:converted},[...selectedIds],slotName,rgb);
    const count=selectedIds.size;
    checkedParts.clear();
    add({recipe:merged,root_transform:old.root_transform,title:'合併材質槽 · '+slotName},'local',sel);
    opts.changedModel();opts.notice('已將 '+count+' 件合併至「'+slotName+'」');
  }catch(error){opts.notice(error.message,true)}
 };
 $('rotate90').onclick=()=>{
  if(opts.locked()||!history.current)return;
  try{
    const old=history.current;
    if(old.root_transform){
      const m=old.root_transform.slice();
      for(const col of [0,4,8,12]){const x=m[col],y=m[col+1];m[col]=y;m[col+1]=-x}
      add({recipe:old.recipe,root_transform:m,title:'旋轉 90°'},'local',sel);
    }else{
      const parts=old.recipe.parts.map(piece=>{
        const pos=piece.position||[0,0,0],rot=piece.rotation||[0,0,0];
        const nextPos=[pos[1],-pos[0],pos[2]];
        if(piece.kind==='mesh'&&rot.every(a=>Math.abs(a)<1e-9)){
          return {...piece,position:nextPos,rotation:[0,0,0],vertices:piece.vertices.map(v=>[v[1],-v[0],v[2]])};
        }
        return {...piece,position:nextPos,rotation:[rot[0],rot[1],normDeg(rot[2]-90)]};
      });
      add({recipe:{...old.recipe,parts},root_transform:null,title:'旋轉 90°'},'local',sel);
    }
    opts.changedModel();opts.notice('已順時針旋轉 90°（V'+history.current.seq+'）');
  }catch(error){opts.notice(error.message,true)}
 };
 $('partColor').oninput=e=>$('colorCode').textContent=e.target.value;
 all('[data-tab]').forEach(b=>b.onclick=()=>tab(b.dataset.tab));
 all('[data-collapse]').forEach(b=>b.onclick=()=>{aside.hidden=true});
 $('showParts').onclick=()=>{if(expanded)$('expand').click();tab('parts');select(sel??geo?.parts[0]?.id)};
 all('[data-view]').forEach(b=>b.onclick=()=>{
  viewport.setView(b.dataset.view);
  all('[data-view]').forEach(v=>v.classList.toggle('on',v===b));
 });
 $('wire').onclick=()=>{wire=!wire;viewport.setWireframe(wire);$('wire').classList.toggle('on',wire)};
 $('measure').classList.add('on');
 $('measure').onclick=()=>{measure=!measure;viewport.setDimensions(measure);$('measure').classList.toggle('on',measure)};
 const mode=m=>{
   board.tool(m);
   $('panTool').classList.toggle('on',m==='hand');$('selectTool').classList.toggle('on',m==='select');
 };
 $('selectTool').onclick=()=>mode('select');$('panTool').onclick=()=>mode('hand');
 $('fit').onclick=()=>board.fit();$('arrange').onclick=()=>board.reset();
 $('plus').onclick=()=>board.zoom(1.2);$('minus').onclick=()=>board.zoom(1/1.2);
 $('zoom100').onclick=()=>board.zoom(1/board.view.zoom);
 const model=board.items.model;
 $('expand').onclick=()=>{
  expanded=!expanded;model.classList.toggle('expanded',expanded);
  if(expanded)document.body.append(model);else board.world.append(model);
  $('expand').title=expanded?'返回畫布':'放大模型預覽';viewport.resize();
 };
 document.addEventListener('keydown',e=>{
  if(e.isComposing||e.altKey||e.metaKey||e.ctrlKey||e.target.closest('input,textarea,select,dialog,[contenteditable]'))return;
  if(e.key==='Escape'&&expanded){$('expand').click();return}
  const action={KeyV:'selectTool',KeyH:'panTool',KeyF:'fit'}[e.code];
  if(!expanded&&action)$(action).click();
 });
 if(window.innerWidth<=1000)aside.hidden=true;
 return {board,viewport,history,inputs,show,tab,add,select,
  bind(can=true){history.link(history.current,can);source='host';show(sel)},
  acknowledge(){history.confirm();source='accepted';show(sel);opts.dirty()},
  unlink(){history.detach();source='local';show(sel)},
  clear(){history.clear();source='local';board.clear();viewport.setView('isometric');show()},
  restore(data){const layout=AutosadBoard.readBoard(data.nodes,data.view);history.load(data.history,data);source='local';board.restore(layout);show()},
  snapshot(){
   return {...board.snapshot(),history:history.serialize(),activeSeq:history.current?.seq??null,recipe:history.current?.recipe??null,root_transform:history.current?.root_transform??null};
  }
 };
}
root.AutosadCanvas={init};
})(globalThis);
