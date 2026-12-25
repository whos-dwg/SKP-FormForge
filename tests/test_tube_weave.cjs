'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const ui=path.join(__dirname,'../extension/autosad_furniture_studio/ui/');
const W=require(ui+'tube_weave'),T=require(ui+'tube_trace'),S=require(ui+'soft_body'),M=require(ui+'mesh_contact'),D=require(ui+'workspace');
const base={version:1,unit:'mm',name:'chair',parts:[]};
// Deliberately not Calicut: narrower, taller, other tube sizes.
const paths=()=>[
 {role:'frame',name:'主框',radius:14,nodes:[[250,-230,0],[250,-230,700,60],[250,60,700,150],[200,230,820],[0,270,830]]},
 {role:'leg',name:'後腳',radius:12,nodes:[[240,240,0],[234,109,728]]},
 {role:'ring',name:'座圈',radius:14,loop:true,nodes:[[0,-250,430],[205,-250,430,45],[205,190,430,45],[0,190,430]]}];
const weave={cord:4,pitch:6,strand:6,count:31,upper:600,lower:560,sleeve:620,straps:4,strapWidth:40,glide:8};
const edges=faces=>{const m=new Map();for(const f of faces)for(let i=0;i<3;i++){const a=f[i],b=f[(i+1)%3];m.set(a+'_'+b,(m.get(a+'_'+b)||0)+1)}return m};
const closed=faces=>{const m=edges(faces);return [...m].every(([k,n])=>n===1&&m.get(k.split('_').reverse().join('_'))===1)};
const volume=(v,fs)=>fs.reduce((s,f)=>s+M.dot(v[f[0]],M.cross(v[f[1]],v[f[2]]))/6,0);
const near=(p,line)=>Math.min(...line.slice(1).map((b,i)=>{const a=line[i],d=M.sub(b,a),t=Math.max(0,Math.min(1,M.dot(M.sub(p,a),d)/(M.dot(d,d)||1)));return M.norm(M.sub(p,M.add(a,M.mul(d,t))))}));

