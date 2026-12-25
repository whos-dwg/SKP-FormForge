'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path');
const ui=path.join(__dirname,'../extension/autosad_furniture_studio/ui/');
const PT=require(ui+'photo_trace'),W=require(ui+'tube_weave'),M=require(ui+'mesh_contact');
const Check=require('./cushion_check.cjs');

// An invented chair, not the sample product: narrower front, lower arm, other tube size.
const truth=()=>[
 {role:'frame',name:'主框',radius:13,nodes:[[300,-240,0],[300,-240,620,50],[305,-40,622],[310,90,675],[265,215,735],[150,262,752],[45,272,755],[0,272,755]]},
 {role:'leg',name:'後腳',radius:13,nodes:[[255,235,0],[275,160,590,200],[289,150,704]]},
 {role:'ring',name:'座圈',radius:13,loop:true,nodes:[[0,-262,400],[255,-262,400,45],[240,170,400,36],[0,170,400]]}];
// What a generated model tends to get wrong: the leg spacing and the arm.
function wrong(){
  const p=truth(),[f,leg,ring]=p;
  for(const i of [0,1])f.nodes[i][0]-=40;
  f.nodes[0][1]-=15;f.nodes[1][1]-=15;f.nodes[1][2]+=18;
  leg.nodes[0][0]+=42;leg.nodes[1][0]+=30;leg.nodes[0][1]+=14;
  ring.nodes[1][0]+=14;
  return p;
}
function box(lo,hi,n=5){
  const v=[],f=[],id=new Map(),at=p=>{const k=p.map(x=>x.toFixed(3)).join();if(!id.has(k)){id.set(k,v.length);v.push(p)}return id.get(k)};
  for(let k=0;k<3;k++)for(const s of [0,1])for(let i=0;i<n;i++)for(let j=0;j<n;j++){
    const p=(a,b)=>{const q=[];q[k]=s?hi[k]:lo[k];q[(k+1)%3]=lo[(k+1)%3]+(hi[(k+1)%3]-lo[(k+1)%3])*a/n;q[(k+2)%3]=lo[(k+2)%3]+(hi[(k+2)%3]-lo[(k+2)%3])*b/n;return at(q)};
    const [a,b,c,d]=[p(i,j),p(i+1,j),p(i+1,j+1),p(i,j+1)];f.push(...(s?[[a,b,c],[a,c,d]]:[[a,c,b],[a,d,c]]));
  }
  return {vertices:v,faces:f};
}
const cushions=()=>[['soft_back',[-190,120,470],[190,225,830]],['soft_seat',[-205,-250,412],[205,170,492]]]
  .map(([id,lo,hi])=>{const m=box(lo,hi);return {id,name:id,kind:'mesh',position:[0,0,0],rotation:[0,0,0],color:[90,90,90],...m}});

