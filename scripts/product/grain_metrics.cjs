'use strict';
const assert=require('node:assert/strict');
const sub = (a,b) => a.map((x,i) => x-b[i]);
const length = a => Math.hypot(...a);

// Studio.cs Sample, using the product-1 part numbering.
function legacy(part) {
  const id = Number(part.id.split('_')[1]);
  return part.faces.map(face => {
    const tri = face.map(i => part.vertices[i]);
    const a = sub(tri[1],tri[0]), b = sub(tri[2],tri[0]);
    const n = [0,1,2].map(i => {
      const j = (i+1)%3, k = (i+2)%3;
      return Math.abs(a[j]*b[k]-a[k]*b[j]);
    });
    const axis = n.indexOf(Math.max(...n));
    let u = id === 9 ? 0 : id >= 3 && id <= 6 ? 1 : 2;
    if (u === axis) u = (axis+1)%3;
    return tri.map(p => [p[u]/780,p[3-u-axis]/205]);
  });
}

// Both endpoints must agree up to the SAME integer tile translation.
function metrics(part, mapping) {
  assert.equal(mapping.length,part.faces.length);
  const edges = new Map();
  let shared = 0, seams = 0, seamMM = 0, stretched = 0;
  let area = 0, distorted = 0;
  part.faces.forEach((face,i) => {
    assert.equal(mapping[i].length,3);
    const [a,b,c] = face.map(j => part.vertices[j]);
    const x = sub(b,a), y = sub(c,a);
    const mm2 = Math.hypot(...x.map((v,j) => v*y[(j+1)%3]-x[(j+1)%3]*y[j]))/2;
    const [p,q,r] = mapping[i];
    const tex = Math.abs((q[0]-p[0])*(r[1]-p[1])-(r[0]-p[0])*(q[1]-p[1]))*780*205/2;
    area += mm2;
    if (tex > 2*mm2 || tex < 0.5*mm2) distorted += mm2;
    face.forEach((v,j) => {
      const k = (j+1)%3, w = face[k];
      const key = [Math.min(v,w),Math.max(v,w)].join('/');
      const pair = [mapping[i][j],mapping[i][k]];
      assert.equal(pair[0].length,2);
      assert.ok(pair[0].every(Number.isFinite));
      if (v > w) pair.reverse();
      const mm = length(sub(part.vertices[v],part.vertices[w]));
      const [du,dv] = sub(...pair);
      if (Math.hypot(780*du,205*dv) > 2*mm+1e-6) stretched++;
      if (!edges.has(key)) return edges.set(key,pair);
      shared++;
      const prev = edges.get(key);
      const shift = sub(pair[0],prev[0]).map(Math.round);
      if (pair.some((p,t) => length(sub(sub(p,prev[t]),shift)) > 1e-7)) {
        seams++;
        seamMM += mm;
      }
    });
  });
  return {shared,seams,seamMM:Math.round(seamMM),stretched,area,distorted};
}


module.exports={legacy,metrics};
if(require.main===module){
  const base='../../outputs/product-2/';
  const model=require(base+'final.json'), map=require(base+'final-grain.json');
  const stats=[{},{}];
  for(const p of model.parts.filter(p=>p.material_group==='Wood')){
    [legacy(p),map[p.id]].forEach((uv,i)=>{
      const numbers=metrics(p,uv);
      for(const [key,value] of Object.entries(numbers)) stats[i][key]=(stats[i][key]||0)+value;
    });
  }
  assert.ok(stats[1].seamMM<stats[0].seamMM);
  assert.ok(stats[1].distorted<.05*stats[1].area);
  const report={original:stats[0],continuous:stats[1]};
  require('fs').writeFileSync('outputs/product-2/grain-stats.json',JSON.stringify(report,null,2));
  console.log(report);
}
