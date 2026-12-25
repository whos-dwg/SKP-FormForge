'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {project} = require('../scripts/product/grain.cjs');
const {metrics,legacy}=require('../scripts/product/grain_metrics.cjs');
function rail() {
  const vertices = [], faces = [];
  for (let i = 0; i <= 10; i++) {
    for (const [x,z] of [[-15,-25],[15,-25],[15,25],[-15,25]]) {
      vertices.push([x,i*78*0.96-z*0.28,i*78*0.28+z*0.96]);
    }
    if (!i) continue;
    for (let j = 0; j < 4; j++) {
      const a = (i-1)*4+j, b = (i-1)*4+(j+1)%4;
      faces.push([a,b,b+4],[a,b+4,a+4]);
    }
  }
  return {id:'part_04',vertices,faces};
}

test('inclined rail preserves scale, longitudinal direction and one seam', () => {
  const p = rail(), copy = structuredClone(p);
  const uv = project(p);
  assert.deepEqual(p,copy);
  const stats = metrics(p,uv);
  assert.equal(stats.seams,10);
  assert.equal(stats.stretched,0);
  for (let i = 0; i < uv.length; i += 2) {
    const [a,b,c] = uv[i];
    assert.ok(Math.abs(c[0]-b[0]-0.1) < 1e-10);
    assert.ok(Math.abs(c[1]-b[1]) < 1e-10);
    assert.ok(Math.abs(Math.abs(b[1]-a[1])*205-(i%4 ? 50 : 30)) < 1e-8);
  }
  assert.ok(stats.seams < metrics(p,legacy(p)).seams);
});

const fixture = '../outputs/product-1/final.json';
test('product-1 wood shared edges', {skip: !require('fs').existsSync(require('path').resolve(__dirname,fixture))}, () => {
  const parts = require(fixture).parts.filter(p => p.name.startsWith('Wood '));
  const sums = [{},{}];
  for (const p of parts) {
    const stats = [legacy,project].map((fn,i) => {
      const m = metrics(p,fn(p));
      for (const k in m) sums[i][k] = (sums[i][k] || 0)+m[k];
      return m;
    });
    console.log(p.name,stats.map(m => m.seams));
  }
  console.log('total',...sums);
  assert.ok(sums[1].seamMM < sums[0].seamMM);
  assert.ok(sums[1].seams < sums[0].seams);
  assert.ok(sums[1].distorted < 0.05*sums[1].area);
});
