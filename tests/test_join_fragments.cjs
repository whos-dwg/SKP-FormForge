const test = require('node:test');
const assert = require('node:assert/strict');
const Join = require('../extension/autosad_furniture_studio/ui/join_fragments.js');
const G = require('../extension/autosad_furniture_studio/ui/model_viewport.js').geometry;
const Data = require('../extension/autosad_furniture_studio/ui/workspace.js');

const recipe = (...parts) => ({version:1,unit:'mm',name:'椅腳',parts});
const body = (id='foot') => ({
  id,kind:'mesh',vertices:[[-5,-5,0],[5,-5,0],[5,5,0],[-5,5,0]],
  faces:[[0,1,2],[0,2,3]],color:[12,34,56],material_group:'木',
  uvs:[[0,0],[1,0],[1,1],[0,1]]
});
const chip = () => ({
  id:'chip',kind:'mesh',vertices:[[-.2,-.2,0],[.2,-.2,0],[.2,.2,0]],
  faces:[[0,1,2]],uvs:[[1,1],[0,1],[1,0]],material_group:'暫存'
});

function corners(r,t) {
  return Data.validate(r,t).recipe.parts.flatMap(p=>p.faces.flatMap(f=>f.map(i=>[
    ...G.transformPoint(p.vertices[i],p.rotation,p.position,t).map(x=>Math.round(x*1e8)),
    ...p.uvs[i]
  ])));
}

test('rotated shared edge preserves winding, world coordinates and UV after recentering',()=>{
  const b=body(), a=chip();
  b.vertices.splice(2,0,[5,-4.6,0]);
  b.uvs.splice(2,0,[1,.04]);
  b.faces=[[0,1,2],[0,2,3],[0,3,4]];
  b.rotation=[27,13,-38];
  b.position=[12,4,8];
  a.rotation=b.rotation;
  a.position=G.transformPoint([5.2,-4.8,0],b.rotation,b.position);
  a.vertices=[[-.2,-.2,0],[.2,-.2,0],[-.2,.2,0]];
  const t=[0,2,0,0,-1,0,0,0,0,0,.7,0,100,23,54,1];
  const r=recipe(b,a), before=JSON.stringify([r,t]);
  const out=Join.apply(r,t);
  assert.deepEqual(out.merged,[{id:'chip',into:'foot'}]);
  assert.deepEqual(out.root_transform,t);
  assert.deepEqual(corners(out.recipe,t),corners(r,t));
  assert.deepEqual(out.recipe.parts[0].color,b.color);
  assert.equal(out.recipe.parts[0].material_group,'木');
  assert.equal(JSON.stringify([r,t]),before);
});

test('connected two-face patch fits with distinct rotations and matching PBR channels',()=>{
  const a=chip(), b=body();
  a.rotation=[0,0,90];
  a.vertices.push([-.2,.2,0]);
  a.uvs.push([.2,.3]);
  a.faces.push([0,2,3]);
  a.pbr_textures={normal:'n.png',ao:'a.png'};
  b.pbr_textures={ao:'a.png',normal:'n.png'};
  const r=recipe(b,a), out=Join.apply(r);
  assert.equal(out.recipe.parts.length,1);
  assert.deepEqual(corners(out.recipe,null),corners(r,null));
});

for (const [name,change] of Object.entries({
  isolated:a=>a.position=[0,0,.1],
  ambiguous:(a,b,r)=>r.parts.push(body('second')),
  opacity:a=>a.opacity=.6,
  uv:a=>delete a.uvs,
  pbr:a=>a.pbr_textures={normal:'n.png'},
  pointOnly:a=>{ a.vertices=[[-.2,-.2,-.4],[.2,-.2,.4],[.2,.2,.4]]; a.position=[0,0,.4]; },
  budget:(a,b)=>{ while(b.vertices.length<G.limits.cloudPartVertices){ b.vertices.push([0,0,0]); b.uvs.push([0,0]); } }
})) test('preserves fragment when '+name,()=>{
  const a=chip(), b=body(), r=recipe(b,a);
  change(a,b,r);
  const out=Join.apply(r);
  assert.deepEqual(out.merged,[]);
  assert.deepEqual(out.skipped,['chip']);
  assert.match(out.warnings[0],/保留碎片/);
  assert.deepEqual(out.recipe,Data.validate(r).recipe);
});
