'use strict';
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const fixturePath = path.join(__dirname, '../outputs/v1.7.0-blind/poaeng/clean/clean.recipe.json');
if (!fs.existsSync(fixturePath)) {
  test('POÄNG back rails regression (local fixture)', { skip: 'local fixture not present' }, () => {});
} else {
  
  
  const test = require('node:test');
  const assert = require('node:assert/strict');
  const {addRails} = require('../scripts/product/poang_back.cjs');
  const workspace = require('../extension/autosad_furniture_studio/ui/workspace.js');
  const M = require('../extension/autosad_furniture_studio/ui/mesh_contact.js');
  const source = require('../outputs/v1.7.0-blind/poaeng/clean/clean.recipe.json');
  
  function checkSolid({vertices, faces}) {
    const edges = new Set();
    let volume6 = 0;
    for (const face of faces) {
      const [a,b,c] = face.map(i => vertices[i]);
      assert.ok(M.norm(M.cross(M.sub(b,a),M.sub(c,a))) > 1e-6);
      volume6 += M.dot(a,M.cross(b,c));
      face.forEach((i,k) => edges.add([i,face[(k+1)%3]].join(',')));
    }
    assert.equal(edges.size, 3*faces.length);
    for (const edge of edges) assert.ok(edges.has(edge.split(',').reverse().join(',')));
    assert.ok(volume6 > 0);
    const {lo,hi} = M.bounds(vertices);
    assert.ok(M.norm(M.add(lo,hi)) < 1e-8);
  }
  
  test('POÄNG preserves the original mesh and envelope and joins six rail ends', () => {
    const original = structuredClone(source);
    const result = addRails(source);
    assert.deepEqual(source,original);
    assert.deepEqual(result.parts.slice(0,-3),original.parts);
    assert.deepEqual(result.parts.slice(-3).map(p=>p.id), ['rail_01','rail_02','rail_03']);
    const parts = workspace.validate(result).recipe.parts;
    const trees = new Map(parts.map(p => [
      p.id, M.mesh(p.vertices.map(v => M.add(v,p.position)),p.faces).tree
    ]));
    const envelope = M.bounds(original.parts.flatMap(p => [trees.get(p.id).lo,trees.get(p.id).hi]));
    const wood = original.parts.find(p => p.id === 'part_03');
    const rails = parts.slice(-3);
    assert.equal(new Set(rails.map(p=>p.name)).size,3);
    for (const [i,p] of rails.entries()) {
      checkSolid(p);
      assert.deepEqual(p.rotation,[0,0,0]);
      assert.deepEqual(p.color,wood.color);
      assert.equal(p.material_group,wood.material_group);
      const tree = trees.get(p.id);
      for (const axis of [0,1,2]) {
        assert.ok(tree.lo[axis] >= envelope.lo[axis] && tree.hi[axis] <= envelope.hi[axis]);
      }
      const sides = i === 0 ? ['part_12','part_07'] : ['part_13','part_14'];
      sides.forEach((id,k) => {
        const hit = M.contact(tree,trees.get(id),0);
        assert.ok(hit && Math.abs(hit[0] - (k ? tree.hi : tree.lo)[0]) < 20, p.id+' '+id);
      });
      for (const id of ['part_01','part_05','part_06']) {
        assert.equal(M.contact(tree,trees.get(id),.1),null,p.id+' '+id);
      }
      assert.ok(M.gap(tree,trees.get(i ? 'part_05' : 'part_06'),2));
    }
  });
}
