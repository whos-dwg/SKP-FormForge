'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { geometry } = require('../extension/autosad_furniture_studio/ui/model_viewport.js');
const CanvasSample = require('../extension/autosad_furniture_studio/ui/sample.js');

test('offline chair has fixed dimensions and independent, editable parts', () => {
  const recipe = CanvasSample(), original = CanvasSample();
  recipe.parts[0].color[0] = 5;
  recipe.parts[0].vertices[0][1] += 25;
  assert.deepEqual(original, CanvasSample());
  assert.notDeepEqual(original, recipe);
  const scene = geometry.buildRecipe(original);
  assert.deepEqual(scene.warnings, []);
  assert.deepEqual(scene.dimensions, [720,750,790]);
  assert.equal(scene.parts.length,19);
  const feet = scene.parts.filter(p => /_(fore|hind)$/.test(p.id));
  assert.equal(feet.length,4);
  for (const part of feet) assert.ok(Math.abs(part.bounds.min[2])<1e-8);
  const baked = geometry.bakeRecipe(original);
  assert.deepEqual(geometry.buildRecipe(baked).dimensions,scene.dimensions);
});

test('chair mesh edges have two opposing faces and outward winding', () => {
  for(const part of CanvasSample().parts) {
    const edges = new Map();
    let volume6 = 0;
    for(const face of part.faces) {
      const [a,b,c] = face.map(i => part.vertices[i]);
      volume6 += a[0]*(b[1]*c[2]-b[2]*c[1])+a[1]*(b[2]*c[0]-b[0]*c[2])+a[2]*(b[0]*c[1]-b[1]*c[0]);
      for(let j=0; j<3; ++j) {
        const from=face[j],to=face[(j+1)%3],key=from+'-'+to;
        assert.ok(!edges.has(key),part.id+' repeated edge '+key);
        edges.set(key,to+'-'+from);
      }
    }
    assert.ok(volume6>0,part.id);
    for(const edge of edges.values()) assert.ok(edges.has(edge),part.id+' unpaired edge '+edge);
  }
});

test('SketchUp Ruby recipe validator accepts complete chair geometry', t => {
  const code = 'require "json"; require_relative "extension/autosad_furniture_studio/recipe"; r=Autosad::FurnitureStudio::Recipe; puts r.validate(JSON.parse(STDIN.read))["parts"].length';
  const result = spawnSync('ruby',['-e',code],{cwd:require('node:path').join(__dirname,'..'), encoding:'utf8', input:JSON.stringify(CanvasSample())});
  if(result.error?.code==='ENOENT')return t.skip('Ruby not installed');
  assert.equal(result.status,0,result.stderr);
  assert.equal(result.stdout.trim(),'19');
});
