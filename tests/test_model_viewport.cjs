'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const cp = require('node:child_process');
const { geometry: G, ModelViewport } = require('../extension/autosad_furniture_studio/ui/model_viewport.js');

const recipe = parts => ({ version: 1, unit: 'mm', name: 'Viewport test model', parts });
const block = (overrides={}) => ({id:'top',name:'Table top',kind:'box',size:[620,460,34],position:[0,0,533],color:[179,139,95], ...overrides});
const close = (a,b,epsilon=1e-7) => assert.ok(Math.abs(a-b)<epsilon, a+' ≠ '+b);
const vectorClose = (a,b) => { assert.equal(a.length,b.length); a.forEach((n,i)=>close(n,b[i])); };

test('five mesh kinds match the Ruby modeling engine, including rounded corners and quad triangulation', t => {
  const ruby = process.env.FURNITURE_STUDIO_RUBY || 'ruby';
  const parts=[
    block(),
    block({id:'round',kind:'rounded_box',size:[620,460,34],radius:12,segments:16}),
    {id:'leg',kind:'cylinder',radius:23,height:516,segments:12},
    {id:'pad',kind:'ellipsoid',size:[500,400,70],segments:16},
    {id:'quad',kind:'mesh',vertices:[[10,20,30],[110,20,30],[110,120,30],[10,120,30]],faces:[[0,1,2,3]]}
  ];
  const source='require "json"; require "./extension/autosad_furniture_studio/recipe.rb"; r=Autosad::FurnitureStudio::Recipe; normalized=r.validate(JSON.parse(STDIN.read)); puts "GEOMETRY_JSON:"+JSON.generate(normalized["parts"].map {|p| r.mesh_for(p)})';
  const output=cp.spawnSync(ruby,['-e',source],{input:JSON.stringify(recipe(parts)),cwd:path.resolve(__dirname,'..'),encoding:'utf8',maxBuffer:12*1024*1024});
  assert.equal(output.status,0,output.stderr+'\n'+output.stdout);
  const line=output.stdout.split('\n').find(v=>v.startsWith('GEOMETRY_JSON:'));
  assert.ok(line,'Ruby emitted independent geometry');
  const expected=JSON.parse(line.slice('GEOMETRY_JSON:'.length));
  parts.forEach((part,i)=>{const actual=G.meshForPart(part);assert.equal(actual.vertices.length,expected[i][0].length,part.kind+' vertex count');assert.deepEqual(actual.faces,expected[i][1],part.kind+' triangles');actual.vertices.forEach((v,j)=>vectorClose(v,expected[i][0][j]));});
});

test('closed primitives retain exact bounds and manifold triangle edges',()=>{
  const parts=[block(),block({kind:'rounded_box',radius:12,segments:16}),{id:'c',kind:'cylinder',radius:23,height:516,segments:24},{id:'e',kind:'ellipsoid',size:[500,400,70],segments:24}];
  const sizes=[[620,460,34],[620,460,34],[46,46,516],[500,400,70]];
  parts.forEach((part,i)=>{
    const mesh=G.meshForPart(part);vectorClose(G.bounds(mesh.vertices).size,sizes[i]);
    const edges=new Map();mesh.faces.forEach(f=>{[[0,1],[1,2],[2,0]].forEach(([a,b])=>{const key=[f[a],f[b]].sort((x,y)=>x-y).join(':');edges.set(key,(edges.get(key)||0)+1);});});
    for(const count of edges.values())assert.equal(count,2,part.kind+' closed edge');
  });
});

test('XYZ Euler transform and translation use SketchUp order',()=>{
  vectorClose(G.transformPoint([1,2,3],[90,90,90],[10,20,30]),[13,22,29]);
  const scene=G.buildRecipe(recipe([block({size:[100,50,20],position:[10,20,30],rotation:[0,0,90]})]));
  assert.equal(scene.warnings.length,0);vectorClose(scene.dimensions,[50,100,20]);vectorClose(scene.bounds.center,[10,20,30]);
});

test('mesh input is centered on its local bounding box before placement',()=>{
  const scene=G.buildRecipe(recipe([{id:'m',kind:'mesh',position:[100,200,300],vertices:[[10,20,0],[110,20,0],[110,60,0],[10,60,0]],faces:[[0,1,2,3]]}]));
  vectorClose(scene.bounds.center,[100,200,300]);vectorClose(scene.dimensions,[100,40,0]);assert.equal(scene.triangles.length,2);
});

test('native root resizing and placement remain exact after baking',()=>{
  const source=recipe([block({rotation:[10,20,30]}),{id:'leg',name:'leg',kind:'cylinder',position:[245,165,258],radius:23,height:516,color:[170,130,90],segments:16}]);
  const matrix=[1.5,0,0,0,0,0.8,0,0,0,0,1.2,0,1200,-200,70,1];
  const before=G.buildRecipe(source,matrix),baked=G.bakeRecipe(source,matrix),after=G.buildRecipe(baked);
  assert.equal(before.warnings.length,0);assert.equal(after.warnings.length,0);assert.equal(baked.parts.length,2);assert.equal(baked.parts[0].id,source.parts[0].id);assert.equal(baked.parts[0].name,source.parts[0].name);assert.deepEqual(baked.parts[0].rotation,[0,0,0]);assert.equal(baked.parts[0].kind,'mesh');vectorClose(before.dimensions,after.dimensions);vectorClose(before.bounds.center,after.bounds.center);
  before.vertices.forEach((v,i)=>vectorClose(v,after.vertices[i]));assert.deepEqual(before.triangles.map(t=>t.indices),after.triangles.map(t=>t.indices));
  assert.equal(source.parts[0].kind,'box','source kept intact');
});

