'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ui = '../extension/autosad_furniture_studio/ui/';
const {estimate} = require(ui+'seat_surface');
const box = (id,position,size) => ({id,kind:'box',position,size});
const base = box('base',[0,0,200],[300,300,400]);
const seat = box('seat',[0,0,425],[500,400,50]);
const recipe = (...parts) => ({version:1,unit:'mm',name:'座椅',parts:[base,...parts]});
const roles = {seatId:'seat',armIds:[]};
const measure = (...parts) => estimate(recipe(...parts),null,roles);
const close = (a,b,tol=1e-6) => assert.ok(Math.abs(a-b)<=tol, a+' ≠ '+b);

test('browser and CommonJS measure the full flat seat from model floor', () => {
  const context = {window:{FurnitureGeometry:require(ui+'model_viewport').geometry}};
  vm.runInNewContext(fs.readFileSync(require.resolve(ui+'seat_surface'),'utf8'),context);
  const r = recipe(seat), before = JSON.stringify(r);
  const expected = {width:500,depth:400,height:450,rect:[-250,-200,250,200]};
  assert.deepEqual(measure(seat),expected);
  assert.deepEqual(JSON.parse(JSON.stringify(context.window.SeatSurface.estimate(r,null,roles))),expected);
  assert.equal(JSON.stringify(r),before);
});

test('rotation, mirror, scale, translation and shear use world coordinates', () => {
  const r = recipe({...seat,rotation:[0,0,90]});
  const m = [-2,0,0,0, 0,1,0,0, 0,0,1.5,0, 30,50,-800,1];
  const a = estimate(r,m,roles);
  [-370,-200,430,300].forEach((n,i)=>close(a.rect[i],n));
  close(a.height,675);
  m[4] = .4;
  const b = estimate(r,m,roles);
  close(b.width,600,12);
  close(b.depth,500);
});

test('arms and back obstruct while underlying supports do not', () => {
  const r = recipe(seat,box('left',[-225,0,600],[50,400,50]),
    box('right',[225,0,600],[50,400,50]),box('back',[0,150,600],[500,100,400]));
  const result = estimate(r,null,{seatId:'seat',armIds:['left','right']});
  close(result.width,400,5);
  close(result.depth,300,4);
  assert.ok(result.rect[0]>=-200 && result.rect[2]<=200 && result.rect[3]<=100);
  assert.deepEqual(estimate(r,null,roles),result);
});

test('a single vertical mesh panel also interrupts the rectangle', () => {
  const panel = {kind:'mesh',id:'panel',position:[0,100,600],
    vertices:[[-250,0,-200],[250,0,-200],[250,0,200],[-250,0,200]],faces:[[0,1,2,3]]};
  close(measure(seat,panel).depth,300,4);
});

function strips(profile, omit=-1) {
  const vertices = profile.flatMap(([x,z])=>[[x,-200,z],[x,200,z]]);
  const faces = [];
  for (let i=0; i<profile.length-1; i++) {
    const j = 2*i;
    if (i!==omit) faces.push([j,j+1,j+3,j+2]);
  }
  return {kind:'mesh',id:'seat',position:[0,0,450],vertices,faces};
}

test('mesh hole stays open even with support directly below', () => {
  const a = measure(strips([[-250,0],[50,0],[100,0],[250,0]],1));
  assert.ok(a.rect[2]<=50);
  close(a.width,300,10);
});

test('steep rolled edges excluded, median follows the gently sloping top', () => {
  const a = measure(strips([[-250,-60],[-200,0],[200,40],[250,-60]]));
  close(a.width,400,20);
  close(a.height,480,1);
  assert.equal(measure(strips([[-250,-200],[250,200]])),null);
});

test('missing, invalid, fully blocked or fragmented evidence fails closed', () => {
  assert.equal(estimate(recipe(seat),null,{}),null);
  assert.equal(estimate(recipe(seat),[1],roles),null);
  assert.equal(measure(),null);
  assert.equal(measure(seat,seat),null);
  assert.equal(measure(seat,box('cover',[0,0,600],[500,400,30])),null);
  assert.equal(measure(strips([[-250,0],[-200,0],[200,0],[250,0]],1)),null);
});
