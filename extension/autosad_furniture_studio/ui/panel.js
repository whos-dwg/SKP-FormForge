/* Autosad FormForge • UI and SketchUp messaging. No credentials are persisted. */
(function () {
  "use strict";
  const MAX_IMAGES=4, MAX_FILE_BYTES=8*1024*1024, MAX_IMAGE_EDGE=1600, MAX_IMAGE_BASE64=3*1024*1024;
  const PREVIEW_NOTICE='請在 SketchUp 2025 開啟 Autosad FormForge，才能使用 Codex 與寫入模型。';
  const state={connected:false,connecting:false,account:null,model:null,busy:false,get images(){return references?references.images():[]},imageBusy:false,cloud3d:{configured:false,provider:'tripo',balance:null,busy:false}};
  const pending=Object.create(null), els={};
  let references=null,pickedCard=null;
  let nextRequest=0,activeReply=null,toastTimer=null,hostBusy=false,imageQueue=Promise.resolve(),cloud3dTesting=false;
  let lastError={message:'',time:0},lastChatOrigin='assistant';
  let batches=0,followHost=true;
  let canvas,native=false,dirty=false,host=null,hostSignature=null,pendingAction='',operation=0;
  let acceptedHere=null;
  let inspection, shapeTools, library, cleanup, structureTools, workshop, photoFit, cloudTargets=null;
  let sourceMode='photo',log=[],fileIntent='workspace',job=false;
  const $=id=>document.getElementById(id);
  const locked=()=>state.busy||state.cloud3d.busy||state.connecting||state.imageBusy||!!pendingAction;
  const markDirty=(value=true)=>{dirty=value;$('title').classList.toggle('dirty',value);$('title').title=value?'尚有未儲存的變更':'專案名稱'};
  const identity=FurnitureGeometry.identity;
  const signature=d=>JSON.stringify([d.recipe,d.root_transform||identity]);
  const matches=()=>!!(native&&host?.can_accept&&canvas?.history.canAccept);
  const cleanImage=({name,mime,data,view})=>({name,mime,data,...(view?{view}:{})});
  const viewLabels={auto:'自動',front:'正面',back:'背面',side:'側面',right:'側左',angle:'斜右',reverse:'斜左',top:'俯視',bottom:'底部',detail:'細部',drawing:'尺寸圖'};
  const uri=image=>'data:'+image.mime+';base64,'+image.data;

  function nativeAvailable() { return !!(window.sketchup && typeof window.sketchup.fs_action === "function"); }
  function cleanText(value, limit) {
    var text = value == null ? "" : String(value);
    text = text.replace(/Bearer\s+[^\s,;]+/gi, "Bearer [已隱藏]");
    text = text.replace(/(?:access_token|refresh_token|id_token|api_key|authorization)\s*[:=]\s*[^\s,;]+/gi, "[驗證資料已隱藏]");
    text = text.replace(/\bsk-[A-Za-z0-9_-]{16,}\b/g, "[金鑰已隱藏]");
    text = text.replace(/\btsk_[A-Za-z0-9_-]{12,}\b/gi, "[金鑰已隱藏]");
    return limit ? text.slice(0, limit) : text;
  }
  function setText(element, value) { element.textContent = cleanText(value); }
  function errorText(error) {
    if (!error) { return "無法完成操作，請再試一次。"; }
    return cleanText(typeof error === "string" ? error : (error.message || "無法完成操作，請檢查連線。"), 650);
  }
  function toast(message, isError) {
    clearTimeout(toastTimer);
    setText(els.toast, message);
    els.toast.classList.toggle("error", !!isError);
    els.toast.hidden = false;
    toastTimer = setTimeout(function () { els.toast.hidden = true; }, isError ? 8500 : 5500);
  }

  function activity(message) { setText($('connectionHint'),message || ''); }
  function request(action, payload) {
    if (!nativeAvailable()) {
      toast(PREVIEW_NOTICE);
      return Promise.reject(new Error(PREVIEW_NOTICE));
    }
    var id = "fs-" + Date.now().toString(36) + "-" + (++nextRequest);
    return new Promise(function (resolve, reject) {
      var timeout = action === "send" ? 180000 : (["login","save_skp_copy","save_workspace","open_workspace","save_recipe","library_export"].includes(action) ? 660000 : 45000);
      var timer = setTimeout(function () {
        delete pending[id];
        reject(new Error("等待回應逾時。操作可能已經完成，請先查看 SketchUp；避免直接重複生成。"));
      }, timeout);
      pending[id] = { resolve: resolve, reject: reject, timer: timer, action: action };
      try {
        window.sketchup.fs_action(JSON.stringify({ id: id, action: action, payload: payload || {} }));
      } catch (error) {
        clearTimeout(timer);
        delete pending[id];
        var failure = new Error(errorText(error));
        failure.initiationFailed = true;
        reject(failure);
      }
    });
  }

  function accountLabel(account) {
    if (!account) { return state.connected ? "尚未登入" : "使用你的 ChatGPT 帳號"; }
    if (typeof account === "string") { return cleanText(account, 65); }
    var plan = account.planType || account.plan || "";
    var label = account.email || account.displayName || account.name || (account.type === "chatgpt" ? "ChatGPT 已登入" : "已登入");
    return cleanText(label + (plan ? " · " + plan : ""), 90);
  }
  function modelLabel(model) {
    if (!model) { return "尚未取得 AI 模型"; }
    if (typeof model === "string") { return "AI 模型 · " + cleanText(model, 160); }
    return "AI 模型 · " + cleanText(model.name || model.title || model.id || "已連接", 160);
  }

  let boundVersion, unitFactor=1;
  const Params=window.AutosadParams;
  const dimNames=['width','depth','height'];
  const unitValue=()=> $('unit').value==='cm'?10:1;
  function shapeForm(design){
    if(design==='cloud3d'){
      $('family').value='cloud3d';
      $('shapeFields').replaceChildren();
      $('parameters').hidden=true;
      $('cloud3dOptions').hidden=false;
      $('modeHint').textContent='Tripo3D 雲端';
      $('sampleInfo').hidden=true;
      $('photoInfo').hidden=true;
      return;
    }
    const family=design?.family||'';
    $('family').value=family;
    $('shapeFields').replaceChildren();
    $('parameters').hidden=!family;
    $('cloud3dOptions').hidden=true;
    $('modeHint').textContent=family?'本機計算':'自由造型';
    $('sampleInfo').hidden=!!family||sourceMode!=='sample';
    $('photoInfo').hidden=!!family||sourceMode==='sample';
    if(!family)return;
    const def=Params.families[family];
    for(const [key,[label,min,max]] of Object.entries(def.fields)){
      const field=document.createElement('label'),input=document.createElement('input');
      field.textContent=label;input.type='number';input.id='shape-'+key;
      input.min=min;input.max=max;input.step=1;input.value=design[key];input.required=true;
      input.title=min+' – '+max;field.append(input);$('shapeFields').append(field);
    }
    for(const k of ['frame','accent','detail'])$(k).value=design[k];
  }
  function changeFamily(family,reset=false){
    if(family==='cloud3d'){
      shapeForm('cloud3d');
      setMode('photo');
      syncControls();
      return;
    }
    const design=family?Params.defaults(family):null;
    shapeForm(design);
    if(design){
      // Carry explicit photo constraints, never the sample's auto-filled values.
      const values=canvas.history.current?measured():{};
      canvas.inputs.forEach((el,i)=>{
        const k=dimNames[i];
        if(reset||!el.value||Math.abs(el.valueAsNumber*unitFactor-values[k])<.00001)el.value=design[k]/unitFactor;
      });
      if($('brief').value===demoBrief)$('brief').value='';
      setMode('photo');
    }
    syncControls();
  }
  function localSettings(){
    const family=$('family').value;
    const d={...Params.defaults(family),...getDimensions()};
    for(const k of Object.keys(Params.families[family].fields))d[k]=$('shape-'+k).valueAsNumber;
    for(const k of ['frame','accent','detail'])d[k]=$(k).value;
    return Params.validate(d);
  }
  function buildDesign(design,source,elapsed){
    const parameters=Params.validate(design);
    const recipe=Params.generate(parameters);
    followHost=false;
    const entry=canvas.add({recipe,parameters,elapsed,title:source+' · '+recipe.name});
    fillSizes(parameters);setMode('photo');syncControls();
    toast('V'+entry.seq+' 已在畫布生成。'+(native?'請核對後送到 SketchUp 預覽。':'可調整參數再生成。'));
  }
  function smallDimensions(){
    const list=canvas.inputs.filter(x=>x.value).map(x=>x.valueAsNumber*unitFactor);
    return unitFactor===1 && list.length>0 && list.every(x=>x>0&&x<100);
  }
  function updateMeter(data){
    if(adviser){adviser.display((adviser.mode==='plan'?'AI 規劃零件':'AI 審查白模')+'　'+data.elapsed+' 秒');return}
    if(!job&&!state.busy)return;
    const time=Math.max(0,Math.floor(+data.elapsed||0)),bytes=Math.max(0,+data.bytes||0);
    $('jobProgress').hidden=false;
    setText($('jobProgress'),(data.phase||'處理中')+'　'+Math.floor(time/60)+' 分 '+time%60+' 秒\n已接收 '+bytes.toLocaleString()+' B　距上次進度 '+(+data.idle||0)+' 秒');
  }
let adviser=null,fitDeadline=0;
  function settleAdviser(result){
    const w=adviser;
    if(!w||w.ticket!==result.ticket)return;
    clearTimeout(w.timer);adviser=null;
    if(result.error)w.reject(Object.assign(Error(result.error),{formatRejected:result.format_error===true}));else w.resolve(result.advice);
  }
  async function askAI(mode,prompt,images,dimensions,display){
    if(fitAbort)throw Error('已取消');
    if(!native||!state.connected||!state.model||!state.account)throw Error('請在 SketchUp 右上角連接 Codex，等候帳戶與圖片模型就緒。');
    const ticket='adviser_'+Date.now().toString(36)+'_'+(++nextRequest);
    const settled=await new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>{
        if(adviser?.ticket!==ticket)return;
        if(state.busy)request('interrupt').catch(e=>reportError(e,false));
        settleAdviser({ticket,error:'判讀已達時間上限。請核對工作，未自動重送。'});
      },Math.max(1,fitDeadline-performance.now()));
      adviser={ticket,timer,resolve,reject,display,mode};
      request('send',{family:mode,canvas_context:false,ticket,prompt,dimensions,images}).catch(err=>settleAdviser({ticket,error:errorText(err)}));
    }).then(result=>({result}),error=>({error}));
    // The final event precedes the controller's authoritative idle message.
    for(let i=0;i<80&&state.busy&&!fitAbort;i++)await new Promise(r=>setTimeout(r,50));
    if(fitAbort)throw Error('已取消校形。');
    if(settled.error)throw settled.error;
    const {result}=settled;
    if(state.busy||!result?.supported)throw Error(result?.message||'未確認可用的家具結構。');
    return result;
  }
  function planImage(raw,view,index){
    return {name:'view'+(index+1)+'.png',mime:'image/png',view,data:raw.toDataURL('image/png').split(',')[1]};
  }
  async function planPhotos(photos){
    return Promise.all(photos.map(async(im,i)=>{
      const pic=await loadImage(uri(im)),c=document.createElement('canvas'),scale=Math.min(1,768/Math.max(pic.width,pic.height));
      c.width=Math.round(pic.width*scale);c.height=Math.round(pic.height*scale);
      const ctx=c.getContext('2d');ctx.fillStyle='#f0f0ef';ctx.fillRect(0,0,c.width,c.height);ctx.drawImage(pic,0,0,c.width,c.height);
      return planImage(c,im.view||'auto',i)
    }))
  }
  async function evidence(inputs,dims,run,photos){
    const mesh=run.recipe.parts.map(g=>({faces:g.faces,verts:g.vertices.map(v=>v.map((x,k)=>(x+g.position[k])*1000/dims.height))}));
    return Promise.all(inputs.map(async(src,i)=>{
      const {buf,M,W,H,mask,edge}=MultiView.makeView(src,440).overlay(mesh,run.cams[i]);
      const c=document.createElement('canvas');c.width=W;c.height=H;
      const ctx=c.getContext('2d'),data=ctx.createImageData(W,H);
      const palette=[[246,246,242,255],[227,119,50,255],[32,139,197,255],[32,72,65,255]];
      for(let y=0;y<H;y++)for(let x=0;x<W;x++){
        const n=y*M+(x>>5),b=x&31;
        data.data.set(palette[((mask[n]>>>b)&1)+2*((buf[n]>>>b)&1)],4*(y*W+x));
      }
      ctx.putImageData(data,0,0);
      const im=await loadImage(uri(photos[i]));
      const sheet=document.createElement('canvas');sheet.width=2*W;sheet.height=H;
      const pen=sheet.getContext('2d');pen.fillStyle='#f6f6f2';pen.fillRect(0,0,W,H);
      pen.drawImage(im,edge,edge,W-2*edge,H-2*edge);pen.drawImage(c,W,0);
      return planImage(sheet,src.view,i)
    }));
  }
  const qualityLabels={
    joint_gap:'必要接點有間隙', joint_unlocated:'無法定位必要接點', through_cap:'端部穿出接合區',
    overlap:'超出嵌接容許量', collision:'未宣告的穿插', clearance:'未保留指定縫隙',
    invalid_faces:'網格開邊或極小三角面', raised_foot:'腳底未貼地', detached:'零件組分離',
    envelope:'外框或落地不符', rod_kink:'直桿產生硬折', section_jump:'截面厚薄突變'
  };
  const formLabels={components:'分件',proportions:'比例',junctions:'接合收口',sections:'截面',surfaces:'曲面',weave:'編織'};
  const gradeLabels={pass:'通過',fix:'回修',uncertain:'待確認',na:'不適用'};
  const reviewPlan=choice=>({parts:choice.parts,links:choice.links,focus:choice.focus,message:choice.message,supported:choice.supported});

  async function aiFit(inputs,photos,dims,colors,display,start){
    const maxReviews=4;
    fitDeadline=start+840000;
    const pictures=await planPhotos(photos),axis={width:dims.width,depth:dims.depth,height:dims.height};
    const candidates=[],rows=[],sheets=new Map(),rejected=[];
    let requests=0;
    let previous=null,problem=null,prior=[];
    const check=()=>{
      if(fitAbort)throw Error('已取消校形。');
      if(performance.now()>fitDeadline)throw Error('已達校形時間上限。');
    };
    const decision=async(mode,context,images)=>{
      for(let attempt=0;attempt<2;attempt++){
        check();
        if(requests>=5)throw Error('本次建模已達五筆請求上限。');
        requests++;
        try{
          return await askAI(mode,JSON.stringify(context),images,axis,display);
        }catch(error){
          if(!error.formatRejected)throw error;
          const message=errorText(error);
          rejected.push({stage:mode,reason:message});
          if(attempt||requests>=5)throw error;
          display('AI 正在補正零件與接點格式。\n'+message);
          context={...context,correction:'The completed previous answer was rejected for this validation error. Supply the full response schema again. '+message};
        }
      }
    };
    display('AI 規劃零件與接點…');
    let choice=await decision('plan',{seat_mm:dims.seat,
      goal:'Use declared touch, fit, lap or gap links. Inspect cutouts and preserve open regions. Fit all four photos including fixed side.'},pictures);
    for(let i=0;i<maxReviews;i++){
      const phase=i?'回修 '+i:'結構判讀';
      const started=performance.now();
      try {
        check();
        const progress=async(msg,values)=>{
          check();
          display(phase+'　'+msg+'\n最低約 '+(ReviewQuality.lowest({reports:values.map(iou=>({iou}))})*100).toFixed(1)+'%');
          await new Promise(r=>setTimeout(r,0));
        };
        const current=await SolveGraph.run(inputs,reviewPlan(choice),dims,colors,progress,previous);
        CanvasData.validate(current.recipe);
        current.meshId=WhiteModel.meshId(current.recipe);
        const row={phase,mesh_id:current.meshId,choice:reviewPlan(choice),structure:SolveGraph.desc(current.plan),
          initial:current.initial,ious:current.reports.map(v=>v.iou),geometry:current.quality,weave_tuning:current.weaveTuning||[],
          solveSeconds:(performance.now()-started)/1000,seconds:0,reviewSeconds:0,keep:false};
        rows.push(row);
        candidates.push(current);
        display(phase+'　渲染白模及接點近照');
        const side=current.reports.find(v=>v.view==='side'||v.view==='right')?.view;
        const white=await WhiteModel.render(current.recipe,current.quality,dims,side,prior,async()=>{
          check();await new Promise(r=>setTimeout(r,0));
        });
        sheets.set(current.meshId,white);
        const projections=await evidence(inputs,dims,current,pictures);
        const q={
          mesh_id:current.meshId, seat_mm:dims.seat,
          plan:current.plan, views:current.reports.map(v=>({view:v.view,iou:v.iou})), all_views_minimum:.90,
          geometry:{pass:current.quality.pass,tolerance_mm:current.quality.tolerance,issue_counts:current.quality.byType,
            components:current.quality.components.map(c=>c.length),issues:current.quality.issues.slice(0,16)},
          part_index:current.quality.partMap.map(p=>[p.id,p.name]),
          manual:'Read pictures in this order: reference/error pairs, four white elevations, top/underside, joint details. Grade the current mesh first. A threshold miss remains a failure. Numeric section and bend measurements use the units shown on each issue. An inconsequential surface seam is minor. Wrong member count, visible structural protrusions, missing contact, visibly wrong curves, or filled weave openings require fixes.',
        };
        const requestAt=performance.now();
        display('AI 白模驗收 '+(i+1)+'　檢查分件、接合和曲面…');
        const audit=await decision('review',q,[...projections,...white.map(({label,...image})=>image)]);
        row.reviewSeconds=(performance.now()-requestAt)/1000;
        row.seconds=(performance.now()-started)/1000;
        if(audit.mesh_id!==current.meshId)throw Error('白模審查未對應目前網格。');
        current.review=audit;
        row.review={mesh_id:audit.mesh_id,checks:audit.checks,issues:audit.issues,message:audit.message,revised:audit.revised};
        row.gates=ReviewQuality.gates(current);
        if(row.gates.pass)break;
        if(!audit.revised||!audit.parts.length)break;
        if(i===maxReviews-1||requests>=5)break;
        if(JSON.stringify(audit.parts)===JSON.stringify(current.plan.parts)&&
            JSON.stringify(audit.links)===JSON.stringify(current.plan.links))break;
        if(performance.now()>fitDeadline-35000){
          problem='會話接近時間上限，尚有缺陷的版本保留供診斷。';break;
        }
        prior=[...current.quality.issues,...audit.issues];
        previous=current;
        choice=audit;
      } catch(error) {
        if(fitAbort||!candidates.length)throw error;
        problem=errorText(error);
        const last=rows.at(-1);
        last.problem=problem;
        last.seconds=(performance.now()-started)/1000;
        break;
      }
    }
    if(fitAbort||!candidates.length)throw Error('校形未完成。');
    const winner=candidates.slice().sort(ReviewQuality.diagnosticOrder)[0];
    const winningRow=rows[candidates.indexOf(winner)];
    winningRow.keep=true;
    const gates=ReviewQuality.gates(winner);
    const note=rows.map(row=>row.phase+'　'+(Math.min(...row.ious)*100).toFixed(2)+'%　'+
      (row.keep?'保留此版':'保留紀錄')+'\n'+row.choice.message+
      (row.review?'\n'+row.review.message:'\n審查未完成')).join('\n');
    appendMessage('system',note+(problem?'\n'+problem:''));
    return {...winner,rows,sheets,gates,problem,rejected};
  }

  function showWhite(record){
    const element=$('whiteRounds'),section=$('whiteEvidence');
    element.replaceChildren();
    section.hidden=!record?.rounds.length;
    if(section.hidden)return;
    for(const row of record.rounds){
      const details=document.createElement('details'),summary=document.createElement('summary');
      details.open=row.keep;
      summary.textContent=row.phase+(row.keep?' · 保留版':'')+(row.gates?.pass?' · 達標':'');
      const text=document.createElement('p');
      const checks=row.review?.checks;
      text.textContent=checks?Object.entries(formLabels).map(([key,label])=>label+' '+gradeLabels[checks[key]]).join('　'):
        (row.problem||'白模審查尚未完成');
      details.append(summary,text);
      const issues=document.createElement('ul');
      for(const entry of row.geometry.issues.slice(0,8)){
        const li=document.createElement('li');
        const measurement=entry.unit?entry.value+' '+entry.unit:entry.value_mm==null?'':entry.value_mm+' mm';
        li.textContent=[entry.part,entry.mate,qualityLabels[entry.code],measurement].filter(Boolean).join(' · ');
        issues.append(li);
      }
      for(const entry of row.review?.issues||[]){
        const li=document.createElement('li');
        li.textContent=[entry.part,entry.view,entry.description,entry.fix].filter(Boolean).join(' · ');
        issues.append(li);
      }
      if(issues.childElementCount)details.append(issues);
      for(const im of record.sheets.get(row.mesh_id)||[]){
        const link=document.createElement('a'),image=document.createElement('img');
        link.href=uri(im);link.download=row.mesh_id+'-'+im.name;link.title='下載'+im.label;
        image.src=link.href;image.alt=im.label;image.loading='lazy';
        link.append(image);details.append(link);
      }
      element.append(details);
    }
  }

  let fitAbort=false,fitRecord=null;
  const viewNames={auto:'自動判斷',front:'正面',back:'背面',side:'側面・朝右',right:'側面・朝左',angle:'斜視・背靠右',reverse:'斜視・背靠左'};
  const fitValues=()=>Array.from(document.querySelectorAll('#fitDims input'));
  function clearFit(){
    fitRecord=null;showWhite(null);$('fitStatus').textContent='';$('seatHeight').value='';$('structure').value='detect';
  }
  function mirrorDimensions(){
    $('fitUnits').textContent=$('unit').value;
    fitValues().slice(0,3).forEach((el,i)=>{if(el!==document.activeElement)el.value=canvas.inputs[i].value});
  }
  function fitList(){
    const list=$('fitImages');list.replaceChildren();
    state.images.forEach((img,i)=>{
      const row=document.createElement('label'),pic=new Image(),menu=document.createElement('select'),label=document.createElement('span');
      label.textContent=String(i+1);
      pic.src=uri(img);pic.alt=img.name;
      for(const [v,k] of Object.entries(viewNames))menu.add(new Option(k,v));
      if(!Object.hasOwn(viewNames,img.view||'auto'))menu.add(new Option('請改選完整視角',img.view));
      menu.value=img.view||'auto';menu.setAttribute('aria-label','第 '+(i+1)+' 張視角');
      menu.onchange=()=>{
        if(locked())return;
        img.view=menu.value;references.render();syncControls();
        markDirty();fitControls(false,canvas.history.current);
      };
      row.append(label,pic,menu);list.append(row);
    });
  }
  function linkedPhotos(){
    return !!fitRecord&&state.images.length===fitRecord.images.length&&state.images.every((im,i)=>im===fitRecord.images[i]&&im.view===fitRecord.roles[i]);
  }
  function fitControls(disabled,current){
    mirrorDimensions();
    const hasAI=$('structure').value==='advise';
    $('adviceNotice').hidden=!hasAI;
    $('fitStart').textContent=hasAI?'AI 建模並審查':'開始自動校形';
    const active=pendingAction==='multiview';
    for(const el of document.querySelectorAll('#fitImages select,#structure,#fitDims input,#fitStart,#fitAdd'))el.disabled=disabled;
    $('fitAdd').disabled=disabled||state.images.length>=MAX_IMAGES;
    $('fitStart').hidden=active;$('fitStop').hidden=!active;
    if(!active&&fitRecord){
      const visible=fitRecord.version===current&&linkedPhotos();
      $('whiteEvidence').hidden=!visible||!fitRecord.rounds.length;
      $('fitStatus').textContent=visible?fitRecord.text:'';
      $('fitStatus').classList.toggle('warn',!fitRecord.pass);
    }
  }
  async function maskImage(item){
    const img=await loadImage(uri(item)),W=img.naturalWidth,H=img.naturalHeight;
    if(!W||!H||W>3600||H>3600)throw Error('請將圖片長邊控制在 3,200 像素內再匯入。');
    const tmp=document.createElement('canvas');tmp.width=W;tmp.height=H;
    const ctx=tmp.getContext('2d');ctx.drawImage(img,0,0);
    const rgba=ctx.getImageData(0,0,W,H).data;
    const mask=new Uint8Array(W*H);let transparent=0;
    for(let k=3;k<rgba.length;k+=4)if(rgba[k]<128)transparent++;
    const alpha=transparent>W*H*.02;
    for(let j=0;j<mask.length;j++){
      const k=j*4;
      mask[j]=alpha?Number(rgba[k+3]>=128):Number(Math.min(rgba[k],rgba[k+1],rgba[k+2])<225);
    }
    const src=MultiView.prepare(W,H,mask,item.view||'auto');
    src.alpha=alpha;
    const average=(lo,hi)=>{
      const sums=[0,0,0];let n=0;
      for(let y=src.top+Math.floor(lo*src.h);y<src.top+hi*src.h;y+=2)for(let x=0;x<W;x+=2){
        const j=y*W+x;if(!mask[j]||rgba[j*4+3]<220)continue;
        for(let c=0;c<3;c++)sums[c]+=rgba[4*j+c];n++;
      }
      return sums.map(s=>n?Math.round(s/n):132);
    };
    src.frame=average(.6,.89);src.cover=average(.08,.31);src.seat=average(.35,.44);
    return src;
  }
  function detectChair(sources){
    const v=sources.find(x=>x.view==='front')||sources[0];
    function row(t){
      const y=v.top+Math.floor(t*v.h);
      return v.ref.slice(y*v.W,(y+1)*v.W);
    }
    const central=[.57,.6,.62].filter(t=>{
      const l=row(t),x=l.indexOf(1),r=l.lastIndexOf(1);
      return x>=0&&(r-x)<v.h*.18&&Math.abs((x+r)/2-v.cx)<v.h*.14;
    });
    if(central.length>=2)return 'swivel';
    const upper=[.17,.22,.26,.29].map(t=>row(t).reduce((s,n)=>s+n,0)/v.h);
    return upper.filter(v=>v<.28).length>=3?'wood':'wrap';
  }
  async function calibrate(){
    if(locked())return;
    const result=$('fitStatus');
    const display=(msg,warn=false)=>{
      result.classList.toggle('warn',warn);setText(result,msg);
      const parent=result.parentElement;parent.scrollTop=parent.scrollHeight;
    };
    fitRecord=null;showWhite(null);
    const photos=state.images.slice(),roles=photos.map(x=>x.view);
    if(photos.length<2)return display('請加入至少兩張不同方向的完整家具照片。',true);
    if(photos.some(x=>!Object.hasOwn(viewNames,x.view||'auto')))return display('不接受局部、俯視或尺寸圖。請改選完整視角。',true);
    if(new Set(photos.map(im=>im.data)).size!==photos.length)return display('有重複的圖片，請換成不同視角。',true);
    const known=roles.filter(x=>x&&x!=='auto');
    if(new Set(known).size!==known.length)return display('請為各張圖選擇不同方向，或改為自動判斷。',true);
    pendingAction='multiview';fitAbort=false;syncControls();
    const start=performance.now(),before=canvas.history.current;
    try{
      const dims=getDimensions();
      if(!dimNames.every(k=>dims[k]>=150&&dims[k]<=3000))throw Error('請填完整的寬、深、高，換算後各軸需在 150 至 3,000 mm 之間。');
      dims.seat=$('seatHeight').value?$('seatHeight').valueAsNumber*unitFactor:Math.round(dims.height*.58);
      if(!Number.isFinite(dims.seat))throw Error('請核對座高。');
      display('擷取參考輪廓…');
      const inputs=[];
      for(const im of photos)inputs.push(await maskImage(im));
      const type=$('structure').value==='detect'?detectChair(inputs):$('structure').value;
      const title=type==='advise'?'AI 多視角建模':ChairForms.names[type];
      const first=inputs.find(x=>x.view==='front')||inputs[0];
      const resultFit=type==='advise'?await aiFit(inputs,photos,dims,[first.frame,first.cover],display,start):await MultiView.fit(inputs,type,dims,[first.frame,type==='wood'?first.seat:first.cover],(phase,scores)=>{
        const sec=Math.floor((performance.now()-start)/1000);
        display(title+'　'+sec+' 秒\n'+phase+(scores?'\n目前最低約 '+(100*Math.min(...scores)).toFixed(1)+'%':''));
      },()=>fitAbort);
      if(fitAbort||canvas.history.current!==before)throw Error('校形已取消或版本已切換，未套用結果。');
      const {recipe,reports}=resultFit;
      const seconds=(performance.now()-start)/1000;
      const pass=type==='advise'?!!resultFit.gates?.pass&&!resultFit.problem:
        reports.length===inputs.length&&reports.every(r=>r.iou>=.9);
      const line=reports.map((r,i)=>(i+1)+' '+viewNames[r.view]+'　'+(100*r.iou).toFixed(2)+'%').join('\n');
      const assessed=resultFit.gates;
      const status=assessed?[
        '四視角 '+(assessed.contour?'達標':assessed.coverage?'未達標':'需補齊'),
        '結構 '+(assessed.structure?'通過':'未通過'),
        '白模造型 '+(assessed.form?'通過':assessed.reviewed?'未通過':'未完成')
      ].join('　'):pass?'所有視角達到 90%':'有視角未達 90%';
      const version=canvas.add({recipe,title:(assessed&&!pass?'診斷模型':'多視角校形')+' · '+title,elapsed:seconds});
      followHost=false;fillSizes(measured());setMode('photo');
      const text='V'+String(version.seq).padStart(2,'0')+' '+title+'　'+seconds.toFixed(1)+' 秒\n'+line+'\n'+status;
      fitRecord={version,images:photos,roles,text:text+(resultFit.problem?'\n'+resultFit.problem:''),pass,reports,type,dims,seconds,
        rounds:resultFit.rows||[],sheets:resultFit.sheets,mesh_id:resultFit.meshId,quality:resultFit.quality,
        gates:assessed,problem:resultFit.problem||null,rejected:resultFit.rejected||[]};
      showWhite(fitRecord);
      appendMessage('system',text+'\n輸入座高 '+dims.seat+' mm，外框 '+[dims.width,dims.depth,dims.height].join(' × ')+' mm。');
      markDirty();display(fitRecord.text,!pass);
      toast(pass?'校形完成，可送到 SketchUp 預覽。':assessed?'已保留診斷模型，請查看接點和白模審查。':'已保留未達標版本，請查看各視角。',!pass);

    }catch(e){display(errorText(e),true)}
    finally{pendingAction='';syncControls()}
  }
  function initFit(){
    $('fitAdd').onclick=()=>pickImages();
    $('fitStart').onclick=calibrate;
    $('structure').onchange=()=>fitControls(locked(),canvas.history.current);
    $('fitStop').onclick=()=>{
      fitAbort=true;
      if(adviser&&state.busy)request('interrupt').catch(e=>reportError(e,false));
    };
    for(const [i,el] of fitValues().slice(0,3).entries()){
      el.oninput=()=>{if(!locked()){delete sampleSizes[dimNames[i]];canvas.inputs[i].value=el.value;markDirty()}};
    }
    document.querySelector('[data-tab="calibration"]').addEventListener('click',mirrorDimensions);
    StudioCanvas.fitReport=()=>fitRecord&&fitRecord.version===canvas.history.current&&linkedPhotos()?
      JSON.parse(JSON.stringify({type:fitRecord.type,dims:fitRecord.dims,seconds:fitRecord.seconds,pass:fitRecord.pass,reports:fitRecord.reports,rounds:fitRecord.rounds,mesh_id:fitRecord.mesh_id,quality:fitRecord.quality,gates:fitRecord.gates,problem:fitRecord.problem,rejected:fitRecord.rejected})):null;
  }

  function syncControls(){
    if(!canvas)return;
    const disabled=locked(), current=canvas.history.current;
    inspection?.sync();
    shapeTools?.sync();
    library?.sync();
    cleanup?.sync();
    structureTools?.sync();
    workshop?.sync();
    photoFit?.sync();
    if(boundVersion!==current){
      boundVersion=current;
      if(current?.parameters)shapeForm(current.parameters);
      else if($('family').value&&$('family').value!=='cloud3d')shapeForm(null);
    }
    const family=$('family').value;
    const isCloud=family==='cloud3d';
    const isParam=!!family&&!isCloud;
    const anyBusy=state.busy||state.cloud3d.busy;
    $('cloud3dOptions').hidden=!isCloud;
    $('openTripoSettings').hidden=!native||state.cloud3d.configured;
    $('buildParams').hidden=!isParam||anyBusy;
    $('buildParams').disabled=disabled;
    $('convertSmall').hidden=disabled||!smallDimensions();
    $('jobProgress').hidden=!anyBusy;
    for(const el of document.querySelectorAll('#family,#unit,#parameters input,#parameters select,#parameters button,#cloud3dOptions input,#cloud3dOptions select,#cloud3dOptions button'))el.disabled=disabled;
    const ready=!state.connecting&&state.connected&&state.account&&state.model;
    const cloudReady=!!state.cloud3d.configured;
    const previous=state.cloud3d.pending;
    $('recovery').hidden=!native||!previous||anyBusy;
    $('resumeTask').disabled=disabled||!cloudReady||!previous?.task_id;
    $('forgetTask').disabled=disabled;
    $('pendingTask').textContent=previous ? previous.name+' · '+(previous.task_id||'未取得任務 ID，請先核對 Tripo3D 紀錄，勿重送。')+
      (cloudReady?'':' 請先在設定中儲存金鑰。') : '';
    fitControls(disabled,current);
    const noVision=state.connected&&state.account&&!state.model;
    const can=matches();
    $('browser-banner').hidden=native;
    $('account').classList.toggle('online',!!(ready||(native&&cloudReady)));
    setText($('accountText'),!native?'離線模式':state.connecting?'正在連接…':(ready&&cloudReady)?'Tripo3D · Codex':ready?'Codex 已連線':cloudReady?'Tripo3D 就緒':noVision?'未取得圖片模型':state.connected?'登入 ChatGPT':'連接 Codex');
    setText($('connection-status'),!native?PREVIEW_NOTICE:state.connecting?'正在確認本機 Codex、ChatGPT 帳戶與圖片模型…':accountLabel(state.account));
    setText($('model-name'),modelLabel(state.model));
    const balanceText=state.cloud3d.balance!=null?' · 餘額 '+state.cloud3d.balance+' 點':'';
    setText($('tripo-status'),!native?PREVIEW_NOTICE:cloud3dTesting?'正在測試 Tripo3D 連線與餘額…':cloudReady?'Tripo3D 已就緒'+balanceText:'尚未設定 Tripo3D API Key');
    $('tripo-api-key').disabled=!native||disabled;
    $('tripo-save').disabled=!native||disabled;
    $('tripo-test').disabled=!native||disabled||!cloudReady||cloud3dTesting;
    $('tripo-clear').disabled=!native||disabled||!cloudReady;
    $('connect-button').textContent=state.connected?'重新連接':'連接';
    $('generate').hidden=anyBusy||!native;
    $('editLocal').hidden=native||isParam;
    if($('generate').dataset.family!==family){
      $('generate').dataset.family=family;
      $('generate').lastChild.textContent=isCloud?'雲端 3D 生成（Tripo3D）':isParam?'AI 讀圖估參數':'建立模型';
      $('generate').classList.toggle('primary',!isParam);
      $('generate').classList.toggle('secondary',isParam);
    }
    $('browser-banner').textContent=isCloud?'雲端 3D（Tripo3D）需在 SketchUp 中開啟並設定 API Key。':isParam?'本機生成不送圖。AI 讀圖需在 SketchUp 中使用。':'離線模式可編輯範例及 JSON 模型。使用 Codex 建模需在 SketchUp 中開啟。';
    $('editLocal').disabled=disabled;
    $('editLocalLabel').textContent=current?'調整零件':'載入範例模型';
    $('renameVersion').disabled=!current||disabled;
    $('removeVersion').disabled=!current||disabled||canvas.history.entries.length<2;
    $('rotate90').disabled=!current||disabled;
    $('timeline').replaceChildren();
    if(!log.length){
      const trail=canvas.history.list.slice(0,4);
      if(!trail.length){
        const empty=document.createElement('p');empty.textContent='開始建模後，這裡會顯示對話與處理結果。';$('timeline').append(empty);
      }
      for(const entry of trail){
        const label=document.createElement('b'),title=document.createElement('span'),node=document.createElement('button');
        label.textContent='V'+String(entry.seq).padStart(2,'0');title.textContent=entry.title;
        node.append(label,title);node.onclick=()=>canvas.tab('versions');$('timeline').append(node);
      }
      if(current){
        const hint=document.createElement('p');hint.textContent='點選模型上的零件，試著調整顏色或尺寸。每次套用都會保留前一版。';$('timeline').append(hint);
      }
    }
    if(isCloud){
      $('generate').disabled=disabled||!native||!cloudReady||!!previous||state.images.length===0;
      $('generate').title=!native?PREVIEW_NOTICE:!cloudReady?'請先在右上角設定 Tripo3D API Key':state.images.length===0?'請先加入 1 至 4 張家具參考圖':'送出圖片至 Tripo3D 雲端生成原生分件模型';
    }else{
      $('generate').disabled=disabled||!native||!ready;
      $('generate').title=!native?PREVIEW_NOTICE:!ready?'請按右上角連接 Codex 並完成登入':'送出建模要求 (Ctrl + Enter)';
    }
    $('detailBrief').disabled=disabled;
    $('cancel').hidden=!anyBusy;
    $('actions').hidden=!native;
    $('skpCopy').hidden=!native||!!host||!acceptedHere||current!==acceptedHere.entry;
    $('skpCopy').disabled=disabled||$('skpCopy').hidden;
    $('send').hidden=can;
    $('accept').hidden=!can;
    $('send').disabled=disabled||!native||!current||can;
    $('accept').disabled=disabled||!can;
    const diagnostic=fitRecord?.type==='advise'&&fitRecord.version===current&&!fitRecord.pass ||
      current?.title.startsWith('診斷模型 · ');
    $('accept').textContent=diagnostic?'保留診斷模型':'接受模型';
    $('discard').hidden=!host;
    $('discard').disabled=disabled||!native||!host?.can_accept;
    $('discard').title=can?'只捨棄目前 SketchUp 候選':'捨棄 SketchUp 內的其他候選，保留本機版本';
    $('fit-button').disabled=disabled||!can;
    $('capture-button').disabled=disabled||!native||state.images.length>=MAX_IMAGES;
    $('dimensions-button').disabled=disabled||!current;
    $('login-button').disabled=!native||disabled||!state.connected||!!state.account;
    for(const id of ['connect-button','browse-button','codex-executable'])$(id).disabled=!native||disabled;
    for(const id of ['newProject','openProject','saveProject','importRecipe','sample','fromPhoto','imageFiles','title','brief'])$(id).disabled=disabled;
    $('addImage').disabled=disabled||references.full();
    for(const input of canvas.inputs)input.disabled=disabled;
    for(const b of document.querySelectorAll('#editor button,#versions button,.remove-attachment,.drop,.view-role,#parts .part-check,#materialBatch input,#materialBatch button'))b.disabled=disabled;
    $('exportRecipe').disabled=disabled||!current;
    $('origin').title=can?(host.recipe_note||'SketchUp 候選模型'):host?'另有 SketchUp 候選。此版本尚未送出。':'';
    if(native&&!anyBusy&&!state.connecting&&!pendingAction){
      activity(isCloud?(!cloudReady?'請先設定 Tripo3D API Key，不需先連接 Codex。':!state.images.length?'請加入 1 至 4 張家具圖片，再按「雲端 3D 生成（Tripo3D）」。':'已就緒：將送出 '+state.images.length+' 張參考圖至 Tripo3D 生成原生拆件模型。'):isParam&&ready?'AI 只讀取圖片、文字與尺寸。回傳後在畫布生成，不會改動場景。':noVision?'已登入 ChatGPT，尚未取得可讀取圖片的模型。請重新連接 Codex。':!ready?'請按右上角連接 Codex，使用既有的 ChatGPT 登入。':can?'修改時會一併送出候選資料及目前的 SketchUp 視圖。':host?'畫布與候選不同。新建模將取代未接受的 SketchUp 候選。':'將以參考圖、建模要求和已知尺寸建立新模型。');
    }
  }
  function applyState(data){
    if(!data||typeof data!=='object')return;
    const wasReady=!!(state.connected&&state.account&&state.model);
    for(const k of ['connected','connecting','model','account'])if(Object.hasOwn(data,k))state[k]=data[k];
    if(typeof data.busy==='boolean'){
      hostBusy=data.busy;
      state.busy=hostBusy;
      if(!hostBusy){job=false;$('cancel').disabled=false}
    }
    if(data.cloud3d&&typeof data.cloud3d==='object'){
      if(Object.hasOwn(data.cloud3d,'pending'))state.cloud3d.pending=data.cloud3d.pending;
      if(Object.hasOwn(data.cloud3d,'configured'))state.cloud3d.configured=!!data.cloud3d.configured;
      if(Object.hasOwn(data.cloud3d,'provider')&&data.cloud3d.provider)state.cloud3d.provider=data.cloud3d.provider;
      if(Object.hasOwn(data.cloud3d,'balance'))state.cloud3d.balance=data.cloud3d.balance;
      if(typeof data.cloud3d.busy==='boolean'){
        state.cloud3d.busy=data.cloud3d.busy;
        if(!state.cloud3d.busy)$('cancel').disabled=false;
      }
    }
    if(typeof data.executable==='string'&&data.executable)els.codexExecutable.value=data.executable;
    if(data.preview)updatePreview(data.preview);
    syncControls();
    if(data.message)activity(data.message);
    if(!wasReady&&state.connected&&state.account&&state.model&&$('settings').open) $('settings').close();
  }
  function getDimensions() {
    var values = {};
    [["width", els.width], ["depth", els.depth], ["height", els.height]].forEach(function (pair) {
      var raw = pair[1].value.trim();
      if (!raw) { return; }
      var value = Number((Number(raw)*unitFactor).toFixed(8));
      if (!isFinite(value) || value < 1 || value > 10000) {
        throw new Error("尺寸請填入 1 至 10,000 mm 的數字。");
      }
      values[pair[0]] = value;
    });
    return values;
  }

  // Sizes filled in from the example describe the example, never a photographed piece.
  let sampleSizes={},sampleTitle=null;
  function fillSizes(values){
    ['width','depth','height'].forEach((k,i)=>{canvas.inputs[i].value=values?.[k]==null?'':Number((values[k]/unitFactor).toFixed(8))});
    sampleSizes={};
    if(canvas.history.current?.recipe.name===(sampleTitle??=CanvasSample().name)){
      const model=measured();
      for(const k of dimNames)if(Math.abs(values?.[k]-model[k])<.00001)sampleSizes[k]=model[k];
    }
    mirrorDimensions();
  }
  function dropSample(){
    if($('brief').value===demoBrief)$('brief').value='';
    dimNames.forEach((k,i)=>{
      if(Math.abs(canvas.inputs[i].valueAsNumber*unitFactor-sampleSizes[k])<.00001)canvas.inputs[i].value='';
    });
    sampleSizes={};mirrorDimensions();
  }
  function measured(){
    const values=canvas.viewport.getDimensions();
    return Object.fromEntries(['width','depth','height'].map((k,i)=>[k,Math.round(values[i]*1000)/1000]));
  }
  function updatePreview(data){
    if(!native)return;
    if(data?.state==='accepted'&&data.recipe){
      if(matches()&&(!host.root_pid||data.root_pid===host.root_pid)){
        canvas.acknowledge();
        acceptedHere=data.root_pid?{entry:canvas.history.current,pid:String(data.root_pid)}:null;
      }
      else if(canvas.history.pending)canvas.unlink();
      host=null;hostSignature=null;syncControls();return;
    }
    if(!data||!data.recipe||data.state!=='preview'){
      if(canvas.history.pending)canvas.unlink();
      host=null;hostSignature=null;
      if(data?.message)toast(data.message,true);
      syncControls();return;
    }
    try{
      const validated=CanvasData.validate(data.recipe,data.root_transform);
      const sig=signature(validated),prev=host;
      const same=prev&&prev.root_pid===data.root_pid&&sig===hostSignature;
      const linked=!!canvas.history.pending;
      host={...data,...validated};hostSignature=sig;acceptedHere=null;
      // Repeated notifications, including document revision events, never re-link a browsed version.
      if(same){
        if(linked&&canvas.history.permitted!==!!data.can_accept)canvas.bind(!!data.can_accept);
        syncControls();return;
      }
      if(!linked&&(prev||!followHost||canvas.history.current)&&!job&&!state.busy&&pendingAction!=='apply_recipe'){
        syncControls();return;
      }
      if(pendingAction==='apply_recipe'&&canvas.history.current&&signature(canvas.history.current)===sig){
        canvas.bind(!!data.can_accept);
      }else{
        const title=pendingAction==='apply_dimensions'?'調整整體尺寸':job||state.busy?'Codex · '+data.recipe.name:'SketchUp · '+data.recipe.name;
        canvas.add({...validated,can_accept:!!data.can_accept,title,elapsed:data.elapsed},job||state.busy?'ai':'host');
      }
      followHost=true;fillSizes({... (data.dimensions_mm||data.bounds||measured()),...data.target_dimensions});
      setMode('photo');syncControls();
    }catch(err){host=null;hostSignature=null;canvas.unlink();reportError(err,true)}
  }
  function appendMessage(role,text,meta){
    const item={role,text:cleanText(text,12000)};
    const wrapper=document.createElement('div');wrapper.className='chat-message '+role;
    const content=document.createElement('span');content.className='chat-text';content.textContent=item.text;wrapper.append(content);
    if(meta){const note=document.createElement('small');note.className='chat-meta';note.textContent=meta;note.style.display='block';wrapper.append(note)}
    $('messages').append(wrapper);log.push(item);
    if(log.length>160){log.shift();$('messages').firstElementChild?.remove()}
    const parent=$('messages').parentElement;parent.scrollTop=parent.scrollHeight;
    return {item,content};
  }
  function onChatDelta(text){
    if(!text)return;
    if(!activeReply)activeReply=appendMessage('assistant','');
    activeReply.item.text=cleanText(activeReply.item.text+text,12000);
    activeReply.content.textContent=activeReply.item.text;
  }
  function onChatDone(data){
    if(data.text){
      if(!activeReply)appendMessage(lastChatOrigin,data.text);
      else{activeReply.item.text=cleanText(data.text,12000);activeReply.content.textContent=activeReply.item.text}
      markDirty();
    }
    activeReply=null;lastChatOrigin='assistant';syncControls();
  }
  function reportError(error, inChat) {
    var message = errorText(error);
    if (lastError.message === message && Date.now() - lastError.time < 1200) { return; }
    lastError = { message: message, time: Date.now() };
    if (inChat && message !== PREVIEW_NOTICE) { appendMessage("error", message); }
    activity(message === PREVIEW_NOTICE ? "" : "操作未完成，請查看提示。");
    toast(message, message !== PREVIEW_NOTICE);
    syncControls();
    if($('settings').open)$('connection-status').textContent=message;
  }

  function readFile(file) {
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onload = function () { resolve(reader.result); };
      reader.onerror = function () { reject(new Error("無法讀取圖片，請重新選擇。")); };
      reader.readAsDataURL(file);
    });
  }
  function loadImage(url) {
    return new Promise(function (resolve, reject) {
      var img = new Image();
      img.onload = function () { resolve(img); };
      img.onerror = function () { reject(new Error("圖片無法解碼，請改用 PNG 或 JPG。")); };
      img.src = url;
    });
  }
  function safeDataUrl(value) {
    return typeof value === "string" && /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=\s]+$/.test(value) ? value : null;
  }
  function downsizeImage(file) {
    if (file.size > MAX_FILE_BYTES) { return Promise.reject(new Error(file.name + " 超過 8 MB，請先縮小圖片。")); }
    if (!/^image\/(png|jpeg|webp)$/.test(file.type)) { return Promise.reject(new Error("支援 PNG、JPG、WebP 圖片。")); }
    let raw;
    return readFile(file).then(url=>{raw=url;return loadImage(url)}).then(function (img) {
      if (!img.naturalWidth || !img.naturalHeight) { throw new Error("圖片尺寸無效。"); }
      if(Math.max(img.naturalWidth,img.naturalHeight)<=3200 && raw.length<=MAX_IMAGE_BASE64 && ['image/png','image/webp'].includes(file.type) && document.querySelector('[data-tab=calibration]').classList.contains('on')){
        return {name:file.name,mime:file.type,data:raw.split(',')[1],url:raw};
      }
      var scale = Math.min(1, MAX_IMAGE_EDGE / Math.max(img.naturalWidth, img.naturalHeight));
      var canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
      var context = canvas.getContext("2d");
      if (!context) { throw new Error("無法處理圖片，請重新開啟面板。"); }
      context.drawImage(img, 0, 0, canvas.width, canvas.height);
      var mime = file.type === "image/jpeg" ? "image/jpeg" : "image/png";
      var encoded = canvas.toDataURL(mime, 0.88);
      if (encoded.length > MAX_IMAGE_BASE64) {
        context.globalCompositeOperation = "destination-over";
        context.fillStyle = "#ffffff";
        context.fillRect(0, 0, canvas.width, canvas.height);
        context.globalCompositeOperation = "source-over";
        mime = "image/jpeg";
        encoded = canvas.toDataURL(mime, 0.82);
      }
      if (encoded.length > MAX_IMAGE_BASE64) { encoded = canvas.toDataURL("image/jpeg", 0.65); mime = "image/jpeg"; }
      if (encoded.length > MAX_IMAGE_BASE64) { throw new Error("壓縮後圖片仍過大，請先裁切需要的家具範圍。"); }
      var baseName = file.name.replace(/\.[^.]*$/, "") || "reference";
      return { id: "image-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 7), name: baseName + (mime === "image/jpeg" ? ".jpg" : ".png"), mime: mime, data: encoded.split(",")[1], url: encoded };
    });
  }

  function setMode(mode){
    sourceMode=mode;
    $('sample').classList.toggle('on',mode==='sample');
    $('fromPhoto').classList.toggle('on',mode==='photo');
    $('sampleInfo').hidden=!!$('family').value||mode!=='sample';
    $('photoInfo').hidden=!!$('family').value||mode!=='photo';
    $('sourceType').textContent=mode==='sample'?'本機':'最多 4 張';
  }
  function renderAttachments(){
    references.render();fitList();
    syncControls();
  }
  function addFiles(files,fromHost=false,card=null){
    const list=Array.from(files||[]);
    if(!list.length)return;
    if(list.some(f=>!/^image\/(png|jpeg|webp)$/.test(f.type))){toast('支援 PNG、JPG、WebP 圖片。',true);return}
    if(!fromHost&&(state.busy||state.cloud3d.busy||state.connecting||pendingAction)){toast('請先等候目前工作完成');return}
    batches++;
    state.imageBusy=true;syncControls();
    imageQueue=imageQueue.then(async()=>{
      for(const file of list){
        if(state.images.length>=MAX_IMAGES&&!card?.replace)throw Error('最多加入 4 張參考圖。');
        const image=await downsizeImage(file);
        if(!references.put(cleanImage(image),card))throw Error('最多加入 4 張參考圖。');
        dropSample();
        setMode('photo');markDirty();
      }
    }).catch(err=>toast(errorText(err),true)).finally(()=>{state.imageBusy=--batches>0;$('imageFiles').value='';renderAttachments()});
  }
  // A card takes one picture; the side panel may add several at once.
  function pickImages(card=null){
    for(const other of references.cards)if(other!==card)other.replace=false;
    pickedCard=card;$('imageFiles').multiple=!card;$('imageFiles').value='';$('imageFiles').click();
  }
  function receiveAttachment(data){
    const url=imageFromResult(data);
    if(!url||url.length>MAX_FILE_BYTES*4/3+60)return toast('視圖檔案過大或格式錯誤',true);
    try{
      const bytes=Uint8Array.from(atob(url.split(',')[1]),c=>c.charCodeAt(0));
      addFiles([new File([bytes],data.name||'SketchUp.png',{type:url.slice(5,url.indexOf(';'))})],true);
    }catch(_){toast('無法加入視圖',true)}
  }
  function imageFromResult(result) {
    if (!result) { return null; }
    if (typeof result === "string") { return safeDataUrl(result); }
    if (result.image && typeof result.image === "object") { return imageFromResult(result.image); }
    if (result.image && typeof result.image === "string") { return safeDataUrl(result.image); }
    if (result.dataUrl || result.data_url) { return safeDataUrl(result.dataUrl || result.data_url); }
    if (typeof result.data === "string") {
      if (safeDataUrl(result.data)) { return result.data; }
      return safeDataUrl("data:" + (result.mime || "image/png") + ";base64," + result.data);
    }
    return null;
  }

  function sendCloud3d() {
    if (!nativeAvailable()) { toast(PREVIEW_NOTICE); return; }
    if (locked()) { return; }
    if (!state.cloud3d.configured) { toast("請先在右上角設定 Tripo3D API Key。"); return; }
    if (state.cloud3d.pending) { toast("請先查回上次的雲端任務。"); return; }
    if (!state.images.length) { toast("請先加入 1 至 4 張家具參考圖片。"); return; }
    dropSample();
    var dimensions;
    try { dimensions = getDimensions(); } catch (error) { toast(errorText(error), true); return; }
    var name = $('title').value.trim() || '雲端 3D 家具';
    var faceLimit = Number($('cloudFaceLimit').value) || 50000;
    var includePbr = $('cloudPbr').checked;
    var meta = [state.images.length + " 張參考圖", "面數上限 " + faceLimit.toLocaleString('en-US')];
    if (includePbr) { meta.push("含 PBR 貼圖"); }
    if (dimensions.width) { meta.push("W " + dimensions.width + " mm"); }
    if (dimensions.depth) { meta.push("D " + dimensions.depth + " mm"); }
    if (dimensions.height) { meta.push("H " + dimensions.height + " mm"); }
    cloudTargets=dimensions;
    const axis=['height','width','depth'].find(k=>dimensions[k]);
    if(axis && $('uniformFit').checked){
      dimensions={[axis]:dimensions[axis]};
      meta.push('等比定尺');
    }
    appendMessage("user", "雲端 3D 生成（Tripo3D）· " + name, meta.join(" · "));
    state.cloud3d.busy = true;
    markDirty();
    $('jobProgress').hidden = false;
    setText($('jobProgress'), '準備上傳圖片至 Tripo3D…  0%  (0 秒)');
    activity("正在送出圖片至 Tripo3D 雲端建模…");
    syncControls();
    request("cloud3d_generate", {
      images: state.images.map(cleanImage),
      dimensions: dimensions,
      name: name,
      face_limit: faceLimit,
      include_pbr_textures: includePbr
    }).then(function (result) {
      if (result && result.started === false) {
        state.cloud3d.busy = false;
        $('cancel').disabled = false;
        syncControls();
      }
    }).catch(function (error) {
      if (error.initiationFailed) {
        state.cloud3d.busy = false;
        $('cancel').disabled = false;
        syncControls();
      }
      reportError(error, true);
    });
  }

  function sendPrompt() {
    if ($('family').value === 'cloud3d') { sendCloud3d(); return; }
    if (!nativeAvailable()) { toast(PREVIEW_NOTICE); return; }
    if (locked()) { return; }
    if (!state.connected || !state.account) { toast("請先連接 Codex 並登入 ChatGPT，再傳送建模要求。"); return; }
    if (!state.model) { toast("尚未取得可用 AI 模型，請稍候或重新連接。"); return; }
    if (state.images.length && !$('family').value && !matches()) { dropSample(); }
    var prompt = els.promptInput.value.trim();
    if (!prompt && !state.images.length) { toast("請先貼入參考圖，或描述你想建立的家具。"); els.promptInput.focus(); return; }
    var dimensions;
    try { dimensions = getDimensions(); } catch (error) { toast(errorText(error), true); return; }
    if (!prompt) { prompt = "請依參考圖片建立家具草模，先確認整體比例與零件關係。"; }
    const family=$('family').value;
    if(family&&Object.values(dimensions).some(v=>v<100||v>5000))return toast('參數模型支援 100 至 5,000 mm。請先確認單位。',true);
    if(family&&!state.images.length)return toast('請加入參考圖，或按「本機生成新版本」。',true);
    var meta = [];
    if (state.images.length) { meta.push(state.images.length + " 張參考圖"); }
    if (dimensions.width) { meta.push("W " + dimensions.width + " mm"); }
    if (dimensions.depth) { meta.push("D " + dimensions.depth + " mm"); }
    if (dimensions.height) { meta.push("H " + dimensions.height + " mm"); }
    appendMessage("user", prompt, meta.join(" · "));
    activeReply = null;
    lastChatOrigin = "assistant";
    state.busy = true;
    job=true;markDirty();updateMeter({phase:'準備請求'});
    
    activity("正在送出參考與建模要求…");
    syncControls();
    request("send", { canvas_context: !family&&matches(), ...(family?{family,detail:$("detail").value}:matches()?intent():{}), prompt: prompt, images: state.images.map(cleanImage), dimensions: dimensions }).then(function (result) {
      if (result && result.preview) { updatePreview(result.preview); }
      if (result && result.started === false && !hostBusy) { state.busy = false; job=false; syncControls(); }
    }).catch(function (error) {
      // Undo only the optimistic send lock when startup definitely failed.
      // A timeout is an unknown outcome; unrelated errors must not unlock CAD.
      if (error.initiationFailed && !hostBusy) { state.busy = false; job=false; syncControls(); }
      reportError(error, true);
    });
  }
  function receive(message) {
    if (typeof message === "string") {
      try { message = JSON.parse(message); } catch (error) { return; }
    }
    if (!message || typeof message !== "object") { return; }
    if (message.id && pending[message.id]) {
      var item = pending[message.id];
      clearTimeout(item.timer);
      delete pending[message.id];
      if (message.ok === false) {
        var failure = new Error(errorText(message.error));
        failure.initiationFailed = ["send","cloud3d_generate","cloud3d_resume"].includes(item.action);
        item.reject(failure);
      } else { item.resolve(message.result || {}); }
    }
    var data = message.data || {};
    switch (message.event) {
      case "state": applyState(data); break;
      case "advice": settleAdviser(data);break;
      case "progress": updateMeter(data); break;
      case "cloud3d_key_result":
        cloud3dTesting = false;
        if (data.ok) {
          if (data.balance != null) state.cloud3d.balance = data.balance;
          toast('Tripo3D 連線成功' + (data.balance != null ? ' · 餘額 ' + data.balance + ' 點' : '') + (data.frozen ? '（凍結 ' + data.frozen + ' 點）' : ''));
        } else {
          toast('Tripo3D 測試失敗：' + errorText(data.error || '請確認 API Key 是否正確。'), true);
        }
        syncControls();
        break;
      case "cloud3d_progress":
        if (state.cloud3d.busy) {
          var pct = Math.max(0, Math.min(100, Math.round(Number(data.progress) || 0)));
          var elapsed = Math.max(0, Math.round(Number(data.elapsed) || 0));
          $('jobProgress').hidden = false;
          setText($('jobProgress'), (data.message || data.stage || '雲端處理中') + '  ' + pct + '%  (' + elapsed + ' 秒)');
          activity((data.message || '雲端處理中') + ' (' + pct + '%)');
        }
        break;
      case "cloud3d_done":
        state.cloud3d.busy = false;
        $('cancel').disabled = false;
        try {
          const clean = CanvasData.validate(data.recipe);
          followHost = false;
          const entry = canvas.add({ ...clean, title: 'Tripo3D · ' + clean.recipe.name,
            // A resumed task only knows the time since it was picked up again.
            elapsed: data.resumed ? undefined : data.elapsed }, 'cloud3d');
          if(cloudTargets)inspection.setTarget(entry,cloudTargets);
          cloudTargets=null;
          fillSizes(measured()); setMode('photo');
          const stats = data.stats || {};
          const partCount = stats.part_count ?? clean.recipe.parts.length;
          const slotCount = stats.material_group_count ?? new Set(clean.recipe.parts.map(p => p.material_group).filter(Boolean)).size;
          let summary = 'V' + String(entry.seq).padStart(2, '0') + ' 雲端 3D 生成完成：' + partCount + ' 個分件' +
            (slotCount ? ' · ' + slotCount + ' 個材質槽' : '') +
            (stats.total_triangles ? ' · ' + Number(stats.total_triangles).toLocaleString('en-US') + ' 面' : '') +
            (data.elapsed != null ? '（' + Math.round(Number(data.elapsed)) + ' 秒）' : '');
          const scales=stats.scale_factors;
          if(scales?.length===3)summary+=' · 三軸縮放差 '+((Math.max(...scales)/Math.min(...scales)-1)*100).toFixed(1)+'%';
          appendMessage('system', summary + (stats.aspect_ratio_warning ? '\n' + stats.aspect_ratio_warning : ''));
          toast(summary + '。可按「自動整理」核對方向、腳端與材質。');
          if(native && data.task_ids?.generation){
            request('cloud3d_received',{task_id:data.task_ids.generation})
              .then(result=>applyState({cloud3d:result}))
              .catch(()=>toast('模型已載入，請核對原任務紀錄。',true));
          }
        } catch (err) {
          reportError(err, true);
        }
        syncControls();
        break;
      case "cloud3d_error":
        state.cloud3d.busy = false;
        $('cancel').disabled = false;
        syncControls();
        reportError(data.message || data, true);
        break;
      case "parameters":
        if(native&&job&&state.busy&&data.parameters?.family===$('family').value){
          try{buildDesign(data.parameters,'AI 讀圖',data.elapsed)}catch(e){reportError(e,true)}
        }
        break;
      case "chat_delta": onChatDelta(data.text); break;
      case "chat_done": onChatDone(data); break;
      case "error": reportError(data.message || data, true); break;
      case "recoverable": recoverDraft(data); break;
      case "preview": updatePreview(data); break;
      case "activity": activity(data.message); break;
      case "attachment": receiveAttachment(data); break;
      case "login":
        
        toast( "請在系統瀏覽器完成 ChatGPT 登入，再回到此面板。若瀏覽器未開啟，請再次按下登入。");
        activity("等待瀏覽器登入完成…");
        break;
      default: break;
    }
  }


  async function recoverDraft(data){
    if(!native||locked()||(!data.recipe&&!data.parameters))return;
    const before=canvas.history.current,serial=operation;
    const ok=await dialog('找回中斷前的完整配方','Codex 回傳了可讀取的模型，但連線在完成確認前中斷。繼續會將配方加入本機版本，方便比對。不會寫入 SketchUp 或重新送出。',true);
    if(!ok||locked()||serial!==operation||canvas.history.current!==before)return;
    try{
      if(data.parameters)return buildDesign(data.parameters,'中斷草稿',data.elapsed);
      const clean=CanvasData.validate(data.recipe);
      followHost=false;
      canvas.add({...clean,elapsed:data.elapsed,title:'中斷草稿 · '+clean.recipe.name});
      fillSizes(measured());setMode('photo');syncControls();
      if(data.note)appendMessage('assistant',data.note);
      toast('已找回本機草稿，請先核對模型。');
    }catch(e){reportError(e,false)}
  }
  function dialog(title,description,ask=false,url=null){
    const box=$('modal'),body=$('dialogBody');
    if(box.open)return Promise.resolve(false);
    const h=document.createElement('h3'),p=document.createElement('p');
    h.textContent=title;p.textContent=description;body.replaceChildren(h,p);
    if(url){const img=new Image();img.alt=title;img.src=url;body.append(img)}
    $('no').hidden=!ask;$('yes').textContent=ask?'繼續':'關閉';
    box.returnValue='';box.showModal();
    // The close event is queued. A fast second dialog must never resolve
    // from the previous form's delayed close notification.
    return new Promise(resolve=>{
      function finish(ok){
        box.removeEventListener('submit',submit);
        box.removeEventListener('cancel',cancel);
        box.removeEventListener('close',closed);
        resolve(ok);
      }
      function submit(event){
        event.preventDefault();
        const result=event.submitter?.value||'cancel';
        box.close(result);finish(result==='ok');
      }
      function cancel(event){event.preventDefault();box.close('cancel');finish(false)}
      function closed(){if(!box.open)finish(box.returnValue==='ok')}
      box.addEventListener('submit',submit);
      box.addEventListener('cancel',cancel);
      box.addEventListener('close',closed);
    });
  }
  function warnUnsaved(){
    return !dirty||dialog('尚有未儲存的變更','繼續會替換目前畫布。若要保留內容，請先取消並儲存。SketchUp 中的模型會保留。',true);
  }
  const intent=()=>({expected_root_pid:host?.root_pid==null?undefined:String(host.root_pid),expected_transform:host?.root_transform||undefined});
  async function action(name,payload={},handler=null){
    if(!native||locked())return;
    pendingAction=name;syncControls();
    try{
      const serial=operation;
      const result=await request(name,payload);
      if(serial!==operation)return;
      if(result.state&&typeof result.state==='object')applyState(result.state);
      if(result.preview)updatePreview(result.preview);
      else if(['apply_recipe','apply_dimensions','accept','discard','get_recipe'].includes(name)&&typeof result.state==='string')updatePreview(result);
      if(handler)await handler(result);
    }catch(err){reportError(err,false)}
    finally{pendingAction='';syncControls()}
  }
  function workspace(){
    return CanvasData.workspace({format:'autosad-model-canvas',version:1,title:$('title').value.trim()||'未命名專案',
      ...canvas.snapshot(),nodes:references.nodes(canvas.board.snapshot().nodes),brief:$('brief').value,dimensions:getDimensions(),images:state.images.map(cleanImage),
      messages:log.filter(x=>x.role!=='error').map(({role,text})=>({role,text:cleanText(text,12000)}))});
  }
  function download(filename,obj){
    const anchor=document.createElement('a');
    anchor.download=filename.replace(/[\\/:*?"<>|\x00-\x1f]/g,'_');
    anchor.href=URL.createObjectURL(new Blob([JSON.stringify(obj)],{type:'application/json;charset=utf-8'}));
    document.body.append(anchor);anchor.click();anchor.remove();setTimeout(()=>URL.revokeObjectURL(anchor.href),30000);
  }
  // Meshes are deduplicated and compressed for both the download and the bridge.
  async function storedForm(doc){
    if(window.WorkspacePack){
      pendingAction='pack';syncControls();
      try{return await WorkspacePack.pack(doc)}finally{pendingAction='';syncControls()}
    }
    if(new Blob([JSON.stringify(doc)]).size>24*1024*1024)throw Error('畫布超過 24 MB，請減少圖片或版本。');
    return doc;
  }
  async function save(){
    if(locked())return;
    try{
      const doc=await storedForm(workspace());
      if(native)await action('save_workspace',{workspace:doc},r=>{
        if(r.saved){markDirty(false);toast('已儲存 '+r.name)}
      });
      else{download(doc.title.slice(0,80)+'.autosad.json',doc);markDirty(false);toast('已匯出畫布 JSON')}
    }catch(e){reportError(e,false)}
  }
  const expanded=async raw=>window.WorkspacePack?WorkspacePack.unpack(raw):raw;
  async function restore(raw){
    // Validate every snapshot and decode every image before touching the open project.
    const doc=CanvasData.workspace(await expanded(raw));
    await Promise.all(doc.images.map(image=>loadImage(uri(image))));
    clearFit();shapeForm(null);canvas.restore(doc);operation++;followHost=false;
    if(canvas.history.current)inspection.setTarget(canvas.history.current,doc.dimensions);
    $('title').value=doc.title;$('brief').value=doc.brief;fillSizes(doc.dimensions);
    references.set(doc.images,AutosadBoard.readBoard(doc.nodes,doc.view).nodes);log=[];activeReply=null;$('messages').replaceChildren();
    doc.messages.forEach(m=>appendMessage(m.role,m.text));
    setMode('photo');renderAttachments();canvas.tab('create');markDirty(false);
    toast('已開啟畫布。SketchUp 模型未變更。');
  }
  function chooseFile(intent){fileIntent=intent;$('jsonFile').value='';$('jsonFile').click()}
  async function open(){
    if(locked()||!await warnUnsaved())return;
    if(native)await action('open_workspace',{},r=>{if(!r.cancelled&&r.workspace)return restore(r.workspace)});
    else chooseFile('workspace');
  }
  async function readJson(){
    const file=$('jsonFile').files[0];if(!file||locked())return;
    pendingAction='read';syncControls();
    try{
      if(file.size>24*1024*1024)throw Error('檔案超過 24 MB');
      const data=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer()));
      if(fileIntent==='workspace')await restore(data);
      else{
        const model=await expanded(data);
        const clean=data?.parts?CanvasData.validate(data):CanvasData.validate(model?.recipe,model?.root_transform);
        canvas.add({...clean,title:'匯入 · '+clean.recipe.name});
        fillSizes(measured());setMode('photo');toast('已在畫布加入 '+clean.recipe.name);
      }
    }catch(e){reportError(e,false)}
    finally{pendingAction='';syncControls()}
  }
  function reset(){
    clearFit();shapeForm(null);operation++;followHost=false;canvas.clear();canvas.tab('create');if(window.innerWidth<=1000)document.querySelector('aside').hidden=true;activeReply=null;log=[];$('messages').replaceChildren();
    references.set([],AutosadBoard.defaults());renderAttachments();$('title').value='未命名專案';$('brief').value='';fillSizes({});
    setMode('photo');markDirty(false);syncControls();
  }
  const demoBrief='實木框架搭配圓角軟墊，扶手、坐墊與椅背分件，保留可調整的支撐結構。';
  function demo(){
    if(locked())return;
    try{
      shapeForm(null);
      const recipe=CanvasSample();
      if(sourceMode!=='sample'||!canvas.history.current||signature(canvas.history.current)!==signature(CanvasData.validate(recipe))){
        canvas.add({recipe,title:'範例 · '+recipe.name},'example');
      }
      $('sampleName').textContent=recipe.name;
      setMode('sample');fillSizes(measured());
      if(!$('brief').value.trim())$('brief').value=demoBrief;
      canvas.viewport.setView('isometric');syncControls();
    }catch(e){reportError(e,false)}
  }
  function resize(){
    if(locked()||!canvas.history.current)return;
    try{
      const dims=getDimensions(),e=canvas.history.current;
      if(!Object.keys(dims).length)throw Error('請填寫至少一個目標尺寸。');
      const actual=matches()&&host.dimensions_mm||measured();
      for(const k of Object.keys(dims))if(dims[k]===actual[k])delete dims[k];
      if(!Object.keys(dims).length)return toast('目前尺寸與輸入相同。');
      if(matches())return action('apply_dimensions',{...dims,...intent()});
      const resized=CanvasData.resize(e.recipe,e.root_transform,dims);
      canvas.add({...resized,title:'調整整體尺寸'});
      fillSizes(measured());toast('已依外框尺寸建立新版本');
    }catch(e){reportError(e,false)}
  }
  async function stage(){
    const entry=canvas.history.current;
    if(!entry||locked()||!native)return;
    if(host&&!await dialog('替換 SketchUp 候選','這會用目前版本替換尚未接受的候選。已接受的模型不受影響。',true))return;
    if(canvas.history.current!==entry||locked())return;
    try{
      const payload={recipe:entry.recipe,root_transform:entry.root_transform};
      if(entry.recipe.parts.some(p=>p.finish))payload.charts=WorkshopOps.charts(entry.recipe);
      await action('apply_recipe',payload);
    }catch(error){toast(error.message,true)}
  }
  function initialize(){
    native=nativeAvailable();
    canvas=AutosadCanvas.init({validate:CanvasData.validate,locked,changedModel:()=>fillSizes(measured()),dirty:markDirty,update:syncControls,notice:toast});
    references=ReferenceCards.init({board:canvas.board,uri,labels:viewLabels,locked,notice:toast,pick:pickImages,busy:()=>state.imageBusy,
      open:(image,src)=>dialog(image.name,'',false,src),dropped:(files,card)=>addFiles(files,false,card),
      changed:()=>{fitList();markDirty();syncControls();fitControls(locked(),canvas.history.current)}});
    inspection=Inspection.init({canvas,images:()=>state.images,load:item=>loadImage(uri(item)),locked,notice:toast,changed:()=>fillSizes(measured())});
    structureTools=StructureTools.init({canvas,locked,notice:toast,known:entry=>inspection.target(entry),dimensions:getDimensions,
      changed:(old,next,sizes)=>{
        followHost=false;
        inspection.setTarget(next,{...inspection.target(old),...sizes});
        fillSizes(measured());syncControls();
      }});
    cleanup=ModelCleanup.init({canvas,images:()=>state.images,load:item=>loadImage(uri(item)),uri,locked,notice:toast,
      changed:(old,next)=>{
        followHost=false;
        const dims=inspection.target(old);
        if(dims)inspection.setTarget(next,dims);
        fillSizes(measured());syncControls();
      }});
    shapeTools=ShapeTools.init({canvas,locked,notice:toast,changed:()=>fillSizes(measured()),
      images:()=>state.images,load:item=>loadImage(uri(item)),known:entry=>inspection.target(entry)});
    library=AssetLibrary.init({canvas,locked,notice:toast,request:native?request:null,download,dialog,
      changed:()=>{followHost=false;fillSizes(measured());setMode('photo');syncControls()}});
    window.StudioCanvas=Object.assign(canvas,{demo,hasHostCandidateMatch:matches,workspace});
    workshop=Workshop.init({canvas,locked,images:()=>state.images,load:item=>loadImage(uri(item)),dimensions:()=>{try{return getDimensions()}catch{return {}}},changed:(old,next)=>{
      followHost=false;
      const dims=inspection.target(old);if(dims)inspection.setTarget(next,dims);
      fillSizes(measured());syncControls();toast('曲木草稿已套用為 V'+next.seq+'。');
    }});
    workshop.sync();
    photoFit=PhotoFitPanel.init({canvas,locked,notice:toast,images:()=>state.images,load:item=>loadImage(uri(item)),
      dimensions:()=>{try{return getDimensions()}catch{return {}}},changed:(old,next)=>{
        followHost=false;
        const dims=inspection.target(old);if(dims)inspection.setTarget(next,dims);
        fillSizes(measured());syncControls();
      }});
    photoFit.sync();
    $('uniformFit').onchange=()=>setText($('scaleNote'),$('uniformFit').checked?
      '多個已知尺寸優先採用總高，再依序採用寬、深。其餘尺寸供對照。':'依各軸尺寸拉伸，可能改變腳徑、板厚與整體比例。');
    $('resumeTask').onclick=async()=>{
      if(locked()||!native||!state.cloud3d.pending?.task_id)return;
      cloudTargets=null;
      state.cloud3d.busy=true;
      setText($('jobProgress'),'正在查詢原任務，不重新生成…');
      syncControls();
      try{
        const reply=await request('cloud3d_resume',{});
        if(reply.started===false)state.cloud3d.busy=false;
      }catch(error){
        if(error.initiationFailed)state.cloud3d.busy=false;
        reportError(error,true);
      }finally{syncControls()}
    };
    $('forgetTask').onclick=async()=>{
      const previous=state.cloud3d.pending;
      if(!previous||locked()||!await dialog('清除本機恢復紀錄','請先核對 Tripo3D 的任務與用量。清除後無法從此處查回，不會取消雲端任務，重新生成可能再次扣點。',true))return;
      if(previous===state.cloud3d.pending)action('cloud3d_forget',{task_id:previous.task_id},r=>applyState({cloud3d:r}));
    };
    Object.assign(els,{toast:$('toast'),promptInput:$('brief'),width:canvas.inputs[0],depth:canvas.inputs[1],height:canvas.inputs[2],
      codexExecutable:$('codex-executable'),imageInput:$('imageFiles')});
    $('help').onclick=()=>dialog('畫布操作','在畫布空白處按右鍵可新增參考圖卡片，每張卡片放一張圖，最多 4 張。拖曳卡片標題移動位置，拖曳右下角調整大小。拖曳空白處或按住空白鍵平移，滾輪縮放畫布。V 選取、H 平移、F 顯示全部。\n\n在模型上拖曳旋轉，Shift 加拖曳平移，滾輪縮放，雙擊回到等角。點選零件後，以毫米修改外框及中心位置，每次套用都會新增版本。\n\n「套用尺寸」依世界軸縮放整件家具並保持底部高度。在 SketchUp 中，確認候選後按「接受模型」，再用 SketchUp 儲存 SKP。專案 JSON 可另存參考圖、文字與最近 40 版幾何。');
    $('account').onclick=()=>{syncControls();$('settings').showModal()};
    $('openTripoSettings').onclick=()=>{syncControls();$('settings').showModal();$('tripo-api-key').focus()};
    $('close-settings').onclick=()=>$('settings').close();
    $('tripo-save').onclick=()=>{
      if(!native||locked())return;
      const key=$('tripo-api-key').value.trim();
      if(!key){toast('請先輸入 Tripo3D API Key。',true);$('tripo-api-key').focus();return}
      action('cloud3d_save_settings',{api_key:key},r=>{
        $('tripo-api-key').value='';
        applyState({cloud3d:r});
        toast(r.configured?'已儲存 Tripo3D API Key 至本機偏好設定。':'金鑰未儲存。');
      });
    };
    $('tripo-clear').onclick=()=>{
      if(!native||locked())return;
      action('cloud3d_save_settings',{api_key:'',clear:true},r=>{
        $('tripo-api-key').value='';
        applyState({cloud3d:{...r,configured:false,balance:null}});
        toast('已清除本機 Tripo3D API Key。');
      });
    };
    $('tripo-test').onclick=()=>{
      if(!native||locked()||cloud3dTesting)return;
      cloud3dTesting=true;syncControls();
      request('cloud3d_test_key',{}).catch(error=>{cloud3dTesting=false;syncControls();reportError(error,false)});
    };
    $('browse-button').onclick=()=>action('browse_codex',{},r=>{if(r.executable)els.codexExecutable.value=r.executable});
    $('connect-button').onclick=()=>action('connect',{executable:els.codexExecutable.value.trim()},r=>{if(Object.hasOwn(r,'connected'))applyState(r)});
    $('login-button').onclick=()=>action('login',{},r=>{if(r.account)applyState({account:r.account})});
    $('title').oninput=$('brief').oninput=()=>markDirty();
    initFit();
    $('family').onchange=()=>changeFamily($('family').value);
    $('resetShape').onclick=()=>changeFamily($('family').value,true);
    $('buildParams').onclick=()=>{
      if(locked())return;
      try{buildDesign(localSettings(),'本機參數')}catch(e){toast(errorText(e),true)}
    };
    $('unit').onchange=()=>{
      const f=unitValue();
      for(const x of canvas.inputs){
        if(x.value)x.value=Number((x.valueAsNumber*unitFactor/f).toFixed(9));
        x.min=1/f;
      }
      const sh=$('seatHeight');if(sh.value)sh.value=Number((sh.valueAsNumber*unitFactor/f).toFixed(8));
      unitFactor=f;syncControls();
    };
    $('convertSmall').onclick=()=>{
      if(locked()||!smallDimensions())return;
      for(const x of canvas.inputs)if(x.value)x.value=Number((x.valueAsNumber*10).toFixed(7));
      markDirty();syncControls();toast('已將欄位換成毫米，尚未更動模型。');
    };
    canvas.inputs.forEach((input,i)=>input.oninput=()=>{delete sampleSizes[dimNames[i]];mirrorDimensions();markDirty();$('convertSmall').hidden=!smallDimensions()});
    $('newProject').onclick=async()=>{if(!locked()&&await warnUnsaved())reset()};
    $('saveProject').onclick=save;$('openProject').onclick=open;
    $('importRecipe').onclick=()=>chooseFile('recipe');$('jsonFile').onchange=readJson;
    $('exportRecipe').onclick=()=>{
      const e=canvas.history.current;if(!e)return;
      try{
        const recipe=e.root_transform?FurnitureGeometry.bakeRecipe(e.recipe,e.root_transform):e.recipe;
        const clean=CanvasData.validate(recipe).recipe;
        if(native)action('save_recipe',{recipe:clean},r=>{if(r.saved)toast('已匯出 '+r.name)});
        else download(recipe.name+'-v'+e.seq+'.json',clean);
      }catch(e){reportError(e,false)}
    };
    $('editLocal').onclick=()=>canvas.history.current?$('showParts').click():demo();
    $('renameVersion').onclick=()=>{
      const e=canvas.history.current;
      if(!e||locked())return;
      const result=dialog('重新命名版本','只會變更版本標題，模型和零件名稱維持原樣。',true);
      const field=document.createElement('input');field.value=e.title;field.maxLength=120;field.id='versionTitle';
      $('dialogBody').append(field);field.focus();field.select();
      field.onkeydown=ev=>{if(ev.key==='Enter'&&!ev.isComposing){ev.preventDefault();ev.stopPropagation();$('yes').click()}};
      result.then(ok=>{if(ok&&field.value.trim()&&e===canvas.history.current&&!locked()){
        e.title=field.value.trim();canvas.show();markDirty();
      }});
    };
    $('removeVersion').onclick=async()=>{
      const h=canvas.history,e=h.current;
      if(locked()||!e||h.entries.length<2||!await dialog('移除版本','從畫布移除「'+e.title+'」？SketchUp 中的物件會保留。',true))return;
      if(locked()||h.current!==e)return;
      h.entries.splice(h.index,1);h.activate(Math.min(h.index,h.entries.length-1));
      canvas.unlink();fillSizes(measured());markDirty();
    };
    $('sample').onclick=demo;
    $('fromPhoto').onclick=()=>pickImages();
    $('detailBrief').onclick=()=>{
      if(locked())return;
      const brief=$('brief');
      const line='建立精細、可分件編輯的外型模型。先核對支腳方位、遮擋、留空和接點，再保留曲面、收邊、褶紋及重複件的數量和間距。以剖面、彎桿和環列描述幾何。用繁中命名，說明估算尺寸及簡化處。';
      if(!brief.value.includes(line)){
        const value=[brief.value.trimEnd(),line].filter(Boolean).join('\n');
        if(value.length>brief.maxLength){toast('請先縮短建模要求。',true);return}
        brief.value=value;markDirty();
      }
      brief.focus();brief.setSelectionRange(brief.value.length,brief.value.length);
    };
    $('addImage').onclick=()=>{const card=references.add();if(card){if(!canvas.board.shows(card.key))canvas.board.fit();pickImages(card)}};
    $('imageFiles').onchange=()=>{const card=pickedCard;pickedCard=null;addFiles($('imageFiles').files,false,card);$('imageFiles').multiple=true};
    $('generate').onclick=sendPrompt;
    $('brief').onkeydown=e=>{if((e.ctrlKey||e.metaKey)&&e.key==='Enter'){e.preventDefault();sendPrompt()}};
    $('cancel').onclick=async()=>{
      $('cancel').disabled=true;
      try{
        if(state.cloud3d.busy){
          await request('cloud3d_cancel',{});
          toast('已要求停止雲端 3D 建模，等待 SketchUp 回覆。');
        }else{
          await request('interrupt');
          toast('已要求停止，等待 SketchUp 回覆。');
        }
      }
      catch(error){$('cancel').disabled=false;reportError(error,false)}
    };
    $('dimensions-button').onclick=resize;
    $('send').onclick=stage;
    $('accept').onclick=()=>{if(matches()){lastChatOrigin='system';action('accept',intent())}};
    $('skpCopy').onclick=()=>{
      if(!acceptedHere||acceptedHere.entry!==canvas.history.current||host)return;
      action('save_skp_copy',{expected_root_pid:acceptedHere.pid},r=>{
        if(r.saved)toast('已另存整份 SKP 副本 '+r.name+'，目前文件與畫布仍可繼續編輯。');
      });
    };
    $('discard').onclick=async()=>{
      const target=host;
      if(target&&await dialog('捨棄候選','只移除 SketchUp 中尚未接受的「'+(host.name||host.recipe.name)+'」。畫布版本會保留。',true)&&target===host)action('discard',intent());
    };
    $('fit-button').onclick=()=>action('fit');$('capture-button').onclick=()=>action('capture');
    document.addEventListener('keydown',e=>{
      if(document.querySelector('dialog[open]'))return;
      if((e.ctrlKey||e.metaKey)&&['s','o'].includes(e.key.toLowerCase())){
        e.preventDefault();if(e.key.toLowerCase()==='s')save();else open();
      }
    });
    document.addEventListener("dragover", function (event) { if (event.dataTransfer && Array.prototype.indexOf.call(event.dataTransfer.types, "Files") >= 0) { event.preventDefault(); } });
    document.addEventListener("drop", function (event) { if (event.dataTransfer && event.dataTransfer.files.length) { event.preventDefault(); addFiles(event.dataTransfer.files); } });
    document.addEventListener("paste", function (event) {
      if (!event.clipboardData) { return; }
      var files = [];
      Array.prototype.forEach.call(event.clipboardData.items, function (item) { if (item.kind === "file" && /^image\//.test(item.type)) { var file = item.getAsFile(); if (file) { files.push(file); } } });
      if (files.length) { event.preventDefault(); addFiles(files); }
    });

    reset();
    if(native){
      followHost=true;
      request('ready').then(result=>applyState(result.state||result)).catch(error=>reportError(error,false));
    }
    else{demo();$('title').value='弦月休閒椅';markDirty(false)}
  }
  window.FurnitureStudio={receive};
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',initialize,{once:true});
  else initialize();
}());


