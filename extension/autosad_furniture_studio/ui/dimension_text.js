/* Strict local dimension commands. No free-form inference or implicit scaling. */
(function(root){
  'use strict';
  const labels={width:'總寬',depth:'總深',height:'總高',seatWidth:'座墊寬',seatDepth:'座墊深',seatHeight:'座高',armHeight:'扶手高'};
  const aliases={總寬:'width',寬:'width',寬度:'width',總深:'depth',深:'depth',深度:'depth',總高:'height',高度:'height',高:'height',
    座墊寬:'seatWidth',座寬:'seatWidth',座墊深:'seatDepth',座深:'seatDepth',座高:'seatHeight',座面高:'seatHeight',扶手高:'armHeight'};
  const units={mm:1,'毫米':1,'公釐':1,cm:10,'公分':10,'厘米':10,m:1000,'公尺':1000};
  const modes={'':0,'=':0,'改為':0,'改成':0,'設為':0,'調至':0,'調到':0,'調整為':0,'調整到':0,'提高到':0,'降低到':0,
    '+':1,'增加':1,'提高':1,'加高':1,'加寬':1,'加深':1,'上調':1,'-':-1,'減少':-1,'降低':-1,'縮小':-1,'下調':-1};
  const fields=Object.keys(aliases).sort((a,b)=>b.length-a.length).join('|');
  const measurement='([0-9]+(?:\\.[0-9]+)?)('+Object.keys(units).join('|')+')?';
  const verbs=Object.keys(modes).filter(Boolean).map(s=>s==='+'?'\\+':s).join('|');
  const command=new RegExp('^(?:請)?(?:把|將)?('+fields+')(?:從'+measurement+')?('+verbs+')?'+measurement+'$');
  const key=s=>aliases[s.replace(/高度$/,'高')];
  const mm=(value,unit)=>Number(value)*units[unit||'mm'];
  const tolerance=.00001;
  const heightVerbs=['提高','降低','加高','提高到','降低到'];
  function parse(input,base){
    const src=input.normalize('NFKC').toLowerCase().replace(/(\d)\s+(\d)/g,'$1?$2').replace(/\s+/g,'')
      .replace(/([座坐]面?|扶手)高度/g,'$1高').replace(/坐高/g,'座高').replace(/(?:外框|整體)([寬深高])/g,'總$1')
      .replace(/。$/,'');
    const targets={},locks=new Set();
    const assertField=k=>{
      if(!k||!Number.isFinite(base[k]))throw Error('無法量測指定尺寸，請確認座墊與扶手選取。');
      if(k in targets||locks.has(k))throw Error(labels[k]+' 重複指定或與鎖定衝突。');
    };
    for(const clause of src.split(/[,;。]|並且|並/)){
      if(/^(其他|其餘|其他尺寸|其餘尺寸|其他維度)(保持|維持)?(不動|不變|鎖定)$/.test(clause))continue;
      const lock=clause.match(/^(?:鎖定|固定|保持|維持)(.+?)(?:不變|不動)?$|^(.+?)(?:保持|維持)?(?:不變|不動|鎖定)$/);
      if(lock){
        for(const item of (lock[1]||lock[2]).split(/和|、|及|與/)){
          const list=['外框','寬深高','總寬深高'].includes(item)?['width','depth','height']:[key(item)];
          for(const k of list){assertField(k);locks.add(k)}
        }
        continue;
      }
      const m=command.exec(clause);
      if(!m)throw Error('無法辨識「'+clause+'」。請用「座高改為 44 公分，鎖定外框」。');
      const [,field,from,fromUnit,verb='',value,unit]=m;
      const k=aliases[field],mode=modes[verb];
      assertField(k);
      if((heightVerbs.includes(verb)&&!k.toLowerCase().endsWith('height'))||
         (verb==='加寬'&&!k.toLowerCase().endsWith('width'))||
         (verb==='加深'&&!k.toLowerCase().endsWith('depth')))
        throw Error(labels[k]+' 不適用「'+verb+'」。');
      const current=k==='armHeight'&&base.armHeights?.length?base.armHeights:[base[k]];
      if(from!==undefined){
        if(!verb||mode||verb==='=')throw Error('指定原值時請用「從原值調到目標值」。');
        const original=mm(from,fromUnit);
        if(current.some(h=>!Number.isFinite(h)||Math.abs(h-original)>tolerance))
          throw Error(labels[k]+' 指定原值與實測不符。');
      }
      if(mode&&k==='armHeight'&&current.some(h=>Math.abs(h-base.armHeight)>.0005))
        throw Error('左右扶手高度不同，請指定共同目標高度。');
      const amount=mm(value,unit);
      const n=mode?base[k]+mode*amount:amount;
      if(!Number.isFinite(n)||n<1||n>10000)throw Error(labels[k]+' 必須介於 1 至 10,000 mm。');
      const direction=verb==='提高到'?1:verb==='降低到'?-1:mode;
      if(direction&&!current.every(h=>(n-h)*direction>tolerance))
        throw Error(labels[k]+' 目標與調整方向不符。');
      targets[k]=n;
    }
    if(!Object.keys(targets).length)throw Error('請至少指定一項要調整的尺寸。');
    return targets;
  }
  function compare(before,after,targets){
    const rows=[];
    for(const [k,target] of Object.entries(targets)){
      if(!Object.hasOwn(labels,k)||![before[k],after[k],target].every(Number.isFinite)||
         Math.abs(after[k]-target)>tolerance)
        throw Error((labels[k]||k)+' 實測未符合指令，保留原版。');
    }
    function add(k,label,x,y){
      if(!Number.isFinite(x))return;
      const changed=k in targets;
      if(!Number.isFinite(y)||Math.abs(y-(changed?targets[k]:x))>tolerance)throw Error(label+' 實測未符合指令，保留原版。');
      rows.push({label,before:x,after:y,changed});
    }
    for(const [k,label] of Object.entries(labels)){
      if(k==='armHeight'&&before.armHeights?.length===2){
        for(let i=0;i<2;i++){
          if(!Number.isFinite(before.armHeights[i]))throw Error('缺少扶手高原始量測。');
          add(k,(i?'右':'左')+label,before.armHeights[i],after.armHeights?.[i]);
        }
      }else add(k,label,before[k],after[k]);
    }
    if(!rows.some(r=>Math.abs(r.after-r.before)>tolerance))throw Error('目標與原尺寸相同。');
    return rows;
  }
  const api={parse,compare};
  if(typeof module==='object'&&module.exports)module.exports=api;else root.DimensionText=api;
})(globalThis);
