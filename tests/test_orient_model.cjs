'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {suggest}=require('../extension/autosad_furniture_studio/ui/orient_model.js');
const {geometry}=require('../extension/autosad_furniture_studio/ui/model_viewport.js');
const mv=require('../extension/autosad_furniture_studio/ui/multiview.js');

function box(id,position,size) { return {id,position,size,kind:'box'}; }
function model(...parts) { return {name:'fixture',unit:'mm',version:1,parts}; }
function chair() {
  return model(box('base',[0,0,10],[40,80,20]),box('upright',[0,-30,60],[40,20,80]),
    box('hidden',[10,0,10],[10,30,10]));
}
function front(transparent=false) {
  const data=new Uint8ClampedArray(140*140*4).fill(transparent?0:255);
  for (let y=20;y<120;y++) for (let x=30;x<(y<100?50:110);x++)
    data.set(y<100?[84,65,36,255]:[120,97,74,255],4*(140*y+x));
  return {view:'front',imageData:{width:140,height:140,data}};
}

test('clockwise orientation, visibility, foreground medians and progress',async()=>{
  const input=chair(), snapshot=structuredClone(input),progress=[];
  const result=await suggest(input,null,[front(),front(true)],{progress:f=>progress.push(f)});
  assert.equal(result.angle,90);
  assert.ok(result.after>.98 && result.before<.7);
  assert.deepEqual(result.partColors,{base:[120,97,74],upright:[84,65,36]});
  assert.deepEqual(result.recipe.parts[1].position,[-30,-0,60]);
  assert.equal(result.recipe.parts[1].rotation[2],-90);
  assert.deepEqual(input,snapshot);
  assert.equal(progress[0],0);
  assert.equal(progress.at(-1),1);
  assert.ok(progress.every((v,i)=>!i || v>=progress[i-1]));
});

test('existing root is composed in world space without touching parts',async()=>{
  const matrix=[1,0,0,0,0,1,0,0,0,0,1,0,10,20,30,1],input=chair();
  const result=await suggest(input,matrix,[front()]);
  assert.equal(result.angle,90);
  assert.deepEqual(result.recipe,input);
  assert.deepEqual(result.root_transform.slice(12),[20,-10,30,1]);
  assert.deepEqual(matrix.slice(12),[10,20,30,1]);
});

test('ambiguous and unlabelled photos cannot trigger rotation',async()=>{
  const photo=front();
  const r=await suggest(chair(),null,[{...photo,view:'auto'}]);
  assert.equal(r.angle,0);
  assert.equal(r.before,null);
  assert.equal(r.after,null);
  assert.ok(r.warnings.length);
  const symmetric=await suggest(model(box('cube',[0,0,0],[50,50,50])),null,[photo]);
  assert.equal(symmetric.angle,0);
  assert.equal(symmetric.after,symmetric.before);
  assert.ok(symmetric.warnings.length);
  photo.imageData.data.fill(255);
  assert.equal((await suggest(chair(),null,[photo])).after,null);
});

test('cancellation interrupts comparison',async()=>{
  let stop=false;
  await assert.rejects(suggest(chair(),null,[front()],{
    progress:f=>{stop=f>0;},cancelled:()=>stop
  }),{name:'AbortError'});
});

test('oblique projections recover half turn and bake mesh vertices',async()=>{
  const scene=geometry.buildRecipe(chair());
  const input=model(...scene.parts.map(p=>{
    const vertices=scene.vertices.slice(scene.parts.indexOf(p)*8,scene.parts.indexOf(p)*8+8);
    const faces=scene.triangles.filter(t=>t.partId===p.id).map(t=>t.indices.map(i=>i%8));
    return {kind:'mesh',id:p.id,position:p.bounds.center,faces,
      vertices:vertices.map(v=>v.map((x,i)=>x-p.bounds.center[i]))};
  }));
  const mesh=[{verts:scene.vertices.map(([x,y,z])=>[-10*x,-10*y,10*z]),faces:scene.triangles.map(t=>t.indices)}];
  const src={W:240,H:240,cx:120,cy:120,h:170,ref:new Uint8Array(240*240)};
  const photos=['angle','reverse'].map((view,i)=>{
    const camera=mv.alignment(mesh,[i?-.59:.59,.25,.2],src);
    const {buf,M,edge}=mv.makeView(src,src.h).overlay(mesh,camera);
    const data=new Uint8ClampedArray(240*240*4);
    for (let y=0;y<240;y++) for (let x=0;x<240;x++)
      if (buf[(y+edge)*M+((x+edge)>>5)] & (1<<((x+edge)%32)))
        data.set([72,51,35,255],4*(y*240+x));
    return {view,imageData:{width:240,height:240,data}};
  });
  const single=await suggest(input,null,[photos[0]]);
  assert.equal(single.angle,180);
  assert.ok(single.after>.93);
  const r=await suggest(input,null,photos);
  assert.equal(r.angle,180);
  assert.ok(r.after>.93);
  assert.equal(r.root_transform,null);
  assert.deepEqual(r.recipe.parts[0].vertices,input.parts[0].vertices.map(([x,y,z])=>[-x,-y,z]));
});