test('native transformed baked recipe passes Ruby recipe validation',t=>{
  const ruby = process.env.FURNITURE_STUDIO_RUBY || 'ruby';
  const baked=G.bakeRecipe(recipe([block({kind:'rounded_box',radius:12,segments:16,rotation:[13,24,35]})]),[1.2,0,0,0,0,0.8,0,0,0,0,1.5,0,600,200,50,1]);
  const source='require "json"; require "./extension/autosad_furniture_studio/recipe.rb"; Autosad::FurnitureStudio::Recipe.validate(JSON.parse(STDIN.read)); puts "BAKED_VALID"';
  const output=cp.spawnSync(ruby,['-e',source],{cwd:path.resolve(__dirname,'..'),input:JSON.stringify(baked),encoding:'utf8',maxBuffer:4*1024*1024});
  assert.equal(output.status,0,output.stderr);assert.match(output.stdout,/BAKED_VALID/);
});

test('invalid, oversized, nonfinite, and partial recipes never become unbounded render work',()=>{
  assert.equal(G.buildRecipe({version:1,unit:'mm',name:'large',parts:new Array(97).fill(block())}).parts.length,0);
  const source=recipe([block(),block({id:'bad',size:[Infinity,50,20]}),{id:'bad-mesh',kind:'mesh',vertices:[[0,0,0],[1,0,0],[0,1,0]],faces:[[0,1,900]]}]);
  const result=G.buildRecipe(source);assert.equal(result.parts.length,1);assert.equal(result.warnings.length,2);assert.throws(()=>G.bakeRecipe(source),/Part/);
  assert.equal(G.buildRecipe(recipe([block()]),[1,2,3]).parts.length,0);
  assert.throws(()=>G.meshForPart({id:'x',kind:'cylinder',radius:1,height:2,segments:10000}),/range/);
  assert.throws(()=>G.meshForPart({kind:'mesh',vertices:[[0,0,0],[1,0,0],[0,1,0]],faces:[[0,1,2],[2,1,0]]}),/repeated/);
});

function fakeCanvas() {
  const listeners=new Map(),draws=[],gradient={addColorStop(){}};
  const ctx=new Proxy({createLinearGradient(){return gradient;},createRadialGradient(){return gradient;},measureText(v){return{width:v.length*6};}},{get(target,key){if(key in target)return target[key];return (...args)=>draws.push([key,...args]);},set(target,key,value){target[key]=value;return true;}});
  return {listeners,draws,style:{},width:640,height:420,ownerDocument:null,parentElement:null,setAttribute(){},focus(){},getContext(){return ctx;},getBoundingClientRect(){return{left:0,top:0,width:640,height:420};},addEventListener(n,fn){listeners.set(n,fn);},removeEventListener(n,fn){if(listeners.get(n)===fn)listeners.delete(n);},setPointerCapture(){},releasePointerCapture(){}};
}
const event=(fields={})=>({preventDefault(){},stopPropagation(){},pointerId:1,button:0,clientX:0,clientY:0,...fields});

test('the viewport draws supplied triangle geometry, picks actual visible parts, and supports front/top views',()=>{
  const canvas=fakeCanvas(),viewport=new ModelViewport(canvas);
  viewport.setRecipe(recipe([block({size:[200,160,120],position:[0,0,60]})]));viewport.setView('front');
  const center=viewport.project([0,-80,60]);assert.equal(viewport.hitTest(center.x,center.y),'top');assert.equal(viewport.hitTest(3,3),null);assert.ok(canvas.draws.some(d=>d[0]==='lineTo'));assert.ok(canvas.draws.filter(d=>d[0]==='fill').length>=12);
  viewport.setView('top');const top=viewport.project([0,0,120]);assert.equal(viewport.hitTest(top.x,top.y),'top');vectorClose(viewport.getDimensions(),[200,160,120]);viewport.destroy();
});

test('part selection callback and pointer orbit work without changing source geometry',()=>{
  const canvas=fakeCanvas(),selections=[],viewport=new ModelViewport(canvas,{onSelectPart:id=>selections.push(id)}),source=recipe([block({size:[200,160,120],position:[0,0,60]})]);
  viewport.setRecipe(source);viewport.setView('front');const center=viewport.project([0,-80,60]);
  canvas.listeners.get('pointerdown')(event({clientX:center.x,clientY:center.y}));canvas.listeners.get('pointerup')(event({clientX:center.x,clientY:center.y}));assert.deepEqual(selections,['top']);assert.equal(viewport.selectedPart,'top');
  const previous=viewport.yaw;canvas.listeners.get('pointerdown')(event());canvas.listeners.get('pointermove')(event({clientX:40,clientY:20}));canvas.listeners.get('pointerup')(event({clientX:40,clientY:20}));assert.notEqual(viewport.yaw,previous);assert.equal(selections.length,1);assert.deepEqual(source.parts[0].size,[200,160,120]);
  viewport.setWireframe(true);viewport.setTransform([2,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]);vectorClose(viewport.getDimensions(),[400,160,120]);viewport.destroy();assert.equal(canvas.listeners.size,0);
});

test('empty or unavailable drawing surfaces remain inspectable and dispose cleanly',()=>{
  const canvas=fakeCanvas();canvas.getContext=()=>null;
  const viewport=new ModelViewport(canvas);assert.deepEqual(viewport.getDimensions(),[0,0,0]);assert.equal(viewport.setRecipe(recipe([block()])).parts.length,1);viewport.setRecipe(null);assert.equal(viewport.scene.parts.length,0);viewport.destroy();viewport.resize();
});
