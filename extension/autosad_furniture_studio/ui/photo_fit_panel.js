/* 照片比對 dialog: show where the current model differs from the labelled photos, and offer a
   part-by-part correction. Nothing changes until the result is applied as a new version. */
(function(root){
  'use strict';
  const $=id=>document.getElementById(id);
  const pct=n=>(100*n).toFixed(1)+'%';
  const node=(tag,text='')=>{const el=document.createElement(tag);el.textContent=text;return el};
  function init({canvas,images,load,locked,notice,dimensions,changed}){
    const dialog=$('photoFit'),run=$('photoFitRun'),stop=$('photoFitStop'),apply=$('photoFitApply');
    const fields=['Width','Depth','Height'].map(k=>$('photoFit'+k));
    let entry=null,compared=null,fitted=null,job=0,photos=[];
    const valid=()=>dialog.open&&!locked()&&entry===canvas.history.current;
    function status(text,warn=false){
      $('photoFitStatus').textContent=text;$('photoFitStatus').classList.toggle('warn',warn);
    }
    function busy(on){
      run.disabled=on||!compared;stop.hidden=!on;
      for(const f of fields)f.disabled=on;
    }
    async function pixels(photo){
      const img=await load(photo),c=document.createElement('canvas');
      const k=Math.min(1,1500/Math.max(img.naturalWidth,img.naturalHeight));
      c.width=Math.max(1,Math.round(img.naturalWidth*k));c.height=Math.max(1,Math.round(img.naturalHeight*k));
      const ctx=c.getContext('2d');ctx.drawImage(img,0,0,c.width,c.height);
      return {view:photo.view,image:PhotoTrace.downscale(ctx.getImageData(0,0,c.width,c.height))};
    }
    function show(views){
      const box=$('photoFitViews');box.replaceChildren();
      for(const v of views){
        const figure=node('figure'),picture=node('canvas'),ctx=picture.getContext('2d');
        picture.width=v.width;picture.height=v.height;
        const out=ctx.createImageData(v.width,v.height),colors=[[255,255,255],[230,70,50],[50,120,230],[70,75,80]];
        for(let i=0;i<v.width*v.height;i++){
          const c=colors[(v.photo[i]>.5?1:0)+(v.model[i]>.5?2:0)];
          out.data.set([c[0],c[1],c[2],255],i*4);
        }
        ctx.putImageData(out,0,0);
        picture.setAttribute('aria-label',v.label+'的照片與模型疊圖');
        figure.append(picture,node('figcaption',v.label+'　重疊 '+pct(v.overlap)));
        box.append(figure);
      }
      $('photoFitScore').textContent=views.length?'平均重疊 '+pct(views.reduce((s,v)=>s+v.overlap,0)/views.length):'';
    }
    function report(r){
      const box=$('photoFitReport');box.replaceChildren();
      const table=node('table'),head=node('tr');
      for(const t of ['照片','校正前','校正後'])head.append(node('th',t));
      table.append(head);
      for(const v of [...r.views,{label:'平均',before:r.before,after:r.after}]){
        const tr=node('tr');for(const t of [v.label,pct(v.before),pct(v.after)])tr.append(node('td',t));
        table.append(tr);
      }
      box.append(table,node('small','外框 '+r.size.map(n=>+n.toFixed(2)).join(' × ')+' mm。拍攝距離約 '+Math.round(r.distance)+' mm（'+
        (r.distanceFrom==='feet'?'由各照片的著地點推算':'由輪廓估計')+'）。最大移動 '+
        Math.max(...r.groups.map(g=>g.moved)).toFixed(1)+' mm。'+(r.tilt.slope?
        '座面與牙條改為'+(r.tilt.slope<0?'前高後低':'前低後高')+' '+(Math.atan(Math.abs(r.tilt.slope))*180/Math.PI).toFixed(1)+'°。':'')+'校正前後的重疊率用本工具自己的相機計算。'));
      box.hidden=false;
    }
    function preview(after){
      if(!fitted)return;
      $('photoFitBefore').classList.toggle('on',!after);$('photoFitAfter').classList.toggle('on',after);
      show(after?fitted.views:compared.views);
    }
    async function start(work,label){
      const token=++job,cancelled=()=>token!==job||!valid();
      busy(true);status(label+'…');
      try{
        await new Promise(r=>setTimeout(r,0));
        const result=await PartFit.run(work(),{cancelled,
          progress:p=>{if(p.stage)status(p.stage+(p.progress?'　'+Math.round(100*p.progress)+'%':'…'))}});
        return cancelled()?null:result;
      }catch(e){if(!cancelled())status(e.message,true);return null}
      finally{if(token===job)busy(false)}
    }
    async function open(){
      if(!canvas.history.current||locked()||dialog.open)return;
      entry=canvas.history.current;compared=fitted=null;
      $('photoFitTitle').textContent='V'+entry.seq+' · '+entry.recipe.name;
      $('photoFitViews').replaceChildren();$('photoFitScore').textContent='';
      $('photoFitReport').hidden=true;$('photoFitToggle').hidden=true;apply.disabled=true;
      let known={};try{known=dimensions()}catch{ /* typed by hand below */ }
      const scene=FurnitureGeometry.buildRecipe(entry.recipe,entry.root_transform);
      fields.forEach((f,i)=>{f.value=known[['width','depth','height'][i]]||+(scene.dimensions[i]||0).toFixed(2)});
      dialog.showModal();busy(false);
      try{photos=await Promise.all(images().filter(p=>Object.hasOwn(PhotoTrace.AZIMUTH,p.view)).map(pixels))}
      catch(e){status(e.message,true);return}
      const result=await start(()=>PartFit.compare({recipe:entry.recipe,root_transform:entry.root_transform,photos}),'比對照片');
      if(!result)return;
      compared=result;show(result.views);busy(false);
      status('紅色是照片有、模型沒有，藍色相反。要自動修正零件，請核對外框尺寸後按下方按鈕。');
    }
    run.onclick=async()=>{
      if(!valid()||!compared)return;
      fitted=null;apply.disabled=true;$('photoFitToggle').hidden=true;$('photoFitReport').hidden=true;
      const [width,depth,height]=fields.map(f=>f.valueAsNumber);
      const result=await start(()=>PartFit.fit({recipe:entry.recipe,root_transform:entry.root_transform,photos,
        dimensions:{width,depth,height}}),'校正零件');
      if(!result){if(valid()&&!$('photoFitStatus').classList.contains('warn'))status('已取消，模型沒有變更。');return}
      report(result.report);
      if(!result.ok){status(result.reason,true);return}
      fitted=result;$('photoFitToggle').hidden=false;apply.disabled=false;preview(true);
      status('校正完成。切換前後比對，套用後成為新版本，原版本保留。');
    };
    function close(){
      job++;entry=compared=fitted=null;photos=[];
      if(dialog.open)dialog.close();
    }
    stop.onclick=()=>{job++;busy(false);status('已取消，模型沒有變更。')};
    $('photoFitBefore').onclick=()=>preview(false);
    $('photoFitAfter').onclick=()=>preview(true);
    $('photoFitOpen').onclick=open;
    $('photoFitClose').onclick=close;
    dialog.onclose=()=>{if(!dialog.open&&entry)close()};
    apply.onclick=()=>{
      if(!valid()||!fitted)return;
      const old=entry,{recipe,root_transform}=fitted;
      try{
        const clean=CanvasData.validate(recipe,root_transform);
        const next=canvas.add({recipe:clean.recipe,root_transform:clean.root_transform,title:'照片校正 · '+recipe.parts.length+' 件'});
        close();changed(old,next);notice('已建立 V'+next.seq+'，原模型已保留。');
      }catch(e){status(e.message,true)}
    };
    return {sync(){
      $('photoFitOpen').hidden=!canvas.history.current;
      $('photoFitOpen').disabled=locked();
      if(dialog.open&&!valid())close();
    }};
  }
  root.PhotoFitPanel={init};
})(globalThis);
