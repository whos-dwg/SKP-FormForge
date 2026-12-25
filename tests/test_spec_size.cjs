'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const ui = '../extension/autosad_furniture_studio/ui/';
const G = require(ui+'model_viewport').geometry;
const Data = require(ui+'workspace');
const Spec = require(ui+'spec_size');
const recipe = (...parts) => ({version:1,unit:'mm',name:'測試',parts});
const box = (id,position,size,rotation=[0,0,0]) =>
  ({id,position,rotation,kind:'mesh',...G.meshForPart({kind:'box',size})});
const close = (a,b) => assert.ok(Math.abs(a-b)<1e-6,a+' ≠ '+b);
const vector = (a,b) => a.forEach((n,i) => close(n,b[i]));
const metadata = ({vertices,position,...rest}) => rest;

function verify(r,m,targets,api=Spec) {
  const snapshot = structuredClone([r,m,targets]);
  const start = G.buildRecipe(r,m);
  const result = api.apply(r,m,targets);
  assert.deepEqual([r,m,targets],snapshot);
  assert.deepEqual(result.root_transform,m);
  assert.deepEqual(result.recipe.parts.map(metadata),Data.validate(r,m).recipe.parts.map(metadata));
  const end = G.buildRecipe(result.recipe,m);
  vector(result.before,start.dimensions);
  vector(result.after,end.dimensions);
  vector(end.dimensions,['width','depth','height'].map((k,i)=>targets[k]??start.dimensions[i]));
  vector(end.bounds.center.slice(0,2),start.bounds.center);
  close(end.bounds.min[2],start.bounds.min[2]);
  assert.ok(result.warnings.every(s=>/[一-龥]/.test(s)));
  return result;
}

test('UMD, rigid feet, shared vertices, UV and material',()=>{
  const window = {FurnitureGeometry:G,CanvasData:Data,MeshContact:require(ui+'mesh_contact.js')};
  vm.runInNewContext(fs.readFileSync(require.resolve(ui+'spec_size'),'utf8'),{window});
  const foot = box('foot',[-45,-45,5],[10,10,10]);
  foot.uvs = foot.vertices.map(([x,y])=>[x,y]);
  foot.pbr_textures = {base_color:'wood.png'};
  foot.opacity = .8;
  const r = recipe(foot,box('rail',[5,-45,5],[90,10,10]),box('top',[0,0,95],[100,100,10]));
  const out = verify(r,null,{width:115,depth:90,height:110},window.SpecSize);
  const [a,b,c] = out.recipe.parts;
  vector(a.position,[-52.5,-40,5]);
  assert.deepEqual(a.vertices,foot.vertices);
  close(G.bounds(c.vertices).size[2],10);
  const joint = p => p.vertices.map(v=>G.transformPoint(v,p.rotation,p.position));
  assert.equal(joint(a).filter(v=>joint(b).some(w=>w.every((n,i)=>Math.abs(n-v[i])<1e-6))).length,4);
  assert.ok(out.warnings.length);
});

test('rotated parts, shear, translation, scale, omitted axes and recentering',()=>{
  const m=[0,2,0,0,-1,.2,0,0,.3,0,1,0,400,-200,80,1];
  const r=recipe(box('a',[30,4,2],[120,60,20],[15,32,54]),box('b',[0,0,0],[12,25,35]));
  const [w,d,h]=G.buildRecipe(r,m).dimensions;
  verify(r,m,{height:h*1.1});
  verify(r,m,{width:w*.96,depth:d*1.04});
  const same=verify(r,m,{height:h});
  G.buildRecipe(same.recipe,m).vertices.forEach((v,i)=>vector(v,G.buildRecipe(r,m).vertices[i]));
});

test('invalid targets, singular root, primitives and inverted triangles are rejected',()=>{
  const r=recipe(box('a',[0,0,0],[100,30,10]));
  for (const t of [null,{}, {x:120}, ...[0,NaN,Infinity,'100',121,79,10001].map(width=>({width}))])
    assert.throws(()=>Spec.apply(r,null,t));
  assert.throws(()=>Spec.apply(r,Array(16).fill(0),{width:110}));
  assert.throws(()=>Spec.apply(recipe({id:'a',kind:'box',size:[100,30,10]}),null,{width:110}),/網格/);
  const tri={id:'b',kind:'mesh',vertices:[[-50,0,0],[0,50,0],[20,71,0]],position:[-15,35.5,0],faces:[[0,1,2]]};
  assert.throws(()=>Spec.apply(recipe(...r.parts,tri),null,{width:120}),/翻面/);
});

for (const [name,file,width,depth] of [
  ['EKENÄSET','v1.3.0-blind/ekenaeset/clean/clean',650,740],
  ['KRYLBO','v1.3.0/KRYLBO',550,510]
]) {
  const input=path.join(__dirname,'../outputs/'+file+'.recipe.json');
  test(name+' manufacturer dimensions',{skip:!fs.existsSync(input)},()=>{
    const r=JSON.parse(fs.readFileSync(input,'utf8'));
    const out=verify(r,null,{width,depth,height:750});
    console.log(name,out.before,out.after,out.warnings);
  });
}
