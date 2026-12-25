'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const ui=__dirname+'/../extension/autosad_furniture_studio/ui/';
const P=require(ui+'workshop_presets'),O=require(ui+'workshop_ops'),H=require(ui+'hardware_split');
const G=require(ui+'model_viewport').geometry;

const load=name=>{
  const file=__dirname+'/../outputs/'+name;
  if(!fs.existsSync(file))return null;
  const json=JSON.parse(fs.readFileSync(file,'utf8'));
  return json.recipe||json;
};
const poang=load('v1.7.0-blind/poaeng/clean/clean.recipe.json');
const skip=!poang&&'缺少 POÄNG 配方';
const sides={leftIds:['part_12','part_13'],rightIds:['part_07','part_14']};

// Input limits are read from the real dialog so that presets cannot drift from it.
const html=fs.readFileSync(ui+'index.html','utf8');
const attribute=(tag,name)=>tag.match(new RegExp(' '+name+'="([^"]*)"'))?.[1];
const fields={
  rails:['shopN','shopLevels','shopH','shopD','shopBow'],
  bend:['shopRise','shopSweep'],
  metal:['shopMin','shopMax']
};
function shape(list,mode){
  assert.ok(list.length>=2&&list.length<=4,mode+' 預設數量 '+list.length);
  assert.equal(new Set(list.map(p=>p.id)).size,list.length);
  for(const p of list){
    assert.deepEqual(Object.keys(p).sort(),['id','label','note','ok','values']);
    assert.ok(p.label&&p.note&&typeof p.ok==='boolean');
    assert.deepEqual(Object.keys(p.values),fields[mode]);
    for(const [id,value] of Object.entries(p.values)){
      const tag=html.match(new RegExp('<input id="'+id+'"[^>]*>'))[0];
      if(id==='shopLevels'){
        assert.ok(value.length<=+attribute(tag,'maxlength'));
        if(p.ok)assert.equal(value.split(', ').length,p.values.shopN);
        continue;
      }
      // No step attribute: the browser only accepts whole numbers.
      assert.ok(Number.isInteger(value),id+' '+value);
      assert.ok(value>=+attribute(tag,'min')&&value<=+attribute(tag,'max'),id+' '+value);
    }
    if(p.ok&&mode==='bend')assert.ok(p.values.shopRise||p.values.shopSweep);
  }
  return list;
}
const presets=(recipe,mode,context,m=null)=>shape(P.list(recipe,m,mode,context),mode);
const options=(v,context,lock)=>({...context,levels:v.shopLevels.split(', ').map(Number),
  height:v.shopH,depth:v.shopD,bow:v.shopBow,lock});
function runRails(recipe,context,list){
  const passed=list.filter(p=>p.ok);
  return passed.map(p=>[true,false].map(lock=>{
    const q=O.rails(recipe,null,options(p.values,context,lock));
    assert.equal(q.ids.length,p.values.shopN,p.label);
    return q;
  })[0]);
}

function chair({seat=420,height=900,half=250,ids=['L','R','seat','crest']}={}){
  const part=(id,size,position)=>({id,name:id,kind:'mesh',color:[120,90,60],material_group:'wood',
    position,rotation:[0,0,0],...G.meshForPart({kind:'box',size})});
  return {version:1,unit:'mm',name:'test chair',parts:[
    part(ids[0],[40,50,height],[-half,200,height/2]),
    part(ids[1],[40,50,height],[half,200,height/2]),
    part(ids[2],[half*2+40,450,30],[0,0,seat-15]),
    part(ids[3],[half*2-40,30,height*.12],[0,200,height*.94])
  ]};
}

test('browser global exposes the same list function',()=>{
  const root={};
  root.window=root;
  vm.createContext(root);
  for(const name of ['model_viewport','parametric','workspace','mesh_contact','seat_anchors',
    'rail_builder','hardware_split','workshop_presets'])
    vm.runInContext(fs.readFileSync(ui+name+'.js','utf8'),root,{filename:name+'.js'});
  const out=root.WorkshopPresets.list(chair(),null,'rails',{leftIds:['L'],rightIds:['R']});
  assert.ok(out.some(p=>p.ok),out.map(p=>p.note).join());
});

test('every POÄNG rail preset marked ok passes WorkshopOps.rails',{skip},()=>{
  const before=JSON.stringify(poang);
  const list=presets(poang,'rails',sides);
  assert.ok(list.every(p=>p.ok),list.map(p=>p.note).join());
  const drafts=runRails(poang,sides,list);
  // With rails already in the draft, new presets keep clear of them.
  for(const draft of drafts){
    const again=presets(draft.recipe,'rails',sides);
    const old=G.buildRecipe(draft.recipe).parts.filter(p=>draft.ids.includes(p.id));
    for(const p of again.filter(p=>p.ok))for(const z of p.values.shopLevels.split(', ').map(Number))
      for(const rail of old)assert.ok(z+p.values.shopH/2<rail.bounds.min[2]||z-p.values.shopH/2>rail.bounds.max[2]);
    runRails(draft.recipe,sides,again);
  }
  assert.equal(JSON.stringify(poang),before);
});

test('every POÄNG bend preset marked ok passes WorkshopOps.bend, also after rails',{skip},()=>{
  const list=presets(poang,'bend');
  assert.ok(list.every(p=>p.ok),list.map(p=>p.note).join());
  const ladder=presets(poang,'rails',sides).find(p=>p.id==='rails-ladder');
  const draft=O.rails(poang,null,options(ladder.values,sides,true)).recipe;
  for(const recipe of [poang,draft])for(const p of list){
    const q=O.bend(recipe,null,p.values.shopRise,p.values.shopSweep);
    q.to.forEach((v,i)=>assert.ok(Math.abs(v-q.from[i]-p.values.shopRise)<1e-6,p.label));
  }
});