test('corners are rounded with the requested bend radius and straight runs stay straight',()=>{
 const c=W.curve([[0,0,0],[0,0,300,50],[200,0,300]]);
 assert.deepEqual(c[0],[0,0,0]);assert.deepEqual(c.at(-1),[200,0,300]);
 const arc=c.filter(p=>p[2]>251&&p[0]<49);
 assert.ok(arc.length>=6);
 for(const p of arc)assert.ok(Math.abs(Math.hypot(p[0]-50,p[2]-250)-50)<1e-6);
});
test('every generated part is closed, outward and mirrored',()=>{
 for(const [kind,name,m] of W.meshes({paths:paths(),weave})){
  assert.ok(closed(m.faces),name);assert.ok(volume(m.vertices,m.faces)>0,name+' normals');
  if(name==='主框'||name==='座圈')for(const side of [0,1,2]){
   const {lo,hi}=M.bounds(m.vertices);if(side===0)assert.ok(Math.abs(lo[0]+hi[0])<.6,name+' symmetry');
  }
 }
});
test('all four feet stand flat on the floor, including splayed legs',()=>{
 for(const [,name,m] of W.meshes({paths:paths(),weave}).filter(x=>/主框|後腳|腳塞/.test(x[1]))){
  const low=m.vertices.filter(v=>v[2]<.01);assert.ok(low.length>=20,name);
  assert.ok(Math.min(...m.vertices.map(v=>v[2]))>-1e-6,name);
 }
});
test('cords reach from the arm tube to the seat ring and match the requested count',()=>{
 const p=paths(),cords=W.meshes({paths:p,weave}).find(x=>x[1]==='側背編繩')[2];
 const rings=5,sides=8,per=rings*sides+2;assert.equal(cords.vertices.length,per*31);
 const top=W.whole(p[0])[0].points,ring=W.whole(p[2])[0].points;ring.push(ring[0]);
 for(let i=0;i<31;i++){const v=cords.vertices.slice(i*per,(i+1)*per);
  assert.ok(near(v[per-2],top)<16);assert.ok(near(v[per-1],ring)<16)}
});
test('tracing a built frame recovers its size and centre lines',()=>{
 const spec={paths:paths()},r=W.build(base,null,spec).recipe,found=W.detect(r,null);
 assert.deepEqual(found.paths.map(p=>p.role).sort(),['frame','leg','ring']);assert.deepEqual(found.notes,[]);
 for(const p of found.paths){
  const want=paths().find(q=>q.role===p.role),line=W.whole(want)[0].points,got=W.whole(p)[0].points;
  assert.ok(Math.abs(p.radius-want.radius)<.9,p.role+' '+p.radius);
  if(want.loop)line.push(line[0]);
  const miss=Math.max(...got.map(q=>near(q,line)));assert.ok(miss<(want.loop?16:9),p.role+' '+miss);
 }
 const d=W.defaults(found.paths);assert.ok(d.sleeve>400&&d.sleeve<900&&d.upper<d.sleeve&&d.count>10);
});
test('an off-centre model is rebuilt where it stands',()=>{
 const spec={paths:paths()},r=W.build(base,null,spec).recipe;
 for(const p of r.parts)p.position=[p.position[0]+400,p.position[1],p.position[2]+50];
 const f=W.detect(r,null);assert.ok(Math.abs(f.origin[0]-400)<1&&Math.abs(f.origin[2]-50)<1);
 const q=W.build(r,null,f,{replace:r.parts.map(p=>p.id)}).recipe,b=M.bounds(q.parts.flatMap(p=>p.vertices.map(v=>M.add(v,p.position))));
 assert.ok(Math.abs((b.lo[0]+b.hi[0])/2-400)<1.5&&Math.abs(b.lo[2]-50)<.6);
});
// A chair whose cushions and tubes share one part, the case the tool exists for.
function fused(){
 const box=(lo,hi,n=6)=>{const v=[],f=[],id=new Map(),at=p=>{const k=p.map(x=>x.toFixed(4)).join();if(!id.has(k)){id.set(k,v.length);v.push(p)}return id.get(k)};
  for(let k=0;k<3;k++)for(const s of [0,1])for(let i=0;i<n;i++)for(let j=0;j<n;j++){
   const p=(a,b)=>{const q=[];q[k]=s?hi[k]:lo[k];q[(k+1)%3]=lo[(k+1)%3]+(hi[(k+1)%3]-lo[(k+1)%3])*a/n;q[(k+2)%3]=lo[(k+2)%3]+(hi[(k+2)%3]-lo[(k+2)%3])*b/n;return at(q)};
   const [a,b,c,d]=[p(i,j),p(i+1,j),p(i+1,j+1),p(i,j+1)];f.push(...(s?[[a,b,c],[a,c,d]]:[[a,c,b],[a,d,c]]));
  }return {vertices:v,faces:f}};
 const list=W.meshes({paths:paths(),weave:{...weave,sleeve:0,straps:0}}).map(x=>x[2]);
 list.push(box([-190,-240,450],[190,180,550],14),box([-180,90,570],[180,210,860],14));
 const vertices=[],faces=[];for(const m of list){const k=vertices.length;vertices.push(...m.vertices);faces.push(...m.faces.map(f=>f.map(i=>i+k)))}
 return {...base,parts:[W.part('part_01','fused',{vertices,faces},'rest')]};
}
test('cushions leave a fused mesh as closed solids of the right size',()=>{
 const r=D.validate(fused(),null).recipe,q=W.split(r,null).recipe;
 assert.deepEqual(q.parts.map(p=>p.id),['soft_seat','soft_back','frame_rest']);
 for(const [i,size] of [[0,[380,420,100]],[1,[360,120,290]]]){
  const p=q.parts[i];assert.ok(closed(p.faces),p.id);assert.ok(volume(p.vertices,p.faces)>.8*size[0]*size[1]*size[2]);
  const {lo,hi}=M.bounds(p.vertices);hi.forEach((h,k)=>assert.ok(Math.abs(h-lo[k]-size[k])<14,p.id+k));
 }
 assert.equal(r.parts.length,1);
});
test('the seat settles on the new ring and the back cushion meets the seat',()=>{
 const r=W.split(D.validate(fused(),null).recipe,null).recipe,spec={paths:paths(),weave};
 const q=W.build(r,null,spec,{replace:['frame_rest'],fitSeat:true,backWidth:380}).recipe;
 assert.ok(!q.parts.some(p=>p.id==='frame_rest'));
 const box=id=>{const p=q.parts.find(p=>p.id===id);return M.bounds(p.vertices.map(v=>M.add(v,p.position)))};
 const seat=box('soft_seat'),back=box('soft_back');
 assert.ok(Math.abs(seat.lo[2]-(430+14+4+3-8))<1.5);assert.ok(back.lo[2]<seat.hi[2]+1);
 assert.ok(Math.abs(back.hi[0]-back.lo[0]-380)<1e-3);
 assert.throws(()=>W.build(r,null,spec,{backWidth:900}),/70%/);
});
test('invalid numbers and unsupported models are refused with a reason',()=>{
 const p=paths();p[0].nodes[1]=[250,NaN,700];assert.throws(()=>W.meshes({paths:p}),/控制點/);
 assert.throws(()=>W.meshes({paths:paths(),weave:{...weave,count:1}}),/超出範圍/);
 assert.throws(()=>W.meshes({paths:[{...paths()[2],nodes:[[10,0,400],[200,0,400],[0,100,400]]}]}),/中線/);
 const turned=[0,1,0,0,-1,0,0,0,0,0,1,0,0,0,0,1];assert.throws(()=>W.split(fused(),turned),/轉正/);
 const solid={...base,parts:[{id:'a',name:'a',kind:'box',size:[500,500,800],position:[0,0,400]}]};
 assert.throws(()=>S.extract(solid,null),/門檻/);assert.throws(()=>W.detect(solid,null),/四支/);
});
const real=n=>path.join(__dirname,'../outputs/',n);
const open=n=>{const d=JSON.parse(fs.readFileSync(real(n)));return d.history?.[0]||d};
for(const [name,reason] of [['v1.3.0/KRYLBO',/切割後不完整/],['v1.3.0/Everse',/門檻/],['v1.3.0/Morton',/候選面太少/],['v1.3.0/Meja-A1',/腳部|不完整/],['product-5/POAENG-start',/切割後不完整/]])
 test(name+' has no separable thick cushions and is refused',{skip:!fs.existsSync(real(name+'.autosad.json'))},()=>{
  const h=open(name+'.autosad.json');assert.throws(()=>W.split(h.recipe,h.root_transform),reason);
 });
test('Calicut separates and traces without any typed value',{skip:!fs.existsSync(real('v1.3.0/Calicut.autosad.json'))},()=>{
 const h=open('v1.3.0/Calicut.autosad.json'),r=W.split(h.recipe,h.root_transform).recipe;
 const f=W.detect({...r,parts:r.parts.filter(p=>p.id==='frame_rest')},null);
 assert.deepEqual(f.paths.map(p=>p.role),['frame','leg','ring']);
 assert.ok(f.paths[0].radius>12&&f.paths[0].radius<14.5);
});