// A pinhole camera and triangle filler written apart from the module under test.
function photo(meshes,{az,el,distance=5200,aim=[0,0,420]},size=500){
  const cos=Math.cos,sin=Math.sin,eye=[aim[0]+distance*sin(az)*cos(el),aim[1]-distance*cos(az)*cos(el),aim[2]+distance*sin(el)];
  const forward=M.unit(M.sub(aim,eye)),right=M.unit(M.cross(forward,[0,0,1])),up=M.cross(right,forward);
  const all=meshes.flatMap(m=>m.vertices),flat=p=>{const q=M.sub(p,eye),z=M.dot(q,forward);return [M.dot(q,right)/z,-M.dot(q,up)/z]};
  const pts=all.map(flat),lo=[0,1].map(k=>Math.min(...pts.map(p=>p[k]))),hi=[0,1].map(k=>Math.max(...pts.map(p=>p[k])));
  const scale=size*.9/Math.max(hi[0]-lo[0],hi[1]-lo[1]),data=Buffer.alloc(size*size*4,255);
  for(const m of meshes){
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
const VIEWS={front:{az:0,el:.17},right:{az:Math.PI/2,el:.17},back:{az:Math.PI,el:.17},reverse:{az:-.62,el:.17}};
function scene(){
  // The pictured chair's cushions lie inside its cords, as real ones do.
  const spec={paths:truth()},made=W.meshes(spec).map(x=>x[2]),soft=cushions();
  const placed=W.cushions(soft,{paths:truth(),origin:[0,0,0],soft:{}});
  const meshes=[...made,...placed.map(p=>({vertices:p.vertices.map(v=>M.add(v,p.position)),faces:p.faces}))],b=M.bounds(meshes.flatMap(m=>m.vertices));
  return {meshes,soft,dimensions:{width:b.hi[0]-b.lo[0],depth:b.hi[1]-b.lo[1],height:b.hi[2]-b.lo[2]},
    photos:Object.entries(VIEWS).map(([view,cam])=>({view,image:photo(meshes,cam)}))};
}
let cached;const data=()=>cached||=scene();
const input=(extra={})=>({parts:data().soft,plan:{paths:wrong(),origin:[0,0,0]},weave:null,options:{},dimensions:data().dimensions,photos:data().photos,...extra});
const gap=(p,line)=>Math.min(...line.slice(1).map((b,i)=>{const a=line[i],d=M.sub(b,a),t=Math.max(0,Math.min(1,M.dot(M.sub(p,a),d)/(M.dot(d,d)||1)));return M.norm(M.sub(p,M.add(a,M.mul(d,t))))}));
function errors(paths){
  return Object.fromEntries(truth().map(want=>{
    const got=paths.find(p=>p.role===want.role),a=W.curve(want.nodes),b=W.curve(got.nodes);
    const d=[...a.map(p=>gap(p,b)),...b.map(p=>gap(p,a))];
    return [want.role,{max:Math.max(...d),mean:d.reduce((s,v)=>s+v,0)/d.length}];
  }));
}

let solved;const result=()=>solved||=PT.solve(input());

test('a wrong frame is recovered from four synthetic photos to within 5 mm',()=>{
  const r=result(),before=errors(wrong()),after=errors(r.paths);
  console.log(JSON.stringify({before,after,overlap:[r.report.before,r.report.after]}));
  assert.ok(r.ok,r.reason);
  assert.ok(r.report.after>.93&&r.report.after>r.report.before+.05);
  // Feet first: they are what generated models get wrong.
  for(const [role,i] of [['frame',0],['leg',0]]){
    const got=r.paths.find(p=>p.role===role).nodes[i],want=truth().find(p=>p.role===role).nodes[i];
    assert.ok(Math.hypot(got[0]-want[0],got[1]-want[1])<5,role+' foot '+got);assert.equal(got[2],0);
  }
  for(const role of ['frame','leg'])assert.ok(after[role].mean<5,role+' '+JSON.stringify(after[role]));
  assert.ok(after.ring.mean<8,'ring '+JSON.stringify(after.ring));
  // Still a mirrored, plausible frame.
  assert.equal(r.paths[0].nodes.at(-1)[0],0);assert.equal(r.paths.at(-1).loop,true);
  for(const p of r.paths)assert.ok(p.radius>=13*.75&&p.radius<=13*1.1,p.name+' '+p.radius);
});
test('a frame that already matches is kept, with the reason',()=>{
  const r=PT.solve(input({plan:{paths:truth(),origin:[0,0,0]}}));
  assert.equal(r.ok,false);assert.match(r.reason,/沒有明顯改善.*保留原線/);
});
test('too little evidence is refused before anything moves',()=>{
  const {photos}=data(),pick=(...v)=>photos.filter(p=>v.includes(p.view));
  assert.throws(()=>PT.solve(input({photos:pick('front')})),/2 至 4 張/);
  assert.throws(()=>PT.solve(input({photos:pick('front','back')})),/深度/);
  assert.throws(()=>PT.solve(input({photos:pick('right').concat({view:'side',image:pick('right')[0].image})})),/寬度/);
  assert.throws(()=>PT.solve(input({photos:photos.map(p=>({...p,view:'auto'}))})),/已標示視角/);
  assert.throws(()=>PT.solve(input({dimensions:{width:600}})),/外框寬、深、高/);
  assert.throws(()=>PT.solve(input({plan:{paths:wrong().filter(p=>p.role!=='ring'),origin:[0,0,0]}})),/座圈/);
});
test('cluttered, cropped or blank photos are refused',()=>{
  const {photos}=data(),swap=image=>photos.map((p,i)=>i?p:{...p,image});
  const noisy={width:500,height:500,data:Buffer.from(photos[0].image.data)};
  for(let y=0;y<500;y+=3)for(let x=0;x<500;x++)if((x*7+y*13)%11<6)noisy.data.fill((x*31+y*17)%200,(y*500+x)*4,(y*500+x)*4+3);
  assert.throws(()=>PT.solve(input({photos:swap(noisy)})),/背景太複雜/);
  const blank={width:500,height:500,data:Buffer.alloc(500*500*4,255)};
  assert.throws(()=>PT.solve(input({photos:swap(blank)})),/抓不到/);
  const cut={width:500,height:500,data:Buffer.from(photos[0].image.data)};
  for(let y=100;y<400;y++)cut.data.fill(40,y*500*4,y*500*4+60*4);
  assert.throws(()=>PT.solve(input({photos:swap(cut)})),/邊界|背景/);
});
test('a side photo labelled as the front is reported as contradicting',()=>{
  const {photos}=data(),mixed=photos.map(p=>p.view==='front'?{view:'front',image:photos.find(q=>q.view==='right').image}:p);
  assert.throws(()=>PT.solve(input({photos:mixed})),/視角|重疊率/);
});
test('the solver yields often and can be cancelled',async()=>{
  let ticks=0;
  const out=await PT.run(PT.calibrate(input()),{cancelled:()=>ticks>2,pause:fn=>{ticks++;setImmediate(fn)}});
  assert.equal(out,null);
});
test('photos shrink by area average to a long side of 500',()=>{
  const data=new Uint8ClampedArray(1000*600*4).fill(255);
  for(let y=0;y<600;y++)for(let x=0;x<500;x++)data.fill(0,(y*1000+2*x)*4,(y*1000+2*x)*4+3);
  const small=PT.downscale({width:1000,height:600,data});
  assert.deepEqual([small.width,small.height],[500,300]);assert.ok(Math.abs(small.data[0]-128)<=1);
});
// Cushions of the synthetic chair, checked on the finished meshes.
function finished(paths,soft){
  const spec={paths,soft,origin:[0,0,0],weave:W.defaults(paths)};
  const made=W.meshes(spec).map(([,name,mesh])=>({id:name,name,position:[0,0,0],...mesh}));
  return Check.chair(made.concat(W.cushions(data().soft,spec)));
}
function assertSeated(got){
  assert.equal(got.seat,0,'seat cushion past the cords or tubes');
  assert.equal(got.back,0,'back cushion past the cords or tubes');
  assert.ok(got.daylight.least<=3&&got.daylight.widest<=3,'daylight under the back cushion '+JSON.stringify(got.daylight));
}
test('calibrated cushions stay inside the cords and the back cushion sits on the seat',()=>{
  const r=result();assertSeated(finished(r.paths,r.soft));
});
test('oversized and lifted cushion corrections are held back by the frame',()=>{
  const hostile={soft_seat:{scale:[1.5,1.3,1],shift:[0,20,0]},soft_back:{scale:[1.5,1,1],shift:[0,60,40]}};
  // Left where the photos asked, the same cushions would poke out and the check must see it.
  const spec={paths:truth(),weave:W.defaults(truth())},made=W.meshes(spec).map(([,name,mesh])=>({id:name,name,position:[0,0,0],...mesh}));
  const free=Check.chair(made.concat(data().soft.map(p=>W.cushions([p],{paths:[],soft:hostile})[0])));
  assert.ok(free.seat>0&&free.back>0,JSON.stringify(free));
  assertSeated(finished(truth(),hostile));
});
