// Calibrate a supplementary camera from the known main view. Never modify the mesh.
const fs=require('fs'),mv=require('../../extension/autosad_furniture_studio/ui/multiview');
const G=require('../../extension/autosad_furniture_studio/ui/model_viewport').geometry;
const target=G.buildRecipe(require('../../outputs/product-2/final.json'),null);
const src={ref:fs.readFileSync('work/ff-render/ref.bin'),W:900,H:900,h:864,cx:450,cy:450,view:'angle'};
const parts=[{verts:target.vertices.map(([x,y,z])=>[x/0.75,y/0.75,z/0.75]),faces:target.triangles.map(f=>f.indices)}];
const view=mv.makeView(src,290);
function solve(z){return view.score(parts,mv.alignment(parts,z,src))}
let best,score=0;
for(const a of [.41,.46,.51,.56,.61])for(const e of [.1,.14,.18,.22])for(const t of [.07,.15,.24,.32]){
  const z=[a,e,t],s=solve(z);
  if(s>score){score=s;best=z}
}
for(const step of [.02,.01,.005,.0025])for(let i=0;i<3;i++)for(const j of [-1,1]){
 const z=best.slice();z[i]+=j*step;const s=solve(z);if(s>score){score=s;best=z}
}
console.log(best,score,750/best[2],mv.alignment(parts,best,src));
const full=mv.makeView(src,864);
const ref=mv.refineCamera(full,parts,src,mv.alignment(parts,best,src),130);
console.log(ref,full.score(parts,ref));
fs.writeFileSync('outputs/product-2/camera.json',JSON.stringify({camera:ref,iou:full.score(parts,ref)}));
