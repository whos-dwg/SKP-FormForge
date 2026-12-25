'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path');
const ui=path.join(__dirname,'../extension/autosad_furniture_studio/ui/');
const PF=require(ui+'part_fit'),PT=require(ui+'photo_trace'),M=require(ui+'mesh_contact');
const O=require(ui+'workshop_ops'),D=require(ui+'workspace'),Match=require(ui+'material_match');

function box(id,lo,hi,n=4){
  const v=[],f=[],seen=new Map(),at=p=>{const k=p.map(x=>x.toFixed(3)).join();if(!seen.has(k)){seen.set(k,v.length);v.push(p)}return seen.get(k)};
  for(let k=0;k<3;k++)for(const s of [0,1])for(let i=0;i<n;i++)for(let j=0;j<n;j++){
    const p=(a,b)=>{const q=[];q[k]=s?hi[k]:lo[k];q[(k+1)%3]=lo[(k+1)%3]+(hi[(k+1)%3]-lo[(k+1)%3])*a/n;q[(k+2)%3]=lo[(k+2)%3]+(hi[(k+2)%3]-lo[(k+2)%3])*b/n;return at(q)};
    const [a,b,c,d]=[p(i,j),p(i+1,j),p(i+1,j+1),p(i,j+1)];f.push(...(s?[[a,b,c],[a,c,d]]:[[a,c,b],[a,d,c]]));
  }
  return {id,name:id,kind:'mesh',color:[60,60,60],material_group:'整體',position:[0,0,0],rotation:[0,0,0],vertices:v,faces:f};
}
// An invented chair. `inset` is how far in the legs stand, `slat` the half width of the back board.
function chair(inset=0,slat=45){
  const parts=[box('seat',[-250,-240,400],[250,240,440])];
  for(const [n,sx] of [[0,-1],[1,1]])for(const [m,sy] of [[0,-1],[1,1]]){
    const x=sx*(225-inset),y=sy*215;
    parts.push(box('leg'+n+m,[x-18,y-18,0],[x+18,y+18,400]));
  }
  for(const [n,sx] of [[0,-1],[1,1]])parts.push(box('post'+n,[sx*220-15,195,440],[sx*220+15,225,700]));
  parts.push(box('slat',[-slat,200,440],[slat,220,700]),box('crest',[-270,185,700],[270,240,780]));
  return {version:1,unit:'mm',name:'invented',parts};
}
// A pinhole camera and triangle filler written apart from the module under test.
function photo(recipe,az,size=600){
  const el=.18,distance=4200,aim=[0,0,390],cos=Math.cos,sin=Math.sin;
  const eye=[aim[0]+distance*sin(az)*cos(el),aim[1]-distance*cos(az)*cos(el),aim[2]+distance*sin(el)];
  const forward=M.unit(M.sub(aim,eye)),right=M.unit(M.cross(forward,[0,0,1])),up=M.cross(right,forward);
  const flat=p=>{const q=M.sub(p,eye),z=M.dot(q,forward);return [M.dot(q,right)/z,-M.dot(q,up)/z]};
  const pts=recipe.parts.flatMap(m=>m.vertices).map(flat);
  const lo=[0,1].map(k=>Math.min(...pts.map(p=>p[k]))),hi=[0,1].map(k=>Math.max(...pts.map(p=>p[k])));
  const scale=size*.9/Math.max(hi[0]-lo[0],hi[1]-lo[1]),data=Buffer.alloc(size*size*4,255);
  for(const m of recipe.parts){
    const q=m.vertices.map(flat).map(p=>p.map((v,k)=>(v-(lo[k]+hi[k])/2)*scale+size/2));
    for(const [i,j,k] of m.faces){
      const [a,b,c]=[q[i],q[j],q[k]],area=(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);
      if(Math.abs(area)<1e-9)continue;
      for(let y=Math.max(0,Math.floor(Math.min(a[1],b[1],c[1])));y<=Math.min(size-1,Math.ceil(Math.max(a[1],b[1],c[1])));y++)
        for(let x=Math.max(0,Math.floor(Math.min(a[0],b[0],c[0])));x<=Math.min(size-1,Math.ceil(Math.max(a[0],b[0],c[0])));x++){
          const e=(u,v)=>((v[0]-u[0])*(y+.5-u[1])-(v[1]-u[1])*(x+.5-u[0]))*Math.sign(area);
          if(e(a,b)>=0&&e(b,c)>=0&&e(c,a)>=0)data.fill(40,(y*size+x)*4,(y*size+x)*4+3);
        }
    }
  }
  return {width:size,height:size,data};
}
const photos=recipe=>['front','reverse','side','back'].map(view=>({view,image:photo(recipe,PT.AZIMUTH[view])}));
const size={width:540,depth:480,height:780};
const run=input=>PF.solve(PF.fit(input));

