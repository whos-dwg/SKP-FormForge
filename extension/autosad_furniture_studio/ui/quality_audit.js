/* Read-only checks. Keep measured geometry and independent references separate. */
(function(root){
  'use strict';
  const axes=['寬','深','高'], labels=['輪廓','尺寸','結構','材質分件'];
  const names={front:'正面',back:'背面',angle:'斜右',reverse:'斜左',side:'左側',right:'右側'};
  const states={fail:'明顯異常',review:'請核對',unknown:'資料不足',ok:'未見異常'};
  const rank=['fail','review','unknown','ok'];
  const worst=rows=>rank.find(k=>rows.some(r=>r.status===k));
  function dimensions(dims,targets){
    const rows=[],issues=[];
    for(let i=0;i<3;i++){
      const n=targets[i];
      if(n==null)continue;
      if(!Number.isFinite(n)||n<1||n>10000){
        issues.push({text:axes[i]+'請填 1 至 10,000 mm。',severity:'review'});continue;
      }
      const delta=dims[i]-n, error=Math.abs(delta)/n;
      const line=axes[i]+' '+dims[i].toFixed(1)+' / '+n+' mm（'+(delta>0?'+':'')+(delta/n*100).toFixed(2)+'%）';
      rows.push(line);
      if(error>.05+1e-12)issues.push({text:axes[i]+'偏差超過 '+(error>.15+1e-12?'15':'5')+'%，請核對單位與朝向。',severity:error>.15+1e-12?'fail':'review'});
    }
    return {status:issues.length?worst(issues.map(i=>({status:i.severity}))):rows.length===3?'ok':'unknown',
      summary:rows.length?'實測 / 參考　'+rows.join('　')+(rows.length<3?'　其餘軸未核對。':''):'可填入原廠尺寸核對偏差，不會改動幾何。',issues};
  }
  function outline(views=[],after=false,count=0){
    const values=views.map(v=>({name:names[v.view],score:after?v.after:v.before})).filter(v=>Number.isFinite(v.score));
    if(!values.length)return {status:'unknown',summary:'請加入白底完整照並指定視角。',issues:[]};
    const low=values.some(v=>v.score<.9);
    const missing=values.length<count;
    return {status:low?'review':missing?'unknown':'ok',
      summary:values.map(v=>v.name+' '+(100*v.score).toFixed(2)+'%').join('　')+
       '。依朝向比對，未含落地微調。'+(missing?'部分照片無法辨識。':'')+'僅核對所列視角。',
      issues:low?[{severity:'review',text:'有視角重合率低於 90%，請檢查外形、方向和背景。'}]:[]};
  }
  function init(locate){
    const $=id=>document.getElementById(id);
    const fields=Array.from($('auditTargets').querySelectorAll('input'));
    let current=null,selected=-1;
    const node=(tag,s)=>{const e=document.createElement(tag);e.textContent=s;return e};
    function render(){
      if(!current)return;
      const refs=fields.map(el=>!el.validity.valid?NaN:el.value===''?null:el.valueAsNumber);
      const rows=[current.outline,dimensions(current.dims,refs),current.support,current.slots];
      const level=worst(rows);
      const active=selected<0?rows.findIndex(r=>r.status===level):selected;
      const state=$('qualityState');
      state.dataset.level=level;
      const missing=rows.filter(r=>r.status==='unknown').length;
      state.textContent=level==='unknown'?missing+' 項資料不足':states[level]+(missing?' · '+missing+' 項資料不足':'');
      const items=$('qualityItems');
      items.replaceChildren();
      rows.forEach((row,i)=>{
        const b=node('button','');b.dataset.level=row.status;
        b.setAttribute('aria-pressed',String(i===active));
        b.append(node('span',labels[i]),node('b',states[row.status]));
        b.onclick=()=>{selected=i;locate(null);render()};
        items.append(b);
      });
      const detail=$('qualityDetail'),row=rows[active];
      detail.replaceChildren(node('div',row.summary));
      for(const issue of row.issues){
        const line=node('div',issue.text);
        for(const id of issue.ids||[]){
          const b=node('button',id);b.title='定位 '+id;
          b.onclick=()=>locate(id);line.append(b);
        }
        detail.append(line);
      }
      detail.scrollTop=0;
    }
    fields.forEach(el=>el.oninput=()=>{selected=1;locate(null);render()});
    return {
      clear(reset=false){
        current=null;selected=-1;$('qualityPanel').hidden=true;
        if(reset)fields.forEach(el=>el.value='');
      },
      show(report){current=report;$('qualityPanel').hidden=!report;render()},
      analyze(entry,dims,cache,rotated,count){
        const {recipe,root_transform:m}=entry;
        const partColors=rotated||!cache?.angle?cache?.partColors:{};
        const safe=fn=>{try{return fn()}catch{return {status:'unknown',summary:'本項無法判讀。',issues:[]}}};
        return {dims,outline:outline(cache?.views,rotated,count),
          support:safe(()=>SupportAudit.check(recipe,m)),slots:safe(()=>SlotAudit.check(recipe,m,{partColors}))};
      }
    };
  }
  const api={init,outline,dimensions};
  if(typeof module==='object'&&module.exports)module.exports=api;else root.QualityAudit=api;
})(globalThis);
