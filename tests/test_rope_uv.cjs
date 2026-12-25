'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),zlib=require('node:zlib');
const ui=path.join(__dirname,'../extension/autosad_furniture_studio/ui/');
const W=require(ui+'tube_weave'),R=require(ui+'rope_uv'),O=require(ui+'workshop_ops'),D=require(ui+'workspace'),P=require(ui+'workspace_pack');
const {meshForPart}=require(ui+'model_viewport').geometry;
const {measure}=require('../scripts/product/rope_metrics.cjs');
// Not Calicut: its own tube sizes, cord pitch and strap width.
const paths=()=>[
 {role:'frame',name:'主框',radius:14,nodes:[[250,-230,0],[250,-230,700,60],[250,60,700,150],[200,230,820],[0,270,830]]},
 {role:'leg',name:'後腳',radius:12,nodes:[[240,240,0],[234,109,728]]},
 {role:'ring',name:'座圈',radius:14,loop:true,nodes:[[0,-250,430],[205,-250,430,45],[205,190,430,45],[0,190,430]]}];
const weave={cord:4,pitch:6,strand:6,count:21,upper:600,lower:560,sleeve:620,straps:4,strapWidth:40,glide:8};
const chair=()=>W.build({version:1,unit:'mm',name:'chair',parts:[]},null,{paths:paths(),weave}).recipe;
const ropes=r=>r.parts.filter(p=>p.material_group==='編繩').map(p=>p.id);
const good=(recipe,finish)=>{
  const result=measure(recipe,O.charts(recipe)),list=Object.values(result);
  assert.equal(list.length,4);
  assert.deepEqual(list.map(x=>x.shape),['wrap','wrap','cord','strap']);
  for(const x of list){
    assert.equal(x.finish,finish,x.name);
    assert.ok(x.straight.faces>=32,x.name+' faces');
    assert.ok(x.straight.errorMedian<=.03&&x.straight.errorP95<=.15,x.name+' '+JSON.stringify(x.straight));
    assert.ok(x.straight.angleMedianDeg<=3,x.name+' angle');
  }
};

