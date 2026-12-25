'use strict';
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const fixturePath = path.join(__dirname, '../outputs/v1.7.0-blind/poaeng/clean/clean.recipe.json');
if (!fs.existsSync(fixturePath)) {
  test('bent grain regression (local fixture)', { skip: 'local fixture not present' }, () => {});
} else {
  
  
  const assert = require('node:assert/strict');
  const test = require('node:test');
  const {parts} = require('../outputs/v1.7.0-blind/poaeng/clean/clean.recipe.json');
  const original = require('../scripts/product/grain.cjs');
  const {project} = require('../scripts/product/bent_grain.cjs');
  const {metrics} = require('../scripts/product/grain_metrics.cjs');
  
  const scale = [680,820,1000].map((mm,i)=>{
    const values=parts.flatMap(p=>p.vertices.map(v=>v[i]+p.position[i]));
    return mm/(Math.max(...values)-Math.min(...values));
  });
  
  for (const id of ['part_03','part_04']) {
    const source=parts.find(p=>p.id===id);
    for (const mode of ['clean','scaled','foot']) {
      test(id+' '+mode,()=>{
        const part=mode==='clean'?source:{...source,vertices:source.vertices.map(([x,y,z])=>{
          // Simulate a gradual 3 mm correction at the rear runner tip.
          const lift=mode==='foot' && z < -270 ? 3*Math.max(0,(y-150)/175) : 0;
          return [x*scale[0],y*scale[1],z*scale[2]+lift];
        })};
        const before=JSON.stringify(part);
        const uv=project(part);
        assert.equal(JSON.stringify(part),before);
        const old=metrics(part,original.project(part)), current=metrics(part,uv);
        for (const key of ['seams','seamMM','stretched','distorted'])
          assert.ok(current[key]<old[key],key);
        console.log(id,mode,old,current);
  
        // Local YZ landmarks at the runner, upright and arm. Check progression
        // on the outside face independently of the seam and stretch scores.
        const u=[];
        part.faces.forEach((face,i)=>face.forEach((v,j)=>{u[v]=780*uv[i][j][0];}));
        let last;
        for(const [y,z] of [[260,-305],[-190,-305],[-275,-190],[-282,70],[-180,155],[170,204],[285,280]]) {
          const distance=([x,a,b])=>Math.hypot(Math.abs(x)-193,a-y,b-z);
          const ds=source.vertices.map(distance);
          const value=u[ds.indexOf(Math.min(...ds))];
          assert.ok(Number.isFinite(value));
          if(last!==undefined) assert.ok(value>last);
          last=value;
        }
      });
    }
  }
  
  test('ordinary parts retain the existing projection',()=>{
    const part=parts.find(p=>p.id==='part_09');
    assert.deepEqual(project(part),original.project(part));
  });
}