test('POÄNG metal presets marked ok find heads that can be split',{skip},()=>{
  const list=presets(poang,'metal');
  assert.ok(list.some(p=>p.ok)&&list.some(p=>!p.ok));
  for(const p of list){
    const found=H.detect(poang,null,{ids:['part_03','part_04'],
      minDiameter:p.values.shopMin,maxDiameter:p.values.shopMax});
    assert.equal(found.candidates.length>0,p.ok,p.label);
    if(p.ok){
      assert.match(p.note,/part_03、part_04/);
      assert.equal(H.apply(poang,null,found.candidates).ids.length,found.candidates.length);
    }
  }
});

test('rail heights follow the seat and back of the model, not fixed numbers',()=>{
  const context={leftIds:['post_a'],rightIds:['post_b']},ids=['post_a','post_b','slab','top'];
  const results=[[420,900],[300,720],[480,1150]].map(([seat,height])=>{
    const recipe=chair({seat,height,ids}),list=presets(recipe,'rails',context);
    assert.ok(list.every(p=>p.ok),list.map(p=>p.note).join());
    runRails(recipe,context,list);
    for(const p of list)for(const z of p.values.shopLevels.split(', ').map(Number))
      assert.ok(z-p.values.shopH/2>seat&&z+p.values.shopH/2<height);
    return list.find(p=>p.id==='rails-ladder').values;
  });
  assert.equal(new Set(results.map(v=>v.shopLevels)).size,3);
  assert.ok(results[1].shopH<results[2].shopH);
});

test('a floor away from zero shifts the world heights the builder reads',()=>{
  const recipe=chair(),context={leftIds:['L'],rightIds:['R']};
  const raised={...recipe,parts:recipe.parts.map(p=>({...p,position:[p.position[0],p.position[1],p.position[2]+100]}))};
  const low=presets(recipe,'rails',context),high=presets(raised,'rails',context);
  low.forEach((p,i)=>assert.deepEqual(high[i].values.shopLevels.split(', ').map(Number),
    p.values.shopLevels.split(', ').map(z=>+z+100)));
  runRails(raised,context,high);
});

test('missing or unusable selections and unsupported furniture explain themselves',()=>{
  const recipe=chair();
  const bad=[undefined,{},{leftIds:['L'],rightIds:[]},{leftIds:['L'],rightIds:['L']},
    {leftIds:['gone'],rightIds:['R']},{leftIds:['R'],rightIds:['L']},{leftIds:['seat'],rightIds:['crest']}];
  for(const context of bad){
    const list=presets(recipe,'rails',context);
    assert.ok(list.every(p=>!p.ok),JSON.stringify(context));
  }
  assert.ok(presets(recipe,'bend').every(p=>!p.ok));
  assert.ok(presets(recipe,'metal').every(p=>!p.ok));
  const short=chair({seat:420,height:600}),context={leftIds:['L'],rightIds:['R']};
  runRails(short,context,presets(short,'rails',context));
  const rotated={...recipe,parts:recipe.parts.map(p=>({...p,rotation:[0,0,5]}))};
  const moved=[1,0,0,0,0,1,0,0,0,0,1,0,10,0,0,1];
  for(const list of [presets(rotated,'rails',context),presets(rotated,'bend'),
    presets(recipe,'rails',context,moved),presets(recipe,'bend',undefined,moved)])
    assert.ok(list.every(p=>!p.ok));
  const primitive={version:1,unit:'mm',name:'box',parts:[{id:'a',name:'a',kind:'box',size:[10,10,10],
    color:[0,0,0],position:[0,0,0],rotation:[0,0,0]}]};
  for(const junk of [primitive,null,{},{parts:[]},{version:1,unit:'mm',name:'x',parts:[{}]}])
    for(const mode of ['rails','bend','metal'])
      for(const c of [undefined,null,context])assert.ok(presets(junk,mode,c).every(p=>!p.ok));
  assert.deepEqual(P.list(recipe,null,'finish'),[]);
  assert.deepEqual(P.list(recipe,null,'constructor'),[]);
});

test('other production recipes stay unsupported for bend and never throw',t=>{
  const files=['product-2/final.json','v1.4.0/EKENASET.recipe.json','v1.3.0/KRYLBO.recipe.json'];
  let seen=0;
  for(const name of files){
    const recipe=load(name);
    if(!recipe)continue;
    seen++;
    assert.ok(presets(recipe,'bend').every(p=>!p.ok),name);
    presets(recipe,'metal');
    presets(recipe,'rails');
    const [a,b]=recipe.parts.map(p=>p.id);
    presets(recipe,'rails',{leftIds:[a],rightIds:[b]});
  }
  if(!seen)t.skip('缺少其他案例配方');
});

test('listing production meshes stays fast enough for opening a tab',{skip},t=>{
  for(const [mode,context] of [['rails',sides],['rails'],['bend'],['metal']]){
    const start=performance.now();
    P.list(poang,null,mode,context);
    const ms=performance.now()-start;
    t.diagnostic(mode+(context?' 已選框':'')+' '+ms.toFixed(0)+' ms');
    assert.ok(ms<3000,mode+' '+ms);
  }
});
