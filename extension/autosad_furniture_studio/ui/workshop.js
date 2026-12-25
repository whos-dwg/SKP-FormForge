(function(root){
 'use strict';
 const $=id=>document.getElementById(id),Ops=WorkshopOps;
 const paths={birch:'finishes/birch.png',walnut:'finishes/walnut.png',blackash:'finishes/blackash.png',charcoal:'finishes/charcoal.png',darkgrey:'finishes/darkgrey.png',linen:'finishes/linen.png',cord_charcoal:'finishes/cord_charcoal.png',cord_natural:'finishes/cord_natural.png'};
 const tiles=new Map();
 function tile(kind){
   if(!tiles.has(kind))tiles.set(kind,(async()=>{
     const img=new Image();img.src=paths[kind];await img.decode();
     // The canvas samples without mip levels, so the fine braid is averaged down first.
     const size=/^cord_/.test(kind)?[64,64]:[img.width,img.height];
     const canvas=document.createElement('canvas');[canvas.width,canvas.height]=size;
     const context=canvas.getContext('2d');context.imageSmoothingQuality='high';context.drawImage(img,0,0,...size);
     return {w:size[0],h:size[1],data:context.getImageData(0,0,...size).data};
   })());
   return tiles.get(kind);
 }
 async function decorate(view,recipe){
   const scene=view.scene;
   try{
     let start=0;
     for(const part of recipe.parts){
       const mesh=scene.parts.find(p=>p.id===part.id);
       if(!mesh)return;
       if(part.finish){
         const map=await tile(Ops.tileName(part.finish));
         if(view.destroyed||scene!==view.scene)return;
         const uv=Ops.chart(part);
         if(mesh.triangleCount!==uv.length)throw Error('無法匹配材質三角面');
         uv.forEach((v,j)=>{scene.triangles[start+j].finishMap={...map,uv:v}});
       }
       start+=mesh.triangleCount;
     }
     view.requestRender();
   }catch(e){
     if(!view.destroyed&&scene===view.scene&&view.canvas.id==='shopCanvas'){
       $('shopStatus').textContent='貼圖預覽不可用，目前顯示色票。'+e.message;
       $('shopStatus').classList.add('warn');
     }
   }
 }
 function init({canvas,locked,changed,images=()=>[],load,dimensions=()=>({})}){
   const dialog=$('workshop'),open=$('workshopOpen'),apply=$('shopApply');
   const tabs=[...dialog.querySelectorAll('[data-shop]')],views=[...dialog.querySelectorAll('[data-shop-view]')];
   const current=()=>canvas.history.current;
   let base,view,steps=[],mode='rails',side=0,kind='birch',direction='straight',before=false,heads=[];
   const pick=[new Set(),new Set()];
   const autoLabels={rails:'自動選左右背框',metal:'自動選五金框件',finish:'加選同材質與對稱件'};
   let shown,shownKey='',timer=0,plan=null,auto={},job=0;
   const WEAVE=[['count','編繩股數',49],['strand','股徑',7],['cord','纏繩厚',4.5],['pitch','纏繩間距',5.5],['sleeve','扶手纏繩半長',780],['upper','上端半長',760],['lower','下端半長',740],['straps','座底織帶數',0],['strapWidth','織帶寬',45],['glide','腳塞高',8]];
   const top=()=>steps[steps.length-1]||base;
   const valid=()=>dialog.open&&current()===base&&!locked();
   const pressed=(el,yes)=>el.setAttribute('aria-pressed',String(yes));
   const fmt=x=>String(+x.toFixed(2));
   const node=(name,text)=>{const e=document.createElement(name);e.textContent=text;return e};
   const status=(s,warn=false)=>{$('shopStatus').textContent=s;$('shopStatus').classList.toggle('warn',warn)};
   function number(id){
     const e=$(id);
     if(!e.value||!e.validity.valid)throw Error('請檢查數字範圍與單位。');
     return e.valueAsNumber;
   }
   const levels=()=>{
     const raw=$('shopLevels').value.normalize('NFKC').trim();
     const values=raw?raw.split(/[,、;\s]+/).map(Number):[];
     if(!$('shopN').value&&$('shopN').validity.valid)return values;
     const n=number('shopN');
     if(values.length===n)return values;
     if(values.length!==2||n<3)throw Error('請逐道輸入高度，或指定三道以上及首末兩個高度。');
     return Array.from({length:n},(_,i)=>values[0]+(values[1]-values[0])*i/(n-1));
   };
   const resetHeads=()=>{if(view)view.options.head=null;heads=[];$('shopHeads').replaceChildren()};
   function resetPick(){pick.forEach(p=>p.clear());resetHeads()}
   function refresh(){
     const state=before?base:top();
     view.options.head=null;
     view.setRecipe(state.recipe,state.root_transform);
     const dims=view.scene.dimensions;
     $('shopSize').textContent=dims.map(fmt).join(' × ')+' mm';
     $('shopTip').textContent=(before?'原模型':steps.length?'草稿':'起點')+' · '+state.recipe.parts.length+' 件';
     $('shopUndo').disabled=!steps.length;
     $('shopAfter').disabled=!steps.length;
     apply.disabled=before||!steps.length;
     pressed($('shopBefore'),before||!steps.length);pressed($('shopAfter'),!before&&steps.length>0);
     $('shopSteps').textContent=steps.length?steps.length+' 步 · '+top().title:'預覽期間不改動原模型';
     for(const el of dialog.querySelectorAll('.shopTools button:not(#shopApply),.shopTools input'))el.disabled=before;
     if(mode==='weave')tubes();
     if(job)lock();
     if(mode==='bend'){
       const roles=SeatAnchors.detect(state.recipe,state.root_transform);
       $('shopArms').textContent=roles.integrated?'已辨識 '+roles.armIds.join('、'):'無法確認成對的連續曲木支架';
     }
     mark();
   }
   function chip(p){
     const b=node('button',p.label);
     b.title=p.note;b.dataset.preset=p.id;
     b.setAttribute('aria-disabled',String(!p.ok));pressed(b,false);
     b.onclick=()=>{
       if(!valid()||before)return;
       if(!p.ok){status(p.note,true);return}
       for(const [id,value] of Object.entries(p.values))$(id).value=value;
       if(mode==='rails')$('shopN').dispatchEvent(new Event('input'));
       if(mode==='metal')resetHeads();
       for(const other of $('shopPresets').children)pressed(other,other===b);
       status(p.label+'：'+p.note);
     };
     return b;
   }
   // Deferred: a rail preview builds real geometry, so the view paints first.
   function presets(){
     clearTimeout(timer);
     const box=$('shopPresets');
     box.hidden=mode==='finish'||mode==='weave';
     if(box.hidden||before||!view)return;
     const state=top(),asked=mode,ids={leftIds:[...pick[0]],rightIds:[...pick[1]]};
     const key=asked==='rails'?asked+JSON.stringify(ids):asked;
     if(state===shown&&key===shownKey)return;
     shown=null;box.replaceChildren(node('small','正在推算常用參數…'));
     timer=setTimeout(()=>{
       if(!view||before||asked!==mode||state!==top())return;
       box.replaceChildren(...WorkshopPresets.list(state.recipe,state.root_transform,asked,ids).map(chip));
       shown=state;shownKey=key;
     },30);
   }
   function mark(){
     view.options.marked=before?null:new Set([...pick[0],...pick[1]]);
     const selected=pick[0].size+pick[1].size;
     $('shopLeft').textContent='左框 · '+pick[0].size;
     $('shopRight').textContent='右框 · '+pick[1].size;
     pressed($('shopLeft'),side===0);pressed($('shopRight'),side===1);
     $('shopPicked').textContent='已選 '+selected+' 件';
     for(const btn of $('shopList').children)pressed(btn,pick.some(s=>s.has(btn.dataset.id)));
     const r=top().recipe;
     if(!before)view.scene.parts.forEach((p,i)=>{
       const color=pick[0].has(p.id)?[245,153,64]:pick[1].has(p.id)?[66,162,224]:r.parts[i].color;
       p.color.splice(0,3,...color);
     });
     view.requestRender();
     presets();
   }
   function select(id){
     if(!valid()||before||!id||mode==='bend'||job)return;
     const which=mode==='rails'?side:0;
     pick[1-which].delete(id);
     if(pick[which].has(id))pick[which].delete(id);else pick[which].add(id);
     resetHeads();mark();
     view.selectPart(null);
     $('shopTip').textContent=id+' · '+top().recipe.parts.find(p=>p.id===id).name;
   }
   function list(){
     const box=$('shopList');box.replaceChildren();
     for(const p of top().recipe.parts){
       const b=node('button',''),dot=node('i','');b.dataset.id=p.id;
       dot.style.backgroundColor='rgb('+p.color.join(',')+')';
       b.title=p.id+' · '+p.name+' · '+(p.material_group||'未分槽');
       b.append(dot,node('span',p.id+' · '+p.name));b.onclick=()=>select(p.id);box.append(b);
     }
   }
   function camera(b){
     view.setView(b.dataset.shopView);
     views.forEach(item=>item.classList.toggle('on',item===b));
   }
   function tab(b){
     mode=b.dataset.shop;side=0;resetPick();
     tabs.forEach(btn=>pressed(btn,btn===b));
     dialog.querySelectorAll('[data-shop-panel]').forEach(el=>el.hidden=el.dataset.shopPanel!==mode);
     $('shopPicker').hidden=mode==='bend';
     $('shopAuto').hidden=mode==='bend'||mode==='weave';$('shopAuto').textContent=autoLabels[mode]||'';
     dialog.querySelector('.shopScroll').scrollTop=0;
     if(mode==='weave')pickRest();
     list();refresh();
     camera(views[mode==='rails'?1:mode==='bend'?4:0]);
     status('試算會加入草稿，可復原。關閉視窗即放棄本次草稿。');
   }
   function pickRest(){for(const p of top().recipe.parts)if(p.id==='frame_rest')pick[0].add(p.id)}
   // The text box always shows the chosen tube; edits are read back before switching or building.
   function tubes(){
     const box=$('shopTube'),on=!!plan;
     if(box.children.length!==(plan?.paths.length||0))
       box.replaceChildren(...(plan?.paths||[]).map((p,i)=>{const o=node('option',p.name);o.value=i;return o}));
     for(const id of ['shopTube','shopNodes','shopRadius'])$(id).disabled=before||!on;
     cushionForms();
   }
   // One row per upholstered part. Typed values stay until the draft under them changes.
   const SHAPE_FIELDS={box:{radius:'圓角半徑 mm',depth:'側帶高度 mm',bulge:'中央鼓起 mm',piping:'滾邊直徑 mm，0 為無'},
     pillow:{radius:'轉角半徑 mm',depth:'鼓起厚度 mm',piping:'接縫滾邊 mm，0 為無'}};
   let formsFor=null;
   function cushionForms(){
     const box=$('shopCushions'),state=top();
     if(formsFor!==state){
       formsFor=state;
       const parts=CushionShape.candidates(state.recipe);
       box.replaceChildren(...parts.map(p=>cushionRow(p)));
       if(!parts.length)box.replaceChildren(node('small','沒有軟墊零件。請先拆出軟墊，或先在材質分頁指定布料。'));
       $('shopShape').hidden=!parts.length;
     }
     for(const el of box.querySelectorAll('select,input'))el.disabled=before;
   }
   function cushionRow(p){
     const row=node('div',''),label=node('label',p.id+' · '+p.name),select=node('select',''),fields=node('div','');
     row.className='shopCushion';row.dataset.cushion=p.id;fields.className='spec-grid';
     for(const [value,text] of [['keep','保留原形'],...Object.entries(CushionShape.TYPES)]){const o=node('option',text);o.value=value;select.append(o)}
     select.onchange=()=>{
       fields.replaceChildren();
       if(select.value==='keep')return;
       try{
         const values=CushionShape.defaults(p,select.value);
         const inputs={};
         for(const [key,text] of Object.entries(SHAPE_FIELDS[select.value])){
           const l=node('label',text),input=inputs[key]=node('input','');
           input.type='number';input.step='any';input.min=0;input.value=values[key];input.dataset.key=key;l.append(input);fields.append(l);
         }
         // The bulge follows the side band until it is typed by hand.
         if(inputs.bulge){
           let own=false;
           inputs.bulge.oninput=()=>{own=true};
           inputs.depth.oninput=()=>{if(!own&&Number.isFinite(inputs.depth.valueAsNumber))inputs.bulge.value=CushionShape.linked(values,inputs.depth.valueAsNumber)};
         }
       }catch(e){select.value='keep';status(p.name+'：'+e.message,true)}
     };
     label.append(select);row.append(label,fields);return row;
   }
   function shapeCushions(state){
     if(steps.length>=12)throw Error('請先套用目前的 12 步草稿。');
     const choices={},chosen=[];
     for(const row of $('shopCushions').querySelectorAll('[data-cushion]')){
       const type=row.querySelector('select').value;if(type==='keep')continue;
       const c={type};
       for(const input of row.querySelectorAll('input')){
         if(!input.value||!input.validity.valid)throw Error('請檢查軟墊整形的數字。');
         c[input.dataset.key]=input.valueAsNumber;
       }
       choices[row.dataset.cushion]=c;
     }
     const r=CushionShape.apply(state.recipe,state.root_transform,choices);
     if(FurnitureGeometry.buildRecipe(r.recipe,r.root_transform).warnings.length)throw Error('網格不完整，保留原草稿。');
     for(const id of r.ids)chosen.push(r.recipe.parts.find(p=>p.id===id).name+' '+CushionShape.TYPES[choices[id].type]);
     steps.push({recipe:r.recipe,root_transform:r.root_transform,title:'軟墊整形 · '+chosen.join('、')});
     plan=null;resetPick();list();refresh();showTube();status(top().title+'。'+r.warnings.join(' '),!!r.warnings.length);
   }
   function showTube(){
     const p=plan?.paths[+$('shopTube').value||0];
     $('shopRadius').value=p?p.radius:'';$('shopNodes').value=p?p.nodes.map(n=>n.join(', ')).join('\n'):'';
     view?.requestRender();
   }
   function readTube(){
     const p=plan?.paths[+$('shopTube').value||0];if(!p)return;
     p.radius=number('shopRadius');
     p.nodes=$('shopNodes').value.normalize('NFKC').trim().split(/\n+/).map(line=>{
       const n=line.trim().split(/[,\s]+/).map(Number);
       if(n.length<3||n.length>4||n.some(v=>!Number.isFinite(v)))throw Error('控制點格式不正確：「'+line.trim().slice(0,40)+'」');
       return n;
     });
   }
   function busy(button,text,work){
     if(!valid()||before)return;
     const state=top();status(text);button.disabled=true;
     setTimeout(()=>{
       button.disabled=before;
       if(!valid()||before||mode!=='weave'||state!==top())return;
       try{work(state)}catch(e){status(e.message,true)}
     },40);
   }
   $('shopWeave').replaceChildren(...WEAVE.map(([key,label,value])=>{
     const l=node('label',label),i=node('input','');
     i.type='number';i.step='any';i.min=0;i.defaultValue=value;i.id='weave_'+key;l.append(i);return l;
   }));
   function split(state){
     if(steps.length>=12)throw Error('請先套用目前的 12 步草稿。');
     const r=TubeWeave.split(state.recipe,state.root_transform,{minThickness:number('shopThick')});
     steps.push({recipe:r.recipe,root_transform:r.root_transform,title:'拆出 '+r.ids.filter(id=>id.startsWith('soft_')).length+' 件軟墊'});
     resetPick();pickRest();list();refresh();status(top().title+'。'+r.warnings.join(' '));
   }
   function trace(state){
     const parts=pick[0].size?state.recipe.parts.filter(p=>pick[0].has(p.id)):state.recipe.parts;
     const found=TubeWeave.detect({...state.recipe,parts},state.root_transform);
     if(!found.paths.length)throw Error(found.notes.join(' ')||'沒有描出管子。');
     plan=found;$('shopTube').replaceChildren();tubes();showTube();
     auto={};suggest(true);
     status('描出 '+found.paths.map(p=>p.name+' Ø '+fmt(2*p.radius)).join('、')+' mm。'+found.notes.join(' '),!!found.notes.length);
   }
   $('shopSplit').onclick=e=>busy(e.currentTarget,'正在分離軟墊並補面，約需數秒…',split);
   $('shopTrace').onclick=e=>busy(e.currentTarget,'正在追蹤管子中心線…',trace);
   $('shopShape').onclick=e=>busy(e.currentTarget,'正在整形軟墊…',shapeCushions);
   // Cord counts and lengths follow the centre lines until the user types their own.
   function suggest(first){
     const d=TubeWeave.defaults(plan.paths);
     if(first)$('shopCords').checked=!!d;
     for(const [k,v] of Object.entries(d||{})){
       const input=$('weave_'+k);
       if(first||input.value===auto[k])input.value=auto[k]=String(v);
     }
   }
   $('shopTube').onfocus=()=>{try{readTube()}catch{}};
   $('shopTube').onchange=showTube;
   $('shopNodes').onchange=$('shopRadius').onchange=()=>{try{readTube();suggest(false);view?.requestRender()}catch(e){status(e.message,true)}};
   // ---- photo calibration ----
   const copy=v=>JSON.parse(JSON.stringify(v));
   const weaveSpec=()=>$('shopCords').checked?Object.fromEntries(WEAVE.map(([k])=>[k,number('weave_'+k)])):null;
   function lock(){
     for(const el of dialog.querySelectorAll('.shopTools button,.shopTools input,.shopTools select,.shopTools textarea,#shopHistory button,#shopBefore,#shopAfter'))el.disabled=el.id!=='shopPhotoStop';
   }
   async function photo(item){
     const img=await load(item),canvas=document.createElement('canvas');
     const scale=Math.min(1,2048/Math.max(img.naturalWidth,img.naturalHeight));
     canvas.width=Math.round(img.naturalWidth*scale);canvas.height=Math.round(img.naturalHeight*scale);
     const context=canvas.getContext('2d',{willReadFrequently:true});context.drawImage(img,0,0,canvas.width,canvas.height);
     return PhotoTrace.downscale(context.getImageData(0,0,canvas.width,canvas.height));
   }
   function report(r){
     const box=$('shopPhotoReport'),table=(head,rows)=>{
       const t=node('table',''),add=(cells,tag)=>{const tr=node('tr','');tr.append(...cells.map(c=>node(tag,c)));t.append(tr)};
       add(head,'th');for(const row of rows)add(row,'td');return t;
     };
     const percent=v=>(100*v).toFixed(1)+'%',mm=v=>v===null?'—':String(Math.round(v));
     const d=r.dimensions,sizes=[['外框寬','width'],['外框深','depth'],['外框高','height'],['前腳中心距','frontFoot',2],['後腳中心距','rearFoot',2],['扶手轉角高','armHeight'],['椅背管高','backHeight'],['座圈寬','seatRingWidth']];
     box.replaceChildren(
       table(['視角重疊率','校正前','校正後'],[...r.views.map(v=>[v.label,percent(v.before),percent(v.after)]),['平均',percent(r.before),percent(r.after)]]),
       table(['主要尺寸 mm','校正前','校正後'],sizes.map(([label,k,n=1])=>[label,mm(d.before[k]===null?null:d.before[k]*n),mm(d.after[k]===null?null:d.after[k]*n)])));
     box.hidden=false;
   }
   async function calibrate(){
     if(!valid()||before||job)return;
     const id=++job,alive=()=>id===job&&valid();
     const stop=$('shopPhotoStop');$('shopPhotoReport').hidden=true;stop.hidden=false;lock();status('正在讀取照片…');
     let message='',warn=false;
     try{
       const known={width:number('shopKnownW'),depth:number('shopKnownD'),height:number('shopKnownH')};
       const usable=images().filter(i=>Object.hasOwn(PhotoTrace.AZIMUTH,i.view));
       if(usable.length<2)throw Error('照片校正需要 2 至 4 張已標示視角（正面、背面、側面或斜視）的照片，目前可用 '+usable.length+' 張。');
       const photos=[];
       for(const item of usable)photos.push({view:item.view,image:await photo(item)});
       await new Promise(r=>setTimeout(r,40));
       if(!alive())return;
       if(!top().recipe.parts.some(p=>p.id==='frame_rest')&&!plan)split(top());
       if(!plan){status('正在追蹤管子中心線…');lock();await new Promise(r=>setTimeout(r,40));if(!alive())return;trace(top())}
       lock();readTube();
       // A calibration already on top is redone from the state it started from.
       const redo=top().calibrated,from=redo?redo.from:top(),replace=redo?redo.replace:[...pick[0]];
       if(steps.length>=12&&!redo)throw Error('請先套用目前的 12 步草稿。');
       const weave=weaveSpec(),old=copy(plan);
       const solver=PhotoTrace.calibrate({parts:from.recipe.parts.filter(p=>!replace.includes(p.id)),plan:{paths:plan.paths,origin:plan.origin},
         weave:weave&&{...weave,auto:['sleeve','upper','lower','count'].filter(k=>$('weave_'+k).value===auto[k])},
         options:{fitSeat:$('shopFit').checked,backWidth:number('shopBackW')},dimensions:known,photos});
       const result=await PhotoTrace.run(solver,{cancelled:()=>!alive(),progress:p=>status(p.stage+'… '+Math.round(100*p.progress)+'%（可取消）')});
       if(!result||!alive())return;
       report(result.report);
       if(!result.ok){message=result.reason;warn=true;return}
       plan={...plan,paths:result.paths,soft:result.soft};showTube();suggest(false);
       const built=buildWeave(from,replace);
       if(redo)steps.pop();
       steps.push({...built.draft,title:'依照片校正 · 重疊率 '+Math.round(100*result.report.before)+'% → '+Math.round(100*result.report.after)+'%',
         calibrated:{from,replace,before:redo?redo.before:old,plan:copy(plan)}});
       message='校正完成，已加入草稿。可改控制點後再按「加入草稿」，或復原回到原線。套用後請用「結構與定尺」把外框定到已知尺寸。';
     }catch(e){message=e.message;warn=true}
     finally{
       if(id===job){
         job=0;stop.hidden=true;
         if(view){resetPick();if(plan&&!top().calibrated)pickRest();list();refresh();if(mode==='weave')showTube();if(message)status(message,warn)}
       }
     }
   }
   $('shopPhoto').onclick=calibrate;
   $('shopPhotoStop').onclick=()=>{
     if(!job)return;
     job=0;$('shopPhotoStop').hidden=true;refresh();if(mode==='weave')showTube();status('已取消照片校正，原線保留。');
   };
   function buildWeave(state,replace){
     readTube();
     const weave=weaveSpec();
     const result=TubeWeave.build(state.recipe,state.root_transform,{...plan,weave},{replace,fitSeat:$('shopFit').checked,backWidth:number('shopBackW')});
     const draft=CanvasData.validate(result.recipe,result.root_transform);
     if(FurnitureGeometry.buildRecipe(draft.recipe,draft.root_transform).warnings.length)throw Error('網格不完整，保留原草稿。');
     return {draft,result,title:'重建管架'+(weave?'與 '+weave.count+' 股編繩':'')+' · '+result.ids.length+' 件'};
   }
   function swatch(){
     for(const b of $('shopSamples').children)pressed(b,b.dataset.finish===kind);
     const wood=Ops.woods.includes(kind);
     $('shopDirection').hidden=$('shopGrainHint').hidden=!wood;
     $('shopCordHint').hidden=!/^cord_/.test(kind);
     pressed($('shopStraight'),direction==='straight');pressed($('shopBent'),direction==='bent');
   }
   for(const [id,label] of Object.entries(Ops.labels)){
     const b=node('button',''),i=node('i','');b.dataset.finish=id;
     i.style.backgroundColor='rgb('+Ops.colors[id].join(',')+')';
     if(paths[id])i.style.backgroundImage='url("'+paths[id]+'")';
     b.append(i,document.createTextNode(label));b.onclick=()=>{kind=id;swatch()};$('shopSamples').append(b);
   }
   $('shopStraight').onclick=()=>{direction='straight';swatch()};
   $('shopBent').onclick=()=>{direction='bent';swatch()};
   $('shopN').oninput=$('shopLevels').oninput=()=>{
     try{const v=levels();$('shopCount').textContent='新增 '+v.length+' 道 · '+v.map(fmt).join(' / ')+' mm'}
     catch(e){$('shopCount').textContent=e.message}
   };
   $('shopReset').onclick=()=>{resetPick();mark()};
   $('shopAuto').onclick=()=>{
     if(!valid()||before||mode==='bend')return;
     const state=top(),asked=mode,seeds=[...pick[0]];
     status('正在分析可選零件…');$('shopAuto').disabled=true;
     setTimeout(()=>{
       $('shopAuto').disabled=before;
       if(!valid()||before||asked!==mode||state!==top())return;
       const r=PartSuggest.suggest(state.recipe,state.root_transform,asked,seeds);
       if(!r.ok){status(r.note,true);return}
       resetPick();
       for(const id of asked==='rails'?r.left:r.ids)pick[0].add(id);
       if(asked==='rails')for(const id of r.right)pick[1].add(id);
       mark();status(r.note);
     },30);
   };
   // A typed value no longer matches whichever preset was chosen.
   $('workshop').addEventListener('input',e=>{
     if(e.isTrusted)for(const b of $('shopPresets').children)if(b.dataset.preset)pressed(b,false);
   });
   $('shopLeft').onclick=()=>{side=0;mark()};$('shopRight').onclick=()=>{side=1;mark()};
   for(const b of tabs)b.onclick=()=>tab(b);
   for(const b of views)b.onclick=()=>camera(b);
   $('shopBefore').onclick=()=>{if(steps.length){before=true;refresh()}};
   $('shopAfter').onclick=()=>{before=false;refresh()};
   $('shopUndo').onclick=()=>{
     if(!valid()||!steps.length)return;
     const last=steps.pop();before=false;resetPick();
     // Undoing a calibration brings back the traced lines it started from.
     if(last.calibrated){plan=copy(last.calibrated.before);$('shopPhotoReport').hidden=true}
     else if(top().calibrated)plan=copy(top().calibrated.plan);
     if(plan&&mode==='weave'){pickRest();$('shopTube').replaceChildren()}
     list();refresh();if(mode==='weave'&&plan){suggest(false);showTube()}status('已復原「'+last.title+'」。');
   };
   for(const id of ['shopMin','shopMax'])$(id).oninput=resetHeads;
   $('shopScan').onclick=()=>{
     if(!valid()||before)return;
     resetHeads();
     try{
       const {recipe,root_transform}=top();
       const result=HardwareSplit.detect(recipe,root_transform,{ids:[...pick[0]],minDiameter:number('shopMin'),maxDiameter:number('shopMax')});
       for(const c of result.candidates){
         const label=node('label',''),check=node('input',''),btn=node('button','定位');
         check.type='checkbox';check.checked=true;
         heads.push({c,check});
         btn.onclick=e=>{
           e.preventDefault();camera(views[c.side>0?4:3]);
           $('shopTip').textContent='中心 '+c.center.map(fmt).join(' / ')+' mm';
           view.options.head=c.center;view.requestRender();
         };
         label.append(check,document.createTextNode(c.partId+'　Ø '+fmt(c.diameter)+' mm'),btn);
         $('shopHeads').append(label);
       }
       status([heads.length?'找到 '+heads.length+' 處，請核對勾選。':'未發現符合的突起。',...result.warnings].join(' '),!!result.warnings.length);
       dialog.querySelector('.shopScroll').scrollTop=0;
     }catch(e){status(e.message,true)}
   };
   $('shopAdd').onclick=()=>{
     if(!valid()||before||job)return;
     const {recipe:r,root_transform:m,calibrated}=top(),ids=[...pick[0]];
     try{
       // Edited control points after a calibration replace that draft step.
       if(mode==='weave'&&calibrated){
         if(!plan)throw Error('請先自動描管。');
         const built=buildWeave(calibrated.from,calibrated.replace);
         steps[steps.length-1]={...built.draft,title:built.title+'（照片校正後修改）',calibrated:{...calibrated,plan:copy(plan)}};
         resetPick();list();refresh();showTube();status(steps[steps.length-1].title+'。');
         return;
       }
       if(steps.length>=12)throw Error('請先套用目前的 12 步草稿。');
       let result,title;
       if(mode==='rails'){
         const heights=levels();
         if(!heights.length||heights.some(z=>!Number.isFinite(z)||z<=0))throw Error('請以逗號分隔各道橫檔高度。');
         result=Ops.rails(r,m,{leftIds:ids,rightIds:[...pick[1]],levels:heights,height:number('shopH'),depth:number('shopD'),bow:number('shopBow'),lock:$('shopKeep').checked});
         title='新增 '+heights.length+' 道橫檔';
       }else if(mode==='bend'){
         result=Ops.bend(r,m,number('shopRise'),number('shopSweep'));
         title='側框頂 '+result.from.map(fmt).join(' / ')+' → '+result.to.map(fmt).join(' / ')+' mm · '+result.contacts+' 對接觸';
       }else if(mode==='weave'){
         if(!plan)throw Error('請先自動描管。');
         readTube();
         const weave=$('shopCords').checked?Object.fromEntries(WEAVE.map(([k])=>[k,number('weave_'+k)])):null;
         result=TubeWeave.build(r,m,{...plan,weave},{replace:ids,fitSeat:$('shopFit').checked,backWidth:number('shopBackW')});
         title='重建管架'+(weave?'與 '+weave.count+' 股編繩':'')+' · '+result.ids.length+' 件';
       }else if(mode==='metal'){
         result=HardwareSplit.apply(r,m,heads.filter(h=>h.check.checked).map(h=>h.c),{slot:'五金',color:Ops.colors.metal});
         if(!result.ids.length)throw Error(result.warnings.join(' ')||'請先搜尋並勾選五金。');
         title='分離 '+result.ids.length+' 個五金表面';
       }else{
         const slot=$('shopSlot').value.trim();
         result=Ops.finish(r,m,ids,kind,direction,slot);
         title=(slot||Ops.slots[kind])+' · '+ids.length+' 件';
       }
       const draft=CanvasData.validate(result.recipe,result.root_transform);
       const scene=FurnitureGeometry.buildRecipe(draft.recipe,draft.root_transform);
       if(scene.warnings.length)throw Error('網格不完整，保留原草稿。');
       steps.push({...draft,title});if(mode==='weave'||calibrated)plan=null;resetPick();list();refresh();if(mode==='weave')showTube();
       status(title+'。'+result.warnings.join(' '),!!result.warnings.length);
     }catch(e){status(e.message,true)}
   };
   function close(){
     clearTimeout(timer);shown=null;formsFor=null;plan=null;job=0;$('shopPhotoStop').hidden=true;$('shopPhotoReport').hidden=true;
     view?.destroy();view=base=null;steps=[];resetPick();$('shopList').replaceChildren();
     if(dialog.open)dialog.close();
   }
   apply.onclick=()=>{
     if(!valid()||before||!steps.length)return;
     const old=base,q=top();
     try{
       const next=canvas.add({recipe:q.recipe,root_transform:q.root_transform,title:'曲木工坊 · '+steps.length+' 步'});
       changed(old,next);close();
     }catch(e){status(e.message,true)}
   };
   open.onclick=()=>{
     if(!current()||locked()||dialog.open)return;
     base=current();before=false;plan=null;kind='birch';direction='straight';swatch();
     for(const e of dialog.querySelectorAll('input')){e.value=e.defaultValue;if(e.type==='checkbox')e.checked=e.defaultChecked}
     $('shopCount').textContent='最多六道。指定三道以上可只填首末高度等分。';
     $('shopName').textContent='V'+base.seq+' · '+base.recipe.name;
     const known=dimensions();
     for(const [field,key] of [['shopKnownW','width'],['shopKnownD','depth'],['shopKnownH','height']])$(field).value=known[key]??'';
     dialog.showModal();
     view=new ModelViewport($('shopCanvas'),{showDimensions:true,onSelectPart:select,drawOverlay(v,c){
       if(mode==='weave'&&plan&&!before){
         const ctx=v.ctx,o=plan.origin||[0,0,0],chosen=+$('shopTube').value||0;
         ctx.save();ctx.lineJoin='round';
         plan.paths.forEach((p,i)=>{
           let lines=[];try{lines=TubeWeave.whole(p)}catch{return}
           ctx.strokeStyle=i===chosen?'#ff7a3d':'#3da5ff';ctx.lineWidth=i===chosen?3:2;
           for(const l of lines){
             ctx.beginPath();
             l.points.forEach((q,k)=>{const a=v.project(q.map((x,j)=>x+o[j]),c);k?ctx.lineTo(a.x,a.y):ctx.moveTo(a.x,a.y)});
             if(l.closed)ctx.closePath();ctx.stroke();
           }
           if(i===chosen)for(const n of p.nodes){const a=v.project(n.slice(0,3).map((x,j)=>x+o[j]),c);ctx.fillStyle='#ff7a3d';ctx.beginPath();ctx.arc(a.x,a.y,4,0,7);ctx.fill()}
         });
         ctx.restore();
       }
       if(!v.options.head||before)return;
       const p=v.project(v.options.head,c),ctx=v.ctx;
       ctx.save();ctx.strokeStyle='#cf5025';ctx.lineWidth=3;ctx.beginPath();ctx.arc(p.x,p.y,13,0,2*Math.PI);ctx.stroke();ctx.restore();
     }});
     view.resize();tab(tabs[0]);
   };
   $('shopClose').onclick=close;dialog.onclose=()=>{if(!dialog.open&&view)close()};
   return {sync(){open.hidden=!current();open.disabled=locked();if(dialog.open&&!valid())close()}};
 }
 root.Workshop={init,decorate};
})(globalThis);
