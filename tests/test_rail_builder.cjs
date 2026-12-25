'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ui = '../extension/autosad_furniture_studio/ui/';
const G = require(ui+'model_viewport').geometry;
const M = require(ui+'mesh_contact');
const B = require(ui+'rail_builder');
const file = path.join(__dirname,'../outputs/v1.7.0-blind/poaeng/clean/clean.recipe.json');
const points = p => p.vertices.map(v=>M.add(v,p.position));
const tree = p => M.mesh(points(p),p.faces).tree;
const near = (a,b) => assert.ok(Math.abs(a-b)<1e-6,a+' vs '+b);
const identity = Array.from({length:16},(_,i)=>+(i%5===0));
const options = {leftIds:['rail_1'],rightIds:['R'],levels:[200],height:42,depth:15,
  bow:12,slot:'彎木',color:[171,125,88]};

function frame(id,x) {
  const {vertices,faces} = G.meshForPart({kind:'box',size:[30,24,400]});
  return {id,name:id,kind:'mesh',position:[x,40,200],rotation:[0,0,0],color:[1,2,3],
    vertices:vertices.map(([x,y,z])=>[x,y+.2*z,z]),faces};
}
const sample = () => ({name:'test',unit:'mm',version:1,parts:[frame('rail_1',-200),frame('R',200)]});

test('offline script exposes RailBuilder after CanvasData and MeshContact',()=>{
  const window = {CanvasData:require(ui+'workspace'),MeshContact:M};
  const source = fs.readFileSync(require.resolve(ui+'rail_builder'),'utf8');
  require('node:vm').runInNewContext(source,{window});
  const out = window.RailBuilder.build(sample(),null,options);
  assert.equal(out.ids[0],'rail_2');
  assert.equal(out.root_transform,null);
});

test('inclined supports, rounded closed rail, exact bow and distinct IDs',()=>{
  const r = sample(), before = structuredClone(r);
  const out = B.build(r,identity,options);
  assert.deepEqual(r,before);
  assert.deepEqual(out.root_transform,identity);
  assert.deepEqual(out.ids,['rail_2']);
  const p = out.recipe.parts.at(-1), v = points(p);
  assert.equal(p.material_group,options.slot);
  assert.deepEqual(p.color,options.color);
  const mesh = tree(p);
  for (const side of r.parts) assert.ok(M.contact(mesh,tree(side),1e-7));
  near(v[0][0],-191);
  near(v.at(-1)[0],191);
  near(v[16*16][1]-v[0][1],12);
  near((v[0][1]-v[15][1])/(v[0][2]-v[15][2]),.2);
  near(mesh.hi[2]-mesh.lo[2],42);
  near(v[0][1]-v[7][1],15);
  const edges = new Map();
  for (const f of p.faces) for (let j=0;j<3;j++) {
    const key = [f[j],f[(j+1)%3]].sort().join('/');
    edges.set(key,(edges.get(key)||0)+1);
  }
  assert.ok([...edges.values()].every(n=>n===2));
  assert.equal(B.build(r,null,{...options,levels:[40,100,160,220,280,340]}).ids.length,6);
});

test('invalid selection, orientation, transform and impossible joins fail without mutation',()=>{
  const r = sample(), before = structuredClone(r);
  for (const change of [{levels:[]},{levels:[160,180]},{levels:[390]},{levels:[NaN]},
    {levels:[30,80,130,180,230,280,330]},{leftIds:[]},{rightIds:['missing']},
    {rightIds:['rail_1']},{leftIds:['R'],rightIds:['rail_1']},{height:0},{bow:-1},
    {slot:' '},{color:[300,1,2]}]) assert.throws(()=>B.build(r,null,{...options,...change}));
  assert.throws(()=>B.build(r,[2,...identity.slice(1)],options),/根變換/);
  assert.deepEqual(r,before);
  r.parts.push(frame('obstruction',0));
  r.parts[2].position[1]+=30;
  assert.throws(()=>B.build(r,null,options),/無法接觸/);
  r.parts[0].rotation[0]=10;
  assert.throws(()=>B.build(r,null,options),/旋轉/);
});

test('scan joins both selected frame sections and clears cushion triangles',{skip:!fs.existsSync(file)},t=>{
  const r = JSON.parse(fs.readFileSync(file,'utf8'));
  const settings = {...options,leftIds:['part_12','part_13'],rightIds:['part_07','part_14'],levels:[442,752,905]};
  const out = B.build(r,null,settings);
  assert.deepEqual(out.recipe.parts.slice(0,r.parts.length),r.parts);
  assert.equal(out.ids.length,3);
  assert.match(out.warnings.join(' '),/後深/);
  t.diagnostic(out.warnings.join(' '));
  const trees = new Map();
  function part(id) {
    if (!trees.has(id)) trees.set(id,tree(out.recipe.parts.find(p=>p.id===id)));
    return trees.get(id);
  }
  out.ids.forEach((id,i)=>{
    const mesh = part(id), z = settings.levels[i];
    near((mesh.lo[2]+mesh.hi[2])/2,z);
    for (const side of [settings.leftIds,settings.rightIds])
      assert.ok(M.contact(mesh,part(side[Number(i>0)]),1e-7));
    const pad = part(i?'part_05':'part_06');
    assert.equal(M.contact(mesh,pad,1e-6),null);
    const gap = M.gap(mesh,pad,20).distance;
    assert.ok(gap>.1);
    t.diagnostic(z+' mm, cushion gap '+gap.toFixed(3)+' mm');
  });
  assert.throws(()=>B.build(r,null,{...settings,bow:0}),/無法接觸/);
});