test('the braid follows every cord, wrap and webbing at physical size',()=>{
  const r=chair();
  for(const finish of ['cord_charcoal','cord_natural']){
    const out=O.finish(r,null,ropes(r),finish).recipe;
    good(out,finish);
    assert.deepEqual(out.parts.map(p=>[p.vertices,p.faces,p.position]),r.parts.map(p=>[p.vertices,p.faces,p.position]));
    for(const t of Object.values(O.charts(out)).flat(2))assert.ok(t.every(n=>Number.isFinite(n)&&Math.abs(n)<=1000));
    assert.ok(Object.values(O.charts(out)).flat().every(([a,b,c])=>Math.abs((b[0]-a[0])*(c[1]-a[1])-(c[0]-a[0])*(b[1]-a[1]))>1e-9),'no collapsed UV triangle');
  }
});
test('the ratio stays physical after the chair is resized unevenly',()=>{
  const r=O.finish(chair(),null,ropes(chair()),'cord_charcoal').recipe,k=[1.25,.85,1.1];
  const scaled={...r,parts:r.parts.map(p=>({...p,position:p.position.map((v,i)=>v*k[i]),vertices:p.vertices.map(v=>v.map((x,i)=>x*k[i]))}))};
  good(scaled,'cord_charcoal');
});
test('each turn of a wrap keeps its joint on the inner side',()=>{
  const r=chair(),ring=r.parts.find(p=>p.name==='座圈纏繩'),piece=R.pieces(ring)[0],{s}=R.sweep(piece),uv=R.chart(ring);
  // U restarts at zero on the seam: that corner of every turn faces the middle of the seat.
  let inner=0,all=0;
  for(let n=0;n<uv.length;n+=2){
    if(Math.abs(uv[n][0][0])>.2)continue;
    const v=ring.vertices[ring.faces[n][0]];
    all++;if(Math.hypot(v[0],v[1])<Math.hypot(piece.points[Math.floor(ring.faces[n][0]/s)*s+(ring.faces[n][0]%s+s/2)%s][0],piece.points[Math.floor(ring.faces[n][0]/s)*s+(ring.faces[n][0]%s+s/2)%s][1]))inner++;
  }
  assert.ok(all>100&&inner/all>.95,inner+'/'+all);
});
test('parts that are not swept cords are refused with a reason, tubes are accepted',()=>{
  const r=chair(),box={id:'b',name:'方塊',kind:'mesh',color:[1,2,3],material_group:'x',position:[0,0,0],rotation:[0,0,0],...meshForPart({kind:'box',size:[300,280,90]})};
  const ball={...box,id:'e',name:'圓墊',...meshForPart({kind:'ellipsoid',size:[300,280,90],segments:16})};
  for(const p of [box,ball])assert.throws(()=>O.finish({...r,parts:[p]},null,[p.id],'cord_natural'),/無法沿繩鋪紋/);
  const tube=r.parts.find(p=>p.name==='主框');
  assert.equal(O.finish(r,null,[tube.id],'cord_natural').recipe.parts.find(p=>p.id===tube.id).finish,'cord_natural');
});
test('only the listed cord finishes load, and canvases with and without them round-trip',async()=>{
  const r=chair(),done=O.finish(r,null,ropes(r),'cord_natural').recipe;
  assert.equal(done.parts.find(p=>p.id===ropes(r)[0]).material_group,'本色編繩');
  for(const finish of ['cord_red','cord','cord_charcoal_bent'])
    assert.throws(()=>D.validate({...done,parts:done.parts.map(p=>p.finish?{...p,finish}:p)}));
  for(const recipe of [r,done]){
    const doc={format:'autosad.furniture-canvas',version:1,recipe,root_transform:null,history:[],images:[],notes:''};
    const back=await P.unpack(JSON.parse(JSON.stringify(await P.pack(doc))));
    assert.deepEqual(back.recipe.parts.map(p=>p.finish),recipe.parts.map(p=>p.finish));
  }
});
test('the older finishes keep their charts and the plain cord colour stays untextured',()=>{
  const r=chair(),id=ropes(r)[0];
  const plain=O.finish(O.finish(r,null,[id],'cord_charcoal').recipe,null,[id],'rope').recipe.parts.find(p=>p.id===id);
  assert.equal(plain.finish,undefined);assert.equal(plain.material_group,'編繩');
  const cloth=O.finish(r,null,[id],'linen').recipe.parts.find(p=>p.id===id);
  assert.ok(O.chart(cloth).every(t=>t.length===3));
  assert.equal(O.tileName('walnut_bent'),'walnut');assert.equal(O.tileName('cord_natural'),'cord_natural');
});
// 8-bit RGB PNG rows, enough for the shipped tiles.
function pixels(file){
  const b=fs.readFileSync(file),w=b.readUInt32BE(16),h=b.readUInt32BE(20),idat=[];
  assert.deepEqual([b[24],b[25],b[28]],[8,2,0]);
  for(let at=8;at<b.length;){const n=b.readUInt32BE(at);if(b.toString('ascii',at+4,at+8)==='IDAT')idat.push(b.subarray(at+8,at+8+n));at+=n+12}
  const raw=zlib.inflateSync(Buffer.concat(idat)),out=Buffer.alloc(w*h*3),line=w*3;
  for(let y=0;y<h;y++)for(let x=0,f=raw[y*(line+1)];x<line;x++){
    const i=y*line+x,a=x<3?0:out[i-3],u=y?out[i-line]:0,c=x<3||!y?0:out[i-line-3],p=a+u-c;
    const paeth=Math.abs(p-a)<=Math.abs(p-u)&&Math.abs(p-a)<=Math.abs(p-c)?a:Math.abs(p-u)<=Math.abs(p-c)?u:c;
    out[i]=raw[y*(line+1)+1+x]+[0,a,u,(a+u)>>1,paeth][f];
  }
  return {w,h,at:(x,y)=>out[(y*w+x)*3+1]};
}
test('both cord tiles are square and join on all four edges',()=>{
  for(const name of ['cord_charcoal','cord_natural']){
    const {w,h,at}=pixels(ui+'finishes/'+name+'.png');assert.equal(w,h);
    const jump=(a,b)=>{let s=0;for(let i=0;i<w;i++)s+=Math.abs(a(i)-b(i));return s/w};
    const inside=Array.from({length:w-1},(_,k)=>[jump(i=>at(k,i),i=>at(k+1,i)),jump(i=>at(i,k),i=>at(i,k+1))]);
    for(const [axis,seam] of [jump(i=>at(w-1,i),i=>at(0,i)),jump(i=>at(i,h-1),i=>at(i,0))].entries())
      assert.ok(seam<=Math.max(...inside.map(x=>x[axis])),name+' seam '+axis+' '+seam);
  }
});
test('the material tab paints the woven parts, undoes and applies',async t=>{
  const {page,by}=await require('./browser_fixture.cjs').boot(t,{viewport:{width:1120,height:850}});
  page.setDefaultTimeout(18000);
  const r=chair(),ids=ropes(r);
  await page.evaluate(recipe=>{StudioCanvas.clear();StudioCanvas.add({recipe})},r);
  await by('workshopOpen').click();await page.click('[data-shop=finish]');
  await page.click('#shopSamples [data-finish=cord_charcoal]');
  assert.ok(await by('shopCordHint').isVisible());assert.ok(!await by('shopDirection').isVisible());
  for(const id of ids)await page.click('#shopList [data-id="'+id+'"]');
  await by('shopAdd').click();await by('shopUndo').click();assert.ok(await by('shopApply').isDisabled());
  for(const id of ids)await page.click('#shopList [data-id="'+id+'"]');
  await by('shopAdd').click();await by('shopApply').click();
  assert.deepEqual(await page.evaluate(()=>StudioCanvas.history.current.recipe.parts.filter(p=>p.finish==='cord_charcoal').map(p=>p.id)),ids);
});
