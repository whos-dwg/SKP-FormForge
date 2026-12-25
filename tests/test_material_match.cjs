const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const modulePath = require.resolve('../extension/autosad_furniture_studio/ui/material_match.js');
const { suggest, assign, paint } = require(modulePath);
const { validate } = require('../extension/autosad_furniture_studio/ui/workspace.js');

function mesh(id, position, x, y, z) {
  return { id, name: id, kind: 'mesh', position, rotation: [0, 0, 0],
    color: [255, 0, 255], material_group: '共用',
    vertices: [[-x,-y,-z],[x,-y,-z],[x,y,-z],[-x,y,-z],[-x,-y,z],[x,-y,z],[x,y,z],[-x,y,z]],
    faces: [[0,2,1],[0,3,2],[4,5,6],[4,6,7],[0,1,5],[0,5,4],
      [1,2,6],[1,6,5],[2,3,7],[2,7,6],[3,0,4],[3,4,7]],
    uvs: Array.from({ length: 8 }, (_, i) => [i % 2, Math.floor(i / 2) % 2]) };
}
function fixture() {
  return { name: '測試', version: 1, unit: 'mm', parts: [
    mesh('z', [-190,0,180], 18,20,180), mesh('a', [0,0,400], 220,210,40),
    mesh('y', [190,0,180], 18,20,180), mesh('b', [0,180,560], 210,20,200)
  ] };
}

test('browser exposes the standalone API', () => {
  const window = {};
  vm.runInNewContext(fs.readFileSync(modulePath, 'utf8'), { window });
  assert.deepEqual(Object.keys(window.MaterialMatch), ['suggest', 'assign', 'paint']);
});

test('geometry separates a thick seat, ignoring synthetic colors and names', () => {
  const r = fixture();
  const before = JSON.stringify(r);
  const result = suggest(r);
  assert.deepEqual(result.map(g => g.ids), [['z','y','b'], ['a']]);
  assert.match(result[0].reason, /對稱/);
  assert.ok(result.every(g => /^#[a-f0-9]{6}$/.test(g.color) && g.color !== '#ff00ff'));
  assert.equal(JSON.stringify(r), before);
  r.parts.forEach(p => { p.name = '其他'; p.color = [1,2,3]; });
  assert.deepEqual(suggest(r), result);
  r.parts[1].rotation = [90,0,0];
  assert.equal(suggest(r).length, 1);
});

test('a wider thin panel above an apron suppresses a false cushion', () => {
  const r = fixture();
  r.parts.push(mesh('top', [0,0,450], 240,230,10));
  assert.equal(suggest(r).length, 1);
});

test('wraparound back touching the pad shares its slot unless evidence conflicts',()=>{
  const model=fixture();
  model.parts[3]=mesh('b',[0,120,555],225,100,190);
  const together=colors=>suggest(model,colors).find(g=>g.ids.includes('a')).ids.includes('b');
  assert.equal(together({}),true);
  assert.equal(together({a:[143,121,96],b:[140,120,100]}),true);
  assert.equal(together({a:[143,121,96],b:[24,22,20]}),false);
  assert.equal(suggest(model,{},true).find(g=>g.ids.includes('a')).ids.length,1);
  model.parts[3].opacity=.6;
  assert.equal(together({}),false);
});

test('photo colors can unify or separate parts and fill a missing mirror sample', () => {
  const r = fixture();
  const dark = [40,32,16];
  assert.equal(suggest(r, { z: dark, a: dark, b: dark }).length, 1);
  const groups = suggest(r, { b: [220,210,201], z: dark, a: [256,0,0] });
  const pair = groups.find(g => g.ids.includes('z'));
  assert.deepEqual(pair.ids, ['z','y']);
  assert.equal(pair.color, '#282010');
  assert.match(pair.reason, /照片/);
  assert.equal(groups.length, 3);
});

test('dark upholstery remains distinct from shaded wood and same colour can have two finishes', () => {
  const r=fixture();
  const photo={a:[65,60,60],z:[60,35,15],y:[92,56,39],b:[76,44,25]};
  assert.deepEqual(suggest(r,photo).map(g=>g.ids),[['z','y','b'],['a']]);
  const grey={a:[42,42,42],z:[50,51,50],b:[35,35,35]};
  assert.equal(suggest(r,grey).length,1);
  assert.equal(suggest(r,grey,true).length,2);
});

test('assign isolates a fresh slot and paint changes only the shared slot', () => {
  const r = fixture();
  const before = JSON.stringify(r);
  const next = assign(r, ['z','y'], '共用', '#a0B001');
  assert.notEqual(next.parts[0].material_group, '共用');
  assert.deepEqual(next.parts[0].color, [160,176,1]);
  const painted = paint(next, 'y', [1,2,3]);
  assert.deepEqual(painted.parts[0].color, [1,2,3]);
  assert.deepEqual(painted.parts[2].color, [1,2,3]);
  assert.deepEqual(painted.parts[1], r.parts[1]);
  const single = assign(painted, ['y'], '共用', '#ffffff');
  assert.notEqual(single.parts[0].material_group, single.parts[2].material_group);
  assert.deepEqual(single.parts[0].color, [1,2,3]);
  assert.deepEqual(validate(single).recipe.parts[2].uvs, r.parts[2].uvs);
  assert.equal(JSON.stringify(r), before);
});

test('texture protection is atomic, including a textured neighbor in a shared slot', () => {
  const r = fixture();
  r.parts[2].pbr_textures = { normal: 'surface.png' };
  const before = JSON.stringify(r);
  assert.ok(!suggest(r).some(g => g.ids.includes('y')));
  assert.throws(() => paint(r, 'z', '#ff0000'), /貼圖/);
  assert.throws(() => assign(r, ['a','y'], '新', '#ff0000'), /貼圖/);
  assert.equal(JSON.stringify(r), before);
  delete r.parts[0].material_group;
  assert.deepEqual(paint(r, 'z', '#ffffff').parts[2], r.parts[2]);
});

test('slot suffix respects validation limits and invalid edits fail', () => {
  const r = fixture(), label = '材'.repeat(64);
  r.parts[0].material_group = label;
  validate(assign(r, ['b'], label, '#123456'));
  for (const name of ['', ' ', 'x\n', label + 'a']) {
    assert.throws(() => assign(r, ['z'], name, '#000000'));
  }
  assert.throws(() => assign(r, ['z','unknown'], '新', '#000000'));
  assert.throws(() => paint(r, 'a', [0,1,256]));
  assert.throws(() => paint(r, 'a', '#abc'));
});
