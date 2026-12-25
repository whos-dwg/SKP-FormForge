'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ui = '../extension/autosad_furniture_studio/ui/';
const S = require(ui+'part_suggest');
const O = require(ui+'workshop_ops');
const G = require(ui+'model_viewport').geometry;

const outputs = path.join(__dirname,'../outputs');
const file = name => path.join(outputs,name);
const load = name => {
  const data = JSON.parse(fs.readFileSync(file(name),'utf8'));
  return {recipe:data.recipe || data, m:data.root_transform || null};
};
const poang = 'v1.7.0-blind/poaeng/clean/clean.recipe.json';
const skip = !fs.existsSync(file(poang));
// The selection made by hand in scripts/product/workshop_flow.js.
const manual = {left:['part_12','part_13'], right:['part_07','part_14'], metal:['part_03','part_04']};
const railOptions = {height:42, depth:15, bow:12, lock:true};
const sorted = list => list.slice().sort();
const identity = Array.from({length:16},(_,i)=>+(i%5===0));

function timed(t,label,fn) {
  const start = performance.now(), result = fn();
  t.diagnostic(label+' '+(performance.now()-start).toFixed(0)+' ms · '+result.note);
  return result;
}
function refused(result,mode) {
  assert.equal(result.ok,false,mode+' '+JSON.stringify(result));
  assert.ok(result.note.length > 0);
  if (mode === 'rails') assert.deepEqual([result.left,result.right],[[],[]]);
  else assert.deepEqual(result.ids,[]);
}
// Rename every part and reverse the order; returns the recipe and old -> new ids.
function disguise(recipe) {
  const map = new Map(recipe.parts.map((p,i) => [p.id,'x'+((i*37)%101)]));
  const parts = recipe.parts.map(p => ({...p, id:map.get(p.id), name:'零件'})).reverse();
  return {recipe:{...recipe, name:'匿名', parts}, map};
}
function moved(recipe,scale,[dx,dy,dz]) {
  return {...recipe, parts:recipe.parts.map(p => ({...p,
    position:[p.position[0]*scale+dx, p.position[1]*scale+dy, p.position[2]*scale+dz],
    vertices:p.vertices.map(v => v.map(x => x*scale))}))};
}
const without = (recipe,ids) => ({...recipe, parts:recipe.parts.filter(p => !ids.includes(p.id))});

// --- real Poang recipe -------------------------------------------------------

test('curved armchair: rails hint equals the manual frames and really builds rails',{skip},t => {
  const {recipe} = load(poang), before = JSON.stringify(recipe);
  const out = timed(t,'rails',() => S.suggest(recipe,null,'rails'));
  assert.equal(out.ok,true,out.note);
  assert.deepEqual(sorted(out.left),manual.left);
  assert.deepEqual(sorted(out.right),manual.right);
  const built = O.rails(recipe,null,{...railOptions, leftIds:out.left, rightIds:out.right, levels:[442,752,905]});
  assert.equal(built.ids.length,3);
  assert.equal(JSON.stringify(recipe),before);
});

test('curved armchair: metal hint equals the manual side frames',{skip},t => {
  const {recipe} = load(poang), before = JSON.stringify(recipe);
  const out = timed(t,'metal',() => S.suggest(recipe,null,'metal'));
  assert.equal(out.ok,true,out.note);
  assert.deepEqual(sorted(out.ids),manual.metal);
  assert.equal(JSON.stringify(recipe),before);
});

test('curved armchair: finish hint follows the material slot of the seed, even a mixed one',{skip},t => {
  const {recipe} = load(poang), before = JSON.stringify(recipe);
  const slot = id => recipe.parts.find(p => p.id === id).material_group;
  for (const seed of ['part_07','part_13']) {
    const out = timed(t,'finish '+seed,() => S.suggest(recipe,null,'finish',[seed]));
    assert.equal(out.ok,true,out.note);
    assert.deepEqual(out.ids,recipe.parts.filter(p => p.material_group === slot(seed)).map(p => p.id));
    O.finish(recipe,null,out.ids,'birch','straight');
  }
  assert.equal(JSON.stringify(recipe),before);
});

