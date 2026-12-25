'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ui = '../extension/autosad_furniture_studio/ui/';
const G = require(ui+'model_viewport').geometry;
const Data = require(ui+'workspace');
const Span = require(ui+'span_edit');
const close = (a,b) => assert.ok(Math.abs(a-b)<1e-6, a+' ≠ '+b);
const recipe = (...parts) => ({version:1,unit:'mm',name:'測試',parts});
function box(id,position,size,rotation=[0,0,0]) {
  return {id,position,rotation,kind:'mesh',...G.meshForPart({kind:'box',size})};
}

function verify(r,m,axis,delta,protect=.25,api=Span) {
  const frozen = JSON.stringify([r,m]);
  const before = G.buildRecipe(r,m);
  const target = before.dimensions[axis]+delta;
  const out = api.apply(r,m,{axis,target,protect});
  assert.equal(JSON.stringify([r,m]),frozen);
  assert.deepEqual(out.root_transform,m);
  const clean = Data.validate(out.recipe,out.root_transform);
  const after = G.buildRecipe(clean.recipe,m);
  assert.deepEqual(after.warnings,[]);
  close(after.dimensions[axis],target);
  const margin = before.dimensions[axis]*protect;
  const left = before.bounds.min[axis]+margin, right = before.bounds.max[axis]-margin;
  let protectedCount=0, moved=0;
  before.vertices.forEach((v,j) => {
    const x = v[axis];
    if (x<=left+1e-9 || x>=right-1e-9) protectedCount++;
    const shift = delta*(Math.min(1,Math.max(0,(x-left)/(right-left)))-.5);
    if (Math.abs(shift)>1e-9) moved++;
    v.forEach((n,k) => close(after.vertices[j][k],n+(k===axis ? shift : 0)));
  });
  assert.equal(out.stats.protected,protectedCount);
  assert.equal(out.stats.moved,moved);
  const metadata = ({vertices,position,...rest}) => rest;
  assert.deepEqual(clean.recipe.parts.map(metadata),Data.validate(r,m).recipe.parts.map(metadata));
  return out;
}

test('UMD, coincident joints, rigid ends, center and inclined support',()=>{
  const window = {FurnitureGeometry:G,CanvasData:Data};
  vm.runInNewContext(fs.readFileSync(require.resolve(ui+'span_edit'),'utf8'),{window});
  const a = box('left',[-45,0,5],[10,20,10]);
  a.pbr_textures={base_color:'wood.png'};
  a.opacity=.8;
  const r = recipe(a,box('middle',[0,0,5],[80,20,10]),box('right',[45,0,5],[10,20,10]),
    box('leg',[20,0,-40],[6,6,80],[0,12,0]));
  const out = verify(r,null,0,20,.25,window.SpanEdit);
  assert.ok(out.warnings.some(w=>w.includes('斜腳')));
  assert.deepEqual(out.recipe.parts[0].vertices,a.vertices);
  assert.equal(out.recipe.parts[0].position[0],-55);
  assert.equal(verify(r,null,0,0).stats.moved,0);
});

test('rotated parts under translated, sheared and scaled root',()=>{
  const m=[0,2,0,0,-1,.2,0,0,.3,0,1,0,400,-200,80,1];
  const r=recipe(box('a',[30,4,2],[120,60,20],[15,32,54]),box('b',[0,0,0],[12,25,35]));
  verify(r,m,1,-15,.4);
  verify(r,m,0,12,.1);
});

test('invalid edits, mesh damage and triangle inversion fail closed',()=>{
  const r=recipe(box('a',[0,0,0],[100,30,10]));
  for (const change of [{axis:2},{target:NaN},{target:126},{target:74},{protect:.41},{protect:null}])
    assert.throws(()=>Span.apply(r,null,{axis:0,target:110,...change}));
  assert.throws(()=>Span.apply(r,Array(16).fill(0),{axis:0,target:110}));
  assert.throws(()=>Span.apply(recipe({id:'a',kind:'box',size:[100,30,10]}),null,{axis:0,target:110}),/網格/);
  const tri={id:'b',kind:'mesh',vertices:[[-50,0,0],[0,50,0],[20,71,0]],position:[-15,35.5,0],faces:[[0,1,2]]};
  assert.throws(()=>Span.apply(recipe(...r.parts,tri),null,{axis:0,target:120}),/翻面/);
  tri.faces=[[0,1,1]];
  assert.throws(()=>Span.apply(recipe(tri),null,{axis:0,target:80}),/網格/);
});

for (const name of ['Calicut','Everse','Meja-A1','Morton']) {
  const file = require('node:path').join(__dirname,'../outputs/v0.9.0',name+'.autosad.json');
  test(name+' width and depth +20 mm',{skip:!fs.existsSync(file)},()=>{
    const {recipe:r,root_transform:m}=JSON.parse(fs.readFileSync(file,'utf8'));
    const out=verify(r,m,0,20);
    if (name==='Meja-A1') close(G.buildRecipe(out.recipe,m).dimensions[0],566.1);
    verify(r,m,1,20);
  });
}