test('photo correction moves wrong parts toward the photos and keeps size, floor and symmetry',()=>{
  const truth=chair(),start=chair(35,70),shots=photos(truth),before=JSON.stringify(start);
  const compared=PF.solve(PF.compare({recipe:start,photos:shots}));
  assert.equal(compared.views.length,4);
  const result=run({recipe:start,photos:shots,dimensions:size});
  assert.ok(result.ok,result.reason);
  assert.ok(result.report.after>result.report.before+.03,result.report.before+' → '+result.report.after);
  assert.equal(JSON.stringify(start),before);
  const world=PF.world(result.recipe,null),all=world.flatMap(p=>p.V);
  [size.width,size.depth,size.height].forEach((v,k)=>assert.ok(Math.abs(Math.max(...all.map(p=>p[k]))-Math.min(...all.map(p=>p[k]))-v)<.01));
  const legs=world.filter(p=>p.part.id.startsWith('leg'));
  for(const leg of legs)assert.ok(Math.abs(Math.min(...leg.V.map(p=>p[2])))<.01);
  const xs=legs.map(l=>l.V.reduce((s,p)=>s+p[0],0)/l.V.length).sort((a,b)=>a-b);
  assert.ok(Math.abs(xs[0]+xs[3])<1&&Math.abs(xs[1]+xs[2])<1);
  assert.ok(xs[3]>205,'the legs moved out toward the photographed 225: '+xs[3]);
  D.validate(result.recipe,null);
});

test('photo comparison and correction refuse what they cannot do',()=>{
  const good=chair(),shots=photos(good);
  const input=extra=>({recipe:good,photos:shots,dimensions:size,...extra});
  assert.throws(()=>PF.solve(PF.compare({recipe:good,photos:shots.slice(0,1)})),/2 至 4 張/);
  assert.throws(()=>PF.solve(PF.compare({recipe:{...good,parts:[{id:'a',name:'a',kind:'box',size:[10,10,10],position:[0,0,0],rotation:[0,0,0],color:[1,1,1]}]},photos:shots})));
  assert.throws(()=>run(input({recipe:{...good,parts:good.parts.slice(0,2)}})),/三個/);
  assert.throws(()=>run(input({dimensions:{width:0,depth:480,height:780}})),/寬、深、高/);
  assert.throws(()=>run(input({dimensions:{width:700,depth:480,height:780}})),/6%/);
  assert.throws(()=>run(input({photos:[shots[0],shots[3]]})),/寬度與深度/);
  const odd={...good,parts:[...good.parts,box('lever',[150,-60,500],[200,0,560])]};
  assert.throws(()=>run(input({recipe:odd})),/lever/);
});

test('borders that were one edge are closed again after the parts move apart',()=>{
  const strip=(x0,x1)=>({V:[[x0,0,0],[x1,0,0],[x0,50,0],[x1,50,0],[x0,100,0],[x1,100,0]],F:[[0,1,3],[0,3,2],[2,3,5],[2,5,4]]});
  const a=strip(0,100),b=strip(100,130);
  const moved=b.V.map(p=>[p[0]+4,p[1],p[2]+3]);
  const closed=PF.weld([a.V,b.V],[a.V,moved],[a.F,b.F]);
  for(const i of [0,2,4])assert.ok(Math.min(...[1,3,5].map(j=>Math.hypot(...closed[1][i].map((v,k)=>v-closed[0][j][k]))))<.5);
  // Parts that never shared an edge are left where they are.
  const apart=strip(110,140);
  assert.deepEqual(PF.weld([a.V,apart.V],[a.V,apart.V],[a.F,apart.F]),[a.V,apart.V]);
});

