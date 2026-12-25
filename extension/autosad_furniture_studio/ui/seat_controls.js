/* Optional seat constraints in the existing dimension preview. */
(function(root){
  'use strict';
  const $=id=>document.getElementById(id);
  const keys=['seatWidth','seatDepth','seatHeight','armHeight'];
  const labels=['座墊寬','座墊深','座高','扶手高'];
  const fmt=v=>Number.isFinite(v)?String(+v.toFixed(2)):'—';
  function init({invalidate,locate}){
    const toggle=$('useSeatSpec'), selectors=[$('seatPart'),$('armLeft'),$('armRight')];
    const inputs=Array.from($('seatInputs').querySelectorAll('input[type=number]'));
    const preserve=$('preserveFrame'), footprint=$('seatFootprint');
    const profile=$('profileControls'),settings=Array.from(profile.querySelectorAll('input'));
    const names=['setback','splay','drop'];
    const resetProfile=()=>{settings.forEach(el=>el.value='');profile.open=false};
    function profileState(){
      profile.hidden=!toggle.checked||preserve.disabled||!preserve.checked||!!error;
      if(profile.hidden)resetProfile();
    }
    preserve.onchange=()=>{profileState();invalidate()};
    for(const el of settings)el.oninput=invalidate;
    let surface=null;
    const strip=$('seatReadings');
    const cards=labels.map(label=>{
      const cell=document.createElement('div'), key=document.createElement('small'), value=document.createElement('b');
      key.textContent=label+' · mm';
      cell.append(key,value);strip.append(cell);return value;
    });
    let entry=null, initial=null, error='', detected=null;
    const selection=()=>({seatId:selectors[0].value||null,armIds:selectors.slice(1).map(s=>s.value).filter(Boolean)});
    const clear=()=>{inputs.forEach(el=>el.value='');resetProfile()};
    function readout(measurements){
      if(!toggle.checked)return;
      const values=measurements||initial;
      surface=values?.surface;
      footprint.disabled=!surface;
      footprint.querySelector('strong').textContent=surface?
        Math.round(surface.width)+' × '+Math.round(surface.depth)+' mm　座高約 '+Math.round(surface.height)+' mm':'無法估算';
      cards.forEach((el,i)=>{
        const n=values?.[keys[i]];
        el.textContent=fmt(n);
        if(i===3 && values?.armHeights.length===2){
          const [left,right]=values.armHeights.map(fmt);
          if(left!==right)el.textContent=left+' / '+right;
        }
      });
    }
    function update(){
      error='';
      const {seatId,armIds}=selection();
      if(!seatId)error='請先選取一個獨立座墊，或取消聯動。';
      else if(new Set([seatId,...armIds]).size!==1+armIds.length)error='座墊、左扶手及右扶手不可選到同一件。';
      initial=SeatAnchors.measure(entry.recipe,entry.root_transform,{seatId,armIds});
      initial.surface=!error&&SeatSurface.estimate(entry.recipe,entry.root_transform,{seatId,armIds});
      inputs.forEach((field,i)=>{
        field.disabled=i===3?!armIds.length:!seatId;
        if(field.disabled)field.value='';
        field.placeholder=fmt(initial[keys[i]]);
      });
      $('locateSeat').disabled=!seatId;
      $('locateArms').disabled=!armIds.length;
      const integrated=detected?.integrated&&armIds.length===2&&detected.armIds.every(id=>armIds.includes(id));
      preserve.disabled=armIds.length!==2||integrated;
      $('armType').textContent=integrated?'側框最高點 · 鎖定':'僅選獨立扶手件';
      cards[3].previousElementSibling.textContent=(integrated?'側框最高點':'扶手高')+' · mm';
      if(integrated){inputs[3].disabled=true;inputs[3].value=''}
      preserve.parentElement.hidden=preserve.disabled;
      profileState();
      const hint=armIds.length===2?'扶手讀值依左、右排列，填值會一起調整。':armIds.length===1?'僅調整所選的一側扶手。':'未選扶手，不限制扶手高度。';
      $('seatHint').textContent=error||'座寬深取零件外框，高度從底面量到零件最高點。'+(integrated?detected.warnings[0]:hint);
      readout();
    }
    toggle.onchange=()=>{
      if(!toggle.checked){profile.hidden=true;resetProfile()}
      strip.hidden=footprint.hidden=$('seatInputs').hidden=!toggle.checked;
      if(toggle.checked){
        if(!detected){
          detected=SeatAnchors.detect(entry.recipe,entry.root_transform);
          const guess=[detected.seatId,...detected.armIds];
          selectors.forEach((select,i)=>{
            select.replaceChildren(new Option(i?'無':'請選取',''));
            for(const p of entry.recipe.parts){
              const option=new Option(i?p.id:p.id+' · '+p.name,p.id);
              option.title=p.name;select.add(option);
            }
            select.value=guess[i]||'';
          });
        }
        update();
      }
      invalidate();
    };
    selectors.forEach((select,i)=>select.onchange=()=>{
      resetProfile();
      // A target belongs to the piece it was entered for.
      if(i===0)inputs.slice(0,3).forEach(el=>el.value='');
      else inputs[3].value='';
      update();invalidate();
      if(select.value)locate([select.value]);
    });
    for(const input of inputs)input.oninput=invalidate;
    $('locateSeat').onclick=()=>locate([selection().seatId]);
    $('locateArms').onclick=()=>locate(selection().armIds);
    function read(targets,delta){
      if(!toggle.checked)return;
      if(error)throw Error(error);
      if(!profile.hidden){
        for(const [i,el] of settings.entries()){
          if(!el.validity.valid)throw Error('支架位移超出範圍，請確認數值。');
          if(!el.valueAsNumber)continue;
          (targets.profile ||= {})[names[i]]=el.valueAsNumber;
          delta.push(['後收','外展','下移'][i]+' '+el.valueAsNumber);
        }
      }
      inputs.forEach((field,i)=>{
        if(field.disabled)return;
        if(!field.validity.valid)throw Error(labels[i]+'須為 1 至 10,000 mm。');
        if(!field.value)return;
        const value=field.valueAsNumber, key=keys[i], before=initial[key];
        const different=i===3?initial.armHeights.some(n=>Math.abs(n-value)>.0005):Math.abs(before-value)>.0005;
        if(!different)return;
        const from=i===3?[...new Set(initial.armHeights.map(fmt))].join(' / '):fmt(before);
        targets[key]=value;delta.push(labels[i]+' '+from+' → '+fmt(value));
      });
    }
    function fit(recipe,matrix,{profile,...targets}){
      const roles=selection();
      if(profile&&LevelFeet.apply(recipe,matrix).before.length!==4)
        throw Error('未確認四個獨立足端，保留原支架。');
      const integrated=detected?.integrated&&roles.armIds.length===2&&detected.armIds.every(id=>roles.armIds.includes(id));
      if(integrated&&targets.armHeight!=null)throw Error('連續側框最高點已鎖定，不支援單獨調高扶手。');
      const result=SeatFit.apply(recipe,matrix,{...roles,targets,profile,preserveFrame:!preserve.disabled&&preserve.checked});
      const check=SeatGuard.check(recipe,result.recipe,matrix,parts=>JointCheck.inspect(parts,roles));
      const values=SeatAnchors.measure(result.recipe,result.root_transform,roles);
      values.surface=SeatSurface.estimate(result.recipe,matrix,roles);
      const sections=FrameSections.compare(recipe,result.recipe,matrix,roles);
      const joints=check.joints;
      const warnings=[...result.warnings,...check.warnings,...sections.warnings,...joints.warnings];
      if(!preserve.disabled && preserve.checked && !result.frame)
        warnings.unshift('這組扶手位置或目標寬度不適合支架保形，已用一般定尺試算。');
      return {...result,integrated,sections,joints,warnings,contacts:check.contacts,stretched:check.warnings.length,values,
        after:[values.width,values.depth,values.height]};
    }
    function report(sized){
      const panel=$('frameReport');
      panel.hidden=!sized?.sections;
      if(panel.hidden){panel.open=false;return}
      const {parts}=sized.sections;
      const mode=sized.frame?'支架保形':'一般定尺';
      const max=parts.length?Math.max(...parts.map(p=>p.change)):null;
      panel.querySelector('summary').textContent=mode+' · '+(parts.length?
        parts.length+' 件截面，最大變化 '+(100*max).toFixed(1)+'%':'無可信截面')+' · '+sized.joints.checked+' 對接合';
      const list=panel.querySelector('div');
      list.replaceChildren((sized.frame?'立柱上段隨扶手調整角度，請檢查正面。':'')+
        (parts.length?'寬 × 厚（mm），點選零件定位。':'')+'未列出的零件未判定截面。');
      const dims=d=>d.map(x=>x.toFixed(1)).join(' × ');
      for(const p of parts){
        const button=document.createElement('button');
        button.textContent=p.id+'　'+dims(p.before)+' → '+dims(p.after)+'　'+(100*p.change).toFixed(1)+'%';
        button.classList.toggle('warn',p.change>.1);
        button.onclick=()=>locate([p.id]);list.append(button);
      }
      if(sized.joints.warnings.length)list.append(sized.joints.warnings.length+' 對接合區可能偏移，請查看下方詳情。');
    }
    function overlay(view,c){
      if(!toggle.checked||!surface||Math.abs(view.pitch-Math.PI/2)>1e-6)return;
      const [l,b,r,t]=surface.rect;
      const ctx=view.ctx;ctx.save();ctx.beginPath();
      [[l,b],[r,b],[r,t],[l,t]].forEach(([x,y],i)=>{
        const p=view.project([x,y,0],c);
        if(i)ctx.lineTo(p.x,p.y);else ctx.moveTo(p.x,p.y);
      });
      ctx.closePath();ctx.fillStyle='rgba(38,174,131,.22)';ctx.fill();
      ctx.lineWidth=3;ctx.strokeStyle='#f1fff9';ctx.stroke();
      ctx.lineWidth=1.8;ctx.setLineDash([7,4]);ctx.strokeStyle='#126250';ctx.stroke();ctx.restore();
    }
    function reset(base){
      entry=base;initial=detected=null;error='';
      preserve.checked=true;profile.hidden=true;surface=null;report(null);
      toggle.checked=false;strip.hidden=footprint.hidden=$('seatInputs').hidden=true;clear();
    }
    function measurements(){
      if(error)throw Error(error);
      return initial;
    }
    return {reset,read,readout,fit,clear,overlay,report,measurements,enabled:()=>toggle.checked};
  }
  root.SeatControls={init};
})(globalThis);
