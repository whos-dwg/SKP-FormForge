'use strict';
// How well the cord UVs follow each cord, measured on the finished triangles alone: the gradient
// of U along the centre line, in mm of texture per mm of cord, and its angle to that line.
// Bends
// (a sharp turn on a short segment) and end caps are listed apart. Usage: node scripts/product/rope_metrics.cjs [FOLDER]
const fs=require('node:fs'),path=require('node:path');
const ui=path.resolve(__dirname,'../../extension/autosad_furniture_studio/ui')+'/';
const M=require(ui+'mesh_contact'),R=require(ui+'rope_uv');
const {sub,mul,add,dot,cross,norm,unit}=M;
const mean=ps=>mul(ps.reduce(add,[0,0,0]),1/ps.length);
const at=(list,q)=>list.length?list.slice().sort((a,b)=>a-b)[Math.min(list.length-1,Math.floor(q*list.length))]:null;

// 3D gradient of U over one triangle.
function gradient([a,b,c],[u,v,w]){
  const e=sub(b,a),f=sub(c,a),n=cross(e,f),d=dot(n,n);
  return mul(add(mul(cross(f,n),v-u),mul(cross(n,e),w-u)),1/d);
}
function measure(recipe,charts){
  const out={};
  for(const p of recipe.parts.filter(p=>/^cord_/.test(p.finish||''))){
    const uv=charts[p.id],sets={straight:[],bend:[]};let caps=0,kinds=new Set();
    for(const piece of R.pieces(p)){
      const shape=R.sweep(piece),{points,faces,list}=piece;
      const add1=(n,t,set)=>{
        const tri=faces[n].map(i=>points[i]),g=gradient(tri,uv[list[n]].map(x=>x[0]));
        const normal=unit(cross(sub(tri[1],tri[0]),sub(tri[2],tri[0])));
        t=unit(sub(t,mul(normal,dot(t,normal))));
        sets[set].push({error:Math.abs(Math.abs(dot(g,t))*R.TILE-1),angle:Math.acos(Math.min(1,Math.abs(dot(unit(g),t))))*180/Math.PI,
          area:norm(cross(sub(tri[1],tri[0]),sub(tri[2],tri[0])))/2});
      };
      if(!shape){
        kinds.add('strap');
        const axis=unit(sub(mean(points.slice(4)),mean(points.slice(0,4))));
        faces.forEach((f,n)=>{f.every(i=>i<4)||f.every(i=>i>=4)?caps++:add1(n,axis,'straight')});
        continue;
      }
      const {s,rings,rows,closed,caps:ends}=shape;
      const ring=Array.from({length:rings},(_,i)=>points.slice(i*s,(i+1)*s)),centre=ring.map(mean);
      const radius=ring.map((r,i)=>r.reduce((a,v)=>a+norm(sub(v,centre[i])),0)/s);
      const wrapped=s>=8&&R.valleys(radius,closed).length>=3;
      kinds.add(wrapped?'wrap':'cord');
      const segment=i=>unit(sub(centre[(i+1)%rings],centre[i]));
      const turn=i=>{
        if(!closed&&(i<=0||i>=rings-1))return 0;
        return Math.acos(Math.max(-1,Math.min(1,dot(segment((i+rings-1)%rings),segment(i%rings)))))*180/Math.PI;
      };
      for(let i=0;i<rows;i++){
        const j=(i+1)%rings;
        const axis=segment(i);
        // A joint: a sharp turn on a segment shorter than two diameters. Longer segments
        // between mitred rings are straight runs.
        const bend=Math.max(turn(i),turn(j))>10&&norm(sub(centre[j],centre[i]))<4*(radius[i]+radius[j])/2;
        for(let k=0;k<s;k++){
          const n=2*(i*s+k);
          let t=axis;
          if(wrapped){
            // Along the cord of a wrap is around the ring: a central difference over the
            // neighbouring steps, which holds for round and squashed rings alike.
            const at=m=>add(ring[i][(k+m+s)%s],ring[j][(k+m+s)%s]);
            t=unit(sub(add(at(1),at(2)),add(at(-1),at(0))));
          }
          add1(n,t,bend?'bend':'straight');add1(n+1,t,bend?'bend':'straight');
        }
      }
      caps+=ends.length;
    }
    const summary=list=>({faces:list.length,areaM2:+(list.reduce((a,x)=>a+x.area,0)/1e6).toFixed(4),
      errorMedian:at(list.map(x=>x.error),.5),errorP95:at(list.map(x=>x.error),.95),
      angleMedianDeg:at(list.map(x=>x.angle),.5),angleP95Deg:at(list.map(x=>x.angle),.95)});
    out[p.id]={name:p.name,finish:p.finish,shape:[...kinds].join('+'),straight:summary(sets.straight),bend:summary(sets.bend),
      all:summary(sets.straight.concat(sets.bend)),endCapFaces:caps};
  }
  return out;
}
module.exports={measure};
if(require.main===module){
  const folder=path.resolve(process.argv[2]||'outputs/product-7/rope');
  const read=name=>JSON.parse(fs.readFileSync(path.join(folder,name),'utf8'));
  const result=measure(read('final.json'),read('final-grain.json'));
  fs.writeFileSync(path.join(folder,'uv-metrics.json'),JSON.stringify(result,null,1));
  for(const [id,r] of Object.entries(result))console.log(id,r.name,r.shape,JSON.stringify(r.straight),'bend',r.bend.faces,r.bend.errorP95,'all p95',r.all.errorP95);
}
