'use strict';
// Structure check of a finished recipe: size, budget, parts touching, floor contacts,
// left-right symmetry and the seat. Usage: node scripts/product/morton_audit.cjs final.json
const fs=require('node:fs'),path=require('node:path');
const M=require(path.resolve('extension/autosad_furniture_studio/ui/mesh_contact'));
function audit(recipe){
  const parts=recipe.parts.map(p=>{const V=p.vertices.map(v=>v.map((x,k)=>x+p.position[k]));return {name:p.name,V,F:p.faces,slot:p.material_group,tree:M.mesh(V,p.faces).tree}});
  const all=parts.flatMap(p=>p.V),lo=[0,1,2].map(k=>Math.min(...all.map(p=>p[k]))),hi=[0,1,2].map(k=>Math.max(...all.map(p=>p[k])));
  const cx=(lo[0]+hi[0])/2,round=x=>Math.round(x*100)/100;
  const touch=parts.map((a,i)=>{
    let best=Infinity,other=null,deep=0;
    parts.forEach((b,j)=>{if(i!==j)for(const p of a.V){const hit=M.nearest(p,b.tree,Math.min(best,60));if(hit&&hit.distance<best){best=hit.distance;other=b.name}if(M.inside(p,b.tree))deep++}});
    return {part:a.name,nearest:other,gapMm:round(best),verticesInsideNeighbours:deep};
  });
  let worst=0,sum=0,count=0;
  for(const p of all){
    const q=[2*cx-p[0],p[1],p[2]];let d=Infinity;
    for(const b of parts){const hit=M.nearest(q,b.tree,Math.min(d,80));if(hit&&hit.distance<d)d=hit.distance}
    worst=Math.max(worst,d);sum+=d;count++;
  }
  const feet=parts.filter(p=>Math.min(...p.V.map(v=>v[2]))<1).map(p=>{const low=p.V.filter(v=>v[2]<1);return {part:p.name,x:round(low.reduce((s,v)=>s+v[0],0)/low.length-cx),y:round(low.reduce((s,v)=>s+v[1],0)/low.length)}});
  // Seat: the widest flat part around the usual seat height; height at its middle, front and back.
  const seat=parts.filter(p=>{const z=p.V.map(v=>v[2]);return Math.max(...z)-Math.min(...z)<90&&Math.max(...z)>300&&Math.max(...z)<560})
    .sort((a,b)=>area(b)-area(a))[0];
  function area(p){return [0,1].map(k=>Math.max(...p.V.map(v=>v[k]))-Math.min(...p.V.map(v=>v[k]))).reduce((s,v)=>s*v,1)}
  const ys=seat.V.map(v=>v[1]),front=Math.min(...ys),back=Math.max(...ys);
  const top=t=>{const y=front+(back-front)*t,near=seat.V.filter(v=>Math.abs(v[1]-y)<12&&Math.abs(v[0]-cx)<60);return round(Math.max(...near.map(v=>v[2]))-lo[2])};
  return {size:hi.map((v,k)=>round(v-lo[k])),vertices:all.length,faces:parts.reduce((s,p)=>s+p.F.length,0),parts:parts.length,
    slots:[...new Set(parts.map(p=>p.slot))],feet,symmetryMm:{mean:round(sum/count),max:round(worst)},touch,
    seat:{part:seat.name,highest:round(Math.max(...seat.V.map(v=>v[2]))-lo[2]),front:top(.08),middle:top(.5),back:top(.9)}};
}
module.exports=audit;
if(require.main===module)console.log(JSON.stringify(audit(JSON.parse(fs.readFileSync(process.argv[2],'utf8'))),null,1));