test('black ash applies to ordinary parts and a named slot can be swapped on its own',()=>{
  const recipe=chair(),frame=recipe.parts.filter(p=>p.id!=='seat').map(p=>p.id);
  let next=O.finish(recipe,null,frame,'blackash','straight').recipe;
  next=O.finish(next,null,['seat'],'blackash','straight','黑梣木 座面').recipe;
  assert.deepEqual([...new Set(next.parts.map(p=>p.material_group))].sort(),['黑梣木','黑梣木 座面']);
  assert.ok(next.parts.every(p=>p.finish==='blackash_straight'));
  const charts=O.charts(next);
  assert.ok(next.parts.every(p=>charts[p.id].length===p.faces.length));
  // Grain runs along each part: a leg's longest UV spread is along u.
  const spread=k=>{const all=charts.leg00.flat().map(p=>p[k]);return (Math.max(...all)-Math.min(...all))*(k?205:780)};
  assert.ok(spread(0)>350);
  const swapped=O.finish(next,null,['seat'],'walnut','straight').recipe;
  assert.deepEqual(swapped.parts.filter(p=>p.id!=='seat'),next.parts.filter(p=>p.id!=='seat'));
  assert.throws(()=>Match.paint(next,'seat','#102030'));
  assert.throws(()=>O.finish(next,null,['seat'],'walnut','straight','黑梣木'),/其他材料/);
  assert.throws(()=>O.finish(next,null,['seat'],'walnut','straight','x'.repeat(65)),/1 至 64/);
});

// The same chair with its seat rising toward the front, legs and posts following it.
function pitched(slope){
  const r=chair(),share=z=>z<400?z/400:z<=440?1:Math.max(0,1-(z-440)/260);
  for(const p of r.parts)p.vertices=p.vertices.map(([x,y,z])=>[x,y,z-slope*y*share(z)]);
  return r;
}
const seatSlope=recipe=>{
  const V=PF.world(recipe,null).find(p=>p.part.id==='seat').V;
  const height=sign=>{const side=V.filter(p=>p[1]*sign>200);return Math.max(...side.map(p=>p[2]))};
  return (height(1)-height(-1))/480;
};

test('a seat that rises toward the front in the side photo is tilted, legs and posts with it',()=>{
  const start=chair(),result=run({recipe:start,photos:photos(pitched(.07)),dimensions:size});
  assert.ok(result.ok,result.reason);
  assert.ok(result.report.tilt.slope<=-.04,JSON.stringify(result.report.tilt));
  assert.ok(seatSlope(result.recipe)<-.04,'front higher than back: '+seatSlope(result.recipe));
  assert.ok(result.report.joints<=8);
  const world=PF.world(result.recipe,null);
  for(const leg of world.filter(p=>p.part.id.startsWith('leg')))assert.ok(Math.abs(Math.min(...leg.V.map(p=>p[2])))<.01);
});

test('without evidence the seat stays level',()=>{
  const level=run({recipe:chair(35,70),photos:photos(chair()),dimensions:size});
  assert.equal(level.report.tilt.slope,0,JSON.stringify(level.report.tilt));
  assert.ok(Math.abs(seatSlope(level.recipe))<.02);
  // Without a side photo a slope cannot be seen at all, so it is not guessed.
  const shots=photos(pitched(.07)).filter(p=>p.view!=='side');
  const blind=run({recipe:chair(),photos:shots,dimensions:size});
  assert.equal(blind.report.tilt.slope,0);
  assert.match(blind.report.tilt.reason,/側面/);
});

test('a border left standing clear of its neighbour gets a lip without moving a vertex',()=>{
  const neighbour=box('post',[10,-50,-50],[60,50,50]);
  const sheet={V:[[0,0,0],[8,0,0],[8,10,0],[0,10,0]],F:[[0,1,2],[0,2,3]]};
  const [out]=PF.skirt([sheet,{V:neighbour.vertices,F:neighbour.faces}]);
  assert.deepEqual(out.V.slice(0,4),sheet.V);
  assert.ok(out.F.length>2);
  assert.ok(Math.max(...out.V.map(p=>p[0]))>10,'the lip reaches into the neighbour');
});
