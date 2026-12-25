'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {ModelViewport} = require('../extension/autosad_furniture_studio/ui/model_viewport.js');
const sample = require('../extension/autosad_furniture_studio/ui/sample.js');

// A real byte buffer with inert Canvas chrome. No screenshot fixture or DOM dependency.
function fixture(w=320,h=240) {
  const gradient={addColorStop(){}}, labels=[], events={};
  const ctx={
    createLinearGradient(){return gradient},createRadialGradient(){return gradient},
    createImageData(x,y){return {data:new Uint8ClampedArray(x*y*4)}},
    putImageData(p){this.output=p.data},drawImage(){},clearRect(){labels.length=0},
    measureText(s){return{width:s.length*6}},fillText(...args){labels.push(args)},
    setTransform(){},beginPath(){},moveTo(){},lineTo(){},stroke(){},closePath(){},
    fillRect(){},fill(){},save(){},restore(){},translate(){},scale(){},arc(){},setLineDash(){}
  };
  const canvas={
    style:{},setAttribute(){},focus(){},getContext(){return ctx},
    getBoundingClientRect(){return {width:w,height:h,left:0,top:0}},
    addEventListener(name,fn){events[name]=fn},removeEventListener(name){delete events[name]},
    setPointerCapture(){},releasePointerCapture(){},
    ownerDocument:{createElement(){return {getContext(){return ctx}}}}
  };
  const viewport=new ModelViewport(canvas);
  const pixel=({x,y})=>{
    const target=viewport.buffer;
    const index=4*(Math.floor(x*target.w/w)+target.w*Math.floor(y*target.h/h));
    return Array.from(ctx.output.subarray(index,index+4));
  };
  return {ctx,labels,viewport,events,pixel};
}

const triangle = (id,color,depths) => ({
  id,name:id,color,kind:'mesh',faces:[[0,1,2]],
  vertices:[[-100,depths[0],-80],[100,depths[1],-80],[0,depths[2],80]]
});
const recipe=parts=>({name:'Occlusion',unit:'mm',version:1,parts});

test('crossing faces change depth within one triangle regardless of drawing order', () => {
  const {viewport,pixel}=fixture();
  const red=triangle('vermilion',[220,45,20],[-60,60,0]);
  const blue=triangle('azure',[20,45,220],[0,0,0]);
  viewport.setView('front');
  for(const parts of [[red,blue],[blue,red]]) {
    viewport.setRecipe(recipe(parts));
    const left=viewport.project([-45,0,-32]), right=viewport.project([45,0,-32]);
    assert.equal(viewport.hitTest(left.x,left.y),red.id);
    assert.equal(viewport.hitTest(right.x,right.y),blue.id);
    assert.ok(pixel(left)[0]>pixel(left)[2]);
    assert.ok(pixel(right)[2]>pixel(right)[0]);
    assert.equal(viewport.hitTest(-1,left.y),null);
    assert.equal(viewport.hitTest(2,2),null);
    viewport.setWireframe(true);
    assert.equal(viewport.hitTest(left.x,left.y),red.id);
    viewport.setWireframe(false);
  }
  viewport.setRecipe(null);
  assert.equal(viewport.hitTest(160,120),null);
  viewport.destroy();
  assert.equal(viewport.buffer,null);
  assert.equal(viewport.shading,null);
});

test('viewport picks the nearest surface after changing camera and toggling selection', () => {
  const {viewport,pixel}=fixture();
  const near=triangle('near',[205,60,20],[0,0,0]);
  const far=triangle('far',[20,120,225],[0,0,0]);
  near.position=[0,-20,0];far.position=[0,20,0];
  viewport.setRecipe(recipe([near,far]));
  viewport.setView('front');
  const a=viewport.project([0,0,0]);
  assert.equal(viewport.hitTest(a.x,a.y),'near');
  const before=pixel(a);
  viewport.selectPart('near');
  assert.notDeepEqual(pixel(a),before);
  viewport.setView('back');
  assert.equal(viewport.hitTest(a.x,a.y),'far');
  viewport.destroy();
});

test('isometric callouts sit outside the model; orbit returns to full quality on release', () => {
  const {labels,viewport,events}=fixture(548,446);
  viewport.setRecipe(sample());
  const dimensions=labels.filter(([text])=>/^[WDH] /.test(text));
  assert.deepEqual(dimensions.map(v=>v[0]),['W 720','D 750','H 790']);
  for (const [,x,y] of dimensions)assert.equal(viewport.hitTest(x,y),null);
  const high=viewport.buffer.w;
  const pointer={preventDefault(){},stopPropagation(){},button:0,pointerId:1,clientX:6,clientY:24};
  events.pointerdown(pointer);
  events.pointermove({...pointer,clientX:78});
  assert.ok(viewport.buffer.w<high);
  events.pointerup({...pointer,clientX:78});
  assert.equal(viewport.buffer.w,high);
  viewport.setDimensions(false);
  assert.equal(labels.filter(([text])=>/^[WDH] /.test(text)).length,0);
  viewport.destroy();
});
