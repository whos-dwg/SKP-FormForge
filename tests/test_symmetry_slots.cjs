'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {suggest,apply} = require('../extension/autosad_furniture_studio/ui/symmetry_slots.js');

function post(id,x,y,z=150,h=300) {
  const vertices = [-h/2,h/2].flatMap(k => [[-15,-15,k],[15,-15,k],[15,15,k],[-15,15,k]]);
  const faces = [[0,2,1],[0,3,2],[4,5,6],[4,6,7]];
  for (let i=0;i<4;i++) {
    const j = (i+1)%4;
    faces.push([i,j,j+4],[i,j+4,i+4]);
  }
  return {id,kind:'mesh',position:[x,y,z],rotation:[0,0,0],vertices,faces,
    material_group:'A',color:[65,75,85]};
}
function fixture() {
  const mismatch = {...post('delta',200,160),material_group:'B',color:[220,200,180]};
  return {parts:[post('alpha',-200,-160),post('beta',200,-160),post('gamma',-200,160),mismatch]};
}

test('three consistent supports determine direction even with a root transform',()=>{
  const r = fixture(), before = structuredClone(r);
  const matrix = [-1,0,0,0,0,-1,0,0,0,0,1,0,1100,200,30,1];
  const {links} = suggest(r,matrix,{gamma:[60,70,80],delta:[70,80,90]});
  assert.deepEqual(links.map(l=>[l.id,l.source]),[['delta','gamma']]);
  const out = apply(r,links);
  assert.deepEqual(out.parts[3],{...r.parts[3],material_group:'A',color:[65,75,85]});
  assert.notEqual(out.parts[3].color,r.parts[2].color);
  assert.deepEqual(r,before);
  assert.deepEqual(suggest(out,matrix).links,[]);
});

test('same bounds with tapered surface, duplicate matches or conflicting feet remain unresolved',()=>{
  const r = fixture();
  for (const v of r.parts[3].vertices.slice(4)) { v[0]*=.1; v[1]*=.1; }
  assert.deepEqual(suggest(r).links,[]);
  const duplicate = fixture();
  duplicate.parts.push(post('extra',-200,160));
  assert.deepEqual(suggest(duplicate).links,[]);
  const tie = fixture();
  tie.parts[0].material_group='B';
  assert.deepEqual(suggest(tie).links,[]);
});

test('opposite samples, PBR and opacity differences veto a match',()=>{
  const r=fixture(), {links}=suggest(r);
  const veto=suggest(r,null,{delta:[230,45,20],gamma:[25,45,220]});
  assert.deepEqual(veto.links,[]);
  assert.ok(veto.warnings.length);
  for (const index of [2,3]) for (const patch of [{opacity:.7},{pbr_textures:{normal:'map'}}]) {
    const copy=fixture();
    Object.assign(copy.parts[index],patch);
    assert.deepEqual(suggest(copy).links,[]);
    assert.deepEqual(apply(copy,links),copy);
  }
});

const file=path.join(__dirname,'../outputs/v1.3.0-blind/ekenaeset/clean/clean.recipe.json');
test('split side frame and rear support share a single opposite mesh',{skip:!fs.existsSync(file)},()=>{
  const r=JSON.parse(fs.readFileSync(file,'utf8')), before=JSON.stringify(r);
  const {links}=suggest(r,null);
  assert.deepEqual(links.map(l=>[l.id,l.source]),[['part_06','part_03'],['part_12','part_03']]);
  const source=r.parts.find(p=>p.id==='part_03');
  for (const accepted of [[],links.slice(1),links]) {
    const out=apply(r,accepted);
    assert.deepEqual(out.parts,r.parts.map(p=>accepted.some(l=>l.id===p.id)
      ? {...p,color:source.color,material_group:source.material_group} : p));
  }
  assert.equal(JSON.stringify(r),before);
});

const old=path.join(__dirname,'../outputs/v1.3.0/KRYLBO.recipe.json');
test('KRYLBO retains existing slots',{skip:!fs.existsSync(old)},()=>{
  assert.deepEqual(suggest(JSON.parse(fs.readFileSync(old,'utf8'))).links,[]);
});