test('curved armchair: renaming, reordering, moving and scaling do not change the hint',{skip},() => {
  const {recipe} = load(poang);
  const {recipe:other, map} = disguise(recipe);
  const mapped = ids => sorted(ids.map(id => map.get(id)));
  const rails = S.suggest(other,null,'rails');
  assert.deepEqual([sorted(rails.left),sorted(rails.right)],[mapped(manual.left),mapped(manual.right)]);
  assert.deepEqual(sorted(S.suggest(other,null,'metal').ids),mapped(manual.metal));

  for (const [scale,offset] of [[1,[900,-400,0]],[1.25,[-300,200,120]],[.8,[0,0,0]]]) {
    const out = S.suggest(moved(recipe,scale,offset),null,'rails');
    assert.equal(out.ok,true,scale+' '+out.note);
    assert.deepEqual([sorted(out.left),sorted(out.right)],[manual.left,manual.right]);
  }
  // Head diameters are absolute, so stay within the 12-18 mm scanning range.
  for (const scale of [.95,1.05]) {
    const out = S.suggest(moved(recipe,scale,[500,80,40]),null,'metal');
    assert.deepEqual(sorted(out.ids),manual.metal,out.note);
  }
  refused(S.suggest(moved(recipe,2,[0,0,0]),null,'metal'),'metal');
  const matrix = [1,0,0,0,0,1,0,0,0,0,1,0,250,-90,60,1];
  assert.deepEqual(sorted(S.suggest(recipe,matrix,'metal').ids),manual.metal);
  refused(S.suggest(recipe,matrix,'rails'),'rails');
});

test('curved armchair: a missing side or missing back frame is refused',{skip},() => {
  const {recipe} = load(poang);
  for (const gone of [['part_13'],['part_14'],['part_03','part_11','part_12','part_13'],
      [...manual.left,...manual.right]])
    refused(S.suggest(without(recipe,gone),null,'rails'),'rails');
  for (const gone of [['part_03'],['part_04'],manual.metal])
    refused(S.suggest(without(recipe,gone),null,'metal'),'metal');
});

// --- other real furniture ----------------------------------------------------

test('other real models are refused for rails and hardware',async t => {
  for (const name of ['product-2/final.json','v1.4.0/EKENASET.recipe.json','v1.3.0/KRYLBO.recipe.json',
      'v1.3.0/KRYLBO.autosad.json','v1.3.0/Calicut.autosad.json','v1.3.0/Everse.autosad.json',
      'v1.3.0/Meja-A1.autosad.json','v1.3.0/Morton.autosad.json']) {
    await t.test(name,{skip:!fs.existsSync(file(name))},t => {
      const {recipe,m} = load(name), before = JSON.stringify(recipe);
      for (const mode of ['rails','metal']) refused(timed(t,mode,() => S.suggest(recipe,m,mode)),mode);
      assert.equal(JSON.stringify(recipe),before);
    });
  }
});

// --- synthetic furniture -----------------------------------------------------

function block(id,size,position,slot = 'wood') {
  return {id, name:id, kind:'mesh', color:[120,90,60], material_group:slot, position,
    rotation:[0,0,0], ...G.meshForPart({kind:'box',size})};
}
const model = parts => ({version:1, unit:'mm', name:'synthetic', parts});
const chair = () => model([
  block('a',[500,450,40],[0,0,420],'cloth'),
  block('b',[30,30,900],[-235,210,450]), block('c',[30,30,900],[235,210,450]),
  block('d',[30,30,400],[-235,-210,200]), block('e',[30,30,400],[235,-210,200])
]);

test('plain side chair: rear posts are suggested and accept a rail',() => {
  const out = S.suggest(chair(),null,'rails');
  assert.equal(out.ok,true,out.note);
  assert.deepEqual([out.left,out.right],[['b'],['c']]);
  assert.equal(O.rails(chair(),null,{...railOptions, leftIds:out.left, rightIds:out.right, levels:[700]}).ids.length,1);
  assert.equal(S.suggest(chair(),identity,'rails').ok,true);
});

test('chairs without clear evidence are refused',t => {
  const change = (index,part) => {
    const r = chair();
    r.parts[index] = part;
    return r;
  };
  const cases = {
    'no posts':without(chair(),['b','c']),
    'one post':without(chair(),['c']),
    'no seat':without(chair(),['a']),
    'uneven depth':change(2,block('c',[30,30,900],[235,100,450])),
    'uneven inset':change(2,block('c',[30,30,900],[150,210,450])),
    // Posts that stop low, under a narrow central headrest.
    'short posts':model([...chair().parts.map(p => ['b','c'].includes(p.id) ?
      block(p.id,[30,30,600],[p.position[0],210,300]) : p), block('h',[60,30,300],[0,210,750])]),
    'four posts':model([...chair().parts.slice(0,3),
      block('d',[30,30,900],[-235,-210,450]), block('e',[30,30,900],[235,-210,450])]),
    'table':model([block('t',[800,600,30],[0,0,735]),
      ...[-1,1].flatMap(x => [-1,1].map(y => block('l'+x+y,[50,50,720],[x*370,y*270,360])))]),
    'overlapping frames':model([...chair().parts, block('f',[30,30,300],[-235,213,700]),
      block('g',[30,30,300],[235,213,700])])
  };
  for (const [name,recipe] of Object.entries(cases)) {
    const out = S.suggest(recipe,null,'rails');
    t.diagnostic(name+' · '+out.note);
    assert.equal(out.ok,false,name+' '+JSON.stringify(out));
  }
  const turned = chair();
  turned.parts[1] = {...turned.parts[1], rotation:[0,0,5]};
  refused(S.suggest(turned,null,'rails'),'rails');
  const solid = chair();
  solid.parts[0] = {id:'a', name:'a', kind:'box', color:[1,2,3], size:[500,450,40], position:[0,0,420], rotation:[0,0,0]};
  refused(S.suggest(solid,null,'rails'),'rails');
});

