'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const ui = '../extension/autosad_furniture_studio/ui/';
const G = require(ui+'model_viewport').geometry;
const Data = require(ui+'workspace');
const {place,finish,presets} = require(ui+'library_reuse');
const recipe = (...parts) => ({version:1,unit:'mm',name:'家具',parts});
const doc = (...parts) => ({recipe:recipe(...parts),root_transform:null});
const box = id => ({id,kind:'box',size:[50,100,30],position:[10,20,30]});
const mesh = (id,material_group='木') => ({
  id,kind:'mesh',material_group,rotation:[15,30,45],...G.meshForPart(box(id)),
  uvs:Array.from({length:8},(_,i) => [i/8,1-i/8])
});
const scene = d => G.buildRecipe(d.recipe,d.root_transform);
const near = (a,b) => assert.ok(Math.abs(a-b)<1e-7,a+' ≠ '+b);

test('browser entry, frozen presets and primitive finish', () => {
  const window = {FurnitureGeometry:G,CanvasData:Data};
  require('node:vm').runInNewContext(require('node:fs').readFileSync(
    require.resolve(ui+'library_reuse'),'utf8'),{window});
  assert.equal(typeof window.LibraryReuse.place,'function');
  assert.ok(presets.length>=10 && presets.length<=12);
  assert.equal(new Set(presets.map(p=>p.id)).size,presets.length);
  for (const p of presets) {
    assert.match(p.id,/^builtin-/);
    assert.ok(p.name && p.category && Object.isFrozen(p));
    const result = finish(recipe(box('a'),box('b')),'a',p);
    Data.validate(result);
    assert.equal(result.parts[0].opacity,p.opacity);
    assert.equal(result.parts[1].opacity,undefined);
    assert.equal(result.parts[0].kind,'box');
  }
});

test('default placement keeps primitive dimensions and translations', () => {
  const d = doc(box('a'));
  d.root_transform = G.identity.slice();
  d.root_transform[12] = 70;
  const {parts} = place(d,d).recipe;
  assert.deepEqual(parts.map(p=>p.position),[[80,20,30],[230,20,30]]);
  assert.ok(parts.every(p=>p.kind==='box'));
});

for (const [side,gap] of [['left',0],['right',5000]]) {
  test(side+' placement preserves world geometry, UVs, PBR and inputs', () => {
    const a = doc(box('a'),mesh('b')), b = doc(mesh('a'),box('b'));
    a.root_transform = [0,2,0,0,-1,0,0,0,0,0,3,0,45,60,-80,1];
    b.root_transform = [-1,0,0,0,.5,1,0,0,0,0,2,0,30,90,110,1];
    b.recipe.parts[0].pbr_textures = {normal:'wood.png'};
    const before = structuredClone([a,b]);
    const result = place(a,b,{side,gap});
    assert.equal(result.root_transform,null);
    assert.deepEqual([a,b],before);
    const orig = scene(a), asset = scene(b), merged = scene(result);
    assert.deepEqual(merged.warnings,[]);
    assert.equal(merged.triangles.length,orig.triangles.length+asset.triangles.length);
    const extra = merged.vertices.slice(orig.vertices.length);
    const x = orig.bounds, y = G.bounds(extra);
    near(side==='left'?x.min[0]-y.max[0]:y.min[0]-x.max[0],gap);
    near(x.center[1],y.center[1]);
    near(x.min[2],y.min[2]);
    orig.vertices.forEach((v,i)=>v.forEach((n,j)=>near(n,merged.vertices[i][j])));
    asset.vertices.forEach((v,i)=>v.forEach((n,j)=>near(n-asset.bounds.center[j],extra[i][j]-y.center[j])));
    const p = result.recipe.parts[2];
    assert.deepEqual(p.uvs,b.recipe.parts[0].uvs);
    assert.deepEqual(p.pbr_textures,b.recipe.parts[0].pbr_textures);
  });
}

test('repeated imports isolate long IDs and slots, including cross-key collisions', () => {
  const id = 'x'.repeat(64), slot = '木'+'🪵'.repeat(31);
  const d = doc(mesh(id,slot),mesh('b',slot),mesh('c','b'));
  const result = place(place(d,d),d).recipe;
  Data.validate(result);
  assert.equal(new Set(result.parts.map(p=>p.id)).size,9);
  assert.equal(new Set(result.parts.map(p=>p.material_group)).size,6);
  assert.notEqual(result.parts[5].material_group,'b');
  const glass = presets.find(p=>p.opacity<1);
  const painted = finish(result,result.parts[3].id,glass);
  assert.deepEqual(painted.parts.filter(p=>p.opacity===glass.opacity).map(p=>p.id),
    result.parts.slice(3,5).map(p=>p.id));
  const solo = finish(painted,painted.parts[3].id,presets[0],'part');
  assert.notEqual(solo.parts[3].material_group,solo.parts[4].material_group);
  assert.deepEqual(solo.parts[3].color,[215,181,139]);
  assert.equal(solo.parts[4].opacity,glass.opacity);
  assert.equal(painted.parts[3].opacity,glass.opacity);
  Data.validate(solo);
});

test('texture protection is atomic and scoped', () => {
  const r = recipe(mesh('a'),{...mesh('b'),pbr_textures:{ao:'ao.jpg'}});
  assert.throws(()=>finish(r,'a',presets[0]),/貼圖/);
  assert.throws(()=>finish(r,'b',presets[0],'part'),/貼圖/);
  const out = finish(r,'a',presets[0],'part');
  assert.deepEqual(out.parts[1].pbr_textures,{ao:'ao.jpg'});
  assert.equal(r.parts[0].color,undefined);
});

test('reject invalid options, matrices, geometry, colors and opacity', () => {
  const d = doc(box('a'));
  for (const gap of [-1,5001,NaN,Infinity,'100',null]) assert.throws(()=>place(d,d,{gap}));
  assert.throws(()=>place(d,d,{side:'top'}));
  assert.throws(()=>place(d,d,'left'));
  assert.throws(()=>place(d,{...d,root_transform:Array(16).fill(0)}));
  assert.throws(()=>place(d,doc({...mesh('a'),uvs:[]})));
  assert.throws(()=>finish(d.recipe,'missing',presets[0]));
  assert.throws(()=>finish(d.recipe,'a',presets[0],'all'));
  for (const bad of [{kind:'model'},{color:'#abcd'},{opacity:0.04},{opacity:NaN},{opacity:2}])
    assert.throws(()=>finish(d.recipe,'a',{...presets[0],...bad}));
});

test('both part count and conservative geometry limits suggest independent versions', () => {
  const many = doc(...Array.from({length:49},(_,i)=>box('a'+i)));
  assert.throws(()=>place(many,many),/獨立版本/);
  const dense = doc(...Array.from({length:4},(_,i)=>({
    ...box('b'+i),kind:'rounded_box',segments:64,radius:5
  })));
  assert.throws(()=>place(dense,dense),/獨立版本/);
});
