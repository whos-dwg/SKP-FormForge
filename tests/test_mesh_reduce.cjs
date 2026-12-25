'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const Reduce=require('../extension/autosad_furniture_studio/ui/mesh_reduce.js');
const Data=require('../extension/autosad_furniture_studio/ui/workspace.js');
const G=require('../extension/autosad_furniture_studio/ui/model_viewport.js').geometry;

function grid() {
  const vertices=[], faces=[], uvs=[];
  for (let y=0;y<=10;y++) for (let x=0;x<=10;x++) {
    const i=vertices.length;
    vertices.push([x-5,y-5,0]);
    uvs.push([x/10,y/10]);
    if (x && y) faces.push([i-12,i-11,i],[i-12,i,i-1]);
  }
  return {version:1,unit:'mm',name:'網格',parts:[{kind:'mesh',id:'panel',name:'面板',
    vertices,faces,uvs,material_group:'wood',rotation:[15,30,45],position:[0,0,5],
    pbr_textures:{base_color:'wood.png'},color:[11,22,33]}]};
}

function topology(p,ids) {
  const edges=new Map();
  for (const face of p.faces) for (let i=0;i<3;i++) {
    const a=ids[face[i]], b=ids[face[(i+1)%3]];
    const key=Math.min(a,b)*100000+Math.max(a,b);
    edges.set(key,(edges.get(key)||0)+1);
  }
  return {euler:p.vertices.length-edges.size+p.faces.length,
    exceptional:[...edges].filter(([,n])=>n!==2).sort((a,b)=>a[0]-b[0])};
}

function verify(data,out) {
  const clean=Data.validate(data.recipe,data.root_transform);
  Data.validate(out.recipe,out.root_transform);
  assert.deepEqual(out.root_transform,clean.root_transform);
  assert.equal(out.recipe.parts.length,clean.recipe.parts.length);
  out.recipe.parts.forEach((p,i)=>{
    const original=clean.recipe.parts[i];
    const metadata=({vertices,faces,uvs,...rest})=>rest;
    assert.deepEqual(metadata(p),metadata(original));
    let j=0;
    const ids=p.vertices.map((v,k)=>{
      while (j<original.vertices.length && (!v.every((x,d)=>Math.abs(original.vertices[j][d]-x)<1e-8) ||
        (p.uvs && !p.uvs[k].every((x,d)=>x===original.uvs[j][d])))) j++;
      assert.ok(j<original.vertices.length);
      return j++;
    });
    assert.deepEqual(topology(p,ids),topology(original,original.vertices.map((_,k)=>k)));
    const bounds=q=>G.bounds(q.vertices.map(v=>G.transformPoint(v,q.rotation,q.position,out.root_transform)));
    for (const key of ['min','max']) bounds(p)[key].forEach((x,d)=>assert.ok(Math.abs(x-bounds(original)[key][d])<1e-8));
  });
}

test('rotated textured grid keeps UVs, winding, boundary and transformed bounds',()=>{
  const recipe=grid(), root=G.identity.slice();
  root[0]=2; root[14]=87;
  const snapshot=JSON.stringify({recipe,root});
  const out=Reduce.apply(recipe,root,{ratio:0.75});
  assert.equal(JSON.stringify({recipe,root}),snapshot);
  assert.deepEqual(out.stats,{before:200,after:150});
  assert.deepEqual(out.warnings,[]);
  verify({recipe,root_transform:root},out);
  const p=out.recipe.parts[0];
  for (const [i,j,k] of p.faces) {
    const [a,b,c]=[i,j,k].map(n=>p.vertices[n]);
    assert.ok((b[0]-a[0])*(c[1]-a[1])>(b[1]-a[1])*(c[0]-a[0]));
  }
});

test('sharp folds and coincident seam vertices survive',()=>{
  const recipe=grid(), p=recipe.parts[0];
  delete p.uvs;
  p.vertices.forEach(v=>{v[2]=Math.abs(v[0]);});
  p.vertices.push(p.vertices[58].slice());
  const out=Reduce.apply(recipe,null,{ratio:0.5});
  const vertices=out.recipe.parts[0].vertices;
  assert.equal(vertices.filter(v=>v[0]===0).length,11);
  assert.equal(vertices.filter(v=>v[0]===-2 && v[1]===0).length,2);
  assert.ok(out.stats.after<200);
});

test('unsupported inputs fail explicitly and protected geometry warns',()=>{
  const recipe=grid();
  for (const ratio of [0.49,0.951,NaN,'0.8']) assert.throws(()=>Reduce.apply(recipe,null,{ratio}),/比例/);
  const p=recipe.parts[0];
  p.faces=[[0,1,12],[0,12,11],[3,4,15],[3,15,14]];
  const out=Reduce.apply(recipe,null,{ratio:0.5});
  assert.equal(out.stats.after,4);
  assert.match(out.warnings[0],/未達/);
  recipe.parts=[{kind:'box',id:'box',name:'盒',size:[10,10,10]}];
  assert.throws(()=>Reduce.apply(recipe,null,{ratio:0.5}),/轉為網格/);
});

for (const name of ['Meja-A1','Everse','Morton','Calicut']) {
  const file=path.join(__dirname,'../outputs/v0.9.0',name+'.autosad.json');
  test(name+' preserves part metadata, UV correspondence and topology',{skip:!fs.existsSync(file)},t=>{
    const data=JSON.parse(fs.readFileSync(file,'utf8'));
    const out=Reduce.apply(data.recipe,data.root_transform,{ratio:0.5});
    t.diagnostic(JSON.stringify(out.stats));
    assert.ok(out.stats.after<out.stats.before && out.stats.after>=out.stats.before/2);
    assert.equal(out.warnings.length,Number(out.stats.after>Math.ceil(out.stats.before/2)));
    verify(data,out);
  });
}

test('browser UMD exposes MeshReduce and respects the 95% upper bound',()=>{
  const window={CanvasData:Data,FurnitureGeometry:G};
  const src=fs.readFileSync(require.resolve('../extension/autosad_furniture_studio/ui/mesh_reduce.js'),'utf8');
  require('node:vm').runInNewContext(src,{window});
  const out=window.MeshReduce.apply(grid(),null,{ratio:0.95});
  assert.equal(out.stats.after,190);
  assert.equal(out.recipe.parts[0].faces.length,190);
});