// A side frame with two round heads on its outer face, as in test_hardware_split.
function headed(id,side,x) {
  const vertices = [], faces = [];
  for (const depth of [-15,10]) {
    const i = vertices.length;
    vertices.push(...[[-38,-200],[38,-200],[38,200],[-38,200]].map(([y,z]) => [side*depth,y,z]));
    faces.push([i,i+1,i+2],[i,i+2,i+3]);
  }
  for (const z of [-120,120]) {
    const start = vertices.length;
    vertices.push([side*15,0,z]);
    for (const depth of [15,10]) for (let i=0;i<12;i++) {
      const a = i*Math.PI/6;
      vertices.push([side*depth,7.5*Math.cos(a),z+7.5*Math.sin(a)]);
    }
    for (let i=0;i<12;i++) {
      const a = start+1+i, b = start+1+(i+1)%12;
      faces.push([start,a,b],[a,b,a+12],[a+12,b,b+12]);
    }
  }
  return {id, name:id, kind:'mesh', color:[9,9,9], material_group:'wood', position:[x,0,200],
    rotation:[0,0,0], vertices, faces};
}

test('hardware needs mirrored heads on both side frames',() => {
  const pair = model([headed('p',-1,-250), headed('q',1,250)]);
  const out = S.suggest(pair,null,'metal');
  assert.deepEqual(out.ids,['p','q'],out.note);
  refused(S.suggest(model([pair.parts[0]]),null,'metal'),'metal');
  const shifted = model([pair.parts[0], {...pair.parts[1], position:[250,0,420]}]);
  refused(S.suggest(shifted,null,'metal'),'metal');
  const textured = model(pair.parts.map(p => ({...p, finish:'birch_straight'})));
  refused(S.suggest(textured,null,'metal'),'metal');
});

test('finish hint expands by slot and mirror image, and refuses empty or uninformative input',() => {
  const recipe = model([
    block('seat',[500,450,40],[0,0,420],'cloth'),
    block('l',[30,30,400],[-235,-210,200],'wood'), block('r',[30,30,400],[235,-210,200],'other'),
    block('rear',[30,30,900],[-235,210,450],'wood'), block('odd',[30,200,30],[235,0,100],'misc')
  ]);
  const before = JSON.stringify(recipe);
  const out = S.suggest(recipe,null,'finish',['l']);
  // rear shares the slot; r is the mirror image of l despite its different slot.
  assert.deepEqual(out.ids,['l','r','rear'],out.note);
  assert.equal(JSON.stringify(recipe),before);
  refused(S.suggest(recipe,null,'finish'),'finish');
  refused(S.suggest(recipe,null,'finish',[]),'finish');
  refused(S.suggest(recipe,null,'finish',['gone']),'finish');
  refused(S.suggest(recipe,null,'finish',['odd']),'finish');
  const clear = model(recipe.parts.map(p => p.id === 'l' ? {...p, opacity:.5} : p));
  refused(S.suggest(clear,null,'finish',['l']),'finish');

  const single = model(recipe.parts.map(p => ({...p, material_group:'all'})));
  assert.deepEqual(S.suggest(single,null,'finish',['l']).ids,['l','r']);
  refused(S.suggest(single,null,'finish',['odd']),'finish');
});

test('unknown modes and unusable input are refused, not thrown',() => {
  refused(S.suggest(chair(),null,'bend'),'bend');
  refused(S.suggest(null,null,'metal'),'metal');
  refused(S.suggest(model([]),null,'rails'),'rails');
  refused(S.suggest(model([{id:'z',kind:'mesh'}]),null,'finish',['z']),'finish');
});

test('offline script exposes the PartSuggest browser global',() => {
  const window = {FurnitureGeometry:G, MeshContact:require(ui+'mesh_contact'),
    HardwareSplit:require(ui+'hardware_split'), WorkshopOps:O};
  vm.runInNewContext(fs.readFileSync(require.resolve(ui+'part_suggest'),'utf8'),{window});
  assert.equal(typeof window.PartSuggest.suggest,'function');
});
